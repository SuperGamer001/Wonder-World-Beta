/**
 * MobModels — draws the mob models of engine/MobModelDefs.js.
 *
 * One mesh, one draw call per mob. A model is a skeleton of bones with skins
 * drawn over them (engine/MobShapes.js), but it is not drawn as a tree of
 * meshes (a cow would be two dozen draw calls): its shapes share one geometry,
 * and each frame the posed position of every vertex is worked out here on the
 * CPU — a matrix per bone (poseMatrices), a thousand or two vertices per mob —
 * and uploaded. A vertex near a joint follows two bones, each by its share, so
 * the skin bends there instead of parting. That is far cheaper than the draw
 * calls it saves, needs no skinning variant of any shader, and the shadow pass
 * draws the animated shape with its ordinary depth material.
 *
 * Light is baked into the vertex colours in the same pass: every vertex is
 * shaded by the sun or moon from its own normal, so a rounded flank is shaded
 * round (and a mob sits in the world's light rather than its own), and scaled
 * by the light where the mob stands (EntityManager: sky, time of day,
 * torches). The material is therefore an unlit MeshBasicMaterial, shared by
 * every mob that wears the same texture. Position and colour live in one
 * interleaved buffer: one upload per mob per frame.
 *
 * Textures: a model's look is a stack of layers (data/textures/entities/,
 * painted by tools/gen_mob_textures.mjs) — a Quiddle is skin, clothes, hair. A
 * layer may be dyed (`{ name, tint }`): it is painted in grey and multiplied by
 * the colour, so one file serves every colour of a garment or a head of hair.
 * A layer's file holds only the patches it paints, each with a border of its
 * own colour, and layers.json says where each is. A look's texture holds only
 * the patches the look wears (`_layoutFor`), laid out afresh, and its layers
 * are drawn over one another into it — in an array of pixels, sent as it is —
 * the first time that look appears; it is
 * kept while a mob wears it (and a few more besides, for the next to come
 * along). A model with hundreds of layers (a Quiddle: `lazyLayers`) has each
 * fetched the first time a look wants it, and the look is drawn again when it
 * comes.
 *
 * A Quiddle's face is not a texture file: it is drawn on the skin when a look
 * is made (engine/QuiddleFace.js), at the texels of the skull that face
 * forward (`model.faceTexels`), so that every shape of eye, brow and mouth can
 * be moved and sized as the look says. It is drawn again in each of its
 * expressions (QuiddleFace's EXPRESSIONS: a blink, a smile, a wince …), each
 * into a copy of the face's part of the texture, a little at a time over the
 * frames that follow; the shader reads the copy the mob's pose says
 * (`pose.face`, a vertex attribute), so changing face costs nothing.
 */

import * as THREE from 'three';
import { MODELS } from './engine/MobModelDefs.js';
import { PX, shapeMesh, partShown, layoutKey, packCells } from './engine/MobShapes.js';
import { ANIMATORS, makePose, resetPose, makeAnimState, poseMatrices, GPU_POSE_PARS } from './engine/MobAnim.js';
import { faceSetup, faceKey, shadeFace, faceBusy, expressionBoxes, EXPRESSIONS, EXPR } from './engine/QuiddleFace.js';
import { assetUrl, hasAsset } from './engine/Assets.js';
import { ATMOS_GLSL, CLOUD_VEIL_GLSL, UNDER_GLSL } from './AtmosGLSL.js';

// How a vertex is shaded, as terrain is: SHADE_AMBIENT is what the sky gives a
// surface turned away from the light, SHADE_SKY how much of that an underside
// loses (bellies and chins are darker than backs), and the rest comes with
// facing the sun or moon. One facing it squarely from above is 1.
const SHADE_AMBIENT = 0.62;
const SHADE_SKY = 0.05;
const SHADE_DIRECT = 1 - SHADE_AMBIENT;
// Vertex colours multiply the texture in linear light; the terrain shader
// multiplies display values. This exponent makes the two dim alike.
const GAMMA = 2.2;
// shade ^ GAMMA, looked up: a pow() per vertex was most of the cost of a pose.
const SHADE_STEPS = 512;
const SHADE_LUT = new Float32Array(SHADE_STEPS + 1);
for (let i = 0; i <= SHADE_STEPS; i++) SHADE_LUT[i] = Math.pow(i / SHADE_STEPS, GAMMA);

const STRIDE = 7;   // x y z r g b, and which of its faces it wears (a Quiddle's expression)
const KEEP_LOOKS = 20;   // looks (a texture each, and a geometry) kept when nobody is wearing them
// Of a frame, spent making looks — a mob's of the world, put together over
// several frames (create's `defer`) — and drawing their expressions, until all
// are done. A new Quiddle's look is a quarter of a second of work and more;
// made all at once, as it was, every villager that came into view, or woke as
// the player came back, stopped the game that long (several at once, a second
// and more, keys and mouse with it).
const LOOK_BUDGET_MS = 4;
// A job waiting on another (a look on its texture, a texture on its files)
// yields this: the jobs behind it go first.
const WAIT = Symbol('wait');
// What a mob whose look is still being made is drawn with: nothing.
const NOT_YET = new THREE.MeshBasicMaterial({ visible: false });

// ── Fog and cloud on the mobs ────────────────────────────────────────────────
// A mob is veiled by what veils the ground at its distance (the user,
// 2026-12-02: "Fog and clouds don't affect mobs which makes them way too easy
// to find (or can be kind of freaky at times)"): the render-distance fog, the
// weather's fog and haze, the cloud between the camera and it, and the water
// when the camera is in it — the very functions the chunk shaders use
// (AtmosGLSL), on the world's own uniforms (setFog). Three.js's own fog, which
// these materials used to have, was one colour, by view depth, and knew no
// weather. Until setFog (the Character screen, the menus) it does nothing.
const FOG_GLSL = ATMOS_GLSL + CLOUD_VEIL_GLSL + UNDER_GLSL + `
uniform float uFogNear;
uniform float uFogFar;
uniform float uMobFog;
uniform bool  uLinearOut;
varying vec3 vMobWorld;
vec3 mobFog(vec3 c) {
    vec3 r = vMobWorld - cameraPosition;
    vec2 a = r.xz * r.xz;
    float f = clamp((sqrt(sqrt(dot(a, a))) - uFogNear) / max(uFogFar - uFogNear, 0.001), 0.0, 1.0);
    float w = 0.0;
    if (uHaze > 0.0 || uFogDensity > 0.0) { w = weatherFog(cameraPosition, r); f = max(f, w); }
    // As the land (world.js applyFog): into the sky behind, or the weather's fog.
    if (f > 0.0) { vec3 d = normalize(r); c = mix(c, mix(skyColorFor(d), fogColorFor(d), w), f); }
    if (uUnder.y > 0.5) c = underFog(c, r);
    return cloudVeil(c, r);
}
`;
// Where Three.js's fog went (after the colour is in the target's space: display values on the canvas, linear for Eye Adaptation).
const FOG_FRAGMENT = `
if (uMobFog > 0.5) {
    vec3 fc = gl_FragColor.rgb;
    if (uLinearOut) fc = pow(max(fc, 0.0), vec3(1.0 / 2.2));
    fc = mobFog(fc);
    if (uLinearOut) fc = pow(max(fc, 0.0), vec3(2.2));
    gl_FragColor.rgb = fc;
}`;
const FOG_NAMES = [...new Set([...FOG_GLSL.matchAll(/uniform\s+\w+\s+(\w+)/g)].map(m => m[1]))];
NOT_YET.name = 'mob-not-yet';
const FACES = EXPRESSIONS.length;
const PIXEL_BUDGET = 48 * 1048576;   // bytes of layers' pixels kept, read out of their images, for the next look

/**
 * How a smooth model's texture is read (replacing three's map_fragment): the
 * face from the copy of it drawn in the mob's expression, if it wears one and
 * this is where the face is; and never coarser than the third level, since a
 * patch's own border is four texels wide and past it lies another patch.
 */
const MAP_FRAGMENT = /* glsl */`
#ifdef USE_MAP
    vec2 mapUv = vMapUv, gx = dFdx(vMapUv), gy = dFdy(vMapUv);
    if (vFace > 0) {
        vec4 r = uFaceRect[vFace];
        if (mapUv.x > r.x && mapUv.x < r.z && mapUv.y > r.y && mapUv.y < r.w) mapUv += uFaceShift[vFace];
    }
    vec2 texels = vec2(textureSize(map, 0));
    float far = max(length(gx * texels), length(gy * texels));
    float k = far > 4.0 ? 4.0 / far : 1.0;
    vec4 sampledDiffuseColor = textureGrad(map, mapUv, gx * k, gy * k);
    diffuseColor *= sampledDiffuseColor;
#endif
`;

