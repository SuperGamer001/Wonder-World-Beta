/**
 * QuiddleModel — the shapes of a Quiddle: the people of Wonder World, and the
 * player. A carved and painted figure about four and a half heads tall: a big
 * round head with the face drawn on its front (QuiddleFace), a plain smooth
 * body on a person's joints, hands with fingers, rounded shoes — and
 * everything a look can wear (QuiddleLooks).
 *
 * Built with engine/MobShapes.js like the animals (MobModelDefs.js), but a
 * Quiddle comes in so many looks that most of what makes one look differ from
 * another is not shapes of its own but the one model with its vertices moved:
 * a look's **build** (`quiddleBuild`). Its body is widened and its limbs
 * thickened; clothes stand off it by their cut; its face is reshaped (face
 * shape, nose, ears, where the eyes are); and its hair is one mass, which
 * takes the shape of each style. Texels never move, so everything painted on
 * the model fits every build. What a build cannot make — a brim, a skirt, a
 * ponytail, wings — is a shape shown only for the choices it belongs to.
 *
 * Pure data (no Three.js, no DOM). Everything is in pixels, 16 to a block;
 * +Y up, +Z the way it faces, +X its left; feet on y = 0. **Changing a shape
 * moves its texels: repaint (`npm run mobtex`).**
 */

import { Builder, loftKnots, loftSidePoint, surfacePoint } from './MobShapes.js';
import {
    QUIDDLE_LOOKS, QUIDDLE_ONLY, quiddleLayers, quiddleFiles, upgradeQuiddleLook, randomQuiddleLook,
    SLEEVED_OUTER, LONG_OUTER, HAIR_STYLES, hairMassOf,
} from './QuiddleLooks.js';
import { FACE, faceLayout } from './QuiddleFace.js';

/** Stations for one side of the body: x times `sx` (1 the left, −1 the right). */
const sided = (sx, list) => list.map(([x, ...rest]) => [x * sx, ...rest]);
const SIDES = [['L', 1], ['R', -1]];
const FWD = [0, 0, 1], DOWN = [0, -1, 0], UP = [0, 1, 0];
const clamp01 = (x) => x < 0 ? 0 : x > 1 ? 1 : x;
/** 0 below a, 1 above b, eased between (a may be the greater: then it falls). */
const ease = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
/** Smooth bump: 1 at the middle, 0 at a distance of 1 (in units of its radii), zero slope at both. */
const bump = (dx, dy) => { const r = dx * dx + dy * dy; return r >= 1 ? 0 : (1 - r) * (1 - r); };
const range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);
const except = (n, list) => range(0, n).filter(i => !list.includes(i));

/**
 * Where the joints and edges of the body are, px above the ground, for a
 * Quiddle of middling height: a person's figure, stretched a little in the
 * legs, under a big head — about four and a half heads tall. The body's shapes
 * below are drawn to it and the painters cut the clothes to it.
 */
export const QUIDDLE_Y = {
    ankle: 1.3, knee: 7.1, crotch: 13.0, hip: 13.9, waist: 16.7, chest: 19.0, armpit: 19.9,
    shoulder: 21.2, neck: 21.7, chin: 22.6,
    elbow: 16.6, wrist: 12.9, knuckle: 11.8, tip: 10.45,
};

/**
 * The head is laid out in a measure of its own: ten units from the chin (0) to
 * the crown (10), x to its left and z forward from its middle. A unit is
 * `unit` px, and the chin stands at `at`. Everything on the head — skull, face,
 * ears, hair, hats — is in these units, and so are the painters, so the head
 * can be resized here without touching them (and a look's `head` scales it
 * again: quiddleBuild).
 */
export const QUIDDLE_HEAD = { at: [0, 22.6, 0.2], unit: 0.62 };
export const headPx = (p) => [QUIDDLE_HEAD.at[0] + p[0] * QUIDDLE_HEAD.unit, QUIDDLE_HEAD.at[1] + p[1] * QUIDDLE_HEAD.unit, QUIDDLE_HEAD.at[2] + p[2] * QUIDDLE_HEAD.unit];
export const headUnits = (p) => [(p[0] - QUIDDLE_HEAD.at[0]) / QUIDDLE_HEAD.unit, (p[1] - QUIDDLE_HEAD.at[1]) / QUIDDLE_HEAD.unit, (p[2] - QUIDDLE_HEAD.at[2]) / QUIDDLE_HEAD.unit];
/** Stations of something on the head, from units to px: the point and every radius. */
const onHead = (list) => list.map((s) => {
    const n = s.filter(v => typeof v === 'number'), rest = s.filter(v => typeof v !== 'number');
    return [...headPx(n.slice(0, 3)), ...n.slice(3).map(v => v * QUIDDLE_HEAD.unit), ...rest];
});

/** The face, in head units (QuiddleFace: where the eyes, brows, nose, mouth and ears are). */
export const QUIDDLE_FACE = FACE;
/** Texels to a px: on the body and what is worn on it (the clothes are painted on it, and must stay sharp up
 * close: in the Character screen a px is thirty pixels of the screen); on the rest of the head — hair, ears, nose —
 * and on hats. (The body was 4, which a jumper filled 75 texels across.) */
const BODY_DENSITY = 16, HEAD_DENSITY = 12, HAT_DENSITY = 12;

/**
 * The skull, crown to chin, in head units: [y, centre z, reach to the front,
 * reach to the back, half width, squareness]. A big round cranium, widest at
 * the temples, nearly as deep as it is tall; a face gently curved across, its
 * forehead leaning back; a jaw that narrows from the cheekbones to a rounded
 * chin, and rises behind toward the ear. What a slice cannot say — the brow,
 * cheekbones, the mouth and the chin — is `skullSculpt`. Hair and hats are
 * laid on this table (`onSkull`), so they follow the head.
 */
const SKULL = [
    [9.88, 0.0, 1.6, 1.75, 1.5, 2.2],
    [9.6, 0.0, 2.75, 2.95, 2.5, 2.4],
    [9.15, 0.0, 3.55, 3.85, 3.25, 2.6],
    [8.5, 0.0, 4.0, 4.3, 3.7, 2.75],
    [7.6, 0.0, 4.2, 4.5, 3.98, 2.85],
    [6.7, 0.0, 4.28, 4.52, 4.08, 2.9],
    [6.15, 0.0, 4.32, 4.48, 4.08, 2.9],
    [5.6, 0.0, 4.32, 4.4, 4.07, 2.9],
    [5.0, 0.0, 4.32, 4.25, 4.03, 2.88],
    [4.4, 0.0, 4.32, 4.05, 3.97, 2.85],
    [3.8, 0.01, 4.3, 3.8, 3.86, 2.8],
    [3.2, 0.03, 4.26, 3.5, 3.68, 2.75],
    [2.6, 0.05, 4.18, 3.15, 3.42, 2.7],
    [2.0, 0.08, 4.06, 2.75, 3.08, 2.6],
    [1.4, 0.11, 3.9, 2.25, 2.62, 2.5],
    [0.9, 0.14, 3.72, 1.75, 2.12, 2.4],
    [0.5, 0.16, 3.42, 1.3, 1.62, 2.3],
    [0.2, 0.18, 2.9, 0.85, 1.05, 2.2],
];
const CROWN_DOME = 0.12;   // the crown's cap rises this far above the top row: the head is 10 tall
/**
 * The forms of the face the slices cannot say, head units out (+) or in from
 * the bare skull at (x, y, z): a brow over the eyes, the bridge of the nose set
 * in under it, cheekbones, the mouth a little forward, a groove under the lower
 * lip and a rounded chin, the temples a little hollow.
 */
