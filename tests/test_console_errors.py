"""Console errors: read, grouped, ignored, offered, and fixed as reviewed changes."""

from __future__ import annotations

import asyncio
import hashlib
import json
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any

import pytest

from bridge.error_fixer import GAVE_UP, HELD, SPLIT, ErrorFixer
from bridge.models import Selection
from bridge.protocol import Prompt
from bridge.reviewer import debug_selection
from joinery import cli
from joinery import console_errors as ce
from joinery.debugging import DebugRequest, Diagnosis
from joinery.gateway import ProjectGateway
from joinery.routing import ROUTINE_EFFORT
from tests.test_crew import CrewTest, makes, project  # noqa: F401  (fixture)

NULL = "SCRIPT ERROR: Invalid get index 'health' (on base: 'null instance')."
NULL_AT = NULL + "\n          at: _process (res://scripts/player.gd:42)\n"
OUTPUT = (
    "Godot Engine v4.7.stable\n"
    'res://scripts/enemy.gd:12 - Parse Error: Identifier "speed" not declared in the current scope.\n'
    + NULL_AT
    + 'E 0:00:03:0412   hud.gd:7 @ _ready(): Node not found: "Score" (relative to "/root/HUD").\n'
    "  <GDScript Source>hud.gd:7 @ _ready()\n"
    'WARNING: The parameter "delta" is never used.\n'
    "     at: _physics_process (res://scripts/enemy.gd:30)\n"
    "res://addons/joinery/plugin.gd:3 - Parse Error: x\n"
    "ERROR: ObjectDB instances leaked at exit (run with --verbose for details).\n"
)
GUT = (
    "res://test/unit/test_player.gd\n"
    "* test_jump_height\n"
    "    [Failed]:  Expected [3] to equal [4]\n"
    "          at line 18\n"
    "* test_walk\n"
)


def run(step: Callable[[], Any]) -> Any:
    return asyncio.run(step())


# --- reading -----------------------------------------------------------------------------


def test_console_text_is_read_into_errors_warnings_and_failed_tests() -> None:
    found = ce.parse(OUTPUT + GUT)
    shown = [
        (e.kind, e.message, e.where)
        for e in found
        if not ce.ignored(e) and not ce.triage_entry(e)
    ]
    assert shown == [
        (
            "error",
            'Parse Error: Identifier "speed" not declared in the current scope.',
            "res://scripts/enemy.gd:12",
        ),
        (
            "error",
            "Invalid get index 'health' (on base: 'null instance').",
            "res://scripts/player.gd:42",
        ),
        (
            "error",
            'Node not found: "Score" (relative to "/root/HUD").',
            "res://hud.gd:7",
        ),
        (
            "warning",
            'The parameter "delta" is never used.',
            "res://scripts/enemy.gd:30",
        ),
        (
            "test",
            "test_jump_height: Expected [3] to equal [4]",
            "res://test/unit/test_player.gd:18",
        ),
    ]
    # Engine noise is read but never listed; Joinery's own line is a Joinery bug.
    assert sum(1 for e in found if ce.ignored(e)) == 1
    assert [ce.triage_entry(e) for e in found if "addons/joinery" in e.where] == [
        "joinery"
    ]
    assert all(e.context for e in found)


def test_the_same_error_groups_into_one_with_a_count(tmp_path: Path) -> None:
    book = ce.Book(tmp_path)
    for _ in range(3):
        for entry in ce.parse(NULL_AT):
            book.add(entry)
    # The same message somewhere else is another error; run-to-run ids don't split one.
    elsewhere = NULL + "\n   at: _ready (res://scripts/boss.gd:9)\n"
    book.add(ce.parse(elsewhere)[0])
    first = ce.parse("ERROR: Can't free <Node#123456789>.")[0]
    again = ce.parse("ERROR: Can't free <Node#987654321>.")[0]
    assert ce.group_id(first) == ce.group_id(again)
    groups = sorted(book.groups.values(), key=lambda g: g.where)
    assert [(g.where, g.count) for g in groups] == [
        ("res://scripts/boss.gd:9", 1),
        ("res://scripts/player.gd:42", 3),
    ]
    # Output and the game's log print the same error: it counts once per sighting.
    player = groups[1]
    for entry in ce.parse(NULL_AT, "game"):
        book.add(entry)
    assert player.count == 3 and set(player.counts) == {"output", "game"}
    assert player.fixed_title() == (
        "Fixed: Invalid get index 'health' (on base: 'null instance'). (player.gd:42)"
        " — 3 times"
    )
    book.save()
    loaded = ce.Book.load(tmp_path)
    assert loaded.groups[player.id].count == 3 and loaded.totals["seen"] == 5


def test_the_ignore_list_and_warnings_come_from_joinery_toml(tmp_path: Path) -> None:
    (tmp_path / "joinery.toml").write_text(
        "[agents]\n"
        'fix_errors = "auto"\n'
        "fix_warnings = true\n"
        'ignore_errors = ["Node not found", "*never used*"]\n'
        "fix_errors_at_once = 9\n"
    )
    settings = ce.settings(tmp_path)
    assert settings.mode == "auto" and settings.warnings and settings.at_once == 3
    kept = [
        e.message
        for e in ce.parse(OUTPUT)
        if not ce.ignored(e, settings.ignore) and not ce.triage_entry(e)
    ]
    assert kept == [
        'Parse Error: Identifier "speed" not declared in the current scope.',
        "Invalid get index 'health' (on base: 'null instance').",
    ]
    ce.set_ignore(tmp_path, ["Score"])
    ce.set_mode(tmp_path, "off")
    again = ce.settings(tmp_path)
    assert again.ignore == ("Score",) and again.mode == "off"
    with pytest.raises(ValueError):
        ce.set_mode(tmp_path, "sometimes")
    assert ce.settings(tmp_path / "missing").mode == "ask"


