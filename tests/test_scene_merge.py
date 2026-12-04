"""Scene-aware merge of Godot text scenes (ADR 0100 §6): parse and write back byte for
byte, three-way per node, resource and connection, id renumbering, the git merge
driver, Godot's own load check, and the scene picks through Pull and the resolver.

Godot runs only when its binary is configured (JOINERY_GODOT), silent and in the
background (--audio-driver Dummy, --headless, JOINERY_BACKGROUND=1).
"""

# ruff: noqa: F811  (the shared fixtures from test_team are parameters here)
from __future__ import annotations

import glob
import os
import subprocess
from pathlib import Path

import pytest
from test_team import _isolated_git, accept, git, pair  # noqa: F401

from joinery import merge_driver, scene_merge, team, team_settle
from joinery.transactions import FileTransaction

ROOT = Path(__file__).resolve().parents[1]
GODOT = Path(
    "/Users/ninjacornix/joinery/.claude/worktrees/agent-aedc1f9ad2037ffe4/"
    "godot_patches/godot-src/bin/godot.macos.editor.arm64"
)

BASE = """[gd_scene load_steps=2 format=3 uid="uid://yard"]

[sub_resource type="BoxMesh" id="BoxMesh_1"]
size = Vector3(1, 1, 1)

[node name="Yard" type="Node3D"]

[node name="Hive" type="Node3D" parent="."]
transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 4, 0, -2)
scale_hint = 1.0

[node name="HiveMesh" type="MeshInstance3D" parent="Hive"]
mesh = SubResource("BoxMesh_1")

[node name="Fence" type="Node3D" parent="."]

[node name="FencePost2" type="Node3D" parent="Fence"]
editor_description = "oak"

[node name="Sun" type="DirectionalLight3D" parent="."]
light_energy = 1.0
"""


def edit(text: str, old: str, new: str) -> str:
    assert old in text, old
    return text.replace(old, new, 1)


def test_round_trip_on_the_projects_scenes() -> None:
    files = [
        Path(f)
        for pattern in (
            "testbed/**/*.tscn",
            "testbed/**/*.tres",
            "tests/fixtures/**/*.tscn",
            "tests/fixtures/**/*.tres",
        )
        for f in glob.glob(str(ROOT / pattern), recursive=True)
    ]
    assert files
    for path in files:
        text = path.read_text(encoding="utf-8")
        assert scene_merge.parse(text).text() == text, path
        assert scene_merge.merge(text, text, text).text == scene_merge._tidy(text), path


def test_a_value_spanning_lines_is_never_a_section() -> None:
    text = (
        BASE
        + '\n[node name="Sign" type="Label3D" parent="."]\ntext = "line one\n[node name=\\"fake\\"]\nline three"\ndata = [1,\n2]\n'
    )
    doc = scene_merge.parse(text)
    assert [s.label for s in doc.sections if s.tag == "node"][-1] == "Sign"
    assert dict(doc.sections[-1].props)["data"] == "[1,\n2]"
    assert doc.text() == text


def test_each_side_keeps_its_own_changes() -> None:
    mine = edit(BASE, "scale_hint = 1.0", "scale_hint = 1.2")
    theirs = edit(BASE, "0, 0, 1, 4, 0, -2)", "0, 0, 1, -1.5, 0, 3.2)")
    theirs = edit(
        theirs,
        '[node name="Fence"',
        '[node name="BuzzPlayer" type="AudioStreamPlayer3D" parent="Hive"]\n\n[node name="Fence"',
    )
    merged = scene_merge.merge(BASE, mine, theirs)
    assert not merged.picks
    assert "scale_hint = 1.2" in merged.text and "-1.5, 0, 3.2)" in merged.text
    doc = scene_merge.parse(merged.text)
    paths = [s.label for s in doc.sections if s.tag == "node"]
    assert paths.index("Hive/BuzzPlayer") > paths.index("Hive")
    assert scene_merge.check_text(merged.text) == ""


def test_both_changing_one_property_is_a_pick_that_keeps_mine() -> None:
    mine = edit(BASE, 'editor_description = "oak"', 'editor_description = "dark oak"')
    theirs = edit(BASE, 'editor_description = "oak"', 'editor_description = "pine"')
    merged = scene_merge.merge(BASE, mine, theirs)
    assert [(p.label, p.key, p.mine, p.theirs) for p in merged.picks] == [
        ("Fence/FencePost2", "editor_description", '"dark oak"', '"pine"')
    ]
    assert '"dark oak"' in merged.text
    chosen = scene_merge.merge(
        BASE,
        mine,
        theirs,
        choose={("node:Fence/FencePost2", "editor_description"): "theirs"},
    )
    assert not chosen.picks and '"pine"' in chosen.text


