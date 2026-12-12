// The world generator: what it promises beyond "it runs".
//
//   - worlds made before the current generator still generate exactly what
//     they always did (legacy/, pinned by a hash of its output)
//   - generation is deterministic
//   - a single column (Geography.column) is bit-for-bit the chunk's, which is
//     what lets structures and weather ask about any column
//   - water is always contained: no water block beside air or above it, across
//     chunk seams too — so no cave or ravine opens under the sea or a lake
//   - every block a biome or the geology names exists
//   - the world has a sensible balance of land, sea and biomes, and every
//     biome turns up on some seed
//   - it stays fast enough
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import { BlockRegistry } from '../src/scripts/engine/BlockRegistry.js';
import { CHUNK_SIZE, CHUNK_SIZE_Y, WORLD_MIN_Y } from '../src/scripts/engine/ChunkData.js';
import { TerrainGenerator } from '../src/scripts/workers/TerrainGenerator.js';
import { LegacyWorldGen } from '../src/scripts/workers/legacy/LegacyTerrainGenerator.js';
import { TerrainGenerator as TerrainGeneratorV2 } from '../src/scripts/workers/legacy/v2/TerrainGenerator.js';
import { Geography, NO_WATER } from '../src/scripts/workers/Geography.js';
import { BiomeSet, biomesOf } from '../src/scripts/workers/Biomes.js';
import { FLAT_TOP, normaliseFlat } from '../src/scripts/engine/FlatWorld.js';
import { WaterSimulator } from '../src/scripts/engine/WaterSimulator.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readDir = (d) => fs.readdirSync(path.join(root, d)).map(f => JSON.parse(fs.readFileSync(path.join(root, d, f), 'utf8')));
const blocks = readDir('data/blocks');
const biomes = readDir('data/biomes');
const terrain = readDir('data/terrain');
const reg = new BlockRegistry();
for (const b of blocks) reg.register(b);

let failures = 0;
function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
    if (!ok) failures++;
}
const N = CHUNK_SIZE, SZ = N * CHUNK_SIZE_Y;
// The pinned hashes are of chunks as they were laid out when the world was 448
// blocks tall: each level of sixteen, bottom up, a row of z at a time. Fed the
// same bytes in the same order however tall the world is now (2026-12-05: 640),
// and nothing above those 448 levels: an old generator makes the same world.
let _aboveOld = 0;
function hashChunk(h, v) {
    const OLD = 448;
    for (let z = 0; z < N; z++) {
        const at = z * SZ;
        h.update(new Uint8Array(v.buffer, v.byteOffset + at * 2, Math.min(OLD, CHUNK_SIZE_Y) * N * 2));
        for (let i = at + OLD * N; i < at + SZ; i++) if (v[i] !== 0) _aboveOld++;
    }
}

