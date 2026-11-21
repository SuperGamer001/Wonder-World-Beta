// Screenshots of the mob models on a stage (test/mob_viewer.html), on the real
// GPU: every model all round (painted, and in plain clay), square on from the
// side, the front and above, its variants, a stride at a walk and at a run,
// and a few poses — grazing, looking round, striking, falling, swimming, dead.
//
//   node test/mobshots.mjs [--out dir] [--only cow,quiddle] [--clay]      (npm run mobshots)
//
// --clay draws every shot unpainted.
//
// Fails on any console error or page exception. BROWSER=<path> picks the browser.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const OUT = arg('out', path.join(os.tmpdir(), 'wonder-world-mobshots'));
const ONLY = arg('only', '') ? arg('only', '').split(',') : null;
const CLAY = process.argv.includes('--clay');
fs.mkdirSync(OUT, { recursive: true });

const BROWSER = [
    process.env.BROWSER,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google\\Chrome\\Application\\chrome.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium',
].filter(Boolean).find(p => { try { return fs.existsSync(p); } catch { return false; } });
if (!BROWSER) { console.error('No Chromium-family browser found. Set BROWSER=<path>.'); process.exit(2); }

process.env.WONDER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ww-mobshots-'));
const { serverReady } = await import('../server/server.js');
const { port, host } = await serverReady;
const DBG_PORT = 9300 + (process.pid % 200);
const browser = spawn(BROWSER, [
    '--headless=new', '--enable-gpu', '--ignore-gpu-blocklist',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows', '--disable-features=CalculateNativeWinOcclusion',
    `--remote-debugging-port=${DBG_PORT}`,
    `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'ww-mobshots-browser-'))}`,
    '--window-size=1500,820', 'about:blank',
], { stdio: 'ignore' });
const kill = () => { try { browser.kill('SIGKILL'); } catch {} };
process.on('exit', kill);
process.on('uncaughtException', (e) => { console.error(e); kill(); process.exit(1); });
process.on('unhandledRejection', (e) => { console.error(e); kill(); process.exit(1); });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

let wsUrl = null;
for (let i = 0; i < 60 && !wsUrl; i++) {
    try { wsUrl = (await (await fetch(`http://127.0.0.1:${DBG_PORT}/json/list`)).json()).find(t => t.type === 'page')?.webSocketDebuggerUrl; }
    catch { /* not up yet */ }
    if (!wsUrl) await sleep(250);
}
const ws = new WebSocket(wsUrl, { perMessageDeflate: false, maxPayload: 256 * 1024 * 1024 });
await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
let msgId = 0;
const pending = new Map();
const errors = [];
ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id != null) {
        const p = pending.get(m.id);
        if (p) { pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
    } else if (m.method === 'Runtime.exceptionThrown') {
        errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
        errors.push((m.params.args ?? []).map(a => a.value ?? a.description).join(' '));
    }
});
const send = (method, params = {}) => new Promise((res, rej) => {
    const id = ++msgId; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params }));
});
const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
};
await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
await send('Page.navigate', { url: `http://${host}:${port}/test/mob_viewer.html` });
for (let i = 0; i < 80; i++) {
    await sleep(250);
    if (await evalJs('window.viewerReady === true').catch(() => false)) break;
}

async function shot(name, list, opts) {
    const n = await evalJs(`window.show(${JSON.stringify(list)}, ${JSON.stringify({ ...opts, clay: opts.clay || CLAY })})`);
    await sleep(150);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(OUT, `${name}.png`);
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    console.log(`${name.padEnd(22)} ${n} shown → ${file}`);
}

// How far back to stand for each model, and where to look.
const STAGE = {
    cow: { dist: 10.5, lookY: 0.8, spacing: 2.3 }, pig: { dist: 7.2, lookY: 0.45, spacing: 1.7 },
    sheep: { dist: 7.6, lookY: 0.6, spacing: 1.7 }, chicken: { dist: 3.2, lookY: 0.3, spacing: 0.8 },
    fish: { dist: 2.6, lookY: 0.2, spacing: 0.75 }, quiddle: { dist: 7.6, lookY: 0.95, spacing: 1.25 },
};
const names = (await evalJs('window.modelNames')).filter(n => !ONLY || ONLY.includes(n));
const TAU = Math.PI * 2;

