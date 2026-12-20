"""Add-ons: community integrations the user installs per project (ADR 0097).

An add-on is described by a manifest (``addons/schema/addon.schema.json``,
``docs/addons/manifest.md``): what it is, what it may touch and how it runs.
Four kinds, each fitting an existing rule rather than making a new one:

* ``tool`` / ``mcp`` — the standing custom-tool exception: the user's own
  program or MCP, outputs recorded ``origin: custom-tool``.
* ``generative`` — the user's install is their approval for this project: while
  it stays installed, enabled and its reviewed manifest intact, the tools it
  declares as generating and the hosts it declares pass without a per-call
  stop. Disabled, removed or edited, they stop again (and only the user's own
  ``joinery approve generation <target>``, ADR 0095, releases one call).
  Outputs are ``origin: custom-tool`` with the add-on id, never tool-created.
* ``library`` — the user's own import from the Add-ons hub
  (``origin: human-import``); agents never reach it, and its hosts join the
  project's asset-site stop.

Only the user installs, enables, disables, configures or removes an add-on: each
of those refuses under an agent (``joinery.agents.running_agent``, the same
signals the hook uses) and the hook refuses the command in any agent's shell
(``joinery.policy``). Listing and reading one are open to everyone, so an agent
may say an installed add-on exists.

The record lives in ``joinery.toml`` (``[[addons.installed]]``) with the
manifest's SHA-256; the reviewed manifest itself is copied to
``.joinery/addons/<id>/addon.json`` on the machine that installed it. An add-on
counts as installed only when both agree, so a manifest edited afterwards, or a
record pulled from a teammate without a local install, grants nothing.

This module reads local manifest files only: no network installs yet.
"""

from __future__ import annotations

import datetime
import hashlib
import json
import os
import re
import tempfile
import tomllib
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Any

from joinery import secret_store
from joinery.catalog import ROOT, load_catalog
from joinery.platform_support import private_file
from joinery.policy import load_denylist, normalise

if TYPE_CHECKING:
    from jsonschema import Draft202012Validator

SCHEMA_PATH = ROOT / "addons" / "schema" / "addon.schema.json"
#: Where an installed add-on's reviewed manifest is kept, per project.
STORE = Path(".joinery") / "addons"
KINDS = ("tool", "mcp", "library", "generative")

#: Values that look like credentials have no place in a manifest.
_SECRET_LIKE = re.compile(
    r"(?:sk|pk|rk)[-_][A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{20,}"
    r"|xox[abpr]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----"
)
_BLOCK = re.compile(r"\n*\[\[addons\.installed\]\]\n(?:[^\[\n].*\n?)*")


class AddonError(ValueError):
    """A refusal with a message meant for the user."""


@dataclass(frozen=True)
class Manifest:
    """A validated manifest and the exact bytes that were reviewed."""

    data: dict[str, Any]
    sha256: str

    @property
    def id(self) -> str:
        return str(self.data["id"])

    @property
    def kind(self) -> str:
        return str(self.data["kind"])

    @property
    def hosts(self) -> tuple[str, ...]:
        return tuple(self.data["permissions"]["network"]["hosts"])

    @property
    def server(self) -> str:
        entry = self.data["entry"]
        return str(entry.get("server", "")) if entry["type"] == "mcp" else ""

    @property
    def generative_tools(self) -> tuple[str, ...]:
        return tuple(self.data.get("generative", {}).get("tools", ()))

    @property
    def example(self) -> bool:
        return bool(self.data.get("example", False))


@dataclass(frozen=True)
class Installed:
    """One add-on as this project records it, checked against its manifest."""

    id: str
    version: str
    kind: str
    enabled: bool
    sha256: str
    installed_by: str
    installed_at: str
    manifest: Manifest | None = None
    problem: str = ""
    extra: dict[str, Any] = field(default_factory=dict)

    @property
    def active(self) -> bool:
        """Enabled, and its local manifest is the one that was reviewed."""
        return self.enabled and self.manifest is not None and not self.problem


# -- validation ----------------------------------------------------------------


def _validator() -> Draft202012Validator:
    # Imported here: the policy hook loads this module on every tool call, and only
    # an add-on's manifest is ever validated.
    from jsonschema import Draft202012Validator

    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    return Draft202012Validator(schema)


