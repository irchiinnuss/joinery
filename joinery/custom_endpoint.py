"""A custom model endpoint for the coding agent, per project or for every project.

The endpoint is where the agent's own language model runs (a local server, a company
proxy): the API shape it speaks (``anthropic`` or ``openai``), its base URL and the
model to ask for. It is not an asset generator; it only replaces the agent's model.

Settings live in ``~/.config/joinery/endpoints.json`` (``JOINERY_ENDPOINTS_FILE``
overrides it), private (0600), outside every project. The key never goes there: it is
kept only in the OS keychain (``joinery.secret_store``), under ``endpoint:global`` or
``endpoint:project:<sha256 of the resolved project path, 16 hex>``. With no keychain a
key can't be saved, and saying one fails in plain words; an endpoint without a key
still works (local servers rarely need one).

A project's own endpoint wins over the global one. ``joinery chat`` without an explicit
``--profile`` runs every agent session of the project on it (bridge.provider_process
``endpoint_for``); the key reaches the agent only through its environment, never argv.
"""

from __future__ import annotations

import argparse
import hashlib
import ipaddress
import json
import os
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, ValidationError

from joinery import endpoint_probe, secret_store
from joinery.api_profiles import KEY_ENV, codex_args, opencode_config
from joinery.platform_support import private_file

Kind = Literal["anthropic", "openai"]
Scope = Literal["project", "global"]
Preset = Literal[
    "ollama",
    "lmstudio",
    "llamacpp",
    "vllm",
    "openrouter",
    "litellm",
    "other-openai",
    "other-anthropic",
]
#: How a preset is named to the user; no preset (or "other-*") is a custom endpoint.
PRESET_NAMES: dict[str, str] = {
    "ollama": "Ollama",
    "lmstudio": "LM Studio",
    "llamacpp": "llama.cpp server",
    "vllm": "vLLM",
    "openrouter": "OpenRouter",
    "litellm": "LiteLLM proxy",
}
INSECURE_WARNING = (
    "Plain http to a host that isn't on this computer or your network: the key and "
    "your code travel unencrypted."
)
#: Private networks where plain http stays on the user's own network.
_LAN = tuple(
    ipaddress.ip_network(n)
    for n in (
        "10.0.0.0/8",
        "172.16.0.0/12",
        "192.168.0.0/16",
        "169.254.0.0/16",
        "fc00::/7",
        "fe80::/10",
    )
)

#: The key an agent is given when the endpoint has none: every agent wants one set.
PLACEHOLDER_KEY = "joinery-local"
MAX_URL = 500
MAX_MODEL = 120
MAX_KEY = 4096

#: What Claude Code is given for a custom endpoint (its documented env names).
CLAUDE_MODEL_ENV = (
    "ANTHROPIC_MODEL",
    "ANTHROPIC_SMALL_FAST_MODEL",
    "ANTHROPIC_DEFAULT_OPUS_MODEL",
    "ANTHROPIC_DEFAULT_SONNET_MODEL",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL",
    "CLAUDE_CODE_SUBAGENT_MODEL",
)
#: Taken out of Claude Code's environment: the user's real credentials (they would
#: otherwise reach the custom endpoint) and the switches that route it elsewhere.
CLAUDE_UNSET = (
    "ANTHROPIC_API_KEY",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "ANTHROPIC_CUSTOM_HEADERS",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "CLAUDE_CODE_USE_FOUNDRY",
)
#: Real provider keys kept from Codex and opencode on a custom endpoint.
OTHER_UNSET = ("OPENAI_API_KEY", "ANTHROPIC_API_KEY")


