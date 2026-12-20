"""The checks a change passes before the user sees it, as problems rather than errors.

The agent hands its change over with ``submit_for_review``; every check here
runs then, and each failure comes back to the agent as a ``Problem`` it can fix
in the same turn. Nothing here raises for a failed check, and nothing here
decides what happens next: that is the turn controller's job.
"""

from __future__ import annotations

import asyncio
import os
import re
import secrets
import shutil
import time
import tomllib
from collections.abc import Awaitable, Callable, Iterator, Mapping, Sequence
from contextlib import AbstractContextManager, contextmanager, nullcontext
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import TYPE_CHECKING, Any

from joinery import (
    check_mirror,
    complex_models,
    machine_health,
    metrics,
    reasons,
    references,
    replays,
    saves,
    scene_variants,
    step_assets,
    worker_platform,
)
from joinery import (
    scene_tests as scene_cache,
)
from joinery.art_approval import approved, approved_bytes
from joinery.art_approval import fingerprint as bible_fingerprint
from joinery.authoring import IMAGE as CREATIVE_IMAGE
from joinery.authoring import WorkerTimeout, run_offline
from joinery.bible_rules import check_rules, load_rules, ui_resources
from joinery.bible_schema import REFERENCE_DIR
from joinery.catalog import load_catalog
from joinery.deps import check_deps
from joinery.lockfile import check_assets
from joinery.measure_cache import MeasureCache, blocks
from joinery.policy import load_denylist
from joinery.puzzle import check as puzzle_check
from joinery.runner import Result
from joinery.test_progress import TestRun
from joinery.transactions import (
    DIRECTORY,
    FileTransaction,
    clone_tree,
    seed_import_cache,
)
from joinery.turn import Problem, scene_route

if TYPE_CHECKING:
    from joinery.gateway import ProjectGateway

PROTECTED = {
    "joinery.toml",
    ".mcp.json",
    "policy",
    ".claude",
    ".codex",
    ".gemini",
    ".opencode",
    ".agents",
}
#: Asset files wherever they land in the project: a change to one needs an
#: approved art bible and passes the provenance gate, like art/ and audio/.
ASSET_SUFFIXES = frozenset(
    {
        ".blend",
        ".glb",
        ".gltf",
        ".fbx",
        ".obj",
        ".dae",
        ".kra",
        ".xcf",
        ".psd",
        ".aseprite",
        ".ase",
        ".ptex",
        ".png",
        ".jpg",
        ".jpeg",
        ".webp",
        ".svg",
        ".bmp",
        ".tga",
        ".gif",
        ".exr",
        ".hdr",
        ".tif",
        ".tiff",
        ".dds",
        ".ktx",
        ".ktx2",
        ".wav",
        ".ogg",
        ".mp3",
        ".flac",
        ".opus",
        ".aif",
        ".aiff",
        ".ttf",
        ".otf",
        ".woff",
        ".woff2",
        ".mp4",
        ".webm",
        ".ogv",
    }
)
#: Files Godot parses on import: a change to one is import-checked.
GODOT_SUFFIXES = frozenset({".gd", ".tscn", ".tres", ".gdshader", ".glb"})
#: GUT's command-line runner; a project with it and a test folder runs its tests.
GUT_RUNNER = "addons/gut/gut_cmdln.gd"
TEST_DIRS = ("test", "tests")
OFFLINE_SECONDS = 180
#: The art bible's measurements of a change, per file, in its transaction folder.
MEASURES = "measures.json"
#: Godot's import of a stage in the offline worker: the whole command. The user
#: argument tells Joinery's editor plugin to stay unbuilt (it only imports), which
#: takes about a third off each import.
IMPORT_ARGV = (
    "godot", "--headless", "--path", "/work", "--editor", "--import",
    "--", "--joinery-import-only",
)  # fmt: skip
#: SceneTree tests (``extends SceneTree`` under tests/): how many tests that the
#: change touches run, and how long each may take on a worker that runs natively.
#: ``[checks] scene_test_seconds`` sets the per-test limit. Tests that fit the
#: check's remaining time are added beyond this cap (``select_scene_tests``).
SCENE_TESTS_MAX = 20
SCENE_TEST_SECONDS = 120
#: How much of the check's budget the opportunistic scene tests may use: the
#: rest is left for the import, the other checks and the answer itself.
SCENE_TEST_BUDGET_FRACTION = 0.5
#: A test with no recorded run yet is given a modest allowance, so a project
#: that never ran its whole suite still tries some of it in a check.
UNMEASURED_SECONDS = 5.0
#: A linux/amd64 worker on an arm64 host runs emulated, several times slower.
EMULATED_FACTOR = 2
#: Folders Godot never imports from (beside any folder holding a .gdignore).
_NOT_SCANNED = frozenset({".git", ".godot", ".joinery", ".venv", "__pycache__"})
_BLENDER_OFF = re.compile(r"^\s*import/blender/enabled\s*=\s*false\s*$", re.MULTILINE)
#: The whole of one check (precheck or submit): Godot's import, then the tests.
#: The agent's tool waits at most ``gateway_rpc.RPC_SECONDS`` (900) for the
#: answer, so the checks stop in time to give one: tests still running then are
#: stopped and named, never left to run past an answer nobody reads.
CHECK_SECONDS = 720
#: ``[checks] check_seconds`` may lower or raise it, never past this.
CHECK_SECONDS_MAX = 840
#: A SceneTree test that printed a script error and then nothing new for this long
#: (natively; scaled like the limit) is stopped then, not at its limit.
SCENE_TEST_STALL_SECONDS = 10
_SCENE_TREE = re.compile(
    r'^[ \t]*(?:class_name[ \t]+\w+[ \t]+)?extends[ \t]+"?SceneTree"?[ \t]*(?:#.*)?$',
    re.MULTILINE,
)
#: A SceneTree test's own failure line ("FAIL: the door stayed shut").
_FAIL_LINE = re.compile(r"^\s*FAIL(?:ED)?\b", re.MULTILINE)
#: How a SceneTree test without a ``## Run:`` line runs: the blueprints' test
#: harness convention (fixed 60 fps, the game started, a settings file of its own).
SCENE_TEST_FPS = "60"
SCENE_TEST_ARGS = ("--autostart", "--settings-path=<file>")
#: The ``## Run: godot ... -- <args>`` line a test names its own command with.
_RUN_LINE = re.compile(r"^##\s*Run:\s*(.*)$")
#: One half of a test that needs a second game process (``## Client: --join=...``).
_PAIR_LINE = re.compile(r"^##\s*(?:Host|Client|Server):", re.MULTILINE)
_OPENXR_ON = re.compile(r"^openxr/enabled=true$", re.MULTILINE)
#: A script that names something Godot doesn't know when it compiles it.
_UNKNOWN_NAME = re.compile(r"Identifier not found: (\w+)")
#: The autoloads a project declares, by name.
_AUTOLOAD_LINE = re.compile(r'^(\w+)="\*?res://', re.MULTILINE)


def imports_blend(stage: Path) -> bool:
    """Godot's import of ``stage`` reads a .blend file (one outside every folder
    with a .gdignore), which needs Blender beside Godot."""
    try:
        config = (stage / "project.godot").read_text(encoding="utf-8", errors="replace")
    except OSError:
        config = ""
    if _BLENDER_OFF.search(config):
        return False
    for _directory, folders, names in os.walk(stage):
        if ".gdignore" in names:
            folders[:] = []
            continue
        folders[:] = [f for f in folders if f not in _NOT_SCANNED]
        if any(name.lower().endswith(".blend") for name in names):
            return True
    return False


