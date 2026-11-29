"""Fail if any file under rs/ (sources, goldens, harness) names a denylisted host,
asset site or package outright. The names come from policy/denylist.toml, the
file the gate reads; nothing here lists them.

    uv run --frozen python rs/parity/check_no_names.py
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

RS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RS.parent))

from joinery.policy import load_denylist  # noqa: E402

SKIP = {"target"}
SUFFIXES = {".rs", ".py", ".json", ".toml", ".md"}


def main() -> int:
    d = load_denylist()
    names = sorted({*d.hosts, *d.assets, *d.packages}, key=len, reverse=True)
    pattern = re.compile(
        r"(?<![A-Za-z0-9_.-])(?:" + "|".join(map(re.escape, names)) + r")(?![A-Za-z0-9_-])",
        re.IGNORECASE,
    )
    hits = 0
    checked = 0
    for path in RS.rglob("*"):
        if any(part in SKIP for part in path.relative_to(RS).parts) or path.suffix not in SUFFIXES:
            continue
        if not path.is_file() or path.name == "Cargo.lock":
            continue
        checked += 1
        for number, line in enumerate(path.read_text(errors="replace").splitlines(), 1):
            if pattern.search(line):
                hits += 1
                print(f"{path.relative_to(RS)}:{number}: names a denylisted entry")
    print(f"checked {checked} files: {hits} lines name a denylisted entry")
    return 1 if hits else 0


if __name__ == "__main__":
    raise SystemExit(main())
