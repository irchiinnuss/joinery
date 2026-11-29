# Visual-quality fixes

## Scope

Fixed the issues from `out/visual-review-2026-11-28/evaluation-joinery-ui.md`: Tune gameplay layout and numeric fields, Review status/hierarchy/accessibility, parallel-task review controls, replay-context lifecycle, compact Settings, Details normalization/layout, wizard consequences/errors/step count, and stale documentation.

## Checks

- Focused Godot widget suites: all passed.
  - `gameplay_tuning_test.gd`
  - `review_glance_test.gd`
  - `review_panel_test.gd`
  - `review_clip_test.gd`
  - `review_flow_test.gd`
  - `review_tab_test.gd`
  - `review_stacked_test.gd`
  - `remote_setting_test.gd`
  - `responsive_assistant_test.gd`
  - `parallel_tasks_test.gd`
  - `composer_recall_test.gd`
  - `composer_stays_test.gd`
  - `chat_activity_test.gd`
  - `chat_images_test.gd`
  - `chat_turns_test.gd`
  - `chatup_test.gd`
  - `ui_theme_test.gd`
  - `sidebar_margins_test.gd`
  - `review_replay_trace_test.gd`
- Python: `178 passed` across `tests/test_fork_patches.py`, `tests/test_ui_tokens.py`, and `tests/test_submit_for_review.py`; two existing async-mock warnings.
- GDScript lint: passed for all changed addon/test files in the fix set. `journeyman_dock.gd` retains its pre-existing `max-file-lines` violation and was not rewritten for this UI fix.
- Ruff and mypy: passed for `tests/godot/run_visual_suite.py` and `tests/test_fork_patches.py`.
- `git diff --check`: passed.
- Visual matrix: 866 screenshots, zero clipped/contrast/overflow/target findings.
- Final editor recapture: 166 screenshots, zero UI-CHECK findings.
- The editor harnesses still fail their completion marker after all captures because of existing screen-button/Files-layout assertions and a missing imported `door.blend`; the new Tune gameplay, Play & Test and replay-checkpoint captures are present and checked.

## Known limits

- The C++ wizard changes are in the patch series but the prebuilt custom editor has not been rebuilt.
- The real separate-game-window launch for main and task Play preview was not exercised end to end; task routing is covered with a fake service.
- VoiceOver/screen-reader behavior was not tested.
- A broader `tests/test_turn_runner.py` run has 24 existing `FakeRPC.start_turn` failures from the current uncommitted bridge work; they are unrelated to this fix set.
- No commit was made because the working tree already contains substantial user changes.
