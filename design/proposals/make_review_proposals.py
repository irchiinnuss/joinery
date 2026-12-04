"""Write the chosen review layout (A, the list) as a DESIGN.md proposal.

Run from the repo root: python3 design/proposals/make_review_proposals.py
Then lint and diff each against DESIGN.md (see design/README-design-md.md).
"""
from pathlib import Path

BASE = Path("DESIGN.md").read_text()


def need(text: str) -> str:
    assert text in BASE, text
    return text


CARD = need("""  - Once decided, the buttons become a status label.
""")
LAYOUT_INSPECTOR = need("""- **Inspector:** `spacing.inspector` 360px (392px above 1440px). In the Godot view the app pane takes this column and widens to 46% of the window, minimum 420px.
""")
VOICE_EMPTY = need("""- **Empty states** give one line of what this is and one action: "Nothing waiting. Ask Journeyman for the next thing."
""")
EMPTY_COMPONENT = need("""- **Empty states:** a 16px icon, a `title-md` line and one `body-md` sentence, centred, with at most one button.
""")
DONTS = need("""- Don't add badges, counts or labels that repeat what's already on screen.
""")
DECIDE = need("""- **Decide:** Accept and Discard are optimistic. The row leaves right away, a toast offers Undo (Z) for about 4s, and the inspector moves to the next pending change.
""")

# Tokens every layout uses: the header, the one empty line, section titles and the decided row.
COMMON_TOKENS = """  review-header:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-lg}"
  review-empty:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.body-md}"
    padding: 12px
  review-section-title:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.label-md}"
    padding: 12px
  review-row-decided:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    height: "{spacing.row}"
    padding: 12px
  review-row-selected:
    backgroundColor: "{colors.surface-selected}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.md}"
"""

COMMON_PROSE = """- **Review view (`review-*`):**
  - The change card above is the chat's. The Review view lists changes as rows, with its own `review-*` components.
  - A `review-header` ("3 waiting for you", `title-lg`) shows only while something waits, with the J K A D Z keycaps at its right; the keys' words are in its tooltip and the ⌘/ sheet. Accept and Discard buttons carry "(A)" and "(D)" in their tooltips.
  - Nothing waiting is one `review-empty` line, "Nothing waiting. Ask Journeyman for the next thing.", with no heading, icon or keys.
  - A change's status shows once: one status mark (the 14px status ring) before its title, with the status words and how it was decided in the mark's tooltip. No second "Accepted" label.
  - No loose meta: no id hash and no file count on a row. Tools show as their app icons (`tool-glyph`, the app's own icon when installed). The id, files and tools are in the inspector.
  - A picture shows only when a real one exists (a capture, a model render or a picture file). Without one there is no thumbnail at all: no generic file icon, no lone tool logo.
  - Decided changes are `review-row-decided` rows: 32px, the status ring, the title in `on-surface-variant` and the time.
  - One edge: the header, the section titles (`review-section-title`) and the rows share the column's left and right edge, with text 12px in.
  - The selected row is `review-row-selected`. J/K move it, A/D decide it, Z undoes.
"""

PER = {
    "a": (
        "list",
        """  review-row:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-xs}"
    rounded: "{rounded.md}"
    height: 44px
    padding: 12px
  review-row-thumb:
    backgroundColor: "{colors.surface-sunk}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.sm}"
    width: 56px
    height: 42px
""",
        """- **Review list (`review-row`):**
  - Linear-style: one `review-row` per change, 44px, in the 720px reading column. Waiting changes come first, then "Recently decided" (the last 8).
  - A row is the status ring, the title (`title-xs`) with the request it came from in `body-sm` under it, the tools' app icons and the time at the right.
  - A `review-row-thumb` (56 x 42, `rounded.sm`) sits before the tools only when the change has a real picture; it opens the preview.
  - On the selected or hovered row the time gives way to Discard and Accept (`button-small`), fading in over 120ms.
""",
        "",
    ),
}


def dark(block: str) -> str:
    shared = ("on-tool", "avatar-journeyman", "on-overlay", "overlay", "on-viewport")
    out = []
    for line in block.splitlines():
        if line.startswith("  ") and not line.startswith("    ") and line.endswith(":"):
            line = line[:-1] + "-dark:"
        elif "{colors." in line:
            name = line.split("{colors.")[1].split("}")[0]
            if name not in shared:
                line = line.replace("{colors." + name + "}", "{colors." + name + "-dark}")
        out.append(line)
    return "\n".join(out) + "\n"


for k, (name, tokens, prose, layout) in PER.items():
    text = BASE
    text = text.replace(CARD, CARD + "  - It appears in the chat. The Review view shows changes with its own components (below).\n" + COMMON_PROSE + prose, 1)
    if layout:
        text = text.replace(LAYOUT_INSPECTOR, LAYOUT_INSPECTOR + layout, 1)
    text = text.replace(VOICE_EMPTY, VOICE_EMPTY.rstrip("\n") + " Where a list sits below (Review), that line is the whole empty state: no heading repeats it.\n", 1)
    text = text.replace(EMPTY_COMPONENT, EMPTY_COMPONENT + "  The Review view is the exception: with its history right below, nothing waiting is a single `review-empty` line on the list's edge.\n", 1)
    text = text.replace(DONTS, DONTS + "- Don't show a change's status twice. One status mark per change; the words go in its tooltip.\n- Don't fill a missing picture with a generic icon or a tool logo in a big box. Show a picture only when one exists.\n", 1)
    text = text.replace(DECIDE, DECIDE.rstrip("\n") + " In the Review view the next waiting change is selected.\n", 1)
    all_tokens = COMMON_TOKENS + tokens
    text = text.replace("  app-dark:\n", all_tokens + "  app-dark:\n", 1)
    text = text.replace("  pane-divider-dark:\n", dark(all_tokens) + "  pane-divider-dark:\n", 1)
    Path(f"design/proposals/review-{k}.DESIGN.md").write_text(text)
    print("wrote", k, name)
