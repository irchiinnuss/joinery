"""The app's line, hunk and change chips reach the agent: picked lines are quoted
(from a waiting change's stage for a hunk), named changes say what they are, and a
chip's line range or change id never poses as a file for the nearby files."""

from __future__ import annotations

from pathlib import Path

import pytest

from bridge import provider_process
from bridge.protocol import Prompt
from joinery import chat_targets
from joinery.transactions import FileTransaction


@pytest.fixture
def game(tmp_path: Path) -> Path:
    (tmp_path / "project.godot").write_text("config_version=5\n")
    (tmp_path / "game" / "ui").mkdir(parents=True)
    (tmp_path / "game" / "ui" / "hud.gd").write_text(
        "\n".join(f"line {n}" for n in range(1, 31)) + "\n"
    )
    return tmp_path


def test_picked_lines_are_quoted_numbered(game: Path) -> None:
    chips = [
        {
            "id": "res://game/ui/hud.gd:3-5",
            "resource": "res://game/ui/hud.gd",
            "lines": "3-5",
        }
    ]
    text = chat_targets.picked_lines(game, chips)
    assert (
        text
        == "Lines the user picked:\nres://game/ui/hud.gd:3-5\n3| line 3\n4| line 4\n5| line 5"
    )


def test_a_range_past_the_end_is_cut_and_bad_chips_are_skipped(game: Path) -> None:
    chips = [
        {"resource": "res://game/ui/hud.gd", "lines": "29-40"},
        {"resource": "res://../outside.gd", "lines": "1-2"},
        {"resource": "res://game/ui/missing.gd", "lines": "1"},
        {"resource": "res://game/ui/hud.gd", "lines": "nonsense"},
    ]
    text = chat_targets.picked_lines(game, chips)
    assert "res://game/ui/hud.gd:29-30" in text
    assert "(cut at line 30 of 40)" in text
    assert "outside" not in text and "missing" not in text
    assert chat_targets.picked_lines(game, chips[1:]) == ""


def test_a_long_pick_is_bounded(game: Path) -> None:
    (game / "big.gd").write_text("\n".join("x" for _ in range(1000)))
    text = chat_targets.picked_lines(
        game, [{"resource": "res://big.gd", "lines": "1-1000"}]
    )
    assert f"(cut at line {chat_targets.MAX_LINES} of 1000)" in text


def test_a_hunk_quotes_the_waiting_change_and_names_it(game: Path) -> None:
    tx = FileTransaction(game)
    tx.begin("Brighter HUD")
    (tx.stage / "game" / "ui" / "hud.gd").write_text("one\ntwo\nthree brighter\n")
    tx.review()
    chips = [
        {
            "id": "res://game/ui/hud.gd:3-3",
            "resource": "res://game/ui/hud.gd",
            "lines": "3",
            "transaction_id": tx.id,
        }
    ]
    lines = chat_targets.picked_lines(game, chips)
    assert f"(as change {tx.id[:7]} would leave it)" in lines
    assert "3| three brighter" in lines
    changes = chat_targets.named_changes(game, chips)
    assert changes.startswith("Changes the user named:\n- ")
    assert "waiting for review" in changes and "game/ui/hud.gd" in changes
    # A change id that isn't one is skipped.
    assert chat_targets.named_changes(game, [{"transaction_id": "f" * 32}]) == ""


def test_paths_leave_out_line_ranges_parts_and_change_ids() -> None:
    chips = [
        {"id": "res://game/ui/hud.gd:3-5", "resource": "res://game/ui/hud.gd"},
        {
            "id": "res://art/props/a.glb#object=Body",
            "source": "res://art/sources/a.blend",
        },
        {"id": "change:" + "a" * 32, "transaction_id": "a" * 32},
        {"id": "res://game/level.tscn::Player"},
    ]
    assert chat_targets.paths(chips) == [
        "res://game/ui/hud.gd",
        "res://game/ui/hud.gd",
        "res://art/props/a.glb",
        "res://art/sources/a.blend",
        "res://game/level.tscn::Player",
    ]


def test_the_turn_carries_the_lines_after_the_selection(game: Path) -> None:
    chip = {
        "id": "res://game/ui/hud.gd:2-2",
        "label": "hud.gd",
        "kind": "Resource",
        "resource": "res://game/ui/hud.gd",
        "lines": "2-2",
    }
    prompt = Prompt(text="Tidy this.", project_dir=str(game), target_context=(chip,))
    turn = provider_process.turn_part(prompt)
    assert (
        turn.index("Selection:")
        < turn.index("Lines the user picked:")
        < turn.index("User:\nTidy this.")
    )
    assert "2| line 2" in turn
    # Without such chips the turn is as before.
    plain = Prompt(
        text="Tidy this.",
        project_dir=str(game),
        target_context=({"id": "res://game/ui/hud.gd"},),
    )
    assert "Lines the user picked" not in provider_process.turn_part(plain)
