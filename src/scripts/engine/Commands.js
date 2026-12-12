/**
 * Commands — what a line of chat beginning with "/" does.
 *
 * They are run in one place: the game of the world's owner (the host of a
 * session). A guest's command is sent there as it was typed; that game looks
 * at who sent it, and whether they may, and does it. So there is one answer to
 * "is this player an operator", and one game changing the world — the others
 * see what came of it the way they see anything else the host's game does (the
 * clock, the weather, a block, a mob), or are told to do their part (`act`: a
 * player's own game is the one that moves them, hands them things, changes
 * their mode).
 *
 * Most commands need **operator status**. The world's owner always has it and
 * gives it with /op (or from the Players panel); it is kept with the world —
 * by who the player is (their `key`), not by what they are called, so a
 * change of name neither loses it nor hands it to somebody else of that name.
 *
 * This file knows nothing of the game itself: it reads a line, checks it, and
 * calls `api` — what world.js says the world can do:
 *
 *   players()                 → [{ id, name, key, x, y, z, owner }], everyone in the world
 *                               (two of one name: the later is "Name#2")
 *   isOp(player) → boolean;   setOp(player, on) — a player, or { name } for one
 *                               who is not here (to take it away);  ops() → [name]
 *   kick(playerId) → boolean  send a player away (the host's game can)
 *   pvp() / setPvp(on)        whether players can hurt each other
 *   act(playerId, action)     do something to one player, in their own game:
 *                             { k: 'mode', mode } | { k: 'tp', x, y, z } |
 *                             { k: 'give', item, n } | { k: 'heal' } | { k: 'kill' }
 *   hours() / setHours(h)     the time of day, 0 … 24
 *   addHours(h)               move the clock h hours either way: the days played go with it
 *   days()                    the world's days played (midnights passed; below zero allowed)
 *   weathers() → [id];  setWeather(id)      ('dynamic' is always one of them: the weather
 *                             the land would have); weatherCycle() → whether it goes on
 *                             changing by itself afterwards
 *   settings() → { name, gameMode, difficulty, daylightCycle, weatherCycle, pvp }
 *   setSetting(key, value)    change one of them, as the World Settings screen would
 *                             (saved with the world and put to work at once)
 *   mobs() → [type];    summon(type, x, y, z) → boolean
 *   entities() → [{ id, type, x, y, z, health, tags }]   the living mobs this game has
 *                             (health null where it is not known: another game runs it)
 *   killMob(id) → boolean     kill one of them, as a blow would (it drops what it would)
 *   killMobsElsewhere(filter) → number   ask every other game to kill the mobs it runs
 *                             that `filter` takes in (entityMatches); how many were asked
 *   hasItem(id) → boolean
 *   setBlock(x, y, z, NAME) → boolean
 *   seed() → number
 *   reply(actor, text)        a line for the player who asked, alone
 *   announce(text)            a line for everyone
 *
 * An `actor` is who asked: { id, name, x, y, z, owner } (owner: the world's).
 */

export const CHAT_MAX = 200;        // characters in a line of chat

// The modes are called Survive, Build and Ghost (the ids kept in worlds stay
// SURVIVAL, CREATIVE and SPECTATOR). The old names are still understood, and
// nowhere offered.
const MODES = { survive: 'SURVIVAL', s: 'SURVIVAL', build: 'CREATIVE', b: 'CREATIVE', ghost: 'SPECTATOR', g: 'SPECTATOR',
    survival: 'SURVIVAL', creative: 'CREATIVE', c: 'CREATIVE', spectator: 'SPECTATOR', sp: 'SPECTATOR' };
const MODE_NAMES = { SURVIVAL: 'Survive', CREATIVE: 'Build', SPECTATOR: 'Ghost' };
const DIFFICULTIES = { peaceful: 'PEACEFUL', p: 'PEACEFUL', easy: 'EASY', e: 'EASY', normal: 'NORMAL', n: 'NORMAL', hard: 'HARD', h: 'HARD' };
const ON_OFF = { on: true, off: false, true: true, false: false, yes: true, no: false, 1: true, 0: false };
const onOff = (v) => ON_OFF[String(v).toLowerCase()];
/**
 * What /settings can change: the world's own settings, the ones on its World
 * Settings screen. `key` is the setting's name in world.json, `read` turns
 * what was typed into its value (undefined: not a value it can have), `show`
 * writes a value for the chat.
 */
