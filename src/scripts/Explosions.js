/**
 * Explosions — what a bomb going off looks like (the user, 2026-12-05: "Bomb
 * Explosion should have a special effect like smoke, fire, sparks, etc.").
 *
 * A blast is, in the order it is seen:
 *   - a **flash**: one glow at the middle, gone in a fifth of a second, which
 *     also lights the ground round it for a moment (`light`: world.js hands it
 *     to the chunk shaders as `uBlast`);
 *   - a **fireball**: puffs of flame thrown out and slowed by the air, white
 *     at first, then orange, then a dull red as they cool and rise;
 *   - **sparks** flying out fast, drawn along the way they go, falling and
 *     bouncing off the ground; **embers** drifting up slowly on the wind,
 *     flickering;
 *   - **smoke**, rolling up out of the fire a moment later and spreading as it
 *     rises, lit orange from under at first; a **ring of dust** along the
 *     ground; and for a second or two after, the crater still **burns**,
 *     puffing flame and smoke (`_burning`).
 *
 * Every piece is a card turned to the camera (a spark, a card along its way),
 * from one of two fixed pools: what glows is added on (one draw), what is
 * smoke and dust is laid over (a second, sorted far to near). Nothing is
 * allocated for a blast. Positions are kept relative to an origin near the
 * blasts and put relative to the camera in doubles just before the draw
 * (`uOriginRel`), so a blast far from the world's middle is as steady as one
 * near it. Both shaders end in displayOut(), and both meshes are in the scene
 * from the start, so the world's shader warm-up compiles them.
 *
 * Graphics → Particles sets how many sparks, embers and puffs there are; with
 * it off the fireball and a little smoke are still drawn (the blast itself is
 * not a particle effect to switch off). Reduce Motion damps the flash.
 */

import * as THREE from 'three';
import { ATMOS_GLSL, OUTPUT_GLSL } from './AtmosGLSL.js';

const MAX_GLOW  = 640;    // flash, flame, sparks, embers
const MAX_SMOKE = 256;    // smoke and dust

// Kinds (aK.x): how each is drawn.
const FLASH = 0, FLAME = 1, SPARK = 2, EMBER = 3, SMOKE = 4;

const GRAVITY = -14;      // sparks, blocks/s² (lighter than debris: they are small and fast)
const BURN_TIME = 1.6;    // seconds the crater goes on burning
const LIGHT_DECAY = 9;    // 1/s, the flash's light on the ground
// A flame's colour through its life: white-hot, yellow, orange, a dull red (above white: it blooms with Eye Adaptation).
const FLASH_COL = [3.2, 2.7, 1.9], SPARK_COL = [2.4, 1.7, 0.8], EMBER_COL = [1.9, 0.62, 0.14];
const FLAME_RAMP = new Float32Array([3, 2.8, 2.2,  2.6, 2.2, 1.4,  2.0, 0.85, 0.22,  0.75, 0.16, 0.04]);

const VERT = ATMOS_GLSL + `
uniform vec3 uOriginRel;     // the pool's origin, from the camera
in vec4 aP;                  // position from the origin; size (half the card)
in vec4 aC;                  // colour; alpha (for what glows, how much is added)
in vec4 aV;                  // velocity (a spark is drawn along it); seed
in vec2 aK;                  // kind; how far through its life it is
out vec2 vUv;
out vec4 vC;
out vec3 vK;
void main() {
    vec3 rel = aP.xyz + uOriginRel;
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 up    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    if (aK.x > 1.5 && aK.x < 2.5) {
        // A spark: a streak along its way, longer the faster it goes.
        float sp = length(aV.xyz);
        vec3 dir = sp > 1e-3 ? aV.xyz / sp : up;
        vec3 side = cross(dir, -rel);
        float sl = length(side);
        side = sl > 1e-4 ? side / sl : right;
        rel += side * position.x * aP.w + dir * position.y * (aP.w + sp * 0.035);
    } else {
        // A puff turns slowly as it lives, each its own way.
        float a = aV.w * 6.2831853 + aK.y * (fract(aV.w * 7.13) - 0.5) * 1.6;
        float c = cos(a), s = sin(a);
        vec2 q = vec2(c * position.x - s * position.y, s * position.x + c * position.y);
        rel += (right * q.x + up * q.y) * aP.w;
    }
    float fog = weatherFog(cameraPosition, rel);
    vC = vec4(aC.rgb, aC.a * (1.0 - 0.8 * fog));
    vUv = uv;
    vK = vec3(aK, aV.w);
    gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * rel, 1.0);
}
`;

