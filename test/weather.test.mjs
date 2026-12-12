// Day cycle and weather (engine/DayCycle.js, CloudField.js, Weather.js,
// Climate.js): the clock and the sun's path, the cloud field's coverage and
// where it rains, the weather chain and its climate localisation, lightning
// placement, and save round-trips. Pure modules — no browser.
import {
    DayCycle, newSkyState, sunDirection, moonIllumination, moonPhaseAngle, DAY_LENGTH,
} from '../src/scripts/engine/DayCycle.js';
import { CloudField, CLOUD_PERIOD_A, CLOUD_MIX_A, THICK_GAIN, COVER_SOFT } from '../src/scripts/engine/CloudField.js';
import {
    WeatherSystem, WEATHER, WEATHER_IDS, COVER, PRECIP, SNOW, FREEZING, LIGHTNING, FOG,
    HAZE, DUST, ASH, WIND, TINT,
} from '../src/scripts/engine/Weather.js';
import { Climate, newClimate } from '../src/scripts/engine/Climate.js';
import { SUN_DIR } from '../src/scripts/engine/Sun.js';
import { ATMOS_GLSL } from '../src/scripts/AtmosGLSL.js';

let failures = 0;
function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
    if (!ok) failures++;
}
const lum = (c) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
const deg = (a, b) => Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * 180 / Math.PI;