export const skullSculpt = (x, y, z) => {
    if (z < 0.5) return 0;
    const ax = Math.abs(x), front = Math.min(1, (z - 0.5) / 1.5);
    const d = 0.16 * bump((ax - 1.55) / 1.65, (y - 6.0) / 0.55)          // the brow
            - 0.07 * bump(ax / 0.6, (y - 5.15) / 0.5)                     // the bridge of the nose, under it
            + 0.12 * bump((ax - 2.55) / 1.0, (y - 3.85) / 0.75)           // cheekbones
            + 0.07 * bump((ax - 1.75) / 0.9, (y - 2.55) / 0.7)            // the cheeks over a smile
            + 0.11 * bump(ax / 1.35, (y - 2.3) / 0.8)                     // the mouth
            - 0.05 * bump(ax / 0.9, (y - 1.45) / 0.3)                     // under the lower lip
            + 0.14 * bump(ax / 1.05, (y - 0.85) / 0.55)                   // the chin
            - 0.1 * bump((ax - 3.75) / 0.7, (y - 6.6) / 1.0);             // the temples
    return d * front;
};
/** Linear in a table of rows [y, …] that runs from high to low. */
const between = (table, y) => {
    if (y >= table[0][0]) return table[0];
    for (let i = 1; i < table.length; i++) {
        if (y >= table[i][0]) {
            const a = table[i - 1], b = table[i], t = (y - a[0]) / (b[0] - a[0]);
            return a.map((v, k) => v + (b[k] - v) * t);
        }
    }
    return table[table.length - 1];
};
/** The skull at height y: centre, reach front, back and to the side, squareness. */
const skullAt = (y) => {
    const top = SKULL[0];
    if (y > top[0]) {   // the dome of the crown
        const k = Math.sqrt(Math.max(0, 1 - ((y - top[0]) / CROWN_DOME) ** 2));
        return { cz: top[1], f: top[2] * k, b: top[3] * k, h: top[4] * k, sq: top[5] };
    }
    const [, cz, f, b, h, sq] = between(SKULL, y);
    return { cz, f, b, h, sq };
};
/** How far round a section a direction is, for a section of squareness e. */
const superR = (s, c, e) => Math.pow(Math.pow(Math.abs(s), e) + Math.pow(Math.abs(c), e), -1 / e);
/**
 * A point on (or `k` times out from) the bare skull, in head units: `phi`
 * round it from the middle of the face, + toward the model's left, π the back.
 */
export const onSkull = (phi, y, k = 1) => {
    const { cz, f, b, h, sq } = skullAt(y), s = Math.sin(phi), c = Math.cos(phi), r = superR(s, c, sq);
    const x = h * s * r, z = cz + (c >= 0 ? f : b) * c * r, kk = k + skullSculpt(x, y, z) / (Math.hypot(x, z - cz) || 1);
    return [x * kk, y, cz + (z - cz) * kk];
};
/** The way back: the angle round the skull of a point of the head (units). The painters find hairlines with it. */
export const skullPhi = (x, y, z) => {
    const { cz, f, b, h } = skullAt(y), zz = z - cz;
    return Math.atan2(x / Math.max(h, 0.3), zz / Math.max(zz >= 0 ? f : b, 0.3));
};
/** The front of the face at (x, y), units, its forms sculpted: [z, how far it is turned to the side there (radians)]. */
export const faceAt = (x, y) => {
    const z = (u) => {
        const { cz, f, h, sq } = skullAt(y), au = Math.min(Math.abs(u), h * 0.999);
        const bare = cz + f * Math.pow(1 - Math.pow(au / h, sq), 1 / sq);
        return bare + skullSculpt(u, y, bare) * (bare - cz) / (Math.hypot(u, bare - cz) || 1);
    };
    return [z(x), Math.atan2(z(x - 0.05) - z(x + 0.05), 0.1)];
};

// ── Hair ────────────────────────────────────────────────────────────────────

/**
 * Where each head of hair begins, round the head: rows [phi, y] from the middle
 * of the forehead (phi 0) to the nape (π), the same both sides, in head units —
 * the brow is at 5.85, the top of an ear 5.2 and its lobe 3.0, and the ear is at
 * phi 1.55 … 1.85. The painter cuts a style's mass along its line, so where
 * hair stops is said once, here. A line is straight between its rows.
 * (test/mobai.test.mjs holds the limits: nothing in the eyes, the ear clear.)
 */
const SHORT_LINE = [[0, 8.1], [0.5, 7.95], [0.95, 7.5], [1.2, 6.7], [1.38, 5.6], [1.47, 4.9], [1.53, 5.45], [1.87, 5.45], [2.0, 4.2], [2.4, 3.2], [Math.PI, 2.7]];
const LONG_LINE = [[0, 8.4], [0.12, 8.25], [0.5, 7.5], [0.85, 6.5], [1.15, 5.1], [1.35, 3.6], [1.75, 2.5], [2.4, 2.1], [Math.PI, 1.9]];
export const HAIRLINE = {
    // Short and neat: a sideburn to the middle of the ear, clear over the ear, down the nape.
    short:    SHORT_LINE,
    // Cropped close: a little higher all round.
    crop:     [[0, 8.0], [0.6, 7.85], [1.0, 7.35], [1.2, 6.5], [1.38, 5.6], [1.46, 5.1], [1.53, 5.5], [1.87, 5.5], [2.0, 4.3], [2.4, 3.4], [Math.PI, 3.0]],
    // Long, parted in the middle: the forehead open to the crown at the part, the hair falling past the ears.
    long:     LONG_LINE,
    // Drawn back off the face (a bun, a ponytail, braids): the ear clear, gathered behind.
    up:       [[0, 8.0], [0.55, 7.85], [0.95, 7.35], [1.2, 6.4], [1.38, 5.4], [1.46, 4.9], [1.53, 5.5], [1.87, 5.5], [2.0, 4.3], [2.4, 3.3], [Math.PI, 2.9]],
    // A bob: to the jaw all round, over the ears.
    bob:      [[0, 8.3], [0.15, 8.15], [0.5, 7.5], [0.85, 6.4], [1.1, 5.0], [1.3, 2.6], [1.7, 1.7], [2.4, 1.8], [Math.PI, 2.0]],
    // Curly, spiky and messy: a man's line, like short.
    curly:    [[0, 8.0], [0.5, 7.85], [0.95, 7.4], [1.2, 6.6], [1.38, 5.6], [1.47, 5.0], [1.53, 5.45], [1.87, 5.45], [2.0, 4.2], [2.4, 3.2], [Math.PI, 2.7]],
    spiky:    [[0, 8.1], [0.5, 7.95], [0.95, 7.5], [1.2, 6.7], [1.38, 5.6], [1.47, 5.0], [1.53, 5.45], [1.87, 5.45], [2.0, 4.2], [2.4, 3.2], [Math.PI, 2.7]],
    messy:    SHORT_LINE,
    // Shaved close: the crop's line, a little higher still.
    buzz:     [[0, 8.05], [0.6, 7.9], [1.0, 7.4], [1.2, 6.55], [1.38, 5.65], [1.46, 5.15], [1.53, 5.5], [1.87, 5.5], [2.0, 4.35], [2.4, 3.45], [Math.PI, 3.05]],
    // A side part and slicked back: short's line, the forehead a little higher when combed back.
    sleek:    SHORT_LINE,
    slick:    [[0, 8.25], [0.5, 8.05], [0.95, 7.55], [1.2, 6.7], [1.38, 5.6], [1.47, 4.95], [1.53, 5.45], [1.87, 5.45], [2.0, 4.2], [2.4, 3.2], [Math.PI, 2.7]],
    // An afro: round, down over the ears to the lobe — not a cap that stops above them.
    afro:     [[0, 7.9], [0.5, 7.8], [0.95, 7.3], [1.2, 6.2], [1.38, 4.6], [1.55, 3.4], [1.9, 3.0], [2.4, 2.75], [Math.PI, 2.6]],
    // A pixie: short, with longer sideburns before the ear.
    pixie:    [[0, 8.0], [0.5, 7.85], [0.95, 7.35], [1.2, 6.4], [1.38, 5.3], [1.47, 4.6], [1.53, 5.4], [1.87, 5.4], [2.0, 4.0], [2.4, 3.0], [Math.PI, 2.6]],
    wavy:     LONG_LINE,
    curlyLong: LONG_LINE,
    // A mullet: short at the front and over the ears, long at the back.
    mullet:   [[0, 8.1], [0.5, 7.95], [0.95, 7.5], [1.2, 6.7], [1.38, 5.6], [1.47, 4.9], [1.53, 5.45], [1.87, 5.45], [2.0, 3.6], [2.4, 2.4], [Math.PI, 1.9]],
    // A bowl: round, its edge level all the way round above the ears.
    bowl:     [[0, 8.0], [0.6, 7.85], [1.0, 7.3], [1.2, 6.5], [1.38, 5.6], [1.46, 5.3], [1.53, 5.5], [1.87, 5.5], [2.0, 4.4], [2.4, 3.4], [Math.PI, 3.0]],
    // Curtains: parted in the middle, the forehead open there.
    curtains: [[0, 8.5], [0.15, 8.3], [0.5, 7.7], [0.95, 7.2], [1.2, 6.5], [1.38, 5.5], [1.47, 4.9], [1.53, 5.45], [1.87, 5.45], [2.0, 4.1], [2.4, 3.1], [Math.PI, 2.7]],
    // Receding at the temples.
    receding: [[0, 8.75], [0.3, 8.85], [0.55, 8.4], [0.95, 7.5], [1.2, 6.7], [1.38, 5.6], [1.47, 4.9], [1.53, 5.45], [1.87, 5.45], [2.0, 4.2], [2.4, 3.2], [Math.PI, 2.7]],
    // Thinning: hair only round the sides and the back (HAIR_MASS.horseshoe: its top line).
    horseshoe: SHORT_LINE,
    // Under a hat: the hair shows below the hat, at the sides and behind.
    underHat: [[0, 8.5], [0.9, 8.4], [1.25, 6.4], [1.4, 5.0], [1.53, 5.5], [1.87, 5.5], [2.0, 4.2], [2.4, 3.1], [Math.PI, 2.6]],
    longHat:  [[0, 8.5], [0.5, 8.3], [0.85, 6.6], [1.15, 5.1], [1.35, 3.6], [1.75, 2.5], [2.4, 2.1], [Math.PI, 1.9]],
    bobHat:   [[0, 8.5], [0.5, 8.2], [0.85, 6.4], [1.1, 5.0], [1.3, 2.6], [1.7, 1.7], [2.4, 1.8], [Math.PI, 2.0]],
    mulletHat: [[0, 8.5], [0.9, 8.4], [1.25, 6.4], [1.4, 5.0], [1.53, 5.5], [1.87, 5.5], [2.0, 3.6], [2.4, 2.4], [Math.PI, 1.9]],
    // The texels the one mass is drawn on (see HAIR_STYLES): as long as the longest.
    canon:    LONG_LINE,
};
/** The height of a style's hairline at `phi` (either side: the table runs 0 … π). */
export const hairlineAt = (rows, phi) => {
    const a = Math.min(Math.PI, Math.abs(phi));
    for (let i = 1; i < rows.length; i++) {
        if (a <= rows[i][0]) {
            const [p0, y0] = rows[i - 1], [p1, y1] = rows[i];
            return y0 + (y1 - y0) * (a - p0) / ((p1 - p0) || 1);
        }
    }
    return rows[rows.length - 1][1];
};

