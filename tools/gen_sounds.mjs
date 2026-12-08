// Makes every one of the game's sounds (data/sounds/blocks, entities,
// ambiant, ui), all but the music.
//
//   node tools/gen_sounds.mjs [name …] [--wav]  (npm run sounds)
//
// There are no recordings (the user, 2026-12-05: "Remove the sound recordings
// (and the credits) and just use the synthesizer. Try to make all the sounds
// as realistic as possible"; for a day, 12-04 to 12-05, many were CC0
// recordings cut by a script).
//
// Nothing here is a recording, and nothing may sound like a machine either:
// each sound is built the way the thing itself makes it, at 44.1 kHz, and kept
// soft. What made the first set harsh is written down here so it stays out:
//
//   • No bare sine for anything that is not a whistle or a bubble. A grain of
//     grit, a board, a pane of glass is a short breath of noise through what
//     resonates (`ring`, `grains`) — a pure tone of a few thousandths of a
//     second is a blip, and forty of them are a modem.
//   • Nothing bright and dry. Every one-shot ends through `finish`: the top
//     taken off, the first thousandth of a second eased in, a little air round
//     it. The air is a real decay (noise dying away, convolved), not a handful
//     of comb filters, which ring like a tin.
//   • Quiet. Levels are well under full scale; a footstep is not an event.
//
//   • A footstep is a heel and then the ball of the foot; each is the dull
//     knock of a body's weight plus what the ground does — blades brushing,
//     grit turning, a board knocking, snow creaking.
//   • A voice is a throat and a mouth: a pulse train with the jitter and the
//     roughness of a real larynx, through resonances that move as the mouth
//     does. Every take of an animal is a different thing it says — a long moo,
//     a low murmur, a call that breaks — not one call at three pitches.
//   • Rain is a soft wash with drops on it: tens of thousands of them, each a
//     soft tick of its own colour, none nearer than a few metres. The wash
//     alone hissed, and the drops alone crackled.
//   • The weight of a foot is low noise, not a note (`body`); a board or a
//     rock that is knocked rings cleanly on a few low notes for a few
//     hundredths of a second (`ring` with `tone`).
//   • Birds are far off, in trees, and say little.
//
// Thunder is not here: it is made as it happens (src/scripts/WeatherAudio.js).
//
// Deterministic: a seed per name. Files are named <sound>_<take>.<ext>; the
// game plays any take of a sound (src/scripts/Sound.js), so a recording saved
// under the same name replaces a made one. Written as Ogg Vorbis when ffmpeg
// is on the PATH, else as WAV (--wav keeps WAV regardless). WW_SOUND_OUT=<dir>
// writes somewhere else to listen first.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SR = 44100;
const OUT = process.env.WW_SOUND_OUT ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'sounds');
const KEEP_WAV = process.argv.includes('--wav');
const ONLY = process.argv.slice(2).filter(a => !a.startsWith('--'));
const HAVE_FFMPEG = !KEEP_WAV && spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;

// ── Numbers ──────────────────────────────────────────────────────────────────

const TAU = Math.PI * 2;
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const db = (d) => 10 ** (d / 20);
const secs = (s) => Math.max(1, Math.round(s * SR));

function seedOf(name) {
    let h = 0x811c9dc5;
    for (let i = 0; i < name.length; i++) { h ^= name.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return h >>> 0;
}
/** A seeded source of numbers: r() in [0, 1), r.range, r.gauss, r.pick. */
function rng(seed) {
    let a = seed >>> 0;
    const r = () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    r.range = (lo, hi) => lo + (hi - lo) * r();
    r.gauss = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(TAU * r());
    r.pick = (list) => list[Math.floor(r() * list.length)];
    r.log = (lo, hi) => lo * (hi / lo) ** r();          // even over octaves
    return r;
}

// ── Signals ──────────────────────────────────────────────────────────────────

const zeros = (s) => new Float32Array(secs(s));

function white(n, r) {
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = r() * 2 - 1;
    return x;
}
/** Pink noise (Paul Kellet's filter). */
function pink(n, r) {
    const x = new Float32Array(n);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < n; i++) {
        const w = r() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520; b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.0168980;
        x[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
    }
    return x;
}
function brown(n, r) {
    const x = new Float32Array(n);
    let v = 0;
    for (let i = 0; i < n; i++) { v = (v + (r() * 2 - 1) * 0.02) * 0.999; x[i] = v * 3.5; }
    return x;
}

/** RBJ biquad coefficients [b0, b1, b2, a1, a2]. */
function coefs(type, f, q, gain = 0) {
    const w = TAU * clamp(f, 10, SR * 0.45) / SR, cw = Math.cos(w), sw = Math.sin(w), al = sw / (2 * q);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'lp')      { b1 = 1 - cw; b0 = b2 = b1 / 2; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
    else if (type === 'hp') { b1 = -(1 + cw); b0 = b2 = -b1 / 2; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
    else if (type === 'bp') { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }   // peak gain 1
    else {                                                                                            // 'peak'
        const A = 10 ** (gain / 40);
        b0 = 1 + al * A; b1 = -2 * cw; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cw; a2 = 1 - al / A;
    }
    return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}
/**
 * Filter a signal. `f` (and `q`) may be functions of time in seconds, for a
 * filter that moves; they are read every 32 samples.
 */
function filt(x, type, f, q = 0.707, gain = 0) {
    const y = new Float32Array(x.length), moving = typeof f === 'function' || typeof q === 'function';
    let c = moving ? null : coefs(type, f, q, gain), x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) {
        if (moving && (i & 31) === 0) {
            const t = i / SR;
            c = coefs(type, typeof f === 'function' ? f(t) : f, typeof q === 'function' ? q(t) : q, gain);
        }
        const v = c[0] * x[i] + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2;
        x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
    }
    return y;
}
const band = (x, lo, hi) => filt(filt(x, 'hp', lo), 'lp', hi);

/** x times an envelope given as a function of seconds. */
function shape(x, env) {
    for (let i = 0; i < x.length; i++) x[i] *= env(i / SR);
    return x;
}
/** Up in `a` seconds, then dying away with time constant `d`. */
const strike = (a, d) => (t) => (t < a ? t / a : Math.exp(-(t - a) / d));
/** Add `x` into `out` from `at` seconds, times `gain`. */
function add(out, x, at = 0, gain = 1) {
    const o = Math.round(at * SR);
    for (let i = Math.max(0, -o); i < x.length && i + o < out.length; i++) out[i + o] += x[i] * gain;
    return out;
}
function peak(x) { let p = 0; for (let i = 0; i < x.length; i++) p = Math.max(p, Math.abs(x[i])); return p; }
function rms(x) { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i]; return Math.sqrt(s / x.length); }
/** Gently rounds off what goes past ±1 instead of cutting it square. */
function soften(x, drive = 1) {
    for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * drive);
    return x;
}
function fade(x, a = 0.002, b = 0.01) {
    const na = secs(a), nb = secs(b), n = x.length;
    for (let i = 0; i < na && i < n; i++) x[i] *= i / na;
    for (let i = 0; i < nb && i < n; i++) x[n - 1 - i] *= i / nb;
    return x;
}
/** Cut the silence off the end (keeping a little), so files are no longer than their sound. */
function trim(chans, floor = 0.0012) {
    const n = chans[0].length;
    let end = n - 1;
    while (end > 0 && chans.every(c => Math.abs(c[end]) < floor)) end--;
    end = Math.min(n, end + secs(0.03));
    return chans.map(c => fade(c.slice(0, end), 0.001, 0.02));
}

/**
 * A dull knock: a low note dying fast, eased in over a few thousandths of a
 * second (a foot is soft), and starting only a shade sharp (`drop`) — any
 * more and it is a drum machine, not a foot.
 */
function thump(out, at, f, drop, decay, gain) {
    const n = secs(decay * 7), o = Math.round(at * SR);
    let ph = 0;
    for (let i = 0; i < n && i + o < out.length; i++) {
        const t = i / SR;
        ph += TAU * f * (1 + drop * 0.12 * Math.exp(-t / 0.005)) / SR;
        out[i + o] += Math.sin(ph) * Math.exp(-t / decay) * smooth(t / 0.004) * gain;
    }
}
/**
 * Something ringing: [frequency, time constant, level] each — a resonance
 * set going by a strike a cycle or two long. `tone` says what the strike is:
 * 0, a breath of noise (grit, glass: no two alike, none a pure note); 1, one
 * clean push (a board, a rock: a hard thing knocked does ring on its own
 * notes, and noise there makes it fuzz instead of knock).
 */
function ring(out, at, modes, gain, r = null, tone = 0) {
    const o = Math.round(at * SR), rr = r ?? rng(seedOf('ring') + Math.round(at * 1e5));
    for (const [f, d, a] of modes) {
        const n = secs(d * 7), w = TAU * f / SR;
        // A two-pole resonator whose ring dies with time constant d.
        const rad = Math.exp(-1 / (d * SR)), a1 = -2 * rad * Math.cos(w), a2 = rad * rad;
        const push = Math.max(8, Math.round(SR / f * 1.5));        // the strike lasts a cycle or two
        const norm = Math.sin(w) / Math.sqrt(push / 12);          // as loud whatever the note
        const clean = tone * Math.sqrt(push / 12) * 4 / push;
        let y1 = 0, y2 = 0;
        for (let i = 0; i < n && i + o < out.length; i++) {
            const win = i < push ? Math.sin(Math.PI * i / push) : 0;
            const x = win * ((rr() * 2 - 1) * (1 - tone) + clean);
            const y = x - a1 * y1 - a2 * y2;
            y2 = y1; y1 = y;
            out[i + o] += y * norm * a * gain;
        }
    }
}
/**
 * The weight of something landing, as a thing with no note: low noise, up in
 * a few thousandths of a second and gone in a few hundredths. A foot on earth
 * is this and not a drum — `thump` alone, a sine, is what a drum machine does.
 */
function body(out, r, at, f, decay, gain) {
    const n = secs(0.006 + decay * 7);
    const x = shape(filt(filt(white(n, r), 'lp', f * 2.2, 0.6), 'lp', f * 3, 0.6), strike(0.005, decay));
    add(out, x, at, gain * 3.2);
    thump(out, at, f, 0.5, decay * 0.8, gain * 0.35);
}
/**
 * Many small things giving way one after another — grit, blades, crystals:
 * `count` grains over `spread` seconds (most of them early when `early` > 1),
 * each a tick of noise in a band of its own between the two frequencies.
 */
function grains(out, r, at, { count, spread, early = 1.6, freq, decay, gain }) {
    for (let k = 0; k < count; k++) {
        const t = at + spread * r() ** early;
        const f = r.log(freq[0], freq[1]), d = r.range(decay[0], decay[1]) * 1.6;
        const n = secs(d * 6), o = Math.round(t * SR), g = gain * r.range(0.3, 1) * (1 - 0.6 * (t - at) / spread) * 2.2;
        // Noise through a wide band-pass (two one-pole filters), up in half a millisecond.
        const kl = 1 - Math.exp(-TAU * f * 1.5 / SR), kh = 1 - Math.exp(-TAU * f * 0.6 / SR);
        let lp = 0, hp = 0;
        for (let i = 0; i < n && i + o < out.length; i++) {
            const tt = i / SR;
            lp += ((r() * 2 - 1) - lp) * kl;
            hp += (lp - hp) * kh;
            if (i + o >= 0) out[i + o] += (lp - hp) * Math.exp(-tt / d) * Math.min(1, tt / 0.0005) * g;
        }
    }
}
/** A burst of noise between two frequencies, up in `a` and away in `d`. */
function hiss(out, r, at, lo, hi, a, d, gain) {
    const x = shape(band(white(secs(a + d * 6), r), lo, hi), strike(a, d));
    add(out, x, at, gain);
}

// ── Air ──────────────────────────────────────────────────────────────────────

/** In-place radix-2 FFT of (re, im); `inv` for the inverse (unscaled). */
function fft(re, im, inv) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
        let bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
        const ang = (inv ? -TAU : TAU) / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
        for (let i = 0; i < n; i += len) {
            let cr = 1, ci = 0;
            for (let k = 0; k < half; k++) {
                const a = i + k, b = a + half;
                const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
                re[b] = re[a] - xr; im[b] = im[a] - xi;
                re[a] += xr; im[a] += xi;
                const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
            }
        }
    }
}
function convolve(x, h) {
    const m = x.length + h.length - 1;
    let n = 1; while (n < m) n <<= 1;
    const ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
    ar.set(x); br.set(h);
    fft(ar, ai, false); fft(br, bi, false);
    for (let i = 0; i < n; i++) {
        const r = ar[i] * br[i] - ai[i] * bi[i];
        ai[i] = ar[i] * bi[i] + ai[i] * br[i]; ar[i] = r;
    }
    fft(ar, ai, true);
    const y = new Float32Array(m);
    for (let i = 0; i < m; i++) y[i] = ar[i] / n;
    return y;
}
/**
 * What a place does to a sound, as the sound it would make of one clap: noise
 * dying away over `t60` seconds, the top of it faster (`damp` 0 … 1), building
 * up over the first hundredth of a second. That is what a wood, a room or a
 * cave gives back — thousands of reflections, none of them to be picked out.
 * (Four comb filters stood in for it once, and rang like a tin.)
 */
const _places = new Map();
function clap({ t60 = 1.2, damp = 0.5, offset = 0 }) {
    const key = `${t60}/${damp}/${offset}`;
    let h = _places.get(key);
    if (h) return h;
    const r = rng(seedOf('place' + key)), n = secs(t60 * 1.15);
    const w = white(n, r), low = filt(w, 'lp', 1100, 0.6);
    h = new Float32Array(n);
    let e = 0;
    for (let i = 0; i < n; i++) {
        const t = i / SR, up = smooth(t / 0.012);
        h[i] = (low[i] * Math.exp(-6.91 * t / t60) + (w[i] - low[i]) * 0.7 * Math.exp(-6.91 * t / (t60 * (1 - 0.75 * damp)))) * up;
        e += h[i] * h[i];
    }
    e = Math.sqrt(e) || 1;
    for (let i = 0; i < n; i++) h[i] /= e;
    fade(h, 0, 0.05);
    _places.set(key, h);
    return h;
}
function reverb(x, opts) { return convolve(x, clap(opts)); }
/** The dry sound with a little of a place round it; `keep` holds its length (a loop), else the tail is let ring out. */
function inSpace(x, opts, mix, keep = false) {
    const wet = reverb(x, opts);
    const y = new Float32Array(keep ? x.length : wet.length);
    for (let i = 0; i < y.length; i++) y[i] = (i < x.length ? x[i] : 0) + wet[i] * mix;
    return y;
}

