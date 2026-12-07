"""Paired devices, pairing codes and the server's settings, in the per-user directory.

Only SHA-256 hashes of device tokens and pairing codes are stored. A device token is
256 random bits, handed to the phone once; a pairing code is 10 characters (about 49
bits), single use, valid for 5 minutes, and useless without the confirmation on the
machine. Five wrong codes within 10 minutes stop every code waiting to be used (a new
one is made at the machine, which says why); nobody is locked out. Every process (the server, the
CLI, the editor's Settings page through the CLI) reads and writes the same file under a
lock, so a revoke takes effect on the server's next request.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import secrets
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from joinery.platform_support import lock_file, private_file, unlock_file
from joinery.remote.actions import SCOPES
from joinery.remote.paths import (
    home_path,
    kept_private,
    read_json,
    remote_home,
    write_private_json,
)

VERSION = 1
#: Crockford-like: no I, L, O, U, 0 or 1, so a code read aloud is typed right.
CODE_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789"
CODE_LENGTH = 10
PAIR_SECONDS = 5 * 60
MAX_FAILURES = 5
#: The window wrong codes are counted in.
FAILURE_SECONDS = 10 * 60
UNUSED_DAYS = 30
ABSOLUTE_DAYS = 90
DEFAULT_PORT = 47615
DEFAULT_SCOPES: tuple[str, ...] = SCOPES
#: How often a device's "last seen" is written at most (seconds).
SEEN_EVERY = 60
NAME_LIMIT = 60
DAY = 86_400
#: The longest a device may last (`joinery remote expiry`).
MAX_DAYS = 365
#: How long a write waits for another process's (seconds).
LOCK_SECONDS = 5.0


class PairRefused(ValueError):
    """A pairing attempt that fails: wrong or used code, expired, or locked."""


def digest(secret: str) -> str:
    # surrogatepass: JSON can carry a lone surrogate ("\ud800"), which UTF-8 can't.
    return hashlib.sha256(secret.encode("utf-8", "surrogatepass")).hexdigest()


def same(stored: Any, wanted: str) -> bool:
    """A stored hash equals ``wanted``, in constant time. As bytes: a damaged file's
    non-ASCII text can't make compare_digest raise."""
    held = (stored if isinstance(stored, str) else "").encode("utf-8", "surrogatepass")
    return secrets.compare_digest(held, wanted.encode())


def normal_code(code: str) -> str:
    """A typed code as stored: letters and digits only, upper case."""
    return "".join(ch for ch in code.upper() if ch.isalnum())


def shown_code(code: str) -> str:
    """``ABCDEFGHJK`` as ``ABCDE-FGHJK``."""
    return code[:5] + "-" + code[5:]


def device_name(name: str) -> str:
    """A device name as shown: one line, printable, at most 60 characters."""
    clean = " ".join("".join(ch for ch in name if ch.isprintable()).split())
    return clean[:NAME_LIMIT] or "Phone"


def public(device: dict[str, Any], now: float | None = None) -> dict[str, Any]:
    """A device as the CLI and the Settings page show it: never its token hash."""
    now = time.time() if now is None else now
    hidden = {"token_sha256", "push"}
    shown = {k: v for k, v in device.items() if k not in hidden}
    # Whether it hears pushes; never its endpoint or keys.
    shown["push"] = len(device.get("push", []))
    shown["state"] = state_of(device, now)
    return shown


def number(value: Any, default: float = 0.0) -> float:
    """``value`` as a finite number, else ``default``: a damaged state file's "abc",
    null or NaN never raises, and a device whose times can't be read has expired."""
    if isinstance(value, bool):
        return default
    try:
        found = float(value)
    except (TypeError, ValueError, OverflowError):
        return default
    # Not NaN (NaN < inf is false) and not infinite.
    return found if abs(found) < float("inf") else default


