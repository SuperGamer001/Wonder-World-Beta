/**
 * SmoothShape — the geometry of a Mesh block in a smooth-terrain world.
 *
 * Shared by the worker mesher (what is drawn) and by collision (what you stand
 * on), so the two can never disagree. No Three.js, no DOM.
 *
 * ── The rules ────────────────────────────────────────────────────────────────
 * Set by the user (2026-11-20; rule 4 widened for slopes 2026-11-21, and the
 * edges of slopes made gentle the same day); everything below is built to
 * keep them.
 *
 *   1. A voxel's shape never leaves its own block. Its top and its bottom are
 *      heights in [0, 1] of the voxel: nothing of it is drawn, stood on or
 *      aimed at outside the cube it is. Two exceptions, both where the
 *      ground is steep: a top comes down through the ground of its own
 *      column under it to meet ground two or three blocks lower (see "Steep
 *      ground": the user, 2026-11-30, "allow super steep slopes if that's
 *      what it requires"), and on a slope that climbs in x and z at once
 *      the ground meets half way (see "Half corners").
 *   2. A Mesh block always shows that it is there. Every top off a slope
 *      reaches the top of its block somewhere, at a corner it shares with
 *      ground as high — except where every corner drops, as for a lone block
 *      or a ridge one block wide: that is a low crest, SMOOTH_CREST above the
 *      ground it stands on, plainly there but no jolt out of the ground (the
 *      user, 2026-11-26: "very subtle, but visible"; it was the full height of
 *      the block). On a slope a top is part of the slope's plane, and is never
 *      level. Nothing flattens away, whatever it is put down on.
 *   3. As smooth as it can be, and as little like blocks. A slope of steps is
 *      one plane from the edge of each step to the foot of the next where they
 *      are within the gentle radius, and elsewhere the edge of every step down
 *      is a ramp as wide as the radius and one more (see "Slopes"), a third
 *      of a hilltop or a platform at most; a step nothing leans into (the edge
 *      of a top five wide or less) rounds over at its top and meets the ground
 *      at its foot without a crease; corners and the ends of ridges are round.
 *   4. On level ground a block only changes the blocks next to it: its shape
 *      is worked out from the 3 × 3 columns round it, on its level, the one
 *      above and the one below. On a slope a corner looks along it for the
 *      steps either side (up to SMOOTH_EDIT_REACH), so putting a block down or
 *      digging one out there can reshape the slope round it.
 *
 * What rule 1 cost, before steep ground: ground two blocks or more above the
 * ground beside it could not slope down to it inside its own block, so the
 * rest was a wall (a cliff, the side of a hole two deep), and where a corner
 * has ground higher and lower round it at once the higher ground kept the
 * corner and a triangle of wall showed on the lower side — rows of them on
 * every mountainside. Steep ground takes both away for steps of up to
 * SMOOTH_DEEP; a taller cliff keeps its rounded edge over a wall, and a
 * pillar or a ridge one wide still stands on walls. On a diagonal slope,
 * where every step line is a zigzag, two corners of each tooth must be at a
 * whole level, so the plane keeps a ripple.
 *
 * ── The model ────────────────────────────────────────────────────────────────
 * A Mesh voxel is its unit cube, cut from above by a smooth *top surface* and
 * from below by a smooth *bottom surface*. Both are heightfields over the
 * voxel's footprint:
 *
 *     corner 0 = (x, z)   1 = (x+1, z)   2 = (x+1, z+1)   3 = (x, z+1)
 *
 * Each surface is pinned at its four corners, joined along each side by an
 * *edge curve*, and filled in between by a Coons patch blended with
 * smoothstep. Smoothstep has no slope at 0 and 1, so the slope across a side
 * comes only from the two edges that end there: neighbours that agree on
 * those join without a crease.
 *
 * ── Corner heights (edge rule) ───────────────────────────────────────────────
 * For the vertical edge at lattice (X, Z), level y, look at the four voxels
 * round it on that level:
 *   • a Solid block among them (beside another of them) → the corner is full
 *     (t = 1, b = 0): terrain meets a cube flush, as if it were part of it
 *   • any of them has a block above → t = 1: the ground goes on upward here,
 *     and this is the foot of the higher ground — the same height (world
 *     y + 1) as the higher voxel's own corner there, at the bottom of its block
 *   • any of them has a block below → b = 0
 *   • all four filled → t = 1, b = 0 (level ground)
 *   • otherwise the corner drops (t = 0): the ground beside goes lower, and
 *     this voxel comes down to meet it at the bottom of its block
 *   • if that leaves b > t (a sheet with air above and below) both meet at ½.
 * "Filled" means any block that is neither air, a liquid nor a plant: water
 * is open ground, as air is, and changes nothing of the shape — the bed of a
 * lake and its shore smooth like dry land (the user, 2026-12-04; from 12-02 to
 * then water held the ground beside and under it to cubes). The mesher draws
 * the water's surface on over a shore that comes down under it
 * (SmoothMesher._emitShores). Every height is
 * 0, ½ or 1 of the voxel, and every voxel on one level that shares a corner
 * works out the same one.
 *
 * ── Edge curves ──────────────────────────────────────────────────────────────
 * An edge between two corners of one height is level. One between a dropped
 * corner and a full one rises across the block, and how it rises is decided
 * by the edge's own neighbourhood — the two columns beyond its high end, past
 * the voxels either side of it — so both voxels draw the one curve:
 *   • both go on upward (a staircase): a straight line, so a staircase of
 *     one-block steps is one plane, its blocks meeting without a crease;
 *   • neither does (the ground levels off: the top of a terrace, a mound, a
 *     plateau's edge): a *shoulder*, (1 − (1 − s)³)², level at its foot and at
 *     its top and three quarters of the way up half way across — full and
 *     round, where a smoothstep would keep only half;
 *   • one of each: half way between the two.
 * Where a staircase meets level ground, at its foot and its top, the two
 * sides of the line slope differently: a crease, the one place a slope bends
 * sharply. A side beside a sheet that has air under it is drawn straight (see
 * finishTop). No curve leaves the heights of its two ends.
 *
 * ── Crests: when every corner drops ──────────────────────────────────────────
 * A top whose four corners all drop — a lone block, a ridge or a ring one
 * block wide, the end of an arm — would lie flat at the bottom of its block.
 * It becomes a crest instead: a low rounded ridge, SMOOTH_CREST (a quarter of
 * a block) over the patch of its corners, from its centre to the middle of
 * every side it shares with another open top on its level; a lone block, a
 * low round swell. A side both of whose corners drop, between two open tops
 * on one level, carries the crest across it as a hump in its edge curve, as
 * high at its middle, so thin shapes join into one piece and a thin arm runs
 * on into the wide ground it is joined to. Whether a side carries it is
 * decided by its own two corners.
 *
 * ── Slopes ───────────────────────────────────────────────────────────────────
 * The edge rule pins every corner along a step line to a whole level, and
 * leaves the ground between two step lines level: a slope of steps looked like
 * steps. So a corner of level ground (C_LEVEL: all four voxels round it
 * filled, nothing above them) *leans*, by the world's gentle-ground radius R
 * (its hidden `gentleRadius`, 4 by default, at most 10). Along each lattice
 * line through it — x, z and both diagonals — it looks for the edge of the
 * step down (a dropped corner, C_DOWN) one way and the foot of the step up
 * (C_UP: ground goes on upward) the other, down + up apart:
 *   • the first met each way, if down + up ≤ R + 1: it lies down / (down + up)
 *     of the way up between them. A terrace that narrow is one plane from its
 *     edge to the next step's foot — and a block put down near the edge of a
 *     step is one end of such a plane;
 *   • else the steps the ground is made of, up to SLOPE_SEEK corners away:
 *     only a step that runs on beyond where it is met (UP_RUN corners of
 *     higher ground, DOWN_RUN of lower) counts, and a block put down, a hole
 *     dug and the inside of it, which do not, are looked past. The edge of a
 *     step down is then a ramp R + 1 wide — down / (R + 1), and 1 beyond —
 *     or the plane to the foot of the step up where that is nearer; whether
 *     the ground rises again further on or not. A top with an edge each way,
 *     p across (a hilltop, a plateau, a platform), ramps at most p / 3 wide,
 *     so it keeps a level middle, and one too narrow for a ramp two wide
 *     (five or less: a few blocks put down) does not lean. A rim of a pit up
 *     to three wide is no edge (the ground beyond it is on this level again).
 * The lines that find a slope are averaged (past the ramp a line says 1);
 * with none, a corner stays at 1.
 *   • A diagonal line can cross a zigzag step line between two of its corners:
 *     there it counts half a step less (_seek).
 *   • Nothing leans up to a Solid block (a tree trunk, a wall): those corners
 *     stop a line (SPAN_CUBE). Water is open ground to a slope, as air is.
 *   • A tooth — a voxel whose other three corners drop, the outer corner of a
 *     group — keeps at least half of its one raised corner (TOOTH_LEAN), so a
 *     block put down there still shows; unless it is one of a row of teeth
 *     along the other diagonal (a diagonal slope's zigzag), which lean as far
 *     as the slope does.
 *   • Crests are decided by the edge rule's corners, not the lean.
 *   • An edge from a dropped corner to a leaned one is straight; the patch
 *     between four leaned corners is the plane through them where they are in
 *     one, and sampled in quarters where they are not.
 * The bottoms do not lean.
 *
 * ── Steep ground ─────────────────────────────────────────────────────────────
 * Where the tops of the columns round a corner are two or more apart, every
 * top there meets at one height H — the lowest of them within SMOOTH_DEEP of
 * the highest (ground further down is no ground for this: a taller cliff
 * keeps its rounded edge over a wall) (SmoothField.dip). Not at the inside
 * corner of the edge of a level top (three of it, one lower), which would cut
 * a notch into the top at every inside corner of a slanting edge; and a top
 * that would come down at one corner alone comes down at most a block under
 * its own there (the lower ground has a wall up to that). A top above H comes down
 * to it through the ground under it: its corner is H − y, below its block,
 * and the blocks of its column its surface passes through are cut by it —
 * the collider gives each of them that surface as its top (SmoothTerrain
 * _build), the mesher takes them out of the greedy pass and draws what of
 * their sides is left (SmoothMesher._emitCut), and what the look meets there
 * is the top's own block (ownerAt). The rest keep their corner where the
 * edge rule put it. So a step of two or three blocks is one steep slope, and
 * where three heights meet round a corner no triangle of wall shows. It is
 * only done where every column round the corner sees it the same way and
 * nothing is in the way (each column above H is Mesh down to under H, each
 * is open from its top up to the highest, no Solid block; water counts as
 * air), and not where a top above H is thin
 * (every corner at or under the bottom of its block: a ridge or a pillar one
 * wide, a lone block), which would sink away. An edge that ends at such a
 * corner is straight on the lower side of higher ground (_higher). The
 * bottoms do not come down.
 *
 * ── Bottoms ──────────────────────────────────────────────────────────────────
 * Bottom surfaces (overhangs, cave ceilings) follow the same rules, on a
 * second SmoothField that sees the world upside down, with straight edges
 * (they are rarely seen) and crests of their own.
 */

