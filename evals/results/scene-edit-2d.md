# Reviewed scene edits — 2D (Node2D) support

Stage `scene-edit-2d`. Closing the last gap in the agent scene-edit path: a
**2D scene** can have an agent-style change previewed in real Godot and **wait
for review** (Accept / Reject), matching the 3D `Node3D` path.

## What changed

**`godot_addon/joinery/scene_edits.gd`** — `set_transform` no longer casts the
target to `Node3D`:

- The target may be a `Node3D` **or a `Node2D`** (a node that can't be
  transformed at all is refused with `The selected object can't be moved or
  transformed.`); a stale/nonexistent target keeps its message.
- The scene itself may be a 2D scene; `"Open a 3D scene before editing it."` →
  `"Open a scene before editing it."`
- 3D keeps metres / euler degrees / `Vector3` scale. 2D matches `Node2D`:
  `position` = `[x, y]` pixels; `rotation_degrees` = **one scalar** degrees
  (`Node2D.rotation_degrees`, clockwise in 2D; `relative` adds); `scale` =
  `[x, y]`, positive. `_vector2` / `_scalar` / `_positive2` /
  `_check_transform_value` validate shape per kind; a 3-vector on a 2D target
  (or a scalar on a 3D one) is refused before anything applies; invalid batches
  apply nothing.
- Applied to a `Node2D`, records `before`/`after` as **`Transform2D`**
  (`_transform_of`); `prepare_accept` re-checks `_transform_of(node) != after`;
  `reject` restores with `node.set("transform", before)`.
- **Accept uses matching `Transform2D` undo semantics**: `undo.create_action` →
  `add_do_property(node, "transform", after)` / `add_undo_property(node,
  "transform", before)` on the `Node2D`; editor undo/redo restores/reapplies
  the exact `Transform2D`. `commit_action(false)` (no re-execution).
- `create_box` in a 2D scene doesn't break: it still makes a 3D greybox
  `MeshInstance3D`, `reject` removes it (verified). `_generic` (`create_node`
  `Node2D`, `instantiate_scene`, `_place`, `_rest_on`, `reparent`) already
  handled `Node2D`.
- `_write_record` (`.joinery/transactions` provenance) serializes
  `Transform2D`/`Transform3D` via `var_to_str`.

**`godot_addon/joinery/editor_context.gd`** — a `Node2D` row in the agent node
manifest now carries `position` `[x,y]`, scalar `rotation_degrees`, `scale`
`[x,y]`, `type` `Node2D` (was nothing); `Node3D` output unchanged.

**`godot_addon/joinery/plugin.gd`** — `_preview_scene_edit` switches the editor
to the **2D** main screen for a `Node2D`/`Control` scene (was always `3D`).

**`godot_addon/joinery/review_snapshot.gd`** — live before/after capture uses
the **2D viewport** for a 2D scene (`get_editor_viewport_2d`; was always
`get_editor_viewport_3d`); `open_in_editor` opens **2D** for a 2D scene.
(Headless editor: no snapshot, as before.)

**`bridge/codex_session.py`** — message `"Open a scene before asking for a
scene edit."` (no 3D requirement).

**`joinery/editor_ops.py`** (agent-facing `joinery_edit_scene`, agent-neutral
bridge op shapes unchanged downstream; payload is still `edit.model_dump`):

- `Transform.position`: `Vector | Vector2 | None`.
- `Transform.rotation_degrees`: `Vector | FiniteFloat | None` (scalar for a
  `Node2D` target).
- `Transform.scale`: `Vector | Vector2 | None`.
- Bounds re-checked; "Supply a position, rotation, or scale."; `_numbers`.
- Tool schema text: 3D → 3-vectors metres/euler/scale; 2D `Node2D` → `[x, y]`
  pixels, scalar `rotation_degrees`, `[x, y]` scale; `create_box` sizes remain
  3-vector metres.
- `Box` (`create_box`) unchanged; `scene_guard` unchanged and verified on 2D
  scenes (it already worked on `Node2D` levels); `NodeOperation`
  (`create_node` `Node2D`, `instantiate_scene`, `set_node_properties`, …)
  unchanged.

## Checks (numbers)

