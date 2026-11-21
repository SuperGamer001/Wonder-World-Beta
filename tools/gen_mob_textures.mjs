// Paints the mob textures (data/textures/entities/*.png) from the model
// definitions in src/scripts/engine/MobModelDefs.js.
//
//   node tools/gen_mob_textures.mjs            (npm run mobtex)
//   node tools/gen_mob_textures.mjs --only quiddle_hat    (only the files whose names match)
//   node tools/gen_mob_textures.mjs --serial   (in this one process; else it is shared out
//                                               among as many as the machine has cores)
//
// Every texel of a model lies somewhere on a shape, so a painter is asked for a
// colour at a point *on the model* — "the texel at (x, y, z), facing this way,
// on the head" — rather than at a place in the atlas. That is what lets a cow's
// patches or the hem of a dress run from one shape onto the next without a
// seam, and what keeps the painters readable ("below y 1.2 it is hoof").
// Features that have a place — an eye, a nostril — are put at the model's
// marks (MobShapes: Builder.mark), the same points the animators use.
//
// The layout comes from the model (shape.patches, surfacePoint), so re-run
// this after changing a model's shapes. A layer's file holds only the patches
// it colours, each with a border of its own edge carried on outward, packed
// close; layers.json says where each patch is in it (MobModels lays them out
// again for each look, in a texture of the patches that look wears). The PNGs
// are ordinary files: once they look right they can be touched up by hand, or
// replaced by a gamepack — but running this again repaints them.
//
// The game shades every mob by the sun, so the painters leave the light alone:
// what they paint is what the thing is made of — the lie of a coat, the curl
// of a fleece, the weave of a hat — and a darker tone only where one shape
// tucks in under another.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MODELS } from '../src/scripts/engine/MobModelDefs.js';
import { surfacePoint, layoutKey, packCells } from '../src/scripts/engine/MobShapes.js';
import { paintQuiddle } from './quiddle_textures.mjs';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'textures', 'entities');
fs.mkdirSync(OUT, { recursive: true });
// --only <text>: paint only the files whose names contain it (the others are left as they are).
const ONLY = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
// --shard k/n: paint every nth file, starting at the kth (one of the processes the work is shared among).
const SHARD = process.argv.includes('--shard') ? (([k, n]) => ({ k: +k, n: +n }))(process.argv[process.argv.indexOf('--shard') + 1].split('/')) : null;
const INDEX_FILE = path.join(OUT, 'layers.json');

/**
 * The end of a run: where every patch is in every layer's file (layers.json; a
 * run with --only keeps what the others' files said), what layout they were
 * painted for (layout.json), and no file left that is no longer made.
 */
function finishUp(index, made) {
    let all = index;
    if (ONLY && fs.existsSync(INDEX_FILE)) {
        all = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
        for (const [m, files] of Object.entries(index)) Object.assign(all[m] ??= {}, files);
    }
    fs.writeFileSync(INDEX_FILE, '{\n' + Object.entries(all).map(([m, files]) => `  "${m}": {\n` + Object.keys(files).sort().map(k => `    "${k}": ${JSON.stringify(files[k])}`).join(',\n') + '\n  }').join(',\n') + '\n}\n');
    // What these were painted for (MobShapes: layoutKey), so the game can tell when a model has moved on.
    fs.writeFileSync(path.join(OUT, 'layout.json'), JSON.stringify(Object.fromEntries(Object.entries(MODELS).map(([name, m]) => [name, layoutKey(m)])), null, 2) + '\n');
    if (!ONLY) for (const f of fs.readdirSync(OUT)) if (f.endsWith('.png') && !made.includes(f.slice(0, -4))) fs.unlinkSync(path.join(OUT, f));   // a look that is no longer made
    let bytes = 0;
    for (const f of new Set(made)) { try { bytes += fs.statSync(path.join(OUT, f + '.png')).size; } catch { /* not made this run */ } }
    console.log(`${new Set(made).size} textures → ${OUT} (${(bytes / 1048576).toFixed(1)} MB)`);
}

// Shared out: a process for each core, each painting its share; then the index put together.
if (!SHARD && !process.argv.includes('--serial')) {
    const n = Math.max(1, Math.min(os.availableParallelism?.() ?? os.cpus().length, 12)), t0 = Date.now();
    await Promise.all(Array.from({ length: n }, (_, k) => new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--shard', `${k}/${n}`, ...(ONLY ? ['--only', ONLY] : [])], { stdio: ['ignore', 'ignore', 'inherit'] });
        child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`painter ${k} of ${n} failed (${code})`)));
    })));
    const index = {};
    let made = [];
    for (let k = 0; k < n; k++) {
        const file = path.join(OUT, `.layers.${k}.json`), part = JSON.parse(fs.readFileSync(file, 'utf8'));
        for (const [m, files] of Object.entries(part.index)) Object.assign(index[m] ??= {}, files);
        made = part.made;
        fs.unlinkSync(file);
    }
    finishUp(index, made);
    console.log(`  painted in ${((Date.now() - t0) / 1000).toFixed(0)} s by ${n} processes`);
    process.exit(0);
}

