/**
 * WaterSimulator — water that is fed by the land's water, and water that is
 * only itself.
 *
 * Three kinds of water (BlockRegistry `fluid`, `loose`):
 *
 *   body water   WATER: the sea, a lake, a river, as the world was made. It
 *                is fed by the whole of its body and by the ground: it never
 *                runs dry, and whatever runs into it joins it. Nothing makes
 *                more of it — not a bucket, not two of it side by side.
 *
 *   fed water    WATER_1 … WATER_7, WATER_FALL: water running out of a body,
 *                a level (eighths deep) or a fall. Every block of it is only
 *                what its neighbours make it, so a stream stands still once it
 *                has run its course and costs nothing:
 *                  • in a closed space under the water's level → 7: a space
 *                    (at most BASIN_MOST blocks, searched along, down and
 *                    back up, never above its own level) that opens onto body
 *                    water standing at least as high, or has level water over
 *                    it, fills — water finds its level through it, as in
 *                    vessels joined at the bottom: a channel dug two deep from
 *                    the sea is the sea's to its surface (_sunk; the user,
 *                    2026-12-08). It used to take a fall at the mouth and a
 *                    stream thinning along the floor
 *                  • water above it (body or fed)            → a fall
 *                  • body water beside it                    → 7: level with it
 *                  • a 7 beside it, in a space at that level that is closed
 *                    (a pit, a channel: at most BASIN_MOST blocks of it, with
 *                    at most BASIN_SPILLS edges it pours over) and opens
 *                    onto the body (its mouth)                → 7: the space fills
 *                    to the body's level, as water finds its own level — a
 *                    channel dug from the sea is the sea's all along. Open
 *                    land is no such space: there it runs as a stream
 *                  • the foot of a fall beside it            → FOOT (6)
 *                  • a stream beside it that runs this way   → its level − 2.
 *                    A stream runs the way the ground falls: toward the
 *                    nearest way down within SEEK blocks (all ways at once
 *                    on level ground with none in sight), thinning by
 *                    LEVEL_LOSS a block, so on the level it is a sheet three
 *                    blocks wide and down a hillside a running stream
 *                  • none of these: it has been cut off, and becomes loose
 *                    water — as much as it was. The water in a stream does
 *                    not vanish when its source is dammed: it runs on.
 *                A fed block only runs sideways where it cannot go down.
 *
 *   loose water  LOOSE_WATER_1 … _8: water with nothing feeding it — a
 *                bucketful (eight eighths), what a cut-off stream leaves.
 *                There is as much of it as there is: it falls (several
 *                blocks a step), runs over an edge before it spreads, evens
 *                out with the water beside it a unit at a time (a puddle
 *                spreads to a film an eighth deep, eight buckets fill a pit
 *                of eight, a pond's surface is level), joins body or fed
 *                water it runs into, and where it is a film THIN eighths
 *                deep or less, it soaks into the ground (DRY_SOIL seconds an
 *                eighth on soil) or dries (DRY_HARD on anything else) —
 *                unless it is raining (`raining`).
 *
 * And what it does to what is in it and what falls on it (the user,
 * 2026-12-02: "more advanced, realistic, and unique"):
 *
 *   currents     running water carries what is in it the way it runs
 *                (`waterCurrent`): a swimmer, a mob, a dropped thing is
 *                pushed downstream by how steeply the stream falls, and a
 *                fall pulls whatever is in it down. Standing water — the sea,
 *                a lake, a pool, a puddle — pushes nothing.
 *   rain         rain collects (`rainOn`): a hollow open to the sky — a hole
 *                dug, a footprint of a pit, a puddle already there — gathers
 *                loose water an eighth at a time while it rains on it, so
 *                after a storm the dips in the ground hold water, which then
 *                soaks away or dries.
 *   climate      films dry faster in hot, dry country and slower in cold, wet
 *                country (`dryRate`, set from the climate at the player).
 *
 * Water in low ground (smooth worlds: `inGround`, set by the game). A voxel
 * of natural ground with nothing over it that fills less than IN_GROUND_FILL
 * (0.6) of its block — the edge of a step on a gentle slope, a bank one wide,
 * a crest — is to the water an open block, which body and fed water can be
 * in, while the ground is still there, inside it (the user, 2026-12-10:
 * "if the terrain does not cover over 60% of the block, water source blocks
 * and the spread water blocks can still exist inside it like it's an empty
 * block, however the terrain still exists inside it. This allows shorter
 * terrain to have water flow over it and make a waterfall"). The water in
 * such ground is kept beside the block (WorldState.getWet / setWet: the
 * block stays the ground), and drawn over the ground (GreedyMesher). And low
 * ground joined through low ground to body water on its level is at that
 * water's level (_wetHead): a lake's surface runs on over a low shore, and
 * over a low bank it spills — a stream over the bank, and a fall beyond it.
 * Water passes between low ground and the block beside it only where the
 * ground along the side between them is under the water's surface
 * (`sideOpen`): a bank whose crest stands over it holds. Loose water —
 * a bucketful, which there is only so much of — still stands on it, as on
 * any ground: what is in the ground is worked out afresh, never saved, and
 * loose water could not be.
 *
 * It works by touch: when a block changes, it and the six round it are looked
 * at on the next step, and whatever changes then is touched in turn. So water
 * moves a block a step, nothing is looked at that nothing happened near, and
 * the sea as the world was made — all body water — costs nothing until
 * someone digs beside it. Films drying are kept in a list of their own.
 *
 * Every game runs this for itself from the same rules, on the changes all of
 * them are told (a block dug, a bucket emptied); what the water then does is
 * not sent (world.js). No Three.js and no DOM.
 */

import { CHUNK_SHIFT, WORLD_MIN_Y, CHUNK_SIZE, CHUNK_SIZE_Y } from './ChunkData.js';
import { FLUID_FALL, FLUID_SOURCE } from './BlockRegistry.js';

export const WATER_STEP = 0.2;      // seconds between steps: water moves five blocks a second
const MAX_PER_STEP = 800;           // blocks looked at in one step; the rest wait for the next
const SEARCH_PER_STEP = 40000;      // … and blocks searched for the spaces under a level (_sunk) in one step

export const LEVEL_LOSS = 2;        // a stream on the level thins by this much a block: 7, 5, 3, 1
export const FOOT = 6;              // the level the foot of a fall spreads with
export const SEEK = 4;              // how far a stream looks along the level for the way down
export const BASIN_MOST = 512;      // the most blocks a space at a body's level has and still fills to it
export const BASIN_SPILLS = 4;      // … and the most edges it may pour over (a channel's end, a notch)
export const IN_GROUND_FILL = 0.6;  // ground filling less of its block than this, with nothing over it, water can be in
const WET_REACH = 12;               // how far through low ground standing water's level is looked for (_wetHead)
const SETTLE_STEPS = 12;            // steps a stream that has come with its chunk waits for the ground round it to fill again
const FALL_MOST = 4;               // how many blocks loose water falls in one step
export const THIN = 2;              // loose water this many eighths deep or less dries
export const DRY_SOIL = 20;         // seconds an eighth of a film takes to soak into soil
export const DRY_HARD = 60;         // … to dry on stone, wood, anything else
const DRY_TICK = 1;                 // seconds between looks at the films
const FILMS_MOST = 40000;           // films kept track of; past that the oldest just dry

