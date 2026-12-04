"""Joinery Asset Factory MCP server.

Exposes generative asset creation, refinement, validation, provenance, and
Colab job/resource management tools to Journeyman through MCP while honoring
Joinery's add-on manifest boundaries, art bible, and commercial-licensing gates.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from addons.asset_factory.client import ColabClient, ColabError
from addons.asset_factory.provenance import (
    ADDON_ID,
    ADDON_VERSION,
    check_vram,
    compatibility_matrix,
    get_model,
    sha256_file,
    write_provenance,
)
from addons.asset_factory.validators import (
    PathViolationError,
    read_art_bible,
    safe_input_path,
    safe_output_path,
    validate_glb,
    validate_image,
    validate_wav,
)


@dataclass
class TrackedJob:
    """Local record of one submitted Colab generation job."""

    job_id: str
    workload: str
    model_id: str
    output_path: Path
    output_rel: str
    parameters: dict[str, Any]
    seed: int | None
    reference_inputs: list[Path]
    parent_asset: str = ""
    validation_opts: dict[str, Any] = field(default_factory=dict)


class AssetFactoryService:
    """Stateful MCP tool backend for one Joinery project."""

    def __init__(
        self,
        project: Path,
        *,
        endpoint_url: str = "",
        auth_token: str = "",
        defaults: dict[str, str] | None = None,
        max_jobs: int = 20,
        commercial_only: bool = False,
    ) -> None:
        self.project = project.resolve()
        self.endpoint_url = endpoint_url
        self.auth_token = auth_token
        self.defaults = {
            "image": "flux-schnell",
            "texture": "flux-schnell",
            "mesh": "trellis-2",
            "rig": "unirig",
            "animation": "mesh2motion",
            "music": "ace-step",
            "sfx": "stable-audio-open",
            **(defaults or {}),
        }
        self.max_jobs = max(1, max_jobs)
        self.commercial_only = commercial_only
        self.jobs: dict[str, TrackedJob] = {}
        self._dedupe: dict[str, str] = {}

    @classmethod
    def from_env(cls) -> AssetFactoryService:
        project = Path(os.environ.get("JOINERY_PROJECT", os.getcwd()))
        try:
            max_jobs = int(os.environ.get("ASSET_FACTORY_MAX_JOBS", "20"))
        except ValueError:
            max_jobs = 20
        commercial_only = os.environ.get("ASSET_FACTORY_COMMERCIAL_ONLY", "").lower() in {
            "1",
            "true",
            "yes",
        }
        return cls(
            project,
            endpoint_url=os.environ.get("ASSET_FACTORY_ENDPOINT_URL", ""),
            auth_token=os.environ.get("ASSET_FACTORY_AUTH_TOKEN", ""),
            defaults={
                "image": os.environ.get("ASSET_FACTORY_IMAGE_BACKEND", "flux-schnell"),
                "texture": os.environ.get("ASSET_FACTORY_IMAGE_BACKEND", "flux-schnell"),
                "mesh": os.environ.get("ASSET_FACTORY_MESH_BACKEND", "trellis-2"),
                "rig": os.environ.get("ASSET_FACTORY_RIG_BACKEND", "unirig"),
                "animation": os.environ.get("ASSET_FACTORY_ANIMATION_BACKEND", "mesh2motion"),
                "music": os.environ.get("ASSET_FACTORY_MUSIC_BACKEND", "ace-step"),
                "sfx": os.environ.get("ASSET_FACTORY_SFX_BACKEND", "stable-audio-open"),
            },
            max_jobs=max_jobs,
            commercial_only=commercial_only,
        )

    def _client(self) -> ColabClient:
        return ColabClient(self.endpoint_url, self.auth_token)

    def factory_status(self) -> dict[str, Any]:
        """Report Colab connectivity, GPU tier/VRAM, model compatibility, and session budget."""
        base: dict[str, Any] = {
            "addon": ADDON_ID,
            "version": ADDON_VERSION,
            "configured": bool(self.endpoint_url.strip()),
            "session_jobs_used": len(self.jobs),
            "session_jobs_limit": self.max_jobs,
            "commercial_only": self.commercial_only,
            "defaults": self.defaults,
            "offline_project_usable": True,
        }
        if not self.endpoint_url.strip():
            return {
                **base,
                "connected": False,
                "message": (
                    "Colab endpoint is not configured. Local Godot development works offline; "
                    "configure endpoint_url and auth_token when you want to generate assets."
                ),
            }
        try:
            health = self._client().health()
        except ColabError as exc:
            return {**base, "connected": False, "error": str(exc)}
        gpu_raw = health.get("gpu")
        gpu: dict[str, Any] = gpu_raw if isinstance(gpu_raw, dict) else {}
        vram_gb = float(gpu.get("vram_gb", 0.0) or 0.0)
        return {
            **base,
            "connected": True,
            "gpu": gpu,
            "drive_cache": health.get("drive_cache", {}),
            "loaded_pipelines": health.get("loaded_pipelines", []),
            "active_jobs": health.get("active_jobs", 0),
            "compatibility": compatibility_matrix(vram_gb),
        }

    def _submit(
        self,
        *,
        workload: str,
        model_id: str,
        output_path: str,
        parameters: dict[str, Any],
        seed: int | None = None,
        reference_paths: list[str] | None = None,
        parent_asset: str = "",
        validation_opts: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        if len(self.jobs) >= self.max_jobs:
            return {
                "ok": False,
                "error": (
                    f"Session job limit reached ({self.max_jobs}). "
                    "Review existing outputs or raise max_jobs_per_session in Add-ons settings."
                ),
            }
        try:
            spec = get_model(model_id)
        except ValueError as exc:
            return {"ok": False, "error": str(exc)}

        if self.commercial_only and spec.commercial_status in {"non-commercial", "verify"}:
            return {
                "ok": False,
                "error": (
                    f"Model '{spec.id}' is blocked because require_commercial_safe is enabled "
                    f"(status: {spec.commercial_status}, licence: {spec.licence}). {spec.licence_note}"
                ),
            }

        try:
            dest = safe_output_path(self.project, output_path)
            refs = [safe_input_path(self.project, p) for p in (reference_paths or []) if p]
        except (PathViolationError, FileNotFoundError) as exc:
            return {"ok": False, "error": str(exc)}

        # Deduplicate identical requests within the session to avoid wasted compute.
        dedupe_payload = {
            "workload": workload,
            "model": model_id,
            "output": output_path,
            "parameters": parameters,
            "seed": seed,
            "refs": [sha256_file(r) for r in refs],
        }
        req_hash = hashlib.sha256(
            json.dumps(dedupe_payload, sort_keys=True).encode("utf-8")
        ).hexdigest()
        if req_hash in self._dedupe:
            existing = self._dedupe[req_hash]
            return {
                "ok": True,
                "deduplicated": True,
                "job_id": existing,
                "model": spec.id,
                "licence": spec.licence,
                "commercial_status": spec.commercial_status,
                "output_path": output_path,
                "message": "Identical request already submitted in this session; reusing existing job.",
            }

        try:
            client = self._client()
            health = client.health()
        except ColabError as exc:
            return {"ok": False, "error": str(exc)}

        gpu_raw = health.get("gpu")
        gpu: dict[str, Any] = gpu_raw if isinstance(gpu_raw, dict) else {}
        vram_gb = float(gpu.get("vram_gb", 0.0) or 0.0)
        vram = check_vram(spec.id, vram_gb)
        if not vram["compatible"]:
            return {
                "ok": False,
                "error": vram["note"],
                "gpu": gpu,
                "compatibility": vram,
            }

        encoded_refs = [
            {
                "name": r.name,
                "sha256": sha256_file(r),
                "data_b64": base64.b64encode(r.read_bytes()).decode("ascii"),
            }
            for r in refs
        ]
        art_bible = read_art_bible(self.project)
        payload = {
            "workload": workload,
            "model": spec.id,
            "request_hash": req_hash,
            "parameters": parameters,
            "seed": seed,
            "art_bible_excerpt": art_bible,
            "references": encoded_refs,
        }
        try:
            resp = client.submit_job(payload)
        except ColabError as exc:
            return {"ok": False, "error": str(exc)}

        job_id = str(resp.get("job_id", ""))
        if not job_id:
            return {"ok": False, "error": "Colab worker returned no job_id."}

        tracked = TrackedJob(
            job_id=job_id,
            workload=workload,
            model_id=spec.id,
            output_path=dest,
            output_rel=output_path.replace("\\", "/").lstrip("/"),
            parameters=parameters,
            seed=seed,
            reference_inputs=refs,
            parent_asset=parent_asset,
            validation_opts=validation_opts or {},
        )
        self.jobs[job_id] = tracked
        self._dedupe[req_hash] = job_id
        return {
            "ok": True,
            "job_id": job_id,
            "status": resp.get("status", "queued"),
            "deduplicated": bool(resp.get("cached", False)),
            "model": spec.id,
            "licence": spec.licence,
            "commercial_status": spec.commercial_status,
            "licence_note": spec.licence_note,
            "vram_note": vram["note"],
            "output_path": tracked.output_rel,
            "gpu": gpu,
        }

    # --- Generative tool entrypoints ---

    def generate_image(
        self,
        prompt: str,
        output_path: str,
        *,
        width: int = 1024,
        height: int = 1024,
        transparent_background: bool = False,
        style: str = "",
        reference_image: str = "",
        seed: int | None = None,
        model: str = "",
    ) -> dict[str, Any]:
        return self._submit(
            workload="image",
            model_id=model or self.defaults["image"],
            output_path=output_path,
            parameters={
                "prompt": prompt,
                "width": width,
                "height": height,
                "transparent_background": transparent_background,
                "style": style,
            },
            seed=seed,
            reference_paths=[reference_image] if reference_image else [],
            validation_opts={"expect_alpha": transparent_background},
        )

    def generate_texture(
        self,
        prompt: str,
        output_path: str,
        *,
        size: int = 1024,
        seamless: bool = True,
        pbr_maps: list[str] | None = None,
        reference_image: str = "",
        seed: int | None = None,
        model: str = "",
    ) -> dict[str, Any]:
        maps = pbr_maps if pbr_maps is not None else ["albedo", "normal", "roughness"]
        return self._submit(
            workload="texture",
            model_id=model or self.defaults["texture"],
            output_path=output_path,
            parameters={
                "prompt": prompt,
                "size": size,
                "seamless": seamless,
                "pbr_maps": maps,
            },
            seed=seed,
            reference_paths=[reference_image] if reference_image else [],
            validation_opts={"expect_seamless": seamless},
        )

    def generate_mesh(
        self,
        reference_image: str,
        output_path: str,
        *,
        prompt: str = "",
        max_triangles: int = 12000,
        max_materials: int = 4,
        texture_resolution: int = 1024,
        target_height_meters: float = 1.0,
        facing: str = "-Z",
        generate_collision: bool = True,
        lod_levels: int = 0,
        seed: int | None = None,
        model: str = "",
    ) -> dict[str, Any]:
        return self._submit(
            workload="mesh",
            model_id=model or self.defaults["mesh"],
            output_path=output_path,
            parameters={
                "prompt": prompt,
                "max_triangles": max_triangles,
                "max_materials": max_materials,
                "texture_resolution": texture_resolution,
                "target_height_meters": target_height_meters,
                "facing": facing,
                "generate_collision": generate_collision,
                "lod_levels": lod_levels,
            },
            seed=seed,
            reference_paths=[reference_image] if reference_image else [],
            validation_opts={"max_triangles": max_triangles, "max_materials": max_materials},
        )

    def rig_character(
        self,
        mesh_path: str,
        output_path: str,
        *,
        body_plan: str = "quadruped",
        bone_naming: str = "godot-humanoid-or-creature",
        preserve_editable_rig: bool = True,
        seed: int | None = None,
        model: str = "",
    ) -> dict[str, Any]:
        return self._submit(
            workload="rig",
            model_id=model or self.defaults["rig"],
            output_path=output_path,
            parameters={
                "body_plan": body_plan,
                "bone_naming": bone_naming,
                "preserve_editable_rig": preserve_editable_rig,
            },
            seed=seed,
            reference_paths=[mesh_path],
            parent_asset=mesh_path,
            validation_opts={"require_skeleton": True},
        )

    def generate_animation(
        self,
        rigged_mesh_path: str,
        output_path: str,
        *,
        clips: list[str] | None = None,
        body_plan: str = "quadruped",
        loop: bool = True,
        in_place: bool = True,
        duration_seconds: float = 2.0,
        seed: int | None = None,
        model: str = "",
    ) -> dict[str, Any]:
        clip_list = clips or ["idle", "walk", "run", "attack"]
        return self._submit(
            workload="animation",
            model_id=model or self.defaults["animation"],
            output_path=output_path,
            parameters={
                "clips": clip_list,
                "body_plan": body_plan,
                "loop": loop,
                "in_place": in_place,
                "duration_seconds": duration_seconds,
            },
            seed=seed,
            reference_paths=[rigged_mesh_path],
            parent_asset=rigged_mesh_path,
            validation_opts={"require_skeleton": True, "required_clips": tuple(clip_list)},
        )

    def generate_music(
        self,
        prompt: str,
        output_path: str,
        *,
        duration_seconds: float = 30.0,
        mood: str = "",
        bpm: int = 110,
        loop: bool = True,
        seed: int | None = None,
        model: str = "",
    ) -> dict[str, Any]:
        return self._submit(
            workload="music",
            model_id=model or self.defaults["music"],
            output_path=output_path,
            parameters={
                "prompt": prompt,
                "duration_seconds": duration_seconds,
                "mood": mood,
                "bpm": bpm,
                "loop": loop,
            },
            seed=seed,
            validation_opts={"expect_loop": loop},
        )

    def generate_sfx(
        self,
        prompt: str,
        output_path: str,
        *,
        duration_seconds: float = 2.0,
        variations: int = 1,
        loop: bool = False,
        seed: int | None = None,
        model: str = "",
    ) -> dict[str, Any]:
        return self._submit(
            workload="sfx",
            model_id=model or self.defaults["sfx"],
            output_path=output_path,
            parameters={
                "prompt": prompt,
                "duration_seconds": duration_seconds,
                "variations": max(1, min(4, variations)),
                "loop": loop,
            },
            seed=seed,
            validation_opts={"expect_loop": loop},
        )

    def refine_asset(
        self,
        source_asset: str,
        output_path: str,
        instructions: str,
        *,
        workload: str = "mesh",
        seed: int | None = None,
        model: str = "",
    ) -> dict[str, Any]:
        chosen = model or self.defaults.get(workload, self.defaults["mesh"])
        return self._submit(
            workload=workload,
            model_id=chosen,
            output_path=output_path,
            parameters={"instructions": instructions, "refine": True},
            seed=seed,
            reference_paths=[source_asset],
            parent_asset=source_asset,
        )

    # --- Job lifecycle tools ---

    def job_status(self, job_id: str) -> dict[str, Any]:
        try:
            remote = self._client().job_status(job_id)
        except ColabError as exc:
            return {"ok": False, "job_id": job_id, "error": str(exc)}
        tracked = self.jobs.get(job_id)
        return {
            "ok": True,
            "job_id": job_id,
            "status": remote.get("status", "unknown"),
            "progress": remote.get("progress", 0.0),
            "stage": remote.get("stage", ""),
            "error": remote.get("error", ""),
            "compute_seconds": remote.get("compute_seconds", 0.0),
            "output_path": tracked.output_rel if tracked else "",
        }

    def job_cancel(self, job_id: str) -> dict[str, Any]:
        try:
            remote = self._client().cancel_job(job_id)
        except ColabError as exc:
            return {"ok": False, "job_id": job_id, "error": str(exc)}
        return {"ok": True, "job_id": job_id, "status": remote.get("status", "cancelled")}

    def job_result(self, job_id: str) -> dict[str, Any]:
        """Download finished artifacts into approved project paths, validate, and record provenance."""
        tracked = self.jobs.get(job_id)
        if tracked is None:
            return {"ok": False, "error": f"Unknown job_id {job_id!r} in this session."}
        try:
            client = self._client()
            remote = client.job_status(job_id)
        except ColabError as exc:
            return {"ok": False, "job_id": job_id, "error": str(exc)}

        status = remote.get("status", "")
        if status != "completed":
            return {
                "ok": False,
                "job_id": job_id,
                "status": status,
                "error": remote.get("error") or f"Job is not completed yet (status: {status}).",
            }

        artifacts = remote.get("artifacts", [])
        if not artifacts:
            return {"ok": False, "job_id": job_id, "error": "Completed job returned no artifacts."}

        saved: list[dict[str, Any]] = []
        primary_validation: dict[str, Any] = {}
        gpu_raw = remote.get("gpu")
        gpu_info: dict[str, Any] = gpu_raw if isinstance(gpu_raw, dict) else {}
        compute_seconds = float(remote.get("compute_seconds", 0.0) or 0.0)
        workflow_version = str(remote.get("workflow_version", "0.1.0"))

        for index, art in enumerate(artifacts):
            name = str(art.get("name", ""))
            expected_sha = str(art.get("sha256", "")) or None
            if index == 0:
                dest = tracked.output_path
            else:
                # Supplementary maps (e.g. PBR normal/roughness or Blender .blend) live beside primary.
                stem = tracked.output_path.stem
                suffix = Path(name).name
                rel_extra = f"{tracked.output_rel.rsplit('/', 1)[0]}/{stem}_{suffix}"
                dest = safe_output_path(self.project, rel_extra)
            try:
                client.download_artifact(job_id, name, dest, expected_sha256=expected_sha)
            except ColabError as exc:
                return {"ok": False, "job_id": job_id, "error": str(exc)}

            validation = self._validate_file(dest, tracked)
            if index == 0:
                primary_validation = validation
            sidecar = write_provenance(
                asset_path=dest,
                project=self.project,
                model_id=tracked.model_id,
                workflow_version=workflow_version,
                parameters=tracked.parameters,
                seed=remote.get("seed", tracked.seed),
                reference_inputs=tracked.reference_inputs,
                gpu_info=gpu_info,
                compute_seconds=compute_seconds,
                parent_asset=tracked.parent_asset,
                validation=validation,
            )
            saved.append(
                {
                    "path": str(dest.relative_to(self.project)).replace("\\", "/"),
                    "provenance": str(sidecar.relative_to(self.project)).replace("\\", "/"),
                    "sha256": sha256_file(dest),
                    "validation": validation,
                }
            )

        spec = get_model(tracked.model_id)
        return {
            "ok": True,
            "job_id": job_id,
            "origin": "custom-tool",
            "addon": ADDON_ID,
            "model": spec.id,
            "licence": spec.licence,
            "commercial_status": spec.commercial_status,
            "files": saved,
            "validation_passed": bool(primary_validation.get("ok", True)),
            "compute_seconds": compute_seconds,
        }

    def _validate_file(self, path: Path, tracked: TrackedJob) -> dict[str, Any]:
        ext = path.suffix.lower()
        opts = tracked.validation_opts
        if ext in {".png", ".webp", ".jpg", ".jpeg"}:
            return validate_image(
                path,
                expect_alpha=bool(opts.get("expect_alpha", False)),
                expect_seamless=bool(opts.get("expect_seamless", False)),
            )
        if ext == ".glb":
            return validate_glb(
                path,
                max_triangles=opts.get("max_triangles"),
                max_materials=opts.get("max_materials"),
                require_skeleton=bool(opts.get("require_skeleton", False)),
                required_clips=tuple(opts.get("required_clips", ())),
            )
        if ext == ".wav":
            return validate_wav(path, expect_loop=bool(opts.get("expect_loop", False)))
        return {"ok": True, "path": path.name, "issues": []}


def build_mcp_server(service: AssetFactoryService | None = None) -> Any:
    """Create the stdio MCP server wired to `AssetFactoryService`."""
    from mcp.server import MCPServer

    svc = service or AssetFactoryService.from_env()
    mcp = MCPServer("asset-factory")

    @mcp.tool()
    def factory_status() -> str:
        """Check Google Colab GPU runtime connection, VRAM compatibility, and session limits."""
        return json.dumps(svc.factory_status(), indent=2)

    @mcp.tool()
    def job_status(job_id: str) -> str:
        """Check status, progress, and failure details of a Colab asset generation job."""
        return json.dumps(svc.job_status(job_id), indent=2)

    @mcp.tool()
    def job_cancel(job_id: str) -> str:
        """Cancel a queued or running Colab asset generation job."""
        return json.dumps(svc.job_cancel(job_id), indent=2)

    @mcp.tool()
    def job_result(job_id: str) -> str:
        """Download completed job artifacts into approved project paths, validate them, and write provenance."""
        return json.dumps(svc.job_result(job_id), indent=2)

    @mcp.tool()
    def generate_image(
        prompt: str,
        output_path: str,
        width: int = 1024,
        height: int = 1024,
        transparent_background: bool = False,
        style: str = "",
        reference_image: str = "",
        seed: int | None = None,
        model: str = "",
    ) -> str:
        """Generate concept art, reference sheets, icons, or 2D art on Colab (FLUX/ComfyUI)."""
        return json.dumps(
            svc.generate_image(
                prompt,
                output_path,
                width=width,
                height=height,
                transparent_background=transparent_background,
                style=style,
                reference_image=reference_image,
                seed=seed,
                model=model,
            ),
            indent=2,
        )

    @mcp.tool()
    def generate_texture(
        prompt: str,
        output_path: str,
        size: int = 1024,
        seamless: bool = True,
        pbr_maps: list[str] | None = None,
        reference_image: str = "",
        seed: int | None = None,
        model: str = "",
    ) -> str:
        """Generate a seamless tileable texture and optional PBR maps on Colab."""
        return json.dumps(
            svc.generate_texture(
                prompt,
                output_path,
                size=size,
                seamless=seamless,
                pbr_maps=pbr_maps,
                reference_image=reference_image,
                seed=seed,
                model=model,
            ),
            indent=2,
        )

    @mcp.tool()
    def generate_mesh(
        reference_image: str,
        output_path: str,
        prompt: str = "",
        max_triangles: int = 12000,
        max_materials: int = 4,
        texture_resolution: int = 1024,
        target_height_meters: float = 1.0,
        facing: str = "-Z",
        generate_collision: bool = True,
        lod_levels: int = 0,
        seed: int | None = None,
        model: str = "",
    ) -> str:
        """Generate a textured Godot/Blender-ready GLB 3D mesh from a reference image on Colab (TRELLIS.2)."""
        return json.dumps(
            svc.generate_mesh(
                reference_image,
                output_path,
                prompt=prompt,
                max_triangles=max_triangles,
                max_materials=max_materials,
                texture_resolution=texture_resolution,
                target_height_meters=target_height_meters,
                facing=facing,
                generate_collision=generate_collision,
                lod_levels=lod_levels,
                seed=seed,
                model=model,
            ),
            indent=2,
        )

    @mcp.tool()
    def rig_character(
        mesh_path: str,
        output_path: str,
        body_plan: str = "quadruped",
        bone_naming: str = "godot-humanoid-or-creature",
        preserve_editable_rig: bool = True,
        seed: int | None = None,
        model: str = "",
    ) -> str:
        """Auto-rig and skin a humanoid, quadruped, bird, or creature mesh on Colab (UniRig / Rigify)."""
        return json.dumps(
            svc.rig_character(
                mesh_path,
                output_path,
                body_plan=body_plan,
                bone_naming=bone_naming,
                preserve_editable_rig=preserve_editable_rig,
                seed=seed,
                model=model,
            ),
            indent=2,
        )

    @mcp.tool()
    def generate_animation(
        rigged_mesh_path: str,
        output_path: str,
        clips: list[str] | None = None,
        body_plan: str = "quadruped",
        loop: bool = True,
        in_place: bool = True,
        duration_seconds: float = 2.0,
        seed: int | None = None,
        model: str = "",
    ) -> str:
        """Generate or retarget named animation clips for a rigged creature mesh (Mesh2Motion / UniMate)."""
        return json.dumps(
            svc.generate_animation(
                rigged_mesh_path,
                output_path,
                clips=clips,
                body_plan=body_plan,
                loop=loop,
                in_place=in_place,
                duration_seconds=duration_seconds,
                seed=seed,
                model=model,
            ),
            indent=2,
        )

    @mcp.tool()
    def generate_music(
        prompt: str,
        output_path: str,
        duration_seconds: float = 30.0,
        mood: str = "",
        bpm: int = 110,
        loop: bool = True,
        seed: int | None = None,
        model: str = "",
    ) -> str:
        """Generate looping background music or ambient tracks on Colab (ACE-Step)."""
        return json.dumps(
            svc.generate_music(
                prompt,
                output_path,
                duration_seconds=duration_seconds,
                mood=mood,
                bpm=bpm,
                loop=loop,
                seed=seed,
                model=model,
            ),
            indent=2,
        )

    @mcp.tool()
    def generate_sfx(
        prompt: str,
        output_path: str,
        duration_seconds: float = 2.0,
        variations: int = 1,
        loop: bool = False,
        seed: int | None = None,
        model: str = "",
    ) -> str:
        """Generate gameplay sound effects, animal vocalizations, or tool impacts on Colab (Stable Audio Open)."""
        return json.dumps(
            svc.generate_sfx(
                prompt,
                output_path,
                duration_seconds=duration_seconds,
                variations=variations,
                loop=loop,
                seed=seed,
                model=model,
            ),
            indent=2,
        )

    @mcp.tool()
    def refine_asset(
        source_asset: str,
        output_path: str,
        instructions: str,
        workload: str = "mesh",
        seed: int | None = None,
        model: str = "",
    ) -> str:
        """Refine a previously generated asset while preserving parent provenance."""
        return json.dumps(
            svc.refine_asset(
                source_asset,
                output_path,
                instructions,
                workload=workload,
                seed=seed,
                model=model,
            ),
            indent=2,
        )

    return mcp


def main() -> None:
    mcp = build_mcp_server()
    mcp.run(transport="stdio")


if __name__ == "__main__":
    main()
