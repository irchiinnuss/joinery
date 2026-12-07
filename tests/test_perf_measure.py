"""The startup profiler (app/perf/measure.py) fails when a readiness mark is missing,
and says what the marks that did arrive show; it never reports an unusable run as a
measurement (docs/audit-2026-12-04-performance.md PERF-06)."""

from __future__ import annotations

import importlib.util
import os
import stat
import subprocess
import sys
from pathlib import Path
from types import ModuleType

import pytest

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "app/perf/measure.py"

pytestmark = pytest.mark.skipif(
    os.name == "nt", reason="the fake app is a shell script"
)


def _measure() -> ModuleType:
    spec = importlib.util.spec_from_file_location("joinery_perf_measure", SCRIPT)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _fake_app(tmp_path: Path, marks: list[str], *, stay: bool) -> Path:
    """A stand-in app binary that writes `marks` to JOINERY_PERF_LOG, then stays or exits."""
    lines = "\n".join(
        f'echo "PERF {m} $(($(date +%s) * 1000))" >> "$JOINERY_PERF_LOG"' for m in marks
    )
    app = tmp_path / "app.sh"
    app.write_text(f"#!/bin/sh\n{lines}\n{'exec sleep 30' if stay else 'exit 3'}\n")
    app.chmod(app.stat().st_mode | stat.S_IEXEC)
    return app


def test_a_run_with_every_mark_is_measured(tmp_path: Path) -> None:
    measure = _measure()
    app = _fake_app(
        tmp_path, ["ui-start", "ui-mounted", "first-frame", "project-ready"], stay=True
    )
    got, _rss, _child, reason = measure.run(
        str(app), str(tmp_path), idle=False, timeout=10
    )
    assert reason == ""
    assert set(measure.REQUIRED_MARKS) <= set(got)


def test_an_app_that_exits_early_fails_at_once(tmp_path: Path) -> None:
    measure = _measure()
    app = _fake_app(tmp_path, ["ui-start"], stay=False)
    got, _rss, _child, reason = measure.run(
        str(app), str(tmp_path), idle=False, timeout=30
    )
    assert "missing marks first-frame, project-ready" in reason
    assert "exit=3" in reason
    assert "ui-start" in got


def test_a_hidden_window_is_named_as_the_reason(tmp_path: Path) -> None:
    measure = _measure()
    app = _fake_app(tmp_path, ["ui-start", "ui-mounted", "hidden-at-start"], stay=True)
    _got, _rss, _child, reason = measure.run(
        str(app), str(tmp_path), idle=False, timeout=1
    )
    assert "never visible" in reason and "Not a startup hang" in reason


def test_an_error_mark_is_shown(tmp_path: Path) -> None:
    measure = _measure()
    app = _fake_app(
        tmp_path,
        ["ui-start", "error ReferenceError: x is not defined app.js:3"],
        stay=False,
    )
    _got, _rss, _child, reason = measure.run(
        str(app), str(tmp_path), idle=False, timeout=10
    )
    assert "ReferenceError: x is not defined" in reason


def test_the_command_exits_non_zero_when_a_run_fails(tmp_path: Path) -> None:
    app = _fake_app(tmp_path, ["ui-start"], stay=False)
    done = subprocess.run(
        [sys.executable, str(SCRIPT), str(app), str(tmp_path), "1"],
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    assert done.returncode == 1
    assert "successful runs: 0/1" in done.stdout
    assert "FAIL: run 1: missing marks" in done.stderr
