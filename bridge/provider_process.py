"""Provider-owned authentication, process supervision and a read-only project boundary."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import shutil
import signal
import sys
from pathlib import Path
from typing import Any

from bridge.connect_errors import ConnectError
from bridge.instructions import (
    ECONOMY_GUIDE,
    GAME_GUIDE,
    REVIEW_GUIDE,
    without_helpers,
)
from bridge.models import ModelChoice
from bridge.protocol import Prompt
from joinery import chat_targets, clone_guard, custom_endpoint, memory, scoped_rules
from joinery.agents import get
from joinery.catalog import ROOT
from joinery.chat_attachments import listed
from joinery.compact import editor_outline
from joinery.connection import status
from joinery.project_map import cached as cached_map
from joinery.project_map import near_line
from joinery.provider_support import WINDOWS_BOUNDARY_REASON, require_supported
from joinery.roles import focused_replay_enabled
from joinery.tool_names import callable_names, for_agent
from joinery.wiring import _command_str, antigravity_gate

INSTRUCTIONS = (
    "You operate Joinery's current Godot project. Use the connected joinery-registry MCP gateway: "
    "inspect_editor for live scene identities, edit_scene for reversible live node changes, and "
    "discover_tools and call_tool for native creative apps and staged saved-file edits. "
    "Do not give manual editor steps when a connected tool can do the requested work. "
    "Raw project files are read-only in this agent process. The gateway owns mutations and user review; "
    "never claim staged changes are accepted or saved. "
    "Inspect existing sources before editing; preserve named parts. No creative asset work before user-approved art direction. "
    "Operate actual tools; never fetch assets and never generate one on your own — a Rule Zero STOP halts the turn and names the user's own approval to ask for, and only they can give it. "
    + ECONOMY_GUIDE
    + REVIEW_GUIDE
    + " Document operators export, import and record provenance themselves. "
    "If the user asks to place an asset in their scene, create the scene instance too. "
    "Before making a new asset, find_recipe shows this project's closest accepted recipe to start from. "
    "To change part of a file, send find/replace patch pairs rather than the whole file; keep native scripts compact. "
    + GAME_GUIDE
)


def endpoint_for(
    project: Path, agent: str, profile_id: str = ""
) -> custom_endpoint.SessionEndpoint | None:
    """How a session of ``agent`` runs on the project's custom model endpoint, for
    every agent session of the chat host (the lead, crew tasks, roles): None with an
    explicit API profile or no endpoint. A connection error, in plain words, when the
    agent can't use the endpoint."""
    try:
        return custom_endpoint.for_session(project, agent, profile_id)
    except ValueError as exc:
        raise ConnectError(str(exc), "crashed") from None


async def endpoint_for_session(
    project: Path, agent: str, profile_id: str = ""
) -> custom_endpoint.SessionEndpoint | None:
    """``endpoint_for`` off the event loop: it asks the endpoint for its models."""
    return await asyncio.to_thread(endpoint_for, project, agent, profile_id)


def endpoint_choices(applied: custom_endpoint.SessionEndpoint) -> list[ModelChoice]:
    """The models a session on a custom endpoint offers."""
    return [ModelChoice(**c) for c in custom_endpoint.choices(applied)]


PRIMER = "Earlier in this chat (summary):\n"

#: Editor-context keys that change while the project's files stay the same (the scenes
#: the user has open with edits not saved yet). They go with the turn, after the project
#: map (ADR 0056), so the map before them stays the same bytes.
TURN_KEYS = ("unsaved_scenes",)


def primed(prompt: Prompt) -> str:
    """The summary a fresh session starts from, as a block before the turn ("" without)."""
    return PRIMER + prompt.primer.strip() + "\n\n" if prompt.primer.strip() else ""


def _json(value: object) -> str:
    """One fixed spelling: the same value is always the same bytes."""
    return json.dumps(value, sort_keys=True, ensure_ascii=False)


def project_map(prompt: Prompt) -> str:
    """The project's ranked map (``joinery map``, the same bytes while its files are
    the same), then the editor context without its per-turn keys, its node list as an
    outline (ADR 0063): the same bytes while the scene on screen is unchanged."""
    stable = {k: v for k, v in prompt.editor_context.items() if k not in TURN_KEYS}
    summary = ""
    if prompt.project_dir:
        try:
            summary = cached_map(Path(prompt.project_dir))
        except OSError:
            summary = ""  # The map is context only; a turn never waits on it.
    folder = (
        f"Project folder: {prompt.project_dir} (name files by their absolute path "
        "there or a path inside it; no cd).\n"
        if prompt.project_dir
        else ""
    )
    return (
        (summary + "\n\n" if summary else "")
        + folder
        + "Editor context:\n"
        + _json(editor_outline(stable))
        + "\n\n"
    )


