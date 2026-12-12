/**
 * WoodMesher.js — wood drawn as one surface.
 *
 * The user, 2026-12-06: "Logs need a new mesh system that is not the 'pipe
 * system' we currently have. It need to look natural and blend smoothly."
 * The wood used to be a tube a block (BlockShapes branchRound): elbows at
 * every turn, a staircase of blocks a coil, one pipe pushed into another
 * where a bough left its trunk, and a square of trunk wood a log of its own.
 *
 * Now the wood of a tree is a skeleton, and what is drawn is the surface
 * round it:
 *
 *   • A node in the middle of every branch r ≥ WOOD_R thick, and one at each
 *     level of a square of trunk wood (a big log: GreedyMesher._logSquare),
 *     as wide as the square. Wood beside wood is joined.
 *   • A node with two joins and nothing else is pulled toward the line
 *     through its neighbours (SMOOTH_STEPS times, SMOOTH_PULL of the way,
 *     never further than SMOOTH_MOST from its block's middle): a limb laid
 *     as a staircase of blocks is a straight slanting limb, an elbow a curve,
 *     and a bough leaves its trunk at a slant.
 *   • Between two nodes the wood is a round cone: a tube from the one's
 *     thickness to the other's, so a trunk thins smoothly and a big log
 *     tapers into the trunk above it.
 *   • The wood is in limbs: through a fork the straightest, thickest pair of
 *     joins goes on as one limb, and the others begin limbs of their own.
 *     The pieces of a limb are joined as they are (the plain minimum of their
 *     distances: one smooth surface where two share a ball), and limbs are
 *     blended into each other (a smooth minimum, BLEND): a bough grows out of
 *     its trunk with a fillet round its foot.
 *   • A trunk on the ground flares into it (ROOT_FLARE); thick wood beside a
 *     full cube runs on into it; a thick end with nothing beyond it, and a
 *     piece of wood alone, is cut flat (its rings: the block's top texture).
 *   • Twigs (r < WOOD_R) are drawn as they were (BlockModels tubes): the wood
 *     reaches out to each and meets its tube at the face between them. A
 *     twig is thinner than the grid can draw (a r 2 twig is 0.14 from its
 *     middle where it leaves a r 3 limb, and the grid's points are 0.18 from
 *     a block's middle line), so the piece that reaches out to it is drawn as
 *     a tube of its own as well (_stubs): from inside the thick wood, bending
 *     to leave it square at the face, as thick there as the twig's own tube.
 *     (Without it a birch's trunk ended in a dome a little below its top
 *     twigs, with nothing between: the user, 2026-12-08, "choppiness and not
 *     connecting".)
 *
 * The surface is where a distance field round the skeleton is zero (negative
 * inside), found on a grid GRID to a block, set half a step off the blocks
 * so a branch's middle is between grid points: a vertex in each little cell
 * the surface passes through (surface nets: the mean of where it crosses the
 * cell's edges, then pulled onto the surface along the field's slope), a
 * quad across each edge of the grid that it crosses, and the normal the
 * field's slope there. The bark is wrapped round the nearest piece of wood
 * (u round it, a block of bark to a block of its girth; v along it), the
 * rings laid across a cut end.
 *
 * Each chunk draws the quads of the grid edges that begin in its own columns
 * (the vertices of a quad on its edge are in the next chunk's columns, and
 * worked out here too). The skeleton is read MARGIN blocks round the chunk,
 * and everything is worked out relative to the wood itself — a node's place
 * as its block plus an offset, a point as a block plus an offset — with the
 * pieces taken in an order that does not depend on the chunk: two chunks
 * work out the same numbers where they meet, and the surface is whole.
 *
 * What stops a body and what the crosshair meets are still the blocks'
 * boxes (BlockShapes branchBoxes).
 */

import { CHUNK_SIZE, CHUNK_SIZE_Y } from '../engine/ChunkData.js';
import { SECTION_SHIFT } from '../engine/Visibility.js';
import { branchFace, BRANCH_DIRS, BRANCH_SOLID_R } from '../engine/BlockShapes.js';

const N_XZ = CHUNK_SIZE, N_Y = CHUNK_SIZE_Y, SY = CHUNK_SIZE, SZ = CHUNK_SIZE * CHUNK_SIZE_Y;

/** The thinnest branch drawn as wood (r, sixteenths from its middle); thinner is a twig, drawn as a tube. */
export const WOOD_R = 3;
// Blocks of wood read round the chunk: what reaches its columns (a big log's middle is 2.5 from
// its side, and 2.4 thick), and the nodes those are pulled toward (SMOOTH_STEPS), and theirs.
const MARGIN = 8;
const RX = N_XZ + 2 * MARGIN;
// The grid: GRID points to a block, half a step off the blocks.
const GRID = 4, H = 1 / GRID, OFF = H / 2;
const SMOOTH_STEPS = 3, SMOOTH_PULL = 0.6, SMOOTH_MOST = 0.42;
// How far limbs blend into each other (the smooth minimum's k, in blocks), and how far past its
// box a piece of wood is looked at for a cell.
const BLEND = 0.12;
const REACH = 0.6;
// The thinnest wood (a branch r 3 is 0.1875 from its middle: kept clear of the grid's own spacing).
const R_LEAST = 0.19;
// A trunk on the ground: its root runs this far down into it, this much thicker at the bottom.
const ROOT_DOWN = 0.85, ROOT_FLARE = 1.3, LOG_ROOT_FLARE = 1.1;
// A limb lying on the ground (no wood over it, wood beside it) rests on it: its underside this far
// into the ground. (The block's own middle would hold it up to a third of a block off it.)
const LIE_SINK = 0.05;
const FAR = 1e9;
// An eighth of a cell (its points are up to √3·H/2 from its middle) is far outside the wood when the
// field at its middle is more than that, a grid step and what blending can take off (BLEND · ln 4)
// over the surface; deep inside, when it is more than that and a step under it.
// (The field is never steeper than 1, the smooth minimum of fields that are not either: an eighth whose
// middle is further than this from the surface has every point of it, and every point beside them,
// on the same side.)
const OCT_FAR = Math.sqrt(3) * H / 2 + H + 0.002, OCT_DEEP = OCT_FAR;
// The points of an eighth are within √3·H/2 of its middle: what matters at any of them is what is
// within that, twice over, of what matters at the middle.
const OCT_KEEP = Math.sqrt(3) * H + 0.01;
// How far past the nearest a limb still counts in the smooth minimum, in BLEND: e^−6 of a share
// moves the surface by a ten-thousandth of a block.
const TAIL = 6;
// Newton steps onto the surface a vertex (one is a few thousandths of a block short where limbs
// blend; a third moves nothing measurable).
const NEWTON_STEPS = 2;
// Kinds of piece: a round cone; a cylinder cut flat at both ends (a cut end, a post); a level of a
// big log — upright, cut flat top and bottom, its middle and thickness going from the one to the other.
const CONE = 0, CYL = 1, FRUSTUM = 2;
// What GreedyMesher._read gives outside the world and where no chunk is.
const SENTINEL = 0xFFFF;
// A twig's join (_emitStubs): rings along it, how much thicker it is where it leaves the wood, and
// the axes across a face (BlockModels' ROUND_E1 / E2: a ring's corners on them, so the twig's own
// tube, which lays its corners the same way, meets it corner to corner).
const STUB_SEGS = 4, STUB_FLARE = 1.35;
// Bark at a joint (_barkPiece): a round piece the surface faces along more than this (the cosine) gives
// way to one within BARK_SLACK of as near that runs more across it, each block nearer counting BARK_NEAR.
const BARK_ALONG = 0.6, BARK_SLACK = 0.12, BARK_NEAR = 3, BARK_FILL_SLACK = 0.6;
// P_OPEN of a piece that fills between other wood (_asFill).
const FILL = 8;
// The squares wood can fill (_pieces): two axes each, in BRANCH_DIRS' order of axes.
const SQUARE_U = [[1, 0, 0], [1, 0, 0], [0, 1, 0]], SQUARE_V = [[0, 1, 0], [0, 0, 1], [0, 0, 1]];
const STUB_E1 = [[0, 1, 0], [0, 0, 1], [1, 0, 0]], STUB_E2 = [[0, 0, 1], [1, 0, 0], [0, 1, 0]];
// A piece, packed in a Float64Array (PS numbers each).
const PS = 40;
const P_AX = 0, P_AY = 1, P_AZ = 2,          // the block it is reckoned from (chunk-local, whole numbers)
    P_SX = 3, P_SY = 4, P_SZ = 5,            // its start, from that block
    P_EX = 6, P_EY = 7, P_EZ = 8,            // its end
    P_RA = 9, P_RB = 10,                      // thick at the start, at the end
    P_BX = 11, P_BY = 12, P_BZ = 13, P_L2 = 14, P_RR = 15, P_A2 = 16, P_IL2 = 17,   // end − start, |…|², ra − rb, l2 − rr², 1 / l2
    P_KIND = 18, P_CHAIN = 19, P_KEY = 20,
    P_LO = 21, P_HI = 24,                     // its box, from its block (x y z each)
    P_SIDE = 27, P_TOP = 28, P_GLOW = 29, P_RING = 30,   // bark, rings, glow; how wide the rings are drawn
    P_DX = 31, P_DY = 32, P_DZ = 33, P_LEN = 34,         // the way it runs, and how long
    P_E1 = 35,                                            // a direction square to it, x y z: where the bark's u is 0
    P_V0 = 38,                                            // where its bark's v begins
    P_OPEN = 39;                                          // a big log's level: 1 its bottom, 2 its top goes on into another level
// A little cell's inside corners (bit k of its case: corner k, x + 2y + 4z), in groups joined
// along its edges: COMP[8 · case + k] is corner k's group (−1 outside). Each group is a piece of
// surface of its own, with a vertex of its own — corners that only meet across a diagonal are
// two pieces (one vertex for both pinched the surface where a thin branch runs on a slant).
// Two cells see the corners of the side they share alike, so they agree about it.
const COMP = new Int8Array(256 * 8);
for (let cs = 0; cs < 256; cs++) {
    const g = [0, 1, 2, 3, 4, 5, 6, 7];
    const find = (k) => { while (g[k] !== k) k = g[k]; return k; };
    for (let k = 0; k < 8; k++) for (let a = 0; a < 3; a++) {
        const j = k | (1 << a);
        if (j !== k && (cs >> k) & 1 && (cs >> j) & 1) { const x = find(k), y = find(j); if (x !== y) g[Math.max(x, y)] = Math.min(x, y); }
    }
    const id = new Int8Array(8).fill(-1);
    let n = 0;
    for (let k = 0; k < 8; k++) {
        if (!((cs >> k) & 1)) { COMP[8 * cs + k] = -1; continue; }
        const r = find(k);
        if (id[r] < 0) id[r] = n++;
        COMP[8 * cs + k] = id[r];
    }
}

/** A growable Int32Array / Float64Array. */
class Grow {
    constructor(T, n = 1024) { this.T = T; this.a = new T(n); }
    fit(n) {
        if (n <= this.a.length) return this.a;
        let c = this.a.length;
        while (c < n) c *= 2;
        const b = new this.T(c); b.set(this.a); this.a = b;
        return b;
    }
}

