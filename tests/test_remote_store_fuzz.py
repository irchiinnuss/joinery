"""Joinery Remote's state file, damaged (joinery.remote.store, ADR 0093).

Seeded mutations of a real ``devices.json``: cut short, bytes flipped, values of the
wrong type, nested too deep, another version. Every reader still answers (the server
too, never a 500), a device whose record can't be read can't do more than before, and
the first write over a damaged file keeps its bytes beside it first: pairings are never
wiped silently.
"""

from __future__ import annotations

import asyncio
import copy
import json
import random
from pathlib import Path
from typing import Any

import pytest

from joinery.remote import audit
from joinery.remote.server import COOKIE
from joinery.remote.store import Store, digest
from tests.test_remote_fuzz import pair, raw
from tests.test_remote_server import LOCAL, PORT, Fixture, run

SEEDS = range(6)
#: Mutations per seed.
ROUNDS = 40

ODD = [None, True, 0, -1, 1e308, "abc", "", [], {}, [1, "x"], {"a": 1}, "NaN", "\ud800"]


def _paths(value: Any, at: tuple[Any, ...] = ()) -> list[tuple[Any, ...]]:
    found = [at]
    if isinstance(value, dict):
        for key, inner in value.items():
            found += _paths(inner, (*at, key))
    elif isinstance(value, list):
        for index, inner in enumerate(value):
            found += _paths(inner, (*at, index))
    return found


def _set(value: Any, at: tuple[Any, ...], new: Any) -> Any:
    if not at:
        return new
    inner = value
    for step in at[:-1]:
        inner = inner[step]
    inner[at[-1]] = new
    return value


def mutate(rng: random.Random, good: bytes) -> bytes:
    roll = rng.randint(0, 6)
    if roll == 0:
        return good[: rng.randint(0, len(good) - 1)]
    if roll == 1:
        data = bytearray(good)
        for _ in range(rng.randint(1, 5)):
            data[rng.randrange(len(data))] = rng.randrange(256)
        return bytes(data)
    if roll == 2:
        return rng.choice(
            [
                b"",
                b"null",
                b"[]",
                b"{}",
                b'{"version": 2, "devices": []}',
                b"[" * 50_000 + b"]" * 50_000,
                b"\xff\xfe",
            ]
        )
    state = json.loads(good)
    for _ in range(rng.randint(1, 3)):
        at = rng.choice(_paths(state)[1:])
        state = _set(copy.deepcopy(state), at, rng.choice(ODD))
    return json.dumps(state).encode("utf-8", "surrogatepass")


def _good(store: Store) -> tuple[str, str, str]:
    """A state with an everything device, a watch-only device and a waiting code."""
    store.set_config(enabled=True, port=PORT)
    full, _ = pair(store, "phone-full", ("watch", "chat", "decide"))
    watch, _ = pair(store, "phone-watch", ("watch",))
    store.new_code(("watch",))
    return full, watch, store.path.read_text()


def _readers(store: Store, tokens: tuple[str, str]) -> None:
    store.config()
    store.devices()
    store.requests()
    store.push_targets()
    store.pairing_state("p_x")
    store.request_state("r_x", "s")
    store.stamp()
    for token in tokens:
        device = store.authenticate(token)
        if device is not None:
            store.device(str(device["id"]))
            assert isinstance(device.get("scopes"), list)


