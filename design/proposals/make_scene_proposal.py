"""Write the scene view proposal as a DESIGN.md copy: a scene open beside its chat
(the picker, the pane, its node drawer, the viewport's controls and handles, the
picked node's line, the change waiting on the scene, the draft view).

Run from the repo root: python3 design/proposals/make_scene_proposal.py
Then lint and diff it against DESIGN.md (see design/README-design-md.md).
"""
from pathlib import Path

BASE = Path("DESIGN.md").read_text()
ANCHOR = "- **Signature, the scribe line:**"
assert ANCHOR in BASE

COLOURS = """  scene-axis-x: "#e5534b"
  scene-axis-y: "#57ab5a"
  scene-axis-z: "#539bf5"
"""

TOKENS = """  scene-pane-header:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
    height: "{spacing.header}"
  scene-pill:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-md}"
  scene-pill-active:
    backgroundColor: "{colors.surface-selected}"
    textColor: "{colors.on-surface}"
  scene-back:
    backgroundColor: "{colors.surface-sunk}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-sm}"
  scene-drawer:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-md}"
    width: 216px
  scene-node-row:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-md}"
    rounded: "{rounded.sm}"
    height: 28px
  scene-node-row-selected:
    backgroundColor: "{colors.surface-selected}"
    textColor: "{colors.on-surface}"
  scene-picked-line:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-sm}"
    height: 36px
  scene-number-field:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-sm}"
  scene-accept-bar:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.xl}"
  scene-picker-thumb:
    backgroundColor: "{colors.viewport}"
    textColor: "{colors.on-viewport}"
    rounded: "{rounded.xs}"
    width: 48px
    height: 30px
"""

# The same in both themes: they sit on the scene's picture, which is the game's own colours.
SHARED = """  scene-stage:
    backgroundColor: "{colors.viewport}"
    textColor: "{colors.on-viewport}"
    typography: "{typography.body-md}"
  scene-hud:
    backgroundColor: "{colors.overlay}"
    textColor: "{colors.on-overlay}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.md}"
    height: 32px
  scene-draft-banner:
    backgroundColor: "{colors.overlay}"
    textColor: "{colors.on-overlay}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.md}"
  scene-handle-x:
    backgroundColor: "{colors.scene-axis-x}"
    textColor: "{colors.overlay}"
    size: 11px
  scene-handle-y:
    backgroundColor: "{colors.scene-axis-y}"
    textColor: "{colors.overlay}"
    size: 11px
  scene-handle-z:
    backgroundColor: "{colors.scene-axis-z}"
    textColor: "{colors.overlay}"
    size: 11px
"""

