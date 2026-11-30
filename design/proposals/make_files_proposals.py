"""Write the three Files view proposals (layouts A, B and C) as DESIGN.md copies.

Layout A (IDE-like) was picked and built (app/src/files); its proposal describes
the view as built. B and C were not picked; their files stay as rejected proposals.

Run from the repo root: python3 design/proposals/make_files_proposals.py
Then lint and diff each against DESIGN.md (see design/README-design-md.md):
  cd app && npx design.md lint ../design/proposals/files-a.DESIGN.md
  cd app && npx design.md diff ../DESIGN.md ../design/proposals/files-a.DESIGN.md
"""
from pathlib import Path

BASE = Path("DESIGN.md").read_text()
ANCHOR = "- **Signature, the scribe line:**"
LAYOUT_ANCHOR = "- **Spacing:** a 4px base"
VOICE_ANCHOR = "- **Keys** are shown as keycaps"
for a in (ANCHOR, LAYOUT_ANCHOR, VOICE_ANCHOR, "  viewport: \"#1d1f24\"\n", "  viewport-dark: \"#161616\"\n"):
    assert a in BASE, a

# Syntax colours: AA (4.5:1) on `surface` in each theme; the only hues in code.
COLORS = """  syntax-keyword: "#a626a4"
  syntax-string: "#3f7f3e"
  syntax-number: "#8f6100"
  syntax-type: "#2f62c9"
  syntax-section: "#866000"
"""
COLORS_DARK = """  syntax-keyword-dark: "#c678dd"
  syntax-string-dark: "#98c379"
  syntax-number-dark: "#d19a66"
  syntax-type-dark: "#61afef"
  syntax-section-dark: "#e5c07b"
"""

SHARED_TOKENS = """  files-tree:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.body-md}"
  files-tree-row:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.body-md}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-md}"
  files-tree-row-active:
    backgroundColor: "{colors.surface-selected}"
    textColor: "{colors.on-surface}"
  files-code:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.code-md}"
  files-code-gutter:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.code-md}"
  files-code-picked:
    backgroundColor: "{colors.surface-selected}"
    textColor: "{colors.on-surface}"
  files-syntax-keyword:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.syntax-keyword}"
  files-syntax-string:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.syntax-string}"
  files-syntax-number:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.syntax-number}"
  files-syntax-type:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.syntax-type}"
  files-syntax-section:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.syntax-section}"
  files-syntax-comment:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
  files-symbol-kind:
    backgroundColor: "{colors.surface-sunk}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.glyph}"
    rounded: "{rounded.xs}"
    size: 16px
  files-search-hit:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.code-md}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-sm}"
  files-search-mark:
    backgroundColor: "{colors.status-pending-soft}"
    textColor: "{colors.on-surface}"
  files-meta:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.body-sm}"
  files-pending-badge:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.status-pending-text}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.full}"
    height: 20px
  files-pending-dot:
    backgroundColor: "{colors.status-pending}"
    size: 6px
"""
A_TOKENS = """  files-kind-chip:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: 22px
"""