def check_image(stage: Path) -> str:
    """The image Godot's checks of ``stage`` run in: the Godot check worker,
    built for this host so it runs natively, when it is there and the import
    needs no Blender; otherwise the creative worker, which has Blender."""
    if worker_platform.present(worker_platform.GODOT_WORKER) is None:
        return CREATIVE_IMAGE
    if imports_blend(stage):
        return CREATIVE_IMAGE
    return worker_platform.GODOT_WORKER


def is_reference(path: str) -> bool:
    """Under art/reference/: the user's own boards, allowed before approval.

    `art/reference/../hero.blend` is not: PurePath does not resolve `..`.
    """
    pure = PurePosixPath(path.replace("\\", "/").removeprefix("res://"))
    return ".." not in pure.parts and pure.is_relative_to(REFERENCE_DIR)


def approved_in(project: Path, stage: Path) -> bool:
    """The bible the stage carries is one the user approved: the project's own, or
    a change's edited version the user approved in /art (``art_approval.pending``)."""
    try:
        carried = bible_fingerprint(stage)
        if carried == bible_fingerprint(project):
            return approved(project)
        return approved_bytes(project, carried)
    except (OSError, ValueError):
        return False


def ui_changes(stage: Path, changes: list[dict[str, Any]]) -> bool:
    """Changed UI resources that the bible's accessibility rules check."""
    try:
        rules = load_rules(stage)
    except ValueError:
        return False  # lint reports invalid rules; they cannot block UI work
    files = [c["path"] for c in changes if DIRECTORY not in {c["before"], c["after"]}]
    return bool(ui_resources(rules, files))


def _paths(lines: list[str]) -> list[str]:
    """The file each "path: what is wrong" line names."""
    return list(dict.fromkeys(line.split(":", 1)[0] for line in lines if ":" in line))


def _broken(output: str, ok: bool) -> bool:
    return not ok or "SCRIPT ERROR:" in output or "Parse Error:" in output


def gut_dirs(stage: Path) -> list[str]:
    """The project's GUT test folders, when it has GUT; otherwise none."""
    if not (stage / GUT_RUNNER).is_file():
        return []
    return [name for name in TEST_DIRS if (stage / name).is_dir()]


def is_scene_tree_test(path: Path) -> bool:
    """A script whose own class is SceneTree: Godot runs it with ``-s``."""
    try:
        head = path.read_text(encoding="utf-8", errors="replace")[:4000]
    except OSError:
        return False
    return _SCENE_TREE.search(head) is not None


def _scene_tree_test_scripts(stage: Path) -> list[str]:
    """Every SceneTree test script under tests/, including those that need a
    second process or an argument the check cannot know: shallow paths first."""
    found: list[str] = []
    for name in TEST_DIRS:
        folder = stage / name
        if not folder.is_dir():
            continue
        for path in folder.rglob("*.gd"):
            if path.is_file() and is_scene_tree_test(path):
                found.append(path.relative_to(stage).as_posix())
    found.sort(key=lambda rel: (rel.count("/"), rel))
    return found


def _all_scene_tree_tests(stage: Path) -> list[str]:
    """Every runnable SceneTree test, shallow paths first (the game's own tests
    before a feature's deeper ones). A test that is one half of two game
    processes cannot run on its own and is left out."""
    return [
        script
        for script in _scene_tree_test_scripts(stage)
        if scene_test_args(stage, script) is not None
    ]


def scene_tree_tests(stage: Path, changed: Sequence[str] = ()) -> list[str]:
    """Up to ``SCENE_TESTS_MAX`` SceneTree tests to run in a check.

    With ``changed`` (project paths the change touched), the tests whose
    dependency graph includes those files run first, then the rest in the usual
    order. Without it the first tests by path are used, as before. The limit
    stays: a large project cannot run hundreds of tests in one check."""
    found = _all_scene_tree_tests(stage)
    if not changed or len(found) <= SCENE_TESTS_MAX:
        return found[:SCENE_TESTS_MAX]
    tree = scene_cache.Tree(stage)
    touched = set(changed)

    def score(relative: str) -> int:
        return sum(1 for dependency in tree.dependencies(relative) if dependency in touched)

    ranked = sorted(
        found, key=lambda rel: (-score(rel), rel.count("/"), rel)
    )
    return ranked[:SCENE_TESTS_MAX]


def scene_tests_left_out(stage: Path, changed: Sequence[str] = ()) -> list[str]:
    """Runnable SceneTree tests this check will not run."""
    found = _all_scene_tree_tests(stage)
    chosen = set(scene_tree_tests(stage, changed))
    return [relative for relative in found if relative not in chosen]


def left_out_note(scripts: list[str]) -> str:
    """The note for tests past the limit: said, never silently skipped."""
    names = ", ".join("res://" + s for s in scripts[:5])
    more = f" and {len(scripts) - 5} more" if len(scripts) > 5 else ""
    return (
        f"Only {SCENE_TESTS_MAX} SceneTree tests run in the checks "
        "(those touching the change first); these did not: "
        f"{names}{more}."
    )


@dataclass
class SceneTestSelection:
    """Which SceneTree tests a check runs, and why the others did not run."""

    #: Project paths, in run order: the changed tests first.
    chosen: list[str] = field(default_factory=list)
    #: Project path -> "paired", "cap" or "time".
    skipped: dict[str, str] = field(default_factory=dict)

    @property
    def note(self) -> str:
        return skipped_note(self.skipped)


def skipped_note(skipped: Mapping[str, str]) -> str:
    """An honest note naming the tests left out and why: a test that needs a
    second process, one past the changed-test cap, or one that would not fit
    the check's measured time budget."""
    groups: dict[str, list[str]] = {}
    for script, why in skipped.items():
        groups.setdefault(why, []).append(script)
    reasons = (
        (
            "paired",
            (
                "cannot run alone in a check (they need a second game process "
                "or a value the check cannot know)"
            ),
        ),
        ("cap", f"past the {SCENE_TESTS_MAX}-test cap for tests touching the change"),
        ("time", "would not fit the check's remaining time budget"),
    )
    pieces: list[str] = []
    for why, said in reasons:
        names = groups.get(why, [])
        if not names:
            continue
        shown = ", ".join("res://" + s for s in names[:5])
        more = f" and {len(names) - 5} more" if len(names) > 5 else ""
        pieces.append(f"{len(names)} {said}: {shown}{more}")
    return "SceneTree tests not run: " + "; ".join(pieces) + "."


