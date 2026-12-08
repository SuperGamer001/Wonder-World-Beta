/**
 * StructurePlacer — trees, plants, boulders and houses, placed after the
 * terrain, caves and ores.
 *
 * Where things grow
 * ─────────────────
 * The ground is cut into small vegetation cells (VEG_CELL blocks square) and
 * larger building cells. Each cell holds at most one plant: its spot in the
 * cell and whether anything grows there come from a hash of the seed and the
 * cell, and what grows from the biome at that spot — the biome's structure
 * frequencies share out the cell (a forest of oak and birch picks one of the
 * two per cell, never both on one trunk). A cell with nothing chosen stays
 * empty, so sparse biomes have sparse trees.
 *
 * Across chunk borders
 * ────────────────────
 * A tree near a chunk edge reaches into the next chunk. Both chunks reach the
 * same decision about it: the chunk it is rooted in reads its own columns,
 * the other asks Geography.column() — bit-for-bit the same values — for the
 * root column, and each places the blocks that fall inside itself. So canopies
 * run on across chunk seams instead of being cut off at them (which the old
 * placer did).
 *
 * Adding a structure: write a builder (rng, ids) → [dx, dy, dz, id, rule, …]
 * with dy = 0 the first block above the ground, add it to TYPES, and give it a
 * frequency in some biome's "structures".
 *
 * Far terrain (FarTiles.js) draws the same plants and buildings, in the same
 * places, as a box or two each: farScan() walks the same cells and makes the
 * same choice (_typeAt), and `proxies` holds each prebuilt shape boiled down
 * to its crown and its trunk.
 */

import { CHUNK_SIZE, CHUNK_SIZE_Y, WORLD_MIN_Y, WORLD_MAX_Y } from '../engine/ChunkData.js';
import { hashSeed } from './noise.js';
import { NO_WATER } from './Geography.js';
import { blockIdOf } from './Biomes.js';

const N = CHUNK_SIZE;
const SZ = N * CHUNK_SIZE_Y;

const VEG_CELL  = 5;      // one plant per cell at most
const VEG_REACH = 6;      // widest a plant reaches from its root, in blocks
const BUILD_CELL  = 48;
const BUILD_REACH = 10;
const VARIANTS = 8;       // prebuilt shapes per type

// How a block goes in: into air only; also over leaves (a trunk through a
// neighbour's crown); or also over soil and stone (boulders, foundations).
const INTO_AIR = 0, OVER_LEAVES = 1, OVER_GROUND = 2;

// Ground a plant can root in.
const SOIL = ['GRASS', 'DIRT', 'PODZOL', 'COARSE_DIRT', 'SNOW_DIRT', 'DRY_GRASS', 'MOSS', 'MUD', 'MYCELIUM',
    'PEAT', 'LOESS', 'RED_EARTH', 'SILT'];        // (the last four: worldGen 5's ground)
const SAND = ['SAND', 'RED_SAND'];

// ── Small deterministic RNG for building variants ────────────────────────────

function rngFor(seed) {
    let s = seed >>> 0;
    const next = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 0x100000000; };
    next.int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
    return next;
}

// ── Builders ─────────────────────────────────────────────────────────────────

/** Collects blocks; a later block at the same spot replaces an earlier one. */
class Shape {
    constructor() { this.map = new Map(); this.thick = new Map(); }
    set(dx, dy, dz, id, rule) {
        if (id == null) return;
        this.map.set(`${dx},${dy},${dz}`, [dx, dy, dz, id, rule]);
    }
    leaf(dx, dy, dz, id) {
        if (Math.abs(dx) > VEG_REACH || Math.abs(dz) > VEG_REACH) return;
        const k = `${dx},${dy},${dz}`;
        if (!this.map.has(k)) this.map.set(k, [dx, dy, dz, id, INTO_AIR]);
    }
    /** Wood `r` sixteenths thick: where two branches meet, the thicker stays. */
    wood(dx, dy, dz, id, r) {
        if (Math.abs(dx) > VEG_REACH || Math.abs(dz) > VEG_REACH) return;
        const k = `${dx},${dy},${dz}`;
        if ((this.thick.get(k) ?? 0) >= r) return;
        this.thick.set(k, r);
        this.map.set(k, [dx, dy, dz, id, OVER_LEAVES]);
    }
    list() { return Int32Array.from([...this.map.values()].flat()); }
}

// ── Trees of branches ────────────────────────────────────────────────────────
// A tree is wood that reaches out to the wood beside it (BlockShapes 'branch'),
// from a twig (r 1) to a trunk (r 7, the log), so a limb is a run of blocks
// each beside the last — never across a corner, where two blocks of wood do
// not join — growing thinner toward its end, with leaves round its tip.

/** Which wood: its blocks by thickness, [_, r1 … r6, the log]. */
const TREE_WOODS = ['OAK', 'SPRUCE', 'BIRCH', 'JUNGLE', 'ACACIA', 'DARK_OAK', 'WILLOW', 'CHERRY'];
const LOG_OF = { OAK: 'WOOD', SPRUCE: 'SPRUCE_LOG', BIRCH: 'BIRCH_LOG' };
const LEAVES_OF = { OAK: 'LEAVES' };

/**
 * A limb of `wood` from (x0, y0, z0) to (x1, y1, z1), blocks from the root
 * (the ends may fall between blocks), r0 thick at its start and r1 at its end:
 * a step at a time along whichever axis has fallen furthest behind, so every
 * block is beside the one before. Returns its blocks, [x, y, z, r] each.
 */
function limb(s, b, wood, x0, y0, z0, x1, y1, z1, r0, r1) {
    let x = Math.round(x0), y = Math.round(y0), z = Math.round(z0);
    const X = Math.round(x1), Y = Math.round(y1), Z = Math.round(z1);
    const ax = Math.abs(X - x), ay = Math.abs(Y - y), az = Math.abs(Z - z), n = ax + ay + az;
    const sx = Math.sign(X - x), sy = Math.sign(Y - y), sz = Math.sign(Z - z);
    const out = [];
    let dx = 0, dy = 0, dz = 0;
    for (let k = 0; ; k++) {
        const r = Math.max(1, Math.min(7, Math.round(r0 + (r1 - r0) * (n ? k / n : 0))));
        s.wood(x, y, z, b.WOOD_OF[wood][r], r);
        out.push([x, y, z, r]);
        if (k === n) break;
        // The axis whose share of the way is least done (ties: up first, so a limb rises before it reaches).
        const fx = ax ? (dx + 0.5) / ax : 2, fy = ay ? (dy + 0.5) / ay : 2, fz = az ? (dz + 0.5) / az : 2;
        if (fy <= fx && fy <= fz) { y += sy; dy++; }
        else if (fx <= fz) { x += sx; dx++; }
        else { z += sz; dz++; }
    }
    return out;
}

/** A trunk straight up from (x, 0, z), `h` blocks, r0 thick at its foot and r1 at its top. */
function stem(s, b, wood, h, r0, r1, x = 0, z = 0) {
    for (let y = 0; y < h; y++) {
        const r = Math.max(1, Math.min(7, Math.round(r0 + (r1 - r0) * (h > 1 ? y / (h - 1) : 0))));
        s.wood(x, y, z, b.WOOD_OF[wood][r], r);
    }
}

