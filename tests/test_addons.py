"""Add-ons (ADR 0097): only the user installs one, a manifest is checked against
the policy, a generative add-on's tools stop on every call until the user
approves that call, and a library's hosts join the project's asset-site stop.

Local manifest files only: nothing here touches the network."""

from __future__ import annotations

import argparse
import io
import json
import os
import stat
from pathlib import Path
from typing import Any

import pytest

from joinery import addons, addons_cli, generative_approval, hook
from joinery.lockfile import HumanImport
from joinery.policy import Severity, load_denylist, user_only_violation

EXAMPLES = Path(__file__).resolve().parents[1] / "addons" / "examples"
GENERATIVE = EXAMPLES / "generative-3d.addon.json"
LIBRARY = EXAMPLES / "cc0-textures.addon.json"
TOOL = EXAMPLES / "local-tool.addon.json"


@pytest.fixture
def project(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    root = tmp_path / "game"
    root.mkdir()
    (root / "joinery.toml").write_text("[tools]\nenabled = []\n", encoding="utf-8")
    monkeypatch.setenv("JOINERY_ADDON_SECRETS_FILE", str(tmp_path / "secrets.json"))
    monkeypatch.setenv("CLAUDE_PROJECT_DIR", str(root))
    return root


def _manifest(tmp_path: Path, change: dict[str, Any], base: Path = TOOL) -> Path:
    data = json.loads(base.read_text(encoding="utf-8"))
    for dotted, value in change.items():
        node = data
        *parents, last = dotted.split(".")
        for key in parents:
            node = node[key]
        node[last] = value
    path = tmp_path / "changed.addon.json"
    path.write_text(json.dumps(data), encoding="utf-8")
    return path


def _mcp(tool: str) -> dict[str, object]:
    return {"hook_event_name": "PreToolUse", "tool_name": tool, "tool_input": {}}


def _bash(command: str) -> dict[str, object]:
    return {
        "hook_event_name": "PreToolUse",
        "tool_name": "Bash",
        "tool_input": {"command": command},
    }


def _fetch(url: str) -> dict[str, object]:
    return {
        "hook_event_name": "PreToolUse",
        "tool_name": "WebFetch",
        "tool_input": {"url": url},
    }


def _as_agent(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("joinery.agents.running_agent", lambda *a, **k: "claude")


# -- manifests -------------------------------------------------------------------


@pytest.mark.parametrize("path", [GENERATIVE, LIBRARY, TOOL])
def test_the_examples_are_valid_and_marked_as_examples(path: Path) -> None:
    manifest = addons.load_manifest(path)
    assert manifest.example
    assert manifest.data["outputs"]["origin"] != "tool-created"


def test_a_generative_summary_says_what_it_sends_where_and_its_cost() -> None:
    info = addons.summary(addons.load_manifest(GENERATIVE))
    assert info["generative"] is True
    assert info["sends"] and info["sends_to"] and info["cost"]["model"] == "credits"
    assert info["generative_tools"] == ["text_to_3d", "image_to_3d", "retexture"]
    assert info["origin"] == "custom-tool"


@pytest.mark.parametrize(
    ("change", "base"),
    [
        ({"permissions.generative": True}, TOOL),  # generative hidden under a tool
        ({"kind": "tool"}, GENERATIVE),  # generative block on a non-generative kind
        ({"outputs.origin": "tool-created"}, TOOL),
        (
            {"outputs.origin": "custom-tool"},
            LIBRARY,
        ),  # a library import is human-import
        ({"permissions.mcp": True}, LIBRARY),  # agents never call a library
        ({"generative.tools": []}, GENERATIVE),  # each generating tool must be named
        ({"permissions.writes": [".joinery/x"]}, TOOL),
        ({"permissions.writes": ["../outside"]}, TOOL),
        ({"permissions.network.hosts": ["*.example.com"]}, TOOL),
        ({"entry.server": "blender"}, GENERATIVE),  # a preferred tool's server
        ({"homepage": "http://insecure.example.com"}, TOOL),
    ],
)
def test_manifests_that_break_the_rules_are_refused(
    tmp_path: Path, change: dict[str, Any], base: Path
) -> None:
    with pytest.raises(addons.AddonError):
        addons.load_manifest(_manifest(tmp_path, change, base))


def test_a_secret_field_may_not_carry_a_default(tmp_path: Path) -> None:
    data = json.loads(GENERATIVE.read_text(encoding="utf-8"))
    data["config"][0]["default"] = "anything"
    assert addons.problems(data)


def test_a_non_generative_add_on_may_not_reach_a_denylisted_service(
    tmp_path: Path,
) -> None:
    denylist = load_denylist()
    host = "api." + denylist.hosts[0]
    found = addons.problems(
        json.loads(
            _manifest(tmp_path, {"permissions.network.hosts": [host]}).read_text()
        )
    )
    assert any("must be kind generative" in p for p in found)
    asset = denylist.assets[0]
    found = addons.problems(
        json.loads(
            _manifest(tmp_path, {"permissions.network.hosts": [asset]}).read_text()
        )
    )
    assert any("only a library" in p for p in found)


def test_a_manifest_holding_a_credential_is_refused(tmp_path: Path) -> None:
    fake = "sk-" + "a1" * 12  # shaped like a key, not one
    path = _manifest(tmp_path, {"description": f"use {fake}"})
    with pytest.raises(addons.AddonError, match="credential"):
        addons.load_manifest(path)


# -- the user's own acts -----------------------------------------------------------


def test_install_records_joinery_toml_and_keeps_the_reviewed_copy(
    project: Path,
) -> None:
    result = addons.install(project, TOOL, "Ada", allow_example=True)
    assert result["installed"] and result["enabled"]
    text = (project / "joinery.toml").read_text(encoding="utf-8")
    assert "[[addons.installed]]" in text and 'id = "example.aseprite-cli"' in text
    assert "[tools]" in text  # other settings stay
    assert (project / ".joinery/addons/example.aseprite-cli/addon.json").is_file()
    (row,) = addons.installed(project)
    assert row.active and row.installed_by == "Ada" and row.kind == "tool"


def test_examples_install_only_when_asked(project: Path) -> None:
    with pytest.raises(addons.AddonError, match="documentation example"):
        addons.install(project, TOOL, "Ada")


def test_install_needs_a_name(project: Path) -> None:
    with pytest.raises(addons.AddonError, match="--by"):
        addons.install(project, TOOL, " ", allow_example=True)


@pytest.mark.parametrize("act", ["install", "enable", "disable", "remove", "configure"])
def test_every_change_refuses_under_an_agent(
    project: Path, monkeypatch: pytest.MonkeyPatch, act: str
) -> None:
    addons.install(project, TOOL, "Ada", allow_example=True)
    _as_agent(monkeypatch)
    calls = {
        "install": lambda: addons.install(
            project, GENERATIVE, "Ada", allow_example=True
        ),
        "enable": lambda: addons.set_enabled(project, "example.aseprite-cli", True),
        "disable": lambda: addons.set_enabled(project, "example.aseprite-cli", False),
        "remove": lambda: addons.remove(project, "example.aseprite-cli"),
        "configure": lambda: addons.configure(project, "example.aseprite-cli", {}),
    }
    with pytest.raises(addons.AddonError, match="Only the user"):
        calls[act]()
    assert [r.id for r in addons.installed(project)] == ["example.aseprite-cli"]


def test_an_agent_may_still_list_and_read(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    addons.install(project, TOOL, "Ada", allow_example=True)
    _as_agent(monkeypatch)
    assert [r.id for r in addons.installed(project)] == ["example.aseprite-cli"]


def test_the_hook_refuses_changes_in_any_agents_shell() -> None:
    for act in ("install x.json", "remove x", "enable x", "disable x", "configure x"):
        verdict = user_only_violation(f"uv run joinery addons {act} --project p")
        assert verdict is not None and verdict.severity is Severity.DENY
    assert user_only_violation("joinery addons list --project p") is None
    assert user_only_violation("joinery addons info x --project p") is None
    assert user_only_violation("echo 'joinery addons install x'") is None


def test_disable_enable_and_remove(project: Path) -> None:
    addons.install(project, TOOL, "Ada", allow_example=True)
    addons.set_enabled(project, "example.aseprite-cli", False)
    assert not addons.installed(project)[0].active
    addons.set_enabled(project, "example.aseprite-cli", True)
    assert addons.installed(project)[0].active
    addons.remove(project, "example.aseprite-cli")
    assert addons.installed(project) == []
    assert not (project / ".joinery/addons/example.aseprite-cli").exists()
    assert "[tools]" in (project / "joinery.toml").read_text(encoding="utf-8")


def test_a_manifest_changed_after_install_grants_nothing(project: Path) -> None:
    addons.install(project, GENERATIVE, "Ada", allow_example=True)
    stored = project / ".joinery/addons/example.generative-3d/addon.json"
    data = json.loads(stored.read_text(encoding="utf-8"))
    data["generative"]["tools"] = ["image_to_3d"]  # tries to un-declare one
    stored.write_text(json.dumps(data), encoding="utf-8")
    (row,) = addons.installed(project)
    assert not row.active and "changed" in row.problem
    assert addons.mcp_servers(project) == set()
    with pytest.raises(addons.AddonError, match="can't be enabled"):
        addons.set_enabled(project, row.id, True)


def test_a_record_pulled_without_a_local_install_is_not_active(project: Path) -> None:
    addons.install(project, TOOL, "Ada", allow_example=True)
    (project / ".joinery/addons/example.aseprite-cli/addon.json").unlink()
    (row,) = addons.installed(project)
    assert not row.active and "not set up on this computer" in row.problem


# -- configuration and secrets ----------------------------------------------------


def test_secrets_stay_out_of_the_project_and_reach_the_entry_by_env(
    project: Path, tmp_path: Path
) -> None:
    addons.install(project, GENERATIVE, "Ada", allow_example=True)
    fake = "not-a-real-key-123"
    out = addons.configure(project, "example.generative-3d", {"api_key": fake})
    assert out["set"] == ["api_key"] and out["missing"] == []
    assert fake not in json.dumps(out)
    for path in project.rglob("*"):
        if path.is_file():
            assert fake not in path.read_text(encoding="utf-8", errors="ignore")
    secrets = tmp_path / "secrets.json"
    assert fake in secrets.read_text(encoding="utf-8")
    if os.name != "nt":
        assert stat.S_IMODE(secrets.stat().st_mode) == 0o600
    env = addons.entry_env(project, "example.generative-3d")
    assert env == {"EXAMPLE_3D_API_KEY": fake}
    addons.remove(project, "example.generative-3d")
    assert fake not in secrets.read_text(encoding="utf-8")


def test_configure_refuses_unknown_and_bad_values(project: Path) -> None:
    addons.install(project, GENERATIVE, "Ada", allow_example=True)
    with pytest.raises(addons.AddonError, match="no setting"):
        addons.configure(project, "example.generative-3d", {"nope": "x"})
    with pytest.raises(addons.AddonError, match="one of"):
        addons.configure(project, "example.generative-3d", {"style": "photo"})


def test_the_cli_reads_settings_from_stdin_never_argv(
    project: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    addons.install(project, GENERATIVE, "Ada", allow_example=True)
    monkeypatch.setattr("sys.stdin", io.StringIO('{"api_key": "stdin-only-value"}\n'))
    args = argparse.Namespace(
        action="configure",
        target="example.generative-3d",
        project=project,
        by="",
        yes=False,
        allow_example=False,
        json=True,
    )
    assert addons_cli.main(args) == 0
    assert "stdin-only-value" not in capsys.readouterr().out


def test_cli_install_needs_review_then_lists(
    project: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr("sys.stdin", io.StringIO(""))
    base = {"project": project, "by": "Ada", "allow_example": True, "json": True}
    refused = argparse.Namespace(action="install", target=str(TOOL), yes=False, **base)
    assert addons_cli.main(refused) == 1
    assert "Not installed" in capsys.readouterr().out
    ok = argparse.Namespace(action="install", target=str(TOOL), yes=True, **base)
    assert addons_cli.main(ok) == 0
    capsys.readouterr()
    listed = argparse.Namespace(action="list", target="", yes=False, **base)
    assert addons_cli.main(listed) == 0
    rows = json.loads(capsys.readouterr().out)["addons"]
    assert rows[0]["id"] == "example.aseprite-cli" and rows[0]["active"]


# -- enforcement (joinery.hook) ----------------------------------------------------


def test_a_generative_add_on_is_available_but_each_generating_call_stops(
    project: Path,
) -> None:
    before = hook.violation(_mcp("mcp__example-3d__list_jobs"))
    assert before is not None and before.severity is Severity.DENY  # not installed

    addons.install(project, GENERATIVE, "Ada", allow_example=True)
    assert hook.violation(_mcp("mcp__example-3d__list_jobs")) is None  # available
    stopped = hook.violation(_mcp("mcp__example-3d__text_to_3d"))
    assert stopped is not None and stopped.severity is Severity.STOP
    assert stopped.target == "example-3d/text_to_3d"

    generative_approval.approve(project, stopped.target, "Ada")
    assert hook.violation(_mcp("mcp__example-3d__text_to_3d")) is None
    other = hook.violation(_mcp("mcp__example-3d__image_to_3d"))
    assert other is not None and other.severity is Severity.STOP  # only that target


def test_an_enabled_custom_mcp_never_skips_a_declared_generative_tool(
    project: Path,
) -> None:
    """The gap: a custom MCP is let in by the allowlist, which used to skip the
    generative check. An installed generative add-on's declared tools stop on
    that server too, even with the add-on disabled."""
    (project / "joinery.toml").write_text(
        '[tools]\nenabled = []\n[[tools.custom]]\nid = "mine"\nname = "Mine"\n'
        'domain = "3d"\nserver = "example-3d"\ncommand = "x"\n',
        encoding="utf-8",
    )
    assert (
        hook.violation(_mcp("mcp__example-3d__text_to_3d")) is None
    )  # today's custom tool
    addons.install(project, GENERATIVE, "Ada", allow_example=True)
    addons.set_enabled(project, "example.generative-3d", False)
    stopped = hook.violation(_mcp("mcp__example-3d__text_to_3d"))
    assert stopped is not None and stopped.severity is Severity.STOP


def test_an_agents_direct_call_to_a_declared_generative_host_stops(
    project: Path,
) -> None:
    addons.install(project, GENERATIVE, "Ada", allow_example=True)
    for raw in (
        _bash("curl -s https://api.example-3d.invalid/v1/jobs"),
        _fetch("https://api.example-3d.invalid/v1/jobs"),
    ):
        verdict = hook.violation(raw)
        assert verdict is not None and verdict.severity is Severity.STOP
        assert verdict.target == "api.example-3d.invalid"


def test_a_librarys_hosts_join_the_asset_site_stop(project: Path) -> None:
    """A library the global denylist doesn't name yet is stopped for agents in a
    project once the user installs it there."""
    other = _manifest(
        project.parent,
        {
            "permissions.network.hosts": ["textures.example.org"],
            "entry.api.base_url": "https://textures.example.org",
        },
        LIBRARY,
    )
    assert hook.violation(_fetch("https://textures.example.org/api/items")) is None
    addons.install(project, other, "Ada", allow_example=True)
    for raw in (
        _fetch("https://textures.example.org/api/items"),
        _bash("curl -O https://cdn.textures.example.org/wood-049.zip"),
    ):
        verdict = hook.violation(raw)
        assert verdict is not None and verdict.severity is Severity.STOP
        assert verdict.target == ""  # no approval: assets are never fetched by agents
    # A library never becomes an MCP server agents can call.
    assert addons.mcp_servers(project) == set()


def test_a_library_import_records_its_source_addon_and_licence() -> None:
    entry = HumanImport(
        path="art/imports/ambientcg/Wood049_Color.png",
        sha256="0" * 64,
        origin="human-import",
        imported_by="Ada",
        licence="CC0-1.0",
        source="https://ambientcg.com/view?id=Wood049",
        addon="example.ambientcg-textures",
    )
    assert entry.source.startswith("https://") and entry.attribution == ""
    with pytest.raises(ValueError):
        HumanImport(
            path="a.png",
            sha256="0" * 64,
            origin="human-import",
            imported_by="Ada",
            licence="CC0-1.0",
            source="ftp://x",
        )


def test_the_example_registry_index_pins_each_manifest_by_hash() -> None:
    import hashlib

    index = json.loads(
        (EXAMPLES.parent / "registry" / "index.example.json").read_text(
            encoding="utf-8"
        )
    )
    assert index["example"] is True
    by_id = {addons.load_manifest(p).id: p for p in EXAMPLES.glob("*.addon.json")}
    for entry in index["addons"]:
        manifest = by_id[entry["id"]]
        digest = hashlib.sha256(manifest.read_bytes()).hexdigest()
        assert entry["versions"][0]["manifest_sha256"] == digest
        assert entry["generative"] == (entry["kind"] == "generative")


#: The FOSS asset libraries policy/denylist.toml lists as asset sites (ADR 0097).
LIBRARIES = (
    "3dtextures.me",
    "ambientcg.com",
    "cc0textures.com",
    "cgbookcase.com",
    "sharetextures.com",
    "texturecan.com",
    "game-icons.net",
    "kenney.nl",
    "openclipart.org",
    "opengameart.org",
    "poly.pizza",
    "quaternius.com",
    "freepd.com",
    "freesound.org",
    "incompetech.com",
    "mixkit.co",
    "pixabay.com",
    "sonniss.com",
    "soundbible.com",
    "zapsplat.com",
)

#: Each supported agent's shell and fetch payloads (ADR 0006).
SHELLS = (
    lambda c: {"tool_name": "Bash", "tool_input": {"command": c}},  # Claude Code
    lambda c: {"tool_name": "exec_command", "tool_input": {"cmd": c}},  # Codex
    lambda c: {
        "tool_name": "run_shell_command",
        "tool_input": {"command": c},
    },  # Gemini
    lambda c: {"tool": "bash", "args": {"command": c}},  # opencode
)
FETCHES = (
    lambda u: {"tool_name": "WebFetch", "tool_input": {"url": u}},
    lambda u: {"tool_name": "web_fetch", "tool_input": {"url": u}},
    lambda u: {"tool": "fetch", "args": {"url": u}},
)


@pytest.mark.parametrize("host", LIBRARIES)
def test_every_listed_library_stops_every_agent_with_no_approval(
    project: Path, host: str
) -> None:
    assert host in load_denylist().assets
    for shape in SHELLS:
        verdict = hook.violation(shape(f"curl -sO https://www.{host}/files/item.zip"))
        assert verdict is not None and verdict.severity is Severity.STOP
        assert verdict.target == ""  # an asset site: no approval releases it
    for shape in FETCHES:
        verdict = hook.violation(shape(f"https://{host}/browse"))
        assert verdict is not None and verdict.severity is Severity.STOP
        assert verdict.target == ""
    with pytest.raises(ValueError, match="Asset sites have no approval"):
        generative_approval.approve(project, host, "Ada")


def test_the_users_own_import_through_a_library_add_on_still_works(
    project: Path,
) -> None:
    """The library is on the denylist, yet the user installs its add-on and their
    import is recorded as their own: the stop binds agents, not the user."""
    assert "ambientcg.com" in load_denylist().assets
    result = addons.install(project, LIBRARY, "Ada", allow_example=True)
    assert result["installed"] and result["origin"] == "human-import"
    assert addons.installed(project)[0].active
    assert "ambientcg.com" in addons.library_hosts(project)
    entry = HumanImport(
        path="art/imports/ambientcg/Wood049_Color.png",
        sha256="0" * 64,
        origin="human-import",
        imported_by="Ada",
        licence="CC0-1.0",
        source="https://ambientcg.com/view?id=Wood049",
        addon=result["id"],
    )
    assert entry.addon == "example.ambientcg-textures"
    # A tool or generative add-on may not name a listed library.
    tool = json.loads(TOOL.read_text(encoding="utf-8"))
    tool["permissions"]["network"]["hosts"] = ["ambientcg.com"]
    assert any("only a library" in p for p in addons.problems(tool))
