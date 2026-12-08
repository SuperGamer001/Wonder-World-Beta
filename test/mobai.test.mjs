// Mob navigation and behaviour (engine/MobNav.js, engine/MobAI.js), in worlds
// made of plain functions: paths go round pits, walls and water, up a block and
// down a small drop; a mob that follows them gets there, jumps where it must,
// and never ends up at the bottom of a pit — walking, fleeing, wandering for
// minutes, or chasing the player.
import { BlockRegistry } from '../src/scripts/engine/BlockRegistry.js';
import { MobNav, NONE } from '../src/scripts/engine/MobNav.js';
import { MobAI } from '../src/scripts/engine/MobAI.js';
import fs from 'node:fs';
import { MODELS, HAIRLINE, HAIR_MASS, hairlineAt, skullPhi, onSkull, QUIDDLE_LOOKS, QUIDDLE_FACE, QUIDDLE_COLOURS, QUIDDLE_ONLY, upgradeQuiddleLook } from '../src/scripts/engine/MobModelDefs.js';
import { EDITOR, DRAWN_TILES, QUIDDLE_NAMES, COLOUR_OF, SLIDERS, SLIDER_STEPS, ICONS, ICON_COLS, ICON_CELL, HAIR_STYLES, DEFAULT_LOOK, randomQuiddleLook } from '../src/scripts/engine/QuiddleLooks.js';
import { EYES, BROWS, MOUTHS, faceSetup, faceLayout, shadeFace, drawPart, faceKey, EXPRESSIONS, EXPR, expressionBoxes } from '../src/scripts/engine/QuiddleFace.js';
import { shapeMesh, surfacePoint, partShown, choiceAllowed, randomVariant } from '../src/scripts/engine/MobShapes.js';
import { ANIMATORS, GAITS, FEET, makePose, resetPose, makeAnimState, poseMatrices } from '../src/scripts/engine/MobAnim.js';

let failures = 0;
function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
    if (!ok) failures++;
}

const reg = new BlockRegistry();
reg.register({ id: 0, name: 'AIR', transparent: true, noCollision: true });
reg.register({ id: 3, name: 'STONE' });
reg.register({ id: 5, name: 'WATER', transparent: true, liquid: true, noCollision: true });
const STONE = 3, WATER = 5;
const G = 10;   // mobs stand in cells at y = G: the ground's top block is G − 1

/** A world from height(x, z) → top block's y, and optional extras(x, y, z) → id | undefined. */
function world(height, extra = null) {
    return { getBlock(x, y, z) {
        const e = extra?.(x, y, z);
        if (e !== undefined) return e;
        return y <= height(x, z) ? STONE : 0;
    } };
}
const QUIDDLE = { id: 'quiddle', width: 0.6, height: 1.8, speed: 3, behavior: 'defensive', attackDamage: 4 };
const PIG     = { id: 'pig', width: 0.9, height: 0.9, speed: 3.5, grazes: true };
const COW     = { id: 'cow', width: 0.9, height: 1.4, speed: 3, grazes: true };
const FISH    = { id: 'fish', width: 0.4, height: 0.3, speed: 4, aquatic: true };

let seed = 7;
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };

function spawn(w, def, x, y, z) {
    const ai = new MobAI(w, reg);
    ai.rnd = rnd;
    const mob = ai.init({ pos: { x, y, z }, def });
    return { ai, mob };
}
const FAR = { player: { x: 1000, y: G, z: 1000 }, playerVisible: true };
/** Run the mob for `seconds`; returns the lowest it got and whether it ever stood in water. */
function run(ai, mob, seconds, ctx = FAR, each = null) {
    let minY = Infinity, wet = false;
    const dt = 1 / 60;
    for (let t = 0; t < seconds; t += dt) {
        ai.beginFrame();
        ai.update(mob, dt, ctx);
        if (mob.pos.y < minY) minY = mob.pos.y;
        if (mob.inWater) wet = true;
        if (each?.(t) === false) break;
    }
    return { minY, wet };
}
/** Send the mob to (tx, tz) along a path and let it walk. */
function go(ai, mob, tx, ty, tz, seconds = 30) {
    const c = ai._cell(mob);
    mob.path = ai.nav.findPath(c.x, c.y, c.z, tx, ty, tz, mob.body);
    mob.pathI = 0; mob.state = 'WANDER'; mob.stateTimer = 999;
    const path = mob.path;
    const r = run(ai, mob, seconds, FAR, () => mob.state === 'WANDER');
    return { ...r, path, at: Math.hypot(mob.pos.x - (tx + 0.5), mob.pos.z - (tz + 0.5)) };
}

