"""Shared test setup."""

from __future__ import annotations

import pytest

from joinery.agents import AGENTS, JOINERY_AGENT_ENV


@pytest.fixture(autouse=True)
def _no_remote_server(monkeypatch: pytest.MonkeyPatch) -> None:
    """Chat hosts under test never start a Joinery Remote server of their own."""
    monkeypatch.setenv("JOINERY_REMOTE_NO_SERVER", "1")
    # Nor ask the machine's own Tailscale: a test that wants it installs a fake.
    monkeypatch.setenv("JOINERY_TAILSCALE", "none")


@pytest.fixture(autouse=True)
def _own_remote_home(
    monkeypatch: pytest.MonkeyPatch, tmp_path_factory: pytest.TempPathFactory
) -> None:
    """Remote's per-user state (paired devices, the projects a phone may open) is never
    the real user's: a chat host under test would otherwise list its throwaway project
    on the user's phone. A test that sets its own home still wins."""
    monkeypatch.setenv("JOINERY_REMOTE_HOME", str(tmp_path_factory.mktemp("remote-home")))


@pytest.fixture(autouse=True)
def _no_real_keychain(monkeypatch: pytest.MonkeyPatch) -> None:
    """Secrets go to their private files under test, never this machine's own
    Keychain or Secret Service (joinery.secret_store): a test of the keychain
    path installs a fake backend itself."""
    monkeypatch.setenv("JOINERY_SECRET_STORE", "file")


@pytest.fixture(autouse=True)
def _as_the_user(monkeypatch: pytest.MonkeyPatch) -> None:
    """Tests run as the user, even inside an agent's shell: a test that wants an
    agent sets its variables itself (joinery.agents.running_agent)."""
    for name in (*JOINERY_AGENT_ENV, *(n for a in AGENTS for n in a.shell_env)):
        monkeypatch.delenv(name, raising=False)


@pytest.fixture(autouse=True)
def _no_local_images(monkeypatch: pytest.MonkeyPatch) -> None:
    """Tests never ask the local Docker which worker images it has: a worker
    runs as the platform it would be built as (joinery.worker_platform)."""
    monkeypatch.setattr("joinery.worker_platform.present", lambda _image: None)


@pytest.fixture(autouse=True)
def _checks_on_the_mount(monkeypatch: pytest.MonkeyPatch) -> None:
    """Checks run their stand-in workers on the stage itself, never on a copy in
    a real container (joinery.check_mirror): a test of the copy turns it on."""
    monkeypatch.setenv("JOINERY_CHECK_MIRROR", "0")


@pytest.fixture(autouse=True)
def _machine_is_fine(monkeypatch: pytest.MonkeyPatch) -> None:
    """The chat host never asks the real disk or Docker before a turn, and a
    worker's time-out is never this machine's free space
    (joinery.machine_health): a test of the check turns it on."""
    monkeypatch.setenv("JOINERY_MACHINE_CHECK", "off")
    monkeypatch.setattr("joinery.machine_health.MIN_FREE", 0)
