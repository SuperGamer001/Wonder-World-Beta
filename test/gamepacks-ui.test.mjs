// GamePacks in the real page (headless, no pointer lock): the GamePacks
// screen; a pack chosen for a new world, laid down when it is played and gone
// when it is left; and a guest from the network, told of the host's packs,
// saying no — and then yes, downloading them before the world begins.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const BROWSERS = [
    process.env.BROWSER,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const BROWSER = BROWSERS.find(p => { try { return fs.existsSync(p); } catch { return false; } });
if (!BROWSER) { console.error('No Chromium-family browser found. Set BROWSER=<path>.'); process.exit(2); }

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.WONDER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ww-packs-ui-'));
process.env.WW_LAN_PORT = '0';
process.env.WW_BEACON_PORT = String(45000 + (process.pid % 2000));
process.env.WW_RELEASE_NOTES = 'none';
process.env.WW_SPLASH = '0';                  // no "Press any button to Play" first: straight to the title

// A pack: a new block and item with pictures of their own, and the stone repainted.
const PACKS = path.join(process.env.WONDER_DATA_DIR, 'user', 'gamepacks');
const write = (rel, data) => { const f = path.join(PACKS, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
const png = fs.readFileSync(path.join(ROOT, 'data', 'textures', 'blocks', 'Dirt.png'));
write('Ruby Pack/pack.json', JSON.stringify({ name: 'Ruby Pack', version: '1.0', author: 'Tess', description: 'Rubies, and red stone.' }));
write('Ruby Pack/blocks/ruby_ore.json', JSON.stringify({ id: 3000, name: 'RUBY_ORE', terrainType: 'mesh', texture: 'Ruby_Ore.png', hardness: 3, requiresTool: 'pickaxe', drops: 'ruby' }));
write('Ruby Pack/items/ruby.json', JSON.stringify({ id: 'ruby', name: 'Ruby', type: 'material', icon: 'data/textures/items/ruby.png' }));
write('Ruby Pack/textures/blocks/Ruby_Ore.png', png);
write('Ruby Pack/textures/items/ruby.png', png);
write('Ruby Pack/textures/blocks/Stone.png', Buffer.concat([png, Buffer.from('red')]));

const server = await import('../server/server.js');
const { port, host } = await server.serverReady;
const base = `http://${host}:${port}`;

const DBG = 9930 + (process.pid % 30);
const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'ww-uiprof-'));
const br = spawn(BROWSER, [
    '--headless=new', '--no-sandbox', '--enable-unsafe-swiftshader',
    '--use-angle=swiftshader', `--remote-debugging-port=${DBG}`,
    `--user-data-dir=${prof}`, '--window-size=1600,900', 'about:blank',
], { stdio: 'ignore' });
const kill = () => { try { br.kill('SIGKILL'); } catch {} };
process.on('exit', kill);
process.on('uncaughtException', e => { console.error(e); kill(); process.exit(1); });
process.on('unhandledRejection', e => { console.error(e); kill(); process.exit(1); });

const sleep = ms => new Promise(r => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 60 && !wsUrl; i++) {
    try { wsUrl = (await (await fetch(`http://127.0.0.1:${DBG}/json/list`)).json()).find(t => t.type === 'page')?.webSocketDebuggerUrl ?? null; } catch { /* not up */ }
    if (!wsUrl) await sleep(250);
}
if (!wsUrl) { console.error('browser debugger unreachable'); kill(); process.exit(1); }
const ws = new WebSocket(wsUrl);
ws.setMaxListeners(0);
await new Promise(r => ws.once('open', r));
let id = 0;
const pend = new Map();
const thrown = [];
ws.on('message', raw => {
    const m = JSON.parse(raw.toString());
    if (m.id != null) { const p = pend.get(m.id); if (p) { pend.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); } }
    if (m.method === 'Runtime.exceptionThrown') thrown.push(m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text);
});
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
};
await send('Runtime.enable');
await send('Page.enable');

let fails = 0;
const ck = (n, ok, d = '') => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  — ' + d : ''}`); };
const up = (id) => ev(`(() => { const e = document.getElementById('${id}'); return !!e && !e.classList.contains('hidden'); })()`);
const press = (sel) => ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`);
const text = (id) => ev(`document.getElementById('${id}')?.textContent.replace(/\\s+/g, ' ').trim() ?? ''`);
const until = async (test, ms = 8000) => { for (const t0 = Date.now(); Date.now() - t0 < ms; ) { if (await test().catch(() => false)) return true; await sleep(150); } return false; };
const api = (url, method = 'GET', body) => fetch(`${base}${url}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });

await api('/api/profiles', 'POST', { name: 'Tester' });
await api('/api/settings', 'PUT', { playerName: 'Tester' });
await send('Page.navigate', { url: `${base}/game.html` });
ck('the game comes up', await until(() => up('TitleScreen'), 40000));

// ── Settings → Game → GamePacks ──────────────────────────────────────────────
await ev(`window.__wwMenuWorld?.(false); 1`);
await ev(`openGamePacks(); 1`);
ck('the GamePacks screen lists this computer\'s packs, with what each holds', await until(async () => /Ruby Pack/.test(await text('packsList')) && /1 block/.test(await text('packsList')) && /1 item/.test(await text('packsList'))),
    (await text('packsList')).slice(0, 200));
