# Whole-session benchmark: ui-text

Before: `13dca80fb83ca0dbf9c968233c682e67002bebbd`. After: working tree. Scripted (no tokens). Agent: codex. 1 run(s) per case.

| case | side | runs | wall time (ms) | traced time (ms) | input tokens | cached tokens | output tokens | tool calls | prechecks | checks | precheck ms | check ms | agent turns |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ui-text | before | 1 | 718.3 | 587 | 1200 | 400 | 150 | 1 | 2 | 1 | 160 | 64 | 1 |
| ui-text | after | 1 | 674 | 544 | 1200 | 400 | 150 | 1 | 2 | 1 | 160 | 61 | 1 |

| case | wall time (ms) Δ | traced time (ms) Δ | input tokens Δ | cached tokens Δ | output tokens Δ | tool calls Δ | prechecks Δ | checks Δ | precheck ms Δ | check ms Δ | agent turns Δ |
|---|---|---|---|---|---|---|---|---|---|---|---|
| ui-text | -44.3 | -43 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | -3 | 0 |

Δ is after minus before; negative means the working tree is cheaper. Tokens are the provider's reported usage (n/a when unreported); in the scripted path they come from the recorded turn.
