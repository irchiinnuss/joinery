# Whiteboard — backend gaps

Status: research note, read on 2026-11-30, then partly built the same day. The
view lives in `app/src/whiteboard/`. Built since:

- **The live channel** (section 4, work item 3): `app/src-tauri/src/live.rs`,
  `LiveHub`. Every host event passes through it from the window sink
  (`commands.rs`, `WindowSink::event`), keyed `<host>/<chat>/<call>`. It sends
  `live://work`: lifecycle at once, and frames newest-wins, downscaled to
  512 px lossless WebP in `<cache>/live/`, at most 2 a second per tile and 12 in
  all, and only for tiles the board reports in sight (`live_visibility`). It
  emits the board's own event shape (`app/src/whiteboard/types.ts`) rather than
  the `WorkKey`/`live://frame` split sketched below. Material Maker's full-size
  exports go through the same downscale (work item 4 and the Material Maker row).
- **Code tiles** (work item 5, option 1): `bridge/trail.py` `edit_diff` adds an
  optional, capped `diff` (200 lines, 16,000 characters) to an edit's running
  trail line, built from the call's own arguments. `bridge.protocol.Trail.diff`
  and `joinery_protocol::Trail::diff` both default to "", so older readers are
  unaffected. The hub turns the diff's added lines into a code tile.
- `joinery_protocol::AssetProgress` accepts `task_id` and `chat_id` (work item 2).
- Durable replay is proposed in ADR 0099 and not built.

The rest of this note is the original research.
Claims marked *(inference)* are my reading, not something the code says.

The Whiteboard is a read-only wall: one live tile per piece of work in progress
(tool, chat or agent, asset or file, latest frame or streaming diff, step line,
elapsed), settling into "done, waiting for review" with Accept/Discard, plus a
replay scrubber over saved frames.

## 1. What exists today

The live-frame pipeline is ADR 0096 (`docs/adr/0096-live-asset-previews.md`).
It runs end to end in the Python host and the Godot sidebar; the Tauri app does
not consume it yet.

| Stage | Where | What it does |
|---|---|---|
| Recipe hook | `joinery/asset_progress.py:72-79` | `BINDING`, `START_CALL`, `END_CALL`: three lines in every recipe; a no-op on replay. |
| In-tool snapshot | `joinery/asset_progress.py:149-172` | Renders `NNNN.part.png`, renames it whole, then appends a row to `frames.jsonl` (`:160-162`). |
| Long-script tracer | `joinery/asset_progress.py:182-201` | A frame every `AUTO_GAP` 2 s (`:55`) between top-level statements, spaced by render cost, labelled by the nearest `# comment`. |
| Blender render | `joinery/asset_progress.py:207-253` | 384 px (`SIZE`, `:59`) Workbench, fixed ortho camera, temp scene removed after. Skips Edit Mode (`:211-212`). |
| Krita render | `joinery/asset_progress.py:257-267` | Newest document's `thumbnail(size, size)`. |
| Wrapper | `joinery/asset_progress.py:273-294`, `Live.argv` `:324-340` | Swaps the recipe for `.joinery/progress/<run>/run.py` only for `RENDERERS = ("blender", "krita")` (`:65`) and only when a reporter is set (`:97-99`). |
| Folder watcher | `Live` `joinery/asset_progress.py:297-431` | Polls every 0.2 s (`:61`, `:361-365`); reads new `frames.jsonl` rows (`:386-408`); for Material Maker copies each new export PNG instead (`:414-431`). Each frame goes out as an MCP progress message (`:367-373`). |
| Tool server | `servers/authoring.py:34-46` | `AuthoringServer.call_tool` binds `context.report_progress` as the reporter. |
| Call sites | `joinery/authoring.py:383-397` (edit_document), `:614-639` (Blender batch), `:1124-1133` (scripted export, `watch` only for material-maker at `:1129`) | Wrap each offline run in `Live`. |
| Warm Blender | `joinery/warm_blender.py:175-194` | `request_for` accepts the wrapper (a relative `.py`), so live runs still use the warm process. One command at a time per project worker (`joinery/authoring.py:132-133`). |
| MCP client | `joinery/mcp_runtime.py:375-386`, `:493-495`, `:592`, `:730` | `on_progress` per request, or the connection's `progress` default, passed as `progress_callback`. |
| Gateway | `joinery/gateway.py:1820-1837` `_live_frames` | Only for staged `joinery-*` servers with a transaction (`:1826`); a fresh 12-hex `call` id per tool call (`:1828`). Set on the connection around the call (`:1140-1159`); `_end_live_frames` flushes and removes the stage folder (`:1839-1846`). |
| Relay | `joinery/asset_progress.py:481-577` | Moves each PNG to a `mkdtemp` folder (`:501-505`), throttles per call to 2 fps keeping the newest (`Throttle` `:434-460`, `INTERVAL` `:53`), deletes dropped frames (`:530-532`), keeps up to 48 per transaction (`MAX_FRAMES` `:63`, `_keep` `:563-570`: first and newest stay). `close` deletes all (`:572-577`). One Relay per chat gateway, shared by its lanes (`joinery/gateway.py:451-453`). |
| Event | `asset_progress.event` `:463-478`; `bridge/protocol.py:128-145` | `{kind:"asset_progress", call, tool, app, step, index, image, source, transaction_id}`; `image` is an absolute temp path. |
| Host out | `bridge/stdio.py:106-111`, `:423-424` | `emit` prints a JSON line, feeds the chat recorder and Remote. Lane frames get `task_id` (`bridge/crew.py:602`). |
| Review replay | `joinery/gateway.py:1721-1722` → `Relay.attach` `joinery/asset_progress.py:545-561` | Media items whose path is a frame's `source` or `outputs` get `made: [{image, step, tool}]`; shown by `godot_addon/joinery/review_made.gd:3` ("How it was made"). Sent later in `review_media` (`joinery/gateway.py:1758`). |

