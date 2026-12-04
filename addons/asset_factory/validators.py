"""Local asset validators, path confinement, and art-bible extraction."""

from __future__ import annotations

import json
import math
import struct
import wave
from pathlib import Path
from typing import Any

ALLOWED_PREFIXES = (
    "art/generated/asset-factory/",
    "audio/generated/asset-factory/",
)


class PathViolationError(ValueError):
    """Raised when a target or reference path violates add-on boundaries."""


def safe_output_path(project: Path, rel_path: str) -> Path:
    """Resolve `rel_path` strictly inside the manifest's declared `writes` globs."""
    cleaned = rel_path.replace("\\", "/").lstrip("/")
    if not cleaned or cleaned.startswith(".") or ".." in Path(cleaned).parts:
        raise PathViolationError(f"Refused unsafe output path: {rel_path!r}")
    if not any(cleaned.startswith(prefix) for prefix in ALLOWED_PREFIXES):
        raise PathViolationError(
            f"Output path {cleaned!r} must be under one of: {', '.join(ALLOWED_PREFIXES)}"
        )
    root = project.resolve()
    full = (root / cleaned).resolve()
    try:
        full.relative_to(root)
    except ValueError as exc:
        raise PathViolationError(f"Output path escapes project root: {rel_path!r}") from exc
    return full


def safe_input_path(project: Path, rel_path: str) -> Path:
    """Resolve a reference input strictly inside the project root."""
    cleaned = rel_path.replace("\\", "/").removeprefix("res://").lstrip("/")
    if not cleaned or ".." in Path(cleaned).parts:
        raise PathViolationError(f"Refused unsafe input path: {rel_path!r}")
    root = project.resolve()
    full = (root / cleaned).resolve()
    try:
        full.relative_to(root)
    except ValueError as exc:
        raise PathViolationError(f"Input path escapes project root: {rel_path!r}") from exc
    if not full.is_file():
        raise FileNotFoundError(f"Reference file not found: {cleaned}")
    return full


def read_art_bible(project: Path, max_chars: int = 4000) -> str:
    """Return the project's art bible excerpt if present, else empty string."""
    for candidate in ("art_bible.md", "design/art_bible.md", "docs/art_bible.md"):
        path = project / candidate
        if path.is_file():
            try:
                return path.read_text(encoding="utf-8", errors="replace")[:max_chars]
            except OSError:
                continue
    return ""


def validate_image(
    path: Path,
    *,
    expect_alpha: bool = False,
    expect_seamless: bool = False,
) -> dict[str, Any]:
    """Validate an image or seamless texture file."""
    issues: list[str] = []
    info: dict[str, Any] = {"ok": False, "path": str(path.name), "issues": issues}
    raw = path.read_bytes()
    if len(raw) < 24:
        issues.append("Image file is empty or truncated.")
        return info

    # Fast PNG header inspection (works even without Pillow).
    if raw[:8] == b"\x89PNG\r\n\x1a\n" and raw[12:16] == b"IHDR":
        width, height, _depth, color_type = struct.unpack(">IIBB", raw[16:26])
        has_alpha = color_type in (4, 6)
        info.update({"format": "PNG", "width": width, "height": height, "has_alpha": has_alpha})
        if expect_alpha and not has_alpha:
            issues.append("Expected transparent background (alpha channel), but PNG has no alpha.")
    else:
        info["format"] = path.suffix.lstrip(".").upper() or "UNKNOWN"

    # Optional Pillow deep inspection for dimensions, alpha, and seamless edge continuity.
    try:
        from PIL import Image  # type: ignore[import-not-found]

        with Image.open(path) as img:
            info["format"] = img.format or info.get("format", "UNKNOWN")
            info["width"], info["height"] = img.size
            has_alpha = "A" in img.getbands()
            info["has_alpha"] = has_alpha
            if expect_alpha and not has_alpha and not any("alpha" in i for i in issues):
                issues.append("Expected transparent background (alpha channel), but image has no alpha.")
            if expect_seamless and img.width >= 4 and img.height >= 4:
                rgb = img.convert("RGB")
                px = rgb.load()
                if px is not None:
                    h_diff = sum(
                        abs(px[0, y][c] - px[rgb.width - 1, y][c])
                        for y in range(rgb.height)
                        for c in range(3)
                    ) / (rgb.height * 3)
                    v_diff = sum(
                        abs(px[x, 0][c] - px[x, rgb.height - 1][c])
                        for x in range(rgb.width)
                        for c in range(3)
                    ) / (rgb.width * 3)
                    info["seam_delta_horizontal"] = round(h_diff, 2)
                    info["seam_delta_vertical"] = round(v_diff, 2)
                    if max(h_diff, v_diff) > 45.0:
                        issues.append(
                            f"Visible tile seam detected (edge delta H={h_diff:.1f}, V={v_diff:.1f})."
                        )
    except ImportError:
        pass
    except Exception as exc:  # noqa: BLE001
        issues.append(f"Image decode failed: {exc}")

    info["ok"] = len(issues) == 0
    return info


