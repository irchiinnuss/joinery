"""Write the qa-fixes proposal: accepted-batch.DESIGN.md (the combined proposal the user
accepts next) with the design changes behind the QA fixes (design/qa/findings.md).

  python3 design/proposals/make_qa_fixes_proposal.py
  app/node_modules/.bin/design.md lint design/proposals/qa-fixes.DESIGN.md
  app/node_modules/.bin/design.md diff DESIGN.md design/proposals/qa-fixes.DESIGN.md
"""

from pathlib import Path

HERE = Path(__file__).parent
text = (HERE / "accepted-batch.DESIGN.md").read_text()


def sub(old: str, new: str, count: int = 1) -> None:
    global text
    found = text.count(old)
    if found != count:
        raise SystemExit(f"expected {count} of {old[:70]!r}, found {found}")
    text = text.replace(old, new)


def drop_component(name: str) -> None:
    """Remove a component block (its name line and indented fields)."""
    global text
    head = f"\n  {name}:\n"
    at = text.index(head)
    end = at + len(head)
    while text.startswith("    ", end):
        end = text.index("\n", end) + 1
    text = text[: at + 1] + text[end:]


# ---- tokens ----
# QA-030: light status text reaches 4.5:1 on hover, selection and the waiting/accepted tints.
sub('  status-pending-text: "#8a5f22"', '  status-pending-text: "#7d551e"')
sub('  status-accepted-text: "#27824b"', '  status-accepted-text: "#1f6e3f"')
# QA-023: one 24px filter chip.
sub(
    """  files-kind-chip:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: 22px""",
    """  files-kind-chip:
    backgroundColor: "{colors.surface-sidebar}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-sm}\"""",
)
sub(
    """  files-kind-chip-dark:
    backgroundColor: "{colors.surface-sidebar-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: 22px""",
    """  files-kind-chip-dark:
    backgroundColor: "{colors.surface-sidebar-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.sm}"
    height: "{spacing.control-sm}\"""",
)
# QA-042: one live mark per tile (the status circle); the Live tag goes.
drop_component("whiteboard-live-tag")
drop_component("whiteboard-live-tag-dark")
# QA-047: the empty state's 16px icon, no box.
sub(
    """  whiteboard-empty-icon:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface-variant}"
    rounded: "{rounded.lg}"
    size: 40px""",
    """  whiteboard-empty-icon:
    backgroundColor: "{colors.surface-sunk}"
    textColor: "{colors.on-surface-muted}"
    size: 16px""",
)
sub(
    """  whiteboard-empty-icon-dark:
    backgroundColor: "{colors.surface-raised-dark}"
    textColor: "{colors.on-surface-variant-dark}"
    rounded: "{rounded.lg}"
    size: 40px""",
    """  whiteboard-empty-icon-dark:
    backgroundColor: "{colors.surface-sunk-dark}"
    textColor: "{colors.on-surface-muted-dark}"
    size: 16px""",
)

# ---- prose: Colors ----
sub(
    "- **Text:** `on-surface` for content, `on-surface-variant` for secondary text and icons, `on-surface-muted` for metadata, timestamps and placeholders. Never go lighter than `on-surface-muted` for text.",
    "- **Text:** `on-surface` for content, `on-surface-variant` for secondary text and icons, `on-surface-muted` for metadata, timestamps and placeholders. Never go lighter than `on-surface-muted` for text. On a hovered or selected row, and on a pressed chip, metadata steps up to `on-surface-variant` so it keeps 4.5:1.",
)
sub(
    "  - The base status colours are for dots, rings and icons (3:1 against their surface). Status **text** uses the `-text` variants, which reach 4.5:1 in light mode.",
    "  - The base status colours are for dots, rings and icons (3:1 against their surface). Status **text** uses the `-text` variants, which reach 4.5:1 in light mode, also on a hovered or selected row and on the green and brass washes (`status-pending-text` #7D551E, `status-accepted-text` #1F6E3F).",
)

