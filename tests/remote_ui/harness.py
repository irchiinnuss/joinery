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
import math
import os
import shutil
import socket
import struct
import sys
import tempfile
import threading
import time
import wave
import zlib
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ.setdefault("JOINERY_REMOTE_NO_SERVER", "1")
os.environ.setdefault("JOINERY_TAILSCALE", "none")

from bridge.remote_channel import RemoteChannel
from joinery.remote.paths import remember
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
        "diff": "--- a/hedge.gd\n+++ b/hedge.gd\n@@ -1,2 +1,2 @@\n-var height := 1.0\n+var height := 1.3\n"
        ' const LEAVES := preload("res://art/hedge_leaves.png")  # kept at 64 px per metre along the harbour wall',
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


#: The chat the host's main turn is in when the suite starts (saved like any other).
MAIN = "20261201-090000-c1c1c1"
HEDGE_REPLY = (
    "I raised the hedge by **30 cm** and kept its base on the quay.\n\n"
    "- Leaves keep their texel density\n- Only the trunk UVs were rescaled"
)


def session(project: Path) -> list[dict[str, Any]]:
    return [
        {"kind": "connection", "state": "connected", "agent": "claude"},
        {"kind": "chat", "chat_id": MAIN, "mode": "fresh", "message": ""},
        {"kind": "request", "chat_id": MAIN, "text": "Make the hedge taller"},
        {"kind": "execution", "name": "Claude"},
        {"kind": "trail", "text": "Reading art/bible.md", "state": "done"},
        {"kind": "trail", "text": "Opening hedge.blend in Blender", "state": "done"},
        {"kind": "trail", "text": "Scaling Hedge.Body on Z by 1.3", "state": "done"},
        {"kind": "message_delta", "text": HEDGE_REPLY, "new_message": True},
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


#: Saved chats beside the open one (c1): {id: (title, provider, minutes ago, request, reply)}.
SAVED = {
    "20261130-081500-a1b2c3": (
        "Lamp posts along the quay",
        "codex",
        50,
        "Space the lamp posts every 6 m along the quay",
        "Moved the lamp posts to 6 m apart and kept the one by the gate.",
    ),
    "20261129-171000-d4e5f6": (
        "A creak for the harbour gate",
        "claude",
        60 * 20,
        "Make a creak for the gate when it opens",
        "Made a two-second creak in Surge XT and rendered it to audio/gate_creak.wav.",
    ),
    "20261126-094200-0a1b2c": (
        "Brick texture for the wall",
        "gemini",
        60 * 24 * 4,
        "Paint a brick texture for the harbour wall in Krita",
        "Painted the bricks in Krita at 64 px per metre.",
    ),
}


def write_chat(
    project: Path,
    chat_id: str,
    title: str,
    provider: str,
    turns: list[tuple[str, str]],
    minutes: float = 0,
) -> None:
    """A chat's record as the host saves it: its first line, then each turn."""
    folder = project / ".joinery/chats"
    folder.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime(
        "%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(time.time() - minutes * 60)
    )
    lines: list[dict[str, Any]] = [
        {
            "type": "chat",
            "version": 1,
            "id": chat_id,
            "title": title,
            "created": stamp,
            "updated": stamp,
            "provider": provider,
        }
    ]
    for request, reply in turns:
        lines.append({"type": "user", "text": request})
        if reply:
            lines.append({"type": "agent", "text": reply})
    (folder / f"{chat_id}.jsonl").write_text(
        "".join(json.dumps(line) + "\n" for line in lines), encoding="utf-8"
    )


def saved_chats(project: Path) -> None:
    folder = project / ".joinery/chats"
    folder.mkdir(parents=True, exist_ok=True)
    now = time.time()
    # The chat at work: an earlier turn the host no longer replays, and the one it does.
    write_chat(
        project,
        MAIN,
        "A taller hedge",
        "claude",
        [
            ("Plant a hedge along the harbour wall", "Planted a hedge along the wall."),
            ("Make the hedge taller", HEDGE_REPLY),
        ],
    )
    for chat_id, (title, provider, minutes, request, reply) in SAVED.items():
        stamp = time.strftime(
            "%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now - minutes * 60)
        )
        lines = [
            {
                "type": "chat",
                "version": 1,
                "id": chat_id,
                "title": title,
                "created": stamp,
                "updated": stamp,
                "provider": provider,
            },
            {"type": "user", "text": request},
            {"type": "agent", "text": reply},
        ]
        (folder / f"{chat_id}.jsonl").write_text(
            "".join(json.dumps(line) + "\n" for line in lines), encoding="utf-8"
        )


def touch_chat(project: Path, chat_id: str) -> None:
    """A saved chat got a new turn (at the editor): its updated stamp moves on."""
    path = project / ".joinery/chats" / f"{chat_id}.jsonl"
    lines = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
    lines[0]["updated"] = time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime())
    lines.append({"type": "user", "text": "And one more by the steps"})
    path.write_text(
        "".join(json.dumps(line) + "\n" for line in lines), encoding="utf-8"
    )


