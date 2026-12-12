/**
 * Water (engine/WaterSimulator.js), in small worlds made by hand: body water
 * that never runs dry, the streams it feeds — running the way the ground
 * falls, filling a closed channel to its own level, running on as loose water
 * when they are cut off — and loose water, which there is as much of as there
 * is: a bucketful runs downhill, levels out, fills a pit, joins a lake, and a
 * film of it dries. And how it is drawn: one sloping sheet, with no step
 * between one block of it and the next (workers/GreedyMesher.js).
 *
 *     node test/water.test.mjs
 */
import { BlockRegistry, FLUID_FALL, WATER_SURFACE } from '../src/scripts/engine/BlockRegistry.js';
import { WaterSimulator, W_NONE, W_BODY, W_FED, W_LOOSE, THIN, BASIN_MOST, IN_GROUND_FILL } from '../src/scripts/engine/WaterSimulator.js';
import { SmoothTerrain, KIND_EMPTY } from '../src/scripts/engine/SmoothShape.js';
import { GreedyMesher } from '../src/scripts/workers/GreedyMesher.js';
import { SmoothMesher } from '../src/scripts/workers/SmoothMesher.js';
import { CHUNK_SIZE, CHUNK_SIZE_Y, CHUNK_VOLUME } from '../src/scripts/engine/ChunkData.js';

let failed = 0;
function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
    if (!ok) failed++;
}

const AIR = 0, STONE = 1, DIRT = 2, WATER = 5, GRASS = 6, FALL = 79, FLOWER = 90, GLASS = 91;
const loose = (n) => 1199 + n;
const flow = (l) => 71 + l;
function registry() {
    const reg = new BlockRegistry();
    reg.register({ id: AIR, name: 'AIR', transparent: true, noCollision: true });
    reg.register({ id: STONE, name: 'STONE', terrainType: 'solid' });
    reg.register({ id: DIRT, name: 'DIRT', terrainType: 'solid', blend: 40 });
    reg.register({ id: WATER, name: 'WATER', transparent: true, liquid: true, noCollision: true });
    for (let l = 1; l <= 7; l++) reg.register({ id: flow(l), name: `WATER_${l}`, transparent: true, liquid: true, noCollision: true, fluid: l });
    reg.register({ id: FALL, name: 'WATER_FALL', transparent: true, liquid: true, noCollision: true, fluid: 'fall' });
    for (let l = 1; l <= 8; l++) reg.register({ id: loose(l), name: `LOOSE_WATER_${l}`, transparent: true, liquid: true, noCollision: true, ...(l < 8 ? { fluid: l } : {}), loose: l });
    reg.register({ id: FLOWER, name: 'POPPY', model: 'cross' });
    reg.register({ id: GLASS, name: 'GLASS', transparent: true, render: 'cutout' });
    reg.register({ id: GRASS, name: 'GRASS', terrainType: 'mesh', blend: 62 });      // natural ground: water can be in it where it is low
    return reg;
}
const reg = registry();

/** A world of plain blocks: `ground` at y ≤ 0 (stone unless said), air above, and whatever is put in it; `wet`: the water in its low ground. */
function world(ground = STONE) {
    const m = new Map(), wet = new Map();
    return {
        getChunk: () => ({ generated: true }),
        getBlock: (x, y, z) => m.get(`${x},${y},${z}`) ?? (y <= 0 ? ground : AIR),
        setBlock: (x, y, z, id) => { m.set(`${x},${y},${z}`, id); return true; },
        getWet: (x, y, z) => wet.get(`${x},${y},${z}`) ?? 0,
        setWet: (x, y, z, id) => { if (id) wet.set(`${x},${y},${z}`, id); else wet.delete(`${x},${y},${z}`); return true; },
        m, wet,
    };
}
function settle(sim, max = 600) {
    let n = 0;
    while (sim.pending > 0 && n < max) { sim.step(); n++; }
    return n;
}
const kindAt = (sim, w, x, y, z) => sim.kind[w.getBlock(x, y, z)];
const amtAt = (sim, w, x, y, z) => sim.amt[w.getBlock(x, y, z)];
/** All the loose water in the world, in eighths, and how many blocks of it. */
function looseTotal(sim, w) {
    let n = 0, cells = 0;
    for (const id of w.m.values()) if (sim.kind[id] === W_LOOSE) { n += sim.amt[id]; cells++; }
    return { n, cells };
}
function pour(sim, w, x, y, z) {
    const plan = sim.pour(x, y, z);
    for (let i = 0; plan && i < plan.length; i += 4) { w.setBlock(plan[i], plan[i + 1], plan[i + 2], plan[i + 3]); sim.touch(plan[i], plan[i + 1], plan[i + 2]); }
    return plan;
}

// ── What is what ─────────────────────────────────────────────────────────────
{
    const sim = new WaterSimulator(world(), reg);
    check('the registry\'s water is found: body, fed, falling and loose', sim.enabled && sim.looseOk && sim.sourceId === WATER && sim.fallId === FALL
        && sim.flowId[7] === flow(7) && sim.looseOf(8) === loose(8) && sim.looseOf(3) === loose(3)
        && sim.kind[WATER] === W_BODY && sim.kind[flow(3)] === W_FED && sim.kind[loose(8)] === W_LOOSE && sim.amt[loose(8)] === 8);
    check('a full block of loose water is drawn as standing water, a shallower one by its depth', reg.fluidHeight(loose(8)) === WATER_SURFACE && reg.fluidHeight(loose(4)) === 0.5);
}

// ── A bucketful on level ground ──────────────────────────────────────────────
{
    const w = world(DIRT), sim = new WaterSimulator(w, reg);
    pour(sim, w, 0, 1, 0);
    const steps = settle(sim);
    const t = looseTotal(sim, w);
    let deepest = 0;
    for (const id of w.m.values()) if (sim.kind[id] === W_LOOSE) deepest = Math.max(deepest, sim.amt[id]);
    check('a bucket poured on level ground spreads into a puddle, and stops', sim.pending === 0 && t.cells >= 4 && deepest <= THIN, `${t.cells} blocks, deepest ${deepest}/8, ${steps} steps`);
    check('… and there is as much water as was poured: a bucketful', t.n === 8, `${t.n}/8`);
    check('… nothing fed: it is no spring', [...w.m.values()].every(id => sim.kind[id] !== W_FED && sim.kind[id] !== W_BODY));
    check('… every block of the puddle a film that dries', sim.films === t.cells, `${sim.films} films`);
    sim.tick(19); sim.tick(2);                               // soil drinks an eighth in DRY_SOIL seconds
    const after = looseTotal(sim, w).n;
    check('… which soaks into soil, an eighth at a time', after < 8 && after >= 8 - t.cells, `${after}/8 left`);
    sim.raining = true; sim.tick(30);
    check('… but not while it rains', looseTotal(sim, w).n === after);
    sim.raining = false;
    for (let i = 0; i < 6; i++) { sim.tick(21); settle(sim); }
    check('… until it is all gone', looseTotal(sim, w).n === 0 && sim.films === 0, `${looseTotal(sim, w).n} left`);
}

