from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import pytest

from joinery import asset_preview
from joinery.read_access import read_only
from joinery.runner import Result

PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06"
    b"\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\rIDATx\x9cc\xf8\x0f\x00\x00\x01\x01"
    b"\x00\x05\x18\xd8N\x00\x00\x00\x00IEND\xaeB`\x82"
)


def _project(tmp_path: Path) -> Path:
    (tmp_path / "project.godot").write_text("config_version=5\n")
    (tmp_path / "art/textures").mkdir(parents=True)
    (tmp_path / "art/textures/brick.png").write_bytes(PNG)
    (tmp_path / "art/models").mkdir(parents=True)
    (tmp_path / "art/models/gun.glb").write_bytes(b"glTF-model")
    return tmp_path


class FakeBlender:
    picture = PNG

    def __init__(self) -> None:
        self.calls: list[tuple[list[str], Path, str]] = []

    async def __call__(
        self, argv: list[str], folder: Path, timeout: int = 600, **_: Any
    ) -> Result:
        script = (folder / argv[-1]).read_text()
        self.calls.append((argv, folder, script))
        out = next(
            line.split("=", 1)[1].strip().strip("'")
            for line in script.splitlines()
            if line.startswith("OUT = ")
        )
        (folder / out).write_bytes(self.picture)
        row = {"size": [384, 384]}
        return Result(True, "JOINERY_PREVIEW:" + json.dumps(row), "", 0.5)


