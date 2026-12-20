"""The work trail: every agent's tool calls as the same short lines, as they happen."""

from __future__ import annotations

import asyncio
import stat
import sys
from pathlib import Path
from typing import Any

import pytest

from bridge import trail
from bridge.acp_session import acp_trail
from bridge.codex_session import codex_trail
from bridge.protocol import Prompt, Trail
from bridge.turn_runner import picture_path
from joinery.headless import describe as headless_line


@pytest.mark.parametrize(
    ("name", "arguments", "line"),
    [
        ("Read", {"file_path": "/p/game/level.gd"}, "Reading level.gd"),
        ("read_file", {"absolute_path": "/p/game/level.gd"}, "Reading level.gd"),
        ("Grep", {"pattern": "Spawn"}, "Searching the code for Spawn"),
        ("mcp__joinery__search_project", {"pattern": "Spawn"}, "Searching for Spawn"),
        ("Glob", {"pattern": "**/*.tscn"}, "Looking through **/*.tscn"),
        ("Edit", {"file_path": "game/player.gd"}, "Editing player.gd"),
        ("Write", {"file_path": "game/new.gd", "content": "x"}, "Writing new.gd"),
        ("Bash", {"command": "rg 'Spawn' game"}, "Searching the code for Spawn"),
        ("Bash", {"command": "uv run pytest -q"}, "Running the tests"),
        (
            "shell",
            {"command": ["bash", "-lc", "cat game/level.gd"]},
            "Reading level.gd",
        ),
        ("WebSearch", {"query": "godot tween"}, "Searching the web for godot tween"),
        ("TodoWrite", {}, "Updating the plan"),
        ("mcp__joinery__view_editor", {}, "Looking at your view"),
        (
            "mcp__joinery__edit_scene",
            {"edit": {"summary": "Put the mug on the table"}},
            "Editing the scene",
        ),
        ("mcp__joinery__submit_for_review", {}, "Handing the change over"),
        ("mcp__joinery__preview_asset", {"path": "art/mug.glb"}, "Looking at mug.glb"),
        ("mystery_tool", {}, "Mystery tool"),
    ],
)
def test_each_call_reads_as_a_short_line(name: str, arguments: Any, line: str) -> None:
    assert trail.describe(name, arguments) == line


@pytest.mark.parametrize(
    ("command", "line"),
    [
        (
            'cd /Users/me/joinery; grep -rln "recordNRT" .',
            "Searching the code for recordNRT",
        ),
        (
            'cd /Users/me/yard-day; grep -n "name\\|spawn_at" scripts/level.gd',
            "Searching the code for name or spawn_at",
        ),
        (
            "cd /Users/me/game && rg -n -e Spawn -g '*.gd'",
            "Searching the code for Spawn",
        ),
        ("git grep -n Spawn", "Searching the code for Spawn"),
        ('grep "x" f 2>/dev/null || true', "Searching the code for x"),
        ("ls", "Listing files"),
        ("ls -la /Users/me/game/scripts", "Listing files in scripts"),
        ('find . -name "*.gd"', "Finding *.gd files"),
        ("cat /Users/me/game/level.gd", "Reading level.gd"),
        ("sed -n 1,40p /Users/me/game/level.gd", "Reading level.gd"),
        ("head -50 /Users/me/game/b.gd | grep foo", "Reading b.gd"),
        ("sed -i 's/a/b/' /Users/me/game/level.gd", "Editing level.gd"),
        ("git log --oneline -5", "Looking at the history"),
        ("rtk git status", "Checking what changed"),
        ("git diff HEAD~1", "Looking at the changes"),
        ("uv run pytest -q", "Running the tests"),
        ("cd /x && uv run python tests/godot/run_widget_tests.py", "Running the tests"),
        ("FOO=1 uv run ruff check .", "Checking the code"),
        ("python3 -m mypy joinery", "Checking the code"),
        ('python3 -c "print(1)"', "Running a Python snippet"),
        ("python3 /Users/me/tools/bake.py", "Running bake.py"),
        ("timeout 60 /opt/godot.macos.editor --headless", "Running Godot"),
        (["bash", "-lc", "cd /a && rg -n Spawn game"], "Searching the code for Spawn"),
        ("bash -lc 'cat /Users/me/game/level.gd'", "Reading level.gd"),
        ("echo hi", "Running a command"),
        ("make build", "Running a command"),
        ("", "Running a command"),
    ],
)
def test_a_shell_command_reads_as_what_it_is_for(command: Any, line: str) -> None:
    said = trail.command_line(command)
    assert said == line
    assert "/Users" not in said and "/opt" not in said


