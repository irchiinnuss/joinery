"""Write each supported agent's hook config so the Joinery gate fires in it.

Every file produced here runs the same command, `joinery hook`, through the
agent's own hook mechanism. `project.py` calls `write_agent_wiring` for all
agents when scaffolding a project; the repo itself carries the same files for
whichever agents work on the engine. Fail-closed: an agent whose blocking hook
Joinery cannot rely on is not wired silently (see `unwireable`).

Two directories matter and are not the same:

* the *engine* dir, where `joinery` is installed — passed to `uv run --project`
  so the command resolves. It is baked in per install.
* the *project* dir, whose `joinery.toml` lists the enabled tools — the hook
  resolves this itself at call time (agent env var, stdin cwd, then git root),
  so nothing here has to hard-code it.

For the engine repo's own config, the engine dir is written portably as the
agent's project-dir variable where one exists, so the committed files work on
any clone. Scaffolded game projects point at the concrete engine install.
"""

from __future__ import annotations

import base64
import json
import os
import re
import shlex
from pathlib import Path

from joinery.agents import Agent, all_agents
from joinery.catalog import ROOT
from joinery.platform_support import hook_command

# The command every agent runs. `uv run --project <engine>` keeps it on
# Joinery's pinned env. `{engine}` is an explicit engine dir; the empty string
# drops `--project` so uv discovers the env from the working directory (used for
# the engine repo's own config under agents that run hooks in the repo cwd).
# `--agent <id>` tells the hook how to signal a Rule Zero stop in that agent.
_HOOK_HEAD = ["run", "--frozen", "--quiet"]
_HOOK_FOOT = ["joinery", "hook"]
_MATCHER_CLAUDE = "mcp__.*|Bash|WebFetch"
_MATCHER_CODEX = "mcp__.*|Bash"
#: Gemini's own file tools too: in a Joinery session the hook keeps them out of
#: other staged changes' folders (joinery.stage_access).
_MATCHER_GEMINI = (
    "mcp_.*|run_shell_command|web_fetch|read_file|read_many_files|glob|grep|"
    "search_file_content|list_directory|write_file|replace"
)
_TELEMETRY_OFF = {"DISABLE_TELEMETRY": "1", "DISABLE_ERROR_REPORTING": "1"}
#: The name Joinery's hook goes by where an agent names its hooks (Gemini CLI's
#: hook entry, Antigravity CLI's top-level key in .agents/hooks.json).
GATE_NAME = "joinery-gate"
#: Antigravity CLI's matcher for every tool: its file, web and image tools reach the
#: hook too, so a staged change's folders and Rule Zero hold for all of them.
_MATCHER_ANTIGRAVITY = "*"


def _args(engine: str, agent_id: str = "") -> list[str]:
    project = ["--project", engine] if engine else []
    agent = ["--agent", agent_id] if agent_id else []
    return [*_HOOK_HEAD, *project, *_HOOK_FOOT, *agent]


def _on_windows() -> bool:
    return os.name == "nt"


def _command_str(engine: str, agent_id: str = "") -> str:
    if _on_windows():
        return hook_command(["uv", *_args(engine, agent_id)])
    return " ".join(
        '"${CLAUDE_PROJECT_DIR}"'
        if part == "${CLAUDE_PROJECT_DIR}"
        else shlex.quote(part)
        for part in ["uv", *_args(engine, agent_id)]
    )


def unwireable(agents: tuple[Agent, ...] = all_agents()) -> list[str]:
    """Agents Joinery refuses to rely on because they have no blocking gate."""
    return [a.id for a in agents if not a.blocking_hook]


def _claude_settings(engine: str) -> dict[str, object]:
    hook = {
        "type": "command",
        "command": _command_str(engine, "claude"),
        "timeout": 30,
    }
    return {
        "enableAllProjectMcpServers": False,
        "env": _TELEMETRY_OFF,
        "hooks": {"PreToolUse": [{"matcher": _MATCHER_CLAUDE, "hooks": [hook]}]},
    }


def _codex_hooks(engine: str) -> dict[str, object]:
    # Codex runs hooks in the session cwd and has no guaranteed project-dir env,
    # so the command resolves the dir itself (git root). Errors fail-closed in
    # the hook; Codex itself does not block on hook error, a documented limit.
    hook = {
        "type": "command",
        "command": _command_str(engine, "codex"),
        "timeout": 30,
        "statusMessage": "Joinery policy check",
    }
    return {
        "description": "Joinery creation-only gate (Rule Zero).",
        "hooks": {"PreToolUse": [{"matcher": _MATCHER_CODEX, "hooks": [hook]}]},
    }