def test_a_playtests_console_items_are_entries() -> None:
    items = [
        {
            "kind": "script_error",
            "detail": "Invalid call (×2)",
            "where": "res://a.gd:3",
            "count": 2,
        },
        {"kind": "softlock", "detail": "Stuck"},
        {"kind": "warning", "detail": "Unused", "where": ""},
    ]
    found = ce.from_playtest(items)
    assert [(e.kind, e.message, e.source) for e in found] == [
        ("error", "Invalid call", "playtest"),
        ("error", "Invalid call", "playtest"),
        ("warning", "Unused", "playtest"),
    ]


# --- deciding, with a fake crew ------------------------------------------------------------


@dataclass
class FakeTask:
    id: str
    title: str
    state: str = "working"
    transaction_id: str = ""
    message: str = ""
    review_title: str = ""
    cause: str = ""
    role: str = "worker"
    model: str = ""
    effort_cap: str = ""


@dataclass
class FakeCrew:
    """Records each debug start; the test moves its tasks along."""

    free: int = 3
    agent: str = "claude"
    observers: list[Callable[[Any], None]] = field(default_factory=list)
    started: list[tuple[DebugRequest, FakeTask]] = field(default_factory=list)

    def capacity(self) -> int:
        return self.free

    def working(self) -> list[Any]:
        return [t for _, t in self.started if t.state == "working"]

    async def debug(
        self,
        request: DebugRequest,
        prompt: Prompt,
        *,
        title: str = "",
        at_once: int = 1,
        console: bool = False,
    ) -> FakeTask:
        assert console, "A console error fix is followed in the Errors list"
        if len(self.working()) >= at_once:
            raise ValueError("Journeyman is already debugging an error; wait for it.")
        task = FakeTask(
            f"t{len(self.started) + 1}",
            title,
            model=prompt.selection.model,
            effort_cap=prompt.selection.effort_cap,
        )
        self.started.append((request, task))
        self.tell(task)
        return task

    def tell(self, task: FakeTask, state: str = "", transaction_id: str = "") -> None:
        if state:
            task.state = state
        if transaction_id:
            task.transaction_id = transaction_id
        for observer in list(self.observers):
            observer(task)


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


class Desk:
    """A fixer with a fake crew, a fake clock and the changes waiting for review."""

    def __init__(
        self, root: Path, toml: str, wall: Callable[[], float] | None = None
    ) -> None:
        (root / "joinery.toml").write_text("[agents]\n" + toml)
        self.events: list[dict[str, Any]] = []
        self.crew = FakeCrew()
        self.clock = Clock()
        self.pending: dict[str, list[str]] = {}
        self.fixer = ErrorFixer(
            root,
            self.crew,
            self.events.append,
            lambda: Prompt(text="", project_dir=str(root)),
            pending=lambda: self.pending,
            clock=self.clock,
            wall=wall if wall is not None else time.time,
        )

    def lists(self) -> list[dict[str, Any]]:
        return [e for e in self.events if e["kind"] == "errors"]

    def last(self) -> dict[str, Any]:
        return self.lists()[-1]

    def group(self, where: str) -> ce.Group:
        return next(
            g for g in self.fixer.book.groups.values() if g.where.endswith(where)
        )


def error_at(place: str, message: str = "Invalid get index 'health' on null") -> str:
    return f"SCRIPT ERROR: {message}\n   at: f (res://{place})\n"


def test_ask_offers_each_new_error_once_and_starts_nothing(tmp_path: Path) -> None:
    desk = Desk(tmp_path, "")

    async def go() -> None:
        await desk.fixer.take_text("output", error_at("player.gd:42"))
        await desk.fixer.take_text("output", error_at("player.gd:42"))
        await desk.fixer.take_text("game", error_at("player.gd:42"))

    run(go)
    offers = [e["offer"] for e in desk.lists() if "offer" in e]
    assert len(offers) == 1 and offers[0]["place"] == "player.gd:42"
    assert not desk.crew.started
    (row,) = desk.last()["groups"]
    assert row["count"] == 2 and row["status"] == "open"
    assert desk.last()["totals"]["seen"] == 3


def test_auto_starts_a_fix_per_new_error_within_the_limits(tmp_path: Path) -> None:
    desk = Desk(tmp_path, 'fix_errors = "auto"\nfix_errors_cooldown = 30\n')

    async def go() -> None:
        await desk.fixer.take_text("output", error_at("player.gd:42"))
        ((request, task),) = desk.crew.started
        assert task.title == "Fixing: Invalid get index 'health' on null (player.gd:42)"
        assert "res://player.gd:42" in request.output and request.error.startswith(
            "SCRIPT"
        )
        # More of it while it is being fixed: counted, never a second fix.
        await desk.fixer.take_text("output", error_at("player.gd:42") * 2)
        assert len(desk.crew.started) == 1
        assert (
            task.review_title
            == "Fixed: Invalid get index 'health' on null (player.gd:42) — 3 times"
        )
        # A second error waits: one fix at a time by default.
        await desk.fixer.take_text("output", error_at("enemy.gd:7"))
        assert len(desk.crew.started) == 1
        desk.crew.tell(task, "in_review", "tx1")
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        # Its slot is free, but the pause between automatic starts isn't over.
        assert len(desk.crew.started) == 1 and desk.fixer.cooldown_left() == 30
        desk.clock.now += 31
        await desk.fixer.pump()
        assert [t.title for _, t in desk.crew.started][-1].endswith("(enemy.gd:7)")
        # The project's turns are all taken: nothing more starts.
        desk.crew.free = 0
        await desk.fixer.take_text("output", error_at("hud.gd:3"))
        desk.clock.now += 31
        await desk.fixer.pump()
        assert len(desk.crew.started) == 2

    run(go)
    statuses = {g["place"]: g["status"] for g in desk.last()["groups"]}
    assert statuses == {
        "player.gd:42": "in_review",
        "enemy.gd:7": "fixing",
        "hud.gd:3": "open",
    }


