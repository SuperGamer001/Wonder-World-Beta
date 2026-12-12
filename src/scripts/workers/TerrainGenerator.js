/**
 * TerrainGenerator — one chunk column's voxels, from the landscape down.
 *
 * Runs in a worker. For chunk (cx, cz):
 *
 *   1. Geography.region()  the shape of the land for every column: height,
 *                          water, biome, slope, temperature (Geography.js)
 *   2. fill                each column from the bottom: bedrock, the deep
 *                          stone (slate), the biome's stone, then its cover —
 *                          layers and a top block, chosen by what the column
 *                          is: under water, too steep for soil, above the snow
 *                          line, or ordinary ground with its noise patches —
 *                          then water, freezing where it is cold
 *   3. CaveCarver          tunnels, noodles, caverns, underground valleys,
 *                          shafts and ravines (Caves.js)
 *   4. rock blobs, ores    from the world's geology (data/terrain/geology.json)
 *                          plus the biome's extra ores
 *   5. StructurePlacer     trees, plants, boulders, houses (generate() only)
 *
 * Everything is a function of world position and the seed, so a chunk comes
 * out the same whenever it is generated and matches its neighbours at every
 * seam. Biomes decide materials and what grows; the land's shape is theirs to
 * decorate, not to make.
 *
 * Worlds made before this generator use legacy/LegacyTerrainGenerator.js
 * (chosen by the world's `worldGen`, see worldWorker.js).
 */

import { CHUNK_SIZE, CHUNK_SIZE_Y, WORLD_MIN_Y, WORLD_MAX_Y, CHUNK_VOLUME } from '../engine/ChunkData.js';
import { Simplex, hashSeed } from './noise.js';
import { Geography, NO_WATER, LAPSE_START, LAPSE_RATE, COL_SHORE } from './Geography.js';
import { BiomeSet, blockIdOf, TINT_PAINTED } from './Biomes.js';
import { CaveCarver } from './Caves.js';
import { StructurePlacer } from './StructurePlacer.js';
import { normaliseFlat } from '../engine/FlatWorld.js';

/**
 * The generator version new worlds are stamped with (server.js WORLD_GEN).
 * 3: rivers that come down from the hills in steps, waterfalls between, and
 * through mountains in caves; the sea-level river that cuts its valley is now
 * rare. Trees of branches. Worlds of 2 use the frozen copy in legacy/v2/.
 * 4: ten more biomes (those whose JSON says `"since": 4`); the generator is
 * otherwise 3's, which goes on making worlds of 3 without them (biomesOf).
 * 5: a lake's floor only ever goes down from its shore toward its middle
 * (Geography lakeBowls), and mountains rise higher (Geography tall); fifteen
 * more biomes, and a variant of every biome — patches of its land made of
 * other ground and grown with other things (`"variantOf"`, BiomeSet.select)
 * — all `"since": 5`; worlds of 3 and 4 keep what they had.
 * 6: rivers and lakes of a drainage network (Geography, Hydrology.js): the
 * water only ever runs down, from a spring or a lake to a lake or the sea,
 * and every lake is a hollow of the land filled to where it spills; houses
 * roofed with blocks of wood (StructurePlacer ROOF). Worlds of 5 keep their
 * rivers along the noise's lines and their scattered lakes.
 * 7: bigger biomes (Geography BIOME_SCALE: the climate, the rare biomes'
 * weirdness and the variants' patches 2.6 times as wide, and a biome chosen
 * by the broad lie of the land, not by each hill), and fewer, gentler
 * mountains (Geography WIDE: ranges further apart, giant hills rather than
 * walls). Worlds of 6 keep theirs.
 * 8: much deeper oceans (Geography CONTINENT_DEEP: the open sea 70–120 deep,
 * 160 at its deepest, where it was 30–50). Worlds of 7 keep their seas.
 */
export const WORLD_GEN = 8;

// Small plants — grass, ferns, flowers, mushrooms — by the ground they grow
// on: how much of that ground has one (`cover`), and which (`mix`, by
// share). They stand in the block over the ground (a model: BlockShapes
// "cross"), are walked through, and take nothing's place. Some biomes have
// more of them, or fewer (PLANT_COVER, by the biome's name).
const SMALL_PLANTS = {
    GRASS:       { cover: 0.085, mix: { TALL_GRASS: 70, FERN: 6, DANDELION: 6, POPPY: 5, DAISY: 5, CORNFLOWER: 3, TULIP: 3, VIOLET: 2 } },
    PODZOL:      { cover: 0.07,  mix: { FERN: 60, TALL_GRASS: 20, BROWN_MUSHROOM: 12, RED_MUSHROOM: 8 } },
    MOSS:        { cover: 0.06,  mix: { FERN: 70, TALL_GRASS: 20, BROWN_MUSHROOM: 10 } },
    DRY_GRASS:   { cover: 0.05,  mix: { TALL_GRASS: 80, DEAD_BUSH: 20 } },
    COARSE_DIRT: { cover: 0.015, mix: { DEAD_BUSH: 60, TALL_GRASS: 40 } },
    SAND:        { cover: 0.004, mix: { DEAD_BUSH: 100 }, inland: true },
    RED_SAND:    { cover: 0.006, mix: { DEAD_BUSH: 100 }, inland: true },
    MYCELIUM:    { cover: 0.03,  mix: { RED_MUSHROOM: 50, BROWN_MUSHROOM: 50 } },
    VOLCANIC_ASH: { cover: 0.012, mix: { FERN: 55, DEAD_BUSH: 45 } },      // ferns are the first to come back
    // The ground of worldGen 5's biomes (no older world has it).
    PEAT:        { cover: 0.1,   mix: { COTTONGRASS: 55, HEATHER: 25, FERN: 20 } },
    LOESS:       { cover: 0.02,  mix: { TALL_GRASS: 60, DEAD_BUSH: 40 } },
    RED_EARTH:   { cover: 0.05,  mix: { SPINIFEX: 78, DEAD_BUSH: 22 } },
    SILT:        { cover: 0.12,  mix: { REEDS: 80, TALL_GRASS: 20 } },
    SHELL_SAND:  { cover: 0.003, mix: { DEAD_BUSH: 100 }, inland: true },
    LICHEN_STONE: { cover: 0.008, mix: { HEATHER: 60, FERN: 40 } },
};
const PLANT_COVER = [[/MEADOW/, 1.8], [/PLAINS/, 1.3], [/JUNGLE|SWAMP/, 1.6], [/DENSE_FOREST|TAIGA/, 0.8], [/SNOWY|TUNDRA|PEAKS|FROZEN/, 0.25],
    [/^(COLD|ROCKY)_DESERT$/, 0.5], [/^SALT_FLATS$/, 0]];