import { WORLD_MIN_Y, CHUNK_SIZE_Y, CHUNK_SHIFT, CHUNK_MASK } from './ChunkData.js';

export const KIND_EMPTY = 0;   // air, liquids, plants
export const KIND_CUBE  = 1;   // Solid-type block (any opacity)
export const KIND_MESH  = 2;   // Mesh-type block

// Stands for "outside the world" / "not loaded". Treated as a filled cube, the
// same way the greedy mesher treats it as solid.
export const SENTINEL = 0xFFFF;

// Where a surface is sampled along an edge or a patch axis, by level:
//   0 — straight: just the ends. Level and evenly sloped patches stay one quad.
//   1 — halves: a patch whose corners are well out of one plane, all of its
//       edges straight (one corner up or down: a fold, drawn as two triangles).
//   2 — quarters: an edge that rises in a shoulder. Half way across is a
//       sample, so a step is drawn as high there as it is (three quarters).
//   3 — eighths: an edge that carries a crest, and a crest voxel, so the
//       crest line is drawn at its full height and a lone block is round.
// The sets are nested, which is what lets two voxels sample a shared edge at
// different resolutions without cracks: every sample either one takes lies on
// the polyline through that edge's own samples (see edgeSample).
export const SMOOTH_SAMPLES = Object.freeze([
    Object.freeze([0, 1]),
    Object.freeze([0, 0.5, 1]),
    Object.freeze([0, 0.25, 0.5, 0.75, 1]),
    Object.freeze([0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1]),
]);

// How far a crest rises above the ground it stands on, as a fraction of its
// block: a low swell, plainly there but no jolt (the user, 2026-11-26: a lone
// block or a ridge one wide "very subtle, but visible"). It was the whole block.
// (Beside water it rose to the top of its block, until 2026-12-04: water no
// longer changes the shape of the ground, so a block put down in a pond at its
// level is a swell under the water's surface, as it would be under air.)
export const SMOOTH_CREST = 0.25;

// How high the middle of a two-by-two standing alone is (a knob: see
// SmoothField._knob), as a fraction of its block (the user, 2026-11-26: "lower
// the 2x2 mounds too"). It was the whole block, which made a mound two wide a
// block tall while one wide was a quarter.
export const SMOOTH_KNOB = 0.35;

/**
 * How far a crest rises over a surface at height h: SMOOTH_CREST, never past
 * the top of its block. out[0] = the rise, out[1] = how it changes with h.
 */
function riseOf(h, out) {
    if (h >= 1) { out[0] = 0; out[1] = 0; }
    else if (h > 1 - SMOOTH_CREST) { out[0] = 1 - h; out[1] = -1; }
    else { out[0] = SMOOTH_CREST; out[1] = 0; }
}

// The gentle-ground radius (a world's hidden `gentleRadius`, see "Slopes"):
// how far a corner on a hillside looks along it for the edge of the step down
// and the foot of the step up, and how wide a ramp the edge of a step becomes
// where the next step is further off. The user's word: 4 by default, at most
// 10; 0 is a world of plain blocks (world.js loads it blocky).
export const GENTLE_DEFAULT = 4;
export const GENTLE_MAX     = 10;

/** A world's gentle-ground radius as it is used: a whole number 0 … GENTLE_MAX, GENTLE_DEFAULT if it has none. */
export function gentleRadius(v) {
    const n = Number(v);
    return Number.isFinite(n) && v !== null && v !== '' ? Math.max(0, Math.min(GENTLE_MAX, Math.round(n))) : GENTLE_DEFAULT;
}

// How far a corner looks along a line for the steps the ground is made of
// (an edge to ramp from, the foot of a step up, the far edge of a hilltop),
// and how many corners a step must run on for beyond where it is met to count
// as one: a block put down, or a hole dug, is narrower than that, and is
// looked past.
export const SLOPE_SEEK = 10;
const UP_RUN   = 4;   // higher ground: the step and three corners more
const DOWN_RUN = 5;   // lower ground: the edge and four more (a pit narrower than that is a hole)

// The farthest an edit can reshape the ground, in blocks: a corner's lean
// reads SLOPE_SEEK + DOWN_RUN − 1 corners along a line, and a voxel has a
// corner a block further on.
export const SMOOTH_EDIT_REACH = SLOPE_SEEK + DOWN_RUN;

// Farthest the smooth pass reads from a voxel it draws, horizontally, in
// blocks: a corner's lean looks SLOPE_SEEK corners along a line and
// DOWN_RUN − 1 past that (the columns round the last of them one more), and
// the wall a voxel draws for the ground beside it follows that ground's
// shape, one column further: the whole of the chunks round it. Mesh jobs
// carry the eight chunks round the one meshed, whole, and an edit re-meshes
// all eight.
export const SMOOTH_REACH = 16;

// The least a lone tooth's one raised corner keeps when it leans (see
// _computeLean): half its block, so a block put down at the corner of a group
// on a slope still stands out of it.
const TOOTH_LEAN = 0.5;

// How far a top comes down through the ground under it to meet lower ground
// (see "Steep ground"): a step of up to this many blocks between columns is
// one steep slope, not a wall under a rounded edge — and where ground of
// three heights meets round a corner, no triangle of wall shows. The user,
// 2026-11-30: "less blocky and triangular (allow super steep slopes if
// that's what it requires)". A taller step is a cliff, and keeps its
// rounded edge over a wall.
export const SMOOTH_DEEP = 3;
// No dip at a corner (see SmoothField.dip).
export const DIP_NONE = -32768;
const boxKey = (X, y, Z) => ((y + 2048) * 4096 + (Z + 2048)) * 4096 + (X + 2048);

// How far a top's corners may be out of one plane (c0 + c2 − c1 − c3) and
// still be drawn as two triangles (see finishTop).
const TWIST_SAMPLED = 0.3;

/** kind[id] for the whole 16-bit id space, so lookups never need a bounds check. */
export function buildKindTable(reg) {
    const kind = new Uint8Array(65536).fill(KIND_CUBE);
    for (const def of reg.serialize()) {
        const id = def.id;
        // (A plant counts for nothing: the ground runs on under it as it would have.)
        if (id === 0 || reg.isLiquid(id) || def.soft) kind[id] = KIND_EMPTY;
        else if (reg.isMesh(id))          kind[id] = KIND_MESH;
        else                              kind[id] = KIND_CUBE;
    }
    kind[0]        = KIND_EMPTY;
    kind[SENTINEL] = KIND_CUBE;
    return kind;
}

/**
 * occ[id] = 1 when a block hides a face drawn against it. In a smooth world
 * every Mesh block qualifies, not only full-shape ones: the greedy pass never
 * draws a face between two Mesh voxels. On one level they draw identical edge
 * curves along the side they share, so their cross-sections there match and
 * nothing of the face can show; where one column's edge is lower than the
 * ground beside it, what shows is a wall, and the smooth mesher draws it
 * (SmoothMesher._emitWall).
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
const SIDE_DX = [0, 0, -1, 1];
const SIDE_DZ = [-1, 1, 0, 0];

// Voxels around the vertical edge at lattice (X, Z): offsets from (X, Z).
const RING_DX = [-1, 0, -1, 0];
const RING_DZ = [-1, -1, 0, 0];

// The two voxels of the ring beside each one (the fourth is diagonal to it).
const RING_N1 = [1, 0, 0, 1];
const RING_N2 = [2, 3, 3, 2];

// Packed edge span: bit 1 = some ring voxel is filled, bits 2–3 = 2·t, bits 4–5 = 2·b.
const SPAN_EMPTY = 0;
const SPAN_HELD  = 64;    // t is 1 because ground goes on upward here: the foot of higher ground (or a Solid block)
const SPAN_CUBE  = 128;   // … held up by a Solid block
const SPAN_FULL  = 2 | (2 << 2) | SPAN_HELD | SPAN_CUBE;
const SPAN_DONE  = 0x8000;   // memo: worked out
const spanT      = (s) => ((s >> 2) & 3) * 0.5;

// A corner where a slope climbs a block a block in x and in z at once (see
// "Half corners"): bits 9–10 say which of the ground round it this level is
// the top of — 1 the lowest, 2 the two in between, 3 the highest — and the
// open top on this level has its corner there, at HALF[…] of its block.
const HALF_SHIFT = 9;
const HALF = [NaN, 1.5, 0.5, -0.5];
const spanHalf = (s) => (s >> HALF_SHIFT) & 3;
/** The height of a half corner (SmoothField.half: 1, 2 or 3) in the block of the top it is a corner of. */
export const halfHeight = (h) => HALF[h];
// Ring masks (a bit per voxel round a corner): how many are set, and the
// voxel diagonal to a single one (ring r ↔ 3 − r).
const BITS4 = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];
const REV4  = [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15];

// What a corner is, on its level, for a slope looking along a line (_seek):
// the foot of higher ground, the edge of lower ground, level ground, or
// something a slope does not run across — a thin sheet, nothing at all, a
// Solid block (a tree, a wall: the ground does not lean up to it).
const C_UP = 1, C_DOWN = 2, C_LEVEL = 3, C_OTHER = 0;
function spanType(s) {
    if ((s & 2) === 0 || (s & SPAN_CUBE) !== 0) return C_OTHER;
    if ((s & SPAN_HELD) !== 0) return C_UP;
    const t2 = (s >> 2) & 3;
    return t2 === 2 ? C_LEVEL : t2 === 0 ? C_DOWN : C_OTHER;
}

// The lattice lines a corner leans along: x, z and both diagonals.
const LEAN_DX = [1, 0, 1, 1];
const LEAN_DZ = [0, 1, 1, -1];

// Memo key of a lattice cell within its 16 × 16 tile (Map mode).
const cellKey = (X, y, Z) => (X & 15) | ((Z & 15) << 4) | ((y + 2048) << 8);

/**
 * The shoulder (see "Edge curves"): from 0 at s = 0 to 1 at s = 1, with no
 * slope at either end, (1 − (1 − s)³)². It is three quarters of the way up
 * half way across, and nearly all the way at two thirds, so what it rounds off
 * keeps its height; its steepest (just under 2) is a third of the way up.
 */