def test_configured_off_peak_hours_hold_automatic_fixes_but_not_the_users(
    tmp_path: Path,
) -> None:
    now = [datetime(2026, 11, 12, 12, 0).timestamp()]
    desk = Desk(
        tmp_path,
        'fix_errors = "auto"\nfix_errors_cooldown = 0\n'
        'idle_hours = "22:00-07:00"\n',
        wall=lambda: now[0],
    )

    async def go() -> None:
        await desk.fixer.take_text("output", error_at("player.gd:42"))
        assert not desk.crew.started
        group = desk.group("player.gd:42")
        assert group.status == ce.QUEUED and "22:00" in group.note
        # The user's Fix starts at any hour, even while the window holds new ones.
        await desk.fixer.fix([group.id])
        assert len(desk.crew.started) == 1
        (_, first) = desk.crew.started[0]
        desk.crew.tell(first, "in_review", "tx1")
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        await desk.fixer.take_text("output", error_at("enemy.gd:7"))
        assert len(desk.crew.started) == 1
        assert desk.group("enemy.gd:7").status == ce.QUEUED
        # Once the off-peak window opens, the waiting fix starts on its own.
        now[0] = datetime(2026, 11, 12, 23, 0).timestamp()
        await desk.fixer.pump()
        assert len(desk.crew.started) == 2
        assert desk.crew.started[1][1].title.endswith("(enemy.gd:7)")

    run(go)
    # No window configured: an automatic fix still starts in the middle of the day.
    (tmp_path / "any-hour").mkdir()
    other = Desk(tmp_path / "any-hour", 'fix_errors = "auto"\n')
    run(lambda: other.fixer.take_text("output", error_at("hud.gd:3")))
    assert len(other.crew.started) == 1


def test_only_one_routine_script_error_is_marked_for_the_light_model(
    tmp_path: Path,
) -> None:
    (tmp_path / "joinery.toml").write_text(
        '[agents]\nlight_model = { claude = "haiku" }\n'
    )
    fixer = ErrorFixer(
        tmp_path,
        FakeCrew(),
        lambda _event: None,
        lambda: Prompt(text="", project_dir=str(tmp_path)),
    )

    def group(**fields: Any) -> ce.Group:
        defaults: dict[str, Any] = {
            "id": "x",
            "kind": "error",
            "message": "Invalid get index 'health' on null",
            "where": "res://player.gd:42",
        }
        return ce.Group(**{**defaults, **fields})

    assert fixer._debug_model([group()]) == "haiku"
    assert fixer._debug_model([group(counts={"output": 2})]) == ""
    assert fixer._debug_model([group(failures=1)]) == ""
    assert fixer._debug_model([group(where="res://art/p.png")]) == ""
    assert fixer._debug_model([group(where="")]) == ""
    assert fixer._debug_model([group(), group(id="y")]) == ""
    crash = group(message="The GPU driver crashed", where="res://boss.gd:9")
    assert fixer._debug_model([crash]) == ""
    # The debugger bridge turns the routine marker into the project's light model.
    chosen = debug_selection(
        tmp_path, "claude", Selection(effort_cap=ROUTINE_EFFORT)
    )
    assert chosen.model == "haiku"
    assert debug_selection(tmp_path, "claude", Selection(model="opus")).model == "opus"
    assert debug_selection(tmp_path, "claude", Selection()).model == ""


def test_a_failed_light_diagnosis_retries_once_on_main_then_stops(
    tmp_path: Path,
) -> None:
    desk = Desk(
        tmp_path,
        'fix_errors = "auto"\nfix_errors_cooldown = 0\nlight_model = "haiku"\n',
    )

    async def go() -> None:
        await desk.fixer.take_text("output", error_at("player.gd:42"))
        ((_, first),) = desk.crew.started
        assert first.effort_cap == ROUTINE_EFFORT
        first.role = ""  # it ended before a diagnosis
        first.message = "The debugger ran out of time."
        desk.crew.tell(first, "failed")
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        assert len(desk.crew.started) == 2
        (_, second) = desk.crew.started[1]
        assert second.effort_cap == "" and second.model == ""
        assert desk.group("player.gd:42").failures == 1
        notices = [e["text"] for e in desk.events if e["kind"] == "notice"]
        assert any("light model" in text and "try once more" in text for text in notices)

        second.role = ""
        second.message = "The provider timed out."
        desk.crew.tell(second, "failed")
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        assert len(desk.crew.started) == 2  # no third, blind try
        assert desk.group("player.gd:42").status == ce.STOPPED
        assert desk.group("player.gd:42").failures == 2

    run(go)


def test_a_fix_reaches_review_and_only_the_user_accepts_it(tmp_path: Path) -> None:
    desk = Desk(tmp_path, 'fix_errors = "auto"\n')

    async def go() -> None:
        await desk.fixer.take_text("output", error_at("player.gd:42"))
        ((_, task),) = desk.crew.started
        desk.crew.tell(task, "in_review", "tx1")
        assert desk.group("player.gd:42").status == "in_review"
        desk.crew.tell(task, "accepted")

    run(go)
    group = desk.group("player.gd:42")
    # Fixed: the row says so for a while, then it is history.
    assert group.status == "fixed"
    assert [g["status"] for g in desk.last()["groups"]] == ["fixed"]
    assert ce.Book.load(tmp_path).listed(now=group.settled + 601) == []
    totals = ce.Book.load(tmp_path).totals
    assert (totals["fixes"], totals["ready"], totals["accepted"]) == (1, 1, 1)


