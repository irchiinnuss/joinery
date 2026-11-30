"""Talking to a custom model endpoint: find local servers, list models, test one.

Every request goes straight to the endpoint (no proxy from the environment, no
redirects) and carries only the endpoint's own key, never a credential from the
environment. Nothing here raises for a server that is down or answers oddly: the
callers get plain words instead.
"""

from __future__ import annotations

import json
import os
import re
import time
from typing import Any, Literal
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

ANTHROPIC_VERSION = "2023-06-01"
DETECT_TIMEOUT = 0.8
MODELS_TIMEOUT = 5.0
SESSION_TIMEOUT = 2.0
TEST_TIMEOUT = 20.0
#: The first Ollama with the Anthropic-compatible /v1/messages API.
OLLAMA_ANTHROPIC = (0, 14, 0)
OLLAMA_DEFAULT = "http://localhost:11434"
LMSTUDIO_DEFAULT = "http://localhost:1234"

Kind = Literal["anthropic", "openai"]


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(
        self, req: Any, fp: Any, code: int, msg: str, headers: Any, newurl: str
    ) -> None:
        return None


_OPENER = build_opener(ProxyHandler({}), _NoRedirect())


class Answer:
    """One HTTP exchange: ``status`` None when nothing answered."""

    def __init__(self, status: int | None, data: Any = None, reason: str = "") -> None:
        self.status = status
        self.data = data
        self.reason = reason

    @property
    def ok(self) -> bool:
        return self.status is not None and 200 <= self.status < 300


def request(
    url: str,
    timeout: float,
    headers: dict[str, str] | None = None,
    body: dict[str, Any] | None = None,
) -> Answer:
    sent = {"Accept": "application/json", "User-Agent": "joinery", **(headers or {})}
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        sent["Content-Type"] = "application/json"
    try:
        with _OPENER.open(
            Request(url, data=data, headers=sent, method="POST" if data else "GET"),
            timeout=timeout,
        ) as response:
            raw = response.read(4_000_000)
            status = int(response.status)
    except HTTPError as exc:
        try:
            raw = exc.read(200_000)
        except OSError:
            raw = b""
        return Answer(exc.code, _json(raw), _message(_json(raw)) or str(exc.reason))
    except (OSError, URLError, ValueError) as exc:
        reason = getattr(exc, "reason", exc)
        return Answer(None, None, str(reason))
    return Answer(status, _json(raw))


def _json(raw: bytes) -> Any:
    try:
        return json.loads(raw)
    except ValueError:
        return None


def _message(data: Any) -> str:
    """The error text an OpenAI, Anthropic or Ollama error body carries."""
    if isinstance(data, dict):
        error = data.get("error")
        if isinstance(error, dict):
            return str(error.get("message") or "")
        if isinstance(error, str):
            return error
        if isinstance(data.get("message"), str):
            return str(data["message"])
    return ""


def without_v1(url: str) -> str:
    return url.rstrip("/").removesuffix("/v1")


def auth(kind: Kind, key: str) -> dict[str, str]:
    """The endpoint's own key, as its API takes it ("" sends none)."""
    if kind == "anthropic":
        return {
            "anthropic-version": ANTHROPIC_VERSION,
            **({"x-api-key": key} if key else {}),
        }
    return {"Authorization": "Bearer " + key} if key else {}


def version_tuple(text: str) -> tuple[int, ...]:
    return tuple(int(part) for part in re.findall(r"\d+", text)[:3])


def _names(data: Any, field: str, key: str) -> list[str] | None:
    """``data[field][*][key]`` as text, or None when the body isn't that shape."""
    if not isinstance(data, dict) or not isinstance(data.get(field), list):
        return None
    return [
        str(entry[key])
        for entry in data[field]
        if isinstance(entry, dict) and isinstance(entry.get(key), str)
    ]


def _ollama(
    base: str, timeout: float, headers: dict[str, str]
) -> dict[str, Any] | None:
    """An Ollama server's models and version at ``base`` (no /v1), or None."""
    tags = request(base + "/api/tags", timeout, headers)
    names = _names(tags.data, "models", "name") if tags.ok else None
    if names is None:
        return None
    answer = request(base + "/api/version", timeout, headers)
    version = ""
    if answer.ok and isinstance(answer.data, dict):
        version = str(answer.data.get("version") or "")
    return {
        "models": names,
        "version": version,
        "anthropic": bool(version) and version_tuple(version) >= OLLAMA_ANTHROPIC,
    }