- `uv run pytest -q`: **5369 passed, 108 skipped, 2 warnings** (0 failures).
  Includes new `tests/test_editor_ops.py` 2D-shape tests.
- `uv run ruff check joinery bridge tests godot_addon`: **pass**.
- `uv run mypy joinery bridge servers`: **no issues in 341 source files**.
- `uv run joinery check all`: **ok**.
- **Godot 4.7.2 (`godot_patches` fork) headless, `tests/godot`:**
  - `run_widget_tests.py scene_edits_test.gd`: **scene edits: ok**. New `_scene_2d`:
    Node2D scene; `set_transform` `relative` + absolute; `position [x,y]`, scalar
    `rotation_degrees`, `scale [x,y]`; reject restores exact `Transform2D`;
    invalid 3-vector/scalar/`[-1,1]`/`[0,1]`-scale/empty-rotation batches
    refused and untouched; plain `Node` refused; `create_box` then `reject`;
    2D `EDITOR_CONTEXT` row `position` `[250.0,120.0]`, `rotation_degrees` `0`,
    `scale` `[1.0,1.0]`, `type` `Node2D`.
  - `run_scene_edit_test.py --mode existing` (`scene_edit_editor_test.gd`,
    real editor): **editor scene edits: ok**. New `_scene_2d_editor`: a Node2D
    scene with a `Lily` at `Vector2(250,120)`; agent-style `set_transform`
    `relative` `[10,0]`, `rotation_degrees 30`, `scale [2,1]` previews
    (`lily.position == Vector2(260,120)`, `rotation_degrees ≈30`, `scale ==
    Vector2(2,1)`), `plugin._edits.pending()` is **true** (waits for review),
    scene file bytes unchanged, `accept_edit_requested` commits, `undo` restores
    exact original `Transform2D`, `redo` reapplies, `PackedScene` round-trip
    keeps `Vector2(250,120)`. 2D main-screen choice exercised.
- `evals/run.py --suite benchmark --list`: ok. `--suite benchmark` without
  `--live` runs **nothing** ("add --live (spends the agent's tokens)"). CLAUDE's
  `--suite testbed|gamedevbench-subset` isn't a `run.py` choice in this repo
  (only `benchmark`). **No live agent eval was run** (would spend the agent's
  tokens; no pinned live agent in this environment).

## Failures & fixes during the work

- `[1.0,1.0] == [1,1]` is **false** in Godot 4.7 array equality; test asserts
  use float components (`[250.0,120.0]`, `[1.0,1.0]`).
- `float.is_equal_approx` doesn't exist in Godot 4.7; `Node2D.rotation_degrees`
  is `float`, use global `is_equal_approx(a, b)`.
- My own test listed `position [1,2]` as invalid for a 2D target; it's a valid
  2-vector for `Node2D`, 3-vector-on-2D is the invalid case. Corrected.
- GDScript `Node` has no `transform` member; read/write via `_transform_of` /
  `node.set("transform", …)`. `_check_transform_value` match per kind.
- A test-scaffold `get_node_or_null(Node2D, name)`; plain
  `get_node_or_null(name) as Node2D`.
- `mypy`/`ruff` clean after schema widening; `_numbers` added.

## Known remaining (not in scope)

- `set_transform` targets only `Node3D`/`Node2D`, not a bare `Control` (UI),
  even though `CanvasItem` has `transform`; main-screen/review pick `2D` for a
  `Control` scene. Pre-existing; unchanged.
- `create_box` in a 2D scene creates a 3D `MeshInstance3D` greybox, not a 2D
  box; `create_node node_type=Node2D/Polygon2D` / `instantiate_scene` are the
  2D-native paths. Not added (not required); verified non-breaking.
- A completely empty editor's preview root is still a `Node3D`.
- Live `--live` benchmark eval not run. No live 2D scene test against the real
  Codex/Codex account (scene-edit-editor live mode not run).

## Reviewer note

No raw script/eval; no arbitrary property writes; no save on preview; nothing
auto-accepted. `relative` for 2D `rotation_degrees` adds scalar degrees. The
user still Accept/Rejects in review; Godot-native undo/redo works. Revertable
provenance record written for `kind=transform` with `Transform2D` before/after.
