/**
 * Particles — small debris cubes (Graphics → Particles).
 *
 * A burst of fragments when a block breaks, blown by the wind (`wind`, set by
 * world.js from the weather). The level is also the density knob for weather
 * (Precipitation.js reads `particles.scale`, 0 off … 1 high).
 *
 * Every particle is an instance of one InstancedMesh — a single draw call
 * however many are alive — and the pool is fixed, so a burst never allocates.
 * Bubbles are the exception: they are drawn from a second one, of flat cards
 * turned to face the camera, each a picture of a bubble (`bubbleTexture`: a
 * clear middle, a bright rim, a glint), where they were little cubes.
 */

import * as THREE from 'three';

export const PARTICLE_LEVELS = { off: 0, low: 0.35, medium: 0.6, high: 1 };

const MAX       = 1024;   // pool size
const BURST     = 8;      // fragments per broken block at level "high" (medium 5, low 3)
const GRAVITY   = -22;
const LIFETIME  = 0.6;    // seconds, ± 30%
const SIZE      = 0.14;
const WIND_DRAG = 1.5;    // 1/s — how quickly airborne debris picks up the wind
// Water (splash, bubbles): drops thrown up where something goes into the water
// or swims on it, and bubbles rising from what moves under it — up while they
// are in water, gone at the surface.
const SPLASH_DROPS = 14;  // drops in a full splash at "high"
const DROP_SIZE   = 0.07;
const BUBBLE_RISE = 5;    // m/s² up
const BUBBLE_SIZE = 0.08; // across, the middling one (they are 0.5 … 1.5 of it)

/**
 * The picture of a bubble, drawn once: what is seen of a bubble in water is
 * its rim, where the light is bent most, a glint of the light above on its
 * upper side and a fainter one opposite; its middle is nearly clear.
 */
let _bubbleTex = null;
function bubbleTexture() {
    if (_bubbleTex) return _bubbleTex;
    const N = 64, c = document.createElement('canvas');
    c.width = c.height = N;
    const g = c.getContext('2d'), img = g.createImageData(N, N), d = img.data;
    for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
            const u = (x + 0.5) / N * 2 - 1, v = (y + 0.5) / N * 2 - 1, r = Math.hypot(u, v);
            let a = 0, w = 1;
            if (r < 1) {
                // A thin rim, soft on its inside, and a faint film across the middle.
                const rim = Math.exp(-Math.pow((r - 0.86) / 0.09, 2)) + 0.35 * Math.pow(r, 6);
                a = 0.1 + 0.85 * Math.min(1, rim);
                // A glint up and to one side, a smaller one low on the other.
                const g1 = Math.exp(-(Math.pow(u + 0.36, 2) + Math.pow(v + 0.4, 2)) / 0.025);
                const g2 = Math.exp(-(Math.pow(u - 0.42, 2) + Math.pow(v - 0.46, 2)) / 0.012) * 0.45;
                a = Math.min(1, a + g1 + g2);
                w = 0.78 + 0.22 * Math.min(1, g1 + g2 + rim * 0.4);
                a *= Math.min(1, (1 - r) / 0.05);             // the edge itself, smooth
            }
            const o = (y * N + x) * 4;
            d[o] = d[o + 1] = 255 * w; d[o + 2] = 255;
            d[o + 3] = 255 * a;
        }
    }
    g.putImageData(img, 0, 0);
    _bubbleTex = new THREE.CanvasTexture(c);
    _bubbleTex.colorSpace = THREE.SRGBColorSpace;
    return _bubbleTex;
}

export class Particles {
    /**
     * @param {THREE.Scene} scene
     * @param {(x:number, y:number, z:number) => boolean} solidAt  collision test
     */
    constructor(scene, solidAt) {
        this.scene   = scene;
        this.solidAt = solidAt;
        this.level   = 'medium';
        this.scale   = PARTICLE_LEVELS.medium;

        this.mesh = new THREE.InstancedMesh(
            new THREE.BoxGeometry(1, 1, 1),
            new THREE.MeshLambertMaterial({ color: 0xffffff }),
            MAX);
        this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.mesh.count = 0;
        this.mesh.frustumCulled = false;
        scene.add(this.mesh);
        // The bubbles: cards facing the camera, see-through, drawn after what is solid.
        this.bub = new THREE.InstancedMesh(
            new THREE.PlaneGeometry(1, 1),
            new THREE.MeshBasicMaterial({ map: bubbleTexture(), transparent: true, depthWrite: false, fog: false }),
            MAX);
        this.bub.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.bub.count = 0;
        this.bub.frustumCulled = false;
        this.bub.renderOrder = 2;
        scene.add(this.bub);
        /** The camera the bubbles turn to face (set by world.js). */
        this.camera = null;

        // Struct-of-arrays pool: position, velocity, age, lifetime.
        this.p    = new Float32Array(MAX * 3);
        this.v    = new Float32Array(MAX * 3);
        this.age  = new Float32Array(MAX);
        this.life = new Float32Array(MAX);
        this.grav = new Float32Array(MAX);    // its own gravity (bubbles rise)
        this.size = new Float32Array(MAX);
        this.kind = new Uint8Array(MAX);      // 0 debris, 1 a drop, 2 a bubble
        this.col  = new Float32Array(MAX * 3); // its colour
        this.live = 0;
        /** (x, y, z) → is it in water there? For bubbles: they go at the surface. Set by world.js. */
        this.waterAt = null;
        this.wind = [0, 0];      // blocks/s

        this._m = new THREE.Matrix4();
        this._c = new THREE.Color();
        this._q = new THREE.Quaternion();
        this._v = new THREE.Vector3();
        this._s = new THREE.Vector3();
    }

