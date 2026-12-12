/* =========================================================
   CONFIGURATION
========================================================= */

const gamePacks = ["-**DEFAULT**-"];
// Served by the game server, so use whatever origin this page came from — the
// server binds an OS-assigned port rather than a fixed 3000. The literal is a
// fallback for loading the page straight off disk in development.
// Which screen of a split screen this page is — 0 the first, or the only one —
// and what it was opened with (index.js makes the others: `?pane=1&pad=…&world=…`;
// src/players.js is the rest of it).
const PARAMS = new URLSearchParams(location.search);
const PANE   = Math.max(0, parseInt(PARAMS.get('pane') ?? '0') || 0);

const SERVER_URL = (location.origin && location.origin !== 'null')
    ? location.origin
    : 'http://127.0.0.1:3000';

/* =========================================================
   GLOBAL STATE
========================================================= */

const textures = {};
const loadingTexts = [];
const KEYS = {};

const BLOCK_TYPES = {
    AIR: 0, GRASS: 1, DIRT: 2, STONE: 3, SAND: 4, WATER: 5,
    WOOD: 6, LEAVES: 7, GRAVEL: 8, COAL_ORE: 9, IRON_ORE: 10,
    GOLD_ORE: 11, SNOW: 12, ICE: 13, SANDSTONE: 14, CLAY: 15,
    SNOW_DIRT: 16, GRANITE: 17, DIORITE: 18, BEDROCK: 19,
    CRAFTING_TABLE: 20, OVEN: 21, SMELTER: 22, CHEST: 23, ANVIL: 24,
    WOODEN_PLANKS: 25, STONE_BRICKS: 26, BRICKS: 27, GLASS: 28,
    GOLD_BLOCK: 29, IRON_BLOCK: 30, COAL_BLOCK: 31, WOOL_BLOCK: 32,
    POLISHED_GRANITE: 33, POLISHED_DIORITE: 34, MOSSY_STONE: 35,
    TORCH: 36, WALL_TORCH_EAST: 37, WALL_TORCH_WEST: 38, WALL_TORCH_SOUTH: 39,
    WALL_TORCH_NORTH: 40, LANTERN: 41, HANGING_LANTERN: 42, LAMP: 43,
    ANDESITE: 44, SLATE: 45, LIMESTONE: 46, COARSE_DIRT: 47, PODZOL: 48, MUD: 49,
    MOSS: 50, RED_SAND: 51, RED_SANDSTONE: 52, TERRACOTTA: 53, WHITE_TERRACOTTA: 54,
    ORANGE_TERRACOTTA: 55, YELLOW_TERRACOTTA: 56, BROWN_TERRACOTTA: 57, RED_TERRACOTTA: 58,
    PACKED_ICE: 59, DRY_GRASS: 60, MYCELIUM: 61, SPRUCE_LOG: 62, SPRUCE_LEAVES: 63,
    BIRCH_LOG: 64, BIRCH_LEAVES: 65, JUNGLE_LEAVES: 66, ACACIA_LEAVES: 67, CACTUS: 68,
    MUSHROOM_STEM: 69, RED_MUSHROOM_BLOCK: 70, BROWN_MUSHROOM_BLOCK: 71,
    STRUCTURE_POST: 1250,
    SALT: 1300, SCORIA: 1301, VOLCANIC_ASH: 1302,
    // worldGen 5's ground, plants and the palm's fronds.
    PEAT: 1303, LOESS: 1304, CHALK: 1305, BLACK_SAND: 1306, SHELL_SAND: 1307, RED_EARTH: 1308,
    TRAVERTINE: 1309, SULFUR_CRUST: 1310, SILT: 1311, LICHEN_STONE: 1312,
    REEDS: 1211, LAVENDER: 1212, COTTONGRASS: 1213, SPINIFEX: 1214, PALM_FRONDS: 1117,
};

let titleBG = null;
let packsLoaded = 0;
let safeToClose = true;

const mergedGamePackData = { blocks: [], biomes: [], items: [], entities: [], recipes: [], terrain: [] };

let paused = false;
let _menuOpen = false;   // true while inventory / interactive panel is open — or the death screen
let _dead = false;       // the death screen is up: nothing closes it but Respawn, and the pause menu stays off it
let gameStarted = false;
let loadingTextInterval = null;
let currentLoadingTextIndex = -1;
let activeWorld = null;
let _settingsOrigin = 'title';   // 'title' | 'pause' — where to return from settings

/* =========================================================
   PLAYER STATE
========================================================= */

window.me = {
    health: 100,
    hunger: 100,
    energy: 100,
    inventory: null,
    equipment: {
        head: null, chest: null, legs: null, feet: null,
        ears: null, hands: null, arms: null, quiver: null,
    },
    position: { x: 0, y: 0, z: 0 },
};

/* =========================================================
   DOM REFERENCES
========================================================= */

const DOM = {};

/* =========================================================
   INITIALIZATION
========================================================= */

document.addEventListener("DOMContentLoaded", async () => {
    cacheDOM();
    buildSegments();
    bindEvents();
    bootMenuScene();                      // the place behind the menus, seen from far off, loading meanwhile

    await Promise.all([loadAllGamePacks(), loadSettings()]);
    window.__wwPacks?.setBase(mergedGamePackData);      // what a world's GamePacks are laid over (GAMEPACKS, below)
    _buildBlockColorIcons();
    _buildShapeIcons();
    applyLoadedAssets();
    applyPlayerSettings(getSettings());   // apply accessibility/HUD prefs from the start

    // Who is playing, and where they go: the title screen, or — a further
    // player of a split screen, a guest from the network — straight into the
    // world (players.js). It puts the loading card away when it knows.
    await enterGame();
});

/* =========================================================
   DOM SETUP
========================================================= */

function cacheDOM() {
    DOM.startButton      = document.querySelector("#startButton");

    DOM.confirmPopup     = document.querySelector("#confirmPopup");
    DOM.confirmTitle     = document.querySelector("#confirmTitle");
    DOM.confirmMessage   = document.querySelector("#confirmMessage");
    DOM.confirmYes       = document.querySelector("#confirmYes");
    DOM.confirmNo        = document.querySelector("#confirmNo");

    DOM.loadingContainer    = document.querySelector("#loadingContainer");
    DOM.loadingBar          = document.querySelector("#loadingContainer .progressBar");
    DOM.loadingText         = document.querySelector("#loadingTextEl");
    DOM.appLoadingContainer = document.querySelector("#appLoadingContainer");
    DOM.appProgressBar      = document.querySelector("#appProgressBar");

    DOM.packName   = document.querySelector("#packName");
    DOM.logo       = document.querySelector("#TitleLogo");
    DOM.pauseLogo  = document.querySelector("#PauseLogo");
    DOM.titleLogo  = document.querySelector("#TitleLogo");

    DOM.titleScreen      = document.querySelector("#TitleScreen");
    DOM.worldListScreen  = document.querySelector("#WorldListScreen");
    DOM.worldSettingsModal = document.querySelector("#WorldSettingsModal");
    DOM.createWorldModal = document.querySelector("#CreateWorldModal");
    DOM.settingsScreen   = document.querySelector("#SettingsScreen");
    DOM.gameScreen       = document.querySelector("#GameScreen");
    DOM.pauseScreen      = document.querySelector("#PauseScreen");
    DOM.deathScreen      = document.querySelector("#DeathScreen");
    DOM.gameUI           = document.querySelector("#gameUI");
    DOM.clickToPlay      = document.querySelector("#clickToPlay");
    DOM.interactivePanel = document.querySelector("#InteractivePanel");

    DOM.worldListContainer = document.querySelector("#worldListContainer");
    DOM.createWorldBtn     = document.querySelector("#createWorldBtn");
    DOM.worldListBackBtn   = document.querySelector("#worldListBackBtn");

    DOM.worldsSide         = document.querySelector("#worldsSide");
    DOM.worldsExtra        = document.querySelector("#worldsExtra");
    DOM.worldOptions       = document.querySelector("#worldOptions");
    DOM.worldPlayBtn       = document.querySelector("#worldPlayBtn");
    DOM.worldSettingsBtn   = document.querySelector("#worldSettingsBtn");
    DOM.worldDuplicateBtn  = document.querySelector("#worldDuplicateBtn");
    DOM.worldDeleteBtn     = document.querySelector("#worldDeleteBtn");
    DOM.worldOptionsBackBtn = document.querySelector("#worldOptionsBackBtn");

    DOM.worldSettingsGameMode  = document.querySelector("#worldSettingsGameMode");
    DOM.worldSettingsDoneBtn   = document.querySelector("#worldSettingsDoneBtn");

    DOM.createWorldConfirmBtn = document.querySelector("#createWorldConfirmBtn");
    DOM.createWorldCancelBtn  = document.querySelector("#createWorldCancelBtn");
    DOM.newWorldName      = document.querySelector("#newWorldName");
    DOM.newWorldSeed      = document.querySelector("#newWorldSeed");
    DOM.newWorldGameMode  = document.querySelector("#newWorldGameMode");

    DOM.titleSettingsBtn  = document.querySelector("#titleSettingsBtn");
    DOM.pauseSettingsBtn  = document.querySelector("#pauseSettingsBtn");
    DOM.settingsBackBtn   = document.querySelector("#settingsBackBtn");
    DOM.settingGameMode   = document.querySelector("#settingGameMode");

    DOM.respawnBtn         = document.querySelector("#respawnBtn");
    DOM.interactivePanelTitle = document.querySelector("#interactivePanelTitle");
    DOM.interactivePanelClose = document.querySelector("#interactivePanelClose");
    DOM.recipeList         = document.querySelector("#recipeList");
    DOM.recipeDetail       = document.querySelector("#recipeDetailIngredients");
    DOM.recipeDetailName   = document.querySelector("#recipeDetailName");
    DOM.craftBtn           = document.querySelector("#craftBtn");

    DOM.inventoryScreen   = document.querySelector("#InventoryScreen");
    DOM.invCloseBtn       = document.querySelector("#invCloseBtn");
    DOM.invCraftBtn       = document.querySelector("#invCraftBtn");
    DOM.invSlots          = document.querySelector("#invSlots");
    DOM.invHotbarRow      = document.querySelector("#invHotbarRow");
    DOM.invEquip          = document.querySelector("#invEquip");
    DOM.invWeightLabel    = document.querySelector("#invWeightLabel");

    DOM.creativeInvPanel  = document.querySelector("#CreativeInventoryPanel");
    DOM.creativeInvGrid   = document.querySelector("#creativeInvGrid");
    DOM.creativeInvClose  = document.querySelector("#creativeInvClose");
    DOM.creativeInvFilter = document.querySelector("#creativeInvFilter");
}

function bindEvents() {
    DOM.startButton.addEventListener("click", goToWorlds);
    document.getElementById('titleCreditsBtn')?.addEventListener('click', () => document.getElementById('CreditsScreen')?.classList.remove('hidden'));
    document.getElementById('creditsBackBtn')?.addEventListener('click', () => document.getElementById('CreditsScreen')?.classList.add('hidden'));
    document.getElementById('settingReleaseNotes')?.addEventListener('click', () => showReleaseNotes());
    document.getElementById('releaseNotesCloseBtn')?.addEventListener('click', () => document.getElementById('ReleaseNotesScreen')?.classList.add('hidden'));
    DOM.createWorldBtn.addEventListener("click", showCreateWorldModal);

    // Click the game to take the pointer if we're playing but it is not held
    // (the browser refused it: asked for with no click behind it, as when a
    // world took longer to load than a click counts for). On the document, not
    // on #GameScreen: the picture is behind the page (the canvas has a negative
    // z-index), so a click on the world lands on <body> and never passed
    // through #GameScreen — this did nothing, and a pointer once lost stayed lost.
    document.addEventListener('mousedown', () => { if (pointerLoose()) lockPointer(DOM.gameScreen); });
    DOM.worldListBackBtn.addEventListener("click", () => worldListBack());
    DOM.worldOptionsBackBtn.addEventListener("click", () => worldListBack());
    DOM.worldPlayBtn.addEventListener("click", () => { if (activeWorld) startWorld(activeWorld); });
    // The large card is the world it shows: clicking it chooses that world too.
    document.getElementById('worldFeature')?.addEventListener('click', () => {
        if (DOM.worldListScreen.classList.contains('chosen')) return;
        const world = _worldsNow.find(w => w.id === _previewId);
        if (world) chooseWorld(world);
    });
    DOM.worldSettingsBtn.addEventListener("click", openWorldSettingsModal);
    DOM.worldSettingsDoneBtn.addEventListener("click", closeWorldSettingsModal);
    // Esc on the worlds: back a step (the options to the list, the list to the title), unless something is open over it.
    document.addEventListener('keydown', (e) => {
        if (e.code !== 'Escape' || !worldListUp() || _menuTravel) return;
        if ([...document.querySelectorAll('.scrim')].some(s => !s.classList.contains('hidden'))) return;
        worldListBack();
    });

    DOM.worldDuplicateBtn.addEventListener("click", async () => {
        if (!activeWorld) return;
        try {
            await fetch(`${SERVER_URL}/api/worlds/${activeWorld.id}/duplicate`, { method: 'POST' });
            showNotice(`A copy of "${activeWorld.name}" was made.`);
            chooseWorld(null);
            refreshWorldList();
        } catch (e) { console.error('Duplicate failed', e); }
    });

    document.getElementById('worldExportBtn')?.addEventListener('click', () => { if (activeWorld) exportWorld(activeWorld); });
    document.getElementById('importWorldBtn')?.addEventListener('click', pickWorldToImport);
    document.getElementById('importWorldFile')?.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';                       // so the same file can be chosen again
        if (file) importWorld(file);
    });
    watchWorldList();

    DOM.worldDeleteBtn.addEventListener("click", () => {
        if (!activeWorld) return;
        openConfirm('Delete World', `Permanently delete "${activeWorld.name}"? This cannot be undone.`, async () => {
            try { await fetch(`${SERVER_URL}/api/worlds/${activeWorld.id}`, { method: 'DELETE' }); }
            catch (e) { console.error('Delete failed', e); }
            chooseWorld(null);
            refreshWorldList();
        });
    });

    DOM.createWorldConfirmBtn.addEventListener("click", createWorld);
    document.getElementById('newWorldType')?.addEventListener('change', updateFlatForm);
    document.getElementById('newFlatMode')?.addEventListener('change', updateFlatForm);
    document.getElementById('newFlatPreset')?.addEventListener('change', (e) => _setFlatPreset(e.target.value));
    document.getElementById('flatAddLayerBtn')?.addEventListener('click', () => {
        if (_flatLayers.length >= FLAT_MAX_LAYERS) return;
        // Above the last layer, which is usually the bedrock.
        _flatLayers.splice(Math.max(0, _flatLayers.length - 1), 0, { block: 'STONE', depth: 4 });
        _renderFlatLayers();
    });
    DOM.createWorldCancelBtn.addEventListener("click", () => DOM.createWorldModal.classList.add("hidden"));

    DOM.titleSettingsBtn.addEventListener("click", () => openSettings('title'));
    DOM.pauseSettingsBtn?.addEventListener("click", () => openSettings('pause'));
    DOM.settingsBackBtn.addEventListener("click", closeSettings);

    document.getElementById('titleCharacterBtn')?.addEventListener('click', () => openCharacter('title'));
    document.getElementById('pauseCharacterBtn')?.addEventListener('click', () => openCharacter('pause'));
    document.getElementById('characterDoneBtn')?.addEventListener('click', () => closeCharacter());
    document.getElementById('characterRandomBtn')?.addEventListener('click', () => window.__wwCharacter?.replace(window.__wwCharacter.random()));
    // Drag across the figure to turn it; the buttons under it turn it too, and step back to see all of it.
    const stage = document.getElementById('characterCanvas');
    stage?.addEventListener('mousemove', (e) => { if (e.buttons & 1) window.__wwCharacter?.turn(e.movementX * 0.012); });
    document.getElementById('charTurnLeftBtn')?.addEventListener('click', () => window.__wwCharacter?.turn(-0.6));
    document.getElementById('charTurnRightBtn')?.addEventListener('click', () => window.__wwCharacter?.turn(0.6));
    document.getElementById('charZoomBtn')?.addEventListener('click', (e) => {
        const whole = window.__wwCharacter?.zoom();
        e.currentTarget.textContent = whole ? 'Close up' : 'Whole figure';
    });
    document.getElementById('titleHowToBtn')?.addEventListener('click', () => openHowToPlay('title'));
    document.getElementById('pauseHowToBtn')?.addEventListener('click', () => openHowToPlay('pause'));
    document.getElementById('howToBackBtn')?.addEventListener('click', closeHowToPlay);

    DOM.respawnBtn?.addEventListener("click", () => {
        DOM.deathScreen.classList.add("hidden");
        callWorldJS("respawn");
    });

    // (Never the function itself as the listener: it would be handed the
    // click, and each of these takes an argument of its own.)
    DOM.interactivePanelClose?.addEventListener("click", () => closeInteractivePanel());

    // Settings — every control commits + applies live.
    const settingIds = [
        'settingSensitivity', 'settingInvertY', 'settingFov', 'settingRenderDist',
        'settingGraphics', ...Object.values(GRAPHICS_CONTROLS).map(c => c.id),
        'settingBrightness', ...AUDIO_SLIDERS.map(([id]) => id), 'settingMusicGivesWay', 'settingShowCoords', 'settingCrosshair', 'settingShowFps',
        'settingColorblind', 'settingHighContrast', 'settingReduceMotion', 'settingLargeText',
    ];
    for (const id of settingIds) {
        document.getElementById(id)?.addEventListener('input', commitSettingsFromForm);
        document.getElementById(id)?.addEventListener('change', commitSettingsFromForm);
    }
    document.getElementById('settingsResetBtn')?.addEventListener('click', resetSettings);
    document.getElementById('settingCheckUpdates')?.addEventListener('click', checkForUpdatesNow);

    // Poll the launcher's update status: a version that comes out while the
    // game is open is found here (and asked about on the menus, not over a
    // world). Not in someone else's game, which has no updates of its own to offer.
    fetchUpdateStatus();
    setInterval(() => { if (!isGuest()) fetchUpdateStatus().then(maybeAskUpdate); }, UPDATE_POLL_MS);
    document.getElementById('updateLaterBtn')?.addEventListener('click', closeUpdatePrompt);
    document.getElementById('updateNowBtn')?.addEventListener('click', () => {
        if (document.getElementById('UpdatePrompt').dataset.stage === 'manual') openUpdateDownload(); else updateNow();
    });

    // World events from world.js
    window.addEventListener('ww_playerDied', () => {
        if (_mapOpen) closeMap(false);
        if (_structPost) closeStructurePost(false);
        // Whatever menu was up goes away, and what was in hand falls with the rest.
        if (_invCursor) { callWorldJS("dropItem", { itemId: _invCursor.itemId, count: _invCursor.count }); _invCursor = null; _hideCursorItem(); }
        _chest = null;
        DOM.inventoryScreen?.classList.add('hidden');
        DOM.creativeInvPanel?.classList.add('hidden');
        DOM.interactivePanel?.classList.add('hidden');
        // The death screen is a menu as far as the pointer goes: letting it go
        // is not a pause. (It was: the pause menu came up over "You Died", and
        // Resume took the pointer back with Respawn still to be clicked.)
        _dead = true;
        _menuOpen = true;
        DOM.deathScreen?.classList.remove("hidden");
        if (document.pointerLockElement) document.exitPointerLock();
    });

    // A map in hand, used (world.js); and the dark of going to bed at night.
    window.addEventListener('ww_openMap', () => openMap());
    window.addEventListener('ww_mapTile', (e) => _mapTile(e.detail));
    document.getElementById('mapCloseBtn')?.addEventListener('click', () => closeMap());
    document.getElementById('mapZoom')?.addEventListener('change', () => _mapDraw(true));
    // Lying in bed, the room dims while sleep comes (world.js) …
    window.addEventListener('ww_drowsy', (e) => document.getElementById('sleepFade')?.classList.toggle('drowsy', !!e.detail?.on));
    // … and the eyes shut each time the clock is about to cut forward, and open
    // again a moment after it has: the jump happens in the dark (world.js:
    // _shutEyes, _cut).
    let sleepFadeT = 0;
    window.addEventListener('ww_sleepShut', () => {
        const el = document.getElementById('sleepFade');
        if (!el) return;
        clearTimeout(sleepFadeT);
        el.classList.remove('opening');
        el.classList.add('shut');
    });
    window.addEventListener('ww_sleepCut', () => {
        const el = document.getElementById('sleepFade');
        if (!el) return;
        clearTimeout(sleepFadeT);
        sleepFadeT = setTimeout(() => {
            el.classList.remove('shut');
            el.classList.add('opening');
            sleepFadeT = setTimeout(() => el.classList.remove('opening'), 600);
        }, 150);
    });

    // Screenshots (world.js: F2): a flash when one is taken; the pause menu takes one, and shows where they are kept.
    window.addEventListener('ww_screenshotTaken', () => {
        const el = document.getElementById('shotFlash');
        if (!el) return;
        el.classList.add('on');
        requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('on')));
    });
    document.getElementById('pauseScreenshotBtn')?.addEventListener('click', () => window.dispatchEvent(new CustomEvent('ww_screenshot')));
    document.getElementById('pauseShotsFolderBtn')?.addEventListener('click', () => openScreenshotsFolder());

    window.addEventListener('ww_respawned', () => {
        _dead = false;
        _menuOpen = false;
        DOM.deathScreen?.classList.add("hidden");
        requestGameLock();
    });

    window.addEventListener('ww_hotbarChange', (e) => {
        updateHotbarSelection(e.detail.slot);
    });

    window.addEventListener('ww_itemPickup', () => {
        refreshHotbarUI();
        if (!DOM.inventoryScreen?.classList.contains('hidden')) _renderInventory();
    });

    window.addEventListener('ww_toggleInventory', () => {
        if (DOM.inventoryScreen?.classList.contains('hidden')) openInventory();
        else closeInventory();
    });

    // closeInventory's argument says "do not take the pointer back". As the
    // listener itself it was handed the click, which said exactly that: the
    // Close button left the game with no menu up and the pointer loose.
    DOM.invCloseBtn?.addEventListener('click', () => closeInventory());

    DOM.invCraftBtn?.addEventListener('click', () => {
        closeInventory(true);  // suppress pointer lock — the next panel takes over
        if (activeWorld?.gameMode === 'CREATIVE') openCreativeInventory();
        else openHandCraft();
    });

    DOM.creativeInvClose?.addEventListener('click', () => closeCreativeInventory());

    DOM.creativeInvFilter?.addEventListener('input', () => {
        _populateCreativeGrid(DOM.creativeInvFilter.value.trim().toLowerCase());
    });

    window.addEventListener('ww_openInteractive', (e) => {
        openInteractivePanel(e.detail);
    });

    window.addEventListener('ww_toggleCraftMenu', (e) => {
        const mode = e.detail?.gameMode ?? activeWorld?.gameMode ?? 'SURVIVAL';
        if (mode === 'CREATIVE') {
            if (DOM.creativeInvPanel?.classList.contains('hidden')) openCreativeInventory();
            else closeCreativeInventory();
        } else {
            openHandCraft();
        }
    });

    window.addEventListener('ww_gameModeChange', (e) => {
        if (activeWorld) activeWorld.gameMode = e.detail.gameMode;
        _updateInvCraftBtn();
    });
}

/* =========================================================
   EVENT LISTENERS
========================================================= */

window.addEventListener("blur", () => { _escLock = 0; if (gameStarted && !_menuOpen) paused = true; });
window.addEventListener("keydown", (e) => {
    KEYS[e.code] = true;
    // Ctrl+W is not the game's to close the window with. (A browser tab may
    // still close: that one is the browser's, and a page is not asked.)
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyW') e.preventDefault();
});
window.addEventListener("keyup",   (e) => { KEYS[e.code] = false; });

// ── Pause / menu / pointer-lock coordination ──────────────────────────────────
// Pause is driven by pointer lock, not by polling. Losing the lock with no menu
// open means the player pressed Esc to leave gameplay → pause. Regaining the
// lock → resume. A menu being open suppresses the pause (it released the lock
// intentionally).
document.addEventListener('pointerlockchange', () => {
    if (!gameStarted) return;
    const locked = document.pointerLockElement === DOM.gameScreen;
    if (locked)            paused = false;
    else if (!_menuOpen)   paused = true;
});

/**
 * Acquire pointer lock with raw, unaccelerated mouse input.
 *
 * By default the browser feeds pointer-lock movement through the OS pointer
 * acceleration curve ("Enhance pointer precision" on Windows), so the same
 * physical motion produces different deltas depending how fast you move. That
 * is what makes a mouse-look camera feel jittery and unpredictable. Minecraft
 * and other first-person games read raw input instead; `unadjustedMovement`
 * asks the browser for the same thing.
 *
 * Falls back to a plain lock where the option is unsupported (it rejects on
 * some platforms), and swallows the throw that occurs when the element is not
 * in an active document.
 *
 * One request at a time. A browser lets a page ask only so often ("Too many
 * pointer lock requests in a short window of time"), and a refusal for want of
 * a click behind it would be refused the plain way too; only a browser that
 * cannot give raw input is asked again without it — and that is remembered,
 * because the first request after the page let the pointer go is the one a
 * browser grants with no click behind it, and is not to be spent finding out.
 */
let _rawInput = true;
function lockPointer(el) {
    // A further pane of a split screen is its controller's: the mouse is the first player's.
    if (!el || PANE > 0 || document.pointerLockElement === el) return;

    // requestPointerLock may either throw synchronously or return a rejecting
    // promise depending on the browser and the failure, so both have to be
    // swallowed — an unhandled rejection here would surface as a page error
    // every time the lock is declined.
    const attempt = (opts) => {
        try {
            const p = opts ? el.requestPointerLock(opts) : el.requestPointerLock();
            return (p && typeof p.then === 'function') ? p : Promise.resolve();
        } catch (err) {
            return Promise.reject(err);
        }
    };

    if (!_rawInput) { attempt(null).catch(() => { /* not lockable right now */ }); return; }
    attempt({ unadjustedMovement: true }).catch((err) => {
        if (err?.name !== 'NotSupportedError' || document.pointerLockElement === el) return;
        // Raw input is unsupported on this platform — fall back to an ordinary
        // lock rather than leaving the player unable to look around.
        _rawInput = false;
        attempt(null).catch(() => { /* not lockable right now; the retries handle it */ });
    });
}

// Taking the pointer can be refused: for about a second and a quarter after
// the player let it go with Esc (so a click on Resume straight after Esc is too
// soon), and whenever there is no click behind the request. It is asked for a
// few more times, spaced out — not many, and not in a tight loop: a page that
// asks too often is refused for that alone.
const LOCK_RETRY_MS = [450, 500, 600, 700];      // the gaps after the first try: tries at 0, 0.45, 0.95, 1.55 and 2.25 s
let _lockRetryTimer = null;
function requestGameLock() {
    clearTimeout(_lockRetryTimer);
    // With a controller in use the game plays without the lock (gamepad.js),
    // and a page may not take the pointer on a controller button anyway: the
    // mouse is taken hold of again when it is next clicked on the game.
    if (window.__wwPad?.active) return;
    let tries = 0;
    const tryLock = () => {
        if (!gameStarted || _menuOpen) return;                           // no longer wanted
        if (document.pointerLockElement === DOM.gameScreen) return;      // already locked
        lockPointer(DOM.gameScreen);
        if (tries < LOCK_RETRY_MS.length) _lockRetryTimer = setTimeout(tryLock, LOCK_RETRY_MS[tries++]);
    };
    tryLock();
}

/**
 * Playing, with nothing up — and the pointer not held. The browser decides
 * whether a page gets the pointer, so this can happen (a world that took long
 * to load, a lock asked for with no click behind it); a click on the game then
 * takes it, and the game says so (#clickToPlay) rather than sitting there deaf.
 */
function pointerLoose() {
    return gameStarted && !_loadingActive && !_menuOpen && !paused && PANE === 0 &&
        document.pointerLockElement !== DOM.gameScreen && !_scrimShown();
}

// Asked every frame while the pointer is not held — all the time, playing
// with a controller — so not a search of the page each time: a live list.
const _scrims = document.getElementsByClassName('scrim');
function _scrimShown() {
    for (let i = 0; i < _scrims.length; i++) if (!_scrims[i].classList.contains('hidden')) return true;
    return false;
}

// Escape: close an open menu (without opening pause); otherwise toggle pause.
// While the pointer is locked the browser swallows this keydown and exits lock
// itself — that case is handled by the pointerlockchange listener above.
//
// The pointer is never taken on the way down. Esc is the browser's key for
// letting the pointer go, and it acts on it going down and coming up: a lock
// taken on the keydown is taken away again when the key is released — as the
// player's own doing, which pauses the game and makes the browser refuse the
// next request for a while. (Closing the inventory with Esc put the pause menu
// up.) So a menu closed with Esc takes the pointer once the key is up.
let _escLock = 0;        // Esc is down and the pointer is wanted when it comes up: 1 after a menu, 2 from the pause menu
window.addEventListener('keydown', (e) => {
    if (e.code !== 'Escape' || !gameStarted) return;
    // Held down it repeats, and the first has done what one press does. The
    // death screen is not a menu to close: Respawn is the way on.
    if (e.repeat || _dead) { e.preventDefault(); return; }
    const howTo = document.getElementById('HowToPlayScreen');
    if (howTo && !howTo.classList.contains('hidden')) { e.preventDefault(); closeHowToPlay(); return; }
    if (DOM.settingsScreen && !DOM.settingsScreen.classList.contains('hidden')) {
        e.preventDefault(); closeSettings(); return;
    }
    if (_menuOpen)   { e.preventDefault(); closeAnyMenu(true); _escLock = 1; return; }
    if (paused)      { e.preventDefault(); _escLock = 2; }
    // Playing without the lock (with a controller, gamepad.js): the browser
    // has no lock to take away, so the key has to pause by itself.
    else if (document.pointerLockElement !== DOM.gameScreen) paused = true;
});
window.addEventListener('keyup', (e) => {
    if (e.code !== 'Escape' || !_escLock) return;
    const from = _escLock;
    _escLock = 0;
    e.preventDefault();
    // A moment on, when the browser has done with the key.
    setTimeout(() => {
        if (!gameStarted || _menuOpen) return;
        if (from === 1) requestGameLock();
        // From the pause menu a browser gives the pointer to a click, not to
        // this key — so it is asked once, and the menu stays up if it says no.
        else if (paused) lockPointer(DOM.gameScreen);
    }, 30);
});

