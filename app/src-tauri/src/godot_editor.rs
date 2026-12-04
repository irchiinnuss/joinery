//! "Open in Godot": the whole project in the Joinery Godot editor.
//!
//! Opening goes through `joinery launch` (joinery/distribution.py `launch`),
//! the same path as the editor-first launch: it updates the project's addon and
//! starts this install's editor binary on `--editor --path P`, detached,
//! printing its pid. The flag depends on the install the project is wired to
//! (`caps`): 1.0 needs `launch --editor --project P` (plain `launch` opens the
//! app there), while 0.8 has no `--editor` and opens the editor with plain
//! `launch --project P`.
//!
//! An editor already open on the project is brought forward instead of a
//! second one starting. It is found the way the Python side finds one
//! (joinery/platform_support.py `editor_running`): a Godot or Joinery process
//! whose command line opens this project's editor (`--path P` with `--editor`
//! or `-e`, or `P/project.godot` as an argument), never a game the editor runs.
//! The pid the launch printed is kept in `<project>/.joinery/editor.pid`
//! (git-ignored) and checked first; a stale one is removed.
//!
//! The app's own chat host has no editor peer yet (`editor_link` is a stub), so
//! the UI can show only whether an editor is running, not whether it is linked.

use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;

use crate::cli::run_json_env;
use crate::commands::resolve_project;
use crate::error::AppError;
use crate::tools::repo_for;

/// Where the launched editor's pid is kept, inside the project's own folder.
pub fn pid_file(project: &Path) -> PathBuf {
    project.join(".joinery").join("editor.pid")
}

fn read_pid(project: &Path) -> Option<u32> {
    std::fs::read_to_string(pid_file(project)).ok()?.trim().parse().ok().filter(|p| *p > 0)
}

fn write_pid(project: &Path, pid: u32) {
    let path = pid_file(project);
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(path, format!("{pid}\n"));
}

/// A snapshot of the process table: (pid, executable) and (pid, command line).
#[derive(Debug, Default, Clone)]
pub struct ProcessTable {
    pub comm: Vec<(u32, String)>,
    pub args: Vec<(u32, String)>,
}

fn parse_rows(text: &str) -> Vec<(u32, String)> {
    text.lines()
        .filter_map(|line| {
            let line = line.trim_start();
            let (pid, rest) = line.split_once(char::is_whitespace)?;
            Some((pid.parse().ok()?, rest.trim().to_owned()))
        })
        .collect()
}

impl ProcessTable {
    /// The live table from `ps` (Unix). None where it can't be read.
    pub fn read() -> Option<Self> {
        if cfg!(windows) {
            return None;
        }
        let ps = |field: &str| -> Option<String> {
            let out = Command::new("ps").args(["-A", "-o", field]).output().ok()?;
            out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
        };
        Some(Self { comm: parse_rows(&ps("pid=,comm=")?), args: parse_rows(&ps("pid=,args=")?) })
    }

    fn command_of(&self, pid: u32) -> Option<&str> {
        self.args.iter().find(|(p, _)| *p == pid).map(|(_, c)| c.as_str())
    }

    fn is_godot(&self, pid: u32) -> bool {
        self.comm.iter().any(|(p, exe)| {
            let name = Path::new(exe).file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
            *p == pid && (name.contains("godot") || name.contains("joinery"))
        })
    }
}

fn strip_quote_end(text: &str) -> &str {
    text.strip_suffix(['"', '\'']).unwrap_or(text)
}

/// Whether what follows a match ends the argument: nothing, or a space, after an optional quote.
fn ends_arg(rest: &str) -> bool {
    let rest = rest.strip_prefix(['"', '\'']).unwrap_or(rest);
    rest.is_empty() || rest.starts_with(char::is_whitespace)
}

fn starts_arg(before: &str) -> bool {
    before.is_empty() || before.ends_with(char::is_whitespace)
}

/// What a command line says about `project`: `--path P` / `--path=P`, and
/// `P/project.godot` as an argument (`ps` drops quoting, so a path with spaces is
/// matched whole, not split into words).
fn mentions(command: &str, project: &Path) -> (bool, bool) {
    let path = project.to_string_lossy();
    let path = path.trim_end_matches('/');
    let (mut by_path, mut by_file) = (false, false);
    if path.is_empty() {
        return (false, false);
    }
    const FILE: &str = "/project.godot";
    for (i, _) in command.match_indices(path) {
        let before = strip_quote_end(&command[..i]);
        let after = &command[i + path.len()..];
        if ends_arg(after) {
            let trimmed = before.trim_end();
            by_path |= before.strip_suffix("--path=").is_some_and(starts_arg)
                || (trimmed.len() < before.len() && trimmed.strip_suffix("--path").is_some_and(starts_arg));
        }
        if let Some(rest) = after.strip_prefix(FILE) {
            by_file |= ends_arg(rest) && starts_arg(before);
        }
    }
    (by_path, by_file)
}

