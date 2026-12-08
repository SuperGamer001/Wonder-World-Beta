/**
 * The structure post's picture of a structure (main.js: STRUCTURES): the
 * structure held, or what is in the box now, as a little model that turns
 * slowly, and that the player turns and brings closer (drag, the wheel, or the
 * screen's buttons). The user, 2026-12-07: "The Structure block needs to have
 * an interactable screen showcasing the structure build."
 *
 * A renderer of its own on #structPreview, drawing only while the screen is
 * up. Every block is a cube in the colours its textures average to (its top,
 * and its sides), shaded by the way each face looks; a block that is not a cube
 * (a torch, a flower, a chair) a smaller one; glass, leaves and water
 * see-through. Only the faces with no cube against them are made.
 *
 * window.__wwStructPreview = { show(data), clear(note), turn(da), zoom(f), stop() }
 * where data is world.js's __wwStructure.preview(…).
 */
import * as THREE from 'three';

const MOST_QUADS = 400000;          // past this many faces the rest are left out
const SPIN = 0.25;                  // radians a second while nobody turns it
const SHADE = { top: 1, bottom: 0.55, x: 0.8, z: 0.68 };

let _r = null, _scene = null, _cam = null, _group = null, _raf = 0, _canvas = null;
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
    _group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    _group = null;
}

/** The faces of the structure's blocks, as two meshes (solid, and see-through) and the box round it. */
function _build(data) {
    const [w, h, d] = data.size, cells = data.cells, kind = data.kind, top = data.top, side = data.side;
    const at = (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= w || y >= h || z >= d ? -1 : cells[x + z * w + y * w * d]);
    const sinks = [{ p: [], c: [] }, { p: [], c: [] }];
    let quads = 0;
    // A face of the box [x0, x1] × [y0, y1] × [z0, z1] facing (nx, ny, nz).
    const face = (sink, x0, y0, z0, x1, y1, z1, nx, ny, nz, r, g, b) => {
        const P = sink.p, C = sink.c;
        let q;
        if (nx > 0) q = [x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1];
        else if (nx < 0) q = [x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0];
        else if (ny > 0) q = [x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0];
        else if (ny < 0) q = [x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1];
        else if (nz > 0) q = [x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1];
        else q = [x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0];
        // Two triangles, a b c and a c d.
        for (const k of [0, 1, 2, 0, 2, 3]) { P.push(q[k * 3], q[k * 3 + 1], q[k * 3 + 2]); C.push(r, g, b); }
        quads++;
    };
    const DIRS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    for (let y = 0; y < h && quads < MOST_QUADS; y++) for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) {
        const v = cells[x + z * w + y * w * d], k = kind[v];
        if (k === 0) continue;
        const clear = k === 2 || k === 4, small = k === 3;
        const sink = sinks[clear ? 1 : 0];
        // A shape that is not a cube: a smaller block standing on the floor of its cell.
        const x0 = small ? x + 0.25 : x, x1 = small ? x + 0.75 : x + 1;
        const z0 = small ? z + 0.25 : z, z1 = small ? z + 0.75 : z + 1;
        const y0 = y, y1 = small ? y + 0.7 : k === 4 ? y + 0.875 : y + 1;
        for (const [nx, ny, nz] of DIRS) {
            if (!small) {
                const n = at(x + nx, y + ny, z + nz);
                if (n >= 0) {
                    const nk = kind[n];
                    if (nk === 1) continue;                     // against a cube
                    if (clear && n === v) continue;            // within one sheet of glass or water
                    if (k === 4 && ny > 0 && nk === 4) continue;
                }
            }
            // Each block a shade of its own, a little, so a wall of one kind is not one flat colour.
            const jit = 1 + ((((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) >>> 0) % 9 - 4) * 0.018;
            const s = (ny > 0 ? SHADE.top : ny < 0 ? SHADE.bottom : nx !== 0 ? SHADE.x : SHADE.z) * jit;
            const src = ny > 0 ? top : side;
            face(sink, x0, y0, z0, x1, y1, z1, nx, ny, nz, src[v * 3] * s, src[v * 3 + 1] * s, src[v * 3 + 2] * s);
        }
    }
    const g = new THREE.Group();
    sinks.forEach((sk, i) => {
        if (!sk.p.length) return;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(sk.p, 3));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(sk.c, 3));
        const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: i === 1, opacity: i === 1 ? 0.55 : 1, depthWrite: i === 0 });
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