def _selected(prompt: Prompt) -> list[str]:
    """The paths the selection and the open scene name (a chip's line range and a
    change chip's id name no file: ``chat_targets.paths``)."""
    selected = chat_targets.paths(prompt.target_context)
    selected.append(str(prompt.editor_context.get("scene_path", "")))
    return [s for s in selected if s]


def nearby(prompt: Prompt) -> str:
    """The files near the selection and the open scene (ADR 0080), as a line after
    the selection: per turn, so the stable map above keeps its cached bytes."""
    if not prompt.project_dir:
        return ""
    line = near_line(Path(prompt.project_dir), _selected(prompt))
    return "\n" + line if line else ""


def picked(prompt: Prompt) -> str:
    """The lines a chip picked, quoted, and the changes a chip named (the app's line,
    hunk and change chips), per turn after the selection."""
    if not prompt.project_dir:
        return ""
    try:
        return chat_targets.turn_block(Path(prompt.project_dir), prompt.target_context)
    except OSError:
        return ""


def scoped(prompt: Prompt) -> str:
    """The project's rules for the selected files and the open scene (ADR 0087):
    per turn, never in the stable prefix, so a rule changes no cached bytes."""
    if not prompt.project_dir:
        return ""
    try:
        block = scoped_rules.turn_line(Path(prompt.project_dir), _selected(prompt))
    except OSError:
        return ""
    return "\n" + block if block else ""


def clone_check(prompt: Prompt) -> str:
    """A reminder when the request seems to ask for a copy of an existing game
    (``joinery.clone_guard``): a question to ask, never a refusal."""
    note = clone_guard.reminder(prompt.text)
    return "\n" + note if note else ""


def replay_focus(prompt: Prompt, agent: str) -> str:
    if not focused_replay_enabled():
        return ""
    for target in prompt.target_context:
        if target.get("kind") == "Replay":
            tool = callable_names("run_replay", agent)
            if str(target.get("replay", "")).startswith("capture:"):
                return (
                    f"\nUse {tool} on the attached capture and frame to read the observed "
                    "inputs, runtime state and log. A matching replay reproduces what the "
                    "developer saw. Use the request to identify the intended behavior and "
                    "check it on the staged game. If exact replay is unavailable, use the "
                    "captured observations and state what you can verify."
                )
            return (
                f"\nUse {tool} on the attached replay and frame before editing. "
                "Use the staged snapshot if this request resumes a held change. "
                "Rerun the full replay on the staged fix, covering the later behavior too. "
                "A short pass covers only the prefix. Confirm a full pass before concluding that the starting game already works."
                + (
                    " Probe the attached frame before and after the edit with probe=true."
                    if target.get("probe") == "true"
                    else ""
                )
            )
    return ""


def turn_part(prompt: Prompt, images_inline: bool = False, agent: str = "") -> str:
    """What only this turn has: the summary, the editor's per-turn keys, the
    selection and the files near it, the request and the attached images (listed
    by path unless the provider takes them inline). Joinery's tools the request
    names are written as ``agent`` calls them (joinery.tool_names)."""
    volatile = {
        k: prompt.editor_context[k] for k in TURN_KEYS if k in prompt.editor_context
    }
    return (
        primed(prompt)
        + "This turn:\n"
        + _json(volatile)
        + "\nSelection:\n"
        + _json(prompt.target_context)
        + nearby(prompt)
        + picked(prompt)
        + replay_focus(prompt, agent)
        + scoped(prompt)
        + clone_check(prompt)
        + "\n\nUser:\n"
        + callable_names(prompt.text, agent)
        + ("" if images_inline else listed(prompt.attachments))
    )


def project_memory(prompt: Prompt) -> str:
    """The project's JOURNEYMAN.md as a block (ADR 0077), "" without one: the same
    bytes until the user accepts a change to it."""
    if not prompt.project_dir:
        return ""
    found = memory.block(Path(prompt.project_dir))
    return found + "\n\n" if found else ""


def stable_text(prompt: Prompt, agent: str = "") -> str:
    """The turn's stable parts: the role's rules (with the art bible and brief),
    the project memory and the project map, the same bytes from turn to turn while
    the project's files are the same. The rules name Joinery's tools as ``agent``
    calls them."""
    rules = callable_names(prompt.rules.strip(), agent)
    return (
        (rules + "\n\n" if rules else "") + project_memory(prompt) + project_map(prompt)
    )


