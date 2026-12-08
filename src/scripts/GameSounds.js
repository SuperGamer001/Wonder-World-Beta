/**
 * GameSounds — when the world makes which sound. Sound.js plays them; this
 * decides: a footstep for every stride on the ground walked on, the knock of
 * a tool while a block is being mined, a splash on going into water, a stroke
 * for every pull through it, and the ambience — what the country the player
 * is in sounds like by day and by night (BIOME_AMBIENCE: birds in a wood, a
 * jungle's din, frogs in a swamp, cicadas in the heat, the wind over sand or
 * snow, gulls on a shore), the air of a cave, waves where there is a lot of
 * water, a stream or a fall where water runs, and the world gone dull with
 * the head under it.
 *
 * world.js calls `tick` once a frame with what the player is doing, and the
 * one-shot methods where things happen. Nothing here reads the world itself:
 * what it needs to know is handed in, so it can be driven by a test.
 */

import { sound, blockSoundFamily } from './Sound.js';
import { FALL_HURTS_FROM, fallSpeed } from './engine/PlayerPhysics.js';

const STRIDE_WALK = 2.1;     // blocks between footfalls, walking …
const STRIDE_RUN  = 2.9;     // … and running (longer strides, not just faster ones)
const HIT_EVERY   = 0.26;    // seconds between knocks while mining
const SWIM_EVERY  = 1.1;     // … between splashing strokes swimming on the surface
const STROKE_EVERY = 0.85;   // … and between strokes under it (water_stroke), at full speed
const SPLASH_GAP  = 0.6;     // the least time between two splashes going into the water
// A hard landing crunches (`land_crunch`): only a landing that hurts — from
// the speed a fall starts to do damage (16.5 m/s at the player's gravity, a
// drop of four blocks; the user, 2026-12-05: "the crunch should only play
// after falling at least as high as when you take fall damage") — louder the
// further, as loud as it gets from a drop of ten blocks.
const CRUNCH_FROM = FALL_HURTS_FROM;   // m/s, landing
const CRUNCH_FULL = fallSpeed(10);

// How fast the ambience follows where the player is: a tenth of a second or
// so (the user, 2026-12-02: running up to the sea, the waves took five
// seconds to come in, "trying to come in gracefully"). Rate in 1/s.
const AMB_RATE = 9;
// … and the mixer's own ease toward what is asked for (seconds).
const AMB_EASE = 0.15;