const FRAG = OUTPUT_GLSL + `
in vec2 vUv;
in vec4 vC;
in vec3 vK;
out vec4 fragColor;
float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x),
               mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x), f.y);
}
// A billow: round, with a ragged edge that changes as it lives.
float puff(vec2 q, float seed, float u) {
    float r = length(q);
    float n = vnoise(q * 2.3 + seed * 31.0 + u * 0.9) * 0.62 + vnoise(q * 5.1 - seed * 17.0 - u * 1.7) * 0.38;
    return smoothstep(1.0, 0.3, r + (n - 0.5) * 0.65);
}
void main() {
    vec2 q = vUv * 2.0 - 1.0;
    float r = length(q);
    int k = int(vK.x + 0.5);
    vec3 col = vC.rgb;
    float a;
    if (k == ${FLAME} || k == ${SMOKE}) {
        a = puff(q, vK.z, vK.y);
        if (k == ${FLAME}) col *= 0.5 + 0.9 * smoothstep(0.95, 0.0, r);   // hotter in its heart
    } else if (k == ${SPARK}) {
        a = pow(max(1.0 - abs(q.x), 0.0), 2.0) * smoothstep(1.0, 0.55, abs(q.y));
    } else {
        a = exp(-r * r * 4.0) * (1.0 - smoothstep(0.85, 1.0, r));
    }
    a *= vC.a;
    if (a < 0.004) discard;
#ifdef OVER
    fragColor = displayOut(vec4(col, a));
#else
    fragColor = displayOut(vec4(col * a, 1.0));
#endif
}
`;

/** A pool of cards drawn as one mesh. */
class Pool {
    constructor(max) {
        this.max = max;
        this.n = 0;
        // CPU state: position (from the origin), velocity, age, life, size at birth, growth, drag, lift.
        this.p = new Float32Array(max * 3);
        this.v = new Float32Array(max * 3);
        this.age = new Float32Array(max);
        this.life = new Float32Array(max);
        this.size = new Float32Array(max);
        this.grow = new Float32Array(max);
        this.drag = new Float32Array(max);
        this.lift = new Float32Array(max);
        this.kind = new Uint8Array(max);
        this.seed = new Float32Array(max);
        this.col = new Float32Array(max * 3);   // its own colour (scaled by its stage of life where it glows)
        this.alpha = new Float32Array(max);
        this.bounce = new Uint8Array(max);
    }
    add() {
        if (this.n >= this.max) return -1;
        return this.n++;
    }
    kill(i) {
        const j = --this.n;
        if (i === j) return;
        for (let k = 0; k < 3; k++) { this.p[i * 3 + k] = this.p[j * 3 + k]; this.v[i * 3 + k] = this.v[j * 3 + k]; this.col[i * 3 + k] = this.col[j * 3 + k]; }
        this.age[i] = this.age[j]; this.life[i] = this.life[j]; this.size[i] = this.size[j]; this.grow[i] = this.grow[j];
        this.drag[i] = this.drag[j]; this.lift[i] = this.lift[j]; this.kind[i] = this.kind[j]; this.seed[i] = this.seed[j];
        this.alpha[i] = this.alpha[j]; this.bounce[i] = this.bounce[j];
    }
}

function makeMesh(max, uniforms, over) {
    const quad = new THREE.PlaneGeometry(2, 2);    // ±1: aP.w is half the card
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = quad.index;
    geo.setAttribute('position', quad.getAttribute('position'));
    geo.setAttribute('uv', quad.getAttribute('uv'));
    const attrs = {};
    for (const [name, size] of [['aP', 4], ['aC', 4], ['aV', 4], ['aK', 2]]) {
        const a = new THREE.InstancedBufferAttribute(new Float32Array(max * size), size);
        a.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute(name, a);
        attrs[name] = a;
    }
    geo.instanceCount = 0;
    const material = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms,
        defines: over ? { OVER: 1 } : {},
        transparent: true,
        depthWrite: false,
        blending: over ? THREE.NormalBlending : THREE.AdditiveBlending,
        side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, material);
    mesh.frustumCulled = false;
    mesh.visible = false;
    return { mesh, geo, attrs };
}