function shoulder(s) { const r = 1 - s, q = 1 - r * r * r; return q * q; }
function shoulderSlope(s) { const r = 1 - s; return 6 * r * r * (1 - r * r * r); }

/**
 * Corner heights and edge curves for one orientation of the world, memoised.
 * Bottom surfaces come from a second field constructed with `flipped`, which
 * reads voxel (x, y, z) as (x, −1 − y, z): its "tops" are the real bottoms, so
 * every rule is written once.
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
     * @param {number} [gentle]  the world's gentle-ground radius (gentleRadius)
     */
    constructor(kind, get, flipped = false, box = null, gentle = GENTLE_DEFAULT) {
        this.kind = kind;
        this.gentle = gentleRadius(gentle);
        this.get  = flipped ? (x, y, z) => get(x, -1 - y, z) : get;
        // Bottoms (the flipped field) are cave ceilings and overhang undersides:
        // straight edges are plenty there, and they would otherwise cost as many
        // triangles as all the terrain you can actually see.
        this.straight = flipped;
        this.samples  = SMOOTH_SAMPLES;
        this._ks = new Uint8Array(4);
        this._tops = new Int32Array(4);
        this._S = new Float64Array(4);
        this._S2 = new Float64Array(4);
        // Memos of steep ground (see "Steep ground"), sparse: only the corners
        // of tops ask. In box mode on the field (cleared by rebase), in Map
        // mode in each tile.
        this._dm = { dips: new Map(), base: new Map(), thin: new Map() };
        this._box = box;
        if (box) {
            this._x0 = box.x0; this._z0 = box.z0; this._y0 = box.y0;
            this._nx = box.nx; this._nz = box.nz; this._ny = box.ny;
            this._spanMemo = new Uint16Array(box.nx * box.nz * box.ny);   // span | SPAN_DONE once computed
            // Leans are kept as 32-bit floats, here and in the Map mode, so the
            // mesher and the collider hold the very same number. (Bottoms do not lean.)
            this._leanMemo = flipped ? null : new Float32Array(box.nx * box.nz * box.ny).fill(NaN);
        } else {
            // Memos in 16 × 16 tiles of lattice cells, so the collider can
            // drop the ones round a change and keep the rest.
            this._tiles = new Map();
            this._tcx = NaN; this._tcz = NaN; this._tlast = null;
        }
    }

    clear() {
        this._dm.dips.clear(); this._dm.base.clear(); this._dm.thin.clear();
        if (this._box) { this._spanMemo.fill(0); this._leanMemo?.fill(NaN); }
        else {
            this._tiles.clear();
            this._tcx = NaN; this._tcz = NaN; this._tlast = null;
        }
    }
    get size() { return this._box ? 0 : this._tiles.size; }

    /**
     * Box mode: start afresh, keeping answers for levels y0 … y1 only (in this
     * field's frame). The ground of a chunk is a small part of the column, and
     * clearing every level for every job was a tenth of the work. Outside
     * them nothing is kept: a question there is simply worked out again.
     */
    rebase(y0, y1) {
        this._y0 = y0;
        this._ny = Math.min(this._box.ny, y1 - y0 + 1);
        const n = this._ny * this._nz * this._nx;
        this._spanMemo.fill(0, 0, n);
        this._leanMemo?.fill(NaN, 0, n);
        this._dm.dips.clear(); this._dm.base.clear(); this._dm.thin.clear();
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
        if (!t) {
            t = { spans: new Map(), leans: new Map(), dips: new Map(), base: new Map(), thin: new Map() };
            this._tiles.set(key, t);
        }
        this._tcx = cx; this._tcz = cz; this._tlast = t;
        return t;
    }

    /** Packed span of the vertical edge at lattice (X, Z), level y. */
    span(X, y, Z) {
        if (this._box !== null) {
            const i = X - this._x0, k = Z - this._z0, j = y - this._y0;
            if (i < 0 || i >= this._nx || k < 0 || k >= this._nz || j < 0 || j >= this._ny) return this._computeSpan(X, y, Z);
            const c = (j * this._nz + k) * this._nx + i;
            const m = this._spanMemo[c];
            if (m & SPAN_DONE) return m & ~SPAN_DONE;
            const s = this._computeSpan(X, y, Z);
            this._spanMemo[c] = s | SPAN_DONE;
            return s;
        }
        const spans = this._tile(X, Z).spans, key = cellKey(X, y, Z);
        let s = spans.get(key);
        if (s === undefined) {
            s = this._computeSpan(X, y, Z);
            spans.set(key, s);
        }
        return s;
    }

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
        // ground here corner to corner, with nothing beside it: ground does
        // not reach across a diagonal to a block it shares no side with. (A
        // block beside both, of either kind, joins them.) Water is open ground,
        // as air is: it changes nothing of the shape (the user, 2026-12-04:
        // under water the ground is smooth, as on land).
        if (cubes > 0) {
            for (let r = 0; r < 4; r++) {
                if (ks[r] === KIND_CUBE && (ks[RING_N1[r]] !== KIND_EMPTY || ks[RING_N2[r]] !== KIND_EMPTY)) return SPAN_FULL;
            }
        }
        // Where ground higher and lower meet round one corner (three levels),
        // the higher ground keeps it, and a triangle of wall shows on the
        // lower side — unless it is a slope climbing a block a block in x and
        // in z together, whose ground meets half way (see "Half corners").
        let filled = 0, topHeld = false, botHeld = false, open = 0, held = 0;
        for (let r = 0; r < 4; r++) {
            if (ks[r] !== KIND_MESH) continue;
            const x = X + RING_DX[r], z = Z + RING_DZ[r];
            filled++;
            if (kind[get(x, y + 1, z)] !== KIND_EMPTY) { topHeld = true; held |= 1 << r; }
            else open |= 1 << r;
            if (!botHeld && kind[get(x, y - 1, z)] !== KIND_EMPTY) botHeld = true;
        }
        if (filled === 0) return SPAN_EMPTY;
        let t2 = topHeld || filled === 4 ? 2 : 0;
        let b2 = botHeld || filled === 4 ? 0 : 2;
        if (b2 > t2) { t2 = 1; b2 = 1; }
        // What a half corner looks like on each of its levels, before the
        // columns are looked at: the lowest top alone open among four (the
        // rest held up); the two between open, beside the gap of the lowest
        // and diagonal to the highest, held; the highest alone, on ground.
        let half = 0;
        if (filled === 4 ? BITS4[open] === 1
            : filled === 3 ? BITS4[open] === 2 && held === REV4[15 ^ (open | held)]
            : filled === 1 && open !== 0 && botHeld) half = this._half(X, y, Z);
        return 2 | (t2 << 2) | (b2 << 4) | (topHeld ? SPAN_HELD : 0) | (half << HALF_SHIFT);
    }

    /**
     * Is the corner at lattice (X, Z) one of a slope that climbs a block a
     * block in x and in z at once, and which of its ground is level y the top
     * of? The four columns round it have tops (an open block with two of its
     * own under it) at three levels, L, L + 1 twice and L + 2, the lowest and
     * the highest diagonal to each other. 1: y is L; 2: L + 1; 3: L + 2; 0: no.
     */
    _half(X, y, Z) {
        const tops = this._tops;
        let lo = Infinity, hi = -Infinity;
        for (let r = 0; r < 4; r++) {
            const t = this._colTop(X + RING_DX[r], y, Z + RING_DZ[r]);
            if (t !== t) return 0;
            tops[r] = t;
            if (t < lo) lo = t;
            if (t > hi) hi = t;
        }
        if (hi - lo !== 2 || y < lo || y > hi) return 0;
        let rl = -1;
        for (let r = 0; r < 4; r++) if (tops[r] === lo) { if (rl >= 0) return 0; rl = r; }
        if (tops[3 - rl] !== hi || tops[RING_N1[rl]] !== lo + 1 || tops[RING_N2[rl]] !== lo + 1) return 0;
        return y - lo + 1;
    }

    /**
     * The top of column (x, z) within two levels of y: a Mesh block with
     * nothing above it and two more under it. NaN if there is none, or two.
     */
    _colTop(x, y, z) {
        const kind = this.kind, get = this.get;
        let top = NaN;
        let i2 = get(x, y + 3, z), i1 = get(x, y + 2, z);
        for (let t = y + 2; t >= y - 2; t--) {
            const i0 = get(x, t - 1, z);
            // i2: t + 1, i1: t, i0: t − 1
            if (kind[i2] === KIND_EMPTY && kind[i1] === KIND_MESH && kind[i0] === KIND_MESH && kind[get(x, t - 2, z)] === KIND_MESH) {
                if (top === top) return NaN;
                top = t;
            }
            i2 = i1; i1 = i0;
        }
        return top;
    }

    /**
     * Height of the level-y top surface at lattice (X, Z), in blocks above the
     * bottom of that level: the edge rule's 0, ½ or 1.
     */
    top(X, y, Z) { return spanT(this.span(X, y, Z)); }

    /**
     * Which of the ground round the corner at lattice (X, Z) level y is the
     * top of, at a corner of a slope that climbs in x and in z at once (see
     * "Half corners"): 1 the lowest, 2 between, 3 the highest; 0 none. The
     * open top on the level has its corner at halfHeight(…) of its block.
     */
    half(X, y, Z) { return spanHalf(this.span(X, y, Z)); }

    /**
     * The height the surface has at corner (X, Z) on level y: the edge rule's,
     * or — at a corner of level ground on a hillside — its lean (see "Slopes"),
     * or for the open top on this level at a corner of a slope that climbs in
     * x and in z at once, half way (see "Half corners"). `open`: for a voxel
     * with nothing above it on this level (a block held up by one above it
     * keeps the edge rule's corner).
     */
    corner(X, y, Z, open = true) {
        const s = this.span(X, y, Z);
        if (open) {
            const h = spanHalf(s);
            if (h !== 0) return HALF[h];
            // Steep ground: every top higher than where the ground round the
            // corner meets comes down to it, through its own ground.
            if (!this.straight) { const H = this.dip(X, y, Z); if (H !== DIP_NONE && H <= y) return H - y; }
        }
        if (this.straight || spanType(s) !== C_LEVEL) return spanT(s);
        return this.lean(X, y, Z);
    }

    // ── Steep ground ─────────────────────────────────────────────────────────
    // Where the tops of the columns round a corner are two or more apart, they
    // all meet there at one height, H: the lowest of them within SMOOTH_DEEP
    // of the highest (see _computeDipBase, _computeDip). A top above H comes down to it
    // through the ground under it — whose blocks are cut by its surface, as
    // the top itself is — and the rest keep their corner where it was (at
    // their own top; one under H, held there, has a wall up to H). So a step
    // of two or three blocks is a steep slope, and where ground of three
    // heights meets round a corner no triangle of wall shows. It is only done
    // where it is the same from every column round the corner and nothing is
    // in the way: each column above H is ground (Mesh) from under H up to its
    // top, every column is open from its top up to the highest, no Solid block
    // is near (water is open ground, as air is). And not where any top above
    // H is thin — a ridge one wide, a pillar, a lone block: every corner of it
    // at or under the bottom of its block — which would sink into the ground
    // and not show: those stand as they did, with walls.

    /**
     * Where the ground round corner (X, Z) meets, seen from a top on level y:
     * H, a level (its tops are whole levels), or DIP_NONE where it does not
     * (the edge rule's corners stand). A top on level y with H ≤ y has its
     * corner at H − y.
     */
    dip(X, y, Z) {
        const m = this._box !== null ? this._dm.dips : this._tile(X, Z).dips;
        const k = this._box !== null ? boxKey(X, y, Z) : cellKey(X, y, Z);
        let v = m.get(k);
        if (v === undefined) { v = this._computeDip(X, y, Z); m.set(k, v); }
        return v;
    }

    _computeDip(X, y, Z) {
        const H = this._dipBase(X, y, Z);
        if (H === DIP_NONE) return DIP_NONE;
        // Not if a top that would come down to H is thin (it would vanish).
        // And a top that would come down at this corner alone (_alone: a
        // ledge under the rim of a top meets it there) comes down at most one
        // block under its own: all of them meet there, and the lower ground
        // has a wall up to that. (Down to a ledge two or three under, every
        // such corner was a notch in the rim, and along a cliff a row of
        // teeth; the sawtooth of a mountainside is a block deep, and goes.)
        const S = this._S2;
        let at = H;
        for (let r = 0; r < 4; r++) {
            const cx = X + RING_DX[r], cz = Z + RING_DZ[r], s = this._colSurface(cx, y, cz);
            S[r] = s;
            if (s <= H) continue;
            if (this._thin(cx, s - 1, cz)) return DIP_NONE;
            if (s - 2 > at && this._alone(cx, s - 1, cz)) at = s - 2;
        }
        if (at === H) return H;
        // Raised: still a meeting of tops, or else none.
        let above = 0;
        for (let r = 0; r < 4; r++) if (S[r] > at) above++;
        return above > 0 && at <= Math.max(S[0], S[1], S[2], S[3]) - 2 ? at : DIP_NONE;
    }

    /** _dipBase, memoised (thin asks it for every corner of a top). */
    _dipBase(X, y, Z) {
        const m = this._box !== null ? this._dm.base : this._tile(X, Z).base;
        const k = this._box !== null ? boxKey(X, y, Z) : cellKey(X, y, Z);
        let v = m.get(k);
        if (v === undefined) { v = this._computeDipBase(X, y, Z); m.set(k, v); }
        return v;
    }

    /** H for corner (X, Z) seen from level y, before thin tops are looked at; DIP_NONE for none. */
    _computeDipBase(X, y, Z) {
        const S = this._S;
        let hi = -Infinity;
        for (let r = 0; r < 4; r++) {
            const s = this._colSurface(X + RING_DX[r], y, Z + RING_DZ[r]);
            if (s !== s || s === Infinity) return DIP_NONE;
            S[r] = s;
            if (s > hi) hi = s;
        }
        // The ground it comes down to: the lowest within SMOOTH_DEEP of the
        // highest. Lower ground than that is no ground for this (a cliff
        // taller than that keeps its rounded edge over a wall, as it was),
        // and is reckoned from the highest, which every column round the
        // corner sees — so all of them find the same.
        let lo = hi;
        for (let r = 0; r < 4; r++) if (S[r] >= hi - SMOOTH_DEEP && S[r] < lo) lo = S[r];
        if (hi - lo < 2) return DIP_NONE;
        // The inside corner of the edge of a level top (three of it, one
        // lower): left as the edge rule has it. Come down to the ground there,
        // it would cut a notch two blocks into the top at every inside corner
        // of an edge that runs at a slant, and the edge would be a row of teeth.
        let nLo = 0, other = NaN, same = true;
        for (let r = 0; r < 4; r++) {
            if (S[r] === lo) nLo++;
            else if (other !== other) other = S[r];
            else if (S[r] !== other) same = false;
        }
        if (nLo === 1 && same) return DIP_NONE;
        const H = lo;
        const kind = this.kind, get = this.get;
        for (let r = 0; r < 4; r++) {
            const cx = X + RING_DX[r], cz = Z + RING_DZ[r], s = S[r];
            // Ground from under H up to its top (it is cut, and stands on more of itself) …
            if (s > H) for (let yy = H - 1; yy < s; yy++) if (kind[get(cx, yy, cz)] !== KIND_MESH) return DIP_NONE;
            // … and open from its top to the highest: one surface, which every column round the corner finds alike.
            for (let yy = Math.max(s, H); yy < hi; yy++) if (kind[get(cx, yy, cz)] !== KIND_EMPTY) return DIP_NONE;
        }
        return H;
    }

    /**
     * The top of the ground of column (x, z) near level y, for steep ground:
     * the level of the first open block over it. ±Infinity: none within
     * SMOOTH_DEEP (it goes on up, or down); NaN: a Solid block in the way.
     * Water and a plant are nothing, as air is.
     */
    _colSurface(x, y, z) {
        const kind = this.kind, get = this.get;
        const k = kind[get(x, y, z)];
        if (k === KIND_CUBE) return NaN;
        if (k === KIND_MESH) {
            for (let j = 1; j <= SMOOTH_DEEP; j++) {
                const k2 = kind[get(x, y + j, z)];
                if (k2 === KIND_EMPTY) return y + j;
                if (k2 === KIND_CUBE) return NaN;
            }
            return Infinity;
        }
        for (let j = 1; j <= SMOOTH_DEEP; j++) {
            const k2 = kind[get(x, y - j, z)];
            if (k2 === KIND_MESH) return y - j + 1;
            if (k2 === KIND_CUBE) return NaN;
        }
        return -Infinity;
    }

    /**
     * Is the top at (x, y, z) thin: every corner of it at or under the bottom
     * of its block, by the edge rule or by steep ground — a ridge one wide, a
     * pillar, a lone block? It does not come down (see "Steep ground").
     */
    _thin(x, y, z) { return (this._topKind(x, y, z) & 1) !== 0; }

    /**
     * Would the top at (x, y, z) come down under its block at one corner
     * alone? Where a ledge below meets the rim of a top at a corner, that is
     * a notch cut into the rim, and along a cliff a row of teeth.
     */
    _alone(x, y, z) { return (this._topKind(x, y, z) & 2) !== 0; }

    /** _thin (bit 1) and _alone (bit 2) of the top at (x, y, z), memoised. */
    _topKind(x, y, z) {
        const m = this._box !== null ? this._dm.thin : this._tile(x, z).thin;
        const k = this._box !== null ? boxKey(x, y, z) : cellKey(x, y, z);
        let v = m.get(k);
        if (v === undefined) {
            let low = 0, under = 0;
            for (let i = 0; i < 4; i++) {
                const X = x + CORNER_U[i], Z = z + CORNER_V[i], s = this.span(X, y, Z), h = spanHalf(s);
                const d = h === 0 ? this._dipBase(X, y, Z) : DIP_NONE;
                if (d !== DIP_NONE && d <= y - 1) under++;
                if (h !== 0 ? HALF[h] <= 0 : spanT(s) === 0 || (d !== DIP_NONE && d <= y)) low++;
            }
            v = (low === 4 ? 1 : 0) | (under === 1 ? 2 : 0);
            m.set(k, v);
        }
        return v;
    }

    /** Is corner (X, Z) one where steep ground meets, seen from level y? Its edges are straight. */
    steep(X, y, Z) { return !this.straight && this.dip(X, y, Z) !== DIP_NONE; }

    /**
     * Is the ground of column (x, z), beside a top on level y, higher than it
     * (it goes on up past level y)? Then an edge they share that ends where
     * steep ground meets is straight on this side: both come down to the
     * same height there, and a curve here, which bulges upward, would rise
     * above the higher ground's straight edge, with nothing to close the gap.
     * (Over lower ground or water a curve only stands higher, which the wall
     * of the lower ground closes; the higher one's edge there is straight
     * anyway, its corner being under its block.)
     */
    _higher(x, y, z) {
        const kind = this.kind;
        return kind[this.get(x, y, z)] === KIND_MESH && kind[this.get(x, y + 1, z)] !== KIND_EMPTY;
    }

    /**
     * The lean of a corner of level ground (C_LEVEL) on level y, 0 … 1 (see
     * "Slopes"): along each lattice line through it that finds the edge of a
     * step down one way and the foot of a step up the other, where it lies
     * between them if both are within the gentle radius, or up the ramp the
     * edge becomes if the step up is further off; averaged over those lines —
     * or 1 (no lean) where no line has both: level ground, a plateau, a mound,
     * a hollow.
     */
    lean(X, y, Z) {
        if (this._box !== null) {
            const i = X - this._x0, k = Z - this._z0, j = y - this._y0;
            if (i < 0 || i >= this._nx || k < 0 || k >= this._nz || j < 0 || j >= this._ny) return Math.fround(this._computeLean(X, y, Z));
            const c = (j * this._nz + k) * this._nx + i;
            const m = this._leanMemo[c];
            if (m === m) return m;
            const v = Math.fround(this._computeLean(X, y, Z));
            this._leanMemo[c] = v;
            return v;
        }
        const leans = this._tile(X, Z).leans, key = cellKey(X, y, Z);
        let v = leans.get(key);
        if (v === undefined) {
            v = Math.fround(this._computeLean(X, y, Z));
            leans.set(key, v);
        }
        return v;
    }

    /**
     * Is the corner at lattice (X, Z), level y — level ground (C_LEVEL) — the
     * middle of a two-by-two standing alone: are its eight neighbouring corners
     * all the edge of lower ground (C_DOWN)? Then it is a knob, at SMOOTH_KNOB,
     * and the four blocks round it a low mound. (A two-by-two with an arm off
     * it is one too; beside a Solid block it is not, and keeps its full
     * height.) It reads the columns round the two-by-two, two blocks from
     * its far side: a block put down there can make it one, or stop it being one.
     */
    _knob(X, y, Z) {
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
            if ((dx !== 0 || dz !== 0) && spanType(this.span(X + dx, y, Z + dz)) !== C_DOWN) return false;
        }
        return true;
    }

    /**
     * The least a level corner leans to: TOOTH_LEAN where it is the one corner
     * of a voxel round it that is not at the edge of lower ground, else 0.
     *
     * That corner (a tooth: the outer corner of a group, a block put down
     * beside a slope) is what makes the block show (rule 2), so it leans at
     * most half way down — unless the block is one of a row of teeth along
     * the other diagonal, the zigzag a diagonal slope's step line is, which
     * lean with the slope as far as it does. (A block alone at the corner of
     * a group has open ground on both sides along that diagonal.) Kept fully
     * up, every tooth of every step line that ran at a slant was a little
     * pyramid. A top behind a tooth shares its corner, so on a ramp it can be
     * held up level with the ramp's height a corner further on.
     */
    toothFloor(X, y, Z) {
        for (let r = 0; r < 4; r++) {
            const vx = X + RING_DX[r], vz = Z + RING_DZ[r];
            let down = 0;
            for (let i = 0; i < 4; i++) {
                const cx = vx + CORNER_U[i], cz = vz + CORNER_V[i];
                if ((cx !== X || cz !== Z) && (this.span(cx, y, cz) & 12) === 0) down++;
            }
            if (down !== 3) continue;
            const sx = X > vx ? 1 : -1, sz = Z > vz ? 1 : -1;
            if (this._openTop(vx + sx, y, vz - sz) && this._openTop(vx - sx, y, vz + sz)) continue;
            return TOOTH_LEAN;
        }
        return 0;
    }

    _computeLean(X, y, Z) {
        if (this._knob(X, y, Z)) return SMOOTH_KNOB;
        const least = this.toothFloor(X, y, Z);
        const R = this.gentle;
        let sum = 0, n = 0;
        for (let l = 0; l < 4; l++) {
            const dx = LEAN_DX[l], dz = LEAN_DZ[l];
            // a, b: + the distance to the foot of a step up, − to the edge of a
            // step down, the first met each way. Both in reach (R + 1): the
            // plane from the one to the other — a block put down near the edge
            // of a step is one end of it.
            const a = this._seek(X, y, Z, dx, dz, false), b = a === 0 ? 0 : this._seek(X, y, Z, -dx, -dz, false);
            if (b !== 0 && (a > 0) !== (b > 0)) {
                const down = a < 0 ? -a : -b, up = a > 0 ? a : b;
                if (down + up <= R + 1) { sum += down / (down + up); n++; continue; }
            }
            // Else the steps the ground is made of, looking past what does not
            // run on as one does (a block put down, a hole dug). The edge of a
            // step down is a ramp R + 1 wide, and level ground beyond it —
            // whether the ground rises again further on or not — or the plane
            // to the foot of the step up, if that is nearer.
            const fa = this._seek(X, y, Z, dx, dz, true), fb = this._seek(X, y, Z, -dx, -dz, true);
            if (fa >= 0 && fb >= 0) continue;          // no edge of a step down, either way
            let lean;
            if (fa < 0 && fb < 0) {
                // An edge each way, p across: a hilltop, a plateau, a platform.
                // Its edges are ramps a third of it wide at most, so it keeps a
                // level top; one too narrow for a ramp two wide (five or less,
                // a few blocks put down) is as the edge rule made it. (Past
                // SLOPE_SEEK + 1, which not every corner on it sees across,
                // R + 1, as below: each ramps whole.)
                const p = -fa - fb;
                const W = p <= SLOPE_SEEK + 1 ? Math.min(R + 1, Math.floor(p / 3)) : R + 1;
                lean = W < 2 ? 1 : Math.min(-fa, -fb) / W;
            } else {
                // An edge one way; the foot of a step up the other (up > 0), or
                // nothing a slope stops at within sight (0: level ground on).
                const down = fa < 0 ? -fa : -fb, up = fa < 0 ? fb : fa;
                lean = down / (up > 0 ? Math.min(down + up, R + 1) : R + 1);
            }
            // (Past the ramp it says level, 1: left out, the lines that cross
            // the slope more steeply — a diagonal's steps are longer — had the
            // say alone there, and a diagonal slope dipped at the top of a ramp.)
            sum += Math.min(1, lean);
            n++;
        }
        return n === 0 ? 1 : Math.max(least, sum / n);
    }

    /**
     * Does the step met k corners along (dx, dz) from corner (X, Z) run on
     * beyond it as a slope's does: higher ground for UP_RUN − 1 corners more
     * (a step up), or lower for DOWN_RUN − 1 (a step down: nothing on this
     * level, or the edges of what is narrow — not level ground on it again,
     * which is the far side of a pit up to three wide)?
     */
    _runsOn(X, y, Z, dx, dz, k, up) {
        for (let j = 1; j < (up ? UP_RUN : DOWN_RUN); j++) {
            const s = this.span(X + (k + j) * dx, y, Z + (k + j) * dz);
            if (up ? spanType(s) !== C_UP : s !== SPAN_EMPTY && spanType(s) !== C_DOWN) return false;
        }
        return true;
    }

    /**
     * Along the line (dx, dz) from corner (X, Z): +k at a foot of higher ground
     * k corners on, −k at an edge of lower ground, 0 for neither within
     * SLOPE_SEEK. `steps`: only a step that runs on as a slope's does
     * (_runsOn) counts, and the rest is looked past — a block put down, a hole
     * dug and the inside of it.
     * On a diagonal the step line may run across it between two of its corners
     * (a step line that zigzags along the other diagonal, as every diagonal
     * slope's does): where both corners beside the line just before are past
     * the step too, the line crossed it half a step sooner, k − ½. Measured at
     * the corner beyond, a diagonal slope leaned half a block wrong.
     */
    _seek(X, y, Z, dx, dz, steps) {
        for (let k = 1; k <= SLOPE_SEEK; k++) {
            const s = this.span(X + k * dx, y, Z + k * dz), t = spanType(s);
            if (t === C_LEVEL) continue;
            if (t === C_UP || t === C_DOWN) {
                if (steps && !this._runsOn(X, y, Z, dx, dz, k, t === C_UP)) continue;
            } else if (steps && s === SPAN_EMPTY) continue;
            else return 0;
            let d = k;
            if (dx !== 0 && dz !== 0) {
                const px = X + (k - 1) * dx, pz = Z + (k - 1) * dz;
                if (spanType(this.span(px + dx, y, pz)) === t && spanType(this.span(px, y, pz + dz)) === t) d = k - 0.5;
            }
            return t === C_UP ? d : -d;
        }
        return 0;
    }

    /**
     * How many of the two voxels past corner `hi` of edge `e` of voxel (x, y,
     * z) — beyond the edge's end, either side of its line — go on upward: a
     * block above them, or a Solid block. 0, 1 or 2. Both voxels beside the
     * edge see the same two.
     */
    _rising(x, y, z, e, hi) {
        const kind = this.kind, get = this.get;
        const X = x + CORNER_U[hi], Z = z + CORNER_V[hi];
        // Along the edge, past its end: one step further in the edge's direction.
        const ax = EDGE_AXIS[e] === 0 ? (CORNER_U[hi] === 1 ? 0 : -1) : 0;
        const az = EDGE_AXIS[e] === 1 ? (CORNER_V[hi] === 1 ? 0 : -1) : 0;
        let n = 0;
        for (let side = 0; side < 2; side++) {
            // The voxel past the corner, on each side of the edge's line.
            const vx = EDGE_AXIS[e] === 0 ? X + ax : X - 1 + side;
            const vz = EDGE_AXIS[e] === 1 ? Z + az : Z - 1 + side;
            const k = kind[get(vx, y, vz)];
            if (k === KIND_CUBE || (k === KIND_MESH && kind[get(vx, y + 1, vz)] !== KIND_EMPTY)) n++;
        }
        return n;
    }

    _openTop(x, y, z) { return this.kind[this.get(x, y, z)] === KIND_MESH && this._isEmpty(x, y + 1, z); }
    _isEmpty(x, y, z) { return this.kind[this.get(x, y, z)] === KIND_EMPTY; }

    /**
     * The corner heights of the top surface of the voxel at (x, y, z), into
     * `s`. False when all four are at 1: a level top, with nothing more to say.
     */
    cornersInto(x, y, z, s) {
        const c = s.c, open = this._isEmpty(x, y + 1, z);
        let bent = false;
        for (let i = 0; i < 4; i++) {
            const v = this.corner(x + CORNER_U[i], y, z + CORNER_V[i], open);
            c[i] = v;
            if (v !== 1) bent = true;
        }
        return bent;
    }

    /** Describe the top surface of the Mesh voxel at (x, y, z) into `s` (see newSurface). */
    describeTop(x, y, z, s) {
        this.cornersInto(x, y, z, s);
        this.finishTop(x, y, z, s);
    }

    /**
     * The rest of describeTop, after cornersInto: crests, and how each edge is
     * drawn. Everything here is read from the columns next to the voxel.
     */
    finishTop(x, y, z, s) {
        const kind = this.kind, get = this.get, c = s.c;

        // A top whose corners all drop would flatten away. It becomes a crest
        // voxel instead (see "Crests" in the header). Dropped by the edge rule:
        // a corner that only leans into a slope does not count.
        const open = this._openTop(x, y, z);
        let drops = 0;
        s.knob = -1;
        if (open) for (let i = 0; i < 4; i++) {
            const X = x + CORNER_U[i], Z = z + CORNER_V[i], sp = this.span(X, y, Z);
            if (spanT(sp) !== 1) drops |= 1 << i;
            // The middle of a two-by-two standing alone (a knob, at SMOOTH_KNOB).
            if (!this.straight && spanType(sp) === C_LEVEL && spanHalf(sp) === 0 && this._knob(X, y, Z)) s.knob = i;
        }
        s.crest = drops === 15;

        // A sheet with air under it has a bottom surface too, whose edges are
        // straight. Where a top and a bottom edge start and end together, a
        // curved top would cross below the straight bottom; so the top edges
        // of such a voxel are drawn straight as well — and of the voxel beside
        // it, for the edge they share, so the two still agree on it.
        const thin = s.thin;
        if (!this.straight) {
            const under = kind[get(x, y - 1, z)] === KIND_EMPTY;
            for (let e = 0; e < 4; e++) {
                const nx = x + SIDE_DX[e], nz = z + SIDE_DZ[e];
                thin[e] = under || (kind[get(nx, y, nz)] !== KIND_EMPTY && kind[get(nx, y - 1, nz)] === KIND_EMPTY) ? 1 : 0;
            }
        } else thin[0] = thin[1] = thin[2] = thin[3] = 0;

        for (let e = 0; e < 4; e++) {
            const a = EDGE_A[e], b = EDGE_B[e], ca = c[a], cb = c[b];
            const nx = x + SIDE_DX[e], nz = z + SIDE_DZ[e];

            // The crest crosses a side both of whose corners drop, between two
            // open tops on this level. Both voxels beside it see exactly this.
            s.hump[e] = ((drops >> a) & (drops >> b) & 1) === 1 && this._openTop(nx, y, nz) ? 1 : 0;

            // How the edge rises from its dropped corner to its full one: by
            // whether the ground goes on upward past the full one, in the two
            // columns beyond it either side of the edge's line (_rising). Both
            // (a staircase): straight. Neither (the top of a terrace, a mound,
            // a plateau's edge): a shoulder. One (a block beside a step that
            // runs across it): half way. 1: straight; 0: a shoulder.
            // (An edge from a dropped corner up to a knob is a shoulder too: the
            // ground does not go on upward past a two-by-two.)
            // (An edge that ends where steep ground meets, with higher ground
            // across it, is straight: see _higher.)
            let k = 1;
            const knobEdge = (s.knob === a && cb === 0) || (s.knob === b && ca === 0);
            if (!this.straight && thin[e] === 0 && ca !== cb && (knobEdge || ((ca === 0 || ca === 1) && (cb === 0 || cb === 1)))
                && !(this._higher(nx, y, nz) && (this.steep(x + CORNER_U[a], y, z + CORNER_V[a]) || this.steep(x + CORNER_U[b], y, z + CORNER_V[b])))) {
                k = this._rising(x, y, z, e, cb > ca ? b : a) * 0.5;
            }
            s.prof[e] = k;
            s.elev[e] = s.hump[e] ? 3 : ca === cb || k === 1 ? 0 : 2;
        }

        // Each axis samples at the finest level of its two edges (the sets are
        // nested, so every edge's own samples are included). A crest voxel
        // samples both axes finely enough to hit its crest lines and centre;
        // a top whose corners are well out of one plane (a corner up or down
        // with straight edges: u·v) at least halves, or it would be two
        // flat triangles meeting in a crease across it, a quarter of that
        // twist out at its middle. (Most of a diagonal slope's tops are a
        // little out of plane; drawn as two triangles they are within a
        // fourteenth of a block, and shaded by the patch's own normals.)
        s.sets = this.samples;
        const twist = !this.straight && Math.abs(c[0] + c[2] - c[1] - c[3]) > TWIST_SAMPLED ? 1 : 0;
        s.us = s.sets[s.crest ? 3 : Math.max(s.elev[0], s.elev[1], twist)];
        s.vs = s.sets[s.crest ? 3 : Math.max(s.elev[2], s.elev[3], twist)];
    }
}

