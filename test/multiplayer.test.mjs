// The server's side of multiplayer: sessions (who is here, who is the host,
// what is passed on to whom, the journal of changed blocks a newcomer is
// handed), each player's own state file, and what a guest from the network may
// and may not reach while a world is open to it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

process.env.WONDER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ww-mp-'));
process.env.WW_LAN_PORT = '0';                                    // any free port
process.env.WW_BEACON_PORT = String(41000 + (process.pid % 2000));
process.env.WW_ONLINE_AUTH = 'https://online.example.com/';        // where the online token service is, for this run

const { serverReady } = await import('../server/server.js');
const { CHUNK_VOLUME } = await import('../src/scripts/engine/ChunkData.js');
const { port, host } = await serverReady;
const base = `http://${host}:${port}`;

let failures = 0;
function check(name, ok, detail = '') {
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const json = (url, method = 'GET', body) => fetch(url, {
    method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined,
});

/** A client: its socket, everything it has been sent, and a way to wait for a message. */
async function client(url, opts = {}) {
    const ws = new WebSocket(url, opts);
    const got = [], waiting = [];
    ws.on('message', (data, isBinary) => {
        if (isBinary) return;
        const m = JSON.parse(data.toString());
        got.push(m);
        for (let i = waiting.length - 1; i >= 0; i--) if (waiting[i].test(m)) waiting.splice(i, 1)[0].resolve(m);
    });
    await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
    return {
        ws, got,
        send: (m) => ws.send(JSON.stringify(m)),
        next: (type, ms = 2000) => new Promise((resolve, reject) => {
            const test = (m) => m.type === type;
            const have = got.findIndex(test);
            if (have >= 0) return resolve(got.splice(have, 1)[0]);
            const w = { test: (m) => { if (!test(m)) return false; got.splice(got.indexOf(m), 1); return true; }, resolve };
            waiting.push(w);
            setTimeout(() => { const i = waiting.indexOf(w); if (i >= 0) { waiting.splice(i, 1); reject(new Error(`no ${type}`)); } }, ms);
        }),
        none: async (type, ms = 250) => { await sleep(ms); return !got.some(m => m.type === type); },
        close: () => ws.close(),
    };
}

const world = await (await json(`${base}/api/worlds`, 'POST', { name: 'Together', seed: 11 })).json();
const other = await (await json(`${base}/api/worlds`, 'POST', { name: 'Private', seed: 12 })).json();

// ── A session ────────────────────────────────────────────────────────────────
const a = await client(`ws://${host}:${port}`);
a.send({ type: 'mp:join', worldId: world.id, clientId: 'aaa', name: 'Ann', skin: { hair: 2, outfit: 1, evil: 'x', big: 999 } });
const wa = await a.next('mp:welcome');
check('the first to join is the host', wa.id === wa.hostId && wa.players.length === 0);

const b = await client(`ws://${host}:${port}`);
b.send({ type: 'mp:join', worldId: world.id, clientId: 'bbb', name: '   ', skin: { hair: 4 } });
const wb = await b.next('mp:welcome');
check('the second is told who is here, and who the host is',
    wb.hostId === wa.id && wb.players.length === 1 && wb.players[0].name === 'Ann' && wb.id !== wa.id);
check('a look is kept to small whole numbers', JSON.stringify(wb.players[0].skin) === JSON.stringify({ hair: 2, outfit: 1 }));
const joined = await a.next('mp:joined');
check('everyone is told of a newcomer, who has a name whether they gave one or not',
    joined.player.id === wb.id && joined.player.name === `Player ${wb.id}` && joined.player.skin.hair === 4);

a.send({ type: 'mp:state', s: [1, 2, 3, 0.5] });
const st = await b.next('mp:state');
check('where a player is goes to the others', st.id === wa.id && st.s[2] === 3);
check('… and not back to them', await a.none('mp:state'));

b.send({ type: 'mp:block', x: 10, y: 64, z: -3, b: 7 });
b.send({ type: 'mp:block', x: 10, y: 64, z: -3, b: 0 });
b.send({ type: 'mp:block', x: 11, y: 64, z: -3, b: 5 });
b.send({ type: 'mp:block', x: 'no', y: 64, z: -3, b: 5 });
const blk = await a.next('mp:block');
check('a changed block goes to the others', blk.x === 10 && blk.b === 7 && blk.id === wb.id);
await sleep(100);

// Messages between clients.
b.send({ type: 'mp:host', d: { t: 'hit', n: 1 } });
check('a message for the host reaches the host', (await a.next('mp:msg')).d.t === 'hit');
a.send({ type: 'mp:all', d: { t: 'mobs' } });
check('… one for everyone else, everyone else', (await b.next('mp:msg')).from === wa.id);
a.send({ type: 'mp:to', to: wb.id, d: { t: 'drops' } });
check('… and one for one player, that player', (await b.next('mp:msg')).d.t === 'drops');
b.send({ type: 'mp:atmos', a: { time: 0.9 } });
check('only the host sets the time and the weather', await a.none('mp:atmos'));
a.send({ type: 'mp:atmos', a: { time: 0.25 } });
check('… which the others are told', (await b.next('mp:atmos')).a.time === 0.25);

// A newcomer gets the journal: the latest block for each place, once.
const c = await client(`ws://${host}:${port}`);
c.send({ type: 'mp:join', worldId: world.id, clientId: 'ccc', name: 'Cy' });
const wc = await c.next('mp:welcome');
const edits = [];
for (let i = 0; i < wc.edits.length; i += 4) edits.push(wc.edits.slice(i, i + 4).join(','));
check('a newcomer is handed what has been changed, the latest of each place',
    edits.length === 2 && edits.includes('10,64,-3,0') && edits.includes('11,64,-3,5'), edits.join(' | '));
check('… the time and weather, and where everyone is',
    wc.atmos?.time === 0.25 && wc.players.length === 2 && wc.players.find(p => p.id === wa.id)?.state?.[0] === 1);

b.send({ type: 'mp:profile', name: 'Bea', skin: { outfit: 3 } });
check('a change of name or look is passed on', (await c.next('mp:profile')).name === 'Bea');

b.close();
check('a guest leaving is told to the rest', (await a.next('mp:left')).id === wb.id);
check('… and the session goes on', await c.none('mp:closed'));
a.close();
check('the host leaving ends it for everyone', (await c.next('mp:closed')).reason === 'host');

// A new session of the same world starts clean.
const d = await client(`ws://${host}:${port}`);
d.send({ type: 'mp:join', worldId: world.id, clientId: 'ddd' });
const wd = await d.next('mp:welcome');
check('the next session starts with no journal', wd.edits.length === 0 && wd.id === wd.hostId);
const e = await client(`ws://${host}:${port}`);
e.send({ type: 'mp:join', worldId: 'nope', clientId: 'eee' });
check('a world that does not exist cannot be joined', (await e.next('mp:closed')).reason === 'no-world');
e.close();

// ── Two of one name; and being sent away ─────────────────────────────────────
{
    const ws = `ws://${host}:${port}`;
    const seen = async (c, test, ms = 2000) => { for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(20)) { const m = c.got.find(test); if (m) return m; } return null; };
    const n1 = await client(ws);
    n1.send({ type: 'mp:join', worldId: world.id, clientId: 'n1', name: 'Alex', key: 'keyOfAlexOne' });
    const w1 = await n1.next('mp:welcome');
    const n2 = await client(ws);
    n2.send({ type: 'mp:join', worldId: world.id, clientId: 'n2', name: 'alex', key: 'keyOfAlexTwo' });
    const w2 = await n2.next('mp:welcome');
    check('the first of a name has no number, the second is #2', w1.dup === 0 && w2.dup === 2, `${w1.dup} ${w2.dup}`);
    const told = await seen(n1, m => m.type === 'mp:joined' && m.player.id === w2.id);
    check('… which the others are told, with who each player is', told?.player.dup === 2 && told.player.key === 'keyOfAlexTwo' &&
        w2.players.find(q => q.id === w1.id)?.key === 'keyOfAlexOne' && w2.players.find(q => q.id === w1.id)?.dup === 0);
    const n3 = await client(ws);
    n3.send({ type: 'mp:join', worldId: world.id, clientId: 'n3', name: 'ALEX', key: 'not a key!' });
    const w3 = await n3.next('mp:welcome');
    check('the third is #3 — and a key that is not one is not passed on', w3.dup === 3 && (await seen(n1, m => m.type === 'mp:joined' && m.player.id === w3.id))?.player.key === '');
    n2.close();
    await seen(n1, m => m.type === 'mp:left' && m.id === w2.id);
    const n4 = await client(ws);
    n4.send({ type: 'mp:join', worldId: world.id, clientId: 'n4', name: 'Alex' });
    const w4 = await n4.next('mp:welcome');
    check('a number that has come free is given again; nobody else\'s changes', w4.dup === 2 && w4.players.find(q => q.id === w3.id)?.dup === 3, String(w4.dup));
    n3.send({ type: 'mp:profile', name: 'Bo', skin: {} });
    const renamed = await seen(n1, m => m.type === 'mp:profile' && m.id === w3.id);
    check('a new name that nobody has loses the number', renamed?.name === 'Bo' && renamed.dup === 0 && (await seen(n3, m => m.type === 'mp:you'))?.dup === 0);

    n1.send({ type: 'mp:kick', id: w3.id });
    check('only the host can send a player away', await n3.none('mp:closed', 300));
    d.send({ type: 'mp:kick', id: w1.id });
    check('the host sends a player away: they are told why', (await n1.next('mp:closed')).reason === 'kicked');
    check('… and the others that they have gone', !!(await seen(n3, m => m.type === 'mp:left' && m.id === w1.id)));
    const back = await client(ws);
    back.send({ type: 'mp:join', worldId: world.id, clientId: 'another-machine', name: 'Somebody Else', key: 'keyOfAlexOne' });
    check('… and whoever they are, by whatever name, they are not let back in', (await back.next('mp:closed')).reason === 'kicked');
    d.send({ type: 'mp:kick', id: wd.id });
    check('the host cannot send themselves away', await d.none('mp:closed', 300));
    for (const c of [n3, n4, back]) c.close();
    await sleep(200);
    for (const c of [d]) c.got.length = 0;
}

