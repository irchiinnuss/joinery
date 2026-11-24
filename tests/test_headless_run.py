"""`joinery run`: one request through the chat host without the editor (ADR 0077)."""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock

import pytest

from bridge import stdio
from joinery import headless
from joinery.cli import main as cli_main
from joinery.gateway import ProjectGateway
from joinery.transactions import FileTransaction
from tests.test_chats import FakeBridge, FakeGateway, FakeRPC

#: A stand-in chat host: one turn that stages a change and starts a task, then waits
#: to be asked when it is quiet. It writes what it was sent to argv[1].
FAKE_HOST = """
import json, sys
def say(event):
    print(json.dumps(event), flush=True)
def hear():
    return json.loads(sys.stdin.readline())
got = []
say({"kind": "connection", "state": "connected"})
got.append(hear())
say({"kind": "editor_action", "request_id": "r1", "payload": {}})
got.append(hear())
say({"kind": "editor_view", "request_id": "v1"})
got.append(hear())
say({"kind": "turn_state", "turn_id": "t", "state": "working"})
say({"kind": "tool_activity", "server": "joinery-registry", "tool": "call_tool"})
say({"kind": "check_problems", "attempt": 1, "final": False, "problems": []})
say({"kind": "usage", "input_tokens": 10, "output_tokens": 2})
say({"kind": "message_delta", "text": "Made it ", "new_message": True})
say({"kind": "message_delta", "text": "red."})
say({"kind": "auto_accept_held", "reasons": ["it has notes for the user"]})
say({"kind": "file_preview", "transaction_id": "tx1", "summary": "Red door"})
say({"kind": "task", "task_id": "k1", "title": "Lamp", "state": "working",
     "transaction_id": ""})
say({"kind": "timing", "outcome": "done"})
got.append(hear())
say({"kind": "task", "task_id": "k1", "title": "Lamp", "state": "in_review",
     "transaction_id": "tx2"})
say({"kind": "quiet"})
with open(sys.argv[1], "w") as out:
    json.dump(got, out)
rest = sys.stdin.readline()
with open(sys.argv[1] + ".rest", "w") as out:
    out.write(rest)
"""

IDLE_HOST = """
import json, sys
print(json.dumps({"kind": "connection", "state": "connected"}), flush=True)
got = [json.loads(sys.stdin.readline()), json.loads(sys.stdin.readline())]
print(json.dumps({"kind": "quiet"}), flush=True)
with open(sys.argv[1], "w") as out:
    json.dump(got, out)
sys.stdin.readline()
"""


def fake(tmp_path: Path, source: str) -> tuple[Any, Path]:
    script = tmp_path / "host.py"
    script.write_text(source)
    seen = tmp_path / "seen.json"
    return (lambda _p, _pin: [sys.executable, str(script), str(seen)]), seen


def test_a_run_leaves_its_change_for_review_and_never_accepts(tmp_path: Path) -> None:
    command, seen = fake(tmp_path, FAKE_HOST)
    events: list[dict[str, Any]] = []
    outcome = asyncio.run(
        headless.run_request(
            tmp_path,
            "Make the door red",
            headless.Pin("claude", "m1", "high"),
            on_event=events.append,
            timeout=30,
            command=command,
        )
    )
    got = json.loads(seen.read_text())
    assert got[0] == {
        "kind": "prompt",
        "text": "Make the door red",
        "selection": {"mode": "auto", "model": "m1", "effort": "high"},
    }
    # What only an editor can do is refused, so the agent stages saved files.
    assert got[1]["kind"] == "editor_result" and not got[1]["result"]["success"]
    assert got[2]["kind"] == "editor_view_result" and not got[2]["result"]["success"]
    # The turn ended: ask when nothing is at work, never decide.
    assert got[3] == {"kind": "when_quiet"}
    assert all(m["kind"] != "decision" for m in got)
    assert outcome.state == "review" and outcome.transaction_id == "tx1"
    assert outcome.summary == "Red door" and outcome.reply == "Made it red."
    assert outcome.tasks == [
        {"task_id": "k1", "title": "Lamp", "transaction_id": "tx2"}
    ]
    kinds = [e["kind"] for e in events]
    for kind in ("turn_state", "tool_activity", "check_problems", "usage"):
        assert kind in kinds
    assert "message_delta" not in kinds and kinds[-1] == "quiet"
    # The host's input closes, so it closes and keeps what waits.
    assert (tmp_path / "seen.json.rest").read_text() == ""


