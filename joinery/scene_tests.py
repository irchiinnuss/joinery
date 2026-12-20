"""The submit's SceneTree tests: cached, only those a change can affect, in parallel,
and judged against the project as it was before the change.

A fresh template test that already failed before a change must not hold that
change: only a test that passed before and fails after it is the change's
problem. One that failed before and still fails is said as a note ("already
failing"); a test the change adds has no "before" and must pass.

Each test's result is cached by a key over the content of the files it can
depend on (``dependencies``): the test, the files it names by ``res://`` path or
``uid://``, the classes it uses by ``class_name``, and so on through every text
file reached, starting from ``project.godot`` (autoloads, the main scene, the
game's hooks) for every test. A change to a file outside that set leaves the key
alone, so the test is not run again. When a test's files can't be read the key
covers every file the game can load. The same key before and after the change
means the change can't affect the test: one run answers for both.
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import math
import os
import re
import secrets
import shutil
import time
from collections.abc import Awaitable, Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path

from joinery.authoring import WorkerStalled
from joinery.runner import Result

#: Results by key, per project; Joinery's own cache (gitignored with .joinery/).
CACHE = ".joinery/cache/scene-tests.json"
CACHE_MAX = 4000
#: Bump when what a key covers changes, so older results are not reused.
KEY_VERSION = "1"
#: How many tests run at once, each in a worker of its own.
PARALLEL = max(1, min(4, (os.cpu_count() or 2) // 2))
#: Folders whose files no game run reads.
SKIP_DIRS = frozenset(
    {".git", ".godot", ".joinery", ".venv", "__pycache__", ".pytest_cache", "out"}
)
#: Native sources and notes Godot never loads: a change to one affects no test.
NOT_LOADED = frozenset(
    {
        ".blend",
        ".blend1",
        ".kra",
        ".kra~",
        ".xcf",
        ".psd",
        ".aseprite",
        ".ase",
        ".ptex",
        ".md",
        ".txt",
        ".scd",
        ".mid",
        ".midi",
        ".fxp",
        ".lock",
        ".uid",
    }
)
#: Files whose text names other files.
TEXT = frozenset(
    {
        ".gd",
        ".tscn",
        ".tres",
        ".godot",
        ".cfg",
        ".gdshader",
        ".gdshaderinc",
        ".gdextension",
        ".json",
        ".import",
    }
)
#: Read by every run whether named or not.
IMPLICIT = ("project.godot", "default_bus_layout.tres", "override.cfg")
_RES = re.compile(r"res://([^\"'\s)\]}<>|]*)")
#: Only a line that loads a path makes a folder reference a dependency. A path
#: check like begins_with("res://tests/") names files without reading them: taking
#: it as a load would put every test in every test's cache key.
_LOAD = re.compile(
    r"\b(?:preload|load|ResourceLoader\.\w+|DirAccess\.\w+|FileAccess\.\w+)\s*\("
)
_UID = re.compile(r"uid://[0-9a-z]+")
_UID_HEAD = re.compile(
    r'^\[gd_(?:scene|resource)[^\]]*\buid="(uid://[0-9a-z]+)"', re.MULTILINE
)
_CLASS = re.compile(r"^[ \t]*class_name[ \t]+(\w+)", re.MULTILINE)
_WORD = re.compile(r"\b[A-Z]\w*\b")
_FAIL_TAIL = 2000
#: A test is not started with less than this many seconds left of the check.
MIN_LEFT = 5
#: A run that took at least this fraction of its limit is worth naming: it is
#: using the check's time and the project can make it quit sooner.
SLOW_FRACTION = 0.5
#: How many of the slowest runs the check's note names.
SLOW_SHOWN = 3

#: path -> ((size, mtime_ns), sha256), so an unchanged file is hashed once.
_hashes: dict[str, tuple[tuple[int, int], str]] = {}


def file_hash(path: Path) -> str:
    try:
        stat = path.stat()
    except OSError:
        return "missing"
    mark = (stat.st_size, stat.st_mtime_ns)
    known = _hashes.get(str(path))
    if known is not None and known[0] == mark:
        return known[1]
    digest = hashlib.sha256()
    try:
        with path.open("rb") as reader:
            for chunk in iter(lambda: reader.read(1 << 20), b""):
                digest.update(chunk)
    except OSError:
        return "missing"
    _hashes[str(path)] = (mark, digest.hexdigest())
    return digest.hexdigest()


def _suffix(rel: str) -> str:
    """A project path's suffix, lower case ("" for none), as ``Path.suffix``."""
    name = rel.rsplit("/", 1)[-1]
    at = name.rfind(".")
    return name[at:].lower() if 0 < at < len(name) - 1 else ""


