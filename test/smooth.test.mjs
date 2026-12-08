// Smooth-terrain invariants: voxel bounds, watertightness (including across
// chunk edges and corners), collision matching the rendered surface, the
// Mesh/Solid interaction rules, the shape of the smoothing itself, the user's
// four rules (SmoothShape.js: inside its own block; always shows; smooth; only
// its neighbours) on random ground, and water carried over a shore.
import { GreedyMesher }  from '../src/scripts/workers/GreedyMesher.js';
import { SmoothMesher }  from '../src/scripts/workers/SmoothMesher.js';
import { BlockRegistry } from '../src/scripts/engine/BlockRegistry.js';
import { WorldState }    from '../src/scripts/engine/WorldState.js';
import { PlayerPhysics, PLAYER_HALF_W } from '../src/scripts/engine/PlayerPhysics.js';
import { raycast }       from '../src/scripts/engine/Raycast.js';
import {
    ChunkData, CHUNK_SIZE, CHUNK_SIZE_Y, CHUNK_VOLUME, WORLD_MIN_Y, voxelIndex,
} from '../src/scripts/engine/ChunkData.js';
import {
    SmoothTerrain, SmoothField, buildKindTable, describeVoxel, newShape, surfaceGrid, gridHeightAt, halfHeight, gridExtent,
    KIND_EMPTY, KIND_CUBE, KIND_MESH, SMOOTH_REACH, SMOOTH_SAMPLES, SMOOTH_CREST, SMOOTH_KNOB, GENTLE_DEFAULT, GENTLE_MAX, SLOPE_SEEK, SMOOTH_EDIT_REACH,
    SMOOTH_DEEP,
} from '../src/scripts/engine/SmoothShape.js';

const AIR = 0, GRASS = 1, DIRT = 2, STONE = 3, WATER = 5, GLASS = 28, BRICKS = 27;

const reg = new BlockRegistry();
reg.register({ id: AIR,    name: 'AIR',    terrainType: 'solid', transparent: true, noCollision: true });
reg.register({ id: GRASS,  name: 'GRASS',  terrainType: 'mesh' });
reg.register({ id: DIRT,   name: 'DIRT',   terrainType: 'mesh' });
reg.register({ id: STONE,  name: 'STONE',  terrainType: 'mesh' });
reg.register({ id: WATER,  name: 'WATER',  terrainType: 'solid', transparent: true, liquid: true, noCollision: true });
reg.register({ id: BRICKS, name: 'BRICKS', terrainType: 'solid' });
// Blended, like ice, so it is in the transparent mesh: the checks below are of
// the ground's own surface. (A cutout — real glass, leaves — is drawn with the
// opaque blocks, and the ground behind it is drawn too.)
reg.register({ id: GLASS,  name: 'GLASS',  terrainType: 'solid', transparent: true, render: 'translucent' });

const faceMap = { 1: { top: 1, side: 2, bottom: 0 }, 2: { top: 0, side: 0, bottom: 0 } };
const greedy  = new GreedyMesher(reg, faceMap);
const smooth  = new SmoothMesher(reg, greedy);

let failures = 0;
function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
    if (!ok) failures++;
}

// Deterministic PRNG so failures reproduce.
let _seed = 12345;
function rand() {
    _seed = (_seed * 1664525 + 1013904223) >>> 0;
    return _seed / 4294967296;
}

// ── World construction ───────────────────────────────────────────────────────

const BASE_Y = 100;   // local Y of the island's underside

/** Floating island over a 2×2 block of chunks, crossing the shared corner. */
function islandBlock(x, y, z) {
    const dx = x - 16, dz = z - 16;
    const r  = Math.sqrt(dx * dx + dz * dz);
    if (r > 11) return AIR;
    // Steps along x = 16 and z = 16 put slopes right on the chunk seams and on
    // the shared corner, where the diagonal chunk's column decides the shape.
    const top = BASE_Y + 2 + Math.round(3 * Math.sin(x * 0.7) * Math.cos(z * 0.5) + (11 - r) * 0.5)
              + (x < 16 ? 1 : 0) + (z < 16 ? 1 : 0);
    if (y < BASE_Y || y > top) {
        // A little pond on top, and a floating fragment above.
        if (y === top + 1 && r > 4 && r < 6) return WATER;
        if (y === top + 4 && Math.abs(dx - 3) <= 1 && Math.abs(dz + 2) <= 1) return DIRT;
        return AIR;
    }
    if (y === top) {
        if (Math.abs(dx - 5) <= 0 && Math.abs(dz) <= 1) return BRICKS;   // Solid in the surface
        if (dx === -4 && dz === 3) return GLASS;
        return GRASS;
    }
    if (y >= top - 2) return DIRT;
    return STONE;
}

function makeChunk(cx, cz, fn) {
    const v = new Uint16Array(CHUNK_VOLUME);
    for (let lz = 0; lz < CHUNK_SIZE; lz++)
        for (let ly = BASE_Y - 2; ly < BASE_Y + 30; ly++)
            for (let lx = 0; lx < CHUNK_SIZE; lx++)
                v[voxelIndex(lx, ly, lz)] = fn(cx * CHUNK_SIZE + lx, ly, cz * CHUNK_SIZE + lz);
    return v;
}

function filledRange(v) {
    let min = CHUNK_SIZE_Y, max = -1;
    for (let i = 0; i < v.length; i++) if (v[i] !== 0) {
        const ly = ((i / CHUNK_SIZE) | 0) % CHUNK_SIZE_Y;
        if (ly < min) min = ly;
        if (ly > max) max = ly;
    }
    return max < 0 ? { min: 0, max: 0 } : { min, max };
}

// Chunks -1..2 on both axes: the island's four plus a ring of empty ones, so
// every meshed chunk has real neighbours rather than the solid sentinel.
const chunks = new Map();
for (let cx = -1; cx <= 2; cx++)
    for (let cz = -1; cz <= 2; cz++)
        chunks.set(`${cx},${cz}`, makeChunk(cx, cz, islandBlock));

function meshChunk(cx, cz, faces = [0, 1, 2, 3, 4, 5]) {
    const v = chunks.get(`${cx},${cz}`);
    const nb = {
        '1,0':  chunks.get(`${cx + 1},${cz}`), '-1,0': chunks.get(`${cx - 1},${cz}`),
        '0,1':  chunks.get(`${cx},${cz + 1}`), '0,-1': chunks.get(`${cx},${cz - 1}`),
    };
    const corners = {};
    for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const c = chunks.get(`${cx + dx},${cz + dz}`);
        if (c) corners[`${dx},${dz}`] = c;
    }
    const yRange = filledRange(v);
    const ctx = smooth.prepare(v, nb, corners, yRange);
    return greedy.meshGroup(v, nb, faces, yRange, ctx);
}

/** Opaque triangles in world-block coordinates (local Y), as flat [x,y,z]*3 arrays. */
function soup(geo, ox, oz, out = []) {
    const p = geo.positions, idx = geo.indices;
    for (let i = 0; i < idx.length; i += 3) {
        const tri = [];
        for (let k = 0; k < 3; k++) {
            const j = idx[i + k] * 3;
            tri.push(p[j] + ox, p[j + 1], p[j + 2] + oz);
        }
        out.push(tri);
    }
    return out;
}

// Segment/triangle intersection (Möller–Trumbore); returns t in (0,1) or -1.
function segHit(o, d, tri) {
    const e1x = tri[3] - tri[0], e1y = tri[4] - tri[1], e1z = tri[5] - tri[2];
    const e2x = tri[6] - tri[0], e2y = tri[7] - tri[1], e2z = tri[8] - tri[2];
    const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-12) return -1;
    const inv = 1 / det;
    const tx = o[0] - tri[0], ty = o[1] - tri[1], tz = o[2] - tri[2];
    const u = (tx * px + ty * py + tz * pz) * inv;
    if (u < 0 || u > 1) return -1;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
    if (v < 0 || u + v > 1) return -1;
    const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
    return t > 0 && t < 1 ? t : -1;
}

// ── 1. Every smooth triangle stays inside its own block (rule 1) ────────────
// A triangle is over one block's footprint and within one level: the top of
// the voxel it belongs to and its bottom — or, on steep ground, coming down
// through the ground of its own column under that (SmoothShape, "Steep
// ground"), never above it.

/**
 * Count the triangles that leave the block they are drawn in. Ground on a
 * slope that climbs in x and z at once may reach half a block over or under
 * its block (SmoothShape, "Half corners"): a triangle out of one level is
 * let off if it is within half a block of a level whose ground has a half
 * corner at a corner of its column — `fn`, the world, says which. And a top
 * on steep ground comes down through its own column, as far as its lowest
 * corner: a triangle between that and the top of the top's block is let off.
 */
function outOfBounds(tris, fn = null) {
    let bad = 0;
    const kt = fn && buildKindTable(reg), f = fn && new SmoothField(kt, fn, false), ff = fn && new SmoothField(kt, fn, true);
    const halfNear = (X, Z, y) => [0, 1, 2, 3].some(i => f.half(X + [0, 1, 1, 0][i], y, Z + [0, 0, 1, 1][i]) !== 0 ||
                                                          ff.half(X + [0, 1, 1, 0][i], -1 - y, Z + [0, 0, 1, 1][i]) !== 0);
    const dipNear = (X, Z, lo, hi) => {
        for (let ty = Math.floor(lo); ty <= Math.ceil(hi) + 2; ty++) {
            if (kt[fn(X, ty, Z)] !== KIND_MESH || kt[fn(X, ty + 1, Z)] !== KIND_EMPTY) continue;
            let m = 0, M = 1;      // (a half corner may stand over the block: 1.5)
            for (let i = 0; i < 4; i++) { const v = f.corner(X + [0, 1, 1, 0][i], ty, Z + [0, 0, 1, 1][i], true); m = Math.min(m, v); M = Math.max(M, v); }
            if (m < 0 && lo >= ty + m - 1e-9 && hi <= ty + M + 1e-9) return true;
        }
        return false;
    };
    for (const tri of tris) {
        const e = 1e-9;
        const cxl = Math.floor((tri[0] + tri[3] + tri[6]) / 3), czl = Math.floor((tri[2] + tri[5] + tri[8]) / 3);
        let out = false;
        for (let k = 0; k < 9; k += 3) {
            if (tri[k] < cxl - e || tri[k] > cxl + 1 + e || tri[k + 2] < czl - e || tri[k + 2] > czl + 1 + e) out = true;
        }
        const lo = Math.min(tri[1], tri[4], tri[7]), hi = Math.max(tri[1], tri[4], tri[7]);
        const cyl = Math.ceil(hi - e) - 1;
        if (!out && lo < cyl - e) {
            // Out of one level: within half a block of a level with a half corner?
            let ok = false;
            if (f) for (let y = Math.floor(lo) - 1; y <= Math.ceil(hi) && !ok; y++) {
                if (lo >= y - 0.5 - e && hi <= y + 1.5 + e && halfNear(cxl, czl, y)) ok = true;
            }
            if (f && !ok && dipNear(cxl, czl, lo, hi)) ok = true;
            out = !ok;
            if (out && process.env.DEBUG_OOB) console.log('  outside', tri.map(v => +v.toFixed(3)).join(' '));
        }
        if (out) bad++;
    }
    return bad;
}

/**
 * Is every corner and sample of voxel (x, y, z)'s top and bottom within its
 * block — or, at a half corner (and only there), as far as that reaches; or,
 * at a corner where steep ground meets (and only a top, and only there), down
 * to where it meets, never more than SMOOTH_DEEP − 1 blocks under its block?
 */
function shapeInBounds(f, ff, x, y, z, s) {
    const e = 1e-9;
    const range = (field, fy, c) => {
        let lo = 0, hi = 1;
        for (let i = 0; i < 4; i++) {
            const v = c[i];
            if (v >= 0 && v <= 1) continue;
            const X = x + [0, 1, 1, 0][i], Z = z + [0, 0, 1, 1][i];
            const h = field.half(X, fy, Z);
            const steep = field === f && v < 0 && v >= 1 - SMOOTH_DEEP && f.steep(X, fy, Z) && f.dip(X, fy, Z) - fy === v;
            if (!steep && (h === 0 || halfHeight(h) !== v)) return null;
            lo = Math.min(lo, v); hi = Math.max(hi, v);
        }
        return [lo, hi];
    };
    const rt = range(f, y, s.top.c), rb = range(ff, -1 - y, s.bot.c);
    if (!rt || !rb) return false;
    const t = surfaceGrid(s.top, false).h, b = surfaceGrid(s.bot, true).h;
    return t.every(h => h >= rt[0] - e && h <= rt[1] + e) && b.every(h => h >= 1 - rb[1] - e && h <= 1 - rb[0] + e);
}

