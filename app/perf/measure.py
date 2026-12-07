"""Measure the app's start and project-open times, and its idle memory.

    python3 perf/measure.py <binary> <project> [runs]

Each run starts the binary with JOINERY_OPEN_PROJECT=<project> and a perf log,
waits for the UI's marks (first-frame, project-ready), and stops it. The last
run stays up 10 s more for the idle RSS. Read-only: it only opens the project.
"""

from __future__ import annotations

import os
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path

REQUIRED_MARKS = ("ui-start", "first-frame", "project-ready")


def marks(log: Path) -> dict[str, int]:
    """`PERF <name> <unix ms>` lines; a name may have spaces (an error's message)."""
    out: dict[str, int] = {}
    if log.exists():
        for line in log.read_text(errors="replace").splitlines():
            parts = line.split()
            if len(parts) >= 3 and parts[0] == "PERF" and parts[-1].isdigit():
                out.setdefault(" ".join(parts[1:-1]), int(parts[-1]))
    return out


def why_missing(m: dict[str, int], missing: list[str]) -> str:
    """What the marks that did arrive say about the ones that didn't."""
    errors = [k for k in m if k.startswith(("error ", "rejection "))]
    if errors:
        return "the UI reported an error: " + "; ".join(errors[:3])
    if "ui-start" not in m:
        return "the UI's code never ran (no ui-start): the webview didn't load the app"
    if "ui-mounted" not in m:
        return "the UI's code ran but the app never mounted"
    hidden = {"hidden-at-start", "document-hidden", "visibility-hidden"} & set(m)
    if hidden and "first-frame" in missing:
        return (
            "the window was never visible (" + ", ".join(sorted(hidden)) + "): WebKit draws no "
            "frames while the display sleeps, the screen is locked or the window is covered, "
            "so first-frame and project-ready can't be measured. Not a startup hang; rerun "
            "with the display awake and the window on screen"
        )
    if "first-frame" in missing:
        return "the app mounted but no frame was drawn"
    if "project-loaded" in m:
        return "the project was shown but its frame was never drawn"
    return "the project never finished opening"


def _rss_kb(pids: list[str]) -> int:
    if not pids:
        return 0
    out = subprocess.run(["ps", "-o", "rss=", "-p", ",".join(pids)], capture_output=True, text=True, check=False).stdout
    return sum(int(x) for x in out.split() if x.isdigit())


def run(binary: str, project: str, idle: bool, timeout: float = 60.0) -> tuple[dict[str, float], int, int, str]:
    tmp = Path(tempfile.mkdtemp(prefix="joinery-perf-"))
    log = tmp / "perf.log"
    out_log = tmp / "output.log"
    env = {**os.environ, "JOINERY_PERF_LOG": str(log), "JOINERY_OPEN_PROJECT": project, "JOINERY_BACKGROUND": "1"}
    t0 = time.time() * 1000
    with out_log.open("wb") as sink:
        proc = subprocess.Popen([binary], env=env, stdout=sink, stderr=subprocess.STDOUT)
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline and not set(REQUIRED_MARKS) <= set(marks(log)):
            if proc.poll() is not None:
                break
            time.sleep(0.02)
        m = marks(log)
        app_rss = 0
        child_rss = 0
        if idle and proc.poll() is None and set(REQUIRED_MARKS) <= set(m):
            time.sleep(10)
            app_rss = _rss_kb([str(proc.pid)])
            children = subprocess.run(["pgrep", "-P", str(proc.pid)], capture_output=True, text=True, check=False).stdout.split()
            child_rss = _rss_kb(children)
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(5)
    reason = ""
    missing = [k for k in REQUIRED_MARKS if k not in m]
    if missing:
        tail = out_log.read_text(errors="replace")[-600:].strip()
        reason = f"missing marks {', '.join(missing)}: {why_missing(m, missing)} (exit={proc.returncode}, log={out_log})"
        if tail:
            reason += f"\n{tail}"
    return {k: v - t0 for k, v in m.items()}, app_rss, child_rss, reason


def main() -> None:
    binary, project = sys.argv[1], sys.argv[2]
    runs = int(sys.argv[3]) if len(sys.argv) > 3 else 5
    results = []
    failures = []
    app_rss = 0
    child_rss = 0
    for i in range(runs):
        r, kb, ckb, reason = run(binary, project, idle=i == runs - 1)
        if reason:
            failures.append(f"run {i + 1}: {reason}")
        else:
            results.append(r)
        app_rss = kb or app_rss
        child_rss = ckb or child_rss
        time.sleep(0.5)
    print(f"successful runs: {len(results)}/{runs}")
    for key in REQUIRED_MARKS:
        vals = [r[key] for r in results if key in r]
        if vals:
            print(f"{key}: median {statistics.median(vals):.0f} ms  (min {min(vals):.0f}, max {max(vals):.0f}, n={len(vals)})")
    opens = [r["project-ready"] - r["ui-start"] for r in results if "project-ready" in r and "ui-start" in r]
    if opens:
        print(f"project-open (UI start -> project shown): median {statistics.median(opens):.0f} ms  (min {min(opens):.0f}, max {max(opens):.0f})")
    if app_rss:
        print(f"idle RSS (app process): {app_rss / 1024:.1f} MB (direct children: {child_rss / 1024:.1f} MB)")
    if failures:
        for f in failures:
            print(f"FAIL: {f}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