def _gemini_settings(engine: str) -> dict[str, object]:
    # Gemini fires BeforeTool, names MCP tools mcp_<server>_<tool>, and provides
    # cwd on stdin; the hook reads all three. Timeout is milliseconds here.
    hook = {
        "type": "command",
        "command": _command_str(engine, "gemini"),
        "name": GATE_NAME,
        "timeout": 30000,
        "description": "Joinery creation-only gate (Rule Zero).",
    }
    return {
        "telemetry": {"enabled": False},
        "hooks": {"BeforeTool": [{"matcher": _MATCHER_GEMINI, "hooks": [hook]}]},
    }


def _antigravity_hooks(engine: str) -> dict[str, object]:
    # Antigravity CLI reads <workspace>/.agents/hooks.json: named hooks, each with
    # its events. It runs the command from the .agents folder with the session's
    # env, sends cwd on stdin, and takes the verdict as a JSON decision on stdout
    # (HookOutput "decision"). Timeout is seconds here.
    hook = {
        "type": "command",
        "command": _command_str(engine, "antigravity"),
        "timeout": 30,
    }
    return {
        GATE_NAME: {
            "PreToolUse": [{"matcher": _MATCHER_ANTIGRAVITY, "hooks": [hook]}]
        }
    }


def antigravity_gate(text: str, command: str) -> bool:
    """Whether ``text`` (an .agents/hooks.json) runs ``command`` before every tool:
    a hook that isn't switched off (``"enabled": false``), in a PreToolUse group whose
    matcher takes every tool. Anything else, or text that isn't JSON, is no gate."""
    try:
        data = json.loads(text)
    except ValueError:
        return False
    if not isinstance(data, dict):
        return False
    for entry in data.values():
        if not isinstance(entry, dict) or entry.get("enabled") is False:
            continue
        groups = entry.get("PreToolUse")
        for group in groups if isinstance(groups, list) else []:
            if not isinstance(group, dict):
                continue
            if group.get("matcher") != _MATCHER_ANTIGRAVITY:
                continue
            hooks = group.get("hooks")
            for hook in hooks if isinstance(hooks, list) else []:
                if (
                    isinstance(hook, dict)
                    and hook.get("enabled") is not False
                    and hook.get("type") == "command"
                    and hook.get("command") == command
                ):
                    return True
    return False


def hook_groups(agent: Agent, data: object) -> list[dict[str, object]]:
    """The hook groups ``agent``'s parsed config holds for its pre-tool event: under
    "hooks" (Claude Code, Codex, Gemini CLI) or under each named hook (Antigravity
    CLI). The dicts are the config's own, so a caller may change them in place."""
    if not isinstance(data, dict):
        return []
    if agent.id == "antigravity":
        lists = [
            entry.get(agent.pre_tool_event)
            for entry in data.values()
            if isinstance(entry, dict)
        ]
    else:
        hooks = data.get("hooks")
        lists = [hooks.get(agent.pre_tool_event)] if isinstance(hooks, dict) else []
    return [
        group
        for groups in lists
        if isinstance(groups, list)
        for group in groups
        if isinstance(group, dict)
    ]


def _opencode_plugin(engine: str) -> str:
    # opencode hooks are an in-process JS plugin: tool.execute.before runs the
    # same `joinery hook`, feeding it a canonical payload, and throws to block.
    # Nothing is disabled to compensate for the subagent gap (#5894); the
    # sandbox and the CI asset gate cover that path.
    cmd = json.dumps(["uv", *_args(engine, "opencode")])
    return (
        "// Generated by Joinery. Enforces the creation-only gate (Rule Zero).\n"
        "// Runs `joinery hook` before every tool call and blocks on a non-zero exit.\n"
        "import { spawnSync } from 'node:child_process'\n\n"
        "export const JoineryGate = async () => ({\n"
        "  'tool.execute.before': async (input, output) => {\n"
        "    const payload = JSON.stringify({\n"
        "      tool: input.tool,\n"
        "      server: input.server ?? '',\n"
        "      args: output?.args ?? {},\n"
        "      directory: input.directory ?? process.cwd(),\n"
        "    })\n"
        f"    const argv = {cmd}\n"
        "    const res = spawnSync(argv[0], argv.slice(1), { input: payload, encoding: 'utf8' })\n"
        "    if (res.status !== 0) {\n"
        "      throw new Error(res.stderr?.trim() || 'Blocked by Joinery policy')\n"
        "    }\n"
        "  },\n"
        "})\n"
    )


# No tool is disabled or removed anywhere in these configs. Every tool stays
# callable and is judged per call by the hook, which stops the turn on a Rule
# Zero violation and denies a single call when something is merely not enabled.