def test_a_search_that_finds_nothing_is_done_not_failed() -> None:
    calls = trail.Calls()
    calls.start("g", "Bash", {"command": 'cd /p; grep -rn "recordNRT" .'})
    ended = calls.end("g", False, [{"type": "text", "text": "Exit code 1"}])
    assert ended is not None and ended.state == "done"
    calls.start("t", "Grep", {"pattern": "Nope"})
    ended = calls.end("t", False, "No matches found")
    assert ended is not None and ended.state == "done"
    # A search that really broke, and any other command that failed, still fail.
    calls.start("b", "Bash", {"command": "grep -rn x missing/"})
    ended = calls.end("b", False, "grep: missing/: No such file or directory")
    assert ended is not None and ended.state == "failed"
    calls.start("r", "Bash", {"command": "uv run pytest"})
    ended = calls.end("r", False, "Exit code 1")
    assert ended is not None and ended.state == "failed"


def test_a_failed_call_says_why_in_one_short_line() -> None:
    calls = trail.Calls()
    calls.start("o", "Bash", {"command": "uv run pytest"})
    ended = calls.end(
        "o",
        False,
        [
            {
                "type": "text",
                "text": "Error executing tool operate_document: blender did not complete "
                "the document operation: RuntimeError: ANALYSIS_ONLY_NO_SAVE. at x.py\n\nLog:\n...",
            }
        ],
    )
    assert ended is not None and ended.error == "RuntimeError: ANALYSIS_ONLY_NO_SAVE. at x.py"
    assert len(trail.failure("x" * 500)) == 160
    calls.start("d", "Bash", {"command": "ls"})
    done = calls.end("d", True, "Error: nothing")
    assert done is not None and done.error == ""


def test_a_tool_in_an_app_says_what_it_makes_and_where() -> None:
    call = {
        "server": "blender",
        "tool": "blender_batch",
        "arguments": {
            "source": "art/props/mug.blend",
            "steps": [
                {"op": "transform_parts", "arguments": {}},
                {"op": "apply_scale", "arguments": {}},
            ],
        },
    }
    assert (
        trail.describe("mcp__joinery__call_tool", call)
        == "Modelling the mug in Blender: transform parts, apply scale"
    )
    single = {
        "server": "blender",
        "tool": "reduce_triangles",
        "arguments": {"source": "art/props/mug.blend", "ratio": 0.5},
    }
    assert (
        trail.describe("joinery.call_tool", single)
        == "Modelling the mug in Blender: reduce triangles, 0.5 ratio"
    )
    paint = {"server": "krita", "tool": "paint_map", "arguments": {"source": "x.blend"}}
    assert trail.describe("call_tool", paint).startswith("Painting the x in Krita")
    read = {"server": "godot", "tool": "read_file", "arguments": {"filePath": "a/b.gd"}}
    assert trail.describe("call_tool", read) == "Reading b.gd"


def test_an_edit_says_its_file_and_lines_added_and_removed() -> None:
    edit = {
        "file_path": "game/player.gd",
        "old_string": "a\nb",
        "new_string": "a\nc\nd",
    }
    assert trail.edit_size("Edit", edit) == ("game/player.gd", 2, 1)
    write = {"file_path": "game/new.gd", "content": "a\nb\nc\n"}
    assert trail.edit_size("Write", write) == ("game/new.gd", 3, 0)
    godot = {
        "server": "godot",
        "tool": "write_file",
        "arguments": {"filePath": "res://x.gd", "patch": [{"old": "a", "new": "b\nc"}]},
    }
    assert trail.edit_size("mcp__joinery__call_tool", godot) == ("res://x.gd", 2, 1)
    patch = "*** Begin Patch\n*** Update File: game/a.gd\n@@\n-x\n+y\n+z\n*** End Patch"
    assert trail.edit_size("apply_patch", {"input": patch}) == ("game/a.gd", 2, 1)
    assert trail.edit_size("Read", {"file_path": "x"}) == ("", 0, 0)