// E and C close the menu they open. (world.js hears those keys only while the
// pointer is held, which with a menu up it is not: they could open, never
// close.) Before world.js's own listener, so the press that opens a menu is
// not also the one that closes it.
window.addEventListener('keydown', (e) => {
    if (!gameStarted || !_menuOpen || _dead || e.repeat || (e.code !== 'KeyE' && e.code !== 'KeyC')) return;
    if (e.target?.closest?.('input, textarea, select')) return;          // typing: the creative search
    const up = (el) => !!el && !el.classList.contains('hidden');
    const craft = up(DOM.interactivePanel) || up(DOM.creativeInvPanel);
    if ((e.code === 'KeyE' && (up(DOM.inventoryScreen) || craft)) || (e.code === 'KeyC' && craft)) {
        e.preventDefault();
        closeAnyMenu();
    }
}, true);

// ── "Saving World..." indicator ───────────────────────────────────────────────
// Ref-counted so overlapping saves (autosave + unload, etc.) keep the sign up
// until the last one finishes. Driven by ww_saving events from world.js.
let _savingCount = 0;
window.addEventListener('ww_saving', (e) => {
    if (e.detail?.active) _savingCount++;
    else                  _savingCount = Math.max(0, _savingCount - 1);
    const el = document.getElementById('savingIndicator');
    if (el) el.classList.toggle('hidden', _savingCount === 0);
});

// ── Graphics capability reporting ─────────────────────────────────────────────
// world.js raises these when the renderer cannot start, or when it starts on a
// software rasteriser. Without surfacing them the player just sees a black
// screen or an unexplained single-digit frame rate.

window.addEventListener('ww_fatalError', (e) => {
    const { title = 'Error', message = '' } = e.detail ?? {};
    reportProblem('graphics', `${title}: ${message}`);
    document.getElementById('appLoadingContainer')?.classList.add('hidden');
    document.getElementById('loadingContainer')?.classList.add('hidden');
    openConfirm(title, message, () => {});
    const yes = document.getElementById('confirmYes');
    if (yes) yes.textContent = 'OK';
    const no = document.getElementById('confirmNo');
    if (no) no.classList.add('hidden');
});

window.addEventListener('ww_gpuWarning', (e) => {
    const msg = e.detail?.message ?? '';
    console.warn('[main] GPU warning:', e.detail?.renderer ?? '');
    const el = document.getElementById('gpuWarning');
    if (el) {
        el.textContent = msg;
        el.classList.remove('hidden');
        // Self-dismiss — this is advisory, not something to block play on.
        setTimeout(() => el.classList.add('hidden'), 15000);
    }
});

/* =========================================================
   REPORTS
   When something goes wrong it is written down, so that afterwards there is
   something to go on: an error nobody caught, a promise nobody caught, the
   graphics giving up. The server keeps them (user/reports.json: the last
   sixty, the same one in a row counted and not repeated), with what the
   launcher sees from outside — the page's process dying, the app itself
   crashing. Settings → Game → Error Reports shows them, newest first, to read
   or copy. Nothing is sent anywhere: they are the player's to pass on.
========================================================= */

const REPORTS_LOCAL = 'ww_reports';       // where a page with no server to tell keeps them (a guest's)
const REPORTS_MOST = 40;                  // reports sent in one sitting: an error every frame is not sixty a second
let _reportsSent = 0, _reportLast = '';

function reportProblem(kind, message, stack = '') {
    message = String(message ?? '').trim().slice(0, 600);
    stack = String(stack ?? '').slice(0, 6000);
    if (!message) return;
    const sig = `${kind}|${message}|${stack}`;
    if (sig !== _reportLast) _reportLast = sig; else if (_reportsSent > 3) return;       // the same again: a few are counted, the rest let go
    if (++_reportsSent > REPORTS_MOST) return;
    let where = 'in the menus';
    try {
        if (gameStarted) where = `in a world (${String(activeWorld?.gameMode ?? '').toLowerCase() || 'playing'}${typeof isGuest === 'function' && (isGuest() || _onlineGuest) ? ', as a guest' : ''})`;
        else if (_loadingActive) where = 'loading a world';
    } catch { /* early: the menus it is */ }
    const report = { at: Date.now(), kind, message, stack, where };
    const keepHere = () => {
        try {
            const list = JSON.parse(localStorage.getItem(REPORTS_LOCAL) ?? '[]');
            list.unshift({ ...report, count: 1 });
            localStorage.setItem(REPORTS_LOCAL, JSON.stringify(list.slice(0, 30)));
        } catch { /* nowhere to keep it */ }
    };
    try {
        fetch(`${SERVER_URL}/api/reports`, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report) })
            .then((r) => { if (!r.ok) keepHere(); }, keepHere);
    } catch { keepHere(); }
}

window.addEventListener('error', (e) => {
    // (A picture or a sound that failed to load is not one of these: that event does not come here.)
    const at = e.filename ? `\n    at ${String(e.filename).replace(location.origin, '')}:${e.lineno}:${e.colno}` : '';
    reportProblem('error', e.message || String(e.error ?? 'Error'), e.error?.stack ?? at);
});
window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason;
    reportProblem('error', `Unhandled: ${r?.message ?? String(r)}`, r?.stack ?? '');
});
// The graphics card (or its driver) took the picture away.
document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('gameCanvas')?.addEventListener('webglcontextlost', () => reportProblem('graphics', 'The graphics context was lost'));
});

async function fetchReports() {
    let list = [];
    try { const r = await fetch(`${SERVER_URL}/api/reports`, { cache: 'no-store' }); if (r.ok) list = await r.json(); } catch { /* none to ask */ }
    try { list = list.concat(JSON.parse(localStorage.getItem(REPORTS_LOCAL) ?? '[]')); } catch { /* none kept here */ }
    return (Array.isArray(list) ? list : []).filter(r => r && typeof r.message === 'string').sort((a, b) => (b.at | 0) - (a.at | 0) || b.at - a.at);
}

const REPORT_KINDS = { error: 'Error', crash: 'Crash', graphics: 'Graphics', worker: 'Error', app: 'Crash' };
/** A report as plain text, to copy. */
function reportText(r) {
    return `[${new Date(r.at).toISOString()}] ${REPORT_KINDS[r.kind] ?? 'Error'}${r.count > 1 ? ` ×${r.count}` : ''} — version ${r.version || '?'}, ${r.where || ''}\n${r.message}${r.stack ? '\n' + r.stack : ''}`;
}

/** Settings → Game → Error Reports. Everything in a report goes on the page as text. */
async function showReports() {
    const screen = document.getElementById('ReportsScreen'), body = document.getElementById('reportsBody');
    if (!screen || !body) return;
    const list = await fetchReports();
    body.textContent = '';
    for (const r of list) {
        const box = document.createElement('div');
        box.className = 'reportBox' + (r.kind === 'crash' || r.kind === 'app' ? ' crash' : '');
        const head = document.createElement('div');
        head.className = 'reportHead';
        const when = new Date(r.at);
        head.textContent = `${REPORT_KINDS[r.kind] ?? 'Error'}${r.count > 1 ? ` ×${r.count}` : ''} · ${when.toLocaleDateString()} ${when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · version ${r.version || '?'}${r.where ? ' · ' + r.where : ''}`;
        const msg = document.createElement('div');
        msg.className = 'reportMessage';
        msg.textContent = r.message;
        box.append(head, msg);
        if (r.stack) {
            const more = document.createElement('details'), sum = document.createElement('summary'), pre = document.createElement('pre');
            sum.textContent = 'Details';
            pre.textContent = r.stack;
            more.append(sum, pre);
            box.appendChild(more);
        }
        body.appendChild(box);
    }
    if (!list.length) {
        const none = document.createElement('div');
        none.className = 'formNote';
        none.textContent = 'Nothing has gone wrong. If the game crashes or hits an error, what happened will be listed here.';
        body.appendChild(none);
    }
    document.getElementById('reportsSub').textContent = list.length ? `The last ${list.length}, newest first. They stay on this computer unless you copy them to someone.` : '';
    for (const id of ['reportsCopyBtn', 'reportsClearBtn']) document.getElementById(id)?.classList.toggle('hidden', !list.length);
    screen._list = list;
    body.scrollTop = 0;
    screen.classList.remove('hidden');
}

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('settingReports')?.addEventListener('click', () => showReports());
    document.getElementById('reportsCloseBtn')?.addEventListener('click', () => document.getElementById('ReportsScreen')?.classList.add('hidden'));
    document.getElementById('reportsCopyBtn')?.addEventListener('click', async () => {
        const text = (document.getElementById('ReportsScreen')._list ?? []).map(reportText).join('\n\n');
        try { await navigator.clipboard.writeText(text); showNotice('Copied'); } catch { showNotice('Could not copy'); }
    });
    document.getElementById('reportsClearBtn')?.addEventListener('click', async () => {
        try { await fetch(`${SERVER_URL}/api/reports`, { method: 'DELETE' }); } catch { /* none kept there */ }
        try { localStorage.removeItem(REPORTS_LOCAL); } catch { /* none kept here */ }
        showReports();
    });
});

/* =========================================================
   UPDATES
   The launcher publishes updater progress to the local server (the window has
   no IPC channel — contextIsolation and sandbox are on with no preload), so the
   UI reads it over HTTP like everything else.

   When there is a newer version the player is asked, once, before the game
   starts: update now, or not now. (There used to be a banner on every menu,
   which was there until the update was installed and could not be put away.)
   Not now is an answer, and the game goes on — except online: games of
   different versions cannot share a world, so playing online waits for the
   update (`updatePending`, asked by players.js wherever a game is opened or
   joined online). An update that turns up while a world is being played is
   asked about on the way out of it, never over it.
========================================================= */

const UPDATE_POLL_MS = 10000;
let _updateStatus = null;
let _updateAsked = false;          // the player has been asked this session
let _updatePromptDone = null;      // resolves the promise of the prompt that is up
let _updateWatch = null;           // the timer that follows a download

async function fetchUpdateStatus() {
    try {
        const res = await fetch(`${SERVER_URL}/api/update-status`, { cache: 'no-store' });
        if (!res.ok) return;
        _updateStatus = await res.json();
        applyVersionLabel();
    } catch { /* server not reachable — nothing to show */ }
}

/** Show the real running version rather than a hardcoded string. */
function applyVersionLabel() {
    const el = document.getElementById('versionText');
    const v  = _updateStatus?.currentVersion;
    if (el && v) el.textContent = `Wonder World Beta v${v}`;
}

/** There is a newer version than the one running. Until it is installed, online play is off. */
function updatePending() { return !!_updateStatus?.supported && !!_updateStatus.available; }
const UPDATE_FIRST = 'Update Wonder World to play online: a newer version is out. (Settings → Game → Check for Updates)';

/**
 * At startup: what the launcher has found. It starts looking as it starts,
 * so this waits a few seconds for its answer — no longer (a player with no
 * network is not kept waiting), and not at all where there is no launcher.
 */
async function updateSettled(maxMs = 4000) {
    await fetchUpdateStatus();
    for (const t0 = performance.now(); _updateStatus?.supported && _updateStatus.checking && performance.now() - t0 < maxMs; ) {
        await new Promise(r => setTimeout(r, 250));
        await fetchUpdateStatus();
    }
}

/** Ask about the update, if there is one and nobody has been asked. Resolves when the player has answered. */
function askToUpdate() {
    if (!updatePending() || _updateAsked || PANE > 0 || isGuest()) return Promise.resolve();
    return showUpdatePrompt();
}

/** … the same, for an update found later: only on the menus (the title, the list of worlds), never over a world. */
function maybeAskUpdate() {
    const up = (el) => !!el && !el.classList.contains('hidden');
    if (gameStarted || !(up(DOM.titleScreen) || up(DOM.worldListScreen))) return;
    askToUpdate();
}

function showUpdatePrompt() {
    const el = document.getElementById('UpdatePrompt');
    if (!el || !updatePending()) return Promise.resolve();
    _updateAsked = true;
    _drawUpdatePrompt('ask');
    el.classList.remove('hidden');
    return new Promise((resolve) => { const before = _updatePromptDone; _updatePromptDone = () => { before?.(); resolve(); }; });
}

function closeUpdatePrompt() {
    clearInterval(_updateWatch);
    _updateWatch = null;
    document.getElementById('UpdatePrompt')?.classList.add('hidden');
    const done = _updatePromptDone;
    _updatePromptDone = null;
    done?.();
}

/** The prompt, at one of its stages: 'ask', 'downloading', 'installing', 'manual', 'failed'. */
function _drawUpdatePrompt(stage) {
    const s = _updateStatus ?? {}, v = s.newVersion ?? 'the new version';
    const $ = (id) => document.getElementById(id);
    const set = (title, message, later, now) => {
        $('updateTitle').textContent = title;
        $('updateMessage').textContent = message;
        $('updateLaterBtn').textContent = later ?? '';
        $('updateLaterBtn').classList.toggle('hidden', !later);
        $('updateNowBtn').textContent = now ?? '';
        $('updateNowBtn').classList.toggle('hidden', !now);
    };
    $('updateBar').classList.toggle('hidden', stage !== 'downloading');
    $('UpdatePrompt').dataset.stage = stage;
    if (stage === 'ask') {
        set('Update available',
            `Version ${v} of Wonder World is out (you have ${s.currentVersion ?? 'an older one'}). Update before you start?\n\n` +
            'Playing online needs the newest version: until you update, online games are switched off.',
            'Not Now', 'Update Now');
    } else if (stage === 'downloading') {
        const pct = Math.max(0, Math.min(100, Math.round(s.progress ?? 0)));
        set('Updating', `Downloading version ${v}… ${pct}%\n\nThe game restarts by itself when it is ready.`, 'Play Meanwhile', null);
        $('updateBarFill').style.width = `${pct}%`;
    } else if (stage === 'installing') {
        set('Updating', `Installing version ${v}. The game is about to restart.`, null, null);
    } else if (stage === 'manual') {
        set('Update', `The download page has opened in your browser. Install version ${v}, then start Wonder World again.`,
            'Continue Without Updating', 'Open It Again');
    } else {
        set('Update', 'The update could not be downloaded just now. You can try again from Settings → Game → Check for Updates.', 'Continue', null);
    }
}

/** Update Now. Where the app can install it: when it has been downloaded, which may be now. Elsewhere: the download page. */
function updateNow() {
    if (!_updateStatus?.canAutoInstall) {
        openUpdateDownload();
        _drawUpdatePrompt('manual');
        return;
    }
    const step = async () => {
        await fetchUpdateStatus();
        const u = _updateStatus ?? {};
        const stop = () => { clearInterval(_updateWatch); _updateWatch = null; };
        if (u.downloaded) { stop(); _drawUpdatePrompt('installing'); installUpdateNow(); }
        else if (!u.available) { stop(); _drawUpdatePrompt('failed'); }
        // The app could not fetch it after all (the launcher has fallen back to the website's word): the player can.
        else if (!u.canAutoInstall) { stop(); _drawUpdatePrompt('ask'); }
        else _drawUpdatePrompt('downloading');
    };
    _drawUpdatePrompt('downloading');
    clearInterval(_updateWatch);
    _updateWatch = setInterval(step, 700);
    step();
}

function openUpdateDownload() {
    const url = _updateStatus?.downloadUrl;
    if (!url) return;
    // The launcher's window-open handler routes this to the real browser.
    window.open(url, '_blank');
}

async function installUpdateNow() {
    try {
        await fetch(`${SERVER_URL}/api/update-install`, { method: 'POST' });
        // The app quits and relaunches into the installer from here.
    } catch { /* if it fails the update still installs on next quit */ }
}

/* =========================================================
   RELEASE NOTES
========================================================= */
// What this version added and fixed, from ReleaseNotes.txt (the server hands
// it over with the version it is running). Settings → Game → Release Notes
// shows it; and the game keeps the last version this player played
// (`lastVersion`, with their settings), so the first time a newer one is
// played the notes come up by themselves, over the title.

/** Is version `a` newer than `b`? Numbers, then a prerelease is older than its release ("1.0.0-beta.10" > "1.0.0-beta.9"). */
function versionNewer(a, b) {
    const split = (v) => { const [core, pre = ''] = String(v ?? '').trim().replace(/^v/, '').split('-'); return [core.split('.').map(n => parseInt(n) || 0), pre]; };
    const [ca, pa] = split(a), [cb, pb] = split(b);
    for (let i = 0; i < 3; i++) if ((ca[i] ?? 0) !== (cb[i] ?? 0)) return (ca[i] ?? 0) > (cb[i] ?? 0);
    if (pa === pb) return false;
    if (!pa || !pb) return !pa;                         // a release is newer than its prereleases
    const xa = pa.split('.'), xb = pb.split('.');
    for (let i = 0; i < Math.max(xa.length, xb.length); i++) {
        if (xa[i] === xb[i]) continue;
        if (xa[i] === undefined || xb[i] === undefined) return xb[i] === undefined;
        const na = /^\d+$/.test(xa[i]), nb = /^\d+$/.test(xb[i]);
        return na && nb ? +xa[i] > +xb[i] : na !== nb ? nb : xa[i] > xb[i];
    }
    return false;
}

async function fetchReleaseNotes() {
    try {
        const res = await fetch(`${SERVER_URL}/api/release-notes`, { cache: 'no-store' });
        return res.ok ? await res.json() : null;
    } catch { return null; }
}

/**
 * The file is every version's notes, newest first, with a line of three
 * dashes ("---") between one version's and the next. Each part's "# title"
 * line names its version. A part with nothing under its title (the next
 * release, not written yet) is left out.
 */
