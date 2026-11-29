"""Exercise native controls and actual Godot/Python pipes in a disposable project.

Pass test file names to run only those (``run_widget_tests.py chatup_test.gd``).
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from music_fixture import plant as plant_music
from run_startup_test import (
    crash,
    isolated_editor,
    isolated_environment,
    remove_when_released,
)

from joinery.catalog import ROOT
from joinery.distribution import engine_binary

CASES = {
    "command_job_test.gd": "command lifecycle: ok",
    "chat_transport_test.gd": "chat transport: ok",
    "chatup_test.gd": "sidebar chat: ok",
    "audio_preview_test.gd": "audio playback: ok",
    "scene_edits_test.gd": "scene edits: ok",
    "responsive_assistant_test.gd": "responsive assistant: ok",
    "ui_theme_test.gd": "ui theme: ok",
    "review_panel_test.gd": "review panel: ok",
    "review_replay_trace_test.gd": "review replay trace: ok",
    "review_tab_test.gd": "review tab: ok",
    "review_flow_test.gd": "review flow: ok",
    "gameplay_tuning_test.gd": "gameplay tuning: ok",
    "review_glance_test.gd": "review glance: ok",
    "review_hunk_test.gd": "review hunk: ok",
    "review_handoff_test.gd": "review handoff: ok",
    "review_chip_test.gd": "review chip: ok",
    "review_dialogue_test.gd": "review dialogue: ok",
    "review_stacked_test.gd": "review stacked: ok",
    "asset_workspace_test.gd": "asset workspace: ok",
    "asset_groups_test.gd": "asset groups: ok",
    "asset_subgroups_test.gd": "asset subgroups: ok",
    # A big listing (or JOINERY_ASSET_PERF_JSON, a saved `joinery workspace` output) fills
    # the list without long frames.
    "asset_perf_test.gd": "assets perf: ok",
    "kits_panel_test.gd": "kits panel: ok",
    "animation_browser_test.gd": "animation browser: ok",
    "review_clip_test.gd": "review clip: ok",
    "review_live_test.gd": "review live: ok",
    "review_variant_test.gd": "review variant: ok",
    "kit_share_test.gd": "kit share: ok",
    "sidebar_feature_test.gd": "sidebar features: ok",
    "art_review_test.gd": "art review: ok",
    "share_view_test.gd": "share view: ok",
    "chat_images_test.gd": "chat images: ok",
    "usage_meter_test.gd": "usage meter: ok",
    "chat_sessions_test.gd": "chat sessions: ok",
    "chats_page_test.gd": "chats page: ok",
    "chat_switch_test.gd": "chat switch: ok",
    "trail_links_test.gd": "trail links: ok",
    "live_preview_test.gd": "live preview: ok",
    # Prints how long a chat switch and a scroll-up take with long work trails.
    "trail_perf_test.gd": "trail perf: ok",
    "skipped_steps_test.gd": "skipped steps: ok",
    "chat_rewind_test.gd": "chat rewind: ok",
    "composer_recall_test.gd": "composer recall: ok",
    "provider_switch_test.gd": "provider switch: ok",
    "agent_switch_test.gd": "agent switch: ok",
    "connection_banner_test.gd": "connection banner: ok",
    "parallel_tasks_test.gd": "parallel tasks: ok",
    "chat_turns_test.gd": "chat turns: ok",
    "chat_activity_test.gd": "chat activity: ok",
    "agent_roles_test.gd": "agent roles: ok",
    "playtest_card_test.gd": "playtest card: ok",
    "todo_card_test.gd": "todo card: ok",
    "composer_stays_test.gd": "composer stays: ok",
    "share_tab_test.gd": "share tab: ok",
    "match_card_test.gd": "match card: ok",
    "access_card_test.gd": "access card: ok",
    "perf_card_test.gd": "perf card: ok",
    "design_card_test.gd": "design card: ok",
    "tidy_card_test.gd": "tidy card: ok",
    "brief_status_test.gd": "brief status: ok",
    "cut_card_test.gd": "cut card: ok",
    "project_commands_test.gd": "project commands: ok",
    "variants_test.gd": "variants: ok",
    "complex_models_setting_test.gd": "complex models setting: ok",
    "fix_errors_setting_test.gd": "fix errors setting: ok",
    "playtester_setting_test.gd": "playtester setting: ok",
    "import_hold_test.gd": "import hold: ok",
    "auto_accept_setting_test.gd": "auto accept setting: ok",
    "remote_setting_test.gd": "remote setting: ok",
    "todo_go_setting_test.gd": "todo go setting: ok",
    "desktop_notify_test.gd": "desktop notify: ok",
    "mix_command_test.gd": "mix command: ok",
    "sound_pass_card_test.gd": "sound pass card: ok",
    "sidebar_margins_test.gd": "sidebar margins: ok",
    "tour_test.gd": "tour: ok",
    "scene_finder_test.gd": "scene finder: ok",
    "update_dialog_test.gd": "update dialog: ok",
    "setup_notice_test.gd": "setup notice: ok",
    "departures_test.gd": "departures: ok",
    "revert_confirm_test.gd": "revert confirm: ok",
    # The sidebar end to end against the real chat host and a scripted provider, headless:
    # one width and theme (run_ui_scenarios.py runs every width with screenshots).
    "ui_scenario_dock.gd": "ui scenarios dock: ok",
    "played_test.gd": "played: ok",
    # Last: it puts the shared disposable project under git.
    "timeline_test.gd": "timeline: ok",
    # After the timeline: it shares the same project through a local bare remote.
    "team_test.gd": "team: ok",
}
#: Seconds a case may take when 120 is not enough.
SLOW = {"ui_scenario_dock.gd": 420}
#: Cases that need a game made from a blueprint (the real `joinery feature` CLI runs there).
GAME_CASES = {"sidebar_feature_test.gd"}
GAME_BLUEPRINT = "top-down"


def _project(path: Path) -> Path:
    path.mkdir()
    shutil.copytree(ROOT / "godot_addon/joinery", path / "addons/joinery")
    (path / "project.godot").write_text(
        'config_version=5\n[application]\nconfig/name="Native widget checks"\n'
        '[rendering]\nrenderer/rendering_method="gl_compatibility"\n'
    )
    (path / "joinery.toml").write_text('[tools]\nenabled=["godot"]\n')
    return path


def _game(path: Path, env: dict[str, str]) -> Path:
    """A real blueprint game, made by the same CLI the wizard uses."""
    _project(path)
    subprocess.run(
        [
            "uv",
            "run",
            "--frozen",
            "--quiet",
            "--project",
            str(ROOT),
            "joinery",
            "game",
            "apply",
            "--project",
            str(path),
            "--blueprint",
            GAME_BLUEPRINT,
            "--features",
            "",
            "--no-addon",
        ],
        env=env,
        check=True,
        capture_output=True,
        text=True,
        timeout=120,
    )
    return path


def _text(output: str | bytes | None) -> str:
    if isinstance(output, bytes):
        return output.decode("utf-8", "replace")
    return output or ""


def main(selected: list[str]) -> int:
    temporary = Path(tempfile.mkdtemp(prefix="joinery native widgets "))
    try:
        return _run(selected, temporary)
    finally:
        remove_when_released(temporary)


def _run(selected: list[str], temporary: Path) -> int:
    cases = {case: CASES[case] for case in selected} if selected else CASES
    env = isolated_environment(temporary, ROOT, temporary / "captures")
    env["JOINERY_TEST_PYTHON"] = sys.executable
    for name in ("JOINERY_ASSET_PERF_JSON", "JOINERY_ASSET_PERF_BUDGET_MS"):
        if value := os.environ.get(name):
            env[name] = value
    project = _project(temporary / "project")
    audio = project / "audio/sfx/door_creak.wav"
    audio.parent.mkdir(parents=True)
    shutil.copyfile(ROOT / "testbed/audio/sfx/door_creak.wav", audio)
    if "mix_command_test.gd" in cases:
        plant_music(project)
    if "review_dialogue_test.gd" in cases:
        # The review plays a .dlg file through the game's own dialogue scripts.
        shutil.copytree(
            ROOT / "features/dialogue/overlay/features/dialogue",
            project / "features/dialogue",
        )
    game = _game(temporary / "game", env) if GAME_CASES & set(cases) else None
    binary = isolated_editor(engine_binary(), temporary)

    def base(path: Path) -> list[str]:
        return [
            str(binary),
            "--headless",
            "--audio-driver",
            "Dummy",
            "--path",
            str(path),
        ]

    commands = [(base(project) + ["--editor", "--import"], "")]
    if game is not None:
        commands.append((base(game) + ["--editor", "--import"], ""))
    commands += [
        (
            base(game if case in GAME_CASES and game else project)
            + ["--script", str(ROOT / "tests/godot" / case)],
            marker,
        )
        for case, marker in cases.items()
    ]
    failed: list[str] = []
    for argv, marker in commands:
        limit = SLOW.get(Path(argv[-1]).name, 120)
        try:
            result = subprocess.run(
                argv,
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=limit,
                check=False,
            )
        except subprocess.TimeoutExpired as late:
            # What it printed before it was stopped says where it was.
            print(_text(late.stdout) + _text(late.stderr), flush=True)
            print(f"{marker or ' '.join(argv[-2:])}: still running after {limit} s")
            failed.append(marker or " ".join(argv[-2:]))
            continue
        output = result.stdout + result.stderr
        print(output, flush=True)
        if reason := crash(result.returncode, output):
            print(f"{marker or ' '.join(argv[-2:])}: {reason}", flush=True)
        if result.returncode or marker not in output or "ERROR:" in output:
            failed.append(marker or " ".join(argv[-2:]))
    if failed:
        print("FAILED:", ", ".join(failed), flush=True)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
