"""One user request, run the same way for every provider.

The provider streams its turn; Joinery owns what happens around it: the turn
starts in the controller, live edits are admitted by the controller, and when
the provider is done Joinery submits whatever the agent left unsubmitted and
says plainly when a change didn't make it.
"""

from __future__ import annotations

import asyncio
import contextlib
import time
import weakref
from collections.abc import Callable, Coroutine
from pathlib import Path
from typing import Any, Protocol

from bridge.instructions import CONTINUE_AFTER_FAILED_SUBMIT
from bridge.models import Selection
from bridge.protocol import (
    AgentEvent,
    Done,
    EditorAction,
    Execution,
    Message,
    MessageDelta,
    Prompt,
    SidebarMessage,
    Trail,
    Usage,
)
from joinery import done_when, machine_health, metrics, request_digest
from joinery.fallback import is_quota, provider_error, staged_lines
from joinery.gateway_rpc import search_tools
from joinery.headless import LEFT_CHANGE, PROVIDER_ERROR
from joinery.routing import routing_settings, step_effort_cap, step_model
from joinery.timing import TurnTiming
from joinery.turn import MAX_CONTINUATIONS, Problem, SubmitResult, TurnController


class AgentBridge(Protocol):
    def send(self, message: SidebarMessage) -> Any: ...

    def editor_result(self, request_id: str, result: dict[str, Any]) -> None: ...


Emit = Callable[[dict[str, Any]], None]
#: Runs a to-do's steps (0-based) as parallel tasks and returns how each came out
#: (bridge.steps.StepRun.run); raises ValueError when they can't run that way.
Steps = Callable[
    [done_when.Todo, list[int]], Coroutine[Any, Any, list[done_when.StepOutcome]]
]
#: Offers to carry a turn on with another agent after a quota error (given the
#: provider's words); returns that agent's bridge and its first prompt's text, or
#: None when the user said no or no other agent is signed in (ADR 0080).
Fallback = Callable[[str], Coroutine[Any, Any, "tuple[AgentBridge, str] | None"]]

#: Turns whose Stop was pressed. While their provider stops, nothing it says is taken
#: in: what a provider says as it goes (Claude Code exits 143, Codex reports
#: "interrupted") is never taken for a failure, nor its change kept as unfinished.
_stopping: weakref.WeakSet[TurnController] = weakref.WeakSet()


def stopping(controller: TurnController) -> None:
    """Stop was pressed: the turn's provider is stopped next, then its task is
    cancelled. Until then the turn drops what the provider says and goes no further."""
    _stopping.add(controller)


#: Each check's failure in plain words; the raw output stays with the agent.
PLAIN = {
    "protected": "it changed project settings only project setup may change",
    "live_conflict": "it changed one scene both live and as a saved file",
    "references": "{paths} {verb} a file the change doesn't include",
    "assets": "an asset has no valid provenance record",
    "dependencies": "it adds a package Joinery doesn't allow",
    "art_bible": "it breaks the art direction's rules",
    "godot_import": "Godot couldn't import it",
    "tests": "the project's tests failed",
    "conflict": "another accepted change touched the same file",
    "scripts": "a script doesn't compile",
    "unfinished": "the agent stopped with an error before it finished",
    "reviewer": "the reviewer found problems",
}


def _plain(problem: Problem) -> str:
    paths = [Path(p).name for p in problem.paths[:2]]
    text = PLAIN.get(problem.check, "")
    if not text:
        return ""
    if "{paths}" in text:
        if not paths:
            return "it uses a file the change doesn't include"
        return text.format(
            paths=" and ".join(paths), verb="use" if len(paths) > 1 else "uses"
        )
    return text + (" (" + ", ".join(paths) + ")" if paths else "")


def failure_notice(result: SubmitResult) -> dict[str, Any]:
    """Joinery's own line when a change didn't pass: the agent's words aren't the last.

    Plain words only; the checks' raw output went to the agent."""
    if any(p.check in {"checks", "review"} for p in result.problems):
        text = (
            "Joinery couldn't check Journeyman's change, so nothing was changed. "
            + (
                "Make sure Docker is running, then ask again."
                if any(p.check == "checks" for p in result.problems)
                else "Ask again in a moment."
            )
        )
    else:
        # One line the chat can show whole ("Change not applied · <the first reason>"); the
        # reasons in full follow after a line break, behind the line's › in the sidebar.
        reasons = [r for r in dict.fromkeys(map(_plain, result.problems)) if r]
        text = "Change not applied" + (" · " + reasons[0] if reasons else "")
        if reasons:
            detail = "; ".join(reasons[:2])
            text += "\n" + detail[:1].upper() + detail[1:] + ". Nothing was changed."
    return {"kind": "notice", "level": "warn", "text": text}


