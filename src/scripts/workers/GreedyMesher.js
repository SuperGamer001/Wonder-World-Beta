/**
 * Greedy Mesher
 *
 * Converts a 16×CHUNK_SIZE_Y×16 voxel chunk column (plus its four horizontal
 * neighbours for boundary face visibility) into two compact triangle meshes:
 *   • opaque       — opaque blocks, and the see-through blocks drawn as
 *                    cutouts (leaves, glass: BlockRegistry `render`), whose
 *                    texels are either there or not. They write depth like
 *                    everything else here, so nothing in this mesh needs sorting.
 *   • transparent  — what is blended over the scene: water and ice. Each face
 *                    goes in twice, once facing each way, and the mesh is drawn
 *                    with back faces culled; its triangles are put in an order
 *                    that is back to front from wherever it is seen (see
 *                    _orderTranslucent).
 *
 * Because chunks span the full world height there are no vertical chunk
 * boundaries.  Only four horizontal neighbours are needed (±X, ±Z).
 * Y values outside [0, CHUNK_SIZE_Y) are treated as solid (SOLID_SENTINEL) so
 * faces at the world's top and bottom edges are culled.
 *
 * Algorithm summary per face direction:
 *   1. Build a mask for each perpendicular slice.
 *      mask[u][v] = blockID if the face between voxel (u,v) and its neighbour
 *      in the face direction is visible, otherwise 0.
 *   2. Walk the mask and expand each non-zero run into the largest rectangle
 *      of the same blockID (greedy merge in v first, then u).
 *   3. Emit one quad per rectangle.
 *
 * Performance notes — this is the hottest code in the engine:
 *   • The cells that can have a face are found sixteen at a time from two
 *     words a row (_buildRows); only those are read, with the block they
 *     face. (Reading every voxel and its neighbour for each of the six
 *     directions was roughly 2.3M reads per full chunk mesh.)
 *   • Solidity is a prebuilt Uint8Array lookup instead of a registry call.
 *   • Output goes straight into growable typed arrays; no JS array boxing and
 *     no final Array→Float32Array copy.
 *
 * Every vertex carries its surface normal as four signed bytes (`normals`:
 * x, y, z × 127, then the block's glow × 127). The chunk shader lights each
 * pixel from it — sun, sky, block light — so vertex colour is the plain block
 * colour, with no light baked in, and smooth terrain, whose normals vary
 * across a patch, is shaded smoothly rather than per triangle.
 *
 * Blocks with a model (torches, slabs, stairs, fences, plants — BlockRegistry
 * `model`) are not greedy-meshed: they are skipped here and drawn by
 * BlockModels.js, and they never hide a neighbour's face.
 *
 * Standing water is a cube like any other see-through block. Water that is
 * flowing (BlockRegistry `fluid`: a level, or falling) is drawn by
 * _emitFluids instead: its surface slopes from one level to the next.
 *
 * The opaque mesh's triangles are put in order of section — sixteen levels of
 * the column each — so that the sections the camera cannot see (most of a
 * chunk's triangles are cave walls) are left out of the draw as one range of
 * indices: engine/Visibility.js. A face belongs to the section of the cell in
 * front of it, the one it is seen from, and no quad spans two sections.
 *
 * A textured face has no colour of its own, so its three colour bytes carry
 * something else (engine/MeshFormat.js): which neighbouring ground spreads
 * over this face's edges and from which sides (blendCode, smooth worlds), and
 * whether it is natural ground at all.
 *
 * Chunk dimensions:  DIM = [16, CHUNK_SIZE_Y, 16]  (X, Y, Z)
 *
 * Face-axis / u-axis / v-axis mapping:
 *   X faces  (±X): faceAxis=0, uAxis=1 (Y),  vAxis=2 (Z)
 *   Y faces  (±Y): faceAxis=1, uAxis=2 (Z),  vAxis=0 (X)
 *   Z faces  (±Z): faceAxis=2, uAxis=0 (X),  vAxis=1 (Y)
 *
 * Winding order (Three.js CCW = front-face):
 *   Positive face (+X/+Y/+Z): indices 0,1,2  0,2,3
 *   Negative face (-X/-Y/-Z): indices 0,2,1  0,3,2
 */

import { CHUNK_SIZE, CHUNK_SIZE_Y } from '../engine/ChunkData.js';
import { emitModel, isModel } from './BlockModels.js';
import { compileShape, connCode } from '../engine/BlockShapes.js';
import { WoodMesher, WOOD_R } from './WoodMesher.js';

// The model block whose neighbours connCode is asking about (_emitModels).
let _cx = 0, _cy = 0, _cz = 0;
import { FLUID_FALL, FLUID_SOURCE, WATER_SURFACE } from '../engine/BlockRegistry.js';

// A translucent mask cell of standing water whose surface is open (nothing but
// air, or leaves, over it): its face is drawn a little lower (WATER_SURFACE).
const SURF_BIT = 1 << 16;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
// A stream down a smooth hillside (_sheet): how deep the water is drawn over a step's fall, at least.
const SHEET_FALL_DEPTH = 0.25;
// Water in low ground (WaterSimulator, the user 2026-12-10): its sides stand this far inside the
// ground's block, so the ground's own sides, on the same plane, cover them where the ground is.
const WET_INSET = 0.004;
// _emitModels with no trunk wood in the chunk: nothing is a log.
const NO_LOGS = new Uint8Array(65536);
// Big logs: the four ways along a level, and the most cells a square of trunk wood has (5 × 5).
const DX4 = [1, -1, 0, 0], DZ4 = [0, 0, 1, -1];
const LOG_MOST = 5;
// … the bits of a square that say where it is and how big (not how thick its wood is); how many
// levels a square must go on for to be a log (or as many as it is wide); the thinnest branch that
// is trunk wood (r 7 → 6, as trunks thin).
const LOG_FOOT = 0x7FFFF, LOG_TALL = 3, LOG_MIN_R = 6;
import { packTints, packUVs, packIndices } from '../engine/MeshFormat.js';
import { SECTIONS, SECTION_SHIFT, SECTION_SIZE } from '../engine/Visibility.js';

const N_XZ = CHUNK_SIZE;
const N_Y  = CHUNK_SIZE_Y;

// Strides for the flat voxel index: lx + ly*SY + lz*SZ
const SY = CHUNK_SIZE;
const SZ = CHUNK_SIZE * CHUNK_SIZE_Y;

// DIM[axis] = number of voxels along that axis
const DIM = [N_XZ, N_Y, N_XZ];

// Returned for reads outside the world vertically, or toward an unloaded
// neighbour: treated as solid so the face is culled.
const SOLID_SENTINEL = 0xFFFF;

// Face normals as signed bytes (x, y, z × 127): +X -X +Y -Y +Z -Z.
export const FACE_NORMAL8 = [[127, 0, 0], [-127, 0, 0], [0, 127, 0], [0, -127, 0], [0, 0, 127], [0, 0, -127]];

// faceAxis, uAxis, vAxis, isPositive, normalIndex
const FACE_DEFS = [
    { faceAxis: 0, uAxis: 1, vAxis: 2, positive: true,  ni: 0 }, // +X
    { faceAxis: 0, uAxis: 1, vAxis: 2, positive: false, ni: 1 }, // -X
    { faceAxis: 1, uAxis: 2, vAxis: 0, positive: true,  ni: 2 }, // +Y
    { faceAxis: 1, uAxis: 2, vAxis: 0, positive: false, ni: 3 }, // -Y
    { faceAxis: 2, uAxis: 0, vAxis: 1, positive: true,  ni: 4 }, // +Z
    { faceAxis: 2, uAxis: 0, vAxis: 1, positive: false, ni: 5 }, // -Z
];

/**
 * Append-only Float32Array that doubles when full.
 * Replaces `[].push(...)` + `new Float32Array(arr)` in the quad emit path.
 * Each mesher keeps its buffers across jobs (see _resetSink), so after the
 * first few chunks they are already big enough and never grow again.
 */
class F32Buf {
    constructor(cap = 4096) { this.a = new Float32Array(cap); this.n = 0; }
    _fit(extra) {
        if (this.n + extra <= this.a.length) return;
        let cap = this.a.length || 1;
        while (cap < this.n + extra) cap *= 2;
        const next = new Float32Array(cap);
        next.set(this.a.subarray(0, this.n));
        this.a = next;
    }
    /** Make room for `extra` values and return the backing array to write into from `n`. */
    reserve(extra)    { this._fit(extra); return this.a; }
    push1(x)          { this._fit(1); this.a[this.n++] = x; }
    push2(x, y)       { this._fit(2); const a = this.a; a[this.n++] = x; a[this.n++] = y; }
    push3(x, y, z)    { this._fit(3); const a = this.a; a[this.n++] = x; a[this.n++] = y; a[this.n++] = z; }
    /** Exact-length copy for transfer to the main thread. */
    trim()            { return this.a.slice(0, this.n); }
}

/** Same, for the signed-byte normals (four per vertex). */
export class I8Buf {
    constructor(cap = 4096) { this.a = new Int8Array(cap); this.n = 0; }
    _fit(extra) {
        if (this.n + extra <= this.a.length) return;
        let cap = this.a.length || 1;
        while (cap < this.n + extra) cap *= 2;
        const next = new Int8Array(cap);
        next.set(this.a.subarray(0, this.n));
        this.a = next;
    }
    reserve(extra) { this._fit(extra); return this.a; }
    push4(x, y, z, w) {
        this._fit(4);
        const a = this.a;
        a[this.n++] = x; a[this.n++] = y; a[this.n++] = z; a[this.n++] = w;
    }
    trim() { return this.a.slice(0, this.n); }
}

/** Same, for Uint32 indices. */
class U32Buf {
    constructor(cap = 4096) { this.a = new Uint32Array(cap); this.n = 0; }
    _fit(extra) {
        if (this.n + extra <= this.a.length) return;
        let cap = this.a.length || 1;
        while (cap < this.n + extra) cap *= 2;
        const next = new Uint32Array(cap);
        next.set(this.a.subarray(0, this.n));
        this.a = next;
    }
    reserve(extra) { this._fit(extra); return this.a; }
    push6(a0, b0, c0, d0, e0, f0) {
        this._fit(6);
        const a = this.a;
        a[this.n++] = a0; a[this.n++] = b0; a[this.n++] = c0;
        a[this.n++] = d0; a[this.n++] = e0; a[this.n++] = f0;
    }
    push3(a0, b0, c0) {
        this._fit(3);
        const a = this.a;
        a[this.n++] = a0; a[this.n++] = b0; a[this.n++] = c0;
    }
    push2(a0, b0) {
        this._fit(2);
        const a = this.a;
        a[this.n++] = a0; a[this.n++] = b0;
    }
    trim() { return this.a.slice(0, this.n); }
}

/**
 * One mesh's worth of output buffers. `sec` notes which section the indices
 * belong to, as runs — (first index, section) each time it changes
 * (markSection) — for _sortSections.
 */
function _newSink() {
    return { pos: new F32Buf(), col: new F32Buf(), uv: new F32Buf(), lay: new F32Buf(), nrm: new I8Buf(), idx: new U32Buf(),
             sec: new U32Buf(256), secCur: -1 };
}

function _resetSink(s) {
    s.pos.n = 0; s.col.n = 0; s.uv.n = 0; s.lay.n = 0; s.nrm.n = 0; s.idx.n = 0;
    s.sec.n = 0; s.secCur = -1;
    return s;
}

/**
 * The triangles `sink` is given from here on belong to `section` (a local Y
 * >> SECTION_SHIFT): the section of the open cell they are seen from. Called
 * by everything that writes to the opaque sink, before it writes.
 */
export function markSection(sink, section) {
    if (sink.secCur === section) return;
    sink.secCur = section;
    sink.sec.push2(sink.idx.n, section);
}

// The arrays that leave the worker, packed as engine/MeshFormat.js describes.
// The sinks stay float while a mesh is being built — the emit paths write
// whole quads into them — and are packed once, here.
function _sinkArrays(s) {
    const verts = s.lay.n;
    return {
        positions: s.pos.trim(),
        tints:     packTints(s.col.a, s.lay.a, verts),
        uvs:       packUVs(s.uv.a, s.uv.n),
        normals:   s.nrm.trim(),
        indices:   packIndices(s.idx.a, s.idx.n, verts),
    };
}

// Flat-index stride of each axis (X, Y, Z).
const STRIDE = [1, SY, SZ];

/**
 * Where a translucent quad goes in its mesh's draw order (lower first). See
 * _orderTranslucent: horizontal faces, then those across x, then across z;
 * within each, the faces turned toward + by rising position, then the ones
 * turned toward − by falling position.
 */
function _translucentKey(faceAxis, facesPositive, plane) {
    const family = faceAxis === 1 ? 0 : faceAxis === 0 ? 1 : 2;
    return family * 4096 + (facesPositive ? plane : 2048 - plane);
}