// ── Into a pit, down a slope, off an edge ────────────────────────────────────
{
    // A pit two by two and one deep in a stone floor: four buckets fill it.
    const w = world(), sim = new WaterSimulator(w, reg);
    for (const [x, z] of [[0, 0], [1, 0], [0, 1], [1, 1]]) w.setBlock(x, 0, z, AIR);
    for (let i = 0; i < 4; i++) { pour(sim, w, 0, 1, 0); settle(sim); }
    const pit = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, z]) => amtAt(sim, w, x, 0, z));
    const t = looseTotal(sim, w);
    // (Level to an eighth: water a unit apart does not move, and 7/8 is drawn as high as a full block.)
    check('four buckets poured into a pit of four fill it, level', pit.every(a => a >= 7) && pit.reduce((a, b) => a + b) >= 30 && t.n === 32, `${pit.join(' ')}, ${t.n}/32 eighths`);

    // Steps going down: x = 0 the top (ground at y = 3), a block lower each step, to a pit at x = 5.
    const w2 = world(), sim2 = new WaterSimulator(w2, reg);
    for (let x = -3; x <= 4; x++) for (let z = -8; z <= 8; z++) for (let y = 1; y <= Math.min(3, 4 - x); y++) w2.setBlock(x, y, z, STONE);
    for (let z = -3; z <= 3; z++) for (let x = 5; x <= 6; x++) w2.setBlock(x, 0, z, AIR);
    pour(sim2, w2, 1, 4, 0);                                 // at the top step's edge
    settle(sim2);
    let inPit = 0, onSteps = 0;
    for (const [k, id] of w2.m) {
        if (sim2.kind[id] !== W_LOOSE) continue;
        const [x, y] = k.split(',').map(Number);
        if (x >= 5 && y === 0) inPit += sim2.amt[id]; else onSteps += sim2.amt[id];
    }
    check('loose water runs down a slope to the lowest place it can reach', inPit >= 7 && inPit + onSteps === 8, `${inPit} in the pit, ${onSteps} left on the way`);

    // Off a ledge five high: it falls, several blocks a step.
    const w3 = world(), sim3 = new WaterSimulator(w3, reg);
    for (let x = -4; x <= 0; x++) for (let z = -4; z <= 4; z++) for (let y = 1; y <= 5; y++) w3.setBlock(x, y, z, STONE);
    w3.setBlock(1, 6, 0, loose(8)); sim3.touch(1, 6, 0);
    let s = 0;
    while (sim3.pending && s < 3) { sim3.step(); s++; }
    let low = 0;
    for (const [k, id] of w3.m) if (sim3.kind[id] === W_LOOSE && Number(k.split(',')[1]) <= 2) low += sim3.amt[id];
    check('a bucketful in the air falls fast: down five blocks in three steps', low === 8, `${low}/8 near the ground`);
}

// ── No spring from buckets ───────────────────────────────────────────────────
{
    const w = world(), sim = new WaterSimulator(w, reg);
    // A trench one wide, walled: two bucketfuls with a gap between them.
    for (let x = -4; x <= 4; x++) for (const z of [-1, 1]) w.setBlock(x, 1, z, STONE);
    w.setBlock(-4, 1, 0, STONE); w.setBlock(4, 1, 0, STONE);
    pour(sim, w, -1, 1, 0); pour(sim, w, 1, 1, 0);
    settle(sim);
    const t = looseTotal(sim, w);
    check('two buckets with a gap between them are two buckets of water, and no more', t.n === 16 && sim.pending === 0, `${t.n}/16 eighths in ${t.cells} blocks`);
    // Poured into a pocket two blocks big, they are scooped up again: two buckets, no more.
    const wp = world(), simp = new WaterSimulator(wp, reg);
    for (let x = -2; x <= 3; x++) for (let z = -1; z <= 1; z++) wp.setBlock(x, 1, z, STONE);
    wp.setBlock(0, 1, 0, AIR); wp.setBlock(1, 1, 0, AIR);
    pour(simp, wp, 0, 1, 0); settle(simp); pour(simp, wp, 1, 1, 0); settle(simp);
    let buckets = 0;
    for (let i = 0; i < 4; i++) {
        const plan = simp.scoop(0, 1, 0) ?? simp.scoop(1, 1, 0);
        if (!plan) break;
        for (let j = 0; j < plan.length; j += 4) { wp.setBlock(plan[j], plan[j + 1], plan[j + 2], plan[j + 3]); simp.touch(plan[j], plan[j + 1], plan[j + 2]); }
        buckets++;
        settle(simp);
    }
    check('… and two poured into a pocket of two give back two buckets, no more', buckets === 2 && looseTotal(simp, wp).n === 0, `${buckets} buckets, ${looseTotal(simp, wp).n} eighths left`);

    // A puddle is no bucketful.
    const w2 = world(), sim2 = new WaterSimulator(w2, reg);
    w2.setBlock(0, 1, 0, loose(2)); w2.setBlock(1, 1, 0, loose(1));
    check('a puddle cannot be scooped up', sim2.scoop(0, 1, 0) === null);
    // Poured into a block that has some: it fills, and the rest goes on top.
    w2.setBlock(5, 1, 0, loose(5));
    const plan = sim2.pour(5, 1, 0);
    check('poured where there is some already, a block fills and the rest stands on it', plan && plan.length === 8 && plan[3] === loose(8) && plan[5] === 2 && plan[7] === loose(5));
}

