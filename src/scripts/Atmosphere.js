/**
 * Atmosphere — the day cycle and the weather, turned into what you see and hear.
 *
 * Each frame it advances the clock (DayCycle) and the weather (WeatherSystem),
 * samples the climate at the player (Climate), and writes the shared atmosphere
 * uniforms (AtmosGLSL) that the terrain, sky, clouds and precipitation all read.
 * It owns the effect modules:
 *
 *   Sky            dome, sun, moon, stars          Graphics → Sky (simple/pretty)
 *   Clouds         the cloud layer                 Graphics → Clouds (fast/fancy)
 *   Precipitation  rain, snow, sleet, hail, dust, ash, splashes  × Graphics → Particles
 *   Lightning      bolts and flashes
 *   Tornado        funnel and debris
 *   WeatherAudio   rain, wind, thunder             Audio → Weather Volume
 *
 * world.js reads back what the rest of the game needs: the light direction and
 * strength for shadows (`state`), `mobLight` for Lambert-lit mobs and debris,
 * `wind` for leaves and particles, `ice` for slippery ground, and `push`, the
 * tornado's pull on the player.
 *
 * The GPU objects live as long as the renderer; startWorld/endWorld bind a world.
 */

import * as THREE from 'three';
import { DayCycle, newSkyState, SUNRISE_HOUR, smoothstep } from './engine/DayCycle.js';
import {
    WeatherSystem, WEATHER, COVER, DARK, RAIN_BASE, FOG, FOG_SCALE, HAZE, GUST,
    TINT_R, TINT_G, TINT_B, TINT, precipShares,
} from './engine/Weather.js';
import { Climate, newClimate } from './engine/Climate.js';
import { biomeTint, TINT_PAINTED } from './workers/Biomes.js';
import { CloudField } from './engine/CloudField.js';
import { CHUNK_SHIFT, CHUNK_MASK, WORLD_MIN_Y } from './engine/ChunkData.js';
import { makeAtmosUniforms, CLOUD_BASE, CLOUD_TOP, CLOUD_TOWER } from './AtmosGLSL.js';
import { Sky } from './Sky.js';
import { Clouds } from './Clouds.js';
import { Precipitation } from './Precipitation.js';
import { Lightning } from './Lightning.js';
import { Tornado } from './Tornado.js';
import { WeatherAudio } from './WeatherAudio.js';

const CLOUD_WIND = 1.8;       // clouds move faster than the wind at the ground
const SKIP_STEP = 5;          // seconds: the steps time passing at once is taken in (skip)
const FOG_BASE   = 62;        // ground fog is densest at about sea level
const TORNADO_REACH = 45;     // blocks within which a tornado pulls the player

const lum = (c) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;

// Seconds the climate at the player takes to come most of the way to what it
// is round them now (Climate.near already spreads it over a hundred blocks).
const CLIMATE_EASE = 4;

/** Bring climate `c` the fraction `k` of the way to `to` (both newClimate()s). */
function easeClimate(c, to, k) {
    c.temp += (to.temp - c.temp) * k;
    c.humidity += (to.humidity - c.humidity) * k;
    c.precipitation += (to.precipitation - c.precipitation) * k;
    for (const n in to.affinity) c.affinity[n] = (c.affinity[n] ?? 0) + (to.affinity[n] - (c.affinity[n] ?? 0)) * k;
    for (const n in c.affinity) if (!(n in to.affinity)) c.affinity[n] *= 1 - k;
    for (const n in to.blend) c.blend[n] = (c.blend[n] ?? 0) + (to.blend[n] - (c.blend[n] ?? 0)) * k;
    for (const n in c.blend) {
        if (n in to.blend) continue;
        c.blend[n] *= 1 - k;
        if (c.blend[n] < 0.002) delete c.blend[n];
    }
    Object.assign(c.families, to.families);
    c.biome = to.biome;
    c.family = to.family;
}