def creak(path: Path, seconds: float = 1.6, rate: int = 8000) -> None:
    """A stand-in creak: a wobbling tone that swells and fades (a waveform to draw)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    frames = bytearray()
    count = int(seconds * rate)
    for i in range(count):
        t = i / rate
        swell = math.sin(math.pi * i / count) ** 0.6 * (0.55 + 0.45 * math.sin(t * 9))
        value = int(
            28000 * swell * math.sin(2 * math.pi * (180 + 40 * math.sin(t * 13)) * t)
        )
        frames += struct.pack("<h", value)
    with wave.open(str(path), "wb") as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(rate)
        writer.writeframes(bytes(frames))


def _cube() -> tuple[bytes, dict[str, Any]]:
    """A unit cube that turns once in two seconds: the buffer and the glTF around it."""
    corners = [(x, y, z) for x in (-0.5, 0.5) for y in (-0.5, 0.5) for z in (-0.5, 0.5)]
    positions = b"".join(struct.pack("<3f", *corner) for corner in corners)
    faces = [
        (0, 1, 3, 0, 3, 2),
        (4, 6, 7, 4, 7, 5),
        (0, 4, 5, 0, 5, 1),
        (2, 3, 7, 2, 7, 6),
        (0, 2, 6, 0, 6, 4),
        (1, 5, 7, 1, 7, 3),
    ]
    indices = b"".join(struct.pack("<6H", *face) for face in faces)
    times = struct.pack("<3f", 0.0, 1.0, 2.0)
    turns = b"".join(
        struct.pack("<4f", 0.0, math.sin(a / 2), 0.0, math.cos(a / 2))
        for a in (0.0, math.pi, 2 * math.pi)
    )
    buffer = positions + indices + times + turns
    document = {
        "asset": {"version": "2.0", "generator": "joinery test harness"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": "Bench", "mesh": 0}],
        "meshes": [
            {
                "name": "Bench",
                "primitives": [
                    {"attributes": {"POSITION": 0}, "indices": 1, "material": 0}
                ],
            }
        ],
        "materials": [
            {
                "name": "Oak",
                "pbrMetallicRoughness": {
                    "baseColorFactor": [0.62, 0.45, 0.28, 1.0],
                    "metallicFactor": 0.0,
                    "roughnessFactor": 0.8,
                },
            }
        ],
        "animations": [
            {
                "name": "Turn",
                "samplers": [{"input": 2, "output": 3, "interpolation": "LINEAR"}],
                "channels": [{"sampler": 0, "target": {"node": 0, "path": "rotation"}}],
            }
        ],
        "accessors": [
            {
                "bufferView": 0,
                "componentType": 5126,
                "count": 8,
                "type": "VEC3",
                "min": [-0.5, -0.5, -0.5],
                "max": [0.5, 0.5, 0.5],
            },
            {"bufferView": 1, "componentType": 5123, "count": 36, "type": "SCALAR"},
            {
                "bufferView": 2,
                "componentType": 5126,
                "count": 3,
                "type": "SCALAR",
                "min": [0.0],
                "max": [2.0],
            },
            {"bufferView": 3, "componentType": 5126, "count": 3, "type": "VEC4"},
        ],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": 96, "target": 34962},
            {"buffer": 0, "byteOffset": 96, "byteLength": 72, "target": 34963},
            {"buffer": 0, "byteOffset": 168, "byteLength": 12},
            {"buffer": 0, "byteOffset": 180, "byteLength": 48},
        ],
        "buffers": [{"byteLength": len(buffer)}],
    }
    return buffer, document


def glb(path: Path) -> None:
    """A small animated model in one file (a stand-in export)."""
    buffer, document = _cube()
    text = json.dumps(document).encode()
    text += b" " * (-len(text) % 4)
    body = (
        struct.pack("<II", len(text), 0x4E4F534A)
        + text
        + struct.pack("<II", len(buffer), 0x004E4942)
        + buffer
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(struct.pack("<III", 0x46546C67, 2, 12 + len(body)) + body)


def gltf(path: Path) -> None:
    """The same model as a .gltf that names its buffer and a texture beside it."""
    buffer, document = _cube()
    document.pop("animations")
    document["buffers"] = [{"byteLength": len(buffer), "uri": path.stem + ".bin"}]
    document["images"] = [{"uri": "textures/" + path.stem + "_wood.png"}]
    document["textures"] = [{"source": 0}]
    document["materials"][0]["pbrMetallicRoughness"]["baseColorTexture"] = {"index": 0}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(document), encoding="utf-8")
    path.with_suffix(".bin").write_bytes(buffer)
    picture(path.parent / "textures" / (path.stem + "_wood.png"), (150, 110, 70), 64)


def _sha(path: Path) -> str:
    import hashlib

    return hashlib.sha256(path.read_bytes()).hexdigest()


def provenance(project: Path) -> None:
    """A lock with a tool-made model and a generative add-on's picture, and one kept
    change that touched both: what the asset viewer's details read."""
    entries = [
        {
            "path": "art/models/bench.blend",
            "origin": "tool-created",
            "tool": "blender",
            "recipe": "recipes/bench.toml",
        },
        {
            "path": "art/bricks.png",
            "origin": "custom-tool",
            "tool": "pixel-forge",
            "addon": "pixel-forge",
            "generative": True,
        },
    ]
    lines = []
    for entry in entries:
        lines.append("[[asset]]")
        entry["sha256"] = _sha(project / str(entry["path"]))
        for key, value in entry.items():
            shown = str(value).lower() if isinstance(value, bool) else json.dumps(value)
            lines.append(f"{key} = {shown}")
        lines.append("")
    (project / "joinery.lock").write_text("\n".join(lines), encoding="utf-8")
    folder = project / ".joinery/transactions/20261129-101500-bench"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "journal.json").write_text(
        json.dumps(
            {
                "version": 1,
                "id": folder.name,
                "state": "accepted",
                "summary": "A bench for the quay",
                "created": time.time() - 3 * 3600 - 300,
                "decided": time.time() - 3 * 3600,
                "changes": [
                    {"path": "art/models/bench.blend", "kind": "created"},
                    {"path": "art/models/bench.glb", "kind": "created"},
                ],
            }
        ),
        encoding="utf-8",
    )