function splitReleaseNotes(text) {
    const parts = [];
    let lines = [];
    const end = () => {
        const title = lines.find(l => /^#\s/.test(l.trim()))?.trim() ?? '';
        const body = lines.filter(l => !/^#\s/.test(l.trim()));
        if (body.some(l => l.trim())) parts.push({
            title: title.replace(/^#\s*/, '').replace(/\s*:\s*$/, ''),
            version: title.match(/\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?/)?.[0] ?? null,
            text: body.join('\n'),
        });
        lines = [];
    };
    for (const raw of String(text ?? '').split(/\r?\n/)) {
        if (/^-{3,}$/.test(raw.trim())) end(); else lines.push(raw);
    }
    end();
    return parts;
}

/** The part of the notes that is about the version running, or null: a file still describing the last release says nothing about this one. */
function notesForThisVersion(notes) {
    const parts = splitReleaseNotes(notes?.text);
    return parts.find(p => p.version && p.version === notes?.version) ?? (notes?.notesVersion ? null : parts[0] ?? null);
}

/** A line of the notes into an element, **bold** as <strong>. Built as nodes, never as markup: the file's text is only ever text. */
function _notesLine(el, line) {
    line.split(/(\*\*[^*]+\*\*)/).forEach((part) => {
        const bold = /^\*\*[^*]+\*\*$/.test(part);
        const node = bold ? document.createElement('strong') : document.createTextNode(part);
        if (bold) node.textContent = part.slice(2, -2);
        el.appendChild(node);
    });
    return el;
}

/**
 * One version's notes, added to `into`: "### a section", "- an item" (a line
 * that follows without a dash carries it on), **bold**; a "# title" line is
 * left out (the box's heading is made from it).
 */
function renderReleaseNotes(text, into) {
    const rich = _notesLine;
    let list = null, item = null;
    for (const raw of String(text ?? '').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line) { item = null; continue; }
        if (/^#\s/.test(line)) continue;
        if (/^#{2,}\s/.test(line)) { list = item = null; into.appendChild(rich(document.createElement('h3'), line.replace(/^#+\s*/, ''))); continue; }
        if (/^[-*]\s/.test(line)) {
            if (!list) { list = document.createElement('ul'); into.appendChild(list); }
            item = rich(document.createElement('li'), line.replace(/^[-*]\s*/, ''));
            list.appendChild(item);
            continue;
        }
        if (item) { rich(item, ' ' + line); continue; }
        list = null;
        into.appendChild(rich(document.createElement('p'), line));
    }
}

/**
 * Show the release notes. `fresh`: they are coming up by themselves, for a
 * version just arrived at — then only that version's are shown. From Settings
 * it is the whole history, a box a version, newest first.
 */
async function showReleaseNotes(notes = null, fresh = false) {
    const screen = document.getElementById('ReleaseNotesScreen'), body = document.getElementById('releaseNotesBody');
    if (!screen || !body) return;
    notes = notes ?? await fetchReleaseNotes();
    const version = notes?.version ?? notes?.notesVersion ?? '';
    const parts = fresh ? [notesForThisVersion(notes)].filter(Boolean) : splitReleaseNotes(notes?.text);
    document.getElementById('releaseNotesTitle').textContent = fresh ? "What's New" : 'Release Notes';
    document.getElementById('releaseNotesSub').textContent = fresh
        ? `Wonder World has been updated to version ${version}. Here is what it added and fixed.`
        : version ? `Wonder World ${version}` : '';
    document.getElementById('releaseNotesCloseBtn').textContent = fresh ? 'Continue' : 'Close';
    body.textContent = '';
    for (const part of parts) {
        const box = document.createElement('div');
        box.className = 'releaseNotesBox';
        if (!fresh && part.title) box.appendChild(_notesLine(document.createElement('h2'), part.title));
        renderReleaseNotes(part.text, box);
        body.appendChild(box);
    }
    if (!parts.length) {
        const box = document.createElement('div');
        box.className = 'releaseNotesBox';
        box.textContent = 'There are no release notes with this copy of the game.';
        body.appendChild(box);
    }
    body.scrollTop = 0;
    screen.classList.remove('hidden');
}

/**
 * Called once as the game starts, when it is known who is playing. Remembers
 * the version being played, and — when that is newer than the one played
 * last — shows what it brought. `returning`: this player was here before the
 * game kept track (an update from a version that did not), so they are shown
 * it too; someone starting for the first time is not.
 * Only this version's part of the notes is shown, and only if the file has
 * one: a file still describing the last release says nothing about this one.
 */
async function maybeShowWhatsNew(returning) {
    const notes = await fetchReleaseNotes();
    if (!notes?.version) return;
    const s = getSettings(), last = s.lastVersion ?? null;
    if (last === notes.version) return;
    saveSettings({ ...s, lastVersion: notes.version });
    const newer = last ? versionNewer(notes.version, last) : returning;
    if (!newer || !notesForThisVersion(notes)) return;
    showReleaseNotes(notes, true);
}

/** Settings → Check for Updates. */
async function checkForUpdatesNow() {
    const btn = document.getElementById('settingCheckUpdates');
    const status = document.getElementById('updateCheckStatus');
    if (btn) btn.textContent = 'Checking…';
    if (status) status.textContent = '';
    try {
        const res = await fetch(`${SERVER_URL}/api/update-check`, { method: 'POST' });
        _updateStatus = await res.json();
    } catch { /* fall through to the message below */ }
    if (btn) btn.textContent = 'Check for Updates';
    if (status) {
        const s = _updateStatus;
        status.textContent =
            !s?.supported      ? 'Updates are only available in the desktop app.'
          : s.available        ? `Version ${s.newVersion} available`
          : s.error            ? 'Could not check right now'
          :                      'Up to date';
    }
    applyVersionLabel();
    // Asked for by hand: the question again, whatever was said to it before.
    if (updatePending() && PANE === 0 && !isGuest()) showUpdatePrompt();
}

// Close whichever in-game menu is currently open and return to play.
// `later`: do not take the pointer yet — the Esc key is still down (see above).
function closeAnyMenu(later = false) {
    if (_dead) return;                 // the death screen is not one of them
    if (typeof _chatOpen !== 'undefined' && _chatOpen) { closeChat(!later); return; }      // the chat box (chat.js)
    if (_mapOpen) { closeMap(!later); return; }
    if (_structPost) { closeStructurePost(!later); return; }
    if (DOM.inventoryScreen && !DOM.inventoryScreen.classList.contains('hidden'))   { closeInventory(later);          return; }
    if (DOM.creativeInvPanel && !DOM.creativeInvPanel.classList.contains('hidden')) { closeCreativeInventory(!later); return; }
    if (DOM.interactivePanel && !DOM.interactivePanel.classList.contains('hidden')) { closeInteractivePanel(!later);  return; }
    // Fallback — never leave the game stuck in a phantom "menu open" state.
    _menuOpen = false;
    if (!later) requestGameLock();
}

window.addEventListener("beforeunload", (event) => {
    if (!safeToClose) {
        event.preventDefault();
        event.returnValue = "";
        closeGame();
    }
});

/* =========================================================
   SETTINGS
========================================================= */

// ── Player settings model ─────────────────────────────────────────────────────
// Player settings are cosmetic / quality-of-life only — they never change game
// mechanics (those live in per-world settings).

// ── Graphics presets ─────────────────────────────────────────────────────────
// One choice that sets every graphics-quality option at once. Classic is the
// game's original look; Custom keeps whatever the player sets by hand, and
// moving any of these controls switches to it.
//   fogStart  - fraction of the render distance that stays clear before fog
//   shadows   - sun shadows: 'off' | 'low' | 'medium' | 'high'   (Shadows.js)
//   clouds    - 'fast' | 'fancy'                                   (Clouds.js)
//               No 'off': the weather decides how much cloud there is,
//               and Fully Clear weather is the cloudless sky.
//   sky       - 'simple' (flat colour, flat round sun and moon) | 'pretty' (Sky.js)
//   surfaces  - 'simple' (the original look) | 'detailed': texture relief and a sky
//               that lights from above on the ground, water that reflects,
//               ripples, flows and glints (the chunk shaders in world.js)
//   particles - 'off' | 'low' | 'medium' | 'high'; also the density of rain,
//               snow and other weather particles       (Particles.js, Precipitation.js)
//   eyeAdaptation - 'off' | 'on': auto-exposure with a little bloom (PostFX.js)
//   maxFps    - frame-rate cap; 0 = unlimited
//   farTerrain - chunks of low-detail land beyond the render distance; 0 = off (FarTerrain.js)
const GRAPHICS_PRESETS = {
    simple:  { renderDistance: 5,  farTerrain: 0,  resolutionScale: 0.75, fogStart: 0.72, shadows: 'off',    clouds: 'fast',  sky: 'simple', surfaces: 'simple',   particles: 'low',    eyeAdaptation: 'off', maxFps: 60 },
    classic: { renderDistance: 8,  farTerrain: 0,  resolutionScale: 1.0,  fogStart: 0.82, shadows: 'off',    clouds: 'fast',  sky: 'simple', surfaces: 'detailed', particles: 'medium', eyeAdaptation: 'off', maxFps: 0 },
    normal:  { renderDistance: 10, farTerrain: 16, resolutionScale: 1.0,  fogStart: 0.86, shadows: 'medium', clouds: 'fast',  sky: 'pretty', surfaces: 'detailed', particles: 'medium', eyeAdaptation: 'on',  maxFps: 0 },
    pro:     { renderDistance: 14, farTerrain: 32, resolutionScale: 1.0,  fogStart: 0.90, shadows: 'high',   clouds: 'fancy', sky: 'pretty', surfaces: 'detailed', particles: 'high',   eyeAdaptation: 'on',  maxFps: 0 },
};
// The form control for each graphics value, and how to read it. Touching any of
// them selects Custom. Add a row here (plus its markup) to add an option.
const GRAPHICS_CONTROLS = {
    renderDistance:  { id: 'settingRenderDist', type: 'int' },
    farTerrain:      { id: 'settingFarTerrain', type: 'int' },
    resolutionScale: { id: 'settingResScale',   type: 'num' },
    fogStart:        { id: 'settingFogDist',    type: 'num' },
    shadows:         { id: 'settingShadows',    type: 'text' },
    clouds:          { id: 'settingClouds',     type: 'text' },
    sky:             { id: 'settingSky',        type: 'text' },
    surfaces:        { id: 'settingSurfaces',   type: 'text' },
    particles:       { id: 'settingParticles',  type: 'text' },
    eyeAdaptation:   { id: 'settingEyeAdapt',   type: 'text' },
    maxFps:          { id: 'settingMaxFps',     type: 'int' },
};
const GRAPHICS_IDS = Object.values(GRAPHICS_CONTROLS).map(c => c.id);

function readGraphicsForm() {
    const out = {};
    for (const [key, { id, type }] of Object.entries(GRAPHICS_CONTROLS)) {
        const raw = document.getElementById(id)?.value;
        out[key] = type === 'text' ? raw : type === 'int' ? Math.round(parseFloat(raw)) : parseFloat(raw);
    }
    return out;
}

/** The graphics values a settings object selects: a preset, or the custom ones. */
function resolveGraphics(s) {
    const g = s.graphics === 'custom'
        ? { ...GRAPHICS_PRESETS.classic, ...(s.graphicsCustom ?? {}) }
        : { ...(GRAPHICS_PRESETS[s.graphics] ?? GRAPHICS_PRESETS.classic) };
    // Custom sets saved while clouds could be turned off.
    if (g.clouds !== 'fast' && g.clouds !== 'fancy') g.clouds = 'fast';
    if (g.eyeAdaptation !== 'on') g.eyeAdaptation = 'off';
    if (g.surfaces !== 'simple') g.surfaces = 'detailed';
    return g;
}

const DEFAULT_SETTINGS = {
    sensitivity: 1.0,
    invertY: false,
    fov: 75,
    // Render distance and resolution scale now come from the Graphics preset
    // (GRAPHICS_PRESETS above). Classic keeps the original 8 chunks — fog scales
    // with render distance, so terrain fades out rather than ending in a hard
    // edge — and full resolution (below 1.0 renders fewer pixels and upscales,
    // the cheapest way to recover frame rate on a high-DPI display).
    brightness: 1.0,
    showCoords: true,
    crosshair: true,
    showFps: false,
    colorblind: 'none',
    highContrast: false,
    reduceMotion: false,
    largeText: false,
    graphics: 'classic',    // 'classic' | 'normal' | 'pro' | 'simple' | 'custom'
    graphicsCustom: null,   // one value per GRAPHICS_CONTROLS key
    weatherVolume: 0.8,     // rain, wind and thunder (WeatherAudio.js)
    skin: null,             // the player's Quiddle (Character screen); null = the default look
    playerName: '',         // what other players see over it
    masterVolume: 1,        // everything (Sound.js)
    musicVolume: 0.6,
    musicGivesWay: true,    // the music pauses while other media plays on this machine (Sound.js)
    sfxVolume: 0.9,         // footsteps, blocks, animals
    ambienceVolume: 0.7,    // birds, crickets, caves, water
};

// The volume sliders: [control id, setting]. Each shows a percentage.
const AUDIO_SLIDERS = [
    ['settingMasterVolume', 'masterVolume'], ['settingMusicVolume', 'musicVolume'], ['settingSfxVolume', 'sfxVolume'],
    ['settingAmbienceVolume', 'ambienceVolume'], ['settingWeatherVolume', 'weatherVolume'],
];

// The place behind the menus (src/scripts/MenuScene.js draws it: a model baked
// from real terrain, with the player's figure in it). `view` is where its
// camera rests: 'title' behind the title screen, 'worlds' behind the list.
let _menuWorld = false;       // it is showing, or loading
let _menuWorldOff = false;    // a test has asked for the plain background (window.__wwMenuWorld(false))
let _menuTravel = false;      // its camera is on its way between views: the menu is hidden, and waits

function startMenuWorld(view = 'title') {
    if (gameStarted || _menuWorldOff || isGuest()) return;
    const scene = window.__wwMenuScene;
    if (!scene) return;
    _menuWorld = true;
    document.body.classList.add('menuWorld');
    scene.setSkin(getSettings().skin ?? null);
    scene.show(view).then((ok) => { if (ok && _menuWorld) document.body.classList.add('menuReady'); });
}

function stopMenuWorld() {
    if (!_menuWorld) return;
    _menuWorld = false;
    document.body.classList.remove('menuWorld', 'menuReady');
    window.__wwMenuScene?.hide();
}
window.__wwMenuWorld = (on) => { _menuWorldOff = !on; if (on) startMenuWorld(); else stopMenuWorld(); };

/* ── THE FIRST SCREEN ─────────────────────────────────────────────────────────
   The game opens on blue with the logo in the middle (body.booting). The place
   behind the menus starts loading at once, from its `intro` view — high up and
   far back — and fades in over the blue when it has. When everything has
   loaded the loading bar fades and "Press any button to Play" comes up in its
   place; a key, a click or a controller's button goes on (the update, a name
   the first time), and the camera comes down to the title while the logo goes
   to its corner (players.js: enterGame). WW_SPLASH=0 on the server leaves the
   press out, for the tools and tests (GET /api/app-config). */

/** Start loading the place behind the menus, seen from far off — not for a split screen's further panes or a guest. */
async function bootMenuScene() {
    if (PANE > 0) return;
    let guest = false;
    try { guest = !!(await (await fetch(`${SERVER_URL}/api/lan/info`)).json()).guest; } catch { /* this machine's own */ }
    if (!guest && !gameStarted) startMenuWorld('intro');
}

/** Wait for the press that goes on: true once it has come; false at once, when there is to be none. */
async function firstScreen() {
    let want = false;
    try { want = (await (await fetch(`${SERVER_URL}/api/app-config`, { cache: 'no-store' })).json()).splash !== false; } catch { /* no word: none */ }
    const bar = DOM.appLoadingContainer, el = document.getElementById('SplashScreen');
    if (!want || !el) { bar.classList.add('hidden'); return false; }
    bar.classList.add('fading');
    el.classList.remove('hidden');
    setTimeout(() => { bar.classList.add('hidden'); bar.classList.remove('fading'); }, 500);
    await new Promise((resolve) => {
        const ignore = new Set(['Shift', 'Control', 'Alt', 'Meta', 'Tab', 'F11', 'F12']);
        const go = (e) => {
            if (e?.type === 'keydown' && ignore.has(e.key)) return;
            window.removeEventListener('keydown', go, true);
            window.removeEventListener('pointerdown', go, true);
            el.removeEventListener('click', go);
            resolve();
        };
        window.addEventListener('keydown', go, true);
        window.addEventListener('pointerdown', go, true);
        el.addEventListener('click', go);      // a controller's button (gamepad.js clicks it)
    });
    el.classList.add('pressed');
    await new Promise(r => setTimeout(r, 260));
    el.classList.add('hidden');
    el.classList.remove('pressed');
    return true;
}

/** To the title: the logo to its corner, the camera down from on high (`fly`; else straight there). Resolves when it is there. */
async function arriveAtTitle(fly = true) {
    document.body.classList.remove('booting');
    const scene = window.__wwMenuScene;
    if (!_menuWorld) return startMenuWorld('title');
    if (fly && scene?.state().ready) await scene.goto('title');
    else scene?.show('title');               // still loading, or no flight wanted: it is at the title
}

/**
 * Put screens away by fading them out of the view (`.leaving`, game.css), not
 * at once; they are hidden once gone. Coming back, they come in by themselves
 * (their entrance is in the CSS, each time they are shown).
 */
const MENU_LEAVE_MS = 280;
function menuLeave(...els) {
    for (const el of els) {
        if (!el || el.classList.contains('hidden')) continue;
        el.classList.add('leaving');
        setTimeout(() => { if (el.classList.contains('leaving')) { el.classList.add('hidden'); el.classList.remove('leaving'); } }, MENU_LEAVE_MS);
    }
}

/**
 * Play: the menu is put away, the camera goes to another part of the place,
 * and the list of worlds comes up there. Back does the same the other way.
 */
async function goToWorlds() {
    if (_menuTravel) return;
    _menuTravel = true;
    menuLeave(DOM.titleScreen, DOM.titleLogo);
    await (window.__wwMenuScene?.goto('worlds') ?? Promise.resolve());
    _menuTravel = false;
    if (!gameStarted) showWorldList();
}
async function backToTitle() {
    if (_menuTravel) return;
    _menuTravel = true;
    menuLeave(DOM.worldListScreen);
    await (window.__wwMenuScene?.goto('title') ?? Promise.resolve());
    _menuTravel = false;
    if (gameStarted) return;
    DOM.titleScreen.classList.remove("hidden", "leaving");
    DOM.titleLogo?.classList.remove("hidden", "leaving");
}

// ── Sharing the screen ───────────────────────────────────────────────────────
// With two to four games drawn on one machine, each is kept light: a short
// view, and none of what costs most. How many are playing on this screen is
// index.js's to know; it tells every pane when it changes.
let _splitCount = PANE > 0 ? (parseInt(PARAMS.get('of')) || 2) : 1;
window.__wwSplitN = _splitCount;        // for world.js: how many players share this screen
window.__wwSplitCount = (n) => {
    if (n === _splitCount) return;
    _splitCount = n;
    window.__wwSplitN = n;
    applyPlayerSettings(getSettings());
};
/** The graphics a player chose, as far as a shared screen allows them. */
function limitForSplit(g) {
    document.getElementById('splitGraphicsNote')?.classList.toggle('hidden', _splitCount < 2);
    if (_splitCount < 2) return g;
    const few = _splitCount === 2, order = ['off', 'low', 'medium', 'high'];
    return {
        ...g,
        renderDistance: Math.min(g.renderDistance ?? 8, few ? 6 : 4),
        farTerrain: 0, shadows: 'off', clouds: 'fast', eyeAdaptation: 'off',
        particles: order[Math.min(order.indexOf(g.particles ?? 'medium'), few ? 2 : 1)],
        maxFps: g.maxFps ? Math.min(g.maxFps, 60) : 60,
    };
}

// The music of the menus (data/sounds/music/). It starts with the game, gives
// way to the world's own sounds when one is entered, and is there again on
// the way out.
const MENU_MUSIC = 'Adventure Awaits';

// ── Where the settings are kept ──────────────────────────────────────────────
// With the game server, in user/settings.json (GET / PUT /api/settings), which
// is in the player's data folder. They used to live only in localStorage, and
// that belongs to the page's origin: the desktop app serves the game from a
// port the system picks afresh at every launch, so each launch was a new
// origin with empty storage and every setting went back to its default.
// localStorage is still written, as the fallback for a page with no server
// behind it, and read once to carry over settings saved before this.
let _settings = null;          // the saved settings, once loadSettings() has run
let _settingsPushTimer = null;
const SETTINGS_PUSH_MS = 250;  // a slider sends many changes; the server gets the last

function _localSettings() {
    try { return JSON.parse(localStorage.getItem('ww_settings') ?? 'null'); } catch { return null; }
}

/** Read the saved settings from the server. Call once, before anything applies them. */
async function loadSettings() {
    let saved = null;
    try {
        const res = await fetch(`${SERVER_URL}/api/settings`, { cache: 'no-store' });
        if (res.ok) saved = await res.json();
    } catch { /* no server: localStorage below */ }
    if (saved && Object.keys(saved).length > 0) { _settings = saved; return; }
    _settings = _localSettings() ?? {};
    // A guest in a game on the network brings their own settings with them
    // (index.js hands them over in the address): the host's are the host's.
    try {
        const me = /[#&]me=([^&]+)/.exec(location.hash);
        if (me) _settings = { ..._settings, ...JSON.parse(decodeURIComponent(me[1])) };
    } catch { /* not ours */ }
    // Nothing on the server yet: hand it what this browser had.
    if (saved && Object.keys(_settings).length > 0) _pushSettings();
}

function _pushSettings() {
    clearTimeout(_settingsPushTimer);
    _settingsPushTimer = null;
    // The settings on the server are the first player's own. A second pane's
    // are for as long as it plays, and a guest's are kept by their browser.
    if (!_settings || isGuest()) return;
    // keepalive: the request outlives the page, so a change made just before
    // the window closes still arrives.
    fetch(`${SERVER_URL}/api/settings`, {
        method: 'PUT', keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(_settings),
    }).catch(() => { /* offline: localStorage has it */ });
}
window.addEventListener('pagehide', () => { if (_settingsPushTimer) _pushSettings(); });

function getSettings() {
    const saved = { ...(_settings ?? _localSettings() ?? {}) };
    // Settings saved before the Graphics preset existed: anyone who had changed
    // render distance or resolution keeps those values, as Custom.
    if (saved.graphics == null && ((saved.renderDistance != null && saved.renderDistance !== 8) ||
                                   (saved.resolutionScale != null && saved.resolutionScale !== 1))) {
        saved.graphics = 'custom';
        saved.graphicsCustom = { ...GRAPHICS_PRESETS.classic,
            renderDistance: saved.renderDistance ?? 8, resolutionScale: saved.resolutionScale ?? 1 };
    }
    return { ...DEFAULT_SETTINGS, ...saved };
}

function saveSettings(s) {
    _settings = { ...s, profiles: _settings?.profiles ?? s.profiles };
    if (PANE === 0) try { localStorage.setItem('ww_settings', JSON.stringify(_settings)); } catch { /* storage unavailable */ }
    clearTimeout(_settingsPushTimer);
    _settingsPushTimer = setTimeout(_pushSettings, SETTINGS_PUSH_MS);
}

// Frame-rate cap from the Graphics settings (0 = unlimited); read by gameLoop.
let _maxFps = 0;

// Apply settings to the page (accessibility/HUD) and forward the gameplay-facing
// ones (sensitivity, FOV, render distance) to the engine.
function applyPlayerSettings(s) {
    // Brightness and the colourblind transforms are applied inside the chunk
    // shader, not as a CSS filter on <body>. A filter on the body forces the
    // entire page — the WebGL canvas included — through an extra full-screen
    // compositing pass every frame, so enabling an accessibility option used to
    // cost frame rate. The UI layer is unaffected either way.
    document.body.style.filter = '';

    document.body.classList.toggle('a11y-contrast',  !!s.highContrast);
    document.body.classList.toggle('a11y-reduce',    !!s.reduceMotion);
    document.body.classList.toggle('a11y-large-text',!!s.largeText);

    document.getElementById('playerCoords')?.classList.toggle('forceHidden', !s.showCoords);
    document.getElementById('crosshair')?.classList.toggle('forceHidden', !s.crosshair);
    const fpsEl = document.getElementById('fpsCounter');
    if (fpsEl) fpsEl.classList.toggle('hidden', !s.showFps);
    _fpsEnabled = !!s.showFps;

    const graphics = limitForSplit(resolveGraphics(s));
    _maxFps = graphics.maxFps || 0;
    window.__wwMenuScene?.setSkin(s.skin ?? null);
    window.__wwSound?.setGiveWay(s.musicGivesWay !== false);

    callWorldJS('applySettings', {
        playerKey:       typeof currentPlayerKey === 'function' ? currentPlayerKey() : '',
        sensitivity:     s.sensitivity,
        invertY:         s.invertY,
        fov:             s.fov,
        ...graphics,             // every GRAPHICS_CONTROLS value, as far as a shared screen allows
        brightness:      s.brightness,
        colorblind:      s.colorblind,
        weatherVolume:   s.weatherVolume,
        masterVolume:    s.masterVolume,
        musicVolume:     s.musicVolume,
        sfxVolume:       s.sfxVolume,
        ambienceVolume:  s.ambienceVolume,
        skin:            s.skin ?? null,
        playerName:      s.playerName ?? '',
        // Also damps lightning flashes — rapid bright flicker is a
        // photosensitivity trigger.
        reduceMotion:    !!s.reduceMotion,
    });
}

function openSettings(origin) {
    _settingsOrigin = origin;

    const tabWorld = document.getElementById('tabWorld');
    const inGame   = origin === 'pause';

    // "This World" only makes sense while in a game. Otherwise the screen
    // opens on the section it was last left at.
    if (tabWorld) tabWorld.style.display = inGame ? '' : 'none';
    switchSettingsTab(!inGame && _settingsSection === 'world' ? 'video' : _settingsSection);
    if (inGame && activeWorld) {
        const nameEl = document.getElementById('settingWorldName');
        if (nameEl) nameEl.value = activeWorld.name ?? '';
        if (DOM.settingGameMode)  DOM.settingGameMode.value  = activeWorld.gameMode  ?? 'SURVIVAL';
        const diffEl = document.getElementById('settingDifficulty');
        if (diffEl) diffEl.value = activeWorld.difficulty ?? 'NORMAL';
        _populateAtmosphereControls('setting', activeWorld);
        const days = document.getElementById('settingDaysPlayed');
        if (days) days.textContent = String(window.__wwAtmos?.()?.daysPlayed ?? activeWorld.daysPlayed ?? 0);
    }

    populateSettingsForm();

    if (origin === 'title') DOM.titleScreen.classList.add("hidden");
    else                    DOM.pauseScreen.classList.add("hidden");
    DOM.settingsScreen.classList.remove("hidden");
}

function closeSettings() {
    DOM.settingsScreen.classList.add("hidden");
    if (_settingsOrigin === 'pause') {
        DOM.pauseScreen.classList.remove("hidden");
        // The World tab has no Apply button: its settings take effect here.
        applyWorldSettings();
    } else {
        DOM.titleScreen.classList.remove("hidden");
    }
}

// ── Character ─────────────────────────────────────────────────────────────────
// The player's own Quiddle (settings: `skin`, a choice for each of the model's
// looks; `playerName`). The editor and the figure beside it are Character.js;
// a change is kept and sent to the game as it is made.
let _characterOrigin = 'title';

function openCharacter(origin) {
    _characterOrigin = origin;
    const s = getSettings(), screen = document.getElementById('CharacterScreen');
    const looks = _myLooks(), worn = looks.slots[looks.slot] ?? s.skin;
    const skin = window.__wwCharacter?.edit(screen, worn ?? window.__wwCharacter?.defaultSkin(), commitCharacter) ?? worn;
    _showPlayerName();
    if (origin === 'title') DOM.titleScreen.classList.add("hidden");
    else                    DOM.pauseScreen.classList.add("hidden");
    screen?.classList.remove("hidden");
    window.__wwCharacter?.show(document.getElementById('characterCanvas'), skin);
    renderSkinSlots();
    if (!looks.pics[looks.slot]) _takePortrait();            // a look from before there were pictures
}

function commitCharacter(look) {
    const skin = look ?? window.__wwCharacter?.look();
    if (!skin) return;
    const s = { ...getSettings(), skin };
    saveSettings(s);
    if (s.playerName) {
        // The look is kept with the name, in the slot being worn; its picture is taken again once it settles.
        const looks = _myLooks();
        looks.slots[looks.slot] = skin;
        saveProfile(s.playerName, skin, looks);
        _takePortrait();
    }
    applyPlayerSettings(s);
}

// ── Looks: SKIN_SLOTS a name ─────────────────────────────────────────────────
// Each name keeps up to ten looks (`slots` in its profile, with `slot`, the
// one worn, and `pics`, a small picture of each: the server keeps them with
// the name). The Character screen shows them as a row of pictures: one is
// worn, and what is changed is kept in it; an empty one saves the look being
// worn there, as a new one to change; right-click (a controller's X) clears
// one. A name from before there were slots has its one look in the first.
const SKIN_SLOTS = 10;
function _myLooks() {
    const s = getSettings(), p = getProfiles().find(q => q.name === s.playerName);
    const slots = Array.from({ length: SKIN_SLOTS }, (_, i) => p?.slots?.[i] ?? null);
    const pics = Array.from({ length: SKIN_SLOTS }, (_, i) => p?.pics?.[i] ?? null);
    let slot = Number.isInteger(p?.slot) && p.slot >= 0 && p.slot < SKIN_SLOTS ? p.slot : 0;
    const ch = window.__wwCharacter;
    if (!slots.some(Boolean)) slots[0] = s.skin ?? p?.skin ?? (ch ? ch.clean(ch.defaultSkin()) : null);
    if (!slots[slot]) slot = Math.max(0, slots.findIndex(Boolean));
    return { slots, slot, pics };
}

let _portraitTimer = 0;
/** A picture of the look being worn, for its slot — once the figure has settled on it (and is there at all: tried again a few times). */
function _takePortrait(tries = 12) {
    clearTimeout(_portraitTimer);
    _portraitTimer = setTimeout(async () => {
        const open = () => !document.getElementById('CharacterScreen')?.classList.contains('hidden');
        const pic = await window.__wwCharacter?.portrait?.().catch(() => null);
        const name = getSettings().playerName;
        if (!pic && tries > 1 && open()) return _takePortrait(tries - 1);     // the figure is still coming
        if (!pic || !name || !open()) return;
        const looks = _myLooks();
        looks.pics[looks.slot] = pic;
        saveProfile(name, undefined, looks);
        renderSkinSlots();
    }, 650);
}

function renderSkinSlots() {
    const box = document.getElementById('skinSlots');
    if (!box) return;
    const { slots, slot, pics } = _myLooks();
    box.replaceChildren(...slots.map((look, i) => {
        const b = document.createElement('div');
        b.className = `skinSlot${i === slot ? ' on' : ''}${look ? '' : ' empty'}`;
        b.dataset.slot = String(i);
        b.title = !look ? `Look ${i + 1}: save the look you are wearing here`
                : i === slot ? `Look ${i + 1}: wearing it — changes are kept in it` : `Look ${i + 1}: wear it (right-click to clear)`;
        if (look && pics[i]) b.append(Object.assign(document.createElement('img'), { src: pics[i], alt: '' }));
        else b.append(Object.assign(document.createElement('span'), { className: 'slotMark', textContent: look ? '?' : '+' }));
        b.append(Object.assign(document.createElement('span'), { className: 'slotNum', textContent: String(i + 1) }));
        b.addEventListener('click', () => chooseSkinSlot(i));
        b.addEventListener('contextmenu', (e) => { e.preventDefault(); clearSkinSlot(i); });
        return b;
    }));
}

/** Wear look `i`; an empty slot saves the look being worn there (as a new one to change). */
function chooseSkinSlot(i) {
    const ch = window.__wwCharacter, name = getSettings().playerName;
    const current = ch?.look() ?? getSettings().skin;        // (passes on a change not yet passed on: it was the old slot's)
    const looks = _myLooks();
    if (!name || i === looks.slot) return;
    if (looks.slots[i]) {
        looks.slot = i;
        saveProfile(name, looks.slots[i], looks);
        ch?.replace(looks.slots[i]);                          // it is worn (commitCharacter keeps it in its slot)
    } else {
        looks.slots[i] = current;
        looks.pics[i] = looks.pics[looks.slot];
        looks.slot = i;
        saveProfile(name, current, looks);
        showNotice(`Saved as look ${i + 1}. What you change now is kept in it.`);
    }
    renderSkinSlots();
}

/** Clear look `i` (after asking). The only look there is cannot be. */
function clearSkinSlot(i) {
    const looks = _myLooks();
    if (!looks.slots[i]) return;
    if (looks.slots.filter(Boolean).length <= 1) return showNotice('That is your only look, so it stays.');
    openConfirm('Clear Look', `Clear look ${i + 1}? It cannot be brought back.`, () => {
        const l = _myLooks(), name = getSettings().playerName;
        l.slots[i] = null;
        l.pics[i] = null;
        if (l.slot === i) {
            l.slot = Math.max(0, l.slots.findIndex(Boolean));
            window.__wwCharacter?.replace(l.slots[l.slot]);
        }
        saveProfile(name, l.slots[l.slot], l);
        renderSkinSlots();
    });
}

function closeCharacter() {
    window.__wwCharacter?.look();   // a change not yet passed on is passed on now
    document.getElementById('CharacterScreen')?.classList.add("hidden");
    window.__wwCharacter?.hide();
    if (_characterOrigin === 'pause') DOM.pauseScreen.classList.remove("hidden");
    else                              DOM.titleScreen.classList.remove("hidden");
}

// ── THE MANUAL (How to Play) ──────────────────────────────────────────────────
// The whole screen, a page at a time: the chapters down the left are built from
// the pages themselves (each <section class="manualPage"> has a data-title and a
// data-sub), so a chapter is added by writing its page in game.html. It opens on
// the page it was left at. ← → (and LB / RB, gamepad.js: manualTurn) turn the
// pages; the right stick scrolls one (manualScroll); Esc or B closes it.
let _howToOrigin = 'title';
let _manualPage = 0;
let _manualBuilt = false;

function _manualPages() { return [...document.querySelectorAll('#manualPages .manualPage')]; }

function _buildManual() {
    if (_manualBuilt) return;
    _manualBuilt = true;
    const toc = document.getElementById('manualToc');
    const dots = document.getElementById('manualDots');
    _manualPages().forEach((page, i) => {
        const b = document.createElement('div');
        b.className = 'manualChapter';
        b.dataset.page = String(i);
        const n = document.createElement('span'); n.className = 'mcNum'; n.textContent = String(i + 1);
        const t = document.createElement('span'); t.className = 'mcText';
        const name = document.createElement('span'); name.className = 'mcName'; name.textContent = page.dataset.title || `Page ${i + 1}`;
        const sub = document.createElement('span'); sub.className = 'mcSub'; sub.textContent = page.dataset.sub || '';
        t.append(name, sub);
        b.append(n, t);
        b.addEventListener('click', () => manualGo(i));
        b.addEventListener('padfocus', () => manualGo(i));     // the controller's ring on a chapter shows it
        toc?.appendChild(b);
        const d = document.createElement('span');
        d.className = 'manualDot';
        d.addEventListener('click', () => manualGo(i));
        dots?.appendChild(d);
    });
    document.getElementById('manualPrevBtn')?.addEventListener('click', () => manualTurn(-1));
    document.getElementById('manualNextBtn')?.addEventListener('click', () => manualTurn(1));
}

function manualGo(i) {
    const pages = _manualPages();
    if (!pages.length) return;
    const prev = _manualPage;
    _manualPage = Math.max(0, Math.min(pages.length - 1, i));
    const dir = _manualPage >= prev ? 'fromRight' : 'fromLeft';
    pages.forEach((p, k) => {
        const on = k === _manualPage;
        p.classList.toggle('on', on);
        p.classList.remove('fromLeft', 'fromRight');
        if (on && k !== prev) { void p.offsetWidth; p.classList.add(dir); }
    });
    document.querySelectorAll('#manualToc .manualChapter').forEach((c, k) => c.classList.toggle('on', k === _manualPage));
    document.querySelectorAll('#manualDots .manualDot').forEach((d, k) => d.classList.toggle('on', k === _manualPage));
    const num = document.getElementById('manualPageNum');
    if (num) num.textContent = `Page ${_manualPage + 1} of ${pages.length}`;
    document.getElementById('manualPrevBtn')?.classList.toggle('disabled', _manualPage === 0);
    const next = document.getElementById('manualNextBtn');
    if (next) {
        const last = _manualPage === pages.length - 1;
        next.textContent = last ? 'Close' : 'Next ›';
    }
    const box = document.getElementById('manualPages');
    if (box) box.scrollTop = 0;
    document.querySelector('#manualToc .manualChapter.on')?.scrollIntoView({ block: 'nearest' });
}

function manualTurn(step) {
    const pages = _manualPages();
    if (step > 0 && _manualPage === pages.length - 1) { closeHowToPlay(); return; }
    manualGo(_manualPage + step);
}

// The right stick scrolls the page (gamepad.js), by so many pixels.
function manualScroll(px) {
    const box = document.getElementById('manualPages');
    if (box) box.scrollTop += px;
}

function openHowToPlay(origin) {
    _howToOrigin = origin;
    _buildManual();
    if (origin === 'title') DOM.titleScreen.classList.add("hidden");
    else                    DOM.pauseScreen.classList.add("hidden");
    document.getElementById('HowToPlayScreen')?.classList.remove("hidden");
    manualGo(_manualPage);
}
function closeHowToPlay() {
    const screen = document.getElementById('HowToPlayScreen');
    if (!screen || screen.classList.contains('hidden')) return;
    screen.classList.add("hidden");
    if (_howToOrigin === 'pause') DOM.pauseScreen.classList.remove("hidden");
    else                          DOM.titleScreen.classList.remove("hidden");
}

window.addEventListener('keydown', (e) => {
    const screen = document.getElementById('HowToPlayScreen');
    if (!screen || screen.classList.contains('hidden')) return;
    if (e.code === 'ArrowRight') { e.preventDefault(); manualTurn(1); }
    else if (e.code === 'ArrowLeft') { e.preventDefault(); manualTurn(-1); }
    else if (e.code === 'Home') { e.preventDefault(); manualGo(0); }
    else if (e.code === 'End')  { e.preventDefault(); manualGo(_manualPages().length - 1); }
    // In a world the Esc listener above closes it (and minds the pointer).
    else if (e.code === 'Escape' && !gameStarted && !e.repeat) { e.preventDefault(); closeHowToPlay(); }
});

// Push current settings values into the form controls.
function populateSettingsForm() {
    const s = getSettings();
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    const chk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = !!v; };
    set('settingSensitivity', s.sensitivity); chk('settingInvertY', s.invertY);
    set('settingFov', s.fov);
    const g = resolveGraphics(s);
    set('settingGraphics', s.graphics);
    for (const [key, { id }] of Object.entries(GRAPHICS_CONTROLS)) set(id, g[key]);
    set('settingBrightness', s.brightness);
    for (const [id, key] of AUDIO_SLIDERS) set(id, s[key]);
    chk('settingMusicGivesWay', s.musicGivesWay !== false);
    chk('settingShowCoords', s.showCoords);   chk('settingCrosshair', s.crosshair);
    chk('settingShowFps', s.showFps);
    set('settingColorblind', s.colorblind);
    chk('settingHighContrast', s.highContrast);
    chk('settingReduceMotion', s.reduceMotion);
    chk('settingLargeText', s.largeText);
    _updateSettingLabels();
    syncSegments();
}

function _updateSettingLabels() {
    const v = id => document.getElementById(id)?.value;
    const t = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
    t('settingSensitivityVal', parseFloat(v('settingSensitivity')).toFixed(1));
    t('settingFovVal', v('settingFov'));
    t('settingRenderDistVal', v('settingRenderDist'));
    t('settingResScaleVal', `${Math.round(parseFloat(v('settingResScale')) * 100)}%`);
    t('settingFogDistVal', `${Math.round(parseFloat(v('settingFogDist')) * 100)}%`);
    t('settingBrightnessVal', `${Math.round(parseFloat(v('settingBrightness')) * 100)}%`);
    for (const [id] of AUDIO_SLIDERS) t(`${id}Val`, `${Math.round(parseFloat(v(id)) * 100)}%`);
    // Each slider is filled up to its handle (--fill, game.css).
    document.querySelectorAll('.settingsSlider').forEach(el => {
        const lo = parseFloat(el.min), hi = parseFloat(el.max);
        el.style.setProperty('--fill', `${((parseFloat(el.value) - lo) / (hi - lo)) * 100}%`);
    });
}

// Read the form, persist, and apply live (called on every input change).
function commitSettingsFromForm(e) {
    const num = id => parseFloat(document.getElementById(id)?.value);
    const on  = id => !!document.getElementById(id)?.checked;
    const s = {
        // What no control here shows — the character, the player's name — stays as it is.
        ...getSettings(),
        ...Object.fromEntries(AUDIO_SLIDERS.map(([id, key]) => [key, num(id)])),
        sensitivity:    num('settingSensitivity'),
        invertY:        on('settingInvertY'),
        fov:            num('settingFov'),
        graphics:        document.getElementById('settingGraphics')?.value ?? 'classic',
        graphicsCustom:  getSettings().graphicsCustom,
        brightness:      num('settingBrightness'),
        musicGivesWay:  on('settingMusicGivesWay'),
        showCoords:     on('settingShowCoords'),
        crosshair:      on('settingCrosshair'),
        showFps:        on('settingShowFps'),
        colorblind:     document.getElementById('settingColorblind')?.value ?? 'none',
        highContrast:   on('settingHighContrast'),
        reduceMotion:   on('settingReduceMotion'),
        largeText:      on('settingLargeText'),
    };
    // Graphics: adjusting any quality control means Custom; choosing Custom keeps
    // what the controls currently show (so it starts from the previous preset);
    // choosing a preset moves the controls to its values.
    const id = e?.target?.id;
    if (GRAPHICS_IDS.includes(id)) s.graphics = 'custom';
    if (s.graphics === 'custom' && (GRAPHICS_IDS.includes(id) || id === 'settingGraphics' || !s.graphicsCustom)) {
        s.graphicsCustom = readGraphicsForm();
    }
    saveSettings(s);
    if (id === 'settingGraphics' || GRAPHICS_IDS.includes(id)) populateSettingsForm();
    _updateSettingLabels();
    applyPlayerSettings(s);
}

function resetSettings() {
    // Who the player is — their character, their name — is not a setting to put back.
    const { skin, playerName, clientId, profiles, onlineCredential, lastVersion } = getSettings();
    saveSettings({ ...DEFAULT_SETTINGS, skin, playerName, clientId, profiles, onlineCredential, lastVersion });
    populateSettingsForm();
    applyPlayerSettings(getSettings());
}

// ── Time and weather (per world) ──────────────────────────────────────────────
// Daylight Cycle and Weather Cycle are stored in the world's world.json. Time
// of Day and Weather are one-shot jumps — the cycles carry on from them (the
// user, 2026-12-05) — made when the settings are applied, or, chosen in the list
// of worlds, the next time the world is played (world.json `jump`). The clock
// and the weather themselves are saved with the player state (Atmosphere.toJSON).

/** World Settings → Weather Cycle: on unless turned off — or, from before it, unless the world held one weather. */
const weatherCycleOf = (world) => typeof world.weatherCycle === 'boolean' ? world.weatherCycle : !(world.weather && world.weather !== 'dynamic');

/** Fill the Daylight Cycle / Weather Cycle controls and the jumps (prefix 'setting' or 'worldSettings'). */
function _populateAtmosphereControls(prefix, world) {
    const cycle = document.getElementById(prefix + 'DaylightCycle');
    if (cycle) cycle.checked = world.daylightCycle !== false;
    const wcycle = document.getElementById(prefix + 'WeatherCycle');
    if (wcycle) wcycle.checked = weatherCycleOf(world);
    const weather = document.getElementById(prefix + 'Weather');
    if (weather) weather.value = prefix === 'worldSettings' ? (world.jump?.weather ?? '') : '';
    const time = document.getElementById(prefix + 'TimeOfDay');
    if (time) time.value = prefix === 'worldSettings' && Number.isFinite(world.jump?.hours) ? String(world.jump.hours) : '';
    const pvp = document.getElementById(prefix + 'Pvp');
    if (pvp) pvp.checked = world.pvp !== false;
    syncSegments();
}

function _readAtmosphereControls(prefix) {
    return {
        daylightCycle: document.getElementById(prefix + 'DaylightCycle')?.checked ?? true,
        weatherCycle: document.getElementById(prefix + 'WeatherCycle')?.checked ?? true,
        pvp: document.getElementById(prefix + 'Pvp')?.checked ?? true,
    };
}

/** The jumps asked for in the list of worlds (World Settings → Time of Day, Weather): { hours?, weather? }, or null. */
function _readJump(prefix) {
    const t = document.getElementById(prefix + 'TimeOfDay')?.value ?? '';
    const w = document.getElementById(prefix + 'Weather')?.value ?? '';
    const j = {};
    if (t !== '') j.hours = parseFloat(t);
    if (w) j.weather = w;
    return Object.keys(j).length ? j : null;
}

/**
 * Save a world's settings (world.json on the server) and update our copy.
 * `changes`: { gameMode, difficulty, daylightCycle, weather }. Returns the keys
 * that actually changed, so nothing is sent or re-applied for an untouched form.
 */
async function saveWorldSettingsFor(world, changes) {
    const was = (k) => k === 'weatherCycle' ? weatherCycleOf(world) : k === 'jump' ? JSON.stringify(world.jump ?? null) : world[k] ?? WORLD_SETTING_DEFAULTS[k];
    const changed = Object.keys(changes).filter(k => was(k) !== (k === 'jump' ? JSON.stringify(changes[k] ?? null) : changes[k]));
    if (changed.length === 0) return changed;
    Object.assign(world, changes);
    try {
        await fetch(`${SERVER_URL}/api/worlds/${world.id}/settings`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(changes),
        });
    } catch { /* offline */ }
    return changed;
}
const WORLD_SETTING_DEFAULTS = { gameMode: 'SURVIVAL', difficulty: 'NORMAL', daylightCycle: true, weatherCycle: true, pvp: true };
// /settings (engine/Commands.js, run in the owner's game): the running world's
// settings, read and changed as its World Settings screen would — saved with the
// world and put to work at once.
window.__wwWorldSettings = {
    get() {
        const w = activeWorld;
        if (!w || !gameStarted) return null;
        return {
            name: w.name ?? '', gameMode: w.gameMode ?? 'SURVIVAL', difficulty: w.difficulty ?? 'NORMAL',
            daylightCycle: w.daylightCycle !== false, weatherCycle: weatherCycleOf(w), pvp: w.pvp !== false,
        };
    },
    set(key, value) {
        const w = activeWorld;
        if (!w || !gameStarted) return false;
        if (key === 'name') value = cleanWorldName(value);
        else if (!Object.hasOwn(WORLD_SETTING_DEFAULTS, key)) return false;
        if (key === 'name' ? !value : typeof value !== typeof WORLD_SETTING_DEFAULTS[key]) return false;
        saveWorldSettingsFor(w, { [key]: value });          // our copy changes at once; the server's soon after
        if (key === 'gameMode') callWorldJS("setGameMode", { gameMode: value });
        else if (key === 'pvp') callWorldJS("setRules", { pvp: value });
        else if (key === 'daylightCycle' || key === 'weatherCycle') callWorldJS("setAtmosphere", { [key]: value });
        return true;
    },
};
// A command changed a rule of the running world (/pvp), or its host did: the settings screen shows it.
window.addEventListener('ww_rules', (e) => { if (activeWorld && typeof e.detail?.pvp === 'boolean') activeWorld.pvp = e.detail.pvp; });

/**
 * The World tab of the in-game settings, applied to the running world. There
 * is no Apply button: this runs when the settings screen closes (closeSettings).
 */
async function applyWorldSettings() {
    const world = activeWorld;
    if (!world || !gameStarted) return;
    const changes = {
        gameMode:   DOM.settingGameMode?.value ?? 'SURVIVAL',
        difficulty: document.getElementById('settingDifficulty')?.value ?? 'NORMAL',
        ..._readAtmosphereControls('setting'),
    };
    // Its name, as in the world list's World Settings: left empty, it keeps the one it had.
    const typed = cleanWorldName(document.getElementById('settingWorldName')?.value);
    if (typed && typed !== world.name) changes.name = typed;
    // Time of Day and Weather: one-shot jumps, not settings.
    const time = document.getElementById('settingTimeOfDay'), weather = document.getElementById('settingWeather');
    const timeRaw = time?.value ?? '', weatherRaw = weather?.value ?? '';
    if (time) time.value = '';
    if (weather) weather.value = '';
    const changed = await saveWorldSettingsFor(world, changes);
    if (changed.includes('gameMode')) callWorldJS("setGameMode", { gameMode: changes.gameMode });
    if (changed.includes('pvp')) callWorldJS("setRules", { pvp: changes.pvp });
    if (timeRaw !== '' || weatherRaw !== '' || changed.includes('daylightCycle') || changed.includes('weatherCycle')) {
        callWorldJS("setAtmosphere", {
            daylightCycle: changes.daylightCycle,
            weatherCycle: changes.weatherCycle,
            weather: weatherRaw || null,
            hours: timeRaw === '' ? null : parseFloat(timeRaw),
        });
    }
}

// The settings screen shows one section at a time, picked from the list down
// its left side: each .settingsPanel and its .settingsTab share a data-section.
// The section's name and line go over its rows, and the panel on the right
// says what the section is for until a row is pointed at (settingsHelp).
let _settingsSection = 'video';
window.switchSettingsTab = function (section) {
    const was = _settingsSection;
    _settingsSection = section;
    document.querySelectorAll('.settingsPanel[data-section]').forEach(el =>
        el.classList.toggle('hidden', el.dataset.section !== section));
    let tab = null;
    document.querySelectorAll('.settingsTab[data-section]').forEach(el => {
        const on = el.dataset.section === section;
        el.classList.toggle('active', on);
        if (on) tab = el;
    });
    const name = document.getElementById('settingsSectionName');
    const sub  = document.getElementById('settingsSectionSub');
    if (name) name.textContent = tab?.querySelector('.stName')?.textContent ?? '';
    if (sub)  sub.textContent  = tab?.querySelector('.stSub')?.textContent ?? '';
    const scroll = document.querySelector('.settingsScroll');
    if (scroll && was !== section) scroll.scrollTop = 0;
    settingsHelp(tab);
};

// ── What a setting is for ────────────────────────────────────────────────────
// The panel on the right of the settings screen explains the row under the
// pointer or the controller's ring (its data-help), or, on a section's tab,
// the section. With a controller in use it also says what the buttons do there.
let _settingsHelpFor = null;
function settingsHelp(el) {
    if (!el || el === _settingsHelpFor) return;
    _settingsHelpFor = el;
    document.querySelectorAll('#SettingsScreen .settingsRow.helpOn').forEach(r => r.classList.remove('helpOn'));
    const box = document.getElementById('settingsHelp');
    const kicker = document.getElementById('settingsHelpKicker');
    const title = document.getElementById('settingsHelpTitle');
    const text = document.getElementById('settingsHelpText');
    const keys = document.getElementById('settingsHelpKeys');
    if (!box || !title || !text || !keys) return;
    const row = el.classList.contains('settingsRow');
    if (row) el.classList.add('helpOn');
    kicker.textContent = row ? 'About this setting' : 'About this section';
    // A row's name is its label without the line under it.
    const label = row ? el.querySelector('.settingsLabel') : el.querySelector('.stName');
    title.textContent = row ? [...(label?.childNodes ?? [])].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim()
                            : (label?.textContent ?? '');
    text.textContent = el.dataset.help || label?.querySelector('small')?.textContent || '';
    // What the buttons do here.
    keys.textContent = '';
    const line = (parts) => {
        const span = document.createElement('span');
        for (const p of parts) {
            if (typeof p === 'string') span.append(p);
            else { const k = document.createElement('kbd'); k.className = p.pad ? 'pad' : ''; k.textContent = p.k; span.append(k); }
        }
        keys.append(span);
    };
    if (row) {
        if (el.querySelector('.settingsSlider'))      { line([{ k: '◀', pad: 1 }, { k: '▶', pad: 1 }, ' or drag to change']); }
        else if (el.querySelector('.settingsToggle')) { line([{ k: 'A', pad: 1 }, ' or click to turn on or off']); }
        else if (el.querySelector('select'))          { line([{ k: '◀', pad: 1 }, { k: '▶', pad: 1 }, ' or click to choose']); }
        else if (el.querySelector('.menuButton'))     { line([{ k: 'A', pad: 1 }, ' or click to open']); }
        line([{ k: 'B', pad: 1 }, ' back to the sections']);
    } else {
        line([{ k: 'A', pad: 1 }, ' or ', { k: '▶', pad: 1 }, ' to go in']);
        line([{ k: 'LB', pad: 1 }, { k: 'RB', pad: 1 }, ' the other sections']);
    }
    box.classList.remove('changed'); void box.offsetWidth; box.classList.add('changed');
}
document.addEventListener('mouseover', (e) => {
    const el = e.target.closest?.('#SettingsScreen .settingsRow');
    if (el) settingsHelp(el);
});
document.addEventListener('padfocus', (e) => {
    const el = e.target.closest?.('#SettingsScreen .settingsRow, #SettingsScreen .settingsTab');
    if (!el) return;
    // The ring on a section's tab opens that section, as hovering a world card shows it.
    if (el.classList.contains('settingsTab') && el.dataset.section !== _settingsSection) switchSettingsTab(el.dataset.section);
    settingsHelp(el);
});
// A row with an on/off switch is turned on or off by a click anywhere on it, not only on the switch.
document.addEventListener('click', (e) => {
    const row = e.target.closest?.('.settingsRow');
    if (!row || e.target.closest('.settingsToggle, .segGroup, select, input, .menuButton, a')) return;
    const toggle = row.querySelector('.settingsToggle');
    if (toggle && !toggle.classList.contains('cannot')) toggle.querySelector('input')?.click();
});

// ── Segmented choices ────────────────────────────────────────────────────────
// A <select class="seg"> with a handful of options is shown as a row of
// buttons, all of them in view and one click each, instead of a list to open.
// The select stays in the page, hidden, and keeps the value: everything that
// reads or sets it works as before. A click sets it and fires the events a
// real choice would; after code sets a value, syncSegments() moves the
// highlight to match.
function buildSegments() {
    document.querySelectorAll('select.seg').forEach(sel => {
        const group = document.createElement('div');
        group.className = 'segGroup';
        for (const opt of sel.options) {
            const b = document.createElement('div');
            b.className = 'segBtn';
            b.textContent = opt.textContent;
            b.dataset.value = opt.value;
            // A colour is a patch of it; its name is the tooltip.
            if (opt.dataset.swatch) {
                b.classList.add('swatch');
                b.style.setProperty('--swatch', opt.dataset.swatch);
                b.title = opt.textContent;
                b.textContent = '';
            }
            b.addEventListener('click', () => {
                if (sel.value === opt.value) return;
                sel.value = opt.value;
                syncSegments(sel);
                sel.dispatchEvent(new Event('input', { bubbles: true }));
                sel.dispatchEvent(new Event('change', { bubbles: true }));
            });
            group.appendChild(b);
        }
        sel.insertAdjacentElement('afterend', group);
        sel._segGroup = group;
    });
    syncSegments();
}

/** Move each segmented control's highlight to its select's value (all of them, or one). */
function syncSegments(only = null) {
    for (const sel of only ? [only] : document.querySelectorAll('select.seg')) {
        sel._segGroup?.querySelectorAll('.segBtn').forEach(b => b.classList.toggle('on', b.dataset.value === sel.value));
    }
}

/* =========================================================
   WORLD SETTINGS MODAL
========================================================= */

function openWorldSettingsModal() {
    if (!activeWorld) return;
    const nameEl = document.getElementById('worldSettingsName');
    if (nameEl) nameEl.value = activeWorld.name ?? '';
    DOM.worldSettingsGameMode.value = activeWorld.gameMode ?? 'SURVIVAL';
    const diffEl = document.getElementById('worldSettingsDifficulty');
    if (diffEl) diffEl.value = activeWorld.difficulty ?? 'NORMAL';
    _populateAtmosphereControls('worldSettings', activeWorld);
    _worldSettingsPacks = [..._packIds(activeWorld.packs)];
    _worldSettingsPacksWere = _worldSettingsPacks.join('|');
    renderPackPicker(document.getElementById('worldSettingsPacks'), _worldSettingsPacks, { keepMissing: true });
    DOM.worldSettingsModal.classList.remove("hidden");
}

/** A world's name as typed: no control characters, 40 characters at most ('' for none). */
function cleanWorldName(v) {
    return String(v ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40);
}

/** Close the world settings window (from the world list); what it shows is saved as it closes. */
async function closeWorldSettingsModal() {
    DOM.worldSettingsModal.classList.add("hidden");
    if (!activeWorld) return;
    const world = activeWorld;
    // Its name: as a new world's is (40 characters at most); left empty, it keeps the one it had.
    const typed = cleanWorldName(document.getElementById('worldSettingsName')?.value);
    const renamed = !!typed && typed !== world.name;
    await saveWorldSettingsFor(world, {
        ...(renamed ? { name: typed } : {}),
        gameMode:   DOM.worldSettingsGameMode.value,
        difficulty: document.getElementById('worldSettingsDifficulty')?.value ?? 'NORMAL',
        ..._readAtmosphereControls('worldSettings'),
        jump: _readJump('worldSettings'),
    });
    // The GamePacks: a list, so compared as one.
    if (_worldSettingsPacks.join('|') !== _worldSettingsPacksWere) {
        world.packs = [..._worldSettingsPacks];
        try {
            await fetch(`${SERVER_URL}/api/worlds/${world.id}/settings`, {
                method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ packs: world.packs }),
            });
        } catch { /* offline */ }
    }
    // What it says about the world has changed: the large card shows it as it is now (and the list its new name).
    if (activeWorld === world) { _featureShown = null; showFeature(world); }
    if (renamed) refreshWorldList();
}

/* =========================================================
   WORLD LIST
========================================================= */

/** A line of text over the screen for a few seconds (players.js shows it). */
function showNotice(text) { window.dispatchEvent(new CustomEvent('ww_notice', { detail: { text } })); }

async function showWorldList() {
    DOM.titleScreen.classList.add("hidden");
    DOM.titleLogo?.classList.add("hidden");   // hide the big logo behind the world list
    chooseWorld(null);                         // the list, not a world's options
    _worldListShown = null;                    // drawn afresh, whatever was there
    DOM.worldListContainer.innerHTML = '<div class="listNote">Looking for your worlds…</div>';
    DOM.worldListScreen.classList.remove("hidden", "leaving");
    await refreshWorldList();
}

/** Back a step: from a world's options to the list, from the list to the title. */
function worldListBack() {
    if (DOM.worldListScreen.classList.contains('chosen')) chooseWorld(null);
    else backToTitle();
}

// The list is asked for again whenever the screen comes up — however it comes
// up — and while it is up: when the window is come back to, and every few
// seconds (a world copied into the folder, or saved by another window, turns
// up by itself). It is only drawn again when it has changed, so nothing
// flickers and a controller's focus ring stays where it is.
const WORLD_LIST_EVERY = 4000;      // ms
let _worldListShown = null;         // what the list on screen was drawn from, as text
let _worldListAsk = 0;

const worldListUp = () => !gameStarted && !DOM.worldListScreen.classList.contains('hidden');

async function refreshWorldList() {
    const ask = ++_worldListAsk;
    let worlds = null;
    try {
        const res = await fetch(`${SERVER_URL}/api/worlds`, { cache: 'no-store' });
        if (res.ok) worlds = await res.json();
    } catch (e) { console.warn('Server not reachable', e); }
    if (ask !== _worldListAsk) return;                 // a later asking has this in hand
    if (!worlds) { if (_worldListShown === null) renderWorldList([]); return; }    // keep what is shown
    const text = JSON.stringify(worlds);
    if (text === _worldListShown) return;
    _worldListShown = text;
    renderWorldList(worlds);
}

function watchWorldList() {
    let was = worldListUp();
    new MutationObserver(() => {
        const up = worldListUp();
        if (up && !was) refreshWorldList();
        was = up;
    }).observe(DOM.worldListScreen, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('focus', () => { if (worldListUp()) refreshWorldList(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && worldListUp()) refreshWorldList(); });
    setInterval(() => { if (worldListUp() && !document.hidden) refreshWorldList(); }, WORLD_LIST_EVERY);
}

/* =========================================================
   EXPORT AND IMPORT (a world as one .wwworld file)
========================================================= */

const WORLD_FILE_TYPES = [{ description: 'Wonder World world', accept: { 'application/octet-stream': ['.wwworld'] } }];
const _megabytes = (n) => n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`;

/**
 * Export: ask where the file should go, then write the world there. The
 * asking comes first, while the click still counts for something. Where the
 * browser has no such window to offer, the file is handed over as a download
 * — which the desktop app also answers with "save where?".
 */
async function exportWorld(world) {
    const url = `${SERVER_URL}/api/worlds/${world.id}/export`;
    const name = `${String(world.name ?? 'World').replace(/[^A-Za-z0-9 ._-]/g, '').trim() || 'World'}.wwworld`;
    if (window.showSaveFilePicker) {
        let handle = null;
        try { handle = await window.showSaveFilePicker({ suggestedName: name, types: WORLD_FILE_TYPES }); }
        catch (e) { if (e?.name === 'AbortError') return; }           // the player closed the window: nothing to do
        if (handle) {
            try {
                showNotice(`Exporting "${world.name}"…`);
                const res = await fetch(url);
                if (!res.ok || !res.body) throw new Error(`the game answered ${res.status}`);
                await res.body.pipeTo(await handle.createWritable());   // closes the file when all of it is there
                showNotice(`"${world.name}" was exported to ${handle.name}.`);
            } catch (e) {
                console.error('Export failed', e);
                showNotice(`"${world.name}" could not be exported: ${e?.message ?? e}`);
            }
            return;
        }
    }
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
}

/** Import: ask where the world is. A file being chosen is what goes on (`importWorld`). */
async function pickWorldToImport() {
    if (window.showOpenFilePicker) {
        try {
            const [handle] = await window.showOpenFilePicker({ types: WORLD_FILE_TYPES, multiple: false });
            return importWorld(await handle.getFile());
        } catch (e) { if (e?.name === 'AbortError') return; }
    }
    document.getElementById('importWorldFile')?.click();
}

/** The file is looked through first, and only brought in when the player has seen what it is. */
async function importWorld(file) {
    const send = (path) => fetch(`${SERVER_URL}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
    const answer = async (res) => { try { return await res.json(); } catch { return { ok: false, error: `the game answered ${res.status}` }; } };
    showNotice(`Scanning ${file.name}…`);
    let scan;
    try { scan = await answer(await send('/api/worlds/import/scan')); }
    catch (e) { scan = { ok: false, error: String(e?.message ?? e) }; }
    if (!scan.ok) return openMessage('Import World', `${file.name} cannot be imported.\n${scan.error ?? ''}`);
    const w = scan.world;
    openConfirm('Import World',
        `"${w.name}"\n${modeName(w.gameMode)}  ·  ${w.worldType === 'flat' ? 'Flat  ·  ' : ''}Seed ${w.seed}\n` +
        `${scan.chunks.toLocaleString()} saved chunks  ·  ${_megabytes(scan.bytes)}\n\nAdd this world to your worlds?`,
        async () => {
            showNotice(`Importing "${w.name}"…`);
            let done;
            try { done = await answer(await send('/api/worlds/import')); }
            catch (e) { done = { ok: false, error: String(e?.message ?? e) }; }
            if (!done.id) return openMessage('Import World', `The world could not be imported.\n${done.error ?? ''}`);
            showNotice(`"${done.name}" was added to your worlds.`);
            refreshWorldList();
        });
}

/** The confirm popup with nothing to decide: one button. */
function openMessage(title, message) {
    openConfirm(title, message, () => {});
    DOM.confirmPopup.classList.add('messageOnly');
    DOM.confirmYes.textContent = 'OK';
}

// The list is the left third of the screen: a compact card a world. The world
// under the pointer (or a controller's ring) is shown large on the right —
// `_previewId`, kept across the list being drawn again; with none, the world
// played last. Clicking a card chooses it (`chooseWorld`): the list goes, the
// large card swings over to the left, and its options come in on the right.
let _previewId = null;              // the world the large card shows
let _worldsNow = [];                // the list as last drawn
let _featureShown = null;           // what the large card was drawn from, as text

const _thumbUrl = (w) => `${SERVER_URL}/user/worlds/${w.id}/screenshot.jpg?t=${w.lastPlayed ?? 0}`;
const _noThumb = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
/** A picture of the world; a patch of sky and grass where it has none yet. */
function _setThumb(img, world) {
    img.classList.remove('noThumb');
    img.onerror = () => { img.onerror = null; img.src = _noThumb; img.classList.add('noThumb'); };
    img.src = world ? _thumbUrl(world) : _noThumb;
    if (!world) img.classList.add('noThumb');
}

/** "3 hours ago", "yesterday", "12 Nov 2026" … */
function _ago(ms) {
    if (!ms) return 'Never';
    const s = (Date.now() - ms) / 1000;
    if (s < 60) return 'Just now';
    if (s < 3600) { const m = Math.round(s / 60); return `${m} minute${m === 1 ? '' : 's'} ago`; }
    if (s < 86400) { const h = Math.round(s / 3600); return `${h} hour${h === 1 ? '' : 's'} ago`; }
    if (s < 172800) return 'Yesterday';
    if (s < 604800) return `${Math.floor(s / 86400)} days ago`;
    return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
const _when = (ms) => ms ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : '—';

function renderWorldList(worlds) {
    _worldsNow = worlds;
    if (worlds.length === 0) {
        DOM.worldListContainer.innerHTML =
            '<div class="listNote">No worlds yet.<br>Press <strong>New World</strong> to make your first.</div>';
        showFeature(null);
        return;
    }
    DOM.worldListContainer.innerHTML = '';
    if (!worlds.some(w => w.id === _previewId)) _previewId = worlds[0].id;
    for (const world of worlds) {
        const card = document.createElement('div');
        card.className = 'worldCard';
        card.dataset.worldId = world.id;
        const packs = _packIds(world.packs).length;
        card.innerHTML = `
            <img class="worldCardThumb" alt="">
            <div class="worldCardInfo">
                <div class="worldCardName">${escapeHtml(world.name)}</div>
                <div class="worldCardMeta">
                    <span class="mode">${modeName(world.gameMode)}</span>
                    ${world.worldType === 'flat' ? '<span>Flat</span>' : ''}
                    ${packs ? `<span>${packs === 1 ? '1 GamePack' : `${packs} GamePacks`}</span>` : ''}
                </div>
                <div class="worldCardWhen">${escapeHtml(_ago(world.lastPlayed))}</div>
            </div>
        `;
        _setThumb(card.querySelector('img'), world);
        const look = () => previewWorld(world);
        card.addEventListener('mouseenter', look);
        card.addEventListener('padfocus', look);         // a controller's ring (gamepad.js)
        card.addEventListener('click', () => chooseWorld(world));
        DOM.worldListContainer.appendChild(card);
    }
    previewWorld(worlds.find(w => w.id === _previewId), true);
}

/** Show a world large on the right (unless one is chosen: then the chosen one stays). */
function previewWorld(world, force = false) {
    if (!world || (DOM.worldListScreen.classList.contains('chosen') && !force)) return;
    _previewId = world.id;
    for (const c of DOM.worldListContainer.querySelectorAll('.worldCard')) c.classList.toggle('previewing', c.dataset.worldId === world.id);
    if (!DOM.worldListScreen.classList.contains('chosen')) showFeature(world);
}

/** The large card: the world's picture, big, and most of what there is to know about it. */
function showFeature(world) {
    const text = JSON.stringify(world);
    if (text === _featureShown) return;
    _featureShown = text;
    const card = document.getElementById('worldFeature');
    card.classList.toggle('empty', !world);
    _setThumb(document.getElementById('featureThumb'), world);
    const name = document.getElementById('featureName'), tags = document.getElementById('featureTags');
    const facts = document.getElementById('featureFacts'), hint = document.getElementById('featureHint');
    if (!world) {
        name.textContent = 'Your first world is waiting';
        tags.innerHTML = '';
        facts.innerHTML = '<div class="featureEmpty">Press <strong>New World</strong> to make a place of your own — or join a friend\'s game.</div>';
        hint.textContent = '';
        return;
    }
    // Card and button elements are the game's own; everything the world says is put in as text.
    name.textContent = world.name;
    const packIds = _packIds(world.packs);
    const tag = (t, cls = '') => `<span class="tag ${cls}">${escapeHtml(t)}</span>`;
    tags.innerHTML = tag(modeName(world.gameMode), 'mode') + tag(_titleCaseName(world.difficulty ?? 'NORMAL')) +
        (world.worldType === 'flat' ? tag('Flat') : '') + (packIds.length ? tag(packIds.length === 1 ? '1 GamePack' : `${packIds.length} GamePacks`) : '');
    const onOff = (v) => v === false ? 'Off' : 'On';
    const rows = [
        ['Last played', _ago(world.lastPlayed)],
        ['Created', _when(world.created)],
        ['Days played', String(Number.isFinite(world.daysPlayed) ? world.daysPlayed : 0)],
        ['World type', world.worldType === 'flat' ? 'Flat' : 'Normal'],
        ['Weather cycle', onOff(weatherCycleOf(world))],
        ['Daylight cycle', onOff(world.daylightCycle)],
        ['PvP', onOff(world.pvp)],
        ['Seed', String(world.seed ?? '—')],
        ['GamePacks', packIds.length ? packIds.join(', ') : 'None'],
    ];
    facts.innerHTML = rows.map(([k, v]) => `<div class="fact"><span class="factKey">${escapeHtml(k)}</span><span class="factVal">${escapeHtml(v)}</span></div>`).join('');
    hint.textContent = 'Click the world to play it or change it';
}

/**
 * Choose a world (its options come up: the list goes, the large card moves
 * over to the left), or with null go back to the list. The screen's two
 * states are one class, `chosen`; what is put away is made inert, so neither
 * the pointer nor a controller can reach it on its way out.
 */
function chooseWorld(world) {
    const screen = DOM.worldListScreen;
    if (world) {
        activeWorld = world;
        _previewId = world.id;
        showFeature(world);
    }
    screen.classList.toggle('chosen', !!world);
    DOM.worldsSide.inert = !!world;
    DOM.worldsExtra.inert = !!world;
    DOM.worldOptions.inert = !world;
    if (!world) {
        const back = _worldsNow.find(w => w.id === _previewId);
        if (back) previewWorld(back);
    }
}

/** A world's options (the name the rest of the game knows it by). */
function showWorldDetail(world) { chooseWorld(world); }

/* =========================================================
   CREATE WORLD
========================================================= */

// ── Flat worlds (New World → World Type) ─────────────────────────────────────
// Level ground with no terrain generated: either the player's own stack of
// layers with one biome, or biomes by climate, each with its own ground
// (src/scripts/engine/FlatWorld.js). The stacks a player can start from:
const FLAT_PRESETS = {
    classic:  { label: 'Classic',       biome: 'PLAINS', layers: [['GRASS', 1], ['DIRT', 3], ['BEDROCK', 1]] },
    deep:     { label: 'Deep ground',   biome: 'PLAINS', layers: [['GRASS', 1], ['DIRT', 3], ['STONE', 56], ['BEDROCK', 1]] },
    desert:   { label: 'Desert',        biome: 'DESERT', layers: [['SAND', 4], ['SANDSTONE', 8], ['STONE', 16], ['BEDROCK', 1]] },
    snow:     { label: 'Snowfield',     biome: 'SNOWY_PLAINS', layers: [['SNOW', 2], ['SNOW_DIRT', 1], ['DIRT', 3], ['STONE', 16], ['BEDROCK', 1]] },
    quarry:   { label: 'Stone floor',   biome: 'PLAINS', layers: [['STONE', 8], ['BEDROCK', 1]] },
    planks:   { label: "Builder's floor", biome: 'PLAINS', layers: [['WOODEN_PLANKS', 1], ['STONE', 4], ['BEDROCK', 1]] },
};
const FLAT_DEPTHS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 24, 32, 48, 64];
const FLAT_MAX_LAYERS = 16;
let _flatLayers = [];      // [{ block, depth }], top first

/** The blocks a layer can be: every whole block of the loaded packs. */
function _flatBlockChoices() {
    return (mergedGamePackData.blocks ?? [])
        .filter(b => b.id !== 0 && b.name && !b.model)
        .sort((a, b) => a.name.localeCompare(b.name));
}

function _setFlatPreset(key) {
    const p = FLAT_PRESETS[key] ?? FLAT_PRESETS.classic;
    const have = new Set(_flatBlockChoices().map(b => b.name));
    _flatLayers = p.layers.filter(([b]) => have.has(b)).map(([block, depth]) => ({ block, depth }));
    const biome = document.getElementById('newFlatBiome');
    if (biome && [...biome.options].some(o => o.value === p.biome)) biome.value = p.biome;
    _renderFlatLayers();
}

function _renderFlatLayers() {
    const list = document.getElementById('flatLayerList');
    if (!list) return;
    const blocks = _flatBlockChoices();
    list.innerHTML = '';
    _flatLayers.forEach((layer, i) => {
        const row = document.createElement('div');
        row.className = 'layerRow';
        const def = blocks.find(b => b.name === layer.block);
        // Its picture: the block's own texture, or failing that its colour.
        const file = def?.textures?.top ?? def?.texture;
        const tex = file ? `data/textures/blocks/${file}` : (ITEM_TEXTURES[layer.block.toLowerCase()] ?? '');
        const rgb = (def?.topColor ?? def?.color ?? [0.4, 0.4, 0.4]).map(v => Math.round(v * 255)).join(',');
        const depths = FLAT_DEPTHS.includes(layer.depth) ? FLAT_DEPTHS : [...FLAT_DEPTHS, layer.depth].sort((a, b) => a - b);
        row.innerHTML = `
            <span class="layerSwatch" style="background-color:rgb(${rgb});${tex ? `background-image:url('${tex}')` : ''}"></span>
            <select class="settingsSelect layerBlock">${blocks.map(b =>
                `<option value="${b.name}"${b.name === layer.block ? ' selected' : ''}>${_titleCaseName(b.name)}</option>`).join('')}</select>
            <select class="settingsSelect layerDepth">${depths.map(d =>
                `<option value="${d}"${d === layer.depth ? ' selected' : ''}>${d} ${d === 1 ? 'block' : 'blocks'}</option>`).join('')}</select>
            <div class="menuButton small${i === 0 ? ' off' : ''}" data-act="up" title="Move up">&#9650;</div>
            <div class="menuButton small${i === _flatLayers.length - 1 ? ' off' : ''}" data-act="down" title="Move down">&#9660;</div>
            <div class="menuButton small danger${_flatLayers.length === 1 ? ' off' : ''}" data-act="remove" title="Remove">&#10005;</div>`;
        row.querySelector('.layerBlock').addEventListener('change', (e) => { layer.block = e.target.value; _renderFlatLayers(); });
        row.querySelector('.layerDepth').addEventListener('change', (e) => { layer.depth = Number(e.target.value); _renderFlatLayers(); });
        row.addEventListener('click', (e) => {
            const act = e.target.closest('[data-act]')?.dataset.act;
            if (act === 'up' && i > 0) [_flatLayers[i - 1], _flatLayers[i]] = [_flatLayers[i], _flatLayers[i - 1]];
            else if (act === 'down' && i < _flatLayers.length - 1) [_flatLayers[i + 1], _flatLayers[i]] = [_flatLayers[i], _flatLayers[i + 1]];
            else if (act === 'remove' && _flatLayers.length > 1) _flatLayers.splice(i, 1);
            else return;
            _renderFlatLayers();
        });
        list.appendChild(row);
    });
    const total = _flatLayers.reduce((n, l) => n + l.depth, 0);
    const note = document.getElementById('flatLayerNote');
    if (note) note.textContent = `${total} ${total === 1 ? 'block' : 'blocks'} deep, with nothing underneath`;
    document.getElementById('flatAddLayerBtn')?.classList.toggle('cannot', _flatLayers.length >= FLAT_MAX_LAYERS);
}

/** Show the rows that go with the chosen world type and kind of ground. */
function updateFlatForm() {
    const flat = document.getElementById('newWorldType')?.value === 'flat';
    const layers = document.getElementById('newFlatMode')?.value !== 'biomes';
    document.querySelectorAll('#CreateWorldModal .flatRow').forEach(el => {
        el.classList.toggle('hidden', !flat || (el.classList.contains('layersRow') && !layers));
    });
}

/** Fill the form's lists (once the packs are loaded) and put it back to a normal world. */
function resetFlatForm() {
    const preset = document.getElementById('newFlatPreset');
    const biome  = document.getElementById('newFlatBiome');
    if (!preset || !biome) return;
    preset.innerHTML = Object.entries(FLAT_PRESETS).map(([k, p]) => `<option value="${k}">${p.label}</option>`).join('');
    const land = (mergedGamePackData.biomes ?? []).filter(b => b.name && (b.category ?? 'land') === 'land');
    biome.innerHTML = land.sort((a, b) => a.name.localeCompare(b.name))
        .map(b => `<option value="${b.name}">${_titleCaseName(b.name)}</option>`).join('');
    document.getElementById('newWorldType').value = 'normal';
    document.getElementById('newFlatMode').value = 'layers';
    document.getElementById('newFlatDecor').checked = true;
    document.getElementById('newFlatStruct').checked = false;
    _setFlatPreset('classic');
    updateFlatForm();
}

/** What the form says a new Flat world is made of (the server checks it again). */
function readFlatForm() {
    const mode = document.getElementById('newFlatMode').value === 'biomes' ? 'biomes' : 'layers';
    return {
        mode,
        layers: mode === 'layers' ? _flatLayers.map(l => ({ block: l.block, depth: l.depth })) : [],
        biome: mode === 'layers' ? document.getElementById('newFlatBiome').value : null,
        decorations: document.getElementById('newFlatDecor').checked,
        structures: document.getElementById('newFlatStruct').checked,
    };
}

function showCreateWorldModal() {
    DOM.newWorldName.value = '';
    DOM.newWorldSeed.value = '';
    DOM.newWorldGameMode.value = 'SURVIVAL';
    resetFlatForm();
    syncSegments();
    _newWorldPacks = [];
    renderPackPicker(document.getElementById('newWorldPacks'), _newWorldPacks);
    DOM.createWorldModal.classList.remove("hidden");
    DOM.newWorldName.focus();
}

async function createWorld() {
    const name       = DOM.newWorldName.value.trim() || 'New World';
    const seedRaw    = DOM.newWorldSeed.value.trim();
    const seed       = seedRaw !== '' ? (parseInt(seedRaw, 10) || hashString(seedRaw)) : undefined;
    const gameMode   = DOM.newWorldGameMode.value || 'SURVIVAL';
    const difficulty = document.getElementById('newWorldDifficulty')?.value || 'NORMAL';
    const flat       = document.getElementById('newWorldType')?.value === 'flat';

    try {
        const res = await fetch(`${SERVER_URL}/api/worlds`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, seed, gameMode, difficulty,
                                   ...(flat ? { worldType: 'flat', flat: readFlatForm() } : {}),
                                   ...(_newWorldPacks.length ? { packs: [..._newWorldPacks] } : {}) }),
        });
        if (!res.ok) throw new Error('Server error');
        const newWorld = await res.json();
        DOM.createWorldModal.classList.add("hidden");
        startWorld(newWorld);
    } catch (e) {
        console.error('Failed to create world:', e);
        alert('Could not create world — is the server running?');
    }
}

