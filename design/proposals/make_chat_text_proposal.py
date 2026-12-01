"""Write the reply-text proposal as a DESIGN.md copy: the components an agent's
formatted reply is made of (headings, code blocks, tables, links, maths).

Run from the repo root: python3 design/proposals/make_chat_text_proposal.py
Then lint and diff it against DESIGN.md (see design/README-design-md.md).
"""
from pathlib import Path

BASE = Path("DESIGN.md").read_text()
OLD = "  - Journeyman's work follows as the turn body in `body-lg`.\n"
assert OLD in BASE

TOKENS = """  message-heading-1:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-lg}"
  message-heading-2:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-md}"
  message-heading-3:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-sm}"
  message-heading-minor:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-md}"
  message-quote:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.body-lg}"
  message-inline-code:
    backgroundColor: "{colors.surface-sunk}"
    textColor: "{colors.on-surface}"
    typography: "{typography.code-md}"
    rounded: "{rounded.xs}"
  message-code-block:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.code-md}"
    rounded: "{rounded.md}"
    padding: 12px
  message-code-head:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.caption}"
    height: 28px
  message-table:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
  message-table-head:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-md}"
  message-link:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.primary}"
    typography: "{typography.body-lg}"
"""

PROSE = OLD + """  - The reply is the agent's markdown, drawn (`message-*`): each block of words the agent wrote between steps is its own message, 12px from the next.
    - Headings step down `message-heading-1` (`title-lg`), `-2` (`title-md`, a `line` hairline under it), `-3` (`title-sm`) and `message-heading-minor` for the rest; 20px above a heading, 8px below. Bold is weight 500 in `on-surface`; struck text is `on-surface-muted`. Italics are kept where the agent wrote them (titles, terms): they are the agent's words, not the app's emphasis.
    - Lists indent 22px with `on-surface-muted` markers; a task list draws 14px boxes (`status-accepted` when done) in place of bullets. A quote (`message-quote`) has the same 2px `line-strong` rule as the request.
    - Code: `message-inline-code` in the line; a `message-code-block` (`line-strong` border) with a `message-code-head` naming the language and a text Copy button that says Copied for a moment. Colours are the `files-syntax-*` ones. A long line scrolls inside the block.
    - A `message-table` has a `line-strong` border, a `message-table-head` row and `line` hairlines between rows, and scrolls sideways inside its own box; the reading column never does.
    - A `message-link` is underlined in `accent` at half strength and opens in the system's browser; a project file named in the text is underlined in `line-strong` and opens in Files. Pictures from the web are not fetched: a link stands in their place.
    - Maths ($…$, $$…$$) is set by KaTeX in its own type at the text's size; a display line is centred and scrolls sideways if it must.
    - While a reply is being written only its last block changes; a half-written table, code block or formula is drawn as what it is becoming.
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
assert "  message-meta:\n" in text and "  message-meta-dark:\n" in text
text = text.replace("  message-meta:\n", TOKENS + "  message-meta:\n", 1)
text = text.replace("  message-meta-dark:\n", dark(TOKENS) + "  message-meta-dark:\n", 1)
Path("design/proposals/chat-text.DESIGN.md").write_text(text)
print("wrote chat-text")