// ── Paths ────────────────────────────────────────────────────────────────────
{
    // A pit six deep across the direct line.
    const pit = (x, z) => x >= 5 && x <= 7 && z >= -3 && z <= 3;
    const w = world((x, z) => pit(x, z) ? G - 7 : G - 1);
    const nav = new MobNav(w, reg);
    const body = { clear: 2, maxDrop: 3, swims: false };
    const path = nav.findPath(0, G, 0, 12, G, 0, body);
    check('a path goes round a pit', !!path && path.reached && path.every(n => !pit(n.x, n.z) && n.y === G), `${path?.length} cells`);
    check('there is nowhere to stand in a pit deeper than the drop', nav.stand(6, 0, G, body) === NONE && nav.stand(4, 0, G, body) === G);

    const { ai, mob } = spawn(w, QUIDDLE, 0.5, G, 0.5);
    const r = go(ai, mob, 12, G, 0);
    check('a mob walks it and arrives without going down the pit', r.at < 1.95 && r.minY > G - 0.2, `ended ${r.at.toFixed(2)} away, lowest y ${r.minY.toFixed(2)}`);
}
{
    // A ledge one block up, then another: a staircase to climb.
    const w = world((x) => x >= 8 ? G + 1 : x >= 4 ? G : G - 1);
    const { ai, mob } = spawn(w, COW, 0.5, G, 0.5);
    const r = go(ai, mob, 11, G + 2, 0);
    check('a mob jumps up ledges one block high', r.at < 1.95 && Math.abs(mob.pos.y - (G + 2)) < 0.1, `at y ${mob.pos.y.toFixed(2)}, ${r.at.toFixed(2)} away`);

    // Two blocks up is a wall.
    const wall = world((x) => x >= 4 ? G + 1 : G - 1);
    const nav = new MobNav(wall, reg);
    const path = nav.findPath(0, G, 0, 8, G + 2, 0, { clear: 2, maxDrop: 3, swims: false });
    check('a two-block rise is not climbed', !path || !path.reached);
}
{
    // A cliff: the target is at the bottom of a drop of eight. A drop of two is fine.
    const cliff = world((x) => x >= 6 ? G - 9 : G - 1);
    const a = spawn(cliff, QUIDDLE, 0.5, G, 0.5);
    const r = go(a.ai, a.mob, 12, G - 8, 0, 12);
    check('a mob sent over a cliff stops at the edge', r.minY > G - 0.2 && a.mob.pos.x < 6, `x ${a.mob.pos.x.toFixed(2)}, lowest y ${r.minY.toFixed(2)}`);

    const step = world((x) => x >= 6 ? G - 3 : G - 1);
    const b = spawn(step, QUIDDLE, 0.5, G, 0.5);
    const r2 = go(b.ai, b.mob, 12, G - 2, 0, 12);
    check('… but takes a drop of two', r2.at < 1.95 && Math.abs(b.mob.pos.y - (G - 2)) < 0.1);
}
{
    // Even with no path at all — pushed straight at the edge — it will not step off.
    const cliff = world((x) => x >= 6 ? G - 9 : G - 1);
    const { ai, mob } = spawn(cliff, PIG, 3.5, G, 0.5);
    let minY = Infinity;
    for (let t = 0; t < 6; t += 1 / 60) {
        ai.beginFrame();
        mob.wantSpeed = 4; mob.vel.x = 4; mob.vel.z = 0;       // as if something drove it east regardless
        ai._physics(mob, 1 / 60);
        minY = Math.min(minY, mob.pos.y);
    }
    check('the edge guard holds without a path', minY > G - 0.2 && mob.pos.x < 6.2, `x ${mob.pos.x.toFixed(2)}`);
}
{
    // A pond three wide in the way, with dry land round it.
    const pond = (x, z) => x >= 4 && x <= 6 && z >= -4 && z <= 4;
    const w = world((x, z) => pond(x, z) ? G - 4 : G - 1, (x, y, z) => pond(x, z) && y > G - 4 && y <= G - 1 ? WATER : undefined);
    const nav = new MobNav(w, reg);
    const body = { clear: 2, maxDrop: 3, swims: false };
    const path = nav.findPath(0, G, 0, 10, G, 0, body);
    check('a path goes round water when it can', !!path && path.reached && path.every(n => !n.wet), `${path?.length} cells`);
    const { ai, mob } = spawn(w, COW, 0.5, G, 0.5);
    const r = go(ai, mob, 10, G, 0);
    check('… and the mob arrives dry', r.at < 1.95 && !r.wet, `${r.at.toFixed(2)} away, wet ${r.wet}`);

    // Dropped in the middle of it, it swims out.
    const s = spawn(w, COW, 5.5, G - 1.5, 0.5);
    run(s.ai, s.mob, 2);
    const out = go(s.ai, s.mob, 0, G, 0, 20);
    check('a mob in the water gets out', !s.mob.inWater && s.mob.pos.y > G - 0.2 && !pond(Math.floor(s.mob.pos.x), Math.floor(s.mob.pos.z)),
          `at ${s.mob.pos.x.toFixed(1)}, ${s.mob.pos.y.toFixed(1)}, ${s.mob.pos.z.toFixed(1)}`);
    check('… and floats rather than sinking', out.minY > G - 3.2, `lowest y ${out.minY.toFixed(2)}`);
}
{
    // A tunnel one block high through a wall: a pig fits, a person does not.
    const tunnel = (x, y, z) => x >= 4 && x <= 6 ? (y === G && z === 0 ? 0 : y <= G + 4 ? STONE : 0) : undefined;
    const w = world(() => G - 1, tunnel);
    const nav = new MobNav(w, reg);
    const low = nav.findPath(0, G, 0, 10, G, 0, { clear: 1, maxDrop: 3, swims: false }, 2000);
    const tall = nav.findPath(0, G, 0, 10, G, 0, { clear: 2, maxDrop: 3, swims: false }, 2000);
    check('headroom: a low mob takes the tunnel', !!low && low.reached && low.some(n => n.x === 5 && n.z === 0));
    check('headroom: a tall one cannot', !tall || !tall.reached || !tall.some(n => n.x === 5 && n.z === 0));
}
{
    // Two pillars corner to corner: no squeezing between them.
    const w = world(() => G - 1, (x, y, z) => ((x === 3 && z === 0) || (x === 4 && z === 1)) && y >= G && y <= G + 3 ? STONE : undefined);
    const nav = new MobNav(w, reg);
    // The straight diagonal from (1, 3) to (6, −2) runs through the gap between them.
    const path = nav.findPath(1, G, 3, 6, G, -2, { clear: 2, maxDrop: 3, swims: false });
    let cut = false, prev = { x: 1, z: 3 };
    for (const n of path ?? []) { if (prev.x === 3 && prev.z === 1 && n.x === 4 && n.z === 0) cut = true; prev = n; }
    check('no cutting the corner between two walls', !!path && path.reached && !cut, `${path?.length} cells`);
}

// ── Behaviour ────────────────────────────────────────────────────────────────
{
    // A plateau 13 × 13 with a sheer drop all round: wander on it for three minutes.
    const w = world((x, z) => Math.abs(x) <= 6 && Math.abs(z) <= 6 ? G - 1 : G - 12);
    let worst = Infinity, moved = 0;
    for (const def of [COW, PIG, QUIDDLE]) {
        const { ai, mob } = spawn(w, def, 0.5, G, 0.5);
        const from = { ...mob.pos };
        let far = 0;
        const r = run(ai, mob, 180, FAR, () => { far = Math.max(far, Math.hypot(mob.pos.x - from.x, mob.pos.z - from.z)); });
        worst = Math.min(worst, r.minY);
        moved += far;
    }
    check('wandering mobs never fall off a plateau', worst > G - 0.2, `lowest y ${worst.toFixed(2)}`);
    check('… and do wander', moved > 6, `${moved.toFixed(1)} blocks between them`);
}
{
    // Hurt beside a pit, a pig runs — away from the threat, and not into the pit behind it.
    const pit = (x, z) => x >= 3 && x <= 8 && z >= -2 && z <= 2;
    const w = world((x, z) => pit(x, z) ? G - 8 : G - 1);
    const { ai, mob } = spawn(w, PIG, 1.5, G, 0.5);
    run(ai, mob, 0.5);
    const threat = { x: -1.5, y: G, z: 0.5 };
    ai.hurt(mob, threat);
    const r = run(ai, mob, 6, { player: threat, playerVisible: true });
    const away = Math.hypot(mob.pos.x - threat.x, mob.pos.z - threat.z);
    check('a hurt animal flees', mob.panic || away > 8, `${away.toFixed(1)} blocks away`);
    check('… round the pit, not into it', r.minY > G - 0.2 && away > 6, `lowest y ${r.minY.toFixed(2)}`);
}
{
    // A person who is hit comes after the player, round a wall, and lands a blow.
    const w = world(() => G - 1, (x, y, z) => x === 5 && z >= -3 && z <= 3 && y >= G && y <= G + 2 ? STONE : undefined);
    const { ai, mob } = spawn(w, QUIDDLE, 1.5, G, 0.5);
    const player = { x: 9.5, y: G, z: 0.5 };
    let hits = 0;
    const ctx = { player, playerVisible: true, onAttack: () => { hits++; } };
    ai.hurt(mob, player);
    run(ai, mob, 9, ctx);
    check('a defensive mob paths to the player and strikes', hits >= 1 && Math.hypot(mob.pos.x - player.x, mob.pos.z - player.z) < 2.6,
          `${hits} hits, ${Math.hypot(mob.pos.x - player.x, mob.pos.z - player.z).toFixed(1)} away`);
    const before = hits;
    run(ai, mob, 12, ctx);
    check('… and stops in time', mob.state !== 'ATTACK' && hits - before < 12, `state ${mob.state}`);
}
{
    // A pool: the fish swims about in it for two minutes and stays in.
    const pool = (x, z) => Math.abs(x) <= 5 && Math.abs(z) <= 5;
    const w = world((x, z) => pool(x, z) ? G - 6 : G - 1, (x, y, z) => pool(x, z) && y > G - 6 && y <= G - 1 ? WATER : undefined);
    const { ai, mob } = spawn(w, FISH, 0.5, G - 3, 0.5);
    let maxY = -Infinity, dry = 0, far = 0;
    run(ai, mob, 120, FAR, () => {
        maxY = Math.max(maxY, mob.pos.y);
        if (!mob.inWater) dry++;
        far = Math.max(far, Math.hypot(mob.pos.x - 0.5, mob.pos.z - 0.5));
    });
    check('a fish stays in the water, under the surface', dry === 0 && maxY < G - 0.3, `highest y ${maxY.toFixed(2)}, ${dry} frames out`);
    check('… and swims about', far > 2, `${far.toFixed(1)} blocks`);
}

