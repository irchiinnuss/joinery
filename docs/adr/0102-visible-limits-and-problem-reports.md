# 0102: Agents see their limits and can report a broken environment

Status: accepted

## Context

Harness structure that helped older models can hold newer ones back. Two
patterns from that guidance apply to Joinery's harness:

- **Hidden limits.** An agent plans better when it can see the limits it works
  under. A limit it can't see cuts work off partway through; one it can see, sized
  to the work, lets it finish. Two of Joinery's limits were hidden: the reviewer's
  time box (`[agents] reviewer_seconds`, 90 s by default; on a timeout the change
  opens without the reviewer's notes) and `joinery run --max-time`, which stops the
  whole run.
- **No way to say "this is broken".** Unattended runs (`joinery run`, idle runs,
  the benchmark) have nobody to ask. An agent that meets a missing file, a tool
  that fails without saying why, or a check that can't run has two options: work
  around it or give up. Neither tells the people who run Joinery that something
  needs fixing.

Most of the harness already fits current models. The prompts use no capitalised
emphasis, delegation is conditional (`TASK_GUIDE`), and the reviewer runs once
per submitted change against the request, not after every step.

## Decision

1. The reviewer's turn says how many seconds it has and that, once they are up,
   the change opens without its notes. The number goes in the turn part of the
   prompt, not the fixed rules, so the cached prefix stays the same.
2. `joinery run --max-time S` sends `time_budget_s` with the first message. The
   host puts one line ahead of the request (`TIME_BUDGET_NOTE`): how many seconds
   the run has, and that Joinery keeps the agent's work for review when they run
   out. The line is left out of the chat record.
3. A new joinery-registry tool, `report_problem(what, where?)`, is open to every
   role. It changes nothing in the project. Each report is appended to
   `.joinery/problems/problems.jsonl`, a folder that ignores itself for git and
   Godot; reading the file groups repeats of the same problem
   into one entry with a count. The tool gives the same reply every time:
   recorded, and nobody will answer during the run. `joinery run` prints the
   problems reported during its run to stderr and includes them in `--json` as
   `problems`. The tool description tells the agent never to include a secret
   value or a file's contents. Like every registry tool, it reaches every agent
   through the shared gateway.

## Left as it is, to measure first

These are values set by measurement, not guards to remove. Each needs an eval on
the current models before it changes:

- `MAX_SUBMITS = 3`, `MAX_REVIEW_ROUNDS = 2`, `MAX_CHECK_ROUNDS = 1`: track how
  many runs end on a cap.
- `COMPACT_AT = 0.8`: session rotation with a summary. Track rotations per task
  and cost per completed task.
- The effort cap on routine steps (`routing.step_effort_cap`, ADR 0090): compare
  cost per completed task at each level.
- `ECONOMY_GUIDE`'s batching reminder: track the share of turns with several
  calls.
- `precheck` before submit and `preview_asset` before submit: these let the agent
  check its work without spending a submit attempt, and let it see the asset it
  made. They stay while weaker agents are supported; re-test them per agent.

## Consequences

- An unattended run can now surface a broken project or a broken tool, instead
  of an agent silently working around it.
- The reviewer can scope its reading to the time it has. A run under `--max-time`
  can plan to submit before the limit.
- `.joinery/problems/problems.jsonl` grows by one line per report and nothing
  trims it. The folder carries its own `.gitignore` and `.gdignore`, so the
  reports stay local.
