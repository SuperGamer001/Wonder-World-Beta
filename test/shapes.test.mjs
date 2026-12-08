/**
 * The blocks that are not cubes: that the definitions hang together (every
 * door has its top, every toggle comes back, every texture and item named is
 * there), that what stops a body is what is drawn (engine/BlockShapes.js), and
 * that the mesher draws each of them inside its own block.
 *
 *     node test/shapes.test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRegistryFromGamePack } from '../src/scripts/engine/BlockRegistry.js';
import { isModel, compileShape, CONN_E, CONN_W, CONN_S, CONN_N, FACINGS, SIDE_L, SIDE_R, STAIR_OUTER_L, STAIR_INNER_R, STAIR_STRAIGHT, SOFA_INNER_L, SOFA_OUTER_L } from '../src/scripts/engine/BlockShapes.js';
import { blockTextureLayers } from '../src/scripts/engine/BlockTextures.js';
import { GreedyMesher } from '../src/scripts/workers/GreedyMesher.js';
import { CHUNK_SIZE, CHUNK_SIZE_Y, CHUNK_VOLUME } from '../src/scripts/engine/ChunkData.js';
import { treeBlocks } from '../src/scripts/workers/StructurePlacer.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = (d) => fs.readdirSync(path.join(ROOT, 'data', d)).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(ROOT, 'data', d, f), 'utf8')));

let failed = 0;
function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
    if (!ok) failed++;
}
const few = (a) => a.slice(0, 6).join(', ') + (a.length > 6 ? ` … (${a.length})` : '');

const blocks = dir('blocks'), items = dir('items'), recipes = dir('recipes');
const reg = buildRegistryFromGamePack({ blocks });
const byName = new Map(blocks.map(b => [b.name, b]));
const itemIds = new Set(items.map(i => i.id));
const def = (n) => reg.getByName(n);

// ── The definitions ──────────────────────────────────────────────────────────
{
    const ids = blocks.map(b => b.id);
    check('block ids and names are unique', new Set(ids).size === ids.length && byName.size === blocks.length, `${blocks.length} blocks`);
    const models = blocks.filter(b => b.model);
    check('every model named is one there is', models.every(b => isModel(b.model)), few(models.filter(b => !isModel(b.model)).map(b => `${b.name}: ${b.model}`)));

    const noTex = [];
    for (const b of models) {
        const files = b.texture ? [b.texture] : Object.values(b.textures ?? {});
        if (files.length === 0 && !reg.get(b.id).light && b.id > 43) noTex.push(b.name);
        for (const f of files) if (!fs.existsSync(path.join(ROOT, 'data', 'textures', 'blocks', f))) noTex.push(`${b.name}: ${f}`);
    }
    check('every model has its textures, and they are there', noTex.length === 0, few(noTex));

    // Names that one block gives for another.
    const named = [];
    const want = (b, n, what) => { if (n !== 'AIR' && !byName.has(n)) named.push(`${b.name} ${what} ${n}`); };
    for (const b of blocks) {
        for (const n of Object.values(b.placement ?? {})) want(b, n, 'places');
        const p = b.place ?? {};
        for (const k of ['bottom', 'top', 'full']) if (p[k]) want(b, p[k], 'places');
        for (const t of [p.names, p.up, p.down, p.lower, p.upper, p.foot, p.head]) for (const n of Object.values(t ?? {})) want(b, n, 'places');
        const u = b.use ?? {};
        for (const k of ['toggle', 'light', 'ignite', 'douse', 'to']) if (typeof u[k] === 'string') want(b, u[k], 'becomes');
        if (u.eat?.to) want(b, u.eat.to, 'becomes');
        for (const n of Object.values(u.pot ?? {})) want(b, n, 'becomes');
    }
    check('every block a block names is one there is', named.length === 0, few(named));

    // What is used goes round: a door opened can be shut, a painting comes back to the first picture.
    // (A gate opened away from whoever opens it shuts to the gate it was: that one comes round.)
    const stuck = [];
    for (const b of blocks) {
        if (!b.use?.toggle) continue;
        const start = byName.get(b.use.toggle)?.use?.away === b.name ? b.use.toggle : b.name;
        let n = start, k = 0;
        do { n = byName.get(n)?.use?.toggle; k++; } while (n && n !== start && k < 20);
        if (n !== start) stuck.push(b.name);
    }
    check('whatever is toggled comes round to what it was', stuck.length === 0, few(stuck));
    const away = blocks.filter(b => b.use?.away).map(b => [b, byName.get(b.use.away)]);
    check('a gate opens either way: away from whoever opens it', away.length >= 12 && away.every(([b, o]) => o?.shape?.open && o.shape.back && o.use?.toggle === b.name), `${away.length} gates`);

    // A thing of many blocks: every piece knows where every other is, and they are one picture.
    const pieces = blocks.filter(b => b.group);
    const torn = [];
    for (const b of pieces) {
        for (const o of b.group) {
            // The other piece, the same picture, the same way round: does it say where this one is?
            const mate = pieces.find(q => q.piece === b.piece && q.facing === b.facing && q.group.some(g => g[0] === -o[0] && g[1] === -o[1] && g[2] === -o[2])
                && q.name !== b.name && JSON.stringify(q.group.map(g => [g[0] - o[0], g[1] - o[1], g[2] - o[2]]).sort()) !== '');
            if (!mate) { torn.push(b.name); break; }
        }
    }
    const sizes = new Set(pieces.map(b => b.group.length + 1));
    check('paintings of several blocks: every piece knows where the others are', torn.length === 0 && [2, 4, 8, 12].every(n => sizes.has(n)), few(torn) || [...sizes].join(' '));

    // Two halves: each says where the other is, and they change together.
    const halves = [];
    for (const b of blocks) {
        const p = b.place;
        if (p?.mode === 'door') for (const f of FACINGS) {
            const lo = byName.get(p.lower[f]), up = byName.get(p.upper[f]);
            if (!lo || !up || String(lo.twin) !== '0,1,0' || String(up.twin) !== '0,-1,0' || lo.facing !== f || up.facing !== f) halves.push(`${b.name} ${f}`);
            else if (byName.get(lo.use.toggle)?.shape?.open !== true || String(byName.get(up.use.toggle)?.twin) !== '0,-1,0') halves.push(`${b.name} ${f} open`);
        }
        if (p?.mode === 'bed') for (const f of FACINGS) {
            const foot = byName.get(p.foot[f]), head = byName.get(p.head[f]);
            if (!foot || !head || foot.twin[0] !== -head.twin[0] || foot.twin[2] !== -head.twin[2] || foot.twin[0] ** 2 + foot.twin[2] ** 2 !== 1) halves.push(`${b.name} ${f}`);
        }
    }
    check('a door and its top, a bed and its head: each knows where the other is', halves.length === 0, few(halves));

    // One of several an item puts down is not offered by itself; the one that is, has an item of its name.
    const orphans = models.filter(b => !b.variant && !itemIds.has(b.name.toLowerCase()) && b.name !== 'FIRE' && b.id > 43).map(b => b.name);
    check('every block a player can be handed has an item', orphans.length === 0, few(orphans));
    const lost = [];
    for (const b of blocks) for (const d of b.drops ?? []) if (!itemIds.has(d.itemId ?? d.item)) lost.push(`${b.name} drops ${d.itemId ?? d.item}`);
    for (const r of recipes) for (const i of [...r.ingredients, r.result]) if (!itemIds.has(i.itemId)) lost.push(`recipe ${r.id}: ${i.itemId}`);
    check('every item dropped, made or needed is one there is', lost.length === 0, few(lost));
    const icons = items.filter(i => i.icon && !fs.existsSync(path.join(ROOT, i.icon))).map(i => i.id);
    check('every icon an item names is there', icons.length === 0, few(icons));

    const { layers } = blockTextureLayers(reg);
    check('the block textures fit the texture array (255 layers)', layers.length <= 255, `${layers.length} layers`);

    const water = [1, 2, 3, 4, 5, 6, 7].map(l => blocks.find(b => b.fluid === l)).every(Boolean) && !!blocks.find(b => b.fluid === 'fall');
    check('water has its seven levels of flow and its fall', water && reg.fluidOf(def('WATER').id) === 9 && reg.fluidHeight(def('WATER_4').id) === 0.5);
    const tree = ['OAK_SAPLING', 'BIRCH_SAPLING', 'SPRUCE_SAPLING'].map(n => treeBlocks(def(n).grows, reg, 7));
    check('every sapling grows into a tree the generator knows', tree.every(t => t && t.length > 40), tree.map(t => t?.length ?? 0).join(' '));
}

// ── What stops a body ────────────────────────────────────────────────────────
{
    const shapes = reg.shapes;
    const world = (cells) => ({ getBlock: (x, y, z) => cells[`${x},${y},${z}`] ?? 0 });
    const hits = (name, w, x0, y0, z0, x1, y1, z1) => shapes.boxHits(shapes.of(def(name).id), w, 0, 0, 0, x0, y0, z0, x1, y1, z1);
    const none = world({});

    check('a slab stops a body in its half and not in the other',
        hits('WOODEN_SLAB', none, 0.2, 0.1, 0.2, 0.8, 0.4, 0.8) && !hits('WOODEN_SLAB', none, 0.2, 0.55, 0.2, 0.8, 0.95, 0.8) &&
        hits('WOODEN_SLAB_TOP', none, 0.2, 0.55, 0.2, 0.8, 0.95, 0.8) && !hits('WOODEN_SLAB_TOP', none, 0.2, 0.05, 0.2, 0.8, 0.45, 0.8));
    // Stairs facing east: the low step to the west, the high one to the east.
    const high = (name, x, z) => hits(name, none, x - 0.1, 0.6, z - 0.1, x + 0.1, 0.9, z + 0.1);
    check('stairs are turned to their facing',
        high('WOODEN_STAIRS', 0.75, 0.5) && !high('WOODEN_STAIRS', 0.25, 0.5) &&
        high('WOODEN_STAIRS_WEST', 0.25, 0.5) && !high('WOODEN_STAIRS_WEST', 0.75, 0.5) &&
        high('WOODEN_STAIRS_SOUTH', 0.5, 0.75) && !high('WOODEN_STAIRS_SOUTH', 0.5, 0.25) &&
        high('WOODEN_STAIRS_NORTH', 0.5, 0.25) && !high('WOODEN_STAIRS_NORTH', 0.5, 0.75));
    check('… and upside down, the other way up', hits('WOODEN_STAIRS_TOP', none, 0.1, 0.6, 0.4, 0.3, 0.9, 0.6) && !hits('WOODEN_STAIRS_TOP', none, 0.1, 0.1, 0.4, 0.3, 0.4, 0.6));

    // A door: a leaf on one side, and when it is open, on the side beside that.
    const leaf = (name) => { const b = shapes.of(def(name).id).hit; return [...b].map(v => Math.round(v * 16)).join(','); };
    const leaves = new Set(FACINGS.flatMap(f => [leaf(f === 'east' ? 'WOODEN_DOOR' : `WOODEN_DOOR_${f.toUpperCase()}`), leaf(f === 'east' ? 'WOODEN_DOOR_OPEN' : `WOODEN_DOOR_${f.toUpperCase()}_OPEN`)]));
    check('a door is a thin leaf: four ways shut, and four ways open that are the same four', leaves.size === 4 && leaf('WOODEN_DOOR') === '0,0,0,3,16,16' && leaf('WOODEN_DOOR_OPEN') === '0,0,0,16,16,3', [...leaves].join(' | '));
    check('… and a body goes through the doorway beside it', !hits('WOODEN_DOOR_OPEN', none, 0.2, 0, 0.3, 0.8, 1, 0.9) && hits('WOODEN_DOOR', none, 0.0, 0, 0.3, 0.3, 1, 0.9));

    // A fence joins what stands beside it, and stops a jump.
    const fence = def('WOODEN_FENCE').id, stone = def('STONE').id, glass = def('GLASS').id, gate = def('FENCE_GATE').id;
    const w = world({ '1,0,0': fence, '-1,0,0': stone, '0,0,1': glass, '0,0,-1': gate });
    const fenceShape = shapes.of(fence);
    check('a fence reaches out to fences, gates and solid blocks, not to glass', shapes.conn(w, 0, 0, 0, fenceShape) === (CONN_E | CONN_W | CONN_N), String(shapes.conn(w, 0, 0, 0, fenceShape)));
    check('… its arm stops a body, and where it has none there is a way past', hits('WOODEN_FENCE', w, 0.7, 0.2, 0.45, 0.95, 0.8, 0.55) && !hits('WOODEN_FENCE', w, 0.3, 0.2, 0.7, 0.7, 0.8, 0.95));
    // (PlayerPhysics: a jump is 1.25 blocks.)
    check('… and it stands higher than a jump', hits('WOODEN_FENCE', none, 0.4, 1.3, 0.4, 0.6, 1.45, 0.6) && !hits('WOODEN_FENCE', none, 0.4, 1.55, 0.4, 0.6, 1.9, 0.6) && reg.isTall(fence) && reg.isTall(gate) && !reg.isTall(def('FENCE_GATE_OPEN').id));

    // Stairs make corners; chairs side by side are a bench; tables side by side one table.
    const st = (n) => def(n).id;
    const stairsAt = (cells) => shapes.conn(world(cells), 0, 0, 0, shapes.of(cells['0,0,0']));
    check('stairs with stairs behind them turned across them are an outer corner',
        stairsAt({ '0,0,0': st('WOODEN_STAIRS'), '1,0,0': st('WOODEN_STAIRS_NORTH') }) === STAIR_OUTER_L &&
        hits('WOODEN_STAIRS', world({ '1,0,0': st('WOODEN_STAIRS_NORTH') }), 0.6, 0.6, 0.1, 0.9, 0.9, 0.3) &&
        !hits('WOODEN_STAIRS', world({ '1,0,0': st('WOODEN_STAIRS_NORTH') }), 0.6, 0.6, 0.7, 0.9, 0.9, 0.9));
    check('… in front of them, an inner one; and in a straight run, neither',
        stairsAt({ '0,0,0': st('WOODEN_STAIRS'), '-1,0,0': st('WOODEN_STAIRS_SOUTH') }) === STAIR_INNER_R &&
        stairsAt({ '0,0,0': st('WOODEN_STAIRS'), '1,0,0': st('WOODEN_STAIRS_NORTH'), '0,0,1': st('WOODEN_STAIRS') }) === STAIR_STRAIGHT &&
        stairsAt({ '0,0,0': st('WOODEN_STAIRS'), '1,0,0': st('STONE_STAIRS_TOP_NORTH') }) === STAIR_STRAIGHT);
    const chair = st('CHAIR');
    check('chairs side by side, the same way round, are a bench; turned another way, not',
        shapes.conn(world({ '0,0,0': chair, '0,0,-1': chair, '0,0,1': chair }), 0, 0, 0) === (SIDE_L | SIDE_R) &&
        shapes.conn(world({ '0,0,0': chair, '0,0,1': st('CHAIR_WEST') }), 0, 0, 0) === 0 &&
        hits('CHAIR', world({ '0,0,1': chair }), 0.3, 0.3, 0.9, 0.7, 0.5, 0.99) && !hits('CHAIR', none, 0.3, 0.3, 0.9, 0.7, 0.5, 0.99));
    const table = st('TABLE'), legsOf = (cells) => [...shapes.of(table).hit[shapes.conn(world(cells), 0, 0, 0, shapes.of(table))]].length / 6 - 1;
    check('a table stands on its corners, and tables side by side on theirs', legsOf({}) === 4 && legsOf({ '1,0,0': table }) === 2 && legsOf({ '1,0,0': table, '-1,0,0': table }) === 0 && legsOf({ '1,0,0': table, '0,0,1': st('SPRUCE_TABLE') }) === 1);

    // Sofas turn corners as stairs do; chairs do not. (A sofa faces the way its sitter looks: its back is behind.)
    const sofaE = st('SOFA'), sofaS = st('SOFA_SOUTH'), sofaN = st('SOFA_NORTH'), sofaW = st('SOFA_WEST');
    const sofaAt = (cells, at = '0,0,0') => { const [x, y, z] = at.split(',').map(Number); return shapes.conn(world(cells), x, y, z, shapes.of(cells[at])); };
    // An L facing into a room's corner: the corner sofa faces east, the row in front of it faces south, the row beside it east.
    const inner = { '0,0,0': sofaE, '1,0,0': sofaS, '2,0,0': sofaS, '0,0,1': sofaE };
    check('a sofa with one turned across it in front is an inner corner, its back running on along that side',
        sofaAt(inner) === SOFA_INNER_L + 1 && sofaAt(inner, '1,0,0') === (SIDE_L | SIDE_R) && sofaAt(inner, '0,0,1') === SIDE_L &&
        hits('SOFA', world(inner), 0.5, 0.6, 0.05, 0.7, 0.8, 0.25), String(sofaAt(inner)));
    // An L round a pillar: the corner faces west, the row behind it faces north, the row beside it west.
    const outer = { '0,0,0': sofaW, '1,0,0': sofaN, '0,0,1': sofaW };
    check('… one behind it, an outer corner: only a post where the backs meet, and no arms',
        sofaAt(outer) === SOFA_OUTER_L && !hits('SOFA_WEST', world(outer), 0.4, 0.6, 0.05, 0.6, 0.8, 0.2) && hits('SOFA_WEST', world(outer), 0.75, 0.6, 0.75, 0.95, 0.8, 0.95),
        String(sofaAt(outer)));
    check('… and in a straight run past it, neither; chairs make no corners',
        sofaAt({ '0,0,0': sofaE, '0,0,-1': sofaE, '0,0,1': sofaE, '1,0,0': sofaS }) === (SIDE_L | SIDE_R) &&
        shapes.conn(world({ '0,0,0': chair, '1,0,0': st('CHAIR_SOUTH') }), 0, 0, 0) === 0);
    // An open curtain is still met across its whole width, so it can be drawn shut by looking through it.
    check('an open curtain is met by a look through the middle of it', shapes.pointIn(shapes.of(def('RED_CURTAIN_OPEN').id), none, 0.08, 0.5, 0.5) && shapes.pointIn(shapes.of(def('RED_CURTAIN').id), none, 0.08, 0.5, 0.5));

    // A door hung on the other side; a gate open the other way still met across its gateway.
    check('a door can be hung on either side', leaf('WOODEN_DOOR_RIGHT_OPEN') === '0,0,13,16,16,16' && leaf('WOODEN_DOOR_RIGHT') === '0,0,0,3,16,16');
    const gateway = (n) => shapes.pointIn(shapes.of(def(n).id), none, 0.5, 0.5, 0.5);
    check('a gate, shut or open either way, is met by a look through the middle of it', gateway('FENCE_GATE') && gateway('FENCE_GATE_OPEN') && gateway('FENCE_GATE_OPEN_BACK'));

    const soft = ['POPPY', 'TALL_GRASS', 'OAK_SAPLING'].every(n => { const d = def(n); return reg.isNoCollision(d.id) && d.soft && d.wash && d.rain === 0 && reg.isTargetable(d.id); });
    check('a plant is walked through, washed away, rained through — and can still be picked', soft);
    check('a ladder is climbed, and walked through', reg.isClimb(def('LADDER').id) && reg.isNoCollision(def('LADDER').id) && !reg.isClimb(def('WOODEN_FENCE').id));
    check('slabs and stairs stop light and rain; a fence does neither, a table only rain', def('WOODEN_SLAB').shade && def('STONE_STAIRS').shade && !def('WOODEN_FENCE').shade && def('WOODEN_SLAB').rain === 8 && def('TABLE').rain === 16 && !def('TABLE').shade);

    // The face a look comes in by.
    const slab = shapes.of(def('WOODEN_SLAB').id);
    const top = shapes.faceAt(slab, none, 0.5, 0.49, 0.5, 0, -0.8, -0.6), side = shapes.faceAt(slab, none, 0.5, 0.3, 0.98, 0, -0.2, -0.98);
    check('a slab looked down on is met on its top, though that is in the middle of its block', String(top) === '0,1,0' && String(side) === '0,0,1', `${top} / ${side}`);
    check('… and a look into the empty half of its block meets nothing', !shapes.pointIn(slab, none, 0.5, 0.8, 0.5) && shapes.pointIn(slab, none, 0.5, 0.2, 0.5));
}

// ── Drawn inside its own block ───────────────────────────────────────────────
{
    const { faceMap } = blockTextureLayers(reg);
    const mesher = new GreedyMesher(reg, faceMap);
    const SY = CHUNK_SIZE, SZ = CHUNK_SIZE * CHUNK_SIZE_Y;
    // (A structure connector draws nothing: world.js shows it while its item is in hand.)
    const models = blocks.filter(b => b.model && b.model !== 'connector');
    const vox = new Uint16Array(CHUNK_VOLUME);
    // One of each, three blocks apart, on a floor — in layers of 25.
    const where = new Map();
    models.forEach((b, i) => {
        const x = 1 + (i % 5) * 3, z = 1 + (Math.floor(i / 5) % 5) * 3, y = 4 + Math.floor(i / 25) * 4;
        vox[x + (y - 1) * SY + z * SZ] = def('STONE').id;
        vox[x + y * SY + z * SZ] = b.id;
        where.set(`${x},${y},${z}`, b);
    });
    const yMax = 4 + Math.ceil(models.length / 25) * 4;
    const air = new Uint16Array(CHUNK_VOLUME);
    const geo = mesher.meshGroup(vox, { '1,0': air, '-1,0': air, '0,1': air, '0,-1': air }, [0, 1, 2, 3, 4, 5], { min: 0, max: yMax }, null, true);
    const pos = geo.positions, drawn = new Set();
    let outside = 0, flat = 0;
    // Every vertex that is not one of the floor's cubes belongs to the model whose block it is in.
    for (let i = 0; i < pos.length; i += 3) {
        const x = pos[i], y = pos[i + 1], z = pos[i + 2];
        // A vertex on a block's boundary belongs to the block on either side: look for a model on both.
        let b = null, key = '';
        for (const fx of [Math.floor(x), Math.ceil(x) - 1]) for (const fy of [Math.floor(y), Math.ceil(y) - 1]) for (const fz of [Math.floor(z), Math.ceil(z) - 1]) {
            const k = `${fx},${fy},${fz}`;
            if (where.has(k)) { b = where.get(k); key = k; }
        }
        if (!b) {
            // The floor's own cubes, or something drawn outside every model's block?
            const onFloor = [Math.floor(y), Math.ceil(y) - 1].some(fy => (fy - 3) % 4 === 0);
            if (!onFloor) outside++;
            continue;
        }
        drawn.add(key);
        const n = geo.normals;
        if (n[(i / 3) * 4] === 0 && n[(i / 3) * 4 + 1] === 0 && n[(i / 3) * 4 + 2] === 0) flat++;
    }
    check('every model is drawn', drawn.size === models.length, `${drawn.size} of ${models.length}`);
    check('… inside its own block, and facing somewhere', outside === 0 && flat === 0, `${outside} vertices outside, ${flat} with no normal`);
    let bad = 0;
    for (let i = 0; i < geo.indices.length; i++) if (geo.indices[i] >= pos.length / 3) bad++;
    check('… with indices in range', bad === 0 && geo.indices.length % 3 === 0, `${geo.indices.length / 3} triangles`);
    check('a chunk with models in it says so, and one without does not', mesher.hasModels([0, def('POPPY').id]) && !mesher.hasModels([0, def('STONE').id, def('WATER').id]));

    // A compiled shape is the same boxes whoever asks: the drawing and the collision go by one description.
    const sc = compileShape(reg.get(def('WOODEN_STAIRS_NORTH').id));
    check('stairs: two boxes drawn, two that stop a body', sc.els(STAIR_STRAIGHT).length === 2 && sc.hit[STAIR_STRAIGHT].length === 12 && sc.hit[STAIR_INNER_R].length === 18 && sc.shade && !sc.tall);
}

// Points in a plane: the convex hull (anticlockwise), and the distance from one to a segment.
function convexHull(pts) {
    const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 3) return p;
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [], upper = [];
    for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 1e-12) lower.pop(); lower.push(q); }
    for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 1e-12) upper.pop(); upper.push(q); }
    return lower.slice(0, -1).concat(upper.slice(0, -1));
}
function segDist(q, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l)) : 0;
    return Math.hypot(q[0] - a[0] - dx * t, q[1] - a[1] - dy * t);
}

// ── Trees of branches ────────────────────────────────────────────────────────
// Wood reaches out to the wood beside it (BlockShapes 'branch'); a tree is
// grown of it, every block of wood joined to the trunk through the blocks
// beside it; leaves grow sprigs out of the faces that show (GreedyMesher).
{
    const shapes = reg.shapes;
    const world = (cells) => ({ getBlock: (x, y, z) => cells[`${x},${y},${z}`] ?? 0 });
    const twig = def('OAK_BRANCH_1'), mid = def('OAK_BRANCH_3'), log = def('WOOD'), stone = def('STONE');
    // A branch three thick between a log (east) and a twig (west), on stone.
    const w = world({ '1,0,0': log.id, '-1,0,0': twig.id, '0,-1,0': stone.id });
    const c = shapes.conn(w, 0, 0, 0, shapes.of(mid.id));
    const next = (d) => (c >>> (3 * d)) & 7, arm = (d) => Math.min(3, next(d));
    check('a branch knows what is beside it (a branch\'s thickness, 7 for the ground), and reaches out to it as thick as the thinner of the two',
        next(0) === 7 && next(1) === 1 && next(3) === 7 && arm(0) === 3 && arm(1) === 1 && arm(3) === 3 && next(2) === 0 && next(4) === 0 && next(5) === 0, `code ${c.toString(8)}`);
    const lw = world({ '-1,0,0': mid.id, '0,0,1': stone.id });
    const lc = shapes.conn(lw, 0, 0, 0, shapes.of(log.id));
    check('… and a log reaches out to the branch at its side as thin as the branch, and to a block of stone beside it',
        ((lc >>> 3) & 7) === 3 && ((lc >>> 12) & 7) === 7, `code ${lc.toString(8)}`);
    check('a log stops light and rain and a body; a twig is walked through and lets light by, but can still be picked',
        log.shade && log.rain === 16 && !reg.isNoCollision(log.id) && reg.isNoCollision(twig.id) && !twig.shade && reg.isTargetable(twig.id));
    const hitAt = (id, cells, x, y, z) => shapes.pointIn(shapes.of(id), world(cells), x, y, z, true);
    check('what stops a body is the branch and its arms, not the air round it',
        hitAt(mid.id, { '1,0,0': log.id }, 0.5, 0.5, 0.5) && hitAt(mid.id, { '1,0,0': log.id }, 0.95, 0.5, 0.5) && !hitAt(mid.id, { '1,0,0': log.id }, 0.05, 0.5, 0.5) && !hitAt(mid.id, {}, 0.5, 0.95, 0.5));

    // Every tree the generator grows: its wood all one piece, standing on its root.
    const types = ['oak_tree', 'large_oak_tree', 'birch_tree', 'spruce_tree', 'acacia_tree', 'jungle_tree', 'swamp_tree', 'dark_oak_tree', 'cherry_tree'];
    const loose = [], small = [];
    const isWood = (id) => reg.get(id).model === 'branch';
    for (const t of types) for (let seed = 1; seed <= 12; seed++) {
        const list = treeBlocks(t, reg, seed * 7919);
        const wood = new Set(), leaves = [];
        for (let k = 0; k < list.length; k += 5) {
            const key = `${list[k]},${list[k + 1]},${list[k + 2]}`;
            if (isWood(list[k + 3])) wood.add(key); else if (reg.get(list[k + 3]).leaves) leaves.push(key);
        }
        const seen = new Set([...wood].filter(k => k.split(',')[1] === '0')), todo = [...seen];
        while (todo.length) {
            const [x, y, z] = todo.pop().split(',').map(Number);
            for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
                const k = `${x + dx},${y + dy},${z + dz}`;
                if (wood.has(k) && !seen.has(k)) { seen.add(k); todo.push(k); }
            }
        }
        if (seen.size !== wood.size) loose.push(`${t}#${seed}: ${wood.size - seen.size} of ${wood.size}`);
        if (wood.size < 3 || leaves.length < 10) small.push(`${t}#${seed}`);
    }
    check('every tree is one piece of wood from its root, each branch beside the next', loose.length === 0, few(loose));
    check('… and has wood and leaves', small.length === 0, few(small));

    // Leaves grow a sprig out of each face open to the air, and none inside a crown.
    const { faceMap } = blockTextureLayers(reg);
    const mesher = new GreedyMesher(reg, faceMap);
    const SY = CHUNK_SIZE, SZ = CHUNK_SIZE * CHUNK_SIZE_Y;
    const air = new Uint16Array(CHUNK_VOLUME);
    const nb = { '1,0': air, '-1,0': air, '0,1': air, '0,-1': air };
    const leafId = def('LEAVES').id, tuftLayer = faceMap[leafId]?.tuft;
    const count = (v) => {
        const geo = mesher.meshGroup(v, nb, [0, 1, 2, 3, 4, 5], { min: 0, max: 20 }, null, mesher.hasModels([leafId]));
        let n = 0;
        for (let i = 3; i < geo.tints.length; i += 4) if (Math.round(geo.tints[i]) === tuftLayer) n++;
        return n / 4;     // four corners a sprig
    };
    const one = new Uint16Array(CHUNK_VOLUME); one[8 + 10 * SY + 8 * SZ] = leafId;
    const cube = new Uint16Array(CHUNK_VOLUME);
    for (let x = 6; x < 9; x++) for (let y = 9; y < 12; y++) for (let z = 6; z < 9; z++) cube[x + y * SY + z * SZ] = leafId;
    check('leaves grow a sprig out of each face open to the air: six on one alone, and 54 on a crown of 3 × 3 × 3 (none inside)',
        tuftLayer >= 0 && count(one) === 6 && count(cube) === 54, `${count(one)}, ${count(cube)}`);
    // A crown drawn round is one closed surface, turned outward: every edge of
    // its leaves (not the sprigs) is shared by two triangles that run along it
    // in opposite directions — on one block alone, a cube, an L, and blobs with
    // blocks that only touch at an edge or a corner.
    {
        const leafLayers = new Set([faceMap[leafId]?.top, faceMap[leafId]?.side, faceMap[leafId]?.bottom]);
        const open = (v) => {
            const geo = mesher.meshGroup(v, nb, [0, 1, 2, 3, 4, 5], { min: 0, max: 30 }, null, mesher.hasModels([leafId]));
            const P = geo.positions, T = geo.tints, I = geo.indices;
            const key = (i) => `${Math.round(P[i * 3] * 1e4)},${Math.round(P[i * 3 + 1] * 1e4)},${Math.round(P[i * 3 + 2] * 1e4)}`;
            const edges = new Map();
            let tris = 0, nan = 0;
            for (let t = 0; t < I.length; t += 3) {
                if (!leafLayers.has(Math.round(T[I[t] * 4 + 3]))) continue;
                tris++;
                for (let e = 0; e < 3; e++) {
                    const a = key(I[t + e]), b = key(I[t + (e + 1) % 3]);
                    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
                    edges.set(k, (edges.get(k) ?? 0) + (a < b ? 1 : 1000));
                }
                for (let e = 0; e < 3; e++) if (!Number.isFinite(P[I[t + e] * 3])) nan++;
            }
            let bad = 0;
            for (const n of edges.values()) if (n % 1000 !== Math.floor(n / 1000)) bad++;   // as often one way as the other (two blocks meeting only along an edge share it four times)
            return { tris, bad, nan };
        };
        const lShape = new Uint16Array(CHUNK_VOLUME);
        for (const [x, y, z] of [[5, 10, 5], [6, 10, 5], [7, 10, 5], [5, 10, 6], [5, 10, 7], [5, 11, 5], [6, 11, 5]]) lShape[x + y * SY + z * SZ] = leafId;
        const blobs = [];
        for (let seed = 1; seed <= 6; seed++) {
            const v = new Uint16Array(CHUNK_VOLUME);
            let r = seed * 2654435761 >>> 0;
            const rnd = () => ((r = (r * 1664525 + 1013904223) >>> 0) / 4294967296);
            for (let x = 4; x < 11; x++) for (let y = 8; y < 15; y++) for (let z = 4; z < 11; z++) if (rnd() < 0.45) v[x + y * SY + z * SZ] = leafId;
            blobs.push(v);
        }
        const results = [one, cube, lShape, ...blobs].map(open);
        check('a round crown is one closed surface, turned outward (one block, a cube, an L, six blobs)',
            results.every(r => r.tris > 0 && r.bad === 0 && r.nan === 0),
            results.map(r => `${r.tris} tris${r.bad ? `, ${r.bad} open edges` : ''}`).join('; '));
        // And it is round: one block alone is no longer a cube — the middle of each face stands out
        // from its corners, and the middle of each edge from the line between them.
        const geo = mesher.meshGroup(one, nb, [0, 1, 2, 3, 4, 5], { min: 0, max: 20 }, null, true);
        const P = geo.positions, T = geo.tints, c = [8.5, 10.5, 8.5];
        let near = Infinity, far = 0;
        for (let i = 0; i < P.length / 3; i++) {
            if (!leafLayers.has(Math.round(T[i * 4 + 3]))) continue;
            const d = Math.hypot(P[i * 3] - c[0], P[i * 3 + 1] - c[1], P[i * 3 + 2] - c[2]);
            near = Math.min(near, d); far = Math.max(far, d);
        }
        check('… and round: one block alone is drawn within a fifth of a sphere, not a cube (a cube is 0.5 to 0.87)',
            far / near < 1.2 && far <= 0.6, `${near.toFixed(3)} … ${far.toFixed(3)}`);
    }
    // Round wood faces outward everywhere — the cylinders, the balls where a
    // branch forks, and the half balls where it turns or ends, which face away
    // from the branch they end — and stays inside its own blocks.
    {
        const woodIds = new Set(['OAK_BRANCH_1', 'OAK_BRANCH_2', 'OAK_BRANCH_3', 'OAK_BRANCH_5', 'OAK_BRANCH_6', 'WOOD'].map(n => def(n).id));
        const woodLayers = new Set();
        for (const id of woodIds) for (const k of ['top', 'side', 'bottom']) woodLayers.add(faceMap[id]?.[k]);
        const v = new Uint16Array(CHUNK_VOLUME);
        const put = (x, y, z, n) => { v[x + y * SY + z * SZ] = def(n).id; };
        // Tips toward every direction, an elbow each way round, a fork, a cross, a thick bend.
        put(8, 10, 8, 'OAK_BRANCH_3');
        for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) put(8 + dx, 10 + dy, 8 + dz, 'OAK_BRANCH_2');
        put(3, 5, 3, 'OAK_BRANCH_5'); put(4, 5, 3, 'OAK_BRANCH_5'); put(4, 6, 3, 'OAK_BRANCH_5'); put(4, 7, 3, 'OAK_BRANCH_5'); put(5, 7, 3, 'OAK_BRANCH_1');
        put(12, 4, 12, 'WOOD'); put(12, 5, 12, 'WOOD'); put(13, 5, 12, 'OAK_BRANCH_6'); put(12, 5, 13, 'OAK_BRANCH_6'); put(13, 5, 13, 'OAK_BRANCH_1');
        put(3, 14, 12, 'OAK_BRANCH_1'); put(3, 15, 12, 'OAK_BRANCH_1'); put(3, 15, 11, 'OAK_BRANCH_1');
        const geo = mesher.meshGroup(v, nb, [0, 1, 2, 3, 4, 5], { min: 0, max: 20 }, null, true);
        const P = geo.positions, N = geo.normals, T = geo.tints, I = geo.indices;
        let tris = 0, inward = 0, out = 0;
        for (let t = 0; t < I.length; t += 3) {
            const [a, b, c] = [I[t], I[t + 1], I[t + 2]];
            if (!woodLayers.has(Math.round(T[a * 4 + 3]))) continue;
            const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
            const wx = P[c * 3] - P[a * 3], wy = P[c * 3 + 1] - P[a * 3 + 1], wz = P[c * 3 + 2] - P[a * 3 + 2];
            const gx = uy * wz - uz * wy, gy = uz * wx - ux * wz, gz = ux * wy - uy * wx;
            if (Math.hypot(gx, gy, gz) < 1e-9) continue;      // a pole's sliver
            tris++;
            const nx = N[a * 4] + N[b * 4] + N[c * 4], ny = N[a * 4 + 1] + N[b * 4 + 1] + N[c * 4 + 1], nz = N[a * 4 + 2] + N[b * 4 + 2] + N[c * 4 + 2];
            if (gx * nx + gy * ny + gz * nz <= 0) inward++;
            for (const i of [a, b, c]) {
                const cell = [Math.floor(P[i * 3] - 1e-4), Math.floor(P[i * 3 + 1] - 1e-4), Math.floor(P[i * 3 + 2] - 1e-4)];
                const cell2 = [Math.floor(P[i * 3] + 1e-4), Math.floor(P[i * 3 + 1] + 1e-4), Math.floor(P[i * 3 + 2] + 1e-4)];
                const idAt = (q) => (q[0] < 0 || q[0] > 15 || q[2] < 0 || q[2] > 15 || q[1] < 0) ? 0 : v[q[0] + q[1] * SY + q[2] * SZ];
                if (!woodIds.has(idAt(cell)) && !woodIds.has(idAt(cell2))) out++;
            }
        }
        check('round wood faces outward — straight, bent, tapering, rounded off and cut — inside its blocks',
            tris > 200 && inward === 0 && out === 0, `${tris} tris, ${inward} facing in, ${out} corners outside`);
    }
    // The pieces of a tree run on into each other (the user, 2026-12-04: "When
    // logs are connected, their mesh should blend smoothly"): at every face
    // between two pieces of wood, the corners of both lie on one outline —
    // neither piece is thicker there, nor turned — and where they share a
    // corner they share its normal, so the shading runs on across the face.
    {
        const woodLayers = new Set();
        const isWood = (id) => reg.get(id)?.model === 'branch';
        for (const b of blocks) if (b.model === 'branch') for (const k of ['top', 'side', 'bottom']) woodLayers.add(faceMap[b.id]?.[k]);
        let faces = 0, off = 0, bent = 0, worst = 0, trees = 0;
        for (const t of ['oak_tree', 'large_oak_tree', 'birch_tree', 'acacia_tree', 'swamp_tree', 'cherry_tree', 'dark_oak_tree']) for (const seed of [3, 11]) {
            const v = new Uint16Array(CHUNK_VOLUME);
            const list = treeBlocks(t, reg, seed * 7919);
            for (let k = 0; k < list.length; k += 5) {
                const x = 8 + list[k], y = 4 + list[k + 1], z = 8 + list[k + 2];
                if (x < 0 || x > 15 || z < 0 || z > 15 || !isWood(list[k + 3])) continue;
                v[x + y * SY + z * SZ] = list[k + 3];
            }
            trees++;
            const geo = mesher.meshGroup(v, nb, [0, 1, 2, 3, 4, 5], { min: 0, max: 40 }, null, true);
            const P = geo.positions, N = geo.normals, T = geo.tints;
            // The wood's vertices on each face between two voxels of wood: by the face (its axis and middle).
            const groups = new Map();
            for (let i = 0; i < P.length / 3; i++) {
                if (!woodLayers.has(Math.round(T[i * 4 + 3]))) continue;
                const p = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
                for (let ax = 0; ax < 3; ax++) {
                    const w = Math.round(p[ax]);
                    if (Math.abs(p[ax] - w) > 1e-4) continue;
                    const o1 = (ax + 1) % 3, o2 = (ax + 2) % 3;
                    const c1 = Math.floor(p[o1]) + 0.5, c2 = Math.floor(p[o2]) + 0.5;
                    if (Math.abs(p[o1] - c1) >= 0.5 - 1e-4 || Math.abs(p[o2] - c2) >= 0.5 - 1e-4) continue;
                    const cell = [0, 0, 0]; cell[o1] = c1 - 0.5; cell[o2] = c2 - 0.5;
                    const lo = [...cell], hi = [...cell]; lo[ax] = w - 1; hi[ax] = w;
                    const id = (q) => (q[1] < 0 || q[0] < 0 || q[0] > 15 || q[2] < 0 || q[2] > 15) ? 0 : v[q[0] + q[1] * SY + q[2] * SZ];
                    if (!isWood(id(lo)) || !isWood(id(hi))) continue;
                    // (A square of trunks is one big log, whose ends are flat: what stands on one meets that.)
                    if (ax === 1 && [lo, hi].some(q => mesher._logSquare(q[0], q[1], q[2]) >= 0)) continue;
                    const key = `${ax},${w},${c1},${c2}`;
                    if (!groups.has(key)) groups.set(key, []);
                    groups.get(key).push([p[o1] - c1, p[o2] - c2, i]);
                }
            }
            for (const pts of groups.values()) {
                faces++;
                // Every corner on the outline round them all (none inside it).
                const hull = convexHull(pts.map(q => [q[0], q[1]]));
                for (const q of pts) {
                    let d = Infinity;
                    for (let h = 0; h < hull.length; h++) d = Math.min(d, segDist(q, hull[h], hull[(h + 1) % hull.length]));
                    if (d > 1e-3) { off++; worst = Math.max(worst, d); }
                }
                // A corner both share: one normal (as bytes, within a few degrees).
                for (let a = 0; a < pts.length; a++) for (let b = a + 1; b < pts.length; b++) {
                    if (Math.hypot(pts[a][0] - pts[b][0], pts[a][1] - pts[b][1]) > 1e-4) continue;
                    const i = pts[a][2], j = pts[b][2];
                    const na = [N[i * 4], N[i * 4 + 1], N[i * 4 + 2]], nbv = [N[j * 4], N[j * 4 + 1], N[j * 4 + 2]];
                    const cos = (na[0] * nbv[0] + na[1] * nbv[1] + na[2] * nbv[2]) / (Math.hypot(...na) * Math.hypot(...nbv));
                    if (cos < Math.cos(12 * Math.PI / 180)) bent++;
                }
            }
        }
        check('a tree\'s wood is one surface across every face where two pieces meet: on one outline, one normal at each shared corner',
            trees >= 14 && faces > 200 && off === 0 && bent === 0, `${faces} faces, ${off} corners off the outline (worst ${worst.toFixed(4)}), ${bent} corners with two normals`);
    }
    const sprigs = blocks.filter(b => b.leaves).map(b => b.tuftTexture).filter(Boolean);
    check('every kind of leaves has a sprig texture of its own', sprigs.length >= 8 && new Set(sprigs).size === sprigs.length &&
        sprigs.every(f => fs.existsSync(path.join(ROOT, 'data', 'textures', 'blocks', f))), `${sprigs.length} sprigs`);
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
