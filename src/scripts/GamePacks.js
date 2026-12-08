/**
 * GamePacks — the packs a world is played with, as this page uses them.
 *
 * A world names its packs (`packs` in its world.json, the first with the last
 * word; what a pack is: engine/GamePackData.js). While it is open:
 *
 *   • their definitions are laid over the game's own (`activate` → main.js
 *     puts them where the game reads definitions from);
 *   • their files stand in for the game's (engine/Assets.js): every texture
 *     and sound is asked for through `assetUrl`, and gets the pack's;
 *   • and when the world is left, all of it goes (`deactivate`).
 *
 * Where the packs come from:
 *
 *   • this machine's own packs: read from this game's server, as they are;
 *   • a guest from the network: the host's server, which is where this page
 *     came from — every file downloaded first (`fetchAll`), kept in memory
 *     while the game lasts;
 *   • a guest of an online game: the host's game, through the room
 *     (`download`), as little of it as can be — one compressed index of
 *     every definition and file, then only the files this game does not
 *     already have, packed together into as few messages as they fit, each
 *     checked against its SHA-256. What was downloaded is kept a while
 *     (`cache`: IndexedDB, at most a week and 256 MB) so that joining again
 *     costs nothing. The host's game answers for it (`serve`).
 *
 * Nothing in a pack is code: definitions are data the engine reads, files are
 * pictures and sounds, made into blob: URLs of their own type.
 */
import { setAssetOverrides, overridesUnder } from './engine/Assets.js';
import {
    CATEGORIES, PACK_LIMITS, PACK_FILE, mergePacks, packsKey, packDataPath, mimeOf, cleanDefinitions, cleanPackInfo, cleanPackId, sizeText,
} from './engine/GamePackData.js';
import { sound } from './Sound.js';

const HERE = (typeof location !== 'undefined' && location.origin && location.origin !== 'null') ? location.origin : 'http://127.0.0.1:3000';
/** The most of a pack's files asked for in one go online: about 22 messages' worth. */
export const PACK_REQUEST_BYTES = 1024 * 1024;
const INDEX_MAX = 16 * 1024 * 1024;        // the index, unpacked
const HASH = /^[0-9a-f]{64}$/;

const enc = (p) => String(p).split('/').map(encodeURIComponent).join('/');

// ── Bytes ─────────────────────────────────────────────────────────────────────

