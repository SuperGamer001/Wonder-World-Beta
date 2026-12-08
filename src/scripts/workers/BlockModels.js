/**
 * BlockModels — draws the blocks that are not cubes: torches and lanterns,
 * slabs, stairs, fences, doors, furniture, plants. What each is made of is in
 * engine/BlockShapes.js, which the collision and the crosshair go by too; this
 * turns those boxes and planes into triangles.
 *
 * A box's face shows the block's texture for the way it faces (top, side,
 * bottom, or the one its `mat` names), laid over the voxel: the face shows the
 * part of the texture it covers, so the planks of a stair line up with the
 * planks of the block beside it. (The torch and the lantern pick rectangles of
 * a 16-pixel sheet instead, as they always have: `uv`.) A `cross` is a plant:
 * two upright planes, seen from both sides, each the whole texture.
 *
 * A model is built facing east and turned to the block's `facing`; the wall
 * torch also leans away from its wall.
 *
 * Models go into the opaque mesh — the texels they use are opaque, and the
 * chunk shader alpha-tests the rest — with a real normal per face and the
 * block's glow in each vertex's fourth normal byte, so a torch is drawn
 * full-bright.
 *
 * Branches are round (`tube`: wood from the middle of one face of the voxel,
 * or its middle, to another, straight or bent round a quarter circle, its
 * thickness tapering along it; `cyl`: a post): bark wrapped round them with
 * the grain along the wood, rounded or cut ends, and every vertex its own
 * normal, so the wood is shaded round, not faceted, and pieces that meet at a
 * face run on into each other (emitTube, emitCylinder; BlockShapes
 * branchRound says what each is).
 *
 * GreedyMesher skips model blocks and calls emitModel for each one; model
 * blocks never hide a neighbour's face (they are see-through).
 */

export { isModel } from '../engine/BlockShapes.js';

// How far a wall torch leans away from the wall, and where its foot is (block
// units, in the frame where the wall is the -X side of the voxel).
const WALL_TILT = 22.5 * Math.PI / 180;
const WALL_FOOT = [0.07, 0.2];

// Keeps texture lookups off the edge of each rectangle, so nearest filtering
// never picks up the neighbouring (transparent) texel.
const UV_INSET = 0.02;

// Scratch
const _p = new Float64Array(3);
const _n = new Float64Array(3);
const _corners = new Float64Array(12);
const _uv = new Float64Array(8);

/**
 * The transform of one block's model: rotate by matrix m (row-major 3×3), then
 * translate by t — in block units, within the voxel.
 */
function transformFor(shape) {
    const cp = shape.cos, sp = shape.sin;
    // Ry(phi): x' = x cos + z sin, z' = -x sin + z cos — about the voxel centre.
    const ry = [cp, 0, sp, 0, 1, 0, -sp, 0, cp];
    if (!shape.tilt) {
        return { m: ry, t: [0.5 - (cp * 0.5 + sp * 0.5), 0, 0.5 - (-sp * 0.5 + cp * 0.5)] };
    }
    // Tilt about Z so the top leans toward +X: Rz(-a).
    const ca = Math.cos(-WALL_TILT), sa = Math.sin(-WALL_TILT);
    const rz = [ca, -sa, 0, sa, ca, 0, 0, 0, 1];
    // Then the foot goes to WALL_FOOT (centred in z), then the whole thing turns
    // about the voxel centre.
    const m = mul3(ry, rz);
    const foot = [WALL_FOOT[0] - 0.5, WALL_FOOT[1], 0];
    const tf = apply3(ry, foot);
    return { m, t: [tf[0] + 0.5, tf[1], tf[2] + 0.5] };
}

function mul3(a, b) {
    const o = new Array(9);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
        o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    }
    return o;
}
function apply3(m, v) {
    return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
            m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
            m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
}