// ── Falling ──────────────────────────────────────────────────────────────────
{
    // Dropped from a height onto flat ground: hurt a point a block past its own deepest drop (3) and half a block.
    const flat = world(() => G - 1);
    const fall = (def, height) => {
        const { ai, mob } = spawn(flat, def, 0.5, G + height, 0.5);
        mob.state = 'IDLE'; mob.stateTimer = 999;
        run(ai, mob, 4, FAR, () => !mob.onGround || mob.pos.y > G + 0.01);
        return mob.fallHurt ?? 0;
    };
    const cow12 = fall(COW, 12), cow3 = fall(COW, 3), cow5 = fall(COW, 5);
    check('a mob that falls further than it would drop is hurt for it, a point a block', cow12 > 7.5 && cow12 < 9.5 && cow5 > 0.8 && cow5 < 2.2 && cow3 === 0,
        `12 blocks: ${cow12.toFixed(2)}, 5: ${cow5.toFixed(2)}, 3: ${cow3}`);
    const CHICKEN = { id: 'chicken', width: 0.4, height: 0.7, speed: 3, fallDamage: false };
    check('… but not a hen, which flutters down', fall(CHICKEN, 12) === 0);
    // Into water: no harm.
    const pool = world(() => G - 1, (x, y, z) => (Math.abs(x) <= 2 && Math.abs(z) <= 2 && y >= G - 4 && y <= G - 1 ? WATER : undefined));
    const { ai, mob } = spawn(pool, COW, 0.5, G + 12, 0.5);
    run(ai, mob, 4);
    check('… nor one that falls into water', !(mob.fallHurt > 0));
}

// ── Pushed ───────────────────────────────────────────────────────────────────
{
    // A push (EntityManager._push sets it) moves a mob for one step, through the same collision.
    const flat = world(() => G - 1);
    const { ai, mob } = spawn(flat, PIG, 0.5, G, 0.5);
    mob.state = 'IDLE'; mob.stateTimer = 999;
    run(ai, mob, 0.5);
    const x0 = mob.pos.x;
    for (let i = 0; i < 30; i++) { mob.pushX = 2; ai.beginFrame(); ai.update(mob, 1 / 60, FAR); }
    const moved = mob.pos.x - x0;
    // … but not off the edge of a cliff it would not take.
    const cliff = world((x) => (x >= 2 ? G - 9 : G - 1));
    const c = spawn(cliff, PIG, 1.2, G, 0.5);
    c.mob.state = 'IDLE'; c.mob.stateTimer = 999;
    run(c.ai, c.mob, 0.5);
    for (let i = 0; i < 120; i++) { c.mob.pushX = 2.5; c.ai.beginFrame(); c.ai.update(c.mob, 1 / 60, FAR); }
    check('a pushed mob is moved, but not off a cliff it would not take', moved > 0.8 && moved < 1.2 && c.mob.pos.y > G - 0.5,
        `moved ${moved.toFixed(2)}; at the cliff, y ${c.mob.pos.y.toFixed(2)}`);
}

// ── At rest ──────────────────────────────────────────────────────────────────
{
    // A world that counts its changes as WorldState does (changeSeq, and the
    // chunk of each in changeLog), and how often it is read.
    const changed = new Map();
    const w = {
        reads: 0, changeSeq: 0, changeLog: new Int32Array(2 * 256),
        getBlock(x, y, z) {
            this.reads++;
            const k = `${x},${y},${z}`;
            return changed.has(k) ? changed.get(k) : y <= G - 1 ? STONE : 0;
        },
        setBlock(x, y, z, id) {
            changed.set(`${x},${y},${z}`, id);
            const k = (this.changeSeq % (this.changeLog.length >> 1)) * 2;
            this.changeLog[k] = x >> 4; this.changeLog[k + 1] = z >> 4;
            this.changeSeq++;
        },
    };
    const { ai, mob } = spawn(w, COW, 0.5, G, 0.5);
    mob.state = 'IDLE'; mob.stateTimer = 999;
    mob.vel.x = 2;                       // coming to a stop
    run(ai, mob, 2);
    const stopped = mob.vel.x === 0 && mob.vel.z === 0;
    w.reads = 0;
    run(ai, mob, 1);
    const still = w.reads;
    // Something changes far off (three chunks away): it stays at rest.
    w.setBlock(50, G - 1, 0, 0);
    run(ai, mob, 0.5);
    const farOff = w.reads - still;
    // The ground under it goes (it slid a little way, stopping: under all of it): it falls.
    for (let x = Math.floor(mob.pos.x - 0.45); x <= Math.floor(mob.pos.x + 0.45); x++)
        for (let y = G - 1; y >= G - 5; y--) w.setBlock(x, y, 0, 0);
    run(ai, mob, 2);
    check('a mob that stops stands still, untested, until the ground under it changes — then it falls',
        stopped && still === 0 && farOff === 0 && mob.pos.y < G - 4,
        `stopped ${stopped}, reads at rest ${still}, after a change far off ${farOff}, y after the ground went ${mob.pos.y.toFixed(2)}`);
}

// ── Models: the definitions the renderer and the texture tool share ──────────
{
    let ok = true, why = '';
    const fail = (msg) => { if (ok) { ok = false; why = msg; } };
    for (const [name, m] of Object.entries(MODELS)) {
        // No two patches share texels, each has a clear texel all round it, and none leaves the atlas.
        const W = m.atlas.width, H = m.atlas.height, used = new Int32Array(W * H);
        let id = 0;
        for (const sh of m.shapes) for (const f of sh.patches) {
            id++;
            for (let j = 0; j < f.h; j++) for (let i = 0; i < f.w; i++) {
                const x = f.x + i, y = f.y + j;
                if (x >= W || y >= H) fail(`${name}: a patch leaves the atlas`);
                else if (used[y * W + x]) fail(`${name}: two patches share a texel`);
                else used[y * W + x] = id;
            }
        }
        for (let y = 0; y < H && ok; y++) for (let x = 0; x < W; x++) {
            const u = used[y * W + x];
            if (!u) continue;
            for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
                const v = used[(y + dy) * W + x + dx];
                if (x + dx < W && y + dy >= 0 && y + dy < H && v && v !== u) fail(`${name}: two patches touch`);
            }
        }
        // Parents come before children, and at rest no bone moves anything.
        m.parts.forEach((p, i) => { if (p.parent >= i) fail(`${name}: ${p.name} comes before its parent`); });
        const pose = makePose(m), mats = new Float32Array(m.parts.length * 12);
        resetPose(pose);
        poseMatrices(m, pose, mats);
        m.parts.forEach((p, i) => {
            const id12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
            if (mats.subarray(i * 12, i * 12 + 12).some((v, k) => Math.abs(v - id12[k]) > 1e-6)) fail(`${name}: ${p.name} moves in the rest pose`);
        });
        if (m.layers(Object.fromEntries(Object.keys(m.variants).map(k => [k, 0]))).length === 0) fail(`${name}: no texture layers`);
    }
    check('model definitions: patches keep clear of one another, bones are ordered, the rest pose is at rest', ok, why);
}

