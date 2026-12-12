/**
 * SmoothMesher — the smooth-terrain pass that runs alongside GreedyMesher.
 *
 * Only used in smooth worlds. Shapes come from engine/SmoothShape.js, which the
 * player's collision also uses, so what is drawn is what is collided with.
 *
 * Division of labour with the greedy mesher:
 *   • Solid blocks, and Mesh blocks whose shape works out to a full cube (every
 *     buried voxel and the level interior of terrain), stay in the greedy
 *     pass — level ground is still one quad per merged rectangle.
 *   • Deformed Mesh voxels are flagged in `partial`, skipped by the greedy pass
 *     and emitted here: a sampled top patch, a sampled bottom patch, and a
 *     strip on each open side between the two. Everything a voxel draws is
 *     inside its own block (SmoothShape.js, rule 1).
 *   • Where two columns do not draw the same line along the edge between them
 *     (a step of two blocks or more, a corner with higher and lower ground
 *     round it, ground pinned by a Solid block), the higher one's side shows
 *     above the lower one's edge. The lower one's top voxel draws that wall
 *     (_emitWall), up to the top of its own level; from there up the higher
 *     column's own faces and strips take over.
 *   • Every Mesh voxel hides faces drawn against it (`occ`). See
 *     buildOccluderTable for why that is safe even for deformed ones.
 *   • Water is open ground to the shapes, as air is: ground under and beside
 *     it is smooth, as on land (the user, 2026-12-04). So a shore comes down
 *     under the water's surface, and the water is drawn on over it as far as
 *     the ground stays under its surface (_emitShores): the water meets the
 *     shore along a curve, and no edge of it hangs in the air over the ground
 *     sloping away under it. (From 2026-12-02 to then water held the ground
 *     beside and under it to cubes, and this was taken out.)
 *
 * Patches are shaded smoothly: each vertex carries the surface normal at that
 * point (GreedyMesher's signed-byte `normals`), neighbouring patches compute
 * the same normal along a shared side, and the chunk shader lights every
 * pixel from the interpolated normal. The texture is chosen once per patch,
 * from the face (top, bottom or a side) closest to the patch's overall
 * direction, so a curved slope never switches texture half way across a block.
 *
 * A top patch of natural ground also carries its blend code (GreedyMesher
 * blendCode): which neighbouring ground spreads over its edges. The chunk
 * shader draws that from the code and the position inside the voxel, so the
 * patch's own triangles — the ones collision uses — do not change.
 *
 * Coordinates are chunk-local. Reads reach SMOOTH_REACH voxels past the chunk
 * on X/Z — the whole of the eight chunks round it, which the job carries.
 */

import { CHUNK_SIZE, CHUNK_SIZE_Y, CHUNK_VOLUME } from '../engine/ChunkData.js';
import { FLUID_SOURCE, WATER_SURFACE } from '../engine/BlockRegistry.js';
import { FACE_NORMAL8, markSection } from './GreedyMesher.js';
import { SECTION_SHIFT } from '../engine/Visibility.js';
import {
    KIND_EMPTY, KIND_MESH, SENTINEL, SMOOTH_REACH, SMOOTH_SAMPLES, GENTLE_DEFAULT, SMOOTH_DEEP,
    EDGE_A, EDGE_B, CORNER_U, CORNER_V,
    SmoothField, buildKindTable, buildOccluderTable, describeVoxel, isDeformed, newShape,
    edgeSample, surfaceGrid, gridHeightAt,
} from '../engine/SmoothShape.js';

const N_XZ = CHUNK_SIZE;
const N_Y  = CHUNK_SIZE_Y;
const SY   = CHUNK_SIZE;
const SZ   = CHUNK_SIZE * CHUNK_SIZE_Y;

// The four sides: neighbour offset, and the patch edge lying on that side.
const SIDES = [
    { dx:  1, dz:  0, edge: 3 },   // +X  (u = 1)
    { dx: -1, dz:  0, edge: 2 },   // -X  (u = 0)
    { dx:  0, dz:  1, edge: 1 },   // +Z  (v = 1)
    { dx:  0, dz: -1, edge: 0 },   // -Z  (v = 0)
];

// The eight columns round a voxel: the four sides (−x, +x, −z, +z), then the
// four corners (−x−z, +x−z, −x+z, +x+z). A shore's water and dry ground.
const AROUND_DX = [-1, 1, 0, 0, -1, 1, -1, 1];
const AROUND_DZ = [0, 0, -1, 1, -1, -1, 1, 1];

/** How far the point (u, v) of a voxel is from the side or corner `k` of AROUND. */
function distTo(k, u, v) {
    switch (k) {
        case 0: return u;
        case 1: return 1 - u;
        case 2: return v;
        case 3: return 1 - v;
        case 4: return Math.hypot(u, v);
        case 5: return Math.hypot(1 - u, v);
        case 6: return Math.hypot(u, 1 - v);
        default: return Math.hypot(1 - u, 1 - v);
    }
}

/** A normal component (-1..1) as a signed byte, as GreedyMesher stores them. */
const n8 = (v) => Math.round((v > 1 ? 1 : v < -1 ? -1 : v) * 127);

/** The block face (0..5 = +X -X +Y -Y +Z -Z) closest to a direction; ties go to ±Y. */
function closestFace(nx, ny, nz) {
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
    if (ay >= ax && ay >= az) return ny > 0 ? 2 : 3;
    if (ax >= az)             return nx > 0 ? 0 : 1;
    return nz > 0 ? 4 : 5;
}