def held_notice(result: SubmitResult) -> dict[str, Any]:
    """Joinery's own line when a finished change failed checks and waits for the user
    anyway (``TurnController._hold``): what failed, so they look before accepting."""
    reasons = [r for r in dict.fromkeys(map(_plain, result.problems)) if r]
    text = "Waiting for your review, but it failed a check" + (
        " · " + reasons[0] if reasons else ""
    )
    if reasons:
        detail = "; ".join(reasons[:2])
        text += (
            "\n"
            + detail[:1].upper()
            + detail[1:]
            + ". Look at the failed checks before "
            "you accept it."
        )
    return {"kind": "notice", "level": "warn", "text": text}


def _contents(result: SubmitResult, limit: int = 4) -> str:
    """The change's files in a line: "a.gd (new), b.png (changed) and 2 more"."""
    paths = [c["path"] for c in result.changes if c.get("path")]
    files = [
        f"{c['path']} ({c['change']})" if c.get("change") else c["path"]
        for c in result.changes
        if c.get("path")
        # A folder the change made shows through its files.
        and not any(p.startswith(c["path"].rstrip("/") + "/") for p in paths)
    ]
    shown = ", ".join(files[:limit])
    if len(files) > limit:
        shown += f" and {len(files) - limit} more"
    if result.live_edits:
        edits = f"{result.live_edits} live edit" + "s" * (result.live_edits > 1)
        shown = f"{shown} and {edits}" if shown else edits
    return shown or "its staged files"


def left_notice(result: SubmitResult) -> dict[str, Any] | None:
    """Joinery's own line when it submitted the change the agent left and that change
    waits for review, or was kept automatically. The agent may have said there was
    nothing to review, so the chat says what there is. None otherwise."""
    if result.status == "accepted":
        text = (
            "Change kept automatically · Journeyman stopped without submitting it, "
            "so Joinery checked it and auto-accept kept it\nIt holds "
        )
    elif result.status == "in_review":
        text = (
            "A change is waiting for your review · Journeyman stopped without "
            "submitting it, so Joinery put it up for review\nIt holds "
        )
    else:
        return None
    text += _contents(result) + "."
    if result.problems:
        reasons = [r for r in dict.fromkeys(map(_plain, result.problems)) if r]
        text += (
            " It failed a check"
            + (": " + "; ".join(reasons[:2]) if reasons else "")
            + ". Look at the failed checks before you accept it."
        )
    level = "warn" if result.problems else "info"
    return {"kind": "notice", "level": level, "text": text, "about": LEFT_CHANGE}


def limit_notice(words: str, next_step: str = "") -> dict[str, Any]:
    """Joinery's own line when a usage or rate limit ended the turn: which limit,
    when it lifts if the provider said, whatever else the provider's words add and
    ``next_step``
    (what the user can do). It is the one place the limit is said: the provider's
    own quota message is not shown besides it. ``joinery run`` takes it as the
    run's error (``about`` = PROVIDER_ERROR)."""
    kind, reset, line = provider_error(words)
    return {
        "kind": "notice",
        "level": "warn",
        "text": f"{line} {next_step}" if next_step else line,
        "about": PROVIDER_ERROR,
        "error_kind": kind,
        "resets": reset,
    }


def continuation(prompt: Prompt, result: SubmitResult) -> Prompt:
    """The same turn, asked once more: fix what the checks found and submit."""
    problems = "\n".join(f"- {p.check}: {p.message}" for p in result.problems)
    unprovenanced = sorted(
        {path for p in result.problems if p.check == "assets" for path in p.paths}
    )
    if unprovenanced:
        # A render cut short (a stalled worker) has no recipe or lock entry: make
        # exactly those again with their tool; the rest of the change stays.
        problems += (
            "\nRedo exactly these renders with the tool that makes them, so each "
            "gets its recipe and joinery.lock entry: "
            + ", ".join(unprovenanced)
            + ". Leave the rest of the change as it is."
        )
    return prompt.model_copy(
        update={
            "text": CONTINUE_AFTER_FAILED_SUBMIT.format(problems=problems),
            "attachments": (),
            # The session already has the summary from this turn's first prompt.
            "primer": "",
        }
    )


def _light(controller: TurnController) -> str:
    project = getattr(controller.gateway, "project", None)
    if not isinstance(project, Path):
        return ""
    return routing_settings(project).light_model(controller.agent_id)


def fix_model(controller: TurnController, result: SubmitResult) -> str:
    """The light model for a fix every failure of which is routine (ADR 0090), or ""
    for the session's own model."""
    project = getattr(controller.gateway, "project", None)
    if not isinstance(project, Path):
        return ""
    return step_model(
        routing_settings(project),
        controller.agent_id,
        "fix",
        checks=[p.check for p in result.problems],
    )


def _usage(controller: TurnController, usage: Usage | None) -> metrics.Totals | None:
    """This provider prompt's tokens, from the session totals it reported."""
    if usage is None:
        return None
    now = (usage.input_tokens, usage.output_tokens, usage.cached_tokens)
    turn = metrics.usage_delta(controller.usage_totals, now)
    controller.usage_totals = now
    return turn