PROSE = """- **Scene view (`scene-*`):** see a scene and talk about it. A scene opens beside the chat it was opened from, never inside Files.
  - **Where:** in the Chat view the scene takes the left and the conversation the right, with its full composer; the inspector folds (a change waiting on the scene is decided in a bar over it). The edge between them drags (the chat is 360px at least, 432px by default; double-click resets; ←/→ on the focused edge move 16px). Each chat keeps its own open scenes; another chat shows its own, or none. Pop out opens the same scene and chat in a window of their own, with no sidebar and no tab row; a move saved or a node picked in one window shows in the other, and the window joins the chat host the main window runs (a request sent there is the same chat's). Desktop notifications, the team's polling and the phone's sync stay with the main window.
  - **Finding one:** the Scenes button in the Chat view's top row (a `titlebar-btn` with the clapperboard icon, before Play; only in Chat, pressed while the picker is open), ⌘K "Open scene…", ⇧⌘O, the composer's @ picker ("Open a scene beside the chat…"), and Open scene on a scene in Files and in the asset preview. All open the Scenes picker: the `palette` with every scene by kind (Levels, Objects, UI, 2D, Built by script; a count beside each), each row a `scene-picker-thumb` (the scene as Godot draws it; the kind's icon until it arrives, and for a scene a script builds), the name, its folder in `code-md`, and one fact in `on-surface-muted` ("main scene", "placed 7×", "42 nodes").
  - **Header (`scene-pane-header`, 44px):** the Nodes toggle; a `scene-back` chip when the scene was opened from a node of another ("home_yard.tscn › Grill", which goes back with that node picked); one `scene-pill` per open scene (`scene-pill-active` for the one shown, × to close, a 6px `status-pending` dot while a change waits on it); + for another; then the kind `tag` ("Level · 3D", "Object · 3D", "2D", "UI · 540 × 1080", "Built by script"), Undo and Redo, Open in Godot, Pop out, and Close.
  - **Nodes (`scene-drawer`, 216px):** the scene's own nodes as 28px `scene-node-row`s, indented 14px a level, with a 14px icon by what the node is; a placed scene is one row with Open on hover, a script is a small mark. The picked one is `scene-node-row-selected`. The toggle and its shortcut (⇧⌘L, rebindable in Settings → Keyboard shortcuts; the toggle's tooltip shows the keys in use) fold the drawer away and the picture takes its room; the choice is kept per project.
  - **Picture (`scene-stage`):** the scene drawn by Godot, hidden, on `viewport`. Drag orbits, ⇧-drag or the right button pans, the wheel zooms, a click picks, a double click frames the picked node. Frames are smaller while the view moves and full size when it rests. A level is framed on the middle 90% of what it places, so a 400 m ground or a sky dome doesn't shrink the yard to a dot; a single object is framed whole, three-quarter on, with a light and a plain backdrop when it brings none. A 2D scene is drawn by its canvas, fit to the view with a margin; drag pans, the wheel zooms. A UI scene is drawn flat at its own size with a hairline and its size under it. Godot starts hidden on the first scene opened, stays while any window shows a scene, and stops 90 s after the last one closes.
  - **Over the picture (`scene-hud`):** top left, As saved | Scripts running (As saved runs no game code and is the default; Scripts running shows what scripts build). Top right, Move, Turn and Size, World | Local, Fit, and the scene's own cameras when it has any. Pressed is 16% `on-overlay`. Never a tag naming the renderer.
  - **Picked node:** a 1.5px `accent` (its dark value in both themes, as on the picture) rectangle around it, and its handles: three arms in `scene-axis-x`, `-y`, `-z` from its origin, ending in a dot (Move), a ring (Turn) or a square (Size, with a white square at the origin for every axis). These three colours are the ones every 3D tool gives the axes; they appear only on the handles and as a 2px rule on the number fields, never as text. A 2D node has two arms, X and Y, 64px long on screen; its Turn is in the plane, taken by either ring. Holding ⌘ snaps (0.25 m or 8 px, 15°, 0.1).
  - **Picked line (`scene-picked-line`, 36px):** the node's icon and name, what it is ("Placed scene", "Model", or Godot's class), its file in `code-md`, then the numbers of the tool in hand (Position in m, Turned in °, Size ×) as three `scene-number-field`s (X, Y, Z; for a 2D node X and Y, Position in px, and one angle field marked ∠), Open scene for a placed one, and Add to chat. With nothing picked: "11 nodes · 24 placed here · click one to pick it". When the node can't be moved the fields are read-only and the line says why in `on-surface-muted` ("Decide the change waiting on this scene first.").
  - **Moving by hand:** letting go of a handle, or Enter in a field, saves at once as the user's own change, like a Files save (`joinery edit save`): a toast "Moved Grill along X. Saved as your change.", an entry on the Timeline in the same words ("You moved Grill along X in game/lobby/home_yard.tscn"), revertible. Only the node's own lines change in the file, in Godot's own text, so it stays a stock Godot scene. ⌘Z and ⇧⌘Z in the scene undo and redo it, each one saved the same way ("Put Grill back"). Only the scene's own 2D and 3D nodes move, only As saved, and not while a change waits on the scene; a UI's layout is changed in Godot. An agent's change from the chat is never saved this way: it waits for review, as below.
  - **A change waiting (`scene-accept-bar`):** the picture is the scene as changed; the scene as it was sits top right at 216px with a "Before" label, from the same camera; a bar floats over the bottom with the change's summary, the scene's name, Before (shows or hides the corner picture), Discard and Accept (`button-primary`). The bar carries the scribe line. Deciding draws the scene again.
  - **Context:** the open scene and the picked node sit on the chat's draft as `context-chip-part`s ("home_yard.tscn scene", "Grill node"); picking another node replaces the node chip, and either can be taken off.
  - **Nothing to draw:** a scene its script builds says "Nothing to draw from the file", names the script, and offers Run its scripts. A scene Godot can't load says so in Godot's words.
  - **Draft (`scene-draft-banner`):** where Joinery's Godot editor isn't installed (stock Godot can't draw hidden), the app draws the scene itself and says so across the top: "Draft view. Joinery's Godot editor isn't installed, so this is a draft: grass, shaders and anything scripts build are missing." Look and pick only; no handles, no Scripts running.
"""


def dark(block: str) -> str:
    out = []
    for line in block.splitlines():
        if line.startswith("  ") and not line.startswith("    ") and line.endswith(":"):
            line = line[:-1] + "-dark:"
        elif "{colors." in line:
            name = line.split("{colors.")[1].split("}")[0]
            if f"\n  {name}-dark: " in BASE:  # a colour shared by both themes has no dark twin
                line = line.replace("{colors." + name + "}", "{colors." + name + "-dark}")
        out.append(line)
    return "\n".join(out) + "\n"


text = BASE.replace(ANCHOR, PROSE + ANCHOR, 1)
assert '  tool-godot: "#3e7aa7"\n' in text
text = text.replace('  tool-godot: "#3e7aa7"\n', COLOURS + '  tool-godot: "#3e7aa7"\n', 1)
assert "  files-tab:\n" in text and "  app-pane-header-dark:\n" in text
text = text.replace("  files-tab:\n", TOKENS + SHARED + "  files-tab:\n", 1)
text = text.replace("  app-pane-header-dark:\n", dark(TOKENS) + "  app-pane-header-dark:\n", 1)
Path("design/proposals/scene.DESIGN.md").write_text(text)
print("wrote design/proposals/scene.DESIGN.md")