await press('#packsCloseBtn');

// ── A new world, played with it ──────────────────────────────────────────────
await press('#startButton');
await until(() => up('WorldListScreen'), 15000);
await press('#createWorldBtn');
ck('New World offers the packs to choose from', await until(async () => /Ruby Pack/.test(await text('newWorldPacks'))));
await ev(`(() => { const b = [...document.querySelectorAll('#newWorldPacks .packRow')].find(r => /Ruby Pack/.test(r.textContent)).querySelector('input'); b.checked = true; b.dispatchEvent(new Event('change')); })(); 1`);
await ev(`document.getElementById('newWorldName').value = 'Rubies'; document.getElementById('newWorldType').value = 'flat'; 1`);
await press('#createWorldConfirmBtn');
ck('… and the world is played with it: its block and item, and its stone', await until(() => ev(`!!window.__wwPacks?.active && gameStarted && mergedGamePackData.blocks.some(b => b.name === 'RUBY_ORE') && mergedGamePackData.items.some(i => i.id === 'ruby') && window.__wwAsset('data/textures/blocks/Stone.png').includes('/api/gamepacks/')`), 20000));
const worlds = await (await api('/api/worlds')).json();
const rubies = worlds.find(w => w.name === 'Rubies');
ck('… which it keeps', JSON.stringify(rubies?.packs) === '["Ruby Pack"]');
ck('the loading card says which', /GamePacks: Ruby Pack/.test(await text('packName')));
ck('an item a pack added has its picture', (await ev(`itemTextureSrc('ruby')`)).includes('/api/gamepacks/Ruby%20Pack/file/textures/items/ruby.png'));
await sleep(1500);
await ev(`leaveWorld(); 1`);
ck('left, the game is as it was', await until(() => ev(`!window.__wwPacks.active && !mergedGamePackData.blocks.some(b => b.name === 'RUBY_ORE') && window.__wwAsset('data/textures/blocks/Stone.png') === 'data/textures/blocks/Stone.png'`)));

// A world whose pack has gone from this computer: asked about.
const lost = await (await api('/api/worlds', 'POST', { name: 'Lost', seed: 3, worldType: 'flat', packs: ['Ruby Pack'] })).json();
fs.renameSync(path.join(PACKS, 'Ruby Pack'), path.join(PACKS, '..', 'aside'));
await sleep(2200);              // the server looks at a pack's folder again every couple of seconds
await ev(`startWorld(${JSON.stringify({ ...lost, packs: ['Ruby Pack'] })}); 1`);
ck('a world whose pack is not here any more: asked whether to play without it', await until(async () => await up('PackPrompt') && /not have: Ruby Pack/.test(await text('packPromptMessage'))));
await press('#packPromptNoBtn');
ck('… and not played, told no', await until(async () => !(await up('PackPrompt'))) && !(await ev('gameStarted')));
fs.renameSync(path.join(PACKS, '..', 'aside'), path.join(PACKS, 'Ruby Pack'));
await sleep(2200);

// ── A guest from the network ─────────────────────────────────────────────────
const lan = await (await api('/api/lan/open', 'POST', { worldId: rubies.id })).json();
const guestPage = `http://127.0.0.1:${lan.port}/game.html`;
async function asGuest() {
    await send('Page.navigate', { url: guestPage });
    // A guest says who they are first (they came with no name here).
    if (await until(() => up('NameScreen'), 30000)) {
        if (!(await up('nameEntry'))) await press('#nameNewBtn');
        await ev(`(() => { const i = document.getElementById('nameInput'); i.value = 'Gus'; i.dispatchEvent(new Event('input')); document.getElementById('nameDoneBtn').click(); })(); 1`);
    }
}
await asGuest();
ck('a guest is told the host\'s world is played with GamePacks: which, and how much there is to download',
    await until(async () => await up('PackPrompt') && /Ruby Pack/.test(await text('packPromptList')) && /To download from the host: .*KB/.test(await text('packPromptNote')), 30000),
    `${await text('packPromptMessage')} | ${await text('packPromptNote')}`);
ck('… before anything is downloaded, or the world begun', !(await ev('gameStarted')) && !(await ev('!!window.__wwPacks.active')));
await press('#packPromptNoBtn');
ck('saying no, they do not join, and are told why', await until(async () => await up('GuestOverScreen') && /GamePacks/.test(await text('guestOverText'))) && !(await ev('gameStarted')));

await asGuest();
await until(() => up('PackPrompt'), 30000);
await press('#packPromptYesBtn');
ck('saying yes, the packs are downloaded from the host and the world begins with them',
    await until(() => ev(`!!window.__wwPacks?.active && gameStarted && window.__wwAsset('data/textures/blocks/Stone.png').startsWith('blob:') && mergedGamePackData.blocks.some(b => b.name === 'RUBY_ORE')`), 30000));
await ev(`leaveWorld(); 1`).catch(() => {});
await api('/api/lan/close', 'POST');

ck('nothing went wrong on the page', thrown.length === 0, thrown.slice(0, 3).join(' | '));
console.log(fails === 0 ? '\nALL PASS' : `\n${fails} FAILURE(S)`);
kill();
await sleep(200);
process.exit(fails === 0 ? 0 : 1);
