"""art_direction's reference pictures go at the size the model sees, made once."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest

from servers.joinery_registry import server


def test_a_small_picture_or_no_resizer_sends_the_picture_itself(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    small = tmp_path / "small.png"
    small.write_bytes(b"\x89PNG" + b"0" * 100)
    assert server._picture(tmp_path, small) == small
    big = tmp_path / "big.jpg"
    big.write_bytes(b"\xff\xd8\xff" + b"0" * (server.PICTURE_SMALL + 1))
    monkeypatch.setattr(server.shutil, "which", lambda _name: None)
    assert server._picture(tmp_path, big) == big


@pytest.mark.skipif(shutil.which("sips") is None, reason="macOS sips only")
def test_a_big_picture_is_sent_smaller_and_made_once(tmp_path: Path) -> None:
    big = tmp_path / "art/reference/sheet.png"
    big.parent.mkdir(parents=True)
    source = tmp_path / "plain.png"
    # A 2048 px picture with enough detail to stay over the small limit.
    subprocess.run(
        [
            "sips",
            "-s",
            "format",
            "png",
            "-z",
            "2048",
            "2048",
            "/System/Library/CoreServices/DefaultDesktop.heic",
            "--out",
            str(source),
        ],
        check=True,
        capture_output=True,
    )
    shutil.copy(source, big)
    if big.stat().st_size <= server.PICTURE_SMALL:
        pytest.skip("this system's picture is too small to test with")
    sent = server._picture(tmp_path, big)
    assert sent != big and sent.is_file()
    assert sent.stat().st_size < big.stat().st_size
    assert sent.is_relative_to(tmp_path / server.PICTURE_CACHE)
    made = sent.stat().st_mtime_ns
    assert server._picture(tmp_path, big) == sent
    assert sent.stat().st_mtime_ns == made