// … and a biome may have plants of its own on a ground, in place of that
// ground's (by the biome's name; only biomes of worldGen 4 have any, so no
// older world's plants change).
const BIOME_PLANTS = {
    HEATHLAND: {
        GRASS:  { cover: 0.24, mix: { HEATHER: 65, TALL_GRASS: 25, FERN: 10 } },
        PODZOL: { cover: 0.3,  mix: { HEATHER: 82, FERN: 18 } },
        MOSS:   { cover: 0.12, mix: { HEATHER: 40, FERN: 50, TALL_GRASS: 10 } },
    },
    ROCKY_DESERT: {
        COARSE_DIRT: { cover: 0.014, mix: { DEAD_BUSH: 100 } },
    },
    // ── worldGen 5 ──
    PRAIRIE: {
        GRASS:     { cover: 0.3,  mix: { TALL_GRASS: 74, CORNFLOWER: 7, DANDELION: 6, POPPY: 5, DAISY: 4, LAVENDER: 4 } },
        DRY_GRASS: { cover: 0.22, mix: { TALL_GRASS: 88, CORNFLOWER: 6, DANDELION: 6 } },
    },
    PEAT_BOG: {
        MOSS: { cover: 0.18, mix: { COTTONGRASS: 60, HEATHER: 25, FERN: 15 } },
        PEAT: { cover: 0.16, mix: { COTTONGRASS: 80, HEATHER: 20 } },
        MUD:  { cover: 0.1,  mix: { REEDS: 70, COTTONGRASS: 30 } },
    },
    LOESS_HILLS: {
        GRASS:     { cover: 0.09, mix: { TALL_GRASS: 76, DANDELION: 12, POPPY: 12 } },
        DRY_GRASS: { cover: 0.07, mix: { TALL_GRASS: 80, DEAD_BUSH: 20 } },
    },
    CHALK_DOWNS: {
        GRASS: { cover: 0.2, mix: { TALL_GRASS: 52, DAISY: 14, VIOLET: 10, POPPY: 9, CORNFLOWER: 8, DANDELION: 7 } },
    },
    OUTBACK: {
        RED_EARTH: { cover: 0.09, mix: { SPINIFEX: 80, DEAD_BUSH: 20 } },
        DRY_GRASS: { cover: 0.1,  mix: { SPINIFEX: 70, TALL_GRASS: 30 } },
        RED_SAND:  { cover: 0.02, mix: { SPINIFEX: 60, DEAD_BUSH: 40 } },
    },
    GEYSER_BASIN: {
        MOSS:  { cover: 0.08, mix: { FERN: 60, COTTONGRASS: 40 } },
        GRASS: { cover: 0.08, mix: { TALL_GRASS: 60, FERN: 40 } },
    },
    LAVENDER_HILLS: {
        GRASS:     { cover: 0.32, mix: { LAVENDER: 70, TALL_GRASS: 22, POPPY: 8 } },
        DRY_GRASS: { cover: 0.22, mix: { LAVENDER: 55, TALL_GRASS: 45 } },
    },
    MARSH: {
        GRASS: { cover: 0.36, mix: { REEDS: 56, TALL_GRASS: 38, CORNFLOWER: 3, VIOLET: 3 } },
        MUD:   { cover: 0.34, mix: { REEDS: 100 } },
        SILT:  { cover: 0.3,  mix: { REEDS: 82, TALL_GRASS: 18 } },
    },
    KARST: {
        GRASS: { cover: 0.14, mix: { FERN: 55, TALL_GRASS: 45 } },
        MOSS:  { cover: 0.16, mix: { FERN: 85, BROWN_MUSHROOM: 15 } },
    },
    FELL: {
        MOSS:         { cover: 0.06, mix: { HEATHER: 50, COTTONGRASS: 30, FERN: 20 } },
        LICHEN_STONE: { cover: 0.01, mix: { HEATHER: 100 } },
    },
    PALM_COAST: {
        GRASS: { cover: 0.1, mix: { TALL_GRASS: 70, FERN: 30 } },
    },
    ESTUARY: {
        GRASS: { cover: 0.3, mix: { REEDS: 55, TALL_GRASS: 45 } },
        SILT:  { cover: 0.3, mix: { REEDS: 100 } },
        MUD:   { cover: 0.3, mix: { REEDS: 100 } },
    },
    PINE_BARRENS: {
        GRASS:  { cover: 0.1,  mix: { TALL_GRASS: 55, FERN: 35, VIOLET: 10 } },
        PODZOL: { cover: 0.08, mix: { FERN: 70, BROWN_MUSHROOM: 30 } },
    },
    // Variants (a variant with none of its own grows its base's).
    FOREST_GLADES: {
        GRASS: { cover: 0.22, mix: { TALL_GRASS: 50, DAISY: 12, VIOLET: 10, POPPY: 10, DANDELION: 10, FERN: 8 } },
        MOSS:  { cover: 0.12, mix: { FERN: 70, BROWN_MUSHROOM: 15, RED_MUSHROOM: 15 } },
    },
    FEN: {
        MOSS: { cover: 0.2,  mix: { COTTONGRASS: 45, REEDS: 35, FERN: 20 } },
        PEAT: { cover: 0.18, mix: { COTTONGRASS: 70, REEDS: 30 } },
        MUD:  { cover: 0.3,  mix: { REEDS: 100 } },
    },
    FEATHER_STEPPE: {
        DRY_GRASS: { cover: 0.3,  mix: { TALL_GRASS: 90, CORNFLOWER: 5, POPPY: 5 } },
        GRASS:     { cover: 0.22, mix: { TALL_GRASS: 84, CORNFLOWER: 8, DANDELION: 8 } },
    },
    MOORLAND: {
        PEAT:   { cover: 0.2,  mix: { HEATHER: 55, COTTONGRASS: 45 } },
        PODZOL: { cover: 0.28, mix: { HEATHER: 90, FERN: 10 } },
        GRASS:  { cover: 0.2,  mix: { HEATHER: 60, TALL_GRASS: 40 } },
        MOSS:   { cover: 0.12, mix: { COTTONGRASS: 60, FERN: 40 } },
    },
    SALT_MARSH: {
        GRASS: { cover: 0.32, mix: { REEDS: 50, TALL_GRASS: 42, LAVENDER: 8 } },
        MUD:   { cover: 0.28, mix: { REEDS: 100 } },
        SILT:  { cover: 0.22, mix: { REEDS: 100 } },
    },
    REEDY_RIVER: {
        GRASS: { cover: 0.34, mix: { REEDS: 70, TALL_GRASS: 30 } },
        SILT:  { cover: 0.3,  mix: { REEDS: 100 } },
    },
    WET_MEADOW: {
        GRASS: { cover: 0.38, mix: { TALL_GRASS: 46, REEDS: 20, CORNFLOWER: 8, VIOLET: 8, DAISY: 8, POPPY: 10 } },
        MUD:   { cover: 0.3,  mix: { REEDS: 100 } },
        MOSS:  { cover: 0.2,  mix: { COTTONGRASS: 50, FERN: 50 } },
    },
    HEDGEROW_PLAINS: {
        GRASS: { cover: 0.14, mix: { TALL_GRASS: 60, POPPY: 12, DAISY: 10, DANDELION: 10, CORNFLOWER: 8 } },
    },
    THORNVELD: {
        GRASS:       { cover: 0.06, mix: { TALL_GRASS: 70, DEAD_BUSH: 30 } },
        COARSE_DIRT: { cover: 0.03, mix: { DEAD_BUSH: 60, SPINIFEX: 40 } },
    },
    LICHEN_TUNDRA: {
        MOSS:         { cover: 0.08, mix: { COTTONGRASS: 60, HEATHER: 40 } },
        LICHEN_STONE: { cover: 0.01, mix: { HEATHER: 100 } },
    },
    STEPPE: {
        DRY_GRASS: { cover: 0.09, mix: { TALL_GRASS: 86, DEAD_BUSH: 6, CORNFLOWER: 4, POPPY: 4 } },
        GRASS:     { cover: 0.08, mix: { TALL_GRASS: 78, CORNFLOWER: 9, POPPY: 7, DANDELION: 6 } },
    },
    SCRUBLAND: {
        DRY_GRASS: { cover: 0.05, mix: { TALL_GRASS: 60, DEAD_BUSH: 25, POPPY: 15 } },
        GRASS:     { cover: 0.07, mix: { TALL_GRASS: 58, POPPY: 20, VIOLET: 12, DAISY: 10 } },
    },
    CLOUD_FOREST: {
        MOSS:   { cover: 0.15, mix: { FERN: 80, TALL_GRASS: 8, BROWN_MUSHROOM: 12 } },
        GRASS:  { cover: 0.12, mix: { FERN: 62, TALL_GRASS: 38 } },
        PODZOL: { cover: 0.1,  mix: { FERN: 75, BROWN_MUSHROOM: 25 } },
    },
    FERN_FOREST: {
        MOSS:   { cover: 0.2,  mix: { FERN: 85, BROWN_MUSHROOM: 10, TALL_GRASS: 5 } },
        GRASS:  { cover: 0.15, mix: { FERN: 70, TALL_GRASS: 30 } },
        PODZOL: { cover: 0.15, mix: { FERN: 80, BROWN_MUSHROOM: 20 } },
    },
};

