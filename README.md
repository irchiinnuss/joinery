# Joinery

**Made in the Joinery, not generated.**

![Joinery 1.0 desktop app showing the Scene Viewer beside Chat: a 3D level is open with the Grill selected and its transform handles visible, the node tree on the left, and the Journeyman conversation on the right with scene and node chips in the message box.](docs/images/joinery-scene-viewer.png)

*Joinery 1.0: the Scene Viewer open beside Journeyman chat, with the selected node attached as context and ready to edit or move by hand.*

Joinery is a native desktop app and Godot 4.7 game-making environment. You pick
something in your game—a node in a scene, a 3D model, a material, a sound, or
lines of code—and tell **Journeyman** what should change. The work is done in
the real creative program that owns it: Blender for 3D models, Krita or GIMP
for 2D art, Material Maker for materials, Surge XT or SuperCollider for sound.
You review every change before and after, then accept or discard it.

Joinery does not use image, 3D, music or voice generators. Every asset is made
in a real tool, kept as an editable source file, and has a recipe that rebuilds
it. Games made with Joinery are plain Godot projects (`project.godot` beside a
lightweight `project.joinery` pointer) and open directly in stock Godot.

**[Download Joinery 1.0.1](https://github.com/irchiinnuss/joinery/releases/tag/v1.0.1)**
(macOS Apple Silicon & Linux x86\_64) ·
[1.0.1 release notes](docs/releases/1.0.1.md)

<details>
<summary>Earlier release notes</summary>

[0.6.0](docs/releases/0.6.0.md), [0.6.1](docs/releases/0.6.1.md),
[0.6.2](docs/releases/0.6.2.md), [0.7.0](docs/releases/0.7.0.md),
[0.7.1](docs/releases/0.7.1.md), [0.7.2](docs/releases/0.7.2.md),
[0.7.3](docs/releases/0.7.3.md), [0.7.4](docs/releases/0.7.4.md),
[0.8.0](docs/releases/0.8.0.md), [0.8.1](docs/releases/0.8.1.md),
[0.8.2](docs/releases/0.8.2.md), [0.8.3](docs/releases/0.8.3.md),
[0.8.4](docs/releases/0.8.4.md), [1.0.0](docs/releases/1.0.0.md)

</details>

## What's in Joinery 1.0

- **Native desktop app.** Built with Tauri, Rust and Svelte 5: fast startup,
  native file dialogs, multi-chat sidebar, and a focused workspace across
  **Chat**, **Review**, **Assets**, **Files**, **Timeline**, **Whiteboard**,
  **Team** and **Export**.
- **Scene Viewer beside Chat.** Open any `.tscn` (3D, 2D or UI) right beside
  your conversation—or inline inside **Files** with a **Scene / Source** toggle.
  Fly with first-person **WASD + Q/E** (`Shift` for 3× speed) and mouse look,
  pick nodes with one click, move/rotate/scale with a 3D rotation ball and
  global `⌘Z` / `Ctrl+Z` undo, collapse Chat for a full-width viewport, press
  **double-Shift** to quick-switch scenes, or click **Open in Godot** to jump
  straight to that scene in your Godot editor.
- **Before / After Review.** Every change arrives with previews, checks against
  your art bible, and one-click **Accept** or **Discard**—including an in-scene
  **Before** overlay when a change touches the open scene.
- **3D & Media Previews.** Inspect `.glb`/`.gltf` models with orbit camera,
  transparent wireframe, and a full animation scrubber; inspect textures by
  individual RGBA channel; audition audio with waveforms; and pick specific
  objects or materials directly into chat.
- **Project Manager & Wizard.** Connect your coding agent, browse recent
  projects with icons, git branches and inline tool/plugin details, or start a
  new game from seven playable blueprints.

![Joinery 1.0 Whiteboard showing Blender 3D models, Krita textures, SuperCollider audio waveforms, Godot scenes, and GDScript changes being built live with Accept and Discard controls.](docs/images/joinery-whiteboard.png)

*The live Whiteboard: Blender models, Krita textures, SuperCollider audio, Godot scenes and GDScript updates side by side, each with one-click Accept or Discard.*

## How a change works

1. Pick an object in the **Scene Viewer**, a part of a 3D model, a sound, or
   lines of code, and write what you want—for example *"move the grill next to
   the back door"* or *"make the hammer handle longer"*.
2. Journeyman runs the owning program in an offline container and edits the
   source file there.
3. The change is checked against your game's art bible (palette, triangle
   budgets, loudness) and shown in **Review** with before/after previews.
4. **Accept** keeps the change on the **Timeline** so it can be reverted later.
   **Discard** restores every file, even when multiple tools were involved.

![Joinery 1.0 Files view showing the project file tree with Scene, Code, Art, Audio and Recipe filters, syntax-highlighted GDScript with an "Add line 150 to chat" action, and the symbol Outline.](docs/images/joinery-files.png)

*The Files workspace: filter by Scenes, Code, Art, Audio or Recipes, inspect code with a live Outline, and attach exact lines directly to chat.*

No art or audio work starts until the game's art bible is approved. The bible
drafted by the **New project** wizard from your answers counts as approved, so
work can start right away. If the bible changes later, approve it again in
`/art`. Journeyman cannot approve the bible or its own changes.

## Play and test