async def stream(
    controller: TurnController,
    bridge: AgentBridge,
    prompt: Prompt,
    emit: Emit,
    timing: TurnTiming,
    asked: int = 0,
) -> bool:
    """Stream one provider prompt to the sidebar; returns the provider's ``Done.ok``.

    The prompt is one agent-turn span of the change, with the tokens the
    provider reported for it."""
    ok = False
    usage: Usage | None = None
    attrs = metrics.agent_attributes(controller.agent_id, "lead")
    if prompt.selection.model and prompt.selection.model == _light(controller):
        attrs[metrics.MODEL_TIER] = "light"
    attrs[metrics.ROUND] = asked
    attrs[metrics.TASK] = getattr(controller.gateway, "task_id", "")
    with timing.trace.span(metrics.AGENT_TURN, "invoke_agent lead", attrs) as span:
        try:
            ok, usage = await _stream(controller, bridge, prompt, emit, timing)
        finally:
            if timing.model:
                span[metrics.REQUEST_MODEL] = timing.model
            if usage is not None and usage.model:
                span[metrics.RESPONSE_MODEL] = usage.model
            span.update(metrics.token_attributes(_usage(controller, usage)))
    return ok


async def _stream(
    controller: TurnController,
    bridge: AgentBridge,
    prompt: Prompt,
    emit: Emit,
    timing: TurnTiming,
) -> tuple[bool, Usage | None]:
    """The provider's events to the sidebar. A usage or quota limit it reports, in
    its words or by failing outright, is kept in ``controller.quota`` (ADR 0080)."""
    try:
        return await _events(controller, bridge, prompt, emit, timing)
    except Exception as exc:
        if controller in _stopping:
            # The provider failed as it was stopped: that is the Stop, not a failure.
            await asyncio.Event().wait()
        if not isinstance(exc, RuntimeError) or not is_quota(str(exc)):
            raise
        # Said once, by the limit line or the switch to another agent (_carry_on).
        controller.quota = str(exc)
        return False, None


async def _events(
    controller: TurnController,
    bridge: AgentBridge,
    prompt: Prompt,
    emit: Emit,
    timing: TurnTiming,
) -> tuple[bool, Usage | None]:
    gateway = controller.gateway
    ok = False
    usage: Usage | None = None
    event: AgentEvent
    controller.reply = ""
    async for event in bridge.send(prompt):
        if controller in _stopping:
            # Stopped: what the provider says as it stops is neither shown nor acted
            # on. The stream is still read, so the cancel lands inside the provider's
            # own code and its cleanup runs at once.
            continue
        if isinstance(event, MessageDelta):
            # The agent's last message this prompt: a step's note comes from it.
            controller.reply = (
                event.text if event.new_message else controller.reply + event.text
            )
        if (
            isinstance(event, Message)
            and event.level != "info"
            and is_quota(event.text)
        ):
            # Said once, by the limit line or the switch to another agent (_carry_on).
            controller.quota = event.text
            continue
        if isinstance(event, Execution):
            timing.model, timing.mode = event.model, event.mode
            # Each effort the turn's prompts ran at, in order ("high, medium" when
            # its routine steps ran at medium), so the timing line says so.
            efforts = [e for e in timing.effort.split(", ") if e]
            if event.effort and event.effort not in efforts:
                timing.effort = ", ".join([*efforts, event.effort])
        if isinstance(event, (MessageDelta, Message)):
            timing.response()
        if isinstance(event, Trail) and event.picture:
            event = event.model_copy(
                update={"picture": picture_path(gateway, event.picture)}
            )
        if isinstance(event, Usage):
            controller.meter.update(event.context_used, event.context_window)
            usage = event
        if isinstance(event, EditorAction):
            # A provider's own scene tool (Codex) is admitted like edit_scene.
            try:
                scene = controller.admit_live_edit(event.context)
            except ValueError as exc:
                bridge.editor_result(
                    event.request_id, {"success": False, "message": str(exc)}
                )
                continue
            try:
                # A model made in this change is loaded from its stage (ADR 0055).
                staged = await gateway.staged_files(dict(event.payload))
            except ValueError as exc:
                controller.record_live_edit(scene, False)
                bridge.editor_result(
                    event.request_id, {"success": False, "message": str(exc)}
                )
                continue
            event = event.model_copy(update={"staged": staged})
            controller.expect_live(event.request_id, scene, event.payload)
        if isinstance(event, Done):
            ok = event.ok
            continue
        if isinstance(event, Message) and event.level == "warn":
            event = _with_cause(event, getattr(gateway, "machine_problem", ""))
        emit(event.model_dump())
    if controller in _stopping:
        # The provider has stopped: the turn waits here for its cancel, never going on
        # as if the provider had failed.
        await asyncio.Event().wait()
    return ok, usage