export class SmoothMesher {
    /**
     * @param {BlockRegistry} reg
     * @param {GreedyMesher}  mesher  — shares its colour and texture-layer tables
     * @param {number}        [gentle]  the world's gentle-ground radius (SmoothShape gentleRadius)
     */
    constructor(reg, mesher, gentle = GENTLE_DEFAULT) {
        this.kind    = buildKindTable(reg);
        this.occ     = buildOccluderTable(reg);
        this.mesher  = mesher;
        this.partial = new Uint8Array(CHUNK_VOLUME);

        // Every lattice line a chunk's shapes read lies within SMOOTH_REACH of
        // the chunk (the voxels drawn, and the ground beside them whose walls
        // they draw), at any level of the column plus a few either side of
        // the world.
        const get     = (x, y, z) => this._read(x, y, z);
        this._get     = get;
        const R = SMOOTH_REACH, wide = CHUNK_SIZE + 2 * R + 1;
        this.field    = new SmoothField(this.kind, get, false, { x0: -R, z0: -R, nx: wide, nz: wide, y0: -8, ny: N_Y + 16 }, gentle);
        this.flipped  = new SmoothField(this.kind, get, true,  { x0: -R, z0: -R, nx: wide, nz: wide, y0: -N_Y - 8, ny: N_Y + 16 }, gentle);
        this._shape   = newShape();
        this._shape2  = newShape();   // the ground beside the voxel being emitted
        this._e       = new Float64Array(2);
        // Room for a strip's samples, and two more between each pair (a wall
        // is cut off at the top of its level: see _emitWall; a side, where
        // the ground beside crosses its edges: _emitSide).
        // (A clipped strip: up to four more between each pair, _clippedStrip.)
        const most    = SMOOTH_SAMPLES[SMOOTH_SAMPLES.length - 1].length * 5;
        this._stripT  = new Float64Array(most);
        this._stripB  = new Float64Array(most);
        this._stripP  = new Float64Array(most);
        this._lineA   = new Float64Array(most);
        this._lineB   = new Float64Array(most);
        this._qs      = new Float64Array(4);
        this._cut     = new Float64Array(4);
        // A piece of a shore's water: a grid triangle cut to where the ground
        // is under the water (at most four corners), u and v.
        this._wu = new Float64Array(8);
        this._wv = new Float64Array(8);
        this._pu = new Float64Array(3);
        this._pv = new Float64Array(3);
        this._ph = new Float64Array(3);

        // Set per job by prepare().
        this._v = null;
        this._px = this._nx = this._pz = this._nz = null;
        this._cpp = this._cpn = this._cnp = this._cnn = null;
        this._list = [];
        this._cuts = [];   // blocks a top's surface comes down into: (lx, ly, lz, id, how far under the top)
    }

    /**
     * Classify every Mesh voxel in the chunk and collect the deformed ones.
     *
     * @param {Uint16Array} voxels     this chunk, expanded
     * @param {object}      neighbors  { "1,0", "-1,0", "0,1", "0,-1" } expanded chunks
     * @param {object}      diagonals  { "1,1", "1,-1", "-1,1", "-1,-1" } expanded chunks
     * @param {{min,max}}   yRange
     * @returns {{ occ, partial, emit(sink), shore(sink), read(lx, ly, lz) }} context for GreedyMesher.meshGroup (shore: standing water on over its shore, into the transparent sink)
     */
    prepare(voxels, neighbors, diagonals, yRange) {
        this._v   = voxels;
        this._px  = neighbors?.['1,0']  ?? null;
        this._nx  = neighbors?.['-1,0'] ?? null;
        this._pz  = neighbors?.['0,1']  ?? null;
        this._nz  = neighbors?.['0,-1'] ?? null;
        this._cpp = diagonals?.['1,1']  ?? null;
        this._cpn = diagonals?.['1,-1'] ?? null;
        this._cnp = diagonals?.['-1,1'] ?? null;
        this._cnn = diagonals?.['-1,-1'] ?? null;
        const kind = this.kind, partial = this.partial, s = this._shape;
        partial.fill(0);

        const yMin = Math.max(0, yRange?.min ?? 0);
        const yMax = Math.min(N_Y - 1, yRange?.max ?? N_Y - 1);
        // Memos for the levels this chunk has ground on, and a few either side.
        this.field.rebase(yMin - 8, yMax + 8);
        this.flipped.rebase(-1 - yMax - 8, -1 - yMin + 8);

        // Deformed voxels as flat (lx, ly, lz, id) records. Only their corners
        // are looked at here; the shapes are worked out when they are emitted.
        const list = this._list;
        list.length = 0;
        for (let lz = 0; lz < N_XZ; lz++) {
            for (let ly = yMin; ly <= yMax; ly++) {
                const row = ly * SY + lz * SZ;
                // describeVoxel's buried-voxel fast path, read straight from the
                // chunk: a block above and below means a full cube. Only valid
                // away from the world's top and bottom, where those reads stay
                // inside this array; the ends go through describeVoxel as before.
                const inner = ly > 0 && ly < N_Y - 1;
                for (let lx = 0; lx < N_XZ; lx++) {
                    const i  = row + lx;
                    const id = voxels[i];
                    if (kind[id] !== KIND_MESH) continue;
                    if (inner && kind[voxels[i + SY]] !== KIND_EMPTY && kind[voxels[i - SY]] !== KIND_EMPTY) continue;
                    if (!isDeformed(this.field, this.flipped, lx, ly, lz)) continue;
                    partial[i] = 1;
                    list.push(lx, ly, lz, id);
                }
            }
        }

        // A top whose surface comes down into the ground under it — on steep
        // ground (SmoothShape, "Steep ground"), or half a block at a half
        // corner — cuts those blocks too: they leave the greedy pass, and draw
        // what of their sides is left above the ground beside them (_emitCut).
        // The top's own patch is the surface, all of it.
        const cuts = this._cuts;
        cuts.length = 0;
        for (let i = 0; i < list.length; i += 4) {
            const lx = list[i], ly = list[i + 1], lz = list[i + 2];
            if (kind[this._read(lx, ly + 1, lz)] !== KIND_EMPTY) continue;
            let m = 0;
            for (let c = 0; c < 4; c++) { const v = this.field.corner(lx + CORNER_U[c], ly, lz + CORNER_V[c], true); if (v < m) m = v; }
            if (m >= -0.5) continue;
            const d = Math.min(SMOOTH_DEEP - 1, Math.ceil(-m - 1e-9));
            for (let j = 1; j <= d && ly - j >= 0; j++) {
                const ci = lx + (ly - j) * SY + lz * SZ;
                if (kind[voxels[ci]] !== KIND_MESH || partial[ci]) break;
                partial[ci] = 1;
                cuts.push(lx, ly - j, lz, voxels[ci], j);
            }
        }

        return {
            occ: this.occ,
            partial,
            read: this._get,
            // For what stands on the ground (a plant): is this block ground, and how high is its surface.
            isMesh: (id) => this.kind[id] === KIND_MESH,
            topHeight: (lx, ly, lz) => this.topHeight(lx, ly, lz),
            // The height of the ground's surface at the lattice corner (X, Z) of level ly, in that
            // level's blocks: what every voxel round that corner draws there (GreedyMesher._emitFluids).
            corner: (X, ly, Z) => this.field.corner(X, ly, Z, true),
            shore: (sink) => this._emitShores(sink),
            emit: (sink) => {
                for (let i = 0; i < list.length; i += 4) {
                    // Everything a deformed voxel draws is inside its own cell,
                    // so it belongs to that cell's section.
                    markSection(sink, list[i + 1] >> SECTION_SHIFT);
                    describeVoxel(this.field, this.flipped, list[i], list[i + 1], list[i + 2], s);
                    this._emitVoxel(sink, list[i], list[i + 1], list[i + 2], list[i + 3], s);
                }
                for (let i = 0; i < cuts.length; i += 5) {
                    markSection(sink, cuts[i + 1] >> SECTION_SHIFT);
                    this._emitCut(sink, cuts[i], cuts[i + 1], cuts[i + 2], cuts[i + 3], cuts[i + 4]);
                }
            },
        };
    }

