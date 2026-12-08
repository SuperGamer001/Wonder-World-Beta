/**
 * Online — playing over the internet, as this page does it.
 *
 * The line itself is engine/net/OnlineSession.js, which knows nothing of pages.
 * This is the page's end: where the token service is, Ably's SDK (loaded only
 * when someone goes online), who this game is, and the one room it is in.
 * world.js takes the room from here (`online.session`) in place of its line to
 * the game's own server; players.js (the Players panel, "Join a game") asks
 * for one to be opened or joined.
 *
 * Online games go through Ably. This page never holds Ably's key: it asks the
 * token service (online/auth.js) for a token good for one room. Where that
 * service is comes from the game itself — `/api/online/config` (the game's own
 * server: WW_ONLINE_AUTH, or data/online.json as shipped) — and never from the
 * address bar or anything a link could carry.
 */
import { OnlineSession, OnlineAuth, OnlineWorldClient, OnlineError } from './engine/net/OnlineSession.js';
import * as codec from './engine/net/ChunkCodec.js';
import { gentleRadius } from './engine/SmoothShape.js';
import { contentHash, cleanCode, showCode, HARD_MAX_PLAYERS, PROTOCOL } from './engine/net/OnlineProtocol.js';
import { gamepacks } from './GamePacks.js';

const HERE = (typeof location !== 'undefined' && location.origin && location.origin !== 'null') ? location.origin : 'http://127.0.0.1:3000';
const SDK_SRC = '/node_modules/ably/build/ably.min.js';
const DEVICE_KEY = 'ww_online_device';

let _config = null, _sdk = null, _auth = null;

/** https, or this machine (a developer's own): this game's secret is not sent anywhere else. */
function checkedUrl(url) {
    url = String(url ?? '').trim().replace(/\/+$/, '');
    return /^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?(\/[A-Za-z0-9._~\/-]*)?$/.test(url) ||
           /^http:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?(\/[A-Za-z0-9._~\/-]*)?$/.test(url) ? url : '';
}

async function config() {
    if (_config) return _config;
    let c = null;
    try {
        const res = await fetch(`${HERE}/api/online/config`, { cache: 'no-store' });
        if (res.ok) c = await res.json();
    } catch { /* below */ }
    if (!c) {
        // A page with no game server behind it: the file as it was shipped.
        try {
            const res = await fetch(`${HERE}/data/online.json`, { cache: 'no-store' });
            if (res.ok) c = await res.json();
        } catch { /* no online play */ }
    }
    return _config = { auth: checkedUrl(c?.auth), version: String(c?.version ?? '0.0.0') };
}

function loadSdk() {
    if (globalThis.Ably?.Realtime) return Promise.resolve(globalThis.Ably);
    return _sdk ??= new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = SDK_SRC;
        s.onload = () => globalThis.Ably?.Realtime ? resolve(globalThis.Ably) : reject(new OnlineError('unreachable'));
        s.onerror = () => { _sdk = null; reject(new OnlineError('unreachable')); };
        document.head.appendChild(s);
    });
}

/**
 * Where this game's secret is kept: with the player's settings, which the
 * game's own server keeps (the desktop app's page has a new origin, and so
 * empty localStorage, at every launch). A further pane of a split screen reads
 * the first player's, so one machine is one player's — and a second player on
 * it is that player's `slot` 1.
 */
const deviceStore = {
    get() {
        try { return globalThis.getSettings?.().onlineCredential ?? localStorage.getItem(DEVICE_KEY); } catch { return null; }
    },
    set(v) {
        try { localStorage.setItem(DEVICE_KEY, v); } catch { /* storage unavailable */ }
        try { if (globalThis.getSettings && globalThis.saveSettings) globalThis.saveSettings({ ...globalThis.getSettings(), onlineCredential: v }); } catch { /* likewise */ }
    },
};

async function auth() {
    if (_auth) return _auth;
    const c = await config();
    if (!c.auth) throw new OnlineError('unavailable');
    return _auth = new OnlineAuth({ url: c.auth, storage: deviceStore });
}

/**
 * What every game says of itself at the door: among the rest, what its world
 * is made of (`content`: the game's definitions with the GamePacks in use laid
 * over them), which packs those are (`gp`), and what it is made of without
 * them (`baseContent`, which a public room is listed by).
 */
async function hello({ name, skin, slot = 0, gamepack, key = '' }) {
    const c = await config();
    const { WORLD_GEN } = await import('./workers/TerrainGenerator.js');
    return {
        version: c.version, content: contentHash(gamepack), worldGen: WORLD_GEN, name: String(name ?? ''), skin: skin ?? {}, slot, pk: String(key ?? ''),
        gp: gamepacks.key, baseContent: contentHash(gamepacks.base ?? gamepack),
    };
}