export class Atmosphere {
    constructor(scene) {
        this.scene = scene;
        this.uniforms = makeAtmosUniforms();
        this.field = new CloudField();
        this.sky = new Sky(scene, this.uniforms);
        this.clouds = new Clouds(scene, this.uniforms, this.field);
        this.precip = new Precipitation(scene, this.uniforms);
        this.lightning = new Lightning(scene, this.uniforms);
        this.tornado = new Tornado(scene, this.uniforms);
        this.audio = new WeatherAudio();

        this.day = new DayCycle();
        this.weather = new WeatherSystem(1);
        this.state = newSkyState();
        this.climate = newClimate();         // the climate here, eased toward _climateWant (CLIMATE_EASE)
        this._climateWant = newClimate();    // … as last sampled round the player (Climate.near)
        this._climateNew = true;             // the next sample is taken as it is (a world just begun)
        this.climateModel = null;
        this.world = null;
        this.active = false;

        this.skyMode = 'simple';
        this.particleScale = 0.6;
        this.onStrike = null;            // (x, y, z) => void — world.js: damage near a strike
        this.onBolt = null;              // (x, z, cloud, seed) => void — world.js, the host: tell the other games
        this.guest = false;              // this game follows a host's storm: no lightning or tornado of its own
        this._torNet = null;             // … the host's tornado, as last heard: { x, z, heading }
        this._bolts = [];                // … and its lightning, to show on the next frame

        // Read by world.js
        this.mobLight = 1;
        this.wind = [0, 0];
        this.ice = 0;
        this.push = { x: 0, y: 0, z: 0 };
        this.baseFogNear = 160;
        this.baseFogFar = 280;

        this._skyLit = 1;
        this._climateT = 0;
        this._time = 0;
        this._tor = { on: false, x: 0, z: 0, heading: 0, alpha: 0 };
        this._shares = [1, 0, 0];
        this._light = [1, 1, 1];
        this._fog = [0, 0, 0];
        this._ovc = [0, 0, 0];
        this._amb = [0, 0, 0];
    }

    // ── World binding ────────────────────────────────────────────────────────

    /**
     * @param {object} o { seed, biomes, world (WorldState),
     *                     saved (toJSON() output or null), daylightCycle, weather,
     *                     worldGen (the world's generator version, for its climate) }
     */
    startWorld(o) {
        this.world = o.world;
        this.climateModel = new Climate(o.seed ?? 0, o.biomes ?? [], o.worldGen ?? 1, o.flat ?? null);
        // Each biome's tint of the sky (Biomes.biomeTint), by name: the climate's blend says how much of each.
        // (A biome's sky is the colour of its clear sky at noon, overhead and low down: as multipliers
        // on the day's palette, so dawn, dusk and night are its own too.)
        this._skyTints = new Map((o.biomes ?? []).map(b => {
            const t = biomeTint(b);
            return [b.name, [...t.sky.map((v, c) => v / TINT_PAINTED.sky[c]), ...t.horizon.map((v, c) => v / TINT_PAINTED.horizon[c])]];
        }));
        this.day = new DayCycle();
        this.weather = new WeatherSystem((o.seed ?? 1) | 0);
        if (o.saved) {
            this.day.fromJSON(o.saved.day);
            this.weather.fromJSON(o.saved.weather);
            const c = o.saved.clouds;
            if (c?.a?.length === 2) { this.field.offA[0] = +c.a[0] || 0; this.field.offA[1] = +c.a[1] || 0; }
            if (c?.b?.length === 2) { this.field.offB[0] = +c.b[0] || 0; this.field.offB[1] = +c.b[1] || 0; }
        }
        // World Settings → Weather Cycle. A world from before it that held one
        // weather (`weather`: its id) has the cycle off, with that weather.
        const held = o.weather && o.weather !== 'dynamic' && WEATHER[o.weather] ? o.weather : null;
        const cycle = typeof o.weatherCycle === 'boolean' ? o.weatherCycle : !held;
        this.weather.setCycle(cycle);
        if (held && typeof o.weatherCycle !== 'boolean' && !(this.weather.forced && this.weather.current === held)) this.weather.set(held, true);
        // A change asked for while the world was not open (World Settings in the list of worlds): made now.
        if (o.jump?.weather) this.weather.set(o.jump.weather, true);
        if (Number.isFinite(o.jump?.hours)) this.day.setHours(o.jump.hours);
        this.day.running = o.daylightCycle !== false;
        this.precip.heightmap.reset();
        this.precip.enabled = true;
        this._tor.on = false; this._tor.alpha = 0;
        this._climateT = 0;
        this._climateNew = true;
        this.active = true;
    }