{
    // The geometry: whole numbers, triangles facing out, every vertex on one bone or shared between
    // two — and standing exactly where the painter is told its texel is.
    let ok = true, why = '', verts = 0, shared = 0;
    const fail = (msg) => { if (ok) { ok = false; why = msg; } };
    const pt = [];
    for (const [name, m] of Object.entries(MODELS)) {
        for (const sh of m.shapes) {
            const g = shapeMesh(m, sh), n = g.pos.length / 3;
            verts += n;
            if (![...g.pos, ...g.nrm, ...g.uv].every(Number.isFinite)) { fail(`${name}/${sh.tag}: not a number`); continue; }
            for (let v = 0; v < n; v++) {
                if (Math.abs(Math.hypot(g.nrm[v * 3], g.nrm[v * 3 + 1], g.nrm[v * 3 + 2]) - 1) > 1e-3) fail(`${name}/${sh.tag}: a normal is not of length 1`);
                const a = g.ba[v], b = g.bb[v], w = g.bw[v];
                if (!(a >= 0 && a < m.parts.length) || (w > 0 && !(b >= 0 && b < m.parts.length && b !== a)) || w < 0 || w > 0.5 + 1e-6) fail(`${name}/${sh.tag}: a vertex follows no bone, or more than its share`);
                if (w > 0) shared++;
                // Its texel is in one of its shape's patches, and that texel is this place.
                const u = g.uv[v * 2], t = g.uv[v * 2 + 1];
                const patch = sh.patches.filter(f => u >= f.x - 1e-6 && u <= f.x + f.w + 1e-6 && t >= f.y - 1e-6 && t <= f.y + f.h + 1e-6);
                if (patch.length === 0) { fail(`${name}/${sh.tag}: a vertex has texels outside its patches`); continue; }
                const near = Math.min(...patch.map((f) => {
                    surfacePoint(m, sh, f, (u - f.x) / f.w, (t - f.y) / f.h, pt);
                    return Math.hypot(pt[0] - g.pos[v * 3], pt[1] - g.pos[v * 3 + 1], pt[2] - g.pos[v * 3 + 2]);
                }));
                if (near > 1e-4) fail(`${name}/${sh.tag}: a vertex is ${near.toFixed(4)} px from where its texel is painted`);
            }
            let inward = 0, faces = 0;
            for (let i = 0; i < g.idx.length; i += 3) {
                const [a, b, c] = [g.idx[i], g.idx[i + 1], g.idx[i + 2]];
                if (Math.max(a, b, c) >= n) { fail(`${name}/${sh.tag}: an index past the last vertex`); break; }
                const e1 = [0, 1, 2].map(k => g.pos[b * 3 + k] - g.pos[a * 3 + k]), e2 = [0, 1, 2].map(k => g.pos[c * 3 + k] - g.pos[a * 3 + k]);
                const fn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
                if (Math.hypot(...fn) < 1e-7) continue;
                const vn = [0, 1, 2].map(k => g.nrm[a * 3 + k] + g.nrm[b * 3 + k] + g.nrm[c * 3 + k]);
                faces++;
                if (fn[0] * vn[0] + fn[1] * vn[1] + fn[2] * vn[2] <= 0) inward++;
            }
            if (inward > 0) fail(`${name}/${sh.tag}: ${inward} of ${faces} triangles face inward`);
        }
    }
    check('model geometry: finite, facing out, every vertex on its bones and where its texel is painted', ok, why || `${verts} vertices, ${shared} of them shared between two bones`);
}

{
    // A Quiddle's hair: one mass over the skull for every style but bald (it takes each style's shape: the
    // build), and the pieces of the style's own; bald is none. A beard and a moustache are the shapes they say.
    // With everything a look can wear, the largest look fits the vertex budget (MobModels poses every vertex
    // of every mob in view on the CPU).
    let ok = true, why = '';
    const fail = (msg) => { if (ok) { ok = false; why = msg; } };
    const m = MODELS.quiddle, V = QUIDDLE_LOOKS;
    const verts = new Map(m.shapes.map(sh => [sh, shapeMesh(m, sh).pos.length / 3]));
    for (let hair = 0; hair < V.hair; hair++) for (const hat of [0, 1, 6, 13]) {
        const shown = m.shapes.filter(sh => partShown(m.parts[sh.part], { hair, hat }));
        const masses = shown.filter(sh => sh.tag === 'hairShell');
        if (masses.length !== (hair === 8 ? 0 : 1)) fail(`hair ${hair}, hat ${hat}: ${masses.length} masses of hair over the skull`);
        if (shown.some(sh => sh.tag === 'lock' && sh.stations.length < 3)) fail(`hair ${hair}: a lock of fewer than three stations`);
    }
    const on = (name, v) => m.shapes.some(sh => m.parts[sh.part].name === name && partShown(m.parts[sh.part], v));
    if (!on('beard', { beard: 2 }) || on('beard', { beard: 1 }) || !on('beardLong', { beard: 7 }) || !on('goatee', { beard: 4 }) || on('goatee', { beard: 2 })) fail('a beard is not shown for the beards it belongs to');
    for (let n = 1; n < V.moustache; n++) if (!on(`tache${n}`, { moustache: n }) || on(`tache${n}`, { moustache: (n % (V.moustache - 1)) + 1 })) fail(`moustache ${n} is not its own shape`);
    // Hair lies on the head it was made for: no lock, beard or hat strays from the skull by more than a hand's
    // breadth (what hangs — long hair, braids, locs, a long beard — and the tallest hats apart).
    const skull = m.shapes.find(sh => sh.tag === 'skull');
    const [sx, sy, sz] = skull.stations.reduce((a, st) => [Math.max(a[0], Math.abs(st.at[0]) + st.r[0]), Math.max(a[1], st.at[1]), Math.max(a[2], Math.abs(st.at[2]) + Math.max(st.r[1], st.r[2]))], [0, 0, 0]);
    const HANGS = new Set(['hairBackLong', 'hairBackMullet', 'curtains', 'pigtails', 'braid', 'locs', 'beardLong', 'forkL', 'forkR', 'manchuL', 'manchuR', 'wizardHat', 'chefHat', 'bunnyEars', 'partyHat', 'sunHat', 'vikingHelmet', 'topHat']);
    for (const sh of m.shapes.filter(sh => ['lock', 'beard', 'tache', 'hat', 'hatBrim'].includes(sh.tag) && !HANGS.has(m.parts[sh.part].name))) {
        const g = shapeMesh(m, sh), wide = sh.tag === 'hatBrim' ? 2.2 : 1.3;
        for (let v = 0; v < g.pos.length / 3; v++) {
            if (Math.abs(g.pos[v * 3]) > sx * wide + 1 || g.pos[v * 3 + 1] > sy + 2.5 || Math.abs(g.pos[v * 3 + 2]) > sz * wide + 1.5) { fail(`${sh.tag} on ${m.parts[sh.part].name}: a vertex is off the head`); break; }
        }
    }
    // The budget: the most a look can cost, found by changing one choice at a time for as long as that adds
    // vertices, from many starts.
    const count = (v) => { let n = 0; for (const sh of m.shapes) if (partShown(m.parts[sh.part], v)) n += verts.get(sh); return n; };
    let r = 5;
    const rand = () => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return r / 4294967296; };
    let worst = 0, worstLook = null, sum = 0;
    for (let i = 0; i < 400; i++) sum += count(randomQuiddleLook(rand));
    for (let start = 0; start < 24; start++) {
        let v = randomQuiddleLook(rand, true), best = count(v), better = true;
        while (better) {
            better = false;
            for (const [k, n] of Object.entries(V)) for (let i = 0; i < n; i++) { const w = { ...v, [k]: i }, c = count(w); if (c > best) { best = c; v = w; better = true; } }
        }
        if (best > worst) { worst = best; worstLook = v; }
    }
    // A villager averages about 3,550; a player wearing everything at once, about twice that.
    const BUDGET = 6400, MEAN = 3900;
    if (sum / 400 > MEAN) fail(`a villager averages ${Math.round(sum / 400)} vertices, more than ${MEAN}`);
    check('Quiddle hair: one mass over the skull for every style, beards and moustaches are shapes, and every look fits the budget',
        ok && worst <= BUDGET, why || `largest look ${worst} vertices (${['hair', 'hat', 'beard', 'moustache', 'top', 'outer', 'bottom', 'glasses', 'neck', 'back'].map(k => `${k} ${worstLook[k]}`).join(', ')}), of ${BUDGET}; villagers ${Math.round(sum / 400)} on average`);
}