def _with_cause(event: Message, problem: str) -> Message:
    """A provider's "stopped with an error" after a call ran into a full disk or a
    stopped Docker: the cause first, in plain words."""
    if not problem or problem in event.text:
        return event
    if not (event.details or machine_health.provider_failure(event.text)):
        return event
    said = event.text.rstrip(".")
    return event.model_copy(update={"text": f"{problem} ({said}.)"})


def picture_path(gateway: Any, path: str) -> str:
    """A picture a tool call named, as a file the sidebar can load: a res:// path
    from the change's stage when it is there, else from the project; "" when the
    picture isn't on disk."""
    found: list[Path] = []
    if path.startswith("res://"):
        relative = path.removeprefix("res://")
        transaction = getattr(gateway, "transaction", None)
        if transaction is not None:
            found.append(Path(transaction.stage) / relative)
        project = getattr(gateway, "project", None)
        if project is not None:
            found.append(Path(project) / relative)
    else:
        found.append(Path(path))
    for candidate in found:
        if candidate.is_absolute() and candidate.is_file():
            return str(candidate)
    return ""


async def settle_compaction(controller: TurnController) -> None:
    """Wait for a session summary still being written.

    A Stop of the waiting request never cancels the summary itself (``wait``
    doesn't cancel what it waits for), so it is saved and the next request
    starts fresh."""
    task = controller.compaction
    if task is None:
        return
    if not task.done():
        controller.gateway.progress("Summarising the session…")
    await asyncio.wait({task})
    if controller.compaction is task:
        controller.compaction = None


async def run_turn(
    controller: TurnController,
    bridge: AgentBridge,
    prompt: Prompt,
    emit: Emit,
    timing: TurnTiming,
    compact: Callable[[], Coroutine[Any, Any, Any]] | None = None,
    *,
    request: str = "",
    chat_id: str = "",
    todo: done_when.Todo | None = None,
    steps: Steps | None = None,
    fallback: Fallback | None = None,
) -> str:
    """Run one user request; returns its outcome ("done" or "failed").

    ``fallback`` offers another agent when the provider stops on a usage or quota
    limit; the staged change waits meanwhile and the other agent carries it on.

    ``todo`` is the to-do the user pressed Go on (ADR 0060): its done-when items are
    checked once the change passes Joinery's checks. ``steps`` runs a to-do's
    independent steps as parallel tasks when the project asks for that (ADR 0072);
    the agent then hears back once, at the end or when a step fails.

    A turn whose change was dropped (it failed its checks, or needs the user
    first) is "failed" even when the provider finished well. The session
    summary goes ahead of the prompt only in the chat it summarises.

    When the provider is done, a change the agent didn't submit is submitted for
    it. If that fails with problems the agent can fix, the agent is asked once
    more in the same turn; a change that still fails is dropped, and Joinery says
    so in its own line.
    """
    gateway = controller.gateway
    # The turn's spans: the chat host shares its timing with the gateway already.
    lent = getattr(gateway, "timing", None) is None
    if lent:
        gateway.timing = timing
    outcome = "failed"
    _stopping.discard(controller)
    try:
        outcome = await _run_turn(
            controller,
            bridge,
            prompt,
            emit,
            timing,
            compact,
            request,
            chat_id,
            todo,
            steps,
            fallback,
        )
    except asyncio.CancelledError:
        outcome = "stopped"
        # The checks and the offline scene-test workers they drive run in their
        # own task: cancelling this turn alone does not reach them. Stopping the
        # turn cancels that task (TurnController._stop_checks), so a sidebar Stop
        # never leaves a worker reading a stage nobody owns.
        with contextlib.suppress(Exception, asyncio.CancelledError):
            await controller.cancel("stopped")
        raise
    finally:
        _stopping.discard(controller)
        controller.close_send_back()
        _save_metrics(controller, timing, outcome)
        if lent and gateway.timing is timing:
            gateway.timing = None
    return outcome


def _save_metrics(controller: TurnController, timing: TurnTiming, outcome: str) -> None:
    """Write the change's spans; measuring never fails the change it measures."""
    # Only a change this turn put in review: a question asked while an earlier
    # change waits is a request of its own.
    last = controller.last_result
    transaction = last.transaction_id if last is not None else ""
    trace = timing.trace
    if trace.path is not None:
        return
    if getattr(controller, "todo", None) is not None:
        trace.attributes.setdefault(metrics.STEPS_MODE, "one_by_one")
    trace.attributes.update(
        {
            metrics.OUTCOME: outcome,
            metrics.TRANSACTION: transaction,
            metrics.AGENT: controller.agent_id,
            metrics.TASK: getattr(controller.gateway, "task_id", ""),
            metrics.RESPONSE_MODEL: timing.model,
            metrics.SUBMITS: controller.attempts
            + controller.review_rounds
            + controller.check_rounds,
            # The reviewer's and the done-when checks' send-backs alike.
            metrics.SEND_BACKS: controller.review_rounds + controller.check_rounds,
            metrics.PRECHECKS: getattr(controller, "prechecks", 0),
        }
    )
    project = getattr(controller.gateway, "project", None)
    if project is None:
        return  # a host without a project folder keeps no evidence
    with contextlib.suppress(OSError, ValueError):
        trace.save(project)