    isMesh(id) { return this.kind[id] === KIND_MESH; }

    /**
     * Height, as a fraction of the voxel, of the top surface at the centre of
     * the Mesh voxel at (lx, ly, lz): 1 for a full cube. Exactly what the
     * collider (SmoothTerrain) reports there. Reads this job's memos, so it
     * must follow prepare() for the same chunk.
     */
    topHeight(lx, ly, lz) {
        const s = this._shape;
        if (!describeVoxel(this.field, this.flipped, lx, ly, lz, s)) return 1;
        return gridHeightAt(surfaceGrid(s.top, false), 0.5, 0.5);
    }

    /** Read a voxel at chunk-local coords: this chunk, or one of the eight round it (SENTINEL past them). */
    _read(lx, ly, lz) {
        if (ly < 0 || ly >= N_Y || lx < -N_XZ || lx >= 2 * N_XZ || lz < -N_XZ || lz >= 2 * N_XZ) return SENTINEL;
        const ox = lx < 0 ? -1 : lx >= N_XZ ? 1 : 0;
        const oz = lz < 0 ? -1 : lz >= N_XZ ? 1 : 0;
        if (ox === 0 && oz === 0) return this._v[lx + ly * SY + lz * SZ];
        const n = ox === 0 ? (oz > 0 ? this._pz : this._nz)
                : oz === 0 ? (ox > 0 ? this._px : this._nx)
                : ox > 0 ? (oz > 0 ? this._cpp : this._cpn) : (oz > 0 ? this._cnp : this._cnn);
        return n ? n[(lx - ox * N_XZ) + ly * SY + (lz - oz * N_XZ) * SZ] : SENTINEL;
    }

    _emitVoxel(sink, lx, ly, lz, id, s) {
        const occ = this.occ;
        const above = this._read(lx, ly + 1, lz);
        // (The bottom of a thin sheet is split into triangles as its top is.)
        const below = this._read(lx, ly - 1, lz);
        const g = occ[above] ? null : this._emitPatch(sink, s.top, false, lx, ly, lz, id, null);
        if (!occ[below]) this._emitPatch(sink, s.bot, true,  lx, ly, lz, id, g);
        const surface = this.kind[above] === KIND_EMPTY, ceiling = this.kind[below] === KIND_EMPTY;
        for (const sd of SIDES) {
            const nid = this._read(lx + sd.dx, ly, lz + sd.dz);
            if (!occ[nid]) this._emitSide(sink, s, sd, lx, ly, lz, id);
            if (surface)   this._emitWall(sink, s, sd, lx, ly, lz, nid, false);
            if (ceiling)   this._emitWall(sink, s, sd, lx, ly, lz, nid, true);
        }
    }