/* =========================================================
   GAME STARTUP
========================================================= */

/**
 * Play a world: its GamePacks laid down first (GAMEPACKS, below) — which may
 * ask the player something, or download them — and then the world.
 */
function startWorld(world) {
    const P = window.__wwPacks;
    // A guest of an online game took the host's packs on at the door (players.js: joinOnline).
    if (!P || (world.online && world.id === 'online') || (!_packIds(world.packs).length && !P.active)) return _startWorldNow(world);
    const ask = ++_packsAsk;
    preparePacks(world).then((ok) => { if (ok && ask === _packsAsk) _startWorldNow(world); });
}

function _startWorldNow(world) {
    stopMenuWorld();
    activeWorld = world;
    _structSyncPins();              // the structure posts' pinned outlines in this world (STRUCTURES)
    gameStarted = true;
    paused      = false;
    _menuOpen   = false;
    _dead       = false;
    _chest      = null;
    // Reset the frame clock so the first gameLoop() of this world starts fresh.
    // Otherwise the leftover timestamp from a previous world makes the first dt
    // compute as NaN (undefined - oldTimestamp), which corrupts player physics
    // into NaN positions and stalls chunk generation until a page refresh.
    _lastFrameTime = 0;
    _nextFrameAt = 0;

    DOM.worldListScreen.classList.add("hidden");
    DOM.titleScreen.classList.add("hidden");

    // The GamePacks it is played with, over the bar.
    const packNames = (window.__wwPacks?.active?.packs ?? []).map(p => p.info.name);
    DOM.packName.style.display = packNames.length ? "block" : "none";
    DOM.packName.classList.toggle('hidden', !packNames.length);
    DOM.loadingBar.style.width = "0%";
    DOM.loadingText.textContent = "Loading World...";
    DOM.packName.textContent = packNames.length ? `GamePacks: ${packNames.join(', ')}` : '';
    // The logo waits with the loading card (the world list had put it away).
    DOM.titleLogo.classList.remove("hidden");
    DOM.logo.classList.add("Loading");
    DOM.loadingContainer.classList.remove("hidden");

    callWorldJS("startWorldLoad", {
        gamepackData: mergedGamePackData,
        worldId:   world.id,
        worldName: world.name ?? '',
        worldSeed: world.seed,
        playerPos: world.playerPos ?? { x: 0, y: 100, z: 0 },
        gameMode:  world.gameMode  ?? 'SURVIVAL',
        // Hidden world setting — not on any settings screen. Lives in the
        // world's world.json; new worlds get TERRAIN_STYLE from server/server.js.
        // A world with no value predates the setting and was built blocky.
        terrainStyle: world.terrainStyle ?? 'blocky',
        // Hidden too: the gentle-ground radius (world.json gentleRadius, 0 … 10;
        // none: 4). How gentle a smooth world's slopes are; 0 loads it blocky.
        gentle: world.gentleRadius,
        // The generator the world was made with (server.js WORLD_GEN); worlds
        // from before the field keep the old one (workers/legacy/).
        worldGen: world.worldGen ?? 1,
        // A Flat world's settings (what it is made of), or null for a normal one.
        flat: world.worldType === 'flat' ? (world.flat ?? {}) : null,
        // Not this player's world (a further pane, a guest from the network):
        // their place in it is kept under their own name.
        // … found by who they are (the code kept with their name), and, for one kept before that, by the name.
        guest: isGuest() || _onlineGuest, stateKey: isGuest() ? guestStateKey() : '', stateKeyOld: isGuest() ? guestStateKeyOld() : '',
        // Whether players can hurt each other (World Settings → PvP).
        pvp: world.pvp !== false,
        // An online game (src/scripts/Online.js holds its room): the session, and for a guest the world itself, come through it.
        online: !!world.online,
        workers: PANE > 0 ? Math.max(2, Math.floor(((navigator.hardwareConcurrency || 4) - 1) / (parseInt(PARAMS.get('of')) || 2))) : 0,
        // World Settings → Daylight Cycle and Weather Cycle (and, from before it, `weather`: a type held),
        // and the time and weather asked for in the list of worlds, made as it starts (and then forgotten).
        daylightCycle: world.daylightCycle !== false,
        weatherCycle: typeof world.weatherCycle === 'boolean' ? world.weatherCycle : null,
        weather: world.weather ?? 'dynamic',
        jump: world.jump ?? null,
    });
    if (world.jump && !isGuest() && !_onlineGuest) saveWorldSettingsFor(world, { jump: null });

    startLoadingTextRotation();
    const quit = document.getElementById('pauseQuitBtn');
    if (quit) quit.textContent = isGuest() || _onlineGuest ? 'Leave Game' : 'Save & Quit';
    // Someone else's world: its settings are not this player's to change (game.css hides them).
    document.body.classList.toggle('isGuest', isGuest() || _onlineGuest);

    // Start ticking now so terrain generates/meshes *behind* the loading screen.
    // We reveal the world from ww_loadProgress once enough chunks have rendered;
    // the fallback timer guarantees we never hang on the loading screen.
    _loadingActive = true;
    clearTimeout(_loadFallbackTimer);
    _loadFallbackTimer = setTimeout(finishGameStartup, 30000);
    startLoop();
}