def _strings(value: object) -> list[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return [s for v in value.values() for s in _strings(v)]
    if isinstance(value, list):
        return [s for v in value for s in _strings(v)]
    return []


def problems(data: object) -> list[str]:
    """Everything wrong with a manifest, in plain words; [] when it is valid.

    The schema first, then what it can't express: the policy's denylist (a
    non-generative add-on may not reach a generative host or package, and only
    a library may name an asset site), clashes with preferred tools' servers,
    and values that look like credentials.
    """
    errors = sorted(_validator().iter_errors(data), key=lambda e: list(e.absolute_path))
    found = [
        f"{'/'.join(str(p) for p in e.absolute_path) or '(manifest)'}: {e.message}"
        for e in errors
    ]
    if found or not isinstance(data, dict):
        return found or ["the manifest must be a JSON object"]
    kind = data["kind"]
    denylist = load_denylist()
    for host in data["permissions"]["network"]["hosts"]:
        generative_host = any(
            host == d or host.endswith("." + d) for d in denylist.hosts
        )
        asset_host = any(host == d or host.endswith("." + d) for d in denylist.assets)
        if generative_host and kind != "generative":
            found.append(
                f"permissions/network/hosts: {host} is a generative service; "
                "the add-on must be kind generative"
            )
        if asset_host and kind != "library":
            found.append(
                f"permissions/network/hosts: {host} is an asset site; only a "
                "library add-on (the user's own import) may reach it"
            )
    package = data["entry"].get("package")
    if (
        isinstance(package, dict)
        and normalise(str(package.get("name", ""))) in denylist.packages
        and kind != "generative"
    ):
        found.append(
            f"entry/package: {package['name']} is a generative package; the "
            "add-on must be kind generative"
        )
    if data["entry"]["type"] == "mcp":
        server = str(data["entry"]["server"])
        catalog = load_catalog()
        taken = {t.mcp.server for t in catalog.tool if t.mcp} | set(
            catalog.builtin_servers
        )
        if server.replace("-", "_") in {s.replace("-", "_") for s in taken}:
            found.append(
                f"entry/server: {server} clashes with a preferred tool's server"
            )
    if kind == "generative":
        declared = data.get("generative", {}).get("tools", [])
        if data["entry"]["type"] == "mcp" and not declared:
            found.append(
                "generative/tools: a generative MCP add-on must name the tools "
                "that generate, so the user's install covers exactly those"
            )
    if any(_SECRET_LIKE.search(s) for s in _strings(data)):
        found.append("the manifest contains something that looks like a credential")
    return found


def load_manifest(path: Path) -> Manifest:
    """Read and validate one local manifest file."""
    try:
        raw = path.read_bytes()
    except OSError as exc:
        raise AddonError(f"Can't read {path}: {exc.strerror or exc}") from None
    try:
        data = json.loads(raw)
    except ValueError:
        raise AddonError(f"{path} is not valid JSON.") from None
    found = problems(data)
    if found:
        raise AddonError(
            f"{path} is not a valid add-on manifest:\n  " + "\n  ".join(found)
        )
    return Manifest(data=data, sha256=hashlib.sha256(raw).hexdigest())


def summary(manifest: Manifest) -> dict[str, Any]:
    """What the user reviews before installing: labels, reach, cost, licence."""
    data = manifest.data
    perms = data["permissions"]
    out: dict[str, Any] = {
        "id": manifest.id,
        "name": data["name"],
        "version": data["version"],
        "kind": manifest.kind,
        "generative": bool(perms["generative"]),
        "example": manifest.example,
        "author": data["author"]["name"],
        "homepage": data["homepage"],
        "licence": data["licence"],
        "summary": data["summary"],
        "hosts": list(manifest.hosts),
        "mcp_server": manifest.server,
        "writes": list(perms["writes"]),
        "imports_assets": bool(perms["imports_assets"]),
        "origin": data["outputs"]["origin"],
        "sha256": manifest.sha256,
    }
    if manifest.kind == "generative":
        gen = data["generative"]
        out["sends"] = gen["sends"]
        out["sends_to"] = gen["to"]
        out["cost"] = gen["cost"]
        out["generative_tools"] = list(manifest.generative_tools)
    if manifest.kind == "library":
        out["library_licences"] = data["library"]["licences"]
        out["attribution"] = data["library"]["attribution"]
    return out


# -- the project record ----------------------------------------------------------


def _config(project: Path) -> Path:
    return project / "joinery.toml"


def _records(project: Path) -> list[dict[str, Any]]:
    try:
        raw = tomllib.loads(_config(project).read_text(encoding="utf-8"))
    except (OSError, tomllib.TOMLDecodeError):
        return []
    section = raw.get("addons", {})
    rows = section.get("installed", []) if isinstance(section, dict) else []
    return [r for r in rows if isinstance(r, dict) and isinstance(r.get("id"), str)]


def _toml_value(value: object) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (list, tuple)):
        return "[" + ", ".join(json.dumps(str(v)) for v in value) + "]"
    return json.dumps(str(value))