def test_an_edit_carries_the_text_it_writes_as_a_diff() -> None:
    edit = {
        "file_path": "game/player.gd",
        "old_string": "a\nb",
        "new_string": "a\nc\nd",
    }
    diff = trail.edit_diff("Edit", edit)
    assert diff.splitlines()[:2] == ["--- a/game/player.gd", "+++ b/game/player.gd"]
    assert [
        line
        for line in diff.splitlines()
        if line[:1] in "+-" and line[:3] not in ("+++", "---")
    ] == [
        "-b",
        "+c",
        "+d",
    ]
    # A file written whole: every line added.
    write = trail.edit_diff("Write", {"file_path": "game/new.gd", "content": "x\ny\n"})
    assert write.splitlines()[-2:] == ["+x", "+y"]
    # MultiEdit and the Godot server's patch pairs: one diff, one header.
    multi = {
        "file_path": "a.gd",
        "edits": [
            {"old_string": "1", "new_string": "2"},
            {"old_string": "3", "new_string": "4"},
        ],
    }
    assert trail.edit_diff("MultiEdit", multi).count("+++ ") == 1
    godot = {
        "server": "godot",
        "tool": "write_file",
        "arguments": {"filePath": "res://x.gd", "patch": [{"old": "a", "new": "b"}]},
    }
    assert "+b" in trail.edit_diff("mcp__joinery__call_tool", godot).splitlines()
    # Codex's patch is already a diff.
    patch = "*** Begin Patch\n*** Update File: game/a.gd\n@@\n-x\n+y\n*** End Patch"
    assert trail.edit_diff("apply_patch", {"input": patch}) == patch
    # Anything else carries none.
    assert trail.edit_diff("Read", {"file_path": "x"}) == ""
    assert trail.edit_diff("Bash", {"command": "ls"}) == ""


def test_an_edit_diff_is_capped() -> None:
    big = "\n".join(f"line {i}" for i in range(5000))
    diff = trail.edit_diff("Write", {"file_path": "big.gd", "content": big})
    assert len(diff.splitlines()) <= trail.DIFF_LINES
    assert len(diff) <= trail.DIFF_CHARS
    huge = "x" * 40_000
    assert (
        len(trail.edit_diff("Write", {"file_path": "one.gd", "content": huge}))
        <= trail.DIFF_CHARS
    )


def test_only_the_running_line_of_an_edit_carries_its_diff() -> None:
    t = trail.Calls()
    started = t.start(
        "c1", "Edit", {"file_path": "game/p.gd", "old_string": "a", "new_string": "b"}
    )
    assert started.diff and "+b" in started.diff.splitlines()
    ended = t.end("c1", ok=True)
    assert ended is not None and ended.state == "done"
    other = t.start("c2", "Read", {"file_path": "game/p.gd"})
    assert other.diff == ""
    # Old readers keep working: the field defaults to "".
    assert trail.Trail(text="x").diff == ""


def test_thoughts_are_one_short_sentence() -> None:
    assert trail.thought("**First** I'll read the level. Then the player.") == (
        "First I'll read the level."
    )
    assert len(trail.thought("word " * 100)) <= trail.THOUGHT_WIDTH
    assert trail.thinking("   ") is None


def test_a_call_runs_then_ends_under_one_id_with_a_picture_it_made() -> None:
    calls = trail.Calls()
    started = calls.start("c1", "Edit", {"file_path": "a.gd", "new_string": "x"})
    assert (started.id, started.state, started.file, started.added) == (
        "c1",
        "running",
        "a.gd",
        1,
    )
    ended = calls.end("c1", True, [{"type": "text", "text": "Saved res://art/mug.png"}])
    assert ended is not None
    assert (ended.state, ended.text, ended.picture) == (
        "done",
        "Editing a.gd",
        "res://art/mug.png",
    )
    assert calls.end("c1") is None
    calls.start("", "Read", {"file_path": "b.gd"})
    assert [e.state for e in calls.end_all()] == ["done"]