// ── What went wrong ──────────────────────────────────────────────────────────
{
    await json(`${base}/api/reports`, 'DELETE');
    check('there are no reports to begin with', (await (await json(`${base}/api/reports`)).json()).length === 0);
    await json(`${base}/api/reports`, 'POST', { kind: 'error', message: 'x is not defined', stack: 'at main.js:1:1', where: 'in the menus' });
    await json(`${base}/api/reports`, 'POST', { kind: 'error', message: 'x is not defined', stack: 'at main.js:1:1', where: 'in a world' });
    await json(`${base}/api/reports`, 'POST', { kind: 'nonsense', message: 'm'.repeat(5000), stack: { not: 'text' }, version: 9 });
    const kept = await (await json(`${base}/api/reports`)).json();
    check('a report is kept; the same again is counted, not repeated', kept.length === 2 && kept[1].count === 2 && kept[1].where === 'in a world' && typeof kept[1].version === 'string', JSON.stringify(kept).slice(0, 200));
    check('… and one that is the wrong shape is cut to shape', kept[0].kind === 'error' && kept[0].message.length === 600 && typeof kept[0].stack === 'string');
    for (let i = 0; i < 70; i++) await json(`${base}/api/reports`, 'POST', { message: 'error ' + i });
    check('only the latest are kept, newest first', (await (await json(`${base}/api/reports`)).json()).length === 60 && (await (await json(`${base}/api/reports`)).json())[0].message === 'error 69');
    await json(`${base}/api/reports`, 'DELETE');
    check('… until they are cleared', (await (await json(`${base}/api/reports`)).json()).length === 0);
}

