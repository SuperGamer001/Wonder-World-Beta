/**
 * AtmosGLSL — uniforms and GLSL shared by everything the atmosphere touches:
 * the chunk shaders, the sky, the clouds and precipitation.
 *
 * makeAtmosUniforms() returns one object of uniform objects. Every material
 * spreads it into its own `uniforms` ({ ...atmos, … }), which copies references
 * to the same uniform objects — so Atmosphere.update() writes each value once
 * and every material sees it. Never clone these (see world.js chunk materials).
 *
 * ATMOS_GLSL declares them and provides:
 *   cloudNoise / cloudCover / cloudThick / rainMask — the cloud field. The CPU
 *     twin is engine/CloudField.js; keep the two identical.
 *   fogColorFor(dir)   — fog/horizon colour looking along dir (brighter toward
 *                        the sun at sunrise and sunset)
 *   skyColorFor(dir)   — the sky's own colour along dir, before its sun, moon,
 *                        stars and clouds: the horizon's colour rising to the
 *                        zenith's in the pretty sky, the horizon's in the simple.
 *                        What the fog of distance hides land in
 *   weatherFog(o, r)   — how much weather fog lies along the ray o → o + r:
 *                        uniform haze (rain, snow, dust) plus exponential ground
 *                        fog that thins with height, so mist fills valleys and a
 *                        mountain top can look out over a sea of fog
 *   cloudSpan(o, d)    — the stretch of a ray that lies inside the cloud layer
 *
 * CLOUD_VEIL_GLSL (fragment shaders that draw surfaces: the chunks, far
 * terrain) provides cloudVeil(c, r): the colour c of a surface r away from the
 * camera, with whatever cloud lies in between drawn over it. The clouds are
 * drawn once a frame into a picture (Clouds.js, uCloudRT) that holds, for each
 * pixel, the cloud along the whole of that line of sight; the sky shows it as
 * it is, and a surface takes the share of it that is in front of it. So a
 * mountain top standing in the cloud fades into it, water is behind or in
 * front of cloud as it should be, and nothing depends on the order things are
 * drawn in — which is what used to go wrong with a cloud layer drawn as one
 * sheet after everything else.
 *
 * UNDER_GLSL (fragment shaders) is the water the camera is in: underFog(c, r)
 * veils what is seen through water in the water's colour, by how far the line
 * of sight runs through it, and underAt(r) says whether a line of sight is
 * seen from under the water at all. The camera is given a lens UNDER_LENS in
 * front of it: where that lens is below the surface, what is seen through it
 * is under water, and where it is above, not — so with the eyes at the
 * waterline the bottom of the screen is under the water and the top over it,
 * split along the line of the water's surface, level and still (Underwater.js
 * draws the rest of the look: the wash, the light, the line itself, drops on
 * the lens). Everything is relative to the camera (uUnder.x is the surface
 * less the camera's height), so it is exact however far out the player is.
 *
 * OUTPUT_GLSL (fragment shaders only) is how every shader the game writes itself
 * hands over its colour: displayOut(c). The game's colours are display values;
 * that is what the canvas wants. With Eye Adaptation on (PostFX.js) the scene
 * goes to a linear half-float target instead, and uLinearOut — set by world.js
 * around that one render — converts them. Three.js's own materials (mobs,
 * dropped items) make the same switch themselves.
 */

import * as THREE from 'three';
import {
    CLOUD_PERIOD_A, CLOUD_PERIOD_B, CLOUD_MIX_A, DETAIL_SHIFT, COVER_SOFT, THICK_GAIN,
} from './engine/CloudField.js';

export const CLOUD_BASE = 192;   // world Y of the cloud layer's underside
export const CLOUD_TOP  = 290;   // … and of the tallest cloud tops in fair weather (236, then 262 until the world got taller on 2026-12-05)
export const CLOUD_TOWER = 150;  // a storm's clouds tower this much higher (Atmosphere sets uCloudTop by how dark the weather is)
export const CIRRUS_Y   = 1100;  // the high cloud: thin wisps of ice far over the heaps (Sky.js)
export const CLOUD_REACH = 360;  // furthest a line of sight is followed through the layer, blocks
export const UNDER_LENS = 0.3;   // how far in front of the camera its lens is, for the waterline (blocks)

