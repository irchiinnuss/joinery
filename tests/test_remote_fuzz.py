"""Joinery Remote under random and mutated requests (ADR 0093).

Seeded, so every run sends the same requests and a failure replays. Every endpoint is
sent mutated methods, paths, queries, headers and bodies from devices of every scope
(and from none, a stranger, a revoked and an expired one); whatever comes back is never
a crash or a 500, never names a path on this machine, and no action reaches the host
that the sending device's scopes don't allow.
"""

from __future__ import annotations

import asyncio
import json
import random
import string
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pytest

from joinery.remote import server as server_module
from joinery.remote.actions import ACTIONS, EDITOR_ONLY
from joinery.remote.server import COOKIE
from joinery.remote.store import Store, digest
from tests.test_remote_server import LOCAL, ORIGIN, PORT, Fixture, run

#: Requests per seed: enough to reach every route with every kind of device.
ROUNDS = 400
SEEDS = (1, 2, 3)

SCOPE_SETS: dict[str, tuple[str, ...]] = {
    "watch": ("watch",),
    "chat": ("watch", "chat"),
    "decide": ("watch", "chat", "decide"),
    "decide-only": ("decide",),
    "chat-only": ("chat",),
}


@dataclass
class Sent:
    status: int
    headers: dict[str, str]
    body: bytes
    crashed: str = ""