const rnd = (a, b) => a + Math.random() * (b - a);
/** A direction at random, leaning up by `up` (0 none … 1 a lot). */
function dir(out, up) {
    const z = Math.random() * 2 - 1, t = Math.random() * Math.PI * 2, s = Math.sqrt(1 - z * z);
    out[0] = s * Math.cos(t); out[1] = z * (1 - up) + up * Math.abs(z) + up * 0.35; out[2] = s * Math.sin(t);
    const l = Math.hypot(out[0], out[1], out[2]) || 1;
    out[0] /= l; out[1] /= l; out[2] /= l;
    return out;
}

export class Explosions {
    /**
     * @param {THREE.Scene} scene
     * @param {object} atmos  the atmosphere's shared uniforms (fog, uLinearOut)
     * @param {(x:number, y:number, z:number) => boolean} solidAt  world coordinates
     */
    constructor(scene, atmos, solidAt) {
        this.scene = scene;
        this.solidAt = solidAt;
        this.scale = 0.6;            // Graphics → Particles (Particles.scale)
        this.reduce = false;         // Reduce Motion
        this.wind = [0, 0];          // blocks/s, the weather's
        this.uniforms = { ...atmos, uOriginRel: { value: new THREE.Vector3() } };
        this.glow = new Pool(MAX_GLOW);
        this.smoke = new Pool(MAX_SMOKE);
        this.gm = makeMesh(MAX_GLOW, this.uniforms, false);
        this.sm = makeMesh(MAX_SMOKE, this.uniforms, true);
        this.sm.mesh.renderOrder = 11;     // over the water
        this.gm.mesh.renderOrder = 13;     // and the glow over the smoke (added, so its order hardly matters)
        scene.add(this.sm.mesh, this.gm.mesh);
        // Positions are kept from here (whole blocks, in doubles).
        this.ox = 0; this.oy = 0; this.oz = 0;
        // The camera, as of the last update (for sorting the smoke) — the draw itself uses the camera as drawn.
        this._cam = [0, 0, 0];
        const self = this;
        const before = function (renderer, scene, camera) {
            const e = camera.matrixWorld.elements;
            self.uniforms.uOriginRel.value.set(self.ox - e[12], self.oy - e[13], self.oz - e[14]);
        };
        this.gm.mesh.onBeforeRender = before;
        this.sm.mesh.onBeforeRender = before;
        /** The flash's light on the ground: where (world), and how strong (0 none). world.js reads it. */
        this.light = { x: 0, y: 0, z: 0, w: 0 };
        this._burning = [];          // craters still burning: { x, y, z, r, t, light }
        this._d = [0, 0, 0];
        this._order = new Uint16Array(MAX_SMOKE);
        this._dist = new Float32Array(MAX_SMOKE);
    }

    get active() { return this.glow.n > 0 || this.smoke.n > 0 || this._burning.length > 0; }

