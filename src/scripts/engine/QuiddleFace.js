/**
 * QuiddleFace — the face drawn on a Quiddle's head: eyes, brows, a mouth,
 * freckles and scars, make-up, the soft shading round them.
 *
 * It is drawn when a look is first made (MobModels), not painted into texture
 * files beforehand, so that every part comes in many shapes and colours and
 * can be moved, sized and turned (the Character screen's sliders), as on a
 * Mii: there are far too many combinations to paint. Each part is a shape
 * worked out in head units (QuiddleModel: chin 0, crown 10, x to the
 * Quiddle's left, the face looking down +z), seen from the front, and how much
 * of a texel it covers is how much of the texel it colours — so its edge is
 * smooth however the texels fall.
 *
 * Pure maths (no DOM): MobModels calls `shadeFace` for the texels of the skull
 * that face forward; the Character screen draws each choice's picture with
 * `drawPart`, the very same functions, so a picture is exactly what is drawn
 * on the head.
 *
 * A face has expressions (`EXPRESSIONS`): shut eyes for a blink, a smile, a
 * scowl, a wince, surprise, a mouth that talks. Each is the look's own face
 * changed — its eyes closed along their own shape, its brows lowered, its mouth
 * opened — and is drawn once a look like the face itself (MobModels), so
 * showing one costs nothing; the animator says which (MobAnim).
 */

import { QUIDDLE_COLOURS, slider } from './QuiddleLooks.js';

/**
 * Where the face is, in head units, as the model is built: an eye is an oval
 * `rx` across and `ry` up from its middle at (±x, y); the brows, the base of
 * the nose and the mouth at their heights; the ear's top, lobe and how far
 * back it is. `density` is the skull's texels to a px: enough to draw a face
 * cleanly.
 */
export const FACE = {
    density: 24,
    eye: { x: 1.6, y: 4.55, rx: 0.8, ry: 0.9 },
    brow: 5.85, nose: 3.1, mouth: 2.15, ear: { top: 5.3, lobe: 2.85, z: -0.45 },
};

/**
 * What a face can do, by number (the animator's `pose.face`): as it is, the
 * eyes shut (a blink, sleep, death), a smile, a scowl, a wince, surprise, and
 * the mouth open in talk. `EXPRESSION_PARTS` says what each changes, which
 * is all of the face that is drawn again for it.
 */
export const EXPRESSIONS = ['neutral', 'blink', 'happy', 'angry', 'hurt', 'surprised', 'talk'];
export const EXPR = Object.freeze(Object.fromEntries(EXPRESSIONS.map((n, i) => [n.toUpperCase(), i])));
export const EXPRESSION_PARTS = [[], ['eyes'], ['eyes', 'brows', 'mouth'], ['eyes', 'brows', 'mouth'], ['eyes', 'brows', 'mouth'], ['eyes', 'brows', 'mouth'], ['mouth']];

// ── The parts ───────────────────────────────────────────────────────────────

/**
 * An eye, in its own units (it is sized, turned and moved by the sliders):
 * u across it, + toward its outer corner; v up. Its white is an oval or an
 * almond (`round` 1 … 0, between) `rx` either side, `top` above and `bot`
 * below its middle line, its outer corner lifted by `lift`. An iris `iris`
 * across, its middle `iy` up, a pupil; a line along the upper lid `line`
 * thick and a fainter one under the eye (`lower`); `lashes` along the outer
 * half, a liner's `wing`; an upper lid that comes down over it (`lid`: the
 * height of its edge at the inner and outer corners, as fractions of `top`);
 * `shine` highlights; and the pupil's kind. A `kind` other than 'eye' is not
 * an eye of that sort at all: a dot, a button, a happy arc, closed, a wink.
 */
const EYE = (o) => ({ kind: 'eye', rx: 0.8, top: 0.9, bot: 0.9, round: 1, lift: 0, iris: 0.62, iy: 0.12, pupil: 0.24, line: 0.065, lower: 0.3,
    lashes: 0, wing: 0, lid: null, shine: 1, pupilKind: 0, ...o });
export const EYES = [
    EYE({}),                                                                                                     // Round: the eye as it was
    EYE({ rx: 0.86, top: 0.62, bot: 0.5, round: 0.2, lift: 0.07, iris: 0.48, iy: 0.04, pupil: 0.19 }),         // Almond
    EYE({ rx: 0.98, top: 1.1, bot: 1.0, iris: 0.76, pupil: 0.29, shine: 2, iy: 0.13 }),                         // Big
    EYE({ rx: 0.55, top: 0.6, bot: 0.58, iris: 0.42, pupil: 0.17, iy: 0.06, line: 0.055 }),                    // Small
    EYE({ rx: 0.86, top: 0.38, bot: 0.32, round: 0.15, iris: 0.4, iy: 0.0, pupil: 0.16, lower: 0.12 }),        // Narrow
    EYE({ rx: 0.82, top: 0.84, bot: 0.72, iris: 0.56, iy: -0.08, lid: [0.18, 0.28] }),                          // Sleepy
    EYE({ rx: 0.9, top: 1.0, bot: 0.98, iris: 0.4, pupil: 0.16, iy: 0.02, line: 0.05 }),                        // Wide: a little iris in a lot of white
    EYE({ rx: 0.86, top: 0.72, bot: 0.6, round: 0.4, lift: -0.2, iris: 0.5, iy: 0.0, pupil: 0.2 }),            // Droopy
    EYE({ rx: 0.86, top: 0.7, bot: 0.55, round: 0.35, lift: 0.24, iris: 0.5, iy: 0.04, pupil: 0.2 }),          // Upturned
    EYE({ rx: 0.9, top: 0.62, bot: 0.48, round: 0.1, lift: 0.3, iris: 0.52, iy: 0.02, pupilKind: 1, wing: 0.3, line: 0.085 }),   // Cat
    EYE({ rx: 0.94, top: 1.05, bot: 0.96, iris: 0.74, pupil: 0.27, shine: 3, iy: 0.12 }),                       // Sparkly
    EYE({ kind: 'dot', rx: 0.32, top: 0.42, bot: 0.42 }),                                                       // Dot
    EYE({ kind: 'button', rx: 0.5, top: 0.5, bot: 0.5 }),                                                       // Button
    EYE({ kind: 'happy' }),                                                                                       // Happy
    EYE({ kind: 'closed' }),                                                                                      // Closed
    EYE({ kind: 'wink' }),                                                                                        // Wink (the right eye shut)
    EYE({ rx: 0.86, top: 0.76, bot: 0.6, round: 0.5, iris: 0.5, iy: -0.05, pupil: 0.2, lid: [0.28, 0.78], line: 0.08 }),   // Fierce: the lid low at the inner corner
    EYE({ rx: 0.84, top: 0.8, bot: 0.66, round: 0.6, iris: 0.52, iy: -0.04, pupil: 0.21, lid: [0.82, 0.32] }),            // Worried: low at the outer corner
    EYE({ lashes: 5, line: 0.085, wing: 0.1 }),                                                                   // Lashes
    EYE({ rx: 0.86, top: 0.8, bot: 0.7, round: 0.5, line: 0.13, wing: 0.42, lower: 0.85, iris: 0.56 }),         // Bold liner
    EYE({ iris: 0.66, pupilKind: 2, shine: 0 }),                                                                 // Starry
    EYE({ iris: 0.62, pupilKind: 3, shine: 1 }),                                                                 // Hearts
    EYE({ kind: 'dizzy' }),                                                                                       // Dizzy
    EYE({ iris: 0.66, pupilKind: 4, shine: 0, line: 0.05 }),                                                     // Glow
];

/**
 * A brow, in its own units (sized, turned and moved by the sliders): a curve
 * through three points from its inner end to its outer (u + outward, v up),
 * half `w` thick at the inner end, the middle and the outer end. `kind`:
 * a plain stroke, bushy or feathered (hairs drawn in it), a unibrow (it runs
 * on to meet the other over the nose), two dots, a block, split by a nick.
 */