// ── Day cycle ────────────────────────────────────────────────────────────────
{
    const rise = sunDirection(6 / 24), noon = sunDirection(0.5), set = sunDirection(18 / 24);
    check('sun rises in the east at 6:00', Math.abs(rise[1]) < 1e-9 && rise[0] > 0.99);
    check('sun sets in the west at 18:00', Math.abs(set[1]) < 1e-9 && set[0] < -0.99);
    check('sun at noon is close to the baked SUN_DIR', deg(noon, SUN_DIR) < 20, `${deg(noon, SUN_DIR).toFixed(1)}°`);
    check('sun is below the horizon at midnight', sunDirection(0)[1] < -0.8);

    const d = new DayCycle();
    d.setHours(23);
    d.advance(DAY_LENGTH / 24 * 2);          // two game hours
    check('the clock wraps past midnight into the next day', d.day === 1 && Math.abs(d.hours - 1) < 1e-6, `day ${d.day} ${d.hours.toFixed(3)}h`);
    d.running = false;
    const before = d.time;
    d.advance(100);
    check('a stopped daylight cycle does not advance', d.time === before);

    // The moon's phase goes by the night, the same in every world: a half moon
    // waxing the first night, then gibbous, then full, … new on the seventh.
    const phaseAt = (day, hours) => { const c = new DayCycle(); c.fromJSON({ time: hours / 24, day }); return c.sample(newSkyState()).moonPhase; };
    check('the first night has a half moon, waxing', Math.abs(moonIllumination(0) - 0.5) < 1e-9 && Math.abs(phaseAt(0, 21) - Math.PI / 2) < 1e-9);
    check('the second night a gibbous moon, the third a full one', moonIllumination(1) > 0.8 && moonIllumination(1) < 0.9 && Math.abs(moonIllumination(2) - 1) < 1e-9);
    check('the fifth a half moon waning, the seventh a new moon, the ninth a half moon again',
          Math.abs(moonIllumination(4) - 0.5) < 1e-9 && Math.sin(moonPhaseAngle(4)) < 0 && moonIllumination(6) < 1e-9 && Math.abs(moonPhaseAngle(8) - moonPhaseAngle(0)) < 1e-9);
    check('the phase holds all night, from sunset to sunrise', phaseAt(3, 17) === phaseAt(3, 23.9) && phaseAt(3, 23.9) === phaseAt(4, 0.1) && phaseAt(4, 0.1) === phaseAt(4, 7),
          `${phaseAt(3, 17)} ${phaseAt(3, 23.9)} ${phaseAt(4, 0.1)} ${phaseAt(4, 7)}`);
    check('… and changes at noon, with the moon below the horizon', phaseAt(4, 11.9) !== phaseAt(4, 12.1));

    // Every colour finite; night still playable; direct light fades out at the horizon.
    // Sampled every ~4 game seconds: a smooth change moves lum(direct) by well
    // under 0.005 per step, so anything bigger is a discontinuity.
    const s = newSkyState();
    let finite = true, nightMin = Infinity, dayMax = 0, jump = 0, prev = null;
    for (let i = 0; i <= 24000; i++) {
        d.time = i / 24000;
        d.sample(s);
        for (const k of ['zenith', 'horizon', 'flat', 'ambient', 'direct', 'glow']) {
            if (!s[k].every(Number.isFinite) || s[k].some(v => v < 0)) finite = false;
        }
        const l = lum(s.ambient);
        if (s.sunHeight < -0.3) nightMin = Math.min(nightMin, l);
        dayMax = Math.max(dayMax, l);
        const dl = lum(s.direct);
        if (prev !== null) jump = Math.max(jump, Math.abs(dl - prev));
        prev = dl;
    }
    check('sky colours are finite and non-negative all day', finite);
    check('noon is full brightness', Math.abs(dayMax - 1) < 0.02, dayMax.toFixed(3));
    check('night is dark but not black', nightMin > 0.03 && nightMin < 0.4, nightMin.toFixed(3));
    check('direct light never jumps (sun/moon handover is invisible)', jump < 0.005, jump.toFixed(4));

    // The moon's phase lights the night: a full moon bright (for a night), a
    // new moon really dark, with no moonlight at all.
    const night = (n) => { const c = new DayCycle(); c.fromJSON({ time: 0, day: n + 1 }); return c.sample(newSkyState()); };   // midnight of night n
    const full = night(2), half = night(0), none = night(6);
    const lit = (q) => 0.5 * lum(q.ambient) + 0.5 * lum(q.direct);   // a flat top under the moon, roughly
    check('a full moon\'s night is bright for a night', lum(full.ambient) > 0.25 && lum(full.direct) > 0.25, `sky light ${lum(full.ambient).toFixed(3)}, moonlight ${lum(full.direct).toFixed(3)}`);
    check('a new moon\'s night is really dark, with no moonlight', lum(none.ambient) < 0.07 && lum(none.direct) === 0 && none.directStrength === 0,
          `sky light ${lum(none.ambient).toFixed(3)}, moonlight ${lum(none.direct)}`);
    check('a full moon lights the night many times what a new moon does, a half moon between', lit(full) / lit(none) > 6 && lit(half) > lit(none) && lit(half) < lit(full),
          `${(lit(full) / lit(none)).toFixed(1)}×; half moon ${lit(half).toFixed(3)}`);
    check('the sky is lighter under a full moon, and the stars fewer', lum(full.zenith) > 4 * lum(none.zenith) && full.stars < none.stars,
          `zenith ${lum(full.zenith).toFixed(4)} / ${lum(none.zenith).toFixed(4)}, stars ${full.stars.toFixed(2)} / ${none.stars.toFixed(2)}`);
    // By day the moon changes nothing.
    const noonOf = (day) => { const c = new DayCycle(); c.fromJSON({ time: 0.5, day }); return lum(c.sample(newSkyState()).ambient); };
    check('by day the moon\'s phase changes nothing', noonOf(0) === noonOf(4));
    d.time = 5.9 / 24; d.sample(s);
    check('the moon lights the world before dawn', s.lightDir[1] > 0 && s.directStrength >= 0);

    const j = new DayCycle(); j.fromJSON({ time: 0.3, day: 5 });
    check('clock round-trips through JSON', j.time === 0.3 && j.day === 5);
    j.fromJSON({ time: 'x', day: NaN });
    check('corrupt saved time is ignored', j.time === 0.3 && j.day === 5);
}

