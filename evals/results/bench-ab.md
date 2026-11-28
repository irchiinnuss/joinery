# Whole-session benchmark: ui-text

Before: `13dca80fb83ca0dbf9c968233c682e67002bebbd`. After: working tree. Scripted (no tokens). Agent: codex. 7 run(s) per case.

| case | side | runs | wall time (ms) | traced time (ms) | input tokens | cached tokens | output tokens | tool calls | prechecks | checks | precheck ms | check ms | agent turns |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ui-text | before | 7 | 741.4 | 601 | 1200 | 400 | 150 | 1 | 2 | 1 | 188 | 71 | 1 |
| ui-text | after | 7 | 746 | 591 | 1200 | 400 | 150 | 1 | 2 | 1 | 177 | 78 | 1 |

| case | wall time (ms) Δ | traced time (ms) Δ | input tokens Δ | cached tokens Δ | output tokens Δ | tool calls Δ | prechecks Δ | checks Δ | precheck ms Δ | check ms Δ | agent turns Δ |
|---|---|---|---|---|---|---|---|---|---|---|---|
| ui-text | 4.6 | -10 | 0 | 0 | 0 | 0 | 0 | 0 | -11 | 7 | 0 |

Δ is after minus before; negative means the working tree is cheaper. Tokens are the provider's reported usage (n/a when unreported); in the scripted path they come from the recorded turn.
