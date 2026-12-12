/**
 * Geography — the shape of the land, from world-wide fields.
 *
 * Every value here is a pure function of world (x, z) and the seed: continents,
 * erosion, mountain belts, hills, plateaus, rivers, fjords, lakes and the
 * climate. Nothing depends on which chunk asked, so terrain is continuous
 * across chunk borders by construction — a river or a mountain range simply
 * carries on into the next chunk because the field it comes from does.
 *
 * Biomes play no part in the height. They are chosen afterwards from where a
 * column ended up (Biomes.js), which is what lets one mountain range carry
 * forest, taiga and snow at different heights.
 *
 * Three passes per column:
 *
 *   A  raw fields (_raw)        noise only — continents, erosion, climate,
 *                               mountains, hills, plateaus, islands, and the
 *                               river / fjord noise
 *   B  shaping (_shape)         needs A at the four neighbours, for gradients:
 *                               distance to the coastline, to a river's centre
 *                               line and to a fjord's, in blocks. Coastal cliffs
 *                               and beaches, swamps, fjords and rivers.
 *   C  lakes (_applyLakes)      lakes are placed per cell (Poisson-like), each
 *                               with one flat water level taken from the land
 *                               around it, so they can sit well above the sea
 *
 * region() runs all three over a chunk plus a ring (for slopes) and picks the
 * biomes; column() is the same for one column (structures, spawn, weather)
 * and is bit-for-bit the same as the chunk's value there.
 *
 * Scales, roughly: continents ~5000 blocks, climate zones ~2500, mountain belts
 * ~400 wide and thousands long, rivers every ~1000, hills ~300.
 */

import { Simplex, hashSeed } from './noise.js';
import { FLAT_TOP } from '../engine/FlatWorld.js';
import { Hydrology, HYDRO_STEP, Q0 } from './Hydrology.js';

export const SEA_LEVEL = 64;
const SEA = SEA_LEVEL;

// Temperature lost per block above LAPSE_START: snow on high ground, and taiga
// above forest on the same mountain. Climate.js uses the same numbers.
// Ordinary land sits at 70–120, so cooling starts above that; with these the
// snow line is near y 190 in a temperate climate and y 150 in a cool one.
export const LAPSE_START = 96;
export const LAPSE_RATE  = 0.0038;

const MAX_HEIGHT = 292;   // leaves room for trees under the 319 world top (as it was until worldGen 5)
const PEAK_SOFT  = 240;   // above this, heights are eased toward MAX_HEIGHT
// Worlds of worldGen 5 on (the user, 2026-12-05: "Up the height limit so we
// can have even bigger mountains"): the world is 640 tall (−128 … 511), and
// the mountains reach toward 470 — taller, and broader, so their slopes stay
// ones the terrain can draw.
const MAX_HEIGHT_TALL = 470;
const PEAK_SOFT_TALL  = 380;
// … their ranges: the belt's half width in range noise, the ridges' wavelength, the massif and the ridges' heights.
const TALL = { belt: 0.092, beltEdge: 0.014, ridge: 1 / 1000, base: 70, ridges: 265, massif: 80 };
const LOW  = { belt: 0.075, beltEdge: 0.012, ridge: 1 / 640, base: 40, ridges: 118, massif: 40 };
// Lone massifs rise where their noise passes this.
const ISO_EDGE = 0.28;
// Worlds of worldGen 7 on (the user, 2026-12-07: "The mountains are more like
// walls instead of giant hills. There are also way too many of them. They
// should be common, but not by an absurd amount"). Ranges further apart
// (range noise at 1/rangeF, belts a narrower band of it, only where the land
// is rugged), fewer lone massifs (isoEdge), and each a giant hill: more of its
// height a broad dome (massif) and less of it ridges, which are longer
// (ridge), fewer octaves of them (oct) and softer (gain, and their crests
// raised to ridgePow, not 1.5), rising from its foot at no more than slopeCap
// a block (MTN_SLOPE was 2.5: the distance in is over-estimated as a field
// domes, by up to half again). And where the land is too worn or too near the
// sea for a range, it is narrower, down to nothing: a range tapers out (its
// belt's width, `bw`, and a massif's threshold, `ie`, go with the land),
// where before its height was multiplied down — over the eighty blocks or so
// in which the erosion changes, which made a wall of the end of every range.
const WIDE = { belt: 0.06, beltEdge: 0.15, ridge: 1 / 1900, base: 55, ridges: 150, massif: 125,
               rangeF: 1 / 5600, eroLo: 0.62, eroHi: 0.12, inlandTop: 0.4, isoEdge: 0.42, isoTop: 0.9, isoF: 1 / 3200,
               oct: 3, gain: 0.38, ridgePow: 1.15, mtnPow: 1.7, slopeCap: 0.8 };
// … and its biomes are bigger (the user, the same day: "Biomes need to be much
// bigger than how the game currently generates it"): the climate's fields, the
// weirdness rare biomes need, the patches of variants and the wander of every
// border are BIOME_SCALE times as wide, and a biome is chosen by the broad lie
// of the land (`el`), not by every hill and its slope — on hilly ground the
// plains became meadow on every hilltop over y 112. On three seeds a straight
// walk crossed a biome's edge every 56–72 blocks in worldGen 6.
const BIOME_SCALE = 3.2;
// A tall mountain (worldGen 5) is no higher than this many blocks for each
// block it stands in from the edge of its range (_shape). Now and then the
// range noise runs steeply and a belt is a few dozen blocks across rather than
// hundreds: at full height its ridges were a wall 270 blocks high, 25 to the
// block, which smooth terrain draws as vertical streaks. Ranges of the usual
// width are hundreds of blocks in from their edge at their crest, so their
// peaks are not touched.
const MTN_SLOPE = 2.5;
const MIN_HEIGHT = -110;

// ── Helpers ────────────────────────────────────────────────────────────────

const clamp01 = (v) => v < 0 ? 0 : v > 1 ? 1 : v;
/** Smoothstep from e0 to e1; e0 > e1 gives a falling step. */
function smooth(e0, e1, x) {
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
}

/** Monotone cubic (Fritsch–Carlson): never overshoots, so no false terraces. */
class Spline {
    constructor(xs, ys) {
        const n = xs.length;
        this.x = Float64Array.from(xs);
        this.y = Float64Array.from(ys);
        const d = new Float64Array(n - 1), m = new Float64Array(n);
        for (let i = 0; i < n - 1; i++) d[i] = (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]);
        m[0] = d[0]; m[n - 1] = d[n - 2];
        for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
        for (let i = 0; i < n - 1; i++) {
            if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
            const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
            if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
        }
        this.m = m;
    }
    at(v) {
        const x = this.x, n = x.length;
        if (v <= x[0]) return this.y[0];
        if (v >= x[n - 1]) return this.y[n - 1];
        let i = 0;
        while (v > x[i + 1]) i++;
        const h = x[i + 1] - x[i], t = (v - x[i]) / h, t2 = t * t, t3 = t2 * t;
        return (2 * t3 - 3 * t2 + 1) * this.y[i] + (t3 - 2 * t2 + t) * h * this.m[i] +
               (-2 * t3 + 3 * t2) * this.y[i + 1] + (t3 - t2) * h * this.m[i + 1];
    }
}

// Continentalness → height of the bare continent (before hills and mountains).
// The coastline is continentalness 0.
const CONTINENT = new Spline(
    [-1.0, -0.55, -0.32, -0.16, -0.07, -0.02,  0.02, 0.10, 0.25, 0.45, 1.0],
    [  14,    24,    36,    48,    55,  61.5,  65.2,   68,   73,   80,  90],
);
// … and in worlds of worldGen 8 on, the sea floor goes much further down
// (the user, 2026-12-08: "Oceans should go much deeper"): the coast and the
// shelf as they were, then a slope of about one block in six down to an open
// sea 70–120 deep and, at its deepest, 160 under the surface. From C −0.07
// up the knots are CONTINENT's, so the curve and its slopes over the land —
// and the land itself — are exactly what they were.
const CONTINENT_DEEP = new Spline(
    [-1.0, -0.55, -0.32, -0.16, -0.07, -0.02,  0.02, 0.10, 0.25, 0.45, 1.0],
    [ -96,   -58,   -12,    30,    55,  61.5,  65.2,   68,   73,   80,  90],
);
const DEEP_FROM = 4, DEEP_FULL = 14;   // … under water this deep and deeper (_raw)
const CONT_BIAS = 0.07;   // shifts the land/sea balance (land ≈ 60%)

// ── Lakes ──────────────────────────────────────────────────────────────────
// Each kind is scattered one per cell at most, its centre kept far enough in
// from the cell edge that two of a kind never touch. A smaller lake is dropped
// where a bigger one is; the rest is decided by the land around it.
const LAKE_KINDS = [
    { cell: 1408, chance: 0.30, r: [52, 104], depth: [8, 16] },   // large lakes
    { cell: 416,  chance: 0.34, r: [13, 30],  depth: [4, 8]  },   // lakes
    { cell: 144,  chance: 0.26, r: [4, 8],    depth: [2, 3]  },   // ponds
];
const LAKE_BANK = 3;        // blocks of shore held at the water level around a lake
const LAKE_SLOPE = 24;      // … and how far beyond that the ground slopes back to the land
const LAKE_RISE = 0.8;      // … at this rise per block, so a lake sits in a basin, not a pit
const LAKE_WOBBLE = 1.32;   // largest shoreline radius, as a multiple of r
const LAKE_FLOOR_BYTES = 24 << 20;  // the lake floors kept worked out (worldGen 5: _lakeFloorGrid), at most
const lakeReach = (r) => r * LAKE_WOBBLE + LAKE_BANK + LAKE_SLOPE + 1;
const LAKE_CACHE_MAX = 20000;
for (const k of LAKE_KINDS) k.reach = lakeReach(k.r[1]);

