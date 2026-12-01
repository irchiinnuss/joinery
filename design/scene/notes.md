# Seeing a scene beside the chat: feasibility notes

Three ways to draw a `.tscn` inside the app were each tried with a small spike and measured on
Yard Day (a copy of it; the project itself was only read). Spike code: `design/scene/spike/`.
Raw results: `design/scene/spike/results/` (`godot.json`, `three.json`, `survey.json`).
Machine: Apple M2, macOS. Editor: Joinery's own build, Godot 4.7.2, found by the app's lookup.

## Recommendation

**Option 2: Godot draws the scene, hidden, and the app shows its frames.** One renderer, the real
one. Keep three.js reconstruction only as a labelled draft for the case where Joinery's own
editor build is missing.

| | three.js reconstruction | Godot-rendered | Hybrid |
|---|---|---|---|
| Scenes shown as Godot's editor shows them | 56 of 82 by outline only, look differs in all | 82 of 82 | 82 of 82, after the true frame lands |
| Scenes that need their scripts to show anything | 0 of 7 | 6 of 7 (the 7th is a shader overlay that is invisible until the game drives it) | same as Godot |
| UI scenes | 0 of 3 | 3 of 3 (2 only with scripts running) | same as Godot |
| First picture, cold | 26 ms median, 1.2 s for the biggest level | 1.2 s (process start 1.1 s + open 80 ms + frame 50 ms) | draft at once, truth 1.2 s later |
| First picture, warm | same | 26 ms median to open a scene, 1.5 s for the biggest level | same |
| One frame while orbiting, 1280×800 | 0.2 ms objects, 26–39 ms levels (untuned) | 16–32 ms round trip | 0.2–39 ms, then a visible swap |
| Picking a node | free (it has the objects) | ID pass, 16–53 ms, exact | two code paths that must agree |
| Cost | none idle | 151 MB, 2% of a core idle | both |
| New code to keep | a second renderer: parser, materials, import rules, UI layout | one script, one process, one frame channel | all of it |

Why not three.js alone: half of what makes Yard Day look like Yard Day is not in the files it can
read. Why not the hybrid: Godot is already fast enough to orbit (30–60 frames a second), and a
draft that swaps to the truth shows the grass popping in and the floor changing material on
every open. The draft earns its place only where Godot can't run hidden.

## How Yard Day's scenes break down

82 scenes (`.godot/`, `.joinery/` and `addons/` left out), counted by `spike/three/survey.mjs`
and confirmed by Godot's own classification in `spike/godot/bench.py`.

- **Kind:** 79 are 3D, 3 are UI (`core/main.tscn`, `game/phone/phone_feed.tscn`,
  `game/hangout/buzz_overlay.tscn`), **0 are 2D**. No TileMap, no Sprite2D anywhere: the 2D path
  could not be measured on this project.
- **Level or object:** 3 levels (`backyard_blockout`, `home_yard`, `level`: they bring a sky or a
  sun), 76 objects. 65 of the objects are placed by another scene; the other 11 are only loaded by scripts.
  One scene (`generated_yard`) is a single node whose script builds a whole level: the file can't
  say what it is.
- **What they are made of:** 456 placed sub-scenes and models (95 `.glb` references, 78 `.tscn`),
  42 CSG boxes, 25 mesh nodes, 110 script references. 73 of 82 scenes carry at least one script.
- **Inherited scenes:** none in Yard Day. Only 3 scenes change a node inside a placed model.
- **Scripts change the picture in half of them:** with scripts running, 41 of 82 scenes draw a
  different set of things than the file holds (35 gain some, 6 lose some). 7 scenes draw nothing
  from the file alone.

## 1. three.js reconstruction

Spike: `spike/three/tscn.mjs` (parser, instance expansion, kind and gap detection),
`viewer.js` (draws the tree: models through GLTFLoader, primitive meshes, CSG boxes, cylinders
and spheres, StandardMaterial3D, sun, omni lights, sky colour), `compare.mjs` (a real browser on
the GPU, same camera as Godot, silhouette compared pixel by pixel at 480×300).

**Numbers**

- Parsing all 82 scenes with their placed scenes expanded: 25 ms in total.
- Load: 26 ms median; 0.9 s for `home_yard` (103,000 triangles), 1.2 s for `backyard_blockout`
  (280,000 triangles).
- Frame: 0.2 ms for objects. 26 ms (`home_yard`, 403 draw calls) and 39 ms
  (`backyard_blockout`, 1,106 draw calls) for levels, slower than Godot's own 7 ms draw of the
  same scenes. Instancing and merging would fix it; that is more code.