Other events a tile can use:

- `trail` (`bridge/protocol.py:101-125`, built in `bridge/trail.py:224-279`):
  per tool call, `running` then `done/failed/skipped`, with `file`, `added`,
  `removed` (from `edit_size`, `bridge/trail.py:505-520`) and a `picture` path
  scraped from the result (`:547-554`).
- `step` (`bridge/protocol.py:75-81`): text, tool, status.
- `progress` text lines (`bridge/stdio.py:420`), e.g. "Working in Blender…"
  (`joinery/gateway.py:1138`) and "Waiting for Krita: another task is using it…"
  (`:1143`).
- `task` (`bridge/crew.py:156-190`): for lanes and chat tasks, already a work
  record: `state` (working, in_review, queued, accepted, …), `step`,
  `transaction_id`, `apps`, `started`, `elapsed_s`, and `chat_id` for chat tasks.
- `editor_view` (`bridge/stdio.py:478-490`, `:200-215`): an agent-requested
  screenshot of the Godot viewport, read-only; in the app the editor link
  answers it without an editor (`app/src-tauri/src/host.rs:234-240`).

## 2. Per tool

| Tool | Frames today | How | Work needed |
|---|---|---|---|
| Blender (typed ops, batches, scripts) | Yes | `BLENDER_RENDER` `asset_progress.py:207-253`; `Live` at `authoring.py:383`, `:614` | None for the feed. Edit Mode steps give no frame (`:211-212`). |
| Blender via the official Blender MCP (`blender` server) | No | `workers.py:79-85` names it `blender`; `_live_frames` skips non-`joinery-` servers (`gateway.py:1826`) | Either route through first-party ops or add a viewport capture to that server's calls. |
| Krita | Yes | `KRITA_RENDER` `asset_progress.py:257-267` | Thumbnail is square and of the newest document only. |
| Material Maker | Partial | Exports copied as they land (`asset_progress.py:414-431`; `authoring.py:1129`) | Frames are full-size textures, one per output map, not a graph view. Needs downscaling (section 4). |
| SuperCollider | No | NRT render (`joinery/tools/supercollider.py:1`) | ADR 0096 `:74`. A waveform strip or level meter from the partial render file; a `progress` row per N seconds rendered. |
| Surge XT | No | Offline VST3 render (`joinery/tools/surge_xt.py:1-4`) | Same as SuperCollider. |
| FluidSynth / music | No | MIDI → FluidSynth + Surge (`joinery/tools/midi.py:1-13`) | Same; a piano-roll frame from the `.mid` is cheap and tool-true. |
| Audio chain (ffmpeg edits) | No | `joinery/tools/audio_chain.py:1-17` | Before/after waveform only; short runs, low value. |
| Inkscape | No (single picture) | `edit_vector` → `_scripted_export` without `watch` (`authoring.py:1088-1089`, `:1129`) | Its export lands as the trail `picture` (ADR 0096 `:76`). Passing `watch` would give one frame. |
| GIMP | No (single picture) | Not in `RENDERERS` (`asset_progress.py:65`) | Same as Inkscape. |
| Godot scenes | No | Scene edits go through the Godot worker or a live edit; `editor_view` is agent-asked only | A post-op viewport capture from the Godot worker, or show the scene text diff. |
| Code / GDScript | No stream | See below | See below. |