/**
 * Append a block's model at chunk-local voxel (lx, ly, lz) to `sink`.
 *
 * @param {object} sink    GreedyMesher output buffers { pos, col, uv, lay, nrm, idx }
 * @param {object} shape   the block's compiled shape (BlockShapes.compileShape)
 * @param {object} tables  { top, side, bottom: texture layers (−1: none), color: [r,g,b], glow } for this block id
 * @param {number} conn    how its neighbours change it (BlockShapes connCode: for a fence, which sides it joins on); 0 for anything else
 * @param {number} lift    blocks to raise it by (a plant on smooth ground stands on the surface: ≤ 0)
 */
export function emitModel(sink, lx, ly, lz, shape, tables, conn = 0, lift = 0) {
    const xf = shape._xf ?? (shape._xf = transformFor(shape));
    let els = shape.els;
    if (typeof els === 'function') {
        // (A Map: a branch's join code runs to 2¹⁸.)
        const cache = shape._elsBy ?? (shape._elsBy = new Map());
        let e = cache.get(conn);
        if (!e) { e = els(conn); cache.set(conn, e); }
        els = e;
    }
    for (const el of els) {
        if (el.cross) emitCross(sink, lx, ly + lift, lz, el, xf, tables);
        else if (el.tube) emitTube(sink, lx, ly + lift, lz, el.tube, tables);
        else if (el.cyl) emitCylinder(sink, lx, ly + lift, lz, el, tables);
        else emitBox(sink, lx, ly + lift, lz, el, xf, tables);
    }
}

// ── Round wood ───────────────────────────────────────────────────────────────
// The two directions round each axis (e1 × e2 = the axis), so a quad going
// round with θ and along with s is wound anticlockwise seen from outside.
const ROUND_E1 = [[0, 1, 0], [0, 0, 1], [1, 0, 0]];
const ROUND_E2 = [[0, 0, 1], [1, 0, 0], [0, 1, 0]];
const ROUND_AX = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
/**
 * How many sides a piece of wood `r` sixteenths thick is drawn with: a twig four, a trunk ten.
 * (Six to ten, a dense forest drew 29,000 triangles of wood a chunk: most of a forest's.)
 */
const sidesOf = (r) => (r <= 1 ? 4 : r <= 2 ? 5 : r <= 4 ? 6 : r <= 6 ? 8 : 10);
/** How many times the bark goes round a branch `r` sixteenths thick (a whole number, so it meets itself). */
const barkTurns = (r) => Math.max(1, Math.round(2 * Math.PI * r / 16));

function pushVert(sink, x, y, z, layer, nx, ny, nz, glow, u, v) {
    sink.pos.push3(x, y, z);
    sink.col.push3(0, 0, 0);
    sink.lay.push1(layer);
    sink.nrm.push4(Math.round(nx * 127), Math.round(ny * 127), Math.round(nz * 127), glow);
    sink.uv.push2(u, v);
}