- **Outline against Godot's editor view, 79 3D scenes:** 5 draw nothing in either. Of the 74 that
  draw something: 56 match at 0.95 or better (intersection over union), 12 at 0.80–0.95 (thin
  props, mostly edge pixels), 4 at 0.50–0.80, 2 not at all.
- By the stricter file check (every drawn node is one three.js can build, and no attached script
  builds or draws): 19 of 82 are certain, 55 partial, 8 empty.
- The outline is not the look. `captures/draft-hangout.jpg` beside
  `captures/level-hangout-before.jpg`, same camera: the lawn is bare, the patio tiles are plain,
  colours and shadows differ.

**What breaks**

- `@tool` scripts: `grass.tscn` and `tall_grass.tscn` are one node and a script; Godot's editor
  shows the grass, three.js shows nothing (outline 0.00). `hedge.tscn` 0.65.
- Content built in `_ready`: plank pile, sawhorse, hand saw, pool test kit, the generated yard,
  the menu, the phone feed. Empty in three.js, and empty in Godot's editor too.
- Shader materials (pool water, `buzz_overlay`), particle systems (4 scenes), Label3D (3),
  meshes a script assigns (3), a subtracting CSG shape (1): skipped.
- Godot materials on models: three.js reads the `.glb` as exported, so anything the project
  changes after import (texture filtering, triplanar tiles, material swaps, `.import` settings,
  changes to a node inside a model) is lost.
- Environment: sky, fog, tonemapping, ambient light and shadow settings are approximations at best.
- UI: 0 of 3. Control layout needs Godot's containers, themes and fonts.
- 2D: Sprite2D and Polygon2D are easy; TileMap data and its TileSet would need their own decoder.
  Not measured, Yard Day has none.

## 2. Godot-rendered

Spike: `spike/godot/scene_view.gd` (a SceneTree script, started with `--script`, that draws one
scene into an offscreen SubViewport and answers JSON requests on a local socket), `client.py`,
`bench.py`, `focus.py`, `masks.py`, `capture.py`.

Two modes, because "faithful" has two meanings:

- **As saved** (default): scripts that are not `@tool` are taken off before the scene enters the
  tree and the project's autoloads never start. This is what Godot's own editor viewport shows.
  No game code runs.
- **Scripts running:** autoloads stay and every `_ready` runs, then the scene is frozen. Shows
  what scripts build (`generated_yard`: 1 node becomes 901; `phone_feed`: 7 become 77).
  It is the game, so it has the game's side effects: the HUD and crosshair appear over the level,
  fog comes on, the squirrel and the player hide themselves. Run with a HOME of its own so saves
  and settings are never touched.

**Latency** (1280×800, JPEG at 0.85, round trip through the socket, 36 frames each)

| Scene | Nodes | Open | Frame median | p95 | of which draw / read back / encode |
|---|---|---|---|---|---|
| `raccoon.tscn` | 4 | 24 ms | 15.9 ms | 17.0 | 0.5 / 3.2 / 8.0 |
| `level.tscn` | 42 | 32 ms | 18.0 ms | 26.2 | 0.7 / 4.2 / 8.4 |
| `home_yard.tscn` | 527 | 654 ms | 30.1 ms | 33.4 | 6.9 / 11.1 / 7.5 |
| `backyard_blockout.tscn` | 1,607 | 1,535 ms | 31.9 ms | 37.4 | 6.2 / 13.1 / 7.5 |

- Other sizes and formats on `home_yard`: 640×400 JPEG 18 ms (10 kB); 1920×1200 JPEG 45 ms
  (54 kB); 1280×800 raw 23 ms (4 MB); PNG 136 ms; WebP 101 ms. JPEG while moving, PNG or raw for
  a still that must be exact.
- Opening a scene, all 82: 26 ms median, 156 ms p95, 4.1 s for the first open of
  `backyard_blockout` (1.5 s once its models are loaded).
- Cold start, three runs: 1.21–1.25 s from launching the process to the first frame of
  `level.tscn`. The very first run after a reboot took 3–4 s.
- Idle: 2.2% of one core, 151 MB (246 MB after touring every scene). Nothing is drawn unless asked.

So: stills on demand are instant, and a stream while dragging is practical. At 640×400 the loop
gives 40–60 frames a second, at full size 30. Send the small size while the camera moves and one
full-size frame when it stops.

**Focus on macOS** (`focus.py`, and every `bench.py` run)

- With `JOINERY_BACKGROUND=1` (patch 0021) and `--audio-driver Dummy`: the frontmost app never
  changed across start, open and 30 frames; the process is listed as `UIElement` (no Dock icon,
  no menu bar); no sound.
