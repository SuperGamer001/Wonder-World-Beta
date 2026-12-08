/**
 * WeatherAudio — rain, wind and thunder.
 *
 *   rain    two loops of drops falling (data/sounds/ambiant/rain_light and
 *           rain_heavy, made a drop at a time by tools/gen_sounds.mjs), moved
 *           between as it gets heavier, with a low roar under a downpour;
 *           muffled under a roof or in a cave. It was filtered noise made
 *           here, which has rain's colour and none of its texture — it hissed.
 *           A pack without the files still gets that.
 *   hail    the same, brighter, rattling
 *   wind    brown noise through a band-pass that sweeps with the gusts; it
 *           blows harder the higher the player is off the ground (`setAir`:
 *           `aloft`), so a mountain top or a flight is windy on a calm day
 *   rush    the air going past a falling player: a roar that grows the further
 *           they have fallen (`setAir`: `rush`), so a long fall is felt
 *   thunder made for each strike: a crack for a close one, then rolls of low
 *           noise, each dying away, no two strikes alike. It arrives after
 *           distance / 343 seconds (one block = one metre), and the farther
 *           the strike the quieter and more muffled it is. (For a while it
 *           was files worked out pulse by pulse from a model of the channel;
 *           they sounded like a machine, and this is what was there before.)
 *           A pack may still supply thunder_close / _mid / _far and be played.
 *
 * It plays through the game's one mixer (Sound.js: its context and its weather
 * bus), which exists once the player has clicked into the game, and its volume
 * is Settings → Audio → Weather.
 */

import { sound } from './Sound.js';

const SPEED_OF_SOUND = 343;   // blocks (metres) per second

function noiseBuffer(ctx, seconds, kind) {
    const n = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, last = 0;
    for (let i = 0; i < n; i++) {
        const w = Math.random() * 2 - 1;
        if (kind === 'pink') {
            b0 = 0.99765 * b0 + w * 0.0990460;
            b1 = 0.96300 * b1 + w * 0.2965164;
            b2 = 0.57000 * b2 + w * 1.0526913;
            d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
        } else {
            last = (last + 0.02 * w) / 1.02;
            d[i] = last * 3.5;
        }
    }
    // Crossfade the ends so the loop point does not click.
    const fade = Math.min(2048, n >> 3);
    for (let i = 0; i < fade; i++) {
        const t = i / fade;
        d[i] = d[i] * t + d[n - fade + i] * (1 - t);
    }
    return buf;
}

export class WeatherAudio {
    constructor() {
        this.ctx = null;
        this.volume = 0.8;
        this.failed = false;
        // What the player's own movement does to the air (setAir).
        this.air = { rush: 0, aloft: 0 };
    }

    /**
     * How fast the air goes past the player and how high they are, each 0 … 1:
     * `rush` for a fall (by how far they have fallen), `aloft` for how far up
     * off the ground they are (world.js, every frame).
     */
    setAir(rush, aloft) {
        this.air.rush = Math.max(0, Math.min(1, rush || 0));
        this.air.aloft = Math.max(0, Math.min(1, aloft || 0));
    }

