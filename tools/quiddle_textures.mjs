// The Quiddle's texture layers, painted for tools/gen_mob_textures.mjs (which
// hands over its painter and its helpers): the skin, every head of hair, beard
// and moustache, every hat and pair of glasses, and every garment — in grey,
// to be dyed the colour chosen (MobModels), with the parts of a garment that
// are not dyed in a layer of their own (`…_d`). The face is not here: it is
// drawn on the skin when a look is made (src/scripts/engine/QuiddleFace.js).
//
// Each layer is told which of the model's shapes it may colour (`only`), so
// that it walks only those: a hat's layer has nothing to say about the legs.
import { MODELS, QUIDDLE_HEAD, QUIDDLE_Y, HAIRLINE, HAIR_MASS, hairlineAt, hairClump, skullPhi, headUnits, hairMassPoint, faceAt } from '../src/scripts/engine/MobModelDefs.js';
import { QUIDDLE_LOOKS, QUIDDLE_DETAIL, HAIR_STYLES, HAIR_PAINTS } from '../src/scripts/engine/QuiddleLooks.js';
import { FACE } from '../src/scripts/engine/QuiddleFace.js';

export function paintQuiddle(H) {
    const { paint, made, finish, noise, streak, hash, hex, mix, mul, fract, smooth, clamp01, step, dot, under } = H;
    const M = MODELS.quiddle;
    const SS = 2;   // every texel asked four times, so whatever is drawn on it has a smooth edge
    const Y = QUIDDLE_Y, F = FACE, E = F.eye, U = QUIDDLE_HEAD.unit;
    const out = (file, fn, only) => made.push(paint(M, file, head(fn), SS, only));
    // The head is laid out in head units (QuiddleModel: chin 0, crown 10), and the painters below work
    // in them: a texel on anything on the head is taken back to those units first. The body is painted
    // in px as it stands, to the lines of QUIDDLE_Y.
    const head = (fn) => (t) => { if (M.headParts.has(t.shape.part)) t.p = headUnits(t.p); return fn(t); };
    const grey = (k) => [255 * k, 255 * k, 255 * k];
    const FALL = [0, 1, 0];
    const front = (t) => t.n[2] > 0.25;
    const tags = (...list) => { const s = new Set(list); return (sh) => s.has(sh.tag); };
    const parts = (...list) => { const s = new Set(list); return (sh, part) => s.has(part); };
    const either = (...fs) => (sh, part) => fs.some(f => f(sh, part));
    const startsWith = (...list) => (sh, part) => list.some(p => part.startsWith(p));
    const TX = 1 / (F.density * U);
    const cover = (d) => clamp01(0.5 - d / TX);
    const spot = (x, y, cx, cy, rx, ry) => smooth(clamp01(1 - ((x - cx) / rx) ** 2 - ((y - cy) / ry) ** 2));
    const seg = (x, y, ax, ay, bx, by, r) => {
        const vx = bx - ax, vy = by - ay, k = clamp01(((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy || 1));
        return Math.hypot(x - ax - vx * k, y - ay - vy * k) - r;
    };
    const opaque = (c, a) => [c[0], c[1], c[2], Math.round(255 * clamp01(a))];

    // ── Skin (dyed the skin's colour) ────────────────────────────────────────
    // Plain skin, a little in shade where it turns under; knuckles, nails, a kneecap, toes, the
    // collarbones. The face is drawn on it when a look is made (QuiddleFace).
    const SKIN = 0.95;
    out('quiddle_skin', (t) => {
        const p = t.p;
        switch (t.tag) {
            case 'skull': {
                if (t.kind === 'cap') return finish(grey(t.end ? SKIN * 0.86 : SKIN), t, 0.03);
                const k = SKIN * (1 - 0.14 * step(0.9, 0.2, p[1]) * step(1.0, 2.6, -p[2] + 2.4));   // the jaw turns under, behind the chin
                return finish(grey(k), t, 0.025);
            }
            case 'nose': {
                if (t.kind === 'cap') {
                    const x = Math.abs(p[0]), nostril = spot(x, p[2], 0.2, faceAt(0, F.nose)[0] + 0.05, 0.13, 0.09);
                    return finish(grey(SKIN * (0.74 - 0.28 * nostril)), t, 0.02);
                }
                const x = Math.abs(p[0]);
                let k = SKIN * (1 - 0.06 * step(0.45, 0.95, Math.abs(t.n[0])) - 0.08 * under(t) + 0.04 * (1 - step(0.06, 0.2, x)) * step(3.4, 3.9, p[1]));
                k *= 1 - 0.07 * spot(x, p[1], 0.38, 3.3, 0.1, 0.22);                     // the groove round each wing
                return finish(grey(k), t, 0.02);
            }
            case 'ear': {
                const mid = (F.ear.top + F.ear.lobe) / 2;
                const deep = t.kind === 'cap' ? 1 - step(0.15, 0.95, Math.hypot((p[1] - mid + 0.2) / 1.0, (p[2] - F.ear.z - 0.2) / 0.55)) : 0;
                return finish(grey(SKIN * (0.95 - 0.16 * deep)), t, 0.02);
            }
            case 'earRim': return finish(grey(SKIN * (0.98 - 0.06 * under(t))), t, 0.02);
            case 'neck': return finish(grey(SKIN * (1 - 0.16 * step(22.9, 23.6, p[1]))), t, 0.03);   // in the shade of the jaw
            case 'arm': return finish(grey(Math.abs(p[1] - Y.elbow) < 0.3 && t.n[2] < -0.5 ? SKIN * 0.94 : SKIN), t, 0.03);
            case 'palm': {
                // The back of the hand has its knuckles, a little lighter; the palm is paler, with a crease across.
                const back = t.n[0] * Math.sign(p[0]);
                let k = SKIN * (0.98 - 0.04 * step(12.0, 11.7, p[1]));
                if (back > 0.3) for (const z of [0.6, 0.26, -0.07, -0.37]) k *= 1 + 0.05 * spot(p[2], p[1], z, 11.9, 0.13, 0.13);
                else if (back < -0.3) { k = Math.min(1, k * 1.04); k *= 1 - 0.08 * clamp01(1 - Math.abs(p[1] - 12.25 + 0.15 * p[2]) / 0.05); }
                return finish(grey(k), t, 0.03);
            }
            case 'finger': {
                // A nail on the back of each finger's tip (and the thumb's), paler; a soft crease at each joint.
                const st = t.shape.stations, tip = st[st.length - 1].at[1], thumb = !t.part.startsWith('fingers');
                if (t.kind === 'cap') return finish(grey(Math.min(1, SKIN * 1.03)), t, 0.03);
                const back = thumb ? dot(t.n, [0.55 * Math.sign(p[0]), 0, 0.84]) : t.n[0] * Math.sign(p[0]);
                const near = thumb ? st[st.length - 1].at[2] - p[2] : p[1] - tip;
                let k = SKIN * (0.98 - 0.05 * (1 - step(0.25, 0.75, Math.abs(t.n[0]))));
                if (!thumb && back > 0.2) for (const at of [(11.6 + tip) / 2 + 0.06, tip + 0.5]) k *= 1 - 0.1 * clamp01(1 - Math.abs(p[1] - at) / 0.05);
                const nail = step(0.35, 0.6, back) * step(0.44, 0.36, near);
                k += (1 - k) * nail * 0.75 * (0.65 + 0.35 * step(0.14, 0.06, near));
                return finish(grey(k), t, 0.03);
            }
            case 'leg': {
                let k = SKIN * (1 + 0.03 * spot(Math.abs(p[0]) - 1.45, p[1], 0, 7.35, 0.4, 0.45) * (t.n[2] > 0.3 ? 1 : 0));
                if (t.n[2] < -0.4) k *= 1 - 0.08 * clamp01(1 - Math.abs(p[1] - 6.95) / 0.07);
                return finish(grey(k), t, 0.03);
            }
            case 'shoe': {
                // A bare foot, for sandals and none: its toes, a little apart at the front, each with a nail.
                const tx = (Math.abs(p[0]) - 0.9) * 2.8, toes = p[2] > 1.9 && p[1] > 0.3 && t.n[1] > -0.2 ? 1 - step(0, 0.08, Math.min(fract(tx), 1 - fract(tx))) : 0;
                if (p[1] < 0.25) return finish(grey(SKIN * 0.8), t, 0.03);
                let k = SKIN * (1 - 0.14 * toes);
                if (p[2] > 2.15 && t.n[1] > 0.3 && Math.abs(fract(tx) - 0.5) < 0.24) k += (1 - k) * 0.45;
                return finish(grey(k), t, 0.03);
            }
            case 'torso': {
                const ax = Math.abs(p[0]);
                let k = SKIN;
                if (front(t) && p[1] > 20.4) {
                    const bone = p[1] - (21.0 + 0.1 * (ax - 0.5));
                    if (ax > 0.45 && ax < 2.3) k *= 1 + 0.03 * clamp01(1 - Math.abs(bone - 0.06) / 0.1) - 0.05 * clamp01(1 - Math.abs(bone + 0.12) / 0.14);
                    k *= 1 - 0.06 * spot(p[0], p[1], 0, 21.25, 0.32, 0.22);
                }
                return finish(grey(Math.min(1, k)), t, 0.03);
            }
        }
        return null;
    }, tags('skull', 'nose', 'ear', 'earRim', 'neck', 'arm', 'palm', 'finger', 'leg', 'shoe', 'torso'));

    // ── Hair (dyed) ──────────────────────────────────────────────────────────
    // Painted in grey — light along each lock, deeper in the grooves, strands along the way it
    // lies, a sheen where it turns to the light — and dyed the colour chosen. The one mass over the
    // skull takes the shape of each style (QuiddleModel: hairMassPoint), so a mass's layer asks
    // where each of its texels is for its own style; a style's pieces (a quiff, a bun, braids) are
    // a layer of their own.
    const phiOf = (p) => skullPhi(p[0], p[1], p[2]);
    const HI = 0.94, LO = 0.5;
    const strands = (k, t, seed, dir = null) => {
        const p = t.p, top = p[1] > 9.0;
        const d = dir ?? (top ? [p[0], 0, p[2] + 0.6].map(v => v / (Math.hypot(p[0], p[2] + 0.6) || 1)) : FALL);
        const s = streak(p, d, 0.22, 9, seed) * 0.6 + streak(p, d, 0.5, 6, seed + 1) * 0.4;
        return finish(grey(Math.min(1, k * (0.9 + s * 0.2))), t, 0.02);
    };
    const sheen = (t) => 1 + 0.08 * step(0.5, 0.92, dot(t.n, [0, 0.75, 0.66]));
    const massHair = (t, style, seed, dir = null) => {
        const phi = phiOf(t.p), k = hairClump(style, phi, t.p[1]), m = HAIR_MASS[style];
        const curls = m.curls ? 0.25 : 0.4;
        return strands((HI - curls * (1 - k) * (HI - LO) * 1.6) * sheen(t) * (0.96 + 0.06 * hash(Math.round(phi * (m.clumps || 9) / (2 * Math.PI)), 1, 2, 7)), t, seed, dir);
    };
    const lockOf = (t, seed = 0) => {
        if (t.kind === 'cap') return finish(grey(LO * 1.1), t, 0.02);
        const n = M.shapes.indexOf(t.shape);
        const middle = 1 - Math.abs(2 * fract(t.a * 2) - 1);
        const root = 0.84 + 0.16 * step(0, 0.35, t.b);
        return strands((LO + (HI - LO) * (0.62 + 0.38 * middle)) * root * sheen(t) * (0.96 + 0.06 * hash(n, 1, 2, 7)), t, 9 + n + seed);
    };
    // How far a texel of a mass is on the hair's side of the style's hairline, units (negative: on
    // the skin's). The edge comes down a little at each lock and is a little ragged.
    const past = (t, style, tips = 0.3, amp = 0.1) => {
        const p = t.p, phi = phiOf(p), ragged = (noise([p[0] * 3, 0, p[2] * 3], 1, 2) - 0.5) * amp;
        return p[1] - (hairlineAt(HAIRLINE[style], phi) - tips * (hairClump(style, phi, p[1]) - 0.5) + ragged);
    };
    const hairTop = (t, style) => { const top = HAIR_MASS[style].top; return top ? hairlineAt(top, phiOf(t.p)) - t.p[1] : 9; };
    /** A texel of the one mass, where it is for `style`: t.p (units) and t.n. */
    const onStyle = (t, style) => {
        const q = hairMassPoint(style, t.kind, t.a, t.b);
        t.p = headUnits(q); t.n = [q[3], q[4], q[5]];
        return t;
    };
    // What each painted mass is: its shape, and how its strands lie.
    const MASS_OF = { mohawk: 'buzz', cornrows: 'buzz', locs: 'up' };
    const UNDER_HAT = new Set(['underHat', 'longHat', 'bobHat', 'mulletHat']);
    const SHORT_TIPS = new Set(['crop', 'buzz', 'bowl', 'mohawk', 'cornrows']);
    for (const P of HAIR_PAINTS) {
        const style = MASS_OF[P] ?? P;
        out(`quiddle_mass_${P}`, (t) => {
            const p = t.p;
            // The skin under the hair is hair too: above the style's hairline the skull is painted deep,
            // so wherever the mass over it is cut it is hair that shows, never scalp.
            if (t.tag === 'skull') {
                if (t.kind !== 'side' || p[2] > 2.6 && p[1] < 7) return null;
                const d = past(t, style, 0, 0), top = hairTop(t, style);
                if (d > 0.3 && top > 0.3) return finish(grey(LO * 0.95), t, 0.02);
                // Close-cut heads have a soft edge besides: stubble on the skin just below the line.
                if (SHORT_TIPS.has(P) && d < 0.3 && d > -0.8) return [...grey(LO * 1.2), Math.round(140 * Math.pow(clamp01(1 + (d - 0.3) / 1.1), 1.6))];
                return null;
            }
            onStyle(t, style);
            if (UNDER_HAT.has(style) && t.p[1] > 8.8) return null;              // under the hat
            if (t.kind === 'cap') return HAIR_MASS[style].top ? null : massHair(t, style, 3);
            const short = SHORT_TIPS.has(P);
            // Behind, hair that hangs runs on into its length down the back (QuiddleShapes: backSheet): no tips there, or
            // its edge is a row of notches across the join.
            const into = (HAIR_MASS[style].hang || HAIR_MASS[style].hangBack) && Math.abs(phiOf(t.p)) > 2.0;
            if (past(t, style, short || into ? 0 : 0.3, short || into ? 0.05 : 0.1) < 0) return null;
            if (hairTop(t, style) < 0) return null;
            const x = t.p[0], y = t.p[1], z = t.p[2];
            switch (P) {
                case 'long': case 'wavy': case 'curlyLong':
                    if (Math.abs(x) < 0.12 && y > 8.3 && z > -1.4) return strands(LO, t, 2);   // the parting
                    // Wavy: lighter on each wave's crest, as the mass is shaped (QuiddleModel: waves) — across it, not a check.
                    if (P === 'wavy') return finish(grey(((massHair(t, style, 5)[0] / 255) * (0.92 + 0.08 * Math.sin((QUIDDLE_HEAD.at[1] + y * U) * 2.3 + 1.2)))), t, 0.02);
                    break;
                case 'curtains': if (Math.abs(x) < 0.1 && y > 8.4 && z > -0.5) return strands(LO, t, 2); break;
                case 'slick': return massHair(t, style, 11, [0, 0.25, -0.97]);              // combed straight back
                case 'buzz': return finish(grey(LO * (1.05 + 0.15 * hash(t.ax, t.ay, 3, 1))), t, 0.02);
                case 'mohawk': {
                    // Shaved: a shadow of stubble, the crest's root down the middle.
                    if (Math.abs(x) < 0.45) return finish(grey(LO * 0.9), t, 0.02);
                    return finish(grey(LO * (1.25 + 0.15 * hash(t.ax, t.ay, 3, 1))), t, 0.02);
                }
                case 'cornrows': {
                    // Braided in rows from the forehead to the nape, each a chain of little loops. The rows
                    // are counted by the angle round the head from its top (not by x, which runs out at the
                    // sides: a row there was a dark patch the size of an ear).
                    const across = Math.atan2(x, y - 4.2) * 5.5, row = Math.abs(fract(across + 0.5) - 0.5) * 2;
                    const link = Math.abs(Math.sin(z * 4.2 + (Math.floor(across + 0.5) & 1) * 1.5));
                    return finish(grey(row < 0.16 ? LO * 0.78 : (LO + (HI - LO) * (0.45 + 0.4 * link)) * (1 - 0.25 * row * row)), t, 0.02);
                }
                case 'locs': return finish(grey((LO + (HI - LO) * (0.5 + 0.35 * Math.abs(Math.sin(phiOf(t.p) * 11)))) * (0.92 + 0.12 * noise(t.p, 0.4, 8))), t, 0.03);
                case 'afro': case 'curly': {
                    const c = clamp01(0.55 + 0.45 * Math.sin(x * 7.1 + y * 2.3) * Math.sin(z * 6.4 - y * 3.1)) ;
                    return finish(grey((LO + (HI - LO) * (0.45 + 0.5 * c)) * sheen(t)), t, 0.03);
                }
            }
            return massHair(t, style, P.length);
        }, either(tags('skull'), parts('hairMass')));
    }
    // A style's own pieces.
    const ends = (t, low, tone = null) => {   // long hair's ends: longest in the middle, coming up at the sides, a little uneven
        const p = t.p, x = p[0] * U, k = Math.abs(Math.sin(x * 2.6));
        if (p[1] < low + (x / 2.6) ** 2 * 2.2 - 0.5 * k * k + hash(Math.floor(x * 5), 0, 0, 5) * 0.3) return null;
        return tone ? tone(t) : strands((LO + (HI - LO) * (0.55 + 0.45 * Math.pow(k, 0.6))) * sheen(t), t, 2);
    };
    const tailOf = (t, tieAt = null) => {   // a tail of hair: gathered at its tie, then in locks down its length
        if (tieAt && t.b < tieAt[1] && t.b > tieAt[0]) return finish(grey(0.32), t, 0.02);
        const k = Math.abs(Math.sin(t.a * Math.PI * 7));
        return strands((LO + (HI - LO) * (0.6 + 0.4 * k)) * sheen(t), t, 4);
    };
    // Long hair's length down the back: where it is inside the mass, over the face and the neck, clear
    // (BACK_CLEAR: forward of this, units, it would show through the neck); its ends cut.
    const BACK_CLEAR = (-1.0 - QUIDDLE_HEAD.at[2]) / U;
    const LONG_ENDS = (18.7 - QUIDDLE_HEAD.at[1]) / U;
    const backOf = (t, low, tone) => t.kind === 'cap' || t.p[2] > BACK_CLEAR ? null : ends(t, low, tone);
    const pxY = (y) => QUIDDLE_HEAD.at[1] + y * U;
    const knotOf = (t) => finish(grey((LO + (HI - LO) * (0.65 + 0.35 * Math.abs(Math.sin(t.a * Math.PI * 8 + t.b * 6)))) * sheen(t)), t, 0.03);
    const PIECES = {
        0: { quiff: lockOf },
        1: { longSweep: lockOf, curtains: lockOf, hairBackLong: (t) => backOf(t, LONG_ENDS) },
        3: { bun: knotOf },
        4: { ponytail: (t) => tailOf(t, [0.12, 0.2]) },
        5: { fringe: lockOf, fringeHat: lockOf },
        7: { spikes: lockOf },
        10: { sidePart: lockOf },
        12: { mohawk: (t) => strands((LO + (HI - LO) * (0.6 + 0.35 * Math.abs(Math.sin(t.a * Math.PI * 4)))) * sheen(t), t, 13, [0, 1, 0]) },
        14: { pigtails: (t) => tailOf(t, [0.18, 0.28]) },
        15: { braid: (t) => t.b < 0.1 ? tailOf(t) : t.b > 0.84 && t.b < 0.9 ? finish(grey(0.3), t, 0.02)
            : finish(grey((LO + (HI - LO) * (0.5 + 0.45 * Math.abs(Math.sin(t.b * 38 + (t.a < 0.5 ? 0 : 1.6))))) * sheen(t)), t, 0.02) },
        16: { spaceBunL: knotOf, spaceBunR: knotOf },
        17: { topKnot: knotOf },
        18: { pixieFringe: lockOf },
        // Wavy: lighter on each wave's crest (QuiddleShapes: its waves), its strands along it.
        19: { longSweep: lockOf, curtains: lockOf, hairBackWavy: (t) => backOf(t, LONG_ENDS, (t) => {
            const k = Math.abs(Math.sin(t.p[0] * U * 2.6));
            return strands((LO + (HI - LO) * (0.5 + 0.35 * Math.pow(k, 0.6) + 0.15 * Math.sin(pxY(t.p[1]) * 2.3 + 1.2))) * sheen(t), t, 2);
        }) },
        20: { hairBackMullet: (t) => backOf(t, (21.3 - QUIDDLE_HEAD.at[1]) / U) },
        21: { bowlFringe: lockOf, fringeHat: lockOf },
        22: { curtainLocks: lockOf },
        23: { bangs: lockOf, fringeHat: lockOf, curtains: lockOf, hairBackLong: (t) => backOf(t, LONG_ENDS) },
        26: { locs: (t) => finish(grey((LO + (HI - LO) * (0.5 + 0.4 * Math.abs(Math.sin(t.b * 30 + t.a * 6)))) * sheen(t)), t, 0.03) },
        // Long curls: ringlets — rows of coils down the length, light on each coil (QuiddleShapes: their bumps).
        28: { curtains: (t) => finish(grey((LO + (HI - LO) * (0.45 + 0.45 * Math.abs(Math.sin(t.b * 16)) * (0.7 + 0.3 * Math.abs(Math.sin(t.a * Math.PI * 3))))) * sheen(t)), t, 0.03),
              hairBackCurls: (t) => backOf(t, LONG_ENDS, (t) => {
                  const x = t.p[0] * U, y = pxY(t.p[1]), coil = 0.5 + 0.5 * Math.sin(x * 5.2) * Math.sin(y * 3.4 + x * 1.3);
                  return finish(grey((LO + (HI - LO) * (0.4 + 0.55 * coil)) * sheen(t)), t, 0.03);
              }) },
        29: { tousled: lockOf },
    };
    HAIR_STYLES.forEach((st, n) => {
        if (!st?.pieces) return;
        const table = PIECES[n];
        if (!table) throw new Error(`hair ${n + 1}: no painter for its pieces`);
        out(`quiddle_hair_${n + 1}`, (t) => table[t.part]?.(t) ?? null, parts(...Object.keys(table)));
    });

    // ── Beards and moustaches (dyed the colour of the hair) ───────────────────
    // Stubble is paint: a shadow of hair over the jaw, the chin and the lip, in a soft-edged patch
    // that leaves the cheeks clear. The rest are shapes.
    const MW = 0.72;
    const stubbleOn = (t, lip = true) => {
        if (t.tag !== 'skull' || t.kind !== 'side' || t.p[2] < -0.5) return 0;
        const x = Math.abs(t.p[0]), y = t.p[1], phi = Math.abs(phiOf(t.p));
        const jaw = step(3.6, 2.6, y - 0.5 * clamp01((phi - 0.8) / 0.7) * 1.6) * step(1.75, 1.45, phi);
        const top = lip ? spot(x, y, 0, 2.5, 1.0, 0.32) : 0;
        const mouth = 1 - spot(x, y, 0, F.mouth - 0.05, MW + 0.12, 0.2);
        return clamp01(Math.max(jaw, top)) * mouth;
    };
    const beardHair = (t) => {
        if (t.kind === 'cap') return finish(grey(LO), t, 0.02);
        const p = t.p, tone = LO + (HI - LO) * clamp01(0.85 - under(t) * 0.6);
        return strands(tone * (0.93 + 0.1 * Math.abs(Math.sin(Math.atan2(p[0], p[2]) * 9))), t, 6);
    };
    const stubble = (t, k, strength) => {
        if (k <= 0.02) return null;
        return [...grey(LO * 1.1), Math.round(255 * k * (0.65 + 0.35 * hash(t.ax, t.ay, 5, 2)) * strength)];
    };
    const BEARDS = {
        1: { shapes: [], stubble: 0.42 },
        2: { shapes: ['beard'], stubble: 0.35 },
        3: { shapes: ['boxedBeard'], stubble: 0.35 },
        4: { shapes: ['goatee'], stubble: 0, patch: (t) => spot(Math.abs(t.p[0]), t.p[1], 0, 1.1, 0.75, 0.7) * 0.5 },
        5: { shapes: ['chinStrap'], stubble: 0 },
        6: { shapes: ['chopsL', 'chopsR'], stubble: 0 },
        7: { shapes: ['beard', 'beardLong'], stubble: 0.35 },
        8: { shapes: ['beard', 'forkL', 'forkR'], stubble: 0.35 },
        9: { shapes: [], stubble: 0, patch: (t) => clamp01(1 - Math.hypot(t.p[0] / 0.24, (t.p[1] - 1.5) / 0.22)) * 1.4 },
        10: { shapes: [], stubble: 0.62, neck: true },
    };
    for (let n = 1; n < QUIDDLE_LOOKS.beard; n++) {
        const B = BEARDS[n];
        out(`quiddle_beard_${n}`, (t) => {
            if (t.tag === 'beard') return B.shapes.includes(t.part) ? beardHair(t) : null;
            if (t.tag !== 'skull') return null;
            if (B.patch) { const k = B.patch(t); return k > 0.02 && t.kind === 'side' && t.p[2] > 0 ? [...grey(LO * 0.95), Math.round(255 * clamp01(k))] : null; }
            return B.stubble ? stubble(t, stubbleOn(t), B.stubble) : null;
        }, either(tags('skull'), parts(...B.shapes)));
    }
    for (let n = 1; n < QUIDDLE_LOOKS.moustache; n++) {
        const own = [`tache${n}`, ...(n === 7 ? ['manchuL', 'manchuR'] : [])];
        out(`quiddle_tache_${n}`, (t) => own.includes(t.part) ? beardHair(t) : null, parts(...own));
    }

    // ── Hats (dyed; some with an undyed layer) ───────────────────────────────
    const radial = (p) => Math.atan2(p[0], p[2]);
    const weave = (t, k) => finish(grey(k * (0.94 + 0.08 * noise(t.p, 0.35, 4))), t, 0.03);
    const felt = (t, k) => finish(grey(k * (0.95 + 0.06 * noise(t.p, 0.6, 5)) * (t.tag === 'hatBrim' && t.n[1] < -0.3 ? 0.78 : 1)), t, 0.025);
    const bandAt = (t, y0, y1) => t.tag !== 'hatBrim' && t.p[1] > y0 && t.p[1] < y1;
    const GOLD = hex(0xd6b04c), IVORY = hex(0xe9e1cc), RED = hex(0xc8433a), PINK = hex(0xe6a3b4), WHITE = hex(0xf2efe8), DARK = hex(0x2b2422);
    const HATS = [
        null,
        // 1 — straw: plaited, ring after ring, with a darker band round the crown.
        [['strawHat'], (t) => {
            const p = t.p;
            if (t.tag === 'hat' && t.kind === 'side' && p[1] < 8.6) return finish(grey(0.5 + 0.08 * step(7.8, 8.5, p[1])), t, 0.02);
            const ring = t.tag === 'hatBrim' || t.kind === 'cap' ? Math.hypot(p[0], p[2]) : p[1] * 1.1;
            const plait = fract(ring * 1.1 + (Math.floor(Math.atan2(p[0], p[2]) * 9) & 1) * 0.5) < 0.5;
            return finish(grey((plait ? 0.96 : 0.82) * (t.tag === 'hatBrim' && t.n[1] < -0.3 ? 0.75 : 1)), t, 0.035);
        }],
        // 2 — a cap: six panels sewn to a button on top, a stiff peak.
        [['cap'], (t) => capPaint(t)],
        // 3 — a knitted beanie, ribbed, its edge turned up.
        [['beanie'], (t) => {
            const p = t.p, rib = fract(radial(p) * (p[1] < 7.75 ? 9 : 7)) < 0.45 ? 0.8 : 0.95;
            if (t.kind === 'cap') return finish(grey(0.9 - 0.12 * noise([p[0] * 4, 0, p[2] * 4], 1, 3)), t, 0.03);
            return finish(grey(rib * (p[1] < 7.75 ? 0.92 : 1)), t, 0.03);
        }],
        // 4 — a top hat, a band of ribbon round it.
        [['topHat'], (t) => felt(t, bandAt(t, 7.6, 8.6) ? 0.55 : 0.92)],
        // 5 — a cowboy hat, a band with a buckle (undyed).
        [['cowboyHat'], (t) => felt(t, bandAt(t, 7.55, 8.3) ? 0.6 : 0.9), (t) => bandAt(t, 7.55, 8.3) && front(t) && Math.abs(t.p[0]) < 0.45 ? finish(GOLD, t, 0.02) : null],
        // 6 — a wizard's hat, stars and moons on it (undyed).
        [['wizardHat'], (t) => felt(t, 0.88), (t) => {
            if (t.tag !== 'hat') return null;
            const p = t.p, a = radial(p) * 2.4, y = p[1] * 0.85, c = [Math.floor(a), Math.floor(y)];
            if (hash(c[0], c[1], 3, 4) > 0.45) return null;
            const fx = fract(a) - 0.5, fy = fract(y) - 0.5, r = Math.hypot(fx, fy), th = Math.atan2(fy, fx);
            const star = r < 0.22 * (0.5 + 0.5 * Math.pow(Math.abs(Math.cos(th * 2.5)), 3));
            const moon = hash(c[0], c[1], 5, 6) > 0.6 && r < 0.2 && Math.hypot(fx - 0.08, fy - 0.05) > 0.17;
            return star || moon ? finish(GOLD, t, 0.02) : null;
        }],
        // 7 — a crown: gold, its top cut into points, jewels in the band (undyed).
        [['crown'], (t) => {
            const p = t.p, a = radial(p) * 8 / Math.PI, pt = 1 - Math.abs(fract(a) - 0.5) * 2;
            if (p[1] > 8.5 + 1.25 * pt) return null;
            return finish(grey(0.92 * (p[1] < 7.85 || (p[1] > 8.4 && p[1] < 8.55) ? 0.85 : 1) * (0.93 + 0.1 * Math.max(0, t.n[1] + t.n[2] * 0.5))), t, 0.02);
        }, (t) => {
            const p = t.p, a = radial(p) * 8 / Math.PI;
            if (p[1] < 7.9 || p[1] > 8.4 || Math.abs(fract(a) - 0.5) > 0.16 || t.n[0] * p[0] + t.n[2] * p[2] < 0) return null;
            return finish([RED, hex(0x2f6fd0), hex(0x3a9a4a)][Math.floor(a + 16) % 3], t, 0.02);
        }],
        // 8 — a beret, felted.
        [['beret'], (t) => felt(t, 0.9)],
        // 9 — a bowler, a band round it.
        [['bowler'], (t) => felt(t, bandAt(t, 7.6, 8.35) ? 0.6 : 0.88)],
        // 10 — a bucket hat, stitched in rings.
        [['bucketHat'], (t) => weave(t, 0.92 * (1 - 0.12 * (Math.abs(fract((t.tag === 'hatBrim' ? Math.hypot(t.p[0], t.p[2]) : t.p[1]) * 2.2) - 0.5) > 0.45 ? 1 : 0)))],
        // 11 — a headband, ribbed across.
        [['headband'], (t) => finish(grey(0.92 * (fract(radial(t.p) * 12) < 0.45 ? 0.88 : 1)), t, 0.02)],
        // 12 — a bandana, with a paisley of curls in its cloth.
        [['bandana'], (t) => {
            const p = t.p, u = radial(p) * 3.0, v = p[1] * 1.2, c = [Math.floor(u), Math.floor(v)];
            const fx = fract(u) - 0.5, fy = fract(v) - 0.5, r = Math.hypot(fx, fy);
            const swirl = Math.abs(r - 0.28 - 0.05 * Math.sin(Math.atan2(fy, fx) * 2 + hash(c[0], c[1], 1, 2) * 6)) < 0.05;
            return finish(grey(0.9 * (swirl ? 0.7 : 1) * (Math.abs(r) < 0.06 ? 0.75 : 1)), t, 0.03);
        }],
        // 13 — a chef's hat, its pleats deeper in shade.
        [['chefHat'], (t) => finish(grey(0.97 * (1 - 0.1 * (0.5 - 0.5 * Math.cos(radial(t.p) * 9)) * step(8.9, 9.7, t.p[1]))), t, 0.02)],
        // 14 — a horned helmet: metal, riveted at its rim; its horns ivory (undyed).
        [['vikingHelmet'], (t) => {
            if (t.tag === 'horn') return null;
            const p = t.p, rim = t.tag === 'hatBrim', rivet = rim && Math.abs(fract(radial(p) * 4) - 0.5) < 0.08 && Math.abs(p[1] - 7.65) < 0.12;
            return finish(grey((rim ? 0.75 : 0.88) * (rivet ? 1.15 : 1) * (0.9 + 0.12 * Math.max(0, t.n[1]))), t, 0.015);
        }, (t) => t.tag === 'horn' ? finish(mul(IVORY, 0.85 + 0.15 * Math.abs(Math.sin(t.b * 22))), t, 0.02) : null],
        // 15 — a party hat in stripes (undyed white between), a white pompom.
        [['partyHat'], (t) => t.tag === 'pompom' ? null : finish(grey(0.92), t, 0.02),
            (t) => t.tag === 'pompom' ? finish(WHITE, t, 0.04) : fract(t.a * 6 + t.b * 1.5) < 0.4 ? finish(WHITE, t, 0.02) : null],
        // 16 — a flat cap, in tweed.
        [['flatCap'], (t) => finish(grey(0.86 * (0.9 + 0.2 * Math.abs(Math.sin((t.p[0] + t.p[2]) * 18) * Math.sin((t.p[0] - t.p[2]) * 18)))), t, 0.03)],
        // 17 — a sun hat, a ribbon round its crown (undyed).
        [['sunHat'], (t) => weave(t, 0.93), (t) => bandAt(t, 7.6, 8.25) ? finish(mul(WHITE, 0.95), t, 0.02) : null],
        // 18 — a hard hat, a reflective stripe (undyed).
        [['hardHat'], (t) => finish(grey(0.93 * (0.92 + 0.1 * Math.max(0, t.n[1]))), t, 0.015), (t) => t.tag === 'hat' && Math.abs(t.p[1] - 9.0) < 0.22 ? finish(hex(0xd8dcde), t, 0.02) : null],
        // 19 — a graduation cap: a board and a cap, a gold tassel (undyed).
        [['mortarboard'], (t) => t.tag === 'tassel' ? null : felt(t, 0.85), (t) => t.tag === 'tassel' ? finish(GOLD, t, 0.03) : null],
        // 20 — a cap worn backwards.
        [['capBack'], (t) => capPaint(t)],
        // 21 — a crown of flowers: a green wreath (dyed), the flowers (undyed).
        [['flowerCrown'], (t) => t.tag === 'flower' ? null : finish(grey(0.85 * (0.85 + 0.25 * noise(t.p, 0.3, 6))), t, 0.03),
            (t) => {
                if (t.tag !== 'flower') return null;
                const n = M.shapes.indexOf(t.shape), petal = [WHITE, PINK, hex(0xf0d050), hex(0xb48ad8), hex(0xf09a5a)][n % 5];
                const up = t.n[1], r = Math.hypot(t.n[0], t.n[2]);
                return finish(up > 0.75 && r < 0.3 ? hex(0xf2c840) : mul(petal, 0.85 + 0.15 * Math.abs(Math.sin(Math.atan2(t.n[0], t.n[2]) * 5))), t, 0.02);
            }],
        // 22, 23 — ears on a band: soft, their insides pink (undyed).
        [['bunnyEars'], (t) => finish(grey(0.93), t, 0.03), (t) => t.tag === 'animalEar' && t.n[2] > 0.35 && t.b > 0.15 && t.b < 0.92 && Math.abs(t.a - 0.5) > 0.0 ? finish(PINK, t, 0.02) : null],
        [['catEars'], (t) => finish(grey(0.9), t, 0.03), (t) => t.tag === 'animalEar' && t.n[2] > 0.35 && t.b > 0.12 && t.b < 0.8 ? finish(PINK, t, 0.02) : null],
    ];
    function capPaint(t) {
        const p = t.p;
        if (t.tag === 'hatBrim') return finish(grey(t.n[1] < -0.3 ? 0.72 : 0.88), t, 0.02);
        if (t.kind === 'cap') return finish(grey(Math.hypot(p[0], p[2]) < 0.35 ? 0.7 : 0.92), t, 0.02);
        const seam = Math.abs(fract(Math.atan2(p[0], p[2]) / (Math.PI / 3)) - 0.5) > 0.47 && p[1] > 7.6;
        return finish(grey((seam ? 0.74 : 0.92) * (p[1] < 7.45 ? 0.82 : 1)), t, 0.03);
    }
    HATS.forEach((h, n) => {
        if (!h) return;
        const [own, fn, detail] = h;
        out(`quiddle_hat_${n}`, fn, parts(...own));
        if (QUIDDLE_DETAIL.hat[n]) out(`quiddle_hat_${n}_d`, detail ?? (() => null), parts(...own));
    });

    // ── Glasses and masks (frames dyed; lenses and trims not) ─────────────────
    // Drawn on the shell round the face at the eyes (head units, as the model is built: the eyes at
    // E), cut out everywhere else; a mask on the lower shell. A lens is a shape about the eye: a
    // circle, a rounded rectangle, a cat's eye, a teardrop, a heart, a star.
    const lensSD = (kind, u, v, r) => {
        switch (kind) {
            case 'round': return Math.hypot(u, v) - r;
            case 'rect': { const qx = Math.abs(u) - r * 1.15, qy = Math.abs(v) - r * 0.78, k = 0.25; return Math.hypot(Math.max(qx + k, 0), Math.max(qy + k, 0)) + Math.min(Math.max(qx, qy), 0) - k; }
            case 'thick': { const qx = Math.abs(u) - r * 1.1, qy = Math.abs(v) - r * 0.82, k = 0.3; return Math.hypot(Math.max(qx + k, 0), Math.max(qy + k, 0)) + Math.min(Math.max(qx, qy), 0) - k; }
            case 'cat': return (Math.hypot(u / (r * 1.2), (v - 0.18 * u * u / r) / (r * 0.75)) - 1) * r * 0.8;
            case 'aviator': return (Math.hypot(u / (r * 1.15), v / (r * (v < 0 ? 1.05 : 0.8))) - 1) * r * 0.85 - Math.max(0, -u) * 0.05;
            case 'wayfarer': { const qx = Math.abs(u) - r * 1.15, qy = Math.abs(v + 0.05 * u) - r * 0.75, k = 0.2; return Math.hypot(Math.max(qx + k, 0), Math.max(qy + k, 0)) + Math.min(Math.max(qx, qy), 0) - k - Math.max(0, v) * 0.15; }
            case 'half': return Math.max(Math.hypot(u / (r * 1.1), v / (r * 0.75)) - 1, v / r + 0.05) * r * 0.8;
            case 'goggle': return (Math.hypot(u / (r * 1.25), v / (r * 0.95)) - 1) * r;
            case 'heart': {
                const s = r * 2.1, x = Math.abs(u) / s, y = (v + r * 0.9) / s;
                if (y + x > 1) return (Math.hypot(x - 0.25, y - 0.75) - Math.SQRT2 / 4) * s;
                const k = 0.5 * Math.max(x + y, 0);
                return Math.sqrt(Math.min(x * x + (y - 1) ** 2, (x - k) ** 2 + (y - k) ** 2)) * Math.sign(x - y) * s;
            }
            case 'star': { const a = Math.atan2(u, v), rr = r * 1.15 * (0.55 + 0.45 * Math.pow(0.5 + 0.5 * Math.cos(5 * a), 2)); return (Math.hypot(u, v) - rr) * 0.7; }
        }
        return 9;
    };
    /** A pair of lenses at the eyes, its frame `w` thick; `which`: both, or only the right (-1). */
    const lensAt = (t, kind, r, dy = 0) => {
        const x = t.p[0], side = x < 0 ? -1 : 1, u = side * (x - side * (E.x + 0.05)), v = t.p[1] - (E.y + dy);
        return { d: lensSD(kind, u, v, r), side, u, v };
    };
    const temple = (t, y = E.y + 0.35) => {
        // The arms, from the outer edge of each lens back along the side of the head.
        const ax = Math.abs(t.p[0]);
        return ax > 2.6 && t.p[2] > -0.6 && t.p[2] < 3.0 && Math.abs(t.p[1] - y - 0.02 * (2.6 - t.p[2])) < 0.09;
    };
    const SPEC_KINDS = {
        1: { kind: 'round', r: 0.92, w: 0.08 }, 2: { kind: 'rect', r: 0.82, w: 0.08 }, 3: { kind: 'thick', r: 0.86, w: 0.2 }, 4: { kind: 'cat', r: 0.86, w: 0.12 },
        5: { kind: 'half', r: 0.86, w: 0.08, dy: -0.45 }, 6: { kind: 'aviator', r: 0.95, w: 0.06, tint: hex(0x3a3328) }, 7: { kind: 'round', r: 0.95, w: 0.1, tint: hex(0x1e1a1a) },
        8: { kind: 'wayfarer', r: 0.88, w: 0.17, tint: hex(0x1c1a1a) }, 12: { kind: 'goggle', r: 1.0, w: 0.22, tint: hex(0xe08a2a), strap: true },
        13: { kind: 'star', r: 1.0, w: 0.12, tint: hex(0xe05a8a) }, 14: { kind: 'heart', r: 0.95, w: 0.12, tint: hex(0xd8344e) },
    };
    const onSpecs = (t) => t.tag === 'specs' && t.p[2] > -1;
    const GLASSES = {};
    for (const [n, S] of Object.entries(SPEC_KINDS)) {
        GLASSES[n] = [
            (t) => {
                if (S.strap && t.tag === 'skull') return t.kind === 'side' && Math.abs(t.p[1] - E.y - 0.1) < 0.42 && t.p[2] < 2.8 ? finish(grey(0.55), t, 0.02) : null;
                if (!onSpecs(t)) return null;
                const { d } = lensAt(t, S.kind, S.r, S.dy ?? 0);
                const rim = Math.abs(d) - S.w / 2;
                const bridge = Math.abs(t.p[0]) < E.x - S.r * 0.9 && Math.abs(t.p[1] - (E.y + (S.dy ?? 0) + 0.25)) < (S.strap ? 0.25 : 0.06 + S.w * 0.3);
                const band = S.strap && Math.abs(t.p[1] - E.y - 0.1) < 0.4 && Math.abs(t.p[0]) > E.x + S.r;
                if (rim < 0.03 || bridge || band || (!S.strap && temple(t))) return opaque(grey(0.9 * (0.9 + 0.12 * Math.max(0, t.n[1]))), Math.max(cover(rim), bridge || band || temple(t) ? 1 : 0));
                return null;
            },
            S.tint ? (t) => {
                if (!onSpecs(t)) return null;
                const { d, u, v } = lensAt(t, S.kind, S.r, S.dy ?? 0);
                if (d > -S.w / 2 + 0.02) return null;
                const glint = Math.abs(u + v * 0.8 - 0.3) < 0.07 || Math.abs(u + v * 0.8 - 0.1) < 0.03;
                return finish(glint ? mix(S.tint, WHITE, 0.5) : mul(S.tint, 0.85 + 0.25 * clamp01(-v / S.r)), t, 0.01);
            } : null,
        ];
    }
    // 9 — sport shades: one dark band across both eyes, wrapping round.
    GLASSES[9] = [
        (t) => onSpecs(t) && (temple(t, E.y + 0.45) || (Math.abs(t.p[1] - E.y - 0.75) < 0.12 && Math.abs(t.p[0]) < 3.0)) ? finish(grey(0.9), t, 0.02) : null,
        (t) => {
            if (!onSpecs(t)) return null;
            const x = Math.abs(t.p[0]), v = t.p[1] - E.y, edge = Math.max(v - 0.7, -0.75 - v + 0.25 * (x / 2.8) ** 2, x - 2.9);
            if (edge > 0) return null;
            return finish(mix(hex(0x262a33), hex(0x4f6a9a), 0.4 * clamp01(0.5 - v)), t, 0.01);
        },
    ];
    // 10 — a monocle over the right eye, on a gold chain.
    GLASSES[10] = [
        (t) => { if (!onSpecs(t)) return null; const { d, side } = lensAt(t, 'round', 0.92); return side < 0 && Math.abs(d) < 0.06 ? finish(grey(0.9), t, 0.02) : null; },
        (t) => {
            if (!onSpecs(t) || t.p[0] > 0) return null;
            const d = seg(t.p[0], t.p[1], -(E.x + 0.75), E.y - 0.5, -3.3, E.y - 1.8, 0.035);
            return d < 0 && fract(Math.hypot(t.p[0], t.p[1]) * 9) < 0.6 ? finish(GOLD, t, 0.02) : null;
        },
    ];
    // 11 — an eye patch over the right eye, on a strap round the head.
    GLASSES[11] = [
        (t) => {
            const strap = (x, y) => Math.abs(y - (E.y + 0.25 + (x + E.x) * -0.42)) < 0.08;
            if (t.tag === 'skull') return t.kind === 'side' && t.p[2] < 2.5 && strap(t.p[0], t.p[1]) ? finish(grey(0.3), t, 0.02) : null;
            if (!onSpecs(t)) return null;
            const { side, u, v } = lensAt(t, 'round', 0.9);
            if (side < 0 && (Math.hypot(u / 0.95, v / 0.8) < 1)) return finish(grey(0.28 * (1 - 0.15 * Math.hypot(u, v))), t, 0.02);
            return strap(t.p[0], t.p[1]) && (side > 0 || Math.hypot(u, v) > 0.8) ? finish(grey(0.3), t, 0.02) : null;
        },
        (t) => {
            if (!onSpecs(t)) return null;
            const { side, u, v } = lensAt(t, 'round', 0.9);
            return side < 0 && Math.abs(Math.hypot(u / 0.95, v / 0.8) - 0.92) < 0.04 ? finish(hex(0x5a4a40), t, 0.02) : null;
        },
    ];
    // 17 — a masquerade mask round the eyes, its edge trimmed in gold.
    const domino = (t) => {
        const x = Math.abs(t.p[0]), v = t.p[1] - E.y;
        return Math.max(Math.hypot((x - 1.55) / 2.1, (v - 0.15 - 0.2 * ((x - 1.55) / 1.8) ** 2) / 1.05) - 1, -(Math.hypot((x - 1.65) / 0.95, (v + 0.05) / 0.62) - 1));
    };
    GLASSES[17] = [
        (t) => onSpecs(t) && domino(t) < 0 ? opaque(grey(0.88 * (0.9 + 0.1 * t.n[1])), 1) : null,
        (t) => onSpecs(t) && domino(t) < 0 && domino(t) > -0.07 ? finish(GOLD, t, 0.02) : null,
    ];
    // 15, 16 — a face mask, pleated, its loops to the ears; a bandana over the nose and mouth.
    const onMask = (t) => t.tag === 'mask' && t.p[2] > 0.5;
    GLASSES[15] = [
        (t) => {
            if (t.tag === 'skull') { const ax = Math.abs(t.p[0]); return t.kind === 'side' && ax > 3.4 && t.p[2] < 2.0 && t.p[2] > -0.6 && (Math.abs(t.p[1] - 4.2) < 0.07 || Math.abs(t.p[1] - 1.6) < 0.07) ? finish(grey(0.9), t, 0.02) : null; }
            if (!onMask(t)) return null;
            const ax = Math.abs(t.p[0]), y = t.p[1];
            if (y > 4.35 - 0.3 * (ax / 3) ** 2 || y < 0.7 + 0.5 * (ax / 3) ** 2 || ax > 3.3) return null;
            return finish(grey(0.94 * (1 - 0.1 * (fract((y - 1.1) * 1.4) < 0.12 ? 1 : 0))), t, 0.02);
        }, null,
    ];
    GLASSES[16] = [
        (t) => {
            if (!onMask(t)) return null;
            const ax = Math.abs(t.p[0]), y = t.p[1];
            if (y > 4.1 - 0.15 * ax || y < -0.6 + 0.9 * ax || ax > 3.6) return null;
            const u = t.p[0] * 2.2, v = y * 2.2, fx = fract(u) - 0.5, fy = fract(v) - 0.5, r = Math.hypot(fx, fy);
            const swirl = Math.abs(r - 0.3) < 0.06 || r < 0.08;
            return finish(grey(0.88 * (swirl ? 0.72 : 1) * (1 - 0.06 * (0.5 - 0.5 * Math.cos(t.p[0] * 4)))), t, 0.03);
        }, null,
    ];
    // 18 — a clown's nose: a ball (dyed), its shine (undyed).
    GLASSES[18] = [(t) => t.tag === 'noseBall' ? finish(grey(0.92), t, 0.02) : null, (t) => t.tag === 'noseBall' && dot(t.n, [0.35, 0.55, 0.76]) > 0.9 ? finish(WHITE, t, 0.01) : null];
    for (let n = 1; n < QUIDDLE_LOOKS.glasses; n++) {
        const [fn, detail] = GLASSES[n];
        const only = either(parts('specs', 'faceMask', 'clownNose'), tags('skull'));
        out(`quiddle_glasses_${n}`, fn, only);
        if (QUIDDLE_DETAIL.glasses[n]) out(`quiddle_glasses_${n}_d`, detail ?? (() => null), only);
    }

    // ── Clothes (dyed; their `_d` layers are not) ─────────────────────────────
    // Cut to QUIDDLE_Y: shoulder 21.2, armpit 19.9, waist 16.7, crotch 13.0, knee 7.1, ankle 1.3;
    // elbow 16.6, wrist 12.9. Cloth hangs in a few broad, soft folds; leather has a gentle sheen.
    // A garment is made the way the real one is: its seams, hems and cuffs stitched, its pockets
    // and its fly where they go, creases where it bends.
    // The weave of the cloth, which shows up close: threads across and along, a few texels apart, very faint.
    const threads = (t) => 1 + 0.022 * (Math.sin(t.p[1] * 38) + Math.sin((t.p[0] * 0.8 + t.p[2] * 0.6) * 38 + (t.tag === 'arm' ? t.p[2] * 9 : 0))) * 0.5;
    const cloth = (k, t, seed, folds = 0.1) => finish(grey(k * threads(t) * (1 + (streak(t.p, FALL, 1.7, 4, seed) - 0.5) * folds * 1.2 - 0.1 * under(t))), t, 0.04);
    const leather = (k, t) => finish(grey(k * (0.95 + noise(t.p, 1.8, 6) * 0.1 + 0.05 * Math.max(0, t.n[1]))), t, 0.03);
    const ribbed = (k, t, n = 7) => finish(grey(k * (fract(Math.atan2(t.p[0] - Math.sign(t.p[0]) * (t.tag === 'cuff' ? 3.6 : 0), t.p[2]) * n) < 0.42 ? 0.84 : 1)), t, 0.03);
    const seamed = (k, t) => Math.abs(t.n[0]) > 0.985 && Math.sign(t.n[0]) === Math.sign(t.p[0]) ? k * 0.9 : k;
    const C = 0.93;   // the tone of plain cloth: dyed, it is about the colour chosen
    /** How much of a line `w` px either side of where d = 0 covers a point: its edge a texel of the body wide (M.density to a px). */
    const BODY_TX = 1.2 / M.density;
    const line = (d, w = 0.04) => clamp01(0.5 - (Math.abs(d) - w) / BODY_TX);
    /** A row of stitches along a line: dashes along `s`. */
    const stitches = (d, s, w = 0.035) => line(d, w) * (fract(s / 0.26) < 0.62 ? 1 : 0);
    /** Where a point of a sleeve or a leg is round it: the angle about its own middle. */
    const roundArm = (t) => Math.atan2(t.p[0] - Math.sign(t.p[0]) * 3.36, t.p[2] + 0.2);
    /** A neckline: round (a crew neck, a blouse's scoop), or a V. True where the skin shows. */
    const neckOpen = (t, y0, w, v = false) => front(t) && t.p[1] > y0 && Math.abs(t.p[0]) < (v ? (t.p[1] - y0) * w : w * Math.sqrt(clamp01((t.p[1] - y0) / 0.9)));
    /** The two seams down a sleeve and a leg — outside and inside — darker. */
    const sideSeams = (k, t) => Math.abs(t.n[0]) > 0.985 ? k * 0.9 : k;
    const plaid = (t, k) => {   // a check of darker and lighter bands both ways, in tones of the one colour
        const u = (t.tag === 'arm' ? roundArm(t) * 1.2 : t.p[0] * 1.15 + t.p[2] * 0.4), v = t.p[1] * 1.15;
        const a = Math.abs(fract(u) - 0.5) < 0.16, b = Math.abs(fract(v) - 0.5) < 0.16, thin = Math.abs(fract(u + 0.5) - 0.5) < 0.03 || Math.abs(fract(v + 0.5) - 0.5) < 0.03;
        return k * (a && b ? 0.66 : a || b ? 0.8 : 1) * (thin ? 1.06 : 1);
    };
    const BELT = hex(0x5a3a22), BUCKLE = hex(0xd8b24a), SHIRT = hex(0xf0ece2), BUTTON = hex(0xe8e2d2), BRASS = hex(0xc9a24a), THREAD = hex(0xe6c77a);
    const buttonsDown = (t, y0, y1, gap, x = 0, r = 0.09) => front(t) && t.p[1] > y0 && t.p[1] < y1 && Math.hypot(t.p[0] - x, fract((t.p[1] - y0) / gap) * gap - gap / 2) < r;
    const BODY = tags('torso', 'arm');
    const TOPS = [
        // 1 — a T-shirt: short sleeves, a ribbed crew neck, side seams, its hems stitched; worn loose over the waist.
        [(t) => tee(t, 1, 18.6), null, BODY],
        // 2 — a shirt: long sleeves to a cuff, a collar, a pocket on the chest, a yoke behind, buttoned, tucked in.
        [(t) => shirt(t, 2), (t) => shirtButtons(t), either(BODY, parts('shirtCollar'))],
        // 3 — a jumper: knitted in rows of little V's, loose, a roll collar, ribbed cuffs and hem.
        [(t) => {
            const y = t.p[1];
            const knit = (u, v) => { const vee = Math.abs(Math.abs(fract(u) - 0.5) * 2 - fract(v)); return 1 - 0.07 * clamp01(1 - vee / 0.3); };
            if (t.tag === 'torso') return y < 15.1 ? null : finish(grey(C * knit(t.p[0] * 2.6, y * 3.2) * (1 - 0.08 * under(t))), t, 0.035);
            if (t.tag === 'arm') return y < 13.4 ? null : finish(grey(C * knit(roundArm(t) * 1.6, y * 3.2)), t, 0.035);
            if (t.part === 'hem' || t.part === 'rollCollar') return ribbed(C * 0.95, t);
            if (t.part.startsWith('cuff')) return ribbed(C * 0.95, t, 2.2);
            return null;
        }, null, either(BODY, parts('hem', 'rollCollar', 'cuffL', 'cuffR'))],
        // 4 — a tunic: long sleeves, a slit at the throat trimmed and laced, belted, its skirt to mid thigh.
        [(t) => {
            const y = t.p[1], ax = Math.abs(t.p[0]);
            if (t.tag === 'torso') {
                if (y < 15.2) return null;
                if (front(t) && y > 19.8) { const open = (y - 19.8) * 0.36; if (ax < open) return null; if (ax < open + 0.26) return cloth(C * 0.62 * (1 - 0.15 * stitches(ax - open - 0.19, y)), t, 4, 0.05); }
                if (y > 21.3) return cloth(C * 0.62, t, 4, 0.05);
                return cloth(seamed(C, t) * (1 - 0.1 * stitches(y - 21.22, t.p[0] + t.p[2])), t, 4);
            }
            if (t.tag === 'arm') return y < 13.15 ? null : cloth(sideSeams(y < 13.6 ? C * 0.62 : C, t) * (1 - 0.12 * stitches(y - 13.68, roundArm(t) * 0.8)), t, 4);
            if (t.part === 'tunic') return cloth((y < 11.35 ? C * 0.62 : C * 0.97) * (1 - 0.12 * stitches(y - 11.43, Math.atan2(t.p[0], t.p[2]) * 2.5)), t, 4, 0.14);
            return null;
        }, (t) => {
            const y = t.p[1], ax = Math.abs(t.p[0]);
            if (t.tag === 'torso' && front(t) && y > 19.95 && y < 21.25) {
                const open = (y - 19.8) * 0.36, k = Math.abs(fract((y - 19.8) / 0.42) * 2 - 1);
                if (ax < open + 0.05 && Math.abs(ax - (open + 0.05) * k) < 0.045) return finish(mul(BELT, 1.25), t, 0.02);
            }
            if (t.part !== 'belt') return null;
            return front(t) && ax < 0.45 ? finish(ax > 0.32 || Math.abs(y - 16.82) > 0.17 ? BUCKLE : mul(BELT, 0.8), t, 0.02) : finish(mul(BELT, (0.95 + noise(t.p, 1.8, 6) * 0.1) * (1 - 0.15 * stitches(Math.abs(y - 16.82) - 0.2, t.p[0] + t.p[2], 0.025))), t, 0.03);
        }, either(BODY, parts('tunic', 'belt'))],
        // 5 — a waistcoat over a white shirt (its sleeves and collar undyed).
        [(t) => waistcoat(t), (t) => overShirt(t, waistcoat), either(BODY, parts("shirtCollar"))],
        // 6 — a blouse: full sleeves gathered at the shoulder and the wrist, a frilled scoop neck, laced.
        [(t) => {
            const y = t.p[1];
            if (t.tag === 'torso') {
                if (y < 15.85 || neckOpen(t, 20.4, 1.3)) return null;
                let k = C;
                if (neckOpen(t, 20.22, 1.48)) k *= 1.02 - 0.08 * Math.max(0, Math.sin(t.p[0] * 14));
                return cloth(k, t, 6, 0.14);
            }
            if (t.tag === 'arm') {
                if (y < 12.95) return null;
                const gather = Math.max(step(19.4, 20.6, y), step(14.4, 13.3, y));
                return cloth((y < 13.4 ? C * 0.86 : C) * (1 - 0.09 * gather * Math.max(0, Math.sin(roundArm(t) * 9))), t, 6, 0.18);
            }
            return null;
        }, (t) => {
            const y = t.p[1], ax = Math.abs(t.p[0]);
            if (t.tag !== 'torso' || !front(t) || y < 18.4 || y > 20.5) return null;
            const cross = Math.abs(ax - 0.28 * Math.abs(fract((y - 18.4) / 0.5) * 2 - 1)) < 0.05;
            return cross && ax < 0.3 ? finish(mul(SHIRT, 0.92), t, 0.02) : null;
        }, BODY],
        // 7 — a polo: short sleeves, a collar, a short placket with two buttons.
        [(t) => {
            const c = tee(t, 7, 18.6, true);
            if (t.part === 'shirtCollar') return cloth(C * 0.97, t, 7, 0.04);
            if (c && t.tag === 'torso' && front(t) && Math.abs(t.p[0]) < 0.2 && t.p[1] > 19.6) return cloth(C * 0.9 * (1 - 0.12 * line(Math.abs(t.p[0]) - 0.19, 0.02)), t, 7);
            return c;
        }, (t) => buttonsDown(t, 19.8, 21.0, 0.55, 0, 0.08) ? finish(BUTTON, t, 0.02) : null, either(BODY, parts('shirtCollar'))],
        // 8 — a tank top: no sleeves, a scoop neck, wide straps.
        [(t) => {
            if (t.tag !== 'torso') return null;
            const y = t.p[1], ax = Math.abs(t.p[0]);
            if (y < 15.45 || neckOpen(t, 19.6, 1.35)) return null;
            if (y > 19.4 && (ax > 2.0 || (!front(t) && ax < 0.9 && y > 19.9))) return null;   // the armholes, the back cut low
            return cloth(seamed(C, t) * (1 - 0.1 * stitches(y - 15.72, t.p[0] + t.p[2])), t, 8);
        }, null, tags('torso')],
        // 9 — a long-sleeved tee.
        [(t) => tee(t, 9, 0), null, BODY],
        // 10 — a striped tee (the stripes white, undyed).
        [(t) => tee(t, 10, 18.6), (t) => tee(t, 10, 18.6) && fract(t.p[1] * 1.25) < 0.45 && !(t.tag === 'torso' && front(t) ? neckOpen(t, 20.84, 1.12) : t.p[1] > 21.55) ? finish(WHITE, t, 0.03) : null, BODY],
        // 11 — a hoodie: loose, a pouch pocket in front, ribbed cuffs and hem, its hood down behind; white drawstrings.
        [(t) => {
            const y = t.p[1], ax = Math.abs(t.p[0]);
            if (t.part === 'hood' || t.part === 'hem' || t.part.startsWith('cuff')) return t.part === 'hood' ? cloth(C * (t.n[2] > 0.3 ? 0.78 : 0.95), t, 11, 0.06) : ribbed(C * 0.95, t, t.part === 'hem' ? 7 : 2.2);
            if (t.tag === 'torso') {
                if (y < 15.1 || neckOpen(t, 21.15, 0.75)) return null;
                let k = seamed(C, t);
                if (front(t) && y > 15.4 && y < 17.6 && ax < 1.6 - (y - 15.4) * 0.15) k *= y > 17.45 || ax > 1.48 - (y - 15.4) * 0.15 ? 0.82 : 0.97;   // the pouch
                return cloth(k, t, 11);
            }
            if (t.tag === 'arm') return y < 13.4 ? null : cloth(sideSeams(C, t), t, 11);
            return null;
        }, (t) => {
            if (t.tag !== 'torso' || !front(t)) return null;
            const y = t.p[1], ax = Math.abs(t.p[0]);
            return y > 18.6 && y < 21.25 && Math.abs(ax - 0.4) < 0.045 ? finish(WHITE, t, 0.02) : null;
        }, either(BODY, parts('hood', 'hem', 'cuffL', 'cuffR'))],
        // 12 — a turtleneck: close, ribbed, its collar rolled.
        [(t) => {
            if (t.part === 'rollCollar') return ribbed(C * 0.95, t, 9);
            if (t.tag === 'torso') return t.p[1] < 15.3 ? null : finish(grey(C * (fract(t.p[0] * 3.2) < 0.3 ? 0.92 : 1)), t, 0.03);
            if (t.tag === 'arm') return t.p[1] < 13.1 ? null : finish(grey(C * (fract(roundArm(t) * 2.5) < 0.3 ? 0.92 : 1)), t, 0.03);
            return null;
        }, null, either(BODY, parts('rollCollar'))],
        // 13 — a plaid shirt.
        [(t) => { const c = shirt(t, 13); return c && t.part !== 'shirtCollar' ? finish(grey(plaid(t, c[0] / 255)), t, 0.02) : c; }, (t) => shirtButtons(t), either(BODY, parts('shirtCollar'))],
        // 14 — a sweater vest over a shirt: knitted, a V neck, ribbed edges (the shirt undyed).
        [(t) => vest(t), (t) => overShirt(t, vest), either(BODY, parts('shirtCollar'))],
        // 15 — a sports jersey: a number on the back, stripes on the sleeves (undyed).
        [(t) => tee(t, 15, 18.3), (t) => {
            const y = t.p[1], x = t.p[0];
            if (t.tag === 'arm' && y > 18.3 && Math.abs(y - 18.75) < 0.12) return finish(WHITE, t, 0.02);
            if (t.tag !== 'torso' || front(t) || y < 16.5 || y > 19.8) return null;
            // A 7, drawn in strokes.
            const d = Math.min(seg(x, y, -0.75, 19.4, 0.75, 19.4, 0.22), seg(x, y, 0.7, 19.35, -0.25, 16.8, 0.22));
            return d < 0 ? finish(WHITE, t, 0.02) : null;
        }, BODY],
        // 16 — a wrap top: crossed over in front, three-quarter sleeves, tied with a sash (undyed).
        [(t) => {
            const y = t.p[1], x = t.p[0];
            if (t.part === 'wrapSash') return null;
            if (t.tag === 'torso') {
                if (y < 15.85) return null;
                if (front(t) && y > 18.4 && Math.abs(x) < (y - 18.4) * 0.5) return null;
                let k = C * (1 - 0.14 * line(x - (y - 18.4) * 0.5 * Math.sign(x) * 0.98, 0.03) * (front(t) && y > 17 ? 1 : 0));
                return cloth(k, t, 16, 0.16);
            }
            if (t.tag === 'arm') return y < 15.4 ? null : cloth(C * (y < 15.7 ? 0.88 : 1), t, 16, 0.16);
            return null;
        }, (t) => t.part === 'wrapSash' ? finish(mul(SHIRT, 0.94 - 0.08 * under(t)), t, 0.03) : null, either(BODY, parts('wrapSash'))],
    ];
    function tee(t, seed, sleeveTo, collar = false) {
        const y = t.p[1];
        if (t.tag === 'torso') {
            if (y < 15.45 || (!collar && neckOpen(t, 21.05, 0.9))) return null;
            let k = seamed(C, t);
            if (!collar && (front(t) ? neckOpen(t, 20.84, 1.12) : y > 21.55)) k = C * (0.86 + 0.04 * (fract(t.p[0] * 5) < 0.5 ? 1 : 0));
            k *= 1 - 0.1 * stitches(y - 15.72, t.p[0] + t.p[2]);
            if (y < 15.62) k *= 0.92;
            return cloth(k, t, seed);
        }
        if (t.tag === 'arm') {
            if (y < Math.max(12.95, sleeveTo)) return null;
            let k = sleeveTo ? (y < sleeveTo + 0.25 ? C * 0.9 : C) : (y < 13.5 ? C * 0.9 : C);
            k *= 1 - 0.1 * stitches(y - (sleeveTo ? sleeveTo + 0.33 : 13.55), roundArm(t) * 0.8);
            if (y > 20.25) k *= 1 - 0.1 * line(y - 20.45 - 0.25 * (t.n[1] > 0.5 ? 1 : 0), 0.03);
            return cloth(k, t, seed);
        }
        return null;
    }
    function shirt(t, seed) {
        const y = t.p[1], x = t.p[0], ax = Math.abs(x);
        if (t.tag === 'torso') {
            if (y < 15.85 || neckOpen(t, 21.2, 0.42, true)) return null;
            let k = seamed(front(t) && ax < 0.16 && y < 21.3 ? C * 0.88 : C, t);
            if (front(t)) {
                k *= 1 - 0.12 * line(ax - 0.17, 0.025);
                if (x > 0.7 && x < 1.75 && y > 18.4 && y < 19.75) {
                    const edge = Math.min(x - 0.7, 1.75 - x, y - 18.4 - 0.12 * (1 - Math.abs(x - 1.22) / 0.53));
                    k *= 1 - 0.14 * line(edge, 0.03) - 0.1 * line(y - 19.4, 0.03);
                    if (y > 19.4) k *= 1.03;
                }
            } else k *= 1 - 0.12 * line(y - 20.45, 0.03);
            return cloth(k, t, seed);
        }
        if (t.tag === 'arm') {
            if (y < 12.95) return null;
            let k = sideSeams(y < 13.6 ? C * 0.9 : C, t);
            k *= 1 - 0.12 * line(y - 13.62, 0.03);
            if (y > 13.6 && y < 15.0) k *= 1 - 0.06 * Math.max(0, Math.sin(roundArm(t) * 3 + y * 4)) * step(15.0, 13.8, y);
            return cloth(k, t, seed);
        }
        if (t.part === 'shirtCollar') return cloth(C * 0.97, t, seed, 0.04);
        return null;
    }
    function shirtButtons(t) {
        const y = t.p[1], x = t.p[0], ax = Math.abs(x);
        if (t.tag === 'torso' && front(t) && y > 16.1 && y < 21.0 && ax < 0.13 && fract((y - 16.2) / 1.0) < 0.12) return finish(BUTTON, t, 0.02);
        if (t.tag === 'torso' && front(t) && Math.hypot(x - 1.22, y - 19.55) < 0.09) return finish(BUTTON, t, 0.02);
        return null;
    }
    function waistcoat(t) {
        const y = t.p[1], x = t.p[0], ax = Math.abs(x);
        if (t.tag !== 'torso' || y > 21.25) return null;
        const low = 15.7 - (front(t) ? 0.5 * clamp01(1 - ax / 1.4) : 0);
        if (y < low) return null;
        if (front(t) && y > 18.0 && ax < (y - 18.0) * 0.42) return null;
        if (Math.abs(t.n[0]) > 0.55 && y > 19.6) return null;
        if (!front(t)) return finish(grey(C * 1.04 * (1 + 0.06 * step(0.3, 0.9, t.n[1] + 0.5) - 0.12 * line(ax - 0.02, 0.025))), t, 0.02);
        let k = C * (ax < 0.12 && y < 18.2 ? 0.8 : 1);
        k *= 1 - 0.18 * line(Math.max(Math.abs(y - 16.7) - 0.05, Math.abs(ax - 0.95) - 0.38), 0.025);
        if (x < 0) k *= 1 - 0.18 * line(Math.max(Math.abs(y - 19.1) - 0.04, Math.abs(ax - 1.45) - 0.3), 0.025);
        k *= 1 - 0.1 * stitches(y - low - 0.12, x);
        return cloth(k, t, 5, 0.06);
    }
    function vest(t) {
        const y = t.p[1], ax = Math.abs(t.p[0]);
        if (t.tag !== 'torso' || y > 21.3 || y < 15.4) return null;
        if (front(t) && y > 17.6 && ax < (y - 17.6) * 0.5) return null;
        if (Math.abs(t.n[0]) > 0.6 && y > 19.2) return null;
        const knit = 1 - 0.06 * clamp01(1 - Math.abs(Math.abs(fract(t.p[0] * 2.6) - 0.5) * 2 - fract(y * 3.2)) / 0.3);
        const edge = y < 15.9 || (front(t) && ax < (y - 17.6) * 0.5 + 0.25 && y > 17.6);
        return finish(grey(C * (edge ? 0.84 * (fract(Math.atan2(t.p[0], t.p[2]) * 9) < 0.4 ? 0.9 : 1) : knit)), t, 0.03);
    }
    function overShirt(t, over) {
        // Over the garment only its buttons; everywhere else it leaves, the shirt.
        const y = t.p[1], ax = Math.abs(t.p[0]);
        if (over(t)) {
            if (over === waistcoat && front(t) && y > 15.5 && y < 18.0 && ax < 0.13 && fract((y - 15.6) / 0.75) < 0.16) return finish(BRASS, t, 0.02);
            if (over === waistcoat && !front(t) && Math.abs(y - 16.75) < 0.12 && ax < 0.6) return finish(ax < 0.13 ? BRASS : mul(SHIRT, 0.86), t, 0.02);
            return null;
        }
        if (t.tag === 'arm') return y < 12.95 ? null : finish(mul(SHIRT, (y < 13.6 ? 0.92 : 1) * (1 - 0.1 * line(y - 13.62, 0.03))), t, 0.03);
        if (t.part === 'shirtCollar') return finish(mul(SHIRT, 0.98), t, 0.03);
        if (t.tag === 'torso' && y > 15.85) return finish(SHIRT, t, 0.03);
        return null;
    }
    TOPS.forEach(([fn, detail, only], n) => {
        out(`quiddle_top_${n + 1}`, fn, only);
        if (QUIDDLE_DETAIL.top[n]) out(`quiddle_top_${n + 1}_d`, detail ?? (() => null), only);
    });

    /**
     * Trousers and shorts above the legs: a waistband with belt loops, a fly stitched in a curve
     * at its foot, front pockets slanting to the side seams, two pockets on the seat with a
     * seam between, and the seams down the legs. `short` is where the legs end (shorts).
     */
    const trousers = (t, seed, short = 0, o = {}) => {
        const y = t.p[1], x = t.p[0], ax = Math.abs(x);
        if (t.tag === 'torso') {
            if (y > 15.95) return null;
            let k = y > 15.6 ? C * 0.86 : C;
            const round = Math.atan2(x, t.p[2]);
            if (y > 15.55 && Math.abs(fract(round / (Math.PI / 3.5)) - 0.5) > 0.44) k *= 0.88;
            k *= 1 - 0.12 * line(y - 15.58, 0.025);
            if (front(t)) {
                const fly = y > 14.35 ? ax - 0.3 : Math.hypot(ax, y - 14.35) - 0.3;
                if (y > 13.9) k *= 1 - 0.14 * line(fly, 0.025) * (x > -0.05 || y < 14.4 ? 1 : 0) - 0.1 * line(x, 0.02) * step(14.6, 14.1, y);
                const pocket = (y - 15.58) + (ax - 1.35) * 1.15;
                if (ax > 1.35 && y > 14.3) k *= 1 - 0.16 * line(pocket, 0.03);
            } else {
                k *= 1 - 0.12 * line(x, 0.025) * (y < 15.55 ? 1 : 0);
                const px = ax - 1.1, py = y - 14.55;
                const edge = Math.max(Math.abs(px) - 0.5, Math.abs(py) - 0.62 + 0.3 * Math.max(0, -py / 0.62) * Math.abs(px));
                if (edge < 0.08) k *= 1 - 0.15 * line(edge, 0.025) - 0.1 * line(py - 0.55, 0.025) * (Math.abs(px) < 0.5 ? 1 : 0);
            }
            return o.tone ? o.tone(cloth(seamed(k, t), t, seed), t) : cloth(seamed(k, t), t, seed);
        }
        if (t.tag === 'leg') {
            if (y < (short || 1.5)) return null;
            let k = sideSeams(C, t);
            if (t.n[2] < -0.3) k *= 1 - 0.07 * Math.max(0, Math.sin((y - 6.4) * 9)) * step(5.8, 6.6, y) * step(8.0, 7.2, y);
            k *= 1 - 0.06 * Math.max(0, Math.sin((y - 13.0) * 7 + x * 2)) * step(12.0, 13.2, y) * (front(t) ? 1 : 0);
            if (o.cargo && Math.abs(t.n[0]) > 0.7 && Math.sign(t.n[0]) === Math.sign(x) && y > 8.6 && y < 11.4 && Math.abs(t.p[2] - 0.1) < 0.6) {
                const edge = Math.min(y - 8.6, 11.4 - y, 0.6 - Math.abs(t.p[2] - 0.1));
                k *= edge < 0.08 ? 0.82 : y > 10.9 ? 0.9 : 1.02;   // a pocket on the thigh, its flap
            }
            if (short) { if (y < short + 0.4) k *= 0.86; k *= 1 - 0.1 * stitches(y - short - 0.45, Math.atan2(Math.abs(x) - 1.45, t.p[2]) * 1.4); }
            else { if (y < 1.95) k *= 0.93; k *= 1 - 0.1 * stitches(y - 1.92, Math.atan2(Math.abs(x) - 1.45, t.p[2]) * 1.2); }
            return o.tone ? o.tone(cloth(k, t, seed), t) : cloth(k, t, seed);
        }
        return null;
    };
    /** Their undyed part: a leather belt when one is worn (a tucked-in top), a button, rivets. */
    const trouserMetal = (t, thread = null) => {
        const y = t.p[1], x = t.p[0], ax = Math.abs(x);
        if (t.part === 'trouserBelt') {
            if (front(t) && ax < 0.36) return finish(ax > 0.25 || Math.abs(y - 15.72) > 0.12 ? BUCKLE : mul(BELT, 0.8), t, 0.02);
            return finish(mul(BELT, (0.95 + noise(t.p, 1.8, 6) * 0.1) * (1 - 0.15 * stitches(Math.abs(y - 15.72) - 0.15, x + t.p[2], 0.022))), t, 0.03);
        }
        if (thread && t.tag === 'leg' && y > 2.0 && y < 13.5 && Math.abs(t.n[0]) > 0.9 && Math.abs(Math.abs(t.n[2]) - 0.11) < 0.03 && fract(y / 0.26) < 0.62) return finish(thread, t, 0.02);
        if (t.tag !== 'torso' || !front(t)) return null;
        if (Math.hypot(x, y - 15.78) < 0.11) return finish(mul(BRASS, 0.9), t, 0.02);
        if (ax > 1.3 && ax < 1.6 && Math.hypot(ax - 1.4, y - 15.45) < 0.06) return finish(BRASS, t, 0.02);
        if (thread && y > 13.9 && y < 15.5 && Math.abs((y > 14.35 ? ax - 0.3 : Math.hypot(ax, y - 14.35) - 0.3)) < 0.03 && fract((y + ax) / 0.22) < 0.6) return finish(thread, t, 0.02);
        return null;
    };
    const skirtCloth = (t, seed, hem, pleats, depth) => {
        const y = t.p[1], a = Math.atan2(t.p[0], t.p[2]), fold = Math.abs(fract(a * pleats / (2 * Math.PI)) * 2 - 1);
        let k = (y < hem ? C * 0.86 : C) * (1 - depth * (1 - fold) ** 2 * step(16.5, 14.8, y));
        k *= 1 - 0.1 * stitches(y - hem - 0.08, a * 2.5);
        return cloth(k, t, seed, 0.22);
    };
    const skirtOf = (part, hem, pleats, depth, seed, tone = null) => (t) => {
        if (t.tag === 'torso') return t.p[1] > 16.85 ? null : cloth(C, t, seed);
        if (t.part === part) { const c = skirtCloth(t, seed, hem, pleats, depth); return tone ? tone(c, t) : c; }
        if (t.part === 'waistband') return cloth(C * 0.85, t, seed, 0.04);
        return null;
    };
    const denim = (c, t) => finish(grey((c[0] / 255) * (0.92 + 0.12 * Math.abs(Math.sin((t.p[0] + t.p[1] * 1.4) * 22)))), t, 0.02);
    const LEGS = tags('torso', 'leg');
    const kiltCheck = (c, t) => finish(grey(plaid({ ...t, tag: 'leg', p: [Math.atan2(t.p[0], t.p[2]) * 2.2, t.p[1], 0] }, c[0] / 255)), t, 0.02);
    const BOTTOMS = [
        [(t) => trousers(t, 3), (t) => trouserMetal(t), either(LEGS, parts('trouserBelt'))],
        [(t) => trousers(t, 3, 9.2), (t) => trouserMetal(t), either(LEGS, parts('trouserBelt'))],
        [skirtOf('skirt', 6.45, 18, 0.12, 7), null, either(tags('torso'), parts('skirt', 'waistband'))],
        [skirtOf('longSkirt', 4.0, 11, 0.07, 8), null, either(tags('torso'), parts('longSkirt', 'waistband'))],
        // 5 — overalls over whatever is worn: a bib with a pocket in front, straps crossing behind, the legs turned up.
        [(t) => {
            const y = t.p[1], ax = Math.abs(t.p[0]);
            if (t.tag === 'torso') {
                if (y < 16.7) {
                    let k = y > 16.4 ? C * 0.86 : C;
                    if (!front(t)) {
                        const px = ax - 1.1, py = y - 14.6, edge = Math.max(Math.abs(px) - 0.5, Math.abs(py) - 0.6);
                        if (edge < 0.08) k *= 1 - 0.15 * line(edge, 0.025);
                        k *= 1 - 0.12 * line(t.p[0], 0.025);
                    }
                    return cloth(seamed(k, t), t, 9);
                }
                if (front(t) && ax < 1.5 && y < 19.6) {
                    if (y > 19.35 || ax > 1.3) return cloth(C * 0.82, t, 9, 0.04);
                    if (ax < 0.8 && y > 17.6 && y < 18.8) return cloth(ax > 0.68 || y < 17.75 || (y > 18.45 && y < 18.58) ? C * 0.82 : C * 1.03, t, 9, 0.04);
                    return cloth(C, t, 9);
                }
                if (front(t) && y >= 19.3 && Math.abs(ax - 1.3 - (y - 19.6) * 0.3) < 0.32) return cloth(C, t, 9);
                if (!front(t) && t.n[2] < -0.25 && y > 16.6 && Math.abs(ax - (y - 16.6) * 0.42) < 0.32) return cloth(C, t, 9);
                if (Math.abs(t.n[2]) <= 0.25 && y > 20.4 && Math.abs(ax - 1.62) < 0.32) return cloth(C, t, 9);
                if (!front(t) && y < 17.4 && ax < 1.4) return cloth(C, t, 9);
                return null;
            }
            if (t.tag === 'leg') return y < 1.5 ? null : cloth(seamed(C, t) * (1 - 0.06 * Math.max(0, Math.sin((y - 6.4) * 9)) * step(5.8, 6.6, y) * step(8.0, 7.2, y) * (t.n[2] < -0.3 ? 1 : 0)), t, 9);
            if (t.tag === 'turnup') return cloth(C * 0.9, t, 9, 0.04);
            return null;
        }, (t) => {
            const y = t.p[1], x = t.p[0], ax = Math.abs(x);
            if (t.tag === 'leg' && y > 2.9 && y < 15.0 && Math.abs(t.n[0]) > 0.9 && Math.sign(t.n[0]) === Math.sign(x) && Math.abs(Math.abs(t.n[2]) - 0.11) < 0.03 && fract(y / 0.26) < 0.62) return finish(THREAD, t, 0.02);
            if (t.tag !== 'torso') return null;
            if (front(t) && y > 19.05 && y < 19.5 && Math.abs(ax - 1.35) < 0.17) return finish(BRASS, t, 0.02);
            if (front(t) && y < 19.25 && y > 16.8 && Math.abs(ax - 1.18) < 0.035 && fract(y * 3.2) < 0.6) return finish(THREAD, t, 0.02);
            if (front(t) && (Math.hypot(ax - 0.74, y - 18.72) < 0.06 || Math.hypot(ax - 0.74, y - 17.7) < 0.06)) return finish(BRASS, t, 0.02);
            if (Math.abs(t.n[0]) > 0.8 && Math.hypot(t.p[2], y - 16.25) < 0.14) return finish(BRASS, t, 0.02);
            return null;
        }, either(LEGS, parts('turnupL', 'turnupR'))],
        // 6 — jeans: denim's diagonal twill, orange stitching, rivets.
        [(t) => trousers(t, 12, 0, { tone: denim }), (t) => trouserMetal(t, hex(0xd9893a)), either(LEGS, parts('trouserBelt'))],
        // 7 — joggers: soft, gathered at the ankle; a drawstring (undyed).
        [(t) => {
            if (t.part?.startsWith('ankleCuff')) return ribbed(C * 0.9, { ...t, p: [t.p[0] - Math.sign(t.p[0]) * 1.46, t.p[1], t.p[2]] }, 6);
            const y = t.p[1];
            if (t.tag === 'torso') return y > 15.95 ? null : cloth(y > 15.45 ? C * 0.88 : C, t, 13, 0.16);
            if (t.tag === 'leg') return y < 1.6 ? null : cloth(sideSeams(C, t) * (1 - 0.08 * Math.max(0, Math.sin(y * 5 + t.p[2] * 3)) * step(3.5, 2.2, y)), t, 13, 0.18);
            return null;
        }, (t) => t.tag === 'torso' && front(t) && t.p[1] < 15.7 && t.p[1] > 14.6 && Math.abs(Math.abs(t.p[0]) - 0.22 - (15.7 - t.p[1]) * 0.08) < 0.04 ? finish(WHITE, t, 0.02) : null,
            either(LEGS, parts('ankleCuffL', 'ankleCuffR'))],
        // 8 — cargo trousers, pockets on the thighs; 9 — cargo shorts.
        [(t) => trousers(t, 14, 0, { cargo: true }), (t) => trouserMetal(t), either(LEGS, parts('trouserBelt'))],
        [(t) => trousers(t, 14, 8.6, { cargo: true }), (t) => trouserMetal(t), either(LEGS, parts('trouserBelt'))],
        // 10 — leggings: plain and close.
        [(t) => {
            const y = t.p[1];
            if (t.tag === 'torso') return y > 15.95 ? null : finish(grey(C * (y > 15.55 ? 0.9 : 1)), t, 0.025);
            if (t.tag === 'leg') return y < 1.5 ? null : finish(grey(C * (y < 1.75 ? 0.9 : 1) * (0.97 + 0.04 * Math.max(0, t.n[2]))), t, 0.025);
            return null;
        }, null, LEGS],
        // 11 — a kilt in a check, pleated behind, a pin (undyed).
        [skirtOf('kilt', 8.15, 22, 0.14, 15, kiltCheck), (t) => t.part === 'kilt' && front(t) && Math.abs(t.p[0] + 1.1) < 0.08 && t.p[1] > 8.6 && t.p[1] < 10.2 ? finish(hex(0xc0c4c8), t, 0.02) : null,
            either(tags('torso'), parts('kilt', 'waistband'))],
        // 12 — a mini skirt.
        [skirtOf('miniSkirt', 11.7, 14, 0.08, 16), null, either(tags('torso'), parts('miniSkirt', 'waistband'))],
    ];
    BOTTOMS.forEach(([fn, detail, only], n) => {
        out(`quiddle_bottom_${n + 1}`, fn, only);
        if (QUIDDLE_DETAIL.bottom[n]) out(`quiddle_bottom_${n + 1}_d`, detail ?? (() => null), only);
    });

    // Shoes: the upper dyed, the sole and heel (and laces) not.
    const SOLE = hex(0x2f2621), LACE = hex(0xe2d8c4);
    const isSole = (t, h = 0.28) => t.tag === 'shoe' && (t.p[1] < h || (t.p[2] < -0.6 && t.p[1] < h + 0.22));
    const toeCap = (t) => t.tag === 'shoe' && t.n[1] > -0.3 ? line(t.p[2] - 1.55 - 0.45 * ((Math.abs(t.p[0]) - 1.48) / 0.8) ** 2, 0.03) : 0;
    const heelSeam = (t) => t.p[2] < -0.5 && t.n[2] < -0.85 ? line(t.p[0] - Math.sign(t.p[0]) * 1.46, 0.03) : 0;
    const welt = (t) => t.tag === 'shoe' && !isSole(t) ? stitches(t.p[1] - 0.36 - (t.p[2] < -0.6 ? 0.22 : 0), t.p[2] + t.p[0], 0.03) : 0;
    const shaft = (t, top) => t.tag === 'leg' && t.p[1] < top;
    const laces = (t, y0, y1) => t.tag === 'leg' && t.p[1] < y1 && t.p[1] > y0 && t.n[2] > 0.6 && Math.abs(Math.abs(Math.abs(t.p[0]) - 1.46) - 0.3 * Math.abs(fract(t.p[1] / 0.55) * 2 - 1)) < 0.05;
    const instepLaces = (t) => { const z = t.p[2], x = Math.abs(t.p[0]) - 1.47; return t.tag === 'shoe' && t.n[1] > 0.55 && z > -0.2 && z < 1.0 && Math.abs(Math.abs(x) - 0.25 * Math.abs(fract(z / 0.4) * 2 - 1)) < 0.05; };
    const FEET = either(tags('shoe'), tags('leg'));
    const SHOES = [
        // 1 — boots to the calf, laced, the top turned over, a tab at the back.
        [(t) => {
            const y = t.p[1];
            if (t.tag === 'shoe') return isSole(t) ? null : leather(0.92 * (1 + 0.06 * step(1.4, 2.6, t.p[2]) * Math.max(0, t.n[1])) * (1 - 0.15 * toeCap(t) - 0.12 * heelSeam(t)), t);
            if (shaft(t, 5.0)) {
                if (y > 4.3 && t.n[2] < -0.8 && Math.abs(Math.abs(t.p[0]) - 1.46) < 0.18) return leather(0.78, t);
                return leather((y > 4.6 ? 1.0 : 0.9) * (1 - 0.12 * line(y - 4.6, 0.025)), t);
            }
            return null;
        }, (t) => {
            if (isSole(t)) return finish(mul(SOLE, t.p[1] >= 0.28 ? 1.3 : 1), t, 0.03);
            if (welt(t) > 0.5) return finish(THREAD, t, 0.02);
            if (laces(t, 1.6, 4.4)) return finish(LACE, t, 0.02);
            const y = t.p[1], x = Math.abs(t.p[0]) - 1.46;
            if (t.tag === 'leg' && y < 4.4 && y > 1.6 && t.n[2] > 0.5 && Math.abs(Math.abs(x) - 0.31) < 0.05 && fract(y / 0.55) < 0.22) return finish(mul(BRASS, 0.8), t, 0.02);
            return null;
        }],
        // 2 — shoes: a low upper, laced over the instep through a facing sewn round.
        [(t) => {
            if (t.tag !== 'shoe' || isSole(t)) return null;
            const z = t.p[2], x = Math.abs(t.p[0]) - 1.47;
            const facing = t.n[1] > 0.4 && z > -0.35 && z < 1.15 ? line(Math.abs(x) - 0.38, 0.03) : 0;
            return leather(0.92 * (1 + 0.08 * step(1.4, 2.6, z) * Math.max(0, t.n[1])) * (1 - 0.15 * toeCap(t) - 0.12 * heelSeam(t) - 0.12 * facing), t);
        }, (t) => {
            if (isSole(t)) return finish(mul(SOLE, t.p[1] >= 0.28 ? 1.3 : 1), t, 0.03);
            if (welt(t) > 0.5) return finish(mul(SOLE, 1.6), t, 0.02);
            return instepLaces(t) ? finish(LACE, t, 0.02) : null;
        }],
        // 3 — sandals: straps over a bare foot, a buckle at the ankle, a thick sole.
        [(t) => {
            if (t.tag === 'leg' && t.p[1] < 1.55 && t.p[1] > 1.15) return leather(0.9, t);
            if (t.tag !== 'shoe' || isSole(t)) return null;
            const z = t.p[2];
            return Math.abs(z - 0.4) < 0.28 || Math.abs(z - 1.55) < 0.22 || (z < -0.4 && t.p[1] > 0.7) ? leather(0.9 * (1 - 0.12 * line(Math.abs(z - 0.4) - 0.2, 0.02)), t) : null;
        }, (t) => {
            if (isSole(t)) return finish(mul(hex(0x8a6a48), t.p[1] >= 0.28 ? 1.15 : 1), t, 0.03);
            if (t.tag === 'leg' && t.p[1] < 1.5 && t.p[1] > 1.2 && Math.abs(t.n[0]) > 0.7 && Math.sign(t.n[0]) === Math.sign(t.p[0]) && Math.abs(t.p[2] + 0.1) < 0.2) {
                return finish(Math.abs(t.p[2] + 0.1) > 0.12 || Math.abs(t.p[1] - 1.35) > 0.09 ? BRASS : mul(BELT, 0.8), t, 0.02);
            }
            return null;
        }],
        // 4 — sneakers: a canvas upper, a thick white sole and toe, white laces and a stripe.
        [(t) => t.tag === 'shoe' && !isSole(t, 0.42) ? finish(grey(0.92 * (1 - 0.12 * heelSeam(t))), t, 0.03) : null, (t) => {
            if (isSole(t, 0.42)) return finish(mul(WHITE, t.p[1] < 0.12 ? 0.75 : 0.97), t, 0.02);
            if (t.tag !== 'shoe') return null;
            if (t.p[2] > 2.0 && t.p[1] < 0.7) return finish(WHITE, t, 0.02);
            if (instepLaces(t)) return finish(WHITE, t, 0.02);
            const s = Math.abs(t.p[1] - 0.55 - (t.p[2] - 0.2) * 0.22);
            return Math.abs(t.n[0]) > 0.6 && t.p[2] > -0.6 && t.p[2] < 1.4 && s < 0.08 ? finish(WHITE, t, 0.02) : null;
        }],
        // 5 — high-tops: a canvas boot to over the ankle, a white sole, a round patch at the ankle.
        [(t) => (t.tag === 'shoe' && !isSole(t, 0.42)) || shaft(t, 2.9) ? finish(grey(0.92 * (t.tag === 'leg' && t.p[1] > 2.65 ? 0.85 : 1)), t, 0.03) : null, (t) => {
            if (isSole(t, 0.42)) return finish(mul(WHITE, t.p[1] < 0.12 ? 0.75 : 0.97), t, 0.02);
            if (laces(t, 1.0, 2.7) || instepLaces(t)) return finish(WHITE, t, 0.02);
            if (t.tag === 'shoe' && t.p[2] > 2.0 && t.p[1] < 0.7) return finish(WHITE, t, 0.02);
            return t.tag === 'leg' && Math.abs(t.n[0]) > 0.8 && Math.sign(t.n[0]) === -Math.sign(t.p[0]) && Math.hypot(t.p[2] + 0.1, t.p[1] - 1.9) < 0.3 ? finish(WHITE, t, 0.02) : null;
        }],
        // 6 — tall boots, to below the knee, smooth.
        [(t) => {
            if (t.tag === 'shoe') return isSole(t) ? null : leather(0.9 * (1 - 0.12 * heelSeam(t)), t);
            return shaft(t, 6.5) ? leather((t.p[1] > 6.2 ? 0.8 : 0.92) * (1 - 0.1 * (t.n[2] < -0.85 ? line(t.p[0] - Math.sign(t.p[0]) * 1.46, 0.03) : 0)), t) : null;
        }, (t) => isSole(t) ? finish(mul(SOLE, t.p[1] >= 0.28 ? 1.3 : 1), t, 0.03) : null],
        // 7 — rain boots: rubber, glossy, wide in the leg.
        [(t) => (t.tag === 'shoe' && !isSole(t, 0.36)) || shaft(t, 5.6) ? finish(grey(0.9 * (0.9 + 0.2 * Math.pow(Math.max(0, dot(t.n, [0.4, 0.6, 0.7])), 6)) * (t.tag === 'leg' && t.p[1] > 5.35 ? 0.85 : 1)), t, 0.01) : null,
            (t) => isSole(t, 0.36) ? finish(mul(SOLE, 1.1), t, 0.02) : null],
        // 8 — loafers: a low slip-on, a strap across the instep.
        [(t) => {
            if (t.tag !== 'shoe' || isSole(t)) return null;
            const strap = t.n[1] > 0.3 && Math.abs(t.p[2] - 0.55) < 0.22;
            return leather(0.92 * (strap ? 0.85 : 1) * (1 - 0.12 * heelSeam(t)), t);
        }, (t) => {
            if (isSole(t)) return finish(mul(SOLE, t.p[1] >= 0.28 ? 1.3 : 1), t, 0.03);
            return t.tag === 'shoe' && t.n[1] > 0.5 && Math.abs(t.p[2] - 0.55) < 0.1 && Math.abs(Math.abs(t.p[0]) - 1.47) < 0.16 ? finish(mul(SOLE, 2.2), t, 0.02) : null;
        }],
        // 9 — slippers: soft and fuzzy, a pale sole.
        [(t) => t.tag === 'shoe' && !isSole(t) ? finish(grey(0.93 * (0.88 + 0.16 * noise(t.p, 0.18, 9))), t, 0.05) : null, (t) => isSole(t) ? finish(mul(IVORY, 0.9), t, 0.02) : null],
    ];
    SHOES.forEach(([fn, detail], n) => {
        out(`quiddle_shoes_${n + 1}`, fn, FEET);
        if (QUIDDLE_DETAIL.shoes[n]) out(`quiddle_shoes_${n + 1}_d`, detail ?? (() => null), FEET);
    });

    // ── Outerwear (dyed; with an undyed layer) ───────────────────────────────
    // A coat over the top: its body to its hem (`low`), its sleeves to the wrist, open in front
    // where it is worn open (the top shows there), its collar, cuffs, hood and skirt shapes.
    const coatBody = (t, seed, o) => {
        const y = t.p[1], x = t.p[0], ax = Math.abs(x);
        if (t.tag === 'torso') {
            if (y < o.low) return null;
            if (o.open && front(t) && ax < o.open(y)) return null;
            if (o.noArms && Math.abs(t.n[0]) > 0.55 && y > 19.4) return null;
            let k = seamed(C, t);
            if (o.open && front(t)) k *= 1 - 0.12 * line(ax - o.open(y) - 0.12, 0.025);
            if (o.k) k = o.k(k, t);
            return cloth(k, t, seed, o.folds ?? 0.1);
        }
        if (t.tag === 'arm') {
            if (o.noArms || y < 12.95) return null;
            let k = sideSeams(y < 13.5 ? C * 0.9 : C, t);
            if (o.k) k = o.k(k, t);
            return cloth(k, t, seed, o.folds ?? 0.1);
        }
        return null;
    };
    const lapel = (y) => y > 17.6 ? 0.25 + (y - 17.6) * 0.32 : 0.2;
    const zipLine = (y) => 0.12;
    const quilt = (k, t) => k * (1 - 0.18 * (Math.abs(fract((t.p[1] - 15) / 1.15) - 0.5) > 0.44 ? 1 : 0));
    const OUTER = [
        null,
        // 1 — a bomber jacket: zipped, ribbed collar, cuffs and band; a pocket on the sleeve.
        [(t) => {
            if (t.part === 'bomberBand' || t.part.startsWith('coatCuff')) return ribbed(C * 0.85, t, t.part === 'bomberBand' ? 9 : 2.2);
            return coatBody(t, 21, { low: 14.9, open: zipLine, folds: 0.16, k: (k, u) => u.tag === 'arm' && u.p[0] > 0 && u.p[1] > 18.3 && u.p[1] < 19.6 && u.n[0] > 0.5 ? k * 0.9 : k });
        }, (t) => t.tag === 'torso' && front(t) && Math.abs(t.p[0]) < 0.12 && t.p[1] > 15.2 ? finish(t.p[1] > 20.7 ? BRASS : mul(hex(0x9a9ea6), fract(t.p[1] * 6) < 0.5 ? 0.8 : 1), t, 0.02) : null,
            either(BODY, parts('bomberBand', 'coatCuffL', 'coatCuffR'))],
        // 2 — a denim jacket: twill, buttoned, chest pockets with flaps, its collar; copper stitching.
        [(t) => {
            if (t.part === 'coatCollar') return denim(cloth(C * 0.95, t, 22, 0.04), t);
            const c = coatBody(t, 22, { low: 14.8, open: (y) => 0.16, k: (k, u) => {
                const ax = Math.abs(u.p[0]);
                if (u.tag === 'torso' && front(u) && ax > 0.6 && ax < 1.8 && u.p[1] > 18.2 && u.p[1] < 19.9) k *= Math.min(ax - 0.6, 1.8 - ax, u.p[1] - 18.2, 19.9 - u.p[1]) < 0.07 || Math.abs(u.p[1] - 19.4) < 0.05 ? 0.82 : 1;
                if (u.tag === 'torso' && u.p[1] < 15.3) k *= 0.88;
                return k;
            } });
            return c ? denim(c, t) : null;
        }, (t) => {
            if (t.part === 'coatCollar') return null;
            if (buttonsDown(t, 15.4, 20.5, 1.2, 0.3, 0.1)) return finish(hex(0xb8743a), t, 0.02);
            return t.tag === 'torso' && front(t) && Math.abs(Math.abs(t.p[0]) - 0.42) < 0.03 && t.p[1] > 15 && fract(t.p[1] / 0.26) < 0.6 ? finish(hex(0xd9893a), t, 0.02) : null;
        }, either(BODY, parts('coatCollar'))],
        // 3 — a leather jacket: zipped off-centre, its collar wide, a belt at the hem; a sheen.
        [(t) => {
            if (t.part === 'coatCollar') return leather(0.86, t);
            const c = coatBody(t, 23, { low: 14.8, open: (y) => y > 19.5 ? 0.3 + (y - 19.5) * 0.45 : 0.12, folds: 0.05 });
            return c ? leather(c[0] / 255 * (1 + 0.1 * Math.pow(Math.max(0, dot(t.n, [0.3, 0.6, 0.74])), 4)), t) : null;
        }, (t) => {
            if (t.tag !== 'torso' || !front(t)) return null;
            const x = t.p[0], y = t.p[1];
            if (Math.abs(x - 0.55 + (y - 15) * 0.06) < 0.05 && y > 15 && y < 20.3) return finish(mul(hex(0x9a9ea6), fract(y * 6) < 0.5 ? 0.8 : 1), t, 0.02);
            return Math.abs(y - 15.1) < 0.2 && Math.abs(Math.abs(x) - 1.6) < 0.2 ? finish(hex(0xb8bcc2), t, 0.02) : null;
        }, either(BODY, parts('coatCollar'))],
        // 4 — a trench coat: double-breasted, a belt, its skirt to the knee.
        [(t) => {
            if (t.part === 'coatCollar') return cloth(C * 0.94, t, 24, 0.04);
            if (t.part === 'trenchSkirt') return cloth(C * (Math.abs(t.p[1] - 7.75) < 0.08 ? 0.85 : 1) * (front(t) && Math.abs(t.p[0]) < 0.1 ? 0.85 : 1), t, 24, 0.2);
            return coatBody(t, 24, { low: 13.0, open: (y) => y > 18.6 ? 0.2 + (y - 18.6) * 0.3 : 0, k: (k, u) => Math.abs(u.p[1] - 16.7) < 0.22 ? k * 0.82 : k });
        }, (t) => {
            if (buttonsDown(t, 16.0, 18.6, 0.9, 0.85, 0.11) || buttonsDown(t, 16.0, 18.6, 0.9, -0.85, 0.11)) return finish(mul(BELT, 1.1), t, 0.02);
            return t.tag === 'torso' && front(t) && Math.abs(t.p[1] - 16.7) < 0.22 && Math.abs(t.p[0]) < 0.3 ? finish(BUCKLE, t, 0.02) : null;
        }, either(BODY, parts('coatCollar', 'trenchSkirt'))],
        // 5 — a zip hoodie: open a little at the throat, a pouch pocket either side of the zip, its hood down.
        [(t) => {
            if (t.part === 'coatHood') return cloth(C * (t.n[2] > 0.3 ? 0.78 : 0.95), t, 25, 0.06);
            return coatBody(t, 25, { low: 14.8, open: (y) => y > 20.6 ? 0.1 + (y - 20.6) * 0.5 : 0.08, k: (k, u) => {
                const ax = Math.abs(u.p[0]), y = u.p[1];
                return u.tag === 'torso' && front(u) && y > 15.0 && y < 17.2 && ax > 0.2 && ax < 1.5 ? k * (ax > 1.4 || y > 17.05 ? 0.84 : 0.98) : u.p[1] < 15.4 ? k * 0.88 : k;
            } });
        }, (t) => t.tag === 'torso' && front(t) && Math.abs(t.p[0]) < 0.08 && t.p[1] > 14.9 ? finish(mul(hex(0x9a9ea6), fract(t.p[1] * 6) < 0.5 ? 0.8 : 1), t, 0.02) : null,
            either(BODY, parts('coatHood'))],
        // 6 — a cardigan: knitted, open in a V, buttoned below it.
        [(t) => coatBody(t, 26, { low: 14.3, open: (y) => y > 17.8 ? (y - 17.8) * 0.42 : 0.04, folds: 0.06,
            k: (k, u) => k * (1 - 0.06 * clamp01(1 - Math.abs(Math.abs(fract(u.p[0] * 2.4) - 0.5) * 2 - fract(u.p[1] * 3)) / 0.3)) }),
        (t) => buttonsDown(t, 14.6, 17.8, 0.8, 0, 0.1) ? finish(BUTTON, t, 0.02) : null, BODY],
        // 7 — a blazer: lapels, a breast pocket, two buttons, tails behind.
        [(t) => {
            if (t.part === 'coatCollar') return cloth(C * 0.9, t, 27, 0.04);
            if (t.part === 'blazerTails') return cloth(C * (!front(t) && Math.abs(t.p[0]) < 0.06 ? 0.75 : 1), t, 27, 0.06);
            return coatBody(t, 27, { low: 14.0, open: (y) => y > 17.2 ? 0.1 + (y - 17.2) * 0.42 : 0.05, folds: 0.06, k: (k, u) => {
                const y = u.p[1], ax = Math.abs(u.p[0]);
                if (u.tag === 'torso' && front(u) && y > 17.2 && Math.abs(ax - (0.1 + (y - 17.2) * 0.42) - 0.32) < 0.32) k *= 0.88;   // the lapels
                if (u.tag === 'torso' && front(u) && u.p[0] > 0.9 && u.p[0] < 1.8 && Math.abs(y - 19.15) < 0.05) k *= 0.82;
                return k;
            } });
        }, (t) => buttonsDown(t, 15.0, 16.9, 0.85, 0, 0.11) ? finish(mul(SOLE, 1.6), t, 0.02) : null, either(BODY, parts('coatCollar', 'blazerTails'))],
        // 8 — a puffer vest: quilted, no sleeves, a high collar; 9 — a puffer jacket.
        [(t) => {
            if (t.part === 'pufferCollar') return cloth(quilt(C, { p: [0, 21.5 + (t.p[1] - 21.5) * 2] }), t, 28, 0.04);
            return coatBody(t, 28, { low: 14.8, open: zipLine, noArms: true, folds: 0.03, k: quilt });
        }, (t) => t.tag === 'torso' && front(t) && Math.abs(t.p[0]) < 0.08 ? finish(mul(hex(0x9a9ea6), fract(t.p[1] * 6) < 0.5 ? 0.8 : 1), t, 0.02) : null,
            either(tags('torso'), parts('pufferCollar'))],
        [(t) => {
            if (t.part === 'pufferCollar') return cloth(quilt(C, { p: [0, 21.5 + (t.p[1] - 21.5) * 2] }), t, 29, 0.04);
            if (t.part.startsWith('coatCuff')) return ribbed(C * 0.82, t, 2.2);
            return coatBody(t, 29, { low: 14.8, open: zipLine, folds: 0.03, k: (k, u) => u.tag === 'arm' ? k * (1 - 0.16 * (Math.abs(fract((u.p[1] - 13) / 1.1) - 0.5) > 0.44 ? 1 : 0)) : quilt(k, u) });
        }, (t) => t.tag === 'torso' && front(t) && Math.abs(t.p[0]) < 0.08 ? finish(mul(hex(0x9a9ea6), fract(t.p[1] * 6) < 0.5 ? 0.8 : 1), t, 0.02) : null,
            either(BODY, parts('pufferCollar', 'coatCuffL', 'coatCuffR'))],
        // 10 — a raincoat: glossy, snapped, its hood down, its skirt to the knee.
        [(t) => {
            const gloss = (c) => c ? finish(grey(c[0] / 255 * (1 + 0.14 * Math.pow(Math.max(0, dot(t.n, [0.3, 0.6, 0.74])), 5))), t, 0.01) : null;
            if (t.part === 'coatCollar' || t.part === 'coatHood') return gloss(cloth(C * 0.93, t, 30, 0.04));
            if (t.part === 'raincoatSkirt') return gloss(cloth(C, t, 30, 0.12));
            return gloss(coatBody(t, 30, { low: 13.0, open: (y) => 0.1, folds: 0.06 }));
        }, (t) => buttonsDown(t, 13.4, 20.6, 1.1, 0.25, 0.1) ? finish(mul(WHITE, 0.9), t, 0.02) : null, either(BODY, parts('coatCollar', 'coatHood', 'raincoatSkirt'))],
        // 11 — a lab coat: long, open at the top, pockets, a pen in one.
        [(t) => {
            if (t.part === 'coatCollar') return cloth(C * 0.96, t, 31, 0.04);
            if (t.part === 'labCoatSkirt') {
                const ax = Math.abs(t.p[0]), pocket = front(t) && ax > 0.9 && ax < 2.2 && t.p[1] > 12.0 && t.p[1] < 13.6;
                return cloth(C * (pocket && Math.min(ax - 0.9, 2.2 - ax, 13.6 - t.p[1], t.p[1] - 12.0) < 0.07 ? 0.85 : 1) * (front(t) && Math.abs(t.p[0]) < 0.08 ? 0.85 : 1), t, 31, 0.12);
            }
            return coatBody(t, 31, { low: 13.0, open: (y) => y > 17.4 ? 0.12 + (y - 17.4) * 0.38 : 0.06, folds: 0.08, k: (k, u) => u.tag === 'torso' && front(u) && u.p[0] > 0.9 && u.p[0] < 1.8 && Math.abs(u.p[1] - 19.1) < 0.05 ? k * 0.84 : k });
        }, (t) => {
            if (buttonsDown(t, 13.4, 17.2, 1.0, 0.14, 0.1)) return finish(BUTTON, t, 0.02);
            return t.tag === 'torso' && front(t) && t.p[1] > 18.9 && t.p[1] < 19.75 && Math.abs(t.p[0] - 1.15) < 0.07 ? finish(t.p[1] > 19.55 ? hex(0x2f5d9b) : hex(0xd8dcde), t, 0.02) : null;
        }, either(BODY, parts('coatCollar', 'labCoatSkirt'))],
        // 12 — a poncho: woven in bands, fringed at its hem.
        [(t) => {
            if (t.part !== 'poncho') return null;
            const y = t.p[1], band = Math.abs(fract(y * 0.9) - 0.5) < 0.12, zig = Math.abs(fract(y * 1.8 + Math.abs(fract(Math.atan2(t.p[0], t.p[2]) * 3) - 0.5)) - 0.5) < 0.1;
            if (y < 15.75 && fract(Math.atan2(t.p[0], t.p[2]) * 20) < 0.45) return null;
            return finish(grey(C * (band ? 0.7 : zig ? 0.82 : 1) * (0.94 + 0.08 * noise(t.p, 0.4, 3))), t, 0.03);
        }, null, parts('poncho')],
        // 13 — a robe: long, wide-sleeved, crossed at the neck, a sash (undyed? no: its own tone).
        [(t) => {
            if (t.part === 'robeSkirt') return cloth(C * (front(t) && Math.abs(t.p[0] - 0.4) < 0.07 ? 0.8 : 1) * (t.p[1] < 1.8 ? 0.85 : 1), t, 33, 0.22);
            if (t.part === 'robeSash') return null;
            return coatBody(t, 33, { low: 15.8, open: (y) => y > 18.8 ? (y - 18.8) * 0.38 : 0, folds: 0.18, k: (k, u) => u.tag === 'arm' && u.p[1] < 13.6 ? k * 0.85 : k });
        }, (t) => t.part === 'robeSash' ? finish(mix(GOLD, WHITE, 0.15), t, 0.03) : null, either(BODY, parts('robeSkirt', 'robeSash'))],
        // 14 — an apron over the front, tied at the waist and round the neck.
        [(t) => {
            const y = t.p[1], ax = Math.abs(t.p[0]);
            if (t.tag === 'torso' && front(t) && y > 15.0 && y < 19.6 && ax < (y > 17 ? 1.1 : 1.7)) return cloth(C * (Math.abs(y - 16.75) < 0.16 ? 0.85 : 1), t, 34, 0.04);
            if (t.tag === 'torso' && Math.abs(y - 16.75) < 0.16) return cloth(C * 0.85, t, 34, 0.04);
            if (t.tag === 'torso' && y > 19.4 && Math.abs(ax - 1.0 - (y - 19.4) * 0.12) < 0.14) return cloth(C * 0.9, t, 34, 0.04);
            if (t.tag === 'leg' && t.n[2] > 0.1 && y > 8.6) {
                const x = t.p[0];
                return Math.abs(x) < 3.2 ? cloth(C * (y < 8.85 ? 0.88 : 1), t, 34, 0.08) : null;
            }
            if (t.tag === 'torso' && front(t) && y > 12.8 && y <= 15.0) return cloth(C, t, 34, 0.08);
            return null;
        }, null, tags('torso', 'leg')],
    ];
    OUTER.forEach((o, n) => {
        if (!o) return;
        const [fn, detail, only] = o;
        out(`quiddle_outer_${n}`, fn, only);
        if (QUIDDLE_DETAIL.outer[n]) out(`quiddle_outer_${n}_d`, detail ?? (() => null), only);
    });

    // ── Gloves ───────────────────────────────────────────────────────────────
    const HANDS = either(tags('palm', 'finger'), startsWith('gloveCuff', 'gauntlet'));
    const glove = (k, t, o = {}) => {
        if (t.tag === 'palm' || t.tag === 'finger') {
            if (o.fingerless && t.tag === 'finger' && t.part.startsWith('fingers') && t.p[1] < 11.35) return null;
            if (o.fingerless && t.tag === 'finger' && !t.part.startsWith('fingers') && t.b > 0.55) return null;
            return finish(grey(k * (o.knit ? 0.92 + 0.1 * Math.abs(Math.sin(t.p[1] * 16)) : 0.95 + 0.06 * noise(t.p, 0.5, 2))), t, 0.03);
        }
        return null;
    };
    const GLOVES = [
        null,
        // 1 — work gloves: leather, a stitched cuff.
        [(t) => t.part.startsWith('gloveCuff') ? leather(0.85, t) : glove(0.92, t), null, HANDS],
        // 2 — fingerless, knitted.
        [(t) => glove(0.9, t, { fingerless: true, knit: true }), null, HANDS],
        // 3 — long gloves, to the elbow, satin.
        [(t) => {
            if (t.tag === 'arm') return t.p[1] < Y.elbow - 0.2 ? finish(grey(0.92 * (1 + 0.08 * Math.pow(Math.max(0, t.n[2]), 3))), t, 0.015) : null;
            return glove(0.92, t);
        }, null, either(HANDS, tags('arm'))],
        // 4 — mittens: one pocket for the fingers, knitted, a cuff.
        [(t) => {
            if (t.tag === 'arm') return t.p[1] < 13.7 ? ribbed(0.85, { ...t, tag: 'cuff' }, 2.2) : null;
            return glove(0.9, t, { knit: true });
        }, null, either(HANDS, tags('arm'))],
        // 5 — rubber gloves, to mid forearm, shiny.
        [(t) => {
            if (t.tag === 'arm') return t.p[1] < 14.6 ? finish(grey(0.92 * (1 + 0.15 * Math.pow(Math.max(0, dot(t.n, [0.3, 0.5, 0.8])), 5)) * (t.p[1] > 14.4 ? 0.85 : 1)), t, 0.01) : null;
            return glove(0.92, t);
        }, null, either(HANDS, tags('arm'))],
        // 6 — knitted gloves, a ribbed cuff.
        [(t) => t.part.startsWith('gloveCuff') ? ribbed(0.88, t, 2.4) : glove(0.92, t, { knit: true }), null, HANDS],
        // 7 — gauntlets: leather, a flared cuff riveted (undyed).
        [(t) => t.part.startsWith('gauntlet') ? leather(0.86, t) : glove(0.9, t), (t) => t.part.startsWith('gauntlet') && Math.abs(fract(Math.atan2(t.p[2], t.p[0] - Math.sign(t.p[0]) * 3.6) * 1.3) - 0.5) < 0.12 && Math.abs(t.p[1] - 14.0) < 0.12 ? finish(hex(0xb8bcc2), t, 0.02) : null, HANDS],
    ];
    GLOVES.forEach((g, n) => {
        if (!g) return;
        out(`quiddle_gloves_${n}`, g[0], g[2]);
        if (QUIDDLE_DETAIL.gloves[n]) out(`quiddle_gloves_${n}_d`, g[1] ?? (() => null), g[2]);
    });

    // ── At the neck ──────────────────────────────────────────────────────────
    const NECK_PARTS = either(tags('torso'), parts('bowTie', 'scarf', 'choker', 'lei', 'pendant', 'kerchiefKnot'));
    const chest = (t) => t.tag === 'torso' && front(t);
    const necklace = (t, y0, sag, w = 0.05) => chest(t) && Math.abs(t.p[1] - (y0 - sag * (1 - (t.p[0] / 1.5) ** 2))) < w && Math.abs(t.p[0]) < 1.55;
    const NECKS = [
        null,
        // 1 — a tie, knotted at the collar, to the belt; a tie pin (undyed).
        [(t) => {
            if (!chest(t)) return null;
            const y = t.p[1], ax = Math.abs(t.p[0]);
            const knot = y > 20.6 && y < 21.15 && ax < 0.24 - (21.15 - y) * 0.1;
            const blade = y > 16.2 && y <= 20.6 && ax < 0.16 + (20.6 - y) * 0.06 - Math.max(0, 16.8 - y) * 0.6;
            return knot || blade ? finish(grey(0.9 * (knot ? 0.88 : 1) * (Math.abs(fract((y - t.p[0]) * 2) - 0.5) < 0.1 ? 0.9 : 1)), t, 0.02) : null;
        }, (t) => chest(t) && Math.abs(t.p[1] - 18.6) < 0.05 && Math.abs(t.p[0]) < 0.32 ? finish(GOLD, t, 0.02) : null],
        // 2 — a bow tie.
        [(t) => t.part === 'bowTie' ? finish(grey(0.9 * (1 - 0.15 * Math.max(0, -t.n[1]))), t, 0.02) : null, null],
        // 3 — a scarf, knitted in ribs, its end fringed.
        [(t) => t.part === 'scarf' ? (t.p[1] < 17.45 && fract(t.p[0] * 9) < 0.4 ? null : finish(grey(0.9 * (fract(t.p[1] * 3.5 + t.p[0]) < 0.4 ? 0.86 : 1)), t, 0.03)) : null, null],
        // 4 — beads on a string (undyed string).
        [(t) => { if (!chest(t)) return null; const y = t.p[1] - (20.4 - 0.7 * (1 - (t.p[0] / 1.5) ** 2)); const bead = Math.hypot(fract(t.p[0] * 3.2) - 0.5, y * 3.2) < 0.3; return bead && Math.abs(t.p[0]) < 1.5 ? finish(grey(0.9 * (1 + 0.1 * t.n[1])), t, 0.02) : null; },
            (t) => necklace(t, 20.4, 0.7, 0.025) ? finish(mul(SHIRT, 0.7), t, 0.02) : null],
        // 5 — a pendant on a chain (undyed chain).
        [(t) => t.part === 'pendant' ? finish(grey(0.92 * (0.85 + 0.2 * Math.max(0, t.n[2]))), t, 0.02) : null,
            (t) => (necklace(t, 21.0, 1.35, 0.03) && t.p[1] > 19.6) || (t.part === 'pendant' && t.n[2] < 0.5) ? finish(GOLD, t, 0.02) : null],
        // 6 — a neckerchief, knotted at the throat.
        [(t) => {
            if (t.part === 'kerchiefKnot') return finish(grey(0.85), t, 0.03);
            if (t.tag !== 'torso') return null;
            const y = t.p[1], ax = Math.abs(t.p[0]);
            if (front(t)) return y > 18.6 && y < 21.4 && ax < (y - 18.6) * 0.62 ? finish(grey(0.9 * (Math.abs(fract(t.p[0] * 2 + y * 2) - 0.5) < 0.08 ? 0.82 : 1)), t, 0.02) : null;
            return y > 21.1 && y < 21.6 ? finish(grey(0.86), t, 0.02) : null;
        }, null],
        // 7 — a choker, a little stone at its front (undyed).
        [(t) => t.part === 'choker' ? finish(grey(0.88), t, 0.02) : null, (t) => t.part === 'choker' && t.n[2] > 0.85 && Math.abs(t.p[1] - 22.1) < 0.12 ? finish(hex(0xd04060), t, 0.02) : null],
        // 8 — a medal on a ribbon (dyed ribbon, gold medal).
        [(t) => chest(t) && t.p[1] > 19.4 && Math.abs(t.p[0]) < 0.3 - (t.p[1] - 19.4) * 0.0 && t.p[1] < 21.2 - Math.abs(t.p[0]) * 0.8 && Math.abs(Math.abs(t.p[0]) - (21.2 - t.p[1]) * 0.25) < 0.22 ? finish(grey(0.9), t, 0.02) : null,
            (t) => t.part === 'pendant' ? finish(mul(GOLD, 0.9 + 0.15 * t.n[2]), t, 0.02) : null],
        // 9 — a lei of flowers (dyed petals, gold hearts).
        [(t) => t.part === 'lei' ? finish(grey(0.95 * (0.82 + 0.18 * Math.abs(Math.sin(Math.atan2(t.p[0], t.p[2] + 0.25) * 18)))), t, 0.03) : null,
            (t) => t.part === 'lei' && Math.abs(Math.sin(Math.atan2(t.p[0], t.p[2] + 0.25) * 9)) < 0.18 && t.n[1] > 0.3 ? finish(hex(0xf2c840), t, 0.02) : null],
        // 10 — pearls (undyed), on a ribbon of the colour chosen at the back.
        [(t) => t.tag === 'torso' && !front(t) && Math.abs(t.p[1] - 21.55) < 0.06 ? finish(grey(0.85), t, 0.02) : null,
            (t) => { if (!chest(t)) return null; const y = t.p[1] - (21.0 - 0.95 * (1 - (t.p[0] / 1.55) ** 2)); const pearl = Math.hypot(fract(t.p[0] * 4.2) - 0.5, y * 4.2); return pearl < 0.42 && Math.abs(t.p[0]) < 1.55 ? finish(mul(hex(0xf2ede2), 0.85 + 0.2 * (0.42 - pearl) * 2), t, 0.01) : null; }],
    ];
    NECKS.forEach((nk, n) => {
        if (!nk) return;
        out(`quiddle_neck_${n}`, nk[0], NECK_PARTS);
        if (QUIDDLE_DETAIL.neck[n]) out(`quiddle_neck_${n}_d`, nk[1] ?? (() => null), NECK_PARTS);
    });

    // ── On the back ──────────────────────────────────────────────────────────
    const strapsOver = (t, w = 0.28) => {
        // A strap over each shoulder, from the top of the pack down the front to the armpit and round.
        if (t.tag !== 'torso') return false;
        const y = t.p[1], ax = Math.abs(t.p[0]);
        if (front(t)) return y > 17.6 && Math.abs(ax - 1.25 - (y - 19.0) * 0.12) < w;
        return y > 19.2 && Math.abs(ax - 1.2) < w;
    };
    const across = (t, w = 0.22) => t.tag === 'torso' && Math.abs(t.p[1] - (17.6 + t.p[0] * 0.95 * (front(t) ? 1 : -1))) < w * 1.4;   // a strap across, from the left shoulder to the right hip
    const WINGS = (t, kind) => {
        // Cut out of a flat box, (x, y) from the root (0) to the tip (1) and from its foot (0) to
        // its top (1) whichever side it is on and from either face: a fairy's two veined lobes, an
        // angel's feathered wing, a bat's web between its fingers.
        const right = t.part.endsWith('R'), x = (t.face === 5) !== right ? 1 - t.a : t.a, y = 1 - t.b;
        if (kind === 'fairy') {
            const upper = t.shape.size[1] > 5;
            const [cx, cy, dx, dy, ra, rb] = upper ? [0.5, 0.56, 0.58, 0.81, 0.56, 0.28] : [0.48, 0.5, 0.78, -0.62, 0.5, 0.25];
            const u = (x - cx) * dx + (y - cy) * dy, v = -(x - cx) * dy + (y - cy) * dx, d = Math.hypot(u / ra, v / rb);
            if (d > 1) return null;
            const ang = Math.atan2(y - (upper ? 0.05 : 0.95), x - 0.02), vein = Math.abs(Math.sin(ang * 7)) < 0.07 || d > 0.9;
            return [vein ? 0.7 : 0.95 - 0.12 * d, 255];
        }
        if (kind === 'angel') {
            // A covert of small feathers along the top; long flight feathers below, each a rounded tip.
            const top = 0.97 - 0.22 * x * x, n = 8, k = x * n, f = k - Math.floor(k);
            const tipLine = 0.04 + 0.62 * Math.pow(x, 1.25), tip = tipLine - 0.07 * Math.sqrt(Math.max(0, 1 - (2 * f - 1) ** 2));
            if (y > top || y < tip || x > 0.98) return null;
            const covert = y > top - 0.28, cf = (x * 14 + (covert ? 0 : 0.5)) % 1;
            const line = (!covert && (f < 0.06 || f > 0.94)) || (covert && Math.abs(y - (top - 0.28)) < 0.012);
            return [line ? 0.72 : covert ? 0.97 - 0.06 * Math.abs(cf - 0.5) : 0.92 - 0.06 * (1 - y), 255];
        }
        // A bat's: thin fingers out from the root, the web between them scalloped at its foot.
        const ang = Math.atan2(y - 0.92, x), fingers = [-0.08, -0.45, -0.85, -1.2];
        const scallop = 0.2 + 0.22 * Math.abs(Math.sin(x * Math.PI * 3)) * step(0.05, 0.2, x);
        if (y < scallop || y > 0.98 - 0.25 * x || x > 0.98) return null;
        const finger = fingers.some(f => Math.abs(ang - f) < 0.03) || y > 0.93 - 0.25 * x;
        return [finger ? 0.55 : 0.82, 255];
    };
    const BACKS = [
        null,
        // 1 — a backpack: its body, a pocket, a flap; straps over the shoulders (undyed buckles).
        [(t) => {
            if (strapsOver(t)) return finish(grey(0.72), t, 0.02);
            if (t.part !== 'backpack') return null;
            return finish(grey(0.9 * (t.shape === M.shapes.find(s => M.parts[s.part].name === 'backpack' && s.tag === 'back') ? 1 : 0.85) * (0.95 + 0.06 * noise(t.p, 0.5, 4))), t, 0.03);
        }, (t) => strapsOver(t, 0.24) && front(t) && Math.abs(t.p[1] - 18.3) < 0.15 ? finish(hex(0x9a9ea6), t, 0.02) : null, either(tags('torso'), parts('backpack'))],
        // 2 — a cape: a fine cloth, its lining a shade deeper.
        [(t) => t.part === 'cape' ? cloth(0.9 * (t.n[2] > 0.2 ? 0.8 : 1), t, 41, 0.18) : null, null, parts('cape')],
        // 3 — a cloak, its hood down; a clasp at the throat (undyed).
        [(t) => t.part === 'cloak' || t.part === 'cloakHood' ? cloth(0.86 * (t.n[2] > 0.2 && t.part === 'cloak' ? 0.8 : 1), t, 42, 0.2) : t.tag === 'torso' && t.p[1] > 21.0 && Math.abs(Math.abs(t.p[0]) - 1.7) < 0.35 && !front(t) ? cloth(0.86, t, 42) : null,
            (t) => t.tag === 'torso' && front(t) && Math.hypot(t.p[0], t.p[1] - 21.3) < 0.22 ? finish(GOLD, t, 0.02) : null, either(tags('torso'), parts('cloak', 'cloakHood'))],
        // 4 — a quiver, arrows in it (undyed shafts and feathers), its strap across the chest.
        [(t) => {
            if (across(t)) return finish(grey(0.72), t, 0.02);
            if (t.part !== 'quiver') return null;
            if (t.tag === 'fletch') return null;
            const shaft = t.shape.stations?.length === 2;
            return shaft ? null : leather(0.9 * (Math.abs(t.b - 0.15) < 0.04 || Math.abs(t.b - 0.85) < 0.04 ? 0.75 : 1), t);
        }, (t) => {
            if (t.part !== 'quiver') return null;
            if (t.tag === 'fletch') { const v = 1 - t.b; return Math.abs(t.a - 0.5) < 0.45 - v * 0.3 ? finish(mix(RED, WHITE, v * 0.6), t, 0.02) : null; }
            return t.shape.stations?.length === 2 ? finish(hex(0xb48a5a), t, 0.02) : null;
        }, either(tags('torso'), parts('quiver'))],
        // 5, 6, 7 — wings: a fairy's (veined, see-through cut), an angel's (feathers), a bat's (a web); their rims undyed.
        [(t) => { const w = WINGS(t, 'fairy'); return w ? [...grey(w[0]), w[1]] : null; }, (t) => { const w = WINGS(t, 'fairy'); return w && w[0] < 0.8 ? finish(WHITE, t, 0.01) : null; }, startsWith('fairyWing')],
        [(t) => { const w = WINGS(t, 'angel'); return w ? finish(grey(w[0]), t, 0.02) : null; }, null, startsWith('angelWing')],
        [(t) => { const w = WINGS(t, 'bat'); return w ? finish(grey(w[0]), t, 0.02) : null; }, null, startsWith('batWing')],
        // 8 — a satchel at the hip, its strap across the chest; a buckle (undyed).
        [(t) => across(t) || t.part === 'satchel' ? leather(0.9, t) : null,
            (t) => t.part === 'satchel' && t.n[0] > 0.6 && Math.abs(t.p[1] - 14.6) < 0.18 && Math.abs(t.p[2] - 0.2) < 0.18 ? finish(BUCKLE, t, 0.02) : null, either(tags('torso'), parts('satchel'))],
        // 9 — a guitar on the back: its body (dyed), its neck and strings (undyed), its strap across.
        [(t) => {
            if (across(t)) return finish(grey(0.72), t, 0.02);
            if (t.part !== 'guitar') return null;
            const i = M.shapes.indexOf(t.shape) - M.shapes.findIndex(s => M.parts[s.part].name === 'guitar');
            return i <= 1 ? finish(grey(0.9 * (Math.abs(t.n[2]) < 0.5 ? 0.7 : 1)), t, 0.02) : null;
        }, (t) => {
            if (t.part !== 'guitar') return null;
            const i = M.shapes.indexOf(t.shape) - M.shapes.findIndex(s => M.parts[s.part].name === 'guitar');
            if (i >= 2) return finish(mul(hex(0x6a4a30), i === 3 ? 0.8 : 1), t, 0.02);
            return t.n[2] < -0.8 && Math.hypot(t.p[0] * 0.9 + 0.0, t.p[1] - 16.6) < 0.7 ? finish(hex(0x2a2220), t, 0.02) : null;
        }, either(tags('torso'), parts('guitar'))],
        // 10 — a sword in its scabbard (dyed), its hilt and guard (undyed), a strap across.
        [(t) => {
            if (across(t)) return finish(grey(0.72), t, 0.02);
            if (t.part !== 'sword') return null;
            const i = M.shapes.indexOf(t.shape) - M.shapes.findIndex(s => M.parts[s.part].name === 'sword');
            return i === 0 ? leather(0.9 * (t.b > 0.92 ? 0.8 : 1), t) : null;
        }, (t) => {
            if (t.part !== 'sword') return null;
            const i = M.shapes.indexOf(t.shape) - M.shapes.findIndex(s => M.parts[s.part].name === 'sword');
            return i === 1 || i === 3 ? finish(GOLD, t, 0.02) : i === 2 ? finish(mul(BELT, 0.8 + 0.2 * Math.abs(Math.sin(t.p[1] * 12))), t, 0.02) : null;
        }, either(tags('torso'), parts('sword'))],
        // 11 — a jetpack: tanks (dyed), their nozzles and its straps (undyed).
        [(t) => t.part === 'jetpack' && t.tag !== 'nozzle' ? finish(grey(0.9 * (0.9 + 0.12 * Math.max(0, t.n[1] + 0.3))), t, 0.015) : null,
            (t) => t.tag === 'nozzle' ? finish(hex(0x55585e), t, 0.02) : strapsOver(t, 0.22) ? finish(hex(0x3a3a3e), t, 0.02) : null, either(tags('torso'), parts('jetpack'))],
        // 12 — a turtle's shell: its plates, their rims (undyed).
        [(t) => {
            if (t.part !== 'shell') return null;
            const u = t.p[0] * 0.9, v = (t.p[1] - 17.5) * 0.8, c = [Math.round(u), Math.round(v + (Math.round(u) & 1) * 0.5)];
            const d = Math.hypot(u - c[0], v - c[1] + (c[0] & 1) * 0.5);
            return finish(grey(0.88 * (d > 0.42 ? 0.72 : 1) * (0.95 + 0.06 * noise(t.p, 0.4, 5))), t, 0.02);
        }, (t) => t.part === 'shell' && t.n[2] > -0.2 ? finish(hex(0xe6d9b0), t, 0.02) : null, parts('shell')],
    ];
    BACKS.forEach((bk, n) => {
        if (!bk) return;
        out(`quiddle_back_${n}`, bk[0], bk[2]);
        if (QUIDDLE_DETAIL.back[n]) out(`quiddle_back_${n}_d`, bk[1] ?? (() => null), bk[2]);
    });
}