// Called repeatedly from world.js (ww_loadProgress) while the loading screen is up.
window.addEventListener('ww_loadProgress', (e) => {
    if (!_loadingActive) return;
    const progress = e.detail?.progress ?? 0;
    if (DOM.loadingBar) DOM.loadingBar.style.width = `${Math.round(progress * 100)}%`;
    if (e.detail?.ready) finishGameStartup();
});

function finishGameStartup() {
    if (!_loadingActive) return;   // guard against the fallback + ready both firing
    _loadingActive = false;
    window.__wwSound?.stopMusic();
    clearTimeout(_loadFallbackTimer);

    if (DOM.loadingBar) DOM.loadingBar.style.width = "100%";
    stopLoadingTextRotation();
    DOM.loadingContainer.classList.add("hidden");
    DOM.gameScreen.classList.remove("hidden");
    DOM.titleLogo.classList.add("hidden");
    setTimeout(requestGameLock, 10);
    initializeHotbar();
    // gameLoop is already running (started in startWorld via startLoop()).
}

/* =========================================================
   ASSET APPLICATION
========================================================= */

function applyLoadedAssets() {
    if (textures.logo) {
        DOM.logo.src = textures.logo;
        DOM.pauseLogo.src = textures.logo;
    }
}

/* =========================================================
   HOTBAR
========================================================= */

function initializeHotbar() {
    updateHotbarSelection(0);
    refreshHotbarUI();
}

function updateHotbarSelection(slot) {
    document.querySelectorAll('.hotbarSlot[data-slot]').forEach(el => {
        el.classList.toggle('selected', parseInt(el.dataset.slot) === slot);
    });
}

const ITEM_TEXTURES = {
    // Block-derived items — use block face textures
    grass:        'data/textures/blocks/Grass.png',
    dirt:         'data/textures/blocks/Dirt.png',
    stone:        'data/textures/blocks/Stone.png',
    sand:         'data/textures/blocks/Sand.png',
    gravel:       'data/textures/blocks/gravel.png',
    wood_log:     'data/textures/blocks/Log_Side.png',
    leaves:       'data/textures/blocks/leaves.png',
    sandstone:    'data/textures/blocks/Sandstone.png',
    // … and the blocks those come out of, as themselves (the creative inventory lists them).
    // (Coal, raw iron and gold, and a ball of clay are pictures of their own: data/textures/items.)
    clay:         'data/textures/blocks/Clay.png',
    coal_ore:     'data/textures/blocks/Coal_Ore.png',
    iron_ore:     'data/textures/blocks/Iron_Ore.png',
    gold_ore:     'data/textures/blocks/Gold_Ore.png',
    granite:      'data/textures/blocks/Granite.png',
    diorite:      'data/textures/blocks/Diorite.png',
    bedrock:      'data/textures/blocks/Bedrock.png',
    ice:          'data/textures/blocks/Ice.png',
    snow:         'data/textures/blocks/snow.png',
    snow_dirt:    'data/textures/blocks/SnowDirt.png',
    water:        'data/textures/blocks/Water.png',
};

function itemTextureSrc(itemId) {
    if (!itemId) return '';
    const src = _itemIcons[itemId] || _blockColorIcons[itemId] || ITEM_TEXTURES[itemId] || `data/textures/items/${itemId}.png`;
    // A GamePack in use may stand in for the file (src/scripts/engine/Assets.js).
    return window.__wwAsset ? window.__wwAsset(src) : src;
}
window._itemTextureSrc = itemTextureSrc;

// Items can name their own icon ("icon" in the item JSON): it wins over
// everything below. A block that names its texture ("texture" / "textures")
// shows that; other coloured blocks (ids ≥ 25) have no PNG, so get a swatch
// icon from their colour to show up in the hotbar / inventory / creative grid.
const _itemIcons = {};
const _blockColorIcons = {};
function _buildBlockColorIcons() {
    for (const it of (mergedGamePackData.items ?? [])) if (it.icon) _itemIcons[it.id] = it.icon;
    for (const def of (mergedGamePackData.blocks ?? [])) {
        const tex = def.texture ?? def.textures?.side ?? def.textures?.top;
        if (tex) { _blockColorIcons[def.name.toLowerCase()] = `data/textures/blocks/${tex}`; continue; }
        if ((def.id ?? 0) < 25 || !def.color) continue;
        _blockColorIcons[def.name.toLowerCase()] = _makeColorSwatch(def.color);
    }
}
/**
 * The blocks that are not cubes — a slab, a stair, a chair — are shown as they
 * stand, not as their texture (scripts/BlockIcons.js draws them, from the same
 * boxes the game does). They come a moment after the rest: the textures they
 * are drawn from have to load.
 */
// `only`: just these blocks (lower-cased names) — those a world's GamePacks change. The game's own
// pictures are kept (_shapeIconsBase) for when the packs are let go of.
const _shapeIconsBase = {};
let _iconsGen = 0;
function _buildShapeIcons(again = true, only = null) {
    if (!window.__wwBlockIcons) { if (again) setTimeout(() => _buildShapeIcons(false, only), 800); return; }
    const gen = _iconsGen;
    window.__wwBlockIcons(mergedGamePackData.blocks ?? [], only).then((icons) => {
        if (!only) Object.assign(_shapeIconsBase, icons);
        if (gen !== _iconsGen) return;          // the packs in use have changed meanwhile
        for (const [id, url] of Object.entries(icons)) if (!mergedGamePackData.items?.find(it => it.id === id)?.icon) _itemIcons[id] = url;
        refreshHotbarUI();
    }).catch(() => { /* their textures will do */ });
}

function _makeColorSwatch([r, g, b]) {
    const c = document.createElement('canvas');
    c.width = c.height = 16;
    const ctx = c.getContext('2d');
    ctx.fillStyle = `rgb(${(r*255)|0},${(g*255)|0},${(b*255)|0})`;
    ctx.fillRect(0, 0, 16, 16);
    ctx.strokeStyle = 'rgba(0,0,0,0.4)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, 14, 14);
    return c.toDataURL();
}

function refreshHotbarUI() {
    const inv = window.me.inventory;
    if (!inv) return;
    document.querySelectorAll('.hotbarSlot[data-slot]').forEach(el => {
        const i    = parseInt(el.dataset.slot);
        const slot = inv.hotbar?.[i];
        const img  = el.querySelector('img');
        if (img) {
            img.src   = slot ? itemTextureSrc(slot.itemId) : '';
            img.style.display = slot ? 'block' : 'none';
        }
        _setSlotCount(el, slot);
        el.title = slot ? `${slot.itemId} ×${slot.count}` : '';
    });
    // Offhand slot
    const offEl = document.querySelector('.hotbarSlot.offhand');
    if (offEl) {
        const offImg = offEl.querySelector('img');
        const offItem = inv.offhand;
        if (offImg) {
            offImg.src = offItem ? itemTextureSrc(offItem.itemId) : '';
            offImg.style.display = offItem ? 'block' : 'none';
        }
        _setSlotCount(offEl, offItem);
        offEl.title = offItem ? offItem.itemId.replace(/_/g, ' ') : '';
    }
}

// Show the stack count in a hotbar slot (hidden for empty slots or single items).
function _setSlotCount(el, slot) {
    let countEl = el.querySelector('.hotbarCount');
    if (!countEl) {
        countEl = document.createElement('span');
        countEl.className = 'hotbarCount';
        el.appendChild(countEl);
    }
    const n = slot?.count ?? 0;
    if (n > 1) {
        countEl.textContent = String(n);
        countEl.style.display = 'block';
    } else {
        countEl.style.display = 'none';
    }
}

/* =========================================================
   SCREENSHOTS
   Taken in world.js (F2) and kept by the server, in user/screenshots/ under
   the data folder. The desktop app opens that folder; a browser is told where
   it is.
========================================================= */

async function openScreenshotsFolder() {
    try {
        const res = await fetch(`${SERVER_URL}/api/screenshots/open`, { method: 'POST' });
        if (res.ok) return;
        const r = await res.json().catch(() => ({}));
        showNotice(r.dir ? `Screenshots are kept in ${r.dir}` : 'The screenshots folder could not be opened.');
    } catch { showNotice('The screenshots folder could not be opened.'); }
}

/* =========================================================
   INTERACTIVE BLOCK UI (crafting, oven, smelter, etc.)
========================================================= */

let _activeStation = null;
let _selectedRecipeId = null;

function openInteractivePanel({ interactType, x, y, z }) {
    // A chest is not a place to make things: it is somewhere to put them (below).
    if (interactType === 'chest') return openChest(x, y, z);
    // … nor is a structure post (STRUCTURES).
    if (interactType === 'structure') return openStructurePost(x, y, z);
    if (_menuOpen) return;
    _activeStation = interactType;
    _selectedRecipeId = null;

    DOM.interactivePanelTitle.textContent = {
        hand: 'Hand Crafting', crafting: 'Crafting Table', oven: 'Oven',
        smelter: 'Smelter', anvil: 'Anvil',
    }[interactType] ?? interactType;

    populateRecipeList(interactType);
    DOM.interactivePanel.classList.remove("hidden");
    _menuOpen = true;   // set before releasing the pointer so pointerlockchange won't pause
    if (document.pointerLockElement) document.exitPointerLock();
}

function closeInteractivePanel(lock = true) {
    DOM.interactivePanel.classList.add("hidden");
    _activeStation = null;
    _menuOpen = false;
    if (lock) requestGameLock();
}

/* =========================================================
   CHESTS
   A chest holds things: twenty-seven slots, kept with the world (world.js has
   them — `window.__wwChests` — and, with other players in the world, keeps
   them the same for everyone). It is shown as part of the inventory screen, so
   everything a slot does there — pick up, put down, take half — it does here.
========================================================= */

let _chest = null;        // the chest that is open: { x, y, z, slots: [{ itemId, count } | null × 27] }
let _chestAsk = 0;

async function openChest(x, y, z) {
    if (_menuOpen || !window.__wwChests) return;
    // In someone else's world its contents are asked of the host, which takes a moment.
    const ask = ++_chestAsk;
    const slots = await window.__wwChests.open(x, y, z);
    if (ask !== _chestAsk || !gameStarted || _menuOpen || paused) return;
    if (!slots) { showNotice('The chest would not open.'); return; }
    _chest = { x, y, z, slots };
    window.__wwChests.opened?.(x, y, z);
    openInventory();
}

/** What is in the open chest was changed here: world.js keeps it, and tells the others. */
function _chestTouched() {
    if (_chest) window.__wwChests?.changed(_chest.x, _chest.y, _chest.z);
}

/** Put a stack into the open chest: onto stacks of the same thing, then into empty slots. Returns what did not fit. */
function _chestAdd(itemId, count) {
    const max = window.me?.inventory?._maxStack?.(itemId) ?? 64;
    for (const s of _chest.slots) {
        if (count <= 0) break;
        if (s?.itemId !== itemId || s.count >= max) continue;
        const n = Math.min(max - s.count, count);
        s.count += n; count -= n;
    }
    for (let i = 0; i < _chest.slots.length && count > 0; i++) {
        if (_chest.slots[i]) continue;
        const n = Math.min(max, count);
        _chest.slots[i] = { itemId, count: n }; count -= n;
    }
    return count;
}

// The chest was changed by someone else, or is gone (broken): show it as it is now.
window.addEventListener('ww_chestChanged', (e) => {
    if (!_chest || e.detail?.key !== `${_chest.x},${_chest.y},${_chest.z}`) return;
    if (!e.detail.slots) { closeInventory(); return; }
    _chest.slots = e.detail.slots;
    _renderInventory();
});

/* =========================================================
   THE MAP
========================================================= */
/* =========================================================
   STRUCTURES
   The structure post (block STRUCTURE_POST): a box of the world, measured
   from the post, copied and saved as a .wwstruct file, and a structure —
   copied, or loaded from a file — built into the world (world.js:
   *Structures*, window.__wwStructure; engine/StructureFile.js: the file). The
   box is outlined in the world while the screen is up. What was set at a post
   is kept with the player's settings, by world and place (the last 64 posts),
   so it is there the next time; a new post starts from the last one used.
   ========================================================= */

const STRUCT_FILE_TYPES = [{ description: 'Wonder World structure', accept: { 'application/octet-stream': ['.wwstruct'] } }];
const STRUCT_FILE_MOST = 64 * 1024 * 1024;     // StructureFile's STRUCT_FILE_BYTES
const STRUCT_FIELDS = { ox: 'structOx', oy: 'structOy', oz: 'structOz', w: 'structW', h: 'structH', d: 'structD' };
const STRUCT_DEFAULT = { ox: 1, oy: 0, oz: 1, w: 8, h: 8, d: 8, air: true, join: true, name: '', mode: 'save', pin: false };
const STRUCT_POSTS_KEPT = 64;
const STRUCT_MODE_NOTE = {
    save: 'Save mode: set the box below (it is outlined in the world), then copy what is in it, or save it as a file to keep or share.',
    build: 'Build mode: load a structure from a file (or copy one in Save mode), and it is built with its corner at the box\'s corner.',
};
let _structPost = null;            // { x, y, z }: the post whose screen is up
let _structTimer = null;
let _structMode = 'save';          // 'save' (the box: copy, save to a file) or 'build' (the structure held: load, build)
// The picture (StructurePreview.js): what it last showed, and when the box was last looked at.
let _structShown = '', _structBoxAt = 0;

const _structPostKey = (p) => `${activeWorld?.id ?? 'world'}@${p.x},${p.y},${p.z}`;
const _structInt = (v, fallback) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : fallback; };

/** What the screen says now: { ox, oy, oz, w, h, d, air, join, name, mode, pin }. Any whole number: no limits here (world.js says what is too far). */
function _structRead() {
    const v = {};
    for (const [k, id] of Object.entries(STRUCT_FIELDS)) {
        const n = _structInt(document.getElementById(id)?.value, STRUCT_DEFAULT[k]);
        v[k] = (k === 'w' || k === 'h' || k === 'd') ? Math.max(1, n) : n;
    }
    v.air = !!document.getElementById('structAir')?.checked;
    v.join = !!document.getElementById('structJoin')?.checked;
    v.pin = !!document.getElementById('structPin')?.checked;
    v.name = (document.getElementById('structName')?.value ?? '').trim().slice(0, 48);
    v.mode = _structMode;
    return v;
}

function _structWrite(v) {
    for (const [k, id] of Object.entries(STRUCT_FIELDS)) {
        const el = document.getElementById(id);
        if (el && Number.isFinite(Number(v[k]))) el.value = String(Math.round(Number(v[k])));
    }
    for (const [key, id] of [['air', 'structAir'], ['join', 'structJoin'], ['pin', 'structPin']]) {
        const el = document.getElementById(id);
        if (el && typeof v[key] === 'boolean') el.checked = v[key];
    }
    const name = document.getElementById('structName');
    if (name && typeof v.name === 'string') name.value = v.name;
    if (v.mode === 'save' || v.mode === 'build') _structSetMode(v.mode, false);
}

/** The box the screen describes, in the world: Save mode's, or — in Build mode — the structure held's size at the corner. */
function _structBox(v = _structRead()) {
    const p = _structPost;
    if (!p) return null;
    const held = _structMode === 'build' ? window.__wwStructure?.held() : null;
    const [w, h, d] = held ? held.size : [v.w, v.h, v.d];
    return { x0: p.x + v.ox, y0: p.y + v.oy, z0: p.z + v.oz, w, h, d };
}

/** Say something under the buttons. `auto`: a problem the screen found itself, said again or cleared as things change. */
function _structSay(text, bad = false, auto = false) {
    const el = document.getElementById('structStatus');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('bad', !!bad);
    el.dataset.auto = auto && text ? '1' : '';
}

const _structSize = (s) => `${s[0]} × ${s[1]} × ${s[2]}`;
function _structAbout(info) {
    if (!info) return '';
    const unknown = info.unknown?.length ? `  ·  ${info.unknown.length} kind${info.unknown.length === 1 ? '' : 's'} of block not in this game (left out): ${info.unknown.slice(0, 4).join(', ')}${info.unknown.length > 4 ? '…' : ''}` : '';
    return `"${info.name || 'Structure'}"  ·  ${_structSize(info.size)}  ·  ${info.blocks.toLocaleString()} blocks${unknown}`;
}

/** Save or Build. */
function _structSetMode(mode, refresh = true) {
    _structMode = mode === 'build' ? 'build' : 'save';
    const screen = document.getElementById('StructureScreen');
    if (screen) screen.dataset.mode = _structMode;
    document.getElementById('structModeSave')?.classList.toggle('chosen', _structMode === 'save');
    document.getElementById('structModeBuild')?.classList.toggle('chosen', _structMode === 'build');
    const note = document.getElementById('structModeNote');
    if (note) note.textContent = STRUCT_MODE_NOTE[_structMode];
    if (refresh && _structPost) { _structShown = ''; _structSay(''); _structRefresh(); }
}

/** Kept with the settings, by world and place, and as where a new post starts. */
function _structRemember() {
    if (!_structPost || !_settings) return;
    const v = _structRead();
    const box = _structOutlineBox();
    if (box) v.pinBox = box;
    const posts = { ...(_settings.structurePosts ?? {}) };
    const key = _structPostKey(_structPost);
    delete posts[key];
    posts[key] = v;
    const keys = Object.keys(posts);
    for (let i = 0; i < keys.length - STRUCT_POSTS_KEPT; i++) delete posts[keys[i]];
    const { pin, pinBox, ...last } = v;
    saveSettings({ ..._settings, structurePosts: posts, structureLast: last });
    _structSyncPins(posts);
}

/** The pinned boxes of this world's posts, outlined in it (world.js: __wwStructure.pins). */
function _structSyncPins(posts = _settings?.structurePosts) {
    const S = window.__wwStructure;
    if (!S?.pins) return;
    const pre = `${activeWorld?.id ?? 'world'}@`, list = [];
    for (const [key, v] of Object.entries(posts ?? {})) {
        if (!key.startsWith(pre) || !v?.pin || !v.pinBox) continue;
        const post = key.slice(pre.length).split(',').map(Number);
        if (post.length === 3 && post.every(Number.isInteger)) list.push({ post, box: v.pinBox });
    }
    S.pins(list);
}

/**
 * Where the structure held would be joined on (Join at a connector): one of its
 * connectors on one in the world, the pair that moves it least from the box —
 * { at: [x, y, z] its low corner, on: [x, y, z] the world's connector } — or null.
 */
