"""A custom model endpoint, per project or global, for every agent session of a chat."""

from __future__ import annotations

import asyncio
import io
import json
import os
import stat
from pathlib import Path
from typing import Any

import pytest

from bridge.acp_session import ACPSession
from bridge.claude_session import ClaudeSession
from bridge.codex_session import CodexSession
from bridge.connect_errors import ConnectError
from bridge.protocol import Prompt
from joinery import cli, custom_endpoint, secret_store

KEY = "PRIVATE_ENDPOINT_KEY"
ANTHROPIC = {
    "kind": "anthropic",
    "base_url": "http://localhost:8080/",
    "model": "local-coder",
}
OPENAI = {"kind": "openai", "base_url": "https://llm.example.com/v1", "model": "m-1"}


@pytest.fixture(autouse=True)
def private_store(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    path = tmp_path / "private/endpoints.json"
    monkeypatch.setenv("JOINERY_ENDPOINTS_FILE", str(path))
    return path


@pytest.fixture(autouse=True)
def no_model_lists(monkeypatch: pytest.MonkeyPatch) -> None:
    """Sessions don't ask a real address for its models; the fake-server tests do."""
    monkeypatch.setattr(
        custom_endpoint.endpoint_probe, "list_models", lambda *_a: {"error": "off"}
    )


@pytest.fixture
def keychain(monkeypatch: pytest.MonkeyPatch) -> dict[str, str]:
    """A fake OS keychain: what joinery.secret_store holds, by account."""
    held: dict[str, str] = {}
    monkeypatch.setattr(secret_store, "backend", lambda: object())
    monkeypatch.setattr(
        secret_store, "put", lambda a, v: held.__setitem__(a, v) is None
    )
    monkeypatch.setattr(secret_store, "get", held.get)
    monkeypatch.setattr(secret_store, "delete", lambda a: held.pop(a, None) and None)
    return held


@pytest.fixture
def project(tmp_path: Path) -> Path:
    game = tmp_path / "game"
    game.mkdir()
    (game / "project.godot").write_text("")
    return game


# --- Storage -------------------------------------------------------------------------


def test_round_trip_without_a_keychain(project: Path, private_store: Path) -> None:
    saved = custom_endpoint.set_endpoint(project, "project", ANTHROPIC)
    assert saved.model_dump() == {
        "kind": "anthropic",
        "base_url": "http://localhost:8080",
        "model": "local-coder",
        "has_key": False,
        "preset": None,
    }
    assert custom_endpoint.get(project, "project") == saved
    shown = custom_endpoint.show(project)
    assert shown["project"] == saved.model_dump() and shown["global"] is None
    assert shown["effective"] == "project" and shown["keychain"] is False
    data = json.loads(private_store.read_text())
    assert data == {
        "global": None,
        "projects": {str(project.resolve()): shown["project"]},
    }
    if os.name != "nt":
        assert stat.S_IMODE(private_store.stat().st_mode) == 0o600


def test_a_key_needs_a_keychain(project: Path, private_store: Path) -> None:
    with pytest.raises(ValueError, match="No keychain"):
        custom_endpoint.set_endpoint(project, "project", {**ANTHROPIC, "key": KEY})
    assert not private_store.exists()


def test_the_key_lives_only_in_the_keychain(
    project: Path, private_store: Path, keychain: dict[str, str]
) -> None:
    saved = custom_endpoint.set_endpoint(project, "project", {**ANTHROPIC, "key": KEY})
    assert saved.has_key
    assert KEY not in private_store.read_text()
    name = custom_endpoint.account("project", project)
    assert name.startswith("endpoint:project:") and len(name.split(":")[-1]) == 16
    assert keychain == {name: KEY}
    # Kept when asked, for the same address.
    again = custom_endpoint.set_endpoint(
        project, "project", {**ANTHROPIC, "model": "other", "keep_key": True}
    )
    assert again.has_key and keychain == {name: KEY}
    # Never carried to a new address.
    with pytest.raises(ValueError, match="enter its key again"):
        custom_endpoint.set_endpoint(project, "project", {**OPENAI, "keep_key": True})
    # "" removes it.
    custom_endpoint.set_endpoint(project, "project", {**ANTHROPIC, "key": ""})
    assert keychain == {}


def test_the_project_overrides_global(
    project: Path, tmp_path: Path, keychain: dict[str, str]
) -> None:
    other = tmp_path / "other"
    other.mkdir()
    custom_endpoint.set_endpoint(project, "global", {**OPENAI, "key": "g"})
    assert custom_endpoint.effective(other) == (
        "global",
        custom_endpoint.get(other, "global"),
    )
    custom_endpoint.set_endpoint(project, "project", ANTHROPIC)
    found = custom_endpoint.effective(project)
    assert found is not None and found[0] == "project"
    assert found[1].model == "local-coder"
    assert custom_endpoint.show(other)["effective"] == "global"
    assert keychain == {"endpoint:global": "g"}


def test_clear_removes_the_endpoint_and_its_key(
    project: Path, keychain: dict[str, str]
) -> None:
    custom_endpoint.set_endpoint(project, "project", {**ANTHROPIC, "key": KEY})
    custom_endpoint.set_endpoint(project, "global", {**OPENAI, "key": "g"})
    custom_endpoint.clear(project, "project")
    assert custom_endpoint.get(project, "project") is None
    assert keychain == {"endpoint:global": "g"}
    custom_endpoint.clear(project, "global")
    assert custom_endpoint.effective(project) is None and keychain == {}


@pytest.mark.parametrize(
    ("change", "words"),
    [
        ({"kind": "gemini"}, "anthropic or openai"),
        ({"base_url": "ftp://host"}, "http"),
        ({"base_url": "https://user:pw@host"}, "password"),
        ({"base_url": "https://host/?key=1"}, "query"),
        ({"base_url": "https://ho st"}, "spaces"),
        ({"base_url": "https://h/" + "a" * 500}, "500"),
        ({"base_url": ""}, "HTTP"),
        ({"model": ""}, "model"),
        ({"model": "a" * 121}, "120"),
        ({"model": 'say "hi"'}, "quotes"),
        ({"model": "a\\b"}, "backslashes"),
        ({"model": "a\nb"}, "line breaks"),
        ({"extra": 1}, "Unknown"),
    ],
)
def test_validation(project: Path, change: dict[str, Any], words: str) -> None:
    with pytest.raises((ValueError, TypeError), match=words):
        custom_endpoint.set_endpoint(project, "project", {**ANTHROPIC, **change})


# --- Runtime -------------------------------------------------------------------------


def endpoint(data: dict[str, str]) -> custom_endpoint.Endpoint:
    return custom_endpoint.validate(data["kind"], data["base_url"], data["model"])


def test_claude_runtime_keeps_the_real_credentials_away() -> None:
    args, env, unset = custom_endpoint.session_runtime(
        endpoint(ANTHROPIC), KEY, "claude"
    )
    assert args == []
    assert env["ANTHROPIC_BASE_URL"] == "http://localhost:8080"
    assert env["ANTHROPIC_AUTH_TOKEN"] == KEY
    assert env["ANTHROPIC_MODEL"] == env["ANTHROPIC_SMALL_FAST_MODEL"] == "local-coder"
    assert {"ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"} <= set(unset)
    _, keyless, _ = custom_endpoint.session_runtime(endpoint(ANTHROPIC), "", "claude")
    assert keyless["ANTHROPIC_AUTH_TOKEN"] == custom_endpoint.PLACEHOLDER_KEY
    # Claude Code adds /v1/messages itself.
    v1 = endpoint({**ANTHROPIC, "base_url": "https://proxy.example/v1"})
    assert (
        custom_endpoint.session_runtime(v1, "", "claude")[1]["ANTHROPIC_BASE_URL"]
        == "https://proxy.example"
    )
    with pytest.raises(ValueError, match="Anthropic-compatible"):
        custom_endpoint.session_runtime(endpoint(OPENAI), KEY, "claude")


def test_codex_runtime() -> None:
    args, env, unset = custom_endpoint.session_runtime(endpoint(OPENAI), KEY, "codex")
    assert KEY not in " ".join(args)
    assert 'model_provider="joinery"' in args and 'model="m-1"' in args
    provider = next(a for a in args if a.startswith("model_providers.joinery="))
    assert 'base_url="https://llm.example.com/v1"' in provider
    assert 'env_key="JOINERY_MODEL_API_KEY"' in provider
    assert env == {"JOINERY_MODEL_API_KEY": KEY} and "OPENAI_API_KEY" in unset
    assert custom_endpoint.session_runtime(endpoint(OPENAI), "", "codex")[1] == {
        "JOINERY_MODEL_API_KEY": custom_endpoint.PLACEHOLDER_KEY
    }
    with pytest.raises(ValueError, match="OpenAI-compatible"):
        custom_endpoint.session_runtime(endpoint(ANTHROPIC), KEY, "codex")


@pytest.mark.parametrize(
    ("data", "npm", "base"),
    [
        (OPENAI, "@ai-sdk/openai-compatible", "https://llm.example.com/v1"),
        (ANTHROPIC, "@ai-sdk/anthropic", "http://localhost:8080/v1"),
    ],
)
def test_opencode_runtime(data: dict[str, str], npm: str, base: str) -> None:
    args, env, _ = custom_endpoint.session_runtime(endpoint(data), KEY, "opencode")
    assert args == [] and env["JOINERY_MODEL_API_KEY"] == KEY
    config = json.loads(env["OPENCODE_CONFIG_CONTENT"])
    assert KEY not in env["OPENCODE_CONFIG_CONTENT"]
    assert config["model"] == "joinery/" + data["model"]
    provider = config["provider"]["joinery"]
    assert provider["npm"] == npm
    assert provider["options"] == {
        "baseURL": base,
        "apiKey": "{env:JOINERY_MODEL_API_KEY}",
    }


def test_gemini_cannot_use_one() -> None:
    with pytest.raises(ValueError, match="Gemini CLI can't use a custom endpoint"):
        custom_endpoint.session_runtime(endpoint(OPENAI), KEY, "gemini")


def test_an_explicit_profile_wins(project: Path) -> None:
    custom_endpoint.set_endpoint(project, "project", ANTHROPIC)
    assert custom_endpoint.for_session(project, "claude", "api_123") is None
    applied = custom_endpoint.for_session(project, "claude")
    assert applied is not None and applied.endpoint.model == "local-coder"


# --- CLI -----------------------------------------------------------------------------


def run_cli(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    argv: list[str],
    stdin: str = "",
) -> tuple[int, dict[str, Any]]:
    monkeypatch.setattr("sys.stdin", io.StringIO(stdin))
    code = cli.main(argv)
    return code, json.loads(capsys.readouterr().out.strip().splitlines()[-1])


def test_cli_show_set_clear(
    project: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    keychain: dict[str, str],
    private_store: Path,
) -> None:
    base = ["endpoint"]
    where = ["--project", str(project)]
    code, shown = run_cli(monkeypatch, capsys, [*base, "show", *where])
    assert code == 0
    assert shown == {"project": None, "global": None, "effective": "", "keychain": True}
    code, saved = run_cli(
        monkeypatch,
        capsys,
        [*base, "set", *where, "--scope", "global"],
        json.dumps({**OPENAI, "key": KEY}) + "\n",
    )
    assert code == 0 and saved == {
        "endpoint": {
            "kind": "openai",
            "base_url": "https://llm.example.com/v1",
            "model": "m-1",
            "has_key": True,
            "preset": None,
        }
    }
    assert KEY not in private_store.read_text()
    code, shown = run_cli(monkeypatch, capsys, [*base, "show", *where])
    assert shown["effective"] == "global" and shown["global"] == saved["endpoint"]
    code, failed = run_cli(
        monkeypatch, capsys, [*base, "set", *where], json.dumps({**OPENAI, "model": ""})
    )
    assert code == 1 and "model" in failed["error"]
    code, failed = run_cli(monkeypatch, capsys, [*base, "set", *where], "not json")
    assert code == 1 and failed["error"]
    code, cleared = run_cli(
        monkeypatch, capsys, [*base, "clear", *where, "--scope", "global"]
    )
    assert code == 0 and cleared == {"endpoint": None}
    assert keychain == {}


# --- Wiring --------------------------------------------------------------------------


class Started(Exception):
    """Stops the session at its process launch."""


def test_a_claude_session_runs_on_the_endpoint(
    project: Path, monkeypatch: pytest.MonkeyPatch, keychain: dict[str, str]
) -> None:
    custom_endpoint.set_endpoint(project, "project", {**ANTHROPIC, "key": KEY})
    monkeypatch.setenv("ANTHROPIC_API_KEY", "REAL_USER_KEY")
    monkeypatch.setenv("CLAUDE_CODE_OAUTH_TOKEN", "REAL_USER_TOKEN")
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(project / "claude-config"))
    (project / "claude-config").mkdir()
    (project / "claude-config/settings.json").write_text(
        json.dumps({"apiKeyHelper": "~/bin/key", "env": {"ANTHROPIC_API_KEY": "x"}})
    )
    session = ClaudeSession()

    async def stop(*_a: Any, **_k: Any) -> str:
        raise Started

    monkeypatch.setattr("bridge.claude_session.require_provider", stop)
    with pytest.raises(Started):
        asyncio.run(session.connect(project))
    assert session.endpoint is not None
    assert [c.model_dump() for c in asyncio.run(session.models())] == [
        {
            "id": "local-coder",
            "name": "local-coder",
            "efforts": (),
            "default_effort": "",
            "is_default": True,
            "hint": "Custom endpoint · localhost:8080",
        }
    ]
    session.executable = "claude"
    session.gateway_socket = Path("gateway.sock")
    session.setting_sources = True
    session.project = project
    seen: dict[str, Any] = {}

    async def spawn(*argv: Any, **kw: Any) -> Any:
        seen["argv"] = [str(a) for a in argv]
        seen["env"] = kw["env"]
        raise Started

    monkeypatch.setattr("bridge.claude_session.asyncio.create_subprocess_exec", spawn)
    monkeypatch.setattr("bridge.claude_session.readonly_command", lambda argv, _p: argv)

    async def go() -> None:
        prompt = Prompt(text="hi", project_dir=str(project), model="local-coder")
        async for _ in session.send(prompt):
            pass

    with pytest.raises(Started):
        asyncio.run(go())
    env = seen["env"]
    assert env["ANTHROPIC_BASE_URL"] == "http://localhost:8080"
    assert env["ANTHROPIC_AUTH_TOKEN"] == KEY
    assert env["ANTHROPIC_MODEL"] == "local-coder"
    assert "ANTHROPIC_API_KEY" not in env and "CLAUDE_CODE_OAUTH_TOKEN" not in env
    argv = seen["argv"]
    assert KEY not in " ".join(argv)
    assert argv[argv.index("--model") + 1] == "local-coder"
    settings = json.loads(argv[argv.index("--settings") + 1])
    assert "apiKeyHelper" not in settings and "env" not in settings


