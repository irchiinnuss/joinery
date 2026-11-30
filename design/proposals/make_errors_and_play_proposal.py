"""Write the errors-and-play proposal as a DESIGN.md copy: the error toast with
Details (and the inline error notice), and Play in the top bar.

Then lint and diff it against DESIGN.md (see design/README-design-md.md):
  app/node_modules/.bin/design.md lint design/proposals/errors-and-play.DESIGN.md
  app/node_modules/.bin/design.md diff DESIGN.md design/proposals/errors-and-play.DESIGN.md
"""

from pathlib import Path

BASE = Path("DESIGN.md").read_text()


def insert_after(text: str, anchor: str, block: str) -> str:
    at = text.index(anchor)
    end = text.index("\n  ", at + len(anchor))  # the next top-level component
    # Skip the anchor's own indented fields.
    while text.startswith("\n    ", end):
        end = text.index("\n", end + 1)
    return text[:end] + block + text[end:]


LIGHT = """
  play-button:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: 28px
  play-button-running:
    backgroundColor: "{colors.surface-selected}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: 28px
  play-menu:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.lg}"
    width: 320px
  error-notice:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.status-failed-text}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
  error-details:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title-md}"
    rounded: "{rounded.xl}"
    width: 640px
  error-details-output:
    backgroundColor: "{colors.surface-sunk}"
    textColor: "{colors.on-surface}"
    typography: "{typography.code-md}"
    rounded: "{rounded.sm}"
""".rstrip("\n")

DARK = """
  play-button-dark:
    backgroundColor: "{colors.surface-sidebar-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: 28px
  play-button-running-dark:
    backgroundColor: "{colors.surface-selected-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: 28px
  play-menu-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.label-md}"
    rounded: "{rounded.lg}"
    width: 320px
  error-notice-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.status-failed-text-dark}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
  error-details-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.title-md}"
    rounded: "{rounded.xl}"
    width: 640px
  error-details-output-dark:
    backgroundColor: "{colors.surface-sunk-dark}"
    textColor: "{colors.on-surface-dark}"
    typography: "{typography.code-md}"
    rounded: "{rounded.sm}"
""".rstrip("\n")

text = insert_after(BASE, "\n  command-row:\n", LIGHT)
text = insert_after(text, "\n  command-row-dark:\n", DARK)

# Components: Toast gains the error form; Play and the Details sheet are new.
OLD_TOAST = next(line for line in text.splitlines() if line.startswith("- **Toast (`toast`):**"))
NEW_TOAST = (
    OLD_TOAST
    + "\n- **Error toast and Details (`toast`, `error-details`, `error-details-output`):**"
    "\n  - An error toast is one short human line in the app's words (\"Couldn't open Godot\", \"Couldn't start the game\"),"
    " never stderr, a traceback or a command's usage text. A short reason of the backend's own words may sit under it"
    " as the description in `body-sm` `on-surface-muted`."
    "\n  - Its buttons: Retry where trying again makes sense, and Details when there is more to see. Details opens a"
    " small sheet (`.dialog` over `.dialog-scrim`, 640px): the short line as its title, then Command and Exit code"
    " in `code-md`, then the stderr (or, for a game, its log) in a scrollable `error-details-output` box, at most"
    " 320px tall, with Copy at the bottom right. Esc and the × close it."
    "\n  - A toast never grows with its error: title and description clamp to two lines each and the toast stops at"
    " 96px. An error toast stays 8s, longer than the 4s of the others, so Details can be reached."
    "\n  - Raw words that reach a toast anyway (an older backend that sends a dump) are cut to their first line and"
    " the rest goes to Details."
    "\n- **Error notice (`error-notice`):** the inline form of the same rule, for errors that belong to a view (the"
    " Add-ons hub, a library search, an add-on's panel). One line in `status-failed-text` inside a 1px"
    " `status-failed` hairline box, with Details and Retry as `button-small` at its right. Never a red block of output."
    "\n- **Play (`play-button`, `play-button-running`, `play-menu`):**"
    "\n  - A split button in the top bar, left of Open in Godot: Play (a `play` icon in `status-accepted`, then"
    " \"Play\") runs the game's main scene; the narrow ▾ beside it opens the scene menu. ⌘R plays, ⇧⌘R opens the menu"
    " with its search focused; the Run menu and ⌘K have the same items."
    "\n  - The scene menu (`play-menu`, 320px): a search field (\"Find a scene…\"), then Main scene with its path,"
    " Current scene (the `.tscn` in the preview, the selected asset or the selected change), Recent (the last five"
    " played here) and All scenes (`.godot/`, `.joinery/` and `addons/` left out). A typed query filters every"
    " scene. Each row is a `menu-item`: name, then its path muted at the right. Arrows move, Enter plays, Esc closes."
    "\n  - While a game runs the button is Stop (`play-button-running`: a filled `stop` square in `status-failed`,"
    " then the elapsed time in tabular figures, m:ss). Stop, ⌘. or the Run menu ends it; ⌘. stops a running game"
    " before a running turn. Play again restarts it."
    "\n  - A game that ends with a non-zero code is an error toast (\"The game stopped with exit code 1\") with"
    " Retry and View log, which opens the Details sheet on the end of what the game printed. A Stop is not an error"
    " and shows nothing."
    "\n  - The game runs as the app's own process with the project's Godot, never muted or in the background mode"
    " Joinery's tools use: it is the user's play."
    "\n- **Older Joinery notice:** when the project's Joinery predates a feature (Add-ons need 1.0), the view shows"
    " one calm notice in `on-surface-variant` on `surface-raised` (\"This project uses Joinery 0.8.4 (at ~/joinery)."
    " Add-ons need Joinery 1.0.\") with one action, \"Use Joinery 1.0 for this project\". It asks first in a"
    " `.dialog` that says it repoints the agent hooks of all four agents, with Cancel focused. Nothing repoints"
    " silently."
)
text = text.replace(OLD_TOAST, NEW_TOAST)

DONT = "- Don't let text drop below 4.5:1"
text = text.replace(
    DONT,
    "- Don't show stderr, a traceback or usage text in a toast or as a red block in a view. One short line;"
    " the command, exit code and output go behind Details.\n" + DONT,
)

Path("design/proposals/errors-and-play.DESIGN.md").write_text(text)
print("wrote design/proposals/errors-and-play.DESIGN.md")