/**
 * How much hair a style has over the skull, head units: `vol` how far its mass
 * stands off the skull above the ears, `lift` how much higher than the skull's
 * crown it rises, `quiff` how much fuller it is at the front of the top (a
 * fraction of `vol`), `hang` that it falls straight down past the ears and the
 * nape instead of tucking in with the skull (`hangBack`: only behind). Toward
 * each of its hairlines the mass comes down to lie on the skull, so where the
 * painter cuts it there is no ledge. `clumps` how many locks it is gathered
 * into round the head and `groove` how deep between them (a fraction of
 * `vol`) — sculpted, and the painter lays its strands on the same locks
 * (`hairClump`); `curls` bumps it all over instead. `top`: a line above which
 * there is no hair (thinning). `fall`: over how many units it rises to its
 * fullness above a hairline (2.4), and `laid` how much of the way down onto the
 * skull it is laid there (0.85), within `lay` units above it (1.6): an afro is
 * full at once and curls under to meet the head all the way round, so it sits
 * on it rather than over it like a cap. `waves`: ripples across it as it falls.
 */
export const HAIR_MASS = {
    short:    { vol: 0.55, lift: 0.9, quiff: 0.6, clumps: 7, groove: 0.35 },
    crop:     { vol: 0.2, lift: 0.2, quiff: 0.1, clumps: 0, groove: 0 },
    long:     { vol: 0.5, lift: 0.55, quiff: 0.15, hang: true, clumps: 10, groove: 0.4 },
    up:       { vol: 0.28, lift: 0.35, quiff: 0.1, clumps: 12, groove: 0.35 },
    bob:      { vol: 0.55, lift: 0.6, quiff: 0.2, hang: true, clumps: 12, groove: 0.3 },
    curly:    { vol: 1.0, lift: 1.3, quiff: 0.2, clumps: 0, groove: 0, curls: 0.32 },
    spiky:    { vol: 0.3, lift: 0.3, quiff: 0.2, clumps: 0, groove: 0 },
    messy:    { vol: 0.4, lift: 0.45, quiff: 0.2, clumps: 9, groove: 0.3 },
    buzz:     { vol: 0.13, lift: 0.08, quiff: 0, clumps: 0, groove: 0 },
    sleek:    { vol: 0.42, lift: 0.55, quiff: 0.3, clumps: 9, groove: 0.25 },
    slick:    { vol: 0.36, lift: 0.45, quiff: 0.2, clumps: 16, groove: 0.3 },
    afro:     { vol: 1.75, lift: 2.0, quiff: 0.15, clumps: 0, groove: 0, curls: 0.16, fall: 2.2, laid: 1, lay: 1.0 },
    pixie:    { vol: 0.42, lift: 0.6, quiff: 0.4, clumps: 10, groove: 0.35 },
    wavy:     { vol: 0.62, lift: 0.6, quiff: 0.15, hang: true, clumps: 12, groove: 0.3, waves: 0.2 },
    curlyLong: { vol: 0.95, lift: 0.95, quiff: 0.15, hang: true, clumps: 0, groove: 0, curls: 0.28 },
    mullet:   { vol: 0.5, lift: 0.8, quiff: 0.45, hangBack: true, clumps: 9, groove: 0.35 },
    bowl:     { vol: 0.62, lift: 0.5, quiff: 0.05, clumps: 0, groove: 0 },
    curtains: { vol: 0.5, lift: 0.65, quiff: 0.1, clumps: 10, groove: 0.3 },
    receding: { vol: 0.4, lift: 0.45, quiff: 0.15, clumps: 7, groove: 0.3 },
    horseshoe: { vol: 0.3, lift: 0, quiff: 0, clumps: 9, groove: 0.3, top: [[0, 5.0], [0.9, 5.2], [1.3, 7.3], [2.0, 7.6], [Math.PI, 8.1]] },
    underHat: { vol: 0.28, lift: 0, quiff: 0, clumps: 9, groove: 0.35 },
    longHat:  { vol: 0.3, lift: 0, quiff: 0, hang: true, clumps: 10, groove: 0.4 },
    bobHat:   { vol: 0.32, lift: 0, quiff: 0, hang: true, clumps: 12, groove: 0.3 },
    mulletHat: { vol: 0.3, lift: 0, quiff: 0, hangBack: true, clumps: 9, groove: 0.35 },
    canon:    { vol: 1.1, lift: 1.4, quiff: 0.2, hang: true, clumps: 0, groove: 0, laid: 0 },
};
const HANG = 5.6;   // where hair that hangs leaves the skull, units
const MASS_DOME = 9.15;   // above this a mass is a dome over the crown, `lift` higher than the skull's
/** How close a mass may come to the skull, units: more than the flats of its facets sink between their corners. */
const HAIR_CLEAR = 0.12;
/** The mass of a style at height y: centred at `cz`, reaching `f`, `b` and `h` to the front, back and side. */
export const massAt = (style, y) => {
    const m = HAIR_MASS[style], line = HAIRLINE[style];
    if (y > MASS_DOME) {   // the dome of the crown: the mass there, rounded over to its top
        const s = massAt(style, MASS_DOME), k = Math.sqrt(Math.max(0, 1 - ((y - MASS_DOME) / (massTop(style) - MASS_DOME)) ** 2));
        return { cz: s.cz, f: s.f * k, b: s.b * k, h: s.h * k, sq: s.sq };
    }
    // Close to the skull at each hairline, full above it.
    const fall = (at) => 0.2 + 0.8 * clamp01((y - at + 0.3) / (m.fall ?? 2.4)) ** 0.8;
    const hangs = m.hang || m.hangBack;
    const s = skullAt(m.hang ? Math.max(y, HANG) : y), back = skullAt(hangs ? Math.max(y, HANG) : y), front = skullAt(y);
    const full = clamp01((y - 7.3) / 2.3);
    return {
        cz: s.cz - (hangs ? Math.max(0, HANG - y) * 0.08 : 0),
        f: front.f + Math.max(HAIR_CLEAR, m.vol * (1 + m.quiff * full) * fall(hairlineAt(line, 0))),
        b: back.b + Math.max(HAIR_CLEAR, m.vol * (hangs ? 1 : fall(hairlineAt(line, Math.PI)))),
        h: s.h + Math.max(HAIR_CLEAR, m.vol * (m.hang ? 1 : fall(hairlineAt(line, Math.PI / 2)))),
        sq: s.sq,
    };
};
/** A point on a style's mass — `out` units beyond it (negative: under it) — as onSkull finds one on the skull. */
export const onMass = (style, phi, y, out = 0) => {
    const { cz, f, b, h, sq } = massAt(style, y), s = Math.sin(phi), c = Math.cos(phi), r = superR(s, c, sq);
    return [(h + out) * s * r, y, cz + ((c >= 0 ? f : b) + out) * c * r];
};
/** The top of a style's mass. */
export const massTop = (style) => SKULL[0][0] + CROWN_DOME + 0.06 + Math.max(0, HAIR_MASS[style].lift);
/**
 * Where a point of a style's hair is among its locks: 1 along the middle of a
 * lock, 0 in the groove between two (curls: on a curl, between them). The
 * sculpted grooves and the painter's strands both ask this, so they agree.
 */