    /**
     * One sampled patch, sharing vertices across its grid. `flip` = the bottom
     * surface (described upside down; surfaceGrid converts its heights back).
     * Returns its grid; `like` is the grid of the voxel's other surface.
     */
    _emitPatch(sink, surf, flip, lx, ly, lz, id, like) {
        const g  = surfaceGrid(surf, flip, true, like);
        const us = g.us, vs = g.vs, nu = us.length - 1, nv = vs.length - 1, w = nu + 1;
        const h  = g.h, n = g.n;
        const m  = this.mesher;

        // Texture face from the patch's overall direction: the outward normal of
        // the plane through its corners — (−sx, 1, −sz) on top, (sx, −1, sz) below.
        const r0 = h[0], r1 = h[nu], r3 = h[nv * w], r2 = h[nv * w + nu];
        const sx = ((r1 + r2) - (r0 + r3)) / 2, sz = ((r3 + r2) - (r0 + r1)) / 2;
        const ni = flip ? closestFace(sx, -1, sz) : closestFace(-sx, 1, -sz);
        // A top coming down through the ground under it, steep enough to be
        // drawn as a side (steep ground), shows what the block is made of
        // under its top — earth under grass, rock under rock — not its side,
        // whose top edge (a grass block's fringe) would come round again at
        // every level the slope passes and draw it as steps.
        let deep = false;
        if (!flip && ni !== 2 && ni !== 3) for (let k = 0; k < h.length && !deep; k++) if (h[k] < 0) deep = true;
        const layer = (ni === 2 ? m._layerTop : ni === 3 || deep ? m._layerBottom : m._layerSide)[id];
        const cb = id * 18 + ni * 3;
        // Textured: the blend bytes (MeshFormat.js) — on a top patch showing
        // its top texture, the ground that spreads over its edges.
        const code = layer >= 0 && ni === 2 && m._blend[id] !== 0 ? m.blendCode(this._get, lx, ly, lz, id) : 0;
        const cr  = layer >= 0 ? (code >>> 8) / 255 : m._colors[cb];
        const cg  = layer >= 0 ? (code & 255) / 255 : m._colors[cb + 1];
        const cbl = layer >= 0 ? m._natural[id]     : m._colors[cb + 2];
        const glow = m._glow[id];

        const base = (sink.pos.n / 3) | 0;
        for (let j = 0; j <= nv; j++) {
            const v = vs[j];
            for (let i = 0; i <= nu; i++) {
                const k = j * w + i, u = us[i], y = h[k];
                sink.pos.push3(lx + u, ly + y, lz + v);
                sink.col.push3(cr, cg, cbl);
                sink.nrm.push4(n8(n[k * 3]), n8(n[k * 3 + 1]), n8(n[k * 3 + 2]), glow);
                sink.lay.push1(layer);
                // Same axis layout as GreedyMesher: ±Y (z, x), ±X (z, y), ±Z (x, y).
                // Heights go two tiles up, as the strips' do (_strip).
                if (ni === 2 || ni === 3)      sink.uv.push2(v, u);
                else if (ni === 0 || ni === 1) sink.uv.push2(v, y + 2);
                else                           sink.uv.push2(u, y + 2);
            }
        }

        // Two triangles per cell, split on the diagonal surfaceGrid chose (the
        // same split collision uses), wound to face up — or down for a bottom.
        const idx = sink.idx;
        for (let j = 0; j < nv; j++) {
            for (let i = 0; i < nu; i++) {
                const a = base + j * w + i, b = a + 1, c = a + w, d = a + w + 1;   // 00 10 01 11
                if (g.diag[j * nu + i] === 0) {
                    if (flip) { idx.push3(a, b, d); idx.push3(a, d, c); }
                    else      { idx.push3(a, d, b); idx.push3(a, c, d); }
                } else {
                    if (flip) { idx.push3(a, b, c); idx.push3(b, d, c); }
                    else      { idx.push3(a, c, b); idx.push3(b, c, d); }
                }
            }
        }
        return g;
    }

    /**
     * The strip on one open side, between the bottom and top edge curves. It
     * samples both edges through edgeSample, at every sample either one takes,
     * so it lies exactly on the lines the top and bottom patches draw there.
     */
    _emitSide(sink, s, sd, lx, ly, lz, id) {
        const e = sd.edge;
        const top = s.top, bot = s.bot, ev = this._e;
        const S = top.sets[Math.max(top.elev[e], bot.elev[e])];   // nested: the finer set

        // Ground beside that reaches into this level from the one under it, or
        // a ceiling from the one over it (see "Half corners" in SmoothShape):
        // this side is hidden behind it, so the strip stops at its line —
        // and where that line crosses the edge between two samples, there is
        // a sample there too.
        const cut = this._besideCut(sd, lx, ly, lz, e), c = this._cut;
        const lo0 = c[0], dlo = c[1] - c[0], hi0 = c[2], dhi = c[3] - c[2];

        // Heights along the side; skip it entirely if it has no height anywhere.
        const P = this._stripP, tH = this._stripT, bH = this._stripB;
        let n = 0, any = false, pa = 0, ta = 0, ba = 0;
        const put = (p, t, b) => {
            P[n] = p;
            tH[n] = cut && t > hi0 + dhi * p ? hi0 + dhi * p : t;
            bH[n] = cut && b < lo0 + dlo * p ? lo0 + dlo * p : b;
            if (tH[n] > bH[n]) any = true;
            n++;
        };
        for (let k = 0; k < S.length; k++) {
            const p = S[k];
            edgeSample(top, e, p, ev); const t = ev[0];
            edgeSample(bot, e, p, ev); const b = 1 - ev[0];
            if (cut && k > 0) {
                const da = ba - (lo0 + dlo * pa), db = b - (lo0 + dlo * p);
                const ea = ta - (hi0 + dhi * pa), eb = t - (hi0 + dhi * p);
                let q1 = da * db < 0 ? da / (da - db) : NaN, q2 = ea * eb < 0 ? ea / (ea - eb) : NaN;
                if (q1 > q2) { const q = q1; q1 = q2; q2 = q; }
                if (q1 === q1) put(pa + (p - pa) * q1, ta + (t - ta) * q1, ba + (b - ba) * q1);
                if (q2 === q2) put(pa + (p - pa) * q2, ta + (t - ta) * q2, ba + (b - ba) * q2);
            }
            put(p, t, b);
            pa = p; ta = t; ba = b;
        }
        if (any) this._strip(sink, sd, lx, ly, lz, P, n, bH, tH, true, id);
    }

