"""PreToolUse policy hook, shared by every supported agent.

One command, `joinery hook`, enforces Rule Zero for Claude Code, Codex, Gemini
CLI, opencode and Antigravity CLI. Each agent sends a slightly different JSON
payload on stdin; `canonical_payload` and `normalise_event` fold them into one
canonical shape before the policy check runs.

Nothing is disabled or removed: every tool stays callable and is judged per
call. A refusal lands one of two ways (see `joinery.policy.Severity`):

* **stop** — a Rule Zero violation, something tried to generate an asset. Where
  the agent supports it (`stop_mode == "json"`), the hook halts the whole turn
  with `continue: false` so the user is told, instead of letting the agent
  quietly try another route. The same payload also denies the call, so if
  `continue` is ignored the call is still refused; it cannot fail open. The
  stop names the target, and the user's own approval of exactly that target
  (joinery.generative_approval) releases it — nothing else ever does.
* **deny** — not available here (a server the project did not enable, a narrow
  escape-hatch tool). Exit 2 refuses that one call and the turn carries on.
* **redirect** — refused exactly like a deny, but only to point the agent at a
  better way to do the same thing ("Redirected by Joinery: ..."), so the chat
  shows a quiet step rather than a refusal.

An agent whose hook reads a JSON decision (`HookOutput` "decision", Antigravity
CLI) gets each verdict that way instead, with exit 0: `allow`, or `deny` with the
same words. Any internal error also exits 2 (fail-closed).
"""

from __future__ import annotations

import asyncio
import json
import os
import subprocess
import sys
from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

from joinery import generative_approval, read_budget
from joinery.agents import HookOutput, StopMode
from joinery.agents import get as get_agent
from joinery.catalog import (
    ROOT,
    allowed_servers,
    blocked_operation,
    blocked_tools,
    generative_tools,
    load_catalog,
)
from joinery.policy import (
    Severity,
    Verdict,
    asset_names,
    command_violation,
    generative_names,
    load_denylist,
    native_violation,
    normalise,
    url_violation,
    user_only_violation,
)
from joinery.read_access import call_target, not_a_read, read_only
from joinery.roles import (
    CALL_TOOLS,
    READ_TOOL,
    ROLE_ENV,
    ShellPlace,
    native_writer,
    read_only_command,
    role_violation,
    spec,
    unknown_reader,
)
from joinery.stage_access import STAGE_ENV, stage_violation
from joinery.tool_names import callable_names

# Env vars an agent may set to tell the hook its project directory, in order.
_PROJECT_DIR_ENVS = ("CLAUDE_PROJECT_DIR", "CODEX_PROJECT_DIR")
# Shell tool names across agents, normalised to "Bash".
_SHELL_TOOLS = {"bash", "run_shell_command", "shell", "exec_command", "run_command"}
# Web-fetch tool names across agents, normalised to "WebFetch". A web search
# (Antigravity CLI's search_web, Claude Code's WebSearch) names no URL and stays
# an "other" call: it reads the web, it does not fetch an asset.
_FETCH_TOOLS = {"webfetch", "web_fetch", "fetch", "read_url_content"}
#: Antigravity CLI adds a one-line summary of each call to its arguments. It is no
#: argument of the tool, so every check judges the call without it.
_SUMMARY = "toolSummary"


@dataclass(frozen=True)
class Event:
    """One tool call, canonicalised across agents."""

    kind: str  # "mcp", "bash", "fetch" or "other"
    server: str  # MCP server, for kind == "mcp"
    tool: str  # bare MCP tool name, for kind == "mcp"
    command: str  # shell command, for kind == "bash"
    url: str  # URL, for kind == "fetch"
    project_dir: Path
    #: The MCP call's arguments, so operation-level blocks apply to every agent.
    arguments: Mapping[str, Any] = field(default_factory=dict, compare=False)
    #: The agent's own name for the tool it called ("run_command", "Read").
    native: str = field(default="", compare=False)