def test_a_texture_and_a_model_are_drawn_once_and_cached(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    project = _project(tmp_path)
    blender = FakeBlender()
    monkeypatch.setattr(asset_preview, "run_offline", blender)
    first = asyncio.run(asset_preview.preview(project, "res://art/textures/brick.png"))
    assert first["kind"] == "image" and not first["cached"]
    assert Path(first["image"]).read_bytes() == PNG
    again = asyncio.run(asset_preview.preview(project, "art/textures/brick.png"))
    assert again["cached"] and len(blender.calls) == 1
    model = asyncio.run(asset_preview.preview(project, "art/models/gun.glb", 256))
    assert model["kind"] == "model"
    argv, folder, script = blender.calls[-1]
    assert argv[:2] == ["blender", "--background"]
    assert folder == project / asset_preview.PREVIEW_DIR
    assert "KIND = 'model'" in script and "SIZE = 256" in script
    # Blender worked on a copy that is gone again; the project is untouched.
    assert not list(folder.glob("*-source.*"))
    assert (project / "art/models/gun.glb").read_bytes() == b"glTF-model"


def test_a_cut_short_cache_is_drawn_again(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    project = _project(tmp_path)
    blender = FakeBlender()
    monkeypatch.setattr(asset_preview, "run_offline", blender)
    first = asyncio.run(asset_preview.preview(project, "art/textures/brick.png"))
    cached = Path(first["image"])
    cached.write_bytes(PNG[:40])  # a cut short picture, with its facts still beside it
    again = asyncio.run(asset_preview.preview(project, "art/textures/brick.png"))
    assert not again["cached"] and len(blender.calls) == 2
    assert cached.read_bytes() == PNG


def test_a_partial_draw_is_not_presented(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    project = _project(tmp_path)
    blender = FakeBlender()
    blender.picture = PNG[:40]
    monkeypatch.setattr(asset_preview, "run_offline", blender)
    with pytest.raises(ValueError, match="partial picture"):
        asyncio.run(asset_preview.preview(project, "art/textures/brick.png"))
    assert not list((project / asset_preview.PREVIEW_DIR).glob("*.png"))


def test_a_kit_preview_checks_its_cache_and_its_fresh_picture(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from types import SimpleNamespace

    from joinery import kit_preview

    made = SimpleNamespace(
        kit=SimpleNamespace(id="rock", source="# kit source"),
        looks={"body": "#334455"},
        budget={"triangles": 1000},
        pivot="bottom",
        models=[{"object": "Rock", "prefix": "rock", "seed": 1, "params": {"size": 1}}],
    )
    monkeypatch.setattr(kit_preview, "plan", lambda *_a, **_k: made)
    monkeypatch.setattr(kit_preview, "common_source", lambda: "# common source")

    class KitBlender:
        picture = PNG

        def __init__(self) -> None:
            self.calls = 0

        async def __call__(
            self, argv: list[str], folder: Path, timeout: int = 600, **_: Any
        ) -> Result:
            script = (folder / argv[-1]).read_text()
            out = next(
                line.split("=", 1)[1].strip().strip("'")
                for line in script.splitlines()
                if line.startswith("OUT = ")
            )
            self.calls += 1
            (folder / out).write_bytes(self.picture)
            row = {"triangles": 12, "size": [1, 1, 1]}
            return Result(True, "JOINERY_PREVIEW:" + json.dumps(row), "", 0.5)

    blender = KitBlender()
    blender.picture = PNG[:40]
    monkeypatch.setattr(kit_preview, "run_offline", blender)
    with pytest.raises(ValueError, match="partial picture"):
        asyncio.run(kit_preview.preview(tmp_path, "rock"))
    assert not list((tmp_path / kit_preview.PREVIEW_DIR).glob("*.png"))

    blender.picture = PNG
    first = asyncio.run(kit_preview.preview(tmp_path, "rock"))
    assert not first["cached"]
    cached = Path(first["image"])
    cached.write_bytes(PNG[:40])  # a cut short cache beside its facts
    again = asyncio.run(kit_preview.preview(tmp_path, "rock"))
    assert not again["cached"] and blender.calls == 3
    assert cached.read_bytes() == PNG


@pytest.mark.parametrize(
    ("path", "size", "reason"),
    [
        ("../outside.png", 384, "outside this project"),
        ("art/missing.png", 384, "not a file"),
        ("audio/boom.wav", 384, "Preview a texture"),
        ("art/textures/brick.png", 4096, "64 to 1024"),
    ],
)
def test_previews_stay_in_the_project(
    tmp_path: Path, path: str, size: int, reason: str
) -> None:
    project = _project(tmp_path)
    with pytest.raises(ValueError, match=reason):
        asyncio.run(asset_preview.preview(project, path, size))


def test_the_registry_tool_returns_the_picture(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from mcp import Client

    from servers.joinery_registry.server import make_server

    project = _project(tmp_path)
    monkeypatch.setattr(asset_preview, "run_offline", FakeBlender())

    async def run() -> Any:
        async with Client(make_server(project)) as client:
            return await client.call_tool(
                "preview_asset", {"path": "art/textures/brick.png"}
            )

    result = asyncio.run(run())
    assert not result.is_error, result.content[0].text
    assert result.content[1].type == "image"
    assert result.content[1].mime_type == "image/png"
    assert read_only("joinery-registry", "preview_asset")


def test_a_krita_document_is_drawn_from_its_flattened_picture(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import zipfile

    project = _project(tmp_path)
    with zipfile.ZipFile(project / "art/textures/brick.kra", "w") as kra:
        kra.writestr("mimetype", "application/x-krita")
        kra.writestr("mergedimage.png", PNG)
    (project / "art/textures/broken.kra").write_bytes(b"not a zip")
    seen: list[bytes] = []
    blender = FakeBlender()

    async def run(argv: list[str], folder: Path, timeout: int = 600) -> Result:
        script = (folder / argv[-1]).read_text()
        src = next(
            line.split("=", 1)[1].strip().strip("'")
            for line in script.splitlines()
            if line.startswith("SRC = ")
        )
        seen.append((folder / src).read_bytes())
        return await blender(argv, folder, timeout)

    monkeypatch.setattr(asset_preview, "run_offline", run)
    made = asyncio.run(asset_preview.preview(project, "art/textures/brick.kra"))
    assert made["kind"] == "image" and seen == [PNG]
    with pytest.raises(ValueError, match="not a Krita document"):
        asyncio.run(asset_preview.preview(project, "art/textures/broken.kra"))


def test_a_partial_krita_picture_is_not_previewed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import zipfile

    project = _project(tmp_path)
    with zipfile.ZipFile(project / "art/textures/partial.kra", "w") as kra:
        kra.writestr("mimetype", "application/x-krita")
        kra.writestr("mergedimage.png", PNG[:40])
    monkeypatch.setattr(asset_preview, "run_offline", FakeBlender())
    with pytest.raises(ValueError, match="partial picture"):
        asyncio.run(asset_preview.preview(project, "art/textures/partial.kra"))
    assert not list((project / asset_preview.PREVIEW_DIR).glob("*-source.png"))


def test_a_blend_model_is_drawn_in_its_node_colours() -> None:
    # Workbench draws untextured materials in their viewport colour, which a
    # node material leaves white; the script copies the Principled colour over.
    script = asset_preview._SCRIPT
    model = script[script.index("def _model") :]
    assert "_viewport_colour(material)" in model
    assert "material.diffuse_color = tuple(colour.default_value)" in script
