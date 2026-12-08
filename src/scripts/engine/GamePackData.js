/**
 * GamePackData — what a GamePack is made of, checked, and how packs are laid
 * over the game's own definitions.
 *
 * A GamePack is a folder (or a .zip of one) of data and files: definitions
 * in `blocks/`, `items/`, `biomes/`, `entities/`, `recipes/` and `terrain/`,
 * one JSON a definition, as in the game's own `data/`; and files under
 * `textures/` and `sounds/`, laid out as `data/textures/` and `data/sounds/`
 * are — a pack's `textures/blocks/Grass.png` is the game's
 * `data/textures/blocks/Grass.png` while the pack is in use. A world names the
 * packs it uses (`packs` in its world.json), first the one with the last word.
 *
 * Packs come from strangers (a guest downloads the host's), so nothing in one
 * is code, and everything is checked before it is used: names and ids of the
 * shapes the game uses, file paths that stay inside the game's data, sizes
 * within reason. A definition that fails is left out, and said so.
 *
 * Used by the server (server/gamepacks.js), the page (GamePacks.js) and the
 * tests: no DOM, no Node.
 */

export const CATEGORIES = ['blocks', 'items', 'biomes', 'entities', 'recipes', 'terrain'];

/** What tells two definitions of a category apart: a pack's definition with the same one changes the game's. */
export const KEY_OF = { blocks: 'id', items: 'id', biomes: 'name', entities: 'id', recipes: 'id', terrain: 'name' };

/** Limits on a pack, and on what a guest is asked to download. */
export const PACK_LIMITS = {
    DEFS_PER_CATEGORY: 4096,
    DEF_BYTES: 64 * 1024,           // one definition, as JSON
    FILES: 4000,
    FILE_BYTES: 32 * 1024 * 1024,   // one file
    PACK_BYTES: 256 * 1024 * 1024,  // a whole pack, unpacked
    PACKS_PER_WORLD: 16,
    ONLINE_BYTES: 96 * 1024 * 1024, // what an online guest may be asked to download, after compression
};

/** A pack's id (its folder's name): a few plain characters. */
export const PACK_ID = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,47}$/;
export function cleanPackId(raw) {
    const id = String(raw ?? '').replace(/[^A-Za-z0-9 _.-]/g, '').replace(/\s+/g, ' ').replace(/^[ ._-]+/, '').trim().slice(0, 48);
    return PACK_ID.test(id) ? id : '';
}
/** A world's list of packs: ids, each once, at most PACKS_PER_WORLD. */
export function cleanPackList(raw) {
    const out = [];
    for (const v of Array.isArray(raw) ? raw : []) {
        const id = typeof v === 'string' && PACK_ID.test(v) ? v : '';
        if (id && !out.includes(id)) out.push(id);
        if (out.length >= PACK_LIMITS.PACKS_PER_WORLD) break;
    }
    return out;
}

const SEG = "[A-Za-z0-9 _.()'+-]+";
/** A file a pack may carry, by its path inside the pack: pictures and sounds (and the JSON that goes with mob textures). Nothing a browser would run. */
export const PACK_FILE = new RegExp(`^(textures|sounds)/(?:${SEG}/){0,4}${SEG}\\.(png|jpe?g|webp|gif|ogg|wav|mp3|m4a|flac|json)$`, 'i');
/** A definition file: one category's folder, one JSON. */
export const DEF_FILE = new RegExp(`^(${CATEGORIES.join('|')})/${SEG}\\.json$`);
/**
 * The pack's own description. `gamepack.json` is the older single-file form (the packs that
 * came with the game before there were GamePacks): its name is read, and nothing else — the
 * lists of blocks and biomes in one are whole copies of the game as it was, not changes to it.
 */
export const INFO_FILES = ['pack.json', 'gamepack.json'];

/** Is this path inside a pack one that may be kept? (No segment may be only dots.) */
export function packPathOk(rel) {
    const s = String(rel ?? '');
    if (s.split('/').some(seg => /^\.+$/.test(seg))) return false;
    return PACK_FILE.test(s) || DEF_FILE.test(s) || INFO_FILES.includes(s);
}

/** Where a pack's file stands in for the game's own: `textures/blocks/X.png` → `data/textures/blocks/X.png`. */
export const packDataPath = (rel) => `data/${rel}`;