def test_a_line_naming_a_project_file_carries_its_res_path(tmp_path: Path) -> None:
    calls = trail.Calls(tmp_path)
    inside = str(tmp_path / "levels" / "backyard_blockout.tscn")
    read = calls.start("r", "Read", {"file_path": inside})
    assert (read.text, read.file, read.path) == (
        "Reading backyard_blockout.tscn",
        "",
        "res://levels/backyard_blockout.tscn",
    )
    edit = calls.start("e", "Edit", {"file_path": "game/level.gd", "new_string": "x"})
    assert (edit.file, edit.path) == ("level.gd", "res://game/level.gd")
    godot = {
        "server": "godot",
        "tool": "read_file",
        "arguments": {"path": "res://a.gd"},
    }
    assert calls.start("g", "mcp__joinery__call_tool", godot).path == "res://a.gd"
    # Outside the project, or a name the line doesn't show: no link.
    assert calls.start("o", "Read", {"file_path": "/etc/hosts"}).path == ""
    blender = {
        "server": "blender",
        "tool": "bevel",
        "arguments": {"source": "art/mug.blend"},
    }
    line = calls.start("b", "mcp__joinery__call_tool", blender)
    assert "the mug" in line.text and line.path == ""
    ended = calls.end("r")
    assert ended is not None and ended.path == "res://levels/backyard_blockout.tscn"


def test_project_paths_stay_inside_the_project(tmp_path: Path) -> None:
    assert trail.project_path("./game/a.gd") == "res://game/a.gd"
    assert trail.project_path("res://game/a.gd") == "res://game/a.gd"
    assert trail.project_path("../secret.gd") == ""
    assert trail.project_path("res://../x.gd") == ""
    assert trail.project_path("https://example.com/a.gd") == ""
    assert trail.project_path(str(tmp_path / "a.gd")) == ""
    assert trail.project_path(str(tmp_path / "a.gd"), tmp_path) == "res://a.gd"


def test_codex_items_join_the_trail() -> None:
    calls = trail.Calls()
    command = codex_trail(
        calls, {"id": "1", "type": "commandExecution", "command": "ls"}
    )
    assert command is not None and command.text == "Listing files"
    change = {
        "id": "2",
        "type": "fileChange",
        "changes": [{"path": "/p/game/level.gd", "diff": "@@\n-a\n+b\n+c"}],
    }
    edited = codex_trail(calls, change)
    assert edited is not None
    assert (edited.text, edited.added, edited.removed) == ("Editing level.gd", 2, 1)
    assert codex_trail(calls, {"id": "3", "type": "agentMessage"}) is None


def test_acp_tool_calls_join_the_trail() -> None:
    calls = trail.Calls()
    read = acp_trail(
        calls,
        {
            "toolCallId": "r",
            "title": "ReadFile",
            "kind": "read",
            "locations": [{"path": "/p/game/level.gd"}],
        },
    )
    assert read.text == "Reading level.gd"
    edit = acp_trail(
        calls,
        {
            "toolCallId": "e",
            "title": "Edit",
            "kind": "edit",
            "content": [
                {"type": "diff", "path": "/p/a.gd", "oldText": "a", "newText": "b\nc"}
            ],
        },
    )
    assert (edit.text, edit.file, edit.added, edit.removed) == (
        "Editing a.gd",
        "a.gd",
        2,
        1,
    )
    joinery = acp_trail(
        calls,
        {
            "toolCallId": "j",
            "title": "call_tool (joinery MCP Server)",
            "rawInput": {"server": "godot", "tool": "read_file", "arguments": {}},
        },
    )
    assert joinery.text == "Read file in Godot"
    other = acp_trail(calls, {"toolCallId": "o", "title": "Thinking about it"})
    assert other.text == "Thinking about it"


def test_a_picture_is_found_in_the_stage_first(tmp_path: Path) -> None:
    class Stage:
        stage = tmp_path / "stage"

    class Gateway:
        project = tmp_path / "project"
        transaction = Stage()

    (tmp_path / "stage/art").mkdir(parents=True)
    (tmp_path / "project/art").mkdir(parents=True)
    (tmp_path / "stage/art/mug.png").write_bytes(b"png")
    (tmp_path / "project/art/old.png").write_bytes(b"png")
    assert picture_path(Gateway(), "res://art/mug.png") == str(
        tmp_path / "stage/art/mug.png"
    )
    assert picture_path(Gateway(), "res://art/old.png") == str(
        tmp_path / "project/art/old.png"
    )
    assert picture_path(Gateway(), "res://art/gone.png") == ""


