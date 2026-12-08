// Verifies the rewritten GreedyMesher against a brute-force per-face reference.
import { GreedyMesher } from '../src/scripts/workers/GreedyMesher.js';
import { BlockRegistry, WATER_SURFACE } from '../src/scripts/engine/BlockRegistry.js';
import { CHUNK_SIZE, CHUNK_SIZE_Y, CHUNK_VOLUME, voxelIndex } from '../src/scripts/engine/ChunkData.js';
import { UV_SCALE, NO_LAYER, MAX_INDEX16_VERTS } from '../src/scripts/engine/MeshFormat.js';

const reg = new BlockRegistry();
reg.register({ id: 0, name: 'AIR',   transparent: true, noCollision: true, color: [0, 0, 0] });
reg.register({ id: 1, name: 'GRASS', color: [0.38, 0.32, 0.18], topColor: [0.32, 0.58, 0.18] });
reg.register({ id: 3, name: 'STONE', color: [0.5, 0.5, 0.5] });
reg.register({ id: 5, name: 'WATER', transparent: true, liquid: true, color: [0.2, 0.4, 0.8] });
reg.register({ id: 7, name: 'LEAVES', transparent: true, color: [0.1, 0.5, 0.1] });        // a cutout, by its name
reg.register({ id: 13, name: 'ICE',   transparent: true, color: [0.7, 0.85, 0.9] });        // translucent, like water
reg.register({ id: 28, name: 'GLASS', transparent: true, render: 'cutout', color: [0.8, 0.9, 0.95] });
reg.register({ id: 4, name: 'SAND', terrainType: 'mesh', blend: 30, color: [0.8, 0.7, 0.5] });
reg.register({ id: 2, name: 'TURF', terrainType: 'mesh', blend: 60, color: [0.3, 0.6, 0.2] });
reg.register({ id: 36, name: 'TORCH', model: 'torch', noCollision: true, light: 14, color: [1, 0.8, 0.4] });
reg.register({ id: 37, name: 'WALL_TORCH_EAST', model: 'wall_torch', facing: 'east', noCollision: true, light: 14, color: [1, 0.8, 0.4] });
reg.register({ id: 40, name: 'WALL_TORCH_NORTH', model: 'wall_torch', facing: 'north', noCollision: true, light: 14, color: [1, 0.8, 0.4] });
reg.register({ id: 42, name: 'HANGING_LANTERN', model: 'hanging_lantern', noCollision: true, light: 15, color: [1, 0.7, 0.3] });
const TORCH = 36, WALL_E = 37, WALL_N = 40, HANGING = 42;

const faceMap = { 1: { top: 1, side: 2, bottom: 0 }, 3: { top: 3, side: 3, bottom: 3 }, 36: { top: 33 },
                  4: { top: 4, side: 4, bottom: 4 }, 2: { top: 9, side: 9, bottom: 9 } };
const mesher = new GreedyMesher(reg, faceMap);

const SY = CHUNK_SIZE, SZ = CHUNK_SIZE * CHUNK_SIZE_Y;
const NORMALS = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];

