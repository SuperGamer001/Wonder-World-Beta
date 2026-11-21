/**
 * QuiddleShapes — a Quiddle's bones and the shapes on them: the body, and
 * every shape a look can wear — hair, beards, hats, glasses, collars and
 * skirts, coats, what is worn at the neck and on the back. What they are and
 * how a look's build moves them is QuiddleModel.js; this is the modelling.
 *
 * A shape that belongs to a choice is on a part `show`n only for it (and, for
 * a garment's edges, only where nothing worn over it hides it): parts a look
 * does not show have no vertices at all, so a look costs only what it wears.
 */

import { Builder } from './MobShapes.js';
import { FACE } from './QuiddleFace.js';
import { COVERING_HATS, TEMPLES } from './QuiddleLooks.js';
import {
    QUIDDLE_Y, QUIDDLE_HEAD, headPx, headUnits, onSkull, faceAt, skullSculpt, skullAt, massAt, onMass, massTop, hairShell,
    HAIR_STYLES, TORSO, between, trunkBone, trunkSculpt, sided, SIDES, FWD, DOWN, UP, ease, bump, clamp01, onHead,
    BODY_DENSITY, HEAD_DENSITY, HAT_DENSITY, quiddleBuild, EYE0, range, except,
    QUIDDLE_LOOKS, QUIDDLE_ONLY, quiddleLayers, quiddleFiles, upgradeQuiddleLook, randomQuiddleLook, LONG_OUTER,
} from './QuiddleModel.js';
import { surfacePoint } from './MobShapes.js';

/** The nose as it is built: [y, how proud of the face, half width], head units. Glasses and masks clear it. */
const NOSE = [[4.85, 0.02, 0.24], [4.4, 0.12, 0.27], [3.95, 0.27, 0.31], [3.6, 0.42, 0.38], [3.32, 0.5, 0.5], [3.17, 0.42, 0.58], [FACE.nose, 0.2, 0.5]];
const noseProud = (y) => y > NOSE[0][0] || y < NOSE[NOSE.length - 1][0] ? 0 : between(NOSE, y)[1];