def _write_records(project: Path, rows: list[dict[str, Any]]) -> None:
    """Replace every ``[[addons.installed]]`` block; other settings stay."""
    path = _config(project)
    text = path.read_text(encoding="utf-8") if path.is_file() else ""
    if re.search(r"^\[addons(?:\.[a-z_]+)?\]\s*$", text, re.MULTILINE):
        raise AddonError("joinery.toml keeps [addons] in a form Joinery can't edit.")
    text = _BLOCK.sub("\n", text).rstrip("\n")
    blocks = []
    for row in sorted(rows, key=lambda r: str(r["id"])):
        lines = ["[[addons.installed]]"]
        lines += [f"{key} = {_toml_value(value)}" for key, value in row.items()]
        blocks.append("\n".join(lines))
    body = (text + "\n\n" if text else "") + "\n\n".join(blocks)
    try:
        tomllib.loads(body)
    except tomllib.TOMLDecodeError as exc:
        raise AddonError(
            f"Refusing to write a joinery.toml that won't parse: {exc}"
        ) from None
    path.write_text(body.rstrip("\n") + "\n", encoding="utf-8")


def _stored(project: Path, addon_id: str) -> Path:
    return project / STORE / addon_id / "addon.json"


def installed(project: Path) -> list[Installed]:
    """Every add-on joinery.toml records, each checked against its local manifest."""
    out: list[Installed] = []
    for row in _records(project):
        addon_id = str(row["id"])
        sha = str(row.get("manifest_sha256", ""))
        manifest: Manifest | None = None
        problem = ""
        path = _stored(project, addon_id)
        if not path.is_file():
            problem = "not set up on this computer: review and install it here"
        else:
            try:
                manifest = load_manifest(path)
            except AddonError as exc:
                problem = str(exc)
            else:
                if manifest.sha256 != sha or manifest.id != addon_id:
                    manifest, problem = None, "its manifest changed after install"
        out.append(
            Installed(
                id=addon_id,
                version=str(row.get("version", "")),
                kind=str(row.get("kind", "")),
                enabled=bool(row.get("enabled", False)),
                sha256=sha,
                installed_by=str(row.get("installed_by", "")),
                installed_at=str(row.get("installed_at", "")),
                manifest=manifest,
                problem=problem,
            )
        )
    return out


def find(project: Path, addon_id: str) -> Installed:
    for row in installed(project):
        if row.id == addon_id:
            return row
    raise AddonError(f"{addon_id} is not installed in this project.")


# -- what enforcement reads (joinery.hook) ---------------------------------------


def active(project: Path) -> list[Manifest]:
    """Manifests of enabled add-ons whose reviewed manifest is intact."""
    return [row.manifest for row in installed(project) if row.active and row.manifest]


def mcp_servers(project: Path) -> set[str]:
    """MCP servers of active non-library add-ons: allowed, judged per call."""
    return {m.server for m in active(project) if m.server}


def generative_tools(project: Path, server: str) -> tuple[str, ...]:
    """Tools an installed generative add-on declares on ``server``.

    Read from every *installed* generative add-on, enabled or not and intact or
    not: declaring a tool generative only ever adds a stop, so a disabled or
    edited add-on can't make its server's tools look harmless. The hook lifts
    the stop only for :func:`allowed_generative_tools`.
    """
    names: list[str] = []
    for row in installed(project):
        manifest = row.manifest or _unchecked(project, row.id)
        if manifest is None or manifest.kind != "generative":
            continue
        if manifest.server.replace("-", "_") == server.replace("-", "_"):
            names += manifest.generative_tools
    return tuple(dict.fromkeys(names))