def state_of(device: dict[str, Any], now: float) -> str:
    if device.get("revoked_at"):
        return "revoked"
    if now >= number(device.get("expires_at")):
        return "expired"
    unused = number(device.get("unused_days", UNUSED_DAYS)) * DAY
    if now >= number(device.get("last_seen", device.get("created"))) + unused:
        return "expired"
    return "active"


def _dicts(value: Any) -> tuple[list[dict[str, Any]], bool]:
    """The dicts of a list, and whether anything else was there."""
    if not isinstance(value, list):
        return [], value is not None
    kept = [item for item in value if isinstance(item, dict)]
    return kept, len(kept) != len(value)


def _strings(value: Any) -> bool:
    return isinstance(value, list) and all(isinstance(item, str) for item in value)


def sound(data: Any) -> tuple[dict[str, Any], bool]:
    """``data`` as a state every reader can walk (lists of dicts, a device's scopes and
    projects lists of names), and whether anything had to be put right. A device whose
    scopes can't be read may do nothing; one whose projects can't be read reaches none."""
    damaged = not isinstance(data, dict) or data.get("version") != VERSION
    state: dict[str, Any] = dict(data) if isinstance(data, dict) and not damaged else {}
    state["version"] = VERSION
    for name in ("devices", "pairings", "requests"):
        state[name], wrong = _dicts(state.get(name, []))
        damaged |= wrong
    for device in state["devices"]:
        if not isinstance(device.get("id"), str) or not device["id"]:
            device["id"], damaged = "d_" + secrets.token_hex(6), True
        if not isinstance(device.get("name"), str):
            device["name"], damaged = "Phone", True
        scopes = device.get("scopes", [])
        if not _strings(scopes) or any(s not in SCOPES for s in scopes):
            # Never read a scope out of a string ("decide" in "undecided").
            kept = [s for s in SCOPES if s in scopes] if _strings(scopes) else []
            device["scopes"], damaged = kept, True
        if not _strings(device.get("projects", [])):
            device["projects"], damaged = ["-"], True
        device["push"], wrong = _dicts(device.get("push", []))
        damaged |= wrong
    for request in state["requests"]:
        if not _strings(request.get("scopes", [])):
            request["scopes"], damaged = [], True
    for pairing in state["pairings"]:
        if not _strings(pairing.get("scopes", [])):
            pairing["scopes"], damaged = [], True
    lockout = state.get("lockout", {"failures": [], "until": 0})
    if not isinstance(lockout, dict) or not isinstance(
        lockout.get("failures", []), list
    ):
        lockout, damaged = {"failures": [], "until": 0}, True
    state["lockout"] = lockout
    config = state.get("config", {})
    if not isinstance(config, dict):
        config, damaged = {}, True
    state["config"] = config
    cleaned = _utf8(state)
    return cleaned, damaged or cleaned != state


def _utf8(value: Any) -> Any:
    """``value`` with every lone surrogate (JSON's "\\ud800") made U+FFFD, so whatever
    is read can be sent as UTF-8."""
    if isinstance(value, str):
        return value.encode("utf-8", "surrogatepass").decode("utf-8", "replace")
    if isinstance(value, list):
        return [_utf8(item) for item in value]
    if isinstance(value, dict):
        return {_utf8(k): _utf8(v) for k, v in value.items()}
    return value


def enabled(home: Path | None = None) -> bool:
    """Whether Remote is on (Settings → Remote, ``joinery remote start``): only then do
    chat hosts open their channel. Never creates anything."""
    data = read_json((home or home_path()) / "devices.json")
    config = data.get("config") if isinstance(data, dict) else None
    return bool(isinstance(config, dict) and config.get("enabled"))