export class WoodMesher {
    /** @param m the GreedyMesher whose tables (and _read, _logSquare) it uses */
    constructor(m) {
        this.m = m;
        this._map = new Grow(Int32Array, 1 << 16);
        // Nodes: base block x y z, offset x y z (and the next one, while pulling), thickness, block,
        // square size (0: a branch), what else it meets (bit 0 the ground, 1 a cube, 2 a twig).
        this._nb = new Grow(Int32Array);
        this._no = new Grow(Float64Array);
        this._nn = new Grow(Float64Array);
        this._nr = new Grow(Float64Array);
        this._nid = new Grow(Int32Array);
        this._nsq = new Grow(Int32Array);
        this._nfl = new Grow(Int32Array);
        this._sqNode = new Map();
        this._cells = new Grow(Int32Array);    // every cell that is a node's: x y z node
        // Joins: the two nodes, the cell of the first, and the way from it to the second's (BRANCH_DIRS).
        this._ea = new Grow(Int32Array); this._eb = new Grow(Int32Array); this._ed = new Grow(Int32Array);
        this._ec = new Grow(Int32Array);
        this._eSeen = new Set();
        this._adjS = new Grow(Int32Array); this._adj = new Grow(Int32Array); this._fill = new Grow(Int32Array);
        this._edgeP = new Grow(Int32Array);
        // Pieces, the limbs they are in (union–find), and the node a piece hangs from (−1: a join).
        this._p = new Grow(Float64Array, PS * 1024);
        this._uf = new Grow(Int32Array);
        this._pn = new Grow(Int32Array);
        this._level = new Grow(Int32Array);   // a big log's node → its piece
        // Cells: the lists of pieces near each, then sorted; the field at their 64 points.
        this._head = new Grow(Int32Array); this._next = new Grow(Int32Array); this._item = new Grow(Int32Array);
        this._lo = new Grow(Int32Array); this._len = new Grow(Int32Array); this._lists = new Grow(Int32Array);
        this._valAt = new Grow(Int32Array); this._vals = new Grow(Float64Array, 1 << 16);
        this._vAt = new Grow(Int32Array, 4096); this._vSlots = new Grow(Int32Array, 1 << 16); this._vUsed = 0;
        this._g = new Float64Array(4);
        this._cv = new Float64Array(8);
        this._chainId = new Float64Array(64); this._chainMin = new Float64Array(64); this._chainG = new Float64Array(192);
        this._gx = 0; this._gy = 0; this._gz = 0; this._shared = false;
        this._slot = new Int32Array(256); this._sch = new Float64Array(256); this._act = new Int32Array(256);
        this._cm = new Float64Array(256); this._best = 0;
        this._d8 = new Grow(Float64Array, 2048); this._sgn = new Grow(Int8Array, 4096); this._d8b = new Grow(Float64Array, 2048);
        this._sortTmp = new Int32Array(512);
        this._qv = new Int32Array(4);
        this._wa = new Float64Array(4); this._wb = new Float64Array(4);
        this._angles = new Grow(Float64Array, 4096);
        this._ext = []; this._pairList = []; this._rel = []; this._cellsUsed = [];
        this._stubs = [];
        this.yLo = 0; this.yHi = -1;
    }

    /**
     * Draw the wood whose surface is in the chunk's columns into `sink`. `wLo`
     * … `wHi`: the levels any of the nine chunks round it has anything on (the
     * worker's). `mark` is GreedyMesher's markSection. Afterwards yLo … yHi are
     * the levels it drew on (yHi < yLo: none).
     */
    emit(sink, mark, wLo, wHi) {
        this.yLo = N_Y; this.yHi = -1;
        this._stubs.length = 0;
        if (wHi < wLo) return;
        const nNodes = this._gather(wLo, wHi);
        if (nNodes === 0) return;
        this._smooth(nNodes);
        const nP = this._pieces(nNodes);
        if (nP === 0) return;
        this._surface(sink, mark, nP);
        this._emitStubs(sink, mark);
    }

    // ── The skeleton ────────────────────────────────────────────────────────

    _node(bx, by, bz, ox, oy, oz, r, id, sq) {
        const i = this._nCount++;
        const b = this._nb.fit(3 * i + 3), o = this._no.fit(3 * i + 3);
        b[3 * i] = bx; b[3 * i + 1] = by; b[3 * i + 2] = bz;
        o[3 * i] = ox; o[3 * i + 1] = oy; o[3 * i + 2] = oz;
        this._nr.fit(i + 1)[i] = r;
        this._nid.fit(i + 1)[i] = id;
        this._nsq.fit(i + 1)[i] = sq;
        this._nfl.fit(i + 1)[i] = 0;
        return i;
    }

    // ── Where a twig leaves the wood ───────────────────────────────────────

    /** Note a twig joined to the wood of block (bx, by, bz) toward BRANCH_DIRS[d]: from (sx, sy, sz) in it, f thick at the face; the wood there is r thick. */
    _stub(bx, by, bz, sx, sy, sz, d, f, r, id) {
        if (bx < 0 || bx >= N_XZ || bz < 0 || bz >= N_XZ) return;     // the chunk whose block it is draws it
        this._stubs.push(bx, by, bz, sx, sy, sz, d, f, Math.max(f, Math.min(f * STUB_FLARE, 0.85 * r)), id);
    }

    /**
     * Each twig's join: a tube from inside the wood to the face between it and
     * the twig — a quadratic curve that leaves the face square to it, its ring
     * there the twig tube's own (BlockModels emitTube: as many sides, the
     * corners on the two axes across the face), widening a little toward the
     * wood it grows out of. Its inner end is inside that wood, open.
     */
    _emitStubs(sink, mark) {
        const S = this._stubs, m = this.m;
        for (let s = 0; s < S.length; s += 10) {
            const bx = S[s], by = S[s + 1], bz = S[s + 2], d = S[s + 6], f = S[s + 7], f0 = S[s + 8], id = S[s + 9];
            const D = BRANCH_DIRS[d], ax = d >> 1, plus = (d & 1) === 0;
            const layer = m._layerSide[id], glow = m._glow[id];
            if (layer === undefined) continue;
            const p0x = bx + S[s + 3], p0y = by + S[s + 4], p0z = bz + S[s + 5];
            const p3x = bx + 0.5 + D[0] * 0.5, p3y = by + 0.5 + D[1] * 0.5, p3z = bz + 0.5 + D[2] * 0.5;
            const along = (p3x - p0x) * D[0] + (p3y - p0y) * D[1] + (p3z - p0z) * D[2];
            const h = Math.max(0.06, along * 0.5);
            const cx = p3x - D[0] * h, cy = p3y - D[1] * h, cz = p3z - D[2] * h;
            const E1 = plus ? STUB_E1[ax] : STUB_E2[ax], E2 = plus ? STUB_E2[ax] : STUB_E1[ax];
            const n = f * 16 < 2.5 ? 4 : 8, turns = Math.max(1, Math.round(2 * Math.PI * f));
            mark(sink, by >> SECTION_SHIFT);
            if (by < this.yLo) this.yLo = by;
            if (by + 1 > this.yHi) this.yHi = Math.min(N_Y - 1, by + 1);
            const base = (sink.pos.n / 3) | 0;
            for (let j = 0; j <= STUB_SEGS; j++) {
                const u = j / STUB_SEGS, a = (1 - u) * (1 - u), b = 2 * u * (1 - u), c = u * u;
                const qx = a * p0x + b * cx + c * p3x, qy = a * p0y + b * cy + c * p3y, qz = a * p0z + b * cz + c * p3z;
                // Its way there (the curve's slope), and the face's axes made square to it.
                let tx = 2 * (1 - u) * (cx - p0x) + 2 * u * (p3x - cx), ty = 2 * (1 - u) * (cy - p0y) + 2 * u * (p3y - cy), tz = 2 * (1 - u) * (cz - p0z) + 2 * u * (p3z - cz);
                const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
                const k1 = E1[0] * tx + E1[1] * ty + E1[2] * tz;
                let e1x = E1[0] - k1 * tx, e1y = E1[1] - k1 * ty, e1z = E1[2] - k1 * tz;
                const el = Math.hypot(e1x, e1y, e1z) || 1; e1x /= el; e1y /= el; e1z /= el;
                const e2x = ty * e1z - tz * e1y, e2y = tz * e1x - tx * e1z, e2z = tx * e1y - ty * e1x;
                const rho = f + (f0 - f) * (1 - u) * (1 - u);
                const v = ax === 1 ? qy : ax === 0 ? qx + m._ox : qz + m._oz;
                for (let k = 0; k <= n; k++) {
                    const th = (k / n) * Math.PI * 2, co = Math.cos(th), si = Math.sin(th);
                    const rx = co * e1x + si * e2x, ry = co * e1y + si * e2y, rz = co * e1z + si * e2z;
                    sink.pos.push3(qx + rx * rho, qy + ry * rho, qz + rz * rho);
                    sink.col.push3(0, 0, 0);
                    sink.lay.push1(layer);
                    sink.nrm.push4(Math.round(rx * 127), Math.round(ry * 127), Math.round(rz * 127), glow);
                    sink.uv.push2((k / n) * turns, v - Math.floor(v / 16) * 16);
                }
            }
            const w = n + 1;
            for (let j = 0; j < STUB_SEGS; j++) for (let k = 0; k < n; k++) {
                const a = base + j * w + k, b = a + 1, c = a + w + 1, e = a + w;
                sink.idx.push3(a, b, c); sink.idx.push3(a, c, e);
            }
        }
    }

    _cell(x, y, z, k) {
        const c = this._cCount++, a = this._cells.fit(4 * c + 4);
        a[4 * c] = x; a[4 * c + 1] = y; a[4 * c + 2] = z; a[4 * c + 3] = k;
    }

    /** The nodes of the wood round the chunk, and the joins between them. Returns how many nodes. */
    _gather(wLo, wHi) {
        const m = this.m, branchR = m._branchR, log = m._log;
        const RY = wHi - wLo + 1, size = RX * RX * RY;
        const map = this._map.fit(size);
        map.fill(-1, 0, size);
        this._nCount = 0; this._cCount = 0;
        this._sqNode.clear();
        this._wLo = wLo; this._wHi = wHi;
        for (let cz = -1; cz <= 1; cz++) for (let cx = -1; cx <= 1; cx++) {
            const arr = m._around[(cx + 1) + (cz + 1) * 3];
            if (!arr) continue;
            const x0 = Math.max(-MARGIN, cx * N_XZ), x1 = Math.min(N_XZ + MARGIN, cx * N_XZ + N_XZ);
            const z0 = Math.max(-MARGIN, cz * N_XZ), z1 = Math.min(N_XZ + MARGIN, cz * N_XZ + N_XZ);
            for (let lz = z0; lz < z1; lz++) for (let ly = wLo; ly <= wHi; ly++) {
                let i = (x0 - cx * N_XZ) + ly * SY + (lz - cz * N_XZ) * SZ;
                for (let lx = x0; lx < x1; lx++, i++) {
                    const id = arr[i];
                    if (id === 0) continue;
                    const r = branchR[id];
                    if (r < WOOD_R && log[id] === 0) continue;
                    let k = -1;
                    if (log[id] !== 0) {
                        const sq = m._logSquare(lx, ly, lz);
                        if (sq >= 0) {
                            const F = sq & 0x7FFFF, key = F * 1024 + ly;
                            k = this._sqNode.get(key) ?? -1;
                            if (k < 0) {
                                const n = (sq >>> 16) & 7, sx = (F & 255) - 32, sz = ((F >>> 8) & 255) - 32;
                                k = this._node(sx, ly, sz, n / 2, 0.5, n / 2, n / 2 - (8 - ((sq >>> 20) & 7)) / 16, id, n);
                                this._sqNode.set(key, k);
                            }
                        }
                    }
                    if (k < 0) {
                        if (r < WOOD_R) continue;
                        k = this._node(lx, ly, lz, 0.5, 0.5, 0.5, Math.max(R_LEAST, r / 16), id, 0);
                    }
                    map[this._at(lx, ly, lz)] = k;
                    this._cell(lx, ly, lz, k);
                }
            }
        }
        const nN = this._nCount;
        if (nN === 0) return 0;

        // Joins: wood beside wood, each pair once.
        this._eCount = 0;
        this._eSeen.clear();
        const C = this._cells.a;
        for (let c = 0; c < this._cCount; c++) {
            const lx = C[4 * c], ly = C[4 * c + 1], lz = C[4 * c + 2], a = C[4 * c + 3];
            for (let d = 0; d < 6; d++) {
                const D = BRANCH_DIRS[d], b = this._nodeAt(lx + D[0], ly + D[1], lz + D[2]);
                if (b < 0 || b === a) continue;
                const key = a < b ? a * 1048576 + b : b * 1048576 + a;
                if (this._eSeen.has(key)) continue;
                this._eSeen.add(key);
                const e = this._eCount++;
                this._ea.fit(e + 1)[e] = a; this._eb.fit(e + 1)[e] = b; this._ed.fit(e + 1)[e] = d;
                const ec = this._ec.fit(3 * e + 3); ec[3 * e] = lx; ec[3 * e + 1] = ly; ec[3 * e + 2] = lz;
            }
        }
        // Each node's joins (CSR).
        const s = this._adjS.fit(nN + 1);
        s.fill(0, 0, nN + 1);
        const ea = this._ea.a, eb = this._eb.a;
        for (let e = 0; e < this._eCount; e++) { s[ea[e] + 1]++; s[eb[e] + 1]++; }
        for (let i = 0; i < nN; i++) s[i + 1] += s[i];
        const adj = this._adj.fit(2 * this._eCount + 1), fill = this._fill.fit(nN);
        for (let i = 0; i < nN; i++) fill[i] = s[i];
        for (let e = 0; e < this._eCount; e++) { adj[fill[ea[e]]++] = e; adj[fill[eb[e]]++] = e; }
        return nN;
    }

    _at(x, y, z) { return (x + MARGIN) + (z + MARGIN) * RX + (y - this._wLo) * RX * RX; }

