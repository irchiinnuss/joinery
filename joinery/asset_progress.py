"""Live previews while a creative tool makes an asset (ADR 0096).

While Journeyman models in Blender or paints in Krita, the chat shows the asset
being made: small renders of the real document, taken by the tool itself between
the steps, stream to the sidebar's work trail as ``asset_progress`` events. Nothing
here generates a picture; every frame is the owning tool's own render of its own
document (Rule Zero).

The path of one frame:

1. The recipe script carries one binding line and two calls (:data:`BINDING`,
   :data:`START_CALL`, :data:`END_CALL`). On replay (``joinery rebuild``) the
   binding is a no-op, so a recipe renders nothing and stays what it was.
2. A live run executes a wrapper (:func:`wrapper`) instead of the recipe itself:
   it installs ``joinery_snapshot`` and a line tracer, then runs the recipe with
   the wrapper's own globals (so the recipe's fail-on-error hook still exits 1).
   The tool renders a small Workbench view (Blender) or a thumbnail (Krita) into
   ``.joinery/progress/<run>/`` in the stage, which the transaction never
   inventories, and appends a line to ``frames.jsonl``: at the start, after
   every timed gap in a long script (labelled by the nearest ``# comment``), and
   at the end. Material Maker's frames are its own exports as they land.
3. The tool server's :class:`Live` watches that folder and reports each whole
   frame as an MCP progress notification (``joinery.mcp_runtime`` passes a
   progress callback for staged first-party calls).
4. The gateway's :class:`Relay` moves the frame out of the stage into a session
   folder (deleted when the gateway closes; never committed, never in
   ``joinery.lock``), throttles to at most two a second keeping only the newest,
   and emits the event. It keeps each change's frames so the review can replay
   "how it was made".
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import math
import shutil
import tempfile
import time
import uuid
from collections.abc import Awaitable, Callable, Iterator
from contextvars import ContextVar
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Self

from joinery.png_ok import png_ok

#: Where a live run writes its frames in the stage (``.joinery`` is never inventoried).
PROGRESS_DIR = ".joinery/progress"
#: Seconds between frames that reach the sidebar: at most two a second.
INTERVAL = 0.5
#: Seconds between timed snapshots inside one long script (the tool's own pace).
AUTO_GAP = 2.0
#: Seconds the tool waits at least between any two of its snapshots.
MIN_GAP = 0.4
#: Side of a frame in pixels.
SIZE = 384
#: Seconds between looks at the frame folder.
POLL = 0.2
#: Frames one call keeps for the session (the newest always shows).
MAX_FRAMES = 48
#: Tools whose live runs take snapshots, by the renderer the wrapper installs.
RENDERERS = ("blender", "krita")
#: The event's kind.
KIND = "asset_progress"
#: Apps by tool id, as the user knows them.
APPS = {"blender": "Blender", "krita": "Krita", "material-maker": "Material Maker"}

#: The recipe's binding: the live wrapper's snapshot, or nothing on replay.
BINDING = (
    "joinery_snapshot = getattr(__import__('builtins'), 'joinery_snapshot', "
    "lambda label='', phase='': None)"
)
#: Said before the operation's own code runs (the "before" frame).
START_CALL = "joinery_snapshot('', 'start')"
#: Said once the operation's own code has run.
END_CALL = "joinery_snapshot('', 'end')"

Report = Callable[[float, float | None, str | None], Awaitable[None]]
_reporter: ContextVar[Report | None] = ContextVar(
    "joinery_asset_progress", default=None
)


@contextlib.contextmanager
def reporting(report: Report | None) -> Iterator[None]:
    """Frames taken while the block runs go to ``report`` (an MCP progress report)."""
    token = _reporter.set(report)
    try:
        yield
    finally:
        _reporter.reset(token)


def active() -> bool:
    """Whether a frame taken now has somewhere to go."""
    return _reporter.get() is not None


# The live wrapper's common part, run inside the tool before the recipe. Names
# start with _jl_ so they never meet the recipe's own (it shares these globals).
HOOK = r'''
import builtins as _jl_builtins, json as _jl_json, linecache as _jl_lines
import os as _jl_os, sys as _jl_sys, time as _jl_time


class _JoineryLive:
    """Snapshots of the document while the recipe runs (joinery.asset_progress)."""

    def __init__(self, settings, render):
        self.folder = settings['folder']
        self.labels = list(settings.get('labels') or [])
        self.gap = float(settings['gap'])
        self.min_gap = float(settings['min_gap'])
        self.size = int(settings['size'])
        self.scripts = settings.get('scripts', '/work/recipes/')
        self.render = render
        self.index = 0
        self.last = 0.0
        self.cost = 0.0
        self.busy = False
        self.on = False
        self.first = 0
        self.prev = 0
        self.ends = 0
        _jl_os.makedirs(self.folder, exist_ok=True)

    def label(self):
        if not self.labels:
            return ''
        return self.labels[min(self.ends, len(self.labels) - 1)]

    def snapshot(self, label='', phase=''):
        if phase == 'start':
            self.on = True
            self.first = self.prev = _jl_sys._getframe(1).f_lineno
            self.shoot(label or 'Opening the document', True)
        elif phase == 'end':
            self.on = False
            caller = _jl_sys._getframe(1)
            last = self.comment(caller.f_code, caller.f_lineno)
            self.shoot(label or self.label() or last or 'Done', True)
            self.ends += 1
        else:
            self.shoot(label or self.label(), False)

    def shoot(self, label, force):
        now = _jl_time.monotonic()
        if self.busy or (not force and now - self.last < self.min_gap):
            return
        self.busy = True
        try:
            name = '%04d.png' % self.index
            part = _jl_os.path.join(self.folder, '%04d.part.png' % self.index)
            if self.render(part, self.size) and _jl_os.path.isfile(part):
                _jl_os.replace(part, _jl_os.path.join(self.folder, name))
                took = round(_jl_time.monotonic() - now, 3)
                row = {'index': self.index, 'step': label, 'image': name, 'seconds': took}
                with open(_jl_os.path.join(self.folder, 'frames.jsonl'), 'a') as out:
                    out.write(_jl_json.dumps(row) + '\n')
                self.index += 1
        except Exception as error:
            print('JOINERY_PROGRESS_SKIPPED: %s' % error)
        finally:
            self.busy = False
            # The first render also starts the renderer (seconds in software GL);
            # only later ones say what a frame costs.
            if self.index > 1:
                self.cost = _jl_time.monotonic() - now
            self.last = _jl_time.monotonic()

    def comment(self, code, line):
        """The nearest '# comment' above [line] in the operation's own code."""
        for number in range(line - 1, max(self.first, line - 40), -1):
            text = _jl_lines.getline(code.co_filename, number).strip()
            if text.startswith('#'):
                return text.lstrip('#').strip()[:96]
        return ''

    def trace(self, frame, event, arg):
        code = frame.f_code
        if code.co_name != '<module>' or not code.co_filename.startswith(self.scripts):
            return None
        return self.line

    def line(self, frame, event, arg):
        if event != 'line' or not self.on or self.busy:
            return self.line
        code, number = frame.f_code, frame.f_lineno
        # A slow render (software GL) spaces the snapshots out, so the tool's own
        # work keeps most of the time.
        wait = max(self.gap, self.cost * 1.5)
        if _jl_time.monotonic() - self.last >= wait:
            text = _jl_lines.getline(code.co_filename, number).lstrip()
            if not text.startswith('joinery_snapshot('):
                # What is done so far: the section the last line ran in.
                self.shoot(self.comment(code, self.prev or number) or self.label(), False)
        self.prev = number
        return self.line
