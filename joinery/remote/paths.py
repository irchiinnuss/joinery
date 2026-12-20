"""Where Joinery Remote keeps its per-user state: never in a project, never in git."""

from __future__ import annotations

import hashlib
import json
import os
import sys
import tempfile
from pathlib import Path
from typing import Any

from joinery.platform_support import private_directory, private_file

#: Overrides the per-user directory (tests, a second install).
HOME_ENV = "JOINERY_REMOTE_HOME"


def home_path() -> Path:
    """Where the per-user directory is, without making it."""
    override = os.environ.get(HOME_ENV, "").strip()
    if override:
        return Path(override)
    if sys.platform == "darwin":
        return Path.home() / "Library/Application Support/Joinery/remote"
    if os.name == "nt":
        local = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData/Local")
        return Path(local) / "Joinery/remote"
    state = os.environ.get("XDG_STATE_HOME") or str(Path.home() / ".local/state")
    return Path(state) / "joinery/remote"


#: Windows folders already given their private ACL by this process.
_PROTECTED: set[Path] = set()


def kept_private(folder: Path, *, parents: bool = False) -> Path:
    """``folder``, made if missing, and private (0700) every time it is used: a folder
    someone loosened since (or made before Joinery did) is put right, not trusted."""
    if not folder.is_dir():
        # Another thread or process may make it between the check and here.
        folder.mkdir(parents=parents, mode=0o700, exist_ok=True)
        private_directory(folder)
        _PROTECTED.add(folder)
    elif os.name != "nt":
        if folder.stat().st_mode & 0o077:
            private_directory(folder)
    elif folder not in _PROTECTED:
        private_directory(folder)
        _PROTECTED.add(folder)
    return folder


def remote_home() -> Path:
    """The per-user directory: device token hashes, pairing codes, the host list and
    the machine's audit log. Private (0700), checked on every use."""
    return kept_private(home_path(), parents=True)


def hosts_dir(home: Path | None = None) -> Path:
    """Where each running chat host advertises its remote channel."""
    base = kept_private(home, parents=True) if home else remote_home()
    return kept_private(base / "hosts")


def project_id(project: Path) -> str:
    """A project's id in URLs and file names: never its path."""
    return hashlib.sha256(str(project.resolve()).encode()).hexdigest()[:16]


def write_private_json(path: Path, data: Any) -> None:
    """Write ``data`` to ``path`` atomically, readable by this user only."""
    descriptor, temp = tempfile.mkstemp(prefix=".tmp-", dir=path.parent)
    try:
        private_file(Path(temp))
        with os.fdopen(descriptor, "w", encoding="utf-8") as stream:
            json.dump(data, stream, indent=1, sort_keys=True)
        os.replace(temp, path)
    except BaseException:
        Path(temp).unlink(missing_ok=True)
        raise


def read_json(path: Path) -> Any:
    """``path`` as JSON, or None when it is missing or not JSON."""
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, RecursionError):
        return None


def known_path(home: Path | None = None) -> Path:
    return (home or remote_home()) / "known.json"


def _temp_roots() -> tuple[Path, ...]:
    """The system's temporary folders, resolved (``/tmp`` is ``/private/tmp`` on macOS)."""
    named = [tempfile.gettempdir(), os.environ.get("TMPDIR", "")]
    if os.name != "nt":
        named += ["/tmp", "/var/tmp", "/private/tmp", "/var/folders"]
    roots: list[Path] = []
    for name in named:
        if not name:
            continue
        for root in (Path(name), Path(os.path.realpath(name))):
            if root not in roots:
                roots.append(root)
    return tuple(roots)


def in_temp(project: Path) -> bool:
    """``project`` sits under a system temporary folder (a test's, a scratch copy)."""
    candidates = (project, Path(os.path.realpath(project)))
    return any(
        candidate == root or root in candidate.parents
        for candidate in candidates
        for root in _temp_roots()
    )


def isolated(home: Path | None = None) -> bool:
    """A Remote home that isn't the user's own (a test's, a second install): its list
    is its own business, wherever its projects live."""
    return home is not None or bool(os.environ.get(HOME_ENV, "").strip())


def listable(project: Path, home: Path | None = None) -> bool:
    """A real project a phone may be offered: its folder still holds ``project.godot``
    and, in the user's own Remote home, it isn't under a system temporary folder (a
    test run's project never belongs in the user's list)."""
    try:
        if not (project / "project.godot").is_file():
            return False
    except OSError:
        return False
    return isolated(home) or not in_temp(project)


def remember(project: Path, agent: str, home: Path | None = None) -> None:
    """Note a project a host served, so a phone can open it again with no editor open
    (the always-on helper). Never raises. A project that isn't :func:`listable` is
    never noted."""
    import time

    path = known_path(home)
    try:
        if not listable(project, home):
            return
        known = read_json(path)
        known = known if isinstance(known, dict) else {}
        known[project_id(project)] = {
            "project": str(project),
            "name": project.name,
            "agent": agent,
            "seen": time.time(),
        }
        # The newest 50.
        kept = dict(
            sorted(known.items(), key=lambda kv: -float(kv[1].get("seen", 0)))[:50]
        )
        write_private_json(path, kept)
    except (OSError, ValueError, TypeError):
        pass


def known(home: Path | None = None) -> dict[str, dict[str, Any]]:
    """{project id: {project, name, agent, seen}} for the real projects hosts served
    here: an entry whose folder is gone, no longer holds ``project.godot`` or sits under
    a system temporary folder is left out (:func:`listable`)."""
    data = read_json(known_path(home))
    if not isinstance(data, dict):
        return {}
    return {
        k: {**v, "seen": v.get("seen") if _finite(v.get("seen")) else 0.0}
        for k, v in data.items()
        if isinstance(v, dict)
        and isinstance(v.get("project"), str)
        and "\0" not in v["project"]
        and listable(Path(v["project"]), home)
    }


def _finite(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and abs(value) < float("inf")
    )


def forget(identifier: str, home: Path | None = None) -> bool:
    """Take a project off the list a phone is offered ("Remove from this list"). The
    project itself is untouched; a host serving it later notes it again. True when it
    was listed."""
    path = known_path(home)
    data = read_json(path)
    if not isinstance(data, dict) or identifier not in data:
        return False
    del data[identifier]
    write_private_json(path, data)
    return True