// What each kind of country sounds like (by biome name): by day, by night,
// each a loop and how much of it. Biomes not named are BIOME_DEFAULT's. The
// waves of the sea are not here: they come wherever a lot of water is in
// reach (nearWater), whatever the biome.
const BIOME_DEFAULT = { day: { birds: 1 }, night: { crickets: 1 } };
const WOOD = { day: { birds: 1 }, night: { crickets: 0.7, owls: 0.6 } };
const OPEN = { day: { birds: 0.75 }, night: { crickets: 1 } };
const DRY = { day: { desert_wind: 0.9 }, night: { desert_wind: 0.55, crickets: 0.25 } };
const COLD = { day: { cold_wind: 0.9 }, night: { cold_wind: 0.9 } };
const SHORE = { day: { gulls: 0.9 }, night: { crickets: 0.3 } };
const CONIFER = { day: { pines: 0.8, birds: 0.35 }, night: { pines: 0.6, owls: 0.6 } };
export const BIOME_AMBIENCE = {
    PLAINS: OPEN, MEADOW: OPEN, STEPPE: { day: { birds: 0.5, desert_wind: 0.3 }, night: { crickets: 0.9 } },
    FOREST: WOOD, DENSE_FOREST: WOOD, BIRCH_FOREST: WOOD,
    FERN_FOREST: { day: { birds: 0.7, jungle: 0.25 }, night: { frogs: 0.5, crickets: 0.5 } },
    CLOUD_FOREST: { day: { jungle: 0.6, birds: 0.4 }, night: { jungle_night: 0.7 } },
    JUNGLE: { day: { jungle: 1, birds: 0.25 }, night: { jungle_night: 1, frogs: 0.35 } },
    SWAMP: { day: { frogs: 0.6, birds: 0.4 }, night: { frogs: 1, crickets: 0.4 } },
    SAVANNA: { day: { cicadas: 0.9, birds: 0.3 }, night: { crickets: 1 } },
    SCRUBLAND: { day: { cicadas: 1, desert_wind: 0.2 }, night: { crickets: 0.8 } },
    DESERT: DRY, BADLANDS: DRY, SALT_FLATS: DRY, ROCKY_DESERT: DRY, WARM_HIGHLANDS: { day: { desert_wind: 0.6, birds: 0.3 }, night: { crickets: 0.6 } },
    COLD_DESERT: { day: { cold_wind: 0.7, desert_wind: 0.3 }, night: { cold_wind: 0.8 } },
    TAIGA: CONIFER, SNOWY_TAIGA: { day: { pines: 0.7, cold_wind: 0.3 }, night: { pines: 0.5, cold_wind: 0.3, owls: 0.5 } },
    SNOWY_PLAINS: COLD, TUNDRA: COLD, COLD_HIGHLANDS: COLD, SNOWY_PEAKS: COLD, FROZEN_RIVER: COLD, FROZEN_OCEAN: COLD,
    STONY_PEAKS: { day: { cold_wind: 0.7 }, night: { cold_wind: 0.7 } },
    HEATHLAND: { day: { birds: 0.45, cold_wind: 0.35 }, night: { owls: 0.4, crickets: 0.3 } },
    VOLCANIC_FIELDS: { day: { volcanic: 1 }, night: { volcanic: 1 } },
    BEACH: SHORE, SNOWY_BEACH: { day: { gulls: 0.6, cold_wind: 0.4 }, night: { cold_wind: 0.4 } }, STONY_SHORE: SHORE, TIDAL_FLATS: SHORE,
    OCEAN: SHORE, DEEP_OCEAN: SHORE, WARM_OCEAN: SHORE,
    // worldGen 5's. (A variant of a biome sounds like its base, unless it is named here.)
    PRAIRIE: { day: { birds: 0.6, cicadas: 0.35 }, night: { crickets: 1 } },
    PEAT_BOG: { day: { birds: 0.4, cold_wind: 0.25 }, night: { frogs: 0.6, owls: 0.3 } },
    LOESS_HILLS: { day: { desert_wind: 0.45, birds: 0.4 }, night: { crickets: 0.8 } },
    CHALK_DOWNS: OPEN,
    OUTBACK: { day: { cicadas: 0.6, desert_wind: 0.5 }, night: { crickets: 0.8 } },
    GEYSER_BASIN: { day: { volcanic: 0.4, birds: 0.3 }, night: { volcanic: 0.4, crickets: 0.3 } },
    LAVENDER_HILLS: { day: { cicadas: 0.8, birds: 0.3 }, night: { crickets: 0.9 } },
    MARSH: { day: { frogs: 0.5, birds: 0.55 }, night: { frogs: 1, crickets: 0.4 } },
    KARST: { day: { jungle: 0.6, birds: 0.4 }, night: { jungle_night: 0.6, frogs: 0.3 } },
    FELL: COLD,
    BLACK_SAND_BEACH: SHORE, SHELL_SHALLOWS: SHORE,
    PALM_COAST: { day: { gulls: 0.6, cicadas: 0.4 }, night: { crickets: 0.5 } },
    ESTUARY: { day: { gulls: 0.5, birds: 0.5 }, night: { frogs: 0.5, crickets: 0.4 } },
    PINE_BARRENS: { day: { pines: 0.6, birds: 0.5 }, night: { crickets: 0.7, owls: 0.4 } },
    RIVER: { day: { birds: 0.7 }, night: { crickets: 0.8, frogs: 0.3 } },
};
// Every loop the ambience may play (so that each is eased, and let go of, by itself).
const BIOME_LOOPS = new Set(['birds', 'crickets']);
for (const b of Object.values(BIOME_AMBIENCE)) for (const part of [b.day, b.night]) for (const k in part) BIOME_LOOPS.add(k);
// The loops that do not depend on the country: decoded as soon as a world starts.
const COMMON_LOOPS = ['birds', 'crickets', 'cave', 'water', 'underwater', 'stream', 'waterfall'];
// A loop not wanted for this long (seconds) gives its decoded sound back: they are megabytes each.
const LOOP_FORGET = 90;