class Tree:
    """The files of one project tree a game run can load, and what names what.

    A tree is read once: what it learns (each file's references, hash and the
    files a test can load) is kept for its lifetime, so a check makes a new one
    after the files change (the stage after its import, say)."""

    def __init__(self, root: Path) -> None:
        self.root = root
        self.files: list[str] = []
        for directory, folders, names in os.walk(root):
            folders[:] = [f for f in folders if f not in SKIP_DIRS]
            base = Path(directory)
            for name in names:
                if _suffix(name) in NOT_LOADED:
                    continue
                self.files.append((base / name).relative_to(root).as_posix())
        self.files.sort()
        self._set = set(self.files)
        self._classes: dict[str, str] | None = None
        self._uids: dict[str, str] | None = None
        self._refs: dict[str, set[str]] = {}
        #: What every run loads whatever its test (``shared``).
        self._shared: frozenset[str] | None = None
        #: Each test's files, as ``dependencies`` returns them.
        self._deps: dict[str, list[str]] = {}
        #: Each file's part of a key: its path and the hash of its content.
        self._parts: dict[str, bytes] = {}

    def _text(self, rel: str) -> str:
        try:
            return (self.root / rel).read_text(encoding="utf-8", errors="replace")
        except OSError:
            return ""

    @property
    def classes(self) -> dict[str, str]:
        if self._classes is None:
            self._classes = {}
            for rel in self.files:
                if rel.endswith(".gd"):
                    for name in _CLASS.findall(self._text(rel)[:4000]):
                        self._classes.setdefault(name, rel)
        return self._classes

    @property
    def uids(self) -> dict[str, str]:
        if self._uids is None:
            self._uids = {}
            for directory, folders, names in os.walk(self.root):
                folders[:] = [f for f in folders if f not in SKIP_DIRS]
                for name in names:
                    if name.endswith(".uid"):
                        path = Path(directory) / name
                        try:
                            uid = path.read_text(encoding="utf-8").strip()
                        except OSError:
                            continue
                        rel = path.relative_to(self.root).as_posix()[: -len(".uid")]
                        self._uids[uid] = rel
            for rel in self.files:
                if rel.endswith((".tscn", ".tres")):
                    head = _UID_HEAD.search(self._text(rel)[:400])
                    if head:
                        self._uids.setdefault(head.group(1), rel)
        return self._uids

    def _named(self, rel: str) -> set[str]:
        """The project files ``rel``'s text points at."""
        known = self._refs.get(rel)
        if known is not None:
            return known
        found: set[str] = set()
        text = self._text(rel)
        if rel.endswith((".gd", ".gdshader", ".gdshaderinc")):
            # A comment line names files but never loads them.
            text = "\n".join(
                line
                for line in text.splitlines()
                if not line.lstrip().startswith(("#", "//"))
            )
        load_lines = {
            index for index, line in enumerate(text.splitlines()) if _LOAD.search(line)
        }
        for match in _RES.finditer(text):
            target = match.group(1).rstrip(".,;:`'")
            # A bare "res://" is a path check (begins_with) or prose, not a load.
            if not target:
                continue
            if target in self._set:
                found.add(target)
            # A folder only names files when the line loads it. Expanding a path
            # check would make every test depend on every file under tests/.
            if text.count("\n", 0, match.start()) not in load_lines:
                continue
            prefix = target if target.endswith("/") else target + "/"
            if target.endswith("/") or (self.root / target).is_dir():
                found.update(f for f in self.files if f.startswith(prefix))
            elif target not in self._set and "/" in target:
                folder = target.rsplit("/", 1)[0] + "/"
                if any(ch in target for ch in "%{"):
                    found.update(f for f in self.files if f.startswith(folder))
        for uid in _UID.findall(text):
            if (target := self.uids.get(uid)) is not None:
                found.add(target)
        if rel.endswith(".gd"):
            classes = self.classes
            for word in set(_WORD.findall(text)):
                if (target := classes.get(word)) is not None:
                    found.add(target)
        # Godot reads an imported file's settings beside it.
        for target in list(found):
            if target + ".import" in self._set:
                found.add(target + ".import")
        found.discard(rel)
        self._refs[rel] = found
        return found

    def _reach(self, starts: Iterable[str], known: frozenset[str]) -> set[str]:
        """``starts`` and every file they name, on through the text files reached;
        a file in ``known`` is not followed (what it names is known already)."""
        seen: set[str] = set()
        todo = list(starts)
        while todo:
            rel = todo.pop()
            if rel in seen or rel in known:
                continue
            seen.add(rel)
            if _suffix(rel) in TEXT:
                todo.extend(self._named(rel) - seen)
        return seen

    @property
    def shared(self) -> frozenset[str]:
        """The files every run loads whatever its test: ``project.godot`` (its
        autoloads, the main scene) and every extension, and all they name. In a
        game whose autoloads reach most of it, that is most of every test's
        files, so it is followed once, not once per test."""
        if self._shared is None:
            roots = [f for f in IMPLICIT if f in self._set]
            roots += [f for f in self.files if f.endswith(".gdextension")]
            self._shared = frozenset(self._reach(roots, frozenset()))
        return self._shared

    def dependencies(self, script: str) -> list[str]:
        """Every file a run of ``script`` can load, by project path."""
        if script not in self._set:
            return list(self.files)
        found = self._deps.get(script)
        if found is None:
            shared = self.shared
            found = sorted(shared | self._reach([script], shared))
            self._deps[script] = found
        return list(found)

    def _part(self, rel: str) -> bytes:
        part = self._parts.get(rel)
        if part is None:
            part = f"{rel}\0{file_hash(self.root / rel)}\0".encode()
            self._parts[rel] = part
        return part

    def key(self, script: str, args: Sequence[str]) -> str:
        """A key over the test's command and the content of its files."""
        digest = hashlib.sha256()
        digest.update(f"{KEY_VERSION}\0{script}\0{' '.join(args)}\0".encode())
        for rel in self.dependencies(script):
            digest.update(self._part(rel))
        return digest.hexdigest()


