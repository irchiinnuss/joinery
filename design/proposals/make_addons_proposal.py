"""Write the Add-ons hub proposal (version B, chosen) as a DESIGN.md copy.

Run from the repo root: python3 design/proposals/make_addons_proposal.py
Then lint and diff it against DESIGN.md (see design/README-design-md.md):
  app/node_modules/.bin/design.md lint design/proposals/addons-hub-b.DESIGN.md
  app/node_modules/.bin/design.md diff DESIGN.md design/proposals/addons-hub-b.DESIGN.md
Only the user accepts a proposal. Board: design/addons/index.html. ADR 0097.
"""

from pathlib import Path

BASE = Path("DESIGN.md").read_text()

TOKENS = """  sidebar-addons-row:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
    height: 32px
  sidebar-addons-row-active:
    backgroundColor: "{colors.surface-selected}"
    textColor: "{colors.on-surface}"
  addon-row:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-lg}"
    padding: 10px
  addon-row-selected:
    backgroundColor: "{colors.surface-selected-raised}"
    textColor: "{colors.on-surface}"
  addon-row-detail:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.body-sm}"
  generative-label:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.status-pending-text}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
    height: 20px
  addon-sends:
    backgroundColor: "{colors.status-pending-soft}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.md}"
  addon-permission-row:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-sm}"
    padding: 9px
  command-row:
    backgroundColor: "{colors.surface-sunk}"
    textColor: "{colors.on-surface}"
    typography: "{typography.code-md}"
    rounded: "{rounded.md}"
  import-thumb:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.lg}"
"""

#: Shared tokens with no dark twin.
SHARED = ("on-tool", "overlay", "on-overlay", "on-viewport", "avatar-journeyman")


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


def swap(text: str, old: str, new: str) -> str:
    assert old in text, old[:60]
    return text.replace(old, new, 1)


text = BASE
text = swap(text, "  app-dark:\n", TOKENS + "  app-dark:\n")
text = swap(text, "  pane-divider-dark:\n", dark(TOKENS) + "  pane-divider-dark:\n")

text = swap(
    text,
    "It holds only the workspace switcher, a New chat button and the chat list.",
    "It holds only the workspace switcher, a New chat button, an Add-ons row "
    "(`sidebar-addons-row`) directly under New chat, and the chat list.",
)

text = swap(
    text,
    "  - The agent is **Journeyman**. The tools keep their real names.\n",
    "  - The agent is **Journeyman**. The tools keep their real names.\n"
    "  - An add-on is **installed**, **turned on/off** and **removed**. A generative "
    "add-on's call is **allowed from your terminal**, never \"approved\" in the app: "
    "the app shows the command and the user runs it.\n",
)

HUB = """- **Add-ons hub (`addon-row`, `generative-label`, `addon-sends`, `addon-permission-row`, `command-row`, `import-thumb`), layout B:**
  - Opened from the sidebar's Add-ons row (`sidebar-addons-row`, 32px, 16px puzzle-piece icon, under New chat; `sidebar-addons-row-active` while the hub is open). The row shows a count in `status-pending-text` only while an installed add-on needs the user: an update to review, or one not set up on this computer.
  - The centre shows a view header ("Add-ons", "N installed · N available", a search field with `/`) above filter chips (All · Installed · Libraries · Tools · Generative, each with a count) and a `line`-bordered list of `addon-row`s: a 32px glyph, the name in `label-lg`, one line of detail (`addon-row-detail`), then the kind `tag` (or `generative-label`) and an On/Off status dot. A generative row's detail line says what it sends, to whom and its cost. The selected row is `addon-row-selected`. Below the list: "Community add-ons aren't vetted by Joinery. Only you install, turn on or remove them."
  - The right column is the inspector pattern for the selected add-on: kicker (kind · installed or not), `title-md` name, labels (kind or `generative-label`, licence `tag` in `code-md`), tabs Overview · Permissions · Settings with the sliding indicator, and the action pinned in `inspector-footer`: Install in <project> (`button-large` primary), or Browse library / Turn off / Remove for an installed one, with "Not vetted by Joinery · sha256 …" under it.
  - Permissions tab: for a generative add-on, an `addon-sends` box first (Sends · To · Cost, `status-pending` 1px border), then the `addon-permission-row` list: runs a generative model (pending icon), hosts it contacts (mono), whether Journeyman can call it and which tools stop each time, files it writes (mono globs), keys it needs ("kept privately on this computer, never in the project"). Last, a `command-row` with one line of `code-md` and Copy: `joinery approve generation <server>/<tool> --by <name>`, introduced by "To allow one call, run this in your own terminal:". There is no button that approves.
  - Settings tab: one field per manifest setting. Secrets are password fields that never show a saved value ("Saved" + Replace).
  - Library import: the centre becomes the library's search (header with back to Add-ons, search field, filter chips) over a 3-column grid of `import-thumb`s (real preview, name, licence `tag`, a checkbox when chosen, selected = `primary` border and 1px ring). The right column becomes the import summary: chosen items with licence, Into (mono folder), Recorded as "Your import", Credit (the line that goes to CREDITS.md for CC-BY items), Source (the item's page), and "Journeyman can use imported files, but can't search or download from this library." Footer: Import N (`button-large` primary) and Clear.
  - The `generative-label` is a 20px pill with a 1px `status-pending` border, `status-pending-text` words and a 12px half-filled circle icon, reading "Generative". It appears only in the Add-ons hub, never filled, never animated, never the region's primary action.
"""
text = swap(text, "- **Composer (`composer`):**\n", HUB + "- **Composer (`composer`):**\n")

text = swap(
    text,
    "- Don't put generative-AI affordances in the UI. Joinery makes assets by operating real tools.",
    "- Don't put generative-AI affordances in the UI. Joinery makes assets by operating real tools. "
    "The one exception is the Add-ons hub, which labels generative add-ons so the user can decide "
    "about them (`generative-label`, `addon-sends`). Nowhere else (composer, change cards, asset "
    "workspace, chat) offers, suggests or promotes generation, and no button approves a generative "
    "call: the hub shows the terminal command (`command-row`).",
)

Path("design/proposals/addons-hub-b.DESIGN.md").write_text(text)
print("wrote design/proposals/addons-hub-b.DESIGN.md")