{
    // The one mass takes each style's shape: built for every mass there is (and under a hat), it faces out
    // everywhere and keeps clear of the skull.
    let ok = true, why = '';
    const fail = (msg) => { if (ok) { ok = false; why = msg; } };
    const m = MODELS.quiddle, sh = m.shapes.find(s => s.tag === 'hairShell'), g = shapeMesh(m, sh);
    const looks = HAIR_STYLES.map((st, hair) => st && { ...DEFAULT_LOOK, hair }).filter(Boolean);
    for (const v of [...looks, ...looks.map(v => ({ ...v, hat: 3 }))]) {
        const b = m.build(v), pos = [], nrm = [];
        for (let i = 0; i < g.pos.length; i += 3) {
            const p = [g.pos[i], g.pos[i + 1], g.pos[i + 2]], n = [g.nrm[i], g.nrm[i + 1], g.nrm[i + 2]];
            b.point(p, sh.tag, sh, [g.uv[i / 3 * 2], g.uv[i / 3 * 2 + 1]], n);
            if (![...p, ...n].every(Number.isFinite)) { fail(`hair ${v.hair}: a vertex is not a number`); break; }
            pos.push(...p); nrm.push(...n);
        }
        let inward = 0, faces = 0;
        for (let i = 0; i < g.idx.length; i += 3) {
            const [a, bb, c] = [g.idx[i], g.idx[i + 1], g.idx[i + 2]];
            const e1 = [0, 1, 2].map(k => pos[bb * 3 + k] - pos[a * 3 + k]), e2 = [0, 1, 2].map(k => pos[c * 3 + k] - pos[a * 3 + k]);
            const fn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
            if (Math.hypot(...fn) < 1e-6) continue;
            const vn = [0, 1, 2].map(k => nrm[a * 3 + k] + nrm[bb * 3 + k] + nrm[c * 3 + k]);
            faces++;
            if (fn[0] * vn[0] + fn[1] * vn[1] + fn[2] * vn[2] <= 0) inward++;
        }
        if (inward > faces * 0.01) fail(`hair ${v.hair}${v.hat ? ' under a hat' : ''}: ${inward} of ${faces} triangles face inward`);
    }
    check('Quiddle hair: the one mass takes the shape of every style, under a hat too, and faces out', ok, why || `${looks.length} styles`);
}

{
    // Where hair begins is said once (HAIRLINE), and the painter cuts every mass along it, so the table is what keeps
    // a style off the face: no hair in the eyes, the ear left clear by every style that is not meant to cover it, and a
    // nape that is covered down to the neck. In head units (QUIDDLE_HEAD: chin 0, crown 10); the ear is at phi 1.55 … 1.85.
    let ok = true, why = '';
    const fail = (msg) => { if (ok) { ok = false; why = msg; } };
    const BROW = QUIDDLE_FACE.brow, EAR_TOP = QUIDDLE_FACE.ear.top, LOBE = QUIDDLE_FACE.ear.lobe;
    const FRAMES = new Set(['long', 'longHat', 'bob', 'bobHat', 'wavy', 'curlyLong', 'canon', 'afro']);   // hair that falls past the face or stands out round it, over the ears
    for (const [style, rows] of Object.entries(HAIRLINE)) {
        if (rows[0][0] !== 0 || Math.abs(rows[rows.length - 1][0] - Math.PI) > 1e-9) fail(`${style}: the line does not run from the forehead (0) to the nape (π)`);
        for (let i = 1; i < rows.length; i++) if (!(rows[i][0] > rows[i - 1][0])) fail(`${style}: rows are not in order round the head`);
        const front = hairlineAt(rows, 0);
        if (front < BROW + 1.5 || front > 8.9) fail(`${style}: the front hairline is at ${front.toFixed(2)} — it must be a forehead above the brow and not a bare crown`);
        for (let phi = 0; phi < 0.6; phi += 0.05) if (hairlineAt(rows, phi) < BROW + 0.8) fail(`${style}: hair comes down into the eyes at ${phi.toFixed(2)}`);
        if (!FRAMES.has(style)) {
            for (let phi = 0.55; phi < 1.4; phi += 0.05) if (hairlineAt(rows, phi) < LOBE - 0.05) fail(`${style}: hair reaches the cheek at ${phi.toFixed(2)}`);
            for (let phi = 1.55; phi <= 1.85; phi += 0.05) if (hairlineAt(rows, phi) < EAR_TOP) fail(`${style}: hair covers the top of the ear at ${phi.toFixed(2)}`);
        }
        if (hairlineAt(rows, Math.PI) > 3.3) fail(`${style}: the nape is bare to ${hairlineAt(rows, Math.PI).toFixed(2)}, well above the neck`);
    }
    // The painter finds its angle round the head with skullPhi; it must be the way back from where onSkull puts a point.
    let worst = 0;
    for (let phi = -3.1; phi <= 3.1; phi += 0.1) for (const y of [2.0, 3.5, 5.0, 6.5, 8.0, 9.2]) {
        const [x, , z] = onSkull(phi, y), back = skullPhi(x, y, z);
        worst = Math.max(worst, Math.abs(Math.atan2(Math.sin(back - phi), Math.cos(back - phi))));
    }
    if (worst > 0.06) fail(`skullPhi is ${worst.toFixed(3)} rad from onSkull`);
    check('Quiddle hair: every style begins on its hairline — off the eyes and the ears, down to the nape — and the painter finds it on the skull', ok, why || `painter's angle within ${worst.toFixed(3)} rad of the skull's`);
}

