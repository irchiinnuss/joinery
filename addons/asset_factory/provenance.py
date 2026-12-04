"""Model catalogue, GPU VRAM requirements, commercial-use licensing, and provenance."""

from __future__ import annotations

import datetime
import hashlib
import json
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

ADDON_ID = "joinery.asset-factory"
ADDON_VERSION = "0.1.0"


@dataclass(frozen=True)
class ModelSpec:
    """One supported model backend, its GPU footprint, and licensing posture."""

    id: str
    workload: str  # image | texture | mesh | rig | animation | music | sfx
    name: str
    version: str
    min_vram_gb: int
    recommended_vram_gb: int
    licence: str
    commercial_status: str  # "permitted" | "conditional" | "non-commercial" | "verify"
    licence_note: str
    runtime: str  # e.g. "comfyui", "trellis2", "unirig", "mesh2motion", "ace-step"


MODEL_CATALOGUE: dict[str, ModelSpec] = {
    "flux-schnell": ModelSpec(
        id="flux-schnell",
        workload="image",
        name="FLUX.1 [schnell] via ComfyUI",
        version="1.0",
        min_vram_gb=12,
        recommended_vram_gb=16,
        licence="Apache-2.0",
        commercial_status="permitted",
        licence_note="Apache-2.0 weights and outputs; permitted for commercial games.",
        runtime="comfyui",
    ),
    "flux-dev": ModelSpec(
        id="flux-dev",
        workload="image",
        name="FLUX.1 [dev] via ComfyUI",
        version="1.0",
        min_vram_gb=16,
        recommended_vram_gb=24,
        licence="FLUX.1-dev-Non-Commercial",
        commercial_status="non-commercial",
        licence_note="Non-commercial weights licence; switch to flux-schnell or license separately before commercial release.",
        runtime="comfyui",
    ),
    "sdxl-turbo": ModelSpec(
        id="sdxl-turbo",
        workload="image",
        name="SDXL Turbo via ComfyUI",
        version="1.0",
        min_vram_gb=8,
        recommended_vram_gb=12,
        licence="Stability-AI-Non-Commercial",
        commercial_status="non-commercial",
        licence_note="Research/non-commercial weights; verify Stability AI commercial membership before shipping.",
        runtime="comfyui",
    ),
    "trellis-2": ModelSpec(
        id="trellis-2",
        workload="mesh",
        name="TRELLIS.2 Image-to-3D",
        version="2.0",
        min_vram_gb=20,
        recommended_vram_gb=24,
        licence="MIT",
        commercial_status="permitted",
        licence_note="MIT code and weights; verify any bundled upstream encoders before commercial release.",
        runtime="trellis2",
    ),
    "hunyuan3d-2": ModelSpec(
        id="hunyuan3d-2",
        workload="mesh",
        name="Hunyuan3D 2.0",
        version="2.0",
        min_vram_gb=16,
        recommended_vram_gb=24,
        licence="Tencent-Hunyuan-Community",
        commercial_status="conditional",
        licence_note="Community licence with regional/MAU thresholds; review terms before commercial release.",
        runtime="hunyuan3d",
    ),
    "triposr": ModelSpec(
        id="triposr",
        workload="mesh",
        name="TripoSR (T4 fallback)",
        version="1.0",
        min_vram_gb=8,
        recommended_vram_gb=12,
        licence="MIT",
        commercial_status="permitted",
        licence_note="MIT licence; suitable lightweight fallback on 16 GB T4 Colab runtimes.",
        runtime="triposr",
    ),
    "unirig": ModelSpec(
        id="unirig",
        workload="rig",
        name="UniRig Auto-Rigging",
        version="1.0",
        min_vram_gb=12,
        recommended_vram_gb=16,
        licence="MIT",
        commercial_status="permitted",
        licence_note="MIT code; supports humanoids, quadrupeds, birds and custom creature skeletons.",
        runtime="unirig",
    ),
    "mesh2motion": ModelSpec(
        id="mesh2motion",
        workload="animation",
        name="Mesh2Motion Reusable Rig & Clips",
        version="1.0",
        min_vram_gb=0,
        recommended_vram_gb=4,
        licence="MIT",
        commercial_status="permitted",
        licence_note="MIT conventional skeleton & reusable motion library; runs on CPU or GPU.",
        runtime="mesh2motion",
    ),
    "rigify": ModelSpec(
        id="rigify",
        workload="rig",
        name="Blender Rigify (Conventional Fallback)",
        version="5.2",
        min_vram_gb=0,
        recommended_vram_gb=0,
        licence="GPL-2.0-or-later",
        commercial_status="permitted",
        licence_note="Conventional Blender rigging workflow; exported rigs and animations are yours to ship.",
        runtime="blender",
    ),
    "unimate": ModelSpec(
        id="unimate",
        workload="animation",
        name="UniMate Generative Motion (Experimental)",
        version="0.1",
        min_vram_gb=16,
        recommended_vram_gb=24,
        licence="Verify-Upstream",
        commercial_status="verify",
        licence_note="Experimental generative motion backend; verify weights licence before commercial shipping.",
        runtime="unimate",
    ),
    "ace-step": ModelSpec(
        id="ace-step",
        workload="music",
        name="ACE-Step Music Generation",
        version="1.0",
        min_vram_gb=12,
        recommended_vram_gb=16,
        licence="Apache-2.0",
        commercial_status="permitted",
        licence_note="Apache-2.0 weights and outputs; supports looping game soundtracks.",
        runtime="ace-step",
    ),
    "musicgen-medium": ModelSpec(
        id="musicgen-medium",
        workload="music",
        name="MusicGen Medium",
        version="1.0",
        min_vram_gb=10,
        recommended_vram_gb=16,
        licence="CC-BY-NC-4.0",
        commercial_status="non-commercial",
        licence_note="Weights are CC-BY-NC-4.0 (non-commercial); use ace-step for commercial games.",
        runtime="musicgen",
    ),
    "stable-audio-open": ModelSpec(
        id="stable-audio-open",
        workload="sfx",
        name="Stable Audio Open 1.0",
        version="1.0",
        min_vram_gb=8,
        recommended_vram_gb=12,
        licence="Stability-AI-Community",
        commercial_status="conditional",
        licence_note="Stability Community License: free for commercial use under $1M annual revenue; verify threshold.",
        runtime="stable-audio",
    ),
    "audiogen-medium": ModelSpec(
        id="audiogen-medium",
        workload="sfx",
        name="AudioGen Medium",
        version="1.0",
        min_vram_gb=8,
        recommended_vram_gb=12,
        licence="CC-BY-NC-4.0",
        commercial_status="non-commercial",
        licence_note="Weights are CC-BY-NC-4.0 (non-commercial); use stable-audio-open for indie commercial use.",
        runtime="audiogen",
    ),
}


