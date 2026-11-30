"""Write the three chat-layout proposals as DESIGN.md copies.

Run from the repo root: python3 design/proposals/make_chat_proposals.py
Then lint and diff each against DESIGN.md (see design/README-design-md.md).
"""
from pathlib import Path

BASE = Path("DESIGN.md").read_text()
OLD = """- **Message (`message`):**
  - `body-lg` in the 720px column with a 24px avatar.
  - The user's own messages sit in a `message-user-bubble` (`surface-raised`, `rounded.xl`, `line` border). Their selection shows as a `selection-chip`.
"""
assert OLD in BASE

COMMON = """  - No avatars and no names on messages: this is a conversation with one agent, not between people. Tool steps (`tool-step-block`) and change cards sit inline in the reply, unchanged.
  - Layout {K} is one of three proposals; the app shows it with `JOINERY_CHAT_DESIGN={k}`.
"""

PER = {
    "a": ("assistant", """  turn-time:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.caption}"
""", """- **Message (`message`), layout A, assistant style:**
  - The user's words sit right-aligned in a `message-user-bubble` (`surface-raised`, `rounded.xl`, `line` border), at most 80% of the 720px column. Their selection shows as a `selection-chip`.
  - Journeyman's reply is plain full-width `body-lg` text.
  - The time (`turn-time`) appears only on hover, under the bubble or the reply.
  - Turns are 24px apart; items inside a turn 12px.
"""),
    "b": ("document", """  turn-ask:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-md}"
  turn-ask-label:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.label-md}"
""", """- **Message (`message`), layout B, document style:**
  - No bubbles. Each turn opens with the user's request as a quoted block (`turn-ask`, `title-md`, a 2px `line-strong` rule on the left) under a "You asked · time" label (`turn-ask-label`).
  - Journeyman's work follows as the turn body in `body-lg`.
  - Turns are separated by a `line` hairline with 24px above and below.
"""),
    "c": ("compact", """  turn-ask-compact:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.body-md}"
  journeyman-mark:
    backgroundColor: "{colors.avatar-journeyman}"
    textColor: "{colors.on-tool}"
    typography: "{typography.glyph}"
    rounded: "{rounded.xs}"
    size: 16px
""", """- **Message (`message`), layout C, compact:**
  - The user's request is a small muted line (`turn-ask-compact`) after a mono ">" marker, with the time at the right.
  - Replies are `body-md` text indented 24px; a 16px `journeyman-mark` marks where Journeyman's reply starts in each turn.
  - Denser spacing: turns 16px apart, items 8px.
"""),
}


def dark(block: str) -> str:
    out = []
    for line in block.splitlines():
        if line.startswith("  ") and not line.startswith("    ") and line.endswith(":"):
            line = line[:-1] + "-dark:"
        elif "{colors." in line:
            name = line.split("{colors.")[1].split("}")[0]
            if name not in ("on-tool", "avatar-journeyman", "on-overlay", "overlay", "on-viewport"):
                line = line.replace("{colors." + name + "}", "{colors." + name + "-dark}")
        out.append(line)
    return "\n".join(out) + "\n"


for k, (name, tokens, prose) in PER.items():
    text = BASE.replace(OLD, prose + COMMON.replace("{K}", k.upper()).replace("{k}", k), 1)
    text = text.replace("  app-dark:\n", tokens + "  app-dark:\n", 1)
    text = text.replace("  pane-divider-dark:\n", dark(tokens) + "  pane-divider-dark:\n", 1)
    Path(f"design/proposals/chat-messages-{k}.DESIGN.md").write_text(text)
    print("wrote", k, name)
