"""Write joinery.lock from what the recipes actually produced.

The asset gate needs an entry per file under art/ and audio/, carrying its
sha256 and where it came from. Maintaining those hashes by hand is the same
mistake as hand-writing the sandbox checksums: a wrong hash would look verified
while verifying nothing, and a stale one blocks the build for no reason.

So the entries are derived. Every recipe declares its outputs, which gives an
output -> (tool, recipe) map; each asset file is matched against it and recorded
as `tool-created` with its measured hash. A file under art/ or audio/ that no
recipe claims is reported rather than guessed at: it is either a human import,
which only the user may declare, or an asset nothing can rebuild, and both
need a person to decide.
"""

from __future__ import annotations

import functools
import hashlib
import json
import os
import struct
import tomllib
from collections.abc import Iterable
from pathlib import Path
from typing import Any

from joinery import gltf_signature, source_folders
from joinery.lockfile import GLTF_SUFFIXES, LOCK_NAME, asset_files, toml_value
from joinery.recipe import load_recipe, migrate_model_expectations, recipe_paths


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


#: Where a project keeps the models' measured signatures, by the bytes they came from.
SIGNATURE_CACHE = ".joinery/cache/gltf-signatures.json"


@functools.cache
def _signature_version() -> str:
    """The signature code's own fingerprint: a cache made by other code is not used."""
    return hashlib.sha256(Path(gltf_signature.__file__).read_bytes()).hexdigest()[:16]


class _Signatures:
    """Each model's signature, by the sha256 of its bytes. A signature decompresses
    every texture the model embeds (about 6 s for a project of 120 models), and the
    lock is written on every operation: the same bytes always measure the same, so
    each is measured once. Kept in the owning project's ``.joinery/cache`` (a
    change's stage leaves ``.joinery`` out), and never read back from the lock,
    which may be hand-edited: the lock only ever gets measured values."""

    def __init__(self, project: Path) -> None:
        from joinery.art_approval import owner

        self.path = owner(project) / SIGNATURE_CACHE
        self.known: dict[str, str] = {}
        self.used: set[str] = set()
        self.added = False
        try:
            data = json.loads(self.path.read_text())
        except (OSError, ValueError):
            return
        if isinstance(data, dict) and data.get("version") == _signature_version():
            known = data.get("signatures")
            if isinstance(known, dict):
                self.known = {
                    str(k): str(v) for k, v in known.items() if isinstance(v, str)
                }

    def line(self, path: Path, sha256: str) -> list[str]:
        """The ``signature`` line for a model, whose exported bytes vary run to run."""
        if path.suffix.lower() not in GLTF_SUFFIXES:
            return []
        self.used.add(sha256)
        measured = self.known.get(sha256)
        if measured is None:
            measured = _measure(path)
            self.known[sha256] = measured
            self.added = True
        return [f'signature = "{measured}"'] if measured else []

    def save(self) -> None:
        """Keep what was measured; a cache that can't be written is only slower.
        Models no longer in the project go once they are most of it."""
        stale = len(self.known) > 2 * len(self.used) + 64
        if not (self.added or stale):
            return
        kept = {sha: self.known[sha] for sha in sorted(self.used)}
        payload = {"version": _signature_version(), "signatures": kept}
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            spare = self.path.with_name(f"{self.path.name}.{os.getpid()}.tmp")
            spare.write_text(json.dumps(payload, sort_keys=True))
            os.replace(spare, self.path)
        except OSError:
            pass


def _measure(path: Path) -> str:
    """A model's signature, or "" for a file that is not a readable model."""
    try:
        return gltf_signature.signature(path)
    except (ValueError, KeyError, IndexError, struct.error):
        return ""  # not a readable model: the byte hash alone still guards it


def claimed_outputs(project: Path) -> dict[str, tuple[str, str]]:
    """Map each recipe output to the tool that makes it and its recipe path."""
    claims: dict[str, tuple[str, str]] = {}
    for path in recipe_paths(project):
        recipe = load_recipe(path)
        rel_recipe = path.relative_to(project).as_posix()
        for out in recipe.outputs:
            claims[out] = (recipe.tool, rel_recipe)
    return claims


def record_lock(project: Path) -> tuple[str, list[str]]:
    """Build the lock text for a project, plus anything that needs a human.

    Returns the file content and a list of problems. Existing `human-import`
    entries are kept as they are: the user declared those, and nothing here is
    entitled to rewrite or invent them.
    """
    claims = claimed_outputs(project)
    files = sorted(asset_files(project))
    problems: list[str] = []
    existing = project / LOCK_NAME
    retained = {}
    if existing.is_file():
        for entry in tomllib.loads(existing.read_text()).get("asset", []):
            if entry.get("origin") in {"human-import", "custom-tool", "kit"}:
                retained[entry["path"]] = entry

    lines = [
        "# Generated by `joinery lock`. Every asset under art/ and audio/ needs",
        "# an entry: a tool that made it and a recipe that remakes it, or an",
        "# import the user declared. Hashes are measured, never written by hand.",
        "version = 1",
    ]
    signatures = _Signatures(project)
    for rel in files:
        claim = claims.get(rel)
        kit = retained.get(rel, {})
        if kit.get("origin") == "kit" and claim is not None:
            # A shared kit's asset stays the kit's (its licence still applies)
            # when its recipe makes it again.
            kit = {**kit, "sha256": _sha256(project / rel), "tool": claim[0]}
            kit["recipe"] = claim[1]
            lines += [
                "",
                "[[asset]]",
                *[f"{k} = {toml_value(v)}" for k, v in kit.items()],
            ]
            continue
        if claim is None:
            if rel in retained:
                entry = retained[rel]
                if entry["sha256"] != _sha256(project / rel):
                    problems.append(
                        f"{rel}: imported/custom content changed without a recorded owning operation"
                    )
                lines += [
                    "",
                    "[[asset]]",
                    *[f"{key} = {toml_value(value)}" for key, value in entry.items()],
                ]
                continue
            problems.append(
                f"{rel}: no recipe produces this file, so its origin cannot be "
                "derived. Add a recipe, or declare it as a human import."
            )
            continue
        tool, recipe = claim
        sha256 = _sha256(project / rel)
        lines += [
            "",
            "[[asset]]",
            f'path = "{rel}"',
            f'sha256 = "{sha256}"',
            *signatures.line(project / rel, sha256),
            'origin = "tool-created"',
            f'tool = "{tool}"',
            f'recipe = "{recipe}"',
        ]
    signatures.save()
    unmade = sorted(set(claims) - set(files))
    problems += [f"{rel}: {UNMADE}" for rel in unmade]
    return "\n".join(lines) + "\n", problems