    setLevel(level) {
        this.level = level in PARTICLE_LEVELS ? level : 'medium';
        this.scale = PARTICLE_LEVELS[this.level];
        if (this.scale === 0) this.clear();
    }

    /** Debris from a broken block centred at (x, y, z), in the block's colour [r,g,b]. */
    burst(x, y, z, rgb) {
        const n = Math.round(BURST * this.scale);
        for (let k = 0; k < n && this.live < MAX; k++) {
            const i = this.live++;
            this.p[i * 3]     = x + (Math.random() - 0.5) * 0.7;
            this.p[i * 3 + 1] = y + (Math.random() - 0.5) * 0.7;
            this.p[i * 3 + 2] = z + (Math.random() - 0.5) * 0.7;
            this.v[i * 3]     = (Math.random() - 0.5) * 4;
            this.v[i * 3 + 1] = 2 + Math.random() * 4;
            this.v[i * 3 + 2] = (Math.random() - 0.5) * 4;
            this.age[i]  = 0;
            this.life[i] = LIFETIME * (0.7 + Math.random() * 0.6);
            this.grav[i] = GRAVITY; this.size[i] = SIZE; this.kind[i] = 0;
            const shade = 0.8 + Math.random() * 0.3;
            this._colour(i, rgb[0] * shade, rgb[1] * shade, rgb[2] * shade);
        }
    }

    _colour(i, r, g, b) { this.col[i * 3] = r; this.col[i * 3 + 1] = g; this.col[i * 3 + 2] = b; }

    /**
     * A splash where something meets the water at (x, y, z), its surface:
     * drops thrown up and out, as many as `strength` (0 … 1) says, in the
     * water's colour `rgb` (lit as it is there).
     */
    splash(x, y, z, strength, rgb) {
        const n = Math.round(SPLASH_DROPS * this.scale * Math.min(1, Math.max(0.1, strength)));
        for (let k = 0; k < n && this.live < MAX; k++) {
            const i = this.live++, a = Math.random() * Math.PI * 2, out = 0.6 + Math.random() * 2.2 * strength;
            this.p[i * 3] = x + Math.cos(a) * 0.25; this.p[i * 3 + 1] = y + 0.05; this.p[i * 3 + 2] = z + Math.sin(a) * 0.25;
            this.v[i * 3] = Math.cos(a) * out; this.v[i * 3 + 1] = 2.2 + Math.random() * 4.5 * strength; this.v[i * 3 + 2] = Math.sin(a) * out;
            this.age[i] = 0;
            this.life[i] = 0.45 + Math.random() * 0.4;
            this.grav[i] = GRAVITY; this.size[i] = DROP_SIZE * (0.7 + Math.random() * 0.8); this.kind[i] = 1;
            const sh = 0.95 + Math.random() * 0.35;
            this._colour(i, Math.min(1, rgb[0] * sh + 0.15), Math.min(1, rgb[1] * sh + 0.15), Math.min(1, rgb[2] * sh + 0.15));
        }
    }

    /**
     * Bubbles let go at (x, y, z) under the water: `n` of them at "high",
     * rising to the surface. `rgb`: the light there, in the water's colour
     * (world.js `_bubbleColour`) — the rim catches it.
     */
    bubbles(x, y, z, n, rgb) {
        n = Math.round(n * this.scale);
        for (let k = 0; k < n && this.live < MAX; k++) {
            const i = this.live++;
            this.p[i * 3] = x + (Math.random() - 0.5) * 0.4; this.p[i * 3 + 1] = y + (Math.random() - 0.5) * 0.3; this.p[i * 3 + 2] = z + (Math.random() - 0.5) * 0.4;
            this.v[i * 3] = (Math.random() - 0.5) * 0.6; this.v[i * 3 + 1] = 0.3 + Math.random() * 0.6; this.v[i * 3 + 2] = (Math.random() - 0.5) * 0.6;
            this.age[i] = 0;
            this.life[i] = 2.5 + Math.random() * 2;
            this.grav[i] = BUBBLE_RISE; this.size[i] = BUBBLE_SIZE * (0.5 + Math.random()); this.kind[i] = 2;
            this._colour(i, Math.min(1, 0.06 + rgb[0] * 2.3), Math.min(1, 0.07 + rgb[1] * 2.2), Math.min(1, 0.08 + rgb[2] * 2.1));
        }
    }

