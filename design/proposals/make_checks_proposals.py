"""Write the chosen inspector Checks proposal (layout A, sections) as a DESIGN.md copy.

Run from the repo root: python3 design/proposals/make_checks_proposals.py
Then lint and diff each against DESIGN.md (see design/README-design-md.md).
"""
from pathlib import Path

BASE = Path("DESIGN.md").read_text()

OLD_PROSE = "  - Change tab: before/after slider, summary and checks (`inspector-check-row`, 32px rows in a `line`-bordered list). Files tab:"
assert OLD_PROSE in BASE
NEW_PROSE = "  - Change tab: before/after slider, summary and checks (see Checks below). Files tab:"

# The check row stops being a fixed-height table row: body text that wraps at full width.
OLD_ROW = """  inspector-check-row:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
    height: "{spacing.row}"
"""
NEW_ROW = """  inspector-check-row:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.body-md}"
"""
assert OLD_ROW in BASE

COMMON_TOKENS = """  inspector-check-section:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.caption}"
  inspector-check-attention:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.status-pending-text}"
    typography: "{typography.label-md}"
"""

COMMON_PROSE = """- **Checks (Change tab):**
  - Grouped by meaning, never one labelled row per source. No table, no per-row label column, no hairline boxes.
  - At the top, one line for the reviewer's verdict with one status icon (`status-pending` warn when the review didn't finish, a slashed circle when it was skipped, a check when it reviewed with something to say). It shows only when it adds information: "reviewed" alone adds no line; the reviewer's message ("ran out of time, so this opened without its notes") is the line.
  - Groups, in order: **Needs your eye** (warnings, not as asked, blocking notes, unchecked, unplayed; a 14px `status-pending` warn icon), **Assumptions** (what the agent guessed), **Notes** (the reviewer's notes, no icon), **How it was kept** (auto-accept, once). Empty groups are hidden.
  - Rows (`inspector-check-row`) are `body-md` and wrap at the inspector's full width. Each icon is centred on its row's first line, never on the middle of a long note. A kind of line worth naming ("Not as asked:") leads the text in `inspector-check-attention`.
  - The same sentence from two sources shows once: a guess the auto-accept notes repeat as "Guessed: …" is one assumption. Source prefixes ("Guessed:", "Warning:", "Note:") are dropped before comparing.
  - A group longer than three items shows the first three and "Show all (n)".
"""

PER = {
    "a": ("sections", "", """  - Each group has a quiet header (`inspector-check-section`, `caption`) and a plain list, 6px between items, 14px between groups. Items that don't need the eye carry a 4px muted dot so every text starts on one column.
"""),
}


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


# Anchor the new prose after the inspector bullets (before the app pane).
ANCHOR = "- **App pane (`app-pane`, `app-pane-header`):**"
assert ANCHOR in BASE

for k, (name, tokens, prose) in PER.items():
    text = BASE.replace(OLD_PROSE, NEW_PROSE, 1)
    text = text.replace(OLD_ROW, NEW_ROW, 1)
    text = text.replace(dark(OLD_ROW), dark(NEW_ROW), 1)
    block = COMMON_TOKENS + tokens
    text = text.replace("  inspector-footer:\n", block + "  inspector-footer:\n", 1)
    text = text.replace("  inspector-footer-dark:\n", dark(block) + "  inspector-footer-dark:\n", 1)
    text = text.replace(ANCHOR, COMMON_PROSE + prose + ANCHOR, 1)
    Path(f"design/proposals/checks-{k}.DESIGN.md").write_text(text)
    print("wrote", k, name)