const ease = (from, to, rate, dt) => from + (to - from) * (1 - Math.exp(-rate * dt));
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** The loops a biome's ambience asks for (by day and by night). */
export function biomeLoops(biome) {
    const b = BIOME_AMBIENCE[biome] ?? BIOME_DEFAULT;
    return [...new Set([...Object.keys(b.day), ...Object.keys(b.night)])];
}

export class GameSounds {
    constructor() {
        this._walked = 0;
        this._wasGround = true;
        this._wasWater = false;
        this._airTime = 0;
        this._fallVy = 0;            // the fastest the player has come down since leaving the ground (m/s, negative)
        this._hitT = 0;
        this._swimT = 0;
        this._strokeT = 0;
        this._splashT = 0;
        this._eatT = 0;
        this._amb = { cave: 0, water: 0, underwater: 0, stream: 0, waterfall: 0, fire: 0 };
        for (const k of BIOME_LOOPS) this._amb[k] = 0;
        this._idle = {};             // loop → seconds since it was last wanted
        this._preloaded = false;
        this._warmed = false;
    }

    /**
     * Decode the loops a place will want before it is there (world.js asks
     * for the biomes round the player now and then): a loop only starts once
     * it is decoded, and the first time that took long enough to be heard.
     */
    expect(biomes) {
        for (const b of biomes) for (const name of biomeLoops(b)) sound.warm(name);
    }