const N = CHUNK_SIZE;
const SZ = N * CHUNK_SIZE_Y;
const BEDROCK_TOP = WORLD_MIN_Y + 2;

const SNOW_T  = 0.14;     // snow lies where the temperature (after altitude) is below this
const GLACIER_T = -0.12;  // … and packed ice builds up under it below this
const ICE_T   = 0.14;     // water freezes over below this
const STEEP   = 1.25;     // rise per block above which soil gives way to the biome's rock
const BAND_PERIOD = 96;   // blocks before a biome's bands repeat
const FAR_WATER_SURFACE = 0.875; // far terrain: the water's surface in its block (WATER_SURFACE, as the chunks draw standing water)

/** Used when no geology.json is loaded (the old fallback gamepack). */
const DEFAULT_GEOLOGY = {
    bedrock: 'BEDROCK',
    stone: 'STONE',
    deepStone: { block: 'SLATE', y: 0, wobble: 5, blend: 4 },
    rockBlobs: [
        { block: 'GRANITE',  minY: -70, maxY: 180, frequency: 0.00012, radius: [2.5, 4.5] },
        { block: 'DIORITE',  minY: -70, maxY: 180, frequency: 0.00012, radius: [2.5, 4.5] },
        { block: 'ANDESITE', minY: -70, maxY: 220, frequency: 0.00016, radius: [2.5, 5] },
        { block: 'DIRT',     minY: 0,   maxY: 220, frequency: 0.000078, radius: [2, 3.5] },
        { block: 'GRAVEL',   minY: -60, maxY: 220, frequency: 0.000078, radius: [2, 3.5] },
    ],
    blobHosts: ['STONE', 'SLATE'],
    ores: [
        { block: 'COAL_ORE', minY: 0,    maxY: 260, frequency: 0.0062, minSize: 4, maxSize: 14 },
        { block: 'IRON_ORE', minY: -110, maxY: 190, frequency: 0.0068, minSize: 3, maxSize: 9 },
        { block: 'GOLD_ORE', minY: -128, maxY: -30, frequency: 0.0045, minSize: 2, maxSize: 7 },
    ],
    oreHosts: ['STONE', 'SLATE', 'GRANITE', 'DIORITE', 'ANDESITE', 'LIMESTONE', 'SANDSTONE', 'RED_SANDSTONE', 'TERRACOTTA'],
    caves: {},
};

function mergeGeology(defs) {
    const g = (Array.isArray(defs) ? defs : defs ? [defs] : []).find(d => d && d.name === 'geology') ?? {};
    return {
        ...DEFAULT_GEOLOGY, ...g,
        deepStone: { ...DEFAULT_GEOLOGY.deepStone, ...(g.deepStone ?? {}) },
        caves: { ...(g.caves ?? {}) },
    };
}

// Vein random-walk steps: +X -X +Y -Y +Z -Z.
const VEIN_DX = [1, -1, 0, 0, 0, 0];
const VEIN_DY = [0, 0, 1, -1, 0, 0];
const VEIN_DZ = [0, 0, 0, 0, 1, -1];

