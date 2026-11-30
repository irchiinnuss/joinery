"""Open in <App> (joinery/desktop.py): the real app is found, gets the file, and a
program that fails to start is reported with what it said, never a silent "opened"."""

import json
import subprocess
import sys
from pathlib import Path

import pytest

from joinery import desktop


def script(path: Path, body: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("#!/bin/sh\n" + body)
    path.chmod(0o755)
    return path


def test_a_fake_app_is_started_with_the_file(tmp_path: Path) -> None:
    seen = tmp_path / "seen.txt"
    app = script(tmp_path / "bin/fakegimp", f'printf "%s\\n" "$@" > "{seen}"\nsleep 3\n')
    target = tmp_path / "project/art/x.xcf"
    target.parent.mkdir(parents=True)
    target.write_bytes(b"gimp xcf")
    desktop.launch([str(app), str(target)], tmp_path / "project", watch=0.5)
    for _ in range(40):
        if seen.is_file() and seen.read_text():
            break
        subprocess.run(["sleep", "0.05"], check=False)
    assert seen.read_text().splitlines() == [str(target)]


def test_a_program_that_fails_at_once_is_reported_with_its_stderr(tmp_path: Path) -> None:
    app = script(tmp_path / "bin/gimp", 'echo "GIMP.app: No such file or directory" >&2\nexit 127\n')
    with pytest.raises(desktop.LaunchFailed) as caught:
        desktop.launch([str(app), "x.xcf"], tmp_path, watch=2)
    err = caught.value
    assert str(err) == "gimp didn't open (exit code 127)."
    assert err.code == 127
    assert "No such file or directory" in err.stderr
    assert err.details()["command"] == f"{app} x.xcf"


def test_a_wrapper_whose_app_is_gone_is_not_used(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    gone = tmp_path / "Applications/GIMP.app"
    wrapper = script(tmp_path / "bin/gimp", f'"{gone}/Contents/MacOS/gimp" "$@"\n')
    assert desktop.dangling_wrapper(str(wrapper)) == str(gone)
    monkeypatch.setattr(desktop.shutil, "which", lambda name: str(wrapper))
    monkeypatch.setattr(desktop, "mac_app", lambda tool, spec: None)
    with pytest.raises(ValueError, match=r"Application not found; configure \[desktop.gimp\]"):
        desktop.launcher("gimp", {})
    # Once the app is there, the wrapper is fine.
    script(gone / "Contents/MacOS/gimp", "exit 0\n")
    assert desktop.dangling_wrapper(str(wrapper)) == ""
    assert desktop.launcher("gimp", {}) == [str(wrapper)]


def test_on_macos_the_installed_app_wins_over_path(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    app = tmp_path / "Apps/GIMP.app"
    app.mkdir(parents=True)
    monkeypatch.setattr(desktop, "mac_app", lambda tool, spec: app)
    monkeypatch.setattr(desktop.shutil, "which", lambda name: "/opt/homebrew/bin/gimp")
    assert desktop.launcher("gimp", {}) == ["/usr/bin/open", "-a", str(app)]


@pytest.mark.skipif(sys.platform != "darwin", reason="LaunchServices")
def test_open_a_with_a_missing_app_fails_loudly(tmp_path: Path) -> None:
    with pytest.raises(desktop.LaunchFailed) as caught:
        desktop.launch(["/usr/bin/open", "-a", str(tmp_path / "NoSuch.app"), str(tmp_path)], tmp_path)
    assert caught.value.code
    assert "NoSuch" in str(caught.value)


def test_the_cli_prints_the_failure_for_details(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
    from joinery import cli

    def fail(*_a: object, **_k: object) -> list[str]:
        raise desktop.LaunchFailed("gimp didn't open (exit code 1).", ["gimp", "a.xcf"], 1, "boom")

    monkeypatch.setattr(cli, "open_asset", fail)
    (tmp_path / "project.godot").write_text("")
    code = cli.main(["open", "--tool", "gimp", "--project", str(tmp_path), "a.xcf"])
    out = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert code == 1
    assert out == {"error": "gimp didn't open (exit code 1).", "failure": {"command": "gimp a.xcf", "code": 1, "stderr": "boom"}}