{
    let tris = 0, bad = 0;
    for (const [cx, cz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        // No greedy faces: the output is the smooth pass alone.
        const list = soup(meshChunk(cx, cz, []), cx * CHUNK_SIZE, cz * CHUNK_SIZE);
        tris += list.length;
        bad  += outOfBounds(list, islandBlock);
    }
    check('smooth triangles never leave their own block', tris > 0 && bad === 0, `${tris} tris, ${bad} outside`);

    // The same from the shapes: every corner, every sample of the top and the
    // bottom of every voxel is between the bottom of its block and the top.
    const kt = buildKindTable(reg);
    const f = new SmoothField(kt, islandBlock, false), ff = new SmoothField(kt, islandBlock, true);
    const s = newShape();
    let shaped = 0, wrong = 0;
    for (let x = 4; x < 28; x++) for (let z = 4; z < 28; z++) for (let y = BASE_Y - 1; y < BASE_Y + 16; y++) {
        if (kt[islandBlock(x, y, z)] !== KIND_MESH || !describeVoxel(f, ff, x, y, z, s)) continue;
        shaped++;
        if (!shapeInBounds(f, ff, x, y, z, s)) wrong++;
    }
    check('no surface leaves its own block', shaped > 100 && wrong === 0, `${shaped} shaped voxels, ${wrong} outside`);
}

// ── 2. Watertight across chunk edges and the shared corner ──────────────────

const allTris = [];
for (const [cx, cz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    soup(meshChunk(cx, cz), cx * CHUNK_SIZE, cz * CHUNK_SIZE, allTris);
}

{
    // Any segment between two points outside a closed surface crosses it an even
    // number of times. A hole or a crack along a seam shows up as odd.
    let odd = 0;
    const RAYS = 2400;
    for (let r = 0; r < RAYS; r++) {
        // A third of the rays are aimed at the shared chunk corner (16, 16).
        const focus = r % 3 === 0;
        const span = focus ? 4 : 40, off = focus ? 14 : -4;
        const a = [rand() * span + off, BASE_Y - 6, rand() * span + off];
        const b = [rand() * span + off, BASE_Y + 30, rand() * span + off];
        // Mix in horizontal rays, which cross the side walls and chunk seams.
        if (r % 3 === 1) { a[1] = BASE_Y + rand() * 14; b[1] = BASE_Y + rand() * 14; a[0] = -6; b[0] = 38; }
        const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        let n = 0;
        for (const tri of allTris) if (segHit(a, d, tri) >= 0) n++;
        if (n % 2) odd++;
    }
    check('surface is closed across chunk seams and corners', odd === 0,
          `${odd} of ${RAYS} rays crossed an odd number of times (${allTris.length} tris)`);
}

// ── 3. Collision matches the rendered surface ───────────────────────────────

const world = new WorldState();
for (const [key, v] of chunks) {
    const [cx, cz] = key.split(',').map(Number);
    const c = new ChunkData(cx, cz);
    c.loadVoxels(v);
    c.generated = true;
    world.setChunk(cx, cz, c);
}
const terrain = new SmoothTerrain(world, reg);
const kindTable = buildKindTable(reg);

/**
 * Height (local Y) of the first surface the collider has in column (x, z),
 * scanning down from local Y `fromY`. Deformed Mesh voxels report the higher of
 * their two surfaces at that point, which is what a ray from above meets first
 * (the two coincide where a floating sheet thins to nothing at its rim).
 */
function colliderTop(x, z, fromY) {
    const bx = Math.floor(x), bz = Math.floor(z);
    for (let ly = fromY; ly > fromY - 60; ly--) {
        const wy = ly + WORLD_MIN_Y;
        const id = world.getBlock(bx, wy, bz);
        if (id === 0 || reg.isNoCollision(id)) continue;
        if (!terrain.isMesh(id)) return ly + 1;
        const sh = terrain.shapeAt(bx, wy, bz);
        if (!sh) return ly + 1;
        const top = gridHeightAt(sh.top, x - bx, z - bz), bot = gridHeightAt(sh.bot, x - bx, z - bz);
        // Where the ground leans, the surface here may be below this voxel: in
        // the next one down, whose shape is cut to it.
        if (top < bot - 1e-9) continue;
        return ly + Math.max(top, bot);
    }
    return NaN;
}

{
    let samples = 0, mismatch = 0, worst = 0;
    for (let i = 0; i < 600; i++) {
        const x = 6 + rand() * 20, z = 6 + rand() * 20;
        const o = [x, BASE_Y + 40, z], d = [0, -60, 0];
        let best = -1;
        for (const tri of allTris) {
            const t = segHit(o, d, tri);
            if (t >= 0 && (best < 0 || t < best)) best = t;
        }
        if (best < 0) continue;
        const h = o[1] + d[1] * best;
        // Under a see-through Solid block (glass) the first *opaque* hit is the
        // ground beneath it, while the glass itself is rightly solid.
        const above = world.getBlock(Math.floor(x), Math.floor(h + 0.003 + WORLD_MIN_Y), Math.floor(z));
        if (above !== 0 && reg.isTransparent(above) && !reg.isNoCollision(above)) continue;
        samples++;
        const err = Math.abs(colliderTop(x, z, BASE_Y + 39) - h);
        worst = Math.max(worst, err);
        if (!(err < 1e-5)) {
            mismatch++;
            if (process.env.DEBUG_SMOOTH) console.log('  mismatch at', x.toFixed(4), z.toFixed(4), 'rendered', h.toFixed(5), 'collider', colliderTop(x, z, BASE_Y + 39));
        }
    }
    check('collision surface equals rendered surface', samples > 200 && mismatch === 0,
          `${samples} samples, ${mismatch} mismatched, worst ${worst.toExponential(1)}`);
}

{
    // Every smooth triangle is wound to face out of the solid: just in front of
    // it is empty, just behind it is filled. An inverted strip or patch would
    // show up dark (back-face) or vanish (culled) in the game.
    const occupied = (lx, ly, lz) => {
        const wy = ly + WORLD_MIN_Y;
        const id = world.getBlock(Math.floor(lx), Math.floor(wy), Math.floor(lz));
        if (terrain.isMesh(id)) return terrain.pointInMesh(lx, wy, lz);
        return id !== 0 && reg.isSolid(id);   // opaque cubes only; glass/water count as open
    };
    let checked = 0, inverted = 0;
    for (const [cx, cz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        for (const t of soup(meshChunk(cx, cz, []), cx * CHUNK_SIZE, cz * CHUNK_SIZE)) {
            const e1 = [t[3] - t[0], t[4] - t[1], t[5] - t[2]], e2 = [t[6] - t[0], t[7] - t[1], t[8] - t[2]];
            const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
            const len = Math.hypot(n[0], n[1], n[2]);
            if (len < 1e-6) continue;
            const c = [(t[0] + t[3] + t[6]) / 3, (t[1] + t[4] + t[7]) / 3, (t[2] + t[5] + t[8]) / 3];
            const k = 1e-3 / len;
            const front = occupied(c[0] + n[0] * k, c[1] + n[1] * k, c[2] + n[2] * k);
            const back  = occupied(c[0] - n[0] * k, c[1] - n[1] * k, c[2] - n[2] * k);
            checked++;
            if (front && !back) inverted++;
        }
    }
    check('every smooth triangle faces out of the solid', checked > 1000 && inverted === 0,
          `${checked} triangles, ${inverted} inverted`);
}

{
    // A player-sized box settled onto the terrain by the same binary search the
    // physics uses must come to rest on the highest rendered point under its
    // footprint (sampled densely from the actual triangles).
    const HW = 0.3, H = 1.8;
    const blocked = (x, z, yLocal) => {
        const y0 = yLocal + WORLD_MIN_Y, y1 = y0 + H - 0.001;
        const x0 = x - HW, x1 = x + HW - 0.001, z0 = z - HW, z1 = z + HW - 0.001;
        for (let bx = Math.floor(x0); bx <= Math.floor(x1); bx++)
            for (let bz = Math.floor(z0); bz <= Math.floor(z1); bz++)
                // (As the physics does, a level over and under the box too:
                // ground on a slope climbing in x and z at once leaves its block.)
                for (let by = Math.floor(y0) - 1; by <= Math.floor(y1) + 1; by++) {
                    const id = world.getBlock(bx, by, bz);
                    if (id === 0 || reg.isNoCollision(id)) continue;
                    if (terrain.isMesh(id)) { if (terrain.cellBlocks(bx, by, bz, x0, y0, z0, x1, y1, z1)) return true; continue; }
                    if (by >= Math.floor(y0) && by <= Math.floor(y1)) return true;
                }
        return false;
    };
    let ok = 0, bad = 0, worst = 0;
    for (let i = 0; i < 150; i++) {
        const x = 8 + rand() * 16, z = 8 + rand() * 16;
        const near = allTris.filter(t =>
            Math.max(t[0], t[3], t[6]) >= x - HW && Math.min(t[0], t[3], t[6]) <= x + HW &&
            Math.max(t[2], t[5], t[8]) >= z - HW && Math.min(t[2], t[5], t[8]) <= z + HW);
        let top = -Infinity;
        const N = 30;
        for (let a = 0; a <= N; a++) for (let c = 0; c <= N; c++) {
            const o = [x - HW + (2 * HW - 0.001) * a / N, BASE_Y + 40, z - HW + (2 * HW - 0.001) * c / N];
            const d = [0, -60, 0];
            let best = -1;
            for (const tri of near) {
                const t = segHit(o, d, tri);
                if (t >= 0 && (best < 0 || t < best)) best = t;
            }
            if (best >= 0) top = Math.max(top, o[1] + d[1] * best);
        }
        if (top === -Infinity) continue;
        let lo = top - 0.5, hi = top + 0.6;
        if (!blocked(x, z, lo) || blocked(x, z, hi)) continue;   // headroom under the fragment
        for (let k = 0; k < 20; k++) {
            const mid = (lo + hi) / 2;
            if (blocked(x, z, mid)) lo = mid; else hi = mid;
        }
        const err = hi - top;
        worst = Math.max(worst, Math.abs(err));
        // Dense sampling can only under-estimate the true maximum, by at most
        // grid spacing × steepest rendered slope (0.02 × ~3, on a ridge hump).
        if (err < -1e-3 || err > 0.07) bad++; else ok++;
    }
    check('player box rests on the rendered surface', ok > 80 && bad === 0,
          `${ok} ok, ${bad} off, worst |error| ${worst.toFixed(4)}`);
}

// ── 4. Mesh / Solid interaction ─────────────────────────────────────────────

/** Shape of the voxel at (x, y, z) in a world defined by fn, or null if it is a full cube. */
function shapeIn(fn, x, y, z) {
    const s = newShape();
    const field = new SmoothField(kindTable, fn, false), flipped = new SmoothField(kindTable, fn, true);
    return describeVoxel(field, flipped, x, y, z, s) ? s : null;
}
const topOf    = (s) => [...s.top.c];
const bottomOf = (s) => [...s.bot.c].map(c => 1 - c);   // bot is described upside down

/** Rendered top height of the voxel at (x, y, z) at (u, v) in a world defined by fn (1 for a full cube). */
function topAt(fn, x, y, z, u, v) {
    const s = shapeIn(fn, x, y, z);
    return s ? gridHeightAt(surfaceGrid(s.top, false), u, v) : 1;
}

{
    // A single Mesh block on flat ground keeps some volume: a low round swell
    // peaking SMOOTH_CREST over the ground, rather than collapsing when every
    // corner drops — or jolting a whole block out of the ground.
    const lone = (x, y, z) => y < 0 ? DIRT : (x === 0 && y === 0 && z === 0 ? GRASS : AIR);
    const s = shapeIn(lone, 0, 0, 0);
    const g = s && surfaceGrid(s.top, false);
    const peak = g ? gridHeightAt(g, 0.5, 0.5) : 0;
    const rim  = g ? Math.max(...[0, 0.25, 0.5, 0.75, 1].flatMap(t =>
        [gridHeightAt(g, t, 0), gridHeightAt(g, t, 1), gridHeightAt(g, 0, t), gridHeightAt(g, 1, t)])) : 1;
    check('an isolated placed Mesh block becomes a low round swell', s && s.top.crest && peak === SMOOTH_CREST && rim === 0,
          s ? `corners ${topOf(s)}, peak ${peak}, rim ${rim}` : 'shape was full');
    check('… subtle, but there', SMOOTH_CREST >= 0.15 && SMOOTH_CREST <= 0.4, `it rises ${SMOOTH_CREST} of a block`);

    // A lone block in the air (nothing above, below or beside it) is a lens:
    // its top and its bottom each rise a crest's height off the middle of the
    // block, and do not meet.
    const floating = (x, y, z) => (x === 0 && y === 0 && z === 0 ? GRASS : AIR);
    const f = shapeIn(floating, 0, 0, 0);
    const up = f ? gridHeightAt(surfaceGrid(f.top, false), 0.5, 0.5) : 0;
    const down = f ? gridHeightAt(surfaceGrid(f.bot, true), 0.5, 0.5) : 0;
    check('a lone block in the air is a lens a crest thick each way', f && Math.abs(up - (0.5 + SMOOTH_CREST)) < 1e-9 && Math.abs(down - (0.5 - SMOOTH_CREST)) < 1e-9,
          f ? `top ${up.toFixed(3)}, bottom ${down.toFixed(3)}` : 'shape was full');
}

{
    // Grass slope ending against a Solid block: the shared edge is pinned full
    // so the terrain meets the cube's flat face flush.
    // A one-deep grass strip along X (z = 0 only), so its far corners are free to drop.
    const f = (x, y, z) => y < 0 ? DIRT : y > 0 ? AIR : x === 1 ? BRICKS : x <= 0 && x >= -3 && z === 0 ? GRASS : AIR;
    const s = shapeIn(f, 0, 0, 0);
    // Corners 1 and 2 are on the x=1 face, shared with the brick.
    const t = s && topOf(s), b = s && bottomOf(s);
    check('Mesh meets a Solid neighbour flush', s && t[1] === 1 && t[2] === 1 && b[1] === 0 && b[2] === 0,
          s ? `t=${t} b=${b}` : 'full');

    // Remove the brick: the same voxel now slopes down on that side.
    const g = (x, y, z) => (x === 1 && y === 0 ? AIR : f(x, y, z));
    const s2 = shapeIn(g, 0, 0, 0);
    check('removing the Solid block lets the terrain slope again', s2 && s2.top.c[1] < 1 && s2.top.c[2] < 1,
          s2 ? `t=${topOf(s2)}` : 'full');
}

{
    // Solid blocks never deform, whatever surrounds them.
    check('Solid blocks classify as cubes', kindTable[BRICKS] === KIND_CUBE && kindTable[GLASS] === KIND_CUBE);
    // Transparent blocks cannot be declared Mesh.
    const r2 = new BlockRegistry();
    const origWarn = console.warn; console.warn = () => {};
    r2.register({ id: 9, name: 'BAD', terrainType: 'mesh', transparent: true });
    console.warn = origWarn;
    check('transparent blocks are forced Solid', r2.isMesh(9) === false);
}

{
    // Buried and flat-interior Mesh voxels are full cubes and stay in the greedy
    // pass, so flat ground is still merged into large quads.
    const flat = (x, y, z) => (y <= 0 ? GRASS : AIR);
    check('flat Mesh terrain stays cubic (greedy-merged)', shapeIn(flat, 5, 0, 5) === null);
    check('buried Mesh voxel is cubic', shapeIn(flat, 5, -3, 5) === null);
}

{
    // Ground diagonal to a Solid block, with nothing beside both, does not
    // reach for it: each of four lone blocks round a brick is a plain mound.
    const cross = (x, y, z) => y < 0 ? BRICKS : y > 0 ? AIR : x === 0 && z === 0 ? BRICKS : Math.abs(x) === 1 && Math.abs(z) === 1 ? DIRT : AIR;
    let plain = true;
    for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
        const s = shapeIn(cross, x, 0, z);
        if (!s || !s.top.crest || topOf(s).some(c => c !== 0)) plain = false;
    }
    check('ground diagonal to a Solid block does not connect to it', plain);
    // With a block beside both it does, at that corner only.
    const joined = (x, y, z) => x === 0 && z === 1 && y === 0 ? DIRT : cross(x, y, z);
    const a = shapeIn(joined, 1, 0, 1), b = shapeIn(joined, 1, 0, -1);
    check('a common neighbour joins them', a && topOf(a).filter(c => c === 1).length >= 1 && b && topOf(b).every(c => c === 0),
          `joined ${a ? topOf(a) : 'cube'}, the far one ${b ? topOf(b) : 'cube'}`);
}

// ── 5. The shape of the smoothing ───────────────────────────────────────────

{
    // An L-shaped plateau: the inside corner drops with the rest of the edge
    // instead of standing up as a vertical triangle (a sawtooth on diagonals).
    const ell = (x, y, z) => y < 0 ? DIRT : y === 0 && (x <= 0 || z <= 0) && x > -6 && z > -6 ? GRASS : AIR;
    const s = shapeIn(ell, 0, 0, 0);
    check('inside corners drop with the edge', s && s.top.c[2] === 0, s ? `t=${topOf(s)}` : 'full');
}

{
    // A one-wide ridge along z is one continuous rounded crest at the crest's
    // height, not a row of bumps, and ends in a rounded cap.
    const ridge = (x, y, z) => y < 0 ? DIRT : y === 0 && x === 0 && z >= -5 && z <= 5 ? GRASS : AIR;
    let minCrest = Infinity;
    for (let z = -5; z <= 5; z++) {
        for (const v of [0, 0.25, 0.5, 0.75, 1]) {
            if ((z === -5 && v < 0.5) || (z === 5 && v > 0.5)) continue;   // the caps
            minCrest = Math.min(minCrest, topAt(ridge, 0, 0, z, 0.5, v));
        }
    }
    const endCrest = topAt(ridge, 0, 0, 5, 0.5, 1);
    check('a one-wide ridge is a continuous crest', minCrest === SMOOTH_CREST && endCrest === 0,
          `lowest crest point ${minCrest}, open end ${endCrest}`);
}

// ── 5b. Thin features join up ───────────────────────────────────────────────
// Built from the shapes in the user's screenshot: a ring with no middle, and a
// plus. Every block must carry the crest, and every side two of them share must
// carry it at the crest's height, so the pieces read as one connected shape.

/** Crest heights through each block of a thin shape: its centre, and the middle of each side it shares. */
function crestCheck(name, fn, cells) {
    const has = new Set(cells.map(([x, z]) => x + ',' + z));
    let low = 1, joins = 0;
    for (const [x, z] of cells) {
        low = Math.min(low, topAt(fn, x, 0, z, 0.5, 0.5));
        for (const [dx, dz, u, v] of [[-1, 0, 0, 0.5], [1, 0, 1, 0.5], [0, -1, 0.5, 0], [0, 1, 0.5, 1]]) {
            if (!has.has((x + dx) + ',' + (z + dz))) continue;
            low = Math.min(low, topAt(fn, x, 0, z, u, v));
            joins++;
        }
    }
    check(`${name} is joined into one crest`, Math.abs(low - SMOOTH_CREST) < 1e-12 && joins > 0,
          `${cells.length} blocks, ${joins / 2} joins, lowest crest ${low.toFixed(3)}`);
}

{
    const ring = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
    const plus = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
    const shape = (cells) => {
        const has = new Set(cells.map(([x, z]) => x + ',' + z));
        return (x, y, z) => y < 0 ? DIRT : y === 0 && has.has(x + ',' + z) ? STONE : AIR;
    };
    crestCheck('a ring with no middle block', shape(ring), ring);
    crestCheck('a plus sign', shape(plus), plus);
    crestCheck('an L bend', shape([[0, 0], [1, 0], [2, 0], [2, 1], [2, 2]]), [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2]]);
    crestCheck('a T junction', shape([[0, 0], [1, 0], [2, 0], [1, 1], [1, 2]]), [[0, 0], [1, 0], [2, 0], [1, 1], [1, 2]]);

    // The plus's arms end in a rounded cap, not a cliff.
    const p = shape(plus);
    const tip = topAt(p, 1, 0, 0, 1, 0.5);
    check('a plus arm ends in a rounded cap', tip === 0, `height at the tip ${tip}`);

    // A thin arm attached to wider ground flows into it: the ground block it
    // meets carries the crest on that side too, at the same height.
    const plateau = (x, y, z) => y < 0 ? DIRT : y === 0 && ((x >= -1 && x <= 1 && z >= -1 && z <= 1) || (z === 0 && (x === 2 || x === 3))) ? DIRT : AIR;
    const armSide = topAt(plateau, 2, 0, 0, 0, 0.5), groundSide = topAt(plateau, 1, 0, 0, 1, 0.5);
    check('a thin arm flows into the ground it is attached to', armSide === SMOOTH_CREST && groundSide === SMOOTH_CREST,
          `arm side ${armSide}, ground side ${groundSide}`);
}

// A hill rising one block per block (then a plateau), along +X.
const hill = (x, y, z) => {
    const top = BASE_Y + Math.max(0, Math.min(x - 4, 8));
    return y <= top && y >= BASE_Y - 3 ? GRASS : AIR;
};
const hillWorld = new WorldState();
for (let cx = -1; cx <= 2; cx++) for (let cz = -1; cz <= 1; cz++) {
    const c = new ChunkData(cx, cz);
    c.loadVoxels(makeChunk(cx, cz, hill));
    c.generated = true;
    hillWorld.setChunk(cx, cz, c);
}
const hillTerrain = new SmoothTerrain(hillWorld, reg);

/** Rendered top-surface height (world y) of a column, read back through the collider's grids. */
function surfaceY(t, w, x, z, fromY) {
    const bx = Math.floor(x), bz = Math.floor(z);
    for (let y = fromY; y > fromY - 40; y--) {
        const id = w.getBlock(bx, y, bz);
        if (id === 0 || reg.isNoCollision(id)) continue;
        if (!t.isMesh(id)) return y + 1;
        const sh = t.shapeAt(bx, y, bz);
        if (!sh) return y + 1;
        const h = gridHeightAt(sh.top, x - bx, z - bz);
        if (h > 0) return y + h;
    }
    return NaN;
}

{
    // A staircase of one-block steps is one straight slope: slopes follow the
    // surface from one level into the next, so there is no S-bend per step.
    const top = BASE_Y + WORLD_MIN_Y + 12;
    let worst = 0;
    for (const x of [6.25, 7.5, 9.0, 10.75, 10.95]) {
        const y = surfaceY(hillTerrain, hillWorld, x, 8.5, top);
        worst = Math.max(worst, Math.abs(y - (BASE_Y + WORLD_MIN_Y + x - 4)));
    }
    check('a staircase of one-block steps renders as one straight slope', worst < 1e-9,
          `worst deviation ${worst.toExponential(2)}`);
}

{
    // A step nothing leans into — the edge of a platform too narrow for a
    // ramp (five wide) — is a shoulder across the block that ends: it leaves
    // the level ground below without a crease (its normal at the foot is
    // straight up), rounds over onto the level ground above the same way, and
    // is three quarters of the way up half way across — full, not a slope
    // that sags.
    const terrace = (x, y, z) => y <= (x >= 0 && x < 5 ? 1 : 0) ? DIRT : AIR;
    const s = shapeIn(terrace, 0, 1, 0);
    const g = s && surfaceGrid(s.top, false, true);
    const w = g ? g.us.length : 0, mid = g ? (g.vs.length >> 1) * w : 0;
    const foot = g ? g.n[(mid) * 3 + 1] : 0, topN = g ? g.n[(mid + w - 1) * 3 + 1] : 0;
    const half = g ? gridHeightAt(g, 0.5, 0.5) : 0;
    check('a terrace step meets the level ground at its foot and its top without a crease', foot > 0.9999 && topN > 0.9999,
          `normal y at the foot ${foot.toFixed(4)}, at the top ${topN.toFixed(4)}`);
    check('a terrace step stands three quarters high half way across', half > 0.75 && half < 0.8, `half way ${half.toFixed(3)}`);
}

// ── 5a. Diagonal slopes ──────────────────────────────────────────────────────
// Worlds made of plain functions, read through a collider: what it reports is
// what is drawn (checked above).

/** A collider over a world given as fn(x, y, z) → block id, y in world coordinates; `gentle`: the world's gentle-ground radius. */
function colliderFor(fn, gentle = GENTLE_DEFAULT) {
    const fake = {
        editVersion: 0,
        getChunk: () => FAKE_CHUNK,
    };
    const t = new SmoothTerrain(fake, reg, gentle);
    t._block = fn;
    return { terrain: t, world: { getBlock: fn } };
}
const FAKE_CHUNK = { generated: true };

{
    // A diagonal slope, where every step line is a zigzag: rounded off inside
    // the blocks along it — never under the bottom of a block, never over its
    // top. (That no wall shows on it is checked in section 7.)
    const diag = (x, y, z) => y <= Math.floor((x + z) / 2) ? DIRT : AIR;
    const { terrain: dt, world: dw } = colliderFor(diag);
    let outside = 0;
    for (let i = 0; i < 400; i++) {
        const x = 8 + rand() * 12, z = 8 + rand() * 12, t = Math.floor((Math.floor(x) + Math.floor(z)) / 2);
        const h = surfaceY(dt, dw, x, z, 30);
        if (h < t - 1e-9 || h > t + 1 + 1e-9) outside++;
    }
    check('a diagonal slope stays within the blocks it is made of', outside === 0, `${outside} of 400 samples outside`);

    // A slope that climbs a block in x and a block in z at once (the Solid
    // blocks buried in it, below).
    const steep = (x, y, z) => y <= x + z ? DIRT : AIR;

    // A diagonal hill standing on a built floor: nothing of the floor is
    // uncovered at its foot.
    const onFloor = (x, y, z) => y < 0 ? BRICKS : y < 12 - Math.abs(x) - Math.abs(z) ? DIRT : AIR;
    const { terrain: ft, world: fw } = colliderFor(onFloor);
    let under = 0;
    for (let x = -13; x <= 13; x += 0.25) for (let z = -13; z <= 13; z += 0.25) if (surfaceY(ft, fw, x + 0.01, z + 0.01, 16) < -1e-9) under++;
    check('no ground dips under the floor it stands on', under === 0, `${under} samples`);
    // Its peak, a lone block where the four faces meet, is a low rounded cap
    // over where they meet (rule 2): there, but no spike.
    const apex = surfaceY(ft, fw, 0.5, 0.5, 16), rim = surfaceY(ft, fw, 0.001, 0.5, 16);
    check('the peak of a diagonal hill is a low cap over where its faces meet', Math.abs(apex - rim - SMOOTH_CREST) < 1e-3,
          `apex at ${apex.toFixed(3)}, its rim ${rim.toFixed(3)}, on a hill 12 blocks high`);

    // A Solid block buried in such a slope, one block under the surface: the
    // ground over it does not come down through it (it is still there to
    // walk into), so nothing of the surface in its column is below its top.
    for (const [bx, bz] of [[6, 6], [7, 5], [5, 8]]) {
        const by = bx + bz - 1;
        const buried = (x, y, z) => x === bx && z === bz && y === by ? BRICKS : steep(x, y, z);
        const { terrain: st2, world: sw2 } = colliderFor(buried);
        let low = Infinity;
        for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) low = Math.min(low, surfaceY(st2, sw2, bx + 0.005 + i * 0.099, bz + 0.005 + j * 0.099, 40));
        check(`ground over a Solid block at ${bx},${bz} in a diagonal slope stays above it`, low >= by + 1 - 1e-9, `lowest ${low.toFixed(3)}, the block's top ${by + 1}`);
    }

    // A slope of steps along an axis, for a gentle-ground radius R: steps up
    // to R + 1 wide are one plane, from the edge of each step to the foot of
    // the next; wider ones are a ramp R + 1 wide at the edge of each step and
    // level beyond, however far off the next step is (the edge of a step is
    // never steep). Every terrace ramps whole: none dips at its middle alone.
    for (const [R, widths] of [[GENTLE_DEFAULT, [2, 3, 5, 6, 8, 12, 13, 20]], [1, [2, 3, 6]], [GENTLE_MAX, [6, 11, 12, 16]]]) {
        for (const wide of widths) {
            const steps = (x, y, z) => y <= Math.floor(x / wide) ? DIRT : AIR;
            const { terrain: at, world: aw } = colliderFor(steps, R);
            const kind = wide <= R + 1 ? 'one plane' : `a ramp ${R + 1} wide at each edge`;
            const prof = [], want = [];
            for (let i = 0; i <= 2 * wide; i++) {
                const x = 4 * wide + i / 2;
                prof.push(surfaceY(at, aw, x, 0.5 + (i % 3) * 0.2, 20) - 4);
                want.push(wide <= R + 1 ? i / (2 * wide) : Math.min(1, i / (2 * (R + 1))));
            }
            check(`radius ${R}: steps ${wide} wide along an axis are ${kind}`, prof.every((h, i) => Math.abs(h - want[i]) < 1e-6), prof.map(h => h.toFixed(2)).join(' '));
        }
    }
    // A top with an edge each way — a platform built on level ground, a
    // hilltop — keeps a level top: five wide or less, all of it (a few blocks
    // put down are as the edge rule made them); wider, its middle third at
    // least, at full height, its edges ramps no wider than a third of it.
    for (const w of [3, 5, 8, 20]) {
        const platform = (x, y, z) => y < 0 ? DIRT : y === 0 && x >= 0 && x < w && z >= 0 && z < w ? DIRT : AIR;
        const { terrain: pt2, world: pw2 } = colliderFor(platform);
        const across = [];
        for (let x = 1; x < w - 1; x += 0.5) across.push([x, surfaceY(pt2, pw2, x, Math.floor(w / 2) + 0.5, 4)]);
        const ok = across.every(([x, h]) => h <= 1 + 1e-9 && (w <= 5 || (x >= w / 3 && x <= 2 * w / 3) ? Math.abs(h - 1) < 1e-9 : true));
        check(`a top ${w} wide with an edge each way keeps ${w <= 5 ? 'all of it level' : 'a level middle'}`, ok, across.map(([, h]) => h.toFixed(2)).join(' '));
    }
    // A block put down on a wide step of such a slope further from its edge
    // than the radius, and a hole dug further than that from the foot of the
    // step up (nearer, either is one end of a plane), leave the ramp as it was
    // beyond their neighbours: neither runs on as a step does, and both are
    // looked past.
    {
        const wide = 12, base = (x, y, z) => y <= Math.floor(x / wide) ? DIRT : AIR;
        const heights = (fn) => {
            const { terrain, world } = colliderFor(fn), out = new Map();
            for (let x = 4 * wide - 3; x < 6 * wide; x++) for (let z = -6; z <= 6; z++) {
                out.set(x + ',' + z, [0.1, 0.5, 0.9].map(u => surfaceY(terrain, world, x + u, z + 0.5, 14)).join());
            }
            return out;
        };
        const before = heights(base);
        let moved = 0, edits = 0;
        for (const [ex, put] of [[4 * wide + GENTLE_DEFAULT + 2, true], [5 * wide - GENTLE_DEFAULT - 3, false], [4 * wide + 9, true]]) {
            const top = Math.floor(ex / wide);
            const edited = (x, y, z) => x === ex && z === 0 && y === (put ? top + 1 : top) ? (put ? DIRT : AIR) : base(x, y, z);
            edits++;
            for (const [k, v] of heights(edited)) {
                const [x, z] = k.split(',').map(Number);
                if (Math.abs(x - ex) <= 1 && Math.abs(z) <= 1) continue;
                if (v !== before.get(k)) moved++;
            }
        }
        check('a hole dug or a block put down on a wide step, out of the radius of a step it would pair with, reshapes only its neighbours', edits === 3 && moved === 0, `${moved} columns further off changed`);
    }
    // A diagonal slope of steps two and three wide on each axis (the step
    // lines zigzag) comes close to its plane: what is left is what rule 1
    // makes of a zigzag, a ripple of a small fraction of a block.
    for (const [c, most] of [[4, 0.15], [6, 0.1]]) {
        const slope = (x, y, z) => y <= Math.floor((x + z) / c) ? DIRT : AIR;
        const { terrain: dt2, world: dw2 } = colliderFor(slope);
        const devs = [];
        for (let x = 10; x < 22; x += 0.25) for (let z = 10; z < 22; z += 0.25) devs.push(surfaceY(dt2, dw2, x, z, 30) - (x + z) / c);
        const mean = devs.reduce((a, b) => a + b, 0) / devs.length;
        const worst = Math.max(...devs.map(d => Math.abs(d - mean)));
        check(`a diagonal slope of steps ${c / 2} wide keeps within ${most} of its plane`, worst <= most, `farthest ${worst.toFixed(3)}`);
    }
    // The edge of a plateau, and the ground round a hole dug in it, stay what
    // the edge rule makes them: nothing to lean between.
    const hole = (x, y, z) => y < 0 ? DIRT : y === 0 && !(x === 0 && z === 0) ? DIRT : AIR;
    const { terrain: ht, world: hw } = colliderFor(hole);
    const round = [[2, 0.5], [2, 2], [-1.5, 0.5], [0.5, 3]].map(([x, z]) => surfaceY(ht, hw, x, z, 4));
    check('digging a block leaves the ground beyond its rim level', round.every(h => Math.abs(h - 1) < 1e-9), round.join(' '));

    // A pocket under an overhang, diagonally below a dip in the ground: the
    // floor of the dip stays level instead of sloping into the pocket, which
    // would open a dark slot into it.
    const pocket = (x, y, z) => {
        if (y > 2) return AIR;
        if (y === 2) return x >= 0 && x <= 1 && z === 0 ? AIR : DIRT;      // the dip, one deep
        if (y === 1) return x === -1 && z === 0 ? AIR : DIRT;              // the pocket, under the ground beside it
        return DIRT;
    };
    const { terrain: kt2, world: kw2 } = colliderFor(pocket);
    const floor = [0.01, 0.5, 0.99].map(v => surfaceY(kt2, kw2, 0.01, v, 5));
    check('a dip does not open into a pocket under the ground beside it', floor.every(h => Math.abs(h - 2) < 1e-9), floor.join(' '));

    // A two-by-two standing alone is a low mound (SMOOTH_KNOB at its middle,
    // the user's word of 2026-11-26), round, and nothing of it under the ground.
    const mound = (x, y, z) => y < 0 ? DIRT : y === 0 && x >= 0 && x < 2 && z >= 0 && z < 2 ? DIRT : AIR;
    const { terrain: mt, world: mw } = colliderFor(mound);
    const peak = surfaceY(mt, mw, 1, 1, 4), mid = surfaceY(mt, mw, 0.5, 0.5, 4), edge = surfaceY(mt, mw, 0.001, 0.5, 4);
    check('a two-by-two mound is low, its middle SMOOTH_KNOB high', Math.abs(peak - SMOOTH_KNOB) < 1e-6 && mid > 0.1 && mid < peak && Math.abs(edge) < 1e-3,
          `middle ${peak.toFixed(3)}, its blocks' middles ${mid.toFixed(3)}, rim ${edge.toFixed(3)}`);
    // Three by three is not a knob: a top with a level middle, as before.
    const big = (x, y, z) => y < 0 ? DIRT : y === 0 && x >= 0 && x < 3 && z >= 0 && z < 3 ? DIRT : AIR;
    const { terrain: bt, world: bw } = colliderFor(big);
    check('a three-by-three keeps its level top', Math.abs(surfaceY(bt, bw, 1.5, 1.5, 4) - 1) < 1e-9);

    // Water changes nothing of the shape of the ground (the user, 2026-12-04:
    // under water it is smooth, as on land): an islet of two by two, a lone
    // block in a pond, a path from land out into the water and a shore beside
    // it are each the very shape they are with the water drained away. (From
    // 2026-12-02 to then water held them to cubes; before, crests beside it
    // rose to their full height and nothing leaned toward it.)
    const wetMound = (x, y, z) => y === 0 && !(x >= 0 && x < 2 && z >= 0 && z < 2) ? WATER : mound(x, y, z);
    const islet = (x, y, z) => y < 0 ? DIRT : y === 0 ? (x === 0 && z === 0 ? DIRT : WATER) : AIR;
    const path = (x, y, z) => y < 0 ? DIRT : y === 0 ? (z === 0 && x >= -3 && x <= 3 ? DIRT : x >= 1 ? WATER : AIR) : AIR;
    const shore = (x, y, z) => y < 0 ? DIRT : y === 0 ? (x < 0 ? WATER : DIRT) : AIR;
    const drained = (fn) => (x, y, z) => { const id = fn(x, y, z); return id === WATER ? AIR : id; };
    let wetDiff = 0, wetSamples = 0;
    for (const [fn, xs, zs] of [[wetMound, [-1, 0, 1, 2], [-1, 0, 1, 2]], [islet, [-1, 0, 1], [-1, 0, 1]], [path, [-3, -1, 0, 1, 3], [0]], [shore, [0, 1, 2, 3, 4, 5, 6], [0]]]) {
        const dry = drained(fn);
        for (const x of xs) for (const z of zs) for (const u of [0.1, 0.5, 0.9]) for (const v of [0.1, 0.5, 0.9]) {
            const a = topAt(fn, x, 0, z, u, v), b = topAt(dry, x, 0, z, u, v);
            wetSamples++;
            if (!(Math.abs(a - b) < 1e-9 || (a !== a && b !== b))) wetDiff++;
        }
    }
    check('water changes nothing of the shape: islet, lone block, path and shore as with the water drained', wetDiff === 0 && wetSamples > 100,
          `${wetDiff} of ${wetSamples} samples differ`);
    check('… so a lone block in a pond is a low swell, as on land', Math.abs(topAt(islet, 0, 0, 0, 0.5, 0.5) - SMOOTH_CREST) < 1e-9, String(topAt(islet, 0, 0, 0, 0.5, 0.5)));

    // A Solid block in the ground keeps the ground level round it.
    // (Read from the ground voxels diagonally off each of the block's corners.)
    const paved = (x, y, z) => y < 0 ? DIRT : y === 0 ? (x === 2 && z === 0 ? BRICKS : x >= 0 ? DIRT : AIR) : AIR;
    const { terrain: pt, world: pw } = colliderFor(paved);
    const off = 1e-7;
    const corners = [[2 - off, -off], [3 + off, -off], [2 - off, 1 + off], [3 + off, 1 + off]].map(([x, z]) => surfaceY(pt, pw, x, z, 4));
    check('ground meets a Solid block set in it at full height', corners.every(h => Math.abs(h - 1) < 1e-5),
          `at its corners ${corners.map(h => h.toFixed(3)).join(' ')}`);
}

