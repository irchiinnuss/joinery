//! What the project's resolved Joinery install can do.
//!
//! A project is driven by the install its agent hooks are wired to
//! (`tools::repo_for`), which may be older than the app: yard-day's is 0.8.4,
//! whose `joinery launch` has no `--editor` and which has no `addons` command.
//! Calling a command an install doesn't have only gets argparse's usage text
//! back, so features are gated on what the install says about itself instead.
//!
//! The install is asked once — `joinery --version`, `joinery --help` (its
//! subcommands, argparse's `{a,b,c}` list) and `joinery launch --help` — and the
//! answer is cached per install path and the modification times of its CLI
//! sources, so an update of the install is noticed and nothing else re-asks.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime};

use serde::Serialize;

use crate::commands::resolve_project;
use crate::error::AppError;
use crate::tools::{build_tree, joinery_command, repo_for};

/// How long one probe may take (the first call after an update syncs uv's env).
const TIMEOUT: Duration = Duration::from_secs(120);

/// What an install said about itself.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Capabilities {
    /// The install's folder.
    pub repo: PathBuf,
    /// "0.8.4"; empty when it couldn't be read.
    pub version: String,
    /// Its subcommands (`launch`, `addons`, …); empty when unknown.
    pub commands: Vec<String>,
    /// `joinery launch` takes `--editor` (1.0+: without it, `launch` opens the app).
    pub launch_editor: bool,
    /// The `addons` command is there (1.0+).
    pub addons: bool,
}

impl Capabilities {
    /// The major and minor version, when known.
    pub fn version_parts(&self) -> Option<(u32, u32)> {
        let mut parts = self.version.split(['.', '-', '+']).map(|p| p.parse::<u32>().ok());
        Some((parts.next()??, parts.next().flatten().unwrap_or(0)))
    }

    pub fn has(&self, command: &str) -> bool {
        self.commands.iter().any(|c| c == command)
    }

    /// The arguments that open `project` in the editor on this install. 0.8 opens
    /// the editor with plain `launch --project P`; 1.0 opens the app with that,
    /// and the editor with `--editor`.
    pub fn editor_launch_args(&self, project: &str) -> Vec<String> {
        let mut args = vec!["launch".to_owned()];
        if self.launch_editor {
            args.push("--editor".to_owned());
        }
        args.extend(["--project".to_owned(), project.to_owned()]);
        args
    }
}

/// "Joinery 0.8.4" (or a bare "1.0.0") -> "0.8.4".
pub fn parse_version(text: &str) -> Option<String> {
    text.split_whitespace()
        .map(|w| w.trim_start_matches('v'))
        .find(|w| w.split('.').count() >= 2 && w.split('.').next().is_some_and(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit())))
        .map(str::to_owned)
}

/// The subcommands in argparse's help: the first `{a,b,c}` group.
pub fn parse_commands(help: &str) -> Vec<String> {
    let Some(start) = help.find('{') else { return Vec::new() };
    let Some(len) = help[start..].find('}') else { return Vec::new() };
    help[start + 1..start + len]
        .split(',')
        .map(|c| c.trim().to_owned())
        .filter(|c| !c.is_empty() && !c.contains(char::is_whitespace))
        .collect()
}

/// Whether a help text lists `flag` as an option.
pub fn help_has_flag(help: &str, flag: &str) -> bool {
    help.split(|c: char| c.is_whitespace() || matches!(c, '[' | ']' | ',' | '|'))
        .any(|w| w == flag || w.strip_prefix(flag).is_some_and(|r| r.starts_with('=')))
}