/// A Godot editor (or project manager) on `project`, not a game it runs: a game
/// started from the editor passes `--path` too, but never `--editor`. A
/// `project.godot` path as an argument opens the editor.
pub fn command_is_editor(command: &str, project: &Path) -> bool {
    let (by_path, by_file) = mentions(command, project);
    let flag = || {
        command
            .split_whitespace()
            .map(|w| w.trim_matches(['"', '\'']))
            .any(|w| matches!(w, "-e" | "--editor" | "-p" | "--project-manager"))
    };
    by_file || (by_path && flag())
}

/// The pid of an editor open on `project` in `table`: the recorded pid when it is
/// still that editor (a stale record is removed), else any matching process.
pub fn running_editor_in(project: &Path, table: &ProcessTable) -> Option<u32> {
    if let Some(pid) = read_pid(project) {
        if table.command_of(pid).is_some_and(|c| command_is_editor(c, project)) {
            return Some(pid);
        }
        let _ = std::fs::remove_file(pid_file(project));
    }
    table
        .args
        .iter()
        .find(|(pid, command)| table.is_godot(*pid) && command_is_editor(command, project))
        .map(|(pid, _)| *pid)
}

/// The editor open on `project` now, if any.
pub fn running_editor(project: &Path) -> Option<u32> {
    running_editor_in(project, &ProcessTable::read()?)
}

/// The `.app` bundle an executable sits in (macOS).
fn bundle_of(exe: &str) -> Option<&str> {
    let end = exe.find(".app/")? + ".app".len();
    Some(&exe[..end])
}

fn ran(command: &mut Command) -> bool {
    command.output().is_ok_and(|o| o.status.success())
}