def test_after_two_failed_fixes_it_stops_and_tells_the_user(tmp_path: Path) -> None:
    desk = Desk(tmp_path, 'fix_errors = "auto"\nfix_errors_cooldown = 0\n')

    async def go() -> None:
        await desk.fixer.take_text("output", error_at("player.gd:42"))
        ((_, first),) = desk.crew.started
        first.message = "The debugger couldn't find the cause."
        first.role = ""  # it ended before a worker took the diagnosis
        desk.crew.tell(first, "failed")
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        # A turn that never reached a diagnosis is not retried blindly.
        assert len(desk.crew.started) == 1
        assert "Not diagnosed" in desk.group("player.gd:42").note
        # Only the user starts it again. That fix is accepted, then the error returns.
        await desk.fixer.fix([desk.group("player.gd:42").id])
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        (_, second) = desk.crew.started[1]
        desk.crew.tell(second, "in_review", "tx2")
        desk.crew.tell(second, "accepted")
        await desk.fixer.take_text("game", error_at("player.gd:42"))
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        # The recurrence is the first counted failure; one more try is allowed.
        assert desk.group("player.gd:42").failures == 1
        assert len(desk.crew.started) == 3
        _, third = desk.crew.started[2]
        third.message = "The fix did not open a review."
        desk.crew.tell(third, "failed")
        await asyncio.sleep(0)
        await asyncio.sleep(0)

    run(go)
    group = desk.group("player.gd:42")
    assert group.status == "stopped" and group.failures == 2 and group.note == GAVE_UP
    notices = [e for e in desk.events if e["kind"] == "notice"]
    assert len(notices) == 3
    assert "Couldn't diagnose" in notices[0]["text"]
    assert "try once more" in notices[1]["text"]
    assert "after 2 tries" in notices[2]["text"]

    # The user can still ask: Fix tries once more.
    async def ask() -> None:
        await desk.fixer.fix([group.id])

    run(ask)
    assert len(desk.crew.started) == 4 and group.status == "fixing"


def test_a_discarded_fix_is_not_started_again_on_its_own(tmp_path: Path) -> None:
    desk = Desk(tmp_path, 'fix_errors = "auto"\nfix_errors_cooldown = 0\n')

    async def go() -> None:
        await desk.fixer.take_text("output", error_at("player.gd:42"))
        ((_, task),) = desk.crew.started
        desk.crew.tell(task, "in_review", "tx1")
        desk.crew.tell(task, "discarded")
        await asyncio.sleep(0)
        await desk.fixer.take_text("output", error_at("player.gd:42"))
        await desk.fixer.pump()

    run(go)
    group = desk.group("player.gd:42")
    assert len(desk.crew.started) == 1 and group.status == "open" and group.declined
    assert group.failures == 0 and ce.Book.load(tmp_path).totals["discarded"] == 1


def test_errors_a_pending_change_brought_are_never_fixed(tmp_path: Path) -> None:
    desk = Desk(tmp_path, 'fix_errors = "auto"\nfix_errors_cooldown = 0\n')
    desk.pending = {"tx9": ["scripts/player.gd"]}

    async def go() -> None:
        # It shows while a change to its own file waits for review: that change's.
        await desk.fixer.take_text("output", error_at("scripts/player.gd:42"))
        assert not desk.crew.started
        assert desk.group("player.gd:42").status == "from_change"
        # Discarded: it leaves with the change.
        desk.fixer.decided({"transaction_id": "tx9", "accepted": False})
        assert desk.group("player.gd:42").status == "fixed"

        # An error already listed, whose file a change in review now holds, waits.
        desk.pending = {}
        await desk.fixer.take_text("output", error_at("scripts/enemy.gd:3"))
        ((_, task),) = desk.crew.started
        desk.crew.tell(task, "failed")
        desk.pending = {"tx10": ["scripts/enemy.gd"]}
        await desk.fixer.pump()
        assert len(desk.crew.started) == 1
        assert desk.group("enemy.gd:3").note == HELD
        # Accepted: it is the project's error now and waits for a fix like any other.
        desk.pending = {"tx11": ["scripts/hud.gd"]}
        await desk.fixer.take_text("output", error_at("scripts/hud.gd:5"))
        desk.pending = {}
        desk.fixer.decided({"transaction_id": "tx11", "accepted": True})
        assert desk.group("hud.gd:5").status == "open"

    run(go)


def test_fix_all_and_ignore_in_ask_mode(tmp_path: Path) -> None:
    desk = Desk(tmp_path, "fix_errors_at_once = 1\n")
    places = [f"{name}.gd:{line}" for line, name in enumerate("abcdefghi", 1)]

    async def go() -> None:
        for place in places:
            await desk.fixer.take_text("output", error_at(place))
        desk.fixer.ignore(desk.group("i.gd:9").id)
        assert not desk.crew.started
        await desk.fixer.fix()
        # One turn takes BATCH of them; the rest wait for it and go together next.
        assert len(desk.crew.started) == 1
        assert desk.group("g.gd:7").status == "queued"
        _, first = desk.crew.started[0]
        desk.crew.tell(first, "in_review", "tx1")
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        assert len(desk.crew.started) == 2
        assert desk.crew.started[1][1].title.startswith("Fixing 2 errors: g.gd:7")

    run(go)
    statuses = [g["status"] for g in desk.last()["groups"]]
    assert statuses == ["fixing"] * 2 + ["in_review"] * 6 + ["ignored"]


def test_off_watches_nothing_and_warnings_wait_for_opt_in(tmp_path: Path) -> None:
    desk = Desk(tmp_path, 'fix_errors = "off"\n')

    async def go() -> None:
        await desk.fixer.take_text("output", OUTPUT)
        assert not desk.lists() and not desk.fixer.book.groups
        ce.set_mode(tmp_path, "auto")
        await desk.fixer.take_text(
            "output", "WARNING: Unused\n   at: f (res://a.gd:1)\n"
        )
        assert not desk.fixer.book.groups
        await desk.fixer.set_mode("ask")

    run(go)
    assert desk.last()["mode"] == "ask"