// ── Each player's own state ──────────────────────────────────────────────────
await json(`${base}/api/worlds/${world.id}/player-state`, 'PUT', { position: { x: 1, y: 70, z: 1 }, health: 80 });
await json(`${base}/api/worlds/${world.id}/player-state?player=guest-1`, 'PUT', { position: { x: 50, y: 70, z: 50 }, health: 20 });
await json(`${base}/api/worlds/${world.id}/player-state?player=../../evil`, 'PUT', { health: 1 });
const own = await (await json(`${base}/api/worlds/${world.id}/player-state`)).json();
const guest = await (await json(`${base}/api/worlds/${world.id}/player-state?player=guest-1`)).json();
const meta = await (await json(`${base}/api/worlds/${world.id}`)).json();
check('the owner and a guest each have their own state', own.health === 80 && guest.health === 20);
check('… and the world remembers where its owner was, not a guest', meta.playerPos?.x === 1);
check('a player id cannot name a file outside the world',
    fs.existsSync(path.join(process.env.WONDER_DATA_DIR, 'user', 'worlds', world.id, 'players', '______evil.json')) &&
    !fs.existsSync(path.join(process.env.WONDER_DATA_DIR, 'user', 'evil.json')));

// ── On the network ───────────────────────────────────────────────────────────
check('nothing is open to the network to begin with', (await (await json(`${base}/api/lan/status`)).json()).open === false);
const opened = await (await json(`${base}/api/lan/open`, 'POST', { worldId: world.id })).json();
check('opening a world starts a listener for it', opened.open && opened.port > 0 && opened.worldId === world.id);
const net = `http://127.0.0.1:${opened.port}`;
const status = async (url, method = 'GET', body) => (await json(url, method, body)).status;

