/**
 * A structure as a file — what a structure post copies out of the world and
 * builds into it again (world.js: *Structures*; the user, 2026-12-05: "copy
 * structures directly using a custom file format that Wonder World will
 * understand. In the near future, we'll add GamePack support for these files").
 * No Three.js, no DOM: the game, a test and, one day, the GamePack loader read
 * it alike.
 *
 * A `.wwstruct` file is one JSON object, gzipped:
 *
 *   {
 *     "format":  "wonderworld.structure",
 *     "version": 1,
 *     "name":    "Lighthouse",
 *     "size":    [w, h, d],          // blocks along x, y, z
 *     "offset":  [x, y, z],          // its low corner from the post that copied it
 *     "palette": ["AIR", "STONE", …],// block NAMES, not ids: a GamePack's ids may differ
 *     "blocks":  [n, i, n, i, …],    // runs: n cells of palette[i], x fastest, then z,
 *                                    // then y — a layer at a time, from the bottom
 *     "game":    "0.3.0",            // the version that wrote it (only for people)
 *     "created": "2026-12-05T…"      // (likewise)
 *   }
 *
 * A file of the same JSON not gzipped is read too (one written by hand or by a
 * tool). A block's name the game does not know is left out where it is built
 * (`unknown` says which), so a structure made with a GamePack's blocks still
 * builds without them. Nothing in a file is trusted: `decodeStructure` checks
 * every part of it, and `unpackStructure` how big it may grow.
 */

export const STRUCT_FORMAT = 'wonderworld.structure';
export const STRUCT_VERSION = 1;
export const STRUCT_EXT = '.wwstruct';
/**
 * The largest a structure can be, along x, y and z: the land a render distance
 * of 16 holds (33 chunks), and the world's height. A post has no limit of its
 * own (the user, 2026-12-08: "There should be no limit to the int input"):
 * what it copies or builds must be within the player's render distance
 * (world.js), which is what holds a box to a size. These are only what a file
 * may say.
 */
export const STRUCT_MOST = Object.freeze({ w: 528, h: 640, d: 528 });
/** … and blocks in all, at most (two bytes each, unpacked: 32 MB). */
export const STRUCT_CELLS_MOST = 1 << 24;
/** A file over this, packed, is not looked at … */
export const STRUCT_FILE_BYTES = 64 * 1024 * 1024;
/** … nor one that unpacks to more than this. */
export const STRUCT_JSON_BYTES = 160 * 1024 * 1024;
/** How far the box may be from its post, each way (in a file). */
export const STRUCT_REACH = 1000;
const PALETTE_MOST = 4096;
const NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;

export class StructureError extends Error {}

/** A structure's name as shown: printable, one line, at most 48 characters. */
export function cleanStructureName(s) {
    return String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 48);
}

/**
 * A structure in memory. `cells` are palette indices in the file's order
 * (index = x + w·(z + d·y)).
 * @returns {{ name: string, size: number[], offset: number[], palette: string[], cells: Uint16Array }}
 */
export function makeStructure(name, size, offset, palette, cells) {
    return { name: cleanStructureName(name), size: [...size], offset: [...offset], palette: [...palette], cells };
}

/** How many of a structure's cells are not air. */
export function solidCount(s) {
    const air = s.palette.indexOf('AIR');
    let n = 0;
    for (let i = 0; i < s.cells.length; i++) if (s.cells[i] !== air) n++;
    return n;
}

/** The structure as the file's JSON object (before gzip). */
export function encodeStructure(s, extra = {}) {
    const runs = [];
    const c = s.cells;
    for (let i = 0; i < c.length;) {
        const v = c[i];
        let j = i + 1;
        while (j < c.length && c[j] === v) j++;
        runs.push(j - i, v);
        i = j;
    }
    return {
        format: STRUCT_FORMAT, version: STRUCT_VERSION,
        name: cleanStructureName(s.name), size: [...s.size], offset: [...s.offset],
        palette: [...s.palette], blocks: runs,
        ...(extra.game ? { game: String(extra.game).slice(0, 32) } : {}),
        created: extra.created ?? new Date().toISOString(),
    };
}

const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