async def _together(
    controller: TurnController,
    bridge: AgentBridge,
    prompt: Prompt,
    emit: Emit,
    timing: TurnTiming,
    steps: Steps,
    todo: done_when.Todo,
    together: list[int],
) -> bool:
    """Run ``together`` as parallel tasks, then hand the agent what is left, once.

    Returns the agent's ``Done.ok``, or True when nothing was left for it."""
    from bridge.steps import made_note, unchecked

    trace = timing.trace
    trace.attributes[metrics.STEPS_MODE] = "together"
    trace.attributes[metrics.STEPS_TOGETHER] = len(together)
    controller.stepping = True
    try:
        outcomes = await steps(todo, together)
    except ValueError as exc:
        # Tasks are off: the agent makes every step itself, as before.
        trace.attributes[metrics.STEPS_MODE] = "one_by_one"
        trace.attributes[metrics.STEPS_TOGETHER] = 0
        emit({"kind": "notice", "level": "info", "text": str(exc)})
        controller.stepping = False
        lead = prompt.model_copy(
            update={"text": done_when.go_prompt(todo), "attachments": (), "primer": ""}
        )
        return await stream(controller, bridge, lead, emit, timing)
    finally:
        controller.stepping = False
    failed = [o for o in outcomes if not o.made]
    trace.attributes[metrics.STEPS_FAILED] = len(failed)
    for outcome in outcomes:
        start = int(outcome.started * 1e9) if outcome.started else time.time_ns()
        end = start + int(outcome.seconds * 1e9)
        trace.add(
            metrics.STEP,
            f"step {outcome.number}",
            start,
            end,
            {
                metrics.STEP_NUMBER: outcome.number,
                metrics.STEP_STATE: outcome.state,
                metrics.TASK: outcome.task_id,
            },
            failed=not outcome.made,
        )
    if not done_when.remaining(todo, outcomes):
        trace.attributes[metrics.STEPS_BACK] = False
        if todo.done_when:
            results = unchecked(todo, len(outcomes))
            emit(
                {
                    "kind": "todo",
                    "todo_id": todo.id,
                    "state": "checked",
                    "results": [r.as_dict() for r in results],
                    "summary": done_when.counts_line(results),
                }
            )
        emit(Message(text=made_note(outcomes)).model_dump())
        return True
    trace.attributes[metrics.STEPS_BACK] = True
    controller.gateway.progress("Going on with the steps left…")
    lead = prompt.model_copy(
        update={
            "text": done_when.steps_prompt(todo, outcomes),
            "attachments": (),
            "primer": "",
        }
    )
    return await stream(controller, bridge, lead, emit, timing, 1)


async def _fresh_fix(
    controller: TurnController,
    bridge: AgentBridge,
    fix: Prompt,
    emit: Emit,
    request: str,
) -> Prompt:
    """The fix after Joinery's checks, in a fresh session when the turn's session
    has grown past ``[agents] fresh_at`` (ADR 0090): the digest, the request, the
    change staged so far and the problems, instead of the whole turn again. The
    staged change is the gateway's, so nothing of it is lost."""
    start = await _fresh_start(controller, bridge, emit, request)
    if start is None:
        return fix
    return fix.model_copy(
        update={"text": "\n\n".join(p for p in [start, fix.text] if p)}
    )


async def _fresh_start(
    controller: TurnController, bridge: AgentBridge, emit: Emit, request: str = ""
) -> str | None:
    """A fresh provider session when the turn's session has grown past ``[agents]
    fresh_at`` (ADR 0090), and what its first prompt starts with: the digest, the
    request (when given) and the change staged so far. None, and the session goes
    on, when it is small, or there is no stage or no way to start one."""
    project = getattr(controller.gateway, "project", None)
    fresh = getattr(bridge, "new_session", None)
    tx = getattr(controller.gateway, "transaction", None)
    if fresh is None or not isinstance(project, Path) or tx is None:
        return None
    limit = request_digest.fresh_at(project)
    if limit <= 0 or controller.meter.used < limit:
        return None
    try:
        changes = list(tx.diff() if tx.state == "staging" else tx.changes)
    except (OSError, ValueError):
        return None
    await fresh()
    controller.meter.reset()
    emit(Usage().model_dump())
    digest = ""
    with contextlib.suppress(OSError, ValueError):
        digest = request_digest.build(project)
    parts = [
        digest,
        f"The request was: {request}" if request else "",
        staged_lines(changes),
    ]
    return "\n\n".join(p for p in parts if p)


