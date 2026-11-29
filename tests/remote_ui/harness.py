"""The real Remote server and a scripted chat host for the phone page's browser suite.

A fresh remote home (never the user's own), a project with a short session, three
paired devices (everything, follow and chat, follow only), and a host that answers the
way a headless chat host does: a message streams a reply, Stop ends it, Go starts the
to-do, Accept and Discard settle the change (and a second change follows the first).

The browser side drives it through a small file mailbox (``Harness.control``): it asks
for events to be published, the actions the host received, the server to go away and
come back, or a pairing request to be allowed.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import shutil
import socket
import struct
import sys
import tempfile
import threading
import time
import zlib
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ.setdefault("JOINERY_REMOTE_NO_SERVER", "1")
os.environ.setdefault("JOINERY_TAILSCALE", "none")

from bridge.remote_channel import RemoteChannel
from joinery.remote.server import RemoteServer
from joinery.remote.store import Store, digest

TOKENS = {
    "full": ("everything-token", ("watch", "chat", "decide")),
    "chat": ("chat-token", ("watch", "chat")),
    "watch": ("watch-token", ("watch",)),
}


def picture(path: Path, colour: tuple[int, int, int], size: int = 96) -> None:
    """A small striped PNG (a stand-in render)."""
    rows = []
    for y in range(size):
        shade = colour if (y // 12) % 2 else tuple(max(0, c - 30) for c in colour)
        rows.append(b"\x00" + bytes(shade) * size)
    raw = b"".join(rows)

    def chunk(kind: bytes, data: bytes) -> bytes:
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )


def change(project: Path, tx: str, summary: str, notes: bool) -> dict[str, Any]:
    folder = project / ".joinery/transactions" / tx
    picture(folder / "original/art/hedge.png", (60, 110, 60))
    picture(folder / "stage/art/hedge.png", (90, 170, 80))
    return {
        "kind": "file_preview",
        "transaction_id": tx,
        "summary": summary,
        "joinery_facts": ["1 texture changed", "Made in Krita"],
        "checks": ["lint", "import"],
        "review_notes": (
            [{"severity": "warn", "text": "The top row is darker than the palette."}]
            if notes
            else []
        ),
        "diff": "--- a/hedge.gd\n+++ b/hedge.gd\n@@ -1 +1 @@\n-var height := 1.0\n+var height := 1.3",
        "changes": [{"path": "art/hedge.png", "change": "modified"}],
        "media": [
            {
                "path": "art/hedge.png",
                "media": "image",
                "before": str(folder / "original/art/hedge.png"),
                "after": str(folder / "stage/art/hedge.png"),
            }
        ],
    }


def session(project: Path) -> list[dict[str, Any]]:
    return [
        {"kind": "connection", "state": "connected", "agent": "claude"},
        {"kind": "chat", "chat_id": "c1", "mode": "fresh", "message": ""},
        {"kind": "request", "chat_id": "c1", "text": "Make the hedge taller"},
        {"kind": "execution", "name": "Claude"},
        {"kind": "trail", "text": "Reading art/bible.md", "state": "done"},
        {"kind": "trail", "text": "Opening hedge.blend in Blender", "state": "done"},
        {"kind": "trail", "text": "Scaling Hedge.Body on Z by 1.3", "state": "done"},
        {
            "kind": "message_delta",
            "text": "I raised the hedge by **30 cm** and kept its base on the quay.\n\n- Leaves keep their texel density\n- Only the trunk UVs were rescaled",
            "new_message": True,
        },
        change(project, "tx1", "Taller hedge along the harbour wall", notes=True),
        {"kind": "done", "ok": True},
        {
            "kind": "todo",
            "todo_id": "t1",
            "state": "waiting",
            "steps": ["Plant hedges along the quay", "Add a gate"],
            "done_when": [{"id": "d1", "text": "The quay has a hedge", "status": ""}],
        },
    ]


REPLY = "Darkened the top row to match the palette, and re-rendered the before and after so you can compare."


class Harness:
    def __init__(self, work: Path | None = None) -> None:
        self.work = work or Path(tempfile.mkdtemp(prefix="joinery-remote-ui-"))
        self.home = self.work / "home"
        self.project = self.work / "Harbour"
        self.home.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.project.mkdir(exist_ok=True)
        self.mailbox = self.work / "mailbox"
        self.mailbox.mkdir(exist_ok=True)
        self.port = free_port()
        self.store = Store(self.home)
        self.store.set_config(enabled=True, port=self.port)
        for token, scopes in TOKENS.values():
            made = self.store.new_code(scopes=scopes)
            asked = self.store.redeem(
                made["code"],
                f"Phone ({'+'.join(scopes)})",
                "iOS",
                digest(token),
                digest("s"),
            )
            self.store.answer(asked["id"], True)
        self.actions: list[dict[str, Any]] = []
        self.loop = asyncio.new_event_loop()
        self.channel: RemoteChannel | None = None
        self.web: Any = None
        self.streaming: asyncio.Task[None] | None = None
        self.decisions = 0
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.closed = False

    @property
    def base(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    # --- lifetime -----------------------------------------------------------------------

    def start(self) -> Harness:
        self.thread.start()
        self._wait_web()
        threading.Thread(target=self._mail, daemon=True).start()
        return self

    def close(self) -> None:
        self.closed = True
        self._call(self._stop_web())
        with contextlib.suppress(Exception):
            asyncio.run_coroutine_threadsafe(self._close_channel(), self.loop).result(
                10
            )
        self.loop.call_soon_threadsafe(self.loop.stop)
        self.thread.join(10)
        shutil.rmtree(self.work, ignore_errors=True)

    def _run(self) -> None:
        asyncio.set_event_loop(self.loop)
        self.loop.run_until_complete(self._open())
        self.loop.run_forever()

    async def _open(self) -> None:
        self.channel = RemoteChannel(
            self.project,
            "claude",
            editor=False,
            to_editor=lambda e: None,
            home=self.home,
        )
        await self.channel.start()
        for event in session(self.project):
            self.channel.publish(event)
        self.loop.create_task(self._host())
        await self._start_web()

    async def _close_channel(self) -> None:
        if self.channel is not None:
            await self.channel.close()

    async def _start_web(self) -> None:
        import uvicorn
        from sse_starlette.sse import AppStatus

        AppStatus.should_exit = False
        server = RemoteServer(self.store, port=self.port, home=self.home)
        config = uvicorn.Config(
            server.app(),
            host="127.0.0.1",
            port=self.port,
            log_level="warning",
            lifespan="on",
        )
        self.web = uvicorn.Server(config)
        self.loop.create_task(self.web.serve())

    async def _stop_web(self) -> None:
        from sse_starlette.sse import AppStatus

        if self.web is None:
            return
        AppStatus.should_exit = True
        self.web.should_exit = True
        for _ in range(200):
            if not self.web.started or getattr(self.web, "_joinery_done", False):
                break
            await asyncio.sleep(0.05)
        # Serve returns once its connections are closed.
        for _ in range(200):
            await asyncio.sleep(0.05)
            if not _listening(self.port):
                break
        self.web = None

    def _wait_web(self) -> None:
        for _ in range(200):
            if _listening(self.port):
                return
            time.sleep(0.05)
        raise RuntimeError("The Remote server didn't start.")

    def _call(self, coro: Any, timeout: float = 30) -> Any:
        return asyncio.run_coroutine_threadsafe(coro, self.loop).result(timeout)

    # --- the scripted host --------------------------------------------------------------

    async def _host(self) -> None:
        assert self.channel is not None
        channel = self.channel
        while True:
            action, origin = await channel.inbox.get()
            self.actions.append(dict(action))
            kind = action["kind"]
            if kind == "decision":
                channel.publish(
                    {
                        "kind": "file_decision",
                        "transaction_id": action["transaction_id"],
                        "accepted": action["accept"],
                        "changes": [],
                    }
                )
                self.decisions += 1
                if self.decisions == 1:
                    channel.publish(
                        change(
                            self.project,
                            "tx2",
                            "Gate in the harbour hedge",
                            notes=False,
                        )
                    )
            elif kind == "todo_go":
                channel.publish(
                    {"kind": "todo", "todo_id": action["todo_id"], "state": "done"}
                )
            elif kind == "todo_cancel":
                channel.publish(
                    {"kind": "todo", "todo_id": action["todo_id"], "state": "cancelled"}
                )
            elif kind == "prompt":
                if self.streaming is not None and not self.streaming.done():
                    self.streaming.cancel()
                self.streaming = asyncio.create_task(self._reply(action["text"]))
            elif kind == "cancel":
                if self.streaming is not None and not self.streaming.done():
                    self.streaming.cancel()
                channel.publish(
                    {"kind": "message", "level": "info", "text": "Stopped."}
                )
                channel.publish({"kind": "done", "ok": False})
            origin.done(True, "")

    async def _reply(self, text: str) -> None:
        assert self.channel is not None
        channel = self.channel
        channel.publish({"kind": "request", "chat_id": "c1", "text": text})
        channel.publish({"kind": "execution", "name": "Claude"})
        channel.publish(
            {"kind": "trail", "text": "Opening hedge.kra in Krita", "state": "running"}
        )
        await asyncio.sleep(0.4)
        channel.publish(
            {"kind": "trail", "text": "Opening hedge.kra in Krita", "state": "done"}
        )
        words = REPLY.split(" ")
        for index, word in enumerate(words):
            channel.publish(
                {
                    "kind": "message_delta",
                    "text": (" " if index else "") + word,
                    "new_message": index == 0,
                }
            )
            await asyncio.sleep(0.25)
        channel.publish({"kind": "done", "ok": True})

    # --- the mailbox --------------------------------------------------------------------

    def _mail(self) -> None:
        while not self.closed:
            for request in sorted(self.mailbox.glob("req-*.json")):
                number = request.stem.split("-", 1)[1]
                try:
                    asked = json.loads(request.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    continue
                request.unlink()
                try:
                    answer = {"ok": True, "value": self.control(asked)}
                except Exception as exc:  # noqa: BLE001 (the suite fails the case)
                    answer = {"ok": False, "error": repr(exc)}
                # Written whole, then renamed: the suite never reads half an answer.
                part = self.mailbox / f"ack-{number}.part"
                part.write_text(json.dumps(answer), encoding="utf-8")
                part.replace(self.mailbox / f"ack-{number}.json")
            time.sleep(0.05)

    def control(self, asked: dict[str, Any]) -> Any:
        op = asked.get("op")
        if op == "publish":
            events = asked.get("events", [])

            def publish() -> None:
                assert self.channel is not None
                for event in events:
                    self.channel.publish(event)

            self.loop.call_soon_threadsafe(publish)
            return len(events)
        if op == "change":
            event = change(
                self.project,
                asked["tx"],
                asked.get("summary", "Another change"),
                notes=bool(asked.get("notes")),
            )
            self.loop.call_soon_threadsafe(lambda: self.channel.publish(event))  # type: ignore[union-attr]
            return event["transaction_id"]
        if op == "actions":
            return self.actions
        if op == "stop_web":
            self._call(self._stop_web())
            return True
        if op == "start_web":
            self._call(self._start_web())
            self._wait_web()
            return True
        if op == "new_code":
            return self.store.new_code()["code"]
        if op == "allow":
            waiting = self.store.requests()
            for request in waiting:
                self.store.answer(request["id"], True)
            return len(waiting)
        raise ValueError(f"Unknown op {op!r}")


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return int(probe.getsockname()[1])


def _listening(port: int) -> bool:
    with socket.socket() as probe:
        probe.settimeout(0.2)
        return probe.connect_ex(("127.0.0.1", port)) == 0
