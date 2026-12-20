"""Framed local chat transport used by the editor's polled native pipes."""

from __future__ import annotations

import asyncio
import contextlib
import getpass
import json
import os
import re
import sys
import threading
import time
import uuid
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any, BinaryIO, Protocol

from bridge import (
    compaction,
    connect_errors,
    cut,
    mixer_save,
    play_evidence,
    remember,
    scene_variant,
    tidy,
)
from bridge.chat_record import ChatRecorder
from bridge.check_runner import Checks
from bridge.crew import NO_FREE_TURN, Crew
from bridge.designer import Designer
from bridge.early_input import EarlyInput, connect_or_end
from bridge.error_fixer import ErrorFixer
from bridge.host import Bridge
from bridge.idle_queue import IdleQueue
from bridge.instructions import expand_command, time_budget_note
from bridge.match_runner import MatchRun
from bridge.model_catalog import catalog_event
from bridge.models import Selection
from bridge.playtester import Playtester, gameplay_change
from bridge.protocol import Done, EditorAction, Message, Prompt, Usage
from bridge.provider_switch import ProviderSwitch
from bridge.remote_channel import Inputs, Origin, RemoteChannel
from bridge.reviewer import Debugger, ReviewAgent
from bridge.sound_pass import SoundPassRun
from bridge.specialists import Specialists
from bridge.steps import StepRun
from bridge.turn_runner import run_turn, settle_compaction, stopping
from bridge.variants import Variants, parse_command
from joinery import (
    art_approval,
    background,
    bible_lint,
    blueprints,
    brief,
    chat_attachments,
    chats,
    complex_models,
    done_when,
    idle_runs,
    look_preview,
    machine_health,
    origin_record,
    playtest,
    playtest_gate,
    session_summary,
)
from joinery.agents import display_name
from joinery.agents import get as get_agent
from joinery.art_approval import approve, review
from joinery.authoring import run_offline
from joinery.claims import parallel_limit
from joinery.debugging import debug_request
from joinery.editor_ops import validate_edit
from joinery.gateway import ProjectGateway, waiting_note
from joinery.gateway_rpc import GatewayRPC
from joinery.platform_support import ProcessWatch
from joinery.remote.actions import route as remote_route
from joinery.remote.handoff import take_over
from joinery.remote.service import host_wants_server
from joinery.remote.store import enabled as remote_enabled
from joinery.routing import routing_settings
from joinery.timing import TurnTiming
from joinery.turn import TurnController
from joinery.wiring import refresh_gate

#: The open chat's recorder while a host serves; it sees every event the sidebar does.
_recorder: ChatRecorder | None = None
#: Joinery Remote's channel while Remote is on (ADR 0093); devices see every event too.
_remote: RemoteChannel | None = None
#: Messages the editor sends by itself: they don't mean the user is at the keyboard.
QUIET_KINDS = frozenset(
    {
        "editor_result",
        "editor_view_result",
        "models_request",
        "when_quiet",
        "remote_ack",
        "editor_focus",
    }
)
#: How often the host looks whether Remote was turned on or off (seconds).
REMOTE_POLL_SECONDS = 3.0
#: Fixes and checks that may wait until the user is away (ADR 0072).
UNHURRIED = frozenset({"match_fix", "check_fix", "design_start"})


def emit(event: dict[str, Any]) -> None:
    print(json.dumps(event), flush=True)
    if _recorder is not None:
        _recorder.observe(event)
    if _remote is not None:
        _remote.publish(event)


def to_editor(event: dict[str, Any]) -> None:
    """An event for the sidebar alone: no device and no chat record sees it."""
    print(json.dumps(event), flush=True)


_VIA = re.compile(r"remote:[A-Za-z0-9_]{1,40}")


def decided_via(data: dict[str, Any]) -> str:
    """How a decision line came: ``remote:<device id>`` from a paired device, else ""."""
    via = str(data.get("decided_via", "") or "")
    return via if _VIA.fullmatch(via) else ""


def decided_from(data: dict[str, Any]) -> str:
    """The paired device a decision line names ("" from the editor's own click)."""
    return " ".join(str(data.get("decided_from", "") or "").split())[:60]


@contextlib.contextmanager
def deciding_from(lane: ProjectGateway, data: dict[str, Any]) -> Iterator[None]:
    """Name the device on the change being decided, for its history and Timeline
    entry, for this one decision only: a decision that fails leaves no name behind
    for a later one (an editor's own, a variant's pick) to be credited with."""
    tx = lane.transaction
    if tx is None or tx.id != str(data.get("transaction_id", "")):
        yield
        return
    tx.decided_from = decided_from(data)
    tx.decided_via = decided_via(data)
    try:
        yield
    finally:
        tx.decided_from = ""
        tx.decided_via = ""


_FEATURE_OFFER = re.compile(r"\s*Add (?:it|them) with (/feature add [a-z0-9-]+)\?")


def game_suggestions(project: Path) -> dict[str, Any]:
    """Features the game brief asks for that the game doesn't have yet, as one-line offers.

    Only offers: the sidebar shows them one at a time and runs nothing until the user
    chooses, and then only the plan (`/feature add <id>`), never the change itself.
    """
    try:
        lines = brief.consistency(project, blueprints.project_game(project))
    except (OSError, ValueError):
        lines = []
    items: list[dict[str, str]] = []
    for line in lines:
        found = _FEATURE_OFFER.search(line)
        if found is None:
            continue
        text = line[: found.start()].strip()
        items.append({"text": text, "command": found.group(1)})
    return {"kind": "suggestions", "items": items}


def art_review_event(project: Path) -> dict[str, Any]:
    """The art direction for the review page: the bible's exact bytes and hash, plus
    its format version, palette roles (hex), reference board, open sections, the
    one-line suggestions from the lint, and the day it was approved. When a waiting
    change edits the look, that version (``art_approval.pending``): the one the
    asset gate judges, with what changed since the approved one."""
    event: dict[str, Any] = dict(review(project))
    root = project
    if event.get("source") == "change":
        root = (
            project
            / ".joinery/transactions"
            / str(event.get("transaction_id", ""))
            / "stage"
        )
        kept = art_approval.kept_look_edit(project, str(event["transaction_id"]))
        # Only the gate's own kept edit is kept by Approve; any other change is
        # accepted in Review as usual.
        event["keep"] = kept is not None
    try:
        report = bible_lint.summary(root)
    except (OSError, ValueError):
        report = {}
    event["version"] = int(report.get("version", 0) or 0)
    event.update(look_preview.look(root, report))
    event["gaps"] = [
        {
            "section": str(gap.get("section", "")),
            "heading": str(gap.get("heading", "")),
            "required": bool(gap.get("required", False)),
        }
        for gap in report.get("gaps", [])
    ]
    event["suggestions"] = [str(line) for line in report.get("suggestions", [])]
    event["approved_on"] = (
        art_approval.approved_on(project) if event["approved"] else ""
    )
    return event


def _approver(origin: Origin | None) -> tuple[str, str, str]:
    """Who approves, as the record says it: the user at this machine, or the user
    on their paired phone (its name and ``remote:<id>``). (by, via, device)"""
    user = getpass.getuser()
    if origin is None or origin.internal:
        return user, "", ""
    return (
        f"{user} (from {origin.device_name})",
        f"remote:{origin.device_id}",
        origin.device_name,
    )


def approve_look(
    project: Path, data: dict[str, Any], origin: Origin | None
) -> dict[str, Any]:
    """Record the user's approval of the look they were shown (its hash), and keep
    the gate's kept edit when that is what they approved. Returns ``art_approved``."""
    expected = str(data.get("sha256", ""))
    if not expected:
        raise ValueError("Review the art direction before approving it.")
    by, via, device = _approver(origin)
    waiting = art_approval.pending(project)
    approve(
        project,
        by,
        expected,
        allow_open=bool(data.get("allow_open")),
        via=via,
        device=device,
    )
    event: dict[str, Any] = {"kind": "art_approved", "sha256": expected}
    if device:
        event["from"] = device
    if waiting is not None and waiting["sha256"] == expected:
        kept = art_approval.kept_look_edit(project, str(waiting["transaction_id"]))
        if kept is not None:
            # Approve and keep: the gate's kept edit is the look the user approved.
            kept.accept()
            event["kept"] = kept.id
    return event


