/**
 * Assets — where one of the game's files is to be fetched from.
 *
 * The game names its files as they are in its folder: "data/textures/blocks/
 * Grass.png", "data/sounds/blocks/grass_step_1.ogg". While a world with
 * GamePacks is open, a pack may stand in for any of them (GamePacks.js sets
 * the list): everything that fetches a texture or a sound asks here first,
 * and is given the pack's file instead — a file of this game's server, or one
 * downloaded from a host (a blob: URL). With no packs, a path is what it was.
 *
 * No DOM: the engine's own modules and the tests can import it.
 */
import { normalizeAssetPath } from './GamePackData.js';

let _over = new Map();      // "data/…" → URL
let _generation = 0;

/** The URL to fetch one of the game's files from: a pack's, if one stands in for it, else the path as it was given. */
export function assetUrl(path) {
    if (_over.size === 0 || typeof path !== 'string') return path;
    const key = normalizeAssetPath(path);
    return (key && _over.get(key)) ?? path;
}

/** Does a pack in use have this file? */
export function hasAsset(path) {
    if (_over.size === 0) return false;
    const key = normalizeAssetPath(path);
    return !!key && _over.has(key);
}

/** The files packs stand in for: `{ "data/…": URL }` or a Map (none: the game's own). */
export function setAssetOverrides(map) {
    _over = map instanceof Map ? new Map(map) : new Map(Object.entries(map ?? {}));
    _generation++;
}

/** Every file a pack stands in for, under a folder ("data/sounds/"): [[path, url]]. */
export function overridesUnder(prefix) {
    const out = [];
    for (const [k, v] of _over) if (k.startsWith(prefix)) out.push([k, v]);
    return out;
}

/** Changes each time the list does (a cache of anything fetched through it can tell it is stale). */
export const assetGeneration = () => _generation;

if (typeof window !== 'undefined') { window.__wwAsset = assetUrl; window.__wwHasAsset = hasAsset; }
