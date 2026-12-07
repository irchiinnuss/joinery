"""A pending review survives the host's event ring, opening binds to the review's
revision, and malformed notification preferences are refused (docs/audit-2026-12-04-remote.md
R1–R3)."""

from __future__ import annotations

import asyncio
import contextlib
from pathlib import Path
from typing import Any

import pytest

from bridge.remote_channel import RING
from joinery.remote.hosts import discover
from tests.test_remote_push import AUTH, ENDPOINT, UA_PUBLIC
from tests.test_remote_server import Fixture, call, run

PREVIEW = {"kind": "file_preview", "transaction_id": "tx-r", "summary": "Change"}
ACCEPT = {"kind": "decision", "transaction_id": "tx-r", "accept": True}


def _track(f: Fixture, event: dict[str, Any]) -> None:
    f.server._track(
        f.server.previews.setdefault(f.pid, {}),
        f.server.states.setdefault(f.pid, {}),
        event,
    )


def test_late_blocking_notes_need_the_change_opened_again(tmp_path: Path) -> None:
    async def test(f: Fixture) -> None:
        token = f.device()
        base = f"/api/projects/{f.pid}"
        _track(f, PREVIEW)
        assert (
            await call(f.app, "POST", base + "/changes/tx-r/open", body={}, token=token)
        ).status == 200
        _track(
            f,
            {
                "kind": "review_notes",
                "transaction_id": "tx-r",
                "review_notes": [{"severity": "block", "text": "Late blocking note"}],
            },
        )
        held = await call(f.app, "POST", base + "/actions", body=ACCEPT, token=token)
        assert held.status == 409
        assert f.actions == []
        # Opening the new revision allows it.
        assert (
            await call(f.app, "POST", base + "/changes/tx-r/open", body={}, token=token)
        ).status == 200
        assert (
            await call(f.app, "POST", base + "/actions", body=ACCEPT, token=token)
        ).status == 200
        assert [a["accept"] for a in f.actions] == [True]

    run(tmp_path, test)


def test_a_review_older_than_the_ring_is_still_pending_after_a_restart(
    tmp_path: Path,
) -> None:
    async def test(f: Fixture) -> None:
        base = f"/api/projects/{f.pid}"
        host = discover(f.home)[0]
        f.channel.publish(
            {**PREVIEW, "review_notes": [{"severity": "block", "text": "Open first"}]}
        )
        for n in range(RING):
            f.channel.publish({"kind": "message_delta", "text": f"chunk {n}"})
        assert f.channel.hello()["oldest"] > 1, (
            "the preview itself fell out of the ring"
        )
        # A Remote server that starts now only has the host to ask.
        f.server.previews.clear()
        f.server.states.clear()
        watcher = asyncio.create_task(f.server._watch(host))
        try:
            for _ in range(300):
                if "tx-r" in f.server.previews.get(f.pid, {}):
                    break
                await asyncio.sleep(0.01)
            assert "tx-r" in f.server.previews.get(f.pid, {})
            reader = f.device()
            review = await call(f.app, "GET", base + "/changes/tx-r", token=reader)
            assert review.status == 200
            # A device that never opened it can't accept it.
            never_opened = f.device()
            held = await call(
                f.app, "POST", base + "/actions", body=ACCEPT, token=never_opened
            )
            assert held.status == 409
            assert f.actions == []
        finally:
            watcher.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await watcher

    run(tmp_path, test)


def test_accept_without_a_known_preview_is_refused(tmp_path: Path) -> None:
    async def test(f: Fixture) -> None:
        token = f.device()
        held = await call(
            f.app, "POST", f"/api/projects/{f.pid}/actions", body=ACCEPT, token=token
        )
        assert held.status == 409
        assert f.actions == []

    run(tmp_path, test)


@pytest.mark.parametrize("kinds", [None, 3, "review", [1], {"a": 1}])
def test_malformed_notification_kinds_are_a_400(tmp_path: Path, kinds: object) -> None:
    async def test(f: Fixture) -> None:
        token = f.device()
        body = {
            "subscription": {
                "endpoint": ENDPOINT,
                "keys": {"p256dh": UA_PUBLIC, "auth": AUTH},
            },
            "kinds": kinds,
        }
        response = await call(
            f.app, "POST", "/api/push/subscribe", body=body, token=token
        )
        assert response.status == 400

    run(tmp_path, test)