export const hairClump = (style, phi, y) => {
    const m = HAIR_MASS[style];
    if (m.curls) return 0.5 + 0.5 * Math.sin(phi * 9 + y * 0.9) * Math.sin(y * 2.6 + phi * 2);
    if (!m.clumps) return 1;
    const t = phi * m.clumps / (2 * Math.PI) + 0.5;
    return Math.pow(Math.abs(Math.sin(Math.PI * t)), 0.6);
};
/** A mass's rows, crown to its lowest: every style has as many, so that one patch of texels serves them all. */
const massRows = (style) => {
    const line = HAIRLINE[style], low = Math.min(...line.map(r => r[1])) - 0.1, crown = massTop(style) - MASS_DOME;
    const rows = [0.95, 0.75, 0.45, 0.12].map(k => MASS_DOME + crown * k);
    for (let i = 0; i < 7; i++) rows.push(8.2 + (low + 0.3 - 8.2) * i / 6);
    rows.push(low);
    return rows;
};
/**
 * A style's mass as a loft on the builder's current part: its rows, and near
 * its hairline, all the way round, laid down onto the skull (where the line
 * climbs steeply at the temples the mass stood off the head in a flap);
 * hanging hair keeps its fall behind and at the sides. The grooves between
 * locks are deepest where the mass stands well off the skull, and none at the
 * hairline or the crown; curls bump it all over.
 */
function hairShell(b, style) {
    const U = QUIDDLE_HEAD.unit, m = HAIR_MASS[style], line = HAIRLINE[style];
    const shape = (p) => {
        const [x, y, z] = headUnits(p), phi = skullPhi(x, y, z), at = hairlineAt(line, phi);
        let d = 0;
        const hangs = m.hang ? Math.abs(phi) > 1.1 : m.hangBack ? Math.abs(phi) > 1.9 : false;
        if (y < at + 1.6 && !hangs) {
            const q = massAt(style, y), sk = onSkull(phi, y), mass = onMass(style, phi, y);
            const off = Math.hypot(mass[0], mass[2] - q.cz) - Math.hypot(sk[0], sk[2] - q.cz);
            d -= Math.max(0, off - HAIR_CLEAR - 0.02) * (1 - ease(at - 0.2, at + (m.lay ?? 1.6), y)) * (m.laid ?? 0.85);
        }
        const k = ease(at, at + 1.4, y) * (1 - ease(9.4, 10.2, y) * (m.curls ? 0 : 1));
        if (k > 0 && m.clumps) d -= m.groove * m.vol * (1 - hairClump(style, phi, y)) * k;
        if (k > 0 && m.curls) d += m.curls * m.vol * (hairClump(style, phi, y) - 0.5) * ease(at, at + 1, y);
        if (k > 0 && m.waves) d += m.waves * m.vol * Math.sin((QUIDDLE_HEAD.at[1] + y * QUIDDLE_HEAD.unit) * 2.3) * ease(8.6, 7.4, y) * k;
        return d * U;
    };
    b.loft(onHead(massRows(style).map((y) => { const q = massAt(style, y); return [0, y, q.cz, q.h, q.f, q.b, { sq: q.sq }]; })),
        { along: DOWN, seg: 22, caps: [0.1, false], density: HEAD_DENSITY, sculpt: shape, tag: 'hairShell' });
}

/**
 * Every style's mass, made once, on a model of its own that is never drawn —
 * the one mass on the Quiddle (drawn on the `canon` mass's texels) takes the
 * shape of whichever a look has: `hairMassPoint`.
 */
let GHOSTS = null;
function ghosts() {
    if (GHOSTS) return GHOSTS;
    const b = new Builder('quiddleHair', { density: HEAD_DENSITY });
    b.part('hair', 'root', [0, 0, 0]);
    const shapes = {};
    for (const style of Object.keys(HAIR_MASS)) {
        hairShell(b, style);
        shapes[style] = b.model.shapes[b.model.shapes.length - 1];
    }
    const model = b.done();
    GHOSTS = { model, shapes, knots: Object.fromEntries(Object.entries(shapes).map(([k, s]) => [k, loftKnots(s)])) };
    return GHOSTS;
}
/**
 * Where a texel (or a vertex) of the one hair mass is for a style: (a, b) of
 * its patch, `kind` side or cap — its rows matched row for row with the
 * style's own. out = [x, y, z, nx, ny, nz], px at rest.
 */
export function hairMassPoint(style, kind, a, b, out = []) {
    const G = ghosts(), shape = G.shapes[style];
    if (kind === 'cap') return surfacePoint(G.model, shape, shape.patches.find(p => p.kind === 'cap'), a, b, out);
    const c = G.knots.canon, g = G.knots[style], t = b * c.total;
    let r = 0;
    while (r < c.knot.length - 2 && t > c.knot[r + 1]) r++;
    const s = clamp01((t - c.knot[r]) / ((c.knot[r + 1] - c.knot[r]) || 1));
    return loftSidePoint(G.model, shape, a, g.knot[r] + s * (g.knot[r + 1] - g.knot[r]), out);
}

// ── Reshaping the head ──────────────────────────────────────────────────────