    update(dt) {
        if (!this.live) { this.mesh.count = this.bub.count = 0; return; }
        if (this.camera) this._q.copy(this.camera.quaternion);
        let nc = 0, nb = 0;
        const p = this.p, v = this.v;
        const wk = 1 - Math.exp(-WIND_DRAG * dt), wx = this.wind[0], wz = this.wind[1];
        let i = 0;
        while (i < this.live) {
            this.age[i] += dt;
            if (this.age[i] >= this.life[i]) { this._kill(i); continue; }
            const o = i * 3, kind = this.kind[i];
            v[o + 1] += this.grav[i] * dt;
            if (kind === 2) {
                // A bubble: held back by the water, wobbling, and gone at the surface.
                const k = 1 - Math.exp(-3 * dt);
                v[o + 1] -= v[o + 1] * k * 0.6;
                v[o] += (Math.sin(this.age[i] * 9 + i) * 0.4 - v[o]) * k;
                v[o + 2] += (Math.cos(this.age[i] * 8 + i * 1.7) * 0.4 - v[o + 2]) * k;
                if (this.waterAt && !this.waterAt(p[o], p[o + 1] + 0.05, p[o + 2])) { this._kill(i); continue; }
            } else {
                v[o] += (wx - v[o]) * wk;
                v[o + 2] += (wz - v[o + 2]) * wk;
                // A drop that falls back into the water is gone.
                if (kind === 1 && v[o + 1] < 0 && this.waterAt && this.waterAt(p[o], p[o + 1], p[o + 2])) { this._kill(i); continue; }
            }
            const nx = p[o] + v[o] * dt, ny = p[o + 1] + v[o + 1] * dt, nz = p[o + 2] + v[o + 2] * dt;
            if (this.solidAt(nx, ny, nz)) {
                if (kind !== 0) { this._kill(i); continue; }
                // Land: bounce a little and skid.
                v[o] *= 0.4; v[o + 2] *= 0.4; v[o + 1] *= -0.25;
            } else {
                p[o] = nx; p[o + 1] = ny; p[o + 2] = nz;
            }
            const c = this._c.setRGB(this.col[o], this.col[o + 1], this.col[o + 2]);
            if (kind === 2) {
                // A bubble faces the camera, and wobbles as it rises: a little wider, then taller.
                const s = this.size[i], w = 0.07 * Math.sin(this.age[i] * 14 + i * 2.3);
                this._m.compose(this._v.set(p[o], p[o + 1], p[o + 2]), this._q, this._s.set(s * (1 + w), s * (1 - w), s));
                this.bub.setMatrixAt(nb, this._m);
                this.bub.setColorAt(nb++, c);
            } else {
                const s = this.size[i] * (1 - 0.6 * (this.age[i] / this.life[i]));
                this._m.makeScale(s, s, s).setPosition(p[o], p[o + 1], p[o + 2]);
                this.mesh.setMatrixAt(nc, this._m);
                this.mesh.setColorAt(nc++, c);
            }
            i++;
        }
        for (const [m, n] of [[this.mesh, nc], [this.bub, nb]]) {
            m.count = n;
            if (!n) continue;
            m.instanceMatrix.needsUpdate = true;
            if (m.instanceColor) m.instanceColor.needsUpdate = true;
        }
    }

    // Swap the last live particle into slot i.
    _kill(i) {
        const last = --this.live;
        if (i === last) return;
        for (let k = 0; k < 3; k++) { this.p[i * 3 + k] = this.p[last * 3 + k]; this.v[i * 3 + k] = this.v[last * 3 + k]; }
        this.age[i] = this.age[last];
        this.life[i] = this.life[last];
        this.grav[i] = this.grav[last];
        this.size[i] = this.size[last];
        this.kind[i] = this.kind[last];
        for (let k = 0; k < 3; k++) this.col[i * 3 + k] = this.col[last * 3 + k];
    }

    clear() { this.live = 0; this.mesh.count = 0; this.bub.count = 0; }

    dispose() {
        for (const m of [this.mesh, this.bub]) {
            this.scene.remove(m);
            m.geometry.dispose();
            m.material.dispose();
            m.dispose();
        }
    }
}