def _content(agent: Agent, engine: str) -> str:
    if agent.id == "claude":
        return json.dumps(_claude_settings(engine), indent=2) + "\n"
    if agent.id == "codex":
        return json.dumps(_codex_hooks(engine), indent=2) + "\n"
    if agent.id == "gemini":
        return json.dumps(_gemini_settings(engine), indent=2) + "\n"
    if agent.id == "opencode":
        return _opencode_plugin(engine)
    if agent.id == "antigravity":
        return json.dumps(_antigravity_hooks(engine), indent=2) + "\n"
    raise KeyError(f"no wiring for agent {agent.id!r}")


#: A hook command that runs Joinery's gate, whichever engine dir it names. The
#: comma form is the PowerShell argument list a Windows command decodes to.
_JOINERY_HOOK = re.compile(r"(?:^|[\s\"'/,])joinery[\"']?,? [\"']?hook(?:[\"'\s,]|$)")
#: A PowerShell `-EncodedCommand` payload: base64 of UTF-16LE script text.
_ENCODED = re.compile(r"(-EncodedCommand )([A-Za-z0-9+/]+={0,2})")


def decoded(text: str) -> str:
    """``text`` with every PowerShell ``-EncodedCommand`` payload written out as the
    script it runs, so a Windows hook command reads like the POSIX one does. Text
    without one, or with a payload that does not decode, is returned unchanged."""

    def plain(found: re.Match[str]) -> str:
        try:
            script = base64.b64decode(found.group(2), validate=True)
            return found.group(1) + script.decode("utf-16-le")
        except ValueError:  # binascii.Error and UnicodeDecodeError both are.
            return found.group(0)

    return _ENCODED.sub(plain, text)


def runs_gate_for(command: str, agent_id: str) -> bool:
    """True when ``command`` runs Joinery's gate as ``agent_id``, in either the POSIX
    form or the encoded PowerShell form written on Windows."""
    if ("joinery hook --agent " + agent_id) in command:
        return True
    return f"'joinery', 'hook', '--agent', '{agent_id}'" in decoded(command)


def _is_joinery_hook(hook: object) -> bool:
    if not isinstance(hook, dict):
        return False
    command = hook.get("command")
    return hook.get("name") == GATE_NAME or (
        isinstance(command, str) and _JOINERY_HOOK.search(decoded(command)) is not None
    )


def _merge_hooks(existing: object, ours: list[object]) -> list[object]:
    """``existing`` hook groups without Joinery's own hooks (a group left empty goes),
    then Joinery's groups. Every other group and hook stays as it was."""
    kept: list[object] = []
    for group in existing if isinstance(existing, list) else []:
        if not isinstance(group, dict) or not isinstance(group.get("hooks"), list):
            kept.append(group)
            continue
        hooks = [h for h in group["hooks"] if not _is_joinery_hook(h)]
        if hooks:
            kept.append({**group, "hooks": hooks})
    return [*kept, *ours]


def _merge_named(current: dict[str, object], ours: dict[str, object]) -> dict[str, object]:
    """Antigravity CLI's named hooks: every other name stays, without a Joinery hook
    it may carry (an older copy of the gate, which would run twice), and Joinery's own
    name is written whole, so a gate switched off or edited is put back."""
    merged: dict[str, object] = {}
    for name, entry in current.items():
        if name in ours:
            continue
        if not isinstance(entry, dict):
            merged[name] = entry
            continue
        kept: dict[str, object] = {}
        for event, groups in entry.items():
            if not isinstance(groups, list):
                kept[event] = groups
            elif left := _merge_hooks(groups, []):
                kept[event] = left
        if kept or not entry:
            merged[name] = kept
    return {**merged, **ours}


def merged_content(agent: Agent, engine: str, existing: str | None) -> str:
    """``agent``'s hook config with Joinery's gate for ``engine``, keeping everything
    else in ``existing``: the user's other keys, other events' hooks and any hook that
    isn't Joinery's. Joinery's own keys (its hook, telemetry off, no automatic project
    MCP servers for Claude Code) are set. opencode's gate is a plugin file of its own,
    so it is written whole; Antigravity CLI's is one named hook among the file's
    others (`_merge_named`). Raises ValueError for a config that isn't a JSON object."""
    ours = _content(agent, engine)
    if existing is None or not existing.strip() or agent.id == "opencode":
        return ours
    try:
        current = json.loads(existing)
    except ValueError:
        raise ValueError(
            f"{agent.config_path} is not valid JSON. Fix or remove it, then Repair again."
        ) from None
    if not isinstance(current, dict):
        # ValueError like invalid JSON: callers report both the same way.
        raise ValueError(f"{agent.config_path} is not a JSON object.")  # noqa: TRY004
    template: dict[str, object] = json.loads(ours)
    if agent.id == "antigravity":
        return json.dumps(_merge_named(current, template), indent=2) + "\n"
    merged = dict(current)
    for key, value in template.items():
        if key == "hooks" and isinstance(value, dict):
            events = (
                dict(current["hooks"]) if isinstance(current.get("hooks"), dict) else {}
            )
            for event, groups in value.items():
                events[event] = _merge_hooks(events.get(event), list(groups))
            merged["hooks"] = events
        elif isinstance(value, dict) and isinstance(current.get(key), dict):
            merged[key] = {**current[key], **value}
        elif key == "description" and key in current:
            continue  # The user's own description of the file stays.
        else:
            merged[key] = value
    return json.dumps(merged, indent=2) + "\n"