check('a guest gets the game itself', await status(`${net}/game.html`) === 200 && await status(`${net}/src/main.js`) === 200 &&
    await status(`${net}/data/sounds/ui/click.ogg`) === 200 && await status(`${net}/api/data/manifest`) === 200);
const info = await (await json(`${net}/api/lan/info`)).json();
check('… and is told it is a guest, and of which world', info.guest === true && info.world?.id === world.id);
check('the player\'s own page is told it is not', (await (await json(`${base}/api/lan/info`)).json()).guest === false);
check('a guest cannot list worlds, make one or delete one',
    await status(`${net}/api/worlds`) === 403 && await status(`${net}/api/worlds`, 'POST', { name: 'x' }) === 403 &&
    await status(`${net}/api/worlds/${world.id}`, 'DELETE') === 403);
check('… or reach another world', await status(`${net}/api/worlds/${other.id}`) === 403 &&
    await status(`${net}/api/worlds/${other.id}/player-state?player=g`) === 403);
check('… or the owner\'s state, settings, or saved files',
    await status(`${net}/api/worlds/${world.id}/player-state`) === 403 &&
    await status(`${net}/api/settings`, 'PUT', { fov: 1 }) === 403 &&
    await status(`${net}/user/worlds/${world.id}/world.json`) === 403 &&
    await status(`${net}/src/../user/settings.json`) === 403 && await status(`${net}/src/%2e%2e/package.json`) === 403 &&
    await status(`${net}/package.json`) === 403 && await status(`${net}/server/server.js`) === 403);
check('… or open or close the network itself',
    await status(`${net}/api/lan/close`, 'POST') === 403 && await status(`${net}/api/lan/open`, 'POST', { worldId: other.id }) === 403);
check('a guest\'s settings are their own: they are given none',
    JSON.stringify(await (await json(`${net}/api/settings`)).json()) === '{}');
check('a guest has their own state in the world that is open',
    await status(`${net}/api/worlds/${world.id}/player-state?player=g1`, 'PUT', { health: 5 }) === 200 &&
    (await (await json(`${net}/api/worlds/${world.id}/player-state?player=g1`)).json()).health === 5);

const g = await client(`ws://127.0.0.1:${opened.port}`);
g.send({ type: 'mp:join', worldId: other.id, clientId: 'g1' });
check('a guest\'s socket cannot join another world', await g.none('mp:welcome', 300));
g.send({ type: 'getManifest', worldId: other.id });
check('… or read its chunks', await g.none('manifest', 300));
g.send({ type: 'mp:join', worldId: world.id, clientId: 'g1', name: 'Guest' });
const wg = await g.next('mp:welcome');
check('… but joins the one that is open', wg.hostId === wd.id);
check('a socket from another site is turned away', await client(`ws://127.0.0.1:${opened.port}`, { origin: 'http://evil.example' }).then(() => false, () => true));
const counted = await (await json(`${base}/api/lan/status`)).json();
check('the status counts the players — and how many came in from the network', counted.players === 2 && counted.guests === 1, JSON.stringify(counted));
check('a guest cannot read or clear what went wrong on the host\'s machine, nor reach its mobs',
    await status(`${net}/api/reports`) === 403 && await status(`${net}/api/reports`, 'DELETE') === 403 && await status(`${net}/api/worlds/${world.id}/mobs`) === 403);
{
    // The owner keeps them — a Quiddle's look whole: all 54 of its choices (it kept 24 till 2026-11-27).
    const look = Object.fromEntries(Array.from({ length: 54 }, (_, i) => [`choice${i}`, i % 9]));
    await json(`${base}/api/worlds/${world.id}/mobs`, 'PUT', [['quiddle', 1, 64, 2, 0, 20, look]]);
    const back = await (await json(`${base}/api/worlds/${world.id}/mobs`)).json();
    check('the world\'s mobs are kept with every choice of their looks', back.length === 1 && JSON.stringify(back[0][6]) === JSON.stringify(look), `${Object.keys(back[0]?.[6] ?? {}).length} choices`);
}

