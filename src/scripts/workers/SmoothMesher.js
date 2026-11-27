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
 *   • Standing water beside the ground is carried on over it, as far as the
 *     ground stays under its surface (_emitShores): the water meets the shore
 *     along a curve, and no edge of it hangs in the air over the ground.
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
    KIND_EMPTY, KIND_MESH, SENTINEL, SMOOTH_REACH, SMOOTH_SAMPLES, GENTLE_DEFAULT,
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

/** A normal component (-1..1) as a signed byte, as GreedyMesher stores them. */
const n8 = (v) => Math.round((v > 1 ? 1 : v < -1 ? -1 : v) * 127);

/** The block face (0..5 = +X -X +Y -Y +Z -Z) closest to a direction; ties go to ±Y. */
function closestFace(nx, ny, nz) {
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
    if (ay >= ax && ay >= az) return ny > 0 ? 2 : 3;
    if (ax >= az)             return nx > 0 ? 0 : 1;
    return nz > 0 ? 4 : 5;
}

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
        const most    = SMOOTH_SAMPLES[SMOOTH_SAMPLES.length - 1].length * 3;
        this._stripT  = new Float64Array(most);
        this._stripB  = new Float64Array(most);
        this._stripP  = new Float64Array(most);
        this._cut     = new Float64Array(4);
        // A piece of a shore's water: a grid triangle cut to where the ground
        // is under the water (at most four corners), u and v.
        this._wu = new Float64Array(8);
        this._wv = new Float64Array(8);

        // Set per job by prepare().
        this._v = null;
        this._px = this._nx = this._pz = this._nz = null;
        this._cpp = this._cpn = this._cnp = this._cnn = null;
        this._list = [];
    }

    /**
     * Classify every Mesh voxel in the chunk and collect the deformed ones.
     *
     * @param {Uint16Array} voxels     this chunk, expanded
     * @param {object}      neighbors  { "1,0", "-1,0", "0,1", "0,-1" } expanded chunks
     * @param {object}      diagonals  { "1,1", "1,-1", "-1,1", "-1,-1" } expanded chunks
     * @param {{min,max}}   yRange
     * @returns {{ occ, partial, emit(sink), shore(sink), read(lx, ly, lz) }} context for GreedyMesher.meshGroup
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

        return {
            occ: this.occ,
            partial,
            read: this._get,
            // For what stands on the ground (a plant): is this block ground, and how high is its surface.
            isMesh: (id) => this.kind[id] === KIND_MESH,
            topHeight: (lx, ly, lz) => this.topHeight(lx, ly, lz),
            emit: (sink) => {
                for (let i = 0; i < list.length; i += 4) {
                    // Everything a deformed voxel draws is inside its own cell,
                    // so it belongs to that cell's section.
                    markSection(sink, list[i + 1] >> SECTION_SHIFT);
                    describeVoxel(this.field, this.flipped, list[i], list[i + 1], list[i + 2], s);
                    this._emitVoxel(sink, list[i], list[i + 1], list[i + 2], list[i + 3], s);
                }
            },
            shore: (sink) => this._emitShores(sink),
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
        const g = occ[above] ? null : this._emitPatch(sink, s.top, false, lx, ly, lz, id, null);
        if (!occ[this._read(lx, ly - 1, lz)]) this._emitPatch(sink, s.bot, true,  lx, ly, lz, id, g);
        const surface = this.kind[above] === KIND_EMPTY;
        for (const sd of SIDES) {
            const nid = this._read(lx + sd.dx, ly, lz + sd.dz);
            if (!occ[nid]) this._emitSide(sink, s, sd, lx, ly, lz, id);
            if (surface)   this._emitWall(sink, s, sd, lx, ly, lz, nid);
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
        const layer = (ni === 2 ? m._layerTop : ni === 3 ? m._layerBottom : m._layerSide)[id];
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
     * @param nid the block across that side, on this level
     */
    _emitWall(sink, s, sd, lx, ly, lz, nid) {
        const kind = this.kind, nk = kind[nid];
        // Open ground beside: it draws nothing over this voxel's edge (no
        // surface leaves its own block).
        if (nk !== KIND_MESH) return;
        const e = sd.edge, top = s.top;
        const a = EDGE_A[e], b = EDGE_B[e];
        const ca = top.c[a], cb = top.c[b];
        if (ca >= 1 && cb >= 1) return;                   // this edge is at full height: nothing shows over it
        const nx = lx + sd.dx, nz = lz + sd.dz;

        // Which voxel of that column the wall is the side of (the one on this
        // level), and that column's own top voxel within reach, if it has one
        // (sy; NaN: it goes on up, or is built on).
        let sy = NaN;
        const u1 = kind[this._read(nx, ly + 1, nz)];
        if (u1 === KIND_EMPTY) return;                    // a top voxel on this level: it shares the edge
        if (u1 === KIND_MESH) {
            const u2 = kind[this._read(nx, ly + 2, nz)];
            if (u2 === KIND_EMPTY) sy = ly + 1;
            else if (u2 === KIND_MESH && kind[this._read(nx, ly + 3, nz)] === KIND_EMPTY) sy = ly + 2;
        }

        const eo = e ^ 1;        // the same lattice edge, as the voxel across it numbers it
        let other = null, off = 0;
        if (sy === sy) {
            off = sy - ly;
            if (describeVoxel(this.field, this.flipped, nx, sy, nz, this._shape2)) other = this._shape2.top;
        }

        // Both lines at every sample either takes — and where the other
        // column's line passes the top of this level, a sample exactly there:
        // cut off sample by sample, the wall would lose the corner between.
        const cap = 1;
        const S = top.sets[other ? Math.max(top.elev[e], other.elev[eo]) : top.elev[e]];
        const P = this._stripP, lo = this._stripB, hi = this._stripT, ev = this._e;
        let n = 0, any = false, pl = 0, ll = 0, hl = 0;
        for (let k = 0; k < S.length; k++) {
            const p = S[k];
            edgeSample(top, e, p, ev);
            const l = ev[0];
            let h = cap;
            if (other) { edgeSample(other, eo, p, ev); h = ev[0] + off; }
            else if (sy === sy) h = 1 + off;                  // a whole block
            if (k > 0 && (hl - cap) * (h - cap) < 0) {
                const q = (cap - hl) / (h - hl);
                P[n] = pl + (p - pl) * q; lo[n] = ll + (l - ll) * q; hi[n] = cap;
                if (hi[n] > lo[n]) any = true;
                n++;
            }
            P[n] = p; lo[n] = l; hi[n] = h > cap ? cap : h;
            if (hi[n] > lo[n]) any = true;
            n++;
            pl = p; ll = l; hl = h;
        }
        if (any) this._strip(sink, sd, lx, ly, lz, P, n, lo, hi, false, nid);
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
     * Ground beside water comes down to the bottom of its block at the water's
     * edge (water is open ground to it), which is under the water's surface
     * (WATER_SURFACE). So the surface of the water is drawn on over the
     * ground, wherever the ground is under it: the shoreline is where the
     * ground comes up out of the water — a curve across the block, the same
     * curve in both blocks either side of a seam, since both draw that seam's
     * line — and the edge of the water's own block, which used to hang in the
     * air over the ground sloping away under it, is covered.
     *
     * Only standing water open to the sky, on this voxel's level, beside it or
     * at one of its corners; and only on the part of the voxel nearer that
     * water than any dry open ground beside it, so the water does not reach
     * across to ground that runs down somewhere dry. In the transparent mesh,
     * twice like all the water (once facing each way).
     */
    _emitShores(sink) {
        const list = this._list, m = this.mesher, kind = this.kind, s = this._shape;
        const flow = m._flow, airLike = m._airLike, cutout = m._cutout;
        const W = WATER_SURFACE;
        for (let i = 0; i < list.length; i += 4) {
            const lx = list[i], ly = list[i + 1], lz = list[i + 2];
            const over = this._read(lx, ly + 1, lz);
            if (kind[over] !== KIND_EMPTY || flow[over] !== 0) continue;   // covered, or under water itself
            // Which of the eight round it are water whose surface is open, and
            // which are dry open ground (air, a plant, flowing water).
            let wet = 0, dry = 0, layer = -1;
            for (let k = 0; k < 8; k++) {
                const x = lx + AROUND_DX[k], z = lz + AROUND_DZ[k];
                const id = this._read(x, ly, z);
                if (flow[id] === FLUID_SOURCE) {
                    const up = this._read(x, ly + 1, z);
                    if (airLike[up] === 1 || cutout[up] === 1) {
                        wet |= 1 << k;
                        if (layer < 0) layer = m._layerTop[id];
                        continue;
                    }
                }
                if (kind[id] === KIND_EMPTY) dry |= 1 << k;
            }
            if (wet === 0) continue;
            if (!describeVoxel(this.field, this.flipped, lx, ly, lz, s)) continue;
            const g = surfaceGrid(s.top, false);
            this._shoreWater(sink, g, lx, ly, lz, W, wet, dry, layer);
        }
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

    /** The water over one shore voxel: each triangle of its top grid, cut to where the ground is under level W. */
    _shoreWater(sink, g, lx, ly, lz, W, wet, dry, layer) {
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
                    this._waterTri(sink, u0, v0, h00, u1, v0, h10, u1, v1, h11, lx, ly, lz, W, wet, dry, layer);
                    this._waterTri(sink, u0, v0, h00, u1, v1, h11, u0, v1, h01, lx, ly, lz, W, wet, dry, layer);
                } else {
                    this._waterTri(sink, u0, v0, h00, u1, v0, h10, u0, v1, h01, lx, ly, lz, W, wet, dry, layer);
                    this._waterTri(sink, u1, v0, h10, u1, v1, h11, u0, v1, h01, lx, ly, lz, W, wet, dry, layer);
                }
            }
        }
    }

    /** The part of one ground triangle that is under level W, as a piece of water's surface at W. */
    _waterTri(sink, ua, va, ha, ub, vb, hb, uc, vc, hc, lx, ly, lz, W, wet, dry, layer) {
        const U = this._wu, V = this._wv;
        let n = 0;
        // Clip the triangle to h < W (the ground is planar over it).
        const pu = [ua, ub, uc], pv = [va, vb, vc], ph = [ha, hb, hc];
        for (let a = 0; a < 3; a++) {
            const b = (a + 1) % 3;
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
        m._fluidQuad(sink, 1, ly + 1, layer, 0, 127, 0);
    }
}
