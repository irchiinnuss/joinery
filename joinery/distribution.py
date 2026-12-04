"""Self-contained source/engine bundles with a measured file manifest."""

from __future__ import annotations

import gzip
import hashlib
import io
import json
import os
import plistlib
import re
import shutil
import struct
import subprocess
import sys
import tarfile
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from joinery import __version__
from joinery.bootstrap import addon_version
from joinery.catalog import ROOT

STOCK_WARNING = (
    "Using a stock Godot 4.7: Joinery's editor patches are missing, so the "
    "Journeyman sidebar and the review panels won't be there. Build the Joinery "
    "editor (godot_patches/fork.sh build) or pick it in Settings › Advanced › "
    "Godot editor."
)


def config_dir() -> Path:
    """The desktop app's settings folder, shared with the CLI (``editor.json``)."""
    override = os.environ.get("JOINERY_CONFIG_DIR")
    if override:
        return Path(override)
    if sys.platform == "darwin":
        return Path.home() / "Library/Application Support/Joinery"
    base = os.environ.get("XDG_CONFIG_HOME") or str(Path.home() / ".config")
    return Path(base) / "joinery"


def _runnable(path: Path) -> Path | None:
    """An executable file, or a macOS ``.app`` bundle's executable."""
    if path.suffix == ".app" and path.is_dir():
        info = path / "Contents/Info.plist"
        name = "Godot"
        try:
            name = str(plistlib.loads(info.read_bytes()).get("CFBundleExecutable") or name)
        except (OSError, plistlib.InvalidFileException, ValueError):
            pass
        exe = path / "Contents/MacOS" / name
        return exe if exe.is_file() and os.access(exe, os.X_OK) else None
    if path.is_file() and os.access(path, os.X_OK):
        return path.resolve()
    return None


