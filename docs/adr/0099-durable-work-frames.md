# 0099. Durable frames for "How it was made"

Status: proposed (2026-11-30). Would amend the "Never in the project" and
"Relay" parts of [0096](0096-live-asset-previews.md). Nothing in this ADR is
built: frames are still not stored past the session.

## Context

ADR 0096 streams the owning tool's own frames while an asset is made, keeps up
to 48 per change for its review, and deletes them all when the chat host's
gateway closes (`joinery/asset_progress.py`, `Relay.close`). The desktop app's
Whiteboard (`app/src/whiteboard`, `app/src-tauri/src/live.rs`) shows the same
frames live across chats and offers a replay scrubber. Today that replay only
covers what the board saw while it was open. A change held for review across a
restart keeps `made` paths that point at deleted files, so its "How it was
made" goes empty. People asked to scrub back through how an asset was made after
reopening the app, and before they accept it.

Frames are not assets. They must never enter the project, `joinery.lock` or
git, and nothing may fetch or generate them (Rule Zero): each one is a render by
the owning tool of its own document.

## Decision (proposed)

- **Where.** Kept frames live outside the project, in the app's cache:
  `<cache>/frames/<project-hash>/<transaction_id>/`, next to the existing
  listing and thumbnail caches (`app/src-tauri/src/cache.rs`). The Python host
  writes them to `.joinery/frames/<transaction_id>/` instead when no app is
  attached, which is already outside the transaction's inventory and gitignored.
- **What.** Each frame is written at most 512 px on its long edge, as lossless
  WebP, by the same downscale as the live channel. An `index.jsonl` sits beside
  them, one row per frame: `{file, step, tool, call, at}`. A row is appended
  only once its file is whole (the 0096 rule).
- **How many.** At most 48 frames per change. Thinning is step-aware: the
  first frame and the last frame of every step stay. Between them, frames
  are dropped evenly. This replaces 0096's "drop index 1".
- **How long.** The frames live while their change does. They go when the
  change is accepted or discarded and its Undo window has passed, when the
  transaction is pruned (`history_policy`), or when the project's frame folder
  passes a size cap (64 MB by default, oldest change first). A reverted change
  keeps none.
- **Reading.** A read-only `transaction_frames(project, transaction_id)` command
  lists the index for the Whiteboard's scrubber and the Review panel's "How it
  was made". The chat record still never holds frames.
- **Unchanged.** Live frames still pass through the Relay's 2-a-second throttle
  and the app's pacing (12 a second in all, tiles in sight only). Recipes and
  `joinery rebuild` still render nothing.

## Consequences

- Replay survives a restart and works before a change is decided. It also works
  for a change made while the Whiteboard was closed.
- Disk use grows with open reviews, bounded by 48 frames × ~30–80 KB per change
  and the per-project cap.
- One more thing to clean up: decide, prune and revert must remove the frames.
  A crash can leave orphans, which the next start removes when no open
  transaction names them.
- Privacy is unchanged. The frames are the user's own tools' renders on the
  user's machine. They are never uploaded, and Remote sees only what it sees
  today.

## Alternatives

- **Keep 0096 as is.** Replay works only for what the board saw this session.
  This is the current behaviour and the reason for this ADR.
- **Store frames in the transaction folder.** That is simpler, but the folder is
  copied, inventoried and pruned with the change's files. Frames would then risk
  being treated as part of the change.
- **Record a video.** This needs an encoder. Scrubbing by step is harder, and
  the user already knows the frame list from the trail.