def validate_glb(
    path: Path,
    *,
    max_triangles: int | None = None,
    max_materials: int | None = None,
    require_skeleton: bool = False,
    required_clips: tuple[str, ...] = (),
) -> dict[str, Any]:
    """Validate a binary glTF 2.0 (.glb) file for Godot/Blender readiness."""
    issues: list[str] = []
    info: dict[str, Any] = {"ok": False, "path": str(path.name), "issues": issues}
    raw = path.read_bytes()
    if len(raw) < 20 or raw[:4] != b"glTF":
        issues.append("Not a valid binary GLB file (missing glTF magic header).")
        return info
    version, total_len = struct.unpack("<II", raw[4:12])
    if version != 2:
        issues.append(f"Unsupported glTF version {version}; Godot requires glTF 2.0.")
        return info
    if total_len > len(raw):
        issues.append(f"Truncated GLB file (header declares {total_len} bytes, file has {len(raw)}).")
        return info
    chunk_len, chunk_type = struct.unpack("<II", raw[12:20])
    if chunk_type != 0x4E4F534A or 20 + chunk_len > len(raw):
        issues.append("Missing or truncated GLB JSON chunk.")
        return info
    try:
        doc = json.loads(raw[20 : 20 + chunk_len].decode("utf-8"))
    except (UnicodeDecodeError, ValueError) as exc:
        issues.append(f"Invalid GLB JSON chunk: {exc}")
        return info

    accessors = doc.get("accessors", [])
    meshes = doc.get("meshes", [])
    materials = doc.get("materials", [])
    skins = doc.get("skins", [])
    animations = doc.get("animations", [])

    triangles = 0
    has_skin_attrs = False
    for mesh in meshes:
        for prim in mesh.get("primitives", []):
            attrs = prim.get("attributes", {})
            if "JOINTS_0" in attrs and "WEIGHTS_0" in attrs:
                has_skin_attrs = True
            idx_acc = prim.get("indices")
            if isinstance(idx_acc, int) and 0 <= idx_acc < len(accessors):
                triangles += int(accessors[idx_acc].get("count", 0)) // 3
            elif "POSITION" in attrs and isinstance(attrs["POSITION"], int):
                pos_acc = attrs["POSITION"]
                if 0 <= pos_acc < len(accessors):
                    triangles += int(accessors[pos_acc].get("count", 0)) // 3

    joint_count = sum(len(s.get("joints", [])) for s in skins if isinstance(s, dict))
    clip_names = [str(a.get("name", "")) for a in animations if isinstance(a, dict)]

    info.update(
        {
            "meshes": len(meshes),
            "triangles": triangles,
            "materials": len(materials),
            "skins": len(skins),
            "joints": joint_count,
            "has_skin_weights": has_skin_attrs,
            "animations": clip_names,
        }
    )

    if not meshes:
        issues.append("GLB contains no meshes.")
    if max_triangles is not None and triangles > max_triangles:
        issues.append(f"Triangle count {triangles} exceeds budget {max_triangles}.")
    if max_materials is not None and len(materials) > max_materials:
        issues.append(f"Material count {len(materials)} exceeds budget {max_materials}.")
    if require_skeleton:
        if not skins or joint_count == 0:
            issues.append("Rigged character GLB is missing a skeleton (no skins/joints).")
        if not has_skin_attrs:
            issues.append("Rigged character mesh is missing JOINTS_0/WEIGHTS_0 skinning weights.")
    if required_clips:
        lower = {c.lower() for c in clip_names}
        missing = [c for c in required_clips if c.lower() not in lower]
        if missing:
            issues.append(f"Missing required animation clips: {', '.join(missing)}.")

    info["ok"] = len(issues) == 0
    return info


def validate_wav(path: Path, *, expect_loop: bool = False) -> dict[str, Any]:
    """Validate a WAV audio file for duration, loudness, clipping, and loop clicks."""
    issues: list[str] = []
    info: dict[str, Any] = {"ok": False, "path": str(path.name), "issues": issues}
    try:
        with wave.open(str(path), "rb") as wf:
            channels = wf.getnchannels()
            sampwidth = wf.getsampwidth()
            framerate = wf.getframerate()
            nframes = wf.getnframes()
            frames = wf.readframes(nframes)
    except (wave.Error, OSError) as exc:
        issues.append(f"Invalid WAV file: {exc}")
        return info

    duration = nframes / float(framerate) if framerate else 0.0
    info.update(
        {
            "channels": channels,
            "sample_width_bytes": sampwidth,
            "sample_rate": framerate,
            "duration_seconds": round(duration, 3),
        }
    )
    if nframes == 0 or duration <= 0:
        issues.append("Audio file has zero frames.")
        return info

    if sampwidth == 2:
        count = len(frames) // 2
        samples = struct.unpack(f"<{count}h", frames[: count * 2])
        peak = max(abs(s) for s in samples) / 32768.0
        rms = math.sqrt(sum((s / 32768.0) ** 2 for s in samples) / max(1, len(samples)))
        peak_dbfs = 20.0 * math.log10(peak) if peak > 0 else -120.0
        rms_dbfs = 20.0 * math.log10(rms) if rms > 0 else -120.0
        info["peak_dbfs"] = round(peak_dbfs, 2)
        info["rms_dbfs"] = round(rms_dbfs, 2)
        if peak >= 0.995:
            issues.append(f"Audio is clipping (peak {peak_dbfs:.2f} dBFS).")
        if rms_dbfs < -60.0:
            issues.append(f"Audio is near-silent (RMS {rms_dbfs:.2f} dBFS).")
        if expect_loop and len(samples) >= channels * 2:
            boundary = abs(samples[0] - samples[-channels]) / 32768.0
            info["loop_boundary_delta"] = round(boundary, 4)
            if boundary > 0.25:
                issues.append(
                    f"Loop boundary discontinuity ({boundary:.3f}); may click when looping."
                )

    info["ok"] = len(issues) == 0
    return info