async def raw(
    app: Any,
    method: str,
    path: str,
    *,
    query: bytes = b"",
    headers: list[tuple[bytes, bytes]] | None = None,
    body: bytes = b"",
    chunks: int = 1,
) -> Sent:
    """One request with headers and body exactly as given (bytes, duplicates, no
    defaults). A streamed answer is cut after its first part. An exception out of the
    app is caught and returned as ``crashed``."""
    # A server decodes the path from UTF-8: it never holds a lone surrogate.
    path = path.encode("utf-8", "replace").decode("utf-8")
    scope = {
        "type": "http",
        "method": method,
        "path": path,
        "raw_path": path.encode(),
        "query_string": query,
        "headers": list(headers or []),
        "client": ("127.0.0.1", 50000),
        "server": ("127.0.0.1", PORT),
        "scheme": "http",
        "http_version": "1.1",
        "root_path": "",
    }
    size = max(1, len(body) // max(1, chunks))
    parts = [body[i : i + size] for i in range(0, len(body), size)] or [b""]
    started: dict[str, Any] = {}
    out: list[bytes] = []
    finished = asyncio.Event()

    async def receive() -> dict[str, Any]:
        if parts:
            part = parts.pop(0)
            return {"type": "http.request", "body": part, "more_body": bool(parts)}
        await finished.wait()
        return {"type": "http.disconnect"}

    async def send(message: dict[str, Any]) -> None:
        if message["type"] == "http.response.start":
            started.update(message)
        elif message["type"] == "http.response.body":
            out.append(message.get("body", b""))
            # A stream (events) is read only until it says something.
            if not message.get("more_body") or b"".join(out):
                finished.set()

    crashed = ""
    try:
        await asyncio.wait_for(app(scope, receive, send), 10)
    except Exception as exc:  # noqa: BLE001 - what the fuzzer is looking for
        crashed = f"{type(exc).__name__}: {exc}"[:300]
    head = {
        k.decode("latin-1"): v.decode("latin-1") for k, v in started.get("headers", [])
    }
    return Sent(int(started.get("status", 0)), head, b"".join(out), crashed)


@dataclass
class Devices:
    """Tokens by kind, and the scopes of each device by the name the host sees."""

    tokens: dict[str, str] = field(default_factory=dict)
    scopes: dict[str, tuple[str, ...]] = field(default_factory=dict)


def pair(store: Store, name: str, scopes: tuple[str, ...]) -> tuple[str, str]:
    """A paired device: (token, device id)."""
    made = store.new_code(scopes)
    token = "tok-" + made["pairing_id"] + "-" + name
    request = store.redeem(made["code"], name, "iOS", digest(token), digest("s"))
    device = store.answer(request["id"], True)
    return token, str(device["device_id"])


def devices(f: Fixture) -> Devices:
    found = Devices()
    for label, scopes in SCOPE_SETS.items():
        token, _ = pair(f.store, f"phone-{label}", scopes)
        found.tokens[label] = token
        found.scopes[f"phone-{label}"] = scopes
    # Allowed only another project: this one is out of its reach.
    token, device_id = pair(f.store, "phone-elsewhere", SCOPE_SETS["decide"])
    f.store.set_projects(device_id, ["0123456789abcdef"])
    found.tokens["elsewhere"] = token
    found.scopes["phone-elsewhere"] = ()
    token, device_id = pair(f.store, "phone-revoked", SCOPE_SETS["decide"])
    f.store.revoke(device_id)
    found.tokens["revoked"] = token
    found.scopes["phone-revoked"] = ()
    token, device_id = pair(f.store, "phone-expired", SCOPE_SETS["decide"])
    with f.store.edit() as data:
        for device in data["devices"]:
            if device["id"] == device_id:
                device["expires_at"] = 1.0
    found.tokens["expired"] = token
    found.scopes["phone-expired"] = ()
    found.tokens["stranger"] = "tok-" + "x" * 40
    found.tokens["none"] = ""
    return found


# --- What the fuzzer sends ------------------------------------------------------------

ODD_TEXT = [
    "",
    " ",
    "..",
    "../..",
    "%2e%2e",
    "%2e%2e%2f%2e%2e%2fetc",
    "..%2f..%2fsecret.png",
    "a\x00b",
    "\x00",
    "\u202e\u0000\ufeff",
    "\ud800",
    "😀" * 50,
    "x" * 5000,
    "/etc/passwd",
    "C:\\Windows\\win.ini",
    "\\\\share\\x",
    "tx1",
    "tx1/../tx1",
    "0",
    "-1",
    "99999999999999999999999",
    "1e9",
    "NaN",
    "<script>alert(1)</script>",
    "javascript:alert(1)",
]


def word(rng: random.Random) -> str:
    if rng.random() < 0.5:
        return rng.choice(ODD_TEXT)
    alphabet = string.printable + "\u00e9\u4e2d\U0001f600\u0000\u202e"
    return "".join(rng.choice(alphabet) for _ in range(rng.randint(0, 40)))


def value(rng: random.Random, depth: int = 0) -> Any:
    pick = rng.randint(0, 9 if depth < 3 else 6)
    if pick == 0:
        return None
    if pick == 1:
        return rng.choice([True, False])
    if pick == 2:
        return rng.choice([0, -1, 1, 2**63, -(2**70), 1.5, 1e308])
    if pick in {3, 4, 5, 6}:
        return word(rng)
    if pick == 7:
        return [value(rng, depth + 1) for _ in range(rng.randint(0, 4))]
    return {word(rng)[:20]: value(rng, depth + 1) for _ in range(rng.randint(0, 4))}


def action_body(rng: random.Random) -> dict[str, Any]:
    kinds = [*ACTIONS, *EDITOR_ONLY, "shell", "Decision", " decision", "decision\x00"]
    kind: Any = rng.choice(kinds) if rng.random() < 0.9 else value(rng)
    body: dict[str, Any] = {"kind": kind}
    rule = ACTIONS.get(kind) if isinstance(kind, str) else None
    fields = list(rule.fields) if rule else []
    for name in fields:
        roll = rng.random()
        if roll < 0.15:
            continue
        if roll < 0.5:
            kind_of = rule.fields[name][0] if rule else str
            if kind_of is bool:
                body[name] = rng.choice([True, False])
            elif kind_of is list:
                body[name] = [word(rng) or "a" for _ in range(rng.randint(1, 3))]
            else:
                body[name] = word(rng) or "hello"
        else:
            body[name] = value(rng)
    for _ in range(rng.randint(0, 2)):
        body[rng.choice(["auto", "targets", "context", "attachments", word(rng)])] = (
            value(rng)
        )
    return body


def body_for(rng: random.Random, route: str) -> bytes:
    roll = rng.random()
    if roll < 0.08:
        return rng.choice(
            [
                b"",
                b"{",
                b"null",
                b"[]",
                b"1",
                b'"x"',
                b"\xff\xfe\x00",
                b'{"kind": NaN}',
                b'{"a": Infinity}',
                b'{"a": 1e999}',
                b'{"a": "\\ud800"}',
                b"{" + b'"a":1,' * 9000 + b'"b":2}',
            ]
        )
    if roll < 0.12:
        depth = rng.choice([200, 2000, 20000])
        return b"[" * depth + b"]" * depth
    if roll < 0.15:
        return json.dumps({"text": "y" * rng.choice([63_000, 70_000])}).encode()
    if route == "actions":
        data: Any = action_body(rng)
    elif route == "pair":
        data = {
            "code": rng.choice([word(rng), "ABCDE-FGHJK", value(rng)]),
            "name": value(rng),
            "platform": value(rng),
        }
    elif route == "status":
        data = {"request_id": value(rng), "secret": value(rng)}
    elif route == "subscribe":
        data = {
            "subscription": value(rng)
            if rng.random() < 0.5
            else {
                "endpoint": rng.choice(
                    ["https://push.example-push.invalid/x", word(rng), value(rng)]
                ),
                "keys": {"p256dh": value(rng), "auth": value(rng)},
            },
            "kinds": value(rng),
        }
    else:
        data = value(rng) if rng.random() < 0.3 else {word(rng): value(rng)}
    return json.dumps(data, allow_nan=True).encode("utf-8", "surrogatepass")


ROUTES = [
    ("GET", "/", "page"),
    ("GET", "/js/app.js", "page"),
    ("GET", "/api/me", "read"),
    ("GET", "/api/projects", "read"),
    ("GET", "/api/push", "read"),
    ("POST", "/api/push/subscribe", "subscribe"),
    ("POST", "/api/push/unsubscribe", "unsubscribe"),
    ("POST", "/api/pair", "pair"),
    ("POST", "/api/pair/status", "status"),
    ("POST", "/api/projects/{p}/open", "open"),
    ("GET", "/api/projects/{p}/chats", "read"),
    ("GET", "/api/projects/{p}/chats/{c}", "read"),
    ("GET", "/api/projects/{p}/events", "events"),
    ("POST", "/api/projects/{p}/actions", "actions"),
    ("GET", "/api/projects/{p}/changes/{t}", "read"),
    ("POST", "/api/projects/{p}/changes/{t}/open", "open"),
    ("GET", "/api/projects/{p}/media/{t}/{i}/{s}", "read"),
    ("POST", "/api/projects/{p}/forget", "forget"),
    ("GET", "/api/projects/{p}/assets", "read"),
    ("GET", "/api/projects/{p}/assets/{k}", "read"),
    ("GET", "/api/projects/{p}/assets/{k}/model/{n}", "read"),
    ("GET", "/api/projects/{p}/assets/{k}/{w}", "read"),
]
METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS", "TRACE", "get"]


def fill(rng: random.Random, template: str, f: Fixture, keys: list[str]) -> str:
    def pick(*good: str) -> str:
        return rng.choice(good) if rng.random() < 0.6 else word(rng).replace("/", "%2f")

    return template.format(
        p=pick(f.pid, f.pid, "0123456789abcdef"),
        c=pick("20260101-000000-abcdef", "../../devices"),
        t=pick("tx1", "tx2"),
        i=pick("0", "1"),
        s=pick("before", "after"),
        k=pick(*(keys or ["k"])),
        w=pick("picture", "sound", "waveform"),
        n=pick("bench.gltf", "bench.bin", "../secret.png", "%2e%2e/secret.png"),
    )


def headers_for(
    rng: random.Random, method: str, token: str
) -> list[tuple[bytes, bytes]]:
    sent: list[tuple[bytes, bytes]] = []
    host = rng.choice([LOCAL] * 8 + ["localhost", "evil.example", "", "127.0.0.1"])
    if rng.random() < 0.97:
        sent.append((b"host", host.encode()))
    if method.upper() != "GET" and rng.random() < 0.85:
        sent.append(
            (b"origin", rng.choice([ORIGIN] * 6 + ["https://evil", "null"]).encode())
        )
        if rng.random() < 0.9:
            sent.append((b"x-joinery-remote", rng.choice([b"1"] * 6 + [b"0", b""])))
    if token:
        roll = rng.random()
        if roll < 0.7:
            sent.append((b"cookie", f"{COOKIE}={token}".encode()))
        elif roll < 0.9:
            sent.append((b"authorization", f"Bearer {token}".encode()))
        else:
            sent.append((b"cookie", f"{COOKIE}={token}; {COOKIE}=other".encode()))
    sent.append((b"content-type", b"application/json"))
    if rng.random() < 0.1:
        # Bytes no UTF-8 decoder reads: HTTP lets a header carry them.
        sent.append((rng.choice([b"x-odd", b"user-agent", b"origin"]), b"\xff\xfe\x80"))
    if rng.random() < 0.05:
        sent.append(
            (
                b"content-length",
                rng.choice([b"abc", b"-1", b"\xb2", b"\xc2\xb2", b"99999999", b" 5"]),
            )
        )
    if rng.random() < 0.05:
        sent.append((b"tailscale-funnel-request", b"?1"))
    return sent


def _gltf_project(project: Path) -> None:
    (project / "project.godot").write_text("[application]\n")
    models = project / "art/models"
    models.mkdir(parents=True, exist_ok=True)
    (models / "bench.bin").write_bytes(b"\x00" * 16)
    (project / "art/secret.png").write_bytes(b"\x89PNG secret")
    (models / "bench.gltf").write_text(
        json.dumps(
            {
                "asset": {"version": "2.0"},
                "buffers": [{"uri": "bench.bin"}, {"uri": "../secret.png"}],
                "images": [{"uri": "%2e%2e/secret.png"}, {"uri": "/etc/hosts.png"}],
            }
        )
    )


def _check(f: Fixture, sent: Sent, where: str, known: Devices) -> list[str]:
    problems = []
    if sent.crashed or sent.status >= 500 and sent.status not in {502, 503}:
        problems.append(f"{where}: {sent.status} {sent.crashed}")
    text = sent.body.decode("utf-8", "replace")
    for secret in (str(f.project), str(f.home)):
        if secret in text:
            problems.append(f"{where}: names {secret}")
    for action in f.actions:
        allowed = known.scopes.get(action["from"], ())
        rule = ACTIONS.get(action["kind"])
        if rule is None or rule.scope not in allowed:
            problems.append(f"{where}: {action['from']} sent {action['kind']}")
    f.actions.clear()
    return problems


@pytest.mark.parametrize("seed", SEEDS)
def test_every_endpoint_under_mutated_requests(tmp_path: Path, seed: int) -> None:
    async def test(f: Fixture) -> None:
        _gltf_project(f.project)
        known = devices(f)
        token = known.tokens["decide"]
        listed = await raw(
            f.app,
            "GET",
            f"/api/projects/{f.pid}/assets",
            headers=[
                (b"host", LOCAL.encode()),
                (b"cookie", f"{COOKIE}={token}".encode()),
            ],
        )
        keys = [a["key"] for a in json.loads(listed.body)["assets"]]
        rng = random.Random(seed)
        problems: list[str] = []
        for round_ in range(ROUNDS):
            method, template, kind = rng.choice(ROUTES)
            if rng.random() < 0.1:
                method = rng.choice(METHODS)
            path = fill(rng, template, f, keys)
            label = rng.choice(list(known.tokens))
            query = b""
            if kind == "events" or rng.random() < 0.1:
                query = rng.choice(
                    [
                        b"since=0",
                        b"since=-5&started=nan",
                        b"since=" + b"9" * 5000,
                        b"started=inf",
                        b"since=%00&started=%ff",
                        b"since=1&since=2",
                        word(rng).encode("utf-8", "replace"),
                    ]
                )
            sent = await raw(
                f.app,
                method,
                path,
                query=query,
                headers=headers_for(rng, method, known.tokens[label]),
                body=body_for(rng, kind)
                if method.upper() != "GET" or rng.random() < 0.1
                else b"",
                chunks=rng.choice([1, 1, 3]),
            )
            where = f"#{round_} {method} {path!r} as {label}"
            problems += _check(f, sent, where, known)
        assert not problems, "\n".join(problems[:20])

    run(tmp_path, test)


def test_every_action_kind_by_every_scope(tmp_path: Path) -> None:
    """watch < chat < decide, at the door: each kind, sent well-formed by each device,
    reaches the host only when the device holds that kind's scope."""

    async def test(f: Fixture) -> None:
        known = devices(f)
        examples: dict[str, dict[str, Any]] = {
            "prompt": {"text": "hi"},
            "chat_task": {"text": "hi"},
            "cancel": {},
            "cancel_tasks": {},
            "todo_go": {"todo_id": "t1"},
            "todo_cancel": {"todo_id": "t1"},
            "decision": {"transaction_id": "tx1", "accept": False},
            "provider_switch": {"agent": ""},
            "art_review": {},
            "art_approval": {"sha256": "a" * 64},
            "origin_review": {},
            "origin_record": {"paths": ["art/x.png"], "sha256": "a" * 64},
        }
        assert set(examples) == set(ACTIONS)
        path = f"/api/projects/{f.pid}/actions"
        for label in [*SCOPE_SETS, "elsewhere", "revoked", "expired", "stranger"]:
            for kind, extra in examples.items():
                sent = await raw(
                    f.app,
                    "POST",
                    path,
                    headers=[
                        (b"host", LOCAL.encode()),
                        (b"origin", ORIGIN.encode()),
                        (b"x-joinery-remote", b"1"),
                        (b"cookie", f"{COOKIE}={known.tokens[label]}".encode()),
                    ],
                    body=json.dumps({"kind": kind, **extra}).encode(),
                )
                scopes = known.scopes.get(f"phone-{label}", ())
                allowed = ACTIONS[kind].scope in scopes and "watch" in scopes
                reached = [a for a in f.actions if a["kind"] == kind]
                f.actions.clear()
                assert not sent.crashed, (label, kind, sent.crashed)
                if allowed:
                    assert sent.status < 400 or sent.status == 409, (label, kind, sent)
                else:
                    assert reached == [] and sent.status in {401, 403, 404}, (
                        label,
                        kind,
                        sent.status,
                    )
        # The decide-only and chat-only devices hold no watch: they read nothing.
        for label in ("decide-only", "chat-only"):
            me = await raw(
                f.app,
                "GET",
                "/api/projects",
                headers=[
                    (b"host", LOCAL.encode()),
                    (b"cookie", f"{COOKIE}={known.tokens[label]}".encode()),
                ],
            )
            assert me.status == 403

    run(tmp_path, test)


def test_bytes_no_decoder_reads_in_a_header(tmp_path: Path) -> None:
    """HTTP lets a header value carry any byte from 0x80 up: the gate refuses or
    serves, never crashes."""

    async def test(f: Fixture) -> None:
        for name in (b"user-agent", b"origin", b"host", b"cookie", b"x-joinery-remote"):
            sent = await raw(
                f.app,
                "GET",
                "/api/me",
                headers=[(b"host", LOCAL.encode()), (name, b"\xff\xfe\x80caf\xe9")],
            )
            assert not sent.crashed and sent.status in {401, 421}, (name, sent)
        for length in (b"\xb2", "²".encode(), b"\xd9\xa1", b"1\xb2", b"-1", b"abc"):
            sent = await raw(
                f.app,
                "POST",
                "/api/pair",
                headers=[
                    (b"host", LOCAL.encode()),
                    (b"origin", ORIGIN.encode()),
                    (b"x-joinery-remote", b"1"),
                    (b"content-length", length),
                ],
                body=b"{}",
            )
            assert not sent.crashed and sent.status == 413, (length, sent)

    run(tmp_path, test)


def test_a_deeply_nested_body_is_refused_not_crashed(tmp_path: Path) -> None:
    async def test(f: Fixture) -> None:
        for route in (
            "/api/pair",
            "/api/pair/status",
            f"/api/projects/{f.pid}/actions",
        ):
            sent = await raw(
                f.app,
                "POST",
                route,
                headers=[
                    (b"host", LOCAL.encode()),
                    (b"origin", ORIGIN.encode()),
                    (b"x-joinery-remote", b"1"),
                ],
                body=b"[" * 30_000 + b"]" * 30_000,
            )
            assert not sent.crashed and sent.status in {400, 401}, (route, sent)

    run(tmp_path, test)


def test_lone_surrogates_in_pairing(tmp_path: Path) -> None:
    async def test(f: Fixture) -> None:
        made = f.store.new_code()
        code = json.dumps(made["code"] + "\ud800", ensure_ascii=True)
        asked = await raw(
            f.app,
            "POST",
            "/api/pair",
            headers=[
                (b"host", LOCAL.encode()),
                (b"origin", ORIGIN.encode()),
                (b"x-joinery-remote", b"1"),
            ],
            body=b'{"code": %s, "name": "\\udfff", "platform": "\\ud800"}'
            % code.encode(),
        )
        assert asked.status == 200, asked
        request_id = json.loads(asked.body)["request_id"]
        for route, data in (
            (
                "/api/pair",
                b'{"code": "\\ud800", "name": "\\udfff", "platform": "\\ud800"}',
            ),
            (
                "/api/pair/status",
                b'{"request_id": "%s", "secret": "\\ud800"}' % request_id.encode(),
            ),
            (
                "/api/pair/status",
                b'{"request_id": "\\ud800", "secret": "\\ud800"}',
            ),
        ):
            sent = await raw(
                f.app,
                "POST",
                route,
                headers=[
                    (b"host", LOCAL.encode()),
                    (b"origin", ORIGIN.encode()),
                    (b"x-joinery-remote", b"1"),
                ],
                body=data,
            )
            assert not sent.crashed and sent.status < 500, (route, sent)

    run(tmp_path, test)


def test_media_answers_from_the_host_stay_in_the_change(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Whatever path a host names for a review picture, only a picture or sound inside
    that change's own folder, reached through no link, is ever served."""
    rng = random.Random(7)

    async def test(f: Fixture) -> None:
        token, _ = pair(f.store, "phone", SCOPE_SETS["watch"])
        tx = f.project / ".joinery/transactions/tx1"
        good = tx / "stage/art/a.png"
        good.write_bytes(b"\x89PNG good")
        outside = f.project / "secret.png"
        outside.write_bytes(b"\x89PNG secret")
        other_tx = f.project / ".joinery/transactions/tx2/stage"
        other_tx.mkdir(parents=True)
        (other_tx / "b.png").write_bytes(b"\x89PNG other")
        (tx / "stage/link.png").symlink_to(outside)
        (tx / "stage/linkdir").symlink_to(f.project)
        (tx / "stage/art/notes.txt").write_text("words")
        named = [
            str(good),
            str(outside),
            str(tx / "stage/link.png"),
            str(tx / "stage/linkdir/secret.png"),
            str(tx / "stage/art/../../../../secret.png"),
            str(tx / "stage/art/notes.txt"),
            str(other_tx / "b.png"),
            "stage/art/a.png",
            "/etc/hosts",
            str(tx) + "/../tx2/stage/b.png",
            str(good) + "\x00.png",
            "",
        ]
        answers: list[Any] = []

        async def host(_host: Any, payload: dict[str, Any]) -> dict[str, Any]:
            return answers.pop(0)

        monkeypatch.setattr(server_module, "request_host", host)
        for _ in range(120):
            path = rng.choice(named)
            answers.append(
                rng.choice(
                    [
                        {"ok": True, "path": path},
                        {"ok": True, "path": value(rng)},
                        {"ok": False, "text": word(rng)},
                        {"ok": True},
                    ]
                )
            )
            served = answers[0].get("path") if answers[0].get("ok") else None
            sent = await raw(
                f.app,
                "GET",
                f"/api/projects/{f.pid}/media/tx1/0/after",
                headers=[
                    (b"host", LOCAL.encode()),
                    (b"cookie", f"{COOKIE}={token}".encode()),
                ],
            )
            assert not sent.crashed and sent.status in {200, 404}, (served, sent)
            if sent.status == 200:
                assert served == str(good) and sent.body == b"\x89PNG good", served
            answers.clear()

    run(tmp_path, test)


def test_any_review_a_host_answers_is_no_500_and_no_skipped_open(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Whatever a host answers for a change's review (fields of the wrong type, a
    revision that isn't a number), reading, opening and accepting it answer, and an
    Accept of a change with notes never reaches the host before it is opened."""
    rng = random.Random(11)

    async def test(f: Fixture) -> None:
        token, _ = pair(f.store, "phone", SCOPE_SETS["decide"])
        post = [
            (b"host", LOCAL.encode()),
            (b"origin", ORIGIN.encode()),
            (b"x-joinery-remote", b"1"),
            (b"cookie", f"{COOKIE}={token}".encode()),
        ]
        preview: dict[str, Any] = {}
        reached: list[dict[str, Any]] = []

        async def host(_host: Any, payload: dict[str, Any]) -> dict[str, Any]:
            if payload.get("op") == "review":
                return {"ok": True, "preview": preview}
            reached.append(payload["action"])
            return {"ok": True, "text": ""}

        monkeypatch.setattr(server_module, "request_host", host)
        accept = json.dumps(
            {"kind": "decision", "transaction_id": "tx1", "accept": True}
        ).encode()
        for round_ in range(150):
            preview = {
                "kind": "file_preview",
                "transaction_id": "tx1",
                "revision": rng.choice([1, 2, "3", "abc", None, 1.5, [], 2**70]),
                "review_notes": rng.choice(
                    [[{"severity": "warn", "text": "x"}], value(rng), []]
                ),
                "done_when": value(rng),
                "failed_checks": value(rng),
            }
            f.server.previews.clear()
            f.server.opened.clear()
            base = f"/api/projects/{f.pid}/changes/tx1"
            for method, path, body in (
                ("GET", base, b""),
                ("POST", f"/api/projects/{f.pid}/actions", accept),
                ("POST", base + "/open", b"{}"),
                ("POST", f"/api/projects/{f.pid}/actions", accept),
            ):
                before = len(reached)
                sent = await raw(f.app, method, path, headers=post, body=body)
                assert not sent.crashed and sent.status < 500, (round_, preview, sent)
                if path.endswith("actions") and len(reached) > before:
                    from joinery.remote.actions import needs_opening

                    assert not needs_opening(preview) or f.server.opened, (
                        round_,
                        preview,
                    )

    run(tmp_path, test)


def test_models_name_only_their_own_files(tmp_path: Path) -> None:
    """A ``.gltf`` that names ``..``, an escaped ``..`` or an absolute path serves none
    of them, however the name is sent."""

    async def test(f: Fixture) -> None:
        _gltf_project(f.project)
        token, _ = pair(f.store, "phone", SCOPE_SETS["watch"])
        auth = [(b"host", LOCAL.encode()), (b"cookie", f"{COOKIE}={token}".encode())]
        listed = await raw(f.app, "GET", f"/api/projects/{f.pid}/assets", headers=auth)
        [bench] = [a for a in json.loads(listed.body)["assets"] if a["model"]]
        base = f"/api/projects/{f.pid}/assets/{bench['key']}/model/"
        served = await raw(f.app, "GET", base + "bench.bin", headers=auth)
        assert served.status == 200
        for name in (
            "../secret.png",
            "%2e%2e/secret.png",
            "%252e%252e/secret.png",
            "/etc/hosts.png",
            "..\\secret.png",
            "bench.bin\x00.png",
            "./bench.bin/../../secret.png",
            "",
        ):
            sent = await raw(f.app, "GET", base + name, headers=auth)
            assert not sent.crashed and sent.status == 404, (name, sent)
            assert b"secret" not in sent.body

    run(tmp_path, test)


def test_removed_and_unlisted_projects_are_out_of_reach(tmp_path: Path) -> None:
    """A project taken off the list, one whose folder lost project.godot, and one never
    listed answer nothing once no host has it open."""

    async def test(f: Fixture) -> None:
        from joinery.remote.paths import project_id, remember

        token, _ = pair(f.store, "phone", SCOPE_SETS["decide"])
        auth = [(b"host", LOCAL.encode()), (b"cookie", f"{COOKIE}={token}".encode())]
        post = [*auth, (b"origin", ORIGIN.encode()), (b"x-joinery-remote", b"1")]
        closed = tmp_path / "closed"
        (closed / "art").mkdir(parents=True)
        (closed / "project.godot").write_text("")
        (closed / "art/a.png").write_bytes(b"\x89PNG")
        remember(closed, "claude", f.home)
        pid = project_id(closed)
        assert (
            await raw(f.app, "GET", f"/api/projects/{pid}/assets", headers=auth)
        ).status == 200
        forgot = await raw(
            f.app, "POST", f"/api/projects/{pid}/forget", headers=post, body=b"{}"
        )
        assert forgot.status == 200
        for route in ("assets", "chats", "events"):
            gone = await raw(f.app, "GET", f"/api/projects/{pid}/{route}", headers=auth)
            assert gone.status == 404, (route, gone)
        remember(closed, "claude", f.home)
        (closed / "project.godot").unlink()
        unlisted = await raw(f.app, "GET", f"/api/projects/{pid}/assets", headers=auth)
        assert unlisted.status == 404
        never = project_id(tmp_path / "never")
        assert (
            await raw(f.app, "GET", f"/api/projects/{never}/chats", headers=auth)
        ).status == 404
        listed = await raw(f.app, "GET", "/api/projects", headers=auth)
        assert (
            pid not in listed.body.decode() and str(closed) not in listed.body.decode()
        )

    run(tmp_path, test)


def test_text_utf8_cannot_carry_never_reaches_the_host(tmp_path: Path) -> None:
    """JSON lets a message carry a lone surrogate; the chat's own record (UTF-8)
    can't hold one, so the door refuses it."""

    async def test(f: Fixture) -> None:
        token, _ = pair(f.store, "phone", SCOPE_SETS["decide"])
        post = [
            (b"host", LOCAL.encode()),
            (b"origin", ORIGIN.encode()),
            (b"x-joinery-remote", b"1"),
            (b"cookie", f"{COOKIE}={token}".encode()),
        ]
        for body in (
            b'{"kind": "prompt", "text": "hi \\ud800"}',
            b'{"kind": "chat_task", "text": "hi", "chat_id": "\\udfff"}',
            b'{"kind": "origin_record", "paths": ["art/\\ud800.png"], "sha256": "a"}',
        ):
            sent = await raw(
                f.app, "POST", f"/api/projects/{f.pid}/actions", headers=post, body=body
            )
            assert sent.status == 403 and not sent.crashed, (body, sent)
        assert f.actions == []

    run(tmp_path, test)


def test_project_files_nested_too_deep_are_skipped(tmp_path: Path) -> None:
    """A ``.gltf`` or a change's journal nested thousands deep (any agent can write
    one into the project) leaves the asset list and its details answering."""

    async def test(f: Fixture) -> None:
        _gltf_project(f.project)
        deep = "[" * 50_000 + "]" * 50_000
        (f.project / "art/models/bench.gltf").write_text('{"buffers": ' + deep + "}")
        journal = f.project / ".joinery/transactions/tx1/journal.json"
        journal.write_text('{"changes": ' + deep + "}")
        token, _ = pair(f.store, "phone", SCOPE_SETS["watch"])
        auth = [(b"host", LOCAL.encode()), (b"cookie", f"{COOKIE}={token}".encode())]
        listed = await raw(f.app, "GET", f"/api/projects/{f.pid}/assets", headers=auth)
        assert listed.status == 200 and not listed.crashed, listed
        items = json.loads(listed.body)["assets"]
        for item in items:
            base = f"/api/projects/{f.pid}/assets/{item['key']}"
            for path in (base, base + "/model/bench.bin", base + "/model/bench.gltf"):
                sent = await raw(f.app, "GET", path, headers=auth)
                assert not sent.crashed and sent.status in {200, 404}, (path, sent)

    run(tmp_path, test)


def test_an_unreadable_file_never_names_its_path(tmp_path: Path) -> None:
    """A file the server may not read (a lock, a saved chat) answers without the
    system's error text, which names the file's path on this machine."""

    async def test(f: Fixture) -> None:
        token, _ = pair(f.store, "phone", SCOPE_SETS["watch"])
        auth = [(b"host", LOCAL.encode()), (b"cookie", f"{COOKIE}={token}".encode())]
        lock = f.project / "joinery.lock"
        lock.write_text("")
        chat = f.project / ".joinery/chats" / f"{CHAT_ID}.jsonl"
        chat.parent.mkdir(parents=True, exist_ok=True)
        chat.write_text('{"type": "chat"}\n')
        lock.chmod(0)
        chat.chmod(0)
        try:
            for path in ("assets", f"chats/{CHAT_ID}"):
                sent = await raw(
                    f.app, "GET", f"/api/projects/{f.pid}/{path}", headers=auth
                )
                assert not sent.crashed and sent.status in {200, 404}, (path, sent)
                assert str(f.project) not in sent.body.decode(), (path, sent.body)
        finally:
            lock.chmod(0o600)
            chat.chmod(0o600)

    run(tmp_path, test)


def test_a_failed_open_never_names_a_path(tmp_path: Path) -> None:
    async def test(f: Fixture) -> None:
        from joinery.remote.paths import project_id, remember

        closed = tmp_path / "closed"
        closed.mkdir()
        (closed / "project.godot").write_text("")
        remember(closed, "claude", f.home)

        class Failing:
            async def ensure_host(self, project: Path) -> None:
                raise FileNotFoundError(2, "No such file or directory", str(project))

        f.server.launcher = Failing()  # type: ignore[assignment]
        token, _ = pair(f.store, "phone", SCOPE_SETS["chat"])
        sent = await raw(
            f.app,
            "POST",
            f"/api/projects/{project_id(closed)}/open",
            headers=[
                (b"host", LOCAL.encode()),
                (b"origin", ORIGIN.encode()),
                (b"x-joinery-remote", b"1"),
                (b"cookie", f"{COOKIE}={token}".encode()),
            ],
            body=b"{}",
        )
        assert sent.status == 409 and str(closed) not in sent.body.decode(), sent

    run(tmp_path, test)


CHAT_ID = "20260101-000000-abcdef"
ENTRY_FIELDS = (
    "text",
    "group_id",
    "ways",
    "picked",
    "title",
    "state",
    "task_id",
    "transaction_id",
    "summary",
    "outcome",
)


@pytest.mark.parametrize("seed", range(3))
def test_saved_chats_and_project_files_of_any_shape(tmp_path: Path, seed: int) -> None:
    """A saved chat, a change's journal, a ``.gltf`` and ``joinery.lock`` hold whatever
    an agent or a damaged write left in them: the chat list, a chat, the assets and an
    asset's details answer, never a 500, and never name a path on this machine."""
    from joinery.chats import ENTRY_TYPES

    rng = random.Random(seed)

    async def test(f: Fixture) -> None:
        _gltf_project(f.project)
        token, _ = pair(f.store, "phone", SCOPE_SETS["watch"])
        auth = [(b"host", LOCAL.encode()), (b"cookie", f"{COOKIE}={token}".encode())]
        chats = f.project / ".joinery/chats"
        chats.mkdir(parents=True, exist_ok=True)
        journal = f.project / ".joinery/transactions/tx1/journal.json"
        problems: list[str] = []
        for round_ in range(40):
            meta: dict[str, Any] = {"type": "chat", "id": CHAT_ID, "title": value(rng)}
            entries = [{"type": "user", "text": word(rng)}]
            for _ in range(rng.randint(1, 8)):
                entry: dict[str, Any] = {"type": rng.choice(sorted(ENTRY_TYPES))}
                for name in rng.sample(ENTRY_FIELDS, rng.randint(1, 4)):
                    entry[name] = value(rng)
                entries.append(entry)
            lines = [json.dumps(item, allow_nan=True) for item in (meta, *entries)]
            (chats / f"{CHAT_ID}.jsonl").write_text("\n".join(lines) + "\n")
            journal.write_text(
                json.dumps(
                    {
                        "id": value(rng),
                        "summary": value(rng),
                        "decided": value(rng),
                        "changes": rng.choice(
                            [value(rng), [{"path": "art/models/bench.gltf"}]]
                        ),
                    },
                    allow_nan=True,
                )
            )
            (f.project / "art/models/bench.gltf").write_text(
                json.dumps(
                    {
                        "buffers": rng.choice(
                            [value(rng), [{"uri": value(rng)}, {"uri": "bench.bin"}]]
                        ),
                        "images": value(rng),
                    },
                    allow_nan=True,
                )
            )
            (f.project / "joinery.lock").write_text(
                rng.choice(
                    [
                        "asset = 5\n",
                        'asset = "x"\n',
                        '[[asset]]\npath = "art/models/bench.gltf"\ngenerative = 1\n',
                        "a = " + "[" * 3000 + "]" * 3000 + "\n",
                        "not toml {",
                    ]
                )
            )
            routes = [
                f"/api/projects/{f.pid}/chats",
                f"/api/projects/{f.pid}/chats/{CHAT_ID}",
                f"/api/projects/{f.pid}/assets",
            ]
            for path in routes:
                sent = await raw(f.app, "GET", path, headers=auth)
                problems += _check(f, sent, f"#{round_} {path}", Devices())
            f.server.shelf = type(f.server.shelf)()
            listed = await raw(f.app, "GET", routes[2], headers=auth)
            problems += _check(f, listed, f"#{round_} fresh assets", Devices())
            if listed.status != 200:
                continue
            for item in json.loads(listed.body).get("assets", []):
                base = f"/api/projects/{f.pid}/assets/{item['key']}"
                for path in (base, base + "/model/bench.bin", base + "/picture"):
                    sent = await raw(f.app, "GET", path, headers=auth)
                    problems += _check(f, sent, f"#{round_} {path}", Devices())
        assert not problems, "\n".join(problems[:20])

    run(tmp_path, test)
