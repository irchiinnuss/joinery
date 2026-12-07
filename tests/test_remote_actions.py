"""Joinery Remote's closed set of actions (joinery.remote.actions, ADR 0093)."""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from joinery.remote.actions import (
    ACTIONS,
    EDITOR_ONLY,
    REFUSED,
    SCOPES,
    TEXT_LIMIT,
    Refused,
    admit,
    needs_opening,
    route,
)

ALL = list(SCOPES)
ROOT = Path(__file__).resolve().parents[1]

VALID = {
    "prompt": {"kind": "prompt", "text": "Make the hedge taller"},
    "chat_task": {"kind": "chat_task", "text": "Fix the menu", "chat_id": "c1"},
    "cancel": {"kind": "cancel"},
    "cancel_tasks": {"kind": "cancel_tasks"},
    "todo_go": {"kind": "todo_go", "todo_id": "t1"},
    "todo_cancel": {"kind": "todo_cancel", "todo_id": "t1"},
    "decision": {"kind": "decision", "transaction_id": "tx1", "accept": True},
    "provider_switch": {"kind": "provider_switch", "agent": "codex"},
    "art_review": {"kind": "art_review"},
    "art_approval": {"kind": "art_approval", "sha256": "a" * 64},
    "origin_review": {"kind": "origin_review"},
    "origin_record": {
        "kind": "origin_record",
        "paths": ["art/newart/a.jpg"],
        "sha256": "b" * 64,
        "note": "made with Gemini",
        "reference": True,
    },
}


def host_kinds() -> set[str]:
    """Every kind the chat host's input loop dispatches on."""
    source = (ROOT / "bridge" / "stdio.py").read_text(encoding="utf-8")
    return set(re.findall(r'data\.get\("kind"\) == "([a-z_]+)"', source))


def test_every_listed_action_is_admitted() -> None:
    assert set(VALID) == set(ACTIONS)
    for kind, action in VALID.items():
        assert admit(action, ALL)["kind"] == kind


def test_every_other_host_kind_is_refused() -> None:
    others = host_kinds() - set(ACTIONS)
    # The loop's own kinds are found (the test would pass vacuously otherwise).
    assert {"shutdown", "editor_result", "mixer_save"} <= others
    for kind in others:
        with pytest.raises(Refused):
            admit({"kind": kind}, ALL)


def test_editor_only_things_say_where_to_do_them() -> None:
    with pytest.raises(Refused, match="Settings"):
        admit({"kind": "auto_accept"}, ALL)
    with pytest.raises(Refused, match=re.escape(REFUSED)):
        admit({"kind": "rm -rf /"}, ALL)
    assert "auto_accept" in EDITOR_ONLY


@pytest.mark.parametrize("kind", ["art_approval", "origin_record"])
def test_the_users_own_acts_need_the_decide_scope(kind: str) -> None:
    # Approving the look and recording origins are the user's own acts: a paired
    # device may do them only with the decide scope, never with watch or chat.
    for scopes in (["watch"], ["watch", "chat"]):
        with pytest.raises(Refused, match="decide is not allowed"):
            admit(VALID[kind], scopes)
    assert admit(VALID[kind], ["watch", "chat", "decide"])["kind"] == kind
    assert route(admit(VALID[kind], ALL)) == "direct"


def test_an_approval_is_bound_to_what_was_shown() -> None:
    with pytest.raises(Refused, match="Missing sha256"):
        admit({"kind": "art_approval"}, ALL)
    with pytest.raises(Refused, match="Missing sha256"):
        admit({"kind": "origin_record", "paths": ["art/a.png"]}, ALL)
    # A device can't name who approved or slip in other fields.
    cleaned = admit(
        {
            "kind": "art_approval",
            "sha256": "a" * 64,
            "approved_by": "spoofed",
            "via": "editor",
            "keep": True,
        },
        ALL,
    )
    assert cleaned == {"kind": "art_approval", "sha256": "a" * 64}


@pytest.mark.parametrize(
    "paths", [[], "art/a.png", [3], [""], ["x" * 1001], ["a"] * 1001]
)
def test_an_origin_record_names_a_short_list_of_files(paths: object) -> None:
    with pytest.raises(Refused):
        admit({"kind": "origin_record", "paths": paths, "sha256": "b" * 64}, ALL)


@pytest.mark.parametrize("bad", [None, [], "prompt", {"text": "hi"}, {"kind": 3}])
def test_malformed_actions_are_refused(bad: object) -> None:
    with pytest.raises(Refused):
        admit(bad, ALL)


def test_only_listed_fields_pass() -> None:
    cleaned = admit(
        {
            "kind": "decision",
            "transaction_id": "tx1",
            "accept": True,
            "auto": True,
            "decided_from": "spoofed",
        },
        ALL,
    )
    assert cleaned == {"kind": "decision", "transaction_id": "tx1", "accept": True}
    prompt = admit(
        {
            "kind": "prompt",
            "text": "hi",
            "targets": [{"id": "x"}],
            "editor_context": {"scene": "res://a.tscn"},
            "attachments": ["/etc/passwd"],
        },
        ALL,
    )
    assert prompt == {"kind": "prompt", "text": "hi"}


def test_field_types_and_sizes_are_checked() -> None:
    with pytest.raises(Refused):
        admit({"kind": "decision", "transaction_id": "tx", "accept": "yes"}, ALL)
    with pytest.raises(Refused):
        admit({"kind": "decision", "transaction_id": 5, "accept": True}, ALL)
    with pytest.raises(Refused):
        admit({"kind": "decision", "accept": True}, ALL)
    with pytest.raises(Refused):
        admit({"kind": "prompt", "text": "x" * (TEXT_LIMIT + 1)}, ALL)
    with pytest.raises(Refused):
        admit({"kind": "prompt", "text": "   "}, ALL)
    with pytest.raises(Refused):
        admit({"kind": "todo_go", "todo_id": "t" * 500}, ALL)


def test_scopes() -> None:
    with pytest.raises(Refused, match="decide"):
        admit(VALID["decision"], ["watch", "chat"])
    with pytest.raises(Refused, match="chat"):
        admit(VALID["prompt"], ["watch"])
    assert admit(VALID["art_review"], ["watch"])["kind"] == "art_review"
    with pytest.raises(Refused):
        admit(VALID["art_review"], [])


def test_routes() -> None:
    assert route(admit(VALID["prompt"], ALL)) == "relay"
    assert route(admit(VALID["decision"], ALL)) == "relay"
    assert route(admit({"kind": "cancel", "task_id": "t1"}, ALL)) == "direct"
    assert route(admit(VALID["chat_task"], ALL)) == "direct"
    assert route(admit(VALID["art_review"], ALL)) == "reply"


def test_needs_opening() -> None:
    assert not needs_opening({"review_notes": [{"severity": "info", "text": "ok"}]})
    assert needs_opening({"review_notes": [{"severity": "warn", "text": "dark"}]})
    assert needs_opening({"failed_checks": [{"text": "lint"}]})
    assert needs_opening({"keep_avoid": [{"reason": "x"}]})
    assert needs_opening({"done_when": [{"status": "inconclusive"}]})
    assert not needs_opening({"done_when": [{"status": "pass"}]})
    assert needs_opening({"not_as_asked": ["Used blue"]})