const f = (x) => Number(x).toFixed(6);

export function makeAtmosUniforms() {
    return {
        uSkySunDir:   { value: new THREE.Vector3(0, 1, 0) },   // the real sun (sky, fog glow)
        uMoonDir:     { value: new THREE.Vector3(0, -1, 0) },
        uFogColor:    { value: new THREE.Vector3(0.53, 0.81, 0.92) },
        uFogSun:      { value: new THREE.Vector3() },           // glow added toward the sun
        uFogDensity:  { value: 0 },
        uFogBase:     { value: 64 },
        uFogScale:    { value: 60 },
        uHaze:        { value: 0 },
        uCloudMap:    { value: null },
        uCloudOffA:   { value: new THREE.Vector2() },
        uCloudOffB:   { value: new THREE.Vector2() },
        uCloudThresh: { value: 2 },
        uRainBase:    { value: 0 },
        uCloudBase:   { value: CLOUD_BASE },
        uCloudTop:    { value: CLOUD_TOP },
        // The clouds as drawn this frame (Clouds.js): whether there are any,
        // the picture, and one over its size on screen in pixels.
        uCloudOn:     { value: 0 },
        uCloudRT:     { value: null },
        uCloudPx:     { value: new THREE.Vector2(1, 1) },
        uAmbient:     { value: new THREE.Vector3(1, 1, 1) },    // sky-light colour
        uSkyZenith:   { value: new THREE.Vector3(0.27, 0.51, 0.9) }, // the sky straight up, as the pretty sky draws it (water reflects it)
        uSkyGrad:     { value: 0 },                              // 1: the pretty sky, whose colour rises from the horizon's to the zenith's (Sky.setMode)
        uDirect:      { value: new THREE.Vector3(1, 1, 1) },    // direct light colour × strength
        uFlash:       { value: 0 },                              // lightning on open ground
        uWet:         { value: 0 },
        uIce:         { value: 0 },
        uTime:        { value: 0 },                              // seconds, wrapped
        uWind:        { value: new THREE.Vector4() },            // xy wind (blocks/s), z gustiness
        uLinearOut:   { value: false },                          // drawing into PostFX's linear target
        // The water the camera is in (UNDER_GLSL; world.js sets them each frame).
        uUnder:       { value: new THREE.Vector4(0, 0, UNDER_LENS, 0) },   // surface − camera y, lens in water (0/1), lens distance, seconds
        uUnderColor:  { value: new THREE.Vector3(0.05, 0.2, 0.26) },
        uCamFwd:      { value: new THREE.Vector3(0, 0, -1) },
    };
}

// Fragment shaders: the water the camera is in (see the top of this file).
export const UNDER_GLSL = `
uniform vec4 uUnder;
uniform vec3 uUnderColor;
uniform vec3 uCamFwd;

// How far under the waterline the lens is where the line of sight r (from the camera) crosses it: above 0, under.
float underDepth(vec3 r) {
    float k = uUnder.z / max(dot(r, uCamFwd), 1e-3 * length(r));
    vec3 p = r * k;
    return uUnder.x - p.y;
}
// 1 where the line of sight r is seen from under the water (soft over a pixel or so), 0 where it is not.
float underAt(vec3 r) {
    if (uUnder.y < 0.5) return 0.0;
    return clamp(0.5 + underDepth(r) / 0.0008, 0.0, 1.0);
}
// The colour c of a surface r away, seen through the water: the red taken out
// first, then the water's own colour, by how far the line runs through water
// (up to where it comes out of the surface, if it does: looking up, what is
// over the water is seen through a window).
vec3 underFog(vec3 c, vec3 r) {
    float u = underAt(r);
    if (u <= 0.0) return c;
    float d = length(r), s = uUnder.x;
    if (r.y > 0.0 && s >= 0.0) d *= clamp(s / max(r.y, 1e-4), 0.0, 1.0);
    float f = 1.0 - exp(-d * 0.085);
    vec3 seen = c * mix(vec3(1.0), vec3(0.55, 0.82, 0.92), min(1.0, d * 0.15));
    return mix(c, mix(seen, uUnderColor, f), u);
}
`;