    /** The node whose cell (x, y, z) is, or −1. */
    _nodeAt(x, y, z) {
        if (x < -MARGIN || x >= N_XZ + MARGIN || z < -MARGIN || z >= N_XZ + MARGIN || y < this._wLo || y > this._wHi) return -1;
        return this._map.a[this._at(x, y, z)];
    }

    /**
     * Where node j is, seen from node i's block, along join e: a branch's
     * middle; for a big log, the middle of its cell the join is through (its
     * own middle is far off, and the branch meets its side).
     */
    _seen(i, j, e, out) {
        const b = this._nb.a, o = this._no.a;
        if (this._nsq.a[j] === 0) {
            out[0] = (b[3 * j] - b[3 * i]) + o[3 * j];
            out[1] = (b[3 * j + 1] - b[3 * i + 1]) + o[3 * j + 1];
            out[2] = (b[3 * j + 2] - b[3 * i + 2]) + o[3 * j + 2];
            return;
        }
        const ec = this._ec.a, d = this._ed.a[e], D = BRANCH_DIRS[d];
        // The join's first cell, and the second's beside it.
        let x = ec[3 * e], y = ec[3 * e + 1], z = ec[3 * e + 2];
        if (this._eb.a[e] === j) { x += D[0]; y += D[1]; z += D[2]; }
        out[0] = (x - b[3 * i]) + 0.5; out[1] = (y - b[3 * i + 1]) + 0.5; out[2] = (z - b[3 * i + 2]) + 0.5;
    }

    /** Pull the nodes of plain runs toward the line through their neighbours. */
    _smooth(nN) {
        const b = this._nb.a, o = this._no.a, sq = this._nsq.a, fl = this._nfl.a;
        const s = this._adjS.a, adj = this._adj.a, ea = this._ea.a, eb = this._eb.a;
        const m = this.m;
        // What each branch meets that is not wood of its own: the ground, a cube, a twig.
        for (let i = 0; i < nN; i++) {
            if (sq[i] !== 0) continue;
            const x = b[3 * i], y = b[3 * i + 1], z = b[3 * i + 2];
            let f = 0;
            for (let d = 0; d < 6; d++) {
                const D = BRANCH_DIRS[d];
                if (this._nodeAt(x + D[0], y + D[1], z + D[2]) >= 0) continue;
                const id = m._read(x + D[0], y + D[1], z + D[2]);
                if (id === SENTINEL) continue;
                if (m._branchR[id] !== 0) f |= 4;
                else if (m._join[id] === 1) f |= d === 3 ? 1 : 2;
            }
            // On the ground with nothing over it but wood beside it: a limb lying there, not a trunk
            // standing on it. It rests on the ground (no root), and is smoothed as any limb is.
            if ((f & 1) !== 0 && s[i + 1] - s[i] > 0 && this._nodeAt(x, y + 1, z) < 0) {
                f = (f & ~1) | 8;
                o[3 * i + 1] = Math.max(0.5 - SMOOTH_MOST, this._nr.a[i] - LIE_SINK);
            }
            fl[i] = f;
        }
        const n = this._nn.fit(3 * nN), w = this._wa;
        const clamp = (v) => (v < 0.5 - SMOOTH_MOST ? 0.5 - SMOOTH_MOST : v > 0.5 + SMOOTH_MOST ? 0.5 + SMOOTH_MOST : v);
        for (let step = 0; step < SMOOTH_STEPS; step++) {
            for (let i = 0; i < nN; i++) {
                n[3 * i] = o[3 * i]; n[3 * i + 1] = o[3 * i + 1]; n[3 * i + 2] = o[3 * i + 2];
                if (sq[i] !== 0 || (fl[i] & 3) !== 0 || s[i + 1] - s[i] !== 2) continue;
                let ax = 0, ay = 0, az = 0;
                for (let k = s[i]; k < s[i + 1]; k++) {
                    const e = adj[k], j = ea[e] === i ? eb[e] : ea[e];
                    this._seen(i, j, e, w);
                    ax += w[0]; ay += w[1]; az += w[2];
                }
                n[3 * i] = clamp(o[3 * i] + SMOOTH_PULL * (ax / 2 - o[3 * i]));
                n[3 * i + 1] = clamp(o[3 * i + 1] + SMOOTH_PULL * (ay / 2 - o[3 * i + 1]));
                n[3 * i + 2] = clamp(o[3 * i + 2] + SMOOTH_PULL * (az / 2 - o[3 * i + 2]));
            }
            for (let k = 0; k < 3 * nN; k++) o[k] = n[k];
        }
    }

    // ── The pieces ──────────────────────────────────────────────────────────

    /**
     * A piece reckoned from node a's block: from (sx, sy, sz) to (ex, ey, ez),
     * ra thick at the start and rb at the end. `bits` tells it apart from the
     * other pieces of that block (its key is the same in every chunk); `node`
     * is the node it hangs from (−1 for a join). Returns its index.
     */
    _piece(kind, a, sx, sy, sz, ex, ey, ez, ra, rb, bits, node) {
        const k = this._pCount++;
        const P = this._p.fit(PS * (k + 1)), o = PS * k;
        const nb = this._nb.a, m = this.m, id = this._nid.a[a];
        P[o + P_AX] = nb[3 * a]; P[o + P_AY] = nb[3 * a + 1]; P[o + P_AZ] = nb[3 * a + 2];
        P[o + P_SX] = sx; P[o + P_SY] = sy; P[o + P_SZ] = sz;
        P[o + P_EX] = ex; P[o + P_EY] = ey; P[o + P_EZ] = ez;
        P[o + P_RA] = ra; P[o + P_RB] = rb;
        const bx = ex - sx, by = ey - sy, bz = ez - sz, l2 = bx * bx + by * by + bz * bz;
        P[o + P_BX] = bx; P[o + P_BY] = by; P[o + P_BZ] = bz; P[o + P_L2] = l2;
        P[o + P_RR] = ra - rb; P[o + P_A2] = l2 - (ra - rb) * (ra - rb); P[o + P_IL2] = l2 > 0 ? 1 / l2 : 0;
        if (kind === FRUSTUM) {
            // How much a step out from its side is a step away from it (its side leans).
            const lean = (rb - ra) / by;
            P[o + P_IL2] = 1 / Math.sqrt(1 + lean * lean);
        }
        P[o + P_KIND] = kind; P[o + P_OPEN] = 0;
        // Its key, from where it is in the world (so every chunk orders a cell's pieces alike, and
        // sums them in the same order: the same numbers to the last bit), wrapped every 1024 blocks.
        P[o + P_KEY] = (((nb[3 * a + 1] + 64) * 1024 + ((nb[3 * a + 2] + m._oz) & 1023)) * 1024 + ((nb[3 * a] + m._ox) & 1023)) * 4096 + bits;
        const rm = Math.max(ra, rb);
        P[o + P_LO] = Math.min(sx, ex) - rm; P[o + P_LO + 1] = Math.min(sy, ey) - (kind === FRUSTUM ? 0 : rm); P[o + P_LO + 2] = Math.min(sz, ez) - rm;
        P[o + P_HI] = Math.max(sx, ex) + rm; P[o + P_HI + 1] = Math.max(sy, ey) + (kind === FRUSTUM ? 0 : rm); P[o + P_HI + 2] = Math.max(sz, ez) + rm;
        P[o + P_SIDE] = m._layerSide[id]; P[o + P_TOP] = m._layerTop[id]; P[o + P_GLOW] = m._glow[id];
        P[o + P_RING] = 1;
        // The way it runs (a big log's level: straight up), and a direction square to it: the
        // bark's u is 0 there. Upright wood reckons it from x, the rest from up.
        const L = Math.sqrt(l2);
        let dx = 0, dy = 1, dz = 0;
        if (kind !== FRUSTUM && L > 1e-6) { dx = bx / L; dy = by / L; dz = bz / L; }
        P[o + P_DX] = dx; P[o + P_DY] = dy; P[o + P_DZ] = dz; P[o + P_LEN] = kind === FRUSTUM ? by : L;
        let rx = 0, ry = 1;
        if (Math.abs(dy) > 0.7) { rx = 1; ry = 0; }
        const t = rx * dx + ry * dy;
        const e1x = rx - t * dx, e1y = ry - t * dy, e1z = -t * dz;
        const el = Math.hypot(e1x, e1y, e1z) || 1;
        P[o + P_E1] = e1x / el; P[o + P_E1 + 1] = e1y / el; P[o + P_E1 + 2] = e1z / el;
        // v: where it starts along its way, in the world — so a straight run's bark goes on from
        // piece to piece (the texture repeats every block), the same in every chunk.
        const wx = nb[3 * a] + m._ox + sx, wy = nb[3 * a + 1] + sy, wz = nb[3 * a + 2] + m._oz + sz;
        const wv = wx * dx + wy * dy + wz * dz;
        P[o + P_V0] = wv - Math.floor(wv / 16) * 16;
        this._uf.fit(k + 1)[k] = k;
        this._pn.fit(k + 1)[k] = node;
        return k;
    }

    /** Mark piece k as wood that fills between other wood (a square's middle): it gives no bark of its own (_barkPiece). */
    _asFill(k) { this._p.a[PS * k + P_OPEN] = FILL; }

    _find(k) {
        const uf = this._uf.a;
        while (uf[k] !== k) { uf[k] = uf[uf[k]]; k = uf[k]; }
        return k;
    }

    /** One limb, of the two pieces' limbs; it goes by the smaller key, so it is the same whatever order they were met in. */
    _union(a, b) {
        if (a < 0 || b < 0) return;
        a = this._find(a); b = this._find(b);
        if (a === b) return;
        const P = this._p.a;
        if (P[PS * a + P_KEY] <= P[PS * b + P_KEY]) this._uf.a[b] = a; else this._uf.a[a] = b;
    }