def turn_text(
    prompt: Prompt,
    images_inline: bool = False,
    *,
    known: str = "",
    agent: str = "",
    stable: str | None = None,
) -> str:
    """The turn as every provider gets it, stable parts first: the role's rules
    (with the art bible and brief), the project memory, the project map, then the
    turn (ADR 0056, ADR 0077). ``known``: the stable parts the provider's resumed
    session already holds from an earlier turn; when they are unchanged only the
    turn is sent, so a continued chat doesn't carry the map twice. ``stable``: this
    turn's ``stable_text`` when the caller has it already (walking the project for
    the map is the slow part of a turn's start, so it is done once)."""
    if stable is None:
        stable = stable_text(prompt, agent)
    if known and stable == known:
        return "(Project rules, memory and map: unchanged since the last turn.)\n\n" + (
            turn_part(prompt, images_inline, agent)
        )
    return stable + turn_part(prompt, images_inline, agent)


class StableSent:
    """The stable parts a provider's session was last sent, for ``turn_text``'s
    ``known``: while the session is the same and they are unchanged, the next turn
    sends only the turn instead of the rules, memory and map again. Forgotten when
    the session changes, or when its context shrinks: the agent compacted its history
    and may have dropped them, so they go once more."""

    #: A context this much smaller than it was has been compacted.
    SHRUNK = 0.9

    def __init__(self) -> None:
        self.session = ""
        self.text = ""
        self.context = 0

    def known(self, session: str, stable: str) -> str:
        """``stable`` when ``session`` already holds exactly it, else ""."""
        held = bool(session) and session == self.session and stable == self.text
        return stable if held and stable else ""

    def sent(self, session: str, stable: str) -> None:
        if session != self.session:
            self.context = 0
        self.session, self.text = session, stable

    def context_now(self, used: int) -> None:
        """The session's context as the agent reports it (0 = not said)."""
        if used <= 0:
            return
        if self.context and used < self.context * self.SHRUNK:
            self.text = ""
        self.context = used

    def forget(self) -> None:
        self.session = self.text = ""
        self.context = 0


def session_instructions(inspection_only: bool) -> str:
    """Joinery's instructions for a session: an inspection specialist or read-only
    role can't start helpers, so it isn't told to."""
    return without_helpers(INSTRUCTIONS) if inspection_only else INSTRUCTIONS


def prompt_text(
    prompt: Prompt,
    images_inline: bool = False,
    instructions: bool = True,
    agent: str = "",
    inspection_only: bool = False,
    *,
    known: str = "",
    stable: str | None = None,
) -> str:
    """The turn with Joinery's instructions ahead of it, for a provider without a
    system prompt of its own; ``instructions=False`` when the session already holds
    them. Tools are named as ``agent`` calls them. ``known`` and ``stable`` as for
    ``turn_text``."""
    told = session_instructions(inspection_only)
    return (for_agent(told, agent) + "\n\n" if instructions else "") + (
        turn_text(prompt, images_inline, known=known, agent=agent, stable=stable)
    )


async def require_provider(agent: str, project: Path) -> str:
    require_supported(agent)
    executable = shutil.which(get(agent).program)
    if executable is None:
        raise ConnectError(
            f"{get(agent).name} is not installed on this computer.", "not_installed"
        )
    data = await asyncio.to_thread(status, agent)
    if not data["connected"]:
        raise ConnectError(
            f"Sign in with {get(agent).name} before connecting this chat.", "signed_out"
        )
    gate = project / get(agent).config_path
    valid_gate = False
    if gate.is_file() and agent in {"claude", "gemini"}:
        try:
            groups = (
                json.loads(gate.read_text())
                .get("hooks", {})
                .get(get(agent).pre_tool_event, [])
            )
            expected = _command_str(str(ROOT), agent)
            valid_gate = any(
                hook.get("type") == "command" and hook.get("command") == expected
                for group in groups
                for hook in group.get("hooks", [])
            )
        except (ValueError, TypeError, AttributeError):
            valid_gate = False
    elif gate.is_file() and agent == "antigravity":
        valid_gate = antigravity_gate(gate.read_text(), _command_str(str(ROOT), agent))
    elif gate.is_file() and agent == "opencode":
        text = gate.read_text()
        valid_gate = (
            "tool.execute.before" in text
            and json.dumps(
                [
                    "uv",
                    "run",
                    "--frozen",
                    "--quiet",
                    "--project",
                    str(ROOT),
                    "joinery",
                    "hook",
                    "--agent",
                    "opencode",
                ]
            )
            in text
        )
    if not valid_gate:
        raise ConnectError(
            "The shared project policy hook is missing. Repair it to connect.", "gate"
        )
    return executable