// --review: five people of the old reference screenshots, each from every side and
// distance a player meets them at, and every head of hair (and under each hat) on its own. With
// --only the names are theirs (`--review --only sweater-grey,vest-grey`), and `hair` and
// `hands` pick the galleries of every head of hair and of hands.
//   node test/mobshots.mjs --review [--only name,…] [--out dir]
const LOOK = { sex: 0, build: 1, arms: 1, legs: 1, height: 2, head: 1, skin: 2, eyes: 0, hair: 0, hairColor: 2, beard: 0, top: 3, topColor: 9, bottom: 0, bottomColor: 5, shoes: 0, shoeColor: 0, hat: 0, hatColor: 8 };
const REFERENCE = {
    'sweater-grey':   { ...LOOK, skin: 5, eyes: 4, hair: 0, hairColor: 8, beard: 3, top: 2, topColor: 7, bottomColor: 13, shoeColor: 1 },   // the older man in the orange jumper, bearded
    'sweater-auburn': { ...LOOK, skin: 0, eyes: 2, hair: 0, hairColor: 6, top: 2, topColor: 7, bottomColor: 13 },   // the younger one
    'dress-blonde':   { ...LOOK, sex: 1, skin: 0, eyes: 3, hair: 1, hairColor: 4, top: 5, topColor: 14, bottom: 3, bottomColor: 14, shoes: 1, shoeColor: 3 },   // a purple dress
    'overalls-brown': { ...LOOK, skin: 2, eyes: 0, hair: 0, hairColor: 2, top: 1, topColor: 0, bottom: 4, bottomColor: 12, shoes: 1 },   // blue overalls, brown hair
    'vest-grey':      { ...LOOK, skin: 3, eyes: 4, hair: 2, hairColor: 8, top: 4, topColor: 4, bottomColor: 3, shoes: 1, shoeColor: 3, hat: 2, hatColor: 3 },   // brown waistcoat, grey hair, a cap
};
if (process.argv.includes('--review')) {
    const SIDES = [0, 0.7, 1.5708, -1.5708, 3.1416, 2.45];   // front, three-quarter, both profiles, back, three-quarter back
    for (const [name, variant] of Object.entries(REFERENCE)) {
        if (ONLY && !ONLY.includes(name)) continue;
        const row = (extra = {}) => SIDES.map(yaw => ({ model: 'quiddle', yaw, variant, ...extra }));
        await shot(`review-${name}-turn`, row(), { spacing: 1.15, dist: 8.2, lookY: 0.95, camYaw: 0, camPitch: 0.1 });
        await shot(`review-${name}-head`, row(), { spacing: 0.55, dist: 1.9, lookY: 1.62, camYaw: 0, camPitch: 0.04 });
        // Above eye level, below it, across a field, and up close.
        await shot(`review-${name}-above`, row(), { spacing: 1.0, dist: 5.2, lookY: 1.1, camYaw: 0, camPitch: 0.65 });
        await shot(`review-${name}-below`, row(), { spacing: 0.9, dist: 3.8, lookY: 1.3, camYaw: 0, camPitch: -0.22 });
        await shot(`review-${name}-close`, [0.35, -0.5].map(yaw => ({ model: 'quiddle', yaw, variant })), { spacing: 1.1, dist: 3.2, lookY: 1.2, camYaw: 0, camPitch: 0.1 });
    }
    if (!ONLY || ONLY.includes('hair')) {
        // Every head of hair, front, side and back, and each again under a hat; then the beards and the hats.
        for (let hair = 0; hair < 9; hair++) {
            const sex = [0, 1, 0, 1, 1, 1, 0, 0, 0][hair];
            await shot(`review-hair-${hair + 1}`, [0, 1, 2, 3].flatMap(hat => [0.3, 1.5708, 3.1416].map(yaw => ({ model: 'quiddle', yaw, variant: { ...LOOK, sex, hair, hat, hairColor: [2, 4, 0, 6, 8, 10][(hair + hat) % 6], hatColor: [8, 6, 12, 10][hat], skin: (hair + hat) % 8, top: sex ? 5 : 2 } }))),
                { spacing: 0.5, dist: 6.4, lookY: 1.58, camYaw: 0, camPitch: 0.04 });
        }
        await shot('review-beards', [0, 1, 2, 3].flatMap(beard => [0.2, 1.3].map(yaw => ({ model: 'quiddle', yaw, variant: { ...LOOK, beard, hairColor: beard * 2, skin: beard + 2 } }))),
            { spacing: 0.5, dist: 4.4, lookY: 1.58, camYaw: 0, camPitch: 0.04 });
    }
    if (!ONLY || ONLY.includes('hands')) {
        await shot('review-hands', [0, 1, 2, 3, 4].map(skin => ({ model: 'quiddle', yaw: 0.9, variant: { ...LOOK, skin: skin + 1, top: skin % 2 ? 1 : 2, hair: 0 }, anim: { time: 0.3 } })),
            { spacing: 0.7, dist: 2.3, lookY: 0.6, camYaw: 0, camPitch: 0.05 });
    }
}