await json(`${base}/api/lan/close`, 'POST');
check('closing sends the guests away', (await g.next('mp:closed')).reason === 'closed');
check('… and leaves the host playing', await d.none('mp:closed', 300));
check('… and the listener is gone', await fetch(`${net}/game.html`).then(() => false, () => true));

// The network closes by itself when the world's last player has gone.
const again = await (await json(`${base}/api/lan/open`, 'POST', { worldId: world.id })).json();
d.close();
await sleep(400);
// Not at once: a guest told the game is over still has their place in it to save.
const lingering = await status(`http://127.0.0.1:${again.port}/api/worlds/${world.id}/player-state?player=g1`, 'PUT', { health: 3 });
await sleep(1800);
const after = await (await json(`${base}/api/lan/status`)).json();
check('when the last player leaves, a guest can still save where they were', lingering === 200);
check('… and then the world closes to the network', again.open === true && after.open === false, JSON.stringify({ again, after }));

// ── Online: what this server has to do with it ───────────────────────────────
// (Online play goes through Ably; test/online.test.mjs is the test of that.)
const conf = await (await json(`${base}/api/online/config`)).json();
check('the page is told where the online token service is', conf.auth === 'https://online.example.com' && typeof conf.version === 'string', JSON.stringify(conf));
// As shipped: where the game's token service is, or nowhere (and then the game has no online play).
const shipped = JSON.parse(fs.readFileSync(new URL('../data/online.json', import.meta.url), 'utf8')).auth;
check('… which, as shipped, is an https address or nothing — and never a key',
    (shipped === '' || /^https:\/\/[A-Za-z0-9.-]+(\/[A-Za-z0-9._~\/-]*)?$/.test(shipped)) &&
    !/[\w-]+\.[\w-]+:[\w-]{20,}/.test(fs.readFileSync(new URL('../data/online.json', import.meta.url), 'utf8')),      // (the shape of an Ably key)
    shipped);
// The game's own secret is sent there: only over https, or to this machine.
const authFor = async (value) => {
    if (value === undefined) delete process.env.WW_ONLINE_AUTH; else process.env.WW_ONLINE_AUTH = value;
    return (await (await json(`${base}/api/online/config`)).json()).auth;
};
const refused = [];
for (const bad of ['http://online.example.com', 'ws://online.example.com', 'https://user:pw@online.example.com',
    'javascript:alert(1)', '//online.example.com', 'https://online.example.com?x=1', 'https://online.example.com/a b', 'http://127.0.0.1.evil.example:2567', 'not a url']) {
    if (await authFor(bad) !== '') refused.push(bad);
}
check('an address that is not https (or this machine) is no address at all', refused.length === 0, refused.join(' | '));
check('… a developer\'s own on this machine is, and so is one at a path',
    await authFor('http://127.0.0.1:8787') === 'http://127.0.0.1:8787' && await authFor('http://localhost:8787/') === 'http://localhost:8787' &&
    await authFor('https://example.workers.dev/online') === 'https://example.workers.dev/online');

// With no Ably key this server is no token service …
check('without an Ably key this server signs nothing: the page is sent to the service that was shipped',
    await authFor(undefined) === shipped && (await json(`${base}/api/online/auth/host`, 'POST', { device: 'd'.repeat(30), slot: 0 })).status === 404);