// ── Old worlds ───────────────────────────────────────────────────────────────
// The hash of 81 chunks of seed 4242 from the generator as it was before the
// overhaul (test/pipelinebench.mjs printed it then). Changing it means old
// worlds grow seams where new terrain meets what the player already explored.
{
    const gen = new LegacyWorldGen(4242, reg);
    const h = createHash('sha1');
    for (let cz = -4; cz <= 4; cz++) for (let cx = -4; cx <= 4; cx++) {
        const v = gen.generate(cx, cz);
        hashChunk(h, v);
    }
    const got = h.digest('hex');
    check('legacy generator reproduces pre-overhaul worlds exactly', got === 'aecae455623621b6d17286c4b9af8f5887a8f7ad', got);
}
// … and worlds of worldGen 2, whose generator (rivers at sea level, trees of
// cubes) was frozen into legacy/v2/ when worldGen 3 replaced it: 49 chunks of
// seed 4242, structures and plants included, hashed on 2026-11-30.
{
    const gen = new TerrainGeneratorV2(4242, reg, biomesOf(biomes, 2), terrain);
    const h = createHash('sha1');
    for (let cz = -3; cz <= 3; cz++) for (let cx = -3; cx <= 3; cx++) {
        const v = gen.generate(cx * 3, cz * 3);
        hashChunk(h, v);
    }
    const got = h.digest('hex');
    // (f41ac1b7… until 2026-12-01, when the mushroom fields were taken out:
    // five of these chunks are on or beside an island of them. With them put
    // back, the frozen generator still gives f41ac1b7.)
    check('worldGen 2 (frozen in legacy/v2/) reproduces its worlds exactly', got === '1eefeb8bce2b620bd9c5d35f3871cb8d3e4c2b10', got);
}
// … and worlds of worldGen 3, which the current generator makes without the
// biomes of 4 (Biomes.js biomesOf): the same 49 chunks, hashed on 2026-12-01,
// when the mushroom fields were taken out (their land is the only land of a
// world of 3 that came out different) and worldGen 4 brought ten biomes.
// Changing what this generator makes for 4 means freezing it for 3 first.
{
    const gen = new TerrainGenerator(4242, reg, biomes, terrain, null, 3);
    const h = createHash('sha1');
    for (let cz = -3; cz <= 3; cz++) for (let cx = -3; cx <= 3; cx++) {
        const v = gen.generate(cx * 3, cz * 3);
        hashChunk(h, v);
    }
    const got = h.digest('hex');
    check('worldGen 3 reproduces its worlds exactly', got === '282e754bf9eee8e56551a19dabd3d2635277388d', got);
}
// … and of worldGen 4, whose lakes' floors follow the land under them (5's
// only go down toward the middle): the same 49 chunks, hashed on 2026-12-05.
{
    const gen = new TerrainGenerator(4242, reg, biomes, terrain, null, 4);
    const h = createHash('sha1');
    for (let cz = -3; cz <= 3; cz++) for (let cx = -3; cx <= 3; cx++) {
        const v = gen.generate(cx * 3, cz * 3);
        hashChunk(h, v);
    }
    const got = h.digest('hex');
    check('worldGen 4 reproduces its worlds exactly', got === 'd974bc2b96a84dd22c04e15b7e15dba37cdc4af8', got);
}
check('the old generators put nothing above the 448 levels the world had', _aboveOld === 0, `${_aboveOld} blocks`);
// … and of worldGen 5, the first of the world 640 high (so hashed whole), whose
// rivers run along the zero lines of a noise: the same 49 chunks, 2026-12-06,
// when worldGen 6's drainage network replaced them.
{
    const gen = new TerrainGenerator(4242, reg, biomes, terrain, null, 5);
    const h = createHash('sha1');
    for (let cz = -3; cz <= 3; cz++) for (let cx = -3; cx <= 3; cx++) {
        const v = gen.generate(cx * 3, cz * 3);
        h.update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    }
    const got = h.digest('hex');
    check('worldGen 5 reproduces its worlds exactly', got === '52f47c5227800ebc72e91a8f0e56602256b3abe3', got);
}
// … and of worldGen 6, whose rivers and lakes are a drainage network, with
// the biomes and the mountains of 5: the same 49 chunks, 2026-12-07, when
// worldGen 7 made the biomes bigger and the mountains fewer and gentler.
{
    const gen = new TerrainGenerator(4242, reg, biomes, terrain, null, 6);
    const h = createHash('sha1');
    for (let cz = -3; cz <= 3; cz++) for (let cx = -3; cx <= 3; cx++) {
        const v = gen.generate(cx * 3, cz * 3);
        h.update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    }
    const got = h.digest('hex');
    check('worldGen 6 reproduces its worlds exactly', got === '33dd56d420f8a4defafff19a23a91983da3edad5', got);
}
// … and of worldGen 7, the bigger biomes and gentler mountains: the same 49
// chunks, 2026-12-08, when worldGen 8 made the oceans much deeper.
{
    const gen = new TerrainGenerator(4242, reg, biomes, terrain, null, 7);
    const h = createHash('sha1');
    for (let cz = -3; cz <= 3; cz++) for (let cx = -3; cx <= 3; cx++) {
        const v = gen.generate(cx * 3, cz * 3);
        h.update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    }
    const got = h.digest('hex');
    check('worldGen 7 reproduces its worlds exactly', got === '9111227b9dbbd17662d548e8f3d6d9adb3003682', got);
}
// Rivers only ever go down (worldGen 6, the drainage network; the user,
// 2026-12-06: "Lakes in current worlds keep moving up and down through the
// same stream over and over again"). Over a stretch of land with a lake, a
// river out of it and one through a hill in a cave, every river's water is
// split into the runs of one level: no run has only higher water beside it
// (a dip the river climbs out of again) unless it meets a lake or the sea at
// its level or under it — or the edge of the map. A world of 5 has them.
{
    const dips = (ver) => {
        const geo = new Geography(2024, new BiomeSet(biomes, ver));
        const X0 = 300, Z0 = -1000, M = 768, W = 128;
        const lvl = new Int16Array(M * M).fill(NO_WATER), kind = new Uint8Array(M * M);   // 1 river, 2 other water
        for (let bx = 0; bx < M; bx += W) for (let bz = 0; bz < M; bz += W) {
            const O = geo.region(X0 + bx, Z0 + bz, W, 1);
            for (let lx = 0; lx < W; lx++) for (let lz = 0; lz < W; lz++) {
                const o = lx * W + lz, i = (bx + lx) + (bz + lz) * M;
                const river = (O.flags[o] & 2) && !(O.flags[o] & 1);
                if (O.water[o] !== NO_WATER) { lvl[i] = O.water[o]; kind[i] = river && O.water[o] > 64 ? 1 : 2; }
                else if (O.tunWater[o] !== NO_WATER) { lvl[i] = O.tunWater[o]; kind[i] = 1; }
            }
        }
        const run = new Int32Array(M * M).fill(-1);
        let count = 0, runs = 0;
        for (let s = 0; s < M * M; s++) {
            if (kind[s] !== 1 || run[s] >= 0) continue;
            const cells = [s]; run[s] = runs;
            let lower = false, higher = false, other = false, edge = false;
            for (let h = 0; h < cells.length; h++) {
                const i = cells[h], x = i % M, z = (i / M) | 0;
                if (x === 0 || z === 0 || x === M - 1 || z === M - 1) edge = true;
                for (const m of [x > 0 ? i - 1 : -1, x < M - 1 ? i + 1 : -1, i - M, i + M]) {
                    if (m < 0 || m >= M * M || kind[m] === 0) continue;
                    if (kind[m] === 2) { if (lvl[m] <= lvl[s]) other = true; continue; }
                    if (lvl[m] === lvl[s]) { if (run[m] < 0) { run[m] = runs; cells.push(m); } }
                    else if (lvl[m] < lvl[s]) lower = true; else higher = true;
                }
            }
            runs++;
            if (higher && !lower && !other && !edge) count++;
        }
        return { count, runs };
    };
    const v6 = dips(6), v5 = dips(5);
    check('rivers only ever go down, from water to water (worldGen 6; 5 left as it was)', v6.runs > 12 && v6.count === 0 && v5.count > 5,
        `dips a river climbs out of: ${v6.count} in ${v6.runs} runs of one level (worldGen 5: ${v5.count} in ${v5.runs})`);
}
// A lake's floor only goes down on the way in to its middle (worldGen 5,
// Geography lakeBowls; the user, 2026-12-05: "never up in any way"): for
// every column of four lakes, the column a step nearer the middle is no
// higher. A world of 4 keeps its floors, which follow the land under them.
{
    const rises = (ver) => {
        const geo = new Geography(2026, new BiomeSet(biomes, ver));
        const lakes = [...geo._collectLakes(-6000, -6000, 6000, 6000)].filter(L => L.r > 10 && L.r < 40).slice(0, 4);
        let cols = 0, up = 0, most = 0;
        for (const L of lakes) {
            const R = Math.ceil(L.r * 1.35), top = new Map();
            for (let x = Math.floor(L.x) - R; x <= Math.floor(L.x) + R; x++) for (let z = Math.floor(L.z) - R; z <= Math.floor(L.z) + R; z++) {
                const c = geo.column(x, z);
                if ((c.flags & 1) && c.water === L.level && c.top < L.level) top.set(x + ',' + z, c.top);
            }
            for (const [k, t] of top) {
                const [x, z] = k.split(',').map(Number);
                const dx = L.x - x, dz = L.z - z, d = Math.hypot(dx, dz);
                if (d < 1.5) continue;
                const n = top.get(Math.round(x + dx / d) + ',' + Math.round(z + dz / d));
                if (n === undefined) continue;
                cols++;
                if (n > t) { up++; most = Math.max(most, n - t); }
            }
        }
        return { cols, up, most };
    };
    const v4 = rises(4), v5 = rises(5);
    check('a lake\'s floor only goes down toward its middle (worldGen 5; 4 left as it was)',
        v5.cols > 5000 && v5.most <= 1 && v5.up < v5.cols * 0.002 && v4.up > v5.up * 5,
        `rises a step in: ${v5.up} of ${v5.cols} (most ${v5.most}); worldGen 4: ${v4.up} (most ${v4.most})`);
}
// Which biomes a world has: each version its own, each biome at its place.
{
    const v3 = new BiomeSet(biomes, 3).list, v4 = new BiomeSet(biomes, 4).list;
    const added = biomes.filter(b => b.since === 4).map(b => b.name);
    check('worldGen 4 brings ten biomes, and a world of 3 has none of them',
        added.length === 10 && !v3.some(b => added.includes(b.name)) && added.every(n => v4.some(b => b.name === n)), added.join(', '));
    check('… and keeps every biome of its own at its place, the mushroom fields\' (12) empty',
        v3.length === 28 && v3[12].name === 'RETIRED_12' && v3.every((b, i) => i === 12 || b.legacy.slot === i));
    check('every biome has a place of its own', new Set(biomes.map(b => b.slot)).size === biomes.length && biomes.every(b => Number.isInteger(b.slot)));
    const five = biomes.filter(b => b.since === 5), v5 = new BiomeSet(biomes, 5);
    const fresh = five.filter(b => !b.variantOf), varied = five.filter(b => b.variantOf);
    const bases = biomes.filter(b => !b.variantOf).map(b => b.name);
    check('worldGen 5 brings fifteen biomes and a variant of every biome, none of them in a world of 4',
        fresh.length === 15 && varied.length === bases.length && bases.every(n => varied.some(v => v.variantOf === n))
        && !v4.some(b => b.legacy?.since === 5) && five.every(b => v5.list.some(x => x.name === b.name)),
        `${fresh.length} new, ${varied.length} variants of ${bases.length} biomes`);
    check('… each variant listed on its base, and never chosen by the climate itself',
        v5.list.filter(b => b.variantOf).every(b => v5.byName.get(b.variantOf)?.variants.includes(b.index))
        && Object.values(v5.byCategory).every(c => c.every(b => !b.variantOf)) && !new BiomeSet(biomes, 4).hasVariants);
}
// A river through standing water is that water (Geography STILL_EDGE): on seed
// 338173765 one runs through a swamp's pools at 1100…1240, 180…260 and on into
// the sea, and its bed was a stripe of river sand across the pools' mud. In
// worlds of 4 on, no river bed lies in the middle of still water; a world of 3
// is left as it was.
{
    // The river bed in the pools' middle (it runs in at their north-east and out at their south-west).
    const inPool = (ver) => {
        const geo = new Geography(338173765, new BiomeSet(biomes, ver));
        let n = 0;
        for (let x = 1076; x <= 1200; x += 2) for (let z = 186; z <= 250; z += 2) {
            const c = geo.column(x, z);
            if (c.water !== NO_WATER && geo.biomes.list[c.biome].category === 'river') n++;
        }
        return n;
    };
    const old = inPool(3), now = inPool(4);
    check('a river through a pool is the pool\'s, its bed the pool\'s (worldGen 4; 3 left as it was)', old > 20 && now === 0,
        `river bed amid still water: ${now} (worldGen 3: ${old})`);
}