def _split_mcp(tool_name: str, explicit_server: str) -> tuple[str, str]:
    """Return (server, tool) from any agent's MCP tool spelling.

    Claude/Codex use ``mcp__server__tool``; Gemini uses ``mcp_server_tool``;
    opencode may pass the server in a separate field. A single-underscore name
    is ambiguous (servers and tools can contain ``_``), so prefer the explicit
    field, then the unambiguous dunder form, then a best-effort single split.
    """
    if explicit_server:
        tool = tool_name
        prefixes = [f"mcp__{explicit_server}__", f"mcp_{explicit_server}_"]
        if explicit_server.replace("_", "-") == "joinery-registry":
            # opencode may name it "joinery-registry_<tool>". No registry tool's
            # own name starts with "joinery", so the prefix is unambiguous here
            # (an app's tool may: inkscape's is "inkscape_extension").
            prefixes.append(f"{explicit_server}_")
        for prefix in prefixes:
            if tool.startswith(prefix):
                tool = tool[len(prefix) :]
                break
        return explicit_server, tool
    if tool_name.startswith("mcp__"):
        server, _, tool = tool_name.removeprefix("mcp__").partition("__")
        return server, tool
    if tool_name.startswith("mcp_"):
        server, _, tool = tool_name.removeprefix("mcp_").partition("_")
        return server, tool
    return "", tool_name


def _explicit_server(value: object) -> str:
    """The server name an agent states beside the tool name, in either shape.

    opencode's bridge sends a plain string. Claude Code sends ``mcp_server`` as an
    object, ``{"name": "joinery-registry", "source": "dynamic"}``; reading that
    with ``str()`` judged the call against the dict's repr, which is never an
    enabled server. Anything else reads as absent, so the tool name decides.
    """
    if isinstance(value, Mapping):
        value = value.get("name")
    return value if isinstance(value, str) else ""


def _resolve_project_dir(cwd: str) -> Path:
    for env in _PROJECT_DIR_ENVS:
        value = os.environ.get(env)
        if value:
            return Path(value)
    start = Path(cwd) if cwd else Path.cwd()
    try:
        root = subprocess.run(
            ["git", "-C", str(start), "rev-parse", "--show-toplevel"],
            # Never the caller's stdin: in the Windows chat host that is the
            # editor's pipe, which a reader thread is waiting on (bridge.stdio).
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=5,
            check=True,
        ).stdout.strip()
        if root:
            return Path(root)
    except (subprocess.SubprocessError, OSError):
        pass
    return start if cwd else ROOT


def without_summary(value: object) -> dict[str, Any]:
    """A tool's arguments as a dict, without Antigravity CLI's ``toolSummary``. A
    JSON object sent as text is read; anything else is no arguments."""
    if isinstance(value, str) and value.strip():
        try:
            value = json.loads(value)
        except ValueError:
            return {}
    if not isinstance(value, Mapping):
        return {}
    return {str(k): v for k, v in value.items() if k != _SUMMARY}


def canonical_payload(raw: dict[str, Any]) -> dict[str, Any]:
    """``raw`` in the shape every check reads: ``tool_name``, ``tool_input``, ``cwd``.

    Antigravity CLI sends ``toolCall: {id, name, args}`` beside ``hookEventName``
    and ``cwd``, with a ``toolSummary`` added to the arguments. A loaded MCP
    server's tool is named ``mcp_<server>_<tool>``; ``call_mcp_tool`` calls one
    by ``ServerName``, ``ToolName`` and ``Arguments`` instead, and is judged as
    the MCP call it makes, with the server stated beside it (no server, no pass).
    A payload in another agent's shape comes back unchanged."""
    call = raw.get("toolCall")
    if not isinstance(call, Mapping) or "tool_name" in raw or "tool" in raw:
        return raw
    name = str(call.get("name") or "")
    values = without_summary(call.get("args"))
    payload = {k: v for k, v in raw.items() if k != "toolCall"}
    if raw.get("hookEventName"):
        payload["hook_event_name"] = str(raw["hookEventName"])
    if name == "call_mcp_tool":
        server = str(values.get("ServerName") or "")
        tool = str(values.get("ToolName") or "")
        # The dunder spelling keeps an empty server empty, so it is refused.
        payload["tool_name"] = f"mcp__{server}__{tool}"
        payload["mcp_server"] = server
        payload["tool_input"] = without_summary(values.get("Arguments"))
    else:
        payload["tool_name"] = name
        payload["tool_input"] = values
    return payload