def test_a_colliding_resource_id_is_renumbered_with_its_references() -> None:
    add = '[sub_resource type="SphereMesh" id="Mesh_2"]\nradius = {r}\n\n[node name="Yard"'
    mine = edit(BASE, '[node name="Yard"', add.format(r="0.5"))
    mine = edit(
        mine,
        "light_energy = 1.0",
        'light_energy = 1.0\n\n[node name="Ball" type="MeshInstance3D" parent="."]\nmesh = SubResource("Mesh_2")',
    )
    theirs = edit(BASE, '[node name="Yard"', add.format(r="2.0"))
    theirs = edit(
        theirs,
        "light_energy = 1.0",
        'light_energy = 1.0\n\n[node name="Moon" type="MeshInstance3D" parent="."]\nmesh = SubResource("Mesh_2")',
    )
    merged = scene_merge.merge(BASE, mine, theirs)
    assert merged.renamed == {"sub_resource:Mesh_2": "sub_resource:Mesh_3"}
    assert not merged.picks
    doc = scene_merge.parse(merged.text)
    nodes = {s.label: dict(s.props) for s in doc.sections if s.tag == "node"}
    assert nodes["Ball"]["mesh"] == 'SubResource("Mesh_2")'
    assert nodes["Moon"]["mesh"] == 'SubResource("Mesh_3")'
    assert "load_steps=4" in merged.text
    assert scene_merge.check_text(merged.text) == ""


def test_removed_nodes_and_connections() -> None:
    conn = '\n[connection signal="ready" from="." to="Sun" method="{m}"]\n'
    mine = BASE.replace(
        '[node name="Sun" type="DirectionalLight3D" parent="."]\nlight_energy = 1.0\n',
        "",
    ) + conn.format(m="_a")
    theirs = BASE + conn.format(m="_b")
    merged = scene_merge.merge(BASE, mine, theirs)
    assert (
        '"Sun" type' not in merged.text
    )  # Unchanged by Mira: removed as I removed it.
    assert 'method="_a"' in merged.text and 'method="_b"' in merged.text
    changed = edit(BASE, "light_energy = 1.0", "light_energy = 2.0")
    kept = scene_merge.merge(BASE, mine, changed)
    assert [(p.label, p.key) for p in kept.picks] == [("Sun", "@section")]


def test_the_merge_driver_in_plain_git(tmp_path: Path) -> None:
    repo = tmp_path / "repo"
    repo.mkdir()
    git(repo, "init", "-q", "-b", "main")
    git(repo, "config", "user.name", "Ana")
    git(repo, "config", "user.email", "ana@example.com")
    (repo / "yard.tscn").write_text(BASE)
    git(repo, "add", ".")
    git(repo, "commit", "-qm", "base")
    git(repo, "switch", "-qc", "mira")
    (repo / "yard.tscn").write_text(
        edit(BASE, "0, 0, 1, 4, 0, -2)", "0, 0, 1, -1.5, 0, 3.2)")
    )
    git(repo, "commit", "-qam", "move")
    git(repo, "switch", "-q", "main")
    (repo / "yard.tscn").write_text(edit(BASE, "scale_hint = 1.0", "scale_hint = 1.2"))
    git(repo, "commit", "-qam", "scale")
    # Without the driver: git's own text merge (adjacent lines clash).
    plain = subprocess.run(
        ["git", "merge", "-q", "mira"],
        cwd=repo,
        capture_output=True,
        text=True,
        check=False,
    )
    assert plain.returncode != 0 and "<<<<<<<" in (repo / "yard.tscn").read_text()
    git(repo, "merge", "--abort")
    # With it, in this repository's own config only.
    git(repo, "config", "merge.godot-scene.driver", merge_driver.command("scene"))
    (repo / ".gitattributes").write_text("\n".join(merge_driver.ATTRIBUTES) + "\n")
    git(repo, "add", ".gitattributes")
    git(repo, "commit", "-qm", "attributes")
    git(repo, "merge", "-q", "--no-edit", "mira")
    text = (repo / "yard.tscn").read_text()
    assert "scale_hint = 1.2" in text and "-1.5, 0, 3.2)" in text and "<<<<" not in text
    # A real pick stays a conflict for git users, with the user's values.
    git(repo, "switch", "-qc", "mira2", "HEAD~1")
    (repo / "yard.tscn").write_text(edit(text, "scale_hint = 1.2", "scale_hint = 3.0"))
    git(repo, "commit", "-qam", "big")
    git(repo, "switch", "-q", "main")
    (repo / "yard.tscn").write_text(edit(text, "scale_hint = 1.2", "scale_hint = 0.5"))
    git(repo, "commit", "-qam", "small")
    clash = subprocess.run(
        ["git", "merge", "-q", "mira2"],
        cwd=repo,
        capture_output=True,
        text=True,
        check=False,
    )
    assert clash.returncode != 0
    assert "scale_hint = 0.5" in (repo / "yard.tscn").read_text()