/** A surface record. `c` is in the describing field's frame (see describeVoxel). */
export function newSurface() {
    return {
        c:     new Float64Array(4),   // corner heights: 0, ½ or 1
        prof:  new Float64Array(4),   // per edge: how it rises — 1 a straight line, 0 a shoulder (edgeAt)
        hump:  new Uint8Array(4),     // per edge: carries a crest (see finishTop)
        knob:  -1,                    // the corner that is the middle of a two-by-two standing alone, or −1
        thin:  new Uint8Array(4),     // per edge: beside a voxel with air under it — drawn straight
        elev:  new Uint8Array(4),     // per edge: SMOOTH_SAMPLES level it is drawn with
        crest: false,                 // every corner drops: crest profile over the patch
        sets: SMOOTH_SAMPLES,         // the field's sample sets
        us: SMOOTH_SAMPLES[0],        // sample positions along u (x)
        vs: SMOOTH_SAMPLES[0],        // sample positions along v (z)
    };
}

/** { top, bot } — `bot` is described upside down; see describeVoxel. */
export function newShape() {
    return { top: newSurface(), bot: newSurface() };
}

/**
 * Describe the Mesh voxel at (x, y, z).
 *
 * `field` sees the world upright and `flipped` upside down (both over the same
 * voxels). The top surface comes from `field`; the bottom is the top of the
 * flipped voxel, so `out.bot.c` holds 1 − (real bottom height).
 *
 * @returns {boolean} true if the voxel is deformed; false if it is a full cube,
 *   in which case it is meshed and collided exactly like a Solid block.
 */