// ── Cloud field ──────────────────────────────────────────────────────────────
{
    const f = new CloudField(7);
    const pts = [];
    let s = 12345;
    const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
    for (let i = 0; i < 4000; i++) pts.push([rnd() * CLOUD_PERIOD_A * 3 - 3000, rnd() * CLOUD_PERIOD_A * 3 - 3000]);

    let worst = 0;
    for (const c of [0.15, 0.4, 0.6, 0.85]) {
        f.setCoverage(c);
        let n = 0;
        for (const [x, z] of pts) if (f.noise(x, z) > f.threshold) n++;
        worst = Math.max(worst, Math.abs(n / pts.length - c));
    }
    check('coverage fraction means what it says', worst < 0.06, `worst error ${worst.toFixed(3)}`);

    f.setCoverage(0);
    check('fully clear has no cloud anywhere', pts.every(([x, z]) => f.cover(f.noise(x, z)) === 0 && f.rainMask(x, z) === 0));

    f.setCoverage(1.08);
    check('full overcast has no gaps', pts.every(([x, z]) => f.cover(f.noise(x, z)) === 1));
    f.rainBase = 0.45;
    const masks = pts.map(([x, z]) => f.rainMask(x, z));
    check('heavy rain falls everywhere, lighter in thinner cloud',
        Math.min(...masks) >= 0.45 - 1e-9 && Math.max(...masks) > 0.9,
        `min ${Math.min(...masks).toFixed(2)} max ${Math.max(...masks).toFixed(2)}`);

    // Rain: open patches stay dry, darker cloud rains more.
    f.setCoverage(0.78); f.rainBase = 0;
    let dryOpen = true, monotone = true;
    for (const [x, z] of pts) {
        const n = f.noise(x, z);
        if (f.cover(n) === 0 && f.rainMask(x, z) !== 0) dryOpen = false;
    }
    const byThick = pts.map(([x, z]) => [f.thicknessAt(x, z), f.rainMask(x, z)]).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < byThick.length; i++) if (byThick[i][1] < byThick[i - 1][1] - 1e-9 && byThick[i][0] > byThick[i - 1][0]) {
        // Mask depends on cover × thickness; both rise with the noise, so rain rises with thickness.
        monotone = false;
    }
    check('rain: open patches stay dry', dryOpen);
    check('rain: thicker (darker) cloud rains more', monotone);

    // Drift: the broad layer moves exactly with the wind, and wraps seamlessly.
    const g = new CloudField(7);
    const a = g._tex((100 + g.offA[0]) / CLOUD_PERIOD_A, (50 + g.offA[1]) / CLOUD_PERIOD_A);
    g.drift(30, -12);
    const b = g._tex((130 + g.offA[0]) / CLOUD_PERIOD_A, (38 + g.offA[1]) / CLOUD_PERIOD_A);
    check('clouds drift with the wind', Math.abs(a - b) < 1e-6);
    for (let i = 0; i < 5000; i++) g.drift(9.3, 4.1, 0.1);
    check('drift offsets stay wrapped', g.offA.every(v => v >= 0 && v < CLOUD_PERIOD_A) && g.offB.every(v => v >= 0 && v < 512));

    // The GPU twin uses the same constants.
    const has = (x) => ATMOS_GLSL.includes(Number(x).toFixed(6));
    check('GLSL cloud field matches CloudField constants',
        has(1 / CLOUD_PERIOD_A) && has(CLOUD_MIX_A) && has(THICK_GAIN) && has(COVER_SOFT));
}

// ── Weather ──────────────────────────────────────────────────────────────────
const TEMPERATE = { temp: 0.6, humidity: 0.5, precipitation: 1, affinity: {} };
const COLD      = { temp: 0.08, humidity: 0.3, precipitation: 1, affinity: {} };
const MARGINAL  = { temp: 0.24, humidity: 0.4, precipitation: 1, affinity: {} };
const DESERT    = { temp: 0.9, humidity: 0.1, precipitation: 0.12, affinity: { dusty: 1 } };

function simulate(climate, seconds, seed = 1, field = null) {
    const w = new WeatherSystem(seed);
    const seen = {}, generic = new Set();
    let maxPrecip = 0, t = 0;
    for (; t < seconds; t += 1) {
        w.update(1, { hours: (t / 50) % 24, climate, field, px: 0, pz: 0 });
        seen[w.local] = (seen[w.local] ?? 0) + 1;
        generic.add(w.current);
        maxPrecip = Math.max(maxPrecip, w.P[PRECIP]);
    }
    return { w, seen, generic, maxPrecip };
}