// Leaves' sprigs (_emitTuft): the styles (BlockRegistry TUFT_STYLES), and for
// each face (+X −X +Y −Y +Z −Z) its normal, two directions across it (u × v =
// n, so a card's corners go round anticlockwise seen from outside), the step to
// the cell in front of it, and the normal it is lit by — a side's turned a
// little up, as a sprig catches the sky.
const TUFT_CODE = { puff: 1, needle: 2, hang: 3 };
const TUFT_NEEDLE = 2, TUFT_HANG = 3;
const tuftLight = (x, y, z) => { const l = Math.hypot(x, y, z); return [Math.round(x / l * 127), Math.round(y / l * 127), Math.round(z / l * 127)]; };
const TUFT_FACES = [
    { n: [1, 0, 0],  u: [0, 0, -1], v: [0, 1, 0],  dx: 1,  dy: 0,  dz: 0,  l: tuftLight(1, 0.35, 0) },
    { n: [-1, 0, 0], u: [0, 0, 1],  v: [0, 1, 0],  dx: -1, dy: 0,  dz: 0,  l: tuftLight(-1, 0.35, 0) },
    { n: [0, 1, 0],  u: [1, 0, 0],  v: [0, 0, -1], dx: 0,  dy: 1,  dz: 0,  l: tuftLight(0, 1, 0) },
    { n: [0, -1, 0], u: [1, 0, 0],  v: [0, 0, 1],  dx: 0,  dy: -1, dz: 0,  l: tuftLight(0, -1, 0) },
    { n: [0, 0, 1],  u: [1, 0, 0],  v: [0, 1, 0],  dx: 0,  dy: 0,  dz: 1,  l: tuftLight(0, 0.35, 1) },
    { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0],  dx: 0,  dy: 0,  dz: -1, l: tuftLight(0, 0.35, -1) },
];
const TUFT_CX = [-1, 1, 1, -1], TUFT_CY = [-1, -1, 1, 1];

// Round crowns (_emitLeaves): each face of a block of leaves open to the air,
// its four corners in the order of TUFT_FACES (+X −X +Y −Y +Z −Z), anticlockwise
// seen from outside, as 0/1 of the voxel; and which two axes its texture runs across.
const LEAF_FACES = [
    { c: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], a: 2, b: 1 },
    { c: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], a: 2, b: 1 },
    { c: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], a: 0, b: 2 },
    { c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], a: 0, b: 2 },
    { c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], a: 0, b: 1 },
    { c: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], a: 0, b: 1 },
];
// How far a corner of a crown is drawn in (or, in a hollow, out), by how many
// of the eight blocks round it are leaves (or anything solid): a corner of the
// crown furthest, an edge less, a flat face not at all — so a crown is rounded
// like a pebble rather than heaped up of cubes, and a step in it is a slope.
const LEAF_PULL = [0, 0.4, 0.5, 0.45, 0, 0.45, 0.5, 0.4, 0];
// … and on a flat face near the crown's edge (the user, 2026-12-04: "Leaves
// still look a little blocky"): a corner whose eight blocks are a flat layer
// looks at the ring of twelve round them on that layer, and for each that is
// open it comes down LEAF_DOME / 12 into the crown and its normal leans
// LEAF_LEAN / 12 out toward the open side. So the edge of a crown rounds over
// two blocks, not one, and a big crown is a dome, not a box with its edges
// bevelled; a flat face further in, and a sheet of leaves, stay flat.
const LEAF_DOME = 0.3, LEAF_LEAN = 0.9;
const TUFT_UV0 = 0.01, TUFT_UV1 = 0.99;
// Each face of a round crown is a grid of three by three points (0 … 8, row by
// row): its corners, in the order LEAF_FACES goes round them, are 0 2 8 6; the
// middle of the edge from corner k to the next is LEAF_GRID_EDGE[k]; 4 is its middle.
const LEAF_GRID_CORNER = [0, 2, 8, 6];
const LEAF_GRID_EDGE   = [1, 5, 7, 3];
// An edge whose middle stands off its chord by less than this runs straight, and a face
// whose edges all do and whose middle stands off less is flat: drawn as two triangles.
// (A lone block's edges bow 0.16. At 0.01 a forest drew 23% more triangles than with
// flat faces, at 0.08 15%: most of a crown's edges bend a little.)
const LEAF_BEND = 0.08;

/**
 * How far the middle of the chord from grid point A to B (q: eight numbers a
 * point — x y z, normal x y z, u v) stands off the chord on the arc their
 * normals make: the arc of a circle that leaves A along its normal's
 * surface and comes to B along B's, out toward their mean normal where the
 * surface is round (the normals open out from A to B), in where it is
 * hollow. Half the chord times tan(θ/4), θ the angle between the normals.
 * The same from either end, so two faces sharing an edge agree on it.
 * Returned along `dir` (the part of the mean normal along it), or the mean
 * normal itself into m (when m is given).
 */
function _leafBow(q, a, b, dir = null, m = null) {
    const ax = q[a + 3], ay = q[a + 4], az = q[a + 5], bx = q[b + 3], by = q[b + 4], bz = q[b + 5];
    const sx = ax + bx, sy = ay + by, sz = az + bz, ls = Math.hypot(sx, sy, sz);
    if (_leafOdd[a >> 3] === 1 || _leafOdd[b >> 3] === 1) return 0;
    if (ls < 0.2) return 0;       // normals all but opposed: no telling which way it bows
    const dx = q[b] - q[a], dy = q[b + 1] - q[a + 1], dz = q[b + 2] - q[a + 2];
    const turn = dx * (bx - ax) + dy * (by - ay) + dz * (bz - az);
    if (Math.abs(turn) < 1e-9) return 0;   // the same normal at both ends: a straight run
    const dot = Math.max(-1, Math.min(1, ax * bx + ay * by + az * bz));
    const len = Math.hypot(dx, dy, dz);
    const push = Math.min(len * 0.5, len * 0.5 * Math.tan(Math.acos(dot) * 0.25)) * (turn > 0 ? 1 : -1);
    if (m) { m[0] = sx / ls; m[1] = sy / ls; m[2] = sz / ls; }
    return dir ? push * (sx * dir[0] + sy * dir[1] + sz * dir[2]) / ls : push;
}
const _leafM = new Float64Array(3);
// Grid points whose normal says nothing (the leaves round a corner balance out): no bow to or from them.
const _leafOdd = new Uint8Array(9);

/** The middle of the edge of a round crown from grid point A to B, into grid point M (see _leafBow); how far it bows. */
function _leafEdge(q, a, b, mid, faceN) {
    const push = _leafBow(q, a, b, null, _leafM);
    q[mid]     = (q[a] + q[b]) * 0.5;
    q[mid + 1] = (q[a + 1] + q[b + 1]) * 0.5;
    q[mid + 2] = (q[a + 2] + q[b + 2]) * 0.5;
    let nx = q[a + 3] + q[b + 3], ny = q[a + 4] + q[b + 4], nz = q[a + 5] + q[b + 5];
    const l = Math.hypot(nx, ny, nz);
    if (l > 0.2) { nx /= l; ny /= l; nz /= l; } else { nx = faceN[0]; ny = faceN[1]; nz = faceN[2]; }
    if (push !== 0) { q[mid] += _leafM[0] * push; q[mid + 1] += _leafM[1] * push; q[mid + 2] += _leafM[2] * push; }
    q[mid + 3] = nx; q[mid + 4] = ny; q[mid + 5] = nz;
    q[mid + 6] = (q[a + 6] + q[b + 6]) * 0.5;
    q[mid + 7] = (q[a + 7] + q[b + 7]) * 0.5;
    return push;
}

// The eight columns around a voxel, in the order of a blend code's bits:
// −x, +x, −z, +z, then the corners (−x−z, +x−z, −x+z, +x+z).
const BLEND_DX = [-1, 1, 0, 0, -1, 1, -1, 1];
const BLEND_DZ = [0, 0, -1, 1, -1, -1, 1, 1];

export class GreedyMesher {
    /**
     * @param {BlockRegistry} blockRegistry
     * @param {Object} blockFaceMap  { blockId: { top, side, bottom } } — texture layer indices.
     *   A value of -1 (or missing entry) means use vertex color for that block.
     */
    constructor(blockRegistry, blockFaceMap = {}) {
        this.reg          = blockRegistry;
        this.blockFaceMap = blockFaceMap;

        this._buildTables();

        // Scratch reused across jobs (a worker meshes one chunk at a time).
        // Masks hold block ids, which are 16-bit; sized for the largest slice.
        // The opaque one is 32-bit: a top face's blend code rides in the high
        // half, so faces only merge with faces that blend the same way.
        const maxSlice = N_XZ * N_Y;
        this._mask   = new Uint32Array(maxSlice);
        this._maskT  = new Uint32Array(maxSlice);     // id | SURF_BIT
        this._opaque = _newSink();
        this._transp = _newSink();
        // The transparent mesh's quads, three numbers each: sort key, first
        // vertex, and which way it faces (_orderTranslucent).
        this._tq     = new U32Buf(256);
        this._nb     = new Uint16Array(8);
        // Which cells of each row of sixteen along x can have a face, and
        // which hide one drawn against them (_buildRows), and the same for the
        // cells of the four neighbouring chunks that touch this one.
        this._rowSrc = new Uint16Array(N_Y * N_XZ);
        this._rowOcc = new Uint16Array(N_Y * N_XZ);
        this._rowClosed = new Uint16Array(N_Y * N_XZ);     // closedRows()
        this._edgePX = new Uint8Array(N_Y * N_XZ);
        this._edgeNX = new Uint8Array(N_Y * N_XZ);
        this._edgePZ = new Uint16Array(N_Y);
        this._edgeNZ = new Uint16Array(N_Y);
        // The cells of one slice that are looked at (_sweepFace): voxel index, u, v.
        this._cSrc = new Int32Array(maxSlice);
        this._cU   = new Uint16Array(maxSlice);
        this._cV   = new Uint16Array(maxSlice);
        // _sortSections: the indices in their new order (swapped with the
        // opaque sink's each job), and where each section's go.
        this._idxSorted = new U32Buf();
        this._secFill   = new Uint32Array(SECTIONS);
        // The chunk being meshed and the eight round it, (dx + 1) + (dz + 1) · 3
        // (_read): models and flowing water look a block past the chunk's edge.
        this._around = new Array(9).fill(null);
        // The water in low ground of the same nine chunks (voxel index → water block), or null (_wetAt).
        this._wet = new Array(9).fill(null); this._wetAny = false;
        // One quad of flowing water: positions, uvs (_fluidQuad).
        this._fp = new Float32Array(12);
        this._fu = new Float32Array(8);
        // _sheet's: each column's water (top and bottom level, depth); a block's corners and side.
        this._shTop = new Float64Array(4); this._shBot = new Float64Array(4); this._shDep = new Float64Array(4); this._shGnd = new Float64Array(4);
        this._shH = new Float64Array(4); this._shB = new Float64Array(4); this._shS = new Float64Array(4); this._sheetG = 0;
        // Big logs (_logLevel, _logSquare): each cell's square on its level and as a log, worked
        // out once a job; a piece of wood being looked through.
        this._lvCache = new Map();
        this._sqCache = new Map();
        this._sqX = new Int16Array(32);
        this._sqZ = new Int16Array(32);
        this._logCells = false;
        // The wood (branches from WOOD_R up, and big logs), drawn as one surface.
        this._wood = new WoodMesher(this);
    }