def assets(project: Path) -> None:
    """What the project has made: a model with its export, render and textures, a
    model on its own with a buffer and a texture beside it, pictures and a sound."""
    now = time.time()
    (project / "project.godot").write_text("config_version=5\n", encoding="utf-8")
    made = [
        ("audio/gate_creak.wav", 30 * 60),
        ("art/models/bench.blend", 3 * 3600),
        ("art/models/bench.glb", 3 * 3600),
        ("art/models/bench_render.png", 3 * 3600),
        ("art/props/crate.gltf", 5 * 3600),
        ("art/props/crate.bin", 5 * 3600),
        ("art/props/textures/crate_wood.png", 5 * 3600),
        ("art/hedge.png", 26 * 3600),
        ("art/bricks.png", 4 * 86400),
        ("art/lamp_post.blend", 9 * 86400),
    ]
    picture(project / "art/hedge.png", (60, 110, 60), 128)
    picture(project / "art/bricks.png", (150, 70, 50), 128)
    picture(project / "art/models/bench_render.png", (120, 92, 64), 160)
    (project / "art/models/bench.blend").write_bytes(b"BLENDER-v300")
    (project / "art/lamp_post.blend").write_bytes(b"BLENDER-v300")
    glb(project / "art/models/bench.glb")
    gltf(project / "art/props/crate.gltf")
    (project / "recipes").mkdir(exist_ok=True)
    (project / "recipes/bench.py").write_text("# bench\n")
    (project / "recipes/bench.toml").write_text(
        'tool = "blender"\nscript = "recipes/bench.py"\n'
        'outputs = ["art/models/bench.blend", "art/models/bench.glb", '
        '"art/models/bench_render.png"]\n'
        'renders = ["art/models/bench_render.png"]\n'
    )
    creak(project / "audio/gate_creak.wav")
    provenance(project)
    for rel, ago in made:
        os.utime(project / rel, (now - ago, now - ago))