{
    // Neighbouring patches agree on the normal along the side they share, so
    // shading runs smoothly across block boundaries.
    const f  = new SmoothField(kindTable, islandBlock, false);
    const ff = new SmoothField(kindTable, islandBlock, true);
    const a = newShape(), b = newShape();
    let seams = 0, worst = 0;
    for (let x = 6; x < 26; x++) for (let z = 6; z < 26; z++) for (let y = BASE_Y; y < BASE_Y + 14; y++) {
        if (kindTable[islandBlock(x, y, z)] !== KIND_MESH || kindTable[islandBlock(x + 1, y, z)] !== KIND_MESH) continue;
        if (islandBlock(x, y + 1, z) !== AIR || islandBlock(x + 1, y + 1, z) !== AIR) continue;
        if (!describeVoxel(f, ff, x, y, z, a) || !describeVoxel(f, ff, x + 1, y, z, b)) continue;
        if (a.top.nv !== b.top.nv) continue;
        const ga = surfaceGrid(a.top, false, true), gb = surfaceGrid(b.top, false, true);
        for (let j = 0; j <= ga.nv; j++) {
            const ka = (j * (ga.nu + 1) + ga.nu) * 3, kb = (j * (gb.nu + 1)) * 3;   // a's u=1 side, b's u=0 side
            worst = Math.max(worst, Math.hypot(ga.n[ka] - gb.n[kb], ga.n[ka + 1] - gb.n[kb + 1], ga.n[ka + 2] - gb.n[kb + 2]));
        }
        seams++;
    }
    check('neighbouring patches share normals along their seam', seams > 20 && worst < 0.2,
          `${seams} seams, largest normal difference ${worst.toFixed(3)}`);
}