def test_joinery_run_prints_the_same_trail() -> None:
    running = Trail(id="1", text="Editing level.gd", added=12, removed=3).model_dump()
    assert headless_line(running) == "  › Editing level.gd  +12 −3"
    thought = Trail(text="I'll widen the door first.", note="thought").model_dump()
    assert headless_line(thought) == "  … I'll widen the door first."
    failed = Trail(id="1", text="Running the tests", state="failed").model_dump()
    assert headless_line(failed) == "  ✗ Running the tests"
    done = Trail(id="1", text="Reading level.gd", state="done").model_dump()
    assert headless_line(done) == ""


#: A Claude Code stand-in that thinks, reads a file and edits one.
FAKE_CLAUDE = """#!/usr/bin/env python3
import json, sys
sys.stdin.readline()  # one stream-json user message a turn
def say(e):
    print(json.dumps(e), flush=True)
say({"type": "assistant", "message": {"content": [
    {"type": "thinking", "thinking": "The spawn point lives in level.gd. I'll look."},
    {"type": "tool_use", "id": "a", "name": "Read",
     "input": {"file_path": "/p/game/level.gd"}}]}})
say({"type": "user", "message": {"content": [
    {"type": "tool_result", "tool_use_id": "a", "is_error": False, "content": "x"}]}})
say({"type": "assistant", "message": {"content": [
    {"type": "tool_use", "id": "b", "name": "Edit", "input": {
        "file_path": "/p/game/level.gd", "old_string": "a", "new_string": "b\\nc"}}]}})
say({"type": "result", "subtype": "success", "is_error": False})
"""


@pytest.mark.skipif(sys.platform == "win32", reason="the stub is a shell script")
def test_claude_code_shows_its_work_as_it_goes(tmp_path: Path) -> None:
    import bridge.claude_session as cs
    from bridge.claude_session import ClaudeSession

    script = tmp_path / "claude"
    script.write_text(FAKE_CLAUDE)
    script.chmod(script.stat().st_mode | stat.S_IEXEC)
    session = ClaudeSession()
    session.executable = str(script)
    session.gateway_socket = tmp_path / "gw.sock"
    session.project = tmp_path

    async def go() -> list[Trail]:
        found: list[Trail] = []
        async for event in session.send(Prompt(text="hi", project_dir=str(tmp_path))):
            if isinstance(event, Trail):
                found.append(event)
        return found

    real = cs.readonly_command
    cs.readonly_command = lambda argv, _p: argv  # type: ignore[assignment]
    try:
        seen = [(e.note, e.state, e.text) for e in asyncio.run(go())]
    finally:
        cs.readonly_command = real
    assert seen == [
        ("thought", "done", "The spawn point lives in level.gd."),
        ("tool", "running", "Reading level.gd"),
        ("tool", "done", "Reading level.gd"),
        ("tool", "running", "Editing level.gd"),
        # The stream ended before its result: done with it.
        ("tool", "done", "Editing level.gd"),
    ]


def test_windows_paths_read_like_any_other() -> None:
    calls = trail.Calls()
    read = calls.start(
        "w", "Read", {"file_path": "C:\\Users\\me\\game\\levels\\yard.tscn"}
    )
    assert read.text == "Reading yard.tscn" and read.path == ""
    assert trail.file_name("C:\\Users\\me\\game\\a.gd") == "a.gd"
    assert trail.project_path("C:\\Users\\me\\a.gd") == ""
    assert trail.project_path("..\\secret.gd") == ""
    assert trail.project_path("game\\level.gd") == "res://game/level.gd"


