# 0096: Live previews while an asset is made

Status: accepted

## Context

While Journeyman made an asset, the chat showed only words: "Modelling the mug
in Blender: bevel, 2 segments". People asked to see the asset being made, the
way they would watch someone work in Blender. The tools already render review
pictures (`joinery/review.py`), but only once the change is handed over, and
one tool call can run a long script.

The pieces that exist: first-party tool servers (`servers/authoring.py`) run each
operation as a recipe script in the offline worker (`joinery/authoring.py`,
warm Blender in `joinery/warm_blender.py`); the project gateway
(`joinery/gateway.py`) lives in the chat host and calls those servers over MCP;
the host emits the work trail (`bridge/trail.py`) that the sidebar's card shows
(`sidebar_trail.gd`).

## Decision

- **The tool renders its own document.** A live run executes a wrapper
  (`joinery/asset_progress.py`) in place of the recipe. It installs
  `joinery_snapshot` and a line tracer, then runs the recipe with the wrapper's
  own globals, so the recipe's fail-on-error hook and the warm Blender's exit
  code behave exactly as before, and removes both again afterwards. Blender
  renders a 384 px Workbench view of every visible object from a fixed
  three-quarter camera, in a scene of its own that it removes again (with its
  camera and the render result), so the saved `.blend` holds no trace of it;
  in Edit Mode it waits for the next chance. Krita saves the newest document's
  thumbnail. Material Maker's frames are its own exports as they land.
- **When.** The recipe carries one binding line and two calls: before the
  operation's code (the "before" frame) and after it (the last frame, labelled
  with the operation's note). On replay the binding is a no-op, so `joinery
  rebuild` renders nothing and recipes stay byte-stable apart from those three
  lines. Inside a long script the tracer takes a frame every 2 s between
  top-level statements (spaced further when a render is slow), labelled by the
  nearest `# comment` above the work it shows done. A Blender batch takes one
  after each operation, labelled with that operation's note.
- **Transport.** Frames land in `.joinery/progress/<run>/` in the stage, which
  the transaction never inventories, and are listed in `frames.jsonl` only once
  the PNG is whole. The tool server watches that folder and reports each frame
  as an MCP progress notification (the gateway passes a progress callback for
  staged first-party calls, `joinery/mcp_runtime.py`). Paths are project
  relative, so a server in a worker container works the same.
- **Gateway.** `asset_progress.Relay` moves each frame out of the stage into a
  session folder (removed when the gateway closes), throttles each call to at
  most two frames a second keeping only the newest (a frame that a newer one
  replaced is deleted, and the newest still waiting shows when the call ends),
  and emits `asset_progress` events: `{call, tool, app, step, index, image,
  source, transaction_id}` (`bridge.protocol.AssetProgress`). The stage's frame
  folder is removed after every call. A change keeps up to 48 frames for its
  review; the media items whose path is the frames' source or an export carry
  them as `made`.
- **Sidebar.** The frame joins the running call's line
  (`sidebar_live_preview.gd`): the newest picture, crossfading from the one
  before (an instant swap with Reduce motion), the step under it, and a
  filmstrip of keyboard-reachable frames named "Step N: …" that scrolls sideways
  in a narrow sidebar. It is on the live line while that call is the current
  step, and stays in the card's record; when the call ends it rests on its last
  frame. The Review panel's **How it was made** (`review_made.gd`) replays an
  item's frames at two a second, or shows the last one with Reduce motion.
- **Never in the project.** Frames are not assets: they are not committed, not
  in `joinery.lock`, and not kept past the session. A chat record does not keep
  them either.

## Consequences

- Rule Zero holds: every frame is a render by the owning tool of its own
  document; nothing is generated or fetched.
- A live render costs time inside the tool: one Workbench frame per gap, a
  frame at the start and one at the end. The tracer adds a Python call per
  frame entered while the recipe's top level runs.
- Sound work (SuperCollider, Surge XT) shows no live frame yet; a waveform strip
  can follow the same event once a render streams its progress.
- Inkscape vectors and GIMP have no live frames; their single export already
  lands as the trail's picture.