**Code today.** Nothing streams. A trail line at call start carries only the
file name and `+added/-removed` counts (`bridge/trail.py:224-237`,
`edit_size` `:505-520`), though the full old/new strings or patch are in the
tool input at that moment (`bridge/claude_session.py:635-638`). The Claude
adapter reads `--include-partial-messages` (`:343`) but keeps only
`text_delta` (`:621-627`), so tool input never arrives token by token. Full
diffs exist only after the fact: `ProjectGateway.text_diff` (`joinery/gateway.py:1671`)
and the app's `diff.rs` (`change_files_in` `:607`, `file_diff_in` `:630`,
using `similar`) over `.joinery/transactions/<id>/stage`
(`joinery/transactions.py:50`, `:373`).

A streaming diff needs, cheapest first:

1. **Per-edit hunks** at trail start: add an optional `diff` (unified, capped,
   e.g. 200 lines) to the trail event, built from the tool input (Edit
   `old_string/new_string`, Write content vs the staged file, Codex
   `apply_patch`). One chunk per edit call; good enough for "watch code being
   written".
2. **Stage watch on the Rust side**: poll the transaction's `stage/` for text
   files whose mtime changed and diff them against `original/` with `similar`
   (already a dep). Agent-agnostic, needs no Python change, but only sees
   whole-file states.
3. **Token streaming**: parse `input_json_delta` partial JSON per provider.
   Fragile, provider-specific; not worth it first *(inference)*.

## 3. Gaps for a multi-chat wall

**One host per app.** `AppState` holds one `Option<Host>`
(`app/src-tauri/src/commands.rs:17-21`); `start_chat` stops the old host
before spawning (`:332-337`). `Host::spawn` (`app/src-tauri/src/host.rs:71-166`)
reads stdout frames (`:131-139`) and `handle_event` passes every event as raw
JSON to the sink (`:216-243`); `WindowSink` emits it unchanged as
`host://event` (`commands.rs:305-308`); the webview listens in
`app/src/lib/api.ts:95`. Nothing in Rust looks at `asset_progress`; no app code
reads it. `worker.rs` is a read-only CLI worker (`:25-35`) and plays no part.

**Concurrency lives inside the host.** Several chats and agents run at once in
one host: parallel tasks as gateway lanes (`joinery/gateway.py:537-571`) and
`chat_task` turns from other chats (`bridge/stdio.py:1497-1513`), up to a
per-project limit (`bridge/crew.py:63`, `:282-284`). So a single host stream
already carries a multi-chat wall's events, keyed by `task_id`/`chat_id`.
Gaps:

- Lane frames carry `task_id` but not `chat_id` (`bridge/crew.py:602`), unlike
  other task events (`_tagged`, `:847-854`). A chat task's frames cannot be put
  on its chat's tile.
- `joinery_protocol::AssetProgress` is `deny_unknown_fields`
  (`rs/crates/joinery-protocol/src/messages.rs:121-137`), so a tagged frame
  falls to `Incoming::Other` (`:266-285`). Harmless today (raw is kept), but a
  typed Rust consumer needs `task_id`/`chat_id` fields.
- The frame `call` id is the gateway's own uuid (`joinery/gateway.py:1828`), not
  the provider's tool-call id that `trail` uses. Nothing links a frame to its
  trail line, so a tile cannot show "step 3: Bevel" from the trail and the
  frame from the Relay as one work item without guessing by time.
