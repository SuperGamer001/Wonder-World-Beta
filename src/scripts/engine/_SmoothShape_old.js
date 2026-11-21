/**
 * SmoothShape — the geometry of a Mesh block in a smooth-terrain world.
 *
 * Shared by the worker mesher (what is drawn) and by collision (what you stand
 * on), so the two can never disagree. No Three.js, no DOM.
 *
 * ── The model ────────────────────────────────────────────────────────────────
 * A Mesh voxel is its unit cube, cut from above by a smooth *top surface* and
 * from below by a smooth *bottom surface*. Both are heightfields over the
 * voxel's footprint:
 *
 *     corner 0 = (x, z)   1 = (x+1, z)   2 = (x+1, z+1)   3 = (x, z+1)
 *
 * ── Tops: one smooth sheet over the ground (TopField) ────────────────────────
 * The ground's top passes through the middle of every column's top, at its
 * height (splineAt: Catmull-Rom along x, then along z, its slopes held back
 * where they would overshoot), so it is where the blocks are: a placed block
 * keeps its height at its middle, a dug hole its depth, and level ground is
 * never under the tops of its blocks. Only what stands up — the shoulder of a
 * lone block, a ridge, a hilltop, the rim of a hole — is rounded off under its
 * top. Over a column the surface may rise above its top block, by at most
 * SMOOTH_RISE, into the empty cell over it, and dip under its own voxel by at
 * most SMOOTH_DIP, where the curve takes it there (the shoulder of a stack two
 * high) and only into Mesh ground with more ground under it.
 * It is lit mostly by the slope of a B-spline over the same heights
 * (SMOOTH_SHADE), which runs smoothly over steps the curve passes through
 * block by block.
 *
 * On a gentle slope the ground is terraces: level for a few blocks, then a
 * step of one. A column's height is raised by its *lean* (0 … 1) before the
 * curve goes through it: on a terrace, to the straight line from the edge of
 * its step down to the edge of the next step up, so the slope runs over every
 * block's top; at the foot of a step, and of a wide hollow, a ramp; across a
 * diagonal where the axes say nothing (a corner). Only wide ground (a 3 × 3 of
 * columns higher or lower) makes a step: a block or a few put down, a hole
 * dug, are rounded off as they are, and the slope runs on round them. No step
 * reaches further than three columns: past that, the ground is level where its
 * blocks are, above a step and below it. A plateau's edge, a hole, a trench, a
 * pit, a ridge and the ground round anything built keep their own heights.
 *
 * The surface at a point is worked out from the 4 × 4 columns round the
 * *dual cell* the point lies in (between four column middles). Which top of a
 * column is meant, and which columns belong to the same sheet, is found by
 * walking out from the voxel's own column through the 4 × 4: a neighbour is on
 * the sheet when it has a top within SMOOTH_GAP of the column it was reached
 * from. Everything else is a cliff: ground further down counts as level with
 * the clifftop, which runs level to its edge, and ground further up as only
 * SMOOTH_CLIFF higher, which rounds the cliff's foot; the two sheets either
 * side are joined by a wall the mesher draws. Solid blocks (and anything else
 * that is not Mesh ground) are not part of the sheet: the ground runs on under
 * a block placed on it, round a tree trunk, up to a house's wall.
 *
 * Two voxels sharing a side evaluate the points on it from the same dual cell,
 * with the same columns, so they draw the same line bit for bit; and they hold
 * it within the same limits (TopField._limits). Where they are not on one
 * sheet (a cliff, a thin sheet), the mesher closes the gap with a wall
 * (SmoothMesher).
 *
 * ── Bottoms: the edge rule (SmoothField, seen upside down) ───────────────────
 * Cave ceilings and the undersides of overhangs keep the older, plainer shape.
 * For the vertical edge at lattice (X, Z), level y, look at the four voxels
 * around it at that level:
 *   • any Solid block among them      → edge is full: terrain meets a cube flush
 *   • any of them has a block above   → t = 1 (the surface continues upward)
 *   • all four filled                 → t = 1 (flat interior)
 *   • otherwise the corner drops (t = 0)
 * Edges are monotone cubics, the patch a Coons patch, and a voxel whose corners
 * all drop is a rounded *crest*. A second SmoothField that reads the world
 * upside down (`flipped`) makes its "tops" the real bottoms, so `shape.bot.c`
 * holds 1 − (real bottom height). Bottom edges are always drawn straight.
 */

import { WORLD_MIN_Y, CHUNK_SIZE_Y, CHUNK_SHIFT, CHUNK_MASK } from './ChunkData.js';

export const KIND_EMPTY = 0;   // air, liquids, plants
export const KIND_CUBE  = 1;   // Solid-type block (any opacity)
export const KIND_MESH  = 2;   // Mesh-type block

// Stands for "outside the world" / "not loaded". Treated as a filled cube, the
// same way the greedy mesher treats it as solid.
export const SENTINEL = 0xFFFF;

// Where a surface is sampled along an edge or a patch axis, by level:
//   0 — straight: just the ends. Flat and evenly sloped patches stay one quad.
//   1 — curved: thirds.
//   2 — more curved: sixths, which also take in the middle of the voxel, where
//       a mound one block wide has its top.
// The sets are nested, which is what lets two voxels sample a shared edge at
// different resolutions without cracks: every sample either one takes lies on
// the polyline through that edge's own samples (see edgeSample).
const T1 = 1 / 3, T2 = 2 / 3;
export const SMOOTH_SAMPLES = Object.freeze([
    Object.freeze([0, 1]),
    Object.freeze([0, T1, T2, 1]),
    Object.freeze([0, 1 / 6, T1, 0.5, T2, 5 / 6, 1]),
]);

// A line that would bend less than this (in blocks) from straight is drawn
// straight. Rounding that small is invisible under smooth shading, and
// straight edges are what keep flatter terrain at two triangles per block.
export const SMOOTH_MIN_BEND = 0.15;
// … and a curve that thirds of a block follow to within this is drawn in thirds,
// not sixths. (The shading follows the true surface either way: its normals
// are the spline's own.)
export const SMOOTH_FINE_BEND = 0.3;
// The middle of a top is where it passes through its column's top block: one
// whose grid would miss that by more than this gets a sample there.
export const SMOOTH_TOP_MISS = 0.1;
// How much of a top's shading comes from a B-spline over its heights rather
// than from the curve through them (0 … 1).
export const SMOOTH_SHADE = 0.8;
// Ends and the middle: for a top whose sides are straight but whose middle is not.
const HALVES = Object.freeze([0, 0.5, 1]);
/** The coarsest of the sample sets that holds every sample of both. */
function finerOf(a, b) {
    if (a === b || b.length === 2) return a;
    if (a.length === 2) return b;
    return SMOOTH_SAMPLES[2];          // thirds and halves, or either with sixths
}

// How high a crest of the edge rule stands (bottoms only: the underside of a
// floating sliver), as a fraction of its block.
export const SMOOTH_CREST = 0.6;
const CREST_RISE = SMOOTH_CREST;

// How far a top may rise over its own voxel (into the empty cell above it) and
// dip under it (into the Mesh voxel it stands on). It dips only where it is
// rounded off — the shoulder of a stack two blocks high, of a steep ridge —
// since the curve never goes under the top of ground that does not stand up.
export const SMOOTH_RISE = 1;
export const SMOOTH_DIP  = 1;
// Neighbouring columns whose tops are further apart than this are not one
// sheet of ground: between them is a cliff.
export const SMOOTH_GAP = 2;
// Ground past the foot of a cliff counts as this much higher: what rounds the
// foot of it. (Ground past its edge counts as level with the top, which runs
// level to the edge.)
export const SMOOTH_CLIFF = 1;

// How many columns either side of its own a top's spline reads.
export const SMOOTH_SPREAD = 2;
// The widest terrace — level ground between a step down and a step up — that
// is one slope (see TopField.lean): a gentle hill's terraces are a plane
// through the edges of their steps. A wider one is level where its blocks
// are, but for the foot of its step up (SMOOTH_FOOT); so is a single step, and
// a square of blocks put down. (It is also how far a column looks along its
// rows for the steps either side of it.)
export const SMOOTH_LEAN = 6;
// How far the foot of a step is filled (TopField._footAt): from the step's
// edge, a ramp down to nothing this far out — the column below the step
// three-quarters of the way up, the next a quarter. So a step's slope is
// within the three columns below its top, and the ground past them, and the
// top past its edge, are level where their blocks are. (It was 4.5: a square of
// blocks put down on a lawn stood in a hill of its own.)
export const SMOOTH_FOOT = 2;
// A hollow at least this wide (between two steps up) has the foot of each of
// its walls filled; a narrower one — a hole, a trench, a pit dug — keeps its depth.
export const SMOOTH_HOLLOW = 5;
// How far a column's lean reads from it: a step SMOOTH_LEAN along its rows, or
// the far side of a hollow SMOOTH_HOLLOW − 1 out, and two further round each
// to see how wide it is (_wide).
export const SMOOTH_LEAN_READ = Math.max(SMOOTH_LEAN, SMOOTH_HOLLOW - 1) + 2;

// Farthest the mesher reads from a voxel it draws, horizontally, in blocks: its
// own shape reads SMOOTH_SPREAD columns out, and each of those
// SMOOTH_LEAN_READ further for its lean; the walls it draws read the shape of
// the column beside it, and the water on a shore one more. At most a chunk
// (16): the mesher has the eight chunks round its own and no more. An edit this
// close to a chunk seam re-meshes the chunk across it.
export const SMOOTH_REACH = SMOOTH_SPREAD + SMOOTH_LEAN_READ + 1;
if (SMOOTH_REACH > 16) throw new Error('SMOOTH_REACH reaches past the chunks round a chunk');

// wet[id] for a kind table: 1 for liquids, which count as empty.
const WET_OF = new WeakMap();
const NO_WET = new Uint8Array(65536);

/** kind[id] for the whole 16-bit id space, so lookups never need a bounds check. */
export function buildKindTable(reg) {
    const kind = new Uint8Array(65536).fill(KIND_CUBE);
    const wet  = new Uint8Array(65536);
    for (const def of reg.serialize()) {
        const id = def.id;
        // (A plant counts for nothing: the ground runs on under it as it would have.)
        if (id === 0 || reg.isLiquid(id) || def.soft) kind[id] = KIND_EMPTY;
        else if (reg.isMesh(id))          kind[id] = KIND_MESH;
        else                              kind[id] = KIND_CUBE;
        if (id !== 0 && reg.isLiquid(id)) wet[id] = 1;
    }
    kind[0]        = KIND_EMPTY;
    kind[SENTINEL] = KIND_CUBE;
    WET_OF.set(kind, wet);
    return kind;
}

/** wet[id]: 1 for the liquids of a kind table (buildKindTable). */
export function wetTable(kind) { return WET_OF.get(kind) ?? NO_WET; }

/**
 * occ[id] = 1 when a block hides a face drawn against it. In a smooth world
 * every Mesh block qualifies, not only full-shape ones: the greedy pass never
 * draws a face between two Mesh voxels. Where the ground of one column is
 * lower than the ground beside it at the side they share, the smooth mesher
 * draws what shows (SmoothMesher, walls).
 */
export function buildOccluderTable(reg) {
    const occ = new Uint8Array(65536);
    for (const def of reg.serialize()) {
        const id = def.id;
        if (reg.isSolid(id) || reg.isMesh(id)) occ[id] = 1;
    }
    occ[0]        = 0;
    occ[SENTINEL] = 1;
    return occ;
}

// Corner (u, v) positions within the voxel, in corner order 0..3.
export const CORNER_U = [0, 1, 1, 0];
export const CORNER_V = [0, 0, 1, 1];

// Patch edges. Each runs toward increasing x or z, so the two voxels sharing an
// edge walk it the same way:
//   0: v = 0 (−z side)   1: v = 1 (+z side)   2: u = 0 (−x side)   3: u = 1 (+x side)
export const EDGE_A    = [0, 3, 0, 1];   // start corner
export const EDGE_B    = [1, 2, 3, 2];   // end corner
export const EDGE_AXIS = [0, 0, 1, 1];   // 0 = runs along x (u), 1 = along z (v)

// Neighbour across each patch edge: 0 −z, 1 +z, 2 −x, 3 +x.
export const SIDE_DX = [0, 0, -1, 1];
export const SIDE_DZ = [-1, 1, 0, 0];