// ── PNG ──────────────────────────────────────────────────────────────────────
function crc32(buf) {
    let c, crc = ~0;
    for (let n = 0; n < buf.length; n++) {
        c = (crc ^ buf[n]) & 0xff;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crc = (crc >>> 8) ^ c;
    }
    return ~crc >>> 0;
}
function chunk(type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
}
function writePng(file, w, h, rgba) {
    const raw = Buffer.alloc((w * 4 + 1) * h);
    for (let y = 0; y < h; y++) {
        raw[y * (w * 4 + 1)] = 0;
        rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    fs.writeFileSync(file, Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
    ]));
}

// ── Colour and noise ─────────────────────────────────────────────────────────
const hex = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
const fract = (x) => x - Math.floor(x);
const hash = (x, y, z, s = 0) => fract(Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + s * 19.19) * 43758.5453);
const smooth = (t) => t * t * (3 - 2 * t);
const clamp01 = (x) => x < 0 ? 0 : x > 1 ? 1 : x;
/** 0 below a, 1 above b, eased between (a may be the greater: then it falls). */
const step = (a, b, x) => smooth(clamp01((x - a) / (b - a)));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Value noise at a point of the model; `cell` px across. 0 … 1. */
function noise(p, cell, seed = 0) {
    const x = p[0] / cell, y = p[1] / cell, z = p[2] / cell;
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const fx = smooth(x - xi), fy = smooth(y - yi), fz = smooth(z - zi);
    let v = 0;
    for (let k = 0; k < 8; k++) {
        const dx = k & 1, dy = (k >> 1) & 1, dz = (k >> 2) & 1;
        v += hash(xi + dx, yi + dy, zi + dz, seed) * (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz);
    }
    return v;
}
/** Noise in three sizes: blotches with ragged edges. */
const blotch = (p, cell, seed) => noise(p, cell, seed) * 0.62 + noise(p, cell * 0.42, seed + 1) * 0.26 + noise(p, cell * 0.16, seed + 2) * 0.12;
/** Noise drawn out along `dir` (a unit vector): hair, the grain of cloth. `long` times as long as it is wide. */
function streak(p, dir, cell, long, seed) {
    const d = dot(p, dir) * (1 - 1 / long);
    return noise([p[0] - dir[0] * d, p[1] - dir[1] * d, p[2] - dir[2] * d], cell, seed);
}
/** Distance to the nearest of a scatter of points, one to a cell: 0 at a point … about 1 between them. */
function cells(p, cell, seed) {
    const x = p[0] / cell, y = p[1] / cell, z = p[2] / cell;
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    let best = 9;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const cx = xi + dx, cy = yi + dy, cz = zi + dz;
        const d = Math.hypot(cx + hash(cx, cy, cz, seed) - x, cy + hash(cx, cy, cz, seed + 1) - y, cz + hash(cx, cy, cz, seed + 2) - z);
        if (d < best) best = d;
    }
    return best;
}

/** How much of that grain a model gets: the animals all of it, a Quiddle (drawn smooth, its texture filtered) little. */
let GRAIN = 1;
/** The finish every surface gets: a little grain, a different speck for every texel. */
function finish(c, t, grain = 0.05) {
    const k = 1 + (hash(t.ax, t.ay, 0, 3) - 0.5) * grain * GRAIN * 2;
    return [c[0] * k, c[1] * k, c[2] * k, 255];
}
/** How far a surface is turned under: 0 level or above … 1 facing straight down. */
const under = (t) => Math.max(0, -t.n[1]);
/** Distance from a mark that is on both sides of the model. */
const fromMark = (p, m) => Math.hypot(Math.abs(p[0]) - m[0], p[1] - m[1], p[2] - m[2]);

/**
 * The directions of a head, from its marks: where a point is along it (`s`,
 * px from the poll toward the nose) and above or below its middle line (`v`,
 * + toward the forehead).
 */
function headFrame(model) {
    const o = model.marks.poll, n = model.marks.nose;
    const d = [n[0] - o[0], n[1] - o[1], n[2] - o[2]], l = Math.hypot(d[0], d[1], d[2]);
    const ax = [d[0] / l, d[1] / l, d[2] / l], up = [0, ax[2], -ax[1]];
    return (p) => {
        const q = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
        return { s: dot(q, ax), v: dot(q, up), len: l };
    };
}

/**
 * Paint one layer of a model: `fn(texel)` → [r, g, b] / [r, g, b, a] / null
 * (clear). A texel knows the shape it is on (`tag`, `part`), which patch of it
 * and where in that (`kind`, `face` or `end`; `i`, `j` of `w` × `h`; `a`, `b`
 * as fractions), and where it is on the model and which way it faces (`p`, `n`).
 * `ss` > 1 asks each texel ss × ss times, across it, and keeps the average: the
 * edge of anything drawn (a collar, a belt, where hair is cut) then falls
 * smoothly across the texels it crosses instead of in steps. For a model whose
 * texture is filtered (a Quiddle); texel art keeps its hard edges. `only`
 * (shape → whether this layer can colour it) skips the rest of the model: a
 * hat's layer has nothing to say about the legs.
 *
 * The file holds the patches the layer colours and no others, each with a
 * border `model.gutter` texels wide that carries its edge on outward — so a
 * filtered texture, and its smaller levels, find the patch's own colour just
 * past its edge — packed close; INDEX says where each is.
 */