def test_team_connect_registers_the_drivers_locally(
    pair: tuple[Path, Path, Path],
) -> None:
    _remote, ana, ben = pair
    for project in (ana, ben):
        assert "joinery.merge_driver scene" in git(
            project, "config", "--local", "merge.godot-scene.driver"
        )
        assert "joinery.merge_driver lock" in git(
            project, "config", "--local", "merge.joinery-lock.driver"
        )
    assert "*.tscn merge=godot-scene" in (ben / ".gitattributes").read_text()


def test_pull_settles_scenes_per_node_and_stages_the_picks(
    pair: tuple[Path, Path, Path],
) -> None:
    _remote, ana, ben = pair
    accept(ana, "Yard", {"yard.tscn": BASE})
    team.push(ana)
    team.pull(ben)
    accept(
        ana,
        "Move the hive",
        {
            "yard.tscn": edit(
                edit(BASE, "0, 0, 1, 4, 0, -2)", "0, 0, 1, -1.5, 0, 3.2)"),
                '"oak"',
                '"pine"',
            )
        },
    )
    team.push(ana)
    accept(
        ben,
        "Bigger hive",
        {
            "yard.tscn": edit(
                edit(BASE, "scale_hint = 1.0", "scale_hint = 1.2"),
                '"oak"',
                '"dark oak"',
            )
        },
    )
    pulled = team.pull(ben)
    assert pulled["conflicts"] == [{"path": "yard.tscn", "kind": "scene"}]
    text = (ben / "yard.tscn").read_text()
    assert (
        "scale_hint = 1.2" in text and "-1.5, 0, 3.2)" in text and '"dark oak"' in text
    )
    tx = FileTransaction.load(ben, pulled["review_id"])
    entry = team.conflict_info(tx)["team"]["files"][0]
    assert entry["kind"] == "scene" and [p["key"] for p in entry["picks"]] == [
        "editor_description"
    ]
    # Journeyman sees the picks; it may decide them by name.
    payload = team_settle.conflicts(ben)
    assert payload["files"][0]["picks"][0]["theirs"] == '"pine"'
    view = team_settle.settle(
        ben,
        lambda _p: [
            {
                "path": "yard.tscn",
                "outcome": "merged",
                "reason": "Mira's pine, your scale.",
                "choices": {"node:Fence/FencePost2\x1feditor_description": "theirs"},
            }
        ],
    )
    assert view["state"] == "offered"
    settle_tx = FileTransaction.load(ben, view["settle_tx"])
    staged = (settle_tx.stage / "yard.tscn").read_text()
    assert '"pine"' in staged and "scale_hint = 1.2" in staged
    # Or the user resolves it: the resolver writes the pick into the waiting change.
    settle_tx.reject()
    team_settle.after_decision(ben, settle_tx, False)
    out = team.scene_pick(
        ben,
        tx.id,
        "yard.tscn",
        {"node:Fence/FencePost2\x1feditor_description": "theirs"},
    )
    assert out["state"] == "review"
    tx = FileTransaction.load(ben, tx.id)
    tx.accept()
    final = (ben / "yard.tscn").read_text()
    assert (
        '"pine"' in final and "scale_hint = 1.2" in final and "-1.5, 0, 3.2)" in final
    )


@pytest.mark.skipif(not GODOT.is_file(), reason="no Godot binary on this machine")
def test_godot_loads_the_merged_scene(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("JOINERY_GODOT", str(GODOT))
    project = tmp_path / "game"
    project.mkdir()
    (project / "project.godot").write_text(
        'config_version=5\n[application]\nconfig/name="Yard"\n'
    )
    mine = edit(BASE, "scale_hint = 1.0", "scale_hint = 1.2")
    theirs = edit(BASE, "0, 0, 1, 4, 0, -2)", "0, 0, 1, -1.5, 0, 3.2)")
    merged = scene_merge.merge(BASE, mine, theirs)
    assert scene_merge.godot_loads(project, "yard.tscn", merged.text) == (True, "")
    broken = merged.text.replace('SubResource("BoxMesh_1")', 'SubResource("Missing")')
    loads, why = scene_merge.godot_loads(project, "yard.tscn", broken)
    assert not loads and why
    assert not list(project.glob(".joinery-*"))  # Nothing left behind.
    assert os.environ["JOINERY_GODOT"]