/// Read what an install says, with `make` building the `joinery <args>` command
/// (the real one runs it through uv; the tests pass a fake CLI).
pub async fn probe_with<F>(repo: &Path, make: F) -> Capabilities
where
    F: Fn(&[&str]) -> tokio::process::Command,
{
    let run = |args: &'static [&'static str]| {
        let mut command = make(args);
        command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
        async move {
            match tokio::time::timeout(TIMEOUT, command.output()).await {
                // argparse prints --version on stdout (older Pythons used stderr).
                Ok(Ok(o)) if o.status.success() => {
                    Some(format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
                }
                _ => None,
            }
        }
    };
    let (version, help, launch) = tokio::join!(run(&["--version"]), run(&["--help"]), run(&["launch", "--help"]));
    let version = version.as_deref().and_then(parse_version).unwrap_or_default();
    let commands = help.as_deref().map(parse_commands).unwrap_or_default();
    let mut caps = Capabilities { repo: repo.to_path_buf(), version, commands, ..Default::default() };
    let major = caps.version_parts().map(|(major, _)| major);
    caps.launch_editor = match launch.as_deref() {
        Some(help) => help_has_flag(help, "--editor"),
        // No help to read: go by the version (1.0 added it); unknown keeps today's form.
        None => major.is_none_or(|m| m >= 1),
    };
    caps.addons = if caps.commands.is_empty() { major.is_some_and(|m| m >= 1) } else { caps.has("addons") };
    caps
}

/// What changes when the install is updated: its CLI sources and lock file.
fn stamp(repo: &Path) -> Vec<Option<SystemTime>> {
    ["pyproject.toml", "uv.lock", "joinery", "joinery/cli.py", "joinery/__init__.py"]
        .iter()
        .map(|p| std::fs::metadata(repo.join(p)).and_then(|m| m.modified()).ok())
        .collect()
}

type Cache = Mutex<HashMap<PathBuf, (Vec<Option<SystemTime>>, Capabilities)>>;

fn cache() -> &'static Cache {
    static CACHE: OnceLock<Cache> = OnceLock::new();
    CACHE.get_or_init(Default::default)
}

/// The capabilities of the install at `repo`, asked once per install and update.
pub async fn for_repo(repo: &Path) -> Capabilities {
    let now = stamp(repo);
    if let Some((at, caps)) = cache().lock().ok().and_then(|c| c.get(repo).cloned()) {
        if at == now {
            return caps;
        }
    }
    let caps = probe_with(repo, |args| joinery_command(repo, args)).await;
    // Only a full answer is kept: a probe that failed is asked again next time.
    if !caps.version.is_empty() {
        if let Ok(mut c) = cache().lock() {
            c.insert(repo.to_path_buf(), (now, caps.clone()));
        }
    }
    caps
}

/// The capabilities of the install that drives `project`.
pub async fn for_project(project: &Path) -> Capabilities {
    let (repo, _) = repo_for(Some(project), None);
    for_repo(&repo).await
}

/// What the project's Joinery install can do (the UI gates Add-ons on it).
#[tauri::command]
pub async fn joinery_capabilities(project: String) -> Result<Capabilities, AppError> {
    let dir = resolve_project(&project)?;
    Ok(for_project(&dir).await)
}

/// The install this app came with (its bundled backend, or the tree it was built in):
/// what "Use Joinery 1.0 for this project" points the project at.
#[tauri::command]
pub async fn joinery_app_install() -> Result<Capabilities, AppError> {
    Ok(for_repo(&build_tree()).await)
}

