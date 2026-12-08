/**
 * Character — the Character screen: the player's Quiddle, and everything that
 * can be chosen about it, a tab at a time, as pictures (engine/QuiddleLooks.js:
 * EDITOR). Choosing shows at once on the figure, which the camera frames for
 * what is being chosen — the face close up for eyes and brows, from the side
 * for ears, from behind for what is worn on the back.
 *
 * Pictures: the face's own parts (eyes, brows, mouths, marks, make-up) are
 * drawn here, by the very functions that draw them on the head
 * (QuiddleFace.drawPart), in the look's own colours; every other choice is a
 * cell of a sheet rendered beforehand (tools/gen_quiddle_icons.mjs).
 *
 * The figure has a small renderer of its own (one canvas, one mesh), because
 * the screen is used from the title menu as well as from a game: nothing here
 * needs a world. main.js drives it through `window.__wwCharacter`:
 *
 *   looks()               what can be chosen: { hair: 30, top: 16, … } (QUIDDLE_LOOKS)
 *   show(canvas, skin)    start drawing `skin` on that canvas
 *   set(skin)             change the look
 *   edit(root, skin, onChange)   build the editor in the screen; onChange(look) on every change
 *   look()                the look being edited
 *   replace(skin)         put on another whole look (Surprise me, a slot)
 *   portrait()            a small picture of the figure as it looks now (a slot's)
 *   tab(step)             the next (or previous) tab
 *   turn(radians)         turn the figure by hand (it stops turning by itself for a while)
 *   hide()                stop
 *   random()              a look picked at random
 */

import * as THREE from 'three';
import { MobModels, MODELS } from './MobModels.js';
import { PlayerModel, cleanSkin, DEFAULT_SKIN } from './PlayerModel.js';
import { assetUrl } from './engine/Assets.js';
import {
    EDITOR, QUIDDLE_NAMES, QUIDDLE_COLOURS, QUIDDLE_COLOUR_NAMES, COLOUR_OF, SLIDERS, SLIDER_STEPS, DRAWN_TILES,
    ICON_COLS, QUIDDLE_LOOKS, randomQuiddleLook,
} from './engine/QuiddleLooks.js';
import { drawPart, faceKey } from './engine/QuiddleFace.js';

const TURN_RATE = 0.5;          // radians a second, by itself
const SUN = [0.45, 0.8, 0.4];   // where the light is, for the figure's shading
const ICON_DIR = 'data/textures/UI/quiddle/';

/**
 * How the camera frames the figure for each tab (QuiddleLooks: EDITOR `view`):
 * where it stands and what it looks at (blocks; the figure at the origin), and
 * which way the figure is turned (null: it turns slowly by itself).
 */
const VIEWS = {
    body:  { pos: [0, 1.18, 6.2], at: [0, 0.97, 0], yaw: null },
    face:  { pos: [0, 1.66, 3.0], at: [0, 1.6, 0], yaw: 0 },
    eyes:  { pos: [0, 1.66, 2.2], at: [0, 1.62, 0], yaw: 0 },
    face3: { pos: [0, 1.7, 3.3], at: [0, 1.64, 0], yaw: 0.45 },
    side:  { pos: [0, 1.64, 2.9], at: [0, 1.58, 0], yaw: 1.3 },
    upper: { pos: [0, 1.42, 4.8], at: [0, 1.24, 0], yaw: 0.25 },
    legs:  { pos: [0, 0.8, 5.6], at: [0, 0.55, 0], yaw: 0.3 },
    feet:  { pos: [0, 0.7, 3.2], at: [0, 0.18, 0], yaw: 0.6 },
    hands: { pos: [0, 1.0, 3.6], at: [0, 0.8, 0], yaw: 0.75 },
    back:  { pos: [0, 1.3, 6.6], at: [0, 1.05, 0], yaw: Math.PI + 0.35 },
};
/** A small picture for each tab: [choice, which one] (a drawn part or a cell of its sheet). */
const TAB_ICON = {
    face: ['faceShape', 7], hair: ['hair', 13], eyes: ['eyeType', 2], brows: ['browType', 3], nose: ['noseType', 12],
    mouth: ['mouthType', 1], ears: ['earType', 4], facialHair: ['beard', 2], body: ['build', 2], top: ['top', 9],
    outer: ['outer', 4], bottom: ['bottom', 5], shoes: ['shoes', 3], gloves: ['gloves', 1], hat: ['hat', 5],
    glasses: ['glasses', 7], neck: ['neck', 3], back: ['back', 5],
};
/** Which looks the face's pictures are drawn from: a part's tiles are drawn again when these change. */
const DRAWN_FROM = ['skin', 'eyeType', 'eyeColor', 'browType', 'browColor', 'mouthType', 'lipColor', 'mark', 'makeup', 'makeupColor'];

