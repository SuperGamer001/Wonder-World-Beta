/**
 * Biomes — what a place looks like and grows, chosen *after* the landscape.
 *
 * Geography.js shapes the land from world-wide fields (continents, mountain
 * belts, rivers …) that know nothing about biomes. A biome is then picked per
 * column from where that column ended up: its category (land, beach, river,
 * ocean — decided by the geography), its temperature after altitude cooling,
 * humidity, elevation, slope and a few region fields. The biome decides the
 * surface blocks, trees and other structures, extra ores and weather, never the
 * height. That is what lets one mountain range run from forest through taiga to
 * snowy peaks, or cross from a desert into grassland.
 *
 * Biome JSON (data/biomes/*.json), all fields optional except name:
 *
 *   category    "land" | "beach" | "river" | "ocean"
 *   select      soft ranges, each [min, max]: temperature, humidity, elevation,
 *               slope, plateau. The biome whose ranges a column is closest to
 *               wins (distance 0 inside every range).
 *   require     hard ranges, same keys plus weirdness and island: a biome is
 *               only a candidate where the column is inside all of them. For
 *               rare biomes.
 *   priority    breaks ties (higher wins)
 *   temperature, humidity   the biome's representative climate (weather)
 *   surface     { top, filler, fillerDepth, stone, deep, snow, steep,
 *                 underwater, patches, bands } — see normaliseSurface
 *   structures  { type: { frequency, spawnInWater } } (StructurePlacer)
 *   ores        extra ore veins on top of the world's (data/terrain)
 *   weather     { precipitation, <weather type>: weight } (Climate.js)
 *   mapColor    "#rrggbb" for test/worldmap.mjs
 *
 * Biomes written for the old generator (surfaceBlock, subsurfaceBlock,
 * stoneBlock, deepBlock, baseHeight …) still load: their blocks become the
 * surface, their temperature/humidity a selection range, and the height fields
 * are ignored.
 */

export const CATEGORIES = ['land', 'beach', 'river', 'ocean'];

// What to use when a pack has no block of a name the generator or a biome asks
// for. Unknown names used to resolve to 0 — AIR — which punched holes in the
// ground; this walks down to something similar instead, and to STONE at worst.
const FALLBACK = {
    SLATE: 'STONE', ANDESITE: 'STONE', LIMESTONE: 'DIORITE', DIORITE: 'STONE', GRANITE: 'STONE',
    COARSE_DIRT: 'DIRT', PODZOL: 'DIRT', MUD: 'DIRT', MOSS: 'GRASS', DRY_GRASS: 'GRASS', MYCELIUM: 'GRASS',
    RED_SAND: 'SAND', RED_SANDSTONE: 'SANDSTONE', SANDSTONE: 'STONE', SAND: 'DIRT', GRAVEL: 'STONE',
    WHITE_TERRACOTTA: 'TERRACOTTA', ORANGE_TERRACOTTA: 'TERRACOTTA', YELLOW_TERRACOTTA: 'TERRACOTTA',
    BROWN_TERRACOTTA: 'TERRACOTTA', RED_TERRACOTTA: 'TERRACOTTA', TERRACOTTA: 'CLAY', CLAY: 'DIRT',
    PACKED_ICE: 'ICE', ICE: 'SNOW', SNOW_DIRT: 'SNOW', SNOW: 'STONE', GRASS: 'DIRT', DIRT: 'STONE',
    SPRUCE_LOG: 'WOOD', BIRCH_LOG: 'WOOD', SPRUCE_LEAVES: 'LEAVES', BIRCH_LEAVES: 'LEAVES',
    JUNGLE_LEAVES: 'LEAVES', ACACIA_LEAVES: 'LEAVES', CACTUS: 'LEAVES', LEAVES: 'WOOD',
    MUSHROOM_STEM: 'WOOD', RED_MUSHROOM_BLOCK: 'WOOD', BROWN_MUSHROOM_BLOCK: 'WOOD',
    MOSSY_STONE: 'STONE', WOODEN_PLANKS: 'WOOD', GLASS: 'WOODEN_PLANKS', WOOD: 'STONE',
    JUNGLE_LOG: 'WOOD', ACACIA_LOG: 'WOOD', DARK_OAK_LOG: 'WOOD', WILLOW_LOG: 'WOOD', CHERRY_LOG: 'BIRCH_LOG',
    DARK_OAK_LEAVES: 'LEAVES', WILLOW_LEAVES: 'LEAVES', CHERRY_LEAVES: 'BIRCH_LEAVES',
    SALT: 'WHITE_TERRACOTTA', SCORIA: 'ANDESITE', VOLCANIC_ASH: 'GRAVEL',
    OLIVE_LEAVES: 'ACACIA_LEAVES', FERN_FRONDS: 'JUNGLE_LEAVES',
    // worldGen 5's.
    PEAT: 'MUD', LOESS: 'SAND', CHALK: 'DIORITE', BLACK_SAND: 'GRAVEL', SHELL_SAND: 'SAND', RED_EARTH: 'RED_SAND',
    TRAVERTINE: 'LIMESTONE', SULFUR_CRUST: 'YELLOW_TERRACOTTA', SILT: 'MUD', LICHEN_STONE: 'STONE', PALM_FRONDS: 'JUNGLE_LEAVES',
};