    /** The pieces of the wood, and which limb each is part of. Returns how many. */
    _pieces(nN) {
        const nb = this._nb.a, o = this._no.a, nr = this._nr.a, sq = this._nsq.a, fl = this._nfl.a, nid = this._nid.a;
        const ea = this._ea.a, eb = this._eb.a, ed = this._ed.a, s = this._adjS.a, adj = this._adj.a;
        const m = this.m, w = this._wa;
        this._pCount = 0;
        const edgeP = this._edgeP.fit(this._eCount + 1);
        // Joins. Two branches: a round cone, reckoned from the one first in the world's order (lowest,
        // then by z, then by x). A branch and a big log: the branch on into the log's cell beside it,
        // as thick as it is. Two levels of a big log: nothing here (their level pieces meet).
        for (let e = 0; e < this._eCount; e++) {
            let a = ea[e], b = eb[e];
            edgeP[e] = -1;
            if (sq[a] !== 0 && sq[b] !== 0) continue;
            if (sq[a] !== 0 || sq[b] !== 0) {
                const br = sq[a] === 0 ? a : b, lg = br === a ? b : a;
                this._seen(br, lg, e, w);
                const d = br === a ? ed[e] : ed[e] ^ 1;
                edgeP[e] = this._piece(CONE, br, o[3 * br], o[3 * br + 1], o[3 * br + 2], w[0], w[1], w[2], nr[br], nr[br], 1000 + d, -1);
                continue;
            }
            const before = nb[3 * a + 1] !== nb[3 * b + 1] ? nb[3 * a + 1] < nb[3 * b + 1]
                : nb[3 * a + 2] !== nb[3 * b + 2] ? nb[3 * a + 2] < nb[3 * b + 2] : nb[3 * a] < nb[3 * b];
            if (!before) { const t = a; a = b; b = t; }
            const dx = nb[3 * b] - nb[3 * a], dy = nb[3 * b + 1] - nb[3 * a + 1], dz = nb[3 * b + 2] - nb[3 * a + 2];
            edgeP[e] = this._piece(CONE, a, o[3 * a], o[3 * a + 1], o[3 * a + 2], dx + o[3 * b], dy + o[3 * b + 1], dz + o[3 * b + 2],
                nr[a], nr[b], ((dx + 2) * 4 + (dy + 1)) * 4 + (dz + 2), -1);
        }
        // Wood on all four corners of a square (a limb laid up beside its trunk, two trunks side by side,
        // a bough over a bough): the four joins round it leave a hole in its middle, and the surface
        // drew a ring of wood with a hole through it — a loop at every such fork. Two pieces across
        // the middle, from side to side each way, fill it: the wood there is one mass.
        for (let i = 0; i < nN; i++) {
            if (sq[i] !== 0) continue;
            const x = nb[3 * i], y = nb[3 * i + 1], z = nb[3 * i + 2];
            for (let pl = 0; pl < 3; pl++) {
                const U = SQUARE_U[pl], V = SQUARE_V[pl];
                const b = this._nodeAt(x + U[0], y + U[1], z + U[2]);
                const c = this._nodeAt(x + U[0] + V[0], y + U[1] + V[1], z + U[2] + V[2]);
                const d = this._nodeAt(x + V[0], y + V[1], z + V[2]);
                // Three corners wood and the fourth a twig (a twig closing a limb back onto its trunk),
                // found from the corner across from the twig, whichever way round: a piece across the
                // middle, from the one wood to the other, and one from that corner toward the twig,
                // ending short of it — the twig's own tube is drawn on to its middle. The hole that
                // made the limb a handle is gone.
                for (let qd = 0; qd < 4; qd++) {
                    const su = (qd & 1) !== 0 ? -1 : 1, sv = (qd & 2) !== 0 ? -1 : 1;
                    const ux = su * U[0], uy = su * U[1], uz = su * U[2], vx = sv * V[0], vy = sv * V[1], vz = sv * V[2];
                    const b3 = this._nodeAt(x + ux, y + uy, z + uz), d3 = this._nodeAt(x + vx, y + vy, z + vz);
                    if (b3 < 0 || d3 < 0 || sq[b3] !== 0 || sq[d3] !== 0) continue;
                    const tx = x + ux + vx, ty = y + uy + vy, tz = z + uz + vz;
                    if (this._nodeAt(tx, ty, tz) >= 0) continue;
                    const t = m._read(tx, ty, tz), rt = t === SENTINEL ? 0 : m._branchR[t];
                    if (rt === 0 || rt >= WOOD_R) continue;
                    const r = Math.max(R_LEAST, Math.min(nr[b3], nr[d3]));
                    const bx = ux + o[3 * b3], by = uy + o[3 * b3 + 1], bz = uz + o[3 * b3 + 2];
                    const dx = vx + o[3 * d3], dy = vy + o[3 * d3 + 1], dz = vz + o[3 * d3 + 2];
                    this._asFill(this._piece(CONE, i, bx, by, bz, dx, dy, dz, r, r, 1520 + 8 * pl + 2 * qd, -1));
                    const ex = 0.5 + 0.62 * (ux + vx), ey = 0.5 + 0.62 * (uy + vy), ez = 0.5 + 0.62 * (uz + vz);
                    this._asFill(this._piece(CONE, i, o[3 * i], o[3 * i + 1], o[3 * i + 2], ex, ey, ez, Math.max(R_LEAST, Math.min(nr[i], r)), R_LEAST, 1521 + 8 * pl + 2 * qd, -1));
                }
                if (b < 0 || c < 0 || d < 0 || sq[b] !== 0 || sq[c] !== 0 || sq[d] !== 0) continue;
                const r = Math.min(nr[i], nr[b], nr[c], nr[d]);
                // Each corner's middle, from i's block.
                const ix = o[3 * i], iy = o[3 * i + 1], iz = o[3 * i + 2];
                const bx = U[0] + o[3 * b], by = U[1] + o[3 * b + 1], bz = U[2] + o[3 * b + 2];
                const cx = U[0] + V[0] + o[3 * c], cy = U[1] + V[1] + o[3 * c + 1], cz = U[2] + V[2] + o[3 * c + 2];
                const dx = V[0] + o[3 * d], dy = V[1] + o[3 * d + 1], dz = V[2] + o[3 * d + 2];
                this._asFill(this._piece(CONE, i, (ix + bx) / 2, (iy + by) / 2, (iz + bz) / 2, (dx + cx) / 2, (dy + cy) / 2, (dz + cz) / 2, r, r, 1500 + 2 * pl, -1));
                this._asFill(this._piece(CONE, i, (ix + dx) / 2, (iy + dy) / 2, (iz + dz) / 2, (bx + cx) / 2, (by + cy) / 2, (bz + cz) / 2, r, r, 1501 + 2 * pl, -1));
            }
        }
        // Big logs: a piece a level, cut flat top and bottom, from the middle of the face under it to
        // the middle of the face over it — between two levels of one log, half way between their
        // middles and thicknesses, so the log is one; into one branch over or under it, that
        // branch's, so it tapers into it.
        const level = this._level.fit(nN);
        for (let i = 0; i < nN; i++) {
            level[i] = -1;
            if (sq[i] === 0) continue;
            const st = this._wb;
            const lo = this._station(i, false, st), lx = st[0], lz = st[1], lr = st[2], loOpen = this._shared;
            const hi = this._station(i, true, st), hx = st[0], hz = st[1], hr = st[2], hiOpen = this._shared;
            level[i] = this._piece(FRUSTUM, i, lx, 0, lz, hx, 1, hz, lr, hr, 1400, i);
            this._p.a[PS * level[i] + P_OPEN] = (loOpen ? 1 : 0) | (hiOpen ? 2 : 0);
            this._p.a[PS * level[i] + P_RING] = sq[i];
            if (lo >= 0) this._union(level[i], edgeP[lo]);
            if (hi >= 0) this._union(level[i], edgeP[hi]);
        }
        // Levels of a log one above the other are one limb.
        for (let e = 0; e < this._eCount; e++) if (sq[ea[e]] !== 0 && sq[eb[e]] !== 0) this._union(level[ea[e]], level[eb[e]]);

        // What else each node meets: the ground (roots), a cube, a twig; and its cut ends.
        const ext = this._ext;
        for (let i = 0; i < nN; i++) {
            ext.length = 0;
            const x = nb[3 * i], y = nb[3 * i + 1], z = nb[3 * i + 2], r = nr[i];
            const ox = o[3 * i], oy = o[3 * i + 1], oz = o[3 * i + 2];
            if (sq[i] === 0) {
                const r16 = m._branchR[nid[i]];
                let joins = s[i + 1] - s[i], lastD = -1;
                for (let d = 0; d < 6; d++) {
                    const D = BRANCH_DIRS[d], bx = x + D[0], by = y + D[1], bz = z + D[2];
                    if (this._nodeAt(bx, by, bz) >= 0) continue;
                    const id2 = m._read(bx, by, bz);
                    if (id2 === SENTINEL) continue;
                    const rt = m._branchR[id2];
                    if (rt !== 0) {
                        if (rt >= WOOD_R) continue;      // thick wood past the margin
                        const f = branchFace(rt, r16) / 16;
                        ext.push(this._piece(CONE, i, ox, oy, oz, 0.5 + D[0] * 0.5, 0.5 + D[1] * 0.5, 0.5 + D[2] * 0.5, f, f, 1100 + d, -1));
                        this._stub(x, y, z, ox, oy, oz, d, f, r, nid[i]);
                        joins++; lastD = d;
                    } else if (m._join[id2] === 1) {
                        if (d === 3 && (fl[i] & 8) !== 0) continue;     // lying on it
                        if (d === 3) {
                            // Roots: down into the ground, flaring.
                            ext.push(this._piece(CONE, i, ox, oy, oz, ox, oy - ROOT_DOWN, oz, r, r * (r16 >= 4 ? ROOT_FLARE : 1.12), 1200, i));
                            joins++; lastD = d;
                        } else if (r16 >= BRANCH_SOLID_R) {
                            ext.push(this._piece(CONE, i, ox, oy, oz, 0.5 + D[0] * 0.8, 0.5 + D[1] * 0.8, 0.5 + D[2] * 0.8, r, r, 1210 + d, -1));
                            joins++; lastD = d;
                        }
                    }
                }
                // A thick end with one thing joined to it is cut flat on the far side; a piece alone is a
                // post. Not in a tree's crown (leaves beside it): a trunk or a bough ends there rounded,
                // as wood grows — a sawn end with its rings, inside every crown, was a thing made.
                let leafy = false;
                if (r16 >= 6 && joins <= 1) {
                    for (let d = 0; d < 6 && !leafy; d++) {
                        const D = BRANCH_DIRS[d], id2 = m._read(x + D[0], y + D[1], z + D[2]);
                        if (id2 !== SENTINEL && m._leafy[id2] === 1) leafy = true;
                    }
                }
                if (r16 >= 6 && joins === 0 && leafy) ext.push(this._piece(CONE, i, ox, oy, oz, ox, oy, oz, r, r, 1300, i));
                else if (r16 >= 6 && joins <= 1 && !leafy) {
                    if (joins === 0) ext.push(this._piece(CYL, i, 0.5, 0.5 - r, 0.5, 0.5, 0.5 + r, 0.5, r, r, 1300, i));
                    else {
                        let d;
                        if (s[i + 1] - s[i] === 1) { const e = adj[s[i]]; d = ea[e] === i ? (ed[e] ^ 1) : ed[e]; }
                        else d = lastD ^ 1;
                        // Sawn where wood is cut: a stump's top, a log lying on the ground, an end square
                        // to the ground. A bough that ends sideways in the air grew so, and is rounded: a
                        // sawn plate on the side of every oak, where a short bough left its trunk, was part
                        // of what the user saw as "choppiness" (2026-12-08).
                        const sawn = d === 2 || d === 3 || (fl[i] & 8) !== 0;
                        const D = BRANCH_DIRS[d];
                        if (sawn) ext.push(this._piece(CYL, i, ox, oy, oz, 0.5 + D[0] * 0.5, 0.5 + D[1] * 0.5, 0.5 + D[2] * 0.5, r, r, 1310 + d, i));
                        else ext.push(this._piece(CONE, i, ox, oy, oz, ox, oy, oz, r, r, 1300, i));
                    }
                }
                this._pair(i, ext, edgeP);
            } else {
                // A big log's level: roots under it, and the twigs that reach into it.
                const n = sq[i];
                let ground = false, below = false;
                for (let k = s[i]; k < s[i + 1]; k++) { const e = adj[k], j = ea[e] === i ? eb[e] : ea[e]; if (nb[3 * j + 1] < y) below = true; }
                for (let cx = x; cx < x + n; cx++) for (let cz = z; cz < z + n; cz++) {
                    const cell = m._read(cx, y, cz);
                    if (this._nodeAt(cx, y - 1, cz) < 0) {
                        const b2 = m._read(cx, y - 1, cz);
                        if (b2 !== SENTINEL && m._join[b2] === 1) ground = true;
                    }
                    for (let d = 0; d < 6; d++) {
                        const D = BRANCH_DIRS[d], bx = cx + D[0], by = y + D[1], bz = cz + D[2];
                        if (by === y && bx >= x && bx < x + n && bz >= z && bz < z + n) continue;
                        if (this._nodeAt(bx, by, bz) >= 0) continue;
                        const id2 = m._read(bx, by, bz), rt = m._branchR[id2];
                        if (id2 === SENTINEL || rt === 0 || rt >= WOOD_R) continue;
                        // A twig joins a block of wood only standing on it (BlockShapes connCode 'branch').
                        if (m._branchR[cell] === 0 && d !== 2) continue;
                        const f = branchFace(rt, m._branchR[cell] || 7) / 16;
                        ext.push(this._piece(CONE, i, cx - x + 0.5, 0.5, cz - z + 0.5,
                            cx - x + 0.5 + D[0] * 0.5, 0.5 + D[1] * 0.5, cz - z + 0.5 + D[2] * 0.5, f, f, 1100 + ((cx - x) * 5 + (cz - z)) * 6 + d, -1));
                        this._stub(cx, y, cz, 0.5, 0.5, 0.5, d, f, 0.4, cell);
                    }
                }
                if (ground && !below) {
                    const P = this._p.a, L = PS * level[i];
                    const p = this._piece(FRUSTUM, i, P[L + P_SX], -ROOT_DOWN, P[L + P_SZ], P[L + P_SX], 0, P[L + P_SZ],
                        P[L + P_RA] * LOG_ROOT_FLARE, P[L + P_RA], 1401, i);
                    this._p.a[PS * p + P_RING] = n;
                    // The root goes on into the level, and the level down into the root.
                    this._p.a[PS * p + P_OPEN] = 2;
                    this._p.a[L + P_OPEN] = this._p.a[L + P_OPEN] | 1;
                    this._union(p, level[i]);
                }
            }
        }
        return this._pCount;
    }