// ── Body water: a lake ───────────────────────────────────────────────────────
{
    // A lake (y = 1) in a raised stone floor (the ground's top at y = 1 everywhere else).
    const w = world(), sim = new WaterSimulator(w, reg);
    for (let x = -12; x <= 24; x++) for (let z = -12; z <= 12; z++) w.setBlock(x, 1, z, Math.max(Math.abs(x), Math.abs(z)) <= 3 ? WATER : STONE);
    sim.touch(0, 1, 0);
    settle(sim);
    check('a lake that is touched stays as it is', kindAt(sim, w, 3, 1, 0) === W_BODY && sim.pending === 0);

    // A channel dug from it, one wide, ten long: water finds its own level all along it.
    for (let x = 4; x <= 13; x++) { w.setBlock(x, 1, 0, AIR); sim.touch(x, 1, 0); }
    settle(sim);
    const lv = []; for (let x = 4; x <= 13; x++) lv.push(amtAt(sim, w, x, 1, 0));
    check('a channel dug from a lake fills to the lake\'s level all the way', lv.every(l => l === 7) && [4, 13].every(x => kindAt(sim, w, x, 1, 0) === W_FED), lv.join(' '));
    // A bucket scooped from the lake: the lake fills in again.
    const plan = sim.scoop(0, 1, 0);
    check('a bucket takes a block of the lake …', plan && plan.length === 4 && plan[3] === 0);
    w.setBlock(0, 1, 0, AIR); sim.touch(0, 1, 0); settle(sim);
    check('… and the lake closes over the gap, fed by the rest of it', kindAt(sim, w, 0, 1, 0) === W_FED && amtAt(sim, w, 0, 1, 0) === 7);
    check('… and a stream gives a bucketful without being the less for it', JSON.stringify(sim.scoop(8, 1, 0)) === '[]');

    // Dammed: the channel is cut off, and its water stays where it is, loose: 70 eighths of it.
    w.setBlock(4, 1, 0, STONE); sim.touch(4, 1, 0);
    settle(sim);
    const cut = []; for (let x = 5; x <= 13; x++) cut.push(kindAt(sim, w, x, 1, 0) === W_LOOSE ? amtAt(sim, w, x, 1, 0) : -1);
    check('dammed, the channel\'s water stays, as much as there was, and is only itself now', cut.every(a => a === 7) && looseTotal(sim, w).n === 63, `${cut.join(' ')}, ${looseTotal(sim, w).n}/63`);
}

// ── A stream over open land ──────────────────────────────────────────────────
{
    // A spring (body water) on level ground with nowhere to go: a sheet three blocks wide, 7, 5, 3, 1.
    const w = world(), sim = new WaterSimulator(w, reg);
    w.setBlock(0, 1, 0, WATER); sim.touch(0, 1, 0);
    settle(sim);
    let ok = true, cells = 0;
    for (let x = -7; x <= 7; x++) for (let z = -7; z <= 7; z++) {
        const d = Math.abs(x) + Math.abs(z), want = d === 0 ? -1 : d <= 4 ? 9 - 2 * d : 0;
        const id = w.getBlock(x, 1, z), got = id === WATER ? -1 : sim.kind[id] === W_FED ? sim.amt[id] : 0;
        if (got !== want) ok = false;
        if (got) cells++;
    }
    check('on open land a stream thins as it spreads: 7, 5, 3, 1', ok, `${cells} blocks of water`);
    check('… open land is no channel: it does not fill to the spring\'s level', amtAt(sim, w, 2, 1, 0) === 5 && amtAt(sim, w, 1, 1, 1) === 5);

    // The way down: a spring in a pocket opening east, and a hole three blocks off to the south-east.
    const w2 = world(), sim2 = new WaterSimulator(w2, reg);
    w2.setBlock(-1, 1, 0, STONE); w2.setBlock(0, 1, 1, STONE); w2.setBlock(0, 1, -1, STONE);
    w2.setBlock(1, 0, 3, AIR); w2.setBlock(1, -1, 3, AIR);
    w2.setBlock(0, 1, 0, WATER); sim2.touch(0, 1, 0);
    settle(sim2);
    const path = [[1, 0], [1, 1], [1, 2], [1, 3]].map(([x, z]) => amtAt(sim2, w2, x, 1, z));
    check('a stream runs the way the ground falls: toward the nearest way down', path.join() === '7,5,3,1' && amtAt(sim2, w2, 2, 1, 0) === 0 && amtAt(sim2, w2, 1, 1, -1) === 0,
        `${path.join(' ')}; beside it ${amtAt(sim2, w2, 2, 1, 0)} ${amtAt(sim2, w2, 1, 1, -1)}`);
    check('… and falls into it', amtAt(sim2, w2, 1, 0, 3) === FLUID_FALL && amtAt(sim2, w2, 1, -1, 3) === FLUID_FALL);
    // Its spring taken: the stream does not vanish, it runs on, loose, and down the hole.
    w2.setBlock(0, 1, 0, STONE); sim2.touch(0, 1, 0);
    settle(sim2);
    const t = looseTotal(sim2, w2);
    let fed = 0;
    for (const id of w2.m.values()) if (sim2.kind[id] === W_FED) fed++;
    let below = 0;
    for (const [k, id] of w2.m) if (sim2.kind[id] === W_LOOSE && Number(k.split(',')[1]) < 1) below += sim2.amt[id];
    // The stream held 7 + 5 + 3 + 1 on the level, and a hole full of falling water (two blocks: full, in a shaft).
    check('with its spring stopped, a stream\'s water is not lost: it runs on as loose water', fed === 0 && t.n === 32 && below === 16, `${t.n}/32 eighths, ${below} of them in the hole`);
}

// ── Under the level: a channel dug two deep from a lake fills to its surface ──
{
    // A lake of body water at y 1 … 4 for x ≤ 0 (its surface on level 4); land
    // of stone to y 4 beyond. A channel dug from it along z = 0, two deep (y 3, 4).
    const lake = () => {
        const w = world();
        for (let x = -12; x <= 12; x++) for (let z = -8; z <= 8; z++) for (let y = 1; y <= 4; y++) w.setBlock(x, y, z, x <= 0 ? WATER : STONE);
        return w;
    };
    const w = lake(), sim = new WaterSimulator(w, reg);
    for (let x = 1; x <= 6; x++) for (const y of [3, 4]) { w.setBlock(x, y, 0, AIR); sim.touch(x, y, 0); }
    settle(sim);
    const levels = (y) => [1, 2, 3, 4, 5, 6].map(x => kindAt(sim, w, x, y, 0) === W_FED ? amtAt(sim, w, x, y, 0) : '-').join('');
    check('a channel dug two deep from a lake fills to the lake\'s level, both levels of it, no fall and no stream',
        levels(4) === '777777' && levels(3) === '777777', `upper ${levels(4)} lower ${levels(3)}`);
    // Dammed at its mouth (both levels): the water in it is kept, as loose water.
    for (const y of [3, 4]) { w.setBlock(1, y, 0, STONE); sim.touch(1, y, 0); }
    settle(sim);
    let fed = 0, kept = 0;
    for (let x = 2; x <= 6; x++) for (const y of [3, 4]) { const k = kindAt(sim, w, x, y, 0); if (k === W_FED) fed++; if (k === W_LOOSE) kept++; }
    check('… and dammed, it is kept as loose water, none of it fed', fed === 0 && kept === 10, `${fed} fed, ${kept} loose`);
    // A pit a level under the lake's floor, reached by a tunnel one high: water finds its level up the pit.
    const w2 = lake(), sim2 = new WaterSimulator(w2, reg);
    for (let x = -12; x <= 12; x++) for (let z = -8; z <= 8; z++) w2.setBlock(x, 0, z, x <= 0 ? WATER : STONE);   // the lake one deeper
    for (let x = 1; x <= 4; x++) { w2.setBlock(x, 0, 0, AIR); sim2.touch(x, 0, 0); }                   // a tunnel at y 0 from it
    for (let y = 1; y <= 4; y++) { w2.setBlock(4, y, 0, AIR); sim2.touch(4, y, 0); }                   // and a shaft up to the surface
    settle(sim2);
    const shaft = [0, 1, 2, 3, 4].map(y => kindAt(sim2, w2, 4, y, 0) === W_FED ? amtAt(sim2, w2, 4, y, 0) : '-').join('');
    check('… and a shaft joined to it by a tunnel under its floor fills up to the lake\'s level', shaft === '77777', shaft);
}