/** The id of block `name` in `reg`, or of its nearest stand-in (never AIR). */
export function blockIdOf(reg, name) {
    for (let n = name, hops = 0; n && hops < 8; n = FALLBACK[n], hops++) {
        const def = reg.getByName(n);
        if (def) return def.id;
    }
    return reg.getByName('STONE')?.id ?? reg.serialize().find(b => b.id !== 0)?.id ?? 0;
}

// Weight of each soft dimension in the distance (per unit of its range). A
// column 60 blocks outside a biome's elevation range counts as much as one
// 1.0 outside its temperature range.
const W_TEMP  = 1.0;
const W_HUMI  = 1.0;
const W_ELEV  = 1 / 60;
const W_SLOPE = 0.6;
const W_PLAT  = 1.0;

const range = (r, lo, hi) => Array.isArray(r) && r.length === 2 ? [Number(r[0]), Number(r[1])] : [lo, hi];

/**
 * A cover: the top block and the layers under it, down to the stone.
 * Accepts a block name (top and all layers alike, `depth` deep), or
 * { top, layers: [{ block, depth }] }, or the older { top, filler, depth }.
 */
function normaliseCover(v, fallbackTop, fallbackLayer, depth) {
    if (typeof v === 'string') return { top: v, layers: [{ block: v, depth }] };
    const top = v?.top ?? fallbackTop;
    if (Array.isArray(v?.layers)) {
        return { top, layers: v.layers.map(l => ({ block: l.block, depth: Math.max(0, l.depth ?? 1) })) };
    }
    return { top, layers: [{ block: v?.filler ?? v?.top ?? fallbackLayer, depth: v?.depth ?? depth }] };
}

const normalisePatches = (list) => (list ?? []).map(p => ({
    block: p.block, scale: p.scale ?? 24, threshold: p.threshold ?? 0.5, under: !!p.under,
}));

/**
 * Normalise a biome's surface; the old generator's fields fill the gaps.
 *
 *   top, layers | filler + fillerDepth   the ground: top block, then layers
 *   stone        what the rest of the column is, down to the deep stone
 *   deep         replaces the world's deep stone (geology.json), if set
 *   snow         what `top` becomes above the snow line (default SNOW)
 *   steep        the cover on slopes too steep to hold soil (default: stone)
 *   underwater   the cover of sea, river and lake beds
 *   patches, underwaterPatches
 *                [{ block, scale, threshold, under }] — noise patches that
 *                replace the top (and the first layer too with `under`)
 *   bands        badlands: stripes of these blocks by world Y, from the
 *                surface down `bandDepth`, instead of stone and layers
 *   topDepth     how many blocks deep the top block goes (dunes, snowfields)
 */