    /**
     * A block a top's surface comes down into, `j` blocks under that top (see
     * prepare): the top's patch draws the surface; this draws, on this level,
     * what shows of the sides round it. Toward open ground (air, water): its
     * own side, from its foot up to the top's edge. Toward ground beside: the
     * wall of that ground, from the top's edge up to that ground's surface
     * on this level — so between two columns the lower one draws the wall, on
     * every level, as a top does on its own (_emitWall); the higher one, whose
     * edge is above the other's, draws nothing there.
     */
    _emitCut(sink, lx, L, lz, id, j) {
        const kind = this.kind, s = this._shape, ev = this._e;
        describeVoxel(this.field, this.flipped, lx, L + j, lz, s);
        const top = s.top;
        const la = this._lineA, ha = this._lineB;
        for (const sd of SIDES) {
            const e = sd.edge, eo = e ^ 1, nx = lx + sd.dx, nz = lz + sd.dz;
            const nid = this._read(nx, L, nz), nk = kind[nid];
            if (nk !== KIND_MESH && this.occ[nid]) continue;                  // a Solid block hides it
            let other = null, off = 0;
            const wall = nk === KIND_MESH;
            if (wall) {
                // That ground's surface on this level: its top's, on this level
                // or within reach over it — else it is whole here.
                for (let q = 0; q < SMOOTH_DEEP; q++) {
                    const kq = kind[this._read(nx, L + q + 1, nz)];
                    if (kq === KIND_MESH) continue;
                    if (kq === KIND_EMPTY && describeVoxel(this.field, this.flipped, nx, L + q, nz, this._shape2)) { other = this._shape2.top; off = q; }
                    break;
                }
            }
            const S = top.sets[other ? Math.max(top.elev[e], other.elev[eo]) : top.elev[e]];
            for (let k = 0; k < S.length; k++) {
                edgeSample(top, e, S[k], ev);
                const mine = ev[0] + j;
                if (!wall) { la[k] = 0; ha[k] = mine; continue; }
                la[k] = mine;
                if (other) { edgeSample(other, eo, S[k], ev); ha[k] = ev[0] + off; } else ha[k] = 1;
            }
            this._clippedStrip(sink, sd, lx, L, lz, S, la, ha, !wall, wall ? nid : id);
        }
    }

    /**
     * A strip on side `sd` of voxel (lx, ly, lz) between two lines given at
     * the positions S (each straight between them), both clipped to the
     * voxel's own level: where either line passes the bottom or the top of the
     * level between two positions, a sample exactly there, so strips of the
     * levels over and under meet it on the line.
     */
    _clippedStrip(sink, sd, lx, ly, lz, S, la, ha, outward, id) {
        const P = this._stripP, lo = this._stripB, hi = this._stripT, qs = this._qs;
        let n = 0, any = false;
        const clip = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
        for (let k = 0; k < S.length; k++) {
            if (k > 0) {
                const p0 = S[k - 1], p1 = S[k], l0 = la[k - 1], l1 = la[k], h0 = ha[k - 1], h1 = ha[k];
                let m = 0;
                if (l0 * l1 < 0) qs[m++] = l0 / (l0 - l1);
                if ((l0 - 1) * (l1 - 1) < 0) qs[m++] = (1 - l0) / (l1 - l0);
                if (h0 * h1 < 0) qs[m++] = h0 / (h0 - h1);
                if ((h0 - 1) * (h1 - 1) < 0) qs[m++] = (1 - h0) / (h1 - h0);
                for (let a = 1; a < m; a++) for (let b = a; b > 0 && qs[b - 1] > qs[b]; b--) { const t = qs[b]; qs[b] = qs[b - 1]; qs[b - 1] = t; }
                for (let i = 0; i < m; i++) {
                    const q = qs[i];
                    P[n] = p0 + (p1 - p0) * q; lo[n] = clip(l0 + (l1 - l0) * q); hi[n] = clip(h0 + (h1 - h0) * q);
                    if (hi[n] > lo[n]) any = true;
                    n++;
                }
            }
            P[n] = S[k]; lo[n] = clip(la[k]); hi[n] = clip(ha[k]);
            if (hi[n] > lo[n]) any = true;
            n++;
        }
        if (any) this._strip(sink, sd, lx, ly, lz, P, n, lo, hi, outward, id);
    }