// Voxels around the vertical edge at lattice (X, Z): offsets from (X, Z).
const RING_DX = [-1, 0, -1, 0];
const RING_DZ = [-1, -1, 0, 0];
// The two voxels of the ring beside each one (the fourth is diagonal to it).
const RING_N1 = [1, 0, 0, 1];
const RING_N2 = [2, 3, 3, 2];

// Packed edge span: bit 1 = some ring voxel is filled, bits 2–3 = 2·t, bits 4–5 = 2·b.
const SPAN_EMPTY = 0;
const SPAN_FULL  = 2 | (2 << 2);
const spanFilled = (s) => (s & 2) !== 0;
const spanT      = (s) => ((s >> 2) & 3) * 0.5;
const spanB      = (s) => ((s >> 4) & 3) * 0.5;

// Memo key of a lattice cell within its 16 × 16 tile (Map mode).
const cellKey = (X, y, Z) => (X & 15) | ((Z & 15) << 4) | ((y + 2048) << 8);

/**
 * The edge rule, memoised: the surfaces of the bottoms (constructed `flipped`,
 * reading voxel (x, y, z) as (x, −1 − y, z), so its "tops" are the real
 * bottoms and every rule is written once).
 */
export class SmoothField {
    /**
     * @param {Uint8Array} kind  kind table (buildKindTable)
     * @param {(x:number, y:number, z:number) => number} get  voxel id accessor
     * @param {boolean} flipped  view the world upside down
     * @param {object} [box]  lattice region the queries stay in, in this field's
     *   frame: { x0, z0, nx, nz, y0, ny }. With it, memos are flat typed arrays
     *   (the worker, which meshes one chunk at a time); without, Maps (collision,
     *   which follows the player around the world).
     */
    constructor(kind, get, flipped = false, box = null) {
        this.kind = kind;
        this.get  = flipped ? (x, y, z) => get(x, -1 - y, z) : get;
        // Bottoms are cave ceilings and overhang undersides: straight edges are
        // plenty there, and they would otherwise cost as many triangles as all
        // the terrain you can actually see.
        this.minBend = flipped ? Infinity : SMOOTH_MIN_BEND;
        this.samples = SMOOTH_SAMPLES;
        this._ks     = new Uint8Array(4);
        this._box = box;
        if (box) {
            this._x0 = box.x0; this._z0 = box.z0; this._y0 = box.y0;
            this._nx = box.nx; this._nz = box.nz; this._ny = box.ny;
            const n = box.nx * box.nz * box.ny;
            this._spanMemo  = new Uint8Array(n);        // span | 128 once computed
            this._slopeDone = new Uint8Array(n);        // bit 0: x slope, bit 1: z slope
            this._slopeX    = new Float64Array(n);
            this._slopeZ    = new Float64Array(n);
        } else {
            // Memos in 16 × 16 tiles of lattice cells, so the collider can
            // drop the ones round a change and keep the rest.
            this._tiles = new Map();
            this._tcx = NaN; this._tcz = NaN; this._tlast = null;
        }
    }

    clear() {
        if (this._box) { this._spanMemo.fill(0); this._slopeDone.fill(0); }
        else { this._tiles.clear(); this._tcx = NaN; this._tcz = NaN; this._tlast = null; }
    }
    get size() { return this._box ? 0 : this._tiles.size; }

    /** Box mode: start afresh, keeping answers for levels y0 … y1 only (in this field's frame). */
    rebase(y0, y1) {
        this._y0 = y0;
        this._ny = Math.min(this._box.ny, y1 - y0 + 1);
        const n = this._ny * this._nz * this._nx;
        this._spanMemo.fill(0, 0, n); this._slopeDone.fill(0, 0, n);
    }

    /** Map mode: forget what was worked out for the lattice cells of chunk (cx, cz). */
    dropTile(cx, cz) {
        this._tiles.delete(cx * 4194304 + cz);
        this._tcx = NaN; this._tcz = NaN; this._tlast = null;
    }

    _tile(X, Z) {
        const cx = X >> CHUNK_SHIFT, cz = Z >> CHUNK_SHIFT;
        if (cx === this._tcx && cz === this._tcz) return this._tlast;
        const key = cx * 4194304 + cz;
        let t = this._tiles.get(key);
        if (!t) { t = { spans: new Map(), slopes: new Map() }; this._tiles.set(key, t); }
        this._tcx = cx; this._tcz = cz; this._tlast = t;
        return t;
    }

    // Flat index into the box memos, or −1 outside it.
    _cell(X, y, Z) {
        const i = X - this._x0, k = Z - this._z0, j = y - this._y0;
        if (i < 0 || i >= this._nx || k < 0 || k >= this._nz || j < 0 || j >= this._ny) return -1;
        return (j * this._nz + k) * this._nx + i;
    }

    /** Packed span of the vertical edge at lattice (X, Z), level y. */
    span(X, y, Z) {
        if (this._box !== null) {
            const c = this._cell(X, y, Z);
            if (c < 0) return this._computeSpan(X, y, Z);
            const m = this._spanMemo[c];
            if (m & 128) return m & 127;
            const s = this._computeSpan(X, y, Z);
            this._spanMemo[c] = s | 128;
            return s;
        }
        const spans = this._tile(X, Z).spans, key = cellKey(X, y, Z);
        let s = spans.get(key);
        if (s === undefined) { s = this._computeSpan(X, y, Z); spans.set(key, s); }
        return s;
    }

    /** Height of the level-y surface at lattice (X, Z), in blocks above the bottom of that level: 0, ½ or 1. */
    top(X, y, Z) { return ((this.span(X, y, Z) >> 2) & 3) * 0.5; }

    _computeSpan(X, y, Z) {
        const kind = this.kind, get = this.get;
        const ks = this._ks;
        let cubes = 0;
        for (let r = 0; r < 4; r++) {
            const k = kind[get(X + RING_DX[r], y, Z + RING_DZ[r])];
            ks[r] = k;
            if (k === KIND_CUBE) cubes++;
        }
        // A Solid block holds the edge up — but not one that only touches the
        // ground here corner to corner, with nothing beside it.
        if (cubes > 0) {
            for (let r = 0; r < 4; r++) {
                if (ks[r] === KIND_CUBE && (ks[RING_N1[r]] !== KIND_EMPTY || ks[RING_N2[r]] !== KIND_EMPTY)) return SPAN_FULL;
            }
        }
        let filled = 0, topHeld = false, botHeld = false;
        for (let r = 0; r < 4; r++) {
            if (ks[r] !== KIND_MESH) continue;
            const x = X + RING_DX[r], z = Z + RING_DZ[r];
            filled++;
            if (!topHeld && kind[get(x, y + 1, z)] !== KIND_EMPTY) topHeld = true;
            if (!botHeld && kind[get(x, y - 1, z)] !== KIND_EMPTY) botHeld = true;
        }
        if (filled === 0) return SPAN_EMPTY;
        let t2 = topHeld || filled === 4 ? 2 : 0;
        let b2 = botHeld || filled === 4 ? 0 : 2;
        if (b2 > t2) { t2 = 1; b2 = 1; }
        return 2 | (t2 << 2) | (b2 << 4);
    }

    /**
     * World height (in levels) of the surface crossing the lattice line (X, Z)
     * nearest to W, or NaN if none is within 1.5 blocks: what gives a staircase
     * a steady slope.
     */
    topCrossNear(X, Z, W) {
        const base = Math.floor(W);
        let best = NaN, bestD = Infinity;
        for (let l = base - 2; l <= base + 2; l++) {
            const s = this.span(X, l, Z);
            if (!spanFilled(s)) continue;
            const t = this.top(X, l, Z);
            if (t === 1) {
                const a = this.span(X, l + 1, Z);
                if (spanFilled(a) && spanB(a) === 0) continue;   // solid carries on upward
            }
            const c = l + t, d = Math.abs(c - W);
            if (d < bestD) { best = c; bestD = d; }
        }
        return bestD <= 1.5 ? best : NaN;
    }

    /** Monotone (Fritsch–Butland) slope of the surface at (X, W, Z), along x or z. */
    slope(X, Z, W, alongZ) {
        const dx = alongZ ? 0 : 1, dz = alongZ ? 1 : 0;
        const wm = this.topCrossNear(X - dx, Z - dz, W);
        const wp = this.topCrossNear(X + dx, Z + dz, W);
        if (wm !== wm || wp !== wp) return 0;   // NaN: no surface to follow
        const dm = W - wm, dp = wp - W;
        if (dm * dp <= 0) return 0;             // peak, valley or flat: level off
        return 2 * dm * dp / (dm + dp);
    }

    /** Slope along x or z at corner (X, Z) of the level-y surfaces, agreed by every voxel at the corner. */
    cornerSlope(X, Z, y, alongZ) {
        const bit = alongZ ? 2 : 1;
        if (this._box) {
            const i = this._cell(X, y, Z);
            if (i >= 0) {
                if (this._slopeDone[i] & bit) return alongZ ? this._slopeZ[i] : this._slopeX[i];
                const m = this._cornerSlope(X, Z, y, alongZ);
                this._slopeDone[i] |= bit;
                if (alongZ) this._slopeZ[i] = m; else this._slopeX[i] = m;
                return m;
            }
            return this._cornerSlope(X, Z, y, alongZ);
        }
        const slopes = this._tile(X, Z).slopes, key = cellKey(X, y, Z) * 2 + (alongZ ? 1 : 0);
        let m = slopes.get(key);
        if (m === undefined) { m = this._cornerSlope(X, Z, y, alongZ); slopes.set(key, m); }
        return m;
    }

    _cornerSlope(X, Z, y, alongZ) {
        const W = y + this.top(X, y, Z);
        let m = this.slope(X, Z, W, alongZ);
        if (m === 0) return 0;
        const dx = alongZ ? 0 : 1, dz = alongZ ? 1 : 0;
        for (let l = y - 2; l <= y + 2; l++) {
            if (l !== y && (!spanFilled(this.span(X, l, Z)) || l + this.top(X, l, Z) !== W)) continue;
            for (let dir = -1; dir <= 1; dir += 2) {
                if (!this._liveStretch(X, Z, l, alongZ, dir)) continue;
                const hn = l + this.top(X + dir * dx, l, Z + dir * dz);
                const d  = dir > 0 ? hn - W : W - hn;      // rise in the +axis direction
                if (d === 0 || (d > 0) !== (m > 0)) return 0;
                const lim = 3 * Math.abs(d);
                if (Math.abs(m) > lim) m = m > 0 ? lim : -lim;
            }
        }
        return m;
    }

    _liveStretch(X, Z, y, alongZ, dir) {
        if (!alongZ) {
            const vx = dir > 0 ? X : X - 1;
            return this._openTop(vx, y, Z - 1) || this._openTop(vx, y, Z);
        }
        const vz = dir > 0 ? Z : Z - 1;
        return this._openTop(X - 1, y, vz) || this._openTop(X, y, vz);
    }

    _openTop(x, y, z) { return this.kind[this.get(x, y, z)] === KIND_MESH && this.kind[this.get(x, y + 1, z)] === KIND_EMPTY; }

    /** Do all four corners of the level-y voxel at (x, z) drop, by the edge rule? Then it is a thin feature. */
    _allDropped(x, y, z) {
        for (let i = 0; i < 4; i++) {
            if (spanT(this.span(x + CORNER_U[i], y, z + CORNER_V[i])) === 1) return false;
        }
        return true;
    }

    /** The corner heights of the voxel at (x, y, z), into `s`. False when all four are at 1. */
    cornersInto(x, y, z, s) {
        const c = s.c;
        let bent = false;
        for (let i = 0; i < 4; i++) {
            const v = this.top(x + CORNER_U[i], y, z + CORNER_V[i]);
            c[i] = v;
            if (v !== 1) bent = true;
        }
        s.lo = 0;
        return bent;
    }