function normaliseSurface(b) {
    const s = b.surface ?? {};
    const stone = s.stone ?? b.stoneBlock ?? 'STONE';
    const ground = normaliseCover(
        { top: s.top ?? b.surfaceBlock, layers: s.layers, filler: s.filler ?? b.subsurfaceBlock, depth: s.fillerDepth },
        'GRASS', 'DIRT', 3,
    );
    return {
        top: ground.top,
        layers: ground.layers,
        stone,
        deep:  s.deep ?? null,
        snow:  s.snow ?? 'SNOW',
        steep: normaliseCover(s.steep ?? stone, stone, stone, 2),
        underwater: normaliseCover(s.underwater ?? 'GRAVEL', 'GRAVEL', 'GRAVEL', 3),
        patches: normalisePatches(s.patches),
        underwaterPatches: normalisePatches(s.underwaterPatches),
        bands: Array.isArray(s.bands) && s.bands.length ? s.bands.slice() : null,
        bandDepth: s.bandDepth ?? 40,
        topDepth: Math.max(1, s.topDepth ?? 1),
    };
}

function inferCategory(b) {
    if (b.category && CATEGORIES.includes(b.category)) return b.category;
    const n = String(b.name ?? '').toUpperCase();
    if (n.includes('OCEAN')) return 'ocean';
    if (n.includes('RIVER')) return 'river';
    if (n.includes('BEACH') || n.includes('SHORE')) return 'beach';
    return 'land';
}

// ── Colours by biome ─────────────────────────────────────────────────────────
// The user, 2026-12-08: "Grass, Water, Leaves, and Sky should all have color
// modifications according to biomes … grass, water, and leaves should
// naturally blend several blocks smoothly between 2 or more biomes, where sky
// gradient should fade based on the camera's distance between the two
// biomes"; and on 2026-12-10, that grass, water and most leaves "need to have
// a white texture that is tinted to match the color exactly … (This would
// allow grass, water, sky, and leaves to be colored purple, red, orange, blue,
// green, etc.) There also needs to be more variation to the colors".
//
// So a biome's colours are colours, not nudges: `grass` is the colour its
// grass is (on average, the grass block's top), `foliage` its oak leaves',
// `water` its water's, and `sky` the colour of its clear sky overhead at noon
// (`horizon`, the sky low down, may be given too; else it follows the sky).
// The chunk shader turns those textures white — each texel's brightness
// against its layer's own average — and paints them in the biome's colour
// (world.js: *Biome colours*), so any colour comes out exactly. The other
// kinds of leaves and plants keep their own shade of it: a spruce's needles
// are the biome's foliage as much bluer and darker as spruce is than oak.
//
// A biome says its colours in its JSON, any of them:
//   "tint": { "grass": [r, g, b], "foliage": [r, g, b], "water": [r, g, b],
//             "sky": [r, g, b], "horizon": [r, g, b] }
// (each 0–1.5, display values as the textures are). What it leaves out comes
// from its climate — its representative temperature and humidity — through a
// table of colours at nine climates (CLIMATE_COLOURS), from straw-gold grass
// and dusty skies in hot dry country, through the temperate greens the
// textures are painted in, to the deep greens of a jungle and the blue-greens
// and pale skies of the cold.
export const TINT_KINDS = ['grass', 'foliage', 'water', 'sky'];
// What the textures are painted in (their average): a biome of exactly these
// colours looks as the textures do. GRASS's top, LEAVES (oak), WATER; the noon
// zenith and horizon of DayCycle's palette.
export const TINT_PAINTED = {
    grass:   [0.382, 0.543, 0.229],
    foliage: [0.215, 0.384, 0.155],
    water:   [0.234, 0.501, 0.669],
    sky:     [0.270, 0.510, 0.900],
    horizon: [0.620, 0.790, 0.940],
};
// The colours of a biome at nine climates: temperature 0, ½, 1 (rows), each at
// humidity 0, ½, 1. A biome's own climate lands between them.
const CLIMATE_COLOURS = {
    grass: [
        [[0.52, 0.51, 0.36], [0.38, 0.50, 0.34], [0.28, 0.50, 0.40]],      // cold: olive-brown, sage, blue-green
        [[0.58, 0.56, 0.27], TINT_PAINTED.grass, [0.24, 0.57, 0.19]],     // temperate
        [[0.77, 0.63, 0.30], [0.56, 0.60, 0.20], [0.18, 0.63, 0.13]],      // hot: straw, olive-gold, jungle green
    ],
    foliage: [
        [[0.34, 0.36, 0.24], [0.19, 0.33, 0.24], [0.13, 0.32, 0.27]],
        [[0.37, 0.40, 0.16], TINT_PAINTED.foliage, [0.14, 0.40, 0.12]],
        [[0.50, 0.43, 0.17], [0.33, 0.43, 0.12], [0.10, 0.45, 0.09]],
    ],
    water: [
        [[0.33, 0.46, 0.58], [0.24, 0.43, 0.62], [0.20, 0.40, 0.56]],      // grey-blue, steel, slate
        [[0.25, 0.52, 0.62], TINT_PAINTED.water, [0.21, 0.48, 0.52]],
        [[0.20, 0.62, 0.66], [0.15, 0.62, 0.70], [0.24, 0.52, 0.40]],      // turquoise, tropical, jungle-green
    ],
    sky: [
        [[0.38, 0.57, 0.86], [0.31, 0.53, 0.88], [0.42, 0.55, 0.78]],      // crisp, cold blue, grey
        [[0.31, 0.55, 0.92], TINT_PAINTED.sky, [0.33, 0.52, 0.84]],
        [[0.50, 0.60, 0.80], [0.33, 0.57, 0.90], [0.42, 0.59, 0.80]],      // pale dusty, bright, hazy
    ],
};
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const tintOk = (v) => Array.isArray(v) && v.length === 3 && v.every(x => Number.isFinite(x) && x >= 0 && x <= 1.5);