// ── Ground and blocks ────────────────────────────────────────────────────────
//
// Made the way the thing itself makes its sound (the user, 2026-12-05: no
// recordings, "make all the sounds as realistic as possible"):
//
//   • What is made of many small pieces — sand, gravel, snow, dry leaves, the
//     crumbs of earth — is many small collisions. `shaker` is Perry Cook's
//     PhISEM (physically informed stochastic event modelling): while the
//     ground is pressed it has energy, collisions happen at random as often as
//     that energy says, each adds a little sound that dies in a millisecond or
//     two, and that sound is noise through the resonances of the pieces —
//     retuned a little at every collision, since no grain is like the last.
//     That is how gravel crunches and sand hushes without either being a
//     recording or a note.
//   • What is hard — rock, boards, glass — is struck: a pulse a fraction of a
//     millisecond long (`snap`, which is what makes it sound hard: the old
//     made set had none and every hard thing was a dull knock), the thing's
//     own few notes dying in milliseconds (`ring`), and the weight behind it
//     (`body`).
//   • A foot is a heel and then the ball of the foot (`footEnergy`), and a
//     shoe on hard ground slides a little as it comes down and pushes off
//     (`scrape`: friction is stick and slip, not a steady hiss).
//   • Each part is brought to its own level before they are added (`part`),
//     so the balance is said in decibels and does not hang on how loud each
//     generator happens to come out.

/**
 * PhISEM: collisions at random while there is energy. `energy(t)`: 0 … 1 at
 * `t` seconds; `rate`: collisions a second at full energy; `decay`: how fast
 * each collision's sound dies (s); `res`: [[Hz, Q, level, spread], …] the
 * resonances of the pieces, each retuned by `spread` (in octaves, roughly) at
 * every collision; `size`: how hard a collision is, [least, most].
 */
function shaker(r, dur, { energy, rate, decay, res, size = [0.25, 1] }) {
    const n = secs(dur), out = new Float32Array(n), kd = Math.exp(-1 / (decay * SR));
    const F = res.map(([f, q]) => ({ c: coefs('bp', f, q), x1: 0, x2: 0, y1: 0, y2: 0 }));
    let exc = 0;
    for (let i = 0; i < n; i++) {
        const e = energy(i / SR);
        exc *= kd;
        if (e > 0 && r() < rate * e / SR) {
            exc += r.range(size[0], size[1]) * Math.sqrt(e);
            for (let k = 0; k < res.length; k++) {
                const [f, q, , spread = 0.3] = res[k];
                F[k].c = coefs('bp', f * Math.exp(r.gauss() * spread * 0.69), q);
            }
        }
        const x = (r() * 2 - 1) * exc;
        let y = 0;
        for (let k = 0; k < F.length; k++) {
            const s = F[k], c = s.c;
            const v = c[0] * x + c[1] * s.x1 + c[2] * s.x2 - c[3] * s.y1 - c[4] * s.y2;
            s.x2 = s.x1; s.x1 = x; s.y2 = s.y1; s.y1 = v;
            y += v * res[k][2];
        }
        out[i] = y;
    }
    return out;
}
/** Up in `a` seconds and dying with time constant `d`; 0 before 0. */
const pulse = (t, a, d) => (t < 0 ? 0 : t < a ? t / a : Math.exp(-(t - a) / d));
/** A foot: the heel's weight, then the ball of the foot `gap` later, pushing off; `hold`: how long each presses. */
const footEnergy = (gap, toe, hold) => (t) => Math.min(1, pulse(t, 0.005, hold) + toe * pulse(t - gap, 0.014, hold * 1.4));
/**
 * The first instant of a hard thing striking a hard thing: noise a fraction
 * of a millisecond long, brightest about `f`.
 */
function snap(r, f, width = 0.0004) {
    const n = secs(width * 3), x = new Float32Array(secs(0.02));
    for (let i = 0; i < n; i++) x[i] = (r() * 2 - 1) * Math.sin(Math.PI * i / n) ** 2;
    return filt(filt(x, 'bp', f, 0.7), 'hp', f * 0.25);
}
/**
 * A shoe or a tool sliding on something hard: friction sticks and slips, so
 * it is noise in little uneven bursts, not a hiss. `env(t)` its strength.
 */
function scrape(r, dur, lo, hi, env) {
    const n = secs(dur), x = band(white(n, r), lo, hi);
    let g = 0, target = 0, next = 0;
    for (let i = 0; i < n; i++) {
        if (i >= next) { target = r() < 0.7 ? r.range(0.3, 1) : r.range(0, 0.15); next = i + secs(r.range(0.0008, 0.003)); }
        g += (target - g) * 0.08;
        x[i] *= g * env(i / SR);
    }
    return x;
}
/** The dull weight of something landing: low noise with no note in it, and a little of one (see `body`). */
function weight(r, f, decay) {
    const x = zeros(0.006 + decay * 8);
    body(x, r, 0, f, decay, 1);
    return x;
}
/** Things ringing (see `ring`), on their own. */
function rung(r, modes, tone, dur = 0.4) {
    const x = zeros(dur);
    ring(x, 0, modes, 1, r, tone);
    return x;
}
/** Add `x` into `out` at `at` seconds, brought to `dB` below a peak of 1 first. */
function part(out, x, at, dB) {
    const p = peak(x) || 1;
    return add(out, x, at, db(dB) / p);
}

const WOOD_MODES = [[235, 0.04, 0.7], [388, 0.032, 0.6], [640, 0.022, 0.38], [1040, 0.013, 0.2], [1720, 0.007, 0.1]];
/**
 * What each kind of ground does. `top`: nothing much above it is kept;
 * `level`: how loud its files are, against the others.
 *   thud   [Hz, decay s, dB]   the weight coming down
 *   grain  a shaker: what its pieces do under a foot (rate, decay, res) and dB
 *   hold   how long a foot presses it (s): the grains go on that long
 *   snap   [Hz, dB]  hard ground: the strike itself;  modes, tone: what rings
 *   scrape [lo Hz, hi Hz, dB]  a sole sliding on it
 *   swish  [lo Hz, hi Hz, dB]  blades brushing the foot (grass)
 *
 * What each is meant to sound like, so a change can be judged against it:
 *   grass   a soft press and blades brushing the shoe: "fff", and a little crackle
 *   dirt    a dull, dead thud with crumbs giving way under it
 *   stone   a short, hard "tk": the heel's strike on rock, a scuff of grit after
 *   sand    a dry hush that crunches faintly: the foot sinking, grains sliding
 *   gravel  a crunch: stones grinding over each other, rich and uneven
 *   wood    a hollow knock: a board's few low notes, gone in a twentieth of a second
 *   snow    a crump as it packs, squeaky, with a low weight in it
 *   leaves  a crisp crackle of dry leaves
 *   glass   a hard, bright tap with a little ring
 */
const GROUND = {
    grass:  { top: 7500, level: 0.78, thud: [72, 0.03, -6], hold: 0.06, swish: [1300, 6000, -4],
              grain: { rate: 1300, decay: 0.0011, res: [[2600, 1.6, 1, 0.4], [5200, 2, 0.5, 0.3], [1300, 1.4, 0.35, 0.3]], dB: -8 } },
    dirt:   { top: 5500, thud: [86, 0.03, 0], hold: 0.05, scrape: [250, 1600, -14],
              grain: { rate: 650, decay: 0.0022, res: [[700, 1.6, 1, 0.4], [1700, 1.8, 0.5, 0.4]], dB: -7 } },
    stone:  { top: 9000, thud: [150, 0.008, -12], hold: 0.025, snap: [2600, 0], scrape: [1800, 6500, -11], tone: 0.4,
              modes: [[1950, 0.004, 0.5], [3300, 0.003, 0.4], [5200, 0.002, 0.25], [820, 0.006, 0.35]],
              grain: { rate: 450, decay: 0.0008, res: [[3200, 2, 1, 0.4], [5600, 2, 0.5, 0.3]], dB: -15 } },
    sand:   { top: 8000, level: 0.82, thud: [62, 0.03, -11], hold: 0.08,
              grain: { rate: 7000, decay: 0.0005, res: [[1500, 0.9, 1, 0.5], [3400, 1.1, 0.6, 0.4], [700, 1, 0.45, 0.3]], dB: 0 } },
    gravel: { top: 8500, thud: [88, 0.025, -7], hold: 0.075,
              grain: { rate: 2400, decay: 0.0018, res: [[1000, 2.4, 1, 0.5], [2300, 2.4, 0.7, 0.5], [4300, 2.2, 0.35, 0.4]], size: [0.1, 1], dB: 0 } },
    wood:   { top: 8000, thud: [125, 0.018, -6], hold: 0.03, snap: [1900, -2], scrape: [700, 3500, -17], tone: 0.85, modes: WOOD_MODES,
              grain: { rate: 120, decay: 0.002, res: [[1200, 2, 1, 0.3]], dB: -22 } },
    snow:   { top: 6500, level: 0.8, thud: [60, 0.04, -7], hold: 0.1, squeak: true,
              grain: { rate: 1100, decay: 0.0026, res: [[650, 3, 1, 0.25], [1450, 3.5, 0.8, 0.25], [2900, 3, 0.4, 0.25]], dB: 0 } },
    leaves: { top: 8500, level: 0.85, thud: [68, 0.02, -12], hold: 0.09,
              grain: { rate: 3800, decay: 0.0008, res: [[2300, 1.2, 1, 0.5], [4900, 1.5, 0.6, 0.4], [1100, 1, 0.3, 0.3]], dB: 0 } },
    glass:  { top: 9500, thud: [160, 0.008, -12], hold: 0.02, snap: [4200, 0], tone: 0.5,
              modes: [[1730, 0.03, 0.45], [3240, 0.022, 0.3], [4650, 0.014, 0.18], [2480, 0.02, 0.2]],
              grain: { rate: 80, decay: 0.001, res: [[5000, 2, 1, 0.3]], dB: -22 } },
};

/**
 * What a ground does when something meets it once: the weight, the strike,
 * what rings, the pieces under it, a slide. `e`: the energy (a foot's, a
 * tool's), `w`: how hard, `len`: how long to make room for.
 */
function meet(name, r, { e, w = 1, len = 0.5, hold = 1, k = 1, ringK = 1, grainK = 1 }) {
    const g = GROUND[name], out = zeros(len);
    part(out, weight(r, g.thud[0] * k, g.thud[1]), 0.003, g.thud[2] + 20 * Math.log10(w));
    if (g.snap) part(out, snap(r, g.snap[0] * k * r.range(0.9, 1.1)), 0.003, g.snap[1] + 20 * Math.log10(w));
    if (g.modes) part(out, rung(r, g.modes.map(([f, d, a]) => [f * k * r.range(0.97, 1.03), d * ringK, a]), g.tone), 0.003, -4 + 20 * Math.log10(w));
    if (g.grain) {
        const gr = shaker(r, len, { ...g.grain, rate: g.grain.rate * grainK, energy: e });
        part(out, gr, 0, g.grain.dB + 20 * Math.log10(w));
    }
    if (g.scrape) part(out, scrape(r, Math.min(len, 0.2), g.scrape[0], g.scrape[1], (t) => pulse(t - 0.004, 0.01, 0.03 * hold)), 0, g.scrape[2] + 20 * Math.log10(w));
    if (g.swish) {
        const sw = shape(filt(white(secs(0.25), r), 'bp', (t) => lerp(g.swish[0], g.swish[1], Math.min(1, t / 0.12)), 0.9), (t) => pulse(t, 0.02, 0.05 * hold));
        part(out, sw, 0, g.swish[2] + 20 * Math.log10(w));
    }
    // Snow packs with a squeak: a band of noise sliding up, as crystals grind.
    if (g.squeak) {
        const f0 = r.range(420, 600), d = r.range(0.12, 0.2);
        const sq = shape(filt(white(secs(d), r), 'bp', (t) => f0 + 900 * t, 3), (t) => Math.sin(Math.PI * clamp(t / d, 0, 1)) ** 1.5);
        part(out, sq, 0.015, -12 + 20 * Math.log10(w));
    }
    return out;
}

/** One foot coming down: the heel, then the ball of the foot a moment after. */
function step(name, r) {
    const g = GROUND[name], gap = r.range(0.06, 0.1), k = r.range(0.92, 1.08);
    const out = meet(name, r, { e: footEnergy(gap, r.range(0.45, 0.7), g.hold), k, len: 0.45, ringK: 0.8 });
    // The ball of the foot on hard ground: a second, softer strike.
    if (g.snap) {
        part(out, snap(r, g.snap[0] * k * 1.15), gap, g.snap[1] - r.range(7, 10));
        if (g.modes) part(out, rung(r, g.modes.map(([f, d, a]) => [f * k * 1.05, d * 0.7, a]), g.tone), gap, -12);
    }
    return [out];
}

/** A tool striking it once. */
function hit(name, r) {
    const g = GROUND[name], k = r.range(0.9, 1.1);
    const out = meet(name, r, { e: (t) => pulse(t, 0.002, g.hold * 0.6), w: 1, k: k * 1.15, len: 0.45, ringK: 1.5, hold: 0.6 });
    // Rock under a pick: the steel rings a moment, and chips fly off it.
    if (name === 'stone') {
        part(out, rung(r, [[2450 * k, 0.03, 1], [4150 * k, 0.02, 0.6], [6350 * k, 0.012, 0.3]], 0.3), 0.003, -14);
        part(out, shaker(r, 0.3, { energy: (t) => pulse(t - 0.01, 0.003, 0.05), rate: 900, decay: 0.0012, res: [[2600, 2, 1, 0.4], [4800, 2, 0.5, 0.3], [1300, 2, 0.4, 0.3]] }), 0, -9);
    }
    return [out];
}

/** It gives way: a crack, and what it was made of falling in. */
function breakUp(name, r) {
    const g = GROUND[name], k = r.range(0.92, 1.08);
    // What gives way goes on giving way for a while: more energy, for longer, than a step.
    const e = (t) => Math.min(1, pulse(t, 0.003, 0.05) + 0.55 * pulse(t - 0.04, 0.03, 0.16));
    const out = meet(name, r, { e, w: 1, k: k * 0.95, len: 0.9, ringK: 1.6, grainK: name === 'stone' ? 3 : 1.4 });
    if (name === 'glass') {
        // Shards: each rings on its own note, and they land over a third of a second.
        for (let i = 0; i < 24; i++) {
            const f = r.log(1500, 6500), t = 0.004 + 0.34 * r() ** 1.8;
            part(out, rung(r, [[f, r.range(0.015, 0.07), 1], [f * 1.9, 0.01, 0.25]], 0.2, 0.3), t, -r.range(8, 20));
            if (r() < 0.5) part(out, snap(r, f * 1.3), t, -r.range(12, 22));
        }
    } else if (name === 'wood') {
        // Wood splits: a few sharp cracks along the grain, then the pieces knocking together.
        for (let i = 0; i < 5; i++) {
            const t = 0.004 + 0.09 * r(), f = r.range(700, 1600);
            part(out, snap(r, f * 1.5, 0.0006), t, -r.range(3, 9));
            part(out, rung(r, [[f, 0.006, 1], [f * 2.3, 0.003, 0.4]], 0.6, 0.1), t, -r.range(8, 14));
        }
        for (let i = 0; i < 6; i++) {
            const f = r.range(240, 620), t = 0.06 + 0.3 * r();
            part(out, rung(r, [[f, 0.025, 1], [f * 1.7, 0.016, 0.5]], 0.85, 0.2), t, -r.range(9, 16));
            part(out, snap(r, 1600), t, -r.range(14, 20));
        }
    } else {
        // The heavier pieces settle: a few low knocks, and on rock a clack as lumps meet.
        for (let i = 0; i < 5; i++) {
            const t = 0.04 + 0.28 * r();
            part(out, weight(r, g.thud[0] * r.range(1.3, 2.4), 0.01), t, g.thud[2] - r.range(8, 14));
            if (name === 'stone') {
                const f = r.range(600, 1800);
                part(out, snap(r, f * 2), t, -r.range(6, 12));
                part(out, rung(r, [[f, 0.007, 1], [f * 1.8, 0.004, 0.4]], 0.7, 0.1), t, -r.range(10, 16));
            }
        }
        // Grass tears up by its roots.
        if (name === 'grass') part(out, scrape(r, 0.25, 900, 4500, (t) => pulse(t - 0.01, 0.03, 0.08)), 0, -6);
    }
    return [out];
}