/**
 * Posed on the GPU (a mob of the world: create's `gpu`). Posing every vertex
 * on the CPU and sending them all again each frame was most of what a mob
 * cost — a villager, 4,000 vertices, about a fifth of a millisecond, every
 * frame it could be seen. Instead the vertex shader does it: each vertex
 * follows its bone, or two by their shares, from the bones' matrices in a
 * small texture of the mob's own (three texels a bone, a row of its 3 × 4
 * matrix each: MobAnim.poseMatrices, as it is), and is shaded there as pose()
 * shades it on the CPU. A frame's upload is that texture — under 8 KB for a
 * villager, 112 KB of vertices before — and every mob of one look shares one
 * set of vertices. The shadow pass's depth shader (Shadows.js) poses them the
 * same way, told which texture by the mob's onBeforeRender. (GPU_POSE_PARS,
 * the posing itself, is in MobAnim.js beside poseMatrices.)
 */
const GPU_SHADE_PARS = /* glsl */`
uniform vec3 uMobLight;         // toward the sun or moon, in the model's own space
uniform vec3 uMobTint;          // the light where it stands, times its tint
uniform vec3 uMobGlow;          // light of its own (under the crosshair)
uniform float uMobFace;         // the expression it wears
`;
// In place of three's begin_vertex: the pose, and the shading pose() would have baked into the colours.
const GPU_POSE_VERTEX = /* glsl */`
    vec4 r0, r1, r2;
    vec3 transformed = posedBy(r0, r1, r2);
    vec3 sn = vec3(dot(r0.xyz, normal), dot(r1.xyz, normal), dot(r2.xyz, normal));
    if (bone.y >= 0.0) sn = normalize(sn);     // two turns mixed come out a little short of a turn
    float facing = dot(sn, uMobLight);
    float shade = clamp(${(SHADE_AMBIENT - SHADE_SKY).toFixed(4)} + ${SHADE_SKY.toFixed(4)} * sn.y + (facing > 0.0 ? ${SHADE_DIRECT.toFixed(4)} * facing : 0.0), 0.0, 1.0);
    vColor.rgb = pow(shade, ${GAMMA.toFixed(2)}) * uMobTint + uMobGlow;
`;

/**
 * The static half of a model's geometry — what does not change with the pose —
 * for the parts that are not `hidden`: a variant's own hair and no other. Its
 * texture coordinates are where `lay` has put each patch.
 */
function buildStatic(model, hidden, build, lay) {
    const steps = buildStaticSteps(model, hidden, build, lay);
    let r;
    do r = steps.next(); while (!r.done);
    return r.value;
}

/** buildStatic a shape at a time: a generator that stops after each (a look made over several frames: MobModels.create's `defer`). */
function* buildStaticSteps(model, hidden, build, lay) {
    const rest = [], normal = [], uv = [], index = [], ba = [], bb = [], bw = [];
    const W = lay.width, H = lay.height;
    for (let pi = 0; pi < model.parts.length; pi++) {
        const p = model.parts[pi];
        if (hidden[pi]) continue;
        for (const shape of p.shapes) {
            yield;
            const m = shapeMesh(model, shape), base = rest.length / 3, pt = [0, 0, 0], n = [0, 0, 0], tx = [0, 0];
            // A build moves the model's own vertices: broader here, thicker there, a face reshaped.
            // It is told where each one's texel is (in the model's own layout), and may turn its normal.
            if (build) for (let i = 0, j = 0; i < m.pos.length; i += 3, j += 2) {
                pt[0] = m.pos[i]; pt[1] = m.pos[i + 1]; pt[2] = m.pos[i + 2];
                n[0] = m.nrm[i]; n[1] = m.nrm[i + 1]; n[2] = m.nrm[i + 2];
                tx[0] = m.uv[j]; tx[1] = m.uv[j + 1];
                build.point(pt, shape.tag, shape, tx, n);
                m.pos[i] = pt[0]; m.pos[i + 1] = pt[1]; m.pos[i + 2] = pt[2];
                m.nrm[i] = n[0]; m.nrm[i + 1] = n[1]; m.nrm[i + 2] = n[2];
            }
            for (const v of m.pos) rest.push(v);
            for (const v of m.nrm) normal.push(v);
            for (let i = 0; i < m.uv.length; i += 2) {
                // From the model's layout to the look's: the patch the vertex is on, moved to where the look has it.
                const u = m.uv[i], v = m.uv[i + 1];
                const f = shape.patches.find(q => u >= q.x - 0.5 && u <= q.x + q.w + 0.5 && v >= q.y - 0.5 && v <= q.y + q.h + 0.5) ?? shape.patches[0];
                uv.push((u - f.x + lay.pos[f.id * 2]) / W, 1 - (v - f.y + lay.pos[f.id * 2 + 1]) / H);
            }
            for (const i of m.idx) index.push(base + i);
            for (let i = 0; i < m.ba.length; i++) { ba.push(m.ba[i]); bb.push(m.bw[i] > 0 ? m.bb[i] : -1); bw.push(m.bw[i]); }
        }
    }
    // Vertices one after another that follow the same bone, or the same two,
    // are a run: its matrices are fetched once.
    const verts = rest.length / 3, runs = [];
    for (let v = 0; v < verts;) {
        let e = v + 1;
        while (e < verts && ba[e] === ba[v] && bb[e] === bb[v]) e++;
        runs.push(ba[v], bb[v], v, e);
        v = e;
    }
    let reach = 0, halfWidth = 0;
    for (let i = 0; i < rest.length; i++) {
        reach = Math.max(reach, Math.abs(rest[i]));
        if (i % 3 === 0) halfWidth = Math.max(halfWidth, Math.abs(rest[i]));
    }
    let pivots = null;
    if (build) {
        pivots = new Float32Array(model.parts.length * 3);
        model.parts.forEach((p, i) => pivots.set(build.pivot(p.name, [...p.pivot]), i * 3));
    }
    const bones = new Float32Array(verts * 2);
    for (let v = 0; v < verts; v++) { bones[v * 2] = ba[v]; bones[v * 2 + 1] = bb[v]; }
    return {
        pivots,
        rest: new Float32Array(rest),
        normal: new Float32Array(normal),
        runs: new Int32Array(runs),            // bone, second bone or −1, first vertex, one past the last
        share: new Float32Array(bw),           // how much of each vertex follows the second bone
        bones,                                 // each vertex's bone and second bone (−1: none), for the GPU pose
        gpu: null,                             // … and its attributes, made when first wanted (_gpuGeometryFor)
        uv: new THREE.BufferAttribute(new Float32Array(uv), 2),
        index: new THREE.BufferAttribute(verts > 65535 ? new Uint32Array(index) : new Uint16Array(index), 1),
        verts, triangles: index.length / 3,
        reach, halfWidth,
    };
}

/** Run `fn` on the next frame (or soon, where there are no frames). */
const nextFrame = (fn) => typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : setTimeout(fn, 16);

export class MobModels {
    /** @param {string|null} dir where the texture layers are (with a trailing slash); null: none, plain clay */
    constructor(dir = 'data/textures/entities/') {
        this.dir = dir;
        // The world's fog, cloud and water uniforms (setFog); until then the mobs are not veiled.
        this._fog = null;
        this._fogOn = { value: 0 };
        this._static = new Map();     // model name + shown parts → buildStatic (the most recently made last)
        this._images = new Map();     // layer name → HTMLImageElement | null (missing)
        this._index = {};             // layers.json: model → layer → [w, h, patch, x, y, …]
        this._layouts = new Map();    // model name + shown parts → where a look's texture has each patch
        this._materials = new Map();  // "model:layer+layer" → { material, texture, users }
        this._pool = new Map();       // the same key as _static → spare instance geometries
        this._gpuPool = new Map();    // … and spare ones of the GPU pose (which share their attributes: _gpuGeometryFor)
        this._pixels = new Map();     // layer name → its pixels, read out of its image (the least recently used first)
        this._pixelBytes = 0;
        this._colours = new Map();    // a dye → [r, g, b]
        this._decoder = null;         // the canvas a layer's image is read out on
        this._jobs = [];              // looks still to make and expressions still to draw (generators), a little each frame
        this._pumping = false;
        this._reachOf = new Map();    // model name → how far its last look reached (px), for a look not made yet
        this._mat = new Float32Array(64 * 12);
        this._rayPos = new Float32Array(0);   // a GPU-posed mob's vertices, worked out for rayHit (_gpuPositions)
        this._warmGpu = new Map();            // model name → the GPU-posed warm-up instance, kept (warmupMeshes)
        this.loaded = false;
    }