def _setting() -> Path | None:
    try:
        data = json.loads((config_dir() / "editor.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    value = str(data.get("godot_editor") or "") if isinstance(data, dict) else ""
    return Path(value) if value else None


def _built_in(root: Path) -> Path | None:
    for folder in (root / "bin", root / "godot_patches/godot-src/bin"):
        for path in sorted(folder.glob("godot.*.editor.*")):
            if (
                path.is_file()
                and not path.name.endswith(".console.exe")
                and os.access(path, os.X_OK)
            ):
                return path
    return None


def _bundled(root: Path) -> Path | None:
    if root.parent.name == "Resources" and root.parent.parent.name == "Contents":
        bundled = root.parent.parent / "MacOS/Godot"
        if bundled.is_file():
            return bundled
    return None


def other_installs(root: Path) -> list[Path]:
    """Other Joinery installs: a worktree's main tree, ``joinery*`` folders beside
    ``root`` and in the home folder, and a Joinery.app in /Applications."""
    out: list[Path] = []

    def push(p: Path) -> None:
        try:
            p = p.resolve()
        except OSError:
            return
        if p != root.resolve() and p not in out and (p / "joinery").is_dir():
            out.append(p)

    git = root / ".git"
    if git.is_file():
        text = git.read_text(encoding="utf-8", errors="replace").strip()
        if text.startswith("gitdir:"):
            gitdir = Path(text.removeprefix("gitdir:").strip())
            # <main>/.git/worktrees/<name> -> <main>
            if len(gitdir.parents) >= 3:
                push(gitdir.parents[2])
    for folder in (root.parent, Path.home()):
        try:
            found = sorted(
                p for p in folder.iterdir()
                if p.is_dir() and p.name.lower().startswith("joinery")
            )
        except OSError:
            continue
        for p in found:
            push(p)
    push(Path("/Applications/Joinery.app/Contents/Resources/joinery"))
    return out


def stock_godot() -> Path | None:
    """A stock Godot 4.7 the system knows (LaunchServices on macOS, PATH elsewhere)."""
    if sys.platform == "darwin":
        try:
            found = subprocess.run(
                ["/usr/bin/mdfind", "kMDItemCFBundleIdentifier == 'org.godotengine.godot'"],
                capture_output=True, text=True, timeout=10, check=False,
            ).stdout.splitlines()
        except (OSError, subprocess.SubprocessError):
            return None
        apps = [Path(a) for a in found if a.endswith(".app") and "/godot-src/" not in a]
        apps.sort(key=lambda a: not str(a).startswith("/Applications"))
        for app in apps:
            try:
                info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
            except (OSError, plistlib.InvalidFileException, ValueError):
                continue
            version = str(info.get("CFBundleShortVersionString") or "")
            if version == "4.7" or version.startswith("4.7."):
                exe = _runnable(app)
                if exe:
                    return exe
        return None
    for name in ("godot4", "godot"):
        found_bin = shutil.which(name)
        if found_bin:
            return Path(found_bin)
    return None


def editor_choice(root: Path | None = None) -> dict[str, Any]:
    """The Godot editor to run and why, in the desktop app's order (app/src-tauri
    /src/godot_bin.rs): ``JOINERY_GODOT_BIN``, the path set in Settings › Advanced ›
    Godot editor, this install's built editor, the release bundle's, another
    Joinery install's (run where it is, never changed), then a stock Godot 4.7
    (with a warning: Joinery's editor patches are missing)."""
    root = root or ROOT
    override = os.environ.get("JOINERY_GODOT_BIN")
    if override and Path(override).is_file():
        return {"path": Path(override).resolve(), "source": "env", "warning": ""}
    setting = _setting()
    picked = _runnable(setting) if setting else None
    if picked:
        joinery_own = (
            picked.name.startswith("godot.") and ".editor." in picked.name
        ) or "Joinery.app/Contents/MacOS/" in str(picked)
        return {
            "path": picked,
            "source": "setting",
            "warning": "" if joinery_own else STOCK_WARNING,
        }
    for source, found in (("install", _built_in(root)), ("bundled", _bundled(root))):
        if found:
            return {"path": found, "source": source, "warning": ""}
    for other in other_installs(root):
        found = _built_in(other) or _bundled(other)
        if found:
            return {"path": found, "source": "other_install", "warning": ""}
    stock = stock_godot()
    if stock:
        return {"path": stock, "source": "stock", "warning": STOCK_WARNING}
    raise ValueError(
        "No Godot editor found. Build the Joinery editor with godot_patches/fork.sh "
        "build, or pick a Godot editor in Settings › Advanced › Godot editor."
    )


def engine_binary() -> Path:
    path: Path = editor_choice()["path"]
    return path


APP_NAME = "joinery-app"
# On macOS the desktop app ships as its own bundle (dev.joinery.app, built by
# app/scripts/bundle-macos.sh) inside the editor's Joinery.app: run from its own
# bundle it gets its own Dock icon and notification identity, where a bare
# executable beside the editor would borrow the editor's.
APP_BUNDLE = "Helpers/Joinery.app"
APP_BUNDLE_ID = "dev.joinery.app"


def app_binary() -> Path | None:
    """The Joinery desktop app (the Tauri shell), or None when none is built.

    ``JOINERY_APP_BIN`` first, then the copy a release bundle carries (beside the
    editor in ``Joinery.app/Contents/MacOS``, or in ``bin/``), then a local
    ``rs/target`` release build of the app crate (a debug build loads its pages
    from the Vite dev server, so it is never picked).
    """
    name = APP_NAME + (".exe" if os.name == "nt" else "")
    override = os.environ.get("JOINERY_APP_BIN")
    if override and Path(override).is_file():
        return Path(override).resolve()
    candidates = [ROOT / "bin" / name]
    if ROOT.parent.name == "Resources" and ROOT.parent.parent.name == "Contents":
        candidates[:0] = [
            ROOT.parent.parent / APP_BUNDLE / "Contents/MacOS" / name,
            ROOT.parent.parent / "MacOS" / name,
        ]
    candidates += [
        ROOT / "rs/target" / profile / name
        for profile in ("release-app", "release")
    ]
    for path in candidates:
        if path.is_file() and os.access(path, os.X_OK):
            return path
    return None


def binary_target(binary: Path) -> str:
    """Read executable headers so a release cannot silently mislabel its target."""
    with binary.open("rb") as source:
        header = source.read(4096)
    if header.startswith(b"\x7fELF") and len(header) >= 20:
        endian = "<" if header[5] == 1 else ">"
        machine = struct.unpack_from(endian + "H", header, 18)[0]
        arch = {62: "x86_64", 183: "arm64"}.get(machine)
        if arch:
            return "linux-" + arch
    if header.startswith(b"MZ") and len(header) >= 64:
        offset = struct.unpack_from("<I", header, 60)[0]
        if offset + 6 <= len(header) and header[offset : offset + 4] == b"PE\0\0":
            machine = struct.unpack_from("<H", header, offset + 4)[0]
            arch = {0x8664: "x86_64", 0xAA64: "arm64"}.get(machine)
            if arch:
                return "windows-" + arch
    if len(header) >= 8 and header[:4] in {b"\xcf\xfa\xed\xfe", b"\xfe\xed\xfa\xcf"}:
        endian = "<" if header[0] == 0xCF else ">"
        cpu = struct.unpack_from(endian + "I", header, 4)[0]
        arch = {0x1000007: "x86_64", 0x100000C: "arm64"}.get(cpu)
        if arch:
            return "macos-" + arch
    if header[:4] == b"\xca\xfe\xba\xbe" and len(header) >= 48:
        count = struct.unpack_from(">I", header, 4)[0]
        if count == 2 and {
            struct.unpack_from(">I", header, 8 + i * 20)[0] for i in range(2)
        } == {0x1000007, 0x100000C}:
            return "macos-universal"
    raise ValueError("Unsupported or invalid editor executable header.")


def windows_runtime_files(binary: Path) -> list[Path]:
    """Select only matching original Godot runtime DLLs, never CI Mesa DLLs."""
    names = ("D3D12Core.dll", "d3d12SDKLayers.dll", "WinPixEventRuntime.dll")
    files = [binary.with_name(name) for name in names if binary.with_name(name).is_file()]
    if any(path.name == names[0] for path in files) != any(
        path.name == names[1] for path in files
    ):
        raise ValueError("The native Windows D3D12 runtime is incomplete.")
    target = binary_target(binary)
    for runtime in files:
        if binary_target(runtime) != target:
            raise ValueError("Windows runtime DLL architecture mismatch: " + runtime.name)
    return files


def windows_runtime_notices(binary: Path) -> list[Path]:
    """Shipping runtime SDK binaries requires their accompanying upstream terms."""
    names = []
    if binary.with_name("D3D12Core.dll").is_file():
        names += [
            "MICROSOFT-DIRECTX-LICENSE.txt", "MICROSOFT-DIRECTX-CODE-LICENSE.txt",
            "MICROSOFT-DIRECTX-DISTRIBUTABLES.txt", "MICROSOFT-DIRECTX-README.md",
        ]
    if binary.with_name("WinPixEventRuntime.dll").is_file():
        names += ["WINPIX-LICENSE.txt", "WINPIX-THIRD-PARTY-NOTICES.txt"]
    notices = [binary.parent / "runtime-licenses" / name for name in names]
    if any(not path.is_file() for path in notices):
        raise ValueError("Windows runtime SDK notices are missing from the build output.")
    return notices


def _source_files() -> dict[str, Path]:
    files: dict[str, Path] = {}
    folders = [
        "joinery",
        "bridge",
        "servers",
        "policy",
        "templates",
        "blueprints",
        "features",
        "kits",
        "godot_addon",
        "godot_patches/patches",
        "sandbox",
        "docs",
        "tests",
        "evals",
        "testbed",
        "licenses",
        "release",
    ]
    for folder in folders:
        for path in (ROOT / folder).rglob("*"):
            if path.relative_to(ROOT).as_posix() == "testbed/addons/joinery":
                continue  # Windows Git can materialize the directory symlink as text.
            if path.is_file() and not {
                "__pycache__",
                ".DS_Store",
                ".pytest_cache",
                ".godot",
                ".joinery",
                ".private",
                ".venv",
                ".git",
                ".env",
            }.intersection(path.parts):
                if not path.resolve().is_relative_to(ROOT):
                    raise ValueError(
                        "Distribution inputs cannot link outside this installation."
                    )
                files[path.relative_to(ROOT).as_posix()] = path
    # pathlib does not recurse through the test project's internal addon symlink.
    # Store real files so the sample remains usable in a plain extracted bundle.
    for relative, path in list(files.items()):
        if relative.startswith("godot_addon/joinery/"):
            files[relative.replace("godot_addon/", "testbed/addons/", 1)] = path
    for relative in [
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
    ]:
        files[relative] = ROOT / relative
    for required in ("licenses/GODOT-LICENSE.txt", "licenses/GODOT-COPYRIGHT.txt"):
        if required not in files:
            raise ValueError(
                "The release is missing required Godot notices: " + required
            )
    return files


@dataclass(frozen=True)
class _Entry:
    source: Path | bytes
    executable: bool = False

    def read(self) -> bytes:
        return (
            self.source.read_bytes() if isinstance(self.source, Path) else self.source
        )


def _archive(output: Path, entries: dict[str, _Entry]) -> None:
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.suffix == ".zip":
        with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for name, entry in sorted(entries.items()):
                info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
                info.create_system = 3
                info.external_attr = (0o100755 if entry.executable else 0o100644) << 16
                info.compress_type = zipfile.ZIP_DEFLATED
                archive.writestr(info, entry.read())
        return
    if not output.name.endswith(".tar.gz"):
        raise ValueError("Use a .zip or .tar.gz release archive.")
    with (
        output.open("wb") as raw,
        gzip.GzipFile(filename="", fileobj=raw, mode="wb", mtime=0) as compressed,
        tarfile.open(fileobj=compressed, mode="w") as archive,
    ):
        for name, entry in sorted(entries.items()):
            data = entry.read()
            tar_info = tarfile.TarInfo(name)
            tar_info.size = len(data)
            tar_info.mode = 0o755 if entry.executable else 0o644
            archive.addfile(tar_info, io.BytesIO(data))


def bundle_version(version: str = __version__) -> str:
    """The macOS bundle's short version: release numbers only, as Apple requires."""
    match = re.match(r"\d+(\.\d+){0,2}", version)
    return match.group(0) if match else "0"


def bundle_info(executable: str, identifier: str) -> dict[str, Any]:
    """Joinery.app's Info.plist: the release bundle and the dev wrapper share it."""
    return {
        "CFBundleName": "Joinery",
        "CFBundleDisplayName": "Joinery",
        "CFBundleIdentifier": identifier,
        "CFBundleExecutable": executable,
        "CFBundleIconFile": "Joinery",
        "CFBundlePackageType": "APPL",
        "CFBundleShortVersionString": bundle_version(),
        "CFBundleVersion": "1",
        "NSHighResolutionCapable": True,
        "LSMinimumSystemVersion": "13.0",
        "NSPrincipalClass": "NSApplication",
    }


ICON_SIZES = (16, 32, 48, 64, 128, 256, 512)


def _icon(name: str) -> Path:
    """A built Joinery icon (release/icon/build_icons.py writes them, hashed)."""
    path = ROOT / "release/icon/dist" / name
    if not path.is_file():
        raise ValueError(
            f"Missing the Joinery icon {name}; run release/icon/build_icons.py."
        )
    return path


def _launcher(
    binary: str, *, macos: bool = False, app: bool = False, app_bundle: bool = False
) -> bytes:
    """The POSIX launcher: no arguments (or a project path) opens the desktop app;
    ``--editor`` and any other option go to the Godot editor, as before 1.0."""
    root = '"$launcher_dir/../Resources/joinery"' if macos else '"$launcher_dir"'
    executable = (
        '"$launcher_dir/Godot"' if macos else '"$JOINERY_HOME/bin/' + binary + '"'
    )
    desktop_app = (
        '"$launcher_dir/../' + APP_BUNDLE + "/Contents/MacOS/" + APP_NAME + '"'
        if macos and app_bundle
        else '"$launcher_dir/' + APP_NAME + '"'
        if macos
        else '"$JOINERY_HOME/bin/' + APP_NAME + '"'
    )
    if app:
        dispatch = (
            'case "${1:-}" in\n'
            '  --editor) if [ "$#" -eq 1 ]; then set -- --project-manager; fi ;;\n'
            "  -*) ;;\n"
            "  *) exec " + desktop_app + ' "$@" ;;\n'
            "esac\n"
        )
    else:
        dispatch = 'if [ "$#" -eq 0 ]; then set -- --project-manager; fi\n'
    return (
        "#!/bin/sh\nset -eu\n"
        'launcher_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\n'
        "JOINERY_HOME=" + root + "\nexport JOINERY_HOME\n"
        'PATH="$HOME/.local/bin:$HOME/.cargo/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"\nexport PATH\n'
        'runtime_id=$(printf "%s" "$JOINERY_HOME" | cksum | cut -d " " -f 1)\n'
        + (
            'joinery_cache="$HOME/Library/Caches/Joinery"\n'
            if macos
            else 'joinery_cache="${XDG_CACHE_HOME:-$HOME/.cache}/joinery"\n'
        )
        + 'UV_PROJECT_ENVIRONMENT="$joinery_cache/python-'
        + __version__
        + '-$runtime_id"\n'
        "UV_NO_DEV=1\nexport UV_PROJECT_ENVIRONMENT UV_NO_DEV\n"
        "if ! command -v uv >/dev/null 2>&1; then\n"
        + (
            '  /usr/bin/osascript -e \'display alert "Joinery needs uv" message "Install uv from astral.sh/uv, then reopen Joinery. Setup instructions are included in the application README."\'\n'
            if macos
            else '  printf "%s\\n" "Joinery needs uv. Install it from astral.sh/uv, then reopen Joinery." >&2\n'
        )
        + "  exit 1\nfi\n"
        + dispatch
        + "exec " + executable + ' "$@"\n'
    ).encode()


def _windows_launcher(binary: str, *, app: bool = False) -> bytes:
    """Joinery.cmd: the same choice as the POSIX launcher."""
    editor = '"%~dp0bin\\' + binary + '"'
    lines = [
        "@echo off",
        "setlocal",
        'set "JOINERY_HOME=%~dp0"',
        'set "UV_NO_DEV=1"',
        'set "UV_PROJECT_ENVIRONMENT=%LOCALAPPDATA%\\Joinery\\python-' + __version__ + '"',
        "where uv >nul 2>nul",
        "if errorlevel 1 (",
        " echo Joinery needs uv. Install it from astral.sh/uv, then reopen Joinery.",
        " pause",
        " exit /b 1",
        ")",
    ]
    if app:
        desktop_app = '"%~dp0bin\\' + APP_NAME + '.exe"'
        lines += [
            'set "first=%~1"',
            'if "%first%"=="--editor" (',
            ' if "%~2"=="" (',
            "  " + editor + " --project-manager",
            " ) else (",
            "  " + editor + " %*",
            " )",
            " exit /b",
            ")",
            'if "%first:~0,1%"=="-" (',
            " " + editor + " %*",
            " exit /b",
            ")",
            # The app is a GUI program: start it and let this window close.
            'start "" ' + desktop_app + " %*",
            "exit /b",
        ]
    else:
        lines += [
            'if "%~1"=="" (',
            " " + editor + " --project-manager",
            ") else (",
            " " + editor + " %*",
            ")",
        ]
    return ("\r\n".join(lines) + "\r\n").encode()


def package(
    output: Path,
    *,
    desktop: bool = False,
    target: str = "",
    binary: Path | None = None,
    notifier: Path | None = None,
    app: Path | None = None,
) -> dict[str, Any]:
    """Package on the target host; its binary must execute and identify itself.

    ``notifier`` is a built JoineryNotifier.app (``joinery notifier build``) that a
    macOS desktop bundle carries in ``Contents/Helpers``. ``app`` is the built
    desktop app (``npm run build:app`` in app/): the launcher opens it, and the
    editor stays one ``--editor`` away.
    """
    output = output.resolve()
    binary = (binary or engine_binary()).resolve()
    actual_target = binary_target(binary)
    if target and target != actual_target:
        raise ValueError(f"Requested {target}, but the executable is {actual_target}.")
    if notifier is not None and not (desktop and actual_target.startswith("macos-")):
        raise ValueError("The notifier goes only into a macOS desktop bundle.")
    app_bundle: Path | None = None
    if app is not None:
        app = app.resolve()
        if not desktop:
            raise ValueError("The desktop app goes only into a desktop bundle.")
        if app.is_dir():
            # A built Joinery.app (app/scripts/bundle-macos.sh): shipped whole.
            if not actual_target.startswith("macos-"):
                raise ValueError("A desktop app bundle goes only into a macOS bundle.")
            info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
            if info.get("CFBundleIdentifier") != APP_BUNDLE_ID:
                raise ValueError(f"{app} is not the Joinery desktop app bundle.")
            app_bundle, app = app, app / "Contents/MacOS" / APP_NAME
        if binary_target(app) != actual_target:
            raise ValueError(
                f"The desktop app is {binary_target(app)}, but the editor is {actual_target}."
            )
    version = subprocess.run(
        [str(binary), "--version"], capture_output=True, text=True, check=True
    ).stdout.strip()
    if not version:
        raise ValueError("The editor returned no version; refusing to package it.")
    root = "joinery/"
    executable_name = root + "bin/" + binary.name
    if desktop and actual_target.startswith("macos-"):
        root = "Joinery.app/Contents/Resources/joinery/"
        executable_name = "Joinery.app/Contents/MacOS/Godot"
    entries = {
        root + name: _Entry(path, os.access(path, os.X_OK))
        for name, path in _source_files().items()
    }
    entries[executable_name] = _Entry(binary, True)
    if app_bundle is not None:
        for path in sorted(app_bundle.rglob("*")):
            if path.is_symlink():
                raise ValueError(f"The desktop app bundle has a link: {path}")
            if path.is_file():
                inside = path.relative_to(app_bundle).as_posix()
                entries[f"Joinery.app/Contents/{APP_BUNDLE}/{inside}"] = _Entry(
                    path, os.access(path, os.X_OK)
                )
    elif app is not None:
        app_name = APP_NAME + (".exe" if actual_target.startswith("windows-") else "")
        entries[
            "Joinery.app/Contents/MacOS/" + app_name
            if actual_target.startswith("macos-")
            else root + "bin/" + app_name
        ] = _Entry(app, True)
    if actual_target.startswith("windows-"):
        console = binary.with_name(binary.stem + ".console.exe")
        if console.is_file():
            entries[root + "bin/" + console.name] = _Entry(console, True)
        for runtime in windows_runtime_files(binary):
            entries[root + "bin/" + runtime.name] = _Entry(runtime)
        for notice in windows_runtime_notices(binary):
            entries[root + "licenses/" + notice.name] = _Entry(notice)
    if desktop and actual_target.startswith("macos-"):
        entries["Joinery.app/Contents/MacOS/Joinery"] = _Entry(
            _launcher(
                binary.name,
                macos=True,
                app=app is not None,
                app_bundle=app_bundle is not None,
            ),
            True,
        )
        entries["Joinery.app/Contents/Resources/Joinery.icns"] = _Entry(
            _icon("joinery.icns")
        )
        if notifier is not None:
            from joinery.notifier import bundle_files

            if not (notifier / "Contents/Info.plist").is_file():
                raise ValueError(f"{notifier} is not a built JoineryNotifier.app.")
            for name, path in bundle_files(notifier).items():
                entries[name] = _Entry(path, os.access(path, os.X_OK))
        entries["Joinery.app/Contents/Info.plist"] = _Entry(
            plistlib.dumps(bundle_info("Joinery", "org.joinery.editor"))
        )
    elif desktop and actual_target.startswith("windows-"):
        entries[root + "Joinery.cmd"] = _Entry(
            _windows_launcher(binary.name, app=app is not None)
        )
        # The editor executable carries the icon itself; this copy is for shortcuts.
        entries[root + "Joinery.ico"] = _Entry(_icon("joinery.ico"))
    elif desktop:
        entries[root + "Joinery"] = _Entry(
            _launcher(binary.name, app=app is not None), True
        )
        # The freedesktop layout, ready to copy under ~/.local.
        entries[root + "share/applications/joinery.desktop"] = _Entry(
            _icon("joinery.desktop")
        )
        for size in ICON_SIZES:
            entries[root + f"share/icons/hicolor/{size}x{size}/apps/joinery.png"] = (
                _Entry(_icon(f"joinery-{size}.png"))
            )
    manifest = {
        name: hashlib.sha256(entry.read()).hexdigest()
        for name, entry in sorted(entries.items())
    }
    metadata = {
        "joinery": __version__,
        "engine": version,
        "target": actual_target,
        "addon": addon_version(),
        "files": manifest,
    }
    if app is not None:
        metadata["app"] = next(
            name for name in manifest if Path(name).stem == APP_NAME
        )
    entries[root + "manifest.json"] = _Entry(
        json.dumps(metadata, sort_keys=True, indent=2).encode()
    )
    _archive(output, entries)
    digest = hashlib.sha256(output.read_bytes()).hexdigest()
    output.with_name(output.name + ".sha256").write_text(
        digest + "  " + output.name + "\n"
    )
    return {
        "path": str(output),
        "sha256": digest,
        "joinery": __version__,
        "target": actual_target,
        "engine": version,
        "app": app is not None,
        "files": len(manifest),
    }


DEV_APP = Path.home() / "Library/Caches/Joinery/dev-app/Joinery.app"
DEV_IDENTIFIER = "org.joinery.editor.dev"


def _write_if_changed(path: Path, data: bytes) -> bool:
    if path.is_file() and path.read_bytes() == data:
        return False
    staged = path.with_name(path.name + ".new")
    staged.write_bytes(data)
    os.replace(staged, path)
    return True


def dev_app(binary: Path, app: Path | None = None, *, copy_only: bool = False) -> Path:
    """Wrap a bare macOS editor build in Joinery.app; return the wrapped executable.

    macOS names a process in the Dock and app switcher after the bundle its
    executable sits in, so a locally built ``godot.macos.editor.arm64`` shows its
    file name and no icon. The wrapper holds the binary as ``Contents/MacOS/Joinery``
    (a hard link, or a copy across volumes: a symlink would resolve back out of
    the bundle), the release Info.plist with a dev identifier, and the Joinery
    icon. It is refreshed only when the binary changes. The process listing still
    shows the real binary's path, since ``launch`` keeps it as ``argv[0]``.
    """
    app = app or DEV_APP
    contents = app / "Contents"
    folder = contents / "MacOS"
    folder.mkdir(parents=True, exist_ok=True)
    (contents / "Resources").mkdir(exist_ok=True)
    changed = _write_if_changed(
        contents / "Info.plist",
        plistlib.dumps(bundle_info("Joinery", DEV_IDENTIFIER)),
    )
    try:
        changed |= _write_if_changed(
            contents / "Resources/Joinery.icns", _icon("joinery.icns").read_bytes()
        )
    except ValueError:
        pass  # Still name the process Joinery without the icon.
    for stale in folder.iterdir():
        if stale.name != "Joinery":
            stale.unlink()
    wrapped = folder / "Joinery"
    source = binary.stat()
    current = wrapped.stat() if wrapped.is_file() else None
    if current is None or not (
        os.path.samestat(source, current)
        or (current.st_size, current.st_mtime_ns)
        == (source.st_size, source.st_mtime_ns)
    ):
        staged = wrapped.with_name(wrapped.name + ".new")
        staged.unlink(missing_ok=True)
        if copy_only:
            shutil.copy2(binary, staged)
        else:
            try:
                os.link(binary, staged)
            except OSError:
                shutil.copy2(binary, staged)
        os.replace(staged, wrapped)
        changed = True
    if changed:
        os.utime(app)  # LaunchServices rereads a bundle whose date moved.
    return wrapped


def wrapped_editor(binary: Path, *, copy_only: bool = False) -> Path:
    """The executable to start for ``binary``: on macOS a bare build runs from
    the dev Joinery.app; anything else (and any failure to wrap) runs as is."""
    if sys.platform != "darwin" or any(
        parent.suffix == ".app" for parent in binary.parents
    ):
        return binary
    try:
        return dev_app(binary, copy_only=copy_only)
    except OSError:
        return binary


def launch(project: Path | None, *, editor: bool = False) -> dict[str, Any]:
    """Open Joinery: the desktop app, or with ``editor`` (or no app built) the
    Godot-first launch, the project manager or the project's editor."""
    desktop_app = None if editor else app_binary()
    env = dict(os.environ, JOINERY_HOME=str(ROOT))
    if project is not None:
        from joinery.bootstrap import update_addon

        update_addon(project.resolve())
    if desktop_app is not None:
        child = subprocess.Popen(
            [str(desktop_app), *([str(project.resolve())] if project else [])],
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
        return {"started": True, "pid": child.pid, "mode": "app"}
    binary = engine_binary()
    joinery_own = (
        binary.name.startswith("godot.") and ".editor." in binary.name
    ) or "Joinery.app/Contents/MacOS/" in str(binary)
    # Another install's editor is copied (never hardlinked) into the dev .app bundle on macOS
    # so macOS gives it a Dock icon, menu bar and proper AppKit activation without touching the other tree.
    foreign = any(other in binary.parents for other in other_installs(ROOT))
    editor_args = (
        ["--editor", "--path", str(project.resolve())]
        if project is not None
        else ["--project-manager"]
    )
    scene = (os.environ.get("JOINERY_GODOT_SCENE") or "").strip()
    if project is not None and scene:
        res_scene = scene if scene.startswith("res://") else f"res://{scene.lstrip('/')}"
        editor_args.append(res_scene)
    args = [str(binary), *editor_args]
    exe = wrapped_editor(binary, copy_only=foreign) if foreign else wrapped_editor(binary)
    bundle = (
        next((p for p in exe.parents if p.suffix == ".app"), None)
        if sys.platform == "darwin"
        else None
    )
    if bundle is not None and bundle.is_dir():
        # Launch through macOS LaunchServices (`open -n -a`) so AppKit registers it as a
        # real foreground app (Dock icon, menu bar, active window) instead of a detached
        # background process frozen on the desktop.
        subprocess.run(
            ["/usr/bin/open", "-n", "-a", str(bundle), "--args", *editor_args],
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=True,
        )
        pid = _find_launched_pid(exe, project)
        return {
            "started": True,
            "pid": pid,
            "mode": "editor" if project else "project-manager",
            "editor": str(binary),
            "warning": "" if joinery_own else STOCK_WARNING,
        }
    # argv[0] stays the real binary, so process listings that look for this
    # editor by its path see the same command line; only the image differs.
    child = subprocess.Popen(
        args,
        executable=str(exe),
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )
    return {
        "started": True,
        "pid": child.pid,
        "mode": "editor" if project else "project-manager",
        "editor": str(binary),
        "warning": "" if joinery_own else STOCK_WARNING,
    }


def _find_launched_pid(exe: Path, project: Path | None) -> int | None:
    """Find the PID of a macOS editor just started via `open -n -a`."""
    needle = str(project.resolve()) if project is not None else "--project-manager"
    try:
        out = subprocess.check_output(["ps", "-Ao", "pid=,args="], text=True)
    except OSError:
        return None
    exe_str = str(exe)
    best: int | None = None
    for line in out.splitlines():
        parts = line.strip().split(None, 1)
        if len(parts) != 2:
            continue
        pid_s, cmd = parts
        if exe_str in cmd and needle in cmd:
            try:
                best = int(pid_s)
            except ValueError:
                pass
    return best