class Store:
    """The per-user remote state file (``devices.json``)."""

    def __init__(self, home: Path | None = None) -> None:
        self.home = (
            kept_private(home) if home and home.is_dir() else (home or remote_home())
        )
        self.path = self.home / "devices.json"
        self.lock_path = self.home / "devices.lock"

    # --- File ---------------------------------------------------------------------------

    def read(self) -> dict[str, Any]:
        try:
            return self._load()[0]
        except OSError:
            # Unreadable (a folder in its place, no permission): nobody is paired.
            return sound({})[0]

    def _load(self) -> tuple[dict[str, Any], bytes | None]:
        """The state, and the file's bytes when it is damaged (not JSON, cut short,
        another version, or with parts of the wrong type), so they can be kept.
        OSError when it is there but can't be read: it is never written over then."""
        try:
            raw = self.path.read_bytes()
        except FileNotFoundError:
            return sound({})[0], None
        try:
            data = json.loads(raw)
        except (ValueError, RecursionError):
            data = None
        state, damaged = sound(data)
        # An empty file holds nothing to keep.
        return state, raw if damaged and raw.strip() else None

    @contextlib.contextmanager
    def edit(self) -> Iterator[dict[str, Any]]:
        """The state under the lock; written back when the block ends without error.
        A damaged file is never written over unkept: its bytes go beside it first
        (``devices.json.damaged-<time>``) and the audit log says so."""
        created = not self.lock_path.exists()
        with self.lock_path.open("a+b") as stream:
            if created:
                private_file(self.lock_path)
            # The lock never blocks: wait a little for another writer (the server's
            # touch, the CLI's revoke) instead of failing beside it.
            deadline = time.monotonic() + LOCK_SECONDS
            while True:
                try:
                    lock_file(stream)
                    break
                except BlockingIOError:
                    if time.monotonic() >= deadline:
                        raise
                    time.sleep(0.01)
            try:
                data, damaged = self._load()
                yield data
                if damaged:
                    self._keep_damaged(damaged)
                write_private_json(self.path, data)
            finally:
                unlock_file(stream)

    def _keep_damaged(self, raw: bytes) -> None:
        kept = self.home / f"devices.json.damaged-{time.time_ns()}"
        descriptor = os.open(kept, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "wb") as stream:
            stream.write(raw)
        private_file(kept)
        from joinery.remote import audit

        audit.record(
            "store",
            "error",
            home=self.home,
            reason=f"devices.json was damaged; kept as {kept.name}",
        )

    # --- Settings -----------------------------------------------------------------------

    def config(self) -> dict[str, Any]:
        config = dict(self.read()["config"])
        config.setdefault("port", DEFAULT_PORT)
        config.setdefault("origin", "")
        config.setdefault("unused_days", UNUSED_DAYS)
        config.setdefault("absolute_days", ABSOLUTE_DAYS)
        return config

    def set_config(self, **values: Any) -> dict[str, Any]:
        with self.edit() as data:
            data["config"].update(values)
        return self.config()

    # --- Pairing ------------------------------------------------------------------------

    def new_code(
        self, scopes: tuple[str, ...] = DEFAULT_SCOPES, now: float | None = None
    ) -> dict[str, Any]:
        """A fresh pairing code: ``{pairing_id, code, expires}``. Shown once, kept hashed."""
        now = time.time() if now is None else now
        unknown = [s for s in scopes if s not in SCOPES]
        if unknown or not scopes:
            raise ValueError("Scopes are watch, chat and decide.")
        code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))
        pairing = {
            "id": "p_" + secrets.token_hex(6),
            "code_sha256": digest(code),
            "created": now,
            "expires": now + PAIR_SECONDS,
            "scopes": list(scopes),
            "used": False,
        }
        with self.edit() as data:
            data["pairings"] = [
                p for p in data["pairings"] if number(p.get("expires")) > now
            ]
            data["pairings"].append(pairing)
        return {
            "pairing_id": pairing["id"],
            "code": shown_code(code),
            "expires": pairing["expires"],
            "scopes": list(scopes),
        }

    def pairing_state(self, pairing_id: str, now: float | None = None) -> str:
        """``waiting`` (the code may be used), ``used``, ``expired``, ``stopped`` (too
        many wrong codes were tried while it waited) or ``unknown``."""
        now = time.time() if now is None else now
        for pairing in self.read()["pairings"]:
            if pairing.get("id") != pairing_id:
                continue
            if pairing.get("stopped"):
                return "stopped"
            if pairing.get("used"):
                return "used"
            return "expired" if number(pairing.get("expires")) <= now else "waiting"
        return "unknown"

    def redeem(
        self,
        code: str,
        name: str,
        platform: str,
        token_sha256: str,
        secret_sha256: str,
        peer: str = "",
        now: float | None = None,
    ) -> dict[str, Any]:
        """A phone posted ``code``: a request that waits for the machine's confirmation.

        Raises :class:`PairRefused` for a wrong, used, stopped or expired code. Every
        refusal counts: at MAX_FAILURES within FAILURE_SECONDS, every code still waiting
        is stopped, so guessing gains nothing, and nobody is locked out of a new one."""
        now = time.time() if now is None else now
        wanted = digest(normal_code(code))
        with self.edit() as data:
            lockout = data["lockout"]
            match = next(
                (p for p in data["pairings"] if same(p.get("code_sha256"), wanted)),
                None,
            )
            if (
                match is None
                or match.get("used")
                or match.get("stopped")
                or number(match.get("expires")) <= now
            ):
                failures = [
                    number(t)
                    for t in lockout.get("failures", [])
                    if number(t) > now - FAILURE_SECONDS
                ]
                failures.append(now)
                lockout["failures"] = failures
                if len(failures) >= MAX_FAILURES:
                    for pairing in data["pairings"]:
                        if (
                            not pairing.get("used")
                            and number(pairing.get("expires")) > now
                        ):
                            pairing["stopped"] = now
                    lockout["failures"] = []
                    lockout["stopped_at"] = now
                reason = (
                    "That code was stopped after too many wrong codes. Make a new one "
                    "at the machine."
                    if match is not None and match.get("stopped")
                    else "That code was already used."
                    if match is not None and match.get("used")
                    else "That code has expired. Make a new one at the machine."
                    if match is not None
                    else "That code isn't right."
                )
                # Raising would discard the counted failure: keep it, then refuse.
                data["_refused"] = reason
            else:
                match["used"] = True
                request = {
                    "id": "r_" + secrets.token_hex(8),
                    "pairing_id": str(match.get("id", "")),
                    "name": device_name(name),
                    "platform": device_name(platform) if platform else "",
                    "peer": peer[:100],
                    "scopes": list(match.get("scopes", DEFAULT_SCOPES)),
                    "token_sha256": token_sha256,
                    "secret_sha256": secret_sha256,
                    "state": "waiting",
                    "created": now,
                    "expires": now + PAIR_SECONDS,
                }
                data["requests"] = [
                    r
                    for r in data["requests"]
                    if number(r.get("expires")) > now - PAIR_SECONDS
                ]
                data["requests"].append(request)
                data["_request"] = request
            refused = data.pop("_refused", "")
            made = data.pop("_request", None)
        if refused:
            raise PairRefused(refused)
        assert made is not None
        return {k: v for k, v in made.items() if not k.endswith("_sha256")}

    def requests(
        self, pairing_id: str = "", now: float | None = None
    ) -> list[dict[str, Any]]:
        """Pairing requests waiting for the machine's Allow or Deny."""
        now = time.time() if now is None else now
        return [
            {k: v for k, v in r.items() if not k.endswith("_sha256")}
            for r in self.read()["requests"]
            if r.get("state") == "waiting"
            and number(r.get("expires")) > now
            and (not pairing_id or r.get("pairing_id") == pairing_id)
        ]

    def answer(
        self, request_id: str, allow: bool, now: float | None = None
    ) -> dict[str, Any]:
        """The machine's Allow or Deny. Allow makes the device; returns the request."""
        now = time.time() if now is None else now
        with self.edit() as data:
            request = next(
                (r for r in data["requests"] if r.get("id") == request_id), None
            )
            if request is None or request.get("state") != "waiting":
                raise ValueError("That pairing request is no longer waiting.")
            if number(request.get("expires")) <= now:
                request["state"] = "expired"
                data["_expired"] = True
            elif allow:
                config = data["config"]
                device = {
                    "id": "d_" + secrets.token_hex(6),
                    "name": device_name(str(request.get("name", ""))),
                    "platform": request.get("platform", ""),
                    "scopes": list(request.get("scopes", DEFAULT_SCOPES)),
                    "projects": [],
                    "token_sha256": str(request.get("token_sha256", "")),
                    "created": now,
                    "last_seen": now,
                    "last_action": "",
                    "unused_days": number(config.get("unused_days"), UNUSED_DAYS),
                    "expires_at": now
                    + number(config.get("absolute_days"), ABSOLUTE_DAYS) * DAY,
                    "revoked_at": 0,
                }
                data["devices"].append(device)
                request["state"] = "allowed"
                request["device_id"] = device["id"]
            else:
                request["state"] = "denied"
            expired = data.pop("_expired", False)
            answered = {k: v for k, v in request.items() if not k.endswith("_sha256")}
        if expired:
            raise ValueError("That pairing request expired. Make a new code.")
        return answered

    def request_state(self, request_id: str, secret: str) -> dict[str, Any]:
        """What the phone that made ``request_id`` (and holds ``secret``) may know."""
        for request in self.read()["requests"]:
            if request.get("id") != request_id:
                continue
            if not same(request.get("secret_sha256"), digest(secret)):
                break
            state = str(request.get("state", "waiting"))
            if state == "waiting" and number(request.get("expires")) <= time.time():
                state = "expired"
            return {"state": state, "device_id": str(request.get("device_id", ""))}
        return {"state": "unknown", "device_id": ""}

    # --- Devices ------------------------------------------------------------------------

    def devices(self, now: float | None = None) -> list[dict[str, Any]]:
        return [public(d, now) for d in self.read()["devices"]]

    def authenticate(
        self, token: str, now: float | None = None
    ) -> dict[str, Any] | None:
        """The active device whose token this is, else None. Marks it seen."""
        now = time.time() if now is None else now
        if not token:
            return None
        wanted = digest(token)
        for device in self.read()["devices"]:
            if same(device.get("token_sha256"), wanted):
                if state_of(device, now) != "active":
                    return None
                if now - number(device.get("last_seen")) >= SEEN_EVERY:
                    self.touch(str(device["id"]), now=now)
                return public(device, now)
        return None

    def stamp(self) -> tuple[int, int]:
        """Changes whenever the file is written (a revoke, new scopes or projects), so
        an open stream can look again at once without reading the file every time."""
        try:
            found = os.stat(self.path)
        except OSError:
            return (0, 0)
        return (found.st_mtime_ns, found.st_size)

    def device(self, device_id: str, now: float | None = None) -> dict[str, Any] | None:
        """The active device ``device_id`` as it is now, else None."""
        now = time.time() if now is None else now
        for device in self.read()["devices"]:
            if device.get("id") == device_id and state_of(device, now) == "active":
                return public(device, now)
        return None

    def active(self, device_id: str, now: float | None = None) -> bool:
        now = time.time() if now is None else now
        return any(
            d.get("id") == device_id and state_of(d, now) == "active"
            for d in self.read()["devices"]
        )

    def touch(self, device_id: str, action: str = "", now: float | None = None) -> None:
        now = time.time() if now is None else now
        with self.edit() as data:
            for device in data["devices"]:
                if device.get("id") == device_id:
                    device["last_seen"] = now
                    if action:
                        device["last_action"] = action
                        device["last_action_at"] = now

    def revoke(self, device_id: str, now: float | None = None) -> dict[str, Any]:
        now = time.time() if now is None else now
        with self.edit() as data:
            device = next(
                (d for d in data["devices"] if d.get("id") == device_id), None
            )
            if device is None:
                raise ValueError(f"No paired device {device_id}.")
            device["revoked_at"] = device.get("revoked_at") or now
            shown = public(device, now)
        return shown

    def forget_all(self) -> int:
        with self.edit() as data:
            count = len(data["devices"])
            data["devices"] = []
            data["requests"] = []
            data["pairings"] = []
        return count

    def set_scopes(self, device_id: str, scopes: list[str]) -> dict[str, Any]:
        if not scopes or any(s not in SCOPES for s in scopes):
            raise ValueError("Scopes are watch, chat and decide.")
        with self.edit() as data:
            device = next(
                (d for d in data["devices"] if d.get("id") == device_id), None
            )
            if device is None:
                raise ValueError(f"No paired device {device_id}.")
            device["scopes"] = [s for s in SCOPES if s in scopes]
            shown = public(device)
        return shown

    def set_expiry(
        self, unused_days: float | None = None, absolute_days: float | None = None
    ) -> dict[str, Any]:
        """How long devices last: unused, and in all since pairing. Applies to new
        devices and to the paired ones (an absolute limit counts from each device's
        pairing)."""
        with self.edit() as data:
            config = data["config"]
            unused = float(
                config.get("unused_days", UNUSED_DAYS)
                if unused_days is None
                else unused_days
            )
            absolute = float(
                config.get("absolute_days", ABSOLUTE_DAYS)
                if absolute_days is None
                else absolute_days
            )
            if not 1 <= unused <= MAX_DAYS or not 1 <= absolute <= MAX_DAYS:
                raise ValueError(f"Choose from 1 to {MAX_DAYS} days.")
            if unused > absolute:
                raise ValueError("Unused can't be longer than in all.")
            config["unused_days"] = unused
            config["absolute_days"] = absolute
            for device in data["devices"]:
                device["unused_days"] = unused
                device["expires_at"] = number(device.get("created")) + absolute * DAY
        return self.config()

    def set_projects(self, device_id: str, projects: list[str]) -> dict[str, Any]:
        """The projects (by id) a device may reach; an empty list means every one."""
        if any(not p or not p.isalnum() or len(p) > 64 for p in projects):
            raise ValueError(
                "Projects are given by their ids (joinery remote projects)."
            )
        with self.edit() as data:
            device = next(
                (d for d in data["devices"] if d.get("id") == device_id), None
            )
            if device is None:
                raise ValueError(f"No paired device {device_id}.")
            device["projects"] = sorted(set(projects))
            shown = public(device)
        return shown

    # --- Push subscriptions -------------------------------------------------------------

    def add_push(
        self, device_id: str, subscription: dict[str, str], kinds: list[str]
    ) -> None:
        """Keep a phone's Web Push subscription (joinery.remote.push), newest three."""
        with self.edit() as data:
            device = next(
                (d for d in data["devices"] if d.get("id") == device_id), None
            )
            if device is None:
                raise ValueError(f"No paired device {device_id}.")
            kept = [
                s
                for s in device.get("push", [])
                if s.get("endpoint") != subscription["endpoint"]
            ]
            kept.append({**subscription, "kinds": kinds, "created": time.time()})
            device["push"] = kept[-3:]

    def remove_push(self, endpoint: str, device_id: str = "") -> None:
        with self.edit() as data:
            for device in data["devices"]:
                if device_id and device.get("id") != device_id:
                    continue
                device["push"] = [
                    s for s in device.get("push", []) if s.get("endpoint") != endpoint
                ]

    def push_targets(
        self, now: float | None = None
    ) -> list[tuple[dict[str, Any], dict[str, Any]]]:
        """(device, subscription) for every active device that may watch."""
        now = time.time() if now is None else now
        return [
            (public(device, now), subscription)
            for device in self.read()["devices"]
            if state_of(device, now) == "active" and "watch" in device.get("scopes", [])
            for subscription in device.get("push", [])
        ]