def _stepwise(
    controller: TurnController, prompt: Prompt, todo: done_when.Todo | None
) -> Prompt | None:
    """The first step's prompt when the to-do the user pressed Go on is built a step
    per prompt (``done_when.stepwise``), else None (it is built in one)."""
    project = getattr(controller.gateway, "project", None)
    if todo is None or not isinstance(project, Path):
        return None
    if not done_when.stepwise(todo, done_when.run_steps_mode(project)):
        return None
    whole = done_when.go_prompt(todo)
    if whole not in prompt.text:
        return None
    first = done_when.step_prompt(todo, 0, first=True)
    return prompt.model_copy(
        update={
            "text": prompt.text.replace(whole, first),
            "request": prompt.request.replace(whole, first),
        }
    )


def _capped(prompt: Prompt, todo: done_when.Todo, index: int) -> Prompt:
    """Step ``index``'s prompt with its effort limit (ADR 0094): a routine step runs
    at medium at most, a step that makes a model, art or sound, or debugs, at the
    request's own effort."""
    cap = step_effort_cap(todo.step_line(index))
    selection = prompt.selection.model_copy(update={"effort_cap": cap})
    return prompt.model_copy(update={"selection": selection})


def _submitted(controller: TurnController) -> bool:
    """The agent handed its change over (or Joinery has a result for it)."""
    return controller.last_result is not None or controller.attempts > 0


def _conflicted(controller: TurnController) -> bool:
    """A precheck found another change owning a staged file: no more steps."""
    return bool(getattr(controller, "conflict", ""))


#: Said once when a to-do stops on something only the user can clear.
STEPS_WAIT = (
    "Stopped after step {n} of {total}: {blocker} The other {left} step(s) would "
    "meet the same, so they haven't run; they wait on the to-do."
)


def _stop_blocked(
    controller: TurnController, todo: done_when.Todo, index: int, emit: Emit
) -> bool:
    """Step ``index`` met something only the user can clear (the gateway's
    ``user_blocker``: the art gate, files whose origin only they can declare, a
    precheck that needs them). Every later step would meet it again, so the to-do
    stops here: the step is marked skipped (never done), and the user hears once
    what to do. True when it stopped."""
    blocker = str(getattr(controller.gateway, "user_blocker", "") or "")
    if not blocker:
        return False
    if todo.state(index) not in {"done", "skipped"} and controller.todo is todo:
        with contextlib.suppress(ValueError, TypeError):
            controller.todo_step(
                {"step": index + 1, "state": "skipped", "note": "Waits for you"}
            )
    left = len(todo.steps) - index - 1
    if left > 0:
        text = STEPS_WAIT.format(
            n=index + 1, total=len(todo.steps), blocker=blocker.rstrip(), left=left
        )
        emit({"kind": "notice", "level": "info", "text": text})
    return True


async def _step_by_step(
    controller: TurnController,
    bridge: AgentBridge,
    first: Prompt,
    emit: Emit,
    timing: TurnTiming,
    todo: done_when.Todo,
) -> bool:
    """Build ``todo`` a step per prompt: ``first`` is step 1's; each step after it
    hears the plan, what the steps before it made (their notes) and its own step,
    in a fresh session from the digest and the staged change once the session has
    grown past ``[agents] fresh_at``, so one session never carries every step's
    reads. The last step submits. Returns the provider's ``Done.ok``."""
    trace = timing.trace
    prompts = fresh = 0
    tools = await _step_tools(controller, todo, 0)
    if tools:
        # Step 1's prompt was written before its tools were looked up.
        now = f"Now step 1 of {len(todo.steps)}: {todo.step_line(0)}"
        first = first.model_copy(
            update={"text": first.text.replace(now, f"{now}\n\n{tools}", 1)}
        )
    _begin_step(controller, todo, 0)
    ok = await stream(controller, bridge, _capped(first, todo, 0), emit, timing)
    prompts += 1
    blocked = _stop_blocked(controller, todo, 0, emit)
    if (
        ok
        and not blocked
        and not controller.quota
        and not _submitted(controller)
        and not _conflicted(controller)
    ):
        prompts += await _end_step(controller, bridge, first, emit, timing, todo, 0)
    for index in range(1, len(todo.steps)):
        if (
            not ok
            or blocked
            or controller.quota
            or _submitted(controller)
            or _conflicted(controller)
        ):
            break
        if todo.state(index) in {"done", "skipped"} and index < len(todo.steps) - 1:
            continue  # the agent did it already
        controller.gateway.progress(f"Step {index + 1} of {len(todo.steps)}…")
        tools = await _step_tools(controller, todo, index)
        text = done_when.step_prompt(todo, index, tools=tools)
        start = await _fresh_start(controller, bridge, emit)
        if start is not None:
            fresh += 1
            text = f"{start}\n\n{text}"
        step = first.model_copy(update={"text": text, "attachments": (), "primer": ""})
        _begin_step(controller, todo, index)
        ok = await stream(controller, bridge, _capped(step, todo, index), emit, timing)
        prompts += 1
        blocked = _stop_blocked(controller, todo, index, emit)
        if (
            ok
            and not blocked
            and not controller.quota
            and not _submitted(controller)
            and not _conflicted(controller)
        ):
            prompts += await _end_step(
                controller, bridge, step, emit, timing, todo, index
            )
    trace.attributes[metrics.STEPS_PROMPTS] = prompts
    trace.attributes[metrics.STEPS_FRESH] = fresh
    return ok


