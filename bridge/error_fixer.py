"""Console errors, fixed as reviewed changes: the chat host's side of ADR 0075.

The sidebar sends what the console printed (``errors_seen``: the editor's Output,
the game's log, GUT's output) and the playtester hands over its report's errors.
:mod:`joinery.console_errors` reads and groups them; this module decides what
happens to each group and keeps the sidebar's Errors list (``{kind: "errors"}``)
up to date.

``[agents] fix_errors = "ask"`` offers each new group once ("Godot reported an
error: … Debug / Always fix errors like this / Dismiss"), and Fix or Fix all on the
list starts fixes. ``"auto"`` starts them at once. Either way a fix is a debug task
(bridge.crew): the debugger finds the cause and a worker stages the fix, which the
user accepts or discards like any other change. Nothing is ever accepted here.

No agent turn is spent on what isn't the game's: errors from Godot's import cache
being briefly out of date are read again from disk first
(:func:`joinery.console_errors.fold_imports`), and each new group is triaged first
(:func:`joinery.console_errors.triage`), and an editor message or a Joinery bug is
listed as such at once. A Joinery bug (its addon, a ``_joinery_`` meta key, the copies
kept in ``.joinery/``) is also logged for Joinery in ``.joinery/joinery-errors.jsonl``. Errors that wait together go to one debugger turn (up to
``BATCH``), not one turn each in series.

The automatic mode keeps to its limits: ``fix_errors_at_once`` fixes at a time and
never more than the project's free turns, ``fix_errors_cooldown`` seconds between
two starts, nothing for an error whose file a change waiting for review holds, no
fix for an error that showed while such a change was open in that same file (that
change brought it), and after two failed tries a group waits for the user. A shared
debug turn that ends before a diagnosis leaves that one error for the user and
splits the rest of the batch into their own turns; new turns begin with the errors
seen most often.

Automatic fixes are unattended work: when the project names off-peak hours
(``[agents] idle_hours``), a new fix waits in the queue until those hours, while a fix
the user asked for starts at once. A routine error in one project script is diagnosed
on the project's light model (``[agents] light_model``); a failed light diagnosis gets
one try on the main model before the error waits for the user.

Nothing here knows which provider runs: the same host serves every agent.
"""

from __future__ import annotations

import asyncio
import contextlib
import re
import time
from collections.abc import Callable, Iterable, Mapping
from datetime import datetime
from pathlib import Path
from typing import Any, Protocol

from bridge.protocol import Prompt
from joinery import background, idle_runs, routing
from joinery import console_errors as ce
from joinery.debugging import DebugRequest

Emit = Callable[[dict[str, Any]], None]
#: Changes waiting for review now: {transaction id: project-relative files}.
Pending = Callable[[], Mapping[str, Iterable[str]]]

GAVE_UP = (
    "Joinery tried to fix this twice and it still happens, so it stopped trying on its "
    "own. Fix tries once more."
)
HELD = "Waits: its file is in a change waiting for review."
CAME_WITH = "Came with a change waiting for review; decide that change first."
FINAL = frozenset({"accepted", "discarded", "done", "failed", "stopped"})
#: Errors one debugger turn takes at most.
BATCH = 6
#: What the list says when the debugger found nothing in the project to change.
EXPLAINED = "No project change fixes it."
#: What the list says for the errors left over from a failed shared debug turn.
SPLIT = "Its shared debug turn failed; it will be diagnosed on its own."
#: How much a kind matters when choosing which error to debug first.
_KIND_RANK = {"error": 0, "test": 1, "warning": 2}
#: A label prefix is wording, not part of the error's diagnosis difficulty.
_ERROR_LABEL = re.compile(r"^(?:USER\s+|SCRIPT\s+)?(?:PARSE\s+)?ERROR:\s*", re.IGNORECASE)


def _impact(group: ce.Group) -> tuple[int, int, float]:
    """Order candidates by impact: seen most often, then the more serious kind,
    then the one that has waited longest. Ascending order starts with the best."""
    return (-group.count, _KIND_RANK.get(group.kind, 1), group.first_seen)


class FixCrew(Protocol):
    """What the fixer needs from bridge.crew.Crew."""

    observers: list[Callable[[Any], None]]

    def capacity(self) -> int: ...

    def working(self) -> list[Any]: ...

    async def debug(
        self,
        request: DebugRequest,
        prompt: Prompt,
        *,
        title: str = "",
        at_once: int = 1,
        console: bool = False,
    ) -> Any: ...


