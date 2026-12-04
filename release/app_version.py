"""The desktop app's version and presence, checked against the Python package.

    python3 release/app_version.py --check [VERSION]   # app, Tauri, Cargo and npm agree
    python3 release/app_version.py --bundles ARCHIVE…  # each archive carries the app

``VERSION`` is the tag form (1.0.0, 1.0.0-alpha.1); without it the version in
pyproject.toml is used. Standard library only: release.yml runs it before any
environment is set up.
"""

from __future__ import annotations

import argparse
import json
import re
import tarfile
import tomllib
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STAGES = {"a": "alpha", "b": "beta", "rc": "rc"}


def tag_version(package_version: str) -> str:
    """pyproject's 1.0.0 / 1.0.0a1 as the tag and SemVer form 1.0.0 / 1.0.0-alpha.1."""
    match = re.fullmatch(r"(\d+\.\d+\.\d+)(?:(a|b|rc)(\d+))?", package_version)
    if match is None:
        raise ValueError(f"{package_version!r} is not a release version")
    release, stage, number = match.groups()
    return release if stage is None else f"{release}-{STAGES[stage]}.{number}"


def app_versions(root: Path = ROOT) -> dict[str, str]:
    """Every place the desktop app states its version."""
    package = json.loads((root / "app/package.json").read_text(encoding="utf-8"))
    lock = json.loads((root / "app/package-lock.json").read_text(encoding="utf-8"))
    tauri = json.loads(
        (root / "app/src-tauri/tauri.conf.json").read_text(encoding="utf-8")
    )
    cargo = tomllib.loads((root / "rs/Cargo.toml").read_text(encoding="utf-8"))
    cargo_lock = tomllib.loads((root / "rs/Cargo.lock").read_text(encoding="utf-8"))
    locked = {
        entry["name"]: entry["version"]
        for entry in cargo_lock.get("package", [])
        if entry["name"] == "joinery-app"
    }
    return {
        "app/package.json": package["version"],
        "app/package-lock.json": lock["version"],
        "app/package-lock.json (root package)": lock["packages"][""]["version"],
        "app/src-tauri/tauri.conf.json": tauri["version"],
        "rs/Cargo.toml [workspace.package]": cargo["workspace"]["package"]["version"],
        "rs/Cargo.lock joinery-app": locked.get("joinery-app", "missing"),
    }


def mismatches(version: str, root: Path = ROOT) -> list[str]:
    return [
        f"{where} says {found}, expected {version}"
        for where, found in app_versions(root).items()
        if found != version
    ]


def _manifest(archive: Path) -> tuple[dict[str, object], set[str]]:
    if archive.suffix == ".zip":
        with zipfile.ZipFile(archive) as package:
            names = set(package.namelist())
            (name,) = [n for n in names if n.endswith("/manifest.json")]
            return json.loads(package.read(name)), names
    with tarfile.open(archive) as package:
        names = set(package.getnames())
        (name,) = [n for n in names if n.endswith("/manifest.json")]
        member = package.extractfile(name)
        assert member is not None
        return json.loads(member.read()), names


def bundle_app(archive: Path) -> str:
    """The app member an archive's manifest names; raises when it has none."""
    manifest, names = _manifest(archive)
    app = manifest.get("app")
    if not isinstance(app, str) or app not in names:
        raise ValueError(f"{archive.name} carries no desktop app.")
    return app


def main() -> None:
    parser = argparse.ArgumentParser()
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", nargs="?", const="", metavar="VERSION")
    group.add_argument("--bundles", nargs="+", type=Path, metavar="ARCHIVE")
    args = parser.parse_args()
    if args.bundles:
        for archive in args.bundles:
            print(f"{archive.name}: {bundle_app(archive)}")
        return
    version = args.check or tag_version(
        tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"][
            "version"
        ]
    )
    problems = mismatches(version)
    if problems:
        raise SystemExit("The desktop app's version differs:\n" + "\n".join(problems))
    print(f"Desktop app version {version} everywhere.")


if __name__ == "__main__":
    main()