# ---- prose: Typography (QA-044: the 11.5px rule) ----
sub(
    "One scale: 11, 12, 13, 14, 15 and 20px, nothing in between (no 10.5, 11.5, 12.5 or 13.5).",
    "One scale: 11, 12, 13, 14, 15 and 20px, nothing in between (no 10.5, 11.5, 12.5 or 13.5). The one exception is `code-md`: JetBrains Mono at 11.5px, which matches Inter 12's x-height; only mono text uses it.",
)

# ---- prose: Layout (QA-025, QA-044, QA-046, QA-049) ----
sub(
    "Below it is a 44px view header (`spacing.header`), then the view.",
    "Below it is a 44px view header (`spacing.header`): the view's title in `title-sm`, a count in `body-sm` `on-surface-muted`, and the view's own action at the right (Assets: Refresh). Assets, Files, Timeline, Add-ons and the Whiteboard all have it; then the view.",
)
sub(
    "and a 232px `files-outline-panel` (hidden with its toggle). The right column stays closed unless an asset is previewed.",
    "and a 232px `files-outline-panel` (hidden with its toggle). The right column stays closed unless an asset is previewed. Below 1100px the outline folds and the explorer narrows to 220px, so the code keeps its room; the status bar's last change gives way (ellipsis) before the line, language and Read-only do.\n- **Whiteboard view:** the 44px header over a free canvas that fills the centre; the right column stays closed. Focusing a tile opens its 400px focus panel inside the centre, at the canvas's right edge. The header shrinks before it spills: below 560px the counts give way, then the controls wrap to a second row.",
)
sub(
    "Below 1100 the right column folds; below 860 the sidebar collapses to its rail, and widening restores both unless the user toggled one meanwhile.",
    "Below 1100 the right column folds; below 860 the sidebar collapses to its rail, and widening restores both unless the user toggled one meanwhile. A new chat with nothing picked folds the right column too (it would only say \"Select a change to see it here\"); the first pick brings it back, and the user's own setting is kept.",
)
sub(
    "Each chat row shows its provider icon, title, status and last line.",
    "Each chat row shows its provider icon, title, status and last line. The meta line is the time and the turns (\"5d ago · 3 turns\"); the agent's name is in the tooltip, since the icon already says it.",
)

# ---- prose: Motion (QA-034, QA-035, QA-022) ----
sub(
    "- **Decide:** Accept and Discard are optimistic. The row leaves right away, a toast offers Undo (⌘Z) for about 4s, and the inspector moves to the next pending change. In the Review view the next waiting change is selected.",
    "- **Decide:** Accept and Discard are optimistic. The row leaves right away, a toast offers Undo (⌘Z) for about 4s, and the inspector moves to the next pending change. In the Review view the next waiting change is selected. Both decisions are held for that Undo window and sent when it closes: Undo inside it calls the decision off and the change is waiting for you again, with nothing having reached the project. Once sent, an accepted change comes back only by Revert (a new change on the Timeline). Closing or switching the project sends what is held at once.",
)
sub(
    "- **Reduced motion:** every animation and transition drops to 1ms when `prefers-reduced-motion` is set.",
    "- **Toasts:** enter and move over `motion.duration-slow`, leave over `motion.duration-exit`; nothing in the stack runs longer.\n- **Reduced motion:** every animation and transition drops to 1ms when `prefers-reduced-motion` is set.",
)

# ---- prose: Voice ----
sub(
    "  - Undoing an accepted change later is **Revert**. Undoing a decision you just made is **Undo**.",
    "  - Undoing an accepted change later is **Revert**. Undoing a decision you just made is **Undo**, offered only while it hasn't reached the project yet; after that it is Revert.",
)