// What a block is, to the water.
export const W_NONE = 0, W_BODY = 1, W_FED = 2, W_LOOSE = 3;

// Currents (waterCurrent): how hard running water pushes, m/s for every eighth
// its level falls over a block, and the most it comes to; and how hard a fall
// pulls down.
export const CURRENT_PER_LEVEL = 0.42;
export const CURRENT_MOST = 3.2;
export const FALL_PULL = 4.5;
// Rain (rainOn): the most eighths rain gathers in one hollow.
export const RAIN_MOST = 8;

// What a block is to the currents, for each registry (waterCurrent): the kind and level of water it is.
const _currentTables = new WeakMap();
function currentTables(reg) {
    let t = _currentTables.get(reg);
    if (t) return t;
    t = { lv: new Int8Array(65536).fill(-1), fall: new Uint8Array(65536), fed: new Uint8Array(65536) };
    for (const def of reg.serialize()) {
        const f = def.fluid | 0, l = def.loose | 0;
        if (!f) continue;
        if (l >= 1 && l <= 8) t.lv[def.id] = l;                      // loose: still, but it has a level
        else if (f === FLUID_SOURCE) t.lv[def.id] = 8;               // body water: full, and still
        else if (f === FLUID_FALL) { t.lv[def.id] = 8; t.fall[def.id] = 1; t.fed[def.id] = 1; }
        else { t.lv[def.id] = f; t.fed[def.id] = 1; }
    }
    _currentTables.set(reg, t);
    return t;
}

/** The block at (x, y, z), or the water in it where it is low ground holding some (world.getWet). */
function waterIn(world, t, x, y, z) {
    const id = world.getBlock(x, y, z);
    if (t.lv[id] >= 0 || id === 0 || world.getWet === undefined) return id;
    return world.getWet(x, y, z) || id;
}

/**
 * The current of the water at world (x, y, z): which way and how fast it
 * carries what is in it, m/s, written into `out` { x, y, z } (all 0 where the
 * water stands still, or there is none). Only fed water runs: down the slope
 * of its surface — from each side, the difference of levels — and a fall
 * pulls down. Used for the player (PlayerPhysics), the mobs (MobAI) and
 * things dropped (EntityManager). Water in low ground (world.getWet) runs as
 * any does.
 */
export function waterCurrent(world, reg, x, y, z, out) {
    out.x = 0; out.y = 0; out.z = 0;
    const t = currentTables(reg);
    const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
    const id = waterIn(world, t, bx, by, bz);
    if (!t.fed[id]) return out;
    if (t.fall[id]) { out.y = -FALL_PULL; return out; }
    const here = t.lv[id];
    let gx = 0, gz = 0;
    for (let d = 0; d < 4; d++) {
        const n = waterIn(world, t, bx + DX[d], by, bz + DZ[d]);
        let lv = t.lv[n];
        // Over an edge (open beside it, nothing under that): the water runs that way, as into nothing.
        if (lv < 0) {
            // Not water: only open air with nothing under it to hold water is a way down.
            if (n !== 0) continue;
            const under = world.getBlock(bx + DX[d], by - 1, bz + DZ[d]);
            if (under !== 0 && t.lv[under] < 0) continue;            // ground under it: the edge of the stream
            lv = 0;
        } else if (t.fall[n]) lv = 0;                                 // a fall beside it: the water goes down there
        gx += DX[d] * (lv - here);
        gz += DZ[d] * (lv - here);
    }
    let vx = -gx * CURRENT_PER_LEVEL, vz = -gz * CURRENT_PER_LEVEL;
    const v = Math.hypot(vx, vz);
    if (v > CURRENT_MOST) { vx *= CURRENT_MOST / v; vz *= CURRENT_MOST / v; }
    out.x = vx; out.z = vz;
    return out;
}

const OFF = 2097152;                // 2²¹: world x and z are within ±2,000,000
const key = (x, y, z) => ((x + OFF) * 4194304 + (z + OFF)) * 512 + (y - WORLD_MIN_Y);
const keyX = (k) => Math.floor(Math.floor(k / 512) / 4194304) - OFF;
const keyZ = (k) => (Math.floor(k / 512) % 4194304) - OFF;
const keyY = (k) => (k % 512) + WORLD_MIN_Y;

const DX = [1, -1, 0, 0], DZ = [0, 0, 1, -1];
const OPP = [1, 0, 3, 2];

