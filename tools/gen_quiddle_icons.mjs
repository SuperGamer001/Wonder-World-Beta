// The pictures on the Character screen of every choice that is a shape — each
// head of hair, hat, nose, coat, pair of shoes … — rendered by the game's own
// renderer on the real GPU (tools/quiddle_icons.html) and written as one sheet
// a choice (data/textures/UI/quiddle/<key>.png, ICON_COLS to a row, ICON_CELL
// square). The face's own parts (eyes, brows, mouths …) are drawn by the screen
// itself, in the look's colours.
//
//   node tools/gen_quiddle_icons.mjs [--only hair,hat]        (npm run quiddleicons)
//
// Run it after the shapes or textures change (npm run mobtex), or the pictures
// show them as they were. BROWSER=<path> picks the browser.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { ICONS, ICON_COLS, QUIDDLE_LOOKS } from '../src/scripts/engine/QuiddleLooks.js';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'textures', 'UI', 'quiddle');
fs.mkdirSync(OUT, { recursive: true });
const ONLY = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : null;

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

process.env.WONDER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ww-icons-'));
const { serverReady } = await import('../server/server.js');
const { port, host } = await serverReady;
const DBG_PORT = 9500 + (process.pid % 200);
const browser = spawn(BROWSER, [
    '--headless=new', '--enable-gpu', '--ignore-gpu-blocklist',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    `--remote-debugging-port=${DBG_PORT}`,
    `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'ww-icons-browser-'))}`,
    '--window-size=600,600', 'about:blank',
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
const pending = new Map(), errors = [];
ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id != null) {
        const p = pending.get(m.id);
        if (p) { pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
    } else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push((m.params.args ?? []).map(a => a.value ?? a.description).join(' '));
});
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++msgId; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
};
await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url: `http://${host}:${port}/tools/quiddle_icons.html` });
for (let i = 0; i < 120; i++) {
    await sleep(250);
    if (await evalJs('window.iconsReady === true').catch(() => false)) break;
}
for (const key of Object.keys(ICONS)) {
    if (ONLY && !ONLY.includes(key)) continue;
    const url = await evalJs(`window.sheet(${JSON.stringify(key)}, ${QUIDDLE_LOOKS[key]}, ${ICON_COLS})`);
    const file = path.join(OUT, `${key}.png`);
    fs.writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
    console.log(`${key.padEnd(10)} ${String(QUIDDLE_LOOKS[key]).padStart(3)} → ${path.relative(process.cwd(), file)}`);
}
console.log(`errors: ${errors.length}`);
for (const e of errors.slice(0, 10)) console.log('  ', String(e).slice(0, 300));
try { ws.close(); } catch {}
kill();
await sleep(200);
process.exit(errors.length ? 1 : 0);
