"""Gemini CLI, opencode and Antigravity CLI ACP v1 sessions over supervised,
bidirectional JSON-RPC."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import re
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

from bridge import trail
from bridge.models import ModelChoice, route
from bridge.protocol import (
    AgentCommands,
    AgentEvent,
    Done,
    Execution,
    MessageDelta,
    Models,
    Prompt,
    SlashCommand,
    ToolActivity,
    Trail,
    Usage,
)
from bridge.provider_process import (
    StableSent,
    endpoint_choices,
    endpoint_for_session,
    offered_role,
    prompt_text,
    proxy_config,
    readonly_command,
    require_provider,
    stable_text,
    stop_process,
)
from joinery.agents import get
from joinery.api_profiles import list_public, runtime
from joinery.chat_attachments import encoded
from joinery.custom_endpoint import SessionEndpoint
from joinery.hook import shell_search, without_summary
from joinery.mcp_runtime import PolicyStop, validate_arguments
from joinery.platform_support import launch_argv
from joinery.roles import ROLE_ENV, ShellPlace
from joinery.stage_access import NO_STAGE, STAGE_ENV


def _count(source: dict[str, Any], key: str) -> int:
    value = source.get(key)
    return value if isinstance(value, int) and value > 0 else 0


#: The registry's server name, and Antigravity CLI's title for a call to one of its
#: tools once the server has loaded ("Run mcp_joinery-registry_todo_step").
_REGISTRY = "joinery-registry"
_REGISTRY_TITLE = re.compile(r"Run mcp_joinery-registry_(\w+)")


def acp_trail(calls: trail.Calls, update: dict[str, Any]) -> Trail:
    """An ACP agent's tool call (Gemini CLI, opencode, Antigravity CLI) as a line of
    the work trail: from its kind, the files it names and its raw input, its own
    title otherwise."""
    identifier = str(update.get("toolCallId", ""))
    title = str(update.get("title", "") or "")
    kind = str(update.get("kind", "") or "")
    raw = update.get("rawInput")
    args: dict[str, Any] = without_summary(raw) if isinstance(raw, dict) else {}
    server, tool = args.get("ServerName"), args.get("ToolName")
    if isinstance(server, str) and server and isinstance(tool, str) and tool:
        # Antigravity CLI's call_mcp_tool: the MCP call it makes.
        inner = without_summary(args.get("Arguments"))
        name = tool if server == _REGISTRY else f"mcp__{server}__{tool}"
        return calls.start(identifier, name, inner)
    if registry := _REGISTRY_TITLE.fullmatch(title):
        return calls.start(identifier, registry.group(1), args)
    places = [p for p in update.get("locations") or [] if isinstance(p, dict)]
    path = str(places[0].get("path", "")) if places else ""
    diffs = [
        c
        for c in update.get("content") or []
        if isinstance(c, dict) and c.get("type") == "diff"
    ]
    if isinstance(args.get("tool"), str) and "server" in args:
        return calls.start(identifier, "call_tool", args)
    if trail.tool_name(title) in trail.JOINERY or title.startswith("mcp__"):
        return calls.start(identifier, title, args)
    if kind == "edit" or diffs:
        added = removed = 0
        for diff in diffs:
            more, fewer = trail.text_size(
                str(diff.get("oldText") or ""), str(diff.get("newText") or "")
            )
            added, removed = added + more, removed + fewer
        named = path or (str(diffs[0].get("path", "")) if diffs else "")
        text = f"Editing {trail.file_name(named)}" if named else title
        return calls.start_line(
            identifier, text, file=named, added=added, removed=removed
        )
    if kind == "read" and (path or args):
        return calls.start(identifier, "read", {"path": path, **args})
    if kind == "search" and args:
        return calls.start(identifier, "grep", args)
    if kind == "execute":
        command = args.get("command") or args.get("CommandLine") or title
        return calls.start(identifier, "shell", {"command": command})
    if kind == "fetch" and args:
        return calls.start(identifier, "web_fetch", args)
    return calls.start_line(identifier, title or "Working")


def acp_commands(update: dict[str, Any]) -> AgentCommands | None:
    """An ``available_commands_update``'s commands (name, description, input hint),
    or None for any other session update."""
    if update.get("sessionUpdate") != "available_commands_update":
        return None
    found: dict[str, SlashCommand] = {}
    items = update.get("availableCommands")
    for item in items if isinstance(items, list) else []:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip().lstrip("/")
        if not name or len(name) > 64:
            continue
        given = item.get("input")
        hint = given.get("hint") if isinstance(given, dict) else ""
        found.setdefault(
            name,
            SlashCommand(
                name=name,
                description=str(item.get("description") or "")[:200],
                hint=str(hint or "")[:80],
            ),
        )
    return AgentCommands(commands=list(found.values()))


class ACPUsage:
    """Token use from agents that report it over ACP: a `usage_update` session update
    gives the context (`used` of `size`), and a prompt response's `usage` the turn's
    tokens, added to the session totals. Agents that report neither show nothing."""

    def __init__(self, model: str = "") -> None:
        # An ACP provider doesn't put a model in its usage updates, so the session
        # supplies the one it is running; otherwise every Usage would be unlabelled.
        self.model = model
        self.used = 0
        self.size = 0
        self.input = 0
        self.output = 0
        self.cached = 0

    def _event(self) -> Usage:
        return Usage(
            model=self.model,
            context_used=self.used,
            context_window=self.size,
            input_tokens=self.input,
            output_tokens=self.output,
            cached_tokens=self.cached,
        )

    def context(self, update: dict[str, Any]) -> Usage | None:
        self.used = _count(update, "used") or self.used
        self.size = _count(update, "size") or self.size
        return self._event() if self.used or self.size else None

    def turn(self, usage: object) -> Usage | None:
        if not isinstance(usage, dict):
            return None
        cached = _count(usage, "cachedReadTokens")
        self.input += _count(usage, "inputTokens") + cached
        self.output += _count(usage, "outputTokens") + _count(usage, "thoughtTokens")
        self.cached += cached
        if not self.used:
            # Without a context report, the last turn's total stands in for it.
            self.used = _count(usage, "totalTokens")
        return self._event() if self.input or self.output else None


#: Antigravity CLI's flag that approves every tool call and runs no hooks: the gate
#: would be gone, so it is never passed.
SKIP_PERMISSIONS = "--dangerously-skip-permissions"


def acp_args(agent: str, executable: str, extra: list[str]) -> list[str]:
    """The provider's ACP command; opencode 2.x rejects --standalone in `acp`."""
    if agent == "gemini":
        return [executable, *extra, "--acp"]
    if agent == "opencode":
        return [executable, *extra, "acp"]
    if agent == "antigravity":
        if SKIP_PERMISSIONS in extra:
            raise ValueError(
                f"{SKIP_PERMISSIONS} turns Antigravity CLI's hooks off; Joinery's "
                "gate needs them."
            )
        return [executable, *extra, "acp", "--disable-telemetry"]
    return [executable, *extra, "--standalone", "acp"]