/** Set down: one firm meeting, without the roll of a foot. */
function place(name, r) {
    const g = GROUND[name], k = r.range(0.9, 1.06);
    const out = meet(name, r, { e: (t) => pulse(t, 0.003, g.hold * 0.8), w: 1, k: k * 0.88, len: 0.4, ringK: 1.2, hold: 0.7 });
    return [out];
}

/**
 * Doors and gates, opened and shut. What each is meant to be:
 *   door_open   the latch lifting (a small, dull metal tick), then the hinges
 *               turning — friction sticking and slipping, each slip setting
 *               the door's wood ringing low: a short, soft creak, not a squeal
 *   door_close  the door swinging to (a breath of air), the slab of it meeting
 *               the frame — a hollow wooden knock, the deepest of these — and
 *               the latch dropping into its catch just after
 *   gate_open   a lighter thing: the bolt of a metal latch drawn, a little
 *               creak of thinner wood
 *   gate_close  the rails knocking against the post (higher and shorter than
 *               a door) and the latch falling with a small clank
 */
const DOOR = [[118, 0.05, 1], [196, 0.042, 0.8], [310, 0.032, 0.55], [495, 0.022, 0.32], [790, 0.013, 0.16]];
const GATE = [[240, 0.03, 1], [385, 0.024, 0.7], [610, 0.016, 0.45], [980, 0.01, 0.2]];

/** Hinges turning: `rate` slips a second (from, to), each ringing what it turns in. */
function creak(out, r, at, dur, rate0, rate1, modes, gain) {
    let t = 0;
    while (t < dur) {
        const k = t / dur, env = Math.sin(Math.PI * k) ** 0.8;
        ring(out, at + t, modes.map(([f, d, a]) => [f * r.range(0.97, 1.03), d, a]), gain * env * r.range(0.55, 1), r, 0.65);
        t += 1 / (lerp(rate0, rate1, k) * r.range(0.8, 1.2));
    }
}
/** A latch: a short knock of metal, dull, on a few notes of its own. */
function latch(out, r, at, f, gain) {
    ring(out, at, [[f, 0.006, 1], [f * 1.53, 0.0045, 0.55], [f * 2.31, 0.003, 0.3]], gain, r, 0.55);
    hiss(out, r, at, 1500, 4200, 0.0008, 0.004, gain * 0.25);
}
function doorSound(kind, r) {
    const out = zeros(1.0), k = r.range(0.94, 1.06);
    const wood = (set, s = 1) => set.map(([f, d, a]) => [f * k * s, d, a]);
    if (kind === 'door_open') {
        latch(out, r, 0.004, 1650 * k, 0.32);
        creak(out, r, 0.05, r.range(0.32, 0.45), r.range(48, 60), r.range(80, 105), wood(DOOR, 2.1), 0.075);
        hiss(out, r, 0.08, 180, 900, 0.12, 0.12, 0.05);            // the air it moves
    } else if (kind === 'door_close') {
        hiss(out, r, 0.003, 160, 800, 0.06, 0.05, 0.08);
        const at = 0.07;
        body(out, r, at, 72 * k, 0.03, 1);                             // the slab of it, against the frame
        ring(out, at, wood(DOOR), 0.85, r, 0.85);
        latch(out, r, at + r.range(0.022, 0.035), 1450 * k, 0.4);
        ring(out, at + 0.04, wood(DOOR, 1.04), 0.12, r, 0.85);        // a little rattle in the frame after
    } else if (kind === 'gate_open') {
        latch(out, r, 0.004, 1700 * k, 0.36);
        latch(out, r, 0.02, 1550 * k, 0.2);
        creak(out, r, 0.04, r.range(0.22, 0.3), r.range(60, 72), r.range(95, 120), wood(GATE, 1.5), 0.05);
    } else {
        body(out, r, 0.004, 105 * k, 0.018, 0.6);
        ring(out, 0.004, wood(GATE), 0.75, r, 0.85);
        latch(out, r, 0.018, 1800 * k, 0.45);
        ring(out, 0.05, wood(GATE, 1.06), 0.14, r, 0.85);
    }
    return [out];
}

/** A bubble: a short note that rises as the bubble shrinks. */
function bubble(out, at, f, dur, gain) {
    const n = secs(dur), o = Math.round(at * SR);
    let ph = 0;
    for (let i = 0; i < n && i + o < out.length; i++) {
        const t = i / n;
        ph += TAU * f * (1 + 1.1 * t * t) / SR;
        out[i + o] += Math.sin(ph) * Math.sin(Math.PI * Math.min(1, t * 6) / 2) * Math.exp(-t * 4.5) * gain;
    }
}

function splash(r, big) {
    const len = big ? 1.3 : 0.7, out = zeros(len);
    // The slap of the surface, then the water closing over and settling.
    hiss(out, r, 0.002, 400, 5500, 0.006, big ? 0.05 : 0.03, big ? 0.6 : 0.3);
    const body = shape(filt(pink(secs(len), r), 'lp', (t) => 3800 * Math.exp(-t / (big ? 0.28 : 0.16)) + 450, 0.8),
        (t) => Math.min(1, t / 0.015) * Math.exp(-t / (big ? 0.3 : 0.16)));
    add(out, body, 0.004, big ? 2.6 : 1.5);
    thump(out, 0.004, big ? 62 : 90, 0.6, 0.05, big ? 0.6 : 0.25);
    for (let i = 0; i < (big ? 22 : 8); i++) {
        bubble(out, 0.03 + (big ? 0.8 : 0.4) * r() ** 1.5, r.log(320, 1300), r.range(0.02, 0.06), r.range(0.02, 0.08));
    }
    return [out];
}

// ── Voices ───────────────────────────────────────────────────────────────────

/**
 * A voice: a larynx and a mouth.
 *   f0(t)        pitch in Hz, t from 0 to 1 through the sound
 *   formants(t)  [[Hz, bandwidth, level], …] — the mouth's resonances, moving
 *   env(t)       loudness
 *   jitter, shimmer   how unsteady each pulse's timing and strength is
 *   rough        every other pulse weaker by this much (a creak, a bellow)
 *   breath       air let through beside the voice
 *   voiced       how much of it is the larynx at all (0: a snort, a sigh)
 *   tremble      [Hz, depth] — a bleat
 */
function voice(r, { dur, f0, formants, env, jitter = 0.012, shimmer = 0.06, rough = 0, breath = 0.04, voiced = 1, tremble = null, tilt = 5 }) {
    const n = secs(dur), src = new Float32Array(n);
    let ph = 0, jit = 0, shim = 1, cycle = 0, lp = 0;
    for (let i = 0; i < n; i++) {
        const t = i / n, tr = tremble ? Math.sin(TAU * tremble[0] * i / SR) : 0;
        const f = f0(t) * (1 + jit) * (1 + (tremble ? tr * tremble[1] * 0.35 : 0));
        ph += f / SR;
        if (ph >= 1) {
            ph -= 1; cycle++;
            jit = r.gauss() * jitter;
            shim = (1 + r.gauss() * shimmer) * (rough && (cycle & 1) ? 1 - rough * r.range(0.6, 1) : 1);
        }
        // The folds open slowly and snap shut: a ramp with a sharp fall. `tilt`
        // says how many harmonics up the voice starts to fall away — a pressed,
        // calling voice is bright, a murmur is not.
        const saw = (ph < 0.86 ? ph / 0.86 : (1 - ph) / 0.14) * 2 - 1;
        lp += (saw * shim - lp) * clamp(f * tilt * TAU / SR, 0, 0.95);
        const air = (r() * 2 - 1) * breath * (0.6 + 0.4 * Math.cos(TAU * ph));
        src[i] = (lp * voiced + air) * (1 + (tremble ? tr * tremble[1] : 0));
    }
    // The mouth: resonances side by side, retuned every 64 samples.
    const out = new Float32Array(n), count = formants(0).length;
    for (let k = 0; k < count; k++) {
        let c = null, x1 = 0, x2 = 0, y1 = 0, y2 = 0, level = 0;
        for (let i = 0; i < n; i++) {
            if ((i & 63) === 0) {
                const [f, bw, a] = formants(i / n)[k];
                c = coefs('bp', f, Math.max(0.5, f / bw));
                level = a;
            }
            const v = c[0] * src[i] + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2;
            x2 = x1; x1 = src[i]; y2 = y1; y1 = v;
            out[i] += v * level;
        }
    }
    for (let i = 0; i < n; i++) out[i] *= env(i / n);
    return out;
}
/** Up over `a` of the sound, held, down over the last `rel`. */
const held = (a, rel) => (t) => smooth(t / a) * smooth((1 - t) / rel);
/** Through these values, evenly spaced, smoothly. */
const through = (...v) => (t) => {
    const x = clamp(t, 0, 1) * (v.length - 1), i = Math.min(v.length - 2, Math.floor(x));
    return lerp(v[i], v[i + 1], smooth(x - i));
};
const mouth = (...shapes) => (t) => {
    const x = clamp(t, 0, 1) * (shapes.length - 1), i = Math.min(shapes.length - 2, Math.floor(x)), k = smooth(x - i);
    return shapes[i].map((s, j) => [lerp(s[0], shapes[i + 1][j][0], k), lerp(s[1], shapes[i + 1][j][1], k), lerp(s[2], shapes[i + 1][j][2], k)]);
};
/** A nose with air going through it: what a snort or a snuffle is shaped by. */
const NOSE = [[480, 300, 1], [1450, 500, 0.55], [2500, 700, 0.22]];

/**
 * Each animal's takes are different things it says, not one call at several
 * pitches: `take` picks which. The game adds a little pitch of its own every
 * time one is played (Sound.js `vary`), and more for a small or a big animal.
 */

// Mouth shapes: [Hz, bandwidth, level] for each resonance.
const COW_M = [[240, 70, 1], [880, 160, 0.2], [2100, 300, 0.08], [3100, 400, 0.03]];
const COW_OO = [[370, 90, 1], [760, 130, 0.7], [2150, 320, 0.3], [3200, 420, 0.12]];
const COW_OH = [[450, 110, 1], [860, 150, 0.8], [2250, 340, 0.4], [3300, 440, 0.16]];

function cow(r, kind, take) {
    const k = r.range(0.95, 1.05), out = zeros(2.4);
    const say = (at, o, gain = 1) => add(out, voice(r, { jitter: 0.02, shimmer: 0.1, breath: 0.06, rough: 0.3, tilt: 5, ...o }), at, gain);
    if (kind === 'idle' && take === 1) {
        // The long moo: mouth shut, opening, closing again.
        say(0.005, { dur: r.range(1.5, 1.9), f0: through(92 * k, 148 * k, 140 * k, 118 * k, 84 * k),
            formants: mouth(COW_M, COW_OO, COW_OH, COW_OO, COW_M), env: held(0.14, 0.35) });
    } else if (kind === 'idle' && take === 2) {
        // A low murmur with the mouth barely open, sinking: a cow at ease.
        say(0.005, { dur: r.range(0.6, 0.8), rough: 0.15, tilt: 3, breath: 0.09, f0: through(104 * k, 98 * k, 74 * k),
            formants: mouth(COW_M, COW_M, COW_OO), env: held(0.25, 0.55) });
    } else if (kind === 'idle') {
        // A call: it starts low and the voice breaks upward, then falls away.
        say(0.005, { dur: r.range(1.1, 1.4), rough: 0.42, tilt: 6, f0: through(86 * k, 98 * k, 198 * k, 186 * k, 122 * k),
            formants: mouth(COW_M, COW_OO, COW_OH, COW_OH, COW_OO), env: held(0.1, 0.3) });
    } else if (take === 1) {
        // A short bellow.
        say(0.005, { dur: r.range(0.5, 0.65), rough: 0.5, tilt: 6.5, f0: through(150 * k, 212 * k, 168 * k),
            formants: mouth(COW_OH, COW_OH, COW_OO), env: held(0.08, 0.35) });
    } else {
        // A snort through the nose, and a groan after it.
        say(0.005, { dur: 0.17, voiced: 0, breath: 1.4, f0: () => 100, formants: () => NOSE, env: held(0.12, 0.6) }, 0.8);
        say(0.2, { dur: r.range(0.45, 0.6), rough: 0.6, tilt: 4, f0: through(126 * k, 104 * k, 70 * k),
            formants: mouth(COW_OO, COW_OO, COW_M), env: held(0.12, 0.5) });
    }
    return [filt(out, 'hp', 60)];
}

function sheep(r, kind, take) {
    const k = r.range(0.95, 1.06), out = zeros(1.6);
    const a = [[760, 130, 1], [1720, 200, 0.55], [2650, 300, 0.2]], e = [[620, 120, 1], [1900, 220, 0.5], [2700, 300, 0.18]];
    const m = [[300, 90, 1], [1300, 200, 0.2], [2500, 300, 0.05]];
    const say = (at, o, gain = 1) => add(out, voice(r, { rough: 0.18, jitter: 0.02, shimmer: 0.09, breath: 0.07, tilt: 5.5, ...o }), at, gain);
    if (kind === 'idle' && take === 1) {
        // "Baa": the mouth opening on a trembling note.
        say(0.005, { dur: r.range(0.8, 1.05), tremble: [r.range(8, 10), 0.5], f0: through(250 * k, 330 * k, 315 * k, 255 * k),
            formants: mouth(m, e, a, a), env: held(0.1, 0.4) });
    } else if (kind === 'idle' && take === 2) {
        // A short low "meh", hardly trembling: an old ewe, not much bothered.
        say(0.005, { dur: r.range(0.36, 0.48), tilt: 4, tremble: [7, 0.2], f0: through(206 * k, 222 * k, 184 * k),
            formants: mouth(m, e, e), env: held(0.15, 0.5) });
    } else if (kind === 'idle') {
        // A lamb: higher, longer, rising, all tremble.
        const up = a.map(([f, bw, l]) => [f * 1.16, bw, l]);
        say(0.005, { dur: r.range(1.0, 1.25), tremble: [r.range(11, 13), 0.6], rough: 0.08, f0: through(370 * k, 452 * k, 468 * k, 410 * k),
            formants: mouth(e, up, up, e), env: held(0.12, 0.35) });
    } else if (take === 1) {
        // One sharp bleat.
        say(0.005, { dur: r.range(0.3, 0.4), tremble: [12, 0.3], rough: 0.3, f0: through(330 * k, 425 * k, 300 * k),
            formants: mouth(e, a, a), env: held(0.08, 0.45) });
    } else {
        // Two short ones, the second lower: startled.
        say(0.005, { dur: 0.17, tremble: [14, 0.25], f0: through(300 * k, 340 * k, 290 * k), formants: mouth(e, a), env: held(0.12, 0.4) });
        say(0.25, { dur: 0.24, tremble: [10, 0.35], rough: 0.3, f0: through(280 * k, 290 * k, 226 * k), formants: mouth(a, e, m), env: held(0.1, 0.5) }, 0.9);
    }
    return [filt(out, 'hp', 120)];
}

