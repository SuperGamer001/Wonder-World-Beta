/**
 * Underwater — how the world looks with the camera in the water, drawn over
 * the frame after the scene (world.js `_render`, before the hands).
 *
 * The water itself does most of it, in every shader that draws a surface
 * (UNDER_GLSL in AtmosGLSL.js: `underFog`): what is seen through water is
 * veiled in the water's colour by how far the line of sight runs through it,
 * the red going first, and looking up, what is over the water shows through
 * a window in the surface. This pass adds what belongs to the eye, not the
 * world:
 *
 *   • a wash of the water's colour, deeper toward the edges of the view;
 *   • light from the surface coming down in soft, swaying shafts where the
 *     view looks up (still with Reduce Motion);
 *   • the waterline: the camera has a lens UNDER_LENS in front of it, and with
 *     the eyes at the surface — floating, or coming up — the lens is half in
 *     the water. The bottom of the screen is then under the water and the top
 *     over it, split along the level line of the water's surface, bright
 *     where the surface meets the lens and a little darker just under it;
 *   • drops of water running down the lens for a moment after it comes up out
 *     of the water.
 *
 * Every line of sight is worked out from the camera (the same test as the
 * world's shaders: `underDepth`), so the split here and the split in the world
 * are one line.
 */

import * as THREE from 'three';
import { UNDER_GLSL } from './AtmosGLSL.js';

const VERT = /* glsl */`
out vec2 vNdc;
void main() {
    vNdc = position.xy;
    gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAG = UNDER_GLSL + /* glsl */`
uniform mat4  uInvProj;      // the camera's projection, inverted
uniform mat3  uCamRot;       // … and its turn in the world
uniform float uDrops;        // 1 just after the lens came up out of the water, fading to 0
uniform float uDropT;        // seconds since it did
uniform float uAspect;
uniform float uReduce;       // Reduce Motion
uniform bool  uLinearOut;
in vec2 vNdc;
out vec4 fragColor;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 toOut(vec3 c) { return uLinearOut ? pow(max(c, 0.0), vec3(2.2)) : c; }

