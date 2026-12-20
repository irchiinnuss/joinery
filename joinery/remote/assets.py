"""A project's assets for a paired device: read-only, by key, never by path (ADR 0093).

The list is the workspace index the desktop app shows (:func:`joinery.workspace.index`),
cut down to what a phone needs: one item per source asset with its parts folded under
it, newest first. A picture or sound is served only by the item's opaque ``key`` and
only from files the index itself names for that item (the file, its recipe's renders,
its parts, or the copy a waiting change keeps), inside the project, through no link,
and only as an image or audio file. A device never sends a path.

A model is served the same way (``…/assets/<key>/model/<name>``): the item's own
``.glb`` or ``.gltf``, and for a ``.gltf`` only the buffers and pictures that file itself
names, beside or under it. The name in the URL is looked up in that closed set; it is
never joined to a folder as sent.
"""

from __future__ import annotations

import array
import hashlib
import json
import os
import sys
import time
import tomllib
import wave
from pathlib import Path, PurePosixPath
from typing import Any
from urllib.parse import unquote

from joinery.remote.media import MEDIA_TYPES

#: The newest items a device is sent.
LIMIT = 300
#: Pictures and sounds a device may be shown from an asset.
PICTURES = frozenset({".png", ".jpg", ".jpeg", ".webp"})
SOUNDS = frozenset({".wav", ".ogg"})
#: Models a device may turn around, and what a ``.gltf`` may name beside itself.
MODELS = frozenset({".glb", ".gltf"})
MODEL_TYPES = {
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".bin": "application/octet-stream",
    ".ktx2": "image/ktx2",
}
MODEL_RESOURCES = frozenset({".bin", ".ktx2"}) | PICTURES
#: Longest ``.gltf`` read to learn what it names (bytes), and how many names.
GLTF_LIMIT = 32 * 1024 * 1024
GLTF_NAMES = 512
#: Changes listed for one asset.
TOUCHED = 12
#: Bars in a sound's waveform.
PEAKS = 48
#: Longest WAV read for a waveform (bytes).
WAVE_LIMIT = 64 * 1024 * 1024
#: What an item is, by its file type first, then by the index's own word.
KINDS = {
    "model": {".blend", ".glb", ".gltf", ".fbx", ".obj", ".dae", ".vox"},
    "material": {".ptex", ".mmg", ".tres"},
    "scene": {".tscn", ".scn"},
    "sound": {".wav", ".ogg", ".mp3", ".flac", ".aiff", ".aif", ".mid", ".midi"}
    | {".scd", ".sc", ".fxp"},
    "image": {".png", ".jpg", ".jpeg", ".webp", ".kra", ".ora", ".psd", ".svg"}
    | {".aseprite", ".ase", ".tga", ".exr", ".bmp", ".gif"},
}
ORIGINS = {
    "tool-created": "Made with a tool here",
    "human-import": "Your import",
    "custom-tool": "Made with your own tool",
}
NOT_FOUND = "No such asset."


def key_of(path: str) -> str:
    """The opaque name a device uses for the asset at ``path``."""
    return hashlib.sha256(path.encode()).hexdigest()[:20]


def kind_of(path: str, said: str = "") -> str:
    suffix = PurePosixPath(path).suffix.lower()
    for kind, suffixes in KINDS.items():
        if suffix in suffixes:
            return kind
    return said if said in KINDS else "other"


def confined(project: Path, relative: str) -> Path:
    """``relative`` as a file inside ``project``, reached through no link; ValueError
    otherwise. Absolute paths, ``..`` and anything outside are refused outright."""
    pure = PurePosixPath(relative)
    if not relative or pure.is_absolute() or "\\" in relative or "\0" in relative:
        raise ValueError(NOT_FOUND)
    if any(part in {"", ".", ".."} for part in pure.parts):
        raise ValueError(NOT_FOUND)
    step = project
    for part in pure.parts:
        step = step / part
        if step.is_symlink():
            raise ValueError(NOT_FOUND)
    if not step.is_file():
        raise ValueError(NOT_FOUND)
    return step


def _candidates(asset: dict[str, Any], parts: list[dict[str, Any]]) -> list[str]:
    """Files that may stand for ``asset``, best first: itself (or the copy a waiting
    change keeps), its renders, then its parts."""
    found = [str(asset.get("path", ""))]
    if asset.get("staged"):
        found.append(str(asset["staged"]))
    found += [str(p) for p in asset.get("previews") or []]
    for part in parts:
        found.append(str(part.get("path", "")))
        if part.get("staged"):
            found.append(str(part["staged"]))
    return [path for path in dict.fromkeys(found) if path]