let CALLS = 0;
const INDEX = {};
function paint(model, file, fn, ss = 1, only = null) {
    const turn = CALLS++;
    if ((ONLY && !file.includes(ONLY)) || (SHARD && turn % SHARD.n !== SHARD.k)) { made.push(file); return file; }
    const G = model.gutter, pt = [], sum = [0, 0, 0, 0], cells = [];
    for (const shape of model.shapes) {
        const part = model.parts[shape.part].name;
        if (only && !only(shape, part)) continue;
        for (const patch of shape.patches) {
            const cw = patch.w + 2 * G, ch = patch.h + 2 * G, buf = Buffer.alloc(cw * ch * 4);
            let any = false;
            for (let j = 0; j < patch.h; j++) for (let i = 0; i < patch.w; i++) {
                const ax = patch.x + i, ay = patch.y + j, o = ((j + G) * cw + i + G) * 4;
                sum[0] = sum[1] = sum[2] = sum[3] = 0;
                for (let sj = 0; sj < ss; sj++) for (let si = 0; si < ss; si++) {
                    const a = (i + (si + 0.5) / ss) / patch.w, b = (j + (sj + 0.5) / ss) / patch.h;
                    surfacePoint(model, shape, patch, a, b, pt);
                    const t = {
                        part, tag: shape.tag, shape, patch, kind: patch.kind, face: patch.face, end: patch.end,
                        i, j, w: patch.w, h: patch.h, a, b, ax, ay,
                        p: [pt[0], pt[1], pt[2]], n: [pt[3], pt[4], pt[5]],
                    };
                    let c = fn(t);
                    if (!c) continue;
                    if (c.length === 3) c = finish(c, t);
                    const w = c[3] / 255;
                    sum[0] += c[0] * w; sum[1] += c[1] * w; sum[2] += c[2] * w; sum[3] += c[3];
                }
                if (sum[3] <= 0) continue;
                any = true;
                const k = 255 / sum[3];
                for (let q = 0; q < 3; q++) buf[o + q] = Math.max(0, Math.min(255, Math.round(sum[q] * k)));
                buf[o + 3] = Math.max(0, Math.min(255, Math.round(sum[3] / (ss * ss))));
            }
            if (!any) continue;
            // The border: each texel of it the colour of the nearest of the patch's own.
            for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
                if (x >= G && x < G + patch.w && y >= G && y < G + patch.h) continue;
                const sx = Math.min(Math.max(x, G), G + patch.w - 1), sy = Math.min(Math.max(y, G), G + patch.h - 1);
                buf.copy(buf, (y * cw + x) * 4, (sy * cw + sx) * 4, (sy * cw + sx) * 4 + 4);
            }
            cells.push({ id: patch.id, w: patch.w, h: patch.h, buf });
        }
    }
    const pk = packCells(cells.map(c => [c.w, c.h]), G);
    const W = Math.max(1, pk.width), H = Math.max(1, pk.height), img = Buffer.alloc(W * H * 4);
    cells.forEach((c, k) => {
        const x0 = pk.xy[k * 2] - G, y0 = pk.xy[k * 2 + 1] - G, cw = c.w + 2 * G;
        for (let y = 0; y < c.h + 2 * G; y++) c.buf.copy(img, ((y0 + y) * W + x0) * 4, y * cw * 4, (y + 1) * cw * 4);
    });
    writePng(path.join(OUT, file + '.png'), W, H, img);
    (INDEX[model.name] ??= {})[file] = [W, H, ...cells.flatMap((c, k) => [c.id, pk.xy[k * 2], pk.xy[k * 2 + 1]])];
    return file;
}

const made = [];
const BLACK = hex(0x0c0a09), SHINE = hex(0xf6f3ec);
const FACE_PY = 2, FACE_NY = 3;

/**
 * An eye, drawn texel by texel on the grid of the shape it is on, so that it
 * is sharp and the same on both sides of the head. `rows` is the eye as it is
 * seen from its own side with the nose to the right — a letter a texel, top
 * row first, a space where the coat shows through — and it is centred on the
 * texel nearest the model's `mark`. Returns (texel) => the letter there, or
 * nothing.
 */
function pixelEye(model, tag, mark, rows) {
    const shape = model.shapes.find(s => s.tag === tag), side = shape.patches[0], pt = [];
    const at = [null, null], near = [Infinity, Infinity];
    for (let j = 0; j < side.h; j++) for (let i = 0; i < side.w; i++) {
        surfacePoint(model, shape, side, (i + 0.5) / side.w, (j + 0.5) / side.h, pt);
        for (let s = 0; s < 2; s++) {
            const d = Math.hypot(pt[0] - (s ? -mark[0] : mark[0]), pt[1] - mark[1], pt[2] - mark[2]);
            if (d < near[s]) { near[s] = d; at[s] = [i, j]; }
        }
    }
    const w = rows[0].length, h = rows.length;
    return (t) => {
        if (t.shape !== shape || t.kind !== 'side') return null;
        // Along the shape is toward the nose; round it is up on the one side and down on the other.
        const s = t.p[0] < 0 ? 1 : 0, c = at[s];
        const x = t.j - c[1] + (w >> 1), y = ((h - 1) >> 1) - (s ? 1 : -1) * (t.i - c[0]);
        const ch = x >= 0 && x < w && y >= 0 && y < h ? rows[y][x] : ' ';
        return ch === ' ' ? null : ch;
    };
}