// ── Rivers ─────────────────────────────────────────────────────────────────
// A river's water stands at a level of its own, which follows the lie of the
// land — the land's broad shape (_raw `rs`: continents, the high ground, hills
// and the foot of the mountains, without the finer relief), RIVER_MARGIN
// under it — so rivers come down from the hills to the sea. The level is
// taken in steps of RIVER_STEP blocks (riverLevel), and where it steps down
// the water falls: the column below a step holds a fall up to the level above,
// with a flow on top (TerrainGenerator), which is how the water simulator
// itself would leave it — and with steps of two or more, nothing it could do
// to it spreads (a flow over a fall, unlike one over standing water, cannot
// turn into standing water: WaterSimulator rule 2). Where the land stands
// much higher than the water (TUNNEL_DEPTH: a mountain, a mesa, a sea cliff)
// the river goes through it in a cave. And only where its requirements are
// met — a rare gorge country (`gorge`) away from the mountains, or dry plateau
// country — does a river still run at sea level and cut its valley down to it,
// as every river did before worldGen 3.
const RIVER_MARGIN = 4;       // a river's water level, under the broad lie of the land
const RIVER_STEP = 2;         // its level goes down in steps of this, from the sea's up
const RIVER_TO_SEA = 0.055;   // … and comes down to the sea's this far from the coast, a block per this many
const BANK_BAND = 2.5;        // blocks beyond the water whose ground is held up to keep it in
// A river that runs into standing water at the sea's level — a swamp's pools,
// the sea at its mouth — is part of it where the ground it cut was under that
// water anyway, and where it was less than this over it, by a noise: so its bed
// gives way to the pool's or the sea's a little ahead of it, raggedly, instead
// of running on across it as a stripe of a river's bed (worldGen 4 on).
const STILL_EDGE = 2.0;
const TUNNEL_DEPTH = 14;      // land this far over the water (± noise) and the river goes through it in a cave
const TUNNEL_SIDE = 2;        // a cave river's hollow is this much wider than its water, each side
const GORGE_LO = 0.5, GORGE_HI = 0.62;   // the rare gorge country, on its own noise
/** The level of water whose surface would be at `w` (≥ the sea's): SEA_LEVEL + 2k. */
export function riverLevel(w) {
    return w <= SEA ? SEA : SEA + RIVER_STEP * Math.floor((w - SEA) / RIVER_STEP);
}
// Worlds of worldGen 6 on: the rivers and lakes of the drainage network
// (Hydrology.js), drawn along its stretches from node to node with the
// column's place moved about by a noise (HYDRO_WARP blocks), so a river
// meanders and a lake's shore winds, and the lattice does not show.
const HYDRO_WARP = 26;
const HYDRO_REACH = 120;      // the furthest a river shapes the land from its middle (its valley), with room
const HYDRO_SEGS_STEP = 32;   // far terrain coarser than this has no rivers …
const HYDRO_LAKES_STEP = 128; // … nor, coarser than this, lakes
/** How wide a river carrying q is (before the column's own rw). */
const hydroWidth = (q) => Math.min(8.5, 1 + 1.5 * Math.log2(q / Q0));

// Pass A output, one slot per grid point.
const A_KEYS = ['h', 'C', 'R', 'R2', 'F', 'T', 'H', 'e', 'K', 'ch', 'FL', 'rw', 'sw', 'pl', 'dry', 'isl', 'wd', 'mic', 'rs', 'gz', 'mt', 'tn',
                'hm', 'rn', 'bt', 'iz', 'el', 'bw', 'ie'];
// Pass B/C output over the chunk plus its ring: the height, coast distance,
// nearest river (in widths) and its strength, fjord; the river level of a
// channel column (L, or NO_WATER); the least the ground beside a river must
// stand (bk); a cave river's hollow — its ceiling (tTop, or NO_WATER), the top
// of the ground under it (tLo), its water (tL) — how high caves may come (cc);
// and the ground as it was before any river cut it (lr).
// (hx, hz: the column's place in the drainage network, moved by HYDRO_WARP.)
const B_KEYS = ['h', 'dC', 'rT', 'rs', 'fj', 'L', 'bk', 'tTop', 'tLo', 'tL', 'cc', 'lr', 'hx', 'hz'];

/** Does ring point j of region R hold water? */
const wet = (R, j) => R.wl[j] !== NO_WATER && Math.floor(R.B.h[j]) < R.wl[j];
/** The level of the water at ring point j — standing over it, or in a cave river through it — or NO_WATER. */
function waterLevelAt(R, j) {
    if (wet(R, j)) return R.wl[j];
    const B = R.B;
    return B.tTop[j] !== NO_WATER && B.tL[j] !== NO_WATER ? B.tL[j] : NO_WATER;
}
/** The top block of ring point j if it holds water, else DRY. */
const DRY = 32767;
const wetTop = (R, j) => wet(R, j) ? Math.floor(R.B.h[j]) : DRY;

function makeGrid(keys, n) {
    const g = {};
    for (const k of keys) g[k] = new Float64Array(n);
    return g;
}

/** Scratch for one region() size. */
class RegionBuffers {
    constructor(w, corners = false) {
        this.w = w;
        const nA = (w + 4) * (w + 4), nB = (w + 2) * (w + 2), n = w * w;
        this.A = makeGrid(A_KEYS, nA);
        this.B = makeGrid(B_KEYS, nB);
        // Which ring points anything reads. Pass B is only read at the columns
        // and their side neighbours (slopes, wet neighbours), never at the
        // ring's corners, and pass A only where some needed B point takes a
        // gradient. For one column that is 13 raw points instead of 25. (From
        // worldGen 7 a river's banks look at the corners too, for 21.)
        const wa = w + 4, wb = w + 2;
        this.needB = new Uint8Array(nB);
        this.needA = new Uint8Array(nA);
        for (let ix = 0; ix < wb; ix++) for (let iz = 0; iz < wb; iz++) {
            const inX = ix >= 1 && ix <= w, inZ = iz >= 1 && iz <= w;
            if (!(inX || inZ || corners)) continue;
            this.needB[ix * wb + iz] = 1;
            const a = (ix + 1) * wa + (iz + 1);
            this.needA[a] = this.needA[a + 1] = this.needA[a - 1] = this.needA[a + wa] = this.needA[a - wa] = 1;
        }
        this.wl    = new Int16Array(nB);      // water level, or NO_WATER
        this.lake  = new Uint8Array(nB);      // 1 inside a lake, 3 its shore, 2 its basin side
        // Per column of the inner w×w, index lx * w + lz.
        this.out = {
            top:    new Int16Array(n),        // Y of the top solid block
            water:  new Int16Array(n),        // Y of the water surface, or NO_WATER
            // Lowest top block among the side neighbours that hold water (DRY if
            // none): opening this column above it would show that water's side.
            wetFloor: new Int16Array(n),
            biome:  new Uint8Array(n),
            slope:  new Float32Array(n),
            temp:   new Float32Array(n),      // after altitude cooling (at the surface)
            humid:  new Float32Array(n),
            flags:  new Uint8Array(n),        // COL_* bits
            river:  new Float32Array(n),      // distance from a river's centre, in widths
            // Water standing beside this column higher than its own: it holds a
            // fall up to that level, with a flow on top (NO_WATER: none).
            fall:   new Int16Array(n),
            calm:   new Uint8Array(n),        // 1: no water beside it stands at another level (it may freeze)
            // A cave river through the column: the hollow's ceiling (NO_WATER: none),
            // the top of the ground under it, its water level (NO_WATER: dry).
            tunTop: new Int16Array(n),
            tunLo:  new Int16Array(n),
            tunWater: new Int16Array(n),
            caveCap: new Int16Array(n),       // caves stay below this (32767: no limit of the rivers')
            dry:    new Float32Array(n),
            plateau: new Float32Array(n),
        };
    }
}

export const NO_WATER = -32768;
export { DRY as NO_WET_NEIGHBOUR };
export const COL_LAKE     = 1;    // water here is a lake above the sea
export const COL_RIVER    = 2;    // in a river channel or on its banks
export const COL_NEAR_WET = 4;    // a side neighbour holds water
export const COL_ISLAND   = 8;
export const COL_COAST    = 16;   // within reach of the sea shore
export const COL_SHORE    = 32;   // the flat shore ring right around a lake
export const COL_TUNNEL   = 64;   // a cave river runs under it

// Field seeds: one independent noise per field.
const FIELDS = [
    'warpX', 'warpZ', 'cont', 'inland', 'ero', 'range', 'peak', 'iso', 'hill', 'local',
    'micro', 'high', 'plat', 'mesa', 'dune', 'arch', 'isl', 'temp', 'humi', 'cwarpX',
    'cwarpZ', 'river', 'rwarpX', 'rwarpZ', 'rwidth', 'fjord', 'cliff', 'cliffH', 'weird',
    'jitter', 'lake', 'coastUp', 'creek', 'gorge', 'tunnel', 'hwarpX', 'hwarpZ',
];

export class Geography {
    /**
     * @param {number}   seed
     * @param {BiomeSet} biomes  used by region() / column() to pick biomes
     * @param {object}   [flat]  a Flat world's settings (engine/FlatWorld.js,
     *        normaliseFlat): no land is shaped at all — see _flatRegion
     */
    constructor(seed, biomes, flat = null) {
        this.seed = seed | 0;
        this.biomes = biomes;
        // A river through standing water is that water (see _finish) — in worlds
        // of worldGen 4 on (the BiomeSet says which; without, the newest).
        this.stillRivers = !(biomes?.worldGen < 4);
        // A lake's floor is its bowl, only ever deeper toward the middle
        // (_lakeFloor) — in worlds of worldGen 5 on. Before, it followed the
        // land wherever that was lower than the bowl, rising and falling.
        this.lakeBowls = !(biomes?.worldGen < 5);
        // … and its mountains are the tall ones (TALL), the world being taller.
        this.tall = !(biomes?.worldGen < 5);
        // … and in worlds of worldGen 7 on, fewer and gentler (WIDE), and the biomes bigger (BIOME_SCALE).
        this.wide = !(biomes?.worldGen < 7);
        // … and in worlds of worldGen 8 on, the oceans much deeper (CONTINENT_DEEP).
        this.deep = !(biomes?.worldGen < 8);
        this._cont = this.deep ? CONTINENT_DEEP : CONTINENT;
        this._mtn = this.wide ? WIDE : this.tall ? TALL : LOW;
        this._maxH = this.tall ? MAX_HEIGHT_TALL : MAX_HEIGHT;
        this._soft = this.tall ? PEAK_SOFT_TALL : PEAK_SOFT;
        // Flat worlds: the one height, and the one biome if the world has one
        // (-1: biomes by climate, as in a normal world).
        this.flat = null;
        if (flat) {
            let biome = -1;
            if (flat.mode === 'layers') {
                const b = biomes.byName.get(flat.biome) ?? biomes.byName.get('PLAINS') ?? biomes.byCategory.land[0];
                biome = biomes.list.indexOf(b);
            }
            this.flat = { top: FLAT_TOP, biome };
        }
        this.n = {};
        FIELDS.forEach((name, i) => { this.n[name] = new Simplex(hashSeed(this.seed, 0x5eed, i + 1)); });
        this._bufs = new Map();
        this._lakeCache = new Map();
        this._lakeFloors = new Map();       // lake → its floor worked out (_lakeFloorGrid), least recently used first
        this._lakeFloorBytes = 0;
        this._pt = makeGrid(A_KEYS, 5);        // _preLake scratch: a point and its 4 neighbours
        this._ptB = makeGrid(B_KEYS, 1);
        this._lakesNear = [];
        this._sel = { temperature: 0, humidity: 0, elevation: 0, slope: 0, plateau: 0, weirdness: 0, island: 0, variant: 0 };
        // Rivers and lakes from the drainage network (Hydrology.js), in worlds
        // of worldGen 6 on — the water only ever runs down (the user,
        // 2026-12-06). Before, rivers ran along the zero lines of two noises
        // at the land's lie wherever they went, up and down, and lakes were
        // scattered by cell.
        this._hy = null;
        if (!flat && !(biomes?.worldGen < 6)) {
            const P = makeGrid(A_KEYS, 1);
            this._hy = new Hydrology((x, z, o) => {
                this._raw(x, z, P, 0);
                // The land's lie, as a river's level follows it, with half of
                // the mountains' ridges: rivers keep to the valleys between them.
                const rs = P.rs[0] + 0.5 * P.hm[0];
                o.sea = P.h[0] < SEA - 1 || rs < SEA - 1;
                o.H = o.sea ? Math.min(rs, SEA - 2) : rs;
                o.p = 0.15 + 1.6 * smooth(0.15, 0.7, P.H[0]);
                // Gorge country and dry plateaus: there a river cuts its valley
                // down toward the sea's level (see GORGE_LO).
                const gorge = smooth(GORGE_LO, GORGE_HI, P.gz[0]) * smooth(0.35, 0.1, P.mt[0]);
                const canyon = P.pl[0] * P.dry[0];
                o.cut = gorge > canyon ? gorge : canyon;
            }, { sea: SEA, margin: RIVER_MARGIN, riverLevel });
            this._segs = [];
        }
        // Where a biome's variant takes its place (worldGen 5 on: the sets
        // that have variants). Worked out only then, so older worlds are as they were.
        this._vary = biomes?.hasVariants ? new Simplex(hashSeed(this.seed, 0x5eed, 0x7a71)) : null;
    }

