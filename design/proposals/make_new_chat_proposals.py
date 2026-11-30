"""Write the chosen new-chat proposal (layout C, inline ideas) as a DESIGN.md copy.

Run from the repo root: python3 design/proposals/make_new_chat_proposals.py
Then lint and diff it against DESIGN.md (see design/README-design-md.md).
Layouts A (list) and B (grid) were not picked; their files stay as rejected proposals.
"""
from pathlib import Path

BASE = Path("DESIGN.md").read_text()
EMPTY = "- **Empty states:** a 16px icon, a `title-md` line and one `body-md` sentence, centred, with at most one button.\n"
VOICE = '- **Empty states** give one line of what this is and one action: "Nothing waiting. Ask Journeyman for the next thing."'
assert EMPTY in BASE and VOICE in BASE

COMPONENT = """- **New chat (`new-chat`):** a new or empty chat has no icon, title or paragraph. It has a greeting in the middle and one line of ideas right above the composer.
  - **Greeting (`new-chat-greeting`, `title-md`, `on-surface`):** short and plain, centred. It varies lightly: "Good morning", "Good afternoon" or "Good evening" by the hour ("Working late?" after 22:00), "Hello!", or the project's name ("Back to Yard Day?"). The same day and project always give the same kind, so it never changes while you look.
  - **Saw (`new-chat-saw`, `code-md` at 11px, `on-surface-muted`):** above the greeting, a four-line ASCII hand saw stroking through a plank with a little sawdust falling. Hand-written frames at about 10 per second. It pauses while the window is hidden, shows its first frame still under reduced motion (the system setting or Settings → Reduce motion), and is hidden from assistive tech. Decoration only: never a progress or status signal.
  - **Ideas (`new-chat-idea-chip`):** one line of 4 round chips, 28px, `line` border, `rounded.full`, `label-md`, 6px apart, at the foot of the 720px column right above the composer. Each is a short, verb-first request with the 14px glyph of the tool that would do the work ("Write the brief's pitch", "Add a hit sound to the fence panel", "Try again: Carry downed friends…"). The chips share the line equally, each no wider than its words; a long idea is cut with an ellipsis and shows in full on hover. The line never wraps. Clicking an idea writes it in the composer and focuses it; nothing is sent.
  - **More ideas (`new-chat-more`, `label-md`, `on-surface-muted`):** at the end of the line; shows the next four and reads the project again.
  - Ideas come in this order: the chat host's offers, the brief and its open features, recent discarded or not-as-asked changes, then assets the game is missing. The sidebar's starting requests fill a short list.
"""
VOICE_ADD = """- **Greetings** are one short line, no exclamation beyond "Hello!" and no name of the user: "Good evening", "Back to Yard Day?". A light question is fine ("Back to Yard Day?", "Working late?"); never one that needs an answer, and never "Welcome back, creator!".
- **Ideas** start with a verb and name the real thing: "Add a pickup sound to the push mower", not "Sound improvements". A retry says what it retries: "Try again: …".
"""

TOKENS = """  new-chat-greeting:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-md}"
  new-chat-saw:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.code-md}"
  new-chat-idea-chip:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-md}"
    rounded: "{rounded.full}"
    height: 28px
  new-chat-more:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: 24px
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


text = BASE.replace(EMPTY, EMPTY + COMPONENT, 1)
line = next(l for l in BASE.splitlines() if l.startswith(VOICE)) + "\n"
text = text.replace(line, line.rstrip("\n") + " A new chat is the exception: a greeting and ideas (see New chat).\n" + VOICE_ADD, 1)
text = text.replace("  app-dark:\n", TOKENS + "  app-dark:\n", 1)
text = text.replace("  pane-divider-dark:\n", dark(TOKENS) + "  pane-divider-dark:\n", 1)
Path("design/proposals/new-chat-c.DESIGN.md").write_text(text)
print("wrote c")