class ErrorFixer:
    """The chat host's error groups, offers and fixes."""

    def __init__(
        self,
        project: Path,
        crew: FixCrew,
        emit: Emit,
        prompt: Callable[[], Prompt],
        *,
        pending: Pending = dict,
        clock: Callable[[], float] = time.monotonic,
        wall: Callable[[], float] = time.time,
    ) -> None:
        self.project = project
        self.crew = crew
        self._emit = emit
        self._prompt = prompt
        self._pending = pending
        self._clock = clock
        self._wall = wall
        self.book = ce.Book.load(project)
        #: Fix tasks: {task id: its group ids}, and the state each was last seen in.
        self._tasks: dict[str, list[str]] = {}
        self._states: dict[str, str] = {}
        self._task_of: dict[str, Any] = {}
        #: Groups spared from a failed shared turn: each gets its own debug turn.
        self._separate: set[str] = set()
        self._last_start: float | None = None
        self._offered: set[str] = set()
        #: Groups that already had their one main-model retry after a light diagnosis
        #: failed, and the model each debug task was started on.
        self._retried_main: set[str] = set()
        self._models: dict[str, str] = {}
        self._settings: ce.Settings | None = None
        self._settings_stamp: float = -1.0
        self._pumping = False
        crew.observers.append(self._observe)
        self._retriage()

    def _retriage(self) -> None:
        """Groups an earlier session left waiting that triage now sets aside."""
        now = self._wall()
        for group in self.book.groups.values():
            if group.status not in (ce.OPEN, ce.STOPPED):
                continue
            verdict = group.triage()
            if verdict:
                self._set_aside(group, verdict, now)

    # --- settings -----------------------------------------------------------------------

    def settings(self) -> ce.Settings:
        """joinery.toml's choices, read again whenever the file changed."""
        try:
            stamp = (self.project / "joinery.toml").stat().st_mtime
        except OSError:
            stamp = 0.0
        if self._settings is None or stamp != self._settings_stamp:
            self._settings = ce.settings(self.project)
            self._settings_stamp = stamp
        return self._settings

    async def set_mode(self, mode: str, group_id: str = "") -> None:
        """The Settings switch or "Always fix errors like this" on an offer: save the
        mode, then fix ``group_id`` (the offer's error) and any other open group."""
        ce.set_mode(self.project, mode)
        self._settings = None
        if group_id:
            await self.fix([group_id])
            return
        await self.pump()
        self.publish()

    # --- taking errors ------------------------------------------------------------------

    async def take_text(self, source: str, text: str) -> None:
        """Console text from the sidebar (``errors_seen``)."""
        source = source if source in ce.SOURCES else "output"
        await self.take(ce.parse(text[-200_000:], source))

    async def take_entries(self, entries: Iterable[ce.Entry]) -> None:
        await self.take(list(entries))

    async def take_playtest(self, items: list[dict[str, Any]]) -> None:
        """A playtest report's items: its script and engine errors."""
        await self.take(ce.from_playtest(items))

    async def take(self, entries: list[ce.Entry]) -> None:
        settings = self.settings()
        if settings.mode == "off":
            return
        # Errors from a file still being imported: gone when it is imported now,
        # otherwise one finding per file with its cause.
        entries = ce.fold_imports(entries, self.project)
        now = self._wall()
        changed = False
        offer: ce.Group | None = None
        held = self._held()
        for entry in entries:
            if entry.kind == "warning" and not settings.warnings:
                continue
            if ce.ignored(entry, settings.ignore):
                continue
            group, fresh = self.book.add(entry, now)
            changed = True
            verdict = ce.triage_entry(entry)
            if fresh and verdict:
                # Not the game's: listed for what it is, never offered or fixed.
                self._set_aside(group, verdict, now)
                continue
            if group.status in (ce.EDITOR, ce.JOINERY):
                if verdict or group.status == ce.JOINERY:
                    continue
                # The game printed it too: it is the game's after all.
                group.status, group.note, fresh = ce.OPEN, "", True
            fixing = self._task_of.get(group.task_id)
            if group.status == ce.FIXING and fixing is not None:
                # Its change, once ready, says how often the error showed.
                with contextlib.suppress(AttributeError):
                    fixing.review_title = _fixed_title(self._fixed_by(group.task_id))
            reopened = self._recurred(group)
            if not (fresh or reopened):
                continue
            change = held.get(ce.where_file(group.where), "")
            if change:
                # It showed while a change to its own file waits for review: that
                # change brought it, and Joinery never fixes its own pending work.
                group.status, group.change, group.note = (
                    ce.FROM_CHANGE,
                    change,
                    CAME_WITH,
                )
                continue
            if group.status == ce.OPEN and group.id not in self._offered:
                offer = group
        if not changed:
            return
        # "auto" starts what is new; either mode starts what the user queued.
        await self.pump()
        if settings.mode == "ask" and offer is not None:
            self._offered.add(offer.id)
        self._save()
        self.publish(offer if settings.mode == "ask" else None)

    def _set_aside(self, group: ce.Group, verdict: str, now: float) -> None:
        note = ce.JOINERY_NOTE if verdict == ce.JOINERY else ce.EDITOR_NOTE
        group.settle(verdict, now, note)
        self.book.totals["triaged"] += 1
        if verdict == ce.JOINERY:
            # Never the debugger's: kept for Joinery instead.
            ce.log_own(self.project, group, now)

    def _recurred(self, group: ce.Group) -> bool:
        """An accepted fix's error came back: that fix failed; it is open again."""
        if group.status != ce.FIXED:
            return False
        group.declined = False
        self._failed(group, "The error came back after its fix was accepted.")
        return group.status == ce.OPEN

    # --- fixing -------------------------------------------------------------------------

    async def fix(self, group_ids: Iterable[str] | None = None) -> None:
        """Fix (one row), or Fix all (``None``): the groups wait for a free agent and
        start as turns free up. The user asking again clears a stop or a decline."""
        wanted = (
            [g for g in self.book.groups.values() if g.status in (ce.OPEN, ce.STOPPED)]
            if group_ids is None
            else [self.book.groups[i] for i in group_ids if i in self.book.groups]
        )
        for group in wanted:
            if group.status in (ce.OPEN, ce.STOPPED, ce.IGNORED, ce.FIXED):
                group.status, group.declined, group.note = ce.QUEUED, False, ""
        await self.pump(manual=True)
        self._save()
        self.publish()

    def ignore(self, group_id: str, ignore: bool = True) -> None:
        group = self.book.groups.get(group_id)
        if group is None or group.status in (ce.FIXING, ce.IN_REVIEW):
            return
        group.status, group.note = (ce.IGNORED if ignore else ce.OPEN), ""
        self._save()
        self.publish()

    def adopt(self, task: Any, group_id: str) -> None:
        """Debug on an offer (``debug_start`` with the group): its task fixes the group."""
        group = self.book.groups.get(group_id)
        if group is None:
            return
        self._link([group], task)
        self._save()
        self.publish()

    def running(self) -> int:
        """Fix tasks working now (one task may fix several groups)."""
        return len(
            {g.task_id for g in self.book.groups.values() if g.status == ce.FIXING}
        )

    async def pump(self, manual: bool = False) -> None:
        """Start what may start now: queued groups first, then, in "auto", open ones
        no one declined, most significant first, within the limits."""
        if self._pumping:
            return
        self._pumping = True
        try:
            await self._pump(manual)
        finally:
            self._pumping = False

    async def _pump(self, manual: bool) -> None:
        settings = self.settings()
        held = self._held()
        candidates = sorted(
            (
                g
                for g in self.book.groups.values()
                if g.status == ce.QUEUED
                or (settings.mode == "auto" and g.status == ce.OPEN and not g.declined)
            ),
            key=lambda g: (g.status != ce.QUEUED, _impact(g)),
        )
        waiting: list[ce.Group] = []
        allow = self._off_peak(settings)
        for group in candidates:
            if ce.where_file(group.where) in held:
                group.note = HELD
                continue
            if not allow and group.status == ce.OPEN and settings.mode == "auto":
                # A new automatic fix stays queued until the off-peak window; the
                # user's Fix (a queued group) still starts whenever they ask.
                group.status = ce.QUEUED
                group.note = _idle_note(settings.idle_hours)
                continue
            waiting.append(group)
        if not manual and self._cooling(settings):
            # Between two automatic starts only what the user asked for goes.
            waiting = [g for g in waiting if g.status == ce.QUEUED]
        # Errors waiting together share one debugger turn. One spared from a failed
        # turn is diagnosed alone, so a new failure can't hold the others again.
        while waiting:
            if self.running() >= settings.at_once or self.crew.capacity() <= 0:
                return
            batch = [waiting.pop(0)]
            if batch[0].id not in self._separate:
                while (
                    len(batch) < BATCH
                    and waiting
                    and waiting[0].id not in self._separate
                ):
                    batch.append(waiting.pop(0))
            await self._start(batch, settings)

    def _cooling(self, settings: ce.Settings) -> bool:
        if self._last_start is None:
            return False
        return self._clock() - self._last_start < settings.cooldown

    def cooldown_left(self) -> float:
        """Seconds before the next automatic start may happen."""
        if self._last_start is None:
            return 0.0
        return max(0.0, self.settings().cooldown - (self._clock() - self._last_start))

    def _off_peak(self, settings: ce.Settings) -> bool:
        """Whether an automatic fix may start now: outside the project's configured
        off-peak hours it waits. No hours configured (or "") means any hour."""
        if not settings.idle_hours:
            return True
        return idle_runs.in_hours(
            datetime.fromtimestamp(self._wall()), settings.idle_hours
        )

    def _debug_model(self, groups: list[ce.Group]) -> str:
        """The light model for one routine diagnosis, or "" for the main one. A
        shared batch, an error seen more than once and a main-model retry stay main."""
        if len(groups) != 1:
            return ""
        group = groups[0]
        if group.id in self._retried_main or not _routine_cap(group):
            return ""
        return routing.routing_settings(self.project).light_model(
            getattr(self.crew, "agent", "")
        )

    async def _start(self, groups: list[ce.Group], settings: ce.Settings) -> None:
        prompt = self._prompt()
        # A routine diagnosis on one project file is marked as routine work; the
        # debugger bridge gives it the light model when the project names one. An
        # explicit model choice by the user is never replaced.
        model = "" if prompt.selection.model else self._debug_model(groups)
        if model:
            cap = _routine_cap(groups[0])
            prompt = prompt.model_copy(
                update={
                    "selection": prompt.selection.model_copy(update={"effort_cap": cap})
                }
            )
        try:
            task = await self.crew.debug(
                _request(groups),
                prompt,
                title=_fixing_title(groups),
                at_once=settings.at_once,
                console=True,
            )
        except ValueError as exc:
            for group in groups:
                group.note = str(exc)[:200]
            return
        self._last_start = self._clock()
        self._models[str(task.id)] = model
        self.book.totals["fixes"] += 1
        self._link(groups, task)

    def _link(self, groups: list[ce.Group], task: Any) -> None:
        for group in groups:
            self._separate.discard(group.id)
            group.status, group.task_id, group.note = ce.FIXING, str(task.id), ""
            group.transaction_id, group.cause = "", ""
        with contextlib.suppress(AttributeError):
            task.review_title = _fixed_title(groups)
        self._tasks[str(task.id)] = [g.id for g in groups]
        self._task_of[str(task.id)] = task
        self._states[str(task.id)] = "working"

    # --- following fix tasks ------------------------------------------------------------

    def _fixed_by(self, task_id: str) -> list[ce.Group]:
        ids = self._tasks.get(task_id, [])
        return [self.book.groups[i] for i in ids if i in self.book.groups]

    def _observe(self, task: Any) -> None:
        if str(task.id) not in self._tasks:
            return
        state = str(task.state)
        cause = " ".join(str(getattr(task, "cause", "") or "").split())
        groups = self._fixed_by(str(task.id))
        for group in groups:
            group.cause = cause or group.cause
        if self._states.get(str(task.id)) == state:
            return
        self._states[str(task.id)] = state
        if not groups or state not in FINAL | {"in_review"}:
            return
        if state == "in_review":
            self.book.totals["ready"] += 1
        elif state == "accepted":
            self.book.totals["accepted"] += 1
        elif state == "discarded":
            self.book.totals["discarded"] += 1
        if (
            state == "failed"
            and getattr(task, "role", "") != "worker"
            and len(groups) > 1
        ):
            # One shared turn failed before diagnosing any of them: don't let it
            # hold the whole batch. One error waits for the user, the rest retry.
            self._split_failed_batch(groups, task)
        else:
            for group in groups:
                self._moved(group, task, state)
        if state in FINAL:
            self._tasks.pop(str(task.id), None)
            self._states.pop(str(task.id), None)
            self._task_of.pop(str(task.id), None)
            self._models.pop(str(task.id), None)
            for group in groups:
                group.task_id = "" if state != "accepted" else group.task_id
        self._save()
        self.publish()
        with contextlib.suppress(RuntimeError):
            asyncio.get_running_loop().call_soon(self._repump)

    def _split_failed_batch(self, groups: list[ce.Group], task: Any) -> None:
        """A shared debug turn failed before a diagnosis. Only the least significant
        error is left for the user: retrying that same turn was already shown to be
        blind. The others go back to waiting, each for its own fresh debug turn, so
        one bad error no longer holds the rest of the batch."""
        reason = str(getattr(task, "message", "") or "The fix didn't finish.")
        ordered = sorted(groups, key=_impact)
        failed, rest = ordered[-1], ordered[:-1]
        failed.status = ce.OPEN
        failed.note = f"Not diagnosed: {reason}"[:400]
        failed.declined = True  # only the user starts this one again
        mode = self.settings().mode
        for group in rest:
            # In "ask" they were the user's Fix all; in "auto" they wait normally.
            group.status = ce.QUEUED if mode != "auto" else ce.OPEN
            group.note = SPLIT
            group.declined = False
            self._separate.add(group.id)
        self._emit(
            {
                "kind": "notice",
                "level": "warn",
                "text": (
                    f"Couldn't diagnose {failed.label()}: {reason[:200]} "
                    f"The other {len(rest)} errors will be diagnosed on their own."
                ),
            }
        )

    def _moved(self, group: ce.Group, task: Any, state: str) -> None:
        """One group follows its fix task to ``state``."""
        if state == "in_review":
            group.status, group.transaction_id = ce.IN_REVIEW, str(task.transaction_id)
        elif state == "accepted":
            group.settle(ce.FIXED, self._wall())
        elif state in ("discarded", "stopped"):
            # The user said no: it stays listed, and only the user starts it again.
            group.status, group.declined = ce.OPEN, True
            group.note = (
                "Its fix was discarded." if state == "discarded" else "Stopped."
            )
        elif state == "done" and group.cause:
            # The debugger found the cause and nothing in the project to change: no
            # second try; the cause is behind the row's disclosure.
            group.settle(ce.EXPLAINED, self._wall(), EXPLAINED)
        else:
            reason = str(getattr(task, "message", "") or "The fix didn't finish.")
            if state == "failed" and getattr(task, "role", "") != "worker":
                light = self._models.get(str(getattr(task, "id", "")), "")
                if light and group.id not in self._retried_main:
                    # A light model never decides alone: give the main model one
                    # turn at the diagnosis it couldn't reach, then stop trying.
                    self._retried_main.add(group.id)
                    self._failed(
                        group, f"Not diagnosed on the light model: {reason[:170]}"
                    )
                    if group.status != ce.STOPPED:
                        group.status = ce.QUEUED
                        group.note += "; retrying once with the main model."
                    return
                if group.id in self._retried_main:
                    # The main model failed too: count it, so MAX_FAILURES holds.
                    self._failed(group, f"Not diagnosed: {reason[:200]}")
                    return
                # Its own debug turn never reached a diagnosis (or the file was
                # already claimed). Trying the same 240-second turn again wastes a
                # fix and teaches the agent nothing: leave it for the user.
                group.status = ce.OPEN
                group.note = f"Not diagnosed: {reason}"[:400]
                group.declined = True  # only the user starts this one again
                self._emit(
                    {
                        "kind": "notice",
                        "level": "warn",
                        "text": f"Couldn't diagnose {group.label()}: {reason[:200]}",
                    }
                )
            else:
                self._failed(group, reason[:400])

    def _repump(self) -> None:
        with contextlib.suppress(RuntimeError):
            background.spawn(self._pump_and_publish(), name="error-fixer-pump")

    async def _pump_and_publish(self) -> None:
        before = self.running()
        await self.pump()
        if self.running() != before:
            self._save()
            self.publish()

    def _failed(self, group: ce.Group, reason: str) -> None:
        group.failures += 1
        self.book.totals["failed"] += 1
        group.transaction_id = ""
        if group.failures >= ce.MAX_FAILURES:
            group.status, group.note = ce.STOPPED, GAVE_UP
            self.book.totals["stopped"] += 1
            self._emit(
                {
                    "kind": "notice",
                    "level": "warn",
                    "text": f"Couldn't fix {group.label()} after {group.failures} tries."
                    " Joinery won't try it again on its own; it's in the Errors list.",
                }
            )
        else:
            group.status, group.note = ce.OPEN, reason
            self._emit(
                {
                    "kind": "notice",
                    "level": "warn",
                    "text": (
                        f"Couldn't fix {group.label()} this time: {reason[:200]} "
                        "Joinery will try once more; it stays in the Errors list."
                    ),
                }
            )

    def decided(self, decision: Mapping[str, Any]) -> None:
        """A change was accepted or discarded: errors that came with it are settled.

        Discarded: they leave with it. Accepted: they are the project's now, and
        wait for a fix like any other."""
        transaction_id = str(decision.get("transaction_id", ""))
        if not transaction_id:
            return
        accepted = bool(decision.get("accepted"))
        changed = False
        for group in self.book.groups.values():
            if group.status == ce.FROM_CHANGE and group.change == transaction_id:
                group.change, group.note = "", ""
                group.status = ce.OPEN if accepted else ce.FIXED
                changed = True
        if changed:
            self._save()
            self.publish()
            with contextlib.suppress(RuntimeError):
                asyncio.get_running_loop().call_soon(self._repump)

    def _held(self) -> dict[str, str]:
        """Files in changes waiting for review: {file: transaction id}."""
        held: dict[str, str] = {}
        for transaction_id, files in self._pending().items():
            for path in files:
                held[str(path).removeprefix("res://")] = transaction_id
        return held

    # --- telling the sidebar ------------------------------------------------------------

    def event(self, offer: ce.Group | None = None) -> dict[str, Any]:
        settings = self.settings()
        data: dict[str, Any] = {
            "kind": "errors",
            "mode": settings.mode,
            "warnings": settings.warnings,
            "groups": [g.view() for g in self.book.listed(now=self._wall())]
            if settings.mode != "off"
            else [],
            "totals": dict(self.book.totals),
        }
        if offer is not None:
            data["offer"] = offer.view()
        return data

    def publish(self, offer: ce.Group | None = None) -> None:
        self._emit(self.event(offer))

    def _save(self) -> None:
        with contextlib.suppress(OSError):
            self.book.save()