// ── Water in low ground (smooth worlds) ──────────────────────────────────────
// The user, 2026-12-10: "if the terrain does not cover over 60% of the block,
// water source blocks and the spread water blocks can still exist inside it
// like it's an empty block, however the terrain still exists inside it."
// (inGround says which ground is low; the game works it out from the shapes.)
{
    // A lake (x ≤ 0, y 1 … 4); beyond it stone, and on top of the stone at x 1
    // a bank of grass, low at |z| ≤ 1 when `low`; a hole dug beyond it at x 2, two deep.
    const make = (low) => {
        const w = world();
        for (let x = -12; x <= 12; x++) for (let z = -8; z <= 8; z++) for (let y = 1; y <= 4; y++) w.setBlock(x, y, z, x <= 0 ? WATER : x === 1 && y === 4 ? GRASS : STONE);
        const sim = new WaterSimulator(w, reg);
        sim.inGround = (x, y, z) => low && x === 1 && y === 4 && Math.abs(z) <= 1;
        for (const y of [3, 4]) { w.setBlock(2, y, 0, AIR); sim.touch(2, y, 0); }
        const steps = settle(sim);
        return { w, sim, steps, hole: [3, 4].map(y => kindAt(sim, w, 2, y, 0) === W_FED ? amtAt(sim, w, 2, y, 0) : '-').join('') };
    };
    const a = make(true), b = make(false);
    check('a hole dug beyond a low bank fills to the lake\'s level', a.hole === '77', a.hole);
    check('… the bank holds the lake\'s water in its ground, and is still ground', a.w.getWet(1, 4, 0) === flow(7) && a.w.getBlock(1, 4, 0) === GRASS && a.w.getWet(1, 4, 2) === 0,
        `water in it ${a.w.getWet(1, 4, 0)}, block ${a.w.getBlock(1, 4, 0)}`);
    check('… and the water settles', a.sim.pending === 0 && a.steps < 100, `${a.steps} steps, ${a.sim.pending} waiting`);
    check('beyond a bank that is not low, the hole stays dry, and no water is in the ground', b.hole === '--' && b.w.wet.size === 0, b.hole);
}
{
    // A pond whose surface is level with a ledge (y 5); a low rim at x 1; a cliff beyond (ground at y ≤ 0 from x 2).
    const make = (low) => {
        const w = world();
        for (let x = -12; x <= 1; x++) for (let z = -8; z <= 8; z++) for (let y = 1; y <= 5; y++) w.setBlock(x, y, z, x <= 0 ? WATER : y === 5 ? GRASS : STONE);
        const sim = new WaterSimulator(w, reg);
        let isLow = low;
        sim.inGround = (x, y, z) => isLow && x === 1 && y === 5 && Math.abs(z) <= 1;
        sim.touch(1, 5, 0);
        settle(sim);
        return { w, sim, lower: () => { isLow = false; sim.touchNear(1, 5, 0); return settle(sim); } };
    };
    const a = make(true);
    const falls = [4, 3, 2, 1].every(y => amtAt(a.sim, a.w, 2, y, 0) === FLUID_FALL);
    check('a pond spills over a low rim and falls down the cliff beyond', a.w.getWet(1, 5, 0) === flow(7) && kindAt(a.sim, a.w, 2, 5, 0) === W_FED && falls,
        `rim ${a.w.getWet(1, 5, 0)}, over the edge ${amtAt(a.sim, a.w, 2, 5, 0)}, falls ${falls}`);
    check('… only where the rim is low', a.w.getWet(1, 5, 3) === 0 && kindAt(a.sim, a.w, 2, 5, 3) === W_NONE);
    const b = make(false);
    check('a rim that is not low holds the pond back', kindAt(b.sim, b.w, 2, 5, 0) === W_NONE && kindAt(b.sim, b.w, 2, 1, 0) === W_NONE);
    // The rim built up (its ground no longer low): the water in it goes, and the waterfall with it.
    a.lower();
    check('built up, the rim holds the pond back again: the water in it is gone, the fall stops',
        a.w.getWet(1, 5, 0) === 0 && kindAt(a.sim, a.w, 2, 5, 0) !== W_FED && [4, 3, 2].every(y => kindAt(a.sim, a.w, 2, y, 0) !== W_FED),
        `rim ${a.w.getWet(1, 5, 0)}, ${[5, 4, 3, 2, 1].map(y => a.w.getBlock(2, y, 0)).join(' ')}`);
}
{
    // A rim two wide, both blocks of it low, but the ground between them standing over the
    // water's surface (sideOpen) — but for a gap at z 3; a cliff beyond.
    const w = world();
    for (let x = -12; x <= 2; x++) for (let z = -8; z <= 8; z++) for (let y = 1; y <= 5; y++) w.setBlock(x, y, z, x <= 0 ? WATER : y === 5 ? GRASS : STONE);
    const sim = new WaterSimulator(w, reg);
    sim.inGround = (x, y, z) => (x === 1 || x === 2) && y === 5 && Math.abs(z) <= 3;
    sim.sideOpen = (x, y, z, d) => z === 3 || !((x === 1 && d === 0) || (x === 2 && d === 1));
    for (let z = -3; z <= 3; z++) sim.touch(1, 5, z);
    settle(sim);
    const outer = [-3, -2, -1, 0, 1, 2, 3].map(z => (w.getWet(2, 5, z) ? 'w' : '.')).join('');
    check('a rim whose crest stands over the water holds it back, though both its sides are low: it pours only through the gap',
        outer === '......w' && kindAt(sim, w, 3, 5, 3) === W_FED && kindAt(sim, w, 3, 5, 0) === W_NONE && w.getWet(1, 5, 0) === flow(7),
        `outer row ${outer}, inner ${w.getWet(1, 5, 0)}`);
}
{
    // A run of low ground 30 long from a lake's shore (x 1 … 30, y 4), walled in: how far the
    // lake's level reaches along it must not hang on which block is asked first. (A search
    // from near the water once marked ground far beyond its reach as reached, and the order
    // the blocks were looked at in, which changes from step to step, set them flickering.)
    const w = world();
    for (let x = -8; x <= 34; x++) for (let z = -3; z <= 3; z++) for (let y = 1; y <= 4; y++) w.setBlock(x, y, z, x <= 0 ? WATER : y === 4 && z === 0 ? GRASS : STONE);
    const sim = new WaterSimulator(w, reg);
    sim.inGround = (x, y, z) => y === 4 && z === 0 && x >= 1 && x <= 30;
    const ask = (order) => { sim._wetMemo.clear(); const r = []; for (const x of order) r[x] = sim._wetHead(x, 4, 0) ? 1 : 0; return r.slice(1).join(''); };
    const xs = Array.from({ length: 30 }, (_, i) => i + 1);
    const alone = xs.map(x => { sim._wetMemo.clear(); return sim._wetHead(x, 4, 0) ? 1 : 0; }).join('');
    const orders = [xs, [...xs].reverse(), [5, ...xs], [9, 3, 20, ...xs], [13, 1, ...xs]].map(ask);
    check('how far a lake\'s level reaches through low ground is the same whichever block is asked first',
        orders.every(o => o === alone) && alone === '1'.repeat(13) + '0'.repeat(17), `alone ${alone}; ${orders.join(' ')}`);
}
{
    // Loose water keeps to what it is: on low ground it is on the ground, never in it.
    const w = world(GRASS);
    const sim = new WaterSimulator(w, reg);
    sim.inGround = (x, y, z) => y === 0;                 // all the ground is low
    pour(sim, w, 0, 1, 0);
    settle(sim);
    const t = looseTotal(sim, w);
    check('a bucket on low ground stands on it: all of it there, none in the ground', t.n === 8 && w.wet.size === 0, `${t.n} eighths in ${t.cells} blocks, ${w.wet.size} in the ground`);
}
// A stream from a pond down a gentle smooth slope (a step every four blocks): it
// drops into the low ends of the ramps and runs on, and is drawn lying on them.
{
    const EARTH = 3;
    const r2 = registry();
    r2.register({ id: EARTH, name: 'EARTH', terrainType: 'mesh', blend: 40 });
    const top = (x) => (x < 4 ? 30 : Math.max(14, 29 - Math.floor((x - 4) / 4)));
    const run = (inG) => {
        const m = new Map(), wet = new Map(), K = (x, y, z) => x + ',' + y + ',' + z;
        const w = {
            getChunk: () => ({ generated: true }),
            getBlock: (x, y, z) => m.get(K(x, y, z)) ?? (y <= top(x) ? EARTH : AIR),
            setBlock: (x, y, z, id) => { m.set(K(x, y, z), id); return true; },
            getWet: (x, y, z) => wet.get(K(x, y, z)) ?? 0,
            setWet: (x, y, z, id) => { if (id) wet.set(K(x, y, z), id); else wet.delete(K(x, y, z)); return true; },
        };
        const terrain = new SmoothTerrain({ editVersion: 0, getChunk: () => ({ generated: true }) }, r2, 4);
        terrain._block = (x, y, z) => w.getBlock(x, y, z);
        for (let x = -2; x <= 2; x++) for (let z = 4; z <= 10; z++) { w.setBlock(x, 30, z, WATER); w.setBlock(x, 29, z, WATER); }
        const sim = new WaterSimulator(w, r2);
        if (inG) {
            sim.inGround = (x, y, z) => terrain.kind[w.getBlock(x, y + 1, z)] === KIND_EMPTY && terrain.fillAt(x, y, z) < IN_GROUND_FILL;
            sim.sideOpen = (x, y, z, d) => terrain.sideLow(x, y, z, d) < WATER_SURFACE;
        }
        for (let z = 6; z <= 8; z++) { w.setBlock(3, 30, z, AIR); sim.touch(3, 30, z); }
        const steps = settle(sim, 2000);
        let reach = 0;
        for (let x = 4; x < 16; x++) for (let y = 26; y <= 31; y++) if (sim.kind[wet.get(K(x, y, 7)) ?? w.getBlock(x, y, 7)] === W_FED) reach = x;
        return { w, wet, sim, steps, reach };
    };
    const a = run(true), b = run(false);
    check('a stream down a gentle smooth slope drops into the low ends of the ramps, and runs further for it',
        a.wet.size > 0 && a.reach > b.reach && a.sim.pending === 0, `water in ${a.wet.size} blocks of ground, reaches x ${a.reach} (without: ${b.reach}), ${a.steps} steps`);
    // Drawn: the water in the ground with the rest, lying on the slope.
    const SY = CHUNK_SIZE, SZ = CHUNK_SIZE * CHUNK_SIZE_Y, w = a.w;
    const mk = (cx, cz) => {
        const v = new Uint16Array(CHUNK_VOLUME);
        for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) for (let y = 0; y < 40; y++) v[x + y * SY + z * SZ] = w.getBlock(cx * 16 + x, y, cz * 16 + z);
        return v;
    };
    const wetOf = {};
    for (const [k, id] of a.wet) {
        const [x, y, z] = k.split(',').map(Number), key = `${x >> 4},${z >> 4}`;
        (wetOf[key] ??= new Map()).set((x & 15) + y * SY + (z & 15) * SZ, id);
    }
    const lay = Object.fromEntries([EARTH, WATER, FALL, ...[...Array(7)].map((_, i) => 72 + i)].map(id => [id, { top: 5, side: 5, bottom: 5 }]));
    const greedy = new GreedyMesher(r2, lay), sm = new SmoothMesher(r2, greedy);
    const vox = mk(0, 0);
    const nb = { '1,0': mk(1, 0), '-1,0': mk(-1, 0), '0,1': mk(0, 1), '0,-1': mk(0, -1) };
    const dg = { '1,1': mk(1, 1), '1,-1': mk(1, -1), '-1,1': mk(-1, 1), '-1,-1': mk(-1, -1) };
    const yRange = { min: 1, max: 40 };
    const geo = greedy.meshGroup(vox, nb, [0, 1, 2, 3, 4, 5], yRange, sm.prepare(vox, nb, dg, yRange), false, { fluids: true, diagonals: dg, wet: wetOf });
    const ground = new Map();
    for (let i = 0; i < geo.positions.length; i += 3) {
        const x = geo.positions[i], y = geo.positions[i + 1], z = geo.positions[i + 2];
        if (x % 1 || z % 1) continue;
        const k = `${x},${z}`;
        if (!(ground.get(k) >= y)) ground.set(k, y);
    }
    const P = geo.transparentPositions, N = geo.transparentNormals, I = geo.transparentIndices;
    let surf = 0, worst = 0, under = 0, tall = 0, down = 0;
    for (let i = 0; i < P.length; i += 3) {
        const x = P[i], y = P[i + 1], z = P[i + 2];
        if (x < 4 || x > a.reach || z < 7 || z > 8 || N[(i / 3) * 4 + 1] <= 40) continue;
        const g = ground.get(`${x},${z}`);
        if (g === undefined) continue;
        surf++; worst = Math.max(worst, y - g);
        if (y < g - 0.13) under++;
    }
    // Upright faces across the stream (a fin of water), and faces down out of the ground (a bottom under water in the ground).
    for (let t = 0; t < I.length; t += 3) {
        const v = I[t], nx = N[v * 4], ny = N[v * 4 + 1];
        const xs = [P[v * 3], P[I[t + 1] * 3], P[I[t + 2] * 3]], ys = [P[v * 3 + 1], P[I[t + 1] * 3 + 1], P[I[t + 2] * 3 + 1]], zs = [P[v * 3 + 2], P[I[t + 1] * 3 + 2], P[I[t + 2] * 3 + 2]];
        if (Math.min(...zs) < 6 || Math.max(...zs) > 9 || Math.min(...xs) < 5 || Math.max(...xs) > a.reach) continue;
        if (Math.abs(nx) > 100 && Math.max(...ys) - Math.min(...ys) > 0.35) tall++;
        if (ny < -100 && wetOf['0,0']?.has(Math.floor(xs[0]) + Math.round(ys[0]) * SY + Math.floor(zs[0]) * SZ)) down++;
    }
    check('… drawn lying on the ramps: its surface no more than 0.9 over the ground, no fin across it, no bottom in the ground',
        surf > 20 && worst <= 0.9 && under === 0 && tall === 0 && down === 0,
        `${surf} surface vertices, worst ${worst.toFixed(2)} over, ${under} under, ${tall} fins, ${down} bottoms`);
}