/** A limb out from (x, y, z) at `ang` round the trunk, `len` out and `rise` up; returns its tip. */
function bough(s, b, wood, x, y, z, ang, len, rise, r0, r1) {
    const ex = x + Math.cos(ang) * len, ez = z + Math.sin(ang) * len, ey = y + rise;
    limb(s, b, wood, x, y, z, ex, ey, ez, r0, r1);
    return [ex, ey, ez];
}

function disk(s, cy, r, id, rng, ragged = 0.35) {
    const R = Math.ceil(r);
    for (let dx = -R; dx <= R; dx++) for (let dz = -R; dz <= R; dz++) {
        const d = dx * dx + dz * dz;
        if (d > r * r + 0.5) continue;
        // Knock a few leaves off the rim so crowns are not perfect discs.
        if (d > (r - 1) * (r - 1) && rng() < ragged) continue;
        s.leaf(dx, cy, dz, id);
    }
}

/** An ellipsoid centred on (cx, cy, cz), which may fall between blocks. */
function blob(s, cx, cy, cz, rx, ry, rz, id, rng, rule = INTO_AIR) {
    for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++)
        for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
            for (let z = Math.floor(cz - rz); z <= Math.ceil(cz + rz); z++) {
                const q = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 + ((z - cz) / rz) ** 2;
                if (q > 1 || (q > 0.7 && rng() < 0.3)) continue;
                if (Math.abs(x) > VEG_REACH || Math.abs(z) > VEG_REACH) continue;
                if (rule === INTO_AIR) s.leaf(x, y, z, id);
                else s.set(x, y, z, id, rule);
            }
}

function trunk(s, h, id, dx = 0, dz = 0) {
    for (let y = 0; y < h; y++) s.set(dx, y, dz, id, OVER_LEAVES);
}

/** A level ring of block `id` at height y, r across from (cx, cz), its rim ragged by `ragged`. */
function ring(s, cx, y, cz, r, id, rng, ragged = 0.3, rule = OVER_GROUND) {
    const R = Math.ceil(r);
    for (let dx = -R; dx <= R; dx++) for (let dz = -R; dz <= R; dz++) {
        const d = dx * dx + dz * dz;
        if (d > r * r + 0.3 || (d > (r - 1) * (r - 1) && rng() < ragged)) continue;
        if (Math.abs(cx + dx) > VEG_REACH || Math.abs(cz + dz) > VEG_REACH) continue;
        s.set(cx + dx, y, cz + dz, id, rule);
    }
}

/** A rock half sunk in the ground, of block `id`. */
function rock(rng, b, id) {
    const s = new Shape(), r = 1.2 + rng() * 1.1;
    blob(s, 0, Math.floor(r * 0.4) - 1, 0, r, r * 0.8, r * (0.8 + rng() * 0.4), id, rng, OVER_GROUND);
    return s;
}

// The angles of n limbs round a trunk, evenly spread from a random start, each a little off.
const spread = (rng, n) => { const a0 = rng() * Math.PI * 2; return Array.from({ length: n }, (_, i) => a0 + (i / n) * Math.PI * 2 + (rng() - 0.5) * 0.7); };