// ── 5c. The same guarantees for thin structures ─────────────────────────────

{
    // A floating dirt slab (so the scene is closed), with thin shapes on top
    // and a plus floating on its own, one of the rings straddling the corner
    // where four chunks meet.
    const cells = new Map();
    const put = (list, y, id) => { for (const [x, z] of list) cells.set(`${x},${y},${z}`, id); };
    const ringAt = (cx, cz) => [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]].map(([x, z]) => [cx + x, cz + z]);
    const plusAt = (cx, cz) => [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, z]) => [cx + x, cz + z]);
    put(ringAt(5, 5), 100, STONE);
    put(plusAt(10, 5), 100, DIRT);
    put([[4, 10], [5, 10], [6, 10], [6, 11], [6, 12]], 100, DIRT);                 // L bend
    for (let x = 9; x <= 11; x++) for (let z = 9; z <= 11; z++) put([[x, z]], 100, DIRT);
    put([[12, 10], [13, 10]], 100, DIRT);                                         // arm off the plateau
    put([[4, 14]], 100, GRASS);                                                   // lone block
    put(ringAt(16, 16), 100, STONE);                                              // across the chunk corner
    put([[20, 5], [21, 5], [22, 5], [21, 6], [21, 7]], 100, DIRT);                // T junction
    put([[20, 12]], 100, DIRT); put([[20, 12]], 101, DIRT);                       // two-high pillar
    put(plusAt(24, 22), 104, DIRT);                                               // floating plus
    const thin = (x, y, z) => {
        if (y >= 96 && y <= 99 && x >= 2 && x <= 28 && z >= 2 && z <= 28) return DIRT;
        return cells.get(`${x},${y},${z}`) ?? AIR;
    };

    const tchunks = new Map();
    for (let cx = -1; cx <= 2; cx++) for (let cz = -1; cz <= 2; cz++) tchunks.set(`${cx},${cz}`, makeChunk(cx, cz, thin));
    const meshT = (cx, cz, faces = [0, 1, 2, 3, 4, 5]) => {
        const v = tchunks.get(`${cx},${cz}`);
        const nb = { '1,0': tchunks.get(`${cx + 1},${cz}`), '-1,0': tchunks.get(`${cx - 1},${cz}`),
                     '0,1': tchunks.get(`${cx},${cz + 1}`), '0,-1': tchunks.get(`${cx},${cz - 1}`) };
        const corners = {};   // the diagonal chunks, whole
        for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
            const c = tchunks.get(`${cx + dx},${cz + dz}`);
            if (c) corners[`${dx},${dz}`] = c;
        }
        const yRange = filledRange(v);
        return greedy.meshGroup(v, nb, faces, yRange, smooth.prepare(v, nb, corners, yRange));
    };

    const twWorld = new WorldState();
    for (const [key, v] of tchunks) {
        const [cx, cz] = key.split(',').map(Number);
        const c = new ChunkData(cx, cz);
        c.loadVoxels(v);
        c.generated = true;
        twWorld.setChunk(cx, cz, c);
    }
    const twTerrain = new SmoothTerrain(twWorld, reg);

    const all = [], smoothOnly = [];
    for (const [cx, cz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        soup(meshT(cx, cz), cx * CHUNK_SIZE, cz * CHUNK_SIZE, all);
        soup(meshT(cx, cz, []), cx * CHUNK_SIZE, cz * CHUNK_SIZE, smoothOnly);
    }

    const outside = outOfBounds(smoothOnly, thin);
    check('thin structures stay inside their columns', smoothOnly.length > 200 && outside === 0,
          `${smoothOnly.length} tris, ${outside} outside`);

    let odd = 0;
    const RAYS = 2000;
    for (let r = 0; r < RAYS; r++) {
        const a = [rand() * 30 + 1, 94, rand() * 30 + 1], b = [rand() * 30 + 1, 108, rand() * 30 + 1];
        if (r % 2) { a[1] = 99.5 + rand() * 6; b[1] = 99.5 + rand() * 6; a[0] = -1; b[0] = 33; }
        const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        let n = 0;
        for (const tri of all) if (segHit(a, d, tri) >= 0) n++;
        if (n % 2) odd++;
    }
    check('thin structures are closed surfaces', odd === 0, `${odd} of ${RAYS} rays odd (${all.length} tris)`);

    const occupied = (lx, ly, lz) => {
        const wy = ly + WORLD_MIN_Y;
        const id = twWorld.getBlock(Math.floor(lx), Math.floor(wy), Math.floor(lz));
        if (twTerrain.isMesh(id)) return twTerrain.pointInMesh(lx, wy, lz);
        return id !== 0 && reg.isSolid(id);
    };
    let inverted = 0;
    for (const t of smoothOnly) {
        const e1 = [t[3] - t[0], t[4] - t[1], t[5] - t[2]], e2 = [t[6] - t[0], t[7] - t[1], t[8] - t[2]];
        const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        const len = Math.hypot(n[0], n[1], n[2]);
        if (len < 1e-6) continue;
        const c = [(t[0] + t[3] + t[6]) / 3, (t[1] + t[4] + t[7]) / 3, (t[2] + t[5] + t[8]) / 3], k = 1e-3 / len;
        if (occupied(c[0] + n[0] * k, c[1] + n[1] * k, c[2] + n[2] * k) &&
            !occupied(c[0] - n[0] * k, c[1] - n[1] * k, c[2] - n[2] * k)) inverted++;
    }
    check('thin structures face outward', inverted === 0, `${inverted} inverted`);

    // Collision surface equals the rendered one across every structure.
    let samples = 0, bad = 0;
    for (let i = 0; i < 800; i++) {
        const x = 2.5 + rand() * 26, z = 2.5 + rand() * 26;
        const o = [x, 112, z], d = [0, -20, 0];
        let best = -1;
        for (const tri of all) { const t = segHit(o, d, tri); if (t >= 0 && (best < 0 || t < best)) best = t; }
        if (best < 0) continue;
        const h = o[1] + d[1] * best;
        const bx = Math.floor(x), bz = Math.floor(z);
        let top = NaN;
        for (let ly = 111; ly > 90; ly--) {
            const wy = ly + WORLD_MIN_Y, id = twWorld.getBlock(bx, wy, bz);
            if (id === 0 || reg.isNoCollision(id)) continue;
            const sh = twTerrain.isMesh(id) ? twTerrain.shapeAt(bx, wy, bz) : null;
            const st = sh ? gridHeightAt(sh.top, x - bx, z - bz) : 1, sb = sh ? gridHeightAt(sh.bot, x - bx, z - bz) : 0;
            if (st < sb - 1e-9) continue;   // the surface is in the voxel below here
            top = ly + Math.max(st, sb);
            break;
        }
        samples++;
        if (!(Math.abs(top - h) < 1e-5)) bad++;
    }
    check('thin structures collide exactly as drawn', samples > 300 && bad === 0, `${samples} samples, ${bad} mismatched`);
}

// ── 5d. Rough ground ─────────────────────────────────────────────────────────
// Columns of any height beside each other, with Solid blocks and water among
// them: steps of one, two and more, diagonal and straight, walls with slopes
// at their feet. Wherever two columns do not draw the same line along the edge
// between them the mesher has to close the gap; this is where it would show.

