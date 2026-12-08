/**
 * Hydrology — where the water runs (worldGen 6 on).
 *
 * The user, 2026-12-06: "Lakes should always start from one large body of
 * water (either from a high place or at the same level) to another body of
 * water (a low place or same level as). Lakes in current worlds keep moving up
 * and down through the same stream over and over again". Rivers before this
 * ran along the zero lines of a noise, which knows nothing of the land: its
 * water stood at the land's lie wherever it went, so it climbed and fell along
 * one stream, and two streams flowed away from the same place.
 *
 * Here the water runs downhill. The land's broad lie (Geography's `rs`) is
 * read on a lattice, a node every STEP blocks, and from each node water goes
 * to the neighbour it falls to most steeply (of eight). A node lower than all
 * of them is a pit, and fills: its water rises — the lowest of what is round
 * it first, as a flood does — until it can run on toward the sea, and the
 * nodes under that height round the pit are a lake, spilling at its outlet
 * (the saddle it ran over) into the land beyond. Two hollows that spill into
 * each other fill as one lake. So every drop that falls on the land goes down
 * to the sea, through lakes on the way, and never up.
 *
 * - How much water a node carries (Q) is the rain on all the land that drains
 *   through it — each node its share, by how wet the climate is there (`p`) —
 *   counted up to QMOST. Where that reaches Q0 a river runs, wider the more.
 *   Where a river begins there is a spring: a pool (`spring`).
 * - A river's water level at a node is the land's lie there under the margin,
 *   in steps (riverLevel), and never lower than downstream: the level of the
 *   node it runs to, or of the lake or the sea it runs into. So along a river
 *   the water only ever goes down, a step at a time.
 * - A lake's water stands a block or two under its outlet, on a step too.
 *
 * Everything is a pure function of the seed and the lattice node: worked out
 * when first asked for, and kept (forgotten all at once past NODES_MOST, which
 * changes nothing but the time it takes). The flood from a pit is capped
 * (FLOOD_MOST nodes): a hollow larger than that has no outlet and keeps its
 * water (an endorheic lake). Nothing here knows about chunks.
 */

export const HYDRO_STEP = 64;          // blocks between lattice nodes
const FLOOD_MOST = 6000;               // nodes a flood may take before its lake is said to have no outlet
const NODES_MOST = 120000;             // nodes kept worked out, at most
export const Q0 = 8;                   // the water a river needs to run (in nodes of rain on wet land)
const QMOST = 400;                     // … counted up to this