/**
 * Face shapes (QuiddleLooks: `faceShape`), as how much wider or narrower the
 * head is at its crown (`top`), its cheekbones (`cheek`), its jaw and its
 * chin, as a whole (`all`); how long the face is below the eyes (`len`); a
 * chin brought forward (`chinZ`) and cheeks filled out (`full`).
 */
const FACE_SHAPES = [
    {},                                                                  // Oval: the head as it is built
    { jaw: 1.09, chin: 1.12, len: 0.95, cheek: 1.04 },                   // Round
    { len: 1.1, jaw: 0.96, cheek: 0.98 },                                // Long
    { jaw: 1.12, chin: 1.16, top: 1.02, len: 0.98 },                     // Square
    { top: 1.05, jaw: 0.93, chin: 0.78 },                                // Heart
    { cheek: 1.07, top: 0.95, chin: 0.84, jaw: 0.97 },                   // Diamond
    { top: 0.94, jaw: 1.1, chin: 1.05 },                                 // Pear
    { cheek: 1.07, jaw: 1.07, chin: 1.12, len: 0.97, full: 0.2 },        // Chubby
    { all: 0.93, len: 1.03 },                                            // Narrow
    { all: 1.07, len: 0.96 },                                            // Wide
    { chinZ: 0.32, chin: 1.08, len: 1.04 },                              // Strong chin
    { len: 0.92, top: 1.04, chin: 1.12, jaw: 1.02 },                     // Soft
];
/** ∫ of a falling smoothstep from 6.5 down to y, for the face's length: y − 6 below 5.5, nothing above 6.5. */
const lengthAt = (y) => {
    if (y >= 6.5) return 0;
    if (y <= 5.5) return y - 6;
    const t = y - 5.5;
    return -(0.5 - t + t * t * t - t * t * t * t / 2);
};
const SHAPE_K = 1.5;   // how strongly the face shapes are drawn: enough to tell them apart at a glance
function faceShape(F, q) {
    const y = q[1], k = (v) => 1 + (v - 1) * SHAPE_K;
    let sx = k(F.all ?? 1);
    if (F.top) sx *= 1 + (k(F.top) - 1) * ease(5.5, 8.2, y);
    if (F.cheek) sx *= 1 + (k(F.cheek) - 1) * bump(0, (y - 3.8) / 1.9);
    if (F.jaw) sx *= 1 + (k(F.jaw) - 1) * ease(4.8, 2.2, y);
    if (F.chin) sx *= 1 + (k(F.chin) - 1) * ease(2.6, 0.6, y);
    q[0] *= sx;
    const front = clamp01((q[2] - 0.5) / 1.5);
    if (F.full) q[2] += F.full * SHAPE_K * bump((Math.abs(q[0]) - 2.0) / 1.6, (y - 2.8) / 1.4) * front;
    if (F.chinZ) q[2] += F.chinZ * SHAPE_K * ease(2.4, 0.6, y) * front;
    if (F.len) q[1] += (k(F.len) - 1) * lengthAt(y);
}

/**
 * Noses (QuiddleLooks: `noseType`): how much wider (`w`) and prouder of the
 * face (`proud`) than the button nose it is built as, how long (`len`), how
 * big its tip is (`tip`), a pointed tip, a hook in the bridge, a tip turned up
 * or drooping, and its size as a whole (`s`).
 */
const NOSES = [
    {},                                                         // Button
    { s: 0.78 },                                                // Small
    { proud: 1.2, tip: 0.85, len: 1.06 },                       // Straight
    { proud: 1.25, tip: 0.72, w: 0.86, point: 0.16 },           // Pointed
    { tip: 1.38, w: 1.12 },                                     // Round
    { w: 1.45, proud: 0.95 },                                   // Wide
    { w: 0.72, proud: 1.1 },                                    // Narrow
    { len: 1.3, proud: 1.15 },                                  // Long
    { up: 0.24, tip: 0.95, proud: 0.95 },                       // Upturned
    { hook: 0.15, proud: 1.25, len: 1.1 },                      // Roman
    { proud: 0.55, w: 1.25 },                                   // Flat
    { s: 1.3, tip: 1.1 },                                       // Big
    { hook: 0.22, proud: 1.4, len: 1.18, droop: 0.16, tip: 0.8 },   // Hawk
    { s: 0.72, up: 0.3, proud: 0.8 },                           // Snub
];
const NOSE_TOP = 4.85, NOSE_BASE = FACE.nose;
/** A nose's vertex (units), reshaped: its type, then its size and height (the sliders), seated on the face where it lands. */
function noseShape(N, L, q) {
    const [x, y, z] = q, face = faceAt(x, y)[0], d = z - face;
    const t = clamp01((NOSE_TOP - y) / (NOSE_TOP - NOSE_BASE)), tip = ease(3.95, 3.4, y);
    const S = (N.s ?? 1) * L.noseS;
    let nx = x * (N.w ?? 1) * (1 + ((N.tip ?? 1) - 1) * tip);
    let nd = d;
    if (d > 0) {
        nd = d * (N.proud ?? 1) * (1 + ((N.tip ?? 1) - 1) * tip * 0.5);
        if (N.hook) nd += N.hook * bump(0, (t - 0.42) / 0.3) * (1 - Math.abs(x) / 0.6);
        if (N.point) nd += N.point * tip * clamp01(1 - Math.abs(x) / 0.5);
        if (N.up) nd += N.up * 0.25 * tip;
    }
    let ny = NOSE_TOP - (NOSE_TOP - y) * (N.len ?? 1);
    ny += ((N.up ?? 0) - (N.droop ?? 0)) * tip * 0.8;
    // The size: as wide and as proud as it says, and longer by less, about the middle of the nose — a big
    // one reaches up between the eyes and down toward the lip without coming over it; then the height.
    const mid = (NOSE_TOP + NOSE_BASE) / 2;
    nx *= S; nd *= S; ny = mid - (mid - ny) * (1 + (S - 1) * 0.6) + L.noseDy;
    q[0] = nx; q[1] = ny; q[2] = faceAt(nx, ny)[0] + nd;
}
/** Where the tip of a nose is (units), for a clown's nose to sit on. */
function noseTip(N, L) {
    const q = [0, 3.33, faceAt(0, 3.33)[0] + 0.5];
    noseShape(N, L, q);
    return q;
}

/**
 * Ears (QuiddleLooks: `earType`): bigger or smaller (`s`), drawn up to a
 * point (`point`), standing out from the head (`out`), rounder (`round`),
 * longer in the lobe (`lobe`).
 */
const EARS = [{}, { s: 0.75 }, { s: 1.3 }, { point: 0.65 }, { point: 1.5, s: 1.05 }, { out: 0.55 }, { round: 1 }, { lobe: 0.7 }];
function earShape(A, L, q) {
    const E = FACE.ear, mid = (E.top + E.lobe) / 2, side = Math.sign(q[0]) || 1, root = [side * skullAt(mid).h, mid, E.z];
    let dx = q[0] - root[0], dy = q[1] - root[1], dz = q[2] - root[2];
    const S = (A.s ?? 1) * L.earS;
    dx *= S; dy *= S; dz *= S;
    if (A.round) { dy *= 0.82; dz *= 1.15; }
    if (A.lobe && dy < -0.6) dy -= A.lobe * (-0.6 - dy);
    if (A.point && dy > 0.3) { const k = dy - 0.3; dy += A.point * k * 1.15; dz -= A.point * k * 0.6; dx += side * A.point * k * 0.12; }
    if (A.out) dx += side * Math.max(0, -dz + 0.3) * A.out;
    q[0] = root[0] + dx; q[1] = root[1] + dy; q[2] = root[2] + dz;
}

/** Where the eye is on the face as the model is built: how far forward, and how the face is turned there. */
const EYE0 = (() => { const E = FACE.eye, [z, turn] = faceAt(E.x, E.y); return { z, turn }; })();

