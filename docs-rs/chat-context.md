# Chat context: assets, parts, files and changes as chips

Assets, mesh parts, textures, sounds, files and their lines, scenes, changes and diff hunks can go into a message as chips. Layout A was picked: the chips sit inline in the composer, with a "what will be sent" hover card and an "@" picker. It is built in `app/src/context`. Board: `design/context/index.html`. Proposal: `design/proposals/context-a.DESIGN.md`.

## Ways in

Every way in ends at `addChip` (`app/src/context/state.svelte.ts`):

- **"Add to chat"** (`context/AddToChat.svelte`) on:
  - asset cards (`views/AssetsView.svelte`);
  - the preview header, and each part tile (`preview/PreviewPane.svelte`);
  - Files rows (`files/FileTree.svelte`) and the Files actions, for a file or the lines picked (`files/FileActions.svelte` → `askAbout`);
  - change cards (`components/ChangeCard.svelte`);
  - Review rows (`components/review/ReviewRow.svelte`);
  - Timeline rows, with a change or a bare commit (`views/timeline/TimelineRow.svelte`);
  - diff hunks: the after-side lines, with the change (`diff/TextDiff.svelte` `onhunk`, `diff/DiffView.svelte`).
- **⌘L**: `add-to-chat` in `lib/shortcuts.svelte.ts`, the shortcuts sheet, and the Chat menu (`src-tauri/src/menu.rs`). It adds `ctx.selection`, which the preview and Files keep current, or else the selected change.
- **Part picking** in the 3D preview (`preview/ModelViewer.svelte`; see below).
- **Drag and drop** onto the composer:
  - an `application/x-joinery-chip` JSON chip, which anything with "Add to chat" carries;
  - a `text/plain` res:// path.
- **Pasting** one or more res:// paths.
- **"@"** in the composer, or "@ Context": `context/AtPicker.svelte`, over the workspace items, their parts, the Files listing (scenes and files) and the changes. "Browse files…" opens the system file picker.

Chips are kept per chat draft in localStorage (`joinery.contextDraft:<project>`, keyed by chat id). They are reordered by drag or ⌥←/⌥→, and cleared once a message is sent. The selected change rides along as its own chip while `app.contextChange` is set, as before.

## The prompt payload

The host already understands the Godot addon's shape. Each chip is sent as a flat dict of strings in the prompt's `targets`, and the request text also gets a `Context:` line per chip.

**The route.** `api.sendMessage(text, chatId, selection, targets)` → `send_message(text, chat_id, mode, model, targets)` → `prompt_message` (`app/src-tauri/src/commands.rs`) → `UiMessage::Prompt(UiPrompt { targets, .. })` (`rs/crates/joinery-protocol/src/messages.rs:322`).

**`flat_targets`** turns numbers and booleans into text, drops nested values, and drops any chip without an `id`. The host does the same (`bridge/stdio.py:585-592`).

**What the host does with the line.**
- It builds `bridge/protocol.py:31` `Prompt` with `targets` (the ids) and `target_context` (the full dicts) (`bridge/stdio.py:652-663`).
- Chips with a `part_kind` go to `.joinery/part_targets.json` for the tool servers (`joinery/parts.py:810` `write_targets`).
- The agent reads the dicts verbatim under `Selection:` (`bridge/provider_process.py` `turn_part`).

**The addon's shape.**
- File chips: `target_chip.gd:214` `for_resource` (`id`, `label`, `kind`, `resource`, `source`).
- Part chips: `target_chip.gd:242` `for_part`, which copies `joinery/parts.py:197` `Part.target()` and adds `tool`, the owner capitalised.

**What the app sends** (`context/chips.ts` `toTarget`):

