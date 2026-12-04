"""Release labels, executable layouts, notices and archive contents must agree."""

import hashlib
import json
import os
import plistlib
import struct
import subprocess
import tarfile
import tomllib
import zipfile
from pathlib import Path

import pytest

from joinery import __version__, distribution


def executable(path: Path, target: str) -> Path:
    header = bytearray(256)
    if target.startswith("macos-"):
        header[:4] = b"\xcf\xfa\xed\xfe"
        struct.pack_into(
            "<I", header, 4, 0x100000C if target.endswith("arm64") else 0x1000007
        )
    elif target.startswith("linux-"):
        header[:6] = b"\x7fELF\x02\x01"
        struct.pack_into("<H", header, 18, 183 if target.endswith("arm64") else 62)
    else:
        header[:2] = b"MZ"
        struct.pack_into("<I", header, 60, 128)
        header[128:132] = b"PE\0\0"
        struct.pack_into("<H", header, 132, 0x8664)
    path.write_bytes(header)
    path.chmod(0o755)
    return path


@pytest.fixture
def source(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    root = tmp_path / "source with spaces"
    root.mkdir()
    for name in (
        "pyproject.toml",
        "uv.lock",
        "joinery.toml",
        "README.md",
        "LICENSE",
        "LICENSING.md",
        "godot_patches/LICENSE",
        "CLAUDE.md",
        ".gitattributes",
        "godot_patches/UPSTREAM",
        "godot_patches/fork.sh",
        "licenses/GODOT-LICENSE.txt",
        "licenses/GODOT-COPYRIGHT.txt",
        "godot_addon/joinery/plugin.gd",
        "release/icon/dist/joinery.icns",
        "release/icon/dist/joinery.ico",
        "release/icon/dist/joinery.desktop",
        *(f"release/icon/dist/joinery-{size}.png" for size in distribution.ICON_SIZES),
    ):
        target = root / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text("fixture: " + name)
    for name in (
        "testbed/.joinery/private.json",
        "testbed/.godot/cache",
        "testbed/.private/notes.txt",
        "testbed/.venv/pyvenv.cfg",
        "testbed/.git/config",
        "testbed/.env",
        "docs/.DS_Store",
    ):
        target = root / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text("must not ship")
    monkeypatch.setattr(distribution, "ROOT", root)
    monkeypatch.setattr(
        distribution.subprocess,
        "run",
        lambda *args, **kwargs: subprocess.CompletedProcess(
            args, 0, stdout="4.7.2.stable.fixture\n"
        ),
    )
    return root


@pytest.mark.parametrize(
    "target",
    ["macos-arm64", "macos-x86_64", "linux-x86_64", "linux-arm64", "windows-x86_64"],
)
def test_labels_come_from_actual_executable_headers(
    tmp_path: Path, target: str
) -> None:
    assert distribution.binary_target(executable(tmp_path / "engine", target)) == target


def test_wrong_target_cannot_be_packaged(source: Path, tmp_path: Path) -> None:
    binary = executable(source / "engine", "macos-arm64")
    with pytest.raises(ValueError, match="executable is macos-arm64"):
        distribution.package(
            tmp_path / "wrong.zip", binary=binary, target="windows-x86_64"
        )


def test_macos_desktop_bundle_has_working_layout_and_measured_manifest(
    source: Path, tmp_path: Path
) -> None:
    binary = executable(source / "engine", "macos-arm64")
    output = tmp_path / "Joinery.zip"
    result = distribution.package(output, desktop=True, binary=binary)
    with zipfile.ZipFile(output) as archive:
        names = archive.namelist()
        runtime = "Joinery.app/Contents/Resources/joinery/"
        manifest = json.loads(archive.read(runtime + "manifest.json"))
        assert manifest["joinery"] == __version__
        assert manifest["target"] == "macos-arm64"
        assert manifest["engine"] == "4.7.2.stable.fixture"
        for name, digest in manifest["files"].items():
            assert hashlib.sha256(archive.read(name)).hexdigest() == digest
        assert all(
            ".joinery/" not in name
            and ".godot/" not in name
            and ".DS_Store" not in name
            and not {".private", ".venv", ".git", ".env"}.intersection(Path(name).parts)
            for name in names
        )
        assert runtime + "licenses/GODOT-LICENSE.txt" in names
        assert runtime + "testbed/addons/joinery/plugin.gd" in names
        launcher = "Joinery.app/Contents/MacOS/Joinery"
        assert archive.getinfo(launcher).external_attr >> 16 & 0o111
        assert "../Resources/joinery" in archive.read(launcher).decode()
        metadata = plistlib.loads(archive.read("Joinery.app/Contents/Info.plist"))
        assert metadata["CFBundleExecutable"] == "Joinery"
        assert metadata["CFBundleIconFile"] == "Joinery"
        assert (
            archive.read("Joinery.app/Contents/Resources/Joinery.icns")
            == (source / "release/icon/dist/joinery.icns").read_bytes()
        )
        assert metadata["CFBundleShortVersionString"] == distribution.bundle_version()
        assert archive.read("Joinery.app/Contents/MacOS/Godot") == binary.read_bytes()
    assert (
        output.with_name(output.name + ".sha256")
        .read_text()
        .startswith(result["sha256"])
    )


def test_windows_symlink_placeholder_does_not_conflict_with_addon_directory(
    source: Path, tmp_path: Path
) -> None:
    placeholder = source / "testbed/addons/joinery"
    placeholder.parent.mkdir(parents=True)
    placeholder.write_text("../../godot_addon/joinery")
    output = tmp_path / "windows.zip"
    distribution.package(
        output,
        desktop=True,
        binary=executable(source / "godot.windows.editor.x86_64.exe", "windows-x86_64"),
    )
    with zipfile.ZipFile(output) as archive:
        assert "joinery/testbed/addons/joinery" not in archive.namelist()
        assert "joinery/testbed/addons/joinery/plugin.gd" in archive.namelist()
        assert "joinery/Joinery.cmd" in archive.namelist()
        assert "joinery/Joinery.ico" in archive.namelist()


def test_linux_desktop_launcher_and_source_modes_survive_tar(
    source: Path, tmp_path: Path
) -> None:
    output = tmp_path / "linux.tar.gz"
    distribution.package(
        output,
        desktop=True,
        binary=executable(source / "godot.linuxbsd.editor.x86_64", "linux-x86_64"),
    )
    with tarfile.open(output) as archive:
        assert archive.getmember("joinery/Joinery").mode & 0o111
        assert archive.getmember("joinery/share/applications/joinery.desktop")
        assert archive.getmember("joinery/share/icons/hicolor/256x256/apps/joinery.png")
        assert (
            archive.getmember("joinery/bin/godot.linuxbsd.editor.x86_64").mode & 0o111
        )


def test_windows_bundle_measures_original_runtime_dlls_and_excludes_ci_mesa(
    source: Path, tmp_path: Path
) -> None:
    binary = executable(source / "godot.windows.editor.x86_64.exe", "windows-x86_64")
    names = ("D3D12Core.dll", "d3d12SDKLayers.dll", "WinPixEventRuntime.dll")
    for name in (*names, "opengl32.dll", "libgallium_wgl.dll", "unrelated.dll"):
        executable(source / name, "windows-x86_64")
    notices = source / "runtime-licenses"
    notices.mkdir()
    for name in (
        "MICROSOFT-DIRECTX-LICENSE.txt", "MICROSOFT-DIRECTX-CODE-LICENSE.txt",
        "MICROSOFT-DIRECTX-DISTRIBUTABLES.txt", "MICROSOFT-DIRECTX-README.md",
        "WINPIX-LICENSE.txt", "WINPIX-THIRD-PARTY-NOTICES.txt",
    ):
        (notices / name).write_text("Technical license fixture: " + name)
    output = tmp_path / "windows-runtime.zip"
    distribution.package(output, desktop=True, binary=binary)
    with zipfile.ZipFile(output) as archive:
        manifest = json.loads(archive.read("joinery/manifest.json"))
        assert {name for name in archive.namelist() if name.lower().endswith('.dll')} == {
            "joinery/bin/" + name for name in names
        }
        for name in names:
            entry = "joinery/bin/" + name
            assert archive.read(entry) == (source / name).read_bytes()
            assert manifest["files"][entry] == hashlib.sha256(archive.read(entry)).hexdigest()
        for notice in notices.iterdir():
            entry = "joinery/licenses/" + notice.name
            assert archive.read(entry) == notice.read_bytes()
            assert manifest["files"][entry] == hashlib.sha256(notice.read_bytes()).hexdigest()


def test_windows_bundle_refuses_incomplete_or_wrong_architecture_runtime(
    source: Path, tmp_path: Path
) -> None:
    binary = executable(source / "godot.windows.editor.x86_64.exe", "windows-x86_64")
    executable(source / "D3D12Core.dll", "windows-x86_64")
    with pytest.raises(ValueError, match="runtime is incomplete"):
        distribution.package(tmp_path / "bad.zip", binary=binary)
    executable(source / "d3d12SDKLayers.dll", "linux-x86_64")
    with pytest.raises(ValueError, match="architecture mismatch"):
        distribution.package(tmp_path / "bad.zip", binary=binary)


def test_release_version_matches_project_metadata() -> None:
    from joinery.catalog import ROOT

    assert (
        tomllib.loads((ROOT / "pyproject.toml").read_text())["project"]["version"]
        == __version__
    )
    addon = (ROOT / "godot_addon/joinery/plugin.cfg").read_text()
    assert f'version="{__version__}"' in addon


@pytest.mark.parametrize(
    ("version", "short"),
    [("0.2.0", "0.2.0"), ("0.2.0a1", "0.2.0"), ("1.0rc2", "1.0"), ("dev", "0")],
)
def test_bundle_version_keeps_release_numbers_only(version: str, short: str) -> None:
    assert distribution.bundle_version(version) == short


@pytest.mark.skipif(
    os.name == "nt",
    reason="POSIX symlink confinement; Windows placeholder is tested separately",
)
def test_release_refuses_files_linking_outside_source(
    source: Path, tmp_path: Path
) -> None:
    outside = tmp_path / "private.txt"
    outside.write_text("must not ship")
    (source / "docs/escape.txt").symlink_to(outside)
    with pytest.raises(ValueError, match="outside this installation"):
        distribution.package(
            tmp_path / "bad.zip", binary=executable(source / "engine", "linux-x86_64")
        )


def test_dev_app_wraps_a_bare_build_with_the_release_identity(
    source: Path, tmp_path: Path
) -> None:
    binary = executable(tmp_path / "godot.macos.editor.arm64", "macos-arm64")
    app = tmp_path / "cache/Joinery.app"
    wrapped = distribution.dev_app(binary, app)
    assert wrapped == app / "Contents/MacOS/Joinery"
    assert wrapped.read_bytes() == binary.read_bytes()
    assert os.access(wrapped, os.X_OK)
    info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    release = distribution.bundle_info("Joinery", "org.joinery.editor")
    assert info == {**release, "CFBundleIdentifier": distribution.DEV_IDENTIFIER}
    assert info["CFBundleName"] == info["CFBundleDisplayName"] == "Joinery"
    assert info["CFBundleIdentifier"] != "org.joinery.editor"
    assert (app / "Contents/Resources/Joinery.icns").read_bytes() == (
        source / "release/icon/dist/joinery.icns"
    ).read_bytes()


@pytest.mark.parametrize("linked", [True, False])
def test_dev_app_refreshes_only_when_the_binary_changes(
    source: Path,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    linked: bool,
) -> None:
    if not linked:

        def no_link(*args: object) -> None:
            raise OSError("cross-device link")

        monkeypatch.setattr(distribution.os, "link", no_link)
    binary = executable(tmp_path / "godot.macos.editor.arm64", "macos-arm64")
    app = tmp_path / "Joinery.app"
    wrapped = distribution.dev_app(binary, app)
    assert os.path.samefile(wrapped, binary) is linked
    first = wrapped.stat()
    (wrapped.parent / "godot.old.editor").write_text("stale")
    assert distribution.dev_app(binary, app) == wrapped
    assert wrapped.stat().st_ino == first.st_ino
    assert [path.name for path in wrapped.parent.iterdir()] == ["Joinery"]
    # A rebuild writes a new file; the wrapper follows it.
    binary.unlink()
    executable(binary, "macos-x86_64")
    distribution.dev_app(binary, app)
    assert wrapped.read_bytes() == binary.read_bytes()
    assert os.path.samefile(wrapped, binary) is linked


def test_wrapping_is_mac_only_and_skips_bundled_editors(
    source: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    app = tmp_path / "cache/Joinery.app"
    monkeypatch.setattr(distribution, "DEV_APP", app)
    binary = executable(tmp_path / "godot.linuxbsd.editor.x86_64", "linux-x86_64")
    monkeypatch.setattr(distribution.sys, "platform", "linux")
    assert distribution.wrapped_editor(binary) == binary
    assert not app.exists()
    monkeypatch.setattr(distribution.sys, "platform", "darwin")
    bundled = tmp_path / "Joinery.app/Contents/MacOS/Godot"
    bundled.parent.mkdir(parents=True)
    executable(bundled, "macos-arm64")
    assert distribution.wrapped_editor(bundled) == bundled
    assert not app.exists()
    assert distribution.wrapped_editor(binary) == app / "Contents/MacOS/Joinery"


def test_launch_runs_the_wrapper_but_keeps_the_real_binary_as_argv0(
    source: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    binary = executable(tmp_path / "godot.macos.editor.arm64", "macos-arm64")
    wrapper = tmp_path / "Joinery.app/Contents/MacOS/Joinery"
    monkeypatch.setattr(distribution, "engine_binary", lambda: binary)
    monkeypatch.setattr(distribution, "wrapped_editor", lambda path: wrapper)
    calls: list[tuple[list[str], dict[str, object]]] = []

    class Child:
        pid = 4321

    def popen(args: list[str], **kwargs: object) -> Child:
        calls.append((args, kwargs))
        return Child()

    monkeypatch.setattr(distribution.subprocess, "Popen", popen)
    assert distribution.launch(None, editor=True) == {
        "started": True,
        "pid": 4321,
        "mode": "project-manager",
        "editor": str(binary),
        "warning": "",
    }
    args, kwargs = calls[0]
    assert args == [str(binary), "--project-manager"]
    assert kwargs["executable"] == str(wrapper)
    assert kwargs["start_new_session"] is True


def test_launch_opens_the_desktop_app_unless_the_editor_is_asked_for(
    source: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    app = executable(tmp_path / "joinery-app", "macos-arm64")
    binary = executable(tmp_path / "godot.macos.editor.arm64", "macos-arm64")
    monkeypatch.setattr(distribution, "app_binary", lambda: app)
    monkeypatch.setattr(distribution, "engine_binary", lambda: binary)
    monkeypatch.setattr(distribution, "wrapped_editor", lambda path: path)
    calls: list[list[str]] = []

    class Child:
        pid = 99

    def popen(args: list[str], **kwargs: object) -> Child:
        calls.append(args)
        assert kwargs["env"]["JOINERY_HOME"] == str(source)  # type: ignore[index]
        return Child()

    monkeypatch.setattr(distribution.subprocess, "Popen", popen)
    assert distribution.launch(None)["mode"] == "app"
    assert calls[-1] == [str(app)]
    assert distribution.launch(None, editor=True)["mode"] == "project-manager"
    assert calls[-1] == [str(binary), "--project-manager"]
    # Without a built app, the plain launch is the Godot-first one.
    monkeypatch.setattr(distribution, "app_binary", lambda: None)
    assert distribution.launch(None)["mode"] == "project-manager"


def test_app_binary_prefers_the_bundled_copy(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("JOINERY_APP_BIN", raising=False)
    root = tmp_path / "Joinery.app/Contents/Resources/joinery"
    root.mkdir(parents=True)
    monkeypatch.setattr(distribution, "ROOT", root)
    assert distribution.app_binary() is None
    name = "joinery-app" + (".exe" if os.name == "nt" else "")
    (tmp_path / "Joinery.app/Contents/MacOS").mkdir()
    bundled = executable(tmp_path / "Joinery.app/Contents/MacOS" / name, "macos-arm64")
    assert distribution.app_binary() == bundled
    override = executable(tmp_path / "elsewhere", "macos-arm64")
    monkeypatch.setenv("JOINERY_APP_BIN", str(override))
    assert distribution.app_binary() == override.resolve()


def test_macos_bundle_carries_the_app_beside_the_editor(
    source: Path, tmp_path: Path
) -> None:
    binary = executable(source / "engine", "macos-arm64")
    app = executable(tmp_path / "joinery-app", "macos-arm64")
    output = tmp_path / "Joinery.zip"
    result = distribution.package(output, desktop=True, binary=binary, app=app)
    assert result["app"] is True
    with zipfile.ZipFile(output) as archive:
        member = "Joinery.app/Contents/MacOS/joinery-app"
        assert archive.read(member) == app.read_bytes()
        assert archive.getinfo(member).external_attr >> 16 & 0o111
        manifest = json.loads(
            archive.read("Joinery.app/Contents/Resources/joinery/manifest.json")
        )
        assert manifest["app"] == member
        assert member in manifest["files"]
        launcher = archive.read("Joinery.app/Contents/MacOS/Joinery").decode()
        assert '"$launcher_dir/joinery-app"' in launcher
        assert "--editor" in launcher


def test_macos_bundle_carries_the_app_as_its_own_bundle(
    source: Path, tmp_path: Path
) -> None:
    # A bare executable beside the editor would show the editor's identity; its own
    # Joinery.app (dev.joinery.app) keeps its Dock icon and notification identity.
    binary = executable(source / "engine", "macos-arm64")
    bundle = tmp_path / "Joinery.app/Contents"
    (bundle / "Resources").mkdir(parents=True)
    (bundle / "MacOS").mkdir()
    app = executable(bundle / "MacOS/joinery-app", "macos-arm64")
    (bundle / "Resources/icon.icns").write_bytes(b"icns-fake")
    (bundle / "Info.plist").write_bytes(
        plistlib.dumps(
            {
                "CFBundleIdentifier": "dev.joinery.app",
                "CFBundleExecutable": "joinery-app",
                "CFBundleIconFile": "icon.icns",
            }
        )
    )
    output = tmp_path / "Joinery.zip"
    distribution.package(output, desktop=True, binary=binary, app=bundle.parent)
    nested = "Joinery.app/Contents/Helpers/Joinery.app/Contents/"
    with zipfile.ZipFile(output) as archive:
        assert archive.read(nested + "MacOS/joinery-app") == app.read_bytes()
        assert archive.getinfo(nested + "MacOS/joinery-app").external_attr >> 16 & 0o111
        assert nested + "Resources/icon.icns" in archive.namelist()
        assert "Joinery.app/Contents/MacOS/joinery-app" not in archive.namelist()
        manifest = json.loads(
            archive.read("Joinery.app/Contents/Resources/joinery/manifest.json")
        )
        assert manifest["app"] == nested + "MacOS/joinery-app"
        launcher = archive.read("Joinery.app/Contents/MacOS/Joinery").decode()
    assert '"$launcher_dir/../Helpers/Joinery.app/Contents/MacOS/joinery-app"' in launcher
    (bundle / "Info.plist").write_bytes(plistlib.dumps({"CFBundleIdentifier": "other"}))
    with pytest.raises(ValueError, match="not the Joinery desktop app bundle"):
        distribution.package(output, desktop=True, binary=binary, app=bundle.parent)


def test_the_app_must_match_the_editor_and_needs_a_desktop_bundle(
    source: Path, tmp_path: Path
) -> None:
    binary = executable(source / "godot.linuxbsd.editor.x86_64", "linux-x86_64")
    wrong = executable(tmp_path / "joinery-app", "macos-arm64")
    with pytest.raises(ValueError, match="desktop app is macos-arm64"):
        distribution.package(tmp_path / "a.tar.gz", desktop=True, binary=binary, app=wrong)
    right = executable(tmp_path / "joinery-app-linux", "linux-x86_64")
    with pytest.raises(ValueError, match="only into a desktop bundle"):
        distribution.package(tmp_path / "b.tar.gz", binary=binary, app=right)


def test_windows_bundle_launcher_opens_the_app(source: Path, tmp_path: Path) -> None:
    binary = executable(source / "godot.windows.editor.x86_64.exe", "windows-x86_64")
    app = executable(tmp_path / "joinery-app.exe", "windows-x86_64")
    output = tmp_path / "windows.zip"
    distribution.package(output, desktop=True, binary=binary, app=app)
    with zipfile.ZipFile(output) as archive:
        assert "joinery/bin/joinery-app.exe" in archive.namelist()
        launcher = archive.read("joinery/Joinery.cmd").decode()
    assert 'start "" "%~dp0bin\\joinery-app.exe" %*' in launcher
    assert '"%first%"=="--editor"' in launcher
    assert "--project-manager" in launcher


@pytest.mark.skipif(os.name == "nt", reason="runs the POSIX launcher with sh")
def test_posix_launcher_sends_options_to_the_editor_and_the_rest_to_the_app(
    source: Path, tmp_path: Path
) -> None:
    binary = executable(source / "godot.linuxbsd.editor.x86_64", "linux-x86_64")
    app = executable(tmp_path / "joinery-app", "linux-x86_64")
    output = tmp_path / "linux.tar.gz"
    distribution.package(output, desktop=True, binary=binary, app=app)
    unpacked = tmp_path / "unpacked"
    with tarfile.open(output) as archive:
        archive.extractall(unpacked, filter="data")
    home = unpacked / "joinery"
    for name, label in (("bin/" + binary.name, "editor"), ("bin/joinery-app", "app")):
        stub = home / name
        stub.write_text(f'#!/bin/sh\necho {label} "$@"\n')
        stub.chmod(0o755)
    fake_uv = tmp_path / "tools/uv"
    fake_uv.parent.mkdir()
    fake_uv.write_text("#!/bin/sh\n")
    fake_uv.chmod(0o755)
    env = {"PATH": f"{fake_uv.parent}:/usr/bin:/bin", "HOME": str(tmp_path)}

    def run(*args: str) -> str:
        # The fixture stands in for subprocess.run (the editor's --version).
        child = subprocess.Popen(
            ["sh", str(home / "Joinery"), *args],
            env=env, stdout=subprocess.PIPE, text=True,
        )  # fmt: skip
        stdout, _ = child.communicate(timeout=30)
        assert child.returncode == 0
        return stdout.strip()

    assert run() == "app"
    assert run("/games/harbour") == "app /games/harbour"
    assert run("--editor") == "editor --project-manager"
    assert run("--editor", "--path", "/games/harbour") == (
        "editor --editor --path /games/harbour"
    )
    assert run("--version") == "editor --version"


def test_app_versions_match_the_package() -> None:
    from joinery.catalog import ROOT
    from release import app_version

    if not (ROOT / "app/package.json").is_file():
        pytest.skip("a release bundle carries the built app, not its sources")
    version = app_version.tag_version(__version__)
    assert app_version.mismatches(version) == []
    assert app_version.tag_version("1.0.0a2") == "1.0.0-alpha.2"