def readonly_command(argv: list[str], project: Path) -> list[str]:
    """The API process may use its credential store, but cannot save game files."""
    if sys.platform == "win32":
        raise ValueError(WINDOWS_BOUNDARY_REASON)
    if sys.platform == "darwin" and Path("/usr/bin/sandbox-exec").is_file():
        profile = (
            "(version 1)(allow default)(deny file-write* (subpath "
            + json.dumps(str(project.resolve()))
            + "))"
        )
        return ["/usr/bin/sandbox-exec", "-p", profile, *argv]
    bwrap = shutil.which("bwrap")
    if bwrap:
        return [
            bwrap,
            "--die-with-parent",
            "--bind",
            "/",
            "/",
            # bwrap mounts a --bind without device access, so /dev/ptmx can't be
            # opened and a provider's shell gets no terminal (Antigravity CLI's
            # run_command fails with "failed to create PTY"). The host's /dev comes
            # back as it is outside the boundary; it is not a sandbox from the
            # machine, only from the project's files, which stay read-only below.
            "--dev-bind",
            "/dev",
            "/dev",
            "--ro-bind",
            str(project.resolve()),
            str(project.resolve()),
            "--",
            *argv,
        ]
    raise ConnectError(
        "This provider needs the read-only project boundary (sandbox-exec on macOS or "
        "bubblewrap on Linux: sudo apt install bubblewrap).",
        "sandbox",
    )


def offered_role(role: str, inspection_only: bool) -> str | None:
    """The role whose tools the proxy lists: the session's role, the lead when it has
    none, and None (every tool, judged per call) for an inspection specialist."""
    if role:
        return role
    return None if inspection_only else "lead"


def proxy_args(socket: Path, role: str | None) -> list[str]:
    """How the joinery-registry proxy runs for one agent (``python <args>``)."""
    args = ["-m", "servers.joinery_registry.proxy", "--socket", str(socket)]
    if role:
        args.extend(["--role", role])
    if not focused_replay_enabled():
        args.append("--hide-focused-gameplay")
    return args


def proxy_config(socket: Path, role: str | None = None) -> dict[str, Any]:
    return {
        "command": sys.executable,
        "args": proxy_args(socket, role),
        "env": {"PYTHONPATH": str(ROOT)},
    }


async def stop_process(process: asyncio.subprocess.Process | None) -> None:
    if process is None or process.returncode is not None:
        return
    if sys.platform == "win32":
        from joinery.windows_process import WindowsProcessTree

        tree = await asyncio.to_thread(WindowsProcessTree, process.pid)
        waiting = False
        # Stop only the tree rooted at this owned child. This also handles a
        # provider launched by a user-installed CLI wrapper without orphaning it.
        try:
            cleanup = await asyncio.create_subprocess_exec(
                "taskkill.exe",
                "/PID",
                str(process.pid),
                "/T",
                "/F",
                stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.DEVNULL,
            )
            try:
                await asyncio.wait_for(cleanup.wait(), 5)
            except TimeoutError:
                cleanup.kill()
                await cleanup.wait()
            if process.returncode is None:
                with contextlib.suppress(ProcessLookupError):
                    process.kill()
            await process.wait()
            # taskkill returns after requesting child termination. The Node
            # wrapper can exit before its native provider has released files.
            # Busy machines (shared CI runners) can take more than 5s here.
            waiter = asyncio.create_task(asyncio.to_thread(tree.wait_and_close, 15))
            waiting = True
            try:
                await asyncio.shield(waiter)
            except asyncio.CancelledError:
                await waiter
                raise
        finally:
            if not waiting:
                tree.close()
        return
    # A process that has just ended on its own, before asyncio reaps it, leaves a group
    # macOS refuses to signal (EPERM, not ESRCH): there is nothing left to stop.
    with contextlib.suppress(ProcessLookupError, PermissionError):
        os.killpg(process.pid, signal.SIGTERM)
    try:
        await asyncio.wait_for(process.wait(), 5)
    except TimeoutError:
        with contextlib.suppress(ProcessLookupError, PermissionError):
            os.killpg(process.pid, signal.SIGKILL)
        await process.wait()