export class WaterSimulator {
    /**
     * @param {{ getBlock, setBlock, getChunk }} worldState
     * @param {BlockRegistry} blockRegistry
     */
    constructor(worldState, blockRegistry) {
        this.world = worldState;
        // kind[id]: W_NONE, W_BODY, W_FED, W_LOOSE. amt[id]: a fed block's
        // level (1 … 7, FLUID_FALL), a loose block's eighths (1 … 8).
        // open[id]: water may take its place (air, and what water washes away).
        // soil[id]: ground a film soaks into.
        this.kind = new Uint8Array(65536);
        this.amt  = new Uint8Array(65536);
        this.open = new Uint8Array(65536);
        this.soil = new Uint8Array(65536);
        // ground[id]: natural ground, which water can be in where it is low (inGround).
        this.ground = new Uint8Array(65536);
        this.open[0] = 1;
        this.flowId  = new Uint16Array(8);
        this.looseId = new Uint16Array(9);
        this.fallId = 0;
        this.sourceId = 0;
        for (const def of blockRegistry.serialize()) {
            const id = def.id, f = def.fluid | 0, l = def.loose | 0;
            if (def.wash) this.open[id] = 1;
            if ((def.blend | 0) > 12) this.soil[id] = 1;
            if (def.terrainType === 'mesh' && !f) this.ground[id] = 1;
            if (!f) continue;
            if (l >= 1 && l <= 8) {
                this.kind[id] = W_LOOSE; this.amt[id] = l;
                if (!this.looseId[l]) this.looseId[l] = id;
            } else if (f === FLUID_SOURCE) {
                this.kind[id] = W_BODY;
                if (!this.sourceId || def.name === 'WATER') this.sourceId = id;
            } else {
                this.kind[id] = W_FED; this.amt[id] = f;
                if (f === FLUID_FALL) { if (!this.fallId) this.fallId = id; }
                else if (!this.flowId[f]) this.flowId[f] = id;
            }
        }
        // A pack without the flowing blocks has water that stays where it is
        // put; one without loose water has water that goes when it is cut off.
        this.enabled = !!this.sourceId && !!this.fallId && this.flowId.subarray(1).every(Boolean);
        this.looseOk = this.looseId.subarray(1).every(Boolean);

        this._pending = new Set();
        this._t = 0;
        this._dryT = 0;
        this._films = new Map();      // key → seconds a film has stood
        this._got = new Map();        // key → eighths a block was given this step (it waits for the next)
        this._seekMemo = new Map();   // key → the ways a stream there runs, this step
        this._basinMemo = new Map();  // key → { closed, mouth } of the space at a body's level, this step
        this._sunkMemo = new Map();   // key → { closed, mouth } of the space under a level, this step (_sunk)
        this._wetMemo = new Map();    // key → whether standing water's level reaches low ground there, this step (_wetHead)
        this._searched = 0;           // blocks _sunk has searched this step (SEARCH_PER_STEP)
        this._settle = new Map();     // key → the step until which a stream come with its chunk is not cut off
        /**
         * Smooth worlds: (x, y, z) → can water be in the ground there? Natural
         * ground with nothing over it that fills less than IN_GROUND_FILL of
         * its block (the game works it out from the shapes as they are drawn).
         * Asked only of a block that is natural ground. Null: none can
         * (blocky worlds).
         */
        this.inGround = null;
        /**
         * Smooth worlds: (x, y, z, d) → does the ground of the block at (x, y,
         * z) come down under the water's surface somewhere along its side
         * toward DX/DZ[d]? Water crosses between low ground and the block
         * beside it only there: over a bank whose crest stands above the
         * water's surface it does not go, however low the ground either side of
         * the crest is. Null: every side is open.
         */
        this.sideOpen = null;
        /** Water took the place of something it washes away: (x, y, z, id). */
        this.onWash = null;
        /** A block of water changed at (x, y, z): its chunk has to be drawn again. */
        this.onChange = null;
        /** It is raining here: films do not dry. Set by the game. */
        this.raining = false;
        /**
         * How fast films dry here, a multiple of DRY_SOIL / DRY_HARD's pace:
         * more in hot, dry country, less in cold, wet country (set by the game
         * from the climate at the player; 1 by default).
         */
        this.dryRate = 1;
        this.steps = 0;         // steps taken (diagnostics)
    }

    /** How many blocks are waiting to be looked at. */
    get pending() { return this._pending.size; }
    /** How many films are drying. */
    get films() { return this._films.size; }

    /** The block of loose water `n` eighths deep (0: air). */
    looseOf(n) { return n <= 0 ? 0 : this.looseId[Math.min(8, n)]; }

    /** A block changed at (x, y, z): look at it and the six round it on the next step. */
    touch(x, y, z) {
        if (!this.enabled) return;
        const p = this._pending;
        p.add(key(x, y, z));
        p.add(key(x + 1, y, z)); p.add(key(x - 1, y, z));
        p.add(key(x, y + 1, z)); p.add(key(x, y - 1, z));
        p.add(key(x, y, z + 1)); p.add(key(x, y, z - 1));
    }

    /** Kept for what places a source: the same as touch. */
    addSource(x, y, z) { this.touch(x, y, z); }