export class TerrainGenerator {
    /**
     * @param {number}          seed
     * @param {BlockRegistry}   blockRegistry
     * @param {object[]}        biomes    biome definitions (data/biomes)
     * @param {object[]|object} [terrain] world settings (data/terrain: geology.json)
     * @param {object}          [flat]    a Flat world's settings (engine/FlatWorld.js):
     *        level ground and nothing under it but its layers
     * @param {number}          [worldGen] the world's generator version (3 or
     *        more): which biomes it has (Biomes.js biomesOf). Default: the newest.
     */
    constructor(seed, blockRegistry, biomes, terrain, flat = null, worldGen = WORLD_GEN) {
        this.seed = seed | 0;
        this.reg = blockRegistry;
        const G = this.geology = mergeGeology(terrain);
        this.biomes = new BiomeSet(biomes, worldGen);
        this.flat = normaliseFlat(flat);
        this.geo = new Geography(this.seed, this.biomes, this.flat);
        this.caves = new CaveCarver(this.seed, G.caves);
        // A Flat world of the player's own layers: block ids and thicknesses,
        // top first (null: the ground is the biome's, as in a normal world).
        this.flatLayers = this.flat?.mode === 'layers'
            ? this.flat.layers.map(l => ({ id: blockIdOf(blockRegistry, l.block), depth: l.depth }))
            : null;

        const id = (n) => blockIdOf(blockRegistry, n);
        this.ids = {
            air: 0, water: id('WATER'), ice: id('ICE'), bedrock: id(G.bedrock),
            stone: id(G.stone), deep: id(G.deepStone.block), snow: id('SNOW'), packedIce: id('PACKED_ICE'),
            grass: blockRegistry.getByName('GRASS')?.id ?? -1,
            // Where a river steps down: falling water, and a flow over it (none in a pack without them).
            fall: blockRegistry.getByName('WATER_FALL')?.id ?? 0, flow7: blockRegistry.getByName('WATER_7')?.id ?? 0,
        };
        this.surfaces = this.biomes.list.map((b, i) => this._compile(b.surface, i));

        const s = (k) => new Simplex(hashSeed(this.seed, 0x3d7a11, k));
        this.nDetail = s(1);    // snow line, steepness and layer-depth wobble
        this.nPatch  = s(2);
        this.nDeep   = s(3);
        this.nBand   = s(4);

        const hostSet = (names) => {
            const t = new Uint8Array(65536);
            for (const n of names ?? []) { const d = blockRegistry.getByName(n); if (d) t[d.id] = 1; }
            return t;
        };
        this.blobHosts = hostSet(G.blobHosts);
        this.oreHosts = hostSet(G.oreHosts);
        this.blobs = (G.rockBlobs ?? []).map(b => ({
            id: id(b.block), minY: b.minY ?? -64, maxY: b.maxY ?? 128, frequency: b.frequency ?? 0,
            r0: b.radius?.[0] ?? 2, r1: b.radius?.[1] ?? 4,
        })).filter(b => b.frequency > 0 && b.id !== this.ids.stone);
        const ore = (o) => ({
            id: id(o.block), minY: o.minY ?? -64, maxY: o.maxY ?? 128, frequency: o.frequency ?? 0,
            minSize: o.minSize ?? 3, maxSize: o.maxSize ?? Math.max(o.minSize ?? 3, 8),
        });
        this.ores = (G.ores ?? []).map(ore);
        this.biomeOres = this.biomes.list.map(b => (b.ores ?? []).map(ore));

        this.placer = new StructurePlacer(this.seed, blockRegistry, this.biomes, this.geo,
            (x, z, col) => this._cover(x, z, col.water, col.biome, col.slope, col.temp, col.flags));
        if (this.flat) {
            this.placer.plants    = this.flat.decorations;
            this.placer.buildings = this.flat.structures;
        }
        this.topBlocks = new Uint16Array(N * N);
        this._cv = { cover: null, top: 0, first: -1, snowy: false, steep: false, glacier: 0 };

        // Small plants (SMALL_PLANTS), by the id of the ground: its cover, and
        // the plants with their shares running up to 1. A pack without the
        // plants — or whose plant of that name is a block one cannot walk
        // through — has none: never a stand-in, which would be a cube.
        const plantTable = (grounds) => {
            const t = [];
            for (const [ground, spec] of Object.entries(grounds)) {
                const g = blockRegistry.getByName(ground);
                const list = Object.entries(spec.mix).map(([n, w]) => [blockRegistry.getByName(n), w]).filter(([d]) => d?.model && d.soft);
                const total = list.reduce((sum, [, w]) => sum + w, 0);
                if (!g || !total) continue;
                let run = 0;
                t[g.id] = { cover: spec.cover, inland: !!spec.inland, ids: list.map(([d]) => d.id), upTo: list.map(([, w]) => (run += w / total)) };
            }
            return t;
        };
        this.smallPlants = plantTable(SMALL_PLANTS);
        // A biome's own (BIOME_PLANTS), by its index: null for most.
        // (A variant of a biome has its base's, unless it has its own.)
        const plantsOf = (b) => BIOME_PLANTS[b.name] ?? (b.variantOf ? BIOME_PLANTS[b.variantOf] : null);
        this.biomePlants = this.biomes.list.map(b => (plantsOf(b) ? plantTable(plantsOf(b)) : null));
        this.plantCover = this.biomes.list.map(b => {
            const name = String(b.name ?? ''), base = String(b.variantOf ?? '');
            const k = (PLANT_COVER.find(([re]) => re.test(name)) ?? (base ? PLANT_COVER.find(([re]) => re.test(base)) : null))?.[1] ?? 1;
            return b.category === 'beach' || b.category === 'ocean' || b.category === 'river' ? -k : k;      // (< 0: not inland)
        });
    }

    // ── Public API ───────────────────────────────────────────────────────────

    /** The finished chunk: terrain, caves, rock, ores and structures. */
    generate(cx, cz) {
        const voxels = this.generateChunk(cx, cz);
        this.placer.apply(voxels, cx, cz, this.lastColumns, this.topBlocks);
        if (this.placer.plants) this._smallPlants(voxels, cx, cz, this.lastColumns);
        return voxels;
    }

