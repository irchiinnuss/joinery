"""Spike measurements for the Godot-rendered scene view. Not product code.

    python3 bench.py <godot-binary> <project-copy> <out-dir>

Writes <out-dir>/godot.json (every number in design/scene/notes.md) and one capture
per scene and mode under <out-dir>/authored and <out-dir>/run.
"""

from __future__ import annotations

import json
import statistics
import subprocess
import sys
import time
from pathlib import Path

from client import View

BINARY, PROJECT, OUT = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3])
SMALL = (480, 300)


def scenes() -> list[str]:
    found = []
    for path in sorted(PROJECT.rglob("*.tscn")):
        rel = path.relative_to(PROJECT).as_posix()
        if rel.startswith((".godot/", ".joinery/", "addons/", "res:")):
            continue
        found.append("res://" + rel)
    return found


def front() -> str:
    asn = subprocess.run(["lsappinfo", "front"], capture_output=True, text=True).stdout.strip()
    out = subprocess.run(["lsappinfo", "info", "-only", "name", asn], capture_output=True, text=True).stdout
    return out.split("\n")[0].strip()


def app_type(pid: int) -> str:
    """How macOS lists the process: "UIElement" has no Dock icon and no menu bar."""
    listing = subprocess.run(["lsappinfo", "list"], capture_output=True, text=True).stdout
    for line in listing.splitlines():
        if line.strip().startswith(f"pid = {pid} "):
            return line.split("type=")[1].split()[0].strip('"') if "type=" in line else "?"
    return "not listed"


def usage(pid: int) -> tuple[float, float]:
    out = subprocess.run(["ps", "-o", "%cpu=,rss=", "-p", str(pid)], capture_output=True, text=True).stdout.split()
    return float(out[0]), int(out[1]) / 1024


def stats(values: list[float]) -> dict[str, float]:
    ordered = sorted(values)
    return {
        "median": round(statistics.median(ordered), 1),
        "p95": round(ordered[min(len(ordered) - 1, int(len(ordered) * 0.95))], 1),
        "max": round(ordered[-1], 1),
    }