    /**
     * @param {object} s {
     *   x, y, z      the player's feet;  eyeY  the height of the eyes above them
     *   yaw          the way the camera faces
     *   speed        over the ground, blocks/s;  vy  upward speed
     *   onGround, inWater, headInWater, silent (a spectator, or flying: no feet)
     *   ground       the block definition underfoot, or null
     *   skyLight     0 (sealed in) … 1 (open sky) at the head
     *   sun          sine of the sun's height (below 0: night)
     *   rain         what is falling on the player, 0 … 1
     *   nearWater    0 … 1: the waves of a large body of water, by how near and how large
     *   flowing      0 … 1: running water near (a stream), by how near and how much
     *   falls        0 … 1: falling water near (a waterfall)
     *   fire         0 … 1: fire near (burning blocks, a lit campfire), by how near and how much
     *   aloft        0 … 1: how far up off the ground the player is (0 on it, 1 high above it)
     *   biome        the name of the biome the player is in, or null
     *   paused
     * }
     */
    tick(dt, s) {
        // The short sounds are decoded as soon as the mixer exists (the first click).
        if (!this._preloaded) sound.preload().then((ok) => { this._preloaded = this._preloaded || ok; });
        if (!this._warmed && sound.loaded) { this._warmed = true; for (const name of COMMON_LOOPS) sound.warm(name); }
        sound.setListener(s.x, s.y + s.eyeY, s.z, s.yaw);
        sound.setMuffled(s.headInWater);
        this._ambience(dt, s);
        if (s.paused) return;

        const at = { x: s.x, y: s.y, z: s.z };
        this._splashT = Math.max(0, this._splashT - dt);
        // Into the water, or out of it.
        if (s.inWater !== this._wasWater) {
            if (s.inWater && !s.silent && this._splashT <= 0) {
                sound.play(s.vy < -6 ? 'water_splash' : 'water_swim', { volume: Math.min(1, 0.4 + Math.abs(s.vy) / 14), at });
                this._splashT = SPLASH_GAP;
            }
            this._wasWater = s.inWater;
        }
        if (s.silent) { this._wasGround = s.onGround; this._walked = 0; return; }

        if (s.headInWater) {
            // Under the water: a slow, dull pull of the arms for every stroke, as often as the player swims.
            const pace = Math.min(1, Math.hypot(s.speed, s.vy * 0.8) / 3.5);
            if (pace > 0.15) {
                this._strokeT += dt * pace;
                if (this._strokeT >= STROKE_EVERY) { this._strokeT = 0; sound.play('water_stroke', { volume: 0.35 + 0.35 * pace, vary: 0.08 }); }
            } else this._strokeT = STROKE_EVERY * 0.6;      // the next stroke comes soon after moving again
            this._swimT = 0;
        } else if (s.inWater) {
            // On the surface: a splash for each stroke, and none floating still.
            if (s.speed > 0.8) {
                this._swimT += dt * Math.min(1, s.speed / 3);
                if (this._swimT >= SWIM_EVERY) { this._swimT = 0; sound.play('water_swim', { volume: 0.32 + 0.12 * Math.min(1, s.speed / 4), at }); }
            }
            this._strokeT = 0;
        } else if (s.onGround) {
            const family = blockSoundFamily(s.ground);
            if (!this._wasGround) {
                // Landing: both feet at once, harder the longer the drop.
                const hard = Math.min(1, this._airTime / 0.7);
                if (this._airTime > 0.18) sound.play(`${family}_step`, { volume: 0.55 + 0.45 * hard, pitch: 1 - 0.12 * hard, at });
                if (hard > 0.75) sound.play('fall', { volume: 0.5 * hard, at });
                // Coming down hard: the crunch of it, and the ground giving under the feet.
                const impact = -this._fallVy;
                if (impact > CRUNCH_FROM) {
                    const k = clamp01((impact - CRUNCH_FROM) / (CRUNCH_FULL - CRUNCH_FROM));
                    sound.play('land_crunch', { volume: 0.4 + 0.6 * k, vary: 0.06, at });
                    sound.play(`${family}_break`, { volume: 0.25 + 0.35 * k, pitch: 0.85, at });
                }
                this._walked = 0;
            }
            const run = Math.min(1, Math.max(0, (s.speed - 4.4) / 2.5));
            this._walked += s.speed * dt;
            if (s.speed > 0.6 && this._walked >= STRIDE_WALK + (STRIDE_RUN - STRIDE_WALK) * run) {
                this._walked = 0;
                sound.play(`${family}_step`, { volume: (s.sneaking ? 0.2 : 0.42) + 0.22 * run, at });
            }
        }
        this._airTime = s.onGround || s.inWater ? 0 : this._airTime + dt;
        this._fallVy = s.onGround || s.inWater ? 0 : Math.min(this._fallVy, s.vy);
        this._wasGround = s.onGround;
    }