- The patch alone leaves a 32×64 window at desktop level in the screen's corner. Started with
  `--position -30000,-30000` and then set borderless, 16×16 and off every screen, the window
  server reports it as not on screen, and frames still come.
- **This needs Joinery's editor build.** Stock Godot has no such switch: it would show a window
  and a Dock icon and take focus, and `--headless` draws nothing at all (as
  `review_scene_shot.gd` already says). Stock-only installs get the three.js draft, or no picture.
- Mouse capture: a game script could capture the pointer in the scripts-running mode. The spike
  resets the mouse mode every frame; Yard Day captures only when a level starts, which this never
  triggers.

**Picking through an ID pass**

- One more draw of the same view with every drawn node in a flat colour of its own, lights, sky,
  anti-aliasing and tonemapping off. The reply lists the node path for each colour.
- 16 ms (`raccoon`), 17 ms (`level`), 29 ms (`home_yard`, 256 drawn nodes), 53 ms
  (`backyard_blockout`, 764). Every pixel decoded to a real node: 0 unknown ids, 0 mixed pixels
  (6 bits a channel, 262,143 ids).
- The app keeps the ID picture of the current still, so hover and click need no round trip; a
  pixel maps to the drawn node, then up to the node the open scene owns (a placed scene is picked
  as one thing, like in Godot). `captures/level-hangout-ids.png` is the ID pass of the patio.
- The selected node's rectangle on screen comes back with the frame (used for the selection box
  in the board's pictures).
- Not spiked: picking in 2D and UI (by rectangles, no pass needed), nodes that draw nothing
  (markers, collision shapes, lights) which need gizmo icons, and transparent things.

**Framing**

- Objects: fit the whole bounds, three-quarter view, a neutral backdrop and one sun when the scene
  brings no light (as `review_scene_shot.gd` does). 73 of the 79 3D scenes got a light added and 76 a backdrop.
- Levels: fitting the whole bounds is useless. `home_yard` is 24 m of yard on a 400 m ground
  plane; `backyard_blockout` is 80 m on 600 m. The spike frames the middle 90% of what the level
  places and ignores anything bigger than that area. The level's own cameras can be offered as
  views (the request takes a camera path).

**Risks**

- A second Godot process with the project loaded, beside the user's editor if it is open. It
  only reads, but it needs the import cache to exist; a project that was never opened in Godot
  must be imported first.
- A scene with a parse error or a missing dependency fails to load. All 82 of Yard Day's loaded.
- The change waiting for review is a staged scene outside the project (ADR 0066). The renderer
  takes absolute paths, so before and after are two opens with one camera
  (`captures/level-hangout-before.jpg`, `-after.jpg`; the "after" here is a hand-edited copy).
- Stripping scripts happens after `instantiate()`, so a script's `_init` has already run. The
  editor avoids that with placeholders; product code should too.
- Frames go over a local socket in the spike. In the app they belong on the existing live frame
  channel (`live.rs`), not written to disk; ADR 0099's rules for kept frames don't need to change
  because these are not kept.
- Later, not now: Godot 4.5+ has an embedded display server on macOS (the editor's own Game tab
  uses it) that draws into a layer another process hosts. That would be a live view with no
  readback, at the cost of native code and a private macOS API.

## 3. Hybrid

Both spikes share one camera model (`viewer.js` takes the bounds, yaw, pitch and focus that
`scene_view.gd` uses), so a draft and a true frame line up: see the two patio pictures.

- It works mechanically. three.js would give 0.2 ms frames on objects while Godot's 16 ms is
  already below one display frame at 60 Hz.
- On levels three.js is slower than Godot until it is tuned.
- Every open would show the wrong picture first, then the right one. With grass, tiles and fog
  missing from the draft the swap is large, not a refinement.
- Two renderers must agree on framing, selection and picking for ever.

Worth keeping from it: the same camera model, and the parser. `tscn.mjs` reads a scene's nodes,
kind, placed scenes and who places it in under a millisecond without starting Godot, which is
what the node tree, the kind label, the breadcrumb and the context chips need before the first
frame arrives.

## What this means for the view

- The view says which picture it is showing: **As saved** or **Scripts running**, and for a scene
  that draws nothing as saved it says why and offers the other.
- Kind comes from the file at once (3D, 2D, UI; level or object; placed by N scenes), framing
  follows from it.
- A placed scene is one node in the tree with an Open action; its own tab or a breadcrumb back is
  a design choice (see the board).
- The chat gets two chips from here: the open scene (`scene`, exists in `app/src/context/chips.ts`)
  and the selected node (a scene path plus a node path; new).