#: Claude Code refusing calls on its own: a substitution and a search outside the
#: project need approval nobody can give; the policy hook's refusal is Joinery's.
FAKE_CLAUDE_SKIPS = """#!/usr/bin/env python3
import json, sys
sys.stdin.readline()  # one stream-json user message a turn
def say(e):
    print(json.dumps(e), flush=True)
def use(i, name, args):
    say({"type": "assistant", "message": {"content": [
        {"type": "tool_use", "id": i, "name": name, "input": args}]}})
def result(i, text):
    say({"type": "user", "message": {"content": [
        {"type": "tool_result", "tool_use_id": i, "is_error": True, "content": text}]}})
DENIED = ("Permission for this tool use was denied. It requires approval, and this "
    "session has no approval surface - nobody can answer a permission prompt here")
use("a", "Bash", {"command": "grep -h note $(grep -l bag recipes/*.toml)"})
result("a", DENIED)
use("b", "Grep", {"pattern": "max_off_palette", "path": "/opt/joinery"})
result("b", DENIED)
use("c", "mcp__joinery-registry__read_tool", {"server": "godot"})
result("c", "PreToolUse hook error: Blocked by Joinery policy: godot. is not read-only")
use("d", "Read", {"file_path": "/p/game/hand_item.gd"})
result("d", "PreToolUse:Read hook error: [uv run --frozen --quiet --project /j joinery hook "
    "--agent claude]: Redirected by Joinery: game/hand_item.gd has 956 lines (35k "
    "characters), too long to read whole. Find the lines with search_project")
use("e", "Bash", {"command": "cat /p/secret"})
result("e", "PreToolUse:Bash hook error: [uv run joinery hook --agent claude]: "
    "Blocked by Joinery policy: no")
say({"type": "result", "subtype": "success", "is_error": False})
"""


@pytest.mark.skipif(sys.platform == "win32", reason="the stub is a shell script")
def test_calls_claude_code_could_not_ask_about_are_quiet_skipped_steps(
    tmp_path: Path,
) -> None:
    import bridge.claude_session as cs
    from bridge.claude_session import ClaudeSession
    from bridge.protocol import ToolActivity

    script = tmp_path / "claude"
    script.write_text(FAKE_CLAUDE_SKIPS)
    script.chmod(script.stat().st_mode | stat.S_IEXEC)
    session = ClaudeSession()
    session.executable = str(script)
    session.gateway_socket = tmp_path / "gw.sock"
    session.project = tmp_path

    async def go() -> list[Any]:
        return [
            event
            async for event in session.send(
                Prompt(text="hi", project_dir=str(tmp_path))
            )
            if isinstance(event, (Trail, ToolActivity))
        ]

    real = cs.readonly_command
    cs.readonly_command = lambda argv, _p: argv  # type: ignore[assignment]
    try:
        events = asyncio.run(go())
    finally:
        cs.readonly_command = real
    ended = [
        (e.id, e.state, e.text)
        for e in events
        if isinstance(e, Trail) and e.state != "running"
    ]
    assert ended[:2] == [
        ("a", "skipped", "Skipped a command that needed approval"),
        ("b", "skipped", "Skipped a search that needed approval"),
    ]
    # Only Joinery's own policy judgment stays a refusal.
    refused = [e for e in events if isinstance(e, ToolActivity) and not e.allowed]
    assert [(e.call_id, "Blocked by Joinery" in e.reason) for e in refused] == [
        ("c", True),
        ("e", True),
    ]
    # Joinery's redirect is a quiet step saying what the agent does instead.
    assert ("d", "skipped", "hand_item.gd is long: reading it in parts") in ended
    # Claude Code's wrapper around the hook's words is never kept.
    assert refused[1].reason == "Blocked by Joinery policy: no"


def test_only_the_agents_own_approval_refusals_are_skips() -> None:
    assert trail.needs_approval("... this session has no approval surface ...")
    assert trail.needs_approval(
        "Edit needs a permission prompt, which this session can't show: use ..."
    )
    assert not trail.needs_approval(
        "hook error: Blocked by Joinery policy: no approval surface either"
    )
    assert not trail.needs_approval("Krita isn't enabled for this project.")
    calls = trail.Calls()
    calls.start(
        "e", "Edit", {"file_path": "a.gd", "old_string": "a", "new_string": "b"}
    )
    skipped = calls.skip("e", "Edit")
    assert skipped is not None and skipped.state == "skipped"
    assert skipped.text == "Skipped a step that needed approval" and not skipped.file
    assert calls.skip("e") is None
    line = headless_line(skipped.model_dump())
    assert line == "  – Skipped a step that needed approval"