    /**
     * A blast at (x, y, z), radius r. `light`: how lit the place is (0 … 1),
     * for the smoke and dust; `dust`: the colour of the ground there [r, g, b].
     */
    blast(x, y, z, r = 3.4, light = 1, dust = [0.44, 0.38, 0.3]) {
        if (!this.active) { this.ox = Math.floor(x); this.oy = Math.floor(y); this.oz = Math.floor(z); }
        const cx = x - this.ox, cy = y - this.oy, cz = z - this.oz;
        const q = Math.max(0.35, this.scale), s = this.scale, d = this._d;
        const L = Math.max(0.08, Math.min(1, light));

        // The flash.
        let i = this.glow.add();
        if (i >= 0) this._set(this.glow, i, FLASH, cx, cy, cz, 0, 0, 0, 0.22, r * 0.9, 2.2, 0, 0, FLASH_COL, 1);

        // The fireball.
        for (let k = Math.round(18 * q); k-- > 0;) {
            dir(d, 0.35);
            const out = rnd(0.2, 0.55) * r, sp = rnd(4, 10);
            i = this.glow.add(); if (i < 0) break;
            this._set(this.glow, i, FLAME, cx + d[0] * out * 0.4, cy + d[1] * out * 0.4, cz + d[2] * out * 0.4,
                d[0] * sp, d[1] * sp + 1.5, d[2] * sp, rnd(0.5, 0.95), rnd(0.7, 1.25) * (r / 3.4), rnd(1.4, 2.4), 4.5, 3.5, null, 1);
        }
        // Sparks.
        for (let k = Math.round(48 * s); k-- > 0;) {
            dir(d, 0.45);
            const sp = rnd(9, 24);
            i = this.glow.add(); if (i < 0) break;
            this._set(this.glow, i, SPARK, cx + d[0] * 0.6, cy + d[1] * 0.6, cz + d[2] * 0.6, d[0] * sp, d[1] * sp, d[2] * sp,
                rnd(0.5, 1.3), rnd(0.035, 0.06), 1, 0.7, GRAVITY, SPARK_COL, 1);
            this.glow.bounce[i] = 1;
        }
        // Embers.
        for (let k = Math.round(18 * s); k-- > 0;) {
            dir(d, 0.7);
            const sp = rnd(2, 6.5);
            i = this.glow.add(); if (i < 0) break;
            this._set(this.glow, i, EMBER, cx + d[0], cy + d[1], cz + d[2], d[0] * sp, d[1] * sp + 1, d[2] * sp,
                rnd(1.6, 3.6), rnd(0.06, 0.11), 1, 1.4, 1.2, EMBER_COL, 1);
        }
        // Smoke, rolling up out of the fire a moment later.
        for (let k = Math.round(16 * q); k-- > 0;) {
            dir(d, 0.5);
            const out = rnd(0, 0.5) * r, sp = rnd(0.8, 2.6);
            i = this.smoke.add(); if (i < 0) break;
            const g = rnd(0.14, 0.26) * L;
            this._set(this.smoke, i, SMOKE, cx + d[0] * out, cy + d[1] * out * 0.6, cz + d[2] * out,
                d[0] * sp, Math.abs(d[1]) * sp + rnd(1.5, 3), d[2] * sp, rnd(3, 6.5), rnd(0.8, 1.3) * (r / 3.4), rnd(2.2, 3), 0.9, 0.5, [g, g * 0.97, g * 0.94], rnd(0.55, 0.8));
            this.smoke.age[i] = -rnd(0.04, 0.35);
        }
        // A ring of dust along the ground.
        for (let k = Math.round(14 * q); k-- > 0;) {
            const a = (k / Math.max(1, Math.round(14 * q)) + Math.random() * 0.08) * Math.PI * 2, sp = rnd(5, 10);
            i = this.smoke.add(); if (i < 0) break;
            const sh = rnd(0.8, 1.05) * L;
            this._set(this.smoke, i, SMOKE, cx + Math.cos(a) * r * 0.5, cy - r * 0.45, cz + Math.sin(a) * r * 0.5,
                Math.cos(a) * sp, rnd(0.3, 1.1), Math.sin(a) * sp, rnd(1.4, 2.6), rnd(0.8, 1.3) * (r / 3.4), rnd(2, 3), 2.4, 0.2,
                [dust[0] * sh, dust[1] * sh, dust[2] * sh], rnd(0.4, 0.6));
        }
        // And the crater goes on burning a while.
        this._burning.push({ x, y, z, r, t: 0, light: L, acc: 0 });
        if (this._burning.length > 8) this._burning.shift();

        // Its light on the ground round it.
        if (this.light.w < 0.5 || Math.random() < 0.5) { this.light.x = x; this.light.y = y; this.light.z = z; }
        this.light.w = Math.max(this.light.w, this.reduce ? 1.2 : 3);
        this.sm.mesh.visible = this.gm.mesh.visible = true;
    }

    _set(pool, i, kind, x, y, z, vx, vy, vz, life, size, grow, drag, lift, col, alpha) {
        const o = i * 3;
        pool.p[o] = x; pool.p[o + 1] = y; pool.p[o + 2] = z;
        pool.v[o] = vx; pool.v[o + 1] = vy; pool.v[o + 2] = vz;
        pool.age[i] = 0; pool.life[i] = life; pool.size[i] = size; pool.grow[i] = grow;
        pool.drag[i] = drag; pool.lift[i] = lift; pool.kind[i] = kind; pool.seed[i] = Math.random();
        if (col) { pool.col[o] = col[0]; pool.col[o + 1] = col[1]; pool.col[o + 2] = col[2]; }
        pool.alpha[i] = alpha; pool.bounce[i] = 0;
    }

