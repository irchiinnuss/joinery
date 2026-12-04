"""Spike: the Yard Day pictures the design board uses, drawn by scene_view.gd.

    python3 capture.py <godot-binary> <project-copy> <out-dir>

Every picture is Godot's own render of a scene of the project copy. `home_yard_after.tscn`
is the copy's home_yard.tscn with three transforms changed by hand (the grill and two
chairs), standing in for a change waiting for review. Writes captures.json beside them:
the camera, the bounds and the selected node's rectangle of each picture.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from client import View

BINARY, PROJECT, OUT = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3])
OUT.mkdir(parents=True, exist_ok=True)
W, H = 1600, 1000
manifest: dict[str, dict] = {}

SHOTS = {
    "authored": [
        # name, scene, frame options
        ("level-home-yard", "game/lobby/home_yard", {"yaw": 40, "pitch": -32, "select": "Rooms/Hangout/Grill"}),
        ("level-hangout-before", "game/lobby/home_yard", {"yaw": 18, "pitch": -36, "focus": "Rooms/Hangout", "dist": 0.66, "select": "Rooms/Hangout/Grill"}),
        ("level-hangout-after", "game/lobby/home_yard_after", {"yaw": 18, "pitch": -36, "focus": "Rooms/Hangout", "dist": 0.66, "select": "Rooms/Hangout/Grill"}),
        ("level-hangout-ids", "game/lobby/home_yard", {"yaw": 18, "pitch": -36, "focus": "Rooms/Hangout", "dist": 0.66, "pass": "id", "fmt": "png"}),
        ("level-backyard", "game/backyard_blockout", {"yaw": 35, "pitch": -34}),
        ("level-test-room", "game/level", {"yaw": 35, "pitch": -30}),
        ("object-grill", "game/hangout/grill", {"yaw": 35, "pitch": -20, "select": "."}),
        ("object-raccoon", "game/critters/raccoon", {"yaw": 200, "pitch": -12}),
        ("object-ride-on-mower", "game/tools/ride_on_mower", {"yaw": 40, "pitch": -20}),
        ("object-beer-cooler", "game/hangout/beer_cooler", {"yaw": 35, "pitch": -25}),
        ("object-garden-bed", "game/garden_bed/garden_bed", {"yaw": 35, "pitch": -30}),
        ("object-pressure-washer", "game/tools/pressure_washer", {"yaw": 40, "pitch": -20}),
        ("script-built-authored", "game/yardgen/generated_yard", {"yaw": 40, "pitch": -32}),
        ("ui-main-authored", "core/main", {}),
    ],
    "run": [
        ("script-built-run", "game/yardgen/generated_yard", {"yaw": 40, "pitch": -32}),
        ("ui-main-run", "core/main", {"ui_w": 1600, "ui_h": 900}),
        ("ui-phone-run", "game/phone/phone_feed", {}),
    ],
}

for mode, shots in SHOTS.items():
    view = View(BINARY, PROJECT, mode=mode, port=47140 if mode == "authored" else 47141, home=OUT / "home" if mode == "run" else None)
    opened = ""
    for name, scene, options in shots:
        if scene != opened:
            head, _, open_ms = view.ask(op="open", scene=f"res://{scene}.tscn")
            opened = scene
        fmt = options.get("fmt", "jpg")
        frame, payload, ms = view.ask(op="frame", w=W, h=H, quality=0.92, **{"fmt": fmt, **options})
        (OUT / f"{name}.{fmt}").write_bytes(payload)
        manifest[name] = {
            "scene": f"{scene}.tscn", "mode": mode, "kind": head["kind"], "nodes": head["nodes"], "visuals": head["visuals"],
            "w": frame["w"], "h": frame["h"], "options": options, "select": frame.get("select"), "bounds": head["bounds"],
            "open_ms": round(open_ms), "frame_ms": round(ms), "kb": round(len(payload) / 1024),
        }
        if name == "level-home-yard":
            tree, _, _ = view.ask(op="tree")
            (OUT / "home_yard.tree.json").write_text(json.dumps(tree["nodes"]))
    view.close()
(OUT / "captures.json").write_text(json.dumps(manifest, indent=1))
for name, row in manifest.items():
    print(name, row["kind"], row["w"], row["h"], row["select"], f'{row["frame_ms"]}ms {row["kb"]}kB')