async function streamBytes(stream, max) {
    const reader = stream.getReader(), chunks = [];
    let n = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        n += value.length;
        if (n > max) { try { await reader.cancel(); } catch { /* */ } throw new Error('larger than it said'); }
        chunks.push(value);
    }
    const out = new Uint8Array(n);
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.length; }
    return out;
}
const gzip = (bytes) => streamBytes(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip')), Infinity);
const gunzip = (bytes, max) => streamBytes(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')), max);

/** SHA-256, as hex; null where the page has no way to work it out (a page from another machine on the network). */
async function sha256(bytes) {
    if (!globalThis.crypto?.subtle) return null;
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    let s = '';
    for (const b of d) s += b.toString(16).padStart(2, '0');
    return s;
}

// ── What was downloaded, kept a while ────────────────────────────────────────

const DB_NAME = 'ww-gamepacks', KEEP_MS = 7 * 24 * 3600 * 1000, CACHE_BYTES = 256 * 1024 * 1024;

const cache = {
    _db: null,
    _open() {
        if (this._db) return this._db;
        return this._db = new Promise((resolve) => {
            try {
                const req = indexedDB.open(DB_NAME, 1);
                req.onupgradeneeded = () => {
                    const db = req.result;
                    db.createObjectStore('data', { keyPath: 'h' });
                    db.createObjectStore('meta', { keyPath: 'h' });
                    db.createObjectStore('sets', { keyPath: 'key' });
                };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => resolve(null);
                req.onblocked = () => resolve(null);
            } catch { resolve(null); }
        });
    },
    async _tx(stores, mode, fn) {
        const db = await this._open();
        if (!db) return null;
        return new Promise((resolve) => {
            try {
                const tx = db.transaction(stores, mode);
                const out = fn(tx);
                tx.oncomplete = () => resolve(out instanceof IDBRequest ? out.result ?? null : true);
                tx.onerror = tx.onabort = () => resolve(null);
            } catch { resolve(null); }
        });
    },
    /** A file's bytes, by its fingerprint, if they are kept. */
    async get(h) {
        const rec = await this._tx(['data'], 'readonly', tx => tx.objectStore('data').get(h));
        if (!rec?.data) return null;
        this._tx(['meta'], 'readwrite', tx => tx.objectStore('meta').put({ h, size: rec.data.byteLength, at: Date.now() }));
        return new Uint8Array(rec.data);
    },
    async put(h, bytes) {
        const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        await this._tx(['data', 'meta'], 'readwrite', (tx) => {
            tx.objectStore('data').put({ h, data });
            tx.objectStore('meta').put({ h, size: data.byteLength, at: Date.now() });
        });
    },
    /** Every file of a set of packs is kept (so nothing need be downloaded to play with them). */
    async hasSet(key) {
        if (!key) return false;
        const set = await this._tx(['sets'], 'readonly', tx => tx.objectStore('sets').get(key));
        if (!Array.isArray(set?.hashes)) return false;
        const metas = await this._tx(['meta'], 'readonly', tx => tx.objectStore('meta').getAllKeys());
        const have = new Set(Array.isArray(metas) ? metas : []);
        return set.hashes.every(h => have.has(h));
    },
    async putSet(key, hashes) { await this._tx(['sets'], 'readwrite', tx => tx.objectStore('sets').put({ key, hashes, at: Date.now() })); },
    /** Forget what is older than a week, and the oldest past 256 MB. */
    async trim() {
        const metas = await this._tx(['meta'], 'readonly', tx => tx.objectStore('meta').getAll());
        if (!Array.isArray(metas)) return;
        const now = Date.now();
        metas.sort((a, b) => b.at - a.at);
        let kept = 0;
        const drop = [];
        for (const m of metas) {
            if (now - m.at > KEEP_MS || kept + m.size > CACHE_BYTES) drop.push(m.h);
            else kept += m.size;
        }
        if (drop.length) await this._tx(['data', 'meta'], 'readwrite', (tx) => { for (const h of drop) { tx.objectStore('data').delete(h); tx.objectStore('meta').delete(h); } });
    },
    /** How much is kept: { files, bytes }. */
    async stats() {
        const metas = await this._tx(['meta'], 'readonly', tx => tx.objectStore('meta').getAll());
        const list = Array.isArray(metas) ? metas : [];
        return { files: list.length, bytes: list.reduce((n, m) => n + (m.size | 0), 0) };
    },
    async clear() { await this._tx(['data', 'meta', 'sets'], 'readwrite', (tx) => { for (const s of ['data', 'meta', 'sets']) tx.objectStore(s).clear(); }); },
};

// ── The packs in use ──────────────────────────────────────────────────────────

/** The `{ "data/…": URL }` of a set of packs, the first pack's file where two have one. */
function overridesOf(descs, urlOf) {
    const map = new Map();
    for (let i = descs.length - 1; i >= 0; i--) {
        for (const f of descs[i].files ?? []) {
            const url = urlOf(descs[i], f);
            if (url) map.set(packDataPath(f.path), url);
        }
    }
    return map;
}

/** A pack's files as a guest of the network or online is told of them: checked, in case they are not as the host's game says. */
function cleanFiles(list) {
    const out = [];
    for (const f of Array.isArray(list) ? list : []) {
        if (!f || typeof f.path !== 'string' || !PACK_FILE.test(f.path) || !HASH.test(f.hash ?? '')) continue;
        const size = Number(f.size), zsize = Number(f.zsize ?? f.size);
        if (!Number.isInteger(size) || size < 0 || size > PACK_LIMITS.FILE_BYTES || !Number.isInteger(zsize) || zsize < 0 || zsize > size + 64) continue;
        out.push({ path: f.path, size, hash: f.hash, z: !!f.z, zsize });
        if (out.length >= PACK_LIMITS.FILES) break;
    }
    return out;
}
/** A pack as another game described it. */
function cleanDesc(raw) {
    const id = cleanPackId(raw?.id);
    if (!id || typeof raw?.hash !== 'string' || !/^[0-9a-f]{32}$/.test(raw.hash)) return null;
    return { id, hash: raw.hash, info: cleanPackInfo(raw.info, id), defs: cleanDefinitions(raw.defs ?? {}).defs, files: cleanFiles(raw.files) };
}

export const gamepacks = {
    /** The game's own definitions (main.js hands them over once they are loaded). */
    base: null,
    /** The packs in use: { key, packs: [desc], defs, changed, blobs: [url] } — or null. */
    active: null,
    /** For the online host: what guests are offered, and what they are sent (made when first asked for). */
    _serving: null,
    cache,
    sizeText,

    setBase(defs) { this.base = Object.fromEntries(CATEGORIES.map(c => [c, [...(defs?.[c] ?? [])]])); },

    /** The packs this machine has. */
    async list() {
        const res = await fetch(`${HERE}/api/gamepacks`, { cache: 'no-store' });
        if (!res.ok) throw new Error(String(res.status));
        return res.json();
    },

    /**
     * Packs, whole, from a game's server (this one, or the host's for a guest
     * of the network: the page came from there). `{ found: [desc], missing: [id] }`.
     */
    async describe(ids, origin = HERE) {
        const found = [], missing = [];
        for (const id of ids ?? []) {
            try {
                const res = await fetch(`${origin}/api/gamepacks/${encodeURIComponent(id)}`, { cache: 'no-store' });
                const d = res.ok ? cleanDesc(await res.json()) : null;
                if (d) found.push(d); else missing.push(id);
            } catch { missing.push(id); }
        }
        return { found, missing };
    },

    /** Which packs, at which versions, in which order (engine/GamePackData.js: packsKey). */
    keyOf(descs) { return packsKey(descs); },

    /** How big a set of packs is: { size, files }. */
    sizeOf(descs) {
        const seen = new Set();
        let size = 0, files = 0;
        for (const d of descs) for (const f of d.files) { if (seen.has(f.hash)) continue; seen.add(f.hash); size += f.size; files++; }
        return { size, files };
    },

    /** This machine's packs, used where they are: their files from this game's server. */
    useLocal(descs, origin = HERE) {
        return this.activate(descs, overridesOf(descs, (d, f) => `${origin}/api/gamepacks/${encodeURIComponent(d.id)}/file/${enc(f.path)}`));
    },

    /**
     * A guest of the network: every file of the host's packs, downloaded from
     * the host's server before the game begins. `onProgress(done, total)` in bytes.
     * @returns {Promise<Map<string, string>>} "data/…" → blob: URL, to hand to `activate`
     */
    async fetchAll(descs, { origin = HERE, onProgress = null, signal = null } = {}) {
        const jobs = new Map();      // hash → { desc, file }
        for (const d of descs) for (const f of d.files) if (!jobs.has(f.hash)) jobs.set(f.hash, { d, f });
        const total = [...jobs.values()].reduce((n, j) => n + j.f.size, 0);
        let done = 0;
        const urls = new Map();
        const queue = [...jobs.entries()];
        const blobs = [];
        const work = async () => {
            while (queue.length) {
                if (signal?.aborted) throw new DOMException('cancelled', 'AbortError');
                const [hash, { d, f }] = queue.shift();
                const res = await fetch(`${origin}/api/gamepacks/${encodeURIComponent(d.id)}/file/${enc(f.path)}`, { signal, cache: 'no-store' });
                if (!res.ok) throw new Error(`${f.path}: ${res.status}`);
                const bytes = new Uint8Array(await res.arrayBuffer());
                const url = URL.createObjectURL(new Blob([bytes], { type: mimeOf(f.path) }));
                blobs.push(url);
                urls.set(hash, url);
                done += f.size;
                onProgress?.(done, total);
            }
        };
        try { await Promise.all(Array.from({ length: Math.min(6, queue.length) }, work)); }
        catch (e) { for (const u of blobs) URL.revokeObjectURL(u); throw e; }
        const map = overridesOf(descs, (_d, f) => urls.get(f.hash));
        map.blobs = blobs;
        return map;
    },

    /**
     * Lay packs over the game: their definitions over the game's own, their
     * files in place of the game's. Returns what main.js needs: the
     * definitions to use, and which of them the packs changed.
     * @param {object[]} descs   the packs, in the world's order
     * @param {Map<string, string>} files   "data/…" → URL
     */
    activate(descs, files) {
        this.deactivate(false);
        if (!descs?.length) { this._apply(new Map()); return null; }
        const { defs, changed } = mergePacks(this.base ?? {}, descs);
        this.active = { key: packsKey(descs), packs: descs, defs, changed, blobs: files.blobs ?? [] };
        this._apply(files);
        return this.active;
    },

    /** Back to the game as it is. */
    deactivate(apply = true) {
        const a = this.active;
        this.active = null;
        this._serving = null;
        if (apply) this._apply(new Map());
        if (a?.blobs?.length) setTimeout(() => { for (const u of a.blobs) URL.revokeObjectURL(u); }, 2000);
    },

    _apply(files) {
        setAssetOverrides(files);
        sound.setPackSounds?.(overridesUnder('data/sounds/'));
    },

    /** The key of the packs in use ('' for none). */
    get key() { return this.active?.key ?? ''; },

    // ── The online host ───────────────────────────────────────────────────────

    /**
     * What a guest without the packs is told at the door (OnlineSession: the
     * refusal `packs`): which packs, how big, and the index to ask for first.
     * Made once a world, when first asked for. null with no packs.
     */
    async offer() {
        const a = this.active;
        if (!a) return null;
        if (this._serving?.key === a.key) return this._serving.offer;
        const files = [], where = new Map();
        a.packs.forEach((d, i) => { for (const f of d.files) { files.push([i, f.path, f.hash, f.size, f.z ? 1 : 0, f.zsize]); if (!where.has(f.hash)) where.set(f.hash, { id: d.id, f }); } });
        const index = { v: 1, key: a.key, packs: a.packs.map(d => ({ id: d.id, hash: d.hash, info: d.info, defs: d.defs })), files };
        const bytes = await gzip(new TextEncoder().encode(JSON.stringify(index)));
        const h = await sha256(bytes);
        if (!h) return null;
        let zsize = bytes.length;
        for (const { f } of where.values()) zsize += f.zsize;
        const { size, files: n } = this.sizeOf(a.packs);
        const offer = {
            key: a.key, index: { h, s: bytes.length }, size, zsize, files: n,
            packs: a.packs.map(d => ({ id: d.id, name: d.info.name, version: d.info.version, author: d.info.author, size: this.sizeOf([d]).size })),
        };
        this._serving = { key: a.key, offer, index: bytes, where, blobs: new Map(), held: 0 };
        return offer;
    },

    /**
     * The host's game, answering a guest: the bytes asked for, `[[hash, from, length], …]`
     * one after another — the index, or files as they travel (gzipped where that made them smaller).
     */
    async serve(segments) {
        const s = this._serving;
        if (!s || !Array.isArray(segments) || segments.length > 256) return null;
        let total = 0;
        for (const g of segments) {
            if (!Array.isArray(g) || g.length !== 3 || typeof g[0] !== 'string' || !Number.isInteger(g[1]) || !Number.isInteger(g[2]) || g[1] < 0 || g[2] <= 0) return null;
            total += g[2];
        }
        if (total > PACK_REQUEST_BYTES) return null;
        const out = new Uint8Array(total);
        let at = 0;
        for (const [h, from, n] of segments) {
            const bytes = h === s.offer.index.h ? s.index : await this._blob(h);
            if (!bytes || from + n > bytes.length) return null;
            out.set(bytes.subarray(from, from + n), at);
            at += n;
        }
        return out;
    },

    /** A file as it travels, from this game's server — kept while it is being sent (96 MB at most). */
    async _blob(h) {
        const s = this._serving, w = s?.where.get(h);
        if (!w) return null;
        let p = s.blobs.get(h);
        if (!p) {
            p = fetch(`${HERE}/api/gamepacks/${encodeURIComponent(w.id)}/blob/${h}`, { cache: 'no-store' })
                .then(r => r.ok ? r.arrayBuffer() : null).then(b => (b ? new Uint8Array(b) : null)).catch(() => null);
            s.blobs.set(h, p);
            p.then((b) => {
                if (!b) { s.blobs.delete(h); return; }
                s.held += b.length;
                // The oldest let go of past the limit (a guest asks for a file's parts one after another).
                for (const [k, v] of s.blobs) { if (s.held <= 96 * 1024 * 1024 || k === h) break; s.blobs.delete(k); v.then(x => { s.held -= x?.length ?? 0; }); }
            });
        }
        return p;
    },

    // ── A guest of an online game ─────────────────────────────────────────────

    /** Whether every file of these packs is kept here already (nothing to download). */
    async downloaded(offer) { return cache.hasSet(offer?.key); },

    /**
     * Download the host's packs through the room. `fetcher.get(segments)` asks
     * the host's game for bytes (OnlineSession); `onProgress(done, total)`
     * counts bytes that travel. Resolves with the packs and their files, to
     * hand to `activate`. Throws if the host's packs are not what it said.
     */
    async download(fetcher, offer, { onProgress = null, signal = null } = {}) {
        cache.trim().catch(() => {});
        const check = () => { if (signal?.aborted) throw new DOMException('cancelled', 'AbortError'); };
        let done = 0, total = offer.index.s;
        const progress = () => onProgress?.(done, total);

        /** Bytes from the host, a request at a time, asked again if an answer does not come. */
        const ask = async (segments) => {
            for (let tries = 0; tries < 5; tries++) {
                check();
                const r = await fetcher.get(segments);
                const want = segments.reduce((n, g) => n + g[2], 0);
                if (r && r.length === want) return r;
                await new Promise(res => setTimeout(res, 500 * (tries + 1)));
            }
            throw new Error('the host did not answer');
        };
        /** One thing the host has, whole, in requests of at most PACK_REQUEST_BYTES. */
        const whole = async (h, size) => {
            const out = new Uint8Array(size);
            for (let from = 0; from < size; from += PACK_REQUEST_BYTES) {
                const n = Math.min(PACK_REQUEST_BYTES, size - from);
                out.set(await ask([[h, from, n]]), from);
                done += n; progress();
            }
            return out;
        };

        // The index: every pack's definitions, and its list of files.
        progress();
        const packed = await whole(offer.index.h, offer.index.s);
        const got = await sha256(packed);
        if (got && got !== offer.index.h) throw new Error('the list of packs was not what the host said');
        const index = JSON.parse(new TextDecoder().decode(await gunzip(packed, INDEX_MAX)));
        const packs = (Array.isArray(index?.packs) ? index.packs : []).slice(0, PACK_LIMITS.PACKS_PER_WORLD).map(p => cleanDesc({ ...p, files: [] }));
        if (!packs.length || packs.some(p => !p)) throw new Error('the packs were not described properly');
        for (const row of Array.isArray(index.files) ? index.files : []) {
            if (!Array.isArray(row) || row.length !== 6) continue;
            const [i, path, hash, size, z, zsize] = row;
            const f = cleanFiles([{ path, hash, size, z, zsize }])[0];
            if (f && Number.isInteger(i) && packs[i] && packs[i].files.length < PACK_LIMITS.FILES) packs[i].files.push(f);
        }
        if (packsKey(packs) !== offer.key) throw new Error('the packs were not the ones the host offered');

        // What is kept here already, and what must come.
        const want = new Map();
        for (const d of packs) for (const f of d.files) if (!want.has(f.hash)) want.set(f.hash, f);
        const bytesOf = new Map(), missing = [];
        for (const [h, f] of want) {
            const kept = await cache.get(h);
            if (kept && kept.length === f.size) bytesOf.set(h, kept); else missing.push(f);
        }
        const toCome = missing.reduce((n, f) => n + f.zsize, 0);
        if (toCome > PACK_LIMITS.ONLINE_BYTES) throw new Error(`the packs are larger than ${sizeText(PACK_LIMITS.ONLINE_BYTES)}`);
        total = offer.index.s + toCome;
        progress();

        /** A file as it came: unpacked, checked, kept. */
        const take = async (f, travelled) => {
            const bytes = f.z ? await gunzip(travelled, f.size) : travelled;
            if (bytes.length !== f.size) throw new Error(`${f.path} was not the size it should be`);
            const h = await sha256(bytes);
            if (h && h !== f.hash) throw new Error(`${f.path} was not what the host said`);
            bytesOf.set(f.hash, bytes);
            await cache.put(f.hash, bytes);
        };
        // Small files together, as many to a request as fit: each message counts the same, full or not.
        let batch = [], batchBytes = 0;
        const flush = async () => {
            if (!batch.length) return;
            const all = await ask(batch.map(f => [f.hash, 0, f.zsize]));
            let at = 0;
            for (const f of batch) { await take(f, all.subarray(at, at + f.zsize)); at += f.zsize; }
            done += batchBytes; progress();
            batch = []; batchBytes = 0;
        };
        for (const f of missing.sort((a, b) => a.zsize - b.zsize)) {
            check();
            if (f.zsize === 0) { await take(f, new Uint8Array(0)); continue; }
            if (f.zsize > PACK_REQUEST_BYTES / 2) { await flush(); await take(f, await whole(f.hash, f.zsize)); continue; }
            if (batchBytes + f.zsize > PACK_REQUEST_BYTES) await flush();
            batch.push(f); batchBytes += f.zsize;
        }
        await flush();
        await cache.putSet(offer.key, [...want.keys()]);

        // Every file a URL of its own type.
        const urls = new Map(), blobs = [];
        for (const d of packs) for (const f of d.files) {
            if (urls.has(f.hash)) continue;
            const u = URL.createObjectURL(new Blob([bytesOf.get(f.hash)], { type: mimeOf(f.path) }));
            urls.set(f.hash, u); blobs.push(u);
        }
        const files = overridesOf(packs, (_d, f) => urls.get(f.hash));
        files.blobs = blobs;
        return { packs, files };
    },
};

if (typeof window !== 'undefined') window.__wwPacks = gamepacks;
