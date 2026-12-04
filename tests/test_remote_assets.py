"""A project's assets on a paired device (joinery.remote.assets, ADR 0093): read-only,
newest first, served by key and never by path."""

from __future__ import annotations

import os
import struct
import wave
from pathlib import Path

import pytest

from joinery.remote import assets
from tests.test_remote_server import Fixture, call, run

PNG = b"\x89PNG\r\n\x1a\n"


def _wav(path: Path, frames: list[int]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(8000)
        writer.writeframes(b"".join(struct.pack("<h", v) for v in frames))


def _project(project: Path) -> None:
    (project / "art/models").mkdir(parents=True, exist_ok=True)
    (project / "recipes").mkdir(exist_ok=True)
    (project / "art/hedge.png").write_bytes(PNG)
    (project / "art/models/bench.blend").write_bytes(b"BLENDER")
    (project / "art/models/bench_render.png").write_bytes(PNG + b"render")
    (project / "recipes/bench.py").write_text("pass\n")
    (project / "recipes/bench.toml").write_text(
        'tool = "blender"\nscript = "recipes/bench.py"\n'
        'outputs = ["art/models/bench.blend", "art/models/bench_render.png"]\n'
        'renders = ["art/models/bench_render.png"]\n'
    )
    _wav(project / "audio/creak.wav", [0, 8000, -16000, 32000, 0, 100] * 200)
    (project / "art/notes.txt").write_text("not a picture")
    os.utime(project / "art/hedge.png", (1_000, 1_000))
    os.utime(project / "art/notes.txt", (500, 500))
    os.utime(project / "audio/creak.wav", (3_000, 3_000))
    for name in ("bench.blend", "bench_render.png"):
        os.utime(project / "art/models" / name, (2_000, 2_000))


def test_assets_are_listed_newest_first_with_parts_folded(tmp_path: Path) -> None:
    async def test(f: Fixture) -> None:
        _project(f.project)
        token = f.device(("watch",))
        answer = await call(f.app, "GET", f"/api/projects/{f.pid}/assets", token=token)
        assert answer.status == 200
        items = answer.json()["assets"]
        paths = [item["path"] for item in items]
        assert paths[:3] == [
            "audio/creak.wav",
            "art/models/bench.blend",
            "art/hedge.png",
        ]
        # The render is a part of the model, not an item of its own.
        assert "art/models/bench_render.png" not in paths
        bench = items[1]
        assert bench["kind"] == "model" and bench["picture"] and not bench["sound"]
        assert [(p["name"], p["kind"]) for p in bench["parts"]] == [
            ("bench_render.png", "image")
        ]
        assert items[0]["kind"] == "sound" and items[0]["sound"]
        # Where a picture lives is never sent, only that there is one.
        assert all(not k.startswith("_") for item in items for k in item)
        assert (await call(f.app, "GET", f"/api/projects/{f.pid}/assets")).status == 401

    run(tmp_path, test)


def test_asset_media_by_key_only(tmp_path: Path) -> None:
    async def test(f: Fixture) -> None:
        _project(f.project)
        token = f.device(("watch",))
        base = f"/api/projects/{f.pid}/assets"
        bench = assets.key_of("art/models/bench.blend")
        shown = await call(f.app, "GET", f"{base}/{bench}/picture", token=token)
        # A model is shown by its recipe's render.
        assert shown.status == 200 and shown.body == PNG + b"render"
        assert shown.headers["content-type"] == "image/png"
        creak = assets.key_of("audio/creak.wav")
        sound = await call(f.app, "GET", f"{base}/{creak}/sound", token=token)
        assert sound.status == 200 and sound.headers["content-type"] == "audio/wav"
        shape = (
            await call(f.app, "GET", f"{base}/{creak}/waveform", token=token)
        ).json()
        assert len(shape["peaks"]) == assets.PEAKS and max(shape["peaks"]) == 1.0
        assert shape["seconds"] == pytest.approx(0.15, abs=0.01)
        for bad in (
            f"{bench}/sound",
            f"{bench}/waveform",
            f"{creak}/picture",
            f"{bench}/source",
            "art%2Fhedge.png/picture",
            "..%2f..%2fsecret/picture",
            f"{assets.key_of('art/notes.txt')}/picture",
        ):
            answer = await call(f.app, "GET", f"{base}/{bad}", token=token)
            assert answer.status == 404, bad
        assert (await call(f.app, "GET", f"{base}/{bench}/picture")).status == 401

    run(tmp_path, test)


def test_assets_follow_the_devices_projects(tmp_path: Path) -> None:
    async def test(f: Fixture) -> None:
        _project(f.project)
        token = f.device(("watch",))
        device = next(iter(f.store.devices()))
        f.store.set_projects(device["id"], ["abc123"])
        answer = await call(f.app, "GET", f"/api/projects/{f.pid}/assets", token=token)
        assert answer.status == 404

    run(tmp_path, test)


def test_a_linked_file_is_never_served(tmp_path: Path) -> None:
    project = tmp_path / "game"
    (project / "art").mkdir(parents=True)
    secret = tmp_path / "secret.png"
    secret.write_bytes(PNG)
    (project / "art/hedge.png").symlink_to(secret)
    (project / "art/real.png").write_bytes(PNG)
    with pytest.raises(ValueError):
        assets.confined(project, "art/hedge.png")
    for bad in (
        "/etc/passwd",
        "../secret.png",
        "art/../../secret.png",
        "art\\real.png",
        "",
    ):
        with pytest.raises(ValueError):
            assets.confined(project, bad)
    assert assets.confined(project, "art/real.png") == project / "art/real.png"
    item = {"_picture": "art/notes.txt", "_sound": ""}
    with pytest.raises(ValueError):
        assets.media(project, item, "picture")


def test_waveform_reads_8_16_24_bit_and_refuses_the_rest(tmp_path: Path) -> None:
    for width in (1, 2, 3):
        path = tmp_path / f"w{width}.wav"
        with wave.open(str(path), "wb") as writer:
            writer.setnchannels(2)
            writer.setsampwidth(width)
            writer.setframerate(100)
            writer.writeframes(bytes(range(256)) * width * 4)
        found = assets.waveform(path)
        assert len(found["peaks"]) == assets.PEAKS
        assert all(0.0 <= p <= 1.0 for p in found["peaks"])
    broken = tmp_path / "broken.wav"
    broken.write_bytes(b"RIFFnope")
    with pytest.raises(ValueError):
        assets.waveform(broken)
    with pytest.raises(ValueError):
        assets.waveform(tmp_path / "x.ogg")
