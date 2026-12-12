// Structures as files (engine/StructureFile.js): what a structure post copies
// out of the world and builds again. A structure packed and unpacked is the
// same structure, a hand-written one is read, and a file that is not one — or
// is one made to do harm — is refused with a reason, never half read.
import {
    makeStructure, encodeStructure, decodeStructure, packStructure, unpackStructure, solidCount,
    toBase64, fromBase64, StructureError, STRUCT_FORMAT, STRUCT_MOST, STRUCT_FILE_BYTES, STRUCT_JSON_BYTES,
} from '../src/scripts/engine/StructureFile.js';

let failures = 0;
function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? '  — ' + detail : ''}`);
    if (!ok) failures++;
}
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
async function refused(bytes) {
    try { await unpackStructure(bytes); return null; } catch (e) { return e instanceof StructureError ? e.message : `not a StructureError: ${e}`; }
}
const json = (o) => new TextEncoder().encode(JSON.stringify(o));

// A little house: a floor of planks, walls of stone with a door gap, air inside.
const W = 5, H = 4, D = 6;
const pal = ['AIR', 'STONE', 'WOODEN_PLANKS', 'GLASS'];
const cells = new Uint16Array(W * H * D);
for (let y = 0; y < H; y++) for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
    const i = x + W * (z + D * y);
    const wall = x === 0 || z === 0 || x === W - 1 || z === D - 1;
    cells[i] = y === 0 ? 2 : !wall ? 0 : (x === 2 && z === 0 && y < 3) ? 0 : y === 2 && x === 0 ? 3 : 1;
}
const house = makeStructure('  Little\nhouse ', [W, H, D], [2, 0, -3], pal, cells);

{
    const bytes = await packStructure(house, { game: '0.3.0' });
    const back = await unpackStructure(bytes);
    check('a structure packed and unpacked is the same structure',
        back.name === 'Little house' && same(back.size, house.size) && same(back.offset, house.offset)
        && same(back.palette, pal) && same(back.cells, cells),
        JSON.stringify({ name: back.name, size: back.size, offset: back.offset }));
    check('… and is gzipped', bytes[0] === 0x1f && bytes[1] === 0x8b, `${bytes[0]} ${bytes[1]}`);
    check('… in runs, so a big block of one thing is small', encodeStructure(makeStructure('x', [64, 64, 64], [0, 0, 0], ['STONE'], new Uint16Array(64 ** 3))).blocks.length === 2);
    check('how many of its cells are not air', solidCount(house) === cells.filter(v => v !== 0).length);
    const b64 = toBase64(bytes);
    check('base64 there and back (as it goes to the other games)', same(fromBase64(b64), bytes));
}

{
    // Written by hand: plain JSON, no offset (a post puts it beside itself), a GamePack's block among the game's.
    const o = { format: STRUCT_FORMAT, version: 1, name: 'Column', size: [1, 3, 1], palette: ['STONE', 'MY_PACK_LAMP'], blocks: [2, 0, 1, 1] };
    const s = await unpackStructure(json(o));
    check('a structure written by hand as plain JSON is read', same(s.cells, [0, 0, 1]) && same(s.offset, [1, 0, 1]) && s.palette[1] === 'MY_PACK_LAMP');
}

{
    const good = encodeStructure(house);
    const bad = async (name, change) => {
        const o = structuredClone(good);
        change(o);
        const why = await refused(json(o));
        check(`refused: ${name}`, !!why, 'it was read');
        return why;
    };
    await bad('not a structure at all', o => { o.format = 'something.else'; });
    const newer = await bad('made by a newer version', o => { o.version = 99; });
    check('… and says so', /newer/.test(newer ?? ''), newer);
    await bad('too big', o => { o.size = [STRUCT_MOST.w + 1, 1, 1]; o.blocks = [STRUCT_MOST.w + 1, 0]; });
    await bad('no size', o => { delete o.size; });
    await bad('a size that is not whole numbers', o => { o.size = [5, 4.5, 6]; });
    await bad('fewer blocks than its size', o => { o.blocks[0] -= 1; });
    await bad('more blocks than its size', o => { o.blocks.push(1, 0); });
    await bad('a block the list does not have', o => { o.blocks[1] = 99; });
    await bad('a run of nothing', o => { o.blocks.unshift(0, 0); });
    await bad('a list of blocks that are not names', o => { o.palette = ['AIR', '../../etc', 'x', 'y']; });
    await bad('a block named twice', o => { o.palette = ['AIR', 'STONE', 'STONE', 'GLASS']; });
    await bad('a name that would reach an object\'s prototype', o => { o.palette = ['__proto__', 'STONE', 'B', 'C']; });
    await bad('an offset out of a post\'s reach', o => { o.offset = [100000, 0, 0]; });
    await bad('more blocks than a structure can have', o => { o.size = [512, 640, 512]; o.blocks = [512 * 640 * 512, 0]; });
    check('refused: not JSON', !!(await refused(new TextEncoder().encode('hello'))));
    check('refused: empty', !!(await refused(new Uint8Array(0))));
    check('refused: gzip that is damaged', !!(await refused(new Uint8Array([0x1f, 0x8b, 8, 0, 1, 2, 3, 4, 5]))));
    check('refused: a file larger than any structure', !!(await refused(new Uint8Array(STRUCT_FILE_BYTES + 1))));
    // A file that unpacks to far more than any structure: more spaces than a structure may unpack to, gzipped to a few hundred kilobytes.
    const bomb = await (async () => {
        const stream = new Blob([new Uint8Array(STRUCT_JSON_BYTES + 8 * 1024 * 1024).fill(32)]).stream().pipeThrough(new CompressionStream('gzip'));
        return new Uint8Array(await new Response(stream).arrayBuffer());
    })();
    const why = await refused(bomb);
    check(`refused: a small file that unpacks to ${Math.round(STRUCT_JSON_BYTES / 1048576) + 8} MB (${Math.round(bomb.length / 1024)} KB packed)`, /more than/.test(why ?? ''), why);
    try { decodeStructure(null); check('refused: nothing', false); } catch (e) { check('refused: nothing', e instanceof StructureError); }
}

console.log(failures ? `\n${failures} FAILED` : '\nALL PASS');
process.exit(failures ? 1 : 0);
