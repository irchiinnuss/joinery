"""Google Colab GPU worker HTTP server for Joinery Asset Factory.

Runs inside a user-managed Google Colab runtime (or locally in tests), detects
the active GPU and VRAM, caches weights and finished outputs on Google Drive,
enforces bearer-token auth, deduplicates identical requests, and dispatches
workloads to pluggable adapters (ComfyUI/FLUX, TRELLIS.2, UniRig, Mesh2Motion,
UniMate, ACE-Step, Stable Audio Open).
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import secrets
import subprocess
import threading
import time
import urllib.parse
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any


def detect_gpu() -> dict[str, Any]:
    """Detect NVIDIA GPU model and VRAM via nvidia-smi (or env override for testing)."""
    if os.environ.get("ASSET_FACTORY_MOCK_GPU_VRAM_GB"):
        return {
            "available": True,
            "name": os.environ.get("ASSET_FACTORY_MOCK_GPU_NAME", "NVIDIA L4"),
            "vram_gb": float(os.environ["ASSET_FACTORY_MOCK_GPU_VRAM_GB"]),
        }
    try:
        out = subprocess.check_output(
            ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
            text=True,
            timeout=5,
        ).strip()
        if out:
            line = out.splitlines()[0]
            name, mem_mib = [p.strip() for p in line.split(",", 1)]
            return {"available": True, "name": name, "vram_gb": round(float(mem_mib) / 1024.0, 1)}
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    return {"available": False, "name": "CPU", "vram_gb": 0.0}


@dataclass
class JobRecord:
    job_id: str
    request_hash: str
    workload: str
    model: str
    status: str = "queued"  # queued | running | completed | failed | cancelled
    progress: float = 0.0
    stage: str = "queued"
    error: str = ""
    seed: int | None = None
    compute_seconds: float = 0.0
    workflow_version: str = "0.1.0"
    gpu: dict[str, Any] = field(default_factory=dict)
    artifacts: list[dict[str, Any]] = field(default_factory=list)
    cancel_event: threading.Event = field(default_factory=threading.Event)


AdapterFn = Callable[[JobRecord, dict[str, Any], Path], list[Path]]


class WorkerState:
    """Thread-safe job queue, Drive cache, and pluggable pipeline adapters."""

    def __init__(
        self,
        cache_dir: Path,
        auth_token: str,
        *,
        gpu: dict[str, Any] | None = None,
        adapter: AdapterFn | None = None,
    ) -> None:
        self.cache_dir = cache_dir.resolve()
        self.weights_dir = self.cache_dir / "weights"
        self.outputs_dir = self.cache_dir / "outputs"
        self.weights_dir.mkdir(parents=True, exist_ok=True)
        self.outputs_dir.mkdir(parents=True, exist_ok=True)
        self.auth_token = auth_token
        self.gpu = gpu if gpu is not None else detect_gpu()
        self.adapter = adapter
        self._lock = threading.Lock()
        self.jobs: dict[str, JobRecord] = {}
        self.by_hash: dict[str, str] = {}
        self.loaded_pipelines: list[str] = []

    def check_token(self, header: str) -> bool:
        if not header.startswith("Bearer "):
            return False
        supplied = header[len("Bearer ") :].strip()
        return hmac.compare_digest(supplied, self.auth_token)

    def health(self) -> dict[str, Any]:
        with self._lock:
            active = sum(1 for j in self.jobs.values() if j.status in {"queued", "running"})
            pipelines = list(self.loaded_pipelines)
        return {
            "ok": True,
            "gpu": self.gpu,
            "drive_cache": {
                "path": str(self.cache_dir),
                "persistent": True,
            },
            "loaded_pipelines": pipelines,
            "active_jobs": active,
        }

    def submit(self, payload: dict[str, Any]) -> dict[str, Any]:
        req_hash = str(payload.get("request_hash", "")) or uuid.uuid4().hex
        with self._lock:
            if req_hash in self.by_hash:
                existing = self.jobs.get(self.by_hash[req_hash])
                if existing and existing.status in {"queued", "running", "completed"}:
                    return {
                        "job_id": existing.job_id,
                        "status": existing.status,
                        "cached": True,
                    }
            job_id = f"af-{uuid.uuid4().hex[:12]}"
            job = JobRecord(
                job_id=job_id,
                request_hash=req_hash,
                workload=str(payload.get("workload", "")),
                model=str(payload.get("model", "")),
                seed=payload.get("seed"),
                gpu=dict(self.gpu),
            )
            self.jobs[job_id] = job
            self.by_hash[req_hash] = job_id

        thread = threading.Thread(target=self._run_job, args=(job, payload), daemon=True)
        thread.start()
        return {"job_id": job_id, "status": "queued", "cached": False}

    def _run_job(self, job: JobRecord, payload: dict[str, Any]) -> None:
        started = time.monotonic()
        job.status = "running"
        job.stage = f"running {job.model}"
        job.progress = 0.1
        out_dir = self.outputs_dir / job.job_id
        out_dir.mkdir(parents=True, exist_ok=True)
        try:
            if job.cancel_event.is_set():
                job.status = "cancelled"
                job.stage = "cancelled"
                return
            if self.adapter is None:
                raise RuntimeError(
                    f"No local pipeline adapter registered for '{job.model}'. "
                    "Start the worker from Joinery_Asset_Factory_Colab.ipynb with the pipeline enabled."
                )
            paths = self.adapter(job, payload, out_dir)
            if job.cancel_event.is_set():
                job.status = "cancelled"
                job.stage = "cancelled"
                return
            artifacts: list[dict[str, Any]] = []
            for p in paths:
                digest = hashlib.sha256(p.read_bytes()).hexdigest()
                artifacts.append({"name": p.name, "sha256": digest, "bytes": p.stat().st_size})
            job.artifacts = artifacts
            job.progress = 1.0
            job.stage = "completed"
            job.status = "completed"
        except Exception as exc:  # noqa: BLE001
            job.status = "failed"
            job.stage = "failed"
            job.error = str(exc)
        finally:
            job.compute_seconds = round(time.monotonic() - started, 3)

    def status(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            job = self.jobs.get(job_id)
        if job is None:
            return None
        return {
            "job_id": job.job_id,
            "workload": job.workload,
            "model": job.model,
            "status": job.status,
            "progress": job.progress,
            "stage": job.stage,
            "error": job.error,
            "seed": job.seed,
            "compute_seconds": job.compute_seconds,
            "workflow_version": job.workflow_version,
            "gpu": job.gpu,
            "artifacts": job.artifacts,
        }

    def cancel(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            job = self.jobs.get(job_id)
        if job is None:
            return None
        job.cancel_event.set()
        if job.status in {"queued", "running"}:
            job.status = "cancelled"
            job.stage = "cancelled"
        return {"job_id": job.job_id, "status": job.status}

    def artifact_path(self, job_id: str, name: str) -> Path | None:
        clean = Path(name).name
        if not clean or clean != name:
            return None
        path = (self.outputs_dir / job_id / clean).resolve()
        try:
            path.relative_to(self.outputs_dir)
        except ValueError:
            return None
        return path if path.is_file() else None


def make_server(
    host: str,
    port: int,
    state: WorkerState,
) -> ThreadingHTTPServer:
    """Build a threaded HTTP server serving the Colab Asset Factory API."""

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: object) -> None:
            return

        def _send_json(self, status: int, payload: dict[str, Any]) -> None:
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def _auth(self) -> bool:
            if not state.check_token(self.headers.get("Authorization", "")):
                self._send_json(HTTPStatus.UNAUTHORIZED, {"error": "Invalid or missing bearer token."})
                return False
            return True

        def do_GET(self) -> None:
            if not self._auth():
                return
            path = urllib.parse.urlparse(self.path).path
            if path == "/health":
                self._send_json(HTTPStatus.OK, state.health())
                return
            parts = [p for p in path.split("/") if p]
            if len(parts) == 2 and parts[0] == "jobs":
                info = state.status(urllib.parse.unquote(parts[1]))
                if info is None:
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": "Job not found."})
                else:
                    self._send_json(HTTPStatus.OK, info)
                return
            if len(parts) == 4 and parts[0] == "jobs" and parts[2] == "artifacts":
                art = state.artifact_path(
                    urllib.parse.unquote(parts[1]),
                    urllib.parse.unquote(parts[3]),
                )
                if art is None:
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": "Artifact not found."})
                    return
                raw = art.read_bytes()
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
                return
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found."})

        def do_POST(self) -> None:
            if not self._auth():
                return
            path = urllib.parse.urlparse(self.path).path
            length = int(self.headers.get("Content-Length", "0") or "0")
            body = json.loads(self.rfile.read(length).decode("utf-8")) if length > 0 else {}
            if path == "/jobs":
                self._send_json(HTTPStatus.ACCEPTED, state.submit(body))
                return
            parts = [p for p in path.split("/") if p]
            if len(parts) == 3 and parts[0] == "jobs" and parts[2] == "cancel":
                res = state.cancel(urllib.parse.unquote(parts[1]))
                if res is None:
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": "Job not found."})
                else:
                    self._send_json(HTTPStatus.OK, res)
                return
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found."})

    return ThreadingHTTPServer((host, port), Handler)


def main() -> None:
    from adapters import PipelineRegistry  # local sibling module

    port = int(os.environ.get("ASSET_FACTORY_PORT", "8765"))
    cache = Path(os.environ.get("ASSET_FACTORY_CACHE_DIR", "/content/drive/MyDrive/joinery-asset-factory"))
    token = os.environ.get("ASSET_FACTORY_AUTH_TOKEN") or secrets.token_urlsafe(32)
    registry = PipelineRegistry.from_env(cache)
    state = WorkerState(cache, token, adapter=registry)
    state.loaded_pipelines = registry.loaded_names()
    server = make_server("0.0.0.0", port, state)
    print(f"Joinery Asset Factory Colab Worker listening on :{port}")
    print(f"GPU: {state.gpu['name']} ({state.gpu['vram_gb']} GB VRAM)")
    print(f"Enabled pipelines: {', '.join(state.loaded_pipelines) or 'none'}")
    print(f"Auth token: {token}")
    server.serve_forever()


if __name__ == "__main__":
    main()
