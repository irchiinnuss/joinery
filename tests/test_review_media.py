"""A review opens as soon as its checks pass; the before/after renders follow."""

from __future__ import annotations

import asyncio
import struct
import zlib
from pathlib import Path
from typing import Any

import pytest

from joinery import review
from joinery.gateway import ProjectGateway
from joinery.png_ok import PNG_HEAD, png_ok
from joinery.transactions import FileTransaction


def _png(tag: str) -> bytes:
    """A whole 1×1 PNG, so a cache hit is not mistaken for a partial render."""

    def chunk(kind: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + kind
            + data
            + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
        )

    header = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"tEXt", b"tag\x00" + tag.encode())
        + chunk(b"IEND", b"")
    )


def test_png_ok_rejects_partial_and_non_pictures(tmp_path: Path) -> None:
    whole = tmp_path / "whole.png"
    whole.write_bytes(_png("whole"))
    assert png_ok(whole)
    partial = tmp_path / "partial.png"
    partial.write_bytes(PNG_HEAD + b"cut short")
    assert not png_ok(partial)
    (tmp_path / "text.png").write_text("not a picture")
    assert not png_ok(tmp_path / "text.png")
    assert not png_ok(tmp_path / "missing.png")
    assert not png_ok(tmp_path), "A folder is not a picture"