def drawn(raw: bytes) -> float:
    """Share of pixels that differ from the corner pixel: 0 means nothing was drawn."""
    corner = raw[0:3]
    count = sum(1 for i in range(0, len(raw), 4) if abs(raw[i] - corner[0]) + abs(raw[i + 1] - corner[1]) + abs(raw[i + 2] - corner[2]) > 12)
    return count / (len(raw) // 4)


def differ(a: bytes, b: bytes) -> float:
    """Share of pixels that differ visibly between two raw frames."""
    if len(a) != len(b):
        return 1.0
    count = sum(1 for i in range(0, len(a), 4) if abs(a[i] - b[i]) + abs(a[i + 1] - b[i + 1]) + abs(a[i + 2] - b[i + 2]) > 24)
    return count / (len(a) // 4)


def sweep(mode: str, result: dict) -> dict[str, bytes]:
    home = OUT / "home" if mode == "run" else None
    view = View(BINARY, PROJECT, mode=mode, port=47110 if mode == "authored" else 47111, home=home)
    result[f"{mode}_ready_ms"] = round(view.ready_ms)
    result[f"{mode}_app_type"] = app_type(view.process.pid)
    folder = OUT / mode
    folder.mkdir(parents=True, exist_ok=True)
    raws: dict[str, bytes] = {}
    per = result.setdefault("scenes", {})
    for scene in scenes():
        entry = per.setdefault(scene, {})
        try:
            head, _, ms = view.ask(op="open", scene=scene)
        except Exception as error:  # the process died on this scene
            entry[mode] = {"ok": False, "error": f"process: {error}"}
            break
        if not head.get("ok"):
            entry[mode] = {"ok": False, "error": head.get("error")}
            continue
        _, raw, _ = view.ask(op="frame", w=SMALL[0], h=SMALL[1], ui_w=SMALL[0], ui_h=SMALL[1], fmt="raw")
        _, png, _ = view.ask(op="frame", w=1280, h=800, fmt="png")
        name = scene.removeprefix("res://").replace("/", "__").removesuffix(".tscn")
        (folder / f"{name}.png").write_bytes(png)
        raws[scene] = raw
        entry[mode] = {
            "ok": True, "kind": head["kind"], "root": head["root"], "inherits": head["inherits"], "nodes": head["nodes"],
            "visuals": head["visuals"], "open_ms": round(ms, 1), "load_ms": round(head["load_ms"], 1), "stripped": head["scripts_stripped"],
            "added": head["added"], "drawn": round(drawn(raw), 4), "bounds": head["bounds"],
        }
    if mode == "authored":
        latency(view, result)
    result[f"{mode}_front_after"] = front()
    view.close()
    log = view.process.stdout.read() if view.process.stdout else ""
    (OUT / f"{mode}.log").write_text(log)
    result[f"{mode}_errors"] = sum(1 for line in log.splitlines() if "ERROR" in line or "SCRIPT ERROR" in line)
    return raws


def latency(view: View, result: dict) -> None:
    timing: dict[str, object] = {}
    for scene in ["res://game/critters/raccoon.tscn", "res://game/level.tscn", "res://game/backyard_blockout.tscn", "res://game/lobby/home_yard.tscn"]:
        head, _, open_ms = view.ask(op="open", scene=scene)
        row: dict[str, object] = {"open_ms": round(open_ms, 1), "nodes": head.get("nodes")}
        for label, width, height, fmt in [
            ("1280x800 jpg", 1280, 800, "jpg"), ("1280x800 raw", 1280, 800, "raw"), ("1280x800 webp", 1280, 800, "webp"),
            ("1280x800 png", 1280, 800, "png"), ("1920x1200 jpg", 1920, 1200, "jpg"), ("640x400 jpg", 640, 400, "jpg"),
        ]:
            trips, draws, reads, encodes, sizes = [], [], [], [], []
            for step in range(40):
                frame, payload, ms = view.ask(op="frame", w=width, h=height, fmt=fmt, yaw=35 + step * 4, pitch=-25)
                if step < 4:
                    continue  # the first frames after a resize compile and allocate
                trips.append(ms); draws.append(frame["draw_ms"]); reads.append(frame["read_ms"]); encodes.append(frame["encode_ms"]); sizes.append(len(payload))
            row[label] = {"roundtrip": stats(trips), "draw": stats(draws), "read": stats(reads), "encode": stats(encodes), "kb": round(statistics.mean(sizes) / 1024, 1)}
        # the ID pass: time, and whether every colour decodes to a node
        trips = []
        for step in range(12):
            frame, payload, ms = view.ask(op="frame", w=1280, h=800, **{"pass": "id"}, yaw=35 + step * 4)
            if step >= 2:
                trips.append(ms)
        ids = frame["ids"]
        seen: dict[int, int] = {}
        stray = 0
        for i in range(0, len(payload), 4):
            r, g, b = payload[i], payload[i + 1], payload[i + 2]
            if r == 0 and g == 0 and b == 0:
                continue
            if (r - 2) % 4 or (g - 2) % 4 or (b - 2) % 4:
                stray += 1
                continue
            index = (r - 2) // 4 | ((g - 2) // 4) << 6 | ((b - 2) // 4) << 12
            seen[index] = seen.get(index, 0) + 1
        bad = [i for i in seen if not 1 <= i <= len(ids)]
        row["id pass"] = {
            "roundtrip": stats(trips), "drawable_nodes": len(ids), "nodes_seen": len(seen), "undecodable_ids": len(bad),
            "stray_pixels": stray, "stray_share": round(stray / (len(payload) // 4), 5),
        }
        timing[scene] = row
    time.sleep(3)
    cpu, rss = usage(view.process.pid)
    timing["idle"] = {"cpu_percent": cpu, "rss_mb": round(rss)}
    result["latency"] = timing


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    result: dict = {"binary": BINARY, "front_before": front()}
    authored = sweep("authored", result)
    run = sweep("run", result)
    for scene, entry in result["scenes"].items():
        if scene in authored and scene in run:
            entry["authored_vs_run"] = round(differ(authored[scene], run[scene]), 4)
    colds = []
    for attempt in range(3):
        view = View(BINARY, PROJECT, port=47112 + attempt)
        _, _, open_ms = view.ask(op="open", scene="res://game/level.tscn")
        _, _, frame_ms = view.ask(op="frame", w=1280, h=800, fmt="jpg")
        colds.append({"ready_ms": round(view.ready_ms), "open_ms": round(open_ms), "first_frame_ms": round(frame_ms), "total_ms": round(view.ready_ms + open_ms + frame_ms)})
        view.close()
    result["cold_start"] = colds
    (OUT / "godot.json").write_text(json.dumps(result, indent=1))
    print(json.dumps({k: v for k, v in result.items() if k != "scenes"}, indent=1))


main()