    /** The variant noise at (x, z): about −1 … 1, in patches a few hundred blocks across. */
    _variantAt(x, z) {
        const v = this._vary;
        if (this.wide) return 0.92 * v.noise2(x / 1900, z / 1900) * 1.6 + 0.08 * v.noise2(x / 520 + 13.1, z / 520 - 7.7) * 1.6;
        return 0.74 * v.noise2(x / 360, z / 360) * 1.6 + 0.26 * v.noise2(x / 90 + 13.1, z / 90 - 7.7) * 1.6;
    }

    // ── Pass A: raw fields ───────────────────────────────────────────────────

    /**
     * Temperature and humidity at (x, z), into this._T and this._H. Climate
     * has its own warp, so zones do not simply follow the coasts, and
     * humidity leans against temperature a little: hot country is drier.
     * 3-octave fbm spreads about ±0.29, so both span roughly 0.05–0.95 with
     * the extremes (deserts, ice) the rarer.
     */
    _climate(x, z) {
        const n = this.n;
        if (this.wide) {
            const S = BIOME_SCALE;
            const cx = x + 380 * S * n.cwarpX.fbm2(x, z, 2, 1 / (1600 * S));
            const cz = z + 380 * S * n.cwarpZ.fbm2(x, z, 2, 1 / (1600 * S));
            const T = clamp01(0.5 + 0.8 * n.temp.fbm2(cx, cz, 3, 1 / (5200 * S)));
            this._T = T;
            this._H = clamp01(0.5 + 0.8 * n.humi.fbm2(cx, cz, 3, 1 / (4400 * S)) - 0.3 * (T - 0.5));
            return;
        }
        const cx = x + 380 * n.cwarpX.fbm2(x, z, 2, 1 / 1600);
        const cz = z + 380 * n.cwarpZ.fbm2(x, z, 2, 1 / 1600);
        const T = clamp01(0.5 + 0.8 * n.temp.fbm2(cx, cz, 3, 1 / 5200));
        this._T = T;
        this._H = clamp01(0.5 + 0.8 * n.humi.fbm2(cx, cz, 3, 1 / 4400) - 0.3 * (T - 0.5));
    }

    _raw(x, z, A, i) {
        const n = this.n;

        // Large domain warp: bends coasts and mountain belts into bays,
        // peninsulas and arcs rather than noise blobs.
        const wx = x + 650 * n.warpX.fbm2(x, z, 2, 1 / 2800);
        const wz = z + 650 * n.warpZ.fbm2(x, z, 2, 1 / 2800);

        // Continentalness: < 0 sea, > 0 land.
        let C = n.cont.fbm2(wx, wz, 5, 1 / 5200) * 1.35 + CONT_BIAS;
        // Rare inland seas, deep inside continents.
        const inl = smooth(0.30, 0.44, n.inland.fbm2(x, z, 2, 1 / 3400));
        if (inl > 0) C -= inl * 0.62 * smooth(0.04, 0.32, C);
        const land = smooth(-0.02, 0.24, C);

        // Erosion: 0 rugged … 1 worn flat. Decides where mountains may rise and
        // how hilly, how wide river valleys are.
        const e = smooth(-0.3, 0.3, n.ero.fbm2(x, z, 3, 1 / 2400));

        this._climate(x, z);
        const T = this._T, H = this._H;

        // Mountain belts: long ranges along the zero lines of a warped noise,
        // only where erosion is low and well inland.
        const M = this._mtn;
        const wide = this.wide;
        let rn, belt, isoN, mtn, bw = 0, ie = 0;
        if (wide) {
            // (See WIDE: the land narrows a range, rather than lowering it.)
            rn = n.range.fbm2(wx, wz, 3, M.rangeF);
            const room = smooth(M.eroLo, M.eroHi, e) * smooth(0.03, M.inlandTop, C);
            bw = M.belt * room;
            belt = bw > 1e-4 ? smooth(bw, bw * M.beltEdge, Math.abs(rn)) : 0;
            isoN = n.iso.fbm2(x, z, 2, M.isoF);
            const isoRoom = smooth(0.8, 0.3, e) * smooth(0.03, M.inlandTop, C);
            ie = M.isoEdge + (1 - isoRoom) * 0.5;
            const iso = smooth(ie, ie + M.isoTop - M.isoEdge, isoN) * (1 - belt);
            mtn = belt > iso ? belt : iso;
        } else {
            rn = n.range.fbm2(wx, wz, 3, 1 / 3200);
            belt = smooth(M.belt, M.beltEdge, Math.abs(rn));
            const inland = smooth(0.03, 0.2, C);
            const mBelt = belt * smooth(0.56, 0.2, e) * inland;
            // Lone mountains and massifs away from the belts.
            isoN = n.iso.fbm2(x, z, 2, 1 / 1100);
            const iso = smooth(ISO_EDGE, 0.52, isoN) * smooth(0.75, 0.35, e) * inland * (1 - belt);
            mtn = mBelt > iso ? mBelt : iso;
        }
        let hm = 0, massif = 0;
        if (mtn > 0.001) {
            // A broad massif carrying ridges and the valleys between them. The
            // ridges are kept to slopes the terrain can draw: past a rise of
            // about 1.5 per block, smooth terrain breaks up into spikes, so
            // cliffs are left to the places meant to have them.
            if (wide) {
                const m = Math.pow(mtn, M.mtnPow);
                massif = m * M.massif;
                const pk = n.peak.ridged2(x, z, M.oct, M.ridge, M.gain, 2.1);
                hm = m * (M.base + M.massif + M.ridges * Math.pow(pk, M.ridgePow) * (0.55 + 0.45 * mtn));
            } else {
                massif = Math.pow(mtn, 1.3) * M.massif;
                const pk = n.peak.ridged2(x, z, 4, M.ridge, 0.45, 2.1);
                hm = Math.pow(mtn, 1.3) * (M.base + M.ridges * Math.pow(pk, 1.5) * (0.55 + 0.45 * mtn));
            }
        }

        // Hills and smaller detail. Each octave adds its own slope, and the
        // total has to stay drawable (see the ridges above), so the fine
        // octaves are kept low: rolling ground, not rubble.
        const hillN = n.hill.fbm2(x, z, 3, 1 / 700, 0.45);
        const hills = hillN * (14 + 42 * (1 - e));
        const localN = n.local.fbm2(x, z, 2, 1 / 170);
        const local = localN * (3 + 7 * (1 - e));
        const micro = n.micro.fbm2(x, z, 2, 1 / 30) * 0.65;
        const high  = smooth(-0.05, 0.3, n.high.fbm2(x, z, 3, 1 / 3400)) * (22 + 30 * (1 - e));

        // Plateaus and mesas: flat-topped tiers with cliff sides, commoner in
        // dry climates (where the biomes make them badlands). Never on a
        // mountain, which the tiers would ring with a cliff.
        const dry = smooth(0.58, 0.74, T) * smooth(0.42, 0.26, H);
        const pl = smooth(0.36 - 0.2 * dry, 0.5 - 0.2 * dry, n.plat.fbm2(x, z, 2, 1 / 2100)) * land * (1 - mtn);
        let mesa = 0;
        if (pl > 0.001) {
            // Full height once the plateau region is established, so mesas
            // stand tall instead of dwindling with the region's edge.
            const m = n.mesa.fbm2(x, z, 3, 1 / 320) + 0.02 * micro;
            mesa = smooth(0.06, 0.45, pl) * (8 + 20 * smooth(-0.025, 0.0, m) + 18 * smooth(0.15, 0.175, m) + 14 * smooth(0.3, 0.325, m));
        }

        // Dunes: crescent ridges across the wind in sandy deserts.
        const desert = smooth(0.66, 0.78, T) * smooth(0.34, 0.22, H) * land * (1 - pl) * (1 - mtn);
        let dune = 0;
        if (desert > 0.001) {
            const d = 1 - Math.abs(n.dune.noise2((x * 0.8 + z * 0.6) / 52, (z * 0.8 - x * 0.6) / 150));
            dune = desert * 9 * d * d;
        }

        // Cold rugged coasts: high ground right to the sea, cut by fjords.
        const FL = smooth(0.36, 0.22, T) * smooth(0.62, 0.3, e);
        const coastUp = FL > 0.001 ? FL * smooth(-0.02, 0.1, C) * (26 + 22 * (0.5 + n.coastUp.fbm2(x, z, 2, 1 / 500))) : 0;

        const cont = CONTINENT.at(C);
        let h = cont + land * (high + hills + hm + mesa) + coastUp +
                local * (0.35 + 0.65 * land) + micro * 1.4 + dune;

        // Islands and archipelagos in some stretches of sea.
        let isl = 0;
        if (C < 0.06) {
            const arch = smooth(0.16, 0.38, n.arch.fbm2(x, z, 2, 1 / 2600));
            if (arch > 0) {
                const hi = SEA - 22 + n.isl.fbm2(x, z, 3, 1 / 460) * 190 * arch;
                const w = arch * smooth(0.06, -0.12, C);
                if (hi > h) h += (hi - h) * w;
                isl = w * smooth(SEA - 2, SEA + 3, hi);
            }
        }

        // Worlds of worldGen 8: the sea floor further down (CONTINENT_DEEP),
        // under water already DEEP_FROM deep, fully past DEEP_FULL — so all the
        // land, the shallows by it, the islands and everything worked out from
        // them (the lie of the land the rivers drain by, the biomes) are what
        // they were, and only the sea goes deeper.
        if (this.deep && h < SEA - DEEP_FROM) {
            const d = this._cont.at(C) - cont;
            if (d < 0) h += d * smooth(SEA - DEEP_FROM, SEA - DEEP_FULL, h);
        }
        A.h[i]   = h;
        A.C[i]   = C;
        A.T[i]   = T;
        A.H[i]   = H;
        A.e[i]   = e;
        A.FL[i]  = FL;
        // The broad lie of the land a river's water follows (see RIVER_MARGIN):
        // without the local relief, the mesas and the mountains' ridges.
        A.rs[i]  = cont + land * (high + hills + 0.6 * massif) + coastUp;
        A.mt[i]  = mtn;
        // What a tall mountain's height is capped by (_shape): its share of h,
        // and the range and massif fields it rises from.
        A.hm[i]  = land * hm;
        A.rn[i]  = rn;
        A.bt[i]  = belt;
        A.iz[i]  = isoN;
        A.bw[i]  = bw;
        A.ie[i]  = ie;
        A.gz[i]  = n.gorge.fbm2(x, z, 2, 1 / 3000);
        A.tn[i]  = n.tunnel.noise2(x / 90, z / 90);
        A.sw[i]  = smooth(0.62, 0.74, H) * smooth(0.46, 0.58, T);
        A.pl[i]  = pl;
        A.dry[i] = dry;
        A.isl[i] = isl;
        A.mic[i] = 0.65 * localN + 0.35 * micro;    // swamp hummocks
        A.wd[i]  = n.weird.fbm2(x, z, 2, wide ? 1 / (1900 * BIOME_SCALE) : 1 / 1900) * 2.5;
        // The broad lie of the land a biome is chosen by (worldGen 7 on): the
        // continent, the high ground, the mountains, and only half the hills —
        // not the local relief, the mesas or the dunes.
        A.el[i]  = cont + land * (high + 0.5 * hills + hm) + coastUp;
        // Cliffs: some coasts rise sheer from the water; fjord coasts always.
        const K = smooth(0.12, 0.34, n.cliff.fbm2(x, z, 2, 1 / 1500)) * (0.45 + 0.55 * (1 - e));
        A.K[i]   = K > FL ? K : FL;
        A.ch[i]  = 7 + 17 * clamp01(0.5 + 1.6 * n.cliffH.fbm2(x, z, 2, 1 / 900));

        // Rivers run along the zero lines of one noise, creeks along a finer
        // one, fjords along a third.
        const rwx = x + 200 * n.rwarpX.fbm2(x, z, 2, 1 / 800);
        const rwz = z + 200 * n.rwarpZ.fbm2(x, z, 2, 1 / 800);
        A.R[i]  = n.river.fbm2(rwx, rwz, 2, 1 / 2000);
        A.R2[i] = n.creek.fbm2(rwx, rwz, 2, 1 / 950);
        A.rw[i] = clamp01(0.5 + 1.8 * n.rwidth.fbm2(x, z, 2, 1 / 1500));
        // Only sampled in cold country; anywhere its gradient could be needed
        // (next to a column with FL > 0) is colder than this.
        A.F[i]  = T < 0.42 ? n.fjord.fbm2(wx, wz, 3, 1 / 1200) : 1;
    }