def normalise_event(raw: dict[str, Any]) -> Event:
    """Fold any supported agent's PreToolUse payload into an Event.

    Agents name the fields differently but overlap enough to read uniformly:
    Claude/Codex/Gemini use ``tool_name``/``tool_input``; opencode's plugin
    bridge forwards ``tool``/``args``/``server``; Antigravity CLI's ``toolCall``
    is read through :func:`canonical_payload`. Missing fields read as empty,
    which the policy check treats as "nothing to block" rather than crashing.
    """
    raw = canonical_payload(raw)
    tool_name = str(raw.get("tool_name") or raw.get("tool") or "")
    tool_input = raw.get("tool_input") or raw.get("args") or {}
    if not isinstance(tool_input, dict):
        tool_input = {}
    explicit_server = _explicit_server(raw.get("server") or raw.get("mcp_server"))
    cwd = str(raw.get("cwd") or raw.get("project_dir") or raw.get("directory") or "")
    project_dir = _resolve_project_dir(cwd)

    lowered = tool_name.lower()
    if tool_name.startswith(("mcp__", "mcp_")) or explicit_server:
        server, tool = _split_mcp(tool_name, explicit_server)
        return Event(
            "mcp", server, tool, "", "", project_dir, tool_input, native=tool_name
        )
    if lowered in _SHELL_TOOLS:
        command = str(_command_of(tool_input))
        return Event("bash", "", "", command, "", project_dir, native=tool_name)
    if lowered in _FETCH_TOOLS:
        url = str(tool_input.get("url") or tool_input.get("Url") or "")
        return Event("fetch", "", "", "", url, project_dir, native=tool_name)
    return Event("other", "", "", "", "", project_dir, native=tool_name)


def _command_of(values: Mapping[str, Any]) -> object:
    """A shell tool's command: ``command`` (Claude Code, Gemini CLI, opencode),
    ``cmd`` (Codex) or ``CommandLine`` (Antigravity CLI)."""
    return values.get("command") or values.get("cmd") or values.get("CommandLine") or ""


def mcp_violation(
    server: str,
    tool: str,
    project_dir: Path,
    arguments: Mapping[str, Any] | None = None,
) -> Verdict | None:
    if not server:
        return Verdict(Severity.DENY, "MCP call with no resolvable server name")
    catalog = load_catalog()
    config = project_dir / "joinery.toml"
    enabled = allowed_servers(catalog, config)
    if server not in enabled:
        # Some providers normalize MCP namespaces from '-' to '_'. Resolve
        # only an unambiguous enabled identity; this grants no new server.
        aliases = [name for name in enabled if name.replace("-", "_") == server]
        if len(aliases) == 1:
            server = aliases[0]
    if server not in enabled:
        # A server named after a known generative service is a Rule Zero
        # attempt, not a configuration gap, so it stops the turn. One named for
        # an asset site stops with no way on: assets are never fetched.
        denylist = load_denylist()
        name = normalise(server)
        if name in generative_names(denylist):
            if name in asset_names(denylist):
                return Verdict(
                    Severity.STOP,
                    f"{server} is an asset site: assets are never fetched",
                )
            return Verdict(
                Severity.STOP, f"{server} is a generative asset service", server
            )
        return Verdict(
            Severity.DENY, f"MCP server {server!r} is not enabled for this project"
        )
    if tool in generative_tools(catalog, server):
        return Verdict(
            Severity.STOP,
            f"{tool} on {server} runs a generative model (Rule Zero)",
            f"{server}/{tool}",
        )
    if tool in blocked_tools(catalog, server):
        return Verdict(
            Severity.DENY, f"{tool} is blocked on the preferred {server} MCP"
        )
    operation = blocked_operation(catalog, server, tool, arguments or {})
    if operation:
        return Verdict(
            Severity.DENY,
            f"{tool} {operation} is blocked on the preferred {server} MCP",
        )
    return None


def rule_zero(event: Event) -> Verdict | None:
    """The call's own verdict, whatever the role: Rule Zero and the allowlist."""
    if event.kind == "mcp":
        return mcp_violation(
            event.server, event.tool, event.project_dir, event.arguments
        )
    if event.kind == "bash":
        return command_violation(event.command, load_denylist()) or user_only_violation(
            event.command
        )
    if event.kind == "fetch":
        return url_violation(event.url, load_denylist())
    # An agent's own tool that runs a generative model (Antigravity CLI's
    # generate_image) is a Rule Zero stop like a generative MCP tool.
    return native_violation(event.native)