    /** A crater still burning: a puff of flame and of smoke now and then, fewer as it dies down. */
    _burn(b, dt) {
        b.t += dt;
        const left = 1 - b.t / BURN_TIME;
        if (left <= 0) return false;
        b.acc += dt * (4 + 18 * left * left) * Math.max(0.35, this.scale);
        const cx = b.x - this.ox, cy = b.y - this.oy, cz = b.z - this.oz;
        while (b.acc >= 1) {
            b.acc -= 1;
            // A place in the crater, not inside what is left standing.
            let px = 0, py = 0, pz = 0, ok = false;
            for (let t = 0; t < 4 && !ok; t++) {
                const d = dir(this._d, 0);
                const out = Math.sqrt(Math.random()) * b.r * 0.8;
                px = cx + d[0] * out; py = cy - Math.abs(d[1]) * out * 0.7; pz = cz + d[2] * out;
                ok = !this.solidAt(px + this.ox, py + this.oy, pz + this.oz);
            }
            if (!ok) continue;
            let i = this.glow.add();
            if (i >= 0) this._set(this.glow, i, FLAME, px, py, pz, rnd(-0.5, 0.5), rnd(1.5, 3), rnd(-0.5, 0.5),
                rnd(0.35, 0.7), rnd(0.3, 0.55), rnd(1.6, 2.2), 1.5, 2.5, null, 0.75 * left + 0.25);
            if (Math.random() < 0.55) {
                i = this.smoke.add();
                const g = rnd(0.12, 0.2) * b.light;
                if (i >= 0) this._set(this.smoke, i, SMOKE, px, py + 0.6, pz, rnd(-0.4, 0.4), rnd(1.5, 2.8), rnd(-0.4, 0.4),
                    rnd(2.5, 4.5), rnd(0.5, 0.8), rnd(2.5, 3.5), 0.6, 0.4, [g, g, g], 0.55 * left + 0.15);
            }
        }
        return true;
    }

    /** Move everything on; `cam`: the camera's world position (for sorting the smoke). */
    update(dt, cam) {
        if (!this.active) {
            if (this.gm.mesh.visible) { this.gm.mesh.visible = this.sm.mesh.visible = false; this.gm.geo.instanceCount = this.sm.geo.instanceCount = 0; }
            this.light.w = 0;
            return;
        }
        dt = Math.min(dt, 0.1);
        for (let k = this._burning.length - 1; k >= 0; k--) if (!this._burn(this._burning[k], dt)) this._burning.splice(k, 1);
        this.light.w *= Math.exp(-LIGHT_DECAY * dt);
        if (this.light.w < 0.02) this.light.w = 0;
        this._cam[0] = cam.x - this.ox; this._cam[1] = cam.y - this.oy; this._cam[2] = cam.z - this.oz;
        this._step(this.glow, dt);
        this._step(this.smoke, dt);
        this._write(this.glow, this.gm, false);
        this._write(this.smoke, this.sm, true);
    }

    _step(pool, dt) {
        const p = pool.p, v = pool.v, wx = this.wind[0], wz = this.wind[1];
        let i = 0;
        while (i < pool.n) {
            pool.age[i] += dt;
            if (pool.age[i] >= pool.life[i]) { pool.kill(i); continue; }
            if (pool.age[i] < 0) { i++; continue; }           // not yet
            const o = i * 3, k = pool.kind[i];
            const dk = 1 - Math.exp(-pool.drag[i] * dt);
            v[o] -= v[o] * dk; v[o + 1] -= v[o + 1] * dk; v[o + 2] -= v[o + 2] * dk;
            v[o + 1] += pool.lift[i] * dt;
            if (k === SMOKE || k === EMBER) {                  // the wind takes what drifts
                const wk = 1 - Math.exp(-0.8 * dt);
                v[o] += (wx - v[o]) * wk; v[o + 2] += (wz - v[o + 2]) * wk;
            }
            const nx = p[o] + v[o] * dt, ny = p[o + 1] + v[o + 1] * dt, nz = p[o + 2] + v[o + 2] * dt;
            if (pool.bounce[i] || k === EMBER) {
                if (this.solidAt(nx + this.ox, ny + this.oy, nz + this.oz)) {
                    if (k === EMBER || pool.bounce[i] > 2) { pool.kill(i); continue; }
                    v[o] *= 0.45; v[o + 2] *= 0.45; v[o + 1] *= -0.3;
                    pool.bounce[i]++;
                    i++;
                    continue;
                }
            }
            p[o] = nx; p[o + 1] = ny; p[o + 2] = nz;
            i++;
        }
    }