@dataclass
class Outcome:
    passed: bool
    output: str = ""
    #: The test never finished: stopped at its time limit (on two tries), or
    #: early, after a script error with nothing new printed.
    timed_out: bool = False
    #: A script error stopped it: the same files hang the same way again.
    stalled: bool = False
    #: The time limit it ran under, for a time-out: a cached time-out answers
    #: only a run with the same or a shorter limit.
    seconds: int = 0
    #: The check ran out of time before it finished (or started): no result,
    #: so it is never cached and never judged.
    unfinished: bool = False
    #: Wall-clock seconds the run took (summed over its tries). Kept with the
    #: result so a project can see which of its tests use the check's time.
    duration: float = 0.0


@dataclass
class Verdict:
    """What the change did to the tests."""

    #: Failing now and not before (or new): script -> output.
    broken: dict[str, str] = field(default_factory=dict)
    #: Failing before the change and after it, unchanged by it.
    already: list[str] = field(default_factory=list)
    #: Tests whose result came from the cache.
    cached: list[str] = field(default_factory=list)
    #: Tests that ran.
    ran: list[str] = field(default_factory=list)
    #: Tests whose run now timed out (twice), broken or already failing.
    timed_out: list[str] = field(default_factory=list)
    #: Tests the check ran out of time for: script -> what happened (stopped
    #: while running, or never started). Neither a pass nor a failure.
    unfinished: dict[str, str] = field(default_factory=dict)
    #: Measured seconds for each test of the change (cached or just run), so a
    #: slow one can be named in the check's info.
    durations: dict[str, float] = field(default_factory=dict)


