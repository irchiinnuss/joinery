from __future__ import annotations

from pathlib import Path

import pytest

from joinery import asset_tags
from joinery.workspace import index


@pytest.mark.parametrize(
    ("path", "folder"),
    [
        ("art/sources/kits/backdrop_bush_a.blend", ["kits"]),
        ("art/sources/cigarette.blend", []),
        ("art/sources/maps/crow/crow_eye_albedo.kra", ["maps", "crow"]),
        ("audio/sources/sfx/footsteps/step_grass_1.scd", ["sfx", "footsteps"]),
        ("art/props/cigarette.glb", ["props"]),
        ("kits/fences/art/sources/picket.blend", ["fences"]),
    ],
)
def test_folder_is_where_the_user_sorted_it(path: str, folder: list[str]) -> None:
    assert asset_tags.folder(path) == folder


def test_families_need_two_assets_sharing_the_first_word() -> None:
    paths = [
        "art/sources/beard_full.blend",
        "art/sources/beard_goatee.blend",
        "art/sources/beard_stubble.blend",
        "art/sources/alligator.blend",
        "art/sources/kits/backdrop_bush_a.blend",
        "art/sources/kits/backdrop_tree_c.blend",
    ]
    assert asset_tags.families(paths) == {
        "art/sources/beard_full.blend": "beard",
        "art/sources/beard_goatee.blend": "beard",
        "art/sources/beard_stubble.blend": "beard",
        "art/sources/kits/backdrop_bush_a.blend": "backdrop",
        "art/sources/kits/backdrop_tree_c.blend": "backdrop",
    }


@pytest.mark.parametrize(
    ("path", "note", "kind", "tag"),
    [
        ("art/sources/hedge_trimmer.blend", "", "model", "tool"),
        ("art/sources/hedge_clump.blend", "", "model", "plant"),
        ("art/sources/kits/backdrop_tree_b.blend", "", "model", "plant"),
        ("art/sources/hat_baseball_cap.blend", "", "model", "cosmetic"),
        ("art/sources/garden_gnome.blend", "", "model", "decor"),
        ("art/sources/raccoon.blend", "", "model", "critter"),
        ("art/sources/glove_hands.blend", "", "model", "character"),
        (
            "art/sources/hair_buzz_cut.blend",
            "Buzz cut hairstyle for the yard worker: 6 mm shell",
            "model",
            "cosmetic",
        ),
        # A note's body words never make a character: a grenade is held in the hand.
        ("art/sources/grenade.blend", "Generic hand grenade, 0.11 m", "model", "prop"),
        ("art/sources/beehive.blend", "", "model", "prop"),
        ("audio/sources/sfx/footsteps/step_grass_1.scd", "", "sound", ""),
    ],
)
def test_kind_tag_reads_the_name_then_the_note(
    path: str, note: str, kind: str, tag: str
) -> None:
    assert asset_tags.kind_tag(path, note, kind) == tag


def test_auto_tags_put_the_kind_first_and_never_repeat() -> None:
    tags = asset_tags.auto_tags(
        "art/sources/kits/backdrop_bush_a.blend",
        tool="blender",
        family="backdrop",
        asset_kind="model",
    )
    assert tags == ["plant", "kits", "backdrop", "blender"]


def test_the_index_carries_folder_family_and_tags(tmp_path: Path) -> None:
    (tmp_path / "project.godot").write_text("config_version=5\n")
    sources = tmp_path / "art/sources/kits"
    sources.mkdir(parents=True)
    for name in ("backdrop_bush_a", "backdrop_tree_a", "neighbour_shed_a"):
        (sources / f"{name}.blend").write_bytes(b"blend")
    assets = {a["path"]: a for a in index(tmp_path)["assets"]}
    bush = assets["art/sources/kits/backdrop_bush_a.blend"]
    assert bush["folder"] == ["kits"] and bush["family"] == "backdrop"
    assert bush["tags"][:3] == ["plant", "kits", "backdrop"]
    shed = assets["art/sources/kits/neighbour_shed_a.blend"]
    assert shed["family"] == "", "One asset alone is no family"
    assert shed["tags"][0] == "decor"