let models = null, loading = null;
let renderer = null, scene = null, camera = null, figure = null;
let canvasEl = null, active = false, raf = 0, last = 0, angle = 0.5, held = 0;
let view = VIEWS.body, whole = false;
const camPos = new THREE.Vector3(...VIEWS.body.pos), camAt = new THREE.Vector3(...VIEWS.body.at);

async function ensureModels() {
    if (!models) { models = new MobModels(); loading = models.load(); }
    await loading;
}

const wrap = (a) => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2;

function frame(now) {
    if (!active) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000 || 0.016);
    last = now;
    // Follow the canvas: it is sized by the page (in vw), not by us.
    const w = canvasEl.clientWidth, h = canvasEl.clientHeight;
    if (w === 0 || h === 0) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    if (canvasEl.width !== Math.round(w * ratio) || canvasEl.height !== Math.round(h * ratio)) {
        renderer.setPixelRatio(ratio);
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
    }
    // The camera eases to the frame of what is being chosen; the figure turns to it, or slowly round.
    const v = whole ? VIEWS.body : view, k = 1 - Math.exp(-6 * dt);
    camPos.lerp(new THREE.Vector3(...v.pos), k);
    camAt.lerp(new THREE.Vector3(...v.at), k);
    camera.position.copy(camPos);
    camera.lookAt(camAt);
    if (held > 0) held -= dt;
    else if (v.yaw === null) angle += TURN_RATE * dt;
    else angle += wrap(v.yaw - angle) * (1 - Math.exp(-5 * dt));
    if (figure) {
        figure.bodyYaw = angle;
        // Looking the way it faces, standing still.
        figure.update(dt, { x: 0, y: 0, z: 0, yaw: angle - Math.PI, pitch: 0, speed: 0, onGround: true, inWater: false, light: 1, lightDir: SUN });
    }
    renderer.render(scene, camera);
}

// ── The editor ──────────────────────────────────────────────────────────────

let ed = null;   // { root, tabs, page, tab, look, onChange }
const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

/** A cell of a choice's sheet, as a background. */
function sprite(el, key, i) {
    const n = QUIDDLE_LOOKS[key], cols = Math.min(ICON_COLS, n), rows = Math.ceil(n / ICON_COLS);
    el.style.backgroundImage = `url("${assetUrl(`${ICON_DIR}${key}.png`)}")`;
    el.style.backgroundSize = `${ICON_COLS * 100}% ${rows * 100}%`;
    el.style.backgroundPosition = `${ICON_COLS > 1 ? (i % ICON_COLS) / (ICON_COLS - 1) * 100 : 0}% ${rows > 1 ? Math.floor(i / ICON_COLS) / (rows - 1) * 100 : 0}%`;
    void cols;
}