/** A cylinder of wood (`el.cyl`: axis, r, from, to in sixteenths about the voxel's middle), and its cut ends if `capLo` / `capHi`. */
function emitCylinder(sink, lx, ly, lz, el, tables) {
    const { axis, r, from, to } = el.cyl;
    const e1 = ROUND_E1[axis], e2 = ROUND_E2[axis], A = ROUND_AX[axis];
    const n = sidesOf(r), R = r / 16, s0 = from / 16, s1 = to / 16, turns = barkTurns(r);
    const glow = tables.glow, bark = tables.side, ring = tables.top;
    const cx = lx + 0.5, cy = ly + 0.5, cz = lz + 0.5;
    // A point round the axis at angle θ, at s along it (0 … 1 across the voxel).
    const at = (k, sAlong, out) => {
        const t = (k / n) * Math.PI * 2, c = Math.cos(t), sn = Math.sin(t);
        out[0] = c * e1[0] + sn * e2[0]; out[1] = c * e1[1] + sn * e2[1]; out[2] = c * e1[2] + sn * e2[2];
        out[3] = cx + out[0] * R + A[0] * (sAlong - 0.5);
        out[4] = cy + out[1] * R + A[1] * (sAlong - 0.5);
        out[5] = cz + out[2] * R + A[2] * (sAlong - 0.5);
    };
    const q = _cylQ;
    let base = (sink.pos.n / 3) | 0;
    for (let k = 0; k <= n; k++) {
        const u = (k / n) * turns;
        at(k, s0, q); pushVert(sink, q[3], q[4], q[5], bark, q[0], q[1], q[2], glow, u, s0);
        at(k, s1, q); pushVert(sink, q[3], q[4], q[5], bark, q[0], q[1], q[2], glow, u, s1);
    }
    for (let k = 0; k < n; k++) {
        const a = base + k * 2, b = a + 2;           // a: (k, s0), a + 1: (k, s1)
        sink.idx.push6(a, b, b + 1, a, b + 1, a + 1);
    }
    // The cut ends: rings, laid across the voxel.
    for (const [cap, sA, sign] of [[el.capHi, s1, 1], [el.capLo, s0, -1]]) {
        if (!cap) continue;
        base = (sink.pos.n / 3) | 0;
        const mx = cx + A[0] * (sA - 0.5), my = cy + A[1] * (sA - 0.5), mz = cz + A[2] * (sA - 0.5);
        const uOf = (x, y, z) => [x, y, z][axis === 0 ? 2 : 0] - [lx, ly, lz][axis === 0 ? 2 : 0];
        const vOf = (x, y, z) => [x, y, z][axis === 1 ? 2 : 1] - [lx, ly, lz][axis === 1 ? 2 : 1];
        pushVert(sink, mx, my, mz, ring, A[0] * sign, A[1] * sign, A[2] * sign, glow, uOf(mx, my, mz), vOf(mx, my, mz));
        for (let k = 0; k <= n; k++) {
            at(k, sA, q);
            pushVert(sink, q[3], q[4], q[5], ring, A[0] * sign, A[1] * sign, A[2] * sign, glow, uOf(q[3], q[4], q[5]), vOf(q[3], q[4], q[5]));
        }
        for (let k = 0; k < n; k++) {
            if (sign > 0) sink.idx.push3(base, base + 1 + k, base + 2 + k);
            else sink.idx.push3(base, base + 2 + k, base + 1 + k);
        }
    }
}
const _cylQ = new Float64Array(6);

/**
 * A tube of wood (BlockShapes branchRound), in sixteenths of the voxel: from
 * `a` to `b`, straight (`k` null: along an axis) or bent (`k`: the corner
 * it turns about), square to the face at each end; `ra`, `rm`, `rb` thick at its start, half way and end, the
 * thickness changing at `sa` and `sb` (sixteenths a block, along it) at its
 * ends; rings of `n` sides, laid on a square at an end that is a face with
 * 4 (`na`, `nb`). `endB`: 'ball' rounds it off with half a ball, 'cap' cuts
 * it (the wood's end grain).
 *
 * A ring's sides start on an axis, so at a face every piece of wood that
 * meets it lays the same corners round the face's middle, whichever way it
 * comes in: the pieces join without a crack.
 *
 * A bend is a cubic curve whose ends leave the faces square, its handles
 * (bendHandle) as short as its thickness lets them be without the wood
 * folding on the inside of the bend: a quarter circle for a trunk, nearly
 * the straight line between the faces for a twig — so a limb laid as a
 * staircase of blocks, which is a run of bends turning left and right in
 * turn, weaves little where it is thin.
 */