// ── Cow ──────────────────────────────────────────────────────────────────────
{
    const M = MODELS.cow, head = headFrame(M), NOSE = M.marks.nose;
    // Big, dark and wet, under a heavy lid.
    const eye = pixelEye(M, 'head', M.marks.eye, [' LLLL ', 'LKKSKl', 'lKKKKl', ' llll ']);
    const LIE = [0, -0.5, -0.866];           // the way the coat lies: back and down
    const coats = [
        // Red and white: a white face, belly, legs and switch.
        { hair: hex(0x9a5230), white: hex(0xf0eadc), muzzle: hex(0xe2aa9c), nostril: hex(0x6a3a33), horn: hex(0xe6dcc4), hoof: hex(0x9b8a72), seed: 11 },
        // Black and white, in patches.
        { hair: hex(0x242328), white: hex(0xf2f0ea), muzzle: hex(0xd9a39b), nostril: hex(0x35221f), horn: hex(0xdcd4c2), hoof: hex(0x2b2623), seed: 29 },
        // Fawn, shading to brown at the shoulders, the head and the legs; a dark muzzle in a pale ring.
        { hair: hex(0xb98b5c), white: hex(0xe6d2ae), muzzle: hex(0x2e2826), nostril: hex(0x100e0d), horn: hex(0xd8cdb6), hoof: hex(0x2a2421), seed: 47 },
    ];
    coats.forEach((coat, n) => made.push(paint(M, `cow_${n + 1}`, (t) => {
        const p = t.p, y = p[1];
        const k = blotch(p, 9, coat.seed);
        const h = t.tag === 'head' ? head(p) : null;
        // The coat here: hair or white.
        let c;
        if (n === 0) {
            const low = y + (k - 0.5) * 5;                    // a ragged line along the flank
            let white = low < 12.2 || k > 0.64;
            if (t.tag === 'leg') white = y < 8.5 + (k - 0.5) * 5 || white;
            if (t.tag === 'head') white = h.s > 0.9 + Math.abs(p[0]) * 0.5 + (k - 0.5) * 1.6;
            if (t.tag === 'tail') white = y < 9.4;
            c = white ? coat.white : coat.hair;
        } else if (n === 1) {
            let black = k > 0.5;
            if (t.tag === 'leg') black = black && y > 6.5 + (k - 0.5) * 6;
            if (t.tag === 'head') black = !(Math.abs(p[0]) < 0.95 - h.s * 0.05 && h.v > 0.2 && h.s > 0.4);      // a blaze down the face
            if (t.tag === 'tail') black = y > 9.4;
            c = black ? coat.hair : coat.white;
        } else {
            const brown = hex(0x6f4a2e);
            let dark = step(4, 10, p[2]) * 0.3 + step(13, 21, y) * 0.12 + (k - 0.5) * 0.3;
            if (t.tag === 'leg') dark = 0.2 + step(9, 3, y) * 0.4;
            if (t.tag === 'head') dark = 0.38 + step(3.5, 6.5, h.s) * 0.2;
            if (t.tag === 'tail') dark = y < 9.4 ? 1.1 : 0.25;
            c = mix(coat.hair, brown, clamp01(dark));
            c = mix(c, coat.white, step(12.5, 9.5, y) * 0.6 * (t.tag === 'body' || t.tag === 'udder' ? 1 : 0));   // paler underneath
        }
        // Hair has a lie to it, and is a shade darker where it is turned under.
        const lie = 1 + (streak(p, LIE, 0.9, 5, coat.seed + 5) - 0.5) * 0.2;
        const coatHere = () => finish(mul(c, lie * (1 - 0.13 * under(t))), t);

        switch (t.tag) {
            case 'leg': {
                if (y < 1.2) {                                        // the hoof, cloven in front
                    const cleft = Math.abs(Math.abs(p[0]) - 3.55) < 0.14 && t.n[2] > 0.5;
                    return finish(mul(coat.hoof, cleft ? 0.55 : 0.92 + streak(p, [0, 1, 0], 0.5, 4, 3) * 0.16), t, 0.03);
                }
                if (y < 1.55) return finish(mix(c, coat.hoof, 0.55), t);                         // the coronet
                // Darker up inside, where the leg goes into the body.
                const inside = t.n[0] * Math.sign(p[0]) < -0.3 ? 0.9 : 1;
                return finish(mul(c, lie * inside * (1 - 0.1 * step(10.5, 13.5, y))), t);
            }
            case 'udder': return finish(mul(hex(0xe3a79d), 1 - 0.1 * under(t)), t, 0.03);
            case 'horn':  return finish(mix(coat.horn, hex(0x3a332d), step(23.0, 24.2, y)), t, 0.03);
            case 'ear':
                // Its hollow faces forward: bare skin, with a fringe of hair round it.
                if (t.n[2] > 0.45 && Math.abs(p[0]) > 2.3 && Math.abs(p[0]) < 4.8) return finish(mix(hex(0xd9a097), c, 0.25), t, 0.03);
                return coatHere();
            case 'tail':
                if (y < 9.4) return finish(mul(c, 0.8 + streak(p, [0, 1, 0], 0.4, 6, 7) * 0.35), t, 0.03);   // the switch: long hair
                return coatHere();
            case 'head': {
                const e = eye(t);
                if (e) {
                    const lid = n === 1 ? mul(coat.hair, 0.7) : mix(c, hex(0x2a1c14), 0.6);
                    return finish(e === 'K' ? hex(0x140d09) : e === 'S' ? SHINE : e === 'L' ? lid : mix(lid, c, 0.4), t, 0.02);
                }
                if (h.s > 6.75) {
                    // The muzzle: bare, moist skin; nostrils to either side, the mouth below.
                    let m = coat.muzzle;
                    if (Math.hypot(Math.abs(p[0]) - 0.95, p[1] - NOSE[1] - 0.35, p[2] - NOSE[2] + 0.2) < 0.36) m = coat.nostril;
                    else if (h.v < -0.5 && h.v > -0.78) m = mul(m, 0.62);
                    return finish(mul(m, 1 - 0.1 * under(t)), t, 0.035);
                }
                if (n === 2 && h.s > 5.6) return finish(mul(coat.white, lie), t);                 // the pale ring
                if (h.s > 4.6 && h.v < -0.55 && h.v > -0.8) return finish(mul(c, 0.7), t);        // the line of the mouth
                return coatHere();
            }
        }
        return coatHere();
    })));
}