'''

# Blender: a Workbench render of every visible object from a fixed three-quarter
# camera, in a scene of its own that is removed again, so the document the recipe
# saves never holds a trace of it. In Edit Mode it waits for the next chance.
BLENDER_RENDER = r"""
def _jl_render(path, size):
    import bpy
    from mathutils import Vector
    if bpy.context.mode != 'OBJECT':
        return False
    scene = bpy.context.scene
    kinds = {'MESH', 'CURVE', 'SURFACE', 'META', 'FONT'}
    shown = [o for o in scene.objects if o.type in kinds and o.visible_get() and not o.hide_render]
    points = [o.matrix_world @ Vector(c) for o in shown for c in o.bound_box]
    if not points:
        return False
    low = Vector([min(v[i] for v in points) for i in range(3)])
    high = Vector([max(v[i] for v in points) for i in range(3)])
    center = (low + high) / 2
    extent = max((high - low).length, 0.1)
    images = set(bpy.data.images.keys())
    temp = bpy.data.scenes.new('JoineryLivePreview')
    lens = bpy.data.cameras.new('JoineryLiveCamera')
    camera = bpy.data.objects.new('JoineryLiveCamera', lens)
    try:
        for obj in shown:
            temp.collection.objects.link(obj)
        temp.collection.objects.link(camera)
        camera.location = center + Vector((1, -1.5, 1)) * extent
        camera.rotation_euler = (center - camera.location).to_track_quat('-Z', 'Y').to_euler()
        lens.type = 'ORTHO'
        lens.ortho_scale = extent * 1.2
        temp.camera = camera
        temp.render.engine = 'BLENDER_WORKBENCH'
        temp.display.shading.light = 'STUDIO'
        temp.display.shading.color_type = 'MATERIAL'
        temp.render.film_transparent = True
        temp.render.resolution_x = size
        temp.render.resolution_y = size
        temp.render.resolution_percentage = 100
        temp.render.image_settings.file_format = 'PNG'
        temp.render.image_settings.color_mode = 'RGBA'
        temp.render.filepath = path
        bpy.ops.render.render(write_still=True, scene=temp.name)
    finally:
        bpy.data.objects.remove(camera)
        bpy.data.cameras.remove(lens)
        bpy.data.scenes.remove(temp)
        for name in set(bpy.data.images.keys()) - images:
            bpy.data.images.remove(bpy.data.images[name])
    return True
"""

# Krita: the newest open document's own thumbnail, as its projection stands.
KRITA_RENDER = r"""
def _jl_render(path, size):
    from krita import Krita
    documents = Krita.instance().documents()
    if not documents:
        return False
    document = documents[-1]
    document.waitForDone()
    document.refreshProjection()
    picture = document.thumbnail(size, size)
    return (not picture.isNull()) and picture.save(path, 'PNG')
"""

_RENDER = {"blender": BLENDER_RENDER, "krita": KRITA_RENDER}


def wrapper(
    tool: str, script: str, settings: dict[str, Any], renderer: str = ""
) -> str:
    """The live run's script: the snapshot hook, then the recipe ``script`` (a project
    path) run with these very globals; the hook is gone again afterwards.
    ``renderer`` replaces the tool's own ``_jl_render`` (tests)."""
    return (
        HOOK
        + (renderer or _RENDER[tool])
        + f"""
_jl_live = _JoineryLive({settings!r}, _jl_render)
_jl_builtins.joinery_snapshot = _jl_live.snapshot
__file__ = _jl_os.path.abspath({script!r})
_jl_sys.settrace(_jl_live.trace)
try:
    exec(compile(open(__file__, encoding='utf-8').read(), __file__, 'exec'), globals())
finally:
    _jl_sys.settrace(None)
    if getattr(_jl_builtins, 'joinery_snapshot', None) == _jl_live.snapshot:
        del _jl_builtins.joinery_snapshot
"""
    )


@dataclass
class Live:
    """One live run of a tool on a document in the stage ``project``.

    ``argv`` swaps the recipe for the wrapper when a frame has somewhere to go;
    ``async with`` watches the frame folder meanwhile and reports each whole frame.
    ``watch`` (Material Maker) reports the app's own exports there as they land.
    """

    project: Path
    tool: str
    source: str
    outputs: tuple[str, ...] = ()
    labels: tuple[str, ...] = ()
    watch: str = ""
    run: str = field(default_factory=lambda: uuid.uuid4().hex[:12])
    _sent: int = 0
    _offset: int = 0
    _seen: dict[str, float] = field(default_factory=dict)
    _started: float = 0.0
    _report: Report | None = None
    _task: asyncio.Task[None] | None = None

    @property
    def folder(self) -> Path:
        return self.project / PROGRESS_DIR / self.run

    def argv(self, argv: list[str], script: str) -> list[str]:
        """``argv`` with the recipe ``script`` swapped for the live wrapper."""
        if self.tool not in RENDERERS or not active() or script not in argv:
            return argv
        self.folder.mkdir(parents=True, exist_ok=True)
        settings = {
            "folder": f"/work/{PROGRESS_DIR}/{self.run}",
            "labels": list(self.labels),
            "gap": AUTO_GAP,
            "min_gap": MIN_GAP,
            "size": SIZE,
            "scripts": "/work/recipes/",
        }
        runner = self.folder / "run.py"
        runner.write_text(wrapper(self.tool, script, settings), encoding="utf-8")
        relative = runner.relative_to(self.project).as_posix()
        return [relative if part == script else part for part in argv]

    async def __aenter__(self) -> Self:
        self._report = _reporter.get()
        self._started = time.time()
        if self._report is not None and self.watch:
            # What the folder already holds is not this run's.
            for path in self._exports():
                self._seen[path.as_posix()] = path.stat().st_mtime
        if self._report is not None:
            self._task = asyncio.create_task(self._poll())
        return self

    async def __aexit__(self, *exc: object) -> None:
        if self._task is not None:
            self._task.cancel()
            await asyncio.gather(self._task, return_exceptions=True)
            with contextlib.suppress(Exception):
                await self.check()
        (self.folder / "run.py").unlink(missing_ok=True)

    async def _poll(self) -> None:
        while True:
            await asyncio.sleep(POLL)
            with contextlib.suppress(Exception):
                await self.check()

    async def check(self) -> None:
        """Report every frame that landed since the last look."""
        if self._report is None:
            return
        for frame in [*self._new_frames(), *self._new_exports()]:
            await self._report(float(self._sent + 1), None, json.dumps(frame))
            self._sent += 1

    def _payload(self, index: int, step: str, image: Path) -> dict[str, Any]:
        return {
            "kind": KIND,
            "tool": self.tool,
            "source": self.source,
            "outputs": list(self.outputs),
            "step": step,
            "index": index,
            "image": image.relative_to(self.project).as_posix(),
        }

    def _new_frames(self) -> list[dict[str, Any]]:
        listing = self.folder / "frames.jsonl"
        if not listing.is_file():
            return []
        data = listing.read_bytes()
        found: list[dict[str, Any]] = []
        while True:
            end = data.find(b"\n", self._offset)
            if end < 0:
                return found
            line = data[self._offset : end]
            self._offset = end + 1
            try:
                row = json.loads(line)
            except ValueError:
                continue
            image = self.folder / str(row.get("image", ""))
            if image.parent == self.folder and png_ok(image):
                found.append(
                    self._payload(
                        int(row.get("index", 0)), str(row.get("step", "")), image
                    )
                )

    def _exports(self) -> list[Path]:
        folder = self.project / self.watch
        return sorted(folder.glob("*.png")) if folder.is_dir() else []

    def _new_exports(self) -> list[dict[str, Any]]:
        if not self.watch:
            return []
        found: list[dict[str, Any]] = []
        for path in self._exports():
            stamp = path.stat().st_mtime
            if self._seen.get(path.as_posix()) == stamp or not png_ok(path):
                continue
            self._seen[path.as_posix()] = stamp
            self.folder.mkdir(parents=True, exist_ok=True)
            index = self._sent + len(found)
            copy = self.folder / f"{index:04d}.png"
            shutil.copyfile(path, copy)
            frame = self._payload(index, f"Exported {path.stem}", copy)
            # The review shows each texture as its own item: the frame is that one's.
            frame["outputs"] = [path.relative_to(self.project).as_posix()]
            found.append(frame)
        return found


class Throttle:
    """At most one item per ``interval`` seconds; a newer item replaces a waiting one.

    ``offer`` returns the item to send now, or None while it waits; an item that a
    newer one replaced, or that waited past the next send, goes to ``dropped``.
    ``flush`` hands over the waiting item (the newest) when the run ends.
    """

    def __init__(self, interval: float = INTERVAL) -> None:
        self.interval = interval
        self.last = -math.inf
        self.pending: Any = None
        self.dropped: list[Any] = []

    def offer(self, item: Any, now: float) -> Any:
        if self.pending is not None:
            self.dropped.append(self.pending)
            self.pending = None
        if now - self.last >= self.interval:
            self.last = now
            return item
        self.pending = item
        return None

    def flush(self) -> Any:
        item, self.pending = self.pending, None
        return item


def event(
    frame: dict[str, Any], image: str, call: str, transaction_id: str = ""
) -> dict[str, Any]:
    """The sidebar's ``asset_progress`` event for one frame (bridge.protocol.AssetProgress)."""
    tool = str(frame.get("tool", ""))
    return {
        "kind": KIND,
        "call": call,
        "tool": tool,
        "app": APPS.get(tool, tool.replace("-", " ").title()),
        "step": str(frame.get("step", "")),
        "index": int(frame.get("index", 0)),
        "image": image,
        "source": str(frame.get("source", "")),
        "transaction_id": transaction_id,
    }


class Relay:
    """The gateway's side: frames out of the stage into the session, throttled.

    ``offer`` takes one progress message of a staged tool call and returns the
    events to emit now; ``finish`` the newest frame still waiting when the call
    ends. ``frames`` lists what a change kept, for the review's replay.
    """

    def __init__(
        self,
        interval: float = INTERVAL,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.interval = interval
        self.clock = clock
        self._folder: Path | None = None
        self._calls: dict[str, Throttle] = {}
        self._kept: dict[str, list[dict[str, Any]]] = {}
        self._count: dict[str, int] = {}

    @property
    def folder(self) -> Path:
        if self._folder is None:
            self._folder = Path(tempfile.mkdtemp(prefix="joinery-frames-"))
        return self._folder

    def offer(
        self, message: str | None, stage: Path, call: str, transaction_id: str = ""
    ) -> list[dict[str, Any]]:
        try:
            frame = json.loads(message or "")
        except ValueError:
            return []
        if not isinstance(frame, dict) or frame.get("kind") != KIND:
            return []
        relative = str(frame.get("image", ""))
        root = (stage / PROGRESS_DIR).resolve()
        image = (stage / relative).resolve()
        if not image.is_relative_to(root) or not png_ok(image):
            return []
        index = self._count.get(call, 0)
        self._count[call] = index + 1
        kept = self.folder / f"{call}-{index:04d}.png"
        shutil.move(image, kept)
        outputs = [str(o) for o in frame.get("outputs", []) if isinstance(o, str)]
        throttle = self._calls.setdefault(call, Throttle(self.interval))
        sent = throttle.offer(
            (event(frame, str(kept), call, transaction_id), outputs), self.clock()
        )
        for dropped, _outputs in throttle.dropped:
            Path(dropped["image"]).unlink(missing_ok=True)
        throttle.dropped.clear()
        return [self._keep(*sent)] if sent is not None else []

    def finish(self, call: str) -> list[dict[str, Any]]:
        throttle = self._calls.pop(call, None)
        self._count.pop(call, None)
        last = throttle.flush() if throttle is not None else None
        return [self._keep(*last)] if last is not None else []

    def frames(self, transaction_id: str) -> list[dict[str, Any]]:
        """The frames a change kept, oldest first, each with its ``outputs``."""
        return list(self._kept.get(transaction_id, []))

    def attach(
        self, transaction_id: str, media: list[dict[str, Any]]
    ) -> list[dict[str, Any]]:
        """``media`` with each item's ``made`` frames set in place (the renders
        fill these same items later): those of the calls whose source or outputs
        are the item's path."""
        frames = self.frames(transaction_id)
        for item in media if frames else []:
            path = str(item.get("path", ""))
            made = [
                {"image": f["image"], "step": f["step"], "tool": f["tool"]}
                for f in frames
                if path and (path == f.get("source") or path in f.get("outputs", []))
            ]
            if made:
                item["made"] = made
        return media

    def _keep(self, sent: dict[str, Any], outputs: list[str]) -> dict[str, Any]:
        kept = self._kept.setdefault(str(sent.get("transaction_id", "")), [])
        kept.append({**sent, "outputs": outputs})
        if len(kept) > MAX_FRAMES:
            # The first and the newest stay; the oldest in between goes.
            gone = kept.pop(1)
            Path(gone["image"]).unlink(missing_ok=True)
        return sent

    def close(self) -> None:
        if self._folder is not None:
            shutil.rmtree(self._folder, ignore_errors=True)
            self._folder = None
        self._kept.clear()
        self._calls.clear()