// ── Determinism ──────────────────────────────────────────────────────────────
{
    const a = new TerrainGenerator(1234, reg, biomes, terrain), b = new TerrainGenerator(1234, reg, biomes, terrain);
    // b generates other chunks first, so caches and scratch are in another state.
    b.generate(40, -40); b.generate(-7, 3);
    let same = true;
    for (const [cx, cz] of [[0, 0], [5, -3], [-12, 9]]) {
        const va = a.generate(cx, cz), vb = b.generate(cx, cz);
        for (let i = 0; i < va.length; i++) if (va[i] !== vb[i]) { same = false; break; }
    }
    check('same seed and chunk give the same voxels, whatever was generated before', same);
    const c = new TerrainGenerator(1235, reg, biomes, terrain).generate(5, -3);
    const d = a.generate(5, -3);
    let diff = 0;
    for (let i = 0; i < c.length; i++) if (c[i] !== d[i]) diff++;
    check('another seed gives other terrain', diff > 1000, `${diff} voxels differ`);
}

// ── One column is exactly the chunk's ────────────────────────────────────────
{
    const geo = new Geography(99, new BiomeSet(biomes));
    let bad = 0, n = 0;
    for (const [cx, cz] of [[0, 0], [3, -8], [-20, 14], [61, 7]]) {
        const R = geo.region(cx * N, cz * N, N);
        const top = Int16Array.from(R.top), water = Int16Array.from(R.water), biome = Uint8Array.from(R.biome);
        const slope = Float32Array.from(R.slope), temp = Float32Array.from(R.temp), wf = Int16Array.from(R.wetFloor);
        for (const [lx, lz] of [[0, 0], [15, 0], [0, 15], [15, 15], [7, 9], [15, 4], [2, 15]]) {
            const c = geo.column(cx * N + lx, cz * N + lz), i = lx * N + lz;
            n++;
            if (c.top !== top[i] || c.water !== water[i] || c.biome !== biome[i] || c.slope !== slope[i] ||
                c.temp !== temp[i] || c.wetFloor !== wf[i]) bad++;
        }
    }
    check('Geography.column() matches region() bit for bit (edges and corners included)', bad === 0, `${bad} of ${n} differ`);
}

