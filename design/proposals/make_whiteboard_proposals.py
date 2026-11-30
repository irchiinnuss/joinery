"""Write the chosen Whiteboard proposal (layout A, the free canvas) as a DESIGN.md copy.

Run from the repo root: python3 design/proposals/make_whiteboard_proposals.py
Then lint and diff it against DESIGN.md (see design/README-design-md.md).
The view is app/src/whiteboard; the board is design/whiteboard/index.html.
Layouts B (control room) and C (lanes) were not picked.
"""
from pathlib import Path

BASE = Path("DESIGN.md").read_text()
ANCHOR = "- **Status dot (`status-dot-*`):**"
assert ANCHOR in BASE

# Shared by all three layouts: the view header, a tile, its live frame and tags,
# the focus panel and the replay scrubber.
COMMON = """  whiteboard-header:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-sm}"
    height: "{spacing.header}"
  whiteboard-tile:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.xl}"
  whiteboard-tile-step:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.body-sm}"
  whiteboard-tile-meta:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.body-sm}"
  whiteboard-tile-waiting:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.status-pending-text}"
    typography: "{typography.label-sm}"
  whiteboard-frame:
    backgroundColor: "{colors.viewport}"
    textColor: "{colors.on-viewport}"
    typography: "{typography.body-sm}"
  whiteboard-live-tag:
    backgroundColor: "{colors.overlay}"
    textColor: "{colors.on-overlay}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
    height: 20px
  whiteboard-code:
    backgroundColor: "{colors.surface-sunk}"
    textColor: "{colors.on-surface}"
    typography: "{typography.code-md}"
  whiteboard-focus-panel:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-sm}"
    width: 400px
  whiteboard-step-log:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.code-md}"
  whiteboard-replay-time:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.caption}"
"""

LAYOUT_TOKENS = {
    "a": """  whiteboard-canvas:
    backgroundColor: "{colors.surface-sunk}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.caption}"
  whiteboard-section:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.xl}"
    height: 44px
  whiteboard-minimap:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-variant}"
    rounded: "{rounded.md}"
    width: 200px
  whiteboard-empty-icon:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-variant}"
    rounded: "{rounded.lg}"
    size: 40px
  whiteboard-zoom:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.caption}"
    rounded: "{rounded.md}"
""",
}

COMMON_PROSE = """  - **What it is:** a read-only wall of everything being made right now, across every chat, agent and tool worker: Blender modelling, Krita painting, Material Maker graphs, SuperCollider and Surge XT sound, code being written. It never drives a tool; a "Watching only" `tag` with the eye icon says so in the `whiteboard-header`. It is the sixth tab (⌘6), after Timeline.
  - **Data:** one `live://work` stream that the app multiplexes across hosts and chats (`app/src-tauri/src/live.rs`, docs-rs/whiteboard.md): start, step, frame, diff, wave, done, decided, failed. Frames arrive downscaled to 512 px, at most 2 a second per tile and 12 in all, the newest winning; tiles out of sight (and a hidden window) get none. A piece of work keeps up to 48 frames for its replay, for the session only (ADR 0096; durable frames are ADR 0099, proposed). ⌘K "Whiteboard: demo feed" plays yard-day's real saved frames through the same stream; it is never on by default.
  - **Empty:** the dotted canvas with a 40px `whiteboard-empty-icon`, "Nothing being made right now", one line in `on-surface-muted`, and one action: "Ask Journeyman for the next thing". When a filter hides everything, a floating note says "Nothing matches the filter" with "Show everything".
  - **Header:** title, "N being made · N waiting for you", the Watching only tag, then tool filter chips (the app's own icons; a hidden tool's chip fades with a dashed border, and shown chips stay plain, since brass is for what is yours to decide), a Show `seg` (All · Live · Waiting) and a Group by `seg` (Chat · Tool).
  - **Tile (`whiteboard-tile`):** `rounded.xl`, `line-strong` border, `shadow-sm` (`shadow-md` on hover). On top the live view in `whiteboard-frame`, the neutral viewport grey, so the art is judged as in the app pane: the tool's newest frame crossfades over the last one in 200ms; code is the file being written in `whiteboard-code` with added lines on a 7% `status-accepted` wash and a caret; sound is the waveform drawn as it renders, with a playhead. A `whiteboard-live-tag` ("Live", a breathing dot) sits top left while work runs. Under it: the tool glyph, the file name in `label-md` and the status circle; the step in `whiteboard-tile-step`; a 3px progress bar (indeterminate when the tool can't say); the chat's agent mark, chat title and elapsed time in `whiteboard-tile-meta`.
  - **Lifecycle:** a tile rises 4px into place over 200ms (ease-out) when work starts and pulses once on every new frame (a 2px `status-making` inner ring fading over 900ms). When it settles into review it rings once in brass (a 3px `accent` ring at 50% fading over 700ms). With Reduce motion, none of it. When the change lands it settles: the step becomes "Done · waiting for you" in `whiteboard-tile-waiting` and Accept (`button-small` primary), Discard and Diff (the diff sheet) appear. Accept and Discard are the store's decisions, the same as Review, with their Undo toast. Accepted and discarded tiles dim their frame to 60%.
  - **Focus (`whiteboard-focus-panel`):** clicking a tile focuses it with the brass scribe line on its left edge. The panel shows the bigger live view, the replay scrubber, the step, progress, "Agent · chat title" with the elapsed time, Accept/Discard/Diff when waiting, Go to chat, and the step log in `whiteboard-step-log` (time since start · step, the current one on `surface-hover`). Esc closes it.
  - **Replay:** "How it was made" from the kept frames: play (two frames a second, ADR 0096's pace; hidden with Reduce motion, which shows the last frame), a range scrubber with a tick per frame, the time of the frame in `whiteboard-replay-time`, and Live (or Last, once done) to return. While replaying, a "Replay · frame N of M" tag replaces Live on the frame.
"""