function emitTube(sink, lx, ly, lz, t, tables) {
    const n = t.n, glow = tables.glow, bark = tables.side;
    const arc = t.k !== null;
    const A = t.a, B = t.b;
    // A bend: its ends, the way it leaves each, its handles, its binormal (e1 throughout).
    let h = 0, T0 = null, T1 = null, W = null, L;
    if (arc) {
        T0 = [(8 - A[0]) / 8, (8 - A[1]) / 8, (8 - A[2]) / 8];
        T1 = [(B[0] - 8) / 8, (B[1] - 8) / 8, (B[2] - 8) / 8];
        W = [T0[1] * T1[2] - T0[2] * T1[1], T0[2] * T1[0] - T0[0] * T1[2], T0[0] * T1[1] - T0[1] * T1[0]];
        h = bendHandle(Math.max(t.ra, t.rm, t.rb) / 16);
        L = 0;
        let px = A[0] / 16, py = A[1] / 16, pz = A[2] / 16;
        for (let j = 1; j <= 16; j++) {
            bendAt(A, B, T0, T1, h, j / 16, _tubeQ);
            L += Math.hypot(_tubeQ[0] - px, _tubeQ[1] - py, _tubeQ[2] - pz);
            px = _tubeQ[0]; py = _tubeQ[1]; pz = _tubeQ[2];
        }
    } else L = Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]) / 16;
    const both = t.endA === 'face' && t.endB === 'face';
    const segs = arc ? (n === 4 ? 2 : 4) : (Math.abs(t.rm - (t.ra + t.rb) / 2) > 0.01 ? 2 : 1);
    const turns = barkTurns(t.rm);
    // A straight tube's frame (e1 × e2 along it): the axis's own two directions.
    const sx = Math.sign(B[0] - A[0]), sy = Math.sign(B[1] - A[1]), sz = Math.sign(B[2] - A[2]);
    const f = _tubeF;          // centre xyz, tangent xyz, e1 xyz, e2 xyz
    const frame = (u) => {
        if (arc) {
            // On the curve, along it, and round it: e1 the binormal, e2 = tangent × e1 (in the bend's plane).
            bendAt(A, B, T0, T1, h, u, f);
            for (let i = 0; i < 3; i++) f[6 + i] = W[i];
            f[9] = f[4] * W[2] - f[5] * W[1]; f[10] = f[5] * W[0] - f[3] * W[2]; f[11] = f[3] * W[1] - f[4] * W[0];
        } else {
            for (let i = 0; i < 3; i++) f[i] = (A[i] + (B[i] - A[i]) * u) / 16;
            f[3] = sx; f[4] = sy; f[5] = sz;
            const ax = sx !== 0 ? 0 : sy !== 0 ? 1 : 2, plus = (sx + sy + sz) > 0;
            const e1 = plus ? ROUND_E1[ax] : ROUND_E2[ax], e2 = plus ? ROUND_E2[ax] : ROUND_E1[ax];
            for (let i = 0; i < 3; i++) { f[6 + i] = e1[i]; f[9 + i] = e2[i]; }
        }
    };
    const radius = (u) => (u <= 0.5 ? t.ra + (t.rm - t.ra) * (u / 0.5) : t.rm + (t.rb - t.rm) * ((u - 0.5) / 0.5)) / 16;
    const slope = (u) => {
        if (u <= 0) return t.sa / 16;
        if (u >= 1) return t.sb / 16;
        const s1 = (t.rm - t.ra) / 16 / (L / 2), s2 = (t.rb - t.rm) / 16 / (L / 2);
        return Math.abs(u - 0.5) < 1e-9 ? (s1 + s2) / 2 : u < 0.5 ? s1 : s2;
    };
    // The rings along it, and their vertices (n + 1 a ring: the bark's seam).
    const q = _tubeQ;
    let base = (sink.pos.n / 3) | 0;
    const ring = (u, v, sq, ballPhi) => {
        frame(u);
        const rho = radius(u), sl = ballPhi === undefined ? slope(u) : 0;
        const cphi = ballPhi === undefined ? 1 : Math.cos(ballPhi), sphi = ballPhi === undefined ? 0 : Math.sin(ballPhi);
        for (let k = 0; k <= n; k++) {
            const pos = (kk) => {
                const th = (kk / n) * Math.PI * 2, c = Math.cos(th), s = Math.sin(th);
                for (let i = 0; i < 3; i++) q[i] = c * f[6 + i] + s * f[9 + i];
            };
            pos(k);
            const dx = q[0], dy = q[1], dz = q[2];
            let px, py, pz;
            if (sq && sq < n && (k * sq) % n !== 0) {
                // A face of fewer sides: on its square, half way between its corners.
                const step = n / sq, k0 = k - (k % step), k1 = k0 + step;
                pos(k0); const ax0 = q[0], ay0 = q[1], az0 = q[2];
                pos(k1); const w = (k - k0) / step;
                px = (ax0 + (q[0] - ax0) * w) * rho; py = (ay0 + (q[1] - ay0) * w) * rho; pz = (az0 + (q[2] - az0) * w) * rho;
            } else { px = dx * rho * cphi; py = dy * rho * cphi; pz = dz * rho * cphi; }
            let nx, ny, nz;
            if (ballPhi === undefined) {
                nx = dx - f[3] * sl; ny = dy - f[4] * sl; nz = dz - f[5] * sl;
            } else {
                nx = dx * cphi + f[3] * sphi; ny = dy * cphi + f[4] * sphi; nz = dz * cphi + f[5] * sphi;
                px += f[3] * rho * sphi; py += f[4] * rho * sphi; pz += f[5] * rho * sphi;
            }
            const nl = Math.hypot(nx, ny, nz) || 1;
            pushVert(sink, lx + f[0] + px, ly + f[1] + py, lz + f[2] + pz, bark, nx / nl, ny / nl, nz / nl, glow, (k / n) * turns, v);
        }
    };
    const quads = (rings) => {
        const w = n + 1;
        for (let j = 0; j < rings - 1; j++) {
            for (let k = 0; k < n; k++) {
                const a = base + j * w + k, b = a + 1, c = a + w + 1, d = a + w;
                sink.idx.push6(a, b, c, a, c, d);
            }
        }
    };
    // Along it: v runs 0 … 1 between two faces (so the bark goes on into the
    // next piece), else with the length.
    const vOf = (u) => (both ? u : u * L);
    for (let j = 0; j <= segs; j++) {
        const u = j / segs;
        ring(u, vOf(u), j === 0 && t.endA === 'face' ? t.na : j === segs && t.endB === 'face' ? t.nb : 0);
    }
    quads(segs + 1);
    if (t.endB === 'ball') {
        // Half a ball, the tube's own end ring at its equator.
        base = (sink.pos.n / 3) | 0;
        const m = n === 4 ? 2 : 3, rho = radius(1);
        for (let j = 0; j <= m; j++) ring(1, vOf(1) + rho * Math.sin((j / m) * Math.PI / 2), 0, (j / m) * Math.PI / 2);
        quads(m + 1);
    } else if (t.endB === 'cap') {
        // The cut end: a disc across the axis, the end grain laid over the voxel.
        frame(1);
        const rho = radius(1), grain = tables.top;
        const ax = f[3] !== 0 ? 0 : f[4] !== 0 ? 1 : 2;
        const ua = ax === 0 ? 2 : 0, va = ax === 1 ? 2 : 1;
        base = (sink.pos.n / 3) | 0;
        const cx = f[0], cy = f[1], cz = f[2], C = [cx, cy, cz];
        pushVert(sink, lx + cx, ly + cy, lz + cz, grain, f[3], f[4], f[5], glow, C[ua], C[va]);
        for (let k = 0; k <= n; k++) {
            const th = (k / n) * Math.PI * 2, c = Math.cos(th), s = Math.sin(th);
            const p = [cx + (c * f[6] + s * f[9]) * rho, cy + (c * f[7] + s * f[10]) * rho, cz + (c * f[8] + s * f[11]) * rho];
            pushVert(sink, lx + p[0], ly + p[1], lz + p[2], grain, f[3], f[4], f[5], glow, p[ua], p[va]);
        }
        for (let k = 0; k < n; k++) sink.idx.push3(base, base + 1 + k, base + 2 + k);
    }
}
const _tubeF = new Float64Array(12);
const _tubeQ = new Float64Array(6);