const BROW = (o) => ({ kind: 'stroke', pts: [[-0.85, -0.04], [0.05, 0.13], [0.98, -0.05]], w: [0.12, 0.105, 0.055], ...o });
export const BROWS = [
    BROW({}),                                                                                       // Natural
    BROW({ w: [0.065, 0.055, 0.03] }),                                                             // Thin
    BROW({ w: [0.19, 0.17, 0.12] }),                                                               // Thick
    BROW({ pts: [[-0.85, -0.1], [0.15, 0.32], [1.0, -0.1]], w: [0.11, 0.1, 0.05] }),               // Arched
    BROW({ pts: [[-0.9, 0.0], [0.05, 0.02], [1.0, 0.0]], w: [0.12, 0.11, 0.09] }),                 // Straight
    BROW({ pts: [[-0.9, -0.06], [0.45, 0.24], [1.02, -0.14]] }),                                   // Angled
    BROW({ pts: [[-0.85, 0.24], [0.05, 0.12], [0.95, -0.14]] }),                                   // Worried
    BROW({ pts: [[-0.85, -0.24], [0.05, 0.0], [0.98, 0.18]], w: [0.15, 0.12, 0.07] }),             // Cross
    BROW({ w: [0.2, 0.19, 0.13], kind: 'bushy' }),                                                 // Bushy
    BROW({ pts: [[-0.55, -0.02], [0.0, 0.08], [0.45, 0.0]], w: [0.12, 0.11, 0.08] }),              // Short
    BROW({ pts: [[-1.0, -0.04], [0.15, 0.14], [1.3, -0.14]] }),                                    // Long
    BROW({ pts: [[-0.85, -0.12], [0.05, 0.22], [0.95, -0.12]], w: [0.12, 0.13, 0.11] }),           // Rounded
    BROW({ w: [0.17, 0.09, 0.015] }),                                                              // Tapered
    BROW({ kind: 'uni', w: [0.13, 0.11, 0.06] }),                                                  // Unibrow
    BROW({ kind: 'dots', pts: [[-0.4, 0.05], [-0.2, 0.08], [0.0, 0.05]], w: [0.2, 0.2, 0.2] }),    // Dots
    BROW({ kind: 'block', pts: [[-0.75, 0.0], [0.05, 0.03], [0.85, 0.0]], w: [0.15, 0.15, 0.15] }),   // Block
    BROW({ kind: 'feather', w: [0.16, 0.14, 0.07] }),                                              // Feathered
    BROW({ kind: 'split' }),                                                                       // Split
    BROW({ pts: [[-0.8, -0.05], [0.1, 0.45], [0.95, 0.05]], w: [0.1, 0.09, 0.05] }),               // High arch
    BROW({ kind: 'none' }),                                                                        // None
];

/**
 * A mouth, in its own units (sized and moved by the sliders), x across, y up
 * from its middle. `closed`: a line `w` either side, curved by `curve` (+ its
 * ends up), tilted by `tilt`, with an upper lip `lipT` thick and a lower
 * `lipB`; `open`: between an upper curve (`up`, its ends `upEnd` higher) and a
 * lower (`lo` down at the middle), teeth along the top (`teeth`) and the
 * bottom (`teethB`), a tongue; and a few of their own.
 */
const MOUTH = (o) => ({ kind: 'closed', w: 0.72, curve: 0.16, tilt: 0, lipT: 0.085, lipB: 0.15, line: 0.035, ...o });
export const MOUTHS = [
    MOUTH({}),                                                                                         // Smile
    MOUTH({ kind: 'open', w: 0.74, up: 0.02, upEnd: 0.14, lo: 0.3, teeth: 0.11, tongue: 0 }),          // Grin
    MOUTH({ kind: 'open', w: 0.92, up: 0.05, upEnd: 0.2, lo: 0.5, teeth: 0.12, teethB: 0.08, tongue: 0.6 }),   // Big grin
    MOUTH({ curve: 0.03, w: 0.62 }),                                                                   // Neutral
    MOUTH({ curve: 0.06, tilt: 0.12, w: 0.62 }),                                                       // Smirk
    MOUTH({ curve: -0.15, w: 0.62 }),                                                                  // Frown
    MOUTH({ kind: 'open', w: 0.6, up: 0.04, upEnd: 0.1, lo: 0.34, teeth: 0.06, tongue: 0.75 }),        // Open
    MOUTH({ kind: 'o', w: 0.17, h: 0.22 }),                                                            // Little o
    MOUTH({ kind: 'tongue', curve: 0.12, w: 0.62 }),                                                   // Tongue out
    MOUTH({ kind: 'cat', w: 0.42 }),                                                                   // Cat
    MOUTH({ kind: 'pout', w: 0.3 }),                                                                   // Pout
    MOUTH({ kind: 'open', w: 0.82, up: 0.0, upEnd: 0.12, lo: 0.62, teeth: 0.1, tongue: 0.8 }),         // Laugh
    MOUTH({ kind: 'open', w: 0.7, up: 0.13, upEnd: 0.16, lo: 0.13, teeth: 0.13, teethB: 0.13, gaps: 7, tongue: 0 }),   // Gritted
    MOUTH({ kind: 'buck', curve: 0.12, w: 0.66 }),                                                     // Buck teeth
    MOUTH({ kind: 'fangs', curve: 0.14, w: 0.68 }),                                                    // Fangs
    MOUTH({ kind: 'wavy', w: 0.7 }),                                                                   // Wavy
    MOUTH({ curve: 0.0, w: 0.58, lipT: 0.03, lipB: 0.05 }),                                            // Flat
    MOUTH({ kind: 'open', w: 0.78, up: 0.0, upEnd: 0.16, lo: 0.24, teeth: 0.2, tongue: 0 }),           // Toothy
    MOUTH({ kind: 'open', w: 0.74, up: 0.02, upEnd: 0.14, lo: 0.3, teeth: 0.12, gap: true, tongue: 0 }),   // Gap tooth
    MOUTH({ kind: 'o', w: 0.32, h: 0.4 }),                                                             // Surprised
    MOUTH({ kind: 'open', w: 0.5, up: 0.0, upEnd: -0.14, lo: 0.2, loEnd: -0.12, teeth: 0, tongue: 0.6 }),   // Sad
    MOUTH({ curve: 0.1, tilt: 0.16, w: 0.55, lipT: 0.06, lipB: 0.1 }),                                 // Smug
    MOUTH({ curve: 0.12, w: 0.7, lipT: 0.15, lipB: 0.22 }),                                            // Full lips
    MOUTH({ curve: 0.12, w: 0.68, lipT: 0.025, lipB: 0.035 }),                                         // Thin lips
];

// ── Colour and shape helpers ────────────────────────────────────────────────