    has(name) { return !!MODELS[name]; }
    model(name) { return MODELS[name] ?? null; }

    /**
     * Fetch and decode every texture layer of every model, so the first mob
     * of a kind costs nothing when it appears. A missing file is not an
     * error: that layer is simply left out.
     */
    async load() {
        if (this.dir !== null) {
            // (A GamePack may stand in for any of these files: engine/Assets.js.)
            try { this._index = await (await fetch(assetUrl(`${this.dir}layers.json`))).json(); } catch { this._index = {}; }
        }
        const names = new Set();
        for (const m of Object.values(MODELS)) {
            if (m.lazyLayers) { m.faceTexels?.(); continue; }   // fetched as looks want them; the face's texels worked out now, while loading
            if (m.allLayers) { for (const l of m.allLayers()) names.add(l); continue; }
            const counts = Object.entries(m.variants);
            // Every choice of every variant, one at a time, names every layer.
            const base = Object.fromEntries(counts.map(([k]) => [k, 0]));
            const add = (list) => { for (const l of list) names.add(typeof l === 'string' ? l : l.name); };
            add(m.layers(base));
            for (const [k, n] of counts) for (let i = 1; i < n; i++) add(m.layers({ ...base, [k]: i }));
        }
        await Promise.all([...names].map((name) => this._fetch(name)));
        // The layers fetched as looks want them are fetched now too, in the background, so that the
        // first Quiddle of a look met in the world is (usually) not drawn without its clothes.
        for (const m of Object.values(MODELS)) if (m.lazyLayers && this.dir !== null) for (const l of m.allLayers?.() ?? []) this._fetch(l);
        // Textures painted for another layout of a model are wrong for this one.
        try {
            const painted = await (await fetch(assetUrl(`${this.dir}layout.json`))).json();
            for (const [name, m] of Object.entries(MODELS)) {
                if (painted[name] !== undefined && painted[name] !== layoutKey(m)) {
                    console.warn(`[mobs] the ${name} model has changed since its textures were painted: run "npm run mobtex"`);
                }
            }
        } catch { /* no record: nothing to compare */ }
        this.loaded = true;
    }

    /** A layer's image (or null: there is none), fetched once; a promise while on its way. */
    _fetch(name) {
        if (this.dir === null) { this._images.set(name, null); return Promise.resolve(null); }
        const had = this._images.get(name);
        if (had !== undefined) return had instanceof Promise ? had : Promise.resolve(had);
        const p = new Promise((resolve) => {
            const img = new Image();
            img.onload = () => { this._images.set(name, img); resolve(img); };
            img.onerror = () => { this._images.set(name, null); resolve(null); };
            img.src = assetUrl(`${this.dir}${name}.png`);
        });
        this._images.set(name, p);
        return p;
    }

    /** Resolves when everything a look is drawn with has been fetched (the Character screen waits for it). */
    ready(name, variant) {
        const model = MODELS[name];
        if (!model) return Promise.resolve();
        const v = model.upgrade ? model.upgrade(variant) : variant;
        return Promise.all(model.layers(v).map(l => this._fetch(typeof l === 'string' ? l : l.name))).then(() => {});
    }

    /**
     * Where a look's texture has each patch: only those of the parts it shows
     * (`hidden` says which not), close together, each with its border; and for
     * a model with a face, a copy of the face's part of it for each expression
     * after the first. A smooth model's patches start at multiples of four, so
     * that its smaller levels, down to the third, keep each patch to itself.
     */
    _layoutFor(model, hidden, key) {
        let lay = this._layouts.get(key);
        if (lay) return lay;
        const G = model.gutter, shown = [];
        model.parts.forEach((p, pi) => { if (!hidden[pi]) for (const sh of p.shapes) for (const f of sh.patches) shown.push(f); });
        const sizes = shown.map(f => [f.w, f.h]), T = model.faceTexels?.() ?? null;
        if (T) for (let e = 1; e < FACES; e++) sizes.push([T.rect[2], T.rect[3]]);
        const pk = packCells(sizes, G, model.smooth ? 4 : 1);
        const pos = new Int32Array(model.patchList.length * 2).fill(-1);
        shown.forEach((f, k) => { pos[f.id * 2] = pk.xy[k * 2]; pos[f.id * 2 + 1] = pk.xy[k * 2 + 1]; });
        const faces = [];
        if (T) for (let e = 1; e < FACES; e++) faces[e] = [pk.xy[(shown.length + e - 1) * 2], pk.xy[(shown.length + e - 1) * 2 + 1]];
        lay = { key, width: pk.width, height: pk.height, pos, faces };
        this._layouts.set(key, lay);
        if (this._layouts.size > 2 * KEEP_LOOKS) this._layouts.delete(this._layouts.keys().next().value);
        return lay;
    }

    /**
     * A layer of a GamePack's mob that wears an animal's model with a texture
     * of its own (its entity's `skin`): "cow_2" of a zebra is "zebra_2", if a
     * pack in use has that file — else the animal's own. Painted on a copy of
     * the animal's file, it is laid out as that is (layers.json: `base`).
     */
    _skinned(model, l, skin) {
        if (!skin || !/^[a-z0-9_]{1,40}$/.test(skin) || this.dir === null || !l.name.startsWith(model.name)) return l;
        const name = skin + l.name.slice(model.name.length);
        return hasAsset(`${this.dir}${name}.png`) ? { ...l, name, base: l.name } : l;
    }

    /** A look's layers ({ name, tint }), and the key its material is kept under. */
    _lookOf(model, variant, lay, skin = '') {
        const layers = model.layers(variant).map(l => this._skinned(model, typeof l === 'string' ? { name: l, tint: null } : l, skin));
        const key = `${model.name}:${lay.key}:${layers.map(l => l.tint ? `${l.name}${l.tint}` : l.name).join('+')}${model.faceTexels ? `|${faceKey(variant)}` : ''}`;
        return { layers, key };
    }

    /**
     * The material of a look (one more wearer of it). `defer`: if it is new, its
     * texture is put together over the frames that follow (a job: `_composeJob`)
     * rather than now, and `drawn` says when it is.
     */
    _materialFor(model, variant, lay, defer = false, skin = '') {
        const { layers, key } = this._lookOf(model, variant, lay, skin);
        let hit = this._materials.get(key);
        if (hit) { hit.users++; return hit; }

        // The look is put together in a plain array of pixels and sent as it is: a canvas did the same
        // with a dozen composite operations a dyed layer and a read back for the face, ten times slower.
        const data = new Uint8Array(lay.width * lay.height * 4);
        const texture = new THREE.DataTexture(data, lay.width, lay.height, THREE.RGBAFormat, THREE.UnsignedByteType);
        texture.flipY = true;   // the rows top first, as the geometry's coordinates have them
        // A model that is drawn smooth (a Quiddle: a drawn face, cloth) is filtered, with smaller
        // levels for far off (MAP_FRAGMENT goes no further than the third: a patch's border is
        // four texels); the animals keep their texels crisp, as the ground does, and have none.
        if (model.smooth) {
            texture.magFilter = THREE.LinearFilter;
            texture.minFilter = THREE.LinearMipmapLinearFilter;
            texture.generateMipmaps = true;
            texture.anisotropy = 4;
        } else {
            texture.magFilter = texture.minFilter = THREE.NearestFilter;
            texture.generateMipmaps = false;
        }
        texture.colorSpace = THREE.SRGBColorSpace;
        const material = new THREE.MeshBasicMaterial({ map: texture, vertexColors: true, alphaTest: 0.5 });
        material.name = `mob-${model.name}`;
        hit = { key, material, texture, users: 1, data, model, variant, layers, lay, generation: 0, drawn: false };
        if (model.smooth) this._faceShader(hit);
        this._withFog(material);
        this._materials.set(key, hit);
        if (defer) { this._jobs.push(this._composeJob(hit)); this._pump(); }
        else this._compose(hit);
        this._trim();
        return hit;
    }