def shell_place(event: Event, raw: dict[str, Any]) -> ShellPlace:
    """Where ``raw``'s shell command runs: its own working folder (Codex's
    ``workdir``, Gemini's ``directory``, Antigravity CLI's ``Cwd``), else the
    call's cwd, else the project."""
    raw = canonical_payload(raw)
    values = raw.get("tool_input") or raw.get("args") or {}
    folder = ""
    if isinstance(values, Mapping):
        folder = str(
            values.get("workdir") or values.get("directory") or values.get("Cwd") or ""
        )
    folder = folder or str(raw.get("cwd") or raw.get("directory") or "")
    cwd = Path(folder) if folder else event.project_dir
    if not cwd.is_absolute():
        cwd = event.project_dir / cwd
    return ShellPlace(cwd, event.project_dir)


def staged_folders(event: Event, raw: dict[str, Any], role: str) -> Verdict | None:
    """The provider's own shell and file tools against ``.joinery/transactions/``.

    Judged only in a session Joinery started (``JOINERY_STAGE`` set): the session may
    reach its one allowed staged change and no other; a read-only role may not write
    there at all (``joinery.stage_access``). MCP calls go through the gateway, which
    applies the same rule to their paths.
    """
    allowed = os.environ.get(STAGE_ENV)
    if allowed is None or event.kind not in {"bash", "other"}:
        return None
    values = raw.get("tool_input") or raw.get("args") or {}
    native = str(raw.get("tool_name") or raw.get("tool") or "")
    try:
        read_only = spec(role).read_only or (
            os.environ.get("JOINERY_INSPECTION_ONLY") == "1"
        )
    except ValueError:
        read_only = True
    why = (
        unknown_reader(event.command, shell_place(event, raw))
        if event.kind == "bash"
        else ""
    )
    writes = bool(why) if event.kind == "bash" else native_writer(native)
    return stage_violation(allowed, values, read_only=read_only, writes=writes, why=why)


def read_size_violation(event: Event, raw: dict[str, Any]) -> Verdict | None:
    """A whole read of a long file, or of a recipe file that doesn't exist, by the
    provider's own read tool or shell (``joinery.read_budget``); one call is denied."""
    if not read_budget.judged():
        return None
    if event.kind == "bash":
        place = shell_place(event, raw)
        return read_budget.shell_read(event.command, place.cwd, event.project_dir)
    if event.kind != "other":
        return None
    values = raw.get("tool_input") or raw.get("args") or {}
    if not isinstance(values, Mapping):
        return None
    native = str(raw.get("tool_name") or raw.get("tool") or "")
    cwd = Path(str(raw.get("cwd") or "") or event.project_dir)
    return read_budget.native_read(native, values, cwd, event.project_dir)


def read_tool_violation(event: Event) -> Verdict | None:
    """read_tool is call_tool marked read-only, so an agent runs several at once: it
    may name an audited read alone, for every role. The gateway refuses the rest too."""
    if (
        event.kind != "mcp"
        or event.server.replace("_", "-") != "joinery-registry"
        or event.tool != READ_TOOL
    ):
        return None
    server = str(event.arguments.get("server", ""))
    tool = str(event.arguments.get("tool", ""))
    if read_only(server, tool):
        return None
    # A specialist that may only inspect has no call_tool to be pointed at.
    inspecting = os.environ.get("JOINERY_INSPECTION_ONLY") == "1"
    severity = Severity.DENY if inspecting else Severity.REDIRECT
    return Verdict(severity, not_a_read(server, tool))


def canonical_call(raw: dict[str, Any], event: Event) -> dict[str, Any]:
    """``raw`` with a registry call_tool or read_tool's arguments in the one
    spelling the gateway also reads (``read_access.call_target``: ``name`` as
    ``tool``, tool_schema as the registry's), so both judge the same call."""
    if (
        event.kind != "mcp"
        or event.server.replace("_", "-") != "joinery-registry"
        or event.tool not in CALL_TOOLS
    ):
        return raw
    key = "tool_input" if isinstance(raw.get("tool_input"), dict) else "args"
    values = raw.get(key)
    if not isinstance(values, dict):
        return raw
    return {**raw, key: call_target(values)}