def select_scene_tests(
    project: Path | None,
    stage: Path,
    changed: Sequence[str] = (),
    *,
    budget: float | None = None,
    limit: int | None = None,
) -> SceneTestSelection:
    """Pick the SceneTree tests for one check, in two tiers.

    First the tests whose dependency graph includes a changed file, up to
    ``SCENE_TESTS_MAX``: those are the ones that can break this change. Then
    opportunistic tests, in the usual shallow-first order, for as much of the
    check's remaining time as their *recorded* run times allow. A test with no
    timing yet gets a modest allowance so a fresh project still tries some.
    Tests that cannot run alone, are past the cap, or will not fit are all
    reported with the reason, never silently skipped.
    """
    reasons: dict[str, str] = {
        script: "paired"
        for script in _scene_tree_test_scripts(stage)
        if scene_test_args(stage, script) is None
    }
    found = _all_scene_tree_tests(stage)
    tree = scene_cache.Tree(stage)
    touched = set(changed)
    scores = {
        script: sum(1 for dep in tree.dependencies(script) if dep in touched)
        for script in found
    }
    ranked = sorted(
        found, key=lambda rel: (-scores[rel], rel.count("/"), rel)
    )
    touching = [script for script in ranked if scores[script] > 0]
    first = touching[:SCENE_TESTS_MAX]
    reasons.update(
        {script: "cap" for script in touching[SCENE_TESTS_MAX:]}
    )
    chosen = list(first)
    if limit is None:
        limit = (
            scene_test_seconds(project)
            if project is not None
            else SCENE_TEST_SECONDS
        )
    if budget is None:
        total = check_seconds(project) if project is not None else CHECK_SECONDS
        budget = total * SCENE_TEST_BUDGET_FRACTION
    measured = scene_cache.recorded_seconds(
        project,
        stage,
        ranked,
        lambda root, script: scene_test_args(root, script) or [],
        tree,
    )
    spent = sum(measured.get(script, UNMEASURED_SECONDS) for script in chosen)
    for script in ranked:
        if script in chosen or script in reasons:
            continue
        cost = measured.get(script, UNMEASURED_SECONDS)
        if spent + cost > budget:
            reasons[script] = "time"
            continue
        chosen.append(script)
        spent += cost
    return SceneTestSelection(chosen=chosen, skipped=reasons)


def _header(path: Path) -> list[str]:
    """The ``##`` comment lines at the top of a script."""
    try:
        lines = path.read_text(encoding="utf-8", errors="replace").splitlines()[:60]
    except OSError:
        return []
    return [line for line in lines if line.startswith("##")]


def scene_test_args(stage: Path, script: str) -> list[str] | None:
    """Godot's arguments for one SceneTree test, as its own ``## Run:`` line names
    them (``--fixed-fps 60 ... -- --autostart --settings-path=<file>``; optional
    ``[...]`` parts left out), else the harness convention. ``<file>`` stays for
    the runner to fill. None for a test that needs a second process or a value
    the check cannot know (``--port=<n>`` in the Run line)."""
    header = _header(stage / script)
    command = ""
    for index, line in enumerate(header):
        match = _RUN_LINE.match(line)
        if match is None:
            continue
        parts = [match.group(1)]
        for more in header[index + 1 :]:
            text = more.lstrip("#").strip()
            if not text or not more.startswith("##  "):
                break
            parts.append(text)
        command = " ".join(parts)
        break
    if not command:
        if _PAIR_LINE.search("\n".join(header)):
            return None
        return ["--fixed-fps", SCENE_TEST_FPS, "--", *SCENE_TEST_ARGS]
    tokens = re.sub(r"\[[^\]]*\]", " ", command).split()
    args: list[str] = []
    if "--fixed-fps" in tokens:
        at = tokens.index("--fixed-fps")
        args += ["--fixed-fps", tokens[at + 1] if at + 1 < len(tokens) else "60"]
    if "--" in tokens:
        extra = tokens[tokens.index("--") + 1 :]
        if any(re.search(r"<(?!file>)[^>]*>", arg) for arg in extra):
            return None
        args += ["--", *extra]
    return args


def scene_test_argv(stage: Path, script: str, settings: str) -> list[str]:
    """The whole Godot command for one SceneTree test in the offline worker."""
    args = scene_test_args(stage, script) or []
    project = stage / "project.godot"
    xr_off = (
        ["--xr-mode", "off"]
        if project.is_file() and _OPENXR_ON.search(project.read_text(errors="replace"))
        else []
    )
    filled = [arg.replace("<file>", settings) for arg in args]
    if "--" in filled:
        at = filled.index("--")
        before, after = filled[:at], filled[at:]
    else:
        before, after = filled, []
    return [
        "godot", "--headless", *xr_off, "--path", "/work", *before,
        "-s", "res://" + script, *after,
    ]  # fmt: skip


@dataclass
class Validation:
    changes: list[dict[str, str]] = field(default_factory=list)
    problems: list[Problem] = field(default_factory=list)
    #: The art gate when asset work needs an approved art bible first.
    gate: dict[str, Any] | None = None
    #: Checks that did not apply to this change ("tests" without GUT).
    skipped: list[str] = field(default_factory=list)
    #: The checks that ran, in plain words ("art bible", "tests"), for the review.
    ran: list[str] = field(default_factory=list)
    #: Worth knowing but not the change's fault, so never a hold: tests that
    #: already failed before the change.
    info: list[str] = field(default_factory=list)
    #: The tests ``info`` says already failed, by project path.
    already_failing: list[str] = field(default_factory=list)


def keep_refusal(
    project: Path, tx: FileTransaction, changes: list[dict[str, str]]
) -> str:
    """Why an unfinished change may not wait for review ("" when it may): the
    checks no agent fix or user click gets around. Project policy files, asset
    work before the art bible is approved, an asset without a provenance entry
    and a denied dependency. The rest (import, lint, tests, the reviewer) are left
    for the user, and the kept change says they did not run."""
    protected = [c["path"] for c in changes if Path(c["path"]).parts[0] in PROTECTED]
    if protected:
        return "it changes project policy files (" + ", ".join(protected[:3]) + ")."
    assets = [
        c["path"]
        for c in changes
        if (
            Path(c["path"]).parts[0] in {"art", "audio"}
            and c["path"] != "art/bible.md"
            or Path(c["path"]).suffix.lower() in ASSET_SUFFIXES
        )
        and DIRECTORY not in {c["before"], c["after"]}
    ]
    if assets:
        if not approved_in(project, tx.stage) and not all(
            is_reference(p) for p in assets
        ):
            return "asset work needs the art bible approved first."
        problems, _elsewhere = step_assets.gate(
            project, tx.stage, assets, check_assets(tx.stage, load_catalog())
        )
        if problems:
            return "asset provenance: " + "; ".join(problems[:3])
    problems = check_deps(tx.stage, load_denylist())
    if problems:
        return "dependencies: " + "; ".join(problems[:3])
    return ""