class Cache:
    """Results by key, kept in the project's .joinery/cache."""

    def __init__(self, project: Path | None) -> None:
        self.path = project / CACHE if project is not None else None
        self.entries: dict[str, dict[str, object]] = {}
        if self.path is not None and self.path.is_file():
            try:
                data = json.loads(self.path.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    self.entries = {
                        k: v for k, v in data.items() if isinstance(v, dict)
                    }
            except (OSError, ValueError):
                self.entries = {}

    def get(self, key: str, seconds: int = 0) -> Outcome | None:
        """The cached result for ``key``. A time-out at its limit answers only a
        run with no longer a limit (a raised limit runs the test again); one a
        script error stopped answers any. A result read is kept longest: the
        oldest unused one goes first when the cache is full."""
        entry = self.entries.get(key)
        if entry is None:
            return None
        # Used now: the last to go when the cache is full, not the first.
        self.entries[key] = self.entries.pop(key)
        found = Outcome(
            bool(entry.get("passed")),
            str(entry.get("output", "")),
            timed_out=bool(entry.get("timed_out")),
            stalled=bool(entry.get("stalled")),
            seconds=int(str(entry.get("seconds", 0) or 0)),
            duration=self._duration(entry),
        )
        if found.timed_out and not found.stalled and found.seconds < seconds:
            return None
        return found

    @staticmethod
    def _duration(entry: dict[str, object]) -> float:
        try:
            return max(0.0, float(str(entry.get("duration", 0) or 0)))
        except (TypeError, ValueError):
            return 0.0

    def duration(self, key: str) -> float:
        """The last measured seconds for ``key``, without using it: an old
        timing only tells the check how much of its budget a test may need."""
        entry = self.entries.get(key)
        return self._duration(entry) if entry is not None else 0.0

    def put(self, key: str, outcome: Outcome, script: str = "") -> None:
        """Keep a result by key: passes, fails and time-outs alike, so a test that
        hangs on the same files is not run (and waited out) again. ``script``
        names the test, so its last run time is known once its files change."""
        self.entries.pop(key, None)
        entry: dict[str, object] = {"passed": outcome.passed, "output": outcome.output}
        if outcome.timed_out:
            entry.update(
                timed_out=True, stalled=outcome.stalled, seconds=outcome.seconds
            )
        if outcome.duration > 0:
            entry["duration"] = outcome.duration
        if script:
            entry["script"] = script
        self.entries[key] = entry
        while len(self.entries) > CACHE_MAX:
            self.entries.pop(next(iter(self.entries)))

    def last_seconds(self, scripts: Iterable[str]) -> dict[str, float]:
        """Each test's latest measured run time, whatever its files were then:
        how long a run of it will likely take, to start the longest first."""
        wanted = set(scripts)
        found: dict[str, float] = {}
        # Most recently used last: a later entry for the same test wins.
        for entry in self.entries.values():
            script = entry.get("script")
            if isinstance(script, str) and script in wanted:
                seconds = self._duration(entry)
                if seconds > 0:
                    found[script] = seconds
        return found

    def save(self) -> None:
        if self.path is None:
            return
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            temporary = self.path.with_name(f".{self.path.name}.{secrets.token_hex(4)}")
            temporary.write_text(json.dumps(self.entries), encoding="utf-8")
            temporary.replace(self.path)
        except OSError:
            pass


#: Runs one test on a tree: (tree root, script) -> its result.
Runner = Callable[[Path, str], Awaitable[Result]]
#: Imports a tree before its tests run (the baseline copy has no import yet).
Importer = Callable[[Path], Awaitable[None]]


def longest_first(scripts: Iterable[str], seconds: Mapping[str, float]) -> list[str]:
    """The order to start tests in: one never timed first (a new test is the
    change's own, and it may be the longest), then the longest measured ones, so
    the last to finish ends soonest. The same tests run either way."""
    return sorted(scripts, key=lambda script: -seconds.get(script, math.inf))


def keys_of(
    root: Path, scripts: Iterable[str], args: Callable[[Path, str], Sequence[str]]
) -> dict[str, str]:
    """Each test's key in the tree at ``root``, read once for them all."""
    tree = Tree(root)
    return {script: tree.key(script, args(root, script)) for script in scripts}


#: What Godot prints when a script error stops a function: a SceneTree test whose
#: ``_run`` stops there never reaches its quit(), so it hangs until killed.
SCRIPT_ERROR = "SCRIPT ERROR:"
#: What Godot prints when it crashed (a segfault in the engine or an extension).
#: The same files crash the same way again, so it is never tried twice.
CRASHED = "handle_crash: Program crashed"
_SIGNAL = re.compile(r"Program crashed with signal (\d+)")


def stopped_by_error(output: str) -> bool:
    """A script error or a crash stopped the run: running it again hangs again."""
    return SCRIPT_ERROR in output or CRASHED in output


def timeout_text(
    seconds: int, output: str = "", tries: int = 2, stalled: float = 0
) -> str:
    """What a test that never finished says, in place of its output; ``output`` is
    what it printed before it was stopped, ``stalled`` the seconds it printed
    nothing new after a script error when that stopped it early."""
    times = "twice" if tries > 1 else "once"
    if CRASHED in output:
        signal = _SIGNAL.search(output)
        how = f" with signal {signal.group(1)}" if signal else ""
        said = (
            f"crashed: Godot itself stopped{how} and never quit, so it was stopped "
            "too. The backtrace below names the script line it was running; fix "
            "that (often a call into an extension or a null object), then check "
            "again."
        )
    elif stalled:
        said = (
            "was stopped: a script error stopped it before it called quit(), and "
            f"it printed nothing new for {stalled:g} s after. Fix the error (the "
            "test's own code or the game's), and make the test quit on every path."
        )
    elif SCRIPT_ERROR in output:
        said = (
            f"timed out after {seconds} s: a script error stopped it before it "
            "called quit(). Fix the error (the test's own code or the game's), and "
            "make the test quit on every path."
        )
    else:
        said = (
            f"timed out after {seconds} s, {times}: it never called quit(), or it "
            "needs longer than that here. End it with quit(), or raise "
            "[checks] scene_test_seconds in joinery.toml."
        )
    tail = output.strip()[-_FAIL_TAIL:]
    return f"{said}\nIts last output:\n{tail}" if tail else said


def unfinished_text(budget: float, ran_for: float) -> str:
    """What a test the check ran out of time for says: stopped part way, or
    never started."""
    if ran_for > 0:
        return (
            f"was still running after {ran_for:.0f} s when the check's time "
            f"({budget:g} s) ran out, so it was stopped without a result"
        )
    return f"did not start: the check's time ({budget:g} s) ran out first"


async def _run_all(
    root: Path,
    scripts: Iterable[str],
    run: Runner,
    passed: Callable[[Result], bool],
    seconds: int,
    done: Callable[[int, int], None] | None = None,
    started: Callable[[str], None] | None = None,
    finished: Callable[[str, Outcome], None] | None = None,
    deadline: float | None = None,
    budget: float = 0,
) -> dict[str, Outcome]:
    """Run each test; one that times out runs once more before it counts (unless a
    script error stopped it: that hangs again), and a time-out is that test's
    result alone: the others still count.

    ``deadline`` (``time.monotonic()``) ends the whole run: a test still running
    then is stopped, and one not started yet is not started; both come back
    ``unfinished``, never as a failure. ``budget`` is the check's time, said."""
    gate = asyncio.Semaphore(PARALLEL)
    names = list(scripts)
    count = [0]

    def left() -> float:
        return float("inf") if deadline is None else deadline - time.monotonic()

    def cut(ran_for: float) -> Outcome:
        return Outcome(False, unfinished_text(budget, ran_for), unfinished=True)

    async def one(script: str) -> tuple[str, Outcome]:
        pair = await judged(script)
        count[0] += 1
        if done is not None:
            done(count[0], len(names))
        if finished is not None:
            finished(*pair)
        return pair

    async def judged(script: str) -> tuple[str, Outcome]:
        printed = ""
        tries = 0
        stalled = 0.0
        duration = 0.0
        while tries < 2:
            if tries and left() < MIN_LEFT:
                break  # no time for a second try: the first time-out stands
            tries += 1
            began = time.monotonic()
            try:
                async with gate:
                    if left() < MIN_LEFT:
                        return script, cut(0)
                    if started is not None:
                        started(script)
                    # Only the run itself counts, not the wait for a worker.
                    began = time.monotonic()
                    running = asyncio.ensure_future(run(root, script))
                    try:
                        finished_in, _ = await asyncio.wait(
                            {running},
                            timeout=None if deadline is None else max(left(), 0),
                        )
                    except BaseException:
                        running.cancel()
                        await asyncio.gather(running, return_exceptions=True)
                        raise
                    if running not in finished_in:
                        # Cancelling the run kills its worker (run_offline).
                        running.cancel()
                        await asyncio.gather(running, return_exceptions=True)
                        return script, cut(time.monotonic() - began)
                    got = running.result()
                    duration += time.monotonic() - began
            except TimeoutError as stopped:
                duration += time.monotonic() - began
                printed = str(getattr(stopped, "output", "") or "")
                if isinstance(stopped, WorkerStalled):
                    stalled = stopped.idle
                if stopped_by_error(printed):
                    break
                continue
            return script, Outcome(
                passed(got), got.output[-_FAIL_TAIL:].strip(), duration=duration
            )
        text = timeout_text(seconds, printed, tries, stalled)
        return script, Outcome(
            False,
            text,
            timed_out=True,
            stalled=stopped_by_error(printed),
            seconds=seconds,
            duration=duration,
        )

    tasks = [asyncio.ensure_future(one(s)) for s in names]
    try:
        pairs = await asyncio.gather(*tasks)
    except BaseException:
        # One test's error ends the rest: none keeps a worker running unwatched.
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        raise
    return dict(pairs)


class _Baseline:
    """The project as it was, made ready for a judgement's failing tests.

    A copy of the project is made and imported as soon as a test fails whose
    result before the change isn't known, beside the change's tests that still
    run, so its own runs start the moment those are done rather than after a
    copy and an import of their own. One that turns out not to be needed (the
    check's time ran out) is removed unused; its errors then never surface,
    as they never did when it was made only once needed."""

    def __init__(
        self,
        original: Path | None,
        keys: Mapping[str, str],
        cache: Cache,
        args: Callable[[Path, str], Sequence[str]],
        seconds: int,
        make: Callable[[], Awaitable[Path | None]] | None,
        prepare: Importer | None,
        deadline: float | None,
    ) -> None:
        self.original = original
        self.now = keys
        self.cache = cache
        self.args = args
        self.seconds = seconds
        self.make = make
        self.prepare = prepare
        self.deadline = deadline
        self._tree: Tree | None = None
        self._then: dict[str, str] = {}
        self._reading = asyncio.Lock()
        self._ready: asyncio.Task[Path | None] | None = None
        self._looks: set[asyncio.Task[None]] = set()

    def time_left(self) -> bool:
        return self.deadline is None or self.deadline - time.monotonic() >= MIN_LEFT

    async def keys(self, scripts: Sequence[str]) -> dict[str, str]:
        """Each test's key in the project as it was (one tree, read once)."""
        assert self.original is not None
        original = self.original
        async with self._reading:
            wanted = [s for s in scripts if s not in self._then]
            if wanted:

                def read() -> dict[str, str]:
                    if self._tree is None:
                        self._tree = Tree(original)
                    tree = self._tree
                    return {s: tree.key(s, self.args(original, s)) for s in wanted}

                self._then.update(await asyncio.to_thread(read))
        return {s: self._then[s] for s in scripts}

    def failed(self, script: str) -> None:
        """A test failed in the change: start the copy now if it will be needed."""
        if (
            self._ready is not None
            or self.original is None
            or self.make is None
            or not (self.original / script).is_file()
        ):
            return
        look = asyncio.ensure_future(self._look(script))
        self._looks.add(look)
        look.add_done_callback(self._looks.discard)

    async def _look(self, script: str) -> None:
        then = (await self.keys([script]))[script]
        known = self.cache.get(then, self.seconds) is not None
        if then == self.now.get(script) or known:
            return  # its "before" is known without a copy
        if self._ready is None and self.time_left():
            self._ready = asyncio.ensure_future(self._made())

    async def _made(self) -> Path | None:
        assert self.make is not None
        copy = await self.make()
        if copy is None:
            return None
        try:
            if self.prepare is not None:
                await self.prepare(copy)
        except BaseException:
            await asyncio.to_thread(shutil.rmtree, copy, ignore_errors=True)
            raise
        return copy

    async def copy(self) -> Path | None:
        """The copy, made now when no failure started it earlier."""
        for look in list(self._looks):
            with contextlib.suppress(Exception):
                await look
        if self._ready is None:
            self._ready = asyncio.ensure_future(self._made())
        return await self._ready

    async def close(self) -> None:
        """Remove the copy, and stop one still being made."""
        for look in list(self._looks):
            look.cancel()
        await asyncio.gather(*self._looks, return_exceptions=True)
        ready, self._ready = self._ready, None
        if ready is None:
            return
        if not ready.done():
            ready.cancel()
        got = (await asyncio.gather(ready, return_exceptions=True))[0]
        if isinstance(got, Path):
            await asyncio.to_thread(shutil.rmtree, got, ignore_errors=True)


async def judge(
    *,
    project: Path | None,
    stage: Path,
    original: Path | None,
    scripts: Sequence[str],
    args: Callable[[Path, str], Sequence[str]],
    run: Runner,
    passed: Callable[[Result], bool],
    baseline: Callable[[], Awaitable[Path | None]] | None = None,
    prepare: Importer | None = None,
    seconds: int = 120,
    done: Callable[[int, int], None] | None = None,
    started: Callable[[str], None] | None = None,
    finished: Callable[[str, Outcome], None] | None = None,
    deadline: float | None = None,
    budget: float = 0,
) -> Verdict:
    """Run ``scripts`` on ``stage`` and judge each failure against ``original``.

    ``args`` gives a test's arguments in a tree (part of its key); ``run`` runs one
    test; ``passed`` reads its result. ``baseline`` makes a runnable copy of the
    project as it was (None when it can't) and ``prepare`` imports it, only when
    a failing test has no cached result from before the change. ``seconds`` is
    each run's time limit, said in a time-out's result. ``started`` and
    ``finished`` hear of each test of the change as it starts and ends (one whose
    result was cached ends at once, one the check's time cut short or never
    started ends ``unfinished``); the runs of the project as it was are not told.
    ``deadline`` (``time.monotonic()``) bounds the whole judgement, ``budget``
    seconds long: tests it cuts short are ``unfinished``, not cached and not
    judged, and the baseline is run only with time left. The tests that run start
    longest first (``longest_first``): the same runs, done sooner side by side.
    """
    # Reading and hashing the tree takes seconds in a large game: not on the
    # event loop, which streams the rest of the turn meanwhile.
    cache, keys = await asyncio.to_thread(
        lambda: (Cache(project), keys_of(stage, scripts, args))
    )
    verdict = Verdict()
    results: dict[str, Outcome] = {}
    early = _Baseline(original, keys, cache, args, seconds, baseline, prepare, deadline)
    try:
        for script, key in keys.items():
            hit = cache.get(key, seconds)
            if hit is not None:
                results[script] = hit
                verdict.cached.append(script)
                if finished is not None:
                    finished(script, hit)
                if not hit.passed:
                    early.failed(script)

        def heard(script: str, outcome: Outcome) -> None:
            if finished is not None:
                finished(script, outcome)
            if not outcome.passed and not outcome.unfinished:
                early.failed(script)

        fresh = [s for s in scripts if s not in results]
        timings = cache.last_seconds(scripts)
        if fresh:
            for script, outcome in (
                await _run_all(
                    stage,
                    longest_first(fresh, timings),
                    run,
                    passed,
                    seconds,
                    done,
                    started=started,
                    finished=heard,
                    deadline=deadline,
                    budget=budget,
                )
            ).items():
                results[script] = outcome
                if outcome.unfinished:
                    verdict.unfinished[script] = outcome.output
                    continue
                cache.put(keys[script], outcome, script)
                verdict.ran.append(script)
        verdict.durations = {
            script: outcome.duration
            for script, outcome in results.items()
            if outcome.duration > 0
        }
        failing = [
            s for s in scripts if not results[s].passed and not results[s].unfinished
        ]
        before: dict[str, Outcome] = {}
        if failing and original is not None:
            # A test new with this change has no "before".
            old = [script for script in failing if (original / script).is_file()]
            then = await early.keys(old)
            unknown: dict[str, str] = {}
            for script in old:
                key = then[script]
                hit = (
                    results[script] if key == keys[script] else cache.get(key, seconds)
                )
                if hit is not None:
                    before[script] = hit
                else:
                    unknown[script] = key
            if unknown and baseline is not None and early.time_left():
                copy = await early.copy()
                if copy is not None:
                    ran = await _run_all(
                        copy,
                        longest_first(unknown, timings),
                        run,
                        passed,
                        seconds,
                        done,
                        deadline=deadline,
                        budget=budget,
                    )
                    for script, outcome in ran.items():
                        if outcome.unfinished:
                            continue  # no "before": judged as the change's
                        before[script] = outcome
                        cache.put(unknown[script], outcome, script)
    finally:
        await early.close()
    await asyncio.to_thread(cache.save)
    for script in failing:
        if results[script].timed_out:
            verdict.timed_out.append(script)
        if script in before and not before[script].passed:
            verdict.already.append(script)
        else:
            verdict.broken[script] = results[script].output
    return verdict


def recorded_seconds(
    project: Path | None,
    stage: Path,
    scripts: Sequence[str],
    args: Callable[[Path, str], Sequence[str]],
    tree: Tree | None = None,
) -> dict[str, float]:
    """Last measured run time of each test, by project path, from the cache.

    A test whose files changed has a new key and so no timing yet: it is left
    out of the result and the caller gives it a modest allowance instead.
    ``tree`` is the stage's, when the caller has read it already.
    """
    if project is None:
        return {}
    cache = Cache(project)
    tree = tree if tree is not None and tree.root == stage else Tree(stage)
    return {
        script: seconds
        for script in scripts
        if (seconds := cache.duration(tree.key(script, args(stage, script)))) > 0
    }


def slow_note(
    durations: dict[str, float], limit: int, fraction: float | None = None
) -> str:
    """The note naming the slowest runs ("" when none is slow), as seconds of
    the test's own time limit: enough for a project to fix the test."""
    if not durations:
        return ""
    if fraction is None:
        fraction = SLOW_FRACTION
    slow = [
        (script, seconds)
        for script, seconds in durations.items()
        if seconds >= limit * fraction
    ]
    slow.sort(key=lambda pair: -pair[1])
    if not slow:
        return ""
    names = "; ".join(
        f"res://{script} took {seconds:g} s of the {limit} s limit"
        for script, seconds in slow[:SLOW_SHOWN]
    )
    more = f" and {len(slow) - SLOW_SHOWN} more" if len(slow) > SLOW_SHOWN else ""
    return (
        f"Slow SceneTree tests: {names}{more}. These use the check's time; make "
        "them quit sooner (or raise [checks] scene_test_seconds if they really "
        "need it)."
    )


def already_note(scripts: Sequence[str]) -> str:
    """The note for tests that failed before the change too."""
    names = ", ".join("res://" + s for s in scripts[:5])
    more = f" and {len(scripts) - 5} more" if len(scripts) > 5 else ""
    return f"Already failing before this change, so not held for it: {names}{more}."