    endWorld() {
        this.active = false;
        this.world = null;
        this.climateModel = null;
        this.precip.enabled = false;
        this.precip.heightmap.reset();
        this.lightning.clear();
        this.guest = false; this._torNet = null; this._bolts.length = 0;
        this._tor.on = false; this._tor.alpha = 0;
        this.tornado.update(0, 0, 0, 0, this._light);
        this.audio.silence();
        this.push.x = this.push.y = this.push.z = 0;
    }

    // ── With other players ───────────────────────────────────────────────────
    // The host's game runs the weather, and the storm with it: where each bolt
    // of lightning comes down and where the tornado is. A guest's game (`guest`)
    // makes neither for itself. It is told of every bolt (`onBolt` on the host
    // → `bolt()` here: the place, and a seed, so the same jagged channel is
    // drawn in every game) and, with the clock and the weather, of the tornado
    // (`tornadoState()` → `sync()`), which it moves the same way between words.
    // (Each game used to make its own: two players watched different lightning
    // strike different places, and stood in different tornadoes.)

    /** The tornado as it is, for the other games: [x, z, heading], or null when there is none. */
    tornadoState() {
        const T = this._tor;
        return T.on && this.weather?.tornadoActive ? [Math.round(T.x * 10) / 10, Math.round(T.z * 10) / 10, Math.round(T.heading * 1000) / 1000] : null;
    }

    /** A guest: the host's game says lightning came down here (or flashed in the cloud). Shown on the next frame. */
    bolt(x, z, cloud, seed) {
        if (!this.active || ![x, z].every(Number.isFinite) || this._bolts.length > 8) return;
        this._bolts.push({ x, z, cloud: !!cloud, seed: seed | 0 });
    }

    /** One bolt: the flash, the channel (the same from the same seed), its thunder as far off as this player is, and what it strikes. */
    _strike(x, z, cloud, seed, f) {
        let a = seed | 0;
        const rand = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
        const dist = Math.hypot(x - f.px, z - f.pz);
        const gy = this.groundAt(x, z);
        if (cloud) this.lightning.cloudFlash(x, z, CLOUD_BASE, dist, rand);
        else {
            this.lightning.strike(x, z, gy, CLOUD_BASE - 2, dist, rand);
            this.onStrike?.(x, gy, z);
        }
        if (dist < 1400) this.audio.thunder(dist + (cloud ? 60 : 0));
    }

    toJSON() {
        return {
            day: this.day.toJSON(),
            weather: this.weather.toJSON(),
            clouds: { a: [...this.field.offA], b: [...this.field.offB] },
        };
    }

    /**
     * A guest in someone else's game: take the host's clock, weather and
     * clouds as they are now (its toJSON(), with `running`). The host sends it
     * every couple of seconds, so this game's own weather never gets far.
     */
    sync(a) {
        if (!this.active || !a) return;
        this.day.fromJSON(a.day);
        if (a.running != null) this.day.running = !!a.running;
        this.weather.fromJSON(a.weather);
        const c = a.clouds;
        if (c?.a?.length === 2) { this.field.offA[0] = +c.a[0] || 0; this.field.offA[1] = +c.a[1] || 0; }
        if (c?.b?.length === 2) { this.field.offB[0] = +c.b[0] || 0; this.field.offB[1] = +c.b[1] || 0; }
        // Where the host's tornado is (it comes with every word of the weather; none: there is none).
        if ('tor' in a) {
            const t = a.tor;
            this._torNet = Array.isArray(t) && t.length >= 3 && t.every(Number.isFinite) ? { x: t[0], z: t[1], heading: t[2] } : null;
        }
    }