const BUILDERS = {
    // A trunk that thins as it goes up, three or four limbs out of the top of
    // it, a leader on up the middle, and a round crown of clumps of leaves
    // round their tips.
    oak_tree(rng, b) {
        const s = new Shape(), h = rng.int(4, 6), L = b.LEAVES_OF.OAK;
        stem(s, b, 'OAK', h, 5, 4);
        const tips = [];
        for (const a of spread(rng, rng.int(3, 4))) {
            tips.push(bough(s, b, 'OAK', 0, h - 1 - rng.int(0, 1), 0, a, 2 + rng() * 1.3, 1.2 + rng() * 1.3, 3, 1));
        }
        limb(s, b, 'OAK', 0, h - 1, 0, 0, h + 1, 0, 3, 2);
        blob(s, 0, h + 1.2, 0, 2.3, 1.7, 2.3, L, rng);
        for (const [x, y, z] of tips) blob(s, x, y + 0.4, z, 1.8, 1.4, 1.8, L, rng);
        return s;
    },
    // A broad, old oak: a thick trunk, heavy limbs that fork, and a crown of
    // many clumps a dozen blocks across.
    large_oak_tree(rng, b) {
        const s = new Shape(), h = rng.int(6, 8), L = b.LEAVES_OF.OAK;
        stem(s, b, 'OAK', h, 6, 5);
        const tips = [];
        for (const a of spread(rng, rng.int(4, 5))) {
            const y = h - 1 - rng.int(0, 2), len = 3 + rng() * 1.4, rise = 1.6 + rng() * 1.4;
            const [ex, ey, ez] = bough(s, b, 'OAK', 0, y, 0, a, len, rise, 4, 2);
            tips.push([ex, ey, ez]);
            // A fork off half way along.
            const mx = Math.cos(a) * len * 0.55, mz = Math.sin(a) * len * 0.55, my = y + rise * 0.55;
            tips.push(bough(s, b, 'OAK', mx, my, mz, a + (rng() < 0.5 ? 0.9 : -0.9), 1.6 + rng() * 0.8, 1 + rng(), 2, 1));
        }
        limb(s, b, 'OAK', 0, h - 1, 0, 0, h + 2, 0, 4, 2);
        blob(s, 0, h + 2, 0, 2.8, 2, 2.8, L, rng);
        for (const [x, y, z] of tips) blob(s, x, y + 0.5, z, 2.1, 1.6, 2.1, L, rng);
        return s;
    },
    // Slender and tall, pale, with short twigs and small clumps up its upper
    // half and a narrow crown.
    birch_tree(rng, b) {
        const s = new Shape(), h = rng.int(7, 10), L = b.LEAVES_OF.BIRCH;
        stem(s, b, 'BIRCH', h, 3, 2);
        limb(s, b, 'BIRCH', 0, h - 1, 0, 0, h + 1, 0, 2, 1);
        blob(s, 0, h - 0.5, 0, 1.8, 2.4, 1.8, L, rng);
        const from = Math.ceil(h * 0.45);
        let a = rng() * Math.PI * 2;
        for (let y = from; y < h; y += rng.int(1, 2)) {
            a += 2.2 + rng();
            const tip = bough(s, b, 'BIRCH', 0, y, 0, a, 1.1 + rng() * 0.6, rng() * 1.2, 1, 1);
            blob(s, tip[0], tip[1] + 0.3, tip[2], 1.45, 1.1, 1.45, L, rng);
        }
        return s;
    },
    // A trunk that tapers to a point, whorls of short level branches all the
    // way up, longest at the foot, and needles round them in a cone: a wide
    // ring, then a narrow one.
    spruce_tree(rng, b) {
        const s = new Shape(), h = rng.int(8, 13), L = b.LEAVES_OF.SPRUCE;
        const base = rng.int(2, 3), rMax = h > 10 ? 3.3 : 2.6;
        stem(s, b, 'SPRUCE', h, h > 10 ? 5 : 4, 1);
        let turn = rng() * Math.PI;
        for (let y = base; y <= h; y++) {
            const t = (y - base) / Math.max(1, h - base);
            let r = (1 - t) * rMax + 0.5;
            const wide = (h - y) % 2 === 0;
            if (!wide) r -= 0.9;
            if (r > 0.5) disk(s, y, r, L, rng, 0.12);
            // (Kept inside the needles: out to the ring above, which is narrower.)
            if (wide && r > 1.6 && y < h - 1) {
                turn += 0.8;
                for (let k = 0; k < 4; k++) bough(s, b, 'SPRUCE', 0, y, 0, turn + k * Math.PI / 2, r - 1.1, 0, 1, 1);
            }
        }
        disk(s, h, 0.8, L, rng, 0);
        s.leaf(0, h + 1, 0, L);
        return s;
    },
    // Up a little, then forked into two or three limbs leaning out, each
    // with a flat, wide canopy: the savanna's tree.
    acacia_tree(rng, b) {
        const s = new Shape(), up = rng.int(2, 3), L = b.LEAVES_OF.ACACIA;
        stem(s, b, 'ACACIA', up + 1, 5, 4);
        for (const a of spread(rng, rng() < 0.7 ? 2 : 3)) {
            const [x, y, z] = bough(s, b, 'ACACIA', 0, up, 0, a, 2.2 + rng() * 1.4, 2 + rng() * 1.5, 4, 2);
            const tx = Math.round(x), ty = Math.round(y), tz = Math.round(z);
            const R = 2.3 + rng() * 0.8;
            for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) {
                const d = dx * dx + dz * dz;
                if (d > R * R || (d > (R - 1) * (R - 1) && rng() < 0.3)) continue;
                s.leaf(tx + dx, ty + 1, tz + dz, L);
                if (d <= 2.2) s.leaf(tx + dx, ty + 2, tz + dz, L);
            }
        }
        return s;
    },
    // Tall and straight, or (one in three) a giant on a trunk two blocks
    // across with roots like buttresses; limbs at the top under a broad
    // canopy, and leafy twigs down the trunk.
    jungle_tree(rng, b) {
        const s = new Shape(), L = b.LEAVES_OF.JUNGLE;
        const giant = rng() < 0.35;
        const h = giant ? rng.int(14, 19) : rng.int(9, 13);
        const off = giant ? 0.5 : 0;     // centred on the 2×2 trunk
        if (giant) {
            for (const [x, z] of [[0, 0], [1, 0], [0, 1], [1, 1]]) stem(s, b, 'JUNGLE', h, 7, 6, x, z);
            for (const [x, z, a] of [[0, 0, -2.36], [1, 0, -0.79], [0, 1, 2.36], [1, 1, 0.79]]) {
                limb(s, b, 'JUNGLE', x, 2, z, x + Math.cos(a) * 2.2, 0, z + Math.sin(a) * 2.2, 4, 3);
            }
        } else stem(s, b, 'JUNGLE', h, 6, 5);
        const tips = [];
        for (const a of spread(rng, rng.int(3, 4))) {
            tips.push(bough(s, b, 'JUNGLE', off, h - 1, off, a, (giant ? 3.2 : 2.4) + rng() * 1.2, 1 + rng(), giant ? 4 : 3, 1));
        }
        blob(s, off, h + 1, off, giant ? 3.6 : 2.8, 1.8, giant ? 3.6 : 2.8, L, rng);
        for (const [x, y, z] of tips) blob(s, x, y + 0.5, z, 2.2, 1.4, 2.2, L, rng);
        for (let y = 4; y < h - 3; y += rng.int(3, 4)) {
            const tip = bough(s, b, 'JUNGLE', off, y, off, rng() * Math.PI * 2, giant ? 2.4 : 1.8, 0.6, 1, 1);
            blob(s, tip[0], tip[1], tip[2], 1.4, 1, 1.4, L, rng);
        }
        return s;
    },
    // A willow: a stout trunk, arching limbs, a wide low crown, and leaves
    // hanging from it in long strands to the water.
    swamp_tree(rng, b) {
        const s = new Shape(), h = rng.int(4, 6), L = b.LEAVES_OF.WILLOW;
        stem(s, b, 'WILLOW', h, 5, 4);
        const tips = [];
        for (const a of spread(rng, rng.int(4, 5))) tips.push(bough(s, b, 'WILLOW', 0, h - 1, 0, a, 2.4 + rng() * 1.1, 1 + rng() * 0.6, 3, 1));
        blob(s, 0, h + 0.8, 0, 3, 1.5, 3, L, rng);
        for (const [x, y, z] of tips) blob(s, x, y, z, 1.7, 1.2, 1.7, L, rng);
        for (let i = 0; i < 9; i++) {
            const a = rng() * Math.PI * 2, rr = 2 + rng() * 1.5;
            const dx = Math.round(Math.cos(a) * rr), dz = Math.round(Math.sin(a) * rr);
            const len = rng.int(1, 3);
            for (let k = 0; k < len; k++) s.leaf(dx, h - 1 - k, dz, L);
        }
        return s;
    },
    // Old woodland's dark oak: a trunk two blocks across, short and thick,
    // under a heavy crown that keeps the ground in shade.
    dark_oak_tree(rng, b) {
        const s = new Shape(), h = rng.int(5, 7), L = b.LEAVES_OF.DARK_OAK;
        for (const [x, z] of [[0, 0], [1, 0], [0, 1], [1, 1]]) stem(s, b, 'DARK_OAK', h, 7, 6, x, z);
        const tips = [];
        for (const [x, z, a] of [[0, 0, -2.36], [1, 0, -0.79], [0, 1, 2.36], [1, 1, 0.79]]) {
            const aa = a + (rng() - 0.5) * 0.6;
            const [ex, ey, ez] = bough(s, b, 'DARK_OAK', x, h - 1, z, aa, 2.2 + rng() * 1, 1.4 + rng(), 5, 2);
            tips.push([ex, ey, ez]);
            tips.push(bough(s, b, 'DARK_OAK', ex, ey, ez, aa + (rng() < 0.5 ? 1 : -1), 1.4, 0.8, 2, 1));
        }
        blob(s, 0.5, h + 1.2, 0.5, 3.4, 2, 3.4, L, rng);
        for (const [x, y, z] of tips) blob(s, x, y + 0.4, z, 2, 1.4, 2, L, rng);
        return s;
    },
    // A cherry: a short trunk forking low into wide, rising limbs, each under
    // a broad clump of blossom.
    cherry_tree(rng, b) {
        const s = new Shape(), h = rng.int(3, 4), L = b.LEAVES_OF.CHERRY;
        stem(s, b, 'CHERRY', h, 4, 3);
        for (const a of spread(rng, rng.int(2, 3))) {
            const [x, y, z] = bough(s, b, 'CHERRY', 0, h - 1, 0, a, 2.6 + rng() * 1.2, 2 + rng(), 3, 1);
            blob(s, x, y + 0.6, z, 2.3, 1.5, 2.3, L, rng);
        }
        blob(s, 0, h + 2, 0, 1.8, 1.3, 1.8, L, rng);
        return s;
    },
    cactus(rng, b) {
        const s = new Shape(), h = rng.int(1, 3);
        trunk(s, h, b.CACTUS);
        return s;
    },
    huge_mushroom(rng, b) {
        const s = new Shape(), h = rng.int(4, 7);
        trunk(s, h, b.MUSHROOM_STEM);
        if (rng() < 0.5) {
            // Red: a dome.
            disk(s, h, 1.6, b.RED_MUSHROOM_BLOCK, rng, 0);
            for (let y = h - 3; y < h; y++) {
                for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
                    if (Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
                    if (Math.abs(dx) === 2 || Math.abs(dz) === 2) s.leaf(dx, y, dz, b.RED_MUSHROOM_BLOCK);
                }
            }
        } else {
            // Brown: a wide flat cap.
            disk(s, h, 3.2, b.BROWN_MUSHROOM_BLOCK, rng, 0);
        }
        return s;
    },
    boulder(rng, b) {
        const s = new Shape();
        const r = 1.3 + rng() * 1.2;
        const id = rng() < 0.6 ? b.MOSSY_STONE : b.ANDESITE;
        blob(s, 0, Math.floor(r * 0.4) - 1, 0, r, r * 0.85, r * (0.8 + rng() * 0.4), id, rng, OVER_GROUND);
        return s;
    },

    // ── The biomes of worldGen 4 ──
    // An olive: a short, thick trunk that leans as it goes up and forks low
    // into two or three crooked limbs under an open, rounded crown of
    // narrow, silvery leaves — the scrubland's tree. Grey wood (acacia's).
    olive_tree(rng, b) {
        const s = new Shape(), h = rng.int(2, 3), L = b.OLIVE_LEAVES;
        const a0 = rng() * Math.PI * 2, lx = Math.round(Math.cos(a0)), lz = Math.round(Math.sin(a0));
        stem(s, b, 'ACACIA', h, 6, 5);
        limb(s, b, 'ACACIA', 0, h - 1, 0, lx, h + 1, lz, 5, 4);
        const tips = [];
        for (const a of spread(rng, rng.int(2, 3))) tips.push(bough(s, b, 'ACACIA', lx, h + 1, lz, a, 1.8 + rng() * 1.2, 0.8 + rng() * 1.1, 3, 1));
        blob(s, lx, h + 2.4, lz, 2.3, 1.3, 2.3, L, rng);
        for (const [x, y, z] of tips) blob(s, x, y + 0.5, z, 1.7, 1.1, 1.7, L, rng);
        return s;
    },
    // A bush: low and round about a twig or two — the scrub between the olives.
    scrub_bush(rng, b) {
        const s = new Shape();
        s.wood(0, 0, 0, b.WOOD_OF.ACACIA[2], 2);
        blob(s, 0, 0.5, 0, 1.2 + rng() * 0.6, 0.8 + rng() * 0.4, 1.2 + rng() * 0.6, b.OLIVE_LEAVES, rng);
        return s;
    },
    // A tree fern: a slender, shaggy trunk three to six high and, at its top, a
    // crown of long fronds arching out and down — the fern forest's. Dark oak's
    // wood, thin enough to be a fern's (r 3).
    tree_fern(rng, b) {
        const s = new Shape(), h = rng.int(3, 6), L = b.FERN_FRONDS;
        stem(s, b, 'DARK_OAK', h, 3, 3);
        s.leaf(0, h, 0, L);
        const n = rng.int(6, 8), a0 = rng() * Math.PI * 2;
        for (let k = 0; k < n; k++) {
            const a = a0 + (k / n) * Math.PI * 2 + (rng() - 0.5) * 0.35;
            const len = 2.4 + rng() * 1.2, droop = 0.16 + rng() * 0.08;
            for (let t = 0.6; t <= len; t += 0.4) {
                s.leaf(Math.round(Math.cos(a) * t), Math.round(h + 0.5 - droop * t * t), Math.round(Math.sin(a) * t), L);
            }
        }
        return s;
    },
    // A cloud forest's tree: a crooked trunk of middling height, limbs that
    // reach out low and wide under clumps of leaves, and leaves trailing from
    // them like the moss that hangs everywhere in the mist.
    cloud_tree(rng, b) {
        const s = new Shape(), h = rng.int(5, 8), L = b.LEAVES_OF.JUNGLE;
        stem(s, b, 'JUNGLE', h, 5, 4);
        const tips = [];
        for (const a of spread(rng, rng.int(3, 4))) {
            tips.push(bough(s, b, 'JUNGLE', 0, h - 1 - rng.int(0, 2), 0, a, 2.3 + rng() * 1.1, 0.5 + rng() * 0.9, 3, 1));
        }
        blob(s, 0, h + 0.8, 0, 2.1, 1.4, 2.1, L, rng);
        for (const [x, y, z] of tips) {
            blob(s, x, y + 0.3, z, 1.8, 1.1, 1.8, L, rng);
            for (let k = 0; k < 3; k++) {
                const dx = Math.round(x + (rng() - 0.5) * 2.4), dz = Math.round(z + (rng() - 0.5) * 2.4);
                const top = Math.round(y) - 1, len = rng.int(1, 3);
                for (let j = 0; j < len; j++) s.leaf(dx, top - j, dz, L);
            }
        }
        return s;
    },
    // Rocks of the ground they lie on: sandstone in the stony desert, scoria
    // in the volcanic fields.
    sandstone_boulder(rng, b) { return rock(rng, b, rng() < 0.6 ? b.SANDSTONE : b.RED_SANDSTONE); },
    scoria_boulder(rng, b) { return rock(rng, b, rng() < 0.75 ? b.SCORIA : b.ANDESITE); },
    // A tor: weathered granite piled up out of the ground, two or three rounded
    // blocks of it, each smaller than the one under it — the heath's hills,
    // and the cold desert's.
    tor(rng, b) {
        const s = new Shape();
        let r = 1.8 + rng() * 0.6, y = -1, x = 0, z = 0;
        for (let k = rng.int(2, 3); k > 0 && r > 0.8; k--) {
            blob(s, x, y + r * 0.6, z, r, r * 0.75, r * (0.85 + rng() * 0.3), b.GRANITE, rng, OVER_GROUND);
            y += r * 1.2; r *= 0.7;
            x += Math.round((rng() - 0.5) * 1.2); z += Math.round((rng() - 0.5) * 1.2);
        }
        return s;
    },
    // ── The biomes of worldGen 5 ──
    // A palm: a slender trunk that leans and curves as it rises, and at its
    // top a crown of long fronds arching out and drooping — the palm coast's.
    // Jungle's wood, thin (r 4 to 3).
    palm_tree(rng, b) {
        const s = new Shape(), h = rng.int(6, 9), L = b.PALM_FRONDS;
        const a = rng() * Math.PI * 2, lean = 1 + rng() * 1.2;
        const mx = Math.cos(a) * lean * 0.3, mz = Math.sin(a) * lean * 0.3;
        const tx = Math.round(Math.cos(a) * lean), tz = Math.round(Math.sin(a) * lean);
        limb(s, b, 'JUNGLE', 0, 0, 0, mx, h * 0.55, mz, 4, 4);
        limb(s, b, 'JUNGLE', mx, h * 0.55, mz, tx, h - 1, tz, 4, 3);
        s.leaf(tx, h, tz, L);
        const n = rng.int(7, 9), a0 = rng() * Math.PI * 2;
        for (let k = 0; k < n; k++) {
            const fa = a0 + (k / n) * Math.PI * 2 + (rng() - 0.5) * 0.3;
            const len = 2.8 + rng() * 1.1, droop = 0.2 + rng() * 0.08;
            for (let t = 0.5; t <= len; t += 0.35) {
                s.leaf(Math.round(tx + Math.cos(fa) * t), Math.round(h + 0.4 - droop * t * t), Math.round(tz + Math.sin(fa) * t), L);
            }
        }
        return s;
    },
    // A pine: a tall, straight trunk bare most of the way up, and at its top a
    // few short limbs under flat, ragged clumps of long needles — the pine
    // barrens'. Spruce's wood and needles.
    pine_tree(rng, b) {
        const s = new Shape(), h = rng.int(10, 14), L = b.LEAVES_OF.SPRUCE;
        stem(s, b, 'SPRUCE', h, 5, 2);
        const tips = [];
        for (const a of spread(rng, rng.int(3, 4))) {
            tips.push(bough(s, b, 'SPRUCE', 0, h - 1 - rng.int(0, 3), 0, a, 1.6 + rng() * 1.2, 0.6 + rng() * 0.8, 2, 1));
        }
        blob(s, 0, h + 0.2, 0, 1.6, 1.1, 1.6, L, rng);
        for (const [x, y, z] of tips) blob(s, x, y + 0.4, z, 1.7, 0.9, 1.7, L, rng);
        return s;
    },
    // A bog's spruce, stunted by the wet: three to six high, thin, with a few
    // ragged whorls of needles.
    bog_spruce(rng, b) {
        const s = new Shape(), h = rng.int(3, 6), L = b.LEAVES_OF.SPRUCE;
        stem(s, b, 'SPRUCE', h, 3, 1);
        for (let y = 1; y <= h; y++) {
            const r = (1 - y / (h + 1)) * 1.6 + 0.3;
            if (r > 0.5 && rng() < 0.85) disk(s, y, r, L, rng, 0.3);
        }
        s.leaf(0, h, 0, L);
        s.leaf(0, h + 1, 0, L);
        return s;
    },
    // A termite mound: a tower of red earth two to five high, thick at its
    // foot and narrowing to a ragged top — the outback's.
    termite_mound(rng, b) {
        const s = new Shape(), h = rng.int(2, 5), r0 = 1.3 + rng() * 0.5;
        for (let y = -1; y < h; y++) ring(s, 0, y, 0, r0 * (1 - (y + 1) / (h + 0.6)) + 0.45, b.RED_EARTH, rng, y > 0 ? 0.35 : 0.1);
        if (h > 3) s.set(Math.round(rng() - 0.5), h, Math.round(rng() - 0.5), b.RED_EARTH, OVER_GROUND);
        return s;
    },
    // A sinter cone: the low, broad mound a hot spring builds of its own
    // travertine, stained yellow with sulfur round its vent — the geyser
    // basin's.
    sinter_cone(rng, b) {
        const s = new Shape(), h = rng.int(1, 3), r0 = 2.2 + rng() * 1.1;
        for (let y = -1; y < h; y++) ring(s, 0, y, 0, r0 * (1 - (y + 1) / (h + 1.2)) + 0.5, b.TRAVERTINE, rng, 0.2);
        ring(s, 0, h - 1, 0, 0.9, b.SULFUR_CRUST, rng, 0.4);
        s.set(0, h - 1, 0, b.SULFUR_CRUST, OVER_GROUND);
        return s;
    },
    // A karst tower: a pillar of limestone the rain has left standing, six to
    // fourteen high, steep-sided and ragged, with trees' leaves on its top —
    // the karst's.
    limestone_spire(rng, b) {
        const s = new Shape(), h = rng.int(6, 14), r0 = 1.5 + rng() * 0.9;
        let cx = 0, cz = 0;
        for (let y = -2; y < h; y++) {
            if (y > 2 && rng() < 0.15) { cx += Math.sign(rng() - 0.5) * (Math.abs(cx) < 1 ? 1 : 0); }
            const t = Math.max(0, y) / h;
            ring(s, cx, y, cz, r0 * (1 - 0.3 * t) + (rng() - 0.5) * 0.5, b.LIMESTONE, rng, 0.25);
        }
        blob(s, cx, h + 0.4, cz, r0 + 0.3, 1.3, r0 + 0.3, b.LEAVES_OF.JUNGLE, rng);
        return s;
    },

    house(rng, b) {
        const s = new Shape();
        const W = 7, H = 5, D = 9;
        const ox = -3, oz = -4;
        for (let dx = 0; dx < W; dx++) for (let dz = 0; dz < D; dz++) {
            s.set(ox + dx, -1, oz + dz, b.STONE, OVER_GROUND);
            for (let dy = 0; dy < H + 4; dy++) s.set(ox + dx, dy, oz + dz, 0, OVER_GROUND);   // clear the inside
        }
        for (let dy = 0; dy < H - 1; dy++) {
            for (let dx = 0; dx < W; dx++) for (let dz = 0; dz < D; dz++) {
                const ex = dx === 0 || dx === W - 1, ez = dz === 0 || dz === D - 1;
                if (!ex && !ez) continue;
                const corner = ex && ez;
                const door = dz === 0 && dx === 3 && dy < 2;
                const window = !corner && dy === 2 && ((ex && dz % 3 === 1) || (ez && dx % 3 === 1));
                if (door) continue;
                s.set(ox + dx, dy, oz + dz, window ? b.GLASS : corner ? b.STONE : b.WOODEN_PLANKS, OVER_GROUND);
            }
        }
        // A gabled roof: up from the eaves on the two long walls to a ridge
        // along the middle. (It was built the other way up — highest over the
        // walls and lowest at the middle, a trough.) Of oak's block of wood in
        // worlds of worldGen 6 on (b.ROOF); of WOOD before, which since trees
        // are grown of branches is a round trunk: a roof of pipes.
        const mid = Math.floor(W / 2);
        for (let dz = 0; dz < D; dz++) {
            for (let layer = 0; layer <= mid; layer++) {
                const roofY = H - 1 + layer;
                s.set(ox + layer, roofY, oz + dz, b.ROOF, OVER_GROUND);
                s.set(ox + W - 1 - layer, roofY, oz + dz, b.ROOF, OVER_GROUND);
                // Gable ends: the end walls carried up under the slopes.
                if (dz === 0 || dz === D - 1) for (let k = layer + 1; k < W - 1 - layer; k++) s.set(ox + k, roofY, oz + dz, b.WOODEN_PLANKS, OVER_GROUND);
            }
        }
        return s;
    },
};