export function describeVoxel(field, flipped, x, y, z, out) {
    const kind = field.kind, get = field.get;
    // Buried voxels are always full cubes — the voxel itself is in the ring of
    // all four of its edges and has a block both above and below. This is the
    // fast path that skips nearly every voxel in a chunk.
    if (kind[get(x, y + 1, z)] !== KIND_EMPTY && kind[get(x, y - 1, z)] !== KIND_EMPTY) return false;

    const top = field.cornersInto(x, y, z, out.top);
    const bot = flipped.cornersInto(x, -1 - y, z, out.bot);
    if (!top && !bot) return false;
    field.finishTop(x, y, z, out.top);
    flipped.finishTop(x, -1 - y, z, out.bot);
    // A sheet with air above and below shows both surfaces. The top is never
    // under the bottom at a corner, along an edge (both straight there) or in
    // the patch — but drawn as triangles, two surfaces sampled or split
    // differently can still cross between their samples. So both are sampled
    // at the same places here, and surfaceGrid splits the second like the
    // first (its `like`).
    if (kind[get(x, y + 1, z)] === KIND_EMPTY && kind[get(x, y - 1, z)] === KIND_EMPTY) {
        const t = out.top, b = out.bot;
        if (b.us.length > t.us.length) t.us = b.us; else b.us = t.us;
        if (b.vs.length > t.vs.length) t.vs = b.vs; else b.vs = t.vs;
    }
    return true;
}