// ── What is worn, cut to the body ───────────────────────────────────────────

/**
 * How full each garment is cut, px the cloth stands off the body — round the
 * trunk, over the sleeves (down to `sleeveTo`; 99: none), down the legs (to
 * `legTo`) — how high a boot comes, and for a coat where its body ends
 * (`hem`; a coat's skirt is a shape of its own). It is only the build's
 * vertices moving (`quiddleBuild`), so it costs nothing to draw: the garments
 * are painted on the body, and this gives them thickness. Their edges — a
 * belt, a hem, a collar, a cuff, a skirt — are shapes of their own.
 */
const CUT = {
    top: [
        { trunk: 0.1, sleeve: 0.14, sleeveTo: 18.6 },      // T-shirt: short sleeves
        { trunk: 0.12, sleeve: 0.12, sleeveTo: 0 },        // shirt
        { trunk: 0.26, sleeve: 0.2, sleeveTo: 0 },         // jumper
        { trunk: 0.2, sleeve: 0.15, sleeveTo: 0 },         // tunic
        { trunk: 0.18, sleeve: 0.1, sleeveTo: 0 },         // waistcoat over a shirt
        { trunk: 0.1, sleeve: 0.3, sleeveTo: 0, puff: 1 }, // blouse: full sleeves
        { trunk: 0.12, sleeve: 0.14, sleeveTo: 18.6 },     // polo
        { trunk: 0.08, sleeve: 0, sleeveTo: 99 },          // tank top
        { trunk: 0.1, sleeve: 0.1, sleeveTo: 0 },          // long-sleeve tee
        { trunk: 0.1, sleeve: 0.14, sleeveTo: 18.6 },      // striped tee
        { trunk: 0.3, sleeve: 0.22, sleeveTo: 0 },         // hoodie
        { trunk: 0.15, sleeve: 0.12, sleeveTo: 0 },        // turtleneck
        { trunk: 0.14, sleeve: 0.13, sleeveTo: 0 },        // plaid shirt
        { trunk: 0.22, sleeve: 0.12, sleeveTo: 0 },        // sweater vest over a shirt
        { trunk: 0.16, sleeve: 0.2, sleeveTo: 18.3 },      // jersey
        { trunk: 0.14, sleeve: 0.2, sleeveTo: 15.4 },      // wrap top: three-quarter sleeves
    ],
    bottom: [
        { leg: 0.12, legTo: 0 },      // trousers
        { leg: 0.16, legTo: 9.2 },    // shorts
        { leg: 0, legTo: 99 },        // skirt (a shape of its own)
        { leg: 0, legTo: 99 },        // long skirt
        { leg: 0.16, legTo: 0 },      // overalls
        { leg: 0.11, legTo: 0 },      // jeans
        { leg: 0.17, legTo: 0 },      // joggers
        { leg: 0.2, legTo: 0 },       // cargo trousers
        { leg: 0.2, legTo: 8.6 },     // cargo shorts
        { leg: 0.02, legTo: 0 },      // leggings
        { leg: 0, legTo: 99 },        // kilt
        { leg: 0, legTo: 99 },        // mini skirt
    ],
    shoes: [{ boot: 5.0 }, {}, {}, { fat: 0.05 }, { boot: 2.9, fat: 0.05 }, { boot: 6.5 }, { boot: 5.6, wide: 0.24 }, {}, { fat: 0.1 }, {}],
    outer: [
        null,
        { trunk: 0.3, sleeve: 0.24, hem: 15.0 },     // bomber jacket
        { trunk: 0.24, sleeve: 0.2, hem: 14.9 },     // denim jacket
        { trunk: 0.24, sleeve: 0.18, hem: 14.9 },    // leather jacket
        { trunk: 0.28, sleeve: 0.2, hem: 13.2 },     // trench coat (its skirt a shape)
        { trunk: 0.3, sleeve: 0.24, hem: 14.9 },     // zip hoodie
        { trunk: 0.22, sleeve: 0.18, hem: 14.4 },    // cardigan
        { trunk: 0.24, sleeve: 0.16, hem: 14.2 },    // blazer
        { trunk: 0.5, sleeve: 0, hem: 15.0, sleeveTo: 99 },   // puffer vest
        { trunk: 0.55, sleeve: 0.45, hem: 15.0 },    // puffer jacket
        { trunk: 0.3, sleeve: 0.24, hem: 13.2 },     // raincoat
        { trunk: 0.24, sleeve: 0.18, hem: 13.2 },    // lab coat
        { trunk: 0, sleeve: 0, hem: 99, sleeveTo: 99 },       // poncho (a shape)
        { trunk: 0.26, sleeve: 0.34, hem: 13.2, wide: 1 },    // robe: wide sleeves
        { trunk: 0.04, sleeve: 0, hem: 15.5, sleeveTo: 99 },  // apron
    ],
    gloves: [null, { k: 0.06 }, { k: 0.03 }, { k: 0.04, arm: 0.05 }, { k: 0.1, mitten: true }, { k: 0.05, arm: 0.03 }, { k: 0.07 }, { k: 0.07 }],
};

/** How far behind the trunk's own back a build puts it, px, at height y (for what is worn on the back). */
const backAt = (y) => between(TORSO, y)[4];

/**
 * A Quiddle's build: the one model, with its vertices moved. The trunk is
 * widened by height — shoulders, waist and hips each by their own amount, which
 * is where a man and a woman differ — the arms and legs are thickened about
 * their own middles and moved out to stay beside it, the clothes stand off it
 * by their cut, and what is worn on the back is moved back with it. The head is
 * reshaped (its face shape, nose and ears, where its eyes are, the shape of its
 * hair), grown or shrunk about the top of the neck, and the whole is scaled
 * for height. Texels stay where they were, so everything worn fits every build.
 * Returns what MobModels asks for: `point(p, tag, shape, uv, n)` moves a vertex
 * of a shape (and turns its normal), `pivot(bone, p)` a bone's pivot, `scale`
 * and a `key` for the shape.
 */
