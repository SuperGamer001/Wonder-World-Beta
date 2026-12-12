/**
 * The structure post's picture of a structure (main.js: STRUCTURES): the
 * structure held, or what is in the box now, as a little model that turns
 * slowly, and that the player turns and brings closer (drag, the wheel, or the
 * screen's buttons). The user, 2026-12-07: "The Structure block needs to have
 * an interactable screen showcasing the structure build."
 *
 * A renderer of its own on #structPreview, drawing only while the screen is
 * up. Every block is drawn with its own textures (the game's texture array,
 * copied into this renderer: the user, 2026-12-08, "a detailed (textured) view
 * of what's inside the box"), shaded by the way each face looks: a cube, a
 * slab half of one, a plant two crossed cards, any other shape that is not a
 * cube (stairs, a fence, a chair, a torch) the boxes the crosshair meets of it,
 * joined to its neighbours as in the world; leaves and glass cut out as the game
 * cuts them, water and ice see-through. A block with no texture is its colour.
 * Only the faces with no cube against them are made.
 *
 * window.__wwStructPreview = { show(data), clear(note), turn(da), zoom(f), stop() }
 * where data is world.js's __wwStructure.preview(…).
 */
import * as THREE from 'three';

const MOST_QUADS = 400000;          // past this many faces the rest are left out
const SPIN = 0.25;                  // radians a second while nobody turns it
const SHADE = { top: 1, bottom: 0.55, x: 0.8, z: 0.68 };

let _r = null, _scene = null, _cam = null, _group = null, _raf = 0, _canvas = null;
let _tex = null, _texFrom = null;   // the block textures, in this renderer, and the pixels they were made from
let _yaw = 0.7, _pitch = 0.5, _zoom = 1, _radius = 8, _centre = new THREE.Vector3();
let _last = 0, _held = 0;           // _held: until when the player's own turn holds the spin

function _setup() {
    _canvas = document.getElementById('structPreview');
    if (!_canvas || _r) return !!_r;
    try {
        _r = new THREE.WebGLRenderer({ canvas: _canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
    } catch { _r = null; return false; }
    _r.setClearColor(0x000000, 0);
    // The colours are the game's own display values (as the chunk shader writes them): written as they are.
    _r.outputColorSpace = THREE.LinearSRGBColorSpace;
    _scene = new THREE.Scene();
    _cam = new THREE.PerspectiveCamera(35, 1, 0.1, 2000);
    let drag = null;
    _canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; _canvas.setPointerCapture?.(e.pointerId); });
    _canvas.addEventListener('pointerup', () => { drag = null; });
    _canvas.addEventListener('pointermove', (e) => {
        if (!drag) return;
        turn((e.clientX - drag.x) * 0.012, (e.clientY - drag.y) * 0.01);
        drag = { x: e.clientX, y: e.clientY };
    });
    _canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom(e.deltaY > 0 ? 1.12 : 1 / 1.12); }, { passive: false });
    return true;
}

function _dispose() {
    if (!_group) return;
    _scene.remove(_group);
    _group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });      // (not the block textures: kept for the next)
    _group = null;
}

// What a block is drawn as (world.js _structPreview's kind): 0 nothing, 1 a cube, 2 a cube cut out
// (leaves, glass), 3 a smaller cube (a shape that is not a cube), 4 see-through (water, ice), 5 two
// crossed cards (a plant), 6 a lower slab, 7 an upper slab.
const K_CUBE = 1, K_CUT = 2, K_SMALL = 3, K_CLEAR = 4, K_CROSS = 5, K_SLAB = 6, K_SLAB_UP = 7;