/**
 * The handle of a bend for wood `rho` blocks thick: the shortest, from 0.1
 * to a quarter circle's (0.276), whose tightest curve (at its ends: 1.5 h² /
 * (½ − h) blocks across) is still a tenth wider than the wood is thick.
 */
function bendHandle(rho) {
    const k = 1.1 * rho;
    return Math.max(0.1, Math.min(0.2761, (-k + Math.sqrt(k * k + 3 * k)) / 3));
}

/** A point of a bend at `u` (blocks in the voxel) into out[0..2], and its unit tangent into out[3..5]. */
function bendAt(A, B, T0, T1, h, u, out) {
    const v = 1 - u, b0 = v * v * v, b1 = 3 * v * v * u, b2 = 3 * v * u * u, b3 = u * u * u;
    const d0 = 3 * v * v, d1 = 6 * v * u, d2 = 3 * u * u;   // derivative weights on (P1 − P0), (P2 − P1), (P3 − P2)
    let tl = 0;
    for (let i = 0; i < 3; i++) {
        const p0 = A[i] / 16, p3 = B[i] / 16, p1 = p0 + h * T0[i], p2 = p3 - h * T1[i];
        out[i] = b0 * p0 + b1 * p1 + b2 * p2 + b3 * p3;
        out[3 + i] = d0 * (p1 - p0) + d1 * (p2 - p1) + d2 * (p3 - p2);
        tl += out[3 + i] * out[3 + i];
    }
    tl = Math.sqrt(tl) || 1;
    out[3] /= tl; out[4] /= tl; out[5] /= tl;
}

