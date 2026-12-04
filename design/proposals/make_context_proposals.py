"""Write the chat-context proposal (layout A, picked and built) as a DESIGN.md copy.

Assets, parts of assets, files and their lines, scenes, changes and diff hunks go into
the chat as chips inline in the composer. Layouts B (a tray above the composer) and C
(pills in the text) were not picked; their files stay as rejected proposals
(context-b/c.DESIGN.md, from the DESIGN.md of their day). Built in app/src/context;
shots in design/context.

Run from the repo root: python3 design/proposals/make_context_proposals.py
Then lint and diff it against DESIGN.md (see design/README-design-md.md):
  cd app && npx design.md lint ../design/proposals/context-a.DESIGN.md
  cd app && npx design.md diff ../DESIGN.md ../design/proposals/context-a.DESIGN.md
"""
from pathlib import Path

BASE = Path("DESIGN.md").read_text()
OLD = "  - The top row holds context chips: `context-chip-selection` for the current selection, `context-chip` for files, and a dashed `context-add`.\n"
for a in (OLD, "  app-dark:\n", "  pane-divider-dark:\n"):
    assert a in BASE, a

TOKENS = """  context-chip-part:
    backgroundColor: "{colors.surface-sunk}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: 24px
  context-thumb:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-muted}"
    rounded: "{rounded.xs}"
    size: 20px
  context-sent-card:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.caption}"
    rounded: "{rounded.md}"
    width: 360px
  context-picker:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-md}"
    rounded: "{rounded.lg}"
    width: 420px
  context-picker-group:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.caption}"
  add-to-chat:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: 24px
  part-pick-tag:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: 26px
"""

PROSE = """  - The top row holds the chat's context. The selected change rides along as a `context-chip-selection` (target icon) until removed. "Selected change" brings it back.
  - Each other chip is a `context-chip-part` (24px, `rounded.sm`):
    - a 20px `context-thumb` (the asset's picture, else the kind's 14px icon);
    - the name;
    - its kind in `caption`: asset · part · texture · sound · material · scene · file · file:328–343 · change;
    - ×.
  - A dashed `context-add` reading "@ Context" closes the row.
  - Chips are kept per chat draft and reorder by dragging, or with ⌥← / ⌥→ while one has focus. Once a message is sent they are cleared.
  - **Ways in.** "Add to chat" (`add-to-chat`, the Lucide message-square-plus) is on:
    - asset cards (on hover, over the picture);
    - the preview's header, and each part tile in the preview strip;
    - Files rows and the Files actions (the file, or the lines picked);
    - change cards, Review rows (with Discard and Accept) and Timeline rows;
    - the first line of each diff hunk (its after-side lines, with the change).
  - ⌘L (Chat menu, shortcuts sheet) adds what is selected: the previewed asset, the lines picked, else the selected change. Anything with "Add to chat" can be dragged onto the composer, whose border turns brass while something is over it. A pasted `res://` path becomes a chip.
  - **"@" picker (`context-picker`).** Typing "@" (or clicking "@ Context") opens a fuzzy list above the composer, 420px wide.
    - Groups (`context-picker-group`): Assets, Parts, Scenes, Files, Changes.
    - Each row shows its picture, name, path in `code-md`, and kind.
    - ↑↓ move, ↵ or Tab adds, Esc closes. What follows the @ narrows the list, and the typed "@query" gives way to the chip.
    - "Browse files…" at its foot is the system file picker.
  - **Part picking.** In the 3D preview, "Pick a part" (crosshair) turns hover into a brass highlight of one object or, with Material chosen, one material slot. A `part-pick-tag` follows the pointer with the name and "click to add".
    - A click adds the part, resolved through the registry (`joinery parts`) to the source's own object or material and its owning tool.
    - When the registry can't answer, the glTF's names are used, and the chip's hover card says so.
  - **What will be sent.** Hovering or focusing a chip for 350 ms opens a `context-sent-card`. It shows the resolved chain (source › part › tool › recipe) over the exact key/value target the prompt carries, in `code-md`. The prompt carries the chips as structured targets, the Godot addon's shape.
"""


def dark(block: str) -> str:
    out = []
    for line in block.splitlines():
        if line.startswith("  ") and not line.startswith("    ") and line.endswith(":"):
            line = line[:-1] + "-dark:"
        elif "{colors." in line:
            name = line.split("{colors.")[1].split("}")[0]
            line = line.replace("{colors." + name + "}", "{colors." + name + "-dark}")
        out.append(line)
    return "\n".join(out) + "\n"


text = BASE.replace(OLD, PROSE, 1)
text = text.replace("  app-dark:\n", TOKENS + "  app-dark:\n", 1)
text = text.replace("  pane-divider-dark:\n", dark(TOKENS) + "  pane-divider-dark:\n", 1)
Path("design/proposals/context-a.DESIGN.md").write_text(text)
print("wrote context-a")
