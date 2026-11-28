# Harness A/B, no agent tokens

Before: `13dca80f`. After: `working tree`. Project: `/Users/ninjacornix/yard-day`.

| Measure | Before | After |
| --- | ---: | ---: |
| SceneTree tests selected | 20 | 20 |
| Dependencies per test | 1567.0 | 1058.0 |
| `tests/` files shared by every test | 206 | 0 |
| Keys invalidated by one test edit | 20 | 1 |
| Seconds to key the selected tests | 1.2029 | 0.6154 |
Model labels (before): `` ×1, `Opus` ×15, `claude-opus-5-5` ×185, `opus` ×2.
Model labels (after): `` ×1, `opus` ×201.

Measured against the same read-only project tree; no agent ran.