def record_origins(
    project: Path, data: dict[str, Any], origin: Origin | None
) -> dict[str, Any]:
    """The user's record of where files with no recorded origin came from
    (joinery.origin_record), from the app or a paired phone."""
    paths = data.get("paths")
    if not isinstance(paths, list) or not all(isinstance(p, str) for p in paths):
        raise ValueError("Choose the files to record.")
    by, _via, device = _approver(origin)
    done = origin_record.record(
        project,
        paths,
        by,
        note=str(data.get("note", "") or ""),
        reference=bool(data.get("reference", True)),
        expected=str(data.get("sha256", "")),
    )
    if device:
        done["from"] = device
    return done


def editor_view(project: Path, result: dict[str, Any]) -> dict[str, Any]:
    """The sidebar's answer to a view request, checked: the screenshot must be one it saved
    under the attachment folder. Returns {path, view, width, height, camera}."""
    if not result.get("success"):
        raise ValueError(
            str(result.get("message") or "The editor view could not be captured.")
        )
    (path,) = chat_attachments.validate(project, [str(result.get("path", ""))])
    camera = result.get("camera")
    return {
        "path": path,
        "view": str(result.get("view", "")),
        "width": int(result.get("width", 0) or 0),
        "height": int(result.get("height", 0) or 0),
        "camera": camera if isinstance(camera, dict) else {},
        "note": "A screenshot of the user's editor for context, not an asset.",
    }


class ThreadInput:
    """Read synchronous Windows anonymous stdin pipes without blocking asyncio.

    Godot uses CreatePipe, not overlapped named pipes. Proactor connect_read_pipe
    cannot safely register those handles. This daemon owns no editor state and
    exits on EOF; shutdown never waits for a blocked executor thread.
    """

    def __init__(self, stream: BinaryIO, reader: asyncio.StreamReader) -> None:
        self.closed = threading.Event()
        loop = asyncio.get_running_loop()

        def deliver(callback: Callable[..., None], *values: Any) -> None:
            def call() -> None:
                # Closed meanwhile (the editor is gone): the reader has its EOF.
                if not self.closed.is_set():
                    callback(*values)

            if not self.closed.is_set():
                with contextlib.suppress(RuntimeError):
                    loop.call_soon_threadsafe(call)

        def pump() -> None:
            try:
                while not self.closed.is_set():
                    line = stream.readline(1_000_001)
                    if len(line) > 1_000_000:
                        deliver(
                            reader.set_exception,
                            ValueError("Chat input exceeds the message size limit."),
                        )
                        return
                    if not line:
                        deliver(reader.feed_eof)
                        return
                    deliver(reader.feed_data, line)
            except OSError:
                deliver(reader.set_exception, ConnectionError("Chat input closed."))

        self.thread = threading.Thread(target=pump, name="joinery-stdin", daemon=True)
        self.thread.start()

    def close(self) -> None:
        self.closed.set()


class InputTransport(Protocol):
    def close(self) -> None: ...


def children_read_nothing() -> bool:
    """Windows: make NUL the standard input children inherit; True when it is.

    The reader thread waits in a synchronous ReadFile on the editor's pipe, and
    Windows serialises synchronous I/O on one pipe object. A child started with an
    inherited stdin (git, docker, a tool) would share that pipe and hang as it
    starts, until the editor next writes. The thread keeps reading the pipe itself;
    only what a new process inherits changes.
    """
    import ctypes
    import importlib

    try:
        native: Any = ctypes  # WinDLL exists only on Windows.
        msvcrt: Any = importlib.import_module("msvcrt")
        kernel = native.WinDLL("kernel32", use_last_error=True)
        kernel.SetStdHandle.argtypes = [ctypes.c_uint32, ctypes.c_void_p]
        kernel.SetStdHandle.restype = ctypes.c_int
        null = os.open(os.devnull, os.O_RDONLY)  # Open for the host's lifetime.
        std_input = 0xFFFFFFF6  # STD_INPUT_HANDLE, (DWORD)-10
        return bool(kernel.SetStdHandle(std_input, msvcrt.get_osfhandle(null)))
    except (AttributeError, ImportError, OSError):
        return False


async def input_reader(stream: BinaryIO) -> tuple[asyncio.StreamReader, InputTransport]:
    reader = asyncio.StreamReader(limit=1_000_000)
    if os.name == "nt":
        children_read_nothing()
        return reader, ThreadInput(stream, reader)
    transport, _ = await asyncio.get_running_loop().connect_read_pipe(
        lambda: asyncio.StreamReaderProtocol(reader), stream
    )
    return reader, transport


#: How often the host looks whether the editor that started it still runs.
EDITOR_POLL_SECONDS = 1.0


async def end_with_editor(
    editor_pid: int, reader: asyncio.StreamReader, transport: InputTransport
) -> None:
    """End the editor's input once the editor process is gone, as its EOF would.

    An editor that crashes may never close this pipe: a game it ran inherited the
    pipe's other end and keeps it open. The host then ends the same way it does on
    EOF and stops everything it started. Only looks at the editor, never signals it.
    """
    watch = ProcessWatch(editor_pid)
    try:
        while watch.alive():
            await asyncio.sleep(EDITOR_POLL_SECONDS)
    finally:
        watch.close()
    transport.close()
    reader.feed_eof()


async def serve(
    project: Path,
    agent_id: str,
    profile_id: str = "",
    keep_reviews: bool = False,
    editor_pid: int = 0,
) -> int:
    """``keep_reviews``: a headless run (``joinery run``, ADR 0077) keeps the changes
    still waiting for review when it closes, for the user to decide later.
    ``editor_pid``: the editor that started this host; the host ends with it."""
    global _recorder
    recorder = _recorder = ChatRecorder(project, agent_id, profile_id)
    try:
        return await _serve(
            project, agent_id, profile_id, recorder, keep_reviews, editor_pid
        )
    finally:
        _recorder = None