// Fragment shaders only: sRGBTransferEOTF comes from Three.js's fragment prefix.
export const OUTPUT_GLSL = `
uniform bool uLinearOut;
vec4 displayOut(vec4 c) {
    return uLinearOut ? sRGBTransferEOTF(vec4(max(c.rgb, 0.0), c.a)) : c;
}
`;

export const ATMOS_GLSL = `
uniform vec3  uSkySunDir;
uniform vec3  uMoonDir;
uniform vec3  uFogColor;
uniform vec3  uFogSun;
uniform float uFogDensity;
uniform float uFogBase;
uniform float uFogScale;
uniform float uHaze;
uniform sampler2D uCloudMap;
uniform vec2  uCloudOffA;
uniform vec2  uCloudOffB;
uniform float uCloudThresh;
uniform float uRainBase;
uniform float uCloudBase;
uniform float uCloudTop;
uniform vec3  uAmbient;
uniform vec3  uSkyZenith;
uniform float uSkyGrad;
uniform vec3  uDirect;
uniform float uFlash;
uniform float uWet;
uniform float uIce;
uniform float uTime;
uniform vec4  uWind;

// textureLod, level 0: this is read inside loops and branches, where a lookup
// that needs screen derivatives is not allowed — and the map's smaller levels
// are a softer field (Clouds.js reads them for the look of a cloud), not this one.
float cloudNoise(vec2 xz) {
    float a = textureLod(uCloudMap, (xz + uCloudOffA) * ${f(1 / CLOUD_PERIOD_A)}, 0.0).r;
    float b = textureLod(uCloudMap, (xz + uCloudOffB) * ${f(1 / CLOUD_PERIOD_B)} + vec2(${f(DETAIL_SHIFT[0])}, ${f(DETAIL_SHIFT[1])}), 0.0).r;
    return a * ${f(CLOUD_MIX_A)} + b * ${f(1 - CLOUD_MIX_A)};
}
float cloudCover(float n) { return smoothstep(uCloudThresh, uCloudThresh + ${f(COVER_SOFT)}, n); }
float cloudThick(float n) { return clamp((n - uCloudThresh) * ${f(THICK_GAIN)}, 0.0, 1.0); }
float rainMask(float n) {
    return cloudCover(n) * clamp(uRainBase + (1.0 - uRainBase) * smoothstep(0.1, 0.55, cloudThick(n)), 0.0, 1.0);
}

vec3 fogColorFor(vec3 dir) {
    return uFogColor + uFogSun * pow(max(dot(dir, uSkySunDir), 0.0), 8.0);
}

// The sky's colour looking along dir, as the sky draws it under its sun, moon,
// stars and clouds (Sky.js): in the pretty sky the horizon's colour rising to
// the zenith's, in the simple one the horizon's. Land the fog of distance has
// hidden is this, so it is the sky behind it. (It faded into the horizon's
// colour alone, and a mountain far off standing high in the view — they reach
// 470 since worldGen 5 — showed as a pale shape against a deeper sky.)
vec3 skyColorFor(vec3 dir) {
    vec3 col = fogColorFor(dir);
    if (uSkyGrad < 0.5) return col;
    return mix(uSkyZenith, col, pow(1.0 - clamp(dir.y, 0.0, 1.0), 2.6));
}

// hazeLen caps how much of the ray passes through haze (rain, snow, dust).
float weatherFogHaze(vec3 o, vec3 r, float hazeLen) {
    float d = length(r);
    float od = uHaze * min(d, hazeLen);
    if (uFogDensity > 0.0) {
        float lo = -40.0;
        float y0 = max(o.y - uFogBase, lo);
        float y1 = max(o.y + r.y - uFogBase, lo);
        float dy = y1 - y0;
        float e0 = exp(-y0 / uFogScale);
        float integ = abs(dy) < 0.05 ? e0 * d : uFogScale * (e0 - exp(-y1 / uFogScale)) * d / dy;
        od += uFogDensity * integ;
    }
    return 1.0 - exp(-od);
}
float weatherFog(vec3 o, vec3 r) { return weatherFogHaze(o, r, 1e9); }

// The stretch of the ray o + d·t (d a unit vector) that lies in the cloud
// layer, at most ${CLOUD_REACH} blocks of it: x where it begins, y where it ends.
// None when y <= x.
vec2 cloudSpan(vec3 o, vec3 d) {
    float t0 = 0.0, t1 = 0.0;
    if (abs(d.y) < 1e-4) {
        if (o.y > uCloudBase && o.y < uCloudTop) t1 = ${f(CLOUD_REACH)};
    } else {
        float a = (uCloudBase - o.y) / d.y, b = (uCloudTop - o.y) / d.y;
        t0 = max(min(a, b), 0.0);
        t1 = max(a, b);
    }
    return vec2(t0, min(t1, t0 + ${f(CLOUD_REACH)}));
}
`;