// Type → where it grows. `cell` groups types that compete for one cell.
const TYPES = {
    oak_tree:       { on: SOIL, maxSlope: 1.4 },
    large_oak_tree: { on: SOIL, maxSlope: 1.2 },
    birch_tree:     { on: SOIL, maxSlope: 1.4 },
    spruce_tree:    { on: SOIL, maxSlope: 1.6 },
    acacia_tree:    { on: SOIL, maxSlope: 1.2 },
    jungle_tree:    { on: SOIL, maxSlope: 1.3 },
    swamp_tree:     { on: SOIL, maxSlope: 1.2, inShallowWater: true },
    dark_oak_tree:  { on: SOIL, maxSlope: 1.1 },
    cherry_tree:    { on: SOIL, maxSlope: 1.3 },
    cactus:         { on: SAND, maxSlope: 0.9 },
    huge_mushroom:  { on: SOIL, maxSlope: 1.0 },
    boulder:        { on: null, maxSlope: 1.2 },
    house:          { on: SOIL, maxSlope: 0.45, building: true },
    // The biomes of worldGen 4 (no biome of an older world names them).
    olive_tree:            { on: SOIL, maxSlope: 1.4 },
    scrub_bush:            { on: SOIL, maxSlope: 1.6 },
    tree_fern:             { on: SOIL, maxSlope: 1.5 },
    cloud_tree:            { on: SOIL, maxSlope: 1.5 },
    sandstone_boulder:     { on: null, maxSlope: 1.3 },
    scoria_boulder:        { on: null, maxSlope: 1.4 },
    tor:                   { on: null, maxSlope: 1.0 },
    // The biomes of worldGen 5 (no biome of an older world names them).
    palm_tree:             { on: ['SAND', 'SHELL_SAND', 'BLACK_SAND', 'GRASS', 'DRY_GRASS'], maxSlope: 1.2 },
    pine_tree:             { on: [...SOIL, 'SAND'], maxSlope: 1.4 },
    bog_spruce:            { on: SOIL, maxSlope: 1.4 },
    termite_mound:         { on: ['RED_EARTH', 'RED_SAND', 'DRY_GRASS', 'COARSE_DIRT'], maxSlope: 1.0 },
    sinter_cone:           { on: null, maxSlope: 0.8 },
    limestone_spire:       { on: null, maxSlope: 1.4 },
};
// Biome JSON written for the old placer says "tree".
const ALIASES = { tree: 'oak_tree' };