/** A colour from a 3 × 3 table by climate (bilinear). */
function byClimate(table, t, h) {
    const ft = clamp01(t) * 2, fh = clamp01(h) * 2;
    const i = Math.min(1, Math.floor(ft)), j = Math.min(1, Math.floor(fh)), u = ft - i, v = fh - j;
    const out = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
        const a = table[i][j][c] * (1 - v) + table[i][j + 1][c] * v;
        const b = table[i + 1][j][c] * (1 - v) + table[i + 1][j + 1][c] * v;
        out[c] = a * (1 - u) + b * u;
    }
    return out;
}

/**
 * A biome's colours, { grass, foliage, water, sky, horizon }: [r, g, b] each.
 * `def`: a biome, raw or normalised.
 */
export function biomeTint(def) {
    const t = def?.temperature ?? 0.5, h = def?.humidity ?? 0.5;
    const out = {
        grass:   byClimate(CLIMATE_COLOURS.grass, t, h),
        foliage: byClimate(CLIMATE_COLOURS.foliage, t, h),
        water:   byClimate(CLIMATE_COLOURS.water, t, h),
        sky:     byClimate(CLIMATE_COLOURS.sky, t, h),
        horizon: null,
    };
    const own = def?.tint ?? def?.legacy?.tint;
    if (own && typeof own === 'object') for (const k of [...TINT_KINDS, 'horizon']) if (tintOk(own[k])) out[k] = own[k].slice();
    // The sky low down follows the sky overhead (gently: a horizon stays light) unless it is said.
    if (!out.horizon) out.horizon = TINT_PAINTED.horizon.map((p, c) => p * (1 + (out.sky[c] / TINT_PAINTED.sky[c] - 1) * 0.55));
    return out;
}

/**
 * The colours of a list of biomes (a BiomeSet's), packed for the workers and
 * the shader: 12 floats a biome — grass, foliage, water, sky. `raw`: the
 * biome definitions as loaded, by name, for the `tint` a normalised one may
 * not carry (the frozen generators' lists).
 */