    /** The rest of a surface, after cornersInto: slopes, crests, how each edge is drawn. */
    finishTop(x, y, z, s) {
        for (let i = 0; i < 4; i++) {
            const X = x + CORNER_U[i], Z = z + CORNER_V[i];
            s.mx[i] = this.cornerSlope(X, Z, y, false);
            s.mz[i] = this.cornerSlope(X, Z, y, true);
        }
        // A voxel whose corners all drop would flatten away: it becomes a
        // crest, from its centre to the middle of each side it shares with
        // another open voxel on this level.
        const open = this._openTop(x, y, z);
        let drops = 0;
        if (open) {
            for (let i = 0; i < 4; i++) {
                if (spanT(this.span(x + CORNER_U[i], y, z + CORNER_V[i])) !== 1) drops |= 1 << i;
            }
        }
        s.crest = drops === 15;
        const hump = s.hump;
        for (let e = 0; e < 4; e++) {
            hump[e] = 0;
            if (!s.crest && ((drops >> EDGE_A[e]) & (drops >> EDGE_B[e]) & 1) === 0) continue;
            const nx = x + SIDE_DX[e], nz = z + SIDE_DZ[e];
            if (this._openTop(nx, y, nz) && (s.crest || this._allDropped(nx, y, nz))) hump[e] = 1;
        }
        s.thin[0] = s.thin[1] = s.thin[2] = s.thin[3] = 0;
        s.sets = this.samples;
        finishSurface(s, this.minBend);
    }
}

// ── Tops ─────────────────────────────────────────────────────────────────────

// Column codes (TopField.colCode): a top found d = −2 … 2 from where it was
// looked for → (d + 2)·2 + (1 if it is the top of a Solid block); or none:
const CT_PIT = 10, CT_WALL = 11, CT_RIGID_WALL = 12;
// The columns of the 3 × 3 round one (index (dz + 1)·3 + dx + 1) that meet it
// on each side (v = 0, v = 1, u = 0, u = 1) and at each corner (0 … 3).
const LIMIT_COLS = [[1], [7], [3], [5], [0, 1, 3], [1, 2, 5], [5, 7, 8], [3, 6, 7]];
// Map mode keeps described voxels and leans in the same tiles as the column codes, under keys of their own.
const VOXEL_KEY = 1 << 24, LEAN_KEY = 2 << 24, WIDE_KEY = 3 << 24, WIDE_UP = 1 << 22;
// A Mesh top found exactly where it was looked for, one higher, one lower.
const CT_LEVEL = 4, CT_UP1 = 6, CT_DOWN1 = 2;
// Where to look, nearest first.
const CT_ORDER = [0, 1, -1, 2, -2];
// The columns round one, nearest first: x, z, and the distance from the
// middle of this column to the nearest point of that one. FOOT_OFFSETS are
// those the foot of a step is filled from (nearer than SMOOTH_FOOT);
// HOLLOW_OFFSETS those the far side of a hollow is looked for in.
function offsets(most, reach) {
    const list = [];
    for (let oz = -most; oz <= most; oz++) for (let ox = -most; ox <= most; ox++) {
        if (ox === 0 && oz === 0) continue;
        const e = Math.hypot(Math.max(Math.abs(ox) - 0.5, 0), Math.max(Math.abs(oz) - 0.5, 0));
        if (e < reach) list.push([ox, oz, e]);
    }
    list.sort((p, q) => p[2] - q[2] || p[1] - q[1] || p[0] - q[0]);
    return Float64Array.from(list.flat());
}
const FOOT_OFFSETS = offsets(Math.ceil(SMOOTH_FOOT), SMOOTH_FOOT);
const HOLLOW_OFFSETS = offsets(SMOOTH_HOLLOW - 1, SMOOTH_HOLLOW - 0.5);
// The four neighbours in the 4 × 4 of a dual cell, in a fixed order.
const NB_DI = [-1, 1, 0, 0];
const NB_DJ = [0, 0, -1, 1];

// ── The curve through the columns' tops ──────────────────────────────────────
// Along a row of four column middles p0 … p3, between p1 and p2: a cubic that
// passes through both, with the slope at each (Catmull-Rom: half the rise from
// the column before to the column after) held back where it would overshoot —
// none at a column higher or lower than both its neighbours, and never more
// than three times either rise beside it (Fritsch–Carlson). So between two
// columns it never leaves the heights of the two: the ground beside a block
// never sinks under the ground it is, nor rises over it in a lip, and a plane
// is still a plane. The surface is this along x for each of four rows, then
// along z through what those give.

// The slope at p0 between pm and pp, and how it moves with each of the three
// (into _mw: ∂/∂pm, ∂/∂p0, ∂/∂pp).
const _mw = new Float64Array(3);
function slopeAt(pm, p0, pp) {
    const a = p0 - pm, b = pp - p0;
    if (a * b <= 0) { _mw[0] = 0; _mw[1] = 0; _mw[2] = 0; return 0; }
    const m = (a + b) / 2, aa = a < 0 ? -a : a, bb = b < 0 ? -b : b;
    if (aa <= bb) {
        if ((m < 0 ? -m : m) > 3 * aa) { _mw[0] = -3; _mw[1] = 3; _mw[2] = 0; return 3 * a; }
    } else if ((m < 0 ? -m : m) > 3 * bb) { _mw[0] = 0; _mw[1] = -3; _mw[2] = 3; return 3 * b; }
    _mw[0] = -0.5; _mw[1] = 0; _mw[2] = 0.5;
    return m;
}

/**
 * The smooth sheet of the ground's top (see the header), memoised.
 *
 * Every height here is in this field's own frame of levels (the mesher's
 * chunk-local levels, the collider's world levels): r is a column's top,
 * which is the level of its top block + 1.
 */
export class TopField {
    /**
     * @param {Uint8Array} kind  kind table (buildKindTable)
     * @param {(x:number, y:number, z:number) => number} get  voxel id accessor
     * @param {object} [box]  { x0, z0, nx, nz, y0, ny }: columns and levels the
     *   queries stay in (the worker); without, Maps (the collider).
     */
    constructor(kind, get, box = null) {
        this.kind = kind;
        this.get  = get;
        this.samples = SMOOTH_SAMPLES;
        this._box = box;
        if (box) {
            this._x0 = box.x0; this._z0 = box.z0; this._y0 = box.y0;
            this._nx = box.nx; this._nz = box.nz; this._ny = box.ny;
            this._ct = new Uint8Array(box.nx * box.nz * box.ny);   // column code + 1 once computed
            this._lean = new Float32Array(box.nx * box.nz * box.ny).fill(NaN);
            this._wide3 = new Uint8Array(box.nx * box.nz * box.ny * 2);   // _block3: 0 not known, 1 no, 2 yes
        } else {
            this._tiles = new Map();
            this._tcx = NaN; this._tcz = NaN; this._tlast = null;
        }
        this._voxels = new Map();          // box mode: described voxels, key → { E, lo, mayDip, … } (Map mode keeps them in the tiles)
        this._regions = new Map();         // box mode: regions worked out (_regionKept)
        // Scratch for a dual cell's walk.
        this._st = new Uint8Array(16);     // 0 not reached, 1 on the sheet
        this._h  = new Float64Array(16);
        this._e  = new Float64Array(3);
        this._hn = new Float64Array(9);    // the tops round a column (_limits)
        this._hl = new Float64Array(9);    // … and the lowest each may go
    }

    clear() {
        if (this._box) { this._ct.fill(0); this._lean.fill(NaN); this._wide3.fill(0); }
        else { this._tiles.clear(); this._tcx = NaN; this._tcz = NaN; this._tlast = null; }
        this._voxels.clear();
    }
    get size() { return this._box ? 0 : this._tiles.size; }

    /** Box mode: start afresh, keeping answers for levels y0 … y1 only. */
    rebase(y0, y1) {
        this._y0 = y0;
        this._ny = Math.min(this._box.ny, y1 - y0 + 1);
        const n = this._ny * this._nz * this._nx;
        this._ct.fill(0, 0, n);
        this._lean.fill(NaN, 0, n);
        this._wide3.fill(0, 0, n * 2);
        this._voxels.clear();
        this._regions.clear();
    }

    /**
     * Map mode: forget what was worked out for the columns of chunk (cx, cz),
     * and the voxels described there. (A voxel reads SMOOTH_SPREAD columns
     * round it; the collider drops the chunks round any change, so whatever
     * could have read the change goes with them.)
     */
    dropTile(cx, cz) {
        this._tiles.delete(cx * 4194304 + cz);
        this._tcx = NaN; this._tcz = NaN; this._tlast = null;
    }

    _tile(x, z) {
        const cx = x >> CHUNK_SHIFT, cz = z >> CHUNK_SHIFT;
        if (cx === this._tcx && cz === this._tcz) return this._tlast;
        const key = cx * 4194304 + cz;
        let t = this._tiles.get(key);
        if (!t) { t = new Map(); this._tiles.set(key, t); }
        this._tcx = cx; this._tcz = cz; this._tlast = t;
        return t;
    }

    /**
     * Where the top of column (x, z) is near height r: a CT_* code, or for a top
     * found d (−2 … 2) from r, (d + 2)·2 + 1 if it is a Solid block's.
     */
    colCode(x, z, r) {
        if (this._box !== null) {
            const i = x - this._x0, k = z - this._z0, j = r - 1 - this._y0;
            if (i < 0 || i >= this._nx || k < 0 || k >= this._nz || j < 0 || j >= this._ny) return this._computeCol(x, z, r);
            const c = (j * this._nz + k) * this._nx + i;
            const m = this._ct[c];
            if (m !== 0) return m - 1;
            const v = this._computeCol(x, z, r);
            this._ct[c] = v + 1;
            return v;
        }
        const t = this._tile(x, z), key = (x & 15) | ((z & 15) << 4) | ((r + 2048) << 8);
        let v = t.get(key);
        if (v === undefined) { v = this._computeCol(x, z, r); t.set(key, v); }
        return v;
    }

    _computeCol(x, z, r) {
        const kind = this.kind, get = this.get;
        for (let o = 0; o < 5; o++) {
            const d = CT_ORDER[o], L = r - 1 + d;
            const k = kind[get(x, L, z)];
            if (k === KIND_EMPTY || kind[get(x, L + 1, z)] !== KIND_EMPTY) continue;
            return (d + 2) * 2 + (k === KIND_CUBE ? 1 : 0);
        }
        const k0 = kind[get(x, r - 1, z)];
        if (k0 === KIND_EMPTY) return CT_PIT;
        return k0 === KIND_CUBE || kind[get(x, r, z)] === KIND_CUBE ? CT_RIGID_WALL : CT_WALL;
    }

    /**
     * How far the column (x, z), whose top is r, is raised before the surface
     * goes through it (0 … 1), to make slopes of terraces and to fill the foot
     * of a step. Only ground at least three columns wide counts as a step
     * (`_wide`): a block or two put down, a row of them, a hole dug, neither
     * make a slope nor stop one — they are rounded off as they are.
     *   • Along x and along z, on a terrace no wider than SMOOTH_LEAN between a
     *     step of one down and a step of one up: where the straight line from the edge
     *     of the step down (at this height) to the edge of the step up (one
     *     higher) passes over it. Both ways at once, the mean, let down a
     *     little on a steep slope (below).
     *   • Else across the diagonals, the same (a corner, where the edges of
     *     two terraces meet).
     *   • Else the foot of higher ground (`_footAt`): filled by its distance to
     *     the nearest of it, every way round, for SMOOTH_FOOT columns — unless
     *     the hollow it is in is narrow (a hole, a trench, a pit dug), which
     *     keeps its depth.
     * A plateau's edge (a step down, nothing higher near) keeps its height, and
     * so does all ground further than that from a step: a step's slope is
     * within the three columns below its top.
     */
    lean(x, z, r) {
        if (this._box !== null) {
            const i = x - this._x0, k = z - this._z0, j = r - 1 - this._y0;
            if (i < 0 || i >= this._nx || k < 0 || k >= this._nz || j < 0 || j >= this._ny) return this._computeLean(x, z, r);
            const c = (j * this._nz + k) * this._nx + i;
            const m = this._lean[c];
            if (m === m) return m;
            const v = this._computeLean(x, z, r);
            this._lean[c] = v;
            return this._lean[c];
        }
        const key = LEAN_KEY + ((x & 15) | ((z & 15) << 4) | ((r + 2048) << 8));
        let v = this._tile(x, z).get(key);
        if (v === undefined) { v = Math.fround(this._computeLean(x, z, r)); this._tile(x, z).set(key, v); }
        return v;
    }

