# 0098: An explicit reasoning effort beside the mode

Status: accepted (2026-11-29)

## Context

The composer's options picker once had "Model" and "Effort" submenus. A later
sidebar rework (commit 5401a05, with no ADR of its own) removed Effort: "How hard
the model works follows from the mode, so there is no separate effort choice."
`restore()` dropped any saved effort and every prompt went out with
`effort: ""`, so `models.route` always picked the effort from the mode (Fast the
lowest offered, Thorough `high`, Auto the agent's own level or low/high by the
request text).

That left no way to reach a provider's top level. Antigravity CLI (agy 1.5.17)
offers `xhigh` ("Extra") on some Gemini 4 models, Codex and Claude Code have
their own lists, and Thorough stops at `high`. The bridge already accepted an
explicit `Selection.effort`; only the editor withheld it.

## Decision

This supersedes the "no separate effort choice" point above.

- **One generic choice.** After the Model submenu the picker has an Effort
  submenu: Automatic first, then the levels the current model offers, least
  first (`EFFORT_ORDER`). The current model is the chosen one, else the agent's
  default model, the one Automatic routes to. The submenu is hidden when the
  model offers no levels. Names are shared across agents: None, Minimal, Low,
  Medium, High, Extra high (`xhigh`), Max, Ultra. Settings → Agent has an
  Effort row beside Model that mirrors it, as the Model row does.
- **The closed picker still reads as the mode** (and the model when chosen). The
  effort shows in its tooltip and in its "Last reply" line.
- **Automatic is today's routing.** A chosen level overrides the mode's effort.
  The routine to-do step cap (`Selection.effort_cap`, ADR 0094) still applies.
- **Saved per agent**, with the mode and model, in the project's editor
  metadata. A choice saved before this has effort `""` (Automatic) or none, and
  loads as Automatic.
- **An unavailable level never fails a turn.** `route()` used to raise "This
  model does not support the selected reasoning effort." It now falls back to
  Automatic for that turn, the same way an unavailable model does, and the
  bridge says so once per model and level ("Neon doesn't offer Extra high
  effort, so replies use Automatic."). The composer keeps the saved level and
  shows it as "Unavailable: Extra high" until the user chooses again, so a saved
  choice survives the moment before the model list arrives.
- **ACP lists one model's levels at a time.** agy reports `thought_level` for
  its current model only and sends a new list after a model switch. The bridge
  judges the effort by the model the agent actually switched to (the agent's own
  `Execution` after the switch), not by the list it held before.
- **Automatic returns to the agent's own level.** agy keeps the last level set
  for the whole session, so its current value stops being its own choice once
  Joinery sets one. The ACP session remembers each model's level as first seen
  before Joinery set any, and Automatic uses that, so a turn at Extra high does
  not leave the next Automatic turn at Extra high.

## Consequences

- The user can pick Extra high on agy's Gemini 4 Neon and Hydrogen, and any
  level another agent reports for its model.
- A benchmark or `joinery run --effort` pin the model lacks now runs at
  Automatic with a warning instead of stopping.
- The remembered ACP level is a heuristic: a model first seen after Joinery set
  a level falls back to the session's first remembered level when the model
  offers it.