def allowed_generative_tools(project: Path, server: str) -> tuple[str, ...]:
    """Tools an *active* generative add-on declares on ``server``: the user's
    install is their approval for this project (ADR 0097, 2026-12-01), so these
    calls pass without a per-call stop.

    Only an enabled add-on whose reviewed manifest is intact counts. Turning it
    off, removing it, or any change to its manifest ends the permission at once,
    and :func:`generative_tools` stops the same tools again.
    """
    names: list[str] = []
    for manifest in active(project):
        if manifest.kind != "generative":
            continue
        if manifest.server.replace("-", "_") == server.replace("-", "_"):
            names += manifest.generative_tools
    return tuple(dict.fromkeys(names))


def allowed_generative_hosts(project: Path) -> tuple[str, ...]:
    """Hosts *active* generative add-ons declare: an agent's direct call to
    exactly one of them passes, for the same reason and on the same terms as
    :func:`allowed_generative_tools`. Never an asset site: the manifest check
    refuses one outside a library add-on."""
    hosts: list[str] = []
    for manifest in active(project):
        if manifest.kind == "generative":
            hosts += manifest.hosts
    # Belt and braces: an asset site (global or a library add-on's) is never
    # released, whatever a manifest says.
    assets = (*load_denylist().assets, *library_hosts(project))
    return tuple(
        dict.fromkeys(
            h.lower()
            for h in hosts
            if not any(h.lower() == a or h.lower().endswith("." + a) for a in assets)
        )
    )


def addon_for_server(project: Path, server: str) -> Manifest | None:
    """The active add-on that runs ``server``, if any: its outputs are recorded
    ``origin: custom-tool`` under its id (and ``generative = true`` for a
    generative one), never tool-created."""
    for manifest in active(project):
        if manifest.server and manifest.server.replace("-", "_") == server.replace(
            "-", "_"
        ):
            return manifest
    return None


def generative_hosts(project: Path) -> tuple[str, ...]:
    """Hosts installed generative add-ons declare: a direct agent call to one
    stops with that host as the target, like a denylisted service, unless the
    add-on is active (:func:`allowed_generative_hosts`)."""
    return _hosts(project, "generative")


def library_hosts(project: Path) -> tuple[str, ...]:
    """Hosts installed library add-ons declare: they join the asset-site stop,
    so an agent never fetches from a library the user imports from."""
    return _hosts(project, "library")


def _hosts(project: Path, kind: str) -> tuple[str, ...]:
    hosts: list[str] = []
    for row in installed(project):
        manifest = row.manifest or _unchecked(project, row.id)
        if manifest is not None and manifest.kind == kind:
            hosts += manifest.hosts
    return tuple(dict.fromkeys(h.lower() for h in hosts))


def _unchecked(project: Path, addon_id: str) -> Manifest | None:
    """A stored manifest read for the stops it adds, even when it no longer
    matches its record: stops are never lifted by a broken install."""
    try:
        raw = _stored(project, addon_id).read_bytes()
        data = json.loads(raw)
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict) or not isinstance(data.get("permissions"), dict):
        return None
    try:
        return Manifest(data=data, sha256=hashlib.sha256(raw).hexdigest())
    except (KeyError, TypeError):
        return None


# -- the user's own acts -----------------------------------------------------------


def _as_user(action: str, addon_id: str) -> None:
    from joinery.agents import running_agent

    if running_agent():
        raise AddonError(
            f"Only the user can {action} an add-on: from the Add-ons hub, or "
            f"`joinery addons {action} {addon_id} --project <path>` in their own "
            "terminal. An agent may say which add-ons are installed, never "
            "install, enable or suggest one."
        )


def _now() -> str:
    return datetime.datetime.now(datetime.UTC).isoformat(timespec="seconds")