/// Bring the editor with `pid` to the front (best effort).
fn focus(pid: u32) -> Result<(), AppError> {
    if cfg!(target_os = "macos") {
        let script = format!("tell application \"System Events\" to set frontmost of (first process whose unix id is {pid}) to true");
        if ran(Command::new("/usr/bin/osascript").args(["-e", &script])) {
            return Ok(());
        }
        let exe = ProcessTable::read().and_then(|t| t.comm.into_iter().find(|(p, _)| *p == pid).map(|(_, e)| e));
        if let Some(bundle) = exe.as_deref().and_then(bundle_of) {
            if ran(Command::new("/usr/bin/open").args(["-a", bundle])) {
                return Ok(());
            }
        }
        return Err(AppError::Project("The Godot editor is open, but Joinery couldn't bring it to the front.".into()));
    }
    // Linux: xdotool when it is there; elsewhere the editor stays where it is.
    let _ = ran(Command::new("xdotool").args(["search", "--pid", &pid.to_string(), "windowactivate"]));
    Ok(())
}

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct EditorState {
    pub running: bool,
    pub pid: Option<u32>,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct OpenResult {
    /// "focused": an editor was already open on the project; "opened": one started.
    pub action: &'static str,
    pub pid: Option<u32>,
    /// The editor binary started ("" when one was brought forward).
    pub editor: String,
    /// Said to the user: a stock Godot without Joinery's patches ("" otherwise).
    pub warning: String,
}

/// Whether an editor is open on the project (the button's dot).
#[tauri::command]
pub async fn godot_editor_state(project: String) -> Result<EditorState, AppError> {
    let dir = resolve_project(&project)?;
    let pid = tauri::async_runtime::spawn_blocking(move || running_editor(&dir)).await.ok().flatten();
    Ok(EditorState { running: pid.is_some(), pid })
}

/// Open the project (and optionally a specific scene) in the Godot editor, or bring its open editor forward.
#[tauri::command]
pub async fn open_project_in_godot(project: String, scene: Option<String>) -> Result<OpenResult, AppError> {
    let dir = resolve_project(&project)?;
    let probe = dir.clone();
    let running = tauri::async_runtime::spawn_blocking(move || running_editor(&probe)).await.ok().flatten();
    if let Some(pid) = running {
        tauri::async_runtime::spawn_blocking(move || focus(pid))
            .await
            .map_err(|e| AppError::Project(e.to_string()))??;
        return Ok(OpenResult { action: "focused", pid: Some(pid), editor: String::new(), warning: String::new() });
    }
    let (repo, _) = repo_for(Some(&dir), None);
    // The editor is chosen here (godot_bin: env, Settings, this install, the bundle,
    // another install, stock Godot) and handed to the CLI, so an install with no
    // built editor of its own still opens.
    let root = repo.clone();
    let choice = tauri::async_runtime::spawn_blocking(move || crate::godot_bin::choose_external(&root))
        .await
        .map_err(|e| AppError::Project(e.to_string()))??;
    let caps = crate::caps::for_repo(&repo).await;
    let argv = caps.editor_launch_args(&dir.to_string_lossy());
    let args: Vec<&str> = argv.iter().map(String::as_str).collect();
    let scene_clean = scene.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let mut env: Vec<(&str, &std::ffi::OsStr)> = vec![("JOINERY_GODOT_BIN", choice.path.as_os_str())];
    if let Some(s) = scene_clean {
        env.push(("JOINERY_GODOT_SCENE", std::ffi::OsStr::new(s)));
    }
    let out = run_json_env(&repo, &args, None, &env).await?;
    let pid = out.get("pid").and_then(serde_json::Value::as_u64).and_then(|p| u32::try_from(p).ok());
    if let Some(pid) = pid {
        write_pid(&dir, pid);
    }
    Ok(OpenResult { action: "opened", pid, editor: choice.path.to_string_lossy().into_owned(), warning: choice.warning })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project() -> (tempfile::TempDir, PathBuf) {
        let d = tempfile::tempdir().unwrap();
        let dir = d.path().join("my game");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("project.godot"), "").unwrap();
        (d, dir)
    }

    fn table(rows: &[(u32, &str, &str)]) -> ProcessTable {
        ProcessTable {
            comm: rows.iter().map(|(p, exe, _)| (*p, (*exe).to_owned())).collect(),
            args: rows.iter().map(|(p, _, args)| (*p, (*args).to_owned())).collect(),
        }
    }

    const EXE: &str = "/Users/me/joinery/godot/bin/godot.macos.editor.arm64";

    #[test]
    fn an_editor_on_the_project_is_found_by_its_command_line() {
        let (_d, dir) = project();
        let p = dir.display();
        let t = table(&[
            (10, "/bin/zsh", "-zsh"),
            (11, EXE, &format!("{EXE} --editor --path /elsewhere/other")),
            (12, EXE, &format!("{EXE} --editor --path {p}")),
        ]);
        assert_eq!(running_editor_in(&dir, &t), Some(12));
    }

    #[test]
    fn a_game_the_editor_runs_or_another_program_is_not_an_editor() {
        let (_d, dir) = project();
        let p = dir.display();
        let t = table(&[
            (20, EXE, &format!("{EXE} --path {p} --remote-debug tcp://127.0.0.1:6007 --editor-pid 12")),
            (21, "/usr/bin/vim", &format!("vim --editor --path {p}")),
            (22, EXE, &format!("{EXE} --editor --path {p}-copy")),
        ]);
        assert_eq!(running_editor_in(&dir, &t), None);
    }

    #[test]
    fn the_recorded_pid_is_used_while_it_is_still_the_editor() {
        let (_d, dir) = project();
        let p = dir.display();
        write_pid(&dir, 42);
        let t = table(&[
            (7, EXE, &format!("{EXE} -e --path {p}")),
            (42, "/Users/me/Library/Joinery.app/Contents/MacOS/Joinery", &format!("{EXE} --editor --path={p}")),
        ]);
        assert_eq!(running_editor_in(&dir, &t), Some(42));
        assert!(pid_file(&dir).is_file());
    }

    #[test]
    fn a_stale_record_is_removed_and_the_table_searched() {
        let (_d, dir) = project();
        write_pid(&dir, 42);
        // pid 42 now belongs to something else; no editor runs.
        let t = table(&[(42, "/usr/bin/python3", "python3 -m http.server")]);
        assert_eq!(running_editor_in(&dir, &t), None);
        assert!(!pid_file(&dir).exists());

        write_pid(&dir, 43);
        let t = table(&[(9, EXE, &format!("{EXE} {}/project.godot", dir.display()))]);
        assert_eq!(running_editor_in(&dir, &t), Some(9));
        assert!(!pid_file(&dir).exists());
    }

    #[test]
    fn no_record_and_no_editor_is_not_running() {
        let (_d, dir) = project();
        assert_eq!(running_editor_in(&dir, &ProcessTable::default()), None);
        std::fs::create_dir_all(dir.join(".joinery")).unwrap();
        std::fs::write(pid_file(&dir), "not a pid").unwrap();
        assert_eq!(running_editor_in(&dir, &ProcessTable::default()), None);
    }

    #[test]
    fn command_lines_match_like_the_python_side() {
        let dir = Path::new("/home/dev/my game");
        assert!(command_is_editor("godot --editor --path /home/dev/my game", dir));
        assert!(command_is_editor("godot --path \"/home/dev/my game\" -e", dir));
        assert!(command_is_editor("godot --project-manager --path=/home/dev/my game", dir));
        assert!(command_is_editor("godot /home/dev/my game/project.godot", dir));
        assert!(!command_is_editor("godot --path /home/dev/my game", dir));
        assert!(!command_is_editor("godot --editor --path /home/dev/my game2", dir));
        assert!(!command_is_editor("godot --editor --path /home/dev/my", dir));
    }

    #[test]
    fn ps_rows_parse_and_bundles_are_found() {
        let rows = parse_rows("  101 /usr/bin/godot --editor\n 7 -zsh\nbad line\n");
        assert_eq!(rows, [(101, "/usr/bin/godot --editor".to_owned()), (7, "-zsh".to_owned())]);
        assert_eq!(bundle_of("/Applications/Joinery.app/Contents/MacOS/Joinery"), Some("/Applications/Joinery.app"));
        assert_eq!(bundle_of("/usr/bin/godot"), None);
    }
}
