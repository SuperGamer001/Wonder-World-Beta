/**
 * Players — the other players of the world, as this game shows them: each a
 * Quiddle in the look they chose (PlayerModel.js), with their name over it.
 *
 * What is known of another player is what their game last said (engine/
 * Multiplayer.js: about fifteen times a second): where they are, which way
 * they look, how fast they move and a few yes-or-noes. Between one telling
 * and the next they are moved smoothly toward the latest, so a player walks
 * rather than hops; a jump of more than a few blocks (they were sent
 * somewhere, or have only just arrived) is taken at once.
 *
 * `packState` and the reading of it in `state()` are the two ends of that
 * message, kept side by side here.
 */

import * as THREE from 'three';
import { PlayerModel } from './PlayerModel.js';

const ON_GROUND = 1, IN_WATER = 2, DEAD = 4, HIDDEN = 8, SNEAK = 16, SIT = 32, LIE = 64;
const SNAP = 6;              // blocks: a move longer than this is not walked
const STRIDE_WALK = 2.1, STRIDE_RUN = 2.9;      // blocks between footfalls (GameSounds.js)
const r2 = (v) => Math.round(v * 100) / 100;

/**
 * What this game tells the others about its player, as an array: where, which
 * way they look, how fast, a few yes-or-noes (on the ground, crouching,
 * sitting, lying in bed …), blows begun, how hurt — and, sitting or lying,
 * which way the body faces (the head of the bed).
 */
export function packState(p, yaw, pitch, speed, o) {
    return [r2(p.x), r2(p.y), r2(p.z), r2(yaw), r2(pitch), r2(speed),
        (o.onGround ? ON_GROUND : 0) | (o.inWater ? IN_WATER : 0) | (o.dead ? DEAD : 0) | (o.hidden ? HIDDEN : 0) |
        (o.sneak ? SNEAK : 0) | (o.sit ? SIT : 0) | (o.lie ? LIE : 0),
        o.swings | 0, r2(o.hurt ?? 0), r2(o.body ?? 0)];
}

/** A name on a little board, to hang over a head. `dup`: the number after it, in grey, for the second of that name (0: none). */
function nameTag(name, dup = 0) {
    const cv = document.createElement('canvas'), cx = cv.getContext('2d');
    const font = '600 30px system-ui, "Segoe UI", sans-serif';
    cx.font = font;
    const nameWidth = Math.ceil(cx.measureText(name).width), extra = dup ? ` #${dup}` : '';
    cv.width = Math.min(512, nameWidth + Math.ceil(cx.measureText(extra).width) + 28);
    cv.height = 44;
    cx.font = font;
    cx.fillStyle = 'rgba(24, 25, 28, 0.62)';
    cx.beginPath();
    cx.roundRect(0, 0, cv.width, cv.height, 10);
    cx.fill();
    cx.fillStyle = '#f2f2f0';
    cx.textBaseline = 'middle';
    cx.fillText(name, 14, cv.height / 2 + 1);
    if (extra) { cx.fillStyle = '#9a9ca2'; cx.fillText(extra, 14 + nameWidth, cv.height / 2 + 1); }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false }));
    sprite.scale.set(0.3 * cv.width / cv.height, 0.3, 1);
    sprite.renderOrder = 5;
    return sprite;
}

export class RemotePlayers {
    /**
     * @param {THREE.Scene} scene
     * @param {MobModels} models   loaded (the EntityManager's)
     */
    constructor(scene, models) {
        this.scene = scene;
        this.models = models;
        this.map = new Map();        // id → { id, name, model, tag, x, y, z, yaw, pitch, speed, flags, hurt, swings, at }
        /** A foot of theirs comes down: (player, run 0 … 1, landing). world.js makes the sound of it. */
        this.onStep = null;
        /** (x, y, z, speed, entered) — another player in the water: rings on it as they swim, a splash going in (world.js). */
        this.onSwim = null;
    }

    get size() { return this.map.size; }

    add(p) {
        if (this.map.has(p.id)) this.remove(p.id);
        const model = new PlayerModel(this.models, p.skin);
        model.show(false, false);                           // until it is known where they are
        this.scene.add(model.mesh);
        const tag = nameTag(p.name, p.dup | 0);
        tag.visible = false;
        this.scene.add(tag);
        const e = { id: p.id, name: p.name, dup: p.dup | 0, model, tag, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, speed: 0, flags: 0, hurt: 0, swings: -1, at: null, walked: 0, wasGround: true };
        this.map.set(p.id, e);
        if (p.state) this.state(p.id, p.state);
        return e;
    }

    /** A new name or a new look. */
    profile(p) {
        const e = this.map.get(p.id);
        if (!e) return;
        if (p.name !== e.name || (p.dup | 0) !== e.dup) {
            this._dropTag(e);
            e.name = p.name; e.dup = p.dup | 0;
            e.tag = nameTag(p.name, e.dup);
            this.scene.add(e.tag);
        }
        this.scene.add(e.model.setSkin(p.skin));
    }

