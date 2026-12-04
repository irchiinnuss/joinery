"""Files editor, the macOS title row, one control height per row, the scribe bar.

Writes design/proposals/editor-titlebar.DESIGN.md from DESIGN.md, then:
app/node_modules/.bin/design.md lint design/proposals/editor-titlebar.DESIGN.md
app/node_modules/.bin/design.md diff DESIGN.md design/proposals/editor-titlebar.DESIGN.md
"""

from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
text = (ROOT / "DESIGN.md").read_text()


def swap(old: str, new: str) -> None:
    global text
    assert old in text, old[:80]
    text = text.replace(old, new, 1)


swap("  tabbar: 40px\n", "  tabbar: 40px\n  titlebar-mac: 52px\n")
swap(
    "- **Top tab bar (`tab-bar`, `tab`):** 40px on `surface-sidebar`. Tabs are 28px high",
    "- **Top tab bar (`tab-bar`, `tab`):** 40px on `surface-sidebar` (on macOS the row is the window's title bar: `spacing.titlebar-mac` 52px over its hairline, the traffic lights centred in it 20px from the left, the sidebar toggle and ‹ › right after them on the same centre line, and every control in the row 32px with 18px icons in `on-surface-variant`, like the system's own apps; full screen keeps the row). Tabs are 28px high (32px on macOS)",
)
swap(
    "- **Files are read-only.** Say so once, quietly (\"Read-only\" in the status bar); the way to change a file is \"Ask Journeyman\", never \"Edit\".",
    "- **Code and text files are editable; a save is the user's own change.** ⌘S saves the edit through the change system: a change titled \"You edited <path>\", accepted at once because the user made it, on the Timeline and revertible like any other. Files Joinery or Godot write themselves (`.godot/`, `.joinery/`, `joinery.lock`, `.import`, `.uid`) and binary files stay read-only, and say so once, quietly (\"Read-only\" in the status bar, the reason in its tooltip). Agents never take this path: they change files as reviewed changes.",
)
swap(
    "- **Files view (`files-*`):** the project's files, read-only, as the fourth tab (⌘4; the Timeline is ⌘5). Changes go through Journeyman and review; nothing here edits a file.",
    "- **Files view (`files-*`):** the project's files as the fourth tab (⌘4; the Timeline is ⌘5), with a light code editor: undo and redo, find (⌘F) and replace (⌥⌘F) in a bar over the code, go to line (⌃G), Enter keeps the line's indent (one more after a block opener), Tab indents with the file's own tabs or spaces. A save asks first when a change waiting for you changes the same file (open its changes, or save anyway) and when the file changed on disk since it was opened (keep mine, or use the disk version). After a save Godot checks a script, shader or scene in the offline worker; its problems show on their lines and as a count in the status bar, and never block the save.",
)
swap(
    "A tab of a file in a waiting change carries the dot. Minimap and Outline toggles sit at the row's right as `icon-button`s.",
    "A tab of a file in a waiting change carries the dot. A tab with unsaved edits shows an 8px `on-surface-variant` dot where its × sits (the × on hover); closing it asks Save, Don't save or Cancel.",
)
swap(
    "  - **Breadcrumb bar (36px):** project › folders › file › the symbol in view (its `files-symbol-kind` letter and name in `code-md`); a folder opens quick open on it, the symbol opens the file's symbols. At the right, **Ask Journeyman** (`button-small`; \"Ask about lines 12–18\" while lines are picked) adds the file or the lines to the composer as a `context-chip` and opens the chat; nothing is sent. Then Open in Godot (at the line; until the editor link can move Godot to a line, it opens the editor and says which line), Open in external editor (the system's app for the file), Copy path (`res://…`) and Reveal in Finder, as `icon-button`s.",
    "  - **Breadcrumb bar (40px):** project › folders › file › the symbol in view (its `files-symbol-kind` letter and name in `code-md`); a folder opens quick open on it, the symbol opens the file's symbols. At the right, the file's toolbar: every control 28px, groups 4px apart inside and split by a 16px `line-strong` hairline with 8px either side. Save (only with unsaved edits) and **Add to chat** (\"Add lines 12–18 to chat\" while lines are picked; just its icon when the editor column is under 780px) | Open in Godot, Open in external editor | Copy path (`res://…`), Reveal in Finder | Minimap, Outline (pressed: `surface-selected`). Each names itself in a tooltip.",
)
swap(
    "At the right: Ln (a button: go to line, ⌃G) · language · Read-only.",
    "At the right: Godot's problem count when it found any (a button to the first) · Ln (a button: go to line, ⌃G) · the file's indentation (Tabs, Spaces: 4) · language · Read-only or Not saved.",
)
swap(
    "- **Signature, the scribe line:** the change you are deciding carries a 2px brass rule down its left edge, like a marking-gauge line on wood: the selected change card, the Godot pane's accept bar and the selected Review row.",
    "- **Signature, the scribe line:** the change you are deciding carries a 2px brass rule down its left edge, like a marking-gauge line on wood: the selected change card, the Godot pane's accept bar, the selected Review row and the focused Whiteboard tile. It is a straight bar inside the item, held clear of its rounded corners (inset top and bottom by the item's radius, its own end rounded), never a border that bends round the corner.",
)
swap(
    "## Do's and Don'ts\n",
    "## Do's and Don'ts\n\n- Do keep one control height per row: buttons, icon buttons, segmented controls, chips, selects and inputs side by side share one height (24, 28 or 32) and one centre line. A segmented control's hairline is drawn inside it, so its segments are as tall as the chip or button beside it (`seg` 28px, `seg.sm` 24px; `icon-button` 28px, `.sm` 24px).\n",
)

(ROOT / "design/proposals/editor-titlebar.DESIGN.md").write_text(text)
