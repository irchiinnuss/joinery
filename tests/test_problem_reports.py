"""Agents report a broken task or environment; a headless run shows its limit and
prints what was reported; the reviewer is told its time box."""

from __future__ import annotations

from pathlib import Path

import pytest

from bridge.instructions import REVIEWER_PROMPT, time_budget_note
from joinery import headless, problem_reports
from joinery.roles import offered_tools, registry_allowed


def test_reports_are_grouped_and_read_since_a_time(tmp_path: Path) -> None:
    problem_reports.record(tmp_path, "Tool  returns nothing", "find_recipe", "worker")
    problem_reports.record(tmp_path, "tool returns nothing", "FIND_RECIPE", "lead")
    problem_reports.record(tmp_path, "art/door.blend is missing")
    found = problem_reports.problems(tmp_path)
    assert [(p.what, p.count) for p in found] == [
        ("Tool returns nothing", 2),
        ("art/door.blend is missing", 1),
    ]
    assert problem_reports.problems(tmp_path, since=found[-1].last + 1) == []
    assert "×2" in problem_reports.line(found[0])
    folder = tmp_path / problem_reports.FOLDER
    assert (folder / ".gitignore").read_text() == "*\n"
    assert (folder / ".gdignore").exists()


def test_a_bad_line_is_skipped_and_an_empty_report_refused(tmp_path: Path) -> None:
    problem_reports.record(tmp_path, "x")
    with (tmp_path / problem_reports.PROBLEMS).open("a") as handle:
        handle.write("not json\n")
    assert len(problem_reports.problems(tmp_path)) == 1
    with pytest.raises(ValueError):
        problem_reports.record(tmp_path, "   ")


@pytest.mark.parametrize("role", ["lead", "worker", "reviewer", "debugger"])
def test_every_role_may_report_a_problem(role: str) -> None:
    assert registry_allowed(role, "report_problem")
    assert "report_problem" in offered_tools(role)


def test_a_headless_limit_reaches_the_agent() -> None:
    pin = headless.Pin("claude")
    assert "time_budget_s" not in headless.prompt_message("Door", pin)
    message = headless.prompt_message("Door", pin, time_budget=600.5)
    assert message["time_budget_s"] == 600
    assert "600 s" in time_budget_note(message["time_budget_s"])
    assert time_budget_note(0) == "" and time_budget_note("x") == ""


def test_the_finish_prints_what_the_run_reported(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    path = tmp_path / problem_reports.PROBLEMS
    path.parent.mkdir(parents=True)
    path.write_text('{"what": "old", "at": 1.0}\n')
    outcome = headless.Outcome(started=2.0)
    problem_reports.record(tmp_path, "The level scene is empty", "scenes/level.tscn")
    headless.finish(outcome, tmp_path, as_json=False)
    err = capsys.readouterr().err
    assert "The level scene is empty" in err and "old" not in err
    assert [p["what"] for p in outcome.problems] == ["The level scene is empty"]


def test_the_reviewer_is_told_its_time() -> None:
    parts = REVIEWER_PROMPT.fill(
        request="r",
        summary="s",
        round=1,
        previous="",
        seconds=45,
        stage="/tmp/stage",
        changes="",
        checks="",
        diff="",
        bible="",
        brief="",
    )
    assert "45 s" in parts["text"] and "45 s" not in parts["rules"]