    /**
     * Veil the mobs as the ground is veiled (FOG_GLSL): `uniforms` holds the
     * world's own uniform objects — the atmosphere's, and uFogNear / uFogFar —
     * which every mob material from now on shares. Call before any is drawn.
     */
    setFog(uniforms) {
        this._fog = uniforms;
        this._fogOn.value = uniforms ? 1 : 0;
    }

    /** Give a mob material the world's fog, cloud and water (FOG_GLSL), in place of Three.js's fog. */
    _withFog(material) {
        const before = material.onBeforeCompile, key = material.customProgramCacheKey;
        const own = Object.prototype.hasOwnProperty.call(material, 'customProgramCacheKey');
        material.fog = false;
        material.onBeforeCompile = (sh, r) => {
            before.call(material, sh, r);
            const fog = this._fog;
            if (fog) for (const k of FOG_NAMES) if (fog[k]) sh.uniforms[k] = fog[k];
            sh.uniforms.uMobFog = this._fogOn;
            sh.vertexShader = sh.vertexShader
                .replace('#include <common>', '#include <common>\nvarying vec3 vMobWorld;')
                .replace('#include <project_vertex>', '#include <project_vertex>\n\tvMobWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
            sh.fragmentShader = sh.fragmentShader
                .replace('#include <common>', `#include <common>\n${FOG_GLSL}`)
                .replace('#include <fog_fragment>', FOG_FRAGMENT);
        };
        material.customProgramCacheKey = () => `${own ? key.call(material) : 'mob'}-fog`;
    }

    /**
     * The shader of a smooth model's material: MAP_FRAGMENT, and the face it
     * reads from — for each expression, where the face is (a rectangle of the
     * texture, empty until that expression is drawn) and how far off its copy is.
     */
    _faceShader(hit) {
        const rects = Array.from({ length: FACES }, () => new THREE.Vector4(2, 2, -1, -1));
        const shifts = Array.from({ length: FACES }, () => new THREE.Vector2(0, 0));
        hit.faceUniforms = { rects, shifts };
        hit.material.onBeforeCompile = (sh) => {
            sh.uniforms.uFaceRect = { value: rects };
            sh.uniforms.uFaceShift = { value: shifts };
            sh.vertexShader = sh.vertexShader
                .replace('#include <common>', '#include <common>\nattribute float face;\nflat varying int vFace;')
                .replace('#include <uv_vertex>', '#include <uv_vertex>\n\tvFace = int(face + 0.5);');
            sh.fragmentShader = sh.fragmentShader
                .replace('#include <common>', `#include <common>\nflat varying int vFace;\nuniform vec4 uFaceRect[${FACES}];\nuniform vec2 uFaceShift[${FACES}];`)
                .replace('#include <map_fragment>', MAP_FRAGMENT);
        };
        hit.material.customProgramCacheKey = () => 'mob-face';
    }

    /**
     * A layer's pixels ({ data, w, h }), read out of its image once and kept
     * while there is room (PIXEL_BUDGET, the least recently used let go first);
     * null if it has none.
     */
    _pixelsOf(name) {
        let px = this._pixels.get(name);
        if (px) { this._pixels.delete(name); this._pixels.set(name, px); return px; }
        const img = this._images.get(name);
        if (!img || img instanceof Promise) return null;
        const w = img.naturalWidth, h = img.naturalHeight;
        if (!this._decoder) this._decoder = document.createElement('canvas');
        const c = this._decoder;
        if (c.width < w || c.height < h) { c.width = Math.max(c.width, w); c.height = Math.max(c.height, h); }
        const cx = c.getContext('2d', { willReadFrequently: true });
        cx.clearRect(0, 0, w, h);
        cx.drawImage(img, 0, 0);
        px = { data: cx.getImageData(0, 0, w, h).data, w, h };
        this._pixels.set(name, px);
        this._pixelBytes += w * h * 4;
        for (const [k, v] of this._pixels) {
            if (this._pixelBytes <= PIXEL_BUDGET || k === name) break;
            this._pixels.delete(k); this._pixelBytes -= v.w * v.h * 4;
        }
        return px;
    }

    /** A colour (#rgb, #rrggbb, or anything a canvas knows) as [r, g, b], 0 … 1. */
    _colour(css) {
        let c = this._colours.get(css);
        if (c) return c;
        let s = css;
        if (!/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(s)) {
            const cx = (this._decoder ??= document.createElement('canvas')).getContext('2d', { willReadFrequently: true });
            cx.fillStyle = '#000'; cx.fillStyle = css; s = cx.fillStyle;
        }
        if (s.length === 4) s = '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
        const n = parseInt(s.slice(1), 16);
        c = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
        this._colours.set(css, c);
        return c;
    }

    /**
     * Draw one layer of a look over `dst` (RGBA, `W` × `H`): each of its
     * patches the look has (`only`: of those, only these patch numbers), with
     * its border, from where its file has it to where the look's texture does,
     * moved by (ox, oy) and cut to `dst`. A dyed layer is its grey times the
     * colour; its alpha says how much of it there is (as a canvas draws one).
     */
    _blendLayer(dst, W, H, model, l, lay, only = null, ox = 0, oy = 0) {
        const px = this._pixelsOf(l.name);
        if (!px) return;
        const entry = this._index[model.name]?.[l.name] ?? (l.base ? this._index[model.name]?.[l.base] : undefined), G = model.gutter, src = px.data, SW = px.w;
        const [tr, tg, tb] = l.tint ? this._colour(l.tint) : [1, 1, 1];
        const cell = (sx, sy, w, h, dx, dy) => {
            // Cut to the target.
            if (dx < 0) { sx -= dx; w += dx; dx = 0; }
            if (dy < 0) { sy -= dy; h += dy; dy = 0; }
            if (dx + w > W) w = W - dx;
            if (dy + h > H) h = H - dy;
            if (w <= 0 || h <= 0) return;
            for (let y = 0; y < h; y++) {
                let s = ((sy + y) * SW + sx) * 4, d = ((dy + y) * W + dx) * 4;
                for (let x = 0; x < w; x++, s += 4, d += 4) {
                    const sa = src[s + 3];
                    if (sa === 0) continue;
                    const r = src[s] * tr, g = src[s + 1] * tg, b = src[s + 2] * tb;
                    if (sa === 255) { dst[d] = r; dst[d + 1] = g; dst[d + 2] = b; dst[d + 3] = 255; continue; }
                    // Over what is there, as a canvas draws: straight alpha.
                    const a = sa / 255, da = dst[d + 3] / 255 * (1 - a), oa = a + da;
                    dst[d] = (r * a + dst[d] * da) / oa; dst[d + 1] = (g * a + dst[d + 1] * da) / oa; dst[d + 2] = (b * a + dst[d + 2] * da) / oa;
                    dst[d + 3] = oa * 255;
                }
            }
        };
        if (entry) {
            for (let k = 2; k < entry.length; k += 3) {
                const id = entry[k], dx = lay.pos[id * 2];
                if (dx < 0 || (only && !only.has(id))) continue;
                const p = model.patchList[id];
                cell(entry[k + 1] - G, entry[k + 2] - G, p.w + 2 * G, p.h + 2 * G, dx - G - ox, lay.pos[id * 2 + 1] - G - oy);
            }
        } else {
            // A file with no index: painted in the model's own layout (before there was one, or by a pack).
            for (const p of model.patchList) {
                const dx = lay.pos[p.id * 2];
                if (dx < 0 || (only && !only.has(p.id))) continue;
                if (p.x + p.w <= px.w && p.y + p.h <= px.h) cell(p.x, p.y, p.w, p.h, dx - ox, lay.pos[p.id * 2 + 1] - oy);
            }
        }
    }

    /**
     * Draw a look's layers over one another, and its face. A layer not fetched
     * yet is asked for, and the look drawn again when everything has come; until
     * then it is drawn with what there is. Its expressions are drawn after it.
     */
    _compose(hit) {
        const { model, layers, lay } = hit;
        const pending = layers.some(l => { const i = this._images.get(l.name); return i === undefined || i instanceof Promise; });
        if (pending) {
            Promise.all(layers.map(l => this._fetch(l.name))).then(() => {
                if (this._materials.get(hit.key) === hit) this._compose(hit);   // unless let go of meanwhile
            });
            if (hit.drawn) return;
        }
        const steps = this._composeSteps(hit);
        while (!steps.next().done) { /* all at once */ }
        if (hit.faceLayer >= 0 && !pending) { this._jobs.push(this._drawExpressions(hit, hit.generation)); this._pump(); }
    }

    /**
     * _compose over several frames, for a look made with `defer`: once every
     * layer it wants has come, its layers one at a time and its face a few
     * hundred texels at a time; then its expressions.
     */
    *_composeJob(hit) {
        const alive = () => this._materials.get(hit.key) === hit;
        const waiting = () => hit.layers.some(l => { const i = this._images.get(l.name); return i === undefined || i instanceof Promise; });
        if (waiting()) {
            let come = false;
            Promise.all(hit.layers.map(l => this._fetch(l.name))).then(() => { come = true; });
            while (!come) { if (!alive()) return; yield WAIT; }
        }
        if (!alive()) return;
        yield* this._composeSteps(hit);
        if (hit.faceLayer >= 0 && alive()) this._jobs.push(this._drawExpressions(hit, hit.generation));
    }

    /** The work of _compose: a generator that stops after each layer, and now and then in the face. */
    *_composeSteps(hit) {
        const { model, layers, lay } = hit;
        hit.generation++;
        const data = hit.data, W = lay.width, H = lay.height;
        data.fill(0);
        let drawn = 0;
        hit.faceLayer = -1;
        for (let i = 0; i < layers.length; i++) {
            const l = layers[i], img = this._images.get(l.name);
            if (!img || img instanceof Promise) continue;
            drawn++;
            this._blendLayer(data, W, H, model, l, lay);
            if (l.face && model.faceTexels) { yield* this._paintFaceSteps(hit); hit.faceLayer = i; }
            yield;
        }
        if (drawn === 0) {
            // No texture at all: a plain clay figure rather than nothing.
            for (let o = 0; o < data.length; o += 4) { data[o] = 0xb9; data[o + 1] = 0xa7; data[o + 2] = 0x9a; data[o + 3] = 255; }
        }
        hit.drawn = true;
        hit.texture.needsUpdate = true;
        // Its expressions: none shows until they are all drawn again.
        if (hit.faceUniforms) for (const r of hit.faceUniforms.rects) r.set(2, 2, -1, -1);
    }

    /** The face's part of a look's texture: [x, y, w, h] of it, its border included, and where the skull's patch is. */
    _faceRegion(hit) {
        const T = hit.model.faceTexels(), G = hit.model.gutter, lay = hit.lay;
        const sx = lay.pos[T.patch.id * 2], sy = lay.pos[T.patch.id * 2 + 1];
        return [sx + T.rect[0] - G, sy + T.rect[1] - G, T.rect[2] + 2 * G, T.rect[3] + 2 * G, sx, sy];
    }

    /**
     * Shade the face onto `d` (RGBA of the region [X, Y, w] of the texture),
     * each texel of the skull that faces forward with QuiddleFace as `L` says
     * — or, given `box` ([i0, j0, i1, j1] of the skull's patch), those in it.
     * A generator: it stops now and then (`yield`), for the frames between —
     * given a box, or `step`.
     */
    *_shade(d, X, Y, w, sx, sy, L, T, box = null, step = false) {
        const { ij, pts } = T, aa = T.aa, rgb = [0, 0, 0];
        for (let n = 0, t = 0; t < ij.length; t += 2, n++) {
            const i = ij[t], j = ij[t + 1];
            if (box && (i < box[0] || i > box[2] || j < box[1] || j > box[3])) continue;
            if ((box || step) && (n & 511) === 0) yield;
            const o = ((sy + j - Y) * w + (sx + i - X)) * 4, k0 = n * 12;
            const r0 = d[o] / 255, g0 = d[o + 1] / 255, b0 = d[o + 2] / 255;
            // Where there is only soft shading, once at the middle of the texel; near an edge, four times across it.
            const cx = (pts[k0] + pts[k0 + 3] + pts[k0 + 6] + pts[k0 + 9]) / 4, cy = (pts[k0 + 1] + pts[k0 + 4] + pts[k0 + 7] + pts[k0 + 10]) / 4;
            if (!faceBusy(L, cx, cy)) {
                rgb[0] = r0; rgb[1] = g0; rgb[2] = b0;
                shadeFace(L, cx, cy, (pts[k0 + 2] + pts[k0 + 5] + pts[k0 + 8] + pts[k0 + 11]) / 4, rgb, aa);
                d[o] = rgb[0] * 255; d[o + 1] = rgb[1] * 255; d[o + 2] = rgb[2] * 255;
                continue;
            }
            let r = 0, g = 0, b = 0;
            for (let s = 0, k = k0; s < 4; s++, k += 3) {
                rgb[0] = r0; rgb[1] = g0; rgb[2] = b0;
                shadeFace(L, pts[k], pts[k + 1], pts[k + 2], rgb, aa);
                r += rgb[0]; g += rgb[1]; b += rgb[2];
            }
            d[o] = r * 63.75; d[o + 1] = g * 63.75; d[o + 2] = b * 63.75;
        }
    }

    /** The face drawn on the skin, as it is: QuiddleFace at each texel of the skull that faces forward. */
    *_paintFaceSteps(hit) {
        const T = hit.model.faceTexels(), [X, Y, w, h, sx, sy] = this._faceRegion(hit), W = hit.lay.width, d = hit.data;
        // The skin under the face, for the expressions.
        const skin = hit.skin = new Uint8Array(w * h * 4);
        for (let y = 0; y < h; y++) skin.set(d.subarray(((Y + y) * W + X) * 4, ((Y + y) * W + X + w) * 4), y * w * 4);
        yield* this._shade(d, 0, 0, W, sx, sy, faceSetup(hit.variant, 0), T, null, true);
    }

    /**
     * A look's face in each of its expressions after the first, each into its
     * own copy of the face's region: the skin as it was under the face, the face
     * drawn on it in that expression (only where the expression changes it:
     * QuiddleFace's expressionBoxes), and the layers drawn after the skin (hair
     * over the brow, stubble) drawn over it again. A little each frame; the
     * texture is sent once all are done, and only then does any show.
     */
    *_drawExpressions(hit, generation) {
        const { model, lay } = hit, T = model.faceTexels(), G = model.gutter;
        const alive = () => hit.generation === generation && this._materials.get(hit.key) === hit;
        const [X, Y, w, h, sx, sy] = this._faceRegion(hit);
        const skull = new Set([T.patch.id]), later = hit.layers.slice(hit.faceLayer + 1);
        const W = hit.lay.width, H = hit.lay.height, rects = [];
        for (let e = 1; e < FACES; e++) {
            yield;
            if (!alive()) return;
            // Which texels the expression changes: those round the parts it changes.
            const L = faceSetup(hit.variant, e), boxes = expressionBoxes(L, e), box = [Infinity, Infinity, -Infinity, -Infinity];
            for (let t = 0, n = 0; t < T.ij.length; t += 2, n++) {
                const k = n * 12, x = (T.pts[k] + T.pts[k + 9]) / 2, y = (T.pts[k + 1] + T.pts[k + 10]) / 2;
                if (!boxes.some(b => x >= b[0] && x <= b[1] && y >= b[2] && y <= b[3])) continue;
                box[0] = Math.min(box[0], T.ij[t]); box[1] = Math.min(box[1], T.ij[t + 1]);
                box[2] = Math.max(box[2], T.ij[t]); box[3] = Math.max(box[3], T.ij[t + 1]);
            }
            if (box[0] > box[2]) continue;
            // Shade a texel's width round it too: the texture is read across the edge of the box.
            const wide = [box[0] - G, box[1] - G, box[2] + G, box[3] + G];
            const d = new Uint8Array(hit.skin);
            yield* this._shade(d, X, Y, w, sx, sy, L, T, wide);
            if (!alive()) return;
            for (const l of later) {
                const img = this._images.get(l.name);
                if (img && !(img instanceof Promise)) this._blendLayer(d, w, h, model, l, lay, skull, X, Y);
            }
            const [fx, fy] = lay.faces[e];
            for (let y = 0; y < h; y++) hit.data.set(d.subarray(y * w * 4, (y + 1) * w * 4), ((fy - G + y) * W + fx - G) * 4);
            // Where the face shows it (the texture's own coordinates, v up), and how far off the copy is.
            rects[e] = [(sx + box[0]) / W, 1 - (sy + box[3] + 1) / H, (sx + box[2] + 1) / W, 1 - (sy + box[1]) / H,
                (fx - (sx + T.rect[0])) / W, -(fy - (sy + T.rect[1])) / H];
        }
        if (!alive()) return;
        hit.texture.needsUpdate = true;
        const U = hit.faceUniforms;
        for (let e = 1; e < FACES; e++) if (rects[e]) { U.rects[e].set(rects[e][0], rects[e][1], rects[e][2], rects[e][3]); U.shifts[e].set(rects[e][4], rects[e][5]); }
        hit.expressions = true;
    }

    /**
     * Work through the looks still to make and the expressions still to draw,
     * LOOK_BUDGET_MS of each frame, first come first; one waiting on another
     * (WAIT) goes to the back, and a frame in which all of them are waiting
     * stops there.
     */
    _pump() {
        if (this._pumping) return;
        this._pumping = true;
        const tick = () => {
            const until = performance.now() + LOOK_BUDGET_MS, jobs = this._jobs;
            let waiting = 0;
            while (jobs.length && waiting < jobs.length && performance.now() < until) {
                const r = jobs[0].next();
                if (r.done) { jobs.shift(); waiting = 0; }
                else if (r.value === WAIT) { jobs.push(jobs.shift()); waiting++; }
                else waiting = 0;
            }
            if (jobs.length) nextFrame(tick); else this._pumping = false;
        };
        nextFrame(tick);
    }

    /** Resolves when every look made so far has its expressions drawn (tools, tests). */
    settled() {
        return new Promise((resolve) => {
            const check = () => this._jobs.length ? nextFrame(check) : resolve();
            check();
        });
    }

    /**
     * Looks nobody wears any more are let go of, oldest first, once there are
     * more than KEEP_LOOKS of them: with colours to choose, nearly every Quiddle
     * met is a look of its own, and each is a texture and a geometry.
     */
    _trim() {
        if (this._materials.size > KEEP_LOOKS) {
            for (const [k, m] of this._materials) {
                if (this._materials.size <= KEEP_LOOKS) break;
                if (m.users > 0) continue;
                m.material.dispose(); m.texture.dispose();
                this._materials.delete(k);
            }
        }
        if (this._static.size > KEEP_LOOKS) {
            for (const k of this._static.keys()) {
                if (this._static.size <= KEEP_LOOKS) break;
                this._static.delete(k);    // whoever still wears it keeps their own
                for (const g of this._pool.get(k) ?? []) g.dispose();
                this._pool.delete(k);
                for (const g of this._gpuPool.get(k) ?? []) g.dispose();
                this._gpuPool.delete(k);
            }
        }
    }

    /**
     * A new mob of `name` (a key of MODELS) wearing `variant`. `scale`
     * stretches the whole model. Returns null for an unknown model.
     *
     * `opts.defer`: a look not made yet is made over the frames that follow
     * (LOOK_BUDGET_MS of each), not now: the instance comes back at once, with
     * nothing to draw (`pending`, its mesh hidden, `st` null — pose and rayHit
     * do nothing), and is filled in when its look is ready. For the mobs of the
     * world, which come and go as the player moves; the player's own body, the
     * Character screen and the menus want theirs now.
     */
    create(name, variant = {}, scale = 1, opts = null) {
        const model = MODELS[name];
        if (!model) return null;
        // A look saved before the model changed, in the choices there are now.
        if (model.upgrade) variant = model.upgrade(variant);
        // A choice for every variant the model has; anything left out is the first.
        const chosen = {};
        for (const [k, n] of Object.entries(model.variants)) chosen[k] = Math.max(0, Math.min(n - 1, (variant?.[k] ?? 0) | 0));
        variant = chosen;
        // Parts this variant does not wear have no vertices at all, and no place in its texture.
        const hidden = model.parts.map(p => !partShown(p, variant));
        const shown = `${name}:${hidden.map(h => h ? 0 : 1).join('')}`;
        const lay = this._layoutFor(model, hidden, shown);
        // A model may give each look a build of its own: a shape, and a size.
        const build = model.build?.(variant) ?? null;
        const key = `${shown}:${build?.key ?? ''}`;
        let st = this._static.get(key);
        scale *= build?.scale ?? 1;
        const skin = opts?.skin ?? '';      // a GamePack's mob: its own texture on this model (_skinned)
        // `gpu`: posed by the vertex shader (GPU_POSE_PARS), not here — the mobs of the world.
        const gpu = !!opts?.gpu;
        if (opts?.defer && !(st && this._materials.get(this._lookOf(model, variant, lay, skin).key)?.drawn)) {
            return this._deferred(name, model, variant, scale, hidden, build, lay, key, skin, gpu);
        }
        if (!st) { this._static.set(key, st = buildStatic(model, hidden, build, lay)); this._trim(); }
        this._reachOf.set(name, st.reach);

        const geometry = gpu ? this._gpuGeometryFor(st, key, scale) : this._geometryFor(model, st, key, scale);
        const look = this._materialFor(model, variant, lay, false, skin);
        const mesh = new THREE.Mesh(geometry, look.material);
        mesh.name = `mob:${name}`;
        const inst = {
            name, model, variant, scale, mesh, st, key, look,
            buffer: gpu ? null : geometry.attributes.position.data,
            gpu: null,          // its GPU pose (_gpuPoseOf), if it has one
            pose: makePose(model),
            anim: makeAnimState(),
            death: 0,           // 0 alive … 1 lying on its side
            tint: [1, 1, 1],
            glow: 0,            // light of its own, added to every vertex (the mob under the crosshair)
            face: 0,            // the expression it wears (QuiddleFace: EXPR), as the animator last said
        };
        if (gpu) this._gpuPoseOf(inst, look);
        this.pose(inst, 1, null);
        return inst;
    }

    /**
     * An instance geometry of a look's shape, for the GPU pose: its own only in
     * its bounds — the vertices, as they are at rest, with their normals, bones
     * and shares, are the look's, shared by every mob wearing it.
     */
    _gpuGeometryFor(st, key, scale) {
        let geometry = this._gpuPool.get(key)?.pop();
        if (!geometry) {
            st.gpu ??= {
                position: new THREE.BufferAttribute(st.rest, 3),
                normal:   new THREE.BufferAttribute(st.normal, 3),
                bone:     new THREE.BufferAttribute(st.bones, 2),
                share:    new THREE.BufferAttribute(st.share, 1),
            };
            geometry = new THREE.BufferGeometry();
            for (const [name, attribute] of Object.entries(st.gpu)) geometry.setAttribute(name, attribute);
            geometry.setAttribute('uv', st.uv);
            geometry.setIndex(st.index);
        }
        geometry.boundingSphere = this._sphere(st.reach, scale);
        return geometry;
    }

    /**
     * Give `inst` its GPU pose: a texture of its bones' matrices, and a
     * material of its own — the look's texture, and the uniforms that make it
     * this mob (its light, tint, glow, expression and size) — whose shader
     * poses and shades it. Its mesh tells the shadow pass's depth shader which
     * bones to pose it by (onBeforeRender, and back to none after).
     */
    _gpuPoseOf(inst, look) {
        const model = inst.model, parts = model.parts.length;
        const data = new Float32Array(parts * 12);
        const texture = new THREE.DataTexture(data, parts * 3, 1, THREE.RGBAFormat, THREE.FloatType);
        texture.magFilter = texture.minFilter = THREE.NearestFilter;
        texture.generateMipmaps = false;
        texture.needsUpdate = true;
        const u = {
            uBones:    { value: texture },
            uMobScale: { value: PX * inst.scale },
            uMobLight: { value: new THREE.Vector3(0.35, 0.87, 0.35) },
            uMobTint:  { value: new THREE.Vector3(1, 1, 1) },
            uMobGlow:  { value: new THREE.Vector3(0, 0, 0) },
            uMobFace:  { value: 0 },
        };
        const material = new THREE.MeshBasicMaterial({ map: look.texture, vertexColors: true, alphaTest: 0.5 });
        material.name = `mob-${model.name}-gpu`;
        const smooth = !!model.smooth, face = look.faceUniforms;
        material.onBeforeCompile = (sh) => {
            Object.assign(sh.uniforms, u);
            sh.vertexShader = sh.vertexShader
                .replace('#include <common>', `#include <common>\n${GPU_POSE_PARS}${GPU_SHADE_PARS}${smooth ? 'flat varying int vFace;\n' : ''}`)
                .replace('#include <begin_vertex>', GPU_POSE_VERTEX);
            if (smooth) {
                sh.uniforms.uFaceRect = { value: face.rects };
                sh.uniforms.uFaceShift = { value: face.shifts };
                sh.vertexShader = sh.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\n\tvFace = int(uMobFace + 0.5);');
                sh.fragmentShader = sh.fragmentShader
                    .replace('#include <common>', `#include <common>\nflat varying int vFace;\nuniform vec4 uFaceRect[${FACES}];\nuniform vec2 uFaceShift[${FACES}];`)
                    .replace('#include <map_fragment>', MAP_FRAGMENT);
            }
        };
        material.customProgramCacheKey = () => smooth ? 'mob-gpu-face' : 'mob-gpu';
        this._withFog(material);
        inst.mesh.material = material;
        inst.gpu = { data, texture, material, u };
        // The shadow pass draws it with its depth shader (scene.overrideMaterial), not this material.
        inst.mesh.onBeforeRender = (r, s, c, g, m) => {
            const du = m.uniforms;
            if (m === material || !du?.uSkin) return;
            du.uSkin.value = 1; du.uBones.value = texture; du.uMobScale.value = u.uMobScale.value;
            m.uniformsNeedUpdate = true;
        };
        inst.mesh.onAfterRender = (r, s, c, g, m) => {
            const du = m.uniforms;
            if (m === material || !du?.uSkin) return;
            du.uSkin.value = 0;
            m.uniformsNeedUpdate = true;
        };
    }

    /** Where every vertex of a GPU-posed `inst` is, as it was last posed (in blocks, its own space): for rayHit. */
    _gpuPositions(inst) {
        const st = inst.st, M = inst.gpu.data, k = PX * inst.scale;
        const out = this._rayPos.length >= st.verts * 3 ? this._rayPos : (this._rayPos = new Float32Array(st.verts * 3));
        const rest = st.rest, runs = st.runs, share = st.share;
        for (let r = 0; r < runs.length; r += 4) {
            const m = runs[r] * 12, second = runs[r + 1], n = second * 12;
            for (let v = runs[r + 2], end = runs[r + 3]; v < end; v++) {
                const i = v * 3, x = rest[i], y = rest[i + 1], z = rest[i + 2];
                if (second < 0) {
                    out[i]     = (M[m] * x + M[m + 1] * y + M[m + 2] * z + M[m + 3]) * k;
                    out[i + 1] = (M[m + 4] * x + M[m + 5] * y + M[m + 6] * z + M[m + 7]) * k;
                    out[i + 2] = (M[m + 8] * x + M[m + 9] * y + M[m + 10] * z + M[m + 11]) * k;
                } else {
                    const w = share[v], u = 1 - w;
                    for (let row = 0; row < 3; row++) {
                        const a = m + row * 4, b = n + row * 4;
                        out[i + row] = ((M[a] * u + M[b] * w) * x + (M[a + 1] * u + M[b + 1] * w) * y +
                                        (M[a + 2] * u + M[b + 2] * w) * z + (M[a + 3] * u + M[b + 3] * w)) * k;
                    }
                }
            }
        }
        return out;
    }

    /** An instance geometry of a look's shape: a spare one from the pool, or a new one. */
    _geometryFor(model, st, key, scale) {
        let geometry = this._pool.get(key)?.pop();
        if (!geometry) {
            geometry = new THREE.BufferGeometry();
            const buffer = new THREE.InterleavedBuffer(new Float32Array(st.verts * STRIDE), STRIDE);
            buffer.setUsage(THREE.DynamicDrawUsage);
            geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(buffer, 3, 0));
            geometry.setAttribute('color', new THREE.InterleavedBufferAttribute(buffer, 3, 3));
            if (model.smooth) geometry.setAttribute('face', new THREE.InterleavedBufferAttribute(buffer, 1, 6));
            geometry.setAttribute('uv', st.uv);
            geometry.setIndex(st.index);
        }
        geometry.boundingSphere = this._sphere(st.reach, scale);
        return geometry;
    }