// The cloud picture round the pixel at px: eight reads in two rings (the
// picture is at half resolution, and each read is already the mean of four of
// its pixels). Together they even out the pattern the march sampled along its
// steps with (stepOffset, Clouds.js), which at a low angle — long steps — is
// otherwise a hatching of vertical streaks. The sky's backdrop and the veil
// on surfaces both read the picture through this, so a peak standing in the
// cloud and the sky beside it show the same cloud (the veil read it once, and
// so had the hatching the backdrop's reads take out).
// Needs uCloudRT and uCloudPx declared. Level 0 by name: the veil reads it
// after branches that differ from pixel to pixel.
export const CLOUD_PICTURE_GLSL = `
vec4 cloudPicture(vec2 px) {
    vec2 uv = px * uCloudPx, o = uCloudPx * 2.0, w = uCloudPx * 6.0;
    return 0.125 * (
        textureLod(uCloudRT, uv + vec2(o.x, o.y * 0.4), 0.0) + textureLod(uCloudRT, uv + vec2(-o.x * 0.4, o.y), 0.0) +
        textureLod(uCloudRT, uv - vec2(o.x, o.y * 0.4), 0.0) + textureLod(uCloudRT, uv - vec2(-o.x * 0.4, o.y), 0.0) +
        textureLod(uCloudRT, uv + vec2(w.x * 0.7, -w.y * 0.7), 0.0) + textureLod(uCloudRT, uv + vec2(w.x * 0.7, w.y * 0.7), 0.0) +
        textureLod(uCloudRT, uv - vec2(w.x * 0.7, -w.y * 0.7), 0.0) + textureLod(uCloudRT, uv - vec2(w.x * 0.7, w.y * 0.7), 0.0));
}
`;

// Needs ATMOS_GLSL. Fragment shaders only.
export const CLOUD_VEIL_GLSL = `
uniform float uCloudOn;
uniform sampler2D uCloudRT;
uniform vec2  uCloudPx;
${CLOUD_PICTURE_GLSL}

// Colour c of a surface r away from the camera, behind the cloud between them.
vec3 cloudVeil(vec3 c, vec3 r) {
    if (uCloudOn < 0.5) return c;
    float y0 = cameraPosition.y, y1 = y0 + r.y;
    // Both ends on one side of the layer: nothing in between.
    if (max(y0, y1) <= uCloudBase || min(y0, y1) >= uCloudTop) return c;
    float d = length(r);
    vec2 s = cloudSpan(cameraPosition, r / max(d, 1e-4));
    if (s.y <= s.x || d <= s.x) return c;
    vec4 cl = cloudPicture(gl_FragCoord.xy);
    if (cl.a < 0.002) return c;
    // The picture is the cloud all the way through the layer. A surface part
    // of the way in is behind that share of it, as if the cloud were even
    // along the way — which is exact once the surface is beyond the layer.
    float part = min((d - s.x) / (s.y - s.x), 1.0);
    float a = 1.0 - pow(1.0 - min(cl.a, 0.9999), part);
    return c * (1.0 - a) + cl.rgb * (a / cl.a);
}
`;
