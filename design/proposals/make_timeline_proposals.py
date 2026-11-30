"""Write the chosen Timeline proposal (layout C, mirrored) as a DESIGN.md copy.

Run from the repo root: python3 design/proposals/make_timeline_proposals.py
Then lint and diff it against DESIGN.md (see design/README-design-md.md).
Layouts A (split with details) and B (chart band) were not picked; their
proposal files stay as rejected proposals.
"""
from pathlib import Path

BASE = Path("DESIGN.md").read_text()
ANCHOR = "- **Status dot (`status-dot-*`):**"
assert ANCHOR in BASE

TOKENS = """  timeline-header:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-sm}"
    height: "{spacing.header}"
  timeline-day-title:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-md}"
  timeline-group-header:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-sm}"
    height: 28px
  timeline-group-count:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.caption}"
  timeline-row:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-lg}"
    rounded: "{rounded.sm}"
    height: "{spacing.row}"
  timeline-row-hover:
    backgroundColor: "{colors.surface-hover}"
    textColor: "{colors.on-surface}"
  timeline-row-selected:
    backgroundColor: "{colors.surface-selected}"
    textColor: "{colors.on-surface}"
  timeline-row-discarded:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.body-md}"
  timeline-row-reverted:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.body-md}"
  timeline-row-meta:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.body-sm}"
  timeline-details-panel:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-variant}"
    width: 372px
  timeline-calendar-day:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.caption}"
    rounded: "{rounded.sm}"
    height: 44px
  timeline-calendar-day-selected:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface}"
    typography: "{typography.caption}"
    rounded: "{rounded.sm}"
  timeline-calendar-discarded:
    backgroundColor: "{colors.status-discarded}"
    size: 5px
  timeline-stat:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-lg}"
  timeline-stat-label:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.caption}"
  timeline-share-bar:
    backgroundColor: "{colors.on-surface-variant}"
    rounded: "{rounded.full}"
    height: 4px
"""

PROSE = """- **Timeline (`timeline-*`):** how the project changed over time.
  - **Layout:** a 44px `timeline-header` (title, "N changes · all time", the range `seg`, Hide change, Refresh), then two columns: the chosen day's list on the left (up to 920px, centred) and a 372px `timeline-details-panel` on `surface-sidebar` at the right, with a `line` rule on its left. Below 760px of view width the panel moves above the list.
  - **Data, all real:** every decided change from the change history (accepted, discarded and reverted) and every timeline entry with no change record (`joinery timeline list`), newest first. A timeline entry a change made or reverted folds into that change. Tools come from the change record, or from its files' extensions when it names none; areas are the top-level folders (`game/`, `art/`, `audio/`…) of the files it lists; "Assets made" counts joinery.lock items whose files an accepted change created, per owning tool.
  - **The list:** it opens on the latest day with changes. A `timeline-day-title` ("Saturday 28 November"), a muted line of that day's numbers (changes · accepted · discarded · reverted · files changed) and an "Every day" button, then the day's changes. "Every day" lists the whole range, grouped Today · Yesterday · This week · Earlier; each `timeline-group-header` (28px, `label-sm`, `line` rule below) shows its count in `timeline-group-count`, and empty groups are left out.
  - **Rows (`timeline-row`, 32px, `rounded.sm`):** the status icon, the title in `label-lg`, tags (not played, a teammate's name), up to four 16px tool glyphs (the app's own icon when installed), the file count and the date (the time for today) in `timeline-row-meta`. Hover is `timeline-row-hover`; the change open in the inspector is `timeline-row-selected`.
  - **States:** accepted rows use `on-surface` titles; discarded rows drop to `timeline-row-discarded` (`on-surface-variant`, 400); reverted rows use `timeline-row-reverted` (`on-surface-muted`, struck through with a `line-strong` rule), the Revert icon in place of a status circle and a dashed "Reverted" `tag`. Colour stays for state: green only on the accepted circle.
  - **Opening a change:** a row with a change record opens it in the inspector column, which the Timeline otherwise leaves out; clicking it again or "Hide change" closes the column. A bare timeline entry isn't interactive.
  - **The calendar (panel, top):** the months it spans in `label-lg`, then a Monday-first grid of 44px `timeline-calendar-day` cells, one per day of the range, with the date top left and the number of decided changes bottom right. More changes, more ink: four steps of `on-surface` mixed at 6/11/17/24% over the panel, never a hue. A `timeline-calendar-discarded` dot marks a day with discarded changes and a dashed ring one with a revert. The chosen day is `timeline-calendar-day-selected` with a 1px `primary` ring; choosing it again shows every day.
  - **Range:** a `seg` of 7 days · 30 days · All (whole days, today included); it sets the calendar, the list and the numbers.
  - **Numbers (panel, under the calendar):** Accepted, Discarded, Reverted, Files changed (by accepted changes) and Assets made, each a `timeline-stat` over a `timeline-stat-label`. Then By tool (accepted changes per tool, real glyphs), By area (files per top-level folder) and Assets made (per tool): each row a name, a 4px `timeline-share-bar` scaled to the largest row, the count and its share. Under them, one muted line counts the project's assets by joinery.lock origin.
"""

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


text = BASE.replace(ANCHOR, PROSE + ANCHOR, 1)
text = text.replace("  app-dark:\n", TOKENS + "  app-dark:\n", 1)
text = text.replace("  pane-divider-dark:\n", dark(TOKENS) + "  pane-divider-dark:\n", 1)
Path("design/proposals/timeline-c.DESIGN.md").write_text(text)
print("wrote timeline-c")
