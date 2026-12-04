"""Open native documents in desktop tools, independently of MCP readiness.

Never run a recipe or an MCP command to open a document. In particular,
SuperCollider documents go to scide, not sclang (which executes them).
"""

from __future__ import annotations

import shlex
import shutil
import subprocess
import sys
import tempfile
import time
import tomllib
from dataclasses import dataclass
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field


@dataclass(frozen=True)
class DesktopTool:
    command: str
    app: str
    extensions: tuple[str, ...]
    native: tuple[str, ...]


IMAGES = (".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tga", ".tif", ".tiff", ".exr")
AUDIO = (".wav", ".ogg", ".mp3", ".flac", ".aiff", ".aif")
TOOLS = {
    "blender": DesktopTool("blender", "Blender", (".blend",), (".blend",)),
    "krita": DesktopTool(
        "krita", "krita", (".kra", ".ora", ".psd", *IMAGES), (".kra",)
    ),
    "gimp": DesktopTool("gimp", "GIMP", (".xcf", ".ora", ".psd", *IMAGES), (".xcf",)),
    "inkscape": DesktopTool(
        "inkscape", "Inkscape", (".svg", ".svgz"), (".svg", ".svgz")
    ),
    # Audacity edits run in its offline worker; Open in Audacity is the
    # desktop app. Other programs are added per project with a
    # [desktop.<id>] entry in joinery.toml.
    "audacity": DesktopTool(
        "audacity", "Audacity", (".aup3", ".aup", *AUDIO), (".aup3", ".aup")
    ),
    "supercollider": DesktopTool(
        "scide", "SuperCollider", (".scd", ".sc"), (".scd", ".sc")
    ),
    "material-maker": DesktopTool(
        "material-maker", "Material Maker", (".ptex",), (".ptex",)
    ),
    "godot": DesktopTool(
        "godot", "Godot", (".tscn", ".tres", ".gd", ".godot"), (".tscn", ".tres", ".gd")
    ),
}


