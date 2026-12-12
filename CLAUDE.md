# Wonder World V7 — Engine Documentation

## Project Overview

Minecraft-inspired voxel sandbox game built with JavaScript ES modules, Three.js (v0.184), and Web Workers. Runs in a browser iframe (`index.html` → `game.html`; `index.js` adds a frame beside it for each further player of a split screen). No build step — served via HTTP.

---

## File Structure

```
src/
  main.js                        Game state, UI, event bus, game loop
  players.js                     Names (and the keypad a controller types them on), the Players panel, joining (see *Playing together*)
  gamepad.js                     Controller support: play and every menu (see *Controller*)
  chat.js                        The chat box and its list of lines (see *Chat and commands*)
  css/game.css                   The look of every menu and the HUD (see *User Interface*)
  scripts/
    world.js                     Three.js render layer + first-person controls
    Atmosphere.js                Day cycle + weather → sky, clouds, rain, light, sound
    AtmosGLSL.js                 Uniforms + GLSL shared by terrain, sky, clouds, rain
    Sky.js                       Sky dome, sun, moon, stars (simple / pretty)
    Clouds.js                    The cloud layer: one picture a frame, shared by sky and terrain (fast / fancy)
    Precipitation.js             Rain, snow, sleet, hail, splashes, dust, ash
    Lightning.js                 Bolts and flashes
    Tornado.js                   Funnel + debris
    WeatherAudio.js              Rain from loops of drops; wind and thunder made as they happen
    Sound.js                     The one mixer: sound files by name, loops, the music (see *Sound*)
    GameSounds.js                When the world makes which sound: footsteps, mining, ambience
    PlayerModel.js               A player's body: the Quiddle in their look, moved by what they do
    Hands.js                     The player's own hands in first person: the body's arms, with a camera of their own
    Players.js                   The other players, as this game draws them
    Character.js                 The Character screen: a Quiddle's look, a tab a part, as pictures; the figure beside it (its own small renderer)
    BlockIcons.js                The inventory's pictures of the blocks that are not cubes, drawn from their models
    MenuScene.js                 The place behind the menus: draws the baked model (its own small renderer)
    Online.js                    Playing over the internet, as this page does it: Ably's SDK, the one room (see *Online*)
    GamePacks.js                 A world's GamePacks on this page: laid down and let go of, downloaded from a host (see *GamePacks*)
    Shadows.js / Particles.js    Sun shadow map / block-break debris
    StructurePreview.js          The structure post's picture of a structure: a little model that turns (see *Structures*)
    Explosions.js                A bomb going off: flash, fireball, sparks, embers, smoke, dust (see *What the world does by itself*)
    MobModels.js                 Draws the mob models: one mesh per mob, skinned on the CPU
    PostFX.js                    Eye Adaptation: auto-exposure + bloom (post-processing)
    Underwater.js                The camera in the water: the wash, the light, the waterline across the lens, drops on it
    FarTerrain.js                Far Terrain: low-detail land, trees and buildings beyond the render distance
    engine/                      Main-thread engine modules (no Three.js dependency)
      BlockRegistry.js           Block type definitions loaded from GamePack
      BlockTextures.js           Which texture file is which layer of the block texture array (shared)
      BlockShapes.js             What a block that is not a cube is made of: what is drawn, what stops a body, what the crosshair meets (shared)
      ItemRegistry.js            Item definitions loaded from GamePack
      GamePackData.js            What a GamePack may hold, checked; packs laid over the game's definitions (shared with the server)
      Assets.js                  Where one of the game's files is fetched from: a GamePack's, while one stands in for it
      ChunkData.js               16×640×16 column storage (palette-compressed, filled rows only)
      MeshFormat.js              How chunk-mesh vertices are packed (meshers + shaders, shared)
      Visibility.js              Which parts of the loaded chunks the camera could see at all (shared)
      WorldState.js              Authoritative chunk map and block get/set
      WorkerPool.js              Auto-sized worker pool with job queue
      ChunkManager.js            Chunk load/unload lifecycle and priority scheduling
      WorldClient.js             WebSocket chunk persistence client
      Multiplayer.js             This game's line to the others in the same world (see *Playing together*)
      net/                       … and its line to them over the internet (see *Online*; no Three.js, no DOM)
        OnlineSession.js         The room, as world.js uses it: the same surface as Multiplayer.js, over Ably's channels
        OnlineProtocol.js        Channel and message names, rates and limits, and the fingerprint of a game's content
        ChunkCodec.js            A chunk packed to go from the host's game to a guest's
      PlayerPhysics.js           AABB collision, gravity, jump, fall damage
      Inventory.js               Slots, hotbar, equipment, quiver
      Commands.js                What a line of chat beginning with "/" does, and who may (no Three.js, no DOM)
      StructureFile.js           A structure as a file (.wwstruct): written, read, checked (see *Structures*)
      CraftingSystem.js          Recipe matching
      EntityManager.js           Mob spawning and upkeep, dropped items
      FlatWorld.js               What a Flat world is made of: its settings, checked (shared)
      MobShapes.js               What a mob model is built from: bones, lofts, boxes, texel layout
      MobModelDefs.js            The mob models themselves: their bones and shapes (no Three.js)
      QuiddleLooks.js            What can be chosen about a Quiddle: names, colours, layers, the Character screen's tabs (see *Models*)
      QuiddleFace.js             The face drawn on a Quiddle's head when a look is made: eyes, brows, mouths, marks, make-up; its expressions
      QuiddleModel.js            A Quiddle's head and hair, and a look's build: its body widened, its face reshaped, its hair the style's
      QuiddleShapes.js           A Quiddle's bones and shapes: the body, and every shape a look can wear
      MobAnim.js                 How they move: poses, gaits, legs placed on the ground, animators
      MobNav.js                  Where a mob can stand, and A* paths between places
      MobAI.js                   What a mob decides to do, and how its body moves
      WaterSimulator.js          Water: sources, flows of seven levels, falls; it spreads, and drains when its source goes
      Raycast.js                 DDA voxel raycast for block targeting
      SmoothShape.js             Smooth-terrain Mesh block shapes + collision (shared)
      Sun.js                     Sun direction, face shading, sky-light constants (shared)
      DayCycle.js                World clock, sun/moon path, light and sky palette
      MenuPath.js                The menu camera's flight between two views: the menu flies it, the bake looks along it (shared)
      Weather.js                 Weather types, Markov chain, climate localisation
      Climate.js                 Temperature/humidity/biome weather at a position
      CloudField.js              The cloud pattern — CPU twin of the GPU cloud field
    workers/                     Worker-thread modules (no Three.js, no DOM)
      worldWorker.js             Worker entry point — handles generate and mesh jobs
      noise.js                   Seeded simplex noise (Simplex class per field), FBM, ridged, PRNG
      Geography.js               The shape of the land: continents, mountains, rivers, lakes, climate
      Hydrology.js               Where the water runs (worldGen 6 on): the drainage network, its rivers and lakes
      Biomes.js                  Biome definitions, per-column biome choice, block-name fallbacks
      TerrainGenerator.js        Voxels from the geography: rock, soil, water, caves, blobs, ores
      Caves.js                   Tunnels, noodles, caverns, underground valleys, shafts, ravines
      StructurePlacer.js         Cross-chunk structures (trees, plants, boulders, houses)
      legacy/                    The generator worlds made before `worldGen` 2 keep using (frozen)
        v2/                      … and worlds of `worldGen` 2: rivers at sea level, trees of cubes (frozen)
      GreedyMesher.js            Greedy meshing algorithm
      WoodMesher.js              Wood drawn as one surface round a skeleton: branches, trunks, big logs
      BlockModels.js             Draws the blocks that are not cubes, from BlockShapes: slabs, stairs, fences, doors, plants, torches
      SmoothMesher.js            Smooth-terrain pass for deformed Mesh blocks
      Skylight.js                Sky-light propagation for one chunk (+ its neighbours)
      Blocklight.js              Block light (torches, lanterns, lamps), same rules and layout
      FarTiles.js                Far-terrain tiles: the geography as a heightfield, with its trees, buildings and the player's edits
data/
  gamepack.json                  Legacy fallback GamePack (blocks + biomes in one file)
  blocks/ items/ biomes/         Live definitions, one JSON per entry, discovered
  entities/ recipes/ terrain/    via GET /api/data/manifest (terrain/: geology.json)
  textures/                      Block, item, UI and mob (entities/) textures
  sounds/                        blocks/ entities/ ambiant/ ui/ (all made: tools/gen_sounds.mjs), music/
  menu/scene.glb                 The place behind the menus, baked (tools/gen_menu_scene.mjs)
  online.json                    Where the online token service is (`auth`; empty: this copy of the game has no online play)
tools/
  gen_block_textures.py          Paints every block texture, 32 × 32, tiling (Pillow + numpy)
  gen_decor.mjs                  Writes the blocks that come in families, with their items and recipes (see *Blocks that are not cubes*)
  gen_decor_textures.py          … and paints their textures
  gen_item_textures.py           Paints the item icons, 64 × 64 (see *Item icons*)
  gen_mob_textures.mjs           Paints the mob textures from the model definitions (a Quiddle's: quiddle_textures.mjs), a process a core
  gen_quiddle_icons.mjs          Renders the Character screen's pictures (quiddle_icons.html, real GPU) → data/textures/UI/quiddle/
  gen_sounds.mjs                 Makes every sound in data/sounds/ but the music (see *Sound*)
  gen_menu_scene.mjs             Bakes the place behind the menus into one glTF model (see *The place behind the menus*)
gamepacks/                       GamePacks that come with the game (none at present); the player's are in user/gamepacks/ (see *GamePacks*)
server/
  server.js                      Express static host + REST API + WebSocket chunk I/O; the listener for guests
  multiplayer.js                 Sessions: who is in which world, and what they are told
  gamepacks.js                   The GamePacks this machine has: found, checked, served, imported from a .zip
  mediaWatch.js                  Whether other media is playing on this machine (Windows), for the music to make way (see *Sound*)
online/                          The online token service (Ably): deployed by itself, never shipped to players.
                                 Its README is the guide to setting online play up (see *Online*)
QuiddleFake/                     The reference model the Quiddle is built after (see *Models*): not loaded, not shipped
electron/
  main.js                        Desktop launcher (boots the server, opens the window)
test/
  chunkdata.test.mjs             Chunk storage vs a plain array: edits, snapshots, the save format
  mesher.test.mjs                Greedy-mesher correctness vs a brute-force reference
  water.test.mjs                 Water in hand-made worlds: spreading, falling, draining, sources; and its surface as one sheet
  shapes.test.mjs                The blocks that are not cubes: the definitions hang together, what stops a body, each drawn in its own block
  decor.live.js                  … and used in the real game: doors, slabs, beds, buckets, fire, a bomb, ladders, the map (npm run test:decor)
  smooth.test.mjs                Smooth-terrain bounds, watertightness, collision, walking
  light.test.mjs                 Sky-light rules and seam agreement between chunks
  visibility.test.mjs            What is left out of the draw: no line of sight through real terrain ends on it
  physics.test.mjs               Long frames: a fall or a flight ends where it should at 10 to 144 frames a second
  weather.test.mjs               Day cycle, cloud coverage/rain placement, weather chain, climate
  worker.test.mjs                worldWorker replies vs. the mesher/solver on fresh arrays
  terrain.test.mjs               World generation: legacy hash, determinism, seams, water, balance
  chunkmanager.test.mjs          Chunk scheduling through WorkerPool with fake workers
  mobai.test.mjs                 Mob paths and behaviour in hand-made worlds; model geometry and gaits
  mobshare.test.mjs              Mobs with several players: round each of them, shared between those together, handed from game to game
  multiplayer.test.mjs           Sessions, each player's own state, and what a guest from the network may reach
  commands.test.mjs              Commands: a line read, who may run it, and what each asks of the world
  structure.test.mjs             Structures: copied, written to a .wwstruct file and read back; every kind of bad file refused
  worldfile.test.mjs             A world exported to one file and imported again; every kind of bad file refused
  worldfile-ui.test.mjs          … and in the real page: the list keeping itself up to date, Export, Import World
  releasenotes-ui.test.mjs       The release notes: shown once for a newer version, and from Settings
  mobshots.mjs                   Screenshots of the mob models on a stage (mob_viewer.html); --review: the reference people from every side
  pipelinebench.mjs              Stage timings + output hashes for the worker pipeline
  renderbench.mjs                Frame times of the real game on the real GPU, per preset
  smoke.mjs                      Headless end-to-end run of the real game
  play.test.mjs                  … and played with a mouse and keys, the pointer really held (playHarness.mjs): menus, dying, slots, crafting, chests, mobs
  online.test.mjs                The token service, and rooms of several games through a stand-in for Ably (fakeAbly.mjs)
  gamepacks.test.mjs             GamePacks: what one may hold, packs laid over the game, the server's routes and a .zip, a guest of the network, an online download
  gamepacks-ui.test.mjs          … and in the real page: the GamePacks screen, a world played with a pack, a guest told of the host's packs
  online.live.mjs                … and through Ably itself, with a key (not part of npm test)
  online.smoke.mjs               … and two real games in a browser, playing one world through it
  worldmap.mjs                   Top-down map or vertical section of a seed's world (PNG)
  terrainshots.mjs               Screenshots of landscapes on a seed, in the real game
```

---

## Architecture

### Layer Separation

The engine is split into four layers that have no upward dependencies:

| Layer | Files | Depends On |
|---|---|---|
| World State | `WorldState`, `ChunkData` | Nothing (no Three.js, no workers) |
| Engine | `BlockRegistry`, `WorkerPool`, `ChunkManager` | World State |
| Workers | `Geography`, `Biomes`, `TerrainGenerator`, `Caves`, `StructurePlacer`, `GreedyMesher`, `noise` | Engine data types only |
| Render | `world.js` | Everything above via callbacks |

This separation means world state is fully independent of rendering — a prerequisite for future multiplayer support.

### Event Bus (main.js → world.js)

`main.js` communicates with `world.js` through custom DOM events:

```js
callWorldJS("startWorldLoad", { gamepackData })   // begin generation
callWorldJS("tick", { dt })                        // every animation frame
callWorldJS("quitWorld")                           // cleanup
```

A load can be overtaken — a world quit, or another started, while one is still
waiting on the server or the workers — so `startWorldLoad` takes a token
(`_loadToken`) and looks, after every wait, whether it is still the load that
is wanted.

---

## World Constants

| Constant | Value | Notes |
|---|---|---|
| `CHUNK_SIZE` | 16 | Blocks per XZ axis per chunk column |
| `CHUNK_SHIFT` | 4 | `log2(CHUNK_SIZE)`, used for fast bit-shift math |
| `CHUNK_SIZE_Y` | 640 | Full world height in blocks (511 − (−128) + 1). It was 448 (to 319) until 2026-12-05: see *Save format compatibility* |
| `WORLD_MIN_Y` | -128 | Bottom of the world (bedrock floor) |
| `CHUNK_VOLUME` | 163,840 | `16 × 640 × 16` — voxels per chunk column |
| `SEA_LEVEL` | 64 | World Y coordinate of ocean surface |
| `WORLD_MAX_Y` | 511 | Maximum world Y |
| `WORLD_FORMAT` | 3 | Save-format version; bump when dimensions change |
| `MAX_PALETTE` | 256 | Distinct block types per chunk (`_indices` is Uint8) |
| World X/Z range | ±2,000,000 | |
| Default render distance | 8 chunks | Adjustable on `ChunkManager`; UI range 2–16. The loaded area is the square of chunks within that many of the player's chunk on both axes, (2rd+1)² |
| `WORLD_GEN` | 8 | World generator version stamped into new worlds (see *World Generation*) |

**Chunk columns:** Each chunk is a 16×640×16 column spanning the full world height.
Chunks are addressed by `(cx, cz)` only — there is no vertical chunk coordinate.
The chunk key format is `"cx,cz"` (a 2-component string).

---

## Block System (`BlockRegistry.js`, `data/gamepack.json`)

### Block Definition Fields

```json
{
    "id": 1,
    "name": "GRASS",
    "terrainType": "mesh",
    "transparent": false,
    "liquid": false,
    "noCollision": false,
    "color": [0.38, 0.32, 0.18],
    "topColor": [0.32, 0.58, 0.18],
    "bottomColor": null,
    "sideColor": null
}
```

- `color` is the default for all faces. `topColor`, `bottomColor`, `sideColor` override specific faces.
- Colors are `[r, g, b]` floats in `[0, 1]`.
- `terrainType` is `"mesh"` or `"solid"` — see *Smooth Terrain* below. Every
  shipped block declares it. Transparent and liquid blocks are always forced to
  `"solid"`; when the field is missing, opaque non-interactable blocks default to
  `"mesh"`.
- `id` must match the numeric ID used everywhere in the engine — do not change IDs after world data exists.

Light sources and small shapes (all optional, `BlockRegistry.makeDef`):

| Field | Meaning |
|---|---|
| `light` | Block light given off, 0–15 on the sky-light scale (`workers/Blocklight.js`) |
| `glow` | 0–1: drawn full-bright, ignoring the light around it. Defaults to 1 when `light` > 0. With Eye Adaptation its bright texels also go past white and bloom |
| `model` | A shape instead of a cube (`engine/BlockShapes.js`): `torch`, `slab`, `stairs`, `fence`, `door`, `cross` (a plant), … Forces `transparent` — a model never fills its voxel. See *Blocks that are not cubes* |
| `facing` | For directional models: `east` / `west` / `south` / `north` (the way a wall torch leans, a stair climbs, a chair looks) |
| `shape` | What else changes the model: `{ half: "top", open, part, stage, plant, lit }` |
| `variant` | One of several blocks an item puts down (a stair turned another way, a door standing open, water on its way): no entry of its own in the creative inventory |
| `place` | Which of them goes down, and how: `{ mode: slab / wallslab / stairs / look / door / bed, … }` with the names |
| `use` | What the right button does to it: `{ toggle }` (a door, a painting), `{ eat }`, `{ sleep }`, `{ pot }` / `{ unpot }`, `{ light }` / `{ ignite }`, `{ cook }` |
| `twin` | `[dx, dy, dz]` of its other half (a door's top, a bed's head): used and broken as one |
| `fluid` | Water that is not a source: a level 1–7, or `"fall"`. A liquid without it is a source. See *Water* |
| `flammable` | How readily it catches fire, 0–100 |
| `tick` | What it does by itself in time: `fire`, `sapling` (with `grows`: a tree type), `bomb`, `campfire`. See *What the world does by itself* |
| `sound` | Which family of sounds it makes (else guessed from its name) |
| `placement` | Which block goes down for the face clicked, by name: `{ floor, ceiling, east, west, south, north }`. A face with no entry refuses it. The torch item places `TORCH` on a floor and `WALL_TORCH_*` on a wall |
| `support` | `[dx, dy, dz]` of the block it rests or hangs on. Breaking that block breaks this one too, and drops it (`_breakUnsupported` in `world.js`) |
| `render` | How a see-through block is drawn: `"cutout"` (with the opaque blocks, each texel there or not, writing depth — leaves, glass) or `"translucent"` (blended over the scene — water, ice). Without it liquids are translucent, leaves and `GLASS` cutout (by flag or name), anything else translucent. See *Two Output Meshes* |
| `blend` | Natural ground only: how readily it spreads over the edge of the ground next to it in a smooth world, 1–255 (0 or absent: takes no part). Higher creeps onto lower — snow 90, grass 62, dirt 40, sand 30, stone 9, ores 4. See *Ground blending* |
| `biomeTint` | Whether its texture takes the colour of the country it is in: `"grass"`, `"foliage"` or `"none"`. Without it, grass, plants, leaves and saplings do, by their names and models. See *Biome colours* |

Mining (all optional):

| Field | Meaning |
|---|---|
| `hardness` | Seconds to mine by hand |
| `slippery` | 0 … 1: how little grip it gives a foot (ice 0.9). See *Player physics* |
| `requiresTool` | `pickaxe` / `axe` / `shovel`: without one in hand it is mined at 0.3 of a hand's speed and drops nothing (stone, ores, bricks) |
| `tool` | The tool that is quick at it — the only one whose `miningSpeed` counts on this block. Defaults to `requiresTool`; earth says `shovel` and wood `axe`, though a hand will do for both |

A tool item has a `subtype` (`pickaxe`, `axe`, `shovel`) and a `miningSpeed`
(wood 2, stone 4, iron 6, gold 12): mining takes `hardness / miningSpeed`
seconds on a block whose `tool` it is, and `hardness` on any other — a tool is
no better than a hand at what it is not for. (Its speed used to count on
every block, and only pickaxes had one: a gold pickaxe went through logs and
dirt twelve times as fast as a hand, and an axe was no help with a tree.)

Textures (optional; `BlockRegistry.resolveTextures`):

| Field | Meaning |
|---|---|
| `texture` | One file in `data/textures/blocks/` for every face |
| `textures` | `{ top, side, bottom }` — a missing face falls back to `top` |
| `leaves` | Sways in the wind like leaves (`uSwayLayer` / `uSwayRange` in `CHUNK_VERT`) |
| `tufts` | Leaves: a sprig grown out of every face that shows, so a crown is not a heap of cubes — `puff`, `needle` (closer and smaller: conifers), `hang` (a willow's underside hangs in strands). See *Trees of branches* |
| `tuftTexture` | … the cut-out picture the sprigs are; given a layer in the leaves' run, so they sway (a built-in block, LEAVES, is listed for it too) |

At world load `_extendBlockTextures` (`world.js`) adds a texture-array layer for
every such file the built-in `BLOCK_TEX_LAYERS` / `BLOCK_FACE_MAP` do not already
cover (blocks 0–24 and 36–43 use the built-in map), with leaves' layers in one
run so the vertex shader can test a range. The tables and the rule are in
`engine/BlockTextures.js` (`blockTextureLayers`), which has no Three.js in it:
the tool that bakes the menu's scene numbers the layers the same way. The inventory icon of a textured
block is its texture.

**The textures** are 32 × 32 (`BLOCK_TEX_SIZE`; one of another size — the torch
and lantern sheets, a pack's 16-pixel art — is scaled to it, unsmoothed), and
all of them are painted by `tools/gen_block_textures.py` (`npm run blocktex`).
Each is drawn from tiling noise: it repeats without a seam and has **no frame
round its edge**, because on smooth terrain a block is no longer a cube and
the ground must not show where one ends and the next begins (the 16-pixel art
they replace had a bevel on every block, which drew a grid over every hill).
What gives a material its look is its grain — blades, pebbles, strata, bark,
crystals — and colours taken from the real thing. Large features are kept
faint, since whatever is in a texture comes round again every block; variation
on a larger scale is added in the chunk shader (`ground()`). Blocks people
build with (planks, bricks, the workstations) do line up with the block. The
tool is deterministic (a seed per texture name); `WW_TEX_OUT=<dir>` writes
somewhere else to look at a change first. Leaves are painted solid — lit leaves
over the shade between them — and glass is a thin frame and a few glints with
nothing between (alpha 0), which is all a cutout needs.

The array is sampled with repeat wrapping and **mipmaps** (nearest when
magnified, so texels stay crisp up close; trilinear and up to 4× anisotropic
when minified): the shaders hand it tile coordinates as they are. Wrapping the
coordinate by hand with `fract()`, as they used to, is what ruled mipmaps out —
it breaks the derivatives a mip level is chosen from at every block edge.

Items may add `heldLight` (the level of light around the player while it is in
the hotbar slot or offhand — torch 13, lantern 14), `icon` (the image path
the inventory shows; it wins over the generated colour swatches), `group`
(what kind of thing it is, for a recipe that takes any of a kind: `planks`,
`log`) and `placeable: false` (it is not put down as the block that drops it:
a clay ball is not clay — `_buildItemToBlock` in `world.js`).

A recipe's ingredient may be `any` of a group (`{ "itemId": "wooden_planks",
"count": 3, "any": "planks" }`): the item named is the one shown and used
first, the rest of the group make up the count (`_ingredientMap` in
`main.js`). The things that are only of one wood (a spruce table) name that
wood's planks; tools, sticks, chests and the crafting table take any.

### Item icons (`tools/gen_item_textures.py`, `npm run itemtex`)

64 × 64, in the look of the raw and cooked beef and chicken, which were drawn
by hand and are left alone (`KEEP`): the thing fills its square, lit from the
upper left, with a few distinct tones rather than a smooth gradient and the
grain of what it is made of, and no outline. Each icon is a few shapes, each
given a material (a ramp of colours from shadow to highlight); a pixel's
place on the ramp comes from a light on a soft height made from the shape
itself, banded, with the material's grain over it. Deterministic;
`WW_ITEM_OUT=<dir>` writes somewhere else to look first.

### Block Flags

| Flag | Value | Meaning |
|---|---|---|
| `TRANSPARENT` | `1 << 0` | Face visible through this block; drawn in transparent pass |
| `LIQUID` | `1 << 1` | Water, lava etc. |
| `NO_COLLISION` | `1 << 2` | Player passes through (future use) |

### Current Block IDs

| ID | Name | ID | Name |
|---|---|---|---|
| 0 | AIR | 10 | IRON_ORE |
| 1 | GRASS | 11 | GOLD_ORE |
| 2 | DIRT | 12 | SNOW |
| 3 | STONE | 13 | ICE |
| 4 | SAND | 14 | SANDSTONE |
| 5 | WATER | 15 | CLAY |
| 6 | WOOD | 16 | SNOW_DIRT |
| 7 | LEAVES | 17 | GRANITE |
| 8 | GRAVEL | 18 | DIORITE |
| 9 | COAL_ORE | 19 | BEDROCK |

20–35 are the interactables and crafted building blocks (`data/blocks/`), all
textured (25–35 by a `"texture"` in their JSON). Light sources:

| ID | Name | Light | Notes |
|---|---|---|---|
| 36 | TORCH | 14 | Standing; `placement` picks a wall variant for a wall |
| 37–40 | WALL_TORCH_EAST / WEST / SOUTH / NORTH | 14 | Lean away from the wall; drop `torch` |
| 41 | LANTERN | 15 | Standing; hung under a ceiling as 42 |
| 42 | HANGING_LANTERN | 15 | Drops `lantern` |
| 43 | LAMP | 15 | Full glowing cube (opaque, still lights around it) |

Torch recipes: coal (or charcoal) + stick → 4 torches, by hand. Charcoal: 2 logs
in the oven. Lantern: 2 iron ingots + a torch; lamp: 4 glass + 4 torches + an
iron ingot → 2 (crafting table).

Terrain, tree and mushroom blocks (world generation; all textured by JSON):

| ID | Name | ID | Name |
|---|---|---|---|
| 44 | ANDESITE | 58 | RED_TERRACOTTA |
| 45 | SLATE (the deep stone, below y ≈ 0) | 59 | PACKED_ICE |
| 46 | LIMESTONE | 60 | DRY_GRASS |
| 47 | COARSE_DIRT | 61 | MYCELIUM |
| 48 | PODZOL | 62 | SPRUCE_LOG |
| 49 | MUD | 63 | SPRUCE_LEAVES |
| 50 | MOSS | 64 | BIRCH_LOG |
| 51 | RED_SAND | 65 | BIRCH_LEAVES |
| 52 | RED_SANDSTONE | 66 | JUNGLE_LEAVES |
| 53 | TERRACOTTA | 67 | ACACIA_LEAVES |
| 54 | WHITE_TERRACOTTA | 68 | CACTUS |
| 55 | ORANGE_TERRACOTTA | 69 | MUSHROOM_STEM |
| 56 | YELLOW_TERRACOTTA | 70 | RED_MUSHROOM_BLOCK |
| 57 | BROWN_TERRACOTTA | 71 | BROWN_MUSHROOM_BLOCK |

The natural ground among them is `mesh`; logs, leaves, cactus and mushroom
blocks are `solid`. Spruce and birch logs drop their own log items (see *Trees of branches*); the stones, sands,
mud, moss, terracottas and cactus drop items of their own (`data/items/`).

**72 and up are written by a tool** (`npm run decor`: `tools/gen_decor.mjs`), a
range a family, with room left in each — add to a family at its end, start a new
one at a new number, never renumber:

| IDs | Blocks |
|---|---|
| 72–79 | WATER_1 … WATER_7 (a flow of that level), WATER_FALL |
| 80–87, 96–104 | Wool in eight more colours; carpets in nine |
| 88–92 | BOOKSHELF, HAY_BALE, CHISELED_STONE, TILES, THATCH |
| 110–123 | Plants: six flowers, TALL_GRASS, FERN, DEAD_BUSH, two mushrooms, three saplings |
| 124–136 | FLOWER_POT and it with each plant in it; VASE |
| 140–144 | FIRE, CAMPFIRE (and lit), BOMB (and lit) |
| 145–151 | CAKE in four stages of being eaten, PIE in three |
| 152–155 | LADDER, a facing each |
| 156–171 | WOODEN_DOOR: 4 facings × shut / open × lower / upper |
| 172–179 | BED: foot and head, a facing each |
| 180–191 | FENCE_GATE (4 facings × shut / open), WOODEN_FENCE, three walls |
| 192–209 | TABLE, STOOL; CHAIR, SOFA, CABINET (a chest), SHELF: a facing each |
| 210–213 | BUNTING, STREAMERS, across either way |
| 214–237 | Curtains: three colours × 4 facings × shut / open |
| 238–269 | PAINTING (a block across): eight pictures × 4 facings |
| 270–429 | Slabs and stairs, sixteen ids a material (wood, stone, stone brick, brick, sandstone, polished granite, polished diorite, mossy stone, spruce, birch): slab, upper slab, four wall slabs, four stairs, four upside down |
| 430–431 | SPRUCE_PLANKS, BIRCH_PLANKS |
| 436–515 | Doors: oak hung on the right (436–451); spruce and birch, hung on the left and on the right (452–515) |
| 516–545 | Gates opened the other way (oak, 516–519); spruce and birch gates, shut, open, open the other way (520–543); SPRUCE_FENCE, BIRCH_FENCE |
| 546–573 | Spruce and birch tables, stools, chairs, cabinets and shelves |
| 574–605, 606–669 | Sofas, and beds, in eight more colours (red is 198, 172) |
| 670–717 | Curtains in six more colours |
| 718–728 | PLATE, and a plate with each of ten foods on it |
| 736–738 | ANVIL turned the other three ways (24 is the anvil, east) |
| 740–1027 | Paintings of several blocks — wide 2 × 1, tall 1 × 2, large 2 × 2, grand 4 × 2, huge 4 × 3: a block for each piece of each picture, each way round |
| 1100–1104 | Logs of the woods that had none: JUNGLE_LOG, ACACIA_LOG, DARK_OAK_LOG, WILLOW_LOG, CHERRY_LOG (oak, spruce and birch keep 6, 62, 64) |
| 1110–1112 | Leaves of the new trees: DARK_OAK_LEAVES, WILLOW_LEAVES, CHERRY_LEAVES (the rest keep 7, 63 … 67) |
| 1113, 1116 | Leaves of trees grown of another's wood (the biomes of worldGen 4): OLIVE_LEAVES (on acacia's grey wood), FERN_FRONDS (a tree fern's, on dark oak's wood). 1114 and 1115 were AUTUMN_RED_LEAVES and AUTUMN_GOLD_LEAVES, which no biome grew: taken out on 2026-12-10 (the user: "replace the autumn trees from the game. We don't need those"), their ids left empty. Any in saved land is oak and birch leaves (world.js `RETIRED`, swapped in each chunk's palette as it comes) |
| 1117 | PALM_FRONDS: a palm's (worldGen 5's palm coast), on jungle wood; its sprigs `hang` |
| 1120–1183 | Branches: `<WOOD>_BRANCH_<r>`, r 1 … 6, at 1120 + 8 · wood + (r − 1), the woods in the order oak, spruce, birch, jungle, acacia, dark oak, willow, cherry (room for r 7–8 a wood), each with an item of its own name. See *Trees of branches* |
| 1190–1197 | `<WOOD>_WOOD`: a wood's block of wood, a full cube (bark round it, rings on its ends) — what its trunk gives, and what its log item puts down (`places`) |
| 1200–1207 | LOOSE_WATER_1 … _8: water nothing feeds, that many eighths of it (`loose`). See *Water* |
| 1210–1219 | Plants of the biomes of worldGen 4 and 5 (110–123 is full): HEATHER; REEDS (1211), LAVENDER, COTTONGRASS, SPINIFEX (1214) |

**1250 and 1300 up are written by hand again**, like 44–71: 1250 STRUCTURE_POST
and 1251 STRUCTURE_CONNECTOR (see *Structures*); the natural ground of the biomes of worldGen 4 — 1300 SALT
(salt flats), 1301 SCORIA and 1302 VOLCANIC_ASH (volcanic fields) — and of
worldGen 5: 1303 PEAT, 1304 LOESS, 1305 CHALK, 1306 BLACK_SAND, 1307
SHELL_SAND, 1308 RED_EARTH, 1309 TRAVERTINE, 1310 SULFUR_CRUST, 1311 SILT,
1312 LICHEN_STONE, each with an item of its own name (`Biomes.js` FALLBACK says
what stands in for each in a pack that lacks it).

IDs are also mirrored in `BLOCK_TYPES` in `src/main.js`.

---

## Blocks that are not cubes (`engine/BlockShapes.js`, `workers/BlockModels.js`)

A block has no state but which block it is. So a stair turned four ways and
both ways up is eight blocks, a door sixteen: one JSON each, all written by
`tools/gen_decor.mjs` from a list a family (with each family's item and
recipe), and told apart by `facing` and `shape`. The item puts the first of
them down, or whichever `place` says; the rest are `variant`s.

**One description, three users.** `BlockShapes.js` says what each model is —
`MODELS[name](shape)` — in sixteenths of a block, built facing east and turned
a quarter turn at a time to its `facing`:

| It says | Read by |
|---|---|
| `els`: boxes and `cross` planes to draw | `BlockModels.emitModel` (the mesher), `BlockIcons.js` (the inventory's pictures) |
| `hit`: boxes that stop a body | `ShapeSet.boxHits`: the player (`PlayerPhysics._collidesAt`), mobs (`MobAI._collides`), dropped items |
| `pick`: boxes the crosshair meets | `ShapeSet.pointIn` / `faceAt`: `_inDrawn` and the raycast in `world.js` |
| `tall` `climb` `wash` `soft` `shade` `rain` `joins` | `BlockRegistry.makeDef` copies them onto the definition, where the workers and the smooth terrain find them |

`reg.shapes` is the registry's `ShapeSet` (made when first asked for). A model
with no `hit` is walked through whatever its file says.

- **A texture is laid over the voxel.** A box's face shows the block's texture
  for the way it faces (`top` / `side` / `bottom`, or the one its `mat`
  names), and of that texture the part the face covers — so a stair's planks
  line up with the planks beside it, and a model's texture is a *view of the
  whole model from that side* (a cake's side texture has the cake where the
  cake is). No sheet of rectangles to keep in step. (The torch and the lantern
  still pick rectangles of a 16-pixel sheet: `uv`.) A `cross` is a plant: a
  clump of three blades a sixth of a turn apart (`emitCross`, `PLANT_BLADES`),
  each seen from both sides and in two parts, its upper part curling out to
  one side (`PLANT_CURL` 0.11 of a block, from `PLANT_MID` 0.45 of the way
  up), the clump turned its own way at each place in the world (a hash of the
  world position: the mesher hands `tables.ox` / `oz`), a little off the middle
  and 0.82 to 1 of its height — all inside the box its model gives. Lit as the
  ground is, its normal leaning a little out from the clump, so no side of a
  leaf is the dark one. (It was the two diagonals of its box, the same way
  round everywhere: the user, 2026-12-07, "Plants and flowers need to be less
  Minecraft like and more 3D-ish".)
- **A fence joins its neighbours** (`connect`): its arms are worked out from
  the four blocks beside it — a full opaque cube, or anything that `joins` —
  by the mesher (`_read`, a block past the chunk's edge) and by the collision
  alike. It stops a body a block and a half up (`FENCE_TOP`: the player's jump is 1.25),
  so the collision looks one block lower than a body's feet for anything `tall`,
  and `MobNav` counts the block over a fence as solid.
- **Slabs and stairs stop light and rain** (`shade`): the light solvers and the
  rain heights take `mesher._shade` / `_rain`, not `_solid` — a roof of slabs
  is a roof. Other models let both through (a table stops rain only).
- **Plants are `soft`**: in a smooth world the ground runs on under one as if it
  were not there (`buildKindTable`), and it is drawn, and met, standing on the
  ground's own surface (`lift`: `SmoothMesher.topHeight` / `SmoothTerrain.topAt`).
- **Walked up without a jump.** The step-up and snap-down made for smooth
  slopes (`STEP_HEIGHT`, `SNAP_DOWN`: 0.6) now work in every world, for the
  player and the mobs: half a block is stepped onto, a whole one still needs a
  jump. A **ladder** (`climb`) is gone up by jumping or by walking into what it
  hangs on, slid down slowly, and held to while sneaking.
- **What is looked at is the model.** The raycast always tests the point
  against `pick` (it did so only in smooth worlds), including in the block the
  eye is in (a ladder one stands in). The face met is the box's own
  (`faceAt`), which need not be a side of the voxel: the top of a lower slab.

**Putting one down** (`_placementFor` in `world.js`) gives a list of blocks —
a door and its top, a bed's foot and head — and nothing goes down unless every
one has room (air, water, or what water would take), something to rest on if
it has a `support`, and nobody standing there.

| `place.mode` | Which block |
|---|---|
| (none) | Itself — or, with a `placement` table, the entry for the face clicked (a torch, a ladder, a painting), on a block that can hold it |
| `slab` | Lower half on a floor, upper under a ceiling, on a wall the half the look landed on; against its own other half, the whole block (`full`) |
| `wallslab` | Against the wall clicked; on a floor, the half looked at |
| `stairs` | Up the way the player looks; upside down under a ceiling or on the upper part of a wall |
| `look` | Turned the way the player looks (`back`: toward them — a chair, a cabinet) |
| `door`, `bed` | With its other half: above, or a block further on. A door is hung on the side of the block the look landed on — or, beside a door the same way round, on the side away from it: two make double doors (`lowerRight` / `upperRight`) |
| `painting` | On a wall: a picture of the size (`w` × `h`) chosen at random from `pictures`, its pieces to the right and up as it is seen, centred on the block clicked |

**Using one** (`_useBlock`) comes before putting anything down against it —
unless the player sneaks, which is how a torch goes on a door or a block
against a chest. `toggle` swaps the block for another (and its `twin` with
it, and every piece of a painting with it: `group`): a door, a gate, a
curtain, and a painting's next picture. A curtain opens and shuts with every
curtain joined to it — beside it in the same wall, along it and up and down,
turned the same way and as it was, and beside those, of any colour
(`_toggleJoinedCurtains`, at most `CURTAIN_RUN_MOST` 64; the user,
2026-12-04). A gate's `away` is what it becomes
when opened by someone in front of it: it swings away from whoever opens it.
`use.sound` says what it sounds like, opened and shut: `door` and `gate` have
sounds of their own (`door_open`, `gate_close` …: `_toggleSound`, which another
player's door is heard by too), anything else knocks as its stuff does.
`eat` takes a piece of a cake; `pot` plants what is held and `plate` puts
food on a plate (`unpot`, `unplate`: and back); `light` / `ignite` need flint
and steel or a torch in hand; `cook` turns raw meat held over a lit campfire
into cooked; `sit` is a chair, a stool or a sofa and `sleep` a bed (see
*Sitting and lying down*). Items have a `use` too (`_useItem`): `bucket`,
`pour`, `ignite`, `map`.

**Breaking one** (`_clearBlock`) takes its twin and the rest of its `group`
(gives what they drop: a door mined at its top is the door), spills it if it
is a chest (a cabinet is one: `interactType`), and brings down whatever rested
on any of them (`support`), which may bring down more.

**Joining up** (`connect`: `BlockShapes.connCode`, asked by the mesher and the
collision alike). A model's `els`, `hit` and `pick` may be functions of a code
worked out from the four blocks beside it:

| `connect` | The code | Who |
|---|---|---|
| `fence` | a bit for each side with something it reaches out to | fences, walls |
| `stairs` | straight; an outer corner (stairs behind it turned across it: the step shrinks to a quarter) or an inner one (in front: a quarter more), on its left or right — unless that would break a straight run beside it | stairs |
| `side` | a bit for each side (its left, model −z; its right) with one of its own model the same way round | chairs (a row is a bench), shelves (brackets only at the ends) |
| `sofa` | as `side` (a sofa turned across, which is the corner a row turns at, joins it too); or, as stairs do, a corner — one turned across it in front: an inner corner, its back running on along the side that one's back is on (`SOFA_INNER_L` / `_R`, + 1 when a row carries on past its open side); one behind: an outer corner, only a post where the backs meet (`SOFA_OUTER_L` / `_R`) — unless a straight row carries on past where the corner would be | sofas (arms only at the ends of a row) |
| `table` | a bit for each side with another table, of any wood | tables: legs only at the outer corners |
| `branch` | three bits for each of the six directions (`BRANCH_DIRS`): how thick its arm that way is — the thinner of the two branches, 0 for none; down into the ground under it; a thick one (`BRANCH_SOLID_R` 5 and up) also to a full cube beside or above it. 2¹⁸ codes, so its boxes are worked out when a code is first met and kept (`lazy`) | branches and logs (see *Trees of branches*) |

**Doors and gates shut on whoever is in them** (`closes`): a body inside one
when it shuts walks on out of it (`PlayerPhysics._shutOn`, `MobAI._shutOn`:
the doors and gates the body is inside at the start of a step are passed
through until it is out). An open gate is still met by the crosshair across
its whole gateway, and an open curtain across its whole width, so each can
be shut by looking through it.

**Paintings of several blocks.** A block for each piece of each picture, each
way round (`tools/gen_decor.mjs`). The pieces know where the others are
(`group`: offsets) and which picture they are (`piece`). They are painted at
16 texels to a block, two blocks to a side of a 32 × 32 texture, and each piece
shows its part of one (`shape.tile`: `[scale, u0, v0]`, which `BlockModels`
applies as `uvt`); the picture is turned the right way round for whoever looks
at it from the room (`flip`). The inventory shows the whole picture
(`BlockIcons.paintingIcon`).

**Plates** (`plate`): a plate with a rim, and food on it — the food item's own
icon (`textures.top: "../items/<food>.png"`), lying on it twice, the upper
copy a little smaller, so it has some thickness.

**A bed is built of wool and wood** (frame `bottom`, mattress and pillow
`side`: white wool, blanket `top`: the colour of its wool), so it comes in any
colour without textures of its own; a sofa likewise.

**Textures** (`npm run decortex`: `tools/gen_decor_textures.py`, on the block
texture tool's noise and colours): 59 of them, 32 × 32, each a picture of a
thing rather than a material; plants, ladders, bunting and fire are cut out.
**Icons**: a block that is not a cube is drawn for the inventory as it stands
(`BlockIcons.js`: the model's boxes, seen from above one corner); flat things
stay their texture, a door is its two halves. There are about a hundred, drawn
one after another a few milliseconds at a time and made into images off the
main thread (`drawn`: `toBlob`, blob URLs): drawn all at once as their
textures arrived, each encoded there and then, they held up the title screen
for half a second.

`test/shapes.test.mjs` holds the definitions together — every block named by
another exists, whatever toggles comes round again, halves know each other,
every texture, item and recipe is there, 233 texture layers of 255 — and
checks what stops a body and that every model is drawn inside its own block.
`npm run test:decor` uses them in the real game.

### Adding a block that is not a cube

1. A model in `MODELS` (`BlockShapes.js`) if none fits: its boxes, what of
   them stops a body, what the crosshair meets.
2. The family in `tools/gen_decor.mjs`, at a number of its own; `npm run decor`.
3. Its textures in `tools/gen_decor_textures.py`; `npm run decortex`.
4. `npm test` (the shapes test reads every definition).

---

## Trees of branches (`BlockShapes` 'branch', `StructurePlacer`, `GreedyMesher._emitTuft`)

The log and the leaf cube are gone from trees (the user's ask, 2026-11-30:
"a new kind of wood log element that creates a new kind of custom mesh that
allows branches and custom leaves"). A tree is made of **branches**: a block
of wood `r` sixteenths from its middle to its side — a twig (r 1, two
sixteenths thick) … a trunk (r 7, fourteen) — which reaches out to the wood
beside it in all six directions (connCode `branch`, above): its middle box runs
through to the edge of its voxel along the axis it is joined on most, and
every other arm is a box of its own, as thick as the thinner of the two
branches it joins (`branchBoxes` — what stops a body and what the crosshair
meets; it is drawn round, below). A thick branch (r ≥ 6) stops light and rain as a cube does; r 3
and up stops a body (thick branches can be stood on); a twig is walked through
and still picked (`pick` at least r 2).

- **Round, and one piece of wood** (the user, 2026-12-02: "The trees and
  leaves are blocky. They need to be smooth and round"; 2026-12-04: "trees
  look like Link-n-logs"; 2026-12-06: "Logs need a new mesh system that is
  not the 'pipe system' we currently have. It need to look natural and blend
  smoothly"). Wood r 3 and up (`WOOD_R`) and the trunk squares of *Big logs*
  are drawn as one surface round a skeleton (`workers/WoodMesher.js`, see
  *The wood surface* below); twigs (r 1, 2) are still drawn as tubes
  (`branchRound` → `tube` elements, `BlockModels.emitTube`), and the
  surface reaches out to meet each at the face between them. What stops a body
  and what the crosshair meets are still the boxes (`branchBoxes`);
  BlockIcons draws the boxes round the round wood.
- **The log is the trunk.** WOOD (6), SPRUCE_LOG (62) and BIRCH_LOG (64) are
  r 7 branches, as are the new woods' logs (1100–1104), and trees' trunks are
  made of them. A branch broken off is a piece of itself (the user: a thin
  piece put down thick "makes no sense"): each of 1120–1183 drops the item of
  its own name (`oak_branch_3`: an Oak Branch; Twig, Thin Branch, Branch,
  Thick Branch, Bough, Heavy Bough), which puts down that same branch; r ≤ 4
  make sticks by hand, r 5–6 planks. **A trunk gives its wood's block of
  wood** (1190–1197, `OAK_WOOD` …: a full cube, bark round it and the rings
  on its ends): it drops the log item (`wood_log`, `spruce_log` …, now named
  "Oak Wood" …), whose `places` says it puts down that block (world.js
  `_buildItemToBlock` pass 0; main.js's creative entries the same), so every
  log already in an inventory or a chest is one. **In the worlds made before
  trees were grown of branches** (worldGen 1 and 2) the logs already there —
  their trees and their builds — are that block (world.js `OLD_LOGS`: each
  chunk's palette swapped as it comes, `ChunkData.remapIds`), so they look as
  they always did. A round trunk itself is in no inventory.
- **Leaves are still blocks of leaves**, drawn round (`_emitLeaves`): a solid
  mass (`leaves.png` and the rest, painted opaque) left out of the greedy
  sweep (`_round`: leaves that grow sprigs), each face of it open to the air
  drawn with its four corners pulled in or out by how many of the eight blocks
  round each are leaves or solid (`LEAF_PULL`: a corner of the crown furthest,
  an edge less, a flat face not at all; a hollow's corner out) and a normal of
  its own at each corner — the same for every face sharing it, so the crown is
  closed, rounded like a pebble, and a step in it a slope. **And bowed between
  them**: the middle of an edge stands off the line between its corners on the
  arc their normals make (`_leafBow`: half the chord × tan(θ/4), out where the
  normals open out, in where the surface is hollow), worked out from the edge
  alone, so the face beside it draws the same point; the middle of the face
  stands out the same way, never past the face of its voxel. A face whose
  edges and middle bow less than `LEAF_BEND` (0.08 of a block) is two
  triangles; any other is a fan about its middle through its corners and the
  middles of the edges that bow (4 to 8 triangles). So a block of leaves alone
  is a ball (48 triangles, 0.50 to 0.52 from its middle), and a wall of a
  crown, or a straight run of its edge, is as flat and cheap as a cube's face.
  (Every edge bowing at 0.01 drew 23% more triangles in a forest than flat
  faces; at 0.08, 15% — and the wood drawn with fewer sides above paid for it:
  on two seeds the whole is within 1% of what it was before.) **Near the edge
  of a crown a flat face is domed** (the user, 2026-12-04: "Leaves still look a
  little blocky"): a corner whose eight blocks are a flat layer looks at the
  ring of twelve round them on its layer, and for each that is open comes
  down `LEAF_DOME` (0.3) / 12 into the crown, its normal leaning `LEAF_LEAN`
  (0.9) / 12 out toward the open side: the edge of a crown rounds over two
  blocks, not one, so a big crown is a dome rather than a box with bevelled
  edges, while a face further in, or a sheet of leaves, stays flat. A crown's corner at
  a chunk's corner reads the diagonal chunk (`hasRound`: the worker expands
  them). And out of every face of one that meets the air the mesher
  grows a **sprig** (`tufts`, `tuftTexture`; `_emitTuft`, after the greedy
  sweep, with the model blocks: `hasModels` counts them): a card of the
  sprig's cut-out picture standing a little off the face, larger than it,
  turned and bent a different way for each block (a hash of the world
  position — the chunk's origin comes in `extra.cx/cz`), each corner further
  out or in, more so on top, so the edge of a crown is leaves, not the edge of
  a cube. One card a face, seen from outside: two triangles. `needle`
  (conifers) stands closer and smaller; a willow's undersides `hang` in two
  crossed strands seen from both sides. A card is lit by its face's normal (a
  side's turned a little up) and is in the leaves' run of texture layers, so it
  sways with them. None grow inside a crown, against a branch or under water.
  Each stands off its face as the face is drawn (moved with its corners).
- **The trees** (`StructurePlacer` `BUILDERS`): `limb` lays a run of blocks
  from one point to another, each beside the last (a step along whichever axis
  is furthest behind — wood joins only across a face), thinning from r0 to r1;
  `stem` a trunk; `bough` a limb out at an angle; where two meet the thicker
  stays (`Shape.wood`). Leaves (`blob`, `disk`) never replace wood.
  `test/shapes.test.mjs` grows every type a dozen times and checks its wood is
  one piece from its root. Eight woods (`TREE_WOODS`), each a texture pair and a
  sprig: oak, spruce, birch, jungle, acacia, dark oak, willow, cherry.
- **Textures**: 32 × 32, `tools/gen_block_textures.py` — the new barks and cut
  ends, three leaf masses, and a sprig a kind of leaves (`sprig()`: twigs out
  from near the middle, leaves along and between them, nothing within a texel of
  the border; `broad`, `needle`, `strand`, `blossom`). The family's definitions
  are written by `tools/gen_decor.mjs` (`TREES`), which also patches the old log
  and leaf blocks.
- In far terrain a tree is still its trunk and a crown (`proxies`: everything
  that is not leaves is the trunk).

### The wood surface (`workers/WoodMesher.js`)

The user, 2026-12-06: "Logs need a new mesh system that is not the 'pipe
system' we currently have. It need to look natural and blend smoothly." The
wood had been a tube a block (elbows at every turn, a staircase of blocks a
coil, one pipe pushed into another where a bough left its trunk) and a square
of trunk wood a log of its own, of 32-sided rings (*Big logs*, 12-05, "highly
imperfect" the next day). Now the wood of a tree is a **skeleton**, and what
is drawn is the surface of a distance field round it:

- **Nodes**: one in the middle of every branch r ≥ `WOOD_R` (3), and one at
  each level of a square of trunk wood (below), as wide as the square. Wood
  beside wood is joined. A node with two joins and nothing else is pulled
  toward the line through its neighbours (`SMOOTH_STEPS` 3 times,
  `SMOOTH_PULL` 0.6 of the way, never more than `SMOOTH_MOST` 0.42 from its
  block's middle): a limb laid as a staircase of blocks is a straight slanting
  limb, an elbow a curve, a bough leaves its trunk at a slant. A limb lying on
  the ground (nothing over it, wood beside it) rests on it (`LIE_SINK`).
- **Pieces**: between two nodes a round cone (`CONE`), so a trunk thins
  smoothly; a thick end with nothing beyond it, and wood alone, a cylinder cut
  flat (`CYL`: its rings, the block's top texture); a level of a big log an
  upright frustum (`FRUSTUM`), whose end that goes on into the next level is
  open (`P_OPEN`: no disc inside the log). A trunk on the ground flares into
  it (`ROOT_FLARE`); thick wood beside a full cube runs on into it.
- **Limbs**: through a fork the straightest, thickest pair of joins goes on as
  one limb, and the others begin limbs of their own. Within a limb the field is
  the plain minimum of its pieces' distances; limbs are blended with a smooth
  minimum (`BLEND` 0.12 blocks, counted to `TAIL` 6 of it; each cell looks
  `REACH` 0.6 past a piece's box): a bough grows out of its trunk with a
  fillet round its foot. (0.07 and 0.35 until 2026-12-07: the user found the
  logs "still … wonky and artificial", and every join was a crease.)
- **Ends are sawn only where wood is cut** (the user, 2026-12-08, of the
  trees: "choppiness and not connecting"): a thick end (r 6 and up) facing up
  or down — a stump's top, a log on end — or lying on the ground is cut flat
  with its rings; one that ends sideways in the air grew so, and is rounded (a
  ball the width of the wood). (Until 2026-12-08 only an end with leaves beside
  it was rounded: a sawn plate stood on the side of every oak where a short
  bough left its trunk.)
- **Twigs are joined on** (`_stubs`, `_emitStubs`). A twig (r 1, 2) is a tube
  drawn by BlockModels, which reaches the face it shares with the thick wood
  beside it; but the surface is found on a grid of four to a block, and where
  the wood near the face is thinner than a cell it came out short of it: a gap
  between every twig and its branch, and a birch's trunk ending in a dome
  under its top twigs. Each such join is drawn as a stub of its own: a tube
  from the node inside the thick wood, bending (a quadratic curve) to leave it
  square at the middle of the face, as thick there as the twig's tube and
  thicker toward the wood (`STUB_FLARE` 1.35), 4 sides for the thinnest and 8
  for the rest, `STUB_SEGS` rings. A chunk draws the stubs of the blocks in its
  own columns.
- **Squares are filled** (`_pieces`, `FILL`). Wood laid on the lattice can
  make a little square on one plane — three blocks of thick wood round a
  corner, or four — and the pieces between them, each along an edge, left a
  hole in the middle: a handle on the side of a trunk. A square of four gets
  two pieces crossing through its middle; three with a twig at the fourth
  corner a piece across the diagonal and one toward the twig. They are marked
  `FILL` (in `P_OPEN`) and give no bark (below).
- **The mesh**: surface nets on a grid of `GRID` (4) a block, set half a step
  off the blocks. A vertex for each connected group of a little cell's inside
  corners (`COMP`: corners that only meet across a diagonal are two pieces,
  so a thin branch on a slant is not pinched), moved onto the surface by
  `NEWTON_STEPS` (2) steps along the field's slope (worked out exactly with
  the field: `_fieldGrad`, `_distG`), kept in its cell; a quad across each
  grid edge the surface crosses, split along the diagonal that leaves no
  triangle facing against its corners' normals (`_against`); the normal the
  field's slope. The bark is wrapped round the nearest piece (u round it, a
  block of bark to a block of girth; v the world's own coordinate along the
  axis the piece mostly runs on — up, for a trunk — so the grain runs on
  unbroken from piece to piece as the wood bends: taken from where each piece
  began, it jumped where two met, a band round every trunk), the rings laid across a cut
  end; where u or v comes round again a quad's corners are copied on.
- **Which piece's bark** (`_barkPiece`): the nearest piece's, except where
  the surface faces along that piece — the end of a bough seen end on, whose
  bark wrapped round it was a whorl on the side of its trunk — when another
  round piece within `BARK_SLACK` (0.12) of as near runs across the surface
  there: the one the surface runs most across (|n · axis|, a piece counting
  only from `BARK_ALONG` 0.6 up), less `BARK_NEAR` (3) × how much further
  it is, ties by key so two chunks choose alike. A fill piece gives its vertices
  the bark of the nearest real piece within `BARK_FILL_SLACK` (0.6). A cut end
  keeps its rings.
- **Fast enough** by working the field out only where the surface may be:
  each cell has the list of pieces near it; its 64 points are worked out an
  eighth at a time, an eighth far from the surface skipped (`OCT_FAR`), and
  each eighth looks only at the pieces that can matter there (`OCT_KEEP`).
- **The same in every chunk.** Each chunk draws the quads of the grid edges
  that begin in its own columns, and reads the skeleton `MARGIN` (8) blocks
  round it (the eight chunks round it come with every mesh job). Everything is
  reckoned from the wood itself — a node as its block plus an offset — and the
  pieces are taken in an order keyed by their place in the world, so two
  chunks work out the same surface where they meet. In a blocky world an edit
  in a chunk with wood re-meshes the chunks within 8 blocks of it
  (`ChunkManager.woodIds`, `WOOD_EDIT_REACH`), not only those on its seam.

**Big logs** (the user, 2026-12-05: "When logs are in a 2x2 - 5x5, the logs
should mesh together to make it look like a singular log"). A square of trunk
wood is one round log:

- **Trunk wood** (`_log`, `_logR`): branches of r 6 and 7 (`LOG_MIN_R`: a
  trunk thins from 7 to 6; a bough of 5 stays a bough), and full blocks with
  the same bark and rings as a trunk's (the `<WOOD>_WOOD` blocks; told apart by
  their textures, so a pack's woods join in).
- **A square on its level** (`_logLevel`): the whole piece of one wood joined
  to a cell on its level is exactly a square, 2 × 2 … 5 × 5 (`LOG_MOST`), read
  up to 4 blocks past the cell, so every cell of it, in every chunk, finds the
  same square — and the thinnest wood in it.
- **… that is a log, not a floor** (`_logSquare`): the same square goes on up
  or down for as many levels as it is wide, or 3 (`LOG_TALL`). A floor of
  logs, or a 3 × 3 two high, stays blocks.
- Each level is a node of the skeleton as wide as the square (n/2 less
  (8 − r)/16 from its middle); a smaller square of its wood on it, or a branch,
  is joined to it like any wood, so the log tapers into it.

**Cost**: a dense forest about 6,700 triangles of wood a chunk and 10 ms of
meshing (13.5 a chunk in all, where the tubes were about 4); a jungle of
giants about 22,000 and 26–29 ms (about 33 in all, against 8). Meshing is in
the workers, a few chunks at a time, so it is felt only as land coming in
more slowly where there are trees. The 25 chunks round the pipeline
bench's spawn (`npm run bench:pipeline`, trees among them) mesh in 6.7 ms a
chunk blocky and 13.8 smooth, where they took about 2 and 9.7; the other
meshing times in this file are from before the wood surface.

`test/mesher.test.mjs` (*Wood*): 2 × 2, 3 × 3 and 5 × 5 logs round, closed,
facing out, their tops discs and no end between their levels; a floor of logs
and a 2 × 2 one high as blocks; a trunk thinning from r 7 to 6 with no end
where it changes; a 3 × 3 under a 2 × 2; a branch on a 2 × 2; a log and a limb
across a chunk's edge (each chunk draws its part, one closed surface); a limb
lying on the ground; a tree of branches one closed surface, facing out, its
vertices on the field's zero.

## Water (`engine/WaterSimulator.js`)

Water is one of three kinds (the user, 2026-11-30: "more realistic and unique
and not like Minecraft"). It used to be Minecraft's: any source block spread a
diamond seven blocks across and stayed for ever, and two sources made a third.

| Kind | Blocks | What it is |
|---|---|---|
| **Body water** | WATER (5) | The sea, a lake, a river, as the world was made. Fed by the whole of its body: it never runs dry and takes in whatever runs into it. Nothing makes more of it — not a bucket, not two of it side by side |
| **Fed water** | WATER_1 … WATER_7 (72–78), WATER_FALL (79) | Water running out of body water: a depth in eighths, or a fall. Only what its neighbours make it, so a stream that has run its course stands still and costs nothing |
| **Loose water** | LOOSE_WATER_1 … _8 (1200–1207, `loose` 1 … 8) | Water nothing feeds — a bucketful, what a stream leaves when it is cut off: 1 … 8 eighths of it, and only that much. Drawn as water that deep is (`fluid` 1 … 7; the full one as standing water) |

**Fed water**, for a block that is open, fed or loose (`_fed`):

1. body or fed water above it → a fall;
2. body water beside it → 7 (level with it: 7/8 is `WATER_SURFACE`);
3. a 7 beside it, in a space on that level that is **closed** — at most
   `BASIN_MOST` (512) blocks, with at most `BASIN_SPILLS` (4) edges it pours
   over — and opens onto the body (its mouth: `_basin`) → 7. So a pit or a
   channel dug from a lake or the sea fills to its level all the way, as water
   finds its own level; open land, or the top of a ledge, is no such space;
   **and under the water's level** (`_sunk`, 2026-12-08: dug channels in a
   beach stood as walls and falls of water): an open block with water above,
   below or beside it that is in a closed space — at most `BASIN_MOST` blocks,
   reached sideways, down, and up only to its own level — which opens onto
   body water at its own level (a body beside it, or body water or a 7 over
   one of its top cells) → 7. Water is two connected vessels: a channel two
   deep dug from the sea fills, both levels, as one sheet, and a shaft reached
   by a tunnel from the bottom of a lake fills. Dammed, it is cut off and
   becomes loose water as any is. (Searches are memoised a step, and a step
   that has searched `SEARCH_PER_STEP` (40,000) cells leaves the rest for the
   next.) In a smooth world, low ground joined to body water on its level is
   at its level too (*Water in low ground*, below);
4. the foot of a fall beside it → `FOOT` (6);
5. a stream beside it that runs this way → its depth less `LEVEL_LOSS` (2): a
   stream runs toward the nearest way down within `SEEK` (4) blocks on its
   level — every first step of a shortest way there (`_seek`) — and all ways
   at once only with none in sight. So on level ground it is a sheet 7, 5, 3,
   1, and down a hillside a stream;
6. else it is cut off, and becomes **loose water, as much as it was** (a fall:
   eight eighths where it fills a shaft — nothing open beside it — else two).

A fed block runs on sideways only where it cannot go down. A 7 feeds only while
it is fed itself (beside its body, or in a space that opens onto it): else a
pond cut off would feed itself. Fed water reaching loose water takes it in,
unless the loose water stands higher than the fed would.

**Water in low ground** (smooth worlds; the user, 2026-12-10: "if the terrain
does not cover over 60% of the block, water source blocks and the spread water
blocks can still exist inside it like it's an empty block, however the terrain
still exists inside it. This allows shorter terrain to have water flow over it
and make a waterfall"). It replaced the crossing of low ground of 2026-12-07
(`lowGround`, `LOW_ACROSS`: two blocks sideways at most, and no further water).

- **Which ground** (`inGround`, set by world.js): a natural-ground (Mesh)
  voxel with nothing over it (`KIND_EMPTY` above: air, water, a plant) whose
  shape fills less than `IN_GROUND_FILL` (0.6) of its block
  (`SmoothTerrain.fillAt`: the volume between its bottom and its top), and not
  under body water — the edge of a step on a gentle slope, a bank one wide, a
  crest. To body and fed water it is an open block: a stream crosses it, a 7
  stands in it, a fall comes down through it. The block stays the ground.
- **Kept beside the block** (`ChunkData.wet`: voxel index → the water's id;
  `WorldState.getWet`, `setWet`, `fluidAt`). Never saved and never sent: every
  game works it out from the same rules, as it does all water. A block put
  there (`setVoxel`) clears it.
- **Through the side between them** (`sideOpen`: `SmoothTerrain.sideLow`, the
  lower of the two corners of the top on that side, under `WATER_SURFACE`):
  water passes between low ground and the block beside it only where the
  ground along their side is under the water's surface (`_sideOk`, `_nb`). A
  bank two wide whose crest stands over the water holds it, though both its
  blocks are low.
- **A lake's level runs on over it** (`_wetHead`): low ground joined, through
  low ground on its level (at most `WET_REACH`, 12 blocks), to body water is a
  7 — a lake's surface over its low shore; over a low bank, a stream beyond it
  and a fall down the far side. Only body water gives the level: a stream's 7
  fed through the same ground fed itself, and flickered. And the level goes on
  only through ground that holds it: from ground it would pour off over an
  edge (`_spills`, asked of the blocks, never of the water moving about) it
  goes no further. What one search learns of the ground it passed is kept for
  the step only where that ground's own search would say the same (an answer
  that hung on which block was asked first changed as the order did, and set
  ground flickering on a hillside for good).
- **A 7 in low ground is a floor** (`_stands`): a stream runs on over it.
- **Loose water is never in it** (`_real`): a bucketful on low ground stands
  on the ground, as on any. Fed water in low ground that is cut off soaks in.
- **An edit** in a smooth world changes the shapes round it: the blocks within
  one of it, and the water in the ground within three, are looked at again
  (`touchNear`). Water in ground that can no longer hold it goes, and what it
  fed is cut off. The collider's cache is dropped only for a change of a
  voxel's shape kind (`WorldState.shapeKind`, `shapeLog`), not for water
  coming and going.
- **A chunk that comes** has none in its ground (it was not saved). The
  generator's water is at rest as it is, and stays so: low ground beside it is
  not looked at until something changes there. A stream that comes with its
  chunk waits `SETTLE_STEPS` (12) before it counts as cut off, and meanwhile the
  low ground round it fills again, a block a step (`_wake`, `_settle`) — only
  round a stream that would be cut off.
- **Drawn** over the ground, inside its block (GreedyMesher `_wetAt`, `_wr`;
  each mesh job's snapshots carry `wet`, [index, id] pairs, for the chunk and
  the eight round it): no bottom face, its sides `WET_INSET` (0.004) in, not
  let down to standing water's surface over a body, and part of a stream's
  sheet (`_sheet` takes the ground under such water as its level). The shore's
  surface is not carried over a voxel that holds water of its own
  (`_emitShores`).
- **The player, the camera and things dropped** are in it as in any water
  (`PlayerPhysics._fluid`, world.js `_fluid`: the block, or the water in it).

**Loose water** (`_loose`), a step at a time, from what it had when the step
began (what came this step waits for the next):

- **Down** first, as much as there is room for: over open air as a slug, up to
  `FALL_MOST` (4) blocks a step; into body water it is the body's.
- **Then sideways**, a unit at a time, to the lowest neighbour while it stands
  two or more higher. An open block over a drop counts as a whole block lower,
  so nearly all of it runs over an edge before any spreads on the level.
  Fed water counts by its depth (a fall and body water as full); given water,
  a fed block becomes loose with the sum, and is fed again once its feed is as
  deep as that. Ties go round by place and step, so a puddle spreads evenly.
- So a bucket on level ground is a puddle of films an eighth or two deep; four
  in a pit of four fill it (7 or 8 eighths each: water a unit apart does not
  move, and 7/8 is drawn as high as a full block); poured at the top of a
  slope it ends at the bottom.
- **Films dry.** Loose water `THIN` (2) eighths deep or less is kept in a list
  (`_films`, up to 40,000) and loses an eighth every `DRY_SOIL` (20) seconds on
  soil (`blend` over 12: grass, dirt, sand …) or `DRY_HARD` (60) on anything
  else — not while it rains on the player (`raining`, set by world.js). A
  night slept through dries them as far as it would have (`dryFor`).

**Buckets** (world.js `bucket`, `pour`; `_lookAtWater` meets any water):

- `scoop`: body water gives a block of itself (and fills in again as fed
  water: the lake closes over the gap); a stream (fed, 3 eighths or more) gives
  a bucketful and is none the less for it; loose water gives eight eighths, the
  deepest first, from the block looked at (3 or more) and the loose water joined
  to it on its level within three blocks — a puddle cannot be scooped.
- `pour`: a block of loose water, eight eighths; into body or fed water it is
  part of it; into loose water the block fills and the rest goes on top.

- **By touch.** `WorldState.onEdit` tells of every block that changes where a
  chunk is; that block and the six round it are looked at on the next step
  (`WATER_STEP` 0.2 s, at most 800 a step), and whatever changes then is
  touched in turn. The sea as the world was made costs nothing until someone
  digs beside it. A chunk that comes with fed or loose water in it (by its
  palette) has it looked at again (`scanChunk`), and its films dry on; a block
  beside land that is not loaded waits.
- **The rivers of the generator stand still**: a step of a river is a fall
  with a 7 on top beside the higher body, which these rules leave as it is
  (`test/terrain.test.mjs`, "water holds").
- **Saved worlds**: their sources are body water. Flows the old rules made are
  worked out afresh as fed water when touched; what the new rules do not feed
  becomes loose water, runs on and dries.
- **It takes what it washes** (`wash`: torches, plants, fire, carpets) and goes
  round everything else.
- **Drawn as one sheet** (`GreedyMesher._emitFluids`). Standing water (body,
  and a full block of loose) with open air over it stands a little lower than
  its block: `WATER_SURFACE` (0.875, `BlockRegistry.js`; its top and the open
  part of its sides are let down in the greedy pass, `SURF_BIT`). A flowing
  block's surface has a height at each corner, worked out from the (up to
  four) blocks that meet there — the standing water's height where standing
  water touches the corner, full where a fall or water under more water does,
  else the average of the depths there (f at f/8) with open blocks counting as
  nothing — and all four work it out alike: the surface slopes with no step.
  Corners at a chunk's corner read the diagonal chunks (`extra.diagonals`,
  expanded before meshing only when the palette has a flow). **On a smooth
  hillside a flow lies on the slope** (`_groundDrop`; the user, 2026-12-05:
  "Water needs to adapt to mesh to avoid making water surface appear
  floating at a slope"): a corner of its surface not held at standing water's
  height comes down as far as the ground under it is cut away at that corner —
  the corner every voxel round it draws, so every flow sharing it comes down
  as far and the sheet stays whole. (Drawn on the bottom of its block, it hung
  in the air over the cut-away ground.) A cube under it holds the corner up.
  **And a stream running down a smooth hillside is one sheet on it**
  (`_sheet`; the user, 2026-12-06, the same ask again). The simulator makes a
  slope a stair: a flow on each level and, where the ground steps down, a flow
  over a fall one block high. Drawn level by level, each fall stood a block
  high over the ramp, a fin of water across the stream at every step. Now a
  corner where the columns round it hold such water — a flow, or a flow over
  one fall standing on smooth ground — at different levels, or a fall, is at
  one height for every block that draws it, at whatever level: the ground
  under the water there (the highest under each column's water, as the smooth
  mesher draws it) and the depth round it (a column with a fall in it, at least
  `SHEET_FALL_DEPTH`, 0.25). Its sides keep inside their own block where there
  is water over or under it, and a side against ground that has water over it
  is inside the sheet and not drawn. Standing water, a waterfall (falls over
  falls) and a stream on one level are drawn as before. **A 7 open to the sky draws no side against smooth ground
  beside it that is open above too**: the shore's surface carries on over that
  ground (`_emitShores`), and the side stood up out of it as a wall of water
  along every dug channel.
- **It does not change the shape of the ground.** Water is open ground to the
  smooth shapes, as air is: the bed of a lake and its shore are as smooth as
  dry land (the user, 2026-12-04, choosing "smooth, like on land"; from
  2026-12-02 to then ground under and beside water was held to cubes, which
  turned every lake bed into blocks). A shore comes down under the water's
  surface, and the surface is carried on over it as far as the ground stays
  under it (`SmoothMesher._emitShores`, see *Meshing*): the water meets the
  shore along a curve, and no edge of the water's block hangs in the air over
  ground sloping away under it.
- **The player** is in water only under the surface of the block of it there,
  so a thin flow or a puddle is waded, not swum; any water breaks a fall.
  Swimming at the surface: see *Player physics*.
- **Currents** (`waterCurrent`, the user, 2026-12-02: "more advanced,
  realistic, and unique"). Running water carries what is in it: fed water
  pushes down the slope of its surface — from each side, the difference of
  levels, `CURRENT_PER_LEVEL` (0.42 m/s an eighth), at most `CURRENT_MOST`
  (3.2); open air over nothing beside it counts as level 0 (it pours over the
  edge that way) — and a fall pulls down (`FALL_PULL` 4.5). Standing water
  (body, loose) pushes nothing. The player (`PlayerPhysics.current`, joined to
  the walking target), the mobs (`MobAI._physics`) and things dropped
  (`EntityManager._updateDrops`) all ride it. **Things dropped float**: up to
  the surface, riding there, carried by a current and slowed by still water,
  never into the bank.
- **Rain collects** (`rainOn`; `_rainFill` in world.js). While it rains on the
  player, `RAIN_TRIES` (8) columns within `RAIN_REACH` (20) blocks a second or
  so are rained into: the block over a hollow — the open block over ground,
  closed in on all four sides at its level (ground, a wall, water) — gathers an
  eighth of loose water, and a puddle another eighth, up to `RAIN_MOST` (8).
  Only the game whose player is nearest each column does it (`_mine`), and it
  is made as any change to a block is (`_worldSet`: told to the others), so
  two games' rain does not differ. After a storm the dips hold water, which
  soaks away or dries.
- **The climate dries it** (`dryRate`, set each tick from the climate at the
  player): films dry `1 + 1.6 (temp − ½) + 0.9 (½ − humidity)` times as fast,
  between 0.3 and 2.2: twice as fast in a desert, a third in the tundra.
- **Heard** where it runs: streams and falls within `RUN_REACH` (12) blocks
  (`_runningWater`, world.js) play the `stream` and `waterfall` loops.
- **Every game works it out for itself.** What the water does is not told to
  the other games (`_tickWater` sets `_mpApplying`): they are told what started
  it — a block dug, a bucket emptied or filled — and run the same rules.

`test/water.test.mjs`: a bucketful spreading into a puddle and soaking away
(and not in rain); four buckets filling a pit; loose water running down a slope
and falling fast; two buckets staying two buckets, and scooped back; a lake
untouched, a channel dug from it filling to its level, a bucket from it, the
channel dammed and kept; a spring's sheet on open land, a stream running to the
nearest way down and on as loose water when stopped; over an edge and the foot
of a fall; the generator's river step standing still; washing; the edge of the
loaded land; a space too big to fill; and the mesh — one height at every
corner where blocks meet. Water in low ground: a hole dug beyond a low bank
filling to the lake's level, the bank still ground; a pond spilling over a low
rim and falling down the cliff beyond, only where the rim is low, and stopping
when the rim is built up; a rim two wide whose crest stands over the water
holding but for a gap; how far a lake's level reaches the same whichever block
is asked first; a bucket on low ground keeping its eight eighths, none of it in
the ground; and a stream down a gentle smooth slope reaching further over its
low edges, drawn on the ground with no fins and no bottoms.
`__wwWaterRun(steps)` runs it on by hand (it stands still while the game is
paused).

---

## What the world does by itself (`world.js`)

Fire spreads and burns out, a sapling becomes a tree, a lit bomb goes off.
The blocks that do something in time (`tick`) are **kept track of**
(`_ticking`): noted as they are put down or come with a chunk (by its
palette), forgotten as they go — no block is looked at that is not one of them.

**One game runs each**: that of the player nearest the place (`_mine`, within
`TICK_REACH` 56 blocks), and what it changes is told like any change to a
block (`_worldSet`). In an online game a guest's blocks must be near its
player (the host judges), and a fire is not: a guest sends such changes to the
host's game in one piece (`wset`), which does them and tells everyone.

| `tick` | What happens |
|---|---|
| `fire` | Every half second or so: each block beside it that will burn (`flammable`) may catch — upward more readily than down — and becomes fire (a bomb is lit instead; its other half goes with a door). It goes out by water or rain, with nothing left under or beside it, or in the end by itself. At most `FIRE_MOST` (140) burn near one player; past that, what burns just goes. Standing in it hurts |
| `sapling` | After about two minutes (`SAPLING_MEAN`), the tree the generator would build (`StructurePlacer.treeBlocks`), if its trunk has room |
| `bomb` | `BOMB_FUSE` 3.2 s after it is lit (flint and steel, a torch, or fire): a ragged ball `BLAST_RADIUS` 3.4 across is gone — not water, not bedrock — chests spill, other bombs are lit with a short fuse, a quarter of the blocks are left lying, mobs and players near are hurt and thrown (`boom` tells every game, for the noise, the look and its own player). It is seen (`Explosions.js`; the user, 2026-12-05: "a special effect like smoke, fire, sparks"): a flash that lights the ground for a moment (`uBlast`), a fireball of puffs cooling from white to dull red, sparks flying and bouncing, embers drifting up, smoke rolling up and spreading, a ring of dust the colour of the ground, and the crater burning on for `BURN_TIME` (1.6 s) — cards from two fixed pools, glow added and smoke laid over, nothing allocated a blast; Graphics → Particles says how many. It is heard as `explosion` (made, like every sound), or the weather's thunder where a pack has none |
| `campfire` | Heavy rain in the open puts it out |

**Beds.** Lying in one (*Sitting and lying down*) makes it where dying brings
the player back to (kept with their state: `bed`), while it stands. And it
is slept in, at any hour (`_sleepTick`, `_shutEyes`, `_cut`): once everyone
in the world is lying in bed, every `SLEEP_STEP` (1.1 s) and up to
`SLEEP_STEP_JITTER` (0.6 s) more the eyes shut (`ww_sleepShut`: the screen
goes fully dark in 0.35 s, `#sleepFade.shut`), and once they are shut —
`SLEEP_SHUT` (0.45 s) on, so the jump is never seen — the clock cuts forward
between `SLEEP_HOURS_MIN` (0.75) and `SLEEP_HOURS_MAX` (1.75) hours, as it
falls, and they open again (`ww_sleepCut`). (It was an hour every three
seconds, made as the screen began to darken.) Sunrise or sunset
(`SLEEP_EDGES`, 6:00 and 18:00) wakes them, once they have slept
`SLEEP_LEAST` (an hour): a cut that would pass one stops on it. A night is
about a quarter of a minute. With the Daylight Cycle off the clock stands still, and twelve hours'
sleep wakes them. Each hour slept gives `SLEEP_ENERGY` (12) energy and
`SLEEP_HEAL` (1.5) health — `SLEEP_HEAL_FED` (6) with hunger at `SLEEP_FED`
(60) or more — and takes `SLEEP_HUNGER` (1.5) hunger (Survival). The clock
is the host's, so the host's game counts them (`sleep` and `wake` from a
guest) and says when it cuts (`cut`: how far, and to what hour), and every
game shuts its player's eyes, makes the cut once they are shut, and does its
own part.

**Time cut forward is lived through** (`_fastForward`, in every game): what
goes on in time goes on as far as it would have meanwhile, as if the players
had waited awake. The clock, the weather's chain and the clouds on the wind
(`Atmosphere.skip`: steps of 5 s, no lightning made; the host's, sent on at
once); the water, run on until it settles (`_tickWater`, `WATER_FAST` steps
at most); the blocks that do something in time, in half-second steps (fires
burn, saplings grow, lit bombs go off); and the mobs this game runs, for at
most `FAST_MOST` (30) seconds of it in tenths (`EntityManager.fastForward`:
not drawn or heard meanwhile; they wander, graze, fall, appear), with what
lies on the ground made that much older. There is nothing farmed yet; a crop
that grows would be a `tick` block, and be brought on with the saplings.

**Small plants in new land** (`TerrainGenerator._smallPlants`): grass, ferns,
flowers and mushrooms on the ground they grow on (`SMALL_PLANTS`: so much of
that ground, in such a mix; more in a meadow, fewer in the snow), a hash of
the seed and the place a column, thicker in patches. After the trees, only
over ground the terrain left as it was. Not in a world of the old generator,
nor a Flat world without decorations; far terrain does not show them. A biome
may have its own on a ground (`BIOME_PLANTS`, by its name: heather on the
heath, wildflowers on the steppe and in the scrub, ferns in the cloud forest,
ferns thick on the fern forest's moss, only dead bushes in the rocky desert) — only
biomes of worldGen 4 do, so no older world's plants change.

### Adding a Block

1. Add `data/blocks/<id>_<name>.json` with the next available `id`.
2. Add the name to `BLOCK_TYPES` in `src/main.js`.
3. Reference it by name in biome surfaces, geology or structures. Add a stand-in
   to `FALLBACK` in `workers/Biomes.js` if generation uses it, for packs that
   lack it.
4. Give it a `terrainType`: `"mesh"` for natural ground, `"solid"` for anything
   built, see-through or interactive.
5. Give it a texture: `"texture"` / `"textures"` in its JSON (above), painted
   by a recipe added to `tools/gen_block_textures.py`. (A block that is not a
   cube: see *Adding a block that is not a cube*.)
6. Natural ground: give it a `blend`. See-through: say how it is drawn with
   `render` unless the default is right.

---

## Smooth Terrain (hidden world setting)

Each world has a `terrainStyle` of `"smooth"` (the default) or `"blocky"`. It is
on no settings screen: it lives in the world's `user/worlds/<id>/world.json`,
and `TERRAIN_STYLE` in `server/server.js` picks the value stamped into new
worlds. `PUT /api/worlds/:id/settings` also accepts it, though no UI sends it.
It is read only in `startWorldLoad`, so a change applies the next time the world
loads. Worlds created before the setting existed have no value and load blocky,
which is how they were built. Voxel data and the save format are identical in
both styles, so a world can be switched back and forth freely.

A second hidden setting, **`gentleRadius`** (a whole number 0 … 10, 4 by
default: `GENTLE_RADIUS` in `server/server.js`, `GENTLE_DEFAULT` in
`SmoothShape.js`), says how gentle a smooth world's slopes are: how far a
corner on a hillside looks for the steps either side of it, and how wide a
ramp the edge of a step becomes (see *Slopes*). **0 is a world of plain
blocks**: it loads blocky, whatever its `terrainStyle`. It is in
`world.json` too, on no settings screen, accepted by the same `PUT`, stamped
into new worlds, and read only when the world loads; a world without one is 4.
It travels `world.json` → `startWorldLoad` (`gentle`) → the workers' `init`,
`SmoothTerrain` and `SmoothMesher`; an online guest is sent the host's
(`Online.js` `describe`). `npm run shots -- --gentle N` makes its world with it.

In a blocky world none of the code below runs: the worker builds no
`SmoothMesher`, `ChunkManager.smooth` is false, and the physics/entity
`smooth` collider is null.

### Block types

`terrainType` is permanent per block type. Neighbours change a Mesh block's
*geometry*, never its type.

| Type | Blocks |
|---|---|
| `mesh` | GRASS, DIRT, STONE, SAND, GRAVEL, the three ores, SNOW, SANDSTONE, CLAY, SNOW_DIRT, GRANITE, DIORITE; ANDESITE, SLATE, LIMESTONE, COARSE_DIRT, PODZOL, MUD, MOSS, RED_SAND, RED_SANDSTONE, the terracottas, PACKED_ICE, DRY_GRASS, MYCELIUM; SALT, SCORIA, VOLCANIC_ASH; PEAT, LOESS, CHALK, BLACK_SAND, SHELL_SAND, RED_EARTH, TRAVERTINE, SULFUR_CRUST, SILT, LICHEN_STONE |
| `solid` | AIR, WATER, LEAVES and the other leaves, ICE, GLASS (see-through/liquid); WOOD and the other logs, CACTUS, the mushroom blocks, BEDROCK; the interactables; all crafted building blocks; torches, lanterns and the lamp |

Structures built from Mesh blocks (the house's stone frame) are smoothed too.

### Shape model (`engine/SmoothShape.js`)

**The rules** (the user's, 2026-11-20, after the smoothing of 2026-11-17…19
was taken back out; rule 4 widened for slopes on 2026-11-21, when the user
found hillsides still looked like steps, and later that day the edges of
wide steps made gentle: "by default … it flattens out and has a steep slope
at the end … the slopes just need to always be smooth at the edges" — and
then of every step, after "a bunch of steep slopes like in the sand image"
where the ground did not rise again beyond an edge).
Everything below is built to keep them, and `test/smooth.test.mjs` checks
each on random ground:

1. **Inside its own block.** A voxel's top and bottom are heights in [0, 1] of
   the voxel: nothing of it is drawn, stood on or aimed at outside its cube.
   No surface rises into the cell over it. Two exceptions, both where the
   ground is steep: a top comes down through the ground of its own column
   under it to meet ground two or three blocks lower (see *Steep ground*: the
   user, 2026-11-30, "Fix the sharp slopes and angles to be less blocky and
   triangular (allow super steep slopes if that's what it requires)"), and on
   a slope that climbs in x and in z at once the ground meets half way, half
   a block over or under its block (*Half corners*).
2. **It always shows.** Every open top off a slope reaches the top of its
   block somewhere, at a corner it shares with ground as high — except where
   every corner drops (a lone block, a ridge one wide): that is a low crest,
   `SMOOTH_CREST` (a quarter of a block) over the ground it stands on — "very
   subtle, but visible", the user's word of 2026-11-26, when a crest the full
   height of the block jolted out of the ground — and a two-by-two standing
   alone, a low mound `SMOOTH_KNOB` (0.35) high at its middle ("lower the 2x2
   mounds too", the same day). Beside water it is no different: put down in a
   pond at its level, it is a swell under the water's surface. A top on a slope is part of
   the slope's plane and is never level. A block put down off a slope raises
   the middle of its column by at least 0.4 of a block (the least, at the
   outer corner of a group: its one raised corner at full height, the rest
   falling away), or by the crest's quarter if it stands alone or in a line
   one wide; put down on a slope it raises the slope by a quarter
   of a block or more somewhere in its column (filling a gap in the edge of a
   step, it becomes part of the slope, and its middle may rise as little as a
   tenth).
3. **As smooth as it can be.** A slope of steps is one plane from the edge of
   each step to the foot of the next where they are within the gentle radius;
   elsewhere the edge of every step down is a ramp as wide as the radius and
   one more, with level ground beyond — whether the ground rises again or not
   — and the edges of a top that drops away on both sides (a hilltop, a
   plateau, a platform) ramps at most a third of it wide, so it keeps a level
   middle (see *Slopes*). A step nothing leans into — the edge of a top five
   wide or less, the rim of a hole — is a slope across the block that ends,
   which leaves the ground at its foot and rounds onto the ground at its top
   without a crease; a staircase of one-block steps is one plane; corners,
   holes and the ends of ridges are round. A step of one block never leaves a wall, except at a corner with
   ground higher and lower round it at once.
4. **Only its neighbours — on level ground.** A voxel's shape is worked out
   from the 3 × 3 columns round it, on its level and the ones above and below,
   and on level ground from nothing further: a block put down or dug out there
   reshapes it and its eight neighbours, and no others. On a slope a corner
   looks along it for the steps either side, so an edit there can reshape the
   slope round it — up to `SMOOTH_EDIT_REACH` (15) blocks away, though in
   practice within the radius of the step it pairs with.

What rule 1 cost, before steep ground: ground two or more above the ground
beside it could not slope down to it inside its own block, so the rest was a
wall (a cliff, the side of a hole two deep); and where a corner has ground
higher and lower round it at once — many mountainsides and sea cliffs — the
higher ground kept the corner, and a triangle of wall showed on the lower side
of every block: rows of little lit triangles on every steep face ("blocky and
triangular"). Steep ground takes both away for steps of up to `SMOOTH_DEEP`
(3) blocks; a taller cliff is a slope three high over a wall, and a pillar or a
ridge one wide still stands on walls. On a diagonal slope, whose step lines
zigzag, two corners of every tooth are held at a whole level, so the plane
keeps a ripple: about an eighth of a block on a slope of steps two wide on each
axis, a twelfth at three.

**Steep ground** (`SmoothField.dip`, `SMOOTH_DEEP`). Where the tops of the
columns round a corner are two or more apart (`_dipBase`: each column's top
near the level, `_colSurface` — water counts as ground at its surface, a plant
as nothing), every top there meets at one height H: the lowest of them within
`SMOOTH_DEEP` (3) of the highest. Ground further down is no ground for this, so
a cliff taller than that keeps its rounded edge over a wall, as it was. A top
above H comes down to it through the ground under it — its corner is H − y,
under its block — and the rest keep the edge rule's corner (a top under H,
held at its own top, has a wall up to H). So a step of two or three blocks is
one steep slope (two to one or three to one), and where three heights meet
round a corner — the sawtooth of every mountainside — no triangle of wall
shows.

- **The same from every column, or not at all.** Only where each column above H
  is Mesh down to under H, each column is open from its top up to the highest,
  no Solid block is in reach, and water is met only as the lowest ground; then
  every column round the corner finds the same tops and the same H (the reach
  is reckoned from the highest, which every column sees). Not where a top above
  H is **thin** (`_thin`: every corner of it at or under the bottom of its
  block — a ridge or a pillar one wide, a lone block, the middle of three
  heights all round), which would sink out of sight: those stand on walls as
  they did. A bank comes down to the top of the water's block, never under it.
- **Not at the inside corner of the edge of a level top** (three columns of it,
  one lower): coming down there, it cut a notch two blocks into the top at every
  inside corner of an edge that runs at a slant. A slanting edge is a row of
  steep facets down to its outside corners.
- **A top that would come down at one corner alone** (`_alone`: a ledge under
  the rim of a top meets it there) comes down there at most a block under its
  own block, and the lower ground has a wall up to that: down to a ledge two or
  three under, the rim of every cliff was a row of teeth. (Not coming down at
  all there brought the mountainsides' triangles back: theirs are a block deep.)
- **The blocks it cuts.** The top's patch is the whole surface, drawn below its
  block. The blocks of its column it passes through are *cut*: the collider
  gives each of them the top's grid, shifted, as its own top
  (`SmoothTerrain._build`, `shiftGrid(…, j)`); the mesher takes them out of the
  greedy pass (`partial`, which also leaves them open to *What the camera
  cannot see*) and draws, on each level, their side toward open ground from
  their foot up to the top's edge, and toward other ground the wall of that
  ground above their own surface (`SmoothMesher._emitCut`). Between two
  columns the lower one draws the wall, on every level, clipped to it
  (`_clippedStrip`), as a top does on its own level (`_emitWall`, now clipped
  at the bottom of its level too). What the look meets in a cut block is the
  top's block (`ownerAt`: +j; world.js climbs to it). (A half corner's block
  under it is not cut: it is drawn as it was.)
- **Its texture.** A steep patch that comes down under its block shows the
  block's bottom texture (`_emitPatch`: earth under grass, rock under rock),
  not its side, whose top edge — a grass block's fringe — would come round
  again at every level and draw the slope as steps.
- **Straight edges.** An edge ending at such a corner is straight on the lower
  side of higher ground (`_higher`): both come down to the same height there,
  and a shoulder, which bulges, would rise above the higher ground's straight
  edge with nothing to close the gap.
- **Not walked up.** The player's step-up refuses ground that keeps rising
  faster than `STEEP_WALK` (1.6 a block) just past the step (*Player
  physics*): a cliff wants a jump, smooth or not.
- **… but looks like the ground it is.** For two days (2026-12-02 to 12-04)
  natural ground steeper than the walk was drawn as rock in ledges, a shader
  branch (`steepLook`); the user found it ugly ("Steep slopes textures look
  ugly. Remove them.") and it is gone. What is left is *Its texture*, above:
  a patch that comes down under its block shows the block's bottom texture.
- **Drawn in its top's section.** A patch that comes down into the section
  under its own is still drawn: one section more is drawn above the highest
  reached (*What the camera cannot see*; the test allows `SMOOTH_DEEP − 1`).
- Bottoms (ceilings) do not come down.
- `test/smooth.test.mjs` section 9 builds steep ground (a plateau three high, a
  cliff of five, a pillar, a bank over a pond) and checks it is a slope, closed,
  met where it is drawn, owned by its top, and not walked up; the rules on
  random ground let a top come down under its block only at such corners.

**The model.** A deformed Mesh voxel is its unit cube cut from above by a
smooth **top surface** and from below by a smooth **bottom surface**, both
heightfields over the footprint, each pinned at the four vertical edges
(corner heights), joined along each side by an **edge curve**, and filled in by
a smoothstep-blended **Coons patch**. Two voxels sharing a side compute its
curve from the same columns, bit for bit; boundary samples come from
`edgeSample` (the polyline through the edge's own samples), never from the
patch formula.

**Corner heights** (the edge rule), for the four voxels round a vertical edge
at one level:

- a Solid block among them, with another block beside it (of either kind) →
  full (`t=1, b=0`): terrain meets a cube flush. A Solid block that only
  touches the ground corner to corner, with nothing beside it, does not count
- any of them has a block directly above → `t = 1`: the foot of higher ground,
  at the same height as the higher voxel's own corner (the bottom of its block)
- directly below → `b = 0`; all four filled → `t = 1, b = 0` (level ground)
- otherwise the corner drops (`t = 0`): the ground beside goes lower, and the
  voxel comes down to the bottom of its block to meet it
- `b > t` (a sheet with air above and below) → both meet at ½.

"Filled" means neither air, a liquid nor a plant (`soft`): the ground runs on
under a flower. Every height is 0, ½ or 1. **Water is open ground, as air
is** (the user, 2026-12-04, asked how ground under water should look:
"smooth, like on land"): it changes nothing of the shape, so the bed of a
lake and its shore are shaped as dry ground is, and the mesher carries the
water's surface on over a shore that comes down under it (*Meshing*). (From
2026-12-02 to 12-04 water held a corner as a Solid block does, and ground
under and beside it was a cube: the user had found the shore under the
water's edge "turns mesh blocks into an actual block" the other way round.)

**Edge curves.** Level between corners of one height. Between a dropped
corner and a full one the edge rises across the block, as its own
neighbourhood says — the two columns beyond its high end, past the voxels
either side of it (`SmoothField._rising`), which both voxels see: both going
on upward (a staircase) → a straight line; neither (the ground levels off: the
top of a terrace, a mound, a plateau's edge) → a **shoulder**,
`(1 − (1 − s)³)²`, level at foot and top and three quarters of the way up half
way across (a smoothstep keeps half); one of each → half way between (`prof`,
1 straight … 0 shoulder). Where a staircase meets level ground the two sides of
the line slope differently: a crease, the one place a slope bends sharply. An
edge beside a sheet with air under it is straight (`thin`, decided from the
voxels either side). No curve leaves the heights of its ends.

**Slopes** (`SmoothField.lean`). A corner of level ground — all four voxels
round it filled, nothing above them (`C_LEVEL`) — looks along each lattice
line through it (x, z and both diagonals) for the edge of a step down (a
dropped corner, `C_DOWN`) one way and the foot of a step up (`C_UP`) the
other, `down + up` apart, with the world's gentle radius R (`gentleRadius`):

- **The first met each way, both in reach** (`down + up ≤ R + 1`): the corner
  lies `down / (down + up)` of the way up between them. A terrace that narrow
  is one plane with its neighbours — and a block put down near the edge of a
  step is one end of such a plane (which the user liked: "when I place a
  block on a slope, the slope smoothes out nicely").
- **Else the steps the ground is made of**, up to `SLOPE_SEEK` (10) corners
  away: a step counts only if it runs on beyond where it is met (`_runsOn`:
  `UP_RUN` − 1 more corners of higher ground, `DOWN_RUN` − 1 of lower — not
  level ground on its level again, which is the far side of a pit up to three
  wide), and what does not — a block put down, a hole dug, the inside of it —
  is looked past. Then:
  - an edge one way, and the foot of a step up or nothing the other: the edge
    is a ramp R + 1 wide, `down / (R + 1)` and 1 beyond (or the plane to the
    foot of the step up, if that is nearer) — whether the ground rises again
    or not;
  - an edge each way, `p` across (a hilltop, a plateau, a platform): ramps
    `min(R + 1, ⌊p / 3⌋)` wide (R + 1 past `SLOPE_SEEK` + 1, which not every
    corner on it sees across), so a top keeps a level middle third and stands
    its full height; one too narrow for a ramp two wide — five or less, a few
    blocks put down — does not lean.

  Every terrace and top ramps whole. (The ramp first came only from a step up
  within reach, which a placed block gave and a wide natural terrace did not:
  it flattened out and ended in a steep step; then only where the ground rose
  again within 12 blocks, which a sand flat, a hilltop and a plateau do not.)
- The lines that find a slope are averaged — past the ramp a line says 1, or
  the shorter-stepped diagonals had the say alone there and a diagonal slope
  dipped at the top of each ramp — and with none a corner stays at 1.

- A diagonal line that crosses a zigzag step line between two of its corners
  counts half a step less there (`_seek`: both corners beside the line just
  before are past the step too). Measured at the corner beyond, every
  diagonal slope leaned half a block wrong.
- Nothing leans up to a Solid block (a tree trunk, a wall: the ground would
  dip toward every tree near the edge of a step): such corners stop a line
  (`SPAN_CUBE` in the packed span). Water is open ground to a slope, as air
  is: a shore leans down under the water as any slope does.
- A *tooth* — a voxel whose other three corners drop, the outer corner of a
  group — keeps at least half of its one raised corner (`TOOTH_LEAN`), so a
  block put down there still stands out; unless it is one of a row of teeth
  along the other diagonal, as a diagonal slope's zigzag is, which lean as
  far as the slope does. (Kept at full height, every tooth of a slanting step
  line was a little pyramid: a gentle hillside was rows of bumps.)
- Crests are decided by the edge rule's corners, never the lean, and the
  bottoms do not lean.
- A hole dug within R + 1 of ground standing higher, or a block put down that
  near the edge of a step, is the two ends of a slope: the ground between them
  leans. Further off, either reshapes only its neighbours (holes and blocks
  narrower than a step's run are looked past); blocks put down together into
  a top wider than five, or a pit wider than three, are ground like any other
  and round off at their edges.
- Ground under a Solid block (a tree trunk, a cactus) stays at full height
  where it meets it — lower, there would be a gap under the block, whose face
  is not drawn against ground — so on a ramp it rises in a little cone round
  the block's foot.

**Patches.** The smoothstep Coons patch, with two exact forms that are fuller:
a top with one corner up and three down (the outer corner of a plateau, each
block of a two-by-two) is the product of its two edges that rise to that
corner; one with one corner down (an inner corner, the rim of a hole) the same
upside down. Both are exactly their four edges on the sides, so either joins
the patch next to it.

**Crests.** A top whose four corners all drop — a lone block, a ridge, ring or
bend one block wide, the end of an arm, the top block of a diagonal hill —
becomes a *crest voxel*: a low rounded ridge, `SMOOTH_CREST` (0.25) over the
patch of its corners (and never past the top of its block: `crestRise`), from
its centre to the middle of every side it shares with another open top on its
level, with the profile `(1 − (2d)³)²` for distance `d` to the crest lines
(the 4-norm from the centre, so a lone block is a low swell that fills its
square). A side both of whose corners drop, between two open tops on one
level, carries the crest across it as a hump in its edge curve, as high in its
middle — decided by that side's own corners, so both voxels agree and it reads
nothing further: a ring with no middle is one loop, a plus four arms meeting
in a raised centre, and a thin arm runs on into the wide ground it is joined
to. (The crest was the full height of the block until 2026-11-26: "a large
jolt of terrain will come out of the ground"; the top of a diagonal hill,
whose corners are half a block under it, rose a block and a half.) Because the
rise is measured from the corners, a lone block in the air (corners at ½) is a
lens a quarter thick each way, not a flat sheet.

**Beside water a crest is no different** (until 2026-12-04 it rose to the top
of its block there, to stand out of the water): a lone block or a path of
blocks put down in a pond at its level is a low swell under the water's
surface, as it would be under air.

**Knobs.** A corner of level ground (`C_LEVEL`) whose eight neighbouring
corners all drop (`C_DOWN`) is the middle of a two-by-two standing alone
(`SmoothField._knob`; a two-by-two with an arm off it too): it is at
`SMOOTH_KNOB` (0.35) instead of 1, returned by the lean (`_computeLean`), and
the four blocks round it are a low mound — each the product of its two edges
up to the knob, scaled to it (`patchAt`, `s.knob`), those edges shoulders.
(It was a full block's mound, while one wide was a quarter.) Not beside a
Solid block (its corners are not `C_DOWN`); beside water, as anywhere, so an
islet of two by two at the water's level is a mound under its surface. A knob reads the columns round the two-by-two —
two blocks from the far side of it — so on level ground a block put down
there reshapes the far blocks of a two-by-two too. Three by three is not a
knob: a top with a level middle at full height, rounded at its edges.

**Bottoms** follow the same edge rule through a second `SmoothField` that sees
the world upside down (`flipped`; `shape.bot.c` holds `1 − bottom height`),
with straight edges (they are rarely seen) and their own crests. A **sheet with
air on both sides** shows its top and its bottom, which must not cross: its top
edges are straight like its bottom's, both are sampled at the same places, and
the bottom is split into triangles as the top is (`surfaceGrid`'s `like`).

A Mesh voxel with a block above and below is a full cube (fast path), and so is
the level interior of terrain; both stay in the greedy pass.

**Sampling** (`SMOOTH_SAMPLES`, nested): `[0, 1]` for a straight or level
edge, halves for a patch whose corners are well out of one plane with straight
edges all round (`TWIST_SAMPLED`: one corner up or down — as two triangles it
was folded along a crease across the block), quarters for a shoulder (half way
across is a sample, so a step is drawn as high there as it is), eighths for an
edge that carries a crest and for a crest voxel. A patch samples each axis at
the finer of its two edges' sets. Normals come from the patch itself
(`patchAt`), so shading is smooth between the samples; a top only a little
out of plane (most of a diagonal slope) is two triangles, within a fourteenth
of a block of its patch.

**Cost** (`npm run bench:pipeline`, the 25 chunks round the bench's spawn):
about 5,600 opaque triangles a chunk (blocky 1,500; 0.2.0's smooth terrain
3,900), and meshing a smooth chunk takes about 2.8 times a blocky one (on
2026-11-21 the laptop ran 10.4 ms against 3.7 — half its usual speed; the
leaning is about a twentieth of it). `SmoothField` keeps the corner spans and
leans, in flat arrays re-based to the levels a job's chunk has ground on
(`rebase`).

### Meshing (`workers/SmoothMesher.js`)

`prepare()` classifies each Mesh voxel (`isDeformed`: its corners only — the
shapes are worked out once, when they are emitted). Deformed ones are flagged
in `partial`, skipped by `GreedyMesher`, and emitted into the chunk's opaque
geometry: a sampled top patch, a sampled bottom patch, and a strip on each open
side between the two edge curves. `meshGroup(…, smooth)` takes
`{ occ, partial, emit, shore }`; without it the greedy path is exactly the blocky one.

- **Walls between columns** (`_emitWall`). Where two columns do not draw the
  same line along the edge between them — a step of two or more, a corner
  with higher and lower ground round it, ground pinned by a Solid block — the
  higher one's side shows above the lower one's
  edge. The lower one's top voxel draws it, from its own top edge up to the
  top of its level (above that its column is air, and the higher column's own
  faces and strips take over). Nothing in the shape rules therefore has to
  make two columns agree for the mesh to be closed: they agree where the
  ground is a sheet, and where they do not, the gap is drawn.
  **Ceilings the same, upside down** (`_emitWall(…, flip)`): a voxel with air
  under it draws whatever of the column beside hangs below its bottom edge,
  down to the bottom of its level. A ceiling that climbs a block a block in x
  and in z at once — a tunnel running up a diagonal — meets the ceilings
  beside it half way (*Half corners*), while a block held up by the one under
  it keeps its corner: a sliver of that block's side shows under the ceiling
  beside it. Until 2026-12-01 nothing drew it, and every such cave roof had
  holes to see the sky and the land through (the user: "openings in the
  ceiling allowing me to x-ray").
- **Strips end exactly where their two lines cross** (`_strip`): a strip is
  drawn only where its upper line is above its lower one, and a stretch where
  they cross ends in a point on both, so it leaves no crack and nothing pokes
  out.
- Texture heights go two tiles up (`y + 2`) on side-textured patches and
  strips, as they always have.
- **Every Mesh voxel is an occluder** (`occ`), including deformed ones: the
  greedy pass never draws a face between two Mesh voxels. On one level they
  draw identical edge curves along the side they share; where a voxel's top
  edge is lower than the ground beside it, what shows of that ground is a
  wall, drawn as above.
- **Transparent faces are never drawn against Mesh voxels.** Drawing water faces
  there would double-tint the sea floor wherever voxels are partially filled.
- **Water on the shore** (`_emitShores`, through the context's `shore` into
  the transparent sink). Ground beside standing water comes down under its
  surface (water is open ground), so the water's surface is carried on over
  the ground of the shore wherever the ground is under it — each triangle of
  the voxel's top grid cut to where the ground is under `WATER_SURFACE` —
  only for water open to the sky whose surface is as high as standing water's
  — standing water, or a flow seven eighths deep (the 7 on top of every step a
  river comes down, and a stream level with the water it runs out of: the user,
  2026-12-06, "Water should be allowed to flow over terrain that is lower than
  the surface of water") — on the level of the top or one it comes down to, and only on the part of the voxel nearer that water than any
  dry open ground beside it (so it does not run on to ground that drops away
  somewhere dry). The shoreline is a curve, the same in both voxels either
  side of a seam. In the transparent mesh twice, like all water.
- **Smooth shading:** each patch vertex carries the surface normal there (the
  `normals` attribute), and the chunk shader lights every pixel from the
  interpolated normal (see *Lighting*). Neighbours compute the same normal along
  a shared side, so light and wet-ground glints run smoothly across triangles
  and voxels alike. Side strips are flat, with their face's normal.
- **Texture per patch**, from the face closest to the patch's overall
  direction (the plane through its corners), so a curved slope never switches
  texture half way across a block: a top patch shows the top texture unless it
  is steeper than 45° overall, and side strips show the side texture.
- Patches and strips are indexed; each patch's triangulation (`surfaceGrid`'s
  per-cell diagonal) is exactly the one collision uses.

### Ground blending

Smooth ground of two kinds used to meet along the sides of blocks: a lawn ended
on a beach in a staircase of right angles. Now the ground with the higher
`blend` (see *Block Definition Fields*) spreads a little way over the other,
along a ragged line.

- **The mesher says who and from where** (`GreedyMesher.blendCode`). For the top
  of a natural-ground voxel it looks at the surface voxel of each of the eight
  columns around — a step up, level, or a step down, since that is how the
  smooth surface runs on — and takes the highest-ranking ground above the
  voxel's own. The answer is two bytes: that ground's top texture layer, and a
  bit for each of the eight sides it lies on. They ride in the vertex's colour
  bytes, which a textured face has no other use for (`MeshFormat.js`), so the
  vertex is no bigger and the patch's triangles — the ones collision uses —
  do not change. One ground per voxel: where three kinds meet, the middle one
  keeps a hard edge against the lowest.
- **The shader draws it** (`ground()` in `CHUNK_FRAG`): from the position inside
  the voxel (`fract` of the tile coordinates) it finds the distance to the
  nearest side the other ground lies on, and within `BLEND_REACH` (0.7 blocks)
  a noise decides which ground a pixel shows — not a fade, so it reads as one
  lying over the other. At the shared side it is always the neighbour, which
  is what makes the line continuous from voxel to voxel.
- **A block alone keeps its face.** Where the other ground lies on two
  opposite sides (or two opposite corners) of a voxel — a single block of dirt
  in a lawn, an ore in a stone floor, a path one block wide — it reaches only
  `BLEND_REACH_HEMMED` (0.2) in: the full reach from every side left a lone
  block looking like the ground round it (an ore in sand vanished altogether).
  So it is still plainly itself, with a frayed edge.
- Flat ground is greedy-meshed, so the code is part of what faces must share to
  merge: it goes in the high half of the (now 32-bit) opaque mask. Tops along a
  straight border all carry the same code and still merge into one quad.
- The same function gives all natural ground **a little variation on a scale
  larger than a block** (±12%, from the cloud noise texture at 64 blocks a
  tile), so a wide stretch of one ground does not look stamped out. Both read
  the world position from `tilePos()` (see *Chunk Shaders*).
- Blocky worlds blend nothing (the code is only computed with the smooth
  mesher's `read`); `test/mesher.test.mjs` checks both.

### Chunk edges

A voxel's shape reads the columns next to it, and on a slope a corner's lean
looks up to `SLOPE_SEEK` + `DOWN_RUN` − 1 (14) corners further (rule 4); the
wall a voxel draws for the ground beside it follows that ground's shape. So
the smooth pass reads `SMOOTH_REACH` (16) blocks past a chunk: **the whole of
the eight chunks round it**. A mesh job carries them all anyway (`neighbors`,
and `diagonals` for the light), and the worker hands the four diagonals,
expanded, to the smooth mesher too. (Mesh jobs used to carry a block of
columns from each diagonal chunk besides, `corners`, copied on the main
thread for every job.) In smooth worlds `ChunkManager`:

- re-meshes all eight neighbours when a chunk loads, diagonals included;
  blocky worlds only relight the diagonals. See *Re-mesh on Neighbour Load*
  for how these are coalesced.
- `markEdited` re-meshes all eight chunks round an edit (with their light):
  an edit anywhere in a chunk can reach every one of them.

Missing neighbours read as `SENTINEL` (a filled cube) on both sides, just as in
blocky meshing.

### Collision

`SmoothTerrain` (in `SmoothShape.js`) builds shapes with the **same functions**
the mesher uses — the same sampled grids and the same triangulation — so what
you collide with is what is drawn. A box hits a deformed voxel when the highest
point of its top surface under the box footprint is above the box bottom (exact,
by clipping each triangle to the footprint, allocation-free). Every shape is
inside its own voxel, so no voxel is cut to another's surface.

It is asked only as far as needed (`cellBlocks`, `gridExceeds`): each shape
keeps the highest and lowest its top and bottom go (`tHi`, `tLo`, `bHi`,
`bLo`), which settle most tests at once — the voxels round a body's feet are
wholly under it or wholly over its bottom — and otherwise a grid cell none of
whose corners passes the line is skipped and the first triangle over it ends
the search. The answer is exactly the clipped one (`test/smooth.test.mjs`
compares the two on 7,000 boxes over rough ground).

Shapes and what they are worked out from are cached **chunk by chunk**, and a
change drops only the chunk it happened in and the eight round it
(`WorldState.changeLog` — the chunk of each of the last 256 changes, with
`changeSeq` counting them; `editVersion` still says that something changed).
Nothing reads further than `SMOOTH_REACH` (16) away, inside the eight.
Dropping everything on every edit and chunk load had the player's and every
mob's footing worked out again each frame while chunks streamed in. Where the
world says what kind of shape each block is (`WorldState.shapeKind`, set in a
smooth world), only a change of that counts (`shapeLog`, `shapeSeq`,
`shapeVersion`): water coming and going is open ground either way, and the
water moving about a hillside would otherwise drop the shapes round it at
every step.

For the water (*Water in low ground*) a shape also says how much of its block
it fills (`fillAt`: the volume between its bottom and its top, kept with the
shape) and how high the ground stands along each side of it (`sideLow`: the
lower of the two corners of its top there; 1 for a full cube).

`PlayerPhysics` adds `STEP_HEIGHT` (0.6) step-up for blocked grounded moves and
`SNAP_DOWN` (0.6) to keep the player on a descending slope. Both stay below one
block, so a full cube or an un-smoothed cliff still needs a jump. Mobs step up
the same way; dropped items and the suffocation/head checks test the point
against the shape.

**What is looked at is the ground as it is drawn** (`raycast`'s `inside`,
`_inDrawn` in `world.js`). The ray still steps from voxel to voxel, but a
Mesh voxel is only met where the ray, on its way through it, comes to a point
inside its shape (tried every 0.04 of a block): it passes over the cut-away
part of a slope to whatever is behind. The block looked at glows (see *The block under the crosshair*).

---

## Chunk Data (`ChunkData.js`)

Each chunk column is 16×640×16 voxels (`CHUNK_VOLUME = 163,840`).

**Voxel index formula:**
```js
index = lx + ly * CHUNK_SIZE + lz * (CHUNK_SIZE * CHUNK_SIZE_Y)
// lx ∈ [0,15]  ly ∈ [0,447]  lz ∈ [0,15]
```

**Chunk-to-world XZ coordinate conversion:**
```js
worldX = cx << 4    // cx * 16
cx = worldX >> 4    // Math.floor(worldX / 16)
// Y is absolute — local Y = worldY - WORLD_MIN_Y
```

**ChunkData properties:**
- `generated: boolean` — terrain pass complete
- `meshed: boolean` — at least one mesh has been uploaded
- `dirty: boolean` — needs re-mesh (set true after block edit)
- `minFilledY`, `maxFilledY` — local-Y extent of non-air voxels. Lets the mesher
  skip the empty sky and keeps mesh bounding spheres tight. Widened (never
  narrowed) by `setVoxel`; recomputed on load.
- `mesh`, `transparentMesh` — Three.js Mesh handles, owned by `world.js`
- `wet` — null, or a Map of voxel index → the id of the water in that block of
  low ground (*Water in low ground*; `getWet` / `setWet`, which marks the chunk
  dirty; `setVoxel` clears the block's). Not saved; sent with each snapshot
  (`wet`: a `Uint32Array` of index, id pairs, or null)

Note: `ChunkData` has no `cy` field. The constructor is `new ChunkData(cx, cz)`.

**Storage:** `_palette` (unique block ids, at most `MAX_PALETTE`) plus
`_indices`, a `Uint8Array` of palette slots — **for the chunk's filled rows
only**. `setVoxel` refuses and logs rather than overflowing the palette —
wrapping to slot 0 would punch an AIR hole in the column.

A generated or loaded chunk stores exactly its filled band
`[minFilledY, maxFilledY]`, as rows `[_lo, _lo + _rows)` in the layout below
(the one `snapshot()` sends); every voxel outside them is AIR. The sky above
the terrain is most of a column, so the whole column (`CHUNK_VOLUME` bytes, as
it used to be) was about twice the memory: 92 → 55 MB of voxels at render
distance 14. A block placed outside the stored rows grows them (`_cover`, 8
rows of slack); `getVoxel` answers AIR there. The palette's slot 0 is whatever
block came first — usually bedrock, not AIR — so anything that fills the rows
left out uses AIR's own slot (`_airSlot`). Nothing outside `ChunkData` may read
`_indices` by `voxelIndex`: use `getVoxel`, `toUint16Array()`, or
`writeIndices(target, offset)` for the whole column in the save format.
`test/chunkdata.test.mjs` checks all of it against a plain array.

**`snapshot()` vs `toUint16Array()`:** the mesh path uses `snapshot()`, which
hands the worker the compressed `{ palette, indices, minY, maxY }` pair. The
buffers are fresh copies so they can be **transferred** rather than
structure-cloned, and the palette expansion runs on the worker.
`toUint16Array()` remains for tooling and tests; do not reintroduce it on the
mesh path — expanding five chunks per mesh job on the main thread was the
single largest source of frame-time churn.

`snapshot().indices` holds **only the filled band** `[minY, maxY]`, packed one
block per z slice: `indices[(ly − minY)·16 + lx + lz·bandSize]`, with
`bandSize = (maxY − minY + 1)·16`. Everything outside the band is AIR by the
`minFilledY`/`maxFilledY` invariant, so it need not be sent — the sky above the
terrain is most of a column, so this halves the bytes and the allocation. Every
mesh or light job copies nine of these on the main thread, which made
`snapshot()` the largest main-thread cost while loading. It is the layout the
chunk is stored in, so for a chunk nobody has built above or below, a snapshot
is one copy of `_indices`.

**Arriving from generation:** the worker palette-compresses a new chunk itself
(`compressVoxels`, in `ChunkData.js`, which returns only the filled rows) and
the main thread only calls `adoptCompressed()` — no per-voxel work and no copy
on the render thread. `loadVoxels(Uint16Array)` wraps the same two for tools
and tests. A chunk loaded from the server arrives as the whole column
(`ChunkData.deserialize`), which keeps its filled rows and lets the rest go.

**Chunk lookups** (`WorldState.getChunk`) keep the last chunk looked up, since
voxel reads come in runs within one chunk (collision, raycasts, smooth shapes,
mob AI) and building the `"cx,cz"` string was most of each lookup — every
`getBlock` used to allocate one. `setChunk` / `removeChunk*` reset it, so the
chunk map must only be changed through them. ChunkManager's per-frame scan
likewise reuses the keys it builds when the residency set changes.

---

## Worker Pool (`WorkerPool.js`)

Workers are created as **module workers** (`{ type: 'module' }`), which allows the worker files to use ES module `import` statements.

**Worker count:** `max(2, min(hardwareConcurrency - 1, 8))`

**Lifecycle:**
1. Construct: `new WorkerPool(workerUrl)` — workers are created but idle.
2. Init: `await pool.init({ seed, blockRegistry, biomes })` — broadcasts init to all workers, resolves when all respond `{ type: 'ready' }`. A worker that fails before it answers is started again, twice at most, and after that the pool goes on without it: a load used to wait for ever on one (seen once, on six of seven workers together, and never again).
3. Dispatch: `pool.dispatch(job, callback, xfer, priority)` — queues job; when a worker is free it picks up the next job.
4. Clear: `pool.clearQueue()` — cancels pending (not yet started) jobs.

**Lazy payloads:** `job` may be a function `() => ({ job, xfer }) | null`, called
when a worker actually takes the job. `ChunkManager` uses this for every job:
chunk snapshots (~1 MB per mesh job) are copied only when they are about to be
used, so they are current rather than as old as the queue, the queue holds no
copies, and a job whose chunk has since unloaded returns `null` and costs
nothing — its callback gets `{ type: 'cancelled' }`.

**Important:** Transferable buffers sent **to** workers for meshing are copies — `WorldState` retains ownership. Only geometry output buffers are transferred back (zero-copy).

**Snapshot buffers come back** (`takeBuffer`, a reply's `recycle`). A mesh or
light job's nine snapshots were nine fresh ArrayBuffers of 50–110 KB, garbage
as soon as the worker had expanded them — and allocating one is ten times the
cost of the copy into it (25 µs against 2.3 for a typical chunk). The worker
now hands the buffers its snapshots came in back with its reply, the pool
keeps them by size (a power of two, 96 of each at most), and
`ChunkData.snapshot(take)` copies the next snapshot into one. About nine in
ten are reused while terrain streams in (`__wwDebug().recycledBuffers`);
copying for the workers went from 7% of the main thread to 1.4%, flying at
render distance 16.

---

## Chunk Manager (`ChunkManager.js`)

Drives the chunk lifecycle every frame via `chunkManager.update(playerPos)`.

### Which chunks are loaded

A **square**: every chunk within `renderDistance` of the player's chunk on both
axes — (2rd+1)², 289 at the default 8. It used to be the circle inside that
square, which hid the corners the player could otherwise see down a diagonal;
the chunk fog is shaped to match the square (see *Scene Setup*). The player's
chunk is `floor(x / 16)` (a `| 0` truncation put the sliver x ∈ (−1, 0) in
chunk 0). Jobs are still ordered by Euclidean distance, nearest first.

**One ring more is loaded than is drawn** (`LOAD_MARGIN`, 1; the user,
2026-12-06: "Something is causing a massive CPU spike every so often", worst
at a long render distance). The chunks at the edge of the render distance were
meshed with nothing beyond them, so each time the player crossed into another
chunk the whole edge row was meshed again with its new neighbours — at render
distance 16, 33 chunks meshed twice for every 33 new ones, in one burst. Now
the ring past the edge is generated but not meshed or drawn
(`onChunkHide`: its mesh goes, its voxels stay), so every drawn chunk is
meshed once, with all its neighbours there. It costs that ring's voxels.

### Residency set caching

Building the set of chunks that should be resident allocates roughly 500 string
keys, so it is rebuilt **only when the player crosses a chunk boundary or the
render distance changes** — not on all 60 `update()` calls per second. The
unload sweep is gated on the same condition, since the set is the only thing
that can make a chunk unnecessary. A cached parallel `[cx, cz, …]` array lets
the missing-chunk scan run without parsing keys back out of strings.

### Priority

```
priority = euclideanDistance(chunk, player)
```

Lower sorts first. Job priority within the worker pool is separate:

| Priority | Job |
|---|---|
| 0 | Re-mesh or relight of a chunk already on screen — a stale seam is the most noticeable wait |
| 1 | First mesh — a new chunk appearing |
| 2 | Terrain generation — slowest, can wait behind mesh work |

### Callbacks (wired in `world.js`)

```js
chunkManager.onMeshReady   = (cx, cz, geo, light) => { /* build meshes */ }
chunkManager.onLightReady  = (cx, cz, light)      => { /* new light texture */ }
chunkManager.onChunkUnload = (key)                => { /* dispose meshes */ }
```

### Re-mesh on Neighbour Load

A chunk's faces at its seams and its sky light depend on its neighbours, so
when a chunk arrives its eight neighbours need updating: a full re-mesh for the
face neighbours (and, in smooth worlds, the diagonals too), a light-only job for
blocky diagonals, whose geometry is unaffected.

These go through **`_schedule`**, which holds a chunk (in `_gated`) while any
neighbour that is due to load — inside the render distance — has not been
generated yet. Its job would only have to be redone when that neighbour
arrives. A held chunk is re-examined when a neighbour arrives or when the
residency set changes, so it cannot be stranded; neighbours outside the render
distance are not waited for, so edge chunks still appear. Without this a chunk
was meshed once when it arrived and again for every neighbour arriving after
it: on average 4.4 times while an area loaded in smooth worlds, and up to 8.
Now it is once. `test/chunkmanager.test.mjs` measures this and checks that
every chunk ends up meshed however the player moves.

Block edits (`markDirty` / `markEdited`) bypass the hold and mesh at once.

There is **one geometry group per chunk** (all six face directions): one opaque
and one transparent mesh, so at most two draw calls. There used to be a ±Y
group and a ±X/±Z group, so a horizontal neighbour could replace just the
sides; with neighbour work coalesced the partial re-mesh was rare, and it cost
a whole extra draw call on every chunk (render distance 8: 435 → 247 draw
calls in smooth worlds, 516 → 344 in blocky).

### Generation requests

Each generation request carries a token (`_pendingGen`: key → token), and its
result is only used if the token is still current. The unload sweep also drops
pending requests that left the render distance — they are not in
`world.chunks` yet, so the chunk sweep never saw them. A job still in the pool
queue is then skipped entirely (lazy payload), and one already running is
discarded on arrival. Previously a cancellation set missed both cases: chunks
left behind while generating were installed out of range anyway, then meshed
and uploaded for nothing.

### Failure handling

A job that comes back with `{ type: 'error' }` clears the chunk's pending flag
(and marks it dirty for mesh jobs) so `update()` retries it on a later frame,
rather than leaving a permanently missing chunk.

---

## Worker Protocol

All communication uses `postMessage`. Typed array buffers are transferred (zero-copy) where noted.

### `init`
**Main → Worker:**
```js
{ type: 'init', seed: number, blockRegistry: object[], biomes: object[], blockFaceMap: object,
  terrainStyle: 'blocky' | 'smooth',
  gentle: number,          // the world's gentle-ground radius (smooth worlds; see Slopes)
  flat: object | null,     // a Flat world's settings (see Flat worlds), else null
  terrain: object[],       // data/terrain definitions (geology.json)
  worldGen: number,        // the world's generator version; missing = 1 (legacy/)
  farPalette: Float32Array }  // far terrain's colour per block id, r g b (see Far Terrain)
```
**Worker → Main:**
```js
{ type: 'ready' }
```

### `generateChunk`
**Main → Worker:**
```js
{ type: 'generateChunk', taskId, cx, cz }
```
**Worker → Main:**
```js
{ type: 'chunkGenerated', taskId, cx, cz,
  palette: Uint16Array, indices: Uint8Array /* rows minY … maxY only */, minY, maxY }
// both buffers are transferred; the main thread adopts them as-is
```

### `meshChunk`

Chunk voxels cross the boundary **palette-compressed**, not expanded, and only
over each chunk's filled band (see *Chunk Data*). The copies are transferred
rather than structure-cloned, and the palette expansion happens on the worker
instead of blocking the frame. `ChunkData.snapshot()` produces these;
`worldWorker` expands them into reusable scratch buffers, expanding only the
band and clearing just the rows a previous job left outside it.

**Main → Worker:**
```js
{
    type: 'meshChunk', taskId, cx, cz,
    chunk: { palette: Uint16Array, indices: Uint8Array, minY, maxY,
             wet /* Uint32Array of [voxel index, water id] pairs, or null: water in low ground */ },
    neighbors: { "1,0": <same shape>, ... },   // four horizontal keys only:
                                               // "1,0" "-1,0" "0,1" "0,-1"
    diagonals: { "1,1": <same shape>, ... },   // the four diagonal chunks: sky light, and in
                                               // smooth worlds the shapes (SMOOTH_REACH 16)
}
// every palette + indices buffer is transferred
```
**Worker → Main:**
```js
{ type: 'chunkMeshed', taskId, cx, cz, geo, light }
// light: { data: Uint8Array, y0, h, block } — sky light, see Lighting; `block` is
// the block light in the same layout ({ data, y0, h }) or null when no light
// source is in reach. Both data buffers are transferred.

// geo holds all six face directions:
{
    positions, tints, uvs, normals, indices,                      // opaque mesh (and cutouts)
    transparentPositions, transparentTints, transparentUVs,       // transparent mesh: water, ice —
    transparentNormals, transparentIndices,                       // every face twice, indices back to front
    yMin, yMax,        // local-Y extent, used for the chunk's culling box
    rain,              // Float32Array(256): where rain stops in each column, x fastest —
                       // world Y of the top block's top, or of a deformed Mesh voxel's
                       // surface at the column centre; NaN for an empty column
    sections,          // Uint32Array(29): the opaque indices are in order of 16-level
                       // section, and section s is indices sections[s] … sections[s + 1]
    conn,              // Uint8Array(28 × 6): for each section and each of its faces, a bit
                       // for every face open space joins it to (see *What the camera cannot see*)
}
// all geometry ArrayBuffers are transferred
```

`rain` feeds the render thread's `RainHeightmap` (Precipitation.js). It used to
be computed there, a couple of chunks per frame, and in smooth worlds that meant
hundreds of smooth-shape evaluations per chunk against the live world — a third
of the main thread while new terrain streamed in. The worker has those shapes
memoised from meshing the chunk (`SmoothMesher.topHeight`).
`test/worker.test.mjs` checks the heights against the collider.

**A vertex is 24 bytes** (`engine/MeshFormat.js`, shared by the meshers and
the shaders):

| Array | Type | Holds |
|---|---|---|
| `positions` | `Float32Array`, 3 | Chunk-local position |
| `tints` | `Uint8Array`, 4, normalised (`tint`) | a: the texture layer, `NO_LAYER` (255) for an untextured face. r g b: an untextured face's colour (no light baked in); on a textured face, which has no colour of its own, how it blends — r the texture layer that spreads over its edges, g a bit for each of the eight sides it comes from (0: none), b 255 on natural ground (see *Ground blending*) |
| `uvs` | `Uint16Array`, 2, normalised (`uv`) | Tile coordinates × `UV_SCALE` (128) — they run from 0 to the world height |
| `normals` | `Int8Array`, 4, normalised (`nrm`) | The surface normal × 127, and the block's glow × 127 |
| `indices` | `Uint16Array`, or `Uint32Array` past 65,535 vertices | 65535 itself is WebGL 2's primitive-restart index |

It was 40 bytes — colour, layer and uv as floats — with 32-bit indices, and
chunk geometry was by far the most memory the game held: about 560 KB a chunk
on the GPU (which on integrated graphics is the machine's RAM), 184 MB at
render distance 8 and 473 MB at 14. Now 107 and 275 MB. The meshers still build
in float sinks and pack once when a mesh is finished (`_sinkArrays`); the
vertex shaders unpack with `tintLayer()` and `tileUV()` (`MESH_VERT_GLSL`).
Keep every attribute a format Direct3D has natively — normalised bytes and
shorts, four bytes rather than three: ANGLE converts anything else to floats on
the CPU at every upload, and a non-normalised integer attribute read as a float
is one of those. At most 255 texture layers can be addressed (`world.js` logs
an error past that). A geometry with no `tint` (a mob in the shadow pass) reads
the default alpha 1: no texture, so it casts.

The chunk shader lights from the normal (see *Lighting*). The colour used to
carry baked sun brightness, with the shader taking its normal from screen-space
derivatives — one flat normal per triangle, which is what made smooth terrain
look faceted, most of all when wet.

Model blocks (torches, lanterns) are drawn only if the chunk's palette has one
(`GreedyMesher.hasModels`), so other chunks skip the scan.

### `lightChunk`
Light only (sky and block), for a chunk whose geometry is current but whose light changed
(an edit or a load up to 15 blocks away in a neighbour).
```js
{ type: 'lightChunk', taskId, cx, cz, chunk, neighbors, diagonals }   // Main → Worker
{ type: 'chunkLit', taskId, cx, cz, light }                           // Worker → Main
```

### `farTile`
One far-terrain tile (`workers/FarTiles.js`): the square at `(x0, z0)`,
`cells × step` blocks wide, as a heightfield with its trees and buildings
standing on it. No chunk data goes either way; `edits` are the surfaces of the
chunks in it that the player has changed (see *Far Terrain*).
```js
{ type: 'farTile', taskId, x0, z0, step, cells,
  edits /* optional: [{ cx, cz, heights: Int16Array(256), ids: Uint16Array(256) }] */,
  mergeWater /* optional: the water laid on the ground, as one surface (the map) */ }      // Main → Worker
{ type: 'farTileBuilt', taskId, x0, z0, step,
  positions /* Float32 xyz, tile-relative */, colors /* Uint8 rgb + foot z */,
  normals /* Int8 xyz + foot x */, indices /* Uint16, or Uint32 past 65,535 vertices */,
  yMin, yMax, features /* shapes standing on the ground */,
  water /* the water over the bed, in the same layout ((cells+1)² vertices, Uint16
           indices), or null: none, or mergeWater */ }                                     // Worker → Main
// every buffer is transferred
```
The ground's vertices come first ((cells+1)², then the skirts), the shapes
after. A vertex's two spare bytes are the offset to the foot of what it belongs
to, in sixteenths of a block (0 for the ground).

### `error`
Any handler that throws is caught in `worldWorker` and reported:
```js
{ type: 'error', taskId, message: string }
```
`WorkerPool` releases the worker slot and invokes the job callback with
`{ type: 'error', error }`. `ChunkManager` clears its pending flag so the chunk
is retried on a later frame. Without this an uncaught worker throw left the pool
believing the worker was still busy — losing both the worker and the chunk
permanently, which showed up as a hole in the world that never filled in.

---

## Noise System (`workers/noise.js`)

The current generator uses **`Simplex`**: one instance per noise field, each
with its own permutation from `hashSeed(seed, …)`. Fields are then independent
patterns rather than one lattice read at offsets (which line up whenever two
offsets differ by a multiple of the 256-cell period), and there is no module
state, so the main thread (`Climate`, spawn search) and every worker can hold
the same fields. Methods: `noise2`, `noise3` (the same algorithm as below,
`[-1, 1]`), `fbm2(x, z, octaves, freq, gain, lacunarity)` (octaves shifted apart
so they do not all cross zero at the origin) and `ridged2` (squared ridges,
`[0, 1]`). A single octave has a spread (s.d.) of about 0.44, three octaves
about 0.29 — thresholds in `Geography.js` are set against those.

The module-level functions below keep one seed in module state; only the legacy
generator uses them. Call `setSeed(worldSeed)` before generating with them.

| Function | Description |
|---|---|
| `setSeed(seed)` | Rebuilds the permutation table from a 32-bit integer seed |
| `noise2D(x, z)` | Raw 2D simplex noise, returns `[-1, 1]` |
| `noise3D(x, y, z)` | Raw 3D simplex noise, returns `[-1, 1]` |
| `fbm2D(x, z, octaves, freq, persistence, lacunarity)` | Fractional Brownian Motion — layered 2D noise, returns `≈[-1, 1]` |
| `fbm3D(x, y, z, octaves, freq, persistence, lacunarity)` | Layered 3D noise |
| `ridged2D(x, z, octaves, freq, persistence, lacunarity)` | Inverted absolute value — produces sharp ridges, returns `[0, 1]` |
| `warpedFbm2D(x, z, octaves, freq)` | Domain-warped FBM — dramatic cliffs and overhangs |
| `hashSeed(seed, a, b, c, d)` | Deterministic PRNG — returns unsigned 32-bit integer |
| `randFloat(seed, a, b, c)` | Deterministic float in `[0, 1)` |

**Important:** `hashSeed` always returns an **unsigned** 32-bit integer (`>>> 0` applied to final result). JavaScript bitwise XOR produces signed integers — missing this `>>> 0` will cause negative modulo results and index-out-of-bounds bugs.

---

## World Generation

The land is shaped first, from world-wide fields that know nothing about
biomes; biomes are then chosen from where each column ended up and decide only
what it is made of and what grows on it. One mountain range can therefore run
from forest through taiga to snow, or cross from desert into grassland.

| File | Role |
|---|---|
| `workers/Geography.js` | The shape of the land: continents, mountains, hills, plateaus, coasts, rivers, fjords, lakes, climate. Picks each column's biome. Pure functions of world (x, z) and the seed. |
| `workers/Biomes.js` | Biome definitions: normalising the JSON, choosing a biome for a column, block-name fallbacks (`blockIdOf`) |
| `workers/TerrainGenerator.js` | Voxels: rock layers, soil and snow, water and ice, then caves, rock blobs and ores; `generate()` adds the structures |
| `workers/Caves.js` | Tunnels, noodles, caverns, underground valleys, shafts, ravines |
| `workers/StructurePlacer.js` | Trees, cacti, huge mushrooms, boulders, houses |
| `workers/legacy/` | The generator from before this one, frozen, for worlds made with it (below) |
| `data/biomes/*.json` | 52 biomes and a variant of each, 104 files (`slot`: each one's place; `since`: the version that brought it; `variantOf`: the biome it is a variant of) |
| `data/terrain/geology.json` | World-wide materials: deep stone, rock blobs, ores, cave densities |
| `engine/Climate.js` | The climate at the player, for weather — from the same geography |

Everything is deterministic in the seed and world position, so a chunk is the
same whenever it is generated and matches its neighbours at every seam: a river
or a mountain range carries on into the next chunk because the field it comes
from does. `test/terrain.test.mjs` checks determinism, seams and more.

### Which generator a world uses (`worldGen`)

New worlds are stamped `"worldGen": 8` (`WORLD_GEN` in `server/server.js`,
matching `TerrainGenerator.WORLD_GEN`). A world keeps the generator it was made
with, so unexplored land still matches what the player already has, with no
seam: one with no value predates the overhaul and uses
`workers/legacy/LegacyTerrainGenerator.js` with its structure placer and a
frozen copy of the biomes of that time (`legacyBiomes.js`); one stamped 2 uses
`workers/legacy/v2/` — Geography, TerrainGenerator, Caves, StructurePlacer and
Biomes as they were on 2026-11-30, before rivers came down from the hills and
trees were grown of branches. `worldWorker` picks by the `worldGen` sent in
`init`; `Climate` and the spawn search in `world.js` do the same. **Do not
change what a legacy generator produces**: `test/terrain.test.mjs` pins both to
a hash of their output. They share the data, and stay the same because blocks
are looked up by name and a biome's structure types they do not know are
skipped — so add new types to a biome's `structures`, never change an old
one's frequency. (Old worlds' leaves do look new — the blocks are the same
ids — and their logs are the woods' blocks of wood: see *Trees of branches*.) To change terrain for existing worlds, bump `WORLD_GEN` and keep
the current generator as the next legacy one.

**Worlds of 3, 4 and 5 are made by the same code; they differ in their biomes**
(5 also in its lakes' floors and its mountains: *Lakes*, *Mountains*, which go
by the `BiomeSet`'s `worldGen` — Geography's `lakeBowls` and `tall`)
(and in rivers running into standing water: see *Rivers*, which goes by the
`BiomeSet`'s `worldGen` too)
(`Biomes.js` `biomesOf`; the user's ask of 2026-12-01: take out the mushroom
fields — "copying Minecraft directly and is not permitted" — and add ten
biomes). A biome JSON may say which version brought it (`"since": 4`): an
older world goes on without it, so its land is what it was always going to be.
And a biome's place in the list seeds its patches and its bands
(`TerrainGenerator._compile`, `biomeIndex`), so every biome of ours says where
it goes (`"slot"`: the order the files happened to be read in, which differs
from one system to another, no longer decides it). The slot of a biome taken
out stays, empty — `RETIRED_<slot>`, which no column can choose — so the ones
after it keep theirs: MUSHROOM_FIELDS was slot 12, and worlds of 2 and 3 are
the same chunk for chunk except where its land was (a mushroom island is now
whatever was next best there). A pack's biome without a slot goes after ours.
`BiomeSet(defs, worldGen)` and `TerrainGenerator(…, flat, worldGen)` apply it,
`biomesOf(defs, 2)` is handed to the frozen v2, and `worldWorker`, `Climate`
and the spawn search pass the world's version. Without one a `BiomeSet` has
every biome (the tools). **`test/terrain.test.mjs` pins worldGen 3 to a hash
too**: change what the current generator makes for 4 and you must freeze a
copy of it for 3 first, as v2 was. A new biome takes the next slot and
`since` the version it comes with (and bump `WORLD_GEN`). **worldGen 4 is
pinned to a hash as well**, since 5 came (2026-12-05), **and worldGen 5**,
since 6 came (2026-12-06), **and worldGen 6**, since 7 came (2026-12-07),
**and worldGen 7**, since 8 came (2026-12-08).

**Worlds of 6** are 5's but for their rivers and lakes, which come from a
drainage network (*Rivers and lakes of worldGen 6*, below); Geography makes
it only for a `BiomeSet` of worldGen 6 on (`_hy`), and a house's roof there
is the block of oak wood (below), so worlds of 5 are as they were.

**Worlds of 7** (2026-12-07; `Geography.wide`, for a `BiomeSet` of worldGen 7
on) are 6's with gentler, fewer mountains (*Mountains*, `WIDE`), biomes
`BIOME_SCALE` (3.2) times as wide (*Biomes*), and banks that hold water up a
block higher than it (*Rivers and lakes of worldGen 6*). Their `RegionBuffers`
work out the corners of the ring round a chunk too (`corners`), which the
banks read, so one column is still the chunk's value bit for bit.

**Worlds of 8** (2026-12-08; `Geography.deep`, for a `BiomeSet` of worldGen 8
on) are 7's with **much deeper oceans** (the user: "Oceans should go much
deeper"; *Continents*). Their land is 7's to the block: only ground already
more than `DEEP_FROM` (4) under the sea is lowered.

### Flat worlds (`engine/FlatWorld.js`, New World → World Type)

A world made with **World Type: Flat** has `"worldType": "flat"` and a `flat`
object in its `world.json` (fixed when it is made, like the seed), and no land
is shaped for it at all: every column is level, its top block at `FLAT_TOP`
(64, sea level — the fog, clouds and weather are set against that height), dry,
with no caves, rock blobs or ores. Two kinds (`flat.mode`):

| Mode | The ground | Biomes |
|---|---|---|
| `layers` | The player's own stack, `flat.layers`: `[{ block, depth }]`, top first, up to 16 layers of up to 64 blocks. Under the last there is nothing (so a stack without bedrock can be dug through) | One for the whole world, `flat.biome`: its weather and what grows |
| `biomes` | Each column is its biome's own ground — top, layers, stone, deep stone, bedrock — as in a normal world | By climate, land biomes only: the same climate fields, so a seed has its hot and cold country where a normal world of that seed has them |

`flat.decorations` (trees, plants, boulders) and `flat.structures` (buildings)
turn the structure placer's two kinds on and off (`StructurePlacer.plants` /
`.buildings`, tested in `_typeAt`, so far terrain follows). The placer still
wants its ground: nothing grows on a top layer of stone.

It is the ordinary generator with the geography switched off, not a second
one: `Geography` takes `flat` and answers `region()` / `column()` from
`_flatRegion` (level, dry, no slope; biome fixed or chosen by climate), and
`TerrainGenerator` skips caves, blobs and ores and, in `layers` mode, fills a
column from `flatLayers` and reports its top layer as the cover. Everything
that reads the geography therefore just works: far terrain, the weather's
climate (`Climate` takes `flat` too), and the spawn search (`findSpawn`
answers at once — it is all dry, level land). `flat` travels
`world.json` → `startWorldLoad` → the workers' `init`; `normaliseFlat` checks
it wherever it arrives, and the server checks it when the world is made
(`cleanFlat`, the same rules — it cannot import the game's source).

The form (`game.html`, `main.js`: `FLAT_PRESETS`, `_renderFlatLayers`,
`readFlatForm`) offers stacks to start from and a row per layer — block,
thickness, up, down, remove. About 0.3–0.6 ms a chunk to generate.

### Geography (`workers/Geography.js`)

Three passes per column:

| Pass | Needs | Makes |
|---|---|---|
| A `_raw` | noise only | continentalness, erosion, climate, mountain belts, hills, highlands, plateaus/mesas, dunes, islands, the river / creek / fjord noises |
| B `_shape` | A at the four neighbours (gradients) | distance to the coastline, to a river's or fjord's centre line, in blocks; coastal cliffs and beaches, swamps, fjords, rivers |
| C `_applyLakes` | the height after B | lakes |

`region(ox, oz, w)` runs them over a chunk plus a ring (for slopes and
neighbouring water), then picks biomes. `column(x, z)` does the same for one
column and is **bit-for-bit** the chunk's value there (the test checks it): the
structure placer asks it about trees rooted in the next chunk, `Climate` about
the player's column, and world load about a spawn point (`findSpawn`: the
nearest dry, gentle land, so a new world never starts in the sea). A single
column evaluates only the 13 raw points it needs, ~28 µs.
`region(ox, oz, w, step)` with a step above 1 samples a lattice that many
blocks apart instead, taking every gradient across the lattice — far terrain
(see *Far Terrain*); at step 1 it is exactly the chunk's.

**Continents.** Continentalness `C` (5-octave fbm at 1/5200, domain-warped by
650 blocks so coasts form bays and peninsulas) runs through a monotone spline
to the bare land height; `C = 0` is the coast, about 55% of the world is land.
**In worlds of worldGen 8** the sea floor follows a deeper spline
(`CONTINENT_DEEP`: −96 at the bottom of the deepest sea, where `CONTINENT`
says −40): where the ground would be more than `DEEP_FROM` (4) under the sea
it is lowered by the difference of the two, eased in to all of it at
`DEEP_FULL` (14) under — so the shelf, the beaches, the land and everything
worked out from the land's lie (rivers, the drainage network, biomes) are as
worldGen 7 has them, and the open sea is typically 50–60 blocks deep, its
deepest about 150 (it was about 25 and 60).
Rare inland seas pull `C` below zero deep inside continents; archipelagos rise
from some stretches of sea. Hills, mountains and highlands fade in with
distance from the coast (`land`), so coasts are low unless a cliff says
otherwise.

**Erosion** `e` (0 rugged … 1 worn flat, 1/2400) decides where mountains may
rise, how hilly the ground is, and how wide river valleys are.

**Mountains** are a landform, not a biome. Belts follow the zero lines of a
warped noise (long ranges thousands of blocks long, ~400 wide) where erosion is
low and well inland; lone massifs sit elsewhere. Height is a broad massif plus
ridged noise (1/640), kept to slopes smooth terrain can draw — past a rise of
~1.5 per block it breaks up into spikes, so cliffs are left to the features
meant to have them. The very highest peaks ease toward `MAX_HEIGHT` (292).
**In worlds of worldGen 5** (`tall`; the user, 2026-12-05: "Up the height
limit so we can have even bigger mountains") the world is 640 high and the
mountains are taller and broader (`TALL`: wider belts, ridges at 1/1000 and up
to 265 high on a massif of 80), easing above `PEAK_SOFT_TALL` (380) toward
`MAX_HEIGHT_TALL` (470) — broader so their slopes stay ones smooth terrain can
draw. Worlds of 4 and before keep `LOW`, under the old 319 top. **A tall
mountain is no higher than `MTN_SLOPE` (2.5) a block of how far it stands in
from the edge of its belt or massif** (`_shape`: the field's margin over its
gradient — `rn` and the massif noise, `A.rn`, `A.iz`, against the mountain's
share of the height, `A.hm`). Now and then the range noise runs ten times as
steeply as it usually does and a belt is fifty blocks across, not hundreds: at
full height its ridges were a wall 270 blocks high, 25 to the block (seed
4242, about 1728, 1771), which the far terrain drew as a curtain of vertical
streaks. The estimate swings deep inside a range, so it only caps: a range of
the usual width is untouched. Even so the tall mountains are steeper than
worldGen 4's — on three seeds 15% of mountain ground rises more than 3 a
block, against 5.6% — since their ridges are twice as tall on belts a quarter
wider; a ramp held to a length in blocks (tried, 2026-12-06) took that to 9%
but lowered the typical mountain by a third, and its distance estimate made
slopes of its own.

**In worlds of worldGen 7** (`WIDE`; the user, 2026-12-07: "The mountains
are more like walls instead of giant hills. There are also way too many of
them. They should be common, but not by an absurd amount") a mountain is a
giant hill: ranges further apart (the range noise at 1/5600, belts a narrower
band of it, `belt` 0.06, only where the land is rugged), fewer lone massifs
(`isoEdge` 0.42), more of the height a broad dome (`massif` 125) and less of
it ridges (`ridges` 150), which are longer (1/1900), fewer (`oct` 3) and
softer (`gain` 0.38, crests raised to `ridgePow` 1.15), rising from the foot
of the range at no more than `slopeCap` (0.8) a block of how far it stands in.
Where the land is too worn or too near the sea for a range, the range is
narrower, down to nothing — it tapers out (its belt's width `bw` and a
massif's threshold `ie` go with the land) — where before its height was
multiplied down over the eighty blocks in which the erosion changes, which
made a wall of the end of every range. On three seeds 8–13% of high ground is
steeper than 1.5 to 1, against 27–40% in worldGen 6.

**Hills and detail**: 3-octave hills (1/700), local relief (1/170) and micro
detail (1/30), all scaled by erosion and kept low in the fine octaves — each
octave adds its own slope.

**Plateaus and mesas**: flat-topped tiers with cliff sides in plateau regions
(commoner in dry climates, never on mountains); the badlands biome stripes them.
**Dunes** ripple sandy deserts. **Swamps** pull warm, wet lowland to the water
line into a patchwork of land and shallow pools.

**Coasts**: distance to the coastline in blocks is `C / |∇C|`. Where the cliff
field is high the land rises sheer within a few blocks of the water and the
sea deepens at its foot; elsewhere the coast is drawn toward a shallow ramp —
wide beaches and a sandy shelf.

**Fjords**: in cold, rugged country the coast is raised and cut by U-shaped
channels 24–32 blocks below sea level, fading inland into dry glacial valleys.

**Rivers** (worldGen 3; the user's ask of 2026-11-30: "rivers that start
uphill and go down, rivers that make small caves into mountains", and the
river that cuts into the ground "rare and meet specific requirements"): along
the zero lines of two noises — rivers (every ~1000 blocks) and finer creeks in
wetter country; distance to a centre line is `|R| / |∇R|`. Both have the one
water level at any place, so where they cross they join:

- **The level follows the land down.** It is the land's broad lie (`rs` in
  `_raw`: the continent, the high ground, hills and the foot of the mountains,
  without the local relief, mesas or ridges) `RIVER_MARGIN` (4) under it,
  brought down to the sea's toward the coast (`RIVER_TO_SEA`: a block per 18
  inland, so rivers reach the sea at sea level ~40 blocks in) and in swamps, and
  taken in steps of `RIVER_STEP` (2) up from the sea's (`riverLevel`). A
  channel is carved under the level; the ground beside the water is held up
  to it (`BANK_BAND`, and in `_finish` any dry column is raised to the highest
  water beside it — a step down a slope can be steeper than a bank was made
  for); a valley opens over it as far as the land stands higher. **Only on
  land**: where a river's line runs on out to sea, the sea floor beside it is
  left as it is (the water there is the sea's, and a river standing higher
  falls into it), and inside a lake the lake's ground is the lake's. (Held up
  everywhere, it stood two lines of land up out of the sea along every river
  that reached the coast: about 2% of the deep sea. `test/terrain.test.mjs`
  holds the new generator to the frozen one's sea, sample for sample.)
  **And over ground under the sea, or low ground near it that is under the
  river's level** (below `min(level + 0.5, SEA_LEVEL + 6)`), the river is at
  the sea's level: a fjord is cut below the sea hundreds of blocks inland,
  where a river's level stands well above it, and rivers ran across fjords on
  their own level as ridges of water with falls down both sides. Now a river
  falls into the inlet where the land drops away (a test scans the fjord on
  seed 2026 where they were). Rivers fade
  where their level is high (above ~115–150) and in dry country — a channel
  carved less deep runs dry: that is where a river rises.
- **Where the level steps down the water falls.** A column whose water has
  water beside it standing higher (`fall`, from `_finish`) holds a fall
  (WATER_FALL) up to that level with a flow (WATER_7) on top: exactly what the
  water simulator leaves there. Steps of two or more matter: a flow over a fall,
  unlike one over standing water, never becomes standing water (simulator rule
  2), so nothing it does spreads. Lakes stand on a step too (their level is a
  `riverLevel`) and keep further from rivers. A column with water of another
  level beside it does not freeze (`calm`): a fall onto ice would run on.
- **Through high ground in a cave.** Where the land stands `TUNNEL_DEPTH` (14,
  ± noise) over the water — a mountain, a mesa, a sea cliff — the land is left
  as it is and the river goes through it in a hollow (`tunTop`, `tunLo`,
  `tunWater` per column; `TUNNEL_SIDE` 2 wider than the water each side, its
  ceiling an arch 3–6 over the bank level), level or stepping down inside, and
  out of a cave mouth where the land falls away. Caves keep below its bed for
  three blocks round (`caveCap`). A river that rises inside one starts in a cave.
- **Cutting to the sea is rare.** Only in gorge country (`gorge`, its own noise,
  ~4% of the land, away from the mountains) and dry plateau country (`pl × dry`)
  does the level go to the sea's, with the old wide valley — a canyon — and
  waterfalls where a river comes down into it.
- **Into standing water it is that water** (worldGen 4 on; `STILL_EDGE`, `B.lr`:
  the ground before any river cut it). Where a river at the sea's level runs
  into a swamp's pools or out into the sea, a column of it whose ground was
  under that water anyway — and, by a noise, one whose ground was up to
  `STILL_EDGE` (2) over it — takes the pool's or the sea's category, and so its
  biome and its bed: the river's sand gives way to the pool's mud or the sea's
  floor a little ahead of it, raggedly. (It ran on across a pool as a stripe of
  river sand: the user, 2026-12-01.) Lakes need nothing of the kind: their
  shore ring dams a river off. `Geography.stillRivers` is off for a `BiomeSet`
  of worldGen 3 or less (`BiomeSet.worldGen`), so older worlds are as they were.

`test/terrain.test.mjs` finds a river stepping down and one in a cave, and
checks that no source block is beside air and that the water simulator, run
over every block of water, changes nothing.

**Lakes** are placed one per cell for three sizes (ponds, lakes, large lakes;
cells 144 / 416 / 1408 blocks), their centres kept in from the cell edge so two
of a size never touch, and a smaller one dropped where a bigger one reaches.
Each has one flat water level, taken from the land around it (just under the
lowest point of its rim), so lakes can sit high above the sea. A lake is
rejected in the sea, on or near a river (its centre four river widths
off, its rim three), on ground too uneven, or where it would be a pit in a
hill; its level is on a river's step (`riverLevel`). Inside the shore every column is under the level; a flat shore
ring 3 blocks wide is held at the level (it gets the biome's lakebed cover,
`COL_SHORE`); beyond it the land slopes down to the shore at 0.8 per block, so
the lake lies in a basin. The shore wobbles on noise scaled to the lake. The
water is always enclosed — a valley running past becomes a dam. **In worlds
of worldGen 5 a lake's floor only goes down toward its middle** (`lakeBowls`,
`_lakeFloor`; the user, 2026-12-05: lakes "go up and down … They should only
go straight or down. Never up in any way"): the floor is the bowl alone, by q,
how far out toward the shore a column is — and since the shore wobbles and a
bay behind a narrow neck has a middle of its own, each lake walks its water
once outward from its middle (`_lakeFloorGrid`, breadth first) and a column's
q is at least that of the shallowest neighbour one step further in. From any
column there is a way in through the water on which the floor never rises
(`test/terrain.test.mjs`; worlds of 4 keep theirs, which rise here and there).

**Rivers and lakes of worldGen 6** (`workers/Hydrology.js`; the user,
2026-12-06: "Lakes should always start from one large body of water (either
from a high place or at the same level) to another body of water (a low place
or same level as). Lakes in current worlds keep moving up and down through the
same stream over and over again"). The rivers above follow the zero lines of a
noise, which knows nothing of the land: their water stood at the land's lie
wherever they went, so one stream climbed and fell, and two could flow away
from one place. In worlds of 6 the water runs downhill:

- **The network.** The land's broad lie (`rs`, with half the mountains'
  ridges, so rivers keep to the valleys between them) is read on a lattice, a
  node every `HYDRO_STEP` (64) blocks, and each node drains to the neighbour
  it falls to most steeply, of eight. A node lower than all of them is a pit
  and fills, as a flood does — the lowest of what is round it first — until it
  can run on toward the sea; the nodes under that height round it are a
  **lake**, spilling at its outlet over the saddle into the land beyond. Two
  hollows that spill into each other fill as one lake; a flood past
  `FLOOD_MOST` nodes has no outlet and keeps its water. So every drop goes
  down to the sea, through lakes on the way, and never up.
- **Rivers.** A node carries the rain of all the land that drains through it
  (by how wet the climate is), counted to `QMOST`; from `Q0` a river runs,
  wider the more (`hydroWidth`, up to 8.5), and where it begins there is a
  spring, a pool. A river's level at a node is the land's lie under the margin,
  on a step (`riverLevel`), and never lower than downstream — the node it runs
  to, or the lake or sea it runs into — so along a river the water only goes
  down, a step at a time, with falls between, as before. A lake stands a block
  or two under its outlet, on a step too.
- **Drawn** (Geography: `_hydroRivers`, `_hydroLake`) a stretch at a time
  from node to node, the column's place moved about by a noise (`HYDRO_WARP`
  26 blocks) so rivers meander and shores wind and the lattice does not show;
  carved, banked, through high ground in a cave, and down to the sea's level in
  gorge and dry plateau country (`cut`) as the rivers above are. A lake's
  basin is the land's lie across its nodes, smoothed, at least a block and a
  half deep, with a flat shore at its level and the land rising round it.
  Lakes of the network replace the lakes placed by cell.
- **Banks a block over the water** (worldGen 7; the user, 2026-12-07: "Water
  needs to adapt to mesh to avoid making water surface appear floating over a
  slope. Water should be allowed to flow over terrain that is lower than the
  surface of water"). A bank held only level with its water is, in a smooth
  world, a low crest that comes down to the water's edge on one side and to
  the lower ground on the other — under the water's surface (7/8 of a block),
  which then hung in the air over it. So in `_finish` a dry column between
  water and land lower than it, or beside a river's step (water at two levels
  round it, `_lv9`: the 3 × 3 round it), stands a block over the highest water
  beside it: a fall is in a little gorge, and a pool on a hillside has a rim.
- Everything is a pure function of the seed and the node, worked out when first
  asked and kept (`NODES_MOST`). Far terrain shows the rivers up to a step of
  `HYDRO_SEGS_STEP` (32) and the lakes to `HYDRO_LAKES_STEP` (128).

`test/terrain.test.mjs` splits every river's water into runs of one level and
finds none that dips (higher water on both sides) but where it meets a lake or
the sea — where a world of 5 has them.

**Climate**: temperature and humidity (3-octave fbm at 1/5200 and 1/4400, on
their own warp), humidity leaning against temperature (hot country is drier).
Temperature cools above `LAPSE_START` (96) at `LAPSE_RATE` (0.0038/block): the
snow line is near y 190 in a temperate climate and y 150 in a cool one.

**Water**: a column below sea level holds sea water up to 64; a lake column up
to the lake's level; a river's channel up to the river's (and a fall over it
where the river steps down beside it); anything else is dry. `wetFloor` records the lowest top
among a column's side neighbours that hold water, which caves stay below.

### Biomes (`workers/Biomes.js`, `data/biomes/*.json`)

A column's **category** comes from the geography: `ocean` (under sea-level
water, seaward), `river` (in a channel or on its banks), `beach` (low coastal
ground), else `land` (lake beds included). Within the category, the biome whose
soft ranges the column is closest to wins: temperature (after altitude),
humidity, elevation, slope and plateau, each distance weighted (elevation per
60 blocks). Rare biomes add hard `require` ranges and a `priority`.

Climate is so smooth that over a few hundred blocks it is nearly linear, and a
biome bounded by "hotter than a, drier than b" came out as a straight-sided
polygon. The selection therefore reads climate a little way off (a two-scale
warp of ~45 blocks) and jitters the plateau value, which winds every border.
The terrain itself uses the unwarped values.

**Bigger in worldGen 7** (the user, 2026-12-07: "Biomes need to be much bigger
than how the game currently generates it. Some of the biomes are way too
small"): the climate's fields, its warp, the weirdness rare biomes need, the
patches of variants and the wander of every border are `BIOME_SCALE` (3.2)
times as wide; and a biome is chosen by the broad lie of the land and its
slope (`A.el`), not by every hill — on hilly plains every hilltop over y 112
had been a patch of meadow. A straight walk on three seeds met a biome's edge
every 56–72 blocks in worldGen 6; a biome's patch is now 730–970 blocks across
where it was about 270.

```json
{
  "name": "TAIGA",
  "category": "land",
  "temperature": 0.25, "humidity": 0.55,          // representative climate
  "select": { "temperature": [0.14, 0.34], "humidity": [0.3, 0.9], "elevation": [58, 165] },
  "require": { "weirdness": [0.55, 10], "island": [0.3, 2] },   // hard; rare biomes only
  "priority": 0,
  "mapColor": "#0b6659",
  "surface": {
    "top": "GRASS",
    "layers": [{ "block": "DIRT", "depth": 3 }],
    "stone": "STONE",
    "deep": null,
    "snow": "SNOW_DIRT",
    "steep": { "top": "STONE", "layers": [{ "block": "STONE", "depth": 2 }] },
    "underwater": { "top": "GRAVEL", "layers": [{ "block": "GRAVEL", "depth": 2 }] },
    "patches": [{ "block": "PODZOL", "scale": 16, "threshold": 0.3, "under": false }],
    "underwaterPatches": [],
    "bands": ["TERRACOTTA", "..."], "bandDepth": 40,
    "topDepth": 1
  },
  "structures": { "spruce_tree": { "frequency": 0.03 }, "boulder": { "frequency": 0.0004 } },
  "ores": [],
  "weather": { "precipitation": 1.0 }
}
```

| Field | Effect |
|---|---|
| `category` | `land` / `beach` / `river` / `ocean` |
| `select` | Soft `[min, max]` ranges: `temperature`, `humidity`, `elevation`, `slope`, `plateau` |
| `require` | Hard ranges (also `weirdness`, `island`) — a candidate only inside all of them |
| `surface.top`, `layers` | The ground: top block, then layers down to the stone |
| `surface.stone`, `deep` | The rest of the column; `deep` replaces the world's deep stone |
| `surface.snow` | What `top` becomes above the snow line (SNOW_DIRT keeps grass-like ground) |
| `surface.steep` | The cover where the slope is too steep for soil (default: the stone) |
| `surface.underwater` | Sea, river and lake beds, and lake shores |
| `patches`, `underwaterPatches` | Noise patches replacing the top (`under`: the first layer too) |
| `bands`, `bandDepth` | Badlands: stripes by world Y from the surface down, reaching the surface on cliffs |
| `topDepth` | How deep the top block goes on flat ground (dunes, snowfields) |
| `structures` | Plants and buildings and their frequency per block (see below) |
| `ores` | Extra ores for the chunk's commonest biome, on top of the geology's |
| `weather` | `precipitation` multiplier and weather-type weights (see *Weather*): `dusty`, `ashy`, `misty`; and the air of the country: `mist`, `haze`, `dust`, `ash`, `cloud`, `wind` (see *The air of a country*) |
| `slot` | Its fixed place in the list (see *Which generator a world uses*): ours are 0–104, 12 empty (38–52 worldGen 5's, 53–104 the variants) |
| `variantOf` | A variant: the base biome whose land it takes patches of (see *Variants*) |
| `since` | The generator version that brought it; an older world goes without it |
| `tint` | Its colours, `{ grass, foliage, water, sky, horizon }`, each an `[r, g, b]` display colour 0–1.5; what it leaves out is worked out from its climate. See *Biome colours* |

Old-style definitions (`surfaceBlock`, `subsurfaceBlock`, `stoneBlock`,
`deepBlock`) still load; their height fields are ignored. A pack with no biome
for a category gets a plain default, and any block name a pack lacks resolves
to a similar block (`blockIdOf`) — never to AIR, which would punch holes.

### Current biomes

| Category | Biomes |
|---|---|
| land, temperate | PLAINS, FOREST, DENSE_FOREST (large oaks, podzol and moss), BIRCH_FOREST, MEADOW (open highland grass) |
| land, cold | TAIGA (spruce, podzol), SNOWY_TAIGA, SNOWY_PLAINS, TUNDRA (coarse dirt, gravel, boulders), COLD_HIGHLANDS |
| land, warm | SAVANNA (dry grass, acacias), JUNGLE (giant 2×2 trees), SWAMP (mud, pools, swamp oaks), DESERT (dunes, cacti), BADLANDS (red sand, terracotta mesas), WARM_HIGHLANDS |
| land, high | STONY_PEAKS, SNOWY_PEAKS |
| beach | BEACH, SNOWY_BEACH, STONY_SHORE |
| river | RIVER, FROZEN_RIVER |
| ocean | OCEAN, DEEP_OCEAN, WARM_OCEAN, FROZEN_OCEAN |
| **worldGen 5** (`since` 5, slots 38–52; carved out the same way) | PRAIRIE (warm, half-dry tallgrass: grass and dry grass, wildflowers, lavender, few trees), PEAT_BOG (cold and wet lowland: MOSS over PEAT, mud, cottongrass, stunted `bog_spruce`), LOESS_HILLS (warm, dry uplands of LOESS under grass, scrub; dusty), CHALK_DOWNS (mild rolling grassland on CHALK, flowers, a few oaks), OUTBACK (hot and dry: RED_EARTH, spinifex, `termite_mound`s, acacias; dusty), GEYSER_BASIN (rare — weirdness 1.3 to 1.6: TRAVERTINE, SULFUR_CRUST, `sinter_cone`s; misty), LAVENDER_HILLS (warm uplands on limestone, purple with lavender, olive trees), MARSH (mild, wet lowland: grass over SILT, mud, reeds), KARST (hot, wet: `limestone_spire`s under jungle and cloud trees), FELL (cold high ground: LICHEN_STONE, moss, gravel, tors), BLACK_SAND_BEACH (beach, weirdness 1.1 and up: BLACK_SAND, scoria), PALM_COAST (beach, hot and wet: sand and SHELL_SAND, `palm_tree`s), SHELL_SHALLOWS (ocean, warm and shallow: a SHELL_SAND bed), ESTUARY (river, where a wet country's rivers reach the sea: SILT, mud, reeds), PINE_BARRENS (sandy soil under tall, bare-trunked `pine_tree`s) |
| **worldGen 4** (`since` 4; each carved out of the others' climate with `priority`) | STEPPE (cool, dry grassland: dry grass, wildflowers), COLD_DESERT (cold and dry: gravel, sand, granite tors), ROCKY_DESERT (hot, dry high ground: a stony pavement of coarse dirt, gravel, red sand and sandstone), SALT_FLATS (the hottest, driest, flattest lowland: SALT over clay; `priority` 2), SCRUBLAND (warm, half dry: dry grass and limestone, olive trees and bushes), FERN_FOREST (cool and wet, a temperate rainforest: `tree_fern`s among a few tall jungle and dark oak trees, moss thick with ferns; misty), HEATHLAND (cool, wet uplands: heather, podzol, bog, granite, tors; misty), CLOUD_FOREST (warm, wet high ground: moss, ferns, `cloud_tree`; misty), VOLCANIC_FIELDS (rare — weirdness 1.6 and over: VOLCANIC_ASH and SCORIA; ash falls), TIDAL_FLATS (a beach of mud and sand on mild, wet coasts) |

**Variants** (worldGen 5; the user, 2026-12-05: "add variations of all the
existing biomes"). Every biome has one (`"variantOf": "<BASE>"`, slots 53–104,
`since` 5): its base's land in patches some hundreds of blocks across, made of
other ground and grown with other things — PAINTED_HILLS (badlands in pale
bands), PEBBLE_BEACH, BLOSSOM_BIRCHWOOD (cherries among the birches),
SCREE_HIGHLANDS, ABYSSAL_PLAIN, MOSSGROWN_WOOD, DUNE_SEA, FOREST_GLADES (the
trees thinned, flowers), FROZEN_SHELF, GLACIAL_STREAM, FIG_GROVES, TOR_MEADOW,
SHOALS, HEDGEROW_PLAINS (bushes in lines, more houses), REEDY_RIVER, THORNVELD,
FROZEN_SHINGLE, GLACIER_PEAKS, DRIFT_FIELDS, HOARFROST_FOREST, GRANITE_PEAKS,
DARK_SHORE, FEN, TAIGA_CLEARINGS, LICHEN_TUNDRA, RED_ROCK_HIGHLANDS, LAGOON,
FEATHER_STEPPE, STONE_WASTES, RED_WASTES, SALT_PANS, OLIVE_GROVES, FERN_GULLY,
MOORLAND, ELFIN_FOREST, ASHFALL_PLAINS, SALT_MARSH; and of the fifteen:
PRAIRIE_GROVES, BOG_WOODS, LOESS_GULLIES, WHITE_DOWNS, GIBBER_PLAINS,
SULFUR_FLATS, LAVENDER_GROVES, WET_MEADOW, KARST_PINNACLES, FELL_SCREE,
BLACK_SHINGLE, PALM_DUNES, SANDBARS, MUD_ESTUARY, SANDY_PINELANDS. A variant
is never a candidate itself: `BiomeSet.select` picks the base by the climate,
then the variant where Geography's variant noise (`_vary`, `sel.variant`, −1 …
1) is over `VARIANT_EDGE` (0.3) — about a quarter of the base's land; with
several variants of one base, the band over the edge is shared out. The noise
is worked out only for a `BiomeSet` with variants (`hasVariants`), so worlds
of 3 and 4 are as they were. A variant's plants are its own in `BIOME_PLANTS`
if it has any there, else its base's. Its JSON is its base's with what differs
(no `select`, `require` or `priority`).

MUSHROOM_FIELDS was taken out on 2026-12-01 (a copy of another game's biome);
its slot, 12, is empty. Its blocks (MYCELIUM, the mushroom blocks) are still
blocks — saved land has them — and huge mushrooms still grow in DENSE_FOREST
and SWAMP. An AUTUMN_FOREST stood in slot 33 for a day (2026-12-01; the user: "Minecraft technically already has
that", and seasons are to come): FERN_FOREST took its place, its slot and its
climate, in worlds of 4 too.

On four seeds the new ones take 5.1% (steppe), 4.5% (fern forest), 3.9%
(heath), 3.4% (scrub), 2.4% (rocky desert), 1.3% (cloud forest, volcanic
fields), 0.7% (cold desert) and 0.6% (salt flats) of the land, and tidal
flats 15% of the beaches — taken mostly from taiga, plains, the deserts and
the tundra.

Snow, ice and bare rock are not biomes: snow lies wherever the cooled
temperature is below 0.14 (packed ice builds up under it below −0.12 on gentle
ground), water freezes over where its surface is that cold, and any slope past
~1.25 shows the biome's `steep` cover. So a taiga slope above the snow line is
snowy, and a peak's sheer faces are rock.

`test/worldmap.mjs` (`npm run map`) draws a region from above — heights with
hill shading or biome colours — and prints the land/sea/biome balance;
`--mode slice` cuts a vertical section through real generated chunks.
`test/terrainshots.mjs` (`npm run shots`) flies the real game to a mountain
range, river valley, lake, coast, fjord and a dozen biomes on a seed and
screenshots each.

### Voxels (`workers/TerrainGenerator.js`)

Per column, bottom up, written as contiguous bands: bedrock (3), the deep stone
(`geology.deepStone`: SLATE below y ≈ 0 on a wavy, ragged boundary), the
biome's stone, its layers, its top — chosen as the underwater, steep, snowy or
ordinary cover, with patches — then water, and ice on it where cold. Badlands
stripe the stone below the cover. Then:

1. **Caves** (`Caves.js`, below).
2. **Rock blobs** (`geology.rockBlobs`): granite, diorite, andesite, dirt,
   gravel and limestone in stone and slate, with ragged edges. The blobs of the
   eight neighbouring chunks are placed too where they reach in, so a blob is
   whole across a seam.
3. **Ores**: `geology.ores` plus the commonest biome's `ores`, as random-walk
   veins (see *Ore / Vein System*), only into `oreHosts` and never within 4
   blocks of the surface.
4. **Structures** (`generate()` only; `generateChunk()` stops before them).
5. **Small plants** — grass, ferns, flowers, mushrooms (`_smallPlants`; see *What
   the world does by itself*).

About 3 ms per chunk on a 15 W laptop CPU: geography ~1.0, caves ~0.6–1.3,
structures ~0.5, fill 0.2, blobs and ores 0.2 (`npm run bench:pipeline`).

### Caves (`workers/Caves.js`)

| Kind | How | Where |
|---|---|---|
| Tunnels | Two 3D noises (1/104 across, 1/70 up) both near zero: two sheets crossing in a line | Everywhere from 8 above bedrock to the surface (they may open onto it) |
| Noodles | The same at 1/38, thinner | Noodle regions (about half the world) |
| Caverns | A squashed 3D noise above a threshold | Rare cavern regions, never close under the surface |
| Underground valleys | Long tall galleries along the zero line of a 2D noise, y ≈ −60 … −30 | Rare regions |
| Shafts | Wandering vertical pits 20–70 deep from the surface, one per 72-block cell at most | ~30% of cells |
| Ravines | V-shaped cuts 20–55 deep along a 2D zero line | Ravine regions |

The 3D noises are sampled on a **world-aligned 4-block lattice** (neighbouring
chunks share its points) and interpolated; at their wavelengths that loses
almost nothing, and replaces a noise call per voxel with one per 64. Each
column is walked in 4-block segments, along which every field is linear, so a
segment that cannot carve is skipped without touching its voxels. Nothing is
carved above `cap`: under water a 2-block floor stays, and beside water caves
stay below the neighbouring water's bed (`wetFloor`), so no cave or ravine ever
opens next to standing water — `test/terrain.test.mjs` checks water in lake,
river, coast, swamp and fjord country across seams. Under and beside a river in
a cave, caves keep three blocks under its bed (`caveCap`).

Every cave wall is drawn (nothing culls geometry underground), so caves set
most of a chunk's triangles: around spawn 5.0k smooth triangles per chunk, 1.8k
of them without caves. The tunnel scales are the main lever. `geology.caves`
scales each kind (0 turns it off).

---

## Ore / Vein System

Ores come from `data/terrain/geology.json` (`ores`, for the whole world) plus
the `ores` of the chunk's commonest biome (badlands add gold high up, the peaks
iron). They only replace blocks listed in `oreHosts`.

```json
{ "block": "COAL_ORE", "minY": 0, "maxY": 260, "frequency": 0.0062, "minSize": 4, "maxSize": 14 }
```

| Field | Meaning |
|---|---|
| `block` | Block name to place (must exist in block registry) |
| `minY`, `maxY` | World Y range where this ore can spawn |
| `frequency` | Vein attempts per unit volume of the ore band (`attempts = freq × 16 × 16 × bandHeight`, where `bandHeight = maxY − minY + 1` clamped to the world) |
| `minSize`, `maxSize` | Random vein length range (random walk) |

The vein algorithm is a deterministic random walk from a seed point. The walk
direction is chosen from the 6 cardinal directions using `hashSeed`. Veins stay
inside the chunk that starts them.

**Y sampling.** Each attempt samples its Y *inside* the ore's clamped band, from
disjoint bit fields of one hash (4 bits X, 4 bits Z, 20 bits Y offset). An older
version sampled across the whole world height and discarded anything outside
the band, and was biased toward the bottom of the world.

---

## Structure System (`workers/StructurePlacer.js`)

Structures are placed after terrain, caves and ores.

**Vegetation cells.** The ground is cut into 5×5 cells; each holds at most one
plant. A hash of the seed and the cell gives its spot and a roll; the biome at
that spot shares the cell out among its plant types by their frequencies
(`frequency × 25` — above 1 the cell always grows something), so a forest of
oak and birch picks one per cell, never two trunks in one place. Buildings use
48-block cells. A type also needs its ground (`on`: soil for trees, sand for
cacti, any for boulders), a gentle enough slope, and dry land (swamp trees may
stand in one block of water).

**Across chunk borders.** A plant near a chunk edge reaches into the next
chunk. Both chunks reach the same decision about it: the chunk it is rooted in
reads its own columns, the other asks `Geography.column()` for the root — the
same values bit for bit — and each places the blocks inside itself. Canopies
run on across seams (the old placer cut them off there).

Each type is prebuilt in 8 variants from a seeded RNG (`BUILDERS`), as flat
`[dx, dy, dz, id, rule]` lists with dy 0 the first block above the ground. The
rule says what a block may replace: air only (leaves), air or leaves (trunks),
or also ground (boulders, the house). A cave that broke through under a root
gets two blocks of dirt put back so the trunk does not hang.

| Type | Description |
|---|---|
| `oak_tree` | A 4–6 trunk thinning upward, three or four limbs and a leader, a crown of clumps round their tips |
| `large_oak_tree` | A thick 6–8 trunk, four or five heavy limbs that fork, a crown a dozen across |
| `birch_tree` | Slender and 7–10 tall, short twigs with small clumps up its upper half, a narrow crown |
| `spruce_tree` | A trunk tapering to a point, whorls of level branches, needles round them in a cone of wide and narrow rings |
| `acacia_tree` | Forked low into two or three leaning limbs, each under a flat, wide canopy |
| `jungle_tree` | 9–13 tall, or a 14–19 giant on a 2×2 trunk with buttress roots; limbs under a broad canopy, leafy twigs down the trunk |
| `swamp_tree` | A willow: stout trunk, arching limbs, a wide low crown, leaves hanging in strands (`hang` sprigs) |
| `dark_oak_tree` | A short trunk two blocks across under a heavy crown (dense forest) |
| `cherry_tree` | A short trunk forking into wide, rising limbs under clumps of pink blossom (meadow, birch forest) |
| `cactus` | 1–3 tall, on sand |
| `huge_mushroom` | Red dome or brown flat cap |
| `boulder` | Mossy stone or andesite, half sunk |
| `olive_tree` | Short, thick and leaning, forked low into crooked limbs under an open crown of OLIVE_LEAVES; acacia's grey wood (scrubland) |
| `scrub_bush` | A low round bush of olive leaves about a twig |
| `tree_fern` | A slender dark trunk (dark oak, r 3) 3–6 high, and at its top six to eight long fronds of FERN_FRONDS arching out and down |
| `cloud_tree` | Jungle wood, 5–8 high, crooked, limbs low and wide under clumps, leaves trailing from them in strands |
| `sandstone_boulder`, `scoria_boulder` | A rock of sandstone or red sandstone; of scoria or andesite |
| `tor` | Two or three rounded blocks of granite piled up, each smaller (heath, cold desert) |
| `palm_tree` | A slender jungle-wood trunk leaning and curving up 6–9, a crown of long fronds (PALM_FRONDS) arching out and drooping (palm coast) |
| `pine_tree` | 10–14 tall and straight, bare most of the way, a few short limbs under flat clumps of needles at the top (pine barrens) |
| `bog_spruce` | A stunted spruce, 3–6 high, thin, with ragged whorls (peat bog) |
| `termite_mound` | A tower of red earth 2–5 high, thick at its foot, ragged at its top (outback) |
| `sinter_cone` | A low, broad mound of travertine, sulfur yellow round its vent (geyser basin) |
| `limestone_spire` | A karst tower of limestone 6–14 high, steep and ragged, leaves on its top (karst) |
| `house` | Stone-framed plank house with glass windows and a gabled roof (up from the eaves on the long walls to a ridge along the middle — it was built the other way up, a trough), 7×9. The roof is blocks of oak wood (`OAK_WOOD`, `b.ROOF`) in worlds of worldGen 6 on; before, WOOD, which since trees were grown of branches is a round trunk piece (the user, 2026-12-06: "Houses need to use the new wood blocks for the roofs instead of the logs") |

Biome JSON written for the old placer says `tree`; it means `oak_tree`.

### Adding a structure type

1. Write a builder `(rng, b) => Shape` in `BUILDERS` (see the others; `b` holds
   block ids by name; a tree's wood by `b.WOOD_OF[wood][r]` and leaves by
   `b.LEAVES_OF[wood]`, see *Trees of branches*) and keep its reach within
   `VEG_REACH` (6) of the root.
2. Add a row to `TYPES` with the ground it grows on and its steepest slope.
3. Give it a `frequency` in some biome's `structures`.

---

## Greedy Meshing (`workers/GreedyMesher.js`)

Groups adjacent same-block visible faces into rectangles, outputting one quad per rectangle instead of one quad per face. Drastically reduces vertex count for flat terrain.

### Algorithm Summary

For each of the 6 face directions:
1. Sweep through each perpendicular slice. Slice counts and mask sizes differ by axis:
   - ±X: 16 slices, each mask is 640×16 (Y×Z)
   - ±Y: 640 slices, each mask is 16×16 (Z×X)
   - ±Z: 16 slices, each mask is 16×640 (X×Y)
2. Build an integer mask: `mask[u][v] = blockId` if the face is visible, else `0`.
3. Walk the mask greedily: expand each non-zero run in `v`, then `u`, marking cells consumed.
4. Emit one quad per rectangle.

Y values outside `[0, CHUNK_SIZE_Y)` return `0xFFFF` (solid) so world-edge faces are culled.
Only 4 horizontal neighbors are needed (`±X`, `±Z`) — no vertical chunk boundaries exist.

### Y-range bounding

`meshGroup(voxels, neighbors, faceDefIndices, yRange)` sweeps only the local-Y
band that contains blocks. A face can only exist on a solid voxel, so sweeping
the empty sky above the terrain can never produce geometry — and in a 640-tall
column that is most of it. `ChunkData` tracks the extent as
`minFilledY` / `maxFilledY` and ships it in `snapshot()`. Measured saving on
realistic terrain: **39–46%** of total mesh time.

### Hot-path constraints

This is the hottest code in the engine. When editing it, preserve these:

- **No allocation in the sweep or per quad.** Array destructuring
  (`const [x,y,z] = coord`) allocates an iterator and was previously costing
  ~1.1M allocations per mesh.
- **Only the cells that can have a face are read** (`_buildRows`). Once a job,
  every row of sixteen cells along x gets two words with a bit a cell:
  `_rowSrc` (something is there, and it is not a Mesh voxel the smooth pass
  draws) and `_rowOcc` (it hides a face drawn against it). Rows are numbered
  y · 16 + z, so the row beside one is ± 1 and the one above or below ± 16; the
  cells of the four neighbouring chunks that touch this one are noted the same
  way. A sweep then finds its candidates sixteen at a time — `src & ~occ` of
  the row it faces — and reads the block and the block it faces only for
  those. It used to read every voxel and its neighbour for each of the six
  directions, 2.3M reads a chunk, and that was half of meshing a blocky chunk:
  nearly all of a chunk is air or buried rock, which has no face.
- **Voxels are addressed by flat index with per-axis strides** (`STRIDE`), not
  through coordinate arrays. Within one slice every voxel's neighbour in the
  face direction is in the same array at the same index offset — this chunk,
  or one neighbour chunk for the boundary slice — so that is resolved once per
  slice. A slice whose neighbour is outside the world or an unloaded chunk
  (`SOLID_SENTINEL`) can emit nothing and is skipped.
- **The masks are never cleared and never filled.** A merge zeroes every cell
  it takes, and takes every cell that was set, so a mask is all zero again when
  the next slice begins (`meshGroup` clears both once a job, for a job that
  stopped half way). So there is no separate `done` table either, a slice
  with nothing set (most transparent ones) is not merged at all, and a merge
  is given the box of the cells that were set, not the whole slice.
- **No quad spans two sections, and the opaque indices are in order of
  section** (`markSection`, `_sortSections`), for *What the camera cannot
  see*: a side face stops growing at the top of its 16-level section (about 1%
  more triangles), and a face belongs to the section of the cell in front of
  it — the one it is seen from. Everything that writes to the opaque sink says
  which section first.
- **Solidity comes from `this._solid`**, a `Uint8Array(65536)` lookup, not a
  registry call. It is sized across the full id space so the lookup stays
  branch-free even for the `SOLID_SENTINEL` value.
- **The opaque mask is 32-bit**: the block id in the low half, a top face's
  blend code (smooth worlds) in the high half, so the merge compares one number
  and only joins faces that blend the same way.
- **Output goes into growable typed arrays** (`F32Buf` / `U32Buf`), kept by the
  mesher across jobs so they stop growing after the first few chunks; quads are
  written into `reserve()`d space. `_sinkArrays` copies the result out for
  transfer, packing colour + layer, uv and indices on the way
  (`engine/MeshFormat.js`, see *Worker Protocol*).

Measured against the previous version in one process on the same 81 chunks of
real terrain (identical output): blocky 4.13 → 2.07 ms per chunk, smooth
12.0 → 9.7 ms (the rest of smooth is the smooth-shape pass). The row words then
took blocky from 2.7–3.1 to 1.7–1.8 ms and smooth from 9.2–10.0 to 7.4–8.1
(runs alternated on a warm laptop; again the same output, hash for hash).

`test/mesher.test.mjs` checks the output against a brute-force per-face
reference (emitted area must match exactly, indices must be in range) across
flat, solid, transparent, neighbour-culled and checkerboard cases. Run it with
`npm test` after touching this file. `npm run bench:pipeline` prints a hash of
every stage's output, so an optimisation can be checked for changing nothing
but speed.

### Two Output Meshes

| Mesh | Material | Blocks |
|---|---|---|
| Opaque | `ShaderMaterial` (GLSL3) — texture array + per-pixel lighting + fog, alpha-tested at 0.5 | All opaque blocks; **cutouts** (leaves, glass — `render: "cutout"`); models |
| Transparent | Same shader, `transparent`, `depthWrite: false`, front faces only, 0.72 of the texture's alpha | **Translucent** blocks: water, ice |

See-through blocks used to be one class, all blended at 0.72 with no depth
written and in no particular order — so the far side of a tree showed through
its near side, and water behind a window was painted over the glass. They are
two now:

- **Cutouts** go in the opaque mesh. A texel is drawn or it is not, and what is
  drawn writes depth like any block, so there is nothing to sort and nothing
  can be drawn over them wrongly. Leaves are painted solid (a crown is a mass
  of leaves); glass is its frame and a few glints, with what is behind it
  simply seen. A cutout shows a face against anything that does not hide it,
  except more of itself.
- **Translucent** blocks are blended, so they must be drawn far to near.
  - *Within a chunk* the mesher does it (`_orderTranslucent`). Every face is in
    the mesh twice, once facing each way, and back faces are culled. Among
    faces turned the same way the camera only sees those it is in front of, so
    drawing them by rising position along their normal (falling, for those
    turned toward −) is back to front **from any viewpoint**; a face turned
    toward + and one toward − on the same axis are never both in one line of
    sight. That is exact for everything on one axis — every water and ice
    surface, which is nearly all there is. The three axes follow one another
    (horizontal first), which is only approximate between a surface and the
    side of something standing in it.
  - *Between chunks* `_cullChunks` sets each transparent mesh's `renderOrder`
    to minus its distance from the camera's chunk, counted along x plus along
    z: for columns on a grid that is a correct far-to-near order (a line of
    sight never comes back toward the camera's chunk on either axis). Three.js
    would sort by the depth of each mesh's origin, a corner at the bottom of
    the world, which is wrong when looking down.
  - The surface is still there from underneath (its other copy), which is what
    `DoubleSide` used to be for. A translucent face shows against air, a model
    or a cutout; water and ice hide each other's faces.

`test/mesher.test.mjs` checks the classes against each other and the order from
viewpoints above, below and between two sheets of water.

### Normals and model blocks

Every quad gets its face normal in `normals` (`FACE_NORMAL8`), with the block's
glow in the fourth byte. The shader does the face shading; under the noon sun it
comes out as it always was: top 1.00, +Z 0.77, +X 0.70, and −X / −Z / bottom
0.54.

Leaves that grow sprigs (`tufts`) are left out of the sweep (`_round`) and drawn
after it, with the model blocks, as a rounded mass with its sprigs
(`_emitLeaves`, `_emitTuft`; see *Trees of branches*).

Model blocks are skipped by the mask fill and drawn by `BlockModels.js` after the
sweep, from `engine/BlockShapes.js` (see *Blocks that are not cubes*): a few boxes
or planes each, inside the voxel. Flowing water is skipped too, and drawn by
`_emitFluids` into the transparent mesh (see *Water*). They never hide a neighbour's face, and water, leaves
and glass draw their faces against them as against air (`_glassy` / `_airLike`,
read only on the transparent branch of the mask fill).
### Winding Order

- Positive faces (+X, +Y, +Z): index order `0,1,2, 0,2,3`
- Negative faces (-X, -Y, -Z): index order `0,2,1, 0,3,2`

This ensures CCW front-face winding consistent with Three.js defaults.

### Face / Axis Mapping

| Face | faceAxis | uAxis | vAxis |
|---|---|---|---|
| ±X | 0 (X) | 1 (Y) | 2 (Z) |
| ±Y | 1 (Y) | 2 (Z) | 0 (X) |
| ±Z | 2 (Z) | 0 (X) | 1 (Y) |

---

## Render Layer (`world.js`)

### Responsibilities

- Three.js scene, camera, renderer, lighting (ambient + directional sun).
- Creates `BufferGeometry` from worker-produced typed arrays.
- Manages `chunkMeshes` map (`key → { opaque: Mesh, transparent: Mesh }`).
- First-person fly controls (WASD + mouse look via Pointer Lock API).
- Calls `chunkManager.update()` every frame.

### Controls

| Key | Action |
|---|---|
| W/A/S/D | Move horizontally relative to look direction |
| Space | Jump (or ascend while flying) |
| Shift (either) / Q | Crouch (or descend while flying); get up from a chair or a bed |
| W/A/S/D, tapped twice | Sprint: whichever movement key is walked with, tapped twice within `SPRINT_TAP_MS` (300 ms); until every movement key is let go |
| Mouse | Look (requires pointer lock) |
| LMB / RMB | Break / place block, attack, use item. RMB on a door, a bed, a cake uses it; with sneak held it puts a block down against it instead |
| 1–0 | Select hotbar slot |
| E | Inventory (and, with a menu up, close it) |
| C | Craft menu / creative inventory (and close it) |
| T | Chat; `/` opens it with a command begun (see *Chat and commands*) |
| Esc | Close the menu that is up; else the pause menu |
| V or F5 | The view: your own eyes, over your shoulder, from in front (see *The player's body and the view*) |
| F2 | A screenshot (see *Screenshots*) |
| F11 | Toggle fullscreen (desktop app) |

Movement runs through `PlayerPhysics` (AABB collision, gravity, jump, fall
damage), with free-fly in Creative and Spectator.

### Controller (`src/gamepad.js`)

The browser's Gamepad API, standard layout (Xbox, PlayStation, Switch Pro).

| Controller | In play | In a menu |
|---|---|---|
| Left stick | Move, as far as it is pushed; click it to sprint | Move the focus ring |
| Right stick | Look | Scroll the page (the manual, a settings section: `data-padscroll`) |
| D-pad | Left / right: hotbar | Move the focus ring; left / right change a setting's value |
| A / B | Jump (go up) / sneak (go down) | Choose / back |
| RT / LT | Mine and attack / place, use, eat, draw a bow | |
| LB / RB | Previous / next hotbar slot | Previous / next settings section, manual page, or Character tab (LT / RT turn the figure there) |
| Y / X | Inventory / crafting | Y closes the inventory; X on a slot takes half |
| Right stick, pressed | Change the view | |
| View | A screenshot | |
| Start | Pause | Resume, or close the menu |

- **In play** it publishes what the sticks and buttons ask for in
  `window.__wwPad`, which `world.js` reads each tick beside the keyboard and
  mouse: `moveF` / `moveR` go to the physics as they are (below), the right
  stick turns the camera at a rate (`PAD_LOOK_RATE` 2.6 rad/s at Look
  Sensitivity 1, scaled by dt — unlike the mouse, it is a rate), and the
  triggers go through `_padButtons`, which does what the mouse buttons going
  down and coming up do.
- **In a menu** it moves a focus ring (`.padFocus`) from control to control by
  where they are on screen (`toward`: the nearest in that direction, straight
  on preferred), presses the one it is on, and knows what "back" means on each
  screen (`SCOPES`, topmost first). No screen is written for it: it finds the
  controls of whatever is on top (`FOCUSABLE`), so a new button or setting
  works with a controller as soon as it exists. A new *screen* needs a row in
  `SCOPES`. A screen that has only just come up, or a controller only just
  picked up, first shows where the ring is (on the screen's main button:
  `firstFocus`); the press that brought it does not also move the ring or
  press what it landed on. The inventory rebuilds its slots on every change, so the ring is
  put back on the same slot by its `data-slot-*`; a carried item rides on the
  slot the ring is on.
- **A settings row is one stop** (`.settingsRow`, on the Settings screen and the
  Players panel; *Rows* in `gamepad.js`): the ring goes row to row, never onto
  the switch, slider or buttons inside one (`focusables` leaves them out). Left
  and right change the row's value — a slider a step, a choice the next one, a
  switch off or on — and A turns a switch, moves a choice on (round to the
  first) or presses the row's button; a row that only has a button lets left
  and right move the ring on. On the Settings screen B from a row goes back to
  its section's tab, and from the tabs closes the screen; the ring on a tab
  opens that section, and A (or right) goes in. (Before, the ring stopped on
  every segment button and switch of a row, and up and down went wherever
  the nearest control happened to be.)
- **No pointer lock.** The game normally plays only while the pointer is
  locked to it, and a page may take the pointer only in answer to a click or a
  key — which a controller button is not. So while the controller is the
  device in use (`__wwPad.active`: the last input came from it) play does not
  wait for the lock: `world.js` takes `__wwPad.play` as leave to run the
  controls, pausing and resuming set `paused` themselves, and
  `requestGameLock` does nothing. Touch the mouse or a key and the controller
  steps back until its next input; with no lock held, Esc pauses by itself.
- **A split screen's further panes** are each one controller's (`?pad=<index>`,
  `MY_PAD`): that pane reads only that controller, is "the device in use"
  from the start, and never hands over to a mouse or keys. The first pane
  takes any controller that has not been given a pane (`__wwSplit.padTaken`).
  `__wwPad.index` says which controller a pane is using.
- **Typing a name** is on a telephone keypad (see *Names*): on that screen X
  rubs out, Y is a space and Start is Done.
- Nothing runs unless a controller is connected (the frame loop starts on
  `gamepadconnected`). The controller is read once a frame, so a press shorter
  than a frame can be missed — the smoke test holds its made-up buttons for
  whole frames for that reason.

### Mouse look

Pointer lock is acquired through `lockPointer()` in `main.js`, which requests
`unadjustedMovement: true`. Without it the browser feeds pointer-lock deltas
through the OS pointer-acceleration curve ("Enhance pointer precision" on
Windows), so identical physical motion yields different deltas depending on
speed — which is what makes a mouse-look camera feel jittery and unpredictable.
It falls back to a plain lock where the option is unsupported.

Rotation is applied directly in the `mousemove` handler and is **never scaled by
dt** — the camera should track the mouse, not the frame clock. The renderer reads
`yaw`/`pitch` at draw time, so all events since the last frame are already
integrated; accumulating and flushing per frame would only add latency.

**A press is never lost between frames** (`_holdTaps` / `_releaseTaps` round
the tick in `world.js`). Keys and the left button are read once a frame as
held or not; a key tapped or a click made between two frames — easy when
frames are slow — went down and up before it was looked at, and did nothing:
no jump, no blow. Every key and left click that went down since the last tick
counts as held for one tick, and is let go again after it. (The right button
already had `_rightJust`.)

The slider → radians mapping is linear on purpose. Minecraft applies a cubic
response curve, which does give better fine control at low settings, but adding
one would change what every already-saved sensitivity value means — and would
make a raised setting faster rather than calmer.

### Who has the pointer (`main.js`: *Pause / menu / pointer-lock coordination*)

The game plays while the pointer is locked to it. Pause is driven by the lock,
not polled: losing it with no menu up is a pause, getting it is a resume, and
a menu (or the death screen: `_menuOpen`) lets it go without pausing. The
browser decides whether a page gets the pointer, and its rules are the reason
for most of what is here — `test/play.test.mjs` holds each of them, with the
pointer really locked:

- **Esc is the browser's key before it is the page's**, and it acts on the key
  going down *and* coming up. A lock taken on the keydown is taken away again
  when the key is released — as the player's own doing, which pauses the game
  and makes the browser refuse the next request for about a second and a
  quarter. So a menu closed with Esc takes the pointer once the key is up
  (`_escLock`, the `keyup` listener), never on the way down. (Closing the
  inventory with Esc used to put the pause menu up.)
- **A request needs a click behind it** — or to be the first since the page
  itself let the pointer go (`exitPointerLock`), which a browser grants
  silently. So `lockPointer` makes one request, not two: it used to ask for
  raw input and then, on any refusal, ask again plainly, which spent the
  silent one finding out. Only a browser that cannot give raw input is asked
  twice, once, and remembered (`_rawInput`).
- **A page that asks too often is refused for that alone** ("Too many pointer
  lock requests"): `requestGameLock` tries five times over two seconds and a
  quarter (`LOCK_RETRY_MS` — enough to outlast the wait after Esc), where it
  used to try thirty times in under four, twice each.
- **Playing with the pointer not held is a state the game owns up to**
  (`pointerLoose`): a world that took longer to load than a click counts for
  (five seconds), or any request refused. A note says *Click to play*
  (`#clickToPlay`) and a click anywhere takes the pointer. The listener is on
  the document: the canvas has a negative `z-index`, so a click on the world
  lands on `<body>` and never passes through `#GameScreen`, where the
  listener used to be — it did nothing, and a pointer once lost stayed lost.
- **Never hand a `close…` function to `addEventListener` as it is.**
  `closeInventory(suppressLock)` given the click as its argument read it as
  "do not take the pointer back": the inventory's Close button left the game
  with no menu up and the pointer loose. They are wrapped in arrow functions.
- **E and C close what they open** (a capture-phase listener in `main.js`,
  before `world.js`'s, which hears those keys only while the pointer is held).
- **Dying is not a pause.** The death screen sets `_dead` and `_menuOpen`
  before the pointer is let go, so no pause menu comes up over it (it did, and
  Resume took the pointer back with Respawn still to be clicked); Esc does
  nothing there, and Respawn takes the pointer.

### Player physics (`PlayerPhysics.js`)

Everything is tuned through named constants at the top of the file, and the
derived ones exist so retuning one value cannot silently change something else.

- **A stick moves as far as it is pushed.** `input.moveF` / `moveR` (forward
  and right, −1 … 1) are added to the keys' direction, and the result is only
  cut back to length 1, not stretched to it: keys alone are 0, 1 or √2 long,
  so for them nothing changed, and a stick pushed half way walks at half
  speed.
- **A door or a gate that shuts on the player** does not hold them: one they
  are inside at the start of a step is passed through until they are out of
  it (`_shutOn`, `_through`; BlockShapes `closes`). Mobs the same.
- **Sitting or lying down** nothing moves the player (`_rest` in `world.js`
  holds them where the seat or the bed puts them; the physics is not run).
- **A blocked move goes as far as it can** (`_moveAxis`). A move that would
  end inside something used to be refused whole, so the player stopped
  wherever the frame before had left them: a frame's travel short of a wall,
  which they then crept up on as their speed was zeroed and built up again
  over the gap; and, falling, up to a third of a block above the ground,
  where they "landed", hung, and fell the rest. Now the last clear place
  along the axis is found by halving (`CONTACT_ITERS` 12), and the player
  comes to rest touching what stopped them — walls, floors and ceilings.
  The halving stops once it is within `CONTACT_EPS` (0.0001) of what is in
  the way, and a player already that close — standing on the ground, leaning
  on a wall — is found to be with one test (`_moveAxis`; `_snapDown` the
  same). A frame on the ground used to halve its way through 28 collision
  tests, most of them against smooth ground's triangles, to find the place
  the player already stood; it is 7 (`test/physics.test.mjs` holds it to 8).
- **Two allowances for a jump**, a tenth of a second each: the ground still
  counts just after it is walked off (`COYOTE`), and a jump asked for just
  before landing is made on landing (`JUMP_BUFFER`).
- **Crouching** (`input.sneak` with feet on the ground; `crouching`): 1.8
  blocks a second whatever else is held, and a step that would leave nothing
  under the feet within `CROUCH_DROP_*` is not taken, so the player can stand
  out over an edge to build. The box is `LOW_HEIGHT` (1.4) high, and
  `world.js` brings the eyes down `CROUCH_EYES` (0.35; `_eyeY`, which is what
  is looked, aimed and drawn from, and never above the box) and footsteps go
  quiet. It stands up again only where there is room.
- **The box is 0.5 wide** (`PLAYER_WIDTH`, `PLAYER_HALF_W`; it was 0.6) **and
  squeezes through** (the user, 2026-12-07: "Collision detection needs to be a
  bit more generous and let the player squeeze through tight spaces"):
  walking into a gap too low to stand in — a passage a block and a half high —
  tucks the player down to `LOW_HEIGHT` and on through it (`_squeezeInto`,
  `squeezed`), and they stand up as soon as there is room. A gap one block
  wide between the rounded walls of a smooth cave no longer catches the
  shoulders.
- **Blocks that are not cubes** stop the player with their own boxes
  (`reg.shapes`); stairs and slabs are stepped onto, ladders climbed
  (`climbing`), fences not jumped — see *Blocks that are not cubes*.
- **Ice** (`slip`, 0 … 1): a block's `slippery` (ICE and PACKED_ICE 0.9)
  under the feet, or freezing rain in the open — whichever is more — takes
  that much of the grip away (`world.js`: `_applyWeatherToPlayer`).
- **The eyes ease over a step** (`stepped`, `_eyeEase` in `world.js`): in a
  smooth world the feet go up a slope's edge, or snap down onto one, in no
  time; the camera follows at 16/s instead of jumping with them.
- **Horizontal motion is velocity-based**, eased toward the input target with
  `approach(rate, dt)` — a frame-rate independent exponential, so 30 fps and
  144 fps feel identical. Position used to be written directly from the input
  vector, which started and stopped the player instantly. Rates: `ACCEL_GROUND`
  14, `ACCEL_STOP` 12, `ACCEL_AIR` 8, `ACCEL_WATER` 6 (all 1/s; time constant is
  the reciprocal).
- **A jump is 1.25 blocks** (`JUMP_HEIGHT`: onto a block with a little to
  spare, and not over a fence, 1.5). It was 1.7.
- **Steep ground is jumped, not walked** (`STEEP_WALK` 1.6, `STEEP_LOOK` 0.3;
  smooth worlds, not in water). A step-up is refused when the ground just past
  it, `STEEP_LOOK` further on, rises faster than `STEEP_WALK` a block: a slope
  of steep ground (*Smooth Terrain*) is two or three to one, and step after
  step would be walked up as fast as level ground. A stair or a slab is level
  beyond its step, and a hillside rises less.
- **`JUMP_VEL` is derived from `JUMP_HEIGHT`**, not hardcoded. Raising `GRAVITY`
  shortens the arc without changing what the player can climb onto.
- **Fall damage constants are derived from `GRAVITY`** for the same reason: a
  fixed velocity threshold would make short falls start hurting the moment
  gravity changed, because a given drop reaches a higher speed. A fall of
  four blocks is free; past that it is `FALL_DAMAGE_SCALE` (2.5) times what
  it was — five blocks 8 of 100 health, ten 40, twenty-five the lot (a fall
  hardly hurt).
- **Pushed** by the mobs and the other players standing in them, as they are
  pushed by the player (`_pushPlayer` in `world.js`, `EntityManager.pushOn`):
  the push joins the walking target through `external`, so walking into a
  cow slows and squeezes past it, and standing still is being moved aside.
  Not while sitting or lying down, nor as a spectator.
- **Water is a drag model**, not a velocity clamp. `vel.y` relaxes toward
  `WATER_SINK_SPEED` at `WATER_DRAG`, so entering water bleeds off a fall over
  about a second. The previous `max(vel + g·dt, terminal)` snapped a -40 m/s
  fall to -3 in a single frame. `WATER_SWIM_ACCEL` / `WATER_SWIM_SPEED` are
  layered on top while jump is held. Running water carries the player
  (`current`, from `WaterSimulator.waterCurrent`; a fall pulls them down).
- **At the surface the player floats** (the user, 2026-12-02: holding jump
  "should just keep the player's head above surface instead of splashing
  repeatedly"). `surface` is the top of the water over them (NaN deeper than
  `SURFACE_LOOK`, 4). Holding jump within `FLOAT_TAKE` (1.2) of the float depth,
  a spring (`FLOAT_SPRING`) holds the feet `FLOAT_DEPTH` (1.52) under the
  surface — the eyes, 1.6 up, at the waterline, bobbing `FLOAT_BOB`; the
  water's drag is left out meanwhile, or the float sits low — so they
  stay in the water and never bob out (which was a splash a bob). The ways
  out: **a tap of jump** (a press, not a hold) while floating within
  `FLOAT_REACH`, a leap of `WATER_LEAP` (1.85) — high enough to land on a bank
  at the water's level — or, standing on the bottom in water too shallow to
  float, an ordinary jump; and **swimming into a bank** (`_climbOut`) whose top
  is within `WATER_CLIMB` (1.85) of the feet and not deep under the surface:
  thrown up just over it, and on as they come up. A leap or a climb is spared
  the water's drag for `LEAP_TIME` (0.3 s). (Before, a bank at the water's
  level was 0.625 over the highest the feet came, and the step-up is 0.6: no
  way out.)
- **A long frame is taken in steps** (`MAX_MOVE`, `_substeps`). Collision
  tests the box where a move ends, not the way there, and a move that would
  end inside something is refused whole. At ten frames a second a long fall
  covers five blocks a frame: the player stopped dead up to that far above the
  ground, took the fall's damage there, and then fell the rest — or ended
  beyond a floor one block thick without touching it. A frame that would move
  the player further than 0.45 blocks is therefore split into equal steps (at
  most 8). At a steady sixty frames a second only a fall of ten blocks or more
  is that fast, so nothing else changes; a slow machine now plays by the same
  rules as a fast one (`test/physics.test.mjs`: the same landing and the same
  damage at 10, 20, 30, 60 and 144 frames a second).
- **Gravity is applied unconditionally**; the collision test is what
  re-establishes `onGround`. Skipping gravity while grounded left `vel.y` at
  exactly 0, making the vertical move a no-op that "succeeded" and cleared
  `onGround` — so standing still flip-flopped the flag every frame, alternating
  air and ground acceleration and occasionally swallowing a single-frame jump.

### Scene Setup

- **Renderer:** `powerPreference: 'high-performance'` — without it, Windows
  laptops with switchable graphics may bind the integrated GPU for the session.
  `preserveDrawingBuffer` is deliberately **off**: it costs a full-framebuffer
  copy every frame. World thumbnails are captured in the same task as a render
  instead — see `_render()` / `_capturePendingScreenshot()`.
- **Pixel ratio:** `min(devicePixelRatio, 2) × resolutionScale`, where the scale
  is a player setting (0.5–1.0).
- **Fog** is derived from the render distance in `_applyViewDistance()`, so a
  lower render distance fades out instead of showing a hard edge:
  - fog far  = `view × 16 × FOG_END` (1.00)
  - fog near = `min(view × 16 × fogStart, far − FOG_MIN_FADE)`
    (`fogStart` is the Fog Distance setting, 0.82 by default; the fade is never
    narrower than 12 blocks)
  - `view` (`_viewChunksOut()`) is the render distance, plus the Far Terrain
    distance while that is on — the fog then hides the end of the far terrain,
    not of the chunks. Far terrain covers its square to the same guarantee as
    the chunks (below), so everything said here holds for either edge.

  The chunk shader measures fog **horizontally, as `(x⁴ + z⁴)^¼`** from the
  camera (`edgeDistance`) — a rounded square, like the square of loaded chunks.
  That distance is never less than the larger of |x| and |z|, and from anywhere
  in the player's chunk the loaded square reaches at least `renderDistance × 16`
  along both axes, so fog is complete before the load edge in every direction,
  while the square's corners, which a circle would hide, stay visible. Chunks
  that unload as the player crosses a chunk boundary, and the new ones that
  arrive, are all beyond that distance, so they come and go unseen. It used to
  be view depth, which also changed with where the camera pointed: a turn of
  the head fogged or unfogged the same hillside. Weather fog (`weatherFog`) is
  separate and physical.

  **What the land fades into is the sky behind it** (`skyColorFor`, in
  `ATMOS_GLSL`, which the sky dome draws with too): the horizon's colour
  rising to the zenith's in the pretty sky (`uSkyGrad`, set by
  `Sky.setMode`; `uSkyZenith`), the horizon's in the simple one; and as far
  as the weather's fog hides it, the fog's own colour (`applyFog`, the mobs'
  `mobFog`). It faded into the horizon's colour alone: a mountain far off and
  high in the view — worldGen 5's stand to 470 — showed as a pale shape against
  a deeper sky.

  Fog — not the far plane — is what limits how far the player can see.
- **`camera.far` is a fixed `CAMERA_FAR` (4096)**, set once at camera creation
  and deliberately *not* scaled with render distance. Scaling it clipped the far
  corners of the outermost chunks, because a chunk centred at the render radius
  extends past that radius diagonally. If a long-range view mode pushes this much
  further, the limit to watch is depth precision (governed by the far/near ratio,
  and near is 0.1 because the camera sits inside the player's AABB) — the lever
  there is `logarithmicDepthBuffer: true`, not a larger far value.

### Chunk Shaders

The chunk materials are a custom `ShaderMaterial` (GLSL3), so **WebGL 2 is
required** — `_checkWebGL2()` raises `ww_fatalError` if it is missing, and
`_warnIfSoftwareRenderer()` raises `ww_gpuWarning` when Chromium has fallen back
to SwiftShader.

A custom `ShaderMaterial` gets no fog from Three.js automatically, so the
fragment shader applies it from `vWorldPos` (`applyFog`). Shading the terrain
is the largest part of a frame on integrated graphics (see *Where a frame
goes*), so what a pixel does not need it does not work out: no weather fog in
clear weather, no fog colour inside the distance the fog begins at, nothing
of `weatherSurface` on dry ground. Each of those gives exactly what the full
sum would. It also applies brightness
and the colourblind transforms via `uBrightness` / `uColorMode`. Those used to be
a CSS `filter` on `<body>`, which pushed the whole page — canvas included —
through an extra compositing pass every frame, so enabling an accessibility
option cost frame rate.

Everything the terrain shares — fog, sky, weather, shadows, display settings —
lives in the `chunkUniforms` object, so one write updates all terrain. Each
chunk has its own material pair (for its light textures, below), but **a chunk
material does not carry `chunkUniforms`**. Three.js uploads a material's whole
uniform list whenever the material changes, so every chunk draw used to re-send
some eighty shared uniforms: 15% of the main thread at render distance 14, more
than the draw calls themselves. Uniforms belong to the GL program, and all
chunk materials of one kind run the same program, so:

- **Two primer meshes** (`_makePrimers`: one opaque, one transparent, a single
  zero-area triangle each, `renderOrder` −1e9 so they sort first in their pass)
  carry the full `chunkUniforms` and upload it once per `render()`.
- **A chunk's materials carry only** its two light textures, `uChunk` (below)
  **and the shared samplers** (`_perDrawUniforms`). A sampler takes its texture
  unit from its place in the material's upload, so one left out would keep the
  primer's unit while the chunk's light textures took the same one. They are
  picked out of `chunkUniforms` by value (a texture, or not set yet), so adding
  a sampler to the shared GLSL needs no change there.

A new uniform that differs per chunk must go in the per-chunk set; anything
else added to `chunkUniforms` reaches the chunks through the primers. Never
`material.clone()` a chunk material: that deep-copies the uniforms and cuts the
chunk off from its samplers. The far-terrain material still spreads
`chunkUniforms` itself (one material, one upload).

What differs per chunk is its two light textures — `uLight` (sky) and `uBlock`
(block light; a shared empty texture for the many chunks with none) — and one
array uniform, **`uChunk`** (`vec4[2]`, a `Float32Array(8)`, one upload per
draw), which the shaders read through macros (`CHUNK_UNIFORM_GLSL`):
`uChunkRel` (the chunk's origin relative to the camera), `uChunkTile` (below),
`uLightY` (the sky-light volume's first level and height) and `uBlockY` (the
block-light volume's; height 0 = none). As separate uniforms they were up to
three GL calls per draw. The shaders never read `modelMatrix` or `modelViewMatrix`, so
Three.js uploads neither: chunks are only ever translated, and `_viewChunks`
works out `uChunkRel` in doubles each frame, so the vertex shader stays
camera-relative (`mat3(viewMatrix) * rel`) and is as precise far from the
origin as the matrices were. Two 4×4 matrix uploads per draw were once the
largest single cost of submitting a frame. The light lookup uses chunk-local
position (`vLocal`) for the same reason.

**Patterns laid over the ground** (the blend line, the large-scale variation)
need a world position that is exact however far the player has walked, and
`vWorldPos` is a float sum that is not: `tilePos()` builds one from `vLocal`
and `uChunkTile`, the chunk's place in a tile of 64 × 64 chunks (x + 64·z, one
float). It repeats every 1024 blocks, so anything read with it must too.

### Drawing chunks cheaply

A frame's main-thread cost is mostly draw submission — about 35 µs per draw on
a low-power laptop CPU — so the chunk path keeps draws few and each one light:

- **The opaque chunks are drawn directly** (`_drawChunksDirect`, 2026-11-29),
  not by Three.js. On the discrete GPU the desktop app runs on, nothing else
  held a frame up: about 60% of the main thread at render distance 16 was
  Three.js's bookkeeping round each chunk draw — walking the scene to find the
  mesh, sorting it, its material, program and uniform lists, comparing vertex
  arrays, composing matrices nobody reads. Every chunk runs one program with
  one set of shared state and differs only in its vertices, two light
  textures and `uChunk`; so straight after Three.js has drawn the opaque
  primer (its `onAfterRender` — the program in use, every shared uniform and
  sampler set), the chunks in view are drawn in one run, nearest first: per
  chunk its vertex array, its light textures (through Three.js's own
  binding cache, `state.bindTexture`, so that stays right), `uChunk` and
  the draw. The light samplers' texture units are the ones Three.js gave the
  primer (`map.uLight.cache[0]`); a chunk's vertex array is made again if the
  program changes (Eye Adaptation draws into another target). An opaque
  chunk's buffers are made by `_buildDirectGeometry` and handed to Three.js
  for the shadow pass as `GLBufferAttribute`s — one copy on the GPU — and its
  mesh hangs in `opaqueGroup`, shown only for the shadow pass (or with the
  direct path switched off: `window.__wwDirectChunks(false)`). Frames are
  the same pixel for pixel either way; the main thread at render distance 16
  went from 4.8 to 2.3 ms a frame (60 Hz, discrete GPU). Water and ice are
  still Three.js's: few, and sorted with everything blended.

- **Culling by box, per pass** (`_cullChunks`). A chunk column's geometry runs
  from cave floors to peaks, so its bounding sphere is ~100 blocks across and
  Three.js's sphere test let through most chunks beside and behind the camera
  and far outside the shadow box. Chunk meshes have `frustumCulled = false` and
  are shown or hidden against their real box (`_chunkBox`, 1 block of margin for
  swaying leaves) — for the shadow camera (`ShadowMapper.onCull`), then the view.
  At render distance 10 that took the view from 331 draws to 209. The whole
  box is tested first (out of view, neither its drawn sections nor its water
  can be), by `_boxInView` — Frustum.intersectsBox written out over the six
  planes as plain numbers: it runs for every chunk on every pass.
- **Only what the camera could see.** Half the triangles of a frame and more
  were cave walls nobody could see; they are left out, a range of indices a
  chunk. See *What the camera cannot see* below.
- **The sky last, not first** (`Sky.js`). It is at the far plane and drawn
  after the terrain, so it is only shaded where no land is. Drawn first,
  without depth, it was worked out for every pixel of the screen and then
  painted over.
- **Water far to near**, by chunk (see *Two Output Meshes*).
- **Front to back.** `renderer.setOpaqueSort` orders opaque objects by depth
  only. Three.js sorts by material first, and every chunk has its own material,
  so the default order was simply creation order; nearest-first lets the GPU
  reject hidden fragments before running the chunk shader.
- **Static matrices.** Chunk meshes have `matrixAutoUpdate = false` and hang
  under `chunkGroup`, whose `updateMatrixWorld` does nothing: each mesh's world
  matrix is set once when it is made, and Three.js no longer walks every chunk
  mesh on each `render()` to find nothing changed. In the view pass
  (`_viewPass`) a chunk mesh's `modelViewMatrix` and `normalMatrix` are not
  composed either (`_chunkModelView`) — the chunk shaders read neither; the
  shadow pass, whose depth shader does, still gets them.
- **Shared uniforms once a frame, not once a draw** — the primers (see *Chunk
  Shaders*).
- **Upload queue** (`_meshQueue`, `_drainMeshQueue`). Worker results arrive in
  bursts; each is a geometry upload, a light texture and, for a new chunk, two
  materials. They are installed nearest-first, at least 4 per frame (more as a
  backlog grows, an eighth of it, but at most `MESH_UPLOADS_MOST`, 12: each
  is sent to the GPU in the next draw, and an eighth of a backlog of hundreds,
  flying, was frames of 100–200 ms; all of them while the loading screen is
  up). Chunks within 2 of
  the player skip the queue so edits show at once. A queued mesh's light is
  dropped if a newer light-only result is applied first.
- **No CPU copy of the vertices.** Chunk attributes release their arrays once
  uploaded (`_releaseArray`); nothing reads them on the CPU. That removed about
  a third of the JS heap at long render distances. Anything that needs chunk
  vertices on the CPU later must get them from the worker instead.
- **Shaders warmed at load** (`_warmShaders`). ANGLE finishes a shader on its
  first draw — 100–550 ms on integrated graphics — so everything that can appear
  later (mob and item materials, precipitation, lightning,
  tornado, fancy-cloud march) is drawn once into a 1-pixel scissor while the
  loading screen is up. `renderer.compile()` alone does not do it.
- **… and compiled in the background first** (`_prepareShaders`). Every
  shader the world uses — the scene's, the hands', the cloud march, Eye
  Adaptation's passes, the shadow depth — is handed to `compileAsync`
  (`KHR_parallel_shader_compile`: the driver compiles them all at once, on
  threads of its own) for the target it will draw into, and nothing is drawn
  until they are ready (`_warming`; `_render` waits, 20 s at most, behind the
  loading screen). The frames drawn behind the loading screen used to meet
  each shader for the first time and wait for it there — the terrain's two
  half a second each, about three seconds of a page that did not move. The
  warm-up draw then has little left to wait for (the debris' Lambert, 0.3 s).
  A new kind of thing drawn with a shader of its own: let it be in the scene
  or in `_warmShaders`' extras by then, and give it a `compileAsync` if it
  draws into a scene of its own.

`npm run bench:render` measures all of this on the real GPU.

### Where a frame goes

Measured on an Intel integrated GPU at 1920 × 1080 with the frame cap off, by
switching one thing off at a time (uniform branches in the chunk shader, put
in for the measurement and taken out again). Of a Classic frame of about 8 ms:

| Part | ms |
|---|---|
| Lighting and shading the terrain's pixels — the sky-light lookup 0.9, the ground's blend and large-scale variation 0.7, cloud shadows 0.3, the rest of the sum 1.5 | 3.4 |
| The sky — all of the screen, most of it under terrain that then covered it | 0.8 |
| Cave walls nobody could see, as triangles (1.8 of Pro's 10) | 0.3 |
| Everything else: the visible triangles, filling the screen, and the browser putting the canvas on it | about 3.5 |

So the pixels are what a frame costs: at half the resolution a Classic frame
took 3.7 ms instead of 9, and Pro 6.1 instead of 10.1. Texture filtering (4×
anisotropic or none) made no difference that could be measured, nor did the
fog, the Simple or Pretty sky, Far Terrain, or fast against fancy clouds on a
sunny day; shadows cost Pro about 0.9 ms. Simple, at a short render distance,
is nearly all pixels: leaving the caves out of it changes nothing there.

That makes the screen's pixel count the thing to watch. The drawing buffer is
`min(devicePixelRatio, 2) × resolutionScale`, so a laptop panel at 150% or
200% scaling draws two to four times the pixels of the 1080p these numbers
were taken at, at every preset.

With 60 Hz pacing (`BENCH_VSYNC=1`) every preset holds 60 here with no frame
over 18 ms, the fly-over included, and the main thread is busy 0.8 ms a frame
at Simple, 1.1 at Classic, 1.9 at Normal and 2.2 at Pro. (With the cap off the
main thread outruns the GPU and stalls for hundreds of milliseconds waiting
for it — inside whatever GL call it happens to be making. That is the
benchmark, not something a player sees: the frame rate it prints is how fast
the GPU gets through frames.)

### What the camera cannot see (`engine/Visibility.js`)

Caves are 58–66% of a chunk's triangles (see *Caves*), and a chunk is one mesh
from its cave floors to its peaks: every one of them was drawn whenever its
column was in view, though from the surface none can be seen. Now a chunk
draws only the part of itself the camera could see at all. It is worked out
from where the camera is, not from where it looks, so turning costs nothing.

- **Sections.** A column is cut into 28 sections of 16 levels. The mesher puts
  the opaque triangles in order of section (`geo.sections`), so a run of
  sections is one range of indices and a chunk is still one draw.
- **What is open inside each** (`geo.conn`, with every mesh job). A cell is
  open when sight can pass through any of it: everything but a full opaque
  cube, so in a smooth world a Mesh voxel cut to a shape is open however
  little is cut away. For each section the worker finds the regions of open
  cells and the faces of the section each touches: every face a region
  touches is joined to the others it touches. Six bytes a section. It reads
  no voxel for it — the mesher's row words (`closedRows`) say which cells
  are closed — and gathers the open cells into runs along x, joining runs
  that touch in the row beside or below (union–find over a few hundred runs,
  where a flood cell by cell was four thousand cells a section):
  about 0.2 ms a chunk.
- **The search** (`SectionVisibility`, on the render thread). A straight line
  never turns back along any axis, and inside each section it passes it runs
  through open cells from the face it came in by to the face it leaves by. So
  every section a line of sight reaches is reached by a walk from section to
  section that only crosses faces joined by open space and never steps back
  toward the camera on any axis. All such walks are followed, breadth first:
  0.1 ms at render distance 8, 0.3 at 14. What they do not reach cannot be
  seen.
- **When.** When the camera moves into another section, and when a chunk's
  mesh comes or goes — at most every 0.15 s for that, since while terrain
  streams in one does every frame, but at once for an edit beside the player
  (it may have opened a cave). A chunk meshed since the last search is drawn
  whole until the next.
- **It errs on the side of drawing.** A face belongs to the section of the
  open cell in front of it, which for a face on a chunk's edge is in the next
  chunk: a section is drawn when it, or the one beside it in any of the four
  chunks round it, is reached. One section more is drawn above the highest
  reached (a margin: a smooth surface is inside its own voxel). A chunk draws everything from its lowest section needed to
  its highest, as one range. Chunks not there yet are open.
- **Only in the open.** Sight is followed through open cells, so a spectator
  flying through rock — who looks out through it — gets everything drawn
  (`_cameraInRock`).
- **Only the view.** The shadow pass draws every chunk whole, as it always
  has: what casts a shadow into view need not be in view itself. Water and
  ice are drawn wherever their chunk is in view. The view frustum is tested
  against the box round the sections drawn (`viewBox`), so a chunk whose only
  part in view is caves nobody can see is not drawn at all.

From the surface 23–75% of the triangles are left (38–48% round the
benchmark's spawn); deep in a sealed cave, 1–5%, with most chunks not drawn
at all. On integrated graphics that is +21% frames at Pro (95 → 116
with it switched off and on in one session), which is limited by its
triangles, and +4% at Classic and Normal, which are limited by their pixels.

**What must hold**: nothing that shows is left out. `test/visibility.test.mjs`
follows 30,000 lines of sight cell by cell from each of a dozen cameras —
over the land, high above it and down in its caves — through real generated
terrain, blocky and smooth, and whatever each ends on must be in the range
its chunk draws; and it checks the section order of every triangle, and the
joined faces against a cell-by-cell flood. `npm run shots -- --cull-check`
is the same question asked of the real game: it draws each view with and
without leaving things out and compares the frames (378 of them, over twenty
landscapes and the caves under them: nothing missing from any). Lone pixels
do differ, a few a frame, and must: the mesh has pinholes — gaps a pixel wide
where triangles meet — and through one you see whatever comes next behind the
land, which with everything drawn can be a cave wall nobody could otherwise
see. The check counts the pinholes that open onto the sky, and leaving things
out opens no more of them. `window.__wwCaveCull(false)` draws everything, and
`__wwDebug().visibility` says what is being left out.

### Far Terrain (`src/scripts/FarTerrain.js`, Graphics → Far Terrain)

Past the last loaded chunk the land goes on at low detail for another 16, 32
or 64 chunks (`farTerrain`; `_farExtra` in `world.js`, 0 = off). No voxels are
generated there: it is the geography drawn as a heightfield, with the trees
and buildings the chunks there have standing on it as simple shapes, and what
the player has built showing too. Nothing under the surface is in it — no
caves, no overhangs: a column is its top.

- **Tiles** (`workers/FarTiles.js`, the `farTile` job) are 64 × 64 cells. A
  cell is 4 blocks in the nearest tiles (256 blocks across) and doubles with
  each level of a quadtree further out (`selectFarTiles`): a tile splits while
  the player's chunk is nearer it than its own size, so a cell always spans
  about 1/64–1/128 of its distance, and the ground of every tile costs the
  same to build and to draw. One draw call each, before culling.
- **A tile stays until the chunks that replace it are there.** The selection
  covers the whole view, the loaded area included, and each tile is drawn until
  every chunk over it is meshed — chunk by chunk, through the mask below. So
  land that is still loading, ahead of a player flying faster than chunks
  arrive, shows as far terrain rather than as a hole. (Tiles under the loaded
  area used to be dropped two chunks in from its edge whether the chunks there
  had arrived or not.) A tile that lies wholly under meshed chunks is not
  drawn (`_hideCovered`), and one that does so well inside the loaded area is
  not even built (`_needed`); within `LEAD` (3) chunks of the load edge they
  are built anyway, to be ready the moment chunks there unload. While the
  loading screen is up the tiles under the player wait: that land is about to
  arrive as chunks.
- **Trees and buildings** (`FEATURE_STEPS`, the two finest levels). The
  generator's `farFeatures` walks the structure placer's own cells and makes
  its own choice (`StructurePlacer.farScan` → `_typeAt`, the rule the chunks
  use), so a far tree stands where the chunk will have one — the worker test
  generates the chunks under a tile and finds a trunk or leaves under 98% of
  them. What the rule is told about a spot comes from the tile's lattice (the
  nearest point's biome and slope, the height between points), which is where
  the rest come from. Each prebuilt shape is boiled down to boxes
  (`StructurePlacer.proxies`): a trunk and a crown narrowing toward its top
  (a pyramid for a conifer), walls and a roof drawn in to its ridge. A wood has
  a tree every few blocks, which is where the triangles would go, so there
  the trunks are left out and every other tree, the rest drawn a little
  bigger; one level out everything is a pyramid and one in two (one in four
  in a wood). Further still a forest is its canopy, raised and tinted, as
  before. A shape's vertices carry the offset to its foot, and the shader
  asks about the chunk *there*, so a whole tree gives way to the real one at
  once.
- **What the player has changed.** Far terrain is drawn from the generator,
  which knows nothing of it. So an edited chunk leaves a summary of its
  surface behind when it is saved or unloaded (`_summariseEdited` in
  `world.js`: each column's highest block and which block it is, 1 KB a
  chunk; `WorldState.edited` marks the chunks). `FarTerrain.setEdit` lays
  them over the tiles they fall in — the tile is built again with them in the
  job (`edits`), replacing the generated surface and its trees there — and
  the server keeps them with the world (`far-edits.json`, `GET` / `PUT
  /api/worlds/:id/far-edits`), so a tower shows from far off the next time the
  world is opened too.
- **Heights and colours** are the surface the chunk there would have
  (`farSample`, and `farGrid` for a whole lattice): its top block — snow, rock
  on steep ground, sand, patches — in its top texture's average colour
  (`farPalette`, from `_farPalette` in `world.js`, sent in `init`); under
  water, the bed (the water is a sheet of its own: below); ice; and forest as
  a canopy, raised by the trees' height and tinted by their leaves
  (`StructurePlacer.canopy`).
- **Water** (the user, 2026-12-10: "LOD chunks should render the ground
  under water instead of stopping at the surface of water. Water should
  render transparent still"). The ground of a tile is the bed under the
  water, and the water a sheet of its own over it (`FarTiles.buildWater`, a
  child of the tile's mesh, `res.water`): at the chunks' water level — the
  top block of water and 7/8 of it (`FAR_WATER_SURFACE`) — over every cell
  with water at a corner, a dry point beside the water at the highest water
  beside it, so the sheet runs on until the shore rises out of it. Blended,
  writing no depth, after the cloud backdrop and before every chunk's water
  (`renderOrder` −1e6), by `FAR_WATER_FRAG`: on Simple 0.72 of its colour
  (`FAR_WATER_ALPHA`); on Detailed deepened, the sky and the clouds in it by
  Fresnel, and the sun's glint — but flat, without waves (far off a sea looks
  calm). Its shader has one way out of `main()` and one `grade()`: written
  with a `grade()` in each branch (the fog and the cloud veil's eight taps
  written out twice), compiling it lost the graphics context (headless Edge,
  Intel graphics) — every frame after was grey, and the shadows' copy threw. It is never sunk at the chunks' edge (its own `uFarSink`, 0): it is
  level, and meets the chunks' water there. Frozen water is the ground's
  surface, as ice. The map lays the water on the ground as before
  (`mergeWater`). Old generators' tiles have no sheet: their water is the
  surface, as it was.
  The current generator samples a tile's lattice in one pass of
  `Geography.region(ox, oz, w, step)`, whose coarse mode takes gradients
  (coast and river distances, slope) across the lattice: exact at step 1 (the
  worker test checks it), within 2 blocks of the chunks at step 4 almost
  everywhere. 35–50 ms a tile on a laptop CPU, a quarter of the cost per point
  of sampling column by column. Jobs run at priority 2.5, behind all chunk
  work, at most three at a time. Legacy worlds sample the old generator the
  same way (`LegacyWorldGen.farSample`).
- **Between tiles**: neighbours of one step share their edge vertices exactly
  (heights, colours, and normals taken from one sample beyond the edge); where
  the step changes, skirts hanging from every edge cover the cracks — emitted
  in both windings, since the material culls back faces.
- **Giving way to the chunks.** `uFarMask` is a 64 × 64 R8 texture, one texel
  per chunk around the player, set where `chunkMeshes` has a mesh and redrawn
  when one comes or goes. The fragment shader discards inside those chunks;
  the vertex shader sinks every vertex touching one by `SINK` (32) blocks, so
  from the last vertex outside, the surface dips under the chunk edge. That
  closes the seam wherever far terrain comes out higher than the chunk edge it
  meets (a canopy, a valley narrower than a cell), which would otherwise show
  the sky through a crack. A chunk loaded but not yet meshed shows far
  terrain, so a hole in the world fills in.
- **Swapped as a set.** A new selection (the player crossed a chunk) goes on
  screen only once every tile it needs is built; until then the old one
  stays up, so no gap opens while tiles are on their way. Tiles out of use are
  kept (least recently used first out, at least 24) for when the player turns
  back.
- **Drawing**: one shared `ShaderMaterial` (`FAR_VERT` / `FAR_FRAG` in
  `world.js`) on the chunk uniforms plus the mask's, ending in the chunks' own
  fragment tail (`CHUNK_COMMON`) — the same fog, sun and moon, cloud shadows,
  lightning, wet ground and display settings, lit as open sky, without sun
  shadows. `renderOrder` 1, after the chunks, so their depth hides most of it
  before it is shaded; not on the shadow layer. It uses `modelViewMatrix`
  (composed in doubles on the CPU, so camera-relative and precise far out) and
  recovers the offset in world axes with `transpose(mat3(viewMatrix))`.
- **Fog and clouds** move out to its end (`_viewChunksOut()`, see *Scene
  Setup*); `camera.far` (4096) already reaches it.
- **Cost.** The ground is what it was (about 11k triangles a tile). The shapes
  add to it where there are woods: at render distance 6 with +32, looking over
  dense forest, about 100k triangles across all 32 tiles on top of the
  ground's 360k (20k shapes), a third to a half of them in view. Drawn in full
  — every tree, with its trunk, at both levels — it was 840k, which is why
  they are thinned. The main thread only uploads finished tiles.
- `__wwDebug().far` reports `extra`, `wanted` (tiles the selection needs
  built), `shown` (how many of them are on show — equal to `wanted` once far
  terrain has caught up), `selected`, `drawn`, `cached`, `inflight`, `built`,
  `tris`, `features` and `edits`. `npm run shots -- --far 32` screenshots with it on (the
  `panorama`, `far-range` and `edge` views look into the distance), and the
  smoke test runs its weather scenes with it on and checks every tile was
  built and shown and the fog moved out.

### Lighting

The sky, one moving light — the sun by day, the moon by night (see *Day
Cycle and Weather*) — and block light from torches, lanterns and lamps. All of
it is worked out per pixel in the chunk shader (`lighting()` in `world.js`) from
the mesher's per-vertex normal `n`, interpolated, so smooth terrain is shaded
smoothly. A surface's brightness is

```
sky    = skyLight × (A·ambient + (1−A)·max(0, n·L)·lit·direct) / SUN_TOP
result = texture × (sky + torch × shade × max(0, 1 − luminance(sky)))
```

- `A` is `SUN_AMBIENT` (0.5), the sky's share — what a face turned away from
  the light, or in shadow, keeps. `SUN_TOP` (`engine/Sun.js`) scales a flat top
  at noon under a clear sky to exactly 1, so noon looks as it always has.
- **Block light** (`torch`) fills the headroom the sky leaves: all of it at
  night or underground, nothing at noon. Adding it, rather than taking the
  brighter of the two per channel, keeps the edge of a torch's pool from
  turning lilac against moonlight. `shade` (0.8 + 0.2·n.y − 0.1·n.x²) keeps
  blocks' shape readable in torchlight. It is warm (`TORCH_COLOR`), independent
  of the time of day, and flickers a few percent (steady with Reduce Motion).
- **Glowing blocks** (`glow`, in the normal's fourth byte) skip lighting and are
  drawn full-bright; with Eye Adaptation their bright texels go to `GLOW_HDR`
  (2.6× white) so flames and lamps bloom and pull the exposure down.
- **`ambient` / `direct`** (`uAmbient`, `uDirect`) come from `DayCycle`
  (time of day) and the weather (storms dim, dust and ash tint).
- **`lit`** = shadow map × **cloud shadow** (`cloudShade()`: the cloud field
  sampled where the light ray crosses the cloud base, so shadows drift under
  the visible clouds).
- Lightning adds `uFlash` on open ground; `weatherSurface()` darkens wet ground
  and glazes it in freezing rain (open sky only — `gExposed`).
- **Sky light** (`workers/Skylight.js`, Minecraft rules, levels 0–15): full
  strength straight down each column to the first opaque block (transparent
  blocks let it through — but slabs and stairs count as opaque: `mesher._shade`),
  then a breadth-first spread through non-opaque cells,
  one level per block. Brightness is `max(SKY_FALLOFF^(15 − level), SKY_MIN)`
  (0.8, 0.05), so a sealed cave is nearly black and a cave mouth fades out over
  about a dozen blocks.
  - Solved in the worker on every mesh job and on `lightChunk` jobs, over the
    chunk plus a 15-block margin read from all **eight** neighbours (hence
    `diagonals`). That margin makes neighbouring chunks agree exactly on shared
    cells — `test/light.test.mjs` checks it. About 0.3 ms per chunk.
  - **The solve stops at a floor.** Below its column top a cell is lit only by
    the spread, which starts at level 14 from cells above the lowest column top
    in the region (`minTop`) and loses a level per block, so nothing below
    `minTop − 13` can be lit. The region is filled, spread through and output
    only down to `minTop − 16`; below that the output keeps its zeros. The
    bedrock floor puts every chunk's `minFilledY` at 0, so without this each job
    scanned ~250 levels of solid rock across 46×46 columns — 80% of its time.
    Output is byte-identical (checked on generated terrain and on random worlds
    full of caves and overhangs); 1.2 → 0.3 ms per chunk.
  - Output is the chunk plus a one-block border over its filled Y band — **from
    the floor up**: the levels below it are all 0 and are left out. The row at
    the floor is all 0 too, so the shader's lookup, which clamps to the bottom
    row, and the CPU's (`_skyBrightnessAt`, darkest below the volume) read what
    those rows would hold. With bedrock at local y 0 they were about three
    quarters of every volume (`npm run bench:pipeline` prints both counts: 60
    levels of 260 around the bench's spawn), held on the CPU and again as a
    texture; what is left is 14 MB each at render distance 14. Stored ×17 so
    it uploads as a normalised R8 `Data3DTexture` with linear filtering.
    Opaque cells hold their brightest open neighbour, so interpolation never pulls
    a surface toward black and smooth slopes (which cut through opaque cells) get
    the light of the air above. One with no open neighbour takes what the opaque
    cell over it holds, or the one over that: a surface cut down toward the
    bottom of its block can lie in a cell with ground all round it, which
    would otherwise be a dark spot. Block light does the same.
  - The shader samples it, in chunk-local coordinates (`vLocal`, `uLightY`),
    half a block in front of the surface along the normal. The normal is never
    turned toward the camera: a smooth normal can lean a little away from it
    near a silhouette, and flipping it would blacken the edge. Water and ice
    need no turning: each of their faces is in the mesh once for each side,
    with that side's normal, so the surface seen from below reads the light
    under it.
  - `ChunkManager` numbers light jobs per chunk and drops a result older than the
    one shown (`_freshLight`). An edit relights all eight neighbours — at 15
    blocks' reach and 16-wide chunks, every edit reaches them.
- **Block light** (`workers/Blocklight.js`): a light source holds its level in
  its own cell and spreads through non-opaque cells, one level per block — the
  sky-light spread without the sky. A lamp is opaque but still shines out.
  - Same region (chunk + 15-block margin from all eight neighbours) and output
    layout as sky light, so seams agree (`test/light.test.mjs` checks shared
    cells across edges and corners) and an edit's eight relights cover it.
  - Almost every chunk has none: the worker checks the nine chunks' palettes
    first (`paletteHasLight`) and sends `light.block = null`. Otherwise only the
    slice of levels the light can reach is solved and sent — a torch lights about
    thirty levels, not the column.
  - The CPU reads it too (`_blockLevelAt`), so mobs and block-break debris are
    lit by torches (`_lightAt`).
- **The light in the player's hand** (`uHandLight`): an item's `heldLight` in
  the selected hotbar slot or the offhand, eased in and out. It falls off one
  level per block of straight-line distance from just below the eye. It is not
  blocked by walls, but it sits at the camera, so any surface the player can see
  is one it can reach — nothing visible is lit through a wall.
- **Shadow** (Graphics → Shadows): `sunShadow()` returns the lit fraction; in
  full shadow only the ambient part is left. The pass is skipped when there is
  no direct light (deep twilight).
- **Sky and fog colour** follow the sky light at the camera (Atmosphere,
  `_skyLit`), eased over ~0.5 s. Underground a sky-blue background would show
  through sub-pixel gaps between triangles and fog distant tunnels to blue.
- **Mobs and debris** are drawn with Lambert materials, so they read the light
  on the CPU (`_lightAt`: `_skyBrightnessAt` × `Atmosphere.mobLight`, plus block
  and held light the same way the shader adds them) and scale their colour;
  each mob has its own material copies for this. Dropped item sprites are not
  dimmed yet.

### Biome colours (world.js: *Biome colours*; `Biomes.biomeTint`)

The user, 2026-12-08: "Grass, Water, Leaves, and Sky should all have color
modifications according to biomes. (Meaning, grass, water, and leaves should
naturally blend several blocks smoothly between 2 or more biomes, where sky
gradient should fade based on the camera's distance between the two biomes)."
And 2026-12-10: "grass, water, and most leaves need to have a white texture
that is tinted to match the color exactly. (This would allow grass, water,
sky, and leaves to be colored purple, red, orange, blue, green, etc.) There
also needs to be more variation to the colors instead of just close and
similar colors."

- **A biome's colours** (`biomeTint(def)`): five display colours, `[r, g, b]`
  0–1.5 — `grass`, `foliage`, `water`, `sky` (the zenith at noon under a clear
  sky) and `horizon` — the colour the thing *is* in that country, not a
  multiplier (they were multipliers of the painted colour until 2026-12-10,
  and came out as shades of it). Every one of the 104 biomes says its own in
  its JSON (`"tint"`), set far apart: a jungle's grass a deep green, the
  heath's and the moor's mauve, the geyser basin's orange and its water a
  milky turquoise, the salt flats' water pink, a peat bog's brown, a lagoon's
  turquoise, the deep ocean's ink blue, the volcanic fields' grey sky. What a
  JSON (a pack's biome) leaves out comes from its climate (`CLIMATE_COLOURS`:
  a colour for each at temperature 0, ½ and 1 by humidity 0, ½ and 1, read
  between them: `byClimate`); a horizon not given leans 0.55 of the way the
  sky leans from the painted one. `TINT_PAINTED` is what each is painted
  (the grass block's top, oak leaves and water: their textures' means; the
  pretty sky's noon zenith and horizon): a biome that says that is drawn as
  the texture is. `biomeTintTable` packs grass, foliage, water and sky for
  the workers (12 floats a biome).
- **The map round the player** (`_tintTexture`, `uBiomeTint`): a
  `DataArrayTexture` `TINT_N` (256) texels a side, `TINT_STEP` (4) blocks
  apart, a layer each for grass, foliage and water, each texel the colour
  itself (255 is 1; a colour over 1 is held at 1 — none of ours is), the
  painted colour until its cell has come. It is 1024
  blocks across and repeats as `tilePos()` does, so a place in the world is
  always the same texel; as the player crosses a cell the cells left behind
  are filled with those coming into reach (`_tintTick`, nearest first). A
  cell is `TINT_CELL` (16) texels, 64 blocks, made by a worker (the
  `biomeTint` job) from the generator's own lattice of biomes, blurred over
  `TINT_BLUR` (2) texels each way — nothing has to be loaded for it, and it is
  the same in every game. Read between its texels, one country fades into the
  next over a score of blocks.
- **White, tinted** (`tinted()` in `CHUNK_COMMON`; `_tintClassTexture` →
  `uTintClass`, an RGBA float texel a texture layer). What takes its country's
  colour is drawn as its texel's lightness (luma) × the biome's colour × the
  layer's own shade (`rgb`: its mean colour over its mean lightness and over
  the painted colour). So any colour comes out exactly — purple grass, red
  leaves, orange water — the grain of the texture stays, and a layer keeps
  its own shade of the colour (a spruce bluer, a fern darker); at the painted
  colour every layer is drawn as it was. Which layers, and how, is measured
  from the texture array as the world loads (a pack's repainting counts):
  grass (the grass block's top and side, grass, ferns, every plant drawn as a
  `cross` or in a pot but mushrooms and the dead bush: kind 1) and foliage
  (leaves, their sprigs, fronds, saplings: 2) mostly green (90% of the texels
  or more) are drawn white and tinted all over; partly green (the grass
  block's side under its fringe, a flower's stem and leaves) only where a
  texel is green, by how green (`a` + 10); with hardly any green (under 5%:
  cherry blossom) not at all. Water (3) is tinted all over:
  on Simple its texture, on Detailed its body, deepened toward the deep
  colour of its own water (`WATER_DEEP` in the biome's colour). A block may
  say for itself (`"biomeTint"`). Far terrain is tinted in its worker
  (`TerrainGenerator._tintFar`: the palette's colour × the biome's ÷ the
  painted, the current generator's only).
- **The sky** goes by the blend of biomes round the camera
  (`Atmosphere._tintSky`, from `Climate.near`: its rings out to 72 blocks,
  eased over `CLIMATE_EASE` — *Weather*): each biome's `sky` and `horizon`
  over the painted ones, by its share, multiply the zenith and the horizon
  (the flat colour by the mean of the two), so the gradient and the fog with
  it change as the camera goes from one country into the next, and by day and
  night alike.
- The colours are in no test, and were judged from a few screenshots.

### The block under the crosshair (`selectGlow` in `CHUNK_COMMON`, `_updateSelectUniform`)

It glows; it has no outline. (It had: a black wire box round the voxel, which
on smooth ground stood half in the air round a piece of a slope.) The chunk
fragment shaders add a warm light to every fragment of the block, and more
along the edges of each of its faces — round its footprint, for ground — so a
cube reads as a lit cube and a piece of a hillside as that piece.

- `uSelect` (shared, in `chunkUniforms`): the voxel's low corner relative to
  the camera, worked out in doubles each frame, and how brightly it glows — 0
  for none; more as the block is mined (which is what the outline turning
  white used to say); a slow breath, steady with Reduce Motion.
- A fragment is the block's when a point just under its surface
  (`position − normal × 0.02`) is inside the voxel: that leaves out the face
  of a neighbour lying against it (smooth ground never leaves its own block).
  The position is `vLocal + uChunkRel`, exact however far out
  the player is.
- Chunks only (`CHUNK_FRAG`, `CHUNK_TRANSP_FRAG`): far terrain shares
  `CHUNK_COMMON` but does not call it — its `vLocal` is a tile's.
- The mob under the crosshair glows too, and then no block does
  (`EntityManager.highlight` → `inst.glow`, added to its vertex colours when
  it is posed). `__wwMobs()` says which is `aimed`.

### Eye Adaptation (`src/scripts/PostFX.js`, Graphics → Eye Adaptation)

Auto-exposure with a little bloom. It changes only how the frame is displayed —
light levels, and everything the game reads from them, are untouched.

- **The scene goes to a float target** instead of the canvas, in linear light
  with nothing clipped: R11G11B10F (4 bytes a pixel) where
  `EXT_color_buffer_float` allows, else RGBA half float. Without either the
  setting does nothing.
- **Colour space.** The game's own shaders write display (sRGB) values; that is
  what the canvas wants. Every one of them hands its colour over through
  `displayOut()` (`OUTPUT_GLSL` in `AtmosGLSL.js`), which converts to linear
  while `uLinearOut` is set — one shared atmosphere uniform that `_render()`
  sets around the scene pass. Three.js's own materials (mobs, dropped items,
  debris, the outline) make the same switch themselves: a program compiled for
  a render target writes linear. The fancy clouds' half-resolution target holds
  premultiplied display values; its composite un-premultiplies to convert.
  **A new shader must end in `displayOut(…)`**, or it will look too bright with
  Eye Adaptation on.
- **Downsample**: five levels, 1/4 … 1/64. Scene → 1/4 is an exact 4×4 box
  (four bilinear taps, firefly-clamped); each later level a 13-tap filter.
  Starting at a quarter keeps the effect cheap: a 13-tap 1/2-resolution level
  cost more than everything else in it.
- **Meter**: one pixel reads the 1/64 level over a 16×9 grid, four taps a cell,
  centre-weighted. It takes the *mean* luminance, with anything brighter than
  white (flames, lamps, the sun) counting `GLARE` (2) times over — looking at a
  light pulls exposure down, so the dark around it looks darker and the light
  does not wash out the frame. It eases toward that at 3/s getting brighter and
  0.6/s getting darker, in a ping-ponged 1×1 target. Nothing is read back to
  the CPU (`__wwExposure()` does, for diagnostics only).
- **Exposure**: 1 between `METER_LO` and `METER_HI` (0.05–0.45 linear), so
  daylight looks exactly as it always has; below, up to +1.6 stops (×3); above,
  down to −1.5. Measured: daylight 1.0; night looking away from a torch ≈ 3,
  looking at it from four blocks ≈ 1.2–1.5, up close 1.0; a sealed dark room 3.0.
  World load and respawn snap to the right exposure instead of adapting.
- **Bloom**: the levels are added back up the chain (9-tap tent) and 5% of the
  result is mixed in — no threshold, so only very bright pixels show a glow.
- **Composite**: scene + bloom, × exposure, a soft shoulder above 0.7 (bright
  lights keep a little colour instead of clipping), sRGB, ±½/255 dither.
- **Cost**: about 0.4–1 ms a frame at 1080p on an Intel iGPU (Normal preset,
  `normal` vs `normal+eyeAdaptation=off` in `npm run bench:render`).
- Toggling it re-runs `_warmShaders`, since every material now draws into a
  different kind of target and would otherwise compile on the next frame.
  `__wwDebug().drawCalls` counts the scene pass only (it is read right after it),
  not the post passes.
### Graphics presets (Settings → Video → Graphics)

`GRAPHICS_PRESETS` in `main.js` sets every graphics-quality option at once:

| Preset | Render dist. | Far Terrain | Resolution | Fog | Shadows | Clouds | Sky | Surfaces | Particles | Eye Adaptation | Max FPS |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Simple | 5 | off | 75% | 72% | off | fast | simple | simple | low | off | 60 |
| Classic (default, the original) | 8 | off | 100% | 82% | off | fast | simple | detailed | medium | off | unlimited |
| Normal | 10 | 16 | 100% | 86% | medium | fast | pretty | detailed | medium | on | unlimited |
| Pro | 14 | 32 | 100% | 90% | high | fancy | pretty | detailed | high | on | unlimited |
| Custom | whatever the player sets | | | | | | | | | | |

`GRAPHICS_CONTROLS` maps each value to its form control and type; adding an
option is a row there plus its markup in `game.html`. Moving any of those
controls switches the dropdown to Custom (seeded from what was showing); picking
a preset moves the controls. A saved Custom set is merged over Classic, so
options added later start at Classic's value. `main.js` resolves the choice and
sends the values in `applySettings`; all apply live.

- **Fog distance** is `_fogStart`, the clear fraction of the render distance (see *Scene Setup*). The presets were raised when fog became square and started ending at the nearest the load edge can be.
- **Far Terrain** (`farTerrain`, chunks past the render distance: off / 16 / 32 / 64) — see *Far Terrain*. The fog moves out to its end.
- **Max frame rate** (`_maxFps`, 0 = unlimited) is enforced in `gameLoop` by
  skipping display refreshes; dt is measured from the last frame actually run.
  The 2 ms tolerance stops a 60 cap on a 60 Hz display dropping every other frame.
- **Shadows** (`src/scripts/Shadows.js`) — a shadow map for the current light
  (sun or moon, `setLightDir`), from an orthographic camera around the player,
  using an override depth material that alpha-tests textures (glass casts its
  frame) and skips water and ice. The chunk shaders call `sunShadow()` (`SHADOW_GLSL`): normal offset,
  PCF, fading out toward the covered radius around the player
  (`uShadowFocus`, `uShadowFade`). Its uniforms are spread into `chunkUniforms`.
  Levels (`SHADOW_LEVELS`) set map size and covered radius; off skips the pass.

  **The map is read through a comparison sampler** (`sampler2DShadow`; the
  depth textures have `compareFunction` and linear filtering): each read
  compares four texels with the fragment's depth and blends the answers, so
  four reads half a texel apart (one at Low) cover the 3 × 3 texels the nine
  plain reads did, weighted as a tent — a smoother edge for under half the
  reads, on every lit terrain pixel. **A shadow sampler must always have a
  comparison texture bound**: WebGL refuses a draw whose `sampler2DShadow`
  reads a texture without comparison, and three.js's placeholder for a null
  sampler is one. So with shadows off, or before the first map, `uShadowMap`
  is a 1 × 1 comparison texture of its own (`_none`); left null, every chunk
  draw was refused and the world was sky.

  **A redraw is spread over four frames** (`REDRAW_PARTS`), a quarter of the
  chunks each (a chequer of two by two: the `part` handed to `onCull`), into a
  second map (`_back`) while the one before is still shown, and the two swap
  when it is done (`_shown`, `_build`: each map's camera, light axes, box and
  matrix, so the mobs' pass, the fade and the patches go by the map shown).
  The light is re-aimed every second or so while the sun moves, and drawn in
  one frame a redraw was every chunk in the box — at render distance 16 on
  High, a GPU stall that frame. The first map, and an `urgent` one (an edit
  beside the player), are drawn whole at once. Water and ice meshes are not
  drawn in the pass at all (`_cullShadowChunks`): the depth shader skips their
  layers anyway. The second map costs another map's memory (37 MB at High).
  Leaving out of the pass the sections no light reaches, as the view leaves
  out what the camera cannot see, was tried and dropped: at sixteen levels a
  section light finds a way down into nearly every column, and 97% of the
  triangles were still drawn.

  **The terrain's depth is cached** in its own target and redrawn only when it
  changes: the light re-aims (in ~0.35° steps — continuous re-aiming makes edges
  shimmer — never below y 0.12), the box moves (in steps of radius/8, whole
  texels; the box is half a step wider than the radius so the player is always
  covered), or `invalidate(box)` reports a chunk change inside it. Chunk changes
  redraw at most every 0.25 s (`TERRAIN_REDRAW_MIN`) — streaming changes some
  chunk in the box almost every frame — except `urgent` ones next to the player,
  which redraw on the next frame. Chunks are on `SHADOW_LAYER` (1); mobs are on
  `SHADOW_DYNAMIC_LAYER` (2), because they move every frame: while any stand
  inside the box they are drawn each frame over a copy of the terrain depth,
  and only the patches of that copy a mob was drawn into are put back from the
  terrain map before the next frame's are drawn (`_restore`: one small blit a
  mob, from the sphere round it that `EntityManager.shadowCasters` gives). It
  used to copy the whole map every frame there was a mob anywhere in the
  world — 4 million texels at medium, 9 at high — which took 8–27% off the
  frame rate whenever shadows were on and a mob was about; now mobs cost the
  shadows nothing that can be measured. The mobs' pass leaves the chunk group
  out whole (`notMoving`: hidden for the pass), rather than having Three.js
  look at every chunk mesh — two thousand at render distance 16 — and turn
  each away by its layer, every frame.
  (Three.js's `copyTextureToTexture` cannot copy part of a depth texture: it
  hands `blitFramebuffer` a width and height where corners are wanted. The
  blits are made directly, through the renderer's own binding cache.)
  Standing still or looking around, the terrain pass costs nothing;
  `__wwDebug().meshInstalls` counts the chunk meshes put on screen (none, standing still, once the land is in);
  `__wwDebug().shadowRedraws` counts them, and `shadowCopies` the whole-map
  copies (one after each terrain redraw while there are mobs).
- **Clouds** (`src/scripts/Clouds.js`) — `fast` | `fancy`, shown as **Simple** and
  **Detailed** (the values are the old names, so saved settings still mean
  what they did): the cloud field as it is, or heaps with a shape, lit from
  the side. No off (the weather decides the cloud;
  Fully Clear is the cloudless sky). See *Clouds* under *Day Cycle and
  Weather*.
- **Sky** (`src/scripts/Sky.js`) — `simple` | `pretty`. See *Day Cycle and
  Weather*.
- **Surfaces** (`surfaces`: `simple` | `detailed`; `uSurfaces` in
  `chunkUniforms`) — how the ground and the water are shaded; see
  *Surfaces* below. Simple is the look as it was, exactly. A uniform
  branch, not a second program: changing it compiles nothing. Classic is
  Detailed, so the default shows it; a Custom set saved before it existed
  starts Detailed too (merged over Classic). About 2–3% of a frame at the
  Normal preset on integrated graphics (`normal` against
  `normal+surfaces=simple`, within the bench's noise), more where water
  fills the view.
- **Particles** (`src/scripts/Particles.js`) — one fixed `InstancedMesh` pool
  (a single draw call, no allocation per burst) for debris when a block breaks:
  8 pieces at high, 5 medium, 3 low, lit by the sky light there and blown by
  the wind. `particles.scale` (0 off … 1 high) is also the density of weather
  particles (Precipitation.js); off means no rain/snow particles, though fog,
  sound and wet ground remain.
- **Weather Volume** (Settings → Audio) and **Reduce Motion** (which also damps
  lightning flashes — rapid flicker is a photosensitivity trigger) are sent in
  `applySettings` too.

### Surfaces (Graphics → Surfaces; the chunk shaders in `world.js`)

Detailed changes only how things are shaded — never a vertex, the mesh, or
the shape of smooth terrain.

- **Texture relief** (`relief()` in `CHUNK_FRAG`). The block textures have
  no height maps, so a texel's brightness stands in for its height, and the
  normal leans down the slope that makes from one texel to the next
  (`RELIEF` 2.2). The grain of every opaque texture — grass, stone, bark,
  planks — catches the sun from its side, and its shadows move with the hour.
  The face's own directions come from screen derivatives (a cotangent frame
  from `dFdx(vLocal)` and `dFdx(vUV)`), so it works on any face with nothing
  added to the mesh. Two more texture reads a pixel, at the face's own
  gradients: the smaller mip levels flatten it with distance, so it fades
  instead of shimmering. The light volume and the shadow are still read
  along the surface's own normal; only the sun's angle (`lightingB(n, nb)`)
  and the wet-ground glint use the relief, and a face turned away from the
  sun cannot be lit by it (`facing` is capped by the face's own).
- **The sky lights from above** (`skyHemi`): the sky's share is all of it
  facing up (a flat top at noon is still exactly 1), 0.9 sideways, 0.8 facing
  down — so the shaded side of a smooth hill has a shape rather than one
  flat tone. Far terrain does the same, so the two still meet.
- **Water** (`water()` in `CHUNK_TRANSP_FRAG`, for the water's layer,
  `uWaterLayer`):
  - it reflects the sky (`reflectedSky`: the horizon's colour low down, the
    zenith's overhead — `uSkyZenith`, written by `Atmosphere` beside the
    sky dome's own — and the clouds where the reflected ray meets their
    underside), by Schlick's Fresnel: little looking straight down, nearly
    all of it looking across. Under a roof or in a cave, a dim copy of the
    light there instead;
  - its colour is the texture's average, deepened (`WATER_DEEP`) — the
    painted grain repeated every block — and it is more see-through looked
    straight into (alpha 0.7) than across (0.96). No depth is read: how much
    of the bottom shows goes by the angle alone;
  - waves: four swells, each a whole number of waves over the 1024-block
    tile `tilePos()` repeats on (so they run on across its seam), at the
    speed of a deep-water wave of their length, settling with distance; and
    two layers of the noise map for ripples (`chop`), rougher in wind and
    rain. They scroll along a flow that goes round two phases half a cycle
    apart, so the pattern never stretches;
  - flowing water runs downhill (its mesh normal leans that way), faster the
    steeper, and turns white where it runs fast; falling water (a vertical
    face) streams down in streaks;
  - the sun or moon glints on it (`glint`: a sharp core up to 6× white,
    which blooms with Eye Adaptation, and a soft sheen), shadowed and under
    cloud as the ground is.
- **Ice** (`ice()`): a little of the sky in it, by Fresnel, and a glint.

---

### The camera in the water (`UNDER_GLSL` in `AtmosGLSL.js`, `Underwater.js`)

The user, 2026-12-02: "a camera effect when underwater … and a cool effect
when the camera is overlapping with the water surface so the underwater
effect is on the bottom of the surface and the normal effect is on the top".

- **A lens.** The camera has a lens `UNDER_LENS` (0.3 block) in front of it.
  A line of sight is seen from under the water where it crosses that lens
  below the water's surface over the camera (`underDepth`: the surface less
  the camera's height, `uUnder.x`), so with the eyes at the waterline —
  floating holds them there (*Player physics*) — the bottom of the screen is
  under the water and the top over it, split along a straight line. (It had
  small waves running along it; the user, 2026-12-04: "we don't need the wave
  affect since the water surface is all I need".)
- **The water veils what is seen through it**, in every shader that draws a
  surface (`underFog`: the chunks' `applyFog`, far terrain, the sky, the mobs):
  the red taken out first, then the water's colour (`uUnderColor`: the sky
  light there × the daylight, darker the deeper, world.js
  `_updateUnderwater`) by how far the line runs through water — only to where
  it leaves the surface, so looking up the sky shows through a window.
- **Drawn over the frame** (`UnderwaterView`, after the scene, before the
  hands; premultiplied): a wash of the water's colour, deeper at the edges;
  soft shafts of light from the surface where the view looks up (still with
  Reduce Motion); the waterline itself, bright where the surface meets the
  lens and a little dark just under; and drops running down the lens for 2.4 s
  after it comes up. Its shader is compiled with the world's.
- **Sounds go dull** by the eyes, not the lens (`_eyeUnderWater`).

### Rings and splashes (world.js: *Rings and splashes on the water*)

Whatever swims on the water leaves rings on it, in both Surfaces settings
(the user: "an effect when something is swimming through it (for both
graphics levels)"): `uRipples` (`RIPPLE_N` 12, camera-relative: place, how far
spread, how strong) in the transparent chunk shader — Detailed bends the
water's normal with them and whitens their crests, Simple draws them as a
lighter line. `_ripple` from the player swimming at the surface (and a gentle
one floating), the mobs (`EntityManager.onSwim`) and the other players
(`RemotePlayers.onSwim`); `_splash` — a big ring and drops thrown up
(`Particles.splash`) — for anything going in fast, the player leaping out, a
thing dropped in (`onSplash`); bubbles (`Particles.bubbles`: each a picture
of a bubble turned to the camera — a bright rim, a glint of the light above,
a nearly clear middle, `bubbleTexture`; they were little cubes — gone at the
surface: `waterAt`) from a swimmer's head under the water and from fish. Only
within `SWIM_FX_REACH` (64) blocks; rings last `RIPPLE_LIFE` (2.4 s).

## Day Cycle and Weather

`Atmosphere.js` runs both each frame from `_render()` and writes one shared set
of uniforms (`makeAtmosUniforms()` in `AtmosGLSL.js`) that the chunk, sky,
cloud and particle materials all spread in — one write reaches everything.
All colours are raw display values: the chunk shaders write without colour-
space conversion, so sky, fog and terrain must agree in that space
(`scene.background`/`scene.fog` are set with `SRGBColorSpace` for that reason).

### Day cycle (`engine/DayCycle.js`)

- `DAY_LENGTH` 1200 s (20 min). `time` is a fraction of a day, `day` counts
  days (`MOON_CYCLE` 8 nights from one full moon to the next). Sunrise at 6:00 in the
  east (+X), sunset at 18:00; the path leans `SUN_TILT` toward +Z so noon sits
  near `SUN_DIR`.
- `sample()` fills a reused state: sun/moon/light directions, palette keyframes
  interpolated on the sun's height (zenith, horizon, flat, ambient, sun colour),
  glow, stars. Direct light switches from sun to moon where both are zero, so
  the handover is invisible (`test/weather.test.mjs` checks it).
- **The moon's phase goes by the night** (`moonNight`: a night runs from one
  noon to the next, so the hours after midnight belong to the night before),
  and changes only at noon, with the moon below the horizon (the user,
  2026-12-07: "The Moon phases should only change based on the night … Day 1
  always has a half moon, Day 2 has a quarter moon, Day 3 has a full moon").
  It went by the day, which turns over at midnight: the moon changed shape
  half way through every night. Every world goes through the same nights: the
  first a half moon, waxing (`FIRST_NIGHT_PHASE` 2), the second gibbous, the
  third full, the fifth a half moon waning, the seventh new, the ninth a half
  moon again.
- **The days played** (the user, 2026-12-08: "Add a Day's Played stat to the
  world … (can be affected by /time). If I add or subtract 24+ hours from the
  world, the days played counter will be affected (negative days are
  allowed)"; and "The Moon phases should only change based on the Day's
  Played stat. Each night has the next moon phase"). `day` is that stat: the
  midnights the world's clock has passed, by running, by sleep and by
  `/time add` (`DayCycle.addHours`: moved back past midnight it goes down,
  below zero too); `/time set` moves only the hour. It is kept with the host's
  state (`atmosphere.day`) and in `world.json` as `daysPlayed` (the server
  writes it when that state is saved), shown in This World and on the world
  list's large card, and said by `/time`. The night (`moonNight`) and so the
  moon go by it: each night the next phase, and `/time add 24` the next night's
  moon.
- **The moon's phase lights the night** (the user, 2026-11-26: a full moon
  "super bright, for a normal night at least", a new moon "really dark"). The
  night keys are a half moon's night; from the end of twilight in, the sky
  light is scaled from `NEW_MOON_LIGHT` (0.28: starlight) to `FULL_MOON_LIGHT`
  (1.75) by how much of the disc is lit (`moonIllumination`, `moonLight`), and
  the night sky's colours — the fog's with them — from `NEW_MOON_SKY` (0.3) to
  `FULL_MOON_SKY` (2.3); direct moonlight goes from nothing (a new moon casts
  no light, and no shadows) to `MOON_DIRECT` (0.5), and the stars thin out
  under a full moon. A flat top under a full moon is lit about thirteen times
  what it is under a new moon; with Eye Adaptation, which brightens a dark
  scene at most threefold, a new moon's night still looks dark. (The phase
  used to move the light a few percent, which Eye Adaptation evened out.) By
  day it changes nothing.
- The clock stops when the world's Daylight Cycle is off — and, with the rest
  of the world, while the pause menu is up in a world that is the player's
  alone (see *Pausing*).

### Weather (`engine/Weather.js`, `Climate.js`, `CloudField.js`)

- 26 types, each a vector of targets (`cover`, `dark`, `precip` + `form`,
  `rainBase`, `wind`, `gust`, ground `fog` visibility + `fogScale`, `haze`
  visibility, `lightning`/min, `dust`, `ash`). The live vector `P` eases toward
  the current type's, so weather rolls in; a manual change eases faster.
- **Dynamic** mode walks a Markov chain (`NEXT`) of generic types with
  realistic durations; fog is 3× likelier at dawn and burns off at midday,
  convective storms prefer the afternoon. Supercells spawn a tornado 22% of the
  time. The generic type is **localised** by the climate round the player
  (`Climate.near`, below; `Climate.at` for a single column: in current worlds the temperature and humidity of the column
  the player is over — `Geography.column`, the same values the terrain used —
  cooled to the player's height at the terrain's lapse rate, and that column's
  biome's `weather`; in legacy worlds the old blend of the old biomes, −0.0022
  per block above y 90): below `COLD_TEMP` rain becomes snow, below `MARGINAL_TEMP` sleet or
  freezing rain, and where a biome's `weather.precipitation` is below
  `DRY_PRECIP` rain becomes dry cloud and wind becomes dust — not at a line
  but across a band either side of it (`COLD_BAND` 0.05, `MARGINAL_BAND` 0.04,
  `DRY_BAND` 0.12; `Weather._blendTarget`, a smoothstep), the target mixed of
  the two by how far across the band the climate is. So as the climate round
  the player eases from one country into the next (below), rain thins into
  sleet and snow, or dries into dust, gradually (the user, 2026-12-08, asking
  again for the atmosphere to "smoothly transition according to the biome as
  you travel"; a thunderstorm turned to snow keeps some of its lightning).
- **The climate changes gradually as the player travels** (the user,
  2026-12-07: "The game's atmosphere and affects on weather needs to smoothly
  transition according to the biome as you travel"). `Climate.near` reads the
  column under the player and two rings round it (`NEAR_RINGS`: 8 columns at
  32 blocks, 12 at 72), weighted by a bell of `NEAR_SIGMA` (48) blocks, and
  gives the blend of biomes there (`blend`: each biome's share; `families`:
  the base of each variant) with the temperature, humidity, precipitation and
  weather affinities mixed by it. The ring columns are taken on a lattice
  `NEAR_SNAP` (8) apart and kept (`NEAR_KEEP` 768), so walking about asks for
  few new ones. `Atmosphere` samples it twice a second and eases toward it
  (`easeClimate`, `CLIMATE_EASE` 4 s); the weather's localisation, the
  biome's mist and dust and the country's sounds (*Sound*) all go by that. Read
  from the one column under the player, all of them changed at once at a
  biome's edge, and back again stepping over it.
- **The air of a country** (`Weather._air`; the user asked again on
  2026-12-10, in the same words). A biome's `weather` also says how its air
  is, whatever the weather: `mist` and `haze` (0 … 1: at 1 a haze that
  hides at `AIR_MIST_VIS` (220) and `AIR_HAZE_VIS` (600) blocks), `dust` and
  `ash` (at 1 as much as the Dusty and Ashy weathers have, and the light
  tinted as theirs is), `cloud` (−1 … 1: that much of the way toward a clear
  or an overcast sky) and `wind` (−1 … 2: that much more or less). Every
  biome says some (a variant what its base does): a jungle hazy and still, a
  cloud forest or a heath misty, a desert clearer and a little dusty, the
  volcanic fields ashen under more cloud, the coasts and the sea windy. The
  blend round the player mixes them (`affinity`, as above), so the air
  changes by degrees from one country into the next; mist thins about midday
  (`AIR_MIDDAY_THIN`), and hot, wet country has a haze of its own. Laid over
  the weather's target after its form (`_blendTarget`), and not over a weather
  chosen by hand.
- **Fixed** mode holds one type exactly, no localisation.
- Biome JSON may add `"weather": { "precipitation": 0.12, "dusty": 1 }` —
  precipitation multiplier plus extra chain weights. Ash only happens where a
  biome declares `"ashy"` (VOLCANIC_FIELDS); `"misty"` makes mist and fog
  likelier from fair or cloudy weather (CLOUD_FOREST, HEATHLAND).
- **One cloud field.** `CloudField` is a tiling noise texture plus wind offsets
  and a coverage threshold (from a quantile table, so `cover` 0.4 really is 40%
  of the sky). `CLOUD_GLSL` in `AtmosGLSL.js` reads the same texture; the CPU
  twin places lightning and measures rain on the player. Rain falls where
  `rainMask` says: open sky and thin cloud stay dry unless `rainBase` > 0
  (heavy rain), thicker cloud rains harder. **Keep the GLSL and CPU versions
  identical**, and remember the CPU field only reaches the GPU through the
  uniforms written in `Atmosphere.update` — that copy being missing once left
  every cloud and raindrop invisible; the smoke test now asserts `gpuClouds`.

### What draws it

| Module | Draw calls | Notes |
|---|---|---|
| `Sky` | 1 | Camera sphere at the far plane, drawn after the terrain and depth-tested, so only the pixels no land covers are shaded (it used to be drawn first, over the whole screen); everything blended — clouds, water, rain — still comes after it. Simple: flat colour, square sun/moon/stars. Pretty: gradient, glow toward the sun, halo, sphere-lit moon with the real phase terminator, twinkling stars rotating with the sky. Its colour before the sun, moon, stars and clouds is `skyColorFor(dir)`, which the fog on the land fades into too, so terrain never seams against the sky. The sun and the moon are one size in both skies (`SUN_RADIUS`, `MOON_RADIUS` in the shader): the simple ones were the area of the old squares, nearly three times as wide, so they shrank when the sky was turned up. |
| `Clouds` | 0–2 | A slab of air from `CLOUD_BASE` to `CLOUD_TOP` with cloud in it, drawn once a frame off screen by following every line of sight through it (Simple: 8 steps, shaded by thickness; Detailed: 16, heaps with a shape, lit from above and from the sun's side), at half resolution into a premultiplied target. See *Clouds* below. Nothing when the sky is clear. |
| `Precipitation` | 0–6 | Instanced quads positioned entirely in the vertex shader from fixed seeds + wrapped fall/drift offsets. Rain falls at 19 blocks a second. A splash is at a place on the ground (the box tiled over the world), not in the view — placed from the box's corner, as it was, every ring slid along with the player. A particle shows when its rank is below the rain intensity at its column. `RainHeightmap` (highest block per column around the player, 9×9 chunks, from each mesh job's `geo.rain`) hides particles under roofs, trees and in caves and seats splashes. |
| `Lightning` | 0–1 | Midpoint-displaced channel + branches, 1–4 return strokes. Pool of 3 bolts. Flashes light sky, clouds and open ground. |
| `Tornado` | 0–2 | Rope-bending funnel + orbiting debris. Pulls and lifts the player within 45 blocks. |

### Clouds (`Clouds.js`, `CLOUD_VEIL_GLSL` in `AtmosGLSL.js`)

The cloud layer used to be one plane — at the layer's base, or at its top once
the camera was past the middle — drawn after everything else. Flying or
building at that height put the plane on one side of you and flipped it to the
other half way up, and since it was drawn last it was painted over every piece
of water or ice whether or not the cloud was in front of it.

Now the clouds are a volume, and **one picture of them serves everything**:

- **The picture** (`uCloudRT`, `Clouds.prerender`): a full-screen triangle
  marches each line of sight through the slab, from wherever the camera is —
  below, above or inside it (`cloudSpan`: at most `CLOUD_REACH` 360 blocks of
  it; from inside, the steps start short and lengthen, and that change-over is
  gradual so entering the layer shifts nothing). It holds the cloud along the
  *whole* of each line, premultiplied, at half resolution: soft cloud looks the
  same from a quarter of the pixels, and at full resolution the fancy march
  cost a third of a frame on integrated graphics.
- **The sky** shows it as it is: the backdrop, one triangle at the far plane,
  depth-tested, so it lands only where no terrain was drawn. It is the first
  of the blended things (`renderOrder` −1e8), under water and everything else.
- **Every terrain surface** — the chunk shaders, far terrain — takes the share
  of it that lies between the camera and itself (`cloudVeil`, the last step of
  `grade()`): none if the surface is on the camera's side of the layer, all of
  it if the surface is beyond the layer, and in between the part of the way
  through that the surface is, as if the cloud were even along the line. So a
  peak in the cloud fades into it, a wall two blocks away inside a cloud is
  barely veiled, and water is behind or in front of cloud as it should be —
  each blended surface carries its own veil, which composes exactly with
  ordinary alpha blending, so **nothing depends on draw order**. No depth
  buffer is read, so it costs the same with Eye Adaptation off.
- The mobs and the other players are veiled too (MobModels `FOG_GLSL`, see
  *Models*). What else does not go through the chunk shaders gets no veil:
  dropped items, debris, rain. In cloud they show a little too clearly.
- The picture is a sampler in `chunkUniforms`, picked up per draw like the
  others (`_perDrawUniforms`); `uCloudOn` is 0 when there is no cloud, and the
  shaders then skip it. `cloudNoise` uses `textureLod`: it is read inside loops
  and branches, where a lookup that needs screen derivatives is not allowed.

**The two looks** (`MARCH_FRAG`):

- **Simple** (`fast`) reads the cloud field as it is — the one that rains and
  casts the shadows — as flat-bottomed domes shaded by their thickness.
- **Detailed** (`fancy`) makes heaps of it. The field is read soft
  (`softNoise`: the map's smaller mip levels — the same clouds in the same
  places, without the finest grain, which on an edge is a ragged line); a
  heap is a dome, steep at the rim; and `detail` billows it: the map again,
  small and slid sideways with height so it differs from level to level,
  pushes the field about (the outline is lobes, and another outline higher
  up) and eats into it, most near the top. It is lit by what the light came
  through: the cloud above the point, and — one more look, 30 blocks toward
  the sun or moon, at the plain heap — the cloud on the sun's side. So the
  sunward side of a heap is bright and its far side and underside grey.
  About 9 texture reads a step inside cloud, 2 outside it.
- The cloud map has mip levels for this. Everything else reads level 0 by
  name (`textureLod(…, 0.0)`), which is the field itself — a plain
  `texture()` of it would now pick a level by distance.
- **Neither is grainy.** Where along its step a pixel samples
  (`stepOffset`) is a pattern that neighbouring pixels share out evenly, not
  a random number, and the backdrop reads the picture through eight taps in
  two rings (`cloudPicture`, `CLOUD_PICTURE_GLSL`) — and so does the veil on
  every surface, which read it once until 2026-12-06 and so disagreed with the
  sky beside a peak in the cloud. (It was a random offset a pixel at half resolution, shown as it
  fell: the sky looked like a noisy photograph, which is what "the clouds
  look noisy" was.) At a low angle the steps are long and a little of the
  pattern still shows at a cloud's edge.
- The layer is `CLOUD_BASE` 192 to `CLOUD_TOP` 290 (it was 236: heaps that
  low for their width were pancakes; 262 until the world got taller), and in
  a storm the heaps tower `CLOUD_TOWER` (150) higher (`uCloudTop`, by how dark
  the weather is): thunderheads.
- **High cloud** (`Sky.js`, `uCirrus`; the user, 2026-12-05: "more advanced
  clouds"): thin wisps of ice at `CIRRUS_Y` (1100), streaked along the wind
  and drifting with it, white by day and gold and pink at sunset, in front of
  the sun, the moon and the stars. Only the sky draws them, so no mountain is
  veiled; the heaps, drawn after the sky, are in front of them.

**Fog** is the thicker of the render-distance fog (linear, hides the load edge)
and `weatherFog()`: uniform haze (rain, snow, dust) plus exponential ground
fog thinning with height from y 62, so mist settles in valleys. Clouds only
count 70 blocks of haze so dark cloud stays visible overhead in rain.

**Gameplay:** freezing rain makes open ground slippery (`PlayerPhysics.slip`),
gales lean on an exposed player and tornadoes pull (`PlayerPhysics.external`),
lightning hurts within 4 blocks. Leaves sway with the wind in `CHUNK_VERT`
(position-only displacement, so merged quads never crack).

**Audio** (`WeatherAudio`): rain is two loops of drops (`rain_light`,
`rain_heavy` — see *Sound*), moved between as it gets heavier, with a low roar
under a downpour; wind is filtered noise. Thunder is made for each strike — a
crack for one within 130 blocks, then rolls of low noise dying away, no two
alike — unless a pack supplies `thunder_close` / `_mid` / `_far`. It plays
through the game's mixer, updates at 10 Hz, muffles under a roof, and thunder
arrives `distance / 343` seconds after the flash.

### Persistence and settings

- Clock, weather state and cloud offsets are saved in the player state
  (`atmosphere` key of `player-state.json`).
- **World Settings → Daylight Cycle / Weather Cycle / Weather**
  (`daylightCycle`, `weatherCycle`, `weather` in `world.json`; `weather` is
  `'dynamic'` or a type id), plus a one-shot **Time of Day** in the in-game
  This World section. Applied when the settings screen closes (see *User
  Interface*), via `callWorldJS("setAtmosphere", { daylightCycle, weatherCycle,
  weather, hours })` — `weather` only when it was changed, since sending the
  same one again would restart it. **The two cycles go on after a change**
  (the user, 2026-12-05: "when we change the weather, it will change to that,
  but continue the Weather Cycle after the change", answered "Two switches"):
  a weather chosen by hand (here, or `/weather`) comes exactly as chosen, for
  as long as that weather lasts, and then the chain carries on from it; a
  time set goes on ticking. Turn a cycle off and what it is stays
  (`Weather.setCycle`, `Atmosphere.setWeatherCycle`). A world from before the
  switch has its Weather Cycle on unless its `weather` was a type held
  (`weatherCycleOf` in `main.js`). `/settings` changes both too.
- `window.__wwDebug().atmosphere` reports time, weather, cover, wind, active
  particle layers and `gpuClouds`; `window.__wwAtmos()` returns the Atmosphere.

---

## Mobs

Six kinds: cow, pig, sheep, chicken, fish, and the **Quiddle** — the people of
Wonder World. `data/entities/*.json` gives each its numbers (health, speed,
hitbox `width` / `height`, drops, spawn rules) and:

| Field | Meaning |
|---|---|
| `model` | A key of `MODELS` in `engine/MobModelDefs.js` (default: the entity's id). An entity with no model of that name is drawn as two plain boxes |
| `modelScale` | Stretches the model (default 1) |
| `behavior` | `"passive"` (default: runs when hurt) or `"defensive"` (comes for whoever hurt it; Quiddles) |
| `attackDamage` | What a defensive mob's blow does |
| `grazes` | Puts its head down to eat when idle (pecks, for a chicken) |
| `maxDrop` | The deepest drop it will take on purpose, in blocks (default 3) |
| `aquatic` | A fish: swims, spawns in water — more the bigger and deeper the water (`_waterBody`: how much of a ring of places out to 15 blocks is water on its level, times how deep it is under it; each spawn turn tries `FISH_TRIES` places and takes one by that, and a school is as big as its water: the sea nearly always and in big schools, a pond seldom) |
| `footstep` | Its own kind of foot, heard as it walks: `hoof` (cow), `trotter` (pig, sheep), `chicken`. None: it sounds of the ground alone (a Quiddle in boots) |
| `length` | Nose to tail, in blocks, where that is more than `width`: what a block may not be put down in (below) |
| `fallDamage` | `false`: a fall does not hurt it (a chicken flutters down; a fish). Any other is hurt by a fall (below) |

### Models (`engine/MobShapes.js`, `MobModelDefs.js`, `Quiddle*.js`, `MobAnim.js`, `MobModels.js`)

The animals are anatomy, to scale: a block is a metre, a cow stands 1.35 m at
the shoulder. **The Quiddle is a carved and painted figure** (2026-11-01, after
the user's reference model in `QuiddleFake/`): a big round head with the face
drawn on its front, a plain smooth body on a person's joints, hands with four
fingers and a thumb, and rounded shoes. The
reference is a figure about three and a quarter heads tall on legs a third of
its height; the Quiddle is that made taller: as tall as a person (1.8 m), about
four and a half heads, its legs 45% of its height, shoulders wider than its
head. Everything it wears is painted on that body (and dyed: below), with a few
garments' edges as shapes. (It was, in turn: a person to scale; a thin body
under a head nearly twice life size, which read as lanky; a cartoon four heads
high on short legs with hair of thin clumps; on 2026-11-01 a person at five and
a half heads with a person's face under drawn eyes, found weird-looking the
same day; and a round-headed cartoon after that. The user then asked again to
start fresh, "realistic while also staying cartoony", with the reference to
model it on, "only make them taller and more customizable"; and the same day
for more detail, legs that did not look joined on, and a head "a tad more
realistic": the reference's rounded box became a head with a brow, cheekbones
and a chin, and its mittens hands.)
Its numbers are named. `QUIDDLE_Y`: the heights of the body's joints and
edges, which the body's shapes are drawn to and the painters cut the clothes
to (the knee 7.1, the crotch 13.0, the waist 16.7, the shoulder 21.2, the chin
22.6). `QUIDDLE_HEAD`: the head is laid out in a measure of its own — ten
units from the chin to the crown, x to its left and z forward from its middle —
`unit` px to a unit (0.62: the head is 6.2 px), the chin at `at`
(`headPx` / `headUnits`). `QUIDDLE_FACE`: in those units, the oval of each
eye, the heights of the brow, the nose's base and
the mouth, and where the ear is. The painters work in head units, so the head
can be resized without touching them.
Everything is in **pixels, 16 to a block**; +Y is up, +Z the way the mob
faces, +X its left; feet on y = 0.

The face is drawn in shapes with clean edges rather than texel by texel: eyes
a little below the middle of the head, their irises a good size and tucked up
under the lid (white all round them is a stare), a round pupil, a dot of light
and a smaller one on the same side of both, a soft line along the upper lid;
brows (dyed the hair's colour); a little shade under a small nose; a gentle
smile; rosy cheeks. Each shape is worked out in head units, seen from the
front (so both sides are the same), and colours as much of a texel as it
covers (`cover`, `oval`, `spot`, `stroke` in the painter), so its edge is
smooth however the texels fall. Round them, quieter: an upper lip bowed in the
middle over the lower, the groove under the nose, a faint fold from the nose to
beyond the mouth, the lid under the brow a little in shade. The forms under
them — the brow, the bridge of the nose, cheekbones, the mouth a little
forward, the chin — are the head's own (`skullSculpt`, below).

A model is a tree of **parts — its bones** — each turning about a pivot (a
shin about the knee), with shapes on them. Two kinds of shape (`MobShapes.js`):

- A **loft** is a skin over a row of cross-sections ("stations") along a path:
  a leg from shoulder to hoof, a body from rump to chest, a head from poll to
  muzzle. A station gives the middle of the section, half its width, how far
  it reaches above and below (or before and behind) that middle, and how square
  it is (`sq`: 2 an ellipse … 4 a rounded box). Stations are joined by monotone
  cubics, which never overshoot them, so a shape has the profile it was given —
  a topline, a deep chest, a tucked flank, a knee, a jaw — not the outline of a
  ball. Ends are left open (buried in another shape), closed flat, or domed.
  What a section cannot say — a brow, the hollow an eye sits in, the grooves
  between locks of hair — a loft may `sculpt`: a function of where a point is
  that pushes the skin out or in from the middle of its section. Normals are
  taken from the surface it makes, so the light finds the forms; detail finer
  than the rings and edges that carry it is lost, and caps are not sculpted.
- A **box**, its edges rounded and tapered as asked: fins, a comb, a brim.

**Joints are connected: a station also says which bone it follows, and may
follow two.** The ring of skin at a knee goes half with the thigh and half
with the shin; the top of a leg is buried in the body and follows the body, so
one skin runs unbroken from inside the shoulder to the sole and from the chest
through the neck into the skull, and bends like skin where the bones turn. A Quiddle's arm begins inside the slope of
the shoulder, following the trunk more than the arm there, so the shoulder
rounds over into it, and ends in a hand whose four fingers close together from
the knuckles (`fingers` bones: half open at rest, closed to run, a fist to
strike). **A Quiddle's thighs come out of its hips**: the top of each leg is
wholly inside the trunk (and grows with it, whatever the build:
`quiddleBuild`), and the trunk's hips and seat are drawn so the thigh leaves
them at the groin in front, at the side of the hip and under the seat behind,
at an angle that makes a clean crease. (A leg whose top stuck out of the hips
showed its open end as a ledge round the waist, and the seat hung between two
tubes: the legs "looked disconnected". Where two surfaces cross at a very
shallow angle their facets interleave in a ragged line — make them cross
decidedly, or not at all.) The trunk's `trunkSculpt` parts the seat and
runs the spine in a shallow groove.
A `bone` may also be a function of where a vertex is round its ring: the
underside of a muzzle goes with the `jaw`, and each side of a skirt with the
leg under it, so a stride swings the cloth instead of coming through it.

Sections follow the turns of the path unless a loft says `along`: bodies are
cut in upright slices and legs in level ones, so a station is exactly the
outline at that place, and a tight bend cannot fold the skin over on itself.
(`test/mobai.test.mjs` checks no triangle faces inward.)

- **Texels.** A model has `density` texels to the pixel — 2 for the animals
  (32 to a block, twice the ground's), 16 for the Quiddle's body and what is
  painted on it (256 to a block: `BODY_DENSITY`) — and a shape may ask for
  more or less: a Quiddle's skull, where the face is drawn, 24
  (`QUIDDLE_FACE.density`); its hair, hats, ears and nose 12; skirts 12,
  capes 10, what is worn on the back 12, wings 8. (The body was 4: a jumper was
  75 texels across, and every seam and pocket a blur — "very low detail". In
  the Character screen a px of the model is about thirty pixels of the screen,
  so at 16 a texel is two of them.)
- **Smooth or crisp.** The animals' textures are sampled nearest, texel art
  like the ground. A Quiddle's are filtered (`model.smooth` → `LinearFilter` in
  `MobModels`): it is a painted figure, and its painters are written for it —
  little grain (`GRAIN`), broad soft folds, a faint weave in cloth, and every
  texel asked four times across itself and averaged (`paint(…, ss)`), so a
  collar, a belt, a button or the cut edge of hair falls smoothly across the
  texels it crosses (a line's own edge is a texel wide: `BODY_TX`). A filtered
  texture has **smaller levels** (mipmaps, 4× anisotropic), so a Quiddle across
  a field does not shimmer; every patch has a border of its own colour four
  texels wide (`gutter`), starts at a multiple of four, and is never read
  coarser than the third level (`MAP_FRAGMENT` in `MobModels`, which clamps
  the gradients), so nothing of the patch beside it bleeds in. (Without a border
  a seam showed down the back of a jumper.)
- **Texture layout** comes from the definition: each shape is unwrapped into
  **patches** (`shape.patches`, numbered by `patch.id`) — a loft's side as
  one sheet wrapped round it, with texels spaced evenly round its widest
  section, plus one for each closed end; a box one per face — packed into the
  model's atlas. `surfacePoint` says where on the model a place in a patch is;
  the renderer (`shapeMesh`) and the painter both go through it, so they cannot
  disagree (the test checks every vertex against it). **Changing a model's
  shapes moves its texels: repaint (`npm run mobtex`).**
  - That atlas is the model's own and is never a texture. **A layer's file**
    holds only the patches it paints, each with its border, packed close
    (`packCells`), and `data/textures/entities/layers.json` says where each is
    in it (`[w, h, patch, x, y, …]`). **A look's texture** holds only the
    patches the look wears (`MobModels._layoutFor`, by which parts it shows),
    laid out afresh, and the layers are copied into it patch by patch
    (`_blendLayer`); the geometry's coordinates are moved to match
    (`buildStatic`). A Quiddle's model has every hat, coat, wing and lock of
    hair in it — 1.4 million texels at these densities — and a look wears a
    fifth of it: about 2.7 MB a look (3.6 with its smaller levels; the heaviest
    3.2), where the old texture of every patch at a quarter of the density was 2.
    A file with no entry in layers.json (painted before it, or a pack's) is read
    as the model's own layout.
- **Textures** (`data/textures/entities/*.png`) are painted by
  `tools/gen_mob_textures.mjs`. A painter is asked for the colour at a point
  *on the model* ("the texel at (x, y, z), facing this way, on the head"), not
  at a place in the atlas — which is why a cow's patches and the hem of a dress
  run from one shape onto the next without a seam. Features that have a place
  are put at the model's **marks** (`Builder.mark`: an eye, the nose), the same
  points the animators use; an animal's eyes are drawn texel by texel on the
  shape's own grid (`pixelEye`), so they are sharp and the same on both sides
  (a Quiddle's face is shapes: above). The painter
  fills the space between patches with the colour beside it, so nothing bleeds
  at an edge. The PNGs are ordinary files: they can be touched up by hand or
  replaced by a gamepack, but running the tool repaints them.
- **Variants.** A model lists its `variants` (name → how many choices); a part
  with `show: { hair: 2 }` (or a list, `{ hair: [0, 3] }`, or several,
  `{ hair: 1, hat: [1, 2, 3] }`) is drawn only for those choices, and
  `layers(variant)` names the texture files to stack. Animals have three coats
  each. **A Quiddle's choices are `QUIDDLE_LOOKS` (`engine/QuiddleLooks.js`): 54
  of them, each a list of named choices (`QUIDDLE_NAMES`), a colour of a
  palette (`QUIDDLE_COLOURS`, `COLOUR_OF`), or a slider of nine steps.** The
  body: `sex` (Male, Female), `build`, `arms`, `legs`, `height`, `head`. The
  face: a `faceShape` (12), `skin` (16 tones, four of them fantasy), marks
  (16: freckles, a mole, scars, whiskers …), `makeup` (7) and its colour;
  `eyeType` (24) and `eyeColor` (12), `browType` (20) and `browColor`,
  `noseType` (14), `mouthType` (24) and `lipColor` (10), `earType` (8) —
  and sliders for the eyes' size, spacing, height and tilt, the brows' the
  same, the nose's size and height, the mouth's size and height, the ears'
  size. Hair (`hair`, 30 styles, 20 colours), a `beard` (11) and a
  `moustache` (9). What is worn, each in a colour of its own: a `top` (16),
  `outer` (15: jackets, coats, a poncho, a robe, an apron), a `bottom` (12),
  `shoes` (10), `gloves` (8), a `hat` (24), `glasses` (19: glasses, shades,
  masks, a clown's nose), `neck` (11: ties, a scarf, necklaces, a lei) and
  `back` (13: a backpack, capes, wings, a guitar, a sword, a jetpack, a
  turtle's shell). **A choice keeps its number for good** — a look travels as
  numbers, kept with the player's name and sent to the other games — so new
  ones go at the end of a list.
- **The face is drawn, not painted** (`engine/QuiddleFace.js`). Eyes, brows,
  mouths, marks and make-up are shapes worked out in head units, as the old
  painted face was, but drawn when a look is made: `MobModels._paintFace`
  shades every texel of the skull that faces forward, from
  `model.faceTexels()` (where each texel is in the skull's patch, four points
  across it, worked out once while loading). So every part can be moved, sized
  and tilted by the sliders, in any colour, and there is no texture file a
  face. An eye is a parametric white (an oval or an almond, its corner lifted),
  an iris, a pupil (round, a slit, a star, a heart, a glow), highlights, a lid
  line, lashes, a liner's wing; a few are not eyes of that kind at all (a dot,
  a button, a happy arc, closed, a wink). Plain skin (forehead, cheeks, chin)
  is shaded once a texel, and only near an edge four times (`faceBusy`): a
  face costs 10–30 ms to draw. The skull is 24 texels to a px for it. The
  Character screen draws each choice's picture with the same functions
  (`drawPart`). **The sizes reach far**, as a Mii's: a size slider goes by
  powers (`sized`), the eyes and the mouth from 0.59 to 1.68 of the size
  drawn, the nose 0.62–1.62, brows and ears 0.66–1.52; bigger eyes sit a little
  further apart and the brows a little higher over them, and a nose grows
  about its middle, so the extremes still clear each other.
- **Expressions** (`EXPRESSIONS`, `EXPR`): as it is, a blink (shut asleep and
  dead too), happy, angry, hurt, surprised, talking. Each is the look's own
  face changed (`expression`): a blink is the eye itself drawn shut —
  `drawShut`: its lids meeting along its own width, lift and height, lined,
  its lashes turned down and its liner kept, the crease above — not a lid laid
  over it (there are no eyelid shapes any more); a wince is screwed shut (> <)
  with teeth gritted; anger lowers the upper lids at the inner corners and the
  brows, drawn together, inner ends lowest, and turns the mouth down; surprise
  opens the eyes wider with smaller irises, raises the brows and makes an O;
  a smile pushes the lower lids up and curves the mouth further; talk opens
  it. **Each is drawn once a look**, into a copy of the face's part of its
  texture (`_drawExpressions`: the skin as it was under the face, the face in
  that expression only where it changes it — `expressionBoxes` — and the
  layers after the skin, stubble and the hair over the brow, again over it),
  a few milliseconds of each frame (`LOOK_BUDGET_MS`) until they are done,
  and sent with one upload; none shows until then. **Which one shows is the
  pose's** (`pose.face`, set by the animator), written into each vertex
  (`face`, beside position and colour) and read by the shader, which takes the
  face from that copy where the face is (`uFaceRect`, `uFaceShift` in
  `MAP_FRAGMENT`, the gradients of the coordinates as they were, so the edge of
  the copy is seamless): changing face uploads nothing.
- **Dyed layers.** Everything that comes in colours — skin, hair, cloth,
  leather, frames — is painted once, in grey, and dyed when a look is first
  drawn: `layers` gives `{ name, tint }` for such a layer, and
  `MobModels._compose` multiplies it by the colour (`_blendLayer`). A look is put
  together in a plain array of pixels and sent as a `DataTexture`: on canvases,
  with a composite operation or three a dyed layer and a read back for the face,
  it took 100–200 ms a look at this size, and now its layers take 10–20 (and
  its face 25–60, in a headless browser on the laptop). Each layer's pixels are
  read out of its image once and kept while there is room (`PIXEL_BUDGET`, 48 MB).
  **A mob of the world gets its look over several frames** (`create(…, { defer:
  true })`, which `EntityManager._spawnMob` asks for): the instance comes back
  at once with nothing to draw (`pending`, its mesh hidden, `st` null — `pose`
  and `rayHit` do nothing), and jobs make the rest `LOOK_BUDGET_MS` (4 ms) of
  each frame, first come first: its shape a shape at a time
  (`buildStaticSteps`), its texture once its files have come, a layer at a
  time and its face a few hundred texels at a time (`_composeJob`, which every
  wearer of the look waits on: `WAIT` sends a waiting job to the back), then
  its mesh, shown (`_makeLook`), then its expressions. A villager appears a
  second or so after it would have. Made at once, as it was, a new look was a
  quarter of a second of one frame and more (16–37 ms of shape, the rest
  layers and face), and a village coming into view or waking a second or two:
  the game stood still, keys and mouse with it. A look already made comes at
  once. The player's own body, the Character screen, the hands and the menus'
  figures ask for theirs at once (no `defer`). Where something of a garment is not dyed (buttons, a
  belt, the white shirt under a waistcoat, soles and laces, a crown's jewels,
  lenses) a second layer, `…_d`, is drawn over it (`QUIDDLE_DETAIL` says
  which have one). The stack, bottom first: the skin (its `face` drawn on it
  there), the bottom (overalls go over the top instead), the top, gloves, a
  coat, shoes, what is at the neck and on the back, a beard, a moustache, the
  hair's mass and its pieces, a hat, glasses. 267 files in all
  (`quiddleFiles`). **They are fetched as looks want them** (`lazyLayers`):
  `MobModels.load` starts them all in the background once the animals' are in,
  a look drawn before its layers have come is drawn again when they come, and
  `models.ready(name, look)` says when they have. With colours to choose,
  nearly every Quiddle is a look of its own, so looks nobody wears are let go
  of past 20 of them (`KEEP_LOOKS`, `_trim`: a texture and a geometry each).
- **Choosing one.** What goes with which gender is `QUIDDLE_ONLY` — skirts,
  blouses, a wrap top, long hair and buns, make-up and lipstick, a choker,
  pearls and a crown of flowers for women; beards, moustaches and the shortest
  and thinning heads of hair for men. The world's Quiddles keep to it, to
  colours a village would dye and to things worn that are everyday
  (`randomQuiddleLook`, which `randomVariant` uses); the player's "Surprise
  me" and the Character screen's Shuffle keep to it too (`free`: any colour,
  any face, anything worn that goes with the gender — a Shuffle keeps the
  player's gender, `fixed`). Choosing for themselves a player is free of it.
- **Dressed for where they live** (the user, 2026-12-02). A new Quiddle of the
  world is dressed for the country it comes into the world in
  (`randomQuiddleLook(…, place)`; EntityManager's `placeOf`, which world.js
  answers from the climate: biome, temperature, humidity): `PLACE_DRESS` says
  which kind of country each biome is — cold, cool, hot, tropical, wet, shore,
  work — and `DRESS` what is worn there (tops, coats and how likely, bottoms by
  gender, shoes, gloves, hats, neckwear, glasses, and the dyes), still keeping
  to `QUIDDLE_ONLY`. A biome not named goes by its climate; temperate country
  wears anything. A look already made (a saved villager) keeps its clothes.
- **Looks saved before.** A look of an older version is put in the choices
  there are now wherever a look is taken in (`model.upgrade` =
  `upgradeQuiddleLook`, in `MobModels.create` and `PlayerModel.cleanSkin`):
  from before the remake (an `outfit`, no `top`), each old outfit as the top,
  bottom and shoes it was, the straw hat and the beard as a hat and a beard;
  from before the full editor (`eyes`, the eye colour, and no `eyeColor`),
  the eye colour where it is now, brows the colour of the hair, and a beard
  that was a moustache (or a moustache and a beard) as the moustache and beard
  they are now. A player keeps a recognisable self, and a saved villager too.
- **Builds.** A look's `model.build(variant)` (`quiddleBuild`, in
  `QuiddleModel.js`) turns it into a shape: the one model with its vertices
  moved, and a scale. The body: the trunk widened by height — shoulders, waist
  and hips each by their own amount (where a man and a woman differ) — limbs
  thickened about their own middles and moved out to stay beside it; what is
  worn standing off it by its `CUT` (a top, a coat over it to its hem, the
  trousers, a boot's leg, gloves; mittens draw the fingers together); what is
  worn on the back moved back with it. The head (`reshape`, in head units): its
  `faceShape` (`FACE_SHAPES`: wider or narrower at the crown, cheekbones, jaw
  and chin, a longer face, a chin forward, fuller cheeks), its nose
  (`NOSES`: wider, prouder, longer, a hook, a tip turned up, and the sliders'
  size and height, seated on the face where it lands), its ears (`EARS`:
  pointed like an elf's, standing out, a long lobe), a moustache to where the mouth is, glasses to the eyes' height —
  each vertex's normal turned with it (the reshaping's own slopes:
  `turn`) — then every part on the head grown about the top of the neck. Its
  hair is the style's own (below). `MobModels` hands `point` each vertex's
  texel and normal (`buildStatic`) and builds the geometry once a build (the
  `key` names everything that changes a shape), and hands `poseMatrices` the
  bones' moved pivots. The middle `build`, `height` and `head` are the model
  as it is drawn; arms and legs are drawn at their leanest. A woman is 3%
  shorter.
- **Stale textures say so.** The painter writes `layout.json` beside the
  textures (`layoutKey`: where every patch is), and `MobModels.load` warns in
  the console when a model's layout no longer matches — "run npm run mobtex" —
  instead of the mob simply looking scrambled. Changing `QUIDDLE_HEAD` is such
  a change.

  **The head** (`SKULL`, rows from the crown to the chin): a big round
  cranium, widest at the temples and nearly as deep as the head is tall; a face
  gently curved across, its forehead leaning back; a jaw that narrows from the
  cheekbones to a rounded chin and rises behind toward the ear. What a slice
  cannot say is `skullSculpt(x, y, z)`, in head units: a brow over the eyes,
  the bridge of the nose set in under it, cheekbones, the mouth a little
  forward, a groove under the lower lip, the chin, the temples a little hollow.
  `onSkull` and `faceAt` include it, so whatever is laid on the face (lids,
  nose, beard) lies on the face as it is drawn. (It was a rounded box with a
  flat front, the reference's, which looked like a bucket from the front and a
  brick from the side.) On it a nose — a bridge, a rounded tip, wings set back
  from it by a soft groove — and ears: a shell leaning back a little, and round
  its edge a rim (`earRim`) that curls from above the opening over the top and
  down the back to a soft lobe. A neck broad at its foot runs up behind into the back of the skull.
  Hair stands at least `HAIR_CLEAR` off the skull: closer, the skull showed
  between the hair's flatter facets in a row of dashes along the hairline.

  **Hair** is made of shapes laid on the skull, and ends on a hairline of its
  own. Every piece of it is placed on the skull's table (`onSkull(phi, y, k)`:
  `phi` round the head from the middle of the face, `y` its height, in head
  units), so it follows the head. Where each style begins is said once, in
  `HAIRLINE` (rows `[phi, y]` from the forehead to the nape), and the painter
  reads it through `hairlineAt` and `skullPhi`. A style (`HAIR_STYLES`) is
  - a **mass** (`hairShell(style)`; its shape is `HAIR_MASS` → `massAt`): the
    scalp covered, `vol` off the skull above the ears, the crown lifted
    (`lift`), fuller at the front of the top (`quiff`); long hair and a bob
    `hang` straight down past the ears. Toward its hairline it comes down to
    lie on the skull, so the cut leaves no ledge. The grooves between its locks
    are sculpted in (`hairClump`: `clumps` round the head, `groove` deep) —
    or, for curly hair, bumps all over (`curls`) — and the painter lays its
    strands on the same locks and cuts its edge along the line. **There is
    one mass on the model, for every style** (`hairMass`, laid out as the
    `canon` mass): every style's own is made once, on a model that is never
    drawn (`ghosts`), with as many rows as any other, and a look's build puts
    each vertex of the one mass where the same place of its style's mass is,
    row for row, with that place's normal (`hairMassPoint`). The painter asks
    the same of each texel, so each mass is a layer of its own
    (`quiddle_mass_<style>`, and the flatter ones under a hat) on the one patch
    of texels — thirty styles at the cost of one;
  - and **pieces of its own** (`lock`, `sweep`, on `lock` / `tail`): short
    hair's quiff, long hair's curtains (out from under the mass at the temple,
    past the ear, over the front of the shoulders, turned to face forward) and
    its length down the back, a bun, a ponytail with its tie, a bob's fringe,
    a spiky head's points, a mohawk's crest, pigtails, a braid, space buns, a
    top knot, locs, a bowl cut's and bangs' fringes (`quiddle_hair_<n>`). What
    swings hangs from `hairBack` — the one part name the animator knows: long
    hair's length, a mullet's, the ponytail, pigtails and a braid.
  - **Spikes and tufts** are `spike`s: a cone from a root sunk in the mass,
    straight out from the middle of the head, leaned up, back or round it.
    Spiky hair is nineteen of them, big and close enough that their roots
    overlap, over a thin mass (it was a few small horns on an ordinary
    haircut). A mohawk is a crest of ten blades down the middle — thin across
    the head, broad along it to near their tips, so they run together into one
    jagged fin, nearly upright — on a ridge that joins them, the sides shaved
    (it was a rolled ridge). Messy hair is fourteen narrow `sweep`s from the
    crown every which way, their ends flicked up off the head.
  - **Long hair's length comes out of its mass with no ledge**
    (`backSheet`, a sheet a style: long and bangs, wavy, long curls, the
    mullet). As far down as the mass goes the sheet *is* the mass, rings of
    the same shape a hair inside it; below that it falls over the back of the
    neck and the shoulders. Its front, which would be over the face and through
    the neck, is painted clear (`BACK_CLEAR`), and behind, a hanging mass's
    edge has no tips (they were a row of notches across the join). It was a
    separate slab that started inside the mass and stood out behind it: a step
    across the back of every long head of hair.
  - Wavy hair has **waves** (`waves`: ripples across the mass and the sheet
    alike, lighter on their crests — it was painted in a check); long curls
    **ringlets** (bumps in rows down the sheet, painted to match — they were
    diagonal stripes); cornrows are rows counted by the angle round the head
    from its top (by x, a row at the side was a dark patch the size of an
    ear). **An afro** comes down over the ears to the lobe and curls under to
    meet the head all the way round (`laid` 1, within `lay`); it stopped
    above the ears in a brim, and seemed to float.

  **Under a hat** a style's mass is a flatter one (`underHat`, `longHat`,
  `bobHat`, `mulletHat`, each with a line of its own that shows only below
  the hat), so nothing comes through the hat; what hangs below it is kept
  (curtains, the back, a ponytail, braids, locs, a flatter fringe). Every hat
  flattens hair (`COVERING_HATS`). The hats — 23, from a straw hat to a
  wizard's, a crown, a horned helmet and a cat's ears — are shapes snug over
  the skull (`snug`, over the fullest hair worn under a hat); a brim or a
  collar whose outline turns back up is a loft a run that only falls or only
  rises (`levels`: one cut in level slices that went back up faces in there).
  The painter (`tools/quiddle_textures.mjs`) paints each mass's layer where its
  style puts each texel (`MASS_OF`: a mohawk's and cornrows' sides are the buzz
  cut's mass, locs are drawn back), and each style's pieces by **part**
  (`PIECES`). **No scalp shows above a hairline**: above its style's line the
  skull is painted in the hair's deep tone, in the mass's layer. A close-cut
  head has a stubble besides, on the skull just below the line. Beards (a full
  one, boxed, a goatee, a chin strap, mutton chops, long, forked) and
  moustaches (classic, handlebar, walrus, pencil, horseshoe, chevron, Fu
  Manchu, curled) are shapes along the jaw and across the lip; stubble and a
  soul patch are paint.

  **Hands and feet.** A palm turned to the thigh, its knuckles lighter on the
  back; four fingers of their own (the middle one longest, the little one
  shortest), a little curled, each with a nail and its joints creased across
  the back, closing together from the knuckles; and a thumb forward of them.
  (The reference's were mittens.) A knee has a kneecap (sculpted), and a crease
  behind it. A shoe is rounded, with
  a flat tread, a heel and a toe that turns up a little off the ground (which
  also keeps it out of the ground as the foot rolls onto it: `ball` in
  `MobAnim.js`). The skin layer paints it as a bare foot with toes, for
  sandals; boots and shoes paint over it, their soles and laces undyed.

  **The cut of the cloth.** `CUT` (`MobModelDefs.js`) says how far each
  garment stands off the body — a top round the trunk and over its sleeves (to
  where they end: a T-shirt's at the upper arm; a blouse's full at the
  shoulder), trousers down the legs (shorts to above the knee), a boot's leg
  wider than what is tucked into it, with a rim. `quiddleBuild` does it by
  moving the build's vertices, so it costs no vertex; the build's `key`
  carries the top, the bottom and the shoes. **A garment's edges are shapes**:
  rings that stand proud of what they go round, shown only with their garment
  (`band` round the trunk, `cuff`, `turnup`) — the tunic's belt, a skirt's
  waistband, a jumper's ribbed hem, roll collar and cuffs, a shirt's collar,
  the turn-ups of overalls — and the skirts themselves: the tunic's to mid
  thigh (over any skirt), a skirt to below the knee, a long one to the calf,
  each side going with the leg under it. Trousers sit on the hips, and a shirt
  or a blouse is tucked into them there — through a belt (`trouserBelt`,
  shown only then); a T-shirt and a jumper hang over. **What is sewn is
  painted**: seams down the sides and the legs, hems and cuffs stitched, a
  T-shirt's ribbed neck, a shirt's placket, pocket and yoke, a jumper knitted
  in rows of V's, a waistcoat's pockets and its smoother back with a strap and
  buckle, a tunic laced across its slit, a blouse's frilled neck and gathered
  sleeves, trousers' belt loops, fly, front and seat pockets and the creases
  behind the knee, a skirt's pleats, overalls' rivets and stitching, a toe cap,
  a heel seam and a stitched welt on a shoe, eyelets on a boot, a buckle on a
  sandal. The body is painted 16 texels to a px, so a stitch is a few texels
  long and a seam two or three wide: sharp up close and in the Character
  screen, and gone smoothly into the smaller levels across a field.
- **One mesh, one draw call per mob.** The shapes of a model share one
  geometry; each frame `poseMatrices` turns the pose into a matrix per bone and
  `MobModels.pose` writes every vertex's posed position on the CPU — 800 to
  4,200 vertices a mob (a fish 240; a Quiddle 2,950 to 4,170 by what it wears,
  3,450 for a villager on average — the test holds the heaviest look to
  4,200), about one in seven of them mixed between two bones; 18–20 µs an
  animal on a 15 W laptop CPU, animation included. A villager costs about 2.6
  times a cow (190–255 µs against 73, both timed in the same headless browser,
  which runs slower than the game: the shipped 0.2.0 Quiddle, 1,544 vertices,
  took 87 there) — the head (636 vertices), the fingers (328) and the hips are
  where the detail went. That is far cheaper
  than a draw call per part, needs no skinning variant of any shader, and the
  shadow pass draws the animated shape with its ordinary depth material.
  Instance geometries are pooled per model. A part's `rot` is only how its
  shapes were laid out: it is baked into the geometry, so at rest every bone's
  matrix is the identity — which is what lets a vertex follow two.
- **The mobs of the world are posed by the GPU** (`create(…, { gpu: true })`,
  which `EntityManager._spawnMob` asks for; 2026-11-29). The CPU works out
  only `poseMatrices` and puts its numbers, as they are, in a small float
  texture of the mob's own — three texels a bone, a row of its matrix each
  (`GPU_POSE_PARS` in `MobAnim.js`) — and the vertex shader poses every
  vertex from them, its bone or two by their shares, and shades it as `pose`
  would have (`GPU_POSE_VERTEX`). A frame's upload is that texture (7 KB for
  a villager's 148 bones) instead of every vertex (112 KB), and every mob of
  one look shares one set of vertices (`_gpuGeometryFor`: the rest
  positions, normals, bones and shares, made once a look; each mob's geometry
  is only its bounds). Each mob has a material of its own — the look's
  texture, and uniforms for its light, tint, glow, expression and size
  (`_gpuPoseOf`). The shadow pass's depth shader poses it the same way: the
  mob's `onBeforeRender` sets `uSkin` and its bones for its draw, and
  `onAfterRender` sets `uSkin` back. A ray at it (`rayHit`) works its
  vertices out on the CPU from the same matrices (`_gpuPositions`) — only for
  a mob the ray comes near. The player's own body, the other players, the
  Character screen, the menus and the hands are posed on the CPU as before
  (they want `inst.after`, `inst.runs`, or a buffer to read). Drawn both
  ways in one moment the two are the same to within 3 of 765 in any pixel
  (`window.__wwPoseCheck()`); `window.__wwGpuPose(false)` spawns mobs posed
  on the CPU, to compare. Posing went from 3–6% of the main thread among
  mobs to under 1%.
- **Posed only where it can be seen** (`EntityManager.seen`, `_mobSeen` in
  `world.js`). A mob out of view still thinks, moves and keeps its stride, so
  it steps back into view mid-stride, but its vertices are not worked out —
  which is most of what a mob costs. "In view" is the sphere round it against
  the last frame's view frustum, two blocks wider (mobs are updated before the
  camera is), and wider again by the length of its shadow while shadows are
  on: a mob behind the player whose shadow falls in front is still posed.
  In the benchmark's scene — twenty mobs round a camera looking at the
  horizon — two are posed with shadows off, and from two to fourteen with
  them on, as the mobs wander.
- **… and far off, less often** (`POSE_NEAR` 24, `POSE_MID` 48 blocks from
  the player): every frame nearer than 24 blocks, at most `POSE_MID_HZ` (30)
  times a second out to 48 and `POSE_FAR_HZ` (20) beyond — a limb's motion
  is a pixel or two there. Its place and the way it faces still change every
  frame (they are its mesh's, not its pose's). A mob under the crosshair,
  just struck or dying is posed every frame wherever it is.
- **Veiled as the ground is** (the user, 2026-12-02: fog and clouds did not
  touch the mobs, "which makes them way too easy to find"). Every mob material
  (and so the other players' bodies) has Three.js's fog taken off and the
  chunk shaders' own in its place (`_withFog`, `FOG_GLSL`, on the world's
  uniform objects: `setFog(chunkUniforms)` from world.js as a world loads):
  the render-distance fog by the same rounded-square distance, the weather's
  fog and haze, the cloud between the camera and it (`cloudVeil`), and the
  water when the camera is in it (`underFog`). Worked in display values
  (converted round it when Eye Adaptation draws linear). Without `setFog`
  (the Character screen, the menus) it does nothing (`uMobFog`).
- **Light is baked into the vertex colours** in the same pass: each vertex is
  shaded by the sun or moon from its own normal (`EntityManager.lightDir`, set
  from the atmosphere each frame) and scaled by the light where the mob stands
  (`lightAt`: sky, time of day, torches). The material is an unlit
  `MeshBasicMaterial`, shared by every mob wearing the same texture (a
  GPU-posed mob's is its own, and its shader does the shading). Vertex
  colours multiply in linear light and the terrain shader multiplies display
  values, hence `GAMMA` in `MobModels.js`.
- **Animation** (`MobAnim.js`) is procedural: a function per model
  (`ANIMATORS`) writes turns, shifts and scales for its bones from an **anim
  state** (`makeAnimState`) that `EntityManager._animate` fills in each frame —
  `phase` (the stride), `move`, `run` (0 walking … 1 at full speed), `lookYaw`
  / `lookPitch`, `air`, `swim`, `graze`, `attack`, `panic`, `hurt`, and a
  `seed` so a herd is not in step. A turn is `Ry · Rx · Rz` about the model's
  axes; a positive x turn swings what hangs below a pivot backward and tips
  what is in front of it down.
  - **Legs are placed, not swung.** A gait says where each foot is through a
    stride (`footCycle`): down for a `duty` of it and going back under the body
    at exactly the speed the mob goes forward, then lifted and carried ahead.
    `makeLeg` tabulates how long a leg is for each amount of fold — its joints
    fold together, each its own way (a knee back, a hock forward) — and
    `placeLeg` looks that up and turns the hip, so knees and hocks bend as far
    as the step needs. A foot that is down therefore **does not slide**: the
    test holds it to a fiftieth of a pixel a step. `GAITS` gives each model's
    stride in blocks at a walk and at a run, and the entity manager advances
    `phase` by distance over that.
  - Cow, pig and sheep **walk** (each foot in turn, three down most of the
    time) and **trot** when they flee (diagonal pairs); the neck and head look
    about, reach the ground to graze (`feedAngles`), the jaw chews, ears flick,
    a swish runs down the tail. A hen holds her head still while her body
    catches it up, then darts it forward. A fish swims with a wave down four
    bones. A Quiddle lands on the heel, rolls onto the ball of the foot and
    pushes off it; the pelvis sinks as the weight changes legs, a hip swings
    forward with each step, the shoulders turn against the hips, the arms swing
    against the legs with elbows that bend; running leans into it and leaves
    the ground. Their faces change (`pose.face`): a blink every few seconds, a
    wince when hit, a scowl in a fight (`angry`), wide eyes running for their
    lives, now and then a smile standing about, shut asleep or dead, and a
    player's mouth working for a moment after they say something in the chat
    (`PlayerModel.say`, `anim.talk`). They look at the player, draw an arm back and throw a blow; a dying mob keels over
    (`inst.death`) and lies a moment before it is removed.
- **The player is a Quiddle** — the same model, in the look the player chose
  (see *The player's body and the view*).

Adding a mob: a builder function in `MobModelDefs.js` (bones, then the lofts
over them — the others show the conventions: stations as `[x, y, z, half
width, up, down, { sq, bone }]`, a leg's joints named for the real ones), an
entry in `MODELS`, an animator in `MobAnim.js` (a four-legged animal needs
only its numbers for `quadruped`), a painter in the texture tool, `npm run
mobtex`, then `npm run mobshots` to look at it from every side, in clay and
painted, through a stride and in every pose before trying it in the game.

### Navigation and behaviour (`engine/MobNav.js`, `engine/MobAI.js`)

`MobNav` reads the world as columns of cells. A mob stands in a cell (solid
under it, room for its body) and can walk to any of the eight around it if the
ground there is level, **one block up** (a jump: it needs the headroom) or **no
more than `maxDrop` down**; never through a wall, under a ceiling too low for
it (`body.clear` cells), or across the corner of a wall or pit (a diagonal
needs both its sides open at the same height). Water is a cell it can be in at
a heavy cost, so land mobs go round a pond but one that falls in can find the
way out. `findPath` is A* over that, capped at 420 expanded cells (a few
tenths of a millisecond); past the cap, or with no way through, it returns the
path to the nearest cell it reached. At most two searches run per frame across
all mobs (`MobAI._budget`); a mob that is refused asks again next frame.

`MobAI` is a state machine — IDLE (stands, looks at the player, grazes),
WANDER, FLEE, ATTACK — and **every move is along a path**, so wandering,
running away and chasing all avoid pits and walls the same way. Following a
path, a mob jumps as it reaches a ledge (blocky worlds) or when something
actually stops it (smooth worlds, where a rise is a slope it walks up), and
gives a path up after two hops have not freed it. Under all of it sits one
rule in the physics step: **a mob on the ground never walks off an edge deeper
than `maxDrop`**, whatever is driving it — that is what holds when a path goes
stale (the block it was routed over is gone).

The body: gravity, collision against the rendered shape in smooth worlds,
`STEP_HEIGHT` up slopes and `SNAP_DOWN` to stay on them going down (as the
player has). **In water a land mob swims as the player does** (the user,
2026-12-04: "Make mob swim mechanics similar to the Player's"; MobAI's
`_physics`, on PlayerPhysics' own exported water constants): the same drag
and sinking, making for the surface, held there by the same spring with
`swimLine` of its height under the water (an entity's own: a Quiddle's 0.845,
the eyes at the waterline as the player's are; a hen's 0.45; else 0.75),
bobbing as the player bobs, and out at a bank by the player's leap or by
climbing out swimming into it. A mob whose chunk has unloaded waits where it
is. Fish are the other kind of body: weightless in water, steering in three
dimensions to points they can swim straight to, kept under the surface,
flopping when stranded.

- **A fall hurts it** (`MobAI._landed` → `mob.fallHurt` → `EntityManager._fallHurt`):
  landing from higher than its own deepest drop (`maxDrop`) and half a block
  more, a point of health for every block past that — so a pig dies of a fall
  of about fourteen, a cow of twenty-four. It may die of it, and drops what
  it would; nothing runs from it. Not into water, and not a kind that says
  `"fallDamage": false`.
- **It is pushed** by the bodies it stands in (`EntityManager._push`: the
  other mobs, this game's player and the others it knows of; `mob.pushX` /
  `pushZ`, a velocity on top of its walking one for one step). Faster the
  further in (`PUSH_RATE` 6 m/s a block, `PUSH_MOST` 3), and the lighter
  one — by its box, width² × height — the more: a hen gives way to a cow, a
  cow hardly to a hen. It goes through the same collision, and the rule that
  keeps a mob from walking off an edge it would not take holds for a push
  too. A mob another game runs is pushed by that game. The player is pushed
  the same way, by their own game (*Player physics*).
- **At rest it is not tested** (`mob.restAt`, `MobAI._quietNear`). A mob
  that has come to a stop (`_drive`: slower than `SETTLE`, 0.02 m/s, is
  stopped — an ease never got there, and a mob standing about at a millionth
  of a block a second was tested against the world every frame) on dry
  ground, with nothing pushing it, keeps its place without a collision test
  until something changes in its chunk or the eight round it
  (`WorldState.changeSeq` and `changeLog`; a log gone round since says
  nothing, and it is tested again). Most mobs stand about most of the time.
  A world without the count (the tests' plain functions) never rests.

`test/mobai.test.mjs` runs all of this in worlds made of plain functions — round
a pit, up a staircase of ledges, not over a cliff, round a pond and out of one,
headroom, corner cutting, three minutes of wandering on a plateau with a sheer
drop all round, fleeing beside a pit, a Quiddle pathing round a wall to strike,
a fish staying in its pool — and checks the models: patches keep clear of one
another in the atlas, bones are ordered and at rest in the rest pose; every
triangle faces out and every vertex stands exactly where the painter is told
its texel is; and through a stride, at a walk and at a run, a foot that is
down stays where it was put, every foot takes its turn off the ground, and at
a walk something is always on it.

Test hooks: `__wwSpawnMob(type, x, y, z)`, `__wwMobs()` (what each is doing),
`__wwHitMob(x, y, z, damage)`.

### Mobs and the player's hand (`world.js`)

- **A mob is met where its body is** (`getClosestMobInRay` →
  `MobModels.rayHit`). The ray is taken into the mob's own space — its place
  off, turned back by the way it faces — and tried against its skin as it is
  posed, triangle by triangle (a sphere round it first: most mobs are nowhere
  near the ray). So what can be struck is what can be seen, whichever way the
  mob is turned: a ray goes between a cow's legs and over its back. (It was a
  box as wide as the mob is across, square to the world and never turned: a
  cow side on was struck through the air before its nose and missed at its
  rump.) An entity with no model is the two boxes it is drawn as, turned with
  it. A mob out of sight is not posed, and is met as it last was.
- **A mob is struck only in plain sight.** The mob under the crosshair is
  the first the look meets — if nothing stands between
  (`_clearSight`: the line from the eyes, against the ground as it is drawn,
  so a mob on a smooth slope is not hidden by the voxel in front of it). A
  swing at the air catches the nearest mob the player can see (`_seesMob`).
  An arrow stops in the first mob on its way, or in the first block. (The ray
  to a mob used to take no notice of blocks: they were struck through walls.)
  The blow lands on that mob (`EntityManager.hitMob`), not on whichever
  stands nearest it.
- **Then a moment's pause** (`STRIKE_HOLD`, 0.4 s) before a block can be
  mined: with the button still down, the block behind a mob that had just
  fallen was being broken before the player had let go.
- **A block is not put down where somebody stands** (`_someoneIn`): this
  player, another, or a mob, by their boxes — and for a mob by its body, which
  is longer than the box it collides with (`length`, the way it faces:
  `_bodyInVoxel`; a cow's box is 0.9 square and a block could be put through
  its shoulders). (Only this player was looked
  for, and only their middle.) Torches, lanterns and water fill no space and
  may go anywhere.

---

### Mobs that are left behind (`EntityManager`: *Mobs that are left behind*)

A mob the players have all walked away from is not done away with. It goes to
sleep where it stands — one line of what it is, `[type, x, y, z, yaw, health,
look]`, kept by the chunk it is in — and wakes, the same animal with the same
look and the same wounds, when a player comes back. (They used to be deleted
`DESPAWN_RADIUS` (80) blocks from the player, and all of them on the way out
of the world: every visit to a place met new animals.)

- **Asleep** at more than `DESPAWN_RADIUS` from the game's own player (and no
  other player nearer, who would be handed it instead); **awake** again within
  `WAKE_RADIUS` (70) of a player, on land that is loaded. So no more mobs are
  up and about than before, and the cap on spawning counts them as it did.
  Looked at twice a second, eleven chunks square round each player.
- **Kept with the world** by its owner's game (`keeper`): `serialize()` is
  every mob asleep and every mob up, sent with each save and on the way out
  (`_saveMobs` → `mobs.json`, `GET` / `PUT /api/worlds/:id/mobs`); a world
  opened again has them all asleep (`loadAsleep`), to wake as the player
  comes to them. Up to 20,000. It is one of the files of an exported world.
- **With other players** the owner's game keeps them all. A mob a guest has
  left behind is sent there (`onSleep` → `mobsleep` → `store`), and the
  owner's game wakes the ones near any player: its own it wakes itself,
  another's it hands to that player's game (`onGive`), which is the game with
  that land loaded. A player who leaves the world leaves their mobs asleep in
  the owner's game.
- A mob that falls out of the world, or dies, is gone. What it was doing is
  not kept: it wakes idle.
- **Its look is kept whole.** The server keeps up to 64 choices of a look
  (`MAX_LOOK_KEYS`, the network's cap too); until 2026-11-27 it kept 24, and
  a Quiddle has 54 — so every villager came back with the rest (mouth, ears,
  hair, beard, everything worn and its colours) at its first choice. A look
  kept short, or from before a choice existed, is mended when it is taken in
  (`fullLook`, in `store` and `_spawnMob`): what is missing is chosen afresh
  as for a new mob of its gender, what was kept stays, and it is saved so.

## The player's body and the view (`src/scripts/PlayerModel.js`, `Hands.js`, `world.js`)

A player is a Quiddle, in the look they chose (their "skin": a choice for each
of `QUIDDLE_LOOKS`, kept with their name — see *Names* and *The Character
screen*). `PlayerModel` is that body for every player there is: yourself, the
other players (*Playing together*), and the figures on the Character screen
and behind the menus. It is told a handful of things each frame — where the
player is, which way they look, how fast they move, whether they are on the
ground, in water, striking, hurt, dead — and the Quiddle's own animator does
the rest (the stride follows the ground covered, so feet that are down stay
down). The head follows the look at once; the body comes round after it when
the player moves, or has looked further to the side than a neck goes (`NECK`).
It crouches (the pelvis down and the trunk leaning in; the feet stay placed,
so the knees bend: `crouch` in the animator), sits (thighs along the seat,
hands on them) and lies on its back in bed (the mesh laid down, eyes shut),
and the others see all three (`SNEAK`, `SIT`, `LIE` in `packState`, with the
way the body faces).

**The view** (`_camMode`; V or F5, or a controller's right stick pressed in):

| Mode | The camera |
|---|---|
| 0 | The player's own eyes. The body is not drawn, but casts its shadow (it is on the shadow layer only; with shadows off it is not even posed); its hands are put away for now (below) |
| 1 | Over the right shoulder, from `CAM_BACK` (4.2) blocks behind |
| 2 | From in front, looking back at the player |

- **What the player does is the same in all three.** Blocks are aimed at,
  mined and placed from the eyes, along the look, as they always were. In the
  shoulder view the camera is half a block to one side of that line, so it is
  turned to look at the very point the eyes are aimed at (`_aimDist` along the
  look: the block or mob targeted, eased) — and the crosshair lies on the
  block that will be hit.
- **The camera does not go through the ground** (`_clearAlong`): the line from
  the head out to where it would sit is walked, with room either side and
  above and below (`CAM_ROOM` — a wall it only just missed filled half the
  screen), and it stops short of the first thing in the way. It comes in at
  once and goes back out slowly. Nearer the head than `CAM_HEAD` the body is
  not drawn. Leaves and glass do not stop it.
- The arm swings (`_swingArm`) when the player mines, places or strikes.
- What is held is not shown yet (see *Known Limitations*).

**The hands** (`Hands.js`) **are put away for now** (`SHOW_HANDS` in
`world.js` is false: they did not look right, and nothing is made of them).
What follows is what they are when it is turned on. In first person the
player's own hands are at
the bottom left and right of the screen. They are the body: a second copy of
the Quiddle in the player's look, of which only the triangles whose vertices
all follow an arm's bones are drawn — and only their vertices posed
(`inst.runs`) — held out in front
(`inst.after`, a pose on top of the animator's: `MobModels.pose`), and drawn
over the world with a camera of their own (`HOLD`: its place in the model,
and how the arms are held; a fixed field of view, so they do not change with
the player's, nor swim when the bow zooms) after the depth is cleared. They
bob with each stride, sway at rest, and the right one swings when the player
mines, strikes or puts something down. Lit by the light where the player
stands. Not drawn lying in bed, nor in a screenshot.

### Sitting and lying down (`world.js`: *Sitting, and lying down*)

A chair, a stool or a sofa (`use: { sit }`, its model's `seat`) is sat in and
a bed (`sleep`, `lie`) lain in, for real: the player is put there and stays
(`_rest`), whatever the movement keys say, until they get up — Shift or jump
(the keys that were down when they sat count once they have come up) — or
what they are on goes. A chair is sat in facing the way it faces; a bed is
lain in on the back, head to the pillow, looking up. They can look about; the
eyes are where the body puts them (`_rest.eye`). Lying, nothing is mined or
put down. Getting up stands them beside it, on the floor it stands on — in
front of a chair first, at the side of a bed — or on top of it with no room
round it (`_getUp`). Lying down the screen dims (`ww_drowsy`). Death, a
teleport and a command's `/tp` get them up first.

- **A bed is slept in at any hour**: there is no "only at night". What sleep
  does — the clock cut forward, the world brought up to it, energy, health
  and hunger — is under *Beds* in *What the world does by itself*.
- **A seat rests whoever sits in it**, in Survival (`_restRegen`, a second):
  a chair or a stool `CHAIR_ENERGY` (0.05) energy; a sofa `SOFA_ENERGY`
  (0.1), and `SOFA_HEAL` (0.6) health for the first `SOFA_HEAL_TIME` (8)
  seconds of sitting in it — 4.8 health, given again only by getting up and
  sitting down again.

---

## Sound (`src/scripts/Sound.js`, `GameSounds.js`, `tools/gen_sounds.mjs`)

**The files** are in `data/sounds/` — `blocks/`, `entities/`, `ambiant/`,
`ui/`, `music/` — and are found through the data manifest (`sounds`: every
audio file one folder deep). A sound is asked for by name: its file's name
without the folder, the number and the extension (`grass_step`). Files that
differ only in that number are takes of one sound; one is picked each time
(never the same twice running), a little higher or lower. **A name with no
file is silence**, so a pack may leave any out, and any file can be replaced
by a file of the same name.

| Sounds | Names |
|---|---|
| A block's, by its family | `<family>_step`, `_hit` (a knock while mining), `_break`, `_place` — families `grass dirt stone sand gravel wood snow leaves glass`, from the block's `"sound"` or guessed from its name (`blockSoundFamily`) |
| Opening and shutting | `door_open`, `door_close`, `gate_open`, `gate_close` — a block's `use.sound` (`door`, `gate`) and which way it goes (`_toggleSound` in `world.js`). A thing that toggles with none of its own (a curtain, a painting) or whose file is missing makes its family's `_place`, lower opening and higher shutting. A door is a latch and a creak of its hinges; shut, the slab of it against the frame and the latch catching. A gate is lighter and higher |
| Water | `water_splash` (falling in), `water_swim` (a stroke on the surface), `water_stroke` (a stroke under it: a slow, dull pull and a few bubbles) |
| Mobs | `<type>_idle`, `<type>_hurt` (cow, pig, sheep, chicken, quiddle); a Quiddle woman `quiddle_f_idle`, `quiddle_f_hurt` (`EntityManager._voice`, by its look's `sex`; where a pack has none, the man's); their feet: `hoof_step`, `trotter_step`, `chicken_step` |
| The player | `player_hurt` (a woman's look: `player_f_hurt`), `fall`, `land_crunch`, `eat`, `pickup`, `swing`, `punch`, `bow_draw`, `bow_shoot`, `arrow_hit` |
| Things in the world | `fire` (a loop, near flames), `fuse` (a bomb lit, in every game), `explosion`, `flint_strike`, `bucket_fill`, `bucket_empty`, `sizzle` (meat cooked over a campfire), `chest_open`, `chest_close`, `plate_place` (food put on a plate, or taken off). Each was silent or borrowed another's sound; where a pack lacks it, the borrowed one is played (`_playOr` in world.js) |
| Ambience (loops) | `birds` (day, in the open, dry), `crickets` (night), `cave` (no sky light), `water` (waves: a large body of water within 68 blocks — below), `underwater`, `stream` and `waterfall` (running water near) |
| The country's (loops, by biome: `BIOME_AMBIENCE` in `GameSounds.js`) | `jungle`, `jungle_night`, `frogs`, `cicadas`, `desert_wind`, `cold_wind`, `pines`, `gulls`, `owls`, `volcanic` |
| Rain (loops, played by `WeatherAudio`) | `rain_light`, `rain_heavy` |
| Thunder | None shipped: it is made per strike. A pack's `thunder_close`, `thunder_mid`, `thunder_far` are played instead, picked by distance |
| Menus | `click` |

**Every sound is made** (`npm run sounds`: `tools/gen_sounds.mjs`), all but
the music. There are no recordings and no credits for them (the user,
2026-12-05: "Remove the sound recordings (and the credits) and just use the
synthesizer. Try to make all the sounds as realistic as possible"); for a
day, 2026-12-04 to 12-05, most were CC0 recordings cut by a script, which is
gone with them. Each is built the way the
thing itself makes it, at 44.1 kHz. A footstep is a heel and then the ball of
the foot, each the dull knock of a weight plus what that ground does — blades
brushing, grit turning, a board knocking, snow creaking. A voice is a larynx
(a pulse train with a real one's jitter and roughness) through resonances
that move as a mouth does. Rain is a soft wash with drops on it — tens of
thousands, each a soft tick of its own colour, none nearer than a few metres.
Deterministic (a seed per name);
Ogg Vorbis when `ffmpeg` is on the PATH, else WAV. The spectrogram of a take
is the quick way to see what a change did.

**The made ones are kept soft**, and the first set was not — it was called harsh and
digital, the birds "right in your ear". What that came from, so that it stays
out:

- **No bare sine** for anything but a whistle or a bubble. Grit, a board, a
  pane of glass are a short breath of noise through what resonates (`ring`,
  `grains`); they were pure tones a few thousandths of a second long, which
  is a blip.
- **Nothing bright and dry.** Every one-shot ends through `finish`: little
  left above 5–6 kHz, and a little air round it. The air is a real decay
  (noise dying away, convolved by FFT — `clap`), where six comb filters used
  to ring like a tin.
- **Quiet.** Peaks are 0.3–0.6 of full scale, where they were 0.5–0.95.
- **The soft grounds are duller and quieter still** (`top`, `level` in
  `GROUND`): grass, sand and snow keep nothing above 2.4–3 kHz and have next
  to no grit — a second complaint, after the first softening, was about those
  three.
- **Weight is noise, a hard thing rings clean.** A foot landing is low noise
  with no note (`body`; a sine there is a drum machine). A board or a rock
  that is knocked does ring, on a few low notes for a few hundredths of a
  second, set going by one clean push (`ring` with `tone`) — struck with
  noise they fuzzed, and wood, stone and dirt "did not sound like the real
  thing". `GROUND`'s comment says what each ground is meant to be.
- **Rain is neither hiss nor crackle.** Filtered noise hissed; drops alone,
  some at the listener's feet, crackled. It is both now: a level wash, and on
  it drops that keep their distance (5–7 m), come in over a thousandth of a
  second and carry little above 4 kHz.
- **Every take of an animal was a different call**, while they were made (`fn(r, kind, take)`): a
  cow's long moo, a low murmur, a call that breaks upward; hurt, a bellow, or
  a snort and a groan. They were one call at three pitches. The game adds its
  own pitch each time one is played (`vary` 9%, and by the animal's size).
- **Birds are far off**: five of them (seven), none singing above 3.5 kHz
  (5.6), each waiting 9–22 seconds between songs (3.5–9), heard mostly as what
  the wood gives back, over leaves moving; the loop is 44 seconds. Crickets
  the same way.
- **Thunder as files was taken out again.** A stroke worked out pulse by
  pulse from a model of the lightning channel replaced the noise-made thunder
  for a while and sounded like a machine rumbling; the noise-made one was
  called realistic, and is back (see *Day Cycle and Weather*).

Nobody has listened to any of this but the player: the tool's author cannot
hear. Judge a change by ear, not by this list.

**The mixer** (`Sound.js`, one `AudioContext` for the game):

```
sfx ─┐
ambience ─┼─ muffle (a low-pass, shut down with the head under water) ─ master ─ out
weather ─┘        (WeatherAudio.js plays into the weather bus)
```

- Volumes are Settings → Audio: Master, Music, Sounds, Ambience, Weather.
- **A browser lets a page make sound only after a click or a key.** Until
  then nothing plays, and the music starts on that first click (the desktop
  app starts it at once). The short sounds are decoded then; ambience and
  rain, tens of megabytes decoded, when first wanted (`sound.buffer(name)`
  hands a decoded loop to a module that plays it itself, as the rain is;
  `wait` plays a one-shot when it has arrived).
- **Positional sounds** are placed by ear, cheaply: quieter with distance,
  panned by where they are from the way the listener faces, nothing beyond
  `reach`.
- **Music** is an `<audio>` element (the track is minutes long): "Adventure
  Awaits" (`MENU_MUSIC`) plays in the menus from the moment the game starts,
  fades out as a world comes up and is there again on the way out.
- **The music makes way for other media** (the user's ask, 2026-11-28: "Have
  the Music always pause when media is playing. Other sounds is alright to
  play normally."; and on 2026-11-29: "much faster with hardly any delay").
  While music is wanted, `Sound._watchMedia` listens to
  `GET /api/media-events` (server-sent events: the server tells the page the
  moment what is playing changes — `EventSource`, which reconnects by
  itself); when anything else is playing on the machine the music fades out
  in `MEDIA_FADE` (0.35 s, timed by the clock, not by timer ticks, which a
  busy page starves) and pauses (`_held`), and once nothing has played for
  `MEDIA_QUIET_MS` (1.5 s: not between two songs) it fades back in over
  `MEDIA_FADE_IN` (1.2 s) where it left off. At the start it waits for the
  first word (`MEDIA_FIRST_MS`, 3 s at most) so as not to start under a video.
  From a video starting to the music gone is about half a second. Only the
  music: every other sound plays as it would. **Settings → Audio → Pause for
  Other Media** (`musicGivesWay`, on) turns it off. (It asked
  `GET /api/media-status` once a second, which is still there, and faded over
  1.2 s: two to three seconds in all.)
  - The server can tell on **Windows** only (`server/mediaWatch.js`): a small
    Windows PowerShell script reads the system's media controls (the Global
    System Media Transport Controls — what the volume flyout shows) every
    0.1 s (`POLL_MS`; the titles only every fifth look) and prints the sessions
    that are playing (app, title, artist) as a line of JSON when that changes,
    and a beat every five seconds. It runs only while a page is listening
    (stopped 20 s after the last goes: `IDLE_MS`), exits with the server, and
    starts in 1–2.5 s; `watchMedia(fn)` is how the route listens.
    Elsewhere — and with `WW_MEDIA_WATCH=0`, which the screenshot and test
    tools may set — it answers `supported: false` and the music plays as it
    always did. A guest from the network is refused the routes.
  - **The game's own music must not count.** The desktop app keeps it out of
    the media controls altogether (`HardwareMediaKeyHandling` and
    `MediaSessionService` disabled in `electron/main.js`, which also leaves the keyboard's play/pause key to
    the player's music app); in a browser, which lists it, the track is named
    with the artist `Wonder World` (`navigator.mediaSession`, `_nameMusic`)
    and anything by that artist is passed over.
- In a split screen the first pane plays what everyone hears — music,
  ambience, weather (`sound.shared`); every pane plays its own player's
  sounds.

**Waves** (`_waterNearby` in `world.js`, every three quarters of a second).
Sixteen places on each of six rings round the player, out to 68 blocks, are
asked whether the first thing under the open air there is water; each stands
for the piece of ground round it. The sound is there only when that adds up
to a large body (`WAVE_AREA`: none under 1,400 blocks², all of it from 3,400
— a pond is a few hundred, the sea tens of thousands; a river in full view
comes to a little), and distance takes little from it: at the far edge of the
reach it is still 0.6 of what it is on the shore. (It used to be heard within
six blocks of any water, a puddle included.)

`GameSounds` decides when: a footstep for every stride on the ground walked on
(longer strides running, a harder one for landing), a knock every quarter
second while mining, a splash going into water (at most one every
`SPLASH_GAP`), a stroke for every pull through it (`water_stroke` under it, as
often as the player swims; `water_swim` on the surface, none floating still),
a bite while eating, and the ambience. It is handed what it needs each tick
(`_tickSounds`) and reads nothing of the world itself. Mobs speak through
`EntityManager.onSound`: now and then, when near, and when hit.

- **The ambience follows at once** (the user, 2026-12-02: running up to the
  sea, the waves took five seconds, "trying to come in gracefully"): each loop
  is brought to what it should be at `AMB_RATE` (9/s) and the mixer eases over
  `AMB_EASE` (0.15 s); the loops every place may want are decoded as a world
  starts (`COMMON_LOOPS`, `Sound.warm`), and the biomes round the player —
  where they are and 48 blocks off each way, every two seconds (world.js) —
  have theirs decoded ahead (`expect`). A loop not wanted for `LOOP_FORGET`
  (90 s) gives its decoded sound back (`Sound.forget`).
- **Each kind of country sounds of itself** (`BIOME_AMBIENCE`: by day and by
  night, each loop and how much; every biome round the player, as much as
  there is of it — the climate's `blend`, eased: *Weather* — so at a border
  one country's sounds fade into the next's): birds in a wood and owls in it at night; a jungle's din by day and
  its frogs and insects by night; frogs in a swamp; cicadas in the savanna and
  the scrub; a dry wind over the deserts, a cold one over snow and tundra; wind
  in the pines of the taiga; gulls on the shore and the sea; the ground
  rumbling in volcanic fields. Biomes not named have birds and crickets.
  `npm run sounds` makes them (`jungle`, `frogs` … in gen_sounds.mjs).
- **High up the country falls away** (`aloft`: 0 within `ALOFT_FROM` 6 blocks
  of the ground under the player, 1 at `ALOFT_FULL` 50): its birds, insects and
  frogs go quiet, the waves a little, and the wind (WeatherAudio `setAir`)
  blows whatever the weather — on a mountain top too (`high`, from y 150).
- **A fall rushes**: from `FALL_RUSH_FROM` (3) blocks of falling to
  `FALL_RUSH_FULL` (30), a roar of air that grows (WeatherAudio's `rush`:
  brown noise through a low band about 140 Hz, opening a little as the fall
  goes on, nothing over 520 Hz, and a lower roar under it), gone the moment
  the fall ends. (It was pink noise up to 1.8 kHz, which the user heard as
  "pitched way too high for wind".)
- **A hard landing crunches** (`land_crunch`), over the landing's footstep
  (the user: "a crunch sound effect when you hit the ground a little hard") —
  only a landing that hurts (the user, 2026-12-05: "the crunch should only
  play after falling at least as high as when you take fall damage"):
  `CRUNCH_FROM` is `FALL_HURTS_FROM` (PlayerPhysics: 16.5 m/s, a drop of four
  blocks), louder up to `CRUNCH_FULL`, a drop of ten.
- **Fire is heard**: the burning blocks and lit campfires within `FIRE_REACH`
  (16), the nearer the more (`_firesNear`, world.js), into the `fire` loop.
- **Running water is heard**: the fed water within `RUN_REACH` (12) — falls,
  and streams below level 7 — is counted, nearer more (`_runningWater`, twice a
  second), into the `stream` and `waterfall` loops.

**Everybody's feet are heard.** A mob's stride (`_animate`) gives two
footfalls a cycle within 20 blocks (`_footstep` → `step` → `_mobStep` in
`world.js`): the animal's own kind of foot, with a little of the ground under
it, or the ground alone. Another player's come from `Players.js` (`onStep`:
a stride of ground covered, or a landing → `_otherStep`) — except for players
on the same screen, whose own pane plays them through the same speakers. A
player crouching creeps: their steps are a fraction as loud to the others
(`SNEAK_STEP`) and not heard beyond a few blocks (`SNEAK_REACH`).

---

## Playing together (`server/multiplayer.js`, `engine/Multiplayer.js`, `src/players.js`, `index.js`)

Three ways, and under all of them the same thing. **Every world played
through the server is a session there** — one player alone is a session of
one — and another player joins it: a second pane of a split screen, or a
guest from another machine. So the game has no multiplayer mode: it always
tells the session what it does and listens, and alone, nothing is sent but the
blocks. Over the internet (*Online*, below) the session is a room carried by
Ably instead, and `world.js` is handed that in place of this one's — it uses
the two alike.

### What is shared, and who runs it

All the games hold the whole world and each runs its own player, with its own
camera, inventory, health and menus. **The first to join is the host**; its
game also runs what there must be only one of (the clock and the weather —
the mobs are shared out).

| | Run by | The others |
|---|---|---|
| Players | each their own | are told where each is, 15 times a second (`packState`: place, look, speed, a few flags, blows begun), and draw them (`Players.js`: a `PlayerModel` and a name over it, eased toward the latest) |
| Blocks | whoever changes one (`WorldState.onSet`) | put it down (`_applyRemoteBlock`). A chunk not loaded there keeps it in `pendingChanges`, which is put down when the chunk arrives — the mechanism that already carried a player's own edits across an unload |
| Mobs | the game of the player nearest each | show it as that game says (below) |
| Water | every game, for itself, from the same rules | are told only what started it: a block dug, a bucket emptied (see *Water*) |
| Fire, bombs, saplings | the game of the player nearest each | are told what it changed, block by block; a blast also by `boom` (see *What the world does by itself*) |
| Chests | the world's owner keeps them | ask the owner's game for one to open it; a chest that is changed is said whole to everyone (see *Chests*) |
| Chat | whoever says it | show it |
| Commands | the world's owner's game, for whoever may | send theirs there as typed, and do their own part of what comes back (see *Chat and commands*) |
| Mobs asleep | the world's owner keeps them | send it the mobs they leave behind, and are handed them back (see *Mobs that are left behind*) |
| Clock and weather | the host | take the host's every two seconds (`Atmosphere.sync`; by the clock on the wall, so a host whose window is in the background still says it). One player's pause menu stops nothing while others are there (see *Pausing*). Sleep cuts the clock forward only on the host's word (`cut`: the hours and the hour it comes to), and each game shuts its player's eyes, makes the cut once they are shut and brings its own part of the world up to it (see *Beds*) |
| Pushing | each game what it runs | its own player by everyone near, the mobs it runs by everyone near them; a mob another game runs is pushed there |
| Lightning, the tornado | the host | are told of every bolt and shown the same one; stand in the host's tornado (see *The storm is one storm*) |
| The rules (PvP) | the host, with its clock | take them |
| A blow on another player | whoever strikes says so | the game of whoever was struck takes it (see *Players against players*) |
| Who is an operator | the world's owner's game | are told, to show it (`ops`) |
| Dropped items | each game its own | — |

**Mobs** (`EntityManager`: *With other players*; `test/mobshare.test.mjs`).
Every game spawns mobs round its own player, exactly as it does alone, and
runs the ones nearest that player; the rest it shows (`mob.net`: where the
game that runs it last said it was, eased toward). So wherever a player is
there are mobs, and the game moving a mob is one that has that land loaded.
(The host's game used to run them all, round the host, with only its own
chunks to run them in: a guest who walked off met none.)

- **Together, no faster and no fuller.** A game counts every mob within
  `DESPAWN_RADIUS` of its player toward the cap (`MAX_MOBS`, 24, and fish
  apart from the rest, `MAX_FISH` 16 — counted with the animals, the land
  filled the place first and no fish was ever spawned), whoever's
  game runs it, and with `n` players within `SHARE_RADIUS` (64 blocks) of
  each other each game takes one spawn turn in `n` — two players side by side
  fill the place as one would.
- **Told** ten times a second (`snapshot`: eleven numbers a mob; each mob's
  look with the first word of it, and all of them every two seconds, since a
  player who has only just come near was not told), and only while another
  player is within `WORD_RADIUS` (96 blocks) of one of the mobs
  (`hasWord`) — players far apart say nothing of their mobs to each other.
  A mob nothing has been said of for `REPLICA_TTL` (1.5 s) is gone: its game
  left, let it go, or is out of range.
- **Handed over.** Twice a second each game looks at whose its mobs should
  be: one that is `HANDOFF_MARGIN` (6 blocks) nearer another player than its
  own is given to that player's game (`onGive` → `mobgive` → `adopt`), and
  shown here from then on. A player who goes away leaves the mobs beside
  another player to that player. A mob's id is its first game's number in
  the session × 1,000,000 plus a count, and it keeps it.
- **A blow** on a mob another game runs goes to that game (`hit`); a mob's
  blow on another player, and what a mob drops for the player who killed it,
  go to that player (`attack`, `drops`).
- What one game has for one other goes through `_sayTo` (`world.js`).

- **The journal.** The server keeps the latest block for every place changed
  in the session and hands it to whoever joins: the chunk it was in may not
  have been saved yet, and without it the newcomer would generate that land
  afresh, without the change — and could later save its copy over the
  original.
- **Saving.** Every game saves the chunks it has changed or been told were
  changed, as it always did. A copy saved a moment too early is put right by
  that game's next save, since it holds the later change too.
- **Changes to chunks the owner's game never loads** — another player
  building far from them — are kept with the world as changes
  (`pending-edits.json`, `GET` / `PUT /api/worlds/:id/pending-edits`; the
  leftover of `WorldState.pendingChanges` at each save, `_savePendingEdits`)
  and put down when the chunk is next loaded there. A guest on the network
  saves such a chunk itself; a guest of an online game cannot reach this
  server, and without this their building would be gone when the host quit.
- **Guests.** Every player after the first is a guest of the world: their
  place, health and inventory in it are kept in a file of their own
  (`players/<key>.json`, by who they are — the hidden code kept with their
  name, see *Who a player is*; a file kept under the name itself, as they
  were, is still found — `?player=` on the player-state requests),
  the clock is the world's, and the world's settings are not theirs to change.
  Someone new starts beside the host.
- **When the host leaves, the session ends** for everybody (`mp:closed`): its
  game was the one running the world.
- The server passes everything on without looking inside (`mp:all`,
  `mp:host`, `mp:to`) except the join, the journal and the host's
  clock, which it keeps for newcomers. The protocol is at the top of
  `server/multiplayer.js`; `test/multiplayer.test.mjs` checks it.

### Who a player is, and what they are called (`players.js`, `world.js`, the sessions)

A name is the player's to choose, can be changed, and can be somebody else's
too. So it is not what the game goes by.

- **A hidden code** is kept with each name on its own machine (`profiles`:
  `{ name, skin, code }`, sixteen hex digits nobody is shown; the server gives
  one to a name that has none). The code never leaves the machine. What is
  given out is its **key** (`playerKeyOf`: the code through a one-way sum), so
  somebody told a player's key cannot go to another game as them.
- **A player's `key` in a session** is who they are there. On this machine's
  own server it is the key as sent (`mp:join`); online it is the machine —
  which the token vouches for — and the key (`OnlineSession._keyOf`), the
  same string in every game of the room. Operator status goes by it, and so
  does who has been sent away. A guest's saved place goes by the code itself
  (`guestStateKey`), which only this machine and the host's disk see.
- **Two players of one name are told apart by a number** (`dup`): the first
  has none, the second to arrive is #2, the next #3 — the lowest free, given
  by the session (`MultiplayerHub._dup`) or the online host
  (`_giveDup`, sent with the list of who is in the room) and kept while they
  stay, so nobody's number changes under them. It is shown after the name in
  grey — in the chat, on the Players panel and on the board over their head
  (`.dupTag`, `nameTag(name, dup)`) — and written without the space where it
  has to be typed: `/tp Alex#2`.

### Sending a player away

The host can: **Remove** beside a player on the Players panel (after a
question), or `/kick <player>`. On this machine's server it is `mp:kick` —
only the host's is listened to — and the player's game is told why
(`mp:closed`, `kicked`: "The host removed you from the game"); a pane of a
split screen simply closes. Their key is not let in again while the session
lasts, under whatever name. Online it is the room's own `kick`, as before,
which keeps their whole machine out.

### Players against players (`world.js`: *Players against players*)

Where the world allows it — **World Settings → PvP**, on unless turned off
(`pvp` in `world.json`), or `/pvp on|off` — a blow or an arrow that meets
another player hurts them. Another player is aimed at as a mob is: in reach,
in plain sight, nearer than any mob (`_otherInRay`, by their box). The
striker's game only says so (`pvp`, to that player); the blow lands in the
game of whoever was struck (`_struckBy`), which has their health and armor —
and takes none in a world where PvP is off, in Creative or Spectator, or from
further off than a blow (8 blocks) or an arrow (48) can have come. A blow
knocks back. Who died, and by whose hand, is said in the chat (`died`). The
host's game says what the rule is, with its clock.

### The storm is one storm (`Atmosphere.js`: *With other players*)

The host's game runs the weather, and the storm with it. A guest's game
(`Atmosphere.guest`) makes no lightning and no tornado of its own. (Each game
made its own: two players watched different lightning strike different
places, and stood in different tornadoes.)

- **Lightning.** The host tells every bolt (`onBolt` → `bolt`: where, whether
  it stayed in the cloud, and a seed) and each game draws that bolt — the
  same jagged channel from the same seed — hears its thunder as far off as
  its own player is, and is struck by it if it lands on them. With several
  players the host's game brings each bolt down near one of them, turn and
  turn about (`_strikeTarget`), so a storm is not only where the host stands.
- **The tornado.** Where it is and which way it is going comes with every word
  of the weather (`tornadoState()` → `sync`); a guest's game moves it the same
  way between words and eases onto each new one.

### Pausing

The pause menu **stops the world when it is the player's alone**: nothing
moves — the player, the mobs, the water, the clock and the weather — and
nothing is mined, eaten or hungered for. The land goes on loading and the
frame is drawn. (Only the clock used to stop: a player in the pause menu could
drown, be struck, or come back to night.) It stops nothing when anyone else
is in the world, or could come in: a split screen, a world open to the
network (even with nobody in it yet: `WorldJS_setShared`), a world open online
(`_shared()` in `world.js`).

### Split screen (`index.js`, controllers only)

**Any button on a controller nobody is using, then Start.** In a world, a
press on a controller that is not the first player's own is somebody wanting
to play: they are asked — "Press Start to play" (`#joinPrompt`, `_joinAsk` in
`players.js`) — and Start on that controller brings them in, with nobody
having to open the Players panel for them. B says no, and the controller is
then the first player's to pick up; unanswered for twelve seconds, the
question goes away and is asked again at the next press. While it is being
asked about a controller is nobody's (`__wwSplit.hold`): `gamepad.js` asks
first (`__wwPadJoin`) before taking a controller's first press as the first
player's. (It had to be done from the pause menu's **Players** panel, where A
on a spare controller still joins at once.) `index.js` — the page
round the game — opens a second copy of the game beside the first
(`game.html?pane=1&pad=<controller>&world=<id>`), which asks who is playing
(*Names*) while the first plays on, and then joins the world as a guest.

- **Each pane is a whole game**: its own renderer, chunks, workers (a share of
  the cores: `workers`) and menus, drawn in its own frame. That is what made
  it possible without rewriting a game built round one player and one
  camera — and it is what it costs: two panes hold the world twice. The
  pixels drawn are the same in total, which on integrated graphics is what
  limits a frame.
- **Two players stand side by side, three or four take a quarter each.** The
  game lays itself out in fractions of its own frame's width (`vw`), so it
  fits any of them without knowing; side by side keeps a pane tall enough for
  the menus, and a quarter is 16:9 again.
- A pane is its controller's alone (see *Controller*); the mouse and the keys
  are the first player's. The frame-rate cap for a window in the background
  goes by the whole window (`appFocused`), since only one frame has the
  keyboard.
- **A shared screen is kept light** (`limitForSplit` in `main.js`). Whatever a
  player's graphics settings say, with two players the render distance is at
  most 6 and with three or four at most 4, and Far Terrain, shadows, fancy
  clouds and Eye Adaptation are off, particles at most medium (low for three
  or four) and the frame rate capped at 60. `index.js` tells every pane how
  many share the screen (`__wwSplitCount`; a new pane reads it from its
  address, `of=`), and what a player chose is back the moment the screen is
  theirs alone. Settings → Video says so while it holds
  (`#splitGraphicsNote`). Measured on the Normal preset: 441 chunks alone, 169
  each for two players, 81 each for three.
- A pane closes when its player leaves, and all of them when the first player
  leaves the world.

### On the network (`server.js`: *On the network*)

The Players panel's **Open to the network** starts a second listener, on every
interface (`WW_LAN_PORT`, 25599, or any port if that one is taken). (The
panel used to show its address, and the Join screen took one typed in: the
list of games is how a game is found.) **What comes in through it is a guest**, and may fetch the game
itself and play in the one world that is open — its chunks, its own player
file, its session — and nothing else: not the list of worlds, not another
world, not the owner's state or settings, not a way to make, delete or open
anything (the middleware at the top of the app; the test goes through each).
The player's own listener is as it was, this machine only.

- **A guest runs the host's copy of the game**, served by that listener, so
  both ends are always the same version. In the app, and from the game's own
  page, **Play → Join a game → On your network** lists the games on the
  network (each open world announces itself by UDP broadcast, port 25598);
  `index.js` swaps its frame for the host's page and hands it the guest's own
  settings. Anyone else can simply open the address in a browser. A guest's
  page knows what it is (`GET /api/lan/info`) and goes straight into the
  world.
- The world closes to the network when its last player has gone, or when the
  toggle is turned off — which it cannot be while a player from the network
  is in the game (`guests` in `/api/lan/status`): the toggle stays on, and
  greyed, until they have left. One player is sent away with **Remove**.
- Windows asks, the first time, whether to let the game through the firewall:
  that is this listener.

### Online (`online/`, `src/scripts/Online.js`, `engine/net/`)

The Players panel's **Open online** opens the world to players anywhere: to
**whoever has the code** it then shows (a private game), or to **anyone** (a
public one, which is listed). **Play → Join a game** first asks where the game
is — **On your network** or **Online** — and Online shows the public games
and takes a private one's code. The games talk through
**Ably** (ably.com), a service that carries messages between whoever is on a
channel; there is no game server in the middle. `online/README.md` is the
guide to setting it up (an Ably account, a key, the token service) and says
what the free plan allows and what has been checked. As shipped
`data/online.json` is empty, and the game has no online play and shows none
of this.

- **The host still hosts.** One player's game is the host, as above: the world
  stays on their disk, their game runs the clock and keeps the chests, and
  answers for the world. Ably only replaces the game's own server as the
  thing messages go through.
- **A token is what lets a game in, and it is all the server there is**
  (`online/auth.js`, the token service: stateless, Web Crypto only, so it runs
  as a Cloudflare Worker, a Node server, or inside the game's own server on a
  developer's machine when `WW_ABLY_KEY` is set). Ably's key never reaches a
  game. A token is for one room, as one player:
  - *Who a game is*: a secret it made up once and keeps with its settings
    (`onlineCredential`; never handed to a game joined on the network). Its
    `clientId` — which Ably stamps on everything it sends — is a keyed hash of
    that, plus its `slot` (a further player of one machine).
  - *Who the host is*: whoever asked for the room is given a ticket (a keyed
    hash of the code and of who they are). Only a token asked for with it may
    publish on the room's host channel.
- **A room is four kinds of channel** (`channels` in `OnlineProtocol.js`):
  `all` (everyone speaks and hears: where players are, blocks, a guest's word
  of the mobs its game runs; and everyone is *present* here, which is the
  list of players), `host` (only the host speaks: who is let in and under
  which number, the host's mobs, clock and weather, a block put right), `up`
  (guests speak, only the host hears: what a guest has for the host alone,
  and what it asks of the host's world) and `to:<clientId>` (the host to one
  guest: the welcome, answers). There is no line from one guest to another:
  what one has for one other (a blow on a mob that guest's game runs, a mob
  handed over) goes on `all` marked `to`, and the rest let it pass
  (`_sayTo`). `PROTOCOL` is 5: 2 since the mobs were shared out and chests came, 3
  with chat, commands, mobs kept asleep, the host's lightning, blows between
  players, and — in what each says of itself and in the host's list of who is
  in the room — who a player is and the number after their name; 4 since a
  look has the Character screen's 54 choices (`MAX_SKIN_KEYS` 64, and the
  network's `cleanSkin` likewise); 5 since GamePacks (`gp`, the refusal `packs` with an offer, and `pb` — the bytes of a pack, asked for at the door: see *GamePacks*); 6 since the structure post (`struct`: a structure built, in parts: see *Structures*).
- **Public games** (`visibility`, chosen in the Players panel before the world
  is opened; `goOnline(world, { visibility })`). Every room has a code; a
  public one is a room whose code is given out. Its host's token may also be
  *present* on one more channel, `ww:lobby`, where it keeps a line about the
  room (name, host's name, players, mode — `OnlineSession._lobby`), and it is
  handed a *tag*: a keyed hash of the code and of who it is. No game reads
  the lobby. The token service does (`GET /rooms`: Ably's REST API, with the
  key, at most once every few seconds) and answers with the rooms whose tag
  is right and which have a place free — so a listed room is one the service
  made public, advertised by the game it made it for; what it says of itself
  is its host's word, cleaned. `online.rooms()` asks it;
  `refreshOnlineRooms` (`players.js`) draws it, every eight seconds while it
  is on screen, as text. **The service has to be the one in `online/`**: a
  copy deployed before there were public games hands out no tag and answers
  `GET /rooms` with a line about itself — so a game opened for *Anyone* was
  quietly a private one, and the list was always empty. The game now says the
  service is out of date instead (`OnlineError('outdated')`, from
  `OnlineAuth.rooms` and `OnlineSession.open`). After any change to
  `online/auth.js`: `npx wrangler deploy`, in `online/`.
- **The host's game decides what a server would have**: who is let in (same
  protocol, same content fingerprint, room not full or shut, not sent away)
  and their number; and what a block ends up as. A guest's block further
  than its player could reach is not done and is put back for everyone; when
  two players change one block at once (its sender had not seen what it had
  become — `was`), everyone is told how it stands on the host (`MSG.FIX`).
  For that, `world.js` gives the session `blockAt`. A game the host has not
  let in is ignored by every game.
- **The game's end is `OnlineSession`** (`engine/net/`), with the same surface
  as `Multiplayer` — `id`, `hostId`, `players`, `state()`, `block()`, `all()`,
  `host()`, `to()`, the `on…` callbacks — so `world.js` does not know which it
  has, except in the places it must (all under *Online* in `world.js`).
  Ably's SDK is handed to it, so a test hands it a stand-in. `Online.js` is
  the page's side: the SDK (`node_modules/ably`, loaded only when someone
  goes online), the game's secret, and the one room it is in.
- **Games of one machine talk among themselves.** A split screen's further
  players are games of the same machine in the same browser (`clientId`s
  that differ only in the slot at the end): what they say to each other goes
  over a BroadcastChannel of the page's own (`OnlineSession._local`), and
  Ably carries a message only when somebody on another machine is there to
  hear it (`_farAudience`); what Ably brings a game from its own machine it
  drops (it has had it). So an online world played in split screen with
  nobody else in it sends Ably nothing but who is present
  (`test/online.test.mjs` counts it: none).
- **Every message is counted** against the Ably plan, once when sent and once
  for each game that hears it, so things are said as seldom as they can be
  (`RATE`): where a player is, five times a second moving and every two
  seconds standing still, however often `world.js` offers it; a game's mobs
  three times a second, and only while another player is near enough to them
  to see them; nothing while the host is alone. A game does not hear its
  own messages (`echoMessages: false`). Chunks and the list of saved chunks
  go as bytes, in parts under Ably's message size.
- **A world is in one session.** Opening it online moves the running world
  from this machine's server to the room (`goOnline`), and closing it moves it
  back (`goOffline`); whoever was in it by split screen or the network joins
  again. The host's further panes then join the room too (`?online=<code>`),
  each as a further player of the same machine (`slot`), and still read the
  world from this machine.
- **A guest cannot reach the host's machine**, so the host's game answers for
  its world through the room (`_serveGuests`): which chunks it has data for,
  each of them (`ChunkCodec`: the save format, gzipped), and each guest's
  saved place — kept in the world's `players/` folder as on the network, under
  the guest's `clientId`. Every other chunk a guest generates from the seed.
  `OnlineWorldClient` stands in for `WorldClient` on a guest; it saves
  nothing, and notes which chunks to ask the host for again.
- **A line that drops is picked up again** by the SDK, which keeps a place
  for two minutes and delivers what was missed. Longer than that, a guest is
  sent back to their menu (it has missed blocks and cannot know which), and
  a host's room has ended: its guests are told, and it plays on offline.
- **Games must match to share a world**: the same protocol number, and the
  same fingerprint of blocks, biomes and geology (`contentHash`); the host
  turns away one that differs.

---

## User Interface (`game.html`, `src/css/game.css`, `src/main.js`)

**The look** is graphite: dark grey panels (`.panel`), soft at the corners
and quiet, so the world behind them stays the bright thing on screen. Nothing
is outlined in ink, leans or bounces; a control shows what it is by being a
shade lighter than what it sits on (`--bg-2` set in, `--bg` the panel, `--bg-3`
raised, `--bg-4` under the pointer). Three colours mean something and are used
for nothing else — gold for the thing you most likely want and for whatever is
selected, green for on, red for what cannot be undone — and a short gold bar
marks every heading. Buttons are `.menuButton`, with `.primary`, `.danger`,
`.quiet`, `.small`, `.big`. The colours, the line, the radius and the shadow
are custom properties at the top of `game.css`; restyle there. Over the world
the HUD is the same grey, see-through (`.chip`, the status bars, the hotbar
tray). (It was a storybook of cream paper and ink outlines for a day, which
read as too much of a cartoon.)

**Every length is in `vw`.** The game is shown in a 16:9 frame (`index.html`),
so a size in `vw` is the same share of the screen on any display. Keep to it:
no `px`, and `vh` only as a cap on a panel's height.

How it is put together:

- **Screens** are top-level elements toggled with `.hidden`; anything that
  covers the screen behind a panel is a `.scrim`. Behind the menus is a place
  (see *The place behind the menus*); until it has loaded — and for a page
  that has none — the pack's title gradient, set on `<body>`
  (`loadTitleBackground`).
- **The first screen** (main.js: *THE FIRST SCREEN*; the user's design of
  2026-11-29). The page starts blue with the logo in the middle
  (`body.booting`) and the loading bar under it; the place behind the menus
  fades in over the blue as soon as it has loaded, seen from high up and far
  back (its `intro` view). When the game has finished loading the bar fades
  and **Press any button to Play** comes up in its place: the words alone, no
  button round them, swelling and shrinking (`splashBounce`: to 1.09 times
  and back every 1.4 s; the user, 2026-12-08: "shouldn't be in a button, but
  just as text that bounces in scale") (`#SplashScreen`, `.splashPress`): any key, click or controller button
  (`gamepad.js`: the splash scope) flies the camera down to the title
  (`arriveAtTitle`) while the logo moves to its corner. `firstScreen()` says
  whether it was shown. A guest's page, a split screen's further panes and the
  test tools skip it: `GET /api/app-config` says `{ splash }`, false with
  `WW_SPLASH=0`.
- **The title screen is the place, with the player's Quiddle in it** (the
  user's layouts of 2026-11-28 and -29: "more of a Wonder World personality",
  then "the player Quiddle taking center stage"). The logo is top left with
  the version under it (`#versionText`); the things to do go down the left
  side as **tiles** (`.titleSide`): Play (gold, big), Settings, How to Play,
  Credits. The Quiddle stands in the middle, most of the height of the screen
  (the bake's `figure`: 2.5 blocks ahead of a camera 0.75 up). Who is playing
  is a name plate over its head ("Playing as …": `.nameplate`,
  `#titlePlayerBtn`; click it for another name) and **Character** is at its
  feet — put there by the scene, which tells the page where the figure is on
  the screen (`--figX`, `--figTop`, `--figBottom` on `<body>`, and
  `body.figureShown`: `showFigure` in `MenuScene.js`); until it has, they wait
  unseen, and without a scene they stand at the defaults in `game.css`. (It
  was, the day before, Play and Settings on the left and How to Play and
  Credits on the right; before that the logo and who is playing in the top
  corners and Play over a row of the rest at the bottom; before that a column
  of equal buttons down the middle.) **The pause menu** keeps the old shape:
  Resume, a grid of the rest (`.pauseGrid`), and Save & Quit by itself
  underneath.
- **How to Play is an electronic manual** (`#HowToPlayScreen`; main.js: *THE
  MANUAL*), the whole screen: thirteen chapters down the left — Welcome,
  Controls, Getting Around, Mining & Building, Staying Alive, Inventory &
  Crafting, Things to Use, The World, Creatures, Your Quiddle, Playing
  Together, Chat & Commands, Settings & Tips — and a page at a time on the
  right, with the game's own item pictures on them. The chapter list is built
  from the pages (`<section class="manualPage" data-title data-sub>`), so a
  chapter is a page written in `game.html`. ← → (LB / RB), the buttons or a
  chapter turn the pages; the right stick scrolls one; Esc or B closes it;
  it opens where it was left. Next on the last page closes it. Keep it true
  to the game: it is the player's only guide.
- **Tiles** (`.tile`, in `game.css` with the buttons) are the menus' larger
  buttons: a picture in a coloured square (inline SVG; `data-hue` blue, green,
  orange or violet, from the logo — only to tell them apart), a name and a line
  of what it does, see-through over the scene. `.primary` (gold: the thing to
  do), `.danger`, `.ghost`, `.big`, `.small`. The controller reaches them like
  buttons (`FOCUSABLE` in `gamepad.js`).
- **Credits** (`#CreditsScreen`, from the title) says who made the game, its
  music, and who play tests it.
- **Short choices are buttons side by side.** A `<select class="seg">` is
  shown as a row of buttons, all in view and one click each
  (`buildSegments()`): the select stays in the page, hidden, and keeps the
  value, so everything that reads or sets it works as before. A click fires
  the `input` / `change` a real choice would; after code sets a value, call
  `syncSegments()`. Long lists (weather, colourblind mode) stay drop-downs.
- **Settings** is the whole screen, as the manual is (the user's ask of
  2026-11-29: "more user friendly and easier to use with Gamepad"): the
  sections down the left, each with a picture and a line of what is in it
  (`.settingsTab`: `.stIcon`, `.stName`, `.stSub`), one section's rows in the
  middle under its name, and on the right what the row under the pointer or
  the controller's ring is for (`settingsHelp`, from each row's `data-help`;
  a tab's `data-help` before a row is pointed at), with what the controller's
  buttons do there. Each `.settingsPanel` and its tab share a `data-section`
  (`switchSettingsTab`); it reopens on the section it was left at, and This
  World is listed only in a game, apart at the bottom. A row is a card; a
  click anywhere on a row with a switch turns it. **A new setting** is a row
  with a `data-help`. With a controller a row is one stop (see *Controller*).
  The left column is shared with the manual (`.sideMenu`, `.sideHead`); in a
  world neither blurs what is behind it (the game draws on under it).
- **Player settings take effect as they are moved and are kept by the server**
  (below). **World settings have no Apply or Save button:** they are saved,
  and applied to the running world, when their screen closes —
  `applyWorldSettings()` from `closeSettings()` in a game,
  `closeWorldSettingsModal()` from the world list. Both go through
  `saveWorldSettingsFor`, which sends only what changed. **The world's name**
  is the first row of World Settings (`#worldSettingsName`, 40 characters,
  `PUT /api/worlds/:id/settings` `name`; left empty it keeps the one it had),
  and of This World in a game (`#settingWorldName`, the owner's alone; the
  user, 2026-12-04: "You should be able to edit the world's name in the World
  Settings"), saved as the settings close (`cleanWorldName`).
- **The world list covers the whole screen**, over the mountain the camera
  flew to (the user's layout of 2026-11-28). Down the left third, on a grey
  that clears toward the middle (`.worldsSide`), **New World** on top, always
  in view, and the worlds as compact cards (the picture the size it always
  was, the name, mode, when last played). The world under the pointer — or the
  controller's ring: `gamepad.js` sends `padfocus` — is shown large on the
  right (`showFeature`): a bigger picture and most of what there is to know
  (last played, created, type, weather, daylight, PvP, seed, GamePacks), the
  card turned in toward the middle in 3D (`perspective`, `rotateY`). Import
  World and Join a Game float over it, apart. **Clicking a card** (or the large
  card) **chooses the world** (`chooseWorld`, class `chosen`): the list slides
  away, the large card swings over to the left, and its options come in on the
  right — Play, World Settings, Duplicate, Export, Back, Delete. Back (or Esc,
  or B) steps back: options → list → title (`worldListBack`). Whatever is put
  away is made `inert`, so neither the pointer nor the controller reaches it on
  its way out (`focusables` skips inert parts). (It was a centred panel of
  cards with Play and Options on each, and the options in a popup.) A world's
  picture is taken 960 wide (`_capturePendingScreenshot`; it was 320) for the
  large card; a world not played since keeps its small one.
  **It keeps itself up to date** (`refreshWorldList`,
  `watchWorldList` in `main.js`): the list is asked for whenever the screen
  comes up — a `MutationObserver` on the screen's class, so however it comes
  up — and, while it is up, when the window is come back to and every four
  seconds. It is drawn again only when what the server says has changed
  (`_worldListShown`), so nothing flickers and a controller's ring stays put.
- **The HUD** shows health, hunger and energy as bars with the number beside
  each (`_hudMeter` in `world.js` moves the fill and rewrites the number only
  when it changes).
- **The camera inside a block** (`#suffocateOverlay`, `_showInsideBlock`): the
  block's texture over the screen, darkened (`SUFFOCATE_DARK`, 0.7), so the
  world cannot be seen through it — under the HUD, the chat, "Click to play"
  and every menu (z-index 0, before `#gameUI`), and taking no clicks. It
  goes by where the camera is (first person, the eyes; from behind or in
  front, the camera, which keeps out of blocks); suffocating goes by the
  head. (It was above the HUD at full brightness, and went by the head in
  every view: a screen of one texture, with nothing to read or aim by.)
- **A controller** drives every screen through a focus ring (`.padFocus`,
  gold); see *Controller*. While it is the device in use `<body>` has
  `usingPad` and the mouse pointer is put away. Settings → Controls and the
  manual's Controls chapter list every control for the keyboard and mouse and
  for the controller side by side (`.keyGrid.pad`; a controller button is a
  `kbd.pad`).
- **Menus come into the view, they do not pop into it** (the user,
  2026-12-08: "The Main Menu UI should smoothly transition into the scene
  instead of popping into existence"; game.css `menuFromLeft`,
  `menuFromRight`, `menuSettle`, `menuFade`). Each time the title or the
  list of worlds is shown its parts come in — the tiles one after another from
  the left, 0.07 s apart, the name plate and Character settling onto the
  Quiddle once it is there, the large card from the right — and `menuLeave`
  (main.js) takes them out the same way (`.leaving`, `MENU_LEAVE_MS` 0.28 s)
  before hiding them. They move by the `translate` property, so a part's own
  transform (a hover, a card turned in) is left alone. Not with Reduce Motion.
- **The modes are Survive, Build and Ghost** (the user, 2026-12-08: "Replace
  Survival, Creative, and Spectator to Survive, Build, and Ghost mode to ensure
  it doesn't sound like Minecraft"). Only the names shown change: every screen
  goes through `modeName()` (`MODE_NAMES`, main.js), and `/gamemode` takes
  `survive`, `build` and `ghost` (and the old words). Worlds, the code and this
  file keep the ids `SURVIVAL`, `CREATIVE` and `SPECTATOR`: *Creative* here
  is Build mode.
- **Accessibility**: `a11y-contrast` swaps the palette for white on black with
  heavier lines, `a11y-large-text` scales the text, `a11y-reduce` stops
  animation — all classes on `<body>`.

### The place behind the menus (`src/scripts/MenuScene.js`, `tools/gen_menu_scene.mjs`)

The menus' background is a place, not a picture: a plain running down to a
sandy bay of the sea, a snow-capped mountain (265 high) rising on the left,
the player's own Quiddle standing in front and a few animals grazing (seed
2026, about −1008, −2160; the user's brief of 2026-11-28: "an ocean in the
background and a mountain on the side", and the camera flying to the mountain
for the list of worlds). (It was the pack's gradient, flat; then, for a while,
a world loaded for the purpose; then, until 2026-11-28, a meadow on seed 4242
with the mountain behind it and the sea to one side.)

- **It is a model, baked once** (`npm run menuscene` → `data/menu/scene.glb`,
  36.5 MB). The tool generates the real terrain round a spot on a seed with the
  game's own generator, smooth mesher and sky-light solver — real chunks only,
  out to 22 of them, and no far terrain — and writes what the menu's cameras
  can see as one binary glTF with the block textures inside it. The menu loads
  that file and draws it: no workers, no chunks, nothing generated. It is on
  screen a fraction of a second after the title. It is baked as worldGen 3
  makes the place: the biomes of 4 would turn nearly half of its plain to
  steppe.
- **Only what the cameras can see is in it.** A chunk no view faces and a face
  turned away from every place the camera will be are dropped; then the scene
  is drawn in software from each of those places (the three views at
  2560 × 1440, and 31 places along each flight at 1280 × 720, `PATH_STEPS`): a
  depth picture, then every triangle asked whether any of it is at the front
  (`visible`). What is hidden from all of them — the far side of every ridge,
  the land behind a house, nearly all of every cave — is left out, and so is
  what lies past the end of the haze from every place it is seen from (each
  place's own fog: `fogEnd`, three blocks of room). About 0.9 million
  triangles are kept, most of them seen only on the way: the flights pass over
  a lot of land, and the intro looks over all of it. So **the views and the
  flights are part of the bake**: move a camera or a path (`SCENE`, at the top
  of the tool) and bake again. `--all` keeps every face the sky lights instead —
  the whole place, to look round in a viewer, at many times the size.
- **A camera on the ground stands on the ground as it is drawn**
  (`drawnGround`: the chunk under it is meshed first and the up-facing face
  under it found, as for the figure's feet), in the bake and in the menu
  alike. It used to be put over the top of the block in the bake — up to a
  block higher than the menu put it on smooth ground — and the strip of ground
  just in front of the menu's camera, under the bottom edge of every picture
  the bake took, was left out: holes in the land along the bottom of the screen.
- **Model blocks are drawn, small plants are not** (since 2026-11-30): the
  branches trees are made of and the leaves' sprigs, as the game draws them;
  grass and flowers are taken out of the land before it is meshed (`PLANT`),
  as they always were left out — by the camera they would stand in front of
  the figure and the animals. They count for nothing to the ground, the light
  or the trees, so nothing else changes.
- **Trying a view**: put it in `SCENE.looks` (`{ at: [x, y, z], yaw, pitch,
  fov }`: kept as if it were a view), bake, and in the menu
  `window.__wwMenuScene.view(look)` puts the camera there. Empty when shipped
  — every look costs what it sees.
- **The file** is glTF 2.0 with two common extensions
  (`KHR_mesh_quantization`, `KHR_texture_transform`), so three.js, Blender and
  Babylon open it, textured and unlit. There is a material for each block
  texture (a 32 × 32 image, repeating) and a primitive for every 65,535
  vertices of it, so indices are shorts; a vertex is 24 bytes, packed as the
  game's own are (*Worker Protocol*). As floats with 32-bit indices the same
  scene was 34 MB. What only the game's shader reads rides along where a
  viewer ignores it: `_BLEND` on each vertex (the texture of the ground that
  spreads over this one's edges, the sides it comes from, the baked sky light,
  and its glow with one bit for natural ground), and `extras` on each material
  (leaves, water) and on the scene (`wonderWorld`: the views, the paths between
  them, where the figure and each animal stands, the hour, the fog).
- **It is drawn to look like the game**, by a small renderer of its own on a
  canvas of its own (`#menuCanvas`): the textures as one array, the game's
  light sum from the baked sky light and the sun of the scene's hour
  (`DayCycle`), ground of one kind spreading over the next along the same
  ragged line (`ground()`, carried over from the chunk shader), leaves moving,
  haze toward the edge of what was baked, and a sky with the sun and slow
  cloud. They are not the game's shaders: its weather, shadows and clouds are
  not here.
- **The camera does not move unless it is sent.** It rests at one of the
  file's views — `intro` (high up and far back over the bay, the whole place
  small below: the first screen, *User Interface*), `title` (on the ground,
  the Quiddle close in front, the bay ahead and the mountain on the left)
  behind the title screen, `worlds` (up in the air over the bay, the peak
  before it along its ridge, the sun behind) behind the list of worlds.
  The first screen flies `intro` → `title`; **Play** puts the menu away, flies
  the camera to `worlds` (`goToWorlds` → `__wwMenuScene.goto('worlds')`) and
  then brings up the list; **Back** flies the same way backward
  (`backToTitle`). Leaving a world arrives at `worlds`. A view may carry its
  own fog (`fog`: the intro's reaches further), eased between the two views
  on the way.
- **The flights** (`engine/MenuPath.js`, shared by the menu and the bake, so
  the camera only passes what was kept): each a cubic Bézier through two
  control points the file gives (`paths: [{ from, to, c1, c2, turn }]`). Title
  to worlds goes away over the figure's head and out over the beach and the
  bay, climbing, and round to the left onto the mountain, coming in at it from
  the east; the intro comes down out of the sky to the figure. Yaw, pitch and
  field of view turn over the first `turn` of the way, so the camera faces
  where it is going before it arrives and glides in. A pose is a function of
  how far along the way it is, and time is eased into that (smootherstep,
  `TRAVEL` 3.2 s, by the clock — a slow frame does not slow the flight), so
  going back is the same flight in reverse, and one turned round half way
  goes back from where it is. Two views with no path between them in the
  file get the straight line.
- **The bake is for a 16:9 picture.** On a wider one the view is cut at top
  and bottom instead of reaching further to the sides, where nothing was kept
  (`place()`).
- **Who stands in it**: the player's figure (a `PlayerModel` in their look,
  watching the camera; a change on the Character screen shows at once) and
  the animals the file lists, which breathe, look about and graze. They do not
  walk: there is no world under them. The tool puts each on the highest
  ground under its feet, and says when one is on a slope or its feet cannot be
  seen from its view — on ground that falls away beyond a rise only an
  animal's back shows, and it looks sunk in the ground.
- **It shows** by `body.menuWorld`, and fades in over the gradient at
  `menuReady`. It is drawn 30 times a second, 12 with the window in the
  background, 60 while the camera travels. With no such file the menus keep
  the gradient. Its shaders are compiled in the background before it is
  first drawn (`compileAsync`): the first frame used to wait for them, which
  held up the title screen for half a second.
- **It ends** when a world is started (`stopMenuWorld` → `hide()`, which gives
  its geometry and textures back to the graphics card: a world is about to
  want the room) and is there again on the way out. A world started while
  the file is still loading is let go of when it arrives, never shown
  (`wanted`): it used to start drawing anyway, unseen behind the world, a
  second renderer and half a million triangles 30 times a second for the
  rest of the game.
- A split screen's further panes and a guest's page have none (they go
  straight into a world). `window.__wwMenuWorld(false)` turns it off for a
  test.

### Where the player's settings are kept

In `user/settings.json` under the data directory, through `GET` / `PUT
/api/settings` (`loadSettings`, `saveSettings` in `main.js`; a change is sent
a quarter of a second after the last one, and on `pagehide`). They used to
live only in `localStorage`, which belongs to the page's *origin* — and the
desktop app serves the game from a port the system picks afresh at every
launch (see *Desktop App*), so every launch was a new origin with empty
storage and every setting went back to its default. `localStorage` is still
written, as the fallback for a page with no server behind it, and read once to
carry over what a player had before.

The settings there are the first player's. A split screen's further panes
start from them but keep their own changes only for as long as they play, and
a guest from the network keeps theirs in their own browser (and brings them
along: `index.js` hands them to the host's page in its address, `#me=…`).
The names (below) are the exception: they are changed one at a time
(`POST /api/profiles`, `DELETE /api/profiles/:name`), never with the rest —
a whole list sent with the settings may be an old one, from before another
pane added a name — so `PUT /api/settings` leaves `profiles` alone.

### Names (`src/players.js`)

A player has a name, and the names used on this machine are kept in a list
with the look that goes with each, and a code nobody is shown (`profiles`:
`[{ name, skin, code, slots, slot, pics }]`; see *Who a player is*).

- **Ten looks a name** (the user's ask of 2026-11-29: "save, edit, and select
  10 skins"). `slots` holds up to ten looks (`null` where none is saved),
  `slot` the one worn — which is `skin` — and `pics` a small picture of each
  (a webp data URL, rendered off screen from the Character screen's figure:
  `Character.portrait`). They are along the top of the Character screen
  (`#skinSlots`, `renderSkinSlots` in `main.js`): click one to wear it;
  whatever is changed is kept in the slot worn; an empty slot (+) saves a copy
  of the look worn there and wears it; right-click (a controller's X) clears
  one, after a question (never the last). The server checks what it is sent (`cleanLook`,
  `cleanPic`: ten slots, numbers and short strings, pictures of at most 90 KB).
  A name from before has its look as its first slot.

- **The first time the game is opened it asks for one**, before the title
  screen (`enterGame`); after that it starts with the name chosen last
  (`playerName`). The title screen says who is playing, and that button opens
  the list to pick another, add one or remove one.
- **Each further player of a split screen is asked too**, in their own pane,
  while the others play on: the list, without the names already playing on
  this screen. A new name begins with a look of its own (a random one).
- **A keyboard just types it. A controller uses a telephone keypad** (`t9Press`,
  `.t9Pad`, shown while a controller is the device in use): twelve big keys to
  move between, not forty small ones. A key is a few letters and its digit,
  and pressing it again within a second goes on to the next (`T9_AGAIN`); ⇧
  changes the case of the letter being chosen, or of the next; a name begins
  with a capital anyway. X rubs out, Y is a space, Start is Done.
- A name is up to 16 of letters, digits, spaces and `. _ ' -`.

### The inventory, crafting and chests (`main.js`, `world.js`: *Chests*)

- **A slot takes what it is for** (`_slotTakes`): what is worn goes where it
  is worn — an item's `slot` (`head`, `chest`, `legs`, `feet`, `quiver`) names
  the one place it fits, and only armor and quivers are worn at all. (Any item
  could be put in any of them.) A slot that will not take what is offered
  shakes (`inv-refuse`).
- **What is carried is weighed on its way in** (`_canCarry`): each stack in
  the inventory weighs what one of its items does, a chest's slots weigh
  nothing, so a new stack is refused when there is no weight left for it.
  What is in hand when the screen closes goes back into the inventory, or —
  with no room — onto the ground (`_stowCursor`; `WorldJS_dropItem`, which
  until now nothing listened for: what did not fit after a craft was gone).
- **Crafting keeps its place.** The list is drawn again after every craft
  (what can be made has changed); the recipe that was chosen stays chosen
  (`_selectedRecipeId`), with the list scrolled where it was. Recipes are
  told apart by their `id`, not by what they make. **A crafting table makes
  what hands make too** (`STATION_ALSO`).
- **A chest holds things**: twenty-seven slots, shown as part of the
  inventory screen (`openChest`; a slot of type `chest`), so every slot does
  what the inventory's do; shift-click sends a stack across. (A chest used to
  open the crafting panel, with nothing in it.) `world.js` keeps them
  (`window.__wwChests`): by where the chest stands, the owner's game saving
  them with the world (`containers.json`, `GET` / `PUT
  /api/worlds/:id/containers`, a second and a half after a change and with
  every save). Anyone else in the world asks the owner's game for a chest to
  open it (`chest?`) and is shown nothing until it has answered; a chest that
  is changed is said whole to everyone (`chest`), so whoever has it open sees
  it change. Broken, it spills what was in it — in the game of whoever broke
  it, who asks the owner's game for it first if it is not theirs
  (`chestTake` / `chestTaken`).

### The creative inventory (`main.js`: `_creativeEntries`, `_creativeSort`)

Shelves, not a heap. Every entry is put on one of `CREATIVE_SHELVES` —
Natural, Building, Tools, Food, Materials — and given its
place there; a row of buttons picks a shelf, and **All** shows every shelf
under its name. A search looks on all of them. (It was every item in the order
its file happened to load: stone beside a gold sword beside raw pork.)

- **By what a thing is**, from its own data: an item's `type` (food; tool,
  weapon, armor, ammo, quiver: Tools); for a block, `interactType` or
  `light` (Tools), natural ground and what grows (`blend`, `terrainType:
  "mesh"`, liquids, logs, leaves, ores: Natural), else Building (blocks
  first, then the things that are not cubes). There were eight shelves:
  Building and Decoration are one now, and Tools, Useful and Combat another;
  an item that names one of the old shelves goes on the one it became part
  of (`CREATIVE_MERGED`). An item with
  no block is a material. An item may say for itself: `"category"` in its
  JSON, a shelf's name (`wood_log` is on Natural: it is the wood block).
- **In an order**: tools and weapons by kind and then by what they are made
  of (`CREATIVE_TIERS`: wooden, leather, stone, iron, gold); armor by
  material and then head to foot; natural blocks by `CREATIVE_NATURE` (earth,
  sand, rock, ore, the cold, wood, leaves, what grows) and then by id; a meat
  raw and then cooked.
- **A block is listed as itself** unless an item is that block as a thing to
  hold (its namesake, or an item with a `category` that the block drops).
  What merely comes out of a block is a material: coal, raw iron and gold and
  a ball of clay are on Materials, and the ores and clay are blocks on
  Natural. (They were left out: coal stood in for coal ore.)
- A shelf with nothing on it — a pack with no food — has no button.
- **Worked out once.** The entries are worked out once for a set of
  definitions (`_creativeCache`) and each slot is made once and put back
  each time the grid is drawn (`_creativeSlot`): with a thousand blocks,
  doing both on every opening took a frame or more.
- A `variant` block (a stair turned another way, an open door, flowing water)
  is not listed: its item puts it down. The families written by
  `tools/gen_decor.mjs` each say their shelf (`category`), and stand on it in
  the order of their ids.

### Chat and commands (`src/chat.js`, `engine/Commands.js`, `world.js`: *Chat and commands*)

**T** opens the chat (`/` opens it with a command begun), **Enter** says the
line, **Esc** puts it away; Up and Down bring back what was said before. A
line is shown to everyone in the world as **(Name)** and then what was said;
what the game itself says — someone joined, what came of a command — has no
name and is gold. Lines fade after ten seconds and are all there again while
the box is open. Everything is put on the page as text, never as markup.

- **The box is a menu as far as the pointer goes** (`_menuOpen`): the game
  plays on behind it, `closeAnyMenu` closes it, and closing it takes the
  pointer back. The key that opens it is not typed into it; a number typed in
  any text box no longer changes the hotbar slot.
- **Chat** goes to everyone (`{ t: 'chat', text }` on the line all hear) and
  is shown under the name the session has for whoever sent it. One line, no
  control characters, 200 characters (`cleanChat`).
- **Commands are run in one game: the world's owner's.** A guest's command
  goes there as it was typed (`cmd`); that game looks at who sent it and
  whether they may, and does it (`CommandRunner.run(actor, text)`). What a
  command does to the world the others see as they see anything the owner's
  game does — the clock and weather (sent at once), a block, a mob. What it
  does to a player their own game does (`act`: mode, place, what they are
  handed, healed, killed), on the owner's game's word and nobody else's. What
  came of it is said to everyone (`sys`), or to the one who asked.
- **Operator status.** Most commands need it. The world's owner always has
  it, and gives it to a player in the room — **Make operator** beside them on
  the Players panel, or `/op <player>` — and takes it away (`/deop`). It is
  kept with the world by who the player is, not by what they are called
  (`ops`: `[{ key, name }]` in `world.json`, through
  `PUT /api/worlds/:id/settings`), so a change of name neither loses it nor
  hands it to somebody else of that name. Every game is told who the
  operators are, to show it on the panel.

| Command | Does | Operators only |
|---|---|---|
| `/help [command]` | The commands the player may use, or how one is used | |
| `/list`, `/seed`, `/ops` | Who is here, the world's seed, who is an operator | |
| `/say <text>` | An announcement | yes |
| `/op <player>`, `/deop <player>` | Give and take operator status | yes |
| `/kick <player>` | Send a player away (see *Sending a player away*) | yes |
| `/pvp <on\|off>` | Whether players can hurt each other (`/pvp` alone says) | yes |
| `/time set <day\|noon\|sunset\|night\|midnight\|0-24>`, `/time add <hours>` | The time of day; `add` moves the days played too, past each midnight either way (`/time` alone says the hour and the days played) | yes |
| `/weather <type>` | A weather type now, or `dynamic` (what the land would have); with the Weather Cycle on it changes on from there (`/weather` alone lists them) | yes |
| `/gamemode <survive\|build\|ghost> [player]` (`/gm`) | A player's mode (the old words work too) | yes |
| `/tp <player>`, `/tp <x> <y> <z>`, `/tp <who> <player>`, `/tp <who> <x> <y> <z>` | Move a player; `~` is where they are | yes |
| `/give <item> [count] [player]` (or the player first) | Hand over up to 640 of an item | yes |
| `/heal [player]` | | yes |
| `/kill [player \| selector] [mob \| tag \| arg=value …]` | Kill players or mobs (below) | yes |
| `/summon <mob> [count]` | Up to 16, round whoever asked | yes |
| `/setblock <x> <y> <z> <block>` | `air` removes one | yes |
| `/settings`, `/settings <setting>`, `/settings <setting> <value>` | See or change the world's own settings, as its World Settings screen would — `name`, `gamemode`, `difficulty`, `daylightcycle`, `weathercycle`, `pvp` (and the names Minecraft gives some: `dodaylightcycle` …) — saved with the world and put to work at once (`setSetting`) | yes (the world's owner, or an operator) |

A player is named by their name in any case, or by the one name it begins; a
name with a space in it goes in quotes. `Commands.js` knows nothing of the
game: it reads a line, checks it, and calls the `api` object `world.js`
hands it (`_commandRunner`), which is why it runs in a test. **Adding a
command** is a row in `this.commands` and a method.

**`/kill` takes target selectors**, as Minecraft writes them (`parseSelector`,
`CommandRunner._select`): `@a` every player, `@p` the nearest player, `@r` a
player at random, `@e` every player and mob, `@n` the nearest of them, `@s`
whoever asked — "nearest" from where the command is run, so `@p` and `@n`
are whoever asked unless the arguments leave them out (`@n[type=!player]`),
and `@e` kills them too, as in Minecraft. Arguments go in brackets
(`@e[type=cow,distance=..20,limit=3,sort=nearest]`), or as words after the
selector — a mob (`/kill @e pig`), `player`, a tag, or `arg=value`:

| Argument | Takes |
|---|---|
| `type` | `player` or a mob; `!` leaves it out, and may be given more than once |
| `name` | a player's name; a mob's name is its kind |
| `tag` | what a mob is and is doing (`MOB_TAGS`): `passive` `defensive` `aquatic` `land` `fleeing` `angry` `grazing` `hurt` |
| `distance`, `health` | `10`, `..10`, `5..`, `5..10` (health: mobs only, and not another game's, whose health is not known here) |
| `x` `y` `z`, `dx` `dy` `dz` | where distance is measured from; a box from there (a block more each way, as in Minecraft) |
| `limit`, `sort` | how many; `nearest` `furthest` `random` `arbitrary` |

The selector's arguments make a filter of plain data (`entityMatches`). The
owner's game kills what matches of the mobs it has — its own and those it is
shown (`EntityManager.commandList`, `killById`: a blow past any health, so a
mob another game runs is killed there, and drops what it would) — and the
players (`act` `kill`). When every match is wanted (`@e`, no `limit`) each
other game is sent the filter too (`act` `killmobs`) and kills the mobs it
runs that match: those round a player far from the owner's are not shown to
it. The announcement counts only what the owner's game knew of.

### Structures (`world.js`: *Structures*; `main.js`: STRUCTURES; `engine/StructureFile.js`)

The user, 2026-12-05: "Add a structure post that allows users to interact
with it and copy structures … using a custom file format that Wonder World
will understand. In the near future, we'll add GamePack support for these
files." A **Structure Post** (block 1250, `interactType` `structure`; 4 planks,
2 iron ingots and glass at a crafting table) opens a screen
(`#StructureScreen`) when used. The screen (the user, 2026-12-08: "a more
enhanced and user friendly UI. The Post info should be on the left of the
screen with a detailed (textured) view of what's inside the box on the right … Note that no scrolling is allowed …
Add a save and build mode") is the whole screen: the post's panel on the left
(`.structSide`), the picture on the right (`.structView`), nothing that
scrolls. Two modes, tabs at the top of the panel (`_structSetMode`, kept with
the post; `.structOnlySave` / `.structOnlyBuild` are shown by
`#StructureScreen[data-mode]`):

- **Save mode** is about the box: a name, the corner and the size, **Copy**
  (what is in it becomes the structure held) and **Save to File**.
- **Build mode** is about the structure held: its name and size, **Load
  File…**, the corner, **Build its air too**, **Join at a connector** and
  **Build Here**. Loading a file goes to Build mode.

The rest:

- **The box**: its corner as X, Y and Z from the post, and in Save mode its
  size, each a box for a whole number with arrows (`.intIn`, `.intArrows`: a
  click a step, Shift ten, held it repeats — after 0.38 s, every 75 ms, then
  every 30: `_structStepper`), with no limits on what may be typed (the user:
  "There should be no limit to the int input (only just don't allow a
  structure to generate or save if it's not within the player's normal render
  distance)"). What may be copied, saved or built is a box inside the world's
  height and wholly within the player's render distance — every chunk of it
  within `renderDistance` of the player's chunk, and loaded (`_structBox`,
  `_structNear`; `__wwStructure.boxProblem` says why not, and the buttons wait)
  — and no bigger than `STRUCT_MOST` (528 × 640 × 528: render distance 16 and
  the world's height) or `STRUCT_CELLS_MOST` (16.7 million blocks). In Build
  mode the box is the structure's size. Under the inputs, the box in the
  world's coordinates and how many blocks it holds (`#structWhere`). What was
  set at a post is kept with the player's settings, by world and place (the
  last 64 posts); a new post starts from the last one used.
- **The outline, kept** (the user: "a feature that allows players to see the
  bounding box lines even when not using the block. This allows users to
  build and edit structures properly"): with **Show the outline in the
  world** on, the post's box stays outlined after the screen is closed, for as
  long as the post stands (`_structPins`, `_drawPins`, four times a second:
  light blue where nothing is in front of it, faint through what is). It is
  kept with the post in the settings (`pinBox`) and handed to world.js as a
  world opens (`_structSyncPins`). While the screen is up the box is outlined
  anyway.
- **Copy** takes what is in the box as a structure: the names of its blocks
  (not ids: a GamePack's may differ) in runs, a layer at a time. **Save to
  File** copies it and writes it as a `.wwstruct` (the save window, else a
  download); **Load File…** reads one. The structure held is this game's and
  stays across worlds: copied in one, built in another.
- **Build Here** builds the structure held with its low corner at the box's,
  a few milliseconds a frame (`STRUCT_BUDGET_MS`), drawing the chunks it
  touched again when done; **Build its air too** says whether its air clears
  what is there. In Build mode only (the game mode: `CREATIVE`), and with
  others in the world the host's and the operators' only. It goes to the
  other games as one message in parts (`struct`, `STRUCT_PART` 40,000 base64
  characters, protocol 6; at most `STRUCT_PARTS_MOST` 512 of them — a
  structure that packs to more is built only in this game), each building it
  for itself — a message a block would be tens of thousands.
- **The file** (`StructureFile.js`): one JSON object, gzipped —
  `{ format: "wonderworld.structure", version: 1, name, size, offset,
  palette, blocks, game, created }`, `blocks` runs of `[n, i]` over the
  palette, x fastest, then z, then y. JSON not gzipped is read too. Nothing in
  one is trusted (`decodeStructure`, `unpackStructure`): every part checked,
  at most 64 MB packed (`STRUCT_FILE_BYTES`) and 160 MB unpacked
  (`STRUCT_JSON_BYTES`), no more blocks than `STRUCT_CELLS_MOST`, an offset
  within `STRUCT_REACH` (1000), names of blocks the game does not know left
  out where it is built (and said).
- Not copied: what is in a chest (a chest is built empty). Not turned: a
  structure is built the way it was copied.
- **The picture** (`StructurePreview.js`, `#structPreview` on the right; the
  user, 2026-12-07, and on 12-08 "a detailed (textured) view of what's inside
  the box"): in Save mode what is in the box now (looked at again every 2 s,
  at most once in 300 ms), in Build mode the structure held, as a little model
  on a renderer of its own that turns slowly — drag or the wheel, or ↺ ↻ + −,
  and it waits 4 s before it turns by itself again. **It wears the blocks' own
  textures**: the world's texture array is copied into the picture's renderer
  (`__wwStructure.preview` hands its texels and each block's top, side and
  bottom layers), crisp up close and mipmapped far off; leaves, glass and
  plants cut out; water and ice see-through, water 7/8 of a block high. A
  block that is not a cube is drawn as its boxes (`BlockShapes` `pick`, else
  `hit`; for at most 60,000 of them in a box), a slab as half a block, a plant
  as crossed cards, every face shaded by the way it looks. Only faces with no
  cube against them are made, at most `MOST_QUADS` (400,000); a box of more
  than `STRUCT_PREVIEW_MOST` (2.1 million) blocks is not pictured (the outline
  in the world shows it). It draws only while the screen is up.
- **Connectors** (`STRUCTURE_CONNECTOR`, block 1251; the user, 2026-12-07: "an
  invisible post (until you're holding the item in your hand) that allows
  pieces of structures to connect"; 2 sticks, an iron ingot and glass at a
  crafting table make 4). A block with nothing drawn and nothing to stop a body
  (`BlockShapes` `connector`). While its item is in the hotbar slot or the
  offhand, the connectors within `CONN_REACH` (48) are shown as posts of violet
  glass (`_drawConnectors`: one instanced mesh, at most `CONN_MOST` 512) and can
  be aimed at, mined and built against; otherwise the crosshair passes through
  them (`_inDrawn`) and a block put down there takes their place
  (`_replaceable`). world.js keeps those in the loaded land (`_connectors`: by
  each chunk's palette as it comes, and by every edit). A structure copied with
  connectors in it keeps them, and with **Join at a connector** on (Build
  mode; the default) it is built with one of its connectors on one in the world within
  40 blocks of the box — the pair that moves it least from the box
  (`_structJoin` in main.js) — and the outline shows where. So pieces made to
  meet, a room and a corridor, a tower and its wall, line up exactly.

`test/structure.test.mjs`: a structure through the file and back; files that
are not one, too big, cut short or lying about their size refused.

### Export World and Import World (`server.js`: *Export and import*; `main.js`)

A world as one file, `<name>.wwworld`, to keep somewhere or hand to someone.

- **Export** is in a world's options. The game asks where to put the file
  first (`showSaveFilePicker`, while the click still counts) and then writes
  `GET /api/worlds/:id/export` into it as it arrives. Where there is no such
  window to ask with, the file is handed over as a download.
- **Import World** is on the list. It asks where the world is
  (`showOpenFilePicker`, else the hidden `<input type="file">`), then **the
  file is scanned** (`POST /api/worlds/import/scan`, which keeps nothing) and
  the player is shown what it is — name, mode, seed, saved chunks, size — or
  told what is wrong with it. Only on Yes is it sent again to
  `POST /api/worlds/import`.
- **An import is always a new world**: a new id, and "(Imported)" after its
  name if that name is taken. It never replaces a world that is here.
- **The file**: `"WWEX1\n"`, a u32 length, a JSON header
  (`{ app, version, exported, world, files: [{ path, size }] }`), then every
  file's bytes in that order — the world's folder as it is on disk. Regions
  are gzipped already, so it is not compressed again and is streamed out file
  by file. Only what a world's folder is known to hold goes in or comes out
  (`WORLD_FILE`: its JSON files — `mobs.json` among them — the screenshot,
  `players/*.json`, `regions/<x>,<z>.wwr`).
- **Nothing in a file is trusted** (`scanWorldFile`, run by both routes):
  every path against `WORLD_FILE` (so none can leave the folder), the sizes
  against the file's length, `world.json` against this build's world format
  and height, every JSON file parsed, and every region gunzipped and decoded.
  A file from a newer export version is refused by name. A refused file
  leaves nothing behind; `world.json` is written last, so a world cut off
  half way is never listed.
- The whole file is held in memory on the way in (up to 2 GB, twice: the scan
  and the import). The routes are the owner's: a guest from the network
  reaches neither.
- `openMessage(title, text)` is the confirm popup with one button (OK).

### The map (`main.js`: *THE MAP*; `world.js`: *The map*)

A map in hand, used, shows the land from above (`#MapScreen`): the sheet of
it the player is on — a square of the world, 128 samples a side, at one of
three scales (256, 1024 or 4096 blocks across) — with north up, the player as
an arrow, and the other players, the world's spawn and the player's bed
marked; they move while it is open. The land is the generator's, sampled by a
worker the way a far-terrain tile is (`mapTile` → four `farTile` jobs, `mergeWater` →
`ww_mapTile`), shaded by its slope: nothing has to be loaded for it, and what
players have built is not on it.

### Error reports (`main.js`: *REPORTS*; `server.js`: *What went wrong*)

When something goes wrong it is written down, so that afterwards there is
something to go on. **Settings → Game → Error Reports** lists the recent
ones, newest first — what, when, in which version, where (the menus, loading,
in a world) and, under *Details*, the stack — to read, **Copy All** or
**Clear**. Nothing is sent anywhere: they are the player's to pass on.

- **What is caught** (`reportProblem`): an error nobody caught (`error`), a
  promise nobody caught (`unhandledrejection`), the graphics failing to start
  (`ww_fatalError`) or being taken away (`webglcontextlost`); and, by the
  launcher, the game window's process dying and an error in the app itself
  (`render-process-gone`, `uncaughtExceptionMonitor` — only watched: what
  Electron does about them it still does).
- **Where they are kept**: `user/reports.json` under the data directory,
  through `GET` / `POST` / `DELETE /api/reports` (`addReport`): the last 60,
  each cut to size, the same one in a row counted (`×3`) and not repeated. A
  page sends at most forty in a sitting — an error every frame is not sixty a
  second. A guest from the network cannot reach them; theirs are kept in
  their own browser.
- A new place that can fail in a way worth knowing calls `reportProblem(kind,
  message, stack)`.

### Screenshots (`world.js`: *Screenshots*; `server.js`: *Screenshots*)

F2, Screenshot in the pause menu, or a controller's View button: the next
frame is drawn at the screen's own resolution (`devicePixelRatio`, up to 2,
whatever Resolution says), without the hands or the glow on the block looked
at, copied in the task that draws it, and kept as a PNG by the game's own
server (`POST /api/screenshots?world=<name>`) in `user/screenshots/` under
the data folder, named after the world and the time. The HTML (menus, HUD)
is not in the canvas, so it is not in the picture. The screen flashes
(`ww_screenshotTaken`). Pause → Screenshots Folder opens the folder in the
desktop app (`setShellHandlers`: the launcher's `shell.openPath`); a browser
is told where it is. A guest from the network (whose page is someone else's
server) is handed the picture as a download.

### Release notes (`ReleaseNotes.txt`, `main.js`: *RELEASE NOTES*)

What this version added and fixed is `ReleaseNotes.txt`, beside the game (it
is packaged with it): a little Markdown — a `# title` line that names the
version, `### sections`, `- items`, `**bold**`. `GET /api/release-notes`
hands it over as `{ version, notesVersion, text }`: the version running, and
the one the file's first line names.

- **The file is the whole history**, newest first, with a line of three
  dashes (`---`) between one version's notes and the next
  (`splitReleaseNotes`). Each part begins with its own `# title` line. A part
  with nothing under its title — the next release, not written yet — is left
  out everywhere.
- **Settings → Game → Release Notes** shows all of it (`showReleaseNotes`,
  `#ReleaseNotesScreen`): a box a version (`.releaseNotesBox`), each under
  its title. It is drawn as elements (`renderReleaseNotes`), so the file's
  text is only ever text.
- **The first time a newer version is played it comes up by itself**, over
  the title, as *What's New* (`maybeShowWhatsNew`, from `enterGame`). The
  game keeps the last version played with the player's settings
  (`lastVersion`; it survives Reset to Defaults) and compares
  (`versionNewer`: semver precedence, as the launcher's `isNewerVersion`).
  A player with a name but no version on record came from a version that kept
  none, and is shown it; someone starting for the first time is not. Going
  back to an older version shows nothing, and is recorded.
- **Only this version's part is shown that way** (`notesForThisVersion`: the
  part whose title names the version in `package.json`), in one box, with
  nothing of the older ones. If the file has no part for this version, or
  nothing is written in it, the pop-up stays away (Settings still shows the
  rest). So a release is: bump the version, and write the notes at the top of
  the file under the same number, with `---` under them.
- The test writes a notes file of its own (`WW_RELEASE_NOTES` names the file
  the server reads), so it does not depend on what the real one says. The
  other tools that open the page as a named player (the benchmarks, the
  screenshots, the browser tests) point it at no file, so that *What's New*
  does not come up over what they are looking at.
- Not for a split screen's further panes or a guest from the network.

### The Character screen (`src/scripts/Character.js`)

A Mii-like editor of the look that goes with the name. A tab for each part of
it — Face, Hair, Eyes, Brows, Nose, Mouth, Ears, Facial hair, Body, Top,
Outerwear, Bottoms, Shoes, Gloves, Hats, Face wear, Neckwear, Back — with a
picture of its own; in each, the choices as **pictures with their names**,
the colours as patches, and the sliders. It is built from `EDITOR`
(`QuiddleLooks.js`: the tabs, their groups, how the figure is framed); the
test holds it to every choice, once. A choice shows on the figure at once
(at most every 80 ms while a slider moves, and only once its layers have come:
until then it shows the last), and is kept a third of a second after the last
change (`settings.skin`, and with the name).

- **Pictures.** The face's own parts — eyes, brows, mouths, marks, make-up
  (`DRAWN_TILES`) — are drawn by the screen with QuiddleFace's `drawPart`, the
  functions that draw them on the head, on the look's own face and in its
  colours, a few a frame, and kept by what they show (`drawn`). Every other
  choice is a cell of a sheet rendered beforehand by the game's own renderer
  (`npm run quiddleicons`: `ICONS` says each key's look and framing;
  `data/textures/UI/quiddle/<key>.png`, 8 cells of 128 px to a row). **Run it
  after a change to the shapes or their textures**, or the pictures show them
  as they were.
- **The figure** turns slowly in the whole view and is framed for what is
  being chosen (`VIEWS`): the face from the front for eyes, brows, mouth and
  face wear, three-quarter for hair, nose and hats, from the side for ears,
  the feet, the hands, from behind for the back. "Whole figure" steps back;
  drag, or ↺ ↻, turns it.
- **Surprise me** and each tab's **Shuffle** choose as `randomQuiddleLook`
  does with `free` (any colour, any face, anything worn that goes with the
  gender: `QUIDDLE_ONLY`); a Shuffle keeps the gender and changes only its
  tab's choices. Changing the hair's colour changes the brows' with it, if they
  were the same.
- **A controller**: LB / RB step through the tabs, LT / RT turn the figure, the
  ring moves over pictures, patches and sliders (left / right move a slider).


---

## GamePacks (`server/gamepacks.js`, `engine/GamePackData.js`, `GamePacks.js`, `engine/Assets.js`)

The game's own definitions (`data/blocks/`, `items/`, `biomes/`, `entities/`,
`recipes/`, `terrain/`) are loaded once at startup, in one answer
(`GET /api/data/bundle`: every file's JSON, in the manifest's order, read
afresh each time — about 90 ms for the ~1,450 files) and merged in that order
(`loadFromManifest`, first of an id wins), into `mergedGamePackData` in
`main.js`, which goes to `world.js` in `startWorldLoad` and from there to the
workers' `init`. A server without that route has them fetched 24 at a time.
A pack that lacks a block the generator asks for gets a similar block
(`blockIdOf`). The engine owns all generation algorithms: data only, no code.

**A GamePack is played with a world**, not with the game: a world names its
packs (`packs` in its `world.json`, chosen in New World or the world list's
World Settings), and only while that world is open is the game changed by
them. Settings → Game → **GamePacks** lists this machine's packs, imports one
from a .zip, deletes one the player added, and opens the folder they are in.

### What a pack is

A folder — the game's own `gamepacks/` (shipped, read-only in the desktop
app) or the player's `user/gamepacks/` under the data folder, where Import
puts them; one there with the name of a shipped one is used in its place —
laid out as `data/` is:

```
My Pack/
  pack.json                    { "name", "version", "author", "description" } (optional; gamepack.json is read the same way)
  blocks/*.json  items/*.json  biomes/*.json  entities/*.json  recipes/*.json  terrain/*.json
  textures/…                   stands in for data/textures/… : textures/blocks/Stone.png repaints stone
  sounds/<folder>/<name>_<n>.ogg   stands in for the game's takes of <name>; a new name is a new sound
```

- **A definition with the key of one of the game's changes only the fields it
  names** (`{ "id": 3, "hardness": 9 }` makes stone harder), shallowly — a
  `textures` object it names is its whole. `"replace": true`: the whole
  definition is the pack's. `"remove": true` takes one away — anything but a
  block, whose id may be in saved land. A new key is a new thing and must be
  whole (a block needs its `name`, and an id of its own: 3000 and up is clear
  of the game's families). Keys: blocks and items and entities and recipes by
  `id`, biomes and terrain by `name` (`KEY_OF`).
- **Several packs: the first in the world's list has the last word**
  (`mergePacks` lays them from the last to the first).
- **Files stand in by path** (`engine/Assets.js`): everything that fetches a
  texture or a sound asks `assetUrl("data/…")` first — block textures
  (`_buildBlockTextureArray`), the inventory's pictures (`itemTextureSrc`,
  BlockIcons), mob textures and `layers.json` (MobModels), sounds
  (`Sound.setPackSounds`), the Character screen's pictures, and the page's
  own images of `data/textures/UI/` (`_swapPageImages`: hearts, logo). A
  block's texture file of a new name gets a texture-array layer as any does
  (255 at most, 233 used by the game).
- **A new creature** wears one of the game's models (`"model": "cow"`) and,
  with `"skin": "zebra"`, textures of its own: each of the model's layers
  `cow_<n>` is the pack's `textures/entities/zebra_<n>.png` where it has one
  (`MobModels._skinned`), laid out as the model's own file (`layers.json`
  of the layer it stands for). Its sounds are `zebra_idle`, `zebra_hurt`.
- **The older `gamepack.json` packs** (HD, Minecraft, Pre-Release) are read
  for their name and their files. The lists of blocks and biomes in one are
  whole copies of the game as it was then, not changes, and are not taken:
  laid over the game now they would undo its blocks and biomes.
- **Checked, all of it** (`GamePackData`): only pictures, sounds and JSON
  are kept (`PACK_FILE`: png jpg webp gif ogg wav mp3 m4a flac json — no svg,
  html or script), paths stay inside the pack and the game's data, a
  definition's key has the game's shape, texture names and an item's `icon`
  stay among the game's textures (no URL elsewhere), nothing in a definition
  reaches an object's prototype, and sizes are capped (`PACK_LIMITS`: 4,000
  files, 32 MB a file, 256 MB a pack, 64 KB a definition). What fails is left
  out and listed as a problem on the GamePacks screen. A file the same as the
  game's own (by SHA-256) is left out too: it changes nothing, and nobody need
  download it. A pack is read when asked for and again when a file in it
  changes (looked at at most every 2 s), so a pack maker sees a change the
  next time the world is opened.
- **Import** (`POST /api/gamepacks/import`, `readZip`): plain zips, stored or
  deflated (not encrypted, not Zip64), each entry no larger than it says; a
  zip of the pack's folder is the pack; anything a pack may not hold is left
  out; one of the same name the player added before is replaced.

### Playing a world with packs (`main.js`: *GAMEPACKS*)

`startWorld` lays the packs down first (`preparePacks`) and only then starts
the world (`_startWorldNow`); `leaveWorld` lets them go (`dropPacks`).
`GamePacks.activate` merges the definitions over the game's own
(`gamepacks.base`, kept at startup) and sets the files' URLs; `_packsChanged`
puts the merged definitions in `mergedGamePackData`, forgets the creative
inventory's entries and redraws the item pictures (only the shape icons of
blocks a pack changes, or whose textures it repaints, are drawn again: the
game's own are kept in `_shapeIconsBase`). A world without packs starts as it
always did, at once.

| Who | Where the packs come from |
|---|---|
| This machine's world (and the further panes of its split screen) | This machine's server, as they are (`useLocal`). A pack the world names that is not here: the player is asked whether to play without it |
| A guest from the network | The host's server — the page came from there, and the middleware lets a guest read the open world's packs and nothing else. They are told which packs and how big (`#PackPrompt`), and choose: **Download and Join** fetches every file into memory first (`fetchAll`, blob: URLs, with a bar), or **Cancel** sends them back with a word why |
| A guest of an online game | The host's game, through the room, at the door (below) |

### Online (protocol 5)

Every game says which packs it plays with (`gp`: `packsKey`, a fingerprint of
the packs' ids and versions in order). A host whose world has packs turns away
a game without them with the refusal `packs` and an **offer**
(`GamePacks.offer`: the packs' names and sizes, and the fingerprint and size
of an index); `OnlineSession.enter` hands it to `onPacks` (`main.js`:
`onlinePacks`), which asks the player and downloads, and the game knocks
again with its new `gp` and `content`. The content check is as it was: the
packs' blocks and biomes are part of what a world is made of. The lobby lists
a room by the game's content without packs (`baseContent`), so a public room
with packs is shown to games that can download them.

**Sent as little as can be** (Ably bills every 5 KiB a message begins and caps
an account at about 1.2 GiB an hour):

- One **index** first: every pack's definitions and list of files, as one
  gzipped JSON — definitions compress about tenfold together.
- **Only the files this game has not got**: each is checked against its
  SHA-256 and kept in IndexedDB (`cache`: a week at most, 256 MB, the oldest
  first out; in the desktop app the page's origin, and so the cache, is new at
  each launch). A game that joins again, or a second player of its split
  screen, downloads nothing.
- **Each file as small as it goes**: gzipped where that saved 3% or more (the
  server works it out once: JSON, WAV); pictures and Ogg, compressed already,
  as they are.
- **Small files together**: one ask wants up to 1 MiB, of as many files as fit
  (`pb`: `[[hash, from, length], …]`), answered in messages of exactly twelve
  billing units (`PACK_PART_BYTES`) — a 1 KB texture does not cost a message
  of its own. A file over half a MiB comes in 1 MiB asks of its own.
- **On a line of its own** (`_paced` lanes, `RATE.PACK` 80 ms: about 750 KiB a
  second, under Ably's 1 MiB a channel), so a download never holds up the
  chunks another guest is waiting for.
- A game at the door may ask for pack bytes and nothing else (`_onUp`), no more
  than 1 MiB an ask and a few downloads' worth in all, and not if it was sent
  away.

In the test (`test/gamepacks.test.mjs`) a 1.49 MB pack travelled as 1.34 MB
and was billed 273 units of 5 KiB, where 261 is the least those bytes could be.

---

## Desktop App (`electron/main.js`, `electron-builder.yml`)

The packaged app boots the bundled Express + WebSocket server in-process, then
opens a window pointed at it.

- **Sound may start without a click** (`autoplay-policy`), so the menu music
  starts with the game; a browser makes a page wait for the first click.
- **The music is not the system's media** (`disable-features=
  HardwareMediaKeyHandling,MediaSessionService`): Chromium would list it in
  Windows' media controls and take the keyboard's play/pause key for it, and
  the music's own check for other media playing would find it (see *Sound*).
- **The server binds an OS-assigned port** (`PORT=0`) on **loopback only**
  (a second listener, for guests, only while a world is open to the network:
  see *Playing together*). A
  fixed 3000 meant the app failed to launch with no window and no message
  whenever anything else held that port, and binding all interfaces exposed the
  world-save API to the whole network. The launcher reads the real port back
  from `serverReady` — nothing may assume a port number, including the client,
  which derives its URLs from `location.origin`.
- **Startup failures surface** via `dialog.showErrorBox` instead of a silent
  `app.quit()`.
- **The launch is written down** (`launcher.log` in `logs/` under the data
  folder — on a Mac `~/Library/Application Support/Wonder World/logs`, and Help →
  Show Launch Log finds it; the launch before is `launcher.old.log`): the
  system and its graphics, the server starting, the page loading, failing or
  shown, the game's processes that die (`child-process-gone`: the graphics
  process is the usual one), and the page's first errors. Every error box names
  the file. Some Macs opened the game to nothing — running, no window — and
  there was nothing to go on.
- **Nothing waits for ever.** The window is shown when the page has drawn
  (`ready-to-show`) or after `SHOW_WITHIN_MS` (5 s) regardless; it used to wait
  for that event alone, and a page that never got that far left an app with no
  window. A page that fails to load is tried again (`LOAD_RETRIES`), then said
  to (the server is this machine's own, so it is security software in between).
  A server that has not started in `SERVER_PATIENCE_MS` (45 s) brings a
  question — keep waiting, or quit.
- **Closing the window quits, on a Mac too.** It used to stay in the Dock with
  no window, as an app with documents does: a game that looked running and was
  not playable.
- **The Mac app is universal and signed ad hoc** (`identity: "-"`,
  `hardenedRuntime: false`): one app with an Intel and an Apple silicon half,
  sealed whole with a signature of nobody's. It was not signed at all
  (`identity: null`), which left Electron's own signatures in it broken by
  every file electron-builder changes — "damaged" to Gatekeeper, with no way
  past but the Terminal; now a downloaded copy is only "from an unidentified
  developer", which System Settings → Privacy & Security → **Open Anyway** lets
  through (Control-click → Open on macOS 14 and older). The hardened runtime is
  off because it lets a process load only code of its own team, and an ad-hoc
  signature has none: Electron's framework would be refused. The release
  workflow checks the app in the built dmg — every piece of machine code has
  both halves (`lipo -archs`), and `codesign --verify --deep --strict` passes —
  and fails the release if not.
- **No application menu on Windows and Linux** (`Menu.setApplicationMenu(null)`).
  Its bar was hidden but its shortcuts were live: Ctrl+W closed the window
  mid-game and Ctrl+R reloaded it. An unpackaged run keeps F12 /
  Ctrl+Shift+I for the developer tools. In a browser Ctrl+W is the browser's:
  a page is not asked — which is one reason crouch is not on Ctrl.
- **It runs on the discrete GPU** of a dual-GPU laptop
  (`force_high_performance_gpu`). Chromium otherwise puts WebGL on the
  integrated GPU even for a `high-performance` context. On an Intel iGPU + RTX
  2050 laptop that switch took the Normal preset from ~160 to ~440 fps and Pro
  from ~105 to ~160 (`BENCH_GPU=discrete npm run bench:render` reproduces it).
  The browser build cannot choose; players there can assign their browser to
  the high-performance GPU in Windows' Graphics settings. Windows only: a Mac
  chooses for itself, and the switch was one more way for an older Mac's
  graphics to fail.
- **Window geometry persists** to `window-state.json` in `userData`, and a saved
  position that no longer lands on a connected display is discarded. F11 toggles
  fullscreen.
- **Updates** — see the section below.
- **The installer is not code signed.** See the comment block in
  `electron-builder.yml` for what to set (`CSC_LINK` / `CSC_KEY_PASSWORD`).
  Until then Windows SmartScreen warns on every install.

### Chunk persistence (`server/server.js`)

Three layers keep loading a saved world faster than regenerating it. All three
matter — dropping any one puts the cost back.

1. **Regions are cached decoded, in memory**, keyed by world + region coords
   under a byte budget (`REGION_CACHE_MAX_BYTES`, 96 MB) with LRU eviction.
   Previously every chunk request decoded the whole region file again, so the 64
   chunks in one region meant 64 full decodes of the same data, serialised behind
   the region lock. That made loading a saved world **~13x slower than
   generating it from scratch** (31 ms/chunk vs 2.3 ms).
2. **The region file is a flat binary blob** (`WWR3` magic, with the height of
   its chunks), gzipped. The old format was JSON with base64-encoded indices,
   which inflated the payload by a third and made each read a multi-megabyte
   string parse. Decoding is 2.3x faster and files are ~38% smaller. Legacy
   JSON regions and `WWR2` (no height: 448) are still read transparently and
   get rewritten as `WWR3` on the next save.
3. **A `chunk-index.json` sidecar lists saved chunk keys.** `getManifest` used to
   decode every region file in the world just to enumerate keys — a full-world
   scan on every open, growing with how much the player had explored. Worlds
   without an index are scanned once and then get one written.

**And it never holds up the window** (the desktop app runs the server in the
same process; 2026-12-06, looking for the CPU spikes). A region is read and
written with `fs.promises`, compressed at gzip level 4 (`REGION_GZIP`: the
default 6 took 126 ms for a region of 640-high chunks, which is written whole
every second or so while new land comes in; 4 takes 46, for a file a tenth
bigger), and the index is written in the background, one write at a time per
world with every key added meanwhile (`_writeIndex`). It was written
synchronously after every save that added a key: every second while new land
came in, the list of every chunk ever saved.

Measured on 225 chunks of real terrain, cold process:

| | before | after |
|---|---|---|
| load saved chunks | 31 ms/chunk | 0.89 ms/chunk |
| `getManifest` | 115 ms | 7 ms |
| generate fresh (reference) | 2.67 ms/chunk | — |

Entries are replaced wholesale rather than mutated in place, so a reader always
sees a consistent region and cache hits need no lock. `npm run bench:load`
re-runs this measurement; `test/persistence.test.mjs` covers round-trip fidelity,
the legacy format, the wrong-world-height rejection, and a first save at render
distance 16.

**A save goes in messages of at most 8 MB** (`SAVE_BATCH_BYTES` in
`engine/WorldClient.js`, about seventy chunks each). It used to be one message
of every loaded chunk, and the server's WebSocket takes nothing over 100 MiB
(the `ws` default): past about 900 chunks at once — the first save of a world
at render distance 16, 1,089 chunks of 115 KB — the server dropped the
connection, nothing was saved, and every later save sent everything again.
A Flat world generates so fast that all of them were loaded by its first save,
so builds in a Flat world were never kept at that distance (2026-11-21); a
normal world met it only after flying far enough, fast enough.

**And a little at a time as the game goes** (`ChunkManager.saveSome`, every
`SAVE_TRICKLE_MS`, 1 s, from the tick): a full save (`saveAll`) sends every
chunk generated since the last one, and it is made whenever the pointer is let
go — every time a menu opens — and by the autosave; after flying about at a
long render distance that was thousands of chunks on the main thread at once.
So every second the region (8 × 8 chunks, the server's `REGION_BITS`, which it
writes whole for each save that touches it) with the most still to save is
saved, up to `SAVE_TRICKLE_MOST` (64) chunks, by the same path, and what is
left for a full save is a second's worth. The world's thumbnail is taken at
most once a minute (`THUMB_EVERY_MS`: it copies the frame out of the graphics
card, which waits for it) and always on the way out (`_saveAll(true)` draws a
frame for it).

### Updates

Two mechanisms, because no single one works everywhere.

| | Mechanism | Platforms | What Update Now does |
|---|---|---|---|
| 1 | `electron-updater` via `latest.yml` | Windows | Shows the download on its way, then installs and restarts by itself (it has been downloading since the app started; left alone it installs on quit) |
| 2 | The website's `wonderworld-app.json` | everything else | Opens the download page in the browser |

Where 1 is available it is used and 2 never runs. Where it is absent or errors,
2 is the fallback, so the player still finds out an update exists.

**The player is asked once, before the game starts** (`main.js`: *UPDATES*;
`#UpdatePrompt`): *Update Now* or *Not Now*. The launcher looks for an update
as it starts (it used to wait five seconds first), and the game holds its
loading card for the answer — four seconds at most, and not at all in a
browser (`updateSettled`, from `enterGame`) — then asks, before the name and
the title. There used to be a banner over every menu instead, which stayed
until the update was installed and could not be put away.

- **Not Now is an answer**: the game goes on, and is not asked again that
  session (Settings → Game → Check for Updates asks again).
- **But not online.** Games of different versions cannot share a world, so
  until the update is installed this copy opens no game online and joins none
  (`updatePending()`, asked in `players.js` by the Players panel's Open
  online, Join a game → Online, and `joinOnline`). A game already open online
  stays open. The network and split screen are not affected: there, guests
  run the host's copy.
- **An update that comes out while a world is being played** is asked about
  on the way out of it (`maybeAskUpdate`: only with the title or the list of
  worlds showing), never over it.

**macOS cannot auto-update while the build is unsigned.** Squirrel.Mac validates
the signature of the downloaded update against the running app, so enabling it
unsigned produces downloads that always fail to install. `MAC_AUTO_UPDATE_SIGNED`
in `electron/main.js` is the switch to flip once the app is signed and notarised
(an ad-hoc signature does not count), with the mac `zip` target put back in
`electron-builder.yml` — an update is installed from the zip, and only the dmg
is built now.

**How the UI hears about it.** The window runs with `contextIsolation` and
`sandbox` on and no preload, so there is no IPC channel to the renderer — an
earlier `webContents.send()` here went nowhere. The launcher and the embedded
server share a process, so the launcher publishes state through
`setUpdateState()` and the renderer reads `GET /api/update-status` like any
other data. This also sidesteps CORS: the remote manifest sends no
`access-control-allow-origin`, so the renderer could not fetch it directly even
if it wanted to.

Version comparison is `isNewerVersion()` in `electron/main.js`, written out
rather than pulled from electron-updater's transitive `semver`. It implements
semver precedence, which matters here: every shipped version is a prerelease, and
a string compare puts `beta.10` *below* `beta.9`. `test/version.test.mjs` covers it.

The status the renderer reads also says how far a download has got
(`progress`, 0–100, from the updater's `download-progress`).
`test/update-ui.test.mjs` drives the question through its answers in the real
page.

#### Releasing

`publish.provider` is `generic` pointing at the library host, which
electron-builder cannot upload to — so CI builds with `--publish never` and
attaches assets to the GitHub Release, which is where you fetch them from.

A tag `v<version>` (it must match `package.json`, or the build stops) builds
the two installers and nothing else — `--win nsis --x64` and `--mac dmg
--universal`, asked for by name in `.github/workflows/release.yml` — and the
Release carries:

```
WonderWorld-<version>-Windows-x64.zip       the .exe installer, zipped: for players
WonderWorld-<version>-macOS-universal.zip    the .dmg, zipped: for players
WonderWorld-<version>-x64.exe.blockmap      the Windows updater's
beta.yml                                    the Windows updater's feed (name varies, see below)
```

For Windows auto-update, upload **all** of these to the installers directory:

```
WonderWorld-<version>-x64.exe             <- out of the Windows zip, as it is
WonderWorld-<version>-x64.exe.blockmap    <- do not skip
beta.yml                                  <- name varies, see below
```

The updater fetches the `.exe` itself, by the name and sha512 the feed file
gives — the `.exe`'s, not the zip's. Then update `wonderworld-app.json` (the
website's download buttons, and the update notice on a Mac) to the zips.

**The feed file is named after the channel, not always `latest`.**
electron-builder derives the channel from the version's prerelease tag and bakes
it into the installed app's `app-update.yml`. At `1.0.0-beta.1` the build emits
`beta.yml` and the app requests `beta.yml`; a stable `1.0.0` would produce
`latest.yml`. Upload whatever name appears in `dist/` — uploading the wrong one
means the app requests a URL that 404s and silently never updates.

This also makes channels sticky: a player on a `-beta` build keeps asking for
`beta.yml` indefinitely. To move beta players onto a stable release, keep
publishing a `beta.yml` that points at it.

The feed file carries the sha512 the updater verifies against. The `.blockmap` is
what makes updates cheap — with it the updater fetches only the changed blocks of
the ~111 MB installer instead of all of it. Omitting it silently falls back to a
full download every release, which still works, so it will not look broken.

What players get is always the **installer** (in its zip), never the app folder
zipped up: Windows auto-update runs the NSIS installer, and an extracted
portable copy cannot update itself.

### Save format compatibility

The on-disk chunk payload is exactly `CHUNK_VOLUME` bytes, so **changing
`CHUNK_SIZE_Y` or `WORLD_MIN_Y` invalidates every saved world.** Bump
`WORLD_FORMAT` when you do. The server compares each stored chunk's length
against `CHUNK_VOLUME` and treats a mismatch as "not saved" (regenerating it)
rather than letting `Buffer.copy` silently truncate it into corrupt terrain.
New worlds record `format`, `worldHeight` and `worldMinY` in their metadata.

**The world got taller on 2026-12-05** (448 → 640, `WORLD_FORMAT` 2 → 3; its
bottom where it was). A world saved before is not lost: its chunks are laid
out again as they are read (`relayoutChunk` in `server.js`: each z slice
copied, the levels above air; `OLD_HEIGHT` 448 for a region or a file that
says no height), and saved at the new height. Its generator is the one it was
made with, so its mountains stay under the old top; only worlds of worldGen 5
have the taller ones.

---

## Testing

| Command | What it does |
|---|---|
| `npm test` | Chunk storage (filled rows only, edits anywhere, snapshots, the save format), mob navigation and behaviour (paths round pits, walls and water, jumps, no walking off cliffs, fleeing, chasing, fish; hurt by a long fall and not a short one, nor into water; pushed apart, and never off a cliff by it), mob models (texel layout, geometry facing out and agreeing with the painter) and gaits (feet that are down do not slide), a mob's look made over several frames (nothing to draw or strike until it is ready, then the very look made at once; one let go of meanwhile never shown), the Quiddle's hair (one mass over the skull for every style, which takes each style's shape facing out, under a hat too; every style on its hairline — off the eyes and the ears, down to the nape — and the painter's angle round the skull is the skull's; the heaviest look of all within the vertex budget, and a villager's within its average), its clothes (each top, bottom and pair of shoes its own build; every vertex of the body finite; a bigger head grown about the neck), its face (every eye, brow, mouth, mark and make-up drawing something of its own; a blink shutting every kind of eye at any size, with no white left; every expression changing the face, and only inside the boxes it says; the sizes reaching well over twice the smallest; the face's key holding all it is drawn from) and its looks (every layer a look asks for listed and painted, dyed a colour of the palettes; villagers and "Surprise me" keep to their gender; looks saved before the remake and before the full editor translated; the Character screen offering every choice once, with a picture rendered for every choice that is a shape), water (a bucketful spreading into a puddle that soaks away, filling a pit, running downhill, never more than was poured; a channel dug from a lake filling to its level, kept when dammed; a stream running to the nearest way down, and on as loose water when stopped; the generator's river steps standing still; what it washes away; and its surface drawn as one sheet, and a stream the simulator runs down a smooth hillside one sheet on it, with no fins at its steps; water in low ground: a lake's level over a low bank and a waterfall beyond a low rim, only where the ground is low and the crest between under the water, gone when the rim is built up, the same whichever block is asked first, never a bucketful, and drawn on the ground), the blocks that are not cubes (every definition hangs together, branches joining the wood beside them as thick as the thinner, every tree one piece of wood from its root, leaves growing a sprig out of each face open to the air, a crown drawn round one closed surface turned outward and a block of leaves alone a ball, round wood — straight, bent, tapering, rounded off and cut — facing outward inside its blocks and one surface wherever two pieces of a grown tree meet, what stops a body is turned to its facing, a fence joins and is not jumped, a sofa turns a corner as stairs do, an open curtain is met across its whole width, every model drawn inside its own block), mesher correctness (incl. normals facing out, packed vertices, torch/lantern models inside their voxel, cutout and translucent blocks against each other, translucent faces in back-to-front order from any viewpoint, and the ground-blend codes), smooth-terrain invariants and the four rules of its shape on random ground, steep ground (a step of three a slope, a cliff a wall, a pillar a pillar, closed, met as drawn, not walked up), rough cave roofs (closed — no hole where a ceiling climbs in x and in z at once — and inside their columns), water changing nothing of the shape of the ground (a lake's bed and shore as with it drained, closed, the water carried on over the shore only where the ground is under it, and not on into a dry hole beside it), sky- and block-light rules and seams, what is left out of the draw (lines of sight through real terrain never end on it; the mesher's section order; joined faces against a cell-by-cell flood), long frames in the player's physics (the same landing and damage at 10 to 144 frames a second) and swimming (holding jump floats the player at the waterline without leaving the water, a tap leaps out, swimming into a bank at the water's level climbs onto it), day cycle and weather (the moon's phase lighting the night — a full moon many times a new one, which casts no light — coverage, rain only under cloud, climate localisation, lightning placement), worker replies vs. the mesher and solver (for both generators), far-terrain tiles (well formed, deterministic, seamless between neighbours, equal to the chunks' surface at step 1 and close at step 4, their trees standing where the generated chunks have them, a changed chunk's surface replacing the generated one), world generation (the legacy generators unchanged — worldGen 1's and the frozen worldGen 2's — and worldGen 3's, 4's and 5's worlds too; worldGen 6's rivers only ever going down, from water to water, where 5's dip; which biomes each version has, each at its place, and the one taken out never chosen; a river through a pool its bed the pool's; rivers above the sea that step down in falls and go through caves, their water holding under the water simulator, raising no land out of the sea and crossing no inlet on their own level, flat worlds of both kinds, determinism, one column equal to the chunk's, no water beside or above air in lake/river/coast/swamp/fjord country across seams, every named block and texture exists, land/sea and biome balance on four seeds, time per chunk), current-world climate, chunk scheduling (every chunk meshed, once, however the player moves; the loaded area is the square and a ring past it; in a blocky world an edit beside wood re-meshes the chunks the wood surface reads), mobs with several players (they appear round each; players together fill a place no faster and no fuller than one; a mob is run by the game of the player nearest it, changes hands without leaving anyone's sight, and takes a blow from whoever strikes it; a player pushes a mob away from them, and mobs that stand in each other move apart), mobs that are left behind (asleep and none lost, the same ones back where they were, saved whether up or asleep, a guest's kept by the owner's game and handed back; a Quiddle's look saved short mended, keeping what was saved and its gender), multiplayer on the server's side (sessions: host, journal, who is told what; two players of one name numbered, and a number that comes free given again; a player sent away by the host, and by nobody else, and not let back in under another name; each player's own state file; everything a guest from the network may and may not reach; reports kept, counted, cut to shape and cleared; the world's mobs kept with every choice of their looks), commands (a line read, a quoted name kept whole; who may and who may not; what each asks of the world, and nonsense refused; /kill's selectors and their arguments, and the filter another game is sent read the same there), chunk-persistence round-trip (the server's, and the game's own `WorldClient` + `ChunkData` against it), a world exported to a file and imported again byte for byte (and files that are not worlds, are cut short, or reach outside a world's folder refused), semver precedence, and the update status bridge; structures (copied, written to a `.wwstruct` and read back, every kind of bad file refused), the wood surface (2 × 2, 3 × 3 and 5 × 5 squares one round log, closed and facing out, a floor of logs and a 2 × 2 one high left as blocks, a trunk thinning from r 7 to r 6 with no end where it changes, a 3 × 3 under a 2 × 2 and a branch on a 2 × 2 tapering into them, a log and a limb across a chunk's edge one closed surface, a limb lying on the ground, a tree of branches one closed surface with its vertices on the field's zero) and worldGen 5's biomes (fifteen new ones found on the seeds, a variant of every biome, variants never chosen by the climate itself); worldGen 6 pinned to a hash, and 7 since worldGen 8's deeper oceans; the moon's phase by the night (a half moon the first night, full the third, the same all night, changing at noon), and the nights by the days played, which `/time add` moves either way (below zero too); the weather's form blended across its lines (snow, sleet, dust); water under its own level filling a channel two deep and a shaft reached from a lake's bottom as one body; the climate round the player changing gradually at a biome's edge; a passage a block wide and a block and a half high squeezed through, and the player standing up past it; the far water (a sea's tile: its ground the bed, its water a sheet at the chunks' level, the map's tile the water's surface with no sheet); the air of a country (mist, haze, dust, ash, cloud and wind laid over the weather, by degrees as the country changes, thinner at midday, not over a weather chosen by hand). Fast, no browser. |
| `npm run bench:load` | Saves 225 chunks of real terrain, then times a cold re-open against generating them fresh. |
| `npm run bench:pipeline [radius] [seed]` | Times each worker stage (generate, compress, mesh blocky/smooth, section connectivity, light) on real terrain and prints a hash of each stage's output — compare hashes before and after an optimisation to prove it changed nothing else. |
| `npm run bench:render [scenario …]` | Runs the real game on the real GPU (headless, vsync and frame cap off) and prints fps, frame-time percentiles, main-thread tick time, draw calls, heap and shadow redraws for each graphics preset, a thunderstorm, the Normal preset with twenty mobs round the camera (`mobs`: how many were posed, and how often the whole shadow map was copied for them) a fly-over that streams terrain in, and a walk (`walk`: on foot in Survival at the Normal preset, round a slow circle among a dozen mobs, by a made-up controller: the body, the hands, footsteps and the land streaming in as a player has them). `preset+key=value` changes one setting (`normal+shadows=off`) to price it, and `fly+key=value` and `walk+key=value` do the same for those. `BENCH_PROFILE=1` adds a main-thread CPU profile with the longest busy stretches, `BENCH_UNMIN=1` serves unminified Three.js so the profile names its functions, `BENCH_TRACE=1` breaks down every main-thread task over `BENCH_TRACE_MS` (50), and `BENCH_VSYNC=1` keeps 60 Hz pacing — the test for hitches as a player sees them, since with the cap off the main thread stalls waiting for the GPU — and `BENCH_EVAL="window.__wwMemory()"` prints, after each scenario, where the world's memory is (voxels, light volumes, chunk geometry on the GPU) and how many chunk meshes are visible. Laptop results swing with heat and background load: compare runs made in one session, and prefer `BROWSER=<chrome.exe>` — headless Edge can be marked hidden (no frames) when the display is off. |
| `npm run map -- [--seed N] [--x X --z Z] [--size S] [--px P] [--mode height/biome/slice]` | Draws a seed's world from above (heights with hill shading, or biome colours) and prints the land/sea/lake/river and biome shares; `slice` cuts a vertical section through real generated chunks (caves, strata, ores, water). No browser. |
| `npm run mobshots -- [--only cow,quiddle] [--out dir] [--clay]` | Stands the mob models on a stage (`test/mob_viewer.html`, real GPU) and screenshots each from all round (painted, and in plain clay to judge the shapes), square on from the side, the front and above, in its variants, through a stride at a walk and at a run, and in its poses (grazing, looking round, striking, falling, swimming, dead). `--clay` draws every shot unpainted. `--review [--only sweater-grey,vest-grey,…,hair,hands]` renders five people (a grey bearded man in a jumper, an auburn one, a woman in a dress, blue overalls, a waistcoat and a cap) from the front, three-quarter, both profiles, the back and three-quarter back, above eye level, below it, across a field and up close, then every head of hair bare and under each hat from front, side and back, the beards, and the hands; `--custom <file.json>` renders any `[{ name, list, opts }]` as `window.show` takes them. Open `/test/mob_viewer.html?model=cow` through the dev server to turn one by hand. |
| `npm run mobtex [-- --only quiddle_hat]` | Repaints `data/textures/entities/*.png` from the model definitions (see *Mobs*); `--only` repaints just the files whose names hold that text. Shared out among a process a core (`--serial`: one): about a minute and a half on a laptop's 12 threads, most of it the Quiddle's 267 layers (`tools/quiddle_textures.mjs`); writes `layers.json` beside them. |
| `npm run quiddleicons [-- --only hair,hat]` | Renders the Character screen's pictures of every choice that is a shape (`tools/gen_quiddle_icons.mjs`, real GPU, about 15 s). Run it after `mobtex`. |
| `npm run menuscene [-- --all] [--out file.glb]` | Bakes the place behind the menus (`data/menu/scene.glb`) from the game's own terrain: prints how much of it was kept, and where the figure and each animal was put — with a warning for one on a slope, or whose feet cannot be seen from its view, and for a flight that passes within a block and a half of the ground. About a minute. See *The place behind the menus*. |
| `npm run itemtex [-- name …]` | Repaints the item icons, 64 × 64 (`tools/gen_item_textures.py`; Python with Pillow and numpy). See *Item icons*. |
| `npm run sounds [-- name …] [--wav]` | Makes the sounds in `data/sounds/` (see *Sound*); `WW_SOUND_OUT=<dir>` writes somewhere else to listen first. |
| `npm run blocktex [-- name …]` | Repaints the block textures (`tools/gen_block_textures.py`; Python with Pillow and numpy). See *Block System*. |
| `npm run decor` | Writes the blocks that come in families, with their items and recipes (`tools/gen_decor.mjs`); `npm run decortex [-- name …]` paints their textures. See *Blocks that are not cubes*. |
| `npm run test:decor` | The real game (the screenshot tool, on the GPU) with `test/decor.live.js` run in its page: a player who looks at things and uses them, through a made-up controller — so **no pointer lock, and nobody's mouse is taken**. A door opened, looked through and shut — with its own sounds, and a gate's — put down with its top and broken as one; slabs low, high and made whole; stairs and a wall slab turned right; a chair (which rests the player); an open curtain shut through its gap; a bed slept in at night and by day — the clock cut forward a step at a time, every two seconds or less, by different amounts, each time with the screen fully dark, waking at sunrise and at sunset, energy, health and hunger as they should be, and a sapling grown meanwhile; a pot planted; a cake bitten; a ladder that comes down with its wall; a bucket emptied into a puddle that is a bucketful and no spring, two filling a pocket and scooped back; a fire lit, spreading and burning out; a bomb and its crater; a sapling grown; stairs walked up, a ladder climbed, a fence not jumped; the map. The last line says how many failed. `--eval-file <js>` runs any such script before a screenshot. |
| `npm run shots -- [--seed N] [--only a,b] [--preset normal/far/classic] [--far chunks] [--terrain blocky] [--gentle 0-10] [--mobs] [--pitch r] [--cull-check]` | Finds a mountain range, river valley, lake, coast, fjord and a dozen biomes on the seed's geography, flies the real game (GPU) to each, and screenshots it (into the system temp folder unless `--out` says otherwise); reports each view's load time and draw calls. worldGen 5's new biomes and a few variants have views of their own (`prairie`, `peat-bog`, `outback`, `geyser-basin`, `karst`, `palm-coast`, `painted-hills`, `forest-glades` …). `panorama`, `far-range` and `edge` look into the distance, for Far Terrain (`--far` overrides the preset's: normal 16, far 64, classic off). `waterfall`, `river-cave`, `river-mouth` and `canyon` find a river stepping down, one coming out of a cave, one meeting the sea, and a rare canyon river; `--at x,y,z,yaw,pitch` adds a view of your own (`at`), and `--menu` first pictures the title screen over the place behind the menus. The first view of a run is now and then caught on the loading card: put a throwaway view (`spawn`) first. `sky` looks up from over the trees: with `--weather <type>`, `--hours <0-24>` and `--clouds fast|fancy` it is the way to look at the clouds. `--eval "<js>"` runs something in the page before each picture (open a menu, stand a mob in front of the camera, say something in the chat). `--mobs` stands one of every mob in front of each view. `--terrain` and `--gentle` set the world's hidden terrain style and gentle-ground radius. `--cull-check` draws each view — and looking down from it, and from inside the caves under it — with and without leaving out what the camera cannot see, and fails if a patch of pixels differs or more pinholes open onto the sky (see *What the camera cannot see*; best with `--preset classic`). |
| `npm run test:online:e2e` | Two real games in a headless browser, one world, through a stand-in for Ably (`test/fakeAbly.mjs`, in the test's own process; each page reaches it over a WebSocket) and with a made-up key: two of the game's own servers (the host's machine and the guest's), the host's world opened online from the game, joined by the code, and checks that each sees the other, that what the host had built reaches the guest, that building goes both ways, that what each says in the chat reaches the other, that a guest's command is refused until the host makes them an operator and is then run by the host's game (the clock, a player's mode, what they are handed), that the host's lightning strikes the same place in the guest's game and its tornado stands where the host's does, that a blow from one player hurts the other in their own game and does not once the host has turned PvP off, that each game knows who the operators are, that a block out of reach is put back, and that the guest's place and far-off building are kept on the host's disk. Also that Ably's real SDK loads in the page. `npm test` runs `test/online.test.mjs`: the token service (its signing checked against Ably's own SDK) and rooms of two to four games. `npm run test:online:live` asks the same of Ably itself — three games in a room, and everything a guest's token must be refused — with a key in `WW_ABLY_KEY` (it is not part of `npm test`: it needs the key and the network, and spends a few hundred messages). |
| `node test/gamepacks-ui.test.mjs` | The real page, headless and with no pointer lock (part of `npm run test:smoke`): the GamePacks screen lists a pack; New World offers it, and the world is played with its block, item and repainted stone, and is the game as it was once left; a world whose pack has gone asks whether to play without it; and a guest from the network is told of the host's pack and its size, goes back with a word why on Cancel, and on Download and Join begins the world with it. `npm test` runs `test/gamepacks.test.mjs`: the rules of a pack and of laying packs over the game, the server's routes, a .zip imported (and every kind of bad one refused), what a guest of the network may reach, and a guest of an online game downloading a pack through a stand-in for Ably — refused without it, offered it, and let in with it, every file as the host has it, billed within 5% of the least those bytes could be. |
| `npm run test:smoke` | Boots the server, drives the real game in headless Edge/Chrome into a smooth world (the default) and then one switched to blocky, and fails on any console error, page exception, failed request, or a world loading in the wrong terrain style. Then (`update-ui.test.mjs`) the question about an update through its answers: asked before the title, Not Now, the download page, a download followed to its install, and online play off meanwhile. Then (`releasenotes-ui.test.mjs`, which tells the server to be the version `ReleaseNotes.txt` names: `WW_APP_VERSION`) the release notes: up by themselves for a newer version than was played last, not again, not for an older one, and from Settings. Then (`worldfile-ui.test.mjs`) the list of worlds: a world made behind the page's back turns up by itself, an unchanged list is not drawn again, Export asks where and writes the file, Import World scans a file and adds it only on Yes. Then (`play.test.mjs`, on `playHarness.mjs`) the game played with a mouse and keys in a flat survival world, **with the pointer really locked** — headless Chromium gives pointer lock to a focused page, and keys sent through the debugger take the browser's own path, Esc included: a click takes the pointer; the inventory closed by its button, by Esc and by E goes back to playing and not to the pause menu; dying shows no pause menu and Respawn plays on; armor goes only where it is worn; a recipe stays chosen through crafts and a table makes what hands do; a chest opens as storage, keeps what is put in it on the server and spills it when broken; a pickaxe is no quicker through wood and an axe is; a penned pig cannot be struck through its wall, nor built into. Set `BROWSER=<path>` to pick the browser, and `SMOKE_SHOTS=<dir>` to save a screenshot of each world. |

`test/smooth.test.mjs` checks the smooth-terrain rules directly: every smooth
triangle stays inside its own block and faces out of the solid; the surface is
closed across chunk seams and corners (ray parity, with rays aimed at the
shared corner); the collider's surface equals the rendered one; Mesh/Solid
interaction; the smoothing itself (a lone block a low swell `SMOOTH_CREST`
high, and in the air a lens, straight staircases, a terrace step that meets the ground at its foot
and its top without a crease and stands three quarters high half way across,
continuous ridges at the crest's height, dropped inside corners, matching normals at
seams, a diagonal slope inside its blocks, the peak of a diagonal hill a low
cap over where its faces meet, a two-by-two a low mound and three by three a level top, a lone block or a two-by-two in a pond standing out of the water and a path from land into water one smooth ridge, nothing dipping into a floor or a pocket under the ground
beside it); **the four rules on random ground** — eighty patches of random
heights and of terraces, half with water, and four hundred blocks put down
and dug out of them: no surface outside its block, every open top reaching the
top of its block (a crest rising its height over its corners instead), a block
put down raising the middle of its column by 0.35 or
more (by the crest's height, alone or in a line one wide), no wall between columns a step apart unless a corner has ground higher
and lower round it, no voxel further than `SMOOTH_EDIT_REACH` from an edit
changing shape, and on level ground none but its neighbours; for gentle radii
1, 4 and 10, slopes of steps up to the radius and one more wide one plane,
wider ones a ramp of that width at each edge however wide; a top with an edge
each way level on top (five wide or less, all of it; wider, its middle
third); a block put down or a hole dug on a wide step out of reach of a step
it pairs with changing only its neighbours; and
diagonal slopes within an eighth of a block of their plane;
**water does not change the shape of the ground** — a lake whose shore slopes
up out of it, with a dry hole dug in the shore: every voxel by the water as
it is with the lake drained, the water's surface carried over the shore
wherever the ground is under it and only there, none of it over the dry
hole, and the whole closed; a lone block, an islet and a path in a pond as on
land; thin features joining up (a ring with no
middle, a plus, an L, a T, an arm attached to wider ground), with the full
bounds/closed/winding/collision battery run on a scene of them including one
across a chunk corner — and again on **rough ground**: columns of any height
side by side, with Solid blocks and water among them and a floor only a block
or two thick, which is where a wall the mesher failed to draw, or a thin
sheet whose two surfaces crossed, would show; and a scripted walk up and down
a hill.

The smoke test starts from an empty data folder, so it begins where a new
player does: it must see *Press any button to Play* come up over the place
behind the menus and press a key, then be asked for a name, type one on the
controller's keypad, and reach the title with it chosen and kept. (Every other
tool that opens the page skips that first screen: `WW_SPLASH=0`.) Then the place behind the
menus must load and show, with no chunk generated for it; Play must put the
menu away, send the camera to the other view and only then bring up the list
of worlds; Back must return; and the scene must have been let go once a world
is up. The tools that are not about that (the benchmarks, the screenshots) say
who is playing before they open the page (`POST /api/profiles`).

The smoke test also cycles ten time-of-day/weather scenes (both skies, both
cloud levels, rain, snow, hail, fog, dust, a tornado) with Eye Adaptation on, and
fails if one does not take effect or its clouds are missing on the GPU. Then it
places torches, a lantern and a lamp around the player at night
(`__wwSetBlock`) and checks that block light arrives. Then it stands one of
each mob around the player and checks that each has its model and is on the
ground, that a struck pig runs, a struck Quiddle attacks, and a killed chicken
falls and is removed. Then it plugs in a made-up controller (a stand-in for
`navigator.getGamepads`) and checks that it plays with no pointer lock, moves
the player, pauses with the ring on Resume, resumes, and steps back when the
mouse is used. Test hooks on `window`:
`__wwSetBlock(x, y, z, name)`, `__wwBlockAt`, `__wwBreak(x, y, z)` (break a
block as the player would, with its drops), `__wwDrops()` (what lies on the
ground), `__wwLightAt` (sky and block levels), `__wwLook(yaw, pitch)`, `__wwPadLook()` (where the camera points),
`__wwExposure()`, `__wwMemory()`, `__wwCaveCull(on)` (draw everything, or only
what the camera could see), `__wwDirectChunks(on)` (the opaque chunks drawn
directly, or through Three.js), `__wwGpuPose(on)` (mobs spawned from now on
posed by the GPU, or on the CPU), `__wwPoseCheck()` (each GPU-posed mob in
view against a CPU-posed twin, frame against frame), `__wwGrabFrame()` (the next frame drawn, as
ImageData, for comparing frames in the page), `__wwPlayers()` (who is in the
world), `__wwChat.send(text)` (say a line, or run a command, as the player
would) and `__wwChat.ops()`, `__wwStrike(playerId, damage)` (a blow on
another player) and `__wwWorld.pvp()`, `__wwSound.debug()` (the mixer: what is loaded, looping and playing),
`__wwWaterRun(steps)` (run the water on), `__wwTicking()` (the fires, saplings
and lit bombs kept track of), `__wwGrow(x, y, z)` (a sapling, now),
`__wwMapInfo()` (who is where, as the map has it),
`__wwName.pad(key)` (a press of the name keypad), `__wwMenuWorld(on)` and
`__wwMenuScene.state()` (the place behind the menus: ready, which view,
travelling, how many triangles).

The smoke test is the one that catches renderer regressions — shader compile
failures, bad geometry attributes, worker crashes — none of which show up in a
syntax check. It also quits and re-enters a world, so teardown leaks show up as
geometry or texture counts that fail to return to zero.

A clean run reports zero console errors, zero page exceptions and zero failed
requests. Treat any of those being non-zero as a failure, not as noise.

---

## Known Limitations / Future Work

| Area | Current State | Next Step |
|---|---|---|
| Lighting | Moving sun/moon, propagated sky and block light (torches, lanterns, lamps), held light, weather tint, eye adaptation | Coloured block light (one warm colour for now), dim dropped-item sprites, light for dropped torches |
| Weather | Visual + audio + light gameplay (ice, wind, lightning, tornado pull); localised by the climate round the player, changing gradually at a biome's edge | Snow accumulating on the ground, lightning fires, tornado block damage. A weather type already running goes on until the chain moves on; only its form follows the climate (rain walked out of a forest into a desert dries into dust, and back), so a storm does not end at a biome's edge. Biome colours (grass, leaves, water, sky) are judged from a few screenshots and in no test. The tint works on a texel's lightness, so a texture's light and dark stay in any colour (a very dark colour is a dark texture, a bright one cannot be brighter than its lightest texel × the colour), and a partly green layer (a flower) is tinted only where it is green. The air of a country is laid over whatever weather there is: a misty biome in a thunderstorm is the storm's haze and its own mist together. Far water has no waves |
| Water | Body water (the sea, lakes, rivers) never runs dry; streams from it run toward the nearest way down and fill closed channels and pits to its level; buckets and cut-off streams are loose water that keeps its amount, runs downhill, levels out, pools, and dries as a film; drawn as one sloping sheet; with Surfaces on Detailed it reflects the sky and clouds, ripples, runs, foams and glints | Detailed water reflects only the sky and the clouds: no terrain, no mobs (nothing reads the depth buffer or the screen). Nor does it read depth for how deep it is: a shallow beach and a deep sea are the same colour looked at from the same angle, and there is no foam along a shore. Flowing water's ripples follow each block's own slope, so they turn block by block. The waves are shading only: the surface does not move. A current pushes by the levels of the blocks beside, so it turns block by block, and loose water running downhill pushes nothing. Only things dropped float (no boats; a mob in water floats by its own rules). The rings of swimmers go on any water surface under them, whatever its height, and are not drawn on flowing water's sides. There is no pressure: water in a closed pipe or a U-bend does not rise to its level. Loose water evens out only to within an eighth (a unit apart it stands still), spreads a unit a step, and a film too thin to move on level ground stays until it dries. Seas, lakes and rivers are infinite: a pond dug off by a dam keeps its water, but a natural pond never drains. A space over BASIN_MOST blocks, or with more than BASIN_SPILLS edges, is open land to a stream, which does not fill it. Rain fills only hollows open to the sky that are closed in on all four sides, and only near a player while it rains on them; it does not raise a lake or start a stream. A flow stops at the edge of the loaded land until something there changes. Every game works it out for itself, so two players can for a moment see different water; a block of it a guest's game made and the host's did not is put right only by the next change near it. Running water is heard by how much of it is near, not from where it is (no direction). A stream down a smooth hillside is one sheet on the ground (`_sheet`), but as deep as the simulator's levels say (a level 6 is three quarters of a block), so it stands over the ground like a ribbon with sides, not a film; and where it runs into standing water or off a cliff (falls over falls) it is drawn level by level as before. Checked in one hand-made scene and in tests, not on the generator's own streams. Water in low ground (smooth worlds) is never saved: it is worked out again as the land comes and is changed, so a stream fed over low ground that comes with its chunk waits up to SETTLE_STEPS for it, and one whose feed has gone runs dry then. Loose water (a bucketful, rain) is never in low ground: it stands on it, as on any ground. A bank two wide still leaks where the crest between its blocks leans under the water's surface. The generator's water is left as it was made: a lake or a river with a low bank spills over it only once something near it changes, and the spill can then run on down the hillside as a new stream. In a model of the simulator every one of 26 river sites (three seeds, worldGen 5, 6 and 8) settles, both as loaded and with all its water touched; in the real game it was seen in two scenes, not played with. Mobs walk in water in low ground as on the ground under it |
| Blocks that are not cubes | Slabs, wall slabs, stairs, fences, walls, gates, doors, ladders, beds, furniture, paintings, curtains, bunting, pots, plants: 290 blocks in families, one description for drawing, collision and the crosshair | A plant is three flat blades: no leaf has a thickness, and a flower's head is the picture on its blades. A fence does not join a wall slab; a sofa's corner is one sofa turned, not a corner piece of its own. Put down against the top of a lower slab, a block goes in the block above, with a gap. What a model hides of its neighbours' faces is still drawn (a little overdraw). In a smooth world the ground under a slab or a fence is squared off, as under any block |
| Fire, bombs, trees | Run by the game of the player nearest; fire spreads and burns out, bombs chain, saplings grow; a blast has a flash, fireball, sparks, embers, smoke and dust | Nothing burns or grows where no player is within 56 blocks. A blast's crater is the same ragged ball whatever it is in (no block resists it but bedrock and water). The blast's look was not seen in the real game by its author: judged only by its code. Its smoke and sparks go through walls and are not veiled by cloud or water. A fire can take a forest: only rain, water or running out of things to burn stops it |
| Beds, chairs, the map | A bed is lain in and a chair sat in, for real; a bed is a respawn point, and sleeping in it cuts the clock forward an hour or so every second or two, with the eyes shut, with the world brought up to the new time; a seat rests whoever sits in it; a map shows the generated land with markers | A cut brings forward water, fire, saplings, bombs, dropped items, the weather and the clouds in full, but the mobs only by their last `FAST_MOST` (30) seconds — a sleeper wakes to animals that have wandered half a minute, not a night; and only round this game's player. There is no farmland, nor anything else that grows but saplings. Lying down, the body's shading takes its light as if it stood up. Mobs do not sit. The map does not show what players have built or dug, has no names on it, and is drawn afresh each time it is opened |
| Hands | Put away for now (`SHOW_HANDS`): they did not look right. When on, the player's own hands in first person, from the body's arms | How they should look; nothing is held in them (what is in the hotbar is not shown); no hand animation for eating or drawing the bow, only the swing |
| Quiddle look | A carved and painted figure (2026-11-01, after `QuiddleFake/`, then given more detail the same day, and a Mii-like editor on 2026-11-02): a round head with a brow, cheekbones and a chin, a plain body about four and a half heads tall whose thighs come out of its hips, hands with fingers, rounded shoes, garments painted with their seams, pockets and stitching. 54 choices (see *Models*): gender and build; face shape, nose, ears; eyes, brows and mouth drawn on the head in many shapes, moved and sized by sliders; marks and make-up; 30 heads of hair, beards, moustaches; tops, coats, bottoms, shoes, gloves, hats, glasses and masks, neckwear and things worn on the back, each in a colour of its own | Seven expressions, each drawn once a look (a blink, happy, angry, hurt, surprised, talking): a face goes from one to the next at once, with nothing in between, and nothing moves on it but that. Talking is the mouth open and shut in time, not shaped to the words. A smile now and then is all a villager does of its own; a player's face shows only what the game knows (hurt, asleep, talking), not what they feel. The expressions take a moment to be drawn for a new look (a few milliseconds a frame), and until then it shows its face as it is. The Character screen's pictures of shapes are rendered beforehand in fixed colours (the face's are drawn in the look's own). A look costs a texture of about 2.7 MB (3.6 with its smaller levels) and drawing its face 10–30 ms, and its six expressions as much again, spread over frames; the heaviest look is 6,323 vertices (an average villager 3,550). Wings are stiff and a long cloak can be stepped through at a run; glasses keep to the eyes' height, not their spacing; a face mask is drawn over a full beard, which comes through it. The afro is a big round mass, not a tall one, and covers the ears. Spikes, blades and tufts are cones and sweeps, all alike in their kind; a mohawk is jagged along its top, not combed into one smooth fin. Every hat flattens the hair under it, a headband too. Garments are painted on the body; only belts, hems, collars, cuffs, turn-ups and skirts are shapes, so a T-shirt's sleeve and a shirt's cuff have no edge of their own. Only long hair and a ponytail swing; the rest moves rigidly with the head. Sitting in a skirt, the knees come through its front, and at full stride the back leg shows through a long skirt for a frame (its middle hangs from the hips; draping it would need a bone of its own). Curly hair is a mass with bumps, not curls. A look's colours can clash: nothing stops pink trousers under an orange jumper (villagers keep to plainer dyes). The first-person hands (`SHOW_HANDS`, off) were not looked at: `HOLD.eye` was only moved with the eyes. A villager is 3,450 vertices and poses in about 2.6 times a cow's time — more than any Quiddle before it. Sitting, the crease where a thigh leaves the hip is ragged at the side; the top of a T-shirt's sleeve still reads as a cap on the shoulder. Hair and hats are 12 texels a px, the body 16: a hat is a little softer than the coat under it. Judged from the review shots (`npm run mobshots`, `-- --review`) and the Character screen, not yet from playing with it |
| Structures | Hardcoded builders (trees, plants, boulders, a house), frequencies per biome; the structure post copies, saves, shows and builds a box of the world, joined at connectors | GamePack-defined structure blueprints; villages. A structure is not turned to fit: joined at a connector it is built the way round it was copied, so two pieces join only if they were made facing the same way. The structure post's picture wears the blocks' textures but is not the game's drawing: no light but each face's own shade, smooth ground drawn as cubes, a tree's wood as its boxes, a block that is not a cube as its boxes. A box is copied all at once, in one frame: one near the largest (millions of blocks) holds the game up while it is copied (only building is spread over frames). The outline kept in the world is drawn through walls, faintly, which in a busy build can confuse. Connectors are hidden unless their item is in hand, so a player who does not know of one can put a block where it is (it takes the connector's place) |
| Trees | Grown of branches that join the wood beside them, nine kinds and six more in worldGen 5; the wood r 3 and up drawn as one smooth surface round a skeleton — staircase limbs straightened, elbows curved, boughs blended into their trunk with a fillet, trunks flared into the ground — and a square of trunk wood 2 × 2 … 5 × 5 one round log (*The wood surface*); crowns of leaves rounded, with sprigs out of the faces that show; a branch broken off is a piece of itself, a trunk gives a block of wood | Wood costs more to mesh than the tubes did: in a dense forest about 10 ms a chunk (13.5 in all, where it was about 4), in a jungle of giants 26–29 ms (about 33, against 8), with 1.5 to 2 times the triangles. It is done in the workers, so it shows as land coming in more slowly among trees, not as a slower frame. The surface is found on a grid of four points to a block: up close a branch r 3 is a little faceted, and a cut end's rim a little soft (its vertices held in their cell, up to a fifth of a block off the true edge). The bark is wrapped round the nearest piece of wood, so where two limbs blend its grain jumps along a seam. Twigs (r 1, 2) are still tubes, which the surface meets at the face between them, each joined to it by a stub of its own (4 or 8 sides: a little faceted up close). A square of trunk wood is a log only if it is a square and at least as tall as it is wide (or 3): a 2 × 3, or a floor of logs, is blocks. Where two limbs leave a trunk side by side (the tree builders lay them so, and changing them would change the pinned worlds), the blend between them is a knot. The look was judged from a few screenshots, not from playing among trees. A crown is rounded only where its edges bend by more than `LEAF_BEND` (0.08 of a block): a lone block of leaves is a ball, but a crown two blocks wide is still a box with rounded corners and flat faces, and big crowns are lumpy rather than round. What stops a body and what is aimed at are still the boxes of a branch and the cube of a leaf. A round trunk piece is in no inventory, and in worlds of worldGen 3 and 4 the logs a player put down are round trunk pieces (only worldGen 1 and 2 worlds have their logs turned into blocks of wood). Editing leaves at a chunk's corner in a blocky world leaves the diagonal chunk's corner stale until it is drawn again. A tree's wood is not cut down whole, leaves do not decay, and the new woods have no planks, saplings or furniture of their own (their logs make oak planks). A branch next to a block of leaves does not reach into it. Sprigs fade at a distance as their picture's smaller levels lose their alpha |
| Mobs | Six kinds with jointed, skinned limbs, variants, and gaits that plant their feet; A* paths, jumps, no walking into pits; passive or defensive; voices; struck where their bodies are; kept with the world when left behind; hurt by falls; pushed by whoever they stand in, and pushing | A push only moves bodies apart, by their boxes (a cow's is shorter than the cow); a player in another game pushes a mob from where that game last heard they were. A fall hurts by its height alone: nothing softens it but water (no hay bale, no slowing fall). A mob left behind wakes idle (what it was doing is not kept), and one in a chunk a guest never loads waits there. Hands that hold things (a player's too: what they hold is not shown); ears and tails that hang by their weight; a gallop; feet that find the height of the ground on a slope (they are placed on the level the mob stands at); spawning by biome (`spawnRules.biomes` is not enforced yet); herds that keep together; Quiddle villages, trades and talk; mobs that are hostile unprovoked |
| Playing together | Split screen (2–4, a controller each) and other machines on the network, in one session a world; blocks, players, chests, the mobs (each run by the game of the player nearest it), and the host's clock and weather are shared | A mob changing hands starts afresh in its new game: what it was doing (fleeing, a fight) is forgotten, and its health is the only thing it brings. Two players moving things in one chest in the same instant can cross: the later word stands. Dropped items are each game's own (a mob's drops go to whoever killed it; what a player throws down the others do not see). Each pane of a split screen is a whole game — its own chunks, meshes and workers — so two cost twice the memory. When the host leaves, the session ends. Chat needs a keyboard: a split screen's further panes, which are a controller each, can read it and not write it |
| Dying | The death screen, then Respawn at the world's spawn | "Your things are lying where you fell" is not true yet: armor is dropped, and a `_death_pack_` item in place of everything else, which holds nothing (`EntityManager.spawnDeathPack`) — what was carried is lost |
| GamePacks | A world's packs: definitions laid over the game's, files standing in for its textures and sounds; new blocks, items and creatures (on the game's models); downloaded by guests — from the host's server on the network, through the room online (compressed, only what is missing, checked, kept a week) | A creature cannot have a model of its own (packs hold no code): it wears one of the game's with its own textures. A Flat world's layers are chosen from the game's own blocks. Exporting a world does not take its packs with it: imported elsewhere, it asks whether to play without them. Changing a world's packs is done from the world list, not in the world. Deleting a pack while its world is open leaves the textures not loaded yet missing. A pack that takes a block away is not possible, and one taken off a world leaves its blocks in the saved land as ids nothing knows. Each guest's game checks what it is sent, but nothing checks that a pack is pleasant: a host can show its guests any picture. A mob texture must be painted on a copy of the model's own file (its layout). The legacy packs' lists of definitions are not read |
| Menu scene | A model baked from real terrain (36.5 MB, 0.9 million triangles): a bay with a mountain beside it, three views of it (the first screen's from high above, the title's, the worlds') and a curved flight between each two | Only what those cameras see is in it, so a new view or a new flight means a new bake, and a screen wider than 16:9 is cropped, not widened. The flights and the intro's wide view are what make it big; past the haze of every place it is seen from nothing is kept, which is what holds it to 36.5 MB. The mountain's near face is steep, so it is bare stone, with cave mouths on it; its snow is on the crest. The list of worlds, as it is, covers most of the mountain it flies to (the UI is to be redone for it). One afternoon's light: no weather, no shadows, still water. The animals graze but do not walk. It does not follow the game: after a change to the generator, the mesher or a block texture it goes on looking as the game did until it is baked again |
| Sound | Footsteps, blocks, doors, animals, Quiddles (a man's and a woman's voice), the player, fire, a fuse, an explosion, buckets, cooking, chests, plates, ambience of each kind of country, running water, strokes under water and rain: all made by a script; wind (stronger high up), a fall's rush and thunder made as they happen; menu music, which pauses while other media plays | The country's ambience blends from one biome into the next over a hundred blocks or so; a biome only 40 blocks across is heard faintly. Loops for country not yet near are decoded when first wanted. Every Quiddle man has the same few calls and every woman hers, whatever its look (no ages, no voice of its own); an animal's takes are of one made voice. Nothing has been listened to by the script's author (who cannot hear): made sounds can come out thin, buzzy or not like the thing at all, and only an ear can tell. Fire is one loop, however many fires (no crackle placed where each is); the fuse is one 3.4 s take, which a chained bomb's shorter fuse cuts off with its blast. No music in the world itself. Nothing is muffled by walls; other players' footsteps are not heard. The music makes way for other media on Windows only (a Mac or Linux has no such check yet), and only for what lists itself in the system's media controls (nearly every browser and music app; not a game's own sound, or a program that plays without saying so). In a browser, Windows lists one media session per browser: another tab's video is seen while it is the one the browser reports |
| World generation | Continents, mountain belts (taller in worldGen 5, to 470), rivers that come down from the hills in steps with waterfalls between and through high ground in caves (canyon rivers cut to sea level only in gorge and dry plateau country) — in worldGen 6 a drainage network, its water only ever running down, from spring to lake to the sea —, elevated lakes (whose floors only go down toward the middle in worldGen 5; in 6, the network's, filling its hollows to their outlets), fjords, cliffs, mesas, 52 biomes chosen after the terrain (ten of them only in worlds of worldGen 4 and on, fifteen only in 5) and a variant of each (worldGen 5), six kinds of cave | worldGen 5's biomes and variants were looked at in the real game in only a few places. A variant is a patch of its base's climate, not a climate of its own, so where a base biome is rare its variant is rarer still. The new grounds' and plants' textures were painted by script and judged in small screenshots. In worldGen 6 the drainage network is on a lattice 64 blocks apart, so a river's course is the lattice's, wound by a noise (it can run straight for a while, and a stream narrower than a node's share of the land does not exist); a hollow smaller than a node is no lake, and a lake's shore is the lattice's smoothed. In worldGen 5 and before a river's level follows the land's broad lie, not where the water would really run: now and then one rises in two directions from a hill, or two meet in a pool. A river's waterfalls are steps of two blocks (a slope steeper than that is several falls side by side), and no river is made of running water — the falls and the flow over them are the only flowing water. Rivers widen downstream only in worldGen 6. A cave river can be long (a mountain range across); about a third of river water is in caves on the seeds tried; small plants are by ground and biome name in code (`SMALL_PLANTS`, `BIOME_PLANTS`), not in the biome files, and existing chunks do not gain them; per-biome grass tint; mobs spawning by biome (entity `spawnRules.biomes` is not enforced yet). worldGen 7's gentler mountains and bigger biomes were judged from maps and a few screenshots, not from playing in them. Its banks a block over the water leave a little lip where a bank two blocks wide at the water's level comes down steep ground to land below it |
| Far terrain | The geography as a heightfield, with trees and buildings as boxes in the two nearest levels (thinned in woods) and the surfaces of chunks the player has changed; no caves or overhangs; a river narrower than a cell shows only where a sample falls in it; a new level of detail pops in when tiles swap, and trees become a tinted canopy at the third level | Blend (geomorph) between levels; a changed chunk shows only its highest blocks (a bridge is a wall down to the ground). The far water's shore is the lattice's: the sheet runs on over a cell of the shore, whose ground hides it, so a beach meets the water along a line that steps with the cells; frozen water is opaque ice; the ground under it near the chunks sinks with the rest (a darker strip a cell wide through the water there) |
| Underground geometry | Every cave wall is meshed, and the sections of a chunk the camera could not see are left out of the draw (*What the camera cannot see*): about half the triangles from the surface | A chunk draws one range, from the lowest section it needs to the highest: one visible cave deep down brings everything above it with it. Ranges of sections a chunk (multi-draw) would leave more out. The pinholes in the mesh, which are there with or without this |
| Online | A world opened online from the Players panel, joined by a code, through Ably: the host's game still runs the world and settles what a server would have. Works against Ably itself (`npm run test:online:live`, with a key). `data/online.json` names a deployed token service; **on 2026-10-11 the copy deployed there was older than `online/auth.js`** — it had no `/rooms` and gave out no listing tag, which is why no public game was ever listed | **Deploy `online/` again** (`npx wrangler deploy`) for public games; the game says "out of date" until then. Every game now tells the others of its mobs when they are near, where only the host did: with four players together that is about as many mob messages again for each player past the first (the measured table in `online/README.md` is of the host alone telling). Compare the message counts with Ably's statistics. The free plan's six million messages a month is tens of hours of four-player play in total (cost grows with the square of the players): lower the rates, or pay, before shipping to many. No server checks movement or inventories: a changed game can fly or place what it does not have, within reach. A removed player is silenced but could go on listening until the room is opened again. Names are display names. A guest is sent every chunk the host has saved near them, changed or not. Far terrain does not show a guest what the host has built. Opening or closing a world online sends away whoever was in it by split screen or network, to join again. Public games are unmoderated: names are restricted to plain characters, but nothing filters words — in a name or in the chat — and nothing reports a room. A removed player can come back when the room is opened again |
| Chat and commands | Chat for everyone in the world; seventeen commands run by the owner's game, most for operators (`/settings` changes the world's own settings) | No lasting ban (a player sent away is kept out only while the game stays open); no completing a name or a command with Tab; a command cannot name a place by a player (`/tp ~ ~ ~` is the only relative form); nothing is logged. What the chat held is gone when the world is left |
| Split-screen joining | Any button on a spare controller, then Start | Not tried with real controllers by its author: it was written against the Gamepad API and the split-screen manager, and nothing drives it in a test. With one controller and the first player on the keyboard, the first press in a world is always the question (B hands the controller to the first player) |
| The Players panel | Operator and Remove buttons, numbers after shared names, the network toggle held while guests are in | Checked through the functions behind it in the two-game test, not by looking at it or pressing its buttons |
| PvP | Blows and arrows between players, on by default, the host's rule | The game of whoever is struck decides what a blow does, and believes its size (up to 30) and who sent it: a changed game can hit harder or more often than a weapon allows, within reach. No teams, no safe time after respawning, and other players do not glow under the crosshair |
| Player identity | A hidden code a name; operators and bans go by its key | On this machine's network a game could say it has another player's key if it knew it (a key is told only to the server, which passes it to the other games: every game in a network session can see every key). Online it is tied to the machine, which cannot be put on. Moving to another computer is a new player: the code does not travel |
| Error reports | Kept on the player's own machine, to read and copy | Nothing gathers them: a player has to send them. A crash of the graphics process itself, and a page that freezes without an error, leave nothing. Worker errors are retried and not reported |
| Pausing | A world that is the player's alone stops entirely | Rain already falling and a bolt mid-flash freeze where they are. Sounds that were looping (ambience, rain) go on |
| Clouds | Simple: the cloud field, smooth. Detailed: lobed heaps lit from the side | The Detailed look was judged from screenshots of four skies (part cloud at midday, overcast, sunset) on integrated graphics and its cost was not measured: `npm run bench:render` with `pro+clouds=fast` prices it. At a low angle a little of the sampling pattern shows at a cloud's edge. Rain and cloud shadows still come from the field as it is, so the edge of a Detailed cloud and the edge of its rain can be a few blocks apart |
| The block under the crosshair | A glow on the block as it is drawn; the look passes over the cut-away part of a smooth voxel | Placing against smooth ground still goes by the face of the voxel the look came in by, not by the slope's own direction (a block that is not a cube is met on its own faces) |
| See-through blocks | Leaves and glass are cutouts in the opaque pass; water and ice are blended, ordered exactly along each axis and chunk by chunk | Between axes the order is fixed (horizontal faces first), so the side of an ice block standing in water can blend in the wrong order; glass is clear with a frame, not tinted; only terrain, mobs and players are veiled by cloud (not dropped items or rain) |
| Smooth terrain | The user's four rules (2026-11-20; rule 4 widened for slopes 2026-11-21, and the edges of slopes made gentle the same day): every shape inside its own block, every top off a slope reaching the top of its block (but a lone block or a ridge one wide is a low swell, a quarter of a block, since 2026-11-26), a slope of steps one plane where its steps are within the gentle radius and one more apart (a staircase too) and a ramp that wide at the edge of every other step (a third of a hilltop or a platform at most), the edges of tops five wide or less rounded inside the block that ends, and on level ground nothing read further than the columns next to a voxel; a hidden per-world gentle radius (`gentleRadius`, 0 … 10, 4; 0 is plain blocks); ground of different kinds blends along a ragged line, and a lone block keeps its face; shading is smooth | A ramp is straight, with a gentle crease where it meets the level ground above it. A diagonal slope keeps a ripple (rule 1 holds two corners of each tooth of its zigzag at a whole level): an eighth of a block where its steps are two wide, a tenth where a slanted step line zigzags across a ramp. Steep ground (2026-11-30): a step of two or three blocks is one steep slope, and where three heights meet round a corner the triangle of wall is gone; but a step of four or more is still a cliff (a rounded edge over a wall), a slanting edge of a level top is a row of steep facets down to its outside corners (a smooth diagonal would need lower ground to rise), a top that a ledge meets at one corner alone comes down only a block there, over a little wall, and a pillar or a ridge one wide stands on walls. Steep slopes show earth under a grass top; they are not walked up. Where a staircase meets level ground there is a crease. A block put down within the radius of a step's edge, or a hole dug that near the foot of a step up, reshapes the slope between them; a block put down into a gap in the edge of a step becomes part of the slope, its middle rising as little as a tenth of a block. Blocks put down together into a top wider than five round off at its edges like a hilltop (they cannot be told from one), and on a ramp the ground rises in a little cone round a tree trunk or a cactus (it must meet a Solid block at full height). A lone block or a line one wide is a swell a quarter of a block high and a two-by-two a mound 0.35 high, but three by three is a top at full height: a step in how much a block shows. A two-by-two's middle reads two blocks past it, a little further than rule 4's neighbours. Ground under and beside water is smooth, as on land (2026-12-04): a lone block or a two-by-two put down in a pond at its level is a low swell under the water's surface, not a block standing out of it. Water is carried on over a shore only where it stands open to the sky (not a stream's flow, not under a roof), so under a roof the edge of the water's block can show over a shore. On a ramp a lone block still stands on ground that comes up to the bottom of its block round it (the ground under it must meet it there), so it shows more than on level ground. An edit re-meshes all eight chunks round it. The radius is read when a world loads: changing it reshapes the whole world, and no screen offers it |
| Controller | Play and every menu, analog movement, no pointer lock needed; names typed on a keypad | No rumble; no remapping; the other text boxes (a world's name, the creative search, a network address) still need a keyboard; sensitivity is shared with the mouse |
| Textures | 32 × 32, painted by a script, mipmapped; item icons 64 × 64, painted by a script in the look of the hand-drawn meats | Block textures repeat every block (hidden by the shader's large-scale variation, not removed). 233 of the 255 texture layers are used: paintings of several blocks are 16 texels to a block to fit |
| Draw calls | ~105 at render distance 8 and ~280 on Pro, looking at the horizon — one opaque + one transparent mesh per chunk, each a draw. What a draw costs is now mostly its own GL calls (bind the vertex array and the light texture, one `uChunk` upload, draw). On integrated graphics Pro is still the preset limited by its triangles (1.1 M now, 2.1 M before the caves were left out) | Merge chunks into 2×2 regions (one light volume per region) — about a quarter of the draws |
| Pixels | What a frame costs on integrated graphics is mostly its pixels (*Where a frame goes*): half the resolution more than doubles Classic's frame rate. The drawing buffer follows the screen's pixel ratio up to 2, so a laptop at 150–200% scaling draws two to four times the pixels of a 1080p panel at every preset, Simple included | Resolution that follows the frame time, or a cap on the pixel count rather than on the ratio — both change how sharp the picture is, so they are choices to make, not optimisations. Cheaper sky-light lookup (it is the dearest single thing in the chunk shader) |
| Memory | Chunk geometry is the largest holder: ~330 KB a chunk on the GPU, 107 MB at render distance 8 and 275 MB on Pro (`__wwMemory()`), then voxels (55 MB on Pro) and light volumes | Quantise positions (they are floats, half of each vertex); fewer cave triangles (below) |
| Smooth meshing | About 5,600 opaque triangles a chunk (0.2.0: 3,900), meshing in about 2.8 times a blocky chunk's time: folds in halves, shoulders in quarters, crests in eighths | Fewer samples where a shoulder is seen from far off; inline `SmoothField.get` for in-chunk reads |
| Chunk transfer | Palette snapshot, copied per job | `SharedArrayBuffer` voxel store (needs COOP/COEP headers on the server) |
| World files | Export and Import World: one `.wwworld` file, scanned before it is taken in | An import is read into memory whole, twice (scan, then import): a streamed scan would lift the 2 GB limit. A controller cannot open the "where is it?" window (a browser wants a click or a key for that). A world exported while it is being played holds what had been saved so far. The desktop app's own save window has not been tried by hand |
| Code signing | Unsigned — SmartScreen warns | OV/EV certificate or Azure Trusted Signing |