async def validate(
    gateway: ProjectGateway, tx: FileTransaction, live_scenes: set[str]
) -> Validation:
    """Every check for the staged change in ``tx``.

    The protected-path and live-conflict problems are final: no fix in this turn
    passes them. The art gate is the user's call, so it is returned as ``gate``.
    The rest are problems the agent can fix and submit again.
    """
    changes = tx.diff()
    found = Validation(changes=changes)
    if not changes:
        return found
    protected = [c["path"] for c in changes if Path(c["path"]).parts[0] in PROTECTED]
    if protected:
        found.problems.append(
            Problem(
                "protected",
                "Model tools cannot change project policy or MCP configuration. "
                "Use project setup.",
                protected,
                fixable=False,
            )
        )
        return found
    conflict = [
        c["path"]
        for c in changes
        if Path(c["path"]).suffix == ".tscn"
        and (
            "res://" + c["path"] in live_scenes
            or scene_route(c["path"], gateway.editor_context) == "live"
        )
    ]
    if conflict:
        found.problems.append(
            Problem(
                "live_conflict",
                "This turn changed the same scene live in the editor and as a saved "
                "file; one change can't do both.",
                conflict,
                fixable=False,
            )
        )
        return found
    # A scene and the model or texture it loads are decided together: never
    # review a scene that points at a file nobody is adding.
    gaps = references.missing(
        tx.stage,
        [c["path"] for c in changes if c["after"] not in {"", DIRECTORY}],
    )
    for scene, paths in references.users_of(
        tx.stage, [c["path"] for c in changes if not c["after"]]
    ).items():
        gaps.setdefault(scene, []).extend(paths)
    if gaps:
        found.problems.append(
            Problem(
                "references",
                references.refusal(gaps),
                sorted(gaps),
                items=reasons.references(gaps),
            )
        )
    found.ran.append("references")
    # Scene variants (inherited scenes) set properties only on nodes their base has.
    broken_variants = scene_variants.check(
        tx.stage, [c["path"] for c in changes if c["after"] not in {"", DIRECTORY}]
    )
    if broken_variants:
        found.problems.append(
            Problem(
                "variants",
                "A scene variant doesn't fit its base: " + " ".join(broken_variants),
                _paths(broken_variants),
                items=[reasons.variant(line) for line in broken_variants],
            )
        )
    # Grid puzzle levels and card deals must be winnable (ADR 0069).
    puzzles = puzzle_check.staged(
        tx.stage, [c["path"] for c in changes if c["after"] not in {"", DIRECTORY}]
    )
    if puzzles is not None:
        found.ran.append("puzzles")
        unsolvable = [f for f in puzzles.findings if f.severity == "error"]
        if unsolvable:
            found.problems.append(
                Problem(
                    "puzzles",
                    "A puzzle can't be won: " + " ".join(f.text for f in unsolvable),
                    list(dict.fromkeys(f.file for f in unsolvable)),
                    items=[f.reason() for f in unsolvable],
                )
            )
    # Complex objects are Blender (or kit) models, not piles of placeholder shapes.
    if complex_models.setting(gateway.project) == complex_models.BLENDER and any(
        c["path"].endswith(".tscn") and c["after"] for c in changes
    ):
        shapes = complex_models.check_scenes(
            gateway.project, tx.stage, tx.original, changes
        )
        if shapes is not None:
            found.problems.append(shapes)
    asset_changes = [
        change["path"]
        for change in changes
        if (
            Path(change["path"]).parts[0] in {"art", "audio"}
            and change["path"] != "art/bible.md"
            or Path(change["path"]).suffix.lower() in ASSET_SUFFIXES
        )
        and DIRECTORY not in {change["before"], change["after"]}
    ]
    bible_ok = approved_in(gateway.project, tx.stage)
    rules = False
    if asset_changes:
        # Reference boards come before the bible; they still need a lock entry.
        if not bible_ok and not all(is_reference(p) for p in asset_changes):
            found.gate = gateway.art_gate_event()
            return found
        # Only what this change touched holds it; an asset it didn't touch is
        # said, with how to fix it (step_assets.gate).
        problems, elsewhere = step_assets.gate(
            gateway.project,
            tx.stage,
            asset_changes,
            check_assets(tx.stage, load_catalog()),
        )
        found.ran.append("provenance")
        if elsewhere:
            found.info.append(step_assets.elsewhere_note(elsewhere))
        if problems:
            found.problems.append(
                Problem(
                    "assets",
                    "Asset validation failed: " + "; ".join(problems),
                    _paths(problems),
                    items=[reasons.provenance(line) for line in problems],
                )
            )
        rules = bible_ok
    else:
        # UI themes and scenes are checked for text contrast and size.
        rules = bible_ok and ui_changes(tx.stage, changes)
    problems = check_deps(tx.stage, load_denylist())
    found.ran.append("dependencies")
    if problems:
        found.problems.append(
            Problem(
                "dependencies",
                "Dependency validation failed: " + "; ".join(problems),
                _paths(problems),
                items=[reasons.dependency(line) for line in problems],
            )
        )
    godot = any(
        Path(change["path"]).suffix in GODOT_SUFFIXES
        or change["path"] == "project.godot"
        for change in changes
    )
    tests = gut_dirs(tx.stage) if godot else []
    # SceneTree tests run too, with or without GUT: one convention for done-when
    # tests. The changed ones go first, then as many others as the check's time
    # budget allows; everything left out is said, with why.
    changed_paths = [str(change["path"]) for change in changes]
    # Off the event loop: it reads and hashes every file the tests can load.
    selection = (
        await asyncio.to_thread(
            select_scene_tests, gateway.project, tx.stage, changed_paths
        )
        if godot
        else SceneTestSelection()
    )
    scene_tests = selection.chosen
    if selection.skipped:
        found.info.append(selection.note)
    if godot and not tests and not scene_tests:
        found.skipped.append("tests")
    importing = godot and not gateway.import_current(tx)
    # Only scripts changed since the stage's last clean import, their class headers
    # alike: compiling them is the import's check, without Godot's whole scan.
    since = getattr(gateway, "scripts_since_import", None)
    compiled = (since(tx) if importing and since is not None else None) or []
    if compiled:
        importing = False
    # Recorded play sessions replay on a change to the game (ADR 0059).
    replaying = godot and replays.config(tx.stage)["replays"]
    # Kept saves load in a change that touches what saves are made of (ADR 0066).
    saving = (
        godot
        and saves.config(tx.stage)["saves"]
        and saves.relevant(tx.stage, tx.original, changes)
    )
    found.ran += [
        name
        for name, on in (
            ("art bible", rules),
            (
                "Godot import",
                importing or bool(compiled) or bool(tests) or bool(scene_tests),
            ),
            ("tests", bool(tests) or bool(scene_tests)),
            ("replays", replaying),
            ("saves", saving),
        )
        if on
    ]
    found.problems += await checks(
        tx,
        changes,
        rules=rules,
        godot=importing,
        tests=tests,
        scene_tests=scene_tests,
        span=gateway.span,
        imported=lambda: gateway.mark_imported(tx),
        replays_on=replaying,
        saves_on=saving,
        info=found.info,
        failing=found.already_failing,
        current=not importing and godot,
        compiled=compiled,
        note=getattr(gateway, "progress_detail", None),
        report=getattr(gateway, "tests_report", None),
        mirrors=getattr(gateway, "stage_mirror", None),
    )
    return found