const clamp01 = (x) => x < 0 ? 0 : x > 1 ? 1 : x;
const smooth = (t) => t * t * (3 - 2 * t);
const step = (a, b, x) => smooth(clamp01((x - a) / (b - a)));
const hex = (s) => { const n = parseInt(s.slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
const pick = (list, i) => list[Math.max(0, Math.min(list.length - 1, i | 0))];
const fract = (x) => x - Math.floor(x);
const hash = (x, y, s) => fract(Math.sin(x * 127.1 + y * 311.7 + s * 19.19) * 43758.5453);
/** A soft spot: 1 at its middle, 0 beyond its radii. */
const spot = (x, y, cx, cy, rx, ry) => smooth(clamp01(1 - ((x - cx) / rx) ** 2 - ((y - cy) / ry) ** 2));
/** Distance from (x, y) to the segment a–b, less r. */
function seg(x, y, ax, ay, bx, by, r) {
    const vx = bx - ax, vy = by - ay, k = clamp01(((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy || 1));
    return Math.hypot(x - ax - vx * k, y - ay - vy * k) - r;
}

// The colour being worked on (0 … 1), and the antialiasing width — a texel, in head units.
const C = new Float32Array(3);
let AA = 0.1;
/** How much of a texel a shape `d` outside it covers. */
const cover = (d) => clamp01(0.5 - d / AA);
const put = (col, a) => { if (a <= 0) return; if (a > 1) a = 1; C[0] += (col[0] - C[0]) * a; C[1] += (col[1] - C[1]) * a; C[2] += (col[2] - C[2]) * a; };
const dim = (k) => { C[0] *= k; C[1] *= k; C[2] *= k; };

const WHITE = [0.97, 0.96, 0.94], SHADOW_WHITE = [0.84, 0.8, 0.77], LASH = hex('#2a1b16'), INK = [0.05, 0.04, 0.04];
const MOUTH_IN = hex('#5a1d22'), TEETH = [0.97, 0.95, 0.9], TONGUE = hex('#d4646d'), WARM = hex('#d9786a');

// ── A look's face, worked out once ─────────────────────────────────────────

/**
 * A size slider: by powers, so that a step bigger is as much bigger as a step
 * smaller is smaller, and far apart at the ends, as a Mii's are — `k` 0.75
 * goes from 0.59 to 1.68 of the size drawn.
 */
const sized = (v, key, k) => Math.pow(2, k * slider(v, key));

/** Where each part is for a look, and its colours (head units, colours 0 … 1). Also what the model's build reads. */
export function faceLayout(v) {
    const E = FACE.eye;
    // Bigger eyes sit a little further apart and the brows a little higher over them, so that
    // at the ends of the sliders they still clear each other (the sliders still move them).
    const eyeS = sized(v, 'eyeSize', 0.75), browS = sized(v, 'browSize', 0.6);
    return {
        eyeX: E.x + 0.32 * slider(v, 'eyeSpace') + 0.42 * (eyeS - 1), eyeY: E.y + 0.45 * slider(v, 'eyeY'),
        eyeS, eyeT: 0.32 * slider(v, 'eyeTilt'),
        browX: E.x + 0.05 + 0.32 * slider(v, 'browSpace') + 0.3 * (eyeS - 1) + 0.2 * (browS - 1),
        browY: FACE.brow + 0.5 * slider(v, 'browY') + 0.3 * (eyeS - 1) + 0.25 * slider(v, 'eyeY'),
        browS, browT: 0.35 * slider(v, 'browTilt'),
        noseDy: 0.4 * slider(v, 'noseY'), noseS: sized(v, 'noseSize', 0.7),
        mouthY: FACE.mouth + 0.4 * slider(v, 'mouthY'), mouthS: sized(v, 'mouthSize', 0.75),
        earS: sized(v, 'earSize', 0.6),
    };
}

/**
 * Everything `shadeFace` needs of a look, with the face in one of its
 * `EXPRESSIONS` (0: as it is).
 */
export function faceSetup(v, expr = 0) {
    const L = faceLayout(v), Q = QUIDDLE_COLOURS;
    const skin = hex(pick(Q.skin, v.skin));
    const lum = skin[0] * 0.3 + skin[1] * 0.59 + skin[2] * 0.11, dark = lum < 0.45;
    const lipNatural = [0, 1, 2].map(k => skin[k] + (hex('#b0474a')[k] - skin[k]) * (dark ? 0.35 : 0.42));
    L.skin = skin; L.dark = dark;
    L.eye = EYES[v.eyeType | 0] ?? EYES[0];
    L.brow = BROWS[v.browType | 0] ?? BROWS[0];
    L.mouth = MOUTHS[v.mouthType | 0] ?? MOUTHS[0];
    L.mark = v.mark | 0; L.makeup = v.makeup | 0;
    L.iris = hex(pick(Q.eyes, v.eyeColor));
    L.browCol = hex(pick(Q.hair, v.browColor ?? v.hairColor));
    L.lip = (v.lipColor | 0) === 0 ? lipNatural : [0, 1, 2].map(k => lipNatural[k] + (hex(pick(Q.lips, v.lipColor))[k] - lipNatural[k]) * 0.85);
    L.lipstick = (v.lipColor | 0) !== 0;
    L.paint = hex(pick(Q.makeup, v.makeupColor));
    L.shut = 0; L.cheer = 0;
    if (expr) expression(L, expr);
    L.cosE = Math.cos(L.eyeT); L.sinE = Math.sin(L.eyeT);
    L.cosB = Math.cos(L.browT); L.sinB = Math.sin(L.browT);
    // Where the nose's base lands: it is sized about its middle (QuiddleModel: noseShape).
    L.noseBase = 3.975 - (3.975 - FACE.nose) * (1 + (L.noseS - 1) * 0.6) + L.noseDy;
    // Brow curve: a quadratic through its three points, sampled once.
    const [p0, p1, p2] = L.brow.pts, cx = 2 * p1[0] - (p0[0] + p2[0]) / 2, cy = 2 * p1[1] - (p0[1] + p2[1]) / 2;
    L.browPts = new Float32Array(2 * 9);
    for (let i = 0; i <= 8; i++) {
        const t = i / 8, a = (1 - t) * (1 - t), b = 2 * t * (1 - t), c = t * t;
        L.browPts[i * 2] = a * p0[0] + b * cx + c * p2[0];
        L.browPts[i * 2 + 1] = a * p0[1] + b * cy + c * p2[1];
    }
    return L;
}

// ── Expressions ─────────────────────────────────────────────────────────────

/** The mouth with a bigger smile: a closed one curved further up, an open one's corners lifted; others a smile of their width. */
function happier(M) {
    switch (M.kind) {
        case 'closed': case 'tongue': case 'buck': case 'fangs': return { ...M, curve: Math.max(M.curve, 0) + 0.15, tilt: M.tilt * 0.5 };
        case 'open': return { ...M, up: M.up - 0.02, upEnd: Math.max(M.upEnd, 0) + 0.1, loEnd: undefined, lo: Math.max(M.lo, 0.22) };
        default: return MOUTH({ curve: 0.3, w: Math.max(0.5, Math.min(0.8, M.w * 1.4)) });
    }
}
/** A scowl: the corners down, or teeth bared through it. */
function frown(M) {
    switch (M.kind) {
        case 'closed': case 'tongue': case 'buck': case 'fangs': return { ...M, kind: 'closed', curve: Math.min(M.curve - 0.24, -0.1), tilt: 0 };
        case 'open': return MOUTH({ kind: 'open', w: M.w * 0.85, up: 0.02, upEnd: -0.1, lo: 0.17, loEnd: -0.13, teeth: 0.1, teethB: 0.07, tongue: 0, lipT: M.lipT, lipB: M.lipB });
        default: return MOUTH({ curve: -0.15, w: 0.6, lipT: M.lipT, lipB: M.lipB });
    }
}
/** A wince: teeth gritted, the corners pulled down. */
const grimace = (M) => MOUTH({ kind: 'open', w: Math.max(0.6, Math.min(0.85, M.w)), up: 0.11, upEnd: -0.02, lo: 0.17, loEnd: -0.1, teeth: 0.11, teethB: 0.1, gaps: 7, tongue: 0, lipT: M.lipT, lipB: M.lipB });
/** The mouth open as it talks: an open one opened further, a closed one opened a little. */
function talking(M) {
    switch (M.kind) {
        case 'open': return { ...M, lo: M.lo * 1.4 + 0.06 };
        case 'o': return { ...M, w: M.w * 1.15, h: M.h * 1.35 };
        default: return MOUTH({ kind: 'open', w: Math.max(0.5, Math.min(0.74, M.w * 0.95)), up: 0.05, upEnd: 0.12, lo: 0.5, teeth: 0.1, tongue: 0.6, lipT: M.lipT, lipB: M.lipB });
    }
}

/** A look's face changed to an expression (EXPR), in place. */
function expression(L, e) {
    const P = L.eye, isEye = P.kind === 'eye';
    switch (e) {
        case EXPR.BLINK: L.shut = 1; break;
        case EXPR.HAPPY:
            // Smiling eyes: the cheeks push the lower lids up.
            L.cheer = 0.5;
            L.browY += 0.12 * L.browS;
            L.mouth = happier(L.mouth);
            break;
        case EXPR.ANGRY:
            // The upper lids low at the inner corners, the brows down and drawn together, their inner ends lowest.
            if (isEye) L.eye = { ...P, lid: [Math.min(0.3, P.lid?.[0] ?? 1), Math.min(0.85, P.lid?.[1] ?? 1)] };
            L.browY -= 0.22 * L.browS; L.browX -= 0.1; L.browT += 0.34;
            L.mouth = frown(L.mouth);
            break;
        case EXPR.HURT:
            // Screwed shut, the brows up in the middle, teeth gritted.
            L.shut = 2;
            L.browY += 0.05; L.browT -= 0.32;
            L.mouth = grimace(L.mouth);
            break;
        case EXPR.SURPRISED:
            // Wide: the eyes open further, their irises and pupils smaller in them; the brows up; an O.
            L.eyeS *= 1.14;
            if (isEye) L.eye = { ...P, iris: P.iris * 0.8, pupil: P.pupil * 0.62, lid: null, top: P.top * 1.08 };
            L.browY += 0.34 * L.browS;
            L.mouth = MOUTH({ kind: 'o', w: Math.max(0.24, Math.min(0.36, L.mouth.w * 0.45)), h: 0.42, lipT: L.mouth.lipT, lipB: L.mouth.lipB });
            break;
        case EXPR.TALK: L.mouth = talking(L.mouth); break;
    }
}

/**
 * Where an expression changes a look's face: boxes [x0, x1, y0, y1] in head
 * units round the parts it changes (`EXPRESSION_PARTS`), as the look has them
 * and as the expression moves them. Outside them it is the face as it is.
 */
export function expressionBoxes(L, e) {
    const out = [];
    for (const part of EXPRESSION_PARTS[e] ?? []) {
        if (part === 'eyes') { const r = 2.0 * L.eyeS * 1.14 + 0.2; out.push([-(L.eyeX + r), L.eyeX + r, L.eyeY - r, L.eyeY + r]); }
        if (part === 'brows') { const r = 1.75 * L.browS + 0.35; out.push([-(L.browX + r), L.browX + r, L.browY - 0.95 * L.browS - 0.5, L.browY + 0.95 * L.browS + 0.5]); }
        if (part === 'mouth') out.push([-1.75 * L.mouthS - 0.15, 1.75 * L.mouthS + 0.15, L.mouthY - 1.3 * L.mouthS - 0.15, L.mouthY + 0.95 * L.mouthS + 0.15]);
    }
    return out;
}

// ── Eyes ────────────────────────────────────────────────────────────────────

/** How far (u, v) is outside an eye's white (negative: inside). */
function eyeSD(P, u, v) {
    const w = v - P.lift * (u / P.rx), ry = w > 0 ? P.top : P.bot;
    const dOval = (Math.hypot(u / P.rx, w / ry) - 1) * Math.min(P.rx, ry);
    if (P.round >= 1) return dOval;
    const R1 = (P.rx * P.rx + P.top * P.top) / (2 * P.top), R2 = (P.rx * P.rx + P.bot * P.bot) / (2 * P.bot);
    const dAl = Math.max(Math.hypot(u, w - (P.top - R1)) - R1, Math.hypot(u, w - (R2 - P.bot)) - R2);
    return dAl + (dOval - dAl) * P.round;
}
/** The height of an eye's upper edge at u. */
function eyeTop(P, u) {
    const k = clamp01(1 - (u / P.rx) ** 2), oval = P.top * Math.sqrt(k);
    const R1 = (P.rx * P.rx + P.top * P.top) / (2 * P.top), al = Math.sqrt(Math.max(0, R1 * R1 - u * u)) - (R1 - P.top);
    return al + (oval - al) * Math.min(1, P.round) + P.lift * (u / P.rx);
}
/** Inigo Quilez's heart, its tip at the origin and its top at y ≈ 1. */
function heartSD(x, y) {
    x = Math.abs(x);
    if (y + x > 1) return Math.hypot(x - 0.25, y - 0.75) - Math.SQRT2 / 4;
    const k = 0.5 * Math.max(x + y, 0);
    return Math.sqrt(Math.min(x * x + (y - 1) ** 2, (x - k) ** 2 + (y - k) ** 2)) * Math.sign(x - y);
}

/**
 * One eye at a point of the face. (u, v) are the eye's own units, hx the
 * point's distance from the eye's middle along the model's x (for highlights,
 * which are on the same side of both eyes). `side` 1 the left eye, −1 the right.
 */
function drawEye(L, P, u, v, hx, side) {
    const kind = P.kind;
    if (kind === 'wink') {
        if (side < 0) return drawEye(L, EYES[13], u, v, hx, side);
        return drawEye(L, EYES[0], u, v, hx, side);
    }
    if (kind === 'happy' || kind === 'closed') {
        // An arc: ^ for happy, a lowered lid with three little lashes for closed.
        const up = kind === 'happy', cy = up ? -0.32 : 0.42, r = up ? 0.62 : 0.66, c = up ? 0.18 : -0.24;
        const dy = v - cy, ex = Math.sqrt(r * r - c * c);
        let d = (up ? dy > c : dy < c) ? Math.abs(Math.hypot(u, dy) - r) - 0.075 : Math.min(Math.hypot(u - ex, dy - c), Math.hypot(u + ex, dy - c)) - 0.075;
        if (!up) for (const t of [0.25, 0.5, 0.75]) {
            const a = -Math.PI * (0.2 + 0.6 * t), bx = Math.cos(a) * r, by = cy + Math.sin(a) * r;
            d = Math.min(d, seg(u, v, bx, by, bx * 1.12, by - 0.16, 0.03));
        }
        put(LASH, cover(d));
        return;
    }
    if (kind === 'dot') {
        const d = (Math.hypot(u / P.rx, v / P.top) - 1) * P.rx;
        put([L.iris[0] * 0.25, L.iris[1] * 0.25, L.iris[2] * 0.25], cover(d));
        put(WHITE, cover(Math.hypot(hx - 0.1, v - 0.16) - 0.08) * cover(d));
        return;
    }
    if (kind === 'button') {
        const r = Math.hypot(u, v), d = r - 0.5;
        put([0.07, 0.06, 0.06], cover(d));
        put([0.3, 0.28, 0.27], cover(Math.abs(r - 0.4) - 0.03) * cover(d));
        put([0.55, 0.52, 0.5], (cover(Math.hypot(hx - 0.13, v) - 0.065) + cover(Math.hypot(hx + 0.13, v) - 0.065)) * cover(d));
        put(WHITE, 0.8 * cover(Math.hypot(hx - 0.2, v - 0.25) - 0.07));
        return;
    }
    const d = eyeSD(P, u, v);
    const outer = P.line + 0.05 + (P.lashes ? 0.25 : 0) + P.wing;
    if (d > outer + AA) return;
    const skin0 = C[0], skin1 = C[1], skin2 = C[2];   // what is under the eye: the lids are of it
    // The white, shaded under the lid; the iris, darker at the top, streaked; the pupil; highlights.
    const inside = cover(d);
    if (inside > 0) {
        let r, g, b;
        if (kind === 'dizzy') {
            r = WHITE[0]; g = WHITE[1]; b = WHITE[2];
            const rr = Math.hypot(u, v), th = Math.atan2(v, u) / (2 * Math.PI);
            const k = Math.round((rr - 0.06) / 0.16 - th), spiral = Math.abs(rr - (0.06 + 0.16 * (th + k))) - 0.035;
            const t = cover(spiral) * step(0.62, 0.5, rr);
            r += (L.iris[0] * 0.4 - r) * t; g += (L.iris[1] * 0.4 - g) * t; b += (L.iris[2] * 0.4 - b) * t;
        } else {
            const sh = 0.6 * step(0.15, 0.95, v / P.top);
            r = WHITE[0] + (SHADOW_WHITE[0] - WHITE[0]) * sh; g = WHITE[1] + (SHADOW_WHITE[1] - WHITE[1]) * sh; b = WHITE[2] + (SHADOW_WHITE[2] - WHITE[2]) * sh;
            const iy = v - P.iy, di = Math.hypot(u, iy);
            let irisD = di - P.iris, ir = L.iris[0], ig = L.iris[1], ib = L.iris[2];
            if (P.pupilKind === 3) {
                // Hearts: the iris is a heart, its colour warmed toward red.
                irisD = heartSD(u / (P.iris * 1.7), (iy + P.iris * 0.95) / (P.iris * 1.7)) * P.iris * 1.7;
                ir = ir * 0.4 + 0.9 * 0.6; ig = ig * 0.4 + 0.25 * 0.6; ib = ib * 0.4 + 0.38 * 0.6;
            }
            const tone = P.pupilKind === 4 ? 1.25 - 0.45 * clamp01(di / P.iris) : (0.62 + 0.55 * step(0.3, -0.6, iy / P.iris)) * (1 + 0.06 * Math.sin(Math.atan2(iy, u) * 14) * step(P.iris * 0.4, P.iris * 0.7, di)) * (1 - 0.35 * step(P.iris * 0.75, P.iris, di));
            ir = Math.min(1, ir * tone); ig = Math.min(1, ig * tone); ib = Math.min(1, ib * tone);
            // The pupil.
            let pd = 9;
            if (P.pupilKind === 0 || P.pupilKind === 2) pd = di - P.pupil;
            else if (P.pupilKind === 1) pd = (Math.hypot(u / (P.pupil * 0.38), iy / (P.iris * 0.86)) - 1) * P.pupil * 0.38;
            else if (P.pupilKind === 3) pd = di - P.pupil * 0.7;
            const pk = cover(pd);
            ir += (0.05 - ir) * pk; ig += (0.04 - ig) * pk; ib += (0.04 - ib) * pk;
            if (P.pupilKind === 4) { const core = step(P.iris * 0.6, 0, di) * 0.6; ir += (1 - ir) * core; ig += (1 - ig) * core; ib += (1 - ib) * core; }
            // Highlights: one big and one small, on the same side of both eyes.
            let hl = 0;
            if (P.shine >= 1) hl = Math.max(cover(Math.hypot(hx - P.iris * 0.28, iy - P.iris * 0.32) - P.iris * 0.2), 0.85 * cover(Math.hypot(hx + P.iris * 0.27, iy + P.iris * 0.28) - P.iris * 0.08));
            if (P.shine >= 2) hl = Math.max(hl, 0.8 * cover(Math.hypot(hx + P.iris * 0.05, iy - P.iris * 0.55) - P.iris * 0.07));
            if (P.shine >= 3) {
                // A sparkle: a four-pointed star of light.
                const sx = hx - P.iris * 0.3, sy = iy - P.iris * 0.28, ax = Math.abs(sx), ay = Math.abs(sy);
                hl = Math.max(hl, cover(Math.min(ax * 6 + ay, ay * 6 + ax) * 0.25 - P.iris * 0.08));
            }
            if (P.pupilKind === 2) {
                // Starry: a five-pointed star of light in the middle of the eye.
                const a = Math.atan2(u, iy), rs = P.iris * 0.42 * (0.45 + 0.55 * Math.pow(0.5 + 0.5 * Math.cos(5 * a), 3));
                hl = Math.max(hl, cover((di - rs) * 0.7));
            }
            ir += (1 - ir) * hl; ig += (1 - ig) * hl; ib += (1 - ib) * hl;
            const ic = cover(irisD);
            r += (ir - r) * ic; g += (ig - g) * ic; b += (ib - b) * ic;
            // The lid's shade over the top of the eye.
            const lidShade = 1 - 0.18 * step(P.top * 0.25, P.top * 0.92, v);
            r *= lidShade; g *= lidShade; b *= lidShade;
        }
        C[0] += (r - C[0]) * inside; C[1] += (g - C[1]) * inside; C[2] += (b - C[2]) * inside;
    }
    // Smiling: the cheek pushes the lower lid up over the bottom of the eye, its edge lined faintly.
    if (L.cheer > 0 && kind === 'eye') {
        const k = u / P.rx, low = -P.bot + L.cheer * (P.bot + P.top * 0.35) * (1 - 0.6 * k * k) + P.lift * k;
        put([skin0, skin1, skin2], cover(v - low) * inside);
        put(LASH, 0.5 * cover(Math.abs(v - low) - P.line * 0.45) * inside);
    }
    // An upper lid that comes down over the eye (sleepy, fierce, worried): skin, its edge lined.
    let lineAt = null;
    if (P.lid) {
        const k = clamp01((u / P.rx + 1) / 2), edge = P.top * (P.lid[0] + (P.lid[1] - P.lid[0]) * k) + P.lift * (u / P.rx);
        const over = cover(edge - v) > 0 ? cover(v - edge) * inside : 0;
        if (over > 0) put([skin0 * 0.94, skin1 * 0.92, skin2 * 0.92], over);
        lineAt = edge;
        put(LASH, cover(Math.abs(v - edge) - P.line * 0.7) * inside);
    }
    // The line along the upper lid, thicker toward the outer corner; a fainter one under the eye.
    const top = d > -P.line * 1.4 && v > P.lift * (u / P.rx) - P.bot * 0.25;
    if (top && lineAt === null) {
        const thick = P.line * (0.8 + 0.6 * step(-0.4, 1, u / P.rx));
        put(LASH, clamp01(cover(d - thick * 0.3) - cover(d + thick)));
    }
    if (P.lower > 0) put(LASH, P.lower * clamp01(cover(d - 0.03) - cover(d + 0.025)) * step(0.1, -0.5, v / P.bot) * step(-0.6, 0.3, u / P.rx));
    // Lashes along the outer half, and a liner's wing past the outer corner.
    if (P.lashes) {
        let best = 9;
        for (let i = 0; i < P.lashes; i++) {
            const t = 0.12 + 0.86 * i / (P.lashes - 1), bu = t * P.rx, bv = eyeTop(P, bu);
            const len = 0.16 + 0.08 * t;
            best = Math.min(best, seg(u, v, bu, bv, bu + len * (0.35 + 0.5 * t), bv + len * (0.95 - 0.4 * t), 0.022 + 0.01 * (1 - t)));
        }
        put(LASH, cover(best));
    }
    if (P.wing) {
        const cu = P.rx * 0.92, cv = P.lift * 0.92 + 0.04;
        const t = clamp01((u - cu) / P.wing);
        put(LASH, cover(seg(u, v, cu, cv, cu + P.wing, cv + P.wing * 0.5, 0.01 + P.line * 0.6 * (1 - t))));
    }
}

/** What a shut eye is closed along when the eye is not an eye of that sort (a dot, a button, an arc). */
const SHUT = EYE({ rx: 0.66, top: 0.62, bot: 0.58 });

/**
 * An eye shut, at the eye's own (u, v): not a lid laid over it but the eye
 * drawn closed. Its lids meet along a curve with the eye's own width, lift and
 * height, bowed down in the middle, lined, its lashes (if it has them) turned
 * down along it and its liner's wing kept; the crease of the upper lid shows
 * where the top of the eye was. `squeeze`: screwed shut — a point toward the
 * nose, as in a wince (> <), creased at the outer corner.
 */
function drawShut(L, P, u, v, squeeze) {
    const Q = P.kind === 'eye' ? P : SHUT, k = u / Q.rx;
    if (Math.abs(k) > 1.6 || Math.abs(v) > Q.top * 1.6 + 0.3) return;
    let d;
    if (squeeze) {
        const tip = -Q.rx * 0.8, h = Math.max(0.24, Q.top * 0.45), w = 0.06 + 0.02 * clamp01(1 - Math.abs(k));
        d = Math.min(seg(u, v, tip, 0, Q.rx * 1.02, h, w), seg(u, v, tip, 0, Q.rx * 1.02, -h * 0.55, w));
        dim(1 - 0.09 * cover(seg(u, v, Q.rx * 1.12, h * 0.15, Q.rx * 1.42, h * 0.45, 0.02)));
        dim(1 - 0.09 * cover(seg(u, v, Q.rx * 1.12, -h * 0.3, Q.rx * 1.4, -h * 0.6, 0.02)));
        dim(1 - 0.08 * cover(seg(u, v, tip - 0.06, 0.12, tip + 0.25, h * 0.75, 0.02)));
    } else {
        // Where the lids meet: from corner to corner, lower in the middle, as high as the eye is open.
        const sag = 0.08 + 0.06 * Math.min(1.5, (Q.top + Q.bot) / 1.2);
        const meet = (kk) => -Q.bot * 0.18 - sag * (1 - kk * kk) + Q.lift * kk;
        const thick = Q.line * 0.7 + 0.025 + (Q.lashes ? 0.025 : 0) + 0.02 * clamp01(1 - Math.abs(k));
        d = Math.abs(k) <= 1 ? Math.abs(v - meet(k)) - thick
            : Math.hypot(u - Math.sign(k) * Q.rx, v - meet(Math.sign(k))) - thick * 0.75;
        // The crease of the upper lid, soft, where the top of the open eye was.
        if (Math.abs(k) < 1) dim(1 - 0.08 * clamp01(1 - Math.abs(v - (0.6 * eyeTop(Q, u) + 0.4 * meet(k) + 0.06)) / 0.07) * clamp01(1.2 - Math.abs(k)));
        // Lashes down from it, along the outer half.
        if (Q.lashes) {
            let best = 9;
            for (let i = 0; i < Q.lashes; i++) {
                const t = 0.12 + 0.86 * i / (Q.lashes - 1), bu = t * Q.rx, bv = meet(t), len = 0.14 + 0.08 * t;
                best = Math.min(best, seg(u, v, bu, bv, bu + len * (0.4 + 0.5 * t), bv - len * (0.9 - 0.4 * t), 0.02 + 0.01 * (1 - t)));
            }
            d = Math.min(d, best);
        }
        if (Q.wing) {
            const cu = Q.rx * 0.92, cv = meet(0.92) + 0.03, t = clamp01((u - cu) / Q.wing);
            d = Math.min(d, seg(u, v, cu, cv, cu + Q.wing, cv + Q.wing * 0.5, 0.01 + Q.line * 0.6 * (1 - t)));
        }
    }
    put(LASH, cover(d));
}

/** Where (x, y) is in the eye on its side: sets EU, EV (its units) and EH. */
let EU = 0, EV = 0, EH = 0;
function eyeLocal(L, x, y, side) {
    const dx = x - side * L.eyeX, u0 = side * dx, v0 = y - L.eyeY;
    EU = (u0 * L.cosE + v0 * L.sinE) / L.eyeS;
    EV = (-u0 * L.sinE + v0 * L.cosE) / L.eyeS;
    EH = dx / L.eyeS;
}

// ── Brows ───────────────────────────────────────────────────────────────────

function drawBrow(L, x, y, side) {
    const B = L.brow;
    if (B.kind === 'none') return;
    const dx = x - side * L.browX, u0 = side * dx, v0 = y - L.browY;
    const u = (u0 * L.cosB + v0 * L.sinB) / L.browS, v = (-u0 * L.sinB + v0 * L.cosB) / L.browS;
    if (u < -1.6 - (B.kind === 'uni' ? 2 : 0) || u > 1.7 || v < -0.6 || v > 0.8) return;
    const pts = L.browPts, w = B.w;
    let best = 9, bt = 0;
    for (let i = 0; i < 8; i++) {
        const ax = pts[i * 2], ay = pts[i * 2 + 1], bx = pts[i * 2 + 2], by = pts[i * 2 + 3];
        const vx = bx - ax, vy = by - ay, k = clamp01(((u - ax) * vx + (v - ay) * vy) / (vx * vx + vy * vy || 1));
        const t = (i + k) / 8, half = t < 0.5 ? w[0] + (w[1] - w[0]) * t * 2 : w[1] + (w[2] - w[1]) * (t - 0.5) * 2;
        const dd = Math.hypot(u - ax - vx * k, v - ay - vy * k) - half;
        if (dd < best) { best = dd; bt = t; }
    }
    if (B.kind === 'uni') {
        // On toward the middle of the face, to meet the other.
        const inner = (side * L.browX) * side / L.browS + 0.05;
        best = Math.min(best, seg(u, v, pts[0], pts[1], -inner, pts[1] - 0.1, w[0] * 0.75));
    }
    if (B.kind === 'dots') best = Math.min(Math.hypot(u + 0.35, v - 0.05) - 0.17, Math.hypot(u - 0.05, v - 0.07) - 0.15);
    if (B.kind === 'block') best = Math.max(Math.abs(u - 0.05) - 0.82, Math.abs(v - 0.02 - 0.03 * (1 - ((u - 0.05) / 0.8) ** 2)) - 0.15);
    if (B.kind === 'split' && Math.abs(bt - 0.62) < 0.05) best = Math.max(best, 0.06 - Math.abs(bt - 0.62) * 2);
    if (B.kind === 'bushy') best += 0.06 * (hash(Math.round(u * 14), Math.round(v * 14), 3) - 0.5);
    let a = cover(best * L.browS);
    if (a <= 0) return;
    // Its hairs: lighter and darker strands along it.
    const strands = B.kind === 'feather' ? 0.75 + 0.35 * Math.abs(Math.sin((u * 2.2 - v * 7) * 6))
        : 0.88 + 0.16 * Math.sin(u * 40 + v * 16 + hash(Math.round(u * 9), 0, 1) * 3);
    const edge = 1 - 0.15 * clamp01(1 + best / 0.06);
    const k = strands * edge * 0.95;
    put([L.browCol[0] * k, L.browCol[1] * k, L.browCol[2] * k], a * (B.kind === 'feather' ? 0.9 : 1));
}

// ── The mouth ───────────────────────────────────────────────────────────────

/** Lips round a mouth line y = f(x): an upper lip of deeper colour over it, a lower of soft colour under it. */
function lips(L, M, x, y, line, w) {
    const u = x / w;
    if (Math.abs(u) > 1.05) return;
    const k = clamp01(1 - u * u);
    const bottom = line - M.lipB * Math.pow(k, 0.7);
    const shine = 0.3 * spot(x, y, 0.05, line - M.lipB * 0.5, w * 0.35, M.lipB * 0.35 + 0.02);
    const lo = [L.lip[0] + (0.95 - L.lip[0]) * shine, L.lip[1] + (0.71 - L.lip[1]) * shine, L.lip[2] + (0.65 - L.lip[2]) * shine];
    put(lo, cover(bottom - y) * cover(y - line) * (L.lipstick ? 0.9 : 0.55));
    const top = line + (M.lipT + 0.035 * Math.exp(-(((Math.abs(x) - 0.17 * w / 0.72) / 0.1) ** 2)) * (M.lipT > 0.05 ? 1 : 0)) * Math.pow(k, 0.6);
    put([L.lip[0] * 0.92, L.lip[1] * 0.92, L.lip[2] * 0.92], cover(y - top) * cover(line - y) * (L.lipstick ? 0.9 : 0.5));
}

function drawMouth(L, x, y) {
    const M = L.mouth, S = L.mouthS;
    const mx = x / S, my = (y - L.mouthY) / S;
    if (Math.abs(mx) > 1.3 || my < -1.0 || my > 0.75) return;
    const dark = [L.lip[0] * 0.45, L.lip[1] * 0.4, L.lip[2] * 0.42];
    const lineOf = (xx) => M.curve * (xx / M.w) ** 2 + M.tilt * (xx / M.w);
    const closedLine = (xx, yy, w = M.w, thick = M.line) => {
        const u = xx / w;
        const ends = Math.min(Math.hypot(xx - w, yy - lineOf(w)), Math.hypot(xx + w, yy - lineOf(-w))) - thick * 0.8;
        return Math.abs(u) <= 1 ? Math.min(ends, Math.abs(yy - lineOf(xx)) - thick * (0.6 + 0.4 * clamp01(1 - u * u))) : ends;
    };
    switch (M.kind) {
        case 'closed': case 'tongue': case 'buck': case 'fangs': {
            lips(L, M, mx, my, lineOf(mx), M.w);
            put(dark, cover(closedLine(mx, my) * S));
            // The corners in a little shade.
            dim(1 - 0.07 * spot(Math.abs(mx), my, M.w + 0.08, lineOf(Math.sign(mx) * M.w) + 0.03, 0.12, 0.14));
            if (M.kind === 'tongue') {
                const d = Math.max(Math.hypot(mx / 0.24, (my + 0.12) / 0.26) - 1, -(my - lineOf(mx) + 0.01) / 0.1) * 0.24;
                put(TONGUE, cover(d * S));
                put([0.72, 0.33, 0.37], cover((Math.abs(mx) - 0.012) * S) * cover(d * S) * step(0.0, -0.2, my));
            }
            if (M.kind === 'buck') {
                const d = Math.max(Math.abs(Math.abs(mx) - 0.075) - 0.065, Math.abs(my - lineOf(mx) + 0.09) - 0.09);
                put(TEETH, cover(d * S));
                put([0.6, 0.55, 0.5], cover((Math.abs(mx) - 0.006) * S) * cover(d * S));
            }
            if (M.kind === 'fangs') {
                for (const s of [1, -1]) {
                    const cx = s * 0.28, base = lineOf(cx), t = clamp01((base - my) / 0.16);
                    const d = Math.max(Math.abs(mx - cx) - 0.055 * (1 - t), base - my - 0.16, my - base);
                    put(TEETH, cover(d * S));
                }
            }
            return;
        }
        case 'wavy': {
            const wave = 0.05 * Math.sin(mx * 11);
            if (Math.abs(mx) <= M.w) put(dark, cover((Math.abs(my - wave) - 0.035) * S));
            put(dark, cover((Math.min(Math.hypot(mx - M.w, my - 0.05 * Math.sin(M.w * 11)), Math.hypot(mx + M.w, my - 0.05 * Math.sin(-M.w * 11))) - 0.03) * S));
            return;
        }
        case 'cat': {
            // :3 — two little arcs, and a line in each corner.
            let d = 9;
            for (const s of [1, -1]) d = Math.min(d, Math.abs(Math.hypot(mx - s * 0.19, my - 0.08) - 0.19) - 0.03 + (my > 0.08 ? 9 : 0));
            put(dark, cover(d * S));
            return;
        }
        case 'pout': {
            const d = (Math.hypot(mx / 0.3, my / 0.22) - 1) * 0.22;
            put(L.lip, cover(d * S) * (L.lipstick ? 0.95 : 0.75));
            put([L.lip[0] * 0.8, L.lip[1] * 0.8, L.lip[2] * 0.8], cover(d * S) * step(0.0, 0.12, my) * 0.5);
            put(dark, cover((Math.abs(my) - 0.025) * S) * step(0.17, 0.08, Math.abs(mx)));
            put([1, 0.85, 0.82], 0.25 * spot(mx, my, 0.05, -0.1, 0.12, 0.05));
            return;
        }
        case 'o': {
            const d = (Math.hypot(mx / M.w, my / M.h) - 1) * Math.min(M.w, M.h);
            put(L.lip, cover((d - 0.07) * S) * (L.lipstick ? 0.95 : 0.6));
            put(MOUTH_IN, cover(d * S));
            put(TONGUE, cover(d * S) * cover((Math.hypot(mx / (M.w * 0.7), (my + M.h * 0.65) / (M.h * 0.45)) - 1) * 0.1 * S));
            return;
        }
        case 'open': {
            const u = mx / M.w, k = clamp01(1 - u * u);
            const up = M.up + (M.upEnd - M.up) * u * u;
            const lo = -M.lo * Math.pow(k, 0.85) + ((M.loEnd ?? M.upEnd) - 0) * u * u * (M.loEnd !== undefined ? 1 : 0.9);
            const inside = Math.max(my - up, lo - my, Math.abs(mx) - M.w);
            const dIn = Math.min(inside, Math.hypot(Math.abs(mx) - M.w, my - (M.upEnd + (M.loEnd ?? M.upEnd)) / 2) - 0.02);
            // The lips round it.
            const ring = cover((dIn - 0.075) * S);
            if (ring > 0) {
                put([L.lip[0] * 0.95, L.lip[1] * 0.93, L.lip[2] * 0.93], ring * (L.lipstick ? 0.9 : 0.55) * step(-0.02, 0.06, dIn + 0.02));
                if (my < lo) put(L.lip, cover((lo - M.lipB * 0.7 * k - my) * S) * (L.lipstick ? 0.9 : 0.5));
            }
            const a = cover(dIn * S);
            if (a <= 0) return;
            let r = MOUTH_IN[0], g = MOUTH_IN[1], b = MOUTH_IN[2];
            const depth = up - lo;
            if (M.tongue) { const t = cover((Math.hypot(mx / (M.w * 0.62), (my - lo - depth * 0.12) / (depth * 0.42)) - 1) * 0.12 * S) * M.tongue; r += (TONGUE[0] - r) * t; g += (TONGUE[1] - g) * t; b += (TONGUE[2] - b) * t; }
            let teeth = 0;
            if (M.teeth) teeth = Math.max(teeth, cover((up - M.teeth - my) * S) * cover((Math.abs(mx) - M.w * 0.86) * S));
            if (M.teethB) teeth = Math.max(teeth, cover((my - lo - M.teethB) * S) * cover((Math.abs(mx) - M.w * 0.8) * S));
            if (teeth > 0) {
                let tr = TEETH[0], tg = TEETH[1], tb = TEETH[2];
                if (M.gaps) { const gx = fract(mx * M.gaps / (2 * M.w) + 0.5); const gap = cover((Math.min(gx, 1 - gx) - 0.04) * 0.3 * S) * 0.5; tr -= gap; tg -= gap; tb -= gap; }
                if (M.gap && Math.abs(mx) < 0.035) teeth *= 0.1;
                r += (tr - r) * teeth; g += (tg - g) * teeth; b += (tb - b) * teeth;
            }
            C[0] += (r - C[0]) * a; C[1] += (g - C[1]) * a; C[2] += (b - C[2]) * a;
            put(dark, clamp01(cover((dIn) * S) - cover((dIn + 0.035) * S)) * 0.8);
            return;
        }
    }
}

// ── Marks and make-up ───────────────────────────────────────────────────────

function drawMarks(L, x, y) {
    const ax = Math.abs(x), s = L.skin, side = x < 0 ? -1 : 1;
    switch (L.mark) {
        case 1: {   // freckles over the cheeks and the bridge of the nose
            const k = Math.max(spot(ax, y, 1.75, 3.75, 1.25, 0.85), spot(ax, y, 0, 4.0, 0.8, 0.45));
            if (k <= 0.05) return;
            const gx = Math.floor(x / 0.24), gy = Math.floor(y / 0.24);
            for (let ix = gx - 1; ix <= gx + 1; ix++) for (let iy = gy - 1; iy <= gy + 1; iy++) {
                if (hash(ix, iy, 4) > 0.55) continue;
                const px = (ix + hash(ix, iy, 5)) * 0.24, py = (iy + hash(ix, iy, 6)) * 0.24;
                const r = 0.035 + 0.025 * hash(ix, iy, 7);
                put([s[0] * 0.66, s[1] * 0.5, s[2] * 0.38], 0.7 * k * cover(Math.hypot(x - px, y - py) - r));
            }
            return;
        }
        case 2: put(WARM, 0.32 * spot(ax, y, 2.3, 3.2, 1.0, 0.65)); return;
        case 3: put([s[0] * 0.35, s[1] * 0.25, s[2] * 0.2], cover(Math.hypot(x + 2.05, y - 2.85) - 0.09)); return;
        case 4: put([s[0] * 0.3, s[1] * 0.2, s[2] * 0.18], cover(Math.hypot(x - 0.78, y - L.mouthY - 0.62) - 0.065)); return;
        case 5: {   // three lines across the forehead
            if (y < 6.5 || y > 7.9 || ax > 2.4) return;
            let d = 9;
            for (const h of [6.85, 7.2, 7.55]) d = Math.min(d, Math.abs(y - h - 0.05 * (ax / 2.2) ** 2) - 0.022);
            dim(1 - 0.16 * cover(d) * step(2.4, 1.6, ax));
            return;
        }
        case 6: {   // laugh lines, and crow's feet at the corners of the eyes
            const n = seg(ax, y, 0.66, L.noseBase - 0.05, L.mouthS * 0.82 + 0.15, L.mouthY - 0.25, 0.025);
            dim(1 - 0.14 * cover(n));
            const ex = L.eyeX + 0.95 * L.eyeS;
            for (const a of [-0.35, 0, 0.35]) dim(1 - 0.12 * cover(seg(ax, y, ex, L.eyeY, ex + 0.35 * Math.cos(a), L.eyeY + 0.35 * Math.sin(a), 0.018)));
            return;
        }
        case 7: {   // bags under the eyes
            const v = y - (L.eyeY - 0.95 * L.eyeS), u = ax - L.eyeX;
            dim(1 - 0.12 * spot(u, v, 0, 0.05, 0.75, 0.22));
            dim(1 - 0.12 * cover(Math.abs(Math.hypot(u / 0.7, (v + 0.2) / 0.35) - 1) * 0.1 - 0.012) * step(0.0, -0.1, v));
            return;
        }
        case 8: dim(1 - 0.18 * cover(Math.abs(Math.hypot(ax - 0.98 * L.mouthS, y - L.mouthY - 0.05) - 0.09) - 0.02) * step(0, 0.04, ax - 0.98 * L.mouthS)); return;
        case 9: {   // a scar through the left brow
            if (x < 0) return;
            const d = seg(x, y, L.browX - 0.35, L.browY + 0.55, L.browX + 0.15, L.eyeY + 0.55, 0.035);
            put([s[0] * 1.08, s[1] * 0.92, s[2] * 0.9], cover(d));
            dim(1 - 0.12 * clamp01(cover(d - 0.035) - cover(d)));
            return;
        }
        case 10: {   // a scar across the right cheek, stitched
            if (x > 0) return;
            const d = seg(x, y, -2.8, 3.4, -1.4, 2.6, 0.03);
            put([s[0] * 0.85, s[1] * 0.55, s[2] * 0.55], cover(d));
            for (let i = 0; i < 5; i++) {
                const t = (i + 0.5) / 5, cx = -2.8 + 1.4 * t, cy = 3.4 - 0.8 * t;
                put([s[0] * 0.5, s[1] * 0.35, s[2] * 0.33], cover(seg(x, y, cx - 0.06, cy - 0.11, cx + 0.06, cy + 0.11, 0.015)));
            }
            return;
        }
        case 11: {   // a plaster across the bridge of the nose
            const u = x * 0.94 - (y - 4.15) * 0.34, v = x * 0.34 + (y - 4.15) * 0.94;
            const d = Math.max(Math.abs(u) - 0.85, Math.abs(v) - 0.2) - 0.06;
            const pad = Math.max(Math.abs(u) - 0.26, Math.abs(v) - 0.15);
            put(hex('#9c7a5a'), cover(d - 0.03));
            put(hex('#f0d9bb'), cover(d));
            put(hex('#e2c39c'), cover(pad) * cover(d));
            put(hex('#b48b62'), cover(d) * (hash(Math.round(u * 12), Math.round(v * 12), 2) > 0.8 && pad > 0 ? 0.6 : 0));
            return;
        }
        case 12: put(hex('#e2554f'), 0.3 * Math.max(spot(ax, y, 1.9, 3.6, 1.1, 0.6), spot(ax, y, 0, 3.7, 0.65, 0.65))); return;
        case 13: {   // whiskers
            let d = 9;
            for (const a of [-0.22, 0, 0.22]) d = Math.min(d, seg(ax, y, 1.25, 2.95 + a * 0.6, 2.75, 2.95 + a * 2.6, 0.022));
            put([0.18, 0.14, 0.12], cover(d));
            return;
        }
        case 14: {   // two stripes under each eye, in the make-up colour
            let d = 9;
            for (const o of [0, 0.36]) d = Math.min(d, seg(ax, y, L.eyeX - 0.55, L.eyeY - 1.15 - o, L.eyeX + 0.65, L.eyeY - 1.05 - o, 0.09));
            put(L.paint, cover(d) * 0.9);
            return;
        }
        case 15: {   // blushing: a pink flush, hatched
            const k = spot(ax, y, 2.2, 3.35, 0.85, 0.5);
            if (k <= 0) return;
            put([0.95, 0.5, 0.55], 0.4 * k);
            const h = fract((ax * 0.8 + y) / 0.28);
            put([0.88, 0.32, 0.42], 0.6 * k * cover((Math.abs(h - 0.5) - 0.08) * 0.28) * step(0.25, 0.6, k));
            return;
        }
    }
}

function drawMakeup(L, x, y, side) {
    const m = L.makeup;
    if (m === 0) return;
    if (m === 3) { put(L.paint, 0.35 * spot(Math.abs(x), y, 2.35, 3.25, 0.95, 0.55)); return; }
    eyeLocal(L, x, y, side);
    const P = L.eye.kind === 'eye' ? L.eye : EYES[0], u = EU, v = EV;
    const above = v - eyeTop(P, Math.max(-P.rx, Math.min(P.rx, u)));
    if (m === 1 || m === 4 || m === 6) {
        const k = step(0.55, 0.0, above) * step(-0.05, 0.08, above) * step(P.rx + 0.35, P.rx * 0.5, Math.abs(u - 0.1));
        put(L.paint, 0.78 * k);
        if (m === 6 && k > 0.1 && hash(Math.round(x * 30), Math.round(y * 30), 9) > 0.86) put([1, 0.97, 0.9], 0.8 * k);
    }
    if (m === 5) {
        const d = eyeSD(P, u, v);
        put([0.18, 0.15, 0.17], 0.55 * step(0.55, 0.0, d) * step(-0.02, 0.05, d));
    }
    if (m === 2 || m === 4) {
        const cu = P.rx * 0.92, cv = P.lift * 0.92 + 0.04;
        put(LASH, cover(seg(u, v, cu - 0.05, cv, cu + 0.45, cv + 0.24, 0.035) * L.eyeS));
    }
}

// ── The whole face ──────────────────────────────────────────────────────────

/**
 * Shade a point of the face — (x, y, z) in head units, its colour in `rgb`
 * (0 … 1, the skin as the skin layer painted it) — with every part of the
 * face that lies there. `aa` is a texel, in head units.
 */
export function shadeFace(L, x, y, z, rgb, aa = 0.1) {
    if (z < 0.6 || y < -0.3 || y > 8.6) return rgb;
    AA = aa;
    C[0] = rgb[0]; C[1] = rgb[1]; C[2] = rgb[2];
    const ax = Math.abs(x), side = x < 0 ? -1 : 1;
    // The face's own soft shading: cheeks a little warm; under the brow and over the eye a little
    // in shade; under the nose; a faint fold from the nose to beyond the mouth; the groove over the lip.
    put(WARM, (L.dark ? 0.1 : 0.16) * spot(ax, y, 2.35, 3.2, 0.85, 0.55));
    if (Math.abs(y - L.eyeY) < 2 && Math.abs(ax - L.eyeX) < 1.8) {
        eyeLocal(L, x, y, side);
        const P = L.eye.kind === 'eye' ? L.eye : EYES[0];
        dim(1 - 0.05 * spot(EU, EV, -0.1, P.top + 0.5, 1.25, 0.5));
        if (L.eye.kind === 'eye' && EV > -0.1 && !L.shut) dim(1 - 0.06 * clamp01(1 - Math.abs(eyeSD(P, EU, EV) - 0.13) / 0.08));
        dim(1 - 0.05 * spot(EU, EV, -P.rx - 0.1, 0, 0.22, 0.4));
    }
    const nb = L.noseBase;
    dim(1 - 0.12 * spot(ax, y, 0, nb - 0.12, 0.55 * L.noseS, 0.16));
    if (y < nb && y > L.mouthY - 0.5) {
        dim(1 - 0.045 * clamp01(1 - Math.max(0, seg(ax, y, 0.66, nb - 0.05, 1.0 * L.mouthS, L.mouthY - 0.15, 0)) / 0.16) * step(L.mouthY - 0.3, L.mouthY + 0.15, y));
        dim(1 - 0.04 * clamp01(1 - ax / 0.13) * step(L.mouthY + 0.15, L.mouthY + 0.3, y) * step(nb - 0.1, nb - 0.3, y));
    }
    if (L.mark) drawMarks(L, x, y);
    drawMakeup(L, x, y, side);
    // The eye on this side, the brows (a unibrow crosses the middle), the mouth.
    if (Math.abs(y - L.eyeY) < 1.9 * L.eyeS && Math.abs(ax - L.eyeX) < 1.9 * L.eyeS) {
        eyeLocal(L, x, y, side);
        AA = aa / L.eyeS;
        if (L.shut) drawShut(L, L.eye, EU, EV, L.shut === 2);
        else drawEye(L, L.eye, EU, EV, EH, side);
        AA = aa;
    }
    if (Math.abs(y - L.browY) < 1.1 * L.browS) drawBrow(L, x, y, side);
    if (Math.abs(y - L.mouthY) < 1.2 * L.mouthS && ax < 1.6 * L.mouthS) drawMouth(L, x, y);
    rgb[0] = C[0]; rgb[1] = C[1]; rgb[2] = C[2];
    return rgb;
}

/**
 * Whether anything with an edge is drawn near (x, y): an eye, a brow, the
 * mouth, a mark. Elsewhere the face is only soft shading, and a texel there
 * is shaded once rather than four times across (MobModels).
 */
export function faceBusy(L, x, y) {
    const ax = Math.abs(x);
    if (L.mark) return true;
    if (Math.abs(y - L.eyeY) < 1.9 * L.eyeS && Math.abs(ax - L.eyeX) < 1.9 * L.eyeS) return true;
    if (Math.abs(y - L.browY) < 1.1 * L.browS && (ax < L.browX + 1.8 * L.browS)) return true;
    return Math.abs(y - L.mouthY) < 1.2 * L.mouthS && ax < 1.6 * L.mouthS;
}

// ── Pictures for the Character screen ───────────────────────────────────────

/** The bit of the face each kind of choice's picture shows: [x0, x1, y0, y1], head units (y0 at the bottom). */
function frameOf(kind, L) {
    switch (kind) {
        case 'eyeType': { const r = L.eyeX + 1.6 * L.eyeS; return [-r, r, L.eyeY - 1.75 * L.eyeS, L.eyeY + 1.75 * L.eyeS]; }
        case 'browType': { const r = L.browX + 1.8 * L.browS; return [-r, r, L.browY - 1.6 * L.browS, L.browY + 0.9 * L.browS]; }
        case 'mouthType': return [-1.6 * L.mouthS, 1.6 * L.mouthS, L.mouthY - 1.05 * L.mouthS, L.mouthY + 0.72 * L.mouthS];
        default: return [-4.6, 4.6, -0.6, 8.6];
    }
}

/**
 * A picture of one choice of a face part (`kind`: eyeType, browType,
 * mouthType, mark, makeup) on the face of `look`, wearing an expression (EXPR) if asked: RGBA, `w` × `h`.
 */
export function drawPart(kind, index, look, w, h, expr = 0) {
    const v = { ...look, [kind]: index };
    const L = faceSetup(v, expr);
    let [x0, x1, y0, y1] = frameOf(kind, L);
    // Keep the frame's middle and widen it to the picture's shape.
    const want = w / h, have = (x1 - x0) / (y1 - y0);
    if (have < want) { const cx = (x0 + x1) / 2, half = (y1 - y0) * want / 2; x0 = cx - half; x1 = cx + half; }
    else { const cy = (y0 + y1) / 2, half = (x1 - x0) / want / 2; y0 = cy - half; y1 = cy + half; }
    const out = new Uint8ClampedArray(w * h * 4), px = (x1 - x0) / w, rgb = [0, 0, 0];
    const whole = kind === 'mark' || kind === 'makeup';
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        let r = 0, g = 0, b = 0, a = 0;
        const busy = whole || faceBusy(L, x0 + (i + 0.5) * px, y1 - (j + 0.5) * px), n = busy ? 4 : 1;
        for (let s = 0; s < n; s++) {
            const x = x0 + (i + (n === 1 ? 0.5 : 0.25 + 0.5 * (s & 1))) * px, y = y1 - (j + (n === 1 ? 0.5 : 0.25 + 0.5 * (s >> 1))) * px;
            // A whole face is an egg of skin; a part is shown on skin to the edges.
            let k = 1;
            if (whole) { const yy = (y - 4.2) / (y > 4.2 ? 4.4 : 4.6), xx = x / (4.15 - 0.9 * clamp01(-yy) ** 2); k = clamp01((1 - Math.hypot(xx, yy)) / (px * 0.3)); }
            if (k <= 0) continue;
            rgb[0] = L.skin[0]; rgb[1] = L.skin[1]; rgb[2] = L.skin[2];
            shadeFace(L, x, y, 3, rgb, px);   // seen from the front: the Quiddle's left (+x) is on the right
            r += rgb[0] * k; g += rgb[1] * k; b += rgb[2] * k; a += k;
        }
        const o = (j * w + i) * 4;
        if (a > 0) { out[o] = r / a * 255; out[o + 1] = g / a * 255; out[o + 2] = b / a * 255; out[o + 3] = a / n * 255; }
    }
    return out;
}

/** What of a look the face drawn on it depends on: looks that agree here have the same face. */
const FACE_KEYS = ['skin', 'eyeType', 'eyeColor', 'eyeSize', 'eyeSpace', 'eyeY', 'eyeTilt', 'browType', 'browColor', 'browSize', 'browSpace',
    'browY', 'browTilt', 'noseSize', 'noseY', 'mouthType', 'lipColor', 'mouthSize', 'mouthY', 'mark', 'makeup', 'makeupColor'];
export const faceKey = (v) => FACE_KEYS.map(k => v?.[k] ?? '').join('.');
