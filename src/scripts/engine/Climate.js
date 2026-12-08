/**
 * Climate — the local climate at a world position, for the weather system.
 *
 * The weather is one world-wide state (Weather.js), but what falls out of it
 * depends on where the player is: the same storm is rain in the plains, snow on
 * a snowy peak and nothing but dry clouds over the desert. This works that out
 * from the same fields the terrain generator uses, so the climate always
 * matches the ground underneath.
 *
 * Current worlds (worldGen ≥ 2) ask Geography for the column the player is
 * over: its temperature and humidity, and its biome's weather settings.
 * Temperature falls with height above LAPSE_START at LAPSE_RATE (Geography.js)
 * — the same cooling that puts snow on the peaks — taken at the player's own
 * height, so it snows on a mountain top while it rains in the valley below.
 *
 * Worlds made with the old generator (worldGen 1) blend the old biomes'
 * configured climates by the old noise, as that generator did, with the old
 * biome list (legacy/legacyBiomes.js) — data/biomes/ no longer matches them.
 *
 * Biomes may carry an optional `weather` object:
 *   "weather": { "precipitation": 0.15, "dusty": 2 }
 *   precipitation — multiplier on how much rain/snow actually reaches the ground
 *                   (default 1). Low values give dry clouds (virga) instead.
 *   <type>        — an extra weight for a weather type that only happens where a
 *                   biome allows it: "dusty", "ashy" (VOLCANIC_FIELDS) — or
 *                   "misty", mist and fog more often (CLOUD_FOREST, HEATHLAND).
 *
 * Uses worker modules on the main thread. They are pure (no DOM, no workers);
 * the old path's noise seed is module state, which on this thread only it sets.
 */

import { setSeed, noise2D, fbm2D } from '../workers/noise.js';
import { TEMP_FREQ, HUMI_FREQ, CONTINENT_FREQ, CONTINENT_OCTAVE } from '../workers/legacy/LegacyTerrainGenerator.js';
import { LEGACY_BIOMES } from '../workers/legacy/legacyBiomes.js';
import { Geography, LAPSE_START, LAPSE_RATE } from '../workers/Geography.js';
import { BiomeSet, biomesOf } from '../workers/Biomes.js';
import { Geography as GeographyV2 } from '../workers/legacy/v2/Geography.js';
import { BiomeSet as BiomeSetV2 } from '../workers/legacy/v2/Biomes.js';
import { normaliseFlat } from './FlatWorld.js';

// The old generator's altitude cooling.
const LEGACY_LAPSE_START = 90;
const LEGACY_LAPSE_RATE  = 0.0022;

export function newClimate() {
    return {
        temp: 0.6,            // 0 frozen … 1 scorching, after altitude
        humidity: 0.5,
        precipitation: 1,     // biome multiplier on precipitation reaching the ground
        biome: null,          // the name of the biome there (the strongest of the blend, in the old worlds)
        family: null,         // … and of the biome it is a variant of (itself, when it is none)
        affinity: {},         // extra weather weights from the biomes here
        blend: {},            // near(): each biome round about → its share (they sum to 1)
        families: {},         // near(): each of those biomes → the biome it is a variant of (itself, when none)
    };
}

// The climate round a place (near): the column there and two rings of them
// round it, each weighted by a bell of NEAR_SIGMA blocks. The user,
// 2026-12-07: "The game's atmosphere and affects on weather needs to smoothly
// transition according to the biome as you travel." Read from the one column
// under the player, the climate — the biome's precipitation, its mist and
// dust, the country's sounds — changed all at once at a biome's edge, and
// back again stepping over it; now it changes over a hundred blocks or so.
// The ring samples are taken on a lattice NEAR_SNAP apart and kept, so a
// player walking about asks for few new columns.
const NEAR_RINGS = [[32, 8], [72, 12]];      // [radius, samples]
const NEAR_SIGMA = 48;
const NEAR_SNAP = 8;
const NEAR_KEEP = 768;                       // columns kept
const NEAR_PTS = (() => {
    const pts = [[0, 0, 1]];
    for (const [r, n] of NEAR_RINGS) {
        const w = Math.exp(-(r * r) / (2 * NEAR_SIGMA * NEAR_SIGMA));
        for (let k = 0; k < n; k++) {
            const a = (k + (r > 40 ? 0.5 : 0)) / n * Math.PI * 2;
            pts.push([Math.cos(a) * r, Math.sin(a) * r, w * 8 / n]);
        }
    }
    return pts;
})();

export class Climate {
    /**
     * @param {number}   seed      world seed (the one the terrain was generated with)
     * @param {object[]} biomes    biome definitions from the GamePack
     * @param {number}   worldGen  the world's generator version
     * @param {object}   [flat]    a Flat world's settings (FlatWorld.js), or null
     */
    constructor(seed, biomes, worldGen = 1, flat = null) {
        if (worldGen >= 2) {
            // worldGen 2's geography is frozen (legacy/v2/); its climate is the same, its rivers are not.
            // The biomes the world's version has, each at its place (biomesOf).
            const G = worldGen === 2 ? GeographyV2 : Geography;
            const set = worldGen === 2 ? new BiomeSetV2(biomesOf(biomes, 2)) : new BiomeSet(biomes, worldGen);
            this.geo = new G(seed, set, normaliseFlat(flat));
            return;
        }
        setSeed(seed);
        this.biomes = LEGACY_BIOMES.map(b => ({
            name: b.name,
            temperature: b.temperature ?? 0.5,
            humidity: b.humidity ?? 0.5,
            weather: b.weather ?? {},
        }));
        this._w = new Float64Array(this.biomes.length);
    }

    /** Climate at world (x, y, z), written into `out` (see newClimate). */
    at(x, y, z, out = newClimate()) {
        return this.geo ? this._current(x, y, z, out) : this._legacy(x, y, z, out);
    }

