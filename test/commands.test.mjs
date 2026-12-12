// Commands (engine/Commands.js): a line of chat beginning with "/" — read, checked
// against who typed it, and done through what the world says it can do. Here
// the world is a handful of functions that note what they were asked.
import { CommandRunner, parseCommand, cleanChat, CHAT_MAX, parseSelector, entityMatches } from '../src/scripts/engine/Commands.js';

let failures = 0;
function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? '  — ' + detail : ''}`);
    if (!ok) failures++;
}

/** A world with its owner (Alex), an operator-to-be (Big Al) and a guest (Bo), and a note of everything asked of it. */
function world() {
    const w = {
        people: [
            { id: 1, name: 'Alex', x: 0, y: 70, z: 0, owner: true },
            { id: 2, name: 'Big Al', x: 100, y: 64, z: -40, owner: false },
            { id: 3, name: 'Bo', x: -8, y: 80, z: 8, owner: false },
        ],
        ops: new Set(), acts: [], said: [], told: [], hours: 9, days: 0, weather: 'dynamic', mobs: [], blocks: [], kicked: [], pvp: true,
        // The living mobs this game has (what /kill's selectors see), what was killed, and which filters the other games were sent.
        herd: [
            { id: 11, type: 'cow', x: 3, y: 70, z: 0, health: 10, tags: ['passive', 'land', 'grazing'] },
            { id: 12, type: 'cow', x: 30, y: 70, z: 0, health: 4, tags: ['passive', 'land', 'hurt'] },
            { id: 13, type: 'pig', x: 0, y: 70, z: 6, health: 10, tags: ['passive', 'land', 'fleeing'] },
            { id: 14, type: 'pig', x: -50, y: 70, z: 0, health: null, tags: ['passive', 'land'] },   // another game's
        ],
        killed: [], elsewhere: [],
        // The world's settings, as /settings sees them, and what it was asked to change.
        settings: { name: 'Home', gameMode: 'SURVIVAL', difficulty: 'NORMAL', daylightCycle: true, weatherCycle: true, pvp: true },
    };
    // Who a player is does not change with their name: an operator is kept by that.
    for (const p of w.people) p.key = 'k' + p.id;
    w.run = new CommandRunner({
        players: () => w.people,
        isOp: (p) => w.ops.has(p.key),
        setOp: (p, on) => { const key = p.key ?? w.people.find(q => q.name.toLowerCase() === p.name.toLowerCase())?.key; if (on) w.ops.add(key); else w.ops.delete(key); },
        ops: () => w.people.filter(p => w.ops.has(p.key)).map(p => p.name),
        kick: (id) => (id === 3 ? (w.kicked.push(id), true) : false),
        pvp: () => w.pvp, setPvp: (on) => { w.pvp = on; },
        act: (id, a) => w.acts.push([id, a]),
        hours: () => w.hours, setHours: (h) => { w.hours = h; },
        // The clock moved either way: past midnight the days played go with it (below zero too).
        addHours: (d) => { const t = w.hours + d, whole = Math.floor(t / 24); w.hours = t - whole * 24; w.days += whole; },
        days: () => w.days,
        weathers: () => ['dynamic', 'sunny', 'heavy_rain', 'thunderstorm'],
        setWeather: (id) => { w.weather = id; },
        weatherCycle: () => w.settings.weatherCycle,
        settings: () => ({ ...w.settings }),
        setSetting: (k, v) => (Object.hasOwn(w.settings, k) ? (w.settings[k] = v, true) : false),
        mobs: () => ['cow', 'pig'],
        summon: (t, x, y, z) => { w.mobs.push([t, x, y, z]); return true; },
        entities: () => w.herd.filter(m => !w.killed.includes(m.id)),
        killMob: (id) => (w.killed.includes(id) ? false : (w.killed.push(id), true)),
        killMobsElsewhere: (f) => { w.elsewhere.push(f); return 2; },
        hasItem: (id) => ['torch', 'wood_log', 'stone'].includes(id),
        setBlock: (x, y, z, name) => (['STONE', 'AIR'].includes(name) ? (w.blocks.push([x, y, z, name]), true) : false),
        seed: () => 4242,
        reply: (actor, text) => w.told.push([actor.id, text]),
        announce: (text) => w.said.push(text),
    });
    w.as = (name, text) => w.run.run(w.people.find(p => p.name === name), text);
    return w;
}

// ── Reading a line ───────────────────────────────────────────────────────────
{
    const c = parseCommand('/give "Big Al" torch 4');
    check('a line is split into its words, a quoted name staying whole', c.name === 'give' && c.args.join('|') === 'Big Al|torch|4');
    check('what does not begin with a slash is not a command', parseCommand('hello /there') === null && parseCommand('/') === null);
    check('chat is one line, without control characters, and no longer than it may be',
        cleanChat('a\nb\u0000c') === 'a b c' && cleanChat('x'.repeat(999)).length === CHAT_MAX && cleanChat(null) === '');
}

// ── Who may ──────────────────────────────────────────────────────────────────
{
    const w = world();
    w.as('Bo', '/time set noon');
    check('a player without operator status may not change the world', w.hours === 9 && w.said.length === 0 && /operator/.test(w.told.at(-1)?.[1] ?? ''), w.told.at(-1)?.[1]);
    check('… and is told so alone', w.told.at(-1)[0] === 3);
    w.as('Bo', '/op Bo');
    check('… nor give it to themselves', w.ops.size === 0);
    w.as('Bo', '/list');
    check('… but may ask who is here', /Alex\*, Big Al, Bo/.test(w.told.at(-1)[1]), w.told.at(-1)[1]);
    w.as('Bo', '/help');
    check('… and is shown only what they may use', /\/help/.test(w.told.at(-2)[1]) && !/\/give/.test(w.told.at(-2)[1]), w.told.at(-2)[1]);

    w.as('Alex', '/time set noon');
    check('the world\'s owner always may', w.hours === 12 && /Alex set the time to 12:00/.test(w.said.at(-1)));
    w.as('Alex', '/op big');
    check('the owner gives operator status, by the beginning of a name', w.ops.has('k2') && /made Big Al an operator/.test(w.said.at(-1)));
    w.people[1].name = 'Albert';
    w.as('Albert', '/time set 15');
    check('… which a change of name does not lose', w.hours === 15);
    w.people[1].name = 'Big Al';
    w.as('Big Al', '/weather heavy_rain');
    check('… and an operator may then change the world', w.weather === 'heavy_rain' && /Big Al set the weather to heavy rain/.test(w.said.at(-1)), w.said.at(-1));
    w.as('Alex', '/deop "Big Al"');
    w.as('Big Al', '/weather sunny');
    check('… until it is taken away', !w.ops.has('k2') && w.weather === 'heavy_rain');
    w.as('Alex', '/op Alex');
    check('the owner is not made an operator twice', w.ops.size === 0);
}

// ── What they do ─────────────────────────────────────────────────────────────
{
    const w = world();
    w.as('Alex', '/time add 20');
    check('time is added round the clock', Math.abs(w.hours - 5) < 1e-9 && /05:00/.test(w.said.at(-1)), `${w.hours}`);
    check('… and past midnight the days played go up', w.days === 1 && /day 1/.test(w.said.at(-1)), `${w.days} ${w.said.at(-1)}`);
    w.as('Alex', '/time add -54');
    check('the clock put back past midnight takes days off, below zero too', w.days === -2 && Math.abs(w.hours - 23) < 1e-9, `${w.days} ${w.hours}`);
    w.as('Alex', '/time add 1');
    check('… and forward again', w.days === -1 && Math.abs(w.hours) < 1e-9, `${w.days} ${w.hours}`);
    w.as('Alex', '/time');
    check('/time alone says the hour and the days played', /00:00. Days played: -1/.test(w.told.at(-1)[1]), w.told.at(-1)?.[1]);
    w.as('Alex', '/time add 5');
    w.as('Alex', '/time set 99');
    check('a time that is none is refused, with how it is used', Math.abs(w.hours - 5) < 1e-9 && /^Usage: \/time/.test(w.told.at(-1)[1]));
    w.as('Alex', '/weather snowballs');
    check('a weather there is none of is refused', w.weather === 'dynamic' && /no weather/.test(w.told.at(-1)[1]));
    w.as('Alex', '/weather Thunderstorm');
    check('weather is taken in any case', w.weather === 'thunderstorm');

    w.as('Alex', '/gamemode build');
    check('a mode with no name is for whoever asked', w.acts.at(-1)[0] === 1 && w.acts.at(-1)[1].k === 'mode' && w.acts.at(-1)[1].mode === 'CREATIVE');
    w.as('Alex', '/gm sp Bo');
    check('… and with one, for that player, in their own game', w.acts.at(-1)[0] === 3 && w.acts.at(-1)[1].mode === 'SPECTATOR' && /put Bo in Ghost mode/.test(w.said.at(-1)), w.said.at(-1));
    w.as('Alex', '/gamemode flying');
    check('a mode there is none of does nothing', w.acts.length === 2);

    w.as('Alex', '/tp Bo');
    check('/tp <player> goes to them', w.acts.at(-1)[0] === 1 && w.acts.at(-1)[1].x === -8 && w.acts.at(-1)[1].y === 80);
    w.as('Alex', '/tp ~ ~10 ~-2');
    check('"~" is where the player stands', w.acts.at(-1)[1].x === 0 && w.acts.at(-1)[1].y === 80 && w.acts.at(-1)[1].z === -2);
    w.as('Alex', '/tp Bo "Big Al"');
    check('/tp <who> <player> sends one to another', w.acts.at(-1)[0] === 3 && w.acts.at(-1)[1].x === 100);
    w.as('Alex', '/tp Bo 5 90 5');
    check('/tp <who> <x> <y> <z> sends them to a place', w.acts.at(-1)[0] === 3 && w.acts.at(-1)[1].y === 90);
    const n = w.acts.length;
    w.as('Alex', '/tp 1e9 0 0'); w.as('Alex', '/tp x y z'); w.as('Alex', '/tp Nobody'); w.as('Alex', '/tp');
    check('nowhere, nonsense and nobody move no one', w.acts.length === n);

    w.as('Alex', '/give torch 16');
    check('/give <item> <count> hands it to whoever asked', w.acts.at(-1)[0] === 1 && w.acts.at(-1)[1].item === 'torch' && w.acts.at(-1)[1].n === 16);
    w.as('Alex', '/give Bo wood_log 3');
    check('… or, the player first, to them', w.acts.at(-1)[0] === 3 && w.acts.at(-1)[1].item === 'wood_log' && w.acts.at(-1)[1].n === 3);
    w.as('Alex', '/give stone Bo');
    check('… or one, with the player last', w.acts.at(-1)[0] === 3 && w.acts.at(-1)[1].n === 1);
    const g = w.acts.length;
    w.as('Alex', '/give dragon_egg'); w.as('Alex', '/give torch 100000'); w.as('Alex', '/give torch 2 Nobody');
    check('no such item, too many, or nobody: nothing is handed over', w.acts.length === g);

    w.as('Alex', '/heal Bo'); w.as('Alex', '/kill');
    check('healing and killing reach the right game', w.acts.at(-2)[0] === 3 && w.acts.at(-2)[1].k === 'heal' && w.acts.at(-1)[0] === 1 && w.acts.at(-1)[1].k === 'kill');

    w.as('Alex', '/summon cow 3');
    check('mobs are summoned round whoever asked, not on one spot', w.mobs.length === 3 && new Set(w.mobs.map(m => `${m[1].toFixed(1)},${m[3].toFixed(1)}`)).size === 3 && w.mobs.every(m => Math.hypot(m[1], m[3]) > 1.5));
    w.as('Alex', '/summon dragon'); w.as('Alex', '/summon cow 500');
    check('… and not what there is none of, nor a herd', w.mobs.length === 3);

    w.as('Alex', '/setblock ~ ~-1 ~ stone');
    check('a block is put where it is said', w.blocks.at(-1).join() === '0,69,0,STONE');
    w.as('Alex', '/setblock 0 0 0 cheese');
    check('… and an unknown block is not', w.blocks.length === 1 && /no block/.test(w.told.at(-1)[1]));

    w.as('Alex', '/kick Bo');
    check('a player is sent away', w.kicked.join() === '3' && /removed Bo/.test(w.said.at(-1)));
    w.as('Alex', '/kick Alex'); w.as('Alex', '/kick Nobody');
    check('… but not oneself, nor nobody', w.kicked.length === 1);
    w.as('Alex', '/pvp off');
    check('PvP is turned off, and on again', w.pvp === false && (w.as('Alex', '/pvp on'), w.pvp === true) && (w.as('Alex', '/pvp maybe'), w.pvp === true));

    w.as('Alex', '/say dinner is ready');
    check('/say tells everyone', w.said.at(-1) === '[Alex] dinner is ready');
    w.as('Alex', '/seed');
    check('/seed answers the one who asked', w.told.at(-1)[0] === 1 && /4242/.test(w.told.at(-1)[1]));
    check('an unknown command says so', w.as('Alex', '/dance') === true && /no command/.test(w.told.at(-1)[1]));
    check('… and one that is a property of every object is not a command', (w.as('Alex', '/constructor'), /no command/.test(w.told.at(-1)[1])) && (w.as('Alex', '/help toString'), /no command/.test(w.told.at(-1)[1])));
    check('a line that is not a command is not run', w.as('Alex', 'hello') === false);
}

// ── /kill and its selectors ──────────────────────────────────────────────────
{
    const sel = parseSelector('@e[type=!player, name="Big Al",limit=2]');
    check('a selector is read, a quoted value keeping its comma-free spaces and a "!" kept',
        sel.base === 'e' && sel.args.length === 3 && sel.args[0].join('=') === 'type=!player' && sel.args[1][1] === '"Big Al"', JSON.stringify(sel));
    check('… and what is not one says so', typeof parseSelector('@x') === 'string' && typeof parseSelector('@e[type]') === 'string' && typeof parseSelector('e') === 'string');

    const kills = (w) => w.acts.filter(a => a[1].k === 'kill').map(a => a[0]).sort().join();
    let w = world();
    w.as('Alex', '/kill @a');
    check('@a is every player, the one who asked included', kills(w) === '1,2,3' && w.killed.length === 0 && /Alex killed themselves, Big Al and Bo/.test(w.said.at(-1)), w.said.at(-1));

    w = world();
    w.as('Alex', '/kill @p');
    check('@p is the nearest player — whoever asked, as in Minecraft', kills(w) === '1' && /ended it all/.test(w.said.at(-1)));
    w.as('Alex', '/kill @p[name=!Alex]');
    check('… unless left out: then the next nearest', kills(w) === '1,3', kills(w));

    w = world();
    w.as('Alex', '/kill @r');
    check('@r is one player at random', w.acts.length === 1 && [1, 2, 3].includes(w.acts[0][0]));

    w = world();
    w.as('Alex', '/kill @e[type=cow]');
    check('@e[type=cow] is every cow, and nobody else', w.killed.sort().join() === '11,12' && w.acts.length === 0 && /Alex killed 2 × cow/.test(w.said.at(-1)), w.said.at(-1));
    check('… and the other games are asked for theirs, with the same filter', w.elsewhere.length === 1 && w.elsewhere[0].types.join() === 'cow');
    w.as('Alex', '/kill @e[distance=20..,type=!player]');
    const sent = JSON.parse(JSON.stringify(w.elsewhere.at(-1)));
    check('… an open range surviving the trip as JSON', entityMatches(sent, { type: 'pig', name: 'pig', x: -50, y: 70, z: 0, tags: [] }) && !entityMatches(sent, { type: 'pig', x: 0, y: 70, z: 6, tags: [] }), JSON.stringify(sent.dist));

    w = world();
    w.as('Alex', '/kill @e pig');
    check('a mob after the selector is its type', w.killed.sort().join() === '13,14' && w.acts.length === 0 && /2 × pig/.test(w.said.at(-1)), w.said.at(-1));

    w = world();
    w.as('Alex', '/kill @e[type=!player,distance=..10]');
    check('distance= is from whoever asked', w.killed.sort().join() === '11,13' && w.acts.length === 0 && /a cow and a pig|a pig and a cow/.test(w.said.at(-1)), w.said.at(-1));
    w.as('Alex', '/kill @e[type=!player, distance=20..]');
    check('… either way, and a selector with spaces inside is put back together', w.killed.sort().join() === '11,12,13,14', w.killed.join());

    w = world();
    w.as('Alex', '/kill @n[type=!player]');
    check('@n is the nearest entity', w.killed.join() === '11' && w.elsewhere.length === 0);
    w.as('Alex', '/kill @n');
    check('… whoever asked, if nothing leaves them out', kills(w) === '1');

    w = world();
    w.as('Alex', '/kill @e tag=fleeing');
    check('tag= says what a mob is doing', w.killed.join() === '13' && w.acts.length === 0);
    w.as('Alex', '/kill @e[type=cow,health=..5]');
    check('health= takes the weak ones (not another game\'s, whose health is not known here)', w.killed.join() === '13,12');
    w.as('Alex', '/kill @e[type=!player,sort=furthest,limit=1]');
    check('sort= and limit=', w.killed.at(-1) === 14 && w.killed.length === 3);

    w = world();
    w.as('Alex', '/kill @e[type=!player,x=0,y=60,z=0,dx=5,dy=20,dz=7]');
    check('dx, dy, dz make a box from x, y, z', w.killed.sort().join() === '11,13', w.killed.join());

    w = world();
    w.as('Alex', '/kill @e');
    check('@e is every player and every mob', kills(w) === '1,2,3' && w.killed.length === 4 && /killed themselves, Big Al, Bo, 2 × cow and 2 × pig/.test(w.said.at(-1)), w.said.at(-1));

    w = world();
    const before = w.told.length;
    w.as('Alex', '/kill @e[type=dragon]'); w.as('Alex', '/kill @x'); w.as('Alex', '/kill @e[colour=red]');
    w.as('Alex', '/kill @p[type=cow]'); w.as('Alex', '/kill @e[limit=0]'); w.as('Alex', '/kill @e cheese');
    check('nonsense kills nothing and says why', w.acts.length === 0 && w.killed.length === 0 && w.told.length === before + 6
        && /no mob "dragon"/.test(w.told[before][1]) && /players only/.test(w.told[before + 3][1]), w.told.slice(before).map(t => t[1]).join(' | '));
    w.as('Alex', '/kill @e[type=cow,distance=..1]');
    check('… and nothing matching says so, not "killed nothing"', w.killed.length === 0 && w.said.length === 0 && /other players/.test(w.told.at(-1)[1]), w.told.at(-1)[1]);

    w = world();
    w.as('Alex', '/kill Big Al');
    check('a name with a space needs no quotes', kills(w) === '2' && /struck Big Al down/.test(w.said.at(-1)));
    w.as('Alex', '/kill cow');
    check('… and a mob\'s name for a player\'s says how to kill mobs', kills(w) === '2' && /@e\[type=cow\]/.test(w.told.at(-1)[1]));
    w.as('Bo', '/kill @e');
    check('… and only an operator may', w.killed.length === 0 && /operator/.test(w.told.at(-1)[1]));

    // The filter is plain data: another game asks the same of the mobs it runs.
    const f = { types: ['pig'], notTypes: [], names: [], notNames: [], tags: [], notTags: ['fleeing'], ox: 0, oy: 70, oz: 0, dist: [0, 100], health: null, box: null };
    check('another game reads the filter the same way', entityMatches(JSON.parse(JSON.stringify(f)), { type: 'pig', name: 'pig', x: -50, y: 70, z: 0, tags: [] })
        && !entityMatches(f, { type: 'pig', name: 'pig', x: 0, y: 70, z: 6, tags: ['fleeing'] }) && !entityMatches(f, { type: 'cow', x: 0, y: 70, z: 0 }));
}

// ── /settings ────────────────────────────────────────────────────────────────
{
    const w = world();
    w.as('Bo', '/settings pvp off');
    check('/settings is for operators', w.settings.pvp === true && /operator/.test(w.told.at(-1)[1]));
    w.as('Alex', '/settings');
    check('/settings alone lists the world\'s settings', /name "Home" · gamemode survive · difficulty normal · daylightcycle on · weathercycle on · pvp on/.test(w.told.at(-2)[1]), w.told.at(-2)?.[1]);
    w.as('Alex', '/settings difficulty');
    check('… and with a setting, says what it is', /difficulty is normal/.test(w.told.at(-1)[1]));
    w.as('Alex', '/settings difficulty hard');
    check('the world\'s owner may change one', w.settings.difficulty === 'HARD' && /Alex set the world's difficulty to hard/.test(w.said.at(-1)));
    w.as('Alex', '/settings gamemode c'); w.as('Alex', '/settings weather_cycle off'); w.as('Alex', '/settings daylight off');
    check('… by its name or a short one', w.settings.gameMode === 'CREATIVE' && w.settings.weatherCycle === false && w.settings.daylightCycle === false);
    w.as('Alex', '/settings name My Big World');
    check('a name of several words is taken whole', w.settings.name === 'My Big World');
    const before = w.said.length;
    w.as('Alex', '/settings pvp maybe'); w.as('Alex', '/settings colour blue'); w.as('Alex', '/settings difficulty hard'); w.as('Alex', '/settings constructor x');
    check('nonsense, a setting there is none of, and no change are refused, and nothing is announced',
        w.said.length === before && /Usage/.test(w.told.at(-4)[1]) && /no setting/.test(w.told.at(-3)[1]) && /already/.test(w.told.at(-2)[1]) && /no setting/.test(w.told.at(-1)[1]));
    w.as('Alex', '/op Big Al'); w.as('Big Al', '/settings pvp off');
    check('an operator may change them too', w.settings.pvp === false);
    w.as('Alex', '/weather sunny');
    check('/weather says when it stays so (the Weather Cycle off)', /stays so/.test(w.said.at(-1)));
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
