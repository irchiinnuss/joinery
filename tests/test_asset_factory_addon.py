"""End-to-end integration tests for the Joinery Asset Factory generative add-on."""

from __future__ import annotations

import json
import math
import struct
import threading
import time
import wave
import zlib
from pathlib import Path
from typing import Any

import pytest

from addons.asset_factory.colab.worker_server import JobRecord, WorkerState, make_server
from addons.asset_factory.provenance import provenance_path_for
from addons.asset_factory.server import AssetFactoryService
from joinery import addons, hook
from joinery.policy import Severity

MANIFEST_PATH = (
    Path(__file__).resolve().parent.parent / "addons" / "asset_factory" / "addon.json"
)


# --- Synthetic valid asset builders (PNG, GLB v2, WAV) for offline tests ---


def _png_chunk(kind: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(kind + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", crc)


def _make_png(width: int = 8, height: int = 8, *, alpha: bool = False) -> bytes:
    color_type = 6 if alpha else 2
    ihdr = struct.pack(">IIBBBBB", width, height, 8, color_type, 0, 0, 0)
    bpp = 4 if alpha else 3
    row = bytes([120, 180, 90, 255][:bpp] * width)
    raw = b"".join(b"\x00" + row for _ in range(height))
    return (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", zlib.compress(raw))
        + _png_chunk(b"IEND", b"")
    )


def _make_glb(
    *,
    triangles: int = 120,
    materials: int = 1,
    rigged: bool = False,
    clips: list[str] | None = None,
) -> bytes:
    attrs: dict[str, int] = {"POSITION": 0}
    if rigged:
        attrs["JOINTS_0"] = 1
        attrs["WEIGHTS_0"] = 2
    doc: dict[str, Any] = {
        "asset": {"version": "2.0"},
        "accessors": [
            {"count": triangles * 3, "componentType": 5126, "type": "VEC3"},
            {"count": triangles * 3, "componentType": 5121, "type": "VEC4"},
            {"count": triangles * 3, "componentType": 5126, "type": "VEC4"},
        ],
        "meshes": [{"name": "Mesh", "primitives": [{"attributes": attrs}]}],
        "materials": [{"name": f"Mat{i}"} for i in range(materials)],
    }
    if rigged:
        doc["skins"] = [{"name": "CreatureRig", "joints": [0, 1, 2, 3, 4, 5]}]
    if clips:
        doc["animations"] = [{"name": c, "channels": [], "samplers": []} for c in clips]
    chunk = json.dumps(doc).encode("utf-8")
    pad = (4 - len(chunk) % 4) % 4
    chunk += b" " * pad
    total = 12 + 8 + len(chunk)
    return (
        struct.pack("<4sII", b"glTF", 2, total)
        + struct.pack("<II", len(chunk), 0x4E4F534A)
        + chunk
    )


def _make_wav(
    path: Path,
    *,
    duration: float = 0.5,
    sample_rate: int = 22050,
    amplitude: float = 0.4,
) -> None:
    n = int(duration * sample_rate)
    # Exact integer number of cycles so start & end cross zero smoothly (seamless loop).
    cycles = max(1, round(220.0 * duration))
    samples = [
        int(32767 * amplitude * math.sin(2.0 * math.pi * cycles * i / n))
        for i in range(n)
    ]
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(struct.pack(f"<{n}h", *samples))


def _fake_adapter(job: JobRecord, payload: dict[str, Any], out_dir: Path) -> list[Path]:
    params = payload.get("parameters", {})
    if job.workload == "image":
        p = out_dir / "image.png"
        p.write_bytes(_make_png(alpha=bool(params.get("transparent_background"))))
        return [p]
    if job.workload == "texture":
        p = out_dir / "albedo.png"
        p.write_bytes(_make_png(alpha=False))
        return [p]
    if job.workload == "mesh":
        p = out_dir / "prop.glb"
        p.write_bytes(_make_glb(triangles=1500, materials=2, rigged=False))
        return [p]
    if job.workload == "rig":
        p = out_dir / "rigged.glb"
        p.write_bytes(_make_glb(triangles=3200, materials=2, rigged=True))
        return [p]
    if job.workload == "animation":
        p = out_dir / "animated.glb"
        clips = list(params.get("clips") or ["idle", "walk", "run", "attack"])
        p.write_bytes(_make_glb(triangles=3200, materials=2, rigged=True, clips=clips))
        return [p]
    if job.workload in {"music", "sfx"}:
        p = out_dir / f"{job.workload}.wav"
        _make_wav(p, duration=0.5)
        return [p]
    raise RuntimeError(f"Unsupported workload {job.workload}")


def _wait_completed(svc: AssetFactoryService, job_id: str) -> dict[str, Any]:
    for _ in range(100):
        st = svc.job_status(job_id)
        if st.get("status") in {"completed", "failed", "cancelled"}:
            return st
        time.sleep(0.02)
    raise AssertionError(f"Job {job_id} did not finish in time")


@pytest.fixture()
def project(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    proj = tmp_path / "yard_game"
    proj.mkdir()
    (proj / "project.godot").write_text(
        '[application]\nconfig/name="Yard Day"\n', encoding="utf-8"
    )
    (proj / "joinery.toml").write_text(
        'name = "Yard Day"\n[tools]\nenabled = ["godot", "blender", "krita"]\n',
        encoding="utf-8",
    )
    (proj / "art_bible.md").write_text(
        "# Art Bible\nStylized warm suburban yard palette.\n", encoding="utf-8"
    )
    monkeypatch.setenv("JOINERY_SECRET_STORE", "file")
    monkeypatch.setenv("JOINERY_ADDON_SECRETS_FILE", str(tmp_path / "secrets.json"))
    # Ensure we are acting as the user, not inside an agent session.
    for var in (
        "CLAUDECODE",
        "CODEX_SANDBOX",
        "GEMINI_CLI",
        "OPENCODE",
        "JOINERY_AGENT",
    ):
        monkeypatch.delenv(var, raising=False)
    return proj


@pytest.fixture()
def colab_worker(tmp_path: Path):
    def _start(
        *, vram_gb: float = 24.0, gpu_name: str = "NVIDIA L4", adapter=_fake_adapter
    ):
        token = "test-colab-bearer-token-123"
        state = WorkerState(
            tmp_path / "drive_cache",
            token,
            gpu={"available": True, "name": gpu_name, "vram_gb": vram_gb},
            adapter=adapter,
        )
        srv = make_server("127.0.0.1", 0, state)
        port = srv.server_address[1]
        thread = threading.Thread(target=srv.serve_forever, daemon=True)
        thread.start()
        return srv, state, f"http://127.0.0.1:{port}", token

    running = []

    def factory(**kwargs):
        item = _start(**kwargs)
        running.append(item[0])
        return item

    yield factory
    for srv in running:
        srv.shutdown()
        srv.server_close()


def test_manifest_validates_and_integrates_with_joinery_lifecycle(
    project: Path,
) -> None:
    manifest = addons.load_manifest(MANIFEST_PATH)
    assert manifest.id == "joinery.asset-factory"
    assert manifest.kind == "generative"
    assert manifest.server == "asset-factory"
    assert "generate_mesh" in manifest.generative_tools

    # Install as user -> enables generative tools for this project.
    installed = addons.install(project, MANIFEST_PATH, installed_by="tester")
    assert installed["installed"] is True
    assert installed["enabled"] is True

    # Configure endpoint + secret token; token must stay out of joinery.toml.
    cfg = addons.configure(
        project,
        manifest.id,
        {
            "endpoint_url": "https://demo.trycloudflare.com",
            "auth_token": "super-secret-token",
        },
    )
    assert "auth_token" in cfg["set"]
    assert "super-secret-token" not in (project / "joinery.toml").read_text(
        encoding="utf-8"
    )
    env = addons.entry_env(project, manifest.id)
    assert env["ASSET_FACTORY_ENDPOINT_URL"] == "https://demo.trycloudflare.com"
    assert env["ASSET_FACTORY_AUTH_TOKEN"] == "super-secret-token"

    # While active, Joinery's hook allows the declared generative tools.
    assert hook.mcp_violation("asset-factory", "generate_mesh", project, {}) is None

    # Disabling immediately revokes generation permissions (Rule Zero stop).
    addons.set_enabled(project, manifest.id, False)
    verdict = hook.mcp_violation("asset-factory", "generate_mesh", project, {})
    assert verdict is not None and verdict.severity is Severity.STOP

    # Removing forgets secrets without harming existing project files.
    addons.remove(project, manifest.id)
    assert addons.load_secrets(project, manifest.id) == {}


def test_full_yard_restoration_pipeline_and_offline_usability(
    project: Path, colab_worker
) -> None:
    srv, _state, url, token = colab_worker(vram_gb=24.0, gpu_name="NVIDIA L4")
    svc = AssetFactoryService(project, endpoint_url=url, auth_token=token)

    status = svc.factory_status()
    assert status["connected"] is True
    assert status["gpu"]["name"] == "NVIDIA L4"

    # 1. Garden prop: reference image -> textured GLB mesh
    ref_job = svc.generate_image(
        "Stylized vintage watering can",
        "art/generated/asset-factory/watering_can_ref.png",
        transparent_background=True,
        seed=42,
    )
    assert ref_job["ok"] is True
    assert _wait_completed(svc, ref_job["job_id"])["status"] == "completed"
    ref_res = svc.job_result(ref_job["job_id"])
    assert ref_res["ok"] is True and ref_res["validation_passed"] is True

    prop_job = svc.generate_mesh(
        "art/generated/asset-factory/watering_can_ref.png",
        "art/generated/asset-factory/watering_can.glb",
        max_triangles=5000,
        seed=42,
    )
    assert prop_job["ok"] is True
    assert _wait_completed(svc, prop_job["job_id"])["status"] == "completed"
    prop_res = svc.job_result(prop_job["job_id"])
    assert prop_res["ok"] is True and prop_res["validation_passed"] is True
    assert prop_res["origin"] == "custom-tool"

    # 2. Stylized raccoon: mesh -> quadruped rig -> idle/walk/run/attack animations
    rac_mesh = svc.generate_mesh(
        "art/generated/asset-factory/watering_can_ref.png",
        "art/generated/asset-factory/raccoon.glb",
        prompt="Stylized backyard raccoon",
    )
    assert _wait_completed(svc, rac_mesh["job_id"])["status"] == "completed"
    assert svc.job_result(rac_mesh["job_id"])["validation_passed"] is True

    rac_rig = svc.rig_character(
        "art/generated/asset-factory/raccoon.glb",
        "art/generated/asset-factory/raccoon_rigged.glb",
        body_plan="quadruped",
    )
    assert _wait_completed(svc, rac_rig["job_id"])["status"] == "completed"
    assert svc.job_result(rac_rig["job_id"])["validation_passed"] is True

    rac_anim = svc.generate_animation(
        "art/generated/asset-factory/raccoon_rigged.glb",
        "art/generated/asset-factory/raccoon_animated.glb",
        clips=["idle", "walk", "run", "attack"],
    )
    assert _wait_completed(svc, rac_anim["job_id"])["status"] == "completed"
    anim_res = svc.job_result(rac_anim["job_id"])
    assert anim_res["ok"] is True and anim_res["validation_passed"] is True
    assert anim_res["files"][0]["validation"]["animations"] == [
        "idle",
        "walk",
        "run",
        "attack",
    ]

    # 3. Seamless ground texture, looping music, and gameplay SFX
    tex = svc.generate_texture(
        "Stylized clover lawn", "art/generated/asset-factory/lawn.png", seamless=True
    )
    assert _wait_completed(svc, tex["job_id"])["status"] == "completed"
    assert svc.job_result(tex["job_id"])["validation_passed"] is True

    music = svc.generate_music(
        "Upbeat backyard acoustic theme",
        "audio/generated/asset-factory/yard_loop.wav",
        loop=True,
    )
    assert _wait_completed(svc, music["job_id"])["status"] == "completed"
    assert svc.job_result(music["job_id"])["validation_passed"] is True

    sfx = svc.generate_sfx(
        "Hedge trimmer snip", "audio/generated/asset-factory/snip.wav"
    )
    assert _wait_completed(svc, sfx["job_id"])["status"] == "completed"
    assert svc.job_result(sfx["job_id"])["validation_passed"] is True

    # 4. Disconnect Colab runtime: status reports offline cleanly, accepted files + provenance stay usable!
    srv.shutdown()
    srv.server_close()
    offline = svc.factory_status()
    assert offline["connected"] is False
    assert offline["offline_project_usable"] is True
    anim_file = project / "art/generated/asset-factory/raccoon_animated.glb"
    prov_file = provenance_path_for(anim_file)
    assert anim_file.is_file() and prov_file.is_file()
    prov = json.loads(prov_file.read_text(encoding="utf-8"))
    assert prov["origin"] == "custom-tool"
    assert prov["generative"] is True
    assert prov["model"]["licence"] == "MIT"


def test_vram_gating_commercial_filter_dedupe_paths_and_cancel(
    project: Path, colab_worker
) -> None:
    # 16 GB T4 runtime: TRELLIS.2 (20 GB min) must be rejected; TripoSR (8 GB min) succeeds.
    _srv, _state, url, token = colab_worker(vram_gb=16.0, gpu_name="NVIDIA Tesla T4")
    svc = AssetFactoryService(
        project, endpoint_url=url, auth_token=token, commercial_only=True
    )

    ref = project / "art/generated/asset-factory/ref.png"
    ref.parent.mkdir(parents=True, exist_ok=True)
    ref.write_bytes(_make_png())

    too_big = svc.generate_mesh(
        "art/generated/asset-factory/ref.png",
        "art/generated/asset-factory/prop.glb",
        model="trellis-2",
    )
    assert too_big["ok"] is False
    assert "20 GB VRAM" in too_big["error"]

    # Commercial-safe mode blocks non-commercial flux-dev.
    blocked_nc = svc.generate_image(
        "Garden gnome",
        "art/generated/asset-factory/gnome.png",
        model="flux-dev",
    )
    assert blocked_nc["ok"] is False
    assert "non-commercial" in blocked_nc["error"]

    # Path confinement refuses writes outside declared globs.
    escaped = svc.generate_image("Bad path", "game/player.gd", model="flux-schnell")
    assert escaped["ok"] is False
    assert "must be under" in escaped["error"]

    # Deduplication reuses identical requests without running twice.
    first = svc.generate_mesh(
        "art/generated/asset-factory/ref.png",
        "art/generated/asset-factory/prop_t4.glb",
        model="triposr",
        seed=7,
    )
    second = svc.generate_mesh(
        "art/generated/asset-factory/ref.png",
        "art/generated/asset-factory/prop_t4.glb",
        model="triposr",
        seed=7,
    )
    assert first["ok"] is True and second["ok"] is True
    assert second["deduplicated"] is True
    assert second["job_id"] == first["job_id"]

    # Cancellation works cleanly.
    cancelled = svc.job_cancel(first["job_id"])
    assert cancelled["ok"] is True


def test_the_assets_listing_names_the_add_on_and_hides_sidecars(
    project: Path, colab_worker
) -> None:
    from joinery import workspace

    _srv, _state, url, token = colab_worker(vram_gb=24.0, gpu_name="NVIDIA L4")
    svc = AssetFactoryService(project, endpoint_url=url, auth_token=token)
    image = svc.generate_image(
        "Stylized backyard raccoon turnaround",
        "art/generated/asset-factory/raccoon.png",
        seed=11,
    )
    assert _wait_completed(svc, image["job_id"])["status"] == "completed"
    assert svc.job_result(image["job_id"])["ok"] is True
    mesh = svc.generate_mesh(
        "art/generated/asset-factory/raccoon.png",
        "art/generated/asset-factory/raccoon_prop.glb",
        seed=12,
    )
    assert _wait_completed(svc, mesh["job_id"])["status"] == "completed"
    assert svc.job_result(mesh["job_id"])["ok"] is True

    by_path = {a["path"]: a for a in workspace.index(project)["assets"]}
    # Provenance sidecars are records, not assets.
    assert not any(p.endswith(".provenance.json") for p in by_path)
    picture = by_path["art/generated/asset-factory/raccoon.png"]
    assert picture["tool"] == "asset-factory"
    assert "FLUX.1" in picture["generated_by"]
    # The origin comes from joinery.lock alone, never from a sidecar.
    assert picture["origin"] == "unrecorded"
    model = by_path["art/generated/asset-factory/raccoon_prop.glb"]
    assert model["kind"] == "model"
    assert "TRELLIS.2" in model["generated_by"]
