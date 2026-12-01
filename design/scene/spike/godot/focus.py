"""Spike: does the background Godot process show anything or take focus on macOS?

    python3 focus.py <godot-binary> <project-copy>
"""

from __future__ import annotations

import subprocess
import sys
import time
from pathlib import Path

from client import HERE, View


def front() -> str:
    asn = subprocess.run(["lsappinfo", "front"], capture_output=True, text=True).stdout.strip()
    return subprocess.run(["lsappinfo", "info", "-only", "name", asn], capture_output=True, text=True).stdout.split("\n")[0].strip()


def app_type(pid: int) -> str:
    for line in subprocess.run(["lsappinfo", "list"], capture_output=True, text=True).stdout.splitlines():
        if line.strip().startswith(f"pid = {pid} "):
            return line.split("type=")[1].split()[0].strip('"')
    return "not listed"


before = front()
view = View(sys.argv[1], Path(sys.argv[2]), port=47120)
fronts = set()
for _ in range(20):
    fronts.add(front())
    time.sleep(0.05)
view.ask(op="open", scene="res://game/level.tscn")
for step in range(30):
    view.ask(op="frame", w=1280, h=800, fmt="jpg", yaw=step * 5)
    fronts.add(front())
print("front before:", before)
print("front during:", fronts)
print("app type:", app_type(view.process.pid))
print(subprocess.run(["swift", str(HERE / "windows.swift"), str(view.process.pid)], capture_output=True, text=True).stdout)
time.sleep(4)
print("idle %cpu, rss kB:", subprocess.run(["ps", "-o", "%cpu=,rss=", "-p", str(view.process.pid)], capture_output=True, text=True).stdout.strip())
view.close()
