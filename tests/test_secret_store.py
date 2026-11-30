"""Secrets in the OS keychain (joinery.secret_store), with the private file as
the fallback and a move from the file on first use. The keychain is always a
fake here; the real one is never touched (conftest sets JOINERY_SECRET_STORE)."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any

import pytest

from joinery import addons, api_profiles, secret_store

EXAMPLES = Path(__file__).resolve().parents[1] / "addons" / "examples"
GENERATIVE = EXAMPLES / "generative-3d.addon.json"
FAKE = "not-a-real-key-42"


class FakeKeychain:
    name = "fake"

    def __init__(self, broken: bool = False) -> None:
        self.items: dict[str, str] = {}
        self.broken = broken

    def get(self, account: str) -> str | None:
        if self.broken:
            raise secret_store.SecretStoreError("locked")
        return self.items.get(account)

    def set(self, account: str, value: str) -> None:
        if self.broken:
            raise secret_store.SecretStoreError("locked")
        self.items[account] = value

    def delete(self, account: str) -> None:
        self.items.pop(account, None)


@pytest.fixture
def keychain(monkeypatch: pytest.MonkeyPatch) -> FakeKeychain:
    fake = FakeKeychain()
    monkeypatch.setattr(secret_store, "backend", lambda: fake)
    return fake


@pytest.fixture
def project(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    root = tmp_path / "game"
    root.mkdir()
    (root / "joinery.toml").write_text("[tools]\nenabled = []\n", encoding="utf-8")
    monkeypatch.setenv(
        "JOINERY_ADDON_SECRETS_FILE", str(tmp_path / "addon-secrets.json")
    )
    addons.install(root, GENERATIVE, "Ada", allow_example=True)
    return root


# -- add-on secrets --------------------------------------------------------------------


def test_addon_secrets_go_to_the_keychain_not_the_file(
    project: Path, keychain: FakeKeychain
) -> None:
    out = addons.configure(project, "example.generative-3d", {"api_key": FAKE})
    assert out["secrets_in"] == "keychain"
    assert any(FAKE in v for v in keychain.items.values())
    assert (
        not addons.secrets_path().exists()
        or FAKE not in addons.secrets_path().read_text()
    )
    assert addons.entry_env(project, "example.generative-3d") == {
        "EXAMPLE_3D_API_KEY": FAKE
    }
    addons.remove(project, "example.generative-3d")
    assert keychain.items == {}


def test_addon_secrets_in_the_old_file_move_to_the_keychain(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    addons.configure(project, "example.generative-3d", {"api_key": FAKE})  # file mode
    assert FAKE in addons.secrets_path().read_text(encoding="utf-8")
    fake = FakeKeychain()
    monkeypatch.setattr(secret_store, "backend", lambda: fake)
    assert addons.load_secrets(project, "example.generative-3d") == {"api_key": FAKE}
    assert FAKE not in addons.secrets_path().read_text(encoding="utf-8")
    assert any(FAKE in v for v in fake.items.values())


def test_a_locked_keychain_falls_back_to_the_private_file(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(secret_store, "backend", lambda: FakeKeychain(broken=True))
    out = addons.configure(project, "example.generative-3d", {"api_key": FAKE})
    assert out["secrets_in"] == "file"
    assert FAKE in addons.secrets_path().read_text(encoding="utf-8")
    assert (
        addons.entry_env(project, "example.generative-3d")["EXAMPLE_3D_API_KEY"] == FAKE
    )


# -- API connection keys ----------------------------------------------------------------


@pytest.fixture
def connections(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    path = tmp_path / "private/connections.json"
    monkeypatch.setenv("JOINERY_CONNECTIONS_FILE", str(path))
    monkeypatch.setattr(api_profiles.shutil, "which", lambda name: "/bin/" + name)
    monkeypatch.setattr(api_profiles, "_verify_model", lambda *_: None)
    return path


def _settings() -> dict[str, str]:
    return {
        "driver": "codex",
        "endpoint": "https://example.invalid/v1",
        "model": "test-model",
        "key": FAKE,
    }


def test_api_keys_go_to_the_keychain(connections: Path, keychain: FakeKeychain) -> None:
    profile = api_profiles.configure(_settings())
    rows = json.loads(connections.read_text())
    assert rows[0]["key"] == "" and rows[0]["key_store"] == "keychain"
    assert FAKE not in connections.read_text()
    assert keychain.items["api-profile:" + profile["id"]] == FAKE
    assert api_profiles.runtime(profile["id"])[2]["JOINERY_MODEL_API_KEY"] == FAKE


def test_api_keys_in_the_old_file_move_to_the_keychain(
    connections: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    profile = api_profiles.configure(_settings())  # file mode: key in the 0600 file
    assert FAKE in connections.read_text()
    fake = FakeKeychain()
    monkeypatch.setattr(secret_store, "backend", lambda: fake)
    assert api_profiles.list_public()[0]["authenticated"]
    assert FAKE not in connections.read_text()
    assert fake.items["api-profile:" + profile["id"]] == FAKE
    assert api_profiles.runtime(profile["id"])[2]["JOINERY_MODEL_API_KEY"] == FAKE


def test_api_keys_stay_in_the_file_without_a_keychain(connections: Path) -> None:
    api_profiles.configure(_settings())
    rows = json.loads(connections.read_text())
    assert rows[0]["key"] == FAKE and rows[0]["key_store"] == "file"


# -- the OS tools, mocked ---------------------------------------------------------------


def _recorder(monkeypatch: pytest.MonkeyPatch, store: dict[str, str]) -> list[Any]:
    calls: list[Any] = []

    def run(
        argv: list[str], input: str = "", **_: Any
    ) -> subprocess.CompletedProcess[str]:
        calls.append((argv, input))
        if argv[:2] == ["security", "-i"]:
            account = input.split('-a "')[1].split('"')[0]
            store[account] = input.split('-w "')[1].split('"')[0]
            return subprocess.CompletedProcess(argv, 0, "", "")
        if argv[:2] == ["security", "find-generic-password"]:
            account = argv[argv.index("-a") + 1]
            if account not in store:
                return subprocess.CompletedProcess(argv, 44, "", "")
            return subprocess.CompletedProcess(argv, 0, store[account] + "\n", "")
        if argv[:2] == ["secret-tool", "store"]:
            store[argv[-1]] = input
            return subprocess.CompletedProcess(argv, 0, "", "")
        if argv[:2] == ["secret-tool", "lookup"]:
            return subprocess.CompletedProcess(argv, 0, store.get(argv[-1], ""), "")
        return subprocess.CompletedProcess(argv, 0, "", "")

    monkeypatch.setattr(secret_store.subprocess, "run", run)
    return calls


@pytest.mark.parametrize(
    "backend", [secret_store.MacKeychain, secret_store.SecretService]
)
def test_the_secret_never_reaches_argv(
    monkeypatch: pytest.MonkeyPatch, backend: type[Any]
) -> None:
    store: dict[str, str] = {}
    calls = _recorder(monkeypatch, store)
    secret = 'k"ey with spaces; and $quotes'
    backend().set("addon:abc:example.x", secret)
    assert backend().get("addon:abc:example.x") == secret
    for argv, stdin in calls:
        assert all(secret not in arg for arg in argv)
        assert secret not in stdin  # hex on stdin, never the raw value either
    assert store["addon:abc:example.x"] == secret.encode().hex()


def test_the_store_is_chosen_by_platform(monkeypatch: pytest.MonkeyPatch) -> None:
    assert secret_store.backend() is None  # forced to the file under test
    monkeypatch.delenv("JOINERY_SECRET_STORE")
    monkeypatch.setattr(secret_store.shutil, "which", lambda name: "/usr/bin/" + name)
    monkeypatch.setattr(secret_store.sys, "platform", "darwin")
    assert isinstance(secret_store.backend(), secret_store.MacKeychain)
    monkeypatch.setattr(secret_store.sys, "platform", "linux")
    monkeypatch.delenv("DBUS_SESSION_BUS_ADDRESS", raising=False)
    assert secret_store.backend() is None  # no session bus, no Secret Service
    monkeypatch.setenv("DBUS_SESSION_BUS_ADDRESS", "unix:path=/run/user/1/bus")
    assert isinstance(secret_store.backend(), secret_store.SecretService)
    monkeypatch.setattr(secret_store.sys, "platform", "win32")
    assert secret_store.backend() is None


def test_odd_account_names_are_refused() -> None:
    with pytest.raises(secret_store.SecretStoreError):
        secret_store.MacKeychain().get('x" -w "steal')