// ── Water is contained ───────────────────────────────────────────────────────
// A block of 4×4 chunks with a ring of neighbours, in several kinds of country:
// every water block's side and bottom neighbours must be water, ice or solid.
function waterLeaks(seed, X, Z) {
    const gen = new TerrainGenerator(seed, reg, biomes, terrain);
    const water = reg.getByName('WATER').id, ice = reg.getByName('ICE').id;
    const pcx = Math.floor(X / N), pcz = Math.floor(Z / N);
    const chunks = new Map();
    for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) chunks.set(`${pcx + dx},${pcz + dz}`, gen.generate(pcx + dx, pcz + dz));
    const at = (x, y, z) => {
        const v = chunks.get(`${Math.floor(x / N)},${Math.floor(z / N)}`);
        const lx = ((x % N) + N) % N, lz = ((z % N) + N) % N;
        return v[lx + (y - WORLD_MIN_Y) * N + lz * SZ];
    };
    let leaks = 0, waterBlocks = 0, where = '';
    for (let x = (pcx - 2) * N; x < (pcx + 3) * N; x++) for (let z = (pcz - 2) * N; z < (pcz + 3) * N; z++) {
        for (let y = WORLD_MIN_Y + 1; y < WORLD_MIN_Y + CHUNK_SIZE_Y - 1; y++) {
            if (at(x, y, z) !== water) continue;
            waterBlocks++;
            for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]]) {
                const id = at(x + dx, y + dy, z + dz);
                if (id === water || id === ice) continue;
                if (id === 0 || reg.isNoCollision(id) && !reg.isLiquid(id) && id !== 0 && !reg.get(id).leaves) {
                    if (id === 0) { leaks++; if (!where) where = `${x},${y},${z}`; }
                }
            }
        }
    }
    return { leaks, waterBlocks, where };
}
{
    const spots = [];
    const geo = new Geography(4242, new BiomeSet(biomes));
    // Find a lake, a river, a coast, a swamp and a fjord to test against.
    const find = (pred) => {
        for (let r = 0; r < 8000; r += 64) for (let k = 0, n = Math.max(1, Math.round(r / 10)); k < n; k++) {
            const a = k / n * Math.PI * 2, x = Math.round(Math.cos(a) * r), z = Math.round(Math.sin(a) * r);
            const c = geo.column(x, z);
            if (pred(c)) return [x, z];
        }
        return null;
    };
    const name = (c) => geo.biomes.list[c.biome].name;
    spots.push(['lake', find(c => c.flags & 1 && c.water > 70)]);
    spots.push(['river', find(c => name(c) === 'RIVER')]);
    spots.push(['coast', find(c => name(c) === 'BEACH')]);
    spots.push(['swamp', find(c => name(c) === 'SWAMP')]);
    spots.push(['cold coast', find(c => c.water !== NO_WATER && c.temp < 0.25 && c.top < 55)]);
    for (const [label, p] of spots) {
        if (!p) { check(`water contained: ${label}`, false, 'no such place found'); continue; }
        const r = waterLeaks(4242, p[0], p[1]);
        check(`water contained: ${label} at ${p[0]},${p[1]}`, r.leaks === 0 && r.waterBlocks > 0,
              `${r.waterBlocks} water blocks, ${r.leaks} beside or above air${r.where ? ' e.g. ' + r.where : ''}`);
    }
}