// The six faces: its letter, outward normal, the four corners (as 0/1 picks
// of from/to per axis, counter-clockwise seen from outside, starting
// bottom-left), which uv rectangle of a sheet it uses, which of the block's
// textures it shows, and which two axes run across it (for a texture laid over
// the voxel). "Bottom-left" is the lower corner on the viewer's left.
const FACES = [
    { k: 'e', n: [ 1, 0, 0], c: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], uv: 'side',   mat: 'side',   a: 2, b: 1 },
    { k: 'w', n: [-1, 0, 0], c: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], uv: 'side',   mat: 'side',   a: 2, b: 1 },
    { k: 's', n: [ 0, 0, 1], c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], uv: 'side',   mat: 'side',   a: 0, b: 1 },
    { k: 'n', n: [ 0, 0,-1], c: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], uv: 'side',   mat: 'side',   a: 0, b: 1 },
    { k: 'u', n: [ 0, 1, 0], c: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], uv: 'top',    mat: 'top',    a: 2, b: 0 },
    { k: 'd', n: [ 0,-1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], uv: 'bottom', mat: 'bottom', a: 2, b: 0 },
];

function emitBox(sink, lx, ly, lz, box, xf, tables) {
    const m = xf.m, t = xf.t;
    const color = tables.color;
    const glow = box.glow === false ? 0 : tables.glow;
    const sheet = box.uv ?? null;
    for (const f of FACES) {
        if (box.only && !box.only.includes(f.k)) continue;
        const rect = sheet ? sheet[f.uv] : null;
        if (sheet && !rect) continue;
        const mat = typeof box.mat === 'string' ? box.mat : (box.mat?.[f.k] ?? f.mat);
        const layer = tables[mat];
        // Textured: no colour of its own, and no blending (MeshFormat.js).
        const r = layer >= 0 ? 0 : color[0], g = layer >= 0 ? 0 : color[1], b = layer >= 0 ? 0 : color[2];

        // Corners in block units, transformed into the voxel.
        for (let k = 0; k < 4; k++) {
            const pick = f.c[k];
            _p[0] = (pick[0] ? box.to[0] : box.from[0]) / 16;
            _p[1] = (pick[1] ? box.to[1] : box.from[1]) / 16;
            _p[2] = (pick[2] ? box.to[2] : box.from[2]) / 16;
            // A texture laid over the voxel: the corner's own place across the face.
            _uv[k * 2] = _p[f.a]; _uv[k * 2 + 1] = _p[f.b];
            _corners[k * 3]     = m[0] * _p[0] + m[1] * _p[1] + m[2] * _p[2] + t[0];
            _corners[k * 3 + 1] = m[3] * _p[0] + m[4] * _p[1] + m[5] * _p[2] + t[1];
            _corners[k * 3 + 2] = m[6] * _p[0] + m[7] * _p[1] + m[8] * _p[2] + t[2];
        }
        _n[0] = m[0] * f.n[0] + m[1] * f.n[1] + m[2] * f.n[2];
        _n[1] = m[3] * f.n[0] + m[4] * f.n[1] + m[5] * f.n[2];
        _n[2] = m[6] * f.n[0] + m[7] * f.n[1] + m[8] * f.n[2];
        const nx = Math.round(_n[0] * 127), ny = Math.round(_n[1] * 127), nz = Math.round(_n[2] * 127);

        // The texture turned a quarter (`swap`: the grain of a branch running along it, not up it),
        // turned round (a door hung on its other side), or only a part of it shown, scaled up (a piece of a painting).
        if (box.swap && box.swap.includes(f.k)) for (let k = 0; k < 4; k++) { const t0 = _uv[k * 2]; _uv[k * 2] = _uv[k * 2 + 1]; _uv[k * 2 + 1] = t0; }
        if (box.flip) for (let k = 0; k < 4; k++) _uv[k * 2] = 1 - _uv[k * 2];
        const uvt = box.uvt;
        if (uvt) for (let k = 0; k < 4; k++) { _uv[k * 2] = uvt[1] + _uv[k * 2] * uvt[0]; _uv[k * 2 + 1] = uvt[2] + _uv[k * 2 + 1] * uvt[0]; }

        if (rect) {
            // Texture rectangle: x right, y down in the image; v = 0 is its bottom row.
            const u0 = (rect[0] + UV_INSET) / 16, u1 = (rect[0] + rect[2] - UV_INSET) / 16;
            const v0 = 1 - (rect[1] + rect[3] - UV_INSET) / 16, v1 = 1 - (rect[1] + UV_INSET) / 16;
            for (let k = 0; k < 4; k++) { _uv[k * 2] = k === 0 || k === 3 ? u0 : u1; _uv[k * 2 + 1] = k < 2 ? v0 : v1; }
        }

        const base = (sink.pos.n / 3) | 0;
        for (let k = 0; k < 4; k++) {
            sink.pos.push3(lx + _corners[k * 3], ly + _corners[k * 3 + 1], lz + _corners[k * 3 + 2]);
            sink.col.push3(r, g, b);
            sink.lay.push1(layer);
            sink.nrm.push4(nx, ny, nz, glow);
            sink.uv.push2(_uv[k * 2], _uv[k * 2 + 1]);
        }
        sink.idx.push6(base, base + 1, base + 2, base, base + 2, base + 3);
    }
}