{
    const hash = (x, z) => { let h = (x * 374761393 + z * 668265263) >>> 0; h = ((h ^ (h >>> 13)) * 1274126177) >>> 0; return (h ^ (h >>> 16)) >>> 0; };
    const heightAt = (x, z) => {
        const roll = Math.round(3 + 2.5 * Math.sin(x * 0.45) + 2.5 * Math.cos(z * 0.38) + 1.5 * Math.sin((x + z) * 0.8));
        const r = hash(x, z) % 16;
        return 100 + roll + (r === 0 ? 3 : r < 3 ? 1 : r === 3 ? -2 : 0);
    };
    const rough = (x, y, z) => {
        if (x < 3 || x > 28 || z < 3 || z > 28 || y < 92) return AIR;
        const top = heightAt(x, z);
        if (y > top) return y <= 101 ? WATER : y === top + 1 && hash(x + 91, z) % 23 === 0 ? BRICKS : AIR;
        if (y === top && hash(x, z + 57) % 29 === 0) return BRICKS;
        return y === top ? GRASS : DIRT;
    };

    const rchunks = new Map();
    for (let cx = -1; cx <= 2; cx++) for (let cz = -1; cz <= 2; cz++) rchunks.set(`${cx},${cz}`, makeChunk(cx, cz, rough));
    const meshR = (cx, cz, faces = [0, 1, 2, 3, 4, 5]) => {
        const v = rchunks.get(`${cx},${cz}`);
        const nb = { '1,0': rchunks.get(`${cx + 1},${cz}`), '-1,0': rchunks.get(`${cx - 1},${cz}`),
                     '0,1': rchunks.get(`${cx},${cz + 1}`), '0,-1': rchunks.get(`${cx},${cz - 1}`) };
        const corners = {};   // the diagonal chunks, whole
        for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
            const c = rchunks.get(`${cx + dx},${cz + dz}`);
            if (c) corners[`${dx},${dz}`] = c;
        }
        const yRange = filledRange(v);
        return greedy.meshGroup(v, nb, faces, yRange, smooth.prepare(v, nb, corners, yRange));
    };
    const rWorld = new WorldState();
    for (const [key, v] of rchunks) {
        const [cx, cz] = key.split(',').map(Number);
        const c = new ChunkData(cx, cz);
        c.loadVoxels(v);
        c.generated = true;
        rWorld.setChunk(cx, cz, c);
    }
    const rTerrain = new SmoothTerrain(rWorld, reg);

    const all = [], smoothOnly = [];
    for (const [cx, cz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        soup(meshR(cx, cz), cx * CHUNK_SIZE, cz * CHUNK_SIZE, all);
        soup(meshR(cx, cz, []), cx * CHUNK_SIZE, cz * CHUNK_SIZE, smoothOnly);
    }
    const outside = outOfBounds(smoothOnly, rough);
    check('rough ground stays inside its columns', smoothOnly.length > 2000 && outside === 0, `${smoothOnly.length} tris, ${outside} outside`);

    let odd = 0;
    const RAYS = 4000;
    for (let r = 0; r < RAYS; r++) {
        const a = [rand() * 30 + 1, 90, rand() * 30 + 1], b = [rand() * 30 + 1, 116, rand() * 30 + 1];
        if (r % 2) { a[1] = 96 + rand() * 14; b[1] = 96 + rand() * 14; a[0] = -1; b[0] = 33; }
        if (r % 4 === 3) { const s = a[0]; a[0] = a[2]; a[2] = s; const q = b[0]; b[0] = b[2]; b[2] = q; }
        const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        let n = 0;
        for (const tri of all) if (segHit(a, d, tri) >= 0) n++;
        if (n % 2) odd++;
    }
    check('rough ground is a closed surface', odd === 0, `${odd} of ${RAYS} rays odd (${all.length} tris)`);

    // The collision test's shortcuts (cellBlocks: the whole surface above or
    // below a box, the first triangle over the line) answer as clipping every
    // triangle under the box does — boxes of a body's size and smaller, at
    // every height through each voxel.
    {
        const EPSC = 1e-5;
        let tested = 0, wrong = 0;
        for (let n = 0; n < 250000; n++) {
            const bx = 1 + Math.floor(rand() * 30), bz = 1 + Math.floor(rand() * 30), by = 88 + Math.floor(rand() * 24) + WORLD_MIN_Y;
            if (!rTerrain.isMesh(rWorld.getBlock(bx, by, bz))) continue;
            const s = rTerrain.shapeAt(bx, by, bz);
            if (!s) continue;
            const wdt = 0.05 + rand() * 0.9, hgt = 0.05 + rand() * 1.8;
            const x0 = bx - 0.5 + rand() * 1.5, z0 = bz - 0.5 + rand() * 1.5, y0 = by - 0.6 + rand() * 1.6;
            const x1 = x0 + wdt, z1 = z0 + wdt, y1 = y0 + hgt;
            const u0 = Math.max(0, x0 - bx), u1 = Math.min(1, x1 - bx), v0 = Math.max(0, z0 - bz), v1 = Math.min(1, z1 - bz);
            const want = !(u0 > u1 || v0 > v1) && gridExtent(s.top, u0, v0, u1, v1, true) > y0 - by + EPSC && gridExtent(s.bot, u0, v0, u1, v1, false) < y1 - by - EPSC;
            tested++;
            if (rTerrain.cellBlocks(bx, by, bz, x0, y0, z0, x1, y1, z1) !== want) wrong++;
        }
        check('the collision test\'s shortcuts answer as clipping every triangle does', tested > 5000 && wrong === 0, `${wrong} of ${tested} boxes answered differently`);
    }

    const occupied = (lx, ly, lz) => {
        const wy = ly + WORLD_MIN_Y;
        const id = rWorld.getBlock(Math.floor(lx), Math.floor(wy), Math.floor(lz));
        if (rTerrain.isMesh(id)) return rTerrain.pointInMesh(lx, wy, lz);
        return id !== 0 && reg.isSolid(id);
    };
    let inverted = 0, faced = 0;
    for (const t of smoothOnly) {
        const e1 = [t[3] - t[0], t[4] - t[1], t[5] - t[2]], e2 = [t[6] - t[0], t[7] - t[1], t[8] - t[2]];
        const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        const len = Math.hypot(n[0], n[1], n[2]);
        if (len < 1e-6) continue;
        const c = [(t[0] + t[3] + t[6]) / 3, (t[1] + t[4] + t[7]) / 3, (t[2] + t[5] + t[8]) / 3], k = 1e-3 / len;
        faced++;
        if (occupied(c[0] + n[0] * k, c[1] + n[1] * k, c[2] + n[2] * k) &&
            !occupied(c[0] - n[0] * k, c[1] - n[1] * k, c[2] - n[2] * k)) inverted++;
    }
    check('rough ground faces outward', faced > 2000 && inverted === 0, `${faced} triangles, ${inverted} inverted`);

    let samples = 0, bad = 0;
    for (let i = 0; i < 1200; i++) {
        const x = 3.5 + rand() * 25, z = 3.5 + rand() * 25;
        const o = [x, 118, z], d = [0, -30, 0];
        let best = -1;
        for (const tri of all) { const t = segHit(o, d, tri); if (t >= 0 && (best < 0 || t < best)) best = t; }
        if (best < 0) continue;
        const h = o[1] + d[1] * best;
        const bx = Math.floor(x), bz = Math.floor(z);
        let top = NaN;
        for (let ly = 117; ly > 88; ly--) {
            const wy = ly + WORLD_MIN_Y, id = rWorld.getBlock(bx, wy, bz);
            if (id === 0 || reg.isNoCollision(id)) continue;
            const sh = rTerrain.isMesh(id) ? rTerrain.shapeAt(bx, wy, bz) : null;
            const st = sh ? gridHeightAt(sh.top, x - bx, z - bz) : 1, sb = sh ? gridHeightAt(sh.bot, x - bx, z - bz) : 0;
            if (st < sb - 1e-9) continue;
            top = ly + Math.max(st, sb);
            break;
        }
        samples++;
        if (!(Math.abs(top - h) < 1e-5)) {
            bad++;
            if (process.env.DEBUG_SMOOTH) console.log('  mismatch at', x.toFixed(4), z.toFixed(4), 'rendered', h.toFixed(5), 'collider', top);
        }
    }
    check('rough ground collides exactly as drawn', samples > 600 && bad === 0, `${samples} samples, ${bad} mismatched`);
}

// ── 5e. Slopes that climb a block a block in x and in z at once ─────────────
// Every corner of such a slope has ground at three levels round it, which no
// surface inside its own block can meet without a wall (rule 1). There the
// ground meets half way (SmoothShape, "Half corners"): one plane through the
// middle of the steps, half a block over or under a block at most — and what
// is collided with and aimed at is that plane too. The same upside down, for
// the ceiling of a cave.

{
    // A floor that climbs a block a block in +x and in +z from x, z = 8 to 16,
    // level before and after; and over the middle of it a roof four blocks
    // up whose underside climbs the same way.
    const floorTop = (x, z) => 101 + Math.max(0, Math.min(x, 16) - 8) + Math.max(0, Math.min(z, 16) - 8);
    const roofed = (x, z) => x >= 10 && x <= 20 && z >= 10 && z <= 20;
    const stairs = (x, y, z) => {
        if (x < 3 || x > 28 || z < 3 || z > 28 || y < 92) return AIR;
        const t = floorTop(x, z);
        if (y <= t) return y === t ? GRASS : DIRT;
        if (roofed(x, z) && y >= t + 5 && y <= 128) return STONE;
        return AIR;
    };
    // The plane: the floor's corner (X, Z) is at 84.5 + X + Z, half a block
    // over the lowest of the four tops round it; the roof's 89.5 + X + Z.
    const floorPlane = (x, z) => 84.5 + x + z, roofPlane = (x, z) => 89.5 + x + z;
    const inSlope = (x, z) => x >= 9 && x < 16 && z >= 9 && z < 16;

    const schunks = new Map();
    for (let cx = -1; cx <= 2; cx++) for (let cz = -1; cz <= 2; cz++) schunks.set(`${cx},${cz}`, makeChunk(cx, cz, stairs));
    const meshS = (cx, cz, faces = [0, 1, 2, 3, 4, 5]) => {
        const v = schunks.get(`${cx},${cz}`);
        const nb = { '1,0': schunks.get(`${cx + 1},${cz}`), '-1,0': schunks.get(`${cx - 1},${cz}`),
                     '0,1': schunks.get(`${cx},${cz + 1}`), '0,-1': schunks.get(`${cx},${cz - 1}`) };
        const corners = {};
        for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) corners[`${dx},${dz}`] = schunks.get(`${cx + dx},${cz + dz}`);
        const yRange = filledRange(v);
        return greedy.meshGroup(v, nb, faces, yRange, smooth.prepare(v, nb, corners, yRange));
    };
    const sWorld = new WorldState();
    for (const [key, v] of schunks) {
        const [cx, cz] = key.split(',').map(Number);
        const c = new ChunkData(cx, cz);
        c.loadVoxels(v);
        c.generated = true;
        sWorld.setChunk(cx, cz, c);
    }
    const sTerrain = new SmoothTerrain(sWorld, reg);
    const all = [], smoothOnly = [];
    for (const [cx, cz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        soup(meshS(cx, cz), cx * CHUNK_SIZE, cz * CHUNK_SIZE, all);
        soup(meshS(cx, cz, []), cx * CHUNK_SIZE, cz * CHUNK_SIZE, smoothOnly);
    }

    // The floor and the roof are one plane each, with no wall anywhere on the
    // slope or where it meets level ground (the scene's own edges and the
    // sides of the roof left out).
    let onFloor = 0, offFloor = 0, onRoof = 0, offRoof = 0, walls = 0;
    for (const t of smoothOnly) {
        const cx = (t[0] + t[3] + t[6]) / 3, cy = (t[1] + t[4] + t[7]) / 3, cz = (t[2] + t[5] + t[8]) / 3;
        if (cx < 5 || cx > 26 || cz < 5 || cz > 26) continue;
        const e1 = [t[3] - t[0], t[4] - t[1], t[5] - t[2]], e2 = [t[6] - t[0], t[7] - t[1], t[8] - t[2]];
        const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        const len = Math.hypot(n[0], n[1], n[2]);
        if (len < 1e-9) continue;
        const nearFloor = Math.abs(cy - floorTop(Math.floor(cx), Math.floor(cz)) - 0.5) < 1.6;
        const underRoof = cx >= 11 && cx < 16 && cz >= 11 && cz < 16;     // the roof's own slope, not its edges
        if (nearFloor && Math.abs(n[1]) / len < 0.05) walls++;
        if (inSlope(cx, cz) && nearFloor) {
            if ([0, 3, 6].every(k => Math.abs(t[k + 1] - floorPlane(t[k], t[k + 2])) < 1e-6)) onFloor++; else offFloor++;
        }
        if (underRoof && Math.abs(cy - roofPlane(cx, cz)) < 1.2) {
            if (Math.abs(n[1]) / len < 0.05) walls++;
            else if ([0, 3, 6].every(k => Math.abs(t[k + 1] - roofPlane(t[k], t[k + 2])) < 1e-6)) onRoof++; else offRoof++;
        }
    }
    check('a slope climbing a block a block in x and z is one plane', onFloor > 80 && offFloor === 0,
          `${onFloor} triangles on it, ${offFloor} off`);
    check('… and so is a ceiling that climbs so', onRoof > 20 && offRoof === 0, `${onRoof} triangles on it, ${offRoof} off`);
    check('… with no wall anywhere on it or where it meets level ground', walls === 0, `${walls} wall triangles`);

    const outside = outOfBounds(smoothOnly, stairs);
    check('… reaching no further than half a block over or under a block, and only there', outside === 0,
          `${smoothOnly.length} tris, ${outside} outside`);

    let odd = 0;
    for (let r = 0; r < 2000; r++) {
        const a = [rand() * 30 + 1, 90, rand() * 30 + 1], b = [rand() * 30 + 1, 134, rand() * 30 + 1];
        if (r % 2) { a[1] = 96 + rand() * 30; b[1] = 96 + rand() * 30; a[0] = -1; b[0] = 33; }
        const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        let n = 0;
        for (const tri of all) if (segHit(a, d, tri) >= 0) n++;
        if (n % 2) odd++;
    }
    check('… a closed surface', odd === 0, `${odd} of 2000 rays odd (${all.length} tris)`);

    // Collision: a point is solid where it is under the floor's plane or over
    // the roof's — asked of the voxel it is in, or (in open air) of the ground
    // reaching into it from under or over.
    const solidAt = (x, ly, z) => {
        const wy = ly + WORLD_MIN_Y, id = sWorld.getBlock(Math.floor(x), Math.floor(wy), Math.floor(z));
        return sTerrain.isMesh(id) ? sTerrain.pointInMesh(x, wy, z) : sTerrain.pointInRise(x, wy, z) !== 0;
    };
    let pts = 0, wrong = 0;
    for (let i = 0; i < 3000; i++) {
        const x = 9 + rand() * 7, z = 9 + rand() * 7, roof = i % 3 === 2 && x > 11 && x < 15.5 && z > 11 && z < 15.5;
        const p = roof ? roofPlane(x, z) : floorPlane(x, z), off = (rand() - 0.5) * 1.6;
        if (Math.abs(off) < 1e-3) continue;
        const want = roof ? off > 0 : off < 0;
        pts++;
        if (solidAt(x, p + off, z) !== want) wrong++;
    }
    check('… which is what collides', pts > 2500 && wrong === 0, `${pts} points, ${wrong} wrong`);

    // A player comes to rest on the plane: on its highest point under their feet.
    const phys = new PlayerPhysics(sWorld, reg);
    phys.smooth = sTerrain;
    let rested = 0, off = 0, worst = 0;
    for (let i = 0; i < 60; i++) {
        const x = 9.5 + rand() * 6, z = 9.5 + rand() * 6;
        const want = floorPlane(x + PLAYER_HALF_W, z + PLAYER_HALF_W) - 0.001;     // the box's far corner (less a hair)
        let lo = want - 1 + WORLD_MIN_Y, hi = want + 1 + WORLD_MIN_Y;
        if (!phys._collidesAt(x, lo, z) || phys._collidesAt(x, hi, z)) { off++; continue; }
        for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; if (phys._collidesAt(x, m, z)) lo = m; else hi = m; }
        const err = Math.abs(hi - WORLD_MIN_Y - want);
        worst = Math.max(worst, err);
        if (err < 0.005) rested++; else off++;
    }
    check('… and what a player stands on', rested === 60, `${rested} of 60 on it, worst ${worst.toFixed(4)}`);

    // The look meets it where it is drawn, and meets the block whose ground it is.
    let looks = 0, missed = 0;
    for (let i = 0; i < 300; i++) {
        const x = 9.5 + rand() * 6, z = 9.5 + rand() * 6, py = floorPlane(x, z);
        const o = { x: x + (rand() - 0.5), y: py + 2 + rand() * 2 + WORLD_MIN_Y, z: z + (rand() - 0.5) };
        const tgt = { x, y: py + WORLD_MIN_Y, z };
        const L = Math.hypot(tgt.x - o.x, tgt.y - o.y, tgt.z - o.z);
        const dir = { x: (tgt.x - o.x) / L, y: (tgt.y - o.y) / L, z: (tgt.z - o.z) / L };
        const inside = (px, py2, pz) => { const id = sWorld.getBlock(Math.floor(px), Math.floor(py2), Math.floor(pz)); return sTerrain.isMesh(id) ? sTerrain.pointInMesh(px, py2, pz) : true; };
        const hit = raycast(sWorld, reg, o, dir, 8, inside, (px, py2, pz) => sTerrain.pointInRise(px, py2, pz));
        looks++;
        if (!hit) { missed++; continue; }
        const hx = o.x + dir.x * hit.t, hy = o.y + dir.y * hit.t - WORLD_MIN_Y, hz = o.z + dir.z * hit.t;
        // (Met under ground, on the ground of the block over it: that block — as world.js does.)
        if (sTerrain.isMesh(hit.blockId)) {
            const dy = hit.face.y === 1 && sTerrain.isMesh(sWorld.getBlock(hit.x, hit.y + 1, hit.z)) ? 1 : sTerrain.ownerAt(hit.x, hit.y, hit.z, hx, hy + WORLD_MIN_Y, hz);
            hit.y += dy;
        }
        const bx = Math.floor(hx), bz = Math.floor(hz);
        if (Math.abs(hy - floorPlane(hx, hz)) > 0.06 || hit.x !== bx || hit.z !== bz || hit.y - WORLD_MIN_Y !== floorTop(bx, bz)) { missed++; if (process.env.DEBUG_LOOK) console.log('  look', JSON.stringify(o), JSON.stringify(dir), 'hit', hit.x, hit.y - WORLD_MIN_Y, hit.z, JSON.stringify(hit.face), 'at', hx.toFixed(3), hy.toFixed(3), hz.toFixed(3), 'plane', floorPlane(hx, hz).toFixed(3), 'top', floorTop(bx, bz)); }
    }
    check('… and what the look meets, in the block whose ground it is', missed === 0, `${missed} of ${looks} looks wrong`);
}