/** The file's JSON object as a structure: everything in it checked. Throws a StructureError saying what is wrong. */
export function decodeStructure(o) {
    const bad = (why) => { throw new StructureError(why); };
    if (!o || typeof o !== 'object' || Array.isArray(o)) bad('It is not a structure file.');
    if (o.format !== STRUCT_FORMAT) bad('It is not a Wonder World structure.');
    if (!Number.isInteger(o.version) || o.version < 1) bad('It does not say which version of the format it is.');
    if (o.version > STRUCT_VERSION) bad('It was made by a newer version of Wonder World.');
    const size = o.size;
    if (!Array.isArray(size) || size.length !== 3 || !int(size[0], 1, STRUCT_MOST.w) || !int(size[1], 1, STRUCT_MOST.h) || !int(size[2], 1, STRUCT_MOST.d)) {
        bad(`Its size is not one a structure can be (at most ${STRUCT_MOST.w} × ${STRUCT_MOST.h} × ${STRUCT_MOST.d}).`);
    }
    if (size[0] * size[1] * size[2] > STRUCT_CELLS_MOST) bad(`It has more blocks than a structure can (${STRUCT_CELLS_MOST.toLocaleString()}).`);
    let offset = [1, 0, 1];
    if (o.offset !== undefined) {
        if (!Array.isArray(o.offset) || o.offset.length !== 3 || !o.offset.every(v => int(v, -STRUCT_REACH, STRUCT_REACH))) bad('Its offset is not one a post can reach.');
        offset = [...o.offset];
    }
    const pal = o.palette;
    if (!Array.isArray(pal) || pal.length < 1 || pal.length > PALETTE_MOST || !pal.every(n => typeof n === 'string' && NAME_RE.test(n))) bad('Its list of blocks is not one of block names.');
    if (new Set(pal).size !== pal.length) bad('Its list of blocks names one twice.');
    const total = size[0] * size[1] * size[2];
    const runs = o.blocks;
    if (!Array.isArray(runs) || runs.length % 2 !== 0 || runs.length > total * 2) bad('Its blocks are not in runs.');
    const cells = new Uint16Array(total);
    let at = 0;
    for (let i = 0; i < runs.length; i += 2) {
        const n = runs[i], v = runs[i + 1];
        if (!int(n, 1, total - at) || !int(v, 0, pal.length - 1)) bad('Its blocks do not fit its size, or name a block it does not list.');
        cells.fill(v, at, at + n);
        at += n;
    }
    if (at !== total) bad('It has fewer blocks than its size says.');
    return makeStructure(typeof o.name === 'string' ? o.name : '', size, offset, pal, cells);
}

/** Gzip, by the platform's own stream (the browser's, or Node 18 and up). */
async function _gzip(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Gunzip, stopping as soon as it grows past `most` bytes (a file made to unpack to gigabytes). */
async function _gunzip(bytes, most) {
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const parts = [];
    let n = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            n += value.length;
            if (n > most) throw new StructureError('It unpacks to more than any structure can be.');
            parts.push(value);
        }
    } catch (e) {
        reader.cancel().catch(() => {});
        if (e instanceof StructureError) throw e;
        throw new StructureError('It is damaged: it cannot be unpacked.');
    }
    const out = new Uint8Array(n);
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
}

/** The structure as the bytes of a `.wwstruct` file. */
export async function packStructure(s, extra = {}) {
    return _gzip(new TextEncoder().encode(JSON.stringify(encodeStructure(s, extra))));
}

/** The bytes of a `.wwstruct` file (or of its JSON) as a structure. Throws a StructureError saying what is wrong. */
export async function unpackStructure(bytes) {
    if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
    if (bytes.length === 0) throw new StructureError('The file is empty.');
    if (bytes.length > STRUCT_FILE_BYTES) throw new StructureError('The file is larger than any structure can be.');
    const json = bytes[0] === 0x1f && bytes[1] === 0x8b ? await _gunzip(bytes, STRUCT_JSON_BYTES) : bytes;
    let o;
    try { o = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json)); }
    catch { throw new StructureError('It is not a structure file.'); }
    return decodeStructure(o);
}

/** Bytes as base64 and back, for sending a structure to the other games in a world. */
export function toBase64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
}
export function fromBase64(b64) {
    const s = atob(b64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
}