function pig(r, kind, take) {
    const out = zeros(1.5), k = r.range(0.94, 1.06);
    const grunt = [[430, 150, 1], [1080, 260, 0.6], [2250, 420, 0.25]], open = [[620, 200, 1], [1500, 300, 0.6], [2600, 450, 0.22]];
    const say = (at, o, gain = 1) => add(out, voice(r, { rough: 0.6, jitter: 0.09, shimmer: 0.25, breath: 0.28, tilt: 7, formants: () => grunt, env: held(0.2, 0.5), ...o }), at, gain);
    if (kind === 'idle' && take === 1) {
        // A run of grunts.
        let t = 0.005;
        for (let i = 0, n = Math.round(r.range(2, 4)); i < n; i++) {
            const kk = k * r.range(0.88, 1.12), dur = r.range(0.11, 0.22);
            say(t, { dur, f0: through(74 * kk, 92 * kk, 66 * kk) }, r.range(0.6, 1));
            t += dur + r.range(0.03, 0.12);
        }
    } else if (kind === 'idle' && take === 2) {
        // An oink: one grunt that opens and climbs.
        say(0.005, { dur: r.range(0.42, 0.52), rough: 0.4, jitter: 0.05, breath: 0.16, tilt: 5,
            f0: through(78 * k, 96 * k, 210 * k, 262 * k), formants: mouth(grunt, grunt, open), env: held(0.12, 0.35) });
    } else if (kind === 'idle') {
        // Snuffling at the ground: breath through the nose, in little pulls.
        let t = 0.005;
        for (let i = 0, n = Math.round(r.range(4, 6)); i < n; i++) {
            const dur = r.range(0.07, 0.13);
            say(t, { dur, voiced: 0.12, breath: 1.2, f0: () => 70 * k, formants: () => NOSE, env: held(0.3, 0.6) }, r.range(0.5, 1));
            t += dur + r.range(0.05, 0.11);
        }
    } else if (take === 1) {
        // A squeal.
        say(0.005, { dur: r.range(0.45, 0.65), rough: 0.3, jitter: 0.03, shimmer: 0.12, breath: 0.1, tilt: 3.2,
            f0: through(520 * k, 940 * k, 1010 * k, 740 * k),
            formants: mouth([[900, 250, 1], [1900, 350, 0.7], [3000, 500, 0.25]], [[1250, 300, 1], [2400, 400, 0.7], [3300, 600, 0.22]]),
            env: held(0.06, 0.4) });
    } else {
        // A grunt of surprise, then a shriek that falls.
        say(0.005, { dur: 0.1, f0: through(96 * k, 120 * k) }, 0.8);
        say(0.13, { dur: r.range(0.32, 0.42), rough: 0.45, jitter: 0.04, shimmer: 0.15, breath: 0.12, tilt: 3.4,
            f0: through(860 * k, 700 * k, 410 * k), formants: mouth([[1150, 300, 1], [2300, 400, 0.7], [3200, 600, 0.2]], open), env: held(0.08, 0.5) });
    }
    return [filt(out, 'hp', 50)];
}

function chicken(r, kind, take) {
    const out = zeros(1.6), k = r.range(0.94, 1.06);
    const beak = [[1250, 260, 1], [2650, 380, 0.6], [3700, 600, 0.2]], low = [[820, 220, 1], [1900, 320, 0.4], [3000, 500, 0.1]];
    const cluck = (t, dur, lo, hi, gain, o = null) => add(out, voice(r, {
        dur, rough: 0.35, jitter: 0.05, shimmer: 0.18, breath: 0.16, tilt: 5,
        f0: through(lo, hi, lo * 1.08), formants: () => beak, env: held(0.15, 0.5), ...o,
    }), t, gain);
    if (kind === 'idle' && take === 1) {
        // "Buk, buk, buk": pottering about.
        let t = 0.005;
        for (let i = 0, n = Math.round(r.range(3, 5)); i < n; i++) {
            const dur = r.range(0.055, 0.085);
            cluck(t, dur, 390 * k, 540 * k * r.range(0.94, 1.06), r.range(0.5, 0.9));
            t += dur + r.range(0.09, 0.2);
        }
    } else if (kind === 'idle' && take === 2) {
        // Two clucks and the long one that rises out of them: "buk-buk-bkaaw".
        cluck(0.005, 0.06, 400 * k, 540 * k, 0.6);
        cluck(0.13, 0.06, 410 * k, 560 * k, 0.7);
        cluck(0.27, r.range(0.3, 0.4), 430 * k, 730 * k, 1, { f0: through(430 * k, 730 * k, 700 * k, 520 * k), env: held(0.12, 0.4) });
    } else if (kind === 'idle') {
        // A croon: low, slow, purring — a hen settled in the sun.
        cluck(0.005, r.range(0.8, 1.05), 0, 0, 1, {
            f0: through(296 * k, 352 * k, 338 * k, 300 * k), tremble: [r.range(20, 25), 0.55], rough: 0.2, breath: 0.1, tilt: 3,
            formants: () => low, env: held(0.2, 0.4) });
    } else if (take === 1) {
        // A squawk.
        cluck(0.005, r.range(0.25, 0.34), 620 * k, 960 * k, 1);
    } else {
        // The alarm: quick clucks climbing over one another.
        let t = 0.005;
        for (let i = 0, n = Math.round(r.range(5, 7)); i < n; i++) {
            const up = 1 + 0.07 * i;
            cluck(t, 0.05, 560 * k * up, 780 * k * up, 0.6 + 0.4 * i / n);
            t += 0.05 + r.range(0.035, 0.06);
        }
    }
    return [filt(out, 'hp', 250)];
}

/**
 * A Quiddle, without words. Idle: "hm", "hm?", "hm-hm", a small sigh. Hurt:
 * "ah!", "ow", "oof".
 */
function person(r, kind, take, woman = false) {
    // A woman's voice: the larynx about an octave less a third higher, the throat a sixth shorter, more breath in it.
    const k = r.range(0.92, 1.22) * (woman ? 1.72 : 1), out = zeros(1), fk = woman ? 1.17 : 1;
    const F = (set) => set.map(([f, bw, a]) => [f * fk, bw * (woman ? 1.12 : 1), a]);
    const HUM = F([[250, 80, 1], [1050, 180, 0.07], [2300, 300, 0.02]]), AH = F([[720, 120, 1], [1180, 140, 0.6], [2600, 260, 0.2]]);
    const UH = F([[560, 110, 1], [1000, 130, 0.5], [2500, 260, 0.15]]), OO = F([[340, 90, 1], [820, 120, 0.5], [2300, 260, 0.08]]);
    const air = woman ? 1.5 : 1;
    const hum = (at, o, gain = 1) => add(out, voice(r, { jitter: 0.01, shimmer: 0.05, breath: 0.03 * air, tilt: 2.5, formants: () => HUM, env: held(0.2, 0.45), ...o }), at, gain);
    const cry = (at, o, gain = 1) => add(out, voice(r, { rough: woman ? 0.15 : 0.25, jitter: 0.03, shimmer: 0.12, breath: 0.2 * air, tilt: 4, env: held(0.08, 0.5), ...o }), at, gain);
    if (kind === 'idle') {
        if (take === 1) hum(0.005, { dur: r.range(0.32, 0.45), f0: through(132 * k, 140 * k, 112 * k) });
        else if (take === 2) hum(0.005, { dur: r.range(0.34, 0.46), f0: through(118 * k, 122 * k, 168 * k) });
        else if (take === 3) {
            hum(0.005, { dur: 0.2, f0: through(146 * k, 150 * k, 140 * k) });
            hum(0.27, { dur: 0.3, f0: through(124 * k, 122 * k, 104 * k) }, 0.9);
        } else {
            // A sigh: mostly breath, the voice only just there.
            cry(0.005, { dur: r.range(0.5, 0.65), rough: 0, breath: 0.5, voiced: 0.5, tilt: 2.5, f0: through(150 * k, 138 * k, 104 * k),
                formants: mouth(AH, UH, UH), env: held(0.3, 0.6) });
        }
    } else if (take === 1) {
        cry(0.005, { dur: r.range(0.22, 0.32), f0: through(175 * k, 192 * k, 130 * k), formants: mouth(AH, UH) });
    } else if (take === 2) {
        cry(0.005, { dur: r.range(0.34, 0.44), f0: through(168 * k, 206 * k, 150 * k, 112 * k), formants: mouth(AH, AH, OO, OO), env: held(0.08, 0.55) });
    } else {
        // "Oof": the breath knocked out.
        cry(0.005, { dur: r.range(0.2, 0.28), breath: 0.6, voiced: 0.7, rough: 0.35, tilt: 3, f0: through(140 * k, 118 * k, 92 * k), formants: mouth(OO, UH, OO), env: held(0.06, 0.6) });
    }
    return [filt(out, 'hp', 80)];
}

// ── Things the player does ───────────────────────────────────────────────────

function playerHurt(r, take, woman = false) {
    const out = person(r, 'hurt', take, woman)[0], full = zeros(1);
    part(full, out, 0.01, 0);
    part(full, weight(r, 95, 0.03), 0.002, -5);                // the blow landing
    part(full, snap(r, 1300, 0.001), 0.002, -12);
    return [full];
}
function pickup(r) {
    // A small thing caught in the hand and dropped in a pouch: cloth, and a soft pat.
    const out = zeros(0.3), k = r.range(0.94, 1.06);
    hiss(out, r, 0.002, 700, 3200, 0.012, 0.025, 0.4);
    ring(out, 0.012, [[430 * k, 0.014, 0.5], [760 * k, 0.01, 0.25]], 0.5, r);
    thump(out, 0.03, 170, 0.4, 0.016, 0.35);
    return [out];
}
function swing(r) {
    // An arm through the air: a breath of noise that rises and falls.
    const n = secs(0.3), k = r.range(0.9, 1.1);
    const x = filt(white(n, r), 'bp', (t) => (420 + 1200 * Math.sin(Math.PI * clamp(t / 0.22, 0, 1)) ** 2) * k, 1.3);
    return [shape(x, (t) => Math.sin(Math.PI * clamp(t / 0.24, 0, 1)) ** 2)];
}
function bowDraw(r) {
    // Wood and string taking the strain: creaks, closer together as it tightens.
    const out = zeros(0.7);
    let t = 0.01, gap = 0.05;
    while (t < 0.6) {
        const f = r.range(220, 380) * (1 + t);
        ring(out, t, [[f, 0.008, 1], [f * 2.1, 0.005, 0.4], [f * 3.4, 0.003, 0.2]], r.range(0.1, 0.25), r);
        t += gap * r.range(0.6, 1.3);
        gap *= 0.93;
    }
    hiss(out, r, 0.01, 600, 2200, 0.3, 0.2, 0.05);
    return [out];
}
function bowShoot(r) {
    // The string let go — a plucked string, damped by the bow — and the arrow leaving.
    const out = zeros(0.6), f = r.range(150, 180), d = Math.round(SR / f), line = filt(white(d, r), 'lp', 2500);
    let p = 0, prev = 0;
    for (let i = 0; i < secs(0.35); i++) {
        const v = line[p], nv = (v + prev) * 0.5 * 0.97;
        prev = v; line[p] = nv;
        if (++p === d) p = 0;
        out[i] += v * 0.6;
    }
    add(out, swing(r)[0], 0.01, 0.5);
    thump(out, 0.001, 220, 0.5, 0.012, 0.4);
    return [out];
}
function arrowHit(r) {
    const out = zeros(0.5), k = r.range(0.9, 1.1);
    thump(out, 0.002, 150 * k, 1, 0.022, 0.8);
    ring(out, 0.002, [[340 * k, 0.03, 0.5], [870 * k, 0.02, 0.3], [1500 * k, 0.012, 0.14]], 0.6, r);
    hiss(out, r, 0.002, 800, 3600, 0.002, 0.012, 0.35);
    // The shaft quivering after.
    const q = shape(filt(white(secs(0.22), r), 'bp', 95 * k, 12), (t) => Math.exp(-t / 0.06));
    add(out, q, 0.006, 1.6);
    return [out];
}
/**
 * An animal's own feet, on no ground in particular (the game adds a little of
 * the ground under them: world.js `_mobStep`).
 *   hoof     a cow: a great weight coming down on a hard hoof — a deep thud
 *            with a short dull clop in it
 *   trotter  a pig, a sheep: the same, small and quick
 *   chicken  claws: two or three tiny scratches
 */
function footfall(kind, r) {
    const out = zeros(0.4), k = r.range(0.92, 1.08);
    if (kind === 'hoof') {
        body(out, r, 0.004, 64 * k, 0.034, 1);
        ring(out, 0.006, [[250 * k, 0.012, 0.6], [430 * k, 0.008, 0.4], [760 * k, 0.005, 0.18]], 0.5, r, 0.7);
        hiss(out, r, 0.006, 180, 1100, 0.01, 0.04, 0.3);
    } else if (kind === 'trotter') {
        body(out, r, 0.004, 105 * k, 0.016, 0.7);
        ring(out, 0.005, [[520 * k, 0.007, 0.6], [880 * k, 0.005, 0.35], [1400 * k, 0.003, 0.14]], 0.55, r, 0.7);
        hiss(out, r, 0.005, 300, 1600, 0.006, 0.022, 0.2);
    } else {
        for (let i = 0, n = Math.round(r.range(2, 3)), t = 0.004; i < n; i++, t += r.range(0.018, 0.04)) {
            hiss(out, r, t, 900, 3000, 0.003, 0.008, r.range(0.4, 0.8));
        }
        grains(out, r, 0.006, { count: 4, spread: 0.06, freq: [900, 2400], decay: [0.001, 0.003], gain: 0.12 });
        body(out, r, 0.004, 160, 0.008, 0.12);
    }
    return [out];
}

function click(r) {
    // A wooden button: a small soft knock, and not a beep.
    const out = zeros(0.12);
    ring(out, 0.001, [[620, 0.008, 0.6], [1150, 0.006, 0.35], [1900, 0.004, 0.14], [300, 0.012, 0.4]], 0.7, r);
    hiss(out, r, 0.001, 900, 3500, 0.001, 0.004, 0.15);
    return [out];
}

// ── Ambience (stereo, and each one loops without a join) ─────────────────────