    /**
     * Flatten the registry into typed lookup tables.
     *
     * `_solid` is indexed on the hot path (twice per voxel, ~2.3M reads per full
     * chunk mesh) so it is allocated across the whole 16-bit id space — 64 KB —
     * to keep the lookup branch-free even for the SOLID_SENTINEL value.
     *
     * The colour and texture-layer tables are only read once per emitted quad,
     * so they are sized to the registry and indexed by ids that came out of the
     * mask (always real, registered block ids).
     *
     * See-through blocks that draw their own faces are `_cutout` (leaves,
     * glass: into the opaque mesh) or `_glassy` (water, ice: the transparent
     * one). `_airLike` is what a translucent face shows against besides a
     * cutout: air, and model blocks like torches, which do not fill their
     * voxel. All three are read only off the opaque branch of the mask fill.
     *
     * `_blend` is the block's `blend` (how readily natural ground spreads over
     * its neighbours' edges, 0 = takes no part) and `_natural` 1 for the
     * blocks that have one.
     */
    _buildTables() {
        const ids = this.reg.serialize().map(b => b.id);
        const maxId = ids.length ? Math.max(...ids) : 0;
        const n = maxId + 1;

        this._solid       = new Uint8Array(65536);
        this._glassy      = new Uint8Array(65536);
        this._cutout      = new Uint8Array(65536);
        this._airLike     = new Uint8Array(65536);
        this._blend       = new Uint8Array(65536);
        this._natural     = new Float32Array(n);
        this._anyBlend    = false;
        this._model       = new Uint8Array(65536);
        this._modelDef    = [];
        // _join: a fence reaches out to it. _soft: a plant, which stands on the
        // surface of smooth ground. _flow: how much water it is (BlockRegistry
        // `fluid`: 0 none, 1 … 7 flowing, 8 falling, 9 standing). _dam: water
        // does not go into it — anything but air, water, and what water takes
        // away. _shade: it stops light — every opaque cube, and the shapes that
        // say so (slabs, stairs). _rain: where rain stops on it, in sixteenths
        // (0: it falls through).
        this._join        = new Uint8Array(65536);
        this._soft        = new Uint8Array(65536);
        this._flow        = new Uint8Array(65536);
        this._dam         = new Uint8Array(65536).fill(1);
        this._shade       = new Uint8Array(65536);
        this._rain        = new Uint8Array(65536).fill(16);
        // _surf: standing water, whose surface is drawn at WATER_SURFACE.
        this._surf        = new Uint8Array(65536);
        this._dam[0]      = 0;
        this._rain[0]     = 0;
        this._layerTop    = new Int16Array(n).fill(-1);
        this._layerSide   = new Int16Array(n).fill(-1);
        this._layerBottom = new Int16Array(n).fill(-1);
        // Leaves that grow sprigs out of their faces (_emitTuft): the style
        // (TUFT_CODE) and the sprigs' texture layer; and _leafy, any leaves,
        // which a leaf block's face against is not drawn (so no sprig either).
        this._tuftStyle   = new Uint8Array(65536);
        this._layerTuft   = new Int16Array(n).fill(-1);
        this._leafy       = new Uint8Array(65536);
        // _round: leaves drawn as a rounded mass (_emitLeaves), not in the greedy sweep: those that grow sprigs.
        this._round       = new Uint8Array(65536);
        // colors[id*18 + ni*3 + c] — per-face RGB for all six faces.
        this._colors      = new Float32Array(n * 18);
        // glow[id] — full-bright share, 0..127, written into each vertex's normal.w
        this._glow        = new Int8Array(n);
        // light[id] — block light given off, 0..15 (Blocklight.js)
        this._light       = new Uint8Array(65536);
        this._airLike[0]  = 1;

        for (const id of ids) {
            const block = this.reg.get(id);
            if (!block) continue;
            this._solid[id] = this.reg.isSolid(id) ? 1 : 0;
            this._glow[id]  = Math.round((block.glow ?? 0) * 127);
            this._light[id] = block.light ?? 0;
            this._shade[id] = this._solid[id] || block.shade ? 1 : 0;
            this._join[id]  = this._solid[id] || block.joins ? 1 : 0;
            if (block.model && isModel(block.model)) {
                this._model[id]    = 1;
                this._airLike[id]  = 1;
                this._modelDef[id] = compileShape(block);
                this._soft[id]     = block.soft ? 1 : 0;
                this._rain[id]     = Math.max(0, Math.min(16, Math.round(block.rain ?? 0)));
                if (block.wash) this._dam[id] = 0;
            } else if (block.fluid >= 1 && block.fluid <= FLUID_FALL) {
                // Flowing water: drawn by _emitFluids, with a surface of its own.
                this._flow[id] = block.fluid;
                this._dam[id]  = 0;
                this._rain[id] = block.fluid >= FLUID_FALL ? 16 : block.fluid * 2;
            } else if (id !== 0 && !this._solid[id]) {
                if (block.fluid === FLUID_SOURCE) {
                    this._flow[id] = FLUID_SOURCE; this._dam[id] = 0;
                    this._surf[id] = 1; this._rain[id] = Math.round(WATER_SURFACE * 16);
                }
                if (block.render === 'cutout') this._cutout[id] = 1;
                else this._glassy[id] = 1;
            }
            if (this._solid[id] && block.terrainType === 'mesh' && block.blend > 0) {
                this._blend[id] = block.blend;
                this._natural[id] = 1;
                this._anyBlend = true;
            }

            const fe = this.blockFaceMap[id];
            if (fe) {
                const top = fe.top ?? -1;
                this._layerTop[id]    = top;
                this._layerSide[id]   = fe.side   ?? top;
                this._layerBottom[id] = fe.bottom ?? top;
                if (fe.tuft >= 0 && TUFT_CODE[block.tufts]) { this._layerTuft[id] = fe.tuft; this._tuftStyle[id] = TUFT_CODE[block.tufts]; this._round[id] = 1; }
            }
            if (block.leaves) this._leafy[id] = 1;

            for (let ni = 0; ni < 6; ni++) {
                const c = this._faceColor(block, ni);
                const base = id * 18 + ni * 3;
                this._colors[base]     = c[0];
                this._colors[base + 1] = c[1];
                this._colors[base + 2] = c[2];
            }
        }

        // Trunk wood, which a square of draws as one round log (_logSquare): the
        // trunk pieces (branches of r 6 and 7: 1 — a trunk thins from 7 to 6 as
        // it rises) and the blocks of wood a trunk gives, full cubes with the same
        // bark and rings as a trunk (2); _logR, how thick (a block of wood: 7).
        // Told apart by their textures, so a pack's woods join in too.
        this._log = new Uint8Array(65536);
        this._logR = new Uint8Array(65536);
        // _branchR: a branch's thickness (r, sixteenths from its axis), 0 for anything else.
        this._branchR = new Uint8Array(65536);
        const barks = new Set();
        for (const id of ids) {
            const block = this.reg.get(id);
            if (block?.model === 'branch') this._branchR[id] = Math.max(1, Math.min(7, block.shape?.r ?? 1));
            if (block?.model === 'branch' && (block.shape?.r ?? 0) >= LOG_MIN_R && this._layerSide[id] >= 0) {
                this._log[id] = 1;
                this._logR[id] = this._branchR[id];
                barks.add(this._layerSide[id] * 4096 + this._layerTop[id]);
            }
        }
        for (const id of ids) {
            if (this._log[id] === 0 && this._solid[id] === 1 && this._model[id] === 0 && this._layerSide[id] >= 0
                && this.reg.get(id)?.terrainType !== 'mesh' && barks.has(this._layerSide[id] * 4096 + this._layerTop[id])) { this._log[id] = 2; this._logR[id] = 7; }
        }

        // SOLID_SENTINEL stands in for "outside the world" and must cull faces.
        this._solid[SOLID_SENTINEL] = 1;
        this._shade[SOLID_SENTINEL] = 1;
    }

    /**
     * Mesh only the face directions listed in `faceDefIndices` (0–5 indices into FACE_DEFS).
     *   0=+X  1=-X  2=+Y  3=-Y  4=+Z  5=-Z
     *
     * Use [2,3]       for top/bottom (±Y) faces — permanent; never changes on neighbour load.
     * Use [0,1,4,5]   for side (±X, ±Z) faces  — updated when a horizontal neighbour loads.
     *
     * @param {{min:number,max:number}} [yRange] local-Y band that contains blocks.
     *   Faces only exist on solid voxels, so sweeping outside this band can never
     *   produce geometry. Skipping the empty sky is most of a 448-tall column.
     * @param {object} [smooth] smooth-terrain context from SmoothMesher.prepare():
     *   { occ, partial, emit, read }. `occ` replaces the solidity table for the
     *   neighbour test (Mesh blocks hide faces against them), `partial` marks
     *   deformed Mesh voxels the greedy pass must leave alone, `emit(sink)`
     *   appends their custom geometry to the opaque output, and `read(lx, ly,
     *   lz)` reads a voxel up to a block past the chunk on every side — with
     *   it, the tops of natural ground carry their blend code. Omitted in
     *   blocky worlds, where behaviour is exactly as before.
     * @param {boolean} [models] the chunk may hold model blocks (torches,
     *   lanterns): look for them and draw them. worldWorker knows from the
     *   chunk's palette (hasModels), so chunks without any skip the scan.
     * @param {object} [extra] { fluids, diagonals }: the chunk holds flowing
     *   water (hasFluids), and the four diagonal chunks' voxels ("1,1" …), which
     *   the corners of a sloping water surface at the chunk's own corners read.
     */
    meshGroup(voxels, neighbors, faceDefIndices, yRange, smooth = null, models = false, extra = null) {
        const opaque = _resetSink(this._opaque);
        const transp = _resetSink(this._transp);
        this._tq.n = 0;
        const around = this._around, dg = extra?.diagonals;
        around[4] = voxels;
        around[5] = neighbors?.['1,0'] ?? null;  around[3] = neighbors?.['-1,0'] ?? null;
        around[7] = neighbors?.['0,1'] ?? null;  around[1] = neighbors?.['0,-1'] ?? null;
        around[8] = dg?.['1,1'] ?? null;         around[6] = dg?.['-1,1'] ?? null;
        around[2] = dg?.['1,-1'] ?? null;        around[0] = dg?.['-1,-1'] ?? null;
        const wm = extra?.wet ?? null, wet = this._wet;
        this._wetAny = false;
        for (let i = 0; i < 9; i++) {
            wet[i] = wm?.[`${(i % 3) - 1},${((i / 3) | 0) - 1}`] ?? null;
            if (wet[i] !== null) this._wetAny = true;
        }
        // Where the chunk is in the world (leaves' sprigs are turned by a hash of the place).
        this._ox = (extra?.cx | 0) * N_XZ; this._oz = (extra?.cz | 0) * N_XZ;
        this._lvCache.clear(); this._sqCache.clear();
        this._logCells = false;

        const yMin = Math.max(0,       (yRange?.min ?? 0) | 0);
        const yMax = Math.min(N_Y - 1, (yRange?.max ?? (N_Y - 1)) | 0);

        // Resolve neighbour arrays once instead of building a "dx,dz" key string
        // inside the innermost loop.
        const nbr = {
            px: neighbors?.['1,0']  ?? null,
            nx: neighbors?.['-1,0'] ?? null,
            pz: neighbors?.['0,1']  ?? null,
            nz: neighbors?.['0,-1'] ?? null,
        };

        if (yMax >= yMin) {
            // The masks are all zero between slices (a merge clears what it
            // takes); this is for a job that stopped half way.
            this._mask.fill(0);
            this._maskT.fill(0);
            this._buildRows(voxels, nbr, yMin, yMax, smooth ? smooth.occ : this._solid, smooth ? smooth.partial : null);
            for (const i of faceDefIndices) {
                this._sweepFace(FACE_DEFS[i], voxels, nbr, opaque, transp, yMin, yMax, smooth);
            }
        } else {
            // Nothing in the chunk: no rows either (closedRows).
            this._rowSrc.fill(0);
            this._rowOcc.fill(0);
        }

        smooth?.emit?.(opaque);
        if ((models || this._logCells) && yMax >= yMin) this._emitModels(voxels, yMin, yMax, opaque, smooth);
        // The wood: the worker says on which levels the chunks round this one have any.
        const wood = this._wood;
        wood.yLo = N_Y; wood.yHi = -1;
        if (extra?.wood) wood.emit(opaque, markSection, extra.wood.lo, extra.wood.hi);
        if (extra?.fluids && yMax >= yMin) this._emitFluids(voxels, yMin, yMax, transp, smooth ? smooth.occ : this._solid, smooth);
        // Smooth worlds: standing water carried on over the ground of its shore, as far as that is under it.
        if (smooth?.shore && yMax >= yMin) smooth.shore(transp);
        const sections = this._sortSections(opaque);
        this._orderTranslucent(transp);

        const o = _sinkArrays(opaque);
        const t = _sinkArrays(transp);
        return {
            positions:            o.positions,
            tints:                o.tints,
            uvs:                  o.uvs,
            normals:              o.normals,
            indices:              o.indices,
            transparentPositions: t.positions,
            transparentTints:     t.tints,
            transparentUVs:       t.uvs,
            transparentNormals:   t.normals,
            transparentIndices:   t.indices,
            // Tight local-space Y bounds, so the render layer can set a bounding
            // sphere without Three.js scanning every position on the main thread.
            // (The wood drawn here may hang over the chunk's own levels: a neighbour's tree.)
            yMin: wood.yHi >= wood.yLo ? Math.max(0, Math.min(yMin, wood.yLo)) : yMin,
            yMax: wood.yHi >= wood.yLo ? Math.min(N_Y - 1, Math.max(yMax, wood.yHi)) : yMax,
            // Where each section's triangles are in `indices`: section s is
            // indices sections[s] … sections[s + 1] (engine/Visibility.js).
            sections,
        };
    }

    /**
     * Put the opaque mesh's triangles in order of section, lowest first, from
     * the runs markSection noted. Returns Uint32Array(SECTIONS + 1): where
     * each section's indices begin, and where the last ends.
     */
    _sortSections(sink) {
        const offsets = new Uint32Array(SECTIONS + 1);
        const total = sink.idx.n, runs = sink.sec.a, nr = sink.sec.n;
        const fill = this._secFill;
        fill.fill(0);
        // Anything written before the first mark would be section 0's; every
        // writer marks first, so there is nothing.
        const first = nr > 0 ? runs[0] : total;
        fill[0] = first;
        for (let r = 0; r < nr; r += 2) {
            const end = r + 2 < nr ? runs[r + 2] : total;
            fill[runs[r + 1]] += end - runs[r];
        }
        let at = 0;
        for (let k = 0; k < SECTIONS; k++) { offsets[k] = at; at += fill[k]; fill[k] = offsets[k]; }
        offsets[SECTIONS] = at;
        if (total === 0) return offsets;

        const sorted = this._idxSorted;
        sorted.n = 0;
        const out = sorted.reserve(total), src = sink.idx.a;
        for (let i = 0; i < first; i++) out[fill[0]++] = src[i];
        for (let r = 0; r < nr; r += 2) {
            const end = r + 2 < nr ? runs[r + 2] : total, sec = runs[r + 1];
            let o = fill[sec];
            for (let i = runs[r]; i < end; i++) out[o++] = src[i];
            fill[sec] = o;
        }
        sorted.n = total;
        // The sink takes the sorted buffer; its old one is next job's scratch.
        this._idxSorted = sink.idx;
        sink.idx = sorted;
        return offsets;
    }

    /**
     * For the chunk meshGroup was last given: a word for each row of sixteen
     * cells along x (rows numbered y · 16 + z), with a bit for each cell that
     * is a full opaque cube — what sight cannot pass through. For
     * engine/Visibility.js (connectivityOfRows), which then has no voxel to
     * read. In a smooth world a Mesh voxel cut to a shape is not one.
     */
    closedRows() {
        const src = this._rowSrc, occ = this._rowOcc, out = this._rowClosed;
        for (let i = 0; i < out.length; i++) out[i] = src[i] & occ[i];
        return out;
    }

    /** Full mesh — all 6 face directions. */
    mesh(voxels, neighbors, yRange) {
        return this.meshGroup(voxels, neighbors, [0, 1, 2, 3, 4, 5], yRange);
    }

    /** Whether any id in `palette` is a model block, or leaves that grow sprigs (worldWorker, before meshing). */
    hasModels(palette) {
        for (let i = 0; i < palette.length; i++) if (this._model[palette[i]] === 1 || this._tuftStyle[palette[i]] !== 0) return true;
        return false;
    }

    /** Whether any id in `palette` is leaves drawn round (worldWorker: their corners read the diagonal chunks). */
    hasRound(palette) {
        for (let i = 0; i < palette.length; i++) if (this._round[palette[i]] === 1) return true;
        return false;
    }