function _structJoin() {
    const S = window.__wwStructure;
    if (!S || !_structPost || _structMode !== 'build' || !document.getElementById('structJoin')?.checked || !S.held()) return null;
    const mine = S.heldConnectors?.() ?? [];
    if (!mine.length) return null;
    const b = _structBox();
    const near = S.connectorsNear(b.x0 + b.w / 2, b.y0 + b.h / 2, b.z0 + b.d / 2, 40);
    let best = null, bd = Infinity;
    for (const w of near) for (const c of mine) {
        const at = [w[0] - c[0], w[1] - c[1], w[2] - c[2]];
        const d = (at[0] - b.x0) ** 2 + (at[1] - b.y0) ** 2 + (at[2] - b.z0) ** 2;
        if (d < bd) { bd = d; best = { at, on: w }; }
    }
    return best;
}

/** The box outlined: the box, or where the structure held will be built. */
function _structOutlineBox() {
    const held = window.__wwStructure?.held(), join = _structJoin();
    return join && held ? { x0: join.at[0], y0: join.at[1], z0: join.at[2], w: held.size[0], h: held.size[1], d: held.size[2] } : _structBox();
}

const _xyz = (x, y, z) => `<b>${x}</b>, <b>${y}</b>, <b>${z}</b>`;

/** Four times a second while the screen is up: the outline, what is held, what each button would do, how far a build has got. */
function _structRefresh() {
    const S = window.__wwStructure;
    if (!_structPost || !S) return;
    const held = S.held(), join = _structJoin();
    const box = _structOutlineBox();
    S.show(box);
    const p = _structPost;
    const at = document.getElementById('structPostAt');
    if (at) at.textContent = `Post at ${p.x}, ${p.y}, ${p.z}`;
    const heldEl = document.getElementById('structHeld');
    if (heldEl) heldEl.textContent = held ? `Holding ${_structAbout(held)}${join ? `  ·  joins at the connector at ${join.on.join(', ')}` : ''}` : 'Holding nothing yet: load a file, or copy a box in Save mode.';
    const sizeEl = document.getElementById('structHeldSize');
    if (sizeEl) sizeEl.textContent = held ? `${_structSize(held.size)}  (X × Y × Z)` : '—';
    // Where it is in the world, and whether it may be copied or built from here.
    const problem = box ? S.boxProblem?.(box) ?? '' : '';
    const where = document.getElementById('structWhere');
    if (where && box) {
        where.innerHTML = `In the world: from ${_xyz(box.x0, box.y0, box.z0)} to ${_xyz(box.x0 + box.w - 1, box.y0 + box.h - 1, box.z0 + box.d - 1)}`
            + `  ·  ${(box.w * box.h * box.d).toLocaleString()} blocks`;
    }
    const why = S.mayBuild();
    const copy = document.getElementById('structCopyBtn'), save = document.getElementById('structSaveBtn'), build = document.getElementById('structBuildBtn');
    for (const b of [copy, save]) { b?.classList.toggle('off', !!problem); if (b) b.title = problem; }
    const buildWhy = !held ? 'Load a file, or copy a box in Save mode, first.' : why || problem;
    build?.classList.toggle('off', !!buildWhy);
    if (build) build.title = buildWhy;
    const going = S.building();
    if (going) _structSay(`Building… ${Math.round(going.done * 100)}%`);
    else {
        const st = document.getElementById('structStatus');
        const shown = problem || (_structMode === 'build' && held && why ? why : '');
        if (st && (st.dataset.auto === '1' || !st.textContent)) _structSay(shown, !!shown, true);
    }
    _structPicture();
}

/**
 * The structure's picture: what is in the box (Save mode), or the structure
 * held (Build mode) — drawn again when that changes (what is in the box is
 * looked at again every two seconds, and when the box is moved).
 */
function _structPicture(force = false) {
    const S = window.__wwStructure, P = window.__wwStructPreview;
    if (!_structPost || !S || !P) return;
    const held = S.held();
    const title = document.getElementById('structViewTitle');
    const note = document.getElementById('structPreviewNote');
    if (_structMode === 'build' && !held) {
        if (_structShown !== 'none') { _structShown = 'none'; P.show(null); }
        if (title) title.textContent = 'The structure to build';
        if (note) note.textContent = 'Nothing held yet: Load File… on the left, or copy a box in Save mode.';
        return;
    }
    const view = _structMode === 'build' ? 'held' : 'box';
    const now = performance.now();
    const key = view === 'held' ? `held:${held.name}:${held.size}:${held.blocks}` : `box:${JSON.stringify(_structBox())}`;
    if (!force && key === _structShown && (view === 'held' || now - _structBoxAt < 2000)) return;
    // (A box being moved is copied at most every 300 ms: the screen's own timer catches the last of it.)
    if (!force && view === 'box' && key !== _structShown && now - _structBoxAt < 300) return;
    _structShown = key;
    _structBoxAt = now;
    const data = S.preview(view === 'held' ? 'held' : _structBox());
    const shown = P.show(data);
    if (title) title.textContent = view === 'held' ? `"${held.name || 'Structure'}"  ·  ${_structSize(held.size)}` : `In the box  ·  ${_structSize(data?.size ?? [0, 0, 0])}`;
    if (note) {
        note.textContent = data?.error ? data.error
            : !shown ? ''
            : shown.quads === 0 ? (view === 'held' ? 'It is all air.' : 'The box is empty: only air in it.')
            : shown.cut ? 'Too big to show all of it.' : 'Drag to turn it; the wheel brings it closer.';
    }
}

function openStructurePost(x, y, z) {
    const screen = document.getElementById('StructureScreen');
    if (!screen || !gameStarted || _dead || _menuOpen) return;
    _structPost = { x, y, z };
    const kept = _settings?.structurePosts?.[_structPostKey(_structPost)];
    _structWrite({ ...STRUCT_DEFAULT, ...(_settings?.structureLast ?? {}), ...(kept ?? {}), ...(kept ? {} : { name: '', pin: false }) });
    _menuOpen = true;               // before the pointer is let go, so that is not a pause
    if (document.pointerLockElement) document.exitPointerLock();
    screen.classList.remove('hidden');
    _structSay('');
    _structShown = '';
    _structRefresh();
    _structTimer = setInterval(_structRefresh, 250);
}

function closeStructurePost(lock = true) {
    _structRemember();
    document.getElementById('StructureScreen')?.classList.add('hidden');
    clearInterval(_structTimer);
    _structTimer = null;
    window.__wwStructure?.show(null);
    window.__wwStructPreview?.stop();
    _structShown = '';
    _structPost = null;
    _menuOpen = false;
    if (lock) requestGameLock();
}

function structCopy() {
    const v = _structRead();
    const r = window.__wwStructure?.copy(_structBox(v), v.name || 'Structure', [v.ox, v.oy, v.oz]);
    if (!r?.ok) { _structSay(r?.error ?? 'It could not be copied.', true); return null; }
    _structSay(`Copied ${_structAbout(r.info)}. Switch to Build mode to build it.`);
    return r;
}

/** Copy the box afresh and save it: ask where first (while the click still counts), else hand it over as a download. */
async function structSave() {
    const v = _structRead();
    const problem = window.__wwStructure?.boxProblem?.(_structBox(v));
    if (problem) { _structSay(problem, true); return; }
    const fileName = `${(v.name || 'Structure').replace(/[^A-Za-z0-9 ._-]/g, '').trim() || 'Structure'}.wwstruct`;
    let handle = null;
    if (window.showSaveFilePicker) {
        try { handle = await window.showSaveFilePicker({ suggestedName: fileName, types: STRUCT_FILE_TYPES }); }
        catch (e) { if (e?.name === 'AbortError') return; }      // the player closed the window
    }
    if (!structCopy()) return;
    const bytes = await window.__wwStructure.file(_updateStatus?.currentVersion);
    if (!bytes) return;
    try {
        if (handle) {
            const out = await handle.createWritable();
            await out.write(bytes);
            await out.close();
            _structSay(`Saved to ${handle.name}.`);
        } else {
            const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
            const a = document.createElement('a');
            a.href = url; a.download = fileName;
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 30000);
            _structSay(`Saved as ${fileName} (in your downloads).`);
        }
    } catch (e) {
        _structSay(`It could not be saved: ${e?.message ?? e}`, true);
    }
}

async function structLoadFile(file) {
    if (!file) return;
    if (file.size > STRUCT_FILE_MOST) { _structSay(`${file.name} is larger than any structure can be.`, true); return; }
    _structSay(`Reading ${file.name}…`);
    const r = await window.__wwStructure?.load(new Uint8Array(await file.arrayBuffer()));
    if (!r?.ok) { _structSay(`${file.name} cannot be used: ${r?.error ?? ''}`, true); return; }
    // The corner goes where it was from the post that copied it, and the box takes its size.
    const [w, h, d] = r.info.size, [ox, oy, oz] = r.info.offset;
    _structWrite({ ox, oy, oz, w, h, d, name: r.info.name });
    _structSetMode('build', false);
    _structSay(`Loaded ${_structAbout(r.info)}. Build Here puts it at the corner.`);
    _structShown = '';
    _structRefresh();
}

async function structLoad() {
    if (window.showOpenFilePicker) {
        try {
            const [handle] = await window.showOpenFilePicker({ types: STRUCT_FILE_TYPES, multiple: false });
            return structLoadFile(await handle.getFile());
        } catch (e) { if (e?.name === 'AbortError') return; }
    }
    document.getElementById('structFileInput')?.click();
}

function structBuild() {
    const S = window.__wwStructure, held = S?.held();
    if (!held) { _structSay('Load a file, or copy a box in Save mode, first.', true); return; }
    const v = _structRead();
    // It is built at the box's corner, as big as it is — or joined at a connector.
    const join = _structJoin();
    const box = _structBox();
    const r = S.build(join ? join.at : [box.x0, box.y0, box.z0], v.air);
    if (!r?.ok) { _structSay(r?.error ?? 'It could not be built.', true); return; }
    _structSay(`Building "${held.name || 'Structure'}"${join ? ` at the connector at ${join.on.join(', ')}` : ''}…`);
}

/** A whole number's arrow: a step (ten with Shift), and held, more and faster. */
function _structStepper(btn) {
    const id = btn.dataset.for, up = btn.classList.contains('intUp');
    let timer = 0, n = 0;
    const step = (e) => {
        const el = document.getElementById(id);
        if (!el) return;
        const by = (e?.shiftKey ? 10 : 1) * (up ? 1 : -1);
        let v = _structInt(el.value, 0) + by;
        if ((id === 'structW' || id === 'structH' || id === 'structD') && v < 1) v = 1;
        el.value = String(v);
        _structRefresh();
    };
    const stop = () => { clearTimeout(timer); timer = 0; n = 0; };
    btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        step(e);
        const again = () => { n++; step(e); timer = setTimeout(again, n > 12 ? 30 : 75); };
        timer = setTimeout(again, 380);
    });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) btn.addEventListener(ev, stop);
    // A controller's A (gamepad.js presses what the ring is on with a click).
    btn.addEventListener('click', (e) => { if (e.detail === 0) step(e); });
}

(function wireStructurePost() {
    const on = (id, fn) => document.getElementById(id)?.addEventListener('click', () => fn());
    on('structCopyBtn', structCopy);
    on('structSaveBtn', structSave);
    on('structLoadBtn', structLoad);
    on('structBuildBtn', structBuild);
    on('structCloseBtn', () => closeStructurePost());
    on('structModeSave', () => _structSetMode('save'));
    on('structModeBuild', () => _structSetMode('build'));
    on('structTurnL', () => window.__wwStructPreview?.turn(-0.5));
    on('structTurnR', () => window.__wwStructPreview?.turn(0.5));
    on('structZoomIn', () => window.__wwStructPreview?.zoom(1 / 1.25));
    on('structZoomOut', () => window.__wwStructPreview?.zoom(1.25));
    document.querySelectorAll('#StructureScreen .intArrows b').forEach(_structStepper);
    document.getElementById('structFileInput')?.addEventListener('change', (e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        structLoadFile(f);
    });
    for (const id of Object.values(STRUCT_FIELDS)) {
        const el = document.getElementById(id);
        el?.addEventListener('input', () => _structRefresh());
        // Whole numbers only: what is typed is rounded when the field is left.
        el?.addEventListener('change', () => {
            const n = _structInt(el.value, 0);
            el.value = String((id === 'structW' || id === 'structH' || id === 'structD') ? Math.max(1, n) : n);
            _structRefresh();
        });
    }
    document.getElementById('structPin')?.addEventListener('change', () => _structRemember());
    document.getElementById('structJoin')?.addEventListener('change', () => _structRefresh());
    window.addEventListener('ww_structureBuilt', (e) => {
        const d = e.detail ?? {};
        if (!d.mine) return;
        const left = d.unknown?.length ? ` (${d.unknown.length} kind${d.unknown.length === 1 ? '' : 's'} of block left out: not in this game)` : '';
        const text = `"${d.name || 'Structure'}" was built: ${(d.changed | 0).toLocaleString()} blocks changed${left}.`;
        if (_structPost) _structSay(text); else showNotice(text);
    });
})();

// A map in hand, used, shows the land from above: the sheet of it the player
// is on — a square of the world, 128 samples a side, at the scale chosen — as
// the seed has it (world.js has a worker sample the generator, the way far
// terrain is made: no chunk has to be loaded, and what players have built is
// not on it). North is up. The player, the others in the world, the world's
// spawn and the player's bed are marked, and move while it is open.

const MAP_CELLS = 64;               // samples a side in one piece of a sheet (a far-terrain tile)
const MAP_PIECES = 2;               // pieces a side
let _mapOpen = false, _mapTimer = null;
let _mapSheet = null;               // { x0, z0, step, canvas }: the sheet being shown

function openMap() {
    const screen = document.getElementById('MapScreen');
    if (!screen || !gameStarted || _dead || _menuOpen) return;
    _menuOpen = true;               // before the pointer is let go, so that is not a pause
    _mapOpen = true;
    if (document.pointerLockElement) document.exitPointerLock();
    screen.classList.remove('hidden');
    _mapDraw(true);
    _mapTimer = setInterval(() => _mapDraw(false), 250);
}

function closeMap(lock = true) {
    document.getElementById('MapScreen')?.classList.add('hidden');
    clearInterval(_mapTimer);
    _mapTimer = null;
    _mapOpen = false;
    _menuOpen = false;
    if (lock) requestGameLock();
}

/** Draw the map: the sheet (asked for afresh when the player has walked off it, or `fresh`), then who is where. */
function _mapDraw(fresh) {
    const canvas = document.getElementById('mapCanvas'), info = window.__wwMapInfo?.();
    if (!canvas || !info) return;
    const step = Number(document.getElementById('mapZoom')?.value) || 8;
    const size = MAP_CELLS * MAP_PIECES * step;
    const x0 = Math.floor(info.x / size) * size, z0 = Math.floor(info.z / size) * size;
    if (fresh || !_mapSheet || _mapSheet.x0 !== x0 || _mapSheet.z0 !== z0 || _mapSheet.step !== step) {
        const sheet = document.createElement('canvas');
        sheet.width = sheet.height = MAP_CELLS * MAP_PIECES;
        _mapSheet = { x0, z0, step, canvas: sheet };
        for (let i = 0; i < MAP_PIECES; i++) for (let k = 0; k < MAP_PIECES; k++) {
            callWorldJS('mapTile', { x0: x0 + i * MAP_CELLS * step, z0: z0 + k * MAP_CELLS * step, step });
        }
    }
    const ctx = canvas.getContext('2d'), W = canvas.width, px = W / size;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#20242b';
    ctx.fillRect(0, 0, W, W);
    ctx.drawImage(_mapSheet.canvas, 0, 0, W, W);
    const on = (x, z) => [(x - x0) * px, (z - z0) * px];
    const dot = (x, z, colour, r = W / 90) => {
        const [mx, my] = on(x, z);
        if (mx < 0 || my < 0 || mx > W || my > W) return false;
        ctx.beginPath(); ctx.arc(mx, my, r, 0, Math.PI * 2);
        ctx.fillStyle = colour; ctx.fill();
        ctx.lineWidth = W / 300; ctx.strokeStyle = '#14161a'; ctx.stroke();
        return [mx, my];
    };
    if (info.spawn) dot(info.spawn.x + 0.5, info.spawn.z + 0.5, '#ffd76a');
    if (info.bed) dot(info.bed.x + 0.5, info.bed.z + 0.5, '#e0564e');
    ctx.font = `${Math.round(W / 38)}px sans-serif`;
    ctx.textAlign = 'center';
    for (const o of info.others ?? []) {
        const at = dot(o.x, o.z, '#7fd1ff');
        if (!at) continue;
        ctx.fillStyle = '#fff'; ctx.strokeStyle = '#14161a'; ctx.lineWidth = W / 170;
        ctx.strokeText(String(o.name), at[0], at[1] - W / 60); ctx.fillText(String(o.name), at[0], at[1] - W / 60);
    }
    // The player: an arrow the way they look (north is up: −z).
    const [mx, my] = on(info.x, info.z), a = Math.atan2(-Math.sin(info.yaw), Math.cos(info.yaw)), r = W / 42;
    ctx.save();
    ctx.translate(mx, my); ctx.rotate(a);
    ctx.beginPath(); ctx.moveTo(0, -r * 1.3); ctx.lineTo(r * 0.85, r); ctx.lineTo(0, r * 0.45); ctx.lineTo(-r * 0.85, r); ctx.closePath();
    ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = W / 220; ctx.strokeStyle = '#14161a'; ctx.stroke();
    ctx.restore();
    const note = document.getElementById('mapNote');
    if (note) note.textContent = `You are at ${Math.floor(info.x)}, ${Math.floor(info.z)}. This sheet is ${size} blocks across; north is up.`;
}

/** A piece of the sheet has come from the generator: paint it in. */
function _mapTile(t) {
    const m = _mapSheet;
    if (!m || !t || t.step !== m.step) return;
    const ox = Math.round((t.x0 - m.x0) / m.step), oz = Math.round((t.z0 - m.z0) / m.step), n = MAP_CELLS + 1;
    if (ox < 0 || oz < 0 || ox >= MAP_CELLS * MAP_PIECES || oz >= MAP_CELLS * MAP_PIECES) return;
    const ctx = m.canvas.getContext('2d'), img = ctx.createImageData(MAP_CELLS, MAP_CELLS);
    const pos = t.positions, col = t.colors;
    // The piece's samples by where they are (they come with their own positions), so the order they are in does not matter.
    const at = new Int32Array(n * n).fill(-1);
    for (let v = 0; v < n * n; v++) {
        const i = Math.round(pos[v * 3] / m.step), k = Math.round(pos[v * 3 + 2] / m.step);
        if (i >= 0 && k >= 0 && i < n && k < n) at[i + k * n] = v;
    }
    for (let k = 0; k < MAP_CELLS; k++) for (let i = 0; i < MAP_CELLS; i++) {
        const v = at[i + k * n], o = (i + k * MAP_CELLS) * 4;
        if (v < 0) continue;
        // Lit from the north-west: a slope facing that way is lighter, one facing away darker.
        const e = at[i + 1 + k * n], s = at[i + (k + 1) * n];
        const h = pos[v * 3 + 1], dx = e >= 0 ? pos[e * 3 + 1] - h : 0, dz = s >= 0 ? pos[s * 3 + 1] - h : 0;
        const shade = Math.max(0.55, Math.min(1.35, 1 + (dx + dz) * 0.5 / m.step * 1.6));
        img.data[o] = Math.min(255, col[v * 4] * shade);
        img.data[o + 1] = Math.min(255, col[v * 4 + 1] * shade);
        img.data[o + 2] = Math.min(255, col[v * 4 + 2] * shade);
        img.data[o + 3] = 255;
    }
    ctx.putImageData(img, ox, oz);
    if (_mapOpen) _mapDraw(false);
}

/* =========================================================
   INVENTORY SCREEN
========================================================= */

function openInventory() {
    if (!DOM.inventoryScreen) return;
    _menuOpen = true;   // set before releasing the pointer so pointerlockchange won't pause
    if (document.pointerLockElement) document.exitPointerLock();
    _invCursor = null;
    _updateInvCraftBtn();
    _renderInventory();
    DOM.inventoryScreen.classList.remove('hidden');
}

function closeInventory(suppressLock = false) {
    // Return any held cursor item to inventory before closing
    _stowCursor();
    if (_chest) window.__wwChests?.closed?.(_chest.x, _chest.y, _chest.z);
    _chest = null;
    _chestAsk++;
    DOM.inventoryScreen?.classList.add('hidden');
    _menuOpen = false;
    refreshHotbarUI();
    if (!suppressLock) requestGameLock();
}

/** What is held on the cursor goes back into the inventory — or, with no room for it, onto the ground. */
function _stowCursor() {
    if (!_invCursor) return;
    const inv = window.me?.inventory;
    const left = inv ? inv.addItem(_invCursor.itemId, _invCursor.count) : _invCursor.count;
    if (left > 0) callWorldJS("dropItem", { itemId: _invCursor.itemId, count: left });
    _invCursor = null;
    _hideCursorItem();
}

// ── Inventory craft button label ─────────────────────────────────────────────

function _updateInvCraftBtn() {
    if (!DOM.invCraftBtn) return;
    const mode = activeWorld?.gameMode ?? 'SURVIVAL';
    if (mode === 'SPECTATOR') {
        DOM.invCraftBtn.style.display = 'none';
        return;
    }
    DOM.invCraftBtn.style.display = '';
    DOM.invCraftBtn.textContent = mode === 'CREATIVE' ? 'Every Block & Item' : 'Crafting';
}

// ── Hand crafting (Survival) ─────────────────────────────────────────────────

function openHandCraft() {
    openInteractivePanel({ interactType: 'hand', x: 0, y: 0, z: 0 });
}

// ── Creative inventory ────────────────────────────────────────────────────────

function openCreativeInventory() {
    if (!DOM.creativeInvPanel) return;
    if (DOM.creativeInvFilter) DOM.creativeInvFilter.value = '';
    _populateCreativeGrid('');
    DOM.creativeInvPanel.classList.remove('hidden');
    _menuOpen = true;   // set before releasing the pointer so pointerlockchange won't pause
    if (document.pointerLockElement) document.exitPointerLock();
}

function closeCreativeInventory(lock = true) {
    DOM.creativeInvPanel?.classList.add('hidden');
    _menuOpen = false;
    if (lock) requestGameLock();
}

// Creative inventory entries: every item, plus a placeable entry for any block
// that has no (non-food) item representing it — so grass, snow, ice, leaves,
// bedrock, water, etc. can still be placed. Block entries use the block's
// lowercased name as their id, which the placement resolver maps back to it.
//
// Each is put in a category and given its place in it (`_creativeSort`), so
// the screen is a set of shelves and not one heap in the order the files
// happened to load. (It was: stone beside a gold sword beside raw pork.)
// Worked out once for a set of definitions: there are about a thousand blocks,
// and it took longer than a frame each time the screen was opened.
let _creativeCache = null;   // { items, blocks, n, entries }
function _creativeEntries() {
    const items  = mergedGamePackData.items  ?? [];
    const blocks = mergedGamePackData.blocks ?? [];
    const n = items.length * 65536 + blocks.length;
    const c = _creativeCache;
    if (c && c.items === items && c.blocks === blocks && c.n === n) return c.entries;
    const entries = _workOutCreativeEntries(items, blocks);
    _creativeCache = { items, blocks, n, entries };
    return entries;
}
function _workOutCreativeEntries(items, blocks) {
    const byNameLower = new Map(blocks.map(b => [b.name.toLowerCase(), b]));

    // The block an item is, as a thing to hold: the one of its own name — or,
    // for an item that says which shelf it belongs on ("category": a log is
    // the wood block, whatever it is called), the first block that drops it.
    // Such a block has no entry of its own. What merely comes out of a block
    // (coal from its ore, a ball of clay) is a material, and the block is
    // listed as itself. (The ores and clay used to be left out: coal stood in
    // for coal ore.)
    const covered = new Set();   // block ids an item already stands for
    const blockOf = new Map();   // item id → the block it is
    for (const it of items) {
        if (it.type === 'food') continue;
        // (An item that says which block it puts down — `places`: a log is the wood's block of wood — is
        // that block; the one of its name and the one that drops it, a trunk, are not entries of their own.)
        const named = byNameLower.get(it.id);
        const dropper = it.category ? blocks.filter(b => (b.drops || []).some(d => (d.itemId ?? d.item) === it.id)).sort((x, y) => x.id - y.id)[0] : null;
        const blk = (it.places && byNameLower.get(String(it.places).toLowerCase())) || named || dropper;
        if (blk) { covered.add(blk.id); blockOf.set(it.id, blk); }
        if (it.places) { if (named) covered.add(named.id); if (dropper) covered.add(dropper.id); }
    }

    // A block another one places for a particular face (a wall torch, a hanging
    // lantern) comes from that block's item; it is not an entry of its own.
    const variants = new Set();
    for (const b of blocks) {
        for (const name of Object.values(b.placement ?? {})) if (name && name !== b.name) variants.add(name);
    }

    // (Nor is one of several an item puts down: a stair turned another way, a door standing open, water on its way.)
    const blockEntries = blocks
        .filter(b => b.id !== 0 && !covered.has(b.id) && !variants.has(b.name) && !b.variant)
        .map(b => ({ id: b.name.toLowerCase(), name: _titleCaseName(b.name), _block: b }));

    return [...items.map(it => ({ ...it, _block: blockOf.get(it.id) ?? null })), ...blockEntries]
        .map(e => ({ ...e, ..._creativeSort(e) }))
        .sort((x, y) => x.shelf - y.shelf || x.rank - y.rank || (x.key ?? x.id).localeCompare(y.key ?? y.id));
}

// The shelves, in the order they are shown. (There were eight: Building and
// Decoration are one now, and Tools, Useful and Combat another.) An item that
// names a shelf there is no longer goes on the one it became part of.
const CREATIVE_SHELVES = ['Natural', 'Building', 'Tools', 'Food', 'Materials'];
const CREATIVE_MERGED = { decoration: 'Building', useful: 'Tools', combat: 'Tools' };
// What things are made of, cheapest first: the order of a row of tools or armor.
const CREATIVE_TIERS = ['wooden', 'leather', 'stone', 'iron', 'gold'];
// Natural blocks, by what they are: earth, sand, rock, ore, the cold, wood, leaves, what grows, the rest.
const CREATIVE_NATURE = [
    /GRASS|DIRT|PODZOL|MUD|MOSS$|MYCELIUM|CLAY/, /SAND$|GRAVEL|^SALT$|_ASH$/, /STONE|GRANITE|DIORITE|ANDESITE|SLATE|SCORIA|TERRACOTTA|BEDROCK/, /_ORE$/,
    /SNOW|ICE/, /LOG$|^WOOD$|STEM/, /LEAVES/, /CACTUS|MUSHROOM/, /./,
];
const CREATIVE_TOOLS  = ['pickaxe', 'axe', 'shovel'];
const CREATIVE_ARMS   = ['sword', 'spear', 'bow', 'shield'];
const CREATIVE_WORN   = ['head', 'chest', 'legs', 'feet', 'quiver'];

/**
 * Which shelf an entry is on (an index into CREATIVE_SHELVES) and where on it.
 * An item may say for itself: "category" in its JSON (a shelf's name).
 */
function _creativeSort(e) {
    const tier = (() => { const i = CREATIVE_TIERS.findIndex(t => e.id.startsWith(t + '_')); return i < 0 ? CREATIVE_TIERS.length : i; })();
    const shelf = (name) => CREATIVE_SHELVES.indexOf(name);
    const named = String(e.category ?? '').toLowerCase();
    const said = CREATIVE_SHELVES.findIndex(n => n.toLowerCase() === (CREATIVE_MERGED[named]?.toLowerCase() ?? named));
    // Tools come first on their shelf, then the things with a use (a bucket, a
    // map), the workstations and lights, the weapons, and what is worn; on
    // Building, the blocks, then what is put about a house.
    let out;
    if (e.type === 'food') {
        // A meat raw and then cooked, side by side.
        const base = e.id.replace(/^(raw|cooked)_/, '');
        out = { shelf: shelf('Food'), rank: base === e.id ? 0 : 1, key: base + (e.id.startsWith('cooked_') ? ' 1' : ' 0') };
    } else if (e.type === 'tool') {
        const k = CREATIVE_TOOLS.indexOf(e.subtype);
        out = { shelf: shelf('Tools'), rank: (k < 0 ? 9 : k) * 10 + tier };
    } else if (e.type === 'weapon' || e.type === 'ammo') {
        const k = e.type === 'ammo' ? 2.5 : CREATIVE_ARMS.indexOf(e.subtype);
        out = { shelf: shelf('Tools'), rank: 5000 + (k < 0 ? 9 : k) * 10 + tier };
    } else if (e.type === 'armor' || e.type === 'quiver') {
        const k = CREATIVE_WORN.indexOf(e.slot ?? (e.type === 'quiver' ? 'quiver' : ''));
        out = { shelf: shelf('Tools'), rank: 6000 + tier * 10 + (k < 0 ? 9 : k) };
    } else {
        const blk = e._block;
        if (!blk) out = { shelf: shelf(e.use ? 'Tools' : 'Materials'), rank: e.use ? 900 : 0 };
        else if (blk.interactType || blk.light) out = { shelf: shelf('Tools'), rank: 2000 + (blk.interactType ? blk.id : 1000 + blk.id) };
        else if (blk.blend || blk.terrainType === 'mesh' || blk.liquid || /LOG$|^WOOD$|LEAVES|CACTUS|MUSHROOM|_ORE$|ICE$|BEDROCK|^SNOW/.test(blk.name)) {
            out = { shelf: shelf('Natural'), rank: CREATIVE_NATURE.findIndex(re => re.test(blk.name)) * 1000 + blk.id };
        } else out = { shelf: shelf('Building'), rank: blk.model ? 10000 + blk.id : blk.id };
    }
    if (said >= 0) {
        // An item that says which shelf: where the things like it are on that shelf.
        if (said !== out.shelf) out.rank = said === shelf('Tools') ? (e.use ? 900 : 2000) + (out.rank % 1000) : said === shelf('Building') ? 10000 + (e._block?.id ?? out.rank) : out.rank;
        out.shelf = said;
    }
    return out;
}

/**
 * What a game mode is called on screen. The ids kept in worlds stay SURVIVAL,
 * CREATIVE and SPECTATOR; the names are Survive, Build and Ghost (the user,
 * 2026-12-08: "to ensure it doesn't sound like Minecraft").
 */
