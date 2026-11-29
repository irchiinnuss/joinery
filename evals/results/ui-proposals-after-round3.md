# After round three — verification (2026-11-28)

The user chose **Drop T3**, **Keep T1, T2 and T4**, and asked for Joinery to be
relaunched when the work was done. No commits were made; the working tree
already held unrelated user changes.

## Implemented

- **T1** `sidebar_header.gd`, `journeyman_dock.gd`: a `N to review ›` chip in the
  header appears only for a pending review, focuses the panel when pressed, and
  settles to a past-tense result before hiding. Accessible name, tooltip, focus
  ring, reduced motion and a 340 px fit are covered by the new
  `tests/godot/review_chip_test.gd`.
- **T2** `review_diff.gd`, new `review_hunk_bar.gd`, `review_panel.gd`,
  `review_summary.gd`: per-hunk Accept/Skip/Undecided with a tally in the rail.
  H/S are scoped to the focused diff and ignore typing and modal windows. Marks
  are advisory only: no writes, no accept path, reset on a new diff. New
  `tests/godot/review_hunk_test.gd`.
- **T4** `usage_meter.gd`, `journeyman_dock.gd`: an optional forecast from the
  pending diff. The dock computes `window - used - ceil(diff_chars / 4)` and
  passes it to `set_forecast()`; the label says plainly it is an estimate from
  the diff and **not a provider count**. The meter keeps its square minimum
  width; only a short figure is drawn under the ring, with the full line in the
  tooltip and card. Cleared on a new usage event or when the review closes.

T3 batch triage was not implemented, as requested.

## Fixes found during verification

- The first forecast layout gave the meter a 220 px minimum width, which widened
  the whole dock from 340 px to 519 px. It now keeps its square width, grows only
  in height, draws a compact figure under the ring, and carries the full labelled
  line in the tooltip/card.
- That compact figure overflowed the ring square by 11 px; its caption font now
  uses a smaller token-derived size. The visual suite is clean again.

## Verification

- Focused widget suites, run individually: review chip, review hunk, usage meter,
  review handoff, review glance, review stacked, review panel, review flow,
  sidebar margins, responsive assistant, chat activity, ui theme, chats page,
  chat sessions, chat switch — **15/15 ok**.
- Visual suite sidebar: **640 captures, 0 findings** (after fixing the two layout
  issues above). New capture: `usage-forecast`.
- `git diff --check`, `ruff check .`, `mypy joinery servers` (301 files),
  `gdlint` on all touched scripts and tests, and `pytest tests/test_ui_tokens.py`
  (11 passed): all clean.

## Known limitation

T2's hunk marks are per-review UI state, not persisted with the transaction;
they are advisory until the panel's final Accept/Discard. T4's number is a rough
estimate, explicitly labelled as such, and never shown when the provider has not
reported a context window.