def test_always_fix_errors_like_this_switches_on_auto_and_fixes_it(
    tmp_path: Path,
) -> None:
    desk = Desk(tmp_path, "")

    async def go() -> None:
        await desk.fixer.take_text("output", error_at("player.gd:42"))
        offer = next(e["offer"] for e in desk.lists() if "offer" in e)
        await desk.fixer.set_mode("auto", offer["id"])

    run(go)
    assert ce.settings(tmp_path).mode == "auto" and len(desk.crew.started) == 1


# Godot's two ways of printing an engine error in the editor's Output.
ENGINE = 'ERROR: scene/main/window.cpp:2138 - Condition "!is_inside_tree()" is true.\n'
ENGINE_AT = (
    'ERROR: Condition "!windows.has(p_window)" is true. Returning: Rect2i()\n'
    "   at: window_get_position (platform/macos/display_server_macos.mm:1858)\n"
)


def test_editor_messages_and_joinery_bugs_are_triaged_before_any_agent() -> None:
    (window,) = ce.parse(ENGINE)
    (macos,) = ce.parse(ENGINE_AT)
    assert ce.triage_entry(window) == ce.triage_entry(macos) == "editor"
    # The engine's source is no place in the project.
    assert macos.where == ""
    book = ce.Book(Path("/nowhere"))
    group, _ = book.add(window)
    assert group.title() == "window.cpp:2138 — !is_inside_tree()"
    assert (
        book.add(macos)[0].title()
        == "display_server_macos.mm:1858 — !windows.has(p_window)"
    )
    # A project script in its trace, the running game, a playtest: the game's.
    with_frame = ENGINE_AT + "   at: GDScript backtrace (res://player.gd:12)\n"
    assert ce.parse(with_frame)[0].where == "res://player.gd:12"
    assert ce.triage_entry(ce.parse(with_frame)[0]) == ""
    assert ce.triage_entry(ce.parse(ENGINE, "game")[0]) == ""
    remote = "E 0:00:02:0100   node.cpp:1580 @ add_child(): Parent node is busy.\n"
    assert ce.triage_entry(ce.parse(remote)[0]) == ""
    assert ce.triage_entry(ce.parse(NULL_AT)[0]) == ""
    # Joinery's own addon: a Joinery bug, wherever it showed.
    own = "SCRIPT ERROR: Invalid call\n   at: f (res://addons/joinery/plugin.gd:3)\n"
    assert ce.triage_entry(ce.parse(own, "game")[0]) == "joinery"
    # A script's own error keeps its words and its file.
    group, _ = book.add(ce.parse(NULL_AT)[0])
    assert group.title() == (
        "player.gd:42 — Invalid get index 'health' (on base: 'null instance')"
    )


LSP_COPIES = (
    "--- GDScript language server started on port 6005 ---\n"
    "ERROR: modules/gdscript/language_server/gdscript_workspace.cpp:201 - LSP: Failed"
    " to parse script: res://.joinery/transactions/dc6f60b6/original/game/mower.gd\n"
    'ERROR: Class "PushMower" hides a global script class.\n'
    "ERROR: modules/gdscript/language_server/gdscript_workspace.cpp:201 - LSP: Failed"
    " to parse script: res://.joinery/addon-backups/1794-bd47/chat_rewind.gd\n"
    "ERROR: The variable type is being inferred from a Variant value, so it will be"
    " typed as Variant. (Warning treated as error.)\n"
    "ERROR: modules/gdscript/language_server/gdscript_workspace.cpp:201 - LSP: Failed"
    " to parse script: res://game/player.gd\n"
    'ERROR: Identifier "speed" not declared in the current scope.\n'
)


def test_the_language_servers_errors_in_joinerys_own_copies_are_not_the_games(
    tmp_path: Path,
) -> None:
    entries = ce.parse(LSP_COPIES)
    # The error after "LSP: Failed to parse script" is that script's.
    places = [e.where for e in entries]
    assert places[1] == "res://.joinery/transactions/dc6f60b6/original/game/mower.gd"
    assert places[3] == "res://.joinery/addon-backups/1794-bd47/chat_rewind.gd"
    assert places[5] == "res://game/player.gd"
    verdicts = [ce.triage_entry(e) for e in entries]
    # Joinery's backups and stages: never the game's, never sent to an agent.
    assert verdicts[:4] == ["joinery"] * 4
    # The game's own script still is.
    assert verdicts[4:] == ["editor", ""]

    desk = Desk(tmp_path, 'fix_errors = "auto"\nfix_errors_cooldown = 0\n')
    run(lambda: desk.fixer.take_text("output", LSP_COPIES))
    ((request, _),) = desk.crew.started
    assert "res://game/player.gd" in request.output
    assert "not declared" in request.error and "PushMower" not in request.error


def test_editor_messages_are_listed_without_an_agent_turn(tmp_path: Path) -> None:
    desk = Desk(tmp_path, 'fix_errors = "auto"\n')

    async def go() -> None:
        await desk.fixer.take_text("output", ENGINE + ENGINE_AT)
        own = "SCRIPT ERROR: x\n   at: f (res://addons/joinery/plugin.gd:3)\n"
        await desk.fixer.take_text("output", own)

    run(go)
    assert not desk.crew.started
    rows = {g["title"]: (g["status"], g["note"]) for g in desk.last()["groups"]}
    assert rows == {
        "window.cpp:2138 — !is_inside_tree()": ("editor", ce.EDITOR_NOTE),
        "display_server_macos.mm:1858 — !windows.has(p_window)": (
            "editor",
            ce.EDITOR_NOTE,
        ),
        "plugin.gd:3 — x": ("joinery", ce.JOINERY_NOTE),
    }
    assert desk.last()["totals"]["triaged"] == 3

    # In "ask" nothing about them is offered either.
    (tmp_path / "ask").mkdir()
    ask = Desk(tmp_path / "ask", "")
    run(lambda: ask.fixer.take_text("output", ENGINE))
    assert not [e for e in ask.lists() if "offer" in e]