/**
 * Is the Mesh voxel at (x, y, z) deformed? What describeVoxel returns, without
 * describing it: for the mesher's first pass over a chunk, which only sorts
 * the voxels into those the greedy pass keeps and those drawn as shapes.
 */
export function isDeformed(field, flipped, x, y, z) {
    const kind = field.kind, get = field.get;
    const up = kind[get(x, y + 1, z)] === KIND_EMPTY, down = kind[get(x, y - 1, z)] === KIND_EMPTY;
    if (!up && !down) return false;
    for (let i = 0; i < 4; i++) if (field.corner(x + CORNER_U[i], y, z + CORNER_V[i], up) !== 1) return true;
    for (let i = 0; i < 4; i++) if (flipped.corner(x + CORNER_U[i], -1 - y, z + CORNER_V[i], down) !== 1) return true;
    return false;
}

// ── Evaluation ───────────────────────────────────────────────────────────────

// The crest profile across a ridge (and along a side that carries one):
// (1 − t³)² for t = 2d, d the distance from the crest: 1 with zero slope on the
// crest, 0 with zero slope half a block from it — at the voxel's sides — so a
// crest is round on top and meets the ground smoothly. It keeps half its
// height two thirds of the way out, so a lone block is a full mound the width
// of the block, not a point.
function bump(d) { const t = 2 * d, q = 1 - t * t * t; return t >= 1 ? 0 : q * q; }
function bumpSlope(d) { const t = 2 * d; return t >= 1 ? 0 : -12 * t * t * (1 - t * t * t); }   // per unit of d

/**
 * Edge e of surface s at parameter p ∈ [0, 1]: out[0] = height, out[1] = slope.
 * Both voxels sharing an edge call this with identical arguments, so shared
 * samples are bit-identical. `plain` leaves out the crest hump. (`shading` is
 * kept for the callers: shading and geometry follow one curve now.)
 */
export function edgeAt(s, e, p, out, shading = false, plain = false) {
    const a = s.c[EDGE_A[e]], b = s.c[EDGE_B[e]], k = s.prof[e];
    let v, d;
    if (a === b) { v = a; d = 0; }
    else if (k === 1) { v = a + (b - a) * p; d = b - a; }
    else {
        // From the low end: a blend of the straight line and the shoulder.
        const up = b > a, lo = up ? a : b, h = up ? b - a : a - b, q = up ? p : 1 - p;
        v = lo + h * (k * q + (1 - k) * shoulder(q));
        d = (up ? h : -h) * (k + (1 - k) * shoulderSlope(q));
    }
    if (s.hump[e] && !plain && v < 1) {
        // The crest crosses a side that carries it at its middle, SMOOTH_CREST
        // over the edge (never past the top of the block: see riseOf).
        const off = p < 0.5 ? 0.5 - p : p - 0.5;
        const B = bump(off);
        riseOf(v, _rs);
        const up = _rs[0];
        d = d * (1 + _rs[1] * B) + up * bumpSlope(off) * (p < 0.5 ? -1 : 1);
        v = v + up * B;
    }
    // Within the block — or, from a half corner, as far as that (see "Half corners").
    const lo = a < 0 || b < 0 ? Math.min(a, b) : 0, hi = a > 1 || b > 1 ? Math.max(a, b) : 1;
    out[0] = v < lo ? lo : v > hi ? hi : v;
    out[1] = d;
}

const _es = new Float64Array(2);
const _rs = new Float64Array(2), _rc = new Float64Array(2);

/**
 * Height of edge e *as drawn* at parameter p: the polyline through the edge's
 * own samples (SMOOTH_SAMPLES[s.elev[e]]). At one of those samples this is the
 * curve itself; between them it is the straight line joining them. Every patch
 * and strip bordering the edge samples it through here, so however finely each
 * one samples it, they all draw the same line — no cracks, at worst a
 * T-junction on a straight segment.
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

/**
 * Crest profile of a crest voxel at (u, v): out[0] = height, out[1..2] = its
 * gradient. The crest runs from the voxel centre to the middle of each side
 * flagged in `link`; the profile is bump(d) for distance d to that crest.
 *
 * Along a linked side the nearest crest point is the side's midpoint, so the
 * profile there is exactly the hump in that side's edge curve, and its slope
 * across the side is zero — the neighbour's patch joins it seamlessly. Along an
 * unlinked side every point is at least ½ from the crest, so the profile is 0.
 * With no links it is a round dome; one link, a ridge with a rounded cap; two
 * or more, a bend, a straight run, a T or a cross.
 */