    /**
     * Grass, ferns, flowers and mushrooms on the ground of chunk (cx, cz):
     * for each column a hash of the seed and the place says whether one
     * stands there, and which — so a chunk is the same whenever it is made,
     * and no column has to know its neighbour. Thicker in some places than
     * others (a noise): a meadow has its bare patches. Only on the ground as
     * the terrain left it, with air over it: not under a tree that took the
     * place, not where a cave came up through the ground, not under water.
     */
    _smallPlants(vox, cx, cz, cols) {
        const table = this.smallPlants;
        if (table.length === 0) return;
        const ox = cx * N, oz = cz * N;
        for (let lx = 0; lx < N; lx++) {
            for (let lz = 0; lz < N; lz++) {
                const c = lx * N + lz;
                if (cols.water[c] !== NO_WATER) continue;
                const ly = cols.top[c] - WORLD_MIN_Y;
                if (ly < 0 || ly >= CHUNK_SIZE_Y - 1) continue;
                const i = lx + ly * N + lz * SZ;
                const spec = this.biomePlants[cols.biome[c]]?.[vox[i]] ?? table[vox[i]];
                if (spec === undefined || vox[i + N] !== 0) continue;
                const k = this.plantCover[cols.biome[c]] ?? 1;
                if (k < 0 && spec.inland) continue;
                const x = ox + lx, z = oz + lz;
                const h = hashSeed(this.seed, 0x51a17, x, z);
                const thick = 0.35 + 1.3 * Math.max(0, 0.5 + this.nPatch.noise2(x / 29, z / 29));
                if ((h & 0xffff) / 65536 >= spec.cover * Math.abs(k) * thick) continue;
                const r = (h >>> 16) / 65536;
                let p = 0;
                while (p < spec.upTo.length - 1 && r >= spec.upTo[p]) p++;
                vox[i + N] = spec.ids[p];
            }
        }
    }

    /**
     * Terrain, caves, rock and ores for chunk (cx, cz) — everything but the
     * structures. Leaves the column data in `lastColumns` (Geography.region's
     * scratch, valid until the next chunk) and each column's top block in
     * `topBlocks`.
     */
    generateChunk(cx, cz) {
        const ox = cx * N, oz = cz * N;
        const cols = this.geo.region(ox, oz, N);
        const vox = new Uint16Array(CHUNK_VOLUME);
        for (let lx = 0; lx < N; lx++) {
            for (let lz = 0; lz < N; lz++) this._fillColumn(vox, lx, lz, ox + lx, oz + lz, cols, lx * N + lz);
        }
        // A Flat world is its layers and nothing else.
        if (!this.flat) {
            this.caves.carve(vox, ox, oz, cols, this.ids);
            this._placeBlobs(vox, cx, cz);
            this._placeOres(vox, cx, cz, cols);
        }
        this.lastColumns = cols;
        return vox;
    }

    // ── Surfaces ─────────────────────────────────────────────────────────────

    _compile(S, biomeIndex) {
        const id = (n) => blockIdOf(this.reg, n);
        const cover = (c) => ({ top: id(c.top), layers: c.layers.map(l => ({ id: id(l.block), depth: l.depth })) });
        const patches = (list) => list.map((p, k) => ({
            id: id(p.block), scale: p.scale, thr: p.threshold, under: p.under,
            off: (biomeIndex * 7 + k) * 13.37,
        }));
        let bands = null;
        if (S.bands) {
            // Stripes 1–4 blocks thick, the biome's list in order, repeating.
            bands = new Uint16Array(BAND_PERIOD);
            const ids = S.bands.map(id);
            let y = 0, k = 0;
            while (y < BAND_PERIOD) {
                const t = 1 + hashSeed(this.seed, biomeIndex, y, 0xba2d) % 4;
                for (let i = 0; i < t && y < BAND_PERIOD; i++, y++) bands[y] = ids[k % ids.length];
                k++;
            }
        }
        return {
            ground: cover({ top: S.top, layers: S.layers }),
            steep: cover(S.steep),
            underwater: cover(S.underwater),
            stone: id(S.stone),
            deep: S.deep ? id(S.deep) : this.ids.deep,
            snow: id(S.snow),
            patches: patches(S.patches),
            underwaterPatches: patches(S.underwaterPatches),
            bands, bandDepth: S.bandDepth,
            topDepth: S.topDepth,
        };
    }

    /**
     * Decide a column's cover and return its top block. Pure in (x, z) and the
     * column's values, so the structure placer can ask about columns in other
     * chunks and get what those chunks built. Leaves the choice in this._cv.
     */
    _cover(x, z, water, biome, slope, temp, flags) {
        const S = this.surfaces[biome];
        const cv = this._cv;
        if (this.flatLayers) {
            // The player's layers: the top one, whatever the biome and the cold.
            cv.cover = S.ground; cv.top = this.flatLayers[0].id; cv.first = -1;
            cv.snowy = false; cv.steep = false; cv.glacier = 0;
            return cv.top;
        }
        const d = this.nDetail.noise2(x / 14, z / 14);
        let cover, patches, snowy = false, steep = false;
        if (water !== NO_WATER || (flags & COL_SHORE)) {
            // Beds of seas, rivers and lakes, and a lake's shore: sand,
            // gravel, clay or mud by biome.
            cover = S.underwater;
            patches = S.underwaterPatches;
        } else {
            steep = slope > STEEP + 0.35 * d;
            snowy = temp + 0.04 * d < SNOW_T;
            // Snow clings to moderate slopes; sheer rock stays bare.
            if (steep && snowy && slope < STEEP + 0.9) steep = false;
            if (steep) { cover = S.steep; patches = null; snowy = false; }
            else { cover = S.ground; patches = S.patches; }
        }
        let t = cover.top, first = -1;
        if (patches) {
            for (let k = 0; k < patches.length; k++) {
                const p = patches[k];
                if (this.nPatch.noise2(x / p.scale + p.off, z / p.scale - p.off) > p.thr) {
                    t = p.id;
                    if (p.under) first = p.id;
                    break;
                }
            }
        }
        let glacier = 0;
        if (snowy) {
            t = S.snow;
            if (temp < GLACIER_T && slope < 1) glacier = Math.min(5, 2 + Math.floor((GLACIER_T - temp) * 20));
        }
        cv.cover = cover; cv.top = t; cv.first = first; cv.snowy = snowy; cv.steep = steep; cv.glacier = glacier;
        return t;
    }