const WORLD_SETTINGS = {
    name:          { key: 'name', usage: '<name>', read: (v) => String(v).replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40) || undefined, show: (v) => `"${v}"` },
    gamemode:      { key: 'gameMode', usage: '<survive|build|ghost>', read: (v) => MODES[String(v).toLowerCase()], show: (v) => (MODE_NAMES[v] ?? String(v)).toLowerCase() },
    difficulty:    { key: 'difficulty', usage: '<peaceful|easy|normal|hard>', read: (v) => DIFFICULTIES[String(v).toLowerCase()], show: (v) => String(v).toLowerCase() },
    daylightcycle: { key: 'daylightCycle', usage: '<on|off>', read: onOff, show: (v) => (v ? 'on' : 'off') },
    weathercycle:  { key: 'weatherCycle', usage: '<on|off>', read: onOff, show: (v) => (v ? 'on' : 'off') },
    pvp:           { key: 'pvp', usage: '<on|off>', read: onOff, show: (v) => (v ? 'on' : 'off') },
};
const SETTING_ALIASES = { mode: 'gamemode', gm: 'gamemode', daylight: 'daylightcycle', daycycle: 'daylightcycle', timecycle: 'daylightcycle', dodaylightcycle: 'daylightcycle', weatherchange: 'weathercycle', doweathercycle: 'weathercycle', worldname: 'name' };
const TIMES = { sunrise: 6, dawn: 6, morning: 8, day: 9, noon: 12, midday: 12, afternoon: 15, sunset: 18, dusk: 18, night: 21, midnight: 0 };
const GIVE_MAX = 640, SUMMON_MAX = 16;

/** A line of text as chat may carry it: one line, no control characters, not too long. */
export function cleanChat(text) {
    return String(text ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, CHAT_MAX);
}

/** "/give "Big Al" torch 4" → { name: 'give', args: ['Big Al', 'torch', '4'] }; null if it is not a command. */
export function parseCommand(text) {
    text = cleanChat(text);
    if (text[0] !== '/') return null;
    const args = [];
    for (const m of text.slice(1).matchAll(/"([^"]*)"|(\S+)/g)) args.push(m[1] ?? m[2]);
    if (!args.length) return null;
    return { name: args.shift().toLowerCase(), args };
}