    _computeLean(x, z, r) {
        let sum = 0, cnt = 0, slope = 0;
        for (let axis = 0; axis < 2; axis++) {
            const dx = axis === 0 ? 1 : 0, dz = 1 - dx;
            const a = this._step(x, z, r, -dx, -dz), b = this._step(x, z, r, dx, dz);
            if (a !== a || b !== b) continue;                  // a cliff: no slope through it
            if (a === 0 || b === 0 || (a > 0) === (b > 0)) continue;
            const down = a < 0 ? -a : -b, up = a > 0 ? a : b;
            // A terrace wider than SMOOTH_LEAN is level (but for its foot): the whole of it, not its middle only.
            if (down + up - 1 > SMOOTH_LEAN) continue;
            // The straight line from the nose of this terrace (the edge of
            // the step down, at its height) to the nose of the next (the
            // edge of the step up, one higher).
            sum += (down - 0.5) / (down + up - 1);
            slope += 1 / (down + up - 1);
            cnt++;
        }
        // On a slope both ways, the low corner of a column is under the
        // middle of its side by half its slope the other way, and its high
        // corner over it by as much — and a top rises at most SMOOTH_RISE.
        // So on such a slope the line is let down, the steeper the more: a
        // gentle one keeps the noses within a little of the slope, and one
        // as steep as a block a block both ways runs through the middles of
        // the columns.
        if (cnt === 2) return sum / 2 - slope * Math.min(1, slope) / 4;
        if (cnt === 1) return sum;
        let best = 0;
        for (let k = 0; k < 2; k++) {
            const dz = k === 0 ? 1 : -1;
            const a = this._step(x, z, r, -1, -dz), b = this._step(x, z, r, 1, dz);
            if (a !== a || b !== b || a === 0 || b === 0 || (a > 0) === (b > 0)) continue;
            const down = a < 0 ? -a : -b, up = a > 0 ? a : b;
            if (down + up - 1 > SMOOTH_LEAN) continue;
            const v = (down - 0.5) / (down + up - 1);
            if (v > best) best = v;
        }
        if (best > 0) return best;
        return this._footAt(x, z, r);
    }

    /**
     * The foot of higher ground: how much column (x, z), whose top is r, is
     * filled by the nearest wide ground one higher, by the distance from its
     * middle to that column (`SMOOTH_FOOT`: a straight ramp from 1 at the edge
     * of a step to nothing). Measured every way round, so the fill goes round
     * a corner, or a bay, as it goes along a straight edge. 0 in a narrow
     * hollow: higher ground straight across from the first too (on the far
     * side, within a column of the line through it), less than SMOOTH_HOLLOW
     * across. (Higher ground off to the side, as round an inside corner, is
     * not across.) And 0 on the brink of a drop of two or more straight
     * across, beside it: filled, the brink would only stand higher over the
     * drop (a block put down on the edge of a step of a slope).
     */
    _footAt(x, z, r) {
        const offs = FOOT_OFFSETS;
        for (let i = 0; i < offs.length; i += 3) {
            const ox = offs[i], oz = offs[i + 1], e = offs[i + 2];
            const c = this.colCode(x + ox, z + oz, r);
            if (c !== CT_UP1 && c !== CT_UP1 + 2) continue;
            if (!this._wide(x + ox, z + oz, r, true)) continue;
            const ol = Math.hypot(ox, oz), far = HOLLOW_OFFSETS;
            for (let k = 0; k < far.length; k += 3) {
                const px = far[k], pz = far[k + 1], e2 = far[k + 2];
                if (e2 > 1 && e + e2 >= SMOOTH_HOLLOW) break;
                if (px * ox + pz * oz >= 0 || Math.abs(px * oz - pz * ox) >= ol - 1e-9) continue;
                const c2 = this.colCode(x + px, z + pz, r);
                if (e2 < 1 && (c2 === CT_DOWN1 - 2 || c2 === CT_PIT)) return 0;
                if (e + e2 >= SMOOTH_HOLLOW) continue;
                if ((c2 === CT_UP1 || c2 === CT_UP1 + 2) && this._wide(x + px, z + pz, r, true)) return 0;
            }
            return 1 - e / SMOOTH_FOOT;
        }
        return 0;
    }

    /**
     * Along (dx, dz) from column (x, z) at r: +d for a step of one up d
     * columns on, −d for one down, 0 for level as far as it looks, NaN for a
     * cliff (ground more than SMOOTH_GAP away, or a pit). A step that is not
     * wide ground — a block or two put down, a hole dug — is looked past, and
     * so is what is built on the ground (a Solid block, a trunk, a wall): the
     * ground runs on under it.
     */
    _step(x, z, r, dx, dz) {
        for (let d = 1; d <= SMOOTH_LEAN; d++) {
            const cx = x + dx * d, cz = z + dz * d;
            const c = this.colCode(cx, cz, r);
            if (c === CT_LEVEL || c === CT_RIGID_WALL || (c < CT_PIT && (c & 1) === 1)) continue;
            if (c === CT_UP1 || c === CT_DOWN1) {
                if (this._wide(cx, cz, r, c === CT_UP1)) return c === CT_UP1 ? d : -d;
                continue;
            }
            if ((c === CT_UP1 + 2 || c === CT_DOWN1 - 2) && !this._wide(cx, cz, r, c > CT_LEVEL)) continue;
            return NaN;
        }
        return 0;
    }

    /**
     * Is column (x, z) part of ground higher than r (`up`) or lower, at least
     * three columns wide every way: in a 3 × 3 of columns all higher (or all
     * lower)? Reads two columns round it.
     */
    _wide(x, z, r, up) {
        for (let k = 0; k < 9; k++) if (this._block3(x + (k % 3) - 1, z + ((k / 3) | 0) - 1, r, up)) return true;
        return false;
    }

    /** Are the 3 × 3 columns round (x, z) all higher than r (`up`), or all lower? Memoised. */
    _block3(x, z, r, up) {
        let memo = null, idx = 0, key = 0, t = null;
        if (this._box !== null) {
            const i = x - this._x0, k = z - this._z0, j = r - 1 - this._y0;
            if (i >= 0 && i < this._nx && k >= 0 && k < this._nz && j >= 0 && j < this._ny) {
                memo = this._wide3; idx = ((j * this._nz + k) * this._nx + i) * 2 + (up ? 1 : 0);
                const m = memo[idx];
                if (m !== 0) return m === 2;
            }
        } else {
            key = WIDE_KEY + (up ? WIDE_UP : 0) + ((x & 15) | ((z & 15) << 4) | ((r + 2048) << 8));
            t = this._tile(x, z);
            const m = t.get(key);
            if (m !== undefined) return m;
        }
        let all = true;
        for (let k = 0; k < 9 && all; k++) {
            const c = this.colCode(x + (k % 3) - 1, z + ((k / 3) | 0) - 1, r);
            all = up ? c === CT_UP1 || c === CT_UP1 + 2 || c === CT_WALL
                     : c === CT_DOWN1 || c === CT_DOWN1 - 2 || c === CT_PIT;
        }
        if (memo !== null) memo[idx] = all ? 2 : 1;
        else if (t !== null) this._tile(x, z).set(key, all);
        return all;
    }

    /**
     * The 16 control heights of dual cell (i0, j0) — columns i0−1 … i0+2 by
     * j0−1 … j0+2, out[off + j·4 + i] — on the sheet through column (sx, sz),
     * whose top is r: each column on the sheet at its top and its lean.
     * True when every column is on it (then the answer is the same for any
     * of them whose top is r).
     */
    region(i0, j0, sx, sz, r, out, off) {
        const st = this._st, h = this._h, xa = i0 - 1, za = j0 - 1;
        // Most of the time every column is Mesh ground near r and no two side
        // by side are further apart than SMOOTH_GAP: all on the sheet.
        let all = true;
        for (let k = 0; k < 16 && all; k++) {
            const code = this.colCode(xa + (k & 3), za + (k >> 2), r);
            if (code >= CT_PIT || (code & 1) !== 0) all = false;
            else h[k] = r + (code >> 1) - 2;
        }
        if (all) {
            for (let k = 0; k < 16 && all; k++) {
                if ((k & 3) < 3 && Math.abs(h[k] - h[k + 1]) > SMOOTH_GAP) all = false;
                if (k < 12 && Math.abs(h[k] - h[k + 4]) > SMOOTH_GAP) all = false;
            }
            if (all) {
                for (let k = 0; k < 16; k++) out[off + k] = h[k] + this.lean(xa + (k & 3), za + (k >> 2), h[k]);
                return true;
            }
        }
        st.fill(0);
        const ks = (sz - za) * 4 + (sx - xa);
        st[ks] = 1; h[ks] = r;
        // The sheet: every column reached from it through neighbours whose tops
        // are within SMOOTH_GAP of each other (a fixed point, so the same set
        // whichever of its columns it is begun from).
        let changed = true;
        while (changed) {
            changed = false;
            for (let k = 0; k < 16; k++) {
                if (st[k] !== 0) continue;
                const i = k & 3, j = k >> 2;
                for (let n = 0; n < 4; n++) {
                    const ni = i + NB_DI[n], nj = j + NB_DJ[n];
                    if (ni < 0 || ni > 3 || nj < 0 || nj > 3) continue;
                    const kn = nj * 4 + ni;
                    if (st[kn] !== 1) continue;
                    const code = this.colCode(xa + i, za + j, h[kn]);
                    if (code < CT_PIT && (code & 1) === 0) {
                        st[k] = 1; h[k] = h[kn] + (code >> 1) - 2; changed = true;
                        break;
                    }
                }
            }
        }
        let sum = 0, cnt = 0;
        for (let k = 0; k < 16; k++) if (st[k] === 1) { sum += h[k]; cnt++; }
        const mean = Math.round(sum / cnt);
        for (let k = 0; k < 16; k++) {
            if (st[k] === 1) { out[off + k] = h[k] + this.lean(xa + (k & 3), za + (k >> 2), h[k]); continue; }
            const i = k & 3, j = k >> 2;
            let mx = -Infinity, mn = Infinity, s2 = 0, c2 = 0;
            for (let n = 0; n < 4; n++) {
                const ni = i + NB_DI[n], nj = j + NB_DJ[n];
                if (ni < 0 || ni > 3 || nj < 0 || nj > 3) continue;
                const kn = nj * 4 + ni;
                if (st[kn] !== 1) continue;
                const v = h[kn];
                if (v > mx) mx = v;
                if (v < mn) mn = v;
                s2 += v; c2++;
            }
            const ref = c2 > 0 ? Math.round(s2 / c2) : mean;
            if (c2 === 0) { mx = ref; mn = ref; }
            const code = this.colCode(xa + i, za + j, ref);
            let e;
            if (code < CT_PIT) {
                const t = ref + (code >> 1) - 2;
                if (code & 1) e = Math.min(t, mx);                         // a Solid block: the ground runs on under it
                else e = t < ref ? mx : Math.min(ref + SMOOTH_CLIFF, t);
            } else if (code === CT_RIGID_WALL) e = mx;                     // a trunk, a wall: likewise
            else if (code === CT_PIT) e = mx;                              // over the edge of a cliff: the top runs on to its edge
            else e = mn + SMOOTH_CLIFF;                                    // at the foot of one
            out[off + k] = e;
        }
        return false;
    }

    /**
     * region(), kept (box mode) for the voxels round a dual cell whose tops
     * are at the same height, which all ask for it — where every column is
     * on the sheet, and the answer is the same whichever of them asks.
     */
    _regionKept(i0, j0, sx, sz, r, out, off) {
        if (this._box === null) { this.region(i0, j0, sx, sz, r, out, off); return; }
        const key = (((i0 - this._x0) * 64 + (j0 - this._z0)) * 4096) + r + 2048;
        const kept = this._regions.get(key);
        if (kept !== undefined) { out.set(kept, off); return; }
        if (this.region(i0, j0, sx, sz, r, out, off)) this._regions.set(key, out.slice(off, off + 16));
    }

    /** Is every column within SMOOTH_SPREAD of (x, z) a Mesh top at r? Then the voxel's top is flat. */
    _flat(x, z, r) {
        for (let dz = -2; dz <= 2; dz++) {
            for (let dx = -2; dx <= 2; dx++) {
                if (this.colCode(x + dx, z + dz, r) !== CT_LEVEL || this.lean(x + dx, z + dz, r) !== 0) return false;
            }
        }
        return true;
    }