def detect() -> list[dict[str, Any]]:
    """The local model servers that answer now (Ollama, LM Studio). The probed
    addresses are ``JOINERY_DETECT_OLLAMA`` / ``JOINERY_DETECT_LMSTUDIO`` (server
    roots) when set."""
    found: list[dict[str, Any]] = []
    ollama = os.environ.get("JOINERY_DETECT_OLLAMA", OLLAMA_DEFAULT).rstrip("/")
    seen = _ollama(ollama, DETECT_TIMEOUT, {})
    if seen is not None:
        found.append(
            {
                "preset": "ollama",
                "base_url": ollama,
                "version": seen["version"],
                "models": seen["models"],
                "anthropic": seen["anthropic"],
            }
        )
    root = without_v1(os.environ.get("JOINERY_DETECT_LMSTUDIO", LMSTUDIO_DEFAULT))
    answer = request(root + "/v1/models", DETECT_TIMEOUT)
    names = _names(answer.data, "data", "id") if answer.ok else None
    if names is not None:
        found.append(
            {
                "preset": "lmstudio",
                "base_url": root + "/v1",
                "models": names,
                "anthropic": False,
            }
        )
    return found


def list_models(
    kind: Kind, base_url: str, key: str, timeout: float = MODELS_TIMEOUT
) -> dict[str, Any]:
    """``{"models", "server", "anthropic"}`` for the endpoint, or ``{"error"}``."""
    base = base_url.rstrip("/")
    headers = auth(kind, key)
    if not base.endswith("/v1"):
        seen = _ollama(base, timeout, headers)
        if seen is not None:
            return {
                "models": seen["models"],
                "server": "ollama",
                "anthropic": seen["anthropic"],
            }
    if kind == "openai":
        tried = [base + "/models"]
        if not base.endswith("/v1"):
            tried.append(base + "/v1/models")
        last = Answer(None)
        for url in tried:
            last = request(url, timeout, headers)
            names = _names(last.data, "data", "id") if last.ok else None
            if names is not None:
                return {"models": names, "server": "openai", "anthropic": None}
        return {"error": _why(last, base, "an OpenAI-compatible model list")}
    root = without_v1(base)
    last = request(root + "/v1/models", timeout, headers)
    names = _names(last.data, "data", "id") if last.ok else None
    if names is not None:
        return {"models": names, "server": "anthropic", "anthropic": True}
    if base != root:
        seen = _ollama(root, timeout, headers)
        if seen is not None:
            return {
                "models": seen["models"],
                "server": "ollama",
                "anthropic": seen["anthropic"],
            }
    return {"error": _why(last, root, "an Anthropic-compatible model list")}


def _why(answer: Answer, base: str, wanted: str) -> str:
    host = urlsplit(base).netloc or base
    if answer.status is None:
        return f"Couldn't connect to {host}: {answer.reason or 'no answer'}."
    if answer.status in (401, 403):
        return f"The endpoint refused the key ({answer.status})."
    return f"{host} didn't answer with {wanted} ({answer.status})."


def test(kind: Kind, base_url: str, model: str, key: str) -> dict[str, Any]:
    """One tiny request to the model: ``{"ok": true, "latency_ms", "model"}`` or
    ``{"ok": false, "error", "status"}``."""
    base = base_url.rstrip("/")
    if kind == "anthropic":
        url = without_v1(base) + "/v1/messages"
        body: dict[str, Any] = {
            "model": model,
            "max_tokens": 1,
            "messages": [{"role": "user", "content": "Reply with OK"}],
        }
    else:
        url = base + "/chat/completions"
        body = {
            "model": model,
            "messages": [{"role": "user", "content": "Reply with OK"}],
            "max_tokens": 1,
        }
    started = time.monotonic()
    answer = request(url, TEST_TIMEOUT, auth(kind, key), body)
    latency = int((time.monotonic() - started) * 1000)
    if answer.ok and isinstance(answer.data, dict):
        echoed = answer.data.get("model")
        return {
            "ok": True,
            "latency_ms": latency,
            "model": echoed if isinstance(echoed, str) and echoed else model,
        }
    host = urlsplit(base).netloc or base
    said = _message(answer.data)
    if answer.status is None:
        error = f"Couldn't connect to {host}: {answer.reason or 'no answer'}."
    elif answer.status in (401, 403):
        error = f"The endpoint refused the key ({answer.status})."
    elif answer.status == 404 and re.search(r"model", said, re.IGNORECASE):
        error = f"The endpoint has no model {model!r}: {said}"
    elif answer.status == 404:
        api = "Anthropic" if kind == "anthropic" else "OpenAI"
        error = f"Not an {api}-compatible API: {url} answered 404."
    elif answer.ok:
        error = "The endpoint's answer wasn't JSON."
    else:
        error = f"The endpoint answered {answer.status}" + (
            f": {said[:300]}" if said else "."
        )
    return {"ok": False, "error": error, "status": answer.status}