@pytest.mark.parametrize("seed", SEEDS)
def test_a_damaged_state_file_is_read_and_kept(tmp_path: Path, seed: int) -> None:
    rng = random.Random(seed)
    for round_ in range(ROUNDS):
        home = tmp_path / f"home{round_}"
        home.mkdir(mode=0o700)
        store = Store(home)
        full, watch, good = _good(store)
        before = {
            token: set(store.authenticate(token)["scopes"])  # type: ignore[index]
            for token in (full, watch)
        }
        damaged = mutate(rng, good.encode())
        store.path.write_bytes(damaged)
        _readers(store, (full, watch))
        # A device can't come out of damage with more than it had.
        for token, scopes in before.items():
            device = store.authenticate(token)
            if device is not None:
                assert set(device["scopes"]) <= scopes, (round_, damaged[:200])
                assert device.get("projects") in ([], ["-"])
        # Every writer works, and none loses the damaged bytes.
        store.new_code(("watch",))
        made = store.new_code(("watch",))
        store.redeem(made["code"], "x", "", digest("t2"), digest("s2"))
        store.authenticate(full)
        written = store.path.read_bytes()
        kept = sorted(home.glob("devices.json.damaged-*"))
        if written != damaged and kept:
            assert kept[0].read_bytes() == damaged
            entries = audit.entries(home=home)
            assert any(e["action"] == "store" for e in entries)
        try:
            parsed = json.loads(damaged)
        except (ValueError, RecursionError):
            parsed = None
        if damaged.strip() and (
            not isinstance(parsed, dict) or parsed.get("version") != 1
        ):
            assert kept and kept[0].read_bytes() == damaged, (round_, damaged[:80])


def test_a_damaged_file_answers_every_request_without_a_500(tmp_path: Path) -> None:
    rng = random.Random(99)

    async def test(f: Fixture) -> None:
        full, watch, good = _good(f.store)
        for _ in range(60):
            f.store.path.write_bytes(mutate(rng, good.encode()))
            for token in (full, watch, ""):
                for path in (
                    "/",
                    "/api/me",
                    "/api/projects",
                    f"/api/projects/{f.pid}/chats",
                ):
                    sent = await raw(
                        f.app,
                        "GET",
                        path,
                        headers=[
                            (b"host", LOCAL.encode()),
                            (b"cookie", f"{COOKIE}={token}".encode()),
                        ],
                    )
                    assert (
                        not sent.crashed and sent.status < 500 or sent.status == 503
                    ), (
                        path,
                        sent,
                    )

    run(tmp_path, test)


def test_an_unreadable_state_file_is_never_written_over(tmp_path: Path) -> None:
    home = tmp_path / "home"
    home.mkdir(mode=0o700)
    store = Store(home)
    store.path.mkdir()
    assert store.devices() == []
    with pytest.raises(OSError):
        store.new_code(("watch",))
    assert store.path.is_dir()


def test_damaged_hosts_and_known_lists_answer(tmp_path: Path) -> None:
    """A host's advertisement or the known-projects list with values of the wrong
    type is skipped, never a 500 for every project."""
    rng = random.Random(5)

    async def test(f: Fixture) -> None:
        token, _ = pair(f.store, "phone", ("watch",))
        auth = [(b"host", LOCAL.encode()), (b"cookie", f"{COOKIE}={token}".encode())]
        hosts = f.home / "hosts"
        [advert] = list(hosts.glob("*.json"))
        good = json.loads(advert.read_text())
        known = f.home / "known.json"
        project = tmp_path / "listed"
        project.mkdir()
        (project / "project.godot").write_text("")
        for _ in range(40):
            bad = dict(good)
            bad[rng.choice(["started", "name", "editor", "project", "port"])] = (
                rng.choice(ODD)
            )
            (hosts / "0000000000000000.json").write_text(
                json.dumps({**bad, "token": "t"}, allow_nan=True)
            )
            entry = {
                "project": str(project),
                "name": "x",
                "agent": "claude",
                "seen": 1.0,
            }
            entry[rng.choice(["seen", "name", "agent", "project"])] = rng.choice(ODD)
            known.write_text(json.dumps({"abc": entry, "def": rng.choice(ODD)}))
            for path in (
                "/api/projects",
                f"/api/projects/{f.pid}/chats",
                "/api/projects/abc/chats",
            ):
                sent = await raw(f.app, "GET", path, headers=auth)
                assert not sent.crashed and sent.status in {200, 404}, (path, sent, bad)
            await asyncio.sleep(0)

    run(tmp_path, test)
