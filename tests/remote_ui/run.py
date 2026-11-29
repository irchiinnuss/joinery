"""The phone page's browser suite (tests/remote_ui/suite.mjs) on emulated phones.

    uv run python tests/remote_ui/run.py [--full] [--out DIR] [--only iphone-15:dark:reduce]

Each run gets a fresh Remote home, project and scripted host (harness.py) on a free
loopback port: never the user's own Remote server or paired phones. Headless Chrome is
driven over the DevTools protocol by node (no package to install). The default matrix
is two runs (an iPhone 15 in light with motion, a Pixel 7 in dark with reduced motion);
``--full`` runs both phones and a 360 px Android in light and dark, with and without
reduced motion. Screenshots and results.json land in DIR (default out/remote-ui).
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(ROOT / "tests/remote_page"))

from browse import chrome
from harness import Harness

QUICK = [("iphone-15", "light", "no-preference"), ("pixel-7", "dark", "reduce")]
FULL = [
    (device, scheme, motion)
    for device in ("iphone-15", "pixel-7", "small-360")
    for scheme in ("light", "dark")
    for motion in ("no-preference", "reduce")
]


def run(out: Path, matrix: list[tuple[str, str, str]]) -> list[dict[str, Any]]:
    browser = chrome()
    if not browser or not shutil.which("node"):
        raise SystemExit("Needs Chrome (or Chromium) and node.")
    out.mkdir(parents=True, exist_ok=True)
    results = []
    for device, scheme, motion in matrix:
        harness = Harness().start()
        try:
            done = subprocess.run(
                [
                    "node",
                    str(HERE / "suite.mjs"),
                    browser,
                    harness.base,
                    str(harness.mailbox),
                    str(out),
                    device,
                    scheme,
                    motion,
                ],
                capture_output=True,
                text=True,
                timeout=600,
                check=False,
            )
        finally:
            harness.close()
        lines = done.stdout.strip().splitlines()
        try:
            found = json.loads(lines[-1])
        except (IndexError, ValueError):
            found = {
                "tag": f"{device}-{scheme}-{motion}",
                "cases": [
                    {
                        "name": "suite",
                        "ok": False,
                        "detail": (done.stdout + done.stderr)[-2000:],
                    }
                ],
            }
        results.append(found)
    (out / "results.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    return results


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--out", type=Path, default=ROOT / "out/remote-ui")
    parser.add_argument(
        "--full", action="store_true", help="every phone, scheme and motion"
    )
    parser.add_argument(
        "--only", action="append", default=[], help="device:scheme:motion"
    )
    args = parser.parse_args()
    matrix = (
        [tuple(o.split(":")) for o in args.only]
        if args.only
        else (FULL if args.full else QUICK)
    )
    results = run(args.out, matrix)
    failed = 0
    for found in results:
        print(f"== {found['tag']}")
        for case in found["cases"]:
            failed += not case["ok"]
            print(
                ("  PASS " if case["ok"] else "  FAIL ")
                + case["name"]
                + ("" if case["ok"] else f"\n       {case.get('detail', '')}")
            )
    print(f"{sum(len(f['cases']) for f in results) - failed} passed, {failed} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