def test_joinerys_redirects_are_quiet_steps_and_its_refusals_stay() -> None:
    long = "Redirected by Joinery: game/tools/fun_rifle.gd has 919 lines (31k characters), too long to read whole."
    assert trail.redirected(long) and not trail.needs_approval(long)
    assert trail.redirect_line(long) == "fun_rifle.gd is long: reading it in parts"
    recipe = "Redirected by Joinery: recipes/ab.toml doesn't exist. Recipe ab is: ..."
    assert trail.redirect_line(recipe) == "Looking up the recipe another way"
    write = (
        "Redirected by Joinery: blender.inspect_document is not a read-only tool; ..."
    )
    assert trail.redirect_line(write) == "Making the change through call_tool"
    assert not trail.redirected("Blocked by Joinery policy: Krita isn't enabled.")
    assert not trail.redirected("STOP, Rule Zero by Joinery policy: generative.")
    assert (
        trail.plain_reason(
            "PreToolUse:Read hook error: [uv run --project /j joinery hook]: "
            "Blocked by Joinery policy: x"
        )
        == "Blocked by Joinery policy: x"
    )
    assert trail.plain_reason(
        "PreToolUse hook error: Blocked by Joinery policy: y"
    ) == ("Blocked by Joinery policy: y")
    assert trail.plain_reason("Krita isn't enabled.") == "Krita isn't enabled."


@pytest.mark.parametrize(
    ("name", "arguments", "made"),
    [
        (
            "Edit",
            {"file_path": "/p/game/a.gd", "old_string": "a", "new_string": "b"},
            "code",
        ),
        ("Write", {"file_path": "/p/game/a.gd", "content": "x"}, "code"),
        ("apply_patch", {"input": "*** Update File: a.gd"}, "code"),
        (
            "mcp__joinery-registry__call_tool",
            {
                "server": "blender",
                "tool": "run_recipe",
                "arguments": {"source": "art/mug.blend"},
            },
            "blender",
        ),
        (
            "mcp__joinery-registry__call_tool",
            {
                "server": "godot",
                "tool": "write_file",
                "arguments": {"path": "res://a.gd"},
            },
            "code",
        ),
        ("mcp__krita__paint_map", {}, "krita"),
        ("mcp__joinery-registry__edit_scene", {"summary": "move"}, "godot"),
        ("Task", {"description": "Find spawn code"}, "helper"),
        ("Read", {"file_path": "/p/a.gd"}, ""),
        ("Grep", {"pattern": "x"}, ""),
        ("Bash", {"command": "ls"}, ""),
        ("TodoWrite", {"todos": []}, ""),
        ("mcp__joinery-registry__discover_tools", {}, ""),
    ],
)
def test_a_call_says_what_it_makes_for_the_whiteboard(
    name: str, arguments: dict[str, Any], made: str
) -> None:
    # The app's Whiteboard gives every call that makes something a tile of its own;
    # a call that only looks is a step of the request.
    assert trail.work(name, arguments) == made
    assert trail.Calls().start("c1", name, arguments).work == made


def test_a_plan_call_carries_its_items() -> None:
    todos = {
        "todos": [
            {"content": "Find the rakes", "status": "completed"},
            {"content": "Rake the lawn", "status": "in_progress"},
            {"content": "Bag the leaves", "status": "pending"},
        ]
    }
    event = trail.Calls().start("p1", "TodoWrite", todos)
    assert event.todos == (
        {"text": "Find the rakes", "state": "done"},
        {"text": "Rake the lawn", "state": "started"},
        {"text": "Bag the leaves", "state": ""},
    )
    # Codex's plan and Gemini's to-dos read the same.
    assert trail.plan_items(
        "update_plan", {"plan": [{"step": "Gate", "status": "completed"}]}
    ) == ({"text": "Gate", "state": "done"},)
    assert trail.plan_items(
        "write_todos", {"todos": [{"description": "Path", "status": "cancelled"}]}
    ) == ({"text": "Path", "state": "skipped"},)
    assert trail.plan_items("Read", {"file_path": "a"}) == ()
    # Only the running line carries them.
    assert trail.Calls().start("x", "Read", {"file_path": "a"}).todos == ()