    /**
     * The climate round (x, y, z): as `at`, blended over the country about it
     * (NEAR_RINGS), so it changes gradually from one biome into the next.
     * `biome` and `family` are still those of the column there; `blend` says
     * how much of each biome is round about. The old generator's worlds blend
     * already (`_legacy`).
     */
    near(x, y, z, out = newClimate()) {
        if (!this.geo) {
            this._legacy(x, y, z, out);
            for (const k in out.blend) delete out.blend[k];
            if (out.biome) { out.blend[out.biome] = 1; out.families[out.biome] = out.biome; }
            return out;
        }
        const above = (h) => (h > LAPSE_START ? h - LAPSE_START : 0);
        const aff = out.affinity, blend = out.blend;
        for (const k in aff) aff[k] = 0;
        for (const k in blend) delete blend[k];
        let t = 0, hu = 0, p = 0, total = 0;
        for (let i = 0; i < NEAR_PTS.length; i++) {
            const [dx, dz, w] = NEAR_PTS[i];
            const c = i === 0 ? this._columnOf(Math.floor(x), Math.floor(z), false)
                              : this._columnOf(Math.round((x + dx) / NEAR_SNAP) * NEAR_SNAP, Math.round((z + dz) / NEAR_SNAP) * NEAR_SNAP, true);
            const b = c.b;
            t += (c.temp + (above(c.top) - above(y)) * LAPSE_RATE) * w;
            hu += c.humid * w;
            p += (b.weather.precipitation ?? 1) * w;
            for (const k in b.weather) if (k !== 'precipitation') aff[k] = (aff[k] ?? 0) + (b.weather[k] ?? 0) * w;
            blend[b.name] = (blend[b.name] ?? 0) + w;
            out.families[b.name] = b.variantOf ?? b.name;
            if (i === 0) { out.biome = b.name; out.family = b.variantOf ?? b.name; }
            total += w;
        }
        out.temp = t / total;
        out.humidity = hu / total;
        out.precipitation = p / total;
        for (const k in aff) aff[k] /= total;
        for (const k in blend) blend[k] /= total;
        return out;
    }

    /** One column's climate, { temp (at its top), top, humid, b (its biome) } — kept, if `keep`, by place. */
    _columnOf(x, z, keep) {
        const key = keep ? (x / NEAR_SNAP) * 1048576 + z / NEAR_SNAP : null;    // (|z| / 8 is under 2¹⁹ in a world ±2,000,000 across)
        const cache = this._near ??= new Map();
        if (keep) {
            const had = cache.get(key);
            if (had) { cache.delete(key); cache.set(key, had); return had; }
        }
        const c = this.geo.column(x, z);
        const r = { temp: c.temp, top: c.top, humid: c.humid, b: this.geo.biomes.list[c.biome] };
        if (keep) {
            cache.set(key, r);
            if (cache.size > NEAR_KEEP) cache.delete(cache.keys().next().value);
        }
        return r;
    }

    _current(x, y, z, out) {
        const c = this.geo.column(Math.floor(x), Math.floor(z));
        const b = this.geo.biomes.list[c.biome];
        // The column's temperature is taken at its surface; move it to y.
        const above = (h) => (h > LAPSE_START ? h - LAPSE_START : 0);
        out.temp = c.temp + (above(c.top) - above(y)) * LAPSE_RATE;
        out.humidity = c.humid;
        out.precipitation = b.weather.precipitation ?? 1;
        for (const k in out.affinity) out.affinity[k] = 0;
        for (const k in b.weather) if (k !== 'precipitation') out.affinity[k] = b.weather[k] ?? 0;
        out.biome = b.name;
        out.family = b.variantOf ?? b.name;
        return out;
    }

    _legacy(x, y, z, out) {
        const continent = fbm2D(x + 8000, z + 8000, CONTINENT_OCTAVE, CONTINENT_FREQ, 0.5, 2.0);
        const temp = (noise2D(x * TEMP_FREQ + 1000, z * TEMP_FREQ + 1000) + 1) * 0.5;
        const humi = (noise2D(x * HUMI_FREQ + 5000, z * HUMI_FREQ + 5000) + 1) * 0.5;

        // Same weighting as LegacyTerrainGenerator._biomeBlend.
        const cf = Math.max(0, Math.min(1, (continent + 0.15) / 0.30));
        const w = this._w;
        let total = 0;
        for (let i = 0; i < this.biomes.length; i++) {
            const b = this.biomes[i];
            const dt = temp - b.temperature, dh = humi - b.humidity;
            const dist = Math.sqrt(dt * dt + dh * dh) + 0.0001;
            let wi = 1 / (dist * dist);
            if (b.name === 'OCEAN') wi *= (1 - cf) * 4 + 0.1;
            else                    wi *= cf;
            w[i] = wi;
            total += wi;
        }

        let t = 0, h = 0, p = 0, most = -1;
        for (const k in out.affinity) out.affinity[k] = 0;
        for (let i = 0; i < this.biomes.length; i++) {
            const wi = total > 0 ? w[i] / total : 1 / this.biomes.length;
            const b = this.biomes[i];
            if (wi > most) { most = wi; out.biome = b.name; }
            t += b.temperature * wi;
            h += b.humidity * wi;
            p += (b.weather.precipitation ?? 1) * wi;
            for (const k in b.weather) {
                if (k === 'precipitation') continue;
                out.affinity[k] = (out.affinity[k] ?? 0) + (b.weather[k] ?? 0) * wi;
            }
        }
        out.temp = t - Math.max(0, y - LEGACY_LAPSE_START) * LEGACY_LAPSE_RATE;
        out.humidity = h;
        out.precipitation = p;
        return out;
    }
}