    setVolume(v) {
        this.volume = Math.max(0, Math.min(1, v ?? 0.8));
        if (this.master) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.1);
    }

    _init() {
        if (this.ctx || this.failed) return !!this.ctx;
        // The mixer exists once the player has done something (browsers refuse
        // to start audio before that, and warn every time it is tried).
        const mixer = sound.weatherBus();
        if (!mixer) return false;
        const ctx = this.ctx = mixer.ctx;
        this.master = ctx.createGain();
        this.master.gain.value = this.volume;
        this.master.connect(mixer.bus);

        const pink = noiseBuffer(ctx, 4, 'pink');
        const brown = noiseBuffer(ctx, 5, 'brown');
        const loop = (buf) => {
            const s = ctx.createBufferSource();
            s.buffer = buf; s.loop = true;
            s.start(0, Math.random() * buf.duration);
            return s;
        };

        // Rain: the two loops of drops (started when they have been decoded:
        // _rainLoops), low-passed by how exposed the player is.
        this.rainHp = ctx.createBiquadFilter(); this.rainHp.type = 'highpass'; this.rainHp.frequency.value = 120;
        this.rainLp = ctx.createBiquadFilter(); this.rainLp.type = 'lowpass'; this.rainLp.frequency.value = 12000;
        this.rainGain = ctx.createGain(); this.rainGain.gain.value = 0;
        this.rainHp.connect(this.rainLp).connect(this.rainGain).connect(this.master);
        this.lightGain = ctx.createGain(); this.lightGain.gain.value = 0;
        this.heavyGain = ctx.createGain(); this.heavyGain.gain.value = 0;
        this.lightGain.connect(this.rainHp);
        this.heavyGain.connect(this.rainHp);
        this._loop = loop;
        this._pink = pink;
        this._rain = null;         // 'drops' | 'noise' once its sources run

        // Heavy-rain body: the low roar under a downpour.
        this.roarLp = ctx.createBiquadFilter(); this.roarLp.type = 'lowpass'; this.roarLp.frequency.value = 420;
        this.roarGain = ctx.createGain(); this.roarGain.gain.value = 0;
        loop(brown).connect(this.roarLp).connect(this.roarGain).connect(this.master);

        // Wind: brown noise through a moving band-pass.
        this.windBp = ctx.createBiquadFilter(); this.windBp.type = 'bandpass'; this.windBp.Q.value = 0.8; this.windBp.frequency.value = 300;
        this.windGain = ctx.createGain(); this.windGain.gain.value = 0;
        loop(brown).connect(this.windBp).connect(this.windGain).connect(this.master);

        // The rush of a fall: air buffeting past the ears — a deep roar, not a
        // hiss. Brown noise through a low band that opens a little as the fall
        // goes on (it was pink noise up to 1.8 kHz: a whistle, too high for
        // wind), and a lower roar under it.
        this.rushBp = ctx.createBiquadFilter(); this.rushBp.type = 'bandpass'; this.rushBp.Q.value = 0.45; this.rushBp.frequency.value = 140;
        this.rushGain = ctx.createGain(); this.rushGain.gain.value = 0;
        this.rushTop = ctx.createBiquadFilter(); this.rushTop.type = 'lowpass'; this.rushTop.frequency.value = 520; this.rushTop.Q.value = 0.5;
        loop(brown).connect(this.rushBp).connect(this.rushTop).connect(this.rushGain).connect(this.master);
        this.rushLp = ctx.createBiquadFilter(); this.rushLp.type = 'lowpass'; this.rushLp.frequency.value = 90;
        this.rushLow = ctx.createGain(); this.rushLow.gain.value = 0;
        loop(brown).connect(this.rushLp).connect(this.rushLow).connect(this.master);
        return true;
    }

    /**
     * Start what rain is played from, once: the loops of drops when both are
     * decoded, or — where a pack has no such files — the old filtered noise.
     */
    _rainLoops() {
        if (this._rain) return;
        if (sound.has('rain_light') && sound.has('rain_heavy')) {
            const light = sound.buffer('rain_light'), heavy = sound.buffer('rain_heavy');
            if (!light || !heavy) return;                  // on their way
            this._loop(light).connect(this.lightGain);
            this._loop(heavy).connect(this.heavyGain);
            this._rain = 'drops';
        } else if (sound.loaded) {
            const hp = this.ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 350;
            const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 4200;
            const g = this.ctx.createGain(); g.gain.value = 0.6;
            this._loop(this._pink).connect(hp).connect(lp).connect(g);
            g.connect(this.lightGain); g.connect(this.heavyGain);
            this._rain = 'noise';
        }
    }

    /**
     * @param {object} s {
     *   rain     liquid precipitation at the player, 0..1
     *   pellet   sleet/hail share of it, 0..1
     *   wind     wind speed, blocks/s
     *   exposure 0 (deep underground) … 1 (open sky)
     *   covered  true under a roof or tree
     * }
     */
    update(dt, s) {
        // Ten times a second is plenty for ambience, and every setTargetAtTime
        // adds an event to the parameter's automation timeline.
        this._tick = (this._tick ?? 0) + dt;
        if (this._tick < 0.1) return;
        dt = this._tick;
        this._tick = 0;
        const air = this.air;
        const audible = (s.rain > 0.01 || s.wind > 3 || air.rush > 0.01 || air.aloft > 0.05) && this.volume > 0;
        if (!this.ctx && !audible) return;
        if (!this._init()) return;
        const ctx = this.ctx, t = ctx.currentTime;
        // A context can be suspended (tab in the background, OS audio change);
        // ask for it back now and then, not every frame.
        this._resumeT = (this._resumeT ?? 0) - dt;
        if (ctx.state === 'suspended' && this._resumeT <= 0) {
            this._resumeT = 2;
            ctx.resume().catch(() => {});
        }
        this.exposure = s.exposure;

        const ex = Math.max(0, Math.min(1, s.exposure));
        const r = Math.max(0, Math.min(1, s.rain));
        const muffle = s.covered ? 0.55 : 1;
        if (r > 0.01) this._rainLoops();
        // A shower is the light loop; as it gets heavier the dense one comes
        // up under it and the single drops are lost in it.
        const up = Math.max(0, Math.min(1, (r - 0.2) / 0.6)), heavy = up * up * (3 - 2 * up);
        this.lightGain.gain.setTargetAtTime(Math.sqrt(Math.min(1, r / 0.3)) * (1 - 0.7 * heavy), t, 0.5);
        this.heavyGain.gain.setTargetAtTime(heavy, t, 0.5);
        this.rainGain.gain.setTargetAtTime((0.42 + 0.28 * r) * ex * muffle, t, 0.6);
        this.rainLp.frequency.setTargetAtTime(s.covered ? 1100 : 9000, t, 0.4);
        this.rainHp.frequency.setTargetAtTime(120 + 1600 * s.pellet, t, 0.4);
        this.roarGain.gain.setTargetAtTime(Math.max(0, r - 0.4) * 0.35 * ex, t, 0.6);

        // High up, the wind blows whatever the weather, and harder than below.
        const w = Math.max(0, Math.min(1, (s.wind - 2) / 18 + 0.45 * air.aloft));
        this.windGain.gain.setTargetAtTime(Math.pow(w, 1.4) * 0.55 * (0.3 + 0.7 * ex) + 0.12 * air.aloft * ex, t, 0.3);
        this.windBp.frequency.setTargetAtTime(220 + w * 520 + 120 * air.aloft, t, 0.3);
        // A fall: at once, and more the longer it goes on (a quick ease: it is the player's own speed).
        // The air buffets: slow, uneven swells, not a steady tone.
        const ru = air.rush;
        const buffet = 0.8 + 0.2 * (0.55 * Math.sin(t * 3.1) + 0.3 * Math.sin(t * 7.3 + 1.7) + 0.15 * Math.sin(t * 1.3 + 0.4));
        this.rushGain.gain.setTargetAtTime(ru * ru * 0.9 * buffet, t, 0.06);
        this.rushBp.frequency.setTargetAtTime(110 + 230 * ru, t, 0.12);
        this.rushTop.frequency.setTargetAtTime(380 + 320 * ru, t, 0.12);
        this.rushLow.gain.setTargetAtTime(ru * 0.6 * (0.85 + 0.15 * buffet), t, 0.08);
        this.rushLp.frequency.setTargetAtTime(70 + 110 * ru, t, 0.12);
    }

    /** Thunder for a strike `dist` blocks away. */
    thunder(dist) {
        if (this.volume <= 0 || !this._init()) return;
        const ctx = this.ctx;
        // A pack's own thunder, if it has any (the game ships none): near ones
        // crack, far ones only roll. Underground it comes through the rock,
        // quieter and with the top off.
        const take = dist < 260 ? 'thunder_close' : dist < 900 ? 'thunder_mid' : 'thunder_far';
        if (sound.has(take)) {
            const ex = Math.max(0, Math.min(1, this.exposure ?? 1));
            sound.play(take, {
                volume: this.volume * Math.min(1, 1.25 / (1 + dist / 420)) * (0.35 + 0.65 * ex),
                delay: dist / SPEED_OF_SOUND, wait: true, vary: 0.04, pitch: ex < 0.3 ? 0.9 : 1, bus: 'weather',
            });
            return;
        }
        const close = dist < 130;
        const dur = 3.5 + Math.min(4, dist / 90);
        const n = Math.floor(ctx.sampleRate * dur);
        const buf = ctx.createBuffer(1, n, ctx.sampleRate);
        const d = buf.getChannelData(0);
        const sr = ctx.sampleRate;
        // A rumble is several overlapping rolls, each a decaying burst of brown noise.
        const rolls = [];
        const count = 3 + Math.floor(Math.random() * 4);
        for (let i = 0; i < count; i++) rolls.push([Math.random() * dur * 0.45, 0.4 + Math.random() * 0.6, 0.6 + Math.random() * 1.4]);
        // The envelope moves slowly, so it is evaluated once per 32-sample block;
        // per sample this would be millions of exp() calls and a frame hitch.
        let last = 0, env = 0;
        for (let i = 0; i < n; i++) {
            const tt = i / sr;
            if ((i & 31) === 0) {
                env = 0;
                for (const [start, amp, decay] of rolls) {
                    if (tt >= start) env += amp * Math.exp(-(tt - start) / decay) * Math.min(1, (tt - start) * 20);
                }
            }
            const w = Math.random() * 2 - 1;
            last = (last + 0.03 * w) / 1.03;
            let v = last * 3.2 * env;
            if (close && tt < 0.25) v += w * Math.exp(-tt * 18) * 0.9;   // the crack
            d[i] = v;
        }
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = close ? 3500 : Math.max(180, 1400 - dist * 2.5);
        const g = ctx.createGain();
        g.gain.value = Math.min(1, 1.1 / (1 + dist / 160));
        src.connect(lp).connect(g).connect(this.master);
        src.start(ctx.currentTime + dist / SPEED_OF_SOUND);
    }

    /** Fade everything out (leaving a world). */
    silence() {
        if (!this.ctx) return;
        const t = this.ctx.currentTime;
        this.air.rush = this.air.aloft = 0;
        for (const g of [this.rainGain, this.roarGain, this.windGain, this.rushGain, this.rushLow]) g.gain.setTargetAtTime(0, t, 0.2);
    }

    dispose() {
        this.master?.disconnect();      // the context is the mixer's, and stays
        this.ctx = null;
    }
}