LAYOUT_PROSE = {
    "a": """  - **Canvas:** a free board on `whiteboard-canvas` (`surface-sunk` with a 20px dot grid in `line-strong` that pans and scales with it). Each chat (or tool) is a `whiteboard-section`: a translucent `surface` panel, `rounded.xl`, a 44px header with the agent mark (or tool glyph), the chat title and a count, and its tiles in up to three 248px columns. Sections flow left to right and wrap at 1440px; tiles keep their place as they settle (ordered by when work started). Drag the background or scroll to pan; a trackpad pinch or ⌘/Ctrl + scroll zooms around the pointer (25–200%); ⌘+ and ⌘− zoom; ⌘0 fits everything. It opens fitted, never below 72% so text stays readable, and keeps fitting as work arrives until you move it. Moves the app makes (fit, zoom keys, focus) ease over 220ms (ease-in-out); the hand's own moves follow at once. A `whiteboard-zoom` group sits bottom left (−, the zoom, +, Fit); a `whiteboard-minimap` bottom right draws the sections, a block per tile (`on-surface-muted` live, `status-pending` waiting, `status-accepted` accepted) the focused tile outlined in `accent`, and the viewport as a 1.5px `on-surface-variant` frame; click, drag or the arrow keys move there. The focus panel slides in from the right (24px, 200ms, ease-out) and the focused tile glides to the middle of what is left.
""",
}

SHARED = ("on-tool", "avatar-journeyman", "on-overlay", "overlay", "on-viewport")


def dark(block: str) -> str:
    out = []
    for line in block.splitlines():
        if line.startswith("  ") and not line.startswith("    ") and line.endswith(":"):
            line = line[:-1] + "-dark:"
        elif "{colors." in line:
            name = line.split("{colors.")[1].split("}")[0]
            if name not in SHARED and not name.startswith("tool-"):
                line = line.replace("{colors." + name + "}", "{colors." + name + "-dark}")
        out.append(line)
    return "\n".join(out) + "\n"


for layout in ("a",):
    tokens = COMMON + LAYOUT_TOKENS[layout]
    prose = "- **Whiteboard (`whiteboard-*`):** watch, live, what every agent is making.\n" + COMMON_PROSE + LAYOUT_PROSE[layout]
    text = BASE.replace(ANCHOR, prose + ANCHOR, 1)
    text = text.replace("  app-dark:\n", tokens + "  app-dark:\n", 1)
    text = text.replace("  pane-divider-dark:\n", dark(tokens) + "  pane-divider-dark:\n", 1)
    Path(f"design/proposals/whiteboard-{layout}.DESIGN.md").write_text(text)
    print("wrote whiteboard-" + layout)