    /**
     * Describe the top of the Mesh voxel at (x, y, z), whose cell above is
     * empty, into the top surface record `s` (newTopSurface). False when it
     * is flat at the top of its voxel.
     */
    describe(x, y, z, s) {
        const store = this._box !== null ? this._voxels : this._tile(x, z);
        const key = this._box !== null ? ((x - this._x0) | ((z - this._z0) << 6)) + (y + 2048) * 4096
                                       : VOXEL_KEY + ((x & 15) | ((z & 15) << 4) | ((y + 2048) << 8));
        let d = store.get(key);
        if (d === undefined) {
            d = this._describe(x, y, z);
            // (_describe looks at other columns, which may have moved the tile cache on.)
            (this._box !== null ? this._voxels : this._tile(x, z)).set(key, d);
        }
        s.spline = true;
        s.thinBot = null;
        if (d === null) { setFull(s); return false; }
        s.full = false;
        s.E = d.E;                       // (shared: never written through a record)
        s.G = d.G;
        s.y = y; s.lo = d.lo; s.hi = 1 + SMOOTH_RISE; s.lim = d.lim;
        s.mayDip = d.mayDip;
        s.sets = this.samples;
        for (let e = 0; e < 4; e++) s.elev[e] = d.elev[e];
        s.us = d.us; s.vs = d.vs;
        for (let i = 0; i < 4; i++) s.c[i] = d.c[i];
        return true;
    }

    _describe(x, y, z) {
        const r = y + 1;
        if (this._flat(x, z, r)) return null;
        const E = new Float64Array(64);
        let flat = true;
        for (let q = 0; q < 4; q++) {
            this._regionKept(x - 1 + (q & 1), z - 1 + (q >> 1), x, z, r, E, q * 16);
        }
        for (let k = 0; k < 64; k++) if (E[k] !== r) { flat = false; break; }
        if (flat) return null;
        // It goes under the top of its voxel only where ground beside it is
        // lower — the shoulder of a lone block, a ridge, the top of a hill is
        // rounded off — which the curve sees to itself; and under its voxel
        // only where that goes on down: into Mesh ground with more ground
        // under that (whose sides are then drawn cut to it).
        const lo = this._canDip(x, z, r) ? -SMOOTH_DIP : 0;
        let low = Infinity;
        for (let k = 0; k < 64; k++) if (E[k] < low) low = E[k];
        const d = { E, G: null, lo, mayDip: lo < 0 && low < y, elev: new Uint8Array(4), us: null, vs: null, lim: this._limits(x, z, r) };
        const s = _probe, e3 = this._e;
        s.full = false; s.spline = true; s.thinBot = null;
        s.E = E; s.y = y; s.lo = lo; s.hi = 1 + SMOOTH_RISE; s.G = null; s.lim = d.lim;
        // The surface at the sixths of the voxel, where nearly everything that
        // is drawn of it, or met, is sampled: worked out once.
        const G = new Float64Array(147);
        for (let j = 0; j < 7; j++) for (let i = 0; i < 7; i++) {
            splineAt(s, SIXTHS[i], SIXTHS[j], e3);
            const k = (j * 7 + i) * 3;
            G[k] = e3[0]; G[k + 1] = e3[1]; G[k + 2] = e3[2];
        }
        d.G = G; s.G = G;
        // Level at the top of its voxel all over (the columns beside it level
        // with it, whatever is further off): a full cube.
        let level = true;
        for (let k = 0; k < 147; k += 3) if (Math.abs(G[k] - r) > 1e-9 || Math.abs(G[k + 1]) > 1e-9 || Math.abs(G[k + 2]) > 1e-9) { level = false; break; }
        if (level) return null;
        // How finely each edge, and each axis of the patch, is drawn.
        let lu = 0, lv = 0;
        for (let e = 0; e < 4; e++) {
            // (An edge by the surface as it would be without either voxel's
            // limits, so the two voxels beside it sample it at the same
            // places even where one of them is held up or down.)
            const along = EDGE_AXIS[e] === 0, fixed = e === 1 || e === 3 ? 1 : 0;
            const lvl = lineLevel(s, along, fixed, e3, true);
            d.elev[e] = lvl;
            if (along) { if (lvl > lu) lu = lvl; } else if (lvl > lv) lv = lvl;
        }
        lu = Math.max(lu, lineLevel(s, true, 0.5, e3));
        lv = Math.max(lv, lineLevel(s, false, 0.5, e3));
        d.us = this.samples[lu]; d.vs = this.samples[lv];
        // The middle of the voxel, where the surface passes through its
        // column's top: if the grid it would have is short of it, a sample
        // there too — halves along an axis drawn straight, sixths along one
        // drawn in thirds.
        if (lu < 2 || lv < 2) {
            const a = lu === 0 ? 0 : 2, b = lv === 0 ? 0 : 2;
            const g = (i, j) => G[(j * 7 + i) * 3];
            const mid = (g(a, b) + g(6 - a, b) + g(a, 6 - b) + g(6 - a, 6 - b)) / 4;
            if (Math.abs(G[(3 * 7 + 3) * 3] - mid) > SMOOTH_TOP_MISS) {
                d.us = lu === 0 ? HALVES : SIXTHS;
                d.vs = lv === 0 ? HALVES : SIXTHS;
            }
        }
        d.c = new Float64Array(4);
        for (let i = 0; i < 4; i++) { topAt(s, CORNER_U[i], CORNER_V[i], e3); d.c[i] = e3[0]; }
        return d;
    }

    /**
     * The limits of the top of column (x, z), whose top is r, on its sides and
     * at its corners, relative to the bottom of its top voxel: [lo, hi] for
     * the sides at v = 0, v = 1, u = 0, u = 1, then the corners 0 … 3.
     *
     * Every voxel holds its top within itself and the cell over it. Where two
     * columns of the one sheet meet, the line they share is held within both
     * — never under the bottom of the higher one's top voxel, nor over the
     * cell above the lower one's — and so are the corners, by all the columns
     * there. Each voxel there works the same limits out, so they draw the
     * same line and nothing has to close a gap between them. (Held each by
     * its own limits, a column a step below its neighbours on a filled slope
     * had its side held lower than theirs, and a sliver of its side showed.)
     */
    _limits(x, z, r) {
        const hn = this._hn, hl = this._hl;
        for (let k = 0; k < 9; k++) {
            const nx = x + (k % 3) - 1, nz = z + ((k / 3) | 0) - 1;
            let h = r;
            if (k !== 4) {
                const c = this.colCode(nx, nz, r);
                h = c < CT_PIT && (c & 1) === 0 ? r + (c >> 1) - 2 : NaN;
            }
            hn[k] = h;
            // The lowest that column's top may go: the bottom of its voxel,
            // or a block further where it may dip.
            if (h === h) hl[k] = h - 1 - (this._canDip(nx, nz, h) ? SMOOTH_DIP : 0);
        }
        const L = new Float64Array(16), y = r - 1, own = hl[4];
        for (let j = 0; j < 8; j++) {
            const list = LIMIT_COLS[j];
            let lo = own, hi = r + SMOOTH_RISE, min = r, max = r;
            for (let i = 0; i < list.length; i++) {
                const h = hn[list[i]];
                if (h !== h) continue;
                if (h < min) min = h;
                if (h > max) max = h;
                if (hl[list[i]] > lo) lo = hl[list[i]];
                if (h + SMOOTH_RISE < hi) hi = h + SMOOTH_RISE;
            }
            // Only where that leaves them room: a column two above another
            // shares a side with it only if it may dip (its lowest is then
            // the other's top). Otherwise the limits would meet in a point and
            // pin the corner of the higher one down to it, and a wall between
            // them is less harm. (Two apart and not sharing, the lower one's
            // ground, raised a little by a slope near it, stood under the
            // higher one's shoulder, and a strip of dirt showed between: a
            // block put down on a slope, a stack of two beside one.)
            if (max - min > 1 && hi - lo < 0.5) { lo = own; hi = r + SMOOTH_RISE; }
            L[j * 2] = lo - y; L[j * 2 + 1] = hi - y;
        }
        return L;
    }

    /** May the top of column (x, z), whose top is r, dip into the voxel under its top voxel? */
    _canDip(x, z, r) {
        const kind = this.kind, get = this.get;
        return kind[get(x, r - 2, z)] === KIND_MESH && kind[get(x, r - 3, z)] !== KIND_EMPTY;
    }

    /** Is the top of the open-topped Mesh voxel at (x, y, z) other than flat? */
    isBent(x, y, z) {
        return this.describe(x, y, z, _probe2);
    }
}

const LINE_P = [0, 1 / 6, 1 / 3, 0.5, 2 / 3, 5 / 6, 1];

/**
 * How finely the line u = fixed (along v) or v = fixed (along u) of a top
 * needs drawing: 0 straight, 1 thirds, 2 sixths.
 */
function lineLevel(s, alongU, fixed, e3, free = false) {
    const h = _lineH;
    const lo = s.lo, hi = s.hi, lim = s.lim;
    if (free) { s.lo = -Infinity; s.hi = Infinity; s.lim = null; }
    for (let k = 0; k < 7; k++) {
        const p = LINE_P[k];
        if (alongU) topAt(s, p, fixed, e3); else topAt(s, fixed, p, e3);
        h[k] = e3[0];
    }
    s.lo = lo; s.hi = hi; s.lim = lim;
    let chord = 0, thirds = 0;
    for (let k = 1; k < 6; k++) {
        const p = LINE_P[k];
        chord = Math.max(chord, Math.abs(h[k] - (h[0] + (h[6] - h[0]) * p)));
    }
    if (chord < SMOOTH_MIN_BEND) return 0;
    // The thirds polyline, at the points between its samples.
    thirds = Math.max(Math.abs(h[1] - (h[0] + h[2]) / 2), Math.abs(h[3] - (h[2] + h[4]) / 2), Math.abs(h[5] - (h[4] + h[6]) / 2));
    return thirds < SMOOTH_FINE_BEND ? 1 : 2;
}
const _lineH = new Float64Array(7);

/** A top that is flat at the top of its voxel. */
function setFull(s) {
    s.full = true;
    s.G = null;
    s.spline = true;
    s.c[0] = s.c[1] = s.c[2] = s.c[3] = 1;
    s.elev[0] = s.elev[1] = s.elev[2] = s.elev[3] = 0;
    s.us = SMOOTH_SAMPLES[0]; s.vs = SMOOTH_SAMPLES[0];
    s.lo = 0; s.hi = 1; s.mayDip = false; s.lim = null;
}

const _tb = new Float64Array(3);

/**
 * The top surface s at (u, v) of its voxel: out[0] = height above the bottom
 * of the voxel (0 … 1 + SMOOTH_RISE), out[1..2] = the slope it is shaded by,
 * along u and v. Points on a side shared with another voxel are worked out
 * from the same columns in the same order by both, and held within the same
 * limits (s.lim), so they agree exactly.
 */
function topAt(s, u, v, out) {
    if (s.full) { out[0] = 1; out[1] = 0; out[2] = 0; return; }
    let h, hu, hv;
    const G = s.G, iu = sixth(u), iv = iu < 0 ? -1 : sixth(v);
    if (G !== null && iv >= 0) {
        const k = (iv * 7 + iu) * 3;
        h = G[k]; hu = G[k + 1]; hv = G[k + 2];
    } else {
        splineAt(s, u, v, _sp);
        h = _sp[0]; hu = _sp[1]; hv = _sp[2];
    }
    let rel = h - s.y, lo = s.lo, hi = s.hi;
    const L = s.lim;
    if (L !== null) {
        const eu = u === 0 ? 0 : u === 1 ? 1 : -1, ev = v === 0 ? 0 : v === 1 ? 1 : -1;
        let k = -1;
        if (eu >= 0 && ev >= 0) k = 8 + (ev === 0 ? eu : 3 - eu) * 2;   // a corner
        else if (ev >= 0) k = ev * 2;                                    // the side along u
        else if (eu >= 0) k = 4 + eu * 2;                                // the side along v
        if (k >= 0) { lo = L[k]; hi = L[k + 1]; }
    }
    if (rel < lo) rel = lo;
    else if (rel > hi) rel = hi;
    // A thin sheet's top is never under its bottom.
    const b = s.thinBot;
    if (b !== null) {
        let bh;
        if (v === 0 || v === 1 || u === 0 || u === 1) {
            edgeSample(b, v === 0 ? 0 : v === 1 ? 1 : u === 0 ? 2 : 3, v === 0 || v === 1 ? u : v, _tb);
            bh = 1 - _tb[0];
        } else { patchAt(b, u, v, _tb); bh = 1 - _tb[0]; }
        if (rel < bh) { rel = bh; hu = 0; hv = 0; }
    }
    out[0] = rel; out[1] = hu; out[2] = hv;
}