    /**
     * The lines, along side `sd` of voxel (lx, ly, lz), of the ground in the
     * column beside that leaves its own block into this level: its top rising
     * from the level under (into this cell's neighbour, which is open), and a
     * ceiling's bottom hanging from the level over. Into this._cut, as heights
     * of this voxel at the edge's two ends — [under at a, at b, over at a, at
     * b], ∓9 for none. Both are straight (a half corner's edges always are).
     */
    _besideCut(sd, lx, ly, lz, e) {
        const c = this._cut, kind = this.kind;
        c[0] = c[1] = -9; c[2] = c[3] = 9;
        const nx = lx + sd.dx, nz = lz + sd.dz;
        if (kind[this._read(nx, ly, nz)] !== KIND_EMPTY) return false;
        const a = EDGE_A[e], b = EDGE_B[e];
        const Xa = lx + CORNER_U[a], Za = lz + CORNER_V[a], Xb = lx + CORNER_U[b], Zb = lz + CORNER_V[b];
        let any = false;
        if (kind[this._read(nx, ly - 1, nz)] === KIND_MESH) {
            const ha = this.field.corner(Xa, ly - 1, Za), hb = this.field.corner(Xb, ly - 1, Zb);
            if (ha > 1 || hb > 1) { c[0] = ha - 1; c[1] = hb - 1; any = true; }
        }
        if (kind[this._read(nx, ly + 1, nz)] === KIND_MESH) {
            const ha = this.flipped.corner(Xa, -2 - ly, Za), hb = this.flipped.corner(Xb, -2 - ly, Zb);
            if (ha > 1 || hb > 1) { c[2] = 2 - ha; c[3] = 2 - hb; any = true; }
        }
        return any;
    }

    /**
     * The wall of the ground beside a top voxel, on the side `sd`: whatever of
     * the next column stands above this voxel's top edge there, up to the top
     * of this voxel's level (above that this column is air, and the other one
     * draws its own side). Nothing when the two columns draw the same line
     * along the edge, which is what a slope is made of.
     *
     * `flip`: the same for a ceiling — a voxel with air under it — upside
     * down: whatever of the next column hangs below this voxel's bottom edge
     * there, down to the bottom of this level. Where a ceiling climbs a block
     * a block in x and in z at once, the ceilings of its columns meet half way
     * (SmoothShape, "Half corners"), and a block held up by the one under it
     * keeps its corner: a sliver of its side shows under the ceiling beside
     * it, which nothing drew — a hole in the roof of every such cave.
     *
     * @param nid the block across that side, on this level
     */
    _emitWall(sink, s, sd, lx, ly, lz, nid, flip) {
        const kind = this.kind, nk = kind[nid];
        // Open ground beside: it draws nothing over this voxel's edge (no
        // surface leaves its own block).
        if (nk !== KIND_MESH) return;
        // Upside down, everything is as it is for a top: the surface, "up",
        // and the heights (1 − h), which are turned back at the end.
        const e = sd.edge, top = flip ? s.bot : s.top, up = flip ? -1 : 1;
        const a = EDGE_A[e], b = EDGE_B[e];
        const ca = top.c[a], cb = top.c[b];
        if (ca >= 1 && cb >= 1) return;                   // this edge is at full height: nothing shows over it
        const nx = lx + sd.dx, nz = lz + sd.dz;

        // Which voxel of that column the wall is the side of (the one on this
        // level), and that column's own top voxel within reach, if it has one
        // (sy; NaN: it goes on up, or is built on).
        let sy = NaN;
        const u1 = kind[this._read(nx, ly + up, nz)];
        if (u1 === KIND_EMPTY) return;                    // a top voxel on this level: it shares the edge
        if (u1 === KIND_MESH) {
            const u2 = kind[this._read(nx, ly + 2 * up, nz)];
            if (u2 === KIND_EMPTY) sy = ly + up;
            else if (u2 === KIND_MESH && kind[this._read(nx, ly + 3 * up, nz)] === KIND_EMPTY) sy = ly + 2 * up;
        }

        const eo = e ^ 1;        // the same lattice edge, as the voxel across it numbers it
        let other = null, off = 0;
        if (sy === sy) {
            off = (sy - ly) * up;
            if (describeVoxel(this.field, this.flipped, nx, sy, nz, this._shape2)) other = flip ? this._shape2.bot : this._shape2.top;
        }

        // Both lines at every sample either takes, kept to this level: where
        // the other column's line passes its top, or this edge (coming down
        // through the ground under it, on steep ground) its bottom, a sample
        // exactly there. Under this level, the blocks this top comes down into
        // draw the wall on theirs (_emitCut).
        const S = top.sets[other ? Math.max(top.elev[e], other.elev[eo]) : top.elev[e]];
        const la = this._lineA, ha = this._lineB, ev = this._e;
        for (let k = 0; k < S.length; k++) {
            const p = S[k];
            edgeSample(top, e, p, ev);
            la[k] = ev[0];
            if (other) { edgeSample(other, eo, p, ev); ha[k] = ev[0] + off; }
            else ha[k] = sy === sy ? 1 + off : 1;              // a whole block
            if (flip) { const t = 1 - la[k]; la[k] = 1 - ha[k]; ha[k] = t; }
        }
        this._clippedStrip(sink, sd, lx, ly, lz, S, la, ha, false, nid);
    }