/// Point every agent's hook config in `project` at the install `make` runs, with
/// that install's own wiring (`joinery connect repair-gate`: joinery/wiring.py
/// `write_agent_wiring`, which keeps the user's other settings and hooks). Returns
/// the files it wrote. Stops at the first agent that fails.
pub async fn rewire_with<F>(project: &Path, make: F) -> Result<Vec<String>, AppError>
where
    F: Fn(&[&str]) -> tokio::process::Command,
{
    let p = project.to_string_lossy().into_owned();
    let mut written = Vec::new();
    for agent in &joinery_protocol::agents::AGENTS {
        let args = ["connect", "repair-gate", "--agent", agent.id, "--project", p.as_str()];
        let mut command = make(&args);
        command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
        let output = tokio::time::timeout(TIMEOUT, command.output())
            .await
            .map_err(|_| AppError::failed("Repointing the agent hooks took too long.", crate::cli::command_line(&args), None, ""))?
            .map_err(|e| AppError::failed("Couldn't run Joinery's command line (uv).", crate::cli::command_line(&args), None, &e.to_string()))?;
        let stdout = String::from_utf8_lossy(&output.stdout);
        let reply = stdout.lines().rev().find_map(|l| serde_json::from_str::<serde_json::Value>(l).ok());
        if let Some(error) = reply.as_ref().and_then(|v| v.get("error")).and_then(|e| e.as_str()) {
            return Err(AppError::failed(error, crate::cli::command_line(&args), output.status.code(), &String::from_utf8_lossy(&output.stderr)));
        }
        if !output.status.success() {
            return Err(crate::cli::failure(&args, output.status.code(), &String::from_utf8_lossy(&output.stderr)));
        }
        written.push(agent.config_path.to_owned());
    }
    Ok(written)
}

/// "Use Joinery 1.0 for this project": only on the user's click, after a confirm
/// sheet. Repoints the project's agent hooks (all four agents) at this app's own
/// install, which must have what the project's install lacked; never silently.
#[tauri::command]
pub async fn use_app_install(project: String) -> Result<Vec<String>, AppError> {
    let dir = resolve_project(&project)?;
    let repo = build_tree();
    let caps = for_repo(&repo).await;
    if !caps.addons {
        return Err(AppError::Project(format!(
            "The Joinery at {} has no add-ons either (version {}).",
            repo.display(),
            if caps.version.is_empty() { "unknown" } else { &caps.version }
        )));
    }
    rewire_with(&dir, |args| joinery_command(&repo, args)).await
}

#[cfg(all(test, unix))]
pub(crate) mod tests {
    use super::*;

    pub const OLD_HELP: &str = "usage: joinery [-h] [--version]\n               {package,launch,transactions,hook,playtest,review-play,played,chat}\n               ...\n";
    pub const NEW_HELP: &str = "usage: joinery [-h] [--version]\n               {package,launch,transactions,hook,addons,chat}\n               ...\n";
    pub const OLD_LAUNCH: &str = "usage: joinery launch [-h] [--project PROJECT]\n\noptions:\n  -h, --help         show this help message and exit\n  --project PROJECT\n";
    pub const NEW_LAUNCH: &str = "usage: joinery launch [-h] [--project PROJECT] [--editor]\n\noptions:\n  -h, --help         show this help message and exit\n  --project PROJECT\n  --editor           open the Godot editor first, as Joinery did before 1.0\n";