/** The surface of top s at (u, v), unclamped and in the field's own levels: out = [h, ∂h/∂u, ∂h/∂v]. */
function splineAt(s, u, v, out) {
    const qu = u < 0.5 ? 0 : 1, qv = v < 0.5 ? 0 : 1;
    const t = u + 0.5 - qu, w = v + 0.5 - qv;
    const t2 = t * t, t3 = t2 * t, w2 = w * w, w3 = w2 * w;
    // Hermite weights and their derivatives, along u and along v.
    const a0 = 2 * t3 - 3 * t2 + 1, a1 = t3 - 2 * t2 + t, a2 = -2 * t3 + 3 * t2, a3 = t3 - t2;
    const d0 = 6 * t2 - 6 * t, d1 = 3 * t2 - 4 * t + 1, d2 = -d0, d3 = 3 * t2 - 2 * t;
    const b0 = 2 * w3 - 3 * w2 + 1, b1 = w3 - 2 * w2 + w, b2 = -2 * w3 + 3 * w2, b3 = w3 - w2;
    const e0 = 6 * w2 - 6 * w, e1 = 3 * w2 - 4 * w + 1, e2 = -e0, e3 = 3 * w2 - 2 * w;
    const E = s.E, o = (qu + 2 * qv) * 16, r = _rv, rd = _rd;
    for (let j = 0; j < 4; j++) {
        const k = o + j * 4, p0 = E[k], p1 = E[k + 1], p2 = E[k + 2], p3 = E[k + 3];
        const m1 = slopeAt(p0, p1, p2), m2 = slopeAt(p1, p2, p3);
        r[j]  = a0 * p1 + a1 * m1 + a2 * p2 + a3 * m2;
        rd[j] = d0 * p1 + d1 * m1 + d2 * p2 + d3 * m2;
    }
    const n1 = slopeAt(r[0], r[1], r[2]), w10 = _mw[0], w11 = _mw[1], w12 = _mw[2];
    const n2 = slopeAt(r[1], r[2], r[3]), w21 = _mw[0], w22 = _mw[1], w23 = _mw[2];
    out[0] = b0 * r[1] + b1 * n1 + b2 * r[2] + b3 * n2;
    const hu = b0 * rd[1] + b2 * rd[2] + b1 * (w10 * rd[0] + w11 * rd[1] + w12 * rd[2]) + b3 * (w21 * rd[1] + w22 * rd[2] + w23 * rd[3]);
    const hv = e0 * r[1] + e1 * n1 + e2 * r[2] + e3 * n2;
    // The slope it is shaded by: mostly that of a B-spline over the same
    // heights, which runs smoothly over the steps between columns where the
    // curve through their tops cannot (SMOOTH_SHADE). The shape is the
    // curve's: only the light on it is softened.
    smoothSlope(E, o, t, w, _ss);
    out[1] = hu + (_ss[0] - hu) * SMOOTH_SHADE;
    out[2] = hv + (_ss[1] - hv) * SMOOTH_SHADE;
}
const _ss = new Float64Array(2);

/** The slope of the uniform cubic B-spline over the 4 × 4 heights E[o …] at (t, w) of its middle cell: out = [∂/∂u, ∂/∂v]. */
function smoothSlope(E, o, t, w, out) {
    const t2 = t * t, m = 1 - t, w2 = w * w, n = 1 - w;
    const bu0 = m * m * m / 6, bu1 = (3 * t2 * t - 6 * t2 + 4) / 6, bu2 = (-3 * t2 * t + 3 * t2 + 3 * t + 1) / 6, bu3 = t2 * t / 6;
    const du0 = -m * m / 2, du1 = (3 * t2 - 4 * t) / 2, du2 = (-3 * t2 + 2 * t + 1) / 2, du3 = t2 / 2;
    const bv0 = n * n * n / 6, bv1 = (3 * w2 * w - 6 * w2 + 4) / 6, bv2 = (-3 * w2 * w + 3 * w2 + 3 * w + 1) / 6, bv3 = w2 * w / 6;
    const dv0 = -n * n / 2, dv1 = (3 * w2 - 4 * w) / 2, dv2 = (-3 * w2 + 2 * w + 1) / 2, dv3 = w2 / 2;
    let su = 0, sv = 0;
    for (let j = 0; j < 4; j++) {
        const k = o + j * 4, e0 = E[k], e1 = E[k + 1], e2 = E[k + 2], e3 = E[k + 3];
        const rh = bu0 * e0 + bu1 * e1 + bu2 * e2 + bu3 * e3, rdu = du0 * e0 + du1 * e1 + du2 * e2 + du3 * e3;
        const bv = j === 0 ? bv0 : j === 1 ? bv1 : j === 2 ? bv2 : bv3, dv = j === 0 ? dv0 : j === 1 ? dv1 : j === 2 ? dv2 : dv3;
        su += bv * rdu; sv += dv * rh;
    }
    out[0] = su; out[1] = sv;
}
const _rv = new Float64Array(4), _rd = new Float64Array(4);
const _sp = new Float64Array(3);
const SIXTHS = SMOOTH_SAMPLES[2];
/** Which of the sixths x is, or −1. */
function sixth(x) { const k = Math.round(x * 6); return k >= 0 && k <= 6 && SIXTHS[k] === x ? k : -1; }

// ── Surface records ──────────────────────────────────────────────────────────

/** A bottom surface (the edge rule). `c` is in the describing field's frame (see describeVoxel). */
export function newSurface() {
    return {
        spline: false,
        c:     new Float64Array(4),   // corner heights
        lo:    0,
        mx:    new Float64Array(4),   // corner slopes along x (raw)
        mz:    new Float64Array(4),   // corner slopes along z (raw)
        em:    new Float64Array(8),   // per edge: [start, end] slopes used for geometry
        es:    new Float64Array(8),   // per edge: the same before straightening, for shading
        hump:  new Uint8Array(4),     // per edge: carries a crest
        thin:  new Uint8Array(4),
        elev:  new Uint8Array(4),     // per edge: SMOOTH_SAMPLES level it is drawn with
        crest: false,
        sets: SMOOTH_SAMPLES,
        us: SMOOTH_SAMPLES[0],
        vs: SMOOTH_SAMPLES[0],
    };
}

/** A top surface (the smooth sheet). */
export function newTopSurface() {
    return {
        spline: true,
        full:   true,                 // flat at the top of the voxel
        E:      null,                 // control heights of its four dual cells, [q·16 + j·4 + i] (a TopField's, shared)
        ownE:   new Float64Array(64), // … or its own, when it is made here
        G:      null,                 // the spline at the sixths, [(j·7 + i)·3]: h, ∂h/∂u, ∂h/∂v (TopField)
        y:      0,                    // its level, in the describing field's frame
        lo:     0, hi: 1,             // how far under and over its voxel it may go
        mayDip: false,                // its surface may go under its voxel (into the one below)
        thinBot: null,                // a thin sheet's bottom, which the top never goes under
        lim:    null,                 // the limits on its sides and corners, shared with the voxels there (TopField._limits)
        c:      new Float64Array(4),  // corner heights
        elev:   new Uint8Array(4),
        sets:   SMOOTH_SAMPLES,
        us:     SMOOTH_SAMPLES[0],
        vs:     SMOOTH_SAMPLES[0],
    };
}

/** { top, bot } — `bot` is described upside down; see describeVoxel. */
export function newShape() {
    return { top: newTopSurface(), bot: newSurface() };
}

// Scratch top records for describing without keeping.
const _probe = newTopSurface(), _probe2 = newTopSurface();

function clamp01x3(r) { return r < 0 ? 0 : r > 3 ? 3 : r; }

/** Largest gap between a cubic edge curve and its chord, given its end slopes' difference from the chord's. */
function edgeBend(alpha, beta) {
    let worst = 0;
    for (let k = 1; k < 12; k++) {
        const s = k / 12, q = s * (1 - s);
        const g = Math.abs(q * (alpha * (1 - s) - beta * s));
        if (g > worst) worst = g;
    }
    return worst;
}

/** An edge-rule surface flat at the top of its voxel (a bottom with ground under it). */
function flatSurface(s) {
    s.c[0] = s.c[1] = s.c[2] = s.c[3] = 1;
    s.mx.fill(0); s.mz.fill(0); s.em.fill(0); s.es.fill(0);
    s.hump.fill(0); s.thin.fill(0); s.elev.fill(0);
    s.crest = false; s.lo = 0;
    s.us = SMOOTH_SAMPLES[0]; s.vs = SMOOTH_SAMPLES[0];
}

/** Per-edge slope limiting, straightening and sampling of an edge-rule surface. */
function finishSurface(s, minBend) {
    const c = s.c;
    for (let e = 0; e < 4; e++) {
        const a = EDGE_A[e], b = EDGE_B[e];
        const alongZ = EDGE_AXIS[e] === 1;
        const d = c[b] - c[a];
        let ma = 0, mb = 0;
        if (d !== 0) {
            ma = d * clamp01x3((alongZ ? s.mz[a] : s.mx[a]) / d);
            mb = d * clamp01x3((alongZ ? s.mz[b] : s.mx[b]) / d);
        }
        s.es[2 * e]     = ma;
        s.es[2 * e + 1] = mb;
        if (!s.hump[e] && (ma !== d || mb !== d) && (s.thin[e] === 1 || edgeBend(ma - d, mb - d) < minBend)) {
            ma = d;
            mb = d;
        }
        s.em[2 * e]     = ma;
        s.em[2 * e + 1] = mb;
        s.elev[e] = s.hump[e] ? 2 : ma !== d || mb !== d ? 1 : 0;
    }
    s.us = s.sets[s.crest ? 2 : Math.max(s.elev[0], s.elev[1])];
    s.vs = s.sets[s.crest ? 2 : Math.max(s.elev[2], s.elev[3])];
}

/**
 * Describe the Mesh voxel at (x, y, z).
 *
 * `top` (a TopField) gives the top surface, `flipped` (a SmoothField seeing
 * the world upside down) the bottom: `out.bot.c` holds 1 − (real bottom
 * height).
 *
 * @returns {boolean} true if the voxel is deformed; false if it is a full cube,
 *   in which case it is meshed and collided exactly like a Solid block.
 */
export function describeVoxel(top, flipped, x, y, z, out) {
    const kind = top.kind, get = top.get;
    const up = kind[get(x, y + 1, z)], down = kind[get(x, y - 1, z)];
    // Buried voxels are always full cubes: the fast path that skips nearly
    // every voxel in a chunk.
    if (up !== KIND_EMPTY && down !== KIND_EMPTY) return false;
    const t = out.top, b = out.bot;
    let bent = false;
    if (up === KIND_EMPTY) bent = top.describe(x, y, z, t);
    else setFull(t);
    t.thinBot = null;
    const bot = flipped.cornersInto(x, -1 - y, z, b);
    if (!bent && !bot) return false;
    if (bot) flipped.finishTop(x, -1 - y, z, b);
    else flatSurface(b);
    if (up === KIND_EMPTY && down === KIND_EMPTY) {
        // A thin sheet shows both surfaces, and the top must never be under
        // the bottom. Both are sampled at the same places, edges included,
        // and the top is held at or over the bottom there; drawn as triangles
        // split alike (surfaceGrid's `like`), they cannot cross in between.
        if (t.full) {
            t.full = false; t.y = y; t.lo = 1; t.hi = 1; t.mayDip = false; t.lim = null;
            t.E = t.ownE; t.E.fill(y + 1); t.G = null;
        }
        for (let e = 0; e < 4; e++) { const l = Math.max(t.elev[e], b.elev[e]); t.elev[e] = l; b.elev[e] = l; }
        t.us = b.us = finerOf(finerOf(t.us, b.us), SMOOTH_SAMPLES[Math.max(t.elev[0], t.elev[1])]);
        t.vs = b.vs = finerOf(finerOf(t.vs, b.vs), SMOOTH_SAMPLES[Math.max(t.elev[2], t.elev[3])]);
        t.thinBot = b;
        if (t.lo < 0) t.lo = 0;
        for (let i = 0; i < 4; i++) { topAt(t, CORNER_U[i], CORNER_V[i], _tb); t.c[i] = _tb[0]; }
    }
    return true;
}

/**
 * Is the Mesh voxel at (x, y, z) deformed? What describeVoxel returns, for the
 * mesher's first pass over a chunk.
 */