export function biomeTintTable(list, raw = null) {
    const byName = new Map((raw ?? []).map(d => [d?.name, d]));
    const T = new Float32Array(list.length * 12);
    list.forEach((b, i) => {
        const r = byName.get(b?.name);
        const tint = biomeTint({ temperature: b?.temperature ?? r?.temperature, humidity: b?.humidity ?? r?.humidity, tint: r?.tint ?? b?.tint ?? b?.legacy?.tint });
        TINT_KINDS.forEach((k, j) => T.set(tint[k], i * 12 + j * 3));
    });
    return T;
}

export function normaliseBiome(b, index) {
    const t = b.temperature ?? 0.5, h = b.humidity ?? 0.5;
    const sel = b.select ?? {};
    const req = b.require ?? {};
    return {
        index,
        name: b.name ?? `BIOME_${index}`,
        category: inferCategory(b),
        temperature: t,
        humidity: h,
        priority: b.priority ?? 0,
        select: {
            temperature: range(sel.temperature, t - 0.15, t + 0.15),
            humidity:    range(sel.humidity,    h - 0.15, h + 0.15),
            elevation:   range(sel.elevation, -1e9, 1e9),
            slope:       range(sel.slope,     0, 1e9),
            plateau:     range(sel.plateau,   0, 1),
        },
        require: {
            temperature: range(req.temperature, -1e9, 1e9),
            humidity:    range(req.humidity,    -1e9, 1e9),
            elevation:   range(req.elevation,   -1e9, 1e9),
            weirdness:   range(req.weirdness,   -1e9, 1e9),
            island:      range(req.island,      -1e9, 1e9),
        },
        surface: normaliseSurface(b),
        structures: b.structures ?? {},
        ores: b.ores ?? [],
        weather: b.weather ?? {},
        mapColor: b.mapColor ?? null,
        // A variant of another biome (worldGen 5 on): never chosen by the
        // climate itself, it takes patches of its base's land (BiomeSet.select).
        variantOf: typeof b.variantOf === 'string' && b.variantOf ? b.variantOf : null,
        variants: [],
        // Kept for the old generator's worlds (LegacyTerrainGenerator reads the
        // raw definitions itself; nothing here uses them).
        legacy: b,
    };
}

const out = (v, r) => v < r[0] ? r[0] - v : v > r[1] ? v - r[1] : 0;

/**
 * Where a biome's variant takes its place: where the variant noise
 * (Geography, `p.variant`, roughly −1 … 1) is over this — about a quarter of
 * the base biome's land, in patches some hundreds of blocks across.
 */
export const VARIANT_EDGE = 0.3;
const inside = (v, r) => v >= r[0] && v <= r[1];

/**
 * The biomes a world of generator version `worldGen` has, each at its place.
 *
 * A biome added later says which version brought it (`since`): an older world
 * goes on without it, so the land it has not explored yet is the land it was
 * always going to have. And a biome's place in the list seeds its patches and
 * bands (TerrainGenerator._compile), so it must not move: each of ours says
 * where it goes (`slot`) — the order the files happened to be read in, which
 * differs from one system to another, no longer decides it — and the slot of
 * one taken out stays, empty (`RETIRED_<slot>`: never chosen), so the biomes
 * after it keep theirs. MUSHROOM_FIELDS (slot 12) was taken out on 2026-12-01.
 * A pack's biome without a slot goes after ours, in the order it came.
 */
export function biomesOf(defs, worldGen = Infinity) {
    const own = [], rest = [];
    for (const b of defs ?? []) {
        if (b.since > worldGen) continue;
        if (Number.isInteger(b.slot) && b.slot >= 0 && b.slot < 4096 && !own[b.slot]) own[b.slot] = b;
        else rest.push(b);
    }
    const list = [];
    for (let i = 0; i < own.length; i++) {
        list.push(own[i] ?? { name: `RETIRED_${i}`, category: 'land', retired: true, require: { temperature: [9, 9] } });
    }
    return list.concat(rest);
}