async def checks(
    tx: FileTransaction,
    changes: list[dict[str, str]],
    *,
    rules: bool,
    godot: bool,
    tests: list[str] | None = None,
    span: Any = None,
    imported: Callable[[], None] | None = None,
    replays_on: bool = False,
    saves_on: bool = False,
    scene_tests: list[str] | None = None,
    info: list[str] | None = None,
    failing: list[str] | None = None,
    current: bool = False,
    compiled: list[str] | None = None,
    note: Callable[[str], None] | None = None,
    report: Callable[[dict[str, Any]], None] | None = None,
    mirrors: Callable[[FileTransaction, str], Awaitable[check_mirror.Mirror | None]]
    | None = None,
) -> list[Problem]:
    """The art bible's measured rules beside Godot's import check, the project's tests,
    its recorded replays and its kept saves.

    Each runs in the offline worker and takes seconds. The rules mount the stage
    read-only and run alongside; the tests and replays need the import, so they follow it.
    ``imported`` is told when Godot imported the stage cleanly, so the next check
    of the same stage (a submit after a precheck) can skip that import; ``current``
    says it did already, so the tests run without importing again; ``compiled``
    names the scripts changed since then (nothing else), compiled instead of a
    whole import (``compile_scripts``). An import past
    its limit (``import_seconds``) is a problem of its own, never an error that
    ends the other checks. Godot's runs read the stage from a copy in their worker
    (``check_mirror``): ``mirrors`` gives the change's own, kept between checks;
    without it the check makes one for itself.
    """

    def timed(phase: str) -> AbstractContextManager[None]:
        return span(phase) if span is not None else nullcontext()

    budget = check_seconds(tx.project)
    deadline = time.monotonic() + budget
    image = (
        await asyncio.to_thread(check_image, tx.stage)
        if godot or tests or scene_tests or compiled
        else CREATIVE_IMAGE
    )

    async def measured() -> list[Problem]:
        if not rules:
            return []
        # Files measured by an earlier check of this change are not measured again.
        kept = MeasureCache(tx.directory / MEASURES, CREATIVE_IMAGE)
        with timed("review_rules"):
            found = await check_rules(
                tx.stage,
                [change["path"] for change in changes],
                kept.wrap(
                    lambda argv, root: worker_run(
                        argv, root, OFFLINE_SECONDS, readonly=True
                    )
                ),
            )
        await asyncio.to_thread(kept.save)
        # One problem per finding, each naming its file, so the author sees a
        # list it can work through rather than one long joined line.
        return [
            Problem(
                "art_bible",
                "Look check failed: " + line,
                _paths([line]),
                items=[reasons.art_bible(line)],
            )
            for line in found
        ]

    async def godot_checks() -> list[Problem]:
        testing = bool(tests) or bool(scene_tests)
        # Godot's runs read the stage from a copy in their worker, not over a
        # slow bind mount, when there is more than a quick compile to do.
        if not (godot or testing):
            return await godot_runs(None)
        if mirrors is not None:
            # The change's own, kept for its later checks (the gateway's).
            return await godot_runs(await mirrors(tx, image))
        mirror = await check_mirror.open_mirror(tx.stage, image, scene_cache.PARALLEL)
        try:
            return await godot_runs(mirror)
        finally:
            if mirror is not None:
                await mirror.close()

    async def godot_runs(mirror: check_mirror.Mirror | None) -> list[Problem]:
        found: list[Problem] = []
        testing = bool(tests) or bool(scene_tests)
        if compiled:
            with timed("review_import"):
                found += await compile_scripts(
                    tx.stage, compiled, image=image, runner=on_copy(mirror)
                )
            if found:
                return found
        if godot or (testing and not current):
            limit = import_seconds(tx.project, image)
            try:
                with timed("review_import"):
                    # What the import writes goes back into the stage.
                    got = await worker_run(
                        list(IMPORT_ARGV),
                        tx.stage,
                        limit,
                        image=image,
                        runner=on_copy(mirror, keep=True),
                    )
            except WorkerTimeout as stopped:
                # Said as the import's own problem: the look check still counts.
                found.append(import_timeout(limit, stopped.output))
                return found
            worker_ready(got)
            if _broken(got.output, got.ok):
                found.append(
                    Problem(
                        "godot_import",
                        "Godot import/script validation failed: "
                        + (got.output[-4000:] or "Godot exited with an error."),
                        items=reasons.godot_import(got.output),
                    )
                )
                return found
            if imported is not None:
                imported()
        suites: list[Awaitable[list[Problem]]] = []
        if tests:
            suites.append(
                run_tests(tx.stage, tests, timed, image=image, runner=on_copy(mirror))
            )
        if scene_tests:
            suites.append(
                run_scene_tests(
                    tx.stage,
                    scene_tests,
                    timed,
                    mirror=mirror,
                    tx=tx,
                    info=info,
                    failing=failing,
                    note=note,
                    report=report,
                    deadline=deadline,
                    budget=budget,
                    image=image,
                )
            )
        if godot or testing or compiled:
            # The stage is imported: every suite only reads it, so they all run
            # side by side, the check taking as long as the longest of them.
            if replays_on:
                suites.append(run_replays(tx, imported=True, timed=timed))
            if saves_on:
                suites.append(run_saves(tx, imported=True, timed=timed))
            return found + await together(suites)
        # Not imported yet: the replays import the stage, then the saves use it.
        found += await together(suites)
        if replays_on:
            found += await run_replays(tx, imported=False, timed=timed)
        if saves_on:
            found += await run_saves(tx, imported=replays_on, timed=timed)
        return found

    outcomes = await asyncio.gather(measured(), godot_checks(), return_exceptions=True)
    problems: list[Problem] = []
    for outcome in outcomes:
        if isinstance(outcome, BaseException):
            raise outcome
        problems += outcome
    return problems


async def together(runs: Sequence[Awaitable[list[Problem]]]) -> list[Problem]:
    """Independent checks side by side; their problems in the order given. The
    first error ends the others: none keeps a worker running unwatched."""
    tasks = [asyncio.ensure_future(run) for run in runs]
    try:
        found = await asyncio.gather(*tasks)
    except BaseException:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        raise
    return [problem for problems in found for problem in problems]


#: What Docker prints when the offline worker itself can't start.
WORKER_DOWN = (
    "Cannot connect to the Docker daemon",
    "docker daemon is not running",
    "error during connect",
    "Unable to find image",
)


#: Seconds between tries when the offline worker didn't start (a busy Docker).
WORKER_RETRY_DELAYS = (2.0, 4.0, 8.0)


async def worker_run(
    argv: list[str],
    root: Path,
    seconds: int,
    *,
    runner: Callable[..., Awaitable[Result]] | None = None,
    **options: Any,
) -> Result:
    """``run_offline`` (or ``runner``), tried again with backoff while the worker
    itself can't start: one Docker hiccup must not end a check, or the turn with
    it. A run that started and then timed out raises as before, never retried."""
    start = runner if runner is not None else run_offline
    places = [root, *machine_health.docker_data()]
    try:
        got = await start(argv, root, seconds, **options)
        for delay in WORKER_RETRY_DELAYS:
            if got.ok or not any(sign in got.stderr for sign in WORKER_DOWN):
                break
            await asyncio.sleep(delay)
            got = await start(argv, root, seconds, **options)
    except WorkerTimeout as stopped:
        # A run that only counted on (an import that never ends) on a full disk:
        # the disk, said plainly, not a slow import.
        full = machine_health.explain(stopped.output, places)
        if not full:
            full = await asyncio.to_thread(machine_health.disk_problem, places)
        if full:
            raise machine_health.MachineProblem(full) from stopped
        raise
    if not got.ok:
        # No space left, or Docker gone: the machine's, never the change's to fix.
        found = machine_health.explain(got.output, places)
        if found:
            raise machine_health.MachineProblem(found)
    return got


def on_copy(
    mirror: check_mirror.Mirror | None, *, keep: bool = False, own_home: bool = False
) -> Callable[..., Awaitable[Result]] | None:
    """A ``worker_run`` runner that runs on ``mirror``'s copy of the stage (None:
    ``run_offline`` on the stage itself). ``keep`` brings what the run wrote back
    into the stage; ``own_home`` gives it a ``user://`` of its own. A run on any
    other tree, or once the mirror's worker is gone, runs on the mount."""
    if mirror is None:
        return None

    async def run(argv: list[str], root: Path, seconds: int, **options: Any) -> Result:
        if mirror.started and root == mirror.root:
            try:
                return await mirror.run(
                    argv,
                    seconds,
                    stall=float(options.get("stall", 0.0)),
                    keep=keep,
                    own_home=own_home,
                )
            except check_mirror.MirrorLost:
                await mirror.close()
        return await run_offline(argv, root, seconds, **options)

    return run


#: Godot's import of a stage: a stage starts from the project's import cache, so
#: it redoes only what changed, but a change that adds many maps (three 1024 px PBR
#: maps took an emulated worker past 180 s) or a project whose cache is behind
#: still imports a lot.
IMPORT_SECONDS = 300


def import_seconds(project: Path, image: str = CREATIVE_IMAGE) -> int:
    """How long one Godot import may take in the offline worker: ``[checks]
    import_seconds`` when the project sets it, otherwise ``IMPORT_SECONDS``,
    doubled when ``image`` runs emulated (an amd64 worker on an arm64 host). An
    import past it is a problem of its own (``import_timeout``)."""
    setting = _checks_setting(project, "import_seconds")
    if setting is not None:
        return setting
    return IMPORT_SECONDS * (EMULATED_FACTOR if _emulated(image) else 1)


