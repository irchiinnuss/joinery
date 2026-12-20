# 0104: What recent harness research changes here, and what it does not

Status: accepted (2026-12-20)

## Context

Several 2026 papers measure what an agent harness (the layer between a model and
its tools) does to cost and results, apart from the model. The ones this pass
draws on:

- *Don't Break the Cache* (arXiv 2601.06007) and *Silent and Costly* (arXiv
  2610.34817): prompt caching cuts cost by 41 to 80% when the start of the
  prompt is the same bytes from call to call, and it breaks silently when it is
  not: 108 of 120 catalogued defects raise no error, only the bill. The usual
  causes are a volatile value in the cached part, parts assembled in a different
  order, state that changes between turns rewriting an earlier part, and cache
  tokens counted wrongly.
- *The Scaffold Effect in Coding Agents* (arXiv 2607.22585): the same model in
  different harnesses differs by up to 40 times in tokens per solved task, with
  what each turn adds to the session as the likely cause.
- *Less Context, Better Agents* (arXiv 2606.10209) and *Beyond the Model* (arXiv
  2609.32459): a session that carries everything is slower and no more correct;
  compressing away requirements costs correctness (about 4 to 5 points);
  task-specific helpers help and general ones do not.
- *Towards a Science of Scaling Agent Systems* (arXiv 2512.08296): helpers pay
  for work that splits into independent parts and cost on sequential work;
  what a helper finds has to come back to the agent that asked.
- *Who Guards the Guard?* (arXiv 2612.22175): a hook-based gate is only a gate
  if every ending other than a verdict (a crash, a timeout, malformed input) is
  a refusal. Claude Code, Codex and Gemini CLI all run the tool call when the
  hook times out or exits with anything but 2.
- *Agentic Harness Engineering* (arXiv 2604.25850): gains came from tools,
  middleware and memory; adding prose to the system prompt alone lowered the
  pass rate.

Joinery already did much of this (ADR 0056: fixed instructions, a stable prefix
with a test, one tool list per role, bounded tool results, a gate that exits 2
on its own errors; ADR 0103: a warm process). Reading the code against the
papers found these gaps.

## Decision

1. **Joinery's own editor bookkeeping reaches no agent.** Every turn carried
   the live instance id of every node in the open scene, which only Joinery
   reads to check a live edit's target: about 15,000 characters a turn on a
   300-node scene, kept in the session and added again each turn. The ids, the
   scene's instance id and the request counter (`joinery.compact.EDITOR_ONLY`)
   are left out of every prompt and of `inspect_editor`.
2. **The start of the prompt no longer changes while the files are the same.**
   The scenes open with unsaved edits move from the project map to the turn
   (`TURN_KEYS`): the user typing in the editor, or a scene being reloaded, no
   longer changes the bytes before the turn.
3. **Every provider's session gets the rules, memory and map once.** Claude
   sessions already skipped them when unchanged. Codex and ACP sessions now do
   the same through one record of what the session holds
   (`bridge.provider_process.StableSent`). They go again when the session
   changes, when the project changes them, and when the agent's context shrinks
   (it compacted and may have dropped them). An ACP agent that never reports its
   context still gets them every turn.
4. **A parallel inspection's answer is kept however it ends.** One past 8000
   characters, or still coming at 90 seconds, was discarded whole. It is now
   returned as far as it got, saying where it was cut. Each specialist's turn is
   recorded with the change's other agents, so its tokens are counted.
5. **The gate refuses when it runs out of time.** `joinery hook` gives itself
   25 seconds (`DEADLINE_SECONDS`), under the 30 every agent waits, and at that
   point refuses with the reason and exits 2. A check stuck on input that never
   ends was until now the same as no check.
6. **What a request carries is measured on every push.** `evals/harness_ab.py`
   reports the fixed instructions, the tools offered and their schemas, what a
   turn adds on a 300-node scene, and whether two turns share every byte before
   the turn. The Harness profile workflow fails when a turn grows or the start
   changes between turns.
7. **The cache's hit rate is shown.** A change's token line gives the cached
   input with its share of the input.

Measured by the profile against 1.1.0: a turn on a 300-node scene adds 134
characters where it added 15,330, and two turns share every byte before the turn
where they did not. No agent was run for these numbers; what they save in tokens
on a real chat has not been measured.

## Not changed, and why

- **The helper guidance.** It already says what the research supports: helpers
  for independent parts only, a brief that stands alone, dependent work done by
  the agent itself. More prose in the instructions is the one change the
  evidence argues against.
- **Compaction.** It keeps the open to-do, open errors, the user's answers and
  the last requests, which is the content the papers say must survive.
- **A launcher that fails before the gate loads** (`uv` missing, the process
  killed) still ends with a status the agents read as "go on". Closing that
  needs the hook command itself wrapped in the shell, which changes the gate
  file of every existing project (each would need repairing before it
  connects) and rests on how each agent runs its hook command, which is not
  verified for Antigravity CLI. Left for a decision of its own.
- **Choosing a model per request** restarts the warm Claude process when the
  model changes. Whether that costs more than the cheaper model saves depends
  on the chat and was not measured.
- **Tool descriptions.** The lead's 40 tools come to about 64,000 characters.
  Claude Code loads most of them on demand; Codex and ACP agents get them
  whole. Structured tools are what the research credits most, so they are
  measured now and not trimmed blind.
- **Cache writes** are still counted with the input and not on their own; that
  needs a field in the usage event every client reads.

## Consequences

- An agent no longer sees node instance ids or the request counter. Nothing an
  agent could do used them: a live edit names a node by its path, and Joinery
  checks the id itself.
- A Codex or ACP session whose agent compacts without its context shrinking by
  a tenth keeps the note "unchanged since the last turn" in place of the map.
  The fixed instructions (Codex's developer instructions, the ACP agents'
  re-sent block) do not depend on this.
- A gate that needs more than 25 seconds now refuses calls it used to let
  through by timing out. A healthy check takes about 0.15 seconds.