    /**
     * Where a big log's level ends below (top false) or above: its middle and
     * thickness there, into st (x z R, from its block). Returns the join it
     * tapers into there (one branch, and nothing else of its wood), or −1.
     */
    _station(i, top, st) {
        const nb = this._nb.a, o = this._no.a, nr = this._nr.a, sq = this._nsq.a;
        const ea = this._ea.a, eb = this._eb.a, s = this._adjS.a, adj = this._adj.a;
        const y = nb[3 * i + 1], want = top ? y + 1 : y - 1;
        let logs = 0, other = -1, branches = 0, bEdge = -1;
        for (let k = s[i]; k < s[i + 1]; k++) {
            const e = adj[k], j = ea[e] === i ? eb[e] : ea[e];
            if (nb[3 * j + 1] !== want) continue;
            // Only what is straight over or under it counts (not a branch leaving a cell of its side).
            if ((this._ed.a[e] >> 1) !== 1) continue;
            if (sq[j] !== 0) { logs++; other = j; } else { branches++; bEdge = e; }
        }
        st[0] = o[3 * i]; st[1] = o[3 * i + 2]; st[2] = nr[i];
        this._shared = false;
        if (logs === 1 && branches === 0) {
            // … if that log has only this one the other way.
            let back = 0;
            const y2 = nb[3 * other + 1], want2 = top ? y2 - 1 : y2 + 1;
            for (let k = s[other]; k < s[other + 1]; k++) {
                const e = adj[k], j = ea[e] === other ? eb[e] : ea[e];
                if ((this._ed.a[e] >> 1) === 1 && nb[3 * j + 1] === want2) back++;
            }
            if (back === 1) {
                this._shared = true;
                st[0] = (o[3 * i] + (nb[3 * other] - nb[3 * i]) + o[3 * other]) / 2;
                st[1] = (o[3 * i + 2] + (nb[3 * other + 2] - nb[3 * i + 2]) + o[3 * other + 2]) / 2;
                st[2] = (nr[i] + nr[other]) / 2;
            }
            return -1;
        }
        if (logs === 0 && branches === 1) {
            const j = ea[bEdge] === i ? eb[bEdge] : ea[bEdge];
            st[0] = (nb[3 * j] - nb[3 * i]) + o[3 * j]; st[1] = (nb[3 * j + 2] - nb[3 * i + 2]) + o[3 * j + 2];
            st[2] = Math.max(nr[j], branchFace(this.m._branchR[this._nid.a[j]], 7) / 16);
            return bEdge;
        }
        return -1;
    }

