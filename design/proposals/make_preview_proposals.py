"""Write the three asset-preview proposals as DESIGN.md copies.

Run from the repo root: python3 design/proposals/make_preview_proposals.py
Then lint and diff each against DESIGN.md (see design/README-design-md.md).
"""
from pathlib import Path

BASE = Path("DESIGN.md").read_text()

COMMON_LIGHT = """  preview-pane:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-sm}"
    width: "{spacing.inspector}"
  preview-stage:
    backgroundColor: "{colors.viewport}"
    textColor: "{colors.on-viewport}"
  preview-stage-hud:
    backgroundColor: "{colors.overlay}"
    textColor: "{colors.on-overlay}"
    typography: "{typography.caption}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-sm}"
  preview-code:
    backgroundColor: "{colors.surface-sunk}"
    textColor: "{colors.on-surface}"
    typography: "{typography.code-md}"
  preview-history-row:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-sm}"
    height: "{spacing.row}"
"""

PER = {
    "a": ("Stacked", """  preview-pane-header:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-sm}"
    height: "{spacing.header}"
""", """- **Asset preview (`preview-pane`), layout A, stacked:**
  - Choosing a file (an asset card, a change's Files tab, the picture on a change card) shows it in the right column in place of the inspector. Close returns to the inspector.
  - A 44px `preview-pane-header`: Close (`icon-button`), the kind and folder as a kicker in `on-surface-muted`, the file name in `title-sm`, and "Open in <App>" (`button-primary`, a split button with a `menu` when the file opens in more than one tool) at the right.
  - Below, one scroll: a 4:3 `preview-stage` on `viewport` (models orbit in a neutral studio with wireframe; images zoom with an RGBA/R/G/B/A channel switch; sounds show a waveform with Play, never autoplay; materials light a sphere next to their maps; scenes and scripts are coloured read-only `preview-code`), then the joinery.lock details as a key/value list, then "Changes": the changes that touched the file as `preview-history-row`s.
  - HUD controls over the stage (Wireframe, Reset view, the stats line) use `preview-stage-hud`.
"""),
    "b": ("Floating card", """  preview-card:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.lg}"
    padding: "{spacing.3}"
""", """- **Asset preview (`preview-pane`), layout B, floating card:**
  - Choosing a file (an asset card, a change's Files tab, the picture on a change card) shows it in the right column in place of the inspector. Close returns to the inspector.
  - The `preview-stage` fills the whole column on `viewport`. Close (`icon-button` on `preview-stage-hud`) floats top left, "Open in <App>" (`button-primary`, split with a `menu` when the file opens in more than one tool) floats top right.
  - A `preview-card` (`rounded.lg`, `line-strong` border, `shadow-lg`) sits 10px from the bottom: its header row shows the kind and file name and folds the card; open, it holds the joinery.lock details and the changes that touched the file (`preview-history-row`).
  - Models orbit in a neutral studio with wireframe; images zoom with an RGBA/R/G/B/A channel switch; sounds show a waveform with Play, never autoplay; materials light a sphere next to their maps; scenes and scripts are coloured read-only `preview-code`. HUD controls use `preview-stage-hud` and sit below the floating Open button.
"""),
    "c": ("Tabs", """  preview-pane-header:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-sm}"
    height: "{spacing.header}"
  preview-tab:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.label-md}"
    height: 34px
  preview-tab-active:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
  preview-footer:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    padding: "{spacing.3}"
""", """- **Asset preview (`preview-pane`), layout C, tabs:**
  - Choosing a file (an asset card, a change's Files tab, the picture on a change card) shows it in the right column in place of the inspector. Close returns to the inspector.
  - A 44px `preview-pane-header` (Close, the kind and folder as a kicker, the file name in `title-sm`), then three `preview-tab`s like the inspector's: Preview · Details · History (with its count in `tab-count`).
  - Preview fills the column with the `preview-stage`: models orbit in a neutral studio with wireframe; images zoom with an RGBA/R/G/B/A channel switch; sounds show a waveform with Play, never autoplay; materials light a sphere next to their maps; scenes and scripts are coloured read-only `preview-code`. Details is the joinery.lock key/value list; History lists the changes that touched the file (`preview-history-row`).
  - A `preview-footer` pins a full-width "Open in <App>" (`button-large` primary, split with a `menu` when the file opens in more than one tool), like the inspector's Accept.
"""),
}


def dark(block: str) -> str:
    out = []
    for line in block.splitlines():
        if line.startswith("  ") and not line.startswith("    ") and line.endswith(":"):
            line = line[:-1] + "-dark:"
        elif "{colors." in line:
            name = line.split("{colors.")[1].split("}")[0]
            shared = name in ("overlay", "on-overlay", "on-viewport")
            if not shared:
                line = line.replace("{colors." + name + "}", "{colors." + name + "-dark}")
        out.append(line)
    return "\n".join(out) + "\n"


for key, (title, extra, prose) in PER.items():
    light = COMMON_LIGHT + extra
    text = BASE
    text = text.replace("  app-dark:\n", light + "  app-dark:\n", 1)
    text = text.replace("  pane-divider-dark:\n", dark(light) + "  pane-divider-dark:\n", 1)
    text = text.replace(
        "right column (inspector, or the docked app pane in the Godot view)**.",
        "right column (inspector, an asset preview, or the docked app pane in the Godot view)**.",
        1,
    )
    text = text.replace(
        "- **Composer (`composer`):**",
        prose + "  - Layout " + key.upper() + " (" + title.lower() + ") is one of three proposals; the app shows it with `JOINERY_PREVIEW_DESIGN=" + key + "`.\n- **Composer (`composer`):**",
        1,
    )
    Path(f"design/proposals/asset-preview-{key}.DESIGN.md").write_text(text)
    print("wrote", key)
