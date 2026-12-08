/**
 * The GamePacks this machine has: found, checked, and handed out.
 *
 * A pack is a folder: the game's own `gamepacks/` (shipped with it, read-only
 * in the desktop app) or the player's `user/gamepacks/` under the data folder
 * (where Import GamePack puts them; one there with the name of a shipped one
 * is used in its place). What a pack is made of, and the rules for it, are in
 * src/scripts/engine/GamePackData.js, which the game uses too.
 *
 * A pack is read when asked for and kept until a file in it changes (its
 * folder is looked at again at most every couple of seconds): pack makers
 * change their files while the game runs. Each file is fingerprinted
 * (SHA-256) once for its size and time; a file the same as the game's own is
 * left out — it changes nothing, and a guest need not download it.
 *
 * No Express here: server.js gives these routes.
 */
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import zlib from 'zlib';
import {
    CATEGORIES, PACK_LIMITS, PACK_FILE, DEF_FILE, INFO_FILES, packPathOk, cleanPackId, cleanPackInfo, cleanDefinitions,
} from '../src/scripts/engine/GamePackData.js';

const RESCAN_MS = 2000;
/** Formats that are compressed already: gzip would only add to them. */
const PACKED = /\.(png|jpe?g|webp|gif|ogg|mp3|m4a|flac)$/i;

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/**
 * @param {object} o
 * @param {string} o.builtinDir   the game's own packs (may not be writable)
 * @param {string} o.userDir      the player's
 * @param {string} o.baseDataDir  the game's data/ folder: files the same as these are left out of a pack
 */