void main() {
    vec4 v = uInvProj * vec4(vNdc, 1.0, 1.0);
    vec3 dir = normalize(uCamRot * (v.xyz / v.w));
    float dep = underDepth(dir);
    float aa = max(fwidth(dep), 1e-5);
    float u = uUnder.y > 0.5 ? clamp(0.5 + dep / aa, 0.0, 1.0) : 0.0;
    float t = uUnder.w * (1.0 - uReduce);

    // Under the water: a wash of its colour, deeper toward the edges.
    vec2 sc = vec2(vNdc.x * uAspect, vNdc.y);
    float vig = smoothstep(0.35, 1.6, length(sc * vec2(0.75, 1.0)));
    float wa = (0.2 + 0.4 * vig) * u;
    vec3 wash = uUnderColor * (1.0 - 0.35 * vig);
    vec3 add = vec3(0.0);

    // Light from the surface, in shafts that sway, where the view looks up.
    float up = clamp(dir.y * 1.4 + 0.35, 0.0, 1.0) * clamp(1.0 - (-uUnder.x) * 0.02, 0.0, 1.0);
    float ax = dir.x / max(0.25, abs(dir.y) + 0.25) + dir.z * 0.6;
    float shafts = pow(0.5 + 0.5 * sin(ax * 7.0 + sin(t * 0.6 + ax * 2.3) * 1.2 + t * 0.25), 5.0)
                 * (0.6 + 0.4 * sin(ax * 2.9 - t * 0.4));
    add += uUnderColor * 2.2 * shafts * up * up * u * 0.22;

    // The waterline across the lens: bright where the surface meets it, a little darker just under.
    if (uUnder.y > 0.5) {
        float line = exp(-pow(dep / (aa * 2.0 + 0.0012), 2.0));
        add += vec3(0.82, 0.93, 1.0) * line * 0.32;
        float under = smoothstep(0.0, 0.004, dep) * (1.0 - smoothstep(0.004, 0.02, dep));
        wa += under * 0.12;
    }

    // Drops on the lens after it comes up: each a little lens of its own, running down.
    if (uDrops > 0.01) {
        vec2 g = sc * vec2(7.0, 4.5);
        vec2 cell = floor(g);
        float h = hash(cell);
        if (h > 0.45) {
            float fall = uDropT * (0.12 + 0.35 * hash(cell + 7.1));
            vec2 c = vec2(0.25 + 0.5 * hash(cell + 3.3), 0.75 - 0.5 * hash(cell + 5.7) - fall * 4.5);
            vec2 q = (fract(g) - c) * vec2(1.0, 1.35);
            float r = length(q) / (0.06 + 0.12 * hash(cell + 9.9));
            if (r < 1.0) {
                float rim = smoothstep(0.6, 0.95, r) * (1.0 - smoothstep(0.95, 1.0, r));
                float lit = smoothstep(0.2, -0.6, q.y + q.x * 0.3) * (1.0 - r);
                add += vec3(0.9, 0.95, 1.0) * (rim * 0.35 + lit * 0.25) * uDrops;
                wa += 0.12 * (1.0 - r) * uDrops;
            }
        }
    }
    fragColor = vec4(toOut(wash) * wa + toOut(add), wa);
}
`;

export class UnderwaterView {
    /** @param {object} atmos  makeAtmosUniforms() — shared, spread in (uUnder and the rest) */
    constructor(atmos) {
        this.uniforms = {
            ...atmos,
            uInvProj: { value: new THREE.Matrix4() },
            uCamRot:  { value: new THREE.Matrix3() },
            uDrops:   { value: 0 },
            uDropT:   { value: 0 },
            uAspect:  { value: 1 },
            uReduce:  { value: 0 },
        };
        this.material = new THREE.ShaderMaterial({
            glslVersion: THREE.GLSL3,
            vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms,
            depthTest: false, depthWrite: false, transparent: true,
            // Premultiplied: the frame is kept by (1 − alpha), and the colour added on top.
            blending: THREE.CustomBlending,
            blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
            blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
        });
        // One triangle over the whole screen.
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
        this.mesh = new THREE.Mesh(geo, this.material);
        this.mesh.frustumCulled = false;
        this.scene = new THREE.Scene();
        this.scene.add(this.mesh);
        this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
        this._wasUnder = false;
    }

    /**
     * Each frame, after the world's uniforms are set (`under`: the lens is in
     * the water). Drops start when it comes up out of it.
     */
    update(dt, under, reduceMotion) {
        const u = this.uniforms;
        if (this._wasUnder && !under) { u.uDrops.value = 1; u.uDropT.value = 0; }
        this._wasUnder = under;
        if (u.uDrops.value > 0) {
            u.uDropT.value += dt;
            u.uDrops.value = Math.max(0, 1 - u.uDropT.value / 2.4);
        }
        u.uReduce.value = reduceMotion ? 1 : 0;
    }

    /** Whether there is anything to draw this frame. */
    get wanted() { return this.uniforms.uUnder.value.y > 0.5 || this.uniforms.uDrops.value > 0.01; }

    /** Draw it over what is in the target now (the canvas, or Eye Adaptation's). */
    render(renderer, camera) {
        const u = this.uniforms;
        u.uInvProj.value.copy(camera.projectionMatrixInverse);
        u.uCamRot.value.setFromMatrix4(camera.matrixWorld);
        u.uAspect.value = camera.aspect || 1;
        const auto = renderer.autoClear;
        renderer.autoClear = false;
        renderer.render(this.scene, this.camera);
        renderer.autoClear = auto;
    }

    dispose() {
        this.mesh.geometry.dispose();
        this.material.dispose();
    }
}