// ── Rivers (worldGen 3) ──────────────────────────────────────────────────────
// Rivers follow the land down in steps (Geography RIVER_MARGIN), with a
// waterfall at each; through high ground in caves; at sea level, cutting
// their valley, only rarely. All three are there, and the water of each holds
// under the water simulator: nothing beside air, and nothing it would change.
{
    const geo = new Geography(4242, new BiomeSet(biomes));
    let wet = 0, high = 0, falls = 0, caves = 0, n = 0;
    for (let x = -6000; x <= 6000; x += 60) for (let z = -6000; z <= 6000; z += 60) {
        const c = geo.column(x, z); n++;
        if ((c.flags & 2) && c.water !== NO_WATER) { wet++; if (c.water > 64) high++; }
        if (c.fall !== NO_WATER) falls++;
        if (c.tunWater !== NO_WATER) caves++;
    }
    check('rivers come down from the hills: a good share of river water stands above the sea, and steps down in falls', wet > 100 && high > wet * 0.25 && falls > 3,
          `${wet} river samples, ${high} above sea level, ${falls} falls`);
    check('… and go through high ground in caves', caves > 20, `${caves} samples of a river in a cave`);
    // Where a river's line runs on out from the coast, the sea floor stays the
    // sea floor: the ground beside a river is held up to its water only on
    // land. (It was everywhere, and stood two lines of land up out of the sea.)
    {
        const { Geography: GeographyV2, NO_WATER: NW2 } = await import('../src/scripts/workers/legacy/v2/Geography.js');
        const { BiomeSet: BiomeSetV2 } = await import('../src/scripts/workers/legacy/v2/Biomes.js');
        const old = new GeographyV2(4242, new BiomeSetV2(biomesOf(biomes, 2)));
        let sea = 0, risen = 0, where = '';
        for (let x = -4000; x <= 4000; x += 37) for (let z = -4000; z <= 4000; z += 37) {
            const a = old.column(x, z);
            // The sea, not a swamp's pool by it: since worldGen 5 the land is not
            // the same shape everywhere (its mountains are taller and broader).
            if (a.water === NW2 || a.top >= 58 || old.biomes.list[a.biome].category !== 'ocean') continue;
            // (A fjord is cut only in cold country, and from worldGen 7 the
            // climate is on a wider scale: a fjord of worldGen 2 can be warm
            // coast now, and an island it cut through whole. Not a river's doing.)
            const now = geo.column(x, z);
            if (now.flags & 8) continue;
            old._raw(x, z, old._pt, 0);
            if (old._pt.FL[0] > 0.3) continue;
            sea++;
            if (now.water === NO_WATER) { risen++; if (!where) where = ` e.g. ${x},${z}`; }
        }
        check('… and raise no land out of the sea', sea > 1000 && risen === 0, `${risen} of ${sea} samples of deep sea dry${where}`);
    }
    // Nor cross an inlet on their own level: over ground under the sea (a
    // fjord cut deep inland, where the river's level stood well above it) a
    // river is at the sea's level, and falls into it. A fjord on seed 2026
    // had rivers at 68 and 70 running over it as ridges of water.
    {
        const fj = new Geography(2026, new BiomeSet(biomes));
        let ridges = 0, where = '';
        const sea = (x, z) => fj.column(x, z).water === 64;
        for (let x = -6100; x <= -5900; x += 2) for (let z = -5000; z <= -4300; z += 2) {
            const c = fj.column(x, z);
            if (c.water === NO_WATER || c.water <= 64) continue;
            if ((sea(x + 2, z) && sea(x - 2, z)) || (sea(x, z + 2) && sea(x, z - 2))) { ridges++; if (!where) where = ` e.g. ${x},${z}`; }
        }
        check('… nor cross an inlet of the sea on their own level', ridges === 0, `${ridges} samples of river water above the sea with the sea on both sides${where}`);
    }

    const find = (pred) => {
        for (let r = 0; r < 9000; r += 48) for (let k = 0, m = Math.max(1, Math.round(r / 12)); k < m; k++) {
            const a = k / m * Math.PI * 2, x = Math.round(Math.cos(a) * r), z = Math.round(Math.sin(a) * r);
            if (pred(geo.column(x, z))) return [x, z];
        }
        return null;
    };
    const gen = new TerrainGenerator(4242, reg, biomes, terrain);
    const water = reg.getByName('WATER').id;
    for (const [label, pred] of [
        ['a river stepping down', (c) => c.fall !== NO_WATER && c.fall >= 70],
        ['a river in a cave', (c) => c.tunWater !== NO_WATER],
    ]) {
        const p = find(pred);
        if (!p) { check(`water holds: ${label}`, false, 'none found'); continue; }
        const pcx = Math.floor(p[0] / N), pcz = Math.floor(p[1] / N), R = 3;
        const chunks = new Map();
        for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) chunks.set(`${pcx + dx},${pcz + dz}`, gen.generate(pcx + dx, pcz + dz));
        const at = (x) => ((x % N) + N) % N;
        const vox = (x, z) => chunks.get(`${Math.floor(x / N)},${Math.floor(z / N)}`);
        const world = {
            getBlock: (x, y, z) => { const v = vox(x, z); return v && y >= WORLD_MIN_Y && y < WORLD_MIN_Y + CHUNK_SIZE_Y ? v[at(x) + (y - WORLD_MIN_Y) * N + at(z) * SZ] : 0; },
            setBlock: (x, y, z, id) => { const v = vox(x, z); if (v) v[at(x) + (y - WORLD_MIN_Y) * N + at(z) * SZ] = id; },
            getChunk: (cx, cz) => (chunks.has(`${cx},${cz}`) ? { generated: true } : null),
        };
        const sim = new WaterSimulator(world, reg);
        const x0 = (pcx - R + 1) * N, x1 = (pcx + R) * N, z0 = (pcz - R + 1) * N, z1 = (pcz + R) * N;
        let open = 0, flowing = 0, changed = 0;
        for (let x = x0; x < x1; x++) for (let z = z0; z < z1; z++) for (let y = WORLD_MIN_Y + 1; y < 300; y++) {
            const id = world.getBlock(x, y, z), f = reg.fluidOf(id);
            if (!f) continue;
            if (f !== 9) flowing++;
            sim.touch(x, y, z);
            if (id === water) for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0]]) if (world.getBlock(x + dx, y + dy, z + dz) === 0) open++;
        }
        sim.onChange = (x, y, z) => { if (x >= x0 + 8 && x < x1 - 8 && z >= z0 + 8 && z < z1 - 8) changed++; };
        for (let s = 0; s < 30 && sim.pending; s++) sim.step();
        check(`water holds: ${label} at ${p} — nothing beside air, nothing the simulator would change`, open === 0 && changed === 0,
              `${open} faces open to air, ${changed} blocks the simulator changed, ${flowing} falling or flowing`);
    }
}

