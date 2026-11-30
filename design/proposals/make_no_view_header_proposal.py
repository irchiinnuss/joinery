"""No view header: views lose their 44px title bar; the sidebar names the view.

Writes design/proposals/no-view-header.DESIGN.md from DESIGN.md, then:
app/node_modules/.bin/design.md lint design/proposals/no-view-header.DESIGN.md
app/node_modules/.bin/design.md diff DESIGN.md design/proposals/no-view-header.DESIGN.md
"""

from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
text = (ROOT / "DESIGN.md").read_text()


def swap(old: str, new: str) -> None:
    global text
    assert old in text, old[:80]
    text = text.replace(old, new, 1)


def drop_component(name: str) -> None:
    """Remove one component block (its key line and the indented lines under it)."""
    global text
    lines = text.split("\n")
    start = lines.index(f"  {name}:")
    end = start + 1
    while lines[end].startswith("    "):
        end += 1
    del lines[start:end]
    text = "\n".join(lines)


for theme in ("", "-dark"):
    drop_component(f"view-header{theme}")
    drop_component(f"view-header-subtitle{theme}")
    drop_component(f"whiteboard-empty-icon{theme}")
    surface = "surface-raised-dark" if theme else "surface-raised"
    line = "line-strong-dark" if theme else "line-strong"
    muted = "on-surface-muted-dark" if theme else "on-surface-muted"
    swap(
        f"  whiteboard-zoom{theme}:\n",
        f"""  whiteboard-toolbar{theme}:
    backgroundColor: "{{colors.{surface}}}"
    textColor: "{{colors.{muted}}}"
    typography: "{{typography.caption}}"
    rounded: "{{rounded.md}}"
    height: "{{spacing.control-sm}}"
  whiteboard-zoom{theme}:
""",
    )
    del surface, line, muted

swap(
    "  - `title-sm` (14/500) for the view header.",
    "  - `title-sm` (14/500) for section and panel titles (views have no title bar).",
)
swap(
    "Below it is a 44px view header (`spacing.header`): the view's title in `title-sm`, a count in `body-sm` `on-surface-muted`, and the view's own action at the right (Assets: Refresh). Assets, Files, Timeline, Add-ons and the Whiteboard all have it; then the view.",
    "Below it the view starts at once: no view has a title bar. The top tab bar and the sidebar already name the view, so a title row only repeats them; each view keeps its title as a heading for screen readers only. Anything that worked in a title row lives in the view's own toolbar row instead (Assets: Refresh beside the filter chips; Timeline: the range and Refresh; Add-ons: search and the counts beside the filters; Team: the teammate count in the sync row; Files: nothing, the tabs and the file's toolbar carry it). Counts sit in filter chips or as `on-surface-muted` text in that row, never as a title.",
)
swap(
    "- **Whiteboard view:** the 44px header over a free canvas that fills the centre; the right column stays closed. Focusing a tile opens its 400px focus panel inside the centre, at the canvas's right edge. The header shrinks before it spills: below 560px the counts give way, then the controls wrap to a second row.",
    "- **Whiteboard view:** the canvas fills the whole centre, edge to edge below the top tab bar, with tiles or without; the right column stays closed. Its controls (the counts, the tool chips, Show and Group by) are one 24px row in the floating `whiteboard-toolbar` at the canvas's top left, like the zoom bar at its bottom left; a fitted board starts below it. Focusing a tile opens its 400px focus panel inside the centre, at the canvas's right edge. The toolbar shrinks before it spills: below 640px the counts give way, then the controls wrap.",
)
swap(
    "- **View header (`view-header`):** 44px, title in `title-sm`, subtitle in `on-surface-muted`. The pending chip (`pending-chip`) jumps to Review.",
    "- **No view header:** views have no title bar (it was 44px, title and subtitle). The view's title is a screen-reader heading; the pending chip (`pending-chip`) lives in the top bar and jumps to Review.",
)
swap(
    "a 44px `timeline-header` (title, \"N changes · all time\", the range `seg`, Hide change, Refresh)",
    "the Timeline's toolbar row (\"N changes · all time\" in `on-surface-muted`, the range `seg`, Hide change, Refresh; no title)",
)
swap(
    "  - **Empty:** the dotted canvas with the 16px `whiteboard-empty-icon` (no box, as every empty state), \"Nothing being made right now\", one line in `on-surface-muted`, and one action: \"Ask Journeyman for the next thing\".",
    "  - **Empty:** the same full-bleed dotted canvas, and centred on it, quietly: one line, \"Nothing being made right now\" in `body-md` `on-surface-variant`, and one action, \"Ask Journeyman for the next thing\". No icon, no panel, no second paragraph.",
)

(ROOT / "design/proposals/no-view-header.DESIGN.md").write_text(text)
