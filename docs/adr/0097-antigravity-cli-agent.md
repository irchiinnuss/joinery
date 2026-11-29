# 0097: Antigravity CLI as a fifth agent

Status: accepted (2026-11-29)

## Context

Google stopped serving Gemini Code Assist for individuals to Gemini CLI: a
personal Google sign-in now fails with "This client is no longer supported for
Gemini Code Assist for individuals ... migrate to the Antigravity suite". The
same account works in Antigravity CLI (`agy`, checked with 1.5.17). Gemini CLI
still works with an API key, so it stays.

`agy acp` speaks ACP v1, like Gemini CLI and opencode: `initialize` lists the
sign-in methods (oauth-personal, oauth-business, gemini-api-key,
agent-platform), takes images, and can load, resume and list sessions;
`session/new` accepts Joinery's `mcpServers` and reports models, modes and
config options. No `authenticate` call is needed once the user has signed in.

## Decision

Antigravity CLI is agent `antigravity` ("Antigravity CLI"), run as `agy`. It
gets the same `joinery hook` gate as the other four (ADR 0006), the same chat
transport as Gemini CLI and opencode (`bridge/acp_session.py`), and the same
read-only project boundary.

| Fact | Antigravity CLI |
|---|---|
| Config | `.agents/hooks.json` in the workspace (loaded even for an untrusted folder) |
| Pre-tool event | `PreToolUse`, in a named hook: `{"joinery-gate": {"PreToolUse": [{"matcher": "*", "hooks": [...]}]}}` |
| Hook payload | `toolCall: {id, name, args}` beside `hookEventName`, `cwd`, `workspacePaths`; the hook runs from `.agents` with agy's environment |
| MCP naming | `mcp_<server>_<tool>` once a server has loaded; before that `call_mcp_tool {ServerName, ToolName, Arguments}` |
| Shell tool | `run_command {CommandLine, Cwd}` |
| Fetch tool | `read_url_content {Url}`; `search_web {query}` names no URL |
| Verdict | JSON on stdout with exit 0: `{"decision": "allow"}` or `{"decision": "deny", "reason": ...}` |
| Instructions file | `AGENTS.md`, the stub that points at `JOURNEYMAN.md` (ADR 0077) |
| Shell marker | `ANTIGRAVITY_AGENT` in the environment of every command agy runs |

`joinery.hook.canonical_payload` reads both MCP forms as the MCP call they
make, so a server the project did not enable is denied either way and
`call_mcp_tool` without a server is refused. agy adds a `toolSummary` line to
every call's arguments; it is prose about the call, never run, so every check
(the hook, the permission answer, the trail) judges the call without it.

**Verdicts.** agy reads the verdict only from stdout. A non-zero exit, a crash
or a timeout blocks the call too, but with a generic message of its own, so the
reason would be lost: every verdict is a JSON decision with exit 0
(`Agent.hook_output = "decision"`). A broken policy check still exits 2 (and
prints a deny): whatever agy makes of the output, the call is blocked.

**Rule Zero stops.** agy's PreToolUse has no stop field. A Rule Zero hit is a
deny whose reason says it is a stop and names the user's approval; inside a
Joinery chat the hook also calls `policy_stop` on the chat host
(`JOINERY_POLICY_ENDPOINT`), and the host ends the turn, as it does for Codex
and opencode. A stop keeps its approval target when the reason is rewritten
into the agent's tool names.

**generate_image.** agy has an image model built in. Calling it is a Rule Zero
stop with the target `antigravity/generate_image`, which the user can approve
with `joinery approve generation antigravity/generate_image --by <name>`, like a
generative MCP tool (ADR 0095). In a Joinery chat the permission answer still
refuses agy's own tools that are neither reads nor Joinery's registry, so an
approval releases it only where agy runs on its own.

**Launch.** `agy acp --disable-telemetry`, inside the read-only boundary. Never
`--dangerously-skip-permissions`: it turns agy's hooks off, and the gate with
them; `acp_args` refuses it. The boundary now binds the host's `/dev` back with
device access (`--dev-bind /dev /dev`): bwrap's plain `--bind` mounts `/dev`
without it, so `/dev/ptmx` could not be opened and `run_command` failed with
"failed to create PTY". The project stays read-only.

**Gate file.** Joinery writes its own named hook, `joinery-gate`, and keeps every
other named hook in the file, minus any older copy of Joinery's gate. Connecting
checks the file: Joinery's hook must be present, not `"enabled": false`, in a
`PreToolUse` group whose matcher is `"*"`, with this engine's command. Repair
(`joinery connect repair-gate --agent antigravity`) and project setup put it
back; an addon update refreshes the command in a file that is there. The
timeout is 30 seconds (agy reads seconds). The engine repo carries a portable
copy with no machine path, like the other agents' configs.

