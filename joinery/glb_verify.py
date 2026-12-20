"""Closed-loop 3D GLB verification before Review.

Inspects binary glTF 2.0 (.glb) assets exported from Blender or generative add-ons
to catch common Blender-to-Godot handoff bugs automatically:
- Triangle count exceeding the art-bible budget
- Microscopic (< 0.01 m) or gigantic (> 200 m) bounding-box scale mismatches
- Missing vertex normals or materials
- Invalid skeleton / bone hierarchy or broken animation channel targets
"""

from __future__ import annotations

import json
import struct
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any


@dataclass
class GlbReport:
    path: str
    ok: bool
    triangles: int = 0
    materials: int = 0
    nodes: int = 0
    bones: int = 0
    animations: int = 0
    bounds_size: tuple[float, float, float] | None = None
    issues: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "path": self.path,
            "ok": self.ok,
            "triangles": self.triangles,
            "materials": self.materials,
            "nodes": self.nodes,
            "bones": self.bones,
            "animations": self.animations,
            "bounds_size": list(self.bounds_size) if self.bounds_size else None,
            "issues": self.issues,
            "warnings": self.warnings,
        }


def parse_glb_json(path: Path) -> dict[str, Any]:
    raw = path.read_bytes()
    if len(raw) < 20 or raw[:4] != b"glTF":
        raise ValueError("Not a binary glTF 2.0 (.glb) file.")
    version, _length = struct.unpack_from("<II", raw, 4)
    if version != 2:
        raise ValueError(f"Unsupported glTF version {version}; expected 2.")
    chunk_len, chunk_type = struct.unpack_from("<II", raw, 12)
    if chunk_type != 0x4E4F534A:  # JSON
        raise ValueError("First GLB chunk is not JSON.")
    chunk_bytes = raw[20 : 20 + chunk_len]
    parsed = json.loads(chunk_bytes.decode("utf-8"))
    if not isinstance(parsed, dict):
        raise TypeError("GLB JSON chunk is not an object.")
    return parsed


def verify_glb(
    path: Path,
    *,
    max_triangles: int | None = None,
    require_rig: bool = False,
) -> GlbReport:
    report = GlbReport(path=str(path), ok=True)
    try:
        doc = parse_glb_json(path)
    except Exception as exc:  # noqa: BLE001
        report.ok = False
        report.issues.append(str(exc))
        return report

    accessors = doc.get("accessors", []) or []
    meshes = doc.get("meshes", []) or []
    materials = doc.get("materials", []) or []
    nodes = doc.get("nodes", []) or []
    skins = doc.get("skins", []) or []
    animations = doc.get("animations", []) or []

    report.materials = len(materials)
    report.nodes = len(nodes)
    report.animations = len(animations)

    tris = 0
    missing_normals = False
    min_xyz = [float("inf"), float("inf"), float("inf")]
    max_xyz = [float("-inf"), float("-inf"), float("-inf")]
    has_bounds = False

    for mesh in meshes:
        for prim in mesh.get("primitives", []) or []:
            attrs = prim.get("attributes", {}) or {}
            if "NORMAL" not in attrs:
                missing_normals = True
            pos_idx = attrs.get("POSITION")
            if isinstance(pos_idx, int) and 0 <= pos_idx < len(accessors):
                acc = accessors[pos_idx]
                lo, hi = acc.get("min"), acc.get("max")
                if isinstance(lo, list) and isinstance(hi, list) and len(lo) == 3 and len(hi) == 3:
                    has_bounds = True
                    for i in range(3):
                        min_xyz[i] = min(min_xyz[i], float(lo[i]))
                        max_xyz[i] = max(max_xyz[i], float(hi[i]))
            if "indices" in prim:
                idx_acc = prim["indices"]
                if isinstance(idx_acc, int) and 0 <= idx_acc < len(accessors):
                    tris += int(accessors[idx_acc].get("count", 0)) // 3
            elif isinstance(pos_idx, int) and 0 <= pos_idx < len(accessors):
                tris += int(accessors[pos_idx].get("count", 0)) // 3

    report.triangles = tris
    if has_bounds:
        sx = round(max_xyz[0] - min_xyz[0], 4)
        sy = round(max_xyz[1] - min_xyz[1], 4)
        sz = round(max_xyz[2] - min_xyz[2], 4)
        report.bounds_size = (sx, sy, sz)
        largest = max(sx, sy, sz)
        if largest < 0.01:
            report.warnings.append(f"Model is microscopic ({largest} m); check Blender-to-Godot export scale.")
        elif largest > 200.0:
            report.warnings.append(f"Model is unusually large ({largest} m); check unit scale before placing in Godot.")

    if tris == 0:
        report.issues.append("GLB contains zero triangles.")
    if max_triangles is not None and tris > max_triangles:
        report.issues.append(f"Triangle count {tris} exceeds art-bible budget ({max_triangles}).")
    if missing_normals:
        report.warnings.append("One or more mesh primitives are missing vertex NORMAL attributes.")
    if report.materials == 0:
        report.warnings.append("GLB has no materials assigned; Godot will render default grey.")

    joint_indices: set[int] = set()
    for skin in skins:
        for j in skin.get("joints", []) or []:
            if isinstance(j, int):
                joint_indices.add(j)
                if j < 0 or j >= len(nodes):
                    report.issues.append(f"Skin references out-of-range joint node {j}.")
    report.bones = len(joint_indices)
    if require_rig and report.bones == 0:
        report.issues.append("Rig required, but GLB contains no skeleton/skin joints.")

    for anim in animations:
        for ch in anim.get("channels", []) or []:
            target = ch.get("target", {}) or {}
            node_idx = target.get("node")
            if node_idx is not None and (not isinstance(node_idx, int) or node_idx < 0 or node_idx >= len(nodes)):
                report.issues.append(f"Animation '{anim.get('name', '?')}' targets invalid node index {node_idx}.")

    report.ok = len(report.issues) == 0
    return report