def test_groups_an_earlier_session_left_open_are_triaged_on_load(
    tmp_path: Path,
) -> None:
    book = ce.Book(tmp_path)
    book.add(ce.parse(ENGINE)[0])
    book.save()
    desk = Desk(tmp_path, 'fix_errors = "auto"\n')
    run(desk.fixer.pump)
    assert not desk.crew.started
    assert [g.status for g in desk.fixer.book.groups.values()] == ["editor"]


def test_errors_that_show_together_share_one_debugger_turn(tmp_path: Path) -> None:
    desk = Desk(tmp_path, 'fix_errors = "auto"\nfix_errors_cooldown = 0\n')

    async def go() -> None:
        await desk.fixer.take_text(
            "output",
            error_at("player.gd:42") + error_at("enemy.gd:7") + error_at("hud.gd:3"),
        )
        ((request, task),) = desk.crew.started
        assert task.title.startswith("Fixing 3 errors: player.gd:42 — Invalid get")
        assert request.error.startswith("3 errors that showed together")
        for place in ("player.gd:42", "enemy.gd:7", "hud.gd:3"):
            assert f"res://{place}" in request.output
        assert desk.fixer.running() == 1
        desk.crew.tell(task, "in_review", "tx1")

    run(go)
    assert {g["status"] for g in desk.last()["groups"]} == {"in_review"}
    assert {g["transaction_id"] for g in desk.last()["groups"]} == {"tx1"}
    assert ce.Book.load(tmp_path).totals["fixes"] == 1


def test_a_failed_debug_batch_splits_so_the_other_errors_get_their_own_turns(
    tmp_path: Path,
) -> None:
    desk = Desk(tmp_path, 'fix_errors = "auto"\nfix_errors_cooldown = 0\n')

    async def go() -> None:
        # One error seen three times leads the batch; the other two are seen once.
        await desk.fixer.take_text(
            "output",
            error_at("player.gd:42") * 3
            + error_at("enemy.gd:7")
            + error_at("hud.gd:3"),
        )
        ((_, first),) = desk.crew.started
        assert first.title.startswith("Fixing 3 errors:")
        first.role = ""  # the shared debug turn ended before a diagnosis
        first.message = "The debugger ran out of time."
        desk.crew.tell(first, "failed")
        await asyncio.sleep(0)
        await asyncio.sleep(0)

        # One failed turn no longer holds all three: the least significant one waits,
        # and the most seen of the rest gets the first fresh turn, on its own.
        assert len(desk.crew.started) == 2
        (request, second_turn) = desk.crew.started[1]
        assert second_turn.title.endswith("(player.gd:42)")
        assert request.error.startswith("SCRIPT ERROR")  # one error, not a batch
        assert "res://player.gd:42" in request.output
        hud = desk.group("hud.gd:3")
        assert hud.status == "open" and hud.declined
        assert hud.note.startswith("Not diagnosed: The debugger ran out of time.")
        assert desk.group("player.gd:42").status == "fixing"
        enemy = desk.group("enemy.gd:7")
        assert enemy.status == "open" and not enemy.declined and enemy.note == SPLIT
        notices = [e for e in desk.events if e["kind"] == "notice"]
        assert "on their own" in notices[0]["text"]

        # That error's own turn fails before a diagnosis: only it is declined now.
        _, second = desk.crew.started[1]
        second.role = ""
        second.message = "The provider timed out."
        desk.crew.tell(second, "failed")
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        player = desk.group("player.gd:42")
        assert player.status == "open" and player.declined
        assert player.note.startswith("Not diagnosed: The provider timed out.")
        assert len(desk.crew.started) == 3
        assert desk.crew.started[2][1].title.endswith("(enemy.gd:7)")
        desk.crew.tell(desk.crew.started[2][1], "in_review", "tx3")
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        assert len(desk.crew.started) == 3
        assert desk.group("enemy.gd:7").status == "in_review"

    run(go)
    # No blind retry: both undiagnosed groups need the user to start them again.
    assert desk.group("player.gd:42").declined and desk.group("hud.gd:3").declined
    await_fix = [g for g in desk.fixer.book.groups.values() if g.declined]
    assert {g.where.rsplit("/", 1)[-1] for g in await_fix} == {
        "player.gd:42",
        "hud.gd:3",
    }


def test_the_most_seen_errors_are_diagnosed_first(tmp_path: Path) -> None:
    desk = Desk(tmp_path, 'fix_errors = "auto"\nfix_errors_cooldown = 30\n')

    async def go() -> None:
        await desk.fixer.take_text("output", error_at("a.gd:1"))
        ((_, first),) = desk.crew.started
        # More of these show while the first fix runs and the cooldown holds them.
        await desk.fixer.take_text(
            "output", error_at("b.gd:2") * 4 + error_at("c.gd:3") * 2
        )
        assert len(desk.crew.started) == 1
        desk.crew.tell(first, "in_review", "tx1")
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        assert len(desk.crew.started) == 1  # still cooling

        desk.clock.now += 31
        await desk.fixer.pump()
        assert len(desk.crew.started) == 2
        # The batch leads with the error seen four times, ahead of the one seen twice.
        assert desk.crew.started[1][1].title.startswith("Fixing 2 errors: b.gd:2 —")

    run(go)


