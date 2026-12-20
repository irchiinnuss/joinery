"""A Blender op that exports a GLB answers with the model's preview, so the agent
sees its work without a preview_asset round trip; a preview that can't be drawn
never fails the op."""

from __future__ import annotations

import asyncio
import base64
from pathlib import Path
from typing import Any

import pytest

from joinery import asset_preview
from servers import authoring

PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg=="
)


def _call(tmp_path: Path, exports: list[str], tool: str = "blender", family: str = "joinery-blender-ops") -> Any:
    from mcp import Client

    async def go() -> Any:
        async with Client(authoring.make_server(tmp_path, family)) as client:
            return await client.call_tool(
                "operate_document",
                {"tool": tool, "source": "art/sources/a.blend", "code": "pass", "exports": exports},
            )

    return asyncio.run(go())


@pytest.fixture
def ran(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    seen: list[str] = []

    async def edit(project: Path, tool: str, source: str, code: str, exports: list[str], note: str, **_: Any) -> dict[str, Any]:
        seen.append(tool)
        return {"recipe": "recipes/r.toml", "exports": exports}

    monkeypatch.setattr(authoring, "edit_document", edit)
    return seen


def test_a_glb_export_comes_back_with_its_preview(tmp_path: Path, ran: list[str], monkeypatch: pytest.MonkeyPatch) -> None:
    picture = tmp_path / "p.png"
    picture.write_bytes(PNG)
    drawn: list[str] = []

    async def preview(project: Path, rel: str, size: int = 384) -> dict[str, Any]:
        drawn.append(rel)
        return {"image": str(picture), "triangles": 488, "bounds_m": [0.1, 0.2, 0.05], "cached": False}

    monkeypatch.setattr(asset_preview, "preview", preview)
    result = _call(tmp_path, ["art/models/a.glb", "art/models/b.glb"])
    assert not result.is_error
    assert drawn == ["art/models/a.glb"]
    assert result.structured_content["recipe"] == "recipes/r.toml"
    assert result.structured_content["preview"] == {"path": "art/models/a.glb", "triangles": 488, "bounds_m": [0.1, 0.2, 0.05]}
    assert [c.type for c in result.content] == ["text", "image"]


def test_a_preview_that_fails_is_said_and_the_op_still_succeeds(tmp_path: Path, ran: list[str], monkeypatch: pytest.MonkeyPatch) -> None:
    async def preview(project: Path, rel: str, size: int = 384) -> dict[str, Any]:
        raise RuntimeError("Blender couldn't draw it")

    monkeypatch.setattr(asset_preview, "preview", preview)
    result = _call(tmp_path, ["art/models/a.glb"])
    assert not result.is_error
    assert result.structured_content["preview"] == {"path": "art/models/a.glb", "error": "Blender couldn't draw it"}
    assert [c.type for c in result.content] == ["text"]


def test_no_glb_no_preview(tmp_path: Path, ran: list[str], monkeypatch: pytest.MonkeyPatch) -> None:
    async def preview(*_: Any, **__: Any) -> dict[str, Any]:
        raise AssertionError("not drawn")

    monkeypatch.setattr(asset_preview, "preview", preview)
    result = _call(tmp_path, [])
    assert not result.is_error and "preview" not in result.structured_content