def install(
    project: Path,
    manifest_path: Path,
    installed_by: str,
    *,
    allow_example: bool = False,
) -> dict[str, Any]:
    """Record the user's install of a local manifest and keep the reviewed copy.

    The caller has shown :func:`summary` and the user accepted it. Installing
    enables the add-on; for a generative add-on that is the user's approval for
    this project, so its declared tools and hosts pass while it stays enabled
    and intact (ADR 0097).
    """
    manifest = load_manifest(manifest_path)
    _as_user("install", manifest.id)
    if not installed_by.strip():
        raise AddonError("Identify who is installing with --by YOUR_NAME.")
    if manifest.example and not allow_example:
        raise AddonError(
            f"{manifest.id} is a documentation example. Install it only to try "
            "the flow, with --allow-example."
        )
    if not _config(project).is_file():
        raise AddonError(f"{project} has no joinery.toml: is it a Joinery project?")
    rows = [r for r in _records(project) if r["id"] != manifest.id]
    other = {str(r.get("server", "")) for r in rows if r.get("server")}
    if manifest.server and manifest.server in other:
        raise AddonError(f"Another add-on already uses the server {manifest.server}.")
    target = _stored(project, manifest.id)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(manifest_path.read_bytes())
    row: dict[str, Any] = {
        "id": manifest.id,
        "version": manifest.data["version"],
        "kind": manifest.kind,
        "generative": manifest.kind == "generative",
        "enabled": True,
        "manifest_sha256": manifest.sha256,
        "source": "local",
        "installed_by": installed_by.strip(),
        "installed_at": _now(),
    }
    if manifest.server:
        row["server"] = manifest.server
    if manifest.hosts:
        row["hosts"] = list(manifest.hosts)
    rows.append(row)
    _write_records(project, rows)
    return {**summary(manifest), "installed": True, "enabled": True}


def set_enabled(project: Path, addon_id: str, enabled: bool) -> dict[str, Any]:
    _as_user("enable" if enabled else "disable", addon_id)
    rows = _records(project)
    hit = next((r for r in rows if r["id"] == addon_id), None)
    if hit is None:
        raise AddonError(f"{addon_id} is not installed in this project.")
    if enabled:
        row = find(project, addon_id)
        if row.problem:
            raise AddonError(f"{addon_id} can't be enabled: {row.problem}.")
    hit["enabled"] = enabled
    _write_records(project, rows)
    return {"id": addon_id, "enabled": enabled}


def remove(project: Path, addon_id: str) -> dict[str, Any]:
    """Forget the add-on and its secrets. Files it made stay, with their lock
    entries (custom-tool or human-import), so provenance is never rewritten."""
    _as_user("remove", addon_id)
    rows = _records(project)
    if not any(r["id"] == addon_id for r in rows):
        raise AddonError(f"{addon_id} is not installed in this project.")
    _write_records(project, [r for r in rows if r["id"] != addon_id])
    folder = project / STORE / addon_id
    for child in sorted(folder.glob("*"), reverse=True):
        if child.is_file():
            child.unlink()
    if folder.is_dir():
        folder.rmdir()
    forget_secrets(project, addon_id)
    return {"id": addon_id, "removed": True}


# -- configuration and secrets -----------------------------------------------------


def secrets_path() -> Path:
    override = os.environ.get("JOINERY_ADDON_SECRETS_FILE")
    return (
        Path(override)
        if override
        else Path.home() / ".config/joinery/addon-secrets.json"
    )


def _secret_key(project: Path, addon_id: str) -> str:
    where = hashlib.sha256(str(project.resolve()).encode()).hexdigest()[:16]
    return f"{where}:{addon_id}"