export function createPackStore({ builtinDir, userDir, baseDataDir }) {
    fs.mkdirSync(userDir, { recursive: true });
    const fileCache = new Map();    // absolute path → { sig, hash, zsize }
    const packCache = new Map();    // id → { at, sig, pack }

    /** Every pack's folder, by id: the player's last, so one of theirs takes a shipped one's place. */
    function folders() {
        const out = new Map();
        for (const [root, builtin] of [[builtinDir, true], [userDir, false]]) {
            let list = [];
            try { list = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
            for (const e of list) {
                if (!e.isDirectory() || e.name.startsWith('.')) continue;
                const id = cleanPackId(e.name);
                if (id && id === e.name) out.set(id, { dir: path.join(root, e.name), builtin });
            }
        }
        return out;
    }

    /** The files of a pack's folder: [{ rel, abs, size, mtime }], those a pack may hold. */
    function walk(dir) {
        const out = [];
        const go = (rel, depth) => {
            if (depth > 6 || out.length > PACK_LIMITS.FILES + 50) return;
            let list = [];
            try { list = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return; }
            for (const e of list) {
                if (e.name.startsWith('.')) continue;
                const r = rel ? `${rel}/${e.name}` : e.name;
                if (e.isDirectory()) go(r, depth + 1);
                else if (e.isFile() && packPathOk(r)) {
                    try { const st = fs.statSync(path.join(dir, r)); out.push({ rel: r, abs: path.join(dir, r), size: st.size, mtime: st.mtimeMs }); }
                    catch { /* gone meanwhile */ }
                }
            }
        };
        go('', 0);
        return out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
    }

    /** A file's fingerprint, and how small it is gzipped (the same as it is, for a format that is compressed already). */
    function fileInfo(abs, size, mtime) {
        const sig = `${size}:${mtime}`;
        const had = fileCache.get(abs);
        if (had?.sig === sig) return had;
        const data = fs.readFileSync(abs);
        const zsize = PACKED.test(abs) ? data.length : zlib.gzipSync(data, { level: 9 }).length;
        const info = { sig, hash: sha256(data), zsize };
        fileCache.set(abs, info);
        return info;
    }

    /** Is this pack file the same as the game's own file of that name? */
    function sameAsGame(rel, size, hash) {
        const abs = path.join(baseDataDir, ...rel.split('/'));
        try {
            const st = fs.statSync(abs);
            return st.isFile() && st.size === size && fileInfo(abs, st.size, st.mtimeMs).hash === hash;
        } catch { return false; }
    }

    function readJson(abs, problems, rel) {
        try { return JSON.parse(fs.readFileSync(abs, 'utf8').replace(/^﻿/, '')); }
        catch (e) { problems.push(`${rel}: ${String(e?.message ?? e).slice(0, 120)}`); return null; }
    }

    /** Read a pack, whole. */
    function build(id, { dir, builtin }, entries) {
        const problems = [];
        const byRel = new Map(entries.map(e => [e.rel, e]));
        let infoRaw = null;
        const raw = Object.fromEntries(CATEGORIES.map(c => [c, []]));
        for (const name of INFO_FILES) {
            const e = byRel.get(name);
            if (!e) continue;
            const j = readJson(e.abs, problems, name);
            if (!j || typeof j !== 'object') continue;
            infoRaw ??= j;
            // (The older single-file form, gamepack.json, also held a whole copy of the game's
            // definitions as they were then. They are not taken: laid over the game as it is now,
            // they would undo its blocks and biomes. A pack's definitions are its folders'.)
        }
        const files = [];
        let size = 0, zsize = 0, same = 0;
        for (const e of entries) {
            const m = DEF_FILE.exec(e.rel);
            if (m) {
                const j = readJson(e.abs, problems, e.rel);
                if (Array.isArray(j)) raw[m[1]].push(...j); else if (j) raw[m[1]].push(j);
                continue;
            }
            if (!PACK_FILE.test(e.rel)) continue;
            if (e.size > PACK_LIMITS.FILE_BYTES) { problems.push(`${e.rel}: larger than ${PACK_LIMITS.FILE_BYTES >> 20} MB, left out`); continue; }
            if (files.length >= PACK_LIMITS.FILES) { problems.push(`more than ${PACK_LIMITS.FILES} files: the rest left out`); break; }
            if (size + e.size > PACK_LIMITS.PACK_BYTES) { problems.push(`larger than ${PACK_LIMITS.PACK_BYTES >> 20} MB: the rest left out`); break; }
            let info;
            try { info = fileInfo(e.abs, e.size, e.mtime); } catch { continue; }
            if (sameAsGame(e.rel, e.size, info.hash)) { same++; continue; }
            files.push({ path: e.rel, size: e.size, hash: info.hash, z: info.zsize < e.size * 0.97, zsize: Math.min(info.zsize, e.size) });
            size += e.size; zsize += Math.min(info.zsize, e.size);
        }
        const cleaned = cleanDefinitions(raw);
        problems.push(...cleaned.problems);
        const info = cleanPackInfo(infoRaw, id);
        const hash = sha256(JSON.stringify({ info, defs: cleaned.defs, files: files.map(f => [f.path, f.hash]) })).slice(0, 32);
        const counts = Object.fromEntries(CATEGORIES.map(c => [c, cleaned.defs[c].length]));
        counts.textures = files.filter(f => f.path.startsWith('textures/')).length;
        counts.sounds = files.filter(f => f.path.startsWith('sounds/')).length;
        return { id, builtin, dir, info, hash, defs: cleaned.defs, files, size, zsize, counts, same, problems };
    }

    /** A pack, read (or as it was read, if nothing in its folder has changed). */
    function get(id) {
        id = cleanPackId(id);
        if (!id) return null;
        const now = Date.now();
        const cached = packCache.get(id);
        if (cached && now - cached.at < RESCAN_MS) return cached.pack;
        const where = folders().get(id);
        if (!where) { packCache.delete(id); return null; }
        const entries = walk(where.dir);
        const sig = `${where.dir}|${entries.map(e => `${e.rel}:${e.size}:${e.mtime}`).join('|')}`;
        if (cached?.sig === sig) { cached.at = now; return cached.pack; }
        let pack;
        try { pack = build(id, where, entries); } catch (e) { console.warn(`[gamepacks] ${id} could not be read:`, e?.message ?? e); return null; }
        packCache.set(id, { at: now, sig, pack });
        return pack;
    }

    /** Every pack, as the list of packs shows it. */
    function list() {
        const out = [];
        for (const id of folders().keys()) {
            const p = get(id);
            if (!p) continue;
            out.push({ id: p.id, ...p.info, builtin: p.builtin, hash: p.hash, size: p.size, zsize: p.zsize, files: p.files.length, counts: p.counts, problems: p.problems.slice(0, 20) });
        }
        return out.sort((a, b) => a.name.localeCompare(b.name));
    }

    /** What a game is told of a pack: everything but where it is on this disk. */
    function describe(id) {
        const p = get(id);
        if (!p) return null;
        const { dir: _dir, ...rest } = p;
        return rest;
    }

    /** Where one of a pack's files is on this disk, if it is one a pack may hold. */
    function filePath(id, rel) {
        const where = folders().get(cleanPackId(id));
        rel = String(rel ?? '').replace(/\\/g, '/');
        if (!where || !PACK_FILE.test(rel) || !packPathOk(rel)) return null;
        const abs = path.resolve(where.dir, ...rel.split('/'));
        if (!abs.startsWith(path.resolve(where.dir) + path.sep)) return null;
        try { return fs.statSync(abs).isFile() ? abs : null; } catch { return null; }
    }

    /** A file of a pack by its fingerprint, as it travels to an online guest: gzipped if that made it smaller. */
    function blob(id, hash) {
        const p = get(id);
        const f = p?.files.find(x => x.hash === hash);
        if (!f) return null;
        const data = fs.readFileSync(path.join(p.dir, ...f.path.split('/')));
        if (sha256(data) !== f.hash) return null;      // changed under us: the guest should ask again
        return { data: f.z ? zlib.gzipSync(data, { level: 9 }) : data, z: f.z };
    }

    /**
     * Take in a pack from a .zip (or .wwpack, which is one). Only what a pack
     * may hold is kept; a pack of the same name the player added before is
     * replaced. Throws an Error whose message says what was wrong.
     * @returns {{ id: string, replaced: boolean, skipped: number }}
     */
    function install(buf, nameHint = '') {
        const entries = readZip(buf);
        // Most zips of a pack hold its folder: what is inside it is the pack.
        let names = entries.map(e => e.name.replace(/\\/g, '/')).filter(n => !n.startsWith('__MACOSX/'));
        let strip = '';
        for (let i = 0; i < 2; i++) {
            const first = names[0]?.split('/')[0];
            if (!first || !names.every(n => n.startsWith(`${first}/`))) break;
            strip += `${first}/`;
            names = names.map(n => n.slice(first.length + 1));
        }
        const keep = [];
        let skipped = 0, total = 0;
        for (const e of entries) {
            const name = e.name.replace(/\\/g, '/');
            if (name.startsWith('__MACOSX/') || !name.startsWith(strip)) { skipped++; continue; }
            const rel = name.slice(strip.length);
            if (!packPathOk(rel)) { skipped++; continue; }
            if (e.usize > PACK_LIMITS.FILE_BYTES) throw new Error(`${rel} is larger than ${PACK_LIMITS.FILE_BYTES >> 20} MB`);
            total += e.usize;
            if (total > PACK_LIMITS.PACK_BYTES) throw new Error(`the pack is larger than ${PACK_LIMITS.PACK_BYTES >> 20} MB`);
            if (keep.length >= PACK_LIMITS.FILES) throw new Error(`the pack has more than ${PACK_LIMITS.FILES} files`);
            keep.push({ rel, e });
        }
        if (keep.length === 0) throw new Error('there is nothing in it a GamePack holds (blocks/, items/, textures/, sounds/ …)');
        const files = keep.map(({ rel, e }) => ({ rel, data: inflate(buf, e) }));
        let infoName = '';
        const info = files.find(f => INFO_FILES.includes(f.rel));
        if (info) { try { infoName = String(JSON.parse(info.data.toString('utf8').replace(/^﻿/, ''))?.name ?? ''); } catch { /* the name below */ } }
        const id = cleanPackId(infoName) || cleanPackId(strip.split('/')[0]) || cleanPackId(String(nameHint).replace(/\.(zip|wwpack)$/i, '')) || 'GamePack';

        const tmp = path.join(userDir, `.importing-${crypto.randomUUID()}`);
        try {
            for (const f of files) {
                const abs = path.join(tmp, ...f.rel.split('/'));
                fs.mkdirSync(path.dirname(abs), { recursive: true });
                fs.writeFileSync(abs, f.data);
            }
            const dest = path.join(userDir, id);
            const replaced = fs.existsSync(dest);
            if (replaced) fs.rmSync(dest, { recursive: true, force: true });
            fs.renameSync(tmp, dest);
            packCache.delete(id);
            return { id, replaced, skipped };
        } finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    }

    /** Delete a pack the player added (a shipped one cannot be). */
    function remove(id) {
        const where = folders().get(cleanPackId(id));
        if (!where || where.builtin) return false;
        fs.rmSync(where.dir, { recursive: true, force: true });
        packCache.delete(id);
        return true;
    }

    return { get, describe, list, filePath, blob, install, remove, has: (id) => folders().has(cleanPackId(id)), userDir };
}

// ── .zip ──────────────────────────────────────────────────────────────────────

/**
 * The entries of a zip file: `[{ name, method, csize, usize, start }]`. Plain
 * zips only — stored or deflated, not encrypted, not Zip64 — which is what
 * every system's "compress" makes of a folder of this size.
 */
export function readZip(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error('it is not a .zip file');
    let eocd = -1;
    for (let i = buf.length - 22, min = Math.max(0, buf.length - 22 - 65535); i >= min; i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('it is not a .zip file');
    const count = buf.readUInt16LE(eocd + 10), cdOff = buf.readUInt32LE(eocd + 16);
    if (count === 0xffff || cdOff === 0xffffffff) throw new Error('it is a Zip64 file, which is not supported: zip a smaller pack');
    if (count > PACK_LIMITS.FILES * 4) throw new Error('it holds too many files');
    const out = [];
    let p = cdOff;
    for (let n = 0; n < count; n++) {
        if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('the .zip file is damaged');
        const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10);
        const csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
        const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
        const local = buf.readUInt32LE(p + 42);
        const name = buf.toString(flags & 0x800 ? 'utf8' : 'latin1', p + 46, p + 46 + nlen);
        p += 46 + nlen + elen + clen;
        if (name.endsWith('/') || name.endsWith('\\')) continue;            // a folder
        if (flags & 1) throw new Error('it is encrypted');
        if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw new Error('the .zip file is damaged');
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        if (start + csize > buf.length) throw new Error('the .zip file is damaged');
        out.push({ name, method, csize, usize, start });
    }
    return out;
}

/** One entry's bytes, never more than it said it held. */
function inflate(buf, e) {
    const raw = buf.subarray(e.start, e.start + e.csize);
    if (e.method === 0) {
        if (raw.length !== e.usize) throw new Error(`${e.name} is damaged`);
        return Buffer.from(raw);
    }
    if (e.method !== 8) throw new Error(`${e.name} is compressed in a way that is not supported`);
    let out;
    try { out = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(1, e.usize) }); }
    catch { throw new Error(`${e.name} is damaged`); }
    if (out.length !== e.usize) throw new Error(`${e.name} is damaged`);
    return out;
}
