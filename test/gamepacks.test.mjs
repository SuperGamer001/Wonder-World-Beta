// GamePacks: what a pack may hold and how packs are laid over the game
// (engine/GamePackData.js); this machine's packs on the server (server/
// gamepacks.js) — found, checked, served, imported from a .zip, deleted, and
// kept from a guest of the network except for the open world's own; and a
// guest of an online game downloading the host's packs through the room
// (GamePacks.js, OnlineSession.js), through a stand-in for Ably.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { resolveObjectURL } from 'node:buffer';
import { fileURLToPath } from 'node:url';

import {
    cleanDefinition, cleanDefinitions, mergePacks, packsKey, packPathOk, normalizeAssetPath, cleanPackList, cleanPackId, PACK_LIMITS,
} from '../src/scripts/engine/GamePackData.js';
import { assetUrl, hasAsset, setAssetOverrides } from '../src/scripts/engine/Assets.js';
import { contentHash, cleanOffer } from '../src/scripts/engine/net/OnlineProtocol.js';

let failures = 0;
function check(name, ok, detail = '') {
    if (!ok) failures++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const failure = (p) => p.then(() => null, (e) => e);

// ── What a pack may hold ──────────────────────────────────────────────────────

{
    check('a pack holds pictures, sounds and definitions, laid out as the game\'s data is',
        ['textures/blocks/Ruby.png', 'textures/entities/zebra_1.png', 'textures/entities/layers.json', 'sounds/blocks/stone_step_1.ogg',
         'sounds/music/My Song.mp3', 'blocks/ruby.json', 'items/ruby.json', 'pack.json', 'gamepack.json'].every(packPathOk));
    check('… and nothing a browser would run, nor anything outside itself',
        !['textures/x.svg', 'textures/x.html', 'textures/x.js', 'sounds/a.ogg.exe', '../textures/a.png', 'textures/../../a.png',
          'textures/blocks/../a.png', '/textures/a.png', 'scripts/a.js', 'blocks/sub/a.json', 'textures/.../a.png', 'readme.txt'].some(packPathOk));

    const bad = cleanDefinition('blocks', { id: 70000, name: 'X' });
    const named = cleanDefinition('blocks', { id: 5, name: 'not upper' });
    const ok = cleanDefinition('blocks', { id: 2000, name: 'RUBY_ORE', texture: '../../../../user/settings.json', textures: { top: 'Ruby.png', side: '../../../etc' } });
    check('a definition is checked: a key of the right shape, and texture paths that stay among the game\'s textures',
        !!bad.why && !!named.why && ok.def && ok.def.texture === undefined && ok.def.textures.top === 'Ruby.png' && ok.def.textures.side === undefined);
    const icon = cleanDefinition('items', { id: 'gem', icon: 'https://example.com/track.png' });
    const icon2 = cleanDefinition('items', { id: 'gem2', icon: 'data/textures/items/gem2.png' });
    check('an item\'s icon is one of the game\'s files, never somewhere else', icon.def && icon.def.icon === undefined && icon2.def.icon === 'data/textures/items/gem2.png');
    const sneaky = cleanDefinition('items', JSON.parse('{"id":"x","__proto__":{"polluted":true},"stats":{"constructor":{"prototype":{"bad":1}}}}'));
    check('… and nothing in one reaches an object\'s prototype', sneaky.def && !('polluted' in {}) && Object.getPrototypeOf(sneaky.def) === Object.prototype &&
        !Object.prototype.hasOwnProperty.call(sneaky.def, '__proto__') && sneaky.def.stats && !Object.prototype.hasOwnProperty.call(sneaky.def.stats, 'constructor'));
    check('a huge definition is refused', !!cleanDefinition('items', { id: 'big', text: 'x'.repeat(PACK_LIMITS.DEF_BYTES) }).why);
    const { defs, problems } = cleanDefinitions({ blocks: [{ id: 1, hardness: 2 }, { id: 'one' }, null], items: 'not a list' });
    check('a pack\'s definitions: the good kept, the rest said', defs.blocks.length === 1 && problems.length === 2 && defs.items.length === 0);
    check('pack ids and lists', cleanPackId('  My Pack!! ') === 'My Pack' && cleanPackId('../..') === '' && cleanPackList(['A', 'A', 'b c', 7, '../x']).join('|') === 'A|b c');
    check('a path to one of the game\'s files, normalised', normalizeAssetPath('./data/textures/blocks/../items/a.png') === 'data/textures/items/a.png' &&
        normalizeAssetPath('/data/x.png') === 'data/x.png' && normalizeAssetPath('../../x') === null && normalizeAssetPath('blob:http://x/1') === null &&
        normalizeAssetPath('data/sounds/a%20b.ogg') === 'data/sounds/a b.ogg');
}

// ── Laying packs over the game ────────────────────────────────────────────────

{
    const base = {
        blocks: [{ id: 1, name: 'GRASS', hardness: 1, textures: { top: 'Grass.png' } }, { id: 3, name: 'STONE', hardness: 3 }],
        items: [{ id: 'stone', name: 'Stone' }, { id: 'stick', name: 'Stick' }],
        recipes: [{ id: 'r1', result: 'stick' }, { id: 'r2', result: 'stone' }],
        biomes: [{ name: 'PLAINS' }], entities: [{ id: 'cow', health: 10 }], terrain: [],
    };
    const high = { id: 'High', hash: 'a'.repeat(32), defs: { blocks: [{ id: 3, hardness: 9 }], items: [{ id: 'stone', name: 'Hard Stone' }], recipes: [], biomes: [], entities: [], terrain: [] } };
    const low = { id: 'Low', hash: 'b'.repeat(32), defs: {
        blocks: [{ id: 3, hardness: 5, color: [1, 0, 0] }, { id: 2000, name: 'RUBY_ORE', hardness: 4 }, { id: 2001, hardness: 1 }, { id: 1, remove: true }],
        items: [{ id: 'ruby', name: 'Ruby' }, { id: 'stick', name: 'Wand', replace: true }],
        recipes: [{ id: 'r2', remove: true }], biomes: [], entities: [{ id: 'zebra', model: 'cow', skin: 'zebra', health: 8 }], terrain: [],
    } };
    const { defs, changed } = mergePacks(base, [high, low]);
    const stone = defs.blocks.find(b => b.id === 3);
    check('a pack changes only what it names of one of the game\'s, and the first pack in the list has the last word',
        stone.hardness === 9 && stone.name === 'STONE' && JSON.stringify(stone.color) === '[1,0,0]' && defs.items.find(i => i.id === 'stone').name === 'Hard Stone');
    check('… adds what is new, if it is whole (a block needs its name)', !!defs.blocks.find(b => b.id === 2000) && !defs.blocks.find(b => b.id === 2001) &&
        !!defs.items.find(i => i.id === 'ruby') && !!defs.entities.find(e => e.id === 'zebra'));
    check('… replaces a whole definition when it says so, and takes away anything but a block', defs.items.find(i => i.id === 'stick').name === 'Wand' &&
        !defs.recipes.find(r => r.id === 'r2') && !!defs.blocks.find(b => b.id === 1) && !('remove' in (defs.blocks.find(b => b.id === 2000) ?? {})));
    check('… keeps the game\'s order, new things after', defs.blocks.map(b => b.id).join() === '1,3,2000');
    check('… and says what it changed', changed.blocks.has(3) && changed.blocks.has(2000) && !changed.blocks.has(1) && changed.recipes.has('r2'));
    check('the game itself is not changed', base.blocks[1].hardness === 3 && base.recipes.length === 2 && base.items[1].name === 'Stick');
    check('what a world is made of changes with a pack that adds a block, and not with one that only changes how one looks',
        contentHash(defs) !== contentHash(base) && contentHash(mergePacks(base, [high]).defs) === contentHash(base));
    check('which packs, in which order, at which version', packsKey([high, low]) !== packsKey([low, high]) && packsKey([]) === '' &&
        /^[0-9a-f]{28}$/.test(packsKey([high])) && packsKey([high]) !== packsKey([{ ...high, hash: 'c'.repeat(32) }]));

    setAssetOverrides({ 'data/textures/blocks/Grass.png': 'blob:x/1' });
    check('a pack\'s file stands in for the game\'s, however the game names it', assetUrl('data/textures/blocks/Grass.png') === 'blob:x/1' &&
        assetUrl('./data/textures/blocks/Grass.png') === 'blob:x/1' && assetUrl('data/textures/blocks/Stone.png') === 'data/textures/blocks/Stone.png' &&
        hasAsset('data/textures/items/../blocks/Grass.png') && !hasAsset('data/textures/blocks/Stone.png'));
    setAssetOverrides(null);
    check('… and with none, a path is what it was', assetUrl('data/textures/blocks/Grass.png') === 'data/textures/blocks/Grass.png');

    check('an offer is cleaned', cleanOffer({ key: 'a'.repeat(28), index: { h: 'b'.repeat(64), s: 100 }, packs: [{ id: 'P', name: 'P\u0000ack' }], zsize: 5 })?.packs[0].name === 'P ack' &&
        cleanOffer({ key: 'x', index: { h: 'b'.repeat(64), s: 1 }, packs: [{}] }) === null && cleanOffer({ key: 'a'.repeat(28), index: { h: 'b'.repeat(64), s: 1 }, packs: [] }) === null);
}

// ── This machine's packs ──────────────────────────────────────────────────────

process.env.WONDER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ww-packs-'));
process.env.WW_LAN_PORT = '0';
process.env.WW_BEACON_PORT = String(43000 + (process.pid % 2000));
const { serverReady } = await import('../server/server.js');
const { port, host } = await serverReady;
const base = `http://${host}:${port}`;
const json = (url, method = 'GET', body) => fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKS = path.join(process.env.WONDER_DATA_DIR, 'user', 'gamepacks');
const write = (rel, data) => { const f = path.join(PACKS, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data); };
const pngOf = (seed) => Buffer.concat([fs.readFileSync(path.join(ROOT, 'data', 'textures', 'blocks', 'Stone.png')), Buffer.from(`seed${seed}`)]);
const wav = Buffer.alloc(150 * 1024, 7);              // compresses well: it goes gzipped
const bigPng = crypto.randomBytes(1300 * 1024);        // does not, and is more than one ask's worth
write('TestPack/pack.json', JSON.stringify({ name: 'Test Pack', version: '1.2', author: 'Tess', description: 'For the test.' }));
write('TestPack/blocks/ruby.json', JSON.stringify({ id: 2000, name: 'RUBY_ORE', terrainType: 'solid', texture: 'Ruby_Ore.png', hardness: 4 }));
write('TestPack/blocks/stone.json', JSON.stringify({ id: 3, hardness: 9 }));
write('TestPack/blocks/bad.json', JSON.stringify({ id: 'nope' }));
write('TestPack/items/ruby.json', JSON.stringify([{ id: 'ruby', name: 'Ruby', icon: 'data/textures/items/ruby.png' }]));
write('TestPack/entities/zebra.json', JSON.stringify({ id: 'zebra', model: 'cow', skin: 'zebra', health: 8 }));
write('TestPack/textures/blocks/Ruby_Ore.png', pngOf(1));
write('TestPack/textures/items/ruby.png', pngOf(2));
write('TestPack/textures/blocks/Grass.png', fs.readFileSync(path.join(ROOT, 'data', 'textures', 'blocks', 'Grass.png')));   // the game's own: changes nothing
write('TestPack/textures/entities/zebra_1.png', bigPng);
write('TestPack/sounds/blocks/stone_step_1.wav', wav);
write('TestPack/textures/evil.svg', '<svg onload="alert(1)"/>');
write('TestPack/scripts/evil.js', 'alert(1)');
write('Other/pack.json', JSON.stringify({ name: 'Other' }));
write('Other/textures/blocks/Dirt.png', pngOf(3));

const list = await (await json(`${base}/api/gamepacks`)).json();
const tp = list.find(p => p.id === 'TestPack');
// (Those that come with the game, when there are any: the folder of them is empty since 2026-12-05.)
const shipped = fs.existsSync(path.join(ROOT, 'gamepacks')) && fs.readdirSync(path.join(ROOT, 'gamepacks'), { withFileTypes: true }).some(e => e.isDirectory());
check('the packs this machine has are listed: the player\'s, and those that come with the game', !!tp && tp.name === 'Test Pack' && tp.version === '1.2' &&
    tp.builtin === false && (!shipped || list.some(p => p.builtin)) && !!list.find(p => p.id === 'Other'));
check('… with what each holds, and what of it was left out', tp.counts.blocks === 2 && tp.counts.items === 1 && tp.counts.entities === 1 && tp.counts.textures === 3 &&
    tp.counts.sounds === 1 && tp.problems.some(p => p.includes('nope')));

const desc = await (await json(`${base}/api/gamepacks/TestPack`)).json();
const paths = desc.files.map(f => f.path).sort();
check('a pack, whole: its files — not one the same as the game\'s own, nothing a pack may not hold — and its definitions',
    paths.join() === 'sounds/blocks/stone_step_1.wav,textures/blocks/Ruby_Ore.png,textures/entities/zebra_1.png,textures/items/ruby.png' &&
    desc.same === 1 && /^[0-9a-f]{32}$/.test(desc.hash) && desc.defs.blocks.length === 2 && !('dir' in desc) && desc.files.every(f => /^[0-9a-f]{64}$/.test(f.hash)), paths.join());
const wavFile = desc.files.find(f => f.path.endsWith('.wav')), pngFile = desc.files.find(f => f.path.endsWith('zebra_1.png'));
check('… each file\'s size as it would travel: a sound compressed, a picture as it is', wavFile.z && wavFile.zsize < wav.length / 10 && !pngFile.z && pngFile.zsize === pngFile.size);

const fileRes = await fetch(`${base}/api/gamepacks/TestPack/file/textures/blocks/Ruby_Ore.png`);
check('a pack\'s file is served as what it is', fileRes.status === 200 && fileRes.headers.get('content-type') === 'image/png' &&
    fileRes.headers.get('x-content-type-options') === 'nosniff' && Buffer.from(await fileRes.arrayBuffer()).equals(pngOf(1)));
check('… and nothing else of its folder', (await fetch(`${base}/api/gamepacks/TestPack/file/textures/evil.svg`)).status === 404 &&
    (await fetch(`${base}/api/gamepacks/TestPack/file/pack.json`)).status === 404 && (await fetch(`${base}/api/gamepacks/TestPack/file/scripts/evil.js`)).status === 404 &&
    (await fetch(`${base}/api/gamepacks/TestPack/file/textures/%2e%2e/%2e%2e/pack.json`)).status === 404 && (await fetch(`${base}/api/gamepacks/Nope/file/textures/a.png`)).status === 404);
const blobRes = await fetch(`${base}/api/gamepacks/TestPack/blob/${wavFile.hash}`);
check('a file as it goes to an online guest: gzipped where that made it smaller', blobRes.headers.get('x-ww-gzip') === '1' &&
    zlib.gunzipSync(Buffer.from(await blobRes.arrayBuffer())).equals(wav));

const made = await (await json(`${base}/api/worlds`, 'POST', { name: 'Packed', seed: 5, packs: ['TestPack', 'Nope', 'TestPack', 'Other'] })).json();
check('a world is made with the packs it is played with (those that are here, each once, in order)', JSON.stringify(made.packs) === '["TestPack","Other"]');
await json(`${base}/api/worlds/${made.id}/settings`, 'PUT', { packs: ['Other'] });
check('… and they can be changed', JSON.stringify((await (await json(`${base}/api/worlds/${made.id}`)).json()).packs) === '["Other"]');
await json(`${base}/api/worlds/${made.id}/settings`, 'PUT', { packs: [] });
check('… or taken off', (await (await json(`${base}/api/worlds/${made.id}`)).json()).packs === undefined);
await json(`${base}/api/worlds/${made.id}/settings`, 'PUT', { packs: ['TestPack'] });

// ── A pack from a .zip ────────────────────────────────────────────────────────

/** A .zip of these files, as a system's "compress" makes one. */
function zip(files, { lie = false } = {}) {
    const locals = [], centrals = [];
    let offset = 0;
    for (const [name, data] of files) {
        const d = Buffer.from(data), c = zlib.deflateRawSync(d), n = Buffer.from(name);
        const usize = lie ? Math.max(1, d.length >> 2) : d.length;
        const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8);
        lh.writeUInt32LE(c.length, 18); lh.writeUInt32LE(usize, 22); lh.writeUInt16LE(n.length, 26);
        locals.push(lh, n, c);
        const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10);
        ch.writeUInt32LE(c.length, 20); ch.writeUInt32LE(usize, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
        centrals.push(ch, n);
        offset += 30 + n.length + c.length;
    }
    const cd = Buffer.concat(centrals);
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, cd, end]);
}
const upload = (buf, name = 'pack.zip') => fetch(`${base}/api/gamepacks/import?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: buf });

const z1 = zip([['Zippy/pack.json', JSON.stringify({ name: 'Zip Pack' })], ['Zippy/textures/items/gem.png', pngOf(4)], ['Zippy/items/gem.json', JSON.stringify({ id: 'gem' })],
    ['Zippy/evil.js', 'alert(1)'], ['Zippy/../../escape.png', 'x'], ['__MACOSX/Zippy/._pack.json', 'junk']]);
const r1 = await (await upload(z1)).json();
check('a pack is taken in from a .zip of its folder, named as it says, with only what a pack may hold',
    r1.id === 'Zip Pack' && r1.replaced === false && r1.skipped >= 3 && r1.pack?.counts.items === 1 &&
    fs.existsSync(path.join(PACKS, 'Zip Pack', 'textures', 'items', 'gem.png')) && !fs.existsSync(path.join(PACKS, 'Zip Pack', 'evil.js')) &&
    !fs.existsSync(path.join(PACKS, 'escape.png')) && !fs.existsSync(path.join(process.env.WONDER_DATA_DIR, 'user', 'escape.png')), JSON.stringify(r1));
const r2 = await (await upload(zip([['pack.json', JSON.stringify({ name: 'Zip Pack', version: '2' })], ['textures/items/gem.png', pngOf(5)]]))).json();
check('… taken in again, it replaces the one the player added before', r2.id === 'Zip Pack' && r2.replaced === true && r2.pack?.version === '2' &&
    !fs.existsSync(path.join(PACKS, 'Zip Pack', 'items', 'gem.json')));
const refused = await Promise.all([
    upload(Buffer.from('not a zip at all, just words')),
    upload(zip([['readme.txt', 'hello'], ['src/a.js', 'x']])),
    upload(zip([['textures/blocks/a.png', crypto.randomBytes(4000)]], { lie: true })),
    upload(Buffer.alloc(0)),
]);
check('what is not a pack is refused: not a zip, nothing a pack holds, an entry larger than it says, nothing at all',
    refused.every(r => r.status === 400) && !fs.readdirSync(PACKS).some(n => n.startsWith('.importing')));
check('a pack that comes with the game cannot be deleted; one the player added can',
    (!shipped || (await json(`${base}/api/gamepacks/${encodeURIComponent(list.find(p => p.builtin).id)}`, 'DELETE')).status === 404) &&
    (await json(`${base}/api/gamepacks/${encodeURIComponent('Zip Pack')}`, 'DELETE')).status === 200 && !fs.existsSync(path.join(PACKS, 'Zip Pack')));

// ── A guest from the network ──────────────────────────────────────────────────

const opened = await (await json(`${base}/api/lan/open`, 'POST', { worldId: made.id })).json();
const net = `http://127.0.0.1:${opened.port}`;
const st = async (url, method = 'GET') => (await fetch(url, { method })).status;
const info = await (await json(`${net}/api/lan/info`)).json();
check('a guest from the network is told which packs the world is played with', JSON.stringify(info.world?.packs) === '["TestPack"]');
check('… and may download them: the pack, and its files', await st(`${net}/api/gamepacks/TestPack`) === 200 &&
    Buffer.from(await (await fetch(`${net}/api/gamepacks/TestPack/file/textures/items/ruby.png`)).arrayBuffer()).equals(pngOf(2)));
check('… and nothing else: not another pack, not the list, not to add or delete one, not the online form',
    await st(`${net}/api/gamepacks/Other`) === 403 && await st(`${net}/api/gamepacks/Other/file/textures/blocks/Dirt.png`) === 403 &&
    await st(`${net}/api/gamepacks`) === 403 && await st(`${net}/api/gamepacks/import`, 'POST') === 403 &&
    await st(`${net}/api/gamepacks/TestPack`, 'DELETE') === 403 && await st(`${net}/api/gamepacks/TestPack/blob/${wavFile.hash}`) === 403 &&
    await st(`${net}/api/gamepacks/open`, 'POST') === 403);
await json(`${base}/api/lan/close`, 'POST');

// ── A guest of an online game ─────────────────────────────────────────────────
// The page's own module, in Node: a window of sorts, and this server as where the page came from.
globalThis.window = globalThis;
globalThis.addEventListener ??= () => {};
globalThis.location = { origin: base };
const { gamepacks } = await import('../src/scripts/GamePacks.js');
const bundle = await (await fetch(`${base}/api/data/bundle`)).json();
gamepacks.setBase(bundle);
const { found, missing } = await gamepacks.describe(['TestPack', 'Gone']);
check('the host\'s game reads its world\'s packs from its own server, and knows which are not there', found.length === 1 && missing.join() === 'Gone');
const active = gamepacks.useLocal(found);
check('… lays them over the game: their definitions, and their files in place of the game\'s',
    !!active.defs.blocks.find(b => b.name === 'RUBY_ORE') && active.defs.blocks.find(b => b.id === 3).hardness === 9 &&
    assetUrl('data/textures/blocks/Ruby_Ore.png').startsWith(`${base}/api/gamepacks/TestPack/file/`) &&
    assetUrl('data/textures/blocks/Grass.png') === 'data/textures/blocks/Grass.png');
const hostContent = contentHash(active.defs), hostKey = gamepacks.key;
const offer = await gamepacks.offer();
check('… and has an offer for a game without them: which, how big, and the index to ask for first',
    offer.key === hostKey && offer.packs[0].name === 'Test Pack' && offer.index.s > 0 && offer.zsize < offer.size && offer.files === 4 && !!cleanOffer(offer));

const { createAuth } = await import('../online/auth.js');
const { OnlineSession, OnlineAuth } = await import('../src/scripts/engine/net/OnlineSession.js');
const { makeFakeAbly } = await import('./fakeAbly.mjs');
const KEY = 'aBcDeF.GhIjKl:' + 'S3cr3t-' + 'x'.repeat(40);
const { Ably: Fake, hub, settle } = makeFakeAbly({ key: KEY });
const service = createAuth({ key: KEY, ratePerMinute: 100000, fetchFn: async () => new Response('[]', { status: 200 }) });
const fetchFn = async (url, init) => service.handle(new Request(url, init), 'test');
let devices = 0;
const session = () => {
    const store = { v: `device-${devices++}-`.padEnd(30, 'z'), get() { return this.v; }, set(v) { this.v = v; } };
    return new OnlineSession(Fake, new OnlineAuth({ url: 'https://online.example.com', fetchFn, storage: store }));
};
const WORLD = { name: 'Packed', seed: 5, worldGen: 2, terrainStyle: 'smooth', gameMode: 'SURVIVAL', difficulty: 'NORMAL', daylightCycle: true, weather: 'dynamic', flat: null };
const baseContent = contentHash(bundle);
const hello = (name, content, gp = '') => ({ version: '0.3.0', content, worldGen: 2, name, skin: {}, slot: 0, gp, baseContent });

const hostS = session();
hostS.packOffer = offer;
hostS.serve.pb = async ({ sg }) => { const d = await gamepacks.serve(sg); return d ? { d } : null; };
hostS.serve.manifest = async () => ({ keys: ['0,0'] });
await hostS.open(hello('Hana', hostContent, hostKey), WORLD);

const plain = session();
const without = await failure(plain.enter(hostS.code, hello('Gus', baseContent)));
check('a game without the world\'s packs, and no way to take them, is turned away for them', without?.reason === 'packs');

const shy = session();
let offered = null;
const declined = await failure(shy.enter(hostS.code, hello('Ivy', baseContent), { onPacks: async (o) => { offered = o; return null; } }));
check('… one that is offered them is told which, and how big — and may say no', declined?.reason === 'cancelled' && offered?.key === hostKey && offered.packs[0].name === 'Test Pack' && offered.zsize === offer.zsize);

const nosy = session();
let atDoor = null;
await failure(nosy.enter(hostS.code, hello('Nia', baseContent), { onPacks: async () => {
    atDoor = {
        manifest: await nosy._request('manifest', {}, 600),
        tooMuch: await nosy.packBytes([[offer.index.h, 0, 2 * 1024 * 1024]]),
        index: await nosy.packBytes([[offer.index.h, 0, offer.index.s]]),
    };
    return null;
} }));
check('a game at the door is answered its packs, and nothing else — and not more than an ask may want',
    atDoor?.manifest === null && atDoor.tooMuch === null && atDoor.index?.length === offer.index.s);

hub.reset();
const guest = session();
let progress = [];
let downloaded = null;
const welcome = await guest.enter(hostS.code, hello('Otto', baseContent), { onPacks: async (o, fetcher) => {
    downloaded = await gamepacks.download(fetcher, o, { onProgress: (d, t) => progress.push([d, t]) });
    const merged = mergePacks(gamepacks.base, downloaded.packs).defs;
    return { content: contentHash(merged), gp: packsKey(downloaded.packs) };
} });
await settle();
check('a guest that takes them downloads them through the room and is let in', welcome?.id >= 2 && [...hostS.players.values()].some(p => p.name === 'Otto'));
const fileOf = async (p) => Buffer.from(await resolveObjectURL(downloaded.files.get(p)).arrayBuffer());
check('… every file as the host has it, unpacked and checked', (await fileOf('data/sounds/blocks/stone_step_1.wav')).equals(wav) &&
    (await fileOf('data/textures/entities/zebra_1.png')).equals(bigPng) && (await fileOf('data/textures/blocks/Ruby_Ore.png')).equals(pngOf(1)) &&
    resolveObjectURL(downloaded.files.get('data/textures/blocks/Ruby_Ore.png')).type === 'image/png' && !downloaded.files.has('data/textures/blocks/Grass.png'));
check('… and the same packs, at the same versions, making the same world', packsKey(downloaded.packs) === hostKey &&
    contentHash(mergePacks(gamepacks.base, downloaded.packs).defs) === hostContent && downloaded.packs[0].defs.entities[0].skin === 'zebra');
const last = progress.at(-1);
check('… its progress said, to the last byte', progress.length > 3 && last[0] === last[1] && last[1] === offer.zsize, JSON.stringify(last));
const wire = offer.zsize, raw = offer.size;      // (the index is in zsize)
// Ably bills each 5 KiB a message begins: what was sent is the compressed bytes, with almost nothing billed for nothing.
check('as little as it can be: what travelled is the compressed files, in messages Ably bills almost nothing extra for', offer.zsize < raw &&
    hub.count.inbound <= Math.ceil(wire / 5120) * 1.03 + 12, `${hub.count.inbound} units of 5 KiB sent for ${wire} bytes (${raw} unpacked; ${Math.ceil(wire / 5120)} at the least)`);

const late = session();
const lateHello = hello('Pip', contentHash(mergePacks(gamepacks.base, downloaded.packs).defs), hostKey);
const lateWelcome = await late.enter(hostS.code, lateHello, { onPacks: async () => { throw new Error('should not be asked'); } });
check('a game that has the packs already is let straight in', lateWelcome?.id >= 2);

const wrong = session();
const mismatch = await failure(wrong.enter(hostS.code, hello('Rex', baseContent, hostKey)));
check('… but not one that says it has them and is not made of them', mismatch?.reason === 'content');

for (const s of [hostS, plain, shy, nosy, guest, late, wrong]) s.close();
gamepacks.deactivate();
check('let go of, the packs leave the game as it was', assetUrl('data/textures/blocks/Ruby_Ore.png') === 'data/textures/blocks/Ruby_Ore.png' && gamepacks.active === null);

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
await sleep(150);
process.exit(failures === 0 ? 0 : 1);