def _judged(raw: dict[str, Any]) -> Verdict | None:
    raw = canonical_payload(raw)
    event = normalise_event(raw)
    canonical = canonical_call(raw, event)
    if canonical is not raw:
        raw = canonical
        values = raw.get("tool_input") or raw.get("args") or {}
        event = replace(event, arguments=values)
    role = os.environ.get(ROLE_ENV, "")
    stop = rule_zero(event)
    if stop is not None and stop.severity == Severity.STOP:
        return stop
    folders = staged_folders(event, raw, role)
    if folders is not None:
        return folders
    long_read = read_size_violation(event, raw)
    if long_read is not None:
        return long_read
    refused = read_tool_violation(event)
    if refused is not None:
        return refused
    if role:
        # Rule Zero first: a forbidden asset service stops every agent's turn,
        # whichever role tried it. Then what the role itself may do.
        verdict = rule_zero(event)
        if verdict is not None and verdict.severity == Severity.STOP:
            return verdict
        values = raw.get("tool_input") or raw.get("args") or {}
        refused = role_violation(
            role,
            event.kind,
            event.server,
            event.tool,
            event.command,
            str(raw.get("tool_name") or raw.get("tool") or ""),
            values if isinstance(values, dict) else {},
            event.project_dir,
            shell_place(event, raw) if event.kind == "bash" else None,
        )
        return refused or verdict
    if os.environ.get("JOINERY_INSPECTION_ONLY") == "1":
        values = raw.get("tool_input") or raw.get("args") or {}
        allowed = event.kind == "other"
        if event.kind == "mcp" and event.server.replace("_", "-") == "joinery-registry":
            allowed = event.tool in {
                "discover_tools",
                "tool_schema",
                "inspect_editor",
                "view_editor",
                "inspect_game",
                "search_project",
            }
            if event.tool in CALL_TOOLS and isinstance(values, dict):
                allowed = read_only(
                    str(values.get("server", "")), str(values.get("tool", ""))
                )
        if not allowed:
            # Still check Rule Zero first: a forbidden asset service stops the
            # entire user turn, even when attempted by an inspection specialist.
            verdict = (
                mcp_violation(
                    event.server, event.tool, event.project_dir, event.arguments
                )
                if event.kind == "mcp"
                else command_violation(event.command, load_denylist())
                if event.kind == "bash"
                else url_violation(event.url, load_denylist())
                if event.kind == "fetch"
                else None
            )
            if verdict and verdict.severity == Severity.STOP:
                return verdict
            return Verdict(
                Severity.DENY,
                "This specialist is read-only. Use the main thread for changes.",
            )
    return rule_zero(event)


def violation(raw: dict[str, Any]) -> Verdict | None:
    """The call's verdict: a refusal, unless the user's own approval of a
    generative stop's exact target releases it (joinery.generative_approval).
    Nothing else — no agent's word, no argument's cleverness — ever does."""
    verdict = _judged(raw)
    if verdict is not None and verdict.severity is Severity.STOP:
        project = normalise_event(raw).project_dir
        if generative_approval.released(project, verdict):
            return None
    return verdict


def search_allowed(raw: dict[str, Any]) -> bool:
    """A shell call that only reads the project (rg, grep, ls, find, cat, head, wc,
    git status/log/diff, ...): every part a known reader, no redirection or
    substitution (``joinery.roles.read_only_command``). Only asked once
    :func:`violation` has passed the call, so Rule Zero, the denylist and the
    staged-change folders have judged it first."""
    raw = canonical_payload(raw)
    event = normalise_event(raw)
    return event.kind == "bash" and shell_search(
        {"command": event.command}, shell_place(event, raw)
    )


def shell_search(arguments: object, place: ShellPlace | None = None) -> bool:
    """``arguments`` (a shell tool's input: ``command``, ``cmd`` or ``CommandLine``)
    only read the project, and nothing in it is refused by Rule Zero or the
    denylist. The one test every agent's own shell is let through by (the hook for
    Claude Code, the permission answer for ACP agents)."""
    if not isinstance(arguments, Mapping):
        return False
    command = _command_of(arguments)
    if isinstance(command, list):
        command = " ".join(str(part) for part in command)
    command = str(command)
    if not command.strip() or not read_only_command(command, place):
        return False
    return (
        command_violation(command, load_denylist()) is None
        and user_only_violation(command) is None
    )


def _allow(event_name: str) -> dict[str, Any]:
    return {
        "hookSpecificOutput": {
            "hookEventName": event_name,
            "permissionDecision": "allow",
            "permissionDecisionReason": "Read-only project search, judged by Joinery.",
        }
    }


