"""Supported coding agents and how each one is wired to Joinery's policy gate.

Joinery is agent-agnostic. The provenance gate (Rule Zero) must hold whichever
agent a user runs, so every supported agent gets the *same* `joinery hook`
command, wired through that agent's own hook mechanism. The agents disagree on
three things this module pins down:

1. where hook config lives and in what format,
2. the name of the "before a tool runs" event and how tool names are spelled,
3. how the hook learns the project directory.

One policy brain (`joinery.hook`), five mouths (`.claude`, `.codex`, `.gemini`,
opencode plugin, `.agents`). The gate is defense-in-depth per agent; the real guarantee is
the offline sandbox worker plus the CI asset/deps gates, which no agent can
bypass. See docs/adr/0006-agent-agnostic-enforcement.md.
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from typing import Literal

from pydantic import BaseModel, ConfigDict

# How an agent spells an MCP tool call in its PreToolUse payload.
#   "dunder"  -> mcp__<server>__<tool>   (Claude Code, Codex)
#   "single"  -> mcp_<server>_<tool>     (Gemini CLI)
#   "fields"  -> tool name + separate server field (opencode plugin)
#   "call"    -> mcp_<server>_<tool> once the server has loaded, and before that
#                its own call_mcp_tool {ServerName, ToolName, Arguments}
#                (Antigravity CLI). joinery.hook.canonical_payload reads both as
#                the MCP call they make.
McpNaming = Literal["dunder", "single", "fields", "call"]

# Where a hook command reads the project directory from, in priority order.
#   env var name is tried first, then the stdin "cwd" field, then git root, ROOT.
ProjectDirEnv = Literal["CLAUDE_PROJECT_DIR", "CODEX_PROJECT_DIR", ""]

# How an agent can be told to halt the whole turn from a pre-tool hook.
#   "json" -> exit 0 with a JSON decision carrying `continue: false`. Verified
#             for Claude Code and Gemini CLI. The same payload also carries a
#             deny decision, so if `continue` is ignored the call is still
#             refused: it cannot fail open.
#   "exit"  -> no verified JSON stop path: the call is refused (exit 2, or a JSON
#             deny where HookOutput is "decision") and the refusal says loudly that
#             Rule Zero was hit. Inside a Joinery chat the hook also tells the chat
#             host, which ends the turn (policy_stop).
StopMode = Literal["json", "exit"]

# How a refusal reaches the agent from its pre-tool hook.
#   "exit"     -> exit 2 with the reason on stderr (a json-stop agent's Rule Zero stop
#                 is the StopMode "json" payload instead); an allowed call exits 0
#                 with nothing on stdout.
#   "decision" -> every verdict is a JSON object on stdout with exit 0:
#                 `{"decision": "allow"}`, or `{"decision": "deny", "reason": ...}`.
#                 Antigravity CLI reads only that, and blocks a non-zero exit with
#                 a generic message of its own, so the reason would be lost.
HookOutput = Literal["exit", "decision"]

# How the gate lets a read-only project search through the agent's own permission
# step, when the session can't show permission prompts (``joinery.hook``).
#   "json" -> exit 0 with ``permissionDecision: "allow"`` (Claude Code's PreToolUse).
#   "none" -> nothing to say: the agent's own sandbox or Joinery's permission answer
#             (bridge.acp_session) already lets reads run; exit 0 is enough.
AllowMode = Literal["json", "none"]


class Agent(BaseModel):
    """One coding agent and the facts needed to enforce the gate inside it."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    id: str
    name: str
    # The command that runs this agent, when it isn't the id ("agy").
    executable: str = ""
    # Config file, relative to the project root, that carries the hook wiring.
    config_path: str
    config_format: Literal["json", "toml", "js"]
    # The "about to call a tool" lifecycle event this agent fires.
    pre_tool_event: str
    mcp_naming: McpNaming
    # What this agent calls its shell tool; normalised to "Bash" internally.
    shell_tool: str
    # Its web-fetch tool, if any; normalised to "WebFetch". Empty = none to gate.
    fetch_tool: str
    project_dir_env: ProjectDirEnv
    # How to halt the whole turn on a Rule Zero violation.
    stop_mode: StopMode
    # How a refusal (and, for "decision", an allowed call) is written.
    hook_output: HookOutput = "exit"
    # True when a blocking PreToolUse hook is available and reliable enough to
    # be the project's gate. False means Joinery must refuse to rely on it
    # (fail-closed) and say why.
    blocking_hook: bool
    # Honest, documented limits of this agent's gate. Shown to the user.
    gate_limits: tuple[str, ...] = ()
    # The instructions file this agent reads from the project root on its own
    # (Claude Code: CLAUDE.md; Codex, opencode and Antigravity CLI: AGENTS.md;
    # Gemini CLI: GEMINI.md). Joinery writes a stub there pointing at JOURNEYMAN.md
    # (ADR 0077).
    memory_file: str = "AGENTS.md"
    # How a judged read-only shell search is let through (see AllowMode).
    allow_mode: AllowMode = "none"
    # Variables this agent sets in the shell its commands run in, so a Joinery
    # command can tell it was run by the agent rather than typed by the user.
    shell_env: tuple[str, ...] = ()
    # Whether Joinery may pick this agent's model by family name for a quick or a
    # thorough turn (bridge.models.route). False keeps the model the agent offers
    # as its default and varies only the reasoning effort.
    model_family_hints: bool = True

    @property
    def program(self) -> str:
        """The command to look up on PATH and run."""
        return self.executable or self.id