{
    // What is worn is cut its own way (each top, bottom and pair of shoes a build of its own), and however the body is
    // built it stays finite and only moves as far as a build and a cut should; a bigger head grows about the neck.
    let ok = true, why = '';
    const fail = (msg) => { if (ok) { ok = false; why = msg; } };
    const m = MODELS.quiddle, V = QUIDDLE_LOOKS, keys = new Set();
    const body = m.shapes.filter(sh => !m.headParts.has(sh.part));
    const meshes = new Map(m.shapes.map(sh => [sh, shapeMesh(m, sh)]));
    for (let top = 0; top < V.top; top++) for (let bottom = 0; bottom < V.bottom; bottom++) for (let shoes = 0; shoes < V.shoes; shoes++) {
        const build = m.build({ sex: 0, build: 1, arms: 0, legs: 0, head: 1, top, bottom, shoes });
        keys.add(build.key);
        if (bottom || shoes) continue;   // the trunk and the sleeves: once a top
        for (const sh of body) {
            const g = meshes.get(sh);
            for (let v = 0; v < g.pos.length; v += 3) {
                const p = [g.pos[v], g.pos[v + 1], g.pos[v + 2]];
                build.point(p, sh.tag, sh);
                if (!p.every(Number.isFinite)) { fail(`top ${top}: ${sh.tag} has a vertex that is not a number once built`); break; }
                if (Math.hypot(p[0] - g.pos[v], p[1] - g.pos[v + 1], p[2] - g.pos[v + 2]) > 1.6) { fail(`top ${top}: ${sh.tag} is moved more than a build and a cut should move it`); break; }
            }
        }
    }
    if (keys.size !== V.top * V.bottom * V.shoes) fail(`garments share a build: ${keys.size} keys for ${V.top * V.bottom * V.shoes} combinations`);
    // A bigger head: every part of it grown about the top of the neck, nothing of the body moved.
    const big = m.build({ head: 2 }), neck = m.parts[m.index.head].pivot;
    for (const sh of m.shapes) {
        const g = meshes.get(sh), p = [g.pos[0], g.pos[1], g.pos[2]], q = [...p];
        big.point(p, sh.tag, sh);
        const grown = m.headParts.has(sh.part);
        if (grown && Math.abs(Math.hypot(p[0] - neck[0], p[1] - neck[1], p[2] - neck[2]) - 1.09 * Math.hypot(q[0] - neck[0], q[1] - neck[1], q[2] - neck[2])) > 1e-6) fail(`a bigger head does not grow ${sh.tag} about the neck`);
        if (!grown && ['neck', 'torso'].includes(sh.tag) && Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 0.5) fail(`a bigger head moves the ${sh.tag}`);
    }
    check('Quiddle clothes: each top, bottom and pair of shoes is cut its own way, a build keeps every vertex finite and near where it was, and a head grows about the neck', ok, why || `${keys.size} builds`);
}

{
    // A look's layers: every file a look can ask for is one the model lists (MobModels loads those, and a missing one
    // is a failed request in the game), every listed file was painted, and dyed layers name a colour of the palettes.
    let ok = true, why = '';
    const fail = (msg) => { if (ok) { ok = false; why = msg; } };
    const m = MODELS.quiddle, V = QUIDDLE_LOOKS, listed = new Set(m.allLayers());
    const DIR = new URL('../data/textures/entities/', import.meta.url);
    for (const name of listed) if (!fs.existsSync(new URL(`${name}.png`, DIR))) fail(`${name}.png was not painted (npm run mobtex)`);
    const colours = new Set(Object.values(QUIDDLE_COLOURS).flat());
    const look = (v) => {
        for (const l of m.layers(v)) {
            const name = typeof l === 'string' ? l : l.name;
            if (!listed.has(name)) fail(`${JSON.stringify(v)} asks for ${name}, which is not listed`);
            if (typeof l !== 'string' && !colours.has(l.tint)) fail(`${name} is dyed ${l.tint}, which is no colour of the palettes`);
        }
    };
    const base = Object.fromEntries(Object.keys(V).map(k => [k, 0]));
    for (const [k, n] of Object.entries(V)) for (let i = 0; i < n; i++) look({ ...base, [k]: i });
    let r = 11;
    const rand = () => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return r / 4294967296; };
    for (let i = 0; i < 300; i++) look(m.random(rand, i % 2 === 0));
    // The world's Quiddles keep to what goes with their gender, and so does the player's "Surprise me".
    for (let i = 0; i < 600; i++) {
        const v = i % 2 ? randomVariant(m, rand) : m.random(rand, true);
        for (const [k, n] of Object.entries(V)) if (!(Number.isInteger(v[k]) && v[k] >= 0 && v[k] < n)) fail(`a random look has ${k} ${v[k]}`);
        for (const k of Object.keys(QUIDDLE_ONLY)) if (!choiceAllowed(m, k, v[k], v)) fail(`a random Quiddle of gender ${v.sex} ${i % 2 ? '' : '(a surprise) '}wears ${k} ${v[k]}`);
    }
    check('Quiddle looks: every layer a look asks for is listed and painted, dyed a colour of the palettes, and random Quiddles and surprises keep to their gender', ok, why || `${listed.size} files`);
}

{
    // A look saved before the Quiddle was remade (an `outfit`, no `top`) comes out as the choices there are now, in range,
    // and a straw hat or a beard that was a head of hair is a hat or a beard.
    let ok = true, why = '';
    const fail = (msg) => { if (ok) { ok = false; why = msg; } };
    const m = MODELS.quiddle, V = QUIDDLE_LOOKS;
    for (let outfit = 0; outfit < 6; outfit++) for (let hair = 0; hair < 6; hair++) for (const [skin, eyes, hairColor] of [[0, 0, 0], [4, 2, 4], [2, 1, 3]]) {
        const v = upgradeQuiddleLook({ sex: 0, build: 1, arms: 1, legs: 1, height: 2, skin, outfit, eyes, hair, hairColor });
        if ('outfit' in v) fail('the old outfit is kept');
        for (const [k, n] of Object.entries(V)) if (k in v && !(Number.isInteger(v[k]) && v[k] >= 0 && v[k] < n)) fail(`outfit ${outfit}, hair ${hair}: ${k} is ${v[k]}`);
        for (const k of ['top', 'bottom', 'shoes', 'hat', 'beard', 'topColor', 'bottomColor', 'shoeColor']) if (!(k in v)) fail(`no ${k}`);
        if (hair === 2 && v.hat !== 1) fail('the straw hat is lost');
        if (hair === 5 && !(v.beard === 2 && v.moustache === 1)) fail('the beard is lost');
        if ('eyes' in v || !('eyeColor' in v)) fail('the eye colour is not where it is now');
    }
    const now = { ...upgradeQuiddleLook({ outfit: 1, hair: 0 }) };
    if (upgradeQuiddleLook(now) !== now) fail('a look already in the new choices is changed again');
    // A look of the version before the full editor: its eye colour, its brows the hair's colour, a moustache.
    const before = upgradeQuiddleLook({ sex: 0, skin: 3, eyes: 4, hair: 2, hairColor: 6, beard: 2, top: 1 });
    if (before.eyeColor !== 4 || before.browColor !== 6 || before.beard !== 0 || before.moustache !== 1 || 'eyes' in before) fail(`a look from before the editor comes out ${JSON.stringify(before)}`);
    check('Quiddle looks saved before it was remade come out as the choices there are now', ok, why);
}