/** The block textures, as a texture of this renderer (made again only when the game's change). */
function _textures(t) {
    if (!t?.data || !(t.size > 0) || !(t.count > 0)) return null;
    if (_tex && _texFrom === t.data) return _tex;
    _tex?.dispose();
    _tex = new THREE.DataArrayTexture(t.data, t.size, t.size, t.count);
    _tex.format = THREE.RGBAFormat;
    _tex.type = THREE.UnsignedByteType;
    _tex.wrapS = _tex.wrapT = THREE.RepeatWrapping;
    _tex.magFilter = THREE.NearestFilter;
    _tex.minFilter = THREE.LinearMipmapLinearFilter;
    _tex.generateMipmaps = true;
    _tex.colorSpace = THREE.NoColorSpace;      // the game's display values, as they are
    _tex.needsUpdate = true;
    _texFrom = t.data;
    return _tex;
}

const VERT = `
in float aLayer;
in float aShade;
in vec3 aColor;
out vec2 vUv;
flat out float vLayer;
out float vShade;
out vec3 vColor;
void main() {
    vUv = uv; vLayer = aLayer; vShade = aShade; vColor = aColor;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const FRAG = `
precision highp sampler2DArray;
uniform sampler2DArray uTex;
uniform float uHasTex;
uniform float uClear;
in vec2 vUv;
flat in float vLayer;
in float vShade;
in vec3 vColor;
out vec4 fragColor;
void main() {
    vec4 c = (uHasTex > 0.5 && vLayer >= 0.0) ? texture(uTex, vec3(vUv, vLayer)) : vec4(vColor, 1.0);
    if (uClear < 0.5 && c.a < 0.5) discard;
    fragColor = vec4(c.rgb * vShade, uClear > 0.5 ? clamp(c.a, 0.35, 0.8) : 1.0);
}`;

/** The faces of the structure's blocks, as two meshes (solid and cut out; see-through) and the box round it. */
function _build(data) {
    const [w, h, d] = data.size, cells = data.cells, kind = data.kind, top = data.top, side = data.side;
    const layers = data.layers ?? null;
    const at = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= w || y >= h || z >= d ? -1 : cells[x + z * w + y * w * d]);
    const sinks = [{ p: [], u: [], l: [], s: [], c: [] }, { p: [], u: [], l: [], s: [], c: [] }];
    let quads = 0;
    // A face of the box [x0, x1] × [y0, y1] × [z0, z1] facing (nx, ny, nz), of cell (cx, cy, cz).
    const face = (sink, cx, cy, cz, x0, y0, z0, x1, y1, z1, nx, ny, nz, layer, shade, r, g, b) => {
        let q;
        if (nx > 0) q = [x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1];
        else if (nx < 0) q = [x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0];
        else if (ny > 0) q = [x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0];
        else if (ny < 0) q = [x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1];
        else if (nz > 0) q = [x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1];
        else q = [x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0];
        // Two triangles, a b c and a c d; the texture laid over the cell as the game lays it (a slab shows the part of it it covers).
        for (const k of [0, 1, 2, 0, 2, 3]) {
            const px = q[k * 3], py = q[k * 3 + 1], pz = q[k * 3 + 2];
            sink.p.push(px, py, pz);
            if (ny !== 0) sink.u.push(px - cx, pz - cz);
            else if (nx > 0) sink.u.push(cz + 1 - pz, py - cy);
            else if (nx < 0) sink.u.push(pz - cz, py - cy);
            else if (nz > 0) sink.u.push(px - cx, py - cy);
            else sink.u.push(cx + 1 - px, py - cy);
            sink.l.push(layer); sink.s.push(shade); sink.c.push(r, g, b);
        }
        quads++;
    };
    // A plant: two cards across the cell's diagonals, seen from both sides.
    const cross = (sink, cx, cy, cz, layer, shade, r, g, b) => {
        for (const [ax, az, bx, bz] of [[0.15, 0.15, 0.85, 0.85], [0.15, 0.85, 0.85, 0.15]]) {
            const P = [cx + ax, cy, cz + az, cx + bx, cy, cz + bz, cx + bx, cy + 1, cz + bz, cx + ax, cy + 1, cz + az];
            const U = [0, 0, 1, 0, 1, 1, 0, 1];
            for (const k of [0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2]) {
                sink.p.push(P[k * 3], P[k * 3 + 1], P[k * 3 + 2]); sink.u.push(U[k * 2], U[k * 2 + 1]);
                sink.l.push(layer); sink.s.push(shade); sink.c.push(r, g, b);
            }
            quads += 2;
        }
    };
    const DIRS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    for (let y = 0; y < h && quads < MOST_QUADS; y++) for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) {
        const v = cells[x + z * w + y * w * d], k = kind[v];
        if (k === 0) continue;
        // Each block a shade of its own, a little, so a wall of one kind is not one flat colour.
        const jit = 1 + ((((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) >>> 0) % 9 - 4) * 0.018;
        const lt = layers ? layers[v * 3] : -1, ls = layers ? layers[v * 3 + 1] : -1, lb = layers ? layers[v * 3 + 2] : -1;
        if (k === K_CROSS) { cross(sinks[0], x, y, z, ls, jit * 0.95, side[v * 3], side[v * 3 + 1], side[v * 3 + 2]); continue; }
        const clear = k === K_CLEAR, small = k === K_SMALL;
        const sink = sinks[clear ? 1 : 0];
        const boxes = small ? data.shapes?.get(x + z * w + y * w * d) : null;
        if (boxes) {
            // Its own boxes, every face of each (they are small: nothing is hidden).
            for (let i = 0; i + 5 < boxes.length; i += 6) {
                const bx0 = x + boxes[i], by0 = y + boxes[i + 1], bz0 = z + boxes[i + 2];
                const bx1 = x + boxes[i + 3], by1 = y + Math.min(1, boxes[i + 4]), bz1 = z + boxes[i + 5];
                for (const [nx, ny, nz] of DIRS) {
                    const s = (ny > 0 ? SHADE.top : ny < 0 ? SHADE.bottom : nx !== 0 ? SHADE.x : SHADE.z) * jit;
                    const src = ny > 0 ? top : side;
                    face(sink, x, y, z, bx0, by0, bz0, bx1, by1, bz1, nx, ny, nz, ny > 0 ? lt : ny < 0 ? lb : ls, s, src[v * 3], src[v * 3 + 1], src[v * 3 + 2]);
                }
            }
            continue;
        }
        // A shape that is not a cube: a smaller block standing on the floor of its cell; a slab half of it.
        const x0 = small ? x + 0.25 : x, x1 = small ? x + 0.75 : x + 1;
        const z0 = small ? z + 0.25 : z, z1 = small ? z + 0.75 : z + 1;
        const y0 = k === K_SLAB_UP ? y + 0.5 : y;
        const y1 = small ? y + 0.7 : k === K_SLAB ? y + 0.5 : clear && data.water?.[v] ? y + 0.875 : y + 1;
        for (const [nx, ny, nz] of DIRS) {
            if (!small) {
                const n = at(x + nx, y + ny, z + nz);
                if (n >= 0) {
                    const nk = kind[n];
                    // Against a cube (but the open side of a slab shows).
                    if (nk === K_CUBE && !(k === K_SLAB && ny > 0) && !(k === K_SLAB_UP && ny < 0)) continue;
                    if ((clear || k === K_CUT) && n === v) continue;     // within one sheet of glass, water, leaves
                    if (clear && ny > 0 && nk === K_CLEAR) continue;
                }
            }
            const s = (ny > 0 ? SHADE.top : ny < 0 ? SHADE.bottom : nx !== 0 ? SHADE.x : SHADE.z) * jit;
            const src = ny > 0 ? top : side;
            face(sink, x, y, z, x0, y0, z0, x1, y1, z1, nx, ny, nz, ny > 0 ? lt : ny < 0 ? lb : ls, s, src[v * 3], src[v * 3 + 1], src[v * 3 + 2]);
        }
    }
    const g = new THREE.Group();
    const tex = _textures(data.textures);
    sinks.forEach((sk, i) => {
        if (!sk.p.length) return;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(sk.p, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(sk.u, 2));
        geo.setAttribute('aLayer', new THREE.Float32BufferAttribute(sk.l, 1));
        geo.setAttribute('aShade', new THREE.Float32BufferAttribute(sk.s, 1));
        geo.setAttribute('aColor', new THREE.Float32BufferAttribute(sk.c, 3));
        const mat = new THREE.ShaderMaterial({
            glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG,
            uniforms: { uTex: { value: tex }, uHasTex: { value: tex ? 1 : 0 }, uClear: { value: i } },
            side: THREE.DoubleSide, transparent: i === 1, depthWrite: i === 0,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.renderOrder = i;
        g.add(mesh);
    });
    // The box it fills, and the ground under it.
    const box = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w, h, d)),
        new THREE.LineBasicMaterial({ color: 0xffc94a, transparent: true, opacity: 0.6 }));
    box.position.set(w / 2, h / 2, d / 2);
    g.add(box);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(w + 2, d + 2),
        new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25, depthWrite: false }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(w / 2, -0.01, d / 2);
    g.add(floor);
    return { group: g, quads, cut: quads >= MOST_QUADS };
}

function _frame(now) {
    _raf = requestAnimationFrame(_frame);
    if (!_r || !_canvas || !_canvas.isConnected || _canvas.offsetParent === null) return;
    const dt = Math.min(0.1, _last ? (now - _last) / 1000 : 0);
    _last = now;
    if (now > _held) _yaw += SPIN * dt;
    const cw = _canvas.clientWidth, ch = _canvas.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (_canvas.width !== Math.round(cw * dpr) || _canvas.height !== Math.round(ch * dpr)) {
        _r.setPixelRatio(dpr);
        _r.setSize(cw, ch, false);
    }
    _cam.aspect = cw / Math.max(1, ch);
    const dist = _radius / Math.sin(THREE.MathUtils.degToRad(_cam.fov / 2)) * _zoom * (_cam.aspect < 1 ? 1 / _cam.aspect : 1);
    _cam.position.set(
        _centre.x + Math.sin(_yaw) * Math.cos(_pitch) * dist,
        _centre.y + Math.sin(_pitch) * dist,
        _centre.z + Math.cos(_yaw) * Math.cos(_pitch) * dist);
    _cam.near = Math.max(0.05, dist - _radius * 2);
    _cam.far = dist + _radius * 3;
    _cam.updateProjectionMatrix();
    _cam.lookAt(_centre);
    _r.render(_scene, _cam);
}

/** Show a structure (world.js's preview). Returns what it shows: { quads, cut } or null. */
function show(data) {
    if (!_setup()) return null;
    _dispose();
    if (!data || data.error) { _run(); return null; }
    const built = _build(data);
    _group = built.group;
    _scene.add(_group);
    const [w, h, d] = data.size;
    _centre.set(w / 2, h / 2, d / 2);
    _radius = Math.max(2, 0.5 * Math.hypot(w, h, d));
    _run();
    return { quads: built.quads, cut: built.cut };
}

function _run() { if (!_raf) { _last = 0; _raf = requestAnimationFrame(_frame); } }

function clear() { if (_r) { _dispose(); _r.clear(); } }

/** Turn it by da (and tip it by dp), radians; it stays where it is turned to for a while. */
function turn(da, dp = 0) {
    _yaw += da;
    _pitch = Math.max(-0.2, Math.min(1.45, _pitch + dp));
    _held = performance.now() + 4000;
}

/** Nearer (f < 1) or further. */
function zoom(f) { _zoom = Math.max(0.35, Math.min(3, _zoom * f)); _held = performance.now() + 4000; }

/** Stop drawing (the screen is put away); what is shown is let go of. */
function stop() {
    if (_raf) cancelAnimationFrame(_raf);
    _raf = 0;
    _dispose();
}

window.__wwStructPreview = { show, clear, turn, zoom, stop };