const stereo = (s) => [zeros(s), zeros(s)];
/** Add a mono sound into both ears: `pan` −1 left … 1 right, the further ear a little late. */
function placeAt(st, x, at, pan, gain) {
    const a = (pan + 1) * Math.PI / 4, late = Math.abs(pan) * 0.0005;
    add(st[0], x, at + (pan > 0 ? late : 0), Math.cos(a) * gain);
    add(st[1], x, at + (pan < 0 ? late : 0), Math.sin(a) * gain);
}
/** Make a stretch loop: its last `x` seconds are folded back over its first. */
function looped(st, x = 1.5) {
    const nx = secs(x), n = st[0].length - nx;
    return st.map((c) => {
        const out = c.slice(0, n);
        for (let i = 0; i < nx; i++) {
            const k = i / nx;
            out[i] = c[i] * Math.sqrt(k) + c[n + i] * Math.sqrt(1 - k);
        }
        return out;
    });
}
function wetStereo(st, opts, mix) {
    return st.map((c, i) => inSpace(c, { ...opts, offset: i * 23 }, mix, true));
}

/**
 * One note of birdsong: a whistle whose pitch moves. A syrinx is not an
 * oscillator — the note wavers a little and swells unevenly (`r`), and it
 * comes in and goes out gently.
 */
function whistle(r, dur, f, { vib = 0, vibHz = 0, sharp = 2 } = {}) {
    const n = secs(dur), x = new Float32Array(n);
    let ph = 0, drift = 0, swell = 0;
    for (let i = 0; i < n; i++) {
        const t = i / n;
        drift += (r.gauss() * 0.004 - drift) * 0.002;
        swell += (r.gauss() * 0.5 - swell) * 0.004;
        ph += TAU * f(t) * (1 + drift + vib * Math.sin(TAU * vibHz * i / SR)) / SR;
        const e = Math.sin(Math.PI * t) ** (1 / sharp) * smooth(t * 5) * smooth((1 - t) * 4);
        x[i] = (Math.sin(ph) + 0.1 * Math.sin(2 * ph)) * e * (1 + clamp(swell, -0.5, 0.5));
    }
    return x;
}
// None of them sings high: the top of a bird's song is the first thing a
// distance takes away, and the thing that drills into an ear when it is left.
const BIRDS = {
    // Two notes over and over, the first the higher: a tit, taking its time.
    tit(r) {
        const out = zeros(2.4), hi = r.range(2700, 3200), lo = hi * r.range(0.74, 0.8);
        let t = 0;
        for (let i = 0, n = Math.round(r.range(2, 4)); i < n; i++) {
            add(out, whistle(r, 0.13, () => hi), t, 1); t += 0.19;
            add(out, whistle(r, 0.16, (u) => lo * (1 - 0.03 * u)), t, 0.9); t += 0.3;
        }
        return out;
    },
    // A short run of slides up and down, no two alike: a warbler.
    warbler(r) {
        const out = zeros(2.4);
        let t = 0;
        for (let i = 0, n = Math.round(r.range(4, 7)); i < n; i++) {
            const a = r.range(1900, 3400), b = r.range(1900, 3400), d = r.range(0.08, 0.15);
            add(out, whistle(r, d, (u) => lerp(a, b, smooth(u))), t, r.range(0.6, 1));
            t += d + r.range(0.05, 0.12);
        }
        return out;
    },
    // Slow, low and round, three or four notes: a dove.
    dove(r) {
        const out = zeros(2.8), f = r.range(430, 500);
        let t = 0;
        for (const [d, k, g] of [[0.34, 1, 0.8], [0.54, 1.07, 1], [0.32, 0.98, 0.8], [0.32, 0.96, 0.6]]) {
            add(out, whistle(r, d, (u) => f * k * (1 + 0.03 * Math.sin(Math.PI * u)), { sharp: 1.2, vib: 0.01, vibHz: 24 }), t, g);
            t += d + 0.18;
        }
        return out;
    },
    // A few clear, fluting notes with a waver in them: a blackbird.
    blackbird(r) {
        const out = zeros(3);
        let t = 0;
        for (let i = 0, n = Math.round(r.range(3, 6)); i < n; i++) {
            const a = r.range(1400, 2500), b = a * r.range(0.82, 1.25), d = r.range(0.16, 0.3);
            add(out, whistle(r, d, (u) => lerp(a, b, smooth(u)), { vib: 0.012, vibHz: r.range(18, 30), sharp: 1.5 }), t, r.range(0.7, 1));
            t += d + r.range(0.07, 0.18);
        }
        return out;
    },
    // Two soft falling notes, the same every time: a thrush far down the wood.
    thrush(r) {
        const out = zeros(1.6), f = r.range(1900, 2300);
        add(out, whistle(r, 0.22, (u) => f * (1 - 0.12 * u), { sharp: 1.4 }), 0, 1);
        add(out, whistle(r, 0.3, (u) => f * 0.8 * (1 - 0.1 * u), { sharp: 1.4 }), 0.4, 0.85);
        return out;
    },
};
/**
 * Birds a good way off, in trees. They were once in the listener's ear: seven
 * of them, bright, singing every few seconds. Now there are five, each on a
 * far perch, heard mostly as what the wood gives back of it; each waits a long
 * while between songs, and under them the leaves move.
 */
function birds(r) {
    const len = 44, st = stereo(len + 2);
    const kinds = ['blackbird', 'dove', 'warbler', 'thrush', 'tit'];
    for (let b = 0; b < 5; b++) {
        const kind = kinds[b], pan = r.range(-0.85, 0.85), near = r.range(0.25, 1);
        const cut = 1700 + 2600 * near;                      // the air between takes the top off
        for (let t = r.range(0, 12); t < len - 1; t += r.range(9, 22)) {
            const song = filt(BIRDS[kind](rng(seedOf(kind) + b * 97 + Math.round(t * 10))), 'lp', cut, 0.6);
            placeAt(st, song, t, pan, 0.1 * near * (kind === 'dove' ? 0.5 : 1));
        }
    }
    // Mostly the wood's answer, little of the bird itself: that is what far off sounds like.
    const wet = wetStereo(st, { t60: 1.9, damp: 0.7 }, 1.5);
    // Leaves in a light air, coming and going.
    wet.forEach((c, i) => {
        const leaf = band(pink(c.length, r), 500, 3200), ph = r.range(0, TAU);
        for (let k = 0; k < c.length; k++) {
            const t = k / SR;
            c[k] += leaf[k] * 0.02 * (0.5 + 0.5 * Math.sin(TAU * t / 11 + ph + i * 0.7)) ** 2 + leaf[k] * 0.006;
        }
    });
    return looped(wet, 2);
}

function crickets(r) {
    const len = 14, st = stereo(len + 1.5);
    for (let c = 0; c < 5; c++) {
        const f = r.range(3300, 4100), every = r.range(0.5, 0.75), pan = r.range(-0.95, 0.95), near = r.range(0.2, 1);
        const pulses = Math.round(r.range(3, 4));
        // A chirp: a few strokes of the wing, each a burst of the wing's one note.
        const chirp = zeros(0.1);
        for (let p = 0; p < pulses; p++) {
            const n = secs(0.013), o = Math.round(p * 0.0195 * SR), ph = r() * TAU;
            for (let i = 0; i < n; i++) chirp[o + i] += Math.sin(TAU * f * i / SR + ph) * Math.sin(Math.PI * i / n) ** 1.4;
        }
        const far = filt(chirp, 'lp', 2600 + 2400 * near, 0.6);
        for (let t = r.range(0, every); t < len + 1; t += every * r.range(0.97, 1.03)) {
            if (r() < 0.08) { t += every * r.range(2, 5); continue; }    // it stops to listen
            placeAt(st, far, t, pan, 0.08 * near);
        }
    }
    for (const c of st) add(c, filt(pink(c.length, r), 'lp', 700), 0, 0.012);
    return looped(wetStereo(st, { t60: 1.1, damp: 0.7 }, 0.9));
}

function cave(r) {
    const len = 18, st = stereo(len + 2);
    // Air moving through passages: a low note that is never quite the same.
    st.forEach((c, i) => {
        const a = r.range(0, TAU), b = r.range(0, TAU);
        const air = filt(brown(c.length, r), 'bp', (t) => 85 + 30 * Math.sin(TAU * 0.07 * t + a) + 14 * Math.sin(TAU * 0.19 * t + b), 2.2);
        const low = filt(brown(c.length, r), 'lp', 140);
        for (let k = 0; k < c.length; k++) {
            const t = k / SR;
            c[k] += (air[k] * 1.3 + low[k] * 0.5) * (0.65 + 0.35 * Math.sin(TAU * 0.045 * t + a + i));
        }
    });
    // Water dripping into pools, each drop a note of its own, far off in the dark.
    const drips = stereo(len + 2);
    for (let t = r.range(0.5, 2); t < len; t += r.range(1.6, 5.5)) {
        const d = zeros(0.2), f = r.log(600, 1400);
        hiss(d, r, 0, 1500, 5000, 0.0006, 0.002, 0.2);
        bubble(d, 0.004, f, r.range(0.05, 0.09), 1);
        placeAt(drips, d, t, r.range(-0.9, 0.9), r.range(0.02, 0.07));
    }
    const wet = wetStereo(drips, { t60: 3.4, damp: 0.5 }, 2.4);
    st.forEach((c, i) => add(c, wet[i]));
    return looped(st, 2);
}

function water(r) {
    const len = 12, st = stereo(len + 1.5);
    st.forEach((c) => {
        // Wavelets coming in a little out of step with one another.
        for (let b = 0; b < 4; b++) {
            const f = r.log(300, 1900), rate = r.range(0.22, 0.5), ph = r.range(0, TAU);
            const x = filt(pink(c.length, r), 'bp', f, 1.1);
            for (let i = 0; i < c.length; i++) {
                const t = i / SR;
                c[i] += x[i] * (0.25 + 0.75 * Math.max(0, Math.sin(TAU * rate * t + ph)) ** 2) * 0.5;
            }
        }
    });
    for (let t = 0; t < len + 1; t += r.range(0.05, 0.3)) {
        const b = zeros(0.08);
        bubble(b, 0, r.log(400, 1500), r.range(0.02, 0.05), 1);
        placeAt(st, b, t, r.range(-1, 1), r.range(0.006, 0.03));
    }
    return looped(st);
}

function underwater(r) {
    const len = 12, st = stereo(len + 1.5);
    st.forEach((c, i) => {
        const x = filt(brown(c.length, r), 'lp', (t) => 190 + 60 * Math.sin(TAU * 0.09 * t + i * 2), 1.2);
        for (let k = 0; k < c.length; k++) c[k] += x[k] * (0.7 + 0.3 * Math.sin(TAU * 0.13 * (k / SR) + i)) * 1.6;
    });
    for (let t = 0.5; t < len + 1; t += r.range(0.4, 1.8)) {
        const b = zeros(0.2);
        bubble(b, 0, r.log(180, 520), r.range(0.05, 0.12), 1);
        placeAt(st, b, t, r.range(-0.8, 0.8), r.range(0.03, 0.1));
    }
    return looped(st.map(c => filt(c, 'lp', 900)));
}

// ── The ambience of each kind of country ─────────────────────────────────────
//
// GameSounds plays these by the biome the player is in (BIOME_AMBIENCE there):
// a jungle by day and by night, frogs in a swamp, cicadas in the dry heat, a
// dry wind over sand and a cold one over snow, wind in the pines, gulls over a
// shore, owls in a wood at night, the ground of a volcanic field rumbling —
// and, wherever water runs, a stream or the roar of a fall. Kept as soft and
// as far off as the birds are (see the notes above `birds`): nothing above a
// few kilohertz to speak of, and everything heard through the air of a place.

/** A wind that comes in gusts: noise through a band that opens with each gust. */
function gusts(c, r, { lo, hi, rate, depth = 0.6, gain = 1 }) {
    const x = pink(c.length, r), y = brown(c.length, r);
    const a = r.range(0, TAU), b = r.range(0, TAU);
    const g = (t) => clamp(0.5 + 0.35 * Math.sin(TAU * rate * t + a) + 0.25 * Math.sin(TAU * rate * 2.7 * t + b), 0, 1);
    const w = filt(x, 'bp', (t) => lo + (hi - lo) * g(t), 0.7);
    const body = filt(y, 'lp', (t) => 120 + 260 * g(t));
    for (let i = 0; i < c.length; i++) {
        const t = i / SR, e = 1 - depth + depth * g(t);
        c[i] += (w[i] * 0.9 + body[i] * 0.5) * e * gain;
    }
}

/** A call made of notes: [[seconds, f(u), level, sharp]] one after another, through `cut`. */
function phrase(r, notes, cut = 3200, buzz = 0) {
    let len = 0.1;
    for (const [d] of notes) len += d + 0.05;
    const out = zeros(len);
    let t = 0;
    for (const [d, f, g, sharp = 1.6, gap = 0.05] of notes) {
        const w = whistle(r, d, f, { sharp, vib: buzz ? 0.02 : 0.006, vibHz: buzz || 20 });
        add(out, w, t, g);
        t += d + gap;
    }
    return filt(out, 'lp', cut, 0.6);
}

function jungle(r) {
    const len = 16, st = stereo(len + 2);
    // The air itself hums: insects everywhere, a soft drone with a shimmer in it.
    st.forEach((c, e) => {
        const hum = filt(pink(c.length, r), 'bp', 2600, 1.2);
        const lowHum = filt(pink(c.length, r), 'bp', 900, 1.5);
        const ph = r.range(0, TAU);
        for (let i = 0; i < c.length; i++) {
            const t = i / SR;
            c[i] += hum[i] * 0.035 * (0.7 + 0.3 * Math.sin(TAU * 0.13 * t + ph + e)) * (0.8 + 0.2 * Math.sin(TAU * 47 * t))
                  + lowHum[i] * 0.02;
        }
    });
    // Calls: a whooping bird, a falling trill, a knocking one, all a good way off.
    for (let t = r.range(0, 1.5); t < len - 1.5; t += r.range(1.2, 3.4)) {
        const kind = r.pick(['whoop', 'trill', 'knock', 'whoop', 'chatter']);
        let call;
        if (kind === 'whoop') {
            const f = r.range(700, 1100);
            call = phrase(r, [[0.22, (u) => f * (1 + 0.5 * u), 1, 1.3, 0.12], [0.26, (u) => f * 1.4 * (1 + 0.35 * u), 0.9, 1.3]], 2400);
        } else if (kind === 'trill') {
            const f = r.range(1600, 2400), notes = [];
            for (let k = 0; k < 9; k++) notes.push([0.05, () => f * (1 - k * 0.05), 0.8 - k * 0.05, 2, 0.025]);
            call = phrase(r, notes, 3000);
        } else if (kind === 'knock') {
            call = zeros(0.6);
            for (let k = 0; k < 4; k++) ring(call, k * 0.11, [[r.range(500, 700), 0.02, 1]], 0.5, r, 1);
            call = filt(call, 'lp', 1800);
        } else {
            const f = r.range(1300, 1900), notes = [];
            for (let k = 0; k < 5; k++) notes.push([0.07, (u) => f * (1 + 0.2 * Math.sin(Math.PI * u)), 0.7, 1.5, 0.04]);
            call = phrase(r, notes, 2800, 30);
        }
        placeAt(st, call, t, r.range(-0.9, 0.9), r.range(0.04, 0.1));
    }
    // Water dripping off leaves.
    for (let t = r.range(0, 1); t < len; t += r.range(0.6, 2.2)) {
        const d = zeros(0.15);
        bubble(d, 0, r.log(700, 1500), r.range(0.03, 0.06), 1);
        placeAt(st, d, t, r.range(-1, 1), r.range(0.01, 0.03));
    }
    return looped(wetStereo(st, { t60: 1.6, damp: 0.65 }, 1.1), 2);
}