def staged(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> tuple[ProjectGateway, FileTransaction]:
    (tmp_path / "project.godot").write_text("config_version=5\n")
    (tmp_path / "art").mkdir()
    (tmp_path / "art/crate.blend").write_bytes(b"before")
    monkeypatch.setattr("joinery.gateway.configured", lambda _: ([], []))
    gateway = ProjectGateway(tmp_path)
    tx = FileTransaction(tmp_path)
    tx.begin("Crate")
    gateway.transaction = tx
    (tx.stage / "art/crate.blend").write_bytes(b"after")
    return gateway, tx


def test_the_review_names_renders_that_are_still_coming(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    gateway, tx = staged(tmp_path, monkeypatch)
    started = asyncio.Event()
    events: list[dict[str, Any]] = []

    async def render(root: Path, _relative: str, name: str, _script: str) -> Path:
        started.set()
        output = root / ".joinery/previews" / name
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_bytes(b"png")
        return output

    monkeypatch.setattr(review, "_render", render)

    async def go() -> dict[str, Any]:
        try:
            preview = gateway.open_review("  Weathered the crate  ")
            assert not started.is_set(), "The review does not wait for renders"
            gateway.start_media(events.append)
            assert gateway._media_task is not None
            await gateway._media_task
            return preview
        finally:
            await gateway.close()

    preview = asyncio.run(go())
    assert preview["summary"] == "Weathered the crate" and preview["media_pending"]
    item = preview["media"][0]
    assert item["before"].startswith(str(tx.snapshot))
    assert item["after"].startswith(str(tx.stage))
    assert events == [
        {"kind": "review_media", "transaction_id": tx.id, "media": preview["media"]}
    ]


def test_a_failed_render_marks_the_item_and_the_review_stands(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    gateway, tx = staged(tmp_path, monkeypatch)
    events: list[dict[str, Any]] = []

    async def render(*_a: Any) -> Path:
        raise ValueError("Could not render the native document for review: x\nlog")

    monkeypatch.setattr(review, "_render", render)

    async def go() -> None:
        try:
            gateway.open_review("Crate")
            gateway.start_media(events.append)
            assert gateway._media_task is not None
            await gateway._media_task
        finally:
            await gateway.close()

    asyncio.run(go())
    (item,) = events[0]["media"]
    assert item["error"] == "Could not render the native document for review: x"
    assert "before" not in item and "after" not in item
    assert tx.state == "rejected", "Closing the session drops the open review"


def test_deciding_stops_a_render_still_running(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    gateway, tx = staged(tmp_path, monkeypatch)
    cancelled = asyncio.Event()
    events: list[dict[str, Any]] = []

    async def render(*_a: Any) -> Path:
        try:
            await asyncio.sleep(30)
        except asyncio.CancelledError:
            cancelled.set()
            raise
        raise AssertionError

    monkeypatch.setattr(review, "_render", render)

    async def go() -> dict[str, Any]:
        try:
            gateway.open_review("Crate")
            gateway.start_media(events.append)
            await asyncio.sleep(0.05)
            return await gateway.decide(tx.id, True)
        finally:
            await gateway.close()

    decision = asyncio.run(go())
    assert decision["accepted"] and cancelled.is_set() and events == []
    assert (tmp_path / "art/crate.blend").read_bytes() == b"after"


def test_a_model_names_the_glb_each_side_exports_for_live_3d(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _gateway, tx = staged(tmp_path, monkeypatch)
    recipe = (
        'version=1\ntool="blender"\nscript="recipes/crate.py"\n'
        'outputs=["art/crate.blend","art/models/crate.glb"]\n'
    )
    for root, body in ((tx.original, b"old glb"), (tx.stage, b"new glb")):
        (root / "recipes").mkdir(exist_ok=True)
        (root / "recipes/crate.toml").write_text(recipe)
        (root / "art/models").mkdir(parents=True, exist_ok=True)
        (root / "art/models/crate.glb").write_bytes(body)
    media, _renders = review.plan(
        tx, [{"path": "art/crate.blend", "change": "modified"}]
    )
    (item,) = media
    assert item["before_model"] == str(tx.original / "art/models/crate.glb")
    assert item["after_model"] == str(tx.stage / "art/models/crate.glb")
    # A part picked on the live model targets the game's model.
    assert item["model_resource"] == "res://art/models/crate.glb"
    (tx.original / "art/models/crate.glb").unlink()
    media, _renders = review.plan(
        tx, [{"path": "art/crate.blend", "change": "modified"}]
    )
    assert "before_model" not in media[0], "A side without the file has no live model"


def test_a_model_without_an_exported_glb_keeps_its_renders_only(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _gateway, tx = staged(tmp_path, monkeypatch)
    media, _renders = review.plan(
        tx, [{"path": "art/crate.blend", "change": "modified"}]
    )
    assert not {"before_model", "after_model"} & media[0].keys()


def test_an_unchanged_side_is_never_rendered_again(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Renders are kept by the document's bytes and the script: a second review of
    the same before (a send-back, a second round) takes it from the cache."""
    _gateway, tx = staged(tmp_path, monkeypatch)
    drawn: list[str] = []

    async def render(root: Path, _relative: str, name: str, _script: str) -> Path:
        drawn.append("after" if root == tx.stage else "before")
        output = root / ".joinery/previews" / name
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_bytes(_png((root / "art/crate.blend").read_text()))
        output.with_name(output.stem + review.BACK_SUFFIX).write_bytes(_png("back"))
        return output

    monkeypatch.setattr(review, "_render", render)
    changes = [{"path": "art/crate.blend", "change": "modified"}]

    def once() -> dict[str, Any]:
        media, renders = review.plan(tx, changes)
        asyncio.run(review.render(renders))
        return media[0]

    first = once()
    assert sorted(drawn) == ["after", "before"]
    drawn.clear()
    (tx.stage / "art/crate.blend").write_bytes(b"after, fixed")
    second = once()
    # Only the side that changed was drawn; the before came from the cache.
    assert drawn == ["after"]
    assert Path(second["before"]).read_bytes() == _png("before")
    assert Path(second["before_back"]).read_bytes() == _png("back")
    assert Path(second["after"]).read_bytes() == _png("after, fixed")
    assert first["before"] == second["before"]
    assert list((tmp_path / review.CACHE_DIR).glob("*.png"))


def test_a_partial_preview_is_not_shown(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from joinery.runner import Result

    async def offline(*_a: Any, **_k: Any) -> Result:
        output = tmp_path / ".joinery/previews/partial.png"
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_bytes(b"\x89PNG\r\n\x1a\nnot a finished picture")
        return Result(True, "", "", 0.0)

    monkeypatch.setattr("joinery.review.run_offline", offline)
    with pytest.raises(ValueError, match="Could not render"):
        asyncio.run(review._render(tmp_path, "art/crate.blend", "partial.png", "code"))
    assert not (tmp_path / ".joinery/previews/partial.png").exists()


def test_a_dialogue_change_opens_with_its_text_and_a_play_through(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / "project.godot").write_text("config_version=5\n")
    (tmp_path / "game").mkdir()
    (tmp_path / "game/guard.dlg").write_text("Guard: Halt!\n")
    monkeypatch.setattr("joinery.gateway.configured", lambda _: ([], []))
    gateway = ProjectGateway(tmp_path)
    tx = FileTransaction(tmp_path)
    tx.begin("Friendlier guard")
    gateway.transaction = tx
    (tx.stage / "game/guard.dlg").write_text("Guard: Welcome, traveller!\n")

    async def go() -> dict[str, Any]:
        try:
            return gateway.open_review("Friendlier guard")
        finally:
            await gateway.close()

    preview = asyncio.run(go())
    assert "+Guard: Welcome, traveller!" in preview["diff"]
    assert not preview["media_pending"]
    [item] = preview["media"]
    assert item["media"] == "dialogue"
    assert item["before"].startswith(str(tx.snapshot))
    assert item["after"].startswith(str(tx.stage))