// ── Pig ──────────────────────────────────────────────────────────────────────
{
    const M = MODELS.pig, head = headFrame(M), NOSE = M.marks.nose;
    // Small and deep-set.
    const eye = pixelEye(M, 'head', M.marks.eye, [' LL ', 'lKSl', ' KK ']);
    const LIE = [0, -0.3, -0.954];
    const coats = [
        { skin: hex(0xe9a99d), dark: null, snout: hex(0xf2b8ae), horn: hex(0xcbb99a), seed: 5 },                 // pink
        { skin: hex(0xe6a89c), dark: hex(0x2d292a), snout: hex(0x4a3d3c), horn: hex(0x2c2623), seed: 17 },       // saddleback: black, belted pink
        { skin: hex(0xa5633c), dark: hex(0x7e4526), snout: hex(0xc48a72), horn: hex(0x3a2a20), seed: 31 },       // ginger
    ];
    coats.forEach((coat, n) => made.push(paint(M, `pig_${n + 1}`, (t) => {
        const p = t.p, y = p[1];
        const k = blotch(p, 6, coat.seed);
        const h = t.tag === 'head' || t.tag === 'ear' ? head(p) : null;
        let c = coat.skin, bristle = 0.1;
        if (n === 1) {
            // Black fore and aft of a pink belt over the shoulders and down the forelegs.
            const belt = p[2] > 2.2 + (k - 0.5) * 2.2 && p[2] < 7.4 + (k - 0.5) * 2 && !h;
            if (!belt) { c = coat.dark; bristle = 0.16; }
        } else if (n === 2) {
            c = mix(coat.skin, coat.dark, clamp01(0.3 + (k - 0.5) * 1.2 + step(11, 13, y) * 0.3));
            bristle = 0.22;
        }
        // Paler and pinker underneath; a crease where the jowl meets the shoulder.
        if (n !== 1 || c === coat.skin) c = mix(c, mul(coat.skin, 1.07), step(7, 4.5, y) * 0.4);
        const hair = 1 + (streak(p, LIE, 0.7, 6, coat.seed + 3) - 0.5) * bristle * 2;
        const hide = () => finish(mul(c, hair * (1 - 0.12 * under(t))), t, 0.04);

        switch (t.tag) {
            case 'leg':
                if (y < 0.85) return finish(mul(coat.horn, 0.9 + streak(p, [0, 1, 0], 0.4, 4, 2) * 0.2), t, 0.03);   // the trotter
                return finish(mul(c, hair * (1 - 0.12 * step(4.5, 7, y)) * (t.n[0] * Math.sign(p[0]) < -0.3 ? 0.9 : 1)), t, 0.04);
            case 'ear':
                // Thin enough to show the blood in it; pinker in the hollow, which faces forward.
                if (t.n[2] > 0.3) return finish(mix(n === 1 ? hex(0x5a4644) : mix(coat.skin, hex(0xe08d88), 0.5), c, 0.2), t, 0.03);
                return hide();
            case 'tail': return finish(mul(n === 1 ? coat.dark : coat.skin, 0.95), t, 0.03);
            case 'neck':
                return finish(mul(c, hair * (1 - 0.12 * under(t)) * (1 - 0.1 * step(0.35, 0, Math.abs(p[2] - 7.2)) * step(9, 6, y))), t, 0.04);
            case 'head': {
                if (t.kind === 'cap') {
                    // The disc of the snout, and its two nostrils.
                    const nostril = Math.hypot((Math.abs(p[0]) - 0.62) * 1.6, h.v - 0.05) < 0.44;
                    return finish(nostril ? mul(coat.snout, 0.35) : mul(coat.snout, 0.97 - 0.07 * Math.hypot(p[0], h.v) / 1.5), t, 0.03);
                }
                const e = eye(t);
                if (e) return finish(e === 'K' ? hex(0x150e0a) : e === 'S' ? hex(0x6b6a70) : mul(c, e === 'L' ? 0.62 : 0.8), t, 0.02);
                if (h.s > 6.9) return finish(mul(coat.snout, 0.92), t, 0.03);                      // the rim of the disc
                if (h.s > 4.4) c = mix(c, coat.snout, step(4.4, 6.5, h.s) * 0.7);
                if (h.s > 3.9 && h.v < -0.55 && h.v > -0.85) return finish(mul(c, 0.66), t, 0.03);  // the mouth
                return hide();
            }
        }
        return hide();
    })));
}

