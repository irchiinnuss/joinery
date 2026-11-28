# Yard Day stage 1: check time and early conflict stop

Source: 129 Yard Day changes in `/Users/ninjacornix/yard-day/.joinery/metrics/` (2026-11-15 → 11-25), read with `joinery metrics --last 0 --json`, `--rules`, `--errors` and a direct scan of 8,446 raw spans. No live agent runs were made: `evals/run.py --suite benchmark` was run without `--live` (12 cases listed, 0 run) so the eval spent no tokens.

## Before

| Measure | Value |
|---|---|
| Precheck time, 129 changes | 11.24 h (392 spans; 2.49 h in round 1 alone) |
| Nested scene-test time | 4.82 h (277 spans; longest single span 1,099 s) |
| Longest precheck | 1,164 s (~19 min) |
| Scene-test files per check | 20 of 142 (selection capped by `SCENE_TESTS_MAX`) |
| Dependencies per test | 1,567 of 4,115 project files; 206 under `tests/` common to all 20 |
| Cache capacity | 600 keys (~30 changes), losing older "before" keys and forcing baseline copies |
| Failed change | `69a0380f…`: 68 min, 9.99M input tokens, 8 prompts / 6 fresh sessions, dropped by `conflict.other_change` seen 3× in prechecks |

## Changes

- A conflict found in precheck now sets `TurnController.conflict`, returns `NEXT_PRECHECK_CONFLICT` ("stop now… end your turn"), and `_step_by_step` sends no further step prompts. The change is still handed to the existing final check and kept for review; no work is silently dropped.
- Scene-test cache keys no longer expand a `res://` folder named by a path check (`begins_with("res://tests/")`) or prose; folder expansion now needs a load-like call on that line. Exact file paths, `uid://`, class names and load-built dynamic paths are unchanged.
- The scene-test cache holds 4,000 keys instead of 600.
- The baseline import used to judge an old failure is capped by the check's remaining time (minimum 30 s), instead of always taking the full 600 s emulated import.

## After (measured on the same Yard Day project, read-only)

| Measure | Value |
|---|---|
| Dependencies per selected test | 1,058 average (from 1,567); 1,085 distinct across all 20 |
| `tests/` files common to all 20 | none (from 206) |
| Keys invalidated by editing one unrelated test | 1 (from 20) |
| Baseline import with a 20 s check left | 30 s (from 600 s) |

Wall-clock and token savings on live sessions were **not measured**: that needs real agent runs, which this gate deliberately did not spend. The numbers above are the mechanisms that produced the profile totals.

## Validation

- `pytest tests/test_precheck.py tests/test_turn_runner.py tests/test_scene_tests_baseline.py tests/test_scene_test_budget.py tests/test_scene_test_timeout.py tests/test_submission_checks.py tests/test_submit_for_review.py tests/test_timing.py tests/test_crew.py`: **171 passed** (2 pre-existing `RuntimeWarning`s about an un-awaited `AsyncMock` in `gateway.py`).
- `ruff check` on all changed files: clean. `mypy` on the four changed Python modules: clean.
- Commits: `8f5158c9` (conflict), `db9640ad` (scene tests). Unrelated in-progress replay changes in `joinery/submission.py` and `joinery/turn.py` were left unstaged.

## Failures / limits

- No test failures. The new deadline test first failed because a staging transaction reads "before" from the project itself; the test was corrected to change a staged dependency so a baseline is actually made.
- A conflict stops *later step prompts*; it cannot interrupt tool calls already running in the current prompt. Interrupting those would need the Rule Zero stop path, which stops every agent and is not appropriate here.
- A larger cache writes a bigger JSON file (~0.9 MB at 4,000 keys versus 136 KB at 600); still small, but it is a trade-off.
- No `.gd`/`.tscn` files were changed in this stage, so no Godot visual suite was run.
