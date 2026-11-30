"""Capture `joinery team activity --json` for each Team tab state (tests/fixtures/team).

Real output from throwaway repositories: a bare remote in a temporary folder and
four clones (you, Mira, Theo, Sam), with fixed commit dates so the captured JSON
is the same on every run. Never touches the network or a real project.

    uv run python app/tests/make-team-fixtures.py
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from joinery import team, team_activity, team_settle

OUT = Path(__file__).resolve().parent / "fixtures" / "team"
FILES = Path(__file__).resolve().parent / "fixtures" / "files"
PROJECT = "/home/dev/yard-day"
REMOTE_URL = "git@example.org:studio/yard-day.git"
#: The tests' clock: 2026-11-30 13:04 UTC.
NOW = 1796043840
PEOPLE = {
    "me": ("Dev Rowe", "dev@example.com"),
    "mira": ("Mira Sato", "mira@example.com"),
    "theo": ("Theo Brandt", "theo@example.com"),
    "sam": ("Sam Okafor", "sam@example.com"),
}


def git(project: Path, *args: str, when: int | None = None) -> str:
    env = dict(os.environ)
    if when is not None:
        env["GIT_AUTHOR_DATE"] = env["GIT_COMMITTER_DATE"] = f"@{when} +0000"
    return subprocess.run(
        ["git", *args], cwd=project, capture_output=True, text=True, check=True, env=env
    ).stdout


def as_(project: Path, who: str) -> None:
    name, email = PEOPLE[who]
    git(project, "config", "user.name", name)
    git(project, "config", "user.email", email)


def commit(
    project: Path, title: str, files: dict[str, str | bytes], ago: int, tools: str = ""
) -> None:
    for path, data in files.items():
        target = project / path
        target.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(data, bytes):
            target.write_bytes(data)
        else:
            target.write_text(data)
    git(project, "add", "--", *files)
    body = "Accepted in Joinery" + (f"\n\nJoinery-Tools: {tools}" if tools else "")
    git(project, "commit", "-q", "-m", title, "-m", body, when=NOW - ago)


def png(rgb: tuple[int, int, int], cells: bool = False) -> bytes:
    """A 16x16 picture: the hive's wood, or hex cells on it."""
    rows = []
    for y in range(16):
        for x in range(16):
            on = cells and (x // 2 + y // 4) % 2 == 0 and 3 < x < 13 and 3 < y < 13
            rows.append(bytes([255, 214, 90, 255]) if on else bytes([*rgb, 255]))
    return team._png(16, 16, b"".join(rows))


def world(base: Path) -> dict[str, Path]:
    """The shared history of the mocks: three days of Yard Day."""
    remote = base / "remote.git"
    subprocess.run(
        ["git", "init", "-q", "--bare", "-b", "main", str(remote)], check=True
    )
    me = base / "me"
    me.mkdir()
    (me / "project.godot").write_text(
        'config_version=5\n[application]\nconfig/name="Yard Day"\n'
    )
    git(me, "init", "-q", "-b", "main")
    as_(me, "me")
    git(me, "add", "project.godot")
    git(me, "commit", "-q", "-m", "Start Yard Day", when=NOW - 4 * 86400)
    commit(
        me,
        "Yard fence textures from wood planks",
        {"art/fence.ptex": "planks\n"},
        3 * 86400,
        "material-maker",
    )
    git(me, "remote", "add", "origin", str(remote))
    git(me, "push", "-q", "-u", "origin", "main")
    clones = {"me": me, "remote": remote}
    for who in ("mira", "theo", "sam"):
        path = base / who
        subprocess.run(["git", "clone", "-q", str(remote), str(path)], check=True)
        as_(path, who)
        clones[who] = path
    theo, sam, mira = clones["theo"], clones["sam"], clones["mira"]
    commit(
        theo,
        "Add a hinge to the fence gate",
        {"game/gate.tscn": "hinge\n", "game/gate/fence.gd": "func swing():\n\tpass\n"},
        2 * 86400 + 3600,
        "godot",
    )
    git(theo, "push", "-q", "origin", "main")
    git(sam, "pull", "-q", "--no-rebase", "origin", "main")
    git(sam, "switch", "-q", "-c", "sam/bee-buzz")
    commit(
        sam,
        "Buzz pitch follows the sun",
        {"audio/buzz.scd": "pitch\n"},
        2 * 86400,
        "supercollider",
    )
    git(sam, "push", "-q", "-u", "origin", "sam/bee-buzz")
    git(sam, "switch", "-q", "main")
    commit(
        sam,
        "Loop the buzz",
        {"audio/loop.scd": "loop\n"},
        86400 + 600,
        "supercollider, audio",
    )
    git(
        sam,
        "merge",
        "-q",
        "--no-ff",
        "-m",
        "Bee buzz loops at dusk",
        "sam/bee-buzz",
        when=NOW - 86400,
    )
    git(sam, "push", "-q", "origin", "main")
    for who in ("me", "mira", "theo"):
        git(clones[who], "pull", "-q", "--no-rebase", "origin", "main")
    # Teammates' branches: Mira's remake and Theo's gate.
    git(mira, "switch", "-q", "-c", "mira/beehive-remake")
    commit(
        mira, "Honey drip texture", {"art/drip.kra": "drip\n"}, 2 * 3600 + 1440, "krita"
    )
    commit(
        mira,
        "Hex cells on the beehive",
        {"art/hex.blend": "hex\n"},
        3600 + 1440,
        "blender",
    )
    commit(
        mira,
        "Beehive remake",
        {"game/hive.tscn": '[gd_scene format=3]\n\n[node name="Hive" type="Node3D"]\n'},
        2040,
        "blender, krita, godot",
    )
    git(mira, "push", "-q", "-u", "origin", "mira/beehive-remake")
    git(mira, "switch", "-q", "main")
    git(theo, "switch", "-q", "-c", "theo/gate-swing")
    commit(
        theo,
        "Fence gate swings both ways",
        {"game/gate/fence.gd": "func swing():\n\tboth()\n"},
        2940,
        "godot",
    )
    git(theo, "push", "-q", "-u", "origin", "theo/gate-swing")
    git(theo, "switch", "-q", "main")
    return clones


def capture(project: Path) -> dict[str, Any]:
    team._PROGRESS["on"] = False
    return team_activity.activity(project)


def clean(data: Any, tmp: str, project: Path) -> Any:
    """Paths and times as the tests expect them."""
    text = json.dumps(data)
    text = text.replace(str(Path(tmp).resolve() / "remote.git"), REMOTE_URL).replace(
        str(Path(tmp) / "remote.git"), REMOTE_URL
    )
    text = text.replace(str(project.resolve()), PROJECT).replace(str(project), PROJECT)
    out = json.loads(text)

    def fix(node: Any) -> None:
        if isinstance(node, dict):
            for key, value in node.items():
                if (
                    key in {"time", "last", "since", "until"}
                    and isinstance(value, (int, float))
                    and value > NOW
                ):
                    node[key] = NOW - 60
                else:
                    fix(value)
        elif isinstance(node, list):
            for item in node:
                fix(item)

    fix(out)
    if isinstance(out, dict) and out.get("state") != "no-remote":
        out["last_fetch"] = NOW - 120
        out["locking"] = True
        out["locks"] = [
            {
                "id": "2",
                "path": "art/beehive.blend",
                "owner": "mira",
                "locked_at": "2026-11-30T10:42:00Z",
                "mine": False,
            },
            {
                "id": "3",
                "path": "art/gate.kra",
                "owner": "theo",
                "locked_at": "2026-11-30T09:10:00Z",
                "mine": False,
            },
        ]
    return out


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    os.environ["GIT_CONFIG_NOSYSTEM"] = "1"
    results: dict[str, Any] = {}
    for state in (
        "ahead",
        "behind",
        "diverged",
        "review",
        "offline",
        "waiting",
        "settling",
        "settled",
        "scene",
        "noremote",
    ):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp) / "home"
            home.mkdir()
            (home / "gitconfig").write_text("[init]\n\tdefaultBranch = main\n")
            os.environ["GIT_CONFIG_GLOBAL"] = str(home / "gitconfig")
            os.environ["HOME"] = str(home)
            team._CLAIM_CACHE.clear()
            if state == "noremote":
                solo = Path(tmp) / "solo"
                solo.mkdir()
                (solo / "project.godot").write_text("config_version=5\n")
                git(solo, "init", "-q", "-b", "main")
                as_(solo, "me")
                commit(solo, "Start", {"a.txt": "a\n"}, 86400)
                results[state] = clean(capture(solo), tmp, solo)
                continue
            c = world(Path(tmp))
            me, mira = c["me"], c["mira"]
            if state in {"ahead", "offline", "diverged"}:
                commit(
                    me,
                    "Day-night sky gradient",
                    {"game/sky.tres": "sky\n", "game/beehive.blend": "warm\n"}
                    if state == "diverged"
                    else {"game/sky.tres": "sky\n", "game/sky.gd": "x\n"},
                    7140,
                    "godot",
                )
                commit(
                    me,
                    "Darken the fence posts",
                    {"game/yard.tscn": "dark\n", "art/fence.ptex": "dark\n"},
                    1440,
                    "material-maker, godot",
                )
            if state in {"behind", "diverged"}:
                git(mira, "pull", "-q", "--no-rebase", "origin", "main")
                commit(
                    c["theo"],
                    "Gate creaks when it swings",
                    {"audio/creak.scd": "creak\n"},
                    4560,
                    "supercollider",
                )
                git(c["theo"], "pull", "-q", "--no-rebase", "origin", "main")
                git(c["theo"], "push", "-q", "origin", "main")
                git(mira, "pull", "-q", "--no-rebase", "origin", "main")
                commit(
                    mira,
                    "Remake the beehive with hex cells",
                    {"game/beehive.blend": "hex\n"},
                    2040,
                    "blender, krita",
                )
                commit(
                    mira,
                    "Move the hive under the oak",
                    {"game/yard.tscn": "oak\n"},
                    720,
                    "godot",
                )
                git(mira, "push", "-q", "origin", "main")
            if state == "review":
                git(mira, "switch", "-q", "mira/beehive-remake")
                team.share(
                    mira,
                    ["dev@example.com"],
                    "Kept the hive's size; only the cells and the drip are new. The oak move is in a separate change.",
                )
            if state in {"waiting", "settling", "settled"}:
                git(mira, "pull", "-q", "--no-rebase", "origin", "main")
                commit(
                    mira,
                    "Hex cells on the beehive",
                    {"art/beehive.png": png((150, 110, 40), cells=True)},
                    1440,
                    "blender",
                )
                git(mira, "push", "-q", "origin", "main")
                commit(
                    me,
                    "Warmer beehive wood",
                    {"art/beehive.png": png((180, 110, 50))},
                    2000,
                    "blender",
                )
                team.pull(me)
                if state == "waiting":
                    # No agent connected: the per-file choice, saying why.
                    team_settle.stop(me, "no agent is connected")
                elif state == "settling":
                    team_settle._update(me, state="settling")
                else:
                    team_settle.settle(
                        me,
                        lambda _payload: [
                            {
                                "path": "art/beehive.png",
                                "outcome": "keep-theirs",
                                "reason": "Mira's hex cells are the newer idea; your warmer wood can be replayed on them.",
                            }
                        ],
                    )
            if state == "scene":
                yard = (Path(__file__).resolve().parents[2] / "tests/test_scene_merge.py").read_text()
                base = yard.split('BASE = """', 1)[1].split('"""', 1)[0]
                git(mira, "pull", "-q", "--no-rebase", "origin", "main")
                commit(mira, "Yard scene", {"game/yard_scene.tscn": base}, 3000, "godot")
                git(mira, "push", "-q", "origin", "main")
                git(me, "pull", "-q", "--no-rebase", "origin", "main")
                commit(
                    mira,
                    "Move the hive under the oak",
                    {"game/yard_scene.tscn": base.replace("1, 4, 0, -2)", "1, -1.5, 0, 3.2)").replace('"oak"', '"pine"').replace("scale_hint = 1.0", "scale_hint = 0.9")},
                    1500,
                    "godot",
                )
                git(mira, "push", "-q", "origin", "main")
                commit(
                    me,
                    "Bigger hive",
                    {"game/yard_scene.tscn": base.replace("scale_hint = 1.0", "scale_hint = 1.2").replace('"oak"', '"dark oak"').replace("light_energy = 1.0", "light_energy = 0.8")},
                    1400,
                    "godot",
                )
                team.pull(me)
                team_settle.stop(me, "no agent is connected")
            if state != "noremote":
                team._fetch(me) if state != "offline" else None
            if state == "offline":
                git(me, "fetch", "-q", "origin")
                team._save_state(
                    me,
                    fetch_error="Couldn't reach the shared remote. ssh: Could not resolve hostname example.org.",
                )
            data = capture(me)
            # The pictures of a waiting choice, served by the tests' harness by file name.
            for item in data.get("conflicts", []):
                for entry in item["team"]["files"]:
                    for side in ("mine", "theirs", "result"):
                        source = entry.get(f"{side}_picture")
                        if source:
                            name = f"team-{side}-{Path(source).name}"
                            (FILES / name).write_bytes(Path(source).read_bytes())
                            entry[f"{side}_picture"] = str(Path(source).parent / name)
            results[state] = clean(data, tmp, me)
    for state, data in results.items():
        (OUT / f"{state}.json").write_text(json.dumps(data, indent=1) + "\n")
        print(f"{state}: {data['state']} ({len(data.get('graph', []))} rows)")


if __name__ == "__main__":
    main()
