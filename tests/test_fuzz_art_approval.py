"""Property fuzz of the look's approval (joinery.art_approval) by content hash.

An approval of one version's bytes never approves other bytes: a line ending, a BOM,
trailing whitespace or one section changed is a new look to approve, on disk and in
a change's stage (``submission.approved_in``). A copy is kept of exactly the bytes
approved. Only the user approves: an agent's shell is refused by the hook, however
it spells the command, and by the command itself.
"""

from __future__ import annotations

import hashlib
import json
import shlex
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import pytest
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

from joinery import art_approval, cli, submission
from joinery.policy import Severity, user_only_violation
from joinery.transactions import FileTransaction

FUZZ = settings(
    max_examples=60,
    database=None,
    deadline=None,
    suppress_health_check=[HealthCheck.too_slow],
)

SECTION = st.sampled_from(
    ["# Look", "## Palette", "## Shapes", "## Light", "## Sound", "| Grass | #6E9F3A |"]
)
LINE = SECTION | st.text(
    alphabet=st.characters(codec="utf-8", exclude_categories=["Cs", "Cc"]),
    max_size=30,
).filter(lambda s: "{{" not in s)


@st.composite
def bible(draw: st.DrawFn) -> bytes:
    lines = draw(st.lists(LINE, min_size=1, max_size=12))
    ending = draw(st.sampled_from(["\n", "\r\n", "\r"]))
    text = ending.join(lines) + draw(st.sampled_from(["", ending, ending * 2]))
    data = text.encode()
    return b"\xef\xbb\xbf" + data if draw(st.booleans()) else data


@st.composite
def mutation(draw: st.DrawFn, data: bytes) -> bytes:
    """Other bytes that read almost the same."""
    how = draw(
        st.sampled_from(["crlf", "lf", "bom", "unbom", "space", "newline", "line"])
    )
    changed = {
        "crlf": data.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n"),
        "lf": data.replace(b"\r\n", b"\n"),
        "bom": b"\xef\xbb\xbf" + data,
        "unbom": data.removeprefix(b"\xef\xbb\xbf"),
        "space": data.replace(b"\n", b" \n", 1) if b"\n" in data else data + b" ",
        "newline": data + b"\n",
        "line": data + b"## Added\n",
    }[how]
    return changed if changed != data else data + b"\t"


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


@contextmanager
def project(data: bytes) -> Iterator[Path]:
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        (root / "project.godot").write_text("config_version=5\n")
        (root / "art").mkdir()
        (root / "art/bible.md").write_bytes(data)
        (root / "joinery.lock").write_text("version = 1\n")
        yield root


def stage_with(root: Path, data: bytes) -> FileTransaction:
    tx = FileTransaction(root)
    tx.begin("Edit the look")
    (tx.stage / "art/bible.md").write_bytes(data)
    tx.review()
    return tx


@FUZZ
@given(st.data())
def test_an_approval_never_approves_other_bytes(data: st.DataObject) -> None:
    first = data.draw(bible())
    other = data.draw(mutation(first))
    assert other != first
    with project(first) as root:
        art_approval.approve(root, "Ada", sha(first), allow_open=True)
        assert art_approval.approved(root)
        copy = root / art_approval.COPIES / f"{sha(first)}.md"
        assert copy.read_bytes() == first  # the copy is exactly what was approved
        assert not art_approval.approved_bytes(root, sha(other))
        # A change whose stage carries the other bytes is not approved by it.
        tx = stage_with(root, other)
        assert not submission.approved_in(root, tx.stage)
        # Approving "the version shown" by the wrong hash records nothing.
        record = (root / art_approval.RECORD).read_bytes()
        with pytest.raises(ValueError):
            art_approval.approve(root, "Ada", sha(other + b"x"), allow_open=True)
        assert (root / art_approval.RECORD).read_bytes() == record
        # The change's own bytes, approved as shown, approve those and only those.
        art_approval.approve(root, "Ada", sha(other), allow_open=True)
        assert submission.approved_in(root, tx.stage)
        assert art_approval.approved(root)  # the file on disk keeps its approval
        tx.reject()
        # The file on disk edited to yet other bytes needs approving again.
        third = data.draw(mutation(other))
        if third not in {first, other}:
            (root / "art/bible.md").write_bytes(third)
            assert not art_approval.approved(root)
            assert art_approval.status(root)["state"] == "needs_approval"


@FUZZ
@given(bible(), st.sampled_from(["", "wrong"]))
def test_an_edit_on_disk_lapses_the_approval(first: bytes, how: str) -> None:
    with project(first) as root:
        art_approval.approve(root, "Ada", allow_open=True)
        (root / "art/bible.md").write_bytes(first + b" ")
        assert not art_approval.approved(root)
        assert not submission.approved_in(root, root)


# ---- only the user approves ------------------------------------------------------

PROGRAM = st.sampled_from(
    ["joinery", "uv run joinery", "uv run --frozen joinery", "python -m joinery"]
    + ["python3 -m joinery.cli", ".venv/bin/joinery", "python joinery/cli.py"]
    + ["'joinery'", '"joi"nery', "jo\\inery", "/usr/local/bin/joinery"]
)
FLAG = st.sampled_from(["--approve", "--appr", "--approve=Ada", "--ap=Ada"])


@st.composite
def approve_line(draw: st.DrawFn) -> str:
    project = draw(st.sampled_from(["--project .", "--project 'my game'", ""]))
    flag = draw(FLAG)
    name = (
        "" if "=" in flag else " " + shlex.quote(draw(st.sampled_from(["Ada", "a b"])))
    )
    core = f"{draw(PROGRAM)} bible {project} {flag}{name}"
    wrap = draw(
        st.sampled_from(
            [
                "{c}",
                "FOO=1 {c}",
                "sudo {c}",
                "env A=1 {c}",
                "cd x && {c}",
                "echo hi; {c}",
            ]
            + ["bash -lc {q}", "sh -c {q}", "( {c} )", "echo $({c})", "timeout 9 {c}"]
            + ["bash <<'EOF'\n{c}\nEOF", "bash <<< {q}", "true | {c}", "nohup {c} &"]
        )
    )
    return wrap.format(c=core, q=shlex.quote(core))


@settings(max_examples=500, database=None, deadline=None)
@given(approve_line())
def test_an_agents_shell_never_approves_the_look(command: str) -> None:
    verdict = user_only_violation(command)
    assert verdict is not None and verdict.severity is Severity.DENY, command


AGENT_ENV = ["JOINERY_AGENT_ROLE", "JOINERY_STAGE", "CLAUDECODE"]


@pytest.mark.parametrize("name", AGENT_ENV)
def test_the_command_itself_refuses_an_agent(
    name: str,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    (tmp_path / "art").mkdir()
    (tmp_path / "art/bible.md").write_text("# Look\n")
    monkeypatch.setenv(name, "1")
    from joinery.agents import running_agent

    if not running_agent():
        pytest.skip(f"{name} is not an agent's signal here")
    code = cli.main(["bible", "--project", str(tmp_path), "--appr", "Ada"])
    assert code == 1 and "error" in json.loads(capsys.readouterr().out)
    assert not (tmp_path / art_approval.RECORD).exists()
    assert art_approval.approve_at_creation(tmp_path) is False
    assert not (tmp_path / art_approval.RECORD).exists()
