"""Local model servers found, an endpoint's models listed and tested, against fake
HTTP servers on 127.0.0.1 (no real network)."""

from __future__ import annotations

import io
import json
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest

from joinery import cli, custom_endpoint, endpoint_probe, secret_store

Route = tuple[int, Any]


class Fake:
    """A model server answering ``routes`` ("GET /api/tags" -> (status, json))."""

    def __init__(self, routes: dict[str, Route]) -> None:
        self.routes = routes
        self.seen: list[dict[str, Any]] = []
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def _answer(self) -> None:
                length = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(length) if length else b""
                fake.seen.append(
                    {
                        "method": self.command,
                        "path": self.path,
                        "headers": {k.lower(): v for k, v in self.headers.items()},
                        "body": json.loads(body) if body else None,
                    }
                )
                status, data = fake.routes.get(
                    f"{self.command} {self.path}", (404, {"error": "not found"})
                )
                raw = json.dumps(data).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            do_GET = _answer
            do_POST = _answer

            def log_message(self, *_args: Any) -> None:
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(
            target=self.server.serve_forever, args=(0.02,), daemon=True
        )
        self.thread.start()

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.server.server_address[1]}"

    @property
    def host(self) -> str:
        return f"127.0.0.1:{self.server.server_address[1]}"

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def serve() -> Iterator[Any]:
    started: list[Fake] = []

    def start(routes: dict[str, Route]) -> Fake:
        fake = Fake(routes)
        started.append(fake)
        return fake

    yield start
    for fake in started:
        fake.close()


@pytest.fixture
def closed_url() -> str:
    """An address where nothing listens any more."""
    fake = Fake({})
    url = fake.url
    fake.close()
    return url


