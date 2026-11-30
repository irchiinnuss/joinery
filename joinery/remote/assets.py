"""A project's assets for a paired device: read-only, by key, never by path (ADR 0093).

The list is the workspace index the desktop app shows (:func:`joinery.workspace.index`),
cut down to what a phone needs: one item per source asset with its parts folded under
it, newest first. A picture or sound is served only by the item's opaque ``key`` and
only from files the index itself names for that item (the file, its recipe's renders,
its parts, or the copy a waiting change keeps), inside the project, through no link,
and only as an image or audio file. A device never sends a path.
"""

from __future__ import annotations

import array
import hashlib
import os
import sys
import time
import wave
from pathlib import Path, PurePosixPath
from typing import Any

from joinery.remote.media import MEDIA_TYPES

#: The newest items a device is sent.
LIMIT = 300
#: Pictures and sounds a device may be shown from an asset.
PICTURES = frozenset({".png", ".jpg", ".jpeg", ".webp"})
SOUNDS = frozenset({".wav", ".ogg"})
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


def listing(project: Path, index: dict[str, Any]) -> list[dict[str, Any]]:
    """The index's assets as a device's items, newest first. Each keeps (privately,
    under ``_picture`` and ``_sound``) the one file it may be shown by."""
    tools = {
        str(tool.get("id", "")): str(tool.get("name", ""))
        for tool in index.get("tools") or []
    }
    raw = [a for a in index.get("assets") or [] if isinstance(a, dict)]
    by_path = {str(a.get("path", "")): a for a in raw}
    items: list[dict[str, Any]] = []
    for asset in raw:
        if asset.get("part_of"):
            continue
        path = str(asset.get("path", ""))
        parts = [by_path[p] for p in asset.get("parts") or [] if p in by_path]
        paths = _candidates(asset, parts)
        tool = str(asset.get("tool", "") or "")
        items.append(
            {
                "key": key_of(path),
                "path": path,
                "name": PurePosixPath(path).name,
                "folder": str(PurePosixPath(path).parent),
                "kind": kind_of(path, str(asset.get("kind", ""))),
                "tool": tools.get(tool, tool),
                "origin": ORIGINS.get(str(asset.get("origin", "")), ""),
                "recorded": str(asset.get("origin", "")) in ORIGINS,
                "pending": bool(asset.get("pending")),
                "parts": [
                    {
                        "name": PurePosixPath(str(p.get("path", ""))).name,
                        "kind": kind_of(str(p.get("path", "")), str(p.get("kind", ""))),
                    }
                    for p in parts
                ],
                "changed": _changed(project, paths),
                "_picture": _first(project, paths, PICTURES),
                "_sound": _first(project, paths, SOUNDS),
            }
        )
    items.sort(key=lambda item: (-float(item["changed"]), item["path"]))
    return items[:LIMIT]


def public(item: dict[str, Any]) -> dict[str, Any]:
    """An item as a device sees it: whether it has a picture or a sound, not where."""
    shown = {k: v for k, v in item.items() if not k.startswith("_")}
    shown["picture"] = bool(item.get("_picture"))
    shown["sound"] = bool(item.get("_sound"))
    return shown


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
        key = os.fspath(project)
        kept = self._kept.get(key)
        if kept is not None and time.monotonic() - kept[0] < self.seconds:
            return kept[1]
        from joinery.workspace import index

        made = listing(project, index(project))
        self._kept[key] = (time.monotonic(), made)
        return made

    def find(self, project: Path, key: str) -> dict[str, Any]:
        for item in self.items(project):
            if item["key"] == key:
                return item
        raise ValueError(NOT_FOUND)