#: A recipe output that is not on disk.
UNMADE = "a recipe claims this output but it is not on disk"


def stale_note(rel: str, recipe: str) -> str:
    """The plain words for a recipe output gone from disk that an operation didn't
    touch: said, never a reason to refuse the operation."""
    return (
        f"{rel} is gone from disk, but its recipe {recipe} still lists it. This "
        "operation doesn't touch it, so it went ahead. To fix it, make that asset "
        "again from its source (one operation on it exports it again), or remove "
        "the asset and its recipe."
    )


def _scoped(
    project: Path, problems: list[str], touched: set[str], warnings: list[str]
) -> list[str]:
    """``problems`` without the stale claims of recipes the operation didn't touch,
    which go to ``warnings``. Everything about the touched files stays a problem."""
    claims = claimed_outputs(project)
    recipes = {claims[rel][1] for rel in touched if rel in claims}
    kept: list[str] = []
    for problem in problems:
        rel, _sep, what = problem.partition(": ")
        owner = claims.get(rel)
        if what == UNMADE and owner and rel not in touched and owner[1] not in recipes:
            warnings.append(stale_note(rel, owner[1]))
        else:
            kept.append(problem)
    return kept


#: Import settings for a model Joinery exports. Godot's default extracts each
#: embedded texture to ``<model>_<image>.png`` beside the GLB, a file no recipe
#: makes, so the lock could not record it and the next edit would fail. Keeping
#: textures embedded (3) also keeps the Blender image name on the texture.
GLB_IMPORT = """[remap]

importer="scene"

[params]

gltf/embedded_image_handling=3
"""


def write_model_imports(project: Path) -> list[str]:
    """Write import settings beside each recipe-made GLB that has none yet.

    Only the first export gets them: settings the user changes later stay theirs.
    """
    written: list[str] = []
    for out in sorted(claimed_outputs(project)):
        if Path(out).suffix.lower() not in {".glb", ".gltf"}:
            continue
        model = project / out
        settings = model.with_name(model.name + ".import")
        if model.is_file() and not settings.exists():
            settings.write_text(GLB_IMPORT)
            written.append(settings.relative_to(project).as_posix())
    return written


def write_lock(
    project: Path,
    touched: Iterable[str] | None = None,
    warnings: list[str] | None = None,
) -> list[str]:
    """Write joinery.lock; the problems that refused it ([] when written).

    With ``touched`` (the files an operation made or replaced), a recipe it didn't
    touch whose output is gone from disk refuses nothing: the lock is written
    without that file and the plain words go to ``warnings``. Every problem with
    the touched files still refuses it."""
    # A tool's first write into a source folder keeps it out of Godot's imports.
    source_folders.mark(project)
    write_model_imports(project)
    migrate_model_expectations(project)
    text, problems = record_lock(project)
    if touched is not None:
        problems = _scoped(
            project, problems, set(touched), warnings if warnings is not None else []
        )
    if not problems:
        (project / LOCK_NAME).write_text(text)
    return problems


def record_custom_outputs(
    project: Path,
    tool_id: str,
    paths: list[str],
    *,
    addon: str = "",
    generative: bool = False,
) -> None:
    """Label outputs of an explicitly selected custom tool; never tool-created.

    An add-on's outputs (ADR 0097) also name the add-on and, for a generative
    one, say so: the asset keeps its "Generative" label for good."""
    lock = project / LOCK_NAME
    data: dict[str, Any] = (
        tomllib.loads(lock.read_text()) if lock.is_file() else {"version": 1}
    )
    entries = {entry["path"]: entry for entry in data.get("asset", [])}
    for relative in paths:
        path = project / relative
        if path.is_file():
            entries[relative] = {
                "path": relative,
                "sha256": _sha256(path),
                "origin": "custom-tool",
                "tool": tool_id,
            }
            if addon:
                entries[relative]["addon"] = addon
            if generative:
                entries[relative]["generative"] = True
        else:
            entries.pop(relative, None)
    lines = ["version = 1"]
    for _, entry in sorted(entries.items()):
        lines += [
            "",
            "[[asset]]",
            *[f"{key} = {toml_value(value)}" for key, value in entry.items()],
        ]
    lock.write_text("\n".join(lines) + "\n")