function makeWorld(fn) {
    const v = new Uint16Array(CHUNK_VOLUME);
    for (let lz = 0; lz < CHUNK_SIZE; lz++)
        for (let ly = 0; ly < CHUNK_SIZE_Y; ly++)
            for (let lx = 0; lx < CHUNK_SIZE; lx++)
                v[voxelIndex(lx, ly, lz)] = fn(lx, ly, lz) || 0;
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

// Brute-force reference: count every visible face, per direction, one quad each.
// Opaque blocks show a face against anything that is not opaque. Cutouts
// (leaves, glass) are in the opaque mesh and show one against anything that
// does not hide it, except more of themselves. Translucent blocks (water, ice)
// show one against air, a model or a cutout — and every such face is in the
// transparent mesh twice, once facing each way. Standing water whose surface
// is open (air, a model or a cutout over it) ends at WATER_SURFACE: its sides
// are that much shorter.
function referenceFaces(v, nbr) {
    const read = (lx, ly, lz) => {
        if (ly < 0 || ly >= CHUNK_SIZE_Y) return 0xFFFF;
        if (lx < 0)             return nbr['-1,0'] ? nbr['-1,0'][(lx + CHUNK_SIZE) + ly*SY + lz*SZ] : 0xFFFF;
        if (lx >= CHUNK_SIZE)   return nbr['1,0']  ? nbr['1,0'][(lx - CHUNK_SIZE) + ly*SY + lz*SZ]  : 0xFFFF;
        if (lz < 0)             return nbr['0,-1'] ? nbr['0,-1'][lx + ly*SY + (lz + CHUNK_SIZE)*SZ] : 0xFFFF;
        if (lz >= CHUNK_SIZE)   return nbr['0,1']  ? nbr['0,1'][lx + ly*SY + (lz - CHUNK_SIZE)*SZ]  : 0xFFFF;
        return v[lx + ly*SY + lz*SZ];
    };
    const isSolid = (id) => id === 0xFFFF || reg.isSolid(id);
    let opaque = 0, transparent = 0;
    // area accumulators let us compare against merged quads
    let opaqueArea = 0, transpArea = 0;
    for (let ni = 0; ni < 6; ni++) {
        const [dx, dy, dz] = NORMALS[ni];
        for (let lz = 0; lz < CHUNK_SIZE; lz++)
            for (let ly = 0; ly < CHUNK_SIZE_Y; ly++)
                for (let lx = 0; lx < CHUNK_SIZE; lx++) {
                    const id = v[lx + ly*SY + lz*SZ];
                    if (id === 0 || reg.hasModel(id)) continue;   // models draw themselves
                    const adj = read(lx+dx, ly+dy, lz+dz);
                    if (reg.isSolid(id)) { if (!isSolid(adj)) { opaque++; opaqueArea++; } }
                    else if (reg.get(id).render === 'cutout') { if (adj !== id && !isSolid(adj)) { opaque++; opaqueArea++; } }
                    else if (adj === 0 || (adj !== 0xFFFF && (reg.hasModel(adj) || reg.get(adj).render === 'cutout'))) {
                        const over = read(lx, ly + 1, lz);
                        const open = over === 0 || (over !== 0xFFFF && (reg.hasModel(over) || reg.get(over).render === 'cutout'));
                        const lowered = reg.isLiquid(id) && dy === 0 && open;
                        transparent++; transpArea += 2 * (lowered ? WATER_SURFACE : 1);
                    }
                }
    }
    return { opaqueArea, transpArea };
}

// Sum of quad areas emitted by the mesher, computed from positions.
function meshedArea(geo, transparentPass) {
    const pos = transparentPass ? geo.transparentPositions : geo.positions;
    let area = 0;
    for (let q = 0; q < pos.length; q += 12) {
        const p0 = [pos[q], pos[q+1], pos[q+2]];
        const p1 = [pos[q+3], pos[q+4], pos[q+5]];
        const p3 = [pos[q+9], pos[q+10], pos[q+11]];
        const e1 = [p1[0]-p0[0], p1[1]-p0[1], p1[2]-p0[2]];
        const e2 = [p3[0]-p0[0], p3[1]-p0[1], p3[2]-p0[2]];
        const cr = [e1[1]*e2[2]-e1[2]*e2[1], e1[2]*e2[0]-e1[0]*e2[2], e1[0]*e2[1]-e1[1]*e2[0]];
        area += Math.abs(cr[0]) + Math.abs(cr[1]) + Math.abs(cr[2]);
    }
    return area;
}

function checkIndices(geo) {
    const vcount = geo.positions.length / 3;
    for (const i of geo.indices) if (i >= vcount) return `opaque index ${i} >= ${vcount}`;
    const tv = geo.transparentPositions.length / 3;
    for (const i of geo.transparentIndices) if (i >= tv) return `transparent index ${i} >= ${tv}`;
    if (geo.indices.length % 3 !== 0) return 'opaque index count not a multiple of 3';
    if (geo.tints.length / 4 !== vcount) return 'tint/vertex count mismatch';
    if (geo.uvs.length / 2 !== vcount) return 'uv/vertex count mismatch';
    if (geo.transparentTints.length / 4 !== tv) return 'transparent tint/vertex count mismatch';
    if (geo.transparentUVs.length / 2 !== tv) return 'transparent uv/vertex count mismatch';
    if (geo.normals.length !== vcount * 4) return 'normal/vertex count mismatch';
    if (geo.transparentNormals.length !== tv * 4) return 'transparent normal/vertex count mismatch';
    return checkNormals(geo.positions, geo.normals, geo.indices, true) ??
           checkNormals(geo.transparentPositions, geo.transparentNormals, geo.transparentIndices, true);
}

/**
 * Every triangle faces the way its vertices' normals say (so front faces are
 * the lit side), and — for greedy quads — the normal is a unit axis.
 */
function checkNormals(pos, nrm, idx, axis) {
    for (let t = 0; t < idx.length; t += 3) {
        const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
        const e1 = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]];
        const e2 = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]];
        const g = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        const k = idx[t] * 4, n = [nrm[k], nrm[k + 1], nrm[k + 2]];
        if (g[0] * n[0] + g[1] * n[1] + g[2] * n[2] <= 0) return `triangle ${t / 3} is wound against its normal`;
        if (axis && Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]) !== 127) return `normal ${n} is not a unit axis`;
    }
    return null;
}

let failures = 0;
function run(name, voxels, nbr = {}) {
    const yr = filledRange(voxels);
    const geo = mesher.mesh(voxels, nbr, yr);
    const ref = referenceFaces(voxels, nbr);
    const gotO = meshedArea(geo, false);
    const gotT = meshedArea(geo, true);
    const idxErr = checkIndices(geo);
    const ok = gotO === ref.opaqueArea && gotT === ref.transpArea && !idxErr;
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
    console.log(`        opaque area  expected ${ref.opaqueArea}  got ${gotO}`);
    console.log(`        transp area  expected ${ref.transpArea}  got ${gotT}`);
    console.log(`        verts ${geo.positions.length/3} tris ${geo.indices.length/3}  yRange ${yr.min}..${yr.max}`);
    if (idxErr) console.log(`        INDEX ERROR: ${idxErr}`);
}

// 1. Single block floating in the middle
run('single stone block', makeWorld((x,y,z) => (x===8 && y===200 && z===8) ? 3 : 0));

// 2. Flat slab — greedy merging should collapse the top into few quads
run('flat 16x16 slab', makeWorld((x,y,z) => y === 200 ? 3 : 0));

// 3. Solid fill from 0..200 (ground)
run('solid ground to y=200', makeWorld((x,y,z) => y <= 200 ? 3 : 0));

// 4. Grass over stone (multi-material, exercises face colour + layer tables)
run('grass over stone', makeWorld((x,y,z) => y === 200 ? 1 : y < 200 ? 3 : 0));

// 5. Transparent water pool over stone
run('water over stone', makeWorld((x,y,z) => {
    if (y < 198) return 3;
    if (y >= 198 && y <= 200) return 5;
    return 0;
}));

// 6. Leaves in air: a cutout, so in the opaque mesh
run('leaves cluster', makeWorld((x,y,z) => (x>=6&&x<=9&&z>=6&&z<=9&&y>=200&&y<=203) ? 7 : 0));