    /** Wide enough for any pose (a death roll swings the whole body about its feet). */
    _sphere(reachPx, scale) {
        const reach = reachPx * PX * scale * 1.6;
        return new THREE.Sphere(new THREE.Vector3(0, reach * 0.4, 0), reach);
    }

    /** create's `defer`: the instance now, with nothing to draw; its look made by a job (_makeLook). */
    _deferred(name, model, variant, scale, hidden, build, lay, key, skin = '', gpu = false) {
        const geometry = new THREE.BufferGeometry();
        // As wide as the last look of the model reached (a mob's shadow and sight are worked out from it meanwhile).
        geometry.boundingSphere = this._sphere(this._reachOf.get(name) ?? 1.25 / PX, scale);
        const mesh = new THREE.Mesh(geometry, NOT_YET);
        mesh.name = `mob:${name}`;
        mesh.visible = false;
        const inst = {
            name, model, variant, scale, mesh, st: null, key, look: null, buffer: null, skin,
            gpu: null, wantGpu: gpu,
            pose: makePose(model), anim: makeAnimState(),
            death: 0, tint: [1, 1, 1], glow: 0, face: 0,
            pending: true,
        };
        this._jobs.push(this._makeLook(inst, hidden, build, lay));
        this._pump();
        return inst;
    }