    /// A fake `joinery` CLI: a shell script answering --version and the two helps.
    pub fn fake_cli(dir: &Path, version: &str, help: &str, launch: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let path = dir.join("joinery");
        let script = format!(
            "#!/bin/sh\necho \"$@\" >> \"{log}\"\ncase \"$*\" in\n  --version) echo 'Joinery {version}' ;;\n  --help) cat <<'EOF'\n{help}EOF\n ;;\n  'launch --help') cat <<'EOF'\n{launch}EOF\n ;;\n  *) echo \"usage: joinery\" >&2; exit 2 ;;\nesac\n",
            log = dir.join("calls.log").display(),
        );
        std::fs::write(&path, script).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    pub async fn probe_fake(cli: &Path) -> Capabilities {
        let cli = cli.to_path_buf();
        probe_with(Path::new("/install"), move |args| {
            let mut c = tokio::process::Command::new(&cli);
            c.args(args);
            c
        })
        .await
    }

    #[tokio::test]
    async fn an_old_install_has_no_editor_flag_and_no_addons() {
        let d = tempfile::tempdir().unwrap();
        let caps = probe_fake(&fake_cli(d.path(), "0.8.4", OLD_HELP, OLD_LAUNCH)).await;
        assert_eq!(caps.version, "0.8.4");
        assert!(!caps.launch_editor);
        assert!(!caps.addons);
        assert!(caps.has("playtest"));
        assert_eq!(caps.editor_launch_args("/games/yard-day"), ["launch", "--project", "/games/yard-day"]);
    }

    #[tokio::test]
    async fn a_new_install_opens_the_editor_with_its_flag() {
        let d = tempfile::tempdir().unwrap();
        let caps = probe_fake(&fake_cli(d.path(), "1.0.0", NEW_HELP, NEW_LAUNCH)).await;
        assert_eq!(caps.version_parts(), Some((1, 0)));
        assert!(caps.launch_editor);
        assert!(caps.addons);
        assert_eq!(caps.editor_launch_args("/p"), ["launch", "--editor", "--project", "/p"]);
    }

    #[tokio::test]
    async fn an_install_that_cant_be_asked_goes_by_what_it_said() {
        let d = tempfile::tempdir().unwrap();
        // No such program: nothing known, and today's form is kept.
        let caps = probe_fake(&d.path().join("missing")).await;
        assert_eq!(caps.version, "");
        assert!(caps.launch_editor);
        assert!(!caps.addons);
    }

    #[test]
    fn help_and_version_parse() {
        assert_eq!(parse_version("Joinery 0.8.4\n").as_deref(), Some("0.8.4"));
        assert_eq!(parse_version("1.0.0").as_deref(), Some("1.0.0"));
        assert_eq!(parse_version("Joinery dev"), None);
        assert_eq!(parse_commands(OLD_HELP)[..2], ["package", "launch"]);
        assert!(parse_commands("usage: joinery").is_empty());
        assert!(help_has_flag(NEW_LAUNCH, "--editor"));
        assert!(!help_has_flag(OLD_LAUNCH, "--editor"));
        assert!(!help_has_flag("--editor-pid PID", "--editor"));
    }

    #[test]
    fn the_cache_key_changes_when_the_install_does() {
        let d = tempfile::tempdir().unwrap();
        let before = stamp(d.path());
        std::fs::write(d.path().join("pyproject.toml"), "").unwrap();
        assert_ne!(stamp(d.path()), before);
    }

    #[tokio::test]
    async fn rewiring_runs_the_install_s_own_repair_for_all_four_agents() {
        let d = tempfile::tempdir().unwrap();
        // A fake 1.0 CLI that answers repair-gate the way the real one does.
        use std::os::unix::fs::PermissionsExt;
        let cli = d.path().join("joinery");
        let log = d.path().join("calls.log");
        std::fs::write(&cli, format!("#!/bin/sh\necho \"$@\" >> \"{}\"\necho '{{\"message\": \"Repaired\"}}'\n", log.display())).unwrap();
        std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o755)).unwrap();
        let project = d.path().join("game");
        let written = rewire_with(&project, |args| {
            let mut c = tokio::process::Command::new(&cli);
            c.args(args);
            c
        })
        .await
        .unwrap();
        assert_eq!(written.len(), 4);
        let calls = std::fs::read_to_string(&log).unwrap();
        for agent in ["claude", "codex", "gemini", "opencode"] {
            assert!(calls.contains(&format!("connect repair-gate --agent {agent} --project {}", project.display())), "{calls}");
        }
    }

    #[tokio::test]
    async fn a_rewire_that_fails_stops_with_the_cli_s_words() {
        let d = tempfile::tempdir().unwrap();
        use std::os::unix::fs::PermissionsExt;
        let cli = d.path().join("joinery");
        std::fs::write(&cli, "#!/bin/sh\necho '{\"error\": \"Name the project to repair.\"}'\nexit 1\n").unwrap();
        std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o755)).unwrap();
        let e = rewire_with(Path::new("/nowhere"), |args| {
            let mut c = tokio::process::Command::new(&cli);
            c.args(args);
            c
        })
        .await
        .unwrap_err();
        assert_eq!(e.to_string(), "Name the project to repair.");
    }
}