    /** The colour and size each has now, into the mesh's attributes. */
    _write(pool, m, sort) {
        const n = pool.n;
        const P = m.attrs.aP.array, C = m.attrs.aC.array, V = m.attrs.aV.array, K = m.attrs.aK.array;
        let order = null;
        if (sort && n > 1) {
            // Far to near, so the near puffs are laid over the far ones.
            order = this._order;
            const c = this._cam;
            for (let i = 0; i < n; i++) {
                order[i] = i;
                const o = i * 3;
                this._dist[i] = (pool.p[o] - c[0]) ** 2 + (pool.p[o + 1] - c[1]) ** 2 + (pool.p[o + 2] - c[2]) ** 2;
            }
            const d = this._dist;
            order.subarray(0, n).sort((a, b) => d[b] - d[a]);
        }
        let w = 0;
        for (let j = 0; j < n; j++) {
            const i = order ? order[j] : j;
            if (pool.age[i] < 0) continue;
            const o = i * 3, u = pool.age[i] / pool.life[i], k = pool.kind[i];
            let r = pool.col[o], g = pool.col[o + 1], b = pool.col[o + 2], a = pool.alpha[i];
            let size = pool.size[i] * (1 + (pool.grow[i] - 1) * (1 - (1 - u) * (1 - u)));
            switch (k) {
                case FLASH: {
                    const f = Math.max(0, 1 - u);
                    a *= f * f * (this.reduce ? 0.4 : 1);
                    break;
                }
                case FLAME: {
                    // White-hot, then orange, then a dull red as it cools — and gone.
                    const st = u < 0.12 ? 0 : u < 0.45 ? 1 : 2;
                    const t = st === 0 ? u / 0.12 : st === 1 ? (u - 0.12) / 0.33 : Math.min(1, (u - 0.45) / 0.4);
                    const F = FLAME_RAMP, o0 = st * 3, o1 = o0 + 3;
                    r = F[o0] + (F[o1] - F[o0]) * t; g = F[o0 + 1] + (F[o1 + 1] - F[o0 + 1]) * t; b = F[o0 + 2] + (F[o1 + 2] - F[o0 + 2]) * t;
                    a *= Math.pow(1 - u, 1.3);
                    break;
                }
                case SPARK: {
                    const t = 1 - u;
                    r *= 0.6 + 0.4 * t; g *= 0.35 + 0.65 * t; b *= 0.2 + 0.8 * t * t;
                    a *= Math.min(1, t * 3);
                    break;
                }
                case EMBER: {
                    const fl = this.reduce ? 1 : 0.65 + 0.35 * Math.sin(pool.age[i] * 19 + pool.seed[i] * 40);
                    a *= fl * Math.min(1, (1 - u) * 2.5);
                    break;
                }
                case SMOKE: {
                    // Lit orange from under by the fire for its first moments.
                    const hot = Math.max(0, 1 - pool.age[i] / 0.6);
                    r += hot * 0.7; g += hot * 0.28; b += hot * 0.05;
                    a *= Math.min(1, pool.age[i] / 0.25) * Math.pow(1 - u, 1.4);
                    break;
                }
            }
            const q = w * 4;
            P[q] = pool.p[o]; P[q + 1] = pool.p[o + 1]; P[q + 2] = pool.p[o + 2]; P[q + 3] = size;
            C[q] = r; C[q + 1] = g; C[q + 2] = b; C[q + 3] = a;
            V[q] = pool.v[o]; V[q + 1] = pool.v[o + 1]; V[q + 2] = pool.v[o + 2]; V[q + 3] = pool.seed[i];
            K[w * 2] = k; K[w * 2 + 1] = u;
            w++;
        }
        m.geo.instanceCount = w;
        m.mesh.visible = w > 0;
        if (w) for (const a of Object.values(m.attrs)) { a.clearUpdateRanges(); a.addUpdateRange(0, w * a.itemSize); a.needsUpdate = true; }
    }

    clear() {
        this.glow.n = this.smoke.n = 0;
        this._burning.length = 0;
        this.light.w = 0;
        this.gm.geo.instanceCount = this.sm.geo.instanceCount = 0;
        this.gm.mesh.visible = this.sm.mesh.visible = false;
    }

    dispose() {
        for (const m of [this.gm, this.sm]) {
            this.scene.remove(m.mesh);
            m.geo.dispose();
            m.mesh.material.dispose();
        }
    }
}