// How much narrower a crown is at its top than at its widest, as far terrain
// draws it (1 = a box, near 0 = a cone).
const FAR_TAPER = {
    oak_tree: 0.5, large_oak_tree: 0.55, birch_tree: 0.45, spruce_tree: 0.1, acacia_tree: 0.75,
    jungle_tree: 0.55, swamp_tree: 0.6, dark_oak_tree: 0.6, cherry_tree: 0.6, huge_mushroom: 0.7, boulder: 0.55, cactus: 1,
    olive_tree: 0.6, scrub_bush: 0.6, tree_fern: 0.7, cloud_tree: 0.6,
    sandstone_boulder: 0.55, scoria_boulder: 0.55, tor: 0.4,
    palm_tree: 0.7, pine_tree: 0.6, bog_spruce: 0.15, termite_mound: 0.35, sinter_cone: 0.3, limestone_spire: 0.8,
};

// How each plant reads from further off still, where it is no longer drawn as
// a shape (FarTiles.js): its leaves, and how high the top of its crown stands
// above the ground.
const CANOPY = {
    oak_tree:       ['LEAVES', 6],
    large_oak_tree: ['LEAVES', 10],
    birch_tree:     ['BIRCH_LEAVES', 8],
    spruce_tree:    ['SPRUCE_LEAVES', 10],
    acacia_tree:    ['ACACIA_LEAVES', 6],
    jungle_tree:    ['JUNGLE_LEAVES', 13],
    swamp_tree:     ['WILLOW_LEAVES', 6],
    dark_oak_tree:  ['DARK_OAK_LEAVES', 9],
    cherry_tree:    ['CHERRY_LEAVES', 7],
    huge_mushroom:  ['RED_MUSHROOM_BLOCK', 6],
    olive_tree:            ['OLIVE_LEAVES', 5],
    scrub_bush:            ['OLIVE_LEAVES', 2],
    tree_fern:             ['FERN_FRONDS', 5],
    cloud_tree:            ['JUNGLE_LEAVES', 8],
    palm_tree:             ['PALM_FRONDS', 8],
    pine_tree:             ['SPRUCE_LEAVES', 13],
    bog_spruce:            ['SPRUCE_LEAVES', 5],
};