{
    // The Character screen (QuiddleLooks: EDITOR) offers every choice there is, each once, on one of its tabs; its
    // colours are the model's palettes; and every choice that is a shape has its picture (data/textures/UI/quiddle,
    // npm run quiddleicons), the face's own parts are drawn instead.
    let ok = true, why = '';
    const fail = (msg) => { if (ok) { ok = false; why = msg; } };
    const seen = new Map();
    for (const t of EDITOR) for (const g of t.groups) for (const k of g.keys ?? [g.key]) seen.set(k, (seen.get(k) ?? 0) + 1);
    for (const k of Object.keys(QUIDDLE_LOOKS)) if (seen.get(k) !== 1) fail(`${k} is on the screen ${seen.get(k) ?? 0} times`);
    for (const k of seen.keys()) if (!(k in QUIDDLE_LOOKS)) fail(`the screen offers ${k}, which is no choice`);
    for (const t of EDITOR) for (const g of t.groups) {
        if (g.kind === 'colour' && !QUIDDLE_COLOURS[COLOUR_OF[g.key]]) fail(`${g.key}: no palette`);
        if (g.kind === 'sliders') for (const k of g.keys) if (!SLIDERS[k] || QUIDDLE_LOOKS[k] !== SLIDER_STEPS) fail(`${k} is no slider`);
        if (!g.kind && !QUIDDLE_NAMES[g.key]) fail(`${g.key}: its choices have no names`);
    }
    for (const k of Object.keys(QUIDDLE_NAMES)) {
        if (!QUIDDLE_NAMES[k] || SLIDERS[k] || DRAWN_TILES.has(k) || COLOUR_OF[k]) continue;
        if (!ICONS[k]) { fail(`${k}: no picture is made of its choices`); continue; }
        const file = new URL(`../data/textures/UI/quiddle/${k}.png`, import.meta.url);
        if (!fs.existsSync(file)) { fail(`${k}.png was not rendered (npm run quiddleicons)`); continue; }
        const png = fs.readFileSync(file), w = png.readUInt32BE(16), h = png.readUInt32BE(20);
        if (w !== ICON_COLS * ICON_CELL || h !== Math.ceil(QUIDDLE_LOOKS[k] / ICON_COLS) * ICON_CELL) fail(`${k}.png is ${w} × ${h}: not a picture for each of ${QUIDDLE_LOOKS[k]} choices`);
    }
    const PARTS = { eyeType: EYES, browType: BROWS, mouthType: MOUTHS };
    for (const [k, list] of Object.entries(PARTS)) if (list.length !== QUIDDLE_LOOKS[k]) fail(`${k}: ${list.length} drawn, ${QUIDDLE_LOOKS[k]} named`);
    check('the Character screen offers every choice once, in the model\'s colours, each with its picture', ok, why || `${EDITOR.length} tabs, ${seen.size} choices`);
}