/** One frog's call: a pulse train through the throat's note. */
function croak(r, { f, pulses, rate, dur, rough = 0.3 }) {
    const out = zeros(dur + 0.05), n = out.length;
    for (let p = 0; p < pulses; p++) {
        const at = p / rate, m = secs(Math.min(0.9 / rate, dur - at));
        if (m <= 0) break;
        const o = Math.round(at * SR);
        let ph = r() * TAU;
        for (let i = 0; i < m && i + o < n; i++) {
            const t = i / m;
            ph += TAU * f * (1 + 0.05 * (1 - t)) / SR;
            const v = Math.sin(ph) + rough * Math.sin(2 * ph + 0.5) + rough * 0.5 * Math.sin(3 * ph);
            out[i + o] += v * Math.sin(Math.PI * t) ** 1.5;
        }
    }
    return filt(out, 'lp', f * 4, 0.7);
}

function jungleNight(r) {
    const len = 14, st = stereo(len + 2);
    // A chorus of tree frogs and insects that never stops.
    for (let k = 0; k < 7; k++) {
        const f = r.range(1100, 2200), every = r.range(0.35, 0.9), pan = r.range(-0.95, 0.95), near = r.range(0.2, 0.8);
        const call = croak(r, { f, pulses: Math.round(r.range(2, 4)), rate: r.range(18, 30), dur: 0.14, rough: 0.15 });
        for (let t = r.range(0, every); t < len + 1; t += every * r.range(0.9, 1.1)) {
            if (r() < 0.12) { t += every * r.range(1, 4); continue; }
            placeAt(st, call, t, pan, 0.05 * near);
        }
    }
    st.forEach((c) => add(c, filt(pink(c.length, r), 'bp', 3000, 1.4), 0, 0.03));
    // Now and then something large calls far off: a low hoot.
    for (let t = r.range(1, 4); t < len - 1; t += r.range(4, 7)) {
        const f = r.range(300, 380);
        placeAt(st, phrase(r, [[0.3, (u) => f * (1 - 0.06 * u), 1, 1.2, 0.15], [0.35, (u) => f * 0.94 * (1 - 0.06 * u), 0.8, 1.2]], 900), t, r.range(-0.8, 0.8), 0.05);
    }
    return looped(wetStereo(st, { t60: 1.4, damp: 0.7 }, 1.0), 2);
}

function frogs(r) {
    const len = 14, st = stereo(len + 2);
    // Big frogs: a low, rough call, slow.
    for (let k = 0; k < 3; k++) {
        const f = r.range(130, 210), pan = r.range(-0.9, 0.9), near = r.range(0.4, 1);
        for (let t = r.range(0, 3); t < len; t += r.range(2.5, 5.5)) {
            const call = croak(r, { f, pulses: Math.round(r.range(6, 10)), rate: r.range(14, 22), dur: r.range(0.4, 0.6), rough: 0.6 });
            placeAt(st, call, t, pan, 0.12 * near);
        }
    }
    // Small ones: peeps all round, each in its own time.
    for (let k = 0; k < 6; k++) {
        const f = r.range(1800, 2600), every = r.range(0.6, 1.4), pan = r.range(-1, 1), near = r.range(0.15, 0.6);
        const peep = phrase(r, [[0.07, (u) => f * (0.9 + 0.15 * u), 1, 1.8]], 3200);
        for (let t = r.range(0, every); t < len + 1; t += every * r.range(0.85, 1.15)) placeAt(st, peep, t, pan, 0.04 * near);
    }
    // Something drops into the water.
    for (let t = r.range(2, 6); t < len - 1; t += r.range(4, 8)) {
        const d = zeros(0.3);
        bubble(d, 0, r.log(300, 600), 0.08, 1);
        hiss(d, r, 0, 300, 1800, 0.003, 0.03, 0.3);
        placeAt(st, d, t, r.range(-0.8, 0.8), 0.04);
    }
    return looped(wetStereo(st, { t60: 1.2, damp: 0.7 }, 0.9), 2);
}

function cicadas(r) {
    const len = 16, st = stereo(len + 2);
    // Each cicada swells, holds and dies away; several, a long way apart, out of step.
    for (let k = 0; k < 5; k++) {
        const pan = r.range(-0.95, 0.95), near = r.range(0.25, 0.9), f = r.range(3000, 3900), am = r.range(110, 190);
        for (let t = r.range(0, 6); t < len; t += r.range(5, 11)) {
            const dur = r.range(3, 6), x = filt(white(secs(dur), r), 'bp', f, 3.5);
            shape(x, (u) => smooth(u / 0.8) * smooth((dur - u) / 1.5) * (0.55 + 0.45 * Math.sin(TAU * am * u)) ** 2);
            placeAt(st, filt(x, 'lp', 4200, 0.6), t, pan, 0.22 * near);
        }
    }
    st.forEach((c) => add(c, filt(pink(c.length, r), 'lp', 500), 0, 0.01));      // a breath of hot air under them
    return looped(wetStereo(st, { t60: 0.9, damp: 0.75 }, 0.6), 2);
}

function desertWind(r) {
    const len = 16, st = stereo(len + 2);
    st.forEach((c) => gusts(c, r, { lo: 220, hi: 900, rate: 0.07, depth: 0.7, gain: 0.8 }));
    // Sand on the wind: a fine hiss that rises with the gusts.
    st.forEach((c, e) => {
        const s = filt(white(c.length, r), 'bp', 2400, 0.8), ph = r.range(0, TAU);
        for (let i = 0; i < c.length; i++) {
            const t = i / SR, g = Math.max(0, Math.sin(TAU * 0.07 * t + ph + e * 0.4)) ** 3;
            c[i] += s[i] * 0.02 * g;
        }
    });
    return looped(st, 2);
}

function coldWind(r) {
    const len = 16, st = stereo(len + 2);
    st.forEach((c) => gusts(c, r, { lo: 300, hi: 1300, rate: 0.09, depth: 0.65, gain: 0.75 }));
    // It whistles round the rocks: a hollow note that wanders and comes and goes.
    st.forEach((c, e) => {
        const ph = r.range(0, TAU), x = white(c.length, r);
        const w = filt(x, 'bp', (t) => 620 + 160 * Math.sin(TAU * 0.11 * t + ph) + 70 * Math.sin(TAU * 0.37 * t), 14);
        for (let i = 0; i < c.length; i++) {
            const t = i / SR, g = Math.max(0, Math.sin(TAU * 0.06 * t + ph + e)) ** 2;
            c[i] += w[i] * 0.5 * g;
        }
    });
    return looped(st, 2);
}

function pines(r) {
    const len = 16, st = stereo(len + 2);
    // Wind through needles: a soft, even rush that swells and sighs away.
    st.forEach((c, e) => {
        const x = filt(band(pink(c.length, r), 280, 2600), 'peak', 900, 0.8, 4), ph = r.range(0, TAU);
        for (let i = 0; i < c.length; i++) {
            const t = i / SR, g = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(TAU * 0.075 * t + ph + e * 0.5)) ** 2;
            c[i] += x[i] * 0.8 * g;
        }
    });
    // A trunk creaks as it sways.
    for (let t = r.range(2, 5); t < len - 1; t += r.range(5, 9)) {
        const d = zeros(1);
        creak(d, r, 0, r.range(0.4, 0.8), r.range(30, 45), r.range(18, 28), [[160, 0.04, 1], [260, 0.03, 0.5]], 0.5);
        placeAt(st, filt(d, 'lp', 1200), t, r.range(-0.8, 0.8), 0.05);
    }
    return looped(wetStereo(st, { t60: 1.5, damp: 0.7 }, 0.5), 2);
}

function gulls(r) {
    const len = 16, st = stereo(len + 2);
    st.forEach((c) => gusts(c, r, { lo: 260, hi: 800, rate: 0.08, depth: 0.5, gain: 0.25 }));
    // Gulls far out over the water: a falling cry, often two or three together.
    for (let t = r.range(0.5, 2); t < len - 1.5; t += r.range(1.8, 4.5)) {
        const pan = r.range(-0.95, 0.95), near = r.range(0.3, 1), f = r.range(1500, 2000);
        const n = Math.round(r.range(1, 3)), notes = [];
        for (let k = 0; k < n; k++) notes.push([r.range(0.25, 0.4), (u) => f * (1.15 - 0.45 * u * u), 1, 1.2, r.range(0.08, 0.2)]);
        // A gull's voice is rough: a little of its own note's harmonics, and a buzz.
        let call = phrase(r, notes, 3000, 55);
        call = soften(call, 1.6);
        placeAt(st, call, t, pan, 0.07 * near);
    }
    return looped(wetStereo(st, { t60: 0.8, damp: 0.6 }, 0.7), 2);
}

function owls(r) {
    const len = 18, st = stereo(len + 2);
    // An owl across the wood: hoo … hoo-hoo, low and round.
    for (let t = r.range(1, 3); t < len - 2.5; t += r.range(5, 9)) {
        const f = r.range(380, 460), pan = r.range(-0.9, 0.9);
        const call = phrase(r, [[0.35, (u) => f * (1 + 0.04 * Math.sin(Math.PI * u)), 1, 1.1, 0.5],
            [0.18, () => f * 0.97, 0.7, 1.1, 0.08], [0.45, (u) => f * 0.97 * (1 - 0.04 * u), 0.85, 1.1]], 1100);
        placeAt(st, call, t, pan, 0.08);
    }
    // … and the crickets, fewer and further.
    const cr = crickets(r);
    st.forEach((c, i) => add(c, cr[i], 0, 0.5));
    return looped(wetStereo(st, { t60: 1.8, damp: 0.7 }, 1.1), 2);
}

function volcanic(r) {
    const len = 16, st = stereo(len + 2);
    // The ground rumbles: low noise that rises and falls slowly.
    st.forEach((c, e) => {
        const x = filt(brown(c.length, r), 'lp', 90, 0.9), ph = r.range(0, TAU);
        for (let i = 0; i < c.length; i++) {
            const t = i / SR;
            c[i] += x[i] * 2.4 * (0.6 + 0.4 * Math.sin(TAU * 0.05 * t + ph + e));
        }
    });
    // Steam hissing out of a vent, now and then.
    for (let t = r.range(1, 4); t < len - 2; t += r.range(3, 7)) {
        const d = zeros(2.5);
        hiss(d, r, 0, 900, 3200, 0.3, 0.6, 0.6);
        placeAt(st, d, t, r.range(-0.9, 0.9), 0.06);
    }
    // Crackle: stones and cinders settling.
    for (let t = 0.2; t < len; t += r.range(0.15, 0.8)) {
        const d = zeros(0.05);
        hiss(d, r, 0, 500, 1800, 0.0005, 0.004, 1);
        placeAt(st, d, t, r.range(-1, 1), r.range(0.005, 0.02));
    }
    return looped(wetStereo(st, { t60: 1.2, damp: 0.6 }, 0.6), 2);
}

/** A stream over stones: a babble of small gurgles over a soft rush. */
function stream(r) {
    const len = 12, st = stereo(len + 1.5);
    st.forEach((c, e) => {
        const rush = filt(band(pink(c.length, r), 250, 2400), 'peak', 700, 0.8, 3), ph = r.range(0, TAU);
        for (let i = 0; i < c.length; i++) {
            const t = i / SR;
            c[i] += rush[i] * 0.45 * (0.8 + 0.2 * Math.sin(TAU * 0.3 * t + ph + e));
        }
    });
    for (let t = 0; t < len + 1; t += r.range(0.012, 0.06)) {
        const b = zeros(0.1);
        bubble(b, 0, r.log(350, 1600), r.range(0.015, 0.05), 1);
        placeAt(st, b, t, r.range(-1, 1), r.range(0.01, 0.05));
    }
    return looped(st.map(c => filt(c, 'lp', 4200, 0.6)));
}

/** The roar of falling water: broad, steady, heavy at the bottom, with spray. */
function waterfall(r) {
    const len = 12, st = stereo(len + 1.5);
    st.forEach((c, e) => {
        const roar = filt(band(pink(c.length, r), 60, 3800), 'peak', 300, 0.7, 5);
        const low = filt(brown(c.length, r), 'lp', 160);
        const ph = r.range(0, TAU);
        for (let i = 0; i < c.length; i++) {
            const t = i / SR;
            c[i] += (roar[i] * 0.9 + low[i] * 0.6) * (0.9 + 0.1 * Math.sin(TAU * 0.41 * t + ph + e));
        }
    });
    for (let t = 0; t < len + 1; t += r.range(0.01, 0.04)) {
        const b = zeros(0.08);
        bubble(b, 0, r.log(250, 900), r.range(0.02, 0.05), 1);
        placeAt(st, b, t, r.range(-1, 1), r.range(0.01, 0.04));
    }
    return looped(st.map(c => filt(c, 'lp', 4500, 0.6)));
}

/** A stroke under water: the push of an arm through it, dull and slow, and a few bubbles let go. */
function waterStroke(r) {
    const out = zeros(0.9);
    const push = shape(filt(brown(secs(0.9), r), 'lp', (t) => 180 + 520 * Math.sin(Math.PI * clamp(t / 0.55, 0, 1)), 1.4),
        (t) => smooth(t / 0.12) * Math.exp(-Math.max(0, t - 0.3) / 0.2));
    add(out, push, 0, 2.2);
    add(out, shape(filt(pink(secs(0.6), r), 'bp', 420, 1.2), (t) => Math.sin(Math.PI * clamp(t / 0.5, 0, 1)) ** 2), 0.05, 0.5);
    for (let k = 0; k < 5; k++) bubble(out, 0.15 + r() * 0.5, r.log(220, 700), r.range(0.04, 0.09), r.range(0.05, 0.14));
    return [filt(out, 'lp', 1400)];
}

// ── Rain ─────────────────────────────────────────────────────────────────────

/**
 * Rain, heard from a little way inside it. Two things together, because each
 * alone was tried and was wrong:
 *
 *   • The wash — all the rain too far off to be drops: a soft, level rush,
 *     most of it between a few hundred and a few thousand hertz, that swells
 *     and eases a little. By itself (filtered noise) it hissed.
 *   • The patter — drops landing nearer, each a soft tick in a band of its own
 *     (a leaf, wet earth, a puddle are not one note), as many again at twice
 *     the distance and each a quarter as loud. By themselves, with some landing
 *     at the listener's feet, they crackled like a bad wire.
 *
 * So the drops keep their distance (none within `near` metres, so none
 * stands out), come in gently (a thousandth of a second), carry nothing much
 * above 4 kHz, and lie on the wash rather than making it. WeatherAudio.js
 * plays `rain_light` and `rain_heavy` and moves between them.
 */