**Sign-in.** `agy models` exits 0 with the account's models when signed in and
1 with "Please sign in to view available models" when not (1.7 s and 0.5 s here;
signed out was simulated by making the keyring unreachable, never by signing
the user out). It lists models and makes no model call. The method reads
"Saved sign-in": agy keeps the account in the system keyring. agy ignores
`GEMINI_API_KEY` unless its settings choose the `gemini` model provider
(`"modelProvider": "gemini"` in `~/.gemini/antigravity-cli/settings.json`), so
the variable alone is not counted as a sign-in, unlike Gemini CLI. Signing in
happens in the user's own terminal by running `agy`; Joinery never scripts it.
An ACP "Authentication required" error reads as signed out. Every agent's
status probe now runs with stdin closed, so a CLI that asks a question exits
instead of waiting.

**Models.** Over ACP agy reports model ids without an effort suffix
(`gemini-4-neon`, `gemini-4-carbon`, with efforts low to xhigh); `agy models`
prints them with one (`gemini-4-neon-high`). The catalog also names Flash and
Pro models. Picking a model by family name for a quick or thorough turn would
put a Flash model on a quick turn, so for agy (`model_family_hints = False`)
Automatic keeps the model agy offers as its default and varies only the
reasoning effort.

**Effort.** agy sets effort per session with the `thought_level` config option
(Low, Medium, High, and "Extra" for `xhigh`), listed for the current model only.
A config-only probe on 2026-11-29 found Extra high on `gemini-4-neon` and
`gemini-4-hydrogen`; Carbon, Argon, `gemini-3.8-flash`, Claude Opus 5.5 and
Sonnet 5.5 stop at High, and the orchestrators and `gpt-oss-120b-medium` have no
`thought_level` at all. The editor's Effort choice calls `xhigh` "Extra high"
(ADR 0098). agy keeps the level across model switches and lowers it to the new
model's highest when that model lacks it.

**Registry schemas.** Gemini's API refuses a whole request when one tool's enum
holds an empty string ("enum[0]: cannot be empty"). `perf_check`'s `target` and
`grow_level`'s `mode` offered `""` as their default choice, which failed every
agy turn before the model read the prompt. Both now default to `None`, still
accept `""`, and still reach the gateway as `""`; a test keeps every registry
tool free of empty choices.

**Gemini CLI's retired sign-in.** When Gemini CLI fails with Google's "no
longer supported" answer, the connection error says to switch to Antigravity
CLI (or use a Gemini API key), with the Sign in fix, which opens the agent list.

## Checked live

On Linux with agy 1.5.17, signed in with a saved Google sign-in, through
`joinery chat` (the editor's own bridge) in a throwaway project with only
Godot enabled:

- `joinery-registry`'s `discover_tools` was allowed and ran.
- `call_mcp_tool` for `blender` was denied by the gate ("MCP server 'blender' is
  not enabled for this project") and the turn went on.
- `run_command` with `joinery approve generation x --by probe` was denied by
  the gate: approving is the user's own step.

No turn asked for image, audio or 3D generation; `generate_image` is covered
only by tests on payload fixtures.

## Limits

- No stop field: outside a Joinery chat a Rule Zero hit refuses the call and the
  turn goes on. A stop ending a live agy turn was not run; tests cover it.
- `--dangerously-skip-permissions` turns hooks off; a session started with it by
  hand is bounded only by the offline sandbox and the CI asset gate.
- The read budget does not apply to `read_file`/`view_file`: how they read part
  of a file is not verified, and redirecting a read the agent cannot narrow would
  loop.
- Other named hooks in `.agents/hooks.json` are kept; how agy combines several
  hooks' decisions is not verified. agy's global hooks
  (`~/.gemini/config/hooks.json`) are the user's and are never touched.
- Subagent calls (`invoke_subagent`) reach the same hook, so they are judged the
  same way; read-only roles may not start them.
- Not verified live: the argument names of `view_file`, `list_dir`,
  `find_by_name`, `grep_search` and the editing tools beyond `Path`; the
  `read_url_content` argument (both `Url` and `url` are read); whether
  `agy models` succeeds for an API-key setup; whether agy asks permission for
  `generate_image`; which of `AGENTS.md` and `GEMINI.md` agy prefers when a
  project has both (its binary names both).

The real guarantee is unchanged: offline sandbox workers and the CI gates
(ADR 0002, ADR 0006).