    // ── Pass B: shaping that needs distances ───────────────────────────────

    /**
     * Coast, swamp, fjord and river shaping for the point at A index c, whose
     * side neighbours are xp, xm, zp, zm. Writes B at index j. `g` turns a
     * difference across the neighbours into a gradient per block: 0.5 when they
     * are one block away, 0.5 / step on a coarse lattice (region's step).
     */
    _shape(A, c, xp, xm, zp, zm, B, j, g = 0.5, x = 0, z = 0) {
        let h = A.h[c];
        const C = A.C[c];

        // A tall mountain (worldGen 5) no higher than MTN_SLOPE a block of the
        // distance it stands in from the edge of what it rises from: a belt of
        // the range noise (|rn| under the belt's half width), or a lone massif
        // (its noise over ISO_EDGE, as far as no belt has taken its place).
        // Each distance is the field's margin over its gradient. That is close
        // only near the edge — deep inside, where the noise flattens toward its
        // middle, it swings with the gradient — so it caps rather than shapes:
        // a narrow range, which is all edge, is a ridge as tall as it has room
        // for, and a range of the usual width is untouched.
        const hm = A.hm[c];
        if (this.tall && hm > 0) {
            const rx = (A.rn[xp] - A.rn[xm]) * g, rz = (A.rn[zp] - A.rn[zm]) * g;
            const ix = (A.iz[xp] - A.iz[xm]) * g, iz = (A.iz[zp] - A.iz[zm]) * g;
            let inBelt, inIso;
            if (this.wide) {
                // (worldGen 7: the edge moves with the land too — the belt's
                // width bw, a massif's threshold ie — so the distance is taken
                // across the margin itself, not the noise alone.)
                // (|rn| has a kink on a range's middle line: its slope is the
                // sign there times rn's, or a central difference reads none
                // and the cap is lifted along a line one block wide.)
                const fi = (k) => A.iz[k] - A.ie[k], sg = A.rn[c] < 0 ? -1 : 1;
                const bx = (A.bw[xp] - A.bw[xm]) * g - sg * rx, bz = (A.bw[zp] - A.bw[zm]) * g - sg * rz;
                const jx = (fi(xp) - fi(xm)) * g, jz = (fi(zp) - fi(zm)) * g;
                inBelt = Math.max(A.bw[c] - Math.abs(A.rn[c]), 0) / (Math.sqrt(bx * bx + bz * bz) + 1e-9);
                inIso = Math.max(fi(c), 0) / (Math.sqrt(jx * jx + jz * jz) + 1e-9) * (1 - A.bt[c]);
            } else {
                inBelt = Math.max(this._mtn.belt - Math.abs(A.rn[c]), 0) / (Math.sqrt(rx * rx + rz * rz) + 1e-9);
                inIso = Math.max(A.iz[c] - ISO_EDGE, 0) / (Math.sqrt(ix * ix + iz * iz) + 1e-9) * (1 - A.bt[c]);
            }
            const cap = (this.wide ? this._mtn.slopeCap : MTN_SLOPE) * Math.max(inBelt, inIso);
            if (hm > cap) h -= hm - cap;
        }

        // Distance to the coastline in blocks (positive inland): the
        // continentalness over its gradient.
        const gCx = (A.C[xp] - A.C[xm]) * g, gCz = (A.C[zp] - A.C[zm]) * g;
        const dC = C / (Math.sqrt(gCx * gCx + gCz * gCz) + 1e-9);

        if (dC > -90 && dC < 90) {
            const K = A.K[c];
            if (K > 0.001) {
                if (dC >= 0) {
                    // Sheer rise within a few blocks of the water line, easing
                    // back into the land further in.
                    const top = SEA + A.ch[c] * smooth(-0.5, 4.5, dC);
                    const w = K * smooth(80, 35, dC);
                    if (top > h) h += (top - h) * w;
                } else {
                    // … and deep water at its foot.
                    const foot = SEA - 3 - 9 * smooth(0, -10, dC);
                    const w = K * smooth(-60, -20, dC);
                    if (foot < h) h += (foot - h) * w;
                }
            }
            // Gentle coasts are drawn toward a shallow ramp: wide beaches and a
            // sandy shelf.
            const bw = (1 - K) * smooth(40, 12, Math.abs(dC - 4)) * (1 - A.isl[c]);
            if (bw > 0.001) h += (SEA + 0.35 + 0.09 * dC - h) * bw * 0.85;
        }

        // Swamps: warm, wet lowland pulled to the water line — land and shallow
        // pools in a patchwork.
        const sw = A.sw[c];
        if (sw > 0.001 && h > 54 && h < 80 && C > 0) {
            const w = sw * smooth(80, 68, h) * smooth(54, 60, h) * smooth(0, 0.05, C);
            h += (SEA + 0.25 + 1.8 * A.mic[c] - h) * w * 0.9;
        }

        // Fjords: U-shaped sea inlets cut into cold, rugged coasts, fading
        // into dry glacial valleys inland.
        let fj = 0;
        const FL = A.FL[c];
        if (FL > 0.001) {
            const gx = (A.F[xp] - A.F[xm]) * g, gz = (A.F[zp] - A.F[zm]) * g;
            const dF = Math.abs(A.F[c]) / (Math.sqrt(gx * gx + gz * gz) + 1e-9);
            const W = 7 + 7 * A.rw[c];
            const t = dF / W;
            if (t < 2.4) {
                const bed = SEA - 24 - 8 * A.rw[c];
                const hf = bed + (h - bed) * smooth(0.45, 2.4, t);
                const w = FL * smooth(420, 140, dC) * smooth(-160, -60, dC);
                if (hf < h) { h += (hf - h) * w; fj = w * smooth(2.4, 0.9, t); }
            }
        }

        // Rivers (see RIVER_MARGIN). Two networks, along the zero lines of two
        // noises: rivers, and a finer one of creeks in wetter country. Both
        // have the one water level at any place (its lie of the land, or the
        // sea's in gorge country), so where they cross they join.
        //
        // A channel is carved down under that level and its banks are held up
        // to it (BANK_BAND), so the water is always enclosed; a valley opens
        // over it as far as the land beside stands higher — or, where the land
        // stands TUNNEL_DEPTH over it, the river goes through in a cave (the
        // hollow: tTop, tLo, tL) and the ground above is left as it was.
        // Where a river is weak (dry country, high ground) the channel is not
        // carved as deep and runs dry: that is where a river rises.
        const lr = h;
        let rT = 99, rs = 0;
        let L = NO_WATER, bk = -1e9, tTop = NO_WATER, tLo = 0, tL = NO_WATER, cc = 32767;
        if (this._hy) {
            // Rivers of the drainage network (worldGen 6 on; Hydrology.js). Each
            // stretch runs from one node to the next, its water at the levels of
            // its two ends — the upper end never the lower — in steps between,
            // so along a river the water only ever goes down. Carved, banked, and
            // through high ground in a cave, as below, a stretch at a time.
            const e = A.e[c];
            const canyon = A.pl[c] * A.dry[c];
            const hx = x + HYDRO_WARP * this.n.hwarpX.fbm2(x, z, 2, 1 / 300);
            const hz = z + HYDRO_WARP * this.n.hwarpZ.fbm2(x, z, 2, 1 / 300);
            B.hx[j] = hx; B.hz[j] = hz;
            const segs = this._segs, land = h, rwk = 0.75 + 0.5 * A.rw[c];
            let open = h, chT = 99, tunT = 99, Lch = NO_WATER, bkv = -1e9;
            for (let k = 0; k < segs.length; k++) {
                const s = segs[k];
                if (hx < s.x0 || hx > s.x1 || hz < s.z0 || hz > s.z1) continue;
                const dx = s.bx - s.ax, dz = s.bz - s.az, l2 = dx * dx + dz * dz;
                let t = l2 > 0 ? ((hx - s.ax) * dx + (hz - s.az) * dz) / l2 : 0;
                if (t < 0) t = 0; else if (t > 1) t = 1;
                const ex = s.ax + dx * t - hx, ez = s.az + dz * t - hz;
                const dR = Math.sqrt(ex * ex + ez * ez);
                const W = s.W * rwk;
                // Its level here, and the highest the water beside it can stand:
                // its level a bank's width upstream.
                let Lv = riverLevel(s.la + (s.lb - s.la) * t);
                const tb = l2 > 0 ? t - (W + BANK_BAND) / Math.sqrt(l2) : 0;
                let Lb = riverLevel(s.la + (s.lb - s.la) * (tb > 0 ? tb : 0));
                // Over ground under the sea's level the river is the sea's, and at
                // its mouth over low ground by it (only there: anywhere else it
                // would be a dip in the river, which climbs out of it again).
                if (land < SEA + 0.5 || (s.lb === SEA && land < Math.min(Lv + 0.5, SEA + 6))) Lv = Lb = SEA;
                let Vc = W * (2.2 + 8 * e) + 5;
                Vc += (W * 1.2 + 3 - Vc) * canyon;
                const Vd = W * (1.6 + 3 * e) + 4;
                const V = Vd + (Vc - Vd) * s.cut;
                const tunnel = s.cut < 0.5 && land - Lv > TUNNEL_DEPTH + 2.5 * A.tn[c];
                const airW = W + TUNNEL_SIDE;
                if (dR >= (tunnel ? airW + 3 : Math.max(V, W + BANK_BAND))) continue;
                const t1 = dR / W;
                if (t1 < rT) { rT = t1; rs = 1; }
                const bed = Lv - 1.6 - 0.42 * W;
                if (tunnel) {
                    if (dR < airW + 3 && bed - 3 < cc) cc = Math.floor(bed - 3);
                    if (dR >= airW || t1 >= tunT) continue;
                    const lo = t1 < 1 ? bed + (Lv + 0.4 - bed) * t1 * t1 : Lb + 0.4;
                    const top = Lb + 1 + (3 + 1.6 * (A.tn[c] + 1)) * Math.sqrt(Math.max(0, 1 - (dR / airW) ** 2));
                    if (Math.floor(top) <= Math.floor(lo)) continue;
                    tunT = t1;
                    tTop = Math.floor(top); tLo = Math.floor(lo);
                    tL = tLo < Lv ? Lv : NO_WATER;
                    continue;
                }
                const hr = t1 < 1
                    ? bed + (Lv + 0.4 - bed) * t1 * t1
                    : Lv + 0.4 + (land - Lv - 0.4) * smooth(W, V, dR);
                if (hr < open) open = hr;
                if (t1 < 1 && Math.floor(hr) < Lv) { if (t1 < chT) { chT = t1; Lch = Lv; } }
                else if (dR < W + BANK_BAND && Lb + 0.4 > bkv) bkv = Lb + 0.4;
            }
            // A channel in the open wins over a cave beside it (where a river
            // comes out of one).
            if (chT < 99) { tTop = NO_WATER; tL = NO_WATER; }
            if (tTop === NO_WATER) {
                if (open < h) h = open;
                if (chT < 99) L = Lch;
                else if (bkv > -1e9 && land >= SEA) { bk = bkv; if (h < bk) h = bk; }
            }
        } else {
            const e = A.e[c];
            const canyon = A.pl[c] * A.dry[c];
            const humid = smooth(0.12, 0.38, A.H[c]);
            // The water's level here: the lie of the land, down to the sea's near
            // the coast and in swamps; the sea's outright in gorge country.
            let W0 = A.rs[c] - RIVER_MARGIN;
            const toSea = SEA - 0.5 + RIVER_TO_SEA * (dC > 0 ? dC : 0);
            if (W0 > toSea) W0 = toSea;
            if (sw > 0.001) W0 += (SEA - W0) * sw * smooth(0, 0.05, C);
            if (W0 < SEA) W0 = SEA;
            const gorge = smooth(GORGE_LO, GORGE_HI, A.gz[c]) * smooth(0.35, 0.1, A.mt[c]);
            const cut = gorge > canyon ? gorge : canyon;
            let Weff = W0 + (SEA - W0) * cut;
            // Over ground under the sea (a fjord cut deep inland, a bay), or low
            // ground near it that is under the river's level, the river is at
            // the sea's level: it falls into the inlet where the land drops,
            // rather than crossing it on its own level as a ridge of water.
            if (h < Math.min(Weff + 0.5, SEA + 6)) Weff = SEA;
            const Lv = riverLevel(Weff);
            const Lb = riverLevel(Weff + 0.6);       // as high as the water beside can stand
            // Through the land in a cave where it stands high over the water;
            // never where the river cuts its own valley.
            const tunnel = cut < 0.5 && h - Weff > TUNNEL_DEPTH + 2.5 * A.tn[c];
            const land = h;
            let open = h, chT = 99, inBand = false, tunT = 99;
            for (let net = 0; net < 2; net++) {
                const F = net === 0 ? A.R : A.R2;
                const gx = (F[xp] - F[xm]) * g, gz = (F[zp] - F[zm]) * g;
                const dR = Math.abs(F[c]) / (Math.sqrt(gx * gx + gz * gz) + 1e-9);
                const W = net === 0 ? 2.2 + 6.5 * A.rw[c] * (0.55 + 0.6 * e) : 1.1 + 1.6 * A.rw[c];
                // A valley as wide as the old sea-level rivers' where the river
                // cuts its own (a canyon in dry plateau country), narrower where
                // it only follows the land down.
                let Vc = net === 0 ? W * (2.2 + 8 * e) + 5 : W * (2 + 5 * e) + 3;
                Vc += (W * 1.2 + 3 - Vc) * canyon;
                const Vd = net === 0 ? W * (1.6 + 3 * e) + 4 : W * (1.5 + 2.5 * e) + 3;
                const V = Vd + (Vc - Vd) * cut;
                const airW = W + TUNNEL_SIDE;
                const reach = tunnel ? airW + 3 : Math.max(V, W + BANK_BAND);
                if (dR >= reach) continue;
                // How strong it is here: rivers fade out on high ground and in dry
                // country, creeks keep to lower, wetter land.
                const high = net === 0
                    ? smooth(150, 115, Weff) + (Math.max(smooth(158, 108, h), canyon) - smooth(150, 115, Weff)) * cut
                    : smooth(135, 100, Weff) * smooth(0.3, 0.55, A.H[c]);
                const s = net === 0 ? high * (0.45 + 0.55 * humid) : high;
                if (s <= 0) continue;
                const t = dR / W;
                if (t < rT) { rT = t; rs = s; }
                const bed = net === 0 ? Lv - 1.6 - 0.42 * W : Lv - 1.1 - 0.4 * W;
                if (tunnel) {
                    if (dR < airW + 3 && bed - 3 < cc) cc = Math.floor(bed - 3);
                    if (dR >= airW || t >= tunT) continue;
                    // The floor of the hollow (the river's bed, then its banks), up
                    // toward the water as the river weakens; its ceiling an arch over it.
                    let lo = t < 1 ? bed + (Lv + 0.4 - bed) * t * t : Lb + 0.4;
                    lo += (Lb + 1.5 - lo) * (1 - s);
                    const head = (3 + 1.6 * (A.tn[c] + 1)) * s;
                    const top = Lb + 1 + head * Math.sqrt(Math.max(0, 1 - (dR / airW) ** 2));
                    if (Math.floor(top) <= Math.floor(lo)) continue;
                    tunT = t;
                    tTop = Math.floor(top); tLo = Math.floor(lo);
                    tL = tLo < Lv ? Lv : NO_WATER;
                    continue;
                }
                const hr = t < 1
                    ? bed + (Lv + 0.4 - bed) * t * t
                    : Lv + 0.4 + (land - Lv - 0.4) * smooth(W, V, dR);
                const carved = land + (hr - land) * s;
                if (carved < open) open = carved;
                if (t < 1 && Math.floor(carved) < Lv) { if (t < chT) chT = t; }
                // (Only beside a river with water in it: its middle carved under the level.)
                else if (dR < W + BANK_BAND && Math.floor(land + (bed - land) * s) < Lv) inBand = true;
            }
            if (!tunnel) {
                if (open < h) h = open;
                if (chT < 99) L = Lv;
                // Ground beside the water, or by it where the river runs dry,
                // stands at least as high as any water beside can — on land.
                // Not under the sea, where a river's line runs on out from the
                // coast: there the water beside it is the sea's, and where the
                // river stands higher it falls into it (_finish). (Raised, the
                // sea floor stood up out of the water in two lines of land.)
                else if (inBand && land >= SEA) { bk = Lb + 0.4; if (h < bk) h = bk; }
            }
        }

        B.h[j] = h;
        B.dC[j] = dC;
        B.rT[j] = rT;
        B.rs[j] = rs;
        B.fj[j] = fj;
        B.L[j] = L;
        B.bk[j] = bk;
        B.tTop[j] = tTop;
        B.tLo[j] = tLo;
        B.tL[j] = tL;
        B.cc[j] = cc;
        B.lr[j] = lr;
    }