function crestAdd(s, h, hu, hv, u, v, out) {
    const link = s.hump, du = u - 0.5, dv = v - 0.5;
    out[0] = 0; out[1] = 0; out[2] = 0;
    // How far the crest rises at its middle (riseOf: _rc), and along each arm.
    riseOf(h, _rc);
    const rc = _rc[0], rcu = _rc[1] * hu, rcv = _rc[1] * hv;
    // From the centre the distance is the 4-norm, whose "circle" of radius ½
    // nearly fills the square: a lone block is a mound the width of the block,
    // not a cone in the middle of it.
    const q = du * du * du * du + dv * dv * dv * dv;
    const d4 = Math.sqrt(Math.sqrt(q));
    if (d4 < 0.5) {
        let gu = 0, gv = 0;
        if (d4 > 1e-9) { const k = 1 / (d4 * d4 * d4); gu = du * du * du * k; gv = dv * dv * dv * k; }
        const B = bump(d4), sl = bumpSlope(d4) * rc;
        out[0] = rc * B; out[1] = rcu * B + sl * gu; out[2] = rcv * B + sl * gv;
    }
    // Each arm to the middle of a side that carries the crest on: its rise runs
    // from the middle's (at t = 0) to that side's (t = 1, with no slope there,
    // so the voxel beyond, which rises as much there, joins it smoothly).
    for (let e = 0; e < 4; e++) {
        if (!link[e]) continue;
        // e: 0 −z, 1 +z, 2 −x, 3 +x. Across the arm: d; along it: t.
        const alongX = e >= 2, sgn = e === 1 || e === 3 ? 1 : -1;
        const a = alongX ? du : dv, c = alongX ? dv : du;
        if (a * sgn < 0) continue;                    // the other half of the voxel
        const d = c < 0 ? -c : c;
        if (d >= 0.5) continue;
        const t = 2 * a * sgn, S = t * t * (3 - 2 * t), St = 12 * t * (1 - t) * sgn;   // dS/d(u or v)
        riseOf(h, _rs);
        const re = _rs[0], R = rc + (re - rc) * S;
        const B = bump(d);
        if (R * B <= out[0]) continue;
        const rEu = _rs[1] * hu, rEv = _rs[1] * hv;
        let Ru = rcu + (rEu - rcu) * S, Rv = rcv + (rEv - rcv) * S;
        if (alongX) Ru += (re - rc) * St; else Rv += (re - rc) * St;
        const sl = bumpSlope(d) * R * (c < 0 ? -1 : 1);
        out[0] = R * B;
        out[1] = Ru * B + (alongX ? 0 : sl);
        out[2] = Rv * B + (alongX ? sl : 0);
    }
}

const _ea = new Float64Array(2);
const _cr = new Float64Array(3);

/**
 * Surface s at (u, v): out[0] = height, out[1] = ∂h/∂u, out[2] = ∂h/∂v.
 *
 * A smoothstep-blended Coons patch of the four edge curves. Because
 * smoothstep has zero slope at 0 and 1, the slope across any side comes only
 * from the slopes of the two edges that end on it, so neighbouring patches join
 * C1 wherever they agree on those. A crest voxel blends its crest profile over
 * the patch of its plain edges instead of carrying humps in them; on its sides
 * the two agree exactly. Kept within the voxel (rule 1).
 */
export function patchAt(s, u, v, out, shading = false) {
    const crest = s.crest, c = s.c;

    // A top with one corner up and the other three down (the outer corner of a
    // plateau, each block of a two-by-two) is the product of its two edges that
    // rise to that corner; one with one corner down (an inner corner, the rim
    // of a hole) the same, upside down. Both are exactly their four edges on
    // the sides, fuller than the blend below in the middle (a corner keeps
    // its height), and never over the top of the block.
    if (!crest && (s.hump[0] | s.hump[1] | s.hump[2] | s.hump[3]) === 0) {
        // One block of a two-by-two standing alone (its knob a little up, the
        // rest down): the same, scaled to the knob's height.
        const kn = s.knob;
        if (kn >= 0 && c[kn] > 0 && c[(kn + 1) & 3] === 0 && c[(kn + 2) & 3] === 0 && c[(kn + 3) & 3] === 0) {
            edgeAt(s, CORNER_V[kn] === 1 ? 1 : 0, u, _ea); const a = _ea[0], au = _ea[1];
            edgeAt(s, CORNER_U[kn] === 1 ? 3 : 2, v, _ea); const b = _ea[0], bv = _ea[1];
            const H = c[kn];
            out[0] = a * b / H; out[1] = au * b / H; out[2] = a * bv / H;
            if (out[0] < 0) out[0] = 0; else if (out[0] > 1) out[0] = 1;
            return;
        }
        let ones = 0, zeros = 0, i1 = -1, i0 = -1;
        for (let i = 0; i < 4; i++) {
            if (c[i] === 1) { ones++; i1 = i; } else if (c[i] === 0) { zeros++; i0 = i; }
        }
        if ((ones === 1 && zeros === 3) || (ones === 3 && zeros === 1)) {
            const i = ones === 1 ? i1 : i0;
            edgeAt(s, CORNER_V[i] === 1 ? 1 : 0, u, _ea); const a = _ea[0], au = _ea[1];   // along u, through that corner
            edgeAt(s, CORNER_U[i] === 1 ? 3 : 2, v, _ea); const b = _ea[0], bv = _ea[1];   // along v
            if (ones === 1) { out[0] = a * b; out[1] = au * b; out[2] = a * bv; }
            else            { out[0] = 1 - (1 - a) * (1 - b); out[1] = au * (1 - b); out[2] = (1 - a) * bv; }
            if (out[0] < 0) out[0] = 0; else if (out[0] > 1) out[0] = 1;
            return;
        }
    }

    edgeAt(s, 0, u, _ea, shading, crest); const c0 = _ea[0], c0u = _ea[1];
    edgeAt(s, 1, u, _ea, shading, crest); const c1 = _ea[0], c1u = _ea[1];
    edgeAt(s, 2, v, _ea, shading, crest); const d0 = _ea[0], d0v = _ea[1];
    edgeAt(s, 3, v, _ea, shading, crest); const d1 = _ea[0], d1v = _ea[1];

    const Su = u * u * (3 - 2 * u), Sv = v * v * (3 - 2 * v);
    const dSu = 6 * u * (1 - u),    dSv = 6 * v * (1 - v);
    let h = (1 - Sv) * c0 + Sv * c1 + (1 - Su) * d0 + Su * d1
          - ((1 - Su) * (1 - Sv) * c[0] + Su * (1 - Sv) * c[1] + Su * Sv * c[2] + (1 - Su) * Sv * c[3]);
    let hu = (1 - Sv) * c0u + Sv * c1u + dSu * (d1 - d0)
           - dSu * ((1 - Sv) * (c[1] - c[0]) + Sv * (c[2] - c[3]));
    let hv = dSv * (c1 - c0) + (1 - Su) * d0v + Su * d1v
           - dSv * ((1 - Su) * (c[3] - c[0]) + Su * (c[2] - c[1]));

    if (crest && h < 1) {
        // SMOOTH_CREST over the plain patch (or up to the top of the block: see
        // riseOf). On a linked side this is exactly that side's hump (edgeAt).
        crestAdd(s, h, hu, hv, u, v, _cr);
        h += _cr[0]; hu += _cr[1]; hv += _cr[2];
    }
    const lo = Math.min(0, c[0], c[1], c[2], c[3]), hi = Math.max(1, c[0], c[1], c[2], c[3]);
    out[0] = h < lo ? lo : h > hi ? hi : h;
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
 * sheet — see describeVoxel).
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
            diag[j * nu + i] = Math.abs(h[k] - h[k + w + 1]) <= Math.abs(h[k + 1] - h[k + w]) ? 0 : 1;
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

/**
 * Does a grid, over the rectangle [u0,u1]×[v0,v1] of the voxel, go above
 * `lim` somewhere (wantMax) — or below it? The same answer as comparing
 * gridExtent with `lim`, but a cell none of whose corners passes the line is
 * skipped (its triangles are planar: none of it can), and the first triangle
 * that passes it ends the search.
 */
export function gridExceeds(g, u0, v0, u1, v1, wantMax, lim) {
    const us = g.us, vs = g.vs, nu = us.length - 1, w = nu + 1, h = g.h;
    const i0 = cellOf(us, u0), i1 = cellOf(us, u1);
    const j0 = cellOf(vs, v0), j1 = cellOf(vs, v1);
    for (let j = j0; j <= j1; j++) {
        const va = vs[j], vb = vs[j + 1];
        for (let i = i0; i <= i1; i++) {
            const k = j * w + i;
            const h00 = h[k], h10 = h[k + 1], h01 = h[k + w], h11 = h[k + w + 1];
            if (wantMax ? Math.max(h00, h10, h01, h11) <= lim : Math.min(h00, h10, h01, h11) >= lim) continue;
            const ua = us[i], ub = us[i + 1];
            let best = lim;
            if (g.diag[j * nu + i] === 0) {
                best = triExtent(ua, h00, va, ub, h10, va, ub, h11, vb, u0, v0, u1, v1, wantMax, best);
                best = triExtent(ua, h00, va, ub, h11, vb, ua, h01, vb, u0, v0, u1, v1, wantMax, best);
            } else {
                best = triExtent(ua, h00, va, ub, h10, va, ua, h01, vb, u0, v0, u1, v1, wantMax, best);
                best = triExtent(ub, h10, va, ub, h11, vb, ua, h01, vb, u0, v0, u1, v1, wantMax, best);
            }
            if (wantMax ? best > lim : best < lim) return true;
        }
    }
    return false;
}

// ── Main-thread collider ─────────────────────────────────────────────────────

const EPS = 1e-5;

// The two surfaces of a voxel that is whole on that side.
const FULL_TOP = Object.freeze({ us: SMOOTH_SAMPLES[0], vs: SMOOTH_SAMPLES[0], h: new Float64Array([1, 1, 1, 1]), diag: new Uint8Array(1), n: null });
const FULL_BOT = Object.freeze({ us: SMOOTH_SAMPLES[0], vs: SMOOTH_SAMPLES[0], h: new Float64Array(4), diag: new Uint8Array(1), n: null });

// Most chunks the collider keeps shapes for at once before starting over.
const MAX_TILES = 96;

/** The highest (wantMax) or lowest height a grid has. */
function gridLimit(g, wantMax) {
    const h = g.h;
    let best = h[0];
    for (let i = 1; i < h.length; i++) if (wantMax ? h[i] > best : h[i] < best) best = h[i];
    return best;
}

/**
 * The volume under a grid within its own block: each triangle's heights held
 * to [0, 1], times its area (exact for the triangles as they are drawn,
 * where none crosses 0 or 1; close where one does).
 */