// ── Sheep ────────────────────────────────────────────────────────────────────
{
    const M = MODELS.sheep, head = headFrame(M), NOSE = M.marks.nose;
    // Amber, with a pupil that is a bar lying level.
    const eye = pixelEye(M, 'head', M.marks.eye, ['LLLL', 'AKKA', 'lAAl']);
    const coats = [
        { wool: hex(0xefe9d9), face: hex(0x2a2624), nose: hex(0x161312), seed: 3 },       // white, with a black face and legs
        { wool: hex(0x9d9a95), face: hex(0xe7e1d3), nose: hex(0xcf9c93), seed: 13 },      // grey, with a white face
        { wool: hex(0x6d4e3a), face: hex(0x3b2b21), nose: hex(0x1c1512), seed: 23 },      // brown
    ];
    coats.forEach((coat, n) => made.push(paint(M, `sheep_${n + 1}`, (t) => {
        const p = t.p, y = p[1];
        // A fleece is locks, each a little dome: light on its top, shadow between it and the next.
        const wool = () => {
            const d = cells(p, 1.25, coat.seed), top = cells([p[0], p[1] - 0.35, p[2]], 1.25, coat.seed);
            const lock = 0.84 + 0.17 * step(0.62, 0.2, d) + (top - d) * 0.22;
            const dull = 1 - 0.1 * step(9, 6, y) - 0.1 * under(t) + (noise(p, 5, coat.seed + 4) - 0.5) * 0.1;
            return finish(mul(coat.wool, lock * dull), t, 0.03);
        };
        const hair = (c, grain = 0.05) => finish(mul(c, (0.93 + streak(p, [0, 1, 0], 0.5, 4, coat.seed + 2) * 0.14) * (1 - 0.1 * under(t))), t, grain);
        switch (t.tag) {
            case 'leg':
                if (y < 0.75) return finish(hex(0x1b1715), t, 0.04);                                // hoof
                if (y > 6.6 + (noise(p, 1.2, 9) - 0.5) * 1.4) return wool();                       // wool to the knee, ragged
                return hair(coat.face);
            case 'ear':
                if (t.n[2] > 0.45 && Math.abs(p[0]) > 2 && Math.abs(p[0]) < 4.1) return finish(mix(hex(0xc9968f), coat.face, 0.3), t, 0.03);
                return hair(mul(coat.face, 1.08));
            case 'head': {
                const h = head(p);
                const e = eye(t);
                if (e) {
                    const lid = n === 1 ? mul(coat.face, 0.5) : mix(coat.face, hex(0x8a7a6a), 0.35);
                    return finish(e === 'K' ? BLACK : e === 'A' ? hex(0xc79a3f) : e === 'L' ? lid : mix(lid, coat.face, 0.5), t, 0.02);
                }
                if (h.s > 5.3) {
                    // The nose: bare skin in a Y, a slit of a nostril to either side.
                    if (Math.abs(p[0]) < 0.14 && h.v < 0.25 && h.v > -0.7) return finish(mul(coat.nose, 0.8), t, 0.02);
                    if (Math.hypot(Math.abs(p[0]) - 0.48, p[1] - NOSE[1] - 0.22, p[2] - NOSE[2] + 0.1) < 0.3) return finish(coat.nose, t, 0.02);
                }
                if (h.s > 3.6 && h.v < -0.5 && h.v > -0.74) return finish(mul(coat.face, 0.62), t, 0.03);      // mouth
                return hair(mix(coat.face, mul(coat.face, 1.18), step(3.2, 5.6, h.s)));           // paler toward the muzzle
            }
        }
        return wool();
    })));
}