def _read_secrets() -> dict[str, dict[str, str]]:
    try:
        raw = json.loads(secrets_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return raw if isinstance(raw, dict) else {}


def _write_secrets(data: dict[str, dict[str, str]]) -> None:
    """Like api_profiles: a private file outside every project, written atomically."""
    path = secrets_path()
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    descriptor, name = tempfile.mkstemp(prefix=".addon-secrets-", dir=path.parent)
    try:
        with os.fdopen(descriptor, "w") as stream:
            private_file(Path(name))
            json.dump(data, stream)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def _account(project: Path, addon_id: str) -> str:
    return "addon:" + _secret_key(project, addon_id)


def load_secrets(project: Path, addon_id: str) -> dict[str, str]:
    """This add-on's secrets: from the OS keychain when there is one
    (joinery.secret_store), else the private file. An entry still in the file
    moves to the keychain the first time it is read there."""
    key = _secret_key(project, addon_id)
    stored = secret_store.get(_account(project, addon_id))
    if stored is not None:
        try:
            value = json.loads(stored)
        except ValueError:
            value = None
        if isinstance(value, dict):
            return {str(k): str(v) for k, v in value.items()}
    data = _read_secrets()
    mine = data.get(key)
    if not isinstance(mine, dict):
        return {}
    if secret_store.put(_account(project, addon_id), json.dumps(mine)):
        data.pop(key)
        _write_secrets(data)
    return {str(k): str(v) for k, v in mine.items()}


def _save_secrets(project: Path, addon_id: str, mine: dict[str, str]) -> str:
    """Keep the secrets; returns where ("keychain" or "file")."""
    key = _secret_key(project, addon_id)
    data = _read_secrets()
    if secret_store.put(_account(project, addon_id), json.dumps(mine)):
        if data.pop(key, None) is not None:
            _write_secrets(data)
        return "keychain"
    data[key] = mine
    _write_secrets(data)
    return "file"


def forget_secrets(project: Path, addon_id: str) -> None:
    secret_store.delete(_account(project, addon_id))
    data = _read_secrets()
    if data.pop(_secret_key(project, addon_id), None) is not None:
        _write_secrets(data)


def configure(project: Path, addon_id: str, values: object) -> dict[str, Any]:
    """Save settings read from stdin (never argv). Secrets go to the private
    store; plain settings beside the reviewed manifest. Returns which keys are
    set, never a secret's value."""
    _as_user("configure", addon_id)
    row = find(project, addon_id)
    if row.manifest is None:
        raise AddonError(f"{addon_id} can't be configured: {row.problem}.")
    if not isinstance(values, dict):
        raise AddonError("Settings must be a JSON object of key: value.")
    fields = {f["key"]: f for f in row.manifest.data.get("config", [])}
    unknown = sorted(set(values) - set(fields))
    if unknown:
        raise AddonError(f"{addon_id} has no setting {', '.join(unknown)}.")
    mine = load_secrets(project, addon_id)
    changed = False
    plain_path = _stored(project, addon_id).with_name("config.json")
    try:
        plain = json.loads(plain_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        plain = {}
    for key, value in values.items():
        spec = fields[key]
        if spec["kind"] == "bool":
            if not isinstance(value, bool):
                raise AddonError(f"{spec['label']} is yes or no.")
        elif not isinstance(value, str) or any(ord(c) < 32 for c in value):
            raise AddonError(f"{spec['label']} must be one line of text.")
        if spec["kind"] == "choice" and value not in spec["choices"]:
            raise AddonError(
                f"{spec['label']} must be one of {', '.join(spec['choices'])}."
            )
        if spec["kind"] == "secret":
            mine[key] = str(value).strip()
            changed = True
        else:
            plain[key] = value
    where = _save_secrets(project, addon_id, mine) if changed else ""
    plain_path.write_text(json.dumps(plain, indent=2) + "\n", encoding="utf-8")
    missing = [
        k
        for k, f in fields.items()
        if f.get("required") and k not in mine and k not in plain
    ]
    out: dict[str, Any] = {
        "id": addon_id,
        "set": sorted({*mine, *plain}),
        "missing": missing,
    }
    if where:
        out["secrets_in"] = where
    return out


def entry_env(project: Path, addon_id: str) -> dict[str, str]:
    """Environment a launched entry receives: each configured setting under its
    declared variable. The only way a secret reaches an add-on."""
    row = find(project, addon_id)
    if row.manifest is None:
        return {}
    mine = load_secrets(project, addon_id)
    try:
        plain = json.loads(
            _stored(project, addon_id)
            .with_name("config.json")
            .read_text(encoding="utf-8")
        )
    except (OSError, ValueError):
        plain = {}
    env: dict[str, str] = {}
    for spec in row.manifest.data.get("config", []):
        name = spec.get("env")
        value = mine.get(spec["key"], plain.get(spec["key"], spec.get("default")))
        if name and value is not None:
            env[name] = str(value).lower() if isinstance(value, bool) else str(value)
    return env