def _first(project: Path, paths: list[str], suffixes: frozenset[str]) -> str:
    for path in paths:
        if PurePosixPath(path).suffix.lower() not in suffixes:
            continue
        try:
            confined(project, path)
        except ValueError:
            continue
        return path
    return ""


def _changed(project: Path, paths: list[str]) -> float:
    newest = 0.0
    for path in paths:
        try:
            newest = max(newest, confined(project, path).stat().st_mtime)
        except (ValueError, OSError):
            continue
    return newest


def _with_gltf_parts(project: Path, raw: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """``raw`` with each ``.gltf``'s own buffers and pictures folded under it as parts
    (they are that model's files, not assets of their own), unless a recipe already
    folded them somewhere."""
    by_path = {str(a.get("path", "")): dict(a) for a in raw}
    for path, asset in by_path.items():
        own = PurePosixPath(path)
        if own.suffix.lower() != ".gltf" or asset.get("part_of"):
            continue
        try:
            names = _gltf_names(confined(project, path))
        except (ValueError, OSError):
            continue
        parts = [str(p) for p in asset.get("parts") or []]
        for name in sorted(names):
            named = PurePosixPath(unquote(name))
            if any(part in {"", ".", ".."} for part in named.parts):
                continue
            other = by_path.get(str(own.parent / named))
            if other is None or other is asset or other.get("part_of"):
                continue
            if other.get("parts"):
                continue
            other["part_of"] = path
            if str(other["path"]) not in parts:
                parts.append(str(other["path"]))
        asset["parts"] = parts
    return list(by_path.values())


def listing(project: Path, index: dict[str, Any]) -> list[dict[str, Any]]:
    """The index's assets as a device's items, newest first, the parts folded under a
    source after the top-level ones (``part_of`` set; never listed, found by key). Each
    keeps (privately, under ``_picture``, ``_sound`` and ``_model``) the one file it may
    be shown by."""
    tools = {
        str(tool.get("id", "")): str(tool.get("name", ""))
        for tool in index.get("tools") or []
    }
    raw = [a for a in index.get("assets") or [] if isinstance(a, dict)]
    raw = _with_gltf_parts(project, raw)
    by_path = {str(a.get("path", "")): a for a in raw}
    items: list[dict[str, Any]] = []
    for asset in raw:
        path = str(asset.get("path", ""))
        parts = [by_path[p] for p in asset.get("parts") or [] if p in by_path]
        paths = _candidates(asset, parts)
        tool = str(asset.get("tool", "") or "")
        model = _first(project, paths, MODELS)
        items.append(
            {
                "key": key_of(path),
                "path": path,
                "name": PurePosixPath(path).name,
                "folder": str(PurePosixPath(path).parent),
                "kind": kind_of(path, str(asset.get("kind", ""))),
                "tool": tools.get(tool, tool),
                "origin": ORIGINS.get(str(asset.get("origin", "")), ""),
                "origin_id": str(asset.get("origin", "") or "unrecorded"),
                "recorded": str(asset.get("origin", "")) in ORIGINS,
                "pending": bool(asset.get("pending")),
                "part_of": str(asset.get("part_of", "") or ""),
                "recipe": str(asset.get("recipe", "") or ""),
                "sources": [str(source) for source in asset.get("sources") or []][:8],
                "integrity": str(asset.get("integrity", "") or ""),
                "parts": [
                    {
                        "key": key_of(str(p.get("path", ""))),
                        "name": PurePosixPath(str(p.get("path", ""))).name,
                        "kind": kind_of(str(p.get("path", "")), str(p.get("kind", ""))),
                    }
                    for p in parts
                ],
                "changed": _changed(project, paths),
                "_picture": _first(project, paths, PICTURES),
                "_sound": _first(project, paths, SOUNDS),
                "_model": model,
            }
        )
    items.sort(
        key=lambda item: (bool(item["part_of"]), -float(item["changed"]), item["path"])
    )
    top = [item for item in items if not item["part_of"]][:LIMIT]
    return top + [item for item in items if item["part_of"]]


def public(item: dict[str, Any]) -> dict[str, Any]:
    """An item as a device sees it: whether it has a picture or a sound, not where."""
    shown = {k: v for k, v in item.items() if not k.startswith("_")}
    shown["picture"] = bool(item.get("_picture"))
    shown["sound"] = bool(item.get("_sound"))
    # The model's own file name: the last part of the URL it is asked for by.
    shown["model"] = PurePosixPath(str(item.get("_model", "") or "")).name
    return shown


def _lock_entry(project: Path, path: str) -> dict[str, Any]:
    try:
        lock = tomllib.loads((project / "joinery.lock").read_text(encoding="utf-8"))
    except (OSError, ValueError, RecursionError):
        return {}
    entries = lock.get("asset")
    for entry in entries if isinstance(entries, list) else []:
        if isinstance(entry, dict) and entry.get("path") == path:
            return entry
    return {}


_touched: dict[str, tuple[float, list[dict[str, Any]]]] = {}


def _journals(project: Path) -> list[dict[str, Any]]:
    """Each change's id, summary, state, time and the paths it touched: read from the
    journals, kept until the transactions folder changes."""
    folder = project / ".joinery" / "transactions"
    try:
        stamp = folder.stat().st_mtime
    except OSError:
        return []
    kept = _touched.get(os.fspath(project))
    if kept is not None and kept[0] == stamp:
        return kept[1]
    found: list[dict[str, Any]] = []
    for journal in folder.glob("*/journal.json"):
        if journal.is_symlink():
            continue
        try:
            data = json.loads(journal.read_text(encoding="utf-8"))
        except (OSError, ValueError, RecursionError):
            # RecursionError: any agent can write a file nested thousands deep.
            continue
        if not isinstance(data, dict):
            continue
        changes = data.get("changes")
        found.append(
            {
                "id": str(data.get("id", journal.parent.name)),
                "summary": str(data.get("summary", "") or "Change"),
                "state": str(data.get("state", "")),
                "when": _when(data.get("decided") or data.get("created")),
                "paths": {
                    str(change.get("path", ""))
                    for change in (changes if isinstance(changes, list) else [])
                    if isinstance(change, dict)
                },
            }
        )
    found.sort(key=lambda change: -float(change["when"]))
    if len(_touched) > 32:
        _touched.clear()
    _touched[os.fspath(project)] = (stamp, found)
    return found


def _when(value: Any) -> float:
    """A journal's time, 0 when it isn't a finite number."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return 0.0
    return float(value) if abs(value) < float("inf") else 0.0


def touched(project: Path, paths: list[str]) -> list[dict[str, Any]]:
    """The changes that touched any of ``paths``, newest first: {summary, state, when}."""
    wanted = set(paths)
    return [
        {"summary": c["summary"], "state": c["state"], "when": c["when"]}
        for c in _journals(project)
        if c["paths"] & wanted
    ][:TOUCHED]


def details(
    project: Path, item: dict[str, Any], items: list[dict[str, Any]]
) -> dict[str, Any]:
    """What the desktop's preview shows beside an asset, for a device: its kind, source
    files, owning tool, recipe, origin (and whether a generative add-on made it), the
    changes that touched it and its parts, each with what it can be shown by."""
    by_key = {other["key"]: other for other in items}
    shown = public(item)
    entry = _lock_entry(project, str(item["path"]))
    try:
        shown["size"] = confined(project, str(item["path"])).stat().st_size
    except (ValueError, OSError):
        shown["size"] = 0
    shown["generative"] = bool(entry.get("generative"))
    shown["addon"] = str(entry.get("addon", "") or "")
    shown["parts"] = [
        public(by_key[part["key"]]) for part in item["parts"] if part["key"] in by_key
    ]
    shown["changes"] = touched(
        project, [str(item["path"]), *(str(p["path"]) for p in shown["parts"])]
    )
    return shown


def _gltf_names(path: Path) -> set[str]:
    """What a ``.gltf`` names beside itself (its buffers and pictures), as written and
    with any %-escapes undone. Embedded ``data:`` ones need no file."""
    if path.stat().st_size > GLTF_LIMIT:
        raise ValueError(NOT_FOUND)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, RecursionError) as exc:
        raise ValueError(NOT_FOUND) from exc
    names: set[str] = set()
    if not isinstance(data, dict):
        return names
    for group in ("buffers", "images"):
        for entry in data.get(group) or []:
            uri = entry.get("uri") if isinstance(entry, dict) else None
            if not isinstance(uri, str) or not uri or uri.startswith("data:"):
                continue
            if "://" in uri or uri.startswith("/"):
                continue
            names.add(uri)
            names.add(unquote(uri))
            if len(names) >= GLTF_NAMES:
                return names
    return names


def model(project: Path, item: dict[str, Any], name: str) -> tuple[Path, str]:
    """The file ``name`` of ``item``'s model: the ``.glb`` or ``.gltf`` itself, or a
    buffer or picture that ``.gltf`` names, beside or under it. ValueError otherwise.
    ``name`` is only ever compared with what the model names; nothing is opened by it."""
    relative = str(item.get("_model", "") or "")
    own = PurePosixPath(relative)
    if not relative or own.suffix.lower() not in MODELS:
        raise ValueError(NOT_FOUND)
    path = confined(project, relative)
    if name == own.name:
        return path, MODEL_TYPES[own.suffix.lower()]
    if own.suffix.lower() != ".gltf" or name not in _gltf_names(path):
        raise ValueError(NOT_FOUND)
    named = PurePosixPath(unquote(name))
    suffix = named.suffix.lower()
    if suffix not in MODEL_RESOURCES:
        raise ValueError(NOT_FOUND)
    # Beside or under the model only: `confined` refuses "..", links and anything else.
    found = confined(project, str(own.parent / named))
    return found, MODEL_TYPES.get(suffix) or MEDIA_TYPES[suffix]


def media(project: Path, item: dict[str, Any], what: str) -> tuple[Path, str]:
    """The picture or sound of ``item`` (``what`` is ``picture`` or ``sound``), checked
    again, with its media type; ValueError when it has none."""
    if what not in {"picture", "sound"}:
        raise ValueError(NOT_FOUND)
    relative = str(item.get(f"_{what}", "") or "")
    allowed = PICTURES if what == "picture" else SOUNDS
    if not relative or PurePosixPath(relative).suffix.lower() not in allowed:
        raise ValueError(NOT_FOUND)
    path = confined(project, relative)
    return path, MEDIA_TYPES[path.suffix.lower()]


_peaks: dict[tuple[str, float, int], dict[str, Any]] = {}


def waveform(path: Path) -> dict[str, Any]:
    """A WAV's loudness as :data:`PEAKS` bars from 0 to 1, and its length in seconds.
    ValueError for anything that isn't a PCM WAV this can read."""
    if path.suffix.lower() != ".wav":
        raise ValueError("Only a WAV has a waveform here.")
    stat = path.stat()
    if stat.st_size > WAVE_LIMIT:
        raise ValueError("That sound is too long to draw.")
    known = _peaks.get((str(path), stat.st_mtime, stat.st_size))
    if known is not None:
        return known
    try:
        with wave.open(str(path), "rb") as reader:
            width = reader.getsampwidth()
            channels = reader.getnchannels()
            rate = reader.getframerate()
            frames = reader.getnframes()
            data = reader.readframes(frames)
    except (wave.Error, EOFError) as exc:
        raise ValueError("That sound can't be read.") from exc
    samples = _samples(data, width)
    full = float(1 << (8 * width - 1))
    count = len(samples) // max(1, channels)
    peaks = []
    for bar in range(PEAKS):
        start = bar * count // PEAKS * channels
        end = max(start + channels, (bar + 1) * count // PEAKS * channels)
        chunk = samples[start:end]
        loudest = max((abs(v) for v in chunk), default=0)
        peaks.append(round(min(1.0, loudest / full), 3))
    top = max(peaks) or 1.0
    found = {
        "peaks": [round(p / top, 3) for p in peaks],
        "seconds": round(frames / rate, 2) if rate else 0.0,
    }
    if len(_peaks) > 256:
        _peaks.clear()
    _peaks[(str(path), stat.st_mtime, stat.st_size)] = found
    return found


def _samples(data: bytes, width: int) -> list[int]:
    if width == 1:
        return [b - 128 for b in data]
    if width == 3:
        return [
            int.from_bytes(data[i : i + 3], "little", signed=True)
            for i in range(0, len(data) - 2, 3)
        ]
    if width not in {2, 4}:
        raise ValueError("That sound can't be read.")
    values = array.array("h" if width == 2 else "i")
    values.frombytes(data[: len(data) - len(data) % width])
    if sys.byteorder == "big":
        values.byteswap()
    return list(values)


class Shelf:
    """Each project's items, made at most every few seconds (thumbnails ask often)."""

    def __init__(self, seconds: float = 5.0) -> None:
        self.seconds = seconds
        self._kept: dict[str, tuple[float, list[dict[str, Any]]]] = {}

    def items(self, project: Path) -> list[dict[str, Any]]:
        """The items a device is listed (a source's parts are folded under it)."""
        return [item for item in self.every(project) if not item["part_of"]]

    def every(self, project: Path) -> list[dict[str, Any]]:
        key = os.fspath(project)
        kept = self._kept.get(key)
        if kept is not None and time.monotonic() - kept[0] < self.seconds:
            return kept[1]
        from joinery.workspace import index

        made = listing(project, index(project))
        self._kept[key] = (time.monotonic(), made)
        return made

    def find(self, project: Path, key: str) -> dict[str, Any]:
        for item in self.every(project):
            if item["key"] == key:
                return item
        raise ValueError(NOT_FOUND)