Click **Play** in the top bar (or open **Play scene…** to run a specific scene)
to play your game right from the app. Capture a moment with **F8** to attach
gameplay evidence to a Journeyman draft, record a playthrough as a replay test,
or use **Play preview** to try a proposed change before accepting it.
[Gameplay walkthrough](docs/getting-started.md#5-play-it)

## Tools

| Area | Tools |
|---|---|
| 3D models | Blender 5.2 (MPFB2 humans, Rigify) |
| Materials | Material Maker 1.8, Blender shader nodes |
| 2D, UI and pixel art | Krita 5.2, GIMP 3.0, Inkscape 1.4 |
| Sound | Surge XT 1.3, SuperCollider 3.13, Audacity 3.7 (noise reduction, spectral edits, labels, mixdowns); sound edits (trim, fade, loudness, loops) |
| Music | MIDI rendered through FluidSynth and Surge XT |
| The game | Godot 4.7 scenes, scripts and settings |

Aseprite, REAPER and MuseScore were removed as built-in tools in 0.2
([why, and what to use instead](docs/adr/0025-tool-removals.md)); Audacity came
back in its own offline worker ([ADR 0082](docs/adr/0082-audacity-worker.md)).
You can add any other program to a project as a custom tool. The
[support matrix](docs/support-matrix.md) lists what each tool can do.

## Agents

Joinery works with **Claude Code**, **Codex**, **Gemini CLI**,
**Antigravity CLI**, or **opencode**, using your own subscription or API key.
Each agent signs in with its own login; API keys are stored in your OS keychain
(with a private 0600 file fallback outside your projects). The same rules and
checks apply whichever agent you use.

## Quick start

Download a release from
[GitHub Releases](https://github.com/irchiinnuss/joinery/releases/tag/v1.0.1),
or run from a source checkout. You need `uv`, Docker, Git and a signed-in agent
CLI (or API key). SuperCollider requires Node.js. The first setup downloads the
offline tool images; after that, the creative tools run with networking off.

```sh
uv sync --frozen
uv run joinery new ~/games/my-game --name "My Game" --tools godot,blender,krita \
  --blueprint third-person-3d --features controller,save-load
uv run joinery bootstrap --project ~/games/my-game
uv run joinery launch --project ~/games/my-game
```

`--blueprint` starts from a small playable game. `joinery blueprints` lists the
seven starting points (`blank`, `first-person-3d`, `third-person-3d`,
`platformer-2d`, `top-down-arena`, `memory-cards`, `vr-room`) and
`joinery features` what a game can add (controller support, save/load, online
play, Steam, translations, accessibility, VR, dialogue, enemy behaviour trees,
camera rigs, heightmap terrain). Leave `--blueprint` out for an empty project.
The **New project** wizard in the app asks the same questions.

New to Joinery? [Your first project](docs/getting-started.md) walks through one
small game from start to a shared build.

From a source checkout, build the patched Godot editor and desktop app:

```sh
uv run --frozen python release/build_editor.py --jobs 4
cd app && npm ci && ./scripts/bundle-macos.sh   # or: npm run build:app
```

## Commands

| Command | What it does |
|---|---|
| `joinery new PATH [--blueprint ID --features a,b]` | Make a project, as the wizard does |
| `joinery blueprints`, `joinery features` | List starting points and features |
| `joinery feature add\|remove\|list ID --project P [--plan]` | Add or remove a feature as a reviewed change |
| `joinery setup --project P` | Change a project's tools |
| `joinery bootstrap --project P` | Install the pinned tool servers and offline workers |
| `joinery status --project P`, `joinery doctor` | What each tool can do right now |
| `joinery connect status\|verify --agent ID` | Is the agent signed in, and does it answer |
| `joinery brief --project P`, `joinery bible --project P [--upgrade]` | Write the game brief and art bible |
| `joinery parts MODEL --project P` | List a model's objects, materials and texture maps |
| `joinery transactions list\|accept\|reject\|revert --project P` | Decide, undo or recover changes |
| `joinery history usage\|compact --project P` | Space kept for reverting changes, and freeing it |
| `joinery rebuild --project P` | Rebuild every asset from its recipe and compare |
| `joinery launch [--project P] [--editor]` | Open the Joinery desktop app, or with `--editor` the Godot editor |

The [editor guide](docs/editor-guide.md) has every option.

## Documentation

- [Your first project](docs/getting-started.md): a walkthrough from a starting
  point to a shared build
- [Editor guide](docs/editor-guide.md): the app, Scene Viewer, commands and CLI
- [Support matrix](docs/support-matrix.md): platforms, tools and agents
- [Testing guide](docs/testing.md): how each part is checked
- [Implementation map](docs/implementation-map.md): what is done and its limits
- [Architecture decisions](docs/adr/)
- [Art bible template](templates/art_bible.md)
- [Rules every AI agent follows in this repo](CLAUDE.md)
- [Contributing](CONTRIBUTING.md), [security](SECURITY.md) and the
  [code of conduct](CODE_OF_CONDUCT.md)

## Licence

Joinery is released under the [GNU AGPL-3.0-or-later](LICENSE). The parts that
are copied into your game (the editor add-on, blueprints, features, templates
and kits) and the Godot engine changes are MIT, so your games stay yours to sell
or keep closed. See [LICENSING.md](LICENSING.md) for the full split. Godot and
other bundled components keep their own licences; see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [licenses/](licenses/).
The creative tools are separate programs under their own licences and are not
part of Joinery's code.