    // ── Settings ─────────────────────────────────────────────────────────────

    setSkyMode(mode) { this.skyMode = mode === 'pretty' ? 'pretty' : 'simple'; this.sky.setMode(this.skyMode); }
    setCloudLevel(level) { this.clouds.setLevel(level); }
    setParticleScale(s) { this.particleScale = s; this.precip.setScale(s); }
    setVolume(v) { this.audio.setVolume(v); }
    setReduceMotion(on) { this.lightning.reduce = !!on; }
    setDaylightCycle(on) { this.day.running = !!on; }
    /**
     * The weather, now, as chosen ('dynamic': as the land has it); the cycle
     * carries on from it. `immediate` skips the roll-in (tests); from the
     * settings screen or a command it rolls in.
     */
    setWeather(id, immediate = false) { this.weather.set(id, immediate); }
    /** World Settings → Weather Cycle. */
    setWeatherCycle(on) { this.weather.setCycle(on); }
    setHours(h) { this.day.setHours(h); }
    /** Move the clock by `h` hours (/time add): the days played go with it. */
    addHours(h) { this.day.addHours(h); }
    /** Days played: midnights passed since the world began (negative if the clock was put back past its first). */
    get daysPlayed() { return this.day.day; }

    /**
     * `seconds` pass at once (players asleep: world.js _cut): the clock, the
     * weather's chain and the clouds on the wind go on as they would have,
     * in steps of a few seconds — with no lightning made meanwhile, and the
     * weather's own colours and particles caught up on the next frame.
     */
    skip(seconds) {
        const W = this.weather, field = this.field;
        for (let t = 0; t < seconds; t += SKIP_STEP) {
            const dt = Math.min(SKIP_STEP, seconds - t);
            this.day.advance(dt);
            const st = this.day.sample(this.state);
            W.update(dt, { hours: st.hours, climate: this.climateModel ? this.climate : null, field, lightning: false });
            field.setCoverage(W.P[COVER]);
            field.drift(W.wind[0] * CLOUD_WIND * dt, W.wind[1] * CLOUD_WIND * dt, dt);
        }
        W.events.length = 0;
    }

    /** Offscreen work for this frame (fancy clouds), after update() and before the scene renders. */
    prerender(renderer, camera) { this.clouds.prerender(renderer, camera); }
    /** Compile shaders that are drawn off screen, ahead of first use. */
    warm(renderer, camera) { this.clouds.warm(renderer, camera); }
    compileAsync(renderer, camera) { return this.clouds.compileAsync(renderer, camera); }

    /** A chunk was (re-)meshed: `heights` is where rain stops in it (geo.rain from the worker). */
    setColumnHeights(cx, cz, heights) { this.precip.heightmap.setChunk(cx, cz, heights); }
    /** Chunk `key` unloaded. */
    dropColumns(key) { this.precip.heightmap.drop(key); }

    /** Ground height at a column: the rain heightmap, else a column scan, else sea level. */
    groundAt(x, z) {
        const h = this.precip.heightmap.heightAt(x, z);
        if (h !== null) return h;
        const bx = Math.floor(x), bz = Math.floor(z);
        const chunk = this.world?.getChunk(bx >> CHUNK_SHIFT, bz >> CHUNK_SHIFT);
        if (!chunk?.generated) return 64;
        const ly = chunk.columnTop(bx & CHUNK_MASK, bz & CHUNK_MASK);
        return ly < 0 ? 64 : WORLD_MIN_Y + ly + 1;
    }

    // ── Frame ────────────────────────────────────────────────────────────────