function quiddleBuild(v, model) {
    const Y = QUIDDLE_Y, sex = v.sex ?? 0, b = [0.94, 1, 1.07][v.build ?? 1];
    // Limbs go with the frame they are on: a slight build has slighter ones.
    const arm = [1, 1.1, 1.22][v.arms ?? 1] * (1 + (b - 1) * 0.5), leg = [1, 1.08, 1.18][v.legs ?? 1] * b;
    const shoulders = (sex ? 0.9 : 1.03) * b, waist = (sex ? 0.87 : 1.02) * b, hips = (sex ? 1.08 : 0.98) * b;
    const headK = [0.92, 1, 1.09][v.head ?? 1];
    const top = CUT.top[v.top ?? 0] ?? CUT.top[0], bottom = CUT.bottom[v.bottom ?? 0] ?? CUT.bottom[0], shoes = CUT.shoes[v.shoes ?? 0] ?? CUT.shoes[0];
    const outer = CUT.outer[v.outer ?? 0] ?? null, gloves = CUT.gloves[v.gloves ?? 0] ?? null;
    const neck = model.parts[model.index.head].pivot, onHeadPart = model.headParts;
    const hi = Y.armpit, low = Y.waist - 2.2;
    const wide = (y) => y >= hi ? shoulders : y >= Y.waist ? waist + (shoulders - waist) * ease(Y.waist, hi, y)
        : y >= low ? hips + (waist - hips) * ease(low, Y.waist, y) : hips;
    // The arm hangs from the shoulder; the forearm and hand clear the hips, however wide they are.
    const armOut = 2.9 * (shoulders - 1) + 0.8 * (arm - 1) + (outer ? outer.trunk * 0.6 : 0);
    const handOut = Math.max(armOut, 2.7 * (hips - 1) + 0.45 * (arm - 1) + 0.15 * (leg - 1));
    const legOut = 1.4 * (hips - 1) + 0.65 * (leg - 1);
    const sideways = (y) => y >= Y.elbow ? armOut : armOut + (handOut - armOut) * ease(Y.elbow, Y.wrist, y);
    // What the cloth round the trunk stands off by: the top's above the waist, the trousers' below, a coat's
    // over both to its hem; none at the neck.
    const trunkCut = (y) => (top.trunk * ease(15.4, 16.6, y) + 0.1 * (1 - ease(15.4, 16.6, y))
        + (outer ? outer.trunk * ease(outer.hem - 0.3, outer.hem + 0.1, y) : 0)) * (1 - ease(21.4, 21.9, y));
    // ── The head ──
    const L = faceLayout(v), FS = FACE_SHAPES[v.faceShape | 0] ?? FACE_SHAPES[0];
    const NS = NOSES[v.noseType | 0] ?? NOSES[0], ES = EARS[v.earType | 0] ?? EARS[0];
    const mass = hairMassOf(v), tip = noseTip(NS, L), tip0 = [0, 3.33, faceAt(0, 3.33)[0] + 0.5];
    const shaped = !!(FS.top || FS.cheek || FS.jaw || FS.chin || FS.all || FS.full || FS.chinZ || FS.len);
    const dy = (L.mouthY - FACE.mouth), eyeDy = L.eyeY - FACE.eye.y;
    // A vertex of the head (units) reshaped by what it is; then the face's shape.
    const local = (q, tag) => {
        switch (tag) {
            case 'nose': noseShape(NS, L, q); break;
            case 'noseBall': q[0] += tip[0] - tip0[0]; q[1] += tip[1] - tip0[1]; q[2] += tip[2] - tip0[2]; break;
            case 'ear': case 'earRim': earShape(ES, L, q); break;
            case 'tache': {
                const k = 1 + (L.mouthS - 1) * 0.6, z0 = faceAt(q[0], q[1])[0];
                q[0] *= k; q[1] += dy; q[2] += faceAt(q[0], q[1])[0] - z0;
                break;
            }
            case 'specs': q[1] += eyeDy; break;
        }
        if (shaped) faceShape(FS, q);
    };
    const moves = (tag) => shaped || tag === 'nose' || tag === 'noseBall' || tag === 'ear' || tag === 'earRim' || tag === 'tache' || tag === 'specs';
    const q = [0, 0, 0], qa = [0, 0, 0], qb = [0, 0, 0], qc = [0, 0, 0], H = 0.01;
    /** The head's reshaping at p (px), in place, its normal n turned with it (by the reshaping's own slopes). */
    const reshape = (p, tag, n, from = null) => {
        const u = headUnits(p);
        q[0] = u[0]; q[1] = u[1]; q[2] = u[2];
        local(q, tag);
        if (n && !from) {
            // The normal: the inverse transpose of the reshaping, from its slopes.
            for (let k = 0; k < 3; k++) {
                const r = k === 0 ? qa : k === 1 ? qb : qc;
                r[0] = u[0] + (k === 0 ? H : 0); r[1] = u[1] + (k === 1 ? H : 0); r[2] = u[2] + (k === 2 ? H : 0);
                local(r, tag);
                r[0] -= q[0]; r[1] -= q[1]; r[2] -= q[2];
            }
            turn(n, qa, qb, qc);
        }
        const w = headPx(q);
        p[0] = w[0]; p[1] = w[1]; p[2] = w[2];
    };
    /** The face's shape alone, on a point already in place (the hair), normal included. */
    const reshapeFace = (p, n) => {
        if (!shaped) return;
        const u = headUnits(p);
        q[0] = u[0]; q[1] = u[1]; q[2] = u[2];
        faceShape(FS, q);
        for (let k = 0; k < 3; k++) {
            const r = k === 0 ? qa : k === 1 ? qb : qc;
            r[0] = u[0] + (k === 0 ? H : 0); r[1] = u[1] + (k === 1 ? H : 0); r[2] = u[2] + (k === 2 ? H : 0);
            faceShape(FS, r);
            r[0] -= q[0]; r[1] -= q[1]; r[2] -= q[2];
        }
        if (n) turn(n, qa, qb, qc);
        const w = headPx(q);
        p[0] = w[0]; p[1] = w[1]; p[2] = w[2];
    };
    const grow = (p) => { for (let k = 0; k < 3; k++) p[k] = neck[k] + (p[k] - neck[k]) * headK; };
    const hairPt = [];
    return {
        key: [sex, v.build ?? 1, v.arms ?? 1, v.legs ?? 1, v.head ?? 1, v.top ?? 0, v.bottom ?? 0, v.shoes ?? 0, v.outer ?? 0, v.gloves ?? 0,
            v.faceShape | 0, v.noseType | 0, v.earType | 0, mass ?? '-', ...['eyeY', 'noseSize', 'noseY', 'mouthSize', 'mouthY', 'earSize'].map(k => v[k] ?? 4)].join('.'),
        scale: [0.93, 0.965, 1, 1.035, 1.07][v.height ?? 2] * (sex ? 0.97 : 1),
        point(p, tag, shape, uv, n) {
            if (shape && onHeadPart.has(shape.part)) {
                if (tag === 'hairShell' && mass && uv) {
                    // The one mass, as this style's own: matched patch for patch, row for row.
                    const patch = shape.patches.find(f => uv[0] >= f.x - 1e-6 && uv[0] <= f.x + f.w + 1e-6 && uv[1] >= f.y - 1e-6 && uv[1] <= f.y + f.h + 1e-6) ?? shape.patches[0];
                    hairMassPoint(mass, patch.kind, (uv[0] - patch.x) / patch.w, (uv[1] - patch.y) / patch.h, hairPt);
                    p[0] = hairPt[0]; p[1] = hairPt[1]; p[2] = hairPt[2];
                    if (n) { n[0] = hairPt[3]; n[1] = hairPt[4]; n[2] = hairPt[5]; }
                    reshapeFace(p, n);
                } else if (moves(tag)) reshape(p, tag, n);
                grow(p);
                return;
            }
            const side = p[0] < 0 ? -1 : 1, y = p[1];
            if (tag === 'torso' || tag === 'skirt' || tag === 'band') {
                // A woman's chest is fuller in front.
                if (sex && tag !== 'skirt' && p[2] > 0) {
                    const up = 1 - Math.abs(y - (Y.chest + 0.1)) / 1.2, across = 1 - (Math.abs(p[0]) / 2.7 - 0.45) ** 2 / 0.3;
                    if (up > 0 && across > 0) p[2] += 0.4 * ease(0, 1, up) * Math.min(1, across);
                }
                // A skirt has to go round the legs under it, however heavy they are.
                const round = tag === 'skirt' ? 1 + (leg / b - 1) * clamp01((Y.waist - y) / 2.5) : 1;
                p[0] *= wide(y) * round;
                p[2] *= b * round;
                if (tag !== 'skirt') { const c = trunkCut(y); p[0] *= 1 + c / 2.8; p[2] *= 1 + c / 1.5; }
            } else if (tag === 'back' || tag === 'cape') {
                // What is worn on the back moves back with it, and a cape spreads with the shoulders.
                const c = trunkCut(Math.min(21.3, Math.max(13, y))), yy = Math.min(21.3, Math.max(13, y));
                p[2] -= backAt(yy) * (b * (1 + c / 1.5) - 1);
                if (tag === 'cape') p[0] *= wide(Math.min(21.3, y));
            } else if (tag === 'arm' || tag === 'palm' || tag === 'finger' || tag === 'cuff') {
                // Thickest from the shoulder to the wrist; a hand grows less than the arm it is on.
                let k = y > Y.shoulder - 0.3 ? 1 + (arm - 1) * 0.6 : y > Y.wrist ? arm : 1 + (arm - 1) * 0.4;
                // A sleeve is full to the elbow and closes toward the cuff (a blouse's is fullest at the shoulder);
                // a coat's over it.
                if ((tag === 'arm' || tag === 'cuff') && y > Math.max(Y.wrist, top.sleeveTo)) {
                    const puff = top.puff ? 1 + 0.9 * Math.max(0, 1 - Math.abs(y - 19.8) / 1.6) : 1;
                    k *= 1 + top.sleeve * puff * (0.4 + 0.6 * ease(Y.wrist, Y.elbow, y)) * (top.sleeveTo ? ease(top.sleeveTo, top.sleeveTo + 0.25, y) : 1);
                }
                if (outer && (tag === 'arm' || tag === 'cuff') && y > Math.max(Y.wrist, outer.sleeveTo ?? 0)) {
                    const flare = outer.wide ? 1 + 0.8 * ease(16.5, 13.2, y) : 1;
                    k *= 1 + outer.sleeve * flare * (0.55 + 0.45 * ease(Y.wrist, Y.elbow, y)) * (outer.sleeveTo ? ease(outer.sleeveTo, outer.sleeveTo + 0.25, y) : 1);
                }
                // Gloves; long ones up the forearm.
                if (gloves && (tag === 'palm' || tag === 'finger')) k *= 1 + gloves.k;
                if (gloves?.arm && tag === 'arm' && y < Y.elbow - 0.3) k *= 1 + gloves.arm;
                const ax = (y > Y.elbow ? 3.36 : 3.36 + 0.28 * ease(Y.elbow, Y.wrist, y)) * side, az = y > Y.wrist ? -0.15 : 0.1;
                // Mittens: the fingers drawn together into one.
                if (gloves?.mitten && tag === 'finger' && shape && model.parts[shape.part].name.startsWith('fingers')) p[2] = 0.12 + (p[2] - 0.12) * 0.8;
                p[0] = ax + (p[0] - ax) * k + sideways(y) * side;
                p[2] = az + (p[2] - az) * k;
            } else if (tag === 'leg' || tag === 'shoe' || tag === 'turnup') {
                let k = tag === 'shoe' ? 1 + (leg - 1) * 0.4 + (shoes.fat ?? 0) : y > 3.5 ? leg : 1 + (leg - 1) * 0.5;
                // A trouser leg stands off the shin and meets the shoe; shorts stop above the knee.
                if (tag !== 'shoe' && y > bottom.legTo) k *= 1 + bottom.leg / 1.2 * ease(2.0, 5.0, y) * (bottom.legTo ? ease(bottom.legTo, bottom.legTo + 0.25, y) : 1);
                // A boot's leg is wider than what is tucked into it, and its top stands out in a rim.
                if (tag === 'leg' && shoes.boot) k *= 1 + (0.14 + (shoes.wide ?? 0)) * (1 - ease(shoes.boot - 0.1, shoes.boot + 0.15, y)) + 0.05 * Math.max(0, 1 - Math.abs(y - shoes.boot + 0.15) / 0.25);
                const lx = 1.45 * side, x = p[0], z = p[2];
                p[0] = lx + (x - lx) * k + legOut * side;
                if (tag !== 'shoe') p[2] = 0.05 + (z - 0.05) * k;
                // The top of a thigh is inside the hips: there it grows as they do, so it stays inside.
                if (tag === 'leg' && y > 13.0) {
                    const w = ease(13.0, 14.8, y), c = trunkCut(y);
                    p[0] += (x * wide(y) * (1 + c / 2.8) - p[0]) * w;
                    p[2] += (z * b * (1 + c / 1.5) - p[2]) * w;
                }
            }
        },
        pivot(bone, p) {
            if (onHeadPart.has(model.index[bone])) {
                grow(p);
                return p;
            }
            const side = bone.endsWith('R') ? -1 : 1;
            if (/^(arm|fore)[LR]$/.test(bone)) p[0] += armOut * side;
            else if (/^(hand|fingers)[LR]$/.test(bone)) p[0] += handOut * side;
            else if (/^(leg|shin|foot)[LR]$/.test(bone)) p[0] += legOut * side;
            return p;
        },
    };
}
/** n ← the inverse transpose of the matrix whose columns are a, b, c, applied to n, normalised. */
function turn(n, a, b, c) {
    const bc0 = b[1] * c[2] - b[2] * c[1], bc1 = b[2] * c[0] - b[0] * c[2], bc2 = b[0] * c[1] - b[1] * c[0];
    const ca0 = c[1] * a[2] - c[2] * a[1], ca1 = c[2] * a[0] - c[0] * a[2], ca2 = c[0] * a[1] - c[1] * a[0];
    const ab0 = a[1] * b[2] - a[2] * b[1], ab1 = a[2] * b[0] - a[0] * b[2], ab2 = a[0] * b[1] - a[1] * b[0];
    const x = bc0 * n[0] + ca0 * n[1] + ab0 * n[2], y = bc1 * n[0] + ca1 * n[1] + ab1 * n[2], z = bc2 * n[0] + ca2 * n[1] + ab2 * n[2];
    const l = Math.hypot(x, y, z) || 1;
    n[0] = x / l; n[1] = y / l; n[2] = z / l;
}