    /**
     * Whether any id in `palette` is wood the WoodMesher draws: a branch from
     * WOOD_R up, or trunk wood, a square of which is a log (worldWorker: its
     * surface reaches into the chunks round it, which read it).
     */
    hasWood(palette) {
        for (let i = 0; i < palette.length; i++) { const id = palette[i]; if (this._log[id] !== 0 || this._branchR[id] >= WOOD_R) return true; }
        return false;
    }

    /** Whether any id in `palette` is flowing water (worldWorker, before meshing). */
    hasFluids(palette) {
        for (let i = 0; i < palette.length; i++) { const f = this._flow[palette[i]]; if (f !== 0 && f !== FLUID_SOURCE) return true; }
        return false;
    }

    /**
     * The voxel at chunk-local (lx, ly, lz) of the chunk being meshed, up to a
     * chunk past it on every side; SOLID_SENTINEL outside the world and where
     * no chunk is.
     */
    _read(lx, ly, lz) {
        if (ly < 0 || ly >= N_Y) return SOLID_SENTINEL;
        const dx = lx < 0 ? -1 : lx >= N_XZ ? 1 : 0, dz = lz < 0 ? -1 : lz >= N_XZ ? 1 : 0;
        const a = this._around[(dx + 1) + (dz + 1) * 3];
        if (a === null) return SOLID_SENTINEL;
        return a[(lx - dx * N_XZ) + ly * SY + (lz - dz * N_XZ) * SZ];
    }

    /** The water in the low ground at chunk-local (lx, ly, lz), up to a chunk past it (WaterSimulator: water in ground lower than 60% of its block), or 0. */
    _wetAt(lx, ly, lz) {
        if (!this._wetAny || ly < 0 || ly >= N_Y) return 0;
        const dx = lx < 0 ? -1 : lx >= N_XZ ? 1 : 0, dz = lz < 0 ? -1 : lz >= N_XZ ? 1 : 0;
        const m = this._wet[(dx + 1) + (dz + 1) * 3];
        return m === null ? 0 : (m.get((lx - dx * N_XZ) + ly * SY + (lz - dz * N_XZ) * SZ) ?? 0);
    }

    /** _read, but where low ground holds water, that water: what the water at a place is. */
    _wr(lx, ly, lz) {
        const id = this._read(lx, ly, lz);
        if (!this._wetAny || this._flow[id] !== 0) return id;
        return this._wetAt(lx, ly, lz) || id;
    }

    // ── Big logs ────────────────────────────────────────────────────────────────
    // The user, 2026-12-05: "When logs are in a 2x2 - 5x5, the logs should mesh
    // together to make it look like a singular log" — placed wood too; and on
    // 12-06, of the first try, "highly imperfect". A square of trunk wood on one
    // level (thick branches, r 5 and up, and the blocks of wood a trunk gives),
    // the whole of the wood of its kind joined to it there, that goes on up or
    // down for as many levels as it is wide (3 at most: a floor of logs is not a
    // log), is drawn as one round log: n blocks across less what its wood is
    // thinner than a block (as a trunk piece r is 2r sixteenths), so a trunk
    // that thins as it rises thins as one. Where it meets a smaller square of the
    // same wood, or one branch, above or below it, the bigger tapers into it in
    // its last level instead of ending flat. Each cell draws what of it lies in
    // the cell, so it needs no cell of its own beyond its square. What stops a
    // body and what the crosshair meets are still the blocks.

    /** Whether the block `id` beside the chunk, at chunk-local (lx, ly, lz), hides a face drawn against it (_buildRows). */
    _hides(occ, id, lx, ly, lz) {
        if (occ[id] !== 1) return 0;
        return this._log[id] !== 0 && this._logSquare(lx, ly, lz) >= 0 ? 0 : 1;
    }

    /**
     * The square of trunk wood the block at chunk-local (lx, ly, lz) is part
     * of on its own level, as (x0 + 32) | (z0 + 32) << 8 | n << 16 | r << 20:
     * its corner, its size and the thinnest wood in it (a block of wood is 7);
     * -1 if it is no such square's (not trunk wood; alone; part of a piece of
     * wood that is not a square, or is bigger than 5 × 5). The same for every
     * cell of the piece, in every chunk that reads it: it reads only that
     * level's wood, up to 4 blocks past the cell.
     */
    _logLevel(lx, ly, lz) {
        if (ly < 0 || ly >= N_Y) return -1;
        const key = (lx + 32) | ((lz + 32) << 7) | (ly << 14);
        const known = this._lvCache.get(key);
        if (known !== undefined) return known;
        const log = this._log, side = this._layerSide, logR = this._logR;
        const id0 = this._read(lx, ly, lz);
        if (log[id0] === 0) { this._lvCache.set(key, -1); return -1; }
        const kind = side[id0], xs = this._sqX, zs = this._sqZ, most = LOG_MOST * LOG_MOST;
        xs[0] = lx; zs[0] = lz;
        let n = 1, head = 0, x0 = lx, x1 = lx, z0 = lz, z1 = lz, over = false, r = logR[id0];
        walk: while (head < n) {
            const x = xs[head], z = zs[head];
            head++;
            for (let d = 0; d < 4; d++) {
                const nx = x + DX4[d], nz = z + DZ4[d];
                let seen = false;
                for (let k = 0; k < n; k++) if (xs[k] === nx && zs[k] === nz) { seen = true; break; }
                if (seen) continue;
                // Beyond the chunks round this one: so far from where it began it is no square.
                if (nx < -N_XZ || nx >= 2 * N_XZ || nz < -N_XZ || nz >= 2 * N_XZ) { over = true; break walk; }
                const id = this._read(nx, ly, nz);
                if (log[id] === 0 || side[id] !== kind) continue;
                if (n === most) { over = true; break walk; }
                xs[n] = nx; zs[n] = nz; n++;
                if (logR[id] < r) r = logR[id];
                if (nx < x0) x0 = nx; else if (nx > x1) x1 = nx;
                if (nz < z0) z0 = nz; else if (nz > z1) z1 = nz;
            }
        }
        const w = x1 - x0 + 1;
        const sq = !over && w >= 2 && w <= LOG_MOST && z1 - z0 + 1 === w && n === w * w
            ? (x0 + 32) | ((z0 + 32) << 8) | (w << 16) | (r << 20) : -1;
        for (let k = 0; k < n; k++) this._lvCache.set((xs[k] + 32) | ((zs[k] + 32) << 7) | (ly << 14), sq);
        return sq;
    }

    /**
     * _logLevel where the square is a log: the same square goes on up or down
     * for at least as many levels as it is wide, or 3 (LOG_TALL); else -1.
     */
    _logSquare(lx, ly, lz) {
        const key = (lx + 32) | ((lz + 32) << 7) | (ly << 14);
        const known = this._sqCache.get(key);
        if (known !== undefined) return known;
        const lv = this._logLevel(lx, ly, lz);
        let sq = -1;
        if (lv >= 0) {
            const F = lv & LOG_FOOT, need = Math.min((lv >>> 16) & 7, LOG_TALL);
            let h = 1;
            for (let y = ly + 1; h < need; y++, h++) { const o = this._logLevel(lx, y, lz); if (o < 0 || (o & LOG_FOOT) !== F) break; }
            for (let y = ly - 1; h < need; y--, h++) { const o = this._logLevel(lx, y, lz); if (o < 0 || (o & LOG_FOOT) !== F) break; }
            if (h >= need) sq = lv;
        }
        this._sqCache.set(key, sq);
        return sq;
    }

    /** Draw every model block in the band (BlockModels.js), and the sprigs leaves grow (_emitTuft). */
    _emitModels(voxels, yMin, yMax, sink, smooth) {
        const model = this._model, tuft = this._tuftStyle, log = this._logCells ? this._log : NO_LOGS, branchR = this._branchR;
        const tables = { top: -1, side: -1, bottom: -1, color: [1, 1, 1], glow: 0 };
        // What connCode reads, made once: the block beside the one being drawn, its shape, whether a fence reaches to it.
        if (!this._idAt) {
            this._idAt = (dx, dz, dy = 0) => this._read(_cx + dx, _cy + dy, _cz + dz);
            this._shapeOf = (id) => this._modelDef[id];
            this._joinOf = (id) => this._join[id] === 1;
        }
        for (let lz = 0; lz < N_XZ; lz++) {
            for (let ly = yMin; ly <= yMax; ly++) {
                const row = ly * SY + lz * SZ;
                for (let lx = 0; lx < N_XZ; lx++) {
                    const id = voxels[row + lx];
                    // The wood is drawn as one surface (WoodMesher): branches from WOOD_R up, and
                    // squares of trunk wood (big logs). Thinner branches, twigs, are tubes of their own.
                    if (log[id] !== 0 && this._logSquare(lx, ly, lz) >= 0) continue;
                    if (branchR[id] >= WOOD_R) continue;
                    if (model[id] !== 1) {
                        if (tuft[id] !== 0) this._emitLeaves(sink, lx, ly, lz, id, tuft[id]);
                        continue;
                    }
                    markSection(sink, ly >> SECTION_SHIFT);   // a model is inside its own cell
                    const cb = id * 18 + 2 * 3;   // the top face's colour
                    tables.top    = this._layerTop[id];
                    tables.side   = this._layerSide[id];
                    tables.bottom = this._layerBottom[id];
                    tables.color[0] = this._colors[cb];
                    tables.color[1] = this._colors[cb + 1];
                    tables.color[2] = this._colors[cb + 2];
                    tables.glow = this._glow[id];
                    const shape = this._modelDef[id];
                    // A fence reaches out to what stands beside it; stairs turn a corner; a row of chairs is a bench.
                    let conn = 0;
                    if (shape.connect) {
                        _cx = lx; _cy = ly; _cz = lz;
                        conn = connCode(shape, this._idAt, this._shapeOf, this._joinOf);
                    }
                    // A plant on smooth ground stands on the surface, not on the top of the voxel under it.
                    let lift = 0;
                    if (smooth && this._soft[id] === 1 && ly > 0 && smooth.isMesh?.(voxels[row + lx - SY])) lift = smooth.topHeight(lx, ly - 1, lz) - 1;
                    tables.ox = this._ox; tables.oz = this._oz;     // where the chunk is: a plant's own turn (BlockModels)
                    emitModel(sink, lx, ly, lz, shape, tables, conn, lift);
                }
            }
        }
    }

    // ── Leaves that are not cubes ───────────────────────────────────────────────
    //
    // A leaf block is still drawn as a cube in the greedy pass — a solid mass
    // of leaves, so a crown is not see-through — and out of every face of it
    // that is open to the air grows a sprig: a card cut out of its tuftTexture,
    // standing off the face, turned and bent a different way for each block
    // (a hash of where it is), so the edge of a crown is leaves and not the
    // edge of a cube. One card a face, seen from outside (two triangles);
    // conifers' needles stand closer ('needle'); a willow's underside hangs in
    // strands, two crossed cards seen from both sides ('hang'). The sprigs are
    // in the leaves' run of texture layers, so they sway with the leaves.

    /**
     * A block of leaves drawn round (the user, 2026-12-02: "The trees and
     * leaves are blocky. They need to be smooth and round"): each face of it
     * open to the air, its corners drawn in or out by how many of the eight
     * blocks round each are leaves or solid (LEAF_PULL) — the same corner for
     * every face that shares it, so the crown is one closed surface — with a
     * normal of its own at every corner, pointing away from the leaves round
     * it, so the crown is shaded round. Then its sprigs, out of the faces as
     * they are drawn.
     */
    _emitLeaves(sink, lx, ly, lz, id, style) {
        const leafy = this._leafy, solid = this._solid, cache = this._leafCorners ?? (this._leafCorners = new Float64Array(48));
        let known = 0;
        const shift = this._leafShift ?? (this._leafShift = new Float64Array(18));
        // A face is drawn as a grid of three by three: its corners, the middle
        // of each edge and its middle (q: x y z, normal x y z, u v — nine of them).
        const q = this._leafGrid ?? (this._leafGrid = new Float64Array(72));
        const glow = this._glow[id];
        for (let d = 0; d < 6; d++) {
            const F = TUFT_FACES[d], L = LEAF_FACES[d];
            shift[d * 3] = shift[d * 3 + 1] = shift[d * 3 + 2] = 0;
            const nb = this._read(lx + F.dx, ly + F.dy, lz + F.dz);
            if (leafy[nb] === 1 || solid[nb] === 1) continue;
            const layer = d === 2 ? this._layerTop[id] : d === 3 ? this._layerBottom[id] : this._layerSide[id];
            const fy = ly + F.dy;
            markSection(sink, (fy < 0 ? 0 : fy >= N_Y ? N_Y - 1 : fy) >> SECTION_SHIFT);
            // The corners (grid 0, 2, 8, 6 — round the face as LEAF_FACES has them).
            for (let k = 0; k < 4; k++) {
                const o = L.c[k], ci = o[0] | (o[1] << 1) | (o[2] << 2), at = ci * 6, g = LEAF_GRID_CORNER[k] * 8;
                if (!(known & (1 << ci))) { this._leafCorner(lx + o[0], ly + o[1], lz + o[2], cache, at, F); known |= 1 << ci; }
                q[g]     = lx + o[0] + cache[at];     q[g + 1] = ly + o[1] + cache[at + 1]; q[g + 2] = lz + o[2] + cache[at + 2];
                q[g + 3] = cache[at + 3];             q[g + 4] = cache[at + 4];             q[g + 5] = cache[at + 5];
                q[g + 6] = o[L.a];                    q[g + 7] = o[L.b];
                _leafOdd[g >> 3] = this._leafOddCorner[ci];
            }
            // The middle of each edge that bends: on the arc its two corners' normals make
            // (_leafEdge), so the face beside, which shares the edge, draws the same point —
            // and an edge that runs straight has none, from either face.
            let bent = 0;
            for (let k = 0; k < 4; k++) {
                const push = _leafEdge(q, LEAF_GRID_CORNER[k] * 8, LEAF_GRID_CORNER[(k + 1) & 3] * 8, LEAF_GRID_EDGE[k] * 8, F.n);
                if (push > LEAF_BEND || push < -LEAF_BEND) bent |= 1 << k;
            }
            const bulge = this._leafMiddle(q, F, d, lx, ly, lz);
            const sx = d * 3;
            shift[sx] = q[32] - (lx + 0.5 + F.n[0] * 0.5);
            shift[sx + 1] = q[33] - (ly + 0.5 + F.n[1] * 0.5);
            shift[sx + 2] = q[34] - (lz + 0.5 + F.n[2] * 0.5);
            const base = (sink.pos.n / 3) | 0;
            if (bent === 0 && bulge <= LEAF_BEND) {
                // Flat (a wall of a crown, a straight run of its edge): two triangles, as a cube's face.
                for (let k = 0; k < 4; k++) this._leafVertex(sink, q, LEAF_GRID_CORNER[k] * 8, layer, glow);
                sink.idx.push6(base, base + 1, base + 2, base, base + 2, base + 3);
                continue;
            }
            // Round: a fan about its middle, through each corner and the middle of each edge that bends.
            this._leafVertex(sink, q, 32, layer, glow);
            let n = 0;
            for (let k = 0; k < 4; k++) {
                this._leafVertex(sink, q, LEAF_GRID_CORNER[k] * 8, layer, glow); n++;
                if (bent & (1 << k)) { this._leafVertex(sink, q, LEAF_GRID_EDGE[k] * 8, layer, glow); n++; }
            }
            for (let i = 0; i < n; i++) {
                const a = base + 1 + i, b = base + 1 + (i + 1) % n;
                sink.idx.push3(a, b, base);
            }
        }
        this._emitTuft(sink, lx, ly, lz, id, style, shift);
    }