class DesktopOverride(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    command: str = Field(min_length=1)
    args: tuple[str, ...] = ()
    extensions: tuple[str, ...] = ()


# macOS bundle identifiers: the app is found by LaunchServices wherever it is
# installed (not only /Applications), before any command on PATH.
BUNDLE_IDS: dict[str, tuple[str, ...]] = {
    "blender": ("org.blenderfoundation.blender",),
    "krita": ("org.kde.krita",),
    "gimp": ("org.gimp.gimp-3", "org.gimp.gimp-3.0", "org.gimp.gimp-2.10", "org.gimp.gimp"),
    "inkscape": ("org.inkscape.Inkscape",),
    "audacity": ("org.audacityteam.audacity",),
    "supercollider": ("net.sourceforge.supercollider",),
    "material-maker": ("com.rodzlabs.materialmaker",),
    "godot": ("org.godotengine.godot",),
}


class LaunchFailed(ValueError):
    """The program was found but didn't start: what ran, its exit code and stderr."""

    def __init__(self, message: str, command: list[str], code: int | None, stderr: str):
        super().__init__(message)
        self.command = command
        self.code = code
        self.stderr = stderr

    def details(self) -> dict[str, object]:
        return {
            "command": shlex.join(self.command),
            "code": self.code,
            "stderr": self.stderr[-64 * 1024 :],
        }


def mac_app(tool: str, spec: DesktopTool | None) -> Path | None:
    """The tool's .app on macOS: by bundle id (LaunchServices), then by name in
    /Applications and ~/Applications."""
    if sys.platform != "darwin":
        return None
    for bundle in BUNDLE_IDS.get(tool, ()):
        try:
            found = subprocess.run(
                ["/usr/bin/mdfind", f"kMDItemCFBundleIdentifier == '{bundle}'"],
                capture_output=True, text=True, timeout=10, check=False,
            ).stdout.splitlines()
        except (OSError, subprocess.SubprocessError):
            found = []
        apps = sorted(
            (Path(a) for a in found if a.endswith(".app") and Path(a).is_dir()),
            key=lambda a: not str(a).startswith("/Applications"),
        )
        if apps:
            return apps[0]
    if spec:
        for folder in (Path("/Applications"), Path.home() / "Applications"):
            app = folder / f"{spec.app}.app"
            if app.is_dir():
                return app
    return None


def dangling_wrapper(command: str) -> str:
    """A launcher script (Homebrew's ``gimp`` cask wrapper) whose app is gone: the
    missing ``.app`` path, else "". Running it would fail silently in the background."""
    try:
        head = Path(command).resolve().read_bytes()[:4096]
    except OSError:
        return ""
    if not head.startswith(b"#!"):
        return ""
    text = head.decode("utf-8", "replace")
    for line in text.splitlines():
        for part in line.replace('"', " ").replace("'", " ").split():
            if ".app/" in part and part.startswith("/"):
                app = part[: part.index(".app/") + 4]
                if not Path(app).is_dir():
                    return app
    return ""


def overrides(project: Path) -> dict[str, DesktopOverride]:
    config = project / "joinery.toml"
    if not config.is_file():
        return {}
    raw = tomllib.loads(config.read_text()).get("desktop", {})
    return {key: DesktopOverride.model_validate(value) for key, value in raw.items()}


def project_relative(relative: str) -> str:
    """``relative`` as a path inside the project folder.

    Godot names project files ``res://art/x.png``; joined onto the folder as it is,
    that is ``<project>/res:/art/x.png``, a folder literally named ``res:`` whose files
    Godot can't open ("Cannot open file from path 'res://res:/art/x.png'"). So the
    ``res://`` prefix is dropped, and any other scheme (``user://``, ``uid://``) or a
    path through a ``res:`` folder is refused: neither is a file Godot opens.
    """
    relative = relative.removeprefix("res://")
    if "://" in relative:
        raise ValueError(f"not a project file: {relative}")
    first = relative.replace("\\", "/").split("/", 1)[0]
    if first.endswith(":") and len(first) > 2:  # "res:", not a Windows drive
        raise ValueError(
            f"Godot can't open files in a folder named {first!r}: {relative}"
        )
    return relative


def project_file(project: Path, relative: str) -> Path:
    """Refuse absolute paths, traversal and symlinks outside this project."""
    relative = project_relative(relative)
    root = project.resolve()
    path = (root / relative).resolve()
    if Path(relative).is_absolute() or not path.is_relative_to(root):
        raise ValueError(f"path is outside the project: {relative}")
    return path


def this_editor() -> Path | None:
    """The Joinery editor binary: "Open in Godot" means this editor, not a stock copy."""
    from joinery.distribution import engine_binary

    try:
        return engine_binary()
    except ValueError:
        return None


def launcher(tool: str, settings: dict[str, DesktopOverride]) -> list[str]:
    """Resolve a program without starting it or running version probes."""
    override = settings.get(tool)
    spec = TOOLS.get(tool)
    if override:
        command = shutil.which(override.command)
        if command:
            return [command, *override.args]
        app = Path(override.command).expanduser()
        if sys.platform == "darwin" and app.suffix == ".app" and app.is_dir():
            args = ["--args", *override.args] if override.args else []
            return ["/usr/bin/open", "-a", str(app), *args]
        raise ValueError(f"Configured application not found: {override.command}")
    if tool == "godot":
        editor = this_editor()
        if editor is not None:
            return [str(editor)]
    # macOS: the installed app itself first (LaunchServices), so a stale command on
    # PATH (a Homebrew wrapper left after the app was removed) never wins.
    bundle = mac_app(tool, spec)
    if bundle is not None:
        return ["/usr/bin/open", "-a", str(bundle)]
    if spec:
        command = shutil.which(spec.command)
        if command and not dangling_wrapper(command):
            return [command]
    raise ValueError(
        f"Application not found; configure [desktop.{tool}] in joinery.toml"
    )


#: How long a started program is watched for failing at once (a missing library,
#: a wrapper whose app is gone, a refused file) before it counts as opened.
STARTUP_WATCH = 1.5


def launch(argv: list[str], project: Path, watch: float | None = None) -> None:
    """Launch without a shell; detach so closing the CLI leaves the editor open.

    ``open -a`` is waited for (it returns once LaunchServices has the app, with a
    non-zero code when it can't). Any other program is watched for ``watch``
    seconds: if it ends with an error by then, LaunchFailed carries its command,
    exit code and stderr instead of a silent "opened"."""
    watch = STARTUP_WATCH if watch is None else watch
    with tempfile.TemporaryFile() as err:
        try:
            child = subprocess.Popen(
                argv,
                cwd=project,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=err,
                start_new_session=True,
            )
        except OSError as exc:
            raise LaunchFailed(f"Couldn't start {Path(argv[0]).name}: {exc}", argv, None, str(exc)) from exc
        waited = 0.0 if argv[0] != "/usr/bin/open" else 30.0
        deadline = time.monotonic() + max(watch, waited)
        code = child.poll()
        while code is None and time.monotonic() < deadline:
            time.sleep(0.05)
            code = child.poll()
        if code:
            err.seek(0)
            stderr = err.read().decode("utf-8", "replace").strip()
            name = argv[2] if argv[0] == "/usr/bin/open" and len(argv) > 2 else argv[0]
            raise LaunchFailed(
                f"{Path(name).stem} didn't open (exit code {code}).", argv, code, stderr
            )