// ── The body ────────────────────────────────────────────────────────────────

/**
 * The trunk, neck to crotch, in level slices: [y, z, half width, to the front,
 * to the back, squareness]. Shoulders that slope from the neck, a chest, a
 * waist, hips, the seat behind — smooth and plain, as a figure that is to be
 * dressed.
 */
const TORSO = [
    [21.95, -0.3, 1.15, 0.95, 1.05, 2.2],
    [21.7, -0.28, 1.75, 1.05, 1.15, 2.3],
    [21.35, -0.22, 2.4, 1.2, 1.28, 2.5],
    [20.85, -0.14, 2.72, 1.38, 1.38, 2.7],
    [20.1, -0.06, 2.8, 1.52, 1.42, 2.7],
    [19.0, 0.0, 2.7, 1.58, 1.38, 2.6],
    [17.9, 0.0, 2.5, 1.48, 1.3, 2.5],
    [16.7, 0.0, 2.38, 1.42, 1.28, 2.45],
    [15.6, 0.0, 2.5, 1.44, 1.46, 2.5],
    [14.6, -0.02, 2.68, 1.42, 1.68, 2.55],
    [13.8, 0.0, 2.38, 1.08, 1.62, 2.5],
    [13.2, 0.02, 1.75, 0.82, 1.2, 2.35],
    [12.85, 0.02, 0.95, 0.62, 0.62, 2.2],
];
/** What the slices cannot say of the trunk: the seat parts softly in the middle behind, and the spine runs in a shallow groove. */
const trunkSculpt = (p) => {
    if (p[2] > -0.3) return 0;
    const mid = Math.max(0, 1 - Math.abs(p[0]) / 0.75) ** 2;
    return -mid * (0.2 * ease(15.7, 14.7, p[1]) * ease(12.9, 13.6, p[1]) + 0.07 * ease(16.0, 17.0, p[1]) * ease(21.3, 20.3, p[1]));
};
/** Which bones the trunk follows at height y: the chest above the waist, the hips below, both at it. */
const trunkBone = (y) => y >= 17.9 ? 'torso' : y <= 15.6 ? 'hips'
    : y >= 16.7 ? ['torso', 'hips', 0.5 * (17.9 - y) / 1.2] : ['hips', 'torso', 0.5 * (y - 15.6) / 1.1];

// The model itself is long: QuiddleShapes.js.
export { TORSO, between, skullAt, trunkBone, trunkSculpt, sided, SIDES, FWD, DOWN, UP, ease, bump, clamp01, onHead, BODY_DENSITY, HEAD_DENSITY, HAT_DENSITY,
    hairShell, quiddleBuild, EYE0, range, except, NOSE_TOP, superR, HAIR_STYLES, hairMassOf };
export { QUIDDLE_LOOKS, QUIDDLE_ONLY, quiddleLayers, quiddleFiles, upgradeQuiddleLook, randomQuiddleLook, SLEEVED_OUTER, LONG_OUTER };