function rain(r, heavy) {
    const len = 18, fold = 2.5, st = stereo(len + fold), n = st[0].length;
    const drops = Math.round((heavy ? 4200 : 520) * (len + fold)), near = heavy ? 7 : 5, reach = heavy ? 34 : 26;
    const L = st[0], R = st[1];
    for (let k = 0; k < drops; k++) {
        const d = near + reach * Math.sqrt(r());             // metres off: even over the ground
        const size = Math.exp(r.gauss() * 0.35);
        const amp = size / d;
        const lo = r.log(280, 1500), hi = Math.min(lo * r.range(2, 3.5), 1400 + 16000 / d);
        const tau = r.range(0.002, 0.006) * (0.7 + 0.3 * size) * (heavy ? 1.2 : 1);
        const m = secs(0.001 + tau * 6), o = Math.floor(r() * (n - m));
        const a = (r.range(-1, 1) + 1) * Math.PI / 4, gl = Math.cos(a) * amp, gr = Math.sin(a) * amp;
        const kl = 1 - Math.exp(-TAU * hi / SR), kh = 1 - Math.exp(-TAU * lo / SR);
        let lp = 0, lp2 = 0, hp = 0;
        for (let i = 0; i < m; i++) {
            const tt = i / SR;
            lp += ((r() * 2 - 1) - lp) * kl;
            lp2 += (lp - lp2) * kl;                          // twice: a soft tick, not a click
            hp += (lp2 - hp) * kh;
            const v = (lp2 - hp) * Math.exp(-tt / tau) * smooth(tt / 0.001);
            L[o + i] += v * gl; R[o + i] += v * gr;
        }
    }
    const patter = Math.max(...st.map(rms)) || 1;
    // The wash, each ear its own, about as strong as the patter (stronger in a downpour).
    st.forEach((c, e) => {
        const w = filt(band(pink(n, r), heavy ? 260 : 380, heavy ? 3000 : 2600), 'peak', 1100, 0.7, 3);
        const k = patter / (rms(w) || 1) * (heavy ? 1.5 : 1.1), a = r.range(0, TAU), b = r.range(0, TAU);
        for (let i = 0; i < n; i++) {
            const t = i / SR;
            c[i] += w[i] * k * (0.86 + 0.09 * Math.sin(TAU * t / 7.3 + a + e) + 0.05 * Math.sin(TAU * t / 2.9 + b));
        }
    });
    return looped(st.map(c => filt(band(c, 140, 4600), 'lp', 5200, 0.6)), fold);
}

// ── Things in the world ──────────────────────────────────────────────────────

/** A value wandering between 0 and 1, about `hz` times a second, smoothly. */
function wander(r, n, hz) {
    const out = new Float32Array(n), step = Math.max(2, Math.round(SR / hz));
    let a = r(), b = r();
    for (let i = 0; i < n; i++) {
        const j = i % step;
        if (j === 0 && i) { a = b; b = r(); }
        out[i] = lerp(a, b, smooth(j / step));
    }
    return out;
}
const toRms = (x, target) => { const k = target / (rms(x) || 1); for (let i = 0; i < x.length; i++) x[i] *= k; return x; };

/**
 * A hard landing: the body's weight meeting the ground — low, felt more than
 * heard — the knees and soles taking it a moment after, and the ground
 * crunching under the feet: grit and stones grinding as the weight comes on.
 */
function landCrunch(r) {
    const out = zeros(0.8), k = r.range(0.9, 1.1);
    part(out, weight(r, 48 * k, 0.07), 0.004, -5);
    part(out, weight(r, 120 * k, 0.025), 0.014, -9);
    part(out, shaker(r, 0.5, { energy: (t) => pulse(t - 0.004, 0.006, 0.075), rate: 3200, decay: 0.0016,
        res: [[900, 2.2, 1, 0.5], [2100, 2.2, 0.7, 0.5], [4000, 2, 0.35, 0.4]], size: [0.1, 1] }), 0, 0);
    part(out, scrape(r, 0.15, 400, 2500, (t) => pulse(t - 0.004, 0.01, 0.04)), 0, -15);    // clothes and gear
    return [out];
}

/** Hurt by a fall: the body hitting the ground, limbs and clothes after it, a little grit. */
function fall(r) {
    const out = zeros(0.6);
    part(out, weight(r, 55, 0.06), 0.003, 0);
    part(out, weight(r, 110, 0.03), 0.02, -7);
    part(out, scrape(r, 0.2, 250, 2000, (t) => pulse(t - 0.003, 0.006, 0.05)), 0, -11);
    part(out, shaker(r, 0.3, { energy: (t) => pulse(t - 0.01, 0.005, 0.04), rate: 1500, decay: 0.0015, res: [[1000, 2, 1, 0.4], [2200, 2, 0.5, 0.4]] }), 0, -12);
    return [out];
}

/**
 * A bite, heard from inside the head: the teeth going through and two or
 * three chews, each a crunch of the food breaking (a shaker), the jaw's weight
 * under it, and the top taken off — bone carries the low part, not the air.
 */
function eat(r) {
    const out = zeros(0.65);
    let t = 0.004;
    for (let c = 0, n = Math.round(r.range(2, 3)); c < n; c++) {
        const w = c === 0 ? 0 : -r.range(4, 7);
        part(out, shaker(r, 0.2, { energy: (tt) => pulse(tt, 0.008, 0.035), rate: 4500, decay: 0.0012,
            res: [[1100, 1.3, 1, 0.5], [2400, 1.6, 0.6, 0.4], [480, 1.2, 0.6, 0.3]] }), t, w);
        part(out, weight(r, 140, 0.015), t, w - 9);
        t += r.range(0.13, 0.18);
    }
    return [filt(out, 'lp', 3200)];
}

/** A blow landing on someone: the weight of it, the slap, cloth. */
function punch(r) {
    const out = zeros(0.4), k = r.range(0.9, 1.1);
    part(out, weight(r, 95 * k, 0.03), 0.002, 0);
    part(out, snap(r, 1400 * k, 0.0012), 0.002, -6);
    part(out, shape(band(white(secs(0.05), r), 500, 3000), (t) => pulse(t, 0.002, 0.012)), 0.002, -10);
    part(out, scrape(r, 0.1, 300, 2000, (t) => pulse(t, 0.005, 0.02)), 0.004, -16);
    return [out];
}

/**
 * A fire, from a few metres: the low roar of the flames lapping (its
 * loudness wandering a few times a second), a flutter of the flames above it,
 * a soft hiss of gas, and the crackle — wood splitting in the heat — in
 * little clusters, now and then a log snapping.
 */
function fire(r) {
    const len = 10, fold = 1.5, st = stereo(len + fold), n = st[0].length;
    st.forEach((c) => {
        const lap = toRms(filt(filt(brown(n, r), 'lp', 320, 0.7), 'hp', 70, 0.7), 1), flutter = toRms(band(pink(n, r), 250, 1100), 1), gas = toRms(band(white(n, r), 2500, 6000), 1);
        const w1 = wander(r, n, 2.5), w2 = wander(r, n, 7), w3 = wander(r, n, 1.2);
        for (let i = 0; i < n; i++) c[i] += 0.1 * (lap[i] * (0.35 + 0.35 * w1[i]) + flutter[i] * (0.2 + 0.45 * w2[i]) + gas[i] * (0.05 + 0.06 * w3[i]));
    });
    for (let t = 0; t < len + fold;) {
        const pan = r.range(-0.8, 0.8);
        let tt = t;
        for (let k = 0, m = Math.round(r.range(1, 6)); k < m; k++) {
            const x = snap(r, r.log(1200, 5000), r.range(0.0002, 0.0008));
            placeAt(st, x, tt, clamp(pan + r.range(-0.1, 0.1), -1, 1), r.range(0.3, 1.4) * (k === 0 ? 1 : 0.6) / (peak(x) || 1) * 0.6);
            tt += r.range(0.004, 0.03);
        }
        if (r() < 0.12) {
            const f = r.range(600, 1400), x = zeros(0.15);
            part(x, snap(r, 2200, 0.0008), 0, 0);
            part(x, rung(r, [[f, 0.01, 1], [f * 2.2, 0.006, 0.4]], 0.5, 0.15), 0, -6);
            placeAt(st, x, tt, pan, r.range(0.25, 0.45));
        }
        t += -Math.log(1 - r()) / 7;
    }
    return looped(st.map(c => filt(c, 'lp', 7500, 0.6)), fold);
}

/** A fuse burning down: powder spitting — a hiss in uneven spurts — and tiny crackles; it flares as it is lit. */
function fuse(r) {
    const len = 3.4, n = secs(len), out = new Float32Array(n);
    const h = toRms(band(white(n, r), 1800, 7500), 1), lo = toRms(band(pink(n, r), 300, 1500), 1);
    const sp = wander(r, n, 35), sp2 = wander(r, n, 9);
    for (let i = 0; i < n; i++) {
        const t = i / SR, flare = 1 + 1.5 * Math.exp(-t / 0.12), on = smooth(t / 0.01) * smooth((len - t) / 0.08);
        out[i] = (h[i] * (0.2 + 0.8 * sp[i] ** 1.6) * 0.5 + lo[i] * (0.3 + 0.7 * sp2[i]) * 0.2) * flare * on;
    }
    for (let t = 0.02; t < len - 0.05; t += -Math.log(1 - r()) / 25) part(out, snap(r, r.log(2000, 6000), 0.0002), t, -r.range(2, 12));
    return [out];
}

/**
 * A bomb going off, from a little way off: the shock (a crack with
 * everything in it), the boom — the air pushed out and falling back, low
 * noise and one slow swing of pressure, not a note — the roar of the
 * fireball, its top falling as it burns out, then what was thrown up coming
 * down for two seconds, and the country round giving it all back, long and dark.
 */
function explosion(r) {
    const len = 4, out = zeros(len), k = r.range(0.9, 1.1);
    part(out, snap(r, 1500, 0.0015), 0.002, -2);
    part(out, shape(filt(white(secs(0.03), r), 'lp', 5000), (t) => pulse(t, 0.0005, 0.006)), 0.002, -4);
    part(out, shape(filt(filt(brown(secs(2), r), 'lp', 110 * k, 0.8), 'lp', 160 * k), (t) => pulse(t, 0.006, 0.35)), 0.002, 0);
    const sub = zeros(1);
    for (let i = 0, ph = 0; i < sub.length; i++) { const t = i / SR; ph += TAU * 38 * k * (1 - 0.3 * Math.min(1, t)) / SR; sub[i] = Math.sin(ph) * pulse(t, 0.004, 0.16); }
    part(out, sub, 0.003, -5);
    const ph0 = r() * TAU;
    part(out, shape(filt(pink(secs(2.5), r), 'lp', (t) => 300 + 2600 * Math.exp(-t / 0.35), 0.7),
        (t) => pulse(t, 0.015, 0.45) * (0.75 + 0.25 * Math.sin(TAU * 13 * t + ph0))), 0.004, 0);
    part(out, shaker(r, len, { energy: (t) => (t < 0.25 ? 0 : Math.exp(-(t - 0.25) / 0.7)), rate: 900, decay: 0.002,
        res: [[800, 2, 1, 0.5], [1900, 2, 0.6, 0.5], [3800, 2, 0.3, 0.4]], size: [0.05, 1] }), 0, -11);
    for (let i = 0; i < 12; i++) part(out, weight(r, r.range(70, 200), 0.015), 0.35 + 1.8 * r() ** 1.4, -r.range(14, 24));
    return [inSpace(out, { t60: 2.6, damp: 0.75 }, 0.55)];
}

/** Steel struck down a flint: a short bright scrape, sparks spitting off it, the steel ringing a moment. */
function flintStrike(r) {
    const out = zeros(0.4), k = r.range(0.92, 1.08), d = r.range(0.03, 0.06);
    part(out, scrape(r, d + 0.02, 2500 * k, 9000, (t) => pulse(t, 0.002, d * 0.5)), 0, 0);
    part(out, snap(r, 3500 * k), 0.001, -3);
    part(out, rung(r, [[3150 * k, 0.03, 1], [5300 * k, 0.02, 0.6], [7400 * k, 0.012, 0.3]], 0.2), 0.002, -14);
    for (let i = 0, n = Math.round(r.range(5, 11)); i < n; i++) part(out, snap(r, r.log(3000, 8000), 0.00015), 0.01 + 0.18 * r() ** 1.5, -r.range(10, 22));
    return [out];
}

/**
 * A bucket dipped and filled: the rim meeting the water (a slap, the metal
 * ringing a moment, damped by the water), the water pouring in — a gush, and
 * gulps of air leaving, each higher than the last as the air space shrinks.
 */
function bucketFill(r) {
    const out = zeros(1.2), k = r.range(0.94, 1.06);
    part(out, splash(r, false)[0], 0, -4);
    part(out, rung(r, [[420 * k, 0.06, 1], [980 * k, 0.045, 0.6], [1650 * k, 0.03, 0.4], [2600 * k, 0.02, 0.2]], 0.6, 0.3), 0.004, -10);
    part(out, shape(filt(pink(secs(0.8), r), 'bp', (t) => 900 + 600 * t, 0.9), (t) => smooth(t / 0.05) * smooth((0.75 - t) / 0.3)), 0.06, -8);
    for (let i = 0; i < 9; i++) {
        const x = zeros(0.1);
        bubble(x, 0, (260 + i * 70) * k * r.range(0.92, 1.08), r.range(0.03, 0.06), 1);
        part(out, x, 0.08 + i * r.range(0.06, 0.09), -r.range(4, 10));
    }
    return [out];
}

/** A bucket emptied: the water leaving in a gush, air gulping back in, and the sheet of it landing and spattering. */
function bucketEmpty(r) {
    const len = 1.5, out = zeros(len), k = r.range(0.94, 1.06);
    part(out, shape(filt(pink(secs(0.9), r), 'bp', (t) => 700 - 200 * t, 0.8), (t) => smooth(t / 0.08) * smooth((0.85 - t) / 0.35)), 0.01, -6);
    for (let i = 0; i < 6; i++) {
        const x = zeros(0.1);
        bubble(x, 0, r.range(180, 380) * k, r.range(0.04, 0.07), 1);
        part(out, x, 0.05 + i * r.range(0.08, 0.12), -r.range(6, 12));
    }
    part(out, shaker(r, len, { energy: (t) => (t < 0.12 ? 0 : smooth((t - 0.12) / 0.06) * Math.exp(-Math.max(0, t - 0.6) / 0.25)), rate: 2500, decay: 0.0012,
        res: [[900, 1.2, 1, 0.4], [2300, 1.4, 0.6, 0.4], [4500, 1.5, 0.25, 0.3]] }), 0, -3);
    part(out, weight(r, 90, 0.04), 0.13, -10);
    return [out];
}