{
    check('every weather type has finite targets', WEATHER_IDS.every(id => WEATHER[id].target.every(Number.isFinite)));
    check('all 26 requested weather types exist', WEATHER_IDS.length === 26, `${WEATHER_IDS.length}`);

    const t = simulate(TEMPERATE, 400000, 3);
    const kinds = Object.keys(t.seen);
    check('dynamic weather wanders through many types', kinds.length >= 12, kinds.join(' '));
    check('the chain never holds a snow/sleet/tornado type directly',
        ![...t.generic].some(id => ['snow', 'heavy_snow', 'snowstorm', 'sleet', 'freezing_rain', 'tornado'].includes(id)));
    const fair = ['clear', 'sunny', 'mostly_sunny', 'cloudy', 'windy'].reduce((a, k) => a + (t.seen[k] ?? 0), 0);
    check('fair weather is the most common', fair / 400000 > 0.45, `${(fair / 4000).toFixed(1)}%`);
    check('no snow in a temperate climate', !t.seen.snow && !t.seen.heavy_snow);

    const c = simulate(COLD, 200000, 3);
    check('it snows where it is cold', (c.seen.snow ?? 0) + (c.seen.heavy_snow ?? 0) + (c.seen.snowstorm ?? 0) > 0);
    check('no rain types where it is cold', !c.seen.rain && !c.seen.heavy_rain && !c.seen.thunderstorm);

    const m = simulate(MARGINAL, 200000, 5);
    check('sleet and freezing rain at the freezing line', (m.seen.sleet ?? 0) > 0 && (m.seen.freezing_rain ?? 0) > 0);

    const d = simulate(DESERT, 200000, 3);
    check('the desert never gets rain', !d.seen.rain && !d.seen.heavy_rain && d.maxPrecip < 0.05, `max precip ${d.maxPrecip.toFixed(3)}`);
    check('the desert gets dust', (d.seen.dusty ?? 0) > 0);
    check('ash only where a biome allows it', !t.seen.ashy && !d.seen.ashy);
    const ash = simulate({ ...TEMPERATE, affinity: { ashy: 2 } }, 200000, 3);
    check('an ashy biome gets ash', (ash.seen.ashy ?? 0) > 0);

    // Fog forms around dawn more than at midday.
    const fogStarts = { dawn: 0, midday: 0 };
    for (let seed = 1; seed <= 6; seed++) {
        const w = new WeatherSystem(seed);
        let prev = w.current;
        for (let s = 0; s < 150000; s++) {
            const hours = (s / 50) % 24;
            w.update(1, { hours, climate: TEMPERATE });
            if (w.current !== prev && ['misty', 'foggy', 'dense_fog'].includes(w.current) && !['misty', 'foggy', 'dense_fog'].includes(prev)) {
                if (hours >= 3 && hours <= 9) fogStarts.dawn++;
                if (hours >= 11 && hours <= 17) fogStarts.midday++;
            }
            prev = w.current;
        }
    }
    check('fog forms around dawn, not midday', fogStarts.dawn > fogStarts.midday * 3, `${fogStarts.dawn} vs ${fogStarts.midday}`);

    // Fixed mode holds exactly the chosen type, with no localisation.
    const f = new WeatherSystem(2);
    f.setMode('snow', true);
    for (let s = 0; s < 20000; s++) f.update(1, { hours: 12, climate: DESERT });
    check('fixed weather holds (snow in the desert if you ask for it)', f.local === 'snow' && f.P[SNOW] > 0.99 && f.P[PRECIP] > 0.4);
    f.setMode('freezing_rain');
    for (let s = 0; s < 600; s++) f.update(1, { hours: 12, climate: TEMPERATE });
    check('freezing rain glazes surfaces', f.P[FREEZING] > 0.99 && f.ice > 0.9, `ice ${f.ice.toFixed(2)}`);
    f.setMode('dense_fog');
    for (let s = 0; s < 300; s++) f.update(1, { hours: 12 });
    check('dense fog is denser than fog, which is denser than mist',
        WEATHER.dense_fog.target[FOG] > WEATHER.foggy.target[FOG] && WEATHER.foggy.target[FOG] > WEATHER.misty.target[FOG] && f.P[FOG] > 0.15);
    check('a changed weather rolls in rather than switching', (() => {
        const w = new WeatherSystem(4); w.setMode('clear', true);
        w.setMode('heavy_rain');
        w.update(1, { hours: 12 });
        return w.P[COVER] > 0 && w.P[COVER] < 1;
    })());

    // A weather chosen by hand (World Settings, /weather) comes as chosen, and
    // the cycle carries on from it once it has lasted; with the cycle off it stays.
    {
        const c = new WeatherSystem(21);
        c.set('snow', true);
        let asChosen = 0, movedOn = -1;
        for (let s = 0; s < 3000; s++) {
            c.update(1, { hours: 12, climate: TEMPERATE });
            if (c.local === 'snow' && movedOn < 0) asChosen++;
            else if (movedOn < 0) movedOn = s;
        }
        check('a chosen weather comes as chosen (snow where it would rain), and then the cycle carries on',
            asChosen >= 240 && asChosen <= 600 && movedOn > 0 && !c.forced, `snow for ${asChosen} s`);
        const h = new WeatherSystem(21);
        h.setCycle(false); h.set('heavy_rain', true);
        for (let s = 0; s < 5000; s++) h.update(1, { hours: 12, climate: TEMPERATE });
        check('with the Weather Cycle off, a chosen weather stays', h.local === 'heavy_rain' && h.forced);
        const old = new WeatherSystem(3);
        old.fromJSON({ mode: 'thunderstorm', current: 'thunderstorm', timer: 100 });
        check('a world saved holding one weather (before the Weather Cycle) holds it still', !old.cycle && old.forced && old.local === 'thunderstorm');
        const back = new WeatherSystem(3);
        back.fromJSON(h.toJSON());
        check('… and the cycle and the chosen weather are saved', !back.cycle && back.forced && back.current === 'heavy_rain');
    }

    // Paused: nothing advances.
    const p = new WeatherSystem(9);
    const timer = p.timer;
    for (let s = 0; s < 1000; s++) p.update(1, { hours: 12, climate: TEMPERATE, paused: true });
    check('paused weather stands still', p.timer === timer && p.events.length === 0);

    // Lightning: only in lightning weather, under thick cloud.
    const field = new CloudField(3);
    const L = new WeatherSystem(11);
    L.setMode('lightning_storm', true);
    let strikes = 0, underCloud = 0, dry = 0;
    for (let s = 0; s < 3000; s++) {
        field.setCoverage(L.P[COVER]);
        L.update(1, { hours: 15, field, px: 0, pz: 0 });
        for (const e of L.events) {
            strikes++;
            if (field.thicknessAt(e.x, e.z) > 0.35) underCloud++;
        }
    }
    const perMin = strikes / 50;
    check('lightning storm strikes at about its rate', perMin > 3.5 && perMin < 9, `${perMin.toFixed(1)}/min`);
    check('lightning strikes under thick cloud', underCloud / Math.max(1, strikes) > 0.9, `${underCloud}/${strikes}`);
    const S = new WeatherSystem(11); S.setMode('sunny', true);
    for (let s = 0; s < 3000; s++) { S.update(1, { hours: 12 }); dry += S.events.length; }
    check('no lightning on a sunny day', dry === 0 && S.P[LIGHTNING] < 0.01);

    // Tornado: fixed tornado weather is always active; supercells sometimes spawn one.
    const T = new WeatherSystem(1); T.setMode('tornado', true); T.update(1, { hours: 16 });
    check('tornado weather has a tornado', T.tornadoActive);

    // Save/load.
    const w = t.w;
    const r = new WeatherSystem(99);
    r.fromJSON(JSON.parse(JSON.stringify(w.toJSON())));
    check('weather round-trips through JSON', r.current === w.current && r.P.every((v, i) => v === w.P[i]) && r.wet === w.wet);
    r.fromJSON({ current: 'volcano', P: [1, 2] });
    check('corrupt saved weather is ignored', r.current === w.current);
}

