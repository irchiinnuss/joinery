"""Property fuzz of the user's record of where files came from (joinery.origin_record).

File names, notes and the recorder's name may hold any text a person types: spaces,
quotes, glob characters, accents, emoji. Whatever they hold, ``joinery.lock`` reads
back after a record with exactly what was recorded, and a record that is refused
leaves the lock byte for byte as it was. Only files without a recorded origin, in
the project, are ever recorded: a path outside it, a pattern, a link or a name it
wasn't shown is refused.
"""

from __future__ import annotations

import tempfile
import tomllib
import unicodedata
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import pytest
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

from joinery import origin_record
from joinery.lockfile import NOT_ASSETS, read_assets, toml_value
from joinery.policy import Severity, user_only_violation

FUZZ = settings(
    max_examples=60,
    database=None,
    deadline=None,
    suppress_health_check=[HealthCheck.too_slow],
)
#: What a person may type: anything but a broken character (a lone surrogate).
TYPED = st.characters(codec="utf-8", exclude_categories=["Cs"])
NAME = st.text(
    alphabet=st.characters(codec="utf-8", exclude_categories=["Cs", "Cc", "Cn"])
    | st.sampled_from(list(" '\"*?[]{}#=$`~!&;|<>😀🎵é")),
    min_size=1,
    max_size=20,
).filter(
    lambda s: (
        "/" not in s
        and s not in {".", ".."}
        and s not in NOT_ASSETS
        and not s.endswith(".import")
        and len(s.encode()) < 200
    )
)


def _key(name: str) -> str:
    """What the file system treats as the same name (APFS folds case and form)."""
    return unicodedata.normalize("NFC", name).casefold()


@st.composite
def files(draw: st.DrawFn) -> list[str]:
    names = draw(st.lists(NAME, min_size=1, max_size=6, unique_by=_key))
    folders = draw(
        st.lists(
            st.sampled_from(["art", "audio", "art/ref", "art/a b"]),
            min_size=len(names),
            max_size=len(names),
        )
    )
    return [f"{folder}/{name}" for folder, name in zip(folders, names, strict=True)]


@contextmanager
def project(paths: list[str]) -> Iterator[Path]:
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        (root / "project.godot").write_text("config_version=5\n")
        (root / "joinery.lock").write_text("version = 1\n")
        for rel in paths:
            (root / rel).parent.mkdir(parents=True, exist_ok=True)
            (root / rel).write_bytes(rel.encode())
        yield root


@FUZZ
@given(
    files(),
    st.text(TYPED, max_size=400),
    st.text(TYPED, min_size=1, max_size=40),
    st.booleans(),
)
def test_a_record_reads_back_exactly(
    paths: list[str], note: str, by: str, reference: bool
) -> None:
    with project(paths) as root:
        shown = origin_record.listing(root)
        listed = [row["path"] for row in shown["files"]]
        assert sorted(listed) == sorted(paths)
        lock = (root / "joinery.lock").read_bytes()
        if not by.strip():
            with pytest.raises(ValueError):
                origin_record.record(
                    root, listed, by, note=note, expected=shown["sha256"]
                )
            assert (root / "joinery.lock").read_bytes() == lock
            return
        done = origin_record.record(
            root, listed, by, note=note, reference=reference, expected=shown["sha256"]
        )
        assert done["recorded"] == len(paths) and done["left"] == 0
        entries = {e.path: e for e in read_assets(root)}
        assert set(entries) == set(paths)
        for rel in paths:
            entry = entries[rel]
            assert entry.origin == "human-import"
            assert entry.imported_by == by.strip()
            assert entry.note == " ".join(note.split())[: origin_record.MAX_NOTE]
            want = (
                origin_record.REFERENCE_LICENCE
                if reference
                else origin_record.OWN_LICENCE
            )
            assert entry.licence == want
        assert origin_record.unrecorded(root) == []


@FUZZ
@given(files(), st.data())
def test_a_path_it_was_not_shown_is_refused_and_nothing_changes(
    paths: list[str], data: st.DataObject
) -> None:
    with project(paths) as root, tempfile.TemporaryDirectory() as away:
        outside = Path(away)
        (outside / "secret.png").write_bytes(b"not the project's")
        (root / "art").mkdir(exist_ok=True)
        (root / "art/link.png").symlink_to(outside / "secret.png")
        stray = data.draw(
            st.sampled_from(
                [
                    "../secret.png",
                    str(outside / "secret.png"),
                    "art/../joinery.lock",
                    "./" + paths[0],
                    "art/*",
                    "art/**/*",
                    paths[0] + "/../" + paths[0].split("/")[-1],
                    "art/link.png",
                    paths[0].upper() if paths[0].upper() != paths[0] else "art/none",
                    "joinery.lock",
                    "project.godot",
                ]
            )
        )
        lock = (root / "joinery.lock").read_bytes()
        with pytest.raises(ValueError):
            origin_record.record(root, [paths[0], stray], "Ada")
        assert (root / "joinery.lock").read_bytes() == lock
        assert not any(e.path == stray for e in read_assets(root))


@FUZZ
@given(files())
def test_an_agent_never_records(paths: list[str]) -> None:
    with project(paths) as root:
        lock = (root / "joinery.lock").read_bytes()
        with pytest.raises(ValueError):
            origin_record.record(root, paths, "Ada", by_agent="claude")
        assert (root / "joinery.lock").read_bytes() == lock


@settings(max_examples=2000, database=None, deadline=None)
@given(st.text(TYPED, max_size=60))
def test_any_typed_text_reads_back_from_the_lock(text: str) -> None:
    assert tomllib.loads(f"k = {toml_value(text)}\n")["k"] == text


@pytest.mark.parametrize("broken", [chr(0xD83D), f"a{chr(0xDC80)}b", chr(0xDFFF)])
def test_a_broken_character_is_refused_before_writing(broken: str) -> None:
    with pytest.raises(ValueError):
        toml_value(broken)


@settings(max_examples=300, database=None, deadline=None)
@given(
    st.sampled_from(["joinery", "uv run joinery", "python -m joinery", "'joinery'"]),
    st.sampled_from(["", "--project . ", "--project 'a b' "]),
    st.sampled_from(["{c}", "bash -lc {q}", "echo $({c})", "x && {c}", "FOO=1 {c}"]),
)
def test_an_agents_shell_never_records(
    program: str, project_arg: str, wrap: str
) -> None:
    import shlex

    core = f"{program} {project_arg}origin record art/a.png --by Ada"
    command = wrap.format(c=core, q=shlex.quote(core))
    verdict = user_only_violation(command)
    assert verdict is not None and verdict.severity is Severity.DENY