export function gridVolume(g) {
    const us = g.us, vs = g.vs, nu = us.length - 1, nv = vs.length - 1, w = nu + 1, h = g.h;
    const c = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
    let vol = 0;
    for (let j = 0; j < nv; j++) {
        for (let i = 0; i < nu; i++) {
            const k = j * w + i, a = (us[i + 1] - us[i]) * (vs[j + 1] - vs[j]);
            // Either split of a cell into two triangles has the same volume
            // under it but for the fold: take each triangle as drawn.
            const h00 = c(h[k]), h10 = c(h[k + 1]), h01 = c(h[k + w]), h11 = c(h[k + w + 1]);
            vol += g.diag[j * nu + i] === 0
                ? a * ((h00 + h10 + h11) + (h00 + h11 + h01)) / 6
                : a * ((h00 + h10 + h01) + (h10 + h11 + h01)) / 6;
        }
    }
    return vol;
}

/** A grid moved up (or down) by d, split the same way: the surface of the voxel d over (under) this one. */
function shiftGrid(g, d) {
    const h = new Float64Array(g.h.length);
    for (let i = 0; i < h.length; i++) h[i] = g.h[i] + d;
    return { us: g.us, vs: g.vs, h, diag: g.diag, n: null, shifted: d };
}

/**
 * Collision against smooth terrain, for the player and mobs.
 *
 * Reads the live WorldState. Shapes and what they are worked out from are
 * cached chunk by chunk, and a change to the world (a block edit, a chunk
 * loading or unloading — WorldState.changeLog) drops the cache for that chunk
 * and the eight round it: nothing reads further than a column away. A cached
 * shape is therefore never stale, and chunks streaming in at the edge of the
 * world cost nothing where the player and the mobs are standing. (A world
 * that keeps no log is watched through its editVersion, and any change drops
 * everything.)
 */
export class SmoothTerrain {
    /** @param {number} [gentle]  the world's gentle-ground radius (gentleRadius) */
    constructor(worldState, blockRegistry, gentle = GENTLE_DEFAULT) {
        this.world = worldState;
        this.kind  = buildKindTable(blockRegistry);
        const get  = (x, y, z) => this._block(x, y, z);
        this._field   = new SmoothField(this.kind, get, false, null, gentle);
        this._flipped = new SmoothField(this.kind, get, true, null, gentle);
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

    /**
     * Catch up with the world: drop what its changes since last time could
     * have touched. Only the changes that can change a shape, where the world
     * keeps a log of those (WorldState.shapeLog: a block of one kind becoming
     * another — water coming and going is none).
     */
    _sync() {
        const w = this.world, shapes = w.shapeLog !== undefined;
        const ver = (shapes ? w.shapeVersion : w.editVersion) ?? 0;
        if (ver === this._ver) return;
        this._ver = ver;
        const log = shapes ? w.shapeLog : w.changeLog, seq = shapes ? w.shapeSeq : w.changeSeq;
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
     * full cube: { top, bot } — grids of in-voxel heights (surfaceGrid). Both
     * are inside the voxel (rule 1), so no voxel's shape reaches into another.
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
        const s = this._scratch, kind = this.kind;
        const up = kind[this._block(x, y + 1, z)], down = kind[this._block(x, y - 1, z)];
        let top = null, bot = null;
        if (describeVoxel(this._field, this._flipped, x, y, z, s)) {
            top = up === KIND_EMPTY ? surfaceGrid(s.top, false) : FULL_TOP;
            bot = surfaceGrid(s.bot, true, false, top === FULL_TOP ? null : top);
        }
        // A top can come down into the ground under it: half a block on a
        // slope that climbs in x and in z at once (see "Half corners"), and up
        // to SMOOTH_DEEP − 1 blocks on steep ground (see "Steep ground"). Then
        // this voxel, under that top, is cut by its surface: that is its top,
        // j blocks up. (Only where the column is ground from under the cut to
        // the top: so this voxel and the one under it are Mesh, and the top's
        // own shape never asks for this voxel's.)
        if (up === KIND_MESH && down === KIND_MESH) {
            for (let j = 1; j < SMOOTH_DEEP; j++) {
                const k = kind[this._block(x, y + j + 1, z)];
                if (k === KIND_MESH) continue;
                if (k === KIND_EMPTY) {
                    const over = this.shapeAt(x, y + j, z);
                    if (over && gridLimit(over.top, false) < 1 - j) { top = shiftGrid(over.top, j); bot ??= FULL_BOT; }
                }
                break;
            }
        }
        if (down === KIND_MESH && up === KIND_MESH && kind[this._block(x, y - 2, z)] === KIND_EMPTY) {
            const under = this.shapeAt(x, y - 1, z);
            if (under && gridLimit(under.bot, true) > 1) { bot = shiftGrid(under.bot, -1); top ??= FULL_TOP; }
        }
        if (top === null) return null;
        // The highest and lowest each surface goes anywhere in the voxel: what
        // most collision tests need to know, without clipping a triangle (cellBlocks).
        return { top, bot, tHi: gridLimit(top, true), tLo: gridLimit(top, false), bHi: gridLimit(bot, true), bLo: gridLimit(bot, false) };
    }

    /**
     * Does the AABB [x0,x1]×[y0,y1]×[z0,z1] (world space) intersect the Mesh
     * voxel at (bx, by, bz)? Uses the highest point of the top surface and the
     * lowest point of the bottom surface under the box's footprint, which is
     * exact for terrain (a single surface over solid ground). The box may be
     * above or below the voxel: ground on a slope that climbs in x and z at
     * once reaches half a block over or under its block (see "Half corners").
     */
    cellBlocks(bx, by, bz, x0, y0, z0, x1, y1, z1) {
        const shape = this.shapeAt(bx, by, bz);
        if (!shape) return by + 1 > y0 && by <= y1;
        const u0 = Math.max(0, x0 - bx), u1 = Math.min(1, x1 - bx);
        const v0 = Math.max(0, z0 - bz), v1 = Math.min(1, z1 - bz);
        if (u0 > u1 || v0 > v1) return false;
        // The top's highest point under the box above the box's bottom, and the
        // bottom's lowest below its top — as exactly as ever, but asked only
        // as far as needed: the whole surface above or below the line answers
        // at once (most of the time: a body standing on the ground, the voxels
        // round its feet), and otherwise the first triangle over the line does
        // (gridExceeds). Every frame a body on the ground tests a dozen of
        // these voxels several times over, and each clipped every triangle.
        const lim = y0 - by + EPS;
        if (!(shape.tHi > lim)) return false;
        if (!(shape.tLo > lim) && !gridExceeds(shape.top, u0, v0, u1, v1, true, lim)) return false;
        const limB = y1 - by - EPS;
        if (!(shape.bLo < limB)) return false;
        return shape.bHi < limB || gridExceeds(shape.bot, u0, v0, u1, v1, false, limB);
    }

    /**
     * Height (0 … 1) of the surface at the middle of the Mesh voxel (bx, by,
     * bz): 1 for a full cube. What the mesher's topHeight gives — a plant on
     * the ground is drawn standing at this height, and is met there.
     */
    topAt(bx, by, bz) {
        const shape = this.shapeAt(bx, by, bz);
        return shape ? gridHeightAt(shape.top, 0.5, 0.5) : 1;
    }

    /**
     * How much of its block the Mesh voxel (bx, by, bz) fills, 0 … 1: the
     * ground between its bottom and its top surface, as they are drawn (only
     * what is inside its own block). 1 for a full cube.
     */
    fillAt(bx, by, bz) {
        const shape = this.shapeAt(bx, by, bz);
        if (!shape) return 1;
        if (shape.fill === undefined) shape.fill = Math.max(0, gridVolume(shape.top) - gridVolume(shape.bot));
        return shape.fill;
    }

    /**
     * The lower of the two top corners of the Mesh voxel at (bx, by, bz) on
     * its side toward d (0 +x, 1 −x, 2 +z, 3 −z), in its own block (1 for a
     * full cube). An edge curve never leaves the heights of its ends but by a
     * crest's hump, so the ground along that side comes no lower than this:
     * water higher than it can cross that side (WaterSimulator.sideOpen).
     */
    sideLow(bx, by, bz, d) {
        const shape = this.shapeAt(bx, by, bz);
        if (!shape) return 1;
        const g = shape.top, h = g.h, nu = g.us.length - 1, nv = g.vs.length - 1, w = nu + 1;
        const a = d === 1 || d === 3 ? h[0] : d === 0 ? h[nu] : h[nv * w];
        const b = d === 0 || d === 2 ? h[nv * w + nu] : d === 1 ? h[nv * w] : h[nu];
        return Math.min(a, b);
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
     * Is the world-space point, in a voxel that is not ground (air, water, a
     * plant), inside the ground of the voxel under it rising into it (-1), or
     * of a ceiling over it hanging into it (+1)? 0: neither. Only on a slope
     * that climbs in x and in z at once does ground leave its block (see
     * "Half corners").
     */
    pointInRise(x, y, z) {
        const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
        const u = x - bx, v = z - bz, h = y - by, kind = this.kind;
        if (kind[this._block(bx, by - 1, bz)] === KIND_MESH) {
            const s = this.shapeAt(bx, by - 1, bz);
            if (s !== null && h + 1 < gridHeightAt(s.top, u, v)) return -1;
        }
        if (kind[this._block(bx, by + 1, bz)] === KIND_MESH) {
            const s = this.shapeAt(bx, by + 1, bz);
            if (s !== null && h - 1 > gridHeightAt(s.bot, u, v)) return 1;
        }
        return 0;
    }

    /**
     * Whose ground is the point (px, py, pz), met in the Mesh voxel (bx, by,
     * bz)? 0: its own. +j: the top j over it, whose surface comes down into
     * this one there (see "Half corners", "Steep ground"); −1: the one under
     * it, a ceiling rising into it — met on that surface, within a look's
     * step of it.
     */
    ownerAt(bx, by, bz, px, py, pz) {
        const sh = this.shapeAt(bx, by, bz);
        if (sh === null) return 0;
        const u = px - bx, v = pz - bz, h = py - by;
        if (sh.top.shifted > 0 && gridHeightAt(sh.top, u, v) - h < 0.1) return sh.top.shifted;
        if (sh.bot.shifted && h - gridHeightAt(sh.bot, u, v) < 0.1) return -1;
        return 0;
    }

    /** Does ground of the voxel under or over (bx, by, bz) reach into it at all? */
    mayRise(bx, by, bz) {
        const kind = this.kind;
        if (kind[this._block(bx, by - 1, bz)] === KIND_MESH) {
            const s = this.shapeAt(bx, by - 1, bz);
            if (s !== null && s.top !== FULL_TOP && gridLimit(s.top, true) > 1) return true;
        }
        if (kind[this._block(bx, by + 1, bz)] === KIND_MESH) {
            const s = this.shapeAt(bx, by + 1, bz);
            if (s !== null && s.bot !== FULL_BOT && gridLimit(s.bot, false) < 0) return true;
        }
        return false;
    }
}