    /**
     * Make a deferred instance's look: its shape (unless another of its build
     * was made), a shape at a time; its texture (a job of its own, which every
     * wearer waits on); and then its mesh, shown. Nothing if it is let go of meanwhile.
     */
    *_makeLook(inst, hidden, build, lay) {
        const { model, key } = inst;
        let st = this._static.get(key);
        if (!st) {
            st = yield* buildStaticSteps(model, hidden, build, lay);
            const had = this._static.get(key);
            if (had) st = had;
            else { this._static.set(key, st); this._trim(); }
        }
        this._reachOf.set(inst.name, st.reach);
        if (inst.released) return;
        const look = inst.look = this._materialFor(model, inst.variant, lay, true, inst.skin ?? '');
        while (!look.drawn) {
            if (inst.released || this._materials.get(look.key) !== look) return;
            yield WAIT;
        }
        if (inst.released) return;
        const mesh = inst.mesh;
        mesh.geometry.dispose();
        inst.st = st;
        if (inst.wantGpu) {
            mesh.geometry = this._gpuGeometryFor(st, key, inst.scale);
            this._gpuPoseOf(inst, look);
        } else {
            mesh.geometry = this._geometryFor(model, st, key, inst.scale);
            mesh.material = look.material;
            inst.buffer = mesh.geometry.attributes.position.data;
        }
        inst.pending = false;
        this.pose(inst, 1, null);
        mesh.visible = true;
    }