    /**
     * A flat strip on the side `sd` of voxel (lx, ly, lz), between the heights
     * lo[k] and hi[k] at the `n` samples P[k], drawn only where hi is above lo: a
     * stretch where the two cross ends exactly on the crossing, which lies on
     * both lines, so it leaves no crack against the patches that draw them.
     * `outward`: it faces away from the voxel (the voxel's own side) — or back
     * at it (the wall of the ground beside it). One normal, one texture: the
     * side of block `id`.
     */
    _strip(sink, sd, lx, ly, lz, P, n, lo, hi, outward, id) {
        const alongZ = sd.dx !== 0;
        const fx = lx + (sd.dx > 0 ? 1 : 0), fz = lz + (sd.dz > 0 ? 1 : 0);
        const out = sd.dx > 0 ? 0 : sd.dx < 0 ? 1 : sd.dz > 0 ? 4 : 5;
        const ni = outward ? out : out ^ 1;
        const m = this.mesher, layer = m._layerSide[id];
        const cb = id * 18 + ni * 3;
        const r  = layer >= 0 ? 0 : m._colors[cb];
        const g  = layer >= 0 ? 0 : m._colors[cb + 1];
        const bl = layer >= 0 ? m._natural[id] : m._colors[cb + 2];
        const fn = FACE_NORMAL8[ni], glow = m._glow[id];
        // Walking along +z a quad wound (low, low, high) faces −x, along +x it
        // faces +z; turn it where the strip faces the other way.
        const turn = (alongZ ? sd.dx > 0 : sd.dz < 0) === outward;

        const put = (p, h) => {
            sink.pos.push3(alongZ ? fx : lx + p, ly + h, alongZ ? lz + p : fz);
            sink.col.push3(r, g, bl);
            sink.nrm.push4(fn[0], fn[1], fn[2], glow);
            sink.lay.push1(layer);
            sink.uv.push2(p, h + 2);       // ±X: (z, y), ±Z: (x, y); two tiles up, as in _emitPatch
        };
        const idx = sink.idx;
        for (let k = 1; k < n; k++) {
            const p0 = P[k - 1], p1 = P[k];
            const d0 = hi[k - 1] - lo[k - 1], d1 = hi[k] - lo[k];
            if (d0 <= 0 && d1 <= 0) continue;
            const v = (sink.pos.n / 3) | 0;
            if (d0 > 0 && d1 > 0) {
                put(p0, lo[k - 1]); put(p0, hi[k - 1]); put(p1, lo[k]); put(p1, hi[k]);   // b0 t0 b1 t1
                if (turn) { idx.push3(v, v + 3, v + 2); idx.push3(v, v + 1, v + 3); }
                else      { idx.push3(v, v + 2, v + 3); idx.push3(v, v + 3, v + 1); }
                continue;
            }
            // One end has no height: a triangle from the other end to where the lines cross.
            const q = d0 / (d0 - d1), pc = p0 + (p1 - p0) * q, hc = lo[k - 1] + (lo[k] - lo[k - 1]) * q;
            if (d0 > 0) {
                put(p0, lo[k - 1]); put(p0, hi[k - 1]); put(pc, hc);                     // b0 t0 c
                if (turn) idx.push3(v, v + 1, v + 2); else idx.push3(v, v + 2, v + 1);
            } else {
                put(pc, hc); put(p1, lo[k]); put(p1, hi[k]);                             // c b1 t1
                if (turn) idx.push3(v, v + 2, v + 1); else idx.push3(v, v + 1, v + 2);
            }
        }
    }

    // ── Water on a shore ─────────────────────────────────────────────────────

    /**
     * Standing water carried on over the ground of its shore.
     *
     * Water is open ground to the shapes, so ground beside it comes down to
     * the bottom of its block at the water's edge — under the water's surface
     * (WATER_SURFACE) — and on steep ground further, through the blocks under
     * it (SmoothShape, "Steep ground"). So the surface of the water is drawn
     * on over the ground, wherever the ground is under it: the shoreline is
     * where the ground comes up out of the water — a curve across the block,
     * the same curve in both blocks either side of a seam, since both draw
     * that seam's line — and the edge of the water's own block, which would
     * hang in the air over the ground sloping away under it, is covered.
     *
     * Only standing water open to the sky, on the level of the top it is
     * carried over or one the top comes down to, beside it or at one of its
     * corners; and only on the part of the voxel nearer that water than any
     * dry open ground beside it, so the water does not reach across to ground
     * that runs down somewhere dry. In the transparent mesh, twice like all
     * the water (once facing each way).
     */
    _emitShores(sink) {
        const list = this._list, m = this.mesher, kind = this.kind, s = this._shape, field = this.field;
        const flow = m._flow;
        for (let i = 0; i < list.length; i += 4) {
            const lx = list[i], ly = list[i + 1], lz = list[i + 2];
            const over = this._read(lx, ly + 1, lz);
            if (kind[over] !== KIND_EMPTY || flow[over] !== 0) continue;   // covered, or under water itself
            if (m._wetAt(lx, ly, lz) !== 0) continue;                       // water in the ground of its own: drawn with the rest of the water
            // The levels its top reaches down to: its own, and on steep ground those under it.
            let low = 0;
            for (let c = 0; c < 4; c++) { const v = field.corner(lx + CORNER_U[c], ly, lz + CORNER_V[c], true); if (v < low) low = v; }
            const deepest = ly - Math.min(SMOOTH_DEEP, Math.ceil(-low - 1e-9));
            for (let L = ly; L >= deepest; L--) {
                if (L < ly && kind[this._read(lx, L, lz)] !== KIND_MESH) break;   // the column is open here: not a top come down through it
                const w = this._shoreAt(lx, L, lz);
                if (w === null) continue;
                if (!describeVoxel(field, this.flipped, lx, ly, lz, s)) break;
                this._shoreWater(sink, surfaceGrid(s.top, false), lx, ly, lz, L - ly + WATER_SURFACE, L + 1, w.wet, w.dry, w.layer);
                break;
            }
        }
    }