    /**
     * @param {number} dt
     * @param {object} f { camera, paused, px, py, pz, skyLight (0..1 sky light at the
     *                     camera), fade (cloud fade distance), fog (THREE.Fog|null),
     *                     background (THREE.Color|null) }
     */
    update(dt, f) {
        const cam = f.camera.position;
        const paused = !!f.paused || !this.active;
        this._time = (this._time + dt) % 3600;
        this.uniforms.uTime.value = this._time;

        if (!paused) this.day.advance(dt);
        const st = this.day.sample(this.state);
        this._tintSky(st);

        // Climate round the player, twice a second (Climate.near: the country
        // about them, blended), eased toward in between, so the weather and
        // the sounds of the country change gradually from one biome into the
        // next.
        this._climateT -= dt;
        if (this.climateModel && this._climateT <= 0) {
            this._climateT = 0.5;
            this.climateModel.near(f.px, f.py, f.pz, this._climateWant);
            if (this._climateNew) { easeClimate(this.climate, this._climateWant, 1); this._climateNew = false; }
        }
        if (this.climateModel && !paused) easeClimate(this.climate, this._climateWant, 1 - Math.exp(-dt / CLIMATE_EASE));

        const W = this.weather;
        W.update(dt, { hours: st.hours, climate: this.climateModel ? this.climate : null,
            field: this.field, px: f.px, pz: f.pz, paused,
            lightning: !this.guest, sx: f.strikeX, sz: f.strikeZ });
        const P = W.P;
        this.wind[0] = W.wind[0]; this.wind[1] = W.wind[1];
        this.ice = W.ice;

        // Cloud field follows the weather and drifts on the wind.
        const field = this.field;
        field.setCoverage(P[COVER]);
        field.rainBase = P[RAIN_BASE];
        if (!paused) field.drift(W.wind[0] * CLOUD_WIND * dt, W.wind[1] * CLOUD_WIND * dt, dt);
        // The GPU reads the same field: clouds, their shadows and rain placement.
        const u = this.uniforms;
        u.uCloudThresh.value = field.threshold;
        u.uRainBase.value = field.rainBase;
        u.uCloudOffA.value.set(field.offA[0], field.offA[1]);
        u.uCloudOffB.value.set(field.offB[0], field.offB[1]);
        // A storm's heaps tower far higher than fair weather's (the world got taller on 2026-12-05,
        // and the user asked for "more advanced clouds"): the layer's top rises as the weather darkens.
        u.uCloudTop.value = CLOUD_TOP + CLOUD_TOWER * smoothstep(0.3, 0.95, P[DARK]);

        this._skyLit += ((f.skyLight ?? 1) - this._skyLit) * (1 - Math.exp(-dt * 4));
        const lit = this._skyLit;

        // Lightning first: its flash feeds every colour below.
        for (const ev of W.events) {
            const seed = (W.rand() * 0x7fffffff) | 0;
            this.onBolt?.(ev.x, ev.z, ev.cloud, seed);
            this._strike(ev.x, ev.z, ev.cloud, seed, f);
        }
        // … and, a guest, the host's.
        for (const b of this._bolts) this._strike(b.x, b.z, b.cloud, b.seed, f);
        this._bolts.length = 0;
        this.lightning.update(dt);
        const flash = this.lightning.flash;

        this._colours(st, P, lit, flash, f);
        this._tornado(dt, paused, f);

        // Effects
        this.sky.update(cam, (st.hours - SUNRISE_HOUR) / 12 * Math.PI);
        this.clouds.update(cam, f.fade);
        this.precip.update(dt, P, W.wind, this._light, f.px, f.pz);

        // Sound, from what is actually falling on the player.
        const shares = precipShares(P, this._shares);
        const here = this.active ? W.precipAt(field, f.px, f.pz) : 0;
        const roof = this.precip.heightmap.heightAt(f.px, f.pz);
        const tor = this._tor.alpha * Math.max(0, 1 - Math.hypot(this._tor.x - f.px, this._tor.z - f.pz) / 300);
        this.rainHere = here * (shares[0] + shares[2]);      // for the other sounds (no birds in the rain)
        this.audio.update(dt, {
            rain: here * (shares[0] + shares[2]),
            pellet: shares[2],
            wind: this.active ? Math.max(W.windSpeed, tor * 30) : 0,
            exposure: (f.skyLight ?? 1),
            covered: roof !== null && roof > f.py + 2.2,
        });
    }