CLAUDE = Agent(
    id="claude",
    name="Claude Code",
    config_path=".claude/settings.json",
    config_format="json",
    pre_tool_event="PreToolUse",
    mcp_naming="dunder",
    shell_tool="Bash",
    fetch_tool="WebFetch",
    project_dir_env="CLAUDE_PROJECT_DIR",
    stop_mode="json",
    blocking_hook=True,
    memory_file="CLAUDE.md",
    allow_mode="json",
    shell_env=("CLAUDECODE",),
    gate_limits=(
        "The hook is a guard rail, not a sandbox: offline workers are the real boundary.",
    ),
)

CODEX = Agent(
    id="codex",
    name="Codex CLI",
    config_path=".codex/hooks.json",
    config_format="json",
    pre_tool_event="PreToolUse",
    mcp_naming="dunder",
    shell_tool="Bash",
    fetch_tool="",  # WebSearch is a hosted tool; see note on the gate limit.
    project_dir_env="",  # No guaranteed env var; hooks run in the session cwd.
    stop_mode="exit",
    blocking_hook=True,
    shell_env=("CODEX_SANDBOX", "CODEX_SANDBOX_NETWORK_DISABLED", "CODEX_THREAD_ID"),
    gate_limits=(
        (
            "Hosted WebSearch does not reach a PreToolUse hook. It stays allowed: "
            "it reads the web, it does not create assets, and the host denylist "
            "and offline sandbox still bound it. Rule Zero gates asset tools, not "
            "reading."
        ),
        (
            "A PreToolUse hook timeout (not an error) could let a tool run; the hook "
            "is pure-Python and fast, and fails closed on any exception."
        ),
    ),
)

GEMINI = Agent(
    id="gemini",
    name="Gemini CLI",
    config_path=".gemini/settings.json",
    config_format="json",
    pre_tool_event="BeforeTool",
    mcp_naming="single",
    shell_tool="run_shell_command",
    fetch_tool="web_fetch",
    project_dir_env="",  # Uses the stdin "cwd" field.
    stop_mode="json",
    blocking_hook=True,
    memory_file="GEMINI.md",
    shell_env=("GEMINI_CLI",),
    gate_limits=(
        (
            "A Rule Zero hit stops the turn via `continue: false`; an ordinary "
            "'not enabled here' refusal blocks just that call and the turn goes on."
        ),
    ),
)

