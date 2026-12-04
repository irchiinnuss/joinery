"""One project, several clients (ADR 0093): what a phone starts shows for every other
client of the same host, a host with the desktop app attached hands the phone's message to
the app, a hand-over from the helper's host to the app's is followed, and a project no
host has open is still read from its folder. Also the projects list (only real projects,
"Remove from this list") and a model served by key."""

from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
from typing import Any

import pytest

from bridge import remote_channel
from bridge.remote_channel import RemoteChannel
from joinery import chats
from joinery.remote import assets, audit, paths
from joinery.remote.hosts import discover
from tests.test_remote_server import Fixture, call, run


def events(answer_body: bytes) -> list[tuple[str, dict[str, Any]]]:
    """An event stream's frames as (event, data)."""
    found = []
    for frame in answer_body.decode().replace("\r\n", "\n").split("\n\n"):
        name, data = "", ""
        for line in frame.split("\n"):
            if line.startswith("event:"):
                name = line[6:].strip()
            elif line.startswith("data:"):
                data += line[5:].strip()
        if name and data:
            found.append((name, json.loads(data)))
    return found


async def stream(f: Fixture, token: str, until: str, since: int = 0) -> list[Any]:
    answer = await call(
        f.app,
        "GET",
        f"/api/projects/{f.pid}/events?since={since}",
        token=token,
        until=lambda body: until.encode() in body,
    )
    assert answer.status == 200
    return events(answer.body)


def real(project: Path) -> None:
    project.mkdir(parents=True, exist_ok=True)
    (project / "project.godot").write_text("config_version=5\n")


# --- One host, two clients -------------------------------------------------------------


def test_a_chat_one_phone_starts_is_live_for_every_client(tmp_path: Path) -> None:
    """A prompt from one device runs in the host; a second device (and the server's own
    follower) sees the same turn live, and the chat is in the saved list for both."""

    async def test(f: Fixture) -> None:
        real(f.project)
        first, second = f.device(), f.device(("watch",))

        watching = asyncio.create_task(stream(f, second, '"done"'))
        await asyncio.sleep(0.2)
        sent = await call(
            f.app,
            "POST",
            f"/api/projects/{f.pid}/actions",
            body={"kind": "prompt", "text": "Plant ivy", "chat_id": ""},
            token=first,
        )
        assert sent.status == 200 and sent.json()["ok"]
        assert f.actions == [
            {
                "kind": "prompt",
                "text": "Plant ivy",
                "chat_id": "",
                "from": "Ana's iPhone",
            }
        ]
        # As the host does with it: the chat is saved, named, and the turn streams.
        chat_id = chats.create(f.project, "Plant ivy", "claude")
        chats.append(f.project, chat_id, {"type": "user", "text": "Plant ivy"})
        for event in (
            {"kind": "chat", "chat_id": chat_id, "mode": "fresh"},
            {"kind": "request", "chat_id": chat_id, "text": "Plant ivy"},
            {"kind": "execution", "name": "Claude"},
            {"kind": "message_delta", "text": "Planted.", "new_message": True},
            {"kind": "done", "ok": True},
        ):
            f.channel.publish(event)
        seen = await asyncio.wait_for(watching, 10)
        kinds = [data.get("kind") for name, data in seen if name == "event"]
        assert kinds == ["chat", "request", "execution", "message_delta", "done"]
        assert seen[2][1]["chat_id"] == chat_id
        # The sender, connecting later, is replayed the same turn from the start.
        again = await stream(f, first, '"done"')
        assert [d.get("kind") for n, d in again if n == "event"] == kinds
        for token in (first, second):
            listed = await call(
                f.app, "GET", f"/api/projects/{f.pid}/chats", token=token
            )
            assert [c["id"] for c in listed.json()["chats"]] == [chat_id]
            shown = await call(
                f.app, "GET", f"/api/projects/{f.pid}/chats/{chat_id}", token=token
            )
            assert shown.json()["title"] == "Plant ivy"
            assert shown.json()["turns"][0]["request"] == "Plant ivy"

    run(tmp_path, test)