    /**
     * The sky's colours as the country round the camera has them (the user,
     * 2026-12-08: the "sky gradient should fade based on the camera's distance
     * between the two biomes"): the day's palette times the blend of the
     * biomes' sky tints — the climate round the player (Climate.near: a bell 48
     * blocks wide), eased (CLIMATE_EASE), so crossing from one country into
     * another the sky changes with it, gradually. In place: sample() fills the
     * palette afresh each frame.
     */
    _tintSky(st) {
        const blend = this.climateModel && this.climate?.blend;
        if (!blend || !this._skyTints) return;
        const m = this._skyMul ??= new Float64Array(6);
        m.fill(0);
        let w = 0;
        for (const name in blend) {
            const t = this._skyTints.get(name), k = blend[name];
            if (!t || !(k > 0)) continue;
            for (let i = 0; i < 6; i++) m[i] += t[i] * k;
            w += k;
        }
        if (!(w > 0)) return;
        for (let c = 0; c < 3; c++) {
            const z = m[c] / w, h = m[3 + c] / w;
            st.zenith[c] *= z; st.horizon[c] *= h; st.flat[c] *= (z + h) / 2;
        }
    }

    /** Sky, fog, light and cloud colours for this frame. All raw display values. */
    _colours(st, P, lit, flash, f) {
        const u = this.uniforms;
        const pretty = this.skyMode === 'pretty';
        const cover = Math.min(1.15, Math.max(0, P[COVER]));
        const dark = P[DARK];
        const overcast = smoothstep(0.35, 1.05, cover);
        const tint = P[TINT];
        const tR = P[TINT_R], tG = P[TINT_G], tB = P[TINT_B];
        const dayLum = lum(st.ambient);

        // Overcast sky: grey, darker for storms, scaled with daylight.
        const ovc = this._ovc;
        const g = (1 - 0.45 * dark) * dayLum;
        ovc[0] = 0.60 * g; ovc[1] = 0.63 * g; ovc[2] = 0.68 * g;

        // Fog / horizon colour.
        const base = pretty ? st.horizon : st.flat;
        const fog = this._fog;
        for (let i = 0; i < 3; i++) {
            let c = base[i] + (ovc[i] - base[i]) * overcast;
            c += ((i === 0 ? tR : i === 1 ? tG : tB) * dayLum - c) * tint;
            fog[i] = c * lit;
        }
        u.uFogColor.value.set(fog[0], fog[1], fog[2]);
        const glow = pretty ? 0.6 * (1 - overcast) * (1 - tint * 0.5) * lit : 0;
        u.uFogSun.value.set(st.glow[0] * glow, st.glow[1] * glow, st.glow[2] * glow);
        f.background?.setRGB(fog[0], fog[1], fog[2], THREE.SRGBColorSpace);
        if (f.fog) f.fog.color.setRGB(fog[0], fog[1], fog[2], THREE.SRGBColorSpace);

        // Fog density. (Being inside a cloud needs nothing here: the cloud
        // itself is drawn over everything seen through it — Clouds.js.)
        u.uFogDensity.value = P[FOG];
        u.uFogScale.value = Math.max(8, P[FOG_SCALE]);
        u.uFogBase.value = FOG_BASE;
        const haze = P[HAZE];
        u.uHaze.value = haze;
        if (f.fog) {
            const dens = haze + P[FOG] * Math.exp(-Math.max(-40, f.py - FOG_BASE) / Math.max(8, P[FOG_SCALE]));
            const vis = dens > 1e-4 ? 3 / dens : Infinity;
            f.fog.far = Math.min(this.baseFogFar, vis);
            f.fog.near = Math.min(this.baseFogNear, f.fog.far * 0.25);
        }

        // Directions
        u.uSkySunDir.value.fromArray(st.sunDir);
        u.uMoonDir.value.fromArray(st.moonDir);

        // Light on terrain: storms dim the sky light; dust and ash tint it.
        const stormDim = 1 - 0.4 * overcast * dark;
        const amb = this._amb;
        for (let i = 0; i < 3; i++) {
            const t = i === 0 ? tR : i === 1 ? tG : tB;
            amb[i] = st.ambient[i] * stormDim * (1 + (t - 1) * tint * 0.6);
        }
        u.uAmbient.value.set(amb[0], amb[1], amb[2]);
        const dimDirect = 1 - tint * 0.5;
        u.uDirect.value.set(st.direct[0] * dimDirect, st.direct[1] * dimDirect, st.direct[2] * dimDirect);
        u.uFlash.value = flash * 0.8;
        u.uWet.value = this.weather.wet;
        u.uIce.value = this.weather.ice;
        u.uWind.value.set(this.weather.wind[0], this.weather.wind[1], P[GUST], 0);

        this.mobLight = Math.min(1.2, lum(amb) * 0.75 + lum(st.direct) * 0.25 + flash * 0.4);
        const pl = this._light;
        // Falling water and ice catch the light: particles read a little brighter than the air.
        for (let i = 0; i < 3; i++) pl[i] = ((amb[i] * 0.85 + st.direct[i] * 0.15) * lit) * 1.25 + 0.04 + flash * 0.6;

        // Sky dome
        const s = this.sky.uniforms;
        s.uZenith.value.set(
            (st.zenith[0] + (tR * dayLum - st.zenith[0]) * tint),
            (st.zenith[1] + (tG * dayLum - st.zenith[1]) * tint),
            (st.zenith[2] + (tB * dayLum - st.zenith[2]) * tint));
        s.uOvercast.value.set(ovc[0], ovc[1], ovc[2]);
        s.uOvercastAmt.value = overcast;
        s.uSkyLit.value = lit;
        // The same sky overhead, for what reflects it (water: CHUNK_TRANSP_FRAG).
        const zen = s.uZenith.value, clear = 1 - overcast;
        u.uSkyZenith.value.set((zen.x * clear + ovc[0] * overcast) * lit, (zen.y * clear + ovc[1] * overcast) * lit, (zen.z * clear + ovc[2] * overcast) * lit);
        const red = tint > 0 ? 1 - tint * 0.4 : 1;    // dust and ash redden the sun
        s.uSunColor.value.set(st.sunColor[0], st.sunColor[1] * red, st.sunColor[2] * red * red);
        const vis = (1 - smoothstep(0.7, 1.08, cover)) * (1 - tint * 0.6) * lit;
        s.uSunVis.value = vis;
        s.uMoonVis.value = vis;
        s.uMoonPhase.value = st.moonPhase;
        s.uStars.value = st.stars * (1 - smoothstep(0.3, 0.9, cover)) * (1 - tint);
        // High cloud: a little in clear weather, more as cloud gathers, hidden once the sky is overcast.
        s.uCirrus.value = (0.3 + 0.7 * smoothstep(0.08, 0.55, cover)) * (1 - smoothstep(0.8, 1.05, cover)) * (1 - tint);
        s.uSkyFlash.value.set(0.5, 0.55, 0.7).multiplyScalar(flash * 0.45 * lit);

        // Clouds: sunlit tops take the sun's colour, undersides the sky's.
        const c = this.clouds.uniforms;
        const sunUp = smoothstep(-0.05, 0.2, st.sunHeight);
        const litMul = 1 - 0.45 * dark;
        c.uCloudLit.value.set(
            (amb[0] * 0.5 + st.sunColor[0] * sunUp * 0.55) * litMul * lit,
            (amb[1] * 0.5 + st.sunColor[1] * sunUp * 0.55) * litMul * lit,
            (amb[2] * 0.5 + st.sunColor[2] * sunUp * 0.55) * litMul * lit);
        const sh = (0.78 - 0.5 * dark) * lit;
        c.uCloudShade.value.set(amb[0] * sh, amb[1] * sh, amb[2] * sh);
        c.uCloudDark.value = dark;
        const sil = sunUp * 0.5 * (1 - dark) * lit;
        c.uSilver.value.set(st.sunColor[0] * sil, st.sunColor[1] * sil, st.sunColor[2] * sil);
        c.uFlashPos.value.copy(this.lightning.flashPos);
        c.uFlashAmt.value = this.lightning.flashAmt;
    }

