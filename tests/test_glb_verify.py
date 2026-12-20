"""Tests for closed-loop 3D GLB verification, built-in CC0 addon manifests, and Colab adapters."""

from __future__ import annotations

import json
import struct
from pathlib import Path

from addons.asset_factory.colab.adapters import PipelineRegistry
from joinery import addons
from joinery.glb_verify import verify_glb

ROOT = Path(__file__).resolve().parent.parent


def _write_glb(path: Path, doc: dict) -> None:
    payload = json.dumps(doc).encode("utf-8")
    pad = (4 - (len(payload) % 4)) % 4
    payload += b" " * pad
    total = 12 + 8 + len(payload)
    header = struct.pack("<4sII", b"glTF", 2, total)
    chunk = struct.pack("<II", len(payload), 0x4E4F534A)
    path.write_bytes(header + chunk + payload)


def test_verify_glb_passes_valid_rigged_model(tmp_path: Path) -> None:
    glb = tmp_path / "hero.glb"
    _write_glb(
        glb,
        {
            "asset": {"version": "2.0"},
            "accessors": [
                {"count": 300, "min": [-0.5, 0.0, -0.5], "max": [0.5, 1.8, 0.5]},
                {"count": 600},
            ],
            "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "NORMAL": 0}, "indices": 1}]}],
            "materials": [{"name": "Mat"}],
            "nodes": [{"name": "Root"}, {"name": "Spine"}],
            "skins": [{"joints": [0, 1]}],
            "animations": [{"name": "Idle", "channels": [{"target": {"node": 1, "path": "rotation"}}]}],
        },
    )
    rep = verify_glb(glb, max_triangles=500, require_rig=True)
    assert rep.ok
    assert rep.triangles == 200
    assert rep.bones == 2
    assert rep.materials == 1
    assert rep.bounds_size == (1.0, 1.8, 1.0)
    assert not rep.warnings


def test_verify_glb_flags_budget_scale_and_broken_rig(tmp_path: Path) -> None:
    glb = tmp_path / "bad.glb"
    _write_glb(
        glb,
        {
            "asset": {"version": "2.0"},
            "accessors": [{"count": 3000, "min": [0.0, 0.0, 0.0], "max": [0.002, 0.002, 0.002]}],
            "meshes": [{"primitives": [{"attributes": {"POSITION": 0}}]}],
            "nodes": [{"name": "OnlyOne"}],
            "skins": [{"joints": [99]}],
            "animations": [{"name": "Broken", "channels": [{"target": {"node": 42}}]}],
        },
    )
    rep = verify_glb(glb, max_triangles=500, require_rig=True)
    assert not rep.ok
    assert any("exceeds art-bible budget" in i for i in rep.issues)
    assert any("out-of-range joint" in i for i in rep.issues)
    assert any("invalid node index" in i for i in rep.issues)
    assert any("microscopic" in w for w in rep.warnings)
    assert any("missing vertex NORMAL" in w for w in rep.warnings)
    assert any("no materials" in w for w in rep.warnings)


def test_builtin_cc0_manifests_validate_against_schema() -> None:
    for name in ("ambientcg.addon.json", "polyhaven.addon.json"):
        path = ROOT / "addons" / "builtin" / name
        assert path.is_file()
        manifest = addons.load_manifest(path)
        assert manifest.kind == "library"
        assert manifest.id.startswith("joinery.")


def test_colab_pipeline_registry_respects_enabled_flags(tmp_path: Path) -> None:
    reg = PipelineRegistry(tmp_path / "weights", enabled={"flux"})
    assert reg.loaded_names() == ["flux"]
    try:
        reg(object(), {"workload": "mesh", "model": "trellis-2"}, tmp_path)
    except RuntimeError as exc:
        assert "3D mesh pipeline is disabled" in str(exc)
    else:
        raise AssertionError("Expected RuntimeError when 3D pipeline is disabled")