const clock = (h) => {
    const m = Math.round((((h % 24) + 24) % 24) * 60) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
const title = (s) => s.replace(/_/g, ' ');

// ── Target selectors ─────────────────────────────────────────────────────────
//
// As Minecraft writes them: @a every player, @p the nearest player, @r a
// player at random, @e every entity (players and mobs), @n the nearest
// entity, @s whoever asked — each with arguments in brackets if wanted,
// @e[type=cow,distance=..10,limit=3,sort=nearest]. "Nearest" is to where the
// command is run from, so @p and @n are whoever asked unless the arguments
// leave them out (@n[type=!player]), as in Minecraft.

const SELECTORS = {
    a: { players: true, sort: 'arbitrary', limit: Infinity },
    p: { players: true, sort: 'nearest', limit: 1 },
    r: { players: true, sort: 'random', limit: 1 },
    e: { players: false, sort: 'arbitrary', limit: Infinity },
    n: { players: false, sort: 'nearest', limit: 1 },
    s: { self: true, sort: 'arbitrary', limit: 1 },
};
const SELECTOR_LIST = '@a, @e, @p, @r, @n or @s';
const SORTS = ['nearest', 'furthest', 'random', 'arbitrary'];
const ARGS = 'type, name, tag, distance, health, x, y, z, dx, dy, dz, limit, sort';

/**
 * What `tag=` can ask about a mob (Minecraft's tags are its scoreboard's; here
 * they are what the mob is and what it is doing): its kind's behaviour
 * (passive, defensive), where it lives (aquatic, land), and whether it is
 * running for its life (fleeing), coming for someone (angry), grazing, or hurt.
 * A player has none of them.
 */
export const MOB_TAGS = ['passive', 'defensive', 'aquatic', 'land', 'fleeing', 'angry', 'grazing', 'hurt'];

/**
 * "10", "..10", "5..", "5..10" → [min, max]; null if it is none of those. An
 * open end is ±1e12, not ±Infinity: a filter goes to other games as JSON,
 * which writes Infinity as null.
 */
const OPEN = 1e12;
function range(text) {
    const m = /^(-?\d+(?:\.\d+)?)?(\.\.)?(-?\d+(?:\.\d+)?)?$/.exec(String(text).trim());
    if (!m || (m[1] === undefined && m[3] === undefined)) return null;
    if (!m[2]) return [Number(m[1]), Number(m[1])];
    const r = [m[1] === undefined ? -OPEN : Number(m[1]), m[3] === undefined ? OPEN : Number(m[3])];
    return r[0] <= r[1] ? r : null;
}

const unquote = (v) => (v.length >= 2 && v[0] === '"' && v.at(-1) === '"' ? v.slice(1, -1) : v);
const named = (s) => String(s ?? '').toLowerCase().replace(/_/g, ' ');

/** "a=1, b="x, y"" → ['a=1', 'b="x, y"']: split at the commas outside quotes. */
function splitArgs(s) {
    const out = [];
    let cur = '', quoted = false;
    for (const ch of s) {
        if (ch === '"') quoted = !quoted;
        if (ch === ',' && !quoted) { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out.map(a => a.trim()).filter(Boolean);
}

/**
 * A target selector read: "@e[type=cow,limit=2]" → { base: 'e', args: [['type', 'cow'], ['limit', '2']] }
 * (a value keeps its "!" in front, if it has one). A string says what is wrong.
 */
export function parseSelector(text) {
    const m = /^@([a-z])(?:\[([^\]]*)\])?$/i.exec(String(text).trim());
    if (!m) return `"${text}" is not a selector: ${SELECTOR_LIST}, with [arguments] after it if wanted.`;
    const base = m[1].toLowerCase();
    if (!Object.hasOwn(SELECTORS, base)) return `There is no selector "@${base}": ${SELECTOR_LIST}.`;
    const args = [];
    for (const part of splitArgs(m[2] ?? '')) {
        const eq = part.indexOf('=');
        if (eq < 1) return `"${part}" should be argument=value (${ARGS}).`;
        args.push([part.slice(0, eq).trim().toLowerCase(), part.slice(eq + 1).trim()]);
    }
    return { base, args };
}

/**
 * Whether an entity is one a selector's filter takes in. The filter is plain
 * data (CommandRunner._filter), so another game can be sent it and ask the
 * same of the mobs it runs. An entity: { type ('player' or the mob's), name,
 * x, y, z, health (null: not known), tags }.
 */
export function entityMatches(f, e) {
    if (!f || !e) return false;
    const types = f.types ?? [], names = f.names ?? [], tags = e.tags ?? [];
    if (types.length && !types.includes(e.type)) return false;
    if ((f.notTypes ?? []).includes(e.type)) return false;
    const name = named(e.name);
    if (names.some(n => named(n) !== name)) return false;
    if ((f.notNames ?? []).some(n => named(n) === name)) return false;
    if (!(f.tags ?? []).every(t => tags.includes(t)) || (f.notTags ?? []).some(t => tags.includes(t))) return false;
    if (f.health && !(e.health >= f.health[0] && e.health <= f.health[1])) return false;
    if (f.dist) {
        const d = Math.hypot(e.x - f.ox, e.y - f.oy, e.z - f.oz);
        if (!(d >= f.dist[0] && d <= f.dist[1])) return false;
    }
    if (f.box) {
        const [x0, y0, z0, x1, y1, z1] = f.box;
        if (!(e.x >= x0 && e.x <= x1 && e.y >= y0 && e.y <= y1 && e.z >= z0 && e.z <= z1)) return false;
    }
    return true;
}

/** "a cow", "3 × cow" */
const counted = (n, type) => (n === 1 ? `${/^[aeiou]/.test(type) ? 'an' : 'a'} ${title(type)}` : `${n} × ${title(type)}`);
/** ['a', 'b', 'c'] → "a, b and c" */
const listed = (parts) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`);

export class CommandRunner {
    constructor(api) {
        this.api = api;
        const c = (usage, help, op, run) => ({ usage, help, op, run });
        this.commands = {
            help:      c('/help [command]', 'What the commands are, or how one is used.', false, this._help),
            list:      c('/list', 'Who is in the world.', false, this._list),
            seed:      c('/seed', 'The seed this world was made from.', false, this._seed),
            ops:       c('/ops', 'Who has operator status.', false, this._ops),
            say:       c('/say <text>', 'Say something to everyone, as an announcement.', true, this._say),
            op:        c('/op <player>', 'Give a player operator status.', true, this._op),
            deop:      c('/deop <player>', 'Take it away again.', true, this._deop),
            kick:      c('/kick <player>', 'Send a player away. They are not let back in while the world stays open.', true, this._kick),
            pvp:       c('/pvp <on|off>', 'Whether players can hurt each other.', true, this._pvp),
            time:      c('/time set <day|noon|sunset|night|midnight|0-24>  ·  /time add <hours>', 'Change the time of day (adding past midnight changes the days played; /time alone says both).', true, this._time),
            weather:   c('/weather <type>', 'Change the weather now. With the Weather Cycle on it goes on changing by itself afterwards ("dynamic": whatever the land would have now).', true, this._weather),
            settings:  c('/settings  ·  /settings <setting>  ·  /settings <setting> <value>', 'See or change the world\'s settings: ' + Object.entries(WORLD_SETTINGS).map(([n, d]) => `${n} ${d.usage}`).join(', ') + '.', true, this._settings),
            gamemode:  c('/gamemode <survive|build|ghost> [player]', 'Change how a player plays.', true, this._gamemode),
            tp:        c('/tp <player>  ·  /tp <x> <y> <z>  ·  /tp <who> <player>  ·  /tp <who> <x> <y> <z>', 'Move a player. "~" is where they are now: ~ ~10 ~ is ten blocks up.', true, this._tp),
            give:      c('/give <item> [count] [player]', 'Hand a player some of an item.', true, this._give),
            heal:      c('/heal [player]', 'Make a player well, fed and rested.', true, this._heal),
            kill:      c('/kill [player|@a|@e|@p|@r|@n|@s][arguments] [mob|tag …]',
                'Kill players or mobs. @e[type=cow,distance=..20] is every cow within 20 blocks; /kill @e pig is every pig. Arguments: ' + ARGS + '. Tags: ' + MOB_TAGS.join(', ') + '.', true, this._kill),
            summon:    c('/summon <mob> [count]', 'Bring mobs to where you stand.', true, this._summon),
            setblock:  c('/setblock <x> <y> <z> <block>', 'Put a block somewhere ("air" removes one).', true, this._setblock),
        };
        this.aliases = { setting: 'settings', worldsettings: 'settings', gm: 'gamemode', teleport: 'tp', '?': 'help', players: 'list', who: 'list' };
    }

    /** Run what `actor` typed. Returns true if it was a command (known or not). */
    run(actor, text) {
        const cmd = parseCommand(text);
        if (!cmd) return false;
        const name = this.aliases[cmd.name] ?? cmd.name;
        const def = Object.hasOwn(this.commands, name) ? this.commands[name] : null;
        if (!def) { this.api.reply(actor, `There is no command "/${cmd.name}". /help lists them.`); return true; }
        if (def.op && !this.mayOp(actor)) { this.api.reply(actor, `/${name} needs operator status.`); return true; }
        try {
            const said = def.run.call(this, actor, cmd.args);
            if (said === false) this.api.reply(actor, `Usage: ${def.usage}`);
        } catch (err) {
            this.api.reply(actor, `/${name} did not work: ${err?.message ?? err}`);
        }
        return true;
    }

    /** May this player use the operators' commands? The world's owner always may. */
    mayOp(actor) { return !!actor?.owner || (!!actor && this.api.isOp(actor)); }

    // ── Reading arguments ─────────────────────────────────────────────────────

    /** The player a name means: the name itself (any case), or the one name it begins. null: nobody, or more than one. */
    _player(name) {
        if (typeof name !== 'string' || !name) return null;
        const all = this.api.players(), n = name.toLowerCase();
        const exact = all.find(p => p.name.toLowerCase() === n);
        if (exact) return exact;
        const begin = all.filter(p => p.name.toLowerCase().startsWith(n));
        return begin.length === 1 ? begin[0] : null;
    }

    /** The player named, or — with no name — whoever asked. Says so, and returns null, if there is no such player. */
    _target(actor, name) {
        if (name === undefined) return this.api.players().find(p => p.id === actor.id) ?? actor;
        const p = this._player(name);
        if (!p) this.api.reply(actor, `There is no player "${name}" here.`);
        return p;
    }

    /** A coordinate: a number, or "~" (where `at` is) with an offset after it. NaN if it is neither. */
    _coord(text, at) {
        if (typeof text !== 'string') return NaN;
        if (text[0] === '~') { const d = text.length > 1 ? Number(text.slice(1)) : 0; return at + d; }
        return text.trim() === '' ? NaN : Number(text);
    }

    _place(args, at) {
        const x = this._coord(args[0], at.x), y = this._coord(args[1], at.y), z = this._coord(args[2], at.z);
        if (![x, y, z].every(Number.isFinite) || Math.abs(x) > 2e6 || Math.abs(z) > 2e6 || y < -200 || y > 2000) return null;
        return { x, y, z };
    }

    /**
     * A selector's arguments as a filter (plain data: see entityMatches), with
     * how many to take and in what order. `at`: where the command is run from.
     * A string says what is wrong.
     */
    _filter(base, args, at) {
        const mobs = this.api.mobs(), sel = SELECTORS[base];
        const f = { types: [], notTypes: [], names: [], notNames: [], tags: [], notTags: [], ox: at.x, oy: at.y, oz: at.z, dist: null, health: null, box: null };
        let sort = sel.sort, limit = sel.limit;
        const vol = {};
        for (const [key, raw] of args) {
            const neg = raw.startsWith('!'), v = unquote(neg ? raw.slice(1).trim() : raw);
            switch (key) {
                case 'type': {
                    const t = v.toLowerCase().replace(/^minecraft:/, '');
                    if (t !== 'player' && !mobs.includes(t)) return `There is no mob "${v}". Types: player, ${mobs.join(', ')}.`;
                    (neg ? f.notTypes : f.types).push(t);
                    break;
                }
                case 'name':
                    if (!v) return 'name= wants a name.';
                    (neg ? f.notNames : f.names).push(v);
                    break;
                case 'tag': {
                    const t = v.toLowerCase();
                    if (!MOB_TAGS.includes(t)) return `There is no tag "${v}". Tags: ${MOB_TAGS.join(', ')}.`;
                    (neg ? f.notTags : f.tags).push(t);
                    break;
                }
                case 'distance': case 'health': {
                    const r = neg ? null : range(v);
                    if (!r) return `${key}= wants a number or a range: 10, ..10, 5.., 5..10.`;
                    if (key === 'distance' && r[0] < 0 && r[0] !== -OPEN) return 'A distance cannot be less than nothing.';
                    f[key === 'distance' ? 'dist' : 'health'] = r;
                    break;
                }
                case 'x': case 'y': case 'z': {
                    const n = this._coord(v, at[key]);
                    if (neg || !Number.isFinite(n)) return `${key}= wants a number.`;
                    f['o' + key] = n;
                    break;
                }
                case 'dx': case 'dy': case 'dz': {
                    const n = v.trim() === '' ? NaN : Number(v);
                    if (neg || !Number.isFinite(n)) return `${key}= wants a number.`;
                    vol[key] = n;
                    break;
                }
                case 'limit': {
                    const n = Number(v);
                    if (neg || !Number.isInteger(n) || n < 1) return 'limit= wants a whole number, 1 or more.';
                    if (sel.self) return '@s is only ever whoever asked: it takes no limit.';
                    limit = n;
                    break;
                }
                case 'sort': {
                    const s = v.toLowerCase();
                    if (neg || !SORTS.includes(s)) return `sort= is ${SORTS.join(', ')}.`;
                    if (sel.self) return '@s is only ever whoever asked: it takes no sort.';
                    sort = s;
                    break;
                }
                default:
                    return `There is no selector argument "${key}". Arguments: ${ARGS}.`;
            }
        }
        if (sel.players && f.types.some(t => t !== 'player')) return `@${base} picks players only: @e or @n picks mobs.`;
        // A box from x, y, z out by dx, dy, dz (one block more each way it reaches, as in Minecraft).
        if (vol.dx !== undefined || vol.dy !== undefined || vol.dz !== undefined) {
            const [dx, dy, dz] = [vol.dx ?? 0, vol.dy ?? 0, vol.dz ?? 0];
            f.box = [Math.min(f.ox, f.ox + dx), Math.min(f.oy, f.oy + dy), Math.min(f.oz, f.oz + dz),
                Math.max(f.ox, f.ox + dx) + 1, Math.max(f.oy, f.oy + dy) + 1, Math.max(f.oz, f.oz + dz) + 1];
        }
        return { f, sort, limit };
    }

    /**
     * Who and what a selector means: { list, f, every } — the entities, the
     * filter they were picked by, and whether it takes in every one that
     * matches (no limit), so that other games may be asked for theirs. `extra`:
     * words after the selector — a mob ("cow"), "player", a tag ("fleeing"),
     * or argument=value — each as if it were one more argument in the brackets.
     */
    _select(actor, text, extra = []) {
        const sel = parseSelector(text);
        if (typeof sel === 'string') return sel;
        for (const word of extra) {
            const eq = word.indexOf('='), w = word.toLowerCase();
            if (eq > 0) sel.args.push([w.slice(0, eq), word.slice(eq + 1)]);
            else if (w === 'player' || w === 'players') sel.args.push(['type', 'player']);
            else if (this.api.mobs().includes(w)) sel.args.push(['type', w]);
            else if (MOB_TAGS.includes(w)) sel.args.push(['tag', w]);
            else return `"${word}" is not a mob, a tag or argument=value. Mobs: ${this.api.mobs().join(', ')}. Tags: ${MOB_TAGS.join(', ')}.`;
        }
        const me = this._target(actor);
        const read = this._filter(sel.base, sel.args, me);
        if (typeof read === 'string') return read;
        const { f, sort, limit } = read, def = SELECTORS[sel.base];

        const players = this.api.players().map(p => ({ ...p, type: 'player', player: true, health: null, tags: [] }));
        let list = def.self ? players.filter(p => p.id === actor.id) : players;
        if (!def.players && !def.self) {
            for (const m of this.api.entities?.() ?? []) list.push({ ...m, name: m.type, player: false, tags: m.tags ?? [] });
        }
        list = list.filter(e => entityMatches(f, e));

        const d2 = (e) => (e.x - f.ox) ** 2 + (e.y - f.oy) ** 2 + (e.z - f.oz) ** 2;
        if (sort === 'nearest') list.sort((a, b) => d2(a) - d2(b));
        else if (sort === 'furthest') list.sort((a, b) => d2(b) - d2(a));
        else if (sort === 'random') {
            for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
        }
        if (list.length > limit) list.length = limit;
        return { list, f, every: limit === Infinity && !def.players && !def.self };
    }

    // ── The commands ──────────────────────────────────────────────────────────

    _help(actor, [name]) {
        if (name) {
            const n = name.replace(/^\//, '').toLowerCase(), def = this.commands[this.aliases[n] ?? n];
            if (!def || !Object.hasOwn(this.commands, this.aliases[n] ?? n)) return void this.api.reply(actor, `There is no command "/${n}".`);
            this.api.reply(actor, `${def.usage} — ${def.help}${def.op ? ' (operators)' : ''}`);
            return;
        }
        const op = this.mayOp(actor);
        const names = Object.entries(this.commands).filter(([, d]) => op || !d.op).map(([n]) => `/${n}`);
        this.api.reply(actor, `Commands: ${names.join('  ')}`);
        this.api.reply(actor, op ? '/help <command> says how one is used.' : 'Most commands need operator status: the world\'s owner gives it with /op.');
    }

    _list(actor) {
        const all = this.api.players();
        this.api.reply(actor, `${all.length} here: ${all.map(p => p.name + (this.api.isOp(p) || p.owner ? '*' : '')).join(', ')}   (* operator)`);
    }

    _seed(actor) { this.api.reply(actor, `Seed: ${this.api.seed()}`); }

    _ops(actor) {
        const ops = this.api.ops();
        this.api.reply(actor, ops.length ? `Operators, besides the world's owner: ${ops.join(', ')}` : 'Only the world\'s owner is an operator.');
    }

    _say(actor, args) {
        if (!args.length) return false;
        this.api.announce(`[${actor.name}] ${args.join(' ')}`);
    }

    _op(actor, [name]) {
        if (!name) return false;
        const p = this._target(actor, name);
        if (!p) return;
        if (p.owner) return void this.api.reply(actor, `${p.name} owns this world, and is an operator already.`);
        if (this.api.isOp(p)) return void this.api.reply(actor, `${p.name} is an operator already.`);
        this.api.setOp(p, true);
        this.api.announce(`${actor.name} made ${p.name} an operator.`);
    }

    _deop(actor, [name]) {
        if (!name) return false;
        // Someone who is not here now can still have it taken away, by their whole name.
        const p = this._player(name), who = p?.name ?? name;
        if (p?.owner) return void this.api.reply(actor, 'The world\'s owner is always an operator.');
        const is = p ? this.api.isOp(p) : this.api.ops().some(n => n.toLowerCase() === name.toLowerCase());
        if (!is) return void this.api.reply(actor, `${who} is not an operator.`);
        this.api.setOp(p ?? { name }, false);
        this.api.announce(`${actor.name} took operator status from ${who}.`);
    }

    _kick(actor, [name]) {
        if (!name) return false;
        const p = this._target(actor, name);
        if (!p) return;
        if (p.id === actor.id) return void this.api.reply(actor, 'You cannot send yourself away. Save & Quit is the way out.');
        if (p.owner) return void this.api.reply(actor, 'The world\'s owner cannot be sent away from it.');
        if (!this.api.kick(p.id)) return void this.api.reply(actor, `${p.name} could not be sent away.`);
        this.api.announce(`${actor.name} removed ${p.name} from the game.`);
    }

    _pvp(actor, [how]) {
        if (how === undefined) return void this.api.reply(actor, `PvP is ${this.api.pvp() ? 'on: players can hurt each other' : 'off'}.`);
        const on = { on: true, off: false, true: true, false: false, yes: true, no: false }[String(how).toLowerCase()];
        if (on === undefined) return false;
        this.api.setPvp(on);
        this.api.announce(`${actor.name} turned PvP ${on ? 'on: players can hurt each other' : 'off'}.`);
    }

    _time(actor, [what, value]) {
        let h;
        if (what === 'set') {
            h = Object.hasOwn(TIMES, String(value).toLowerCase()) ? TIMES[String(value).toLowerCase()] : Number(value);
            if (value === undefined || !(h >= 0 && h <= 24)) return false;
        } else if (what === 'add') {
            // Past midnight, either way, the days played go with it (and may go below zero).
            const d = Number(value);
            if (value === undefined || !Number.isFinite(d) || Math.abs(d) > 100000) return false;
            const was = this.api.days?.() ?? 0;
            if (this.api.addHours) this.api.addHours(d);
            else this.api.setHours((((this.api.hours() + d) % 24) + 24) % 24);
            const now = this.api.days?.() ?? was;
            const moved = now !== was ? `, day ${now}` : '';
            return void this.api.announce(`${actor.name} moved the time ${d < 0 ? 'back' : 'on'} ${Math.abs(d)} hour${Math.abs(d) === 1 ? '' : 's'}, to ${clock(this.api.hours())}${moved}.`);
        } else if (what === undefined) {
            const days = this.api.days?.();
            return void this.api.reply(actor, `It is ${clock(this.api.hours())}${Number.isFinite(days) ? `. Days played: ${days}` : ''}.`);
        } else return false;
        this.api.setHours(h % 24);
        this.api.announce(`${actor.name} set the time to ${clock(h)}.`);
    }

    _weather(actor, [type]) {
        const all = this.api.weathers();
        if (!type) return void this.api.reply(actor, `Weather: ${all.join(', ')}`);
        const want = type.toLowerCase();
        const id = all.find(w => w === want) ?? all.find(w => w.replace(/_/g, '') === want.replace(/[_-]/g, ''));
        if (!id) return void this.api.reply(actor, `There is no weather "${type}". /weather lists them.`);
        this.api.setWeather(id);
        const after = this.api.weatherCycle?.() === false ? ' It stays so: the Weather Cycle is off.' : '';
        this.api.announce((id === 'dynamic' ? `${actor.name} let the weather be what the land would have now.` : `${actor.name} set the weather to ${title(id)}.`) + after);
    }

    _settings(actor, [name, ...rest]) {
        const now = this.api.settings?.();
        if (!now) return void this.api.reply(actor, 'This world\'s settings cannot be reached from here.');
        if (name === undefined) {
            this.api.reply(actor, 'World settings: ' + Object.entries(WORLD_SETTINGS).map(([n, d]) => `${n} ${d.show(now[d.key])}`).join(' · '));
            this.api.reply(actor, '/settings <setting> <value> changes one.');
            return;
        }
        const n = String(name).toLowerCase().replace(/[_-]/g, '');
        const id = SETTING_ALIASES[n] ?? n;
        const def = Object.hasOwn(WORLD_SETTINGS, id) ? WORLD_SETTINGS[id] : null;
        if (!def) return void this.api.reply(actor, `There is no setting "${name}". The settings are: ${Object.keys(WORLD_SETTINGS).join(', ')}.`);
        if (!rest.length) return void this.api.reply(actor, `${id} is ${def.show(now[def.key])}. /settings ${id} ${def.usage} changes it.`);
        const value = def.read(id === 'name' ? rest.join(' ') : rest[0]);
        if (value === undefined || (id !== 'name' && rest.length > 1)) return void this.api.reply(actor, `Usage: /settings ${id} ${def.usage}`);
        if (value === now[def.key]) return void this.api.reply(actor, `${id} is ${def.show(value)} already.`);
        if (!this.api.setSetting(def.key, value)) return void this.api.reply(actor, `${id} could not be changed.`);
        this.api.announce(`${actor.name} set the world's ${id} to ${def.show(value)}.`);
    }

    _gamemode(actor, [mode, name]) {
        const m = MODES[String(mode).toLowerCase()];
        if (!m) return false;
        const p = this._target(actor, name);
        if (!p) return;
        this.api.act(p.id, { k: 'mode', mode: m });
        const label = MODE_NAMES[m];
        this.api.announce(p.id === actor.id ? `${actor.name} is now in ${label} mode.` : `${actor.name} put ${p.name} in ${label} mode.`);
    }

    _tp(actor, args) {
        const me = this._target(actor);
        let who = me, to = null, label = '';
        if (args.length === 1) {
            const p = this._target(actor, args[0]);
            if (!p) return;
            to = p; label = p.name;
        } else if (args.length === 2) {
            who = this._target(actor, args[0]);
            const p = who && this._target(actor, args[1]);
            if (!p) return;
            to = p; label = p.name;
        } else if (args.length === 3) {
            to = this._place(args, me);
        } else if (args.length === 4) {
            who = this._target(actor, args[0]);
            if (!who) return;
            to = this._place(args.slice(1), who);
        } else return false;
        if (!to) return false;
        if (!label) label = `${Math.round(to.x)}, ${Math.round(to.y)}, ${Math.round(to.z)}`;
        if (who.id === to.id) return void this.api.reply(actor, `${who.name} is there already.`);
        this.api.act(who.id, { k: 'tp', x: to.x, y: to.y, z: to.z });
        this.api.announce(`${actor.name} sent ${who.id === actor.id ? 'themselves' : who.name} to ${label}.`);
    }

    _give(actor, args) {
        if (!args.length) return false;
        // The item first — or, as it is written elsewhere, the player first.
        let rest = args, name;
        if (!this.api.hasItem(args[0].toLowerCase()) && args.length > 1 && this.api.hasItem(args[1].toLowerCase())) { name = args[0]; rest = args.slice(1); }
        const item = rest[0].toLowerCase();
        if (!this.api.hasItem(item)) return void this.api.reply(actor, `There is no item "${rest[0]}".`);
        let n = 1;
        if (rest[1] !== undefined && /^\d+$/.test(rest[1])) { n = Number(rest[1]); rest = [rest[0], ...rest.slice(2)]; }
        if (rest[1] !== undefined) name = rest[1];
        if (!(n >= 1 && n <= GIVE_MAX)) return void this.api.reply(actor, `Between 1 and ${GIVE_MAX} at a time.`);
        const p = this._target(actor, name);
        if (!p) return;
        this.api.act(p.id, { k: 'give', item, n });
        this.api.announce(`${actor.name} gave ${p.id === actor.id ? 'themselves' : p.name} ${n} × ${title(item)}.`);
    }

    _heal(actor, [name]) {
        const p = this._target(actor, name);
        if (!p) return;
        this.api.act(p.id, { k: 'heal' });
        this.api.announce(`${actor.name} healed ${p.id === actor.id ? 'themselves' : p.name}.`);
    }

    _kill(actor, args) {
        if (!args.length || args[0][0] !== '@') {
            // A player by name (a name with spaces may come in quotes, or not).
            const name = args.length ? args.join(' ') : undefined;
            const p = (name && this._player(name)) || this._target(actor, args[0]);
            if (!p) {
                if (args.length && this.api.mobs().includes(args[0].toLowerCase())) this.api.reply(actor, `To kill every ${args[0].toLowerCase()}: /kill @e[type=${args[0].toLowerCase()}]`);
                return;
            }
            this.api.act(p.id, { k: 'kill' });
            this.api.announce(p.id === actor.id ? `${actor.name} ended it all.` : `${actor.name} struck ${p.name} down.`);
            return;
        }
        // A selector split at its spaces ("@e[type=cow, limit=2]") is put back together.
        let text = args[0], i = 1;
        const open = (s) => (s.match(/\[/g) ?? []).length > (s.match(/\]/g) ?? []).length;
        while (open(text) && i < args.length) text += ' ' + args[i++];
        const got = this._select(actor, text, args.slice(i));
        if (typeof got === 'string') return void this.api.reply(actor, got);

        const players = [], mobs = new Map();
        for (const e of got.list) {
            if (e.player) { this.api.act(e.id, { k: 'kill' }); players.push(e); }
            else if (this.api.killMob(e.id)) mobs.set(e.type, (mobs.get(e.type) ?? 0) + 1);
        }
        // Every one that matches: the mobs round other players that this game is
        // not told of are killed by the games that run them, which are asked.
        const asked = got.every && (got.f.types.length === 0 || got.f.types.some(t => t !== 'player')) ? (this.api.killMobsElsewhere?.(got.f) ?? 0) : 0;

        if (!players.length && !mobs.size) {
            return void this.api.reply(actor, asked ? 'Nothing here matched; the other players\' games will kill any round them that do.' : 'Nothing matched: nobody and no mob was killed.');
        }
        if (players.length === 1 && !mobs.size) {
            const p = players[0];
            return void this.api.announce(p.id === actor.id ? `${actor.name} ended it all.` : `${actor.name} struck ${p.name} down.`);
        }
        const parts = players.length > 4 ? [`${players.length} players`] : players.map(p => (p.id === actor.id ? 'themselves' : p.name));
        for (const [type, n] of [...mobs].sort((a, b) => b[1] - a[1])) parts.push(counted(n, type));
        this.api.announce(`${actor.name} killed ${listed(parts)}.`);
    }

    _summon(actor, [type, count]) {
        if (!type) return void this.api.reply(actor, `Mobs: ${this.api.mobs().join(', ')}`);
        const id = type.toLowerCase();
        if (!this.api.mobs().includes(id)) return void this.api.reply(actor, `There is no mob "${type}". /summon lists them.`);
        const n = count === undefined ? 1 : Number(count);
        if (!Number.isInteger(n) || n < 1 || n > SUMMON_MAX) return void this.api.reply(actor, `Between 1 and ${SUMMON_MAX} at a time.`);
        const at = this._target(actor);
        let made = 0;
        for (let i = 0; i < n; i++) {
            // Round whoever asked, not on top of them — nor all in one spot.
            const a = (i / n) * Math.PI * 2 + 0.6, r = n === 1 ? 2 : 2.5 + (i % 3) * 0.8;
            if (this.api.summon(id, at.x + Math.sin(a) * r, at.y + 0.5, at.z + Math.cos(a) * r)) made++;
        }
        if (!made) return void this.api.reply(actor, 'Nothing came.');
        this.api.announce(`${actor.name} summoned ${made === 1 ? `a ${title(id)}` : `${made} × ${title(id)}`}.`);
    }

    _setblock(actor, args) {
        if (args.length !== 4) return false;
        const at = this._place(args, this._target(actor));
        if (!at) return false;
        const name = args[3].toUpperCase();
        if (!this.api.setBlock(Math.floor(at.x), Math.floor(at.y), Math.floor(at.z), name)) {
            return void this.api.reply(actor, `There is no block "${args[3]}" — or that place is not loaded here.`);
        }
        this.api.announce(`${actor.name} put ${title(name.toLowerCase())} at ${Math.floor(at.x)}, ${Math.floor(at.y)}, ${Math.floor(at.z)}.`);
    }
}