export function isDeformed(top, flipped, x, y, z) {
    const kind = top.kind, get = top.get;
    const up = kind[get(x, y + 1, z)], down = kind[get(x, y - 1, z)];
    if (up !== KIND_EMPTY && down !== KIND_EMPTY) return false;
    if (up === KIND_EMPTY && top.isBent(x, y, z)) return true;
    for (let i = 0; i < 4; i++) {
        if (flipped.top(x + CORNER_U[i], -1 - y, z + CORNER_V[i]) !== 1) return true;
    }
    return false;
}

// ── Evaluation ───────────────────────────────────────────────────────────────

// The crest profile of the edge rule: 1 with zero slope on the crest, 0 with
// zero slope half a block from it.
function bump(d) { const t = 2 * d, q = 1 - t * t * t; return t >= 1 ? 0 : q * q; }
function bumpSlope(d) { const t = 2 * d; return t >= 1 ? 0 : -12 * t * t * (1 - t * t * t); }   // per unit of d

/**
 * Edge e of surface s at parameter p ∈ [0, 1]: out[0] = height, out[1] = slope
 * along it. Both voxels sharing an edge call this with identical arguments, so
 * shared samples are bit-identical. `shading` evaluates an edge-rule curve as
 * it was before straightening; `plain` leaves out its crest hump.
 */
export function edgeAt(s, e, p, out, shading = false, plain = false) {
    if (s.spline) {
        const u = e === 2 ? 0 : e === 3 ? 1 : p, v = e === 0 ? 0 : e === 1 ? 1 : p;
        topAt(s, u, v, _ta);
        out[0] = _ta[0]; out[1] = EDGE_AXIS[e] === 0 ? _ta[1] : _ta[2];
        return;
    }
    const a = s.c[EDGE_A[e]], b = s.c[EDGE_B[e]];
    const sl = shading ? s.es : s.em;
    const ma = sl[2 * e], mb = sl[2 * e + 1];
    const p2 = p * p, p3 = p2 * p;
    let v = (2 * p3 - 3 * p2 + 1) * a + (p3 - 2 * p2 + p) * ma + (-2 * p3 + 3 * p2) * b + (p3 - p2) * mb;
    let d = (6 * p2 - 6 * p) * a + (3 * p2 - 4 * p + 1) * ma + (-6 * p2 + 6 * p) * b + (3 * p2 - 2 * p) * mb;
    if (s.hump[e] && !plain && v < SMOOTH_CREST) {
        const off = p < 0.5 ? 0.5 - p : p - 0.5;
        const B = bump(off), up = Math.min(SMOOTH_CREST - v, CREST_RISE);
        d = d * (1 - B) + up * bumpSlope(off) * (p < 0.5 ? -1 : 1);
        v = v + up * B;
    }
    const lo = a < b ? (a < 0 ? a : 0) : (b < 0 ? b : 0);
    out[0] = v < lo ? lo : v > 1 ? 1 : v;
    out[1] = d;
}
const _ta = new Float64Array(3);

const _es = new Float64Array(2);

/**
 * Height of edge e *as drawn* at parameter p: the polyline through the edge's
 * own samples (SMOOTH_SAMPLES[s.elev[e]]). At one of those samples this is the
 * surface itself; between them it is the straight line joining them. Every
 * patch, strip and wall on the edge samples it through here, so however
 * finely each one samples it, they all draw the same line.
 */
export function edgeSample(s, e, p, out) {
    const S = s.sets[s.elev[e]];
    let k = 0;
    while (k < S.length - 1 && S[k + 1] <= p) k++;
    if (S[k] === p) { edgeAt(s, e, p, out); return; }
    edgeAt(s, e, S[k], _es);     const a = _es[0];
    edgeAt(s, e, S[k + 1], _es); const b = _es[0];
    const w = S[k + 1] - S[k];
    out[0] = a + (b - a) * (p - S[k]) / w;
    out[1] = (b - a) / w;
}

/** Crest profile of an edge-rule crest voxel at (u, v): out[0] = height, out[1..2] = its gradient. */
function crestAt(link, u, v, out) {
    const du = u - 0.5, dv = v - 0.5;
    const q = du * du * du * du + dv * dv * dv * dv;
    let d = Math.sqrt(Math.sqrt(q)), gu = 0, gv = 0;
    if (d > 1e-9) { const k = 1 / (d * d * d); gu = du * du * du * k; gv = dv * dv * dv * k; }
    const au = Math.abs(du), av = Math.abs(dv);
    if (link[2] && u <= 0.5 && av < d) { d = av; gu = 0; gv = dv < 0 ? -1 : 1; }
    if (link[3] && u >= 0.5 && av < d) { d = av; gu = 0; gv = dv < 0 ? -1 : 1; }
    if (link[0] && v <= 0.5 && au < d) { d = au; gu = du < 0 ? -1 : 1; gv = 0; }
    if (link[1] && v >= 0.5 && au < d) { d = au; gu = du < 0 ? -1 : 1; gv = 0; }
    if (d >= 0.5) { out[0] = 0; out[1] = 0; out[2] = 0; return; }
    const sl = bumpSlope(d);
    out[0] = bump(d);
    out[1] = sl * gu;
    out[2] = sl * gv;
}

const _ea = new Float64Array(2);
const _cr = new Float64Array(3);

/**
 * Surface s at (u, v): out[0] = height, out[1] = ∂h/∂u, out[2] = ∂h/∂v. A top
 * is the smooth sheet; a bottom a smoothstep-blended Coons patch of its edges.
 */
export function patchAt(s, u, v, out, shading = false) {
    if (s.spline) { topAt(s, u, v, out); return; }
    const crest = s.crest;
    edgeAt(s, 0, u, _ea, shading, crest); const c0 = _ea[0], c0u = _ea[1];
    edgeAt(s, 1, u, _ea, shading, crest); const c1 = _ea[0], c1u = _ea[1];
    edgeAt(s, 2, v, _ea, shading, crest); const d0 = _ea[0], d0v = _ea[1];
    edgeAt(s, 3, v, _ea, shading, crest); const d1 = _ea[0], d1v = _ea[1];

    const c = s.c;
    const Su = u * u * (3 - 2 * u), Sv = v * v * (3 - 2 * v);
    const dSu = 6 * u * (1 - u),    dSv = 6 * v * (1 - v);
    let h = (1 - Sv) * c0 + Sv * c1 + (1 - Su) * d0 + Su * d1
          - ((1 - Su) * (1 - Sv) * c[0] + Su * (1 - Sv) * c[1] + Su * Sv * c[2] + (1 - Su) * Sv * c[3]);
    let hu = (1 - Sv) * c0u + Sv * c1u + dSu * (d1 - d0)
           - dSu * ((1 - Sv) * (c[1] - c[0]) + Sv * (c[2] - c[3]));
    let hv = dSv * (c1 - c0) + (1 - Su) * d0v + Su * d1v
           - dSv * ((1 - Su) * (c[3] - c[0]) + Su * (c[2] - c[1]));

    if (crest && h < SMOOTH_CREST) {
        crestAt(s.hump, u, v, _cr);
        const C = _cr[0], up = Math.min(SMOOTH_CREST - h, CREST_RISE);
        hu = hu * (1 - C) + up * _cr[1];
        hv = hv * (1 - C) + up * _cr[2];
        h  = h + up * C;
    }
    out[0] = h < s.lo ? s.lo : h > 1 ? 1 : h;
    out[1] = hu;
    out[2] = hv;
}

const _pa = new Float64Array(3);

/**
 * Sample a surface onto its grid (s.us × s.vs), in real in-voxel heights (a
 * flipped/bottom surface is converted back: height = 1 − h).
 *
 * Boundary samples come from edgeSample, so both voxels sharing a side draw it
 * identically; interior samples come from the patch. Returns
 * { us, vs, h, diag, n }: `diag[cell]` is 0 when the cell is split along
 * (0,0)–(1,1) and 1 along (1,0)–(0,1) — the diagonal joining the closer
 * heights. `n` (optional) holds unit outward normals per vertex. `like`: a
 * grid over the same samples whose split to use (the other surface of a thin
 * sheet).
 */
export function surfaceGrid(s, flip, withNormals = false, like = null) {
    const us = s.us, vs = s.vs, nu = us.length - 1, nv = vs.length - 1, w = nu + 1;
    const h = new Float64Array(w * (nv + 1));
    const n = withNormals ? new Float32Array(w * (nv + 1) * 3) : null;
    for (let j = 0; j <= nv; j++) {
        const v = vs[j];
        for (let i = 0; i <= nu; i++) {
            const u = us[i], k = j * w + i;
            let val;
            if      (j === 0)  { edgeSample(s, 0, u, _ea); val = _ea[0]; }
            else if (j === nv) { edgeSample(s, 1, u, _ea); val = _ea[0]; }
            else if (i === 0)  { edgeSample(s, 2, v, _ea); val = _ea[0]; }
            else if (i === nu) { edgeSample(s, 3, v, _ea); val = _ea[0]; }
            else               { patchAt(s, u, v, _pa);    val = _pa[0]; }
            h[k] = flip ? 1 - val : val;
            if (n) {
                patchAt(s, u, v, _pa, true);
                // Outward normal of y = h(x, z): (−hx, 1, −hz) on top. Upside down
                // the bottom is 1 − h', whose outward normal is (−h'x, −1, −h'z).
                const nx = -_pa[1], ny = flip ? -1 : 1, nz = -_pa[2];
                const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
                n[k * 3] = nx / len; n[k * 3 + 1] = ny / len; n[k * 3 + 2] = nz / len;
            }
        }
    }
    if (like !== null && like.us === us && like.vs === vs) return { us, vs, h, diag: like.diag, n };
    const diag = new Uint8Array(nu * nv);
    for (let j = 0; j < nv; j++) {
        for (let i = 0; i < nu; i++) {
            const k = j * w + i;
            // (A tie, to within rounding, splits the same way whoever asks.)
            diag[j * nu + i] = Math.abs(h[k] - h[k + w + 1]) <= Math.abs(h[k + 1] - h[k + w]) + 1e-9 ? 0 : 1;
        }
    }
    return { us, vs, h, diag, n };
}

/** Index of the grid cell along one axis that contains x. */
function cellOf(samples, x) {
    let i = 0;
    const last = samples.length - 2;
    while (i < last && samples[i + 1] <= x) i++;
    return i;
}

/** Height of a grid at (u, v), using exactly the triangles that are rendered. */
export function gridHeightAt(g, u, v) {
    const us = g.us, vs = g.vs, nu = us.length - 1, w = nu + 1;
    const i = cellOf(us, u), j = cellOf(vs, v);
    const fu = (u - us[i]) / (us[i + 1] - us[i]);
    const fv = (v - vs[j]) / (vs[j + 1] - vs[j]);
    const k = j * w + i, h = g.h;
    const h00 = h[k], h10 = h[k + 1], h01 = h[k + w], h11 = h[k + w + 1];
    if (g.diag[j * nu + i] === 0) {
        return fu >= fv ? h00 + (h10 - h00) * fu + (h11 - h10) * fv
                        : h00 + (h11 - h01) * fu + (h01 - h00) * fv;
    }
    return fu + fv <= 1 ? h00 + (h10 - h00) * fu + (h01 - h00) * fv
                        : h11 + (h11 - h01) * (fu - 1) + (h11 - h10) * (fv - 1);
}

// Allocation-free triangle/rectangle clipping for collision queries.
const _clipA = new Float64Array(3 * 8), _clipB = new Float64Array(3 * 8);

function clipPlane(src, n, dst, axis, bound, sign) {
    let m = 0;
    for (let i = 0; i < n; i++) {
        const c = i * 3, p = ((i + n - 1) % n) * 3;
        const dc = sign * (src[c + axis] - bound);
        const dp = sign * (src[p + axis] - bound);
        if ((dc >= 0) !== (dp >= 0)) {
            const t = dp / (dp - dc);
            dst[m * 3]     = src[p]     + (src[c]     - src[p])     * t;
            dst[m * 3 + 1] = src[p + 1] + (src[c + 1] - src[p + 1]) * t;
            dst[m * 3 + 2] = src[p + 2] + (src[c + 2] - src[p + 2]) * t;
            m++;
        }
        if (dc >= 0) {
            dst[m * 3] = src[c]; dst[m * 3 + 1] = src[c + 1]; dst[m * 3 + 2] = src[c + 2];
            m++;
        }
    }
    return m;
}