// ── Data ─────────────────────────────────────────────────────────────────────
{
    const names = new Set(blocks.map(b => b.name));
    const missing = new Set();
    const need = (n) => { if (n && !names.has(n)) missing.add(n); };
    for (const b of biomes) {
        const s = b.surface ?? {};
        need(s.top); need(s.stone); need(s.snow); need(s.deep);
        for (const l of s.layers ?? []) need(l.block);
        for (const c of [s.steep, s.underwater]) {
            if (typeof c === 'string') need(c);
            else if (c) { need(c.top); for (const l of c.layers ?? []) need(l.block); }
        }
        for (const p of [...(s.patches ?? []), ...(s.underwaterPatches ?? [])]) need(p.block);
        for (const n of s.bands ?? []) need(n);
        for (const o of b.ores ?? []) need(o.block);
    }
    for (const g of terrain) {
        need(g.stone); need(g.bedrock); need(g.deepStone?.block);
        for (const b of g.rockBlobs ?? []) need(b.block);
        for (const o of g.ores ?? []) need(o.block);
        for (const n of [...(g.oreHosts ?? []), ...(g.blobHosts ?? [])]) need(n);
    }
    check('every block the biomes and geology name exists', missing.size === 0, [...missing].join(', '));
    const ids = blocks.map(b => b.id);
    check('block ids are unique', new Set(ids).size === ids.length);
    const tex = blocks.flatMap(b => b.texture ? [b.texture] : b.textures ? Object.values(b.textures) : []);
    const gone = tex.filter(t => !fs.existsSync(path.join(root, 'data/textures/blocks', t)));
    check('every texture a block names exists', gone.length === 0, gone.join(', '));
}