    // ── Pass C: lakes ─────────────────────────────────────────────────────

    // ── The drainage network (worldGen 6 on) ──────────────────────────────

    /**
     * The network's rivers that can reach the w×w columns at (ox, oz), into
     * this._segs, each with its width and the box it can shape (its reach
     * round it) — none on far terrain coarser than HYDRO_SEGS_STEP.
     */
    _hydroRivers(ox, oz, w, step) {
        const hy = this._hy, out = this._segs;
        hy.begin();
        out.length = 0;
        if (step > HYDRO_SEGS_STEP) return;
        const m = HYDRO_WARP + HYDRO_REACH + 1.5 * HYDRO_STEP;
        const raw = hy.rivers(ox - step - m, oz - step - m, ox + w * step + m, oz + w * step + m, this._rawSegs ??= []);
        for (let k = 0; k < raw.length; k++) {
            const r = raw[k];
            // A spring is a pool a little wider than the river it starts.
            const W = r.spring ? 1.8 + 0.8 * hydroWidth(r.q) : hydroWidth(r.q);
            const reach = W * 1.25 * 10.2 + 6;
            out.push({
                ax: r.ax, az: r.az, bx: r.bx, bz: r.bz, la: r.la, lb: r.lb, cut: r.cut, W,
                x0: Math.min(r.ax, r.bx) - reach, x1: Math.max(r.ax, r.bx) + reach,
                z0: Math.min(r.az, r.bz) - reach, z1: Math.max(r.az, r.bz) + reach,
            });
        }
    }