// ── 6. Walking over smooth terrain ──────────────────────────────────────────

{
    const w = hillWorld;
    const walk = (smoothOn, startX, dirX, seconds) => {
        const phys = new PlayerPhysics(w, reg);
        phys.smooth = smoothOn ? new SmoothTerrain(w, reg) : null;
        const pos = { x: startX, y: BASE_Y + WORLD_MIN_Y + (startX > 10 ? 9.01 : 1.01), z: 8.5 };
        // Settle onto the ground first.
        const idle = { fwd: { x: dirX, z: 0 }, rightDir: { x: 0, z: -dirX } };
        for (let i = 0; i < 30; i++) phys.update(pos, idle, 1 / 60, 'SURVIVAL');
        let grounded = 0, frames = 0;
        for (let i = 0; i < seconds * 60; i++) {
            const r = phys.update(pos, { ...idle, forward: true }, 1 / 60, 'SURVIVAL');
            frames++;
            if (r.onGround) grounded++;
        }
        return { x: pos.x, y: pos.y - WORLD_MIN_Y - BASE_Y, grounded: grounded / frames };
    };

    const up = walk(true, 1.5, 1, 4);
    check('player walks up a smooth hill without jumping', up.x > 14 && up.y > 8.9,
          `reached x=${up.x.toFixed(2)} height ${up.y.toFixed(2)}, grounded ${(up.grounded * 100).toFixed(0)}%`);
    check('player stays grounded on the way up', up.grounded > 0.95, `${(up.grounded * 100).toFixed(0)}%`);

    const down = walk(true, 15.5, -1, 4);
    check('player walks down without bouncing off the slope', down.x < 3 && down.grounded > 0.95,
          `reached x=${down.x.toFixed(2)}, grounded ${(down.grounded * 100).toFixed(0)}%`);

    const blocky = walk(false, 1.5, 1, 4);
    check('blocky collision still stops at a one-block step', blocky.x < 4.8,
          `stopped at x=${blocky.x.toFixed(2)}`);
}

// ── 7. The rules, on random ground ──────────────────────────────────────────
// Ground of random heights and terraced slopes (with water in the low places
// of half of it), and blocks put down and dug out of it at random: every
// surface stays inside its block (rule 1); every open top reaches the top of
// its block, and a block put down always shows (rule 2); a step of one block
// never leaves a wall but where a corner has ground higher and lower round it
// at once (rule 3); and an edit changes the shape of no voxel but its
// neighbours (rule 4).

{
    let rs = 2026;
    const rr = () => (rs = (rs * 1664525 + 1013904223) >>> 0) / 4294967296;
    const kt = buildKindTable(reg);
    const describer = (fn) => {
        const f = new SmoothField(kt, fn, false), ff = new SmoothField(kt, fn, true);
        const d = (x, y, z) => { const s = newShape(); return describeVoxel(f, ff, x, y, z, s) ? s : null; };
        d.f = f; d.ff = ff;
        // Does the voxel's top lean into a slope at any corner (its height
        // there is not the edge rule's)?
        d.leans = (x, y, z) => [0, 1, 2, 3].some(i => f.corner(x + [0, 1, 1, 0][i], y, z + [0, 0, 1, 1][i]) !== f.top(x + [0, 1, 1, 0][i], y, z + [0, 0, 1, 1][i]));
        return d;
    };
    const ground = (terraced) => {
        const H = new Map(), E = new Map(), w = 2 + Math.floor(rr() * 7), dz = rr() < 0.5 ? 1 : 0;   // steps 2 … 8 wide: planes and ramps
        for (let x = -3; x < 16; x++) for (let z = -3; z < 16; z++) {
            H.set(x + ',' + z, terraced ? Math.floor((x + dz * z) / w) % 4 + (rr() < 0.08 ? 1 : 0) : Math.floor(rr() * 4));
        }
        const water = rr() < 0.5;
        const fn = (x, y, z) => {
            const e = E.get(`${x},${y},${z}`);
            if (e !== undefined) return e;
            const t = H.get(x + ',' + z) ?? 0;
            if (y <= t) return y === t ? GRASS : DIRT;
            return water && y <= 1 ? WATER : AIR;
        };
        return { fn, E };
    };
    const topOf = (fn, x, z) => { let y = 8; while (y > -4 && kt[fn(x, y, z)] !== KIND_MESH) y--; return y; };
    // The column's surface (world y) at (u, v) of its top voxel.
    const surfaceOf = (fn, x, z, u, v) => {
        const y = topOf(fn, x, z), s = describer(fn)(x, y, z);
        return y + (s && kt[fn(x, y + 1, z)] === KIND_EMPTY ? gridHeightAt(surfaceGrid(s.top, false), u, v) : 1);
    };
    const centreOf = (fn, x, z) => surfaceOf(fn, x, z, 0.5, 0.5);
    const QUARTERS = [0, 0.25, 0.5, 0.75, 1];
    const gridOf = (fn, x, z) => QUARTERS.flatMap(u => QUARTERS.map(v => surfaceOf(fn, x, z, u, v)));
    // How far round an edit its effects are looked for: past the farthest it
    // may reach. Further than three blocks off, only the levels next to the
    // edit's (a corner's shape on a level reads that level and the two beside it).
    const SEEN = SMOOTH_EDIT_REACH + 2;
    const shapesNear = (fn, x0, z0, y0) => {
        const d = describer(fn), out = new Map();
        for (let x = x0 - SEEN; x <= x0 + SEEN; x++) for (let z = z0 - SEEN; z <= z0 + SEEN; z++) for (let y = -2; y <= 7; y++) {
            if (Math.max(Math.abs(x - x0), Math.abs(z - z0)) > 3 && Math.abs(y - y0) > 1) continue;
            if (kt[fn(x, y, z)] !== KIND_MESH) continue;
            const s = d(x, y, z);
            out.set(`${x},${y},${z}`, s ? surfaceGrid(s.top, false).h.join() + '|' + surfaceGrid(s.bot, true).h.join() : 'cube');
        }
        return out;
    };
    // Do the two columns beside the side from lattice (X, Z) one step along the
    // other axis meet as one surface? Not asked where an end corner has ground
    // two levels apart round it (there the higher ground keeps the corner).
    const spread = (fn, X, Z) => {
        const t = [topOf(fn, X - 1, Z - 1), topOf(fn, X, Z - 1), topOf(fn, X - 1, Z), topOf(fn, X, Z)];
        return Math.max(...t) - Math.min(...t);
    };
    let tops = 0, low = 0, sloped = 0, flatSlope = 0, outside = 0, sides = 0, walls = 0, edits = 0, far = 0, reach = 0;
    let crests = 0, lowCrest = 0, placedCrest = 0, crestRise = Infinity;
    let placed = 0, rise = Infinity, placedSlope = 0, slopeRise = Infinity, placedSteep = 0, steepRise = Infinity;
    for (let t = 0; t < 80; t++) {
        const { fn, E } = ground(t % 2 === 1);
        const d = describer(fn);
        for (let x = 1; x < 12; x++) for (let z = 1; z < 12; z++) {
            for (let y = -1; y <= 5; y++) {
                if (kt[fn(x, y, z)] !== KIND_MESH) continue;
                const s = d(x, y, z);
                if (!s) continue;
                const g = surfaceGrid(s.top, false);
                if (!shapeInBounds(d.f, d.ff, x, y, z, s)) outside++;
                if (kt[fn(x, y + 1, z)] !== KIND_EMPTY) continue;
                // A top on a slope (a corner leans) is part of the slope's
                // plane, and need not reach the top of its block; it is never
                // level (a gentle ramp may rise little across one block: at the
                // largest radius, under a tenth). A crest (every corner drops:
                // a lone block, a ridge one wide) rises SMOOTH_CREST over its
                // corners. Any other reaches the top of its block somewhere.
                // (A top that shares a corner held up by a tooth beside it —
                // SmoothField.toothFloor — is the tooth's to show, not the
                // slope's: on a ramp it can be held level with the ramp's
                // height a corner on. Rule 2 for blocks put down covers it.)
                const held = [0, 1, 2, 3].some(i => {
                    const X = x + [0, 1, 1, 0][i], Z = z + [0, 0, 1, 1][i], t = d.f.toothFloor(X, y, Z);
                    return t > 0 && d.f.corner(X, y, Z) === t;
                });
                if (d.leans(x, y, z)) { if (!held) { sloped++; if (Math.max(...g.h) - Math.min(...g.h) < 0.02) flatSlope++; } }
                else if (s.top.crest) { crests++; if (Math.max(...g.h) < Math.min(1, Math.max(...s.top.c) + SMOOTH_CREST) - 1e-9) lowCrest++; }
                else { tops++; if (Math.max(...g.h) < 1) low++; }
            }
            const ta = topOf(fn, x, z), sa = d(x, ta, z), ga = sa && surfaceGrid(sa.top, false);
            for (const [nx, nz] of [[x + 1, z], [x, z + 1]]) {
                const tb = topOf(fn, nx, nz);
                if (Math.abs(ta - tb) > 1) continue;
                const alongZ = nx !== x, X = x + 1, Z = z + 1;
                if (alongZ ? spread(fn, X, z) > 1 || spread(fn, X, Z) > 1 : spread(fn, x, Z) > 1 || spread(fn, X, Z) > 1) continue;
                const sb = d(nx, tb, nz), gb = sb && surfaceGrid(sb.top, false);
                sides++;
                for (const p of SMOOTH_SAMPLES[SMOOTH_SAMPLES.length - 1]) {
                    const ha = ta + (ga ? (alongZ ? gridHeightAt(ga, 1, p) : gridHeightAt(ga, p, 1)) : 1);
                    const hb = tb + (gb ? (alongZ ? gridHeightAt(gb, 0, p) : gridHeightAt(gb, p, 0)) : 1);
                    if (Math.abs(ha - hb) > 1e-9) { walls++; break; }
                }
            }
        }
        for (let e = 0; e < 5; e++) {
            const x = 3 + Math.floor(rr() * 7), z = 3 + Math.floor(rr() * 7), top = topOf(fn, x, z);
            const put = rr() < 0.6, y = put ? top + 1 : top;
            const before = shapesNear(fn, x, z, y), was = centreOf(fn, x, z), wasGrid = gridOf(fn, x, z), wasSlope = describer(fn).leans(x, top, z);
            E.set(`${x},${y},${z}`, put ? DIRT : AIR);
            const after = shapesNear(fn, x, z, y);
            edits++;
            for (const [k, v] of after) {
                if (!before.has(k) || before.get(k) === v) continue;
                const [a, b, c] = k.split(',').map(Number);
                const dist = Math.max(Math.abs(a - x), Math.abs(b - y), Math.abs(c - z));
                if (dist > SMOOTH_EDIT_REACH) far++;
                else if (dist > 1) reach++;
            }
            if (!put) continue;
            // Put down on a slope (on a top that leaned into one, or now
            // leaning itself), a block may become part of it (filling a
            // gap in the edge of a step): it shows where it raises the slope.
            // Put down alone, or in a line one wide, it is a low crest: its
            // column's middle rises by that much. Anywhere else it rises well.
            // Put down at the edge of a drop of two or more, it is the top of a
            // steep slope (SmoothShape, "Steep ground"): it shows where the
            // slope begins, at its full height.
            const dn = describer(fn), nowShape = dn(x, y, z);
            const steepNow = [0, 1, 2, 3].some(i => dn.f.half(x + [0, 1, 1, 0][i], y, z + [0, 0, 1, 1][i]) === 0 && dn.f.corner(x + [0, 1, 1, 0][i], y, z + [0, 0, 1, 1][i], true) < 0);
            const around = () => [-1, 0, 1].map(dz => [-1, 0, 1].map(dx => topOf(fn, x + dx, z + dz)).join(' ')).join(' / ');
            if (steepNow) {
                placedSteep++;
                const now = gridOf(fn, x, z), r = Math.max(...now.map((h, i) => h - wasGrid[i]));
                if (process.env.DEBUG_PLACE && r < 0.75) console.log('  steep put', x, y, z, 'rise', r.toFixed(3), 'tops', around(), 'corners', [0, 1, 2, 3].map(i => dn.f.corner(x + [0, 1, 1, 0][i], y, z + [0, 0, 1, 1][i], true).toFixed(2)).join(' '));
                steepRise = Math.min(steepRise, r);
            } else if (wasSlope || dn.leans(x, y, z)) {
                placedSlope++;
                const now = gridOf(fn, x, z);
                slopeRise = Math.min(slopeRise, Math.max(...now.map((h, i) => h - wasGrid[i])));
            } else if (nowShape && nowShape.top.crest) { placedCrest++; crestRise = Math.min(crestRise, centreOf(fn, x, z) - was); }
            else {
                placed++;
                const r = centreOf(fn, x, z) - was;
                if (process.env.DEBUG_PLACE && r < 0.35) console.log('  put', x, y, z, 'rise', r.toFixed(3), 'tops', around(), 'corners', [0, 1, 2, 3].map(i => dn.f.corner(x + [0, 1, 1, 0][i], y, z + [0, 0, 1, 1][i], true).toFixed(2)).join(' '), 'steep', [0, 1, 2, 3].map(i => dn.f.steep(x + [0, 1, 1, 0][i], y, z + [0, 0, 1, 1][i]) ? 1 : 0).join(''));
                rise = Math.min(rise, r);
            }
        }
    }
    check('rule 1: on random ground no surface leaves its block', tops + crests > 2000 && outside === 0, `${outside} outside (${tops + crests} tops)`);
    check('rule 2: every open top off a slope reaches the top of its block somewhere', low === 0, `${low} of ${tops} never do`);
    check('rule 2: … but a crest, which rises a crest\'s height over its corners', crests > 50 && lowCrest === 0, `${lowCrest} of ${crests} do not`);
    check('rule 2: no top on a slope is level', sloped > 300 && flatSlope === 0, `${flatSlope} of ${sloped} are`);
    check('rule 2: a block put down off a slope always shows — the middle of its column rises well', placed > 40 && rise >= 0.35,
          `${placed} put down, the least rise ${rise.toFixed(3)}`);
    check('rule 2: a block put down alone, or in a line one wide, is a low crest that still shows', placedCrest >= 8 && crestRise >= SMOOTH_CREST - 1e-9,
          `${placedCrest} put down, the least rise ${crestRise.toFixed(3)}`);
    check('rule 2: a block put down on a slope raises it, by a quarter of a block or more somewhere', placedSlope >= 8 && slopeRise >= 0.25,
          `${placedSlope} put down, the least rise ${slopeRise.toFixed(3)}`);
    // (Few blocks put down at random make a slope: one is a corner, which keeps its place. Section 9 builds them.)
    check('rule 2: a block put down at the edge of a drop is the top of a steep slope, at its full height', placedSteep === 0 || steepRise >= 0.75,
          `${placedSteep} put down, the least rise ${steepRise.toFixed(3)}`);
    check('rule 3: a step of one block leaves no wall (water or not)', sides > 1500 && walls === 0, `${walls} of ${sides} sides do`);
    check(`rule 4: an edit changes nothing further than ${SMOOTH_EDIT_REACH} blocks off (the reach of a slope's lean)`, edits >= 400 && far === 0,
          `${far} voxels further off changed, over ${edits} edits (${reach} between 2 and ${SMOOTH_EDIT_REACH} off)`);
}