// ── Balance ──────────────────────────────────────────────────────────────────
{
    const seen = new Set();
    for (const seed of [4242, 777, 31337, 2024]) {
        const geo = new Geography(seed, new BiomeSet(biomes));
        let land = 0, n = 0, rivers = 0, lakes = 0;
        // (As wide as the biomes: worldGen 7's are 3.2 times as wide as 6's,
        // which this looked at ±7000 blocks of.)
        for (let x = -22400; x <= 22400; x += 160) for (let z = -22400; z <= 22400; z += 160) {
            const c = geo.column(x, z);
            n++;
            seen.add(geo.biomes.list[c.biome].name);
            if (c.water === NO_WATER) land++;
            if (c.flags & 2 && c.water !== NO_WATER) rivers++;
            if (c.flags & 1) lakes++;
        }
        const f = land / n;
        check(`seed ${seed}: land is ${(f * 100).toFixed(0)}% of the world`, f > 0.4 && f < 0.75,
              `rivers ${(100 * rivers / n).toFixed(1)}%, lakes ${(100 * lakes / n).toFixed(2)}%`);
    }
    const all = biomes.map(b => b.name);
    const never = all.filter(b => !seen.has(b));
    check('every biome appears on some seed', never.length === 0, never.join(', '));
    check('… and a place a biome was taken out of is never chosen', ![...seen].some(n => n.startsWith('RETIRED_')));
}

// ── Speed ────────────────────────────────────────────────────────────────────
{
    const gen = new TerrainGenerator(4242, reg, biomes, terrain);
    for (let i = 0; i < 6; i++) gen.generate(100 + i, 100);    // warm up
    const t0 = performance.now();
    let n = 0;
    for (let cz = -5; cz <= 5; cz++) for (let cx = -5; cx <= 5; cx++, n++) gen.generate(cx, cz);
    const ms = (performance.now() - t0) / n;
    // About 3 ms on an idle 15 W laptop CPU. The limit only catches a gross
    // regression: a busy machine easily triples the time (npm run
    // bench:pipeline measures it properly).
    check('generation stays under 20 ms per chunk', ms < 20, `${ms.toFixed(2)} ms`);
}