/** The face's pictures waiting to be drawn: a few a frame, so the screen does not stall. */
const drawQueue = [];
let drawing = false;
function queueDraw(cv, key, i) {
    drawQueue.push({ cv, key, i });
    if (!drawing) { drawing = true; requestAnimationFrame(drawSome); }
}
/** Pictures already drawn, by what they show: a tab opened again, or a colour chosen back, draws nothing. */
const drawn = new Map();
function drawSome() {
    const until = performance.now() + 10;
    while (drawQueue.length && performance.now() < until) {
        const { cv, key, i } = drawQueue.shift();
        if (!cv.isConnected || !ed) continue;
        const k = `${key}:${i}:${cv.width}:${faceKey(ed.look)}`;
        let img = drawn.get(k);
        if (!img) {
            img = new ImageData(drawPart(key, i, ed.look, cv.width, cv.height), cv.width, cv.height);
            drawn.set(k, img);
            if (drawn.size > 600) drawn.delete(drawn.keys().next().value);
        }
        cv.getContext('2d').putImageData(img, 0, 0);
    }
    if (drawQueue.length) requestAnimationFrame(drawSome); else drawing = false;
}
function picture(key, i, cls = 'charTileImg') {
    if (DRAWN_TILES.has(key)) {
        const cv = make('canvas', cls);
        cv.width = cv.height = cls === 'charTabImg' ? 56 : 84;
        queueDraw(cv, key, i);
        return cv;
    }
    const d = make('div', cls);
    sprite(d, key, i);
    return d;
}

function buildEditor(root) {
    const tabs = root.querySelector('#charTabs'), page = root.querySelector('#charPage');
    tabs.innerHTML = '';
    for (const t of EDITOR) {
        const b = make('div', 'charTab');
        b.dataset.tab = t.id;
        const [k, i] = TAB_ICON[t.id] ?? [];
        if (k) b.append(DRAWN_TILES.has(k) ? Object.assign(make('canvas', 'charTabImg'), { width: 56, height: 56 }) : picture(k, i, 'charTabImg'));
        b.append(make('span', 'charTabName', t.name));
        b.title = t.name;
        b.addEventListener('click', () => openTab(t.id));
        tabs.append(b);
    }
    return { tabs, page };
}

function openTab(id) {
    if (!ed) return;
    const t = EDITOR.find(e => e.id === id) ?? EDITOR[0];
    ed.tab = t.id;
    for (const b of ed.tabs.children) b.classList.toggle('active', b.dataset.tab === t.id);
    view = VIEWS[t.view] ?? VIEWS.body;
    held = 0;
    renderPage();
}

function renderPage() {
    const t = EDITOR.find(e => e.id === ed.tab), page = ed.page;
    drawQueue.length = 0;
    page.innerHTML = '';
    page.scrollTop = 0;
    const head = make('div', 'charPageHead');
    head.append(make('span', 'charPageTitle', t.name));
    const shuffle = make('div', 'menuButton small quiet', 'Shuffle');
    shuffle.title = `Something new for ${t.name.toLowerCase()}`;
    shuffle.addEventListener('click', () => shuffleTab(t));
    head.append(shuffle);
    page.append(head);
    for (const g of t.groups) {
        if (g.kind === 'sliders') {
            const box = make('div', 'charSliders');
            for (const key of g.keys) {
                const row = make('label', 'charSliderRow');
                row.append(make('span', 'charSliderName', SLIDERS[key]));
                const input = make('input', 'settingsSlider charSlider');
                Object.assign(input, { type: 'range', min: 0, max: SLIDER_STEPS - 1, step: 1, value: ed.look[key] });
                input.dataset.key = key;
                input.addEventListener('input', () => choose(key, Number(input.value)));
                input.addEventListener('dblclick', () => { input.value = String((SLIDER_STEPS - 1) / 2); choose(key, (SLIDER_STEPS - 1) / 2); });
                row.append(input);
                box.append(row);
            }
            page.append(box);
            continue;
        }
        page.append(make('div', 'charGroupName', g.label));
        if (g.kind === 'colour') {
            const row = make('div', 'charSwatches'), pal = COLOUR_OF[g.key];
            QUIDDLE_COLOURS[pal].forEach((c, i) => {
                const s = make('div', 'charSwatch');
                s.style.setProperty('--swatch', c);
                s.title = QUIDDLE_COLOUR_NAMES[pal][i];
                s.dataset.key = g.key; s.dataset.value = String(i);
                s.addEventListener('click', () => choose(g.key, i));
                row.append(s);
            });
            page.append(row);
            continue;
        }
        const grid = make('div', `charTiles ${DRAWN_TILES.has(g.key) ? 'drawn' : ''}`);
        QUIDDLE_NAMES[g.key].forEach((name, i) => {
            const tile = make('div', 'charTile');
            tile.dataset.key = g.key; tile.dataset.value = String(i);
            tile.title = name;
            tile.append(picture(g.key, i), make('span', 'charTileName', name));
            tile.addEventListener('click', () => choose(g.key, i));
            grid.append(tile);
        });
        page.append(grid);
    }
    mark();
}