def test_a_failed_batch_in_ask_mode_keeps_the_other_fixes_queued(
    tmp_path: Path,
) -> None:
    desk = Desk(tmp_path, "fix_errors_at_once = 1\n")

    async def go() -> None:
        for place in ("player.gd:42", "enemy.gd:7", "hud.gd:3"):
            await desk.fixer.take_text("output", error_at(place))
        await desk.fixer.fix()
        ((_, first),) = desk.crew.started
        first.role = ""
        first.message = "The provider is busy."
        desk.crew.tell(first, "failed")
        await asyncio.sleep(0)
        await asyncio.sleep(0)

        # Fix all goes on for the healthy errors, each on its own turn; the user
        # still has to start the one that was left undiagnosed.
        assert len(desk.crew.started) == 2
        assert desk.group("player.gd:42").status == "fixing"
        assert desk.group("enemy.gd:7").status == "queued"
        hud = desk.group("hud.gd:3")
        assert hud.status == "open" and hud.declined

    run(go)


def test_a_cause_with_nothing_to_change_is_explained_not_retried(
    tmp_path: Path,
) -> None:
    desk = Desk(tmp_path, 'fix_errors = "auto"\nfix_errors_cooldown = 0\n')

    async def go() -> None:
        await desk.fixer.take_text("output", error_at("player.gd:42"))
        ((_, task),) = desk.crew.started
        task.cause = "The GPU driver crashed; nothing in the project causes it."
        task.message = "Cause: " + task.cause
        desk.crew.tell(task, "done")
        await asyncio.sleep(0)
        await asyncio.sleep(0)

    run(go)
    assert len(desk.crew.started) == 1
    (row,) = desk.last()["groups"]
    assert row["status"] == "explained" and row["cause"].startswith("The GPU driver")
    assert desk.group("player.gd:42").failures == 0


# --- end to end, with the real crew and a fake agent --------------------------------------


def test_an_automatic_fix_is_a_reviewed_change_titled_with_the_error(
    project: Path,  # noqa: F811
) -> None:
    test = CrewTest(project)
    ce.set_mode(project, "auto")

    async def diagnose(
        _lane: ProjectGateway, request: DebugRequest, _sel: Any
    ) -> Diagnosis:
        assert "player.gd:42" in request.output
        return Diagnosis(
            cause="health is read before the player is ready.",
            fix="In notes/shared.txt, write fixed.",
            targets=["res://notes/shared.txt"],
        )

    async def go() -> None:
        crew = test.crew()
        crew._debugger = diagnose
        test.steps = [makes("notes/shared.txt", "fixed\n")]
        events: list[dict[str, Any]] = []
        fixer = ErrorFixer(project, crew, events.append, test.prompt)
        await fixer.take_text("output", error_at("player.gd:42") * 3)
        (task,) = crew.tasks.values()
        assert task.job is not None
        await task.job
        assert task.state == "in_review"
        assert task.title == (
            "Fixed: Invalid get index 'health' on null (player.gd:42) — 3 times"
        )
        card = test.tasks("in_review")[-1]
        assert card["title"] == task.title and card["origin"] == "debug"
        # Nothing is accepted for the user.
        assert (project / "notes/shared.txt").read_text() == "before\n"
        await crew.decide(task.transaction_id, True)
        await crew.close()
        await test.gateway.close()
        rows = [e for e in events if e["kind"] == "errors"]
        assert [g["status"] for g in rows[-1]["groups"]] == ["fixed"]
        assert rows[-1]["totals"]["accepted"] == 1

    run(go)
    assert (project / "notes/shared.txt").read_text() == "fixed\n"


