"""Spike: the silhouette of every scene as Godot draws it (authored), for comparing with three.js.

    python3 masks.py <godot-binary> <project-copy> <out-dir>
Writes <out-dir>/masks/<name>.txt ("0"/"1" per pixel, 480x300) and <out-dir>/masks.json (bounds).
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from client import View

BINARY, PROJECT, OUT = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3])
W, H = 480, 300
(OUT / "masks").mkdir(parents=True, exist_ok=True)
view = View(BINARY, PROJECT, port=47130)
bounds = {}
for path in sorted(PROJECT.rglob("*.tscn")):
    rel = path.relative_to(PROJECT).as_posix()
    if rel.startswith((".godot/", ".joinery/", "addons/", "res:")):
        continue
    head, _, _ = view.ask(op="open", scene="res://" + rel)
    if not head.get("ok") or head["kind"] != "3d":
        continue
    frame, raw, _ = view.ask(op="frame", w=W, h=H, **{"pass": "id"})
    mask = "".join("1" if raw[i] or raw[i + 1] or raw[i + 2] else "0" for i in range(0, len(raw), 4))
    name = rel.replace("/", "__").removesuffix(".tscn")
    (OUT / "masks" / f"{name}.txt").write_text(mask)
    bounds[name] = head["bounds"]
view.close()
(OUT / "masks.json").write_text(json.dumps(bounds))
print(len(bounds), "masks")
