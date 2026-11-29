"""The phone page on emulated phones (tests/remote_ui, ADR 0093): pairing, the chat,
review, scopes, Rule Zero, offline, long chats, the keyboard, safe areas, accessibility.

Opt-in (it drives headless Chrome for a minute or two): ``JOINERY_REMOTE_UI=1 uv run
pytest tests/test_remote_ui.py``, or ``uv run python tests/remote_ui/run.py [--full]``.
CI runs the full matrix only when asked (workflow_dispatch input ``remote_ui``).
"""

from __future__ import annotations

import importlib.util
import os
import shutil
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]


def _load(name: str, path: Path):  # type: ignore[no-untyped-def]
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.skipif(
    os.environ.get("JOINERY_REMOTE_UI") != "1", reason="set JOINERY_REMOTE_UI=1"
)
def test_the_phone_page_on_emulated_phones(tmp_path: Path) -> None:
    browse = _load("browse", ROOT / "tests/remote_page/browse.py")
    if not browse.chrome() or shutil.which("node") is None:
        pytest.skip("needs Chrome and node")
    runner = _load("remote_ui_run", ROOT / "tests/remote_ui/run.py")
    results = runner.run(tmp_path, runner.QUICK)
    failed = [
        f"{found['tag']}: {case['name']}: {case.get('detail', '')}"
        for found in results
        for case in found["cases"]
        if not case["ok"]
    ]
    assert not failed, "\n".join(failed)
    assert all(len(found["cases"]) >= 25 for found in results)