export function quiddle() {
    const Y = QUIDDLE_Y, U = QUIDDLE_HEAD.unit, F = FACE, E = F.eye, L = QUIDDLE_LOOKS;
    const b = new Builder('quiddle', { variants: QUIDDLE_LOOKS, layers: quiddleLayers, density: BODY_DENSITY, gutter: 4 });
    b.mark('eye', headPx([E.x, E.y, EYE0.z])).mark('mouth', headPx([0, F.mouth, faceAt(0, F.mouth)[0]]))
        .mark('brow', headPx([0, F.brow, faceAt(0, F.brow)[0]])).mark('noseBase', headPx([0, F.nose, faceAt(0, F.nose)[0]]));
    const HATS = COVERING_HATS, NO_HAT = 0;
    const ALL_HAIR = except(L.hair, [8]);

    // ── The trunk ────────────────────────────────────────────────────────────
    // Above the waist it follows the chest, below it the hips, so it can turn and bend there.
    b.part('hips', 'root', [0, 14.9, 0]);
    b.part('torso', 'hips', [0, Y.waist, 0]).loft(TORSO.map(([y, z, w, f, bk, sq]) => [0, y, z, w, f, bk, { sq, bone: trunkBone(y) }]),
        { along: DOWN, seg: 20, caps: [0.15, 0.2], sculpt: trunkSculpt, tag: 'torso' });
    // A garment's edge, standing proud of the trunk from y0 to y1 by `t`: its ends tuck in to the cloth.
    const band = (name, parent, show, y0, y1, t) => {
        const at = (y, k) => { const [, z, w, f, bk] = between(TORSO, y); return [0, y, z, w + k, f + k, bk + k, { sq: 2.45, bone: trunkBone(y) }]; };
        b.part(name, parent, [0, (y0 + y1) / 2, 0], { show }).loft([at(y1, 0.05), at(y1 - 0.07, t), at(y0 + 0.07, t), at(y0, 0.05)], { along: DOWN, seg: 20, tag: 'band' });
    };

    // A neck, broad at its foot where the shoulders slope into it, and running up behind into
    // the back of the skull. [x, y, z, half width, to the back, to the front].
    b.part('head', 'torso', headPx([0, 1.0, -0.9]));
    b.on('torso').loft([
        [0, 21.3, -0.34, 1.14, 1.06, 1.0],
        [0, 22.0, -0.3, 1.02, 0.98, 0.92, { bone: ['torso', 'head', 0.3] }],
        [0, 22.9, -0.28, 0.98, 1.0, 0.9, { bone: ['torso', 'head', 0.7] }],
        [0, 23.6, -0.27, 0.96, 1.15, 0.86, { bone: 'head' }],
        [0, 24.2, -0.25, 0.9, 1.25, 0.8, { bone: 'head' }],
    ], { along: UP, seg: 14, tag: 'neck' });

    // ── The head ─────────────────────────────────────────────────────────────
    const SKULL_ROWS = [9.88, 9.6, 9.15, 8.5, 7.6, 6.7, 6.15, 5.6, 5.0, 4.4, 3.8, 3.2, 2.6, 2.0, 1.4, 0.9, 0.5, 0.2];
    b.on('head').loft(onHead(SKULL_ROWS.map((y) => { const s = skullAt(y); return [0, y, s.cz, s.h, s.f, s.b, { sq: s.sq }]; })),
        { along: DOWN, seg: 28, caps: [0.12 * U, 0.08 * U], density: F.density, tag: 'skull',
          sculpt: (p) => { const [x, y, z] = headUnits(p); return skullSculpt(x, y, z) * U; } });
    // A nose: a bridge from between the eyes, a rounded tip, and wings either side of it over
    // the nostrils (a look's build reshapes it: QuiddleModel's NOSES). [y, proud of the face, half width].
    b.loft(onHead(NOSE.map(([y, proud, w]) => { const z = faceAt(0, y)[0] - 0.3; return [0, y, z, w, proud + 0.3, 0.3]; })),
        { along: DOWN, sq: 2.0, seg: 12, caps: [false, 0.12], density: HEAD_DENSITY, tag: 'nose',
          // The wings are set back from the tip, a soft groove between.
          sculpt: (p) => { const [x, y, z] = headUnits(p), ax = Math.abs(x); return -0.06 * U * bump((ax - 0.36) / 0.16, (y - 3.3) / 0.3) * (z > faceAt(0, y)[0] ? 1 : 0.4); } });
    // Ears: a shell, leaning back a little, and round its edge a rim that curls from above the
    // opening, over the top and down the back to a soft lobe (reshaped by the build: EARS).
    for (const [, sx] of SIDES) {
        const ear = F.ear, mid = (ear.top + ear.lobe) / 2, half = (ear.top - ear.lobe) / 2, side = skullAt(mid).h;
        b.loft(onHead(sided(sx, [
            [side - 0.3, mid, ear.z + 0.05, 0.55, half * 0.85],
            [side + 0.06, mid + 0.04, ear.z - 0.08, 0.66, half],
            [side + 0.22, mid + 0.06, ear.z - 0.12, 0.54, half * 0.88],
        ])), { side: [0, 0.25, 0.97], sq: 2.3, seg: 10, caps: [false, 0.04], density: HEAD_DENSITY, tag: 'ear' });
        const rim = (y, z, out, r) => [side + out, y, ear.z + z, r, r];
        b.loft(onHead(sided(sx, [
            rim(mid + 0.55, 0.55, 0.0, 0.1), rim(ear.top - 0.12, 0.3, 0.22, 0.16), rim(ear.top - 0.05, -0.28, 0.28, 0.17),
            rim(mid + 0.55, -0.72, 0.3, 0.17), rim(mid - 0.35, -0.7, 0.28, 0.16), rim(ear.lobe + 0.45, -0.38, 0.26, 0.2), rim(ear.lobe + 0.12, -0.05, 0.22, 0.24),
        ])), { side: [1, 0, 0], seg: 5, caps: [false, 0.08 * U], density: HEAD_DENSITY, tag: 'earRim' });
    }
    // No eyelids: a blink, like every other expression, is the face drawn so (QuiddleFace: EXPRESSIONS).

    // ── Hair ─────────────────────────────────────────────────────────────────
    // One mass over the skull, which takes the shape of the look's own style (QuiddleModel:
    // HAIR_STYLES, hairMassPoint), drawn on the texels of the `canon` mass.
    b.part('hairMass', 'head', headPx([0, 9, 0]), { show: { hair: ALL_HAIR } });
    hairShell(b, 'canon');
    /**
     * A piece of hair laid over a style's mass: rows [phi, y, half width, half
     * thickness, how far it stands out of the mass], root first. `hang` carries it
     * on below where it leaves the head, straight down: rows [units down, units
     * further out, half width, half thickness, units forward]. It is wide the way
     * round the head unless `side` says another way.
     */
    const lock = (style, rows, o = {}) => {
        const stations = onHead(rows.map(([phi, y, w, t, out]) => [...onMass(style, phi, y, out), w, t, t]));
        const mid = rows[Math.floor(rows.length / 2)][0], end = stations[stations.length - 1], sx = Math.sign(end[0]) || 1;
        const tail = (o.hang ?? []).map(([down, out, w, t, fwd = 0]) => [end[0] + out * U * sx, end[1] - down * U, end[2] + fwd * U, w * U, t * U, t * U]);
        b.loft([...stations, ...tail], { side: o.side ?? [Math.cos(mid), 0, -Math.sin(mid)], seg: o.seg ?? 6, caps: [false, o.cap ?? 0.12 * U],
            density: HEAD_DENSITY, tag: o.tag ?? 'lock', sq: o.sq ?? 2.2 });
    };
    /** A lock from its root [phi, y] (sunk in the mass) to its tip: `w` wide, `t` thick, standing `rise` out through its middle. */
    const sweep = (style, [p0, y0], [p1, y1], w, t, rise = 0.3, tip = rise * 0.6, bend = 0) => {
        const at = (k) => [p0 + (p1 - p0) * k + bend * k * (1 - k) * 4, y0 + (y1 - y0) * k];
        lock(style, [[...at(0), w * 0.6, t * 0.5, -0.25], [...at(0.3), w, t, rise], [...at(0.65), w * 0.85, t * 0.85, rise * 0.8 + tip * 0.2], [...at(1), w * 0.3, t * 0.4, tip]]);
    };
    /** A round knot of hair (a bun): centred at c (units), r across, its axis along `dir`. */
    const knot = (name, show, c, r, dir) => b.part(name, 'head', headPx(c), { show }).loft(onHead([
        [c[0] - dir[0] * r * 0.55, c[1] - dir[1] * r * 0.55, c[2] - dir[2] * r * 0.55, r * 0.72, r * 0.72],
        [c[0], c[1], c[2], r, r],
        [c[0] + dir[0] * r * 0.5, c[1] + dir[1] * r * 0.5, c[2] + dir[2] * r * 0.5, r * 0.7, r * 0.7],
    ]), { along: dir, seg: 14, caps: [false, 0.4 * r * U], density: HEAD_DENSITY, tag: 'lock' });
    /** A tail of hair hanging from (x, y, z) units: rows [units down, half width, half depth, x out, z out]. */
    const tail = (rows, o = {}) => b.loft(onHead(rows.map(([x, y, z, w, d]) => [x, y, z, w, d])),
        { side: o.side ?? [1, 0, 0], seg: o.seg ?? 10, caps: [false, (o.cap ?? 0.25) * U], density: HEAD_DENSITY, tag: o.tag ?? 'tail',
          sculpt: o.sculpt ?? null });

    /**
     * A spike (or a tuft) of hair: from a root sunk in a style's mass at [phi, y] straight out
     * from the middle of the head, leaned `up` toward the sky and `back` toward the nape and
     * `curl` sideways round the head as it goes, `len` units long, `w` across at the root and
     * `t` thick, to a point. `side` (default: round the head) is the way it is wide: a mohawk's
     * blades are thin across the head and long along it. `profile`: how wide it still is a third, two
     * thirds and nine tenths of the way out (a mohawk's blades stay broad, and run together in a crest).
     */
    const SPIKE_FROM = [0, 4.6, -0.3];
    const spike = (style, phi, y, len, w, t, o = {}) => {
        const r = onMass(style, phi, y, -(o.sink ?? 0.3));
        let d = [r[0] - SPIKE_FROM[0], r[1] - SPIKE_FROM[1], r[2] - SPIKE_FROM[2]];
        const round = [Math.cos(phi), 0, -Math.sin(phi)];
        d = [d[0] + (o.curl ?? 0) * round[0], d[1] + (o.up ?? 0.4) * 4, d[2] - (o.back ?? 0.2) * 4 + (o.curl ?? 0) * round[2]];
        const l = Math.hypot(d[0], d[1], d[2]);
        d = [d[0] / l, d[1] / l, d[2] / l];
        // A tuft bends over as it goes (the tip falls toward `droop`); a spike stands straight.
        const at = (k) => { const bend = (o.droop ?? 0) * k * k; return [r[0] + d[0] * len * k, r[1] + d[1] * len * k - bend, r[2] + d[2] * len * k]; };
        const ring = (k, s) => [...at(k), w * s, t * s, t * s], pr = o.profile ?? [0.82, 0.48, 0.16];
        b.loft(onHead([ring(0, 1), ring(0.3, pr[0]), ring(0.62, pr[1]), ring(0.9, pr[2])]),
            { side: o.side ?? round, seg: o.seg ?? 5, sq: o.sq ?? 2.0, caps: [false, 0.05 * U], density: HEAD_DENSITY, tag: o.tag ?? 'lock' });
    };

    // Short: parted on the model's right, the top swept up and over in a soft quiff.
    b.part('quiff', 'head', headPx([0, 9, 0]), { show: { hair: 0, hat: NO_HAT } });
    sweep('short', [-0.45, 9.45], [0.55, 8.2], 1.4, 0.5, 0.32, 0.08);
    sweep('short', [-0.1, 9.85], [0.95, 8.0], 1.3, 0.55, 0.26, 0.06, 0.1);
    // Long, wavy and long curls, and bangs: curtains of hair out from under the mass at the temple,
    // past the cheek and the ear, and on down over the front of the shoulder — thick, and turned to
    // face forward as they fall; long hair's parting swept to each side.
    b.part('longSweep', 'head', headPx([0, 9, 0]), { show: { hair: [1, 19], hat: NO_HAT } });
    for (const [, sx] of SIDES) sweep('long', [0.45 * sx, 9.85], [1.05 * sx, 7.4], 1.4, 0.4, 0.2, -0.02, 0.06 * sx);
    b.part('curtains', 'head', headPx([0, 6, 2]), { show: { hair: [1, 19, 23, 28] } });
    for (const [, sx] of SIDES) {
        lock('long', [[1.0 * sx, 7.4, 0.9, 0.38, -0.3], [1.2 * sx, 6.2, 1.2, 0.44, 0.04], [1.32 * sx, 4.6, 1.25, 0.46, 0.08], [1.4 * sx, 3.0, 1.25, 0.44, 0.08]],
            { hang: [[1.6, 0.0, 1.25, 0.4, 0.3], [3.0, 0.05, 1.1, 0.34, 0.65], [4.0, 0.0, 0.7, 0.22, 0.8]], side: [0.75, 0, -0.66 * sx], seg: 6 });
    }
    // A bun on the back of the crown.
    knot('bun', { hair: 3 }, [0, 7.5, -5.0], 1.5, [0, 0, -1]);
    // A bob's fringe across the forehead, and straight bangs on long hair (flatter, and lower, under a hat's brim).
    b.part('fringe', 'head', headPx([0, 7.5, 4]), { show: { hair: 5, hat: NO_HAT } });
    lock('bob', [[-0.95, 8.6, 0.6, 0.3, -0.25], [-0.5, 7.7, 1.05, 0.34, 0.08], [0, 7.35, 1.2, 0.34, 0.12], [0.5, 7.7, 1.05, 0.34, 0.08], [0.95, 8.6, 0.6, 0.3, -0.25]],
        { side: [0, 1, 0], seg: 8, cap: false, sq: 2.6 });
    b.part('bangs', 'head', headPx([0, 7.5, 4]), { show: { hair: 23, hat: NO_HAT } });
    lock('long', [[-1.0, 8.7, 0.6, 0.3, -0.25], [-0.55, 7.55, 1.05, 0.32, 0.06], [0, 7.25, 1.2, 0.32, 0.1], [0.55, 7.55, 1.05, 0.32, 0.06], [1.0, 8.7, 0.6, 0.3, -0.25]],
        { side: [0, 1, 0], seg: 8, cap: false, sq: 2.6 });
    b.part('fringeHat', 'head', headPx([0, 7.0, 4]), { show: { hair: [5, 23, 21], hat: HATS } });
    lock('bobHat', [[-0.95, 7.7, 0.45, 0.2, -0.2], [-0.5, 7.15, 0.75, 0.22, 0.02], [0, 6.95, 0.8, 0.22, 0.04], [0.5, 7.15, 0.75, 0.22, 0.02], [0.95, 7.7, 0.45, 0.2, -0.2]],
        { side: [0, 1, 0], seg: 8, cap: false, sq: 2.6 });
    // Spiky: short at the sides, and standing up in points all over the top — gelled, leaning back a
    // little, the ones over the forehead forward: [phi, y, length, width at the root, lean up, lean back].
    b.part('spikes', 'head', headPx([0, 9, 0]), { show: { hair: 7, hat: NO_HAT } });
    for (const [phi, y, len, w, up, back] of [
        [0, 10.25, 1.9, 0.95, 0.9, 0.3], [Math.PI, 10.1, 1.8, 0.95, 0.9, 0.0],
        [0.55, 9.95, 1.8, 0.9, 0.7, 0.2], [-0.55, 9.95, 1.8, 0.9, 0.7, 0.2], [1.55, 9.9, 1.7, 0.9, 0.6, 0.15], [-1.55, 9.9, 1.7, 0.9, 0.6, 0.15],
        [2.5, 9.95, 1.7, 0.9, 0.6, 0.0], [-2.5, 9.95, 1.7, 0.9, 0.6, 0.0],
        [0.2, 9.15, 1.5, 0.85, 0.35, -0.2], [-0.25, 9.1, 1.45, 0.85, 0.35, -0.2], [0.75, 9.0, 1.4, 0.85, 0.3, 0.0], [-0.8, 9.0, 1.4, 0.85, 0.3, 0.0],
        [1.25, 8.7, 1.25, 0.8, 0.25, 0.1], [-1.25, 8.7, 1.25, 0.8, 0.25, 0.1], [1.95, 8.8, 1.3, 0.8, 0.25, 0.15], [-1.95, 8.8, 1.3, 0.8, 0.25, 0.15],
        [2.6, 8.9, 1.3, 0.8, 0.25, 0.1], [-2.6, 8.9, 1.3, 0.8, 0.25, 0.1], [Math.PI, 8.7, 1.2, 0.8, 0.2, 0.0],
    ]) spike('spiky', phi, y, len * 1.45, w * 1.65, w * 1.25, { up: up + 0.45, back, curl: 0.15 * Math.sign(phi), sink: 0.55, seg: 5 });
    // Messy: bed head — narrow locks swept every which way from the crown, their ends flicked up off the
    // head: [from phi, y, to phi, y, width, how far the end stands off, bend].
    b.part('tousled', 'head', headPx([0, 9, 0]), { show: { hair: 29, hat: NO_HAT } });
    for (const [p0, y0, p1, y1, w, tip, bend] of [
        [0.0, 10.2, 0.6, 8.3, 0.75, 0.8, 0.1], [0.5, 10.1, 1.4, 8.6, 0.7, 0.9, -0.1], [-0.4, 10.1, -1.2, 8.4, 0.7, 0.8, 0.12], [1.2, 9.9, 2.0, 8.4, 0.7, 0.85, 0.1],
        [-1.3, 9.9, -2.2, 8.3, 0.7, 0.9, -0.1], [2.2, 9.9, 2.9, 8.3, 0.7, 0.8, -0.12], [-2.2, 9.9, -2.9, 8.4, 0.7, 0.85, 0.1], [3.0, 10.0, 2.6, 8.0, 0.7, 0.8, 0.1],
        [-0.1, 9.6, -0.5, 7.9, 0.8, 0.7, -0.1], [0.35, 9.5, 0.9, 7.95, 0.7, 0.75, 0.1], [1.8, 9.3, 1.5, 7.6, 0.6, 0.7, -0.1], [-1.8, 9.2, -1.4, 7.5, 0.6, 0.7, 0.1],
        [2.6, 9.0, 2.3, 7.4, 0.6, 0.7, 0.1], [-2.6, 9.0, -2.3, 7.3, 0.6, 0.7, -0.1],
    ]) sweep('messy', [p0, y0], [p1, y1], w, 0.32, 0.35, tip, bend);
    // A side part: swept across from a parting on the model's left.
    b.part('sidePart', 'head', headPx([0, 9, 0]), { show: { hair: 10, hat: NO_HAT } });
    sweep('sleek', [0.62, 9.5], [-0.55, 8.15], 1.5, 0.42, 0.24, 0.05);
    sweep('sleek', [0.4, 9.9], [-1.05, 8.4], 1.3, 0.4, 0.2, 0.04, -0.1);
    // A pixie: a fringe swept to one side across the forehead.
    b.part('pixieFringe', 'head', headPx([0, 8, 3]), { show: { hair: 18, hat: NO_HAT } });
    lock('pixie', [[0.95, 8.9, 0.55, 0.28, -0.25], [0.45, 8.2, 0.9, 0.3, 0.06], [-0.1, 7.6, 0.9, 0.28, 0.12], [-0.6, 7.45, 0.6, 0.22, 0.1], [-0.95, 7.7, 0.25, 0.12, 0.0]],
        { side: [0, 1, 0], seg: 7, sq: 2.5 });
    // Curtains: parted in the middle, each side swept out to the temple.
    b.part('curtainLocks', 'head', headPx([0, 8, 3]), { show: { hair: 22, hat: NO_HAT } });
    for (const [, sx] of SIDES) lock('curtains', [[0.12 * sx, 9.6, 0.5, 0.2, -0.2], [0.35 * sx, 8.7, 0.95, 0.24, 0.06], [0.75 * sx, 7.7, 1.0, 0.24, 0.08], [1.15 * sx, 7.0, 0.65, 0.18, 0.04]],
        { seg: 7, sq: 2.6 });
    // A bowl cut: its edge a straight line across the forehead.
    b.part('bowlFringe', 'head', headPx([0, 7.5, 4]), { show: { hair: 21, hat: NO_HAT } });
    lock('bowl', [[-1.2, 8.1, 0.5, 0.3, -0.25], [-0.6, 7.45, 0.9, 0.33, 0.04], [0, 7.4, 1.0, 0.33, 0.06], [0.6, 7.45, 0.9, 0.33, 0.04], [1.2, 8.1, 0.5, 0.3, -0.25]],
        { side: [0, 1, 0], seg: 8, cap: false, sq: 3.2 });
    // A mohawk: the sides shaved, and down the middle from the forehead over the crown to the nape a
    // crest of hair stood straight up in blades — thin across the head, tallest over the crown —
    // on a ridge that joins them at the root.
    b.part('mohawk', 'head', headPx([0, 9.5, 0]), { show: { hair: 12, hat: NO_HAT } });
    {
        const top = massTop('buzz'), path = [[0, 8.0, 0.35], [0, 9.0, 0.55], [0, 9.75, 0.65], [null, top, 0.7], [Math.PI, 9.75, 0.65], [Math.PI, 8.8, 0.55], [Math.PI, 7.6, 0.45], [Math.PI, 6.6, 0.3]];
        const st = path.map(([phi, y, h]) => {
            const p = phi === null ? [0, y, massAt('buzz', 9.2).cz] : onMass('buzz', phi, y);
            const o = phi === null ? [0, 1, 0] : (() => { const v = [0, y - 7.6, p[2] * 0.9]; const l = Math.hypot(v[1], v[2]) || 1; return [0, v[1] / l, v[2] / l]; })();
            return [p[0] + o[0] * h * 0.3, p[1] + o[1] * h * 0.3, p[2] + o[2] * h * 0.3, 0.42, h * 0.6, h * 0.55];
        });
        b.loft(onHead(st), { side: [1, 0, 0], seg: 8, sq: 2.2, caps: [0.1 * U, 0.1 * U], density: HEAD_DENSITY, tag: 'lock' });
        // The blades: [phi, y, height, length along the crest, lean back].
        for (const [phi, y, len, w, back] of [[0, 8.1, 2.0, 1.1, -0.1], [0, 8.75, 2.7, 1.25, 0], [0, 9.4, 3.2, 1.35, 0.05], [0, 9.95, 3.4, 1.35, 0.1], [0, top - 0.08, 3.5, 1.4, 0.1], [Math.PI, 10.0, 3.4, 1.35, 0.15],
            [Math.PI, 9.45, 3.2, 1.3, 0.2], [Math.PI, 8.75, 2.8, 1.25, 0.2], [Math.PI, 7.95, 2.3, 1.15, 0.2], [Math.PI, 7.15, 1.8, 1.0, 0.2]]) {
            spike('buzz', phi, y, len, 0.26, w, { up: 2.6, back, side: [1, 0, 0], sink: 0.3, seg: 6, sq: 2.6, profile: [0.98, 0.86, 0.45] });
        }
    }
    // Pigtails: one each side behind the ear, tied, hanging to the shoulders.
    const nape = headPx([0, 2.4, -3.6]);
    b.part('hairBack', 'head', headPx([0, 6.2, -4.4]), { show: { hair: [1, 4, 14, 15, 19, 20, 23, 28] } });
    b.part('pigtails', 'hairBack', headPx([0, 6.0, -3.6]), { show: { hair: 14 } });
    for (const [, sx] of SIDES) {
        tail([[3.0 * sx, 6.6, -3.0, 0.62, 0.62], [3.55 * sx, 6.25, -3.45, 0.66, 0.66], [3.75 * sx, 6.05, -3.6, 0.55, 0.55], [3.9 * sx, 5.75, -3.75, 0.55, 0.55],
            [4.25 * sx, 4.9, -3.95, 0.85, 0.75], [4.4 * sx, 3.0, -3.8, 0.85, 0.72], [4.3 * sx, 1.0, -3.4, 0.6, 0.5], [4.15 * sx, -0.2, -3.1, 0.28, 0.25]],
            { side: [0, 0, 1], seg: 10 });
    }
    // A ponytail, tied at the back of the crown, falling to between the shoulders; a braid, the same
    // but plaited; long hair's length down the back; a mullet's, shorter.
    b.part('ponytail', 'hairBack', headPx([0, 6.2, -4.4]), { show: { hair: 4 } });
    tail([[0, 7.0, -3.9, 0.75, 0.75], [0, 6.85, -4.75, 0.78, 0.78], [0, 6.7, -4.95, 0.62, 0.62], [0, 6.55, -5.2, 0.62, 0.62],
        [0, 5.9, -5.55, 0.98, 0.9], [0, 4.2, -5.6, 1.08, 0.95], [0, 2.2, -5.3, 0.92, 0.8], [0, 0.6, -5.0, 0.5, 0.45]]);
    b.part('braid', 'hairBack', headPx([0, 6.0, -4.4]), { show: { hair: 15 } });
    tail([[0, 6.4, -4.0, 0.8, 0.8], [0, 5.9, -4.6, 0.8, 0.8], [0, 5.0, -4.85, 0.72, 0.62], [0, 3.0, -4.75, 0.68, 0.58], [0, 1.0, -4.45, 0.64, 0.55],
        [0, -1.0, -4.1, 0.58, 0.5], [0, -2.0, -3.95, 0.45, 0.4], [0, -2.2, -3.92, 0.5, 0.45], [0, -2.9, -3.85, 0.42, 0.38]],
        { cap: 0.15, sculpt: (p) => { const y = headUnits(p)[1]; return y < 5.2 && y > -2.0 ? 0.09 * U * Math.abs(Math.sin(y * 2.2)) : 0; } });
    /**
     * Long hair's length down the back, which swings (`hairBack`). It comes out of the bottom of its
     * style's mass with no ledge: as far down as the mass goes it is the mass itself, a hair inside it
     * (its front, which would be over the face and the neck, is painted clear: `BACK_CLEAR` in the
     * painter), and from there it falls on over the back of the neck and the shoulders: `fall`, rows
     * [y px, centre z px, how much of the mass's width, reach forward, reach back]. `sculpt`: waves,
     * ringlets.
     */
    const backSheet = (name, style, show, fall, sculpt = null) => {
        const ring = (y, bone) => { const m = massAt(style, y); return [0, y, m.cz, m.h * 0.985, m.f * 0.985, m.b * 0.985, { sq: m.sq, bone }]; };
        const w = massAt(style, 1.3).h * U * 0.985;
        b.part(name, 'hairBack', [0, nape[1], nape[2]], { show }).loft([
            ...onHead([ring(5.4, 'head'), ring(4.2, 'head'), ring(3.0, 'head'), ring(2.0, 'head'), ring(1.3, ['head', 'hairBack', 0.25])]),
            ...fall.map(([y, z, k, fw, bk], i) => [0, y, z, w * k, fw, bk, { sq: 2.6, ...(i === 0 ? { bone: ['head', 'hairBack', 0.6] } : {}) }]),
        ], { along: DOWN, sq: 2.6, seg: 18, caps: [false, 0.1], density: HEAD_DENSITY, tag: 'lock', sculpt });
    };
    const LONG_FALL = [[22.8, -1.15, 0.98, 1.6, 1.9], [22.0, -1.7, 0.95, 0.9, 1.05], [20.4, -1.95, 0.9, 0.55, 0.62], [19.2, -1.95, 0.84, 0.4, 0.5], [18.4, -1.9, 0.74, 0.25, 0.36]];
    const below = (p, y0) => ease(y0 + 0.3, y0 - 0.6, p[1]);   // how far below the head a point is (px), 0 … 1
    backSheet('hairBackLong', 'long', { hair: [1, 23] }, LONG_FALL);
    // Wavy: waves across it, a few to its length.
    backSheet('hairBackWavy', 'wavy', { hair: 19 }, LONG_FALL, (p) => 0.11 * U * Math.sin(p[1] * 2.3) * below(p, 23.6));
    // Long curls: ringlets — bumps in rows down it.
    backSheet('hairBackCurls', 'curlyLong', { hair: 28 }, LONG_FALL.map(([y, z, k, fw, bk]) => [y, z, k * 1.04, fw, bk + 0.12]),
        (p) => 0.13 * U * Math.sin(p[0] * 5.2) * Math.sin(p[1] * 3.4 + p[0] * 1.3) * below(p, 23.6));
    backSheet('hairBackMullet', 'mullet', { hair: 20 }, [[22.8, -1.2, 0.95, 1.5, 1.8], [22.0, -1.7, 0.9, 0.85, 1.0], [21.4, -1.9, 0.8, 0.5, 0.6]]);
    // Space buns, a top knot.
    for (const [s, sx] of SIDES) knot(`spaceBun${s}`, { hair: 16 }, [2.35 * sx, 9.75, -0.9], 1.15, [0.55 * sx, 0.8, -0.2]);
    knot('topKnot', { hair: 17 }, [0, 10.55, -1.4], 1.05, [0, 1, -0.35]);
    // Locs: ropes of hair hanging round the head from the temples back, past the ears to the shoulders.
    b.part('locs', 'head', headPx([0, 7, -2]), { show: { hair: 26 } });
    for (const phi of [1.05, 1.45, 1.85, 2.25, 2.7, 3.14]) for (const sx of phi === 3.14 ? [1] : [1, -1]) {
        lock('up', [[phi * sx, 7.6, 0.32, 0.32, -0.15], [phi * sx, 6.2, 0.34, 0.34, 0.12], [phi * sx, 4.6, 0.33, 0.33, 0.16]],
            { hang: [[1.8, 0.05, 0.31, 0.31], [3.6, 0.1, 0.29, 0.29], [5.0, 0.1, 0.24, 0.24]], side: [Math.cos(phi), 0, -Math.sin(phi * sx)], seg: 5, sq: 2.0, cap: 0.1 * U });
    }

    // ── Beards and moustaches ────────────────────────────────────────────────
    // Along the jaw from the sideburn round the chin; across the lip. Rows [phi, y, half width (up
    // and down), half thickness, out from the skull]. The mouth is left clear. Stubble is paint.
    const along = (rows, k = 1, t = 1) => [...rows, ...rows.slice(0, -1).reverse().map(([phi, ...r]) => [-phi, ...r])]
        .map(([phi, y, w, th, out]) => [...onSkull(phi, y, 1 + (out - 1) * t), w * k, th * t, th * t]);
    const facial = (name, show, rows, o = {}) => b.part(name, 'head', headPx([0, 1.5, 2]), { show }).loft(onHead(rows),
        { side: [0, 1, 0], seg: 6, sq: o.sq ?? 2.3, caps: o.caps ?? [false, false], density: HEAD_DENSITY, tag: o.tag ?? 'beard' });
    const JAW = [[1.45, 4.5, 0.7, 0.3, 1.03], [1.38, 3.5, 1.0, 0.38, 1.04], [1.22, 2.55, 1.25, 0.44, 1.06], [0.95, 1.7, 1.38, 0.48, 1.07], [0.62, 1.15, 1.25, 0.52, 1.08],
        [0.3, 0.9, 1.1, 0.53, 1.09], [0.0, 0.82, 1.04, 0.54, 1.09]];
    facial('beard', { beard: [2, 7, 8] }, along(JAW));
    facial('boxedBeard', { beard: 3 }, along(JAW, 0.82, 0.6));
    facial('chinStrap', { beard: 5 }, along(JAW.map(([phi, y, w, t, k]) => [phi, y - 0.3, w * 0.3, t * 0.55, k]), 1, 0.55));
    facial('goatee', { beard: 4 }, along([[0.55, 1.55, 0.45, 0.3, 1.05], [0.3, 1.15, 0.65, 0.4, 1.07], [0.0, 0.95, 0.72, 0.44, 1.08]]), { caps: [0.08 * U, 0.08 * U] });
    for (const [s, sx] of SIDES) {
        facial(`chops${s}`, { beard: 6 }, [[1.45, 4.6, 0.55, 0.28, 1.03], [1.4, 3.6, 0.9, 0.36, 1.04], [1.28, 2.6, 1.05, 0.42, 1.06], [1.05, 1.9, 0.75, 0.38, 1.06]]
            .map(([phi, y, w, th, out]) => [...onSkull(phi * sx, y, out), w, th, th]), { caps: [false, 0.1 * U] });
    }
    // A long beard: on from the chin, down over the chest; forked: in two.
    b.part('beardLong', 'head', headPx([0, 0.5, 3]), { show: { beard: 7 } }).loft(onHead([
        [0, 1.2, 3.2, 1.9, 0.8, 0.8], [0, -0.4, 3.75, 1.75, 0.75, 0.75], [0, -2.0, 3.85, 1.4, 0.6, 0.6], [0, -3.4, 3.7, 0.85, 0.42, 0.42], [0, -4.2, 3.55, 0.3, 0.2, 0.2],
    ]), { side: [1, 0, 0], seg: 10, caps: [false, 0.1 * U], density: HEAD_DENSITY, tag: 'beard' });
    for (const [s, sx] of SIDES) {
        b.part(`fork${s}`, 'head', headPx([0.6 * sx, 0, 3]), { show: { beard: 8 } }).loft(onHead([
            [0.55 * sx, 1.1, 3.25, 0.95, 0.7, 0.7], [0.7 * sx, -0.6, 3.75, 0.8, 0.55, 0.55], [0.85 * sx, -2.2, 3.75, 0.55, 0.4, 0.4], [0.95 * sx, -3.4, 3.6, 0.26, 0.2, 0.2],
        ]), { side: [1, 0, 0], seg: 8, caps: [false, 0.08 * U], density: HEAD_DENSITY, tag: 'beard' });
    }
    // Moustaches (tag 'tache': they move with the mouth).
    const TACHES = [
        null,
        [[0.62, 2.0, 0.12, 0.12, 1.0], [0.46, 2.3, 0.26, 0.22, 1.025], [0.23, 2.5, 0.36, 0.3, 1.05], [0.0, 2.55, 0.38, 0.32, 1.06]],                         // classic
        [[0.82, 3.05, 0.06, 0.06, 1.0], [0.74, 2.62, 0.1, 0.1, 1.01], [0.6, 2.3, 0.18, 0.16, 1.02], [0.4, 2.4, 0.26, 0.22, 1.035], [0.18, 2.52, 0.3, 0.26, 1.05], [0.0, 2.55, 0.3, 0.26, 1.055]],   // handlebar
        [[0.74, 1.75, 0.2, 0.2, 1.01], [0.58, 2.05, 0.45, 0.32, 1.04], [0.32, 2.3, 0.58, 0.42, 1.07], [0.0, 2.38, 0.6, 0.44, 1.08]],                        // walrus
        [[0.5, 2.43, 0.05, 0.05, 1.0], [0.3, 2.55, 0.07, 0.07, 1.01], [0.08, 2.58, 0.07, 0.07, 1.015], [0.0, 2.56, 0.04, 0.05, 1.015]],                    // pencil
        [[0.58, 0.95, 0.12, 0.14, 1.04], [0.62, 1.6, 0.15, 0.18, 1.04], [0.58, 2.2, 0.2, 0.22, 1.03], [0.4, 2.4, 0.3, 0.26, 1.045], [0.0, 2.55, 0.34, 0.3, 1.06]],   // horseshoe
        [[0.6, 2.05, 0.2, 0.18, 1.02], [0.44, 2.3, 0.4, 0.3, 1.04], [0.2, 2.5, 0.48, 0.38, 1.06], [0.0, 2.55, 0.5, 0.4, 1.065]],                           // chevron
        [[0.5, 2.3, 0.07, 0.07, 1.01], [0.3, 2.47, 0.12, 0.11, 1.025], [0.0, 2.55, 0.14, 0.12, 1.035]],                                                     // Fu Manchu (and its ends, below)
        [[0.8, 3.45, 0.03, 0.03, 1.0], [0.72, 3.0, 0.06, 0.06, 1.0], [0.55, 2.55, 0.12, 0.1, 1.015], [0.3, 2.5, 0.14, 0.13, 1.03], [0.0, 2.55, 0.15, 0.13, 1.035]],   // curled
    ];
    TACHES.forEach((rows, n) => { if (rows) facial(`tache${n}`, { moustache: n }, along(rows), { sq: 2.2, caps: [0.08 * U, 0.08 * U], tag: 'tache' }); });
    for (const [s, sx] of SIDES) {
        b.part(`manchu${s}`, 'head', headPx([0.6 * sx, 1, 3]), { show: { moustache: 7 } }).loft(onHead([
            [...onSkull(0.5 * sx, 2.3, 1.02), 0.07, 0.07], [...onSkull(0.6 * sx, 1.6, 1.08), 0.06, 0.06], [0.6 * 3.4 * sx, 0.0, 3.7, 0.05, 0.05], [0.6 * 3.3 * sx, -1.8, 3.6, 0.03, 0.03],
        ]), { side: [1, 0, 0], seg: 5, caps: [false, 0.04 * U], density: HEAD_DENSITY, tag: 'tache' });
    }

    // ── Hats ─────────────────────────────────────────────────────────────────
    // Each is snug over the fullest hair worn under a hat (the hair is a flatter mass under any of them).
    const snug = (y, out) => {
        const s = skullAt(y), q = massAt('bobHat', y), r = (a, c) => Math.max(a, c + 0.32) + out;
        return [0, y, s.cz, r(q.h, s.h), r(q.f, s.f), r(q.b, s.b), { sq: s.sq }];
    };
    const grow = (row, k, y = row[1], cz = row[2]) => [0, y, cz, row[3] + k, row[4] + k, row[5] + k, { sq: row[6].sq }];
    const hat = (name, n, pivot = [0, 9, 0], rot) => b.part(name, 'head', headPx(pivot), { show: { hat: n }, rot });
    /**
     * A ring cut in level slices whose profile turns back on itself — out along a brim and back
     * under it, up a collar and down its fold: a loft a run, each going only down or only up (one
     * cut in level slices that went back up would face in there).
     */
    const levels = (rows, opts) => {
        let start = 0;
        const run = (r) => b.loft(r, { ...opts, along: r[r.length - 1][1] < r[0][1] ? DOWN : UP });
        for (let i = 1; i + 1 < rows.length; i++) {
            const a = Math.sign(rows[i][1] - rows[i - 1][1]), c = Math.sign(rows[i + 1][1] - rows[i][1]);
            if (a && c && a !== c) { run(rows.slice(start, i + 1)); start = i; }
        }
        run(rows.slice(start));
    };
    const crown = (rows, o = {}) => b.loft(onHead(rows), { along: DOWN, seg: o.seg ?? 20, caps: o.caps ?? [0.3 * U, false], density: HAT_DENSITY, tag: 'hat', sculpt: o.sculpt ?? null, smooth: o.smooth });
    /** A brim round a crown's row: `w` wide, its edge `lift` higher (or lower), its underside a little in. */
    const brim = (base, w, lift = 0, o = {}) => {
        const y = base[1], mid = o.mid ?? lift / 2;
        levels(onHead([grow(base, -0.02, y + 0.22), grow(base, w * 0.5, y + 0.12 + mid), grow(base, w, y + lift), grow(base, w + 0.05, y - 0.2 + lift),
            grow(base, w * 0.5, y - 0.12 + mid), grow(base, -0.06, y - 0.04)]),
            { sq: 2.4, seg: o.seg ?? 20, smooth: o.smooth ?? lift !== 0, density: HAT_DENSITY, tag: 'hatBrim' });
    };
    // 1 — a brimmed straw hat, worn down on the head, the brim a little over the brow.
    hat('strawHat', 1);
    crown([[0, 11.0, -0.05, 3.15, 3.45, 3.6], [0, 10.6, -0.05, 4.25, 4.6, 4.85], [0, 7.6, -0.05, 4.62, 4.95, 5.15]], { caps: [0.25 * U, false] });
    b.loft(onHead([[0, 7.8, -0.05, 4.62, 4.95, 5.15], [0, 7.6, -0.05, 7.3, 7.6, 7.7], [0, 7.38, -0.05, 7.35, 7.65, 7.75], [0, 7.34, -0.05, 4.57, 4.9, 5.1]]),
        { along: DOWN, sq: 2.4, seg: 20, smooth: false, density: HAT_DENSITY, tag: 'hatBrim' });
    // 2 — a cap: snug over the crown, a peak in front; 20 — the same, worn backwards.
    const capRows = (back) => [snug(10.0, 0.16), snug(9.75, 0.2), snug(9.3, 0.2), snug(8.3, 0.19), snug(7.35, 0.12), snug(7.2, 0.0)]
        .map(r => back ? [0, r[1], -r[2], r[3], r[5], r[4], r[6]] : r);
    const peak = () => b.loft(onHead([[0, 7.5, skullAt(7.5).f - 0.4, 3.4, 0.14, 0.14], [0, 7.42, skullAt(7.5).f + 1.2, 3.25, 0.13, 0.13], [0, 7.2, skullAt(7.5).f + 2.5, 2.7, 0.12, 0.12]]),
        { along: FWD, sq: 3.5, seg: 12, caps: [false, 0.3 * U], density: HAT_DENSITY, tag: 'hatBrim' });
    hat('cap', 2);
    crown(capRows(false), { caps: [0.45 * U, false] });
    peak();
    hat('capBack', 20, [0, 9, 0], [0, 180, 0]);
    crown(capRows(true), { caps: [0.45 * U, false] });
    peak();
    // 3 — a knitted beanie, its edge turned up.
    hat('beanie', 3);
    crown([snug(10.02, 0.3), snug(9.75, 0.3), snug(9.3, 0.3), snug(8.4, 0.28), snug(7.75, 0.28), snug(7.68, 0.52), snug(6.95, 0.52), snug(6.85, 0.15)], { caps: [0.55 * U, false] });
    // 4 — a top hat: a tall crown, a little wider at the top, a curled brim.
    hat('topHat', 4);
    { const s = snug(7.55, 0.18); crown([grow(s, 0.12, 13.1), grow(s, 0.15, 12.9), grow(s, 0.05, 10.0), grow(s, 0, 8.0), s], { caps: [0.1 * U, false], seg: 20 }); brim(s, 1.55, 0.25, { mid: -0.05 }); }
    // 5 — a cowboy hat: a creased crown, a broad brim turned up at its edge.
    hat('cowboyHat', 5);
    { const s = snug(7.5, 0.2);
      crown([grow(s, -0.9, 11.35), grow(s, -0.2, 11.0), grow(s, 0.05, 9.5), grow(s, 0, 8.0), s], { caps: [0.2 * U, false],
          sculpt: (p) => { const [x, y] = headUnits(p); return -0.55 * U * ease(10.2, 11.2, y) * bump(x / 1.1, 0); } });
      brim(s, 2.7, 0.75, { mid: -0.12 }); }
    // 6 — a wizard's hat: a tall cone, its tip bent back, a broad brim.
    hat('wizardHat', 6);
    { const s = snug(7.55, 0.2);
      b.loft(onHead([[0, 18.2, -2.6, 0.05, 0.05, 0.05], [0, 17.2, -2.0, 0.45, 0.45, 0.45], [0, 15.4, -1.0, 1.15, 1.2, 1.2], [0, 13.0, -0.35, 2.1, 2.2, 2.2],
          grow(s, -1.0, 10.6), grow(s, -0.2, 8.8), s]), { along: DOWN, seg: 20, density: HAT_DENSITY, tag: 'hat' });
      brim(s, 2.6, 0.1); }
    // 7 — a crown: a band of gold, its top cut into points (paint), its inside too.
    hat('crown', 7);
    { const s = snug(7.45, 0.26);
      levels(onHead([grow(s, 0.04, 9.85), grow(s, 0.04, 7.55), grow(s, 0, 7.45), grow(s, -0.14, 7.5), grow(s, -0.14, 9.8)]),
          { sq: 2.6, seg: 24, smooth: false, density: HEAD_DENSITY, tag: 'hat' }); }
    // 8 — a beret, worn tilted: a wide soft disc on a snug band, a little stalk on top.
    hat('beret', 8, [0, 9.5, 0], [6, 0, -14]);
    { const s = snug(7.7, 0.12);
      b.loft(onHead([[0, 10.75, -0.6, 2.4, 2.4, 2.4], [0, 10.55, -0.6, 4.4, 4.6, 4.8], [0, 9.9, -0.5, 5.2, 5.5, 5.7], [0, 9.2, -0.4, 4.7, 5.0, 5.2], grow(s, 0.1, 8.1), s]),
          { along: DOWN, seg: 20, caps: [0.3 * U, false], density: HAT_DENSITY, tag: 'hat' });
      b.loft(onHead([[0, 10.6, -0.6, 0.18, 0.18], [0, 11.4, -0.6, 0.12, 0.12]]), { along: UP, seg: 6, caps: [false, 0.06 * U], density: HAT_DENSITY, tag: 'hat' }); }
    // 9 — a bowler: a round dome, a short brim curled up.
    hat('bowler', 9);
    { const s = snug(7.55, 0.22); crown([[0, 11.55, s[2], 1.6, 1.7, 1.8], [0, 11.2, s[2], 3.3, 3.5, 3.6], grow(s, 0.1, 10.0), grow(s, 0.04, 8.6), s], { caps: [0.25 * U, false] }); brim(s, 0.95, 0.45, { mid: 0.0 }); }
    // 10 — a bucket hat: a soft crown, its brim sloping down all round.
    hat('bucketHat', 10);
    { const s = snug(7.45, 0.18); crown([grow(s, -0.7, 10.75), grow(s, -0.1, 10.45), grow(s, 0.05, 8.6), s], { caps: [0.3 * U, false] }); brim(s, 1.6, -0.95, { mid: -0.42 }); }
    // 11 — a headband across the forehead.
    hat('headband', 11);
    { const s = snug(7.65, 0.04); b.loft(onHead([grow(s, 0, 8.05), grow(s, 0.14, 7.98), grow(s, 0.14, 7.32), grow(s, 0, 7.25)]), { along: DOWN, seg: 22, density: HAT_DENSITY, tag: 'hat' }); }
    // 12 — a bandana tied over the head, its knot and ends behind.
    hat('bandana', 12);
    crown([snug(10.0, 0.14), snug(9.6, 0.14), snug(8.6, 0.14), snug(7.6, 0.12), snug(7.2, 0.0)], { caps: [0.4 * U, false] });
    for (const sx of [1, -1]) {
        b.loft(onHead([[0.2 * sx, 7.6, -4.95, 0.35, 0.3, 0.3], [0.7 * sx, 7.0, -5.4, 0.42, 0.14, 0.14], [1.0 * sx, 5.9, -5.45, 0.35, 0.1, 0.1], [1.1 * sx, 5.0, -5.3, 0.15, 0.08, 0.08]]),
            { side: [1, 0, 0.3 * sx], seg: 6, caps: [false, 0.05 * U], density: HAT_DENSITY, tag: 'hat' });
    }
    b.blob(headPx([0, 7.55, -5.05]), [0.9 * U, 0.8 * U, 0.8 * U], { round: 0.38 * U, density: HAT_DENSITY, tag: 'hat' });
    // 13 — a chef's hat: a band, and a tall puff gathered in pleats.
    hat('chefHat', 13);
    { const s = snug(7.45, 0.18); crown([[0, 14.6, 0, 3.8, 3.9, 3.9], [0, 14.1, 0, 5.5, 5.7, 5.7], [0, 12.4, 0, 6.1, 6.3, 6.3], [0, 10.2, 0, 5.4, 5.6, 5.6], grow(s, 0.1, 9.1), grow(s, 0.08, 8.6), s],
        { caps: [0.45 * U, false], sculpt: (p) => { const [x, y, z] = headUnits(p); return y > 8.9 ? 0.18 * U * Math.cos(Math.atan2(x, z) * 9) * ease(8.9, 9.6, y) : 0; } }); }
    // 14 — a horned helmet: a dome with a rim, and a horn each side.
    hat('vikingHelmet', 14);
    { const s = snug(7.45, 0.28);
      crown([[0, 11.35, s[2], 1.5, 1.6, 1.6], [0, 11.0, s[2], 3.3, 3.5, 3.6], grow(s, 0.08, 9.7), s], { caps: [0.2 * U, false] });
      b.loft(onHead([grow(s, 0.0, 8.0), grow(s, 0.16, 7.95), grow(s, 0.16, 7.35), grow(s, 0, 7.3)]), { along: DOWN, seg: 20, density: HAT_DENSITY, tag: 'hatBrim' });
      for (const sx of [1, -1]) {
          b.loft(onHead([[4.0 * sx, 9.0, 0.2, 0.8, 0.8], [5.3 * sx, 9.6, 0.35, 0.68, 0.68], [6.4 * sx, 11.0, 0.5, 0.5, 0.5], [6.8 * sx, 12.8, 0.55, 0.3, 0.3], [6.6 * sx, 14.0, 0.5, 0.08, 0.08]]),
              { side: [0, 0, 1], seg: 10, caps: [false, 0.05 * U], density: HAT_DENSITY, tag: 'horn' });
      } }
    // 15 — a party hat: a little cone on the crown, tipped, a pompom on top.
    hat('partyHat', 15, [0, 10, 0], [-4, 0, 12]);
    b.loft(onHead([[0, 15.4, -0.4, 0.06, 0.06], [0, 13.6, -0.4, 0.75, 0.75], [0, 11.6, -0.4, 1.6, 1.6], [0, 9.9, -0.4, 2.3, 2.3]]),
        { along: DOWN, seg: 16, caps: [false, true], density: HAT_DENSITY, tag: 'hat' });
    b.blob(headPx([0, 15.45, -0.4]), [1.1 * U, 1.1 * U, 1.1 * U], { round: 0.55 * U, density: HAT_DENSITY, tag: 'pompom' });
    // 16 — a flat cap: low, sloping forward to a short peak.
    hat('flatCap', 16);
    { const s = snug(7.45, 0.16);
      crown([[0, 9.75, 0.6, 3.4, 3.9, 3.0], [0, 9.55, 0.55, 4.45, 4.95, 4.15], [0, 8.9, 0.35, 4.7, 5.1, 4.65], grow(s, 0.12, 8.0), s], { caps: [0.12 * U, false] });
      b.loft(onHead([[0, 7.65, skullAt(7.6).f - 0.2, 3.5, 0.12, 0.12], [0, 7.45, skullAt(7.6).f + 0.9, 3.35, 0.11, 0.11], [0, 7.25, skullAt(7.6).f + 1.6, 2.9, 0.1, 0.1]]),
          { along: FWD, sq: 3.5, seg: 12, caps: [false, 0.25 * U], density: HAT_DENSITY, tag: 'hatBrim' }); }
    // 17 — a sun hat: a soft crown, a wide floppy brim.
    hat('sunHat', 17);
    { const s = snug(7.5, 0.18);
      crown([grow(s, -1.0, 10.6), grow(s, -0.15, 10.3), grow(s, 0.05, 8.6), s], { caps: [0.3 * U, false] });
      levels(onHead([grow(s, -0.02, 7.72), grow(s, 1.6, 7.25), grow(s, 3.1, 6.3), grow(s, 3.15, 6.1), grow(s, 1.6, 7.02), grow(s, -0.06, 7.46)]),
          { sq: 2.4, seg: 22, density: HAT_DENSITY, tag: 'hatBrim' }); }
    // 18 — a hard hat: a dome with a ridge down the middle, a short brim, longer in front.
    hat('hardHat', 18);
    { const s = snug(7.6, 0.32);
      crown([[0, 11.55, s[2], 1.5, 1.6, 1.6], [0, 11.15, s[2], 3.4, 3.6, 3.7], grow(s, 0.1, 9.8), s], { caps: [0.2 * U, false],
          sculpt: (p) => { const [x, y] = headUnits(p); return 0.22 * U * bump(x / 0.45, 0) * ease(9.0, 10.5, y); } });
      levels(onHead([grow(s, -0.02, 7.85), grow(s, 0.55, 7.7), grow(s, 0.6, 7.45), grow(s, -0.06, 7.5)]), { sq: 2.6, seg: 20, smooth: false, density: HAT_DENSITY, tag: 'hatBrim' });
      b.loft(onHead([[0, 7.75, s[4] - 0.3, 3.2, 0.12, 0.12], [0, 7.6, s[4] + 1.3, 2.8, 0.1, 0.1]]), { along: FWD, sq: 3.5, seg: 12, caps: [false, 0.15 * U], density: HAT_DENSITY, tag: 'hatBrim' }); }
    // 19 — a graduation cap: a snug cap, a flat square board on it, a tassel.
    hat('mortarboard', 19);
    crown([snug(10.0, 0.14), snug(9.5, 0.16), snug(8.4, 0.16), snug(7.4, 0.1), snug(7.25, 0)], { caps: [0.35 * U, false] });
    b.box(headPx([-5.3, 10.25, -5.3]), [10.6 * U, 0.35 * U, 10.6 * U], { round: [0.08 * U, 0.08 * U, 0.08 * U], density: HAT_DENSITY, tag: 'board' });
    b.loft(onHead([[0, 10.8, 0, 0.25, 0.25], [2.5, 10.75, 2.5, 0.08, 0.08], [4.6, 10.7, 4.6, 0.08, 0.08], [4.9, 9.6, 4.9, 0.1, 0.1], [4.95, 8.2, 4.95, 0.28, 0.28]]),
        { side: [0, 1, 0], seg: 5, caps: [0.08 * U, 0.1 * U], density: HAT_DENSITY, tag: 'tassel' });
    // 21 — a crown of flowers: a slim wreath, flowers along it.
    hat('flowerCrown', 21);
    { const s = snug(8.2, 0.18);
      b.loft(onHead([grow(s, 0, 8.4), grow(s, 0.22, 8.33), grow(s, 0.22, 7.95), grow(s, 0, 7.9)]), { along: DOWN, seg: 24, density: HAT_DENSITY, tag: 'hat' });
      for (let i = 0; i < 9; i++) {
          const phi = -1.9 + i * 3.8 / 8, p = onMass('bobHat', phi, 8.15, 0.55), n = [Math.sin(phi), 0.25, Math.cos(phi)];
          b.blob(headPx([p[0] + n[0] * 0.05, p[1] + 0.05, p[2] + n[2] * 0.05]), [0.95 * U, 0.75 * U, 0.95 * U], { round: 0.38 * U, density: HEAD_DENSITY, tag: 'flower' });
      } }
    // 22, 23 — a band over the head, and a rabbit's long ears or a cat's pointed ones on it.
    const overBand = () => {
        const R = massAt('underHat', 6.5).h + 0.3, top = massTop('underHat') + 0.2;
        const st = [];
        for (let i = 0; i <= 8; i++) { const a = -Math.PI / 2 + i * Math.PI / 8; st.push([Math.sin(a) * R, 5.4 + Math.cos(a) * (top - 5.4), -0.6, 0.24, 0.14]); }
        b.loft(onHead(st), { side: [0, 0, 1], seg: 8, sq: 3, caps: [0.06 * U, 0.06 * U], density: HAT_DENSITY, tag: 'hat' });
    };
    hat('bunnyEars', 22);
    overBand();
    for (const sx of [1, -1]) {
        b.loft(onHead([[1.5 * sx, 9.9, -0.6, 0.75, 0.32], [1.8 * sx, 11.5, -0.6, 1.05, 0.36], [2.15 * sx, 14.2, -0.75, 1.1, 0.34], [2.4 * sx, 16.3, -0.9, 0.75, 0.28], [2.5 * sx, 17.3, -0.95, 0.2, 0.1]]),
            { side: [0, 0, 1], seg: 10, caps: [false, 0.08 * U], density: HAT_DENSITY, tag: 'animalEar' });
    }
    hat('catEars', 23);
    overBand();
    for (const sx of [1, -1]) {
        b.loft(onHead([[2.2 * sx, 9.25, -0.6, 1.25, 0.35], [2.45 * sx, 10.4, -0.6, 0.95, 0.3], [2.7 * sx, 11.6, -0.65, 0.42, 0.2], [2.8 * sx, 12.2, -0.68, 0.06, 0.06]]),
            { side: [0, 0, 1], seg: 8, sq: 2.6, caps: [false, 0.04 * U], density: HAT_DENSITY, tag: 'animalEar' });
    }

    // ── Glasses and masks ────────────────────────────────────────────────────
    // A shell round the face at the eyes, drawn on (cut out) for each pair: rims, lenses, a
    // bridge, the arms back to the ears, a mask's band. It clears the nose. And another, lower,
    // for a mask over the nose and mouth. Both follow the face as the build reshapes it, and the
    // glasses sit where the eyes are (tag 'specs').
    const shell = (name, show, ys, off, clear, tag, density) => b.part(name, 'head', headPx([0, 4.5, 2]), { show }).loft(onHead(ys.map((y) => {
        const s = skullAt(y); return [0, y, s.cz, s.h + off, s.f + off, s.b * 0.35, { sq: s.sq }];
    })), { along: DOWN, seg: 30, density, tag,
          sculpt: (p) => { const [x, y] = headUnits(p); return Math.max(0, noseProud(y) * 1.45 + clear - off) * U * bump(x / 0.8, 0); } });
    shell('specs', { glasses: except(L.glasses, [0, 15, 16, 18]) }, [6.2, 5.75, 5.2, 4.65, 4.15, 3.75], 0.34, 0.14, 'specs', 20);
    shell('faceMask', { glasses: [15, 16] }, [4.7, 4.2, 3.6, 3.0, 2.4, 1.8, 1.2, 0.65, 0.2], 0.24, 0.16, 'mask', 12);
    b.part('clownNose', 'head', headPx([0, 3.33, 4]), { show: { glasses: 18 } });
    b.blob(headPx([0, 3.33, faceAt(0, 3.33)[0] + 0.5]), [1.5 * U, 1.5 * U, 1.5 * U], { round: 0.75 * U, density: HEAD_DENSITY, tag: 'noseBall' });
    void TEMPLES;

    // ── Arms and hands ───────────────────────────────────────────────────────
    for (const [s, sx] of SIDES) {
        // An arm: one skin from the shoulder to the wrist, turning at the shoulder and the
        // elbow. [x, y, z, half depth, half width]. Its top is buried in the trunk and goes
        // mostly with it, so the arm grows out of the body.
        const arm = `arm${s}`, fore = `fore${s}`, hand = `hand${s}`, fingers = `fingers${s}`;
        b.part(arm, 'torso', [3.1 * sx, 20.75, -0.15]);
        b.part(fore, arm, [3.38 * sx, Y.elbow, -0.3]);
        b.part(hand, fore, [3.65 * sx, Y.wrist, 0.02]);
        b.part(fingers, hand, [3.7 * sx, Y.knuckle, 0.15]);
        b.on(arm).loft(sided(sx, [
            [2.15, 21.15, -0.15, 0.55, 0.38, { bone: ['torso', arm, 0.1] }],
            [2.75, 20.9, -0.15, 0.84, 0.62, { bone: ['torso', arm, 0.35] }],
            [3.08, 20.55, -0.15, 0.92, 0.8, { bone: ['torso', arm, 0.65] }],
            [3.22, 20.05, -0.16, 0.88, 0.8, { bone: ['torso', arm, 0.85] }],
            [3.32, 19.0, -0.2, 0.8, 0.75],
            [3.36, 17.7, -0.26, 0.72, 0.68],
            [3.38, Y.elbow, -0.3, 0.66, 0.64, { bone: [arm, fore, 0.5] }],
            [3.43, 15.6, -0.24, 0.7, 0.66, { bone: fore }],
            [3.53, 14.2, -0.1, 0.6, 0.55, { bone: fore }],
            [3.62, 13.25, 0.0, 0.48, 0.42, { bone: [fore, hand, 0.5] }],
            [3.65, 12.8, 0.02, 0.5, 0.38, { bone: hand }],
        ]), { along: DOWN, side: [0, 0, 1], seg: 10, caps: [0.12, false], tag: 'arm' });
        // A hand: a palm turned to the thigh, four fingers that close together from the
        // knuckles — the middle one longest, the little one shortest — and a thumb forward of them.
        b.on(hand).loft(sided(sx, [
            [3.65, 13.0, 0.04, 0.5, 0.36],
            [3.67, 12.5, 0.1, 0.66, 0.4],
            [3.7, 12.05, 0.14, 0.7, 0.37],
            [3.7, 11.75, 0.15, 0.66, 0.33, { bone: [hand, fingers, 0.3] }],
        ]), { along: DOWN, side: [0, 0, 1], seg: 10, sq: 2.8, caps: [false, 0.1], tag: 'palm' });
        // [z across the hand, where the tip is, half width]: forefinger, middle, ring, little.
        for (const [z, tip, w] of [[0.6, 10.78, 0.16], [0.26, 10.62, 0.165], [-0.07, 10.72, 0.158], [-0.37, 10.98, 0.142]]) {
            b.on(fingers).loft(sided(sx, [
                [3.7, 12.0, z * 0.9 + 0.02, w, 0.2, { bone: [hand, fingers, 0.5] }],
                [3.7, 11.6, z, w, 0.21],
                [3.67, (11.6 + tip) / 2, z * 1.02, w * 0.95, 0.19],
                [3.62, tip + 0.12, z * 1.04, w * 0.85, 0.165],
            ]), { along: DOWN, side: [0, 0, 1], seg: 6, sq: 2.3, caps: [false, 0.1], tag: 'finger' });
        }
        b.on(hand).loft(sided(sx, [
            [3.58, 12.65, 0.5, 0.23, 0.24],
            [3.53, 12.2, 0.78, 0.22, 0.22],
            [3.5, 11.82, 0.88, 0.17, 0.18],
        ]), { side: [0, 0, 1], seg: 6, caps: [false, 0.14], tag: 'finger' });

        // ── Legs and feet ────────────────────────────────────────────────────
        // A leg: from inside the hip to the ankle, turning at the hip and the knee; the
        // foot turns at the ankle. [x, y, z, half width, to the front, to the back].
        const leg = `leg${s}`, shin = `shin${s}`, foot = `foot${s}`;
        b.part(leg, 'hips', [1.4 * sx, Y.hip, 0.05]);
        b.part(shin, leg, [1.45 * sx, Y.knee, 0.15]);
        b.part(foot, shin, [1.46 * sx, Y.ankle, -0.1]);
        // Its top is wholly inside the hips, so no edge of it can show: the thigh comes out of
        // them at the groin in front, at the side of the hip, and under the seat behind.
        b.on(leg).loft(sided(sx, [
            [1.15, 16.2, -0.05, 0.95, 1.0, 1.0, { sq: 2.2, bone: 'hips' }],
            [1.3, 15.0, 0.0, 1.18, 1.22, 1.28, { sq: 2.45, bone: 'hips' }],
            [1.4, 13.9, 0.05, 1.32, 1.42, 1.38, { sq: 2.45, bone: ['hips', leg, 0.45] }],
            [1.43, 12.5, 0.1, 1.28, 1.3, 1.25, { sq: 2.2 }],
            [1.45, 10.5, 0.14, 1.14, 1.15, 1.05],
            [1.45, 8.6, 0.16, 0.98, 1.0, 0.9],
            [1.45, 7.75, 0.16, 0.94, 0.99, 0.88],
            [1.45, Y.knee, 0.16, 0.92, 0.98, 0.88, { bone: [leg, shin, 0.5] }],
            [1.45, 6.55, 0.12, 0.91, 0.93, 0.94, { bone: shin }],
            [1.45, 6.0, 0.08, 0.9, 0.9, 0.98, { bone: shin }],
            [1.46, 4.6, 0.0, 0.86, 0.8, 1.0, { bone: shin }],
            [1.46, 3.0, -0.06, 0.68, 0.66, 0.7, { bone: shin }],
            [1.46, 1.8, -0.1, 0.58, 0.58, 0.58, { bone: [shin, foot, 0.5] }],
            [1.46, 1.1, -0.1, 0.6, 0.62, 0.6, { bone: foot }],
        ]), { along: DOWN, seg: 12, tag: 'leg',
              // A kneecap.
              sculpt: (p) => p[2] < 0.3 ? 0 : 0.13 * bump((Math.abs(p[0]) - 1.45) / 0.5, (p[1] - 7.3) / 0.6) * Math.min(1, (p[2] - 0.3) / 0.5) });
        // A shoe, rounded: a flat tread, a heel, a full round toe that turns up a little off
        // the ground (which also keeps it out of the ground as the foot rolls: MobAnim's
        // `ball`). [x, y, z, half width, up, down].
        b.on(foot).loft(sided(sx, [
            [1.46, 0.75, -1.15, 0.55, 0.45, 0.75],
            [1.46, 0.95, -0.75, 0.68, 0.7, 0.95],
            [1.46, 1.0, 0.0, 0.74, 0.85, 1.0],
            [1.48, 0.8, 0.9, 0.8, 0.6, 0.8],
            [1.5, 0.62, 1.7, 0.8, 0.46, 0.62],
            [1.5, 0.58, 2.35, 0.7, 0.4, 0.5],
            [1.5, 0.55, 2.7, 0.48, 0.3, 0.36],
        ]), { along: FWD, sq: 2.8, seg: 8, caps: [0.15, 0.2], tag: 'shoe' });
    }

    // ── Clothes that are shapes ──────────────────────────────────────────────
    // Which coats leave a garment's edges under them in view.
    const OPEN = [0, 14], BARE_ARMS = [0, 8, 12, 14], SHORT_COAT = except(L.outer, [...LONG_OUTER, 12]);
    // Skirts hang from the hips, and each side goes with the leg under it — more the
    // further down and the further round from the middle — so a stride swings the cloth
    // instead of coming through it.
    const cloth = (bone, share) => (u) => {
        const k = share * clamp01(Math.abs(u) / 0.2);
        return ['hips', `${bone}${u > 0 ? 'L' : 'R'}`, k];
    };
    const skirt = (name, show, rows, out = 0) => b.part(name, 'hips', [0, 16.2, 0], { show }).loft(rows.map(([y, w, f, bk, bone]) =>
        [0, y, 0, w + out, f + out, bk + out, bone ? { bone } : {}]), { along: DOWN, sq: 2.5, seg: 16, density: 12, tag: 'skirt' });
    const SKIRT_TOP = [[16.95, 2.4, 1.46, 1.32, trunkBone(16.95)], [16.45, 2.68, 1.62, 1.62, trunkBone(16.45)], [15.9, 2.88, 1.72, 1.82], [14.6, 3.16, 1.86, 2.12]];
    // A tunic's skirt, to mid thigh — over any skirt there is under it.
    skirt('tunic', { top: 3, outer: SHORT_COAT }, [...SKIRT_TOP, [12.6, 3.42, 2.02, 2.24, cloth('leg', 0.4)], [10.9, 3.56, 2.14, 2.32, cloth('leg', 0.6)]], 0.12);
    // A skirt, to below the knee; a long one, to the calf; a kilt, to the knee; a short one.
    skirt('skirt', { bottom: 2 }, [...SKIRT_TOP, [11.9, 3.46, 2.18, 2.34, cloth('leg', 0.5)], [8.4, 3.72, 2.5, 2.66, cloth('leg', 0.92)], [6.1, 3.88, 2.7, 2.86, cloth('shin', 0.95)]]);
    skirt('longSkirt', { bottom: 3 }, [...SKIRT_TOP, [12.0, 3.44, 2.14, 2.28, cloth('leg', 0.5)], [8.4, 3.72, 2.46, 2.5, cloth('leg', 0.85)], [5.4, 3.95, 2.72, 2.72, cloth('shin', 0.9)], [3.6, 4.05, 2.85, 2.85, cloth('shin', 0.92)]]);
    skirt('kilt', { bottom: 10 }, [...SKIRT_TOP, [11.9, 3.48, 2.2, 2.36, cloth('leg', 0.5)], [9.0, 3.68, 2.42, 2.58, cloth('leg', 0.9)], [7.9, 3.74, 2.5, 2.66, cloth('leg', 0.95)]]);
    skirt('miniSkirt', { bottom: 11 }, [...SKIRT_TOP, [12.6, 3.38, 2.06, 2.26, cloth('leg', 0.5)], [11.5, 3.48, 2.16, 2.36, cloth('leg', 0.7)]]);
    // Coats to the knee and further: over every skirt there is under them.
    const coat = (name, show, hem, flare = 0.06) => {
        const rows = [[16.5, 2.78, 1.8, 1.74, trunkBone(16.5)], [15.6, 3.02, 1.94, 1.98, trunkBone(15.6)], [14.4, 3.34, 2.04, 2.36], [12.6, 3.6, 2.24, 2.5, cloth('leg', 0.35)]];
        for (const y of [10.6, 8.4, 6.0, 3.6]) if (y > hem + 0.4) rows.push([y, 3.6 + (12.6 - y) * flare, 2.28 + (12.6 - y) * flare * 1.1, 2.52 + (12.6 - y) * flare, y > 7 ? cloth('leg', 0.75) : cloth('shin', 0.85)]);
        rows.push([hem, 3.62 + (12.6 - hem) * flare, 2.3 + (12.6 - hem) * flare * 1.1, 2.54 + (12.6 - hem) * flare, hem > 7 ? cloth('leg', 0.8) : cloth('shin', 0.9)]);
        skirt(name, show, rows, 0.1);
    };
    coat('trenchSkirt', { outer: 4 }, 7.6, 0.08);
    coat('raincoatSkirt', { outer: 10 }, 9.0, 0.07);
    coat('labCoatSkirt', { outer: 11 }, 8.0, 0.05);
    coat('robeSkirt', { outer: 13 }, 1.4, 0.07);
    skirt('blazerTails', { outer: 7 }, [[16.2, 2.85, 1.86, 1.78, trunkBone(16.2)], [15.2, 3.1, 1.96, 2.08], [14.2, 3.36, 2.04, 2.4], [13.5, 3.42, 2.08, 2.44, cloth('leg', 0.3)]]);
    // A poncho: from the neck out over the shoulders and the arms, to the hips.
    b.part('poncho', 'torso', [0, 18, 0], { show: { outer: 12 } }).loft([
        [0, 21.95, -0.3, 1.35, 1.2, 1.25, { bone: 'torso' }], [0, 21.5, -0.25, 3.0, 1.85, 1.85], [0, 20.4, -0.15, 4.45, 2.45, 2.3],
        [0, 18.2, -0.1, 4.95, 2.7, 2.5], [0, 16.2, -0.05, 4.95, 2.75, 2.55, { bone: trunkBone(16.2) }], [0, 15.6, -0.05, 4.9, 2.7, 2.5, { bone: trunkBone(15.6) }],
    ], { along: DOWN, sq: 2.4, seg: 20, density: 12, tag: 'skirt' });

    // Belts and waistbands, a jumper's ribbed hem, a sash.
    band('belt', 'hips', { top: 3, outer: OPEN }, 16.55, 17.1, 0.12);
    // A belt through the trousers or shorts when what is worn above is tucked into them.
    band('trouserBelt', 'hips', { bottom: [0, 1, 5, 7, 8], top: [1, 4, 5, 12, 13], outer: OPEN }, 15.5, 15.95, 0.1);
    band('waistband', 'hips', { bottom: [2, 3, 10, 11], outer: OPEN }, 16.65, 17.15, 0.08);
    band('hem', 'hips', { top: [2, 10], outer: OPEN }, 15.0, 15.7, 0.1);
    band('wrapSash', 'hips', { top: 15, outer: OPEN }, 16.45, 17.0, 0.12);
    band('bomberBand', 'hips', { outer: [1, 9] }, 14.75, 15.35, 0.14);
    band('robeSash', 'hips', { outer: 13 }, 16.35, 17.0, 0.16);
    // Collars: a jumper's and a turtleneck's roll; a shirt's; a coat's, turned down; a puffer's, high.
    b.part('rollCollar', 'torso', [0, 22.0, -0.3], { show: { top: [2, 11] } }).loft([
        [0, 21.55, -0.3, 1.18, 1.14, 1.1, { bone: 'torso' }],
        [0, 22.0, -0.3, 1.35, 1.3, 1.3, { bone: ['torso', 'head', 0.2] }],
        [0, 22.45, -0.28, 1.25, 1.2, 1.2, { bone: ['torso', 'head', 0.3] }],
        [0, 22.55, -0.27, 1.1, 1.06, 1.06, { bone: ['torso', 'head', 0.3] }],
    ], { along: UP, seg: 14, tag: 'band' });
    b.part('shirtCollar', 'torso', [0, 21.8, -0.3], { show: { top: [1, 4, 6, 12, 13] } }).loft([
        [0, 21.45, -0.31, 1.18, 1.14, 1.1, { bone: 'torso' }],
        [0, 21.75, -0.3, 1.22, 1.16, 1.2, { bone: ['torso', 'head', 0.15] }],
        [0, 22.15, -0.29, 1.12, 1.08, 1.1, { bone: ['torso', 'head', 0.25] }],
        [0, 22.22, -0.29, 0.98, 0.95, 0.97, { bone: ['torso', 'head', 0.25] }],
    ], { along: UP, seg: 14, tag: 'band' });
    b.part('coatCollar', 'torso', [0, 21.7, -0.3], { show: { outer: [2, 3, 4, 7, 10, 11] } });
    levels([
        [0, 21.3, -0.33, 1.32, 1.25, 1.24, { bone: 'torso' }],
        [0, 22.25, -0.33, 1.42, 1.32, 1.38, { bone: ['torso', 'head', 0.2] }],
        [0, 22.15, -0.34, 1.68, 1.55, 1.66, { bone: ['torso', 'head', 0.15] }],
        [0, 21.45, -0.34, 1.86, 1.7, 1.86, { bone: 'torso' }],
    ], { seg: 18, smooth: false, tag: 'band' });
    b.part('pufferCollar', 'torso', [0, 22.0, -0.3], { show: { outer: [8, 9] } }).loft([
        [0, 21.3, -0.32, 1.4, 1.35, 1.35, { bone: 'torso' }],
        [0, 21.9, -0.32, 1.62, 1.55, 1.55, { bone: ['torso', 'head', 0.2] }],
        [0, 22.65, -0.3, 1.5, 1.42, 1.45, { bone: ['torso', 'head', 0.3] }],
        [0, 22.75, -0.3, 1.25, 1.2, 1.22, { bone: ['torso', 'head', 0.3] }],
    ], { along: UP, seg: 16, tag: 'band' });
    // A hood, down on the back of the neck: a hoodie's (when no coat's own is over it), a zip
    // hoodie's, a raincoat's, a cloak's.
    const hood = (name, show) => b.part(name, 'torso', [0, 21.6, -1.6], { show }).loft([
        [0, 23.35, -1.45, 1.45, 0.45, 0.55, { bone: ['torso', 'head', 0.25] }],
        [0, 22.7, -1.6, 2.05, 0.55, 0.78], [0, 21.75, -1.75, 2.25, 0.5, 0.8], [0, 20.8, -1.72, 1.95, 0.4, 0.62], [0, 20.1, -1.55, 1.25, 0.25, 0.32],
    ], { along: DOWN, sq: 2.3, seg: 14, caps: [0.2, 0.12], tag: 'band' });
    hood('hood', { top: 10, outer: except(L.outer, [5, 10, 4, 11, 13, 12]), back: [0, 1, 4, 5, 6, 7, 8, 9, 10, 11] });
    hood('coatHood', { outer: [5, 10] });
    // Cuffs: a jumper's and a hoodie's ribbed ones, a bomber's; gloves' and gauntlets'.
    for (const [s, sx] of SIDES) {
        const fore = `fore${s}`, hand = `hand${s}`, shin = `shin${s}`;
        const cuff = (name, show, rows) => b.part(`${name}${s}`, fore, [3.6 * sx, 13.6, 0], { show }).loft(sided(sx, rows), { along: DOWN, side: [0, 0, 1], seg: 10, tag: 'cuff' });
        cuff('cuff', { top: [2, 10], outer: BARE_ARMS }, [
            [3.57, 14.15, -0.07, 0.62, 0.56, { bone: fore }], [3.58, 14.08, -0.06, 0.7, 0.64, { bone: fore }],
            [3.63, 13.35, 0.0, 0.6, 0.52, { bone: [fore, hand, 0.4] }], [3.64, 13.28, 0.01, 0.5, 0.42, { bone: [fore, hand, 0.5] }],
        ]);
        cuff('coatCuff', { outer: [1, 9] }, [
            [3.57, 14.2, -0.07, 0.66, 0.6, { bone: fore }], [3.58, 14.12, -0.06, 0.76, 0.7, { bone: fore }],
            [3.63, 13.3, 0.0, 0.64, 0.56, { bone: [fore, hand, 0.4] }], [3.64, 13.22, 0.01, 0.52, 0.44, { bone: [fore, hand, 0.5] }],
        ]);
        cuff('gloveCuff', { gloves: [1, 6] }, [
            [3.6, 13.85, -0.04, 0.5, 0.44, { bone: [fore, hand, 0.3] }], [3.61, 13.78, -0.03, 0.66, 0.6, { bone: [fore, hand, 0.35] }],
            [3.64, 13.15, 0.02, 0.6, 0.52, { bone: hand }], [3.65, 13.08, 0.02, 0.5, 0.42, { bone: hand }],
        ]);
        cuff('gauntlet', { gloves: 7 }, [
            [3.56, 14.7, -0.08, 0.6, 0.55, { bone: fore }], [3.56, 14.62, -0.08, 0.9, 0.85, { bone: fore }],
            [3.63, 13.2, 0.01, 0.62, 0.55, { bone: [fore, hand, 0.5] }], [3.64, 13.12, 0.01, 0.5, 0.42, { bone: hand }],
        ]);
        // Turn-ups on the overalls' legs; joggers gathered at the ankle.
        b.part(`turnup${s}`, shin, [1.46 * sx, 2.3, -0.1], { show: { bottom: 4 } }).loft(sided(sx, [
            [1.46, 2.85, -0.07, 0.72, 0.7, 0.74], [1.46, 2.78, -0.07, 0.82, 0.8, 0.84], [1.46, 2.12, -0.09, 0.78, 0.77, 0.79], [1.46, 2.05, -0.09, 0.66, 0.65, 0.67],
        ]), { along: DOWN, seg: 10, tag: 'turnup' });
        b.part(`ankleCuff${s}`, shin, [1.46 * sx, 2.0, -0.1], { show: { bottom: 6, shoes: except(L.shoes, [0, 4, 5, 6]) } }).loft(sided(sx, [
            [1.46, 2.55, -0.07, 0.68, 0.66, 0.7], [1.46, 2.5, -0.07, 0.74, 0.72, 0.76], [1.46, 1.75, -0.1, 0.66, 0.66, 0.66], [1.46, 1.7, -0.1, 0.58, 0.58, 0.58],
        ]), { along: DOWN, seg: 10, tag: 'turnup' });
    }

    // ── At the neck ──────────────────────────────────────────────────────────
    // A bow tie at the collar; a scarf round the neck, one end hanging in front; a choker; a lei
    // of flowers; a pendant's or a medal's disc; a neckerchief's knot. A tie, beads and pearls are paint.
    b.part('bowTie', 'torso', [0, 21.2, 1.2], { show: { neck: 2 } });
    for (const sx of [1, -1]) b.box([sx > 0 ? 0.12 : -0.92, 20.85, 1.05], [0.8, 0.62, 0.32], { round: [0.12, 0.2, 0.12], taper: ['x', sx > 0 ? 0.5 : 1, sx > 0 ? 1 : 0.5], density: 16, tag: 'band' });
    b.blob([0, 21.16, 1.22], [0.3, 0.36, 0.34], { round: 0.12, density: 16, tag: 'band' });
    b.part('scarf', 'torso', [0, 21.8, 0], { show: { neck: 3 } }).loft([
        [0, 21.25, -0.3, 1.62, 1.5, 1.6, { bone: 'torso' }], [0, 21.75, -0.3, 1.8, 1.68, 1.78, { bone: 'torso' }],
        [0, 22.4, -0.3, 1.62, 1.52, 1.6, { bone: ['torso', 'head', 0.25] }], [0, 22.65, -0.3, 1.25, 1.18, 1.2, { bone: ['torso', 'head', 0.3] }],
    ], { along: UP, sq: 2.4, seg: 16, tag: 'band' });
    b.loft([[0.75, 21.75, 1.15, 0.5, 0.22], [0.9, 20.8, 1.72, 0.58, 0.18], [0.95, 19.2, 1.98, 0.6, 0.16], [0.98, 17.6, 1.92, 0.58, 0.15], [1.0, 17.2, 1.9, 0.56, 0.15]],
        { side: [1, 0, 0], seg: 8, sq: 3, caps: [false, 0.05], tag: 'band' });
    b.part('choker', 'torso', [0, 22.1, 0], { show: { neck: 7 } }).loft([
        [0, 22.3, -0.3, 1.08, 1.03, 1.0, { bone: ['torso', 'head', 0.25] }], [0, 22.25, -0.3, 1.16, 1.11, 1.08, { bone: ['torso', 'head', 0.25] }],
        [0, 21.95, -0.3, 1.18, 1.13, 1.11, { bone: ['torso', 'head', 0.2] }], [0, 21.9, -0.3, 1.1, 1.05, 1.02, { bone: ['torso', 'head', 0.2] }],
    ], { along: UP, seg: 14, tag: 'neckRing' });
    b.part('lei', 'torso', [0, 21, 0], { show: { neck: 9 } });
    {
        const st = [];
        for (let i = 0; i <= 16; i++) { const a = i / 16 * 2 * Math.PI; st.push([Math.sin(a) * 1.95, 21.15 - 0.55 * (0.5 + 0.5 * Math.cos(a)), -0.25 + Math.cos(a) * 1.6, 0.36, 0.3]); }
        b.loft(st, { side: [0, 1, 0], seg: 6, tag: 'band', sculpt: (p) => 0.14 * Math.abs(Math.sin(Math.atan2(p[0], p[2] + 0.25) * 9)) });
    }
    b.part('pendant', 'torso', [0, 19.5, 1.5], { show: { neck: [5, 8] } });
    b.box([-0.4, 19.0, 1.48], [0.8, 0.9, 0.16], { round: [0.4, 0.45, 0.06], density: 16, tag: 'band' });
    b.part('kerchiefKnot', 'torso', [0, 21.2, 1.0], { show: { neck: 6 } });
    b.blob([0, 21.15, 1.25], [0.55, 0.5, 0.42], { round: 0.2, density: 16, tag: 'band' });

    // ── On the back ──────────────────────────────────────────────────────────
    // A backpack; a cape and a long cloak (with its hood); a quiver of arrows; wings — a fairy's,
    // an angel's, a bat's (thin, cut out in paint); a satchel at the hip on a strap across the
    // chest; a guitar; a sword; a jetpack; a turtle's shell. They are moved back with the trunk.
    b.part('backpack', 'torso', [0, 18, -2.2], { show: { back: 1 } });
    b.box([-1.75, 15.9, -3.35], [3.5, 4.7, 1.95], { round: [0.55, 0.55, 0.55], density: 12, tag: 'back' });
    b.box([-1.45, 16.3, -3.62], [2.9, 1.9, 0.5], { round: [0.25, 0.25, 0.2], density: 12, tag: 'back' });
    b.box([-1.6, 19.4, -3.4], [3.2, 1.5, 1.3], { round: [0.45, 0.4, 0.4], density: 12, tag: 'back' });
    const cape = (name, show, hem) => {
        const rows = [[21.55, -1.05, 2.35, 0.3, 0.25, 'torso'], [20.6, -1.62, 2.85, 0.16, 0.16, 'torso'], [18.8, -1.7, 3.0, 0.15, 0.15, 'torso'], [16.6, -1.65, 3.05, 0.14, 0.14, trunkBone(16.6)],
            [14.6, -2.05, 3.2, 0.14, 0.14, 'hips'], [12.0, -2.35, 3.45, 0.13, 0.13, 'hips'], [9.0, -2.6, 3.7, 0.12, 0.12, 'hips'], [6.0, -2.8, 3.95, 0.12, 0.12, 'hips'], [3.0, -2.95, 4.15, 0.12, 0.12, 'hips']];
        const st = rows.filter(r => r[0] > hem + 0.6);
        const last = between(rows.map(r => r.slice(0, 5)), hem);
        st.push([...last, rows.find(r => r[0] <= hem)?.[5] ?? 'hips']);
        b.part(name, 'torso', [0, 18, -1.8], { show }).loft(st.map(([y, z, w, f, bk, bone]) => [0, y, z, w, f, bk, { bone }]),
            { along: DOWN, sq: 2.2, seg: 18, density: 10, tag: 'cape' });
    };
    cape('cape', { back: 2 }, 12.6);
    cape('cloak', { back: 3 }, 3.6);
    hood('cloakHood', { back: 3, outer: except(L.outer, [5, 10]) });
    b.part('quiver', 'torso', [0, 18, -2], { show: { back: 4 } });
    b.loft([[1.55, 22.6, -2.05, 0.55, 0.55], [0.9, 20.6, -2.2, 0.55, 0.55], [-0.4, 16.8, -2.15, 0.48, 0.48]], { side: [0, 0, 1], seg: 10, caps: [false, 0.2], tag: 'back' });
    for (const [dx, dz, up] of [[0, 0, 1.6], [0.25, 0.18, 1.4], [-0.2, 0.15, 1.75], [0.12, -0.2, 1.5]]) {
        b.loft([[1.5 + dx, 22.2, -2.05 + dz, 0.06, 0.06], [1.5 + dx + 0.35 * up, 22.2 + up, -2.05 + dz, 0.06, 0.06]], { side: [0, 0, 1], seg: 4, caps: [false, 0.03], tag: 'back' });
        b.box([1.38 + dx + 0.35 * up, 22.0 + up, -2.07 + dz], [0.3, 0.6, 0.04], { faces: ['pz', 'nz'], density: 12, tag: 'fletch' });
    }
    const wing = (name, show, pivot, rot, lay) => {
        b.part(name, 'torso', pivot, { show, rot });
        for (const [x0, y0, w, h] of lay) b.box([pivot[0] + x0, pivot[1] + y0, pivot[2] - 0.03], [w, h, 0.06], { faces: ['pz', 'nz'], density: 8, tag: 'wing' });
    };
    for (const [s, sx] of SIDES) {
        const side = (lay) => lay.map(([x0, y0, w, h]) => [sx > 0 ? x0 : -x0 - w, y0, w, h]);
        wing(`fairyWing${s}`, { back: 5 }, [0.45 * sx, 19.4, -1.75], [0, 30 * sx, 16 * sx], side([[0, -0.4, 5.4, 7.2], [0, -4.4, 4.0, 4.3]]));
        wing(`angelWing${s}`, { back: 6 }, [0.55 * sx, 20.2, -1.8], [0, 36 * sx, 12 * sx], side([[0, -6.4, 7.2, 10.6]]));
        wing(`batWing${s}`, { back: 7 }, [0.5 * sx, 19.8, -1.75], [0, 34 * sx, 12 * sx], side([[0, -3.6, 7.0, 6.6]]));
    }
    b.part('satchel', 'torso', [2.6, 14.6, 0.4], { show: { back: 8 } });
    b.box([2.45, 13.2, -1.25], [0.95, 2.8, 2.9], { round: [0.3, 0.45, 0.45], density: 12, tag: 'satchel' });
    b.box([2.85, 14.6, -1.3], [0.62, 1.55, 3.0], { round: [0.15, 0.3, 0.3], density: 12, tag: 'satchel' });
    b.part('guitar', 'torso', [0, 17.5, -2.4], { show: { back: 9 }, rot: [0, 0, -32] });
    b.box([-2.3, 13.6, -2.75], [4.6, 3.6, 0.9], { round: [1.7, 1.7, 0.3], density: 12, tag: 'back' });
    b.box([-1.8, 16.6, -2.75], [3.6, 2.9, 0.9], { round: [1.35, 1.35, 0.3], density: 12, tag: 'back' });
    b.box([-0.32, 19.2, -2.62], [0.64, 5.2, 0.42], { round: [0.12, 0.1, 0.12], density: 12, tag: 'back' });
    b.box([-0.45, 24.2, -2.66], [0.9, 1.2, 0.48], { round: [0.15, 0.15, 0.12], density: 12, tag: 'back' });
    b.part('sword', 'torso', [0, 18, -2.0], { show: { back: 10 }, rot: [0, 0, 28] });
    b.box([-0.42, 12.2, -2.2], [0.84, 8.6, 0.5], { round: [0.25, 0.3, 0.2], density: 12, tag: 'back' });
    b.box([-1.2, 20.75, -2.25], [2.4, 0.42, 0.6], { round: [0.15, 0.15, 0.15], density: 12, tag: 'back' });
    b.box([-0.22, 21.15, -2.15], [0.44, 2.2, 0.44], { round: [0.18, 0.1, 0.18], density: 12, tag: 'back' });
    b.blob([0, 23.5, -1.93], [0.7, 0.7, 0.7], { round: 0.34, density: 12, tag: 'back' });
    b.part('jetpack', 'torso', [0, 18, -2.3], { show: { back: 11 } });
    b.box([-1.0, 16.4, -2.75], [2.0, 3.6, 1.4], { round: [0.35, 0.35, 0.35], density: 12, tag: 'back' });
    for (const sx of [1, -1]) {
        b.loft([[1.5 * sx, 20.8, -2.85, 0.85, 0.85], [1.5 * sx, 20.2, -2.85, 0.95, 0.95], [1.5 * sx, 16.4, -2.85, 0.95, 0.95], [1.5 * sx, 15.7, -2.85, 0.7, 0.7]],
            { along: DOWN, seg: 12, caps: [0.45, false], tag: 'back' });
        b.loft([[1.5 * sx, 15.8, -2.85, 0.55, 0.55], [1.5 * sx, 14.7, -2.85, 0.8, 0.8], [1.5 * sx, 14.6, -2.85, 0.62, 0.62]], { along: DOWN, seg: 12, caps: [false, 0.05], tag: 'nozzle' });
    }
    b.part('shell', 'torso', [0, 17.5, -2], { show: { back: 12 } });
    b.loft([[0, 21.2, -1.3, 1.6, 0.4, 0.2], [0, 20.4, -1.75, 3.0, 0.95, 0.3], [0, 18.6, -1.85, 3.4, 1.35, 0.3], [0, 16.4, -1.85, 3.3, 1.3, 0.3], [0, 14.4, -2.0, 2.8, 1.0, 0.3], [0, 13.6, -1.95, 1.8, 0.45, 0.25]],
        { along: DOWN, seg: 18, sq: 2.3, caps: [0.1, 0.1], tag: 'back',
          sculpt: (p) => -0.05 * Math.abs(Math.sin(p[0] * 1.6)) * Math.abs(Math.sin((p[1] - 13.6) * 1.1)) });

    const m = b.done();
    m.only = QUIDDLE_ONLY;
    m.smooth = true;   // its textures are filtered (MobModels): a painted figure, not texel art
    // The parts on the head (by index): a look's `head` grows them about the top of the neck.
    m.headParts = new Set();
    m.parts.forEach((p, i) => { if (p.name === 'head' || (p.parent >= 0 && m.headParts.has(p.parent))) m.headParts.add(i); });
    m.build = (v) => quiddleBuild(v, m);
    m.upgrade = upgradeQuiddleLook;
    m.random = randomQuiddleLook;
    m.allLayers = quiddleFiles;
    m.lazyLayers = true;   // MobModels fetches a layer when a look first wants it: there are hundreds
    m.faceTexels = () => faceTexels(m);
    return m;
}