// ── Climate ──────────────────────────────────────────────────────────────────
{
    const biomes = [
        { name: 'PLAINS', temperature: 0.6, humidity: 0.5 },
        { name: 'DESERT', temperature: 0.9, humidity: 0.1, weather: { precipitation: 0.12, dusty: 1 } },
        { name: 'SNOWY_PLAINS', temperature: 0.1, humidity: 0.3 },
        { name: 'OCEAN', temperature: 0.5, humidity: 1.0 },
    ];
    const cl = new Climate(1234, biomes);
    const out = newClimate();
    let finite = true, sawDry = false, sawCold = false;
    for (let i = 0; i < 400; i++) {
        cl.at(i * 997 - 200000, 70, i * 613 - 120000, out);
        if (![out.temp, out.humidity, out.precipitation].every(Number.isFinite)) finite = false;
        if (out.precipitation < 0.4) sawDry = true;
        if (out.temp < 0.2) sawCold = true;
    }
    check('climate is finite everywhere', finite);
    check('the world has dry and cold places', sawDry && sawCold);
    const low = cl.at(500, 70, 500, newClimate()).temp;
    const high = cl.at(500, 220, 500, newClimate()).temp;
    check('it is colder higher up', high < low - 0.25, `${low.toFixed(2)} → ${high.toFixed(2)}`);
}