@pytest.fixture(autouse=True)
def private_store(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    monkeypatch.setenv("JOINERY_ENDPOINTS_FILE", str(tmp_path / "endpoints.json"))
    # Real credentials in the environment never reach an endpoint.
    monkeypatch.setenv("ANTHROPIC_API_KEY", "REAL_ANTHROPIC_KEY")
    monkeypatch.setenv("OPENAI_API_KEY", "REAL_OPENAI_KEY")


@pytest.fixture
def project(tmp_path: Path) -> Path:
    game = tmp_path / "game"
    game.mkdir()
    return game


def ollama(version: str = "0.14.2") -> dict[str, Route]:
    return {
        "GET /api/tags": (
            200,
            {"models": [{"name": "llama3.2:3b"}, {"name": "qwen2.5-coder:7b"}]},
        ),
        "GET /api/version": (200, {"version": version}),
    }


OPENAI_MODELS: dict[str, Route] = {
    "GET /v1/models": (200, {"data": [{"id": "m-1"}, {"id": "m-2"}]})
}


def no_real_credentials(fake: Fake) -> None:
    for request in fake.seen:
        text = json.dumps(request)
        assert "REAL_ANTHROPIC_KEY" not in text and "REAL_OPENAI_KEY" not in text


# --- detect --------------------------------------------------------------------------


def test_detect_finds_ollama_and_lm_studio(
    serve: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    server, studio = serve(ollama()), serve(OPENAI_MODELS)
    monkeypatch.setenv("JOINERY_DETECT_OLLAMA", server.url)
    monkeypatch.setenv("JOINERY_DETECT_LMSTUDIO", studio.url)
    assert endpoint_probe.detect() == [
        {
            "preset": "ollama",
            "base_url": server.url,
            "version": "0.14.2",
            "models": ["llama3.2:3b", "qwen2.5-coder:7b"],
            "anthropic": True,
        },
        {
            "preset": "lmstudio",
            "base_url": studio.url + "/v1",
            "models": ["m-1", "m-2"],
            "anthropic": False,
        },
    ]
    no_real_credentials(server)
    no_real_credentials(studio)


def test_detect_skips_what_doesnt_answer_and_old_ollama_has_no_anthropic_api(
    serve: Any, closed_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("JOINERY_DETECT_OLLAMA", serve(ollama("0.9.0")).url)
    monkeypatch.setenv("JOINERY_DETECT_LMSTUDIO", closed_url)
    found = endpoint_probe.detect()
    assert [f["preset"] for f in found] == ["ollama"]
    assert found[0]["anthropic"] is False and found[0]["version"] == "0.9.0"


def test_detect_cli(
    serve: Any,
    closed_url: str,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.setenv("JOINERY_DETECT_OLLAMA", closed_url)
    monkeypatch.setenv("JOINERY_DETECT_LMSTUDIO", closed_url)
    assert cli.main(["endpoint", "detect"]) == 0
    assert json.loads(capsys.readouterr().out) == {"found": []}


# --- models --------------------------------------------------------------------------


def test_models_from_ollama(serve: Any) -> None:
    server = serve(ollama())
    for kind in ("openai", "anthropic"):
        assert endpoint_probe.list_models(kind, server.url, "") == {
            "models": ["llama3.2:3b", "qwen2.5-coder:7b"],
            "server": "ollama",
            "anthropic": True,
        }
    no_real_credentials(server)


def test_models_from_an_openai_server(serve: Any) -> None:
    server = serve(OPENAI_MODELS)
    expected = {"models": ["m-1", "m-2"], "server": "openai", "anthropic": None}
    assert endpoint_probe.list_models("openai", server.url + "/v1", "K") == expected
    # Without /v1, after /models and /api/tags miss.
    assert endpoint_probe.list_models("openai", server.url, "K") == expected
    asked = [r for r in server.seen if r["path"] == "/v1/models"]
    assert all(r["headers"]["authorization"] == "Bearer K" for r in asked)
    no_real_credentials(server)


def test_models_from_an_anthropic_server(serve: Any) -> None:
    server = serve({"GET /v1/models": (200, {"data": [{"id": "claude-x"}]})})
    assert endpoint_probe.list_models("anthropic", server.url + "/v1", "K") == {
        "models": ["claude-x"],
        "server": "anthropic",
        "anthropic": True,
    }
    asked = next(r for r in server.seen if r["path"] == "/v1/models")
    assert asked["headers"]["x-api-key"] == "K"
    assert asked["headers"]["anthropic-version"] == "2023-06-01"
    assert "authorization" not in asked["headers"]
    no_real_credentials(server)


def test_models_errors_in_plain_words(serve: Any, closed_url: str) -> None:
    refused = endpoint_probe.list_models("openai", closed_url, "")
    assert refused["error"].startswith("Couldn't connect to")
    locked = serve({"GET /v1/models": (401, {"error": {"message": "bad key"}})})
    assert (
        "refused the key"
        in endpoint_probe.list_models("openai", locked.url + "/v1", "x")["error"]
    )


def test_models_cli_uses_the_saved_key_only_for_its_address(
    serve: Any,
    project: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    server = serve(OPENAI_MODELS)
    held = {custom_endpoint.account("project", project): "SAVED"}
    monkeypatch.setattr(secret_store, "get", held.get)
    custom_endpoint._write(
        custom_endpoint._Stored(
            projects={
                custom_endpoint.project_id(project): custom_endpoint.Endpoint(
                    kind="openai",
                    base_url=server.url + "/v1",
                    model="m-1",
                    has_key=True,
                )
            }
        )
    )

    def run(sent: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        monkeypatch.setattr("sys.stdin", io.StringIO(json.dumps(sent) + "\n"))
        code = cli.main(["endpoint", "models", "--project", str(project)])
        return code, json.loads(capsys.readouterr().out)

    code, data = run(
        {"kind": "openai", "base_url": server.url + "/v1", "keep_key": True}
    )
    assert code == 0 and data == {
        "models": ["m-1", "m-2"],
        "server": "openai",
        "anthropic": None,
    }
    assert server.seen[-1]["headers"]["authorization"] == "Bearer SAVED"
    code, data = run({"kind": "openai", "base_url": server.url, "keep_key": True})
    assert code == 1 and "enter its key again" in data["error"]


# --- test ----------------------------------------------------------------------------


def test_an_openai_model_answers(serve: Any) -> None:
    server = serve(
        {"POST /v1/chat/completions": (200, {"model": "m-1-2025", "choices": []})}
    )
    result = endpoint_probe.test("openai", server.url + "/v1", "m-1", "")
    assert result["ok"] is True and result["model"] == "m-1-2025"
    assert isinstance(result["latency_ms"], int)
    sent = server.seen[0]
    assert sent["body"] == {
        "model": "m-1",
        "messages": [{"role": "user", "content": "Reply with OK"}],
        "max_tokens": 1,
    }
    assert "authorization" not in sent["headers"]
    no_real_credentials(server)


def test_an_anthropic_model_answers(serve: Any) -> None:
    server = serve({"POST /v1/messages": (200, {"model": "claude-x"})})
    result = endpoint_probe.test("anthropic", server.url + "/v1", "claude-x", "K")
    assert result["ok"] is True and result["model"] == "claude-x"
    headers = server.seen[0]["headers"]
    assert headers["x-api-key"] == "K" and headers["anthropic-version"] == "2023-06-01"
    no_real_credentials(server)


def test_failures_in_plain_words(serve: Any, closed_url: str) -> None:
    locked = serve({"POST /v1/messages": (401, {"error": {"message": "invalid"}})})
    assert endpoint_probe.test("anthropic", locked.url, "m", "x") == {
        "ok": False,
        "error": "The endpoint refused the key (401).",
        "status": 401,
    }
    elsewhere = serve({})
    missing = endpoint_probe.test("anthropic", elsewhere.url, "m", "")
    assert missing["status"] == 404
    assert missing["error"].startswith("Not an Anthropic-compatible API")
    unknown = serve(
        {"POST /chat/completions": (404, {"error": {"message": "model 'm' not found"}})}
    )
    result = endpoint_probe.test("openai", unknown.url, "m", "")
    assert result["status"] == 404 and "no model 'm'" in result["error"]
    refused = endpoint_probe.test("openai", closed_url, "m", "")
    assert refused["ok"] is False and refused["status"] is None
    assert refused["error"].startswith("Couldn't connect to")


def test_test_cli(
    serve: Any,
    project: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    server = serve({"POST /v1/chat/completions": (200, {"model": "m-1"})})
    sent = {"kind": "openai", "base_url": server.url + "/v1", "model": "m-1"}
    monkeypatch.setattr("sys.stdin", io.StringIO(json.dumps(sent) + "\n"))
    assert cli.main(["endpoint", "test", "--project", str(project)]) == 0
    data = json.loads(capsys.readouterr().out)
    assert data["ok"] is True and data["model"] == "m-1"
    assert set(data) == {"ok", "latency_ms", "model"}


# --- addresses and presets -----------------------------------------------------------


@pytest.mark.parametrize(
    ("url", "warned"),
    [
        ("http://localhost:11434", False),
        ("http://127.0.0.5:8000", False),
        ("http://[::1]:8000", False),
        ("http://10.1.2.3", False),
        ("http://172.20.0.1", False),
        ("http://192.168.1.20:1234/v1", False),
        ("http://169.254.1.1", False),
        ("http://gpu-box.local:8000", False),
        ("http://172.32.0.1", True),
        ("http://llm.example.com/v1", True),
        ("https://llm.example.com/v1", False),
    ],
)
def test_plain_http_off_the_users_network_is_warned_about(
    project: Path, url: str, warned: bool
) -> None:
    saved = custom_endpoint.set_endpoint(
        project, "project", {"kind": "openai", "base_url": url, "model": "m"}
    )
    shown = custom_endpoint.show(project)["project"]
    assert ("warning" in shown) is warned
    assert ("warning" in saved.public()) is warned
    if warned:
        assert shown["warning"] == custom_endpoint.INSECURE_WARNING


def test_presets_round_trip(project: Path) -> None:
    for preset in custom_endpoint.PRESETS:
        saved = custom_endpoint.set_endpoint(
            project,
            "global",
            {
                "kind": "openai",
                "base_url": "http://localhost:1",
                "model": "m",
                "preset": preset,
            },
        )
        assert saved.preset == preset
        assert custom_endpoint.show(project)["global"]["preset"] == preset
    with pytest.raises(ValueError, match="Unknown endpoint preset"):
        custom_endpoint.set_endpoint(
            project,
            "global",
            {"kind": "openai", "base_url": "http://x", "model": "m", "preset": "foo"},
        )


# --- sessions ------------------------------------------------------------------------


def test_a_session_offers_every_model_the_endpoint_lists(
    serve: Any, project: Path
) -> None:
    server = serve(OPENAI_MODELS)
    custom_endpoint.set_endpoint(
        project,
        "project",
        {
            "kind": "openai",
            "base_url": server.url + "/v1",
            "model": "m-2",
            "preset": "vllm",
        },
    )
    applied = custom_endpoint.for_session(project, "opencode")
    assert applied is not None and applied.models == ("m-1", "m-2")
    assert custom_endpoint.choices(applied) == [
        {
            "id": "m-1",
            "name": "m-1",
            "hint": "vLLM · " + server.host,
            "is_default": False,
        },
        {
            "id": "m-2",
            "name": "m-2",
            "hint": "vLLM · " + server.host,
            "is_default": True,
        },
    ]
    config = json.loads(applied.env["OPENCODE_CONFIG_CONTENT"])
    assert config["model"] == "joinery/m-2"
    assert set(config["provider"]["joinery"]["models"]) == {"m-1", "m-2"}
    assert config["provider"]["joinery"]["name"] == "vLLM"
    no_real_credentials(server)


def test_a_session_falls_back_to_the_configured_model(
    project: Path, closed_url: str
) -> None:
    custom_endpoint.set_endpoint(
        project, "project", {"kind": "anthropic", "base_url": closed_url, "model": "c"}
    )
    applied = custom_endpoint.for_session(project, "claude")
    assert applied is not None
    assert [c["id"] for c in custom_endpoint.choices(applied)] == ["c"]
    assert custom_endpoint.choices(applied)[0]["hint"].startswith("Custom endpoint · ")