    /** Join the pieces at branch node i into limbs: two go on as one; through a fork the straightest, thickest pair. */
    _pair(i, ext, edgeP) {
        const P = this._p.a, s = this._adjS.a, adj = this._adj.a, nr = this._nr.a, pn = this._pn.a;
        const list = this._pairList;
        list.length = 0;
        for (let k = s[i]; k < s[i + 1]; k++) if (edgeP[adj[k]] >= 0) list.push(edgeP[adj[k]]);
        for (const p of ext) if (pn[p] === i) list.push(p);   // roots and cut ends go on the limb
        if (list.length < 2) return;
        if (list.length === 2) { this._union(list[0], list[1]); return; }
        const A = this._wa, B = this._wb;
        let best = -1e9, bestKey = Infinity, bi = -1, bj = -1;
        for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
            this._way(list[a], i, A); this._way(list[b], i, B);
            const score = -(A[0] * B[0] + A[1] * B[1] + A[2] * B[2]) + 0.5 * (A[3] + B[3]) / (2 * nr[i]);
            const key = P[PS * list[a] + P_KEY] + P[PS * list[b] + P_KEY];
            if (score > best + 1e-9 || (score > best - 1e-9 && key < bestKey)) { best = score; bestKey = key; bi = list[a]; bj = list[b]; }
        }
        if (best > -0.2) this._union(bi, bj);
    }

    /** The way piece p leaves node i, and how thick it is at its other end: into out (x y z r). */
    _way(p, i, out) {
        const P = this._p.a, o = PS * p, nb = this._nb.a;
        const fromHere = this._pn.a[p] === i
            || (P[o + P_AX] === nb[3 * i] && P[o + P_AY] === nb[3 * i + 1] && P[o + P_AZ] === nb[3 * i + 2]);
        const sgn = fromHere ? 1 : -1;
        out[0] = P[o + P_DX] * sgn; out[1] = P[o + P_DY] * sgn; out[2] = P[o + P_DZ] * sgn;
        out[3] = fromHere ? P[o + P_RB] : P[o + P_RA];
    }

    // ── The field ──────────────────────────────────────────────────────────

    /**
     * The field at the point (cx, cy, cz) + (qx, qy, qz), the block a whole
     * number and the rest an offset; the list of pieces is the cell's the point
     * is in. Sets _arg to the nearest piece.
     */
    _field(cx, cy, cz, qx, qy, qz) {
        const fx = Math.floor(qx), fy = Math.floor(qy), fz = Math.floor(qz);
        if (fx !== 0) { cx += fx; qx -= fx; }
        if (fy !== 0) { cy += fy; qy -= fy; }
        if (fz !== 0) { cz += fz; qz -= fz; }
        const c = this._cellIndex(cx, cy, cz);
        this._arg = -1;
        if (c < 0) return FAR;
        const n = this._len.a[c];
        if (n === 0) return FAR;
        return this._fieldList(this._lo.a[c], n, cx, cy, cz, qx, qy, qz);
    }

    /**
     * The field from the pieces of the list L[lo … lo + n): the nearest piece of each limb (its
     * chain), and the limbs' smooth minimum. What the meshing reads is the same sum worked out
     * faster (_cellValues) or with its slope (_fieldGrad); this is the plain one (and the test's).
     */
    _fieldList(lo, n, cx, cy, cz, qx, qy, qz) {
        const P = this._p.a, L = this._lists.a, cid = this._chainId, cmin = this._chainMin;
        const reach = TAIL * BLEND;
        let best = FAR, arg = -1, nc = 0;
        for (let k = 0; k < n; k++) {
            const p = L[lo + k], o = PS * p;
            // The point, from the piece's block: a whole number and the rest, the same in every chunk.
            const px = (cx - P[o + P_AX]) + qx, py = (cy - P[o + P_AY]) + qy, pz = (cz - P[o + P_AZ]) + qz;
            // Too far from its box to matter.
            let bx = P[o + P_LO] - px; if (bx < 0) { bx = px - P[o + P_HI]; if (bx < 0) bx = 0; }
            let by = P[o + P_LO + 1] - py; if (by < 0) { by = py - P[o + P_HI + 1]; if (by < 0) by = 0; }
            let bz = P[o + P_LO + 2] - pz; if (bz < 0) { bz = pz - P[o + P_HI + 2]; if (bz < 0) bz = 0; }
            const lim = best + reach, b2 = bx * bx + by * by + bz * bz;
            if (lim <= 0 ? b2 > 0 : b2 > lim * lim) continue;
            const d = this._dist(o, px, py, pz);
            const ch = P[o + P_CHAIN];
            let j = 0;
            while (j < nc && cid[j] !== ch) j++;
            if (j === nc) {
                if (nc === cid.length) continue;    // (never: a point near 64 limbs)
                cid[nc] = ch; cmin[nc] = d; nc++;
            } else if (d < cmin[j]) cmin[j] = d;
            if (d < best) { best = d; arg = p; }
        }
        this._arg = arg;
        if (nc <= 1) return best;
        let sum = 0;
        for (let j = 0; j < nc; j++) { const t = (cmin[j] - best) / BLEND; if (t < TAIL) sum += Math.exp(-t); }
        return best - BLEND * Math.log(sum);
    }

    /** The distance from the point (px, py, pz), from piece o's block, to the piece. */
    _dist(o, px, py, pz) {
        const P = this._p.a;
        const ax = px - P[o + P_SX], ay = py - P[o + P_SY], az = pz - P[o + P_SZ];
        const bx = P[o + P_BX], by = P[o + P_BY], bz = P[o + P_BZ], l2 = P[o + P_L2];
        const kind = P[o + P_KIND];
        if (kind === FRUSTUM) {
            // Upright: round its middle at that height, as thick as it is there; flat top and bottom —
            // but an end that goes on into the next level of the log is no end: past it, that level
            // has the point (and inside the log there is no surface between them).
            const open = P[o + P_OPEN];
            if ((open & 1) !== 0 && ay < 0) return FAR;
            if ((open & 2) !== 0 && ay > by) return FAR;
            const t = ay <= 0 ? 0 : ay >= by ? 1 : ay / by;
            const rx = ax - t * bx, rz = az - t * bz;
            const dr = (Math.sqrt(rx * rx + rz * rz) - (P[o + P_RA] + t * (P[o + P_RB] - P[o + P_RA]))) * P[o + P_IL2];
            const dv = open === 3 ? -FAR : open === 1 ? ay - by : open === 2 ? -ay : ay < by - ay ? -ay : ay - by;
            if (dr <= 0 && dv <= 0) return dr > dv ? dr : dv;
            const a = dr > 0 ? dr : 0, b = dv > 0 ? dv : 0;
            return Math.sqrt(a * a + b * b);
        }
        if (kind === CYL) {
            // A cylinder cut flat at both ends (Inigo Quilez's sdCappedCylinder).
            const paba = ax * bx + ay * by + az * bz;
            const qx = ax * l2 - bx * paba, qy = ay * l2 - by * paba, qz = az * l2 - bz * paba;
            const x = Math.sqrt(qx * qx + qy * qy + qz * qz) - P[o + P_RA] * l2;
            const y = Math.abs(paba - l2 * 0.5) - l2 * 0.5;
            const x2 = x * x, y2 = y * y * l2;
            const d = Math.max(x, y) < 0 ? -Math.min(x2, y2) : (x > 0 ? x2 : 0) + (y > 0 ? y2 : 0);
            return (d < 0 ? -Math.sqrt(-d) : Math.sqrt(d)) / l2;
        }
        const ra = P[o + P_RA], rb = P[o + P_RB], a2 = P[o + P_A2];
        if (l2 <= 1e-12 || a2 <= 0) {
            // One ball inside the other.
            const da = Math.sqrt(ax * ax + ay * ay + az * az) - ra;
            const ex = ax - bx, ey = ay - by, ez = az - bz, db = Math.sqrt(ex * ex + ey * ey + ez * ez) - rb;
            return da < db ? da : db;
        }
        // A round cone (Inigo Quilez's sdRoundCone between two points).
        const rr = P[o + P_RR], il2 = P[o + P_IL2];
        const y = ax * bx + ay * by + az * bz, z = y - l2;
        const qx = ax * l2 - bx * y, qy = ay * l2 - by * y, qz = az * l2 - bz * y;
        const x2 = qx * qx + qy * qy + qz * qz, y2 = y * y * l2, z2 = z * z * l2;
        const k = Math.sign(rr) * rr * rr * x2;
        if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - rb;
        if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - ra;
        return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - ra;
    }

    _cellIndex(cx, cy, cz) {
        if (cx < -1 || cx > N_XZ || cz < -1 || cz > N_XZ || cy < this._cyLo || cy > this._cyHi) return -1;
        return (cx + 1) + (cz + 1) * (N_XZ + 2) + (cy - this._cyLo) * (N_XZ + 2) * (N_XZ + 2);
    }

    // ── The surface ────────────────────────────────────────────────────────

    _surface(sink, mark, nP) {
        const P = this._p.a;
        for (let p = 0; p < nP; p++) P[PS * p + P_CHAIN] = this._find(p);
        // The cells round the chunk's columns, and the levels the wood near them is on.
        let yLo = N_Y, yHi = -1;
        const rel = this._rel ?? (this._rel = []);
        rel.length = 0;
        for (let p = 0; p < nP; p++) {
            const o = PS * p;
            const x0 = P[o + P_AX] + P[o + P_LO] - REACH, x1 = P[o + P_AX] + P[o + P_HI] + REACH;
            const z0 = P[o + P_AZ] + P[o + P_LO + 2] - REACH, z1 = P[o + P_AZ] + P[o + P_HI + 2] + REACH;
            if (x1 < -1 || x0 >= N_XZ + 1 || z1 < -1 || z0 >= N_XZ + 1) continue;
            rel.push(p);
            const y0 = Math.floor(P[o + P_AY] + P[o + P_LO + 1] - REACH), y1 = Math.floor(P[o + P_AY] + P[o + P_HI + 1] + REACH);
            if (y0 < yLo) yLo = y0;
            if (y1 > yHi) yHi = y1;
        }
        if (rel.length === 0) return;
        yLo = Math.max(0, yLo); yHi = Math.min(N_Y - 1, yHi);
        if (yHi < yLo) return;
        this._cyLo = yLo; this._cyHi = yHi;
        const CW = N_XZ + 2, nCells = CW * CW * (yHi - yLo + 1);
        const head = this._head.fit(nCells);
        head.fill(-1, 0, nCells);
        let links = 0;
        for (const p of rel) {
            const o = PS * p;
            const x0 = Math.max(-1, Math.floor(P[o + P_AX] + P[o + P_LO] - REACH)), x1 = Math.min(N_XZ, Math.floor(P[o + P_AX] + P[o + P_HI] + REACH));
            const y0 = Math.max(yLo, Math.floor(P[o + P_AY] + P[o + P_LO + 1] - REACH)), y1 = Math.min(yHi, Math.floor(P[o + P_AY] + P[o + P_HI + 1] + REACH));
            const z0 = Math.max(-1, Math.floor(P[o + P_AZ] + P[o + P_LO + 2] - REACH)), z1 = Math.min(N_XZ, Math.floor(P[o + P_AZ] + P[o + P_HI + 2] + REACH));
            for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
                const c = (x + 1) + (z + 1) * CW + (y - yLo) * CW * CW;
                const nx = this._next.fit(links + 1), it = this._item.fit(links + 1);
                nx[links] = head[c]; it[links] = p; head[c] = links; links++;
            }
        }
        // Each cell's list, in the order of the pieces' keys (the same in every chunk), and the field at its points.
        const lo = this._lo.fit(nCells), len = this._len.fit(nCells), valAt = this._valAt.fit(nCells), sgn = this._sgn.fit(nCells);
        let used = 0, nv = 0;
        const tmp = this._sortTmp.length >= 256 ? this._sortTmp : (this._sortTmp = new Int32Array(256));
        const cells = this._cellsUsed ?? (this._cellsUsed = []);
        cells.length = 0;
        for (let c = 0; c < nCells; c++) {
            len[c] = 0; valAt[c] = -1; sgn[c] = 1;
            let h = head[c];
            if (h < 0) continue;
            let n = 0;
            const nx = this._next.a, it = this._item.a;
            while (h >= 0) { if (n < tmp.length) tmp[n++] = it[h]; h = nx[h]; }
            for (let a = 1; a < n; a++) {
                const v = tmp[a], kv = P[PS * v + P_KEY];
                let b = a - 1;
                while (b >= 0 && P[PS * tmp[b] + P_KEY] > kv) { tmp[b + 1] = tmp[b]; b--; }
                tmp[b + 1] = v;
            }
            const L = this._lists.fit(used + n);
            for (let k = 0; k < n; k++) L[used + k] = tmp[k];
            lo[c] = used; len[c] = n; used += n;
            cells.push(c);
        }
        for (const c of cells) {
            const cx = (c % CW) - 1, cz = (((c / CW) | 0) % CW) - 1, cy = ((c / (CW * CW)) | 0) + yLo;
            this._vals.fit(nv + 64);
            valAt[c] = nv;
            this._cellValues(c, cx, cy, cz, nv);
            // Which side all its points are on (0: both).
            const V = this._vals.a;
            let pos = 0;
            for (let i = nv; i < nv + 64; i++) if (V[i] >= 0) pos++;
            sgn[c] = pos === 64 ? 1 : pos === 0 ? -1 : 0;
            nv += 64;
        }

        // The quads: across every grid edge the surface crosses, of the edges that start in the chunk's columns.
        this._vAt.fit(nCells).fill(-1, 0, nCells); this._vUsed = 0;
        this._sink = sink;
        const val = (gx, gy, gz) => {
            const cx = gx >> 2, cy = gy >> 2, cz = gz >> 2;
            const c = this._cellIndex(cx, cy, cz);
            if (c < 0 || valAt[c] < 0) return FAR;
            return this._vals.a[valAt[c] + (gx & 3) + 4 * (gy & 3) + 16 * (gz & 3)];
        };
        this._val = val;
        const q = this._qv;
        for (const c of cells) {
            const cx = (c % CW) - 1, cz = (((c / CW) | 0) % CW) - 1, cy = ((c / (CW * CW)) | 0) + yLo;
            if (cx < 0 || cx >= N_XZ || cz < 0 || cz >= N_XZ) continue;
            const V = this._vals.a, base = valAt[c];
            // No edge out of a cell on one side, into cells on that side, crosses.
            const s = sgn[c];
            if (s !== 0) {
                const a = this._cellIndex(cx + 1, cy, cz), b = this._cellIndex(cx, cy + 1, cz), d = this._cellIndex(cx, cy, cz + 1);
                if ((a < 0 ? 1 : sgn[a]) === s && (b < 0 ? 1 : sgn[b]) === s && (d < 0 ? 1 : sgn[d]) === s) continue;
            }
            let marked = false;
            for (let kz = 0; kz < GRID; kz++) for (let ky = 0; ky < GRID; ky++) for (let kx = 0; kx < GRID; kx++) {
                const i0 = base + kx + GRID * ky + GRID * GRID * kz, v0 = V[i0], in0 = v0 < 0;
                const gx = 4 * cx + kx, gy = 4 * cy + ky, gz = 4 * cz + kz;
                for (let e = 0; e < 3; e++) {
                    // (The next point along: in this cell's own numbers but for the last of a row.)
                    const v1 = e === 0 ? (kx < GRID - 1 ? V[i0 + 1] : val(gx + 1, gy, gz))
                        : e === 1 ? (ky < GRID - 1 ? V[i0 + GRID] : val(gx, gy + 1, gz))
                        : (kz < GRID - 1 ? V[i0 + GRID * GRID] : val(gx, gy, gz + 1));
                    if ((v1 < 0) === in0) continue;
                    // The four little cells round the edge, anticlockwise seen from outside (from the side the field is positive).
                    // (Each the vertex of the piece of surface round the edge's inside end, px py pz.)
                    const px = in0 ? gx : gx + (e === 0 ? 1 : 0), py = in0 ? gy : gy + (e === 1 ? 1 : 0), pz = in0 ? gz : gz + (e === 2 ? 1 : 0);
                    if (e === 0) { q[0] = this._vertex(gx, gy - 1, gz - 1, px, py, pz); q[1] = this._vertex(gx, gy, gz - 1, px, py, pz); q[2] = this._vertex(gx, gy, gz, px, py, pz); q[3] = this._vertex(gx, gy - 1, gz, px, py, pz); }
                    else if (e === 1) { q[0] = this._vertex(gx - 1, gy, gz - 1, px, py, pz); q[1] = this._vertex(gx - 1, gy, gz, px, py, pz); q[2] = this._vertex(gx, gy, gz, px, py, pz); q[3] = this._vertex(gx, gy, gz - 1, px, py, pz); }
                    else { q[0] = this._vertex(gx - 1, gy - 1, gz, px, py, pz); q[1] = this._vertex(gx, gy - 1, gz, px, py, pz); q[2] = this._vertex(gx, gy, gz, px, py, pz); q[3] = this._vertex(gx - 1, gy, gz, px, py, pz); }
                    if (q[0] < 0 || q[1] < 0 || q[2] < 0 || q[3] < 0) continue;
                    if (!marked) { mark(sink, cy >> SECTION_SHIFT); marked = true; }
                    this._quad(sink, q, !in0);
                }
            }
            if (marked) { if (cy < this.yLo) this.yLo = cy; if (cy + 1 > this.yHi) this.yHi = Math.min(N_Y - 1, cy + 1); }
        }
    }

    /**
     * The field at cell c's 64 points, into _vals from `at`: an eighth at a time (two points each way),
     * and only those the surface may be near. Far outside all the wood every point of an eighth is
     * FAR, deep inside −FAR: no edge out of such an eighth can cross the surface, so the numbers do not
     * matter. Each piece is taken once for the eight middles, and once for the eight points of an
     * eighth it may matter at (OCT_KEEP of its middle). With no pieces left out on the way (by
     * their boxes), the field is _fieldList's: what they would leave out changes neither the
     * nearest nor the sum.
     */
    _cellValues(c, cx, cy, cz, at) {
        const P = this._p.a, L = this._lists.a, V = this._vals.a, lo = this._lo.a[c];
        const n = Math.min(this._len.a[c], 256);
        const slot = this._slot, sch = this._sch, act = this._act;
        const D = this._d8.fit(8 * n), D2 = this._d8b.fit(8 * n);
        // Its pieces' limbs, in the order they are first met.
        let ns = 0;
        for (let k = 0; k < n; k++) {
            const ch = P[PS * L[lo + k] + P_CHAIN];
            let j = 0;
            while (j < ns && sch[j] !== ch) j++;
            if (j === ns) sch[ns++] = ch;
            slot[k] = j;
        }
        // The eight middles.
        for (let k = 0; k < n; k++) {
            const o = PS * L[lo + k];
            this._dist8(o, (cx - P[o + P_AX]) + 0.25, (cy - P[o + P_AY]) + 0.25, (cz - P[o + P_AZ]) + 0.25, 0.5, D, 8 * k);
        }
        for (let oi = 0; oi < 8; oi++) {
            const ox = oi & 1, oy = (oi >> 1) & 1, oz = oi >> 2;
            const f = this._combine(D, oi, n, null, slot, ns);
            const fill = f > OCT_FAR ? FAR : f < -OCT_DEEP ? -FAR : 0;
            const b0 = at + 2 * ox + GRID * 2 * oy + GRID * GRID * 2 * oz;
            if (fill !== 0) {
                for (let i = 0; i < 8; i++) V[b0 + (i & 1) + GRID * ((i >> 1) & 1) + GRID * GRID * (i >> 2)] = fill;
                continue;
            }
            // The pieces that may matter at its points (no piece is steeper than 1; a big log's level
            // that goes on is FAR past that end, and is kept whatever it is at the middle).
            const lim = this._best + TAIL * BLEND + OCT_KEEP;
            let na = 0;
            for (let k = 0; k < n; k++) {
                const o = PS * L[lo + k];
                if (D[8 * k + oi] < lim || (P[o + P_KIND] === FRUSTUM && P[o + P_OPEN] !== 0)) act[na++] = k;
            }
            for (let a = 0; a < na; a++) {
                const o = PS * L[lo + act[a]];
                this._dist8(o, (cx - P[o + P_AX]) + (OFF + 2 * ox * H), (cy - P[o + P_AY]) + (OFF + 2 * oy * H),
                    (cz - P[o + P_AZ]) + (OFF + 2 * oz * H), H, D2, 8 * a);
            }
            for (let i = 0; i < 8; i++) V[b0 + (i & 1) + GRID * ((i >> 1) & 1) + GRID * GRID * (i >> 2)] = this._combine(D2, i, na, act, slot, ns);
        }
    }

    /**
     * The field at point i of eight from the distances D[8a + i] of pieces a < n (of the cell's list,
     * or act[a] of it), their limbs slot[…] of ns: the nearest in each limb, and between limbs the
     * smooth minimum. Sets _best to the nearest.
     */
    _combine(D, i, n, act, slot, ns) {
        const cm = this._cm;
        for (let j = 0; j < ns; j++) cm[j] = FAR;
        let best = FAR;
        for (let a = 0; a < n; a++) {
            const d = D[8 * a + i], s = slot[act === null ? a : act[a]];
            if (d < cm[s]) cm[s] = d;
            if (d < best) best = d;
        }
        this._best = best;
        if (ns <= 1) return best;
        let sum = 0, many = 0;
        for (let j = 0; j < ns; j++) { const u = (cm[j] - best) / BLEND; if (u < TAIL) { sum += Math.exp(-u); many++; } }
        return many <= 1 ? best : best - BLEND * Math.log(sum);
    }

    /** Piece o's distances at eight points, (bx, by, bz) from its block and `step` more each way (x fastest), into D[at …]. */
    _dist8(o, bx, by, bz, step, D, at) {
        const P = this._p.a;
        if (P[o + P_KIND] === FRUSTUM) {
            // A big log's level (as _dist).
            const sx = P[o + P_SX], sy = P[o + P_SY], sz = P[o + P_SZ], fbx = P[o + P_BX], fby = P[o + P_BY], fbz = P[o + P_BZ];
            const open = P[o + P_OPEN], ra = P[o + P_RA], dR = P[o + P_RB] - ra, s = P[o + P_IL2];
            for (let i = 0; i < 8; i++) {
                const ax = bx + (i & 1) * step - sx, ay = by + ((i >> 1) & 1) * step - sy, az = bz + (i >> 2) * step - sz;
                if (((open & 1) !== 0 && ay < 0) || ((open & 2) !== 0 && ay > fby)) { D[at + i] = FAR; continue; }
                const tt = ay <= 0 ? 0 : ay >= fby ? 1 : ay / fby;
                const rx = ax - tt * fbx, rz = az - tt * fbz;
                const dr = (Math.sqrt(rx * rx + rz * rz) - (ra + tt * dR)) * s;
                const dv = open === 3 ? -FAR : open === 1 ? ay - fby : open === 2 ? -ay : ay < fby - ay ? -ay : ay - fby;
                if (dr <= 0 && dv <= 0) { D[at + i] = dr > dv ? dr : dv; continue; }
                const a = dr > 0 ? dr : 0, b = dv > 0 ? dv : 0;
                D[at + i] = Math.sqrt(a * a + b * b);
            }
            return;
        }
        if (P[o + P_KIND] !== CONE || P[o + P_L2] <= 1e-12 || P[o + P_A2] <= 0) {
            for (let i = 0; i < 8; i++) D[at + i] = this._dist(o, bx + (i & 1) * step, by + ((i >> 1) & 1) * step, bz + (i >> 2) * step);
            return;
        }
        // A round cone (as _dist).
        const sx = P[o + P_SX], sy = P[o + P_SY], sz = P[o + P_SZ];
        const cbx = P[o + P_BX], cby = P[o + P_BY], cbz = P[o + P_BZ], l2 = P[o + P_L2];
        const ra = P[o + P_RA], rb = P[o + P_RB], a2 = P[o + P_A2], rr = P[o + P_RR], il2 = P[o + P_IL2];
        const k0 = Math.sign(rr) * rr * rr;
        for (let i = 0; i < 8; i++) {
            const ax = bx + (i & 1) * step - sx, ay = by + ((i >> 1) & 1) * step - sy, az = bz + (i >> 2) * step - sz;
            const y = ax * cbx + ay * cby + az * cbz, z = y - l2;
            const qx = ax * l2 - cbx * y, qy = ay * l2 - cby * y, qz = az * l2 - cbz * y;
            const x2 = qx * qx + qy * qy + qz * qz, y2 = y * y * l2, z2 = z * z * l2;
            const k = k0 * x2;
            D[at + i] = Math.sign(z) * a2 * z2 > k ? Math.sqrt(x2 + z2) * il2 - rb
                : Math.sign(y) * a2 * y2 < k ? Math.sqrt(x2 + y2) * il2 - ra
                : (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - ra;
        }
    }

    /** The vertex of the little cell whose lowest corner is grid point (gx, gy, gz): its index in the sink, made the first time. */
    _vertex(gx, gy, gz, px, py, pz) {
        // Its slots: five a little cell (its case, then a vertex for each of up to four pieces of
        // surface), 320 a block, given out to a block when first asked for.
        const val = this._val, c = this._cv ?? (this._cv = new Float64Array(8));
        const bc = this._cellIndex(gx >> 2, gy >> 2, gz >> 2);
        if (bc < 0) return -1;      // (never: no quad reaches outside the cells worked out)
        const vAt = this._vAt.a;
        let off = vAt[bc];
        if (off < 0) {
            off = this._vUsed; this._vUsed += 320;
            this._vSlots.fit(this._vUsed).fill(-1, off, off + 320);
            vAt[bc] = off;
        }
        const VS = this._vSlots.a, sl = off + 5 * ((gx & 3) + 4 * (gy & 3) + 16 * (gz & 3));
        let cs = VS[sl], fresh = false;
        if (cs < 0) {
            cs = 0;
            for (let k = 0; k < 8; k++) { const v = val(gx + (k & 1), gy + ((k >> 1) & 1), gz + (k >> 2)); c[k] = v; if (v < 0) cs |= 1 << k; }
            VS[sl] = cs; fresh = true;
        }
        // Which of its pieces of surface: the one round grid point (px, py, pz), inside, one of its corners.
        const comp = COMP[8 * cs + (px - gx) + 2 * (py - gy) + 4 * (pz - gz)];
        const known = VS[sl + 1 + comp];
        if (known !== -1) return known;
        // Where the surface crosses the cell's edges into that piece, on average.
        if (!fresh) for (let k = 0; k < 8; k++) c[k] = val(gx + (k & 1), gy + ((k >> 1) & 1), gz + (k >> 2));
        let sx = 0, sy = 0, sz = 0, n = 0;
        for (let k = 0; k < 8; k++) for (let a = 0; a < 3; a++) {
            const bit = 1 << a;
            if (k & bit) continue;
            const j = k | bit, va = c[k], vb = c[j];
            if ((va < 0) === (vb < 0)) continue;
            if (COMP[8 * cs + (va < 0 ? k : j)] !== comp) continue;
            const t = va / (va - vb);
            let x = k & 1, y = (k >> 1) & 1, z = k >> 2;
            if (a === 0) x = t; else if (a === 1) y = t; else z = t;
            sx += x; sy += y; sz += z; n++;
        }
        if (n === 0) { VS[sl + 1 + comp] = -2; return -2; }
        // In the block the cell's corner is in, as an offset from it.
        const cx = gx >> 2, cy = gy >> 2, cz = gz >> 2;
        const bx = OFF + (gx & 3) * H, by = OFF + (gy & 3) * H, bz = OFF + (gz & 3) * H;
        let qx = bx + (sx / n) * H, qy = by + (sy / n) * H, qz = bz + (sz / n) * H;
        // Onto the surface, along the slope of the field, kept in its cell, twice (`NEWTON_STEPS`).
        // The last slope taken is the normal: the step after it is small.
        const g = this._g;
        let p = -1;
        for (let it = 0; it < NEWTON_STEPS; it++) {
            const f = this._grad(cx, cy, cz, qx, qy, qz, g);
            p = this._arg;
            const gl = g[0] * g[0] + g[1] * g[1] + g[2] * g[2];
            if (gl < 1e-12) break;
            qx -= f * g[0] / gl; qy -= f * g[1] / gl; qz -= f * g[2] / gl;
            qx = Math.min(bx + H, Math.max(bx, qx));
            qy = Math.min(by + H, Math.max(by, qy));
            qz = Math.min(bz + H, Math.max(bz, qz));
        }
        const gl = Math.hypot(g[0], g[1], g[2]) || 1;
        const nx = g[0] / gl, ny = g[1] / gl, nz = g[2] / gl;
        p = this._barkPiece(cx, cy, cz, qx, qy, qz, nx, ny, nz, p);
        const idx = this._emitVertex(cx + qx, cy + qy, cz + qz, nx, ny, nz, p, cx, cy, cz, qx, qy, qz);
        this._vSlots.a[sl + 1 + comp] = idx;
        return idx;
    }

    /**
     * Which piece a vertex takes its bark from. The nearest, unless that is a round
     * piece the surface faces along — the stub of a twig or a bough pointing out of
     * the wood, seen end on, whose bark wrapped round it was a whorl on the side of
     * its trunk — when another round piece nearly as near runs across the surface
     * there: the bark of the wood the surface is the side of. A cut end (a cylinder,
     * a level of a big log) keeps its rings.
     */
    _barkPiece(cx, cy, cz, qx, qy, qz, nx, ny, nz, p) {
        if (p < 0) return p;
        const P = this._p.a, op = PS * p;
        if (P[op + P_KIND] !== CONE) return p;
        const fill = P[op + P_OPEN] === FILL;
        const fx = Math.floor(qx), fy = Math.floor(qy), fz = Math.floor(qz);
        cx += fx; qx -= fx; cy += fy; qy -= fy; cz += fz; qz -= fz;
        const c = this._cellIndex(cx, cy, cz);
        if (c < 0) return p;
        const L = this._lists.a, lo = this._lo.a[c], n = this._len.a[c];
        const at = (o) => this._dist(o, (cx - P[o + P_AX]) + qx, (cy - P[o + P_AY]) + qy, (cz - P[o + P_AZ]) + qz);
        const across = (o) => P[o + P_L2] > 1e-6 ? Math.abs(nx * P[o + P_DX] + ny * P[o + P_DY] + nz * P[o + P_DZ]) : 0.5;
        const dp = at(op);
        // (Wood that fills between other wood takes the bark of the nearest wood round it.)
        let best = fill ? -1 : p, score = fill ? Infinity : across(op);
        if (score < BARK_ALONG) return p;
        const slack = fill ? BARK_FILL_SLACK : BARK_SLACK;
        for (let k = 0; k < n; k++) {
            const q = L[lo + k], o = PS * q;
            if (q === p || P[o + P_KIND] !== CONE || P[o + P_L2] <= 1e-6 || P[o + P_OPEN] === FILL) continue;
            const d = at(o) - dp;
            if (d > slack) continue;
            const s = across(o) + BARK_NEAR * Math.max(0, d);
            if (best < 0 || s < score - 1e-9 || (s < score + 1e-9 && P[o + P_KEY] < P[PS * best + P_KEY])) { score = s; best = q; }
        }
        return best < 0 ? p : best;
    }

    /**
     * The field and its slope (into g) at a point, the slope worked out exactly: of the piece
     * nearest in each limb, and between limbs as the smooth minimum weighs them.
     */
    _grad(cx, cy, cz, qx, qy, qz, g) {
        const fx = Math.floor(qx), fy = Math.floor(qy), fz = Math.floor(qz);
        cx += fx; qx -= fx; cy += fy; qy -= fy; cz += fz; qz -= fz;
        const c = this._cellIndex(cx, cy, cz);
        this._arg = -1;
        g[0] = g[1] = g[2] = 0;
        if (c < 0 || this._len.a[c] === 0) return FAR;
        return this._fieldGrad(this._lo.a[c], this._len.a[c], cx, cy, cz, qx, qy, qz, g);
    }

    /** _fieldList, with the slope (into g). The same pieces, the same sums, in the same order. */
    _fieldGrad(lo, n, cx, cy, cz, qx, qy, qz, g) {
        const P = this._p.a, L = this._lists.a, cid = this._chainId, cmin = this._chainMin, cg = this._chainG;
        const reach = TAIL * BLEND;
        let best = FAR, arg = -1, nc = 0, bj = 0;
        for (let k = 0; k < n; k++) {
            const p = L[lo + k], o = PS * p;
            const px = (cx - P[o + P_AX]) + qx, py = (cy - P[o + P_AY]) + qy, pz = (cz - P[o + P_AZ]) + qz;
            let bx = P[o + P_LO] - px; if (bx < 0) { bx = px - P[o + P_HI]; if (bx < 0) bx = 0; }
            let by = P[o + P_LO + 1] - py; if (by < 0) { by = py - P[o + P_HI + 1]; if (by < 0) by = 0; }
            let bz = P[o + P_LO + 2] - pz; if (bz < 0) { bz = pz - P[o + P_HI + 2]; if (bz < 0) bz = 0; }
            const lim = best + reach, b2 = bx * bx + by * by + bz * bz;
            if (lim <= 0 ? b2 > 0 : b2 > lim * lim) continue;
            const d = this._distG(o, px, py, pz);
            const ch = P[o + P_CHAIN];
            let j = 0;
            while (j < nc && cid[j] !== ch) j++;
            if (j === nc) {
                if (nc === cid.length) continue;
                cid[nc] = ch; cmin[nc] = d; nc++;
                cg[3 * j] = this._gx; cg[3 * j + 1] = this._gy; cg[3 * j + 2] = this._gz;
            } else if (d < cmin[j]) {
                cmin[j] = d;
                cg[3 * j] = this._gx; cg[3 * j + 1] = this._gy; cg[3 * j + 2] = this._gz;
            }
            if (d < best) { best = d; arg = p; bj = j; }
        }
        this._arg = arg;
        if (nc <= 1) {
            if (nc === 1) { g[0] = cg[3 * bj]; g[1] = cg[3 * bj + 1]; g[2] = cg[3 * bj + 2]; }
            else g[0] = g[1] = g[2] = 0;
            return best;
        }
        let sum = 0, gx = 0, gy = 0, gz = 0;
        for (let j = 0; j < nc; j++) {
            const u = (cmin[j] - best) / BLEND;
            if (u < TAIL) { const e = Math.exp(-u); sum += e; gx += e * cg[3 * j]; gy += e * cg[3 * j + 1]; gz += e * cg[3 * j + 2]; }
        }
        g[0] = gx / sum; g[1] = gy / sum; g[2] = gz / sum;
        return best - BLEND * Math.log(sum);
    }

    /** _dist, with its slope (into _gx, _gy, _gz). */
    _distG(o, px, py, pz) {
        const P = this._p.a;
        const ax = px - P[o + P_SX], ay = py - P[o + P_SY], az = pz - P[o + P_SZ];
        const bx = P[o + P_BX], by = P[o + P_BY], bz = P[o + P_BZ], l2 = P[o + P_L2];
        const kind = P[o + P_KIND];
        if (kind === FRUSTUM) {
            const open = P[o + P_OPEN];
            if (((open & 1) !== 0 && ay < 0) || ((open & 2) !== 0 && ay > by)) { this._gx = this._gy = this._gz = 0; return FAR; }
            const tin = ay > 0 && ay < by;
            const t = ay <= 0 ? 0 : ay >= by ? 1 : ay / by;
            const rx = ax - t * bx, rz = az - t * bz, rl = Math.sqrt(rx * rx + rz * rz);
            const s = P[o + P_IL2], ra = P[o + P_RA], dR = P[o + P_RB] - ra;
            const dr = (rl - (ra + t * dR)) * s;
            const ux = rl > 1e-12 ? rx / rl : 0, uz = rl > 1e-12 ? rz / rl : 0;
            const rgx = s * ux, rgz = s * uz, rgy = tin ? s * (-(ux * bx + uz * bz) - dR) / by : 0;
            const low = open === 2 || (open === 0 && ay < by - ay);
            const dv = open === 3 ? -FAR : low ? -ay : ay - by, vgy = low ? -1 : 1;
            if (dr <= 0 && dv <= 0) {
                if (dr > dv) { this._gx = rgx; this._gy = rgy; this._gz = rgz; return dr; }
                this._gx = 0; this._gy = vgy; this._gz = 0; return dv;
            }
            const a = dr > 0 ? dr : 0, b = dv > 0 ? dv : 0, d = Math.sqrt(a * a + b * b);
            this._gx = a * rgx / d; this._gy = (a * rgy + b * vgy) / d; this._gz = a * rgz / d;
            return d;
        }
        if (kind === CYL) {
            // As _dist reckons it: X out from its side, Y out past the nearer end.
            const Ln = P[o + P_LEN], dx = P[o + P_DX], dy = P[o + P_DY], dz = P[o + P_DZ];
            const h = ax * dx + ay * dy + az * dz;
            const qx = ax - dx * h, qy = ay - dy * h, qz = az - dz * h, ql = Math.sqrt(qx * qx + qy * qy + qz * qz);
            const X = ql - P[o + P_RA], Y = Math.abs(h - Ln * 0.5) - Ln * 0.5;
            const ux = ql > 1e-12 ? qx / ql : 0, uy = ql > 1e-12 ? qy / ql : 0, uz = ql > 1e-12 ? qz / ql : 0;
            const sg = h < Ln * 0.5 ? -1 : 1;
            if (X <= 0 && Y <= 0) {
                if (X > Y) { this._gx = ux; this._gy = uy; this._gz = uz; return X; }
                this._gx = sg * dx; this._gy = sg * dy; this._gz = sg * dz; return Y;
            }
            const a = X > 0 ? X : 0, b = Y > 0 ? Y : 0, d = Math.sqrt(a * a + b * b);
            this._gx = (a * ux + b * sg * dx) / d; this._gy = (a * uy + b * sg * dy) / d; this._gz = (a * uz + b * sg * dz) / d;
            return d;
        }
        const ra = P[o + P_RA], rb = P[o + P_RB], a2 = P[o + P_A2];
        if (l2 <= 1e-12 || a2 <= 0) {
            const la = Math.sqrt(ax * ax + ay * ay + az * az), da = la - ra;
            const ex = ax - bx, ey = ay - by, ez = az - bz, lb = Math.sqrt(ex * ex + ey * ey + ez * ez), db = lb - rb;
            if (da < db) { const i = la > 1e-12 ? 1 / la : 0; this._gx = ax * i; this._gy = ay * i; this._gz = az * i; return da; }
            const i = lb > 1e-12 ? 1 / lb : 0; this._gx = ex * i; this._gy = ey * i; this._gz = ez * i; return db;
        }
        const rr = P[o + P_RR], il2 = P[o + P_IL2];
        const y = ax * bx + ay * by + az * bz, z = y - l2;
        const qx = ax * l2 - bx * y, qy = ay * l2 - by * y, qz = az * l2 - bz * y;
        const x2 = qx * qx + qy * qy + qz * qz, y2 = y * y * l2, z2 = z * z * l2;
        const k = Math.sign(rr) * rr * rr * x2;
        if (Math.sign(z) * a2 * z2 > k) {
            const ex = ax - bx, ey = ay - by, ez = az - bz, lb = Math.sqrt(ex * ex + ey * ey + ez * ez);
            const i = lb > 1e-12 ? 1 / lb : 0; this._gx = ex * i; this._gy = ey * i; this._gz = ez * i;
            return Math.sqrt(x2 + z2) * il2 - rb;
        }
        if (Math.sign(y) * a2 * y2 < k) {
            const la = Math.sqrt(ax * ax + ay * ay + az * az);
            const i = la > 1e-12 ? 1 / la : 0; this._gx = ax * i; this._gy = ay * i; this._gz = az * i;
            return Math.sqrt(x2 + y2) * il2 - ra;
        }
        // On its side: as far out as square to it, leaning by the cone's angle.
        const Ln = Math.sqrt(l2), ca = Math.sqrt(a2) / Ln, sa = rr / Ln, xl = Math.sqrt(x2);
        const i = xl > 1e-12 ? ca / xl : 0;
        this._gx = qx * i + sa * bx / Ln; this._gy = qy * i + sa * by / Ln; this._gz = qz * i + sa * bz / Ln;
        return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - ra;
    }

    /** Write a vertex: bark wrapped round piece p, or its rings across a cut end. Returns its index. */
    _emitVertex(x, y, z, nx, ny, nz, p, cx, cy, cz, qx, qy, qz) {
        const sink = this._sink, P = this._p.a;
        let layer = -1, u = 64, v = 64, glow = 0, ang = 0, per = 0;
        if (p >= 0) {
            const o = PS * p;
            glow = P[o + P_GLOW];
            const dx = P[o + P_DX], dy = P[o + P_DY], dz = P[o + P_DZ];
            const ax = (cx - P[o + P_AX]) + qx - P[o + P_SX], ay = (cy - P[o + P_AY]) + qy - P[o + P_SY], az = (cz - P[o + P_AZ]) + qz - P[o + P_SZ];
            const along = ax * dx + ay * dy + az * dz;
            const e1x = P[o + P_E1], e1y = P[o + P_E1 + 1], e1z = P[o + P_E1 + 2];
            // (The way round is reckoned along the wood's main axis taken positive: a root
            // reaching down is wrapped the same way round as the trunk over it.)
            const sd = Math.abs(dy) >= Math.abs(dx) && Math.abs(dy) >= Math.abs(dz) ? Math.sign(dy) || 1
                : Math.abs(dx) >= Math.abs(dz) ? Math.sign(dx) || 1 : Math.sign(dz) || 1;
            const e2x = sd * (dy * e1z - dz * e1y), e2y = sd * (dz * e1x - dx * e1z), e2z = sd * (dx * e1y - dy * e1x);
            const facing = nx * dx + ny * dy + nz * dz, kind = P[o + P_KIND];
            // From its axis: a big log's level is upright, its middle moving from the one end's to the other's.
            const L = P[o + P_LEN];
            const t = L > 0 ? Math.min(1, Math.max(0, along / L)) : 0;
            let rx = ax - along * dx, ry = ay - along * dy, rz = az - along * dz;
            if (kind === FRUSTUM) { rx = ax - t * P[o + P_BX]; ry = 0; rz = az - t * P[o + P_BZ]; }
            if (kind !== CONE && Math.abs(facing) > 0.72) {
                // A cut end: the rings, across the whole of it.
                const s = P[o + P_RING];
                layer = P[o + P_TOP];
                u = 64.5 + (rx * e1x + ry * e1y + rz * e1z) / s;
                v = 64.5 + (rx * e2x + ry * e2y + rz * e2z) / s;
            } else {
                layer = P[o + P_SIDE];
                ang = Math.atan2(rx * e2x + ry * e2y + rz * e2z, rx * e1x + ry * e1y + rz * e1z);
                const R = P[o + P_RA] + t * (P[o + P_RB] - P[o + P_RA]);
                per = 2 * Math.PI * R;
                u = 64 + ang * R;
                // v: the world's own coordinate along the way the wood mostly runs (up, for a
                // trunk), so the bark goes on unbroken from piece to piece as the wood bends — each
                // piece's own way, reckoned from where it starts, jumped where two met at an angle:
                // a band round every trunk. (Wrapped every 16 blocks: _quad copies across it.)
                const ay2 = Math.abs(dy), ax2 = Math.abs(dx), az2 = Math.abs(dz);
                const wc = ay2 >= ax2 && ay2 >= az2 ? y : ax2 >= az2 ? x + this.m._ox : z + this.m._oz;
                v = 64 + (wc - Math.floor(wc / 16) * 16);
            }
        }
        const idx = (sink.pos.n / 3) | 0;
        sink.pos.push3(x, y, z);
        sink.col.push3(0, 0, 0);
        sink.lay.push1(layer);
        sink.nrm.push4(Math.round(nx * 127), Math.round(ny * 127), Math.round(nz * 127), glow);
        sink.uv.push2(u, v);
        const A = this._angles ?? (this._angles = new Grow(Float64Array, 4096));
        const a = A.fit(2 * idx + 2);
        a[2 * idx] = ang; a[2 * idx + 1] = per;
        return idx;
    }

    /** A quad of the surface (q: four vertices, anticlockwise unless `flip`), split along its shorter diagonal. */
    _quad(sink, q, flip) {
        // Where the bark's u goes round past its seam, the vertices on the far side of it get copies a turn on.
        const A = this._angles.a;
        let hi = false, lo = false;
        for (let k = 0; k < 4; k++) { const ang = A[2 * q[k]]; if (ang > 2.2) hi = true; else if (ang < -2.2) lo = true; }
        if (hi && lo) {
            for (let k = 0; k < 4; k++) {
                const i = q[k];
                if (A[2 * i] >= 0) continue;
                q[k] = this._copyVertex(sink, i, A[2 * i + 1], 0);
            }
        }
        // And where its v starts again (every 16 blocks along the wood: V0), the vertices before it
        // get copies 16 on — the same bark, the texture repeating every block.
        const uv = sink.uv.a;
        let vLo = Infinity, vHi = -Infinity;
        for (let k = 0; k < 4; k++) { const v = uv[2 * q[k] + 1]; if (v < vLo) vLo = v; if (v > vHi) vHi = v; }
        if (vHi - vLo > 8) {
            for (let k = 0; k < 4; k++) if (sink.uv.a[2 * q[k] + 1] < vHi - 8) q[k] = this._copyVertex(sink, q[k], 0, 16);
        }
        const pos = sink.pos.a;
        const a = q[0], b = flip ? q[3] : q[1], c = q[2], d = flip ? q[1] : q[3];
        // Split along the diagonal whose two triangles face the way their corners' normals do (on a
        // thin, sharply curved tip one of them may not, the other way), else along the shorter.
        const w02 = this._against(sink, a, b, c) + this._against(sink, a, c, d);
        const w13 = this._against(sink, a, b, d) + this._against(sink, b, c, d);
        if (w02 < w13 || (w02 === w13 && this._d2(pos, q[0], q[2]) <= this._d2(pos, q[1], q[3]))) { sink.idx.push3(a, b, c); sink.idx.push3(a, c, d); }
        else { sink.idx.push3(a, b, d); sink.idx.push3(b, c, d); }
    }

    _d2(pos, i, j) {
        const dx = pos[3 * i] - pos[3 * j], dy = pos[3 * i + 1] - pos[3 * j + 1], dz = pos[3 * i + 2] - pos[3 * j + 2];
        return dx * dx + dy * dy + dz * dz;
    }

    /** A copy of vertex i with its u a turn (`per`) further on. */
    /** 1 if triangle a b c faces against all three of its corners' normals, else 0. */
    _against(sink, a, b, c) {
        const p = sink.pos.a, n = sink.nrm.a;
        const ux = p[3 * b] - p[3 * a], uy = p[3 * b + 1] - p[3 * a + 1], uz = p[3 * b + 2] - p[3 * a + 2];
        const vx = p[3 * c] - p[3 * a], vy = p[3 * c + 1] - p[3 * a + 1], vz = p[3 * c + 2] - p[3 * a + 2];
        const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
        for (const k of [a, b, c]) if (gx * n[4 * k] + gy * n[4 * k + 1] + gz * n[4 * k + 2] > 0) return 0;
        return 1;
    }

    _copyVertex(sink, i, per, dv) {
        const idx = (sink.pos.n / 3) | 0;
        const p = sink.pos.a, c = sink.col.a, l = sink.lay.a, n = sink.nrm.a, uv = sink.uv.a;
        sink.pos.push3(p[3 * i], p[3 * i + 1], p[3 * i + 2]);
        sink.col.push3(c[3 * i], c[3 * i + 1], c[3 * i + 2]);
        sink.lay.push1(l[i]);
        sink.nrm.push4(n[4 * i], n[4 * i + 1], n[4 * i + 2], n[4 * i + 3]);
        sink.uv.push2(uv[2 * i] + per, uv[2 * i + 1] + dv);
        const A = this._angles.fit(2 * idx + 2);
        A[2 * idx] = A[2 * i] + (per !== 0 ? 2 * Math.PI : 0); A[2 * idx + 1] = A[2 * i + 1];
        return idx;
    }
}