const BLOCKS = ['WOOD', 'LEAVES', 'BIRCH_LOG', 'BIRCH_LEAVES', 'SPRUCE_LOG', 'SPRUCE_LEAVES', 'ACACIA_LEAVES',
    'JUNGLE_LEAVES', 'CACTUS', 'MUSHROOM_STEM', 'RED_MUSHROOM_BLOCK', 'BROWN_MUSHROOM_BLOCK', 'MOSSY_STONE',
    'ANDESITE', 'STONE', 'WOODEN_PLANKS', 'GLASS',
    'OLIVE_LEAVES', 'FERN_FRONDS', 'SANDSTONE', 'RED_SANDSTONE', 'SCORIA', 'GRANITE',
    'PALM_FRONDS', 'RED_EARTH', 'TRAVERTINE', 'SULFUR_CRUST', 'LIMESTONE'];

/**
 * The blocks of one tree of `type` ("oak_tree", "birch_tree", …) as the
 * generator builds them, for what grows one where a sapling stood (world.js):
 * [dx, dy, dz, id, rule, …] with dy 0 the sapling's own block, or null for a
 * type there is none of. `rule` is what a block may take the place of:
 * TREE_INTO_AIR (leaves) or TREE_OVER_LEAVES (the trunk).
 */
export function treeBlocks(type, reg, seed) {
    if (!Object.prototype.hasOwnProperty.call(BUILDERS, type) || !/_tree$/.test(type)) return null;
    return BUILDERS[type](rngFor(seed >>> 0), blockIds(reg)).list();
}

/**
 * The ids the builders use, by name — and for each wood its blocks by
 * thickness (WOOD_OF[wood][r], r 1 … 7: the branches, then the log) and its
 * leaves (LEAVES_OF[wood]). A pack without the branches has its logs stand in
 * for them, and a wood it lacks is oak (Biomes.js blockIdOf).
 */
function blockIds(reg) {
    const b = {};
    for (const name of BLOCKS) b[name] = blockIdOf(reg, name);
    b.WOOD_OF = {};
    b.LEAVES_OF = {};
    for (const w of TREE_WOODS) {
        const log = blockIdOf(reg, LOG_OF[w] ?? `${w}_LOG`);
        b.WOOD_OF[w] = [log, 1, 2, 3, 4, 5, 6].map(r => (r === 0 ? log : reg.getByName(`${w}_BRANCH_${r}`)?.id ?? log));
        b.WOOD_OF[w].push(log);
        b.LEAVES_OF[w] = blockIdOf(reg, LEAVES_OF[w] ?? `${w}_LEAVES`);
    }
    b.ROOF = b.WOOD;
    return b;
}
export const TREE_INTO_AIR = INTO_AIR, TREE_OVER_LEAVES = OVER_LEAVES;