/** Meat over the fire: fat spitting — a dense, fine crackle over a hiss — and a pop now and then. */
function sizzle(r) {
    const len = 1.6, out = zeros(len);
    const e = (t) => smooth(t / 0.04) * (0.55 + 0.45 * Math.exp(-t / 0.3)) * smooth((len - t) / 0.4);
    part(out, shaker(r, len, { energy: e, rate: 3000, decay: 0.0005, res: [[3500, 1.5, 1, 0.4], [6000, 2, 0.6, 0.3], [1800, 1.2, 0.35, 0.3]] }), 0, 0);
    part(out, shape(band(white(secs(len), r), 3500, 9000), e), 0, -12);
    for (let i = 0; i < 7; i++) part(out, snap(r, r.log(1500, 4000), 0.0006), 0.05 + r() * (len - 0.4), -r.range(4, 12));
    return [out];
}

/** A wooden chest: a box, so it rings lower and longer than a board. */
const CHEST = [[190, 0.05, 1], [320, 0.04, 0.8], [520, 0.03, 0.55], [860, 0.02, 0.3], [1400, 0.012, 0.15]];
/**
 *   open   the hasp lifting, the hinges turning as the lid comes up, air into
 *          the box, and the lid falling back against its stop
 *   close  the lid swinging down, meeting the box — a hollow knock, the box
 *          ringing — and the hasp dropping just after
 */
function chestSound(open, r) {
    const out = zeros(0.9), k = r.range(0.94, 1.06), wood = (s = 1) => CHEST.map(([f, d, a]) => [f * k * s, d, a]);
    if (open) {
        latch(out, r, 0.004, 1900 * k, 0.25);
        creak(out, r, 0.03, r.range(0.22, 0.3), r.range(55, 70), r.range(90, 120), wood(2.2), 0.06);
        hiss(out, r, 0.04, 200, 1200, 0.1, 0.1, 0.04);
        const at = r.range(0.33, 0.4);
        part(out, weight(r, 110 * k, 0.02), at, -10);
        part(out, rung(r, wood(1.1), 0.85), at, -12);
    } else {
        hiss(out, r, 0.003, 150, 900, 0.05, 0.06, 0.06);
        const at = 0.06;
        part(out, weight(r, 85 * k, 0.035), at, -2);
        part(out, rung(r, wood(), 0.85, 0.5), at, -4);
        part(out, snap(r, 1700, 0.0008), at, -8);
        latch(out, r, at + r.range(0.03, 0.05), 1700 * k, 0.3);
    }
    return [out];
}

/** A plate set down: glazed clay on wood — a clack, a short bright ring, and a smaller clack as it settles flat. */
function platePlace(r) {
    const out = zeros(0.6), k = r.range(0.94, 1.06);
    const plate = [[1260 * k, 0.12, 1], [2950 * k, 0.08, 0.7], [4900 * k, 0.05, 0.45], [6900 * k, 0.03, 0.25], [2050 * k, 0.06, 0.3]];
    part(out, snap(r, 3000 * k, 0.0003), 0.002, 0);
    part(out, rung(r, plate, 0.3, 0.6), 0.002, -6);
    part(out, weight(r, 170, 0.01), 0.002, -8);
    const at = r.range(0.018, 0.03);
    part(out, snap(r, 3400 * k, 0.0003), at, -8);
    part(out, rung(r, plate.slice(0, 2), 0.3, 0.4), at, -14);
    return [out];
}

// ── Writing them out ─────────────────────────────────────────────────────────

function wav(chans) {
    const n = chans[0].length, ch = chans.length, buf = Buffer.alloc(44 + n * ch * 2);
    buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * ch * 2, 4); buf.write('WAVEfmt ', 8);
    buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(ch, 22);
    buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * ch * 2, 28); buf.writeUInt16LE(ch * 2, 32); buf.writeUInt16LE(16, 34);
    buf.write('data', 36); buf.writeUInt32LE(n * ch * 2, 40);
    for (let i = 0, o = 44; i < n; i++) for (let c = 0; c < ch; c++, o += 2) {
        buf.writeInt16LE(Math.round(clamp(chans[c][i], -1, 1) * 32767), o);
    }
    return buf;
}

/**
 * The last thing done to every one-shot: nothing above `top` Hz to speak of,
 * and a little air round it (`air`: how much, `room`: how long it hangs), so
 * it is a sound in a place and not a sample in a speaker.
 */
function finish(c, top, air, room) {
    const y = filt(filt(c, 'hp', 35), 'lp', top, 0.6);
    return air > 0 ? inSpace(y, { t60: room, damp: 0.6 }, air) : y;
}

let written = 0, bytes = 0;
const _cleared = new Set();
/** The takes of `base` already in `folder` go, the first time this run writes one of it. */
function clearTakes(folder, name) {
    const base = name.replace(/_\d+$/, '');
    if (_cleared.has(folder + '/' + base) || !fs.existsSync(folder)) return;
    _cleared.add(folder + '/' + base);
    for (const f of fs.readdirSync(folder)) if (f.replace(/\.(ogg|wav)$/, '').replace(/_\d+$/, '') === base) fs.unlinkSync(path.join(folder, f));
}
/**
 * Make one sound and write it. `level` is its peak, 0 … 1 — or `rms` its
 * loudness, for a loop, which is steady and is heard as that; `loop` keeps its
 * length exactly (a loop must not be trimmed) and is written as it was made.
 */
function emit(dir, name, make, { level = 0.5, rms: loud = 0, loop = false, quality = 4, top = 6000, air = 0.3, room = 0.3 } = {}) {
    if (ONLY.length && !ONLY.some(o => name.startsWith(o))) return;
    let chans = make(rng(seedOf(name)));
    if (!loop) chans = trim(chans.map(c => finish(c, top, air, room)));
    if (loud) {
        const k = loud / (Math.max(...chans.map(rms)) || 1);
        for (const c of chans) for (let i = 0; i < c.length; i++) c[i] = Math.tanh(c[i] * k);    // a near drop presses, it does not clip
    } else {
        const p = Math.max(...chans.map(peak)) || 1;
        for (const c of chans) for (let i = 0; i < c.length; i++) c[i] *= level / p;
    }
    const folder = path.join(OUT, dir);
    fs.mkdirSync(folder, { recursive: true });
    clearTakes(folder, name);
    const wavPath = path.join(folder, `${name}.wav`), oggPath = path.join(folder, `${name}.ogg`);
    fs.writeFileSync(wavPath, wav(chans));
    let file = wavPath;
    if (HAVE_FFMPEG) {
        const res = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', wavPath, '-c:a', 'libvorbis', '-q:a', String(quality), oggPath]);
        if (res.status === 0) { fs.unlinkSync(wavPath); file = oggPath; }
    } else if (fs.existsSync(oggPath)) fs.unlinkSync(oggPath);
    written++; bytes += fs.statSync(file).size;
    console.log(`${dir}/${path.basename(file).padEnd(28)} ${(chans[0].length / SR).toFixed(2).padStart(6)} s  ${String(chans.length)} ch  peak ${Math.max(...chans.map(peak)).toFixed(2)}  rms ${rms(chans[0]).toFixed(3)}`);
}

for (const g of Object.keys(GROUND)) {
    const { top, level: k = 1 } = GROUND[g];
    for (let i = 1; i <= 6; i++) emit('blocks', `${g}_step_${i}`, (r) => step(g, r), { level: 0.42 * k, top });
    for (let i = 1; i <= 3; i++) emit('blocks', `${g}_hit_${i}`, (r) => hit(g, r), { level: 0.48 * k, top });
    for (let i = 1; i <= 2; i++) emit('blocks', `${g}_break_${i}`, (r) => breakUp(g, r), { level: 0.58 * k, top });
    for (let i = 1; i <= 2; i++) emit('blocks', `${g}_place_${i}`, (r) => place(g, r), { level: 0.48 * k, top });
}
for (const kind of ['door_open', 'door_close', 'gate_open', 'gate_close']) {
    for (let i = 1; i <= 2; i++) emit('blocks', `${kind}_${i}`, (r) => doorSound(kind, r), { level: kind.endsWith('close') ? 0.5 : 0.4, top: 4500, air: 0.3, room: 0.35 });
}
for (let i = 1; i <= 2; i++) emit('blocks', `water_splash_${i}`, (r) => splash(r, true), { level: 0.6, top: 5000 });
for (let i = 1; i <= 3; i++) emit('blocks', `water_swim_${i}`, (r) => splash(r, false), { level: 0.4, top: 4500 });
for (let i = 1; i <= 3; i++) emit('blocks', `water_stroke_${i}`, waterStroke, { level: 0.42, top: 1800, air: 0 });

// Out of doors, a voice has a field round it: more air, and longer.
const VOICES = { cow, sheep, pig, chicken };
const SPOKEN = { top: 5000, air: 0.4, room: 0.55 };
for (const [name, fn] of Object.entries(VOICES)) {
    for (let i = 1; i <= 3; i++) emit('entities', `${name}_idle_${i}`, (r) => fn(r, 'idle', i), { level: 0.5, ...SPOKEN });
    for (let i = 1; i <= 2; i++) emit('entities', `${name}_hurt_${i}`, (r) => fn(r, 'hurt', i), { level: 0.58, ...SPOKEN });
}
for (let i = 1; i <= 4; i++) emit('entities', `quiddle_idle_${i}`, (r) => person(r, 'idle', i), { level: 0.4, ...SPOKEN });
for (let i = 1; i <= 3; i++) emit('entities', `quiddle_hurt_${i}`, (r) => person(r, 'hurt', i), { level: 0.55, ...SPOKEN });
for (let i = 1; i <= 4; i++) emit('entities', `quiddle_f_idle_${i}`, (r) => person(r, 'idle', i, true), { level: 0.4, ...SPOKEN, top: 6500 });
for (let i = 1; i <= 3; i++) emit('entities', `quiddle_f_hurt_${i}`, (r) => person(r, 'hurt', i, true), { level: 0.55, ...SPOKEN, top: 6500 });
for (let i = 1; i <= 3; i++) emit('entities', `player_hurt_${i}`, (r) => playerHurt(r, i), { level: 0.58, top: 5000 });
for (let i = 1; i <= 3; i++) emit('entities', `player_f_hurt_${i}`, (r) => playerHurt(r, i, true), { level: 0.58, top: 6500 });
for (let i = 1; i <= 3; i++) emit('entities', `land_crunch_${i}`, landCrunch, { level: 0.62, top: 6500 });
for (let i = 1; i <= 2; i++) emit('entities', `fall_${i}`, fall, { level: 0.62 });
for (let i = 1; i <= 3; i++) emit('entities', `eat_${i}`, eat, { level: 0.45, top: 3200, air: 0 });
for (let i = 1; i <= 2; i++) emit('entities', `pickup_${i}`, pickup, { level: 0.34, top: 4500 });
for (let i = 1; i <= 3; i++) emit('entities', `swing_${i}`, swing, { level: 0.32, top: 4500 });
for (let i = 1; i <= 3; i++) emit('entities', `punch_${i}`, punch, { level: 0.58, top: 6000 });
for (let i = 1; i <= 4; i++) emit('entities', `hoof_step_${i}`, (r) => footfall('hoof', r), { level: 0.5, top: 3200 });
for (let i = 1; i <= 4; i++) emit('entities', `trotter_step_${i}`, (r) => footfall('trotter', r), { level: 0.36, top: 3800 });
for (let i = 1; i <= 3; i++) emit('entities', `chicken_step_${i}`, (r) => footfall('chicken', r), { level: 0.2, top: 3600 });
emit('entities', 'bow_draw', bowDraw, { level: 0.36, top: 4500 });
for (let i = 1; i <= 2; i++) emit('entities', `bow_shoot_${i}`, bowShoot, { level: 0.5, top: 4500 });
for (let i = 1; i <= 2; i++) emit('entities', `arrow_hit_${i}`, arrowHit, { level: 0.55, top: 4500 });

emit('blocks', 'fuse_1', fuse, { level: 0.42, top: 8000, air: 0.15 });
for (let i = 1; i <= 2; i++) emit('blocks', `explosion_${i}`, explosion, { level: 0.85, top: 7000, air: 0 });
for (let i = 1; i <= 3; i++) emit('blocks', `flint_strike_${i}`, flintStrike, { level: 0.42, top: 10000, air: 0.2 });
for (let i = 1; i <= 2; i++) emit('blocks', `bucket_fill_${i}`, bucketFill, { level: 0.5, top: 6500 });
for (let i = 1; i <= 2; i++) emit('blocks', `bucket_empty_${i}`, bucketEmpty, { level: 0.5, top: 6500 });
for (let i = 1; i <= 2; i++) emit('blocks', `sizzle_${i}`, sizzle, { level: 0.4, top: 9500, air: 0.1 });
emit('blocks', 'chest_open_1', (r) => chestSound(true, r), { level: 0.45, top: 6000, air: 0.25, room: 0.3 });
emit('blocks', 'chest_close_1', (r) => chestSound(false, r), { level: 0.5, top: 6000, air: 0.25, room: 0.3 });
for (let i = 1; i <= 2; i++) emit('blocks', `plate_place_${i}`, platePlace, { level: 0.42, top: 9000, air: 0.2 });

emit('ui', 'click', click, { level: 0.3, top: 4500, air: 0.15, room: 0.15 });

emit('ambiant', 'birds', birds, { rms: 0.02, loop: true });
emit('ambiant', 'crickets', crickets, { rms: 0.025, loop: true });
emit('ambiant', 'cave', cave, { level: 0.7, loop: true });
emit('ambiant', 'water', water, { level: 0.5, loop: true });
emit('ambiant', 'underwater', underwater, { level: 0.75, loop: true });
emit('ambiant', 'jungle', jungle, { rms: 0.03, loop: true });
emit('ambiant', 'jungle_night', jungleNight, { rms: 0.03, loop: true });
emit('ambiant', 'frogs', frogs, { rms: 0.03, loop: true });
emit('ambiant', 'cicadas', cicadas, { rms: 0.025, loop: true });
emit('ambiant', 'desert_wind', desertWind, { rms: 0.05, loop: true });
emit('ambiant', 'cold_wind', coldWind, { rms: 0.05, loop: true });
emit('ambiant', 'pines', pines, { rms: 0.04, loop: true });
emit('ambiant', 'gulls', gulls, { rms: 0.025, loop: true });
emit('ambiant', 'owls', owls, { rms: 0.025, loop: true });
emit('ambiant', 'volcanic', volcanic, { rms: 0.06, loop: true });
emit('ambiant', 'fire', fire, { rms: 0.05, loop: true });
emit('ambiant', 'stream', stream, { rms: 0.06, loop: true });
emit('ambiant', 'waterfall', waterfall, { rms: 0.08, loop: true });
emit('ambiant', 'rain_light', (r) => rain(r, false), { rms: 0.055, loop: true, quality: 5 });
emit('ambiant', 'rain_heavy', (r) => rain(r, true), { rms: 0.11, loop: true, quality: 5 });

console.log(`\n${written} sounds, ${(bytes / 1024).toFixed(0)} KB, in ${OUT}${HAVE_FFMPEG ? '' : '  (WAV: ffmpeg not found)'}`);