// (main.js and players.js are classic scripts with one global scope: this is the only declaration.)
const MODE_NAMES = { SURVIVAL: 'Survive', CREATIVE: 'Build', SPECTATOR: 'Ghost' };
function modeName(id) { return MODE_NAMES[id] ?? MODE_NAMES.SURVIVAL; }
window.__wwModeName = modeName;

function _titleCaseName(s) {
    return String(s).toLowerCase().split('_')
        .map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

let _creativeShelf = -1;        // the shelf being looked at; -1: all of them

/** The row of shelves to pick from: All, then each that has something on it. */
function _renderCreativeTabs(entries) {
    const row = document.getElementById('creativeInvTabs');
    if (!row) return;
    row.textContent = '';
    const used = new Set(entries.map(e => e.shelf));
    if (_creativeShelf >= 0 && !used.has(_creativeShelf)) _creativeShelf = -1;
    for (const [i, name] of [[-1, 'All'], ...CREATIVE_SHELVES.map((n, k) => [k, n])]) {
        if (i >= 0 && !used.has(i)) continue;
        const b = document.createElement('div');
        b.className = 'segBtn' + (i === _creativeShelf ? ' on' : '');
        b.textContent = name;
        b.addEventListener('click', () => {
            _creativeShelf = i;
            _populateCreativeGrid(DOM.creativeInvFilter?.value.trim().toLowerCase() ?? '');
        });
        row.appendChild(b);
    }
}

function _populateCreativeGrid(filter) {
    if (!DOM.creativeInvGrid) return;
    const grid = DOM.creativeInvGrid;
    grid.textContent = '';

    const allItems = _creativeEntries();
    _renderCreativeTabs(allItems);
    // A search looks on every shelf: what is wanted may not be where one thought.
    const shown = allItems.filter(it => filter
        ? it.id.toLowerCase().includes(filter) || (it.name ?? '').toLowerCase().includes(filter)
        : _creativeShelf < 0 || it.shelf === _creativeShelf);
    if (!shown.length) {
        const none = document.createElement('div');
        none.className = 'formNote';
        none.textContent = 'Nothing by that name.';
        grid.appendChild(none);
        return;
    }

    let shelf = null, last = -1;
    for (const itemDef of shown) {
        if (itemDef.shelf !== last) {
            last = itemDef.shelf;
            const head = document.createElement('div');
            head.className = 'creativeShelfName';
            head.textContent = CREATIVE_SHELVES[itemDef.shelf] ?? 'Other';
            shelf = document.createElement('div');
            shelf.className = 'creativeShelf';
            grid.append(head, shelf);
        }
        shelf.appendChild(_creativeSlot(itemDef));
    }
    grid.scrollTop = 0;
}

// Each entry's slot, made once and put back each time the grid is drawn.
const _creativeSlots = new Map();   // entry id → its element
function _creativeSlot(itemDef) {
    let el = _creativeSlots.get(itemDef.id);
    if (!el) {
        el = document.createElement('div');
        el.className = 'invGridSlot';
        el.title = (itemDef.name ?? itemDef.id).replace(/_/g, ' ');

        const img = document.createElement('img');
        img.alt = '';
        el.appendChild(img);

        const lbl = document.createElement('span');
        lbl.className = 'invGridKeybind name';
        lbl.textContent = (itemDef.name ?? itemDef.id).replace(/_/g, ' ').slice(0, 9);
        el.appendChild(lbl);

        el.addEventListener('click', () => {
            const inv = window.me?.inventory;
            if (!inv) return;
            // Stack onto an existing stack of the same item first (addItem fills
            // matching stacks, then empty hotbar slots, then general inventory).
            inv.addItem(itemDef.id, 1);
            refreshHotbarUI();
        });
        _creativeSlots.set(itemDef.id, el);
    }
    // (The pictures of the blocks that are not cubes come a moment after the rest.)
    const src = itemTextureSrc(itemDef.id), img = el.firstChild;
    if (img.getAttribute('src') !== src) img.src = src;
    return el;
}

// ── Inventory interaction state ──────────────────────────────────────────────

let _invCursor = null;  // { type, index, itemId, count } — item "held" on cursor

function _renderInventory() {
    const inv = window.me?.inventory;
    if (!inv) return;

    // Weight: hotbar + slots + equipment all count
    const w   = inv.currentWeight ?? 0;
    const max = inv.maxWeight ?? 100;
    if (DOM.invWeightLabel) DOM.invWeightLabel.textContent = `Weight: ${w} / ${max}`;

    // Equipment column
    if (DOM.invEquip) {
        const EQUIP_SLOTS = [
            ['head',   'Helmet'],
            ['chest',  'Chest'],
            ['legs',   'Legs'],
            ['feet',   'Boots'],
            ['quiver', 'Quiver'],
        ];
        DOM.invEquip.innerHTML = '';
        for (const [key, label] of EQUIP_SLOTS) {
            const item = inv.equipment?.[key] ?? null;
            const el   = _makeSlotEl({ type: 'equip', index: key }, item, label);
            DOM.invEquip.appendChild(el);
        }
    }

    // Hotbar row
    if (DOM.invHotbarRow) {
        DOM.invHotbarRow.innerHTML = '';
        const label = document.createElement('div');
        label.className = 'invSectionTitle';
        label.textContent = 'Hotbar';
        DOM.invHotbarRow.appendChild(label);

        // The ten hotbar slots, then the off hand, set a little apart.
        const row = document.createElement('div');
        row.className = 'invRow';
        for (let i = 0; i < 10; i++) {
            const slot = inv.hotbar?.[i] ?? null;
            const el   = _makeSlotEl({ type: 'hotbar', index: i }, slot, `${i === 9 ? 0 : i + 1}`);
            row.appendChild(el);
        }
        const offLabel = document.createElement('span');
        offLabel.className = 'invRowLabel';
        offLabel.style.marginLeft = '1.2vw';
        offLabel.textContent = 'Off hand';
        row.appendChild(offLabel);
        row.appendChild(_makeSlotEl({ type: 'offhand', index: 0 }, inv.offhand ?? null, ''));
        DOM.invHotbarRow.appendChild(row);
    }

    // The chest that is open, if one is
    const chestBox = document.getElementById('invChest'), chestGrid = document.getElementById('invChestSlots');
    chestBox?.classList.toggle('hidden', !_chest);
    document.getElementById('invCraftBtn')?.classList.toggle('hidden', !!_chest);
    document.getElementById('invTitle').textContent = _chest ? 'Chest' : 'Inventory';
    document.getElementById('invHint').textContent = 'Click to pick up or put down  ·  Right-click to take half, or put down one' +
        (_chest ? '  ·  Shift-click to move a stack across' : '');
    if (_chest && chestGrid) {
        chestGrid.innerHTML = '';
        for (let i = 0; i < _chest.slots.length; i++) chestGrid.appendChild(_makeSlotEl({ type: 'chest', index: i }, _chest.slots[i], ''));
    }

    // General inventory grid
    if (DOM.invSlots) {
        DOM.invSlots.innerHTML = '';
        for (let i = 0; i < inv.slots.length; i++) {
            DOM.invSlots.appendChild(_makeSlotEl({ type: 'general', index: i }, inv.slots[i], ''));
        }
        // Always show at least 10 slots, plus one trailing empty slot for new items
        const shown = Math.max(inv.slots.length + 1, 10);
        for (let i = inv.slots.length; i < shown; i++) {
            DOM.invSlots.appendChild(_makeSlotEl({ type: 'general', index: i }, null, ''));
        }
    }

    // Highlight cursor slot
    _highlightCursorSlot();
}

function _makeSlotEl(slotRef, item, keybind) {
    const el = document.createElement('div');
    el.className = 'invGridSlot' + (_invCursor ? ' inv-can-drop' : '');
    el.dataset.slotType  = slotRef.type;
    el.dataset.slotIndex = slotRef.index;

    if (item) {
        const img = document.createElement('img');
        img.src = itemTextureSrc(item.itemId);
        img.alt = '';
        el.appendChild(img);
        if (item.count > 1) {
            const cnt = document.createElement('span');
            cnt.className = 'invGridCount';
            cnt.textContent = item.count;
            el.appendChild(cnt);
        }
    }

    if (keybind) {
        const kb = document.createElement('span');
        kb.className = 'invGridKeybind';
        kb.textContent = keybind;
        el.appendChild(kb);
    }

    el.addEventListener('click', (e) => { e.stopPropagation(); _slotAction(el, () => _onSlotClick(slotRef, item, e.shiftKey)); });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); _slotAction(el, () => _onSlotRightClick(slotRef, item)); });
    el.addEventListener('mouseenter', () => _showInvTooltip(el, slotRef, item));
    el.addEventListener('mouseleave', _hideInvTooltip);
    return el;
}

/**
 * A click on a slot: do it, and afterwards say so if it changed what is in the
 * open chest (world.js keeps the chest, and tells the other players). A slot
 * that would not take what was offered (`false` back) says no.
 */
function _slotAction(el, act) {
    const before = _chest ? JSON.stringify(_chest.slots) : '';
    const refused = act() === false;
    if (_chest && JSON.stringify(_chest.slots) !== before) _chestTouched();
    if (refused && el.isConnected) {
        el.classList.remove('inv-refuse');
        void el.offsetWidth;                 // so the shake starts over on a second try
        el.classList.add('inv-refuse');
    }
}

/**
 * Whether a slot takes an item. What is worn goes where it is worn — a helmet
 * on the head and nowhere else, a quiver in the quiver's place — and nothing
 * else is worn at all. (Any item could be put in any of them.)
 */
function _slotTakes(slotRef, itemId) {
    if (slotRef.type !== 'equip') return true;
    const def = mergedGamePackData.items?.find(it => it.id === itemId);
    return !!def && (def.type === 'armor' || def.type === 'quiver') && def.slot === slotRef.index;
}

/**
 * Whether the inventory can carry `itemId` as a new stack in one of its own
 * slots, in place of `instead` (what is there now, if anything). Each stack
 * weighs what one of its items does (Inventory.js); a chest's slots weigh
 * nothing, so what comes out of one has to be weighed on its way in.
 */
function _canCarry(inv, slotRef, itemId, instead = null) {
    if (slotRef.type === 'chest') return true;
    return inv.availableWeight + (instead ? inv._wt(instead.itemId) : 0) >= inv._wt(itemId);
}

function _onSlotClick(slotRef, item, shift = false) {
    const inv = window.me?.inventory;
    if (!inv) return;

    // Shift-click, with a chest open: the whole stack, across.
    if (shift && _chest && !_invCursor && item) {
        const live = _getSlot(inv, slotRef);
        if (!live) return;
        const left = slotRef.type === 'chest' ? inv.addItem(live.itemId, live.count) : _chestAdd(live.itemId, live.count);
        if (left === live.count) return false;
        _setSlot(inv, slotRef, left > 0 ? { itemId: live.itemId, count: left } : null);
        refreshHotbarUI();
        _renderInventory();
        return;
    }

    if (!_invCursor) {
        // Pick up: only if the slot has an item
        if (!item) return;
        _invCursor = { ...slotRef, itemId: item.itemId, count: item.count };
        _clearSlot(inv, slotRef);
        _renderInventory();
        _showCursorItem();
    } else {
        // Put down into this slot — if it takes such a thing, and it can be carried
        const targetItem = _getSlot(inv, slotRef);
        if (!_slotTakes(slotRef, _invCursor.itemId)) return false;
        if (targetItem?.itemId !== _invCursor.itemId && !_canCarry(inv, slotRef, _invCursor.itemId, targetItem)) return false;

        if (!targetItem) {
            // Empty target: place cursor item here
            _setSlot(inv, slotRef, { itemId: _invCursor.itemId, count: _invCursor.count });
            _invCursor = null;
        } else if (targetItem.itemId === _invCursor.itemId) {
            // Same item: stack up to maxStack
            const maxStack = inv._maxStack?.(_invCursor.itemId) ?? 64;
            const space = maxStack - targetItem.count;
            if (space > 0) {
                const add = Math.min(space, _invCursor.count);
                targetItem.count += add;
                _invCursor.count -= add;
                if (_invCursor.count <= 0) _invCursor = null;
            } else {
                // Full stack: swap
                const held = { ..._invCursor };
                _invCursor = { ...slotRef, itemId: targetItem.itemId, count: targetItem.count };
                _setSlot(inv, slotRef, { itemId: held.itemId, count: held.count });
            }
        } else {
            // Different item: swap
            const held = { ..._invCursor };
            _invCursor = { ...slotRef, itemId: targetItem.itemId, count: targetItem.count };
            _setSlot(inv, slotRef, { itemId: held.itemId, count: held.count });
        }

        refreshHotbarUI();
        _renderInventory();
        if (_invCursor) _showCursorItem(); else _hideCursorItem();
    }
}

function _onSlotRightClick(slotRef, item) {
    const inv = window.me?.inventory;
    if (!inv) return;

    // Quiver slot: deposit arrows from cursor, or take arrows empty-handed
    if (slotRef.type === 'equip' && slotRef.index === 'quiver' && item) {
        const itemDef = mergedGamePackData.items?.find(it => it.id === item.itemId);
        const maxArrows = itemDef?.maxArrows ?? 64;
        if (_invCursor?.itemId === 'arrow') {
            const space = maxArrows - (inv.quiverArrows ?? 0);
            if (space > 0) {
                const add = Math.min(space, _invCursor.count);
                inv.quiverArrows = (inv.quiverArrows ?? 0) + add;
                _invCursor.count -= add;
                if (_invCursor.count <= 0) { _invCursor = null; _hideCursorItem(); }
                else _showCursorItem();
                refreshHotbarUI();
                _renderInventory();
            }
            return;
        }
        if (!_invCursor) {
            const arrows = inv.quiverArrows ?? 0;
            if (arrows <= 0) return;
            const arrowDef = mergedGamePackData.items?.find(it => it.id === 'arrow');
            const maxStack = arrowDef?.maxStack ?? 64;
            const take = Math.min(arrows, maxStack);
            inv.quiverArrows -= take;
            _invCursor = { type: 'cursor', index: -1, itemId: 'arrow', count: take };
            refreshHotbarUI();
            _renderInventory();
            _showCursorItem();
            return;
        }
        return;
    }

    // With cursor held + empty target slot: place one item
    if (_invCursor && !item) {
        const maxStack = inv._maxStack?.(_invCursor.itemId) ?? 64;
        const existing = _getSlot(inv, slotRef);
        if (!_slotTakes(slotRef, _invCursor.itemId)) return false;
        if (!existing && !_canCarry(inv, slotRef, _invCursor.itemId)) return false;
        if (!existing) {
            _setSlot(inv, slotRef, { itemId: _invCursor.itemId, count: 1 });
            _invCursor.count -= 1;
            if (_invCursor.count <= 0) { _invCursor = null; _hideCursorItem(); }
            else _showCursorItem();
            refreshHotbarUI();
            _renderInventory();
        } else if (existing.itemId === _invCursor.itemId && existing.count < maxStack) {
            existing.count += 1;
            _invCursor.count -= 1;
            if (_invCursor.count <= 0) { _invCursor = null; _hideCursorItem(); }
            else _showCursorItem();
            refreshHotbarUI();
            _renderInventory();
        }
        return;
    }

    // No cursor + occupied slot: take half (round up)
    if (!_invCursor && item) {
        const take = Math.ceil(item.count / 2);
        const remain = item.count - take;
        _setSlot(inv, slotRef, remain > 0 ? { itemId: item.itemId, count: remain } : null);
        _invCursor = { type: 'cursor', index: -1, itemId: item.itemId, count: take };
        refreshHotbarUI();
        _renderInventory();
        _showCursorItem();
        return;
    }
}

// ── Inventory tooltip ─────────────────────────────────────────────────────────

let _tooltipEl = null;

function _showInvTooltip(anchorEl, slotRef, item) {
    if (!item) return;
    if (!_tooltipEl) {
        _tooltipEl = document.createElement('div');
        _tooltipEl.id = 'invTooltip';
        document.body.appendChild(_tooltipEl);
    }

    const itemDef = mergedGamePackData.items?.find(it => it.id === item.itemId);
    const displayName = (itemDef?.name ?? item.itemId).replace(/_/g, ' ');
    let text = displayName;

    // Quiver: show arrow count
    if (itemDef?.type === 'quiver' && slotRef.type === 'equip' && slotRef.index === 'quiver') {
        const inv = window.me?.inventory;
        const arrows = inv?.quiverArrows ?? 0;
        const max = itemDef.maxArrows ?? 64;
        text += `\nArrows: ${arrows} / ${max}`;
    }

    _tooltipEl.textContent = text;  // textContent handles newlines in CSS white-space:pre
    _tooltipEl.style.display = 'block';

    const rect = anchorEl.getBoundingClientRect();
    _tooltipEl.style.left = (rect.right + 8) + 'px';
    _tooltipEl.style.top  = rect.top + 'px';

    // Keep inside viewport
    requestAnimationFrame(() => {
        if (!_tooltipEl) return;
        const tr = _tooltipEl.getBoundingClientRect();
        if (tr.right > window.innerWidth) _tooltipEl.style.left = (rect.left - tr.width - 8) + 'px';
        if (tr.bottom > window.innerHeight) _tooltipEl.style.top = (window.innerHeight - tr.height - 4) + 'px';
    });
}

function _hideInvTooltip() {
    if (_tooltipEl) _tooltipEl.style.display = 'none';
}

function _getSlot(inv, ref) {
    if (ref.type === 'chest')   return _chest?.slots[ref.index] ?? null;
    if (ref.type === 'hotbar')  return inv.hotbar[ref.index] ?? null;
    if (ref.type === 'offhand') return inv.offhand ?? null;
    if (ref.type === 'equip')   return inv.equipment[ref.index] ?? null;
    return inv.slots[ref.index] ?? null;
}

function _setSlot(inv, ref, item) {
    if (ref.type === 'chest')   { if (_chest) _chest.slots[ref.index] = item; return; }
    if (ref.type === 'hotbar')  { inv.hotbar[ref.index] = item; return; }
    if (ref.type === 'offhand') { inv.offhand = item; return; }
    if (ref.type === 'equip')   { inv.equipment[ref.index] = item; return; }
    // General slot — avoid sparse arrays
    if (item) {
        if (ref.index < inv.slots.length) inv.slots[ref.index] = item;
        else inv.slots.push(item);
    } else {
        if (ref.index < inv.slots.length) inv.slots.splice(ref.index, 1);
    }
}

function _clearSlot(inv, ref) { _setSlot(inv, ref, null); }

function _highlightCursorSlot() {
    document.querySelectorAll('.invGridSlot.inv-held').forEach(el => el.classList.remove('inv-held'));
    if (!_invCursor) return;
    const sel = document.querySelector(
        `.invGridSlot[data-slot-type="${_invCursor.type}"][data-slot-index="${_invCursor.index}"]`
    );
    if (sel) sel.classList.add('inv-held');
}

// Floating cursor item element
let _cursorEl = null;
function _showCursorItem() {
    if (!_cursorEl) {
        _cursorEl = document.createElement('div');
        _cursorEl.id = 'invCursorItem';
        document.body.appendChild(_cursorEl);
        document.addEventListener('mousemove', _moveCursor);
    }
    if (_invCursor) {
        _cursorEl.innerHTML = `<img src="${itemTextureSrc(_invCursor.itemId)}" alt=""><span>${_invCursor.count > 1 ? _invCursor.count : ''}</span>`;
        _cursorEl.style.display = 'flex';
    }
}
function _hideCursorItem() {
    if (_cursorEl) _cursorEl.style.display = 'none';
}
function _moveCursor(e) {
    if (_cursorEl) {
        _cursorEl.style.left = (e.clientX + 4) + 'px';
        _cursorEl.style.top  = (e.clientY + 4) + 'px';
    }
}

// Click outside any slot = drop cursor item back (return to source)
document.addEventListener('click', (e) => {
    if (!_invCursor) return;
    if (e.target.closest('#InventoryScreen')) return;
    // Return item to first available hotbar/inventory slot
    _stowCursor();
    refreshHotbarUI();
    _renderInventory();
});

const STATION_ALIASES = { crafting: 'crafting_table' };
// What can be made by hand can be made at a crafting table too.
const STATION_ALSO = { crafting_table: ['hand'] };

/** The recipes a station offers (`rawStation`: a block's interactType, or 'hand'). */
function stationRecipes(rawStation) {
    // A block's interactType ("crafting") doesn't always equal the recipe station
    // name ("crafting_table") — normalize so the table actually lists its recipes.
    const station = STATION_ALIASES[rawStation] ?? rawStation;
    const also = STATION_ALSO[station] ?? [];
    return mergedGamePackData.recipes.filter(r => r.station === station || also.includes(r.station));
}

/**
 * Draw the list of what the station makes. The recipe that was chosen stays
 * chosen, with the list where it was scrolled to: this runs again after every
 * craft, and making ten of a thing used to mean finding it in the list ten times.
 */
function populateRecipeList(rawStation) {
    const inv  = window.me.inventory;
    const scrolled = DOM.recipeList.scrollTop;
    DOM.recipeList.innerHTML = '';
    DOM.recipeDetailName.textContent = '';
    DOM.recipeDetail.innerHTML = '';
    DOM.craftBtn.classList.add('cannot');
    DOM.craftBtn.onclick = null;

    let chosen = null;
    for (const recipe of stationRecipes(rawStation)) {
        const canCraft = inv ? inv.hasIngredients(_ingredientMap(recipe)) : false;
        const itemEl = document.createElement('div');
        itemEl.className = 'recipeListItem' + (canCraft ? '' : ' locked');
        itemEl.id = `recipe-${recipe.id}`;         // (so a controller's ring finds it again after the list is redrawn)
        itemEl.dataset.recipe = recipe.id;

        const icon = document.createElement('img');
        icon.src = itemTextureSrc(recipe.result.itemId);
        itemEl.appendChild(icon);

        const lbl = document.createElement('span');
        lbl.textContent = recipe.result.itemId.replace(/_/g, ' ');
        itemEl.appendChild(lbl);

        itemEl.addEventListener('click', () => selectRecipe(recipe, canCraft));
        DOM.recipeList.appendChild(itemEl);
        if (recipe.id === _selectedRecipeId) chosen = { recipe, canCraft };
    }
    if (chosen) selectRecipe(chosen.recipe, chosen.canCraft); else _selectedRecipeId = null;
    DOM.recipeList.scrollTop = scrolled;
}

function selectRecipe(recipe, canCraft) {
    _selectedRecipeId = recipe.id;
    // By the recipe, not by what it makes: two recipes can make the same thing (a torch from coal, or from charcoal).
    document.querySelectorAll('.recipeListItem').forEach(el => el.classList.toggle('active', el.dataset.recipe === String(recipe.id)));

    // Result header with icon
    const resultName = recipe.result.itemId.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    DOM.recipeDetailName.innerHTML =
        `<img src="${itemTextureSrc(recipe.result.itemId)}" alt="">${resultName}` +
        (recipe.result.count > 1 ? ` <span class="count">×${recipe.result.count}</span>` : '');

    // Ingredient list with icons
    const inv = window.me.inventory;
    DOM.recipeDetail.innerHTML = recipe.ingredients.map(i => {
        // Any of a kind (any planks, any log): all of that kind count, and the one there is most of is shown.
        const ids = i.any ? [i.itemId, ..._groupItems(i.any).filter(id => id !== i.itemId)] : [i.itemId];
        const counts = ids.map(id => (inv ? (inv.countItem?.(id) ?? 0) : 0));
        const have = counts.reduce((a, b) => a + b, 0);
        const shown = ids[counts.indexOf(Math.max(...counts))] ?? i.itemId;
        const ok   = have >= i.count;
        const what = i.any ? `any ${i.any}` : i.itemId.replace(/_/g, ' ');
        // Green for what you have enough of, red for what you are short of.
        return `<div class="ingredient ${ok ? 'have' : 'need'}">` +
               `<img src="${itemTextureSrc(have ? shown : i.itemId)}" alt="">` +
               `<span>${i.count}× ${what} <span class="owned">you have ${have}</span></span>` +
               `</div>`;
    }).join('');

    DOM.craftBtn.classList.toggle('cannot', !canCraft);
    DOM.craftBtn.onclick = canCraft ? () => executeCraft(recipe) : null;
}

function executeCraft(recipe) {
    const inv = window.me.inventory;
    if (!inv) return;
    const needs = _ingredientMap(recipe);
    if (!inv.hasIngredients(needs)) return;
    for (const [id, cnt] of Object.entries(needs)) inv.removeItem(id, cnt);
    const overflow = inv.addItem(recipe.result.itemId, recipe.result.count);
    if (overflow > 0) callWorldJS("dropItem", { itemId: recipe.result.itemId, count: overflow });
    populateRecipeList(_activeStation);
    refreshHotbarUI();
    if (!DOM.inventoryScreen?.classList.contains('hidden')) _renderInventory();
}

/**
 * What a recipe takes from the inventory: { itemId: count }. An ingredient
 * that is `any` of a kind (any planks, any log: an item's "group") is made up
 * from what is there — the item it names first, then whichever of the rest
 * there is most of; short, it asks for what is missing of the one it names.
 */
function _ingredientMap(recipe, inv = window.me?.inventory) {
    const map = {};
    for (const ing of recipe.ingredients) {
        if (!ing.any || !inv) { map[ing.itemId] = (map[ing.itemId] ?? 0) + ing.count; continue; }
        let need = ing.count;
        const others = _groupItems(ing.any).filter(id => id !== ing.itemId).sort((a, b) => inv.countItem(b) - inv.countItem(a));
        for (const id of [ing.itemId, ...others]) {
            const take = Math.min(need, Math.max(0, inv.countItem(id) - (map[id] ?? 0)));
            if (take > 0) { map[id] = (map[id] ?? 0) + take; need -= take; }
            if (need <= 0) break;
        }
        if (need > 0) map[ing.itemId] = (map[ing.itemId] ?? 0) + need;
    }
    return map;
}
/** The items of a kind (their "group"): any planks, any log. */
function _groupItems(group) {
    return (mergedGamePackData.items ?? []).filter(it => it.group === group).map(it => it.id);
}

/* =========================================================
   LOADING SCREEN TEXTS
========================================================= */

function startLoadingTextRotation() {
    if (loadingTexts.length === 0) return;
    loadingTextInterval = setInterval(() => {
        DOM.loadingText.classList.add("fade-out");
        setTimeout(() => {
            let next = currentLoadingTextIndex;
            while (loadingTexts.length > 1 && next === currentLoadingTextIndex)
                next = Math.floor(Math.random() * loadingTexts.length);
            currentLoadingTextIndex = next;
            const entry = loadingTexts[currentLoadingTextIndex];
            DOM.loadingText.textContent = entry.text;
            DOM.packName.textContent = `${entry.packName} Gamepack`;
            DOM.loadingText.classList.remove("fade-out");
        }, 500);
    }, 4000);
}

function stopLoadingTextRotation() {
    clearInterval(loadingTextInterval);
    loadingTextInterval = null;
}

/* =========================================================
   GAMEPACK LOADING — manifest-based folder structure
========================================================= */

async function loadAllGamePacks() {
    let manifest = null;
    try {
        const res = await fetch(`${SERVER_URL}/api/data/manifest`);
        if (res.ok) manifest = await res.json();
    } catch { /* server offline */ }

    if (manifest) {
        await loadFromManifest(manifest);
    } else {
        // Fall back to legacy gamepack.json
        for (const [i, pack] of gamePacks.entries()) {
            await loadGamePack(pack);
            DOM.appProgressBar.style.width = `${Math.round(((i + 1) / gamePacks.length) * 100)}%`;
        }
    }
}

async function loadFromManifest(manifest) {
    const categories = ['blocks', 'items', 'biomes', 'entities', 'recipes', 'terrain'];
    const total = categories.reduce((s, c) => s + (manifest[c]?.length ?? 0), 0) || 1;
    let loaded = 0;

    // All of them in one answer, where the server can give it (/api/data/bundle):
    // there are well over a thousand files, and a browser asks for six at a time.
    let bundle = null;
    try {
        const res = await fetch(`${SERVER_URL}/api/data/bundle`);
        if (res.ok) bundle = await res.json();
    } catch { /* an older server: one file at a time, below */ }
    if (bundle && categories.every(c => Array.isArray(bundle[c]))) {
        for (const cat of categories) for (const def of bundle[cat]) if (def) _mergeDefinition(cat, def);
        DOM.appProgressBar.style.width = '100%';
        return _afterDefinitions();
    }

    // Many at a time (there are hundreds, one file a block: asked for one after
    // another they were most of a second of the start), merged in the order the
    // manifest lists them — the first of an id is the one kept.
    const AT_ONCE = 24;
    for (const cat of categories) {
        const files = manifest[cat] ?? [];
        for (let i = 0; i < files.length; i += AT_ONCE) {
            const defs = await Promise.all(files.slice(i, i + AT_ONCE).map(async (filePath) => {
                try {
                    const res = await fetch(filePath);
                    return res.ok ? await res.json() : null;
                } catch { return null; /* skip bad file */ }
            }));
            for (const def of defs) if (def) _mergeDefinition(cat, def);
            loaded += defs.length;
            DOM.appProgressBar.style.width = `${Math.round((loaded / total) * 100)}%`;
        }
    }
    return _afterDefinitions();
}

async function _afterDefinitions() {
    // Also load textures and loading texts from legacy gamepack.json if present
    try {
        const res = await fetch('data/gamepack.json');
        if (res.ok) {
            const gp = await res.json();
            loadTextures('-**DEFAULT**-', gp);
            loadLoadingTexts('Vanilla', gp);
            loadTitleBackground(gp);
        }
    } catch { /* fine */ }

    packsLoaded = 1;
}

// (The ids already merged, by category: a thousand blocks looked for one by one in the list was a million comparisons.)
const _mergedIds = { blocks: new Set(), items: new Set() };
function _mergeDefinition(category, def) {
    if (category === 'blocks') {
        if (!_mergedIds.blocks.has(def.id)) { _mergedIds.blocks.add(def.id); mergedGamePackData.blocks.push(def); }
    } else if (category === 'items') {
        if (!_mergedIds.items.has(def.id)) { _mergedIds.items.add(def.id); mergedGamePackData.items.push(def); }
    } else if (category === 'biomes') {
        if (!mergedGamePackData.biomes.find(b => b.name === def.name)) mergedGamePackData.biomes.push(def);
    } else if (category === 'entities') {
        if (!mergedGamePackData.entities.find(e => e.id === def.id)) mergedGamePackData.entities.push(def);
    } else if (category === 'recipes') {
        if (!mergedGamePackData.recipes.find(r => r.id === def.id)) mergedGamePackData.recipes.push(def);
    } else if (category === 'terrain') {
        // World-generation settings (TerrainGenerator); the first of a name wins.
        if (!mergedGamePackData.terrain.find(t => t.name === def.name)) mergedGamePackData.terrain.push(def);
    }
}