    /**
     * Pose `inst` from its anim state and write the vertices.
     * @param {number} light           how lit the mob is (0 … 1+)
     * @param {number[]|null} lightDir unit vector toward the sun or moon, in the
     *                                 model's own space (see toModelSpace); null = from above
     */
    pose(inst, light = 1, lightDir = null) {
        const { model, st, pose } = inst;
        if (st === null) return;   // its look is still being made (create's `defer`)
        resetPose(pose);
        ANIMATORS[inst.name]?.(pose, inst.anim);
        // A pose of the caller's own on top (Hands.js: arms held out in front of the eyes).
        inst.after?.(pose, inst.anim);
        if (inst.death > 0) {
            // Keel over sideways about the feet, and settle onto the ground.
            const k = inst.death * inst.death * (3 - 2 * inst.death);
            pose.r[2] += k * Math.PI * 0.5 * (inst.anim.seed > 0.5 ? 1 : -1);
            pose.t[1] += k * st.halfWidth * 0.8;
            if (inst.death > 0.3) pose.face = EXPR.BLINK;   // its eyes shut
        }
        inst.face = pose.face;
        if (this._mat.length < model.parts.length * 12) this._mat = new Float32Array(model.parts.length * 12);
        const M = poseMatrices(model, pose, this._mat, st.pivots);

        const k = PX * inst.scale, face = pose.face;
        const lx = lightDir ? lightDir[0] : 0.35, ly = lightDir ? lightDir[1] : 0.87, lz = lightDir ? lightDir[2] : 0.35;
        const lit = Math.pow(Math.max(0, light), GAMMA);
        const tr = lit * inst.tint[0], tg = lit * inst.tint[1], tb = lit * inst.tint[2];
        const base = SHADE_AMBIENT - SHADE_SKY;
        const gr = inst.glow, gg = inst.glow * 0.96, gb = inst.glow * 0.82;
        // Posed on the GPU: the matrices, and what pose() would have shaded with, for its shader.
        const g = inst.gpu;
        if (g) {
            g.data.set(M.subarray(0, g.data.length));
            g.texture.needsUpdate = true;
            const u = g.u;
            u.uMobScale.value = k;
            u.uMobLight.value.set(lx, ly, lz);
            u.uMobTint.value.set(tr, tg, tb);
            u.uMobGlow.value.set(gr, gg, gb);
            u.uMobFace.value = face;
            return;
        }
        // `inst.runs`: only some of the vertices are wanted (Hands.js: the arms).
        const rest = st.rest, nrm = st.normal, runs = inst.runs ?? st.runs, share = st.share, out = inst.buffer.array;
        for (let r = 0; r < runs.length; r += 4) {
            const m = runs[r] * 12, second = runs[r + 1], n = second * 12;
            const m0 = M[m], m1 = M[m + 1], m2 = M[m + 2], m3 = M[m + 3];
            const m4 = M[m + 4], m5 = M[m + 5], m6 = M[m + 6], m7 = M[m + 7];
            const m8 = M[m + 8], m9 = M[m + 9], m10 = M[m + 10], m11 = M[m + 11];
            for (let v = runs[r + 2], end = runs[r + 3]; v < end; v++) {
                const i = v * 3, o = v * STRIDE;
                const x = rest[i], y = rest[i + 1], z = rest[i + 2];
                const nx = nrm[i], ny = nrm[i + 1], nz = nrm[i + 2];
                let wx, wy, wz;
                if (second < 0) {
                    out[o]     = (m0 * x + m1 * y + m2 * z + m3) * k;
                    out[o + 1] = (m4 * x + m5 * y + m6 * z + m7) * k;
                    out[o + 2] = (m8 * x + m9 * y + m10 * z + m11) * k;
                    // The vertex's normal, turned with it.
                    wx = m0 * nx + m1 * ny + m2 * nz;
                    wy = m4 * nx + m5 * ny + m6 * nz;
                    wz = m8 * nx + m9 * ny + m10 * nz;
                } else {
                    // Between two bones: where each would put it, mixed by their shares.
                    const w = share[v], u = 1 - w;
                    const a0 = m0 * u + M[n] * w, a1 = m1 * u + M[n + 1] * w, a2 = m2 * u + M[n + 2] * w, a3 = m3 * u + M[n + 3] * w;
                    const a4 = m4 * u + M[n + 4] * w, a5 = m5 * u + M[n + 5] * w, a6 = m6 * u + M[n + 6] * w, a7 = m7 * u + M[n + 7] * w;
                    const a8 = m8 * u + M[n + 8] * w, a9 = m9 * u + M[n + 9] * w, a10 = m10 * u + M[n + 10] * w, a11 = m11 * u + M[n + 11] * w;
                    out[o]     = (a0 * x + a1 * y + a2 * z + a3) * k;
                    out[o + 1] = (a4 * x + a5 * y + a6 * z + a7) * k;
                    out[o + 2] = (a8 * x + a9 * y + a10 * z + a11) * k;
                    wx = a0 * nx + a1 * ny + a2 * nz;
                    wy = a4 * nx + a5 * ny + a6 * nz;
                    wz = a8 * nx + a9 * ny + a10 * nz;
                    // Two turns mixed come out a little short of a turn.
                    const l = 1 / (Math.sqrt(wx * wx + wy * wy + wz * wz) || 1);
                    wx *= l; wy *= l; wz *= l;
                }
                const facing = wx * lx + wy * ly + wz * lz;
                let s = base + SHADE_SKY * wy + (facing > 0 ? SHADE_DIRECT * facing : 0);
                s = s > 1 ? 1 : s < 0 ? 0 : s;
                const c = SHADE_LUT[(s * SHADE_STEPS + 0.5) | 0];
                out[o + 3] = c * tr + gr; out[o + 4] = c * tg + gg; out[o + 5] = c * tb + gb;
                out[o + 6] = face;
            }
        }
        inst.buffer.needsUpdate = true;
    }

