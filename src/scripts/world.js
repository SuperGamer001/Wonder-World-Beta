/**
 * world.js — Render layer + gameplay systems
 *
 * Responsibilities:
 *   • Three.js scene, camera, renderer, lighting
 *   • First-person player controls via PlayerPhysics (AABB, gravity, jump, creative fly)
 *   • Block selection outline + block breaking with tool-speed / hardness
 *   • Right-click: block placement or interactive block UI open
 *   • Survival stats: hunger/energy drain, fall damage, death/respawn
 *   • Attack charge bar, entity hitting
 *   • Water simulation via WaterSimulator
 *   • Mob spawning, AI, and dropped-item pickup via EntityManager
 *   • Crafting via CraftingSystem (opened from interactive blocks)
 *   • Chunk lifecycle via ChunkManager; persistence via WorldClient
 */

import * as THREE from 'three';

import { buildRegistryFromGamePack, FLUID_SOURCE, FLUID_FALL, WATER_SURFACE } from './engine/BlockRegistry.js';
import { facingOf, OPPOSITE, FACING_DIR, LEFT_OF } from './engine/BlockShapes.js';
import { treeBlocks, TREE_INTO_AIR }         from './workers/StructurePlacer.js';
import { REACH }                             from './engine/net/OnlineProtocol.js';
import { buildItemRegistryFromGamePack }     from './engine/ItemRegistry.js';
import { WorldState }                        from './engine/WorldState.js';
import { WorkerPool }                        from './engine/WorkerPool.js';
import { ChunkManager }                      from './engine/ChunkManager.js';
import { WorldClient }                       from './engine/WorldClient.js';
import { ChunkData, CHUNK_SIZE, CHUNK_SIZE_Y, WORLD_MIN_Y, CHUNK_SHIFT } from './engine/ChunkData.js';
import { PlayerPhysics, PLAYER_HALF_W, PLAYER_HEIGHT } from './engine/PlayerPhysics.js';
import { Inventory }                         from './engine/Inventory.js';
import { raycast }                           from './engine/Raycast.js';
import { WaterSimulator, IN_GROUND_FILL }    from './engine/WaterSimulator.js';
import { EntityManager }                     from './engine/EntityManager.js';
import { CraftingSystem }                    from './engine/CraftingSystem.js';
import { SmoothTerrain, gentleRadius, SMOOTH_DEEP, KIND_MESH, KIND_EMPTY } from './engine/SmoothShape.js';
import { Geography }                         from './workers/Geography.js';
import { BiomeSet, biomesOf, TINT_PAINTED }  from './workers/Biomes.js';
import { Geography as GeographyV2 }          from './workers/legacy/v2/Geography.js';
import { BiomeSet as BiomeSetV2 }            from './workers/legacy/v2/Biomes.js';
import { normaliseFlat }                     from './engine/FlatWorld.js';
import { ShadowMapper, SHADOW_LAYER, SHADOW_GLSL } from './Shadows.js';
import { SKY_MAX, SKY_FALLOFF, SKY_MIN, SUN_AMBIENT, SUN_TOP } from './engine/Sun.js';
import { MESH_VERT_GLSL, NO_LAYER }          from './engine/MeshFormat.js';
import { Particles, PARTICLE_LEVELS }        from './Particles.js';
import { Explosions }                       from './Explosions.js';
import { Atmosphere }                        from './Atmosphere.js';
import { ATMOS_GLSL, OUTPUT_GLSL, CLOUD_VEIL_GLSL, UNDER_GLSL, UNDER_LENS } from './AtmosGLSL.js';
import { UnderwaterView }                    from './Underwater.js';
import { PostFX }                            from './PostFX.js';
import { FarTerrain, MASK as FAR_MASK }      from './FarTerrain.js';
import { SectionVisibility, sectionOf, SECTIONS, SECTION_SIZE } from './engine/Visibility.js';
import { EDIT_EMPTY, FAR_WATER_ALPHA }       from './workers/FarTiles.js';
import { BLOCK_TEX_LAYERS, BLOCK_FACE_MAP, blockTextureLayers } from './engine/BlockTextures.js';
import { assetUrl } from './engine/Assets.js';
import { makeStructure, packStructure, unpackStructure, solidCount, toBase64, fromBase64, StructureError, STRUCT_MOST, STRUCT_CELLS_MOST, STRUCT_REACH } from './engine/StructureFile.js';
import './GamePacks.js';        // window.__wwPacks, for main.js (not a module)
import { sound, blockSoundFamily }           from './Sound.js';
import { GameSounds }                        from './GameSounds.js';
import { PlayerModel, DEFAULT_SKIN }         from './PlayerModel.js';
import { Hands }                             from './Hands.js';
import { Multiplayer }                       from './engine/Multiplayer.js';
import { online }                            from './Online.js';
import { packChunk, packEdits }              from './engine/net/ChunkCodec.js';
import { ChunkStatus }                       from './engine/net/OnlineProtocol.js';
import { RemotePlayers, packState }          from './Players.js';
import { CommandRunner, cleanChat, entityMatches } from './engine/Commands.js';
import { WEATHER_IDS }                       from './engine/Weather.js';
import { DAY_LENGTH }                        from './engine/DayCycle.js';

// The page is served by the game server itself, so derive both URLs from the
// current origin. The server now binds an OS-assigned port (a fixed 3000 meant
// the desktop app silently failed to launch whenever something else held it),
// so nothing may assume a port number. The literal is only a fallback for
// opening the page directly off disk during development.
const SERVER_URL   = (typeof location !== 'undefined' && location.origin && location.origin !== 'null')
    ? location.origin
    : 'http://127.0.0.1:3000';
const WS_URL       = SERVER_URL.replace(/^http/, 'ws');
const AUTO_SAVE_MS = 5 * 60 * 1000;
const SAVE_TRICKLE_MS = 1000;    // between the few chunks saved as the game goes (ChunkManager.saveSome) …
const SAVE_TRICKLE_MOST = 64;    // … at most this many each time: a region's worth (7 MB, a few milliseconds)
let _trickleAt = 0;
const CAMERA_HEIGHT = 1.6;
// Rings on the water (_ripple): how many the shader draws at once, how long one lasts, how fast it spreads.
const RIPPLE_N = 12, RIPPLE_LIFE = 2.4, RIPPLE_SPEED = 1.3;
const INTERACT_REACH = 4.5;
const SEA_LEVEL    = 64;                              // matches TerrainGenerator
const WORLD_MAX_Y  = WORLD_MIN_Y + CHUNK_SIZE_Y - 1;  // top of the world

// ── Three.js singletons ───────────────────────────────────────────────────────

let scene, camera, renderer;
let ambientLight, sunLight;

// ── Engine singletons ─────────────────────────────────────────────────────────

let worldState   = null;
let workerPool   = null;
let chunkManager = null;
let worldClient  = null;
let _blockReg    = null;
let _itemReg     = null;
let _physics     = null;
let _inventory   = null;
let _water       = null;
let _entities    = null;
let _crafting    = null;
let _sounds      = null;   // GameSounds — per world
let _playerModel = null;   // PlayerModel — the player's own body, per world
let _hands = null;         // Hands — and its hands, seen in first person
const SHOW_HANDS = false;  // … not for now: they did not look right (the player's own word)
let _skin        = { ...DEFAULT_SKIN };   // the look the player chose (the Character screen)
let _playerName  = '';                    // … and their name, for other players to see
let _playerKey   = '';                    // … and who they are whatever they are called (main.js: the key of their name's hidden code)
let _mp          = null;   // Multiplayer — this world's session (a session of one, alone)
let _others      = null;   // RemotePlayers — the other players, as drawn here
let _loadToken   = 0;      // which load of a world is the one wanted (startWorldLoad)
let _warming     = 0;      // performance.now() when a world began to load and its shaders were not ready yet: nothing is drawn (_prepareShaders); 0 when they are
let _guest       = false;  // this world is someone else's: our own state file, and no say over the world
let _worldName   = '';     // what it is called (a screenshot is named after it)
let _stateKey    = '';     // … and which file that is (the server's ?player=)
let _remote      = false;  // … and on a machine this one cannot reach: an online game (see *Online*, below)
let _gamepack    = null;   // the gamepack data the world was loaded with (its fingerprint goes to the online server)
let _reader      = null;   // WorldClient — the host's own line for reading saved chunks for its online guests
let _pendingSig  = '';     // what of pendingChanges the server was last sent (see _savePendingEdits)
let _autoSaveTimer = null;
let _wasLocked     = false;

// Hidden per-world setting: 'smooth' (the default for new worlds) or 'blocky'.
// Read once from the world's metadata when the world starts loading and fixed
// for the session — it decides which mesher the workers build and which
// collision the player uses, neither of which can be swapped under a running
// world. 'blocky' below is only the no-world / unrecorded fallback; new worlds
// get their style from TERRAIN_STYLE in server/server.js.
let _terrainStyle  = 'blocky';
// The world's hidden gentle-ground radius (world.json `gentleRadius`, 0 … 10,
// 4 when it has none): how far a smooth slope's corners look for the steps
// either side, and how wide a ramp the edge of a step becomes (SmoothShape.js,
// "Slopes"). 0 is a world of plain blocks: it loads blocky.
let _gentle        = 4;
let _smooth        = null;   // SmoothTerrain collider — smooth worlds only
// The world generator version the world was made with (TerrainGenerator.js
// WORLD_GEN; 1 = workers/legacy/). From the world's world.json.
let _worldGen      = 1;

// ── Materials ─────────────────────────────────────────────────────────────────

const chunkMeshes = new Map();

// Every chunk mesh hangs under this group, not under the scene itself. Chunks
// never move, so each mesh's world matrix is set once when it is made
// (_addChunkMesh) and the group's updateMatrixWorld does nothing: Three.js
// otherwise walks every mesh in the scene on each render() — twice a frame
// with shadows on — to find that nothing changed.
const chunkGroup = new THREE.Group();
chunkGroup.matrixAutoUpdate = false;
chunkGroup.updateMatrixWorld = () => {};

// The chunks' opaque meshes hang here, apart: in the view they are drawn by
// _drawChunksDirect, not by Three.js, so this group is shown only for the
// shadow pass (_cullShadowChunks) — and in the view only with the direct path
// switched off (window.__wwDirectChunks(false)). Left in the scene, Three.js
// would walk past every one of them on each render() to find it hidden.
const opaqueGroup = new THREE.Group();
opaqueGroup.matrixAutoUpdate = false;
opaqueGroup.updateMatrixWorld = () => {};
opaqueGroup.visible = false;

// ── What a chunk draw does not need to repeat ────────────────────────────────
// Every chunk has its own materials (for its light textures), and Three.js
// uploads a material's whole uniform list whenever the material changes — so
// each chunk draw re-sent some eighty uniforms of fog, sky, weather and shadow
// state that are the same for all of them. That was the largest single cost
// of submitting a frame, ahead of the draw calls themselves.
//
// Uniforms belong to the GL program, and all chunk materials of one kind
// (opaque, transparent) run the same program. So a chunk's materials carry
// only what differs per chunk, plus the samplers (_chunkLight), and one
// "primer" mesh per kind — a single degenerate triangle with the full uniform
// set, sorted ahead of everything else — uploads the shared state once per
// render() before any chunk of its kind is drawn (_makePrimers).
//
// Samplers stay in every chunk material because a sampler takes its texture
// unit from its place in the material's upload: left out, the shared textures
// would keep the primer's units while a chunk's light textures took the same
// ones. _perDrawUniforms picks them out of chunkUniforms by value, so a
// sampler added to the shared GLSL later is covered without a change here.
let _perDraw     = null;   // the shared uniforms every chunk material still carries
let _primers     = [];     // the primer meshes, in the scene while a world is loaded
let _primerLight = null;   // a light texture for them to bind

/** The uniforms of `uniforms` that must be set on every draw: samplers (a texture, or not set yet). */
function _perDrawUniforms(uniforms) {
    const out = {};
    for (const [name, u] of Object.entries(uniforms)) {
        if (u.value == null || u.value.isTexture) out[name] = u;
    }
    return out;
}

function _opaqueChunkMaterial(uniforms) {
    return new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3, uniforms,
        vertexShader: CHUNK_VERT, fragmentShader: CHUNK_FRAG,
    });
}

function _transparentChunkMaterial(uniforms) {
    return new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3, uniforms,
        vertexShader: CHUNK_VERT, fragmentShader: CHUNK_TRANSP_FRAG,
        transparent: true, depthWrite: false,
        // Front faces only. The mesher puts every face of water and ice in
        // twice, once facing each way, so the surface is still there from
        // underneath — and culling the faces turned away is what lets it give
        // them an order that is back to front from any viewpoint
        // (GreedyMesher._orderTranslucent). Chunks are ordered in _cullChunks.
        side: THREE.FrontSide,
    });
}

/** A geometry with the chunk meshes' attributes and one triangle: all zeros (nothing drawn) unless `tri`. */
function _chunkTriangle(tri) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tri ? [0, 0, 0, 1, 0, 0, 0, 0, 1] : 9), 3));
    geo.setAttribute('tint',     new THREE.BufferAttribute(new Uint8Array(12).fill(255), 4, true));
    geo.setAttribute('uv',       new THREE.BufferAttribute(new Uint16Array(6), 2, true));
    geo.setAttribute('nrm',      new THREE.BufferAttribute(new Int8Array([0, 127, 0, 0, 0, 127, 0, 127, 0, 127, 0, 0]), 4, true));
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array([0, 1, 2]), 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
    return geo;
}

/** The primer meshes for the current chunkUniforms (see above). */
function _makePrimers() {
    _primerLight = _emptyLightTexture();
    const uniforms = {
        ...chunkUniforms,
        uLight:    { value: _primerLight },
        uBlock:    { value: _noBlockLight },
        uChunk:    { value: _chunkUniform() },
    };
    const geo = _chunkTriangle(false);
    for (const material of [_opaqueChunkMaterial(uniforms), _transparentChunkMaterial(uniforms)]) {
        const mesh = new THREE.Mesh(geo, material);
        mesh.frustumCulled = false;
        // First in its pass: both the opaque sort (see setOpaqueSort) and
        // Three.js's transparent sort order by renderOrder before depth.
        mesh.renderOrder = -1e9;
        scene.add(mesh);
        _primers.push(mesh);
    }
    // Straight after the opaque primer — its program in use, every shared
    // uniform and sampler set — the opaque chunks are drawn (_drawChunksDirect).
    _primers[0].onAfterRender = (r, s, c, g, material) => _drawChunksDirect(r, material);
}

function _disposePrimers() {
    for (const mesh of _primers) { scene.remove(mesh); mesh.material.dispose(); }
    _primers[0]?.geometry.dispose();
    _primers = [];
    _primerLight?.dispose();
    _primerLight = null;
    _perDraw = null;
}

// True inside the main renderer.render() of _render().
let _viewPass = false;

// The chunk shaders read neither modelViewMatrix nor normalMatrix (CHUNK_VERT
// works from uChunkRel), but Three.js still composes both for every object it
// draws. In the view pass a chunk mesh's own two matrices skip that; the
// shadow pass, whose depth shader does use modelViewMatrix, gets the real ones.
const _mat4Multiply = THREE.Matrix4.prototype.multiplyMatrices;
const _mat3Normal   = THREE.Matrix3.prototype.getNormalMatrix;
function _chunkModelView(a, b) { return _viewPass ? this : _mat4Multiply.call(this, a, b); }
function _chunkNormalMatrix(m) { return _viewPass ? this : _mat3Normal.call(this, m); }

// ── Block texture atlas ───────────────────────────────────────────────────────

// The layers and face map in use for the loaded world (engine/BlockTextures.js:
// the built-in ones plus a layer for every texture a block's JSON names).
// Rebuilt at each world load from that world's registry.
let _texLayers = BLOCK_TEX_LAYERS.slice();
let _faceMap   = { ...BLOCK_FACE_MAP };
// Leaves sway in the wind: the built-in leaves layer (uSwayLayer), and the
// contiguous run of layers added for other blocks flagged `leaves`.
let _swayRange = [-10, -10];

function _extendBlockTextures(reg) {
    ({ layers: _texLayers, faceMap: _faceMap, swayRange: _swayRange } = blockTextureLayers(reg));
}

// GLSL 300 es shaders (Three.js injects the version + built-in uniforms automatically)
// Three.js automatically injects `position`, `normal`, `uv` before our code,
// so we only declare our custom attributes here. The surface normal comes in
// our own `nrm` (four signed bytes: the normal and the block's glow), not in
// Three.js's `normal`, which would be three floats.
//
// A custom ShaderMaterial gets no fog from Three.js automatically; the fragment
// stage applies it from vWorldPos (applyFog). Without it chunks pop in hard at
// the render-distance edge.
//
// Leaves sway in the wind (uWind, from the weather). The displacement depends
// only on world position, so corners shared by neighbouring quads move together
// and the canopy never cracks apart. The shadow depth pass does not sway —
// shadows of leaves stay put, which reads fine.
//
// Chunk meshes are only ever translated, so instead of Three.js's per-object
// matrices the shader takes uChunkRel: the chunk's origin relative to the
// camera, worked out in double precision on the CPU each frame (_viewChunks).
// The shader never reads modelMatrix or modelViewMatrix, so Three.js uploads
// neither — two 4×4 matrix uploads per draw were the single largest cost of
// submitting a frame. Positions stay camera-relative until projection, so this
// is as precise far from the origin as the matrices were.
// What differs from chunk to chunk, besides its two light textures, is one
// uniform: eight floats, one upload per draw. As three uniforms (a vec3 and two
// vec2) it was up to three GL calls for every chunk drawn. The names the
// shaders use are kept as macros.
//   uChunkRel  the chunk's origin relative to the camera (_viewChunks)
//   uChunkTile the chunk's place in a 64 × 64-chunk tile of the world, as
//              x + 64·z — see tilePos() in CHUNK_COMMON
//   uLightY    the sky-light volume's first level (chunk-local y) and height
//   uBlockY    the block-light volume's; height 0 = none reaches this chunk
const CHUNK_UNIFORM_GLSL = `
uniform vec4 uChunk[2];
#define uChunkRel  (uChunk[0].xyz)
#define uChunkTile (uChunk[0].w)
#define uLightY    (uChunk[1].xy)
#define uBlockY    (uChunk[1].zw)
`;
// Offsets into a chunk's uChunk array.
const U_REL = 0, U_TILE = 3, U_LIGHT_Y0 = 4, U_LIGHT_H = 5, U_BLOCK_Y0 = 6, U_BLOCK_H = 7;
const TILE_CHUNKS = 64;   // chunks along a side of the tile tilePos() repeats over
// Biome colours (*Biome colours*): the map round the player — TINT_N texels a side,
// TINT_STEP blocks apart (TINT_N · TINT_STEP = 1024, the tile tilePos() repeats
// over), filled TINT_CELL texels a cell.
const TINT_N = 256, TINT_STEP = 4, TINT_CELL = 16;

/** A uChunk value: no offset, a sky-light volume one level high, no block light. */
function _chunkUniform() {
    const u = new Float32Array(8);
    u[U_LIGHT_H] = 1;
    return u;
}

const CHUNK_VERT = MESH_VERT_GLSL + `
in vec4  nrm;          // xyz surface normal, w glow — signed bytes, normalised by the GPU
${CHUNK_UNIFORM_GLSL}
uniform vec4  uWind;
uniform float uTime;
uniform float uSwayLayer;      // the built-in leaves layer
uniform vec2  uSwayRange;      // … and the run of layers added for other leaves

out vec3  vColor;
out vec2  vUV;
out float vLayer;
out vec3  vWorldPos;
out vec3  vLocal;      // chunk-local position, for the light lookup
out vec4  vNormal;

void main() {
    vec3 rel = position + uChunkRel;
    vWorldPos = rel + cameraPosition;
    vLocal = position;
    float layer = tintLayer();
    if (abs(layer - uSwayLayer) < 0.5 || (layer > uSwayRange.x - 0.5 && layer < uSwayRange.y + 0.5)) {
        float s = length(uWind.xy);
        vec2 dir = s > 0.01 ? uWind.xy / s : vec2(0.7071);
        float lean = min(s / 10.0, 1.0);
        float ph = dot(vWorldPos, vec3(0.37, 0.21, 0.29));
        float amp = min(0.025 + 0.012 * s, 0.28) * (1.0 + uWind.z);
        float wave = sin(uTime * (1.5 + 0.07 * s) + ph) * 0.65 + sin(uTime * 3.3 + ph * 1.7) * 0.35;
        vec3 off = vec3(dir.x * (wave + 0.6 * lean), wave * 0.3, dir.y * (wave + 0.6 * lean)) * amp;
        rel += off;
        vWorldPos += off;
        vLocal += off;
    }
    vColor  = tint.rgb;
    vUV     = tileUV();
    vLayer  = layer;
    vNormal = nrm;
    vec3 mv = mat3(viewMatrix) * rel;
    gl_Position = projectionMatrix * vec4(mv, 1.0);
}
`;

// Shared fragment tail: lighting (Atmosphere/DayCycle, block light), weather on
// the surface, fog, then the display adjustments that used to be a CSS filter on
// <body>. Running those here costs a few ALU ops instead of forcing the whole
// page — canvas included — through an extra compositing pass every frame.
const CHUNK_COMMON = `
precision highp sampler2DArray;
precision highp sampler3D;
uniform sampler2DArray uTex;
uniform sampler3D uLight;        // this chunk's sky light (see _setChunkLight)
uniform sampler3D uBlock;        // this chunk's block light: torches, lanterns, lamps
${CHUNK_UNIFORM_GLSL}
uniform vec3  uTorchColor;       // block light at full strength
uniform float uTorchFlicker;     // 1 = steady
uniform vec4  uHandLight;        // light the player holds: xyz camera-relative, w its level (0 = none)
uniform vec4  uBlast;            // a bomb's flash: xyz camera-relative, w how bright (0 = none; Explosions.js)
uniform float uGlowBoost;        // how far past white glowing texels go (above 1 with Eye Adaptation)
uniform vec4  uSelect;           // the block under the crosshair: xyz its low corner, camera-relative; w how brightly it glows (0 = none)
uniform vec4  uSelectY;          // … how far it may reach under and over its voxel (x, y), and whether faces turned up (z) and down (w) in it are its own (1) or another's (0)
uniform float uSurfaces;         // Graphics → Surfaces: 0 simple (the original look), 1 detailed (texture relief, softer sky light, water that reflects)
uniform float uWaterLayer;       // the water's texture layer, for CHUNK_TRANSP_FRAG
uniform sampler2DArray uBiomeTint; // biome colours round the player: grass, foliage, water (world.js: *Biome colours*)
uniform sampler2D uTintClass;    // per texture layer: rgb its scale, a its kind (1 grass, 2 foliage, 3 water; +10: only its green) or 0
uniform float uFogNear;
uniform float uFogFar;
uniform float uBrightness;
uniform int   uColorMode;   // 0 none, 1 protanopia, 2 deuteranopia, 3 tritanopia
${ATMOS_GLSL}
${CLOUD_VEIL_GLSL}
${OUTPUT_GLSL}
${UNDER_GLSL}

in vec3  vColor;
in vec2  vUV;
in float vLayer;
in vec3  vWorldPos;
in vec3  vLocal;
in vec4  vNormal;

out vec4 fragColor;

// The surface normal: the mesher's per-vertex normal, interpolated, so smooth
// terrain is shaded smoothly across its triangles instead of facet by facet.
// It is never turned toward the camera: a smooth normal can lean slightly
// away from it near a silhouette, and flipping it there would blacken the
// edge. (Water and ice need no turning either: each of their faces is in the
// mesh once for each side, with that side's normal.)
vec3 surfaceNormal() {
    float len = length(vNormal.xyz);
    return len > 1e-4 ? vNormal.xyz / len : vec3(0.0, 1.0, 0.0);
}

// This fragment's position in the world, repeating every ${TILE_CHUNKS} chunks on x and z
// (y is chunk-local). For patterns laid over the ground: unlike vWorldPos it is
// exact however far from the origin the player has walked, because it is put
// together from the position inside the chunk and the chunk's small place in
// the tile. Anything read with it must repeat over ${TILE_CHUNKS * CHUNK_SIZE} blocks.
vec3 tilePos() {
    float tz = floor(uChunkTile / ${TILE_CHUNKS.toFixed(1)});
    return vec3(vLocal.x + (uChunkTile - tz * ${TILE_CHUNKS.toFixed(1)}) * ${CHUNK_SIZE.toFixed(1)}, vLocal.y, vLocal.z + tz * ${CHUNK_SIZE.toFixed(1)});
}

// Biome colours (world.js: *Biome colours*): the colours of the biomes round
// this place — layer 0 grass, 1 foliage, 2 water — from a map
// ${TINT_N * TINT_STEP} blocks across, which repeats as tilePos() does. The map is
// blurred and read between its texels, so one country's colours fade into the
// next's over a score of blocks.
vec3 biomeColour(float k) {
    return texture(uBiomeTint, vec3(tilePos().xz * ${(1 / (TINT_N * TINT_STEP)).toFixed(8)}, k)).rgb;
}
// A texel of a texture that takes the colour of its country (grass, water,
// leaves, plants): turned white — its brightness against its layer's own
// average — and painted in the biome's colour, so any colour comes out
// exactly; each layer keeps its own shade of it (uTintClass: its scale). A
// layer that is only partly green (a grass block's side, a flower) has only
// its green painted, as much as it is green: the dirt under the fringe and the
// petals stay as they are.
vec3 tinted(vec3 c, float layer) {
    vec4 tc = texelFetch(uTintClass, ivec2(int(layer), 0), 0);
    if (tc.a < 0.5) return c;
    bool part = tc.a > 9.5;
    float w = part ? smoothstep(0.012, 0.09, c.g - max(c.r, c.b)) : 1.0;
    if (w <= 0.0) return c;
    vec3 painted = dot(c, vec3(0.2126, 0.7152, 0.0722)) * tc.rgb * biomeColour(tc.a - (part ? 11.0 : 1.0));
    return mix(c, painted, w);
}

// Sky light level (engine/Sun.js), 0..15: read from the air half a block in
// front of the surface, interpolated between cells. The volume is the chunk
// plus a one-block border on x and z, over levels uLightY.x … +uLightY.y, so
// only that pair differs between chunks (one small upload per draw).
float skyLevel(vec3 n) {
    vec3 p = vLocal + n * 0.5 + vec3(1.0, -uLightY.x, 1.0);
    return texture(uLight, p / vec3(${(CHUNK_SIZE + 2).toFixed(1)}, uLightY.y, ${(CHUNK_SIZE + 2).toFixed(1)})).r * ${SKY_MAX.toFixed(1)};
}

// Block light level, 0..15 (workers/Blocklight.js): the same lookup, in this
// chunk's block-light volume, which only covers the levels light reaches.
float blockLevel(vec3 n) {
    if (uBlockY.y < 0.5) return 0.0;
    vec3 p = vLocal + n * 0.5 + vec3(1.0, -uBlockY.x, 1.0);
    if (p.y < 0.0 || p.y > uBlockY.y) return 0.0;
    return texture(uBlock, p / vec3(${(CHUNK_SIZE + 2).toFixed(1)}, uBlockY.y, ${(CHUNK_SIZE + 2).toFixed(1)})).r * ${SKY_MAX.toFixed(1)};
}

// A torch or lantern in the player's hand: its level, one less per block of
// distance. It sits at the camera, so every surface the player can see is one
// it can reach — no light through walls that anyone could notice.
float handLevel(vec3 n) {
    if (uHandLight.w <= 0.0) return 0.0;
    return uHandLight.w - length(vWorldPos - cameraPosition + n * 0.5 - uHandLight.xyz);
}

// A bomb going off lights what is round it, orange, for a fifth of a second
// (Explosions.light): falling off with the square of the distance, more on
// what faces it. Not held back by walls, as nothing of it lasts long enough to see that.
vec3 blastLight(vec3 n) {
    if (uBlast.w <= 0.0) return vec3(0.0);
    vec3 d = uBlast.xyz - (vWorldPos - cameraPosition);
    float r = length(d);
    float facing = 0.3 + 0.7 * max(dot(n, d / max(r, 1e-3)), 0.0);
    return vec3(1.0, 0.6, 0.26) * (uBlast.w * facing / (1.0 + 0.09 * r * r));
}

${SHADOW_GLSL}

// Shadows of the clouds: follow the light up to the cloud base and ask how
// much cloud is there — the same field the clouds are drawn from, so the
// shadows drift across the land under the clouds you can see.
float cloudShade() {
    // Peaks above the cloud base are above the clouds' shadow too.
    if (uCloudThresh > 1.5 || uSunDir.y < 0.05 || vWorldPos.y > uCloudBase) return 1.0;
    vec2 xz = vWorldPos.xz + uSunDir.xz * ((uCloudBase - vWorldPos.y) / uSunDir.y);
    float n = cloudNoise(xz);
    return 1.0 - cloudCover(n) * (0.55 + 0.4 * cloudThick(n));
}

// 0 under cover … 1 under open sky; set by lighting(), read by weatherSurface().
float gExposed = 1.0;

// The light on this fragment, from its normal: the sky (uAmbient, tinted by
// time of day and weather) and the sun or moon (uDirect along uSunDir, blocked
// by shadows and by clouds), scaled by the sky light that reaches it — so a
// flat top at noon under a clear sky is exactly 1 (engine/Sun.js SUN_TOP).
// Lightning brightens open ground.
//
// Block light — torches, lanterns, lamps and the light in the player's hand —
// is warm and does not care about the time of day. It is shaded a little by
// face direction so blocks keep their shape, and it adds into the headroom the
// sky leaves: all of it at night, nothing at noon. (A per-channel max of the
// two instead tinted the edge of every torch's pool lilac against moonlight.)
//
// With Surfaces on Detailed two things change. The sun is taken against nb,
// the normal with the texture's relief in it (relief() in CHUNK_FRAG), while
// the light volume and the shadow are still read along the surface's own
// normal n. And the sky's share is a hemisphere: what faces straight up gets
// all of it, as before (so a flat top at noon is still exactly 1), what faces
// sideways 0.9 and what faces down 0.8 — the sky is above, not all round —
// which gives the shaded side of a smooth hill a shape instead of a flat tone.
float skyHemi(vec3 nb) { return uSurfaces > 0.5 ? 0.9 + 0.1 * nb.y : 1.0; }

vec3 lightingB(vec3 n, vec3 nb) {
    float lvl = skyLevel(n);
    float sky = max(pow(${SKY_FALLOFF}, ${SKY_MAX.toFixed(1)} - lvl), ${SKY_MIN});
    gExposed = smoothstep(12.5, 15.0, lvl);
    float ns = dot(n, uSunDir);
    // A texel's relief may lean toward the sun on a face turned nearly away
    // from it: the face itself caps it. (With nb = n this is exactly max(ns, 0).)
    float facing = min(max(dot(nb, uSunDir), 0.0), max(ns, 0.0) * 3.0 + 0.02 * step(0.0, ns));
    float direct = facing > 0.0 ? facing * sunShadow(n) * cloudShade() : 0.0;
    vec3 L = (${SUN_AMBIENT.toFixed(4)} * skyHemi(nb) * uAmbient + ${(1 - SUN_AMBIENT).toFixed(4)} * direct * uDirect)
           * (sky / ${SUN_TOP.toFixed(6)}) + vec3(0.8, 0.85, 1.0) * uFlash * gExposed;
    float bl = max(blockLevel(n), handLevel(n));
    if (bl > 0.0) {
        float b = pow(${SKY_FALLOFF}, ${SKY_MAX.toFixed(1)} - bl) * min(bl, 1.0) * uTorchFlicker;
        float shade = 0.8 + 0.2 * n.y - 0.1 * n.x * n.x;
        float room = max(1.0 - dot(L, vec3(0.2126, 0.7152, 0.0722)), 0.0);
        L += uTorchColor * (b * shade * room);
    }
    return L + blastLight(n);
}
vec3 lighting(vec3 n) { return lightingB(n, n); }

// A glowing block (torch, lantern, lamp: the mesher puts its glow in the
// normal's w) ignores the light around it. With Eye Adaptation its bright texels
// go past white, so they bloom and pull the exposure down.
vec3 glow(vec3 c, vec3 n) {
    float hot = smoothstep(0.55, 0.9, dot(c, vec3(0.2126, 0.7152, 0.0722)));
    vec3 full = vec3(1.0 + (uGlowBoost - 1.0) * hot);
    return c * (vNormal.w >= 0.99 ? full : mix(lighting(n), full, vNormal.w));
}

// The block under the crosshair glows: whatever is drawn of it — the cube, or
// in a smooth world the piece of ground it is — and a brighter line round each
// of its faces (round its footprint, for ground). A fragment is the block's
// when a point just under it is inside the block's voxel, which leaves out the
// face of a neighbour that lies against it. Chunks only: it is worked out from
// the position in the chunk, so it is exact however far out the player is.
vec3 selectGlow(vec3 c, vec3 n) {
    if (uSelect.w <= 0.0) return c;
    vec3 q = vLocal + uChunkRel - n * 0.02 - uSelect.xyz;
    if (any(lessThan(q.xz, vec2(0.0))) || any(greaterThan(q.xz, vec2(1.0))) || q.y < uSelectY.x || q.y > uSelectY.y) return c;
    // Smooth ground on a slope that climbs in x and z at once reaches half a
    // block over or under its voxel (SmoothShape.js, "Half corners"): there
    // only its own top and bottom are it. In its voxel, ground of the voxel
    // over or under it may dip or rise into it — which is that one's.
    if (n.y > 0.3 ? uSelectY.z < 0.5 : n.y < -0.3 ? uSelectY.w < 0.5 : (q.y < 0.0 || q.y > 1.0)) return c;
    // How near the edge of the face: the two axes the face lies along.
    vec3 d = min(q, 1.0 - q), a = abs(n);
    float e = a.y >= a.x && a.y >= a.z ? min(d.x, d.z) : a.x >= a.z ? min(d.y, d.z) : min(d.x, d.y);
    float rim = 1.0 - smoothstep(0.0, 0.07, e);
    return c + vec3(1.0, 0.96, 0.82) * (uSelect.w * (0.10 + 0.34 * rim));
}

// Rain darkens open ground and makes it glint; freezing rain glazes it.
vec3 weatherSurface(vec3 c, vec3 n) {
    if (uWet <= 0.0 && uIce <= 0.0) return c;       // dry: nothing below changes it
    float wet = uWet * gExposed * (0.5 + 0.5 * smoothstep(-0.2, 0.6, n.y));
    float ice = uIce * gExposed;
    c *= 1.0 - 0.28 * wet;
    c = mix(c, c * 0.85 + vec3(0.10, 0.13, 0.17), ice * 0.6);
    if (wet + ice > 0.01) {
        vec3 h = normalize(normalize(cameraPosition - vWorldPos) + uSunDir);
        c += uDirect * pow(max(dot(n, h), 0.0), 60.0) * (wet * 0.35 + ice * 0.6);
    }
    return c;
}

// Render-distance fog (linear, hides the load edge) or weather fog, whichever
// is thicker, toward the horizon colour in that direction.
//
// The render-distance fog is measured horizontally, as (x⁴ + z⁴)^¼ from the
// camera: a rounded square, like the square of loaded chunks it hides the edge
// of. That distance is never less than the larger of |x| and |z|, and the
// loaded square reaches at least uFogFar that way in every direction, so fog
// is complete before the load edge whichever way the camera looks — while the
// corners of the square, which a circle would hide, stay visible. View depth
// (the old measure) also changed with where the camera pointed, so a turn of
// the head fogged or unfogged the same hillside.
float edgeDistance(vec3 r) {
    vec2 a = r.xz * r.xz;
    return sqrt(sqrt(dot(a, a)));
}
vec3 applyFog(vec3 c) {
    vec3 r = vWorldPos - cameraPosition;
    float f = clamp((edgeDistance(r) - uFogNear) / max(uFogFar - uFogNear, 0.001), 0.0, 1.0);
    // In clear weather there is no weather fog to work out, and most of what
    // is on screen is nearer than the fog begins: for those pixels the fog
    // colour — a normalise and a power — is never needed. (Exactly what the
    // mix below gives for f = 0.)
    float w = 0.0;
    if (uHaze > 0.0 || uFogDensity > 0.0) { w = weatherFog(cameraPosition, r); f = max(f, w); }
    // Into the sky behind it (skyColorFor), or as far as the weather's fog
    // hides it, into the fog's own colour — as the sky goes too, in fog.
    if (f > 0.0) { vec3 d = normalize(r); c = mix(c, mix(skyColorFor(d), fogColorFor(d), w), f); }
    // Seen from under the water (the camera in it, or its lens half in it): through the water (UNDER_GLSL).
    return uUnder.y > 0.5 ? underFog(c, r) : c;
}

// Cheap saturate + hue-rotate, matching the previous CSS filter values.
vec3 applyColorMode(vec3 c) {
    if (uColorMode == 0) return c;
    float sat = uColorMode == 3 ? 1.30 : 1.25;
    float ang = uColorMode == 1 ? -0.3142 : uColorMode == 2 ? 0.3142 : 0.6981;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(l), c, sat);
    float cs = cos(ang), sn = sin(ang);
    mat3 hue = mat3(
        0.213 + cs * 0.787 - sn * 0.213, 0.213 - cs * 0.213 + sn * 0.143, 0.213 - cs * 0.213 - sn * 0.787,
        0.715 - cs * 0.715 - sn * 0.715, 0.715 + cs * 0.285 + sn * 0.140, 0.715 - cs * 0.715 + sn * 0.715,
        0.072 - cs * 0.072 + sn * 0.928, 0.072 - cs * 0.072 - sn * 0.283, 0.072 + cs * 0.928 + sn * 0.072
    );
    return max(hue * c, 0.0);   // no upper clamp: glowing texels stay bright for Eye Adaptation
}

// Fog, the display settings, and last whatever cloud lies between the camera
// and this surface (the sky's clouds get neither setting, so the two match).
vec3 grade(vec3 c) {
    return cloudVeil(applyColorMode(applyFog(c) * uBrightness), vWorldPos - cameraPosition);
}

// The sky reflected along R (R.y >= 0): the horizon's colour low down, the
// zenith's overhead, and the clouds where R meets their underside. Under a
// roof or in a cave there is no sky to reflect: L, the light there, dimmed.
vec3 reflectedSky(vec3 R, vec3 L) {
    vec3 sky = mix(fogColorFor(R), uSkyZenith, smoothstep(0.02, 0.65, R.y));
    if (uCloudThresh < 1.5 && vWorldPos.y < uCloudBase && R.y > 0.02) {
        float cn = cloudNoise(vWorldPos.xz + R.xz * ((uCloudBase - vWorldPos.y) / R.y));
        float cov = cloudCover(cn) * smoothstep(0.02, 0.2, R.y);
        sky = mix(sky, L * (0.95 - 0.45 * cloudThick(cn)), cov);
    }
    return mix(L * 0.3, sky, gExposed);
}
`;

// How far the ground next door reaches onto this one, in blocks — and how far
// when it comes from opposite sides at once (a block or a strip of one ground
// alone among another). There it only frays the edges: the block keeps its own
// face, where the full reach from every side would leave nothing of it.
const BLEND_REACH = 0.7;
const BLEND_REACH_HEMMED = 0.2;

// An untextured face's vertex colour is the block's own; a textured face's
// colour is its texture, and the three bytes say how it blends with the ground
// around it instead (engine/MeshFormat.js). All of the light comes from
// lighting(). The block textures repeat (each is one tile of a layer), so vUV
// goes to the sampler as it is and picks its own mip level.
//
// Cutout blocks (leaves, glass) are in this mesh too: a texel is drawn or it
// is not, and what is drawn writes depth like any block.
const CHUNK_FRAG = CHUNK_COMMON + `
// Natural ground. In a smooth world the ground next to it spreads over its
// edges: bl.x is that ground's texture layer and bl.y a bit for each of the
// eight sides it lies on (GreedyMesher.blendCode). It reaches ${BLEND_REACH} of a
// block in, along a ragged line — a noise decides, not a fade, so it reads as
// one ground lying over the other — but only ${BLEND_REACH_HEMMED} where it lies on opposite
// sides, so a single block of another ground is still plainly that ground, with
// a frayed edge. And a little variation on a scale larger than a block, so a
// wide stretch of one ground does not look stamped out.
vec3 ground(vec3 c, vec3 bl, vec2 gx, vec2 gy) {
    vec3 p = tilePos();
    if (bl.y > 0.5) {
        // Where in the voxel: a top face's tile coordinates are (z, x). Pulled
        // in a hair, so a face one block wide never wraps round at its far edge.
        vec2 f = fract(vUV * 0.9995 + 0.00025);
        float x0 = f.y, x1 = 1.0 - f.y, z0 = f.x, z1 = 1.0 - f.x;
        int m = int(bl.y + 0.5);
        float d = 9.0;
        if ((m & 1) != 0)   d = min(d, x0);
        if ((m & 2) != 0)   d = min(d, x1);
        if ((m & 4) != 0)   d = min(d, z0);
        if ((m & 8) != 0)   d = min(d, z1);
        if ((m & 16) != 0)  d = min(d, length(vec2(x0, z0)));
        if ((m & 32) != 0)  d = min(d, length(vec2(x1, z0)));
        if ((m & 64) != 0)  d = min(d, length(vec2(x0, z1)));
        if ((m & 128) != 0) d = min(d, length(vec2(x1, z1)));
        // On two opposite sides, or two opposite corners: hemmed in.
        bool hemmed = (m & 3) == 3 || (m & 12) == 12 || (m & 144) == 144 || (m & 96) == 96;
        float e = 1.0 - d / (hemmed ? ${BLEND_REACH_HEMMED.toFixed(2)} : ${BLEND_REACH.toFixed(2)});
        if (e > 0.0) {
            float n = smoothstep(0.3, 0.7, textureLod(uCloudMap, p.xz * 0.125, 0.0).r);
            float k = smoothstep(0.42, 0.58, e * 1.25 + (n - 0.5) - 0.1);
            if (k > 0.0) c = mix(c, tinted(textureGrad(uTex, vec3(vUV, bl.x), gx, gy).rgb, bl.x), k);
        }
    }
    float v = textureLod(uCloudMap, (p.xz + p.y * vec2(0.375, 0.625)) * ${(1 / 64).toFixed(6)}, 0.0).r;
    return c * (0.88 + 0.24 * v);
}

// Texture relief (Surfaces: Detailed). The block textures have no height maps,
// so a texel's brightness stands in for its height — a crack is darker than
// the stone round it, the shade between grass blades darker than the blades.
// The normal leans down the slope that brightness makes from one texel to the
// next, so the grain of every texture catches the sun from the side it comes
// from, and its little shadows move with the time of day. The face's own
// directions (which way u and v run across it) come from screen derivatives,
// so it works on any face — a cube's, a slope's, a model's — with nothing
// added to the mesh. The two extra reads use the face's own gradients: further
// off, the smaller mip levels flatten the slope, and the relief fades out
// rather than shimmering.
const float RELIEF = 2.2;
vec3 relief(vec3 n, float h0, float layer, vec2 gx, vec2 gy, vec3 px, vec3 py) {
    const vec3 Y = vec3(0.2126, 0.7152, 0.0722);
    const float S = 1.0 / 32.0;   // one texel (BLOCK_TEX_SIZE)
    vec4 tu = textureGrad(uTex, vec3(vUV + vec2(S, 0.0), layer), gx, gy);
    vec4 tv = textureGrad(uTex, vec3(vUV + vec2(0.0, S), layer), gx, gy);
    // Next to a cut-out texel (a leaf's edge) there is no slope to speak of.
    float hu = tu.a < 0.5 ? h0 : dot(tu.rgb, Y);
    float hv = tv.a < 0.5 ? h0 : dot(tv.rgb, Y);
    vec3 a = cross(py, n), b = cross(n, px);
    vec3 T = a * gx.x + b * gy.x;
    vec3 B = a * gx.y + b * gy.y;
    float m = max(dot(T, T), dot(B, B));
    if (m < 1e-14) return n;
    return normalize(n - ((hu - h0) * T + (hv - h0) * B) * (RELIEF * inversesqrt(m)));
}

void main() {
    vec3 n = surfaceNormal();
    vec3 nb = n;
    vec3 c;
    if (vLayer >= 0.0) {
        // Taken before anything can branch: later lookups use them.
        vec2 gx = dFdx(vUV), gy = dFdy(vUV);
        vec3 px = dFdx(vLocal), py = dFdy(vLocal);
        float layer = floor(vLayer + 0.5);
        vec4 t = texture(uTex, vec3(vUV, layer));
        if (t.a < 0.5) discard;
        c = tinted(t.rgb, layer);
        vec3 bl = floor(vColor * 255.0 + 0.5);
        if (bl.z > 0.5) c = ground(c, bl, gx, gy);
        if (uSurfaces > 0.5 && vNormal.w <= 0.004)
            nb = relief(n, dot(t.rgb, vec3(0.2126, 0.7152, 0.0722)), layer, gx, gy, px, py);
    } else {
        c = vColor;
    }
    c = vNormal.w > 0.004 ? glow(c, n) : weatherSurface(c * lightingB(n, nb), nb);
    fragColor = displayOut(vec4(grade(selectGlow(c, n)), 1.0));
}
`;

// Water and ice, blended over the scene at 0.72 of their texture's opacity —
// or, with Surfaces on Detailed, water as water looks: it reflects the sky and
// the clouds, more the lower it is looked across (Fresnel), and shows what is
// under it most when looked straight down into; waves move over it (long
// swells and wind-blown ripples, rougher in wind and rain), it runs downhill
// where it flows and turns white where it runs fast, the sun and moon glint
// on it, and falling water streams down in streaks. Ice reflects and glints.
// No depth is read: how much of the bottom shows goes by the angle alone.
const WATER_DEEP = [0.035, 0.17, 0.24];   // the colour water takes on, deep down
const CHUNK_TRANSP_FRAG = CHUNK_COMMON + `
const float TAU = 6.2831853;
const vec3  LUMA = vec3(0.2126, 0.7152, 0.0722);

// Rings spreading over the surface from whatever swims on it or falls into it
// (_ripple): each the camera-relative place it began, how far it has spread,
// and how strong it still is (0: none). x, y: the slope they give the surface
// at the camera-relative point q; z: how much they whiten it (their crests).
uniform vec4 uRipples[${RIPPLE_N}];
vec3 ripples(vec2 q) {
    vec3 o = vec3(0.0);
    for (int i = 0; i < ${RIPPLE_N}; i++) {
        vec4 R = uRipples[i];
        if (R.w <= 0.0) continue;
        vec2 d = q - R.xy;
        float l = length(d), x = l - R.z;
        if (abs(x) > 0.7 || l < 1e-4) continue;
        float e = exp(-x * x * 12.0) * R.w;
        float dh = e * (-24.0 * x * cos(11.0 * x) - 11.0 * sin(11.0 * x));
        o.xy += d / l * dh * 0.035;
        o.z += e * max(0.0, cos(11.0 * x)) * 0.5;
    }
    return o;
}

// The glint of the sun or moon (uSunDir, uDirect) off a surface of normal wn,
// sharp at the core with a softer sheen round it.
float glint(vec3 n, vec3 wn, vec3 V, float sharp) {
    if (dot(n, uSunDir) <= 0.0) return 0.0;
    float nh = max(dot(wn, normalize(V + uSunDir)), 0.0);
    float s = pow(nh, sharp) * 26.0 + pow(nh, sharp * 0.2) * 0.25;
    return min(s * sunShadow(n) * cloudShade() * gExposed, 6.0);
}

// A layer of the noise map scrolled along flow, as a slope (its gradient) at
// xz. The flow keeps going round two phases half a cycle apart, so the offset
// never grows (a stream's pattern does not stretch out over time) and each
// phase fades out before it jumps back. scale must divide the 1024 blocks
// tilePos() repeats over.
vec2 chop(vec2 xz, vec2 flow, float scale, float lod, float seed) {
    float ph = fract(uTime * 0.25 + seed);
    vec2 g = vec2(0.0);
    for (int i = 0; i < 2; i++) {
        float f = fract(ph + 0.5 * float(i));
        float w = 1.0 - abs(2.0 * f - 1.0);
        vec2 q = (xz - flow * (f * 4.0) + seed * 37.0) / scale;
        float e = 0.3 / scale;
        float h  = textureLod(uCloudMap, q, lod).r;
        float hx = textureLod(uCloudMap, q + vec2(e, 0.0), lod).r;
        float hz = textureLod(uCloudMap, q + vec2(0.0, e), lod).r;
        g += vec2(hx - h, hz - h) * (w / 0.3);
    }
    return g;
}

// The slope of the waves at xz. Swells are whole numbers of waves over the
// 1024-block tile (so they run on across its seam), each moving at the speed
// of a deep-water wave of its length.
vec2 waveSlope(vec2 xz, vec2 flow, float dist, float rough, float still) {
    vec2 g = vec2(0.0);
    const float W = TAU / 1024.0;
    vec2 k[4] = vec2[4](vec2(83.0, 31.0) * W, vec2(-47.0, 71.0) * W, vec2(19.0, -113.0) * W, vec2(151.0, 97.0) * W);
    float a[4] = float[4](0.026, 0.02, 0.016, 0.012);
    for (int i = 0; i < 4; i++) {
        float kl = length(k[i]);
        g += k[i] / kl * a[i] * cos(dot(k[i], xz) - uTime * sqrt(9.8 * kl));
    }
    // Far off, a swell turns the reflection over a band of the horizon, which
    // reads as stripes: they settle with distance, as a far sea looks calm.
    g *= still * (0.6 + 0.4 * rough) / (1.0 + dist * 0.012);
    float lod = clamp(log2(dist * 0.18 + 1.0), 0.0, 6.0);
    float near = 1.0 / (1.0 + dist * 0.025);
    g += chop(xz, flow, 16.0, lod, 0.0) * (0.10 * rough * near);
    g += chop(xz, flow * 1.3 + vec2(0.4, -0.3), 4.0, lod + 1.0, 0.37) * (0.05 * rough * near);
    return g;
}

vec4 water(vec3 n, vec4 t, float layer) {
    vec3 r = vWorldPos - cameraPosition;
    float dist = length(r);
    vec3 V = -r / max(dist, 1e-4);
    vec3 p = tilePos();
    vec3 L = lighting(n);
    // Its colour without the painted grain, which would repeat every block:
    // the texture's average, mostly, in the biome's colour, deepened (to the
    // deep colour of that colour of water).
    vec3 body = tinted(mix(t.rgb, textureLod(uTex, vec3(0.5, 0.5, layer), 8.0).rgb, 0.7), layer);
    body = mix(body, biomeColour(2.0) * vec3(${WATER_DEEP.map((v, i) => (v / TINT_PAINTED.water[i]).toFixed(4)).join(', ')}), 0.5) * L;
    float windy = min(length(uWind.xy) / 8.0, 1.0);
    float rough = 1.0 + 0.7 * windy + 1.6 * uWet * gExposed;

    if (n.y > 0.3) {
        // Flowing water leans downhill (GreedyMesher._emitFluids): it runs
        // that way, faster the steeper. Still water drifts with the wind.
        float slope = length(n.xz);
        vec2 flow = slope > 0.02 ? n.xz / slope * (0.8 + 9.0 * slope) : uWind.xy * 0.05;
        vec2 g = waveSlope(p.xz, flow, dist, rough, 1.0 - smoothstep(0.02, 0.1, slope));
        vec3 rp = ripples((vLocal + uChunkRel).xz);
        g += rp.xy;
        vec3 wn = normalize(vec3(n.x - g.x, n.y, n.z - g.y));
        float F = 0.02 + 0.98 * pow(1.0 - clamp(dot(wn, V), 0.0, 1.0), 5.0);
        vec3 R = reflect(-V, wn);
        R.y = abs(R.y);
        vec3 col = mix(body, reflectedSky(R, L), F * 0.9);
        float a = mix(0.7, 0.96, F);
        // White water where it runs fast.
        float foam = smoothstep(0.12, 0.4, slope)
                   * smoothstep(0.4, 0.75, textureLod(uCloudMap, (p.xz - flow * fract(uTime * 0.5) * 2.0) / 8.0, 0.0).r + 0.25 * slope);
        foam = max(foam, min(rp.z * 0.55, 0.6));
        col = mix(col, L * 0.92, foam * 0.8);
        a = max(a, foam * 0.9);
        float s = glint(n, wn, V, 900.0) * (1.0 - foam);
        col += uDirect * s;
        a = max(a, min(s * dot(uDirect, LUMA), 1.0));
        return vec4(grade(selectGlow(col, n)), a);
    }
    if (n.y > -0.3) {
        // Falling: streaks running down it, the faster the further.
        vec2 h = abs(n.x) > abs(n.z) ? p.zy : p.xy;
        float lod = clamp(log2(dist * 0.15 + 1.0), 0.0, 5.0);
        float s1 = textureLod(uCloudMap, vec2(h.x * 0.25, (h.y + uTime * 5.0) * 0.035), lod).r;
        float s2 = textureLod(uCloudMap, vec2(h.x * 0.5 + 0.37, (h.y + uTime * 7.0) * 0.06), lod).r;
        float streak = smoothstep(0.42, 0.78, s1 * 0.6 + s2 * 0.4);
        float F = 0.02 + 0.98 * pow(1.0 - clamp(abs(dot(n, V)), 0.0, 1.0), 5.0);
        vec3 col = mix(body, reflectedSky(vec3(-V.x, abs(V.y), -V.z), L), F * 0.6);
        col = mix(col, L * 0.95, 0.2 + 0.6 * streak);
        return vec4(grade(selectGlow(col, n)), 0.7 + 0.25 * streak);
    }
    // From underneath, looking up through the surface: it ripples.
    vec2 g = waveSlope(p.xz, uWind.xy * 0.05, dist, rough, 1.0);
    float ripple = 0.85 + 2.0 * (g.x + g.y);
    return vec4(grade(selectGlow(body * ripple, n)), 0.72);
}

// Ice: clear, a little of the sky in it, and a glint.
vec4 ice(vec3 n, vec4 t) {
    vec3 L = lighting(n);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float F = 0.04 + 0.96 * pow(1.0 - clamp(dot(n, V), 0.0, 1.0), 5.0);
    vec3 R = reflect(-V, n);
    R.y = abs(R.y);
    float s = glint(n, n, V, 300.0) * 0.6;
    vec3 col = mix(t.rgb * L, reflectedSky(R, L), F * 0.8) + uDirect * s;
    float a = clamp(t.a * 0.72 + F * 0.25, 0.0, 1.0);
    return vec4(grade(selectGlow(col, n)), max(a, min(s * dot(uDirect, LUMA), 1.0)));
}

void main() {
    vec3 n = surfaceNormal();
    if (vLayer >= 0.0) {
        float layer = floor(vLayer + 0.5);
        vec4 t = texture(uTex, vec3(vUV, layer));
        if (t.a < 0.05) discard;
        if (uSurfaces > 0.5) {
            fragColor = displayOut(abs(layer - uWaterLayer) < 0.5 ? water(n, t, layer) : ice(n, t));
            return;
        }
        vec3 tc = t.rgb;
        float ta = t.a * 0.72;
        if (abs(layer - uWaterLayer) < 0.5) tc = tinted(tc, layer);
        if (n.y > 0.3 && abs(layer - uWaterLayer) < 0.5) {
            // The rings of what swims on it, a lighter line spreading on the water.
            vec3 rp = ripples((vLocal + uChunkRel).xz);
            float ring = clamp(rp.z + length(rp.xy) * 4.0, 0.0, 1.0);
            tc = mix(tc, vec3(0.85, 0.92, 0.95), ring * 0.45);
            ta = max(ta, ring * 0.85);
        }
        fragColor = displayOut(vec4(grade(selectGlow(tc * lighting(n), n)), ta));
    } else {
        fragColor = displayOut(vec4(grade(selectGlow(vColor * lighting(n), n)), 0.72));
    }
}
`;

// Far terrain (FarTerrain.js): heightfield tiles beyond the chunks. They share
// the chunk uniforms and fragment tail, so fog, the sun, clouds, weather and
// the display settings match the chunks exactly; they have no light volume
// (it is open sky out there) and no texture (the colour is the texture's
// average). uFarMask marks the chunks on screen: fragments inside them are
// dropped, and vertices touching them sink under the terrain, which closes the
// seam where the two meet (see FarTerrain.js). A vertex of a tree or a house
// asks about the chunk its foot is in (the offset to it is in the vertex's two
// spare bytes, FarTiles.js), so the whole shape goes when the real one comes.
const FAR_MASK_GLSL = `
uniform sampler2D uFarMask;
uniform vec2  uFarMaskOrigin;
uniform float uFarSink;
float farMeshed(vec2 xz) {
    vec2 c = floor(xz / ${CHUNK_SIZE.toFixed(1)}) - uFarMaskOrigin;
    if (c.x < 0.0 || c.y < 0.0 || c.x >= ${FAR_MASK.toFixed(1)} || c.y >= ${FAR_MASK.toFixed(1)}) return 0.0;
    return texelFetch(uFarMask, ivec2(c), 0).r;
}
`;

const FAR_VERT = FAR_MASK_GLSL + `
in vec4 fcol;
in vec4 nrm;
out vec3  vColor;
out vec2  vUV;
out float vLayer;
out vec3  vWorldPos;
out vec3  vLocal;
out vec4  vNormal;

void main() {
    // modelViewMatrix is camera-relative (composed in doubles on the CPU), so
    // this stays precise far from the origin; undo the rotation for the
    // offset from the camera in world axes.
    vec3 rel = transpose(mat3(viewMatrix)) * (modelViewMatrix * vec4(position, 1.0)).xyz;
    // The foot: the vertex itself on the ground (which may be the corner of
    // four chunks), the middle of its root block for a tree.
    vec2 xz = rel.xz + cameraPosition.xz + vec2(nrm.w * 127.0, fcol.a * 255.0 - 128.0) / 16.0;
    float m = max(max(farMeshed(xz + vec2(-0.45, -0.45)), farMeshed(xz + vec2(0.45, -0.45))),
                  max(farMeshed(xz + vec2(-0.45, 0.45)), farMeshed(xz + vec2(0.45, 0.45))));
    rel.y -= m * uFarSink;
    vWorldPos = rel + cameraPosition;
    vColor  = fcol.rgb;
    vNormal = vec4(nrm.xyz, 0.0);
    vUV     = vec2(0.0);
    vLayer  = -1.0;
    vLocal  = position;
    gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * rel, 1.0);
}
`;

// lighting() without the light volume: open sky, no sun shadow this far out.
const FAR_LIGHT_GLSL = `
vec3 farLighting(vec3 n) {
    float facing = max(dot(n, uSunDir), 0.0);
    float direct = facing > 0.0 ? facing * cloudShade() : 0.0;
    return (${SUN_AMBIENT.toFixed(4)} * skyHemi(n) * uAmbient + ${(1 - SUN_AMBIENT).toFixed(4)} * direct * uDirect) / ${SUN_TOP.toFixed(6)}
         + vec3(0.8, 0.85, 1.0) * uFlash;
}
`;

const FAR_FRAG = CHUNK_COMMON + FAR_MASK_GLSL + FAR_LIGHT_GLSL + `
void main() {
    if (farMeshed(vWorldPos.xz) > 0.5) discard;
    vec3 n = surfaceNormal();
    fragColor = displayOut(vec4(grade(weatherSurface(vColor * farLighting(n), n)), 1.0));
}
`;

// The water of far terrain: a level sheet over the ground under it (the bed:
// FarTiles.buildWater), blended over it as the chunks' water is — 0.72 on
// Simple; on Detailed deepened, reflecting the sky and the clouds by Fresnel
// (more see-through looked straight down into, nearly opaque looked across)
// and glinting, but without waves: far off a sea looks calm. Its colour is
// the water's in that country (the worker tints it).
const FAR_WATER_FRAG = CHUNK_COMMON + FAR_MASK_GLSL + FAR_LIGHT_GLSL + `
// (One way out of main(), one grade(): each is a long piece of code — the
// fog, the cloud veil's eight taps — and written out twice, once a branch,
// the shader once lost the graphics context while it was being compiled.)
vec4 farWater(vec3 L) {
    vec3 n = vec3(0.0, 1.0, 0.0);
    if (uSurfaces < 0.5) return vec4(vColor * L, ${FAR_WATER_ALPHA.toFixed(2)});
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 body = mix(vColor, vColor * vec3(${WATER_DEEP.map((v, i) => (v / TINT_PAINTED.water[i]).toFixed(4)).join(', ')}), 0.5) * L;
    float F = 0.02 + 0.98 * pow(1.0 - clamp(V.y, 0.0, 1.0), 5.0);
    vec3 R = reflect(-V, n);
    R.y = abs(R.y);
    vec3 col = mix(body, reflectedSky(R, L), F * 0.9);
    float a = mix(0.7, 0.96, F);
    float nh = max(dot(n, normalize(V + uSunDir)), 0.0);
    float s = uSunDir.y > 0.0 ? min((pow(nh, 900.0) * 26.0 + pow(nh, 180.0) * 0.25) * cloudShade(), 6.0) : 0.0;
    return vec4(col + uDirect * s, max(a, min(s * dot(uDirect, vec3(0.2126, 0.7152, 0.0722)), 1.0)));
}
void main() {
    if (farMeshed(vWorldPos.xz) > 0.5) discard;
    vec4 w = farWater(farLighting(vec3(0.0, 1.0, 0.0)));
    fragColor = displayOut(vec4(grade(w.rgb), w.a));
}
`;

// ── GPU capability checks ─────────────────────────────────────────────────────

/**
 * Verify WebGL2 before anything tries to compile a chunk shader. Without this a
 * machine with a blocklisted driver just shows a black screen and a console
 * error the player will never see.
 */
function _checkWebGL2(canvas) {
    let gl = null;
    try { gl = canvas.getContext('webgl2'); } catch { /* fall through */ }
    if (gl) return true;

    window.dispatchEvent(new CustomEvent('ww_fatalError', {
        detail: {
            title: 'Graphics not supported',
            message: 'Wonder World needs WebGL 2, which this system did not provide.\n\n' +
                     'This usually means graphics drivers are out of date, or hardware ' +
                     'acceleration is disabled. Updating your graphics driver normally fixes it.',
        },
    }));
    console.error('[world] WebGL2 unavailable — cannot start renderer');
    return false;
}

/**
 * Three.js's compileAsync asks each material it is waiting on whether its shader
 * is ready, every 10 ms — and throws, from a timer nobody can catch, if one was
 * disposed meanwhile (its program is gone). Leaving a world while its shaders
 * were still compiling (_prepareShaders) did that: an error on the page, and in
 * the player's error reports. The same wait, with a material that has gone
 * counted as done. Every module that compiles through this renderer gets it.
 */
function _safeCompileAsync(r) {
    r.compileAsync = (scene, camera, targetScene = null) => {
        const waiting = r.compile(scene, camera, targetScene);
        return new Promise((resolve) => {
            const check = () => {
                for (const m of waiting) {
                    const program = r.properties.get(m).currentProgram;
                    if (!program || program.isReady()) waiting.delete(m);
                }
                if (waiting.size === 0) resolve(scene);
                else setTimeout(check, 10);
            };
            check();
        });
    };
}

/**
 * Chromium silently falls back to the SwiftShader software rasteriser when the
 * GPU is blocklisted. WebGL2 still works, but at a few frames per second, and
 * the player has no way to tell why. Surface it.
 */
function _warnIfSoftwareRenderer() {
    try {
        const gl   = renderer.getContext();
        const dbg  = gl.getExtension('WEBGL_debug_renderer_info');
        const name = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
        if (/swiftshader|software|llvmpipe|basic render/i.test(name)) {
            console.warn('[world] software renderer detected:', name);
            window.dispatchEvent(new CustomEvent('ww_gpuWarning', {
                detail: {
                    message: 'Hardware graphics acceleration is not active, so the game will ' +
                             'run very slowly. Updating your graphics driver, or enabling ' +
                             'hardware acceleration, will fix this.',
                    renderer: name,
                },
            }));
        }
    } catch { /* extension unavailable — nothing to report */ }
}

// Resolution scale. Rendering at native ratio on a high-DPI Windows laptop can
// mean 2.25x the pixels of a 1080p panel for no visual gain in a blocky game,
// so this is exposed as a setting and multiplied into the device pixel ratio.
let _resScale = 1.0;

function _applyPixelRatio() {
    if (!renderer) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(Math.max(0.3, dpr * _resScale));
}

function _loadImage(url) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload  = () => resolve(img);
        img.onerror = () => reject(new Error(`Failed: ${url}`));
        img.src = url;
    });
}

// Texels along a side of a block texture. Textures of another size (the
// model sheets, a pack's 16-pixel art) are scaled to it, without smoothing.
const BLOCK_TEX_SIZE = 32;

async function _buildBlockTextureArray() {
    const SIZE = BLOCK_TEX_SIZE;
    const N    = _texLayers.length;
    const data = new Uint8Array(N * SIZE * SIZE * 4);
    const canvas = document.createElement('canvas');
    canvas.width  = SIZE;
    canvas.height = SIZE;
    // getImageData runs once per texture layer; the hint keeps the canvas on a
    // CPU-readable backing so each readback isn't a GPU round trip.
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = false;

    for (let i = 0; i < N; i++) {
        try {
            const img = await _loadImage(assetUrl(_texLayers[i]));      // a GamePack's, if one stands in for it
            ctx.clearRect(0, 0, SIZE, SIZE);
            ctx.drawImage(img, 0, 0, SIZE, SIZE);
            const imgData = ctx.getImageData(0, 0, SIZE, SIZE).data;
            // DataArrayTexture is uploaded via texImage3D which does NOT auto-flip Y.
            // Canvas data has row 0 at the top; OpenGL expects row 0 at the bottom.
            // Flip here so UV V=0 samples the bottom of the image (standard convention).
            const layerBase = i * SIZE * SIZE * 4;
            for (let row = 0; row < SIZE; row++) {
                const srcStart = (SIZE - 1 - row) * SIZE * 4;
                const dstStart = layerBase + row * SIZE * 4;
                for (let col = 0; col < SIZE * 4; col++) data[dstStart + col] = imgData[srcStart + col];
            }
        } catch {
            console.warn('[world] Missing block texture:', _texLayers[i]);
        }
    }

    // Each layer's average colour (over its opaque texels), for far terrain.
    _texAverages = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
        let r = 0, g = 0, b = 0, w = 0;
        for (let p = i * SIZE * SIZE * 4, end = p + SIZE * SIZE * 4; p < end; p += 4) {
            const a = data[p + 3] / 255;
            r += data[p] * a; g += data[p + 1] * a; b += data[p + 2] * a; w += a;
        }
        if (w > 0) { _texAverages[i * 3] = r / w / 255; _texAverages[i * 3 + 1] = g / w / 255; _texAverages[i * 3 + 2] = b / w / 255; }
        else _texAverages[i * 3] = _texAverages[i * 3 + 1] = _texAverages[i * 3 + 2] = -1;
    }

    // A vertex names its texture layer in one byte (engine/MeshFormat.js).
    if (N > NO_LAYER) {
        console.error(`[world] ${N} block texture layers; only the first ${NO_LAYER} can be drawn`);
    }

    // Each layer is one tile of a texture that repeats, so the sampler wraps
    // it and the shaders hand it tile coordinates as they are. That is what
    // makes mipmaps possible (wrapping the coordinate by hand, with fract(),
    // breaks the derivatives they are chosen from at every block edge), and
    // without them detailed textures crawl and sparkle in the distance. Up
    // close texels stay crisp (nearest); far off they are averaged.
    const tex = new THREE.DataArrayTexture(data, SIZE, SIZE, N);
    tex.format     = THREE.RGBAFormat;
    tex.type       = THREE.UnsignedByteType;
    tex.wrapS      = THREE.RepeatWrapping;
    tex.wrapT      = THREE.RepeatWrapping;
    tex.minFilter  = THREE.LinearMipmapLinearFilter;
    tex.magFilter  = THREE.NearestFilter;
    tex.generateMipmaps = true;
    // Ground seen at a shallow angle — most of it — stays sharp further out.
    tex.anisotropy = Math.min(4, renderer?.capabilities.getMaxAnisotropy() ?? 1);
    tex.needsUpdate = true;
    return tex;
}

const SKY_COLOR = 0x87CEEB;

// Camera far plane, in blocks. Fixed rather than derived from render distance:
// the far plane should never be what removes geometry from view — fog is. This
// is generous enough for the maximum render distance (16 chunks = 256 blocks,
// ~362 diagonal) with a lot of headroom to spare.
//
// If you push this much further for a long-range view mode, watch depth
// precision: it is governed by the far/near ratio, and near is only 0.1 because
// the camera sits inside the player's own AABB. The lever at that point is
// `logarithmicDepthBuffer: true` on the WebGLRenderer, not a bigger far value.
const CAMERA_FAR = 4096;

// Fog range as a fraction of the render distance in blocks.
const FOG_START = 0.82;   // fully clear inside this (default; the Fog Distance graphics setting)
const FOG_END   = 1.00;   // fully fogged here — the nearest the load edge can be
const FOG_MIN_FADE = 12;  // blocks; any narrower and the fade reads as a hard edge
let _fogStart   = FOG_START;

// Shared by both chunk materials so a single write updates the whole terrain.
let chunkUniforms = null;
// Held so _disposeAll can release it — it is rebuilt on each world load.
let _blockTexArray = null;
// Average colour of each texture layer (r, g, b; −1 for an empty layer).
let _texAverages = null;

/**
 * The colour far terrain draws each block id with, 3 floats an id: its top
 * texture's average where it has one (a textured face is white × texture),
 * else its top colour. Leaves a little darker: a crown seen from afar is
 * mostly shade. Sent to the workers at init (farPalette).
 */
function _farPalette(reg) {
    const defs = reg.serialize();
    const max = defs.reduce((m, d) => Math.max(m, d.id), 0);
    const P = new Float32Array((max + 1) * 3);
    for (const d of defs) {
        const layer = _faceMap[d.id]?.top ?? -1;
        let c = d.topColor ?? d.color ?? [0.5, 0.5, 0.5];
        if (layer >= 0 && _texAverages && _texAverages[layer * 3] >= 0) {
            c = [_texAverages[layer * 3], _texAverages[layer * 3 + 1], _texAverages[layer * 3 + 2]];
        }
        const k = d.leaves || /LEAVES/.test(d.name) ? 0.8 : 1;
        P[d.id * 3] = c[0] * k; P[d.id * 3 + 1] = c[1] * k; P[d.id * 3 + 2] = c[2] * k;
    }
    return P;
}

/** The far-terrain materials (FarTerrain.js), on the shared chunk uniforms: the ground, or its water. */
function _makeFarMaterial(farUniforms, water = false) {
    return new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        uniforms: { ...chunkUniforms, ...farUniforms },
        vertexShader: FAR_VERT, fragmentShader: water ? FAR_WATER_FRAG : FAR_FRAG,
        transparent: water, depthWrite: !water,
    });
}

// Far terrain: how many chunks of it lie beyond the render distance (0 = off,
// the Far Terrain graphics setting), and the tiles for the current world.
let _farExtra = 0;
let _far = null;
// Block light for chunks that have none (almost all of them): never sampled,
// since uBlockY's height is 0, but a sampler3D needs something bound.
let _noBlockLight = null;

// Block light's colour at full strength: warm firelight.
const TORCH_COLOR = [1.0, 0.7, 0.4];
// With Eye Adaptation, how far past white the bright texels of glowing blocks
// go (display value) — a torch flame, a lantern's glass, a lamp's panes.
const GLOW_HDR = 2.6;

function _createChunkMaterials(texArray) {
    _blockTexArray = texArray;
    _noBlockLight = _emptyLightTexture(0);
    chunkUniforms = {
        uTex:        { value: texArray },
        uFogNear:    { value: 160 },
        uFogFar:     { value: 280 },
        uBrightness: { value: 1.0 },
        uColorMode:  { value: 0 },
        uTorchColor:   { value: new THREE.Vector3(...TORCH_COLOR) },
        uTorchFlicker: { value: 1 },
        uHandLight:    { value: new THREE.Vector4(0, 0, 0, 0) },
        uBlast:        { value: new THREE.Vector4(0, 0, 0, 0) },
        uGlowBoost:    { value: 1 },
        uSelect:       { value: new THREE.Vector4(0, 0, 0, 0) },
        uSelectY:      { value: new THREE.Vector4(0, 1, 1, 1) },
        // Graphics → Surfaces (see lightingB, relief and water in the chunk shaders).
        uSurfaces:     { value: _gfx.surfaces === 'simple' ? 0 : 1 },
        uWaterLayer:   { value: _faceMap[_blockReg.getByName('WATER')?.id ?? 5]?.top ?? 5 },
        // Biome colours (*Biome colours*): the map round the player, and which layers take them.
        uBiomeTint:    { value: _tintTexture() },
        uTintClass:    { value: _tintClassTexture() },
        // Rings on the water from whatever swims on it (_ripple), camera-relative.
        uRipples:      { value: Array.from({ length: RIPPLE_N }, () => new THREE.Vector4()) },
        // Texture layer that sways in the wind (leaves).
        uSwayLayer:  { value: BLOCK_FACE_MAP[7]?.top ?? -10 },
        uSwayRange:  { value: new THREE.Vector2(_swayRange[0], _swayRange[1]) },
        // Shared with the shadow mapper, so a Shadows change reaches all terrain.
        ..._shadows.uniforms,
        // Shared with the atmosphere: time of day, weather, fog, clouds.
        ..._atmos.uniforms,
    };
    _perDraw = _perDrawUniforms(chunkUniforms);
    _makePrimers();
    // Water and ice never cast shadows.
    _shadows.setTextures(texArray, _blockReg.serialize().filter(b => b.render === 'translucent').map(b => _faceMap[b.id]?.top));
    // The materials themselves are per chunk (_chunkLight), built on these uniforms.

    _applyViewDistance();
}

/**
 * How far the view reaches, in chunks: the render distance, and the far
 * terrain beyond it while that is on. FarTerrain covers the square out to one
 * chunk past this from the player's chunk, so from anywhere in that chunk it
 * reaches at least this far along both axes — the same guarantee the chunks
 * give without it, which the fog below relies on.
 */
function _viewChunksOut() { return _renderDist + (_far?.active ? _farExtra : 0); }

/**
 * Derive fog and the camera far plane from the render distance.
 *
 * Fog previously ran from a fixed 160..280 while chunks loaded to 12 chunks
 * (192 blocks) and the camera clipped at 512, so terrain simply ended in mid-air
 * and the far plane was mostly wasted. Tying all three together means a lower
 * render distance fades out cleanly instead of showing a hard edge — which is
 * what makes a cheaper default viable.
 */
function _applyViewDistance() {
    // With far terrain the view reaches past the chunks, to the end of it.
    const blocks = _viewChunksOut() * CHUNK_SIZE;
    // ChunkManager loads every chunk within the render distance of the
    // player's chunk on both axes, so from anywhere inside that chunk the
    // loaded square reaches at least `blocks` along x and z. The chunk shader
    // measures fog so that it is complete by then in every direction
    // (edgeDistance), which shows everything loaded without ever showing its
    // edge. Only the last stretch fades: starting earlier hid world the player
    // had already paid to generate.
    const far  = blocks * FOG_END;
    const near = Math.min(blocks * _fogStart, far - FOG_MIN_FADE);

    if (chunkUniforms) {
        chunkUniforms.uFogNear.value = near;
        chunkUniforms.uFogFar.value  = far;
    }
    // Entities use Lambert materials and still read scene.fog. The atmosphere
    // pulls it in further each frame when the weather is foggy.
    if (scene?.fog) { scene.fog.near = near; scene.fog.far = far; }
    if (_atmos) { _atmos.baseFogNear = near; _atmos.baseFogFar = far; }

    // camera.far is deliberately NOT touched here. It is a fixed CAMERA_FAR set
    // once at camera creation. Scaling it with render distance clipped the far
    // corners of the outermost chunks — a chunk centred at the render radius
    // extends past it diagonally — and it would fight any future long-range
    // view mode. Fog, not the far plane, is what limits how far you can see.
}

/** Push the display settings that are now shader-side rather than CSS-side. */
function _applyDisplaySettings(brightness, colorblind) {
    if (!chunkUniforms) return;
    chunkUniforms.uBrightness.value = brightness ?? 1.0;
    chunkUniforms.uColorMode.value =
        colorblind === 'protanopia'   ? 1 :
        colorblind === 'deuteranopia' ? 2 :
        colorblind === 'tritanopia'   ? 3 : 0;
}

// ── Selection + break state ───────────────────────────────────────────────────

let _selBlock    = null;   // the block under the crosshair ({ x, y, z }), which glows (uSelect); null: none
let _breakTarget = null;   // { x, y, z, blockId }
let _breakProgress = 0;   // 0..1

// ── Player state ──────────────────────────────────────────────────────────────

let _gameMode    = 'CREATIVE';
let _hotbarSlot  = 0;
let _isDead        = false;
let _damageFade    = 0;     // 0..1, drives vignette
let _attackCharge  = 0;   // 0..1
let _suffocateTimer = 0;   // seconds inside an opaque block
let _eatTimer      = 0;   // 0..EAT_TIME while eating food
let _creativeMineCD = 0;  // seconds remaining before next creative break

// Ground-spawn state. While _spawnPending the player hovers (physics frozen)
// until terrain around the spawn column has generated and a dry, open surface
// is found, then the player is dropped onto it.
let _spawnPending = false;
let _spawnXZ      = { x: 0, z: 0 };
let _spawnStart   = 0;
let _spawnHome    = true;  // the ground spawn under way is at the world's spawn (not beside another player)
let _worldSpawn   = null;  // { x, z } — where this player first landed at the world's spawn; kept with their state

const EAT_TIME = 1.5;       // seconds to hold right-click to consume food
const CREATIVE_MINE_CD = 0.3; // seconds between creative mining breaks

// ── Camera ────────────────────────────────────────────────────────────────────

let yaw   = 0;
let pitch = 0;
const PITCH_LIMIT = Math.PI / 2 - 0.01;
let _bowZoom = false;

const _camQ  = new THREE.Quaternion();
const _camQy = new THREE.Quaternion();
const _camQx = new THREE.Quaternion();
const _axisY = new THREE.Vector3(0, 1, 0);
const _axisX = new THREE.Vector3(1, 0, 0);
const _camFwd = new THREE.Vector3();

// ── Mouse state ───────────────────────────────────────────────────────────────

const MOUSE = { left: false, right: false };
let _rightJust  = false;
// The controller's two triggers stand in for the two mouse buttons (see _padButtons).
let _padBreak = false, _padUse = false;
// How fast the right stick turns the camera when pushed all the way, in
// radians a second, at Look Sensitivity 1.0.
const PAD_LOOK_RATE = 2.6;
let _bowDrawing = false;
let _bowCharge  = 0;      // 0..1, fills while holding right-click with bow

// ── Keyboard ──────────────────────────────────────────────────────────────────

const KEYS = {};

// Presses since the last tick. The game reads keys and the mouse buttons once
// a frame, as held or not; a key tapped, or a button clicked, between two
// frames — easily done when frames are slow — went down and up again before
// it was looked at, and was lost: no jump, no blow. So for one tick a press
// counts as held even if it has already been let go (_holdTaps), and is let
// go again after it (_releaseTaps).
const _tapped = new Set();      // key codes that went down since the last tick
let _leftTapped = false;        // the left button went down since the last tick
const _tapHeld = [];            // … held for this tick only
let _leftTapHeld = false;

function _holdTaps() {
    for (const code of _tapped) if (!KEYS[code]) { KEYS[code] = true; _tapHeld.push(code); }
    _tapped.clear();
    _leftTapHeld = _leftTapped && !MOUSE.left;
    if (_leftTapHeld) MOUSE.left = true;
    _leftTapped = false;
}

function _releaseTaps() {
    for (const code of _tapHeld) KEYS[code] = false;
    _tapHeld.length = 0;
    if (_leftTapHeld) { MOUSE.left = false; _breakTarget = null; _breakProgress = 0; _leftTapHeld = false; }
}

// ── Initialization ────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
    const canvas = document.getElementById('gameCanvas');

    scene            = new THREE.Scene();
    scene.background = new THREE.Color(SKY_COLOR);
    scene.fog        = new THREE.Fog(0x87CEEB, 160, 280);

    camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, CAMERA_FAR);

    // The chunk shaders are GLSL3 and sample a sampler2DArray, so WebGL2 is
    // required. Fail loudly here rather than rendering a black screen later.
    if (!_checkWebGL2(canvas)) return;

    // powerPreference matters a lot on Windows laptops with switchable graphics:
    // without it the browser may bind the integrated GPU for the whole session.
    //
    // preserveDrawingBuffer is deliberately NOT set. It forces the compositor to
    // retain the back buffer every frame on many drivers. World screenshots are
    // taken by capturing the canvas in the same task as the render instead —
    // see _render() / _capturePendingScreenshot().
    renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: false,
        powerPreference: 'high-performance',
    });
    renderer.setSize(window.innerWidth, window.innerHeight);
    _applyPixelRatio();
    _warnIfSoftwareRenderer();
    _safeCompileAsync(renderer);

    // Opaque objects front to back. Three.js sorts by material before depth, to
    // save material switches — but every chunk has its own material (for its
    // light texture), so that order was just the order chunks were created in.
    // Nearest first lets the GPU reject hidden fragments before shading them,
    // and the chunk fragment shader is the expensive part of a frame.
    renderer.setOpaqueSort((a, b) =>
        (a.groupOrder - b.groupOrder) || (a.renderOrder - b.renderOrder) || (a.z - b.z) || (a.id - b.id));

    ambientLight = new THREE.AmbientLight(0xffffff, 0.45);
    scene.add(ambientLight);

    sunLight = new THREE.DirectionalLight(0xfffaed, 0.90);
    sunLight.position.set(0.6, 1.0, 0.4).normalize();
    scene.add(sunLight);

    // Chunk materials are created per chunk once the block texture atlas is
    // built (startWorldLoad → _createChunkMaterials, then _chunkLight).
    scene.add(chunkGroup);
    scene.add(opaqueGroup);

    _shadows = new ShadowMapper(renderer);
    _shadows.setLevel(_gfx.shadows);
    _shadows.onCull = _cullShadowChunks;   // chunks inside the shadow box, not the view
    _shadows.notMoving = [chunkGroup, opaqueGroup];
    _atmos = new Atmosphere(scene);
    _atmos.setSkyMode(_gfx.sky);
    _atmos.setCloudLevel(_gfx.clouds);
    _atmos.setParticleScale(PARTICLE_LEVELS[_gfx.particles] ?? 0.6);
    _atmos.setVolume(_gfx.weatherVolume);
    _atmos.setReduceMotion(_gfx.reduceMotion);
    _atmos.onStrike = _onLightningStrike;
    _post = new PostFX(renderer);
    _post.setEnabled(_gfx.eyeAdaptation);
    _underView = new UnderwaterView(_atmos.uniforms);
    if (_gfx.eyeAdaptation && !_post.supported) console.warn('[world] Eye Adaptation needs float render targets; off');
});

// ── World load event ──────────────────────────────────────────────────────────

document.addEventListener('WorldJS_startWorldLoad', async (e) => {
    const {
        gamepackData = {}, worldId = null, worldSeed = null, worldName = '',
        playerPos = null, gameMode = 'SURVIVAL', terrainStyle = 'blocky', gentle = undefined,
        daylightCycle = true, weatherCycle = null, weather = 'dynamic', jump = null, worldGen = 1, flat = null,
        guest = false, stateKey = '', stateKeyOld = '', workers = 0, online: viaOnline = false, pvp = true,
    } = e.data ?? {};
    // A load takes a few seconds and waits on the network, the workers and the
    // textures; the world can be left, and another begun, while it does. Each
    // wait is followed by a look at whether this load is still the one wanted.
    const token = ++_loadToken, stale = () => token !== _loadToken;
    _warming = performance.now();   // nothing is drawn until the shaders are ready (_prepareShaders)
    _guest = !!guest;
    _worldName = String(worldName || '');
    _stateKey = _guest ? String(stateKey || 'guest') : '';
    _pvp = pvp !== false;
    _lanOpen = false;
    // An online game somebody else hosts: the room is in hand already (Online.js), and it is the only way to the world.
    _remote = !!viaOnline && !!online.session && online.remote;
    _gamepack = gamepackData;
    _pendingSig = '';
    _chests = new Map();
    _chestsDirty = false;
    _otherPos.length = 0;
    // Where this world's players start, and come back to (see _worldHome).
    _homeFlat = flat;
    _home = null;
    _worldSpawn = null;      // (the saved state, read below, says where it is if it was ever found)

    _gameMode = gameMode;
    _gentle = gentleRadius(gentle);
    _terrainStyle = terrainStyle === 'smooth' && _gentle > 0 ? 'smooth' : 'blocky';
    _worldGen = worldGen;

    // Reset survivals stats to safe defaults; will be overwritten by saved state below.
    me.health = 100;
    me.hunger = 100;
    me.energy = 100;

    _blockReg = buildRegistryFromGamePack(gamepackData);
    _connId = _blockReg.getByName('STRUCTURE_CONNECTOR')?.id ?? -1;
    _connectors.clear();
    _extendBlockTextures(_blockReg);
    _itemReg  = buildItemRegistryFromGamePack(gamepackData);
    _itemToBlock = _buildItemToBlock(gamepackData.blocks ?? []);
    _oldLogs = _oldLogMap();

    worldState = new WorldState();
    if (worldSeed != null) worldState.seed = worldSeed;

    _smooth    = _terrainStyle === 'smooth' ? new SmoothTerrain(worldState, _blockReg, _gentle) : null;
    _physics   = new PlayerPhysics(worldState, _blockReg);
    _physics.smooth = _smooth;
    _inventory = new Inventory(100);
    _inventory.setItemRegistry(_itemReg);

    _water    = new WaterSimulator(worldState, _blockReg);
    _water.onChange = _waterChanged;
    // Smooth worlds: natural ground with nothing over it that fills less than
    // IN_GROUND_FILL of its block is an open block to body and fed water — the
    // water is in it, the ground stays (the user, 2026-12-10). The simulator
    // asks only of natural ground; the shapes are the ones drawn.
    if (_smooth) {
        const kindOf = _smooth.kind;
        _water.inGround = (x, y, z) => kindOf[worldState.getBlock(x, y + 1, z)] === KIND_EMPTY && _smooth.fillAt(x, y, z) < IN_GROUND_FILL;
        // … and it crosses between such ground and the block beside it only where the ground comes down under the water's surface along that side.
        _water.sideOpen = (x, y, z, d) => _smooth.sideLow(x, y, z, d) < WATER_SURFACE;
        // Water changing does not change the shapes: SmoothTerrain keeps them through it.
        worldState.shapeKind = kindOf;
    }
    // What water takes away is left lying — in the world's own game: every game works the water out, and one flower is one flower.
    _water.onWash = (x, y, z, id) => { if (!_guest) _dropItems(_blockReg.get(id), { x: x + 0.5, y: y + 0.4, z: z + 0.5 }); };
    _shapes   = _blockReg.shapes;
    _ticking.clear(); _waterDirty.clear(); _sleepers.clear();
    _bedSpawn = null; _burnT = 0; _rest = null; _sleepT = 0;
    if (_shut) { _shut = null; window.dispatchEvent(new CustomEvent('ww_sleepCut')); }   // eyes shut as the last world was left: open them
    worldState.onEdit = _onBlockEdit;
    _crafting = new CraftingSystem();
    _crafting.loadRecipes(gamepackData.recipes ?? []);

    _entities = new EntityManager(worldState, _blockReg, _itemReg, scene);
    // Mobs are lit by the sky light where they stand and by the time of day.
    _entities.lightAt = _lightAt;
    _entities.seen = _mobSeen;      // and only posed where they, or their shadows, can be seen
    _entities.keeper = !_guest;     // the owner's game keeps the mobs that are left behind, with the world
    _entities.onSound = (name, at, o) => (name === 'step' ? _mobStep(at, o)
        : !sound.has(name) && name.includes('_f_') ? sound.play(name.replace('_f_', '_'), { at, ...o })      // no woman's voice: the man's
        : sound.play(name, { at, ...o }));
    // Mobs in the water, and things dropped into it: rings, splashes, bubbles.
    _entities.onSwim = _bodySwims;
    // What the country is where a mob comes into the world: a Quiddle is dressed for it.
    _entities.placeOf = (x, y, z) => (_atmos?.climateModel ? _atmos.climateModel.at(x, y, z, { temp: 0.5, humidity: 0.5, precipitation: 1, affinity: {}, biome: null }) : null);
    _entities.onSplash = (x, y, z, strength) => _splash(x, y, z, strength);
    _sounds = new GameSounds();
    _particles = new Particles(scene, (x, y, z) => !!worldState && _pointBlocked(x, y, z));
    _particles.setLevel(_gfx.particles);
    _particles.wind = _atmos.wind;      // debris blows in the weather's wind
    _particles.waterAt = _pointInWater; // bubbles go at the surface, drops into it
    _particles.camera = camera;         // bubbles face it
    _explosions = new Explosions(scene, _atmos.uniforms, (x, y, z) => !!worldState && _pointBlocked(x, y, z));
    _explosions.scale = _particles.scale;
    _explosions.wind = _atmos.wind;
    _explosions.reduce = !!_gfx.reduceMotion;
    _savedAtmos = null;
    _entities.smooth = _smooth;
    await _entities.loadModels();   // mob textures, so the first mob of a kind does not wait for them
    if (stale()) return;
    _entities.loadEntityTypes(gamepackData.entities ?? []);
    if (!_physics) return;          // quitWorld raced the textures
    _playerModel = new PlayerModel(_entities.models, _skin);
    scene.add(_playerModel.mesh);
    // The hands in first person (Hands.js) are put away for now: they did not look right.
    if (SHOW_HANDS) { _hands = new Hands(_entities.models); _hands.setSkin(_skin); }
    _entities.extraCasters.push((out, o) => _playerModel.caster(out, o));
    _camDist = 0;
    _entities.setBiomeData(gamepackData.biomes ?? []);

    // Expose inventory on window.me so main.js can read it
    window.me.inventory = _inventory;

    // Build block texture atlas and create shader materials before workers start
    const texArray = await _buildBlockTextureArray();
    if (stale()) return;
    _createChunkMaterials(texArray);
    // The mobs and the other players are veiled by the fog, the cloud and the water as the ground is (MobModels.setFog).
    _entities?.models.setFog(chunkUniforms);

    const workerUrl = new URL('./workers/worldWorker.js', import.meta.url);
    // A further pane of a split screen shares the machine's cores with the others.
    workerPool = new WorkerPool(workerUrl, workers > 0 ? workers : undefined);
    await workerPool.init({
        seed:          worldState.seed,
        blockRegistry: _blockReg.serialize(),
        biomes:        gamepackData.biomes ?? [],
        blockFaceMap:  _faceMap,
        terrainStyle:  _terrainStyle,
        gentle:        _gentle,
        terrain:       gamepackData.terrain ?? [],
        worldGen:      _worldGen,
        farPalette:    _farPalette(_blockReg),
        flat,                                    // a Flat world's settings, or null
    });
    if (stale()) return;

    chunkManager = new ChunkManager(worldState, workerPool, _renderDist);
    chunkManager.worldId = worldId;
    chunkManager.smooth  = _terrainStyle === 'smooth';
    chunkManager.woodIds = _woodIds(_blockReg);
    chunkManager.onMeshReady        = _onMeshReady;
    chunkManager.onLightReady       = _onLightReady;
    chunkManager.onChunkUnload      = _onChunkUnload;
    chunkManager.onChunkHide        = _onChunkHide;
    chunkManager.onChunkLoaded      = _onChunkLoaded;

    if (worldId && _remote) {
        // The host's world: its chunks, and this player's place in it, come through the room.
        worldClient = online.worldClient(worldState);
        await worldClient.fetchManifest();
        if (stale()) return;
        chunkManager.worldClient = worldClient;
        _autoSaveTimer = setInterval(() => { _saveAll(); _savePlayerState(); }, AUTO_SAVE_MS);
        const state = await online.session?.loadState();
        if (stale()) return;
        if (state) _applyPlayerState(state);
    } else if (worldId) {
        worldClient = new WorldClient(WS_URL);
        try {
            await worldClient.connect();
            await worldClient.fetchManifest(worldId);
            chunkManager.worldClient = worldClient;
            _autoSaveTimer = setInterval(() => _saveAll(), AUTO_SAVE_MS);
        } catch {
            console.warn('[world] Save server unreachable — world will not be persisted');
            worldClient?.close();   // stop the auto-reconnect loop for this discarded client
            worldClient = null;
        }
        if (stale()) return;

        // Load saved player state if available
        try {
            const res = await fetch(_stateUrl(worldId));
            if (res.ok) {
                let state = await res.json();
                // Nothing under who this player is: their place may be kept under what they were called (it was, once).
                if (!state && _guest && stateKeyOld && stateKeyOld !== _stateKey) {
                    state = await (await fetch(`${SERVER_URL}/api/worlds/${worldId}/player-state?player=${encodeURIComponent(stateKeyOld)}`)).json().catch(() => null);
                }
                if (state) _applyPlayerState(state);
                if (!_guest) _savedAtmos = state?.atmosphere ?? null;
            }
        } catch { /* server offline */ }
        // What other players changed in chunks this game never had loaded, last time.
        if (!_guest) await _loadPendingEdits(worldId);
        // What is in the world's chests (its owner's game keeps them).
        if (!_guest) await _loadChests(worldId);
        if (!_guest) await _loadOps(worldId);
        // … and its mobs, where they were when it was last left.
        if (!_guest) await _loadMobs(worldId);
    }

    if (stale() || !_physics) return; // guard if quitWorld raced

    // Whoever else is playing this world (a second pane of a split screen, a
    // guest from the network): join them — or be the first, whom they join.
    // Before any chunk is asked for: what the others have built is put down
    // as each chunk arrives, and has to be known by then.
    let hostAt = null;
    if (worldId) {
        const welcome = await _joinSession(worldId, viaOnline ? online.session : null);
        if (stale() || !_physics) return;
        if (welcome && !_mp.isHost) {
            if (welcome.atmos) _savedAtmos = welcome.atmos;
            const s = welcome.players?.find(p => p.id === welcome.hostId)?.state;
            if (Array.isArray(s)) hostAt = { x: s[0], y: s[1], z: s[2] };
        }
        if (!welcome && _guest) {
            // A guest has no game without the host's. (Turned away — sent off earlier, or the game is full — they are told which.)
            window.dispatchEvent(new CustomEvent('ww_sessionClosed', { detail: { reason: ['kicked', 'full'].includes(_joinRefused) ? _joinRefused : 'unreachable' } }));
            return;
        }
    }

    // Low-detail land beyond the chunks (Graphics → Far Terrain).
    _far = new FarTerrain(scene, workerPool, _makeFarMaterial);
    _far.setDistance(_farExtra);
    _applyViewDistance();
    _farEditsOut = new Map();
    if (worldId && !_remote) _loadFarEdits(worldId);

    // Time of day and weather: carried on from the save, with the world's
    // Daylight Cycle and Weather settings from its world.json.
    _atmos.startWorld({
        seed: worldState.seed, biomes: gamepackData.biomes ?? [], world: worldState,
        saved: _savedAtmos, daylightCycle, weatherCycle, weather, jump, worldGen: _worldGen, flat,
    });

    await _prepareShaders();
    if (stale()) return;
    _warmShaders();
    _warming = 0;
    _post?.resetAdaptation();

    _spawnPending = false;
    _loadGateDone = false;   // re-gate the loading screen for this world
    if (me.position && me.position.fromSave) {
        // Returning player — keep their saved position.
        me.position = { x: me.position.x, y: me.position.y, z: me.position.z };
    } else if (hostAt) {
        // Someone new to a game under way starts beside whoever is hosting it
        // (which is not where they come back to if they die: that is the world's).
        _beginGroundSpawn(hostAt.x, hostAt.z, false);
    } else if (_guest && (playerPos?.x || playerPos?.z)) {
        // … or, with no word yet of where the host is, on good land near
        // where the world's owner last was (`playerPos`: the world's record of it).
        const near = _goodLandNear(playerPos.x, playerPos.z);
        _beginGroundSpawn(near.x, near.z, false);
    } else {
        // Fresh spawn — drop onto the ground once terrain loads, at the
        // world's spawn (_worldHome).
        const home = _worldHome();
        _beginGroundSpawn(home.x, home.z);
    }
    camera.position.set(me.position.x, me.position.y + CAMERA_HEIGHT, me.position.z);
    camera.rotation.set(0, 0, 0);

    _isDead         = false;
    _damageFade     = 0;
    _attackCharge   = 0;
    _suffocateTimer = 0;
    _showInsideBlock(0);   // nothing left over from the last world (the first look is after the spawn)
    _eatTimer       = 0;

    // Persistence + spawn position are now established. Release the generation gate
    // so the render loop's chunk dispatches load saved edits from disk (rather than
    // regenerating fresh terrain over the player's build during the connect window).
    chunkManager.ready = true;

    console.log('[world] Loaded — seed:', worldState.seed, '— mode:', _gameMode,
                '— terrain:', _terrainStyle + (_terrainStyle === 'smooth' ? ` (gentle ${_gentle})` : ''), '— workers:', workerPool.workerCount);
});

/**
 * Draw, while the loading screen is up, everything the world can show later,
 * so every shader is ready before it is needed. A shader is only finished —
 * ANGLE turns it into a Direct3D shader — on the first draw that uses it, and
 * that took 100–550 ms on integrated graphics: a frozen frame the first time
 * the player looked at a block (the selection outline), a mob appeared, an
 * item dropped, or it rained, struck lightning or formed a tornado. Compiling
 * ahead (renderer.compile) is not enough; it has to be a real draw. Hidden
 * objects are shown and empty instanced ones given one instance for a single
 * render clipped to one pixel, then everything is put back.
 */
/**
 * A world's shaders, made ready in the background while it loads
 * (KHR_parallel_shader_compile, through compileAsync), before anything of it
 * is drawn: the frames drawn behind the loading screen used to compile each
 * as they first met it, the page waiting on every one — the terrain's two
 * half a second each, the clouds and the shadows a few tenths more, about
 * three seconds of a page that did not move. `_warmShaders` then draws them
 * once (ANGLE finishes a shader on its first draw), with nothing left to wait for.
 */
async function _prepareShaders() {
    if (!renderer) return;
    const extra = [...(_entities?.warmupObjects() ?? []), ..._warmChunkMeshes(), ...(_far?.warmupObjects() ?? [])];
    for (const o of extra) scene.add(o);
    const jobs = [];
    try {
        // For the target they will really draw into (see _warmShaders).
        const post = !!_post?.active;
        if (post) _post.begin();
        jobs.push(renderer.compileAsync(scene, camera));
        if (_hands) jobs.push(renderer.compileAsync(_hands.scene, _hands.camera));
        if (_underView) jobs.push(renderer.compileAsync(_underView.scene, _underView.camera));
        renderer.setRenderTarget(null);
        if (_atmos) jobs.push(_atmos.compileAsync(renderer, camera));
        if (_post) jobs.push(_post.compileAsync());
        if (_shadows) jobs.push(_shadows.compileAsync());
    } catch (e) {
        console.warn('[world] shaders not made ready in the background:', e?.message ?? e);
    } finally {
        renderer.setRenderTarget(null);
        for (const o of extra) {
            scene.remove(o);
            if (o.userData.warmupGeometry) o.geometry.dispose();
        }
    }
    // Never a load held up for good by one that does not say it is done.
    await Promise.race([Promise.allSettled(jobs), new Promise(r => setTimeout(r, 8000))]);
}

function _warmShaders() {
    if (!renderer) return;
    const undo = [];
    const set = (obj, prop, value) => { undo.push([obj, prop, obj[prop]]); obj[prop] = value; };
    const extra = [...(_entities?.warmupObjects() ?? []), ..._warmChunkMeshes(), ...(_far?.warmupObjects() ?? [])];
    for (const o of extra) scene.add(o);
    scene.traverse((o) => {
        if (!o.material) return;
        if (!o.visible) set(o, 'visible', true);
        if (o.frustumCulled) set(o, 'frustumCulled', false);   // wherever it is, draw it
        // Nothing is drawn for zero instances, which would leave the shader cold.
        if (o.isInstancedMesh && o.count === 0) set(o, 'count', 1);
        if (o.geometry?.isInstancedBufferGeometry && o.geometry.instanceCount === 0) set(o.geometry, 'instanceCount', 1);
    });
    // With Eye Adaptation the scene is drawn into PostFX's linear target, and
    // Three.js's own materials compile differently for a target than for the
    // canvas — so warm them for the one they will really draw into.
    const post = !!_post?.active;
    try {
        if (post) {
            _post.begin();
            _post.target.scissor.set(0, 0, 1, 1);
            _post.target.scissorTest = true;
            renderer.setRenderTarget(_post.target);   // picks up the target's scissor
        }
        if (_atmos) _atmos.uniforms.uLinearOut.value = post;
        renderer.setScissorTest(true);
        renderer.setScissor(0, 0, 1, 1);
        renderer.render(scene, camera);
    } finally {
        renderer.setScissorTest(false);
        if (post) { _post.target.scissorTest = false; renderer.setRenderTarget(null); }
        if (_atmos) _atmos.uniforms.uLinearOut.value = false;
        for (let i = undo.length - 1; i >= 0; i--) { const [obj, prop, value] = undo[i]; obj[prop] = value; }
        for (const o of extra) {
            scene.remove(o);
            if (o.userData.warmupGeometry) o.geometry.dispose();
        }
    }
    _atmos?.warm(renderer, camera);
    _post?.warm();
}

/**
 * One triangle each with the opaque and transparent chunk materials, laid out
 * like a real chunk mesh, so the chunk shaders are warmed too — the transparent
 * one in particular would otherwise first draw whenever
 * water or leaves first come into view. The materials are kept in chunkLights
 * under a private key, so they live until the world is left and Three.js never
 * drops the programs in between.
 */
function _warmChunkMeshes() {
    if (!chunkUniforms) return [];
    const mats = _chunkLight('__warmup');
    const geo = _chunkTriangle(true);
    const meshes = [new THREE.Mesh(geo, mats.opaque), new THREE.Mesh(geo, mats.transparent)];
    for (const m of meshes) m.userData.warmupGeometry = true;   // freed after the warm-up draw
    return meshes;
}

function _applyPlayerState(state) {
    if (state.position) {
        me.position = { ...state.position, fromSave: true };
    }
    if (state.rotation) {
        yaw   = state.rotation.yaw   ?? 0;
        pitch = state.rotation.pitch ?? 0;
    }
    if (state.health   != null) me.health   = state.health;
    if (state.hunger   != null) me.hunger   = state.hunger;
    if (state.energy   != null) me.energy   = state.energy;
    if (state.inventory && _inventory) _inventory.fromJSON(state.inventory);
    // Where they first stood in this world, which is where dying brings them back to.
    if (Number.isFinite(state.spawn?.x) && Number.isFinite(state.spawn?.z)) {
        _worldSpawn = { x: Math.floor(state.spawn.x), z: Math.floor(state.spawn.z) };
    }
    const b = state.bed;
    if (b && [b.x, b.y, b.z].every(Number.isInteger)) _bedSpawn = { x: b.x, y: b.y, z: b.z };
}

// ── Quit event ────────────────────────────────────────────────────────────────

document.addEventListener('WorldJS_quitWorld', () => {
    _loadToken++;                 // a load still under way stops at its next step
    _warming = 0;
    clearInterval(_autoSaveTimer);
    _autoSaveTimer = null;

    const client = worldClient;   // capture before nulling so we can flush + close it
    _showInsideBlock(0);
    // A structure half built is finished first, so that what is saved is all of it, not half.
    try { _tickStructures(true); } catch (e) { console.error('A structure could not be finished', e); }
    _saveAll(true);               // queues the final chunk save onto the socket
    // … and asks for the world's thumbnail, which is taken right after a frame is drawn: draw one now.
    if (_pendingScreenshotWorldId !== null && renderer && scene) { try { _render(); } catch { /* a world half loaded */ } }
    _savePlayerState();
    _saveChests();
    _saveMobs();
    _structParts.clear();
    _structOutline = null;            // the scene goes with the world
    _dropPins();
    _structPins = [];
    _tintReset();
    for (const done of [..._chestWaits.values()]) done(null);
    _chatShow({ kind: 'clear' });                 // what was said in this world stays in it
    _otherPos.length = 0;
    // Release mob geometries, sprite materials and item textures before the
    // scene is torn down; these are GPU-side and are not reclaimed by GC alone.
    _mp?.close();
    if (_mp && _mp === online.session) online.release();
    _mp = null;
    _reader?.close();
    _reader = null;
    _others?.dispose();
    _others = null;
    _playerModel?.dispose();
    _playerModel = null;
    _hands?.dispose();
    _hands = null;
    _entities?.dispose();
    _sounds?.end();
    _sounds = null;
    _particles?.dispose();
    _particles = null;
    _explosions?.dispose();
    _explosions = null;
    _atmos?.endWorld();
    _far?.dispose();
    _far = null;
    _disposeAll();

    chunkManager = null;
    worldClient  = null;
    // Let the queued save drain, THEN close the socket — closing immediately would
    // drop the player's final edits.
    if (client) _flushAndCloseClient(client);
    // Fully terminate the worker pool — clearQueue() alone leaves the workers
    // alive. Without this, the next world spins up a second pool while the old
    // one keeps running with the previous world's seed.
    workerPool?.terminate();
    workerPool = null;
    worldState = null;
    // Do NOT call renderer.dispose() — it destroys the WebGL context and makes
    // the renderer unusable for the next world load in the same session.
    _blockReg = _itemReg = _physics = _inventory = _water = _entities = _crafting = null;
    _smooth = null;
    _terrainStyle = 'blocky';
    _gentle = 4;
    _worldGen = 1;
    _oldLogs = null;

    // Drop the HUD's cached handles and last-written values so the next world
    // starts from a clean slate rather than skipping writes that look unchanged.
    _hud.ready = false;
    _loadGateDone = false;
    _viewFrustumValid = false;
    _visDirty = true; _visUrgent = false; _visAt = -1;
    _visCx = _visCz = _visSec = NaN;
});

// ── Tick event ────────────────────────────────────────────────────────────────

document.addEventListener('WorldJS_tick', (e) => {
    _holdTaps();
    try { _worldTick(e); } finally { _releaseTaps(); }
});

function _worldTick(e) {
    if (!chunkManager) return;

    // While the loading screen is up, report how much of the area around the
    // player has finished meshing so main.js can gate the reveal + drive the bar.
    if (!_loadGateDone) _reportLoadGate();

    const dt = Math.min(e.data?.dt ?? 0.016, 0.1);
    // The pause menu stops the world — when it is this player's alone. With
    // others in it, or open for others to come into (the network, online), one
    // player's pause menu stops nothing.
    _paused = !!e.data?.paused && !_shared();

    const isLocked = !!document.pointerLockElement;
    if (_wasLocked && !isLocked) { _saveAll(); _savePlayerState(); }
    _wasLocked = isLocked;

    if (_isDead) {
        // The mobs go on (the ones this game runs are other players' to meet
        // too): as for a spectator — nobody for them to mind here, nothing
        // spawned, nothing picked up, and those beside another player handed over.
        if (_atmos) _entities.lightDir = _atmos.state.lightDir;
        _entities.update(dt, me.position, _inventory, 'SPECTATOR');
        _updatePlayerModel(dt); _mpTick(dt); _render();
        return;
    }

    // Waiting for a ground spawn: keep loading terrain around the spawn column and
    // hold the player frozen above it until a surface is found.
    if (_spawnPending) {
        _tryGroundSpawn();
        _mpTick(dt);
        _camFwd.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).normalize();
        _updateCamera();
        chunkManager.update(me.position, _camFwd, { x: 0, z: 0 });
        _updateHUD();
        _render();
        return;
    }

    // Paused, alone: nothing moves. Not the player, the mobs, the water, the
    // clock or the weather (_render gives the atmosphere no time), and nothing
    // is mined, eaten or hungered for. The land goes on loading, and the frame
    // is drawn. (Only the clock used to stop: a player in the pause menu could
    // drown, be struck by a mob, or come back to night.)
    if (_paused) {
        _sounds?.miningStopped();
        _updateCamera();
        chunkManager.update(me.position, _camFwd, { x: 0, z: 0 });
        _updateHUD();
        _render();
        return;
    }

    // Build input object for physics. Movement keys are only honoured while the
    // pointer is locked to the game — when paused or in a menu the character
    // must not respond to WASD / Space. A controller needs no lock: while it
    // is the device in use and the game is being played, gamepad.js says so
    // (`play`) and gives what its sticks and buttons ask for.
    const pad = window.__wwPad;
    const padPlay = !!pad?.play;
    const controlsActive = padPlay || document.pointerLockElement === document.getElementById('GameScreen');
    if (padPlay) {
        // The right stick turns at a rate, so unlike the mouse it is scaled by dt.
        const rate = PAD_LOOK_RATE * _sensMult * dt;
        yaw   -= pad.lookX * rate;
        pitch -= pad.lookY * rate * (_invertY ? -1 : 1);
        pitch  = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, pitch));
    }
    _padButtons(padPlay && pad.breakHeld, padPlay && pad.useHeld);
    const fwd      = _horizontalForward();
    const rightDir = { x: fwd.z, z: -fwd.x };
    const input = {
        forward:  controlsActive && !!KEYS['KeyW'],
        backward: controlsActive && !!KEYS['KeyS'],
        left:     controlsActive && !!KEYS['KeyA'],
        right:    controlsActive && !!KEYS['KeyD'],
        jump:     controlsActive && (!!KEYS['Space'] || (padPlay && pad.jump)),
        // Shift, either one: crouch, and go down when flying. (It was Ctrl, and
        // Ctrl with W held — walking forward — is what closes a window.)
        sneak:    controlsActive && (!!KEYS['ShiftLeft'] || !!KEYS['ShiftRight'] || !!KEYS['KeyQ'] || (padPlay && pad.sneak)),
        // Sprinting: the movement key that is held was tapped twice (_sprintKey).
        sprint:   controlsActive && ((_sprintKey && _moveKeyHeld()) || (padPlay && pad.sprint)),
        moveF:    padPlay ? pad.moveF : 0,
        moveR:    padPlay ? pad.moveR : 0,
        fwd,
        rightDir,
    };

    _applyWeatherToPlayer();
    _pushPlayer();
    // Sitting or lying down nothing moves the player but getting up (_restTick).
    const result = _rest ? (_restTick(input), RESTING) : _physics.update(me.position, input, dt, _gameMode, {
        hunger: me.hunger, energy: me.energy,
    });
    const lying = _rest?.kind === 'lie';

    // The feet go up a slope's edge, or down onto one, in no time; the eyes
    // follow over a tenth of a second or so.
    _crouch += ((_physics.crouching ? 1 : 0) - _crouch) * (1 - Math.exp(-dt * 14));
    _eyeEase = Math.max(-0.7, Math.min(0.7, _eyeEase - _physics.stepped)) * Math.exp(-dt * EYE_EASE);
    if (Math.abs(_eyeEase) < 0.002) _eyeEase = 0;

    if (result.fallDamage > 0) _applyDamage(result.fallDamage);
    if (result.fellIntoVoid)   _applyDamage(20);
    _tickSounds(dt, result, _physics.crouching);
    _tickSwimFx(dt, result);

    if (_gameMode === 'SURVIVAL') { _survivalTick(dt); _restRegen(dt); }
    _sleepTick(dt);

    if (!_rest) _checkSuffocation(dt);
    _sneakHeld = input.sneak;
    _tickWater(dt);
    _tickBlocks(dt);
    _tickStructures();
    _drawPins(performance.now());
    _burn(dt);
    _particles?.update(dt);
    _explosions?.update(dt, me.position);
    // Mobs are shaded by the same sun or moon as the terrain.
    if (_atmos) _entities.lightDir = _atmos.state.lightDir;
    _entities.update(dt, me.position, _inventory, _gameMode);

    // Raycast for block targeting
    _camFwd.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).normalize();
    const origin = _rest ? { ..._rest.eye } : { x: me.position.x, y: _eyeY(), z: me.position.z };
    // Against the ground as it is drawn: in a smooth world the look passes
    // over the part of a voxel that is cut away, to what is behind it.
    _riseX = NaN;      // (the world may have changed since the last look)
    const hit    = raycast(worldState, _blockReg, origin, { x: _camFwd.x, y: _camFwd.y, z: _camFwd.z }, INTERACT_REACH, _inDrawn, _smooth ? _riseAt : null);
    // A block that is not a cube is met on one of its own faces, which need
    // not be a side of its voxel: the top of a slab, the leaf of a door. What
    // is put down against it goes by that face.
    if (hit) {
        const sh = _shapes.of(hit.blockId);
        if (sh) {
            const hx = origin.x + _camFwd.x * hit.t, hy = origin.y + _camFwd.y * hit.t, hz = origin.z + _camFwd.z * hit.t;
            const lift = sh.soft && _smooth && _smooth.isMesh(worldState.getBlock(hit.x, hit.y - 1, hit.z)) ? _smooth.topAt(hit.x, hit.y - 1, hit.z) - 1 : 0;
            const n = _shapes.faceAt(sh, worldState, hx, hy, hz, _camFwd.x, _camFwd.y, _camFwd.z, lift);
            if (n) hit.face = { x: n[0], y: n[1], z: n[2] };
        }
    }
    // Ground met under ground: the look went through the open part of the
    // voxel over it and came to that voxel's own surface, which on a slope
    // climbing in x and z at once can lie half a block under it — or, in a
    // cave, to the surface of a ceiling rising into the voxel over it
    // (SmoothShape, "Half corners"). It is that block that is looked at, on
    // its top (or bottom).
    // On steep ground a top comes down through the blocks under it
    // (SmoothShape, "Steep ground"): ground met there is that top's, up to
    // SMOOTH_DEEP − 1 blocks over.
    if (hit && _smooth && _smooth.isMesh(hit.blockId)) {
        let d = 0;
        if (hit.face.y === 1 && _smooth.isMesh(worldState.getBlock(hit.x, hit.y + 1, hit.z))) {
            d = 1;
            while (d < SMOOTH_DEEP - 1 && _smooth.isMesh(worldState.getBlock(hit.x, hit.y + d + 1, hit.z))) d++;
        } else d = _smooth.ownerAt(hit.x, hit.y, hit.z, origin.x + _camFwd.x * hit.t, origin.y + _camFwd.y * hit.t, origin.z + _camFwd.z * hit.t);
        if (d !== 0) { hit.y += d; hit.blockId = worldState.getBlock(hit.x, hit.y, hit.z); hit.face = { x: 0, y: Math.sign(d), z: 0 }; }
    }

    // Mob targeting — check before block so mobs in front of walls are hit correctly.
    // One behind a wall is not in reach at all: the wall is. (The ray to the
    // mob took no notice of blocks, so a mob could be struck through them.)
    let mobHit = _entities?.getClosestMobInRay(origin, _camFwd, INTERACT_REACH) ?? null;
    if (mobHit && !_clearSight(origin.x, origin.y, origin.z, _camFwd.x, _camFwd.y, _camFwd.z, mobHit.t)) mobHit = null;
    // Another player, where players can hurt each other: the same rules — in reach, in plain sight, nearer than any mob.
    let foe = _pvp && _gameMode !== 'SPECTATOR' ? _otherInRay(origin, _camFwd, INTERACT_REACH) : null;
    if (foe && ((mobHit && mobHit.t <= foe.t) || !_clearSight(origin.x, origin.y, origin.z, _camFwd.x, _camFwd.y, _camFwd.z, foe.t))) foe = null;
    if (foe) mobHit = null;
    if (_strikeHold > 0) _strikeHold = Math.max(0, _strikeHold - dt);

    // Bow draw start / zoom — must run before placement so the bow has first
    // priority on _rightJust (placement would otherwise always consume it).
    const isBowSelected = _bowItemSelected();
    if (!isBowSelected && _bowDrawing) { _bowDrawing = false; _bowCharge = 0; }
    if (_rightJust && isBowSelected) { _bowDrawing = true; _bowCharge = 0; _rightJust = false; _sounds?.bowDraw(); }
    if (_bowDrawing) _handleBowDraw(dt);
    _bowZoom = _bowDrawing;

    // Block breaking only when no mob is targeted — nor for a moment after a
    // blow has landed on one: with the button still down, the block behind a
    // mob that had just fallen was being mined before the player had let go.
    // If the head is buried inside a mineable block, dig that block out first
    // (lets you escape being stuck).
    // (Lying in bed, nothing is mined or put down: the eyes are not over the feet, and the hands are under the blanket.)
    const headHit = _rest ? null : _mineableHeadBlock();
    _handleBreaking(dt, mobHit || foe || _strikeHold > 0 || lying ? null : (headHit ?? hit));
    _handlePlacement(lying ? null : hit);
    _handleEating(dt);
    _handleAttackCharge(dt, mobHit, mobHit || foe ? null : hit, foe);

    // Where the player is looking at, for the third-person camera to aim at too.
    const aim = mobHit ? mobHit.t : foe ? foe.t : hit ? hit.t : AIM_FAR;
    _aimDist += (aim - _aimDist) * (1 - Math.exp(-dt * 10));
    _updatePlayerModel(dt);
    _mpTick(dt);
    // A few chunks saved every couple of seconds (ChunkManager.saveSome), so
    // that the save made when a menu opens, or the autosave, is never big.
    const t = performance.now();
    if (!_remote && t - _trickleAt > SAVE_TRICKLE_MS) { _trickleAt = t; chunkManager.saveSome(SAVE_TRICKLE_MOST); }

    // What is under the crosshair glows: the mob, or else the block.
    _entities.highlight = mobHit ? mobHit.mob : null;
    _selBlock = !mobHit && !foe && hit ? hit : null;

    _updateCamera();
    chunkManager.update(me.position, _camFwd, { x: fwd.x, z: fwd.z });
    _updateHUD();

    // Fade vignette
    if (_damageFade > 0) _damageFade = Math.max(0, _damageFade - dt * 1.5);

    _render();
}

// ── Resize ────────────────────────────────────────────────────────────────────

window.addEventListener('resize', () => {
    if (!camera || !renderer) return;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
});

window.addEventListener('contextmenu', (e) => e.preventDefault());

// ── Pointer lock ──────────────────────────────────────────────────────────────

// Radians of rotation per unit of mouse movement at slider position 1.0.
// Minecraft's equivalent is 0.15 degrees per count; this is a little slower.
const BASE_RAD_PER_COUNT = 0.0018;

// Mouse look.
//
// Rotation is applied as events arrive rather than accumulated and flushed per
// frame: the renderer reads yaw/pitch at draw time, so everything since the last
// frame is already integrated, and deferring would only add latency. Nothing
// here is scaled by dt — camera movement should track the mouse exactly, not the
// frame clock, which is what keeps it stable when frame times vary.
//
// The mapping from slider to radians is deliberately linear. Minecraft applies a
// cubic response curve, which does give nicer fine control at low settings, but
// adding one would silently change what every existing saved sensitivity value
// means — and would make a raised setting *faster*, not calmer.
document.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement !== document.getElementById('GameScreen')) return;
    const sensitivity = BASE_RAD_PER_COUNT * _sensMult;
    yaw   -= e.movementX * sensitivity;
    pitch -= e.movementY * sensitivity * (_invertY ? -1 : 1);
    pitch  = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, pitch));
});

// Player display/control settings pushed from main.js (cosmetic + control only).
let _sensMult  = 1.0;
let _invertY   = false;
let _baseFov   = 75;
let _renderDist = 8;

// Graphics settings for the effect modules (Shadows.js, Atmosphere.js, Particles.js).
// Kept here because the modules are created later than settings first arrive.
const _gfx = {
    shadows: 'off', clouds: 'fast', particles: 'medium', sky: 'simple', surfaces: 'detailed',
    weatherVolume: 0.8, reduceMotion: false, eyeAdaptation: false,
};
let _shadows   = null;   // ShadowMapper — lives as long as the renderer
let _atmos     = null;   // Atmosphere (day cycle, weather, sky, clouds) — likewise
let _post      = null;   // PostFX (Eye Adaptation + bloom) — likewise
let _underView = null;   // Underwater — the look of the world with the camera in the water
let _particles = null;   // Particles — per world
let _explosions = null;  // Explosions — per world: what a bomb going off looks like
let _savedAtmos = null;  // the atmosphere part of the loaded player state
let _paused    = false;  // the pause menu is up: the clock and the weather stand still


document.addEventListener('WorldJS_applySettings', (e) => {
    const s = e.data ?? {};
    if (s.sensitivity != null) _sensMult = s.sensitivity;
    if (s.invertY     != null) _invertY  = !!s.invertY;
    if (s.fov         != null) _baseFov  = s.fov;
    if (s.renderDistance != null) {
        _renderDist = s.renderDistance;
        if (chunkManager) chunkManager.renderDistance = _renderDist;
        _applyViewDistance();
    }
    if (s.farTerrain != null) {
        _farExtra = Math.max(0, s.farTerrain | 0);
        _far?.setDistance(_farExtra);
        _applyViewDistance();
    }
    if (s.resolutionScale != null) {
        _resScale = s.resolutionScale;
        _applyPixelRatio();
    }
    if (s.brightness != null || s.colorblind != null) {
        _applyDisplaySettings(s.brightness, s.colorblind);
    }
    if (s.shadows != null)   { _gfx.shadows = s.shadows;     _shadows?.setLevel(s.shadows); }
    if (s.clouds != null)    { _gfx.clouds = s.clouds;       _atmos?.setCloudLevel(s.clouds); }
    if (s.sky != null)       { _gfx.sky = s.sky;             _atmos?.setSkyMode(s.sky); }
    if (s.surfaces != null) {
        _gfx.surfaces = s.surfaces === 'simple' ? 'simple' : 'detailed';
        if (chunkUniforms) chunkUniforms.uSurfaces.value = _gfx.surfaces === 'simple' ? 0 : 1;
    }
    if (s.particles != null) {
        _gfx.particles = s.particles;
        _particles?.setLevel(s.particles);
        if (_explosions) _explosions.scale = PARTICLE_LEVELS[s.particles] ?? PARTICLE_LEVELS.medium;
        _atmos?.setParticleScale(PARTICLE_LEVELS[s.particles] ?? PARTICLE_LEVELS.medium);
    }
    if (s.weatherVolume != null) { _gfx.weatherVolume = s.weatherVolume; _atmos?.setVolume(s.weatherVolume); }
    sound.setVolumes({ master: s.masterVolume, music: s.musicVolume, sfx: s.sfxVolume, ambience: s.ambienceVolume });
    // Every change of any setting comes through here: only a new look is a new body.
    if (s.skin && JSON.stringify(s.skin) !== JSON.stringify(_skin)) {
        _skin = { ...s.skin };
        if (_playerModel) scene.add(_playerModel.setSkin(_skin));
        _hands?.setSkin(_skin);
        _mp?.profile(_playerName, _skin, _playerKey);
    }
    if (typeof s.playerKey === 'string') _playerKey = s.playerKey;
    if (typeof s.playerName === 'string' && s.playerName !== _playerName) { _playerName = s.playerName; _mp?.profile(_playerName, _skin, _playerKey); }
    if (s.reduceMotion != null)  { _gfx.reduceMotion = !!s.reduceMotion; _atmos?.setReduceMotion(s.reduceMotion); if (_explosions) _explosions.reduce = _gfx.reduceMotion; }
    if (s.fogStart != null) {
        _fogStart = s.fogStart;
        _applyViewDistance();
    }
    if (s.eyeAdaptation != null) {
        const on = s.eyeAdaptation === true || s.eyeAdaptation === 'on';
        if (on !== _gfx.eyeAdaptation) {
            _gfx.eyeAdaptation = on;
            _post?.setEnabled(on);
            // Materials now draw into a different kind of target: compile them
            // for it now rather than on the first frame.
            if (worldState && chunkUniforms) _warmShaders();
        }
    }
});

// World Settings → Daylight Cycle / Weather Cycle, and the jumps to a Time of
// Day and a Weather (the cycle carries on from them), applied live.
document.addEventListener('WorldJS_setAtmosphere', (e) => {
    const d = e.data ?? {};
    if (!_atmos) return;
    if (d.daylightCycle != null) _atmos.setDaylightCycle(d.daylightCycle);
    if (d.weatherCycle != null)  _atmos.setWeatherCycle(d.weatherCycle);
    if (d.weather)               _atmos.setWeather(d.weather, !!d.immediate);
    if (Number.isFinite(d.hours)) _atmos.setHours(d.hours);
    _mpAtmosT = 0;                                          // the others are told at once
});

document.addEventListener('mousedown', (e) => {
    if (document.pointerLockElement !== document.getElementById('GameScreen')) return;
    if (e.button === 0) { MOUSE.left = true; _leftTapped = true; }
    if (e.button === 2) { MOUSE.right = true; _rightJust = true; }
});

document.addEventListener('mouseup', (e) => {
    if (e.button === 0) { MOUSE.left = false; _breakTarget = null; _breakProgress = 0; }
    if (e.button === 2) {
        MOUSE.right = false;
        if (_bowDrawing) _fireBow();
        _bowDrawing = false;
        _bowCharge  = 0;
    }
});

/**
 * The controller's triggers as the mouse buttons: the right one breaks and
 * attacks, the left one places, uses, eats and draws a bow. Called every tick
 * with whether each is held; a change does what the mouse button going down or
 * coming up does above.
 */
function _padButtons(breakHeld, useHeld) {
    if (breakHeld !== _padBreak) {
        _padBreak = breakHeld;
        MOUSE.left = breakHeld;
        if (!breakHeld) { _breakTarget = null; _breakProgress = 0; }
    }
    if (useHeld !== _padUse) {
        _padUse = useHeld;
        MOUSE.right = useHeld;
        if (useHeld) _rightJust = true;
        else {
            if (_bowDrawing) _fireBow();
            _bowDrawing = false;
            _bowCharge  = 0;
        }
    }
}

// The controller's shoulder buttons: one hotbar slot along, either way.
window.addEventListener('ww_padHotbar', (e) => {
    _hotbarSlot = (_hotbarSlot + (e.detail?.step ?? 1) + 10) % 10;
    window.dispatchEvent(new CustomEvent('ww_hotbarChange', { detail: { slot: _hotbarSlot } }));
});

// ── Keyboard ──────────────────────────────────────────────────────────────────

// Sprinting is a movement key tapped twice — whichever one is walked on — and
// lasts until every movement key is let go. (It was Left Shift; Shift is now
// only crouching.)
const MOVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD'];
const SPRINT_TAP_MS = 300;       // the second press within this of the first
let _sprintKey = false;
const _lastTap = {};             // movement key → when it last went down (ms)
const _moveKeyHeld = () => MOVE_KEYS.some(k => KEYS[k]);

document.addEventListener('keydown', (e) => {
    if (MOVE_KEYS.includes(e.code) && !e.repeat && !e.target?.closest?.('input, textarea')) {
        const now = performance.now();
        if (now - (_lastTap[e.code] ?? -1e9) < SPRINT_TAP_MS) _sprintKey = true;
        _lastTap[e.code] = now;
    }
    KEYS[e.code] = true;
    if (!e.repeat) _tapped.add(e.code);
    // Hotbar number keys (1–0 for slots 0–9)
    // (Not while a number is being typed somewhere: the chat, a search box.)
    const digit = e.target?.closest?.('input, textarea') ? null : e.code.match(/^Digit(\d)$/);
    if (digit) {
        const n = parseInt(digit[1]);
        _hotbarSlot = n === 0 ? 9 : n - 1;
        window.dispatchEvent(new CustomEvent('ww_hotbarChange', { detail: { slot: _hotbarSlot } }));
    }
    // A screenshot (F2): the frame as it is, without the menus and the HUD.
    if (e.code === 'F2' && !e.repeat && worldState) { e.preventDefault(); _takeScreenshot(); }
    // Inventory toggle
    // The view: first person, from behind, from in front.
    if ((e.code === 'F5' || e.code === 'KeyV') && !e.repeat && worldState &&
        (e.code === 'F5' || document.pointerLockElement === document.getElementById('GameScreen'))) {
        e.preventDefault();
        _cycleCamera();
    }
    if (e.code === 'KeyE' && document.pointerLockElement === document.getElementById('GameScreen')) {
        window.dispatchEvent(new CustomEvent('ww_toggleInventory'));
    }
    // Craft menu / creative inventory
    if (e.code === 'KeyC' && document.pointerLockElement === document.getElementById('GameScreen')) {
        window.dispatchEvent(new CustomEvent('ww_toggleCraftMenu', { detail: { gameMode: _gameMode } }));
    }
});

document.addEventListener('keyup', (e) => {
    KEYS[e.code] = false;
    if (!_moveKeyHeld()) _sprintKey = false;
});

// ── Block / mob selection outlines ───────────────────────────────────────────

// The block under the crosshair has no outline: it glows, in the chunk shader
// (selectGlow), so what lights up is the block as it is drawn — in a smooth
// world a piece of ground, not the cube round it. (It was a black wire box,
// which on a slope stood half in the air.) Brighter as the block is mined.
const SELECT_GLOW = 1;          // at rest
const SELECT_GLOW_MINED = 1.6;  // more, by the time it breaks
let _selPulse = 0;

/** Tell the chunk shaders which block glows, from where the camera now is. Called once a frame, before drawing. */
function _updateSelectUniform(dt) {
    if (!chunkUniforms) return;
    const u = chunkUniforms.uSelect.value, s = _isDead || _shooting ? null : _selBlock;
    if (!s) { u.w = 0; return; }
    _selPulse += dt;
    const mined = _breakTarget && _breakTarget.x === s.x && _breakTarget.y === s.y && _breakTarget.z === s.z ? _breakProgress : 0;
    // A slow breath, so it reads as a light and not as paint; steady with Reduce Motion.
    const breath = _gfx.reduceMotion ? 1 : 0.88 + 0.12 * Math.sin(_selPulse * 3.2);
    u.set(s.x - camera.position.x, s.y - camera.position.y, s.z - camera.position.z,
        (SELECT_GLOW + SELECT_GLOW_MINED * mined) * breath);
    // Smooth ground can reach half a block over or under its voxel; a voxel
    // with ground over it (or under it) has no top (bottom) of its own drawn,
    // and what faces up (down) in it is that ground's.
    const ext = chunkUniforms.uSelectY.value;
    if (_smooth && _smooth.isMesh(worldState.getBlock(s.x, s.y, s.z))) {
        ext.set(-0.5, 1.5, _smooth.isMesh(worldState.getBlock(s.x, s.y + 1, s.z)) ? 0 : 1,
                           _smooth.isMesh(worldState.getBlock(s.x, s.y - 1, s.z)) ? 0 : 1);
    } else ext.set(0, 1, 1, 1);
}

/**
 * Is the point inside what is drawn of the block it is in? A Mesh voxel of a
 * smooth world is cut to a shape; a block with a model (a slab, a door, a
 * flower) is the boxes its model says the crosshair meets.
 */
function _inDrawn(x, y, z) {
    const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
    const id = worldState.getBlock(bx, by, bz);
    // (A structure connector is met only while its item is in hand: *Connectors*.)
    if (id === _connId && !_holdingConnector()) return false;
    const sh = _shapes?.of(id);
    if (sh) {
        // A plant on smooth ground stands on the ground's surface, a little under its own voxel.
        const lift = sh.soft && _smooth && _smooth.isMesh(worldState.getBlock(bx, by - 1, bz)) ? _smooth.topAt(bx, by - 1, bz) - 1 : 0;
        return _shapes.pointIn(sh, worldState, x, y, z, false, lift);
    }
    return _smooth?.isMesh(id) ? _smooth.pointInMesh(x, y, z) : true;
}

/**
 * The raycast's `rise`: is the point, in a voxel the look does not meet, inside
 * smooth ground reaching into it from the voxel under it (-1) or over it (+1)?
 * Only on a slope that climbs in x and z at once (SmoothShape, "Half
 * corners"). Most voxels have none, which is asked once a voxel.
 */
let _riseX = NaN, _riseY = NaN, _riseZ = NaN, _riseMay = false;
function _riseAt(x, y, z) {
    const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
    if (bx !== _riseX || by !== _riseY || bz !== _riseZ) {
        _riseX = bx; _riseY = by; _riseZ = bz;
        _riseMay = _smooth.mayRise(bx, by, bz);
    }
    return _riseMay ? _smooth.pointInRise(x, y, z) : 0;
}

// ── Block breaking ────────────────────────────────────────────────────────────

function _handleBreaking(dt, hit) {
    // Count down the creative mining cooldown regardless of target state.
    if (_creativeMineCD > 0) _creativeMineCD = Math.max(0, _creativeMineCD - dt);

    if (!MOUSE.left || !hit) {
        _sounds?.miningStopped();
        if (MOUSE.left && _camMode !== 0) _swingArm();     // a swing at the air
        if (_breakTarget) {
            _breakTarget   = null;
            _breakProgress = 0;
        }
        return;
    }

    // Reset if targeting a different block
    if (!_breakTarget || _breakTarget.x !== hit.x || _breakTarget.y !== hit.y || _breakTarget.z !== hit.z) {
        _breakTarget   = { x: hit.x, y: hit.y, z: hit.z, blockId: hit.blockId };
        _breakProgress = 0;
    }

    // Creative: fast break with a short cooldown so holding the button doesn't
    // clear blocks every single frame.
    if (_gameMode === 'CREATIVE') {
        if (_creativeMineCD > 0) return;
        _breakBlock(hit);
        _creativeMineCD = CREATIVE_MINE_CD;
        _breakTarget   = null;
        _breakProgress = 0;
        return;
    }

    const block      = _blockReg.get(hit.blockId);
    const hardness   = block.hardness ?? 1.0;
    const hotbarItem = _inventory?.getHotbar(_hotbarSlot);
    const heldDef    = hotbarItem ? (_itemReg?.getItem(hotbarItem.itemId) ?? null) : null;

    // Check tool requirement: blocks marked requiresTool need the right tool subtype
    const needsTool   = block.requiresTool ?? null;
    const hasCorrectTool = needsTool
        ? (heldDef?.subtype === needsTool)
        : true;   // no tool required — bare hand is fine

    // A tool is quick at what it is for and no better than a hand at the
    // rest: a pickaxe at stone, an axe at wood, a shovel at earth (the block's
    // `tool`). Its speed used to count on every block, so a gold pickaxe went
    // through logs and dirt twelve times as fast as a hand.
    let miningSpeed = block.tool && heldDef?.subtype === block.tool ? (heldDef.miningSpeed ?? 1.0) : 1.0;
    if (needsTool && !hasCorrectTool) miningSpeed = 0.3;  // penalty for wrong/no tool

    _breakProgress += dt * miningSpeed / Math.max(hardness, 0.05);
    _sounds?.mining(dt, block, { x: hit.x + 0.5, y: hit.y + 0.5, z: hit.z + 0.5 });
    _swingArm();

    if (_breakProgress >= 1.0) {
        _breakBlock(hit, hasCorrectTool);
        _breakTarget   = null;
        _breakProgress = 0;
    }
}

function _breakBlock(hit, hasCorrectTool = true) {
    if (!worldState || !chunkManager) return;
    const block = _blockReg.get(hit.blockId);
    // Debris takes the light of the air it flies into, so it is dark in a cave.
    const dl = _lightAt(hit.x + 0.5 + (hit.face?.x ?? 0), hit.y + 0.5 + (hit.face?.y ?? 1), hit.z + 0.5 + (hit.face?.z ?? 0));
    const rgb = block.topColor ?? block.color ?? [0.5, 0.5, 0.5];
    _particles?.burst(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5, [rgb[0] * dl, rgb[1] * dl, rgb[2] * dl]);
    _sounds?.blockBroken(block, { x: hit.x + 0.5, y: hit.y + 0.5, z: hit.z + 0.5 });
    // A bomb whose fuse is lit goes off in the hand that breaks it.
    if (block.tick === 'bomb') { _explode(hit.x, hit.y, hit.z); return; }
    const withIt = _clearBlock(hit.x, hit.y, hit.z);

    // Creative players don't collect broken blocks.
    if (_gameMode === 'CREATIVE') return;

    // Blocks with requiresTool drop nothing if broken with the wrong tool
    if (block.requiresTool && !hasCorrectTool) return;

    const at = { x: hit.x + 0.5, y: hit.y + 0.5, z: hit.z + 0.5 };
    _dropBlockItems(block, at);
    // What went with it (a door's other half, the rest of a painting) gives what it holds: a door
    // mined at its top is the door, and a painting is had by mining any piece of it.
    for (const d of withIt) if (d.drops?.length) _dropBlockItems(d, at);

    // Refresh the hotbar so collected blocks / updated stack counts show up.
    window.dispatchEvent(new CustomEvent('ww_itemPickup'));
}

/**
 * Take the block at (x, y, z) away, with what goes with it: what was in it (a
 * chest spills, whoever breaks it and however), its other half (a door's top,
 * a bed's head — BlockRegistry `twin`; the other pieces of a painting several
 * blocks across — `group`), and whatever rested on any of them.
 * `byWorld`: it is the world's doing (a fire, a blast), not this player's hand.
 * Returns the definitions of what went with it (its other half, its other pieces).
 */
function _clearBlock(x, y, z, byWorld = false) {
    const id = worldState.getBlock(x, y, z);
    if (id === 0) return [];
    const def = _blockReg.get(id);
    _put(x, y, z, 0, byWorld);
    if (def.interactType === 'chest') _chestBroken(x, y, z);
    const withIt = [], also = [];
    if (def.twin) {
        const tx = x + def.twin[0], ty = y + def.twin[1], tz = z + def.twin[2];
        const t = _blockReg.get(worldState.getBlock(tx, ty, tz));
        if (t.twin && tx + t.twin[0] === x && ty + t.twin[1] === y && tz + t.twin[2] === z) { _put(tx, ty, tz, 0, byWorld); withIt.push(t); also.push([tx, ty, tz]); }
    }
    for (const o of def.group ?? []) {
        const px = x + o[0], py = y + o[1], pz = z + o[2], t = _blockReg.get(worldState.getBlock(px, py, pz));
        if (t.id !== 0 && t.piece === def.piece) { _put(px, py, pz, 0, byWorld); withIt.push(t); also.push([px, py, pz]); }
    }
    for (const [px, py, pz] of also) _breakUnsupported(px, py, pz, byWorld);
    _breakUnsupported(x, y, z, byWorld);
    return withIt;
}

/**
 * The blocks the wood surface draws (WoodMesher), as a 1 for each id: branches
 * of r 3 and up, and the blocks of wood (`<WOOD>_WOOD`, and a log by name). The
 * mesher also takes any cube with a trunk's bark and rings, which a pack may
 * add under another name; an edit beside one of those re-meshes as any does.
 */
function _woodIds(reg) {
    const ids = new Uint8Array(65536);
    for (const def of reg._byId ?? []) {
        if (!def) continue;
        if (def.model === 'branch' ? (def.shape?.r ?? 0) >= 3 : !def.model && /_(WOOD|LOG)$/.test(def.name ?? '')) ids[def.id] = 1;
    }
    return ids;
}

/** Set one block and have its chunk drawn again. `byWorld`: see _worldSet. */
function _put(x, y, z, id, byWorld = false) {
    if (byWorld) { _worldSet([x, y, z, id]); return; }
    worldState.setBlock(x, y, z, id);
    chunkManager?.markEdited(x, z);
}

/**
 * The block at (x, y, z) is gone: anything resting on it or hanging from it
 * (BlockRegistry `support` — torches, plants, ladders, a door) comes down too,
 * and drops.
 */
function _breakUnsupported(x, y, z, byWorld = false) {
    for (const [dx, dy, dz] of NEIGHBOURS_6) {
        const nx = x + dx, ny = y + dy, nz = z + dz;
        const id = worldState.getBlock(nx, ny, nz);
        const sup = id > 0 ? _blockReg.get(id).support : null;
        if (!sup || nx + sup[0] !== x || ny + sup[1] !== y || nz + sup[2] !== z) continue;
        const def = _blockReg.get(id);
        const withIt = _clearBlock(nx, ny, nz, byWorld);
        if (_gameMode === 'CREATIVE') continue;
        const at = { x: nx + 0.5, y: ny + 0.3, z: nz + 0.5 };
        _dropItems(def, at);
        for (const d of withIt) if (d.drops?.length) _dropItems(d, at);
    }
}
const NEIGHBOURS_6 = [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];

/** A broken block's drops, as dropped items in the world (they are not collected). */
function _dropItems(block, pos) {
    const drops = block.drops?.length ? block.drops
        : (_itemReg?.hasItem(block.name.toLowerCase()) ? [{ itemId: block.name.toLowerCase(), count: 1 }] : []);
    for (const drop of drops) {
        if (Math.random() > (drop.chance ?? 1)) continue;
        const itemId = drop.itemId ?? drop.item;
        if (itemId) _entities?.dropItem(pos, itemId, drop.count ?? 1);
    }
}

/** A mined block's drops, into the inventory (overflow is dropped at `dropPos`). */
function _dropBlockItems(block, dropPos) {
    if (block.drops && block.drops.length > 0) {
        for (const drop of block.drops) {
            if (Math.random() > (drop.chance ?? 1)) continue;
            const itemId = drop.itemId ?? drop.item;
            if (!itemId) continue;
            const n = drop.count ?? 1;
            const overflow = (_inventory?.addItem(itemId, n)) ?? n;
            if (overflow > 0) _entities?.dropItem(dropPos, itemId, overflow);
        }
    } else {
        // Default: drop item with same name as block (lowercased)
        const itemId = block.name.toLowerCase();
        if (_itemReg?.hasItem(itemId)) {
            const overflow = (_inventory?.addItem(itemId, 1)) ?? 1;
            if (overflow > 0) _entities?.dropItem(dropPos, itemId, overflow);
        }
    }
}

// ── Block placement / interaction ─────────────────────────────────────────────

function _handlePlacement(hit) {
    if (!_rightJust) return;
    _rightJust = false;
    if (!_inventory) return;
    const held = _inventory.getHotbar(_hotbarSlot);
    const itemDef = held ? _itemReg?.getItem(held.itemId) ?? null : null;

    // What is looked at is used, before anything is put down against it —
    // unless the player sneaks, which is how a torch goes on a door.
    if (hit && !_sneakHeld) {
        // Interactive block: open UI instead of placing
        if (_blockReg.isInteractable(hit.blockId)) {
            const block = _blockReg.get(hit.blockId);
            window.dispatchEvent(new CustomEvent('ww_openInteractive', {
                detail: { interactType: block.interactType, x: hit.x, y: hit.y, z: hit.z },
            }));
            return;
        }
        const target = _blockReg.get(hit.blockId);
        if (target.use && _useBlock(target, hit, held, itemDef)) { window.dispatchEvent(new CustomEvent('ww_itemPickup')); return; }
    }
    // What is held does what it is for (a bucket, a map, flint and steel).
    if (itemDef?.use && _useItem(itemDef, hit)) { window.dispatchEvent(new CustomEvent('ww_itemPickup')); return; }
    if (!hit || !held) return;

    // Food is consumed via hold — don't place anything on right-press
    if (itemDef?.type === 'food') return;

    // Resolve which block this item places (by block name, then reverse of the
    // block's drop list). Returns null for non-block items (tools, ingots, …).
    // Then which of its kind goes down, and where: a torch for the face
    // clicked, a stair turned the way the player looks, a door and its top.
    const put = _placementFor(_itemToBlock.get(held.itemId), hit);
    if (!put) return;
    for (const b of put) {
        if (!b?.def) return;
        const there = worldState.getBlock(b.x, b.y, b.z);
        // Only where there is room: air, water, or what water would take (a flower).
        if (!b.merge && !_replaceable(there)) return;
        // What water takes cannot go into water: a torch, a plant.
        if (b.def.wash && _blockReg.isLiquid(there)) return;
        // What rests on a block, or hangs on one, needs one that can hold it.
        const sup = b.def.support;
        if (sup && !_holds(worldState.getBlock(b.x + sup[0], b.y + sup[1], b.z + sup[2]))) return;
        // Not where somebody is standing: this player, another, or a mob. (Only
        // this player was looked for, and only their middle: a block could be
        // put down round a mob or another player, shutting them in it.) A torch,
        // a lantern or water fills no space, and may go anywhere.
        if (!_blockReg.isNoCollision(b.def.id) && _someoneIn(b.x, b.y, b.z)) return;
    }

    for (const b of put) {
        worldState.setBlock(b.x, b.y, b.z, b.def.id);
        // A chest put down is an empty one, whatever stood here before.
        if (b.def.interactType === 'chest') _chestPlaced(b.x, b.y, b.z);
        chunkManager?.markEdited(b.x, b.z);
    }
    _sounds?.blockPlaced(put[0].def, { x: put[0].x + 0.5, y: put[0].y + 0.5, z: put[0].z + 0.5 });
    _swingArm();

    if (_gameMode !== 'CREATIVE') {
        _inventory.removeItem(held.itemId, 1);
        window.dispatchEvent(new CustomEvent('ww_itemPickup'));
    }
}

/** Can a new block go where this one is: air, water, or what water would take (a flower, a torch)? */
function _replaceable(id) { return id === 0 || _blockReg.isLiquid(id) || _blockReg.get(id).wash || (id === _connId && !_holdingConnector()); }
/** Can this block hold up what stands on it or hangs from it: anything with a body? */
function _holds(id) { return id !== 0 && !_blockReg.isNoCollision(id); }
/** Where the look met the block it is on. */
function _hitPoint(hit) {
    return { x: me.position.x + _camFwd.x * hit.t, y: _eyeY() + _camFwd.y * hit.t, z: me.position.z + _camFwd.z * hit.t };
}

/**
 * Which blocks go down, and where, when `def` is placed against `hit`'s face:
 * a list of { def, x, y, z } — the first is the block itself — or null if it
 * cannot go there. `merge` on one says it takes the place of what is there
 * (the other half of a slab).
 *
 * A block with no say in it is itself, in the block the face looks into. One
 * with a `placement` table (a torch, a ladder, a painting) is the entry for
 * the face clicked, and needs something there that can hold it. One with
 * `place` (BlockRegistry) goes by its mode:
 *   slab      the lower half on a floor, the upper under a ceiling, and on a
 *             wall whichever the look landed on; against its other half, a
 *             whole block
 *   wallslab  against the wall clicked; on a floor, the half looked at
 *   stairs    up the way the player looks; upside down under a ceiling or on
 *             the upper part of a wall
 *   look      turned the way the player looks (`back`: toward them)
 *   door      and its top, in the block above
 *   bed       its foot here and its head a block further on
 */
function _placementFor(def, hit) {
    if (!def || hit.within) return null;
    const f = hit.face;
    const x = hit.x + f.x, y = hit.y + f.y, z = hit.z + f.z;
    const side = f.y > 0 ? 'floor' : f.y < 0 ? 'ceiling' : f.x > 0 ? 'east' : f.x < 0 ? 'west' : f.z > 0 ? 'south' : 'north';
    const named = (n) => (n ? _blockReg.getByName(n) ?? null : null);
    const at = (d, px = x, py = y, pz = z, merge = false) => ({ def: d, x: px, y: py, z: pz, merge });
    const p = def.place;
    if (!p) {
        if (!def.placement) return [at(def)];
        if (!_holds(hit.blockId)) return null;
        return [at(named(def.placement[side]))];
    }
    const hp = _hitPoint(hit), look = facingOf(_camFwd.x, _camFwd.z);
    const hitDef = _blockReg.get(hit.blockId), thereDef = _blockReg.get(worldState.getBlock(x, y, z));
    switch (p.mode) {
        case 'slab': {
            const upper = side === 'ceiling' || (side !== 'floor' && hp.y - y > 0.5);
            const half = (d) => (d.name === p.bottom ? 1 : d.name === p.top ? 2 : 0);
            // On the open face of its other half, or into the block that half is in: a whole block.
            if ((side === 'floor' && half(hitDef) === 1) || (side === 'ceiling' && half(hitDef) === 2)) return [at(named(p.full), hit.x, hit.y, hit.z, true)];
            if (half(thereDef) === (upper ? 1 : 2)) return [at(named(p.full), x, y, z, true)];
            return [at(named(upper ? p.top : p.bottom))];
        }
        case 'wallslab': {
            const facing = f.y === 0 ? OPPOSITE[side] : facingOf(hp.x - (x + 0.5), hp.z - (z + 0.5));
            const mine = (d) => Object.values(p.names).includes(d.name);
            if (f.y === 0 && mine(hitDef) && hitDef.facing === OPPOSITE[side]) return [at(named(p.full), hit.x, hit.y, hit.z, true)];
            if (mine(thereDef) && thereDef.facing === OPPOSITE[facing]) return [at(named(p.full), x, y, z, true)];
            return [at(named(p.names[facing]))];
        }
        case 'stairs': {
            const down = side === 'ceiling' || (side !== 'floor' && hp.y - y > 0.5);
            return [at(named((down ? p.down : p.up)[look]))];
        }
        case 'look':
            return [at(named(p.names[p.back ? OPPOSITE[look] : look]))];
        case 'door': {
            if (!_replaceable(worldState.getBlock(x, y + 1, z))) return null;
            // Which side it is hung on: away from a door beside it the same way
            // round, so the two open as a pair; else the side of the block the
            // look landed on. (Its hinge is on its left — BlockShapes LEFT_OF —
            // unless it is hung on the right.)
            const left = FACING_DIR[LEFT_OF[look]];
            const doorAt = (dx, dz) => { const o = _blockReg.get(worldState.getBlock(x + dx, y, z + dz)); return o.model === 'door' && o.facing === look; };
            const right = doorAt(left[0], left[1]) ? true : doorAt(-left[0], -left[1]) ? false
                : (hp.x - (x + 0.5)) * left[0] + (hp.z - (z + 0.5)) * left[1] < 0;
            if (right && p.lowerRight) return [at(named(p.lowerRight[look])), at(named(p.upperRight[look]), x, y + 1, z)];
            return [at(named(p.lower[look])), at(named(p.upper[look]), x, y + 1, z)];
        }
        case 'painting': {
            // On a wall, facing out of it: a picture of the size, chosen at
            // random, its pieces to the right of the block clicked and up from
            // it as whoever looks at it sees them (centred on it, the bigger ones).
            if (f.y !== 0 || !p.pictures?.length) return null;
            const names = p.pictures[Math.floor(Math.random() * p.pictures.length)][side];
            const r = FACING_DIR[LEFT_OF[side]], i0 = Math.floor((p.w - 1) / 2), j0 = Math.floor((p.h - 1) / 2);
            const out = [];
            for (let j = 0; j < p.h; j++) for (let i = 0; i < p.w; i++) {
                out.push(at(named(names?.[j * p.w + i]), x + r[0] * (i - i0), y + j - j0, z + r[1] * (i - i0)));
            }
            return out;
        }
        case 'bed': {
            const d = FACING_DIR[look], hx = x + d[0], hz = z + d[1];
            if (!_holds(worldState.getBlock(x, y - 1, z)) || !_holds(worldState.getBlock(hx, y - 1, hz))) return null;
            return [at(named(p.foot[look])), at(named(p.head[look]), hx, y, hz)];
        }
    }
    return [at(def)];
}

/**
 * The player uses the block they are looking at (BlockRegistry `use`): a door
 * opens, a cake is eaten, a bed is slept in. `held` is what is in their hand.
 * Returns whether that was the end of it; false leaves the click to whatever
 * else it could mean (putting down what is held).
 */
/**
 * Something that is opened and shut — a door, a gate, a curtain, a painting
 * turned to its next picture — has just become `to`. A door or a gate has a
 * sound of its own each way (`use.sound`: door_open, gate_close …, made by
 * tools/gen_sounds.mjs); anything else knocks as what it is made of does.
 */
let _toggleHeard = 0;
function _toggleSound(def, to, at, volume) {
    const now = performance.now();
    if (now - _toggleHeard < 60) return;           // a door's other half, a painting's other pieces: one sound
    _toggleHeard = now;
    const name = def.use?.sound ? `${def.use.sound}_${to?.shape?.open ? 'open' : 'close'}` : '';
    if (name && sound.has(name)) sound.play(name, { at, volume, vary: 0.05 });
    else sound.play(`${blockSoundFamily(def)}_place`, { at, volume: volume * 0.7, pitch: to?.shape?.open ? 0.9 : 1.1 });
}

// The most curtains one pull opens or shuts (a wall of them, not a town's).
const CURTAIN_RUN_MOST = 64;

/**
 * The curtains joined to the one at (x, y, z), which has just been opened or
 * shut: those beside it in the plane of its wall — along the wall and up and
 * down — turned the same way and as it was (open or shut), and those beside
 * them, each set to its own `toggle`. Any colour: a run of curtains is one.
 */
function _toggleJoinedCurtains(def, x, y, z, set) {
    const d = FACING_DIR[def.facing];
    if (!d) return;
    const ax = d[1] !== 0 ? 1 : 0, az = d[0] !== 0 ? 1 : 0;      // along the wall
    const steps = [[ax, 0, az], [-ax, 0, -az], [0, 1, 0], [0, -1, 0]];
    const open = !!def.shape?.open;
    const seen = new Set([`${x},${y},${z}`]);
    const todo = [[x, y, z]];
    let done = 0;
    while (todo.length && done < CURTAIN_RUN_MOST) {
        const [cx, cy, cz] = todo.shift();
        for (const s of steps) {
            const nx = cx + s[0], ny = cy + s[1], nz = cz + s[2], key = `${nx},${ny},${nz}`;
            if (seen.has(key)) continue;
            seen.add(key);
            const t = _blockReg.get(worldState.getBlock(nx, ny, nz));
            if (t?.model !== 'curtain' || t.facing !== def.facing || !!t.shape?.open !== open || !t.use?.toggle) continue;
            if (!set(nx, ny, nz, t.use.toggle)) continue;
            todo.push([nx, ny, nz]);
            if (++done >= CURTAIN_RUN_MOST) break;
        }
    }
}

function _useBlock(def, hit, held, itemDef) {
    const u = def.use, { x, y, z } = hit;
    const at = { x: x + 0.5, y: y + 0.5, z: z + 0.5 };
    const set = (px, py, pz, name) => {
        const d = name === 'AIR' ? { id: 0 } : _blockReg.getByName(name);
        if (!d) return false;
        _put(px, py, pz, d.id);
        return true;
    };
    const give = (itemId) => {
        const over = _inventory.addItem(itemId, 1) ?? 1;
        if (over > 0) _entities?.dropItem(at, itemId, over);
    };
    const survival = _gameMode !== 'CREATIVE';
    // Something that starts a fire: flint and steel, or a torch.
    const lights = itemDef?.use === 'ignite' || held?.itemId === 'torch';

    if (u.toggle) {
        // A door, a gate, a curtain; and its other half with it. A gate swings
        // away from whoever opens it (`away`: opened toward its back).
        let to = u.toggle;
        if (u.away && def.facing) {
            const d = FACING_DIR[def.facing];
            if ((me.position.x - (x + 0.5)) * d[0] + (me.position.z - (z + 0.5)) * d[1] > 0) to = u.away;
        }
        if (!set(x, y, z, to)) return false;
        if (def.twin) {
            const tx = x + def.twin[0], ty = y + def.twin[1], tz = z + def.twin[2];
            const t = _blockReg.get(worldState.getBlock(tx, ty, tz));
            if (t.twin && t.use?.toggle) set(tx, ty, tz, t.use.toggle);
        }
        // The other pieces of a thing of several blocks (a painting): each to its own next.
        for (const o of def.group ?? []) {
            const px = x + o[0], py = y + o[1], pz = z + o[2], t = _blockReg.get(worldState.getBlock(px, py, pz));
            if (t.piece === def.piece && t.use?.toggle) set(px, py, pz, t.use.toggle);
        }
        // A curtain: every curtain hung beside it in the same wall, and beside
        // those, opens or shuts with it.
        if (def.model === 'curtain') _toggleJoinedCurtains(def, x, y, z, set);
        _toggleSound(def, _blockReg.getByName(to), at, 0.8);
        _swingArm();
        return true;
    }
    if (u.eat) {
        // A piece of it — if there is room for it.
        const more = me.hunger < 100 || (u.eat.health && me.health < 100);
        if (survival && !more) return true;
        me.hunger = Math.min(100, me.hunger + (u.eat.hunger ?? 0));
        me.energy = Math.min(100, me.energy + (u.eat.energy ?? 0));
        if (u.eat.health) me.health = Math.min(100, me.health + u.eat.health);
        set(x, y, z, u.eat.to ?? 'AIR');
        sound.play('eat', { volume: 0.8 });
        return true;
    }
    if (u.sleep) { _lieDown(def, hit); return true; }
    if (u.sit) { _sitDown(def, hit); return true; }
    if (u.plate) {
        // Food, put on a plate.
        const name = held ? u.plate[held.itemId] : null;
        if (!name || !set(x, y, z, name)) return false;
        if (survival) _inventory.removeItem(held.itemId, 1);
        _eatHold = true;                     // the button is still down: that is not a bite of the next one
        _playOr('plate_place', 'glass_place', { at, volume: 0.7 }, { at, volume: 0.45 });
        return true;
    }
    if (u.unplate) {
        // … and taken off it again.
        if (!set(x, y, z, u.to)) return false;
        if (survival) give(u.unplate);
        _playOr('plate_place', 'glass_place', { at, volume: 0.45, pitch: 1.1 }, { at, volume: 0.35, pitch: 1.2 });
        return true;
    }
    if (u.pot) {
        // Something to plant in it.
        const name = held ? u.pot[held.itemId] : null;
        if (!name || !set(x, y, z, name)) return false;
        if (survival) _inventory.removeItem(held.itemId, 1);
        sound.play('grass_place', { at, volume: 0.5 });
        return true;
    }
    if (u.unpot) {
        if (!set(x, y, z, u.to)) return false;
        if (survival) give(u.unpot);
        return true;
    }
    if (u.light || u.ignite) {
        if (!lights || !set(x, y, z, u.light ?? u.ignite)) return false;
        // Flint and steel strikes; a torch only touches it (and the fire, or the fuse, is heard).
        if (itemDef?.use === 'ignite') _playOr('flint_strike', 'stone_hit', { at, volume: 0.8 }, { at, volume: 0.6, pitch: 1.5 });
        _swingArm();
        return true;
    }
    if (u.cook) {
        // Raw meat held over the fire comes back cooked.
        const raw = held?.itemId ?? '', cooked = raw.startsWith('raw_') ? `cooked_${raw.slice(4)}` : '';
        if (!cooked || !_itemReg.hasItem(cooked)) return false;
        if (survival) _inventory.removeItem(raw, 1);
        give(cooked);
        _playOr('sizzle', 'sand_step', { at, volume: 0.75 }, { at, volume: 0.7, pitch: 1.6 });
        return true;
    }
    return false;
}

/**
 * A sound of its own if the game has one, else the one that stood in for it
 * before it had (a pack may have only the older): `o` for the one, `instead` for the other.
 */
function _playOr(name, older, o, instead = o) {
    return sound.has(name) ? sound.play(name, o) : sound.play(older, instead);
}

/**
 * What the item in hand does by itself (an item's `use`), wherever it is
 * pointed. Returns whether it did anything.
 */
function _useItem(itemDef, hit) {
    const survival = _gameMode !== 'CREATIVE';
    const swap = (from, to) => {
        if (!survival) return;
        _inventory.removeItem(from, 1);
        const over = _inventory.addItem(to, 1) ?? 1;
        if (over > 0) _entities?.dropItem({ ...me.position, y: me.position.y + 1 }, to, over);
    };
    switch (itemDef.use) {
        case 'map':
            window.dispatchEvent(new CustomEvent('ww_openMap'));
            return true;
        case 'bucket': {
            // Water under the crosshair is taken up (the look goes through water
            // otherwise): a block of a lake or the sea, which fills in again
            // from its body; a dip in a stream, which is none the less for it;
            // or a bucketful of loose water, from the block and what is joined
            // to it (WaterSimulator.scoop). Not a puddle.
            const w = _lookAtWater();
            if (!w) return false;
            const plan = _water?.enabled ? _water.scoop(w.x, w.y, w.z)
                : _blockReg.fluidOf(w.blockId) === FLUID_SOURCE ? [w.x, w.y, w.z, 0] : null;
            if (!plan) return false;
            for (let i = 0; i < plan.length; i += 4) _put(plan[i], plan[i + 1], plan[i + 2], plan[i + 3]);
            _playOr('bucket_fill', 'water_swim', { at: { x: w.x + 0.5, y: w.y + 0.5, z: w.z + 0.5 }, volume: 0.75 });
            swap('bucket', 'water_bucket');
            _swingArm();
            return true;
        }
        case 'pour': {
            // A bucket is a block of loose water: it runs, levels out and pools,
            // and is never a spring (WaterSimulator.pour). Poured into a lake or
            // a stream it is simply part of it. (A world whose blocks have no
            // loose water gets standing water, as it used to.)
            const src = _blockReg.getByName('WATER');
            if (!hit || hit.within || !src) return false;
            const x = hit.x + hit.face.x, y = hit.y + hit.face.y, z = hit.z + hit.face.z, there = worldState.getBlock(x, y, z);
            if (!_replaceable(there)) return false;
            if (_water?.enabled && _water.looseOk) {
                const plan = _water.pour(x, y, z);
                if (!plan) return false;
                for (let i = 0; i < plan.length; i += 4) _put(plan[i], plan[i + 1], plan[i + 2], plan[i + 3]);
            } else {
                if (there === src.id) return false;
                _put(x, y, z, src.id);
            }
            _playOr('bucket_empty', 'water_splash', { at: { x: x + 0.5, y: y + 0.5, z: z + 0.5 }, volume: 0.7 }, { at: { x: x + 0.5, y: y + 0.5, z: z + 0.5 }, volume: 0.5 });
            swap('water_bucket', 'bucket');
            _swingArm();
            return true;
        }
        case 'ignite': {
            const fire = _blockReg.getByName('FIRE');
            if (!hit || hit.within || !fire) return false;
            const x = hit.x + hit.face.x, y = hit.y + hit.face.y, z = hit.z + hit.face.z, there = worldState.getBlock(x, y, z);
            if (!_replaceable(there) || _blockReg.isLiquid(there)) return false;
            // On something that will hold a flame: ground under it, or something beside it that burns.
            if (!_holds(worldState.getBlock(x, y - 1, z)) && !(_blockReg.get(hit.blockId).flammable > 0)) return false;
            _put(x, y, z, fire.id);
            _playOr('flint_strike', 'stone_hit', { at: { x: x + 0.5, y: y + 0.5, z: z + 0.5 }, volume: 0.8 }, { at: { x: x + 0.5, y: y + 0.5, z: z + 0.5 }, volume: 0.6, pitch: 1.5 });
            _swingArm();
            return true;
        }
    }
    return false;
}

/** The block of water the player is looking at, within reach, or null. */
function _lookAtWater() {
    const water = (id) => _blockReg.fluidOf(id) !== 0;
    const reg = { isTargetable: (id) => water(id) || _blockReg.isTargetable(id), hasModel: (id) => _blockReg.hasModel(id) };
    const hit = raycast(worldState, reg, { x: me.position.x, y: _eyeY(), z: me.position.z }, { x: _camFwd.x, y: _camFwd.y, z: _camFwd.z }, INTERACT_REACH,
        (x, y, z) => water(worldState.getBlock(Math.floor(x), Math.floor(y), Math.floor(z))) || _inDrawn(x, y, z));
    return hit && water(hit.blockId) ? hit : null;
}

// item id → block def. Built once per world load from the block list: a block's
// own lowercased name maps to it, and (unless already mapped) each item the
// block drops maps back to it — so e.g. "coal" places COAL_ORE, "wood_log"
// places WOOD, "clay_ball" places CLAY.
let _itemToBlock = new Map();

function _buildItemToBlock(blocks) {
    const map = new Map();
    // Pass 0: an item that says which block it puts down (`places`: a log puts down its wood's block of wood).
    for (const it of _itemReg?.getAllItems?.() ?? []) {
        const def = it.places ? _blockReg.getByName(String(it.places)) : null;
        if (def) map.set(it.id, def);
    }
    // Pass 1: canonical name match (gives "dirt" → DIRT even though GRASS drops dirt).
    for (const b of blocks) {
        const def = _blockReg.getByName(b.name);
        if (def && !map.has(b.name.toLowerCase())) map.set(b.name.toLowerCase(), def);
    }
    // Pass 2: reverse drops, without overriding a canonical name mapping —
    // nor for an item that is not put down (`placeable: false`: a ball of clay is not clay).
    for (const b of blocks) {
        const def = _blockReg.getByName(b.name);
        if (!def) continue;
        for (const drop of (b.drops ?? [])) {
            const id = drop.itemId ?? drop.item;
            if (id && !map.has(id) && _itemReg?.getItem(id)?.placeable !== false) map.set(id, def);
        }
    }
    return map;
}

// ── What the world does by itself ─────────────────────────────────────────────
//
// Water runs, fire spreads and burns out, a sapling becomes a tree, a lit bomb
// goes off. Three ways of sharing that between the games of one world:
//
//   Water     every game works it out for itself, from the same rules and the
//             same changes (WaterSimulator.js), and says nothing of it.
//   The rest  is run by ONE game — that of the player nearest the place — and
//             what it changes is told like any change to a block (_worldSet).
//             A game whose player is not the nearest only keeps track.
//
// What goes on is found by keeping track of the blocks that do something in
// time (BlockRegistry `tick`): they are noted as they are put down or come
// with a chunk, and forgotten as they go.

let _shapes = null;              // BlockShapes.ShapeSet: the blocks that are not cubes
let _sneakHeld = false;          // the sneak key is down (a click then puts down, and does not use)
let _burnT = 0;                  // seconds the player has stood in fire since it last hurt them
let _bedSpawn = null;            // { x, y, z }: the bed this player last lay in, where dying brings them back to
const _sleepers = new Map();     // the host's: player id → when they lay down (ms)
const _waterDirty = new Set();   // chunks the water changed in this frame
const _ticking = new Map();      // "x,y,z" → { x, y, z, id, kind, t }: blocks that do something in time
let _nextFuse = 0;               // the fuse of the next bomb lit, if not the usual (one set off by another)

const TICK_REACH   = 56;         // blocks from the player within which this game runs what goes on
const BOMB_FUSE    = 3.2;        // seconds
const BLAST_RADIUS = 3.4;        // blocks
const FIRE_MOST    = 140;        // fires burning at once near one player; past it, what burns just goes
const SAPLING_MEAN = 110;        // seconds a sapling takes, on average

/** The water has changed a block: its chunk is drawn again — and the one beside it, at an edge. */
function _waterChanged(x, y, z) {
    const cx = x >> CHUNK_SHIFT, cz = z >> CHUNK_SHIFT, lx = x & 15, lz = z & 15;
    const ex = lx === 0 ? -1 : lx === 15 ? 1 : 0, ez = lz === 0 ? -1 : lz === 15 ? 1 : 0;
    _waterDirty.add(`${cx},${cz}`);
    if (ex) _waterDirty.add(`${cx + ex},${cz}`);
    if (ez) _waterDirty.add(`${cx},${cz + ez}`);
    if (ex && ez) _waterDirty.add(`${cx + ex},${cz + ez}`);
}

// Rain gathers in hollows (WaterSimulator.rainOn): while it rains on the
// player, a few columns round them a second are rained into — a hole dug, a
// pit, a puddle already there gathers loose water an eighth at a time — by
// the game whose player is nearest each (_mine), told as any block is.
const RAIN_REACH = 20, RAIN_TRIES = 8;
let _rainFillT = 0;
function _rainFill(dt) {
    const rain = _atmos?.rainHere ?? 0;
    if (!_water || rain < 0.2 || dt <= 0) return;
    _rainFillT += dt * (0.4 + rain);
    if (_rainFillT < 1) return;
    _rainFillT = 0;
    const p = me.position, hm = _atmos.precip?.heightmap;
    for (let i = 0; i < RAIN_TRIES; i++) {
        const x = Math.floor(p.x + (Math.random() * 2 - 1) * RAIN_REACH), z = Math.floor(p.z + (Math.random() * 2 - 1) * RAIN_REACH);
        if (!_mine(x, z)) continue;
        const top = hm?.heightAt(x + 0.5, z + 0.5);
        if (top == null || !Number.isFinite(top)) continue;
        const y = Math.ceil(top - 0.01) - 1, id = worldState.getBlock(x, y, z);
        // On ground, or on a puddle: not on leaves, glass or anything else rain falls through or off.
        if (!_blockReg.isLiquid(id) && (_blockReg.isTransparent(id) || id === 0)) continue;
        const ch = _water.rainOn(x, y, z, false);
        if (ch) _worldSet(ch);
    }
}

function _tickWater(dt, steps = 0) {
    if (!_water) return;
    if (steps === 0 && !_paused) _rainFill(dt);
    const quiet = _mpApplying;
    _mpApplying = true;                  // not told: every game works the water out
    // Puddles do not dry while it rains (on the player, which is near enough),
    // and dry faster in hot, dry country than in cold, wet country.
    _water.raining = !!(_atmos && _atmos.rainHere > 0.1);
    const cl = _atmos?.climate;
    if (cl) _water.dryRate = Math.max(0.3, Math.min(2.2, 1 + 1.6 * (cl.temp - 0.5) + 0.9 * (0.5 - cl.humidity)));
    if (steps > 0) for (let i = 0; i < steps && _water.pending > 0; i++) _water.step();
    else _water.tick(dt);
    _mpApplying = quiet;
    if (_waterDirty.size === 0) return;
    for (const k of _waterDirty) {
        const c = k.indexOf(',');
        chunkManager?.markDirty(Number(k.slice(0, c)), Number(k.slice(c + 1)));
    }
    _waterDirty.clear();
}

/**
 * Run the water on by up to `steps` steps at once — for tests, and for looking
 * at it while the game is paused (when it stands still). Returns how many
 * blocks are still waiting to be looked at.
 */
window.__wwWaterRun = (steps = 1) => { _tickWater(0, steps); return _water?.pending ?? 0; };
/** What is being kept track of because it does something in time (fires, saplings, lit bombs) — for tests. */
window.__wwTicking = () => [..._ticking.values()].map(e => ({ x: e.x, y: e.y, z: e.z, kind: e.kind, t: Math.round(e.t * 100) / 100 }));

/** Have the sapling at (x, y, z) grow now, if there is room — for tests. Returns whether one is there. */
window.__wwGrow = (x, y, z) => { const e = _ticking.get(`${x},${y},${z}`); if (e?.kind !== 'sapling') return false; _grow(e); return true; };

/** A block changed, here, by anyone's doing (WorldState.onEdit). */
function _onBlockEdit(x, y, z, id) {
    // Ground put down or dug out reshapes the ground round it, and with it where water can be in the ground.
    if (_smooth && !_blockReg.isLiquid(id)) _water?.touchNear(x, y, z);
    else _water?.touch(x, y, z);
    _noteConnector(x, y, z, id);
    const kind = id ? _blockReg.get(id).tick : null;
    const k = `${x},${y},${z}`;
    if (kind === 'bomb' && !_ticking.has(k)) sound.play('fuse', { at: { x: x + 0.5, y: y + 0.5, z: z + 0.5 }, volume: 0.8, reach: 40 });
    if (kind) _ticking.set(k, { x, y, z, id, kind, t: kind === 'bomb' ? (_nextFuse || BOMB_FUSE) : 0.4 + Math.random() });
    else if (_ticking.size) _ticking.delete(k);
}

// The logs of the worlds made before trees were grown of branches (worldGen 1
// and 2: their trees and whatever was built of logs) are the wood's block of
// wood, as they always looked, not round trunks (the user, 2026-12-02: the
// "special wood block … replaces the logs in all worlds before this update").
// Swapped in each chunk's palette as it comes (ChunkData.remapIds), before it
// is drawn: the save keeps what it kept, and every game of the world swaps alike.
const OLD_LOGS = [['WOOD', 'OAK_WOOD'], ['SPRUCE_LOG', 'SPRUCE_WOOD'], ['BIRCH_LOG', 'BIRCH_WOOD']];
// Blocks taken out of the game, by the id they had, and what is there in
// their place in every world (unless a pack has a block of that id): the
// autumn leaves (the user, 2026-12-10: "We don't need those").
const RETIRED = [[1114, 'LEAVES'], [1115, 'BIRCH_LEAVES']];
let _oldLogs = null;
function _oldLogMap() {
    const map = new Map();
    if (_worldGen < 3) for (const [from, to] of OLD_LOGS) {
        const a = _blockReg.getByName(from), b = _blockReg.getByName(to);
        if (a && b) map.set(a.id, b.id);
    }
    for (const [id, to] of RETIRED) {
        const b = _blockReg.getByName(to);
        if (b && _blockReg.get(id).id !== id) map.set(id, b.id);
    }
    return map.size ? map : null;
}

/** A chunk has come: its water goes on from where it was, and what does something in time is noted. */
function _onChunkLoaded(cx, cz, chunk) {
    if (_oldLogs) chunk.remapIds(_oldLogs);
    _water?.scanChunk(chunk, cx, cz);
    _scanConnectors(chunk, cx, cz);
    if (!chunk.paletteHas((id) => !!_blockReg.get(id).tick)) return;
    const lo = Math.max(0, chunk.minFilledY | 0), hi = Math.min(CHUNK_SIZE_Y - 1, chunk.maxFilledY | 0);
    for (let lz = 0; lz < CHUNK_SIZE; lz++) for (let ly = lo; ly <= hi; ly++) for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const id = chunk.getVoxel(lx, ly, lz);
        const kind = id ? _blockReg.get(id).tick : null;
        if (!kind) continue;
        const x = (cx << CHUNK_SHIFT) + lx, y = ly + WORLD_MIN_Y, z = (cz << CHUNK_SHIFT) + lz;
        _ticking.set(`${x},${y},${z}`, { x, y, z, id, kind, t: kind === 'bomb' ? BOMB_FUSE : 1 + Math.random() * 2 });
    }
}

/** Is this the game that runs what goes on at (x, z): its player the nearest to it, and near? */
function _mine(x, z) {
    const p = me.position, d = (p.x - x) ** 2 + (p.z - z) ** 2;
    if (d > TICK_REACH * TICK_REACH) return false;
    const my = _myId();
    for (const o of _otherPos) {
        const od = (o.x - x) ** 2 + (o.z - z) ** 2;
        if (od < d || (od === d && o.id < my)) return false;
    }
    return true;
}

/**
 * Blocks the world itself changes — a fire, a blast, a tree grown — in the
 * game that runs it: [x, y, z, id, …]. They are told to the others like any
 * change. In an online game a guest's reach is judged by the host (a block a
 * guest changes must be near its player), and these are not near: a guest
 * sends them to the host's game in one piece, which does them and tells
 * everyone.
 */
function _worldSet(list) {
    const viaHost = _remote && _sessionUp() && !_mp.isHost;
    const quiet = _mpApplying;
    if (viaHost) _mpApplying = true;
    for (let i = 0; i + 3 < list.length; i += 4) {
        worldState.setBlock(list[i], list[i + 1], list[i + 2], list[i + 3]);
        chunkManager?.markEdited(list[i], list[i + 2]);
    }
    _mpApplying = quiet;
    if (viaHost) for (let i = 0; i < list.length; i += 800) _sayTo(_mp, _mp.hostId, { t: 'wset', c: list.slice(i, i + 800) });
}

/** The host's: a guest's game says what the world did near its player. */
function _worldSetFrom(from, d) {
    const o = _others?.map.get(from), c = d?.c;
    if (_guest || !o || !Array.isArray(c) || c.length > 800 || c.length % 4 !== 0 || !c.every(Number.isInteger)) return;
    for (let i = 0; i < c.length; i += 4) {
        const x = c[i], y = c[i + 1], z = c[i + 2], id = c[i + 3];
        if (Math.hypot(x - o.x, y - o.y, z - o.z) > REACH.FLUID || (id !== 0 && _blockReg.get(id).id !== id)) continue;
        worldState.setBlock(x, y, z, id);
        chunkManager?.markEdited(x, z);
    }
}

// ── Biome colours ───────────────────────────────────────────────────────────
// The user, 2026-12-08: "Grass, Water, Leaves, and Sky should all have color
// modifications according to biomes. (Meaning, grass, water, and leaves should
// naturally blend several blocks smoothly between 2 or more biomes …)".
//
// A map of the biomes' colours round the player (Biomes.biomeTint): TINT_N ×
// TINT_N texels, TINT_STEP blocks apart, three layers (grass, foliage, water),
// RGBA bytes, the colour itself. It is TINT_N · TINT_STEP = 1024 blocks across and
// repeats, as the chunk shader's tilePos() does, so a place in the world is
// always the same texel: as the player goes, the cells they have left behind
// are filled with the ones coming into reach. A cell is TINT_CELL texels (64
// blocks), made by a worker from the generator's own lattice of biomes, blurred
// (worldWorker: biomeTint) — nothing has to be loaded for it, and it is the
// same in every game. The chunk shader paints in it the texture layers
// marked in _tintClassTexture (grass, plants, leaves, water), turned white
// (tinted()); far terrain is tinted in its worker; the sky goes by the climate
// round the camera (Atmosphere). The user, 2026-12-10, asked for this: "a white
// texture that is tinted to match the color exactly".
const TINT_SLOTS = TINT_N / TINT_CELL;          // cells a side (16)
const TINT_UPLOAD_MS = 150;                     // at most so often is the map sent to the GPU again
let _tintData = null, _tintTex = null, _tintClassTex = null;
const _tintHeld = new Map();                    // slot (i·16 + j) → "I,J": the world cell it holds (or is coming)
let _tintCell = null, _tintDirty = false, _tintUploadAt = 0, _tintGen = 0;

function _tintTexture() {
    if (!_tintTex) {
        _tintData = new Uint8Array(TINT_N * TINT_N * 4 * 3);
        _tintPlain(0, _tintData.length / 4);
        _tintTex = new THREE.DataArrayTexture(_tintData, TINT_N, TINT_N, 3);
        _tintTex.format = THREE.RGBAFormat;
        _tintTex.type = THREE.UnsignedByteType;
        _tintTex.minFilter = _tintTex.magFilter = THREE.LinearFilter;
        _tintTex.wrapS = _tintTex.wrapT = THREE.RepeatWrapping;
        _tintTex.generateMipmaps = false;
        _tintTex.needsUpdate = true;
    }
    return _tintTex;
}

/**
 * Which texture layers take their country's colour, and how (a texel a layer:
 * rgb its scale, a its kind). Kinds: 1 grass (the grass block's top and side,
 * grass, ferns and every plant), 2 foliage (leaves, their sprigs, fronds,
 * saplings), 3 water. A block may say for itself: "biomeTint": "grass",
 * "foliage" or "none".
 *
 * Each such layer is measured from the texture array (its texels' colours, as
 * a GamePack's may have repainted them): a layer with hardly any green in it
 * (cherry blossom) takes no colour; one mostly green (a grass
 * top, leaves) is painted all over, and one only partly (a grass block's side,
 * a flower) only where it is green (+10 on its kind). Its scale is its mean
 * colour over those texels / (its mean brightness × the colour its kind is
 * painted in, TINT_PAINTED): the shader's brightness × scale × the biome's
 * colour is then, on average, exactly the biome's colour for the layer the
 * kind is measured by (GRASS's top, oak leaves, water), and for every other
 * layer of the kind its own shade of it — a spruce bluer, a fern darker. With
 * the biome at the painted colour, a layer is its own average colour again.
 */
function _tintClassTexture() {
    const data = new Float32Array(256 * 4);
    const kinds = new Uint8Array(256);
    const mark = (layer, k) => { if (Number.isInteger(layer) && layer >= 0 && layer < 256 && !kinds[layer]) kinds[layer] = k; };
    for (const d of _blockReg?.serialize() ?? []) {
        const f = _faceMap[d.id];
        if (!f) continue;
        const own = d.biomeTint;
        let k = own === 'grass' ? 1 : own === 'foliage' ? 2 : 0;
        if (own === undefined) {
            if (d.leaves || /_LEAVES$|_FRONDS$|^LEAVES$/.test(d.name) || /SAPLING/.test(d.name)) k = 2;
            else if (d.name === 'GRASS' || ((d.model === 'cross' || d.model === 'pot') && !/MUSHROOM|DEAD_BUSH/.test(d.name))) k = 1;
        }
        if (k) {
            // The grass block's bottom is dirt's own layer: not that.
            if (d.name === 'GRASS') { mark(f.top, 1); mark(f.side, 1); }
            else if (d.model === 'pot') mark(f.top, k);           // a plant in a pot: the plant's picture
            else { mark(f.top, k); mark(f.side, k); mark(f.bottom, k); }
        }
        if (Number.isInteger(f.tuft)) mark(f.tuft, 2);
    }
    mark(_faceMap[_blockReg?.getByName('WATER')?.id ?? 5]?.top, 3);
    const tex = _blockTexArray?.image, S = tex?.width ?? 0, px = tex?.data;
    const painted = [null, TINT_PAINTED.grass, TINT_PAINTED.foliage, TINT_PAINTED.water];
    for (let layer = 0; layer < 256; layer++) {
        const k = kinds[layer];
        if (!k) continue;
        let rgb = null, part = false;
        if (px && layer < (tex.depth ?? 0)) {
            // The opaque texels, and of them the green ones.
            let n = 0, ng = 0;
            const all = [0, 0, 0, 0], green = [0, 0, 0, 0];
            for (let p = layer * S * S * 4, end = p + S * S * 4; p < end; p += 4) {
                if (px[p + 3] < 128) continue;
                const r = px[p], g = px[p + 1], b = px[p + 2], l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
                n++; all[0] += r; all[1] += g; all[2] += b; all[3] += l;
                if (g - Math.max(r, b) > 3) { ng++; green[0] += r; green[1] += g; green[2] += b; green[3] += l; }
            }
            const frac = n ? ng / n : 0;
            if (k !== 3 && frac < 0.05) continue;            // nothing green to paint
            part = k !== 3 && frac < 0.9;
            const src = k === 3 || !part ? all : green, m = k === 3 || !part ? n : ng;
            if (m > 0 && src[3] > 0) rgb = [src[0] / src[3], src[1] / src[3], src[2] / src[3]];
        }
        // (No texels to measure: as the textures are painted, half bright.)
        rgb ??= painted[k].map(v => v / 0.45);
        const o = layer * 4;
        data[o] = rgb[0] / painted[k][0]; data[o + 1] = rgb[1] / painted[k][1]; data[o + 2] = rgb[2] / painted[k][2];
        data[o + 3] = k + (part ? 10 : 0);
    }
    if (!_tintClassTex) {
        _tintClassTex = new THREE.DataTexture(data, 256, 1, THREE.RGBAFormat, THREE.FloatType);
        _tintClassTex.minFilter = _tintClassTex.magFilter = THREE.NearestFilter;
        _tintClassTex.generateMipmaps = false;
    } else _tintClassTex.image.data.set(data);
    _tintClassTex.needsUpdate = true;
    return _tintClassTex;
}

/** Once a frame: ask for the cells that have come into reach, and send what has come to the GPU. */
function _tintTick() {
    if (!_tintTex || !workerPool || !worldState) return;
    const now = performance.now();
    if (_tintDirty && now - _tintUploadAt > TINT_UPLOAD_MS) { _tintTex.needsUpdate = true; _tintDirty = false; _tintUploadAt = now; }
    const cellBlocks = TINT_CELL * TINT_STEP;
    const pI = Math.floor(me.position.x / cellBlocks), pJ = Math.floor(me.position.z / cellBlocks);
    const at = `${pI},${pJ}`;
    if (at === _tintCell) return;
    _tintCell = at;
    const half = TINT_SLOTS / 2, gen = _tintGen;
    const jobs = [];
    for (let i = 0; i < TINT_SLOTS; i++) for (let j = 0; j < TINT_SLOTS; j++) {
        // The world cell this slot should hold: the one of its row within half the map of the player.
        const I = pI - half + ((((i - (pI - half)) % TINT_SLOTS) + TINT_SLOTS) % TINT_SLOTS);
        const J = pJ - half + ((((j - (pJ - half)) % TINT_SLOTS) + TINT_SLOTS) % TINT_SLOTS);
        const want = `${I},${J}`, slot = i * TINT_SLOTS + j;
        if (_tintHeld.get(slot) === want) continue;
        _tintHeld.set(slot, want);
        jobs.push({ I, J, i, j, want, slot, d: Math.hypot(I + 0.5 - pI - (me.position.x / cellBlocks - pI), J + 0.5 - pJ - (me.position.z / cellBlocks - pJ)) });
    }
    jobs.sort((a, b) => a.d - b.d);
    for (const q of jobs) {
        const x0 = q.I * cellBlocks, z0 = q.J * cellBlocks;
        // Near ones before the land is made (they are wanted as soon as it is drawn); the rest behind it.
        const pri = q.d < 6 ? 1.5 : 2.6;
        workerPool.dispatch({ type: 'biomeTint', x0, z0, cells: TINT_CELL, step: TINT_STEP }, (r) => {
            if (gen !== _tintGen || _tintHeld.get(q.slot) !== q.want || r?.type !== 'biomeTinted') return;
            _tintPut(q.i, q.j, r.data);
        }, [], pri);
    }
}

/** A cell's texels (worldWorker: biomeTint), into its slot of the map — or the painted colours where there are none. */
function _tintPut(i, j, data) {
    const C = TINT_CELL, layerSize = TINT_N * TINT_N * 4;
    for (let k = 0; k < 3; k++) for (let r = 0; r < C; r++) {
        const dst = k * layerSize + ((j * C + r) * TINT_N + i * C) * 4;
        if (data) _tintData.set(data.subarray((k * C * C + r * C) * 4, (k * C * C + r * C + C) * 4), dst);
        else _tintPlain(dst / 4, dst / 4 + C);
    }
    _tintDirty = true;
}

/** Texels [from, to) of the map (counted over its three layers) as the textures are painted: no biome's colour. */
function _tintPlain(from, to) {
    const per = TINT_N * TINT_N, kinds = [TINT_PAINTED.grass, TINT_PAINTED.foliage, TINT_PAINTED.water];
    for (let t = from; t < to; t++) {
        const c = kinds[Math.min(2, (t / per) | 0)], o = t * 4;
        _tintData[o] = Math.round(c[0] * 255); _tintData[o + 1] = Math.round(c[1] * 255); _tintData[o + 2] = Math.round(c[2] * 255); _tintData[o + 3] = 255;
    }
}

/** The world is left: the map is plain again, and what is on its way is not wanted. */
function _tintReset() {
    _tintGen++;
    _tintHeld.clear();
    _tintCell = null;
    _tintDirty = false;
    if (_tintData) { _tintPlain(0, _tintData.length / 4); if (_tintTex) _tintTex.needsUpdate = true; }
}

// ── Structures (the structure post) ───────────────────────────────────────
// A structure post (block STRUCTURE_POST, interactType 'structure') copies a
// box of the world into a structure — the names of its blocks, in runs
// (engine/StructureFile.js) — which the player can save as a .wwstruct file,
// and builds a structure, copied or loaded from a file, into the world. Its
// screen is main.js's (STRUCTURES); this is what that screen asks of the world,
// through window.__wwStructure.
//
// - The structure held (`_struct`) is this game's, and stays across worlds:
//   copied in one world, it can be built in another.
// - Building is Creative's (a structure is blocks for nothing), and in a world
//   others are in, the host's and the operators' only. It goes to every game
//   as one message, in parts, which each game builds for itself, as each runs
//   the water: a message a block would be tens of thousands of them.
// - It is built a few milliseconds a frame (`STRUCT_BUDGET_MS`), and the chunks
//   it touched are drawn again when it is done.
// - Not copied: what is in a chest (a chest is built empty, and one built over
//   is emptied). Not turned: a structure is built the way it was copied.
// - A box has no size of its own: it is copied or built only if all of it is
//   within the player's render distance (the user, 2026-12-08: "only just
//   don't allow a structure to generate or save if it's not within the
//   player's normal render distance"), and loaded.
// - A post's box can be pinned (__wwStructure.pins): its outline stays in the
//   world after the screen is put away, to build and mend a structure by.

const STRUCT_BUDGET_MS = 5;          // building: so long a frame at most
const STRUCT_PART = 40000;           // base64 characters a message, sending one to the others
const STRUCT_PARTS_MOST = 512;       // … at most this many (20 MB: a structure that packs to more is built only here)
const STRUCT_PREVIEW_MOST = 1 << 21; // a box of more blocks than this is not pictured (it is copied and built all the same)
const STRUCT_SENDER_REACH = 192;     // a structure from another game is built only this near its player
let _struct = null;                  // the structure held: copied, or loaded from a file
const _structJobs = [];              // being built: { s, ids, x0, y0, z0, i, air, touched, changed, unknown, mine }
const _structParts = new Map();      // a structure coming from another game, by sender and number: { n, parts, got, at, air, t }
let _structOutline = null;           // the box shown while a post's screen is open
let _structSent = 0;

const _structTop = () => WORLD_MIN_Y + CHUNK_SIZE_Y - 1;

/** Is every chunk the box touches loaded here? */
function _structLoaded(x0, z0, w, d) {
    for (let cx = x0 >> CHUNK_SHIFT; cx <= (x0 + w - 1) >> CHUNK_SHIFT; cx++) {
        for (let cz = z0 >> CHUNK_SHIFT; cz <= (z0 + d - 1) >> CHUNK_SHIFT; cz++) if (!worldState.getChunk(cx, cz)) return false;
    }
    return true;
}

/**
 * A box's numbers, whole and in the world: { x0, y0, z0, w, h, d }, or the
 * reason it is not one. `near`: and all of it within the player's render
 * distance (what a post copies or builds; not what another game builds).
 */
function _structBox(b, near = true) {
    const v = [b?.x0, b?.y0, b?.z0, b?.w, b?.h, b?.d].map(Number);
    if (!v.every(Number.isInteger)) return 'The box is not whole blocks.';
    const [x0, y0, z0, w, h, d] = v;
    if (w < 1 || h < 1 || d < 1) return 'The box must be at least one block each way.';
    if (w > STRUCT_MOST.w || h > STRUCT_MOST.h || d > STRUCT_MOST.d || w * h * d > STRUCT_CELLS_MOST) return `The box is bigger than a structure can be (${STRUCT_CELLS_MOST.toLocaleString()} blocks at most).`;
    if (y0 < WORLD_MIN_Y || y0 + h - 1 > _structTop()) return `The box goes out of the world, above or below (from ${WORLD_MIN_Y} to ${_structTop()}).`;
    if (near && !_structNear(x0, z0, w, d)) return `Part of the box is beyond your render distance (${_renderDist} chunks): come closer to it, or make it smaller.`;
    return { x0, y0, z0, w, h, d };
}

/** Is every chunk the box touches within the render distance of the player's chunk? */
function _structNear(x0, z0, w, d) {
    const p = me?.position;
    if (!p) return false;
    const pcx = Math.floor(p.x) >> CHUNK_SHIFT, pcz = Math.floor(p.z) >> CHUNK_SHIFT, rd = _renderDist;
    return Math.abs((x0 >> CHUNK_SHIFT) - pcx) <= rd && Math.abs(((x0 + w - 1) >> CHUNK_SHIFT) - pcx) <= rd
        && Math.abs((z0 >> CHUNK_SHIFT) - pcz) <= rd && Math.abs(((z0 + d - 1) >> CHUNK_SHIFT) - pcz) <= rd;
}

/** What can be said of a structure: its name and size, how many blocks, and any block this game does not know. */
function _structInfo(s) {
    if (!s) return null;
    const unknown = s.palette.filter(n => n !== 'AIR' && !_blockReg?.getByName(n));
    return { name: s.name, size: [...s.size], offset: [...s.offset], blocks: solidCount(s), unknown };
}

/** Copy the box into the structure held. */
function _structCopy(box, name, offset) {
    const g = _structGrab(box);
    if (g.error) return g;
    const { w, h, d, palette, cells } = g;
    const off = Array.isArray(offset) && offset.length === 3 && offset.every(v => Number.isInteger(v) && Math.abs(v) <= STRUCT_REACH) ? offset : [1, 0, 1];
    _struct = makeStructure(name || 'Structure', [w, h, d], off, palette, cells);
    return { ok: true, info: _structInfo(_struct) };
}

/** What is in the box, as a structure's palette and cells: { w, h, d, palette, cells } or { error }. */
function _structGrab(box) {
    if (!worldState || !_blockReg) return { error: 'No world is open.' };
    const b = _structBox(box);
    if (typeof b === 'string') return { error: b };
    const { x0, y0, z0, w, h, d } = b;
    if (!_structLoaded(x0, z0, w, d)) return { error: 'Part of the box is not loaded yet: come closer to it.' };
    const palette = [], byName = new Map(), byId = new Map();
    const cells = new Uint16Array(w * h * d);
    let i = 0;
    for (let y = y0; y < y0 + h; y++) for (let z = z0; z < z0 + d; z++) for (let x = x0; x < x0 + w; x++) {
        const id = worldState.getBlock(x, y, z);
        let k = byId.get(id);
        if (k === undefined) {
            const n = id === 0 ? 'AIR' : (_blockReg.get(id)?.name ?? 'AIR');
            k = byName.get(n);
            if (k === undefined) { k = palette.length; byName.set(n, k); palette.push(n); }
            byId.set(id, k);
        }
        cells[i++] = k;
    }
    return { w, h, d, palette, cells };
}

/**
 * A structure for the post's screen to show (StructurePreview.js): its size,
 * its cells, and for each of its palette's names the texture layers of its
 * top, sides and bottom (`layers`, −1: none), the colour of its top and of
 * its sides (the textures' averages, for a block with no texture) and what kind
 * of block it is — 0 air or unknown, 1 a cube, 2 a cube cut out (leaves,
 * glass), 3 a shape that is not a cube (`shapes`: its boxes, by cell), 4
 * see-through (water, ice), 5 a plant (crossed cards), 6 and 7 a lower and an
 * upper slab; and the block textures themselves (`textures`: the game's own
 * array, its pixels as they were uploaded).
 */
function _structPreview(s) {
    if (!s) return null;
    const n = s.palette.length, top = new Float32Array(n * 3), side = new Float32Array(n * 3), kind = new Uint8Array(n);
    const layers = new Int16Array(n * 3).fill(-1), water = new Uint8Array(n);
    const colour = (id, face, out, k) => {
        const d = _blockReg.get(id), layer = _faceMap[id]?.[face] ?? -1;
        let c = (face === 'top' ? d?.topColor : d?.sideColor) ?? d?.color ?? [0.6, 0.6, 0.6];
        if (layer >= 0 && _texAverages && _texAverages[layer * 3] >= 0) c = [_texAverages[layer * 3], _texAverages[layer * 3 + 1], _texAverages[layer * 3 + 2]];
        out[k * 3] = c[0]; out[k * 3 + 1] = c[1]; out[k * 3 + 2] = c[2];
    };
    for (let k = 0; k < n; k++) {
        const def = s.palette[k] === 'AIR' ? null : _blockReg.getByName(s.palette[k]);
        if (!def) continue;
        colour(def.id, 'top', top, k);
        colour(def.id, 'side', side, k);
        kind[k] = def.liquid || def.render === 'translucent' ? 4 : def.model === 'cross' ? 5
            : def.model === 'slab' ? (def.shape?.half === 'top' ? 7 : 6) : def.model ? 3 : def.transparent ? 2 : 1;
        if (def.liquid) water[k] = 1;
        const f = _faceMap[def.id];
        const L = (v) => (Number.isInteger(v) && v >= 0 && v < NO_LAYER ? v : -1);
        layers[k * 3] = L(f?.top); layers[k * 3 + 1] = L(f?.side ?? f?.top); layers[k * 3 + 2] = L(f?.bottom ?? f?.top);
    }
    const img = _blockTexArray?.image;
    const textures = img?.data ? { data: img.data, size: img.width, count: img.depth } : null;
    // The shapes that are not cubes, as what the crosshair meets of them — a stair's steps, a
    // fence's post and arms (joined as the structure's own blocks join them), a chair — in
    // blocks, from the cell: shapes.get(cell) = [x0, y0, z0, x1, y1, z1, …].
    const shapes = new Map(), set = _blockReg.shapes;
    if (set) {
        const [w, h, d] = s.size, ids = s.palette.map(nm => (nm === 'AIR' ? 0 : _blockReg.getByName(nm)?.id ?? 0));
        const fake = { getBlock: (x, y, z) => (x < 0 || y < 0 || z < 0 || x >= w || y >= h || z >= d ? 0 : ids[s.cells[x + z * w + y * w * d]]) };
        for (let i = 0; i < s.cells.length && shapes.size < 60000; i++) {
            const v = s.cells[i];
            if (kind[v] !== 3) continue;
            const sh = set.of(ids[v]);
            if (!sh) continue;
            const x = i % w, z = ((i / w) | 0) % d, y = (i / (w * d)) | 0;
            let b = null;
            try { b = set._boxes('pick', sh, fake, x, y, z) ?? set._boxes('hit', sh, fake, x, y, z); } catch { b = null; }
            if (b && b.length >= 6) shapes.set(i, b);
        }
    }
    return { name: s.name, size: [...s.size], cells: s.cells, top, side, kind, layers, water, textures, shapes };
}

/** May this player build a structure here? Why not, if not. */
function _structMayBuild() {
    if (_gameMode !== 'CREATIVE') return 'Building a structure needs Build mode.';
    if (_sessionUp() && !_mp.alone && !_mp.isHost && !_opKeys.has(_mp.key)) return 'With others in the world, only the host and operators can build a structure.';
    return '';
}

/** Build the structure held with its low corner at `at`. `air`: its air clears what is there. */
function _structBuild(at, air) {
    if (!worldState || !_blockReg) return { error: 'No world is open.' };
    if (!_struct) return { error: 'There is no structure to build: copy one, or load a file.' };
    const why = _structMayBuild();
    if (why) return { error: why };
    const [w, h, d] = _struct.size;
    const b = _structBox({ x0: at?.[0], y0: at?.[1], z0: at?.[2], w, h, d });
    if (typeof b === 'string') return { error: b };
    if (!_structLoaded(b.x0, b.z0, b.w, b.d)) return { error: 'Part of where it goes is not loaded yet: come closer to it.' };
    _structQueue(_struct, b.x0, b.y0, b.z0, !!air, true);
    if (_sessionUp() && !_mp.alone) {
        // To the others, in one piece (cut into parts for the way).
        const id = ++_structSent;
        packStructure(_struct).then((bytes) => {
            const b64 = toBase64(bytes), n = Math.ceil(b64.length / STRUCT_PART);
            if (n > STRUCT_PARTS_MOST || !_mp) return;
            for (let i = 0; i < n; i++) _mp.all({ t: 'struct', id, i, n, at: [b.x0, b.y0, b.z0], air: !!air, p: b64.slice(i * STRUCT_PART, (i + 1) * STRUCT_PART) });
        }).catch(() => { /* it is built here, and only here */ });
    }
    return { ok: true, info: _structInfo(_struct) };
}

function _structQueue(s, x0, y0, z0, air, mine) {
    const unknown = [];
    const ids = s.palette.map((n) => {
        if (n === 'AIR') return 0;
        const def = _blockReg.getByName(n);
        if (!def) { unknown.push(n); return -1; }
        return def.id;
    });
    _structJobs.push({ s, ids, x0, y0, z0, i: 0, air, touched: new Set(), changed: 0, unknown, mine });
}

/** A part of a structure another game is building: when all of it has come, it is built here too. */
function _structPart(mp, from, d) {
    const p = mp.players.get(from);
    if (!p || !(from === mp.hostId || _opKeys.has(p.key))) return;          // only the host's and the operators'
    const n = d?.n, i = d?.i, at = d?.at;
    if (!Number.isInteger(n) || n < 1 || n > STRUCT_PARTS_MOST || !Number.isInteger(i) || i < 0 || i >= n
        || typeof d.p !== 'string' || d.p.length > STRUCT_PART || !Array.isArray(at) || at.length !== 3 || !at.every(Number.isInteger)) return;
    const now = performance.now();
    for (const [k, e] of _structParts) if (now - e.t > 60000) _structParts.delete(k);
    const key = `${from}:${d.id}`;
    let e = _structParts.get(key);
    if (!e) { if (_structParts.size > 8) return; _structParts.set(key, e = { n, parts: new Array(n), got: 0, at, air: !!d.air, t: now }); }
    if (e.n !== n || e.parts[i] !== undefined) return;
    e.parts[i] = d.p; e.got++; e.t = now;
    if (e.got < n) return;
    _structParts.delete(key);
    let bytes;
    try { bytes = fromBase64(e.parts.join('')); } catch { return; }
    unpackStructure(bytes).then((s) => {
        if (!worldState || !_blockReg) return;
        const [w, h, dd] = s.size;
        const b = _structBox({ x0: e.at[0], y0: e.at[1], z0: e.at[2], w, h, d: dd }, false);
        const o = _others?.map.get(from);
        if (typeof b === 'string' || !o || Math.hypot(b.x0 + w / 2 - o.x, b.z0 + dd / 2 - o.z) > STRUCT_SENDER_REACH) return;
        _structQueue(s, b.x0, b.y0, b.z0, e.air, false);
    }).catch(() => { /* not a structure: nothing is built */ });
}

/** Once a frame: some of whatever structure is being built (`all`: all of every one, now). */
function _tickStructures(all = false) {
    if (!_structJobs.length || !worldState) return;
    if (all) { while (_structJobs.length) _tickStructures(); return; }
    const until = performance.now() + STRUCT_BUDGET_MS;
    const job = _structJobs[0];
    const { s, ids } = job;
    const [w, , d] = s.size;
    const n = s.cells.length;
    const quiet = _mpApplying;
    _mpApplying = true;                 // the others build it themselves: no block of it is told
    let i = job.i;
    try {
        while (i < n) {
            const end = Math.min(n, i + 512);
            for (; i < end; i++) {
                const id = ids[s.cells[i]];
                if (id < 0 || (id === 0 && !job.air)) continue;
                const r = (i / w) | 0;
                const x = job.x0 + i % w, z = job.z0 + r % d, y = job.y0 + ((r / d) | 0);
                const was = worldState.getBlock(x, y, z);
                if (was === id) continue;
                if (was && _blockReg.get(was)?.interactType === 'chest') { const k = chestKey(x, y, z); if (_chests.has(k)) _setChest(k, null); }
                worldState.setBlock(x, y, z, id);
                job.touched.add(`${x >> CHUNK_SHIFT},${z >> CHUNK_SHIFT}`);
                job.changed++;
            }
            if (performance.now() > until) break;
        }
    } finally {
        _mpApplying = quiet;
    }
    job.i = i;
    if (i < n) return;
    _structJobs.shift();
    // Drawn again, with their light, and the seams of the chunks beside them.
    for (const k of job.touched) {
        const [cx, cz] = k.split(',').map(Number);
        chunkManager?.markEdited(cx << CHUNK_SHIFT, cz << CHUNK_SHIFT);
        chunkManager?.markEdited((cx << CHUNK_SHIFT) + CHUNK_SIZE - 1, (cz << CHUNK_SHIFT) + CHUNK_SIZE - 1);
    }
    window.dispatchEvent(new CustomEvent('ww_structureBuilt', { detail: { name: s.name, changed: job.changed, unknown: job.unknown, mine: job.mine } }));
}

/** The box shown while a post's screen is open (null: none). Seen through the ground, so a box under it is seen too. */
function _structShow(box) {
    if (!scene) return;
    const b = box && _structBox(box, false);
    if (!b || typeof b === 'string') { if (_structOutline) _structOutline.visible = false; return; }
    if (!_structOutline) {
        _structOutline = new THREE.LineSegments(
            new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
            new THREE.LineBasicMaterial({ color: 0xffc94a, fog: false, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false }));
        _structOutline.renderOrder = 1e6;
        _structOutline.frustumCulled = false;
        scene.add(_structOutline);
    }
    _structOutline.visible = true;
    _structOutline.scale.set(b.w + 0.04, b.h + 0.04, b.d + 0.04);
    _structOutline.position.set(b.x0 + b.w / 2, b.y0 + b.h / 2, b.z0 + b.d / 2);
}

// ── Pinned boxes: outlines that stay ─────────────────────────────────────────
// The user, 2026-12-08: "a feature that allows players to see the bounding box
// lines even when not using the block. This allows users to build and edit
// structures properly." A post's box, pinned on its screen, is outlined in the
// world for as long as the post stands: bright where nothing is in front of
// it, faint through what is (main.js keeps which, with the player's settings).

let _structPins = [];                // [{ post: [x, y, z], box }]
const _pinLines = [];                // a pair of LineSegments a pin, made as needed
let _pinGeo = null, _pinMatNear = null, _pinMatFar = null, _pinAt = 0, _postId = -1;

function _structSetPins(list) {
    _structPins = (Array.isArray(list) ? list : []).filter(p => Array.isArray(p?.post) && p.post.length === 3 && typeof _structBox(p.box, false) !== 'string').slice(0, 64);
    _pinAt = 0;
}

/** A few times a second: the pinned boxes whose post stands here, outlined. */
function _drawPins(now) {
    if (now - _pinAt < 250 || !scene || !worldState) return;
    _pinAt = now;
    if (_postId < 0) _postId = _blockReg?.getByName('STRUCTURE_POST')?.id ?? 0;
    let n = 0;
    for (const pin of _structPins) {
        const [px, py, pz] = pin.post;
        if (!worldState.getChunk(px >> CHUNK_SHIFT, pz >> CHUNK_SHIFT) || worldState.getBlock(px, py, pz) !== _postId) continue;
        const b = _structBox(pin.box, false);
        if (typeof b === 'string') continue;
        if (!_pinGeo) {
            _pinGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
            _pinMatNear = new THREE.LineBasicMaterial({ color: 0x7fd6ff, fog: false, transparent: true, opacity: 0.95 });
            _pinMatFar = new THREE.LineBasicMaterial({ color: 0x7fd6ff, fog: false, transparent: true, opacity: 0.28, depthTest: false, depthWrite: false });
        }
        if (n >= _pinLines.length) {
            const near = new THREE.LineSegments(_pinGeo, _pinMatNear), far = new THREE.LineSegments(_pinGeo, _pinMatFar);
            for (const l of [near, far]) { l.frustumCulled = false; scene.add(l); }
            far.renderOrder = 1e6 - 1;
            _pinLines.push([near, far]);
        }
        for (const l of _pinLines[n]) {
            l.visible = true;
            l.scale.set(b.w + 0.02, b.h + 0.02, b.d + 0.02);
            l.position.set(b.x0 + b.w / 2, b.y0 + b.h / 2, b.z0 + b.d / 2);
        }
        n++;
    }
    for (let i = n; i < _pinLines.length; i++) for (const l of _pinLines[i]) l.visible = false;
}

function _dropPins() {
    for (const pair of _pinLines) for (const l of pair) l.parent?.remove(l);
    _pinLines.length = 0;
    _pinGeo?.dispose(); _pinMatNear?.dispose(); _pinMatFar?.dispose();
    _pinGeo = _pinMatNear = _pinMatFar = null;
    _postId = -1;
}

window.__wwStructure = {
    /** Copy the box into the structure held: { ok, info } or { error }. */
    copy: (box, name, offset) => _structCopy(box, name, offset),
    /** The structure held, as the bytes of a .wwstruct file. */
    file: async (game) => (_struct ? packStructure(_struct, { game }) : null),
    /** A .wwstruct file's bytes, as the structure held: { ok, info } or { error }. */
    load: async (bytes) => {
        try { _struct = await unpackStructure(bytes); return { ok: true, info: _structInfo(_struct) }; }
        catch (e) { return { error: e instanceof StructureError ? e.message : 'It could not be read.' }; }
    },
    /** Build the structure held with its low corner at [x, y, z]: { ok, info } or { error }. */
    build: (at, air = true) => _structBuild(at, air),
    /** Why building is not allowed here ('' when it is). */
    mayBuild: () => (worldState ? _structMayBuild() : 'No world is open.'),
    /** The structure held (its name, size, offset, how many blocks), or null. */
    held: () => _structInfo(_struct),
    /** How far the building has got: null when nothing is being built. */
    building: () => (_structJobs.length ? { done: _structJobs[0].i / _structJobs[0].s.cells.length, queued: _structJobs.length } : null),
    /** Show a box (or none). */
    show: (box) => _structShow(box),
    /** The boxes outlined all the time: [{ post: [x, y, z], box }, …] (each while its post stands). */
    pins: (list) => _structSetPins(list),
    /** Why a box cannot be copied or built from where the player is ('' when it can). */
    boxProblem: (box) => { const b = _structBox(box); return typeof b === 'string' ? b : ''; },
    /** The player's render distance, in chunks. */
    reach: () => _renderDist,
    /** Where the structure held has its connectors, from its low corner: [[x, y, z], …] (64 at most). */
    heldConnectors: () => _structConnectors(_struct),
    /** The connectors in the world within r blocks of (x, y, z), nearest first: [[x, y, z], …]. */
    connectorsNear: (x, y, z, r = 32) => [..._connectors.values()]
        .map(e => [e.x, e.y, e.z, (e.x - x) ** 2 + (e.y - y) ** 2 + (e.z - z) ** 2])
        .filter(e => e[3] <= r * r).sort((a, b) => a[3] - b[3]).slice(0, 64).map(e => e.slice(0, 3)),
    /** For the screen's picture: the structure held ('held'), or what is in a box now. */
    preview: (what) => {
        if (what === 'held') return _structPreview(_struct);
        const b = _structBox(what, false);
        if (typeof b !== 'string' && b.w * b.h * b.d > STRUCT_PREVIEW_MOST) return { error: `Too big to picture here (${(b.w * b.h * b.d).toLocaleString()} blocks): the outline in the world shows it.` };
        const g = _structGrab(what);
        return g.error ? { error: g.error } : _structPreview(makeStructure('Box', [g.w, g.h, g.d], [0, 0, 0], g.palette, g.cells));
    },
};

// ── Connectors ──────────────────────────────────────────────────────────────
//
// The user, 2026-12-07: "We need an invisible post (until you're holding the
// item in your hand) that allows pieces of structures to connect". A
// STRUCTURE_CONNECTOR is a block with nothing drawn and nothing to stop a body
// (its model, BlockShapes 'connector'). While its item is in hand the
// connectors round the player are shown — a post of violet glass each
// (_drawConnectors) — and can be aimed at, mined and built against; otherwise
// they are not there to the eye or the crosshair, and a block put down where
// one is takes its place. A structure copied with a connector in it keeps it,
// and is joined at one: the structure post builds it with that connector on
// one in the world (main.js: STRUCTURES), so pieces made to meet — a room and
// a corridor, a tower and its wall — line up exactly.

let _connId = -1;
const _connectors = new Map();          // "x,y,z" → { x, y, z }: those in the loaded land
let _connMesh = null, _connShown = -1, _connAt = 0;
const CONN_REACH = 48, CONN_MOST = 512;

function _holdingConnector() {
    if (_connId < 0 || !_inventory) return false;
    const s = _inventory.getHotbar(_hotbarSlot);
    return s?.itemId === 'structure_connector' || _inventory.offhand?.itemId === 'structure_connector';
}

function _noteConnector(x, y, z, id) {
    const k = `${x},${y},${z}`;
    if (id === _connId && _connId > 0) _connectors.set(k, { x, y, z });
    else if (_connectors.size) _connectors.delete(k);
}

function _scanConnectors(chunk, cx, cz) {
    if (_connId < 0 || !chunk.paletteHas((id) => id === _connId)) return;
    const lo = Math.max(0, chunk.minFilledY | 0), hi = Math.min(CHUNK_SIZE_Y - 1, chunk.maxFilledY | 0);
    for (let lz = 0; lz < CHUNK_SIZE; lz++) for (let ly = lo; ly <= hi; ly++) for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        if (chunk.getVoxel(lx, ly, lz) !== _connId) continue;
        const x = (cx << CHUNK_SHIFT) + lx, y = ly + WORLD_MIN_Y, z = (cz << CHUNK_SHIFT) + lz;
        _connectors.set(`${x},${y},${z}`, { x, y, z });
    }
}

/** Where a structure has its connectors, from its low corner. */
function _structConnectors(s) {
    if (!s) return [];
    const k = s.palette.indexOf('STRUCTURE_CONNECTOR');
    if (k < 0) return [];
    const [w, , d] = s.size, out = [];
    for (let i = 0; i < s.cells.length && out.length < 64; i++) {
        if (s.cells[i] !== k) continue;
        out.push([i % w, Math.floor(i / (w * d)), Math.floor(i / w) % d]);
    }
    return out;
}

/** Once a frame: the connectors round the player, shown while one is in hand. */
function _drawConnectors() {
    const show = _holdingConnector() && _connectors.size > 0;
    if (!show) { if (_connMesh) _connMesh.visible = false; return; }
    if (!_connMesh) {
        const geo = new THREE.BoxGeometry(0.34, 0.92, 0.34);
        geo.translate(0.5, 0.46, 0.5);
        // Each face shaded by the way it looks (the faces come +x, −x, +y, −y, +z, −z, four corners each).
        const shade = [0.8, 0.62, 1, 0.45, 0.72, 0.55], col = [];
        for (const k of shade) for (let v = 0; v < 4; v++) col.push(k, k, k);
        geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        _connMesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0xc8a0ff, vertexColors: true, transparent: true, opacity: 0.85, fog: false }), CONN_MOST);
        _connMesh.frustumCulled = false;
        _connMesh.renderOrder = 5;
        scene.add(_connMesh);
    }
    _connMesh.visible = true;
    const now = performance.now();
    if (_connShown === _connectors.size && now - _connAt < 500) return;
    _connShown = _connectors.size; _connAt = now;
    const p = me.position, m = new THREE.Matrix4();
    let n = 0;
    for (const e of _connectors.values()) {
        if (n >= CONN_MOST) break;
        if (Math.abs(e.x - p.x) > CONN_REACH || Math.abs(e.y - p.y) > CONN_REACH || Math.abs(e.z - p.z) > CONN_REACH) continue;
        m.makeTranslation(e.x, e.y, e.z);
        _connMesh.setMatrixAt(n++, m);
    }
    _connMesh.count = n;
    _connMesh.instanceMatrix.needsUpdate = true;
}

/** Once a frame: whatever is due among the blocks that do something in time. */
function _tickBlocks(dt) {
    if (_ticking.size === 0) return;
    for (const [k, e] of _ticking) {
        e.t -= dt;
        if (e.t > 0) continue;
        if (worldState.getBlock(e.x, e.y, e.z) !== e.id) { _ticking.delete(k); continue; }
        const mine = _mine(e.x, e.z);
        if (e.kind === 'bomb') {
            // Its fuse has run out: it goes off in the game that runs it — or in any, if that one has gone.
            if (mine || e.t < -3) { _ticking.delete(k); _explode(e.x, e.y, e.z); }
            continue;
        }
        if (!mine) { e.t = 1; continue; }
        if (e.kind === 'fire') { e.t = 0.5 + Math.random() * 0.5; _fireStep(e); }
        else if (e.kind === 'sapling') { e.t = 4 + Math.random() * 4; if (Math.random() < 6 / SAPLING_MEAN) _grow(e); }
        else if (e.kind === 'campfire') {
            // Heavy rain puts a fire in the open out.
            e.t = 3 + Math.random() * 2;
            if (_rainOn(e.x, e.y + 1, e.z) > 0.5 && Math.random() < 0.3) _put(e.x, e.y, e.z, _blockReg.getByName(_blockReg.get(e.id).use?.douse ?? '')?.id ?? e.id, true);
        } else e.t = 5;
    }
}

/** How hard it is raining on (x, y, z): 0 under a roof, or where it is dry. */
function _rainOn(x, y, z) {
    if (!_atmos || !(_atmos.rainHere > 0)) return 0;
    return _skyBrightnessAt(x + 0.5, y + 0.5, z + 0.5) >= 0.99 ? _atmos.rainHere : 0;
}

/** A fire, a moment on: it catches what will burn beside it, and in the end goes out. */
function _fireStep(e) {
    const { x, y, z } = e, fire = e.id, out = [];
    let fuel = false, wet = _rainOn(x, y, z) > 0.2;
    let fires = 0;
    for (const t of _ticking.values()) if (t.kind === 'fire') fires++;
    for (const [dx, dy, dz] of NEIGHBOURS_6) {
        const nx = x + dx, ny = y + dy, nz = z + dz, nid = worldState.getBlock(nx, ny, nz);
        if (nid === 0) continue;
        const nd = _blockReg.get(nid);
        if (nd.fluid) { wet = true; continue; }
        if (!(nd.flammable > 0)) continue;
        fuel = true;
        // Flames go up more readily than down.
        if (Math.random() >= nd.flammable / 100 * (dy > 0 ? 0.5 : dy < 0 ? 0.15 : 0.3)) continue;
        if (nd.use?.ignite) {                                  // a bomb: its fuse is lit
            const lit = _blockReg.getByName(nd.use.ignite);
            if (lit) out.push(nx, ny, nz, lit.id);
            continue;
        }
        // It burns: fire where it was — and its other half goes with it (a door).
        if (nd.interactType === 'chest') continue;
        if (nd.twin) out.push(nx + nd.twin[0], ny + nd.twin[1], nz + nd.twin[2], 0);
        out.push(nx, ny, nz, fires + out.length / 4 < FIRE_MOST ? fire : 0);
    }
    // Out: put out by water or rain, with nothing left to stand on, or burnt down.
    const stands = _holds(worldState.getBlock(x, y - 1, z));
    if (wet || (!stands && !fuel) || Math.random() < (fuel ? 0.05 : 0.28)) out.push(x, y, z, 0);
    if (out.length) _worldSet(out);
}

/** A sapling's time has come: a tree where it stood, if there is room for one. */
function _grow(e) {
    const def = _blockReg.get(e.id);
    const tree = treeBlocks(def.grows ?? '', _blockReg, (Math.imul(e.x, 73856093) ^ Math.imul(e.z, 19349663) ^ Math.imul(e.y, 83492791)) >>> 0);
    if (!tree || !_holds(worldState.getBlock(e.x, e.y - 1, e.z))) return;
    const leafy = (id) => id === 0 || _blockReg.get(id).leaves || _blockReg.get(id).wash;
    const out = [];
    for (let i = 0; i + 4 < tree.length; i += 5) {
        const x = e.x + tree[i], y = e.y + tree[i + 1], z = e.z + tree[i + 2], id = tree[i + 3], rule = tree[i + 4];
        const there = worldState.getBlock(x, y, z), self = x === e.x && y === e.y && z === e.z;
        if (rule === TREE_INTO_AIR) { if (there === 0) out.push(x, y, z, id); continue; }
        // The trunk: through air and leaves. Anything else in its way, and the tree waits.
        if (!self && !leafy(there)) { if (tree[i] === 0 && tree[i + 2] === 0) return; continue; }
        out.push(x, y, z, id);
    }
    if (out.length) _worldSet(out);
}

/** A bomb goes off at (x, y, z), in the game that runs it. */
function _explode(x, y, z, r = BLAST_RADIUS) {
    const out = [x, y, z, 0], chain = [], lost = [];
    const R = Math.ceil(r);
    for (let dx = -R; dx <= R; dx++) for (let dy = -R; dy <= R; dy++) for (let dz = -R; dz <= R; dz++) {
        if (!dx && !dy && !dz) continue;
        const px = x + dx, py = y + dy, pz = z + dz;
        // A ragged ball: the same one every time for one place.
        const rag = ((Math.imul(px, 374761393) ^ Math.imul(py, 668265263) ^ Math.imul(pz, 2147483647)) >>> 0) / 4294967296;
        if (Math.hypot(dx, dy, dz) > r - rag * 0.9) continue;
        const id = worldState.getBlock(px, py, pz);
        if (id === 0) continue;
        const def = _blockReg.get(id);
        if (def.fluid || def.name === 'BEDROCK' || def.tick === 'bomb') continue;
        if (def.use?.ignite) { chain.push(px, py, pz, def.use.ignite); continue; }      // another bomb: it goes off next
        if (def.interactType === 'chest') _chestBroken(px, py, pz);
        out.push(px, py, pz, 0);
        if (Math.random() < 0.25) lost.push(def, px, py, pz);
    }
    _worldSet(out);
    for (let i = 0; i < chain.length; i += 4) {
        const lit = _blockReg.getByName(chain[i + 3]);
        if (!lit) continue;
        _nextFuse = 0.25 + Math.random() * 0.45;
        _worldSet([chain[i], chain[i + 1], chain[i + 2], lit.id]);
        _nextFuse = 0;
    }
    // What stood on what is gone comes down; a few of the blocks are left lying.
    for (let i = 0; i < out.length; i += 4) _breakUnsupported(out[i], out[i + 1], out[i + 2], true);
    if (_gameMode !== 'CREATIVE') for (let i = 0; i < lost.length; i += 4) _dropItems(lost[i], { x: lost[i + 1] + 0.5, y: lost[i + 2] + 0.5, z: lost[i + 3] + 0.5 });
    // The mobs caught in it (a blow on one another game runs goes to that game).
    const c = { x: x + 0.5, y: y + 0.5, z: z + 0.5 };
    for (const m of [...(_entities?._mobs.values() ?? [])]) {
        const d = Math.hypot(m.pos.x - c.x, m.pos.y + 0.6 - c.y, m.pos.z - c.z);
        if (d < r * 2) _entities.hitMob(m, 4 + 46 * (1 - d / (r * 2)) ** 1.5, c);
    }
    if (_sessionUp() && !_mp.alone) _mp.all({ t: 'boom', x, y, z, r });
    _boom(c.x, c.y, c.z, r);
}

/** A blast at (x, y, z), as every game has it: the noise, the dust, and what it does to this player. */
function _boom(x, y, z, r) {
    if (!worldState || ![x, y, z, r].every(Number.isFinite) || r > 16) return;
    const p = me.position, d = Math.hypot(p.x - x, p.y + 0.9 - y, p.z - z);
    // No recording of it: the weather's own thunder, made as it happens, for a strike this far off.
    if (!sound.play('explosion', { at: { x, y, z }, reach: 120 })) _atmos?.audio?.thunder(Math.max(4, d));
    const dl = _lightAt(x, y + 1, z);
    // The ground it throws up: the first block under the middle (what is left of it).
    let dust = [0.44, 0.38, 0.3];
    for (let dy = 0; dy < r + 3; dy++) {
        const id = worldState.getBlock(Math.floor(x), Math.floor(y - dy), Math.floor(z));
        const def = id ? _blockReg.get(id) : null;
        if (def && !def.fluid && !def.transparent) { dust = def.topColor ?? def.color ?? dust; break; }
    }
    // Fire, sparks, smoke, dust (Explosions.js), and pieces of what was there.
    _explosions?.blast(x, y, z, r, dl, dust);
    for (let k = 0; k < 7; k++) {
        const g = 0.2 + Math.random() * 0.25;
        _particles?.burst(x + (Math.random() - 0.5) * r, y + (Math.random() - 0.5) * r, z + (Math.random() - 0.5) * r, [g * dl * 1.2, g * dl * 1.1, g * dl]);
    }
    const reach = r * 2.2;
    if (d >= reach || _isDead || _spawnPending) return;
    const k = 1 - d / reach;
    _applyDamage(70 * k ** 1.5);
    if (_physics && _gameMode === 'SURVIVAL' && !_isDead) {
        const h = Math.hypot(p.x - x, p.z - z) || 1;
        _physics.vel.x += (p.x - x) / h * 11 * k; _physics.vel.z += (p.z - z) / h * 11 * k;
        _physics.vel.y = Math.max(_physics.vel.y, 7 * k);
    }
}

/** Fire hurts whoever stands in it. */
function _burn(dt) {
    if (_gameMode !== 'SURVIVAL' || !worldState) { _burnT = 0; return; }
    const p = me.position, fx = Math.floor(p.x), fz = Math.floor(p.z);
    const tick = (y) => _blockReg.get(worldState.getBlock(fx, Math.floor(y), fz)).tick;
    const hot = (k) => k === 'fire' || k === 'campfire';
    if (!hot(tick(p.y + 0.2)) && !hot(tick(p.y - 0.1)) && tick(p.y + 1) !== 'fire') { _burnT = 0.35; return; }
    _burnT += dt;
    if (_burnT >= 0.5) { _burnT = 0; _applyDamage(5); }
}

// ── Sitting, and lying down ──────────────────────────────────────────────────
// A chair, a stool or a sofa is sat in, and a bed lain in, for real: the player
// is put there — on the seat, facing the way the chair does; on their back,
// their head on the pillow — and stays there, whatever the movement keys say,
// until they get up (Shift, or jump) or what they are on is taken away. They
// can look about meanwhile, and the others see them sitting or lying there
// (Players.js). (A bed used to pass the night with the player standing beside
// it, and a chair did nothing at all.)
//
// A bed is also where dying brings a player back to, from the moment they lie
// in it. And it is slept in, at any hour: once everybody in the world is lying
// in one, the clock cuts forward an hour every few seconds — the world going
// on meanwhile as it would have (_cut) — resting them, until sunrise or
// sunset wakes them, or they get up. The clock is the host's, so the host's
// game counts who is in bed (`_sleepers`: a guest says when it lies down and
// when it gets up) and says when it cuts forward (`cut`). A chair rests a
// sitter a little, a sofa more (_restRegen).

const SIT_HIP = 12.6 / 16;      // blocks from a sitter's feet (the model's root) up to the seat (PlayerModel's sitting pose)
const SIT_EYE = 1.53;           // … and up to their eyes
const LIE_BACK = 2.5 / 16;      // a body lying on its back is this far above what it lies on
const LIE_EYE = 1.59;           // the eyes, along the body from the feet
// Sleep (_sleepTick, _shutEyes, _cut): with everyone in bed, every SLEEP_STEP
// seconds or so (up to SLEEP_STEP_JITTER more) the eyes shut, over SLEEP_SHUT
// seconds, and once they are shut the clock cuts forward between
// SLEEP_HOURS_MIN and SLEEP_HOURS_MAX hours, as it falls; then they open.
// Sunrise or sunset (SLEEP_EDGES) wakes them, once they have slept
// SLEEP_LEAST. Each hour slept: SLEEP_ENERGY energy, SLEEP_HEAL health
// (SLEEP_HEAL_FED with hunger at SLEEP_FED or more), and SLEEP_HUNGER hunger
// gone. (SLEEP_SHUT is a little longer than the screen takes to go dark:
// #sleepFade.shut in game.css.)
const SLEEP_STEP = 1.1, SLEEP_STEP_JITTER = 0.6, SLEEP_SHUT = 0.45;
const SLEEP_HOURS_MIN = 0.75, SLEEP_HOURS_MAX = 1.75, SLEEP_LEAST = 1, SLEEP_EDGES = [6, 18];
const SLEEP_ENERGY = 12, SLEEP_HEAL = 1.5, SLEEP_HEAL_FED = 6, SLEEP_FED = 60, SLEEP_HUNGER = 1.5;
// Sitting (_restRegen), a second: a chair's energy; a sofa's, and its health for its first SOFA_HEAL_TIME seconds.
const CHAIR_ENERGY = 0.05, SOFA_ENERGY = 0.1, SOFA_HEAL = 0.6, SOFA_HEAL_TIME = 8;
// What a cut brings forward at most (_fastForward): steps of water; seconds of the mobs' lives.
const WATER_FAST = 600;
let _rest = null;               // { kind: 'sit' | 'lie', x, y, z, id, root, bodyYaw, eye, head: [hx, hz], since | slept }
let _restKeys = true;           // the keys that get up were down as this began: they count once they have come up
let _sleepT = 0;                // the host: how long since everyone was in bed, or since the clock last cut forward
let _sleepNext = SLEEP_STEP;    // … and how long until it next does
let _shut = null;               // a cut on its way (every game): { hours, at, t } — the eyes are shutting, and t seconds on it is made

function _sitDown(def, hit) {
    if (_rest || _gameMode === 'SPECTATOR' || _isDead || !def.seat) return;
    const f = def.facing ? FACING_DIR[def.facing] : null;
    const root = { x: hit.x + 0.5, y: hit.y + def.seat / 16 - SIT_HIP, z: hit.z + 0.5 };
    // A chair is sat in facing the way it does; a stool whichever way the sitter was.
    if (f) yaw = Math.atan2(-f[0], -f[1]);
    _rest = {
        kind: 'sit', x: hit.x, y: hit.y, z: hit.z, id: hit.blockId, root, since: 0,
        bodyYaw: f ? Math.atan2(f[0], f[1]) : yaw + Math.PI,
        eye: { x: root.x, y: root.y + SIT_EYE, z: root.z }, head: null,
    };
    _beginRest();
    _notice('Press Shift to get up');
}

function _lieDown(def, hit) {
    if (_rest || _gameMode === 'SPECTATOR' || _isDead || !def.lie) return;
    const H = FACING_DIR[def.facing ?? 'east'];
    // The foot of the bed, whichever half was used.
    const head = def.shape?.part === 'head', t = def.twin ?? [0, 0, 0];
    const fx = head ? hit.x + t[0] : hit.x, fz = head ? hit.z + t[2] : hit.z;
    const root = { x: fx + 0.5 - 0.45 * H[0], y: hit.y + def.lie / 16 + LIE_BACK, z: fz + 0.5 - 0.45 * H[1] };
    _bedSpawn = { x: fx, y: hit.y, z: fz };
    // On their back, looking up, their feet the way they would look down.
    yaw = Math.atan2(H[0], H[1]);
    pitch = 0.9;
    _rest = {
        kind: 'lie', x: fx, y: hit.y, z: fz, id: worldState.getBlock(fx, hit.y, fz), root,
        bodyYaw: Math.atan2(H[0], H[1]),
        eye: { x: root.x + H[0] * LIE_EYE, y: root.y + 0.22, z: root.z + H[1] * LIE_EYE }, head: H,
    };
    _rest.slept = 0;                // hours slept, as the clock has cut forward (_cut)
    _beginRest();
    _notice('Sleeping… Press Shift to get up');
    window.dispatchEvent(new CustomEvent('ww_drowsy', { detail: { on: true } }));
    if (_guest && _sessionUp()) _sayTo(_mp, _mp.hostId, { t: 'sleep' });
    else _sleeper(_myId());
}

function _beginRest() {
    _restKeys = true;
    _physics.vel.x = _physics.vel.y = _physics.vel.z = 0;
    me.position.x = _rest.root.x; me.position.y = _rest.root.y; me.position.z = _rest.root.z;
    _camDist = 0;
}

/**
 * Get up: stand beside what was sat or lain on, on the floor it stands on —
 * in front of a chair first, at the side of a bed — or, with no room anywhere
 * round it, on top of it.
 */
function _getUp() {
    const r = _rest;
    if (!r) return;
    _rest = null;
    window.dispatchEvent(new CustomEvent('ww_drowsy', { detail: { on: false } }));
    if (r.kind === 'lie') {
        if (_guest && _sessionUp()) _sayTo(_mp, _mp.hostId, { t: 'wake' });
        else _sleepers.delete(_myId());
    }
    let ways;
    if (r.kind === 'sit') {
        // The way the sitter faces (the model faces +z, turned by bodyYaw), then to either side, then behind.
        const front = facingOf(Math.sin(r.bodyYaw), Math.cos(r.bodyYaw));
        ways = [front, LEFT_OF[front], OPPOSITE[LEFT_OF[front]], OPPOSITE[front]].map(f => [r.x + FACING_DIR[f][0], r.z + FACING_DIR[f][1]]);
    } else {
        const H = r.head, L = [H[1], -H[0]];
        ways = [];
        for (const k of [0, 1]) for (const s of [1, -1]) ways.push([r.x + H[0] * k + L[0] * s, r.z + H[1] * k + L[1] * s]);
        ways.push([r.x - H[0], r.z - H[1]], [r.x + 2 * H[0], r.z + 2 * H[1]]);
    }
    for (const [bx, bz] of ways) {
        for (const dy of [0, 1, -1]) {
            const y = r.y + dy;
            if (_holds(worldState.getBlock(bx, y - 1, bz)) && _physics.fits(bx + 0.5, y, bz + 0.5)) {
                me.position.x = bx + 0.5; me.position.y = y; me.position.z = bz + 0.5;
                return;
            }
        }
    }
    me.position.x = r.x + 0.5; me.position.y = r.y + 1; me.position.z = r.z + 0.5;
}

/** Each frame while sitting or lying: stay put, and get up when asked — or when what is under them has gone. */
function _restTick(input) {
    const r = _rest;
    me.position.x = r.root.x; me.position.y = r.root.y; me.position.z = r.root.z;
    _physics.vel.x = _physics.vel.y = _physics.vel.z = 0;
    _physics.onGround = true;
    const wants = input.sneak || input.jump;
    if (!wants) _restKeys = false;
    if ((wants && !_restKeys) || worldState.getBlock(r.x, r.y, r.z) !== r.id || _gameMode === 'SPECTATOR') _getUp();
}

/** The host's: a player has lain down. */
function _sleeper(id) {
    if (_guest) return;
    _sleepers.set(id, performance.now());
    if (!_sessionUp() || _mp.alone) return;
    const all = [_myId(), ..._mp.players.keys()];
    const asleep = all.filter(p => _inBed(p)).length;
    if (asleep < all.length) _announce(`${id === _myId() ? _myLabel() : _labelOf(id)} is in bed (${asleep} of ${all.length}).`);
}
const _inBed = (id) => (id === _myId() ? _rest?.kind === 'lie' : _sleepers.has(id));

/**
 * Every frame, every game: a cut on its way is made once the eyes are shut.
 * And the host's: once everybody in the world is lying in bed, every
 * SLEEP_STEP seconds or so the eyes shut and the clock cuts forward an hour or
 * so — any time of day or night — and the world with it (_shutEyes, _cut). A
 * cut that comes to sunrise or sunset stops there, if it would wake the
 * sleepers (they have slept an hour).
 */
function _sleepTick(dt) {
    if (_shut && (_shut.t -= dt) <= 0) {
        const s = _shut;
        _shut = null;
        _cut(s.hours, s.at);
    }
    if (_guest) return;
    // Everybody means this player too: while they are up, there is nothing to count.
    if (_rest?.kind !== 'lie') { _sleepT = 0; return; }
    const all = [_myId(), ...(_sessionUp() ? _mp.players.keys() : [])];
    if (!all.every(_inBed)) { _sleepT = 0; return; }
    if (_shut || (_sleepT += dt) < _sleepNext) return;
    _sleepT = 0;
    _sleepNext = SLEEP_STEP + Math.random() * SLEEP_STEP_JITTER;
    let hours = SLEEP_HOURS_MIN + Math.random() * (SLEEP_HOURS_MAX - SLEEP_HOURS_MIN);
    const h = _atmos?.day.hours ?? 12, slept = _rest.slept ?? 0;
    if (_atmos?.day.running !== false) {
        for (const edge of SLEEP_EDGES) {
            const to = ((edge - h) % 24 + 24) % 24;
            if (to > 1e-6 && to <= hours && slept + to >= SLEEP_LEAST) hours = to;
        }
    }
    const at = ((h + (_atmos?.day.running !== false ? hours : 0)) % 24 + 24) % 24;
    if (_sessionUp() && !_mp.alone) _mp.all({ t: 'cut', h: hours, at });
    _shutEyes(hours, at);
}

/**
 * The clock is about to cut forward `hours`, to `at` o'clock (every game: the
 * host's said so). The eyes shut, and once they are shut (SLEEP_SHUT) it does
 * (_sleepTick → _cut), so the jump is never seen. One still on its way is
 * made at once.
 */
function _shutEyes(hours, at) {
    if (_shut) _cut(_shut.hours, _shut.at);
    _shut = { hours, at, t: SLEEP_SHUT };
    window.dispatchEvent(new CustomEvent('ww_sleepShut'));
}

/**
 * The clock has cut forward `hours`, to `at` o'clock (every game: the host's
 * said so). Everything that goes on in time goes on as far as it would have
 * meanwhile (_fastForward) — the host's clock and weather with it — and
 * whoever is asleep here has slept those hours: rested, healed a little (more
 * on a full stomach), a little hungrier. Sunrise or sunset wakes them, once
 * they have slept an hour; with the clock stopped (Daylight Cycle off), half
 * a day does.
 */
function _cut(hours, at) {
    if (!worldState || !(hours > 0)) return;
    const seconds = hours * DAY_LENGTH / 24;
    if (!_guest) { _atmos?.skip(seconds); _mpAtmosT = 0; }
    else _atmos?.setHours(at);
    _fastForward(seconds);
    window.dispatchEvent(new CustomEvent('ww_sleepCut'));
    if (_rest?.kind !== 'lie') return;
    _rest.slept = (_rest.slept ?? 0) + hours;
    if (_gameMode === 'SURVIVAL') {
        me.energy = Math.min(100, me.energy + SLEEP_ENERGY * hours);
        me.health = Math.min(100, me.health + (me.hunger >= SLEEP_FED ? SLEEP_HEAL_FED : SLEEP_HEAL) * hours);
        me.hunger = Math.max(0, me.hunger - SLEEP_HUNGER * hours);
    }
    const running = _atmos?.day.running !== false;
    const edge = SLEEP_EDGES.some(e => Math.abs(((at - e) % 24 + 24 + 12) % 24 - 12) < 1e-3);
    if (_rest.slept >= SLEEP_LEAST && (running ? edge : _rest.slept >= 12)) {
        _getUp();
        _chatShow({ kind: 'sys', text: !running ? 'You wake up.' : at < 12 ? 'Morning: you wake with the sun.' : 'Evening: you wake as the sun goes down.' });
        return;
    }
    const hh = Math.floor(at), mm = Math.floor((at - hh) * 60);
    _notice(`Sleeping… ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}. Press Shift to get up`);
}

/**
 * `seconds` of the world's time pass at once (the clock cut forward while
 * players slept): the water runs on and settles, fires burn, saplings grow,
 * lit bombs go off, and the mobs live through it — wander, graze, appear —
 * as they would have with the player awake and waiting. Each in steps of the
 * length it is used to, up to a limit a cut: water to where it settles (or
 * WATER_FAST steps), the blocks that do something in time in half-second
 * steps, the mobs for at most MOB_FAST seconds of it (they are not drawn
 * meanwhile).
 */
function _fastForward(seconds) {
    _tickWater(0, Math.min(WATER_FAST, Math.ceil(seconds / 0.2)));
    if (_water) {                         // puddles dry meanwhile (each game its own: not told)
        const quiet = _mpApplying;
        _mpApplying = true;
        _water.dryFor(seconds);
        _mpApplying = quiet;
    }
    for (let t = 0; t < seconds; t += 0.5) _tickBlocks(Math.min(0.5, seconds - t));
    _entities?.fastForward(seconds, me.position, _inventory, _gameMode);
}

/** The chair or the sofa they sit on, each frame (Survival): a chair rests them a little; a sofa more, and heals them for the first moment. */
function _restRegen(dt) {
    const r = _rest;
    if (r?.kind !== 'sit') return;
    r.since = (r.since ?? 0) + dt;
    const sofa = _blockReg.get(r.id)?.model === 'sofa';
    me.energy = Math.min(100, me.energy + (sofa ? SOFA_ENERGY : CHAIR_ENERGY) * dt);
    if (sofa && r.since < SOFA_HEAL_TIME) me.health = Math.min(100, me.health + SOFA_HEAL * dt);
}

// ── The map ──────────────────────────────────────────────────────────────────
// main.js draws it; the land comes from here: a square of the world as the
// generator has it, sampled the way a far-terrain tile is (64 × 64, `step`
// blocks apart), by a worker. Nothing has to be loaded for it.

document.addEventListener('WorldJS_mapTile', (e) => {
    const { x0, z0, step } = e.data ?? {};
    if (!workerPool || ![x0, z0, step].every(Number.isFinite) || step < 1 || step > 64) return;
    workerPool.dispatch({ type: 'farTile', x0, z0, step, cells: 64, mergeWater: true }, (r) => {
        if (r?.type !== 'farTileBuilt') return;
        window.dispatchEvent(new CustomEvent('ww_mapTile', { detail: { x0, z0, step, positions: r.positions, colors: r.colors } }));
    }, [], 1.5);
});

/** Who is where, for the map. */
window.__wwMapInfo = () => (!worldState ? null : {
    x: me.position.x, z: me.position.z, yaw,
    others: _otherPos.map(o => ({ x: o.x, z: o.z, name: _labelOf(o.id) })),
    spawn: _worldSpawn ?? null, bed: _bedSpawn,
});

// ── Attack charge ─────────────────────────────────────────────────────────────

function _handleAttackCharge(dt, mobHit, hit, foe = null) {
    const held  = _inventory?.getHotbar(_hotbarSlot);
    const def   = held ? _itemReg?.getItem(held.itemId) : null;
    const speed = def?.attackChargeSpeed ?? 1.5;

    if (MOUSE.left && foe) {
        // Another player (PvP): the blow lands in their game, which takes what it does to them.
        if (_attackCharge >= 0.1) {
            const dmg = 1 + (def?.damage ?? 1) * (0.3 + _attackCharge * 0.7);
            _sounds?.swing();
            _swingArm();
            _strikePlayer(foe, dmg, false);
            _strikeHold = STRIKE_HOLD;
        }
        _attackCharge = 0;
    } else if (MOUSE.left && mobHit) {
        // Directly targeting a mob — attack it (that one, not whichever stands nearest it)
        if (_attackCharge >= 0.1) {
            const dmg = 1 + (def?.damage ?? 1) * (0.3 + _attackCharge * 0.7);
            const at = { x: mobHit.mob.pos.x, y: mobHit.mob.pos.y + 0.7, z: mobHit.mob.pos.z };
            _sounds?.swing();
            _swingArm();
            if ((_entities?.hitMob(mobHit.mob, dmg, me.position) ?? 0) > 0) { _sounds?.struck(at); _strikeHold = STRIKE_HOLD; }
        }
        _attackCharge = 0;
    } else if (MOUSE.left && !hit) {
        // Swinging at air — try nearby mobs with wider radius (those in plain sight)
        if (_attackCharge >= 0.1) {
            const dmg = 1 + (def?.damage ?? 1) * (0.3 + _attackCharge * 0.7);
            const at = { x: me.position.x + _camFwd.x * 2.5, y: me.position.y + 1, z: me.position.z + _camFwd.z * 2.5 };
            if (_attackCharge >= 0.5) _sounds?.swing();
            if (_hitMob(at, dmg, 3) > 0) { _sounds?.struck(at); _strikeHold = STRIKE_HOLD; }
        }
        _attackCharge = 0;
    } else {
        _attackCharge = Math.min(1, _attackCharge + dt * speed);
    }
}

// ── Food eating ───────────────────────────────────────────────────────────────

let _eatHold = false;            // the button that put food on a plate is still down: no eating till it is let go
function _handleEating(dt) {
    if (!MOUSE.right) _eatHold = false;
    const held = MOUSE.right && !_eatHold ? _inventory?.getHotbar(_hotbarSlot) : null;
    const itemDef = held ? _itemReg?.getItem(held.itemId) : null;
    // Don't eat if hunger is full and item provides no health
    const eating = itemDef?.type === 'food' && !(me.hunger >= 100 && !itemDef.healthRestore);
    _sounds?.eating(dt, eating);
    if (!eating) { _eatTimer = 0; return; }

    _eatTimer += dt;
    if (_eatTimer >= EAT_TIME) {
        _eatTimer = 0;
        me.hunger = Math.min(100, me.hunger + (itemDef.hungerRestore ?? 0));
        me.energy = Math.min(100, me.energy + (itemDef.energyRestore ?? 0));
        if (itemDef.healthRestore) me.health = Math.min(100, me.health + itemDef.healthRestore);
        // Creative food is free — gain the effects but don't consume the stack.
        if (_gameMode !== 'CREATIVE') {
            _inventory.removeItem(held.itemId, 1);
            window.dispatchEvent(new CustomEvent('ww_itemPickup'));
        }
    }
}

// ── Bow mechanics ─────────────────────────────────────────────────────────────

function _bowItemSelected() {
    const held = _inventory?.getHotbar(_hotbarSlot);
    return held && held.itemId === 'bow';
}

function _handleBowDraw(dt) {
    if (!_bowDrawing) return;
    _bowCharge = Math.min(1, _bowCharge + dt * 0.8);
}

function _fireBow() {
    if (!_inventory || !_entities) return;
    // Creative: arrows are free and not required. Survival: must have an arrow.
    if (_gameMode !== 'CREATIVE') {
        const arrowSource = _inventory.takeArrow();
        if (!arrowSource) return;
        window.dispatchEvent(new CustomEvent('ww_itemPickup'));
    }

    _sounds?.bowShoot();
    const speed    = 20 + _bowCharge * 30;
    const dmg      = 3 + _bowCharge * 9;
    const shootPos = { x: me.position.x + _camFwd.x * 0.5, y: me.position.y + 1.2, z: me.position.z + _camFwd.z * 0.5 };
    // For now: immediate raycast hit (no projectile physics yet). The arrow
    // stops in the first mob on its way, if nothing stands between; else in
    // the first block, where it still catches a mob right beside the spot —
    // one the archer can see, not one on the far side of the wall it struck.
    const flying = _entities.getClosestMobInRay(shootPos, _camFwd, 40);
    // Another player in the arrow's way, before any mob (PvP).
    const foe = _pvp ? _otherInRay(shootPos, _camFwd, 40) : null;
    if (foe && (!flying || foe.t < flying.t) && _clearSight(shootPos.x, shootPos.y, shootPos.z, _camFwd.x, _camFwd.y, _camFwd.z, foe.t)) {
        _sounds?.arrowHit({ x: foe.x, y: foe.y + 1, z: foe.z });
        _strikePlayer(foe, dmg, true);
        return;
    }
    if (flying && _clearSight(shootPos.x, shootPos.y, shootPos.z, _camFwd.x, _camFwd.y, _camFwd.z, flying.t)) {
        const at = { x: flying.mob.pos.x, y: flying.mob.pos.y + 0.7, z: flying.mob.pos.z };
        _sounds?.arrowHit(at);
        _entities.hitMob(flying.mob, dmg, me.position);
        return;
    }
    const arrowHit = raycast(worldState, _blockReg, shootPos, { x: _camFwd.x, y: _camFwd.y, z: _camFwd.z }, 40);
    if (arrowHit) {
        _sounds?.arrowHit({ x: arrowHit.x + 0.5, y: arrowHit.y + 0.5, z: arrowHit.z + 0.5 });
        _hitMob({ x: arrowHit.x + 0.5, y: arrowHit.y + 0.5, z: arrowHit.z + 0.5 }, dmg, 2);
    }
}

// ── Sight, and standing room ──────────────────────────────────────────────────

/** Is the point inside something that stops a blow or an arrow: any block one cannot walk through? */
function _pointBlocked(x, y, z) {
    const id = worldState.getBlock(Math.floor(x), Math.floor(y), Math.floor(z));
    // Air, water, a torch — unless smooth ground reaches into it from under or over.
    if (id === 0 || _blockReg.isNoCollision(id)) return _smooth ? _smooth.pointInRise(x, y, z) !== 0 : false;
    const sh = _shapes?.of(id);                                     // a slab, a fence: where its boxes are
    if (sh) return _shapes.pointIn(sh, worldState, x, y, z, true);
    return _smooth?.isMesh(id) ? _smooth.pointInMesh(x, y, z) : true;
}

/**
 * Whether the line from (x, y, z) along the unit vector (dx, dy, dz) is clear
 * of blocks for `dist` blocks. Against the ground as it is drawn, so a mob on
 * a smooth slope is not hidden by the voxel of the slope in front of it.
 */
function _clearSight(x, y, z, dx, dy, dz, dist) {
    for (let t = 0.1; t < dist - 0.05; t += 0.12) {
        if (_pointBlocked(x + dx * t, y + dy * t, z + dz * t)) return false;
    }
    return true;
}

// ── Players against players (PvP) ─────────────────────────────────────────────
// Where the world allows it (World Settings → PvP, or /pvp; the host's word, sent
// with its clock), a blow or an arrow that meets another player hurts them.
// The striker's game only says so: the blow lands in the game of whoever was
// struck ('pvp'), which is the one that has their health and their armor — and
// which does not take a blow from further off than a blow can come, nor any at
// all in a world where players cannot hurt each other.

let _pvp = true;                 // players can hurt each other here
let _hurtBy = null;              // { id, at }: the player who last struck this one (for saying who killed them)
const PVP_MELEE = 8, PVP_ARROW = 48;     // blocks: the furthest a blow, and an arrow, is believed to have come from
const PVP_MOST = 30;                     // the most one blow does

/** The other player the ray meets first, by their box: { id, t, x, y, z }, or null. */
function _otherInRay(origin, dir, max) {
    if (!_entities || !_otherPos.length) return null;
    let best = null, bestT = max;
    for (const o of _otherPos) {
        const t = _entities._rayAABB(origin, dir, o.x - PLAYER_HALF, o.y, o.z - PLAYER_HALF, o.x + PLAYER_HALF, o.y + PLAYER_TALL, o.z + PLAYER_HALF);
        if (t !== null && t < bestT) { bestT = t; best = o; }
    }
    return best ? { id: best.id, t: bestT, x: best.x, y: best.y, z: best.z } : null;
}

/** This player's blow (or arrow: `far`) has met another player. */
function _strikePlayer(foe, dmg, far) {
    if (!_mp || _mp.id === 0) return;
    _sounds?.struck({ x: foe.x, y: foe.y + 1, z: foe.z });
    _sayTo(_mp, foe.id, { t: 'pvp', dmg: Math.round(dmg * 10) / 10, far: far ? 1 : 0 });
}

/** Another player's blow has landed on this one. */
function _struckBy(from, d) {
    const o = _others?.map.get(from);
    if (!_pvp || !o || _isDead || !(d.dmg > 0) || !_physics) return;
    const dx = me.position.x - o.x, dz = me.position.z - o.z, dist = Math.hypot(dx, me.position.y - o.y, dz);
    if (dist > (d.far ? PVP_ARROW : PVP_MELEE)) return;
    _hurtBy = { id: from, at: performance.now() };
    _applyDamage(Math.min(PVP_MOST, d.dmg));
    // Knocked back, away from whoever struck (not by an arrow).
    if (!d.far && !_isDead && _gameMode === 'SURVIVAL') {
        const h = Math.hypot(dx, dz) || 1;
        _physics.vel.x += dx / h * 5; _physics.vel.z += dz / h * 5;
        if (_physics.onGround) _physics.vel.y = Math.max(_physics.vel.y, 4);
    }
}

/** Can the player see this mob: its middle, or else its head, from their eyes? */
function _seesMob(mob) {
    const ex = me.position.x, ey = _eyeY(), ez = me.position.z;
    const h = mob.def.height ?? 1.4;
    for (const f of [0.5, 0.9]) {
        const dx = mob.pos.x - ex, dy = mob.pos.y + h * f - ey, dz = mob.pos.z - ez;
        const d = Math.hypot(dx, dy, dz);
        if (d < 0.3 || _clearSight(ex, ey, ez, dx / d, dy / d, dz / d, d - (mob.def.width ?? 0.8) / 2)) return true;
    }
    return false;
}

/** Does the voxel (px, py, pz) cut into a body `half` wide each way and `h` tall, standing at (x, y, z)? */
function _boxInVoxel(px, py, pz, x, y, z, half, h) {
    const e = 0.02;      // touching is not inside
    return x + half > px + e && x - half < px + 1 - e && y + h > py + e && y < py + 1 - e &&
           z + half > pz + e && z - half < pz + 1 - e;
}

/** Is somebody standing where the voxel (px, py, pz) is: this player, another, or a mob? */
function _someoneIn(px, py, pz) {
    const p = me.position;
    if (_gameMode !== 'SPECTATOR' && _boxInVoxel(px, py, pz, p.x, p.y, p.z, PLAYER_HALF, PLAYER_TALL)) return true;
    for (const o of _otherPos) if (_boxInVoxel(px, py, pz, o.x, o.y, o.z, PLAYER_HALF, PLAYER_TALL)) return true;
    return _entities?.mobIn((x, y, z, half, h, along, yaw) => _bodyInVoxel(px, py, pz, x, y, z, half, h, along, yaw)) ?? false;
}

/**
 * The same for a body that is longer than it is wide — a cow, nose to tail:
 * `half` each side and `along` fore and aft of (x, z), facing `yaw` (+Z turned
 * about Y). Two rectangles overlap unless one of their four edge directions
 * separates them.
 */
function _bodyInVoxel(px, py, pz, x, y, z, half, h, along, yaw) {
    const e = 0.02;
    if (!(y + h > py + e && y < py + 1 - e)) return false;
    if (along <= half + 1e-6) return _boxInVoxel(px, py, pz, x, y, z, half, h);
    const s = Math.sin(yaw), c = Math.cos(yaw), as = Math.abs(s), ac = Math.abs(c);
    const dx = px + 0.5 - x, dz = pz + 0.5 - z, v = 0.5 - e;
    // The world's axes: the body's reach along each.
    if (Math.abs(dx) >= v + along * as + half * ac || Math.abs(dz) >= v + along * ac + half * as) return false;
    // The body's own: the voxel's reach along each.
    const reach = v * (as + ac);
    return Math.abs(dx * s + dz * c) < along + reach && Math.abs(dx * c - dz * s) < half + reach;
}
const PLAYER_HALF = PLAYER_HALF_W, PLAYER_TALL = PLAYER_HEIGHT;     // the player's box (PlayerPhysics.js)
const STRIKE_HOLD = 0.4;                        // seconds after a blow on a mob before a block can be mined
let _strikeHold = 0;

// ── Survival tick ─────────────────────────────────────────────────────────────

function _survivalTick(dt) {
    // Hunger / energy drain
    me.hunger = Math.max(0, me.hunger - 0.025 * dt);
    me.energy = Math.max(0, me.energy - 0.015 * dt);
    if (_physics?.vel && Math.abs(_physics.vel.x) + Math.abs(_physics.vel.z) > 6) {
        me.energy = Math.max(0, me.energy - 0.04 * dt);
    }

    // Passive regen when well-fed
    if (me.hunger > 80 && me.health < 100) me.health = Math.min(100, me.health + 0.2 * dt);

    // Starvation damage (never kills, bottoms at 1)
    if (me.hunger <= 0 && me.health > 1) me.health = Math.max(1, me.health - 1 * dt);

    if (me.health <= 0 && !_isDead) _handleDeath();
}

// Returns a break target for the block the player's head is inside, but only when
// it's actually mineable (solid, opaque, non-liquid). Leaves (transparent) and
// water (liquid) are excluded, so mining falls back to the normal raycast there.
function _mineableHeadBlock() {
    if (!worldState || _gameMode === 'SPECTATOR') return null;
    const hx = Math.floor(me.position.x);
    const hy = Math.floor(me.position.y + CAMERA_HEIGHT);
    const hz = Math.floor(me.position.z);
    const id = worldState.getBlock(hx, hy, hz);
    if (id <= 0) return null;
    if (_blockReg.isTransparent(id) || _blockReg.isLiquid(id)) return null;
    if (!_headInside(id)) return null;
    return { x: hx, y: hy, z: hz, blockId: id, face: { x: 0, y: 1, z: 0 } };
}

// ── Suffocation ───────────────────────────────────────────────────────────────

// How dark the block is drawn over the screen when the camera is inside it
// (#suffocateOverlay): enough that the HUD over it reads clearly, and that it
// is plainly the inside of a block, not a wall of texture in the face.
const SUFFOCATE_DARK = 0.7;
let _overlayFor = -1;   // the block the overlay is drawn for (-1: none: hidden)

function _checkSuffocation(dt) {
    // Spectators pass through blocks — never show the overlay or take damage.
    if (_gameMode === 'SPECTATOR') {
        _suffocateTimer = 0;
        _showInsideBlock(0);
        return;
    }

    // Hurt: the head inside an opaque block.
    const hx = me.position.x, hy = me.position.y + CAMERA_HEIGHT, hz = me.position.z;
    if (_opaqueAt(hx, hy, hz) && _gameMode === 'SURVIVAL') {
        _suffocateTimer += dt;
        if (_suffocateTimer >= 1.0) {
            _applyDamage(2);
            _suffocateTimer -= 1.0;
        }
    } else _suffocateTimer = 0;

    // Seen: the camera inside one — the eyes in first person; behind or in
    // front, where the camera is (it keeps out of blocks: only with the head in
    // one is it in one). It went by the head in every view, so a view from
    // behind that saw the world was covered over.
    const c = camera.position;
    _showInsideBlock(_opaqueAt(c.x, c.y, c.z) ? worldState.getBlock(Math.floor(c.x), Math.floor(c.y), Math.floor(c.z)) : 0);
}

/** The id of the opaque block whose drawn shape the point is inside, or 0. */
function _opaqueAt(x, y, z) {
    const id = worldState?.getBlock(Math.floor(x), Math.floor(y), Math.floor(z)) ?? 0;
    if (id <= 0 || _blockReg?.isTransparent(id) || _blockReg?.isLiquid(id)) return 0;
    return _pointInside(id, x, y, z) ? id : 0;
}

/** Show the inside of block `id` over the screen (#suffocateOverlay), dark; 0 hides it. */
function _showInsideBlock(id) {
    if (id === _overlayFor || (id === 0 && _overlayFor < 0)) return;
    const el = document.getElementById('suffocateOverlay');
    if (!el) return;
    if (id === 0) { el.classList.add('hidden'); _overlayFor = -1; return; }
    const layer = _faceMap[id]?.side ?? _faceMap[id]?.top;
    const path  = layer != null ? _texLayers[layer] : null;
    const dark  = `linear-gradient(rgba(0, 0, 0, ${SUFFOCATE_DARK}), rgba(0, 0, 0, ${SUFFOCATE_DARK}))`;
    el.style.backgroundImage = path ? `${dark}, url('${path}')` : `${dark}, linear-gradient(${_blockColorCss(id)}, ${_blockColorCss(id)})`;
    el.classList.remove('hidden');
    _overlayFor = id;
}

// In a smooth world the head can be in a Mesh block's voxel yet above its
// sloped surface — only count it when the eye point is inside the shape.
function _headInside(id) { return _pointInside(id, me.position.x, me.position.y + CAMERA_HEIGHT, me.position.z); }
function _pointInside(id, x, y, z) {
    if (!_smooth?.isMesh(id)) return true;
    return _smooth.pointInMesh(x, y, z);
}

// CSS rgb() string for a block's base colour (fallback when no texture exists).
function _blockColorCss(id) {
    const def = _blockReg.get(id);
    const [r, g, b] = def?.color ?? [0.1, 0.1, 0.1];
    return `rgb(${(r*255)|0},${(g*255)|0},${(b*255)|0})`;
}

// ── Damage + death ────────────────────────────────────────────────────────────

function _applyDamage(amount) {
    if (_isDead || _gameMode === 'CREATIVE' || _gameMode === 'SPECTATOR') return;
    const prot = (_inventory?.totalProtection ?? 0) / 100;
    const actual = Math.max(0, amount * (1 - prot));
    me.health = Math.max(0, me.health - actual);
    if (actual > 0.5) _sounds?.hurt(actual, _skin?.sex === 1);
    _damageFade = Math.min(1, _damageFade + actual / 20);
    if (me.health <= 0) _handleDeath();
    window.dispatchEvent(new CustomEvent('ww_damage', { detail: { amount: actual } }));
}

// ── Initial-load gate ───────────────────────────────────────────────────────
// Reports meshing progress around the player during the loading screen. "Ready"
// means the player's own chunk is rendered and at least 75% of the nearby chunks
// have meshed, so the world is presentable.
let _loadGateDone = false;

function _reportLoadGate() {
    const pcx = Math.floor(me.position.x) >> CHUNK_SHIFT;
    const pcz = Math.floor(me.position.z) >> CHUNK_SHIFT;
    const R   = Math.min(_renderDist, 4);

    let total = 0, meshed = 0;
    for (let dx = -R; dx <= R; dx++) {
        for (let dz = -R; dz <= R; dz++) {
            if (dx * dx + dz * dz > R * R + R) continue;   // roughly circular
            total++;
            if (worldState.getChunk(pcx + dx, pcz + dz)?.meshed) meshed++;
        }
    }

    const centerReady = !!worldState.getChunk(pcx, pcz)?.meshed;
    const progress    = total ? meshed / total : 0;
    const ready       = !_spawnPending && centerReady && progress >= 0.75;

    window.dispatchEvent(new CustomEvent('ww_loadProgress', { detail: { progress, ready } }));
    if (ready) _loadGateDone = true;
}

// ── Ground spawn ────────────────────────────────────────────────────────────

/**
 * The world's spawn: where its players start, and where dying brings them
 * back to. The nearest good land to where the world begins — the current
 * generator has real oceans, and the search for open ground that follows
 * (_tryGroundSpawn) only looks a couple of dozen blocks around. From the seed
 * alone, so it is the same place in every session and for every player.
 *
 * (It used to be known only in the session that had set a new player down
 * there: `_worldSpawn` was filled in by that first landing and not kept. In a
 * world loaded from a save nobody lands, so it was empty — and dying sent the
 * player to (0, 0), wherever that is: often the sea.)
 */
function _worldHome() {
    return _home ??= _goodLandNear(0, 0);
}
/** The nearest land fit to stand a new player on near (x, z), as the seed has it (worlds of the old generator: the place itself). */
function _goodLandNear(x, z) {
    x = Math.floor(x) || 0; z = Math.floor(z) || 0;
    if (_worldGen < 2 || !worldState) return { x, z };
    // worldGen 2: frozen (legacy/v2/). The biomes the world's version has, each at its place (biomesOf).
    const defs = _gamepack?.biomes ?? [];
    const set = _worldGen === 2 ? new BiomeSetV2(biomesOf(defs, 2)) : new BiomeSet(defs, _worldGen);
    return new (_worldGen === 2 ? GeographyV2 : Geography)(worldState.seed, set, normaliseFlat(_homeFlat)).findSpawn(x, z);
}
let _homeFlat = null;             // the world's Flat settings, which the search needs
let _home = null;                 // the world's spawn, once it has been asked for

// Park the player above the spawn column and resolve a ground position once the
// terrain there has generated. Used on first spawn and on respawn so the player
// never appears in the air, in water, or buried in a hill.
// `home`: this is the world's spawn (not a place beside another player), so
// where the player lands is theirs to come back to.
function _beginGroundSpawn(x, z, home = true) {
    _spawnXZ      = { x, z };
    _spawnHome    = home;
    _spawnPending = true;
    _spawnStart   = performance.now();
    me.position   = { x: x + 0.5, y: SEA_LEVEL + 96, z: z + 0.5 };
    if (_physics?.vel) _physics.vel = { x: 0, y: 0, z: 0 };
}

// Y of the topmost solid (opaque, non-liquid) block in a generated column, or null.
function _columnGround(wx, wz) {
    const chunk = worldState.getChunk(wx >> CHUNK_SHIFT, wz >> CHUNK_SHIFT);
    if (!chunk?.generated) return null;
    for (let y = WORLD_MAX_Y; y > WORLD_MIN_Y; y--) {
        const id = worldState.getBlock(wx, y, wz);
        if (id !== 0 && _blockReg.isSolid(id)) return y;
    }
    return null;
}

function _tryGroundSpawn() {
    const sx = Math.floor(_spawnXZ.x);
    const sz = Math.floor(_spawnXZ.z);

    // Search outward in rings for the nearest column whose surface is open to the
    // sky (air directly above) — this skips ocean (water above seabed) and trees
    // (leaves above the trunk).
    const R = 24;
    for (let r = 0; r <= R; r++) {
        for (let dx = -r; dx <= r; dx++) {
            for (let dz = -r; dz <= r; dz++) {
                if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;  // ring perimeter
                const wx = sx + dx, wz = sz + dz;
                const gy = _columnGround(wx, wz);
                if (gy === null) continue;
                if (worldState.getBlock(wx, gy + 1, wz) !== 0) continue;   // water/leaves above
                _finishGroundSpawn(wx + 0.5, gy + 1, wz + 0.5);
                return;
            }
        }
    }

    // Fallback: if nothing open turned up within a few seconds, drop onto whatever
    // ground exists at the spawn column (even if it's a shallow shore).
    if (performance.now() - _spawnStart > 6000) {
        const gy = _columnGround(sx, sz);
        if (gy !== null) _finishGroundSpawn(sx + 0.5, gy + 1, sz + 0.5);
    }
}

function _finishGroundSpawn(x, y, z) {
    _post?.resetAdaptation();
    me.position = { x, y, z };
    if (_physics?.vel) _physics.vel = { x: 0, y: 0, z: 0 };
    // The first landing at the world's spawn is the spot this player comes back
    // to (kept with their state: _savePlayerState).
    if (_spawnHome && !_worldSpawn) _worldSpawn = { x: Math.floor(x), z: Math.floor(z) };
    _spawnPending = false;
}

function _handleDeath() {
    if (_isDead) return;
    if (_rest) _getUp();
    _isDead = true;
    // The others are told, and by whom if another player's blow was the last thing that happened to them.
    const by = _hurtBy && performance.now() - _hurtBy.at < 6000 ? _hurtBy.id : 0;
    _hurtBy = null;
    if (_sessionUp() && !_mp.alone) {
        _mp.all({ t: 'died', by });
        _chatShow({ kind: 'sys', text: by ? `${_myLabel()} was slain by ${_labelOf(by)}.` : `${_myLabel()} died.` });
    }
    if (_entities) _entities.spawnDeathPack({ ...me.position }, _inventory);
    window.dispatchEvent(new CustomEvent('ww_playerDied'));
    window.dispatchEvent(new CustomEvent('ww_itemPickup'));   // inventory was emptied
}

window.addEventListener('ww_mobAttack', (e) => {
    _applyDamage(e.detail?.damage ?? 4);
});

function _setGameMode(mode) {
    if (!mode || !['SURVIVAL','CREATIVE','SPECTATOR'].includes(mode)) return;
    _gameMode = mode;
    if (_physics) { _physics.flying = false; _physics.vel = { x:0, y:0, z:0 }; }
    window.dispatchEvent(new CustomEvent('ww_gameModeChange', { detail: { gameMode: mode } }));
}
document.addEventListener('WorldJS_setGameMode', (e) => _setGameMode(e.data?.gameMode));

document.addEventListener('WorldJS_respawn', () => {
    if (!_isDead) return;
    _isDead      = false;
    _damageFade  = 0;
    me.health    = 100;
    me.hunger    = 80;
    me.energy    = 80;
    _physics.vel = { x: 0, y: 0, z: 0 };
    // Respawn on the ground at the world spawn point: the spot this player
    // first landed on there, or — never having landed there in a session that
    // kept it — the world's spawn itself.
    // In their bed, if they have one and it still stands (where its land is not
    // loaded just now, they are taken at their word).
    const bed = _bedSpawn;
    const made = bed && (!worldState.getChunk(bed.x >> CHUNK_SHIFT, bed.z >> CHUNK_SHIFT)?.generated || !!_blockReg.get(worldState.getBlock(bed.x, bed.y, bed.z)).use?.sleep);
    if (bed && !made) _bedSpawn = null;
    if (made) {
        _post?.resetAdaptation();
        me.position = { x: bed.x + 0.5, y: bed.y + 0.6, z: bed.z + 0.5 };
    } else {
        const home = _worldSpawn ?? _worldHome();
        _beginGroundSpawn(home.x, home.z);
    }
    if (_inventory) {
        _inventory.slots    = [];
        _inventory.hotbar   = new Array(10).fill(null);
        _inventory.offhand  = null;
        _inventory.equipment = { head:null,chest:null,legs:null,feet:null,ears:null,hands:null,arms:null,quiver:null };
        _inventory.quiverArrows = 0;
    }
    window.dispatchEvent(new CustomEvent('ww_respawned'));
    window.dispatchEvent(new CustomEvent('ww_itemPickup'));   // hotbar cleared
});

// ── HUD updates ───────────────────────────────────────────────────────────────

// ── HUD ───────────────────────────────────────────────────────────────────────
// _updateHUD runs once per frame, so it does no getElementById lookups and no
// innerHTML writes. Element handles are resolved once and every value is
// compared against the last one written — an unchanged HUD touches the DOM zero
// times, where the previous version rebuilt three <img> elements 60x a second.

const _hud = { ready: false, el: {}, last: {} };

function _hudInit() {
    const ids = [
        'playerCoords', 'playerInfo', 'playerHealthVal', 'playerHungerVal', 'playerEnergyVal',
        'playerHealthFill', 'playerHungerFill', 'playerEnergyFill',
        'playerProtection', 'playerArrows', 'attackChargeFill', 'mineProgressBar',
        'mineProgressFill', 'eatProgressBar', 'eatProgressFill', 'damageVignette', 'actionLines',
    ];
    for (const id of ids) _hud.el[id] = document.getElementById(id);
    _hud.last = {};
    _hud.ready = true;
}

/** Write `value` to the element only when it differs from the last write. */
function _hudText(id, value) {
    if (_hud.last[id] === value) return;
    _hud.last[id] = value;
    const el = _hud.el[id];
    if (el) el.textContent = value;
}

function _hudStyle(id, prop, value) {
    const k = id + '.' + prop;
    if (_hud.last[k] === value) return;
    _hud.last[k] = value;
    const el = _hud.el[id];
    if (el) el.style[prop] = value;
}

/** A status bar: its number and how full it is, out of 100. */
function _hudMeter(valId, fillId, value) {
    const v = Math.max(0, Math.min(100, Math.ceil(value)));
    if (_hud.last[valId] === v) return;
    _hud.last[valId] = v;
    if (_hud.el[valId]) _hud.el[valId].textContent = String(v);
    if (_hud.el[fillId]) _hud.el[fillId].style.width = v + '%';
}

function _hudClass(id, cls, on) {
    const k = id + '#' + cls;
    if (_hud.last[k] === on) return;
    _hud.last[k] = on;
    const el = _hud.el[id];
    if (el) el.classList.toggle(cls, on);
}

function _updateHUD() {
    if (!_hud.ready) _hudInit();

    // Player coordinates — top-right, shown in every game mode.
    _hudText('playerCoords',
        `X: ${Math.round(me.position.x)}  Y: ${Math.round(me.position.y)}  Z: ${Math.round(me.position.z)}`);

    // Game-mode gating: hide survival stats in Creative/Spectator
    const showStats = _gameMode === 'SURVIVAL';
    _hudClass('playerInfo', 'hidden', !showStats);

    if (showStats) {
        // A bar each, out of 100, and the number beside it.
        _hudMeter('playerHealthVal', 'playerHealthFill', me.health);
        _hudMeter('playerHungerVal', 'playerHungerFill', me.hunger);
        _hudMeter('playerEnergyVal', 'playerEnergyFill', me.energy);
    }

    const hasArmor = _inventory?.hasAnyArmor ?? false;
    _hudClass('playerProtection', 'hidden', !hasArmor);
    if (hasArmor) _hudText('playerProtection', `Protection: ${Math.round(_inventory.totalProtection)}%`);

    const hasQuiver = _inventory?.hasQuiver ?? false;
    _hudClass('playerArrows', 'hidden', !hasQuiver);
    if (hasQuiver) _hudText('playerArrows', `Arrows: ${_inventory.quiverArrows}`);

    // Attack charge bar
    _hudStyle('attackChargeFill', 'width', `${Math.round(_attackCharge * 100)}%`);

    // Mining progress bar — visible while breaking a block in survival
    const mining = _breakProgress > 0 && _breakTarget !== null && _gameMode !== 'CREATIVE';
    _hudStyle('mineProgressBar', 'display', mining ? 'block' : 'none');
    _hudStyle('mineProgressFill', 'width', `${Math.round(_breakProgress * 100)}%`);

    // Eating progress bar — visible while consuming food
    _hudStyle('eatProgressBar', 'display', _eatTimer > 0 ? 'block' : 'none');
    _hudStyle('eatProgressFill', 'width', `${Math.round((_eatTimer / EAT_TIME) * 100)}%`);

    // Damage vignette
    _hudStyle('damageVignette', 'opacity', _damageFade.toFixed(3));

    // Action lines: flash when freshly damaged
    _hudClass('actionLines', 'flash', _damageFade > 0.7);
}

// ── Camera + view ─────────────────────────────────────────────────────────────

// ── The view: first person, or the player seen from outside ──────────────────
//
// _camMode 0 is the player's own eyes. 1 is over the right shoulder from
// behind, 2 from in front, looking back (F5 or V, or a controller's right
// stick pressed in). What the player does is the same in all three: blocks are
// aimed at, mined and placed from the eyes, along the look. So in the shoulder
// view the camera is turned to look at the very point the eyes are aimed at
// (`_aimDist` along the look), and the crosshair lies on the block that will
// be hit, though the camera is half a block to one side.
//
// The camera never goes through the ground: the line from the head out to
// where it would be is walked, and the camera stops short of the first thing
// in the way. It comes in at once and goes back out slowly, so passing a tree
// does not make it lurch.
const CAM_BACK = 4.2, CAM_SIDE = 0.6, CAM_UP = 0.4;   // blocks: how far out, to the right and up it sits
const CAM_CLEAR = 0.3;      // blocks kept between the camera and what stopped it
const CAM_HEAD = 0.9;       // nearer the head than this, the body is not drawn (the camera would be inside it)
const AIM_FAR = 24;         // blocks: where the camera aims when nothing is aimed at
let _camMode = 0;
let _camDist = 0;           // how far out the camera is now, of CAM_BACK
let _aimDist = AIM_FAR;
const _camAim = new THREE.Vector3();

function _cycleCamera() {
    if (_gameMode === 'SPECTATOR') return;
    _camMode = (_camMode + 1) % 3;
    window.dispatchEvent(new CustomEvent('ww_cameraMode', { detail: { mode: _camMode } }));
}
window.addEventListener('ww_toggleCamera', _cycleCamera);

/**
 * How far along (dx, dy, dz) — a unit vector — from the eye the way is clear,
 * up to `max`. Clear for a camera, not for a point: there has to be room
 * either side of the line and above and below it (`CAM_ROOM`), or a wall the
 * camera only just misses would fill half the screen.
 */
const CAM_ROOM = 0.38;
function _clearAlong(ex, ey, ez, dx, dy, dz, max) {
    const rx = Math.cos(yaw) * CAM_ROOM, rz = -Math.sin(yaw) * CAM_ROOM;
    for (let t = 0.2; t <= max; t += 0.2) {
        const x = ex + dx * t, y = ey + dy * t, z = ez + dz * t;
        // Close to the head there is only the line: the player's own cover
        // (a wall beside them, a low roof) is not in the camera's way yet.
        const room = t > 1.2;
        if (_pointInRock(x, y, z) || (room && (_pointInRock(x + rx, y, z + rz) || _pointInRock(x - rx, y, z - rz) ||
                                               _pointInRock(x, y + CAM_ROOM, z) || _pointInRock(x, y - CAM_ROOM, z)))) {
            return Math.max(0, t - CAM_CLEAR);
        }
    }
    return max;
}

/** The player's body: where they are, what they are doing, and whether it is drawn at all. */
function _updatePlayerModel(dt) {
    if (!_playerModel || !_physics) return;
    const p = me.position, ghost = _gameMode === 'SPECTATOR';
    // (`_camDist` is how far out the camera is, of CAM_BACK; CAM_HEAD is in blocks.)
    const outside = _camMode !== 0 && !ghost && _camDist * CAM_BACK > CAM_HEAD;
    _playerModel.show(outside, !ghost && !!_shadows?.enabled);
    _playerModel.update(dt, {
        x: p.x, y: p.y, z: p.z, yaw, pitch,
        speed: Math.hypot(_physics.vel.x, _physics.vel.z),
        onGround: _physics.onGround, inWater: _physics.inWater,
        hurt: Math.min(1, _damageFade * 1.5), dead: _isDead,
        crouch: _physics.crouching, sit: _rest?.kind === 'sit', lie: _rest?.kind === 'lie', body: _rest?.bodyYaw,
        light: _lightAt(p.x, p.y + 1, p.z), lightDir: _atmos?.state.lightDir ?? null, still: _paused && !_isDead,
    });
    // The hands, in first person — not lying in bed (they are under the blanket), nor as a ghost.
    if (_hands) {
        _hands.visible = _camMode === 0 && !ghost && !_isDead && _rest?.kind !== 'lie';
        if (_hands.visible) _hands.update(dt, {
            speed: _rest ? 0 : Math.hypot(_physics.vel.x, _physics.vel.z), crouch: _physics.crouching, yaw,
            light: _lightAt(p.x, _eyeY(), p.z), lightDir: _atmos?.state.lightDir ?? null, still: _paused,
        });
    }
}

const CROUCH_EYES = 0.35;   // blocks the eyes come down when crouching (or squeezed: PlayerPhysics LOW_HEIGHT)
const EYE_UNDER_TOP = 0.15; // the eyes are never nearer the top of the body's box than this (the camera's near plane is 0.1)
let _crouch = 0;            // 0 standing … 1 crouched, eased
/** How high the player's eyes are: what is looked from, aimed from and drawn from. (Sitting or lying, where the body puts them.) */
const _eyeY = () => (_rest ? _rest.eye.y : me.position.y + Math.min(CAMERA_HEIGHT - CROUCH_EYES * _crouch, (_physics?.height ?? PLAYER_HEIGHT) - EYE_UNDER_TOP));
const RESTING = { onGround: true, inWater: false, fallDamage: 0, fellIntoVoid: false };
const EYE_EASE = 16;        // 1/s: how fast the eyes catch up with feet that stepped (PlayerPhysics.stepped)
let _eyeEase = 0;           // how far the camera is still off where the feet put it, blocks

function _updateCamera() {
    const ex = _rest ? _rest.eye.x : me.position.x, ey = _eyeY() + (_rest ? 0 : _eyeEase), ez = _rest ? _rest.eye.z : me.position.z;
    const third = _camMode !== 0 && _gameMode !== 'SPECTATOR';
    if (!third) {
        _camDist = 0;
        camera.position.set(ex, ey, ez);
        _camQ.identity();
        _camQ.multiply(_camQy.setFromAxisAngle(_axisY, yaw));
        _camQ.multiply(_camQx.setFromAxisAngle(_axisX, pitch));
        camera.quaternion.copy(_camQ);
    } else {
        const f = _camFwd, front = _camMode === 2;
        // Out from the head: back along the look and over the right shoulder —
        // or forward of the face, square on.
        let ox, oy, oz;
        if (front) { ox = f.x * CAM_BACK; oy = f.y * CAM_BACK + 0.15; oz = f.z * CAM_BACK; }
        else {
            ox = -f.x * CAM_BACK + Math.cos(yaw) * CAM_SIDE;
            oy = -f.y * CAM_BACK + CAM_UP;
            oz = -f.z * CAM_BACK - Math.sin(yaw) * CAM_SIDE;
        }
        const len = Math.hypot(ox, oy, oz);
        const free = worldState ? _clearAlong(ex, ey, ez, ox / len, oy / len, oz / len, len) / len : 1;
        _camDist = free < _camDist ? free : Math.min(free, _camDist + (free - _camDist) * 0.12 + 0.004);
        camera.position.set(ex + ox * _camDist, ey + oy * _camDist, ez + oz * _camDist);
        if (front) _camAim.set(ex, ey - 0.15, ez);
        else _camAim.set(ex + f.x * _aimDist, ey + f.y * _aimDist, ez + f.z * _aimDist);
        camera.up.set(0, 1, 0);
        camera.lookAt(_camAim);
    }

    // The FOV lerp converges asymptotically and never lands exactly on target,
    // so snap once it is visually there. Otherwise updateProjectionMatrix() —
    // which also recomputes the inverse — would run on every frame forever.
    const targetFov = _bowZoom ? Math.min(30, _baseFov - 10) : _baseFov;
    const delta = targetFov - camera.fov;
    if (Math.abs(delta) > 0.01) {
        camera.fov += delta * 0.2;
        camera.updateProjectionMatrix();
    } else if (camera.fov !== targetFov) {
        camera.fov = targetFov;
        camera.updateProjectionMatrix();
    }
}

// ── Mesh callbacks ─────────────────────────────────────────────────────────────

// ── Sky light ────────────────────────────────────────────────────────────────
// Each chunk's light (workers/Skylight.js) is a small 3D texture, so each chunk
// has its own pair of materials. They share every other uniform object with
// chunkUniforms, so fog, brightness and shadows still update all terrain at once.
const chunkLights = new Map();   // key → { data, y0, h, tex, uniforms, opaque, transparent }
const LIGHT_W = CHUNK_SIZE + 2;  // the light volume has a one-block border

// Until a chunk's light arrives it is treated as open sky (255); a chunk with
// no block light binds a 0.
function _emptyLightTexture(v = 255) {
    const tex = new THREE.Data3DTexture(new Uint8Array([v]), 1, 1, 1);
    tex.format = THREE.RedFormat;
    tex.needsUpdate = true;
    return tex;
}

/** A light volume (sky or block: the same layout) as a filtered R8 texture. */
function _lightTexture(light) {
    const tex = new THREE.Data3DTexture(light.data, LIGHT_W, light.h, LIGHT_W);
    tex.format    = THREE.RedFormat;
    tex.type      = THREE.UnsignedByteType;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.unpackAlignment = 1;
    tex.needsUpdate = true;
    return tex;
}

function _chunkLight(key) {
    let e = chunkLights.get(key);
    if (e) return e;
    // Only what differs per chunk, and the samplers: the rest of chunkUniforms
    // reaches the program through the primers.
    const uniforms = {
        ..._perDraw,
        uLight:       { value: _emptyLightTexture() },
        uBlock:       { value: _noBlockLight },
        uChunk:       { value: _chunkUniform() },       // its offset is set each frame by _viewChunks
    };
    e = {
        data: null, y0: 0, h: 0, tex: uniforms.uLight.value, uniforms,
        block: null, blockTex: null,   // block light (torches), when any reaches this chunk
        opaque:      _opaqueChunkMaterial(uniforms),
        transparent: _transparentChunkMaterial(uniforms),
    };
    chunkLights.set(key, e);
    _lightAtCx = NaN;
    return e;
}

// The chunk light last looked up by position (_chunkLightAt). The light where
// something stands is asked for in runs — the camera, the player, each mob,
// sky then block — and building the "cx,cz" key was most of each lookup.
let _lightAtCx = NaN, _lightAtCz = NaN, _lightAtEntry = null;

/** The light entry of chunk (cx, cz), or undefined. */
function _chunkLightAt(cx, cz) {
    if (cx === _lightAtCx && cz === _lightAtCz) return _lightAtEntry;
    _lightAtCx = cx; _lightAtCz = cz;
    return (_lightAtEntry = chunkLights.get(WorldState.key(cx, cz)));
}

function _setChunkLight(key, light) {
    if (!light) return;
    const e = _chunkLight(key);
    const tex = _lightTexture(light);
    e.tex.dispose();
    e.tex = tex;
    e.data = light.data; e.y0 = light.y0; e.h = light.h;
    e.uniforms.uLight.value = tex;
    const u = e.uniforms.uChunk.value;
    u[U_LIGHT_Y0] = light.y0; u[U_LIGHT_H] = light.h;

    // Block light rides along; null means none reaches this chunk.
    e.blockTex?.dispose();
    const b = light.block ?? null;
    e.block = b;
    e.blockTex = b ? _lightTexture(b) : null;
    e.uniforms.uBlock.value = e.blockTex ?? _noBlockLight;
    u[U_BLOCK_Y0] = b ? b.y0 : 0; u[U_BLOCK_H] = b ? b.h : 0;
}

function _disposeChunkLight(key) {
    const e = chunkLights.get(key);
    if (!e) return;
    e.tex.dispose(); e.blockTex?.dispose(); e.opaque.dispose(); e.transparent.dispose();
    chunkLights.delete(key);
    _lightAtCx = NaN;
}

/**
 * Brightness of sky light at a world point, 0..1 — for things drawn without the
 * chunk shader (mobs, debris). Open sky where no light has arrived yet.
 */
function _skyBrightnessAt(x, y, z) {
    const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
    const cx = bx >> 4, cz = bz >> 4;
    const e = _chunkLightAt(cx, cz);
    if (!e?.data) return 1;
    const ly = by - WORLD_MIN_Y - e.y0;
    if (ly >= e.h) return 1;
    if (ly < 0) return SKY_MIN;
    const lx = bx - cx * CHUNK_SIZE + 1, lz = bz - cz * CHUNK_SIZE + 1;
    const level = e.data[lx + ly * LIGHT_W + lz * LIGHT_W * e.h] / 255 * SKY_MAX;
    return Math.max(Math.pow(SKY_FALLOFF, SKY_MAX - level), SKY_MIN);
}

/** Block light level (0..15) at a world point, from the chunk's block-light volume. */
function _blockLevelAt(x, y, z) {
    const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
    const cx = bx >> 4, cz = bz >> 4;
    const b = _chunkLightAt(cx, cz)?.block;
    if (!b) return 0;
    const ly = by - WORLD_MIN_Y - b.y0;
    if (ly < 0 || ly >= b.h) return 0;
    const lx = bx - cx * CHUNK_SIZE + 1, lz = bz - cz * CHUNK_SIZE + 1;
    return b.data[lx + ly * LIGHT_W + lz * LIGHT_W * b.h] / 255 * SKY_MAX;
}

/**
 * How lit a world point is, 0..1+, for things drawn without the chunk shader
 * (mobs, debris): the sky (by time of day and weather), plus block light —
 * including the light in the player's hand — in the room the sky leaves.
 */
function _lightAt(x, y, z) {
    const sky = _skyBrightnessAt(x, y, z) * (_atmos?.mobLight ?? 1);
    let lvl = _blockLevelAt(x, y, z);
    if (_handLevel > 0) {
        const c = camera.position;
        lvl = Math.max(lvl, _handLevel - Math.hypot(x - c.x, y - c.y - HAND_OFFSET_Y, z - c.z));
    }
    if (lvl <= 0) return sky;
    // As the chunk shader: block light fills the headroom the sky leaves.
    return sky + Math.pow(SKY_FALLOFF, SKY_MAX - lvl) * Math.min(lvl, 1) * _torchFlicker * Math.max(1 - sky, 0);
}

function _onLightReady(cx, cz, light) {
    const key = WorldState.key(cx, cz);
    _setChunkLight(key, light);
    // A mesh still waiting in the upload queue carries an older light than this.
    const queued = _meshQueue.get(key);
    if (queued) queued.light = null;
}

// ── Mesh upload queue ────────────────────────────────────────────────────────
// Worker results arrive in bursts — several chunks can finish in the same
// frame while new terrain streams in — and each one is a geometry upload, a
// light texture upload and, for a new chunk, two new materials. Installing
// them all at once turned a burst into a visible hitch. Results wait here and
// are installed a few per frame, nearest first (_drainMeshQueue). Chunks right
// around the player skip the queue, so a block edit shows at once.
const _meshQueue = new Map();       // key → { cx, cz, geo, light }
let _meshInstalls = 0;              // chunk meshes put on screen so far (diagnostics: __wwDebug)
const MESH_UPLOADS_PER_FRAME = 4;   // at least this many; more when a backlog builds …
const MESH_UPLOADS_MOST = 12;       // … but no more than this: each is a geometry and a light volume sent to the GPU
                                    // in the next draw, and an eighth of a backlog of hundreds (flying) was frames of 100–200 ms
const MESH_IMMEDIATE_CHUNKS  = 2;   // chunks this close to the player are never queued

function _onMeshReady(cx, cz, geo, light) {
    const key  = WorldState.key(cx, cz);
    // A newer result for a chunk still in the queue replaces it. ChunkManager
    // passes null light when a newer light has already gone out; if that was the
    // queued result's, it is still the newest, so it is kept.
    const item = { cx, cz, geo, light: light ?? _meshQueue.get(key)?.light ?? null };
    const pcx = Math.floor(me.position.x) >> CHUNK_SHIFT, pcz = Math.floor(me.position.z) >> CHUNK_SHIFT;
    if (Math.max(Math.abs(cx - pcx), Math.abs(cz - pcz)) <= MESH_IMMEDIATE_CHUNKS) {
        _meshQueue.delete(key);
        _installMesh(key, item, true);
    } else {
        _meshQueue.set(key, item);
    }
}

/** Install queued meshes: all of them while the loading screen is up, else a few, nearest first. */
function _drainMeshQueue() {
    const n = _meshQueue.size;
    if (n === 0) return;
    const budget = _loadGateDone ? Math.min(MESH_UPLOADS_MOST, Math.max(MESH_UPLOADS_PER_FRAME, Math.ceil(n / 8))) : n;
    if (budget >= n) {
        for (const [key, item] of _meshQueue) _installMesh(key, item);
        _meshQueue.clear();
        return;
    }
    const px = me.position.x / CHUNK_SIZE, pz = me.position.z / CHUNK_SIZE;
    const order = [..._meshQueue].sort(([, a], [, b]) =>
        ((a.cx + 0.5 - px) ** 2 + (a.cz + 0.5 - pz) ** 2) - ((b.cx + 0.5 - px) ** 2 + (b.cz + 0.5 - pz) ** 2));
    for (let i = 0; i < budget; i++) {
        const [key, item] = order[i];
        _meshQueue.delete(key);
        _installMesh(key, item);
    }
}

// A chunk is one opaque and one transparent mesh (either may be absent), so it
// costs at most two draw calls — two more with shadows on. `urgent`: next to
// the player (an edit, most likely), so its shadow updates on the next frame.
function _installMesh(key, { cx, cz, geo, light }, urgent = false) {
    _meshInstalls++;
    _atmos?.setColumnHeights(cx, cz, geo.rain);   // blocks changed: where rain stops has too
    _removeMeshes(key);
    _setChunkLight(key, light);
    const mats  = _chunkLight(key);
    // Where the chunk is in the tile tilePos() repeats over (CHUNK_COMMON).
    const wrap = (c) => ((c % TILE_CHUNKS) + TILE_CHUNKS) % TILE_CHUNKS;
    mats.uniforms.uChunk.value[U_TILE] = wrap(cx) + wrap(cz) * TILE_CHUNKS;
    const box = _chunkBox(cx, cz, geo);
    const entry = {
        opaque: null, transparent: null, key, cx, cz,
        box, rel: mats.uniforms.uChunk.value,
        // The direct path (_drawChunksDirect): the opaque mesh's buffers, the
        // chunk's light, and that light's textures as the GPU knows them.
        gl: null, light: mats, glLight: null, glBlock: null, glLightTex: null, glBlockTex: null, dist: 0,
        bytes: _geoBytes(geo),   // on the GPU (diagnostics)
        // What of it the camera could see (engine/Visibility.js, _updateVisibility):
        // where each section's triangles are, which of its faces open space
        // joins, the sections it has triangles in, the ones to draw — all of
        // them until the next search — and the box round those.
        sections: geo.sections ?? null, conn: geo.conn ?? null,
        secLo: 0, secHi: SECTIONS - 1, drawLo: 0, drawHi: SECTIONS - 1,
        drawStart: 0, drawCount: Infinity, viewBox: box.clone(),
    };
    _sectionRange(entry);
    if (geo.positions.length > 0) {
        const d = _buildDirectGeometry(geo);
        entry.gl = d.gl;
        entry.opaque = _addChunkMesh(d.geometry, mats.opaque, cx, cz, opaqueGroup);
    }
    if (geo.transparentPositions.length > 0) {
        // Water and ice: skipped in the shadow depth pass by their texture.
        entry.transparent = _addChunkMesh(_buildGeometry(geo, true), mats.transparent, cx, cz);
    }
    _applyDrawRange(entry);
    chunkMeshes.set(key, entry);
    _visDirty = true;
    if (urgent) _visUrgent = true;      // an edit beside the player may have opened a cave
    _shadows?.invalidate(entry.box, urgent);
    _far?.chunksChanged();
}

/** Bytes of vertex and index data in a worker's geometry result. */
function _geoBytes(geo) {
    let n = 0;
    for (const k in geo) if (geo[k]?.byteLength && k !== 'rain' && k !== 'sections' && k !== 'conn') n += geo[k].byteLength;
    return n;
}

// ── What the camera cannot see ───────────────────────────────────────────────
// Most of a chunk's triangles are cave walls, and from the surface none of
// them show — but a chunk is one mesh from its cave floors to its peaks, so
// all of them were drawn whenever the column was in view: well over half the
// triangles of every frame. engine/Visibility.js works out which sixteen-level
// sections of each chunk the camera could see at all, from what the mesh
// workers found open inside each (geo.conn), and the mesher puts a chunk's
// triangles in order of section (geo.sections) — so what is left out is a
// range of indices, and a chunk is still one draw.
//
// The search depends on where the camera is, not on where it looks: it runs
// when the camera moves into another section, and when a chunk's mesh comes
// or goes (at most every VIS_INTERVAL seconds for that, since while terrain
// streams in one does every frame; an edit next to the player counts at
// once). A chunk meshed since the last search is drawn whole until the next.
//
// It only holds while the camera is in the open: sight is followed through
// open cells. A spectator flying through rock looks out through it, so then
// everything is drawn (_cameraInRock).
//
// Only the view is narrowed. The shadow pass draws every chunk whole, as it
// always has: what casts a shadow into view need not be in view itself.
const _secVis = new SectionVisibility();
const VIS_INTERVAL = 0.15;
let _visDirty  = true;     // a mesh came or went since the last search
let _visUrgent = false;    // … next to the player
let _visAt     = -1;       // when the last search ran (seconds)
let _visCx = NaN, _visCz = NaN, _visSec = NaN;   // the camera's section then
let _visOff    = false;    // everything was drawn then (camera in rock, or switched off)
let _visRuns   = 0;        // searches so far (diagnostics)
let _caveCull  = true;     // window.__wwCaveCull(false) draws everything, to compare

/** The sections `entry` has triangles in (secHi < secLo: none). */
function _sectionRange(entry) {
    const s = entry.sections;
    if (!s) return;
    let lo = SECTIONS, hi = -1;
    for (let i = 0; i < SECTIONS; i++) if (s[i + 1] > s[i]) { if (i < lo) lo = i; hi = i; }
    entry.secLo = lo; entry.secHi = hi;
    entry.drawLo = lo; entry.drawHi = hi;
}

/**
 * Turn `entry`'s sections to draw (drawLo … drawHi) into the range of indices
 * that is, and the box round it — which is what the view frustum is tested
 * against, so a chunk whose only part in view is caves nobody can see is not
 * drawn at all.
 */
function _applyDrawRange(entry) {
    const s = entry.sections, box = entry.box, vb = entry.viewBox;
    vb.min.y = box.min.y; vb.max.y = box.max.y;
    if (!s) { entry.drawStart = 0; entry.drawCount = Infinity; return; }
    if (entry.drawHi < entry.drawLo) { entry.drawStart = 0; entry.drawCount = 0; return; }
    entry.drawStart = s[entry.drawLo];
    entry.drawCount = s[entry.drawHi + 1] - entry.drawStart;
    vb.min.y = Math.max(box.min.y, WORLD_MIN_Y + entry.drawLo * SECTION_SIZE - CULL_MARGIN);
    vb.max.y = Math.min(box.max.y, WORLD_MIN_Y + (entry.drawHi + 1) * SECTION_SIZE + CULL_MARGIN);
}

/** Is the point inside a block sight does not pass through? */
function _pointInRock(x, y, z) {
    const id = worldState.getBlock(Math.floor(x), Math.floor(y), Math.floor(z));
    // Air, water, leaves, glass, a torch — unless smooth ground reaches into it.
    if (id === 0 || !_blockReg.isSolid(id)) return id === 0 && _smooth ? _smooth.pointInRise(x, y, z) !== 0 : false;
    return _smooth?.isMesh(id) ? _smooth.pointInMesh(x, y, z) : true;
}

// The camera, and as far round it as the near plane reaches.
const ROCK_PROBE = 0.15;
function _cameraInRock() {
    if (!worldState || !_blockReg) return false;
    const p = camera.position;
    for (let k = 0; k < 8; k++) {
        if (_pointInRock(p.x + (k & 1 ? ROCK_PROBE : -ROCK_PROBE), p.y + (k & 2 ? ROCK_PROBE : -ROCK_PROBE),
                         p.z + (k & 4 ? ROCK_PROBE : -ROCK_PROBE))) return true;
    }
    return false;
}

/** Once a frame, before the view is culled: search again if anything it depends on changed. */
function _updateVisibility(now) {
    if (chunkMeshes.size === 0) return;
    const p = camera.position;
    const cx = Math.floor(p.x / CHUNK_SIZE), cz = Math.floor(p.z / CHUNK_SIZE);
    const sec = sectionOf(p.y - WORLD_MIN_Y);
    const off = !_caveCull || _cameraInRock();
    const moved = cx !== _visCx || cz !== _visCz || sec !== _visSec || off !== _visOff;
    if (!moved && !_visDirty) return;
    if (!moved && !_visUrgent && now - _visAt < VIS_INTERVAL) return;
    _visDirty = false; _visUrgent = false; _visAt = now;
    _visCx = cx; _visCz = cz; _visSec = sec; _visOff = off;
    _visRuns++;
    if (off) {
        for (const e of chunkMeshes.values()) { e.drawLo = e.secLo; e.drawHi = e.secHi; }
    } else {
        _secVis.compute(chunkMeshes.values(), cx, cz, sec);
    }
    for (const e of chunkMeshes.values()) _applyDrawRange(e);
}

/** Draw everything (false) or only what the camera could see (true): for comparing the two. */
window.__wwCaveCull = (on) => { _caveCull = !!on; _visDirty = true; _visUrgent = true; return _caveCull; };

// ── What far terrain shows of land the player has changed ───────────────────
// Far terrain is drawn from the generator, which knows nothing of what has
// been built or dug. So a chunk that has been changed leaves a summary of its
// surface behind — the highest block of each column, and which block it is —
// when it is saved or unloaded: FarTerrain lays those over its tiles
// (setEdit), and the server keeps them with the world (far-edits.json), so
// they are there the next time the world is opened, from however far away.
const FAR_EDIT_BYTES = CHUNK_SIZE * CHUNK_SIZE * 4;
let _farEditsOut = new Map();   // summaries not sent to the server yet: key → bytes

/** Summarise chunk `key` for far terrain, if it was edited since its last summary. */
function _summariseEdited(key) {
    if (!worldState?.edited.delete(key)) return;
    const chunk = worldState.chunks.get(key);
    if (!chunk?.generated) return;
    const bytes = new Uint8Array(FAR_EDIT_BYTES);
    const heights = new Int16Array(bytes.buffer, 0, CHUNK_SIZE * CHUNK_SIZE);
    const ids = new Uint16Array(bytes.buffer, CHUNK_SIZE * CHUNK_SIZE * 2, CHUNK_SIZE * CHUNK_SIZE);
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
            // (The highest block that is one: not a flower or a torch, which rain falls past.)
            let ly = chunk.columnTop(lx, lz), id = 0;
            while (ly >= 0 && ((id = chunk.getVoxel(lx, ly, lz)) === 0 || _blockReg.get(id).rain === 0)) ly--;
            const k = lx + lz * CHUNK_SIZE;
            heights[k] = ly < 0 ? EDIT_EMPTY : WORLD_MIN_Y + ly;
            ids[k] = ly < 0 ? 0 : id;
        }
    }
    _far?.setEdit(chunk.cx, chunk.cz, heights, ids);
    _farEditsOut.set(key, bytes);
}

/** Send the summaries made since the last save to the server. */
function _saveFarEdits() {
    if (!chunkManager?.worldId || _remote || _farEditsOut.size === 0) return;
    const body = {};
    for (const [key, bytes] of _farEditsOut) body[key] = btoa(String.fromCharCode(...bytes));
    _farEditsOut = new Map();
    fetch(`${SERVER_URL}/api/worlds/${chunkManager.worldId}/far-edits`, {
        method: 'PUT', keepalive: JSON.stringify(body).length < 60000,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    }).catch(() => { /* offline */ });
}

/** The summaries the server holds for this world, into far terrain. */
async function _loadFarEdits(worldId) {
    try {
        const res = await fetch(`${SERVER_URL}/api/worlds/${worldId}/far-edits`);
        if (!res.ok || !_far) return;
        for (const [key, b64] of Object.entries(await res.json())) {
            const [cx, cz] = key.split(',').map(Number);
            const raw = atob(b64);
            if (raw.length !== FAR_EDIT_BYTES || !Number.isInteger(cx) || !Number.isInteger(cz)) continue;
            const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
            _far?.setEdit(cx, cz, new Int16Array(bytes.buffer, 0, CHUNK_SIZE * CHUNK_SIZE),
                          new Uint16Array(bytes.buffer, CHUNK_SIZE * CHUNK_SIZE * 2, CHUNK_SIZE * CHUNK_SIZE));
        }
    } catch { /* offline, or a world from before this */ }
}

function _onChunkUnload(key) {
    _summariseEdited(key);
    if (_connectors.size) {
        const c = key.indexOf(','), cx = Number(key.slice(0, c)), cz = Number(key.slice(c + 1));
        for (const [k, e] of _connectors) if ((e.x >> CHUNK_SHIFT) === cx && (e.z >> CHUNK_SHIFT) === cz) _connectors.delete(k);
    }
    if (_ticking.size) {
        const c = key.indexOf(','), cx = Number(key.slice(0, c)), cz = Number(key.slice(c + 1));
        for (const [k, e] of _ticking) if ((e.x >> CHUNK_SHIFT) === cx && (e.z >> CHUNK_SHIFT) === cz) _ticking.delete(k);
    }
    _meshQueue.delete(key);
    _atmos?.dropColumns(key);
    _removeMeshes(key);
    _disposeChunkLight(key);
}

/** A chunk has gone into the ring loaded past the render distance (ChunkManager LOAD_MARGIN): no longer drawn, still there. */
function _onChunkHide(key) {
    _meshQueue.delete(key);
    _atmos?.dropColumns(key);
    _removeMeshes(key);
    _disposeChunkLight(key);
}

function _addChunkMesh(geometry, material, cx, cz, group = chunkGroup) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(cx * CHUNK_SIZE, WORLD_MIN_Y, cz * CHUNK_SIZE);
    // Chunks never move: compose the matrices once, here. Nothing updates them
    // afterwards (chunkGroup).
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.matrixWorld.copy(mesh.matrix);
    // Culled by _cullChunks against the chunk's box instead of Three.js's test
    // against the bounding sphere (see there).
    mesh.frustumCulled = false;
    mesh.layers.enable(SHADOW_LAYER);
    // Not composed in the view pass (_chunkModelView).
    mesh.modelViewMatrix.multiplyMatrices = _chunkModelView;
    mesh.normalMatrix.getNormalMatrix     = _chunkNormalMatrix;
    group.add(mesh);
    return mesh;
}

// ── Chunk culling ────────────────────────────────────────────────────────────
// A chunk column's geometry runs from its cave floors to its peaks — often two
// hundred blocks for a sixteen-block footprint — so its bounding sphere is
// about a hundred blocks across. Three.js culls with that sphere, which let
// through most chunks beside and behind the camera and most of the world
// outside the shadow box, each costing a draw call and its vertices. Testing
// the chunk's actual box is exact and cheap, and runs once per pass: for the
// shadow camera (ShadowMapper.onCull) and then the view.
const _cullFrustum = new THREE.Frustum();
const _cullMatrix  = new THREE.Matrix4();
const CULL_MARGIN  = 1;   // blocks; covers leaves swaying in the wind (CHUNK_VERT)

// The frustum's six planes as plain numbers (normal xyz, constant), for
// _boxInView: Frustum.intersectsBox's test, written out. It runs for every
// chunk on every pass — a thousand and more at render distance 16 — and was
// the largest thing left on the main thread once the chunks were drawn directly.
const _planes = new Float64Array(24);
function _loadPlanes(frustum) {
    for (let i = 0; i < 6; i++) {
        const p = frustum.planes[i];
        _planes[i * 4] = p.normal.x; _planes[i * 4 + 1] = p.normal.y; _planes[i * 4 + 2] = p.normal.z; _planes[i * 4 + 3] = p.constant;
    }
}
/** Is any of `box` on the inner side of every plane (_loadPlanes)? As Frustum.intersectsBox. */
function _boxInView(box) {
    const lo = box.min, hi = box.max, P = _planes;
    for (let i = 0; i < 24; i += 4) {
        const nx = P[i], ny = P[i + 1], nz = P[i + 2];
        if (nx * (nx > 0 ? hi.x : lo.x) + ny * (ny > 0 ? hi.y : lo.y) + nz * (nz > 0 ? hi.z : lo.z) + P[i + 3] < 0) return false;
    }
    return true;
}

function _chunkBox(cx, cz, geo) {
    const x0 = cx * CHUNK_SIZE, z0 = cz * CHUNK_SIZE;
    const y0 = WORLD_MIN_Y + (geo.yMin ?? 0);
    const y1 = WORLD_MIN_Y + (geo.yMax ?? (CHUNK_SIZE_Y - 1)) + 1;
    return new THREE.Box3(
        new THREE.Vector3(x0 - CULL_MARGIN, y0 - CULL_MARGIN, z0 - CULL_MARGIN),
        new THREE.Vector3(x0 + CHUNK_SIZE + CULL_MARGIN, y1 + CULL_MARGIN, z0 + CHUNK_SIZE + CULL_MARGIN));
}

/**
 * Show exactly the chunks whose box `cam` can see. `cam`'s matrices must be
 * current. With `relTo` (the view camera's position) this is the view: each
 * visible chunk also gets its origin relative to it — see _viewChunks — its
 * water its place in the draw order, and its opaque mesh only the sections
 * the camera could see (_updateVisibility), tested against the box round
 * those. Without it (the shadow camera) a chunk is drawn whole.
 *
 * Water and ice are blended, so chunks of them must be drawn far to near.
 * Three.js would order them by the depth of each mesh's origin, which for a
 * chunk is a corner at the bottom of the world: looking down, that puts them
 * in the wrong order. Chunks are columns on a grid, and for those the right
 * order is simply by how many chunks away they are, counted along x plus
 * along z — a line of sight from the camera's chunk never comes back toward
 * it on either axis. renderOrder carries it (lower is drawn first); within a
 * chunk the mesher has ordered the faces (GreedyMesher._orderTranslucent).
 */
/**
 * The shadow pass (ShadowMapper.onCull): the chunks in the shadow camera's
 * box, whole. Water and ice cast no shadow (the depth shader skips their
 * layers), so their meshes are not drawn at all. A redraw spread over frames
 * draws one `part` of `parts` of the chunks a frame — a quarter of them, in a
 * chequer of two by two.
 *
 * (Leaving out the sections no light reaches, as the view leaves out what the
 * camera cannot see, was tried: at sixteen levels a section, light finds a
 * way down into nearly every column, and 97% of the triangles were still drawn.)
 */
function _cullShadowChunks(cam, part = 0, parts = 1) {
    _cullMatrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    _cullFrustum.setFromProjectionMatrix(_cullMatrix, cam.coordinateSystem, cam.reversedDepth);
    opaqueGroup.visible = true;     // (hidden again for the view: _cullChunks)
    _loadPlanes(_cullFrustum);
    for (const e of chunkMeshes.values()) {
        if (e.transparent) e.transparent.visible = false;
        if (!e.opaque) continue;
        const vis = (parts === 1 || ((e.cx & 1) | ((e.cz & 1) << 1)) % parts === part) && _boxInView(e.box);
        e.opaque.visible = vis;
        if (vis) e.opaque.geometry.setDrawRange(0, Infinity);
    }
}

function _cullChunks(cam, relTo = null) {
    if (!relTo) return _cullShadowChunks(cam);
    _cullMatrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    _cullFrustum.setFromProjectionMatrix(_cullMatrix, cam.coordinateSystem, cam.reversedDepth);
    const pcx = Math.floor(relTo.x / CHUNK_SIZE), pcz = Math.floor(relTo.z / CHUNK_SIZE);
    const direct = _direct;
    opaqueGroup.visible = !direct;
    _drawList.length = 0;
    _loadPlanes(_cullFrustum);
    for (const e of chunkMeshes.values()) {
        // The whole chunk's box first: most chunks are out of view, and then
        // neither its drawn sections (inside the box) nor its water can be.
        const inView = _boxInView(e.box);
        const vis = inView && e.opaque !== null && e.drawCount !== 0 && _boxInView(e.viewBox);
        // Water is drawn wherever the chunk is in view.
        const visT = inView && e.transparent !== null;
        if (direct) {
            if (vis) _drawList.push(e);
        } else if (e.opaque) {
            e.opaque.visible = vis;
            if (vis) e.opaque.geometry.setDrawRange(e.drawStart, e.drawCount);
        }
        if (e.transparent) e.transparent.visible = visT;
        if (vis || visT) {
            const r = e.rel;
            r[U_REL]     = e.cx * CHUNK_SIZE - relTo.x;
            r[U_REL + 1] = WORLD_MIN_Y - relTo.y;
            r[U_REL + 2] = e.cz * CHUNK_SIZE - relTo.z;
            if (visT) e.transparent.renderOrder = -1 - Math.abs(e.cx - pcx) - Math.abs(e.cz - pcz);
        }
    }
    if (!direct) return;
    // Nearest first, so the GPU can turn away what is hidden before shading it
    // (Three.js's own opaque sort did the same: setOpaqueSort). And each
    // chunk's light textures on the GPU now — uploading one in the middle of
    // the draws would disturb the textures they share.
    for (const e of _drawList) {
        const dx = e.cx * CHUNK_SIZE + CHUNK_SIZE / 2 - relTo.x, dz = e.cz * CHUNK_SIZE + CHUNK_SIZE / 2 - relTo.z;
        e.dist = dx * dx + dz * dz;
        // (A light texture is never changed once made — a new light is a new texture — so it is looked up once.)
        const L = e.light, bt = L.blockTex ?? _noBlockLight;
        if (e.glLightTex !== L.tex) { e.glLight = _glTexture(L.tex); e.glLightTex = L.tex; }
        if (e.glBlockTex !== bt) { e.glBlock = _glTexture(bt); e.glBlockTex = bt; }
    }
    _drawList.sort(_nearestFirst);
}

function _nearestFirst(a, b) { return a.dist - b.dist; }

/** `tex` as the GPU has it, uploaded first if it has not been (or has changed since). */
function _glTexture(tex) {
    const p = renderer.properties.get(tex);
    if (p.__webglTexture === undefined || p.__version !== tex.version) renderer.initTexture(tex);
    return p.__webglTexture;
}

// ── Drawing the chunks ourselves ─────────────────────────────────────────────
// Drawn through Three.js, every chunk cost the main thread about the same as
// its draw itself, many times over: Three.js walked the scene to find each
// mesh, sorted it, looked up its material, program and uniforms, compared its
// vertex arrays, composed matrices nobody reads, and uploaded the chunk's
// uniforms one by one — 35 µs a chunk on a low-power laptop CPU, about 60%
// of the main thread at render distance 16 on a discrete GPU, where nothing
// else held a frame up. Every chunk runs the same program with the same
// shared state, and differs only in its vertices, its two light textures and
// one uniform. So the opaque chunks are drawn here, in one run, straight
// after the opaque primer has been drawn (its onAfterRender) — with the
// program in use and everything the chunks share already set by Three.js:
// per chunk, its vertex array, its light textures (through Three.js's own
// texture-binding cache, so that stays right), uChunk, and the draw.
//
// The shadow pass still draws them through Three.js (opaqueGroup), from the
// same buffers. Water and ice are drawn by Three.js as before: they are few,
// and must be sorted with everything else that is blended.
let _direct = true;               // window.__wwDirectChunks(false): through Three.js, as before
const _drawList = [];             // the opaque chunks in view, nearest first (_cullChunks)
const _directStats = { calls: 0, tris: 0 };

/**
 * Draw the opaque chunks in _drawList. Called by Three.js straight after it
 * has drawn the opaque primer with `material` — so that program is in use,
 * with every shared uniform and sampler set.
 */
function _drawChunksDirect(r, material) {
    _directStats.calls = 0; _directStats.tris = 0;
    if (!_direct || _drawList.length === 0) return;
    const program = r.properties.get(material).currentProgram;
    if (!program) return;
    const gl = r.getContext(), state = r.state;
    const um = program.getUniforms().map;
    // The units Three.js put the light samplers on when it set up the primer,
    // and where uChunk is: this program's, whatever it is (it changes with
    // the target drawn into: Eye Adaptation).
    const lightUnit = um.uLight?.cache[0], blockUnit = um.uBlock?.cache[0], chunkAt = um.uChunk?.addr;
    if (lightUnit === undefined || blockUnit === undefined || !chunkAt) return;
    const lightSlot = gl.TEXTURE0 + lightUnit, blockSlot = gl.TEXTURE0 + blockUnit;
    const prog = program.program;
    let attrs = null;
    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
    let calls = 0, tris = 0;
    for (const e of _drawList) {
        const g = e.gl;
        if (!g || !e.glLight || !e.glBlock) continue;
        if (g.prog !== prog) {
            // Its vertex array for this program (made again if the program
            // changes, since attribute locations need not stay the same).
            attrs ??= program.getAttributes();
            if (g.vao) gl.deleteVertexArray(g.vao);
            g.vao = gl.createVertexArray();
            gl.bindVertexArray(g.vao);
            for (const [name, buffer, size, type, normalised] of g.attribs) {
                const a = attrs[name];
                if (!a) continue;
                gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
                gl.enableVertexAttribArray(a.location);
                gl.vertexAttribPointer(a.location, size, type, normalised, 0, 0);
            }
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.index);
            g.prog = prog;
        } else {
            gl.bindVertexArray(g.vao);
        }
        state.bindTexture(gl.TEXTURE_3D, e.glLight, lightSlot);
        state.bindTexture(gl.TEXTURE_3D, e.glBlock, blockSlot);
        gl.uniform4fv(chunkAt, e.rel);
        const start = e.drawStart, count = Math.min(e.drawCount, g.count - start);
        if (count <= 0) continue;
        gl.drawElements(gl.TRIANGLES, count, g.type, start * g.bytes);
        calls++;
        tris += count / 3;
    }
    // Back as Three.js left it: it remembers which vertex array it bound.
    gl.bindVertexArray(prevVao);
    _directStats.calls = calls;
    _directStats.tris = tris;
}

/** Draw the opaque chunks directly (true, the default) or through Three.js (false): for comparing the two. */
window.__wwDirectChunks = (on) => { _direct = !!on; return _direct; };

/**
 * Cull for the view camera, and give each visible chunk its origin relative to
 * the camera (uChunkRel, see CHUNK_VERT) — in doubles here, so the shader only
 * ever sees small numbers.
 */
function _viewChunks(cam) {
    _cullChunks(cam, cam.position);
    _viewFrustum.copy(_cullFrustum);
    _viewFrustumValid = true;
}

// What the view camera could see when the last frame was drawn, for deciding
// which mobs are worth posing (EntityManager.seen). Mobs are updated before
// the camera is, so this is a frame old; _mobSeen allows for that.
const _viewFrustum = new THREE.Frustum();
let _viewFrustumValid = false;
const _seenSphere = new THREE.Sphere();
const MOB_SEEN_MARGIN = 2;      // blocks the camera can move in a frame, and to spare
const MOB_SHADOW_REACH = 24;    // blocks: the longest shadow of a mob that is looked for

/**
 * Can anything in the sphere (x, y, z, r) be seen — a mob there, or the shadow
 * it casts? A shadow lies away from the light, longer the lower the light is.
 */
function _mobSeen(x, y, z, r) {
    if (!_viewFrustumValid) return true;
    let reach = r + MOB_SEEN_MARGIN;
    if (_shadows?.enabled && _atmos && _atmos.state.directStrength > 0.01) {
        const l = _atmos.state.lightDir;
        reach += Math.min(2 * r * Math.hypot(l[0], l[2]) / Math.max(l[1], 0.12), MOB_SHADOW_REACH);
    }
    _seenSphere.center.set(x, y, z);
    _seenSphere.radius = reach;
    return _viewFrustum.intersectsSphere(_seenSphere);
}

// Reused scratch so the bounding sphere below allocates nothing per chunk.
const _bsCenter = new THREE.Vector3();

// BufferAttribute.onUpload callback (`this` is the attribute): the GPU has the
// data, so the CPU copy can go.
function _releaseArray() { this.array = null; }

/** The WebGL component type of a typed array. */
function _glTypeOf(gl, a) {
    return a instanceof Float32Array ? gl.FLOAT : a instanceof Uint8Array ? gl.UNSIGNED_BYTE : a instanceof Int8Array ? gl.BYTE
         : a instanceof Uint16Array ? gl.UNSIGNED_SHORT : a instanceof Int16Array ? gl.SHORT : gl.UNSIGNED_INT;
}

/**
 * An opaque chunk geometry on buffers of our own (see _drawChunksDirect):
 * `geometry` hands them to Three.js for the shadow pass (GLBufferAttribute —
 * no second copy on the GPU), and `gl` is what the direct path draws from.
 * The arrays are not kept: nothing reads a chunk's vertices on the CPU.
 */
function _buildDirectGeometry(geo) {
    const gl = renderer.getContext();
    const buffer = (target, data) => {
        const b = gl.createBuffer();
        gl.bindBuffer(target, b);
        gl.bufferData(target, data, gl.STATIC_DRAW);
        return b;
    };
    // An index buffer bound while a vertex array is bound becomes part of it:
    // none may be, or Three.js's last one would draw with this chunk's indices.
    const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
    gl.bindVertexArray(null);
    const index = buffer(gl.ELEMENT_ARRAY_BUFFER, geo.indices);
    gl.bindVertexArray(prevVao);
    const count = geo.positions.length / 3;
    const attribs = [
        // name, buffer, components, type, normalised, bytes a component
        ['position', buffer(gl.ARRAY_BUFFER, geo.positions), 3, gl.FLOAT, false, 4],
        ['tint',     buffer(gl.ARRAY_BUFFER, geo.tints),     4, _glTypeOf(gl, geo.tints),   true, geo.tints.BYTES_PER_ELEMENT],
        ['uv',       buffer(gl.ARRAY_BUFFER, geo.uvs),       2, _glTypeOf(gl, geo.uvs),     true, geo.uvs.BYTES_PER_ELEMENT],
        ['nrm',      buffer(gl.ARRAY_BUFFER, geo.normals),   4, _glTypeOf(gl, geo.normals), true, geo.normals.BYTES_PER_ELEMENT],
    ];
    const idxType = _glTypeOf(gl, geo.indices), idxBytes = geo.indices.BYTES_PER_ELEMENT;
    const buf = new THREE.BufferGeometry();
    for (const [name, b, size, type, norm, bytes] of attribs) buf.setAttribute(name, new THREE.GLBufferAttribute(b, type, size, bytes, count, norm));
    buf.setIndex(new THREE.GLBufferAttribute(index, idxType, 1, idxBytes, geo.indices.length));
    _setChunkBounds(buf, geo);
    return {
        geometry: buf,
        gl: { attribs, index, type: idxType, bytes: idxBytes, count: geo.indices.length, vao: null, prog: null },
    };
}

/** Give back what _buildDirectGeometry made on the GPU. */
function _disposeDirect(g) {
    const gl = renderer?.getContext();
    if (!gl || !g) return;
    if (g.vao) gl.deleteVertexArray(g.vao);
    for (const a of g.attribs) gl.deleteBuffer(a[1]);
    gl.deleteBuffer(g.index);
    g.vao = null; g.prog = null;
}

function _buildGeometry(geo, transparent) {
    const buf  = new THREE.BufferGeometry();
    const pos  = transparent ? geo.transparentPositions : geo.positions;
    const tint = transparent ? geo.transparentTints     : geo.tints;
    const idx  = transparent ? geo.transparentIndices   : geo.indices;
    const uvs  = transparent ? geo.transparentUVs       : geo.uvs;
    const nrm  = transparent ? geo.transparentNormals   : geo.normals;

    // 24 bytes a vertex, packed by the mesher (engine/MeshFormat.js): the
    // colour and texture layer as four bytes, the uv as two shorts, and the
    // normal as four signed bytes (xyz, glow), all read normalised. Four bytes,
    // not three: Direct3D (ANGLE) has no three-byte vertex format, so three
    // would be converted on the CPU at every upload.
    //
    // Once on the GPU the arrays are dropped (_releaseArray). Nothing reads a
    // chunk's vertices on the CPU — collision and raycasts use the voxels, and
    // the bounds are set below — so keeping them doubled every chunk's memory
    // in the JavaScript heap, over a hundred megabytes at a long render
    // distance, and made every garbage collection longer.
    buf.setAttribute('position', new THREE.BufferAttribute(pos,  3).onUpload(_releaseArray));
    buf.setAttribute('tint',     new THREE.BufferAttribute(tint, 4, true).onUpload(_releaseArray));
    buf.setAttribute('uv',       new THREE.BufferAttribute(uvs,  2, true).onUpload(_releaseArray));
    buf.setAttribute('nrm',      new THREE.BufferAttribute(nrm,  4, true).onUpload(_releaseArray));
    buf.setIndex(new THREE.BufferAttribute(idx, 1).onUpload(_releaseArray));
    _setChunkBounds(buf, geo);
    return buf;
}

function _setChunkBounds(buf, geo) {
    // Set the bounding sphere from the chunk's known extent instead of letting
    // Three.js derive it lazily, which would scan every position on the main
    // thread the first time the chunk is considered for frustum culling.
    const yMin = geo.yMin ?? 0;
    const yMax = (geo.yMax ?? (CHUNK_SIZE_Y - 1)) + 1;
    const halfY = (yMax - yMin) * 0.5;
    _bsCenter.set(CHUNK_SIZE * 0.5, yMin + halfY, CHUNK_SIZE * 0.5);
    const halfXZ = CHUNK_SIZE * 0.5;
    buf.boundingSphere = new THREE.Sphere(
        _bsCenter.clone(),
        Math.sqrt(halfXZ * halfXZ * 2 + halfY * halfY),
    );

    return buf;
}

function _removeMeshes(key) {
    const entry = chunkMeshes.get(key);
    if (!entry) return;
    for (const mesh of [entry.opaque, entry.transparent]) {
        if (!mesh) continue;
        mesh.parent?.remove(mesh);
        mesh.geometry.dispose();
    }
    _disposeDirect(entry.gl);
    chunkMeshes.delete(key);
    _visDirty = true;       // what it hid may show now
    _shadows?.invalidate(entry.box);
    _far?.chunksChanged();
}

function _disposeAll() {
    _meshQueue.clear();
    _shadows?.invalidate();   // the next world starts from fresh shadows
    for (const key of [...chunkMeshes.keys()]) _removeMeshes(key);
    for (const key of [...chunkLights.keys()]) _disposeChunkLight(key);
    _selBlock = null;

    // The block atlas is rebuilt on every world load, so it has to be released
    // on every unload too — otherwise each world entered in a session leaves
    // another DataArrayTexture resident on the GPU.
    _blockTexArray?.dispose();
    _blockTexArray = null;
    _disposePrimers();
    _noBlockLight?.dispose();
    _noBlockLight  = null;
    chunkUniforms  = null;
}

// ── Persistence ───────────────────────────────────────────────────────────────

function _saveAll(final = false) {
    if (!(chunkManager?.worldId && worldClient?.connected)) return;
    // Someone else's world, online: the host's game keeps it. This only notes which chunks to ask the host for again.
    if (_remote) { chunkManager.saveAll(); return; }

    const client = worldClient;   // capture — quitWorld may null worldClient mid-save
    window.dispatchEvent(new CustomEvent('ww_saving', { detail: { active: true } }));

    chunkManager.saveAll();   // queues the batch onto the WebSocket send buffer
    if (!_guest) _savePendingEdits();
    _saveChests();
    _saveMobs();
    for (const key of [...worldState.edited]) _summariseEdited(key);
    _saveFarEdits();
    if (!_guest) _saveScreenshot(chunkManager.worldId, final);

    // Hide the indicator once the data has actually left the socket (buffer
    // drained), with a minimum visible time so fast saves still register, and a
    // hard timeout so a stalled socket never leaves the sign stuck on.
    const start = performance.now();
    const MIN_VISIBLE = 500;   // ms
    const MAX_WAIT    = 6000;  // ms
    const finish = () => window.dispatchEvent(new CustomEvent('ww_saving', { detail: { active: false } }));
    const poll = () => {
        const elapsed = performance.now() - start;
        const drained = !client.connected || client.bufferedAmount === 0;
        if ((drained && elapsed >= MIN_VISIBLE) || elapsed >= MAX_WAIT) { finish(); return; }
        setTimeout(poll, 100);
    };
    setTimeout(poll, 100);
}

// Wait for a WorldClient's send buffer to drain, then close it. Used on quit so
// the final batch of edits actually reaches the server before we disconnect.
function _flushAndCloseClient(client) {
    const start = performance.now();
    const poll = () => {
        if (!client.connected || client.bufferedAmount === 0 || performance.now() - start > 5000) {
            client.close();
            return;
        }
        setTimeout(poll, 100);
    };
    poll();
}

// Grab the current frame, downscale it, and upload it as the world's thumbnail.
/**
 * Request a world thumbnail.
 *
 * The capture itself has to happen in the same task as a render, because the
 * renderer no longer sets preserveDrawingBuffer (it costs a full-framebuffer
 * copy every frame). So this only flags the request; _render() performs the
 * capture immediately after the next draw, while the buffer is still valid.
 */
// A thumbnail is copied out of the frame, which waits for the graphics card
// to finish it: not with every save (one is made each time a menu opens), but
// at most once in THUMB_EVERY_MS — and always on the way out of the world.
const THUMB_EVERY_MS = 60000;
let _thumbAt = -Infinity;
function _saveScreenshot(worldId, final = false) {
    if (!renderer || !worldId) return;
    const now = performance.now();
    if (!final && now - _thumbAt < THUMB_EVERY_MS) return;
    _thumbAt = now;
    _pendingScreenshotWorldId = worldId;
}

let _pendingScreenshotWorldId = null;

// Live render stats, for the in-game FPS overlay and for automated smoke tests.
// Reading renderer.info is free — Three.js maintains it regardless.
window.__wwDebug = () => {
    if (!renderer) return null;
    const i = renderer.info;
    return {
        meshes:     chunkMeshes.size,
        // Chunk work outstanding: generation and mesh jobs in flight or held,
        // and finished meshes waiting to be installed. All zero once an area
        // has fully loaded.
        pending:    chunkManager ? chunkManager._pendingGen.size + chunkManager._pendingMesh.size + chunkManager._gated.size : 0,
        queued:     _meshQueue.size,
        meshInstalls: _meshInstalls,
        // Snapshot buffers handed out again after a worker gave them back (WorkerPool.takeBuffer).
        recycledBuffers: workerPool?.recycled ?? 0,
        player:    me?.position ? { x: +me.position.x.toFixed(1), y: +me.position.y.toFixed(1), z: +me.position.z.toFixed(1) } : null,
        // The scene pass alone, not the shadow, cloud or post-processing passes
        // (renderer.info resets on every render() call).
        drawCalls:  _frameStats.calls,
        tris:       _frameStats.tris,
        geometries: i.memory.geometries,
        textures:   i.memory.textures,
        programs:   i.programs?.length ?? 0,
        programTypes: i.programs?.map(p => `${p.type}#${p.id}`) ?? [],
        chunks:     worldState?.chunks.size ?? 0,
        renderDist: _renderDist,
        far:        _far?.info() ?? null,
        shadows:    _shadows?.level ?? 'off',
        shadowRedraws: _shadows?.redraws ?? 0,
        shadowCopies: _shadows?.copies ?? 0,
        mobs:       _entities?.mobCount ?? 0,
        mobsPosed:  _entities?.posed ?? 0,
        clouds:     _atmos?.clouds.level ?? _gfx.clouds,
        sky:        _atmos?.skyMode ?? _gfx.sky,
        atmosphere: _atmos?.info() ?? null,
        particles:  _particles?.level ?? _gfx.particles,
        terrainStyle: _terrainStyle,
        gentleRadius: _gentle,
        worldGen:   _worldGen,
        pixelRatio: renderer.getPixelRatio(),
        cameraFar:  camera?.far ?? null,
        fogNear:    chunkUniforms?.uFogNear.value ?? null,
        fogFar:     chunkUniforms?.uFogFar.value ?? null,
        eyeAdaptation: !!_post?.active,
        eyeAdaptationSupported: _post?.supported ?? null,
        handLight:  +_handLevel.toFixed(2),
        blockLitChunks: [...chunkLights.values()].filter(e => e.block).length,
        // What the camera cannot see (engine/Visibility.js): whether it is being
        // left out, the sections the last search reached, how many searches
        // there have been, and the share of the chunks' opaque triangles that
        // their draw ranges take in (before the view frustum).
        visibility: _visibilityInfo(),
    };
};

function _visibilityInfo() {
    let all = 0, drawn = 0, hidden = 0;
    for (const e of chunkMeshes.values()) {
        const s = e.sections;
        if (!s || !e.opaque) continue;
        all += s[SECTIONS];
        if (e.drawCount === 0) hidden++;
        else drawn += e.drawCount === Infinity ? s[SECTIONS] : e.drawCount;
    }
    return { on: _caveCull && !_visOff, reached: _secVis.reached, searches: _visRuns,
             hiddenChunks: hidden, drawnShare: all ? +(drawn / all).toFixed(3) : 1 };
}

/**
 * Where the memory of the loaded world is, in MB (diagnostics): voxels, the
 * CPU copies of the light volumes (the GPU holds each once more as a texture),
 * the chunk geometry on the GPU, and how many chunk meshes the last frame's
 * culling left visible.
 */
window.__wwMemory = () => {
    let voxels = 0, sky = 0, block = 0, opaque = 0, transparent = 0, geometry = 0;
    for (const c of worldState?.chunks.values() ?? []) voxels += c.byteLength;
    for (const e of chunkLights.values()) { sky += e.data?.byteLength ?? 0; block += e.block?.data.byteLength ?? 0; }
    for (const e of chunkMeshes.values()) {
        geometry += e.bytes;
        if (!_direct && e.opaque?.visible) opaque++;
        if (e.transparent?.visible) transparent++;
    }
    if (_direct) opaque = _drawList.length;
    const mb = (b) => +(b / 1048576).toFixed(1);
    return { chunks: worldState?.chunks.size ?? 0, voxelsMB: mb(voxels), skyLightMB: mb(sky), blockLightMB: mb(block),
             geometryMB: mb(geometry),
             visibleOpaque: opaque, visibleTransparent: transparent };
};

// The atmosphere, for poking at weather from the console and in diagnostics.
window.__wwAtmos = () => _atmos;

/**
 * Put a block (by name) at a world position, as an edit would — for the smoke
 * test and the console. Returns false with no world or an unknown name.
 */
window.__wwSetBlock = (x, y, z, name) => {
    const def = name === 'AIR' ? { id: 0 } : _blockReg?.getByName(name);
    if (!worldState || !chunkManager || !def) return false;
    worldState.setBlock(Math.floor(x), Math.floor(y), Math.floor(z), def.id);
    chunkManager.markEdited(Math.floor(x), Math.floor(z));
    return true;
};
/**
 * Put a mob (an entity id: 'cow', 'quiddle', …) at a world position — for
 * tests and the console. Returns its id, or null.
 */
window.__wwSpawnMob = (type, x, y, z, still = false) => {
    const id = _entities?._spawnMob(type, { x, y, z }) ?? null;
    // `still`: it stays where it is put, whatever it decides to do (a test that needs it there).
    if (still && id != null) { const mob = _entities._mobs.get(id); mob.def = { ...mob.def, speed: 1e-4 }; }
    return id;
};
/** Strike the mob nearest a point, as a blow from the player would — for tests. */
window.__wwHitMob = (x, y, z, damage) => _entities?.hitNearest({ x, y, z }, damage, 2) ?? 0;
/** Pose the mobs spawned from now on by the GPU (true, the default) or on the CPU (false): for comparing the two. */
window.__wwGpuPose = (on) => { if (_entities) _entities.gpuPose = !!on; return _entities?.gpuPose ?? null; };
/**
 * Each GPU-posed mob in view drawn as it is, and then in its place a twin
 * posed on the CPU — the same look, the same moment of the same animation —
 * in two frames drawn one straight after the other (diagnostics: the two
 * poses must look the same, shadows and all). Per mob: pixels that differ,
 * the largest difference, and how many pixels the mob covers.
 */
window.__wwPoseCheck = () => {
    if (!_entities || !renderer) return null;
    const gl = renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const grab = () => { _render(); const px = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
    const diff = (a, b) => { let n = 0, most = 0; for (let i = 0; i < a.length; i += 4) { const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]); if (d > most) most = d; if (d > 6) n++; } return { n, most }; };
    const update = _atmos?.update;
    if (_atmos) _atmos.update = () => {};
    const out = [];
    try {
        for (const mob of _entities._mobs.values()) {
            const inst = mob.inst;
            if (!inst?.gpu || inst.pending || !inst.mesh.visible) continue;
            const models = _entities.models;
            const twin = models.create(inst.name, inst.variant, mob.def.modelScale ?? 1, { skin: mob.def.skin ?? '' });
            twin.anim = inst.anim; twin.death = inst.death; twin.tint = inst.tint; twin.glow = inst.glow;
            const l = _entities.lightAt ? _entities.lightAt(mob.pos.x, mob.pos.y + 0.5, mob.pos.z) : 1;
            const dir = EntityManagerToModel(_entities.lightDir, mob.yaw);
            models.pose(inst, l, dir); models.pose(twin, l, dir);
            twin.mesh.position.copy(inst.mesh.position); twin.mesh.rotation.copy(inst.mesh.rotation);
            twin.mesh.layers.mask = inst.mesh.layers.mask;
            scene.add(twin.mesh);
            twin.mesh.visible = false; inst.mesh.visible = false;
            const none = grab();                                   // neither: what the mob covers
            inst.mesh.visible = true;
            const a = grab();                                      // posed by the GPU
            inst.mesh.visible = false; twin.mesh.visible = true;
            const b = grab();                                      // posed on the CPU
            inst.mesh.visible = true;
            scene.remove(twin.mesh); models.release(twin);
            out.push({ type: mob.typeId, covers: diff(none, a).n, ...diff(a, b) });
        }
    } finally { if (_atmos) _atmos.update = update; }
    return out;
};
function EntityManagerToModel(dir, yaw) { const c = Math.cos(yaw), s = Math.sin(yaw); return [dir[0] * c - dir[2] * s, dir[1], dir[0] * s + dir[2] * c]; }
/** Strike another player as a blow from this one would (PvP) — for tests. Returns whether there was anyone to strike. */
window.__wwStrike = (id, damage, far = false) => {
    const o = _otherPos.find(q => q.id === id);
    if (!o || !_pvp) return false;
    _strikePlayer({ id, x: o.x, y: o.y, z: o.z }, damage, far);
    return true;
};
/** What the mobs are doing (diagnostics): [{ id, type, state, x, y, z, health, onGround, aimed }]. */
window.__wwMobs = () => [...(_entities?._mobs.values() ?? [])].map(m => ({
    id: m.id, type: m.typeId, state: m.dying > 0 ? 'DYING' : m.state, health: m.health, onGround: m.onGround,
    x: +m.pos.x.toFixed(2), y: +m.pos.y.toFixed(2), z: +m.pos.z.toFixed(2), model: !!m.inst,
    aimed: m === _entities.highlight,       // under the player's crosshair, in reach and in plain sight
}));
/** The block id at a world position (0 = air or no world). */
// Sitting or lying down (test hooks): where, or null; and the view (0 the eyes, 1 behind, 2 in front).
window.__wwRest = () => (_rest ? { kind: _rest.kind, x: _rest.x, y: _rest.y, z: _rest.z } : null);
window.__wwHands = () => _hands;
window.__wwView = (m) => { if (Number.isInteger(m)) _camMode = Math.max(0, Math.min(2, m)); return _camMode; };
window.__wwBlockAt = (x, y, z) => worldState?.getBlock(Math.floor(x), Math.floor(y), Math.floor(z)) ?? 0;
/** Break the block at a world position as the player would, with what that brings (drops, a chest's contents) — for tests. */
window.__wwBreak = (x, y, z) => {
    const p = { x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) }, blockId = worldState?.getBlock(p.x, p.y, p.z) ?? 0;
    if (!blockId) return false;
    _breakBlock({ ...p, blockId, face: { x: 0, y: 1, z: 0 } });
    return true;
};
/** What is lying on the ground (diagnostics): [{ itemId, count }]. */
window.__wwDrops = () => (_entities?._drops ?? []).map(d => ({ itemId: d.itemId, count: d.count }));
/** Sky and block light levels (0..15) at a world position, as the CPU sees them. */
window.__wwLightAt = (x, y, z) => ({
    sky: +(Math.log(Math.max(_skyBrightnessAt(x, y, z), SKY_MIN)) / Math.log(SKY_FALLOFF)).toFixed(2),
    block: +_blockLevelAt(x, y, z).toFixed(2),
});
/** Eye Adaptation's current exposure (a GPU read: diagnostics only). */
window.__wwExposure = () => _post?.readback() ?? null;
/** Where the camera points (radians): for tests. */
window.__wwPadLook = () => ({ yaw, pitch });
/** Point the camera (radians): for screenshots in tests. */
window.__wwLook = (y, p) => { yaw = y; pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, p)); };
/** Move the player (creative: hovering there) — for tests and the console. */
window.__wwTeleport = (x, y, z) => {
    if (!me?.position) return false;
    if (_rest) _getUp();
    me.position = { x, y, z };
    if (_physics) { _physics.vel = { x: 0, y: 0, z: 0 }; if (_gameMode === 'CREATIVE') _physics.flying = true; }
    return true;
};

/** Draw the scene, then service a pending screenshot request in the same task. */
let _lastRenderMs = 0;
const _frameStats = { calls: 0, tris: 0 };

// The light the player holds (items' `heldLight`), eased as it changes hands.
let _handLevel = 0;
let _torchFlicker = 1;
let _flickerT = 0;
const HAND_OFFSET_Y = -0.25;   // a little below the eye

function _updateBlockLightUniforms(dt) {
    let want = 0;
    if (_inventory && _itemReg && !_isDead) {
        for (const s of [_inventory.getHotbar(_hotbarSlot), _inventory.offhand]) {
            const lvl = s ? (_itemReg.getItem(s.itemId)?.heldLight ?? 0) : 0;
            if (lvl > want) want = lvl;
        }
    }
    _handLevel += (want - _handLevel) * (1 - Math.exp(-dt * 10));
    if (_handLevel < 0.01) _handLevel = 0;
    // A gentle, uneven flicker; steady with Reduce Motion.
    _flickerT += dt;
    const t = _flickerT;
    _torchFlicker = _gfx.reduceMotion ? 1
        : 1 - 0.035 * (0.5 + 0.5 * (Math.sin(t * 7.3) * 0.5 + Math.sin(t * 11.9 + 1.3) * 0.3 + Math.sin(t * 23.1 + 2.1) * 0.2));
    if (!chunkUniforms) return;
    chunkUniforms.uHandLight.value.set(0, HAND_OFFSET_Y, 0, _handLevel);
    const bl = _explosions?.light, cp = camera?.position;
    if (bl && bl.w > 0 && cp) chunkUniforms.uBlast.value.set(bl.x - cp.x, bl.y - cp.y, bl.z - cp.z, bl.w);
    else chunkUniforms.uBlast.value.w = 0;
    chunkUniforms.uTorchFlicker.value = _torchFlicker;
    chunkUniforms.uGlowBoost.value = _post?.active ? GLOW_HDR : 1;
}

// ── The camera in the water ──────────────────────────────────────────────────
// The surface of the water over the camera, and what the shaders are told of
// it (UNDER_GLSL: uUnder, uUnderColor, uCamFwd). The camera has a
// lens UNDER_LENS in front of it, so it is "in" the water a little before the
// eye is: with the eyes at the waterline the view is split across it.

const UNDER_WATER = [0.05, 0.22, 0.29];     // the colour of the water, lit by full daylight (display values)
const _viewFwd = new THREE.Vector3();
let _underT = 0;

/** The water's surface over the camera's column (world y), or null where the lens is not in water. */
function _cameraWaterSurface() {
    if (!worldState || !_blockReg) return null;
    const p = camera.position, x = Math.floor(p.x), z = Math.floor(p.z);
    const reach = UNDER_LENS * 0.75;
    let by = null;
    for (let y = Math.floor(p.y + reach); y >= Math.floor(p.y - reach); y--) {
        if (_blockReg.isLiquid(worldState.getBlock(x, y, z))) { by = y; break; }
    }
    if (by === null) return null;
    for (let k = 0; k < 96 && _blockReg.isLiquid(worldState.getBlock(x, by + 1, z)); k++) by++;
    const top = by + (_blockReg.fluidHeight(worldState.getBlock(x, by, z)) ?? 1);
    return p.y - top < reach ? top : null;
}

/** Is the player's head (the eyes) under the water? (Sounds go dull.) */
/** The water at (x, y, z): its block if it is water, or the water in the low ground there (WaterSimulator), or 0. */
const _isLiquidId = (id) => _blockReg.isLiquid(id);
function _fluid(x, y, z) { return worldState.fluidAt(x, y, z, _isLiquidId); }

function _eyeUnderWater() {
    if (!worldState) return false;
    const p = me.position, eye = p.y + CAMERA_HEIGHT;
    const x = Math.floor(p.x), z = Math.floor(p.z), by = Math.floor(eye);
    const id = _fluid(x, by, z);
    if (!_blockReg.isLiquid(id)) return false;
    if (_blockReg.isLiquid(_fluid(x, by + 1, z))) return true;
    return eye - by < (_blockReg.fluidHeight(id) ?? 1);
}

// ── Rings and splashes on the water ──────────────────────────────────────────
// Whatever swims on the water — the player, the others, a mob — leaves rings
// spreading over its surface (the chunk shader draws them: uRipples, in both
// Surfaces settings), and whatever goes into it at speed throws up a splash
// (Particles.splash) and a big ring; under it, bubbles rise (Particles.bubbles).

const _ripples = [];        // { x, z, t, amp }, the newest last
let _rippleClock = 0;
let _swimFxT = 0, _bubbleT = 1, _wasWet = false, _lastVy = 0, _lastSurface = NaN;
const SWIM_FX_REACH = 64;   // blocks from the camera: nothing of the kind is made further off

/** A ring spreading over the water from (x, z), as strong as `amp` (0 … 1.5). */
function _ripple(x, z, amp) {
    if (!camera || Math.abs(x - camera.position.x) > SWIM_FX_REACH || Math.abs(z - camera.position.z) > SWIM_FX_REACH) return;
    _ripples.push({ x, z, t: _rippleClock, amp });
    if (_ripples.length > 64) _ripples.shift();
}

/** Something meets the water at (x, y, z) — y its surface — as hard as `strength` (0 … 1): drops thrown up, and a big ring. */
function _splash(x, y, z, strength) {
    _ripple(x, z, Math.min(1.5, 0.7 + strength));
    if (!_particles || !camera || Math.hypot(x - camera.position.x, z - camera.position.z) > SWIM_FX_REACH) return;
    const l = Math.min(1, _lightAt(x, y + 0.5, z));
    _particles.splash(x, y, z, strength, [0.42 * l, 0.6 * l, 0.68 * l]);
}

/** The colour bubbles are, where they are. */
function _bubbleColour(x, y, z) {
    const l = Math.min(1, _lightAt(x, y, z));
    return [0.35 * l, 0.42 * l, 0.48 * l];
}

/** Is the point in water (under the surface of the block of it there)? For the bubbles and drops. */
function _pointInWater(x, y, z) {
    if (!worldState) return false;
    const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
    const id = _fluid(bx, by, bz);
    if (!_blockReg.isLiquid(id)) return false;
    return y - by < (_blockReg.fluidHeight(id) ?? 1) || _blockReg.isLiquid(_fluid(bx, by + 1, bz));
}

/** The top of the water over (x, y, z) within `reach` blocks, or NaN. */
function _surfaceOver(x, y, z, reach = 3) {
    const bx = Math.floor(x), bz = Math.floor(z);
    let by = Math.floor(y);
    if (!_blockReg.isLiquid(_fluid(bx, by, bz))) return NaN;
    for (let k = 0; k < reach; k++) {
        if (!_blockReg.isLiquid(_fluid(bx, by + 1, bz))) return by + (_blockReg.fluidHeight(_fluid(bx, by, bz)) ?? 1);
        by++;
    }
    return NaN;
}

/** Another body in the water (a mob, another player): rings as it swims, a splash going in, bubbles from a fish. */
function _bodySwims(x, y, z, speed, aquatic, entered, h = 1.8) {
    if (!camera || Math.abs(x - camera.position.x) > SWIM_FX_REACH || Math.abs(z - camera.position.z) > SWIM_FX_REACH) return;
    const S = _surfaceOver(x, y + 0.2, z, Math.ceil(h) + 1);
    const atTop = S === S && y + h + 0.4 > S;
    const size = Math.max(0.35, Math.min(1, h / 1.6));
    if (atTop) {
        if (entered > 0) _splash(x, S, z, Math.min(1, entered / 12) * size);
        else _ripple(x, z, (speed > 0.3 ? 0.22 + 0.1 * Math.min(speed, 3) : 0.12) * size);
    }
    if (aquatic && !atTop && Math.random() < 0.3) _particles?.bubbles(x, y + 0.2, z, 2, _bubbleColour(x, y, z));
}

/** The player's own swimming: a splash going in (and coming out in a leap), rings as they swim, bubbles under the water. */
function _tickSwimFx(dt, result) {
    if (!worldState || !_physics) return;
    const p = me.position, v = _physics.vel, wet = !!result.inWater, S = _physics.surface;
    if (wet !== _wasWet) {
        if (wet && _lastVy < -2.5 && !_rest) {
            const top = _surfaceOver(p.x, p.y + 0.5, p.z, 4);
            _splash(p.x, top === top ? top : p.y + 0.5, p.z, Math.min(1, -_lastVy / 14));
        } else if (!wet && v.y > 3 && _lastSurface === _lastSurface) _splash(p.x, _lastSurface, p.z, 0.3);
        _wasWet = wet;
    }
    _lastVy = v.y;
    _lastSurface = S;
    if (!wet || _gameMode === 'SPECTATOR') return;
    const sp = Math.hypot(v.x, v.z);
    // At the surface: rings as the player swims, and a gentle one now and then floating still.
    if (S === S && p.y + 1.1 > S - 0.5) {
        _swimFxT -= dt;
        if (_swimFxT <= 0) {
            _swimFxT = sp > 0.6 ? 0.28 : 1.2;
            _ripple(p.x, p.z, sp > 0.6 ? 0.4 + 0.12 * Math.min(sp, 4) : 0.22);
            if (sp > 2.5) _particles?.splash(p.x, S, p.z, 0.15, [0.5, 0.65, 0.72]);
        }
    }
    // Under it: a breath of bubbles now and then, and more as the player swims.
    if (_eyeUnderWater()) {
        _bubbleT -= dt * (1 + Math.min(3, sp + Math.abs(v.y)));
        if (_bubbleT <= 0) {
            _bubbleT = 1.4 + Math.random();
            const ey = p.y + CAMERA_HEIGHT - 0.2;
            _particles?.bubbles(p.x - Math.sin(yaw) * 0.35, ey, p.z - Math.cos(yaw) * 0.35, 3 + Math.round(Math.random() * 3), _bubbleColour(p.x, ey, p.z));
        }
    }
}

function _updateRipples(dt) {
    _rippleClock += dt;
    while (_ripples.length && _rippleClock - _ripples[0].t > RIPPLE_LIFE) _ripples.shift();
    const u = chunkUniforms?.uRipples?.value;
    if (!u || !camera) return;
    const c = camera.position;
    let k = 0;
    for (let i = _ripples.length - 1; i >= 0 && k < RIPPLE_N; i--) {
        const r = _ripples[i], age = _rippleClock - r.t, f = 1 - age / RIPPLE_LIFE;
        u[k++].set(r.x - c.x, r.z - c.z, 0.08 + age * RIPPLE_SPEED * (0.75 + 0.25 * Math.min(1, r.amp)), r.amp * f * f);
    }
    for (; k < RIPPLE_N; k++) u[k].w = 0;
}

function _updateUnderwater(dt) {
    _updateRipples(_paused ? 0 : dt);
    if (!_atmos) return;
    const u = _atmos.uniforms, S = _cameraWaterSurface();
    _underT = (_underT + dt) % 3600;
    const v = u.uUnder.value;
    v.set(S === null ? 0 : S - camera.position.y, S === null ? 0 : 1, UNDER_LENS, _underT);
    if (S !== null) {
        camera.getWorldDirection(_viewFwd);
        u.uCamFwd.value.copy(_viewFwd);
        // The water is as light as the sky light that reaches it, and darker the deeper the camera is.
        const sky = _skyBrightnessAt(camera.position.x, Math.min(camera.position.y, S - 0.1), camera.position.z);
        const amb = _atmos.state.ambient, day = (amb[0] * 0.3 + amb[1] * 0.59 + amb[2] * 0.11);
        const deep = Math.exp(-Math.max(0, S - camera.position.y) / 28);
        const k = Math.max(0.035, Math.min(1.2, day * sky * deep * 1.15));
        u.uUnderColor.value.set(UNDER_WATER[0] * k, UNDER_WATER[1] * k, UNDER_WATER[2] * k);
    }
    _underView?.update(dt, S !== null && camera.position.y < S + 0.02, !!_gfx.reduceMotion);
}

function _render() {
    _tintTick();
    // Its shaders are still being made ready (the loading screen is up): drawn now, it would wait on each.
    // (For 20 s at most: never a world left undrawn by a load that went wrong on the way.)
    if (_warming && performance.now() - _warming < 20000) return;
    // A screenshot is drawn at the screen's own resolution, whatever Resolution
    // says (and without the hands and the glow on the block looked at).
    if (_shotWanted && renderer) {
        _shotWanted = false;
        _shooting = true;
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    }
    const now = performance.now();
    const dt  = _lastRenderMs ? Math.min((now - _lastRenderMs) / 1000, 0.1) : 0;
    _lastRenderMs = now;
    _updateBlockLightUniforms(dt);
    _drawConnectors();
    _updateSelectUniform(dt);
    if (_atmos) {
        // Sky and fog follow the sky light where the camera is (eased inside the
        // atmosphere). Underground the sky cannot be seen, and a bright sky
        // colour would show through the tiniest gap between triangles and fade
        // distant tunnels to blue instead of into the dark.
        // (Paused, the storm stands still with the rest: no time passes for it.)
        const strikeAt = _strikeTarget();
        _atmos.update(_paused ? 0 : dt, {
            camera, paused: _paused,
            px: me.position.x, py: me.position.y, pz: me.position.z,
            strikeX: strikeAt?.x, strikeZ: strikeAt?.z,
            skyLight: worldState ? _skyBrightnessAt(camera.position.x, camera.position.y, camera.position.z) : 1,
            // Clouds fade out a little beyond the terrain fog, never before it.
            fade: Math.max(_viewChunksOut() * CHUNK_SIZE * 1.6, 160),
            fog: scene.fog, background: scene.background,
        });
        _shadows?.setLightDir(_atmos.state.lightDir);
    }
    // No direct light (night between moonrise and moonset, or twilight): no
    // shadow to cast, so skip the depth pass.
    const directLight = _atmos ? _atmos.state.directStrength > 0.01 : true;
    _drainMeshQueue();
    _far?.update(camera.position.x, camera.position.z, _renderDist, chunkMeshes, !_loadGateDone);
    if (_shadows?.enabled && chunkUniforms && directLight) {
        _shadows.update(scene, camera.position, _entities?.shadowCasters() ?? null);
    }
    camera.updateMatrixWorld();
    _updateUnderwater(dt);
    _atmos?.prerender(renderer, camera);
    _updateVisibility(now / 1000);
    _viewChunks(camera);
    // Eye Adaptation: the scene goes into PostFX's linear half-float target,
    // which then meters, adapts, blooms and puts the frame on the canvas.
    const post = !!_post?.active;
    if (_atmos) _atmos.uniforms.uLinearOut.value = post;
    if (post) _post.begin();
    _viewPass = true;
    try { renderer.render(scene, camera); }
    finally { _viewPass = false; }
    // (With the chunks drawn directly, which Three.js does not count.)
    _frameStats.calls = renderer.info.render.calls + _directStats.calls;
    _frameStats.tris  = renderer.info.render.triangles + _directStats.tris;
    // The camera in the water: its wash, light and waterline, and drops on the lens (Underwater.js).
    if (_underView?.wanted) _underView.render(renderer, camera);
    // The player's hands, over everything (their own camera; not in a screenshot).
    if (!_shooting) _hands?.render(renderer, camera.aspect);
    if (post) {
        if (_atmos) _atmos.uniforms.uLinearOut.value = false;
        _post.end(dt);
    }
    if (_shooting) {
        _shooting = false;
        _saveScreenshotFile();
        _applyPixelRatio();
    }
    if (_pendingScreenshotWorldId !== null) {
        const worldId = _pendingScreenshotWorldId;
        _pendingScreenshotWorldId = null;
        _capturePendingScreenshot(worldId);
    }
    if (_grabFrame !== null) {
        const resolve = _grabFrame;
        _grabFrame = null;
        try {
            const src = renderer.domElement, c = document.createElement('canvas');
            c.width = src.width; c.height = src.height;
            const ctx = c.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(src, 0, 0);
            resolve(ctx.getImageData(0, 0, c.width, c.height));
        } catch { resolve(null); }
    }
}

// ── Screenshots ──────────────────────────────────────────────────────────────
// F2, the pause menu's Screenshot, or a controller's View button: the next
// frame is drawn at full resolution and kept as a PNG — by the game's own
// server, in its screenshots folder; where there is none to keep it (a guest
// from the network: the server is someone else's), handed over as a download.
let _shotWanted = false, _shooting = false;
function _takeScreenshot() { if (renderer && worldState) _shotWanted = true; }
window.addEventListener('ww_screenshot', _takeScreenshot);

function _saveScreenshotFile() {
    let copy;
    try {
        // Copied now: the canvas does not keep its picture past this task.
        const src = renderer.domElement;
        copy = document.createElement('canvas');
        copy.width = src.width; copy.height = src.height;
        copy.getContext('2d').drawImage(src, 0, 0);
    } catch { _notice('The screenshot could not be taken'); return; }
    const world = String(_worldName || 'Wonder World');
    copy.toBlob(async (blob) => {
        if (!blob) { _notice('The screenshot could not be taken'); return; }
        window.dispatchEvent(new CustomEvent('ww_screenshotTaken'));
        try {
            if (window.__wwLanGuest) throw new Error('not ours');
            const res = await fetch(`${SERVER_URL}/api/screenshots?world=${encodeURIComponent(world)}`, { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: blob });
            if (!res.ok) throw new Error(String(res.status));
            const r = await res.json();
            _notice(`Screenshot saved: ${r.file}`);
            return;
        } catch { /* given as a download instead */ }
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${world} screenshot.png`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        _notice('Screenshot saved');
    }, 'image/png');
}

/**
 * The next frame drawn, as ImageData (a Promise) — for tests that compare
 * frames in the page. Read in the task that draws it, as the thumbnail is:
 * the canvas does not keep its picture.
 */
let _grabFrame = null;
window.__wwGrabFrame = () => new Promise((resolve) => { _grabFrame = resolve; });

function _capturePendingScreenshot(worldId) {
    try {
        const src = renderer.domElement;
        // Big enough for the world list's large card (about a third of the screen across); it was 320.
        const w = Math.min(960, src.width);
        const h = Math.max(1, Math.round(w * (src.height / src.width)));
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const cx = c.getContext('2d');
        cx.imageSmoothingQuality = 'high';
        cx.drawImage(src, 0, 0, w, h);
        const dataUrl = c.toDataURL('image/jpeg', 0.82);
        fetch(`${SERVER_URL}/api/worlds/${worldId}/screenshot`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ dataUrl }),
        }).catch(() => { /* offline — ignore */ });
    } catch { /* canvas tainted or not ready — ignore */ }
}

async function _savePlayerState() {
    if (!chunkManager?.worldId) return;
    const state = {
        position: { ...me.position },
        rotation: { yaw, pitch },
        health:   me.health,
        hunger:   me.hunger,
        energy:   me.energy,
        inventory: _inventory?.toJSON() ?? null,
        // Where dying brings this player back to (null: not found yet — the world's spawn, worked out when wanted).
        spawn: _worldSpawn,
        // The bed they last lay in: where dying brings them back to while it stands.
        bed: _bedSpawn,
        // The clock and the weather are the world's, kept with its owner.
        atmosphere: !_guest && _atmos?.active ? _atmos.toJSON() : null,
    };
    if (_remote) { online.session?.saveState(state); return; }
    try {
        await fetch(_stateUrl(chunkManager.worldId), {
            // It must outlive the page: a split screen's pane is taken away as its player leaves.
            method: 'PUT', keepalive: true,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(state),
        });
    } catch { /* offline */ }
}

// ── Weather on the player ─────────────────────────────────────────────────────

/**
 * What the weather does to the player's movement: a tornado's pull, a gale
 * leaning on them, and ice from freezing rain underfoot. Only out in the open —
 * shelter (anything overhead) cuts the wind and keeps the ground dry.
 */
function _applyWeatherToPlayer() {
    const ext = _physics.external, pu = _atmos?.push;
    ext.x = pu?.x ?? 0; ext.y = pu?.y ?? 0; ext.z = pu?.z ?? 0;
    // Ice underfoot is slippery whatever the weather (a block's `slippery`).
    const p = me.position, fx = Math.floor(p.x), fz = Math.floor(p.z);
    const under = worldState.getBlock(fx, Math.floor(p.y - 0.2), fz) || worldState.getBlock(fx, Math.floor(p.y - 1.2), fz);
    const icy = under > 0 ? _blockReg.get(under).slippery ?? 0 : 0;
    _physics.slip = icy;
    if (!_atmos || _gameMode === 'SPECTATOR') return;
    const open = _skyBrightnessAt(p.x, p.y + 1, p.z) >= 0.99;
    if (!open) return;
    const w = _atmos.wind, ws = Math.hypot(w[0], w[1]);
    if (ws > 12) {
        const k = (ws - 12) / ws * 0.35;
        ext.x += w[0] * k; ext.z += w[1] * k;
    }
    _physics.slip = Math.max(icy, _atmos.ice);
}

/**
 * Mobs and the other players push the player out of where they stand, as the
 * player pushes them (EntityManager._push): it joins the walking target, so a
 * player walking into a cow slows and squeezes past, and one standing still
 * is moved aside.
 */
function _pushPlayer() {
    if (!_entities || _rest || _isDead || _gameMode === 'SPECTATOR') return;
    const p = me.position, v = _entities.pushOn(p.x, p.y, p.z, _otherPos), ext = _physics.external;
    ext.x += v.x; ext.z += v.z;
}

/** A lightning strike landed at (x, y, z): hurt what is standing next to it. */
function _onLightningStrike(x, y, z) {
    if (!worldState || _spawnPending) return;
    const p = me.position;
    const d = Math.hypot(p.x - x, (p.y - y) * 0.5, p.z - z);
    if (d < 4) _applyDamage(4 + Math.round(12 * (1 - d / 4)));
    _entities?.hitNearest({ x, y, z }, 15, 3);
}

// ── Other players ─────────────────────────────────────────────────────────────
//
// Every world played through the server is a session there (engine/
// Multiplayer.js, server/multiplayer.js). Each game holds the whole world and
// runs its own player. What it tells the rest: where its player is (fifteen
// times a second), every block it changes, and — the host's only — the mobs,
// the clock and the weather. What it hears, it shows: the other players
// (Players.js), their blocks, the host's mobs. Alone, nothing is sent but the
// blocks, which the session keeps for whoever joins later.

const STATE_HZ = 15, MOB_SEND = 0.1, MOB_LOOKS = 2, ATMOS_SEND = 2;
let _mpStateT = 0, _mpMobT = 0, _mpLookT = 0, _mpAtmosT = 0, _mpAtmosWall = 0;
let _mobFull = false;          // someone has just joined: the next mob snapshot says what every mob looks like
let _mpApplying = false;       // a block is being put down because another game said so: do not say it back
let _swings = 0;               // blows begun, for the others to see each one
const _otherPos = [];

/** Where this player's state in this world is kept: the owner's file, or a guest's own. */
function _stateUrl(worldId) {
    return `${SERVER_URL}/api/worlds/${worldId}/player-state${_guest ? `?player=${encodeURIComponent(_stateKey)}` : ''}`;
}

/** The player's arm swings, here and on everyone else's screen. */
function _swingArm() {
    if (_playerModel?.swing()) _swings++;
    _hands?.swing();
}

function _notice(text) {
    window.dispatchEvent(new CustomEvent('ww_notice', { detail: { text } }));
}

/** Another game changed a block. */
function _applyRemoteBlock(x, y, z, b, quiet = false) {
    if (!worldState) return;
    const was = quiet ? 0 : worldState.getBlock(x, y, z);
    _mpApplying = true;
    const here = worldState.setBlock(x, y, z, b);       // not loaded here: kept, and put down when the chunk comes
    _mpApplying = false;
    if (!here) return;
    chunkManager?.markEdited(x, z);
    if (quiet) return;
    const at = { x: x + 0.5, y: y + 0.5, z: z + 0.5 };
    const from = was > 0 ? _blockReg.get(was) : null, to = b > 0 ? _blockReg.get(b) : null;
    // Opened or shut by them: the door's own sound, as they hear it.
    if (from?.use && to && (from.use.toggle === to.name || from.use.away === to.name)) _toggleSound(from, to, at, 0.7);
    else if (b === 0 && was > 0) _sounds?.blockBroken(from, at, 0.7);
    else if (b > 0 && !_blockReg.isLiquid(b)) _sounds?.blockPlaced(to, at, 0.6);
}

function _playerCasters() {
    if (!_entities) return;
    _entities.extraCasters = [(out, o) => _playerModel?.caster(out, o), ...(_others?.casters() ?? [])];
}

/**
 * Join the world's session; resolves with the server's welcome, or null (no server: playing alone and unseen).
 * `session`: an online room already in hand (Online.js) instead of the game's own server — see *Online*, below.
 */
async function _joinSession(worldId, session = null) {
    const mp = _mp = session ?? new Multiplayer(WS_URL);
    mp.onJoined = (p) => {
        _others?.add(p);
        _playerCasters();
        _mobFull = true; _mpStateT = _mpMobT = _mpAtmosT = 0;      // tell the newcomer everything now
        _notice(`${_label(p)} joined`);
        _chatShow({ kind: 'sys', text: `${_label(p)} joined.` });
        if (_ops.has(p.key)) _ops.set(p.key, p.name);          // an operator, under whatever name they have now
        if (!_guest && _opKeys.size) _sayTo(mp, p.id, { t: 'ops', keys: [..._opKeys] });
    };
    mp.onLeft = (id) => {
        const gone = _others?.map.get(id), name = gone ? _label(gone) : '';
        _others?.remove(id);
        _sleepers.delete(id);
        _entities?.dropOwner(id);                          // the mobs their game was running went with it
        _playerCasters();
        if (name) { _notice(`${name} left`); _chatShow({ kind: 'sys', text: `${name} left.` }); }
    };
    mp.onState = (id, s) => _others?.state(id, s);
    mp.onProfile = (p) => _others?.profile(p);
    mp.onBlock = (x, y, z, b) => _applyRemoteBlock(x, y, z, b);
    // Online, the host's game settles what a block is when players disagree: what this block is here, or null where no chunk is loaded.
    mp.blockAt = (x, y, z) => worldState?.chunks.has(`${x >> 4},${z >> 4}`) ? worldState.getBlock(x, y, z) : null;
    mp.onDown = (down) => _notice(down ? 'Connection lost — reconnecting…' : 'Reconnected');
    mp.onAtmos = (a) => {
        if (mp.isHost) return;
        _atmos?.sync(a);
        // The rules of the world come with its clock: whether players can hurt each other.
        if (typeof a?.pvp === 'boolean' && a.pvp !== _pvp) { _pvp = a.pvp; window.dispatchEvent(new CustomEvent('ww_rules', { detail: { pvp: _pvp } })); }
    };
    mp.onMsg = (from, d) => {
        // Said to one player, on a line everyone hears (OnlineSession: a guest to another guest).
        if (d?.to !== undefined && d.to !== mp.id) return;
        switch (d?.t) {
            case 'mobs':                                   // the mobs another game runs
                _entities?.applySnapshot(from, d);
                break;
            case 'mobgive':                                // a mob that is nearer this player now: this game's to run
                _entities?.adopt(d.m);
                break;
            case 'mobsleep':                               // a mob another game's player has left behind: the owner's game keeps it
                if (!_guest) _entities?.store(d.m);
                break;
            case 'hit': {                                  // another player's blow on a mob this game runs
                const o = _others?.map.get(from);
                if (o) _entities?.hitById(d.id, d.dmg, { id: from, x: o.x, y: o.y, z: o.z });
                break;
            }
            case 'attack':                                 // a mob's blow, to the player it fell on
                window.dispatchEvent(new CustomEvent('ww_mobAttack', { detail: { damage: d.dmg } }));
                break;
            case 'drops':                                  // what a mob this player killed left behind
                if (d.pos && [d.pos.x, d.pos.y, d.pos.z].every(Number.isFinite)) {
                    for (const [itemId, n] of Array.isArray(d.items) ? d.items.slice(0, 16) : []) {
                        if (_itemReg?.hasItem(itemId) && n > 0 && n <= 64) _entities?.dropItem(d.pos, itemId, n | 0);
                    }
                }
                break;
            case 'chest': case 'chest?': case 'chestTake': case 'chestTaken':
                _chestMsg(mp, from, d);
                break;
            case 'chat': case 'cmd': case 'sys': case 'act': case 'ops':
                _chatMsg(mp, from, d);
                break;
            case 'bolt':                                   // the host's lightning: the same bolt, here
                if (from === mp.hostId) _atmos?.bolt(d.x, d.z, d.c, d.s);
                break;
            case 'pvp':                                    // another player's blow, on this one
                _struckBy(from, d);
                break;
            case 'wset':                                   // what the world did near a guest's player (the host's to do)
                _worldSetFrom(from, d);
                break;
            case 'struct':                                 // a structure the host or an operator is building (a part of it)
                _structPart(mp, from, d);
                break;
            case 'boom':                                   // a bomb went off
                _boom(d.x + 0.5, d.y + 0.5, d.z + 0.5, d.r);
                break;
            case 'sleep':                                  // a player has gone to bed (the host counts them)
                if (mp.players.has(from)) _sleeper(from);
                break;
            case 'wake':                                   // … and has got up again
                if (!_guest) _sleepers.delete(from);
                break;
            case 'cut':                                    // everyone is in bed: the clock cuts forward (the host says so)
                if (from === mp.hostId && d.h > 0 && d.h <= 24 && Number.isFinite(d.at)) _shutEyes(d.h, d.at);
                break;
            case 'died':                                   // somebody died; by whose hand, if by anyone's
                if (mp.players.has(from)) {
                    const by = d.by === mp.id ? _myLabel() : mp.players.has(d.by) ? _labelOf(d.by) : '';
                    _chatShow({ kind: 'sys', text: by ? `${_labelOf(from)} was slain by ${by}.` : `${_labelOf(from)} died.` });
                }
                break;
        }
    };
    mp.onClosed = (reason) => {
        if (_mp !== mp) return;
        if (mp.online && !_guest) {
            // The host's own online room has gone (the line was lost for good):
            // the world is here and plays on, back on the game's own server.
            goOffline().catch(() => { /* playing alone and unseen */ });
            window.dispatchEvent(new CustomEvent('ww_onlineEnded', { detail: { reason } }));
            return;
        }
        window.dispatchEvent(new CustomEvent('ww_sessionClosed', { detail: { reason } }));
    };

    const welcome = await mp.join({ worldId, clientId: _stateKey || 'owner', name: _playerName, skin: _skin, key: _playerKey });
    if (_mp !== mp) return null;                           // the world was left meanwhile
    _joinRefused = welcome ? '' : String(mp.refused ?? '');
    if (!welcome) { _mp = null; return null; }
    if (!_entities || !worldState) return welcome;

    // (onSet is called before the block is changed, so getBlock still says what it was.)
    worldState.onSet = (x, y, z, id) => { if (!_mpApplying) mp.block(x, y, z, id, worldState.getBlock(x, y, z)); };
    for (let i = 0, e = welcome.edits ?? []; i + 3 < e.length; i += 4) _applyRemoteBlock(e[i], e[i + 1], e[i + 2], e[i + 3], true);
    _others?.dispose();
    _others = new RemotePlayers(scene, _entities.models);
    _others.onStep = _otherStep;
    for (const p of welcome.players ?? []) _others.add(p);
    _playerCasters();
    // Each game runs the mobs nearest its own player and shows the rest
    // (EntityManager: *With other players*). What crosses goes to one player.
    _entities.owner = mp.id;
    _entities.onRemoteHit = (pid, id, dmg) => _sayTo(mp, pid, { t: 'hit', id, dmg });
    _entities.onRemoteAttack = (pid, dmg) => _sayTo(mp, pid, { t: 'attack', dmg });
    _entities.onRemoteDrops = (pid, pos, items) => _sayTo(mp, pid, { t: 'drops', pos, items });
    _entities.onGive = (pid, m) => _sayTo(mp, pid, { t: 'mobgive', m });
    _entities.onSleep = (m) => { if (mp.hostId && mp.hostId !== mp.id) _sayTo(mp, mp.hostId, { t: 'mobsleep', m }); };
    // The storm is the host's: its lightning is told to everyone, and a guest's game makes none.
    if (_atmos) {
        _atmos.guest = !mp.isHost;
        _atmos.onBolt = mp.isHost ? (x, z, cloud, seed) => { if (!mp.alone) mp.all({ t: 'bolt', x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, c: cloud ? 1 : 0, s: seed }); } : null;
    }
    if (mp.online && mp.isHost) _serveGuests(mp);
    return welcome;
}

/**
 * Say something to one player. The game's own server carries it between any
 * two (Multiplayer.to); an online room has a line from each guest to the host
 * and from the host to each guest, and none between two guests — that goes on
 * the line everyone hears, marked for whom (`to`), and the rest let it pass.
 */
function _sayTo(mp, pid, d) {
    if (!mp.online || mp.isHost) mp.to(pid, d);
    else if (pid === mp.hostId) mp.host(d);
    else mp.all({ ...d, to: pid });
}

/** Once a frame: show the others, and tell them what is new here. */
function _mpTick(dt) {
    const mp = _mp;
    if (!mp || mp.id === 0 || !_physics) return;
    if (_others) {
        _others.onSwim ??= (x, y, z, speed, entered) => _bodySwims(x, y, z, speed, false, entered ? 8 : 0, 1.8);
        _others.update(dt, _lightAt, _atmos?.state.lightDir ?? null, _gfx.shadows !== 'off');
        if (_entities) _entities.others = _others.positions(_otherPos);
    }
    if (mp.alone) return;
    _mpStateT -= dt;
    if (_mpStateT <= 0) {
        _mpStateT = 1 / STATE_HZ;
        mp.state(packState(me.position, yaw, pitch, Math.hypot(_physics.vel.x, _physics.vel.z), {
            onGround: _physics.onGround, inWater: _physics.inWater, dead: _isDead,
            hidden: _gameMode === 'SPECTATOR' || _spawnPending, swings: _swings, hurt: Math.min(1, _damageFade * 1.5),
            sneak: _physics.crouching, sit: _rest?.kind === 'sit', lie: _rest?.kind === 'lie', body: _rest?.bodyYaw ?? 0,
        }));
    }
    if (mp.alone || !_entities) return;
    // The mobs this game runs, to the games near enough to see them. What
    // each looks like goes with the first word of it, and with all of them
    // every so often: a player who has only just come near has not been told.
    _mpMobT -= dt;
    _mpLookT -= dt;
    if (_mpMobT <= 0 && _entities.hasWord) {
        _mpMobT = MOB_SEND;
        if (_mpLookT <= 0) { _mobFull = true; _mpLookT = MOB_LOOKS; }
        mp.all({ t: 'mobs', ..._entities.snapshot(_mobFull) });
        _mobFull = false;
    }
    if (!mp.isHost) return;
    // By the clock on the wall, not by the frames drawn: `dt` is at most a tenth of a second a frame, and a
    // host whose window is in the background draws a frame a second — its guests heard of its weather, and
    // of its tornado, once in twenty seconds.
    const wall = performance.now();
    _mpAtmosT -= Math.min(5, (wall - (_mpAtmosWall || wall)) / 1000);
    _mpAtmosWall = wall;
    if (_mpAtmosT <= 0 && _atmos?.active) {
        _mpAtmosT = ATMOS_SEND;
        mp.atmos({ ..._atmos.toJSON(), running: _atmos.day.running, tor: _atmos.tornadoState(), pvp: _pvp });
    }
}

// ── Who a player is, and what they are called ─────────────────────────────────
// A player has a name, which is theirs to choose and which another player may
// have too; and a **key** (`p.key`), which is who they are whatever they are
// called — made from the hidden code kept with the name on their own machine
// (main.js: playerKeyOf), and passed on by the session. Operator status goes by
// the key. Two players of one name are told apart by a number the session
// gives the later one (`p.dup`): "Alex" and "Alex #2", the number in grey.

/** A player as they are called in a line of text: "Alex", or "Alex #2". */
const _label = (p) => (p ? (p.dup ? `${p.name} #${p.dup}` : p.name || 'Player') : 'Player');
const _labelOf = (id) => _label(_mp?.players.get(id));
const _myLabel = () => _label({ name: _playerName || 'Player', dup: _mp?.dup | 0 });
let _joinRefused = '';           // why the session would not have this game, if it would not

/** Others in the world, or the world open for others to come into: one player's pause menu then stops nothing. */
let _lanOpen = false;
const _shared = () => _lanOpen || (!!_mp && _mp.id !== 0 && (!_mp.alone || !!_mp.online));
document.addEventListener('WorldJS_setShared', (e) => { _lanOpen = !!e.data?.lan; });

/** Where the next bolt of lightning should come down near: one of the players, turn and turn about (the host's game asks). */
function _strikeTarget() {
    if (!_otherPos.length || !_mp?.isHost) return null;
    const i = Math.floor(Math.random() * (_otherPos.length + 1));
    return i < _otherPos.length ? _otherPos[i] : null;
}

/** Whether players can hurt each other here: the owner's game says, and keeps it with the world. */
function _setPvp(on, keep = true) {
    _pvp = !!on;
    _mpAtmosT = 0;                                          // the others are told at once
    window.dispatchEvent(new CustomEvent('ww_rules', { detail: { pvp: _pvp } }));
    const worldId = chunkManager?.worldId;
    if (keep && worldId && !_guest) {
        fetch(`${SERVER_URL}/api/worlds/${worldId}/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pvp: _pvp }) }).catch(() => {});
    }
}
document.addEventListener('WorldJS_setRules', (e) => { if (!_guest && typeof e.data?.pvp === 'boolean') _setPvp(e.data.pvp, false); });

/** The host sends a player away (the Players panel, /kick). Returns whether it could. */
function _kick(id) {
    if (!_sessionUp() || !_mp.isHost || !_mp.players.has(id) || typeof _mp.kick !== 'function') return false;
    _mp.kick(id);
    return true;
}

/** Who is here, for the pause menu: this player first. `op`: an operator (the world's owner always is). */
window.__wwPlayers = () => !_mp || _mp.id === 0 ? [] : [
    { id: _mp.id, name: _playerName || 'You', dup: _mp.dup | 0, you: true, host: _mp.isHost, op: _mp.isHost || _opKeys.has(_mp.key) },
    ...[..._mp.players.values()].map(p => ({ id: p.id, name: p.name, dup: p.dup | 0, you: false, host: p.id === _mp.hostId, op: p.id === _mp.hostId || _opKeys.has(p.key) })),
];

// ── Online ────────────────────────────────────────────────────────────────────
//
// A world can be opened to players over the internet (the Players panel). Then
// its session is a room on the online server (online/, Colyseus) instead of on
// the game's own: `_mp` is an OnlineSession (engine/net/), which world.js uses
// exactly as it does Multiplayer. Three things differ, and they are all here:
//
//   • Going online and coming back are a change of session in a world that is
//     already running (`goOnline` / `goOffline`): the host stays the host.
//   • A guest's machine cannot reach the host's, so the host's game answers
//     for its world (`_serveGuests`): which chunks it has data for, each of
//     them, and each guest's saved place — kept on this machine, with the
//     world, under a key the server gives.
//   • Blocks other players change in chunks this game never loads are kept
//     with the world (`_savePendingEdits`) until it does: a guest of an online
//     game cannot save a chunk here itself, as a guest on the network does.

/** Answer the room for this world: the host's game, for its guests. */
function _serveGuests(session) {
    const worldId = chunkManager?.worldId;
    const stateUrl = (key) => `${SERVER_URL}/api/worlds/${worldId}/player-state?player=online-${key}`;
    const KEY = /^[A-Za-z0-9_-]{8,40}$/;
    const reading = new Map();

    /** A saved chunk, read on a line of its own (worldClient's is the game's, one request a chunk). */
    function readSaved(cx, cz) {
        const key = `${cx},${cz}`;
        let job = reading.get(key);
        if (!job) {
            job = (async () => {
                if (!_reader) { _reader = new WorldClient(WS_URL); await _reader.connect(); }
                return _reader.loadChunk(worldId, cx, cz);
            })().catch(() => null).finally(() => reading.delete(key));
            reading.set(key, job);
        }
        return job;
    }

    session.serve.manifest = async () => {
        // Every chunk this game has anything for: saved, or changed and not saved yet. All others are as the seed makes them.
        const keys = new Set(worldState.pendingChanges.keys());
        for (const key of worldClient?._savedChunks ?? []) keys.add(key);
        if (!worldClient?.savedKeys) for (const key of worldState.chunks.keys()) keys.add(key);     // not sure what is saved: say all
        return { keys: [...keys].slice(0, 60000) };
    };

    session.serve.chunk = async ({ cx, cz }) => {
        if (!worldState || !Number.isInteger(cx) || !Number.isInteger(cz)) return { s: ChunkStatus.NONE };
        const key = `${cx},${cz}`;
        const live = worldState.chunks.get(key);
        if (live?.generated) return { s: ChunkStatus.DATA, d: await packChunk(live) };
        const pending = worldState.pendingChanges.get(key);
        const saved = worldClient?._savedChunks?.has(key) !== false ? await readSaved(cx, cz) : null;
        if (saved && pending?.size) {
            // Saved, and changed since by someone while it was not loaded here: both.
            const chunk = ChunkData.deserialize(cx, cz, saved);
            chunkManager?._applyPendingChanges(chunk, cx, cz);
            return { s: ChunkStatus.DATA, d: await packChunk(chunk) };
        }
        if (saved) return { s: ChunkStatus.DATA, d: await packChunk(saved) };
        if (pending?.size) return { s: ChunkStatus.EDITS, d: packEdits(pending) };
        return { s: ChunkStatus.NONE };
    };

    session.serve.pload = async ({ key }) => {
        if (!KEY.test(key ?? '')) return { state: null };
        const res = await fetch(stateUrl(key));
        return { state: res.ok ? await res.json() : null };
    };

    session.serve.psave = async ({ key, state }) => {
        if (!KEY.test(key ?? '') || !state || typeof state !== 'object') return {};
        await fetch(stateUrl(key), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(state) });
        return {};
    };
}

/** The changes waiting for chunks that are not loaded here, to the server — when they have changed. */
function _savePendingEdits() {
    const worldId = chunkManager?.worldId;
    if (!worldId || !worldState) return;
    const body = {};
    let n = 0;
    for (const [key, changes] of worldState.pendingChanges) {
        if (changes.size === 0 || worldState.chunks.has(key)) continue;       // loaded: it is saved as a chunk
        body[key] = [...changes];
        n += changes.size;
    }
    const sig = `${Object.keys(body).length}:${n}`;
    if (sig === _pendingSig || (sig === '0:0' && _pendingSig === '')) return;
    _pendingSig = sig;
    const text = JSON.stringify(body);
    fetch(`${SERVER_URL}/api/worlds/${worldId}/pending-edits`, {
        method: 'PUT', keepalive: text.length < 60000, headers: { 'Content-Type': 'application/json' }, body: text,
    }).catch(() => { /* offline */ });
}

/** … and back, when the world is next loaded: they are put down as each chunk arrives. */
async function _loadPendingEdits(worldId) {
    try {
        const res = await fetch(`${SERVER_URL}/api/worlds/${worldId}/pending-edits`);
        if (!res.ok || !worldState) return;
        let chunks = 0, n = 0;
        for (const [key, list] of Object.entries(await res.json())) {
            if (!Array.isArray(list) || worldState.pendingChanges.has(key)) continue;
            worldState.pendingChanges.set(key, new Map(list));
            chunks++; n += list.length;
        }
        _pendingSig = chunks ? `${chunks}:${n}` : '';
    } catch { /* offline, or a world from before this */ }
}

/**
 * Open this world to players over the internet: the session moves from the
 * game's own server to a room on the online one, and this game hosts it.
 * Resolves with the room's code. Throws OnlineError (its `reason` is why).
 * @param {object} world  the world's world.json (main.js: activeWorld)
 * @param {{ visibility?: 'private'|'public' }} [o]  public: listed for anyone to join
 */
async function goOnline(world, { visibility = 'private' } = {}) {
    if (!worldState || !chunkManager?.worldId || _guest || !_entities) throw new Error('no world to open');
    if (_mp?.online) return _mp.code;
    const session = await online.host(world, { name: _playerName, skin: _skin, slot: 0, gamepack: _gamepack, key: _playerKey }, { visibility });
    if (!worldState) { online.release(); throw new Error('the world was left'); }
    // Whoever was in the game through this machine's own server (a split screen, the network) is told it is over there.
    const old = _mp;
    _mp = null;
    old?.close();
    await _joinSession(chunkManager.worldId, session);
    _mpStateT = _mpMobT = _mpAtmosT = 0;
    return session.code;
}

/** Close the room and go back to the game's own server. */
async function goOffline() {
    if (!_mp?.online) return;
    const worldId = chunkManager?.worldId;
    _mp = null;
    online.release();
    _others?.dispose();
    _others = null;
    _otherPos.length = 0;
    _playerCasters();
    if (worldId && worldState && !_remote) await _joinSession(worldId);
}

window.__wwWorld = {
    goOnline, goOffline,
    /** What the Players panel shows: whether this world is online, its code, and whose it is. */
    online: () => _mp?.online ? { code: _mp.code, host: _mp.isHost, down: _mp.down, players: _mp.players.size + 1, visibility: _mp.visibility } : null,
    /** The host: send a player away, and say so. */
    kick: (id) => {
        const who = _labelOf(id);
        if (_kick(id)) _announce(`${_myLabel()} removed ${who} from the game.`);
    },
    /** Whether players can hurt each other here. */
    pvp: () => _pvp,
    lock: (locked) => _mp?.online && _mp.lock(locked),
};

// ── Chat and commands ─────────────────────────────────────────────────────────
//
// A line a player types (src/chat.js: T, or / to begin a command) is said to
// everyone in the world and shown as "(Name) text". A line beginning with "/"
// is a command (engine/Commands.js), and commands are run in one game, the
// world's owner's: here if this is it, and otherwise the line goes there as it
// was typed. That game checks who sent it — most commands need operator status,
// which the owner has and gives by name (/op), kept with the world — and does
// it. What a command does to the world the others see as they see anything the
// owner's game does; what it does to a player ('act': their mode, their place,
// what they are handed) that player's own game does, on the owner's word alone.
// What came of it is said to everyone ('sys').

let _ops = new Map();           // who has operator status besides the owner: key → the name they had (the owner's game keeps them)
let _opKeys = new Set();        // … the same, as every game knows it (the owner's game says: 'ops'), for showing who is one
let _commands = null;

/** Say something to everyone, this game included, as the game itself (the owner's game's word). */
function _announce(text) {
    _chatShow({ kind: 'sys', text });
    if (_sessionUp() && !_mp.alone) _mp.all({ t: 'sys', text });
}

/** The operators have changed: kept with the world, and the other games told who they are. */
function _opsChanged() {
    _opKeys = new Set(_ops.keys());
    _saveOps();
    if (_sessionUp() && !_mp.alone) _mp.all({ t: 'ops', keys: [..._opKeys] });
}

/** A line for the chat on this screen. `kind`: 'say' (a player: `name`), or 'sys' (the game). */
function _chatShow(line) {
    window.dispatchEvent(new CustomEvent('ww_chat', { detail: line }));
}

const _sessionUp = () => !!_mp && _mp.id !== 0;
const _myId = () => (_sessionUp() ? _mp.id : 0);

/** Everyone in the world, this player first, as a command sees them. */
function _chatPlayers() {
    // (A name with a number after it is written without the space, so that it can be typed: Alex#2.)
    const called = (name, dup) => (dup ? `${name || 'Player'}#${dup}` : name || 'Player');
    const out = [{ id: _myId(), name: called(_playerName, _mp?.dup | 0), key: _playerKey || 'me', x: me.position.x, y: me.position.y, z: me.position.z, owner: !_guest }];
    if (_sessionUp()) for (const p of _mp.players.values()) {
        const o = _others?.map.get(p.id);
        out.push({ id: p.id, name: called(p.name, p.dup | 0), key: p.key || '', x: o?.x ?? 0, y: o?.y ?? 0, z: o?.z ?? 0, owner: p.id === _mp.hostId });
    }
    return out;
}

/** What the commands can do to this world (see engine/Commands.js). Only the owner's game makes one. */
function _commandRunner() {
    return _commands ??= new CommandRunner({
        players: _chatPlayers,
        isOp: (p) => !!p?.key && _ops.has(p.key),
        setOp: (p, on) => {
            if (on) { if (p.key) _ops.set(p.key, String(p.name).replace(/#\d+$/, '')); }
            else if (p.key) _ops.delete(p.key);
            // Somebody who is not here: by the name they had when it was given.
            else for (const [key, name] of [..._ops]) if (name.toLowerCase() === String(p.name).toLowerCase()) _ops.delete(key);
            _opsChanged();
        },
        ops: () => [..._ops.values()],
        kick: _kick,
        pvp: () => _pvp,
        setPvp: (on) => _setPvp(on),
        act: (pid, a) => { if (pid === _myId()) _chatAct(a); else if (_sessionUp()) _sayTo(_mp, pid, { t: 'act', a }); },
        hours: () => _atmos?.day.hours ?? 12,
        setHours: (h) => { _atmos?.setHours(h); _mpAtmosT = 0; },
        addHours: (h) => { _atmos?.addHours(h); _mpAtmosT = 0; },
        days: () => _atmos?.daysPlayed ?? 0,
        weathers: () => ['dynamic', ...WEATHER_IDS],
        setWeather: (id) => { _atmos?.setWeather(id); _mpAtmosT = 0; },
        weatherCycle: () => _atmos?.weather.cycle !== false,
        // The world's own settings (/settings): main.js has them, as the World Settings screen does.
        settings: () => window.__wwWorldSettings?.get() ?? null,
        setSetting: (key, value) => !!window.__wwWorldSettings?.set(key, value),
        mobs: () => [...(_entities?._types.keys() ?? [])],
        summon: (type, x, y, z) => _entities?._spawnMob(type, { x, y, z }) != null,
        entities: () => _entities?.commandList() ?? [],
        killMob: (id) => !!_entities?.killById(id),
        // Every other game in the world, to kill the mobs it runs that the selector takes in.
        killMobsElsewhere: (f) => {
            if (!_sessionUp() || _mp.alone) return 0;
            let n = 0;
            for (const id of _mp.players.keys()) { _sayTo(_mp, id, { t: 'act', a: { k: 'killmobs', f } }); n++; }
            return n;
        },
        hasItem: (id) => !!_itemReg?.hasItem(id) || (/^[a-z0-9_]+$/.test(id) && !!_blockReg?.getByName(id.toUpperCase())),
        setBlock: (x, y, z, name) => worldState?.chunks.has(`${x >> 4},${z >> 4}`) ? window.__wwSetBlock(x, y, z, name) : false,
        seed: () => worldState?.seed ?? 0,
        reply: (actor, text) => { if (actor.id === _myId()) _chatShow({ kind: 'sys', text }); else if (_sessionUp()) _sayTo(_mp, actor.id, { t: 'sys', text }); },
        announce: _announce,
    });
}

/** This player typed a line. */
function _chatSend(text) {
    text = cleanChat(text);
    if (!text || !worldState) return;
    if (text[0] !== '/') {
        _chatShow({ kind: 'say', name: _playerName || 'Player', dup: _mp?.dup | 0, text, you: true });
        _playerModel?.say(text);    // its mouth moves as it is said
        if (_sessionUp() && !_mp.alone) _mp.all({ t: 'chat', text });
        return;
    }
    if (!_guest) _commandRunner().run(_chatPlayers()[0], text);
    else if (_sessionUp()) _sayTo(_mp, _mp.hostId, { t: 'cmd', text });
    else _chatShow({ kind: 'sys', text: 'Commands are run by the game of the world\'s owner, which is not there.' });
}

/** Something about the chat from another game. */
function _chatMsg(mp, from, d) {
    const text = cleanChat(d.text);
    switch (d.t) {
        case 'chat':                  // a player said something
            if (text && text[0] !== '/') { _chatShow({ kind: 'say', name: mp.players.get(from)?.name || 'Player', dup: mp.players.get(from)?.dup | 0, text }); _others?.say(from, text); }
            break;
        case 'cmd': {                 // a guest's command: this game, the owner's, runs it — as them
            if (_guest || !text) break;
            const actor = _chatPlayers().find(p => p.id === from);
            if (actor) _commandRunner().run(actor, text);
            break;
        }
        case 'sys':                   // what came of a command: the owner's game's word
            if (from === mp.hostId && text) _chatShow({ kind: 'sys', text });
            break;
        case 'act':                   // … and this player's part in it
            if (from === mp.hostId) _chatAct(d.a);
            break;
        case 'ops':                   // who the operators are (the owner's game says), for showing it
            if (from === mp.hostId && Array.isArray(d.keys)) _opKeys = new Set(d.keys.filter(k => typeof k === 'string').slice(0, 64));
            break;
    }
}

/** Do to this player what a command asked (the owner's game checked who asked). */
function _chatAct(a) {
    if (!a || !me?.position || !_physics) return;
    switch (a.k) {
        case 'mode':
            _setGameMode(a.mode);
            break;
        case 'tp':
            if (![a.x, a.y, a.z].every(Number.isFinite)) break;
            if (_rest) _getUp();
            me.position = { x: a.x, y: a.y, z: a.z };
            _physics.vel = { x: 0, y: 0, z: 0 };
            _eyeEase = 0;
            break;
        case 'give': {
            const n = Math.min(640, Math.max(0, a.n | 0));
            if (!n || typeof a.item !== 'string' || !_inventory) break;
            if (!_itemReg?.hasItem(a.item) && !_blockReg?.getByName(a.item.toUpperCase())) break;
            const left = _inventory.addItem(a.item, n);
            // What there is no room for lies at their feet.
            if (left > 0 && _itemReg?.hasItem(a.item)) _entities?.dropItem({ ...me.position }, a.item, left);
            window.dispatchEvent(new CustomEvent('ww_itemPickup', { detail: { itemId: a.item, count: n - left } }));
            break;
        }
        case 'heal':
            if (_isDead) break;
            me.health = 100; me.hunger = 100; me.energy = 100;
            break;
        case 'kill':
            if (_isDead) break;
            me.health = 0;
            _handleDeath();
            break;
        case 'killmobs':                // /kill @e…: the mobs this game runs that the selector takes in
            if (!a.f || typeof a.f !== 'object' || !_entities) break;
            for (const e of _entities.commandList(true)) if (entityMatches(a.f, e)) _entities.killById(e.id);
            break;
    }
}

function _saveOps() {
    const worldId = chunkManager?.worldId;
    if (!worldId || _guest) return;
    fetch(`${SERVER_URL}/api/worlds/${worldId}/settings`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ops: [..._ops].map(([key, name]) => ({ key, name })) }),
    }).catch(() => { /* kept for this session at least */ });
}

async function _loadOps(worldId) {
    _ops = new Map();
    _commands = null;
    try {
        const res = await fetch(`${SERVER_URL}/api/worlds/${worldId}`);
        const ops = res.ok ? (await res.json())?.ops : null;
        if (Array.isArray(ops)) for (const o of ops) if (o && typeof o.key === 'string' && o.key) _ops.set(o.key, String(o.name ?? ''));
    } catch { /* none kept */ }
    _opKeys = new Set(_ops.keys());
}

/** The chat, for the page (src/chat.js) and for tests. */
window.__wwChat = {
    send: _chatSend,
    /** Names a line could be completing: the commands' and the players'. */
    players: () => (worldState ? _chatPlayers().map(p => p.name) : []),
    ops: () => [..._ops.values()],
    /** The world's owner, from the Players panel: make a player an operator, or no longer one. */
    setOp(id, on) {
        const p = _guest ? null : _chatPlayers().find(q => q.id === id && !q.owner);
        if (!p || !p.key) return false;
        _commandRunner().api.setOp(p, !!on);
        _announce(on ? `${_myLabel()} made ${p.name} an operator.` : `${_myLabel()} took operator status from ${p.name}.`);
        return true;
    },
};

// ── Chests ────────────────────────────────────────────────────────────────────
//
// What is in each chest: twenty-seven slots, by where the chest stands. The
// world's owner keeps them, with the world (containers.json on the server);
// anyone else in the world asks the owner's game, and holds only the chests
// they have opened, as last heard of. A chest that is changed is said whole to
// everyone — it is small — so whoever has it open sees it change. (Two players
// moving things in one chest in the same instant can still cross: the later
// word stands.) main.js shows a chest and changes its slots in place
// (`window.__wwChests`); broken, a chest spills what was in it.

const CHEST_SLOTS = 27;
let _chests = new Map();              // "x,y,z" → [{ itemId, count } | null × 27]
let _chestsDirty = false, _chestSaveTimer = null;
const _chestWaits = new Map();        // "x,y,z" → what a guest's open() is waiting on (the owner's answer)
const CHEST_KEY = /^-?\d{1,8},-?\d{1,4},-?\d{1,8}$/;
const chestKey = (x, y, z) => `${x},${y},${z}`;

/** Slots as they may be kept: the right number of them, plain item names, sane counts. */
function _cleanSlots(s) {
    if (!Array.isArray(s)) return null;
    const out = new Array(CHEST_SLOTS).fill(null);
    for (let i = 0; i < CHEST_SLOTS; i++) {
        const e = s[i];
        if (!e || typeof e.itemId !== 'string' || !/^[A-Za-z0-9_]{1,48}$/.test(e.itemId)) continue;
        const n = e.count | 0, max = _itemReg?.getItem(e.itemId)?.maxStack ?? 64;
        if (n > 0) out[i] = { itemId: e.itemId, count: Math.min(n, max) };
    }
    return out;
}

/** A chest is now this (null: there is none any more). Whoever has it open is shown; the owner's game keeps it. */
function _setChest(key, slots) {
    if (slots) _chests.set(key, slots); else _chests.delete(key);
    if (!_guest) _chestsChanged();
    window.dispatchEvent(new CustomEvent('ww_chestChanged', { detail: { key, slots } }));
}

function _chestsChanged() {
    _chestsDirty = true;
    clearTimeout(_chestSaveTimer);
    _chestSaveTimer = setTimeout(_saveChests, 1500);
}

/** The owner's game: every chest with something in it, to the server — when any has changed. */
function _saveChests() {
    clearTimeout(_chestSaveTimer);
    _chestSaveTimer = null;
    const worldId = chunkManager?.worldId;
    if (!_chestsDirty || !worldId || _guest) return;
    _chestsDirty = false;
    const body = {};
    for (const [key, s] of _chests) if (s.some(Boolean)) body[key] = s;
    const text = JSON.stringify(body);
    fetch(`${SERVER_URL}/api/worlds/${worldId}/containers`, {
        method: 'PUT', keepalive: text.length < 60000, headers: { 'Content-Type': 'application/json' }, body: text,
    }).catch(() => { _chestsDirty = true; });
}

async function _loadChests(worldId) {
    try {
        const res = await fetch(`${SERVER_URL}/api/worlds/${worldId}/containers`);
        if (!res.ok) return;
        for (const [key, s] of Object.entries(await res.json())) {
            const slots = CHEST_KEY.test(key) ? _cleanSlots(s) : null;
            if (slots) _chests.set(key, slots);
        }
    } catch { /* offline, or a world from before chests held anything */ }
}

// ── The world's mobs ──────────────────────────────────────────────────────────
// Kept with the world by its owner's game (mobs.json on the server): the ones
// asleep where the players left them and the ones about when it was saved
// (EntityManager: *Mobs that are left behind*). All of them come back asleep,
// and wake as a player comes near.

let _mobsSaved = null;      // what the server was last sent

function _saveMobs() {
    const worldId = chunkManager?.worldId;
    if (!worldId || _guest || !_entities) return;
    const text = JSON.stringify(_entities.serialize());
    if (text === _mobsSaved) return;
    _mobsSaved = text;
    fetch(`${SERVER_URL}/api/worlds/${worldId}/mobs`, {
        method: 'PUT', keepalive: text.length < 60000, headers: { 'Content-Type': 'application/json' }, body: text,
    }).catch(() => { _mobsSaved = null; });
}

async function _loadMobs(worldId) {
    _mobsSaved = null;
    try {
        const res = await fetch(`${SERVER_URL}/api/worlds/${worldId}/mobs`);
        if (res.ok) _entities?.loadAsleep(await res.json());
    } catch { /* offline, or a world from before its mobs were kept */ }
}

/** In someone else's world, with its owner's game to ask. */
const _chestsElsewhere = () => _guest && !!_mp && _mp.id !== 0;

window.__wwChests = {
    /** The slots of the chest at (x, y, z) — an array to show and to change in place — or null if they cannot be had. */
    open(x, y, z) {
        const key = chestKey(x, y, z);
        if (!_chestsElsewhere()) {
            let s = _chests.get(key);
            if (!s) _chests.set(key, s = new Array(CHEST_SLOTS).fill(null));
            return Promise.resolve(s);
        }
        // As the owner's game has it now: nothing is shown until it has answered,
        // or a thing put into a chest not yet heard of would be put into an empty one.
        _chestWaits.get(key)?.(null);
        return new Promise((resolve) => {
            const done = (s) => { clearTimeout(timer); if (_chestWaits.get(key) === done) _chestWaits.delete(key); resolve(s); };
            const timer = setTimeout(() => done(null), 4000);
            _chestWaits.set(key, done);
            _mp.host({ t: 'chest?', k: key });
        });
    },
    /** main.js has shown it (its lid goes up) … */
    opened(x, y, z) { sound.play('chest_open', { at: { x: x + 0.5, y: y + 0.5, z: z + 0.5 }, volume: 0.8, vary: 0.06 }); },
    /** … and put it away again. */
    closed(x, y, z) { sound.play('chest_close', { at: { x: x + 0.5, y: y + 0.5, z: z + 0.5 }, volume: 0.8, vary: 0.06 }); },
    /** main.js has changed what is in it. */
    changed(x, y, z) {
        const key = chestKey(x, y, z), s = _chests.get(key);
        if (!s) return;
        if (!_guest) _chestsChanged();
        if (_mp && _mp.id !== 0 && !_mp.alone) _mp.all({ t: 'chest', k: key, s });
    },
};

/** What other games say about chests. */
function _chestMsg(mp, from, d) {
    const key = typeof d.k === 'string' && CHEST_KEY.test(d.k) ? d.k : null;
    if (!key) return;
    switch (d.t) {
        case 'chest?':                // someone wants to open one: the owner's game says what is in it
            if (!_guest) _sayTo(mp, from, { t: 'chest', k: key, s: _chests.get(key) ?? [] });
            break;
        case 'chest': {               // a chest as it is now (null: gone)
            const slots = d.s === null ? null : _cleanSlots(d.s);
            if (d.s !== null && !slots) break;
            _setChest(key, slots);
            _chestWaits.get(key)?.(slots);
            break;
        }
        case 'chestTake':             // a guest broke one: the owner's game hands over what was in it, and forgets it
            if (_guest) break;
            _sayTo(mp, from, { t: 'chestTaken', k: key, s: _chests.get(key) ?? [] });
            _setChest(key, null);
            mp.all({ t: 'chest', k: key, s: null });
            break;
        case 'chestTaken':            // … which spills out here, where the chest stood
            _spillChest(key, _cleanSlots(d.s));
            break;
    }
}

function _spillChest(key, slots) {
    if (!slots || !_entities) return;
    const [x, y, z] = key.split(',').map(Number);
    for (const s of slots) if (s) _entities.dropItem({ x: x + 0.5, y: y + 0.2, z: z + 0.5 }, s.itemId, s.count);
}

/** The chest at (x, y, z) was broken by this player. */
function _chestBroken(x, y, z) {
    const key = chestKey(x, y, z);
    if (_chestsElsewhere()) {
        // Its owner's game knows what was in it: that is asked for, and spills here when it comes.
        _chests.delete(key);
        _mp.host({ t: 'chestTake', k: key });
        return;
    }
    _spillChest(key, _chests.get(key) ?? null);
    _setChest(key, null);
    if (_mp && _mp.id !== 0 && !_mp.alone) _mp.all({ t: 'chest', k: key, s: null });
}

/** A chest was put down at (x, y, z) by this player: an empty one, whatever was kept for that place. */
function _chestPlaced(x, y, z) {
    const key = chestKey(x, y, z);
    if (!_guest && _chests.has(key)) _setChest(key, null);
}

// Something the player could not keep — no room for what was made, or for what
// was in hand when a menu closed — falls at their feet. (main.js has always
// asked for this; nothing was listening, and the things were simply gone.)
document.addEventListener('WorldJS_dropItem', (e) => {
    const { itemId, count } = e.data ?? {};
    if (!_entities || !me?.position || typeof itemId !== 'string' || !(count > 0)) return;
    _entities.dropItem({ x: me.position.x, y: me.position.y + 0.6, z: me.position.z }, itemId, count);
});

// ── Sounds ────────────────────────────────────────────────────────────────────

/** A blow of the player lands on the mob nearest `at` that they can see. Returns the damage done. */
function _hitMob(at, damage, radius) {
    return _entities?.hitNearest(at, damage, radius, _seesMob) ?? 0;
}

let _nearWater = 0, _nearWaterT = 0;

// Waves are heard from a long way off, and only from a large body of water.
// Rings of sixteen places round the player are looked at, out to WAVE_REACH.
const WAVE_RINGS = [8, 16, 26, 38, 52, 68];
const WAVE_REACH = WAVE_RINGS[WAVE_RINGS.length - 1];
const WAVE_DIRS = 16;
const WAVE_AREA = [1400, 3400];     // open water in sight, blocks²: none of the sound below, all of it above

/** Is the first thing under the open air at (x, z), looking down from y, water? */
function _openWaterAt(x, y, z) {
    for (let dy = 0; dy < 64; dy++) {
        const id = worldState.getBlock(x, y - dy, z);
        if (id === 0) continue;
        if (_blockReg.isLiquid(id)) return true;
        if (!_blockReg.isTransparent(id)) return false;      // ground; leaves and glass are looked through
    }
    return false;
}

/**
 * How much of the sound of waves there should be, 0 … 1. It is there when a
 * lot of open water lies within WAVE_REACH blocks — the sea, a lake; a pond or
 * a stream across the path does not add up to enough (WAVE_AREA: each place
 * looked at stands for the piece of ground round it) — and it is only a little
 * quieter for being far: at the very edge of that reach, still more than half.
 * (It used to be heard within six blocks of any water at all, a puddle included.)
 */
function _waterNearby(p) {
    const y = Math.floor(p.y) + 6;
    let area = 0, nearest = Infinity;
    for (let k = 0; k < WAVE_RINGS.length; k++) {
        const r = WAVE_RINGS[k];
        const inner = k ? (WAVE_RINGS[k - 1] + r) / 2 : 0, outer = k + 1 < WAVE_RINGS.length ? (r + WAVE_RINGS[k + 1]) / 2 : r + 8;
        const piece = Math.PI * (outer * outer - inner * inner) / WAVE_DIRS;
        for (let i = 0; i < WAVE_DIRS; i++) {
            const a = (i + (k & 1) * 0.5) * 2 * Math.PI / WAVE_DIRS;
            if (!_openWaterAt(Math.floor(p.x + Math.cos(a) * r), y, Math.floor(p.z + Math.sin(a) * r))) continue;
            area += piece;
            if (r < nearest) nearest = r;
        }
    }
    if (area <= WAVE_AREA[0]) return 0;
    const big = Math.min(1, (area - WAVE_AREA[0]) / (WAVE_AREA[1] - WAVE_AREA[0]));
    return big * (1 - 0.4 * Math.max(0, nearest - WAVE_RINGS[0]) / (WAVE_REACH - WAVE_RINGS[0]));
}

/**
 * A mob's foot comes down. An animal with feet of its own kind (`footstep`
 * in its JSON) makes their sound — a hoof, a trotter, a hen's claws — with a
 * little of the ground under it; anything else, a Quiddle in boots, sounds of
 * the ground alone, as the player does.
 */
function _mobStep(at, o) {
    const family = blockSoundFamily(o.ground > 0 ? _blockReg.get(o.ground) : null);
    const own = o.footstep ? `${o.footstep}_step` : null;
    if (own && sound.has(own)) {
        sound.play(own, { at, volume: o.volume, reach: o.reach, vary: 0.1 });
        sound.play(`${family}_step`, { at, volume: o.volume * 0.35, reach: o.reach });
    } else sound.play(`${family}_step`, { at, volume: o.volume, reach: o.reach });
}

/**
 * Another player's foot comes down (Players.js). Not for players on this
 * same screen: their own pane plays their footsteps, through the same speakers.
 * Crouching, they creep: a fraction as loud, and not heard beyond a few blocks.
 */
const SNEAK_STEP = 0.22, SNEAK_REACH = 6;
function _otherStep(e, run, landing) {
    if ((window.__wwSplitN ?? 1) > 1 || !worldState) return;
    const x = Math.floor(e.x), z = Math.floor(e.z);
    const ground = worldState.getBlock(x, Math.floor(e.y - 0.2), z) || worldState.getBlock(x, Math.floor(e.y - 1.2), z);
    const family = blockSoundFamily(ground > 0 ? _blockReg.get(ground) : null);
    const quiet = e.sneak && !landing;
    sound.play(`${family}_step`, { at: { x: e.x, y: e.y, z: e.z }, volume: ((landing ? 0.6 : 0.42) + 0.22 * run) * (quiet ? SNEAK_STEP : 1), reach: quiet ? SNEAK_REACH : 24 });
}

// Running water heard near the player (a stream, a fall): the blocks of it
// within RUN_REACH, looked at every RUN_EVERY seconds on a lattice two blocks
// apart, each counted less the further off it is.
const RUN_REACH = 12, RUN_EVERY = 0.5;
let _running = { flowing: 0, falls: 0 }, _runningT = 0;
function _runningWater(p) {
    let flow = 0, fall = 0;
    const px = Math.floor(p.x), py = Math.floor(p.y), pz = Math.floor(p.z);
    for (let dx = -RUN_REACH; dx <= RUN_REACH; dx += 2) {
        for (let dz = -RUN_REACH; dz <= RUN_REACH; dz += 2) {
            const d2 = dx * dx + dz * dz;
            if (d2 > RUN_REACH * RUN_REACH) continue;
            for (let dy = -8; dy <= 5; dy++) {
                const f = _blockReg.fluidOf(worldState.getBlock(px + dx, py + dy, pz + dz));
                if (f === 0 || f === FLUID_SOURCE || f === 7) continue;     // standing water, or a pool at its level: still
                const near = 1 / (1 + (d2 + dy * dy) / 30);
                if (f >= FLUID_FALL) fall += near; else flow += near;
            }
        }
    }
    _running.flowing = Math.min(1, flow / 5);
    _running.falls = Math.min(1, fall / 3);
}

// Fire heard near the player: the burning blocks and lit campfires kept track
// of (_ticking) within FIRE_REACH, the nearer the more, one close by all of it.
const FIRE_REACH = 16;
let _fireNear = 0;
function _firesNear(p) {
    let f = 0;
    for (const e of _ticking.values()) {
        if (e.kind !== 'fire' && e.kind !== 'campfire') continue;
        const dx = e.x + 0.5 - p.x, dy = e.y + 0.5 - (p.y + 1), dz = e.z + 0.5 - p.z, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < FIRE_REACH * FIRE_REACH) f += 1 / (1 + d2 / 6);
    }
    return Math.min(1, f);
}

// How far up off the ground the player is (the country's sounds fall away
// below, the wind blows harder): 0 within ALOFT_FROM blocks of the ground, 1
// at ALOFT_FULL and more. And a long fall's rush of air (WeatherAudio), which
// comes in after FALL_RUSH_FROM blocks and is all there at FALL_RUSH_FULL.
const ALOFT_FROM = 6, ALOFT_FULL = 50;
const FALL_RUSH_FROM = 3, FALL_RUSH_FULL = 30;
let _fallTop = null, _rush = 0, _expectT = 0;
const _expectAt = [[0, 0], [48, 0], [-48, 0], [0, 48], [0, -48]];
const _climateTmp = { temp: 0, humidity: 0, precipitation: 1, affinity: {}, biome: null };

/** Blocks between the player's feet and the ground under them (ALOFT_FULL + 8 at most). */
function _heightOverGround(p) {
    const x = Math.floor(p.x), z = Math.floor(p.z), y0 = Math.floor(p.y);
    for (let dy = 0; dy < ALOFT_FULL + 8; dy++) {
        const id = worldState.getBlock(x, y0 - dy, z);
        if (id !== 0) return Math.max(0, p.y - (y0 - dy + 1));
    }
    return ALOFT_FULL + 8;
}

/** What the player is doing, for GameSounds: footsteps, splashes, strokes and the ambience. */
function _tickSounds(dt, result, sneaking) {
    if (!_sounds || !worldState) return;
    const p = me.position, eye = p.y + CAMERA_HEIGHT;
    const fx = Math.floor(p.x), fz = Math.floor(p.z);
    _nearWaterT -= dt;
    if (_nearWaterT <= 0) { _nearWaterT = 0.75; _nearWater = _waterNearby(p); }
    _runningT -= dt;
    if (_runningT <= 0) { _runningT = RUN_EVERY; _runningWater(p); _fireNear = _firesNear(p); }
    let ground = 0;
    if (result.onGround) {
        ground = worldState.getBlock(fx, Math.floor(p.y - 0.2), fz) || worldState.getBlock(fx, Math.floor(p.y - 1.2), fz);
    }
    const flying = _gameMode === 'SPECTATOR' || _physics.flying;
    const over = _heightOverGround(p);
    const aloft = Math.max(0, Math.min(1, (over - ALOFT_FROM) / (ALOFT_FULL - ALOFT_FROM)));
    // A mountain top is windy too, however near the ground.
    const high = Math.max(0, Math.min(1, (p.y - 150) / 110));
    // The fall: from the highest point since the feet last had something under them.
    const falling = !result.onGround && !result.inWater && !_physics.climbing && !flying && !_rest;
    if (!falling) _fallTop = null;
    else _fallTop = _fallTop === null ? p.y : Math.max(_fallTop, p.y);
    const fallen = _fallTop === null ? 0 : _fallTop - p.y;
    const rushWant = falling && _physics.vel.y < -4
        ? Math.min(1, Math.max(0, (fallen - FALL_RUSH_FROM) / (FALL_RUSH_FULL - FALL_RUSH_FROM))) ** 0.8 : 0;
    _rush += (rushWant - _rush) * (1 - Math.exp(-dt * (rushWant > _rush ? 6 : 14)));
    _atmos?.audio?.setAir(_rush, Math.max(aloft, 0.7 * high));
    // The biomes round the player, so their sounds are decoded before they are wanted.
    _expectT -= dt;
    if (_expectT <= 0 && _atmos?.climateModel) {
        _expectT = 2;
        const names = new Set();
        for (const [dx, dz] of _expectAt) {
            const c = _atmos.climateModel.at(p.x + dx, p.y, p.z + dz, _climateTmp);
            if (c.biome) names.add(c.biome);
            if (c.family && c.family !== c.biome) names.add(c.family);
        }
        for (const n in _atmos.climate.blend) { names.add(n); names.add(_atmos.climate.families[n] ?? n); }
        _sounds.expect(names);
    }
    _sounds.tick(dt, {
        x: p.x, y: p.y, z: p.z, eyeY: CAMERA_HEIGHT, yaw,
        speed: Math.hypot(_physics.vel.x, _physics.vel.z), vy: _physics.vel.y,
        onGround: result.onGround, inWater: result.inWater,
        headInWater: _eyeUnderWater(),
        silent: flying, sneaking,
        ground: ground > 0 ? _blockReg.get(ground) : null,
        skyLight: _skyBrightnessAt(p.x, eye, p.z), sun: _atmos?.state.sunHeight ?? 1,
        rain: _atmos?.rainHere ?? 0, nearWater: _nearWater, paused: _paused,
        flowing: _running.flowing, falls: _running.falls, fire: _fireNear,
        aloft: flying || !result.onGround ? aloft : 0,
        biome: _atmos?.climate?.biome ?? null,
        family: _atmos?.climate?.family ?? null,
        blend: _atmos?.climate?.blend ?? null,
        families: _atmos?.climate?.families ?? null,
    });
}

// ── Direction helpers ─────────────────────────────────────────────────────────

function _horizontalForward() {
    return { x: -Math.sin(yaw), z: -Math.cos(yaw) };
}