- The main chat turn has no `task` event; only lanes and chat tasks do. Its
  tile needs `trail` + `progress` + `done` stitched together.
- App tools are serialised per worker image (`WorkerSlots`,
  `joinery/claims.py:367-420`): two tiles on Blender means one waits. The
  "Waiting for …" `progress` text (`gateway.py:1143`) is the only signal;
  a `queued` lifecycle state should come from it.
- Two projects at once would need several `Host`s in `AppState`; out of
  scope for a first wall *(inference)*.

**Where frames live and how long.** In the stage while the call runs
(`.joinery/progress/<run>/`, removed after each call: `gateway.py:1846`), then
in a `tempfile.mkdtemp` folder (`asset_progress.py:504`) deleted when the
gateway closes (`gateway.py:2185` → `asset_progress.py:572-577`). On macOS that
folder is under `$TMPDIR` (`/var/folders/…`), outside the app's asset-protocol
scope `$HOME/**` (`app/src-tauri/tauri.conf.json:28-30`), so `convertFileSrc`
on today's `image` path would likely be refused *(inference: check)*.

**Replay.** Frames survive only as `made` lists for the review while the host
lives, capped at 48 per transaction with the middle thinned
(`asset_progress.py:566-569`). A review held across a restart
(`gateway.py:2166-2167`) keeps `made` paths that point at deleted files. ADR
0096 says frames are not kept past the session and not in the chat record
(`:63-66`). The trail keeps no frames at all. Missing for a replay scrubber:

- A durable frame store per transaction, outside the project (frames are not
  assets): e.g. the app cache (`app/src-tauri/src/cache.rs:10-22`) under
  `frames/<transaction_id>/`, with an index (`index.jsonl`: step, tool, call,
  time, file). This reverses part of ADR 0096 and needs a new ADR.
- Deletion when the transaction is accepted, discarded or pruned, and a size
  cap per project.
- Thinning that keeps every step's last frame instead of dropping index 1
  blindly, so a scrub shows each step.
- A Rust command to list a transaction's frames for the scrubber.

## 4. Proposed live channel (Rust side)

Read-only: the channel only consumes host events and files. It sends nothing to
the host or the tools; Accept/Discard stay on the existing `decide` command
(`app/src-tauri/src/lib.rs:102`).

```
 joinery chat (host)                    Tauri (Rust)                      webview
 ───────────────────                    ────────────                      ───────
 asset_progress / trail / task  ──►  host.rs handle_event ──► host://event (unchanged)
 progress / review_media / done         │
                                        └─► LiveHub.ingest(host, event)
                                              │  key = (host, chat, call)
                                              ▼
                                        WorkSlot (watch::Sender<Latest>)
                                              │  latest wins, older dropped
                                              ▼
                                        Pacer (2 fps/tile, 12 fps total,
                                               visible tiles only)
                                              │  downscale ≤ 512 px → WebP/JPEG
                                              │  overwrite live/<work>.webp
                                              ▼
                                        emit live://work, live://frame ──►  tiles
```

**Keying.** A work item is `(host, chat, call)`: `host` is the app's host id
(one today), `chat` is `chat_id` or the main chat, `call` the Relay's call id
for frames, the trail id for code. Until the host links them (section 3), the
hub binds a frame call to the running trail line of the same task by order.

**Slots.** One `tokio::sync::watch` per work item holding only the newest frame
path and step. No queue per tile; a new frame replaces an unsent one and the
replaced file is unlinked. The hub's map is bounded (e.g. 64 live items); done
items leave the map once `done` is sent.

**Downscale.** Reuse `image = 0.25.10` with `png`, `jpeg`, `webp`
(`app/src-tauri/Cargo.toml:28`) and the `thumbnail` pattern in
`cache.rs:69-79`. Long edge ≤ 512 px (Blender/Krita are already 384; Material
Maker exports are full size). Encode to WebP or JPEG. Run in
`spawn_blocking`. No new dependency. `similar` (`Cargo.toml:31`) covers diff
chunks. There is no `notify` crate, so stage watching (code option 2) polls.