    /**
     * The ground round (x, y, z) changed (a block put down or dug out, in a
     * smooth world): every block within `r` is looked at on the next step —
     * what the ground can hold water changes with the shapes round an edit —
     * and so is the water in the ground within `far` of it, which may be in
     * ground that can no longer hold it.
     */
    touchNear(x, y, z, r = 1, far = 3) {
        if (!this.enabled) return;
        const p = this._pending;
        for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) for (let dy = -r; dy <= r; dy++) p.add(key(x + dx, y + dy, z + dz));
        if (this.inGround === null) return;
        for (let cx = (x - far) >> CHUNK_SHIFT; cx <= (x + far) >> CHUNK_SHIFT; cx++) {
            for (let cz = (z - far) >> CHUNK_SHIFT; cz <= (z + far) >> CHUNK_SHIFT; cz++) {
                const wet = this.world.getChunk(cx, cz)?.wet;
                if (!wet) continue;
                for (const i of wet.keys()) {
                    const lx = i % CHUNK_SIZE, ly = ((i - lx) / CHUNK_SIZE) % CHUNK_SIZE_Y, lz = Math.floor(i / (CHUNK_SIZE * CHUNK_SIZE_Y));
                    const wx = (cx << CHUNK_SHIFT) + lx, wy = ly + WORLD_MIN_Y, wz = (cz << CHUNK_SHIFT) + lz;
                    if (Math.abs(wx - x) <= far && Math.abs(wy - y) <= far && Math.abs(wz - z) <= far) p.add(key(wx, wy, wz));
                }
            }
        }
    }

    /**
     * A chunk has come (generated, or read from the save): water in it that
     * was on its way when it was last here goes on from where it was, and its
     * films dry on. Water in the ground is never saved: a stream that comes
     * with its chunk waits SETTLE_STEPS before it counts as cut off, and the
     * low ground round it is filled again meanwhile (_wake) — only round one
     * that would be cut off: the water the generator made is at rest as it is,
     * and stays so (low ground it could pour over is not looked at until
     * something changes there).
     */
    scanChunk(chunk, cx, cz) {
        const kind = this.kind;
        if (!this.enabled || !chunk?.paletteHas?.((id) => kind[id] === W_FED || kind[id] === W_LOOSE)) return;
        const lo = Math.max(0, chunk.minFilledY | 0), hi = Math.min(CHUNK_SIZE_Y - 1, chunk.maxFilledY | 0);
        const deadline = this.steps + SETTLE_STEPS, ground = this.inGround !== null;
        for (let lz = 0; lz < CHUNK_SIZE; lz++) for (let ly = lo; ly <= hi; ly++) for (let lx = 0; lx < CHUNK_SIZE; lx++) {
            const id = chunk.getVoxel(lx, ly, lz), k = kind[id];
            if (k !== W_FED && k !== W_LOOSE) continue;
            const x = (cx << CHUNK_SHIFT) + lx, y = ly + WORLD_MIN_Y, z = (cz << CHUNK_SHIFT) + lz;
            const kk = key(x, y, z);
            this._pending.add(kk);
            if (ground && k === W_FED) this._settle.set(kk, deadline);
            if (k === W_LOOSE && this.amt[id] <= THIN && !this._films.has(kk) && this._films.size < FILMS_MOST) this._films.set(kk, 0);
        }
    }

    /**
     * A stream come with its chunk that would be cut off (or low ground, empty,
     * on the way to it): the low ground round it — beside it, over it, under
     * it — may have held the water that fed it, which was not saved. It is
     * looked at again, and given until `until` too, so the search goes on
     * through low ground a block a step. (_settle keeps what has been woken.)
     */
    _wake(x, y, z, until) {
        for (let d = 0; d < 6; d++) {
            const nx = d < 4 ? x + DX[d] : x, ny = d === 4 ? y - 1 : d === 5 ? y + 1 : y, nz = d < 4 ? z + DZ[d] : z;
            const nk = key(nx, ny, nz);
            if (this._settle.has(nk) || !this._isIn(nx, ny, nz)) continue;
            this._settle.set(nk, until);
            this._pending.add(nk);
        }
    }

    /** Call every frame. */
    tick(dt) {
        if (!this.enabled) return;
        this._dryT += dt;
        if (this._dryT >= DRY_TICK) { this._dry(this._dryT); this._dryT = 0; }
        if (this._pending.size === 0) { this._t = 0; return; }
        this._t += dt;
        if (this._t < WATER_STEP) return;
        this._t = Math.min(this._t - WATER_STEP, WATER_STEP);
        this.step();
    }

    /** One step: everything touched since the last is looked at once. */
    step() {
        const cur = this._pending;
        this._pending = new Set();
        this._got.clear();
        this._seekMemo.clear();
        this._basinMemo.clear();
        this._sunkMemo.clear();
        this._wetMemo.clear();
        this._searched = 0;
        this.steps++;
        if (this._settle.size && (this.steps & 31) === 0) for (const [k, d] of this._settle) if (d < this.steps) this._settle.delete(k);
        let n = 0;
        for (const k of cur) {
            if (n++ >= MAX_PER_STEP || this._searched > SEARCH_PER_STEP) { this._pending.add(k); continue; }
            this._update(keyX(k), keyY(k), keyZ(k));
        }
    }

    _loaded(x, z) { return !!this.world.getChunk(x >> CHUNK_SHIFT, z >> CHUNK_SHIFT)?.generated; }
    /**
     * The block at (x, y, z) as the water sees it: low ground that water can
     * be in (inGround) is an open block — the water in it, or AIR. (Loose
     * water, and what only the block itself can say, read _real.)
     */
    _get(x, y, z) {
        const id = this.world.getBlock(x, y, z);
        if (this.ground[id] === 0 || this.inGround === null || !this._lowOpen(x, y, z)) return id;
        return this.world.getWet(x, y, z);
    }
    /**
     * The natural ground at (x, y, z) is low enough for water to be in it
     * (inGround) — and not under body water, which is over it already: the
     * bed of a lake or the sea is no place for more water, and counted as
     * open it would join every hole dug beside the sea to the whole sea floor.
     */
    _lowOpen(x, y, z) { return this.kind[this.world.getBlock(x, y + 1, z)] !== W_BODY && this.inGround(x, y, z); }
    /** The block itself at (x, y, z), ground and all. */
    _real(x, y, z) { return this.world.getBlock(x, y, z); }
    /** Is (x, y, z) low ground water can be in? */
    _isIn(x, y, z) {
        return this.inGround !== null && this.ground[this.world.getBlock(x, y, z)] === 1 && this._lowOpen(x, y, z);
    }
    /**
     * Can water pass between (x, y, z) and the block beside it toward d, as
     * far as low ground goes: not where either is low ground whose side
     * between them stands over the water's surface (sideOpen).
     */
    _sideOk(x, y, z, d) {
        if (this.sideOpen === null) return true;
        const nx = x + DX[d], nz = z + DZ[d];
        if (this._isIn(x, y, z) && !this.sideOpen(x, y, z, d)) return false;
        if (this._isIn(nx, y, nz) && !this.sideOpen(nx, y, nz, OPP[d])) return false;
        return true;
    }
    /** The block beside (x, y, z) toward d, as the water there sees it (_get) — a wall where the ground between them is not low enough to pass (_sideOk). */
    _nb(x, y, z, d) {
        const nx = x + DX[d], nz = z + DZ[d];
        const id = this._get(nx, y, nz);
        if (this.sideOpen === null || this._sideOk(x, y, z, d)) return id;
        const real = this.world.getBlock(nx, y, nz);
        return this.ground[real] === 1 ? real : this.world.getBlock(x, y, z);
    }

    /** Water stays on it: not water, and nothing water takes the place of (ground, a wall, a fence). */
    _holds(id) { return this.kind[id] === W_NONE && this.open[id] !== 1; }
    /**
     * Does what is at (x, y, z) hold up water over it — what a stream runs on
     * sideways over, rather than going down into? Ground, a wall (_holds); and
     * low ground full to its level with water in it (a 7): the water over it is
     * on that water's surface — the ground a lake's or a stream's level reaches
     * under it. Low ground with nothing in it, or a fall in it, is a way down.
     */
    _stands(x, y, z) {
        const id = this.world.getBlock(x, y, z);
        if (this.ground[id] === 1 && this.inGround !== null && this._lowOpen(x, y, z)) {
            const w = this.world.getWet(x, y, z);
            return this.kind[w] === W_FED && this.amt[w] === 7;
        }
        return this._holds(id);
    }

    /** What the block at (x, y, z) should be, given the blocks round it; and make it so. */
    _update(x, y, z) {
        if (y < WORLD_MIN_Y || y >= WORLD_MIN_Y + CHUNK_SIZE_Y) return;
        // Not beside land that is not here yet: its water would be read as none.
        if (!this._loaded(x, z) || !this._loaded(x + 1, z) || !this._loaded(x - 1, z) || !this._loaded(x, z + 1) || !this._loaded(x, z - 1)) return;

        let id = this.world.getBlock(x, y, z), inG = false;
        if (this.ground[id] === 1 && this.inGround !== null) {
            if (this._lowOpen(x, y, z)) { inG = true; id = this.world.getWet(x, y, z); }
            // Ground that can no longer hold water (built over, or a shape round it changed): what was in it goes.
            else if (this.world.getWet(x, y, z)) { this._putWet(x, y, z, 0); return; }
        }
        const k = this.kind[id];
        if (k === W_BODY) return;                                  // standing water stays
        if (k === W_NONE && this.open[id] !== 1) return;           // something water does not go into

        const f = this._fed(x, y, z, inG);
        if (k === W_LOOSE) {
            const a = this.amt[id];
            // Fed water reaching it takes it in, unless it stands higher than that water would.
            if (f === FLUID_FALL || (f > 0 && f >= a)) { this._put(x, y, z, this._fedId(f), id); return; }
            this._loose(x, y, z, a);
            return;
        }
        if (k === W_FED) {
            const lv = this.amt[id];
            if (f > 0 && this._settle.size) this._settle.delete(key(x, y, z));
            if (f === lv) return;
            if (f > 0) { this._put(x, y, z, this._fedId(f), id); return; }
            // Come with its chunk, it waits a little: the water in the ground that fed it is filling again.
            if (this._settle.size) {
                const kk = key(x, y, z), d = this._settle.get(kk);
                if (d !== undefined) {
                    if (d >= this.steps) { this._wake(x, y, z, d); this._pending.add(kk); return; }
                    this._settle.delete(kk);
                }
            }
            // Cut off: what was there runs on as loose water — a fall as much
            // as a falling sheet holds, or a whole block where it fills a shaft.
            // (In low ground it soaks in: loose water is not kept there.)
            const a = lv === FLUID_FALL ? (this._enclosed(x, y, z) ? 8 : 2) : lv;
            this._put(x, y, z, this.looseOk && !inG ? this.looseOf(a) : 0, id);
            return;
        }
        if (f > 0) this._put(x, y, z, this._fedId(f), id);
        else if (inG && this._settle.size) {
            // Empty low ground woken for a stream that would be cut off: the search goes on through it.
            const d = this._settle.get(key(x, y, z));
            if (d !== undefined && d >= this.steps) this._wake(x, y, z, d);
        }
    }

    _fedId(f) { return f === FLUID_FALL ? this.fallId : this.flowId[f]; }

    /** None of the four blocks beside it is open: it is in a shaft, a pit, a channel. */
    _enclosed(x, y, z) {
        for (let d = 0; d < 4; d++) {
            const nid = this._nb(x, y, z, d);
            if (this.kind[nid] === W_NONE && this.open[nid] === 1) return false;
        }
        return true;
    }

    /**
     * The fed water the block at (x, y, z) would hold, from its neighbours:
     * 0 none, 1 … 7 a level, FLUID_FALL. (See the header.)
     */
    _fed(x, y, z, inG = false) {
        const kind = this.kind, amt = this.amt;
        const above = this._get(x, y + 1, z), ka = kind[above];
        // In a closed space that water stands over, or that opens onto body
        // water standing at least this high: it fills (vessels joined at the
        // bottom). Asked only with water beside it or over it, so the water
        // comes in a block a step from where it is.
        if (this._wetBy(x, y, z, ka)) {
            const s = this._sunk(x, y, z);
            if (s.closed && s.mouth) return 7;
        }
        // Low ground joined to standing water on its level: the water's surface runs on over it.
        if (inG && this._wetHead(x, y, z)) return 7;
        if (ka === W_BODY || ka === W_FED) return FLUID_FALL;
        let best = 0, head = false;
        for (let d = 0; d < 4; d++) {
            const nx = x + DX[d], nz = z + DZ[d];
            const nid = this._nb(x, y, z, d), kn = kind[nid];
            if (kn === W_BODY) return 7;
            if (kn !== W_FED) continue;
            // A fed block runs on sideways only where it cannot go down.
            if (!this._stands(nx, y - 1, nz)) continue;
            const nl = amt[nid];
            if (nl === FLUID_FALL) { if (FOOT > best) best = FOOT; continue; }
            // A 7 feeds only while it is fed itself: beside its body, or in a
            // space that opens onto it (else a pond cut off would feed itself).
            if (nl === 7 && !this._seven(nx, y, nz)) continue;
            if (nl === 7) head = true;
            if ((this._seek(nx, y, nz) & (1 << OPP[d])) === 0) continue;
            const c = nl - LEVEL_LOSS;
            if (c > best) best = c;
        }
        if (head && best < 7) {
            const b = this._basin(x, y, z);
            if (b.closed && b.mouth) return 7;
        }
        return best;
    }

    /**
     * Is the 7 at (x, y, z) fed: body water beside it, or in a space at the
     * body's level that opens onto it — or, in low ground, standing water's
     * level reaching it through the low ground (_wetHead)?
     */
    _seven(x, y, z) {
        for (let d = 0; d < 4; d++) if (this.kind[this._nb(x, y, z, d)] === W_BODY) return true;
        if (this._isIn(x, y, z) && this._wetHead(x, y, z)) return true;
        const b = this._basin(x, y, z);
        if (b.closed && b.mouth) return true;
        const s = this._sunk(x, y, z);
        return s.closed && s.mouth;
    }

    /**
     * Low ground (x, y, z) water can be in (inGround): is it joined, through
     * low ground on its level (at most WET_REACH blocks away), to
     * body water there? Then its water is at that water's level: a lake's surface runs on
     * over a shore lower than it, and over a bank lower than it, to wherever
     * the ground comes up out of it — or spills beyond. (A stream thinning as
     * it spreads, as it does over open land, would let the lake's surface down
     * over every low shore.) The level goes on only through ground that holds
     * it: low ground where the water would run off over an edge (_spills) is
     * at the level itself, and the water pours from it, but the level goes no
     * further that way — down the outside of a bank it would run, not stand.
     * What one search learns of the other ground it passed is kept for the
     * step, but only what that ground's own search would say: an answer that
     * hung on which block was asked first changed from step to step as the
     * order did, and set water in low ground flickering for good.
     */
    _wetHead(x, y, z) {
        const k0 = key(x, y, z);
        const memo = this._wetMemo.get(k0);
        if (memo !== undefined) return memo;
        const kind = this.kind;
        const qx = [x], qz = [z], qd = [0], seen = [k0];
        const visited = new Set(seen);
        let found = -1, cut = false;
        for (let i = 0; i < qx.length && found < 0; i++) {
            const cx = qx[i], cz = qz[i];
            for (let d = 0; d < 4; d++) {
                const nx = cx + DX[d], nz = cz + DZ[d];
                if (!this._loaded(nx, nz)) { cut = true; continue; }
                const nk = key(nx, y, nz);
                if (visited.has(nk)) continue;
                if (!this._sideOk(cx, y, cz, d)) continue;               // the ground between stands over the water
                const real = this.world.getBlock(nx, y, nz);
                if (kind[real] === W_BODY) { found = qd[i]; break; }   // (breadth first: the nearest)
                if (kind[real] !== W_NONE) continue;
                if (qd[i] + 1 > WET_REACH) { cut = true; continue; }
                if (!this._isIn(nx, y, nz)) continue;
                visited.add(nk);
                if (this._spills(nx, y, nz)) continue;                  // the level pours from it: it goes no further
                seen.push(nk);
                qx.push(nx); qz.push(nz); qd.push(qd[i] + 1);
            }
        }
        this._wetMemo.set(k0, found >= 0);
        if (found >= 0) {
            // Ground passed d blocks from here is at most d + found from the water, through
            // here — unless the level pours from here, and its way does not come through.
            if (!this._spills(x, y, z)) for (let j = 1; j < seen.length; j++) if (qd[j] + found <= WET_REACH) this._wetMemo.set(seen[j], true);
        } else if (!cut) {
            // Every block that could be joined to it was looked at, and none was by the water:
            // the ground passed is joined to no more than this.
            for (let j = 1; j < seen.length; j++) this._wetMemo.set(seen[j], false);
        }
        return found >= 0;
    }

    /**
     * Would water in the low ground at (x, y, z) run off over an edge: is a
     * block beside it, the ground between them low enough, open — not ground,
     * a wall or body water — with nothing under it that holds water up (open,
     * or low ground)? Asked of the blocks themselves, not of the water moving
     * about them: what it says must not change as streams come and go, or the
     * level it decides would flicker with them. (Likewise only body water
     * gives the level, never a stream's 7: one fed through this same ground
     * made it 7, which made the stream 7, and loose water landing on either
     * set the two flickering on a mountainside for good.)
     */
    _spills(x, y, z) {
        for (let d = 0; d < 4; d++) {
            const nx = x + DX[d], nz = z + DZ[d];
            if (!this._loaded(nx, nz) || !this._sideOk(x, y, z, d)) continue;
            const n = this.world.getBlock(nx, y, nz), kn = this.kind[n];
            if (kn === W_BODY || this.ground[n] === 1 || (kn === W_NONE && this.open[n] !== 1)) continue;
            const b = this.world.getBlock(nx, y - 1, nz), kb = this.kind[b];
            if (kb === W_BODY) continue;
            if (this.ground[b] === 1 ? this._isIn(nx, y - 1, nz) : !(kb === W_NONE && this.open[b] !== 1)) return true;
        }
        return false;
    }

    /** Water beside (x, y, z), over it or under it. */
    _wetBy(x, y, z, ka) {
        if (ka !== W_NONE || this.kind[this._get(x, y - 1, z)] !== W_NONE) return true;
        for (let d = 0; d < 4; d++) if (this.kind[this._nb(x, y, z, d)] !== W_NONE) return true;
        return false;
    }

    /**
     * The space under level y that (x, y, z) is in: the blocks water could be
     * in (low ground among them: inGround), joined side to side, down and up
     * — never above y. { closed: it
     * has at most BASIN_MOST blocks and all the land round it is here, mouth:
     * body water beside it stands at least as high as y, or level water (body
     * water, a 7) lies over its top }. Water finds its level through such a
     * space, as in vessels joined at the bottom. Worked out once a step for
     * the blocks of its top level.
     */
    _sunk(x, y, z) {
        const k0 = key(x, y, z);
        const memo = this._sunkMemo.get(k0);
        if (memo) return memo;
        const res = { closed: true, mouth: false };
        const kind = this.kind;
        const qx = [x], qy = [y], qz = [z], top = [k0];
        const seen = new Set([k0]);
        for (let i = 0; i < qx.length && res.closed; i++) {
            const cx = qx[i], cy = qy[i], cz = qz[i];
            if (!this._loaded(cx, cz)) { res.closed = false; break; }
            if (cy === y) {
                const up = this._get(cx, y + 1, cz), ku = kind[up];
                if (ku === W_BODY || (ku === W_FED && this.amt[up] === 7)) res.mouth = true;
            }
            for (let d = 0; d < 6; d++) {
                let nx = cx, ny = cy, nz = cz;
                if (d < 4) { nx += DX[d]; nz += DZ[d]; }
                else if (d === 4) ny--;
                else if (cy < y) ny++;
                else continue;
                const nid = d < 4 ? this._nb(cx, cy, cz, d) : this._get(nx, ny, nz), kn = kind[nid];
                if (kn === W_BODY) {
                    // Its mouth: body water beside it whose water stands as high as y.
                    if (d < 4 && kind[this._get(nx, y, nz)] === W_BODY) res.mouth = true;
                    continue;
                }
                const nk = key(nx, ny, nz);
                if (seen.has(nk)) continue;
                if (!this._room(nid)) continue;
                if (seen.size >= BASIN_MOST) { res.closed = false; break; }
                seen.add(nk); qx.push(nx); qy.push(ny); qz.push(nz);
                if (ny === y) top.push(nk);
            }
        }
        // Every block of its top level would find the same space.
        for (const k of top) this._sunkMemo.set(k, res);
        this._searched += seen.size;
        return res;
    }

    /** A block water at this level can be in: open, or water that is not body water. */
    _room(id) { const k = this.kind[id]; return k === W_FED || k === W_LOOSE || (k === W_NONE && this.open[id] === 1); }

    /**
     * The space on level y that (x, y, z) is in — the blocks water at that
     * level could be in, joined side to side (an edge it would fall from is in
     * it, but the space does not go on past one) — { closed: it has at most
     * BASIN_MOST blocks and all the land round it is here, mouth: body water
     * lies beside it }. Worked out once a step for every block of the space.
     */
    _basin(x, y, z) {
        const k0 = key(x, y, z);
        const memo = this._basinMemo.get(k0);
        if (memo) return memo;
        const res = { closed: true, mouth: false };
        const queue = [x, z], spread = [];
        const visited = new Set([k0]);
        let spills = 0;
        for (let qi = 0; qi < queue.length; qi += 2) {
            const cx = queue[qi], cz = queue[qi + 1];
            if (!this._loaded(cx, cz)) { res.closed = false; break; }
            // An edge water falls from is in the space; it goes no further from
            // there. A space with edges all round (a hilltop, open land on a
            // ledge) is no basin: only one closed but for a few outlets is.
            if (qi > 0 && !this._stands(cx, y - 1, cz)) {
                if (++spills > BASIN_SPILLS) { res.closed = false; break; }
                continue;
            }
            spread.push(key(cx, y, cz));
            for (let d = 0; d < 4; d++) {
                const nx = cx + DX[d], nz = cz + DZ[d];
                const nid = this._nb(cx, y, cz, d);
                if (this.kind[nid] === W_BODY) { res.mouth = true; continue; }
                if (!this._room(nid)) continue;
                const nk = key(nx, y, nz);
                if (visited.has(nk)) continue;
                if (visited.size >= BASIN_MOST) { res.closed = false; break; }
                visited.add(nk); queue.push(nx, nz);
            }
            if (!res.closed) break;
        }
        // Every block the space spread from would find the same space — unless
        // the search began on an edge, which may join two spaces.
        if (this._stands(x, y - 1, z)) for (const s of spread) this._basinMemo.set(s, res);
        else this._basinMemo.set(k0, res);
        return res;
    }

    /**
     * The ways (a bit each, DX/DZ order) a stream at (x, y, z), on ground that
     * holds it, runs: toward the nearest way down within SEEK blocks along the
     * level — every first step of a shortest way there — or every way, with
     * none in sight.
     */
    _seek(x, y, z) {
        const k0 = key(x, y, z);
        const memo = this._seekMemo.get(k0);
        if (memo !== undefined) return memo;
        let frontier = [], mask = 0;
        const first = new Map();
        first.set(k0, 0);
        for (let d = 0; d < 4; d++) {
            const nx = x + DX[d], nz = z + DZ[d];
            if (!this._room(this._nb(x, y, z, d))) continue;
            const nk = key(nx, y, nz);
            first.set(nk, 1 << d);
            if (!this._stands(nx, y - 1, nz)) mask |= 1 << d;
            else frontier.push(nx, nz, 1 << d);
        }
        for (let dist = 2; mask === 0 && dist <= SEEK && frontier.length; dist++) {
            const next = [];
            const at = new Map();     // key → index in next, so ways reaching a block together are merged
            for (let i = 0; i < frontier.length; i += 3) {
                const cx = frontier[i], cz = frontier[i + 1], ways = frontier[i + 2];
                for (let d = 0; d < 4; d++) {
                    const nx = cx + DX[d], nz = cz + DZ[d], nk = key(nx, y, nz);
                    if (first.has(nk) && !at.has(nk)) continue;
                    if (!this._room(this._nb(cx, y, cz, d))) continue;
                    if (!this._stands(nx, y - 1, nz)) { mask |= ways; continue; }
                    if (at.has(nk)) { next[at.get(nk) + 2] |= ways; continue; }
                    first.set(nk, ways);
                    at.set(nk, next.length);
                    next.push(nx, nz, ways);
                }
            }
            frontier = next;
        }
        const res = mask === 0 ? 15 : mask;
        this._seekMemo.set(k0, res);
        return res;
    }

    /**
     * How a neighbour looks to loose water beside it, as eighths of water
     * standing there: what it holds; an open block it would fall on from (an
     * edge) as a whole block lower — water runs over an edge, nearly all of
     * it, before it spreads on the level; a fall and body water count as
     * full. NaN: water does not go there.
     */
    _level(nid, below) {
        const k = this.kind[nid];
        if (k === W_LOOSE) return this.amt[nid];
        if (k === W_FED) return this.amt[nid] === FLUID_FALL ? 8 : this.amt[nid];
        if (k === W_BODY) return 8;
        if (this.open[nid] !== 1) return NaN;
        return this._takes(below) ? -8 : 0;
    }

    /** Can water come down into a block of this: open, loose or fed with room, or body water (it joins it)? */
    _takes(id) {
        const k = this.kind[id];
        if (k === W_NONE) return this.open[id] === 1;
        if (k === W_BODY) return true;
        return (k === W_FED ? (this.amt[id] === FLUID_FALL ? 8 : this.amt[id]) : this.amt[id]) < 8;
    }

    /** Give `n` eighths to the block at (x, y, z), which holds `id` (open, loose, fed, body). */
    _give(x, y, z, id, n) {
        const k = this.kind[id];
        if (k === W_BODY) return;                                  // it joins the body
        const had = k === W_LOOSE ? this.amt[id] : k === W_FED ? (this.amt[id] === FLUID_FALL ? 8 : this.amt[id]) : 0;
        this._put(x, y, z, this.looseOf(Math.min(8, had + n)), id);
        const kk = key(x, y, z);
        this._got.set(kk, (this._got.get(kk) ?? 0) + n);
    }

    /** Loose water at (x, y, z), `a` eighths of it: down if it can, then evened out with the blocks beside it. */
    _loose(x, y, z, a) {
        const kk = key(x, y, z);
        let avail = a - (this._got.get(kk) ?? 0);       // what came this step waits for the next
        if (avail <= 0) return;
        let left = a;

        // Down: as much as there is room for. Over open air it falls as a
        // slug, several blocks a step, to just above what it lands on.
        const bid = this._real(x, y - 1, z);
        if (this._takes(bid)) {
            if (this.kind[bid] === W_NONE) {
                let ty = y - 1;
                for (let i = 1; i < FALL_MOST; i++) {
                    const id2 = this._real(x, ty - 1, z);
                    if (this.kind[id2] !== W_NONE || this.open[id2] !== 1 || ty - 1 < WORLD_MIN_Y) break;
                    ty--;
                }
                this._give(x, ty, z, this._real(x, ty, z), avail);
                left -= avail; avail = 0;
            } else if (this.kind[bid] === W_BODY) {
                left -= avail; avail = 0;                    // into the lake: it is the lake's now
            } else {
                const room = 8 - this._level(bid, 0);
                const m = Math.min(room, avail);
                if (m > 0) { this._give(x, y - 1, z, bid, m); left -= m; avail -= m; }
            }
        }

        // Sideways: a unit at a time to the lowest beside it while it stands
        // two or more higher — an edge it would fall from counts as lowest.
        if (avail > 0) {
            const lv = [NaN, NaN, NaN, NaN], ids = [0, 0, 0, 0], gave = [0, 0, 0, 0];
            for (let d = 0; d < 4; d++) {
                const nx = x + DX[d], nz = z + DZ[d];
                ids[d] = this._real(nx, y, nz);
                lv[d] = this._level(ids[d], this._real(nx, y - 1, nz));
            }
            // Ties go round by place and step, so a puddle spreads evenly in time.
            const start = (this.steps + x * 3 + z * 5) & 3;
            while (avail > 0) {
                let bd = -1;
                for (let i = 0; i < 4; i++) {
                    const d = (start + i) & 3;
                    if (lv[d] !== lv[d]) continue;
                    if (bd < 0 || lv[d] < lv[bd]) bd = d;
                }
                if (bd < 0 || left - lv[bd] < 2) break;
                lv[bd]++; gave[bd]++; left--; avail--;
            }
            for (let d = 0; d < 4; d++) if (gave[d] > 0) this._give(x + DX[d], y, z + DZ[d], ids[d], gave[d]);
        }

        if (left !== a) this._put(x, y, z, this.looseOf(left), this.looseOf(a));
    }

    /** Make the block at (x, y, z) `to` (it was `from`). */
    _put(x, y, z, to, from) {
        if (to === from) return;
        // Low ground keeps its block; the water is in it.
        if (this.inGround !== null && this.ground[this.world.getBlock(x, y, z)] === 1) { this._putWet(x, y, z, to); return; }
        if (from !== 0 && this.kind[from] === W_NONE) this.onWash?.(x, y, z, from);   // a torch, a flower: gone
        this.world.setBlock(x, y, z, to);
        // (A world with no onEdit of its own — a test's — is touched here.)
        if (!this.world.onEdit) this.touch(x, y, z);
        this.onChange?.(x, y, z);
        const kk = key(x, y, z);
        if (this.kind[to] === W_LOOSE && this.amt[to] <= THIN) {
            if (!this._films.has(kk) && this._films.size < FILMS_MOST) this._films.set(kk, 0);
        } else if (this._films.size) this._films.delete(kk);
    }

    /** Make the water in the low ground at (x, y, z) `to` (none for loose water: it is not kept there — it soaks in). */
    _putWet(x, y, z, to) {
        const v = this.kind[to] === W_LOOSE ? 0 : to;
        if (this.world.getWet(x, y, z) === v) return;
        this.world.setWet(x, y, z, v);
        this.touch(x, y, z);                 // (no edit is made: the block is the ground's)
        this.onChange?.(x, y, z);
    }

    /** Films soak in or dry, an eighth at a time (not while it rains on them). */
    _dry(dt) {
        if (this._films.size === 0) return;
        if (this.raining) return;
        for (const [kk, t] of this._films) {
            const x = keyX(kk), y = keyY(kk), z = keyZ(kk);
            if (!this._loaded(x, z)) { this._films.delete(kk); continue; }
            const id = this._real(x, y, z);
            if (this.kind[id] !== W_LOOSE || this.amt[id] > THIN) { this._films.delete(kk); continue; }
            const limit = (this.soil[this._real(x, y - 1, z)] ? DRY_SOIL : DRY_HARD) / Math.max(0.05, this.dryRate);
            const nt = t + dt;
            if (nt < limit) { this._films.set(kk, nt); continue; }
            this._films.set(kk, 0);
            this._put(x, y, z, this.looseOf(this.amt[id] - 1), id);
        }
    }

    /**
     * Time passed by (a night slept through): films dry as far as they would
     * have, an eighth at a time, and what an eighth less leaves runs on.
     */
    dryFor(seconds) {
        if (!this.enabled) return;
        for (let t = 0; t < seconds && this._films.size; t += DRY_SOIL) {
            this._dry(Math.min(DRY_SOIL, seconds - t));
            for (let i = 0; i < 10 && this._pending.size; i++) this.step();
        }
    }

    /**
     * Rain on the column at (x, z), whose highest block open to the sky is at
     * y: an eighth of loose water gathers on it if it is a hollow — the open
     * block over it closed in on all four sides at its level (ground, a wall,
     * water), so what falls there stays — or a puddle already. Returns the
     * block it changes, [x, y, z, id], or null — made at once, or with
     * `apply` false only worked out (world.js makes it as any change to a
     * block, so the other games are told: rain is not the same in two of them).
     * (world.js calls it for a few columns round the player now and then while
     * it rains on them.)
     */
    rainOn(x, y, z, apply = true) {
        if (!this.enabled || !this.looseOk) return null;
        const below = this._real(x, y, z), kb = this.kind[below];
        let ty, had;
        if (kb === W_LOOSE) { ty = y; had = this.amt[below]; }          // a puddle: more of it
        else if (kb === W_NONE && this._holds(below)) {
            ty = y + 1; had = 0;
            if (this._real(x, ty, z) !== 0) return null;
        } else return null;                                             // body or running water: it joins that
        if (had >= RAIN_MOST) return null;
        if (!this._loaded(x + 1, z) || !this._loaded(x - 1, z) || !this._loaded(x, z + 1) || !this._loaded(x, z - 1)) return null;
        for (let d = 0; d < 4; d++) {
            const n = this._real(x + DX[d], ty, z + DZ[d]);
            if (!this._holds(n) && this.kind[n] === W_NONE) return null;   // open beside it: it would run off
        }
        const id = this.looseOf(had + 1);
        if (apply) this._put(x, ty, z, id, had ? below : 0);
        return [x, ty, z, id];
    }

    /** Dry every film at once (tests): returns how many eighths went. */
    dryAll() {
        let n = 0;
        for (const kk of [...this._films.keys()]) {
            const x = keyX(kk), y = keyY(kk), z = keyZ(kk), id = this._real(x, y, z);
            if (this.kind[id] !== W_LOOSE) { this._films.delete(kk); continue; }
            n += this.amt[id];
            this._put(x, y, z, 0, id);
        }
        return n;
    }

    // ── Buckets ──────────────────────────────────────────────────────────────

    /**
     * What a bucket dipped into the water at (x, y, z) takes: null if there is
     * not a bucketful there; else the blocks that change, [x, y, z, id, …] —
     * none for body water's streams, which are no less for it. Body water
     * gives a block of itself (and fills in again from its body, as fed
     * water). Loose water gives eight eighths, the deepest first, from the
     * block and the loose water joined to it on its level within three blocks.
     */
    scoop(x, y, z) {
        let id = this._real(x, y, z);
        if (this.inGround !== null && this.ground[id] === 1) id = this.world.getWet(x, y, z);    // a stream in low ground
        const k = this.kind[id];
        if (k === W_BODY) return [x, y, z, 0];
        if (k === W_FED) return this.amt[id] >= 3 ? [] : null;
        if (k !== W_LOOSE || this.amt[id] < 3) return null;
        // The loose water joined to it, within three blocks.
        const cells = [[x, z, this.amt[id], 0]];
        const seen = new Set([key(x, y, z)]);
        for (let i = 0; i < cells.length && cells.length < 32; i++) {
            const [cx, cz, , dist] = cells[i];
            if (dist >= 3) continue;
            for (let d = 0; d < 4; d++) {
                const nx = cx + DX[d], nz = cz + DZ[d], nk = key(nx, y, nz);
                if (seen.has(nk)) continue;
                seen.add(nk);
                const nid = this._real(nx, y, nz);
                if (this.kind[nid] === W_LOOSE) cells.push([nx, nz, this.amt[nid], dist + 1]);
            }
        }
        let total = 0;
        for (const c of cells) total += c[2];
        if (total < 8) return null;
        cells.sort((a, b) => b[2] - a[2] || a[3] - b[3]);
        const out = [];
        let need = 8;
        for (const [cx, cz, a] of cells) {
            if (need <= 0) break;
            const take = Math.min(a, need);
            need -= take;
            out.push(cx, y, cz, this.looseOf(a - take));
        }
        return out;
    }

    /**
     * Where a bucket's water goes, poured into (x, y, z): the blocks that
     * change, [x, y, z, id, …] — none if it joins water fed from a body
     * there — or null if it cannot go there. A bucket is a block of loose
     * water: what does not fit in a block that already has some goes on top.
     */
    pour(x, y, z) {
        const id = this._real(x, y, z), k = this.kind[id];
        if (k === W_BODY || k === W_FED) return [];
        if (k === W_NONE) return this.open[id] === 1 ? [x, y, z, this.looseOf(8)] : null;
        const over = this.amt[id];                 // loose: it is full now, and what it had goes on top
        const out = [x, y, z, this.looseOf(8)];
        const up = this._real(x, y + 1, z);
        if (this.kind[up] === W_NONE && this.open[up] === 1) out.push(x, y + 1, z, this.looseOf(over));
        else if (this.kind[up] === W_LOOSE) out.push(x, y + 1, z, this.looseOf(Math.min(8, this.amt[up] + over)));
        return out;
    }
}