export class BiomeSet {
    /**
     * @param {object[]} defs biome definitions from the GamePack
     * @param {number} [worldGen] the world's generator version: the biomes it
     *        has (biomesOf). Without it, all of them.
     */
    constructor(defs, worldGen = Infinity) {
        // (Geography reads it too: some of what it does is a version's.)
        this.worldGen = worldGen;
        this.list = biomesOf(defs, worldGen).map(normaliseBiome);
        // A pack with no biomes, or none for a category, still generates: every
        // category falls back to a plain default rather than leaving holes.
        const fallback = {
            land:  { name: 'DEFAULT_LAND' },
            beach: { name: 'DEFAULT_BEACH', category: 'beach', surface: { top: 'SAND', filler: 'SAND' } },
            river: { name: 'DEFAULT_RIVER', category: 'river', surface: { underwater: 'GRAVEL' } },
            ocean: { name: 'DEFAULT_OCEAN', category: 'ocean', surface: { underwater: 'GRAVEL' } },
        };
        for (const cat of CATEGORIES) {
            if (!this.list.some(b => b.category === cat)) {
                // The old gamepack has no beach/river biomes: borrow the closest
                // thing it has before inventing one.
                const borrow = cat === 'river' || cat === 'beach'
                    ? this.list.find(b => b.category === 'ocean') : null;
                const def = borrow ? { ...borrow.legacy, name: `${borrow.name}_${cat.toUpperCase()}`, category: cat } : fallback[cat];
                this.list.push(normaliseBiome(def, this.list.length));
            }
        }
        // Variants: each listed on its base (of its own category), and never a
        // candidate itself — one whose base is not here is never chosen at all.
        for (const b of this.list) {
            if (!b.variantOf) continue;
            const base = this.list.find(x => x.name === b.variantOf && !x.variantOf && x.category === b.category);
            if (base) base.variants.push(b.index);
        }
        this.hasVariants = this.list.some(b => b.variants.length > 0);
        this.byCategory = {};
        this.fallback = {};
        const open = (b) => Object.values(b.require).every(r => r[0] <= -1e9 && r[1] >= 1e9);
        for (const cat of CATEGORIES) {
            this.byCategory[cat] = this.list.filter(b => b.category === cat && !b.variantOf);
            // Used when no candidate's requirements are met; never a rare biome.
            this.fallback[cat] = this.byCategory[cat].find(open) ?? this.byCategory[cat][0];
        }
        this.byName = new Map(this.list.map(b => [b.name, b]));
    }

    /**
     * The biome for one column. `p` holds temperature (after altitude),
     * humidity, elevation, slope, plateau, weirdness, island. Returns an index
     * into `list`.
     */
    select(category, p) {
        const cands = this.byCategory[category];
        let best = this.fallback[category], bestD = Infinity;
        for (let i = 0; i < cands.length; i++) {
            const b = cands[i];
            const q = b.require;
            if (!inside(p.temperature, q.temperature) || !inside(p.humidity, q.humidity) ||
                !inside(p.elevation, q.elevation) || !inside(p.weirdness, q.weirdness) ||
                !inside(p.island, q.island)) continue;
            const s = b.select;
            const dt = out(p.temperature, s.temperature) * W_TEMP;
            const dh = out(p.humidity,    s.humidity)    * W_HUMI;
            const de = out(p.elevation,   s.elevation)   * W_ELEV;
            const ds = out(p.slope,       s.slope)       * W_SLOPE;
            const dp = out(p.plateau,     s.plateau)     * W_PLAT;
            const d = dt * dt + dh * dh + de * de + ds * ds + dp * dp - b.priority * 1e-6;
            if (d < bestD) { bestD = d; best = b; }
        }
        // … or one of its variants, where the variant noise says (worlds that have any).
        const v = best.variants;
        if (v.length && p.variant > VARIANT_EDGE) {
            return v[Math.min(v.length - 1, Math.floor((p.variant - VARIANT_EDGE) / (1.2 - VARIANT_EDGE) * v.length))];
        }
        return best.index;
    }
}