// A plant: a clump of blades, each a plane seen from both sides. (It was the
// two diagonals of its box, the same way round everywhere: the user,
// 2026-12-07, "Plants and flowers need to be less Minecraft like and more
// 3D-ish".) Three blades a sixth of a turn apart, the clump turned its own way
// at each place in the world, a little off the middle and of its own height;
// each blade in two parts, its upper part curling out to one side, so the
// clump has a body from every side. All of it inside the box its model gives.
// Lit as the ground it stands on is — a normal leaning a little out from the
// clump, for some shape — so neither side of a leaf is ever the dark one.
const PLANT_BLADES = 3, PLANT_CURL = 0.11, PLANT_MID = 0.45;
const _bx = new Float64Array(6), _by = new Float64Array(6), _bz = new Float64Array(6);
function emitCross(sink, lx, ly, lz, el, xf, tables) {
    const m = xf.m, t = xf.t, c = el.cross;
    const layer = tables[el.mat ?? 'top'];
    const color = tables.color;
    const r = layer >= 0 ? 0 : color[0], g = layer >= 0 ? 0 : color[1], b = layer >= 0 ? 0 : color[2];
    const glow = el.glow === false ? 0 : tables.glow;
    // Its own turn, place and height, from where it is in the world.
    const wx = lx + (tables.ox | 0), wz = lz + (tables.oz | 0);
    let h = Math.imul(wx, 73856093) ^ Math.imul(ly, 19349663) ^ Math.imul(wz, 83492791);
    h = Math.imul(h ^ (h >>> 15), 2246822519); h = (h ^ (h >>> 13)) >>> 0;
    const rot = (h & 1023) / 1024 * (Math.PI / 3);
    const y0 = c[1] / 16, top = c[4] / 16;
    const y1 = y0 + (top - y0) * (0.82 + ((h >>> 10) & 31) / 31 * 0.18);
    const cx = (c[0] + c[3]) / 32, cz = (c[2] + c[5]) / 32;
    // How far from its middle a blade reaches, kept inside the box with its curl and its shift.
    const half = Math.min(c[3] - c[0], c[5] - c[2]) / 32;
    const sx = (((h >>> 15) & 31) / 31 - 0.5) * 0.12, sz = (((h >>> 20) & 31) / 31 - 0.5) * 0.12;
    const reach = Math.max(0.12, half - PLANT_CURL - Math.max(Math.abs(sx), Math.abs(sz)));
    const ym = y0 + (y1 - y0) * PLANT_MID;
    const um = UV_INSET / 16, uM = 1 - UV_INSET / 16, vm = um + (uM - um) * PLANT_MID;
    for (let p = 0; p < PLANT_BLADES; p++) {
        const a = rot + p * Math.PI / PLANT_BLADES, dx = Math.cos(a), dz = Math.sin(a);
        // Square to the blade: the way its upper part curls (each blade its own way round).
        const side = (p & 1) === ((h >>> 25) & 1) ? 1 : -1, px = -dz * side, pz = dx * side;
        // Three rows of two: its foot, its middle, its tip; the curl growing as it goes up.
        for (let row = 0; row < 3; row++) {
            const y = row === 0 ? y0 : row === 1 ? ym : y1;
            const bend = row === 0 ? 0 : row === 1 ? PLANT_CURL * 0.3 : PLANT_CURL;
            for (let e = 0; e < 2; e++) {
                const s = e === 0 ? -reach : reach;
                const k = row * 2 + e;
                _bx[k] = cx + sx + dx * s + px * bend; _by[k] = y; _bz[k] = cz + sz + dz * s + pz * bend;
            }
        }
        // The light: up, leaning a little out toward the way it curls.
        const nl = Math.hypot(px * 0.35, 1, pz * 0.35);
        const nx = Math.round(px * 0.35 / nl * 127), ny = Math.round(127 / nl), nz = Math.round(pz * 0.35 / nl * 127);
        const base = (sink.pos.n / 3) | 0;
        for (let k = 0; k < 6; k++) {
            const X = _bx[k], Z = _bz[k];
            sink.pos.push3(lx + m[0] * X + m[2] * Z + t[0], ly + _by[k] + t[1], lz + m[6] * X + m[8] * Z + t[2]);
            sink.col.push3(r, g, b);
            sink.lay.push1(layer);
            sink.nrm.push4(nx, ny, nz, glow);
            const row = k >> 1;
            sink.uv.push2((k & 1) === 0 ? um : uM, row === 0 ? um : row === 1 ? vm : uM);
        }
        // Each part both ways round: seen from either side.
        for (let q = 0; q < 2; q++) {
            const i0 = base + q * 2, i1 = i0 + 1, i2 = i0 + 3, i3 = i0 + 2;
            sink.idx.push6(i0, i1, i2, i0, i2, i3);
            sink.idx.push6(i0, i2, i1, i0, i3, i2);
        }
    }
}