function triExtent(ax, ah, az, bx, bh, bz, cx, ch, cz, u0, v0, u1, v1, wantMax, best) {
    if (Math.max(ax, bx, cx) < u0 || Math.min(ax, bx, cx) > u1 ||
        Math.max(az, bz, cz) < v0 || Math.min(az, bz, cz) > v1) return best;
    const A = _clipA;
    A[0] = ax; A[1] = ah; A[2] = az; A[3] = bx; A[4] = bh; A[5] = bz; A[6] = cx; A[7] = ch; A[8] = cz;
    let n = 3;
    n = clipPlane(_clipA, n, _clipB, 0, u0,  1); if (!n) return best;
    n = clipPlane(_clipB, n, _clipA, 0, u1, -1); if (!n) return best;
    n = clipPlane(_clipA, n, _clipB, 2, v0,  1); if (!n) return best;
    n = clipPlane(_clipB, n, _clipA, 2, v1, -1);
    for (let i = 0; i < n; i++) {
        const y = _clipA[i * 3 + 1];
        if (wantMax ? y > best : y < best) best = y;
    }
    return best;
}

/**
 * Highest (wantMax) or lowest height of a grid over the rectangle
 * [u0,u1]×[v0,v1] of the voxel. Exact: each triangle is planar, so its extreme
 * over the rectangle lies on a vertex of the clipped polygon.
 * Returns ±Infinity if the rectangle misses the footprint.
 */
export function gridExtent(g, u0, v0, u1, v1, wantMax) {
    const us = g.us, vs = g.vs, nu = us.length - 1, w = nu + 1, h = g.h;
    let best = wantMax ? -Infinity : Infinity;
    const i0 = cellOf(us, u0), i1 = cellOf(us, u1);
    const j0 = cellOf(vs, v0), j1 = cellOf(vs, v1);
    for (let j = j0; j <= j1; j++) {
        const va = vs[j], vb = vs[j + 1];
        for (let i = i0; i <= i1; i++) {
            const ua = us[i], ub = us[i + 1];
            const k = j * w + i;
            const h00 = h[k], h10 = h[k + 1], h01 = h[k + w], h11 = h[k + w + 1];
            if (g.diag[j * nu + i] === 0) {
                best = triExtent(ua, h00, va, ub, h10, va, ub, h11, vb, u0, v0, u1, v1, wantMax, best);
                best = triExtent(ua, h00, va, ub, h11, vb, ua, h01, vb, u0, v0, u1, v1, wantMax, best);
            } else {
                best = triExtent(ua, h00, va, ub, h10, va, ua, h01, vb, u0, v0, u1, v1, wantMax, best);
                best = triExtent(ub, h10, va, ub, h11, vb, ua, h01, vb, u0, v0, u1, v1, wantMax, best);
            }
        }
    }
    return best;
}

// ── Main-thread collider ─────────────────────────────────────────────────────

const EPS = 1e-5;

// The two surfaces of a voxel that is whole on that side.
const FULL_TOP = Object.freeze({ us: SMOOTH_SAMPLES[0], vs: SMOOTH_SAMPLES[0], h: new Float64Array([1, 1, 1, 1]), diag: new Uint8Array(1), n: null });
const FULL_BOT = Object.freeze({ us: SMOOTH_SAMPLES[0], vs: SMOOTH_SAMPLES[0], h: new Float64Array(4), diag: new Uint8Array(1), n: null });

// Most chunks the collider keeps shapes for at once before starting over.
const MAX_TILES = 96;

/**
 * Collision against smooth terrain, for the player and mobs.
 *
 * Reads the live WorldState. Shapes and what they are worked out from are
 * cached chunk by chunk, and a change to the world (a block edit, a chunk
 * loading or unloading — WorldState.changeLog) drops the cache for that chunk
 * and the eight round it: nothing reads further than SMOOTH_REACH.
 */
export class SmoothTerrain {
    constructor(worldState, blockRegistry) {
        this.world = worldState;
        this.kind  = buildKindTable(blockRegistry);
        // The shapes are worked out in the levels of a chunk (world y − WORLD_MIN_Y),
        // as the mesher has them, so the two do the same sums and agree to the bit.
        const get  = (x, y, z) => this._block(x, y + WORLD_MIN_Y, z);
        this._field   = new TopField(this.kind, get);
        this._flipped = new SmoothField(this.kind, get, true);
        this._tiles   = new Map();   // chunk → Map(voxel → shape | null)
        this._tcx = NaN; this._tcz = NaN; this._tlast = null;
        this._ver     = -1;
        this._seq     = -1;
        this._scratch = newShape();
    }

    _clear() {
        this._tiles.clear();
        this._field.clear();
        this._flipped.clear();
        this._tcx = NaN; this._tcz = NaN; this._tlast = null;
    }

    /** Catch up with the world: drop what its changes since last time could have touched. */
    _sync() {
        const w = this.world;
        const ver = w.editVersion ?? 0;
        if (ver === this._ver) return;
        this._ver = ver;
        const log = w.changeLog, seq = w.changeSeq;
        if (!log || this._seq < 0 || seq - this._seq > (log.length >> 1) || this._tiles.size > MAX_TILES) {
            this._clear();
        } else {
            const cap = log.length >> 1;
            for (let i = this._seq; i < seq; i++) {
                const k = (i % cap) * 2, cx = log[k], cz = log[k + 1];
                for (let dx = -1; dx <= 1; dx++) {
                    for (let dz = -1; dz <= 1; dz++) {
                        this._tiles.delete((cx + dx) * 4194304 + cz + dz);
                        this._field.dropTile(cx + dx, cz + dz);
                        this._flipped.dropTile(cx + dx, cz + dz);
                    }
                }
            }
            this._tcx = NaN; this._tcz = NaN; this._tlast = null;
        }
        this._seq = seq ?? -1;
    }

    isMesh(id) { return this.kind[id] === KIND_MESH; }

    // Matches what the worker sees: out-of-world and not-yet-generated read as
    // SENTINEL (a filled cube), so collision agrees with the rendered mesh.
    _block(x, y, z) {
        const ly = y - WORLD_MIN_Y;
        if (ly < 0 || ly >= CHUNK_SIZE_Y) return SENTINEL;
        const chunk = this.world.getChunk(x >> CHUNK_SHIFT, z >> CHUNK_SHIFT);
        if (!chunk?.generated) return SENTINEL;
        return chunk.getVoxel(x & CHUNK_MASK, ly, z & CHUNK_MASK);
    }

    /**
     * Sampled shape of the Mesh voxel at world (x, y, z), or null when it is a
     * full cube: { top, bot, low, high } — grids of in-voxel heights
     * (surfaceGrid), and the lowest and highest the top goes (under 0: into
     * the voxel below; over 1: into the empty cell above).
     *
     * A top that dips is in the voxel underneath, so that one's shape is cut
     * to it: its top is the same grid, one block up in its own terms.
     */
    shapeAt(x, y, z) {
        this._sync();
        const cx = x >> CHUNK_SHIFT, cz = z >> CHUNK_SHIFT;
        let tile = this._tlast;
        if (cx !== this._tcx || cz !== this._tcz) {
            const tk = cx * 4194304 + cz;
            tile = this._tiles.get(tk);
            if (!tile) { tile = new Map(); this._tiles.set(tk, tile); }
            this._tcx = cx; this._tcz = cz; this._tlast = tile;
        }
        const key = (x & CHUNK_MASK) | ((z & CHUNK_MASK) << 4) | ((y - WORLD_MIN_Y) << 8);
        let entry = tile.get(key);
        if (entry === undefined) {
            entry = this._build(x, y, z);
            tile.set(key, entry);
        }
        return entry;
    }

    _build(x, y, z) {
        const kind = this.kind, s = this._scratch;
        const up = kind[this._block(x, y + 1, z)];
        let top = FULL_TOP, bot = FULL_BOT;
        if (describeVoxel(this._field, this._flipped, x, y - WORLD_MIN_Y, z, s)) {
            if (up === KIND_EMPTY) top = surfaceGrid(s.top, false);
            bot = surfaceGrid(s.bot, true, false, top === FULL_TOP ? null : top);
        }
        if (up === KIND_MESH && kind[this._block(x, y + 2, z)] === KIND_EMPTY) {
            // Under the ground's top voxel: cut to its surface if that comes down this far.
            const above = this.shapeAt(x, y + 1, z);
            if (above !== null && above.low < 0) {
                const h = new Float64Array(above.top.h.length);
                for (let i = 0; i < h.length; i++) h[i] = above.top.h[i] + 1;
                top = { us: above.top.us, vs: above.top.vs, h, diag: above.top.diag, n: null };
            }
        }
        if (top === FULL_TOP && bot === FULL_BOT) return null;
        let low = Infinity, high = -Infinity;
        for (let i = 0; i < top.h.length; i++) { const v = top.h[i]; if (v < low) low = v; if (v > high) high = v; }
        return { top, bot, low, high };
    }

    /**
     * Does the AABB [x0,x1]×[y0,y1]×[z0,z1] (world space) intersect the Mesh
     * voxel at (bx, by, bz)? Uses the highest point of the top surface and the
     * lowest point of the bottom surface under the box's footprint, which is
     * exact for terrain (a single surface over solid ground). A top that
     * rises over its voxel reaches into the cell above: the box is met there too.
     */
    cellBlocks(bx, by, bz, x0, y0, z0, x1, y1, z1) {
        const shape = this.shapeAt(bx, by, bz);
        if (!shape) return true;
        const u0 = Math.max(0, x0 - bx), u1 = Math.min(1, x1 - bx);
        const v0 = Math.max(0, z0 - bz), v1 = Math.min(1, z1 - bz);
        if (u0 > u1 || v0 > v1) return false;
        const top = gridExtent(shape.top, u0, v0, u1, v1, true);
        if (!(top > y0 - by + EPS)) return false;
        const bot = gridExtent(shape.bot, u0, v0, u1, v1, false);
        return bot < y1 - by - EPS;
    }

    /**
     * For a Mesh voxel under the box (by below its floor): does its top rise
     * into the box? (Collision tests every cell the box is in, and this one
     * cell under it.)
     */
    risesInto(bx, by, bz, x0, y0, z0, x1, y1, z1) {
        const shape = this.shapeAt(bx, by, bz);
        if (!shape || !(shape.high > 1)) return false;
        const u0 = Math.max(0, x0 - bx), u1 = Math.min(1, x1 - bx);
        const v0 = Math.max(0, z0 - bz), v1 = Math.min(1, z1 - bz);
        if (u0 > u1 || v0 > v1) return false;
        return gridExtent(shape.top, u0, v0, u1, v1, true) > y0 - by + EPS;
    }

    /**
     * Height (in its voxel's terms) of the surface at the middle of the Mesh
     * voxel (bx, by, bz): 1 for a full cube. What the mesher's topHeight gives
     * — a plant on the ground is drawn standing at this height, and is met there.
     */
    topAt(bx, by, bz) {
        const shape = this.shapeAt(bx, by, bz);
        return shape ? gridHeightAt(shape.top, 0.5, 0.5) : 1;
    }

    /** Is the world-space point inside the solid part of the Mesh voxel it is in? */
    pointInMesh(x, y, z) {
        const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
        const shape = this.shapeAt(bx, by, bz);
        if (!shape) return true;
        const u = x - bx, v = z - bz, h = y - by;
        return h < gridHeightAt(shape.top, u, v) && h > gridHeightAt(shape.bot, u, v);
    }

    /**
     * Is the world-space point, in an empty cell, inside ground that rises
     * into it from the Mesh voxel below?
     */
    pointInRise(x, y, z) {
        const bx = Math.floor(x), by = Math.floor(y) - 1, bz = Math.floor(z);
        if (this.kind[this._block(bx, by, bz)] !== KIND_MESH) return false;
        const shape = this.shapeAt(bx, by, bz);
        if (!shape || !(shape.high > 1)) return false;
        return y - by < gridHeightAt(shape.top, x - bx, z - bz);
    }

    /** Is the world-space point inside the ground, as it is drawn: a Mesh voxel's shape, or ground rising into an empty cell? */
    pointInGround(x, y, z) {
        const id = this._block(Math.floor(x), Math.floor(y), Math.floor(z));
        const k = this.kind[id];
        if (k === KIND_MESH) return this.pointInMesh(x, y, z);
        return k === KIND_EMPTY && this.pointInRise(x, y, z);
    }
}