    _fillColumn(vox, lx, lz, x, z, cols, c) {
        const ids = this.ids;
        const top = cols.top[c], water = cols.water[c], biome = cols.biome[c];
        const S = this.surfaces[biome];
        const base = lx + lz * SZ;
        const put = (y0, y1, id) => {
            if (y0 < WORLD_MIN_Y) y0 = WORLD_MIN_Y;
            if (y1 > WORLD_MAX_Y) y1 = WORLD_MAX_Y;
            for (let y = y0, i = base + (y0 - WORLD_MIN_Y) * N; y <= y1; y++, i += N) vox[i] = id;
        };

        if (this.flatLayers) {
            // The stack, from the top down; under it there is nothing.
            this.topBlocks[c] = this.flatLayers[0].id;
            let y = top;
            for (const l of this.flatLayers) { put(y - l.depth + 1, y, l.id); y -= l.depth; }
            return;
        }
        put(WORLD_MIN_Y, BEDROCK_TOP, ids.bedrock);
        const topId = this._cover(x, z, water, biome, cols.slope[c], cols.temp[c], cols.flags[c]);
        this.topBlocks[c] = topId;
        if (top > BEDROCK_TOP) {
            const cv = this._cv;
            const cover = cv.cover;
            // Top block(s): deep sand on dunes, a snow cap over a glacier.
            const topDepth = water === NO_WATER && !cv.steep ? S.topDepth : 1;
            let y = top;
            put(y - topDepth + 1, y, topId);
            y -= topDepth;
            if (cv.glacier) { put(y - cv.glacier + 1, y, ids.packedIce); y -= cv.glacier; }
            // The cover's layers, the first a block deeper or shallower here and there.
            const jit = Math.round(1.1 * this.nDetail.noise2(x / 9 + 40.5, z / 9 - 17.25));
            const layers = cover.layers;
            for (let k = 0; k < layers.length; k++) {
                const dd = layers[k].depth + (k === 0 ? jit : 0);
                if (dd <= 0) continue;
                put(y - dd + 1, y, k === 0 && cv.first >= 0 ? cv.first : layers[k].id);
                y -= dd;
            }
            // Rock below: the deep stone up to a wavy, ragged boundary, then the
            // biome's stone.
            const D = this.geology.deepStone;
            const deepTop = Math.floor(D.y + D.wobble * this.nDeep.noise2(x / 60, z / 60) +
                                       D.blend * this.nDeep.noise2(x * 0.37 + 11.3, z * 0.37 - 5.1));
            const stoneTop = y;
            put(BEDROCK_TOP + 1, Math.min(deepTop, stoneTop), S.deep);
            put(Math.max(deepTop + 1, BEDROCK_TOP + 1), stoneTop, S.stone);
            // Badlands: stripes of terracotta under the cover, and right up to
            // the surface on the cliffs.
            if (S.bands && water === NO_WATER) {
                const lo = Math.max(BEDROCK_TOP + 1, top - S.bandDepth);
                const hi = cv.steep ? top : stoneTop;
                const wob = Math.round(3 * this.nBand.noise2(x / 50, z / 50));
                for (let yy = lo, i = base + (lo - WORLD_MIN_Y) * N; yy <= hi; yy++, i += N) {
                    vox[i] = S.bands[(((yy + wob) % BAND_PERIOD) + BAND_PERIOD) % BAND_PERIOD];
                }
            }
        }
        if (water !== NO_WATER) {
            put(Math.max(top + 1, BEDROCK_TOP + 1), water, ids.water);
            // Not where water beside stands at another level: a fall onto ice would run on over it.
            if (cols.calm[c] && this._freezes(x, z, top, water, cols.temp[c])) put(water, water, ids.ice);
        }
        // A river through the land in a cave: its hollow, the water in it, and
        // the river's bed under it.
        const tTop = cols.tunTop[c];
        let tWater = NO_WATER;
        if (tTop !== NO_WATER) {
            const lo = cols.tunLo[c];
            put(lo + 1, tTop, ids.air);
            tWater = cols.tunWater[c];
            if (tWater !== NO_WATER && lo < tWater) {
                put(lo + 1, tWater, ids.water);
                if (lo > BEDROCK_TOP) put(lo, lo, S.underwater.top);
            }
        }
        // Where the river steps down beside it: the water falls into this
        // column from the level beside, with a flow on top (Geography RIVER_STEP).
        const fall = cols.fall[c];
        if (fall !== NO_WATER && ids.fall && ids.flow7) {
            const lv = water !== NO_WATER ? water : tWater;
            if (lv !== NO_WATER) { put(lv + 1, fall - 1, ids.fall); put(fall, fall, ids.flow7); }
        }
    }

    /** Does the water standing over this column freeze? Broken ice near the edge. */
    _freezes(x, z, top, water, temp) {
        const above = (y) => (y > LAPSE_START ? y - LAPSE_START : 0);
        const tWater = temp - (above(water) - above(top)) * LAPSE_RATE;
        return tWater + 0.05 * this.nDetail.noise2(x / 11 - 33.3, z / 11 + 20.7) < ICE_T;
    }

    // ── Far terrain (FarTiles.js) ────────────────────────────────────────────

    /**
     * The colour far terrain draws each block with (r, g, b per id): its top
     * texture's average from the render thread, so distant land matches the
     * chunks it continues. Until one is set, the blocks' own colours.
     */
    setFarPalette(palette) { this.farPalette = palette ?? null; }

    /**
     * The biomes' colours (Biomes.biomeTintTable: 12 floats a biome — grass,
     * foliage, water, sky), so far terrain's grass, crowns and water take their
     * country's colours as the chunks do (the chunk shader's tint map).
     */
    setBiomeTints(table) { this.farTints = table ?? null; }

    /**
     * out.r/g/b (a block's colour from far off: its texture's average) in biome
     * `b`'s colour of kind `k` (0 grass, 1 foliage, 2 water): × that colour /
     * the colour the kind is painted in — exactly the biome's colour for the
     * block the kind is measured by, and its own shade of it for the rest, as
     * the chunk shader's tinted() has it.
     */
    _tintFar(out, b, k) {
        const T = this.farTints;
        if (!T || b * 12 + 11 >= T.length) return;
        const o = b * 12 + k * 3, P = k === 0 ? TINT_PAINTED.grass : k === 1 ? TINT_PAINTED.foliage : TINT_PAINTED.water;
        out.r *= T[o] / P[0]; out.g *= T[o + 1] / P[1]; out.b *= T[o + 2] / P[2];
    }

    _farRgb(id, out, k = 1) {
        const P = this.farPalette;
        let r, g, b;
        if (P && id * 3 + 2 < P.length) { r = P[id * 3]; g = P[id * 3 + 1]; b = P[id * 3 + 2]; }
        else { const d = this.reg.get(id); const c = d.topColor ?? d.color ?? [0.5, 0.5, 0.5]; r = c[0]; g = c[1]; b = c[2]; }
        out.r = r * k; out.g = g * k; out.b = b * k;
    }