export class StructurePlacer {
    /**
     * @param {number}        seed
     * @param {BlockRegistry} reg
     * @param {BiomeSet}      biomes
     * @param {Geography}     geo      for roots outside the chunk
     * @param {(x, z, col) => number} topBlockAt  the surface block the terrain
     *        generator puts on a column (for "grows on sand" and the like)
     */
    constructor(seed, reg, biomes, geo, topBlockAt) {
        this.seed = seed | 0;
        this.geo = geo;
        this.topBlockAt = topBlockAt;
        // A Flat world may leave either kind out (TerrainGenerator sets these).
        this.plants = true;
        this.buildings = true;
        const b = blockIds(reg);
        // A house's roof: oak's block of wood from worldGen 6 on (the user,
        // 2026-12-06: "Houses need to use the new wood blocks for the roofs
        // instead of the logs"); an older world's new land keeps what its
        // houses were built of.
        if (!(biomes.worldGen < 6)) b.ROOF = reg.getByName('OAK_WOOD')?.id ?? b.WOOD;
        this._leaves = new Uint8Array(65536);
        for (const d of reg.serialize()) if (d.leaves || d.name === 'LEAVES' || /MUSHROOM_BLOCK$/.test(d.name)) this._leaves[d.id] = 1;
        this._ground = new Uint8Array(65536);
        for (const d of reg.serialize()) if (d.terrainType === 'mesh') this._ground[d.id] = 1;
        this._water = blockIdOf(reg, 'WATER');
        this._dirt  = blockIdOf(reg, 'DIRT');

        this.variants = {};
        this.onIds = {};
        for (const [type, spec] of Object.entries(TYPES)) {
            this.variants[type] = [];
            for (let v = 0; v < VARIANTS; v++) {
                this.variants[type].push(BUILDERS[type](rngFor(hashSeed(this.seed, 0x7e3e, v, type.length * 31 + v)), b).list());
            }
            this.onIds[type] = spec.on ? new Set(spec.on.map(n => blockIdOf(reg, n))) : null;
        }

        // Per biome: the plants sharing a vegetation cell, and building chances.
        this.veg = biomes.list.map(bm => {
            const list = [];
            let total = 0;
            for (const [key, cfg] of Object.entries(bm.structures ?? {})) {
                const type = ALIASES[key] ?? key;
                const spec = TYPES[type];
                if (!spec || spec.building) continue;
                const f = Math.max(0, cfg?.frequency ?? 0) * VEG_CELL * VEG_CELL;
                if (f <= 0) continue;
                total += f;
                list.push({ type, cum: total, spawnInWater: !!cfg.spawnInWater });
            }
            return { list, total };
        });
        this.build = biomes.list.map(bm => {
            const cfg = bm.structures?.house;
            return cfg ? Math.max(0, cfg.frequency ?? 0) * BUILD_CELL * BUILD_CELL : 0;
        });
        this.maxBuild = Math.max(0, ...this.build);
        this._col = { top: 0, water: 0, biome: 0, slope: 0, flags: 0, topBlock: 0 };

        // Each prebuilt shape as far terrain draws it: a few boxes, in blocks
        // from the root, [x0, y0, z0, x1, y1, z1, block id, taper, stem] each.
        // A plant is its trunk (stem = 1) and the box round its leaves; a
        // house its walls and a roof drawn in to a ridge.
        this.proxies = {};
        for (const type of Object.keys(TYPES)) {
            this.proxies[type] = this.variants[type].map(shape => this._proxy(type, shape, b));
        }

        // Per biome, the tree cover as far terrain draws it: the share of the
        // ground under crowns (one plant per cell, a crown filling most of it),
        // their mean height, and their leaves with each one's share.
        this.soil = this.onIds.oak_tree;
        this.canopy = this.veg.map(({ list }) => {
            let cover = 0, height = 0;
            const leaves = [];
            let prev = 0;
            for (const e of list) {
                const share = e.cum - prev;
                prev = e.cum;
                const c = CANOPY[e.type];
                if (!c) continue;
                cover += share;
                height += share * c[1];
                leaves.push([blockIdOf(reg, c[0]), share]);
            }
            return { cover: Math.min(1, cover), height: cover > 0 ? height / cover : 0, leaves };
        });
    }

    /**
     * Place everything that reaches into chunk (cx, cz).
     * @param {Uint16Array} voxels
     * @param {object} cols     Geography.region() output for this chunk
     * @param {Uint16Array} topBlocks  the surface block of each column (lx * 16 + lz)
     */
    apply(voxels, cx, cz, cols, topBlocks) {
        const ox = cx * N, oz = cz * N;
        this._scan(voxels, ox, oz, cols, topBlocks, VEG_CELL, VEG_REACH, false);
        if (this.maxBuild > 0) this._scan(voxels, ox, oz, cols, topBlocks, BUILD_CELL, BUILD_REACH, true);
    }

    /**
     * What stands on a cell's spot, if anything: the type of plant or building,
     * given the column there and the cell's roll. One rule for the chunks and
     * for far terrain, so both put the same things in the same places.
     */
    _typeAt(col, roll, building) {
        if (building ? !this.buildings : !this.plants) return null;
        if (col.top + 24 > WORLD_MAX_Y) return null;
        let type = null;
        if (building) {
            if (roll < this.build[col.biome]) type = 'house';
        } else {
            const v = this.veg[col.biome];
            if (v.total > 0) {
                // A crowded cell (total > 1) always grows something; the
                // types share it in proportion.
                const r = v.total > 1 ? roll * v.total : roll;
                for (const e of v.list) if (r < e.cum) { type = e.type; break; }
                if (type && col.water !== NO_WATER) {
                    const e = v.list.find(q => q.type === type);
                    const shallow = TYPES[type].inShallowWater && col.water - col.top <= 1;
                    if (!e.spawnInWater && !shallow) type = null;
                }
            }
        }
        if (!type) return null;
        const spec = TYPES[type];
        if (col.slope > spec.maxSlope) return null;
        if (building && col.water !== NO_WATER) return null;
        const on = this.onIds[type];
        if (on && !on.has(col.topBlock)) return null;
        return type;
    }

    /**
     * Far terrain: every plant and building rooted in the square of `size`
     * blocks at (x0, z0), as emit(x, z, col, proxy, hash, dense) — `proxy` the
     * boxes it is drawn with (see `proxies`), `col` the column it stands on.
     *
     * @param {(x, z) => object} at   the column at a spot: { top, water, biome,
     *        slope, flags, topBlock }. Far terrain answers from its lattice, so
     *        near the edge of a biome or a slope the odd tree differs from
     *        what the chunk will have.
     * @param {number} thin   keep one plant in `thin` (the rest are too small
     *        to tell apart from that far); buildings are always kept
     */
    farScan(x0, z0, size, at, emit, thin = 1) {
        for (const building of [false, true]) {
            if (building && this.maxBuild <= 0) continue;
            const cell = building ? BUILD_CELL : VEG_CELL;
            const gx0 = Math.floor(x0 / cell), gx1 = Math.floor((x0 + size - 1) / cell);
            const gz0 = Math.floor(z0 / cell), gz1 = Math.floor((z0 + size - 1) / cell);
            for (let gx = gx0; gx <= gx1; gx++) {
                for (let gz = gz0; gz <= gz1; gz++) {
                    const h = hashSeed(this.seed, gx, gz, building ? 0xb017d : 0x7e9);
                    const x = gx * cell + (h & 0xff) % cell;
                    const z = gz * cell + ((h >>> 8) & 0xff) % cell;
                    if (x < x0 || x >= x0 + size || z < z0 || z >= z0 + size) continue;
                    const roll = (h >>> 16) / 0x10000;
                    if (building && roll >= this.maxBuild) continue;
                    if (!building && thin > 1 && hashSeed(h, 9) % thin !== 0) continue;
                    const col = at(x, z);
                    const type = this._typeAt(col, roll, building);
                    // `dense`: in a wood, where the trunks are lost among the crowns.
                    if (type) emit(x, z, col, this.proxies[type][hashSeed(h, 5) % VARIANTS], h,
                                   !building && this.veg[col.biome].total >= 0.5);
                }
            }
        }
    }