{
    // The face drawn on the head (QuiddleFace): every eye, brow, mouth, mark and make-up draws something of its own;
    // a blink shuts every kind of eye, at every size — no white is left; every expression changes the face, and only
    // inside the boxes it says it does (all of the face that is drawn again for it); the sizes reach far; and the
    // face's key says everything it is drawn from.
    let ok = true, why = '';
    const fail = (msg) => { if (ok) { ok = false; why = msg; } };
    const base = { ...DEFAULT_LOOK, browType: 19 };
    const sum = (px) => { let n = 0; for (let i = 0; i < px.length; i += 4) n += px[i] * 3 + px[i + 1] * 5 + px[i + 2] * 7; return n; };
    for (const k of DRAWN_TILES) {
        const bare = sum(drawPart(k, 0, { ...base, eyeType: 13, mouthType: 16 }, 40, 40)), drawn = new Set();
        for (let i = 0; i < QUIDDLE_LOOKS[k]; i++) {
            const px = drawPart(k, i, { ...base, mark: 0, makeup: 0 }, 40, 40);
            if (!px.every(Number.isFinite)) fail(`${k} ${i}: not a number`);
            drawn.add(sum(px));
        }
        if (drawn.size < QUIDDLE_LOOKS[k] - 1) fail(`${k}: only ${drawn.size} of its ${QUIDDLE_LOOKS[k]} choices look different`);
        void bare;
    }
    // A blink: where the open eye's white was (above where the lids meet), skin.
    const SKIN = [0.8, 0.6, 0.5], near = (c, d, k) => Math.abs(c[0] - d[0]) < k && Math.abs(c[1] - d[1]) < k && Math.abs(c[2] - d[2]) < k;
    for (let e = 0; e < EYES.length; e++) for (const size of [0, 4, 8]) {
        const P = EYES[e];
        if (P.kind !== 'eye') continue;
        const look = { ...base, eyeType: e, eyeSize: size }, open = faceSetup(look), shut = faceSetup(look, EXPR.BLINK);
        let white = 0;
        for (let u = -P.rx * 0.6; u <= P.rx * 0.6; u += P.rx / 5) {
            const v = P.top * 0.62, x = open.eyeX + u * open.eyeS, y = open.eyeY + v * open.eyeS;
            const o = shadeFace(open, x, y, 4, [...SKIN]), c = shadeFace(shut, x, y, 4, [...SKIN]);
            if (!near(o, SKIN, 0.1)) white++;
            if (!near(c, SKIN, 0.12)) { fail(`eyes ${e} (size ${size}): shut, it still shows the eye at ${u.toFixed(2)}, ${v.toFixed(2)}`); break; }
        }
        if (white === 0) fail(`eyes ${e} (size ${size}): open, nothing of it is where the test looks`);
    }
    // Every expression: a change, and only inside its boxes.
    for (const look of [base, { ...base, eyeType: 18, mouthType: 2, eyeSize: 8, mouthSize: 0 }, { ...base, eyeType: 11, mouthType: 9, eyeSize: 0, mouthSize: 8, browType: 3 }]) {
        const plain = faceSetup(look);
        for (let e = 1; e < EXPRESSIONS.length; e++) {
            const L = faceSetup(look, e), boxes = expressionBoxes(L, e);
            let changed = 0;
            for (let x = -4.4; x <= 4.4; x += 0.11) for (let y = -0.4; y <= 8.4; y += 0.11) {
                const p = shadeFace(plain, x, y, 4, [...SKIN]), q = shadeFace(L, x, y, 4, [...SKIN]);
                if (near(p, q, 1 / 255)) continue;
                changed++;
                if (!boxes.some(([x0, x1, y0, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1)) { fail(`${EXPRESSIONS[e]}: changes the face outside its boxes, at ${x.toFixed(2)}, ${y.toFixed(2)}`); break; }
            }
            if (changed < 20) fail(`${EXPRESSIONS[e]}: changes nothing`);
        }
    }
    // The sizes: the biggest eyes and mouth well over twice the smallest.
    for (const k of ['eyeSize', 'mouthSize']) {
        const S = k === 'eyeSize' ? 'eyeS' : 'mouthS', lo = faceLayout({ ...base, [k]: 0 })[S], hi = faceLayout({ ...base, [k]: 8 })[S];
        if (!(hi / lo > 2.5)) fail(`${k}: from ${lo.toFixed(2)} to ${hi.toFixed(2)} only`);
    }
    const rgb = [0.8, 0.6, 0.5];
    shadeFace(faceSetup(base), 1.6, 4.55, 4, rgb);
    if (!rgb.every(c => c >= 0 && c <= 1)) fail('a colour of the face is out of range');
    const k0 = faceKey(base);
    for (const k of ['eyeType', 'eyeY', 'browColor', 'mouthType', 'lipColor', 'mark', 'makeup', 'skin', 'noseY']) if (faceKey({ ...base, [k]: (base[k] + 1) % QUIDDLE_LOOKS[k] }) === k0) fail(`the face's key misses ${k}`);
    check('Quiddle face: every part draws something of its own, a blink shuts every eye, each expression changes only what it says, sizes reach far, and the key holds all it is drawn from', ok, why);
}

{
    // Animation. Any state poses without a NaN. And through a stride, at a walk and at a run, a
    // foot that is down stays down and goes back under the body at exactly the pace the mob goes
    // forward — it does not slide — while every foot takes its turn off the ground.
    let ok = true, why = '', worst = 0;
    const fail = (msg) => { if (ok) { ok = false; why = msg; } };
    for (const [name, m] of Object.entries(MODELS)) {
        const pose = makePose(m), mats = new Float32Array(m.parts.length * 12);
        const a = makeAnimState(0.4);
        Object.assign(a, { move: 1, run: 0.6, phase: 2, air: 0.5, graze: 0.5, attack: 0.4, panic: 1, hurt: 1, swim: 0.5, lookYaw: 0.5, lookPitch: -0.3 });
        resetPose(pose);
        ANIMATORS[name](pose, a);
        poseMatrices(m, pose, mats);
        if (!mats.every(Number.isFinite)) fail(`${name}: the animator produced a NaN`);

        const feet = (FEET[name] ?? []).map(n => m.index[n]);
        if (feet.length === 0) continue;
        // What each foot is made of: every vertex that follows its bone alone.
        const soles = feet.map(() => []);
        for (const sh of m.shapes) {
            const g = shapeMesh(m, sh);
            for (let v = 0; v < g.ba.length; v++) {
                const k = feet.indexOf(g.ba[v]);
                if (k >= 0 && g.bw[v] === 0) soles[k].push(g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]);
            }
        }
        if (!(GAITS[name]?.walk > 0 && GAITS[name]?.run > GAITS[name]?.walk)) fail(`${name}: no gait`);
        const STEPS = 96;
        for (const run of [0, 1]) {
            const stride = (run ? GAITS[name].run : GAITS[name].walk) * 16;       // px
            const down = feet.map(() => 0), prev = feet.map(() => null), was = feet.map(() => 9);
            let fewest = feet.length;
            for (let i = 0; i <= STEPS; i++) {
                const s = makeAnimState(0.4);
                Object.assign(s, { time: 0, phase: i / STEPS * Math.PI * 2, move: 1, run });
                resetPose(pose);
                ANIMATORS[name](pose, s);
                poseMatrices(m, pose, mats);
                let standing = 0;
                feet.forEach((f, k) => {
                    const p = m.parts[f].pivot, o = f * 12;
                    const y = mats[o + 4] * p[0] + mats[o + 5] * p[1] + mats[o + 6] * p[2] + mats[o + 7] - p[1];
                    const z = mats[o + 8] * p[0] + mats[o + 9] * p[1] + mats[o + 10] * p[2] + mats[o + 11];
                    // The lowest point of the foot itself: on the ground, or clear of it, but not far into it.
                    let low = Infinity;
                    for (let v = 0; v < soles[k].length; v += 3) low = Math.min(low, mats[o + 4] * soles[k][v] + mats[o + 5] * soles[k][v + 1] + mats[o + 6] * soles[k][v + 2] + mats[o + 7]);
                    if (low < -0.6) fail(`${name}: a foot goes ${(-low).toFixed(2)} px into the ground`);
                    if (low < 0.2) standing++;
                    // Planted: its joint at the height it stands at, and no longer coming down onto it.
                    const on = y < 0.02 && Math.abs(y - was[k]) < 0.004;
                    was[k] = y;
                    if (on) {
                        down[k]++;
                        if (prev[k] !== null) {
                            const slip = Math.abs(z - prev[k] + stride / STEPS);
                            worst = Math.max(worst, slip);
                            if (slip > 0.02) fail(`${name}: a foot on the ground slides ${slip.toFixed(3)} px in a step`);
                        }
                    }
                    prev[k] = on ? z : null;
                });
                if (i > 0) fewest = Math.min(fewest, standing);
            }
            down.forEach((d, k) => { if (d < STEPS * 0.15 || d > STEPS * 0.8) fail(`${name}: foot ${FEET[name][k]} is planted for ${d} of ${STEPS} steps of a ${run ? 'run' : 'walk'}`); });
            // At a walk something is always on the ground: two feet of four, one of two.
            if (!run && fewest < feet.length / 2) fail(`${name}: only ${fewest} feet down at one point of its walk`);
        }
    }
    check('animation: poses are finite; a foot on the ground stays put, at a walk and at a run', ok, why || `worst slip ${worst.toFixed(4)} px`);
}

// ── Looks made over several frames ──────────────────────────────────────────
// A mob of the world gets its look over the frames after it appears (create's
// `defer`), never all at once: until then it has nothing to draw and is not
// struck; once made, it is the same look that is made at once.
{
    const { MobModels } = await import('../src/scripts/MobModels.js');
    const { randomVariant } = await import('../src/scripts/engine/MobShapes.js');
    const models = new MobModels(null);
    const q = models.model('quiddle');
    q.faceTexels?.();   // worked out once, while loading (MobModels.load)
    models.create('quiddle', randomVariant(q), 1, { defer: true });   // and the first of a kind's layout
    await models.settled();
    const look = randomVariant(q, (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })());
    const t0 = performance.now();
    const later = models.create('quiddle', look, 1, { defer: true });
    const made = performance.now() - t0;
    const pendingOk = later.pending && later.st === null && later.mesh.visible === false && models.rayHit(later, 0, 1, -5, 0, 0, 1, 20) === -1;
    models.pose(later, 1, null);   // nothing to pose yet: does nothing
    await models.settled();
    const now = models.create('quiddle', look, 1);
    const readyOk = !later.pending && later.mesh.visible && later.st === now.st && later.look === now.look && later.mesh.geometry.attributes.position.count === now.st.verts;
    models.pose(later, 1, null);
    const hits = models.rayHit(later, 0, 1, -5, 0, 0, 1, 20) > 0;   // (in blocks, from its feet: a ray through its middle)
    check('a deferred look: at once, nothing to draw; made over the frames after, the same look', pendingOk && readyOk && hits && made < 10,
          `created in ${made.toFixed(1)} ms; pending ${pendingOk}, made ${readyOk}, struck once made ${hits}`);
    // Let go of before it is made: nothing is shown, and nothing is left wearing it.
    const gone = models.create('quiddle', randomVariant(q), 1, { defer: true });
    models.release(gone);
    await models.settled();
    check('a deferred look let go of before it is made is never shown', gone.mesh.visible === false && (gone.look === null || gone.look.users === 0));
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