VARIANTS = {
    "a": {
        "tokens": """  files-explorer:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-variant}"
    width: 264px
  files-tab:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.body-md}"
    height: 36px
  files-tab-active:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
  files-outline-panel:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-variant}"
    width: 232px
  files-status-bar:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.body-sm}"
    height: "{spacing.control-md}"
""",
        "layout": "- **Files view:** the centre splits in three: a 264px `files-explorer` (the tree, or search in files) on `surface-sidebar`, the editor (36px `files-tab` row, a 36px breadcrumb bar, the code, a 28px `files-status-bar`), and a 232px `files-outline-panel` (hidden with its toggle). The right column stays closed unless an asset is previewed.\n",
        "tabs": True,
        "prose": """- **Files view (`files-*`):** the project's files, read-only, as the fourth tab (⌘4; the Timeline is ⌘5). Changes go through Journeyman and review; nothing here edits a file.
  - **Explorer (`files-explorer`, 264px, left):** a two-icon `seg` (Files · Search in files), the panel's name, and an eye `icon-button` whose menu has one checkbox each for `.godot/` and `.joinery/` (both hidden by default; the rest of the list is what git sees, so .gitignore applies). Under it, kind chips (`files-kind-chip`: All · Code · Art · Audio · Recipes; the current one brass, like a selection chip). Choosing a kind opens the folders it leaves; All puts the folders back as they were.
  - **Tree (`files-tree`):** 28px `files-tree-row`s: chevron, 14px icon by kind, name; folders show their file count on hover; the open file is `files-tree-row-active`. A file in a change waiting for you carries a 6px `files-pending-dot`. Only the rows in sight are drawn (50,000 files scroll at frame rate). Arrow keys move, Enter opens, Left and Right fold.
  - **Tabs (`files-tab`, 36px):** one per open file on `surface-sidebar`, the current one `files-tab-active` on `surface` so it joins the code; × shows on hover and on the current tab, a middle click closes. A tab of a file in a waiting change carries the dot. Minimap and Outline toggles sit at the row's right as `icon-button`s.
  - **Breadcrumb bar (36px):** project › folders › file › the symbol in view (its `files-symbol-kind` letter and name in `code-md`); a folder opens quick open on it, the symbol opens the file's symbols. At the right, **Ask Journeyman** (`button-small`; "Ask about lines 12–18" while lines are picked) adds the file or the lines to the composer as a `context-chip` and opens the chat; nothing is sent. Then Open in Godot (at the line; until the editor link can move Godot to a line, it opens the editor and says which line), Open in external editor (the system's app for the file), Copy path (`res://…`) and Reveal in Finder, as `icon-button`s.
  - **Code (`files-code`, `code-md`, 20px lines):** a sticky `files-code-gutter`, colours from `files-syntax-*` for GDScript, scenes and resources, shaders, TOML, JSON and Markdown (comments in `on-surface-muted`, never italic); only the lines in sight are drawn and coloured (20,000 lines scroll at frame rate). `res://` strings (preload, ext_resource, load) are underlined links that open their file. A line number picks the line, shift-click extends, a text selection picks its lines: `files-code-picked`. Go to line flashes `status-pending-soft` for 1.2s. An optional 72px minimap draws each line as a hairline bar with the view's window over it.
  - **Status bar (`files-status-bar`, 28px):** `files-meta` at the left: the `files-pending-badge` ("Changed in a change waiting for you", which opens that file's diff in the diff sheet) when a waiting change changes the file, then "Changed 18 hours ago in" the last accepted change that touched it (a link to its card in the chat) "from" its chat (a link to the chat), or "Not changed through Joinery yet". At the right: Ln (a button: go to line, ⌃G) · language · Read-only.
  - **Outline (`files-outline-panel`, 232px, right):** a filter field when there are more than eight symbols, then the symbols in file order: classes, signals, constants, variables and functions for .gd; nodes for .tscn; uniforms and functions for shaders. Each row is a `files-symbol-kind` letter, the name in `code-md` and its type or arguments muted; the symbol in view is selected; a click goes to its line.
  - **Search in files (⇧⌘F):** replaces the tree in the explorer: a field (the selected words fill it), kind chips, "N lines in N files" (capped at 2,000 lines, said so), then results grouped by file, each hit a 24px `files-search-hit` with its line number and the words in a `files-search-mark`; a hit opens its file at the line. The search runs in the app over every text file git sees, on all cores.
  - **Quick open (⌘P):** the `palette` with files by name (recent first when empty), ":" goes to a line, "@" to a symbol. A file in a change waiting for you shows its `files-pending-dot`.
  - **Assets** (images, models, sounds, materials, .blend and .kra sources) open in the asset preview in the right column, as from Assets.
""",
        "voice": "- **Files are read-only.** Say so once, quietly (\"Read-only\" in the status bar); the way to change a file is \"Ask Journeyman\", never \"Edit\".\n",
    },
    "b": {
        "tokens": """  files-pane:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-variant}"
    width: 320px
  files-header:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-sm}"
    padding: "{spacing.3}"
  files-header-path:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.code-md}"
  files-symbols-menu:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-md}"
    rounded: "{rounded.lg}"
    width: 300px
""",
        "layout": "- **Files view (layout B, combined):** the centre splits in two: a 320px `files-pane` (the tree or search in files) and the file, under a two-row `files-header`. No tabs and no outline column; the right column stays closed unless an asset is previewed.\n",
        "prose": """- **Files view (`files-*`), layout B, one combined view:** the project's files, read-only. Changes go through Journeyman and review; nothing here edits a file.
  - **Pane (`files-pane`, 320px, left):** "Files" and the count (5,790 for yard-day), the eye toggle for `.godot/` and `.joinery/` (hidden by default; the list otherwise follows .gitignore), a `seg` By name · In files, then a filter field with the ⌘P keycap over the `files-tree` (28px `files-tree-row`s; the open file `files-tree-row-active`; a 6px `files-pending-dot` on files in a change waiting for you). Typing filters the tree to a ranked flat list with each file's folder in `code-md`. Only the rows in sight are drawn.
  - **Header (`files-header`):** row one is the file's icon, its name in `title-sm`, `res://path` in `files-header-path`, and the actions: **Ask Journeyman** (`button-small`; "Ask about lines 12–18" while lines are picked), Open in Godot and Open in editor as labelled ghost buttons, Copy path and Reveal in Finder as `icon-button`s. Row two is `files-meta` (the `files-pending-badge` when a change waiting for you changes the file, which opens its diff; then "Last changed by Journeyman 18 hours ago:" and that change as a link to its chat), the facts (language · lines · size), a Symbols button naming the symbol in view, and the minimap toggle.
  - **Symbols (`files-symbols-menu`):** drops from the header: the outline (classes, signals, constants, variables, functions for .gd; nodes for .tscn; uniforms and functions for shaders), each a `files-symbol-kind` letter and the name in `code-md`.
  - **Code (`files-code`):** as in every layout: `code-md` on 20px lines, sticky `files-code-gutter`, `files-syntax-*` colours, `res://` links, picked lines in `files-code-picked`, an optional minimap, only the lines in sight drawn.
  - **Search in files (⇧⌘F, In files):** in the pane: field, filter chips (All · Code · Art · Audio · Recipes), counts, results grouped by file with `files-search-hit` rows and `files-search-mark`.
  - **Quick open (⌘P):** the `palette` with files by name, recent first; ":" line, "@" symbol.
  - **Assets** open in the asset preview in the right column.
""",
        "voice": "- **Files are read-only.** The way to change a file is \"Ask Journeyman\", never \"Edit\". \"Last changed by Journeyman 18 hours ago\" names the change by its summary, not its id.\n",
    },
    "c": {
        "tokens": """  files-bar:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.body-md}"
    height: "{spacing.header}"
  files-breadcrumb:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.body-md}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-sm}"
  files-recent-chip:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-sm}"
  files-home-search:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.palette-input}"
    rounded: "{rounded.xl}"
    height: "{spacing.header}"
""",
        "layout": "- **Files view (layout C, palette-first):** no standing tree. The centre is a 44px `files-bar` over the file at full width; with nothing open, a 720px column with the quick-open field, Recent and Changed by Journeyman lately. Search in files takes the centre at up to 920px.\n",
        "prose": """- **Files view (`files-*`), layout C, palette-first:** the project's files, read-only, found by name rather than browsed. Changes go through Journeyman and review; nothing here edits a file.
  - **Bar (`files-bar`, 44px):** `files-breadcrumb`s (project › folders › file › the symbol in view, with its `files-symbol-kind` letter); a folder opens quick open on that folder, the symbol opens quick open on "@". At the right, "Go to file ⌘P" (`button-small`) and "Search ⇧⌘F" (ghost).
  - **Under the bar:** `files-meta` (the `files-pending-badge` when a change waiting for you changes the file, opening its diff; then the last change that touched it, linked to its chat) and the actions: **Ask Journeyman** (`button-small`; "Ask about lines 12–18" while lines are picked), then Open in Godot, Open in external editor, Copy path and Reveal in Finder as `icon-button`s. Then one line of `files-recent-chip`s, the recent files (a `files-pending-dot` on any in a waiting change).
  - **Code (`files-code`):** full width: `code-md`, 20px lines, sticky `files-code-gutter`, `files-syntax-*`, `res://` links, `files-code-picked`, optional minimap, only the lines in sight drawn.
  - **Nothing open:** the `files-home-search` field ("Open a file by name", ⌘P) at the top of a 720px column, then two lists of 32px rows: Recent (name and path) and Changed by Journeyman lately (the code files the latest accepted changes touched, with when).
  - **Quick open (⌘P)** is the way in: the `palette` with files by name (recent first, a folder's files when opened from a breadcrumb), ":" goes to a line, "@" lists the file's symbols (classes, signals, constants, variables and functions for .gd; nodes for .tscn; uniforms and functions for shaders). There is no outline column.
  - **Search in files (⇧⌘F):** takes the centre (up to 920px): a back button to the file, the field, filter chips (All · Code · Art · Audio · Recipes), counts, results grouped by file with `files-search-hit` rows and `files-search-mark`.
  - **Assets** open in the asset preview in the right column.
""",
        "voice": "- **Files are read-only.** The way to change a file is \"Ask Journeyman\", never \"Edit\". Lists say what they hold in plain words: \"Recent\", \"Changed by Journeyman lately\".\n",
    },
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


for key, v in VARIANTS.items():
    tokens = SHARED_TOKENS + v["tokens"] + (A_TOKENS if key == "a" else "")
    text = BASE
    text = text.replace('  viewport: "#1d1f24"\n', '  viewport: "#1d1f24"\n' + COLORS, 1)
    text = text.replace('  viewport-dark: "#161616"\n', '  viewport-dark: "#161616"\n' + COLORS_DARK, 1)
    text = text.replace("  app-dark:\n", tokens + "  app-dark:\n", 1)
    text = text.replace("  pane-divider-dark:\n", dark(tokens) + "  pane-divider-dark:\n", 1)
    text = text.replace(LAYOUT_ANCHOR, v["layout"] + LAYOUT_ANCHOR, 1)
    text = text.replace(ANCHOR, v["prose"] + ANCHOR, 1)
    text = text.replace(VOICE_ANCHOR, v["voice"] + VOICE_ANCHOR, 1)
    if v.get("tabs"):
        for old, new in (
            ("Chat · Review · Assets · Godot · Timeline, with search ⌘K at the right", "Chat · Review · Assets · Files · Timeline, ⌘1–5, with search ⌘K at the right"),
            ("Review shows its pending count in `tab-count` (`status-pending-text`).", "Review shows its pending count in `tab-count` (`status-pending-text`). The tabs are Chat · Review · Assets · Files · Timeline (⌘1–5)."),
        ):
            assert old in text, old
            text = text.replace(old, new, 1)
    Path(f"design/proposals/files-{key}.DESIGN.md").write_text(text)
    print(f"wrote files-{key}")
