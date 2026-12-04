"""verify_bundle's desktop-app start check, with stand-in apps (no window opens)."""

from __future__ import annotations

import os
import time
from pathlib import Path

import pytest

from joinery import __version__
from release import verify_bundle

pytestmark = pytest.mark.skipif(os.name == "nt", reason="stand-in apps are sh scripts")


def stand_in(tmp_path: Path, body: str) -> Path:
    app = tmp_path / "joinery-app"
    app.write_text("#!/bin/sh\n" + body + "\n")
    app.chmod(0o755)
    return app


def test_an_app_that_answers_version_passes(tmp_path: Path) -> None:
    app = stand_in(tmp_path, f'echo "joinery-app {__version__}"')
    assert verify_bundle.start_app(app, dict(os.environ), tmp_path) == (
        f"version joinery-app {__version__}"
    )


def test_an_app_still_running_counts_as_started_and_is_closed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(verify_bundle, "APP_START_SECONDS", 1)
    marker = tmp_path / "child-alive"
    # The app starts a child of its own, as it starts joinery; both must close.
    app = stand_in(tmp_path, f'(sleep 3; touch "{marker}") & sleep 30')
    assert verify_bundle.start_app(app, dict(os.environ), tmp_path) == "started"
    time.sleep(3.5)
    assert not marker.exists()


def test_an_app_that_exits_at_once_fails(tmp_path: Path) -> None:
    app = stand_in(tmp_path, 'echo "libwebkit2gtk-4.1.so.0: not found" >&2; exit 127')
    with pytest.raises(RuntimeError, match="exited with 127"):
        verify_bundle.start_app(app, dict(os.environ), tmp_path)