// The eight neighbours: dx, dz and how far (in nodes).
const NB = [
    [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
    [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
];
const keyOf = (i, j) => (i + 32768) * 65536 + (j + 32768);

/** A binary min-heap of nodes by height. */
class Heap {
    constructor() { this.h = []; this.v = []; }
    get size() { return this.h.length; }
    push(k, v) {
        const h = this.h, a = this.v;
        let i = h.length;
        h.push(k); a.push(v);
        while (i > 0) {
            const p = (i - 1) >> 1;
            if (h[p] <= k) break;
            h[i] = h[p]; a[i] = a[p]; i = p;
        }
        h[i] = k; a[i] = v;
    }
    pop() {
        const h = this.h, a = this.v, top = a[0];
        const k = h.pop(), v = a.pop(), n = h.length;
        if (n) {
            let i = 0;
            for (;;) {
                const l = 2 * i + 1;
                if (l >= n) break;
                const r = l + 1, c = r < n && h[r] < h[l] ? r : l;
                if (h[c] >= k) break;
                h[i] = h[c]; a[i] = a[c]; i = c;
            }
            h[i] = k; a[i] = v;
        }
        return top;
    }
}

export class Hydrology {
    /**
     * @param {(x: number, z: number, out: object) => void} sample  fills out.H
     *        (the land's lie, under the sea's level for a node in the sea),
     *        out.sea, out.p (rain, 0.15 … 1.75) and out.cut (0 … 1: how far a
     *        river cuts its own valley down toward the sea's level there)
     * @param {object} o  { sea: the sea's level, margin: a river's water
     *        under the land's lie, riverLevel(w): the step a level is on }
     */
    constructor(sample, o) {
        this.sample = sample;
        this.SEA = o.sea;
        this.margin = o.margin;
        this.step = o.riverLevel;
        this.nodes = new Map();
        this._s = { H: 0, sea: false, p: 0, cut: 0 };
        this.lakeCount = 0;
    }

    /** Called before a piece of work: forgets everything once there is too much of it. */
    begin() {
        if (this.nodes.size > NODES_MOST) this.nodes.clear();
    }

    node(i, j) {
        const k = keyOf(i, j);
        let n = this.nodes.get(k);
        if (n === undefined) {
            const s = this._s, S = HYDRO_STEP;
            this.sample(i * S, j * S, s);
            n = {
                k, i, j, H: s.H, sea: s.sea, p: s.p, cut: s.cut,
                rd: undefined,     // the neighbour it falls to most steeply (null: none lower)
                pit: undefined,    // the pit that leads to (null: the sea)
                L: undefined,      // its lake, if it is in one (null: not)
                out: undefined,    // the lake it is the outlet of (null: none)
                dn: undefined,     // where its water goes (null: nowhere — the sea, or a lake)
                lv: undefined,     // a river's water level there
                q: undefined,      // the water it carries
            };
            this.nodes.set(k, n);
        }
        return n;
    }

    _rawDown(n) {
        if (n.rd !== undefined) return n.rd;
        let best = null, bs = 0;
        for (let s = 0; s < 8; s++) {
            const d = NB[s], m = this.node(n.i + d[0], n.j + d[1]);
            const g = (n.H - m.H) / d[2];
            if (g > bs) { bs = g; best = m; }
        }
        n.rd = best;
        return best;
    }

    /** The pit n's water runs down into, or null for the sea. */
    _pitOf(n) {
        const path = [];
        let m = n, res;
        for (;;) {
            if (m.pit !== undefined) { res = m.pit; break; }
            if (m.sea) { res = null; break; }
            const d = this._rawDown(m);
            if (d === null) { res = m; break; }
            path.push(m);
            m = d;
        }
        m.pit = res;
        for (const p of path) p.pit = res;
        return res;
    }

    /** The lake n is in, or null. */
    lakeOf(n) {
        if (n.L !== undefined) return n.L;
        if (n.sea) return (n.L = null);
        const P = this._pitOf(n);
        if (P === null) return (n.L = null);
        this._fill(P);
        if (n.L === undefined) n.L = null;
        return n.L;
    }

    /**
     * Fills pit P: floods from it, lowest first, until the water reaches the
     * sea (or FLOOD_MOST nodes); the highest it had to rise to on the way is the
     * lake's spill height, and the node where it did, its outlet. Every node
     * joined to P under that height is the lake's (marked).
     */
    _fill(P) {
        if (P.L !== undefined) return P.L;
        const heap = new Heap(), seen = new Set([P.k]);
        heap.push(P.H, P);
        let top = -Infinity, saddle = null, pops = 0, reached = false;
        while (heap.size) {
            const n = heap.pop();
            if (n.sea) { reached = true; break; }
            if (n.H > top) { top = n.H; saddle = n; }
            if (++pops > FLOOD_MOST) break;
            for (let s = 0; s < 8; s++) {
                const d = NB[s], m = this.node(n.i + d[0], n.j + d[1]);
                if (!seen.has(m.k)) { seen.add(m.k); heap.push(m.H, m); }
            }
        }
        if (!(P.H < top)) { P.L = null; return null; }
        // The lake: every node joined to P under the spill height.
        const nodes = [P];
        const inLake = new Set([P.k]);
        let minH = P.H;
        for (let h = 0; h < nodes.length; h++) {
            const n = nodes[h];
            for (let s = 0; s < 8; s++) {
                const d = NB[s], m = this.node(n.i + d[0], n.j + d[1]);
                if (m.sea || m.H >= top || inLake.has(m.k)) continue;
                inLake.add(m.k);
                nodes.push(m);
                if (m.H < minH) minH = m.H;
            }
        }
        const lake = {
            id: ++this.lakeCount,
            top,                                         // the spill height
            level: this.step(Math.floor(top) - 1),       // its water
            outlet: reached ? saddle : null,
            nodes, minH, q: undefined,
        };
        for (const n of nodes) n.L = lake;
        return lake;
    }

    /** The lake whose outlet n is, or null. */
    outletOf(n) {
        if (n.out !== undefined) return n.out;
        n.out = null;
        if (n.sea || this.lakeOf(n)) return null;
        for (let s = 0; s < 8; s++) {
            const d = NB[s], m = this.node(n.i + d[0], n.j + d[1]);
            const L = this.lakeOf(m);
            if (L !== null && L.outlet === n) { n.out = L; break; }
        }
        return n.out;
    }

    /**
     * Where n's water goes: the neighbour it falls to most steeply — or, from
     * a lake's outlet, the steepest of those not in that lake. Null for the
     * sea and for a lake (whose water goes out at its outlet).
     */
    down(n) {
        if (n.dn !== undefined) return n.dn;
        let dn = null;
        if (!n.sea && this.lakeOf(n) === null) {
            const O = this.outletOf(n);
            if (O !== null) {
                let bs = 0;
                for (let s = 0; s < 8; s++) {
                    const d = NB[s], m = this.node(n.i + d[0], n.j + d[1]);
                    if (this.lakeOf(m) === O) continue;
                    const g = (n.H - m.H) / d[2];
                    if (g > bs) { bs = g; dn = m; }
                }
            }
            if (dn === null) dn = this._rawDown(n);
        }
        n.dn = dn;
        return dn;
    }

    /** The water n carries: its own rain and all that runs to it (to QMOST). */
    Q(n) {
        if (n.q !== undefined) return n.q;
        n.q = 0;                                 // (guards a loop, which there should never be)
        let q = n.p;
        const O = this.outletOf(n);
        if (O !== null) q += this.lakeQ(O);
        for (let s = 0; s < 8 && q < QMOST; s++) {
            const d = NB[s], m = this.node(n.i + d[0], n.j + d[1]);
            if (m.sea || this.lakeOf(m) !== null) continue;
            if (this.down(m) === n) q += this.Q(m);
        }
        n.q = q < QMOST ? q : QMOST;
        return n.q;
    }

    /** The water a lake gathers: the rain on it and every river into it (to QMOST). */
    lakeQ(L) {
        if (L.q !== undefined) return L.q;
        L.q = 0;
        let q = 0;
        for (let h = 0; h < L.nodes.length && q < QMOST; h++) {
            const n = L.nodes[h];
            q += n.p;
            for (let s = 0; s < 8 && q < QMOST; s++) {
                const d = NB[s], m = this.node(n.i + d[0], n.j + d[1]);
                if (m.sea || this.lakeOf(m) !== null) continue;
                if (this.down(m) === n) q += this.Q(m);
            }
        }
        L.q = q < QMOST ? q : QMOST;
        return L.q;
    }

    /** The level n's water stands at if a river runs there: never under what it runs into. */
    _want(n) {
        const H = n.H - this.margin;
        return this.step(H - n.cut * (H - this.SEA));
    }

    level(n) {
        if (n.sea) return this.SEA;
        const L0 = this.lakeOf(n);
        if (L0 !== null) return L0.level;
        if (n.lv !== undefined) return n.lv;
        const path = [];
        let m = n, base;
        for (;;) {
            if (m.lv !== undefined) { base = m.lv; break; }
            if (m.sea) { base = this.SEA; break; }
            const L = this.lakeOf(m);
            if (L !== null) { base = L.level; break; }
            path.push(m);
            const d = this.down(m);
            if (d === null) { base = -Infinity; break; }
            m = d;
        }
        for (let h = path.length - 1; h >= 0; h--) {
            const p = path[h], w = this._want(p);
            p.lv = w > base ? w : base;
            base = p.lv;
        }
        return n.lv;
    }

    /**
     * The rivers and springs within the box [x0, x1] × [z0, z1] (blocks, the
     * reach of what is drawn already added), in a fixed order — the lattice's —
     * so that a chunk and a single column of it take them in the same order.
     * Each river is a stretch from one node to the next: { ax, az, bx, bz, la,
     * lb, q, cut } (its levels at each end, its water); a spring is a stretch of
     * no length.
     */
    rivers(x0, z0, x1, z1, out) {
        out.length = 0;
        const S = HYDRO_STEP;
        const i0 = Math.floor(x0 / S), i1 = Math.ceil(x1 / S), j0 = Math.floor(z0 / S), j1 = Math.ceil(z1 / S);
        for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
            const n = this.node(i, j);
            if (n.sea || this.lakeOf(n) !== null) continue;
            const q = this.Q(n);
            if (q < Q0) continue;
            const d = this.down(n);
            if (d === null) continue;
            const la = this.level(n), lb = this.level(d);
            out.push({ ax: i * S, az: j * S, bx: d.i * S, bz: d.j * S, la, lb, q, cut: n.cut, spring: false });
            // Out of a lake: from the lake's edge to its outlet, at the lake's level.
            const O = this.outletOf(n);
            if (O !== null) {
                let a = null;
                for (let s = 0; s < 8; s++) {
                    const e = NB[s], m = this.node(i + e[0], j + e[1]);
                    if (this.lakeOf(m) === O && (a === null || m.H < a.H)) a = m;
                }
                if (a !== null) out.push({ ax: a.i * S, az: a.j * S, bx: i * S, bz: j * S, la: O.level, lb: la, q, cut: n.cut, spring: false });
                continue;
            }
            // Where a river begins, a spring.
            let fed = false;
            for (let s = 0; s < 8 && !fed; s++) {
                const e = NB[s], m = this.node(i + e[0], j + e[1]);
                if (!m.sea && this.lakeOf(m) === null && this.down(m) === n && this.Q(m) >= Q0) fed = true;
            }
            if (!fed) out.push({ ax: i * S, az: j * S, bx: i * S, bz: j * S, la, lb: la, q, cut: n.cut, spring: true });
        }
        return out;
    }
}
