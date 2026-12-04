"""Measure the app's start and project-open times, and its idle memory.

    python3 perf/measure.py <binary> <project> [runs]

Each run starts the binary with JOINERY_OPEN_PROJECT=<project> and a perf log,
waits for the UI's marks (first-frame, project-ready), and stops it. The last
run stays up 10 s more for the idle RSS. Read-only: it only opens the project.
"""

import os
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path


def marks(log: Path) -> dict[str, int]:
    out = {}
    if log.exists():
        for line in log.read_text().splitlines():
            parts = line.split()
            if len(parts) == 3 and parts[0] == "PERF":
                out.setdefault(parts[1], int(parts[2]))
    return out


def run(binary: str, project: str, idle: bool) -> tuple[dict[str, float], int]:
    log = Path(tempfile.mkdtemp()) / "perf.log"
    env = {**os.environ, "JOINERY_PERF_LOG": str(log), "JOINERY_OPEN_PROJECT": project, "JOINERY_BACKGROUND": "1"}
    t0 = time.time() * 1000
    proc = subprocess.Popen([binary], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    deadline = time.time() + 60
    while time.time() < deadline and not {"project-ready", "first-frame"} <= set(marks(log)):
        time.sleep(0.02)
    m = marks(log)
    rss = 0
    if idle:
        time.sleep(10)
        # The app and its webview helper processes.
        pids = subprocess.run(["pgrep", "-f", "WebKit|joinery-app"], capture_output=True, text=True, check=False).stdout.split()
        own = subprocess.run(["ps", "-o", "rss=", "-p", str(proc.pid)], capture_output=True, text=True, check=False).stdout.strip()
        rss = int(own or 0)
        _ = pids
    proc.terminate()
    try:
        proc.wait(5)
    except subprocess.TimeoutExpired:
        proc.kill()
    return {k: v - t0 for k, v in m.items()}, rss


def main() -> None:
    binary, project = sys.argv[1], sys.argv[2]
    runs = int(sys.argv[3]) if len(sys.argv) > 3 else 5
    results = []
    rss = 0
    for i in range(runs):
        r, kb = run(binary, project, idle=i == runs - 1)
        results.append(r)
        rss = kb or rss
        time.sleep(0.5)
    for key in ("ui-start", "first-frame", "project-ready"):
        vals = [r[key] for r in results if key in r]
        if vals:
            print(f"{key}: median {statistics.median(vals):.0f} ms  (min {min(vals):.0f}, max {max(vals):.0f}, n={len(vals)})")
    opens = [r["project-ready"] - r["ui-start"] for r in results if "project-ready" in r and "ui-start" in r]
    if opens:
        print(f"project-open (UI start -> project shown): median {statistics.median(opens):.0f} ms  (min {min(opens):.0f}, max {max(opens):.0f})")
    print(f"idle RSS (app process): {rss / 1024:.1f} MB")


if __name__ == "__main__":
    main()