BESIDE_REPLY = "Spaced them evenly and kept the one by the gate."
REPLY = "Darkened the top row to match the palette, and re-rendered the before and after so you can compare."


class Harness:
    def __init__(self, work: Path | None = None) -> None:
        self.work = work or Path(tempfile.mkdtemp(prefix="joinery-remote-ui-"))
        self.home = self.work / "home"
        self.project = self.work / "Harbour"
        self.home.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.project.mkdir(exist_ok=True)
        assets(self.project)
        saved_chats(self.project)
        # A second project no host has open: listed (it was served here before), read
        # from its folder, and removable from the list.
        self.other = self.work / "Lighthouse"
        self.other.mkdir(exist_ok=True)
        (self.other / "project.godot").write_text("config_version=5\n")
        write_chat(
            self.other,
            "20261120-100000-0f0f0f",
            "A lamp for the lighthouse",
            "codex",
            [("Model the lamp housing", "Modelled the housing in Blender.")],
            minutes=60 * 24 * 11,
        )
        remember(self.other, "codex", self.home)
        self.chat_id = MAIN
        self.made = 0
        #: The main turn's reply waits at its last word until released ("hold").
        self.held = False
        self.beside: dict[str, asyncio.Task[None]] = {}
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
        #: What art_review answers (a case may give the look open sections).
        self.look: dict[str, Any] = dict(LOOK)
        self.loop = asyncio.new_event_loop()
        self.channel: RemoteChannel | None = None
        self._host_task: asyncio.Task[None] | None = None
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
            replies={
                "art_review": lambda: dict(self.look),
                "origin_review": lambda: dict(ORIGINS),
            },
        )
        await self.channel.start()
        for event in session(self.project):
            self.channel.publish(event)
        self._host_task = self.loop.create_task(self._host())
        await self._start_web()

    async def _close_channel(self) -> None:
        # The scripted host waits on the channel: settle it before the loop stops,
        # or the loop is torn down with the task still pending.
        if self._host_task is not None:
            self._host_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._host_task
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
            elif kind == "art_approval":
                # The user's Approve from the phone: the look as shown, by its hash.
                channel.publish(
                    {
                        "kind": "art_approved",
                        "sha256": action["sha256"],
                        "from": origin.device_name,
                    }
                )
            elif kind == "origin_record":
                channel.publish(
                    {
                        "kind": "origin_recorded",
                        "recorded": len(action["paths"]),
                        "paths": action["paths"],
                        "left": ORIGINS["count"] - len(action["paths"]),
                        "from": origin.device_name,
                    }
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
                wanted = action.get("chat_id")
                if wanted == "":
                    # New chat: the host opens a fresh one (and saves it) first.
                    self.chat_id = self._new_chat(action["text"])
                    channel.publish(
                        {
                            "kind": "chat",
                            "chat_id": self.chat_id,
                            "mode": "fresh",
                            "message": "Started a new chat.",
                        }
                    )
                elif wanted and wanted != self.chat_id:
                    # Another saved chat: the main turn moves to it.
                    self.chat_id = wanted
                    channel.publish(
                        {"kind": "chat", "chat_id": wanted, "mode": "resumed"}
                    )
                self.streaming = asyncio.create_task(self._reply(action["text"]))
            elif kind == "chat_task":
                # A message for another chat while the main turn works: beside it.
                chat = action.get("chat_id") or self._new_chat(action["text"])
                task_id = f"t{len(self.actions)}"
                self.beside[task_id] = asyncio.create_task(
                    self._beside(task_id, chat, action)
                )
            elif kind == "cancel" and action.get("task_id"):
                running = self.beside.get(action["task_id"])
                if running is not None and not running.done():
                    running.cancel()
                channel.publish(
                    {
                        "kind": "task",
                        "task_id": action["task_id"],
                        "origin": "chat",
                        "state": "stopped",
                    }
                )
            elif kind == "cancel":
                if self.streaming is not None and not self.streaming.done():
                    self.streaming.cancel()
                channel.publish(
                    {"kind": "message", "level": "info", "text": "Stopped."}
                )
                channel.publish({"kind": "done", "ok": False})
            origin.done(True, "")

    def _new_chat(self, text: str) -> str:
        self.made += 1
        chat_id = f"20261201-0915{self.made:02d}-abcdef"
        write_chat(self.project, chat_id, text[:40], "claude", [(text, "")])
        return chat_id

    async def _beside(self, task_id: str, chat: str, action: dict[str, Any]) -> None:
        assert self.channel is not None
        channel = self.channel
        tag = {"task_id": task_id, "chat_id": chat}
        task = {
            "kind": "task",
            "origin": "chat",
            "title": action["text"][:40],
            "request": action["text"],
            "ref": action.get("ref", ""),
            **tag,
        }
        channel.publish({**task, "state": "working"})
        words = BESIDE_REPLY.split(" ")
        for index, word in enumerate(words):
            channel.publish(
                {
                    "kind": "message_delta",
                    "text": (" " if index else "") + word,
                    "new_message": index == 0,
                    **tag,
                }
            )
            await asyncio.sleep(0.2)
        channel.publish({"kind": "done", "ok": True, **tag})
        channel.publish({**task, "state": "done"})

    async def _reply(self, text: str) -> None:
        assert self.channel is not None
        channel = self.channel
        channel.publish({"kind": "request", "chat_id": self.chat_id, "text": text})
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
            await asyncio.sleep(0.4)
        while self.held:
            await asyncio.sleep(0.05)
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
        if op == "look":
            self.look = {**LOOK, **asked.get("look", {})}
            return True
        if op == "idle":
            # The scripted host's reply, if one is still streaming, has ended.
            for _ in range(300):
                if self.streaming is None or self.streaming.done():
                    return True
                time.sleep(0.05)
            return False
        if op in {"hold", "release"}:
            self.held = op == "hold"
            return True
        if op == "other_exists":
            return (self.other / "project.godot").is_file() and any(
                (self.other / ".joinery/chats").iterdir()
            )
        if op == "touch_chat":
            touch_chat(self.project, asked["chat_id"])
            return True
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


#: The look as the scripted host's art_review answers it: a change edits it.
LOOK: dict[str, Any] = {
    "kind": "art_review",
    "text": "# Look\n\nSun-bleached suburban yard.\n\n## Palette\n\n| Grass | #6E9F3A |\n| Brick | #B5523B |\n",
    "sha256": "a" * 64,
    "approved": False,
    "source": "change",
    "reason": "change",
    "transaction_id": "tx-look",
    "summary": "Bible rows for the newart sheets",
    "keep": True,
    "approved_by": "ninjacornix",
    "diff": {
        "known": True,
        "added": 2,
        "removed": 1,
        "lines": [
            [" ", "## Palette"],
            ["-", "| Grass | #5E8F2A |"],
            ["+", "| Grass | #6E9F3A |"],
            ["+", "| Brick | #B5523B |"],
            ["@", ""],
            [" ", "## Shapes"],
        ],
        "cut": False,
    },
    "gaps": [],
}
#: The files with no recorded origin, as origin_review answers.
ORIGINS: dict[str, Any] = {
    "kind": "origin_review",
    "files": [
        {
            "path": f"art/newart/Gemini_Generated_Image_{i}.jpg",
            "bytes": 1000,
            "folder": "art/newart",
        }
        for i in range(1, 4)
    ]
    + [
        {
            "path": "art/reference/extracted/fold/crow.png",
            "bytes": 500,
            "folder": "art/reference/extracted/fold",
        }
    ],
    "count": 4,
    "cut": False,
    "sha256": "c" * 64,
}


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return int(probe.getsockname()[1])


def _listening(port: int) -> bool:
    with socket.socket() as probe:
        probe.settimeout(0.2)
        return probe.connect_ex(("127.0.0.1", port)) == 0