def test_idle_starts_what_waits_and_waits_for_it(tmp_path: Path) -> None:
    command, seen = fake(tmp_path, IDLE_HOST)
    outcome = asyncio.run(
        headless.run_idle(tmp_path, headless.Pin("codex"), timeout=30, command=command)
    )
    assert json.loads(seen.read_text()) == [
        {"kind": "idle", "action": "now"},
        {"kind": "when_quiet"},
    ]
    assert outcome.state == "none"


def test_the_cli_streams_json_and_ends_with_the_result(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    (tmp_path / "project.godot").write_text("config_version=5\n")
    command, _seen = fake(tmp_path, FAKE_HOST)
    monkeypatch.setattr(headless, "chat_command", command)
    args = ["run", "--project", str(tmp_path), "--request", "Red", "--json"]
    assert cli_main([*args, "--agent", "claude"]) == 0
    lines = [json.loads(x) for x in capsys.readouterr().out.splitlines()]
    assert lines[0]["kind"] == "connection"
    result = lines[-1]
    assert result["kind"] == "run_result" and result["state"] == "review"
    assert result["transaction_id"] == "tx1" and result["cost"] is None
    # Why auto-accept held the change streams as it happens and ends in the result.
    (held,) = [line for line in lines if line["kind"] == "auto_accept_held"]
    assert held["reasons"] == ["it has notes for the user"]
    assert result["auto_accept_held"] == ["it has notes for the user"]
    # No agent pinned and none used before: say how to choose one.
    assert cli_main(args) == 1
    assert "--agent" in json.loads(capsys.readouterr().out)["error"]


def test_the_chat_host_command_keeps_reviews_unless_it_accepts() -> None:
    pin = headless.Pin("claude")
    assert headless.chat_command(Path("p"), pin)[-1] == "--keep-reviews"
    from joinery import benchmark

    assert "--keep-reviews" not in benchmark.chat_command(Path("p"), pin)


def test_a_kept_change_outlives_the_host(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / "project.godot").write_text("config_version=5\n")
    monkeypatch.setattr("joinery.gateway.configured", lambda _: ([], []))

    def staged() -> FileTransaction:
        tx = FileTransaction(tmp_path)
        tx.begin("Note")
        (tx.stage / "note.txt").write_text("staged")
        tx.review()
        return tx

    async def go() -> None:
        gateway = ProjectGateway(tmp_path)
        kept = staged()
        gateway.transaction = kept
        gateway.keep_reviews = True
        lane = gateway.lane("task-1", "Lamp")
        in_lane = staged()
        lane.transaction = in_lane
        await gateway.close()
        assert FileTransaction.load(tmp_path, kept.id).state == "review"
        assert FileTransaction.load(tmp_path, in_lane.id).held
        # The editor's next chat host keeps them too, and one a host that ended
        # without closing left in review: nothing waiting is thrown away unasked.
        plain = staged()
        again = ProjectGateway(tmp_path)
        assert FileTransaction.load(tmp_path, kept.id).state == "review"
        assert FileTransaction.load(tmp_path, plain.id).held
        again.transaction = FileTransaction.load(tmp_path, kept.id)
        await again.close()  # Not a headless host: what it holds is discarded.
        assert FileTransaction.load(tmp_path, kept.id).state == "rejected"

    asyncio.run(go())


def test_the_host_says_when_it_is_quiet(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / "project.godot").write_text("config_version=5\n")
    events: list[dict[str, Any]] = []
    gateways: list[FakeGateway] = []

    def gateway(project: Path) -> FakeGateway:
        made = FakeGateway(project)
        gateways.append(made)
        return made

    monkeypatch.setattr(stdio, "emit", events.append)
    monkeypatch.setattr(stdio, "Bridge", FakeBridge)
    monkeypatch.setattr(stdio, "ProjectGateway", gateway)
    monkeypatch.setattr(stdio, "GatewayRPC", FakeRPC)
    monkeypatch.setattr(stdio, "Specialists", lambda *_a: AsyncMock())
    monkeypatch.setattr(stdio, "game_suggestions", lambda _p: {"kind": "suggestions"})

    async def reader(_stream: Any) -> tuple[asyncio.StreamReader, Any]:
        stream = asyncio.StreamReader()

        async def feed() -> None:
            stream.feed_data(b'{"kind": "prompt", "text": "Door", "chat_id": ""}\n')
            while not any(e.get("kind") == "timing" for e in events):
                await asyncio.sleep(0.01)
            stream.feed_data(b'{"kind": "when_quiet"}\n')
            while not any(e.get("kind") == "quiet" for e in events):
                await asyncio.sleep(0.01)
            stream.feed_eof()

        asyncio.get_running_loop().create_task(feed())
        return stream, type("T", (), {"close": lambda self: None})()

    monkeypatch.setattr(stdio, "input_reader", reader)
    assert asyncio.run(stdio.serve(tmp_path, "codex", keep_reviews=True)) == 0
    assert gateways[0].keep_reviews is True  # type: ignore[attr-defined]
    kinds = [e.get("kind") for e in events]
    assert kinds.index("timing") < kinds.index("quiet")


#: A host whose change is accepted automatically, as ``Turn._auto_accept`` does it:
#: a ``file_decision`` with ``auto_accepted`` and no ``file_preview`` first.
AUTO_HOST = """
import json, sys
def say(event):
    print(json.dumps(event), flush=True)
say({"kind": "connection", "state": "connected"})
sys.stdin.readline()
say({"kind": "file_decision", "transaction_id": "tx9", "accepted": True,
     "changes": [], "auto_accepted": True, "summary": "Ammo on the HUD",
     "message": "Accepted automatically", "notes": ["The HUD font is the stock one."]})
say({"kind": "timing", "outcome": "done"})
got = json.loads(sys.stdin.readline())
with open(sys.argv[1], "w") as out:
    json.dump(got, out)
say({"kind": "quiet"})
sys.stdin.readline()
"""


def test_an_auto_accepted_change_is_the_runs_result(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    (tmp_path / "project.godot").write_text("config_version=5\n")
    command, seen = fake(tmp_path, AUTO_HOST)
    monkeypatch.setattr(headless, "chat_command", command)
    args = ["run", "--project", str(tmp_path), "--request", "Ammo", "--agent", "claude"]
    assert cli_main([*args, "--json"]) == 0
    result = json.loads(capsys.readouterr().out.splitlines()[-1])
    assert result["kind"] == "run_result"
    assert result["state"] == "accepted" and result["auto_accepted"] is True
    assert result["transaction_id"] == "tx9" and result["kept"] is False
    assert result["summary"] == "Ammo on the HUD"
    assert result["notes"] == ["The HUD font is the stock one."]
    # Nothing to decide: the run asks when the host is quiet, as for any turn.
    assert json.loads(seen.read_text()) == {"kind": "when_quiet"}
    # The text form says it was kept and how to undo it, not "Nothing changed".
    assert cli_main(args) == 0
    out = capsys.readouterr().out
    assert "Accepted automatically: Ammo on the HUD" in out
    assert "revert" in out and "tx9" in out and "Nothing changed" not in out
    assert "Note: The HUD font is the stock one." in out


def test_an_accepting_run_does_not_decide_an_auto_accepted_change_again(
    tmp_path: Path,
) -> None:
    command, seen = fake(tmp_path, AUTO_HOST)
    outcome = asyncio.run(
        headless.drive(
            command(tmp_path, headless.Pin("claude")),
            [{"kind": "prompt", "text": "Ammo"}],
            accept=True,
            timeout=30,
        )
    )
    assert outcome.state == "accepted" and outcome.transaction_id == "tx9"
    assert not seen.exists()  # no decision was sent


#: A host whose agent says there is nothing to review while Joinery submits the change
#: it left (``bridge.turn_runner.left_notice``).
LEFT_HOST = """
import json, sys
def say(event):
    print(json.dumps(event), flush=True)
say({"kind": "connection", "state": "connected"})
sys.stdin.readline()
say({"kind": "message", "text": "Nothing was saved, so there is nothing to review."})
say({"kind": "file_preview", "transaction_id": "tx3", "summary": "Rust material"})
say({"kind": "notice", "level": "info", "about": "left_change",
     "text": "A change is waiting for your review · It holds art/rust.png (created)."})
say({"kind": "timing", "outcome": "done"})
sys.stdin.readline()
say({"kind": "quiet"})
sys.stdin.readline()
"""


def test_the_reply_says_when_joinery_put_the_agents_change_up(tmp_path: Path) -> None:
    command, _seen = fake(tmp_path, LEFT_HOST)
    outcome = asyncio.run(
        headless.drive(
            command(tmp_path, headless.Pin("claude")),
            [{"kind": "prompt", "text": "Rust"}],
            timeout=30,
        )
    )
    assert outcome.state == "review" and outcome.transaction_id == "tx3"
    assert outcome.reply == (
        "Nothing was saved, so there is nothing to review.\n\nJoinery: A change is "
        "waiting for your review · It holds art/rust.png (created)."
    )


def limited_host(*events: dict[str, Any]) -> str:
    """A host whose turn fails after ``events``."""
    lines = "\n".join(f"say({e!r})" for e in events)
    return f"""
import json, sys
def say(event):
    print(json.dumps(event), flush=True)
say({{"kind": "connection", "state": "connected"}})
sys.stdin.readline()
{lines}
say({{"kind": "timing", "outcome": "failed"}})
sys.stdin.readline()
say({{"kind": "quiet"}})
sys.stdin.readline()
"""


def run_host(tmp_path: Path, source: str) -> headless.Outcome:
    command, _seen = fake(tmp_path, source)
    return asyncio.run(
        headless.drive(
            command(tmp_path, headless.Pin("claude")),
            [{"kind": "prompt", "text": "Barrel"}],
            timeout=30,
        )
    )


def test_a_usage_limit_is_the_runs_error_with_its_reset_time(tmp_path: Path) -> None:
    words = "You've hit your usage limit. Try again at 4:12 PM."
    outcome = run_host(
        tmp_path,
        limited_host(
            {"kind": "message", "level": "warn", "text": words},
            {
                "kind": "notice",
                "level": "warn",
                "about": "provider_error",
                "error_kind": "usage_limit",
                "resets": "4:12 PM",
                "text": "Usage limit reached. It resets at 4:12 PM.",
            },
        ),
    )
    assert outcome.state == "failed"
    assert outcome.error == "Usage limit reached. It resets at 4:12 PM."
    assert (outcome.error_kind, outcome.resets) == ("usage_limit", "4:12 PM")
    assert outcome.as_dict()["error"] == outcome.error


def test_any_agents_error_words_become_the_runs_error(tmp_path: Path) -> None:
    # No limit notice (an agent that only said it): the words are classified.
    words = "429 Too Many Requests: Please retry in 41.3s"
    outcome = run_host(
        tmp_path, limited_host({"kind": "message", "level": "warn", "text": words})
    )
    assert outcome.error == "Rate limit reached. Try again in 41.3s."
    assert outcome.error_kind == "rate_limit"
    other = run_host(
        tmp_path,
        limited_host({"kind": "message", "level": "warn", "text": "API Error: 500"}),
    )
    assert other.error == "Provider error: API Error: 500"
    assert other.error_kind == "provider"
    silent = run_host(tmp_path, limited_host())
    assert silent.error == "The turn ended (failed) without saying why."


def test_a_kept_unfinished_change_says_why_it_waits() -> None:
    from joinery import auto_accept

    outcome = headless.Outcome()
    headless._note_kept(
        outcome,
        {"kind": "kept", "transaction_id": "tx3", "summary": "Doors", "note": "Idle"},
    )
    assert outcome.state == "review" and outcome.kept
    assert outcome.auto_accept_held == [auto_accept.UNCHECKED]


def test_a_follow_up_in_the_chat_carries_on_in_its_waiting_change(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A run that stopped keeps its change for review; the next run in the same chat
    makes that change its stage again: one change for the request, not two."""
    from joinery.gateway import waiting_note
    from joinery.transactions import list_transactions

    (tmp_path / "project.godot").write_text("config_version=5\n")
    monkeypatch.setattr("joinery.gateway.configured", lambda _: ([], []))
    test = "tests/test_progression.gd"

    def host(chat_id: str) -> ProjectGateway:
        gateway = ProjectGateway(tmp_path)
        gateway.keep_reviews = gateway.keeps_unfinished = True
        gateway.chat_id = chat_id
        gateway.request_summary = "Keycards and doors"
        return gateway

    async def go() -> None:
        first = host("chat-a")
        tx = first.staging()
        assert tx.chat_id == "chat-a"
        (tx.stage / "tests").mkdir()
        (tx.stage / test).write_text("extends SceneTree\n")
        await first.close()  # stopped: kept unfinished
        kept = FileTransaction.load(tmp_path, tx.id)
        assert kept.state == "review" and kept.held and kept.unchecked
        assert kept.chat_id == "chat-a"
        note = waiting_note(kept)
        assert test in note and "don't make any of it again" in note
        assert "submitting runs every check" in note
        # Another chat's request starts its own change.
        other = host("chat-b")
        assert other.adopt_waiting() is None
        await other.close()
        follow = host("chat-a")
        adopted = follow.adopt_waiting()
        assert adopted is not None and adopted.id == tx.id
        assert adopted.state == "staging" and not adopted.held
        assert not adopted.unchecked and adopted.review_notes == []
        # The follow-up reads and writes the same stage.
        assert follow.staging() is adopted
        assert (adopted.stage / test).read_text() == "extends SceneTree\n"
        (adopted.stage / "game").mkdir()
        (adopted.stage / "game/doors.gd").write_text("extends Node\n")
        changes = adopted.review()
        assert {c["path"] for c in changes} >= {test, "game/doors.gd"}
        pending = [
            t for t in list_transactions(tmp_path) if t.state in {"staging", "review"}
        ]
        assert [t.id for t in pending] == [tx.id]
        await follow.close()

    asyncio.run(go())