// ── Flat worlds ──────────────────────────────────────────────────────────────
// No land is shaped: every column is level at FLAT_TOP and holds its layers
// and nothing else. (A normal world is untouched by any of it: the hashes and
// seams above are of generators made without `flat`.)
{
    const at = (v, lx, y, lz) => v[lx + (y - WORLD_MIN_Y) * N + lz * SZ];
    const id = (n) => reg.getByName(n).id;
    const tops = (v) => {
        let level = true, above = 0;
        for (let lx = 0; lx < N; lx++) for (let lz = 0; lz < N; lz++) {
            if (at(v, lx, FLAT_TOP, lz) === 0) level = false;
            if (at(v, lx, FLAT_TOP + 1, lz) !== 0) above++;
        }
        return { level, above };
    };

    // The player's own layers: exactly the stack, top first, and air under it.
    const layers = [{ block: 'GRASS', depth: 1 }, { block: 'DIRT', depth: 3 }, { block: 'STONE', depth: 5 }, { block: 'BEDROCK', depth: 1 }];
    const bare = new TerrainGenerator(77, reg, biomes, terrain, { mode: 'layers', layers, biome: 'DESERT', decorations: false, structures: false });
    let exact = true, biomeOk = true;
    for (const [cx, cz] of [[0, 0], [-3, 5], [40, -17]]) {
        const v = bare.generate(cx, cz);
        for (let lx = 0; lx < N; lx++) for (let lz = 0; lz < N; lz++) {
            let y = FLAT_TOP;
            for (const l of layers) for (let k = 0; k < l.depth; k++, y--) if (at(v, lx, y, lz) !== id(l.block)) exact = false;
            for (let yy = WORLD_MIN_Y; yy <= y; yy++) if (at(v, lx, yy, lz) !== 0) exact = false;
            for (let yy = FLAT_TOP + 1; yy < FLAT_TOP + 40; yy++) if (at(v, lx, yy, lz) !== 0) exact = false;
        }
        for (let i = 0; i < N * N; i++) if (bare.biomes.list[bare.lastColumns.biome[i]].name !== 'DESERT') biomeOk = false;
    }
    check('flat world: the layers the player chose, and nothing else', exact);
    check('flat world: one biome throughout', biomeOk);

    // With decorations: still level, and things stand on it; the same chunk twice is the same.
    const wooded = { mode: 'layers', layers: [{ block: 'GRASS', depth: 1 }, { block: 'DIRT', depth: 3 }], biome: 'FOREST', decorations: true, structures: true };
    const a = new TerrainGenerator(77, reg, biomes, terrain, wooded), b = new TerrainGenerator(77, reg, biomes, terrain, wooded);
    let grown = 0, same = true, levelAll = true;
    for (let cx = -3; cx < 3; cx++) for (let cz = -3; cz < 3; cz++) {
        const va = a.generate(cx, cz), vb = b.generate(cx, cz);
        const t = tops(va);
        grown += t.above;
        if (!t.level) levelAll = false;
        for (let i = 0; i < va.length; i++) if (va[i] !== vb[i]) { same = false; break; }
    }
    check('flat world: trees grow on it when asked, and it is deterministic', grown > 50 && same && levelAll, `${grown} columns with something on them`);
    const none = new TerrainGenerator(77, reg, biomes, terrain, { ...wooded, decorations: false, structures: false });
    let stray = 0;
    for (let cx = -3; cx < 3; cx++) for (let cz = -3; cz < 3; cz++) stray += tops(none.generate(cx, cz)).above;
    check('flat world: nothing on it when not', stray === 0, `${stray}`);

    // Biomes by climate: level, dry, several biomes, each column its biome's own ground down to bedrock.
    const bio = new TerrainGenerator(4242, reg, biomes, terrain, { mode: 'biomes', decorations: false });
    const seen = new Set();
    let ok = true, air = 0;
    for (let cx = -24; cx < 24; cx += 3) for (let cz = -24; cz < 24; cz += 3) {
        const v = bio.generate(cx, cz), cols = bio.lastColumns;
        for (let i = 0; i < N * N; i++) {
            const bm = bio.biomes.list[cols.biome[i]];
            seen.add(bm.name);
            if (bm.category !== 'land' || cols.top[i] !== FLAT_TOP || cols.water[i] !== NO_WATER) ok = false;
        }
        const t = tops(v);
        if (!t.level || t.above) ok = false;
        for (let y = WORLD_MIN_Y; y <= FLAT_TOP; y++) if (at(v, 7, y, 9) === 0) air++;     // no caves
    }
    check('flat world by biome: level, dry land of several biomes, solid to bedrock', ok && seen.size >= 3 && air === 0,
          `${seen.size} biomes: ${[...seen].join(', ')}; ${air} holes`);
    const one = new Geography(4242, new BiomeSet(biomes), normaliseFlat({ mode: 'biomes' }));
    const reg16 = one.region(48, -160, 16), keep = Array.from(reg16.biome);
    let agree = true;
    for (let lx = 0; lx < 16; lx += 5) for (let lz = 0; lz < 16; lz += 5) if (one.column(48 + lx, -160 + lz).biome !== keep[lx * 16 + lz]) agree = false;
    check('flat world: one column is the chunk\'s', agree);
    const sp = one.findSpawn(123, -456);
    check('flat world: spawn is where it was asked for', sp.x === 123 && sp.z === -456);

    // What is stored is checked: nonsense becomes a usable world.
    const n = normaliseFlat({ mode: 'layers', layers: [{ block: 'air', depth: 3 }, { block: 'stone', depth: 999 }, { depth: 2 }] });
    check('flat settings are put right', n.layers.length === 1 && n.layers[0].block === 'STONE' && n.layers[0].depth === 64 && n.biome === 'PLAINS' &&
          normaliseFlat(null) === null && normaliseFlat({ mode: 'layers', layers: [] }).layers.length === 3);
}

console.log(failures ? `\n${failures} FAILED` : '\nALL PASS');
process.exit(failures ? 1 : 0);