_ENGINE_MARK = "JOINERYENGINEDIRMARK"


def written_engine(agent: Agent, text: str) -> str | None:
    """The engine dir baked into ``text`` when it is exactly the hook config Joinery
    writes for ``agent`` (any engine dir, written the same way in every place), else
    None: a file someone edited is never Joinery's to rewrite."""
    # Compared decoded: on Windows the engine dir sits inside an encoded command.
    template = decoded(_content(agent, _ENGINE_MARK))
    pattern = "(.+?)".join(re.escape(part) for part in template.split(_ENGINE_MARK))
    found = re.fullmatch(pattern, decoded(text), re.DOTALL)
    if found is None or len(set(found.groups())) > 1:
        return None
    return found.group(1) if found.groups() else ""


def refresh_gate(project: Path, agent: Agent) -> bool:
    """Point ``agent``'s hook config in ``project`` at this engine when it is Joinery's
    own file for another engine dir (the engine moved or was reinstalled). True when
    it was rewritten; an edited or missing file is left for Repair."""
    path = project / agent.config_path
    try:
        text = path.read_text()
    except OSError:
        return False
    current = _content(agent, str(ROOT))
    if text == current or written_engine(agent, text) is None:
        return False
    path.write_text(current)
    return True


def _engine_ref(agent: Agent, portable: bool) -> str:
    """The engine dir to bake into the command.

    Scaffolded projects always get the concrete engine install path, since a
    game project lives elsewhere and must still find `joinery`. The engine
    repo's own config is portable instead: it uses the agent's project-dir
    variable where one exists, and otherwise an empty string, which drops
    `--project` so uv discovers the env from the repo working directory. Either
    way a clone works without a machine-specific path committed to the repo.
    """
    if not portable:
        return str(ROOT)
    if agent.project_dir_env:
        return "${" + agent.project_dir_env + "}"
    return ""


#: First line of every stub Joinery writes, so a later run can tell it is ours.
STUB_MARK = "<!-- Written by Joinery: points at JOURNEYMAN.md. Yours to edit. -->"


def memory_stub() -> str:
    """The same short pointer for every agent. It names the file rather than
    importing it, so inside a Joinery session (which already puts JOURNEYMAN.md in
    the prompt) the agent doesn't read it twice."""
    return (
        f"{STUB_MARK}\n"
        "# This project\n\n"
        "Before starting, read `JOURNEYMAN.md` in this folder and follow it: it holds\n"
        "the standing instructions and facts for this Godot game. To add to it, ask\n"
        "the user; it changes only as a change they review.\n"
    )


def write_memory_stubs(
    root: Path, agents: tuple[Agent, ...] = all_agents()
) -> list[str]:
    """Write each agent's own instructions file (CLAUDE.md, AGENTS.md, GEMINI.md)
    pointing at JOURNEYMAN.md, where the project has none. Never overwrites a file
    that is there, the user's own or an earlier stub. Returns the files written."""
    written: list[str] = []
    for name in dict.fromkeys(a.memory_file for a in agents):
        target = root / name
        if target.exists() or target.is_symlink():
            continue
        target.write_text(memory_stub(), encoding="utf-8")
        written.append(name)
    return written


def write_agent_wiring(
    root: Path,
    agents: tuple[Agent, ...] = all_agents(),
    *,
    portable: bool = False,
) -> list[str]:
    """Write every wireable agent's hook config under `root`. Returns the paths.

    Fail-closed: an agent without a reliable blocking hook is skipped, not
    silently half-wired. Callers that need the gate everywhere check
    `unwireable()` first. Pass `portable=True` for the engine repo's own config.
    A config that exists keeps the user's other settings and hooks
    (`merged_content`); only Joinery's own entries are replaced.
    """
    written: list[str] = []
    for agent in agents:
        if not agent.blocking_hook:
            continue
        path = root / agent.config_path
        existing = path.read_text() if path.is_file() else None
        text = merged_content(agent, _engine_ref(agent, portable), existing)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        written.append(agent.config_path)
    return written