    /**
     * The network's lake at ring point j (its place moved: B.hx, B.hz), if one
     * is: of the four nodes round it, the lake any is in — there is never more
     * than one (two lakes' nodes are never neighbours: they would be one lake).
     * Its basin is the land's lie across the four, smoothed — no smaller relief
     * on a lake's floor — and at least a block and a half deep at its nodes, so
     * every lake of the network holds water (a shallow one, by the lattice,
     * would be dry). Under its water the ground is the basin, but for land that
     * stands well out of it (an island); round it, the shore is held at the
     * water's level, but for a river's channel running out of it or in.
     * Returns the height; sets this._lakeLevel and this._lakeState as
     * _applyLakes does.
     */
    _hydroLake(B, j, h) {
        this._lakeLevel = NO_WATER;
        this._lakeState = 0;
        const hy = this._hy, S = HYDRO_STEP;
        const u = B.hx[j] / S, v = B.hz[j] / S;
        const i0 = Math.floor(u), j0 = Math.floor(v), fu = u - i0, fv = v - j0;
        const n00 = hy.node(i0, j0), n10 = hy.node(i0 + 1, j0), n01 = hy.node(i0, j0 + 1), n11 = hy.node(i0 + 1, j0 + 1);
        const l00 = hy.lakeOf(n00), l10 = hy.lakeOf(n10), l01 = hy.lakeOf(n01), l11 = hy.lakeOf(n11);
        const L = l00 ?? l10 ?? l01 ?? l11;
        if (L === null) return h;
        const w00 = (1 - fu) * (1 - fv), w10 = fu * (1 - fv), w01 = (1 - fu) * fv, w11 = fu * fv;
        const Hb = n00.H * w00 + n10.H * w10 + n01.H * w01 + n11.H * w11;
        const i00 = l00 === L ? 1 : 0, i10 = l10 === L ? 1 : 0, i01 = l01 === L ? 1 : 0, i11 = l11 === L ? 1 : 0;
        const fw = i00 * w00 + i10 * w10 + i01 * w01 + i11 * w11;
        const lv = L.level;
        const T = lv + 1 - 3 * fw;
        const basin = Math.min(Hb, T);
        if (basin < lv) {
            h = basin + (h - basin) * smooth(lv, lv + 3, h);
            this._lakeLevel = lv;
            this._lakeState = h < lv ? 1 : h < lv + 2 ? 3 : 2;
            return h;
        }
        // Out of the water: how far from its edge, by the basin's slope here
        // (of whichever of its two parts it is). Within LAKE_BANK blocks the
        // ground is held at the water's level, and beyond, as round the lakes
        // of older worlds, it is kept between a floor that falls away and a
        // ceiling that rises at LAKE_RISE, so the lake lies in a basin.
        let ax, az;
        if (T < Hb) {
            ax = -3 * ((i10 - i00) * (1 - fv) + (i11 - i01) * fv);
            az = -3 * ((i01 - i00) * (1 - fu) + (i11 - i10) * fu);
        } else {
            ax = (n10.H - n00.H) * (1 - fv) + (n11.H - n01.H) * fv;
            az = (n01.H - n00.H) * (1 - fu) + (n11.H - n10.H) * fu;
        }
        const gr = Math.sqrt(ax * ax + az * az) / S;
        const s = (basin - lv) / (gr > 0.02 ? gr : 0.02);
        if (s < LAKE_BANK + LAKE_SLOPE) {
            const t = s > LAKE_BANK ? s - LAKE_BANK : 0;
            const ceil = lv + 0.6 + t * LAKE_RISE, floor = lv + 0.6 - t * 0.6;
            if (h > ceil) h = ceil;
            // (Not across a river's channel, which runs out of the lake or in.)
            if (h < floor && B.L[j] === NO_WATER) h = floor;
            this._lakeState = s < LAKE_BANK ? 3 : 2;
        }
        return h;
    }

    /** Height after passes A and B at one point (lake placement only). */
    _preLake(x, z) {
        const P = this._pt;
        this._raw(x, z, P, 0);
        this._raw(x + 1, z, P, 1);
        this._raw(x - 1, z, P, 2);
        this._raw(x, z + 1, P, 3);
        this._raw(x, z - 1, P, 4);
        this._shape(P, 0, 1, 2, 3, 4, this._ptB, 0);
        return this._ptB;
    }

    /** The lake of one kind in one cell, or null. Deterministic, cached. */
    _lake(k, gx, gz) {
        const key = `${k},${gx},${gz}`;
        const hit = this._lakeCache.get(key);
        if (hit !== undefined) return hit;
        if (this._lakeCache.size > LAKE_CACHE_MAX) this._lakeCache.clear();
        const lake = this._resolveLake(k, gx, gz);
        this._lakeCache.set(key, lake);
        return lake;
    }

    _resolveLake(k, gx, gz) {
        const K = LAKE_KINDS[k];
        const h1 = hashSeed(this.seed, gx, gz, 0x1a4e + k);
        if ((h1 & 0xffff) / 0x10000 >= K.chance) return null;
        const h2 = hashSeed(h1, gx, gz, 7);
        const margin = K.reach;
        const span = K.cell - 2 * margin;
        const x = gx * K.cell + margin + ((h1 >>> 16) / 0x10000) * span;
        const z = gz * K.cell + margin + ((h2 & 0xffff) / 0x10000) * span;
        const r = K.r[0] + ((h2 >>> 16) / 0x10000) * (K.r[1] - K.r[0]);
        const depth = K.depth[0] + (hashSeed(h2, 3) / 0x100000000) * (K.depth[1] - K.depth[0]);

        // A smaller lake whose reach meets a bigger one's is dropped, so no two
        // lakes ever shape the same column.
        const reach = lakeReach(r);
        for (let b = 0; b < k; b++) {
            const B = LAKE_KINDS[b];
            const bx = Math.floor(x / B.cell), bz = Math.floor(z / B.cell);
            for (let ix = bx - 1; ix <= bx + 1; ix++) for (let iz = bz - 1; iz <= bz + 1; iz++) {
                const o = this._lake(b, ix, iz);
                if (o && Math.hypot(o.x - x, o.z - z) < o.reach + reach) return null;
            }
        }

        // The land here decides whether a lake fits and where its water stands:
        // flat enough across, not in the sea or on a river, and the level just
        // under the lowest point of its rim so the rim holds it.
        const c = this._preLake(Math.round(x), Math.round(z));
        if (c.rT[0] < 4 || c.dC[0] < 40 || c.h[0] < SEA + 3) return null;
        const hc = c.h[0];
        let lo = Infinity, hi = -Infinity;
        const rr = r * 1.15;
        for (let a = 0; a < 8; a++) {
            const ang = a * Math.PI / 4 + (h1 & 7) * 0.1;
            const p = this._preLake(Math.round(x + Math.cos(ang) * rr), Math.round(z + Math.sin(ang) * rr));
            if (p.rT[0] < 3) return null;
            const v = p.h[0];
            if (v < lo) lo = v;
            if (v > hi) hi = v;
        }
        if (hi - lo > 0.5 * r + 6) return null;
        // On a river's step (riverLevel), so where one meets a river the two
        // stand level or a whole step apart, and the water falls between.
        const level = riverLevel(Math.floor(lo) - 1);
        if (level < SEA + 2) return null;
        // A centre far above the water would make the lake a pit in a hill.
        if (hc > level + 6 + 0.1 * r) return null;
        return {
            x, z, r, depth, level, reach,
            // Where this lake reads its shoreline wobble, so lakes differ.
            ox: ((h2 >>> 8) & 0xfff) * 1.37, oz: ((h1 >>> 4) & 0xfff) * 1.73,
        };
    }