    /**
     * Which of the eight columns round (lx, lz) hold water on level L with its
     * surface open (`wet`): standing water, or a flow seven eighths deep, whose
     * surface is as high (WATER_SURFACE) — the water on top of every step a
     * river comes down (a fall with a 7 over it), and a stream level with the
     * water it runs out of. Which are dry open ground (`dry`: air, a plant, a
     * shallower flow). Or null with no water there.
     */
    _shoreAt(lx, L, lz) {
        const m = this.mesher, kind = this.kind, flow = m._flow, airLike = m._airLike, cutout = m._cutout;
        let wet = 0, dry = 0, layer = -1;
        for (let k = 0; k < 8; k++) {
            const x = lx + AROUND_DX[k], z = lz + AROUND_DZ[k];
            const id = m._wr(x, L, z);
            if (flow[id] === FLUID_SOURCE || flow[id] === 7) {
                const up = m._wr(x, L + 1, z);
                if (airLike[up] === 1 || cutout[up] === 1) {
                    wet |= 1 << k;
                    if (layer < 0) layer = m._layerTop[id];
                    continue;
                }
            }
            if (kind[id] === KIND_EMPTY) dry |= 1 << k;
        }
        if (wet === 0) return null;
        const r = this._shoreHit ?? (this._shoreHit = { wet: 0, dry: 0, layer: -1 });
        r.wet = wet; r.dry = dry; r.layer = layer;
        return r;
    }

    /** Is (u, v) at least as near the water (`wet`) as any dry open ground (`dry`)? */
    _nearerWater(u, v, wet, dry) {
        if (dry === 0) return true;
        let dw = Infinity, dd = Infinity;
        for (let k = 0; k < 8; k++) {
            if ((wet >> k) & 1) dw = Math.min(dw, distTo(k, u, v));
            else if ((dry >> k) & 1) dd = Math.min(dd, distTo(k, u, v));
        }
        return dw <= dd + 1e-9;
    }

    /**
     * The water over one shore voxel: each triangle of its top grid, cut to
     * where the ground is under level W (of the voxel's own block: under 0 on
     * a top that comes down into the blocks under it). `plane` is the level
     * the water's own top is on, for the order translucent faces are drawn in.
     */
    _shoreWater(sink, g, lx, ly, lz, W, plane, wet, dry, layer) {
        const us = g.us, vs = g.vs, nu = us.length - 1, nv = vs.length - 1, w = nu + 1, h = g.h;
        let lowest = Infinity;
        for (let k = 0; k < h.length; k++) if (h[k] < lowest) lowest = h[k];
        if (!(lowest < W)) return;
        for (let j = 0; j < nv; j++) {
            for (let i = 0; i < nu; i++) {
                const k = j * w + i;
                const u0 = us[i], u1 = us[i + 1], v0 = vs[j], v1 = vs[j + 1];
                const h00 = h[k], h10 = h[k + 1], h01 = h[k + w], h11 = h[k + w + 1];
                if (h00 >= W && h10 >= W && h01 >= W && h11 >= W) continue;
                if (g.diag[j * nu + i] === 0) {
                    this._waterTri(sink, u0, v0, h00, u1, v0, h10, u1, v1, h11, lx, ly, lz, W, plane, wet, dry, layer);
                    this._waterTri(sink, u0, v0, h00, u1, v1, h11, u0, v1, h01, lx, ly, lz, W, plane, wet, dry, layer);
                } else {
                    this._waterTri(sink, u0, v0, h00, u1, v0, h10, u0, v1, h01, lx, ly, lz, W, plane, wet, dry, layer);
                    this._waterTri(sink, u1, v0, h10, u1, v1, h11, u0, v1, h01, lx, ly, lz, W, plane, wet, dry, layer);
                }
            }
        }
    }

    /** The part of one ground triangle that is under level W, as a piece of water's surface at W. */
    _waterTri(sink, ua, va, ha, ub, vb, hb, uc, vc, hc, lx, ly, lz, W, plane, wet, dry, layer) {
        const U = this._wu, V = this._wv, pu = this._pu, pv = this._pv, ph = this._ph;
        pu[0] = ua; pu[1] = ub; pu[2] = uc;
        pv[0] = va; pv[1] = vb; pv[2] = vc;
        ph[0] = ha; ph[1] = hb; ph[2] = hc;
        let n = 0;
        // Clip the triangle to h < W (the ground is planar over it).
        for (let a = 0; a < 3; a++) {
            const b = a === 2 ? 0 : a + 1;
            const ina = ph[a] < W, inb = ph[b] < W;
            if (ina) { U[n] = pu[a]; V[n] = pv[a]; n++; }
            if (ina !== inb) {
                const t = (W - ph[a]) / (ph[b] - ph[a]);
                U[n] = pu[a] + (pu[b] - pu[a]) * t; V[n] = pv[a] + (pv[b] - pv[a]) * t; n++;
            }
        }
        if (n < 3) return;
        for (let q = 0; q < n; q++) if (!this._nearerWater(U[q], V[q], wet, dry)) return;
        // As a quad (a triangle repeats its last corner), wound as the water's
        // own tops are (GreedyMesher._emitFluids): its signed area in (x, z) negative.
        let area = 0;
        for (let q = 0; q < n; q++) { const r = (q + 1) % n; area += U[q] * V[r] - V[q] * U[r]; }
        if (Math.abs(area) < 1e-9) return;           // the water only touches the ground here
        const m = this.mesher, p = m._fp, t = m._fu, y = ly + W;
        for (let q = 0; q < 4; q++) {
            const src = q < n ? (area > 0 ? n - 1 - q : q) : (area > 0 ? 0 : n - 1);
            p[q * 3] = lx + U[src]; p[q * 3 + 1] = y; p[q * 3 + 2] = lz + V[src];
            t[q * 2] = V[src]; t[q * 2 + 1] = U[src];
        }
        m._fluidQuad(sink, 1, plane, layer, 0, 127, 0);
    }
}