**Rate.** Per tile ≤ 2 fps (the Relay already caps 2 fps per call,
`asset_progress.py:53`); global ≤ 12 frames/s across tiles, round-robin over
tiles with a pending frame. The UI reports visible tile keys
(`live_visibility(keys)` command); hidden tiles get 0 fps but keep their slot
current, so scrolling in shows the newest frame at once. When the window is
hidden or minimised the pacer stops emitting frames and keeps only lifecycle
events.

**Transport to the webview.** Write each emitted frame to a per-work file
under the app cache (`<cache>/live/<work>.webp`, inside `$HOME/**` on macOS and
Linux), overwrite it in place (write temp, rename), and emit the path plus a
`rev` counter. The webview uses `convertFileSrc(path) + "?rev=" + rev`. No image
bytes go through IPC events. Inline `data:` bytes are allowed by the CSP
(`tauri.conf.json:27`) but would push ~20-40 KB per frame through JSON; use
them only as a fallback.

**Payloads** (TypeScript-ish):

```ts
type WorkKey = { host: string; chat: string; call: string };

type WorkEvent =                                         // live://work
  | { type: "started"; key: WorkKey; tool: string; app: string;
      kind: "asset" | "code" | "sound" | "scene";
      target: string;              // res:// asset or file
      task_id?: string; title?: string; started_ms: number }
  | { type: "step"; key: WorkKey; text: string; index?: number }
  | { type: "queued"; key: WorkKey; waiting_for: string }  // WorkerSlots wait
  | { type: "diff"; key: WorkKey; file: string;
      hunk: string; added: number; removed: number; seq: number }
  | { type: "done"; key: WorkKey; transaction_id: string;  // → review tile
      elapsed_ms: number }
  | { type: "failed"; key: WorkKey; reason: string }
  | { type: "cancelled"; key: WorkKey };

type FrameEvent = {                                       // live://frame
  key: WorkKey; path: string; rev: number;
  step: string; index: number; width: number; height: number };
```

Sources: `started` from a trail `running` line naming an app or file, or the
first frame; `step` from frames' `step` and trail text; `queued` from the
"Waiting for" progress text; `done` from the trail end plus the task's
`transaction_id` / `review_media`; `cancelled` from a `cancel` or a task in
`stopped`.

**Cleanup.** Delete `<cache>/live/` at start and on host exit
(`host.rs:153-156` status `Exited`) and app exit (`lib.rs:142-153`). Unlink a
work item's live file when its review is decided. Durable replay frames are a
separate store (section 3).

**Backpressure.** Tauri `emit` does not block, so the bound is the slot
model: at most one pending frame per work item and one file on disk per work
item. Lifecycle events are small and unthrottled. The existing
`host://event` stream is untouched; the Whiteboard can also be built from it
alone, but then every frame's full-size path and every trail line reach every
view.

## 5. Work items, in order

1. Python: add `chat_id` to lane frames (`bridge/crew.py:602`) and the
   provider's trail call id to the frame (`gateway._live_frames` knows only the
   MCP call; thread the trail id through or emit a `call_link` event).
2. Rust protocol: let `AssetProgress` accept `task_id`/`chat_id`
   (`messages.rs:121-137`).
3. Rust `LiveHub` in a new `app/src-tauri/src/live.rs`: ingest from
   `handle_event` (`host.rs:242`) via the sink, slots, pacer, downscale with
   `image`, cache-dir files, `live://work` and `live://frame`, a
   `live_visibility` command.
4. Move or copy Relay frames into a folder the asset protocol can serve (or
   let the hub read them and write its own downscaled copy, which item 3 does).
5. Code tiles: optional `diff` hunk on trail start (Python), forwarded as
   `diff` events; stage-polling fallback in Rust.
6. Durable replay store per transaction with step-aware thinning, deletion on
   decide/prune, a `transaction_frames` command; new ADR amending ADR 0096.
7. Sound tiles: periodic progress rows from SuperCollider/Surge/FluidSynth
   renders, drawn as a waveform strip in Rust (same `image` crate).
8. Godot scene tiles: a post-op viewport capture from the Godot worker.
9. Blender MCP (`blender` server) calls: decide whether they get frames or
   show step text only.