async def _step_tools(
    controller: TurnController, todo: done_when.Todo, index: int
) -> str:
    """The project tools step ``index``'s own words point to, with their arguments,
    for its prompt (``done_when.step_tools``); "" when none match or the project's
    tools can't be listed now (the agent's discover_tools still can)."""
    discover = getattr(controller.gateway, "discover", None)
    if discover is None:
        return ""
    try:
        data = await discover()
    except (OSError, RuntimeError, ValueError, TimeoutError):
        return ""
    return done_when.step_tools(search_tools(data, todo.step_line(index)))


def _begin_step(controller: TurnController, todo: done_when.Todo, index: int) -> None:
    """Joinery checks step ``index`` off as started itself: no todo_step round trip."""
    if todo.state(index) or controller.todo is not todo:
        return
    with contextlib.suppress(ValueError, TypeError):
        controller.todo_step({"step": index + 1, "state": "started"})


async def _end_step(
    controller: TurnController,
    bridge: AgentBridge,
    step: Prompt,
    emit: Emit,
    timing: TurnTiming,
    todo: done_when.Todo,
    index: int,
) -> int:
    """After a step that is not the last: unless the agent checked it off itself,
    Joinery marks it done with the reply's last line as its note. When the asset gate
    refuses that (files that don't match joinery.lock), the agent gets one prompt to
    fix them, at the request's own effort. Returns the prompts that took."""
    if index == len(todo.steps) - 1 or controller.todo is not todo:
        return 0
    if getattr(controller.gateway, "user_blocker", ""):
        return 0  # nothing was made: never checked off as done
    asked = 0
    while todo.state(index) not in {"done", "skipped"}:
        note = done_when.step_note(controller.reply)
        try:
            answer = await controller.todo_step_checked(
                {"step": index + 1, "state": "done", "note": note}
            )
        except (ValueError, TypeError):
            return asked
        if answer.get("status") != "not_done" or asked:
            return asked
        problems = "\n".join(f"- {p}" for p in answer.get("problems", []))
        fix = step.model_copy(update={"text": f"{answer['next']}\n{problems}"})
        asked += 1
        if not await stream(controller, bridge, fix, emit, timing) or (
            controller.quota or _submitted(controller)
        ):
            return asked
    return asked


async def _build(
    controller: TurnController,
    bridge: AgentBridge,
    prompt: Prompt,
    emit: Emit,
    timing: TurnTiming,
) -> bool:
    """The build step of a planned request: a fresh provider session that starts
    from a short digest of the project and the plan (the to-do), not from the reads
    and searches of the planning. Without a way to start a fresh session the build
    goes on in the same one. Returns the provider's ``Done.ok``."""
    todo = controller.todo
    assert todo is not None
    controller.build_next = False
    timing.trace.attributes[metrics.SPLIT] = True
    fresh = getattr(bridge, "new_session", None)
    digest = ""
    if fresh is not None:
        await fresh()
        controller.meter.reset()
        emit(Usage().model_dump())
        project = getattr(controller.gateway, "project", None)
        if isinstance(project, Path):
            with contextlib.suppress(OSError, ValueError):
                digest = request_digest.build(project)
    controller.gateway.progress("Building from the plan…")
    project = getattr(controller.gateway, "project", None)
    stepping = isinstance(project, Path) and done_when.stepwise(
        todo, done_when.run_steps_mode(project)
    )
    text = (
        done_when.step_prompt(todo, 0, first=True, planned=True)
        if stepping
        else done_when.build_prompt(todo)
    )
    build = prompt.model_copy(
        update={
            "text": f"{digest}\n\n{text}" if digest else text,
            # The sketch and other pictures the request came with stay.
            "primer": "",
        }
    )
    if stepping:
        return await _step_by_step(controller, bridge, build, emit, timing, todo)
    return await stream(controller, bridge, build, emit, timing, 1)