// 6b. See-through blocks against each other: a glass box in water with a
// leaf block on it and ice beside it. Glass and leaves show against water and
// each other; water shows against glass and leaves; water and ice hide each
// other's faces.
run('glass, leaves and ice in water', makeWorld((x, y, z) => {
    if (y < 90) return 3;
    if (x >= 6 && x <= 8 && z >= 6 && z <= 8 && y >= 90 && y <= 92) return 28;
    if (x === 7 && z === 7 && y === 93) return 7;
    if (y === 95 && x >= 10) return 13;
    if (y <= 95) return 5;
    return 0;
}));

// 6c. The transparent mesh is drawn with back faces culled and in the order
// of its indices, so that order has to be back to front. Two sheets of water
// one above the other, and an ice block between them: from above, below and
// between, the faces the camera can see must come further ones first, for
// faces on the same axis.
{
    const v = makeWorld((x, y, z) => (y === 100 || y === 110) ? 5 : (y === 105 && x >= 6 && x <= 9 && z >= 6 && z <= 9) ? 13 : 0);
    const geo = mesher.meshGroup(v, {}, [0, 1, 2, 3, 4, 5], filledRange(v));
    const P = geo.transparentPositions, N = geo.transparentNormals, I = geo.transparentIndices;
    let ok = true, why = '', seen = 0;
    for (const cam of [[8, 130, 8], [8, 80, 8], [8, 103.5, 8], [8, 108.2, 8], [-20, 120, 30], [40, 90, -12], [3.5, 105.5, 20]]) {
        // Per axis and facing: the last visible face's distance along the axis.
        // (Faces turned opposite ways are on opposite sides of the camera, so
        // no line of sight crosses one of each.)
        const last = new Array(6).fill(null);
        for (let t = 0; t < I.length && ok; t += 6) {
            const a = I[t], n = [N[a * 4], N[a * 4 + 1], N[a * 4 + 2]];
            const axis = n[0] !== 0 ? 0 : n[1] !== 0 ? 1 : 2;
            const plane = P[a * 3 + axis], side = cam[axis] - plane;
            if (side * n[axis] <= 0) continue;     // turned away: culled
            seen++;
            const d = Math.abs(side), k = axis * 2 + (n[axis] > 0 ? 0 : 1);
            if (last[k] !== null && d > last[k] + 1e-6) { ok = false; why = `from ${cam}: a face ${d} away on axis ${axis} is drawn after one ${last[k]} away`; }
            last[k] = d;
        }
    }
    if (seen === 0) { ok = false; why = 'no visible translucent faces'; }
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  translucent faces are ordered back to front on each axis  ${ok ? '' : why}`);
}

// 6d. Smooth worlds: the top of natural ground carries which ground spreads
// over it, and from where (blendCode). A strip of sand (lower) beside turf
// (higher): the sand next to the turf says so on its turf side; nothing else does.
{
    const v = makeWorld((x, y, z) => y < 100 ? 3 : y === 100 ? (x < 8 ? 4 : 2) : 0);
    const occ = new Uint8Array(65536);
    for (const d of reg.serialize()) if (reg.isSolid(d.id)) occ[d.id] = 1;
    occ[0xFFFF] = 1;
    const read = (x, y, z) => (x < 0 || x >= CHUNK_SIZE || z < 0 || z >= CHUNK_SIZE || y < 0 || y >= CHUNK_SIZE_Y) ? 0xFFFF : v[x + y * SY + z * SZ];
    const ctx = { occ, partial: new Uint8Array(CHUNK_VOLUME), emit: () => {}, read };
    const geo = mesher.meshGroup(v, {}, [0, 1, 2, 3, 4, 5], filledRange(v), ctx);
    let ok = true, why = '', blended = 0;
    for (let q = 0; q < geo.positions.length / 3; q += 4) {
        if (geo.normals[q * 4 + 1] !== 127 || geo.positions[q * 3 + 1] !== 101) continue;      // tops of the ground only
        const x0 = Math.min(geo.positions[q * 3], geo.positions[q * 3 + 3], geo.positions[q * 3 + 6]);
        const x1 = Math.max(geo.positions[q * 3], geo.positions[q * 3 + 3], geo.positions[q * 3 + 6]);
        const layer = geo.tints[q * 4 + 3], over = geo.tints[q * 4], sides = geo.tints[q * 4 + 1], natural = geo.tints[q * 4 + 2];
        if (natural !== 255) { ok = false; why = 'natural ground must be flagged'; }
        if (layer === 4 && x1 === 8) {
            // The column of sand along the turf: turf's layer, from +x (and its two corners).
            if (x0 !== 7 || over !== 9 || (sides & 2) === 0 || (sides & 0b01010101) !== 0) { ok = false; why = `sand by the turf: x ${x0}..${x1}, layer ${over}, sides ${sides.toString(2)}`; }
            blended++;
        } else if (sides !== 0) { ok = false; why = `layer ${layer} at x ${x0}..${x1} should not blend (sides ${sides.toString(2)})`; }
    }
    if (blended === 0) { ok = false; why ||= 'no blended face found'; }
    // Without the smooth context nothing blends, and other faces never do.
    const plain = mesher.meshGroup(v, {}, [0, 1, 2, 3, 4, 5], filledRange(v));
    for (let i = 0; i < plain.tints.length; i += 4) if (plain.tints[i + 1] !== 0) { ok = false; why = 'a blocky mesh must not blend'; break; }
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  natural ground carries its neighbour's spread (smooth worlds only)  ${ok ? '' : why}`);
}

