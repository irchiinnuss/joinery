"""Pairing under replays, races and random sequences (joinery.remote, ADR 0093).

A code pairs one phone once; a device exists only for a request the machine allowed;
its token is handed over once, only to the phone holding that request's secret; a
denied, expired or replayed request never yields a token that works.
"""

from __future__ import annotations

import asyncio
import json
import random
import threading
from pathlib import Path

import pytest

from joinery.remote.store import PairRefused, Store, digest
from tests.test_remote_fuzz import raw
from tests.test_remote_server import LOCAL, ORIGIN, Fixture, run

POST = [
    (b"host", LOCAL.encode()),
    (b"origin", ORIGIN.encode()),
    (b"x-joinery-remote", b"1"),
]


def _cookie(headers: dict[str, str]) -> str:
    cookie = headers.get("set-cookie", "")
    return cookie.split(";", 1)[0].split("=", 1)[1] if cookie else ""


def test_one_code_pairs_one_phone_however_many_race_for_it(tmp_path: Path) -> None:
    home = tmp_path / "home"
    home.mkdir(mode=0o700)
    made = Store(home).new_code()
    won: list[str] = []
    refused: list[str] = []
    start = threading.Barrier(12)

    def race(n: int) -> None:
        store = Store(home)  # Each its own reader, as separate processes are.
        start.wait()
        try:
            store.redeem(made["code"], f"p{n}", "", digest(f"t{n}"), digest("s"))
            won.append(f"p{n}")
        except PairRefused as exc:
            refused.append(str(exc))

    threads = [threading.Thread(target=race, args=(n,)) for n in range(12)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(won) == 1 and len(refused) == 11
    assert all("already used" in reason or "stopped" in reason for reason in refused)
    assert len(Store(home).requests()) == 1


def test_a_revoke_beside_busy_writers_still_happens(tmp_path: Path) -> None:
    """The server marks devices seen while the CLI revokes one: the revoke waits its
    turn and takes, it never fails because the file was busy."""
    from tests.test_remote_fuzz import pair

    home = tmp_path / "home"
    home.mkdir(mode=0o700)
    token, device_id = pair(Store(home), "phone", ("watch",))
    stop = threading.Event()
    failures: list[BaseException] = []

    def busy() -> None:
        store = Store(home)
        while not stop.is_set():
            try:
                store.touch(device_id)
            except BaseException as exc:  # noqa: BLE001
                failures.append(exc)

    workers = [threading.Thread(target=busy) for _ in range(4)]
    for worker in workers:
        worker.start()
    try:
        for _ in range(20):
            Store(home).set_scopes(device_id, ["watch"])
        Store(home).revoke(device_id)
    finally:
        stop.set()
        for worker in workers:
            worker.join()
    assert failures == []
    assert Store(home).authenticate(token) is None


def test_the_token_is_handed_over_once_to_racing_polls(tmp_path: Path) -> None:
    async def test(f: Fixture) -> None:
        made = f.store.new_code()
        asked = await raw(
            f.app,
            "POST",
            "/api/pair",
            headers=POST,
            body=json.dumps({"code": made["code"], "name": "phone"}).encode(),
        )
        request = json.loads(asked.body)
        f.store.answer(request["request_id"], True)
        status = json.dumps(
            {"request_id": request["request_id"], "secret": request["secret"]}
        ).encode()
        polls = await asyncio.gather(
            *(
                raw(f.app, "POST", "/api/pair/status", headers=POST, body=status)
                for _ in range(10)
            )
        )
        tokens = [_cookie(p.headers) for p in polls if _cookie(p.headers)]
        assert len(tokens) == 1
        assert f.store.authenticate(tokens[0]) is not None
        assert all(json.loads(p.body)["state"] == "allowed" for p in polls)
        # The code again: used.
        again = await raw(
            f.app,
            "POST",
            "/api/pair",
            headers=POST,
            body=json.dumps({"code": made["code"]}).encode(),
        )
        assert again.status == 403 and "already used" in again.body.decode()

    run(tmp_path, test)


def test_many_named_peers_dont_grow_the_rate_book_without_end(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Any local process can name itself with the tailnet login header: the pairing
    rate book forgets idle peers instead of keeping every name ever sent."""
    from joinery.remote import server as server_module

    async def test(f: Fixture) -> None:
        now = [1_000.0]
        monkeypatch.setattr(server_module.time, "time", lambda: now[0])
        for n in range(3000):
            if n % 500 == 0:
                now[0] += 120
            await raw(
                f.app,
                "POST",
                "/api/pair/status",
                headers=[*POST, (b"tailscale-user-login", f"spoof{n}@x".encode())],
                body=b'{"request_id": "r", "secret": "s"}',
            )
        assert len(f.server._status_posts) <= server_module.PEERS_KEPT + 500

    run(tmp_path, test)


@pytest.mark.parametrize("seed", range(4))
def test_random_pairing_sequences(tmp_path: Path, seed: int) -> None:
    """Codes made, posted right and wrong, replayed, polled with the right and wrong
    secret and another request's id, allowed, denied and answered twice, in a seeded
    random order."""
    rng = random.Random(seed)

    async def test(f: Fixture) -> None:
        f.server._limited = lambda *_a, **_k: False  # type: ignore[method-assign]
        codes: list[str] = []
        asked: list[dict[str, str]] = []
        answered: dict[str, bool] = {}
        delivered: dict[str, str] = {}
        for step in range(150):
            roll = rng.randint(0, 6)
            if roll == 0 or not codes:
                codes.append(f.store.new_code()["code"])
            elif roll == 1:
                code = rng.choice(
                    [
                        rng.choice(codes),
                        rng.choice(codes).lower().replace("-", " "),
                        "AAAAA-AAAAA",
                        "",
                        rng.choice(codes) + "X",
                    ]
                )
                sent = await raw(
                    f.app,
                    "POST",
                    "/api/pair",
                    headers=POST,
                    body=json.dumps({"code": code, "name": f"p{step}"}).encode(),
                )
                assert sent.status in {200, 403}, (step, sent)
                if sent.status == 200:
                    asked.append(json.loads(sent.body))
            elif roll in {2, 3} and asked:
                mine = rng.choice(asked)
                other = rng.choice(asked)
                secret = rng.choice([mine["secret"], other["secret"], "", "x"])
                sent = await raw(
                    f.app,
                    "POST",
                    "/api/pair/status",
                    headers=POST,
                    body=json.dumps(
                        {"request_id": mine["request_id"], "secret": secret}
                    ).encode(),
                )
                assert sent.status == 200 and not sent.crashed, (step, sent)
                state = json.loads(sent.body)["state"]
                token = _cookie(sent.headers)
                if secret != mine["secret"]:
                    assert state == "unknown" and not token, (step, state)
                    continue
                expected = {True: "allowed", False: "denied"}.get(
                    answered.get(mine["request_id"]), "waiting"
                )
                assert state == expected, (step, state, expected)
                if token:
                    assert state == "allowed"
                    assert mine["request_id"] not in delivered, "token sent twice"
                    delivered[mine["request_id"]] = token
            elif roll in {4, 5} and asked:
                mine = rng.choice(asked)
                allow = rng.random() < 0.6
                try:
                    f.store.answer(mine["request_id"], allow)
                except ValueError:
                    assert mine["request_id"] in answered  # Only a second answer fails.
                    continue
                assert mine["request_id"] not in answered
                answered[mine["request_id"]] = allow
        # Every token handed over works, and only for an allowed request.
        for request_id, token in delivered.items():
            assert answered[request_id] is True
            assert f.store.authenticate(token) is not None
        allowed = sum(1 for allow in answered.values() if allow)
        assert len(f.store.devices()) == allowed

    run(tmp_path, test)