const MIME = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
    ogg: 'audio/ogg', wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', flac: 'audio/flac', json: 'application/json',
};
export const mimeOf = (p) => MIME[String(p).slice(String(p).lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream';

/**
 * A path to one of the game's files, as the game names it ("data/textures/…"):
 * no leading "./" or "/", no "." or "..", forward slashes. null if it would
 * leave the game's folder.
 */
export function normalizeAssetPath(p) {
    let s = String(p ?? '').replace(/\\/g, '/');
    if (/^[a-z]+:/i.test(s)) return null;          // a URL of its own (blob:, data:, http:)
    if (s.includes('%')) { try { s = decodeURIComponent(s); } catch { /* as it is */ } }
    const out = [];
    for (const part of s.split('?')[0].split('/')) {
        if (part === '' || part === '.') continue;
        if (part === '..') { if (!out.length) return null; out.pop(); continue; }
        out.push(part);
    }
    return out.join('/');
}

// ── Checking what a pack says ─────────────────────────────────────────────────

const PATTERNS = {
    blocks: { id: (v) => Number.isInteger(v) && v >= 0 && v <= 65535, name: (v) => typeof v === 'string' && /^[A-Z0-9_]{1,64}$/.test(v) },
    items: { id: (v) => typeof v === 'string' && /^[a-z0-9_]{1,64}$/.test(v) },
    biomes: { name: (v) => typeof v === 'string' && /^[A-Z0-9_]{1,64}$/.test(v) },
    entities: { id: (v) => typeof v === 'string' && /^[a-z0-9_]{1,40}$/.test(v) },
    recipes: { id: (v) => typeof v === 'string' && /^[A-Za-z0-9_:.-]{1,80}$/.test(v) },
    terrain: { name: (v) => typeof v === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(v) },
};

/** A copy of parsed JSON with no keys that could reach an object's prototype, and no deeper than it need be. */
function plain(v, depth = 0) {
    if (depth > 24) return undefined;
    if (Array.isArray(v)) return v.slice(0, 10000).map(x => plain(x, depth + 1));
    if (v && typeof v === 'object') {
        const out = {};
        for (const [k, x] of Object.entries(v)) {
            if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
            const y = plain(x, depth + 1);
            if (y !== undefined) out[k] = y;
        }
        return out;
    }
    if (typeof v === 'string') return v.slice(0, 4096);
    if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
    return typeof v === 'boolean' || v === null ? v : undefined;
}

/** A texture file a block names, if it stays among the game's textures. */
function textureOk(file) {
    if (typeof file !== 'string' || !/^[A-Za-z0-9 _.()'+\/-]{1,160}$/.test(file)) return false;
    const p = normalizeAssetPath(`data/textures/blocks/${file}`);
    return !!p && p.startsWith('data/textures/');
}
/** An item's icon, if it is one of the game's files (or a pack's, standing in for one). */
function iconOk(icon) {
    if (typeof icon !== 'string' || !/^[A-Za-z0-9 _.()'+\/-]{1,200}$/.test(icon)) return false;
    const p = normalizeAssetPath(icon);
    return !!p && p.startsWith('data/textures/');
}

/**
 * One definition, checked: a plain object with a key of the right shape, and
 * nothing in it that points outside the game's files. `{ def }` or `{ why }`.
 */
export function cleanDefinition(category, raw) {
    if (!CATEGORIES.includes(category)) return { why: 'not a category' };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { why: 'not an object' };
    let text;
    try { text = JSON.stringify(raw); } catch { return { why: 'not JSON' }; }
    if (text.length > PACK_LIMITS.DEF_BYTES) return { why: 'too large' };
    const def = plain(raw);
    const key = KEY_OF[category];
    for (const [field, ok] of Object.entries(PATTERNS[category])) {
        // A definition that changes one of the game's needs only its key (a block may be named by its id alone).
        if (field !== key && def[field] === undefined) continue;
        if (!ok(def[field])) return { why: `${field} ${JSON.stringify(def[field] ?? null)} is not allowed` };
    }
    if (category === 'blocks') {
        if (def.texture !== undefined && !textureOk(def.texture)) delete def.texture;
        if (def.textures !== undefined) {
            if (!def.textures || typeof def.textures !== 'object' || Array.isArray(def.textures)) delete def.textures;
            else for (const [face, f] of Object.entries(def.textures)) if (!textureOk(f)) delete def.textures[face];
        }
    }
    if (category === 'items' && def.icon !== undefined && def.icon !== null && !iconOk(def.icon)) delete def.icon;
    if (category === 'entities') {
        if (def.model !== undefined && !(typeof def.model === 'string' && /^[a-z0-9_]{1,40}$/.test(def.model))) delete def.model;
        if (def.skin !== undefined && !(typeof def.skin === 'string' && /^[a-z0-9_]{1,40}$/.test(def.skin))) delete def.skin;
    }
    if (def.replace !== undefined) def.replace = def.replace === true;
    if (def.remove !== undefined) def.remove = def.remove === true;
    return { def };
}

/**
 * All of a pack's definitions, checked: `{ defs: { blocks: […], … }, problems: [text] }`.
 * @param {Record<string, unknown[]>} raw  definitions by category, as read
 */
export function cleanDefinitions(raw) {
    const defs = Object.fromEntries(CATEGORIES.map(c => [c, []])), problems = [];
    for (const cat of CATEGORIES) {
        const list = Array.isArray(raw?.[cat]) ? raw[cat] : [];
        for (const item of list) {
            if (defs[cat].length >= PACK_LIMITS.DEFS_PER_CATEGORY) { problems.push(`${cat}: more than ${PACK_LIMITS.DEFS_PER_CATEGORY}; the rest left out`); break; }
            const { def, why } = cleanDefinition(cat, item);
            if (def) defs[cat].push(def);
            else if (problems.length < 50) problems.push(`${cat}: ${why}`);
        }
    }
    return { defs, problems };
}

/** What a pack says of itself (pack.json): short plain text. */
export function cleanPackInfo(raw, fallbackName = 'GamePack') {
    const text = (v, n) => String(typeof v === 'string' || typeof v === 'number' ? v : '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
    return {
        name: text(raw?.name, 48) || text(fallbackName, 48) || 'GamePack',
        version: text(raw?.version, 24),
        author: text(raw?.author, 48),
        description: text(raw?.description, 300),
    };
}

// ── Laying packs over the game ────────────────────────────────────────────────

/**
 * The game's definitions with packs laid over them. `packs` is in the world's
 * order: the first has the last word. A pack's definition with the key of one
 * already there changes only the fields it names (`"replace": true`: the whole
 * definition is its); with a new key it is added. `"remove": true` takes one
 * away — anything but a block, whose id may be in the world's saved land.
 *
 * @param {Record<string, object[]>} base   the game's own definitions
 * @param {{ defs: Record<string, object[]> }[]} packs
 * @returns {{ defs: Record<string, object[]>, changed: Record<string, Set<string|number>> }}
 */
export function mergePacks(base, packs) {
    const defs = {}, changed = {};
    for (const cat of CATEGORIES) {
        const key = KEY_OF[cat], map = new Map(), order = [], touched = new Set();
        for (const d of base?.[cat] ?? []) {
            const k = d?.[key];
            if (k === undefined || map.has(k)) continue;
            map.set(k, d); order.push(k);
        }
        for (let i = (packs?.length ?? 0) - 1; i >= 0; i--) {
            for (const d of packs[i]?.defs?.[cat] ?? []) {
                const k = d?.[key];
                if (k === undefined) continue;
                const { replace, remove, ...def } = d;
                if (remove) {
                    if (cat !== 'blocks' && map.delete(k)) touched.add(k);
                    continue;
                }
                const had = map.get(k);
                // Something new has to be whole: a block with its name as well as its id.
                if (!had && Object.keys(PATTERNS[cat]).some(f => def[f] === undefined)) continue;
                map.set(k, had && !replace ? { ...had, ...def } : def);
                if (!had) order.push(k);
                touched.add(k);
            }
        }
        const seen = new Set();
        defs[cat] = order.filter(k => map.has(k) && !seen.has(k) && seen.add(k)).map(k => map.get(k));
        changed[cat] = touched;
    }
    return { defs, changed };
}

/** cyrb53: 53 well-mixed bits of a string. A fingerprint, not a secret. */
function hash53(str, seed) {
    let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < str.length; i++) {
        const c = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 2654435761);
        h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/**
 * Which packs, in which order, at which version: '' for none. Two games with
 * the same key have the same packs laid over the game the same way.
 * @param {{ id: string, hash: string }[]} packs
 */
export function packsKey(packs) {
    if (!packs?.length) return '';
    const text = packs.map(p => `${p.id}@${p.hash}`).join('|');
    return hash53(text, 3).toString(16).padStart(14, '0') + hash53(text, 4).toString(16).padStart(14, '0');
}

/** A size as a person reads it. */
export function sizeText(bytes) {
    const b = Math.max(0, Number(bytes) || 0);
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(b < 10240 ? 1 : 0)} KB`;
    return `${(b / 1024 / 1024).toFixed(b < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}