/** Show which choice of each is the look's. */
function mark() {
    for (const e of ed.page.querySelectorAll('[data-key][data-value]')) e.classList.toggle('on', Number(e.dataset.value) === ed.look[e.dataset.key]);
    for (const e of ed.page.querySelectorAll('input.charSlider')) if (Number(e.value) !== ed.look[e.dataset.key]) e.value = String(ed.look[e.dataset.key]);
}

/** The face's pictures on the page, drawn again (their colours, or what is round them, have changed). */
function redrawFaces() {
    drawQueue.length = 0;
    for (const cv of ed.page.querySelectorAll('canvas.charTileImg')) {
        const tile = cv.parentElement;
        queueDraw(cv, tile.dataset.key, Number(tile.dataset.value));
    }
    drawTabs();
}
/** The tabs whose pictures are the face's own parts, in the look's colours. */
function drawTabs() {
    for (const b of ed.tabs.children) {
        const cv = b.querySelector('canvas.charTabImg'), [k, i] = TAB_ICON[b.dataset.tab] ?? [];
        if (cv && k) queueDraw(cv, k, i);
    }
}

let pending = null, figureTimer = 0, saveTimer = 0;
/** Change one thing about the look: the figure (at most every 80 ms), the pictures, and (soon) the saved look. */
function choose(key, value) {
    const look = { ...ed.look, [key]: value };
    // Brows that were the hair's colour stay the hair's colour.
    if (key === 'hairColor' && ed.look.browColor === ed.look.hairColor) look.browColor = value;
    if (look[key] === ed.look[key] && look.browColor === ed.look.browColor) return;
    apply(look, DRAWN_FROM.includes(key) || (key === 'hairColor' && look.browColor !== ed.look.browColor));
}
function apply(look, faces = true) {
    ed.look = look;
    mark();
    if (faces) redrawFaces();
    pending = look;
    if (!figureTimer) {
        api.set(pending);
        figureTimer = setTimeout(function again() {
            figureTimer = 0;
            if (pending && pending !== shown) { api.set(pending); figureTimer = setTimeout(again, 80); }
        }, 80);
    }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => ed?.onChange?.(ed.look), 350);
}
let shown = null, setToken = 0, setDone = Promise.resolve();

/** Something new for a tab's choices (its colours too), as "Surprise me" would choose them, for the look's gender. */
function shuffleTab(t) {
    const r = randomQuiddleLook(Math.random, true, { sex: ed.look.sex }), look = { ...ed.look };
    for (const g of t.groups) for (const k of g.keys ?? [g.key]) look[k] = r[k];
    if (t.id === 'brows' || t.id === 'hair') look.browColor = t.id === 'hair' ? look.hairColor : look.browColor;
    apply(look);
}