// ── Over an edge, and the foot of a fall ─────────────────────────────────────
{
    // A ledge: ground at y = 5 for x ≤ 2, and far below (y = 0) beyond; a spring at its edge.
    const w = world();
    for (let x = -12; x <= 2; x++) for (let z = -12; z <= 12; z++) for (let y = 1; y <= 5; y++) w.setBlock(x, y, z, STONE);
    const sim = new WaterSimulator(w, reg);
    w.setBlock(2, 6, 0, WATER); sim.touch(2, 6, 0);
    settle(sim);
    check('a spring at an edge runs off it and falls', amtAt(sim, w, 3, 6, 0) === 7 && [5, 4, 3, 2, 1].every(y => amtAt(sim, w, 3, y, 0) === FLUID_FALL),
        [6, 5, 4, 3, 2, 1].map(y => amtAt(sim, w, 3, y, 0)).join(' '));
    check('… does not run on sideways in the air', amtAt(sim, w, 4, 6, 0) === 0 && amtAt(sim, w, 4, 3, 0) === 0);
    check('… and spreads again where it lands', amtAt(sim, w, 4, 1, 0) === 6 && amtAt(sim, w, 5, 1, 0) === 4, `${amtAt(sim, w, 4, 1, 0)} ${amtAt(sim, w, 5, 1, 0)}`);
    // Cut off, a falling sheet in the open is a little water (two eighths), not a column of it.
    let held = 0;
    for (const id of w.m.values()) if (sim.kind[id] === W_FED) held += sim.amt[id] === FLUID_FALL ? 2 : sim.amt[id];
    w.setBlock(2, 6, 0, STONE); sim.touch(2, 6, 0);
    settle(sim);
    const t = looseTotal(sim, w);
    let fed = 0;
    for (const id of w.m.values()) if (sim.kind[id] === W_FED) fed++;
    check('… and cut off, what was falling is a little loose water, not a block of it each', fed === 0 && t.n > 0 && t.n <= held, `${t.n} eighths, of ${held} the falls and streams held`);
}

