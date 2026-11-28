# Yard Day session profile: all fixes

Source: 129 Yard Day changes in `/Users/ninjacornix/yard-day/.joinery/metrics/` (2026-11-15 → 11-25), read with `joinery metrics --last 0 --json`, `--rules`, `--errors`, plus 8,446 raw spans and `.joinery/errors.json`/`joinery-errors.jsonl`. No live agent runs were made: `evals/run.py --suite benchmark` listed 12 cases and ran none (`--live` would spend tokens).

## Before → after, measured

| Measure | Before | After |
|---|---|---|
| Precheck time, 129 changes | 11.24 h (392 spans; round 1 alone 2.49 h) | cache keys no longer expand path checks: 1,567 → 1,058 deps per test; 206 `tests/` files common to all 20 → 0; editing one test invalidates 1 key instead of 20 |
| Longest scene-test / precheck span | 1,099 s / 1,164 s | baseline import capped at 30 s when only 20 s of check time is left (was 600 s) |
| Late conflict | 68 min, 9.99M tokens, 8 prompts / 6 fresh sessions, dropped by `conflict.other_change` seen 3× in prechecks | precheck sets a stop flag; no further step prompts; partial work still goes to the final check and review |
| Tool errors | 120 error tool spans in 2,726 calls; 38 `read_file`, 36 `write_file`, 17 "content or patch, not both" | most schema slips were already fixed by prior commits (only 12 errors after 2026-11-24, mostly expected policy refusals); an identical failed call now gets a "stop repeating it" note on the second try |
| Joinery console errors | 5 groups: `parts_panel.gd` null rows (28 occurrences), `share_tab.gd` bool constructor, corrupt staged preview | selection-event rebuild deferred; JSON string flags accepted; partial PNGs detected, removed and never cached |
| Error auto-fix | 44 debug-task starts, 12 failed, 6 stopped, 3 accepted; undiagnosed turns retried with no new information | no blind retry after a failed diagnosis (the user starts it again); first failure is reported with its reason; worker gets the error's context lines |
| Model labels | 4 labels for the same model: `claude-opus-5-5` (185), `Opus` (15), `opus` (2), `''` (1) | one label: `opus` (201 turns), `''` (1); old traces are grouped the same way when read |
| Yard Day config | no `light_model`; every turn on Opus at main effort | `light_model = "haiku"` in `yard-day/joinery.toml` (left uncommitted in the game repo: the `[agents]` block around it is the user's own uncommitted work) |

## Measured A/B (same project, two commits)

A read-only script ran the pre-change commit (`13dca80f`, in a temporary git worktree) and the current code against the real Yard Day tree. It selected the same 20 SceneTree tests and simulated one test-file edit by overriding `scene_tests.file_hash` for `tests/test_audio_exit.gd` (no files were written).

| Measure | Before | After | Change |
|---|---|---|---|
| Dependencies per selected test | 1,567 | 1,058 | −32% |
| `tests/` files common to all 20 tests | 206 | 0 | none shared |
| Keys invalidated by one test edit | 20 | 1 | −95% |
| Seconds to compute all 20 cache keys | 0.9884 | 0.5077 | −49% |
| Distinct model labels over 129 changes | 4 (`claude-opus-5-5`, `Opus`, `opus`, `''`) | 2 (`opus`, `''`) | one usable family label |

For the failed Yard Day change `69a0380f…`, the first `conflict.other_change` finding was at 01:30:25, after roughly 64 minutes of work. Everything after that finding was one agent turn (**250,075 input tokens, 1,496 output, 115 s**) and repeated prechecks/submit checks. That is the work the new stop rule removes; the conflict could not be known before another change claimed the file.

Live wall-clock and token savings for whole sessions were **not measured**: those need new real agent runs. `evals/run.py --suite benchmark` was run without `--live` (12 cases listed, 0 run) to avoid spending tokens. The cache-key and trace measurements above are the mechanisms behind the profile totals, not a full-session estimate.

## Commits

- `8f5158c9` — conflict ends the remaining to-do steps
- `db9640ad` — scene tests: path checks out of cache keys; bound baseline imports
- `5178e8e5` — stop repeated tool failures; addon tree/preview errors
- `e3960eca`, `6b90c5bb` — model labels canonicalised, including old traces
- `281c37e7` — error fixing: no blind retry, worker sees context

## Validation

- Targeted suites, all green: 171 tests (precheck/turn runner/scene tests/submission/review/crew), 55 (precheck + turn runner), 33 (scene tests + budget + timeout), 38 (console errors + review agents), 74 (metrics/model routing/idle runs), 12 (metrics), 16 (gateway), 32 (review media).
- Godot suites: `run_parts_tests.py` PASS (part pick, workspace parts, character parts); `run_widget_tests.py` share tab ok, no `FAILED` lines from the changed code.
- `ruff check .`: clean. `mypy joinery bridge servers`: clean (337 files).
- Full `pytest -q`: see final validation line below. Reran `joinery metrics` on the same Yard Day traces for the model-label measurement above.

## Follow-ups implemented after the first report

| Item | Commit | Result |
|---|---|---|
| Impact-based test selection | `aa44274d` | the 20 SceneTree tests are chosen by what the change touched; deep test using the changed file now runs instead of an unrelated shallow one |
| Offline harness A/B + CI check | `8df5b22c`, `5df5340a`, `741dc656` | `evals/harness_ab.py --before <commit>` reproduces the A/B without an agent; `harness-profile.yml` fails CI if cache cost regresses; fixture under `evals/fixtures/profile-project` |
| Parallel-task conflict stop | `65edcb89` | a step that finds a conflict stops its queued sibling steps |
| ACP / reviewer model labels | `62cb77a1` | Gemini/opencode and reviewer turns now report a model; all label tests green |
| Preview PNG validity everywhere | `ea2b9f5b` | shared `joinery/png_ok.py` used by review, asset, kit and scene-variant previews |
| Metrics advice + per-step tokens | `77bbcff0` | `joinery metrics --advice` now says on Yard Day: prechecks averaged 103.3 s over 392 runs, `tests.failed` sent changes back 4×, `conflict.other_change` dropped 1 item; step tokens are attributed only when ids match, otherwise reported as unavailable |
| Error-fix batch splitting | `266a7fab` | a failed shared debug turn declines one error and sends the others for individual diagnosis; candidates ordered by recurrence |
| Tool-result budget | `a407ec3e` | `[agents] tool_result_chars` bounds results, with a stable `details(ref=…)` path to the full text |
| Adaptive check budget | `cbf61a76` | learned from recorded precheck times; explicit `[checks] check_seconds` still wins |
| Sidebar check progress + cost | `41fe09aa` | one plain check line with a working Stop link; a separate "About X tokens this turn" line in timing details |

Validation after all follow-ups: 343 targeted Python tests passed; `ruff check .` clean; `mypy` clean on 339 modules including the new eval script. Godot parts and widget suites pass (see above).

## Failures / limits

- Full `pytest -q`: **6 failed, 5,241 passed, 105 skipped** in 26 minutes. Two failures were caused by the new PNG validity check (`test_review_evidence.py` used fake PNG bytes) and were fixed by making the fixtures whole PNGs (`aa44274d`). The other four (`test_blueprints/test_checks.py`, two in `test_feature_translations.py`, `test_project_commands.py::test_reserved_names_match_the_sidebars_commands`) come from the user's uncommitted blueprint/slash-command work: new `/tune`, `/play-tools` and `/keep-replay` commands are not in `RESERVED`, and shipped `.pot` files are stale after blueprint text edits. They were not introduced by these changes and were left untouched.
- Two new tests needed correction before they passed: a baseline-import test initially never made a baseline (a staging transaction reads "before" from the project), and a repeated-tool-error test cleared its own streak before comparing it. Both were fixed in the tests, not by weakening the code.
- The deferred parts-panel rebuild was first applied to the signal emission, which broke `workspace_test.gd`'s synchronous emission contract; it was changed to defer only the rebuild via a `_selecting` flag. Godot's parts tests then passed.
- An undiagnosed console error is no longer auto-retried: it stays in the Errors list for the user to start again. That trades one blind attempt for a clear reason.
- `canonical_model` groups families (`opus`, `sonnet`, `haiku`) and therefore drops the version from old labels; other model names are preserved verbatim. One turn still has no label because neither provider field was recorded at all.
- A conflict stops later step prompts, not tool calls already running in the current prompt; interrupting those would need the Rule Zero stop path, which stops every agent.
- No `.tscn` files changed; `.gd` changes were covered by the Godot suites above.

## Second wave: measured harness improvements

| Item | Commit | Measured result |
|---|---|---|
| Whole-session A/B benchmark | `5f9aa321` | `joinery bench --before <commit> [--live] [--case] [--repeats]`; offline scripted path spends no tokens, live path is opt-in. 7-run offline `ui-text` before/after: wall 741.4 → 746 ms (+4.6 ms, noise), traced 601 → 591 ms (−10 ms), precheck 188 → 177 ms (−11 ms), tokens unchanged (scripted). This tiny case does not exercise the expensive paths; it proves the measurement, not a saving. |
| Cumulative tool-result budget | `136fca5a` | `[agents] turn_result_chars` caps the turn total; compacted methods widened to search/inspect_game/compare_tuning/run_replay; detail refs are content-addressed. 114 targeted tests pass. |
| Test tiers + slow tests | `29accc5f` | changed tests first, opportunistic tests while the measured check budget allows; skips named `paired`/`cap`/`time`; per-test durations recorded and slow runs reported. 66 scene-test suite tests pass. |
| Routing proof | `b82f6650` | `joinery metrics --advice` on Yard Day: "All 396 agent turns ran on the main model, none on light; 0 routine steps and 4 fix turns. A light model is set but never used" — a concrete finding, not a claim. |
| Cost-aware error fixes | `4cea7574` | off-peak scheduling via `idle_hours`, light-model diagnosis for routine errors, one main-model escalation; 108 targeted tests pass. |
| Claim polling, cancellation, digest resume | `1a2929f4` | queued steps recheck claims before work; cancel reaches running workers; stalls resume from a compact digest. 104 targeted tests pass. |
| Turn budget reset | `8a434b1c` | bridge calls `start_turn()` on every new request, so read-only turns reset too; 58 tests pass |
| Results refreshed | `e5f42c4a`, `a30bd569` | `evals/results/harness-ab.md`, `evals/results/bench-ab.md` |

Validation after the second wave: 293 targeted Python tests pass; `ruff check .` clean; `mypy` clean on 339 modules.

Honest measurement caveat: the offline benchmark uses a scripted tiny change and cannot show token savings from routing or tool-result budgets; those need the opt-in `--live` mode with a real provider. The cache A/B on the real Yard Day tree remains the strongest measured result: dependencies 1,567 → 1,058, shared `tests/` files 206 → 0, keys invalidated by one test edit 20 → 1, keying time 1.20 s → 0.62 s.