// 7. With a solid neighbour on +X: the +X boundary faces must be culled
const solidNbr = makeWorld((x,y,z) => y <= 200 ? 3 : 0);
run('ground with solid +X neighbour', makeWorld((x,y,z) => y <= 200 ? 3 : 0), { '1,0': solidNbr });

// 8. Checkerboard — worst case for greedy merging
run('checkerboard', makeWorld((x,y,z) => ((x + y + z) % 2 === 0 && y >= 100 && y <= 102) ? 3 : 0));

// 9. Empty chunk
run('empty chunk', makeWorld(() => 0));

// 10. Torches and a lantern on and against stone, beside water. Model blocks
// are not greedy-meshed and hide nothing: the stone under a torch and the
// water beside one keep their faces (the reference counts them).
const torchWorld = makeWorld((x, y, z) => {
    if (y < 100) return 3;
    if (y === 100 && x >= 10) return 5;                       // water beside the torch at x 9
    if (x === 9 && y === 100 && z === 8) return TORCH;
    if (x === 1 && y === 101 && z === 1) return WALL_E;       // leaning off the pillar at x 0
    if (x === 0 && y <= 103 && z === 1) return 3;
    if (x === 5 && y === 102 && z === 12) return WALL_N;      // leaning off the pillar at z 13
    if (x === 5 && y <= 103 && z === 13) return 3;
    if (x === 12 && y === 104 && z === 3) return HANGING;     // under the slab at y 105
    if (y === 105 && x >= 11 && x <= 13 && z >= 2 && z <= 4) return 3;
    return 0;
});
run('torches and a lantern (as cubes, the rest must be unchanged)', torchWorld);
{
    const yr = filledRange(torchWorld);
    const plain = mesher.meshGroup(torchWorld, {}, [0, 1, 2, 3, 4, 5], yr, null, false);
    const geo   = mesher.meshGroup(torchWorld, {}, [0, 1, 2, 3, 4, 5], yr, null, true);
    const first = plain.positions.length / 3, vcount = geo.positions.length / 3;
    // Torch 1 box, wall torches 1 each, hanging lantern: body 6 faces, cap 5, chain 4.
    const want = (6 + 6 + 6 + 6 + 5 + 4) * 4;
    let ok = vcount - first === want && mesher.hasModels([0, 3, TORCH]) && !mesher.hasModels([0, 3, 5]);
    let why = `${vcount - first} model vertices, expected ${want}`;
    // Every model vertex inside one of the model voxels, glowing, and the
    // model triangles wound to match their normals.
    const voxels = [[9, 100, 8], [1, 101, 1], [5, 102, 12], [12, 104, 3]];
    for (let v = first; v < vcount && ok; v++) {
        const p = [geo.positions[v * 3], geo.positions[v * 3 + 1], geo.positions[v * 3 + 2]];
        const inside = voxels.some(([x, y, z]) => p[0] >= x - 1e-6 && p[0] <= x + 1 + 1e-6 &&
            p[1] >= y - 1e-6 && p[1] <= y + 1 + 1e-6 && p[2] >= z - 1e-6 && p[2] <= z + 1 + 1e-6);
        if (!inside) { ok = false; why = `vertex ${p.map(x => x.toFixed(3))} outside every model voxel`; }
        if (geo.normals[v * 4 + 3] !== 127) { ok = false; why = 'a model vertex does not glow'; }
    }
    const modelIdx = geo.indices.filter(i => i >= first);
    const wound = checkNormals(geo.positions, geo.normals, modelIdx, false);
    if (wound) { ok = false; why = wound; }
    // The wall torch leans away from its wall: its top is further from x 0 than its foot.
    let footX = Infinity, topX = -Infinity;
    for (let v = first; v < vcount; v++) {
        const x = geo.positions[v * 3], y = geo.positions[v * 3 + 1], z = geo.positions[v * 3 + 2];
        if (z < 1 || z > 2 || x > 2) continue;
        if (y < 101.3) footX = Math.min(footX, x);
        if (y > 101.7) topX = Math.max(topX, x);
    }
    if (!(topX > footX + 0.2)) { ok = false; why = `wall torch does not lean off its wall (foot ${footX}, top ${topX})`; }
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  model blocks: geometry inside the voxel, facing out, glowing  ${ok ? '' : why}`);
}

// ── Vertex packing (engine/MeshFormat.js) ────────────────────────────────────
// One grass block (textured: top layer 1, side 2, bottom 0) on its own, and a
// 3 × 2 slab of leaves (untextured, its own colour; a cutout, so in the opaque
// mesh with it).
{
    const v = makeWorld((x, y, z) => (x === 4 && y === 60 && z === 4) ? 1 : (y === 50 && x < 3 && z < 2) ? 7 : 0);
    const geo = mesher.meshGroup(v, {}, [0, 1, 2, 3, 4, 5], filledRange(v));
    let ok = true, why = '';
    const fail = (m) => { if (ok) { ok = false; why = m; } };
    if (!(geo.tints instanceof Uint8Array) || !(geo.uvs instanceof Uint16Array)) fail('tints must be bytes and uvs shorts');
    if (!(geo.indices instanceof Uint16Array)) fail('a small mesh must use 16-bit indices');
    const layers = new Set();
    const t = geo.tints, want = [0.1, 0.5, 0.1].map(c => Math.round(c * 255));
    let maxUV = 0, leaves = 0;
    for (let i = 0; i < t.length; i += 4) {
        if (t[i + 3] === NO_LAYER) {
            // Untextured (the leaves): the block's colour.
            if (t[i] !== want[0] || t[i + 1] !== want[1] || t[i + 2] !== want[2]) fail(`leaf colour: got ${t[i]},${t[i + 1]},${t[i + 2]}`);
            maxUV = Math.max(maxUV, geo.uvs[i / 2], geo.uvs[i / 2 + 1]);
            leaves++;
        } else {
            // Textured: no colour of its own — the blend bytes, here "nothing".
            if (t[i] !== 0 || t[i + 1] !== 0 || t[i + 2] !== 0) fail('a textured face that blends with nothing must carry zeros');
            layers.add(t[i + 3]);
            for (const u of [geo.uvs[i / 2], geo.uvs[i / 2 + 1]]) if (u !== 0 && u !== UV_SCALE) fail(`a one-block face's uv must be 0 or 1 block, got ${u / UV_SCALE}`);
        }
    }
    if ([...layers].sort().join() !== '0,1,2') fail(`grass layers: got ${[...layers].sort().join()}`);
    if (leaves === 0) fail('the leaves should be in the opaque mesh');
    if (geo.transparentPositions.length !== 0) fail('nothing here is translucent');
    // The merged top quad is 3 × 2 blocks: its uvs reach 3.
    if (maxUV / UV_SCALE !== 3) fail(`merged quad uv should reach 3 blocks, got ${maxUV / UV_SCALE}`);
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  packed vertices: tint bytes, layers, 16-bit uvs and indices  ${ok ? '' : why}`);
}
{
    // A checkerboard has more vertices than 16-bit indices can address.
    const v = makeWorld((x, y, z) => (y < 80 && (x + y + z) % 2 === 0) ? 3 : 0);
    const geo = mesher.meshGroup(v, {}, [0, 1, 2, 3, 4, 5], filledRange(v));
    const verts = geo.positions.length / 3;
    let max = 0;
    for (const i of geo.indices) if (i > max) max = i;
    const ok = verts > MAX_INDEX16_VERTS && geo.indices instanceof Uint32Array && max === verts - 1;
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  a mesh too large for 16-bit indices keeps 32-bit ones  verts ${verts}`);
}