    /** The loops: each brought quickly to how much of it there should be. */
    _ambience(dt, s) {
        const a = this._amb;
        const open = clamp01((s.skyLight - 0.35) / 0.5);       // out of doors
        const dry = Math.max(0, 1 - s.rain * 2.5);
        const day = clamp01((s.sun + 0.02) / 0.22);
        const night = clamp01((-s.sun - 0.06) / 0.2);
        const under = s.headInWater ? 1 : 0;
        // Under ground: no sky light to speak of.
        const deep = clamp01((0.16 - s.skyLight) / 0.14);
        // High up off the ground the country's own sounds — birds, insects,
        // frogs — fall away beneath; the wind (WeatherAudio) takes over.
        const aloft = clamp01(s.aloft ?? 0);
        const ground = 1 - aloft;
        const want = {};
        // Birds, crickets and the rest are a long way off (the files are made
        // so, and quiet): never the loudest thing.
        // Every biome round about, as much as there is of it (Climate.near):
        // walking from a wood onto the steppe, the birds thin out as the wind
        // comes up, instead of one giving way to the other at a line.
        const life = open * (1 - under) * ground;
        const country = (b, share) => {
            for (const k in b.day) want[k] = (want[k] ?? 0) + 0.6 * share * b.day[k] * day * life * (k.endsWith('wind') ? 1 : dry);
            for (const k in b.night) want[k] = (want[k] ?? 0) + 0.6 * share * b.night[k] * night * life * (k.endsWith('wind') ? 1 : dry);
        };
        let blended = false;
        if (s.blend) for (const name in s.blend) {
            country(BIOME_AMBIENCE[name] ?? BIOME_AMBIENCE[s.families?.[name]] ?? BIOME_DEFAULT, s.blend[name]);
            blended = true;
        }
        if (!blended) country(BIOME_AMBIENCE[s.biome] ?? BIOME_AMBIENCE[s.family] ?? BIOME_DEFAULT, 1);
        want.cave = 0.6 * deep * (1 - under);
        want.water = 0.45 * (s.nearWater ?? 0) * (1 - under) * (1 - 0.6 * aloft);
        want.stream = 0.5 * clamp01(s.flowing ?? 0) * (1 - under);
        want.waterfall = 0.6 * clamp01(s.falls ?? 0) * (1 - 0.5 * under);
        want.fire = 0.8 * clamp01(s.fire ?? 0) * (1 - under);
        want.underwater = 0.7 * under;
        for (const k in a) a[k] = ease(a[k], want[k] ?? 0, AMB_RATE, dt);
        // Ten times a second is plenty: each call writes to an audio parameter.
        this._ambT = (this._ambT ?? 0) + dt;
        if (this._ambT < 0.1) return;
        const step = this._ambT;
        this._ambT = 0;
        for (const name in a) {
            const v = a[name] < 0.01 ? 0 : a[name];
            sound.loop(name, v, AMB_EASE);
            // A loop left alone a long while gives back its decoded sound.
            if (v > 0 || (want[name] ?? 0) > 0) this._idle[name] = 0;
            else if ((this._idle[name] = (this._idle[name] ?? 0) + step) > LOOP_FORGET && !COMMON_LOOPS.includes(name)) {
                this._idle[name] = -1e9;          // once
                sound.forget(name);
            }
        }
    }

    /** A block is being mined: a knock every quarter of a second. Call each frame it is. */
    mining(dt, def, at) {
        this._hitT += dt;
        if (this._hitT < HIT_EVERY) return;
        this._hitT = 0;
        sound.play(`${blockSoundFamily(def)}_hit`, { volume: 0.55, at });
    }
    /** Nothing is being mined: the next knock comes at once. */
    miningStopped() { this._hitT = HIT_EVERY; }

    blockBroken(def, at, volume = 0.9) { sound.play(`${blockSoundFamily(def)}_break`, { volume, at }); }
    blockPlaced(def, at, volume = 0.8) {
        if (def?.liquid) sound.play('water_swim', { volume: 0.6, at });
        else sound.play(`${blockSoundFamily(def)}_place`, { volume, at });
    }

    /** Eating: a bite now and then while the food goes down. */
    eating(dt, on) {
        if (!on) { this._eatT = 0.2; return; }
        this._eatT += dt;
        if (this._eatT >= 0.3) { this._eatT = 0; sound.play('eat', { volume: 0.55 }); }
    }

    /** The player is hurt: their own voice (a woman's, `female`, where there is one). */
    hurt(amount, female = false) {
        sound.play(female && sound.has('player_f_hurt') ? 'player_f_hurt' : 'player_hurt', { volume: Math.min(1, 0.5 + amount / 20) });
    }
    swing() { sound.play('swing', { volume: 0.5 }); }
    struck(at) { sound.play('punch', { volume: 0.8, at }); }
    pickup() { sound.play('pickup', { volume: 0.5 }); }
    bowDraw() { sound.play('bow_draw', { volume: 0.5 }); }
    bowShoot() { sound.play('bow_shoot', { volume: 0.7 }); }
    arrowHit(at) { sound.play('arrow_hit', { volume: 0.8, at, reach: 40 }); }

    /** Leaving the world: the loops stop. */
    end() {
        for (const name in this._amb) this._amb[name] = 0;
        sound.stopLoops();
        sound.setMuffled(false);
    }
}