def test_a_turn_from_the_desktop_reaches_the_phone_tagged_with_its_chat(
    tmp_path: Path,
) -> None:
    """A chat the desktop app runs beside the main turn: its events reach a phone with
    the task and chat they belong to, so the phone files them under that chat."""

    async def test(f: Fixture) -> None:
        token = f.device(("watch",))
        tag = {"task_id": "t1", "chat_id": "20261201-101500-abcdef"}
        for event in (
            {
                "kind": "task",
                "origin": "chat",
                "request": "Mossier",
                "state": "working",
            },
            {"kind": "message_delta", "text": "Adding moss", "new_message": True},
            {"kind": "done", "ok": True},
        ):
            f.channel.publish({**event, **tag})
        seen = await stream(f, token, '"done"')
        got = [data for name, data in seen if name == "event"]
        assert all(e["task_id"] == "t1" and e["chat_id"] == tag["chat_id"] for e in got)
        assert got[0]["origin"] == "chat" and got[0]["request"] == "Mossier"

    run(tmp_path, test)


# --- The desktop app attached: it carries out what the phone asks -------------------------


def test_with_the_app_attached_a_phones_message_goes_to_the_app_and_is_answered(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(remote_channel, "RELAY_SECONDS", 0.6)

    async def test(f: Fixture) -> None:
        await f.channel.close()
        relayed: list[dict[str, Any]] = []
        app_host = RemoteChannel(
            f.project,
            "claude",
            editor=True,
            to_editor=relayed.append,
            home=f.home,
        )
        await app_host.start()

        async def host_loop() -> None:
            # bridge/stdio.py: with an editor attached, what the app owns is relayed.
            while True:
                action, origin = await app_host.inbox.get()
                app_host.relay(action, origin)

        loop = asyncio.create_task(host_loop())
        try:
            token = f.device()
            listed = await call(f.app, "GET", "/api/projects", token=token)
            assert listed.json()["projects"][0]["editor"] is True
            sending = asyncio.create_task(
                call(
                    f.app,
                    "POST",
                    f"/api/projects/{f.pid}/actions",
                    body={"kind": "prompt", "text": "Taller", "chat_id": "c-1"},
                    token=token,
                )
            )
            for _ in range(100):
                if relayed:
                    break
                await asyncio.sleep(0.02)
            # The app is handed the message with the chat and the device it came from…
            assert relayed[0]["kind"] == "remote_action"
            assert relayed[0]["action"] == {
                "kind": "prompt",
                "text": "Taller",
                "chat_id": "c-1",
            }
            assert relayed[0]["device"]["name"] == "Ana's iPhone"
            # …does it as its own, and its answer is the phone's.
            app_host.acked(relayed[0]["ref"], True, "Sent.")
            answer = await sending
            assert answer.status == 200 and answer.json() == {
                "ok": True,
                "text": "Sent.",
            }
            # An app that never answers: the phone hears "pending", not a failure.
            silent = await call(
                f.app,
                "POST",
                f"/api/projects/{f.pid}/actions",
                body={"kind": "prompt", "text": "Again", "chat_id": "c-1"},
                token=token,
            )
            assert silent.status == 202 and silent.json()["pending"] is True
        finally:
            loop.cancel()
            await app_host.close()

    run(tmp_path, test)


# --- Hand-over: the helper's host gives way to the app's ---------------------------------


def test_a_phone_follows_the_project_from_the_helpers_host_to_the_apps(
    tmp_path: Path,
) -> None:
    async def test(f: Fixture) -> None:
        token = f.device()
        f.channel.publish(
            {"kind": "request", "chat_id": "c1", "text": "From the phone"}
        )
        watching = asyncio.create_task(stream(f, token, "event: gone"))
        await asyncio.sleep(0.3)
        # The app opens the project: the helper's host lets go…
        await f.channel.close()
        seen = await asyncio.wait_for(watching, 10)
        assert seen[-1] == ("gone", {"reason": "closed"})
        assert [d.get("kind") for n, d in seen if n == "event"] == ["request"]
        # …and for a moment the project has no host: its chats are still readable.
        assert discover(f.home) == []
        listed = await call(f.app, "GET", "/api/projects", token=token)
        assert (
            listed.json()["projects"] == []
        )  # never served from a real project folder
        app_host = RemoteChannel(
            f.project, "claude", editor=True, to_editor=lambda e: None, home=f.home
        )
        await app_host.start()
        try:
            app_host.publish(
                {"kind": "request", "chat_id": "c1", "text": "At the desk"}
            )
            # The phone asks from where it was (seq 1 of the old host): another host
            # since, so it is sent the new one's events from the start.
            answer = await call(
                f.app,
                "GET",
                f"/api/projects/{f.pid}/events?since=1&started={f.channel.started}",
                token=token,
                until=lambda body: b"At the desk" in body,
            )
            got = events(answer.body)
            assert got[0][0] == "hello" and got[0][1]["editor"] is True
            assert got[0][1]["started"] == app_host.started != f.channel.started
            assert got[1][1]["text"] == "At the desk"
        finally:
            await app_host.close()

    run(tmp_path, test)


# --- A project no host has open ----------------------------------------------------------


def test_a_closed_projects_chats_and_assets_are_read_without_a_host(
    tmp_path: Path,
) -> None:
    async def test(f: Fixture) -> None:
        real(f.project)
        # (The fixture's host started before the folder was a project: noted now.)
        paths.remember(f.project, "claude", f.home)
        (f.project / "art").mkdir()
        (f.project / "art/hedge.png").write_bytes(b"\x89PNG\r\n\x1a\n")
        chat_id = chats.create(f.project, "Hedges", "codex")
        chats.append(f.project, chat_id, {"type": "user", "text": "Plant a hedge"})
        token = f.device(("watch",))
        # Its host ends (the app closed); it was served here, so it stays on the list.
        await f.channel.close()
        listed = (await call(f.app, "GET", "/api/projects", token=token)).json()
        assert [(p["id"], p["open"], p["can_open"]) for p in listed["projects"]] == [
            (f.pid, False, False)
        ]
        found = await call(f.app, "GET", f"/api/projects/{f.pid}/chats", token=token)
        assert [c["title"] for c in found.json()["chats"]] == ["Hedges"]
        shown = await call(
            f.app, "GET", f"/api/projects/{f.pid}/chats/{chat_id}", token=token
        )
        assert shown.json()["turns"][0]["request"] == "Plant a hedge"
        items = await call(f.app, "GET", f"/api/projects/{f.pid}/assets", token=token)
        assert [a["path"] for a in items.json()["assets"]] == ["art/hedge.png"]
        # Live events and actions need the host: they say it isn't open.
        gone = await call(f.app, "GET", f"/api/projects/{f.pid}/events", token=token)
        assert gone.status == 404
        act = await call(
            f.app,
            "POST",
            f"/api/projects/{f.pid}/actions",
            body={"kind": "cancel"},
            token=f.device(),
        )
        assert act.status == 404
        # A device kept to other projects reads nothing of this one.
        f.store.set_projects(f.store.devices()[0]["id"], ["someotherproject"])
        for path in ("chats", f"chats/{chat_id}", "assets"):
            refused = await call(
                f.app, "GET", f"/api/projects/{f.pid}/{path}", token=token
            )
            assert refused.status == 404, path

    run(tmp_path, test)


# --- The projects list: only real projects ------------------------------------------------


def test_only_real_projects_are_listed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    home = tmp_path / "home"
    home.mkdir(mode=0o700)
    game, bare = tmp_path / "Harbour", tmp_path / "pytest-of-ana"
    real(game)
    bare.mkdir()
    # A folder with no project.godot is never noted, and one that lost it is left out.
    paths.remember(bare, "claude", home)
    paths.remember(game, "claude", home)
    assert list(paths.known(home)) == [paths.project_id(game)]
    (game / "project.godot").unlink()
    assert paths.known(home) == {}
    real(game)
    # In the user's own Remote home, nothing under a system temporary folder counts:
    # a test run's projects never reach the user's list, and old ones are ignored.
    monkeypatch.delenv(paths.HOME_ENV, raising=False)
    assert paths.in_temp(game) == paths.in_temp(Path(os.path.realpath(tmp_path)))
    assert paths.listable(game, home) is True  # an isolated home keeps its own list
    inside = Path(os.path.realpath(os.environ.get("TMPDIR") or "/tmp")) / "x" / "Game"
    assert paths.in_temp(inside) and paths.in_temp(Path("/tmp/pytest-of-ana/game"))
    assert not paths.in_temp(Path.home() / "Games" / "Harbour")
    if paths.in_temp(game):
        assert paths.listable(game, None) is False


def test_remove_from_this_list(tmp_path: Path) -> None:
    async def test(f: Fixture) -> None:
        real(f.project)
        paths.remember(f.project, "claude", f.home)
        other = tmp_path / "Lighthouse"
        real(other)
        paths.remember(other, "codex", f.home)
        other_id = paths.project_id(other)
        token = f.device()
        names = lambda: [p["name"] for p in paths.known(f.home).values()]
        assert sorted(names()) == ["Lighthouse", "game"]
        # Not by a device that may only follow, nor for a project that is open.
        watcher = f.device(("watch",))
        refused = await call(
            f.app, "POST", f"/api/projects/{other_id}/forget", body={}, token=watcher
        )
        assert refused.status == 403
        busy = await call(
            f.app, "POST", f"/api/projects/{f.pid}/forget", body={}, token=token
        )
        assert busy.status == 409 and "open on your Mac" in busy.json()["text"]
        done = await call(
            f.app, "POST", f"/api/projects/{other_id}/forget", body={}, token=token
        )
        assert done.status == 200 and done.json() == {"ok": True}
        assert names() == ["game"]
        # Only the list changed: the project is untouched, and asking twice is a 404.
        assert (other / "project.godot").is_file()
        twice = await call(
            f.app, "POST", f"/api/projects/{other_id}/forget", body={}, token=token
        )
        assert twice.status == 404
        listed = (await call(f.app, "GET", "/api/projects", token=token)).json()
        assert [p["name"] for p in listed["projects"]] == ["game"]
        assert [
            e["result"] for e in audit.entries(home=f.home) if e["action"] == "forget"
        ] == [
            "ok",
            "refused",
        ]

    run(tmp_path, test)


# --- A model, by key ----------------------------------------------------------------------


def _models(project: Path) -> None:
    real(project)
    (project / "art/props/textures").mkdir(parents=True)
    (project / "art/props/crate.gltf").write_text(
        json.dumps(
            {
                "asset": {"version": "2.0"},
                "buffers": [{"uri": "crate.bin", "byteLength": 4}],
                "images": [
                    {"uri": "textures/crate%20wood.png"},
                    {"uri": "data:image/png;base64,AAAA"},
                    {"uri": "../../secret.png"},
                    {"uri": "https://example.invalid/x.png"},
                ],
            }
        )
    )
    (project / "art/props/crate.bin").write_bytes(b"\0\0\0\0")
    (project / "art/props/textures/crate wood.png").write_bytes(b"\x89PNG\r\n\x1a\n")
    (project / "art/props/other.bin").write_bytes(b"not named by the model")
    (project / "art/secret.png").write_bytes(b"\x89PNG\r\n\x1a\nsecret")
    (project / "art/bench.glb").write_bytes(b"glTF\x02\0\0\0")
    (project / "joinery.lock").write_text(
        '[[asset]]\npath = "art/bench.glb"\norigin = "custom-tool"\n'
        'tool = "mesh-forge"\naddon = "mesh-forge"\ngenerative = true\n'
        f'sha256 = "{"0" * 64}"\n'
    )
    folder = project / ".joinery/transactions/20261130-120000-bench"
    folder.mkdir(parents=True)
    (folder / "journal.json").write_text(
        json.dumps(
            {
                "id": folder.name,
                "state": "accepted",
                "summary": "A bench for the quay",
                "created": 100.0,
                "decided": 200.0,
                "changes": [{"path": "art/bench.glb"}],
            }
        )
    )


def test_a_model_and_what_it_names_are_served_by_key_only(tmp_path: Path) -> None:
    async def test(f: Fixture) -> None:
        _models(f.project)
        token = f.device(("watch",))
        listed = await call(f.app, "GET", f"/api/projects/{f.pid}/assets", token=token)
        items = {item["path"]: item for item in listed.json()["assets"]}
        # The .gltf's own buffer and texture are its parts, not assets of their own.
        assert "art/props/crate.bin" not in items
        crate, bench = items["art/props/crate.gltf"], items["art/bench.glb"]
        assert crate["model"] == "crate.gltf" and bench["model"] == "bench.glb"
        assert sorted(p["name"] for p in crate["parts"]) == [
            "crate wood.png",
            "crate.bin",
        ]
        base = f"/api/projects/{f.pid}/assets/{crate['key']}/model"
        for name, kind in (
            ("crate.gltf", "model/gltf+json"),
            ("crate.bin", "application/octet-stream"),
            ("textures/crate wood.png", "image/png"),
        ):
            got = await call(f.app, "GET", f"{base}/{name}", token=token)
            assert got.status == 200, name
            assert got.headers["content-type"].startswith(kind), name
        glb = await call(
            f.app,
            "GET",
            f"/api/projects/{f.pid}/assets/{bench['key']}/model/bench.glb",
            token=token,
        )
        assert glb.status == 200 and glb.body.startswith(b"glTF")
        assert glb.headers["content-type"] == "model/gltf-binary"
        # Nothing the model doesn't name; nothing above it, even when it names it.
        for name in (
            "other.bin",
            "../secret.png",
            "../../secret.png",
            "../../joinery.lock",
            "/etc/passwd",
            "bench.glb",
            "",
        ):
            got = await call(f.app, "GET", f"{base}/{name}", token=token)
            assert got.status == 404, name
        # The same checks as every asset: a device, and one allowed this project.
        assert (await call(f.app, "GET", f"{base}/crate.gltf")).status == 401
        f.store.set_projects(f.store.devices()[0]["id"], ["someotherproject"])
        hidden = await call(f.app, "GET", f"{base}/crate.gltf", token=token)
        assert hidden.status == 404

    run(tmp_path, test)


def test_a_models_named_file_is_never_reached_through_a_link(tmp_path: Path) -> None:
    project = tmp_path / "game"
    _models(project)
    outside = tmp_path / "outside.bin"
    outside.write_bytes(b"elsewhere")
    (project / "art/props/crate.bin").unlink()
    (project / "art/props/crate.bin").symlink_to(outside)
    from joinery.workspace import index

    crate = next(
        item
        for item in assets.listing(project, index(project))
        if item["path"] == "art/props/crate.gltf"
    )
    assert assets.model(project, crate, "crate.gltf")[0].name == "crate.gltf"
    with pytest.raises(ValueError):
        assets.model(project, crate, "crate.bin")


def test_an_assets_details_carry_origin_generative_and_its_changes(
    tmp_path: Path,
) -> None:
    async def test(f: Fixture) -> None:
        _models(f.project)
        token = f.device(("watch",))
        key = assets.key_of("art/bench.glb")
        got = await call(
            f.app, "GET", f"/api/projects/{f.pid}/assets/{key}", token=token
        )
        assert got.status == 200
        shown = got.json()
        assert shown["origin_id"] == "custom-tool" and shown["generative"] is True
        assert shown["addon"] == "mesh-forge" and shown["size"] == 8
        assert shown["changes"] == [
            {"summary": "A bench for the quay", "state": "accepted", "when": 200.0}
        ]
        # No path of the Mac's, and nothing kept for the server alone.
        text = json.dumps(shown)
        assert str(f.project) not in text and '"_' not in text
        crate = await call(
            f.app,
            "GET",
            f"/api/projects/{f.pid}/assets/{assets.key_of('art/props/crate.gltf')}",
            token=token,
        )
        parts = {part["name"]: part for part in crate.json()["parts"]}
        assert parts["crate wood.png"]["picture"] is True
        assert crate.json()["generative"] is False
        missing = await call(
            f.app, "GET", f"/api/projects/{f.pid}/assets/{'0' * 20}", token=token
        )
        assert missing.status == 404

    run(tmp_path, test)
