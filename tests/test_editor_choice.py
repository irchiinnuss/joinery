"""Which Godot editor the CLI runs: the desktop app's order (godot_bin.rs)."""

import json
import os
from pathlib import Path

import pytest

from joinery import distribution


def exe(path: Path) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("#!/bin/sh\n")
    path.chmod(0o755)
    return path


@pytest.fixture
def clean(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    monkeypatch.delenv("JOINERY_GODOT_BIN", raising=False)
    monkeypatch.setenv("JOINERY_CONFIG_DIR", str(tmp_path / "config"))
    monkeypatch.setattr(distribution, "stock_godot", lambda: None)
    monkeypatch.setattr(distribution.Path, "home", staticmethod(lambda: tmp_path / "home"))
    return tmp_path


def test_env_then_setting_then_install(clean: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    root = clean / "joinery-rs"
    (root / "joinery").mkdir(parents=True)
    with pytest.raises(ValueError, match="Settings › Advanced › Godot editor"):
        distribution.editor_choice(root)
    built = exe(root / "godot_patches/godot-src/bin/godot.macos.editor.arm64")
    assert distribution.editor_choice(root) == {"path": built, "source": "install", "warning": ""}
    mine = exe(clean / "custom/godot.linuxbsd.editor.x86_64")
    (clean / "config").mkdir()
    (clean / "config/editor.json").write_text(json.dumps({"godot_editor": str(mine)}))
    assert distribution.editor_choice(root)["source"] == "setting"
    env = exe(clean / "env/Godot")
    monkeypatch.setenv("JOINERY_GODOT_BIN", str(env))
    assert distribution.editor_choice(root)["source"] == "env"


def test_another_install_then_stock_godot_with_a_warning(clean: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    root = clean / "joinery-rs"
    (root / "joinery").mkdir(parents=True)
    other = clean / "joinery"
    (other / "joinery").mkdir(parents=True)
    theirs = exe(other / "godot_patches/godot-src/bin/godot.macos.editor.arm64")
    picked = distribution.editor_choice(root)
    assert picked["source"] == "other_install"
    assert picked["path"].resolve() == theirs.resolve()
    theirs.unlink()
    stock = Path("/Applications/Godot.app/Contents/MacOS/Godot")
    monkeypatch.setattr(distribution, "stock_godot", lambda: stock)
    assert distribution.editor_choice(root) == {"path": stock, "source": "stock", "warning": distribution.STOCK_WARNING}


def test_a_worktree_finds_its_main_tree(tmp_path: Path) -> None:
    main = tmp_path / "src/joinery"
    (main / ".git/worktrees/rs").mkdir(parents=True)
    (main / "joinery").mkdir()
    wt = tmp_path / "elsewhere/rs"
    (wt / "joinery").mkdir(parents=True)
    (wt / ".git").write_text(f"gitdir: {main / '.git/worktrees/rs'}\n")
    assert distribution.other_installs(wt)[0] == main.resolve()


def test_a_stock_app_set_in_settings_warns(clean: Path) -> None:
    app = clean / "Godot.app"
    (app / "Contents").mkdir(parents=True)
    import plistlib

    (app / "Contents/Info.plist").write_bytes(plistlib.dumps({"CFBundleExecutable": "Godot"}))
    exe(app / "Contents/MacOS/Godot")
    (clean / "config").mkdir()
    (clean / "config/editor.json").write_text(json.dumps({"godot_editor": str(app)}))
    picked = distribution.editor_choice(clean / "nowhere")
    assert picked["source"] == "setting"
    assert picked["warning"] == distribution.STOCK_WARNING
    assert os.access(picked["path"], os.X_OK)