// … and with one (a developer's machine) it is: the code that is deployed, at an address of its own.
const ABLY_KEY = 'aBcDeF.GhIjKl:' + 'k'.repeat(44);
process.env.WW_ABLY_KEY = ABLY_KEY;
const devConf = await (await json(`${base}/api/online/config`)).json();
const minted = await json(`${base}/api/online/auth/host`, 'POST', { device: 'd'.repeat(30), slot: 0 });
const mintedBody = await minted.json();
check('with an Ably key in its environment, a developer\'s server is the token service',
    devConf.auth === `${base}/api/online/auth` && minted.status === 200 && /^[A-Z2-9]{8}$/.test(mintedBody.code) && mintedBody.tokenRequest.keyName === 'aBcDeF.GhIjKl');
check('… and the key itself goes nowhere: not in an answer, not in the page\'s configuration',
    !JSON.stringify(mintedBody).includes('kkkkkkkk') && !JSON.stringify(devConf).includes('kkkkkkkk') &&
    !(await (await json(`${base}/api/settings`)).text()).includes('kkkkkkkk'));

// Blocks changed in chunks the owner's game never loaded are kept with the world until it does.
const pend = `${base}/api/worlds/${world.id}/pending-edits`;
check('a world has no changes waiting to begin with', JSON.stringify(await (await json(pend)).json()) === '{}');
await json(pend, 'PUT', {
    '3,-2': [[5, 7], [CHUNK_VOLUME - 1, 0], [CHUNK_VOLUME, 1], [-1, 1], [2.5, 1], [9, 70000], ['x', 1], [11, 3, 'extra']],
    'not a chunk': [[1, 1]], '4,4': 'nonsense', '5,5': [], '../../evil': [[1, 1]],
});
const kept = await (await json(pend)).json();
check('changes are kept by chunk, and only what could be a block in one',
    JSON.stringify(kept) === JSON.stringify({ '3,-2': [[5, 7], [CHUNK_VOLUME - 1, 0], [11, 3]] }), JSON.stringify(kept));
check('… beside the world\'s other files, so they are copied and deleted with it',
    fs.existsSync(path.join(process.env.WONDER_DATA_DIR, 'user', 'worlds', world.id, 'pending-edits.json')));
await json(pend, 'PUT', {});
check('what is sent replaces what was kept; nothing waiting is no file at all',
    JSON.stringify(await (await json(pend)).json()) === '{}' &&
    !fs.existsSync(path.join(process.env.WONDER_DATA_DIR, 'user', 'worlds', world.id, 'pending-edits.json')));
check('a world that does not exist keeps nothing', (await json(`${base}/api/worlds/nope/pending-edits`, 'PUT', { '0,0': [[1, 1]] })).status === 404);

// A guest from the network has no business with any of it.
const openedAgain = await (await json(`${base}/api/lan/open`, 'POST', { worldId: world.id })).json();
const lanBase = `http://127.0.0.1:${openedAgain.port}`;
await json(`${base}/api/settings`, 'PUT', { onlineCredential: 'the-owners-own' });
check('a guest from the network cannot reach the owner\'s online identity, have tokens signed, or reach the changes kept for the world',
    (await json(`${lanBase}/api/online/auth/host`, 'POST', { device: 'd'.repeat(30), slot: 0 })).status === 403 &&
    (await json(`${lanBase}/api/online/auth/token`, 'POST', { code: mintedBody.code, device: 'd'.repeat(30), slot: 0 })).status === 403 &&
    (await (await json(`${lanBase}/api/online/config`)).json()).auth === '' &&       // … nor go online from the host's copy of the game
    (await json(`${lanBase}/api/worlds/${world.id}/pending-edits`)).status === 403 &&
    (await json(`${lanBase}/api/worlds/${world.id}/pending-edits`, 'PUT', { '0,0': [[1, 1]] })).status === 403 &&
    !JSON.stringify(await (await json(`${lanBase}/api/settings`)).json()).includes('the-owners-own') &&
    (await json(`${lanBase}/user/settings.json`)).status === 403 &&
    (await json(`${lanBase}/online/auth.js`)).status === 403 &&
    (await json(`${lanBase}/online/server.mjs`)).status === 403);
delete process.env.WW_ABLY_KEY;
await json(`${base}/api/lan/close`, 'POST');

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
await sleep(150);
process.exit(failures === 0 ? 0 : 1);