| chip | keys |
|---|---|
| asset (`alligator.blend`) | `id` (res://), `label`, `kind: Object`, `resource`, `source`, `owner`, `tool`, `recipe` |
| texture, sound, material, model, scene, file | as above, with `kind` Image, Audio, Material, Object, Scene or Resource; `source` is the item's source document |
| mesh part, from the registry | the registry's `Part.target()` dict as is, plus `tool` |
| mesh part, from the glTF's names | `id` = `res://…glb#object=Body&material=Belly`, `part_kind: object\|material`, `object`, `material`, `slot`, plus the owner and source from the workspace listing |
| file lines | `kind: Resource`, `lines: "328-343"`, `id` = `res://game/ui/hud.gd:328-343` |
| diff hunk | file lines, plus `transaction_id` |
| change | `id` = `change:<id>`, `label`, `kind: Change`, `transaction_id` |
| Timeline commit with no change record | `id` = `commit:<sha>`, `label`, `kind: Change`, `commit` |

`lines`, `transaction_id` and `commit` are new keys, because the addon had no such chips. The protocol stays compatible: the keys are strings in the same list, and older hosts pass them through to the agent unchanged.

## What the host adds for line and change chips

`joinery/chat_targets.py` is shared core, so every agent gets it. `bridge/provider_process.py` `picked` adds its output after the selection and the nearby files:

- **`Changes the user named:`** gives, for each `transaction_id`, its state, summary and files.
- **`Lines the user picked:`** quotes each `lines` range on its `resource`, numbered. A hunk chip whose change is waiting for review is read from that change's stage. Each chip quotes at most 200 lines, and 400 in all; a bad or missing file is skipped.
- `chat_targets.paths` gives the nearby files and scoped rules each chip's res:// path, without its line range or part. A `change:` or `commit:` id is not treated as a file.

Tests: `tests/test_chat_targets.py`.

## Part picking and the registry

**What the addon did.** `godot_addon/joinery/part_pick.gd` cast a ray against each mesh's triangles. It took names from the glTF extras (`joinery_name`, by material name, never slot index) and voted skin weights into body regions (`part_for` :386).

**What the app does.** In `ModelViewer.svelte`, "Pick a part" switches to picking.
- Hover casts a three.js ray and highlights, in brass, one object (a glTF node: a group of one mesh per material slot), or with Material chosen, one slot. A tag follows the pointer with the name.
- A click calls `pick(object, material, slot)`. Names come from `userData.joinery_name` (GLTFLoader puts extras there), else from the node or material name.

**Resolving the pick.** `PreviewPane.svelte` `onPart` asks the registry once per model, through `asset_parts(project, asset)` (`commands.rs`). That runs `joinery parts <asset> --project P --json` (`joinery/parts.py:891`), which returns `{resource, source, owner, counts, parts: [Part.target()…]}`.
- `chips.ts` `findPart` matches a material by `part_kind: material` and `material`, and an object by `part_kind: object`, else `region`, and `object`.
- The matched dict is sent as is, so the tool servers match it through `part_targets.json` by `owner_source`.

**The fallback.** When the registry can't answer, the chip is named from the glTF (`named: "gltf"`) and its hover card says so. That happens when there is no part inspection, or for a non-Blender source (`parts.py:693`).

**Not on the long-lived worker.** `parts` isn't added to `worker::read_only`. An asset with no cached report is inspected in Blender, which takes a while and writes `.joinery/parts/`. On the worker it would hold up the listings queued behind it, so it runs as its own process.

Fixture: `app/tests/fixtures/parts-cube.json`, made by `joinery/parts.py`'s own `blender_parts` and `as_json` for the fixture cube.

## Tests

- **Playwright, `app/tests/e2e/context.spec.ts`:**
  - each way in;
  - registry picking, and the glTF fallback;
  - removing, reordering and per-draft chips;
  - the hover card;
  - the exact `send_message` targets;
  - dark and light baselines of the chips with the hover card and of the "@" picker.
- **Rust:** `commands::tests::a_prompt_carries_the_chips_as_the_addon_sends_them`, plus the menu tests.
- **Python:** `tests/test_chat_targets.py`.
- **Screenshots:** `BOARD=1 npx playwright test contextboard` writes `design/context/chosen-*.png`.

## Still to do

- Show the chips a past message carried in the transcript. `bridge/chat_record.py:239` already saves them.
- Body regions and bones in part picking. The registry has them (`part_kind: region`), but the picker offers only Object and Material.