OPENCODE = Agent(
    id="opencode",
    name="opencode",
    config_path=".opencode/plugin/joinery-gate.js",
    config_format="js",
    pre_tool_event="tool.execute.before",
    mcp_naming="fields",
    shell_tool="bash",
    fetch_tool="webfetch",
    project_dir_env="",  # The plugin passes directory in its payload.
    stop_mode="exit",
    blocking_hook=True,
    shell_env=("OPENCODE",),
    gate_limits=(
        (
            "tool.execute.before does not intercept subagent tool calls (issue "
            "#5894). Nothing is disabled to compensate; those calls are covered "
            "by the offline sandbox and the CI asset gate."
        ),
    ),
)

ANTIGRAVITY = Agent(
    id="antigravity",
    name="Antigravity CLI",
    executable="agy",
    config_path=".agents/hooks.json",
    config_format="json",
    pre_tool_event="PreToolUse",
    mcp_naming="call",
    shell_tool="run_command",
    fetch_tool="read_url_content",
    project_dir_env="",  # Uses the stdin "cwd" field.
    stop_mode="exit",
    hook_output="decision",
    blocking_hook=True,
    memory_file="AGENTS.md",
    shell_env=("ANTIGRAVITY_AGENT",),
    model_family_hints=False,
    gate_limits=(
        (
            "Its PreToolUse hook has no stop field: a Rule Zero hit is refused as a "
            "deny that says so. Inside a Joinery chat the hook also ends the turn "
            "(policy_stop); in Antigravity CLI on its own the turn goes on."
        ),
        (
            "--dangerously-skip-permissions turns its hooks off. Joinery never "
            "passes it; a session started with it by hand is bounded only by the "
            "offline sandbox and the CI asset gate."
        ),
        (
            "search_web stays allowed: it reads the web and creates no asset. "
            "read_url_content is judged by the host denylist like any fetch."
        ),
        (
            "The read budget doesn't apply to its read_file and view_file: how they "
            "read part of a file isn't verified, so a big read is not redirected."
        ),
        (
            "The project's .agents/hooks.json may hold other named hooks. Joinery "
            "keeps them and checks its own is there and on; how the agent combines "
            "several hooks' decisions isn't verified."
        ),
    ),
)

AGENTS: tuple[Agent, ...] = (CLAUDE, CODEX, GEMINI, OPENCODE, ANTIGRAVITY)
_BY_ID = {a.id: a for a in AGENTS}


def get(agent_id: str) -> Agent:
    try:
        return _BY_ID[agent_id]
    except KeyError:
        raise KeyError(f"unknown agent: {agent_id!r}") from None


def display_name(agent_id: str) -> str:
    """The agent's name as the user knows it ("Claude Code"); the id when unknown."""
    agent = _BY_ID.get(agent_id)
    return agent.name if agent is not None else agent_id


def all_agents() -> tuple[Agent, ...]:
    return AGENTS


#: Set by Joinery in every agent process it starts, and read by `joinery hook`:
#: the agent's role (joinery.roles.ROLE_ENV) and its stage (stage_access.STAGE_ENV).
#: Named here, not imported, so this module stays free of the policy modules.
JOINERY_AGENT_ENV = ("JOINERY_AGENT_ROLE", "JOINERY_STAGE")


def running_agent(env: Mapping[str, str] | None = None) -> str:
    """The agent this process runs under ("claude", "joinery"), or "" for the user.

    The same signals the hook goes by: the role and stage Joinery gives every agent
    it starts ("joinery"), and the variables each supported agent sets in its own
    shell (``Agent.shell_env``). One shared check, so every agent is covered alike.
    """
    env = os.environ if env is None else env
    if any(env.get(name) for name in JOINERY_AGENT_ENV):
        return "joinery"
    for agent in AGENTS:
        if any(env.get(name) for name in agent.shell_env):
            return agent.id
    return ""