// ── 7b. On level ground, an edit still changes only its neighbours ──────────
// A block put down or dug out of ground with no slope in reach — a lone block,
// a hole, a mound, a platform — reshapes the voxels next to it and no others.
// (A hole dug within GENTLE_DEFAULT of ground standing higher, or a block
// put down that near a hole, is the two ends of a slope: the ground between
// them leans, as section 7 allows.)

{
    let rs = 77;
    const rr = () => (rs = (rs * 1664525 + 1013904223) >>> 0) / 4294967296;
    const kt = buildKindTable(reg);
    let edits = 0, far = 0;
    for (let t = 0; t < 60; t++) {
        // A lone feature already there, and one edit out of a slope's reach of it.
        const E = new Map();
        const fx = Math.floor(rr() * 3), fz = Math.floor(rr() * 3), fw = 1 + Math.floor(rr() * 3);
        const raised = rr() < 0.5;
        const fn = (x, y, z) => {
            const e = E.get(`${x},${y},${z}`);
            if (e !== undefined) return e;
            const inF = x >= fx && x < fx + fw && z >= fz && z < fz + fw;
            if (raised && inF && y === 1) return DIRT;
            if (!raised && inF && y === 0) return AIR;
            return y <= 0 ? DIRT : AIR;
        };
        const shapes = () => {
            const f = new SmoothField(kt, fn, false), ff = new SmoothField(kt, fn, true), out = new Map();
            for (let x = -12; x <= 16; x++) for (let z = -12; z <= 16; z++) for (let y = -1; y <= 2; y++) {
                if (kt[fn(x, y, z)] !== KIND_MESH) continue;
                const s = newShape();
                out.set(`${x},${y},${z}`, describeVoxel(f, ff, x, y, z, s) ? surfaceGrid(s.top, false).h.join() : 'cube');
            }
            return out;
        };
        let x, z;
        // (Further than a corner can see from the feature's edge to the edit's.)
        const away = GENTLE_DEFAULT + 3;
        do { x = -9 + Math.floor(rr() * 21); z = -9 + Math.floor(rr() * 21); }
        while (x > fx - away && x < fx + fw + away - 1 && z > fz - away && z < fz + fw + away - 1);
        const put = rr() < 0.5;
        const before = shapes();
        E.set(`${x},${put ? 1 : 0},${z}`, put ? DIRT : AIR);
        const after = shapes();
        edits++;
        for (const [k, v] of after) {
            if (!before.has(k) || before.get(k) === v) continue;
            const [a, b, c] = k.split(',').map(Number);
            if (Math.max(Math.abs(a - x), Math.abs(c - z)) > 1) far++;
        }
    }
    check('rule 4: on level ground an edit changes only its neighbours', edits === 60 && far === 0, `${far} voxels further off changed, over ${edits} edits`);
}

// ── 8. Water on a shore ─────────────────────────────────────────────────────
// A lake with a shore that slopes up out of it, and a dry hole dug in the
// shore beside it. Water changes nothing of the shape of the ground (the
// user, 2026-12-04: smooth under water, as on land): every voxel is shaped as
// it is with the lake drained. The water's surface is carried on over the
// ground of the shore wherever the ground is under it, and nowhere else: so
// the ground comes up out of the water along a curve, and no edge of water
// hangs in the air over the shore — nor over the ground running down into the
// dry hole. And the ground is a closed surface.

{
    const LAKE = 100, W = 0.875;
    const lakeTop = (x, z) => {
        if (x === 12 && z === 7) return LAKE - 1;                       // a dry hole in the shore
        const r = Math.hypot(x - 7.5, z - 7.5);
        return r < 3.5 ? LAKE - 1 : r < 5.5 ? LAKE : LAKE + 1;
    };
    const isLake = (x, z) => Math.hypot(x - 7.5, z - 7.5) < 3.5;
    const lake = (x, y, z) => {
        if (x < -16 || x > 31 || z < -16 || z > 31 || y < 94) return AIR;
        const t = lakeTop(x, z);
        if (y <= t) return y === t ? GRASS : DIRT;
        return y === LAKE && isLake(x, z) ? WATER : AIR;
    };
    const lchunks = new Map();
    for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) lchunks.set(`${cx},${cz}`, makeChunk(cx, cz, lake));
    const v = lchunks.get('0,0');
    const nb = { '1,0': lchunks.get('1,0'), '-1,0': lchunks.get('-1,0'), '0,1': lchunks.get('0,1'), '0,-1': lchunks.get('0,-1') };
    const corners = {};   // the diagonal chunks, whole
    for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) corners[`${dx},${dz}`] = lchunks.get(`${dx},${dz}`);
    const yRange = filledRange(v);
    const geo = greedy.meshGroup(v, nb, [0, 1, 2, 3, 4, 5], yRange, smooth.prepare(v, nb, corners, yRange));

    // Every voxel as it is with the lake drained.
    const kt = buildKindTable(reg);
    const dry = (x, y, z) => { const id = lake(x, y, z); return id === WATER ? AIR : id; };
    const f = new SmoothField(kt, lake, false), ff = new SmoothField(kt, lake, true);
    const fd = new SmoothField(kt, dry, false), ffd = new SmoothField(kt, dry, true);
    const sw = newShape(), sd = newShape();
    let wetVoxels = 0, differ = 0;
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) for (let y = LAKE - 3; y <= LAKE + 1; y++) {
        if (kt[lake(x, y, z)] !== KIND_MESH) continue;
        const nearWater = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [1, 0, 1], [-1, 0, -1], [1, 0, -1], [-1, 0, 1]]
            .some(([dx, dy, dz]) => lake(x + dx, y + dy, z + dz) === WATER);
        if (!nearWater) continue;
        wetVoxels++;
        const a = describeVoxel(f, ff, x, y, z, sw), b = describeVoxel(fd, ffd, x, y, z, sd);
        if (a !== b) { differ++; continue; }
        if (!a) continue;
        const ga = surfaceGrid(sw.top, false).h, gb = surfaceGrid(sd.top, false).h;
        if (ga.length !== gb.length || ga.some((h, i) => Math.abs(h - gb[i]) > 1e-9)) differ++;
    }
    check('water changes nothing of the shape: the lake\'s bed and shore are as with the lake drained', wetVoxels > 40 && differ === 0, `${differ} of ${wetVoxels} voxels by the water differ`);

    const lw = new WorldState();
    for (const [key, data] of lchunks) {
        const [cx, cz] = key.split(',').map(Number);
        const c = new ChunkData(cx, cz);
        c.loadVoxels(data);
        c.generated = true;
        lw.setChunk(cx, cz, c);
    }
    const lt = new SmoothTerrain(lw, reg);
    const landAt = (bx, bz, u, vv) => {
        const sh = lt.shapeAt(bx, LAKE + WORLD_MIN_Y, bz);
        return sh ? gridHeightAt(sh.top, Math.min(1, Math.max(0, u)), Math.min(1, Math.max(0, vv))) : 1;
    };

    // The pieces of water drawn over the shore: level, at the water's surface,
    // over a column that is ground on the water's level.
    const Pp = geo.transparentPositions, I = geo.transparentIndices, pieces = [];
    for (let i = 0; i < I.length; i += 3) {
        const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3;
        const ys = [Pp[a + 1], Pp[b + 1], Pp[c + 1]];
        if (ys.some(y => Math.abs(y - (LAKE + W)) > 1e-4)) continue;
        const cxz = [(Pp[a] + Pp[b] + Pp[c]) / 3, (Pp[a + 2] + Pp[b + 2] + Pp[c + 2]) / 3];
        const bx = Math.floor(cxz[0]), bz = Math.floor(cxz[1]);
        if (lakeTop(bx, bz) !== LAKE) continue;
        const area = (Pp[b] - Pp[a]) * (Pp[c + 2] - Pp[a + 2]) - (Pp[b + 2] - Pp[a + 2]) * (Pp[c] - Pp[a]);
        if (Math.abs(area) < 1e-12) continue;      // the second half of a piece that is a triangle
        pieces.push({ bx, bz, p: [Pp[a], Pp[a + 2], Pp[b], Pp[b + 2], Pp[c], Pp[c + 2]] });
    }
    // Each piece over ground that is under the water's surface (or meets it).
    let above = 0;
    for (const { bx, bz, p } of pieces) {
        for (let k = 0; k < 6; k += 2) if (landAt(bx, bz, p[k] - bx, p[k + 1] - bz) > W + 1e-4) { above++; break; }
    }
    check('shore water lies only over ground under its surface', pieces.length > 40 && above === 0, `${pieces.length} pieces, ${above} over higher ground`);

    // Everywhere the shore is under the water's surface it is covered (no edge
    // of water left hanging) — and next to the dry hole, the part nearer the
    // hole is not (no water running on over ground that drops away dry).
    const covered = (x, z) => pieces.some(({ p }) => {
        const d = (ax, az, bx2, bz2) => (bx2 - ax) * (z - az) - (bz2 - az) * (x - ax);
        const d1 = d(p[0], p[1], p[2], p[3]), d2 = d(p[2], p[3], p[4], p[5]), d3 = d(p[4], p[5], p[0], p[1]);
        return (d1 >= -1e-9 && d2 >= -1e-9 && d3 >= -1e-9) || (d1 <= 1e-9 && d2 <= 1e-9 && d3 <= 1e-9);
    });
    let asked = 0, bare = 0, nearHole = 0, wetHole = 0;
    for (let bx = 1; bx < 15; bx++) for (let bz = 1; bz < 15; bz++) {
        if (lakeTop(bx, bz) !== LAKE) continue;
        const byWater = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]].some(([dx, dz]) => isLake(bx + dx, bz + dz));
        if (!byWater) continue;
        const byHole = Math.abs(bx - 12) <= 1 && Math.abs(bz - 7) <= 1;
        for (let i = 0; i < (byHole ? 100 : 12); i++) {
            // Beside the hole, a fixed grid over the voxel; elsewhere at random.
            const u = byHole ? 0.05 + (i % 10) * 0.1 : 0.02 + rand() * 0.96;
            const vv = byHole ? 0.05 + Math.floor(i / 10) * 0.1 : 0.02 + rand() * 0.96;
            if (landAt(bx, bz, u, vv) > W - 0.02) continue;
            if (byHole) {
                const toHole = Math.hypot(Math.max(0, Math.abs(bx + u - 12.5) - 0.5), Math.max(0, Math.abs(bz + vv - 7.5) - 0.5));
                if (toHole < 0.15) { nearHole++; if (covered(bx + u, bz + vv)) wetHole++; }
                continue;
            }
            asked++;
            if (!covered(bx + u, bz + vv)) bare++;
        }
    }
    check('the shore is covered wherever it is under the water', asked > 40 && bare === 0, `${bare} of ${asked} points bare`);
    check('no water runs on over ground dropping into a dry hole', nearHole > 0 && wetHole === 0, `${wetHole} of ${nearHole} points by the hole wet`);

    // The ground's mesh is closed, under the water and at the shore.
    const tris = soup(geo, 0, 0);
    let odd = 0;
    for (let r = 0; r < 1500; r++) {
        const a = [1 + rand() * 14, LAKE - 4, 1 + rand() * 14], b = [1 + rand() * 14, LAKE + 4, 1 + rand() * 14];
        const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        let n = 0;
        for (const tri of tris) if (segHit(a, d, tri) >= 0) n++;
        if (n % 2) odd++;
    }
    check('a lake and its smooth shore are a closed surface', odd === 0, `${odd} of 1500 rays odd (${tris.length} tris)`);
}