def registry_probe(agent_id: str, project: Path) -> dict[str, Any]:
    """A harmless joinery-registry call as ``agent_id`` hands it to its hook: Claude
    Code names the server as an object, Codex may spell it with ``_``, Gemini CLI
    prefixes ``mcp_``, opencode's plugin sends the server beside the tool, and
    Antigravity CLI sends a ``toolCall`` with a summary among its arguments."""
    cwd = str(project)
    if agent_id == "claude":
        return {
            "hook_event_name": "PreToolUse",
            "tool_name": "mcp__joinery-registry__discover_tools",
            "mcp_server": {"name": "joinery-registry", "source": "dynamic"},
            "tool_input": {},
            "cwd": cwd,
        }
    if agent_id == "codex":
        return {
            "hook_event_name": "PreToolUse",
            "tool_name": "mcp__joinery_registry__discover_tools",
            "tool_input": {},
            "cwd": cwd,
        }
    if agent_id == "gemini":
        return {
            "hook_event_name": "BeforeTool",
            "tool_name": "mcp_joinery-registry_discover_tools",
            "tool_input": {},
            "cwd": cwd,
        }
    if agent_id == "antigravity":
        return {
            "hookEventName": "PreToolUse",
            "cwd": cwd,
            "workspacePaths": [cwd],
            "toolCall": {
                "id": "probe",
                "name": "mcp_joinery-registry_discover_tools",
                "args": {"toolSummary": "List the project's tools"},
            },
        }
    return {
        "tool": "joinery-registry_discover_tools",
        "server": "joinery-registry",
        "args": {},
        "directory": cwd,
    }


def self_check(agent_id: str, project: Path) -> Verdict | None:
    """The policy's verdict on Joinery's own registry in ``agent_id``'s payload shape:
    None when it lets the call through, as it must. A refusal is a Joinery bug that
    would deny every tool call in the session, so the chat says so before it starts."""
    return violation(registry_probe(agent_id, project))


#: How a redirect's refusal starts, for the agent and for the chat that shows it.
REDIRECTED = "Redirected by Joinery"
_FETCH_NEVER = (
    "Joinery never fetches assets from the internet, and this stop has no "
    "approval: make it with a tool in this project, or ask the user to supply "
    "the file as their own import."
)


def _rule_zero_note(target: str) -> str:
    """What the stop tells the agent (and, through the chat, the user): the rule
    and the one way on — the user's own approval of exactly this target."""
    if not target:
        return _FETCH_NEVER
    return (
        "Joinery is creation, not generation: assets are made by operating real "
        "tools, never generated. Tell the user what was attempted and why no "
        "tool here can do it, then ask them to approve this one call themselves: "
        f"joinery approve generation {target} --by <name>. Agents never "
        "approve, and until the user does the call stays blocked; never retry "
        "around it."
    )


# Claude Code validates hook output per event. PreToolUse takes its verdict in
# hookSpecificOutput.permissionDecision ("allow" | "deny" | "ask"); a top-level
# `decision` there only accepts the deprecated "approve" | "block", so "deny"
# fails validation. Stop, SubagentStop, PostToolUse and UserPromptSubmit take a
# top-level `decision: "block"` with `reason`.
_CLAUDE_BLOCK_EVENTS = frozenset(
    {"Stop", "SubagentStop", "PostToolUse", "UserPromptSubmit"}
)


def _deny(event_name: str, message: str) -> dict[str, Any]:
    return {
        "hookSpecificOutput": {
            "hookEventName": event_name,
            "permissionDecision": "deny",
            "permissionDecisionReason": message,
        }
    }


def _stop_payload(verdict: Verdict, event_name: str) -> dict[str, Any]:
    """A decision that halts the turn *and* denies the call.

    Both signals go in one payload on purpose. `continue: false` is the stop;
    the deny fields are the floor, so an agent that does not honour `continue`
    still refuses the call rather than letting it through. The deny fields take
    the shape the firing event documents.
    """
    message = f"Blocked by Joinery policy: {verdict.reason}. {_rule_zero_note(verdict.target)}"
    payload: dict[str, Any] = {
        "continue": False,
        "stopReason": message,
        "systemMessage": message,
    }
    if event_name == "PreToolUse":
        payload.update(_deny(event_name, message))
    elif event_name in _CLAUDE_BLOCK_EVENTS:
        payload.update(decision="block", reason=message)
    else:
        # Gemini CLI's BeforeTool reads a top-level `decision: "deny"`.
        payload.update(decision="deny", reason=message, **_deny(event_name, message))
    return payload