def import_timeout(seconds: int, output: str = "") -> Problem:
    """Godot's import that ran past its limit, as a problem the other checks
    stand beside (the tests that need the import did not run)."""
    tail = output.strip()[-2000:]
    text = (
        f"Godot's import ran past {seconds} s in the offline worker, so the tests "
        "that need it did not run. Raise [checks] import_seconds in joinery.toml "
        "if the project is just large; a model or texture that takes very long to "
        "import is worth checking too."
    )
    return Problem(
        "godot_import",
        text + (f"\nIts last output:\n{tail}" if tail else ""),
        items=[reasons.import_timeout(seconds)],
    )


def worker_ready(got: Result) -> None:
    """Raise when the offline worker never ran: no change can fix that."""
    if not got.ok and any(sign in got.stderr for sign in WORKER_DOWN):
        raise RuntimeError("Docker isn't running, so Joinery's checks could not start.")


async def run_tests(
    stage: Path,
    folders: list[str],
    timed: Any = None,
    image: str = CREATIVE_IMAGE,
    runner: Callable[..., Awaitable[Result]] | None = None,
) -> list[Problem]:
    """Run the project's GUT tests; a failure or a timeout is a problem to fix."""
    argv = [
        "godot",
        "--headless",
        "--path",
        "/work",
        "-s",
        "res://" + GUT_RUNNER,
        "-gdir=" + ",".join("res://" + name for name in folders),
        "-ginclude_subdirs",
        "-gexit",
    ]
    with timed("review_tests") if timed is not None else nullcontext():
        got = await worker_run(argv, stage, OFFLINE_SECONDS, image=image, runner=runner)
    worker_ready(got)
    if got.ok and "SCRIPT ERROR:" not in got.output:
        return []
    return [
        Problem(
            "tests",
            "The project's tests failed: "
            + (got.output[-4000:] or "GUT exited with an error."),
            items=reasons.tests(got.output),
        )
    ]