# --- one request for the errors that wait together -------------------------------------


def _fixing_title(groups: list[ce.Group]) -> str:
    if len(groups) == 1:
        return groups[0].fixing_title()
    return f"Fixing {len(groups)} errors: " + "; ".join(g.title() for g in groups)[:120]


def _fixed_title(groups: list[ce.Group]) -> str:
    if len(groups) == 1:
        return groups[0].fixed_title()
    return f"Fixed {len(groups)} errors: " + "; ".join(g.title() for g in groups)[:120]


def _idle_note(hours: str) -> str:
    """The waiting group's honest note: the window it waits for."""
    span = hours.replace(" ", "").split("-")
    window = f"between {span[0]} and {span[1]}" if len(span) == 2 else "off-peak"
    return f"Waits: automatic fixes run {window}."[:200]


def _routine_cap(group: ce.Group) -> str:
    """The effort cap of a routine diagnosis, or "" when it needs the main model.

    One script/runtime error in one project script, seen once and not failed before,
    is routine (ADR 0090's ``step_effort_cap`` says what is deep: a crash, asset work,
    debugging). A message the parser labelled "Parse Error" is still routine once
    that label is taken off."""
    file = ce.where_file(group.where)
    if group.kind not in ("error", "test") or not file:
        return ""
    if Path(file).suffix.lower() not in {".gd", ".cs"}:
        return ""
    if group.count > 1 or group.failures:
        return ""
    text = _ERROR_LABEL.sub("", group.message)
    return routing.step_effort_cap(f"{text} {file}")


def _request(groups: list[ce.Group]) -> DebugRequest:
    """One debugger request for ``groups``: the first error's line, and each error's
    own lines, place and count, so the debugger reads them together."""

    def detail(group: ce.Group) -> str:
        return (
            group.context
            + f"\n\nSeen {group.count} time(s), in: "
            + ", ".join(ce.SOURCES.get(s, s) for s in group.counts)
            + (f"\nWhere: {group.where}" if group.where else "")
        )

    if len(groups) == 1:
        group = groups[0]
        return DebugRequest(
            error=(group.line or group.message)[:300],
            output=detail(group)[-12_000:],
        )
    share = 12_000 // len(groups)
    parts = [
        f"--- Error {index} of {len(groups)}: {group.line or group.message}\n"
        + detail(group)[-share:]
        for index, group in enumerate(groups, 1)
    ]
    return DebugRequest(
        error=(
            f"{len(groups)} errors that showed together: "
            + "; ".join(g.title() for g in groups)
        )[:300],
        output="\n\n".join(parts),
    )