// ── Chicken ──────────────────────────────────────────────────────────────────
{
    const M = MODELS.chicken, EYE = M.marks.eye;
    // Round, bright and orange, in bare red skin.
    const eye = pixelEye(M, 'skull', EYE, ['OOO', 'OKO', 'OOO']);
    const coats = [
        { feather: hex(0xf4f1e8), edge: hex(0xd6d0c0), tail: hex(0xeeeade), bar: null, seed: 2 },             // white
        { feather: hex(0x9a4a26), edge: hex(0x5e2b18), tail: hex(0x1d2420), bar: null, seed: 9 },             // red, with a black tail
        { feather: hex(0xe9e7e0), edge: hex(0xc9c6bd), tail: hex(0xe3e1da), bar: hex(0x2a2a30), seed: 19 },   // barred
    ];
    const red = hex(0xcf2c21), shank = hex(0xe0a630);
    // Feathers lie in rows from the breast back, each overlapping the next: a
    // scallop a pixel or so long, darker along its trailing edge.
    const feathers = (t, coat, size = 0.95, c = coat.feather) => {
        const p = t.p, round = Math.atan2(p[0], p[1] - 4.9) * 2.1;
        const rowN = Math.floor(round / size), along = (p[2] + p[1] * 0.25) / size + (rowN & 1) * 0.5;
        const f = fract(along), across = fract(round / size) - 0.5;
        const tip = step(0.42, 0.05, f + across * across * 1.2);
        let col = mix(c, coat.edge, tip * 0.6);
        if (coat.bar && fract(along * 0.75 + 0.2) < 0.45) col = mix(col, coat.bar, 0.9);
        return finish(mul(col, 1 - 0.14 * under(t)), t, 0.035);
    };
    coats.forEach((coat, n) => made.push(paint(M, `chicken_${n + 1}`, (t) => {
        const p = t.p;
        switch (t.tag) {
            case 'beak': {
                if (Math.hypot(Math.abs(p[0]) - 0.2, p[1] - 8.52, p[2] - 4.2) < 0.13) return finish(hex(0x6a4a1c), t, 0);   // nostril
                return finish(mix(hex(0xe9b23a), hex(0xb9862a), step(4.5, 5.1, p[2]) * 0.7 + under(t) * 0.3), t, 0.03);
            }
            case 'comb': {
                // Five points, the tallest in the middle, cut out of the plate.
                const z = (p[2] - 2.5) / 1.8, top = 9.35 + 1.1 * (0.5 + 0.5 * Math.sin(z * Math.PI)) * (0.72 + 0.28 * Math.abs(Math.sin(z * Math.PI * 5)));
                if (p[1] > top - 0.04) return null;
                return finish(mul(red, 0.92 + 0.12 * step(9.4, 10.2, p[1])), t, 0.03);
            }
            case 'wattle': return finish(mul(red, 0.9), t, 0.03);
            case 'skull': {
                const e = eye(t);
                if (e) return finish(e === 'K' ? BLACK : hex(0xe0921f), t, 0);
                // Bare red skin about the eye and down to the beak.
                if (fromMark(p, EYE) < 0.62 || (p[2] > 3.3 && p[1] < 9.0)) return finish(mul(red, 0.95), t, 0.03);
                return feathers(t, coat, 0.6);
            }
            case 'neck': return feathers(t, coat, 0.7, n === 1 ? mix(coat.feather, hex(0xc9772e), 0.45) : coat.feather);    // hackles
            case 'wing': {
                // Coverts at the shoulder; behind them the long flight feathers, laid edge to edge.
                if (p[2] > -0.6) return feathers(t, coat, 0.8);
                const quill = fract((p[1] + p[2] * 0.35) * 1.6);
                let c = mix(coat.feather, coat.edge, quill < 0.25 ? 0.75 : 0.15);
                if (coat.bar && fract(p[2] * 0.9) < 0.4) c = mix(c, coat.bar, 0.9);
                if (n === 1) c = mix(c, coat.tail, step(-1.4, -2.8, p[2]) * 0.7);
                return finish(c, t, 0.035);
            }
            case 'tail': {
                // Sickles: long feathers fanned out from the root.
                const fan = Math.atan2(p[1] - 6.0, -(p[2] + 2.6));
                let c = mix(coat.tail, mul(coat.tail, n === 1 ? 1.6 : 0.82), fract(fan * 4.5) < 0.3 ? 1 : 0);
                if (coat.bar && fract(Math.hypot(p[1] - 6.0, p[2] + 2.6) * 0.8) < 0.42) c = mix(c, coat.bar, 0.9);
                return finish(c, t, 0.035);
            }
            case 'leg':
                if (p[1] > 2.4) return feathers(t, coat, 0.6);                                      // the thigh, in feathers
                return finish(mul(shank, fract(p[1] * 2.2) < 0.3 ? 0.78 : 1), t, 0.03);            // the shank, ringed with scales
            case 'toes': {
                // Three toes forward and one back, cut out of the plate; a dark claw on each.
                const x = Math.abs(p[0]) - 0.95, z = p[2];
                const seg = (x1, z1, x2, z2) => {
                    const dx = x2 - x1, dz = z2 - z1, k = clamp01(((x - x1) * dx + (z - z1) * dz) / (dx * dx + dz * dz));
                    return [Math.hypot(x - x1 - dx * k, z - z1 - dz * k), k];
                };
                let best = [9, 0];
                for (const s of [seg(0, 0, 0, 1.55), seg(0, 0.05, 0.72, 1.2), seg(0, 0.05, -0.72, 1.2), seg(0, 0, 0, -0.68)]) if (s[0] < best[0]) best = s;
                if (best[0] > 0.17) return null;
                return finish(best[1] > 0.93 ? hex(0x4a3a22) : mul(shank, t.face === FACE_NY ? 0.75 : 0.95), t, 0.03);
            }
        }
        // The body: paler and fluffier underneath; the red is darker over the back.
        const c = n === 1 ? mix(coat.feather, coat.edge, step(5.7, 6.9, p[1]) * 0.35) : coat.feather;
        return feathers(t, coat, 0.95, mix(c, mul(coat.feather, 1.06), step(3.9, 2.7, p[1]) * 0.5));
    })));
}

