"""Rule Zero's last resort: the stop stands until the user's own approval names
its exact target, and nothing else ever releases it."""

from __future__ import annotations

import io
import json
from pathlib import Path

import pytest

from joinery import generative_approval, hook
from joinery.policy import Severity, Verdict, load_denylist


@pytest.fixture(autouse=True)
def as_the_user(monkeypatch: pytest.MonkeyPatch) -> None:
    """The approval command runs outside any agent's shell."""
    monkeypatch.setattr("joinery.agents.running_agent", lambda *a, **k: "")


def _bash(project: Path, command: str) -> dict[str, object]:
    return {
        "hook_event_name": "PreToolUse",
        "tool_name": "Bash",
        "tool_input": {"command": command},
        "cwd": str(project),
    }


def _fetch(project: Path, url: str) -> dict[str, object]:
    return {
        "hook_event_name": "PreToolUse",
        "tool_name": "WebFetch",
        "tool_input": {"url": url},
        "cwd": str(project),
    }


def test_a_generative_call_stops_until_the_user_approves_its_target(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("CLAUDE_PROJECT_DIR", str(tmp_path))
    stopped = hook.violation(_bash(tmp_path, "curl https://api.meshy.ai/v2/text-to-3d"))
    assert stopped is not None and stopped.severity is Severity.STOP
    assert stopped.target == "meshy.ai"

    generative_approval.approve(tmp_path, stopped.target, "Ada")
    assert hook.violation(_bash(tmp_path, "curl https://api.meshy.ai/v2/text-to-3d")) is None


def test_the_approval_covers_only_the_target_it_named(tmp_path: Path) -> None:
    generative_approval.approve(tmp_path, "meshy.ai", "Ada")
    assert generative_approval.granted(tmp_path, "meshy.ai")
    assert generative_approval.granted(tmp_path, "api.meshy.ai")  # its own host
    assert not generative_approval.granted(tmp_path, "replicate.com")
    assert not generative_approval.granted(tmp_path, "")  # an asset site's stop


def test_an_expired_approval_stops_again(tmp_path: Path) -> None:
    assert generative_approval.approve(tmp_path, "diffusers", "Ada")["expires"]
    record = tmp_path / generative_approval.RECORD
    data = json.loads(record.read_text())
    data["grants"][0]["expires"] = "2000-01-01T00:00:00+00:00"
    record.write_text(json.dumps(data))
    assert not generative_approval.granted(tmp_path, "diffusers")
    verdict = hook.violation(_bash(tmp_path, "pip install diffusers"))
    assert verdict is not None and verdict.severity is Severity.STOP


def test_an_asset_site_stop_has_no_way_on(tmp_path: Path) -> None:
    verdict = hook.violation(_fetch(tmp_path, "https://polyhaven.com/assets"))
    assert verdict is not None and verdict.severity is Severity.STOP
    assert verdict.target == ""
    # Not even the user can record an approval for an asset site.
    with pytest.raises(ValueError, match="not something"):
        generative_approval.approve(tmp_path, "polyhaven.com", "Ada")
    assert not generative_approval.granted(tmp_path, "polyhaven.com")


def test_an_agent_may_never_record_an_approval(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("joinery.agents.running_agent", lambda *a, **k: "claude")
    with pytest.raises(ValueError, match="never approve"):
        generative_approval.approve(tmp_path, "meshy.ai", "Ada")


def test_the_agents_shell_line_for_approving_is_denied(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("CLAUDE_PROJECT_DIR", str(tmp_path))
    line = _bash(tmp_path, "joinery approve generation audacity/transcribe_audio --by Ada")
    verdict = hook.violation(line)
    assert verdict is not None and verdict.severity is Severity.DENY
    assert "terminal" in verdict.reason
    assert "agents never approve" in verdict.reason


def test_an_agents_approve_line_is_refused_even_when_it_names_a_blocked_host(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("CLAUDE_PROJECT_DIR", str(tmp_path))
    verdict = hook.violation(_bash(tmp_path, "joinery approve generation meshy.ai --by Ada"))
    # Rule Zero judges the line first (it names a blocked host); either way the
    # command never runs for an agent, and `approve` itself refuses one too.
    assert verdict is not None


def test_approving_something_the_policy_never_stops_is_refused(
    tmp_path: Path,
) -> None:
    with pytest.raises(ValueError, match="not something"):
        generative_approval.approve(tmp_path, "example.com", "Ada")


def test_the_stop_message_names_the_users_own_command(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("CLAUDE_PROJECT_DIR", str(tmp_path))
    monkeypatch.setattr("sys.stdin", io.StringIO(json.dumps(_fetch(tmp_path, "https://api.elevenlabs.io/v1"))))
    assert hook.main() == 2
    err = capsys.readouterr().err
    assert "joinery approve generation elevenlabs.io --by <name>" in err
    assert "Agents never approve" in err


@pytest.mark.parametrize("agent_id", ["claude", "codex", "gemini", "opencode"])
def test_a_wired_agent_is_told_the_users_own_command_too(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    agent_id: str,
) -> None:
    # Renaming tools for the agent must keep the stop's target, or the agent is told
    # the stop has no way on.
    monkeypatch.setenv("CLAUDE_PROJECT_DIR", str(tmp_path))
    monkeypatch.setattr("sys.stdin", io.StringIO(json.dumps(_fetch(tmp_path, "https://api.elevenlabs.io/v1"))))
    hook.main(agent_id)
    said = "".join(capsys.readouterr())
    assert "joinery approve generation elevenlabs.io --by <name>" in said


def test_released_never_lets_a_deny_or_asset_stop_through(tmp_path: Path) -> None:
    generative_approval.approve(tmp_path, "meshy.ai", "Ada")
    deny = Verdict(Severity.DENY, "not enabled", "meshy.ai")
    no_way = Verdict(Severity.STOP, "an asset site", "")
    assert not generative_approval.released(tmp_path, deny)
    assert not generative_approval.released(tmp_path, no_way)
    assert generative_approval.released(
        tmp_path, Verdict(Severity.STOP, "blocked generative host", "meshy.ai")
    )


def test_the_denylist_still_lists_every_blocked_host() -> None:
    denylist = load_denylist()
    assert "meshy.ai" in denylist.hosts and "sketchfab.com" in denylist.assets