async def _carry_on(
    controller: TurnController,
    bridge: AgentBridge,
    prompt: Prompt,
    emit: Emit,
    timing: TurnTiming,
    fallback: Fallback | None,
) -> tuple[bool, AgentBridge]:
    """The provider stopped on a usage or quota limit: offer another agent and, if
    the user takes it (or the project names one), let it carry the turn on with the
    change staged so far. Returns its ``Done.ok`` and the bridge the turn now uses;
    without a fallback the turn ends as it would have, saying why (``limit_notice``).
    A fallback that carries nothing on has said why itself. The new agent starts
    a fresh session: its first prompt leads with Joinery's short project digest,
    so a stall does not re-send the long chat. A genuine follow-up (no quota) is
    untouched: it keeps its own session's context."""
    reason = ""
    while controller.quota and fallback is not None:
        reason, controller.quota = controller.quota, ""
        offered = await fallback(reason)
        if offered is None:
            return False, bridge
        bridge, text = offered
        # Token totals are per provider session; the new one starts from zero.
        controller.usage_totals = (0, 0, 0)
        project = getattr(controller.gateway, "project", None)
        digest = ""
        if callable(getattr(bridge, "new_session", None)) and isinstance(project, Path):
            with contextlib.suppress(OSError, ValueError):
                digest = request_digest.build(project, stalled=reason)
        carried = prompt.model_copy(
            update={
                "text": f"{digest}\n\n{text}" if digest else text,
                "primer": "",
                "selection": Selection(),
            }
        )
        ok = await stream(controller, bridge, carried, emit, timing)
        if ok or not controller.quota:
            return ok, bridge
    reason, controller.quota = controller.quota or reason, ""
    if reason:
        emit(limit_notice(reason))
    return False, bridge


async def _run_turn(
    controller: TurnController,
    bridge: AgentBridge,
    prompt: Prompt,
    emit: Emit,
    timing: TurnTiming,
    compact: Callable[[], Coroutine[Any, Any, Any]] | None,
    request: str,
    chat_id: str,
    todo: done_when.Todo | None = None,
    steps: Steps | None = None,
    fallback: Fallback | None = None,
) -> str:
    # The session may be being summarised while the user reviewed; wait for it.
    await settle_compaction(controller)
    if controller.primer and controller.primer_chat == chat_id:
        prompt = prompt.model_copy(update={"primer": controller.primer})
    controller.primer = controller.primer_chat = ""
    # The reviewer reads the change with the same model choice.
    controller.selection = prompt.selection.model_dump()
    controller.begin(request or prompt.text, todo)
    controller.gateway.progress("Thinking through your request…")
    project = getattr(controller.gateway, "project", None)
    together = (
        done_when.runs_together(todo, done_when.run_steps_mode(project))
        if todo is not None and steps is not None and project is not None
        else []
    )
    if together:
        # Go on a to-do whose steps run together: the steps first, then the agent.
        assert todo is not None and steps is not None
        ok = await _together(
            controller, bridge, prompt, emit, timing, steps, todo, together
        )
    else:
        first = _stepwise(controller, prompt, todo)
        if first is not None and todo is not None:
            ok = await _step_by_step(controller, bridge, first, emit, timing, todo)
        else:
            ok = await stream(controller, bridge, prompt, emit, timing)
        if not ok and controller.quota:
            ok, bridge = await _carry_on(
                controller, bridge, prompt, emit, timing, fallback
            )
        if controller.build_next and controller.todo is not None:
            # A big request's plan is done: build it in a fresh session (ADR 0090).
            ok = await _build(controller, bridge, prompt, emit, timing)
        if controller.steps_together and controller.todo is not None and steps:
            # The agent's to-do ran on without Go: its steps run now, as tasks.
            together, controller.steps_together = controller.steps_together, []
            ok = await _together(
                controller,
                bridge,
                prompt,
                emit,
                timing,
                steps,
                controller.todo,
                together,
            )
    asked = 0
    allowed = MAX_CONTINUATIONS
    escalated = False
    while True:
        result = await controller.end(ok, last=asked >= allowed)
        if result is None or result.status != "failed" or result.final:
            break
        # Joinery submitted the change the agent left, and it failed: the agent
        # gets one chance in this turn to fix it.
        asked += 1
        timing.trace.attributes[metrics.CONTINUATIONS] = asked
        fix = await _fresh_fix(
            controller,
            bridge,
            continuation(prompt, result),
            emit,
            request or prompt.text,
        )
        light = "" if escalated else fix_model(controller, result)
        if light:
            # A routine fix (tests, imports, references) on the light model; if
            # its fix fails too, the main model gets one more go (ADR 0090).
            fix = fix.model_copy(
                update={"selection": fix.selection.model_copy(update={"model": light})}
            )
            allowed += 1
            escalated = True
        ok = await stream(controller, bridge, fix, emit, timing, asked)
        if not ok and controller.quota:
            ok, bridge = await _carry_on(
                controller, bridge, prompt, emit, timing, fallback
            )
    last = controller.last_result
    dropped = (
        last is not None and last.final and last.status in {"failed", "needs_user"}
    )
    # The agent may have said there is nothing to review: the chat says what is.
    said = left_notice(result) if result is not None and result is last else None
    if last is not None and last.status == "failed" and last.final:
        emit(failure_notice(last))
    elif said is not None:
        emit(said)
    elif last is not None and last.status == "in_review" and last.problems:
        emit(held_notice(last))
    emit(Done(ok=ok).model_dump())
    if compact is not None and controller.needs_compaction():
        # Runs while the user reviews; the next request waits for it.
        controller.compaction = asyncio.create_task(compact())
    return "done" if ok and not dropped else "failed"
