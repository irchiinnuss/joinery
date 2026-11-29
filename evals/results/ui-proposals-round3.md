# Round-three UI work — verification (2026-11-28)

The user selected **Keep for R1–R4** in the second gallery. This pass implements
those four directions, verifies them, and builds a third interactive round.
No commits were made; the working tree already held unrelated user changes.

## Implemented

- **R1** `sidebar_review_row.gd`, `review_panel.gd`: a small change waiting for
  review settles to one focusable line (`Draft · title · tally · Review ›`),
  expanding to preview and the single Review action; larger changes keep the
  full concise card. Panel-owned decisions stay in the panel; a text skip/state
  is never colour alone. Added `tests/godot/review_handoff_test.gd`.
- **R2** `review_diff.gd`: gutter line numbers derived from `@@` hunks (blank
  when no hunk exists), a Compact/Comfortable density toggle, and preserved
  mode/fold/highlight behaviour. Added tests in `review_glance_test.gd` and
  `review_stacked_test.gd`.
- **R3** `chats_page.gd`: triage strip with counts and printed keys, scoped
  J/K selection, A accept, S skip with a visible **Skipped** text, Undo, and a
  status line. Shortcuts ignore text fields and exclusive windows. Added tests
  in `chats_page_test.gd`.
- **R4** `usage_meter.gd`, `sidebar_header.gd`: a Details/Plain switch over the
  same event. Plain draws one used/left arc and "not reported" rows; Details
  draws segments and exact counts only for a complete, consistent report.
  Added tests in `usage_meter_test.gd` and related suites.

Two defects found during verification were fixed: the collapsed handoff title
used wrapping plus clipping (24 UI-check findings) — it now uses single-line
ellipsis with the full text as a tooltip; and `chats_page.gd`'s triage counts
used `:=` on an untyped `Dictionary.get()`, which Godot could not compile —
they are now explicitly typed `int`.

## Focused widget suites

Run individually (the shared disposable project makes long batched runs time
out) — all reported `ok`:

review handoff, review glance, review flow, responsive assistant, sidebar
margins, chat activity, chats page, chat sessions, chat switch, review stacked,
usage meter, ui theme — **12/12**.

## Visual suite

| Harness | Captures | Findings | Result |
| --- | --- | --- | --- |
| sidebar (dark/light × 340/480/1000) | 634 | 0 | ok |
| editor (dark, light) | 86 each | 0 | completion marker missing: pre-existing screen-button / Files / import assertions |

New captures: `review-handoff-expanded`, `review-text-dense`, `chats-triage`,
`usage-plain`. The first sidebar pass had 24 clipped-text findings; after the
ellipsis fix it had 10; after using the tooltip allowance correctly it had 0.

## Python, lint and type checks

- `uv run ruff check .`, `uv run mypy joinery servers`: clean.
- `uvx gdtoolkit gdlint`: clean on all changed addon and test files.
  `chats_page.gd` is at 998 lines, just under the 1000-line ceiling.
- `uv run pytest -q tests/test_ui_tokens.py`: 11 passed.
- The broader Python suite's remaining failures are the pre-existing
  `FakeRPC.start_turn` fixture issue and three reserved project-command names,
  documented in `evals/results/ui-proposals-round2.md`.

## Third interactive round

`out/ui-proposals-round3/` compares a real implemented capture with a new
interactive next pass for T1 header review chip, T2 hunk decisions, T3 batch
triage and T4 budget forecast. Theme, width, reduced motion, keyboard,
decisions, notes and persistence are all live; no product code is used.

`node out/ui-proposals-round3/test-interactions.mjs`: **22/22 checks passed**,
zero runtime errors; `shots/t2-hunk-decisions.png` captured. Documentation
updated in `docs/testing.md` and `docs/ui-proposal.md`.

## Known limitation

R3's accept/skip are page-session state: they survive list refreshes but are
not written to chat metadata, and a later state change could override them.
Persisting them needs a signal/handler in `chat_sessions.gd` if T3-style batch
actions are adopted.