// Legacy full-gamepack loader (fallback)
async function loadGamePack(packName) {
    try {
        const path = packName === "-**DEFAULT**-" ? "data/gamepack.json" : `gamepacks/${packName}/gamepack.json`;
        const res  = await fetch(path);
        if (!res.ok) throw new Error(`Failed to load ${packName}`);
        const data = await res.json();
        loadTextures(packName, data);
        loadLoadingTexts(packName === "-**DEFAULT**-" ? 'Vanilla' : packName, data);
        loadTitleBackground(data);
        mergeGamePackWorldData(data);
        packsLoaded++;
    } catch (err) {
        console.error(`GamePack "${packName}" failed to load`, err);
    }
}

function loadTextures(packName, data) {
    if (!data.textures) return;
    for (const [name, p] of Object.entries(data.textures)) {
        if (textures[name]) continue;
        textures[name] = packName === "-**DEFAULT**-" ? `data/${p}` : `gamepacks/${packName}/${p}`;
    }
}

function loadLoadingTexts(displayName, data) {
    if (!Array.isArray(data.loadingText)) return;
    for (const text of data.loadingText) loadingTexts.push({ text, packName: displayName });
}

function mergeGamePackWorldData(data) {
    for (const block  of (data.blocks   ?? [])) _mergeDefinition('blocks',   block);
    for (const biome  of (data.biomes   ?? [])) _mergeDefinition('biomes',   biome);
    for (const item   of (data.items    ?? [])) _mergeDefinition('items',    item);
    for (const entity of (data.entities ?? [])) _mergeDefinition('entities', entity);
    for (const recipe of (data.recipes  ?? [])) _mergeDefinition('recipes',  recipe);
}

function loadTitleBackground(data) {
    if (titleBG !== null || !data.titleScreenBG) return;
    titleBG = data.titleScreenBG;
    document.body.style.background =
        `linear-gradient(${titleBG.angle}deg, ${titleBG.colors.join(", ")})`;
}

/* =========================================================
   GAMEPACKS — the packs a world is played with
   (src/scripts/GamePacks.js does the work; this is when, and what the player
   is asked and shown)

   A world names its packs (world.json "packs", the first with the last word).
   When it is played they are laid down first (preparePacks), and when it is
   left they go (dropPacks): the game's definitions are the merged ones, and
   pack files stand in for the game's, only while that world is open.

   - This machine's world: its packs, from this machine. One that is not here
     any more is asked about: play without it, or not at all.
   - A guest from the network: the host's packs, from the host. The guest is
     told which, and how big, and chooses: download and join, or cancel.
   - A guest of an online game: the same question, asked at the door of the
     room (players.js: joinOnline → onlinePacks), downloaded from the host's
     game through it.
========================================================= */

const _packIds = (raw) => (Array.isArray(raw) ? raw : []).filter(id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,47}$/.test(id)).slice(0, 16);
let _packsAsk = 0;                 // which preparing of packs is the one wanted (a world left meanwhile is not started)
let _newWorldPacks = [];           // New World: the packs chosen, in order
let _worldSettingsPacks = [], _worldSettingsPacksWere = '';
const PACK_CATEGORIES = ['blocks', 'items', 'biomes', 'entities', 'recipes', 'terrain'];

/** The question about GamePacks, and how far a download has got. `ask` resolves true (yes) or false (no). */
const packPrompt = {
    _resolve: null,
    onCancel: null,
    _el: (id) => document.getElementById(id),
    ask({ title, message, packs = [], note = '', yes = 'OK', no = 'Cancel' }) {
        this._resolve?.(false);
        this.onCancel = null;
        this._el('packPromptTitle').textContent = title;
        this._el('packPromptMessage').textContent = message;
        this._el('packPromptNote').textContent = note;
        const list = this._el('packPromptList');
        list.textContent = '';
        for (const p of packs) list.appendChild(_packLine(p));
        list.classList.toggle('hidden', !packs.length);
        this._el('packPromptBar').classList.add('hidden');
        const yesBtn = this._el('packPromptYesBtn'), noBtn = this._el('packPromptNoBtn');
        yesBtn.textContent = yes;
        yesBtn.classList.remove('hidden');
        noBtn.textContent = no;
        this._el('PackPrompt').classList.remove('hidden');
        return new Promise((resolve) => { this._resolve = resolve; });
    },
    _answer(yes) {
        if (this._resolve) { const r = this._resolve; this._resolve = null; if (!yes) this.close(); r(yes); return; }
        if (!yes) this.onCancel?.();       // during a download: stop it
    },
    progress(done, total, text = '') {
        this._el('PackPrompt').classList.remove('hidden');
        this._el('packPromptBar').classList.remove('hidden');
        this._el('packPromptYesBtn').classList.add('hidden');
        this._el('packPromptNoBtn').textContent = 'Cancel';
        const t = Math.max(1, total);
        this._el('packPromptBarFill').style.width = `${Math.min(100, Math.round((done / t) * 100))}%`;
        const P = window.__wwPacks;
        this._el('packPromptNote').textContent = text || `Downloading… ${P.sizeText(done)} of ${P.sizeText(total)}`;
    },
    close() {
        this._el('PackPrompt')?.classList.add('hidden');
        this.onCancel = null;
    },
};

/** A pack as one line of a list: its name, and a little about it. Everything here may have been written by a stranger: text only. */
function _packLine(p) {
    const row = document.createElement('div');
    row.className = 'packLine';
    const name = document.createElement('span');
    name.className = 'packRowName';
    name.textContent = p.name || p.id || 'GamePack';
    const about = document.createElement('span');
    about.className = 'packRowAbout';
    about.textContent = [p.version ? `v${p.version}` : '', p.author ? `by ${p.author}` : '', Number.isFinite(p.size) ? window.__wwPacks.sizeText(p.size) : ''].filter(Boolean).join(' · ');
    row.append(name, about);
    return row;
}

/** What a pack holds, in a few words. */
function _packCountsText(c = {}) {
    const parts = [];
    const add = (n, one, many) => { if (n) parts.push(`${n} ${n === 1 ? one : many}`); };
    add(c.textures, 'texture', 'textures'); add(c.sounds, 'sound', 'sounds'); add(c.blocks, 'block', 'blocks');
    add(c.items, 'item', 'items'); add(c.entities, 'creature', 'creatures'); add(c.recipes, 'recipe', 'recipes'); add(c.biomes, 'biome', 'biomes');
    return parts.join(', ') || 'nothing yet';
}

/**
 * Lay down a world's GamePacks before it is played. Resolves false if it is
 * not to be played after all (the player said no, or the download failed —
 * a guest is then told so, and goes back).
 */
async function preparePacks(world) {
    const P = window.__wwPacks;
    const ids = _packIds(world.packs);
    if (!ids.length) { _unsetPacks(); return true; }
    if (_lanGuest) return _lanGuestPacks(ids);
    const { found, missing } = await P.describe(ids);
    if (missing.length) {
        const one = missing.length === 1;
        const go = await packPrompt.ask({
            title: 'GamePacks missing',
            message: `This world is played with ${one ? 'a GamePack' : 'GamePacks'} this computer does not have: ${missing.join(', ')}. ` +
                     `Play it without ${one ? 'it' : 'them'}? Blocks, items and creatures ${one ? 'it' : 'they'} added are missing until ${one ? 'it is' : 'they are'} added again.`,
            yes: 'Play Without', no: 'Cancel',
        });
        if (!go) return false;
    }
    if (!found.length) { _unsetPacks(); return true; }
    if (P.active && P.active.key === P.keyOf(found)) return true;       // already laid down (a further pane of an online game)
    P.useLocal(found);
    _packsChanged();
    return true;
}

/** A guest from the network: the host's packs, if the player agrees to download them. */
async function _lanGuestPacks(ids) {
    const P = window.__wwPacks;
    const { found, missing } = await P.describe(ids);
    if (missing.length || !found.length) { sessionOver('packsFailed'); return false; }
    const { size, files } = P.sizeOf(found);
    const ok = await packPrompt.ask({
        title: 'This game uses GamePacks',
        message: _packOfferText(found.length),
        packs: found.map(d => ({ id: d.id, name: d.info.name, version: d.info.version, author: d.info.author, size: P.sizeOf([d]).size })),
        note: `To download from the host: ${P.sizeText(size)} (${files} ${files === 1 ? 'file' : 'files'}).`,
        yes: 'Download and Join', no: 'Cancel',
    });
    if (!ok) { sessionOver('packs'); return false; }
    const stop = new AbortController();
    packPrompt.onCancel = () => stop.abort();
    packPrompt.progress(0, size);
    let files_;
    try { files_ = await P.fetchAll(found, { onProgress: (d, t) => packPrompt.progress(d, t), signal: stop.signal }); }
    catch { packPrompt.close(); sessionOver(stop.signal.aborted ? 'packs' : 'packsFailed'); return false; }
    packPrompt.close();
    P.activate(found, files_);
    _packsChanged();
    return true;
}

function _packOfferText(n) {
    return `The host plays this world with ${n === 1 ? 'a GamePack' : `${n} GamePacks`}: ${n === 1 ? 'it changes' : 'they change'} how the game looks or sounds, or add${n === 1 ? 's' : ''} things to it. ` +
           `To join, your game downloads ${n === 1 ? 'it' : 'them'} from the host, and uses ${n === 1 ? 'it' : 'them'} only while you are in this game.`;
}

/**
 * A guest of an online game, at the door: the host's game plays with packs
 * this one does not have. Asked, downloaded through the room and laid down —
 * resolves true; or the player said no — false. (Online.js calls it, from
 * players.js's joinOnline; `fetcher` asks the host's game for bytes.)
 */
async function onlinePacks(offer, fetcher) {
    const P = window.__wwPacks;
    const have = await P.downloaded(offer).catch(() => false);
    const ok = await packPrompt.ask({
        title: 'This game uses GamePacks',
        message: _packOfferText(offer.packs.length),
        packs: offer.packs,
        note: have ? 'You downloaded these a little while ago: there is nothing more to download.' : `To download: up to ${P.sizeText(offer.zsize)} (${offer.files} ${offer.files === 1 ? 'file' : 'files'}), compressed.`,
        yes: have ? 'Join' : 'Download and Join', no: 'Cancel',
    });
    if (!ok) return false;
    const stop = new AbortController();
    packPrompt.onCancel = () => stop.abort();
    packPrompt.progress(0, offer.zsize, 'Asking the host for its GamePacks…');
    try {
        const { packs, files } = await P.download(fetcher, offer, { onProgress: (d, t) => packPrompt.progress(d, t), signal: stop.signal });
        P.activate(packs, files);
        _packsChanged();
        return true;
    } finally { packPrompt.close(); }
}

/** No packs any more (the world was left, or it has none). */
function _unsetPacks() {
    const P = window.__wwPacks;
    if (!P?.active) return;
    P.deactivate();
    _packsChanged();
}
/** … and a world's packs that were still being laid down are not wanted either. */
function dropPacks() {
    _packsAsk++;
    packPrompt._resolve?.(false);
    packPrompt.onCancel?.();
    packPrompt.close();
    _unsetPacks();
}

/** The definitions and pictures of the game as it is now: with the packs in use, or without. */
function _packsChanged() {
    const P = window.__wwPacks;
    const defs = P?.active?.defs ?? P?.base;
    if (defs) for (const cat of PACK_CATEGORIES) mergedGamePackData[cat] = [...(defs[cat] ?? [])];
    _creativeCache = null;
    _creativeSlots.clear();
    _rebuildIcons();
    _swapPageImages();
    try { refreshHotbarUI(); } catch { /* not in a world */ }
}

/** The item and block pictures, over again: a pack may change what they are, or what they are drawn with. */
function _rebuildIcons() {
    _iconsGen++;
    for (const k of Object.keys(_itemIcons)) delete _itemIcons[k];
    for (const k of Object.keys(_blockColorIcons)) delete _blockColorIcons[k];
    _buildBlockColorIcons();
    const a = window.__wwPacks?.active, has = window.__wwHasAsset ?? (() => false);
    const redraw = new Set();
    if (a) {
        for (const b of mergedGamePackData.blocks ?? []) {
            if (!b?.name) continue;
            const files = [b.texture, ...Object.values(b.textures ?? {})].filter(f => typeof f === 'string');
            if (a.changed.blocks?.has(b.id) || files.some(f => has(`data/textures/blocks/${f}`))) redraw.add(b.name.toLowerCase());
        }
    }
    const own = new Set((mergedGamePackData.items ?? []).filter(it => it.icon).map(it => it.id));
    for (const [id, url] of Object.entries(_shapeIconsBase)) if (!own.has(id) && !redraw.has(id)) _itemIcons[id] = url;
    if (redraw.size) _buildShapeIcons(true, redraw);
}

/** The page's own pictures of the game's files (the hearts, the logo): a pack's, while it stands in for them. */
function _swapPageImages() {
    const to = window.__wwAsset ?? ((s) => s);
    for (const img of document.querySelectorAll('img[src*="data/textures/UI/"], img[data-base-src]')) {
        if (!img.dataset.baseSrc) img.dataset.baseSrc = img.getAttribute('src');
        const want = to(img.dataset.baseSrc);
        if (img.getAttribute('src') !== want) img.src = want;
    }
}

// ── Choosing packs: New World, and World Settings ────────────────────────────

let _installedPacks = null;
async function _loadInstalledPacks(fresh = false) {
    if (!fresh && _installedPacks) return _installedPacks;
    try { _installedPacks = await window.__wwPacks.list(); } catch { _installedPacks = []; }
    return _installedPacks;
}

/**
 * The packs this machine has, each to be turned on for a world, and the ones
 * turned on in order (the first has the last word). `chosen` is changed in
 * place. `keepMissing`: a pack the world names that is not here is shown, to
 * be taken off.
 */
async function renderPackPicker(container, chosen, { keepMissing = false } = {}) {
    if (!container) return;
    container.textContent = '';
    const list = await _loadInstalledPacks(true);
    const byId = new Map(list.map(p => [p.id, p]));
    const draw = () => {
        container.textContent = '';
        const order = [...chosen, ...list.map(p => p.id).filter(id => !chosen.includes(id))];
        let shown = 0;
        for (const id of order) {
            const p = byId.get(id), on = chosen.includes(id);
            if (!p && !(keepMissing && on)) continue;
            shown++;
            const row = document.createElement('div');
            row.className = `packRow${on ? ' on' : ''}`;
            const toggle = document.createElement('label');
            toggle.className = 'settingsToggle';
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.checked = on;
            const track = document.createElement('span');
            track.className = 'track';
            toggle.append(box, track);
            box.addEventListener('change', () => {
                const i = chosen.indexOf(id);
                if (box.checked && i < 0) chosen.push(id);
                else if (!box.checked && i >= 0) chosen.splice(i, 1);
                draw();
            });
            const text = document.createElement('div');
            text.className = 'packRowText';
            const line = _packLine(p ? { name: p.name, version: p.version, author: p.author, size: p.size } : { name: id });
            const about = document.createElement('span');
            about.className = 'packRowAbout';
            about.textContent = p ? _packCountsText(p.counts) : 'Not on this computer: played without it';
            if (!p) about.classList.add('warn');
            text.append(line, about);
            row.append(toggle, text);
            if (on && chosen.length > 1) {
                const i = chosen.indexOf(id);
                for (const [act, label, title] of [['up', '▲', 'Higher: has the last word over the packs below'], ['down', '▼', 'Lower']]) {
                    const b = document.createElement('div');
                    b.className = `menuButton small${(act === 'up' ? i === 0 : i === chosen.length - 1) ? ' cannot' : ''}`;
                    b.textContent = label;
                    b.title = title;
                    b.addEventListener('click', () => {
                        const j = act === 'up' ? i - 1 : i + 1;
                        if (j < 0 || j >= chosen.length) return;
                        [chosen[i], chosen[j]] = [chosen[j], chosen[i]];
                        draw();
                    });
                    row.appendChild(b);
                }
            }
            container.appendChild(row);
        }
        if (!shown) {
            const none = document.createElement('div');
            none.className = 'formNote';
            none.textContent = 'No GamePacks yet. Add them in Settings → Game → GamePacks.';
            container.appendChild(none);
        } else if (chosen.length > 1) {
            const note = document.createElement('div');
            note.className = 'formNote';
            note.textContent = 'Where two packs change the same thing, the higher one wins.';
            container.appendChild(note);
        }
    };
    draw();
}

// ── Settings → Game → GamePacks ──────────────────────────────────────────────

async function openGamePacks() {
    document.getElementById('GamePacksScreen')?.classList.remove('hidden');
    await _renderGamePacks();
}

async function _renderGamePacks() {
    const body = document.getElementById('packsList');
    if (!body) return;
    body.textContent = '';
    const list = await _loadInstalledPacks(true);
    for (const p of list) {
        const card = document.createElement('div');
        card.className = 'packCard';
        const head = document.createElement('div');
        head.className = 'packCardHead';
        head.appendChild(_packLine({ name: p.name, version: p.version, author: p.author, size: p.size }));
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = p.builtin ? 'Comes with the game' : 'Added';
        head.appendChild(tag);
        if (!p.builtin) {
            const del = document.createElement('div');
            del.className = 'menuButton small danger';
            del.textContent = 'Delete';
            del.addEventListener('click', () => openConfirm('Delete GamePack', `Delete "${p.name}"? Worlds that use it are played without it until it is added again.`, async () => {
                try {
                    const res = await fetch(`${SERVER_URL}/api/gamepacks/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
                    showNotice(res.ok ? `"${p.name}" was deleted.` : 'It could not be deleted.');
                } catch { showNotice('It could not be deleted.'); }
                _renderGamePacks();
            }));
            head.appendChild(del);
        }
        card.appendChild(head);
        const about = document.createElement('div');
        about.className = 'packRowAbout';
        about.textContent = _packCountsText(p.counts);
        card.appendChild(about);
        if (p.description) {
            const d = document.createElement('div');
            d.className = 'packRowDesc';
            d.textContent = p.description;
            card.appendChild(d);
        }
        if (p.problems?.length) {
            const w = document.createElement('div');
            w.className = 'packRowAbout warn';
            w.textContent = `Some of it was left out: ${p.problems.slice(0, 3).join('; ')}${p.problems.length > 3 ? ` (and ${p.problems.length - 3} more)` : ''}`;
            card.appendChild(w);
        }
        body.appendChild(card);
    }
    if (!list.length) {
        const none = document.createElement('div');
        none.className = 'formNote';
        none.textContent = 'No GamePacks yet. Import one (a .zip of a GamePack folder), or put its folder in your GamePacks folder.';
        body.appendChild(none);
    }
    const stats = await window.__wwPacks.cache.stats().catch(() => null);
    const note = document.getElementById('packsCacheNote');
    if (note) note.textContent = stats?.files ? `Downloaded from other players' online games, kept for a while so joining again costs nothing: ${window.__wwPacks.sizeText(stats.bytes)}.` : '';
    document.getElementById('packsClearBtn')?.classList.toggle('hidden', !stats?.files);
}

async function _importGamePack(file) {
    if (!file) return;
    showNotice(`Adding "${file.name}"…`);
    try {
        const res = await fetch(`${SERVER_URL}/api/gamepacks/import?name=${encodeURIComponent(file.name)}`, {
            method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file,
        });
        const r = await res.json().catch(() => ({}));
        if (!res.ok) openMessage('GamePack not added', r.error ?? 'That file could not be added as a GamePack.');
        else showNotice(`"${r.pack?.name ?? r.id}" was ${r.replaced ? 'updated' : 'added'}.${r.skipped ? ` (${r.skipped} files in it that a GamePack does not use were left out.)` : ''}`);
    } catch { openMessage('GamePack not added', 'The file could not be sent to the game.'); }
    _renderGamePacks();
}

document.addEventListener('DOMContentLoaded', () => {
    const on = (id, fn, ev = 'click') => document.getElementById(id)?.addEventListener(ev, fn);
    on('packPromptYesBtn', () => packPrompt._answer(true));
    on('packPromptNoBtn', () => packPrompt._answer(false));
    on('settingGamePacks', () => openGamePacks());
    on('packsCloseBtn', () => document.getElementById('GamePacksScreen')?.classList.add('hidden'));
    on('packsImportBtn', () => document.getElementById('packsImportFile')?.click());
    on('packsImportFile', (e) => { const f = e.target.files?.[0]; e.target.value = ''; _importGamePack(f); }, 'change');
    on('packsFolderBtn', async () => {
        try {
            const r = await (await fetch(`${SERVER_URL}/api/gamepacks/open`, { method: 'POST' })).json();
            if (!r.opened) openMessage('Your GamePacks folder', `Put a GamePack's folder here, and it is listed: ${r.dir}`);
        } catch { showNotice('The folder could not be opened.'); }
    });
    on('packsClearBtn', async () => { await window.__wwPacks.cache.clear(); showNotice('Downloaded GamePacks were cleared.'); _renderGamePacks(); });
    on('newWorldPacksManage', () => openGamePacks());
});

/* =========================================================
   GAME CONTROL
========================================================= */

function resumeGame() {
    // Don't clear `paused` here — let pointerlockchange do it once the lock is
    // actually re-acquired. requestGameLock retries through the post-Esc cooldown,
    // and the pause screen stays up until the lock truly sticks (no limbo state).
    requestGameLock();
    // With a controller there is no lock to wait for (a page can only take
    // the pointer in answer to a click or a key), and play does not need one.
    if (window.__wwPad?.active) paused = false;
}

async function leaveWorld(over = false) {
    const wasIn = gameStarted;
    gameStarted = false;
    paused = false;
    activeWorld = null;
    _loadingActive = false;            // cancel any in-progress load reveal
    clearTimeout(_loadFallbackTimer);
    stopLoadingTextRotation();
    if (document.pointerLockElement) document.exitPointerLock();
    callWorldJS("quitWorld");
    dropPacks();                 // the world's GamePacks go with it
    // Out of an online game somebody else hosted: this player is their own again.
    _onlineGuest = false;
    document.body.classList.toggle('isGuest', isGuest());
    DOM.gameScreen.classList.add("hidden");
    DOM.pauseScreen.classList.add("hidden");
    DOM.deathScreen?.classList.add("hidden");
    DOM.interactivePanel?.classList.add("hidden");
    DOM.inventoryScreen?.classList.add("hidden");
    DOM.creativeInvPanel?.classList.add("hidden");
    DOM.clickToPlay?.classList.add("hidden");
    _invCursor = null;
    _hideCursorItem();
    _chest = null;
    _chestAsk++;
    _menuOpen = false;
    _dead = false;
    _escLock = 0;
    DOM.loadingContainer.classList.add("hidden");
    DOM.titleLogo.classList.remove("hidden");
    DOM.logo.classList.remove("Loading");
    DOM.loadingBar.style.width = "0%";
    document.getElementById('PlayersScreen')?.classList.add('hidden');
    document.getElementById('CharacterScreen')?.classList.add('hidden');
    window.__wwCharacter?.hide();
    if (isGuest()) {
        // Someone else's world: there is no menu of this player's to go back to.
        DOM.titleLogo.classList.add("hidden");
        if (!over && wasIn) sessionOver('left');
        return;
    }
    splitManager()?.closeAll();              // the other players on this screen were in this world
    window.__wwSound?.playMusic(MENU_MUSIC);
    showWorldList();
    startMenuWorld('worlds');
    // A newer version found while the world was being played: now is the time to say so.
    setTimeout(maybeAskUpdate, 800);
}

/* =========================================================
   MAIN LOOP
========================================================= */

let _lastFrameTime = 0;
let _nextFrameAt = 0;      // when the next frame is due under a frame-rate cap (0 = now)
let _fpsEnabled = false;
let _fpsAccum = 0, _fpsFrames = 0, _fpsTimer = 0;
let _loadingActive = false;
let _loadFallbackTimer = null;
let _loopActive = false;   // prevents two animation loops running after a world switch

// Frame-rate limits while nobody is playing. The world behind the pause
// screen, a menu or the death screen is dimmed and nearly still, and a window
// in the background is not being looked at — but without these the GPU draws
// it as often, and runs as hot, as in play. Never while the loading screen is
// up: new terrain is installed a frame at a time.
const MENU_FPS       = 30;   // pause screen (and settings from it), inventory, crafting, death
const BACKGROUND_FPS = 15;   // the game window does not have focus, or is hidden
// "Has focus" is the whole window's: of a split screen's frames only one has
// the keyboard, and the others are being played all the same.
function appFocused() {
    try { return window.top.document.hasFocus(); } catch { return document.hasFocus(); }
}

/** The frame-rate cap right now (0 = none): the player's, or lower while idle. */
function frameCap() {
    // __wwNoIdleCap: the render benchmark measures play, where headless has no
    // pointer lock and so sits on the pause screen.
    if (_loadingActive || window.__wwNoIdleCap) return _maxFps;
    const idle = (document.hidden || !appFocused()) ? BACKGROUND_FPS
               : (paused || _menuOpen) ? MENU_FPS : 0;
    return idle && (_maxFps === 0 || idle < _maxFps) ? idle : _maxFps;
}

function startLoop() {
    if (_loopActive) return;
    _loopActive = true;
    requestAnimationFrame(gameLoop);
}

function gameLoop(timestamp) {
    if (!gameStarted) { _loopActive = false; return; }
    // Frame-rate cap: skip display refreshes until the next frame is due. Each
    // frame is due one interval after the last one was due, not after it ran,
    // so a cap that does not divide the display's refresh rate (60 on 144 Hz)
    // still averages out to the cap rather than to the next lower divisor (48).
    // The 2 ms of slack stops a 60 cap on a 60 Hz display from dropping every
    // other frame. dt below is measured from the last frame actually run.
    const cap = frameCap();
    if (cap > 0 && _nextFrameAt && timestamp && timestamp < _nextFrameAt - 2) {
        requestAnimationFrame(gameLoop);
        return;
    }
    if (cap > 0 && timestamp) {
        const interval = 1000 / cap;
        // Behind by a whole frame (a stall, or the cap just changed): restart
        // the schedule from now instead of rushing frames to catch up.
        _nextFrameAt = _nextFrameAt && timestamp - _nextFrameAt < interval
            ? _nextFrameAt + interval : timestamp + interval;
    } else {
        _nextFrameAt = 0;
    }
    // `timestamp` is undefined on the first (manual) call and when _lastFrameTime
    // was reset; in both cases fall back to a nominal frame so dt is never NaN.
    const dt = (_lastFrameTime && timestamp)
        ? Math.min((timestamp - _lastFrameTime) / 1000, 0.1)
        : 0.016;
    _lastFrameTime = timestamp ?? 0;

    if (_fpsEnabled) _updateFps(dt);

    // Pause/resume is handled by the pointerlockchange + Escape listeners — the
    // loop only reads the state. Hotbar number keys only while actively playing.
    if (!paused && !_menuOpen) handleHotbarKeys();

    updateUIVisibility();
    worldTick(dt);
    requestAnimationFrame(gameLoop);
}

function _updateFps(dt) {
    _fpsAccum += dt; _fpsFrames++; _fpsTimer += dt;
    if (_fpsTimer >= 0.5) {
        const fps = Math.round(_fpsFrames / _fpsAccum);
        const el = document.getElementById('fpsCounter');
        if (el) el.textContent = `FPS: ${fps}`;
        _fpsAccum = 0; _fpsFrames = 0; _fpsTimer = 0;
    }
}

function handleHotbarKeys() {
    for (let i = 0; i < 10; i++) {
        if (KEYS[`Digit${i === 9 ? 0 : i + 1}`]) {
            updateHotbarSelection(i);
        }
    }
}

let _looseSince = 0;       // when the pointer was first found not held while playing (0: it is held, or is not wanted)

function updateUIVisibility() {
    const isSpectator = activeWorld?.gameMode === 'SPECTATOR';
    DOM.pauseScreen.classList.toggle("hidden", !paused || _menuOpen);
    DOM.gameUI.classList.toggle("hidden", (paused && !_menuOpen) || isSpectator);
    // Playing, but the browser has not given the pointer: say what takes it.
    // (Not at once — a menu closing is in this state for a moment on its way back to play.)
    const loose = pointerLoose() && !window.__wwPad?.active && !_escLock;
    if (!loose) _looseSince = 0;
    else if (!_looseSince) _looseSince = performance.now();
    DOM.clickToPlay?.classList.toggle("hidden", !(loose && performance.now() - _looseSince > 700));
}

// A button says so when it is pressed (the mouse, or a controller's A).
document.addEventListener('click', (e) => {
    if (e.target.closest?.('.menuButton, .tile, .nameplate, .segBtn, .settingsTab, .worldCard, .recipeListItem, .settingsToggle, .invGridSlot')) {
        window.__wwSound?.play('click', { volume: 0.5, vary: 0.03 });
    }
}, true);

/* =========================================================
   CONFIRM DIALOG
========================================================= */

function openConfirm(title, message, task) {
    DOM.confirmMessage.textContent = message;
    DOM.confirmTitle.textContent = title;
    DOM.confirmPopup.classList.remove('messageOnly');
    DOM.confirmYes.textContent = 'Yes';
    document.getElementById('confirmNo')?.classList.remove('hidden');
    DOM.confirmYes.onclick = () => { task(); DOM.confirmPopup.classList.add("hidden"); };
    DOM.confirmPopup.classList.remove("hidden");
}

function closeGame() {
    openConfirm("Quit Game", "Would you like to close Wonder World?", () => {
        safeToClose = true;
        if (window.parent) window.parent.postMessage("closeGame", "*");
        window.close();
    });
}

/* =========================================================
   WORLD / ENGINE BRIDGE
========================================================= */

// `paused`: the pause menu is up, so the clock and the weather stand still.
function worldTick(dt) { callWorldJS("tick", { dt, paused }); }

function callWorldJS(eventName, data = {}) {
    const event = new Event("WorldJS_" + eventName);
    event.data = data;
    document.dispatchEvent(event);
}

/* =========================================================
   UTILITIES
========================================================= */

function escapeHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function hashString(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = (h * 0x01000193) >>> 0; }
    return h & 0x7FFFFFFF;
}