/** A world.json, as a guest's game needs it — and nothing else that is in one. */
function describe(world) {
    if (!Number.isInteger(world.seed) || world.seed < -2147483648 || world.seed > 4294967295) throw new OnlineError('world');
    return {
        name: String(world.name ?? 'World').slice(0, 64),
        seed: world.seed,
        worldGen: world.worldGen ?? 1,
        terrainStyle: world.terrainStyle === 'smooth' ? 'smooth' : 'blocky',
        gentleRadius: gentleRadius(world.gentleRadius),
        gameMode: ['SURVIVAL', 'CREATIVE', 'SPECTATOR'].includes(world.gameMode) ? world.gameMode : 'SURVIVAL',
        difficulty: ['PEACEFUL', 'EASY', 'NORMAL', 'HARD'].includes(world.difficulty) ? world.difficulty : 'NORMAL',
        daylightCycle: world.daylightCycle !== false,
        weather: /^[a-z_]{2,32}$/.test(world.weather ?? '') ? world.weather : 'dynamic',
        flat: world.worldType === 'flat' && world.flat ? {
            mode: world.flat.mode === 'biomes' ? 'biomes' : 'layers',
            layers: (world.flat.layers ?? []).slice(0, 16).map(l => ({ block: String(l.block), depth: l.depth })),
            biome: world.flat.biome ?? null,
            decorations: world.flat.decorations !== false,
            structures: !!world.flat.structures,
        } : null,
    };
}

export const online = {
    /** The room this game is in, once it is (an OnlineSession). */
    session: null,
    /** … and whether the world is someone else's, on a machine this one cannot reach. */
    remote: false,

    showCode, cleanCode,

    /** Whether this copy of the game can go online at all. */
    async available() { return !!(await config()).auth; },

    /**
     * Host `world` (a world.json) online. Resolves with the session; its `code` is what guests type.
     * @param {object} who  { name, skin, slot, gamepack }
     * @param {{ visibility?: 'private'|'public' }} [o]  public: it is listed for anyone to join
     */
    async host(world, who, { visibility = 'private' } = {}) {
        this.release();
        const session = new OnlineSession(await loadSdk(), await auth());
        // A world with GamePacks: a game without them is offered them at the door, and this game sends them (GamePacks.js).
        session.packOffer = await gamepacks.offer();
        session.serve.pb = async ({ sg }) => { const d = await gamepacks.serve(sg); return d ? { d } : null; };
        await session.open(await hello(who), describe(world), HARD_MAX_PLAYERS, { visibility, roomName: world.name });
        this.session = session;
        this.remote = false;
        return session;
    },

    /**
     * Join the game with this code. `local`: it is hosted on this machine (a
     * further pane of the host's screen), so the world itself is at hand.
     * `who.onPacks(offer, fetcher)`: the host's world has GamePacks this game
     * has not — ask the player, download and lay them down (main.js:
     * onlinePacks); resolves whether they were. Without it, such a game cannot be joined.
     */
    async join(code, who, local = false) {
        this.release();
        const session = new OnlineSession(await loadSdk(), await auth());
        const onPacks = typeof who.onPacks === 'function'
            ? async (offer, fetcher) => ((await who.onPacks(offer, fetcher)) ? hello(who) : null)
            : null;
        await session.enter(code, await hello(who), { onPacks });
        this.session = session;
        this.remote = !local;
        return session;
    },

    /**
     * The public games open now that this game could play in (the same blocks
     * and biomes, the same protocol): `[{ code, name, host, players, max, mode, flat }]`.
     */
    async rooms({ mode = '', gamepack } = {}) {
        return (await auth()).rooms({ mode, protocol: PROTOCOL, content: gamepack ? contentHash(gamepack) : '' });
    },

    /** The host's world, as startWorld() takes one. */
    world() {
        const w = this.session?.world;
        if (!w) return null;
        return {
            id: 'online', online: true, name: w.name, seed: w.seed, worldGen: w.worldGen, terrainStyle: w.terrainStyle, gentleRadius: gentleRadius(w.gentleRadius),
            gameMode: w.gameMode, difficulty: w.difficulty, daylightCycle: w.daylightCycle, weather: w.weather,
            ...(w.flat ? { worldType: 'flat', flat: w.flat } : {}),
        };
    },

    /** A guest's stand-in for the save server: chunks come from the host, through the room. */
    worldClient(worldState) { return new OnlineWorldClient(this.session, codec, worldState); },

    /** Leave the room and forget it. */
    release() {
        const s = this.session;
        this.session = null;
        this.remote = false;
        s?.close();
    },
};

if (typeof window !== 'undefined') window.__wwOnline = online;