    /** A prebuilt shape as the boxes far terrain draws (see `proxies`). */
    _proxy(type, shape, b) {
        const box = () => ({ x0: Infinity, y0: Infinity, z0: Infinity, x1: -Infinity, y1: -Infinity, z1: -Infinity, ids: new Map() });
        const add = (g, k) => {
            const x = shape[k], y = shape[k + 1], z = shape[k + 2], id = shape[k + 3];
            g.x0 = Math.min(g.x0, x); g.x1 = Math.max(g.x1, x + 1);
            g.y0 = Math.min(g.y0, y); g.y1 = Math.max(g.y1, y + 1);
            g.z0 = Math.min(g.z0, z); g.z1 = Math.max(g.z1, z + 1);
            g.ids.set(id, (g.ids.get(id) ?? 0) + 1);
        };
        const out = (g, taper, id, stem = 0) => {
            if (g.ids.size === 0) return [];
            const top = id ?? [...g.ids].sort((p, q) => q[1] - p[1])[0][0];
            return [[g.x0, g.y0, g.z0, g.x1, g.y1, g.z1, top, taper, stem]];
        };
        if (type === 'house') {
            // Walls up to the eaves, then the roof, drawn in along x to its ridge.
            const walls = box(), roof = box();
            for (let k = 0; k < shape.length; k += 5) {
                if (shape[k + 3] === 0 || shape[k + 1] < 0) continue;
                add(shape[k + 1] < 4 ? walls : roof, k);
            }
            return [...out(walls, 1, b.WOODEN_PLANKS), ...out(roof, -0.08, b.ROOF)];
        }
        if (type === 'boulder') {
            const rock = box();
            for (let k = 0; k < shape.length; k += 5) if (shape[k + 3] !== 0) add(rock, k);
            rock.y0 = Math.max(rock.y0, -0.5);      // half sunk: only what stands clear
            return out(rock, FAR_TAPER.boulder);
        }
        // A plant: the box round its leaves, and its trunk — as wide as it is
        // at the foot (branches and a lean are lost) and as tall as it shows
        // below the crown.
        const crown = box(), stem = box(), foot = box();
        for (let k = 0; k < shape.length; k += 5) {
            const id = shape[k + 3];
            if (id === 0) continue;
            if (this._leaves[id]) add(crown, k);
            else { add(stem, k); if (shape[k + 1] === 0) add(foot, k); }
        }
        if (foot.ids.size > 0) { stem.x0 = foot.x0; stem.x1 = foot.x1; stem.z0 = foot.z0; stem.z1 = foot.z1; }
        if (crown.ids.size > 0 && stem.ids.size > 0) stem.y1 = Math.min(stem.y1, crown.y0 + 1);
        // A cactus is all trunk, and drawn as a box like a crown.
        return [...out(stem, 1, undefined, crown.ids.size > 0 ? 1 : 0), ...out(crown, FAR_TAPER[type] ?? 0.6)];
    }

    _scan(voxels, ox, oz, cols, topBlocks, cell, reach, building) {
        const gx0 = Math.floor((ox - reach) / cell), gx1 = Math.floor((ox + N - 1 + reach) / cell);
        const gz0 = Math.floor((oz - reach) / cell), gz1 = Math.floor((oz + N - 1 + reach) / cell);
        for (let gx = gx0; gx <= gx1; gx++) {
            for (let gz = gz0; gz <= gz1; gz++) {
                const h = hashSeed(this.seed, gx, gz, building ? 0xb017d : 0x7e9);
                const x = gx * cell + (h & 0xff) % cell;
                const z = gz * cell + ((h >>> 8) & 0xff) % cell;
                if (x < ox - reach || x >= ox + N + reach || z < oz - reach || z >= oz + N + reach) continue;
                const roll = (h >>> 16) / 0x10000;
                if (building && roll >= this.maxBuild) continue;

                const col = this._column(x, z, ox, oz, cols, topBlocks);
                const type = this._typeAt(col, roll, building);
                if (!type) continue;

                const shape = this.variants[type][hashSeed(h, 5) % VARIANTS];
                // Rooted in the ground, also under shallow water (swamps): a
                // trunk replaces water, leaves never do.
                this._place(voxels, ox, oz, x, col.top + 1, z, shape, x >= ox && x < ox + N && z >= oz && z < oz + N);
            }
        }
    }

    /** What decides a plant at (x, z): from this chunk's columns, or computed. */
    _column(x, z, ox, oz, cols, topBlocks) {
        const c = this._col;
        const lx = x - ox, lz = z - oz;
        if (lx >= 0 && lx < N && lz >= 0 && lz < N) {
            const i = lx * N + lz;
            c.top = cols.top[i]; c.water = cols.water[i]; c.biome = cols.biome[i];
            c.slope = cols.slope[i]; c.flags = cols.flags[i];
            c.topBlock = topBlocks[i];
        } else {
            const g = this.geo.column(x, z);
            c.top = g.top; c.water = g.water; c.biome = g.biome; c.slope = g.slope; c.flags = g.flags;
            c.topBlock = this.topBlockAt(x, z, g);
        }
        return c;
    }

    _place(voxels, ox, oz, x0, y0, z0, shape, rooted) {
        const water = this._water;
        for (let k = 0; k < shape.length; k += 5) {
            const lx = x0 + shape[k] - ox, lz = z0 + shape[k + 2] - oz;
            if (lx < 0 || lx >= N || lz < 0 || lz >= N) continue;
            const y = y0 + shape[k + 1];
            if (y < WORLD_MIN_Y || y > WORLD_MAX_Y) continue;
            const i = lx + (y - WORLD_MIN_Y) * N + lz * SZ;
            const id = shape[k + 3], rule = shape[k + 4];
            const cur = voxels[i];
            let ok;
            if (cur === 0) ok = true;
            else if (cur === water) ok = rule !== INTO_AIR && id !== 0;
            else if (this._leaves[cur]) ok = rule >= OVER_LEAVES;
            else ok = rule === OVER_GROUND;
            if (ok) voxels[i] = id;
        }
        // A cave that broke through right under the root would leave the trunk
        // hanging; put a little ground back under it.
        if (rooted) {
            const lx = x0 - ox, lz = z0 - oz;
            for (let d = 1; d <= 2; d++) {
                const y = y0 - d;
                if (y <= WORLD_MIN_Y) break;
                const i = lx + (y - WORLD_MIN_Y) * N + lz * SZ;
                if (voxels[i] === 0) voxels[i] = this._dirt;
                else break;
            }
        }
    }
}
