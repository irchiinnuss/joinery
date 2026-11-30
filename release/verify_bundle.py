"""Validate the actual archive, then use its runtime from an isolated extraction."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import plistlib
import shutil
import signal
import stat
import subprocess
import sys
import tarfile
import tempfile
import zipfile
from pathlib import Path

from joinery import __version__
from joinery.distribution import binary_target


def extract(archive: Path, destination: Path) -> None:
    if archive.suffix == ".zip":
        with zipfile.ZipFile(archive) as package:
            for info in package.infolist():
                target = destination / info.filename
                if (
                    not target.resolve().is_relative_to(destination.resolve())
                    or stat.S_IFMT(info.external_attr >> 16) == stat.S_IFLNK
                ):
                    raise ValueError("Unsafe bundle member: " + info.filename)
                package.extract(info, destination)
                if not info.is_dir():
                    target.chmod(info.external_attr >> 16 & 0o777 or 0o644)
    else:
        with tarfile.open(archive) as package:
            package.extractall(destination, filter="data")


APP_START_SECONDS = 20


def start_app(app: Path, env: dict[str, str], cwd: Path) -> str:
    """Prove the desktop app runs here: ``--version`` when it answers one, else
    a window that is still up after APP_START_SECONDS (then closed).

    Either way an app that cannot load its libraries, its webview or its
    embedded pages exits at once and fails the check.
    """
    process = subprocess.Popen(
        [str(app), "--version"],
        cwd=cwd,
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        # Its own group, so the joinery processes it starts close with it and
        # leave nothing open in the extraction folder.
        start_new_session=sys.platform != "win32",
        creationflags=getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0),
    )
    try:
        stdout, stderr = process.communicate(timeout=APP_START_SECONDS)
    except subprocess.TimeoutExpired:
        if sys.platform == "win32":
            subprocess.run(
                ["taskkill", "/T", "/F", "/PID", str(process.pid)],
                check=False,
                capture_output=True,
            )
        else:
            os.killpg(process.pid, signal.SIGKILL)
        process.communicate()
        return "started"
    if process.returncode == 0 and __version__ in stdout:
        return "version " + stdout.strip()
    raise RuntimeError(
        f"The desktop app exited with {process.returncode} instead of starting:\n"
        + stdout[-2000:]
        + stderr[-2000:]
    )


def verify(
    archive: Path, *, require_app: bool = False, start: bool = False
) -> dict[str, object]:
    with tempfile.TemporaryDirectory(prefix="joinery clean bundle ") as temporary:
        root = Path(temporary).resolve()
        extract(archive, root)
        manifests = list(root.rglob("manifest.json"))
        if len(manifests) != 1:
            raise ValueError("Expected one release file manifest.")
        manifest = json.loads(manifests[0].read_text())
        assert manifest["joinery"] == __version__
        for name, expected in manifest["files"].items():
            file = root / name
            if not file.resolve().is_relative_to(root) or not file.is_file():
                raise ValueError("Missing or unsafe manifest member: " + name)
            if hashlib.sha256(file.read_bytes()).hexdigest() != expected:
                raise ValueError("Bundle file hash mismatch: " + name)
        shipped = {
            p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file()
        }
        if shipped != set(manifest["files"]) | {
            manifests[0].relative_to(root).as_posix()
        }:
            raise ValueError("The bundle contains unmeasured files.")
        if any(
            part in {".private", ".venv", ".joinery", ".git", ".DS_Store", ".env"}
            for name in shipped
            for part in Path(name).parts
        ):
            raise ValueError("Private development state entered the release.")
        runtime = manifests[0].parent
        assert (runtime / "licenses/GODOT-LICENSE.txt").is_file()
        assert (runtime / "licenses/GODOT-COPYRIGHT.txt").is_file()
        if manifest["target"].startswith("macos-") and "Joinery.app" in runtime.parts:
            binary = runtime.parent.parent / "MacOS/Godot"
            launcher = runtime.parent.parent / "MacOS/Joinery"
            assert (runtime.parent / "Joinery.icns").read_bytes()[:4] == b"icns"
            # Notifications show as Joinery only through this helper (desktop_notify.gd).
            notifier = runtime.parent.parent / "Helpers/JoineryNotifier.app/Contents"
            info = plistlib.loads((notifier / "Info.plist").read_bytes())
            assert info["CFBundleIdentifier"] == "org.joinery.notifier"
            assert info["LSUIElement"] is True
            assert (
                binary_target(notifier / "MacOS/JoineryNotifier") == manifest["target"]
            )
            assert (notifier / "Resources/Joinery.icns").read_bytes()[:4] == b"icns"
        else:
            binary = next(
                p
                for p in (runtime / "bin").glob("godot.*.editor.*")
                if not p.name.endswith(".console.exe")
            )
            launcher = runtime / ("Joinery.cmd" if os.name == "nt" else "Joinery")
        assert binary_target(binary) == manifest["target"]
        app = root / manifest["app"] if "app" in manifest else None
        if app is None and require_app:
            raise ValueError("The bundle has no desktop app.")
        if app is not None:
            assert app.is_file() and os.access(app, os.X_OK), manifest["app"]
            assert binary_target(app) == manifest["target"]
            if app.parents[2].suffix == ".app" and app.parents[3].name == "Helpers":
                # Its own bundle, so the Dock and notifications show Joinery's icon.
                contents = app.parents[1]
                assert contents.parent.parent == binary.parent.parent / "Helpers"
                info = plistlib.loads((contents / "Info.plist").read_bytes())
                assert info["CFBundleIdentifier"] == "dev.joinery.app", info
                assert info["CFBundleExecutable"] == app.name
                icon = str(info.get("CFBundleIconFile", ""))
                icon_file = (
                    contents
                    / "Resources"
                    / (icon if icon.endswith(".icns") else icon + ".icns")
                )
                assert icon and icon_file.read_bytes()[:4] == b"icns", icon_file
            elif "Joinery.app" in runtime.parts:
                assert app.parent == binary.parent, "the app sits beside the editor"
            else:
                assert app.parent == runtime / "bin", "the app sits in bin/"
            if launcher.is_file():
                assert app.name in launcher.read_text(encoding="utf-8")
        env = {
            key: value
            for key, value in os.environ.items()
            if key
            not in {
                "JOINERY_GODOT_BIN",
                "JOINERY_HOME",
                "UV_PROJECT_ENVIRONMENT",
                "UV_NO_DEV",
            }
        }
        env["UV_PROJECT_ENVIRONMENT"] = str(root / "private-python")
        env["UV_NO_DEV"] = "1"
        commands = [
            [str(binary), "--version"],
            [
                "uv",
                "run",
                "--frozen",
                "--project",
                str(runtime),
                "joinery",
                "--version",
            ],
            [
                "uv",
                "run",
                "--frozen",
                "--project",
                str(runtime),
                "joinery",
                "new",
                str(root / "fresh project"),
                "--name",
                "Alpha Bundle Check",
                "--tools",
                "godot,blender",
            ],
            [
                "uv",
                "run",
                "--frozen",
                "--project",
                str(runtime),
                "joinery",
                "update-addon",
                "--project",
                str(root / "fresh project"),
            ],
            [
                "uv",
                "run",
                "--frozen",
                "--project",
                str(runtime),
                "joinery",
                "check",
                "all",
            ],
        ]
        for argv in commands:
            result = subprocess.run(
                argv,
                cwd=runtime,
                env=env,
                check=False,
                capture_output=True,
                text=True,
                timeout=120,
            )
            if result.returncode:
                raise RuntimeError(
                    "Extracted bundle command failed:\n"
                    + result.stdout[-2000:]
                    + result.stderr[-2000:]
                )
        assert (root / "fresh project/addons/joinery/plugin.gd").is_file()
        if launcher.is_file() and os.name != "nt":
            result = subprocess.run(
                [str(launcher), "--version"],
                cwd=root,
                env=env,
                check=True,
                capture_output=True,
                text=True,
                timeout=30,
            )
            assert manifest["engine"] in result.stdout
        app_start = "not run"
        if app is not None and start:
            app_env = dict(env, JOINERY_HOME=str(runtime))
            app_env["JOINERY_APP_CACHE"] = str(root / "app-cache")
            app_start = start_app(app, app_env, root)
        assert not (runtime / ".venv").exists()
        return {
            "archive": str(archive),
            "target": manifest["target"],
            "files": len(manifest["files"]),
            "clean_install": "passed",
            "native_version": manifest["engine"],
            "app": manifest.get("app", "none"),
            "app_start": app_start,
        }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("archive", type=Path)
    parser.add_argument(
        "--require-app",
        action="store_true",
        help="fail when the desktop app is missing",
    )
    parser.add_argument(
        "--start-app",
        action="store_true",
        help="start the bundled desktop app (opens a window; CI only, never locally)",
    )
    args = parser.parse_args()
    if shutil.which("uv") is None:
        raise ValueError("Install uv to exercise the extracted runtime.")
    result = verify(
        args.archive.resolve(), require_app=args.require_app, start=args.start_app
    )
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