# ---- prose: Whiteboard (QA-001, 002, 003, 008, 010, 011, 013, 016, 018, 022, 024, 027, 042, 043, 044, 047) ----
sub(
    'It never drives a tool; a "Watching only" `tag` with the eye icon says so in the `whiteboard-header`.',
    "It never drives a tool; the header's counts say so in their tooltip.",
)
sub("the dotted canvas with a 40px `whiteboard-empty-icon`,", "the dotted canvas with the 16px `whiteboard-empty-icon` (no box, as every empty state),")
sub(
    "  - **Header:** title, \"N being made · N waiting for you\", the Watching only tag, then tool filter chips",
    "  - **Header:** title, \"N being made · N waiting for you\", then 24px tool filter chips",
)
sub(
    'A `whiteboard-live-tag` ("Live", a breathing dot) sits top left while work runs. Under it:',
    "No tag sits on the frame: the status circle is the tile's one live mark. Under it:",
)
sub(
    "pulses once on every new frame (a 2px `status-making` inner ring fading over 900ms). When it settles into review it rings once in brass (a 3px `accent` ring at 50% fading over 700ms).",
    "pulses once on every new frame while live (a 2px `status-making` inner ring fading over 200ms). When it settles into review it rings once in brass (a 3px `accent` ring at 50% fading over 200ms).",
)
sub(
    "and Accept (`button-small` primary), Discard and Diff (the diff sheet) appear.",
    "and Accept, Discard and Show changes (the diff sheet) appear, all `button-small` and none primary: among many tiles the one primary is the focus panel's Accept.",
)
sub(
    "Accept/Discard/Diff when waiting, Go to chat,",
    "Accept (primary), Discard and Show changes when waiting, Go to chat,",
)
sub(
    "the current one on `surface-hover`). Esc closes it.",
    "the current one on `surface-hover`). Esc closes it, and so does a filter that hides its tile. The status circle in its header is the live mark; no Live tag repeats it on the frame. A resize keeps the focused tile centred. While a tile is focused the zoom bar and minimap fold away so they never sit on the tiles around it (⌘+, ⌘− and ⌘0 still work).",
)
sub(
    'and Live (or Last, once done) to return. While replaying, a "Replay · frame N of M" tag replaces Live on the frame.',
    'and Live (or Last, once done) to return. The scrubber\'s end is the same as Last: moving it there leaves the replay. Its hit area is 24px tall. While replaying, a "Replay · frame N of M" tag sits on the frame.',
)
sub(
    "Moves the app makes (fit, zoom keys, focus) ease over 220ms (ease-in-out); the hand's own moves follow at once.",
    "Moves the app makes (fit, zoom keys, focus) ease over 200ms (`motion.duration-slow`, ease-in-out); the hand's own moves, and keyboard focus, follow at once. Fitting keeps clear of the zoom bar and minimap. Panning stops with about one tile still in view, and a move that leaves only a gap between sections in view eases the nearest tile back in. Tabbing onto a tile that is off the canvas pans to it; the canvas itself never scrolls. − and + are disabled at 25% and 200%. Leaving the Whiteboard and coming back keeps the view as the user left it.",
)
sub(
    "a block per tile (`on-surface-muted` live, `status-pending` waiting, `status-accepted` accepted)",
    "a block per tile (`on-surface-muted` live, waiting outlined by a 1px `status-pending` ring and never filled, `status-accepted` accepted)",
)

