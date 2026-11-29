# UI proposal round two — verification (2026-11-28)

Scope: implement the user's P1–P4 feedback, keep P5/P7 untouched, then produce a
second visual and interactive proposal round from the implemented UI. No commits
were made; the working tree already held unrelated user changes.

## Implemented

- **P2** `review_diff.gd`, `review_media.gd`: width-aware unified/split diff,
  changed-character highlights, fold with two context lines around a change,
  keyboard controls, accessible names, reduced motion, synced split scrolling.
  Fixed during this pass: the split container had no vertical expand flag, so both
  readers painted at zero height. It now fills the column; `visual_diff.gd`
  asserts the readers have real height.
- **P1** `sidebar_review_row.gd`, `journeyman_dock.gd`, `sidebar_change_card.gd`:
  one Draft / tally / preview / **Review changes** handoff; the panel owns
  Details, Ask for changes, variants, Accept and Discard. Degraded fallback kept
  for editors with no panel.
- **P3** `chat_sessions.gd`, `chats_page.gd`: Needs review → Working → Done →
  Stopped → Other groups with counts, filters, search, accessible names and live
  state. Fixed during this pass: the group caption's state colour now comes from
  a live-theme helper instead of a build-time palette override, so
  `test_ui_tokens` passes and theme changes repaint it.
- **P4** `usage_meter.gd`, `sidebar_header.gd`: segments only when all four
  category counts are reported and add to the used context; otherwise one
  used/left arc and "not reported" rows.

## Focused widget suites

`uv run python tests/godot/run_widget_tests.py` with: review glance, review
stacked, review panel, usage meter, chat sessions, chats page, chat switch,
responsive assistant, review flow, review clip, review tab, parallel tasks,
sidebar margins, ui theme, chat activity — **15/15 ok**.

One stale fixture was updated: `visual_trail.gd` and `review_flow_test.gd`
expected the old card-owned note and hidden row. They now check the panel-owned
Ask-for-changes path and the single decision surface.

## Visual suite

| Harness | Captures | Findings | Result |
| --- | --- | --- | --- |
| sidebar (dark/light × 340/480/1000) | 616 | 0 | ok |
| editor (dark, light) | 85 each | 0 | completion marker missing: pre-existing screen-button / Files / `door.blend` import assertions |
| layouts (dark) | 114 | 0 | ok |
| errors (dark, light) | 3 each | 0 | ok |

New captures: `usage-segmented`, `usage-unreported`, `review-handoff-focus`,
`chats-grouped`, `chats-filtered`, `review-text-split`, `review-text-folded`.
The errors/scenarios run was stopped after 22 minutes in the slow UI-scenarios
case; it had no findings before the stop. The legacy completion-marker failures
are the known ones from the earlier visual audit, not from this change.

## Python, lint and type checks

- `uv run ruff check .`: clean. `uv run mypy joinery servers`: clean (301 files).
- `git diff --check`: clean.
- `uvx gdtoolkit gdlint`: clean on new helpers, changed tests and the four
  changed addon scripts. `sidebar_change_card.gd` (1067 lines at HEAD, now 1068)
  and `journeyman_dock.gd` (1009 at HEAD, now 1041) still exceed the 1000-line
  ceiling; both were already over it before this work.
- `uv run pytest -q --ignore=tests/test_turn_runner.py`: 5236 passed, 104
  skipped, 51 failed. One failure (`test_ui_tokens::...palette...`) came from
  P3 and is fixed; `tests/test_ui_tokens.py` now passes 11/11. The other 50 are
  pre-existing: `FakeRPC.start_turn` missing in turn/remote/crew/host fixtures,
  plus three reserved project-command names (`tune`, `keep-replay`,
  `play-tools`) absent from `project_commands.RESERVED`.

## Second interactive round

`out/ui-proposals-round2/` compares a real visual-suite capture (implemented
P1–P4) with a new interactive next pass: R1 collapsed handoff, R2 diff density,
R3 queue triage, R4 ring truth. Theme, width, reduced motion, keyboard,
decisions, notes and persistence are all live. The gallery uses no product code.

`node out/ui-proposals-round2/test-interactions.mjs`: **23/23 checks passed**,
zero runtime errors; `shots/r3-triage.png` captured. Documentation updated in
`docs/testing.md` and `docs/ui-proposal.md`.