def test_the_cli_reads_and_sets_the_mode_and_metrics_count_errors(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert (
        cli.main(["fix-errors", "--project", str(tmp_path), "--json", "--set", "auto"])
        == 0
    )
    data = json.loads(capsys.readouterr().out)
    assert data["fix_errors"] == "auto" and data["auto"] is True
    book = ce.Book(tmp_path)
    book.add(ce.parse(NULL_AT)[0])
    book.totals["accepted"] = 1
    book.save()
    assert cli.main(["metrics", "--project", str(tmp_path), "--errors", "--json"]) == 0
    counts = json.loads(capsys.readouterr().out)["errors"]
    assert counts["seen"] == 1 and counts["accepted"] == 1
    assert cli.main(["metrics", "--project", str(tmp_path), "--errors"]) == 0
    assert "Errors seen: 1 (1 distinct)" in capsys.readouterr().out


# --- the import cache --------------------------------------------------------------------

RAKE = "res://art/props/leaf_rake.glb"
BIN = "res://art/props/green_waste_bin.glb"


def copy_of(res: str) -> str:
    """Godot's imported copy of ``res``: named after the file and its path's MD5."""
    digest = hashlib.md5(res.encode()).hexdigest()
    return f"res://.godot/imported/{res.rsplit('/', 1)[-1]}-{digest}.scn"


def import_lines(res: str) -> str:
    """What Output shows when a scene loads ``res`` before its import ends: the panel
    puts its icon (a space) and a thin space before the label."""
    return (
        f" \u2009ERROR: Cannot open file '{copy_of(res)}'.\n"
        f" \u2009ERROR: Failed loading resource: {copy_of(res)}.\n"
        f" \u2009ERROR: Failed loading resource: {res}.\n"
    )


def plant_import(root: Path, res: str, *, copy: bool, valid: bool = True) -> None:
    """A model with its .import, and (``copy``) its imported copy under .godot."""
    local = root / res.removeprefix("res://")
    local.parent.mkdir(parents=True, exist_ok=True)
    local.write_bytes(b"glTF")
    imported = copy_of(res)
    (local.parent / (local.name + ".import")).write_text(
        '[remap]\n\nimporter="scene"\n'
        + ("" if valid else "valid=false\n")
        + f'path="{imported}"\n\n[deps]\n\nsource_file="{res}"\n'
        + f'dest_files=["{imported}"]\n'
    )
    target = root / imported.removeprefix("res://")
    target.parent.mkdir(parents=True, exist_ok=True)
    if copy:
        target.write_bytes(b"RSRC")
    elif target.exists():
        target.unlink()


def test_import_cache_errors_name_the_file_they_are_about(tmp_path: Path) -> None:
    plant_import(tmp_path, RAKE, copy=False)
    entries = ce.parse(import_lines(RAKE))
    assert [ce.import_source(e.message, tmp_path) for e in entries] == [RAKE] * 3
    # A file the editor doesn't import, or one with no .import, is not import noise.
    assert not ce.import_source("Failed loading resource: res://game/x.tscn.", tmp_path)
    assert not ce.import_source(
        "Failed loading resource: res://art/props/never_made.glb.", tmp_path
    )
    # Any other error naming an imported file is the game's as it is.
    assert not ce.import_source(f"Invalid model in {RAKE}.", tmp_path)
    # An imported copy no file in the project was made from.
    gone = "res://.godot/imported/gone.glb-" + "0" * 32 + ".scn"
    assert not ce.import_source(f"Cannot open file '{gone}'.", tmp_path)


def test_import_cache_errors_go_once_the_file_is_imported(tmp_path: Path) -> None:
    plant_import(tmp_path, RAKE, copy=True)
    plant_import(tmp_path, BIN, copy=True)
    entries = ce.parse(import_lines(BIN) + import_lines(RAKE) + NULL_AT)
    assert len(entries) == 7
    (left,) = ce.fold_imports(entries, tmp_path)
    assert left.message.startswith("Invalid get index")


def test_an_import_that_still_fails_is_one_finding_with_its_cause(
    tmp_path: Path,
) -> None:
    plant_import(tmp_path, RAKE, copy=False)
    (finding,) = ce.fold_imports(ce.parse(import_lines(RAKE)), tmp_path)
    assert finding.kind == "error" and finding.where == RAKE
    assert finding.message.startswith("leaf_rake.glb didn't import:")
    # Each raw line is kept for the debugger.
    assert finding.context.count("ERROR:") == 3
    group = ce.Group(id="x", kind="error", message=finding.message, where=RAKE)
    assert group.label() == finding.message
    assert group.title().startswith("leaf_rake.glb didn't import")
    assert ce.triage_entry(finding) == ""
    # Godot marked the import failed: a damaged file says so.
    plant_import(tmp_path, RAKE, copy=False, valid=False)
    (damaged,) = ce.fold_imports(ce.parse(import_lines(RAKE)), tmp_path)
    assert "may be damaged" in damaged.message
    # The file itself is gone: a missing file still shows.
    (tmp_path / "art/props/leaf_rake.glb").unlink()
    (missing,) = ce.fold_imports(ce.parse(import_lines(RAKE)), tmp_path)
    assert missing.message.startswith("leaf_rake.glb is missing")


def test_output_repeats_and_thin_spaces_are_read_like_any_error() -> None:
    (entry,) = ce.parse(" \u2009ERROR: (3) Failed loading resource: res://a.png.\n")
    assert entry.message == "Failed loading resource: res://a.png."


def test_the_fixer_counts_one_problem_per_file_that_didnt_import(
    tmp_path: Path,
) -> None:
    desk = Desk(tmp_path, 'fix_errors = "auto"\n')
    plant_import(tmp_path, RAKE, copy=False)
    plant_import(tmp_path, BIN, copy=True)

    async def go() -> None:
        await desk.fixer.take_text("output", import_lines(BIN) + import_lines(RAKE))

    run(go)
    (row,) = desk.last()["groups"]
    assert row["count"] == 1 and row["place"] == "leaf_rake.glb"
    assert row["message"].startswith("leaf_rake.glb didn't import")
    ((request, _task),) = desk.crew.started
    assert "leaf_rake.glb didn't import" in request.error
    assert copy_of(RAKE) in request.output


JOINERY_OWN = (
    "ERROR: The object does not have any 'meta' values with the key"
    " '_joinery_tween_presence'.\n"
    "   at: get_meta (core/object/object.cpp:1023)\n"
    'ERROR: Class "PushMower" hides a global script class.\n'
    "   at: res://.joinery/transactions/7b2fbe44/original/game/mower.gd:1\n"
    "SCRIPT ERROR: Invalid call\n"
    "   at: f (res://.joinery/addon-backups/1794-bd47/chat_rewind.gd:3)\n"
    "ERROR: Something broke\n"
    "   at: _ready (res://addons/joinery/ui_motion.gd:530)\n"
)


def test_joinerys_own_errors_never_reach_the_debugger_and_are_logged(
    tmp_path: Path,
) -> None:
    entries = ce.parse(JOINERY_OWN)
    assert [ce.triage_entry(e) for e in entries] == ["joinery"] * 4
    # A game's own name that merely contains the word is still the game's.
    mine = "SCRIPT ERROR: x\n   at: f (res://game/my_joinery_bits.gd:3)\n"
    assert ce.triage_entry(ce.parse(mine, "game")[0]) == ""

    desk = Desk(tmp_path, 'fix_errors = "auto"\nfix_errors_cooldown = 0\n')
    run(lambda: desk.fixer.take_text("output", JOINERY_OWN))
    run(lambda: desk.fixer.take_text("game", JOINERY_OWN))
    run(lambda: desk.fixer.fix())
    assert not desk.crew.started
    statuses = {g["status"] for g in desk.last()["groups"]}
    assert statuses == {"joinery"}
    log = (tmp_path / ce.OWN_LOG).read_text().splitlines()
    # Each one once, for Joinery to read.
    assert len(log) == 4
    assert "_joinery_tween_presence" in json.loads(log[0])["message"]