// ── 9. Steep ground ──────────────────────────────────────────────────────────
// A step of two or three blocks is one steep slope: the higher top comes down
// through the ground under it to meet the lower (SmoothShape, "Steep
// ground"); a taller one keeps a wall under a slope three high; a pillar one
// wide stands as it did; a bank over water is as it is over dry ground. And
// what is drawn is what is met, what is looked at is the top's own block, and
// a steep slope is not walked up.

{
    // Ground with its top at local y 100 (surface 101); a plateau 3 high, a
    // cliff 5 high, a pillar 3 high, and a bank 3 over a pond.
    const steepWorld = (x, y, z) => {
        if (x < 1 || x > 30 || z < 1 || z > 30 || y < 92) return AIR;
        let top = 100;
        if (x >= 4 && x <= 9 && z >= 4 && z <= 9) top = 103;          // plateau
        if (x >= 18 && x <= 25 && z >= 4 && z <= 9) top = 105;        // cliff
        if (x === 6 && z === 20) top = 103;                            // pillar
        if (x >= 16 && x <= 24 && z >= 16 && z <= 24) top = 98;       // pond: bed at 98, water to 100
        if (x >= 18 && x <= 22 && z >= 25 && z <= 28) top = 103;      // a bank over it
        if (y > top) return top === 98 && y <= 100 ? WATER : AIR;
        return y === top ? GRASS : DIRT;
    };
    const sc = new Map();
    for (let cx = -1; cx <= 2; cx++) for (let cz = -1; cz <= 2; cz++) sc.set(`${cx},${cz}`, makeChunk(cx, cz, steepWorld));
    const meshS = (cx, cz) => {
        const v = sc.get(`${cx},${cz}`);
        const nb = { '1,0': sc.get(`${cx + 1},${cz}`), '-1,0': sc.get(`${cx - 1},${cz}`), '0,1': sc.get(`${cx},${cz + 1}`), '0,-1': sc.get(`${cx},${cz - 1}`) };
        const corners = {};
        for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { const c = sc.get(`${cx + dx},${cz + dz}`); if (c) corners[`${dx},${dz}`] = c; }
        const yRange = filledRange(v);
        return greedy.meshGroup(v, nb, [0, 1, 2, 3, 4, 5], yRange, smooth.prepare(v, nb, corners, yRange));
    };
    const tris = [];
    for (const [cx, cz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) soup(meshS(cx, cz), cx * CHUNK_SIZE, cz * CHUNK_SIZE, tris);
    const sWorld = new WorldState();
    for (const [key, v] of sc) { const [cx, cz] = key.split(',').map(Number); const c = new ChunkData(cx, cz); c.loadVoxels(v); c.generated = true; sWorld.setChunk(cx, cz, c); }
    const T = new SmoothTerrain(sWorld, reg);
    const f = new SmoothField(buildKindTable(reg), steepWorld, false);

    // (Its inner corners lean a little into the ramp of its edge, as any edge's do.)
    check('a step of three is one slope: the plateau\'s edge comes down to the ground at its corners', f.corner(4, 103, 6) === -2 && f.corner(4, 103, 4) === -2 && f.corner(5, 103, 6) > 0.5,
        `${f.corner(4, 103, 6)} ${f.corner(4, 103, 4)} ${f.corner(5, 103, 6)}`);
    check('a step of five is a cliff, too tall for a slope: its rounded edge over a wall, as it was', f.corner(18, 105, 6) === 0, String(f.corner(18, 105, 6)));
    check('a pillar one wide stands as it did, a crest with walls', [0, 1, 2, 3].every(i => f.corner(6 + [0, 1, 1, 0][i], 103, 20 + [0, 0, 1, 1][i]) === 0));
    // Water is open ground to the shapes, as air is (the user, 2026-12-04).
    const drainedSteep = (x, y, z) => { const id = steepWorld(x, y, z); return id === WATER ? AIR : id; };
    const fDry = new SmoothField(buildKindTable(reg), drainedSteep, false);
    let bankDiff = 0;
    for (let x = 17; x <= 24; x++) for (let z = 23; z <= 27; z++) for (let y = 98; y <= 103; y++) if (f.corner(x, y, z) !== fDry.corner(x, y, z)) bankDiff++;
    check('a bank over a pond is as it is over dry ground', bankDiff === 0, `${bankDiff} corners differ`);

    // No wall: nothing upright over the plateau's foot (the ground's surface, 101), nor over the cliff's but its lowest two.
    const upright = (x0, x1, z0, z1, above) => tris.filter(t => {
        const ux = t[3] - t[0], uy = t[4] - t[1], uz = t[5] - t[2], vx = t[6] - t[0], vy = t[7] - t[1], vz = t[8] - t[2];
        const ny = uz * vx - ux * vz, l = Math.hypot(uy * vz - uz * vy, ny, ux * vy - uy * vx);
        const cx = (t[0] + t[3] + t[6]) / 3, cy = (t[1] + t[4] + t[7]) / 3, cz = (t[2] + t[5] + t[8]) / 3;
        return Math.abs(ny) < 1e-6 * l && cx >= x0 && cx <= x1 && cz >= z0 && cz <= z1 && cy > above;
    }).length;
    check('… with no wall of it showing over the ground', upright(3, 11, 3, 11, 101.001) === 0, `${upright(3, 11, 3, 11, 101.001)} upright triangles`);
    check('… and the cliff a wall, as it was', upright(17, 27, 3, 11, 101.001) > 0, `${upright(17, 27, 3, 11, 101.001)} upright`);

    // Closed: every segment from air to air crosses the surface an even number of times.
    let odd = 0;
    for (let r = 0; r < 1500; r++) {
        const a = [rand() * 30 + 1, 90, rand() * 30 + 1], b = [rand() * 30 + 1, 114, rand() * 30 + 1];
        if (r % 2) { a[1] = 99 + rand() * 9; b[1] = 99 + rand() * 9; a[0] = -1; b[0] = 33; }
        if (r % 4 === 3) { let s = a[0]; a[0] = a[2]; a[2] = s; s = b[0]; b[0] = b[2]; b[2] = s; }
        const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        let n = 0;
        for (const t of tris) if (segHit(a, d, t) >= 0) n++;
        if (n % 2) odd++;
    }
    check('steep ground is a closed surface', odd === 0, `${odd} of 1500 rays odd`);

    // What is drawn is what is met: the highest ground the collider finds, straight down, is the first surface drawn.
    let bad = 0, n = 0;
    for (let i = 0; i < 3000; i++) {
        const x = 2 + rand() * 28, z = 2 + rand() * 28;
        let best = -1;
        for (const t of tris) { const tt = segHit([x, 112, z], [0, -20, 0], t); if (tt >= 0 && (best < 0 || tt < best)) best = tt; }
        if (best < 0) continue;
        const drawn = 112 - 20 * best;
        let met = NaN;
        for (let ly = 111; ly > 92 && met !== met; ly--) {
            const wy = ly + WORLD_MIN_Y, id = sWorld.getBlock(Math.floor(x), wy, Math.floor(z));
            if (!T.isMesh(id)) continue;
            const sh = T.shapeAt(Math.floor(x), wy, Math.floor(z)), h = sh ? gridHeightAt(sh.top, x - Math.floor(x), z - Math.floor(z)) : 1;
            if (h > 1e-9) met = ly + Math.min(1, h);
        }
        n++;
        if (!(Math.abs(met - drawn) < 1e-5)) bad++;
    }
    check('steep ground is met where it is drawn, through the blocks it cuts', n > 1500 && bad === 0, `${bad} of ${n} columns differ`);

    // Looked at on its slope, in a block under the top, the ground is the top's.
    const x = 4.05, z = 6.5, h = (() => { for (let ly = 104; ly > 99; ly--) { const sh = T.shapeAt(4, ly + WORLD_MIN_Y, 6); const g = sh ? gridHeightAt(sh.top, 0.05, 0.5) : 1; if (g > 0) return ly + Math.min(1, g); } return NaN; })();
    const by = Math.floor(h - 1e-6);
    check('ground met on the slope, in a block it cuts, is the top block\'s', by < 103 && by + T.ownerAt(4, by + WORLD_MIN_Y, 6, x, h - 1e-4 + WORLD_MIN_Y, z) === 103,
        `met at ${h.toFixed(3)} in block ${by}, owner +${T.ownerAt(4, by + WORLD_MIN_Y, 6, x, h - 1e-4 + WORLD_MIN_Y, z)}`);

    // Walked into, the plateau's edge is not walked up — but a jump climbs it.
    const phys = new PlayerPhysics(sWorld, reg);
    phys.smooth = T;
    const pos = { x: 1.5, y: 101.01 + WORLD_MIN_Y, z: 6.5 };
    const go = { fwd: { x: 1, z: 0 }, rightDir: { x: 0, z: -1 }, forward: true };
    for (let i = 0; i < 180; i++) phys.update(pos, go, 1 / 60, 'SURVIVAL');
    const stuck = pos.y - WORLD_MIN_Y;
    let high = 0;
    for (let i = 0; i < 90; i++) { phys.update(pos, { ...go, jump: true }, 1 / 60, 'SURVIVAL'); if (pos.x > 5 && pos.x < 9) high = Math.max(high, pos.y - WORLD_MIN_Y); }
    check('a steep slope is not walked up, as level ground is', stuck < 102.3, `stood at ${stuck.toFixed(2)}`);
    check('… but jumped up', high > 104, `stood over the plateau at ${high.toFixed(2)}`);
}

// ── 10. Rough roofs ─────────────────────────────────────────────────────────
// A cave's ceiling of any height over each column: steps of one, two and
// more, straight and diagonal. Where it climbs a block a block in x and in z
// together — a tunnel running up a diagonal, the commonest cave there is — the
// ceilings of its columns meet half way (SmoothShape, "Half corners"), and a
// block held up by the one under it keeps its corner: the sliver of its side
// under the ceiling beside it must be drawn (SmoothMesher._emitWall, upside
// down), or there is a hole in the roof to see the sky and the land through.
console.log('--- rough roofs ---');
{
    const hash = (x, z) => { let h = (x * 374761393 + z * 668265263) >>> 0; h = ((h ^ (h >>> 13)) * 1274126177) >>> 0; return (h ^ (h >>> 16)) >>> 0; };
    // A closed box with a cave inside it: floor at 103, the roof over each column at roofAt.
    const roofAt = (x, z) => {
        const roll = Math.round(3 + 2.5 * Math.sin(x * 0.45) + 2.5 * Math.cos(z * 0.38) + 1.5 * Math.sin((x + z) * 0.8));
        const r = hash(x, z) % 16;
        return 108 + roll + (r === 0 ? 2 : r < 3 ? 1 : r === 3 ? -2 : 0);
    };
    const cave = (x, y, z) => {
        if (x < 3 || x > 28 || z < 3 || z > 28 || y < 99 || y > 126) return AIR;
        if (x >= 5 && x <= 26 && z >= 5 && z <= 26 && y >= 103 && y <= roofAt(x, z)) return AIR;
        return y > 123 ? DIRT : STONE;
    };
    const vc = new Map();
    for (let cx = -1; cx <= 2; cx++) for (let cz = -1; cz <= 2; cz++) vc.set(`${cx},${cz}`, makeChunk(cx, cz, cave));
    const meshV = (cx, cz, faces = [0, 1, 2, 3, 4, 5]) => {
        const v = vc.get(`${cx},${cz}`);
        const nb = { '1,0': vc.get(`${cx + 1},${cz}`), '-1,0': vc.get(`${cx - 1},${cz}`), '0,1': vc.get(`${cx},${cz + 1}`), '0,-1': vc.get(`${cx},${cz - 1}`) };
        const corners = {};
        for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { const c = vc.get(`${cx + dx},${cz + dz}`); if (c) corners[`${dx},${dz}`] = c; }
        const yRange = filledRange(v);
        return greedy.meshGroup(v, nb, faces, yRange, smooth.prepare(v, nb, corners, yRange));
    };
    const all = [], smoothOnly = [];
    for (const [cx, cz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        soup(meshV(cx, cz), cx * CHUNK_SIZE, cz * CHUNK_SIZE, all);
        soup(meshV(cx, cz, []), cx * CHUNK_SIZE, cz * CHUNK_SIZE, smoothOnly);
    }

    const ff = new SmoothField(buildKindTable(reg), cave, true);
    let halves = 0;
    for (let X = 6; X <= 26; X++) for (let Z = 6; Z <= 26; Z++) for (let y = 100; y < 124; y++) if (ff.half(X, -1 - y, Z) !== 0) halves++;
    check('the roof has corners where its ceilings meet half way', halves > 40, `${halves}`);
    const outside = outOfBounds(smoothOnly, cave);
    check('a rough roof stays inside its columns', smoothOnly.length > 2000 && outside === 0, `${smoothOnly.length} tris, ${outside} outside`);

    // From the air in the cave — anywhere up to its roof over that column —
    // out past the box: an even number of crossings, always.
    let odd = 0;
    const RAYS = 4000;
    for (let r = 0; r < RAYS; r++) {
        let a = null;
        while (!a) {
            const x = 5.1 + rand() * 21.8, z = 5.1 + rand() * 21.8, top = roofAt(Math.floor(x), Math.floor(z));
            if (top >= 103) a = [x, 103.3 + rand() * (top + 0.4 - 103.3), z];
        }
        const side = r % 4, far = rand() < 0.5 ? -3 : 34, along = rand() * 30, y = a[1] + (rand() - 0.3) * 8;
        const b = side === 0 ? [far, y, along] : side === 1 ? [along, y, far] : side === 2 ? [along, 129.5, rand() * 30] : [far, 129.5, along];
        const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        let n = 0;
        for (const t of all) if (segHit(a, d, t) >= 0) n++;
        if (n % 2) odd++;
    }
    // … and straight through the box along x and along z, through every row
    // at every level of the roof: what shows of a block's side under the
    // ceiling beside it is a sliver on an upright plane, which such a line
    // crosses square on.
    let lines = 0;
    for (let k = 5; k <= 26; k++) for (let y = 104; y <= 122; y++) for (const alongX of [true, false]) {
        const q = k + 0.1 + rand() * 0.8, h = y + 0.1 + rand() * 0.8;
        const a = alongX ? [-3, h, q] : [q, h, -3], d = alongX ? [37, 0, 0] : [0, 0, 37];
        let n = 0;
        for (const t of all) if (segHit(a, d, t) >= 0) n++;
        if (n % 2) odd++;
        lines++;
    }
    check('a rough roof is a closed surface: no hole in it to see through', odd === 0, `${odd} of ${RAYS + lines} rays odd (${all.length} tris)`);
}

console.log(failures ? `\n${failures} FAILED` : '\nALL PASS');
process.exit(failures ? 1 : 0);