class Endpoint(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    kind: Kind
    base_url: str
    model: str
    has_key: bool = False
    preset: Preset | None = None

    @property
    def host(self) -> str:
        return urlsplit(self.base_url).netloc

    @property
    def label(self) -> str:
        return PRESET_NAMES.get(self.preset or "", "Custom endpoint")

    def public(self) -> dict[str, Any]:
        """As show and set print it: with ``warning`` when plain http leaves the
        user's computer and network."""
        data = self.model_dump()
        if insecure(self.base_url):
            data["warning"] = INSECURE_WARNING
        return data


def on_own_network(host: str) -> bool:
    """``host`` is this computer (localhost, 127/8, ::1) or the user's private
    network (10/8, 172.16/12, 192.168/16, 169.254/16, IPv6 private, *.local)."""
    name = host.lower().rstrip(".")
    if name == "localhost" or name.endswith((".localhost", ".local")):
        return True
    try:
        address = ipaddress.ip_address(name)
    except ValueError:
        return False
    return address.is_loopback or any(address in network for network in _LAN)


def insecure(base_url: str) -> bool:
    """Plain http to a host off the user's computer and network."""
    parts = urlsplit(base_url)
    return parts.scheme == "http" and not on_own_network(parts.hostname or "")


@dataclass(frozen=True)
class SessionEndpoint:
    """How one agent session runs on the effective endpoint."""

    endpoint: Endpoint
    args: list[str]
    env: dict[str, str]
    unset: tuple[str, ...]
    #: Every model the endpoint offers, the configured one among them.
    models: tuple[str, ...] = ()

    def apply(self, env: dict[str, str]) -> None:
        """Change a subprocess environment in place: unset first, then set."""
        for name in self.unset:
            env.pop(name, None)
        env.update(self.env)

    @property
    def secrets(self) -> list[str]:
        key = self.env.get(KEY_ENV) or self.env.get("ANTHROPIC_AUTH_TOKEN") or ""
        return [key] if key and key != PLACEHOLDER_KEY else []


# --- Storage -------------------------------------------------------------------------


def store_path() -> Path:
    override = os.environ.get("JOINERY_ENDPOINTS_FILE")
    return (
        Path(override) if override else Path.home() / ".config/joinery/endpoints.json"
    )


def project_id(project: Path) -> str:
    return str(Path(project).resolve())


def account(scope: Scope, project: Path) -> str:
    """The keychain account that holds this scope's key."""
    if scope == "global":
        return "endpoint:global"
    digest = hashlib.sha256(project_id(project).encode()).hexdigest()[:16]
    return "endpoint:project:" + digest


class _Stored(BaseModel):
    model_config = ConfigDict(extra="forbid")

    global_: Endpoint | None = None
    projects: dict[str, Endpoint] = {}


def _read() -> _Stored:
    path = store_path()
    if not path.exists():
        return _Stored()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            raise TypeError
        return _Stored(global_=data.get("global"), projects=data.get("projects") or {})
    except (OSError, TypeError, ValueError, ValidationError):
        raise ValueError("Could not read the saved custom endpoints.") from None


def _write(stored: _Stored) -> None:
    data = {
        "global": stored.global_.model_dump() if stored.global_ else None,
        "projects": {k: v.model_dump() for k, v in sorted(stored.projects.items())},
    }
    path = store_path()
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    descriptor, filename = tempfile.mkstemp(prefix=".endpoints-", dir=path.parent)
    try:
        with os.fdopen(descriptor, "w") as stream:
            private_file(Path(filename))
            json.dump(data, stream, indent=2)
            stream.flush()
            os.fsync(stream.fileno())
        os.chmod(filename, 0o600)
        os.replace(filename, path)
    finally:
        Path(filename).unlink(missing_ok=True)


def get(project: Path, scope: Scope) -> Endpoint | None:
    stored = _read()
    if scope == "global":
        return stored.global_
    return stored.projects.get(project_id(project))


def effective(project: Path) -> tuple[Scope, Endpoint] | None:
    """The project's own endpoint, else the global one, else None."""
    stored = _read()
    own = stored.projects.get(project_id(project))
    if own is not None:
        return "project", own
    if stored.global_ is not None:
        return "global", stored.global_
    return None


# --- Validation ----------------------------------------------------------------------


def validate(
    kind: object, base_url: object, model: object, preset: object = None
) -> Endpoint:
    """An endpoint from user input, or ValueError (TypeError) in plain words."""
    api = check_kind(kind)
    url = check_url(base_url)
    if not isinstance(model, str):
        raise TypeError("The endpoint's model must be text.")
    if preset is not None and preset not in PRESETS:
        raise ValueError("Unknown endpoint preset: " + str(preset) + ".")
    name = model.strip()
    if (
        not name
        or len(name) > MAX_MODEL
        or any(c in "\"'\\" or ord(c) < 32 or ord(c) == 127 for c in name)
    ):
        raise ValueError(
            f"Enter the model's name (at most {MAX_MODEL} characters, without quotes, "
            "backslashes or line breaks)."
        )
    return Endpoint.model_validate(
        {"kind": api, "base_url": url, "model": name, "preset": preset}
    )


PRESETS = (
    "ollama",
    "lmstudio",
    "llamacpp",
    "vllm",
    "openrouter",
    "litellm",
    "other-openai",
    "other-anthropic",
)


def check_kind(kind: object) -> Kind:
    if kind == "anthropic":
        return "anthropic"
    if kind == "openai":
        return "openai"
    raise ValueError("Choose the API the endpoint speaks: anthropic or openai.")


def check_url(base_url: object) -> str:
    """The endpoint address, checked, without a trailing slash."""
    if not isinstance(base_url, str):
        raise TypeError("The endpoint address must be text.")
    url = base_url.strip().rstrip("/")
    if not url or len(url) > MAX_URL or any(c.isspace() for c in url):
        raise ValueError(
            f"Enter the endpoint address as one HTTP(S) URL of at most {MAX_URL} "
            "characters, without spaces."
        )
    try:
        parts = urlsplit(url)
        _ = parts.port
        valid = parts.scheme in ("http", "https") and bool(parts.hostname)
        valid = valid and not (
            parts.username
            or parts.password
            or "@" in parts.netloc
            or parts.query
            or parts.fragment
        )
    except ValueError:
        valid = False
    if not valid:
        raise ValueError(
            "Enter an http:// or https:// endpoint address without a user name, "
            "password or query in it."
        )
    return url


# --- Changing it ---------------------------------------------------------------------


def set_endpoint(project: Path, scope: Scope, data: object) -> Endpoint:
    """Save ``{kind, base_url, model, key?, keep_key?}`` for ``scope``.

    ``key`` absent and ``keep_key`` true keeps the stored key (only for the same
    address: a key never follows a changed address); ``key`` "" (or absent) removes it.
    A key is kept only in the keychain; without one, saving a key fails."""
    if not isinstance(data, dict):
        raise TypeError("Send the endpoint as one JSON object.")
    unknown = set(data) - {"kind", "base_url", "model", "key", "keep_key", "preset"}
    if unknown:
        raise ValueError("Unknown endpoint setting: " + min(unknown) + ".")
    endpoint = validate(
        data.get("kind"), data.get("base_url"), data.get("model"), data.get("preset")
    )
    key, keep = _key_fields(data)
    stored = _read()
    existing = (
        stored.global_
        if scope == "global"
        else stored.projects.get(project_id(project))
    )
    name = account(scope, project)
    if key is None and keep:
        has_key = bool(existing and existing.has_key)
        if has_key and existing is not None and existing.base_url != endpoint.base_url:
            raise ValueError(
                "The endpoint's address changed: enter its key again (or none)."
            )
    else:
        secret = (key or "").strip()
        if len(secret) > MAX_KEY or any(ord(c) < 32 or ord(c) == 127 for c in secret):
            raise ValueError("The key must be one line of text.")
        if secret:
            if not secret_store.put(name, secret):
                raise ValueError(
                    "No keychain is available to keep the key, so nothing was saved. "
                    "Save the endpoint without a key, or set up the system keychain."
                )
        else:
            secret_store.delete(name)
        has_key = bool(secret)
    endpoint = endpoint.model_copy(update={"has_key": has_key})
    if scope == "global":
        stored.global_ = endpoint
    else:
        stored.projects[project_id(project)] = endpoint
    _write(stored)
    return endpoint


def _key_fields(data: dict[str, Any]) -> tuple[str | None, bool]:
    key = data.get("key")
    keep = data.get("keep_key", False)
    if key is not None and not isinstance(key, str):
        raise TypeError("The endpoint's key must be text.")
    if not isinstance(keep, bool):
        raise TypeError("keep_key must be true or false.")
    return key, keep


def key_for(project: Path, scope: Scope, base_url: str, data: dict[str, Any]) -> str:
    """The key a models or test request sends: the one given, else (``keep_key``) the
    saved one, but only to the address it was saved for."""
    key, keep = _key_fields(data)
    if key is not None:
        return key.strip()
    if not keep:
        return ""
    saved = get(project, scope)
    if saved is None or not saved.has_key:
        return ""
    if saved.base_url != base_url:
        raise ValueError(
            "The endpoint's address changed: enter its key again (or none)."
        )
    return secret_store.get(account(scope, project)) or ""


def clear(project: Path, scope: Scope) -> None:
    """Remove ``scope``'s endpoint and its key."""
    stored = _read()
    if scope == "global":
        stored.global_ = None
    else:
        stored.projects.pop(project_id(project), None)
    _write(stored)
    secret_store.delete(account(scope, project))


def show(project: Path) -> dict[str, Any]:
    stored = _read()
    own = stored.projects.get(project_id(project))
    return {
        "project": own.public() if own else None,
        "global": stored.global_.public() if stored.global_ else None,
        "effective": "project" if own else "global" if stored.global_ else "",
        "keychain": secret_store.backend() is not None,
    }


# --- Running an agent on it ----------------------------------------------------------


def _without_v1(url: str) -> str:
    return url.removesuffix("/v1")


def session_runtime(
    endpoint: Endpoint, key: str, agent: str, models: tuple[str, ...] = ()
) -> tuple[list[str], dict[str, str], tuple[str, ...]]:
    """(extra argv, env to set, env names to unset) for ``agent`` on ``endpoint``,
    ``models`` being every model it offers (opencode declares them all). The key is
    only ever in the env. ValueError, in plain words, when the agent can't use an
    endpoint of this kind."""
    secret = key or PLACEHOLDER_KEY
    offered = models or (endpoint.model,)
    if agent == "claude":
        if endpoint.kind != "anthropic":
            raise ValueError(
                "Claude Code can only use an Anthropic-compatible endpoint; this "
                "custom endpoint speaks the OpenAI API. Use Codex or opencode, or "
                "change the endpoint."
            )
        env = {
            # Claude Code adds /v1/messages itself.
            "ANTHROPIC_BASE_URL": _without_v1(endpoint.base_url),
            "ANTHROPIC_AUTH_TOKEN": secret,
            **{name: endpoint.model for name in CLAUDE_MODEL_ENV},
        }
        return [], env, CLAUDE_UNSET
    if agent == "codex":
        if endpoint.kind != "openai":
            raise ValueError(
                "Codex can only use an OpenAI-compatible endpoint; this custom "
                "endpoint speaks the Anthropic API. Use Claude Code or opencode, or "
                "change the endpoint."
            )
        args = codex_args(endpoint.base_url, endpoint.model, endpoint.label)
        return args, {KEY_ENV: secret}, OTHER_UNSET
    if agent == "opencode":
        if endpoint.kind == "openai":
            config = opencode_config(
                endpoint.base_url, endpoint.model, name=endpoint.label, models=offered
            )
        else:
            # The Anthropic SDK's base URL includes /v1.
            config = opencode_config(
                _without_v1(endpoint.base_url) + "/v1",
                endpoint.model,
                npm="@ai-sdk/anthropic",
                name=endpoint.label,
                models=offered,
            )
        return [], {KEY_ENV: secret, "OPENCODE_CONFIG_CONTENT": config}, OTHER_UNSET
    if agent == "gemini":
        raise ValueError(
            "Gemini CLI can't use a custom endpoint. Use Claude Code, Codex or "
            "opencode, or clear the custom endpoint."
        )
    raise ValueError(f"{agent} can't use a custom endpoint.")


def offered_models(endpoint: Endpoint, key: str) -> tuple[str, ...]:
    """Every model the endpoint lists (asked with a short timeout), the configured one
    first when the server doesn't list it; just that one when it can't be asked."""
    listed = endpoint_probe.list_models(
        endpoint.kind, endpoint.base_url, key, endpoint_probe.SESSION_TIMEOUT
    ).get("models")
    names = [m for m in listed if isinstance(m, str) and m] if listed else []
    if endpoint.model not in names:
        names.insert(0, endpoint.model)
    return tuple(dict.fromkeys(names))


def for_session(
    project: Path, agent: str, profile_id: str = ""
) -> SessionEndpoint | None:
    """How ``agent`` runs on the project's effective endpoint; None with an explicit
    API profile or no endpoint. ValueError when the agent can't use it. Asks the
    endpoint for its models (a short, blocking request: call it off the event loop)."""
    if profile_id:
        return None
    found = effective(project)
    if found is None:
        return None
    scope, endpoint = found
    key = ""
    if endpoint.has_key:
        key = secret_store.get(account(scope, project)) or ""
        if not key:
            raise ValueError(
                "The custom endpoint's key is no longer in the keychain. Set the "
                "endpoint's key again."
            )
    # Refused before anything is asked of the endpoint.
    session_runtime(endpoint, key, agent)
    models = offered_models(endpoint, key)
    args, env, unset = session_runtime(endpoint, key, agent, models)
    return SessionEndpoint(
        endpoint=endpoint, args=args, env=env, unset=unset, models=models
    )


def choices(applied: SessionEndpoint) -> list[dict[str, Any]]:
    """The models a session on the endpoint offers, the configured one the default."""
    endpoint = applied.endpoint
    hint = endpoint.label + " · " + endpoint.host
    return [
        {"id": m, "name": m, "hint": hint, "is_default": m == endpoint.model}
        for m in applied.models or (endpoint.model,)
    ]


# --- CLI -----------------------------------------------------------------------------


def _stdin() -> dict[str, Any]:
    try:
        sent = json.loads(sys.stdin.readline())
    except ValueError:
        raise ValueError("Send the endpoint as one JSON line.") from None
    if not isinstance(sent, dict):
        raise TypeError("Send the endpoint as one JSON object.")
    return sent


def register(subparsers: argparse._SubParsersAction[argparse.ArgumentParser]) -> None:
    """Add ``endpoint show|set|clear|detect|models|test [--project P]
    [--scope project|global]``."""
    parser = subparsers.add_parser(
        "endpoint",
        help="show, set or clear the custom model endpoint the coding agent uses, "
        "find local model servers, list an endpoint's models or test one "
        "(set, models and test read one JSON line from stdin)",
    )
    parser.add_argument(
        "action", choices=["show", "set", "clear", "detect", "models", "test"]
    )
    parser.add_argument("--project", type=Path, default=None)
    parser.add_argument("--scope", choices=["project", "global"], default="project")


def run(args: argparse.Namespace) -> int:
    """Run ``joinery endpoint <action>``; prints one JSON object. Errors return 1."""
    scope: Scope = args.scope
    try:
        if args.action == "detect":
            print(json.dumps({"found": endpoint_probe.detect()}, ensure_ascii=False))
            return 0
        if args.project is None:
            raise ValueError("Say which project: --project P.")
        project = Path(args.project)
        if args.action == "show":
            data: dict[str, Any] = show(project)
        elif args.action == "set":
            data = {"endpoint": set_endpoint(project, scope, _stdin()).public()}
        elif args.action == "models":
            sent = _stdin()
            if sent.get("scope", scope) not in ("project", "global"):
                raise ValueError("scope is project or global.")
            unknown = set(sent) - {"kind", "base_url", "key", "keep_key", "scope"}
            if unknown:
                raise ValueError("Unknown endpoint setting: " + min(unknown) + ".")
            kind = check_kind(sent.get("kind"))
            url = check_url(sent.get("base_url"))
            key = key_for(project, sent.get("scope", scope), url, sent)
            data = endpoint_probe.list_models(kind, url, key)
            if "error" in data:
                print(json.dumps(data))
                return 1
        elif args.action == "test":
            sent = _stdin()
            unknown = set(sent) - {"kind", "base_url", "model", "key", "keep_key"}
            if unknown:
                raise ValueError("Unknown endpoint setting: " + min(unknown) + ".")
            endpoint = validate(
                sent.get("kind"), sent.get("base_url"), sent.get("model")
            )
            key = key_for(project, scope, endpoint.base_url, sent)
            data = endpoint_probe.test(
                endpoint.kind, endpoint.base_url, endpoint.model, key
            )
        else:
            clear(project, scope)
            data = {"endpoint": None}
    except (OSError, TypeError, ValueError) as exc:
        print(json.dumps({"error": str(exc)}))
        return 1
    print(json.dumps(data, ensure_ascii=False))
    return 0