const api = {
    looks: () => ({ ...MODELS.quiddle.variants }),
    defaultSkin: () => ({ ...DEFAULT_SKIN }),
    clean: (skin) => cleanSkin(skin, MODELS.quiddle),

    async show(canvas, skin) {
        await ensureModels();
        if (canvasEl !== canvas) {
            renderer?.dispose();
            renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
            renderer.setClearColor(0x000000, 0);
            scene = new THREE.Scene();
            // Far off and through a long lens, so the figure is not distorted.
            camera = new THREE.PerspectiveCamera(22, 1, 0.05, 50);
            figure = null;
        }
        canvasEl = canvas;
        active = true;
        whole = false;
        camPos.set(...VIEWS.body.pos); camAt.set(...VIEWS.body.at);
        api.set(skin);
        cancelAnimationFrame(raf);
        last = performance.now();
        raf = requestAnimationFrame(frame);
    },

    set(skin) {
        shown = skin;
        if (!scene || !models?.loaded) return;
        // The figure changes when everything the new look is drawn with has come: until then it shows the last.
        const token = ++setToken;
        setDone = models.ready('quiddle', skin).then(() => {
            if (token !== setToken || !scene) return;
            if (!figure) { figure = new PlayerModel(models, skin); scene.add(figure.mesh); }
            else scene.add(figure.setSkin(skin));
        });
    },

    /**
     * A small picture of the figure as it now looks — head and shoulders,
     * turned a little, on nothing — for the look's slot (main.js: CHARACTER).
     * A data URL, or null when there is no figure to take. Taken off screen
     * from the figure on show, once the look last set has been put on it.
     */
    async portrait(size = 128) {
        await setDone;
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        if (!renderer || !scene || !figure) return null;
        const S = size * 2;                                  // taken large, made small: smooth edges
        const rt = new THREE.WebGLRenderTarget(S, S);
        rt.texture.colorSpace = THREE.SRGBColorSpace;        // as the screen shows it
        const cam = new THREE.PerspectiveCamera(22, 1, 0.05, 50);
        cam.position.set(0.55, 1.62, 3.15);
        cam.lookAt(0, 1.38, 0);
        const was = figure.bodyYaw;
        figure.bodyYaw = 0.3;
        figure.update(0, { x: 0, y: 0, z: 0, yaw: 0.3 - Math.PI, pitch: 0, speed: 0, onGround: true, inWater: false, light: 1, lightDir: SUN });
        const px = new Uint8Array(S * S * 4);
        try {
            renderer.setRenderTarget(rt);
            renderer.clear();
            renderer.render(scene, cam);
            renderer.readRenderTargetPixels(rt, 0, 0, S, S, px);
        } finally {
            renderer.setRenderTarget(null);
            rt.dispose();
            figure.bodyYaw = was;                            // the next frame poses it as it was
        }
        const big = new OffscreenCanvas(S, S), bx = big.getContext('2d'), img = bx.createImageData(S, S);
        for (let y = 0; y < S; y++) img.data.set(px.subarray((S - 1 - y) * S * 4, (S - y) * S * 4), y * S * 4);   // the target is upside down
        bx.putImageData(img, 0, 0);
        const c = document.createElement('canvas');
        c.width = c.height = size;
        const cx = c.getContext('2d');
        cx.imageSmoothingQuality = 'high';
        cx.drawImage(big, 0, 0, size, size);
        return c.toDataURL('image/webp', 0.88);
    },

    /** Build (or bring up to date) the editor in `root` (the Character screen), editing `skin`. */
    edit(root, skin, onChange) {
        const clean = api.clean(skin);
        if (!ed || ed.root !== root) ed = { root, ...buildEditor(root), tab: EDITOR[0].id };
        ed.look = clean;
        ed.onChange = onChange;
        openTab(ed.tab);
        drawTabs();
        return clean;
    },
    /** The look being edited (and any change not yet passed on, passed on now). */
    look() {
        if (ed && saveTimer) { clearTimeout(saveTimer); saveTimer = 0; ed.onChange?.(ed.look); }
        return ed?.look ?? null;
    },
    /** Replace the whole look (Surprise me). */
    replace(skin) { if (ed) apply(api.clean(skin)); },
    tab(step) {
        if (!ed) return;
        const i = EDITOR.findIndex(t => t.id === ed.tab);
        openTab(EDITOR[(i + step + EDITOR.length) % EDITOR.length].id);
        return ed.tabs.querySelector('.charTab.active');
    },
    /** Between the tab's own frame and the whole figure. */
    zoom() { whole = !whole; held = 0; return whole; },

    turn(by) { angle += by; held = 2.5; },

    hide() {
        cancelAnimationFrame(raf);
        active = false;
        drawQueue.length = 0;
    },

    /** A look at random — any colour, any face, anything worn that goes with its gender (QuiddleLooks: QUIDDLE_ONLY). */
    random() { return MODELS.quiddle.random ? MODELS.quiddle.random(Math.random, true) : randomQuiddleLook(Math.random, true); },
};

window.__wwCharacter = api;