async def _serve(
    project: Path,
    agent_id: str,
    profile_id: str,
    recorder: ChatRecorder,
    keep_reviews: bool = False,
    editor_pid: int = 0,
) -> int:
    bridge: Bridge | None = None
    active: asyncio.Task[None] | None = None
    #: The agent's name as the user knows it, for the sidebar's words ("Claude Code").
    agent_name = display_name(agent_id)
    specialists: Specialists | None = None
    crew: Crew | None = None
    step_run: StepRun | None = None
    idle: IdleQueue | None = None
    variants: Variants | None = None
    playtester: Playtester | None = None
    designer: Designer | None = None
    fixer: ErrorFixer | None = None
    matcher: MatchRun | None = None
    checks: Checks | None = None
    sounder: SoundPassRun | None = None
    #: Another agent carrying a request on after a quota error (ADR 0080).
    switch: ProviderSwitch | None = None
    #: The last request's model choice, which the tasks it starts use too.
    selection: dict[str, Any] = {}
    global _remote
    #: Joinery Remote's channel while Remote is on, and the input loop it feeds.
    remote: RemoteChannel | None = None
    remote_watch: asyncio.Task[None] | None = None
    inputs: Inputs | None = None
    #: The editor's input, read from the start: lines that come while a helper's host
    #: still has the project are kept for the loop (joinery.remote.handoff).
    reader: asyncio.StreamReader | None = None
    transport: InputTransport | None = None
    early: EarlyInput | None = None
    editor_watch: asyncio.Task[None] | None = None
    if editor_pid > 0:
        try:
            reader, transport = await input_reader(sys.stdin.buffer)
        except (OSError, ValueError) as exc:
            emit(connect_errors.event(agent_id, agent_name, exc))
            return 1
        early = EarlyInput(reader)
        editor_watch = asyncio.create_task(
            end_with_editor(editor_pid, reader, transport)
        )
        # A host the always-on helper started for a phone holds the project: it hands
        # over to this editor once quiet, or at once if the user stops the phone's
        # request from the sidebar. The editor's lines meanwhile wait in `early`.
        await take_over(project, emit, editor=early)
        if early.shutdown is not None or early.ended:
            transport.close()
            editor_watch.cancel()
            await asyncio.gather(editor_watch, return_exceptions=True)
            return 0
    try:
        gateway = ProjectGateway(project)
    except (OSError, ValueError) as exc:
        emit(connect_errors.event(agent_id, agent_name, exc))
        if transport is not None:
            transport.close()
        if editor_watch is not None:
            editor_watch.cancel()
            await asyncio.gather(editor_watch, return_exceptions=True)
        return 1
    gateway.keep_reviews = keep_reviews
    # A headless run never loses applied work: a change it stopped in waits too.
    gateway.keeps_unfinished = keep_reviews
    gateway.on_kept = emit
    editor_calls: dict[str, asyncio.Future[dict[str, Any]]] = {}
    gateway.progress = lambda text: emit({"kind": "progress", "text": text})
    gateway.health = machine_health.checker(project)
    gateway.tests_report = emit
    # An asset as it is made in its tool: live frames on the trail (ADR 0096).
    gateway.asset_progress = emit
    # "Lock it?" before Journeyman first edits a binary (ADR 0100 §8).
    gateway.team_event = emit
    controller = TurnController(gateway, emit, agent_id)
    session_start = time.time()

    async def live_edit(
        lane: ProjectGateway,
        turn: TurnController,
        payload: dict[str, Any],
        owner: str = "",
    ) -> dict[str, Any]:
        """One live edit of the scene on screen, by the chat's request or a task."""
        context = lane.editor_context
        known = json.loads(context.get("selection_instances", "{}"))
        edit = validate_edit(project, payload, tuple(known), context)
        if not owner and (active is None or active.done()):
            raise ValueError("Editor actions require an active user request.")
        scene = turn.admit_live_edit(context)
        request_id = uuid.uuid4().hex
        future: asyncio.Future[dict[str, Any]] = (
            asyncio.get_running_loop().create_future()
        )
        ok = False
        try:
            payload = edit.model_dump(mode="json")
            # A model made in this change is loaded from its stage (ADR 0055).
            staged = await lane.staged_files(payload)
            editor_calls[request_id] = future
            emit(
                EditorAction(
                    request_id=request_id,
                    payload=payload,
                    context=context,
                    targets=tuple(known),
                    owner=owner,
                    staged=staged,
                ).model_dump()
            )
            result = await asyncio.wait_for(future, 30)
            ok = bool(result.get("success"))
            if ok and edit.notes:
                # What the edit did that the user should hear ("placed beside ...").
                result = {**result, "notes": [*result.get("notes", []), *edit.notes]}
            return result
        finally:
            turn.record_live_edit(scene, ok, edit.model_dump(mode="json"))
            editor_calls.pop(request_id, None)

    async def edit_scene(payload: dict[str, Any]) -> dict[str, Any]:
        return await live_edit(gateway, controller, payload)

    gateway.edit_scene = edit_scene
    view_calls: dict[str, asyncio.Future[dict[str, Any]]] = {}

    async def view_editor() -> dict[str, Any]:
        """Ask the sidebar for a screenshot of the editor's viewport (read-only)."""
        if (active is None or active.done()) and not (crew and crew.working()):
            raise ValueError("Looking at the editor requires an active user request.")
        request_id = uuid.uuid4().hex
        future: asyncio.Future[dict[str, Any]] = (
            asyncio.get_running_loop().create_future()
        )
        view_calls[request_id] = future
        emit({"kind": "editor_view", "request_id": request_id})
        try:
            return editor_view(project, await asyncio.wait_for(future, 15))
        finally:
            view_calls.pop(request_id, None)

    gateway.view_editor = view_editor

    #: The Rule Zero stop under way, if any: every agent stops once, however many of
    #: them hit it.
    halt: asyncio.Task[None] | None = None

    async def policy_stop(reason: str) -> None:
        # A Rule Zero stop in any agent stops every agent: no task routes around it.
        # The stop runs as a task of its own: one that began in a task it stops (a
        # match run's typed call) still stops the rest, and another agent's stop
        # while it runs waits for it instead of stopping and saying it all again.
        nonlocal halt
        if halt is None or halt.done():
            halt = background.spawn(stop_every_agent(reason), name="policy-stop")
        await asyncio.shield(halt)

    async def stop_every_agent(reason: str) -> None:
        lead = active if active is not None and not active.done() else None
        if lead is not None:
            # The chat's own turn first, at once, as Stop does it: its gateway
            # refuses every call and what its provider says is dropped, so it
            # neither changes its stage nor ends its turn (submitting its change)
            # while the other agents, each a process to end, are stopped.
            stopping(controller)
            if rpc_server is not None and not rpc_server.stop_reason:
                rpc_server.stop_reason = reason
        try:
            if switch is not None:
                await switch.cancel()
            if bridge is not None:
                with contextlib.suppress(Exception):
                    await bridge.cancel()
        finally:
            if lead is not None:
                lead.cancel()
        if lead is not None:
            await asyncio.gather(lead, return_exceptions=True)
        await controller.cancel("stopped")
        if matcher is not None:
            await matcher.stop()
        if checks is not None:
            for run in checks.runs.values():
                await run.stop()
        if sounder is not None:
            await sounder.stop()
        if crew is not None:
            await crew.stop_all()
        if playtester is not None:
            await playtester.stop()
        if designer is not None:
            await designer.stop()
        emit(
            Message(
                text="Stopped by project policy: " + reason, level="warn"
            ).model_dump()
        )
        emit(Done(ok=False).model_dump())

    def emit_task(event: dict[str, Any]) -> None:
        emit(event)

    def task_prompt(data: dict[str, Any] | None = None) -> Prompt:
        """A task's prompt context: the user's own (Run alongside) or the lead's."""
        if data is None:
            return Prompt(
                text="",
                project_dir=str(project),
                target_context=gateway.target_context,
                editor_context=dict(gateway.editor_context),
                selection=Selection.model_validate(selection or {}),
            )
        context = data.get("targets", [])
        targets = tuple(
            {str(k): str(v) for k, v in entry.items()}
            for entry in (context if isinstance(context, list) else [])
            if isinstance(entry, dict)
        )
        editor = data.get("editor_context", {})
        return Prompt(
            text="",
            project_dir=str(project),
            targets=tuple(entry.get("id", "") for entry in targets),
            target_context=targets,
            editor_context=complex_models.with_setting(
                project,
                {str(k): str(v) for k, v in editor.items()}
                if isinstance(editor, dict)
                else {},
            ),
            selection=Selection.model_validate(data.get("selection", {})),
            attachments=chat_attachments.validate(project, data.get("attachments", [])),
        )

    rpc_server: GatewayRPC | None = None
    try:
        rpc_server = GatewayRPC(gateway, policy_stop)
        if reader is None or transport is None:
            reader, transport = await input_reader(sys.stdin.buffer)
    except (OSError, ValueError) as exc:
        if rpc_server is not None:
            await rpc_server.close()
        else:
            await gateway.close()
        emit(connect_errors.event(agent_id, agent_name, exc))
        return 1
    assert rpc_server is not None
    if editor_watch is None and editor_pid > 0:
        editor_watch = asyncio.create_task(
            end_with_editor(editor_pid, reader, transport)
        )

    async def turn(data: dict[str, Any]) -> None:
        assert bridge is not None
        agent = bridge
        timing = TurnTiming()
        gateway.timing = timing
        outcome = "failed"
        try:
            context = data.get("targets", [])
            if not isinstance(context, list):
                raise TypeError("Editor selection is invalid.")
            targets = tuple(
                {str(k): str(v) for k, v in entry.items()}
                for entry in context
                if isinstance(entry, dict)
            )
            editor = data.get("editor_context", {})
            if not isinstance(editor, dict):
                raise TypeError("Editor scene context is invalid.")
            attachments = chat_attachments.validate(
                project, data.get("attachments", [])
            )
            # A summary still being written belongs to the chat open now: it
            # finishes before the sidebar's chat is opened.
            await settle_compaction(controller)
            # The sidebar names the chat ("" for a new one); without one, the same chat.
            # A request in a big session starts fresh from a digest (ADR 0090); Go on a
            # to-do is the build step of a plan, never a follow-up of the planning.
            switched = await recorder.switch(
                str(data.get("chat_id", recorder.chat_id)),
                bridge,
                follow_up=bool(data.get("follow_up")) and "todo" not in data,
                build="todo" in data,
                context=controller.meter.used,
            )
            if switched is not None:
                emit(switched)
                if switched.get("mode") == "fresh":
                    controller.meter.reset()
                    emit(Usage().model_dump())
            text, started = recorder.begin(data, attachments)
            if started is not None:
                emit(started)
            if _remote is not None:
                # The sidebar draws its own bubble; a phone hears the request (ADR 0093).
                _remote.publish(
                    {
                        "kind": "request",
                        "chat_id": recorder.chat_id,
                        "text": str(data.get("text", "")),
                    }
                )
            # A run in a chat whose own change still waits for review (it stopped,
            # or its checks held it) carries on in that change: one change for the
            # request, never a second one rebuilt from scratch.
            gateway.chat_id = recorder.chat_id
            adopted = gateway.adopt_waiting() if gateway.keeps_unfinished else None
            if adopted is not None:
                emit(
                    {
                        "kind": "progress",
                        "text": f'Carrying on with "{adopted.summary}"',
                        "transaction_id": adopted.id,
                    }
                )
                text = waiting_note(adopted) + "\n\n" + text
            # A headless run's --max-time, so the agent plans around it (never shown
            # in the chat: the bubble keeps the user's own words).
            budget = time_budget_note(data.get("time_budget_s", 0))
            if budget:
                text = budget + "\n\n" + text
            # A sidebar command that is a request ("/blockout") reaches the agent in words.
            raw = str(data.get("text", ""))
            # The request after Joinery's notes: the words Auto routing judges.
            asked = raw
            if text.endswith(raw) and expand_command(raw) != raw:
                asked = expand_command(raw)
                text = text[: len(text) - len(raw)] + asked
            # Go on a to-do: the agent hears the to-do as the user left it (ADR 0060).
            todo = data.get("todo")
            todo = todo if isinstance(todo, done_when.Todo) else None
            if todo is not None:
                asked = done_when.go_prompt(todo)
                text = text[: len(text) - len(raw)] + asked
            prompt = Prompt(
                text=text,
                request=asked,
                project_dir=str(project),
                targets=tuple(entry.get("id", "") for entry in targets),
                target_context=targets,
                editor_context=complex_models.with_setting(
                    project, {str(k): str(v) for k, v in editor.items()}
                ),
                selection=Selection.model_validate(data.get("selection", {})),
                attachments=attachments,
            )
            gateway.editor_context = prompt.editor_context
            gateway.target_context = prompt.target_context
            request = todo.request if todo is not None else str(data["text"])
            gateway.request_summary = request
            gateway.attachments = attachments
            # A full disk or a stopped Docker: said before any agent works, plainly.
            gateway.machine_problem = ""
            problem = await gateway.health() if gateway.health is not None else ""
            if problem:
                gateway.progress(problem)
                raise machine_health.MachineProblem(problem)
            selection.clear()
            selection.update(prompt.selection.model_dump())
            outcome = await run_turn(
                controller,
                bridge,
                prompt,
                emit,
                timing,
                lambda: compaction.compact(
                    controller,
                    agent,
                    recorder,
                    project,
                    emit,
                    session_start,
                    chat_id=recorder.chat_id,
                ),
                request=request,
                chat_id=recorder.chat_id,
                todo=todo,
                steps=step_run.run if step_run is not None else None,
                fallback=switch.offer if switch is not None else None,
            )
        except asyncio.CancelledError:
            outcome = "cancelled"
            raise
        except (
            OSError,
            RuntimeError,
            ValueError,
            TypeError,
            KeyError,
            TimeoutError,
        ) as exc:
            await controller.cancel("failed")
            with contextlib.suppress(Exception):
                await bridge.cancel()
            emit(
                Message(
                    text=str(exc) or f"{agent_name} could not complete this message.",
                    level="warn",
                    details=str(getattr(exc, "details", "") or ""),
                ).model_dump()
            )
            emit(Done(ok=False).model_dump())
            if isinstance(exc, OSError):
                emit(connect_errors.event(agent_id, agent_name, exc))
        finally:
            if specialists is not None:
                await specialists.close()
            if switch is not None:
                # Another agent served this request only; the next goes to the user's.
                await switch.close()
            gateway.timing = None
            if crew is not None and (halt is None or halt.done()):
                # The chat's own turn is over: a variant waiting for it may start
                # (never as a Rule Zero stop ends it: that stops the waiting ones).
                asyncio.get_running_loop().call_soon(crew.pump)
            # Diagnostics must never turn successful project work into failure.
            try:
                emit(timing.save(project, outcome))
            except (OSError, ValueError, UnicodeError):
                emit(timing.report(outcome))
            recorder.finish(bridge, controller.meter.used)

    try:
        bridge = Bridge(agent_id)
        if not project.is_dir() or not (project / "project.godot").is_file():
            raise ValueError("Open a Godot project before connecting chat.")
        connect_errors.check_policy(agent_id, project)
        if refresh_gate(project, get_agent(agent_id)):
            emit(
                {
                    "kind": "notice",
                    "level": "info",
                    "text": "Joinery moved, so the project's policy hook now points "
                    "at this install.",
                }
            )
        await rpc_server.start()
        bridge.bind_gateway(rpc_server.path)
        connection_timing = TurnTiming()
        early = early or EarlyInput(reader)
        if not await connect_or_end(bridge.connect(project, profile_id), early):
            # The editor went (or restarted its chat) before the agent answered.
            if early.shutdown is not None and early.shutdown.get("keep_reviews"):
                gateway.keep_reviews = True
                gateway.held_by = "chat restart"
            return 0
        specialists = Specialists(gateway, agent_id, profile_id, policy_stop)
        rpc_path = rpc_server.path

        def carry_bridge(agent: str) -> Bridge:
            """Another signed-in agent's own session on the same project gateway."""
            other = Bridge(agent)
            other.bind_gateway(rpc_path)
            return other

        def carry_summary() -> str:
            """What the other agent knows of the chat: Joinery's own record, since the
            stopped provider can't be asked for a summary."""
            try:
                earlier = recorder.latest()
            except (OSError, ValueError):
                earlier = None
            return session_summary.build(
                earlier.text if earlier is not None else "",
                session_summary.facts(project, session_start, controller.requests),
                session_summary.pinned(
                    project,
                    controller.todo or controller.pending_todo,
                    list(getattr(controller, "answers", []) or []),
                    earlier,
                ),
            )

        def carry_staged() -> list[dict[str, Any]]:
            tx = gateway.transaction
            if tx is None:
                return []
            return list(tx.diff() if tx.state == "staging" else tx.changes)

        switch = ProviderSwitch(
            project,
            agent_id,
            emit,
            carry_bridge,
            request=lambda: gateway.request_summary,
            summary=carry_summary,
            staged=carry_staged,
        )

        def role_bridge(agent: str, role: str) -> Bridge:
            return Bridge(agent, role=role)

        def role_endpoint(lane: ProjectGateway, role: str) -> GatewayRPC:
            return GatewayRPC(lane, policy_stop, role=role)

        def reviewer_for(lane: ProjectGateway, turn: TurnController) -> ReviewAgent:
            """The reviewer agent that reads ``turn``'s submitted changes."""
            agent = ReviewAgent(
                lane,
                agent=agent_id,
                profile=profile_id,
                bridge=role_bridge,
                endpoint=role_endpoint,
            )
            agent.equip(turn)
            return agent

        reviewer_for(gateway, controller)
        debugger = Debugger(
            agent=agent_id,
            profile=profile_id,
            bridge=role_bridge,
            endpoint=role_endpoint,
        )

        async def delegate(jobs: list[dict[str, str]]) -> list[dict[str, str]]:
            assert specialists is not None
            if active is None or active.done():
                raise ValueError("Specialists require an active user request.")
            return await specialists.inspect(jobs)

        rpc_server.delegate = delegate
        # The playtester plays in its own read-only role (joinery.roles).
        playtester = Playtester(
            project,
            emit,
            agent=agent_id,
            profile=profile_id,
            bridge=lambda agent: role_bridge(agent, "playtester"),
            endpoint=lambda: role_endpoint(gateway, "playtester"),
        )
        # Agents play only when the user asked (joinery.playtest_gate): the lead while
        # the user's request asks for a playtest, a task when it was started so.
        player = playtester
        rpc_server.playtest = player.gated(
            lambda: player.asked and active is not None and not active.done()
        )
        # The design check's agent pass reads in its own read-only role too.
        designer = Designer(
            project,
            emit,
            agent=agent_id,
            profile=profile_id,
            bridge=lambda agent: role_bridge(agent, "designer"),
            endpoint=lambda: role_endpoint(gateway, "designer"),
        )

        def task_endpoint(lane: ProjectGateway, stop: Any) -> GatewayRPC:
            endpoint = GatewayRPC(lane, stop, role="worker")
            if playtester is not None and crew is not None:
                ids = [t.id for t in crew.tasks.values() if t.gateway is lane]
                endpoint.playtest = player.gated(
                    lambda: bool(ids) and ids[0] in player.asked_tasks
                )
            if checks is not None:
                endpoint.checks = checks.tool
            if sounder is not None:
                endpoint.sound_audit = sounder.tool
            return endpoint

        def after_decision(decision: dict[str, Any]) -> None:
            """``[agents] playtest_after_change``: play after an accepted gameplay change,
            the checks' ``[agents] access_check_every`` / ``perf_check_every``, and the
            design check's ``design_check_every``."""
            if checks is not None:
                checks.after_decision(decision)
            if fixer is not None:
                # Errors that came with the change settle with it (ADR 0075).
                fixer.decided(decision)
            if designer is not None:
                designer.after_decision(decision)
            if (
                playtester is None
                or not decision.get("accepted")
                or playtester.busy()
                or not gameplay_change(list(decision.get("changes", [])))
                or not playtest.config(project)["playtest_after_change"]
                or not playtest_gate.enabled(project)
            ):
                return
            playtester.start(origin="after_change")

        crew = Crew(
            gateway,
            emit_task,
            agent=agent_id,
            profile=profile_id,
            limit=parallel_limit(project),
            bridge=lambda agent: Bridge(agent, role="worker"),
            endpoint=task_endpoint,
            on_stop=policy_stop,
            live=live_edit,
            reviewer=reviewer_for,
            debugger=debugger.diagnose,
            # While the lead's steps run as tasks it takes no turn of its own.
            lead_busy=lambda: (
                active is not None and not active.done() and not controller.stepping
            ),
        )
        # Steps, then run (ADR 0072): a to-do's independent steps as tasks.
        step_run = StepRun(crew, task_prompt, emit, gateway.progress)
        controller.runs_steps = True

        def pending_changes() -> dict[str, list[str]]:
            """Changes waiting for review now, and their files: no console error in
            one of them is fixed while it waits."""
            assert crew is not None
            found: dict[str, list[str]] = {}
            turns = [(t.transaction_id, t.controller) for t in crew.tasks.values()]
            turns.append((controller.review_id, controller))
            for transaction_id, turn_controller in turns:
                last = turn_controller.last_result
                if transaction_id and turn_controller.review_open and last is not None:
                    found[transaction_id] = [
                        str(c.get("path", "")) for c in last.changes if c.get("path")
                    ]
            return found

        # Console errors: grouped, listed, offered or fixed as reviewed changes.
        fixer = ErrorFixer(project, crew, emit, task_prompt, pending=pending_changes)
        # A playtest's script and engine errors join the list too.
        playtester.on_report = fixer.take_playtest

        async def lead_decide(transaction_id: str, accept: bool) -> dict[str, Any]:
            """The chat's own change as one of a group's ways (Try other ways)."""
            if not controller.review_open:
                raise ValueError("That change is no longer waiting.")
            return await controller.decide(transaction_id, accept)

        variants = Variants(crew, lead_decide)

        def emit_decisions(decisions: list[dict[str, Any]]) -> None:
            for decision in decisions:
                emit(decision)
                if "art_review" in decision:
                    emit(art_review_event(project))
                after_decision(decision)

        async def auto_accept(transaction_id: str) -> dict[str, Any]:
            """Joinery's own Accept of a passing change (joinery.auto_accept): the
            path the user's Accept takes below, for the chat's change or a task's."""
            assert crew is not None and variants is not None
            owned = crew.owner(transaction_id)
            if owned is not None:
                decision = await crew.decide(transaction_id, True)
            else:
                decision = await controller.decide(transaction_id, True)
            emit_decisions([decision])
            if owned is None:
                emit_decisions(await variants.lead_decided(transaction_id, True))
            return decision

        controller.auto_decide = auto_accept
        crew.auto_decide = auto_accept

        async def start_variants(data: dict[str, Any], origin: str) -> dict[str, Any]:
            """``/variants``, Try 3 ways, Try other ways, or the lead's start_variants."""
            assert variants is not None
            count, request, given = parse_command(str(data.get("text", "")))
            if data.get("count"):
                count = int(data["count"])
            directions = data.get("directions") or given
            keep = str(data.get("keep_transaction_id", "") or "")
            if keep and (controller.review_id != keep or not controller.review_open):
                raise ValueError("That change is no longer waiting.")
            if origin == "user" and (active is None or active.done()):
                # A summary still being written belongs to the chat open now and
                # runs in its session: it finishes before another chat is opened,
                # as for a request.
                await settle_compaction(controller)
                # Saved chats record the request like any other.
                if "chat_id" in data and bridge is not None:
                    switched = await recorder.switch(str(data["chat_id"]), bridge)
                    if switched is not None:
                        emit(switched)
                _, started = recorder.begin(
                    {
                        "text": f"/variants {count} {request}",
                        "targets": data.get("targets", []),
                    },
                    (),
                )
                if started is not None:
                    emit(started)
            prompt = task_prompt(data) if origin == "user" else task_prompt()
            group = await variants.start(
                request,
                prompt=prompt,
                count=count,
                directions=[str(d) for d in directions],
                targets=[str(t) for t in data.get("paths", [])],
                origin="lead" if origin == "lead" else "user",
                title=str(data.get("title", "")),
                lead_tx=keep,
                lead_summary=str(
                    data.get("keep_summary") or gateway.request_summary or ""
                )
                if keep
                else "",
            )
            return variants.event(group)

        async def lead_start(request: dict[str, Any]) -> dict[str, Any]:
            assert crew is not None
            if active is None or active.done():
                raise ValueError("Tasks start from an active user request.")
            task = await crew.start(
                request["title"],
                request["request"],
                origin="lead",
                prompt=task_prompt(),
                targets=request["targets"],
            )
            if playtester is not None and playtester.asked:
                # The user asked this request for a playtest: its tasks may play.
                playtester.asked_tasks.add(task.id)
            return {
                "task_id": task.id,
                "state": task.state,
                "next": "The task works on its own and its change is reviewed "
                "separately. Carry on with your part; check it with task_status.",
            }

        rpc_server.start_task = lead_start
        # "Make it match": the audit's fixes as scripted tasks of the crew (ADR 0045).
        matcher = MatchRun(
            crew,
            project,
            emit,
            lambda argv, root: run_offline(argv, root, 600, readonly=True),
            task_prompt,
        )

        # The sound pass: its sounds as scripted tasks, its report by the
        # sound designer in its own read-only role (joinery.roles).
        sounder = SoundPassRun(
            crew,
            project,
            emit,
            task_prompt,
            agent=agent_id,
            profile=profile_id,
            bridge=lambda agent: role_bridge(agent, "sound-designer"),
            endpoint=lambda: role_endpoint(gateway, "sound-designer"),
        )
        rpc_server.sound_audit = sounder.tool

        # Accessibility and performance (ADR 0049, 0050): the checks' tools and fixes.
        checks = Checks(
            crew,
            project,
            emit,
            task_prompt,
            agent=agent_id,
            profile=profile_id,
            bridge=role_bridge,
            endpoint=lambda role: role_endpoint(gateway, role),
        )
        rpc_server.checks = checks.tool

        def idle_dispatch(job: idle_runs.Job, model: str) -> None:
            """A run that waited for idle starts, on ``model`` when one is set."""
            assert matcher is not None and checks is not None
            assert designer is not None

            def prompt() -> Prompt:
                made = task_prompt()
                if not model:
                    return made
                return made.model_copy(update={"selection": Selection(model=model)})

            areas = [str(a) for a in job.data.get("areas") or []]
            findings = [str(f) for f in job.data.get("findings") or []]
            if job.kind == "match":
                matcher.start(areas, findings, prompt)
            elif job.kind in {"access", "perf"}:
                checks.runs[job.kind].start(
                    areas,
                    findings,
                    {"target": str(job.data.get("target", "") or "")},
                    prompt,
                )
            else:
                designer.start(
                    deep=bool(job.data.get("deep", True)), origin="idle", model=model
                )

        def idle_busy() -> bool:
            """Anything at work: the chat's own request, a task, a fix or a check."""
            return (
                (active is not None and not active.done())
                or bool(crew is not None and crew.working())
                or bool(matcher is not None and matcher.busy())
                or bool(
                    checks is not None and any(r.busy() for r in checks.runs.values())
                )
                or bool(designer is not None and designer.busy())
            )

        idle = IdleQueue(
            project,
            emit,
            idle_dispatch,
            idle_busy,
            lambda: routing_settings(project).light_model(agent_id),
        )
        idle.start()
        if idle_runs.queued(project):
            emit(idle.event())

        async def variants_action(data: dict[str, Any]) -> None:
            """Pick, Mix or Discard all on a variant strip. A refusal goes back to
            that strip, which puts its ways back as they were."""
            assert variants is not None
            group = str(data.get("group_id", ""))
            kind = str(data.get("kind", ""))
            try:
                if kind == "variants_pick":
                    emit_decisions(
                        await variants.pick(group, str(data.get("task_id", "")))
                    )
                elif kind == "variants_mix":
                    await variants.mix(
                        group, str(data.get("note", "")), task_prompt(data)
                    )
                elif kind == "variants_discard":
                    emit_decisions(await variants.discard_all(group))
                else:
                    raise ValueError("Unknown chat message.")
            except (OSError, ValueError) as exc:
                emit(
                    {
                        "kind": "notice",
                        "level": "warn",
                        "text": str(exc),
                        "group_id": group,
                    }
                )

        async def lead_variants(request: dict[str, Any]) -> dict[str, Any]:
            if active is None or active.done():
                raise ValueError("Variants start from an active user request.")
            event = await start_variants(
                {
                    "text": request["request"],
                    "title": request["title"],
                    "count": len(request["directions"]),
                    "directions": request["directions"],
                    "paths": request["targets"],
                },
                "lead",
            )
            return {
                "group_id": event["group_id"],
                "ways": len(event["ways"]),
                "next": "Each way is made by its own agent and shown side by side; "
                "the user picks one. Don't make the request yourself as well.",
            }

        rpc_server.start_variants = lead_variants
        rpc_server.task_status = crew.status
        emit(
            {
                "kind": "connection",
                "state": "connected",
                "agent": agent_id,
                "name": agent_name,
                "mode": "reviewed-scene-edits",
                "models": [model.model_dump() for model in bridge.model_choices],
                "parallel": crew.limit,
                "elapsed_ms": connection_timing.report("connected")["total_ms"],
            }
        )
        emit(game_suggestions(project))
        # The console errors kept from earlier sessions, for the sidebar's list.
        if fixer.book.listed():
            fixer.publish()
        assert crew is not None and idle is not None and switch is not None
        quiet_waits: set[asyncio.Future[None]] = set()

        async def say_quiet() -> None:
            """``quiet`` once nothing is at work, seen twice a moment apart so a run
            between two of its steps isn't missed (``joinery run``, ADR 0077)."""
            calm = 0
            while calm < 2:
                await asyncio.sleep(0.25)
                calm = 0 if idle_busy() else calm + 1
            emit({"kind": "quiet"})

        inputs = Inputs(early, None)
        handing_over: set[asyncio.Task[None]] = set()
        #: The other agents' model listings being read (models_request).
        listings: set[asyncio.Task[None]] = set()

        async def list_catalog() -> None:
            emit(await asyncio.to_thread(catalog_event, agent_id))

        async def release_to_editor(stop: bool = False) -> bool:
            """An editor opens this project: let it go once nothing is at work, keeping
            the changes waiting for review (ADR 0093). True while still busy. ``stop``:
            the user chose "Stop it now" at the editor; the request stops as it would
            for the phone's Stop."""
            busy = idle_busy()
            if stop and remote is not None:
                await remote.inbox.put(
                    (
                        {"kind": "cancel", "all": True},
                        Origin("", "", (), internal=True),
                    )
                )
            if handing_over:
                return busy  # Already letting go.

            async def when_quiet() -> None:
                while idle_busy():
                    await asyncio.sleep(1.0)
                gateway.keep_reviews = True
                gateway.held_by = "the editor"
                if remote is not None:
                    await remote.inbox.put(
                        (
                            {"kind": "shutdown", "keep_reviews": True},
                            Origin("", "", (), internal=True),
                        )
                    )

            task = asyncio.create_task(when_quiet())
            handing_over.add(task)
            task.add_done_callback(handing_over.discard)
            return busy

        async def follow_remote() -> None:
            """Open the Remote channel while Remote is on; close it when turned off (every
            device's stream ends). A headless host (``joinery run``) has no editor."""
            nonlocal remote
            global _remote
            while True:
                on = await asyncio.to_thread(remote_enabled)
                if on and remote is None:
                    channel = RemoteChannel(
                        project,
                        agent_id,
                        editor=editor_pid > 0,
                        to_editor=to_editor,
                        replies={
                            "art_review": lambda: art_review_event(project),
                            "origin_review": lambda: origin_record.listing(project),
                        },
                        release=release_to_editor,
                    )
                    try:
                        await channel.start()
                    except (OSError, ValueError):
                        pass  # Tried again on the next look.
                    else:
                        remote = _remote = channel
                        assert inputs is not None
                        inputs.channel = channel
                        if editor_pid > 0:
                            # Remote stays on across restarts: an editor opening a
                            # project starts the server again, at this version.
                            await asyncio.to_thread(host_wants_server)
                elif not on and remote is not None:
                    closing, remote, _remote = remote, None, None
                    assert inputs is not None
                    await inputs.drop_channel()
                    await closing.close()
                await asyncio.sleep(REMOTE_POLL_SECONDS)

        remote_watch = asyncio.create_task(follow_remote())
        while True:
            try:
                line, origin = await inputs.readline()
            except ValueError as exc:
                if inputs.early.reader.exception() is not None:
                    raise  # The input itself failed: nothing more comes.
                # One line over the size limit, dropped by the reader: say so, read on.
                emit(Message(text=str(exc), level="warn").model_dump())
                continue
            if not line:
                break
            failed = ""
            try:
                data = json.loads(line)
                if not isinstance(data, dict):
                    raise TypeError("Invalid chat message.")
                if origin is not None and not origin.internal:
                    if data.get("kind") == "decision":
                        data["decided_from"] = origin.device_name
                        data["decided_via"] = f"remote:{origin.device_id}"
                    relay = (
                        remote is not None
                        and remote.editor
                        and remote_route(data) == "relay"
                    )
                    if relay and data.get("kind") == "decision":
                        # Only the change in the sidebar's review is decided there (its
                        # live scene edits); a task's, or none, is the host's to answer.
                        relay = controller.review_open and controller.review_id == str(
                            data.get("transaction_id", "")
                        )
                    if relay and remote is not None:
                        # The sidebar does it as if clicked, and answers remote_ack.
                        remote.relay(data, origin)
                        origin = None
                        continue
                if data.get("kind") == "shutdown":
                    # The editor restarts its chat (another agent, Reconnect): changes
                    # waiting for review stay for the user, as after `joinery run`.
                    if data.get("keep_reviews"):
                        gateway.keep_reviews = True
                        gateway.held_by = "chat restart"
                    break
                if data.get("kind") not in QUIET_KINDS:
                    # The user did something: runs waiting for idle wait longer.
                    idle.touch()
                owned = crew.owner(str(data.get("transaction_id", "")))
                assert variants is not None
                if data.get("kind") == "decision" and owned is not None:
                    try:
                        with deciding_from(owned.gateway, data):
                            if owned.group and bool(data.get("accept", False)):
                                # Accepting one way is picking it: the rest go.
                                emit_decisions(
                                    await variants.pick(owned.group, owned.id)
                                )
                                continue
                            decided = await crew.decide(
                                owned.transaction_id, bool(data.get("accept", False))
                            )
                    except (OSError, ValueError) as exc:
                        # The task's row in the Review tab says why, in place.
                        decided = {
                            "kind": "notice",
                            "level": "warn",
                            "text": str(exc),
                            "task_id": owned.id,
                            "transaction_id": owned.transaction_id,
                        }
                    emit(decided)
                    after_decision(decided)
                elif data.get("kind") == "decision":
                    # Allowed while the agent still writes its last words: once a
                    # change is in review the agent can't change anything more.
                    if not controller.review_open:
                        raise ValueError("No change is waiting for your decision.")
                    pending = gateway.transaction
                    if (
                        data.get("auto")
                        and data.get("accept")
                        and pending is not None
                        and pending.id == str(data.get("transaction_id", ""))
                    ):
                        # The editor's own Accept of a change Joinery said may be kept
                        # without asking (its live scene edits): recorded as such.
                        pending.auto_accepted = True
                    with deciding_from(gateway, data):
                        decision = await controller.decide(
                            str(data.get("transaction_id", "")),
                            bool(data.get("accept", False)),
                        )
                    emit(decision)
                    if "art_review" in decision:
                        emit(art_review_event(project))
                    after_decision(decision)
                    # The change was one of a group's ways (Try other ways).
                    emit_decisions(
                        await variants.lead_decided(
                            str(data.get("transaction_id", "")),
                            bool(decision.get("accepted")),
                        )
                    )
                elif data.get("kind") == "rollback_decision":
                    emit(gateway.rollback_decision(str(data.get("transaction_id", ""))))
                elif data.get("kind") == "editor_focus":
                    # Push notifications wait while the user is at the editor.
                    if remote is not None:
                        remote.publish(
                            {"kind": "presence", "focused": bool(data.get("focused"))}
                        )
                elif data.get("kind") == "remote_ack":
                    # The sidebar did (or couldn't do) what a device asked.
                    if remote is not None:
                        remote.acked(
                            str(data.get("ref", "")),
                            bool(data.get("ok", False)),
                            str(data.get("text", "") or ""),
                        )
                elif data.get("kind") == "art_review":
                    emit(art_review_event(project))
                elif data.get("kind") == "models_request":
                    if active is not None and not active.done():
                        raise ValueError(
                            "Wait for the current response before refreshing models."
                        )
                    await bridge.refresh_models()
                    emit(
                        {
                            "kind": "models",
                            "models": [
                                model.model_dump() for model in bridge.model_choices
                            ],
                        }
                    )
                    gateway.progress("Available models updated")
                    # The other agents' models too, from their own listings, when
                    # they are read: the picker lists them under each agent
                    # (bridge/model_catalog.py). Nothing waits for them.
                    listing = asyncio.create_task(list_catalog())
                    listings.add(listing)
                    listing.add_done_callback(listings.discard)
                elif data.get("kind") == "art_approval":
                    # The user's Approve (the app's sheet, or a paired phone with
                    # the decide scope, ADR 0093): never a model tool.
                    emit(approve_look(project, data, origin))
                elif data.get("kind") == "origin_review":
                    emit(origin_record.listing(project))
                elif data.get("kind") == "origin_record":
                    emit(record_origins(project, data, origin))
                elif data.get("kind") == "live_decision":
                    # The preview on screen was decided: its owner hears, and the
                    # scene is free for the next agent.
                    owner = gateway.claims.release_live()
                    if not await crew.live_decided(
                        owner, bool(data.get("accepted", True))
                    ):
                        controller.live_decided()
                elif data.get("kind") == "editor_result":
                    result = data.get("result")
                    if not isinstance(result, dict):
                        raise TypeError("Invalid editor tool result.")
                    request_id = str(data.get("request_id", ""))
                    if request_id in editor_calls:
                        editor_calls[request_id].set_result(result)
                    elif not crew.editor_result(request_id, result):
                        controller.live_result(
                            request_id, bool(result.get("success", False))
                        )
                        bridge.editor_result(request_id, result)
                        switch.editor_result(request_id, result)
                elif data.get("kind") == "editor_view_result":
                    result = data.get("result")
                    if not isinstance(result, dict):
                        raise TypeError("Invalid editor view result.")
                    waiting = view_calls.get(str(data.get("request_id", "")))
                    if waiting is not None and not waiting.done():
                        waiting.set_result(result)
                elif data.get("kind") == "cancel" and data.get("task_id"):
                    await crew.stop(str(data["task_id"]))
                elif data.get("kind") == "provider_switch":
                    # The answer to "Continue with <agent>" (ADR 0080): an agent, or "".
                    switch.answer(str(data.get("agent", "") or ""))
                elif data.get("kind") == "cancel_tasks":
                    # This chat's tasks; another chat's turn has its own Stop.
                    await crew.stop_all(chats=False)
                elif data.get("kind") == "cancel":
                    if data.get("all"):
                        await crew.stop_all(chats=False)
                    if specialists is not None:
                        await specialists.close()
                    if active is not None and not active.done():
                        # What the provider says while it stops is dropped: its exit
                        # is a Stop, never a failure to keep a change for.
                        stopping(controller)
                        try:
                            await switch.cancel()
                            with contextlib.suppress(Exception):
                                await bridge.cancel()
                        finally:
                            active.cancel()
                        await asyncio.gather(active, return_exceptions=True)
                        emit(Done(ok=False).model_dump())
                    await controller.cancel()
                elif data.get("kind") == "todo_go":
                    # Go on the to-do card: the work starts as a request of its own.
                    if active is not None and not active.done():
                        raise ValueError("Journeyman is still responding.")
                    held = controller.pending_todo
                    if held is None or held.id != str(data.get("todo_id", "")):
                        raise ValueError("That to-do is no longer waiting for Go.")
                    todo = done_when.edited(held, data)
                    emit({"kind": "todo", **todo.as_dict(), "state": "going"})
                    rpc_server.stop_reason = ""
                    active = asyncio.create_task(
                        turn({**data, "text": "Go", "todo": todo})
                    )
                elif data.get("kind") == "todo_cancel":
                    controller.drop_todo(str(data.get("todo_id", "")))
                elif data.get("kind") == "playtest_start":
                    playtester.start(str(data.get("focus", "")))
                elif data.get("kind") == "playtest_cancel":
                    await playtester.stop(str(data.get("playtest_id", "")))
                elif data.get("kind") == "design_start":
                    assert designer is not None
                    designer.start(deep=bool(data.get("deep", True)))
                elif data.get("kind") == "design_cancel":
                    assert designer is not None
                    await designer.stop(str(data.get("design_id", "")))
                elif data.get("kind") == "task_start":
                    text = str(data.get("text", "")).strip()
                    if not text:
                        raise ValueError("Write what the task should do.")
                    user_task = await crew.start(
                        chats.title_from(text),
                        text,
                        origin="user",
                        prompt=task_prompt(data),
                    )
                    if playtester is not None and playtest_gate.asks(text):
                        playtester.asked_tasks.add(user_task.id)
                elif data.get("kind") == "chat_task":
                    # A message sent from another chat while this one works: it
                    # runs now as that chat's own turn, beside this one, when a turn
                    # is free; otherwise the sidebar queues it as before.
                    chat_id = str(data.get("chat_id", "") or "")
                    try:
                        if chat_id and chat_id == recorder.chat_id:
                            raise ValueError(
                                "Journeyman is still working in this chat."
                            )
                        chat_turn = await crew.start_chat(
                            chat_id,
                            data,
                            prompt=task_prompt(data),
                            recorder=ChatRecorder(project, agent_id, profile_id),
                            title=chats.title_from(str(data.get("text", ""))),
                        )
                        if playtester is not None and playtest_gate.asks(
                            str(data.get("text", ""))
                        ):
                            playtester.asked_tasks.add(chat_turn.id)
                    except ValueError as exc:
                        emit(
                            {
                                "kind": "chat_wait",
                                "chat_id": chat_id,
                                "ref": str(data.get("ref", "") or ""),
                                "text": str(exc),
                                # Every turn is taken: it simply waits its turn.
                                "full": str(exc) == NO_FREE_TURN,
                            }
                        )
                elif data.get("kind") == "idle":
                    # /idle, /idle now, /idle clear (ADR 0072).
                    action = str(data.get("action", "") or "")
                    if action == "now":
                        started = idle.run_now()
                        text = (
                            f"Started {started} waiting run{'s' if started != 1 else ''}."
                            if started
                            else "Nothing is waiting for when you're away."
                        )
                    elif action == "clear":
                        dropped = idle.clear()
                        text = f"Dropped {dropped} waiting run{'s' if dropped != 1 else ''}."
                    else:
                        text = idle.status()
                    emit({"kind": "notice", "level": "info", "text": text})
                elif data.get("kind") in UNHURRIED and idle_runs.wanted(project, data):
                    # A Fix or Check that waits until the user is away.
                    kind = str(data.get("kind"))
                    waits = (
                        "match"
                        if kind == "match_fix"
                        else "design"
                        if kind == "design_start"
                        else str(data.get("check", ""))
                    )
                    idle.queue(waits, data)
                    # The run's card settles: nothing runs now.
                    emit(idle_runs.settled(waits))
                elif data.get("kind") == "match_fix":
                    assert matcher is not None
                    matcher.start(
                        [str(a) for a in data.get("areas") or []],
                        [str(f) for f in data.get("findings") or []],
                    )
                elif data.get("kind") == "mixer_save":
                    # A /mix change: a reviewed change of the bus layout
                    # and the music tracks' layer mix (bridge/mixer_save.py).
                    await mixer_save.start(crew, project, data, task_prompt())
                elif data.get("kind") == "tidy_remove":
                    # /tidy's Remove: one reviewed change that takes out what the
                    # game never uses, with its sources (bridge/tidy.py).
                    await tidy.start(crew, project, data, task_prompt())
                elif data.get("kind") == "cut_write":
                    # /cut's Write: design/polish.md and the cuts the user kept, as
                    # one reviewed change; nothing in the game is deleted (bridge/cut.py).
                    await cut.start(crew, project, data, task_prompt())
                elif data.get("kind") == "remember":
                    # /remember and Remember this: one line added to JOURNEYMAN.md
                    # as a reviewed change (bridge/remember.py, ADR 0077).
                    await remember.start(crew, project, data, task_prompt())
                elif data.get("kind") == "keep_capture":
                    await play_evidence.keep_capture(crew, gateway, task_prompt(), data)
                elif data.get("kind") == "keep_tuning":
                    await play_evidence.keep_tuning(crew, task_prompt(), data)
                elif data.get("kind") == "when_quiet":
                    # A headless run asks to hear when nothing is at work any more.
                    listener = asyncio.ensure_future(say_quiet())
                    quiet_waits.add(listener)
                    listener.add_done_callback(quiet_waits.discard)
                elif data.get("kind") == "variant_make":
                    # A bare /variant on the scene open in the editor: a reviewed
                    # inherited scene, no agent needed (bridge/scene_variant.py).
                    await scene_variant.start(crew, project, data, task_prompt(data))
                elif data.get("kind") == "match_cancel":
                    assert matcher is not None
                    await matcher.stop()
                elif data.get("kind") == "check_cancel":
                    assert checks is not None
                    await checks.cancel(data)
                elif checks is not None and checks.handle(data):
                    pass
                elif data.get("kind") == "variants_start":
                    # /variants N <request>, Try 3 ways, or Try other ways on a change.
                    await start_variants(data, "user")
                elif str(data.get("kind", "")).startswith("variants_"):
                    await variants_action(data)
                elif data.get("kind") == "sound_pass_start":
                    assert sounder is not None
                    sounder.start(
                        str(data.get("focus", "") or ""),
                        str(data.get("scene", "") or ""),
                    )
                elif data.get("kind") == "sound_pass_cancel":
                    assert sounder is not None
                    await sounder.stop()
                elif data.get("kind") == "debug_start":
                    # /debug, Debug on the offer after a new error in Output, or
                    # /debug report <id> for a player's bug report.
                    task = await crew.debug(
                        debug_request(data, project), task_prompt(data)
                    )
                    if data.get("group_id") and fixer is not None:
                        fixer.adopt(task, str(data["group_id"]))
                elif data.get("kind") == "errors_seen":
                    assert fixer is not None
                    # New console text: the editor's Output, the game's log, GUT.
                    await fixer.take_text(
                        str(data.get("source", "output")), str(data.get("text", ""))
                    )
                elif data.get("kind") == "errors_fix":
                    assert fixer is not None
                    # Fix on a row of the Errors list, or Fix all (no ids).
                    ids = data.get("ids")
                    await fixer.fix(
                        [str(i) for i in ids] if isinstance(ids, list) else None
                    )
                elif data.get("kind") == "errors_ignore":
                    assert fixer is not None
                    fixer.ignore(
                        str(data.get("id", "")), bool(data.get("ignore", True))
                    )
                elif data.get("kind") == "errors_mode":
                    assert fixer is not None
                    # The Settings switch, or "Always fix errors like this".
                    await fixer.set_mode(
                        str(data.get("mode", "")), str(data.get("group_id", ""))
                    )
                elif data.get("kind") == "prompt":
                    if active is not None and not active.done() and origin is not None:
                        # A phone's message while a request runs: the phone hears it
                        # didn't go (and keeps it in its box). No warning reaches the
                        # transcript, or a push that says something went wrong.
                        raise ValueError(
                            f"{agent_name} is still responding. Send it when this "
                            "one finishes."
                        )
                    if active is not None and not active.done():
                        emit(
                            Message(
                                text=f"{agent_name} is still responding.",
                                level="warn",
                            ).model_dump()
                        )
                    elif str(data.get("text", "")).strip():
                        rpc_server.stop_reason = ""
                        rpc_server.start_turn()  # a fresh request's result budget
                        if playtester is not None:
                            playtester.user_request(str(data.get("text", "")))
                        active = asyncio.create_task(turn(data))
                elif data.get("kind") == "handover_stop":
                    # "Stop it now", sent as the hand-over finished: the phone's
                    # request it meant has ended, so there is nothing left to stop.
                    pass
                else:
                    raise ValueError("Unknown chat message.")
            except (TypeError, ValueError, OSError, RuntimeError, TimeoutError) as exc:
                failed = str(exc) or "That didn't work."
                if origin is None:
                    emit(Message(text=str(exc), level="warn").model_dump())
            finally:
                # A device's action is answered to that device, not in the sidebar.
                if origin is not None:
                    origin.done(not failed, failed)
        return 0
    except (
        OSError,
        RuntimeError,
        ValueError,
        TypeError,
        KeyError,
        TimeoutError,
    ) as exc:
        emit(connect_errors.event(agent_id, agent_name, exc))
        return 1
    finally:
        if idle is not None:
            await idle.close()
        if matcher is not None:
            await matcher.stop()
        if checks is not None:
            await checks.close()
        if sounder is not None:
            await sounder.stop()
        if crew is not None:
            await crew.close()
        if playtester is not None:
            await playtester.close()
        if designer is not None:
            await designer.close()
        if active is not None and not active.done():
            active.cancel()
            await asyncio.gather(active, return_exceptions=True)
        if controller.compaction is not None:
            controller.compaction.cancel()
            await asyncio.gather(controller.compaction, return_exceptions=True)
        if bridge is not None:
            await bridge.close()
        if specialists is not None:
            await specialists.close()
        await rpc_server.close()
        transport.close()
        if editor_watch is not None:
            editor_watch.cancel()
            await asyncio.gather(editor_watch, return_exceptions=True)
        if remote_watch is not None:
            remote_watch.cancel()
            await asyncio.gather(remote_watch, return_exceptions=True)
        if inputs is not None:
            await inputs.close()
        if remote is not None:
            _remote = None
            await remote.close()


def run(
    project: Path,
    agent_id: str,
    profile_id: str = "",
    keep_reviews: bool = False,
    editor_pid: int = 0,
) -> int:
    return asyncio.run(
        serve(project.resolve(), agent_id, profile_id, keep_reviews, editor_pid)
    )