    /** Move the tornado (if any), draw it, and work out its pull on the player. */
    _tornado(dt, paused, f) {
        const T = this._tor, W = this.weather;
        const net = this.guest ? this._torNet : null;
        const want = this.active && (this.guest ? !!net : W.tornadoActive);
        const pu = this.push;
        pu.x = pu.y = pu.z = 0;

        if (this.guest) {
            // The host's tornado: where it said, carried on the way it was going between words, and eased onto each new one.
            if (net) {
                if (!T.on) { T.x = net.x; T.z = net.z; T.on = true; }
                if (!paused) { net.x += Math.cos(net.heading) * 7 * dt; net.z += Math.sin(net.heading) * 7 * dt; }
                const k = 1 - Math.exp(-dt * 3);
                T.x += (net.x - T.x) * k; T.z += (net.z - T.z) * k; T.heading = net.heading;
            }
        } else if (want && !T.on) {
            // Spawn upwind, heading roughly toward the player.
            const a = W.windAngle, side = (W.rand() - 0.5) * 140;
            T.x = f.px - Math.cos(a) * 170 - Math.sin(a) * side;
            T.z = f.pz - Math.sin(a) * 170 + Math.cos(a) * side;
            T.heading = Math.atan2(f.pz - T.z, f.px - T.x) + (W.rand() - 0.5) * 0.7;
            T.on = true;
        }
        if (!T.on) { this.tornado.update(0, 0, 0, 0, this._light); return; }

        if (!paused && !this.guest) {
            T.heading += (W.rand() - 0.5) * 0.5 * dt;
            T.x += Math.cos(T.heading) * 7 * dt;
            T.z += Math.sin(T.heading) * 7 * dt;
        }
        const dx = T.x - f.px, dz = T.z - f.pz, d = Math.hypot(dx, dz);
        if (d > 520 && !this.guest) {
            if (want) { T.on = false; return; }     // passed by: a new one forms upwind
            T.alpha = 0;
        }
        T.alpha += ((want ? 1 : 0) - T.alpha) * (1 - Math.exp(-dt / 4));
        if (!want && T.alpha < 0.01) { T.on = false; T.alpha = 0; }

        const gy = this.groundAt(T.x, T.z);
        this.tornado.update(T.x, gy, T.z, T.alpha, this._light, this.particleScale);

        if (!paused && d < TORNADO_REACH && T.alpha > 0.5 && d > 0.01) {
            const k = (1 - d / TORNADO_REACH) ** 2;
            const nx = dx / d, nz = dz / d;
            pu.x = nx * 14 * k - nz * 12 * k;         // inward, and around
            pu.z = nz * 14 * k + nx * 12 * k;
            if (d < 10 && f.py < gy + 40) pu.y = 60 * k;     // beats gravity (34) near the core
        }
    }

    /** Snapshot for the debug overlay and the smoke test. */
    info() {
        const h = this.day.hours;
        const W = this.weather;
        return {
            time: `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`,
            day: this.day.day,
            cycle: this.day.running,
            weather: W.local,
            weatherLabel: W.label,
            weatherMode: W.mode,
            weatherCycle: W.cycle,
            weatherChosen: W.forced,
            cover: +W.P[COVER].toFixed(2),
            wind: +W.windSpeed.toFixed(1),
            sky: this.skyMode,
            clouds: this.clouds.level,
            tornado: this._tor.on,
            // Whether the GPU side sees any cloud (the uniform, not the CPU field).
            gpuClouds: this.uniforms.uCloudThresh.value < 1.5,
            // Weather particles being drawn, per kind (instances).
            particles: Object.fromEntries(Object.entries(this.precip.layers)
                .filter(([, l]) => l.mesh.visible)
                .map(([k, l]) => [k, l.geometry.instanceCount])),
        };
    }

    dispose() {
        this.endWorld();
        this.sky.dispose();
        this.clouds.dispose();
        this.precip.dispose();
        this.lightning.dispose();
        this.tornado.dispose();
        this.audio.dispose();
    }
}