// ── The river of the generator: still ────────────────────────────────────────
{
    // Upper river at y = 3 (x ≤ 0), lower at y = 1 (x ≥ 2); the step column x = 1: falls, a 7 on top.
    // The lower river runs on, as a river does: the air over it is no closed
    // space — more than BASIN_MOST blocks of it before its far end (a shorter
    // box of it would be one, and fill to the upper level: _sunk).
    const w = world(), sim = new WaterSimulator(w, reg);
    const END = Math.ceil(BASIN_MOST / 5) + 30;
    for (let z = -6; z <= 6; z++) {
        for (let x = -7; x <= END; x++) {
            const bank = Math.abs(z) > 2 || x === -7 || x === END;
            if (bank) { for (let y = 1; y <= 3; y++) w.setBlock(x, y, z, STONE); continue; }
            if (x <= 0) for (let y = 1; y <= 3; y++) w.setBlock(x, y, z, WATER);
            else if (x === 1) { w.setBlock(x, 1, z, WATER); w.setBlock(x, 2, z, FALL); w.setBlock(x, 3, z, flow(7)); }
            else w.setBlock(x, 1, z, WATER);
        }
    }
    let changed = 0;
    sim.onChange = () => changed++;
    for (const k of [...w.m.keys()]) { const [x, y, z] = k.split(',').map(Number); sim.touch(x, y, z); }
    settle(sim);
    check('a river stepping down in a fall, as the generator lays it, stays as it is', changed === 0, `${changed} blocks changed`);
}

// ── What water takes, and what stops it ──────────────────────────────────────
{
    const w = world(), sim = new WaterSimulator(w, reg);
    const washed = [];
    sim.onWash = (x, y, z, id) => washed.push(`${x},${y},${z}:${id}`);
    w.setBlock(2, 1, 0, FLOWER);
    w.setBlock(0, 1, 1, GLASS);
    w.setBlock(0, 1, 0, WATER); sim.touch(0, 1, 0);
    settle(sim);
    check('a stream washes a flower away', amtAt(sim, w, 2, 1, 0) === 5 && washed.join() === `2,1,0:${FLOWER}`, washed.join());
    check('… and goes round what it cannot enter', w.getBlock(0, 1, 1) === GLASS && amtAt(sim, w, 0, 1, 2) === 1, String(amtAt(sim, w, 0, 1, 2)));
    const w2 = world(), sim2 = new WaterSimulator(w2, reg), washed2 = [];
    sim2.onWash = (x, y, z, id) => washed2.push(id);
    w2.setBlock(1, 1, 0, FLOWER);
    pour(sim2, w2, 0, 1, 0); settle(sim2);
    check('so does a bucketful', washed2.join() === String(FLOWER) && looseTotal(sim2, w2).n === 8);
}

// ── Land that is not there ───────────────────────────────────────────────────
{
    const w = world(), sim = new WaterSimulator(w, reg);
    w.getChunk = (cx) => (cx >= 1 ? undefined : { generated: true });      // nothing east of x = 16
    w.setBlock(13, 1, 0, WATER); sim.touch(13, 1, 0);
    settle(sim);
    check('water waits at the edge of the land that is loaded', amtAt(sim, w, 14, 1, 0) === 7 && amtAt(sim, w, 15, 1, 0) === 0 && !w.m.has('16,1,0'),
        `${amtAt(sim, w, 14, 1, 0)} ${amtAt(sim, w, 15, 1, 0)}`);
}

