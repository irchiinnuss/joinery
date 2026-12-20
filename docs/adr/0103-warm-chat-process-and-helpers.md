# 0103: A warm Claude process per chat, and helpers for independent work

Status: accepted (2026-12-13)

## Context

A trivial follow-up in a Journeyman chat took about 2 s of overhead before the
model answered, against well under 1 s for the same prompt sent to a running
`claude` session. Profiling a Yard Day copy found where it went:

- Every turn started a new `claude -p --resume` process: start-up, MCP proxy
  connect and a reread of the session transcript (19 MB for a long chat, about
  0.5 to 1 s on its own).
- The project map walked the whole tree twice per turn (once for the stable
  instructions, once for the turn text), about 0.3 s each, over 1 s under load.
- Turn text for Codex and ACP agents was built on the event loop, holding up
  every other chat on the same host.

Users also asked for the agent to split independent work across helpers, which
0094 point 4 had ruled out ("No Agent tool for a writing Claude session").

## Decision

1. **One warm Claude process per chat.** The Claude session runs with
   `--input-format stream-json` and writes one user message per turn to stdin.
   The process stays up between turns while its launch (arguments, environment,
   session id) is unchanged; a change of model or effort, a new chat, a cancel,
   or ten idle minutes (`WARM_SECONDS`) ends it, and the next turn resumes the
   session in a new process. The result's cumulative `total_cost_usd` is turned
   into a per-turn share so usage still adds up per turn. Background tasks stay
   off (`CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`) so a turn ends when its result
   arrives.
2. **Turn text built once, off the event loop.** The stable instructions are
   computed once per turn and reused for the turn text; Codex and ACP turn text
   is built in a worker thread. The project map walks the tree with `os.walk`
   (same files, same digest, about 7x faster).
3. **Helpers (supersedes 0094 point 4).** A writing Claude session is offered the
   `Agent` tool. Helpers run inside the same process, so every call they make
   reaches the same `joinery hook` gate, with the helper's `agent_id` in the
   payload; nothing about the gate changes. The shared instructions tell every
   agent to start one helper per independent part when the user asks for helpers
   or a request clearly splits, with a self-contained brief and no shared files.
   Helpers show in the trail and on the Whiteboard as `helper` work with their
   calls nested under them. Codex's `spawn_agent` items map to the same trail
   lines. opencode's `task` tool and Gemini CLI are covered by the instructions
   only; their permission answers are unchanged.

## Consequences

- A trivial follow-up's overhead fell from about 2 s to about 0.7 s on the same
  machine; a turn that changes effort (a thorough first turn, then auto) still
  pays one relaunch.
- A crashed or killed warm process costs one relaunch on the next turn; a turn
  that ends without a result stops the process rather than reusing it.
- The hook still costs about 0.15 s per tool call (interpreter start and
  imports); a resident hook process was not attempted.