class ACPSession:
    def _shell_place(self, raw: object) -> ShellPlace | None:
        """Where an ACP shell call runs, so git is held to the project's own
        repository (joinery.roles.ShellPlace); None before a project is open."""
        if not self.project.is_absolute():
            return None
        folder = ""
        if isinstance(raw, dict):
            folder = str(raw.get("cwd") or raw.get("workdir") or raw.get("Cwd") or "")
        cwd = Path(folder) if folder else self.project
        return ShellPlace(
            cwd if cwd.is_absolute() else self.project / cwd, self.project
        )

    def __init__(self, agent: str) -> None:
        self.agent = agent
        self.gateway_socket: Path | None = None
        self.project = Path()
        self.process: asyncio.subprocess.Process | None = None
        self.session_id = ""
        self.sequence = 0
        self.pending: dict[int, asyncio.Future[dict[str, Any]]] = {}
        self.events: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self.tasks: list[asyncio.Task[Any]] = []
        self.inspection_only = False
        #: The agent role the policy hook judges this provider's calls by ("" = lead).
        self.role = ""
        #: The one staged change its own shell and file tools may reach ("" = none).
        self.stage = ""
        self.model_choices: list[ModelChoice] = []
        self.current_model = ""
        self.profile_model = ""
        #: The project's custom model endpoint this session runs on (None = none).
        self.endpoint: SessionEndpoint | None = None
        self.config_options: list[dict[str, Any]] = []
        #: Each model's own thought level, seen before Joinery set one in this session:
        #: the agent keeps the last level set for the whole session (Antigravity CLI
        #: does), so its current value stops being its own choice after that.
        self.thought_defaults: dict[str, str] = {}
        self.thought_chosen = False
        #: The agent takes image content blocks (ACP promptCapabilities.image); without it
        #: attached images are listed by path in the prompt text.
        self.image_input = False
        self.load_session = False
        self.usage = ACPUsage()
        #: The session's history holds Joinery's instructions (ACP has no system
        #: prompt, so they ride on a prompt).
        self.instructed = False
        #: The agent reports how full its context is, so Joinery sees it compact.
        self.context_reported = False
        #: What this session was last sent as rules, memory and map (ADR 0056), and
        #: what the prompt being built carries.
        self._stable = StableSent()
        self._stable_now = ""

    def needs_instructions(self) -> bool:
        """Send the instructions with this prompt: the session's first, after the
        agent compacted its history, and every time when it never reports its context
        (Joinery can't tell whether they are still there) (ADR 0056)."""
        return not self.instructed or not self.context_reported

    def _context(self, update: dict[str, Any]) -> Usage | None:
        """Take a usage_update; a context that shrank means the agent compacted its
        history, which may have dropped the instructions."""
        before = self.usage.used
        usage = self.usage.context(update)
        if usage is not None:
            self.context_reported = True
            if before and self.usage.used < before:
                self.instructed = False
                self._stable.forget()
        return usage

    async def connect(self, project: Path, profile_id: str = "") -> None:
        self.endpoint = await endpoint_for_session(project, self.agent, profile_id)
        executable = (
            await require_provider(self.agent, project)
            if not profile_id
            else self.agent
        )
        env = dict(os.environ)
        if self.gateway_socket is not None:
            # The policy hook reports a Rule Zero stop to the chat host here.
            env["JOINERY_POLICY_ENDPOINT"] = str(self.gateway_socket)
        if self.inspection_only:
            env["JOINERY_INSPECTION_ONLY"] = "1"
        if self.role:
            env[ROLE_ENV] = self.role
        env[STAGE_ENV] = self.stage or NO_STAGE
        extra: list[str] = []
        if profile_id:
            driver, extra, values = runtime(profile_id)
            if driver != self.agent:
                raise ValueError("Select the API profile's configured provider.")
            env.update(values)
            self.profile_model = str(
                next(p for p in list_public() if p["id"] == profile_id)["model"]
            )
        elif self.endpoint is not None:
            self.endpoint.apply(env)
            extra = list(self.endpoint.args)
        self.project = project.resolve()
        if self.gateway_socket is None:
            raise ValueError(
                "Connect the project gateway before starting the provider."
            )
        args = acp_args(self.agent, executable, extra)
        self.process = await asyncio.create_subprocess_exec(
            *readonly_command(launch_argv(args[0], args[1:]), project),
            cwd=project,
            env=env,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            start_new_session=os.name != "nt",
            limit=16_000_000,
        )
        assert self.process.stderr
        self.tasks = [
            asyncio.create_task(self._read()),
            asyncio.create_task(self.process.stderr.read()),
        ]
        try:
            initialized = await self.request(
                "initialize",
                {
                    "protocolVersion": 1,
                    "clientCapabilities": {},
                    "clientInfo": {"name": "joinery", "version": "1"},
                },
            )
            if initialized.get("protocolVersion") != 1:
                raise ValueError(
                    "This provider does not speak the supported ACP protocol version."
                )
            capabilities = initialized.get("agentCapabilities") or {}
            prompts = capabilities.get("promptCapabilities") or {}
            self.image_input = bool(prompts.get("image"))
            # The agent can reopen a saved session (ACP session/load).
            self.load_session = bool(capabilities.get("loadSession"))
            await self.new_session()
        except BaseException:
            await self.close()
            raise

    def _mcp_servers(self) -> list[dict[str, Any]]:
        assert self.gateway_socket is not None
        config = proxy_config(
            self.gateway_socket, offered_role(self.role, self.inspection_only)
        )
        config["name"] = "joinery-registry"
        config["env"] = [
            {"name": key, "value": value} for key, value in config["env"].items()
        ]
        return [config]

    def _adopt(self, session: dict[str, Any]) -> None:
        """Take the models and options a new or loaded session reports."""
        models = session.get("models") or {}
        self.current_model = str(models.get("currentModelId") or "")
        self.model_choices = [
            ModelChoice(
                id=str(m["modelId"]),
                name=str(m.get("name") or m["modelId"]),
                is_default=m["modelId"] == self.current_model,
            )
            for m in models.get("availableModels", [])
        ]
        self.thought_defaults, self.thought_chosen = {}, False
        self.load_config(session.get("configOptions", []))
        self.usage = ACPUsage(self.current_model)

    async def new_session(self) -> None:
        """A fresh ACP session in the same agent process, for a new chat."""
        session = await self.request(
            "session/new",
            {"cwd": str(self.project), "mcpServers": self._mcp_servers()},
        )
        self.session_id = str(session["sessionId"])
        self._adopt(session)
        self.instructed = self.context_reported = False

    @property
    def handle(self) -> str:
        """The ACP session id to load this conversation with."""
        return self.session_id

    async def resume(self, handle: str) -> bool:
        """Reopen a saved session with session/load when the agent advertises
        loadSession. The agent replays the history as updates first; those are already
        on screen, so they are dropped. False when it can't."""
        if not handle or not self.load_session or self.process is None:
            return False
        try:
            session = await self.request(
                "session/load",
                {
                    "sessionId": handle,
                    "cwd": str(self.project),
                    "mcpServers": self._mcp_servers(),
                },
                120,
            )
        except (RuntimeError, ConnectionError, TimeoutError, OSError):
            return False
        finally:
            while not self.events.empty():
                self.events.get_nowait()
        self.session_id = handle
        self._adopt(session if isinstance(session, dict) else {})
        # Its history holds them; until the agent reports its context they go again.
        self.instructed, self.context_reported = True, False
        return True

    async def models(self) -> list[ModelChoice]:
        return self.model_choices

    @staticmethod
    def values(option: dict[str, Any]) -> list[dict[str, str]]:
        values = []
        for group in option.get("options", []):
            for entry in group.get("options", [group]):
                if isinstance(entry.get("value"), str):
                    values.append(
                        {
                            "id": entry["value"],
                            "name": str(entry.get("name") or entry["value"]),
                        }
                    )
        return values

    def config(self, category: str) -> dict[str, Any] | None:
        return next(
            (
                item
                for item in self.config_options
                if item.get("type") == "select"
                and (item.get("category") or item.get("id")) == category
            ),
            None,
        )

    def load_config(self, options: list[dict[str, Any]]) -> None:
        self.config_options = options
        model = self.config("model")
        thought = self.config("thought_level")
        self.model_choices = [
            choice.model_copy(update={"efforts": (), "default_effort": ""})
            for choice in self.model_choices
        ]
        if model:
            self.current_model = str(model.get("currentValue") or "")
            self.model_choices = [
                ModelChoice(
                    id=value["id"],
                    name=value["name"],
                    is_default=value["id"] == self.current_model,
                )
                for value in self.values(model)
            ]
        if thought:
            # The current model's levels: the agent lists no other model's.
            levels = tuple(value["id"] for value in self.values(thought))
            current = str(thought.get("currentValue") or "")
            if not self.thought_chosen:
                self.thought_defaults.setdefault(self.current_model, current)
            first = next(iter(self.thought_defaults.values()), current)
            default = self.thought_defaults.get(self.current_model) or (
                first if first in levels else current
            )
            self.model_choices = [
                choice.model_copy(update={"efforts": levels, "default_effort": default})
                for choice in self.model_choices
            ]
        if self.profile_model:
            self.model_choices = [
                choice
                for choice in self.model_choices
                if choice.id in {self.profile_model, "joinery/" + self.profile_model}
            ]
        if self.endpoint is not None:
            # Exactly the endpoint's models, with the efforts the agent offers.
            offered = {c.id.removeprefix("joinery/"): c for c in self.model_choices}
            self.model_choices = [
                own.model_copy(
                    update={
                        "efforts": offered[own.id].efforts,
                        "default_effort": offered[own.id].default_effort,
                    }
                )
                if own.id in offered
                else own
                for own in endpoint_choices(self.endpoint)
            ]

    async def set_config(self, option: dict[str, Any], value: str) -> None:
        if value not in {entry["id"] for entry in self.values(option)}:
            raise ValueError(
                "This provider no longer offers the selected configuration value."
            )
        if option.get("currentValue") != value:
            result = await self.request(
                "session/set_config_option",
                {
                    "sessionId": self.session_id,
                    "configId": option["id"],
                    "value": value,
                },
            )
            self.load_config(result.get("configOptions", self.config_options))
            accepted = next(
                (
                    item
                    for item in self.config_options
                    if item.get("id") == option["id"]
                ),
                None,
            )
            if accepted is None or accepted.get("currentValue") != value:
                raise ValueError(
                    "The provider did not accept the requested model or reasoning setting."
                )

    async def _write(self, value: dict[str, Any]) -> None:
        if (
            self.process is None
            or self.process.stdin is None
            or self.process.returncode is not None
        ):
            raise ConnectionError("The provider process is no longer connected.")
        self.process.stdin.write((json.dumps(value) + "\n").encode())
        await self.process.stdin.drain()

    async def request(
        self, method: str, params: dict[str, Any], timeout: int = 60
    ) -> dict[str, Any]:
        self.sequence += 1
        identifier = self.sequence
        future: asyncio.Future[dict[str, Any]] = (
            asyncio.get_running_loop().create_future()
        )
        self.pending[identifier] = future
        try:
            await self._write(
                {"jsonrpc": "2.0", "id": identifier, "method": method, "params": params}
            )
            return await asyncio.wait_for(future, timeout)
        finally:
            self.pending.pop(identifier, None)

    async def _read(self) -> None:
        assert self.process and self.process.stdout
        try:
            while line := await self.process.stdout.readline():
                try:
                    data = json.loads(line)
                except ValueError:
                    # A CLI may print a banner before the first protocol frame.
                    continue
                if not isinstance(data, dict):
                    continue
                if "method" in data and "id" in data:
                    await self._client_request(data)
                elif "method" in data:
                    await self.events.put(data)
                elif data.get("id") in self.pending:
                    future = self.pending[data["id"]]
                    if not future.done():
                        if "error" in data:
                            future.set_exception(
                                RuntimeError(
                                    str(
                                        data["error"].get(
                                            "message", "Provider protocol error"
                                        )
                                    )
                                )
                            )
                        else:
                            future.set_result(data.get("result", {}))
        except (OSError, ValueError, RuntimeError) as exc:
            for future in self.pending.values():
                if not future.done():
                    future.set_exception(RuntimeError(str(exc)))
        finally:
            for future in self.pending.values():
                if not future.done():
                    future.set_exception(ConnectionError("Provider connection closed."))

    async def _client_request(self, data: dict[str, Any]) -> None:
        if data["method"] != "session/request_permission":
            await self._write(
                {
                    "jsonrpc": "2.0",
                    "id": data["id"],
                    "error": {
                        "code": -32601,
                        "message": "Use the project gateway for document operations.",
                    },
                }
            )
            return
        params = data.get("params", {})
        call = params.get("toolCall", {})
        allowed = False
        try:
            raw = call.get("rawInput", {})
            # Antigravity CLI's summary of the call is no argument of it.
            validate_arguments(
                {k: v for k, v in raw.items() if k != "toolSummary"}
                if isinstance(raw, dict)
                else raw
            )
            title = str(call.get("title", "")).replace("_", "-")
            # Antigravity CLI's call_mcp_tool names the server only in its input.
            server = raw.get("ServerName") if isinstance(raw, dict) else ""
            allowed = (
                call.get("kind") in {"read", "search"}
                or "joinery-registry" in title
                or server == _REGISTRY
                or (
                    call.get("kind") == "execute"
                    and shell_search(raw, self._shell_place(raw))
                )
            )
        except PolicyStop as exc:
            await self.events.put(
                {"method": "joinery/stop", "params": {"reason": str(exc)}}
            )
        options = params.get("options", [])
        option = next(
            (
                o
                for o in options
                if o.get("kind") == ("allow_once" if allowed else "reject_once")
            ),
            None,
        )
        outcome = (
            {"outcome": "selected", "optionId": option["optionId"]}
            if option
            else {"outcome": "cancelled"}
        )
        await self._write(
            {"jsonrpc": "2.0", "id": data["id"], "result": {"outcome": outcome}}
        )

    def prompt_blocks(self, prompt: Prompt) -> list[dict[str, Any]]:
        """The ACP prompt: the text, then each attached image when the agent takes images."""
        inline = self.image_input and bool(prompt.attachments)
        instructions = self.needs_instructions()
        # The rules, memory and map go again exactly when the instructions do: on the
        # session's first prompt, after the agent compacted, and every time for an
        # agent that never says how full its context is. Otherwise, unchanged, they
        # are in the session already and only the turn is sent.
        stable = stable_text(prompt, self.agent)
        self._stable_now = stable
        text = prompt_text(
            prompt,
            images_inline=inline,
            instructions=instructions,
            agent=self.agent,
            inspection_only=self.inspection_only,
            known="" if instructions else self._stable.known(self.session_id, stable),
            stable=stable,
        )
        blocks: list[dict[str, Any]] = [{"type": "text", "text": text}]
        if inline:
            for path in prompt.attachments:
                media, data = encoded(Path(path))
                blocks.append({"type": "image", "mimeType": media, "data": data})
        return blocks

    async def send(self, prompt: Prompt) -> AsyncIterator[AgentEvent]:
        if not self.session_id:
            raise ValueError("The provider session is not connected.")
        wanted = prompt.model
        if self.endpoint is not None and wanted in self.endpoint.models:
            # The agent knows the endpoint's model as its provider's.
            wanted = "joinery/" + wanted
        if wanted and wanted != self.current_model:
            model = self.config("model")
            if model:
                await self.set_config(model, wanted)
            else:
                await self.request(
                    "session/set_model",
                    {"sessionId": self.session_id, "modelId": wanted},
                )
            self.current_model = wanted
        # Every usage update of this turn is labelled with the model it runs. A
        # session with no config options has no Execution event, so its current
        # model id from session/new is the fallback.
        self.usage.model = self.current_model
        if self.config_options:
            choice, effort, mode = route(
                prompt.selection.model_copy(update={"model": prompt.model}),
                prompt.routed_text(),
                self.model_choices,
                family_hints=get(self.agent).model_family_hints,
            )
            thought = self.config("thought_level")
            if thought and effort:
                if thought.get("currentValue") != effort:
                    self.thought_chosen = True
                await self.set_config(thought, effort)
            self.usage.model = choice.id
            yield Models(models=self.model_choices)
            yield Execution(model=choice.id, name=choice.name, effort=effort, mode=mode)
        # Off the event loop: the project map walks every file meanwhile.
        blocks = await asyncio.to_thread(self.prompt_blocks, prompt)
        task = asyncio.create_task(
            self.request(
                "session/prompt",
                {"sessionId": self.session_id, "prompt": blocks},
                1800,
            )
        )
        self.instructed = True
        self._stable.sent(self.session_id, self._stable_now)
        streamed = False
        #: The next words start a message of their own (the first after a step).
        fresh = True
        trail_calls = trail.Calls(self.project)
        #: The agent's thinking since its last step, said as one line before the next.
        thinking: list[str] = []
        try:
            while not task.done() or not self.events.empty():
                next_event = asyncio.create_task(self.events.get())
                done, _ = await asyncio.wait(
                    {next_event, task}, return_when=asyncio.FIRST_COMPLETED
                )
                if next_event not in done:
                    next_event.cancel()
                    await asyncio.gather(next_event, return_exceptions=True)
                    continue
                event = next_event.result()
                if event["method"] == "joinery/stop":
                    await self.cancel()
                    raise PolicyStop(event["params"]["reason"])
                update = event.get("params", {}).get("update", {})
                if update.get("sessionUpdate") == "config_option_update":
                    self.load_config(update.get("configOptions", []))
                    yield Models(models=self.model_choices)
                if (offered := acp_commands(update)) is not None:
                    yield offered
                kind = update.get("sessionUpdate")
                if kind == "agent_thought_chunk":
                    thinking.append(str(update.get("content", {}).get("text", "")))
                    continue
                if thinking and kind in {"agent_message_chunk", "tool_call"}:
                    if line := trail.thinking("".join(thinking)):
                        yield line
                        fresh = True
                    thinking.clear()
                if kind == "tool_call":
                    # The words after a step are a message of their own, never
                    # glued to the ones before it.
                    fresh = True
                    yield acp_trail(trail_calls, update)
                elif kind == "tool_call_update" and update.get("status") in {
                    "completed",
                    "failed",
                }:
                    ended = trail_calls.end(
                        str(update.get("toolCallId", "")),
                        update.get("status") == "completed",
                        [update.get("content"), update.get("rawOutput")],
                    )
                    if ended is not None:
                        yield ended
                if (
                    update.get("sessionUpdate") == "agent_message_chunk"
                    and update.get("content", {}).get("type") == "text"
                ):
                    yield MessageDelta(
                        text=str(update["content"]["text"]),
                        new_message=fresh or not streamed,
                    )
                    fresh = False
                    streamed = True
                elif update.get("sessionUpdate") == "tool_call":
                    yield ToolActivity(
                        server=self.agent, tool=str(update.get("title", "tool"))
                    )
                elif (
                    update.get("sessionUpdate") == "usage_update"
                    and (usage := self._context(update)) is not None
                ):
                    yield usage
            response = await task
            for ended in trail_calls.end_all():
                yield ended
            if (usage := self.usage.turn(response.get("usage"))) is not None:
                yield usage
            yield Done(ok=response.get("stopReason") == "end_turn")
        finally:
            if not task.done():
                await self.cancel()
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)

    async def cancel(self) -> None:
        if self.session_id and self.process and self.process.returncode is None:
            with contextlib.suppress(OSError, RuntimeError):
                await self._write(
                    {
                        "jsonrpc": "2.0",
                        "method": "session/cancel",
                        "params": {"sessionId": self.session_id},
                    }
                )

    async def close(self) -> None:
        await self.cancel()
        await stop_process(self.process)
        for task in self.tasks:
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)
        self.tasks.clear()
