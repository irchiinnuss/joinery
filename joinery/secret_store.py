"""Secrets in the OS keychain, with the private 0600 file as the fallback.

Add-on settings marked secret (joinery.addons) and API connection keys
(joinery.api_profiles) go to the operating system's own store when there is
one, and to their existing private file (0600, ACL on Windows) when there
isn't:

* macOS: the login Keychain, through ``security``. The secret is never in
  argv: it is written as one ``add-generic-password`` line on stdin to
  ``security -i`` (the command's interactive mode), hex-encoded so no quoting
  can break it, and read back with ``find-generic-password -w`` on stdout.
* Linux: the Secret Service (GNOME Keyring, KWallet), through libsecret's
  ``secret-tool``, which reads the secret from stdin.

No new Python dependency: both are the platform's own tools, and Joinery's
dependency rules ask every package to be pinned and hashed. Every write is read
back before it counts, so a store that silently fails falls back to the file.

``JOINERY_SECRET_STORE=file`` forces the file (the test suite sets it, so tests
never touch a real keychain); ``keychain`` or unset uses one when available.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from typing import Protocol

SERVICE = "joinery"
LABEL = "Joinery"
_TIMEOUT = 15


class SecretStoreError(RuntimeError):
    """The keychain refused or isn't reachable; callers fall back to the file."""


class Backend(Protocol):
    name: str

    def get(self, account: str) -> str | None: ...

    def set(self, account: str, value: str) -> None: ...

    def delete(self, account: str) -> None: ...


def _encode(value: str) -> str:
    return value.encode("utf-8").hex()


def _decode(text: str) -> str:
    try:
        return bytes.fromhex(text.strip()).decode("utf-8")
    except ValueError as exc:
        raise SecretStoreError("The keychain entry isn't one Joinery wrote.") from exc


def _safe(account: str) -> str:
    if not account or any(not (c.isalnum() or c in ":._-") for c in account):
        raise SecretStoreError(f"Unusable keychain account name: {account!r}")
    return account


def _run(argv: list[str], stdin: str = "") -> subprocess.CompletedProcess[str]:
    try:
        return subprocess.run(
            argv,
            input=stdin,
            capture_output=True,
            text=True,
            timeout=_TIMEOUT,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise SecretStoreError(f"{argv[0]} didn't answer: {exc}") from exc


class MacKeychain:
    name = "macOS Keychain"

    def get(self, account: str) -> str | None:
        done = _run(
            [
                "security",
                "find-generic-password",
                "-a",
                _safe(account),
                "-s",
                SERVICE,
                "-w",
            ]
        )
        if done.returncode == 44:  # errSecItemNotFound
            return None
        if done.returncode != 0:
            raise SecretStoreError("The Keychain refused the read.")
        return _decode(done.stdout)

    def set(self, account: str, value: str) -> None:
        line = (
            f'add-generic-password -U -a "{_safe(account)}" -s "{SERVICE}" '
            f'-l "{LABEL}" -w "{_encode(value)}"\n'
        )
        _run(["security", "-i"], stdin=line)
        if self.get(account) != value:  # -i exits 0 even when a line fails
            raise SecretStoreError("The Keychain didn't keep the secret.")

    def delete(self, account: str) -> None:
        _run(
            ["security", "delete-generic-password", "-a", _safe(account), "-s", SERVICE]
        )


class SecretService:
    name = "Secret Service"

    def get(self, account: str) -> str | None:
        done = _run(
            ["secret-tool", "lookup", "service", SERVICE, "account", _safe(account)]
        )
        if done.returncode != 0 or not done.stdout.strip():
            return None
        return _decode(done.stdout)

    def set(self, account: str, value: str) -> None:
        done = _run(
            [
                "secret-tool",
                "store",
                "--label",
                LABEL,
                "service",
                SERVICE,
                "account",
                _safe(account),
            ],
            stdin=_encode(value),
        )
        if done.returncode != 0 or self.get(account) != value:
            raise SecretStoreError("The Secret Service didn't keep the secret.")

    def delete(self, account: str) -> None:
        _run(["secret-tool", "clear", "service", SERVICE, "account", _safe(account)])


def backend() -> Backend | None:
    """The keychain to use, or None for the private file."""
    choice = os.environ.get("JOINERY_SECRET_STORE", "").strip().lower()
    if choice == "file":
        return None
    if sys.platform == "darwin" and shutil.which("security"):
        return MacKeychain()
    if (
        sys.platform.startswith("linux")
        and shutil.which("secret-tool")
        and os.environ.get("DBUS_SESSION_BUS_ADDRESS")
    ):
        return SecretService()
    return None


def get(account: str) -> str | None:
    """The secret from the keychain; None when it has none or there is no keychain."""
    store = backend()
    if store is None:
        return None
    try:
        return store.get(account)
    except SecretStoreError:
        return None


def put(account: str, value: str) -> bool:
    """Keep a secret in the keychain. False means the caller keeps it in its file."""
    store = backend()
    if store is None:
        return False
    try:
        store.set(account, value)
    except SecretStoreError:
        return False
    return True


def delete(account: str) -> None:
    store = backend()
    if store is None:
        return
    try:
        store.delete(account)
    except SecretStoreError:
        pass