    /**
     * The middle of a face of a round crown (grid point 4): where the arcs its
     * two diagonals' corners make meet, never further out than the face
     * itself, with the normal of its four corners. How far it stands off the
     * middle of its corners.
     */
    _leafMiddle(q, F, d, lx, ly, lz) {
        let x = 0, y = 0, z = 0, nx = 0, ny = 0, nz = 0;
        for (let k = 0; k < 4; k++) {
            const g = LEAF_GRID_CORNER[k] * 8;
            x += q[g]; y += q[g + 1]; z += q[g + 2];
            nx += q[g + 3]; ny += q[g + 4]; nz += q[g + 5];
        }
        x *= 0.25; y *= 0.25; z *= 0.25;
        // Out along the face's normal by the bulge of the two diagonals, on average.
        const n = F.n;
        const out = 0.5 * (_leafBow(q, 0, 64, n) + _leafBow(q, 16, 48, n));
        let px = x + n[0] * out, py = y + n[1] * out, pz = z + n[2] * out;
        // No further out than the face of the voxel.
        const plane = n[0] !== 0 ? lx + (n[0] > 0 ? 1 : 0) : n[1] !== 0 ? ly + (n[1] > 0 ? 1 : 0) : lz + (n[2] > 0 ? 1 : 0);
        const ax = n[0] !== 0 ? 0 : n[1] !== 0 ? 1 : 2, sgn = n[ax];
        const at = ax === 0 ? px : ax === 1 ? py : pz;
        if ((at - plane) * sgn > 0) { if (ax === 0) px = plane; else if (ax === 1) py = plane; else pz = plane; }
        q[32] = px; q[33] = py; q[34] = pz;
        const l = Math.hypot(nx, ny, nz);
        if (l > 0.2) { q[35] = nx / l; q[36] = ny / l; q[37] = nz / l; } else { q[35] = n[0]; q[36] = n[1]; q[37] = n[2]; }
        q[38] = 0.5; q[39] = 0.5;
        return Math.hypot(px - x, py - y, pz - z);
    }

    /** One point of a round crown's face (q at g) into the opaque sink. */
    _leafVertex(sink, q, g, layer, glow) {
        sink.pos.push3(q[g], q[g + 1], q[g + 2]);
        sink.col.push3(0, 0, 0);
        sink.lay.push1(layer);
        sink.nrm.push4(Math.round(q[g + 3] * 127), Math.round(q[g + 4] * 127), Math.round(q[g + 5] * 127), glow);
        sink.uv.push2(q[g + 6], q[g + 7]);
    }

    /**
     * The corner of a crown at lattice point (X, Y, Z): how far it is drawn in
     * or out, and its normal, into out[at … at + 5]. (F: the face asking, whose
     * normal it takes where the blocks round it say nothing.)
     */
    _leafCorner(X, Y, Z, out, at, F) {
        const leafy = this._leafy, solid = this._solid;
        let n = 0, sx = 0, sy = 0, sz = 0;
        for (let k = 0; k < 8; k++) {
            const ox = k & 1, oy = (k >> 1) & 1, oz = k >> 2;
            const id = this._read(X - 1 + ox, Y - 1 + oy, Z - 1 + oz);
            if (leafy[id] === 1 || solid[id] === 1) { n++; sx += ox - 0.5; sy += oy - 0.5; sz += oz - 0.5; }
        }
        // In toward the blocks there, where there are few (a corner, an edge of the crown); out toward the air, where it is a hollow.
        const k = n < 4 ? LEAF_PULL[n] / n : n > 4 ? -LEAF_PULL[n] / (8 - n) : 0;
        out[at] = sx * k; out[at + 1] = sy * k; out[at + 2] = sz * k;
        const l = Math.hypot(sx, sy, sz), odd = this._leafOddCorner ?? (this._leafOddCorner = new Uint8Array(8));
        if (l > 1e-6) { out[at + 3] = -sx / l; out[at + 4] = -sy / l; out[at + 5] = -sz / l; odd[at / 6] = 0; }
        else { out[at + 3] = F.n[0]; out[at + 4] = F.n[1]; out[at + 5] = F.n[2]; odd[at / 6] = 1; }
        // A flat layer (four, all on one side along one axis): rounded further by the ring round it (LEAF_DOME).
        if (n === 4 && Math.abs(sx) + Math.abs(sy) + Math.abs(sz) === 2) {
            const a = sx !== 0 ? 0 : sy !== 0 ? 1 : 2, sg = (a === 0 ? sx : a === 1 ? sy : sz) > 0 ? 1 : -1;
            const b = (a + 1) % 3, c = (a + 2) % 3, layer = sg > 0 ? 0 : -1;
            let open = 0, tb = 0, tc = 0;
            const P = [X, Y, Z], q = [0, 0, 0];
            for (let i = -2; i <= 1; i++) for (let j = -2; j <= 1; j++) {
                if ((i === -1 || i === 0) && (j === -1 || j === 0)) continue;
                q[a] = P[a] + layer; q[b] = P[b] + i; q[c] = P[c] + j;
                const id = this._read(q[0], q[1], q[2]);
                if (leafy[id] === 1 || solid[id] === 1) continue;
                open++; tb += i + 0.5; tc += j + 0.5;
            }
            if (open > 0) {
                out[at + a] += sg * LEAF_DOME * open / 12;
                const tl = Math.hypot(tb, tc), lean = LEAF_LEAN * open / 12;
                if (tl > 1e-6) {
                    out[at + 3 + b] += tb / tl * lean; out[at + 3 + c] += tc / tl * lean;
                    const nl = Math.hypot(out[at + 3], out[at + 4], out[at + 5]);
                    out[at + 3] /= nl; out[at + 4] /= nl; out[at + 5] /= nl;
                }
            }
        }
    }