// --custom <file.json>: any shots at all, [{ name, list, opts }] — `list` and `opts` as window.show takes them.
if (arg('custom', '')) {
    for (const s of JSON.parse(fs.readFileSync(arg('custom', ''), 'utf8'))) await shot(s.name, s.list, s.opts ?? {});
}

for (const model of (process.argv.includes('--review') || arg('custom', '') ? [] : names)) {
    const st = STAGE[model] ?? { dist: 6, lookY: 0.8, spacing: 1.6 };
    const swim = model === 'fish' ? 1 : 0, base = { model, anim: { swim }, y: swim * 0.3 };
    // All round: front, three-quarter, side, back three-quarter, back — as it is, and in
    // plain clay, where the shapes can be judged without the paint.
    const turn = [0, 0.7, 1.57, 2.5, 3.14].map(yaw => ({ ...base, yaw }));
    await shot(`${model}-turn`, turn, { ...st, camYaw: 0, camPitch: 0.16 });
    await shot(`${model}-clay`, turn, { ...st, camYaw: 0, camPitch: 0.16, clay: true });
    // From the side, from above and from in front, square on: the proportions.
    await shot(`${model}-plan`, [{ ...base, yaw: 1.5708 }, { ...base, yaw: 0 }], { ...st, spacing: st.spacing * 1.3, dist: st.dist * 0.72, camYaw: 0, camPitch: 0.02, clay: true });
    await shot(`${model}-above`, [{ ...base, yaw: 1.5708 }, { ...base, yaw: 0 }], { ...st, spacing: st.spacing * 1.3, dist: st.dist * 0.8, lookY: 0, camYaw: 0, camPitch: 1.45, clay: true });
    // Its looks.
    if (model === 'quiddle') {
        // Every top, every bottom and every pair of shoes; every colour; then the builds and head sizes.
        await shot('quiddle-tops', [0, 1, 2, 3, 4, 5].map(top => ({ model, yaw: 0.45, variant: { ...LOOK, sex: top === 5 ? 1 : 0, hair: top === 5 ? 3 : top % 3, top, topColor: [12, 0, 7, 9, 4, 14][top], skin: top } })),
            { ...st, spacing: 1.2, dist: 8.2, camYaw: 0, camPitch: 0.14 });
        await shot('quiddle-bottoms', [0, 1, 2, 3, 4].flatMap(bottom => [0.45, 2.7].map(yaw => ({ model, yaw, variant: { ...LOOK, sex: bottom === 2 || bottom === 3 ? 1 : 0, hair: bottom === 3 ? 1 : 0, top: [1, 0, 5, 5, 0][bottom], topColor: 1, bottom, bottomColor: [13, 5, 6, 14, 12][bottom], shoes: bottom % 3 } }))),
            { ...st, spacing: 0.95, dist: 9.4, camYaw: 0, camPitch: 0.14 });
        await shot('quiddle-colours', Array.from({ length: 8 }, (_, i) => ({ model, yaw: 0.35, variant: { ...LOOK, skin: i, eyes: i % 6, hairColor: i + 2, top: i % 6, topColor: i * 2, bottom: i % 5, bottomColor: 15 - i * 2, shoes: i % 3, shoeColor: i, sex: i % 2, hair: [0, 1, 6, 5, 7, 4, 2, 3][i] } })),
            { ...st, spacing: 0.95, dist: 9.4, camYaw: 0, camPitch: 0.12 });
        await shot('quiddle-builds', [0, 1].flatMap(sex => [0, 1, 2].map(k => ({ model, yaw: 0.35, variant: { ...LOOK, sex, build: k, arms: k, legs: k, height: k * 2, head: k, top: sex ? 5 : 1, bottom: sex ? 3 : 0, hair: sex ? 3 : 2, hairColor: k, skin: k + sex * 3 } }))),
            { ...st, spacing: 1.3, dist: 8.4, camYaw: 0, camPitch: 0.1 });
        await shot('quiddle-builds-clay', [0, 1].flatMap(sex => [0, 1, 2].map(k => ({ model, yaw: 0.35, variant: { ...LOOK, sex, build: k, arms: k, legs: k, height: k * 2, head: k, top: 1, hair: 2 } }))),
            { ...st, spacing: 1.3, dist: 8.4, camYaw: 0, camPitch: 0.1, clay: true });
        await shot('quiddle-faces', [0, 1, 2, 3, 4, 5, 6, 7].map(skin => ({ model, yaw: 0, variant: { ...LOOK, top: 1, hair: [0, 3, 5, 0, 2, 6, 7, 8][skin], hairColor: skin, eyes: skin % 6, skin } })),
            { spacing: 0.52, dist: 4.4, lookY: 1.6, camYaw: 0, camPitch: 0.02 });
        await shot('quiddle-close', [{ model, yaw: 0.35, variant: { ...LOOK, top: 1, hair: 1, eyes: 1, skin: 0 } }, { model, yaw: -0.5, variant: { ...LOOK, top: 2, hair: 2, eyes: 2, skin: 4 } }],
            { spacing: 1.1, dist: 3.4, lookY: 1.15, camYaw: 0, camPitch: 0.1 });
        await shot('quiddle-head', [0, 0.8, 1.57, 3.14].map((yaw, i) => ({ model, yaw, variant: { ...LOOK, hair: i, eyes: i, skin: i * 2 } })),
            { spacing: 0.55, dist: 1.9, lookY: 1.6, camYaw: 0, camPitch: 0.04 });
        await shot('quiddle-back', [1, 3, 4].map((hair, i) => ({ model, yaw: 2.6, variant: { ...LOOK, sex: 1, top: i * 2, hair, skin: i } })),
            { ...st, dist: 5.2, camYaw: 0, camPitch: 0.16 });
    } else {
        await shot(`${model}-coats`, [0, 1, 2].flatMap(coat => [0.6, 2.2].map(yaw => ({ ...base, yaw, variant: { coat } }))), { ...st, camYaw: 0, camPitch: 0.2 });
        // Up close, where the face can be judged.
        await shot(`${model}-close`, [0.15, 0.75, -1.2].map((yaw, coat) => ({ ...base, yaw, variant: { coat } })),
            { ...st, dist: st.dist * 0.5, camYaw: 0, camPitch: 0.12 });
    }
    // A stride, eight steps of it from the side: walking, then running.
    const stride = (extra) => [0, 1, 2, 3, 4, 5, 6, 7].map(i => ({ model, yaw: 1.5708, y: swim * 0.3, anim: { swim, move: 1, phase: i / 8 * TAU, time: i / 8, ...extra } }));
    const wide = { ...st, spacing: st.spacing * 0.95, dist: Math.max(st.dist * 1.6, st.spacing * 8.8), camYaw: 0, camPitch: 0.06 };
    await shot(`${model}-walk`, stride({}), wide);
    await shot(`${model}-run`, stride({ run: 1, panic: 1 }), wide);
    // A long skirt has to go with the legs under it.
    if (model === 'quiddle') await shot('quiddle-dress', stride({}).map(s => ({ ...s, yaw: 1.2, variant: { ...LOOK, sex: 1, top: 5, topColor: 14, bottom: 3, bottomColor: 14, shoes: 1, hair: 4, eyes: 1, skin: 0 } })), wide);
    // Poses: standing, grazing, looking round, striking, in the air, swimming, struck, dead.
    const poses = [
        { anim: {} },
        { anim: { graze: 1, time: 0.4 } },
        { anim: { lookYaw: 0.9, lookPitch: -0.3, time: 2 } },
        { anim: { attack: 0.3, time: 0.2 } },
        { anim: { attack: 0.7, time: 0.3 } },
        { anim: { air: 1, time: 0.1 } },
        { anim: { swim: 1, time: 0.6, move: 0.5, phase: 1 } },
        { anim: { hurt: 1 }, death: 1 },
    ].map(p => ({ model, yaw: 0.9, ...p, anim: { swim, ...p.anim } }));
    await shot(`${model}-poses`, poses, { ...st, spacing: st.spacing * 1.05, dist: Math.max(st.dist * 1.45, st.spacing * 9.6), camYaw: 0, camPitch: 0.18 });
}

console.log(`\nerrors: ${errors.length}`);
for (const e of errors.slice(0, 10)) console.log('  ', String(e).slice(0, 300));
try { ws.close(); } catch {}
kill();
await sleep(200);
process.exit(errors.length ? 1 : 0);