/**
 * Where the face is drawn (QuiddleFace, by MobModels): every texel of the
 * skull that faces forward, by where it is in the skull's side patch (`ij`:
 * i, j a texel), with four points across it in head units — worked out once.
 * `rect` is the box round them in the patch, `aa` a texel in head units. A
 * look's texture has the patch wherever it has put it (MobModels).
 */
function faceTexels(m) {
    if (m._faceTexels) return m._faceTexels;
    const pt = [], aa = 1 / (FACE.density * QUIDDLE_HEAD.unit);
    const skull = m.shapes.find(s => s.tag === 'skull'), side = skull.patches.find(p => p.kind === 'side');
    const ij = [], pts = [];
    let x0 = side.w, y0 = side.h, x1 = 0, y1 = 0;
    for (let j = 0; j < side.h; j++) for (let i = 0; i < side.w; i++) {
        surfacePoint(m, skull, side, (i + 0.5) / side.w, (j + 0.5) / side.h, pt);
        const c = headUnits(pt);
        if (c[2] < 0.3 || c[1] < -0.6 || c[1] > 8.9) continue;
        ij.push(i, j);
        x0 = Math.min(x0, i); y0 = Math.min(y0, j); x1 = Math.max(x1, i); y1 = Math.max(y1, j);
        for (let s = 0; s < 4; s++) {
            surfacePoint(m, skull, side, (i + 0.25 + 0.5 * (s & 1)) / side.w, (j + 0.25 + 0.5 * (s >> 1)) / side.h, pt);
            const q = headUnits(pt);
            pts.push(q[0], q[1], q[2]);
        }
    }
    return (m._faceTexels = { patch: side, rect: [x0, y0, x1 - x0 + 1, y1 - y0 + 1], aa, ij: Int32Array.from(ij), pts: Float32Array.from(pts) });
}