// Worlds from the current generator (2 is frozen in legacy/v2/, with the
// same climate): the climate is the column's own, from the same geography
// the terrain comes from — the world's own version of it — and its biome's weather.
{
    const { Geography, LAPSE_START, LAPSE_RATE } = await import('../src/scripts/workers/Geography.js');
    const above = (y) => Math.max(0, y - LAPSE_START);
    const { BiomeSet } = await import('../src/scripts/workers/Biomes.js');
    const fs = await import('node:fs');
    const dir = new URL('../data/biomes/', import.meta.url);
    const biomes = fs.readdirSync(dir).map(f => JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8')));
    const { WORLD_GEN } = await import('../src/scripts/workers/TerrainGenerator.js');
    const cl = new Climate(1234, biomes, WORLD_GEN);
    const geo = new Geography(1234, new BiomeSet(biomes, WORLD_GEN));
    const out = newClimate();
    let finite = true, sawDry = false, sawCold = false, matches = true, deserts = 0, dustyDeserts = 0;
    for (let i = 0; i < 300; i++) {
        const x = i * 997 - 150000, z = i * 613 - 90000;
        const c = geo.column(x, z);
        const b = geo.biomes.list[c.biome];
        cl.at(x + 0.5, c.top + 1, z + 0.5, out);
        if (![out.temp, out.humidity, out.precipitation].every(Number.isFinite)) finite = false;
        if (out.precipitation < 0.4) sawDry = true;
        if (out.temp < 0.2) sawCold = true;
        // Standing on the ground (one block above the top), the climate is the
        // column's, cooled for that one block.
        const want = c.temp - (above(c.top + 1) - above(c.top)) * LAPSE_RATE;
        if (Math.abs(out.temp - want) > 1e-9) matches = false;
        if (b.name === 'DESERT') { deserts++; if (out.affinity.dusty > 0 && out.precipitation < 0.2) dustyDeserts++; }
    }
    check('current worlds: climate is finite everywhere', finite);
    check('current worlds: there are dry and cold places', sawDry && sawCold);
    check('current worlds: on the ground, the climate is the column\'s own', matches);
    check('current worlds: a desert brings its own weather', deserts === 0 || dustyDeserts === deserts, `${dustyDeserts}/${deserts}`);
    const c = geo.column(500, 500);
    const low = cl.at(500, c.top + 1, 500, newClimate()).temp;
    const high = cl.at(500, c.top + 150, 500, newClimate()).temp;
    check('current worlds: it is colder higher up', high < low - 0.25, `${low.toFixed(2)} → ${high.toFixed(2)}`);

    // Walking across the country (Climate.near; the user, 2026-12-07: the
    // atmosphere "needs to smoothly transition according to the biome as you
    // travel"): at a biome's edge the climate under the player changes all at
    // once, the climate round them a little at a time.
    let edges = 0, jumpAt = 0, jumpNear = 0, sums = true;
    const pa = newClimate(), pn = newClimate();
    let prevA = null, prevN = null, prevBiome = null;
    for (let i = 0; i < 6000; i++) {
        const x = -40000 + i * 4, z = 7000 + i * 1.3;
        const g = geo.column(Math.floor(x), Math.floor(z));
        cl.at(x, g.top + 1, z, pa);
        cl.near(x, g.top + 1, z, pn);
        const tot = Object.values(pn.blend).reduce((q, v) => q + v, 0);
        if (Math.abs(tot - 1) > 1e-9 || pn.biome !== pa.biome) sums = false;
        if (prevA !== null && pa.biome !== prevBiome) {
            edges++;
            jumpAt = Math.max(jumpAt, Math.abs(pa.precipitation - prevA));
            jumpNear = Math.max(jumpNear, Math.abs(pn.precipitation - prevN));
        }
        prevA = pa.precipitation; prevN = pn.precipitation; prevBiome = pa.biome;
    }
    check('current worlds: round the player the climate changes gradually at the edge of a biome', edges > 3 && jumpNear < 0.3 * jumpAt && jumpNear < 0.2,
        `${edges} edges crossed; precipitation's biggest step at one: ${jumpAt.toFixed(2)} under the player, ${jumpNear.toFixed(3)} round them`);
    check('… the biomes round about share it out, and the one underfoot is the one there', sums);
}

// ── The weather follows the climate continuously ───────────────────────────
// (the user, 2026-12-08: "smoothly transition according to the biome as you
// travel"). The target the weather eases toward changes by a little for a little
// change of climate, across the lines where rain turns to snow, sleet, or dry
// cloud — and still arrives at the cold, icy or dry form well past them.
{
    const W = new WeatherSystem(3);
    W.set('heavy_rain'); W.set('dynamic');
    const clim = (temp, precipitation) => ({ ...newClimate(), temp, precipitation });
    const T = new Float64Array(W.T.length);
    let worstSnow = 0, worstPrecip = 0, worstCover = 0, prev = null;
    for (let i = 0; i <= 400; i++) {
        const t = 0.45 - 0.4 * i / 400;                    // from mild to deep cold
        W._blendTarget('heavy_rain', clim(t, 1), T);
        if (prev) { worstSnow = Math.max(worstSnow, Math.abs(T[SNOW] - prev[SNOW])); }
        prev = Float64Array.from(T);
    }
    const coldEnd = Float64Array.from(prev);
    prev = null;
    for (let i = 0; i <= 400; i++) {
        const p = 0.9 - 0.8 * i / 400;                     // from wet country to desert
        W._blendTarget('heavy_rain', clim(0.6, p), T);
        if (prev) {
            worstPrecip = Math.max(worstPrecip, Math.abs(T[PRECIP] - prev[PRECIP]));
            worstCover = Math.max(worstCover, Math.abs(T[COVER] - prev[COVER]));
        }
        prev = Float64Array.from(T);
    }
    check('the weather turns to snow by degrees as the climate cools', worstSnow < 0.03, `biggest step ${worstSnow.toFixed(3)} for 0.001 of temperature`);
    check('… and is snow in the cold', coldEnd[SNOW] > 0.99 && coldEnd[PRECIP] > 0.5, `snow ${coldEnd[SNOW].toFixed(2)}`);
    check('rain thins out by degrees into a desert', worstPrecip < 0.02 && worstCover < 0.02, `precip ${worstPrecip.toFixed(3)}, cover ${worstCover.toFixed(3)}`);
    check('… and none falls in the desert', prev[PRECIP] < 0.01, `${prev[PRECIP]}`);
    // A weather chosen by hand is as chosen, whatever the land.
    W.set('snow');
    W.update(1, { hours: 12, climate: clim(0.9, 0.1) });
    check('a weather chosen by hand is as chosen, in a desert too', W.local === 'snow' && W.T[SNOW] === 1 && W.T[PRECIP] > 0.4);
}

// ── The air of a country ─────────────────────────────────────────────────────
// A biome's `weather` may say how its air is (mist, haze, dust, ash, cloud,
// wind), laid over whatever the weather is; the climate round the player
// blends it, so it changes by degrees across a border. Not over a weather
// chosen by hand.
{
    const W = new WeatherSystem(5);
    W.set('clear'); W.set('dynamic');
    const T = new Float64Array(W.T.length), B = new Float64Array(W.T.length);
    const clim = (affinity, extra = {}) => ({ ...newClimate(), temp: 0.6, humidity: 0.5, precipitation: 1, affinity, ...extra });
    const air = (affinity, hours = 9, extra, id = 'clear') => {
        const c = clim(affinity, extra);
        W._blendTarget(id, c, T); W._air(c, hours, T);
        return Float64Array.from(T);
    };
    W._blendTarget('clear', clim({}), B);
    const plain = air({});
    check('a country with nothing to say leaves the weather as it is', plain.every((v, i) => Math.abs(v - B[i]) < 1e-12));
    const misty = air({ mist: 0.85 }), noon = air({ mist: 0.85 }, 13);
    check('misty country is hazier, less so at midday', misty[HAZE] > plain[HAZE] + 0.005 && noon[HAZE] < misty[HAZE] && noon[HAZE] > plain[HAZE],
          `haze ${plain[HAZE].toFixed(4)} → ${misty[HAZE].toFixed(4)}, at noon ${noon[HAZE].toFixed(4)}`);
    const jungle = air({}, 9, { temp: 0.95, humidity: 0.95 });
    check('hot, wet country has a haze of its own', jungle[HAZE] > plain[HAZE]);
    const cloudy = air({}, 9, {}, 'cloudy'), desert = air({ cloud: -0.6, dust: 0.12 }, 9, {}, 'cloudy');
    check("a desert's sky is clearer and its air a little dusty", desert[COVER] < cloudy[COVER] * 0.7 && desert[DUST] > 0 && desert[TINT] > 0,
          `cover ${cloudy[COVER].toFixed(2)} → ${desert[COVER].toFixed(2)}, dust ${desert[DUST].toFixed(3)}`);
    const ash = air({ ash: 0.45, cloud: 0.3 });
    check('volcanic country has ash in the air and more cloud', ash[ASH] > 0 && ash[COVER] > plain[COVER]);
    const windy = air({ wind: 0.5 }), still = air({ wind: -0.4 });
    check('the wind blows harder on the coast, softer in the jungle', windy[WIND] > plain[WIND] && still[WIND] < plain[WIND]);
    // By degrees: a country blended half and half is half way.
    let worst = 0, prev = null;
    for (let i = 0; i <= 200; i++) {
        const t = air({ mist: 0.85 * i / 200, cloud: 0.55 * i / 200, wind: -0.2 * i / 200 });
        if (prev) worst = Math.max(worst, Math.abs(t[HAZE] - prev[HAZE]) * 100, Math.abs(t[COVER] - prev[COVER]), Math.abs(t[WIND] - prev[WIND]));
        prev = t;
    }
    check('… and it changes by degrees as the country does', worst < 0.02, `biggest step ${worst.toFixed(4)}`);
    W.set('clear');
    W.update(1, { hours: 9, climate: clim({ mist: 1, dust: 1, cloud: 1 }) });
    check('a weather chosen by hand is not changed by the country', W.T[HAZE] === WEATHER.clear.target[HAZE] && W.T[DUST] === 0);
}

if (failures) {
    console.log(`\n${failures} check(s) failed`);
    process.exit(1);
}
console.log('\nall weather checks passed');