    /**
     * Where a ray meets the mob as it is posed: its skin, triangle by
     * triangle — not a box round it, so the ray goes between a cow's legs and
     * over its back, and the shape turns and moves as the mob does. The ray is
     * in the model's own space (the mob's place taken off, turned by
     * toModelSpace), from (ox, oy, oz) along the unit vector (dx, dy, dz).
     * Returns how far along it the nearest hit is, or -1 for none within `max`.
     * A mob out of sight is not posed, and is met as it last was.
     */
    rayHit(inst, ox, oy, oz, dx, dy, dz, max) {
        if (inst.st === null) return -1;   // not there yet: nothing is drawn of it
        // (Posed on the GPU, its vertices are worked out here from its bones — only for a mob the ray comes near.)
        const gpu = !!inst.gpu, S = gpu ? 3 : STRIDE;
        const idx = inst.st.index.array, p = gpu ? this._gpuPositions(inst) : inst.buffer.array;
        let best = -1;
        for (let i = 0; i < idx.length; i += 3) {
            const a = idx[i] * S, b = idx[i + 1] * S, c = idx[i + 2] * S;
            const ax = p[a], ay = p[a + 1], az = p[a + 2];
            const e1x = p[b] - ax, e1y = p[b + 1] - ay, e1z = p[b + 2] - az;
            const e2x = p[c] - ax, e2y = p[c + 1] - ay, e2z = p[c + 2] - az;
            // Möller–Trumbore, from either side.
            const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
            const det = e1x * px + e1y * py + e1z * pz;
            if (det > -1e-10 && det < 1e-10) continue;
            const inv = 1 / det;
            const tx = ox - ax, ty = oy - ay, tz = oz - az;
            const u = (tx * px + ty * py + tz * pz) * inv;
            if (u < 0 || u > 1) continue;
            const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
            const v = (dx * qx + dy * qy + dz * qz) * inv;
            if (v < 0 || u + v > 1) continue;
            const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
            if (t >= 0 && t <= max && (best < 0 || t < best)) best = t;
        }
        return best;
    }

    /** A world-space direction turned into the space of a model facing `yaw`. */
    static toModelSpace(dir, yaw, out) {
        const c = Math.cos(yaw), s = Math.sin(yaw);
        out[0] = dir[0] * c - dir[2] * s;
        out[1] = dir[1];
        out[2] = dir[0] * s + dir[2] * c;
        return out;
    }

    /** Give back an instance's geometry for the next mob of its kind and look. */
    release(inst) {
        if (inst.released) return;
        if (inst.look) inst.look.users--;
        inst.released = true;
        if (inst.gpu) { inst.gpu.material.dispose(); inst.gpu.texture.dispose(); }
        if (this._static.get(inst.key) !== inst.st) { inst.mesh.geometry.dispose(); return; }   // a look let go of meanwhile
        const pools = inst.gpu ? this._gpuPool : this._pool;
        let pool = pools.get(inst.key);
        if (!pool) pools.set(inst.key, pool = []);
        pool.push(inst.mesh.geometry);
    }

    /** An instance of each kind of material there is (the animals', a face's), for warming up shaders (world.js). */
    warmupMeshes() {
        const names = [Object.keys(MODELS)[0], Object.keys(MODELS).find(n => MODELS[n].smooth)].filter((n, i, a) => n && a.indexOf(n) === i);
        // Each posed here and posed by the GPU (the mobs of the world), so both shaders are ready.
        return names.flatMap((name) => [false, true].map((gpu) => {
            // The GPU-posed one is kept, material and all, and shown again at the next warm-up:
            // disposed, its program could go with it, to be compiled again by the first mob.
            if (gpu && this._warmGpu.has(name)) return this._warmGpu.get(name).mesh;
            const inst = this.create(name, {}, 1, { gpu });
            inst.mesh.userData.warmupGeometry = false;
            if (gpu) this._warmGpu.set(name, inst);
            else this.release(inst);
            return inst.mesh;
        }));
    }

    dispose() {
        // (The warm-up instances first: released, their geometries go to the pools emptied below.)
        for (const inst of this._warmGpu.values()) this.release(inst);
        this._warmGpu.clear();
        for (const pool of this._pool.values()) for (const g of pool) g.dispose();
        this._pool.clear();
        for (const pool of this._gpuPool.values()) for (const g of pool) g.dispose();
        this._gpuPool.clear();
        for (const { material, texture } of this._materials.values()) { material.dispose(); texture.dispose(); }
        this._materials.clear();
        this._jobs.length = 0;
    }
}

export { MODELS };