    /** Lakes whose reach touches the box [x0, x1] × [z0, z1]. */
    _collectLakes(x0, z0, x1, z1) {
        const list = this._lakesNear;
        list.length = 0;
        for (let k = 0; k < LAKE_KINDS.length; k++) {
            const K = LAKE_KINDS[k];
            const gx0 = Math.floor((x0 - K.reach) / K.cell), gx1 = Math.floor((x1 + K.reach) / K.cell);
            const gz0 = Math.floor((z0 - K.reach) / K.cell), gz1 = Math.floor((z1 + K.reach) / K.cell);
            for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
                const L = this._lake(k, gx, gz);
                if (!L) continue;
                if (L.x + L.reach < x0 || L.x - L.reach > x1 || L.z + L.reach < z0 || L.z - L.reach > z1) continue;
                list.push(L);
            }
        }
        return list;
    }

    /**
     * Apply the lakes in `lakes` to the column at (x, z) whose height is h.
     * Returns the new height; sets this._lakeLevel (or NO_WATER) and
     * this._lakeState (0 none, 1 in the lake, 3 on its flat shore, 2 on the
     * basin side beyond).
     *
     * Inside the shore every column is at least one block under the level, and
     * the first LAKE_BANK blocks outside it are held at the level or above, so
     * the water is always enclosed — even where a river valley or a slope runs
     * past (it becomes a dam). Higher ground around is sloped down to that
     * shore, so the lake lies in a basin rather than at the foot of a wall.
     * The shore wobbles on noise scaled to the lake, gently enough that
     * neighbouring columns never jump past the bank.
     */
    _applyLakes(x, z, h, lakes) {
        this._lakeLevel = NO_WATER;
        this._lakeState = 0;
        for (let i = 0; i < lakes.length; i++) {
            const L = lakes[i];
            const dx = x - L.x, dz = z - L.z;
            const d2 = dx * dx + dz * dz;
            if (d2 > L.reach * L.reach) continue;
            const re = L.r * this._lakeWob(L, x, z);
            const d = Math.sqrt(d2);
            if (d < re) {
                if (this.lakeBowls) {
                    h = this._lakeFloor(L, x, z, d / re);
                } else {
                    const q = d / re;
                    const bowl = L.level - 0.7 - L.depth * Math.pow(1 - q * q, 0.8);
                    if (bowl < h) h = bowl;
                }
                this._lakeLevel = L.level;
                this._lakeState = 1;
                return h;
            }
            const out = d - re;
            if (out < LAKE_BANK + LAKE_SLOPE) {
                // Held between a floor that keeps the water in and a ceiling
                // that slopes the land down to it: a flat shore right at the
                // water, then a basin side. The floor wins at the shore.
                const s = Math.max(0, out - LAKE_BANK);
                const floor = L.level + 0.6 - s * 0.6;
                const ceil = L.level + 0.6 + s * LAKE_RISE;
                if (h > ceil) h = ceil;
                if (h < floor) h = floor;
                if (this._lakeState === 0) this._lakeState = out < LAKE_BANK ? 3 : 2;
            }
        }
        return h;
    }

    /** How far out a lake's shore is at (x, z), as a multiple of its r. */
    _lakeWob(L, x, z) {
        const s = 0.7 * L.r;
        return 1 + 0.24 * this.n.lake.noise2(x / s + L.ox, z / s + L.oz) +
                   0.08 * this.n.lake.noise2(x / (0.3 * L.r) - L.oz, z / (0.3 * L.r) + L.ox);
    }

    /**
     * The floor of a lake (worldGen 5 on) at (x, z): the bowl alone, whatever
     * the land under it was, and only ever deeper on the way in to the middle
     * (the user, 2026-12-05: lakes "go up and down … They should only go
     * straight or down. Never up in any way").
     *
     * The bowl goes by q, how far out a column is toward the shore (0 the
     * middle, 1 the shore). The shore wobbles, so going in along a straight
     * line q can grow for a while, and a bay behind a narrow neck has a middle
     * of its own: both were the floor rising toward the middle. So each lake
     * works out once, over a grid of its columns (_lakeFloorGrid), the way in
     * through its water — a breadth-first walk out from the middle — and a
     * column's q is the larger of its own and that of the shallowest of its
     * neighbours one step further in. From any column of a lake there is then
     * a way in to its middle, through the water, on which the floor never
     * rises.
     */
    _lakeFloor(L, x, z, q) {
        const G = this._lakeFloorGrid(L);
        const i = (Math.round(x) - G.x0) + (Math.round(z) - G.z0) * G.w;
        const qe = Math.round(x) >= G.x0 && Math.round(x) < G.x0 + G.w && Math.round(z) >= G.z0 && Math.round(z) < G.z0 + G.w ? G.qe[i] : 1;
        if (qe > q) q = qe;
        if (q > 1) q = 1;
        return L.level - 0.7 - L.depth * Math.pow(1 - q * q, 0.8);
    }

    /** A lake's floor, worked out once: each column's q on the way in (see _lakeFloor). Kept while there is room (LAKE_FLOOR_BYTES). */
    _lakeFloorGrid(L) {
        let G = this._lakeFloors.get(L);
        if (G) { this._lakeFloors.delete(L); this._lakeFloors.set(L, G); return G; }
        const R = L.r * LAKE_WOBBLE + 1;
        const x0 = Math.floor(L.x - R) - 1, z0 = Math.floor(L.z - R) - 1, w = Math.ceil(2 * R) + 3, n = w * w;
        const q = new Float32Array(n).fill(2);          // 2: not the lake's
        for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
            const x = x0 + i, z = z0 + j, dx = x - L.x, dz = z - L.z, d2 = dx * dx + dz * dz;
            if (d2 >= R * R) continue;
            const re = L.r * this._lakeWob(L, x, z), d = Math.sqrt(d2);
            if (d < re) q[i + j * w] = d / re;
        }
        // Out from the middle, a step at a time through the lake's columns.
        const qe = new Float32Array(n).fill(1), g = new Int32Array(n).fill(-1), order = new Int32Array(n);
        const c = (Math.round(L.x) - x0) + (Math.round(L.z) - z0) * w;
        let head = 0, tail = 0;
        if (q[c] < 2) { g[c] = 0; order[tail++] = c; }
        while (head < tail) {
            const k = order[head++], i = k % w;
            let inner = -1;
            for (let s = 0; s < 4; s++) {
                const m = s === 0 ? (i > 0 ? k - 1 : -1) : s === 1 ? (i < w - 1 ? k + 1 : -1) : s === 2 ? k - w : k + w;
                if (m < 0 || m >= n || q[m] >= 2) continue;
                if (g[m] < 0) { g[m] = g[k] + 1; order[tail++] = m; }
                else if (g[m] === g[k] - 1 && qe[m] > inner) inner = qe[m];
            }
            qe[k] = Math.min(1, Math.max(q[k], inner));
        }
        G = { x0, z0, w, qe };
        this._lakeFloors.set(L, G);
        this._lakeFloorBytes += qe.byteLength;
        for (const [k, v] of this._lakeFloors) {
            if (this._lakeFloorBytes <= LAKE_FLOOR_BYTES || k === L) break;
            this._lakeFloors.delete(k);
            this._lakeFloorBytes -= v.qe.byteLength;
        }
        return G;
    }

    // ── Regions and columns ────────────────────────────────────────────────

    _buffers(w) {
        let b = this._bufs.get(w);
        if (!b) { b = new RegionBuffers(w, this.wide); this._bufs.set(w, b); }
        this._lv9 ??= new Int32Array(9);
        return b;
    }

    /**
     * Everything about the w×w columns whose lowest corner is (ox, oz).
     * The returned arrays are scratch, reused by the next call with the same w;
     * index lx * w + lz.
     *
     * `step` > 1 samples a coarse lattice instead, one column every `step`
     * blocks, for far terrain (FarTiles.js). Everything that needs a gradient —
     * the distances to coasts, rivers and fjords, and the slope — then takes it
     * across the lattice rather than across one block. The fields are far
     * smoother than that at every step far terrain uses, so the land comes out
     * the same shape; it is exact only at step 1, and a river narrower than the
     * step shows only where a sample happens to fall in it.
     */
    region(ox, oz, w = 16, step = 1) {
        if (this.flat) return this._flatRegion(ox, oz, w, step);
        const R = this._buffers(w);
        const A = R.A, B = R.B;
        const wa = w + 4, wb = w + 2;
        const g = 0.5 / step;

        // Pass A over the columns plus a ring of two.
        const needA = R.needA, needB = R.needB;
        for (let ix = 0; ix < wa; ix++) {
            const x = ox + (ix - 2) * step;
            for (let iz = 0; iz < wa; iz++) {
                const i = ix * wa + iz;
                if (needA[i]) this._raw(x, oz + (iz - 2) * step, A, i);
            }
        }

        // Pass B over the columns plus a ring of one.
        if (this._hy) this._hydroRivers(ox, oz, w, step);
        for (let ix = 0; ix < wb; ix++) {
            for (let iz = 0; iz < wb; iz++) {
                const j = ix * wb + iz;
                if (!needB[j]) continue;
                const c = (ix + 1) * wa + (iz + 1);
                this._shape(A, c, c + wa, c - wa, c + 1, c - 1, B, j, g, ox + (ix - 1) * step, oz + (iz - 1) * step);
            }
        }

        // Pass C: lakes, and where water stands.
        const hyLakes = this._hy !== null && step <= HYDRO_LAKES_STEP;
        const lakes = this._hy ? this._lakesNear : this._collectLakes(ox - step, oz - step, ox + w * step, oz + w * step);
        if (this._hy) lakes.length = 0;
        for (let ix = 0; ix < wb; ix++) {
            for (let iz = 0; iz < wb; iz++) {
                const j = ix * wb + iz;
                if (!needB[j]) continue;
                let h = B.h[j];
                let wl = NO_WATER, state = 0;
                if (hyLakes) {
                    h = this._hydroLake(B, j, h);
                    wl = this._lakeLevel;
                    state = this._lakeState;
                } else if (lakes.length) {
                    h = this._applyLakes(ox + (ix - 1) * step, oz + (iz - 1) * step, h, lakes);
                    wl = this._lakeLevel;
                    state = this._lakeState;
                }
                // The very highest peaks are squashed toward MAX_HEIGHT rather
                // than cut flat.
                const soft = this._soft, top = this._maxH;
                if (h > soft) h = soft + (top - soft) * Math.tanh((h - soft) / (top - soft));
                if (h < MIN_HEIGHT) h = MIN_HEIGHT;
                // A lake's slope never takes the ground beside a river below its
                // water — but inside the lake it is the lake's (its water and the
                // river's meet level, or a step apart with a fall: _finish).
                if (state !== 1 && h < B.bk[j]) h = B.bk[j];
                if (wl === NO_WATER && B.L[j] !== NO_WATER && Math.floor(h) < B.L[j]) wl = B.L[j];
                if (wl === NO_WATER && h < SEA) wl = SEA;
                B.h[j] = h;
                R.wl[j] = wl;
                R.lake[j] = state;
            }
        }

        this._finish(R, ox, oz, step, g);
        return R.out;
    }

    /**
     * region() in a Flat world: every column level at the same height, dry,
     * with no slope, river or coast. Only the climate is left of the
     * geography — the same fields, so a seed keeps its hot and cold country —
     * and it picks the biome (land biomes only, their borders wound as in
     * _finish) unless the world has one biome throughout.
     */
    _flatRegion(ox, oz, w, step) {
        const O = this._buffers(w).out;
        const F = this.flat, sel = this._sel, jit = this.n.jitter;
        for (let lx = 0; lx < w; lx++) {
            for (let lz = 0; lz < w; lz++) {
                const x = ox + lx * step, z = oz + lz * step;
                const o = lx * w + lz;
                this._climate(x, z);
                const T = this._T, H = this._H;
                let biome = F.biome;
                if (biome < 0) {
                    const bx = x + 34 * jit.noise2(x / 120, z / 120) + 10 * jit.noise2(x / 37 + 31.7, z / 37 - 12.2);
                    const bz = z + 34 * jit.noise2(x / 120 + 77.1, z / 120 - 4.4) + 10 * jit.noise2(x / 37 - 50.3, z / 37 + 8.8);
                    this._climate(bx, bz);
                    sel.temperature = this._T;
                    sel.humidity    = this._H;
                    sel.elevation   = F.top;
                    sel.slope       = 0;
                    sel.plateau     = 0.1 * jit.noise2(x / 46 - 9.9, z / 46 + 3.3);
                    sel.weirdness   = 0;
                    sel.island      = 0;
                    if (this._vary) sel.variant = this._variantAt(bx, bz);
                    biome = this.biomes.select('land', sel);
                }
                O.top[o]      = F.top;
                O.water[o]    = NO_WATER;
                O.wetFloor[o] = DRY;
                O.biome[o]    = biome;
                O.slope[o]    = 0;
                O.temp[o]     = T;
                O.humid[o]    = H;
                O.flags[o]    = 0;
                O.river[o]    = 99;
                O.dry[o]      = 0;
                O.plateau[o]  = 0;
                O.fall[o]     = NO_WATER;
                O.calm[o]     = 1;
                O.tunTop[o]   = NO_WATER;
                O.tunLo[o]    = 0;
                O.tunWater[o] = NO_WATER;
                O.caveCap[o]  = 32767;
            }
        }
        return O;
    }

    /** Per-column results and biomes for the inner w×w. */
    _finish(R, ox, oz, step, g) {
        const w = R.w, wa = w + 4, wb = w + 2;
        const A = R.A, B = R.B, O = R.out;
        const sel = this._sel;
        for (let lx = 0; lx < w; lx++) {
            for (let lz = 0; lz < w; lz++) {
                const x = ox + lx * step, z = oz + lz * step;
                const j = (lx + 1) * wb + (lz + 1);
                const a = (lx + 2) * wa + (lz + 2);
                const o = lx * w + lz;
                const h = B.h[j];
                let top = Math.floor(h);
                const wl = R.wl[j];
                const water = wl !== NO_WATER && top < wl ? wl : NO_WATER;

                // The water beside: the highest it stands (any), and whether any
                // stands at another level than this column's own (`calm` not).
                const own = waterLevelAt(R, j);
                let besideTop = NO_WATER, calm = 1;
                for (const k of [j + wb, j - wb, j + 1, j - 1]) {
                    const lv = waterLevelAt(R, k);
                    if (lv === NO_WATER) continue;
                    if (own !== NO_WATER && lv !== own) calm = 0;
                    if (lv > besideTop) besideTop = lv;
                }
                // Dry ground beside water stands at least as high as it — a
                // river's step down a slope can be steeper than its banks were
                // made for — and so does the floor of a dry cave beside it.
                let tTop = B.tTop[j], tLo = B.tLo[j];
                const tWater = tTop !== NO_WATER && B.tL[j] !== NO_WATER && tLo < B.tL[j] ? B.tL[j] : NO_WATER;
                if (besideTop !== NO_WATER) {
                    if (water === NO_WATER && tTop === NO_WATER && top < besideTop) top = besideTop;
                    if (tTop !== NO_WATER && tWater === NO_WATER && tLo < besideTop) {
                        tLo = besideTop;
                        if (tLo >= tTop) tTop = NO_WATER;
                    }
                }

                // (worldGen 7) A bank that holds water up: a block higher than it.
                // Held only level with it, a smooth bank comes down to the water's
                // edge on one side and to the lower ground on the other, a low
                // crest under the water's surface, and the surface hung over it in
                // the air (the user, 2026-12-07: "Water needs to adapt to mesh to
                // avoid making water surface appear floating over a slope"). So a
                // bank between water and land lower than it, or beside a river's
                // step (water at two levels a step apart round it), stands a block
                // over the higher water: a fall is in a little gorge, and a pool on
                // a hillside has a rim. (Water and dry ground are each column of
                // the 3 × 3 round it; a dry one beside water within it will itself
                // be held up to that water.)
                if (this.wide && water === NO_WATER && tTop === NO_WATER) {
                    const lv = this._lv9;
                    for (let q = 0; q < 9; q++) lv[q] = waterLevelAt(R, j + ((q / 3) | 0) * wb - wb + (q % 3) - 1);
                    let hi = -1e9, lo = 1e9, low = 1e9;
                    for (let q = 0; q < 9; q++) {
                        if (q === 4) continue;
                        if (lv[q] !== NO_WATER) { if (lv[q] > hi) hi = lv[q]; if (lv[q] < lo) lo = lv[q]; continue; }
                        const qx = (q / 3) | 0, qz = q % 3;
                        let t = Math.floor(B.h[j + (qx - 1) * wb + (qz - 1)]);
                        for (const [ax, az] of [[qx - 1, qz], [qx + 1, qz], [qx, qz - 1], [qx, qz + 1]]) {
                            if (ax < 0 || ax > 2 || az < 0 || az > 2) continue;
                            const w2 = lv[ax * 3 + az];
                            if (w2 !== NO_WATER && w2 > t) t = w2;
                        }
                        if (t < low) low = t;
                    }
                    if (hi > -1e9 && (hi - lo >= 2 || low < hi) && top < hi + 1) top = hi + 1;
                }

                const gx = (B.h[j + wb] - B.h[j - wb]) * g, gz = (B.h[j + 1] - B.h[j - 1]) * g;
                const slope = Math.sqrt(gx * gx + gz * gz);

                let flags = 0;
                if (R.lake[j] === 1) flags |= COL_LAKE;
                if (R.lake[j] === 3) flags |= COL_SHORE;
                const rT = B.rT[j], rs = B.rs[j];
                const C = A.C[a];
                if (rT < 1.35 && rs > 0.4 && C > -0.04) flags |= COL_RIVER;
                if (A.isl[a] > 0.2) flags |= COL_ISLAND;
                const dC = B.dC[j];
                if ((dC > -12 && dC < 28) || A.isl[a] > 0.2) flags |= COL_COAST;
                const wf = Math.min(wetTop(R, j + wb), wetTop(R, j - wb), wetTop(R, j + 1), wetTop(R, j - 1));
                if (wf !== DRY) flags |= COL_NEAR_WET;
                O.wetFloor[o] = wf;

                // Where water beside stands higher than this column's, this
                // column holds a fall up to it with a flow on top (RIVER_STEP).
                O.fall[o] = own !== NO_WATER && besideTop >= own + 2 ? besideTop : NO_WATER;
                O.calm[o] = calm;
                O.tunTop[o] = tTop;
                O.tunLo[o] = tLo;
                O.tunWater[o] = tTop !== NO_WATER ? tWater : NO_WATER;
                O.caveCap[o] = B.cc[j];
                if (tTop !== NO_WATER) flags |= COL_TUNNEL;

                const T = A.T[a];
                const tEff = T - (top > LAPSE_START ? (top - LAPSE_START) * LAPSE_RATE : 0);
                const jit = this.n.jitter;

                // Category from the geography; the biome within it from climate.
                let cat;
                // (A river through standing water is that water: see STILL_EDGE.)
                if (R.lake[j] === 1) cat = 'land';
                else if (water !== NO_WATER) {
                    if ((flags & COL_RIVER) && !(this.stillRivers && water <= SEA && B.lr[j] < SEA + STILL_EDGE * (0.5 + 0.5 * jit.noise2(x / 9 + 41.3, z / 9 - 17.7)))) cat = 'river';
                    else if (C < 0.03 || A.isl[a] > 0.05) cat = 'ocean';
                    else cat = 'land';
                } else if ((flags & COL_RIVER) && top <= SEA + 1) cat = 'river';
                else if ((flags & COL_COAST) && top <= SEA + 4 && (C < 0.2 || A.isl[a] > 0.2)) cat = 'beach';
                else cat = 'land';

                // Climate is so smooth that over a few hundred blocks it is
                // nearly linear, and a biome bounded by "hotter than a, drier
                // than b" came out as a polygon with straight sides. Reading
                // it a little way off — a warp at two scales — winds every
                // border. The terrain itself keeps the unwarped values.
                let bx, bz;
                if (this.wide) {
                    // (Bigger biomes, wider wanderings of their borders; BIOME_SCALE.)
                    bx = x + 88 * jit.noise2(x / 310, z / 310) + 16 * jit.noise2(x / 64 + 31.7, z / 64 - 12.2);
                    bz = z + 88 * jit.noise2(x / 310 + 77.1, z / 310 - 4.4) + 16 * jit.noise2(x / 64 - 50.3, z / 64 + 8.8);
                } else {
                    bx = x + 34 * jit.noise2(x / 120, z / 120) + 10 * jit.noise2(x / 37 + 31.7, z / 37 - 12.2);
                    bz = z + 34 * jit.noise2(x / 120 + 77.1, z / 120 - 4.4) + 10 * jit.noise2(x / 37 - 50.3, z / 37 + 8.8);
                }
                this._climate(bx, bz);
                sel.temperature = this._T - (tEff < T ? T - tEff : 0);
                sel.humidity    = this._H;
                if (this.wide) {
                    // By the broad lie of the land, and its slope (A.el), not
                    // every hill's: a biome is not cut into a patch a hilltop.
                    // Its cooling with height goes by the same lie.
                    const el = A.el[a];
                    const ex = (A.el[a + wa] - A.el[a - wa]) * g, ez = (A.el[a + 1] - A.el[a - 1]) * g;
                    sel.temperature = this._T - (el > LAPSE_START ? (el - LAPSE_START) * LAPSE_RATE : 0);
                    sel.elevation = el < top ? el + 0.25 * (top - el) : el;
                    sel.slope = Math.sqrt(ex * ex + ez * ez);
                } else {
                    sel.elevation = top;
                    sel.slope     = slope;
                }
                sel.plateau     = A.pl[a] + 0.1 * jit.noise2(x / 46 - 9.9, z / 46 + 3.3);
                sel.weirdness   = A.wd[a];
                sel.island      = A.isl[a];
                if (this._vary) sel.variant = this._variantAt(bx, bz);

                O.top[o]   = top;
                O.water[o] = water;
                O.biome[o] = this.biomes.select(cat, sel);
                O.slope[o] = slope;
                O.temp[o]  = tEff;
                O.humid[o] = A.H[a];
                O.flags[o] = flags;
                O.river[o] = rT;
                O.dry[o]   = A.dry[a];
                O.plateau[o] = A.pl[a];
            }
        }
    }

    /**
     * One column, exactly as region() computes it for a chunk. Returns a
     * scratch object (valid until the next call): { top, water, biome, slope,
     * temp, humid, flags, river, dry, plateau }.
     */
    column(x, z) {
        const O = this.region(x, z, 1);
        const c = this._col ??= {};
        for (const k in O) c[k] = O[k][0];
        return c;
    }

    /**
     * A good place to start a world near (x, z): the nearest dry, fairly flat
     * land that is neither a peak nor a beach, searched in widening rings.
     * Returns { x, z }, or the start itself if none turns up within maxR.
     */
    findSpawn(x, z, maxR = 3072, step = 24) {
        if (this.flat) return { x, z };      // it is all dry, level land
        const ok = (px, pz) => {
            const c = this.column(px, pz);
            return c.water === NO_WATER && c.top > SEA + 1 && c.top < SEA + 60 && c.slope < 0.7 &&
                   this.biomes.list[c.biome].category === 'land';
        };
        if (ok(x, z)) return { x, z };
        for (let r = step; r <= maxR; r += step) {
            const n = Math.max(8, Math.round(2 * Math.PI * r / step));
            for (let k = 0; k < n; k++) {
                const a = (k / n) * Math.PI * 2;
                const px = Math.round(x + Math.cos(a) * r), pz = Math.round(z + Math.sin(a) * r);
                if (ok(px, pz)) return { x: px, z: pz };
            }
        }
        return { x, z };
    }
}