# ---- prose: Components ----
sub(
    "the narrow ▾ beside it opens the scene menu.",
    "the ▾ beside it, a 24px-wide target, opens the scene menu.",
)
sub(
    "- **Toast (`toast`):** 38px, `rounded.md`, bottom centre, with an Undo button (⌘Z also undoes). It leaves after about 4s.",
    "- **Toast (`toast`):** 38px, `rounded.md`, in the lower right, 16px from the window's edges. While the right pane shows a decision footer (Accept and Discard in the inspector), the stack rises to sit 8px above it, easing over `motion.duration-slow`, so a toast never covers a decision. A decision's toast has an Undo button; like every button it carries no keycap, and its tooltip names the key from the keymap (\"Undo (⌘Z)\"). It leaves after about 4s, when the decision is sent.",
)
sub(
    "one `card` listing every command by group (General, Window, Chat, Review, Diff, Files, Whiteboard, Projects, Run),",
    "one `card` listing every command by group (General, Window, Chat, Review, Changes, Files, Whiteboard, Projects, Run),",
)
sub(
    "  - A changed row has a Reset link. Fixed rows (⌘, ⌘W, Esc, Enter, the arrows) show their keys with no button.",
    "  - A changed row has a Reset link. Fixed rows (⌘, ⌘W, Esc, Enter, the arrows) show their keys with no button.\n"
    "- **Agent (Settings):** one `card-row` per agent the project offers: its 22px glyph, its name and one status line. The agent in use says \"Connected\", \"Starting…\" or \"Used for this project, not connected yet\" beside Connect or Disconnect; the others say \"Ready to use\" beside Use. Every button there is a plain `button-small`: nothing in the card is primary. A last row, \"Change sign-in…\", goes back to the connect screen.\n"
    "- **Accent (Settings → Appearance):** 24px swatches for Brass (the default), Ink, Blue and Green. They retint focus, selection and links only; brass stays the chrome's one accent.\n"
    "- **Project menu:** every item's mark (the project's letter, a tool glyph, an icon) sits in one 20px box, so every label starts at the same edge.",
)
sub(
    "- **Error notice (`error-notice`):** the inline form of the same rule, for errors that belong to a view (the Add-ons hub, a library search, an add-on's panel). One line in `status-failed-text` inside a 1px `status-failed` hairline box, with Details and Retry as `button-small` at its right. Never a red block of output.",
    "- **Error notice (`error-notice`):** the inline form of the same rule, for errors that belong to a view (the Add-ons hub, a library search, an add-on's panel). One line in `status-failed-text` inside a 1px `status-failed` hairline box, with Details and Retry as `button-small` at its right. Never a red block of output.\n"
    "  - A chat whose record can't be read says \"Couldn't open this chat\" and \"Its record couldn't be read\" with Retry and Details, in place of the conversation; never the new-chat greeting, and never the backend's words (ids, paths) in the view.\n"
    "  - A list that can't be read says so where it would be (\"Couldn't list the chats\", with Retry); \"No chats yet\" is only for a list that is truly empty. A failed background refresh is its toast alone.",
)
sub(
    "Each is a short, verb-first request with the 14px glyph of the tool that would do the work",
    "Each is a short, verb-first request with the 16px glyph (with its letter) of the tool that would do the work",
)
sub(
    "The chips share the line equally, each no wider than its words; a long idea is cut with an ellipsis and shows in full on hover. The line never wraps.",
    "The chips share the line equally, each no wider than its words; a long idea is cut with an ellipsis and shows in full on hover. The line never wraps. A chip whose first words repeat an earlier chip's shows only where it differs (\"…tone\"), so no two chips cut down to the same words.",
)

# The user's request alongside the QA fixes: more pieces in the new chat's ASCII workshop.
sub(
    "  - **Saw (`new-chat-saw`, `code-md` at 11px, `on-surface-muted`):** above the greeting, a four-line ASCII hand saw stroking through a plank with a little sawdust falling. Hand-written frames at about 10 per second.",
    "  - **Workshop piece (`new-chat-saw`, `code-md` at 11px, `on-surface-muted`):** above the greeting, one small hand-drawn ASCII piece, four to seven lines: a hand saw stroking through a plank, a dovetail sliding home, a chisel tapped by a mallet, a plane curling a shaving, a lathe spinning, a hammer driving a nail, or a push mower crossing the lawn. One at random per new chat, never the one shown last time; a click moves on to the next. Hand-written frames at about 10 per second.",
)

(HERE / "qa-fixes.DESIGN.md").write_text(text)
print("wrote design/proposals/qa-fixes.DESIGN.md")