    /**
     * The sprigs of the leaf block `id` at (lx, ly, lz): one out of each face
     * open to the air — moved with the face as it is drawn (`shift`, three
     * numbers a face, from _emitLeaves).
     */
    _emitTuft(sink, lx, ly, lz, id, style, shift = null) {
        const layer = this._layerTuft[id];
        const wx = lx + this._ox, wz = lz + this._oz;
        for (let d = 0; d < 6; d++) {
            const F = TUFT_FACES[d];
            if (this._read(lx + F.dx, ly + F.dy, lz + F.dz) !== 0) continue;     // only where it meets the air
            let h = (Math.imul(wx, 73856093) ^ Math.imul(ly, 19349663) ^ Math.imul(wz, 83492791) ^ Math.imul(d + 1, 2654435761)) >>> 0;
            const rnd = () => { h = (Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0; return (h >>> 8) / 16777216; };
            const fy = ly + F.dy;
            markSection(sink, (fy < 0 ? 0 : fy >= N_Y ? N_Y - 1 : fy) >> SECTION_SHIFT);   // seen from the cell in front of it
            if (style === TUFT_HANG && d === 3) { this._hangTuft(sink, lx, ly, lz, layer, rnd); continue; }
            const needle = style === TUFT_NEEDLE;
            const off = needle ? 0.04 + 0.08 * rnd() : 0.08 + 0.16 * rnd();
            const s = needle ? 0.5 + 0.1 * rnd() : 0.58 + 0.14 * rnd();
            const th = rnd() * Math.PI * 2, cs = Math.cos(th) * s, sn = Math.sin(th) * s;
            const n = F.n, u = F.u, v = F.v;
            let cx = lx + 0.5 + n[0] * (0.5 + off), cy = ly + 0.5 + n[1] * (0.5 + off), cz = lz + 0.5 + n[2] * (0.5 + off);
            if (shift) { cx += shift[d * 3]; cy += shift[d * 3 + 1]; cz += shift[d * 3 + 2]; }
            // Bent: each corner further out or in a little (a top one more out:
            // the crown's outline is bumpy, not flat-topped).
            const lo = d === 2 ? -0.05 : -0.14, span = needle ? 0.2 : d === 2 ? 0.42 : 0.34;
            const base = (sink.pos.n / 3) | 0;
            for (let k = 0; k < 4; k++) {
                const a = TUFT_CX[k], b = TUFT_CY[k];
                const pu = a * cs - b * sn, pv = a * sn + b * cs, w = lo + span * rnd();
                sink.pos.push3(cx + u[0] * pu + v[0] * pv + n[0] * w, cy + u[1] * pu + v[1] * pv + n[1] * w, cz + u[2] * pu + v[2] * pv + n[2] * w);
                sink.col.push3(0, 0, 0);
                sink.lay.push1(layer);
                sink.nrm.push4(F.l[0], F.l[1], F.l[2], 0);
                sink.uv.push2(a < 0 ? TUFT_UV0 : TUFT_UV1, b < 0 ? TUFT_UV0 : TUFT_UV1);
            }
            sink.idx.push6(base, base + 1, base + 2, base, base + 2, base + 3);
        }
    }

    /** A willow's underside: two crossed strands hanging into the air below, seen from both sides. */
    _hangTuft(sink, lx, ly, lz, layer, rnd) {
        const len = 0.55 + 0.4 * rnd(), th = rnd() * Math.PI;
        const y0 = ly + 0.04, y1 = ly - len;
        for (let p = 0; p < 2; p++) {
            const a = th + p * Math.PI / 2, ca = Math.cos(a) * 0.46, sa = Math.sin(a) * 0.46;
            const X = [lx + 0.5 - ca, lx + 0.5 + ca], Z = [lz + 0.5 - sa, lz + 0.5 + sa];
            const base = (sink.pos.n / 3) | 0;
            for (let k = 0; k < 4; k++) {
                const e = k === 1 || k === 2 ? 1 : 0, top = k >= 2;
                sink.pos.push3(X[e], top ? y0 : y1, Z[e]);
                sink.col.push3(0, 0, 0);
                sink.lay.push1(layer);
                sink.nrm.push4(0, 127, 0, 0);
                sink.uv.push2(e ? TUFT_UV1 : TUFT_UV0, top ? TUFT_UV1 : TUFT_UV1 - (TUFT_UV1 - TUFT_UV0) * len);
            }
            sink.idx.push6(base, base + 1, base + 2, base, base + 2, base + 3);
            sink.idx.push6(base, base + 2, base + 1, base, base + 3, base + 2);
        }
    }

    // ── Flowing water ───────────────────────────────────────────────────────────
    //
    // A block of flowing water holds less the further it is from where it
    // comes from (its level, 7 … 1). Drawn as cubes of those heights it would
    // be a staircase; instead each corner of a block's surface is at a height
    // worked out from the (up to four) blocks that meet there, and they all
    // work it out alike, so the surface is one sheet, sloping down from the
    // source to nothing at the edge of the flow. A corner that standing water,
    // falling water or water under more water touches is at the full height —
    // which is where the cube of standing water beside it has its top.

    /** The height (0 … 1) of the water surface at the lattice corner (X, Z) on level ly. */
    _fluidCorner(X, ly, Z) {
        const flow = this._flow, dam = this._dam;
        let sum = 0, n = 0;
        for (let k = 0; k < 4; k++) {
            const x = X - (k & 1), z = Z - (k >> 1);
            const id = this._wr(x, ly, z), f = flow[id];
            if (f !== 0) {
                if (flow[this._wr(x, ly + 1, z)] !== 0) return 1;             // more water over it: full
                if (f >= FLUID_FALL) return f === FLUID_SOURCE ? WATER_SURFACE : 1;
                sum += f / 8; n++;
            } else if (dam[id] === 0) n++;          // open: the water thins out toward it
        }
        return n > 0 ? Math.max(0.03, sum / n) : 0.03;
    }

    /**
     * One quad of water, twice (once facing each way), noted for
     * _orderTranslucent. The four corners are in _fp, in the order a face
     * turned toward + on `faceAxis` has them (see _greedyMerge), their uvs in _fu.
     */
    _fluidQuad(sink, faceAxis, plane, layer, nx, ny, nz) {
        const p = this._fp, u = this._fu;
        const base = (sink.pos.n / 3) | 0;
        for (let side = 0; side < 2; side++) {
            const sx = side ? -nx : nx, sy = side ? -ny : ny, sz = side ? -nz : nz;
            for (let k = 0; k < 4; k++) {
                sink.pos.push3(p[k * 3], p[k * 3 + 1], p[k * 3 + 2]);
                sink.col.push3(0, 0, 0);
                sink.lay.push1(layer);
                sink.nrm.push4(sx, sy, sz, 0);
                sink.uv.push2(u[k * 2], u[k * 2 + 1]);
            }
        }
        this._tq.push3(_translucentKey(faceAxis, true, plane), base, 1);
        this._tq.push3(_translucentKey(faceAxis, false, plane), base + 4, 0);
    }

    /**
     * Smooth worlds: how far below the bottom of its block the ground under a
     * flow is at the lattice corner (X, Z) of level ly (0 … 1). A flow on a
     * hillside lies on the slope (the user, 2026-12-05: "Water needs to adapt
     * to mesh to avoid making water surface appear floating at a slope"): drawn
     * standing on the bottom of its block, it hung in the air wherever the
     * ground under it was cut away. The ground's corner is the one every voxel
     * round that corner draws, so every flow that shares the corner comes down
     * as far, and the sheet stays whole.
     */
    _groundDrop(smooth, X, ly, Z) {
        if (!smooth?.corner || ly <= 0) return 0;
        let mesh = false;
        for (let k = 0; k < 4; k++) {
            const id = this._read(X - (k & 1), ly - 1, Z - (k >> 1));
            if (smooth.isMesh(id)) {
                if (this._wetAt(X - (k & 1), ly - 1, Z - (k >> 1)) !== 0) return 0;   // water in the ground under it holds it up
                mesh = true;
            }
            else if (this._solid[id] === 1) return 0;       // a block that is a cube holds the corner up
        }
        if (!mesh) return 0;
        const c = smooth.corner(X, ly - 1, Z);
        return c >= 1 ? 0 : Math.min(1, 1 - c);
    }

    /**
     * Smooth worlds: a stream down a hillside, at the lattice corner (X, Z) of
     * the block on level ly — the height of the water's surface there, or NaN
     * where it is drawn level by level as before. The water simulator makes a
     * slope of steps: a flow on each level and, where the ground steps down, a
     * flow over a fall one block high. On smooth ground the step is a ramp, and
     * drawn level by level the fall stood up a block over it, its sides a fin
     * of water across the stream at every step (the user, 2026-12-06: "Water
     * needs to adapt to mesh to avoid making water surface appear floating over
     * a slope"). Here such a corner is at one height for every block that draws
     * it, at whatever level: the ground under the water there (the highest of
     * the ground under each column's water, as the smooth mesher draws it), and
     * the depth of the water round it (a column with a fall in it, at least
     * SHEET_FALL_DEPTH). Into _sheetG: that ground.
     *
     * Only where a column's water is a flow, or a flow over one fall standing on
     * smooth ground; where the columns round it hold one at different levels,
     * or one of those. Standing water and a waterfall (falls over falls) are
     * drawn as before, and so is a stream on one level (its corners come down
     * with the ground under it: _groundDrop).
     */
    _sheet(X, ly, Z, smooth) {
        const flow = this._flow, top = this._shTop, bot = this._shBot, dep = this._shDep, gnd = this._shGnd;
        let step = false, lo = Infinity, hi = -Infinity, cols = 0;
        for (let k = 0; k < 4; k++) {
            const x = X - (k & 1), z = Z - (k >> 1);
            // The column's water near this level — the same water whichever of its blocks asks.
            const y0 = flow[this._wr(x, ly, z)] !== 0 ? ly : flow[this._wr(x, ly + 1, z)] !== 0 ? ly + 1 : flow[this._wr(x, ly - 1, z)] !== 0 ? ly - 1 : NaN;
            if (y0 !== y0) { top[k] = -1e9; continue; }
            let a = y0, b = y0;
            while (a < y0 + 3 && flow[this._wr(x, a + 1, z)] !== 0) a++;
            while (b > y0 - 3 && flow[this._wr(x, b - 1, z)] !== 0) b--;
            const ft = flow[this._wr(x, a, z)];
            if (ft >= FLUID_FALL || a - b > 1) return NaN;               // standing water on top, a waterfall
            // The ground under the column's water: under its lowest block — or, water in low
            // ground, that block's own ground (the fall down a ramp is in the ramp).
            const inG = this._wetAt(x, b, z) !== 0;
            gnd[k] = inG ? b : b - 1;
            if (a !== b) {
                if (flow[this._wr(x, b, z)] !== FLUID_FALL || (!inG && !smooth.isMesh(this._read(x, b - 1, z)))) return NaN;
                step = true;
            }
            top[k] = a; bot[k] = b; dep[k] = a !== b ? Math.max(ft / 8, SHEET_FALL_DEPTH) : ft / 8;
            if (a < lo) lo = a;
            if (a > hi) hi = a;
            cols++;
        }
        if (cols === 0 || (!step && lo === hi)) return NaN;
        let g = -Infinity, sum = 0, n = 0;
        for (let k = 0; k < 4; k++) {
            if (top[k] === -1e9) {
                // A column with no water: open, the water thins out toward it; ground, not counted.
                if (this._dam[this._read(X - (k & 1), hi, Z - (k >> 1))] === 0) n++;
                continue;
            }
            const gy = this._groundUnder(smooth, X, gnd[k], Z);
            if (gy > g) g = gy;
            sum += dep[k]; n++;
        }
        this._sheetG = g;
        return g + Math.max(0.03, sum / n);
    }

    /** The top of the ground at the lattice corner (X, Z) of level y: as every voxel round it draws it. */
    _groundUnder(smooth, X, y, Z) {
        let mesh = false;
        for (let k = 0; k < 4; k++) {
            const id = this._read(X - (k & 1), y, Z - (k >> 1));
            if (smooth.isMesh(id)) mesh = true;
            else if (this._solid[id] === 1) return y + 1;       // a cube holds the corner up
        }
        return mesh ? y + clamp01(smooth.corner(X, y, Z)) : y + 1;
    }

    _emitFluids(voxels, yMin, yMax, sink, occ, smooth = null) {
        const flow = this._flow, p = this._fp, u = this._fu;
        // (Its texture's v is one tile up: a side that comes down below its block has no negative coordinate to pack.)
        const set = (k, x, y, z, s, t) => { p[k * 3] = x; p[k * 3 + 1] = y; p[k * 3 + 2] = z; u[k * 2] = s; u[k * 2 + 1] = t + 1; };
        // A corner's surface comes down with the ground under it — not where it meets standing,
        // falling or covered water, whose height is that water's (it is not drawn here).
        const sinks = (h, X, ly, Z) => (h >= WATER_SURFACE - 1e-6 ? 0 : this._groundDrop(smooth, X, ly, Z));
        // Smooth worlds: a side against ground on its own level shows above that ground's surface.
        const groundAt = (X, ly, Z) => (smooth?.corner ? clamp01(smooth.corner(X, ly, Z)) : 1);
        // One block of flowing water — or, `wet`, the water in a block of low ground (WaterSimulator):
        // drawn the same, but with no bottom (the ground is under it), its surface never let down to
        // the ground under its block (it is in that ground), and its sides a little inside the block.
        const cell = (lx, ly, lz, id, f, wet) => {
                    const e = wet ? WET_INSET : 0;
                    const layer = this._layerTop[id];
                    const up = this._wr(lx, ly + 1, lz);
                    const under = flow[up] !== 0;        // more water over it: full to the top
                    // The surface at the four corners: A (x, z)  B (x, z+1)  C (x+1, z+1)  D (x+1, z).
                    let hA = under ? 1 : this._fluidCorner(lx, ly, lz),         hB = under ? 1 : this._fluidCorner(lx, ly, lz + 1);
                    let hC = under ? 1 : this._fluidCorner(lx + 1, ly, lz + 1), hD = under ? 1 : this._fluidCorner(lx + 1, ly, lz);
                    // Where the ground under it falls away, it lies on the ground: its bottom (bA …) and its surface come down.
                    const flat = under || wet;
                    let bA = flat ? 0 : -sinks(hA, lx, ly, lz),         bB = flat ? 0 : -sinks(hB, lx, ly, lz + 1);
                    let bC = flat ? 0 : -sinks(hC, lx + 1, ly, lz + 1), bD = flat ? 0 : -sinks(hD, lx + 1, ly, lz);
                    hA += bA; hB += bB; hC += bC; hD += bD;
                    // A stream down a hillside: its corners on one sheet at every level (_sheet).
                    // What is drawn of a side stays in its block where there is water over or under it.
                    let sheet = false;
                    const over = under, below = flow[this._wr(lx, ly - 1, lz)] !== 0;
                    const sh = this._shH, sb = this._shB;
                    sh[0] = hA; sh[1] = hB; sh[2] = hC; sh[3] = hD; sb[0] = bA; sb[1] = bB; sb[2] = bC; sb[3] = bD;
                    if (smooth?.corner) {
                        for (let c = 0; c < 4; c++) {
                            const X = lx + (c >> 1), Z = lz + (((c + 1) >> 1) & 1);
                            const w = this._sheet(X, ly, Z, smooth);
                            if (w !== w) continue;
                            sheet = true;
                            sh[c] = w - ly; sb[c] = this._sheetG - ly;
                        }
                        if (sheet) {
                            hA = sh[0]; hB = sh[1]; hC = sh[2]; hD = sh[3];
                            if (over) { bA = sb[0]; bB = sb[1]; bC = sb[2]; bD = sb[3]; }
                            else { bA = Math.min(bA, sb[0]); bB = Math.min(bB, sb[1]); bC = Math.min(bC, sb[2]); bD = Math.min(bD, sb[3]); }
                        }
                    }

                    if (!under && !(occ[up] === 1 && hA + hB + hC + hD >= 4)) {
                        // The slope's normal, from how the surface falls across the block.
                        const gx = (hC + hD - hA - hB) * 0.5, gz = (hB + hC - hA - hD) * 0.5;
                        const len = Math.hypot(gx, 1, gz);
                        const nx = Math.round(-gx / len * 127), ny = Math.round(127 / len), nz = Math.round(-gz / len * 127);
                        // Split along the diagonal whose ends are nearer in height.
                        if (Math.abs(hA - hC) <= Math.abs(hB - hD)) {
                            set(0, lx, ly + hA, lz, 0, 0);         set(1, lx, ly + hB, lz + 1, 1, 0);
                            set(2, lx + 1, ly + hC, lz + 1, 1, 1); set(3, lx + 1, ly + hD, lz, 0, 1);
                        } else {
                            set(0, lx, ly + hB, lz + 1, 1, 0);     set(1, lx + 1, ly + hC, lz + 1, 1, 1);
                            set(2, lx + 1, ly + hD, lz, 0, 1);     set(3, lx, ly + hA, lz, 0, 0);
                        }
                        this._fluidQuad(sink, 1, ly + 1, layer, nx, ny, nz);
                    }
                    const dn = this._wr(lx, ly - 1, lz);
                    if (!wet && flow[dn] === 0 && occ[dn] !== 1) {
                        set(0, lx, ly, lz, 0, 0);         set(1, lx, ly, lz + 1, 1, 0);
                        set(2, lx + 1, ly, lz + 1, 1, 1); set(3, lx + 1, ly, lz, 0, 1);
                        this._fluidQuad(sink, 1, ly, layer, 0, 127, 0);
                    }
                    // The sides, where there is neither water nor a block against them — from the
                    // bottom (the ground under it, on a slope) to the surface. Against smooth ground on
                    // its own level, only what shows above that ground's surface.
                    const side = (n, xa, za, xb, zb, ha, hb, ba, bb) => {
                        if (flow[n] !== 0) return null;
                        if (sheet) {
                            const ta = over ? Math.min(ha, 1) : ha, tb = over ? Math.min(hb, 1) : hb;
                            const la = below ? Math.max(ba, 0) : ba, lb = below ? Math.max(bb, 0) : bb;
                            if (ta <= la + 0.01 && tb <= lb + 0.01) return null;
                            const s = this._shS;
                            s[0] = Math.min(la, ta); s[1] = Math.min(lb, tb); s[2] = Math.max(ta, la); s[3] = Math.max(tb, lb);
                            if (occ[n] !== 1) return s;
                            if (!smooth.isMesh(n)) return null;
                            // Ground with water over it: that water lies on it, down to here (a step's
                            // fall, against the ramp the flow above came down): inside the sheet.
                            if (flow[this._wr(xa === xb ? (xa === lx ? lx - 1 : lx + 1) : lx, ly + 1, za === zb ? (za === lz ? lz - 1 : lz + 1) : lz)] !== 0) return null;
                            const ga = Math.max(s[0], groundAt(xa, ly, za)), gb = Math.max(s[1], groundAt(xb, ly, zb));
                            if (ga >= s[2] - 0.01 && gb >= s[3] - 0.01) return null;
                            s[0] = Math.min(ga, s[2]); s[1] = Math.min(gb, s[3]);
                            return s;
                        }
                        if (occ[n] !== 1) return [ba, bb];
                        if (!smooth || !smooth.isMesh(n)) return null;
                        // Water level with standing water (a 7 open to the sky: a channel, a pit
                        // filled from a lake) has its surface carried on over the ground beside it
                        // wherever that ground is under it (SmoothMesher._emitShores): no side
                        // there, which would stand up inside the water as a wall.
                        if (f === 7 && (this._airLike[up] === 1 || this._cutout[up] === 1)) {
                            const nx = xa === xb ? (xa === lx ? lx - 1 : lx + 1) : lx, nz = za === zb ? (za === lz ? lz - 1 : lz + 1) : lz;
                            const nUp = this._wr(nx, ly + 1, nz);
                            if (this._airLike[nUp] === 1 && flow[nUp] === 0) return null;
                        }
                        const ga = Math.max(ba, groundAt(xa, ly, za)), gb = Math.max(bb, groundAt(xb, ly, zb));
                        return ga < ha - 0.01 || gb < hb - 0.01 ? [Math.min(ga, ha), Math.min(gb, hb)] : null;
                    };
                    let s = side(this._wr(lx - 1, ly, lz), lx, lz, lx, lz + 1, hA, hB, bA, bB);
                    if (s) {
                        const ta = s.length > 2 ? s[2] : hA, tb = s.length > 2 ? s[3] : hB, x = lx + e;
                        set(0, x, ly + s[0], lz, 0, s[0]);  set(1, x, ly + ta, lz, 0, ta);
                        set(2, x, ly + tb, lz + 1, 1, tb); set(3, x, ly + s[1], lz + 1, 1, s[1]);
                        this._fluidQuad(sink, 0, lx, layer, 127, 0, 0);
                    }
                    s = side(this._wr(lx + 1, ly, lz), lx + 1, lz, lx + 1, lz + 1, hD, hC, bD, bC);
                    if (s) {
                        const ta = s.length > 2 ? s[2] : hD, tb = s.length > 2 ? s[3] : hC, x = lx + 1 - e;
                        set(0, x, ly + s[0], lz, 0, s[0]);  set(1, x, ly + ta, lz, 0, ta);
                        set(2, x, ly + tb, lz + 1, 1, tb); set(3, x, ly + s[1], lz + 1, 1, s[1]);
                        this._fluidQuad(sink, 0, lx + 1, layer, 127, 0, 0);
                    }
                    s = side(this._wr(lx, ly, lz - 1), lx, lz, lx + 1, lz, hA, hD, bA, bD);
                    if (s) {
                        const ta = s.length > 2 ? s[2] : hA, tb = s.length > 2 ? s[3] : hD, z = lz + e;
                        set(0, lx, ly + s[0], z, 0, s[0]);      set(1, lx + 1, ly + s[1], z, 1, s[1]);
                        set(2, lx + 1, ly + tb, z, 1, tb); set(3, lx, ly + ta, z, 0, ta);
                        this._fluidQuad(sink, 2, lz, layer, 0, 0, 127);
                    }
                    s = side(this._wr(lx, ly, lz + 1), lx, lz + 1, lx + 1, lz + 1, hB, hC, bB, bC);
                    if (s) {
                        const ta = s.length > 2 ? s[2] : hB, tb = s.length > 2 ? s[3] : hC, z = lz + 1 - e;
                        set(0, lx, ly + s[0], z, 0, s[0]);      set(1, lx + 1, ly + s[1], z, 1, s[1]);
                        set(2, lx + 1, ly + tb, z, 1, tb); set(3, lx, ly + ta, z, 0, ta);
                        this._fluidQuad(sink, 2, lz + 1, layer, 0, 0, 127);
                    }
        };
        for (let lz = 0; lz < N_XZ; lz++) {
            for (let ly = yMin; ly <= yMax; ly++) {
                const row = ly * SY + lz * SZ;
                for (let lx = 0; lx < N_XZ; lx++) {
                    const id = voxels[row + lx], f = flow[id];
                    if (f === 0 || f === FLUID_SOURCE) continue;
                    cell(lx, ly, lz, id, f, false);
                }
            }
        }
        const wm = this._wet[4];
        if (wm !== null) {
            for (const [i, w] of wm) {
                const f = flow[w];
                if (f === 0 || f === FLUID_SOURCE) continue;
                const lx = i % N_XZ, lz = Math.floor(i / SZ), ly = ((i - lx - lz * SZ) / SY) | 0;
                if (ly < yMin || ly > yMax) continue;
                cell(lx, ly, lz, w, f, true);
            }
        }
    }

    /**
     * Smooth worlds: which neighbouring ground spreads over the top of the
     * natural-ground voxel at (lx, ly, lz), and from which sides.
     *
     * Each kind of natural ground has a `blend` number (BlockRegistry). Where
     * two kinds meet, the higher one creeps onto the lower one's edge: this
     * looks at the surface voxel of each of the eight columns around — a step
     * up, level, or a step down, since that is how the smooth surface runs
     * on — and takes the highest-ranking ground above this voxel's own.
     *
     * @param {(x, y, z) => number} read  a voxel at chunk-local coordinates,
     *        up to a block outside the chunk (the smooth mesher's)
     * @returns {number} that ground's top texture layer × 256 + a bit for each
     *        of the eight sides it lies on (BLEND_DX/DZ order), or 0 for none.
     *        The chunk shader does the rest (blendGround in world.js).
     */
    blendCode(read, lx, ly, lz, id) {
        const rank = this._blend, mine = rank[id], nb = this._nb, solid = this._solid;
        let best = mine, bestId = 0;
        for (let k = 0; k < 8; k++) {
            const x = lx + BLEND_DX[k], z = lz + BLEND_DZ[k];
            // The column's surface next to this voxel's top: the block a step
            // up if it is open above, else the one level with us, else a step
            // down. Water and leaves do not close a surface.
            const up = read(x, ly + 1, z);
            let s = 0;
            if (rank[up] !== 0) {
                if (solid[read(x, ly + 2, z)] !== 1) s = up;
            } else if (solid[up] !== 1) {
                const level = read(x, ly, z);
                if (rank[level] !== 0) s = level;
                else if (solid[level] !== 1) {
                    const down = read(x, ly - 1, z);
                    if (rank[down] !== 0) s = down;
                }
            }
            nb[k] = s;
            if (rank[s] > best) { best = rank[s]; bestId = s; }
        }
        if (bestId === 0) return 0;
        const layer = this._layerTop[bestId];
        if (layer < 0) return 0;
        let sides = 0;
        for (let k = 0; k < 8; k++) if (nb[k] === bestId) sides |= 1 << k;
        return layer * 256 + sides;
    }

    /**
     * Write the transparent mesh's indices, in an order that is back to front
     * from any viewpoint.
     *
     * Every translucent quad is in the mesh twice, once facing each way, and
     * the mesh is drawn with back faces culled. Among quads that face the same
     * way, the camera can only see those it is in front of, so of two it can
     * see, the one further along their normal is the nearer: drawing them by
     * rising position (falling, for those that face −) is back to front
     * wherever the camera is. A quad facing + and one facing − on the same
     * axis are never both visible unless the camera is between them, and then
     * no line of sight crosses both, so the two lists can simply follow each
     * other. That is exact for everything on one axis — every water and ice
     * surface, which is nearly all there is. The three axes are drawn in turn
     * (horizontal faces first), which is only approximate between a surface
     * and the side of something standing in it.
     *
     * Chunks are ordered among themselves by world.js (_cullChunks).
     */
    _orderTranslucent(sink) {
        const tq = this._tq, n = (tq.n / 3) | 0;
        if (n === 0) return;
        const q = tq.a;
        const order = new Array(n);
        for (let i = 0; i < n; i++) order[i] = i;
        order.sort((a, b) => (q[a * 3] - q[b * 3]) || (a - b));
        const idx = sink.idx;
        for (let i = 0; i < n; i++) {
            const o = order[i] * 3, base = q[o + 1];
            if (q[o + 2] === 1) idx.push6(base, base + 1, base + 2, base, base + 2, base + 3);
            else                idx.push6(base, base + 2, base + 1, base, base + 3, base + 2);
        }
    }

    // ── Internal helpers ────────────────────────────────────────────────────────

    /**
     * For each row of sixteen cells along x in the band, two words with a bit
     * a cell:
     *   _rowSrc — it can have a face: not air, and not a Mesh voxel the smooth
     *             pass draws (`skip`);
     *   _rowOcc — it hides a face drawn against it (`occ`).
     * Rows are numbered y · 16 + z, so the row beside one is ± 1 and the one
     * above or below ± 16. The cells of the neighbouring chunks that touch
     * this one are noted the same way: a bit a row for the two across x
     * (_edgePX / _edgeNX), a word a level for the two across z.
     *
     * With these a sweep finds the cells that can have a face in its direction
     * sixteen at a time — `src & ~occ` of the row it faces — instead of
     * reading every voxel and its neighbour for each of the six directions,
     * which was half of meshing a blocky chunk: nearly all of a chunk is air
     * or buried rock, and has none.
     */
    _buildRows(voxels, nbr, yMin, yMax, occ, skip) {
        const rowSrc = this._rowSrc, rowOcc = this._rowOcc, round = this._round, log = this._log;
        rowSrc.fill(0);
        rowOcc.fill(0);
        for (let lz = 0; lz < N_XZ; lz++) {
            for (let ly = yMin; ly <= yMax; ly++) {
                let i = ly * SY + lz * SZ, src = 0, oc = 0;
                for (let x = 0; x < N_XZ; x++, i++) {
                    const id = voxels[i];
                    if (id === 0) continue;
                    if (log[id] !== 0) {
                        // A square of trunk wood is drawn as one round log (WoodMesher): it has
                        // no faces of its own here, and what is beside it shows its own.
                        this._logCells = true;
                        if (this._logSquare(x, ly, lz) >= 0) continue;
                    }
                    // (Leaves drawn round are drawn by _emitLeaves, not the sweep.)
                    if ((skip === null || skip[i] === 0) && round[id] === 0) src |= 1 << x;
                    if (occ[id] === 1) oc |= 1 << x;
                }
                const r = ly * N_XZ + lz;
                rowSrc[r] = src;
                rowOcc[r] = oc;
            }
        }
        const px = nbr.px, nx = nbr.nx, pz = nbr.pz, nz = nbr.nz;
        if (px !== null || nx !== null) {
            const ePX = this._edgePX, eNX = this._edgeNX;
            for (let lz = 0; lz < N_XZ; lz++) {
                for (let ly = yMin; ly <= yMax; ly++) {
                    const i = ly * SY + lz * SZ, r = ly * N_XZ + lz;
                    if (px !== null) ePX[r] = this._hides(occ, px[i], N_XZ, ly, lz);              // its x = 0
                    if (nx !== null) eNX[r] = this._hides(occ, nx[i + N_XZ - 1], -1, ly, lz);     // its x = 15
                }
            }
        }
        if (pz !== null || nz !== null) {
            const ePZ = this._edgePZ, eNZ = this._edgeNZ, last = (N_XZ - 1) * SZ;
            for (let ly = yMin; ly <= yMax; ly++) {
                const i = ly * SY;
                let a = 0, b = 0;
                for (let x = 0; x < N_XZ; x++) {
                    if (pz !== null && this._hides(occ, pz[i + x], x, ly, N_XZ) === 1) a |= 1 << x;          // its z = 0
                    if (nz !== null && this._hides(occ, nz[i + x + last], x, ly, -1) === 1) b |= 1 << x;     // its z = 15
                }
                ePZ[ly] = a;
                eNZ[ly] = b;
            }
        }
    }

    /**
     * Build the visibility masks for every slice of one face direction and
     * merge each into quads.
     *
     * A slice is done in two steps. First the cells that can have a face this
     * way are picked out from the row words (_buildRows): a cell that is
     * something, facing a cell that does not hide it. Then only those are
     * looked at — the block, the block it faces, and which mask the face goes
     * in. Within a slice every voxel's neighbour in the face direction lives
     * in the same array at the same index offset — this chunk for interior
     * slices, one neighbour chunk for the boundary slice — so that is resolved
     * once per slice.
     *
     * The masks are not cleared and not filled: a merge zeroes every cell it
     * takes, and takes every cell that was set, so they are all zero again
     * when the next slice begins. The merge is given the box of cells that
     * were set, not the whole slice.
     */
    _sweepFace(fd, voxels, nbr, opaque, transp, yMin, yMax, smooth) {
        const { faceAxis, uAxis, vAxis, positive, ni } = fd;
        const solid = this._solid, glassy = this._glassy, cutout = this._cutout, airLike = this._airLike, surf = this._surf;
        // A cell the row words let through though its block hides faces is part of a big log (_logSquare).
        const log = this._log;
        // Tops of natural ground blend with their neighbours (smooth worlds).
        const blendRead = ni === 2 && this._anyBlend && smooth?.read ? smooth.read : null;
        const blendT = this._blend;
        // Blocky worlds: the adjacent test uses the same table as the source test.
        const occ   = smooth ? smooth.occ     : solid;

        const nFace = DIM[faceAxis];
        const nU    = DIM[uAxis];
        const nV    = DIM[vAxis];

        // Restrict the swept range to the band that can contain blocks.
        const faceLo = faceAxis === 1 ? Math.max(0, yMin - 1)       : 0;
        const faceHi = faceAxis === 1 ? Math.min(nFace - 1, yMax + 1) : nFace - 1;

        const sF = STRIDE[faceAxis];
        const dir = positive ? 1 : -1;

        const mask = this._mask, maskT = this._maskT;
        const rowSrc = this._rowSrc, rowOcc = this._rowOcc;
        const cSrc = this._cSrc, cU = this._cU, cV = this._cV;

        for (let f = faceLo; f <= faceHi; f++) {
            // Which array holds this slice's neighbours, and the index shift from
            // a source voxel to its neighbour in that array.
            const a = f + dir;
            let adj = voxels, shift = dir * sF, inside = true;
            if (a < 0 || a >= nFace) {
                // Above or below the world, or toward an unloaded chunk, the
                // neighbour is SOLID_SENTINEL: it hides every opaque face and is
                // not air, so no transparent face shows either. Nothing to emit.
                if (faceAxis === 1) continue;
                adj = faceAxis === 0 ? (a < 0 ? nbr.nx : nbr.px)
                                     : (a < 0 ? nbr.nz : nbr.pz);
                if (adj === null) continue;
                // Same position on the far side of the neighbouring chunk.
                shift = (a < 0 ? nFace - 1 : 1 - nFace) * sF;
                inside = false;
            }

            // The cells that can have a face: something there (and not the
            // smooth pass's), and what it faces does not hide it. Each with
            // its place in the mask, u · nV + v.
            let n = 0;
            if (faceAxis === 0) {
                // ±X: the slice is x = f; u is y and v is z, so a row is a cell.
                const edge = positive ? this._edgePX : this._edgeNX;
                for (let y = yMin; y <= yMax; y++) {
                    const r0 = y * N_XZ;
                    for (let z = 0; z < N_XZ; z++) {
                        const r = r0 + z;
                        if (((rowSrc[r] >> f) & 1) === 0) continue;
                        if (inside ? ((rowOcc[r] >> a) & 1) === 1 : edge[r] === 1) continue;
                        cSrc[n] = f + y * SY + z * SZ; cU[n] = y; cV[n] = z;
                        n++;
                    }
                }
            } else if (faceAxis === 1) {
                // ±Y: the slice is y = f; u is z and v is x. The row above or below.
                const r0 = f * N_XZ, ra = a * N_XZ;
                for (let z = 0; z < N_XZ; z++) {
                    let w = rowSrc[r0 + z] & ~rowOcc[ra + z];
                    while (w !== 0) {
                        const x = 31 - Math.clz32(w & -w);
                        w &= w - 1;
                        cSrc[n] = x + f * SY + z * SZ; cU[n] = z; cV[n] = x;
                        n++;
                    }
                }
            } else {
                // ±Z: the slice is z = f; u is x and v is y. The row beside.
                const edge = positive ? this._edgePZ : this._edgeNZ;
                for (let y = yMin; y <= yMax; y++) {
                    let w = rowSrc[y * N_XZ + f];
                    if (w === 0) continue;
                    w &= ~(inside ? rowOcc[y * N_XZ + a] : edge[y]);
                    while (w !== 0) {
                        const x = 31 - Math.clz32(w & -w);
                        w &= w - 1;
                        cSrc[n] = x + y * SY + f * SZ; cU[n] = x; cV[n] = y;
                        n++;
                    }
                }
            }
            if (n === 0) continue;

            // Which of them do have one, and in which mesh. The box of cells
            // set in each mask is what its merge has to look at.
            let anyO = false, anyT = false;
            let u0 = nU, u1 = -1, v0 = nV, v1 = -1;         // opaque
            let tu0 = nU, tu1 = -1, tv0 = nV, tv1 = -1;     // translucent
            for (let k = 0; k < n; k++) {
                const src = cSrc[k], id = voxels[src], adjId = adj[src + shift];
                if (solid[id] === 1) {
                    if (occ[adjId] === 1 && log[adjId] === 0) continue;
                } else if (cutout[id] === 1) {
                    // Leaves, glass: against anything that does not hide
                    // them, but not against more of themselves.
                    if (adjId === id || (occ[adjId] === 1 && log[adjId] === 0)) continue;
                } else {
                    // Water, ice: against air (or a torch), and against a
                    // cutout block, which shows what is behind it. Model
                    // blocks are neither: they draw themselves (_emitModels).
                    if (glassy[id] === 1 && (airLike[adjId] === 1 || cutout[adjId] === 1 || log[adjId] !== 0)) {
                        const u = cU[k], v = cV[k];
                        let mv = id;
                        // Standing water with its surface open: the top, and
                        // the sides of that block, end at the surface.
                        if (surf[id] === 1 && !(faceAxis === 1 && !positive)) {
                            const over = faceAxis === 1 ? adjId : src + SY < voxels.length ? voxels[src + SY] : 0;
                            if (airLike[over] === 1 || cutout[over] === 1) mv = id | SURF_BIT;
                        }
                        maskT[u * nV + v] = mv;
                        anyT = true;
                        if (u < tu0) tu0 = u; if (u > tu1) tu1 = u;
                        if (v < tv0) tv0 = v; if (v > tv1) tv1 = v;
                    }
                    continue;
                }
                const u = cU[k], v = cV[k];
                mask[u * nV + v] = id;
                anyO = true;
                if (u < u0) u0 = u; if (u > u1) u1 = u;
                if (v < v0) v0 = v; if (v > v1) v1 = v;
            }

            // Most slices have no transparent faces at all, many no opaque ones.
            if (anyO) {
                if (blendRead !== null) {
                    // +Y: u is z and v is x. The code goes in the mask's high half.
                    for (let u = u0; u <= u1; u++) {
                        for (let v = v0; v <= v1; v++) {
                            const cell = u * nV + v, id = mask[cell];
                            if (id === 0 || blendT[id] === 0) continue;
                            const code = this.blendCode(blendRead, v, f, u, id);
                            if (code !== 0) mask[cell] = id + code * 65536;
                        }
                    }
                }
                // A top or bottom face is seen from the level it faces.
                if (faceAxis === 1) markSection(opaque, a >> SECTION_SHIFT);
                this._greedyMerge(mask, f, faceAxis, uAxis, vAxis, nV, u0, u1, v0, v1, positive, ni, opaque, false);
            }
            if (anyT) this._greedyMerge(maskT, f, faceAxis, uAxis, vAxis, nV, tu0, tu1, tv0, tv1, positive, ni, transp, true);
        }
    }

    /**
     * Merge one slice's mask into rectangles and emit a quad for each. Cells a
     * rectangle consumes are zeroed in the mask itself (it is rebuilt for the
     * next slice anyway), so no separate "done" table is needed.
     */
    _greedyMerge(mask, depth, faceAxis, uAxis, vAxis, nV, uLo, uHi, vLo, vHi, positive, ni, sink, translucent) {
        const colors = this._colors, glowT = this._glow, natural = this._natural;
        const layerTable = ni === 2 ? this._layerTop : ni === 3 ? this._layerBottom : this._layerSide;
        const faceOffset = positive ? depth + 1 : depth;
        const fn = FACE_NORMAL8[ni], nx = fn[0], ny = fn[1], nz = fn[2];

        const posArr = sink.pos, colArr = sink.col, uvArr = sink.uv, layArr = sink.lay, nrmArr = sink.nrm, idxArr = sink.idx;

        // An opaque side face belongs to the section it is in, and no quad may
        // span two: a rectangle stops growing at the top of its section. Which
        // of u and v is the vertical depends on the face (tops and bottoms have
        // neither, and are marked a slice at a time by _sweepFace).
        const splitU = !translucent && uAxis === 1, splitV = !translucent && vAxis === 1;
        const LAST = SECTION_SIZE - 1;

        for (let u = uLo; u <= uHi; u++) {
            const rowBase = u * nV;
            const uEnd = splitU ? Math.min(uHi, u | LAST) : uHi;
            for (let v = vLo; v <= vHi; v++) {
                const cell = rowBase + v;
                const startV = mask[cell];
                if (startV === 0) continue;

                // Grow rectangle: expand v first, then u
                const vEnd = splitV ? Math.min(vHi, v | LAST) : vHi;
                let vW = 1;
                while (v + vW <= vEnd && mask[cell + vW] === startV) vW++;

                let uW = 1;
                expand_u:
                while (u + uW <= uEnd) {
                    const probe = (u + uW) * nV + v;
                    for (let k = 0; k < vW; k++) {
                        if (mask[probe + k] !== startV) break expand_u;
                    }
                    uW++;
                }

                // The block, and for a top face in a smooth world the ground
                // that spreads onto it (blendCode), from the mask's high half.
                // (A translucent cell's high half only says whether its surface is open.)
                const startId = startV & 0xFFFF, code = translucent ? 0 : startV >>> 16;

                // Mark cells consumed
                for (let uu = 0; uu < uW; uu++) {
                    const c0 = (u + uu) * nV + v;
                    for (let vv = 0; vv < vW; vv++) mask[c0 + vv] = 0;
                }

                const layer = layerTable[startId];

                // A textured face's colour is its texture, so its three bytes
                // say how it blends instead (MeshFormat.js); an untextured
                // face carries the block's colour for this face. The shader
                // does all the lighting, from the normal.
                let r, g, b;
                if (layer >= 0) {
                    r = (code >>> 8) / 255; g = (code & 255) / 255; b = natural[startId];
                } else {
                    const cbase = startId * 18 + ni * 3;
                    r = colors[cbase];
                    g = colors[cbase + 1];
                    b = colors[cbase + 2];
                }

                // The 4 quad corners, at (u, v) offsets (0,0) (uW,0) (uW,vW) (0,vW).
                // faceAxis / uAxis / vAxis are a permutation of 0,1,2, so each
                // lands in its own component slot. Water whose surface is open
                // ends at its surface: its top a little lower, and the top
                // edge of its sides (a cell of it is never stacked on another:
                // only the top one of a column is open).
                const drop = translucent && (startV & SURF_BIT) !== 0 ? 1 - WATER_SURFACE : 0;
                const fo = faceAxis === 1 ? faceOffset - drop : faceOffset;
                const u1 = u + uW, v1 = v + vW;
                const u1d = uAxis === 1 ? u1 - drop : u1, v1d = vAxis === 1 ? v1 - drop : v1;
                let n = posArr.n;
                const base = (n / 3) | 0;
                const pa = posArr.reserve(12);
                pa[n + faceAxis] = fo; pa[n + uAxis] = u;   pa[n + vAxis] = v;   n += 3;
                pa[n + faceAxis] = fo; pa[n + uAxis] = u1d; pa[n + vAxis] = v;   n += 3;
                pa[n + faceAxis] = fo; pa[n + uAxis] = u1d; pa[n + vAxis] = v1d; n += 3;
                pa[n + faceAxis] = fo; pa[n + uAxis] = u;   pa[n + vAxis] = v1d; n += 3;
                posArr.n = n;

                n = colArr.n;
                const ca = colArr.reserve(12);
                for (let i = 0; i < 4; i++, n += 3) { ca[n] = r; ca[n + 1] = g; ca[n + 2] = b; }
                colArr.n = n;

                n = layArr.n;
                const la = layArr.reserve(4);
                la[n] = layer; la[n + 1] = layer; la[n + 2] = layer; la[n + 3] = layer;
                layArr.n = n + 4;

                n = nrmArr.n;
                const na = nrmArr.reserve(16);
                const glow = glowT[startId];
                for (let i = 0; i < 4; i++, n += 4) { na[n] = nx; na[n + 1] = ny; na[n + 2] = nz; na[n + 3] = glow; }
                nrmArr.n = n;

                // UV: tile once per block across both axes — the texture sampler repeats.
                // For ±X faces (faceAxis=0): uAxis=Y (vertical), vAxis=Z (horizontal).
                // Swap so UV.x maps to Z (horizontal on face) and UV.y maps to Y (vertical).
                n = uvArr.n;
                const ua = uvArr.reserve(8);
                if (faceAxis === 0) {
                    ua[n]     = 0;  ua[n + 1] = 0;  ua[n + 2] = 0;  ua[n + 3] = uW;
                    ua[n + 4] = vW; ua[n + 5] = uW; ua[n + 6] = vW; ua[n + 7] = 0;
                } else {
                    ua[n]     = 0;  ua[n + 1] = 0;  ua[n + 2] = uW; ua[n + 3] = 0;
                    ua[n + 4] = uW; ua[n + 5] = vW; ua[n + 6] = 0;  ua[n + 7] = vW;
                }
                uvArr.n = n + 8;

                if (!translucent) {
                    if (splitU) markSection(sink, u >> SECTION_SHIFT);
                    else if (splitV) markSection(sink, v >> SECTION_SHIFT);
                    if (positive) {
                        idxArr.push6(base, base + 1, base + 2, base, base + 2, base + 3);
                    } else {
                        idxArr.push6(base, base + 2, base + 1, base, base + 3, base + 2);
                    }
                } else {
                    // The same quad again, facing the other way (the far side
                    // of a sheet of water, seen from under it), and both noted
                    // for _orderTranslucent, which writes the indices.
                    posArr.reserve(12).copyWithin(posArr.n, posArr.n - 12, posArr.n); posArr.n += 12;
                    colArr.reserve(12).copyWithin(colArr.n, colArr.n - 12, colArr.n); colArr.n += 12;
                    uvArr.reserve(8).copyWithin(uvArr.n, uvArr.n - 8, uvArr.n);       uvArr.n += 8;
                    layArr.reserve(4).copyWithin(layArr.n, layArr.n - 4, layArr.n);   layArr.n += 4;
                    n = nrmArr.n;
                    const nb = nrmArr.reserve(16);
                    for (let i = 0; i < 4; i++, n += 4) { nb[n] = -nx; nb[n + 1] = -ny; nb[n + 2] = -nz; nb[n + 3] = glow; }
                    nrmArr.n = n;
                    const tq = this._tq;
                    tq.push3(_translucentKey(faceAxis, positive, faceOffset), base, positive ? 1 : 0);
                    tq.push3(_translucentKey(faceAxis, !positive, faceOffset), base + 4, positive ? 0 : 1);
                }

                // Skip the cells this rectangle just consumed.
                v += vW - 1;
            }
        }
    }

    _faceColor(block, ni) {
        // ni: 0=+X(right)  1=-X(left)  2=+Y(top)  3=-Y(bottom)  4=+Z(back)  5=-Z(front)
        switch (ni) {
            case 2: return block.topColor    ?? block.color;
            case 3: return block.bottomColor ?? block.color;
            case 0: return block.rightColor  ?? block.sideColor ?? block.color;
            case 1: return block.leftColor   ?? block.sideColor ?? block.color;
            case 4: return block.backColor   ?? block.sideColor ?? block.color;
            case 5: return block.frontColor  ?? block.sideColor ?? block.color;
            default: return block.color;
        }
    }
}