// ── Wood ─────────────────────────────────────────────────────────────────────
// The user, 2026-12-06: "Logs need a new mesh system that is not the 'pipe system' we currently
// have. It need to look natural and blend smoothly." Wood r 3 and up is one surface
// (WoodMesher): closed, facing out, the same from both chunks where two meet; and (2026-12-05)
// "When logs are in a 2x2 - 5x5, the logs should mesh together to make it look like a singular log".
{
    const r2 = new BlockRegistry();
    r2.register({ id: 0, name: 'AIR', transparent: true, noCollision: true, color: [0, 0, 0] });
    r2.register({ id: 3, name: 'STONE', color: [0.5, 0.5, 0.5] });
    r2.register({ id: 6, name: 'WOOD', model: 'branch', shape: { r: 7 }, color: [0.45, 0.3, 0.15] });
    r2.register({ id: 8, name: 'WOOD_6', model: 'branch', shape: { r: 6 }, color: [0.45, 0.3, 0.15] });
    r2.register({ id: 10, name: 'WOOD_5', model: 'branch', shape: { r: 5 }, color: [0.45, 0.3, 0.15] });
    r2.register({ id: 9, name: 'WOOD_4', model: 'branch', shape: { r: 4 }, color: [0.45, 0.3, 0.15] });
    r2.register({ id: 11, name: 'WOOD_3', model: 'branch', shape: { r: 3 }, color: [0.45, 0.3, 0.15] });
    r2.register({ id: 1190, name: 'OAK_WOOD', terrainType: 'solid', color: [0.45, 0.3, 0.15] });
    r2.register({ id: 1191, name: 'SPRUCE_WOOD', terrainType: 'solid', color: [0.4, 0.3, 0.2] });
    const BARK = 6, RINGS = 7;
    const oak = { top: RINGS, side: BARK, bottom: RINGS };
    const fm = { 3: { top: 3, side: 3, bottom: 3 }, 6: oak, 8: oak, 10: oak, 9: oak, 11: oak, 1190: oak, 1191: { top: 11, side: 10, bottom: 11 } };
    const m2 = new GreedyMesher(r2, fm);
    const ALL = [0, 1, 2, 3, 4, 5];
    const FLOOR = 9;
    const stone = makeWorld((x, y) => (y <= FLOOR ? 3 : 0));
    // Chunk (cx, 0) meshed with its wood, its neighbours (default: the stone floor) round it.
    const woodMesh = (v, cx = 0, nbr = {}) => {
        const n = { '1,0': stone, '-1,0': stone, '0,1': stone, '0,-1': stone, ...nbr };
        const dg = { '1,1': stone, '1,-1': stone, '-1,1': stone, '-1,-1': stone };
        let lo = Infinity, hi = -1;
        for (const w of [v, ...Object.values(n)]) { const r = filledRange(w); lo = Math.min(lo, r.min); hi = Math.max(hi, r.max); }
        return m2.meshGroup(v, n, ALL, filledRange(v), null, true, { diagonals: dg, cx, cz: 0, wood: { lo, hi } });
    };
    const isWood = (layer) => layer === BARK || layer === RINGS;
    // The wood's triangles (moved dx along x), with their stored normals and the geometric ones.
    const woodTris = (geo, dx = 0) => {
        const out = [];
        const P = geo.positions, N = geo.normals, T = geo.tints, I = geo.indices;
        for (let i = 0; i < I.length; i += 3) {
            const [a, b, c] = [I[i], I[i + 1], I[i + 2]];
            if (!isWood(T[a * 4 + 3])) continue;
            const p = (k) => [P[k * 3] + dx, P[k * 3 + 1], P[k * 3 + 2]];
            const A = p(a), B = p(b), C = p(c);
            const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
            const g = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
            const n = [0, 1, 2].map(j => (N[a * 4 + j] + N[b * 4 + j] + N[c * 4 + j]) / 3 / 127);
            const vn = [a, b, c].map(k => [N[k * 4], N[k * 4 + 1], N[k * 4 + 2]]);
            const area = Math.hypot(...g) / 2;
            out.push({ A, B, C, g, n, vn, layer: T[a * 4 + 3], area, cy: (A[1] + B[1] + C[1]) / 3 });
        }
        return out;
    };
    // How many edges are not shared by exactly two triangles, one each way (0: closed).
    // (Two chunks store their vertices as 32-bit numbers from their own corners: the same point may
    // differ in its last bits, so points within 1e-5 are one.)
    const openEdges = (tris) => {
        const cells = new Map(), ids = [];
        const key = (q) => {
            const c = q.map(v => Math.round(v * 1000));
            for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
                for (const id of cells.get(`${c[0] + dx},${c[1] + dy},${c[2] + dz}`) ?? []) {
                    const p = ids[id];
                    if (Math.abs(p[0] - q[0]) < 1e-5 && Math.abs(p[1] - q[1]) < 1e-5 && Math.abs(p[2] - q[2]) < 1e-5) return id;
                }
            }
            const k = c.join(','), id = ids.length;
            ids.push(q);
            if (!cells.has(k)) cells.set(k, []);
            cells.get(k).push(id);
            return id;
        };
        const edges = new Map();
        for (const t of tris) {
            const k = [key(t.A), key(t.B), key(t.C)];
            for (let e = 0; e < 3; e++) {
                const a = k[e], b = k[(e + 1) % 3];
                if (a !== b) edges.set(a + '|' + b, (edges.get(a + '|' + b) || 0) + 1);
            }
        }
        let open = 0;
        for (const [id, n] of edges) { const [a, b] = id.split('|'); if (n !== 1 || edges.get(b + '|' + a) !== 1) open++; }
        return open;
    };
    // Triangles facing against the normals of all three of their corners: folded. (On the round tip of
    // a thin branch a triangle may span a turn of more than 90°, its corners' normals fanned out
    // round it: they can not all be against it.)
    const facingIn = (tris) => tris.filter(t => t.area > 1e-6 && t.vn.every(v => t.g[0] * v[0] + t.g[1] * v[1] + t.g[2] * v[2] <= 0)).length;
    // How far out the wood's vertices reach from (cx, cz) between heights y0 and y1, of its bark.
    const reach = (tris, cx, cz, y0, y1, within = Infinity) => {
        let lo = Infinity, hi = 0;
        for (const t of tris) if (t.layer === BARK) for (const q of [t.A, t.B, t.C]) if (q[1] > y0 && q[1] < y1) {
            const d = Math.hypot(q[0] - cx, q[2] - cz);
            if (d < within) { lo = Math.min(lo, d); hi = Math.max(hi, d); }
        }
        return [lo, hi];
    };
    // The area of faces near level (|ny| over 0.7) with their middles between heights y0 and y1.
    const level = (tris, y0, y1, up = 0) => tris.filter(t => Math.abs(t.n[1]) > 0.7 && (up === 0 || Math.sign(t.n[1]) === up) && t.cy > y0 && t.cy < y1).reduce((a, t) => a + t.area, 0);
    const floorTop = (geo) => {
        let s = 0;
        const P = geo.positions, N = geo.normals, T = geo.tints, I = geo.indices;
        for (let i = 0; i < I.length; i += 3) {
            const a = I[i], b = I[i + 1], c = I[i + 2];
            if (T[a * 4 + 3] !== 3 || N[a * 4 + 1] < 120 || P[a * 3 + 1] !== FLOOR + 1) continue;
            const u = [P[b * 3] - P[a * 3], P[b * 3 + 2] - P[a * 3 + 2]], w = [P[c * 3] - P[a * 3], P[c * 3 + 2] - P[a * 3 + 2]];
            s += Math.abs(u[0] * w[1] - u[1] * w[0]) / 2;
        }
        return s;
    };
    const check = (ok, line) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${line}`); };
    // A square n across at (x0, z0), levels FLOOR+1 … FLOOR+h, on a floor of stone; `at` picks each cell's block (0: none).
    const world = (x0, z0, n, at, h = 4) => makeWorld((x, y, z) => y <= FLOOR ? 3
        : y <= FLOOR + h && x >= x0 && x < x0 + n && z >= z0 && z < z0 + n ? at(x - x0, z - z0) : 0);

    // Squares of trunk wood: one round log.
    const roundCheck = (name, v, x0, z0, n, h = 4) => {
        const geo = woodMesh(v), tris = woodTris(geo);
        const R = n / 2 - 1 / 16, cx = x0 + n / 2, cz = z0 + n / 2, top = FLOOR + 1 + h;
        const [lo, hi] = reach(tris, cx, cz, FLOOR + 1.3, top - 0.3);
        let far = 0;
        for (const t of tris) for (const q of [t.A, t.B, t.C]) if (q[1] > FLOOR + 1) far = Math.max(far, Math.hypot(q[0] - cx, q[2] - cz));
        const disc = level(tris, top - 0.05, top + 0.05, 1), inner = level(tris, FLOOR + 1.2, top - 0.2);
        const open = openEdges(tris), inward = facingIn(tris), ft = floorTop(geo);
        check(tris.length > 0 && Math.abs(lo - R) < 0.01 && Math.abs(hi - R) < 0.01 && far <= R + 0.01 && disc > Math.PI * (R - 0.3) ** 2 && disc < Math.PI * R * R
            && inner === 0 && open === 0 && inward === 0 && ft === 256,
            `${name}  bark ${lo.toFixed(3)} … ${hi.toFixed(3)} of ${R.toFixed(3)}, reach ${far.toFixed(3)}, top ${disc.toFixed(2)} of ${(Math.PI * R * R).toFixed(2)} (its rim rounded off), ends inside ${inner.toFixed(2)}, ${open} open edges, ${inward} facing in, floor's top ${ft}`);
    };
    roundCheck('a 3 x 3 of blocks of wood is one round log: closed, facing out, its top a disc, no end between its levels, the floor under it shown', world(4, 4, 3, () => 1190), 4, 4, 3);
    roundCheck('… and a 2 x 2 of trunk pieces', world(4, 4, 2, () => 6), 4, 4, 2);
    roundCheck('… and a 5 x 5 of both, one wood', world(3, 6, 5, (x, z) => ((x + z) % 2 ? 6 : 1190)), 3, 6, 5);
    roundCheck('a 2 x 2 two levels high is a log', world(4, 4, 2, () => 1190, 2), 4, 4, 2, 2);
    // Not a square, too big, two woods, or a floor of logs (a square must go on up as many levels as it is wide, 3 at most): blocks.
    const notRound = (name, v, cx, cz, R) => {
        const tris = woodTris(woodMesh(v));
        let far = 0;
        for (const t of tris) for (const q of [t.A, t.B, t.C]) far = Math.max(far, Math.hypot(q[0] - cx, q[2] - cz));
        check(tris.length > 0 && far > R + 0.2, `${name}  reach ${far.toFixed(3)}`);
    };
    notRound('a 3 x 3 with a corner gone is blocks', world(4, 4, 3, (x, z) => (x === 2 && z === 2 ? 0 : 1190)), 5.5, 5.5, 1.4375);
    notRound('a 6 x 6 is blocks', world(4, 4, 6, () => 1190), 7, 7, 2.9375);
    notRound('a 2 x 2 of two woods is blocks', world(4, 4, 2, (x) => (x ? 1191 : 1190)), 5, 5, 0.9375);
    notRound('a 3 x 3 one level high (a floor of logs) is blocks', world(4, 4, 3, () => 1190, 1), 5.5, 5.5, 1.4375);
    notRound('… and two high', world(4, 4, 3, () => 1190, 2), 5.5, 5.5, 1.4375);
    notRound('a 2 x 2 one level high is blocks', world(4, 4, 2, () => 1190, 1), 5, 5, 0.9375);
    // A trunk thinning from r 7 to r 6 as it rises: one log, narrowing, no end where it changes.
    {
        const v = makeWorld((x, y, z) => y <= FLOOR ? 3 : y <= FLOOR + 6 && x >= 4 && x < 6 && z >= 4 && z < 6 ? (y <= FLOOR + 3 ? 6 : 8) : 0);
        const tris = woodTris(woodMesh(v)), R7 = 1 - 1 / 16, R6 = 1 - 2 / 16;
        const [, h1] = reach(tris, 5, 5, FLOOR + 1.3, FLOOR + 2.7), [, h3] = reach(tris, 5, 5, FLOOR + 5.3, FLOOR + 6.7);
        const inner = level(tris, FLOOR + 1.2, FLOOR + 6.8), open = openEdges(tris), inward = facingIn(tris);
        check(Math.abs(h1 - R7) < 0.01 && Math.abs(h3 - R6) < 0.01 && inner === 0 && open === 0 && inward === 0,
            `a 2 x 2 trunk that thins from r 7 to r 6 is one log, with no end where it changes  ${h1.toFixed(4)} → ${h3.toFixed(4)}, ends inside ${inner.toFixed(3)}, ${open} open, ${inward} facing in`);
    }
    // A 3 x 3 under a 2 x 2 at its corner: one log, the bigger going over into the smaller, no end between.
    {
        const v = makeWorld((x, y, z) => y <= FLOOR ? 3
            : y <= FLOOR + 3 ? (x >= 4 && x < 7 && z >= 4 && z < 7 ? 1190 : 0)
            : y <= FLOOR + 7 && x >= 4 && x < 6 && z >= 4 && z < 6 ? 1190 : 0);
        const tris = woodTris(woodMesh(v)), R2 = 1 - 1 / 16, R3 = 1.5 - 1 / 16;
        const [, hb] = reach(tris, 5.5, 5.5, FLOOR + 1.3, FLOOR + 2.5), [lt, ht] = reach(tris, 5, 5, FLOOR + 6, FLOOR + 7.7);
        const inner = level(tris, FLOOR + 3.5, FLOOR + 4.5), open = openEdges(tris), inward = facingIn(tris);
        check(Math.abs(hb - R3) < 0.01 && Math.abs(lt - R2) < 0.01 && Math.abs(ht - R2) < 0.01 && inner === 0 && open === 0 && inward === 0,
            `a 3 x 3 under a 2 x 2 goes over into it, with no end between  ${hb.toFixed(3)} under, ${lt.toFixed(3)} … ${ht.toFixed(3)} over, ends at the join ${inner.toFixed(3)}, ${open} open, ${inward} facing in`);
    }
    // … and a 2 x 2 with one branch on top tapers into the branch: no top of its own.
    {
        const v = makeWorld((x, y, z) => y <= FLOOR ? 3 : y <= FLOOR + 4 && x >= 4 && x < 6 && z >= 4 && z < 6 ? 6
            : y === FLOOR + 5 && x === 5 && z === 5 ? 9 : 0);
        const tris = woodTris(woodMesh(v));
        let far = 0;
        for (const t of tris) for (const q of [t.A, t.B, t.C]) if (q[1] > FLOOR + 5.2) far = Math.max(far, Math.hypot(q[0] - 5.5, q[2] - 5.5));
        const disc = level(tris, FLOOR + 4.8, FLOOR + 5.2, 1), open = openEdges(tris), inward = facingIn(tris);
        check(far < 0.34 && disc < 0.3 && open === 0 && inward === 0,
            `a 2 x 2 with a branch on it tapers into the branch  over the log ${far.toFixed(3)} out, flat top ${disc.toFixed(3)}, ${open} open, ${inward} facing in`);
    }
    // Across a chunk's edge: each chunk draws its part, and the two are one closed surface — a log, and a limb climbing over the edge.
    {
        const A = makeWorld((x, y, z) => y <= FLOOR ? 3
            : y <= FLOOR + 4 && x === 15 && (z === 7 || z === 8) ? 1190
            : x === 14 && z === 2 && y <= FLOOR + 3 ? 8 : x === 15 && z === 2 && y === FLOOR + 3 ? 10 : 0);
        const B = makeWorld((x, y, z) => y <= FLOOR ? 3
            : y <= FLOOR + 4 && x === 0 && (z === 7 || z === 8) ? 1190
            : (x === 0 && z === 2 && y === FLOOR + 3) ? 10 : (x === 0 && z === 2 && y === FLOOR + 4) || (x === 1 && z === 2 && y === FLOOR + 4) ? 9
            : (x === 1 && z === 3 && y === FLOOR + 4) || (x === 2 && z === 3 && y === FLOOR + 4) ? 11 : 0);
        const ta = woodTris(woodMesh(A, 0, { '1,0': B }), 0), tb = woodTris(woodMesh(B, 1, { '-1,0': A }), 16);
        const both = [...ta, ...tb], open = openEdges(both), inward = facingIn(both);
        const [lo, hi] = reach(both, 16, 8, FLOOR + 1.3, FLOOR + 4.7, 2);
        check(ta.length > 0 && tb.length > 0 && open === 0 && inward === 0 && Math.abs(lo - 0.9375) < 0.01 && Math.abs(hi - 0.9375) < 0.01,
            `a 2 x 2 and a limb across a chunk's edge: each chunk draws its part, and they are one closed surface  ${open} open edges, ${inward} facing in, the log ${lo.toFixed(3)} … ${hi.toFixed(3)}`);
    }
    // A limb lying on the ground rests on it, evenly: no root under every block of it.
    {
        const v = makeWorld((x, y, z) => y <= FLOOR ? 3 : x === 4 && z === 8 && y <= FLOOR + 4 ? 8 : x > 4 && x <= 12 && z === 8 && y === FLOOR + 1 ? 9 : 0);
        const tris = woodTris(woodMesh(v));
        let low = Infinity;
        const tops = new Map();
        for (const t of tris) for (const q of [t.A, t.B, t.C]) if (q[0] > 7 && q[0] < 11) {
            low = Math.min(low, q[1]);
            const b = Math.floor(q[0] * 4);
            tops.set(b, Math.max(tops.get(b) ?? -Infinity, q[1]));
        }
        const tv = [...tops.values()], bump = Math.max(...tv) - Math.min(...tv);
        const open = openEdges(tris), inward = facingIn(tris);
        check(low > FLOOR + 1 - 0.12 && low < FLOOR + 1 + 0.02 && bump < 0.06 && open === 0 && inward === 0,
            `a limb lying on the ground rests on it, evenly  its underside ${(low - FLOOR - 1).toFixed(3)} from the ground, its top within ${bump.toFixed(3)}, ${open} open, ${inward} facing in`);
    }
    // A tree of branches — a trunk, a bend, a fork, a staircase limb up and across — is one closed surface, facing out.
    {
        const put = new Map();
        const at = (x, y, z, id) => put.set(`${x},${FLOOR + y},${z}`, id);
        for (let y = 1; y <= 4; y++) at(8, y, 8, y <= 2 ? 6 : 8);
        at(8, 5, 8, 10); at(8, 6, 8, 9); at(8, 7, 8, 11);
        at(9, 4, 8, 10); at(10, 4, 8, 9); at(10, 5, 8, 9); at(11, 5, 8, 11); at(11, 6, 8, 11);
        at(8, 3, 7, 10); at(8, 3, 6, 9); at(7, 3, 6, 9); at(7, 4, 6, 11); at(7, 4, 5, 11);
        const v = makeWorld((x, y, z) => y <= FLOOR ? 3 : put.get(`${x},${y},${z}`) ?? 0);
        const geo = woodMesh(v), tris = woodTris(geo), open = openEdges(tris), inward = facingIn(tris);
        check(tris.length > 500 && open === 0 && inward === 0, `a tree of branches is one closed surface, facing out  ${tris.length} triangles, ${open} open edges, ${inward} facing in`);
        // Its vertices are on the wood's surface (the field there is 0): nearly all of them exactly,
        // and the few held in their little cell where the surface turns sharply (a cut end's rim)
        // within that cell's reach of it.
        const P = geo.positions, T = geo.tints, wood = m2._wood;
        let n = 0, near = 0, worst = 0;
        for (let k = 0; k < P.length / 3; k++) {
            if (!isWood(T[k * 4 + 3])) continue;
            const x = P[3 * k], y = P[3 * k + 1], z = P[3 * k + 2];
            const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
            const d = Math.abs(wood._field(fx, fy, fz, x - fx, y - fy, z - fz));
            n++; if (d < 0.01) near++; worst = Math.max(worst, d);
        }
        check(n > 0 && near >= 0.95 * n && worst < 0.22, `the tree's vertices are on its surface  ${near} of ${n} within 0.01, the furthest ${worst.toFixed(3)}`);
    }
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