// ── A space too big to fill is open land ─────────────────────────────────────
{
    const w = world(), sim = new WaterSimulator(w, reg);
    // A walled yard far more than BASIN_MOST across, opening onto a lake.
    const R = Math.ceil(Math.sqrt(BASIN_MOST)) + 4;
    for (let x = -4; x <= R + 1; x++) for (let z = -4; z <= R + 1; z++) {
        const inLake = x <= -1 && x >= -3 && z >= 0 && z <= 2;
        const inYard = x >= 0 && x <= R && z >= 0 && z <= R;
        w.setBlock(x, 1, z, inLake ? WATER : inYard ? AIR : STONE);
    }
    sim.touch(0, 1, 1);
    settle(sim);
    check('a space at a lake\'s level bigger than BASIN_MOST is open land: it does not fill', amtAt(sim, w, 0, 1, 1) === 7 && amtAt(sim, w, 2, 1, 1) === 3 && amtAt(sim, w, 8, 1, 8) === 0,
        `${amtAt(sim, w, 0, 1, 1)} ${amtAt(sim, w, 2, 1, 1)} ${amtAt(sim, w, 8, 1, 8)}`);
}

// ── Drawn as one sheet ───────────────────────────────────────────────────────
{
    const w = world(), sim = new WaterSimulator(w, reg);
    w.setBlock(8, 1, 8, WATER); sim.touch(8, 1, 8);
    settle(sim);
    // The same water as a chunk's voxels (the floor at local y = 10).
    const SY = CHUNK_SIZE, SZ = CHUNK_SIZE * CHUNK_SIZE_Y;
    const vox = new Uint16Array(CHUNK_VOLUME);
    const Y0 = 10;
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
        for (let y = 0; y <= Y0; y++) vox[x + y * SY + z * SZ] = STONE;
        vox[x + (Y0 + 1) * SY + z * SZ] = w.getBlock(x, 1, z);
    }
    const lay = Object.fromEntries([WATER, ...[...Array(8)].map((_, i) => 72 + i), ...[...Array(8)].map((_, i) => loose(i + 1))].map(id => [id, { top: 5, side: 5, bottom: 5 }]));
    const mesher = new GreedyMesher(reg, lay);
    check('a chunk with flowing or loose water in it says so', mesher.hasFluids([0, STONE, flow(3)]) && mesher.hasFluids([0, STONE, loose(2)]) && !mesher.hasFluids([0, STONE, WATER, loose(8)]));
    const air = new Uint16Array(CHUNK_VOLUME);
    const geo = mesher.meshGroup(vox, { '1,0': air, '-1,0': air, '0,1': air, '0,-1': air }, [0, 1, 2, 3, 4, 5], { min: 0, max: Y0 + 1 }, null, false,
        { fluids: true, diagonals: { '1,1': air, '1,-1': air, '-1,1': air, '-1,-1': air } });
    const pos = geo.transparentPositions, nrm = geo.transparentNormals, idx = geo.transparentIndices;
    check('flowing water is drawn', pos.length > 0 && idx.length % 6 === 0, `${pos.length / 3} vertices`);

    // Every vertex of the surface: one height at each place, whichever block's quad it belongs to.
    const at = new Map();
    let split = 0, low = 0, high = 0, n = 0;
    for (let i = 0; i < pos.length; i += 3) {
        if (nrm[(i / 3) * 4 + 1] <= 60) continue;            // not a surface facing up
        const y = pos[i + 1] - (Y0 + 1);
        if (y < 0.001) continue;                              // an underside
        const k = `${pos[i]},${pos[i + 2]}`;
        if (at.has(k) && Math.abs(at.get(k) - y) > 1e-5) split++;
        at.set(k, y);
        n++;
        if (y < 0.02) low++;
        if (y > 1.0001) high++;
    }
    check('its surface is one sheet: blocks meet at one height at every corner', split === 0 && n > 40, `${n} surface vertices at ${at.size} places, ${split} that disagree`);
    check('… never above the top of its block, never under its floor', high === 0 && low === 0);
    const h = (x, z) => at.get(`${x},${z}`);
    check('… full at the spring and falling away from it', h(8, 8) === WATER_SURFACE && h(9, 9) === WATER_SURFACE && h(10, 8) < WATER_SURFACE && h(11, 8) < h(10, 8) && h(12, 8) < h(11, 8) && h(13, 8) < 0.2,
        [8, 9, 10, 11, 12, 13].map(x => (h(x, 8) ?? NaN).toFixed(2)).join(' '));
    let bad = 0;
    for (let i = 0; i < idx.length; i++) if (idx[i] >= pos.length / 3) bad++;
    check('indices in range, and every face there from both sides', bad === 0 && (pos.length / 3) % 8 === 0);
}