def adaptive_check_seconds(project: Path) -> int:
    """A check budget learned from this project's own measured checks.

    The median precheck time, with headroom, keeps a small project from waiting
    the default full budget when something hangs, while a large one keeps room
    for its real work. Needs a few recorded changes; before that, the default.
    An explicit ``[checks] check_seconds`` always wins."""
    setting = _checks_setting(project, "check_seconds")
    if setting:
        return min(setting, CHECK_SECONDS_MAX)
    try:
        measured = [
            change["by_kind_ms"].get("precheck", 0) / 1000
            for change in metrics.changes(project, last=40)
        ]
    except (OSError, TypeError, ValueError):
        return CHECK_SECONDS
    measured = [seconds for seconds in measured if seconds > 0]
    if len(measured) < 5:
        return CHECK_SECONDS
    median = sorted(measured)[len(measured) // 2]
    return min(CHECK_SECONDS_MAX, max(120, int(median * 1.5)))


def check_seconds(project: Path) -> int:
    """How long one check may take in all: ``[checks] check_seconds`` when the
    project sets it, otherwise ``CHECK_SECONDS``; never past ``CHECK_SECONDS_MAX``,
    so the answer reaches the agent before its tool call gives up."""
    return adaptive_check_seconds(project)


def unfinished_problem(unfinished: dict[str, str], budget: float) -> Problem:
    """Tests the check ran out of time for, by name: not the change's failure and
    nothing the agent fixes in it, so said once, plainly, with what to do."""
    lines = [f"res://{script} {said}." for script, said in unfinished.items()]
    text = (
        f"Joinery's checks ran out of time ({budget:g} s) before every SceneTree "
        "test finished, so these have no result:\n"
        + "\n".join(lines)
        + "\nThis is not a failure of your change. Don't run the same check again "
        "unchanged: tests that finished are cached, so the next check carries on "
        "with only these. If a test always runs this long, it is too slow for the "
        "checks: make it quit sooner, or tell the user."
    )
    return Problem("checks", text, list(unfinished), fixable=False)


def scene_test_seconds(project: Path, image: str = CREATIVE_IMAGE) -> int:
    """Each SceneTree test's time limit: ``[checks] scene_test_seconds`` when the
    project sets it, otherwise the native limit, scaled up when ``image`` runs
    emulated (an amd64 worker on an arm64 host)."""
    setting = _checks_setting(project, "scene_test_seconds")
    if setting is not None:
        return setting
    return SCENE_TEST_SECONDS * (EMULATED_FACTOR if _emulated(image) else 1)


def _checks_setting(project: Path, name: str) -> int | None:
    """A positive whole number of seconds under ``[checks]`` in joinery.toml."""
    try:
        raw = tomllib.loads((project / "joinery.toml").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raw = {}
    checks = raw.get("checks", {})
    setting = checks.get(name) if isinstance(checks, dict) else None
    if isinstance(setting, int) and not isinstance(setting, bool) and setting > 0:
        return setting
    return None


@contextmanager
def _ending(run: TestRun | None) -> Iterator[None]:
    """The test run's summary once its tests are done, or stopped."""
    try:
        yield
    finally:
        if run is not None:
            run.end()


def _emulated(image: str = CREATIVE_IMAGE) -> bool:
    """``image`` runs emulated on this host (an amd64 worker on arm64)."""
    return worker_platform.emulated(image)


async def run_scene_tests(
    stage: Path,
    scripts: list[str],
    timed: Any = None,
    *,
    mirror: check_mirror.Mirror | None = None,
    tx: FileTransaction | None = None,
    info: list[str] | None = None,
    failing: list[str] | None = None,
    note: Callable[[str], None] | None = None,
    report: Callable[[dict[str, Any]], None] | None = None,
    deadline: float | None = None,
    budget: float = 0,
    image: str = CREATIVE_IMAGE,
) -> list[Problem]:
    """Run each SceneTree test headless (``godot -s``), several at once; one that
    exits non-zero, prints a ``FAIL`` line or a script error, or never quits fails.

    Only a test that passed before the change (or that the change adds) and fails
    now is a problem. One that failed before too goes in ``info`` as already
    failing. Results are cached by the content of the files each test can load
    (``joinery.scene_tests``), so a test the change can't affect never runs again.
    ``report`` hears the run as it goes (``joinery.test_progress``): the test
    running now, each result and the summary, which names the tests the check's
    time cut short. ``deadline`` (``time.monotonic()``) ends the tests in time for
    the check to answer: those it cuts short are one problem naming them
    (``unfinished_problem``).
    """

    seconds = scene_test_seconds(tx.project if tx is not None else stage, image)
    stall = SCENE_TEST_STALL_SECONDS * (EMULATED_FACTOR if _emulated(image) else 1)
    # On the copy, tests side by side share one worker: each keeps a user:// of
    # its own, as a worker of its own gave it.
    alone = on_copy(mirror, own_home=True)
    #: The project as it was (a baseline copy) runs on a copy in a worker of its
    #: own, as the stage does, rather than over the mount, where its import alone
    #: read every file of the game through the desktop's file sharing.
    copies: dict[Path, check_mirror.Mirror] = {}

    async def run(root: Path, script: str) -> Result:
        # A settings file of its own: no test sees another's. A run past the limit
        # raises TimeoutError (the worker is killed); the judge tries it once more.
        settings = f"/tmp/joinery-test-{secrets.token_hex(6)}.cfg"
        held = copies.get(root)
        got = await worker_run(
            scene_test_argv(root, script, settings),
            root,
            seconds,
            runner=alone if held is None else on_copy(held, own_home=True),
            warm=False,
            stall=stall,
            image=image,
        )
        worker_ready(got)
        return got

    def left() -> float:
        return float("inf") if deadline is None else deadline - time.monotonic()

    async def copy_of(root: Path) -> None:
        # Only where the stage's own checks run on a copy (not on Linux), and only
        # with time to send it: without one the baseline runs on the mount.
        if mirror is None or left() < 60:
            return
        try:
            held = await asyncio.wait_for(
                check_mirror.open_mirror(root, image, scene_cache.PARALLEL),
                None if deadline is None else left() - 30,
            )
        except TimeoutError:
            return
        if held is not None:
            copies[root] = held

    async def baseline() -> Path | None:
        # The project as it was, while the change is still staged.
        if tx is None or tx.original != tx.project:
            return None
        copy = tx.directory / f"baseline-{secrets.token_hex(4)}"
        try:
            await asyncio.to_thread(clone_tree, tx.project, copy)
        except OSError:
            shutil.rmtree(copy, ignore_errors=True)
            return None
        # With the project's import cache its import redoes nothing, not everything.
        await asyncio.to_thread(seed_import_cache, tx.project, copy)
        return copy

    async def prepare(root: Path) -> None:
        await copy_of(root)
        # A baseline import is not the work of the check being judged: it must not
        # run past the check's own deadline (the 600 s emulated import was the long
        # prechecks). Leave a margin for the tests that still have to run.
        full = import_seconds(tx.project if tx is not None else stage, image)
        allowed = (
            full
            if deadline is None
            else min(full, max(30, int(deadline - time.monotonic() - 30)))
        )
        try:
            got = await worker_run(
                list(IMPORT_ARGV),
                root,
                allowed,
                # What the import writes comes back into the copy, so a run
                # that loses the worker still finds it on the mount.
                runner=on_copy(copies.get(root), keep=True),
                warm=False,
                image=image,
            )
        except WorkerTimeout:
            # The copy keeps the project's import cache: its tests still run.
            return
        worker_ready(got)

    told = TestRun("Running the scene tests", scripts, report) if report else None
    with (
        timed("review_scene_tests") if timed is not None else nullcontext(),
        _ending(told),
    ):
        try:
            verdict = await scene_cache.judge(
                project=tx.project if tx is not None else None,
                stage=stage,
                original=tx.original if tx is not None else None,
                scripts=scripts,
                args=lambda root, script: scene_test_args(root, script) or [],
                run=run,
                passed=scene_test_passed,
                baseline=baseline,
                prepare=prepare,
                seconds=seconds,
                done=(lambda ran, of: note(f"{ran} of {of}")) if note else None,
                started=told.started if told else None,
                finished=(
                    (
                        lambda script, got: told.finished(
                            script, got.passed, got.output, got.unfinished
                        )
                    )
                    if told
                    else None
                ),
                deadline=deadline,
                budget=budget,
            )
        finally:
            # The baseline's own copy goes once its tests are done.
            for held in copies.values():
                await held.close()
    if verdict.already and info is not None:
        info.append(scene_cache.already_note(verdict.already))
    if info is not None:
        slow = scene_cache.slow_note(verdict.durations, seconds)
        if slow:
            info.append(slow)
    if failing is not None:
        failing.extend(verdict.already)
    cut = [unfinished_problem(verdict.unfinished, budget)] if verdict.unfinished else []
    return cut + [
        Problem(
            "tests",
            f"The test res://{script} "
            + (
                output
                if script in verdict.timed_out
                else "failed: "
                + (
                    output
                    or "it exited with an error or didn't quit (end it with quit())."
                )
            ),
            [script],
            items=(
                reasons.test_timeout(script, seconds)
                if script in verdict.timed_out
                else reasons.tests(output)
            ),
        )
        for script, said in verdict.broken.items()
        for output in [said + autoload_hint(stage, said)]
    ]


#: A script Godot could not compile ("Compile Error: Identifier not found: Game").
_SCRIPT_ERROR = re.compile(r"(?:Parse|Compile) Error: (.+)$", re.MULTILINE)
#: Why a change kept before its checks ran can't be accepted yet.
UNCOMPILED = (
    "This change stopped before Joinery checked it, and {count} doesn't compile:\n"
    "{lines}\nContinue the chat so Journeyman fixes it (the change carries on "
    "there), or discard it."
)
UNCHECKABLE = (
    "This change stopped before Joinery checked it, and its scripts couldn't be "
    "checked now ({reason}). Start Docker and accept it again, or continue the "
    "chat so Journeyman finishes and checks it."
)


#: The lines of a script Godot's class cache is made of: its global name, its
#: base, and whether it runs in the editor or is abstract.
_CLASS_HEAD = re.compile(
    r"^[ \t]*(?:class_name\b|extends\b|@tool\b|@icon\b|@abstract\b|@static_unload\b).*$",
    re.MULTILINE,
)


def script_heads(stage: Path, paths: list[str] | None = None) -> dict[str, str]:
    """Each script's class header (``_CLASS_HEAD`` lines), by project path: every
    ``.gd`` Godot scans in ``stage``, or just ``paths``."""
    if paths is None:
        paths = []
        for directory, folders, names in os.walk(stage):
            if ".gdignore" in names:
                folders[:] = []
                continue
            folders[:] = [f for f in folders if f not in _NOT_SCANNED]
            paths += [
                (Path(directory) / name).relative_to(stage).as_posix()
                for name in names
                if name.endswith(".gd")
            ]
    heads: dict[str, str] = {}
    for path in paths:
        try:
            text = (stage / path).read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        heads[path] = "\n".join(line.strip() for line in _CLASS_HEAD.findall(text))
    return heads


#: Compiles each script named after it, one block per script.
_COMPILE = (
    'for f; do echo "JOINERY_FILE:$f"; '
    'godot --headless --path /work --check-only -s "res://$f" 2>&1; done'
)


async def compile_scripts(
    stage: Path,
    scripts: list[str],
    image: str = CREATIVE_IMAGE,
    runner: Callable[..., Awaitable[Result]] | None = None,
) -> list[Problem]:
    """Compile ``scripts`` as Godot runs them, in one worker run: the import's
    script check for a stage whose imports are current. A script that names an
    autoload is fine (the game adds them before it loads it), except a SceneTree
    test, which ``-s`` compiles before any autoload exists."""
    got = await worker_run(
        ["sh", "-c", _COMPILE, "sh", *scripts],
        stage,
        OFFLINE_SECONDS,
        image=image,
        runner=runner,
    )
    worker_ready(got)
    said = blocks(got.stdout)
    names = set(autoloads(stage))
    problems: list[Problem] = []
    for script in scripts:
        output = said.get(script)
        if output is None:
            problems.append(
                Problem(
                    "godot_import",
                    "Godot import/script validation failed: "
                    + (got.output[-4000:] or "Godot exited with an error."),
                    items=reasons.godot_import(got.output),
                )
            )
            break
        test = is_scene_tree_test(stage / script)
        errors = [
            line.strip()
            for line in _SCRIPT_ERROR.findall(output)
            if test
            or (found := _UNKNOWN_NAME.search(line)) is None
            or found.group(1) not in names
        ]
        if errors:
            hint = autoload_hint(stage, output) if test else ""
            problems.append(
                Problem(
                    "tests" if test else "godot_import",
                    f"res://{script}: " + "; ".join(dict.fromkeys(errors[:3])) + hint,
                    [script],
                    items=reasons.godot_import(output),
                )
            )
    return problems


def _scripts_of(tx: FileTransaction) -> list[str]:
    return [
        change["path"]
        for change in tx.changes
        if change["path"].endswith(".gd")
        and change["after"]
        and change["after"] != DIRECTORY
    ]


async def compile_check(tx: FileTransaction) -> list[Problem]:
    """Compile each script a change kept unchecked (``FileTransaction.unchecked``)
    made or edited, the way Godot runs it, before the change may be accepted.

    The stage is imported first, so the project's classes (and the change's new
    ones) are known. A SceneTree test compiles as ``-s`` runs it, so a test that
    names an autoload fails here as it would in its own run; in any other script
    an autoload's name is fine (the game adds them before it loads it). Raises
    RuntimeError when the offline worker can't run."""
    scripts = _scripts_of(tx)
    if not scripts:
        return []
    got = await worker_run(list(IMPORT_ARGV), tx.stage, import_seconds(tx.project))
    worker_ready(got)
    names = set(autoloads(tx.stage))
    problems: list[Problem] = []
    for script in scripts:
        got = await worker_run(
            ["godot", "--headless", "--path", "/work", "--check-only", "-s",
             "res://" + script],
            tx.stage,
            OFFLINE_SECONDS,
        )  # fmt: skip
        worker_ready(got)
        test = is_scene_tree_test(tx.stage / script)
        errors = [
            line.strip()
            for line in _SCRIPT_ERROR.findall(got.output)
            if test
            or (found := _UNKNOWN_NAME.search(line)) is None
            or found.group(1) not in names
        ]
        if errors:
            hint = autoload_hint(tx.stage, got.output) if test else ""
            problems.append(
                Problem(
                    "tests" if test else "scripts",
                    f"res://{script}: " + "; ".join(dict.fromkeys(errors[:3])) + hint,
                    [script],
                )
            )
    return problems


def accept_checks(tx: FileTransaction) -> None:
    """Before the user's Accept of a change kept unchecked: its scripts compile, or
    the accept is refused (ValueError) in words the user can act on. Once they
    compile the change is marked checked, so this runs once."""
    if not tx.unchecked:
        return
    try:
        problems = asyncio.run(compile_check(tx))
    except (RuntimeError, OSError, TimeoutError, WorkerTimeout) as error:
        raise ValueError(
            UNCHECKABLE.format(reason=str(error) or type(error).__name__)
        ) from None
    if problems:
        count = (
            f"res://{problems[0].paths[0]}"
            if len(problems) == 1
            else f"{len(problems)} scripts"
        )
        lines = "\n".join("- " + p.message[:600] for p in problems[:5])
        raise ValueError(UNCOMPILED.format(count=count, lines=lines))
    tx.mark_checked()


def autoloads(stage: Path) -> list[str]:
    """The names of the project's autoloads (``[autoload]`` in project.godot)."""
    try:
        text = (stage / "project.godot").read_text(encoding="utf-8", errors="replace")
    except OSError:
        return []
    section = re.search(
        r"^\[autoload\]\s*$(.*?)(?=^\[|\Z)", text, re.MULTILINE | re.DOTALL
    )
    return _AUTOLOAD_LINE.findall(section.group(1)) if section else []


def autoload_hint(stage: Path, output: str) -> str:
    """Why a SceneTree test can't see an autoload, when its output says so.

    Godot compiles a ``-s`` script, and every class it names, before it adds the
    autoloads' names: a test that names ``Replays``, or a game class whose script
    does, fails with "Identifier not found" though the autoload is running."""
    names = set(autoloads(stage))
    missing = sorted({n for n in _UNKNOWN_NAME.findall(output) if n in names})
    if not missing:
        return ""
    listed = ", ".join(missing)
    return (
        f"\n{listed} is an autoload, and Godot compiles a SceneTree test (and every "
        "class it names) before the autoloads' names exist. In the test file reach "
        f'it with root.get_node(^"/root/{missing[0]}") or PlayHarness '
        f'(play.replays, PlayHarness.autoload(self, "{missing[0]}")), and put '
        "checks that name game classes in a script the test load()s once it runs."
    )


def scene_test_passed(got: Result) -> bool:
    """A SceneTree test's verdict: exit code 0, no FAIL line, no script error."""
    return (
        got.ok
        and not _broken(got.output, got.ok)
        and _FAIL_LINE.search(got.output) is None
    )


async def run_replays(
    tx: FileTransaction, *, imported: bool, timed: Any = None
) -> list[Problem]:
    """Replay ``tests/replays/`` on the stage; one that now diverges or errors is a
    problem naming the frame and what differed (ADR 0059)."""

    async def offline(argv: list[str], root: Path, seconds: int) -> Result:
        got = await worker_run(argv, root, seconds)
        worker_ready(got)
        return got

    with timed("review_replays") if timed is not None else nullcontext():
        outcomes = await replays.check_stage(
            tx.project, tx.stage, offline, OFFLINE_SECONDS * 2, imported=imported
        )
    failed = [o for o in outcomes if not o.ok]
    if not failed:
        return []
    return [
        Problem(
            "replays",
            replays.problems_text(outcomes),
            [f"{replays.FOLDER.as_posix()}/{o.name}{replays.SUFFIX}" for o in failed],
            replay_traces=[o.trace for o in failed if o.trace][:6],
        )
    ]


async def run_saves(
    tx: FileTransaction, *, imported: bool, timed: Any = None
) -> list[Problem]:
    """Load ``tests/saves/`` in the staged game; a save that no longer loads, or loses
    data it loaded with before the change, is a problem naming it (ADR 0066)."""

    async def offline(argv: list[str], root: Path, seconds: int) -> Result:
        got = await worker_run(argv, root, seconds)
        worker_ready(got)
        return got

    with timed("review_saves") if timed is not None else nullcontext():
        outcomes = await saves.check_stage(
            tx.project, tx.stage, offline, OFFLINE_SECONDS * 2, imported=imported
        )
    failed = [o for o in outcomes if not o.ok]
    if not failed:
        return []
    return [
        Problem(
            "saves",
            saves.problems_text(outcomes),
            [o.path for o in failed],
            items=[
                reasons.saves(
                    o.path,
                    "load_failed" if o.status == "failed" else "data_lost",
                    o.detail + (" " + "; ".join(o.lost[:6]) if o.lost else ""),
                    o.data_version,
                )
                for o in failed
            ],
        )
    ]


async def check_and_open(gateway: ProjectGateway) -> dict[str, Any] | None:
    """Check the gateway's stage and open its review, renders done, with no agent turn.

    For scripts that drive the gateway directly (the integration checks): returns
    the ``file_preview``, the art gate when asset work needs approval first (the
    stage is dropped), or None when nothing changed. Any problem raises.
    """
    from joinery.review import render

    if gateway.transaction is None:
        return None
    checked = await gateway.submit_checks(set())
    if not checked.changes:
        await gateway.cancel()
        return None
    if checked.gate is not None:
        gateway.art_gate = None
        await gateway.cancel()
        return checked.gate
    if checked.problems:
        raise ValueError("; ".join(p.message for p in checked.problems))
    preview = gateway.open_review(gateway.transaction.summary)
    gate, gateway.art_gate = gateway.art_gate, None
    if gate is not None:
        preview["art_gate"] = {k: v for k, v in gate.items() if k != "kind"}
    _identifier, _media, jobs = gateway._media_jobs
    gateway._media_jobs = ("", [], [])
    await render(jobs, strict=True)
    preview.pop("media_pending", None)
    return preview
