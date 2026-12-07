"""Pluggable Colab GPU model adapters for Joinery Asset Factory.

Each adapter loads its underlying model lazily on first request so a Colab
runtime only allocates VRAM for the pipelines the user actually enabled.
"""

from __future__ import annotations

import base64
import json
import os
import subprocess
import urllib.request
from pathlib import Path
from typing import Any


def _env_flag(name: str, default: bool = False) -> bool:
    raw = os.environ.get(name, "").strip().lower()
    if not raw:
        return default
    return raw in {"1", "true", "yes", "on"}


class PipelineRegistry:
    """Dispatches worker jobs to enabled Colab pipelines (FLUX, TRELLIS.2, UniRig, ACE-Step, Stable Audio)."""

    def __init__(self, weights_dir: Path, enabled: set[str], comfyui_url: str = "") -> None:
        self.weights_dir = weights_dir
        self.enabled = enabled
        self.comfyui_url = comfyui_url.rstrip("/")
        self._flux_pipe: Any = None
        self._audio_pipe: Any = None

    @classmethod
    def from_env(cls, cache_dir: Path) -> PipelineRegistry:
        enabled: set[str] = set()
        if _env_flag("ASSET_FACTORY_ENABLE_FLUX", True):
            enabled.add("flux")
        if _env_flag("ASSET_FACTORY_ENABLE_TRELLIS2", True):
            enabled.add("trellis2")
        if _env_flag("ASSET_FACTORY_ENABLE_UNIRIG", True):
            enabled.add("unirig")
        if _env_flag("ASSET_FACTORY_ENABLE_ACE_STEP", True):
            enabled.add("ace_step")
        if _env_flag("ASSET_FACTORY_ENABLE_STABLE_AUDIO", True):
            enabled.add("stable_audio")
        comfyui_url = os.environ.get("ASSET_FACTORY_COMFYUI_URL", "").strip()
        return cls(cache_dir / "weights", enabled, comfyui_url=comfyui_url)

    def loaded_names(self) -> list[str]:
        return sorted(self.enabled)

    def __call__(self, job: Any, payload: dict[str, Any], out_dir: Path) -> list[Path]:
        workload = str(payload.get("workload", "")).lower()
        model = str(payload.get("model", "")).lower()
        if workload in {"concept", "texture", "sprite", "image"} or "flux" in model:
            if "flux" not in self.enabled:
                raise RuntimeError("FLUX pipeline is disabled on this Colab worker (set ASSET_FACTORY_ENABLE_FLUX=1).")
            return self._run_flux(job, payload, out_dir)
        if workload in {"mesh", "3d", "prop"} or any(k in model for k in ("trellis", "hunyuan", "triposr")):
            if "trellis2" not in self.enabled:
                raise RuntimeError("3D mesh pipeline is disabled on this Colab worker (set ASSET_FACTORY_ENABLE_TRELLIS2=1).")
            return self._run_mesh_3d(job, payload, out_dir)
        if workload in {"rig", "animate", "animation"} or any(k in model for k in ("unirig", "rigify", "mesh2motion", "unimate")):
            if "unirig" not in self.enabled:
                raise RuntimeError("Rigging/animation pipeline is disabled on this Colab worker (set ASSET_FACTORY_ENABLE_UNIRIG=1).")
            return self._run_rig_or_anim(job, payload, out_dir)
        if workload in {"music", "bgm"} or any(k in model for k in ("ace-step", "musicgen")):
            if "ace_step" not in self.enabled:
                raise RuntimeError("Music pipeline is disabled on this Colab worker (set ASSET_FACTORY_ENABLE_ACE_STEP=1).")
            return self._run_music(job, payload, out_dir)
        if workload in {"sfx", "audio"} or any(k in model for k in ("stable-audio", "audiogen")):
            if "stable_audio" not in self.enabled:
                raise RuntimeError("SFX pipeline is disabled on this Colab worker (set ASSET_FACTORY_ENABLE_STABLE_AUDIO=1).")
            return self._run_sfx(job, payload, out_dir)
        raise RuntimeError(f"Unsupported workload '{workload}' / model '{model}' in Colab PipelineRegistry.")

    def _run_flux(self, job: Any, payload: dict[str, Any], out_dir: Path) -> list[Path]:
        prompt = str(payload.get("prompt", "game asset concept art"))
        width = int(payload.get("width", 1024))
        height = int(payload.get("height", 1024))
        seed = payload.get("seed")
        out_path = out_dir / "output.png"

        if self.comfyui_url:
            job.stage = "submitting to ComfyUI"
            req = urllib.request.Request(
                f"{self.comfyui_url}/prompt",
                data=json.dumps({"prompt": payload.get("comfy_workflow") or {"prompt": prompt, "width": width, "height": height, "seed": seed}}).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=120) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            if "image_b64" in data:
                out_path.write_bytes(base64.b64decode(data["image_b64"]))
                return [out_path]

        job.stage = "loading FLUX diffusers pipeline"
        import torch  # type: ignore[import-not-found]
        from diffusers import FluxPipeline  # type: ignore[import-not-found]

        if self._flux_pipe is None:
            repo_id = "black-forest-labs/FLUX.1-schnell" if "schnell" in str(payload.get("model", "schnell")) else "black-forest-labs/FLUX.1-dev"
            self._flux_pipe = FluxPipeline.from_pretrained(
                repo_id,
                torch_dtype=torch.bfloat16,
                cache_dir=str(self.weights_dir),
            )
            self._flux_pipe.enable_model_cpu_offload()
        job.progress = 0.5
        job.stage = "generating image"
        generator = torch.Generator("cpu").manual_seed(int(seed)) if seed is not None else None
        result = self._flux_pipe(
            prompt=prompt,
            width=width,
            height=height,
            num_inference_steps=4 if "schnell" in str(payload.get("model", "schnell")) else 24,
            guidance_scale=0.0 if "schnell" in str(payload.get("model", "schnell")) else 3.5,
            generator=generator,
        )
        result.images[0].save(out_path)
        return [out_path]

    def _run_mesh_3d(self, job: Any, payload: dict[str, Any], out_dir: Path) -> list[Path]:
        out_path = out_dir / "model.glb"
        cli = os.environ.get("ASSET_FACTORY_TRELLIS_CMD", "python3 /content/TRELLIS/infer_glb.py")
        cmd = [*cli.split(), "--output", str(out_path)]
        if payload.get("prompt"):
            cmd.extend(["--prompt", str(payload["prompt"])])
        if payload.get("reference_image"):
            cmd.extend(["--image", str(payload["reference_image"])])
        if payload.get("target_triangles"):
            cmd.extend(["--triangles", str(payload["target_triangles"])])
        job.stage = "running 3D mesh generator"
        job.progress = 0.4
        subprocess.run(cmd, check=True, timeout=600)
        if not out_path.is_file():
            raise RuntimeError(f"3D generator exited cleanly but did not produce {out_path.name}.")
        return [out_path]

    def _run_rig_or_anim(self, job: Any, payload: dict[str, Any], out_dir: Path) -> list[Path]:
        out_path = out_dir / "rigged.glb"
        cli = os.environ.get("ASSET_FACTORY_UNIRIG_CMD", "python3 /content/UniRig/infer_rig.py")
        cmd = [*cli.split(), "--output", str(out_path)]
        if payload.get("input_mesh"):
            cmd.extend(["--input", str(payload["input_mesh"])])
        if payload.get("archetype"):
            cmd.extend(["--archetype", str(payload["archetype"])])
        if payload.get("action"):
            cmd.extend(["--action", str(payload["action"])])
        job.stage = "running rigging/animation pipeline"
        job.progress = 0.4
        subprocess.run(cmd, check=True, timeout=600)
        if not out_path.is_file():
            raise RuntimeError(f"Rigging pipeline exited cleanly but did not produce {out_path.name}.")
        return [out_path]

    def _run_music(self, job: Any, payload: dict[str, Any], out_dir: Path) -> list[Path]:
        out_path = out_dir / "music.wav"
        cli = os.environ.get("ASSET_FACTORY_ACE_STEP_CMD", "python3 /content/ACE-Step/infer.py")
        cmd = [
            *cli.split(),
            "--prompt",
            str(payload.get("prompt", "ambient game loop")),
            "--duration",
            str(payload.get("duration_s", 30.0)),
            "--output",
            str(out_path),
        ]
        job.stage = "generating music with ACE-Step"
        job.progress = 0.4
        subprocess.run(cmd, check=True, timeout=600)
        if not out_path.is_file():
            raise RuntimeError(f"Music pipeline did not produce {out_path.name}.")
        return [out_path]

    def _run_sfx(self, job: Any, payload: dict[str, Any], out_dir: Path) -> list[Path]:
        out_path = out_dir / "sfx.wav"
        job.stage = "loading Stable Audio Open"
        import torch
        from diffusers import StableAudioPipeline
        from scipy.io import wavfile  # type: ignore[import-untyped]

        if self._audio_pipe is None:
            self._audio_pipe = StableAudioPipeline.from_pretrained(
                "stabilityai/stable-audio-open-1.0",
                torch_dtype=torch.float16,
                cache_dir=str(self.weights_dir),
            ).to("cuda")
        job.progress = 0.5
        job.stage = "generating sound effect"
        duration = float(payload.get("duration_s", 4.0))
        seed = payload.get("seed")
        generator = torch.Generator("cuda").manual_seed(int(seed)) if seed is not None else None
        audio = self._audio_pipe(
            prompt=str(payload.get("prompt", "short game sound effect")),
            audio_end_in_s=duration,
            num_inference_steps=50,
            generator=generator,
        ).audios[0]
        arr = audio.T.float().cpu().numpy()
        wavfile.write(str(out_path), self._audio_pipe.vae.sampling_rate, arr)
        return [out_path]