    /**
     * One column as far terrain draws it, into `out`: `h`, the world Y of its
     * ground — under water, the bed — and `w`, the world Y of the water's
     * surface over it (NaN where there is none, or it is frozen: then `h` is the
     * ice's top); with `wantColor` its colour `r, g, b` — the surface block the
     * chunk would have (snow, rock, sand, patches…; under water the bed's), ice,
     * forests as a raised canopy in their leaves' colour — and the water's,
     * `wr, wg, wb`, in its biome's colour. The water is drawn as a surface of
     * its own, see-through, over the ground under it (FarTiles; the user,
     * 2026-12-10: "LOD chunks should render the ground under water instead of
     * stopping at the surface of water. Water should render transparent
     * still"). Exactly the chunk's geography (Geography.column), so far terrain
     * meets the chunks where they end.
     */
    farSample(x, z, wantColor, out, canopy = true) {
        const c = this.geo.column(x, z);
        return this._farPoint(x, z, c.top, c.water, c.biome, c.slope, c.temp, c.flags, wantColor, out, canopy);
    }

    /**
     * farSample over an m×m lattice `step` blocks apart from (x0, z0), from one
     * pass of Geography.region() in its coarse mode: heights into H and colours
     * into rgb (3 floats a point), index i * m + j with i along x. A quarter of
     * the cost per point of asking column by column; the price is that slopes
     * and the distances to rivers and coasts are measured across the lattice.
     *
     * `canopy` false leaves the trees out of it — bare ground, for the tiles
     * near enough to draw them as shapes (farFeatures, which reads the lattice
     * this leaves behind and so must be called before anything else here).
     */
    farGrid(x0, z0, step, m, H, rgb, canopy = true, W = null, wrgb = null) {
        const O = this.geo.region(x0, z0, m, step);
        const s = this._farS ??= { h: 0, w: NaN, r: 0, g: 0, b: 0, wr: 0, wg: 0, wb: 0 };
        for (let i = 0; i < m; i++) {
            for (let j = 0; j < m; j++) {
                const o = i * m + j;
                this._farPoint(x0 + i * step, z0 + j * step, O.top[o], O.water[o], O.biome[o],
                               O.slope[o], O.temp[o], O.flags[o], true, s, canopy);
                H[o] = s.h;
                rgb[o * 3] = s.r; rgb[o * 3 + 1] = s.g; rgb[o * 3 + 2] = s.b;
                if (W) { W[o] = s.w; wrgb[o * 3] = s.wr; wrgb[o * 3 + 1] = s.wg; wrgb[o * 3 + 2] = s.wb; }
            }
        }
        this._farLattice = { O, x0, z0, step, m };
    }

    /**
     * The plants and buildings of the square of `size` blocks at (x0, z0), as
     * far terrain draws them: emit(x, y, z, proxy, hash, dense) with (x, z) the
     * root, y the ground under it, `proxy` its boxes (StructurePlacer.proxies)
     * and `dense` whether it stands in a wood.
     * They are the ones the chunks there have, placed by the same rule from
     * the same cells; what the rule is told about each spot comes from the
     * lattice of the farGrid() call just before (the nearest point's biome and
     * slope, the height between points), so now and then one differs.
     *
     * @param {number} thin  keep one plant in this many (see StructurePlacer.farScan)
     * @param {(x, z) => boolean} [skip]  leave out what is rooted here
     */
    farFeatures(x0, z0, size, emit, thin = 1, skip = null) {
        const L = this._farLattice;
        if (!L) return;
        const { O, step, m } = L;
        const col = this._farCol ??= { top: 0, water: 0, biome: 0, slope: 0, flags: 0, topBlock: 0, y: 0 };
        const at = (x, z) => {
            const fi = Math.min(Math.max((x - L.x0) / step, 0), m - 1), fj = Math.min(Math.max((z - L.z0) / step, 0), m - 1);
            const o = Math.round(fi) * m + Math.round(fj);
            col.top = O.top[o]; col.water = O.water[o]; col.biome = O.biome[o];
            col.slope = O.slope[o]; col.flags = O.flags[o];
            col.topBlock = this._cover(x, z, col.water, col.biome, col.slope, O.temp[o], col.flags);
            // The ground between the lattice's points.
            const i0 = Math.min(Math.floor(fi), m - 2), j0 = Math.min(Math.floor(fj), m - 2);
            const u = fi - i0, v = fj - j0, a = i0 * m + j0;
            col.y = (O.top[a] * (1 - u) + O.top[a + m] * u) * (1 - v) + (O.top[a + 1] * (1 - u) + O.top[a + m + 1] * u) * v + 1;
            return col;
        };
        this.placer.farScan(x0, z0, size, at, (x, z, c, proxy, h, dense) => {
            if (skip && skip(x, z)) return;
            emit(x, c.y, z, proxy, h, dense);
        }, thin);
    }

    /** The colour far terrain gives block `id`, into out.r/g/b (× k). */
    farColor(id, out, k = 1) { this._farRgb(id, out, k); return out; }

    _farPoint(x, z, top, water, biome, slope, temp, flags, wantColor, out, canopy = true) {
        const wet = water !== NO_WATER;
        // Open water is drawn over its bed; ice is the surface itself.
        const open = wet && !this._freezes(x, z, top, water, temp);
        out.h = (wet && !open ? water : top) + 1;
        out.w = open ? water + FAR_WATER_SURFACE : NaN;
        if (!wantColor && !wet) {
            // The canopy raises the surface, colour or not, so neighbouring
            // tiles agree on the heights their normals are taken from.
            if (!canopy) return out;
            const id = this._cover(x, z, water, biome, slope, temp, flags);
            const cp = this.placer.canopy[biome];
            if (cp.cover > 0.02 && !this._cv.steep && this.placer.soil.has(id)) out.h += cp.height * cp.cover * 0.75;
            return out;
        }
        if (!wantColor) return out;
        if (wet) {
            if (!open) { this._farRgb(this.ids.ice, out); return out; }
            // The water, in its country's colour; the ground is its bed.
            const wc = this._farWc ??= { r: 0, g: 0, b: 0 };
            this._farRgb(this.ids.water, wc);
            this._tintFar(wc, biome, 2);
            out.wr = wc.r; out.wg = wc.g; out.wb = wc.b;
            this._farRgb(this._cover(x, z, water, biome, slope, temp, flags), out);
            return out;
        }
        const id = this._cover(x, z, water, biome, slope, temp, flags);
        this._farRgb(id, out);
        if (id === this.ids.grass) this._tintFar(out, biome, 0);
        const cp = this.placer.canopy[biome];
        if (canopy && cp.cover > 0.02 && !this._cv.steep && this.placer.soil.has(id)) {
            // Tree cover: the crowns' colour over the ground's, and the crowns'
            // height spread over the ground they shade.
            let lr = 0, lg = 0, lb = 0, w = 0;
            for (const [leaf, share] of cp.leaves) {
                const r = out.r, g = out.g, b = out.b;
                this._farRgb(leaf, out);
                lr += out.r * share; lg += out.g * share; lb += out.b * share; w += share;
                out.r = r; out.g = g; out.b = b;
            }
            const f = cp.cover * 0.85;
            const tg = this._tintG ??= { r: 0, g: 0, b: 0 };
            tg.r = lr; tg.g = lg; tg.b = lb;
            this._tintFar(tg, biome, 1);
            lr = tg.r; lg = tg.g; lb = tg.b;
            out.r += (lr / w - out.r) * f; out.g += (lg / w - out.g) * f; out.b += (lb / w - out.b) * f;
            out.h += cp.height * cp.cover * 0.75;
        }
        return out;
    }