// ── Fish ─────────────────────────────────────────────────────────────────────
{
    const M = MODELS.fish;
    // A round eye in a ring of gold.
    const eye = pixelEye(M, 'body', M.marks.eye, ['GGG', 'GKG', 'GGG']);
    const coats = [
        // A trout: olive above, a rose band along the side, spotted.
        { back: hex(0x55683a), side: hex(0xb7c2ad), belly: hex(0xeeeee6), band: hex(0xd68a98), mark: hex(0x26301c), fin: hex(0x7c8450), seed: 4 },
        // A carp in orange and white.
        { back: hex(0xe2601c), side: hex(0xf2933a), belly: hex(0xf6efe2), band: null, mark: hex(0xf6f0e4), fin: hex(0xf1a85a), seed: 14 },
        // A perch: green-gold, barred, with red fins below.
        { back: hex(0x4f5e2a), side: hex(0xa3a850), belly: hex(0xeae2bd), band: null, mark: hex(0x27311a), fin: hex(0xd4532a), seed: 24 },
    ];
    coats.forEach((coat, n) => made.push(paint(M, `fish_${n + 1}`, (t) => {
        const p = t.p;
        // A fin: rays fanning from its root, the membrane paler between them.
        const fin = (c, root, cut) => {
            if (cut) return null;
            const ray = fract(Math.atan2(p[1] - root[0], p[2] - root[1]) * 5.5);
            return finish(mul(c, ray < 0.28 ? 0.72 : 1), t, 0.04);
        };
        switch (t.tag) {
            case 'tailfin': {
                // Narrow at the root, spreading, forked.
                const back = -3.7 - p[2], dy = Math.abs(p[1] - 2.2);
                return fin(coat.fin, [2.2, -3.4], dy > 0.45 + back * 0.55 || dy < (back - 1.75) * 1.1 || back > 2.45 + dy * 0.14);
            }
            case 'dorsal': {
                // Rises quickly behind the head and falls away toward the tail.
                const z = p[2], top = z > 1.2 ? 3.5 + (2.15 - z) * 1.3 : 4.72 - (1.2 - z) * 0.5;
                return fin(n === 2 ? mul(coat.back, 0.9) : coat.fin, [3.3, -0.3], p[1] > top);
            }
            case 'anal': return fin(coat.fin, [1.5, -1.2], p[1] < 1.42 - (p[2] + 2.5) * 0.62 * (p[2] < -1.6 ? 0.4 : 1) - (p[2] > -1.6 ? (p[2] + 1.6) * -0.2 : 0) && p[1] < 0.55 + Math.abs(p[2] + 1.7) * 0.9);
            case 'fin': {
                // A pectoral: a rounded leaf. Laid out along its patch, since the fin itself is set at an angle.
                const u = t.face === FACE_PY || t.face === FACE_NY ? [t.a, t.b] : null;
                if (u && Math.hypot((u[0] - 0.5) * 2, (u[1] - 0.5) * 2) > 1) return null;
                if (!u) return null;
                return finish(mul(coat.fin, fract(u[0] * 4) < 0.3 ? 0.75 : 1), t, 0.04);
            }
        }
        // The body. Back, side and belly; then each kind its own markings.
        const k = clamp01((p[1] - 0.95) / 2.75), z = p[2];
        let c = k > 0.72 ? coat.back : k > 0.3 ? mix(coat.side, coat.back, step(0.55, 0.72, k)) : mix(coat.belly, coat.side, step(0.16, 0.3, k));
        if (n === 0) {
            if (Math.abs(k - 0.5) < 0.1 && z < 2.5) c = mix(c, coat.band, 0.7);
            if (k > 0.4 && hash(Math.floor(z * 2.3), Math.floor(p[1] * 2.3), Math.sign(p[0]), coat.seed) > 0.78) c = coat.mark;
        } else if (n === 1) {
            if (blotch([p[0] * 0.3, p[1], p[2]], 2.6, coat.seed) > 0.5) c = coat.mark;
        } else if (k > 0.26 && z < 2.6 && fract(z * 0.62 + 0.15) < 0.4 - (0.72 - k) * 0.25) c = mix(c, coat.mark, 0.8);
        if (z < 2.45) {
            // Scales: a lattice of them, each catching the light at its edge.
            const sx = z * 2 + (Math.floor(p[1] * 2) & 1) * 0.5;
            c = mul(c, fract(sx) < 0.3 ? 0.9 : 1.03);
        } else {
            // The head: smooth. An eye ringed with gold, the gill cover behind it, a mouth.
            const e = eye(t);
            if (e) return finish(e === 'K' ? BLACK : hex(0xd9b545), t, 0);
            if (Math.abs(z - 2.5 - (1 - ((p[1] - 2.3) / 1.2) ** 2) * 0.22) < 0.09 && Math.abs(p[1] - 2.3) < 1.1) c = mul(c, 0.7);
            if (z > 3.85 && Math.abs(p[1] - 2.0) < 0.08) c = mul(c, 0.5);
        }
        return finish(c, t, 0.04);
    })));
}

// ── Quiddle ──────────────────────────────────────────────────────────────────
// A Quiddle has hundreds of layers: tools/quiddle_textures.mjs.
GRAIN = 0.3;   // a painted figure: clean colour and soft changes of tone, not the speckle of texel art
paintQuiddle({ paint, made, finish, noise, blotch, streak, hash, hex, mix, mul, fract, smooth, clamp01, step, dot, under });

if (SHARD) fs.writeFileSync(path.join(OUT, `.layers.${SHARD.k}.json`), JSON.stringify({ index: INDEX, made }));
else finishUp(INDEX, made);