def test_a_claude_session_refuses_an_openai_endpoint(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    custom_endpoint.set_endpoint(project, "global", OPENAI)
    with pytest.raises(ConnectError, match="Anthropic-compatible"):
        asyncio.run(ClaudeSession().connect(project))


def test_a_codex_session_runs_on_the_endpoint(
    project: Path, monkeypatch: pytest.MonkeyPatch, keychain: dict[str, str]
) -> None:
    custom_endpoint.set_endpoint(project, "project", {**OPENAI, "key": KEY})
    monkeypatch.setenv("OPENAI_API_KEY", "REAL_USER_KEY")
    monkeypatch.setattr("bridge.codex_session.require_gate", lambda _p: None)
    monkeypatch.setattr("bridge.codex_session.shutil.which", lambda _n: "codex")
    seen: dict[str, Any] = {}

    async def spawn(*argv: Any, **kw: Any) -> Any:
        seen["argv"] = [str(a) for a in argv]
        seen["env"] = kw["env"]
        raise Started

    monkeypatch.setattr("bridge.codex_session.asyncio.create_subprocess_exec", spawn)
    session = CodexSession()
    with pytest.raises(Started):
        asyncio.run(session.connect(project))
    assert seen["env"]["JOINERY_MODEL_API_KEY"] == KEY
    assert "OPENAI_API_KEY" not in seen["env"]
    assert KEY not in " ".join(seen["argv"])
    assert 'model_provider="joinery"' in seen["argv"]
    assert [c.id for c in asyncio.run(session.models())] == ["m-1"]


def test_a_gemini_session_refuses_the_endpoint(project: Path) -> None:
    custom_endpoint.set_endpoint(project, "project", OPENAI)
    with pytest.raises(ConnectError, match="Gemini CLI"):
        asyncio.run(ACPSession("gemini").connect(project))


def test_an_opencode_session_offers_exactly_the_endpoints_model(
    project: Path,
) -> None:
    custom_endpoint.set_endpoint(project, "project", OPENAI)
    session = ACPSession("opencode")
    session.endpoint = custom_endpoint.for_session(project, "opencode")
    session._adopt(
        {
            "models": {
                "currentModelId": "joinery/m-1",
                "availableModels": [
                    {"modelId": "joinery/m-1", "name": "m-1"},
                    {"modelId": "anthropic/claude", "name": "Claude"},
                ],
            }
        }
    )
    assert [c.model_dump() for c in asyncio.run(session.models())] == [
        {
            "id": "m-1",
            "name": "m-1",
            "efforts": (),
            "default_effort": "",
            "is_default": True,
            "hint": "Custom endpoint · llm.example.com",
        }
    ]