    // ── Rock and ore ─────────────────────────────────────────────────────────

    /**
     * Blobs of granite, diorite, andesite, dirt and gravel in the stone. The
     * blobs of the eight neighbouring chunks are placed too where they reach
     * in, so a blob is whole even when it straddles a seam.
     */
    _placeBlobs(vox, cx, cz) {
        const hosts = this.blobHosts;
        const ox = cx * N, oz = cz * N;
        for (let bi = 0; bi < this.blobs.length; bi++) {
            const B = this.blobs[bi];
            const lo = Math.max(B.minY, WORLD_MIN_Y + 3), hi = Math.min(B.maxY, WORLD_MAX_Y);
            if (hi < lo) continue;
            const span = hi - lo + 1;
            const attempts = Math.ceil(B.frequency * N * N * span);
            for (let dcx = -1; dcx <= 1; dcx++) for (let dcz = -1; dcz <= 1; dcz++) {
                const bx = cx + dcx, bz = cz + dcz;
                for (let a = 0; a < attempts; a++) {
                    const h = hashSeed(this.seed, bx * 7919 + a, bz * 5237 + bi, 0xb10b);
                    const h2 = hashSeed(h, 3);
                    const r = B.r0 + (h2 & 0xffff) / 0x10000 * (B.r1 - B.r0);
                    const x = bx * N + (h & 15), z = bz * N + ((h >>> 4) & 15);
                    if (x + r < ox || x - r >= ox + N || z + r < oz || z - r >= oz + N) continue;
                    const y = lo + ((h >>> 8) % span);
                    const ry = r * (0.7 + ((h2 >>> 16) & 0xff) / 255 * 0.5);
                    const x0 = Math.max(ox, Math.floor(x - r)), x1 = Math.min(ox + N - 1, Math.ceil(x + r));
                    const z0 = Math.max(oz, Math.floor(z - r)), z1 = Math.min(oz + N - 1, Math.ceil(z + r));
                    const y0 = Math.max(WORLD_MIN_Y, Math.floor(y - ry)), y1 = Math.min(WORLD_MAX_Y, Math.ceil(y + ry));
                    for (let wx = x0; wx <= x1; wx++) for (let wz = z0; wz <= z1; wz++) {
                        const qxz = ((wx - x) / r) ** 2 + ((wz - z) / r) ** 2;
                        if (qxz > 1) continue;
                        const base = (wx - ox) + (wz - oz) * SZ;
                        for (let wy = y0; wy <= y1; wy++) {
                            // A ragged edge rather than a clean ellipsoid: a
                            // cheap per-block hash eats into the outer third.
                            const rag = (((wx * 73856093) ^ (wy * 19349663) ^ (wz * 83492791)) >>> 0 & 255) / 255;
                            if (qxz + ((wy - y) / ry) ** 2 > 1 - 0.38 * rag) continue;
                            const i = base + (wy - WORLD_MIN_Y) * N;
                            if (hosts[vox[i]]) vox[i] = B.id;
                        }
                    }
                }
            }
        }
    }

    _placeOres(vox, cx, cz, cols) {
        // The chunk's commonest land biome adds its own ores to the world's.
        const count = this._count ??= new Uint16Array(256);
        count.fill(0);
        let dom = cols.biome[0];
        for (let c = 0; c < N * N; c++) {
            const b = cols.biome[c];
            if (++count[b] > count[dom]) dom = b;
        }
        this._veins(vox, cx, cz, cols, this.ores, 0);
        if (this.biomeOres[dom].length) this._veins(vox, cx, cz, cols, this.biomeOres[dom], 1);
    }

    /** Random-walk veins, as the old generator placed them, in host rock only. */
    _veins(vox, cx, cz, cols, ores, salt) {
        const hosts = this.oreHosts;
        for (const ore of ores) {
            if (!ore.id || ore.frequency <= 0) continue;
            const loW = Math.max(ore.minY, WORLD_MIN_Y), hiW = Math.min(ore.maxY, WORLD_MAX_Y);
            if (hiW < loW) continue;
            const span = hiW - loW + 1;
            const attempts = Math.ceil(ore.frequency * N * N * span);
            for (let a = 0; a < attempts; a++) {
                const rng = hashSeed(this.seed, cx * 7919 + a, cz * 5237 + ore.id + salt * 131, 6271);
                let x = rng & 0x0F, z = (rng >> 4) & 0x0F;
                const wy0 = loW + (((rng >> 8) & 0xFFFFF) % span);
                if (wy0 > cols.top[x * N + z] - 4) continue;
                let y = wy0 - WORLD_MIN_Y;
                const size = ore.minSize + (hashSeed(rng, a) % (ore.maxSize - ore.minSize + 1));
                for (let i = 0; i < size; i++) {
                    if (x >= 0 && x < N && z >= 0 && z < N && y >= 0 && y < CHUNK_SIZE_Y &&
                        WORLD_MIN_Y + y <= cols.top[x * N + z] - 4) {
                        const idx = x + y * N + z * SZ;
                        if (hosts[vox[idx]]) vox[idx] = ore.id;
                    }
                    const step = hashSeed(rng, i, ore.id) % 6;
                    x += VEIN_DX[step]; y += VEIN_DY[step]; z += VEIN_DZ[step];
                }
            }
        }
    }
}