    /** What their game last said. */
    state(id, s) {
        const e = this.map.get(id);
        if (!e || !Array.isArray(s)) return;
        const first = e.at === null;
        e.at = { x: s[0], y: s[1], z: s[2] };
        e.yaw = s[3]; e.pitch = s[4]; e.speed = s[5]; e.flags = s[6] | 0; e.hurt = s[8] ?? 0; e.body = s[9] ?? 0;
        e.sneak = !!(e.flags & SNEAK);
        if (first || Math.hypot(s[0] - e.x, s[1] - e.y, s[2] - e.z) > SNAP) { e.x = s[0]; e.y = s[1]; e.z = s[2]; }
        // A blow is counted by its player; a new count is a new blow.
        if (e.swings !== -1 && s[7] !== e.swings) e.model.swing();
        e.swings = s[7];
    }

    /** They said something: their mouth moves. */
    say(id, text) { this.map.get(id)?.model.say(text); }

    remove(id) {
        const e = this.map.get(id);
        if (!e) return;
        e.model.dispose();
        this._dropTag(e);
        this.map.delete(id);
    }

    _dropTag(e) {
        this.scene.remove(e.tag);
        e.tag.material.map.dispose();
        e.tag.material.dispose();
    }

    /**
     * Move, animate and light them.
     * @param {(x, y, z) => number} lightAt  how lit a place is
     * @param {number[]|null} lightDir       toward the sun or moon
     * @param {boolean} shadows              whether they cast one
     */
    update(dt, lightAt, lightDir, shadows = true) {
        const k = 1 - Math.exp(-dt * 16);
        for (const e of this.map.values()) {
            if (!e.at) continue;
            const mx = (e.at.x - e.x) * k, mz = (e.at.z - e.z) * k;
            e.x += mx; e.y += (e.at.y - e.y) * k; e.z += mz;
            const hidden = !!(e.flags & HIDDEN);
            // Their footsteps: one for every stride of ground they cover, and one for landing.
            const ground = (e.flags & (ON_GROUND | IN_WATER | DEAD | HIDDEN | SIT | LIE)) === ON_GROUND;
            if (ground) {
                const run = Math.min(1, Math.max(0, (e.speed - 4.4) / 2.5));
                if (!e.wasGround) { e.walked = 0; this.onStep?.(e, run, true); }
                e.walked += Math.hypot(mx, mz);
                if (e.walked >= STRIDE_WALK + (STRIDE_RUN - STRIDE_WALK) * run) { e.walked = 0; this.onStep?.(e, run, false); }
            }
            e.wasGround = ground || !!(e.flags & (IN_WATER | DEAD | HIDDEN));
            const wet = !!(e.flags & IN_WATER) && !hidden;
            if (this.onSwim && (wet || e.wasWet)) {
                const entered = wet && !e.wasWet;
                e.wasWet = wet;
                e.swimT = (e.swimT ?? 0) - dt;
                if (entered || (wet && e.swimT <= 0)) { e.swimT = e.speed > 0.6 ? 0.28 : 1.2; this.onSwim(e.x, e.y, e.z, e.speed, entered); }
            }
            e.model.show(!hidden, !hidden && shadows);
            e.tag.visible = !hidden;
            const lie = !!(e.flags & LIE);
            e.model.update(dt, {
                x: e.x, y: e.y, z: e.z, yaw: e.yaw, pitch: e.pitch, speed: e.speed,
                onGround: !!(e.flags & ON_GROUND), inWater: !!(e.flags & IN_WATER), dead: !!(e.flags & DEAD), hurt: e.hurt,
                crouch: e.sneak, sit: !!(e.flags & SIT), lie, body: e.body,
                light: lightAt ? lightAt(e.x, e.y + 1, e.z) : 1, lightDir,
            });
            // (Lying down, the name is over their head, on the pillow.)
            if (lie) e.tag.position.set(e.x + Math.sin(e.body) * 1.5, e.y + 0.75, e.z + Math.cos(e.body) * 1.5);
            else e.tag.position.set(e.x, e.y + e.model.height * (e.sneak ? 0.88 : 1) + 0.38, e.z);
        }
    }

    /** Where they are, for the mobs to mind: [{ id, x, y, z }] (reused). */
    positions(out) {
        out.length = 0;
        for (const e of this.map.values()) if (e.at && !(e.flags & (HIDDEN | DEAD))) out.push({ id: e.id, x: e.x, y: e.y, z: e.z });
        return out;
    }

    /** Their spheres, for the shadow mapper: writers for EntityManager.extraCasters. */
    casters() {
        return [...this.map.values()].filter(e => e.at && !(e.flags & HIDDEN)).map(e => (out, o) => e.model.caster(out, o));
    }

    dispose() {
        for (const id of [...this.map.keys()]) this.remove(id);
    }
}