def refusal_text(verdict: Verdict) -> str:
    """A refusal in the words the agent (and, through the chat, the user) reads."""
    if verdict.severity is Severity.REDIRECT:
        return f"{REDIRECTED}: {verdict.reason}"
    if verdict.severity is Severity.STOP:
        return (
            f"STOP, Rule Zero by Joinery policy: {verdict.reason}. "
            + _rule_zero_note(verdict.target)
        )
    return f"Blocked by Joinery policy: {verdict.reason}."


def _decision(decision: str, reason: str = "") -> str:
    """A PreToolUse answer for an agent that reads a JSON decision (HookOutput
    "decision"): "allow", or "deny" with the reason it shows."""
    return json.dumps(
        {"decision": decision, "reason": reason} if reason else {"decision": decision}
    )


def _emit(
    verdict: Verdict,
    stop_mode: StopMode,
    event_name: str,
    output: HookOutput = "exit",
) -> int:
    if output == "decision":
        # Exit 0: this agent takes its verdict from stdout only. Its PreToolUse has
        # no stop field, so a Rule Zero stop is a deny whose reason says so; the
        # chat host ends the turn (policy_stop, in main).
        print(_decision("deny", refusal_text(verdict)))
        return 0
    if verdict.severity is Severity.STOP and stop_mode == "json":
        # Exit 0 is required for the agent to read the decision from stdout.
        print(json.dumps(_stop_payload(verdict, event_name)))
        return 0
    print(refusal_text(verdict), file=sys.stderr)
    return 2


def _decides(agent_id: str | None) -> bool:
    """``agent_id`` reads its hook's verdict as a JSON decision (HookOutput)."""
    try:
        return bool(agent_id) and get_agent(str(agent_id)).hook_output == "decision"
    except KeyError:
        return False


def main(agent_id: str | None = None) -> int:
    """Run the gate. `agent_id` comes from `--agent`; absent means exit-2 mode."""
    try:
        raw = json.load(sys.stdin)
        verdict = violation(raw)
        if verdict is None:
            if _decides(agent_id):
                # On to the agent's own permission step; Joinery's chat answers it
                # (bridge.acp_session), as for any ACP agent.
                print(_decision("allow"))
            elif agent_id and search_allowed(raw):
                agent = get_agent(agent_id)
                if agent.allow_mode == "json":
                    # The session shows no permission prompts: a judged read-only
                    # search is let through here rather than refused unasked.
                    name = str(raw.get("hook_event_name") or agent.pre_tool_event)
                    print(json.dumps(_allow(name)))
            return 0
        endpoint = os.environ.get("JOINERY_POLICY_ENDPOINT")
        if verdict.severity == Severity.STOP and endpoint:
            # Inform the chat host directly: the provider ending its turn must
            # not let Joinery submit or continue it, and stopping a specialist
            # must not let the parent retry through another tool.
            from joinery.gateway_rpc import rpc

            async def notify() -> None:
                await asyncio.wait_for(
                    rpc(
                        Path(endpoint),
                        "policy_stop",
                        {
                            "reason": "STOP, Rule Zero by Joinery policy: "
                            + verdict.reason
                            + ". "
                            + _rule_zero_note(verdict.target)
                        },
                    ),
                    5,
                )

            try:
                asyncio.run(notify())
            except (OSError, RuntimeError, TimeoutError):
                pass  # The original hook verdict still stops/denies the child.
        stop_mode: StopMode = "exit"
        output: HookOutput = "exit"
        event_name = "PreToolUse"
        said = verdict
        if agent_id:
            agent = get_agent(agent_id)
            stop_mode = agent.stop_mode
            output = agent.hook_output
            event_name = agent.pre_tool_event
            # The refusal names Joinery's tools as this agent calls them; the
            # verdict itself, and the target a stop names, are unchanged.
            said = replace(verdict, reason=callable_names(verdict.reason, agent_id))
        event_name = str(raw.get("hook_event_name") or event_name)
        return _emit(said, stop_mode, event_name, output)
    except Exception as exc:  # noqa: BLE001 - a broken policy check must block, not pass.
        message = f"Joinery policy check failed: {exc}"
        print(message, file=sys.stderr)
        if _decides(agent_id):
            # Exit 2 still blocks the call; the decision may carry the reason.
            print(_decision("deny", message))
        return 2
