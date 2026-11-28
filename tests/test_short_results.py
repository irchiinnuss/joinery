"""Short forms of check reports, tool operations, blockouts and the game's setup."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from joinery import compact, short_results


def texel(n: int) -> dict[str, Any]:
    return {
        "check": "art_bible",
        "message": f"Look check failed: game/hall.tscn: art/t{n}_albedo.png texel "
        "density 32 px/m, the look asks for 64 ± 20%",
        "paths": ["game/hall.tscn"],
        "items": [
            {
                "rule": "art_bible.texel_density",
                "file": "game/hall.tscn",
                "node": f"art/t{n}_albedo.png",
                "measured": "32 px/m",
                "expected": "64 ± 20%",
                "fix": "Rescale the UVs or the texture to the look's texel density.",
            }
        ],
    }


def precheck() -> dict[str, Any]:
    trace = "\n".join(f"  [{n}] _run (res://tests/play.gd:{n})" for n in range(30))
    return {
        "status": "problems",
        "changes": [
            {"path": f"art/props/p{n}.glb{suffix}", "change": "created"}
            for n in range(150)
            for suffix in ("", ".import")
        ],
        "problems": [
            *(texel(n) for n in range(9)),
            {
                "check": "tests",
                "message": "The test res://tests/core_test.gd failed: FAIL: menu\n"
                + trace,
                "paths": ["tests/core_test.gd"],
                "items": [{"rule": "tests.failed", "file": "", "fix": "Fix it."}],
            },
        ],
        "ran": ["references", "provenance", "art bible"],
        "attempts_left": 3,
    }


def test_a_check_report_counts_its_files_and_folds_alike_problems() -> None:
    short, cuts = short_results.shorten(precheck())
    assert short["changes"]["counts"] == {"created": 300}
    assert short["changes"]["first"][:2] == ["art/props/p0.glb", "art/props/p1.glb"]
    problems = short["problems"]
    assert len(problems) == 2
    first = problems[0]
    assert first["alike"] == 8
    assert first["alike_at"] == ["problems/1", "…", "problems/8"]
    assert first["items"][0]["fix"].startswith("Rescale the UVs")
    assert problems[1]["message"].endswith("(+30 lines)")
    assert short["attempts_left"] == 3 and short["status"] == "problems"
    assert any("alike folded" in cut for cut in cuts)
    assert compact.size(short) < compact.size(precheck()) / 5


def test_a_clean_small_report_is_left_alone() -> None:
    report = {"status": "passed", "changes": [{"path": "a.gd", "change": "modified"}]}
    report["problems"] = []
    assert short_results.shorten(report) == (report, [])


def painted_map() -> dict[str, Any]:
    inner = {
        "source": "art/maps/tin.kra",
        "outputs": ["art/maps/tin.kra", "art/maps/tin.png"],
        "recipe": "recipes/b.toml",
        "status": "staged",
        "requires_review": True,
    }
    meshes = [{"mesh": "Tin", "vertices": 336, "morph_targets": 0, "target_names": []}]
    return {
        "source": "art/sources/tin.blend",
        "outputs": ["art/sources/tin.blend", "art/props/tin.glb", "art/t/tin.png"],
        "recipe": "recipes/a.toml",
        "status": "staged",
        "requires_review": True,
        "models": {"art/props/tin.glb": meshes},
        "painting": inner,
        "added": {**inner, "outputs": ["art/sources/tin.blend"], "models": {}},
    }


def test_an_operation_keeps_its_files_not_its_steps_records() -> None:
    short, cuts = short_results.shorten(painted_map())
    assert "painting" not in short and "added" not in short
    assert short["also_made"] == ["art/maps/tin.kra", "art/maps/tin.png"]
    assert short["models"] == {"art/props/tin.glb": ["Tin: 336 vertices"]}
    assert short["recipe"] == "recipes/a.toml" and short["status"] == "staged"
    assert cuts


def test_a_tool_result_is_shortened_inside_its_text() -> None:
    result = {
        "content": [{"type": "text", "text": json.dumps(painted_map())}],
        "structuredContent": painted_map(),
        "isError": False,
    }
    short, cuts = short_results.shorten(result)
    text = json.loads(short["content"][0]["text"])
    assert "painting" not in text and "painting" not in short["structuredContent"]
    assert cuts


def test_a_blockout_lists_only_the_goals_not_reached() -> None:
    targets = [
        {"id": f"Goal{n}", "kind": "pickup", "reached": n < 6, "closest": 0.8}
        for n in range(13)
    ]
    fact = "Walkable: spawn reaches 6 of 13 goals"
    result = {
        "status": "staged",
        "walk": {"fact": fact, "targets": targets},
        "facts": [fact],
    }
    short, _ = short_results.shorten(result)
    assert short["walk"]["reached"] == 6
    assert [t["id"] for t in short["walk"]["targets"]] == [
        f"Goal{n}" for n in range(6, 13)
    ]
    assert "facts" not in short


def test_the_setup_counts_each_units_files() -> None:
    setup = {
        "game": {
            "blueprint": "first-person-3d",
            "units": {"_core": {"kind": "core", "files": ["a.gd", "b.gd"]}},
        }
    }
    short, _ = short_results.shorten(setup)
    assert short["game"]["units"]["_core"] == {"kind": "core", "files": 2}


def test_compact_keeps_the_full_report_for_details(tmp_path: Path) -> None:
    sent = compact.compact(tmp_path, "precheck", precheck())
    ref = sent["details"]["ref"]
    part = compact.details(tmp_path, ref, "problems/5/items/0/node")
    assert "art/t5_albedo.png" in part["lines"]
    # Even a result under the budget gets its short form, and a reference.
    small = compact.compact(tmp_path, "call", painted_map())
    assert "painting" not in small and small["details"]["ref"]


# --- The per-turn tool-result budget ----------------------------------------------------


def test_budget_defaults_and_reads_the_project_setting(tmp_path: Path) -> None:
    assert short_results.budget(tmp_path) == short_results.TOOL_RESULT_CHARS
    (tmp_path / "joinery.toml").write_text('[agents]\ntool_result_chars = 1234\n')
    assert short_results.budget(tmp_path) == 1234
    # 0 is the opt-out: no summary and no reference, the result goes through whole.
    (tmp_path / "joinery.toml").write_text("[agents]\ntool_result_chars = 0\n")
    assert short_results.budget(tmp_path) == 0
    for bad in ('"3000"', "true", "-1", "1.5"):
        (tmp_path / "joinery.toml").write_text(
            f"[agents]\ntool_result_chars = {bad}\n"
        )
        assert short_results.budget(tmp_path) == short_results.TOOL_RESULT_CHARS
    (tmp_path / "joinery.toml").write_text('[game]\nname = "x"\n')
    assert short_results.budget(tmp_path) == short_results.TOOL_RESULT_CHARS
    (tmp_path / "joinery.toml").write_text("[agents\nbroken")
    assert short_results.budget(tmp_path) == short_results.TOOL_RESULT_CHARS


def test_a_configured_budget_bounds_the_result_and_says_how_to_fetch_the_rest(
    tmp_path: Path,
) -> None:
    (tmp_path / "joinery.toml").write_text('[agents]\ntool_result_chars = 2000\n')
    big = {"content": [{"type": "text", "text": "\n".join(["line of output"] * 2000)}]}
    sent = compact.compact(
        tmp_path, "call", big, budget=short_results.budget(tmp_path)
    )
    assert compact.size(sent) <= 2000 + 600
    assert sent["details"]["full_characters"] > 2000
    assert "details(ref=" in sent["details"]["how"]
    ref = sent["details"]["ref"]
    page = compact.details(tmp_path, ref, "content/0/text", limit=1000)
    assert page["total_lines"] == 2000
    assert page["lines"].startswith("line of output")


# --- The cumulative per-turn budget -----------------------------------------------------


def test_turn_budget_defaults_and_reads_the_project_setting(tmp_path: Path) -> None:
    assert short_results.turn_budget(tmp_path) == short_results.TURN_RESULT_CHARS == 0
    (tmp_path / "joinery.toml").write_text('[agents]\nturn_result_chars = 1234\n')
    assert short_results.turn_budget(tmp_path) == 1234
    (tmp_path / "joinery.toml").write_text("[agents]\nturn_result_chars = 0\n")
    assert short_results.turn_budget(tmp_path) == 0
    for bad in ('"3000"', "true", "-1", "1.5"):
        (tmp_path / "joinery.toml").write_text(
            f"[agents]\nturn_result_chars = {bad}\n"
        )
        assert short_results.turn_budget(tmp_path) == short_results.TURN_RESULT_CHARS
    # The two settings are independent: one does not stand in for the other.
    (tmp_path / "joinery.toml").write_text('[agents]\ntool_result_chars = 1234\n')
    assert short_results.turn_budget(tmp_path) == 0
    assert short_results.budget(tmp_path) == 1234


def _long_result(n: int, lines: int) -> dict[str, Any]:
    text = "\n".join(f"line {n}-{i} " + "x" * 90 for i in range(lines))
    return {"content": [{"type": "text", "text": text}]}


def test_a_spent_turn_tightens_later_results_and_reset_starts_over(
    tmp_path: Path,
) -> None:
    turn = compact.TurnBudget(limit=5000)
    small = compact.compact_turn(tmp_path, "search", _long_result(1, 40), 6000, turn)
    assert "details" not in small  # well under both budgets: sent whole
    assert not turn.exhausted and turn.used > 0

    first = compact.compact_turn(tmp_path, "search", _long_result(2, 400), 6000, turn)
    assert "details" in first and turn.exhausted

    second = compact.compact_turn(tmp_path, "search", _long_result(3, 400), 6000, turn)
    assert "details" in second
    assert compact.size(second) < compact.size(first)
    assert turn.used > 5000

    turn.reset()
    assert not turn.exhausted and turn.used == 0
    fresh = compact.compact_turn(tmp_path, "search", _long_result(4, 400), 6000, turn)
    assert compact.size(fresh) > compact.size(second)


def test_an_unbounded_turn_never_tightens(tmp_path: Path) -> None:
    turn = compact.TurnBudget(limit=0)
    result = _long_result(1, 400)
    sent = compact.compact_turn(tmp_path, "call", result, 6000, turn)
    assert compact.size(sent) == compact.size(compact.compact(tmp_path, "call", result, 6000))
    assert turn.used == 0 and not turn.exhausted


def test_detail_refs_are_stable_for_the_same_full_text(tmp_path: Path) -> None:
    value = _long_result(1, 500)
    first = compact.compact(tmp_path, "search", value, budget=1000)
    again = compact.compact(tmp_path, "search", value, budget=1000)
    assert first["details"]["ref"] == again["details"]["ref"]
    # One file is kept, and the old reference still pages the full result.
    assert len(list((tmp_path / compact.RESULTS).glob("*.json"))) == 1
    page = compact.details(tmp_path, first["details"]["ref"], "content/0/text")
    assert page["total_lines"] == 500
    # Different text gets a different reference.
    other = compact.compact(tmp_path, "search", _long_result(2, 500), budget=1000)
    assert other["details"]["ref"] != first["details"]["ref"]


def test_a_new_request_resets_the_turn_result_budget(tmp_path: Path) -> None:
    """The bridge calls start_turn on every request, not just on submit, so a
    read-only turn cannot inherit the previous turn's spent budget."""
    from joinery.gateway import ProjectGateway
    from joinery.gateway_rpc import GatewayRPC

    (tmp_path / "project.godot").write_text("config_version=5\n")
    (tmp_path / "joinery.toml").write_text('[agents]\nturn_result_chars = 100\n')
    server = GatewayRPC(ProjectGateway(tmp_path))
    server.start_turn()
    server.result_budget.spend(90)
    assert server.result_budget.used == 90
    assert server.start_turn() == {"started": True, "turn_result_chars": 100}
    assert server.result_budget.used == 0