// ── On smooth ground it lies on the slope ────────────────────────────────────
// (the user, 2026-12-05: "Water needs to adapt to mesh to avoid making water
// surface appear floating at a slope"). A stream down a smooth hillside: drawn
// standing on the bottom of its block, it hung a block over the ground wherever
// the ground under it was cut away.
{
    const EARTH = 3;
    const r2 = registry();
    r2.register({ id: EARTH, name: 'EARTH', terrainType: 'mesh' });
    const SY = CHUNK_SIZE, SZ = CHUNK_SIZE * CHUNK_SIZE_Y;
    const make = () => {
        const v = new Uint16Array(CHUNK_VOLUME);
        // Ground falling a block every two to the east, and a stream on it from z 5 to 10.
        for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
            const top = 20 - (x >> 1);
            for (let y = 0; y <= top; y++) v[x + y * SY + z * SZ] = EARTH;
            if (z >= 5 && z <= 10) v[x + (top + 1) * SY + z * SZ] = flow(5);
        }
        return v;
    };
    const vox = make();
    const lay = Object.fromEntries([EARTH, WATER, ...[...Array(8)].map((_, i) => 72 + i)].map(id => [id, { top: 5, side: 5, bottom: 5 }]));
    const greedy = new GreedyMesher(r2, lay), sm = new SmoothMesher(r2, greedy);
    const nb = { '1,0': make(), '-1,0': make(), '0,1': make(), '0,-1': make() };
    const dg = { '1,1': make(), '1,-1': make(), '-1,1': make(), '-1,-1': make() };
    const yRange = { min: 0, max: 22 };
    const geo = greedy.meshGroup(vox, nb, [0, 1, 2, 3, 4, 5], yRange, sm.prepare(vox, nb, dg, yRange), false, { fluids: true, diagonals: dg });
    // The ground's height at each lattice point: its highest vertex there.
    const ground = new Map();
    for (let i = 0; i < geo.positions.length; i += 3) {
        const x = geo.positions[i], y = geo.positions[i + 1], z = geo.positions[i + 2];
        if (x % 1 || z % 1) continue;
        const k = `${x},${z}`;
        if (!(ground.get(k) >= y)) ground.set(k, y);
    }
    let surf = 0, floating = 0, under = 0, worst = 0;
    const pos = geo.transparentPositions, nrm = geo.transparentNormals;
    for (let i = 0; i < pos.length; i += 3) {
        const x = pos[i], z = pos[i + 2];
        if (nrm[(i / 3) * 4 + 1] <= 60 || x < 3 || x > 13 || z < 6 || z > 10) continue;   // the surface, away from the ends of the stream
        const g = ground.get(`${x},${z}`);
        if (g === undefined) continue;
        surf++;
        const d = pos[i + 1] - g;
        worst = Math.max(worst, d);
        if (d > 0.9) floating++;
        if (d < -1e-4) under++;
    }
    check('a stream down a smooth slope lies on it: its surface no more than its depth over the ground anywhere', surf > 40 && floating === 0 && under === 0,
        `${surf} surface vertices, ${floating} more than 0.9 over the ground (worst ${worst.toFixed(2)}), ${under} under it`);
}
// … and a stream the simulator runs down a smooth hillside is one sheet on it
// (the user, 2026-12-06). The simulator makes the slope a stair of steps — a
// flow on each level, and where the ground steps down a flow over a fall one
// block high — and drawn level by level each fall stood a block high over the
// ramp, a fin of water across the stream at every step.
{
    const EARTH = 3;
    const r2 = registry();
    r2.register({ id: EARTH, name: 'EARTH', terrainType: 'mesh', blend: 40 });
    // High ground (top 30) with a pond in it for x < 4; then down a block every two or three.
    const top = (x) => (x < 4 ? 30 : Math.max(14, 29 - Math.floor((x - 2.5) / 2.5)));
    const m = new Map(), K = (x, y, z) => x + ',' + y + ',' + z;
    const w = {
        getChunk: () => ({ generated: true }),
        getBlock: (x, y, z) => m.get(K(x, y, z)) ?? (y <= top(x) ? EARTH : AIR),
        setBlock: (x, y, z, id) => { m.set(K(x, y, z), id); return true; },
    };
    for (let x = -2; x <= 2; x++) for (let z = 4; z <= 10; z++) { w.setBlock(x, 30, z, WATER); w.setBlock(x, 29, z, WATER); }
    const sim = new WaterSimulator(w, r2);
    for (let z = 6; z <= 8; z++) { w.setBlock(3, 30, z, AIR); sim.touch(3, 30, z); }
    settle(sim, 2000);
    let falls = 0;
    for (let x = 4; x < 16; x++) for (let y = 14; y <= 30; y++) if (w.getBlock(x, y, 7) === FALL) falls++;
    const SY = CHUNK_SIZE, SZ = CHUNK_SIZE * CHUNK_SIZE_Y, Y0 = 0;
    const mk = (cx, cz) => {
        const v = new Uint16Array(CHUNK_VOLUME);
        for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) for (let y = 0; y < 40; y++) v[x + (y + Y0) * SY + z * SZ] = w.getBlock(cx * 16 + x, y, cz * 16 + z);
        return v;
    };
    const vox = mk(0, 0);
    const lay = Object.fromEntries([EARTH, WATER, FALL, ...[...Array(7)].map((_, i) => 72 + i)].map(id => [id, { top: 5, side: 5, bottom: 5 }]));
    const greedy = new GreedyMesher(r2, lay), sm = new SmoothMesher(r2, greedy);
    const nb = { '1,0': mk(1, 0), '-1,0': mk(-1, 0), '0,1': mk(0, 1), '0,-1': mk(0, -1) };
    const dg = { '1,1': mk(1, 1), '1,-1': mk(1, -1), '-1,1': mk(-1, 1), '-1,-1': mk(-1, -1) };
    const yRange = { min: 1, max: 40 };
    const geo = greedy.meshGroup(vox, nb, [0, 1, 2, 3, 4, 5], yRange, sm.prepare(vox, nb, dg, yRange), false, { fluids: true, diagonals: dg });
    const ground = new Map();
    for (let i = 0; i < geo.positions.length; i += 3) {
        const x = geo.positions[i], y = geo.positions[i + 1], z = geo.positions[i + 2];
        if (x % 1 || z % 1) continue;
        const k = `${x},${z}`;
        if (!(ground.get(k) >= y)) ground.set(k, y);
    }
    const P = geo.transparentPositions, N = geo.transparentNormals, I = geo.transparentIndices;
    // Over the slope, down the middle of the stream: how far its surface stands over the ground,
    // whether two blocks draw a corner at different heights, and upright faces across it.
    let surf = 0, worst = 0, under = 0, across = 0, tallest = 0;
    const heights = new Map();
    for (let i = 0; i < P.length; i += 3) {
        const x = P[i], y = P[i + 1], z = P[i + 2];
        if (x < 6 || x > 15 || z < 7 || z > 8 || N[(i / 3) * 4 + 1] <= 40) continue;
        const g = ground.get(`${x},${z}`);
        if (g === undefined) continue;
        surf++; worst = Math.max(worst, y - g);
        if (y < g - 1e-4) under++;
        const k = `${x},${z}`, h = heights.get(k);
        if (h === undefined) heights.set(k, y); else if (Math.abs(h - y) > 1e-4) heights.set(k, NaN);
    }
    const split = [...heights.values()].filter(v => v !== v).length;
    for (let i = 0; i < I.length; i += 3) {
        const a = I[i], b = I[i + 1], c = I[i + 2];
        if (Math.abs(N[a * 4]) < 120) continue;                       // faces across the stream (normal along x)
        const zs = [P[3 * a + 2], P[3 * b + 2], P[3 * c + 2]], xs = [P[3 * a], P[3 * b], P[3 * c]];
        if (Math.min(...zs) < 6 || Math.max(...zs) > 9 || Math.min(...xs) < 6) continue;
        const ys = [P[3 * a + 1], P[3 * b + 1], P[3 * c + 1]];
        across++; tallest = Math.max(tallest, Math.max(...ys) - Math.min(...ys));
    }
    check('a stream run down a smooth hillside is one sheet on it: no fins at its steps, nothing across it, one height at each corner',
        falls >= 3 && surf > 40 && worst < 0.9 && under === 0 && split === 0 && across === 0,
        `${falls} falls; ${surf} surface vertices, at most ${worst.toFixed(2)} over the ground, ${under} under it, ${split} corners at two heights; ${across} faces across it (tallest ${tallest.toFixed(2)})`);
}
void W_NONE;

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