def get_model(model_id: str) -> ModelSpec:
    if model_id not in MODEL_CATALOGUE:
        raise ValueError(f"Unknown model backend '{model_id}'.")
    return MODEL_CATALOGUE[model_id]


def check_vram(model_id: str, vram_gb: float) -> dict[str, Any]:
    spec = get_model(model_id)
    compatible = vram_gb >= spec.min_vram_gb
    optimal = vram_gb >= spec.recommended_vram_gb
    note = ""
    if not compatible:
        note = (
            f"{spec.name} requires at least {spec.min_vram_gb} GB VRAM, "
            f"but the active Colab runtime has {vram_gb:.1f} GB."
        )
    elif not optimal:
        note = (
            f"{spec.name} fits in {vram_gb:.1f} GB VRAM "
            f"(recommended {spec.recommended_vram_gb} GB; expect slower generation or offload)."
        )
    return {
        "model": spec.id,
        "workload": spec.workload,
        "compatible": compatible,
        "optimal": optimal,
        "min_vram_gb": spec.min_vram_gb,
        "recommended_vram_gb": spec.recommended_vram_gb,
        "licence": spec.licence,
        "commercial_status": spec.commercial_status,
        "note": note,
    }


def compatibility_matrix(vram_gb: float) -> list[dict[str, Any]]:
    return [check_vram(mid, vram_gb) for mid in MODEL_CATALOGUE]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def provenance_path_for(asset_path: Path) -> Path:
    return asset_path.with_name(f"{asset_path.name}.provenance.json")


def write_provenance(
    *,
    asset_path: Path,
    project: Path,
    model_id: str,
    workflow_version: str,
    parameters: dict[str, Any],
    seed: int | None,
    reference_inputs: list[Path],
    gpu_info: dict[str, Any],
    compute_seconds: float,
    parent_asset: str = "",
    validation: dict[str, Any] | None = None,
) -> Path:
    """Write a durable provenance & licence sidecar beside the generated asset.

    Survives even if the add-on is later disabled or removed, and clearly tags
    the asset as ``origin: "custom-tool"`` / ``addon: "joinery.asset-factory"``
    (never ``tool-created``).
    """
    spec = get_model(model_id)
    rel = str(asset_path.resolve().relative_to(project.resolve())).replace("\\", "/")
    refs: list[dict[str, str]] = []
    for ref in reference_inputs:
        if ref.is_file():
            try:
                ref_rel = str(ref.resolve().relative_to(project.resolve())).replace("\\", "/")
            except ValueError:
                ref_rel = ref.name
            refs.append({"path": ref_rel, "sha256": sha256_file(ref)})
    record = {
        "schema": 1,
        "origin": "custom-tool",
        "generative": True,
        "addon": {"id": ADDON_ID, "version": ADDON_VERSION},
        "asset": {
            "path": rel,
            "sha256": sha256_file(asset_path),
            "bytes": asset_path.stat().st_size,
        },
        "model": asdict(spec),
        "workflow_version": workflow_version,
        "parameters": parameters,
        "seed": seed,
        "reference_inputs": refs,
        "parent_asset": parent_asset,
        "runtime": {
            "gpu": gpu_info.get("name", "unknown"),
            "vram_gb": gpu_info.get("vram_gb", 0),
            "compute_seconds": round(compute_seconds, 2),
        },
        "validation": validation or {},
        "created_at": datetime.datetime.now(datetime.UTC).isoformat(timespec="seconds"),
    }
    sidecar = provenance_path_for(asset_path)
    sidecar.write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    return sidecar
