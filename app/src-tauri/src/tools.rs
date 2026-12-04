//! Finding the Python side for phase 1: `uv` and the Joinery repository whose
//! `joinery` CLI and chat host the app drives.

use std::path::{Path, PathBuf};

use joinery_protocol::agents::{AGENTS, JOINERY_AGENT_ENV};

/// Where the Joinery install for a call comes from.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RepoSource {
    /// `JOINERY_REPO` was set.
    Env,
    /// The install the project's agent hooks already run (`wiring::wired_engine`).
    Wired,
    /// The tree this app was built in: only for a project with no wiring.
    Build,
}

/// The tree this app was built in.
pub fn build_tree() -> PathBuf {
    // A shipped bundle's launcher names the bundled backend; the build tree is
    // only the fallback for a development build.
    if let Some(home) = std::env::var_os("JOINERY_HOME").filter(|h| !h.is_empty()) {
        return PathBuf::from(home);
    }
    let built_in = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    built_in.canonicalize().unwrap_or(built_in)
}

/// The Joinery install to run for `project`.
///
/// The chat host repoints a project's agent hooks at the install it runs from,
/// so it must run from the install the project is already wired to: an
/// explicit `JOINERY_REPO` first, then the project's own hook configs (the
/// `agent` about to run looked at first), and the build tree only for a
/// project with no wiring at all.
pub fn repo_for(project: Option<&Path>, agent: Option<&str>) -> (PathBuf, RepoSource) {
    let given = launch_value(std::env::args(), "--repo").map(std::ffi::OsString::from);
    repo_from(given.or_else(|| std::env::var_os("JOINERY_REPO")), project, agent)
}

/// Launch options that take a value (`--repo <path>` or `--repo=<path>`). A bundle
/// opened with `open -a Joinery.app --args …` gets no shell environment, so its
/// JOINERY_REPO comes as `--repo` instead.
pub const VALUE_FLAGS: &[&str] = &["--repo"];

/// The value of `flag` in `args` (the program name first), if given and not empty.
pub fn launch_value(args: impl IntoIterator<Item = String>, flag: &str) -> Option<String> {
    let mut args = args.into_iter().skip(1);
    let prefix = format!("{flag}=");
    while let Some(arg) = args.next() {
        if arg == flag {
            return args.next().filter(|v| !v.is_empty());
        }
        if let Some(value) = arg.strip_prefix(&prefix) {
            return Some(value.to_owned()).filter(|v| !v.is_empty());
        }
    }
    None
}

/// The first launch argument that is neither an option nor an option's value: the project.
pub fn launch_project(args: impl IntoIterator<Item = String>) -> Option<String> {
    let mut args = args.into_iter().skip(1);
    while let Some(arg) = args.next() {
        if VALUE_FLAGS.contains(&arg.as_str()) {
            args.next();
        } else if !arg.starts_with('-') {
            return Some(arg);
        }
    }
    None
}

pub fn repo_from(
    env: Option<std::ffi::OsString>,
    project: Option<&Path>,
    agent: Option<&str>,
) -> (PathBuf, RepoSource) {
    if let Some(dir) = env.filter(|v| !v.is_empty()) {
        return (PathBuf::from(dir), RepoSource::Env);
    }
    if let Some(dir) = project.and_then(|p| crate::wiring::wired_engine(p, agent)) {
        return (dir, RepoSource::Wired);
    }
    (build_tree(), RepoSource::Build)
}

/// The `uv` executable. An app opened from the Finder doesn't get the shell's
/// PATH, so the usual install places are looked at too.
pub fn uv_path() -> PathBuf {
    if let Some(uv) = std::env::var_os("JOINERY_UV").filter(|v| !v.is_empty()) {
        return PathBuf::from(uv);
    }
    let exe = if cfg!(windows) { "uv.exe" } else { "uv" };
    let mut candidates: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).map(|d| d.join(exe)).collect())
        .unwrap_or_default();
    if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
        let home = PathBuf::from(home);
        candidates.push(home.join(".local/bin").join(exe));
        candidates.push(home.join(".cargo/bin").join(exe));
    }
    candidates.push(PathBuf::from("/opt/homebrew/bin/uv"));
    candidates.push(PathBuf::from("/usr/local/bin/uv"));
    candidates
        .into_iter()
        .find(|p| p.is_file())
        .unwrap_or_else(|| PathBuf::from(exe))
}

/// A `uv run ... joinery <args>` command, with the environment cleaned of any
/// agent markers: the app may itself be started from inside an agent's shell,
/// and the gate reads those to decide who is calling.
pub fn joinery_command(repo: &Path, args: &[&str]) -> tokio::process::Command {
    let mut command = tokio::process::Command::new(uv_path());
    command
        .arg("run")
        .arg("--frozen")
        .arg("--quiet")
        .arg("--project")
        .arg(repo)
        .arg("joinery")
        .args(args)
        // Joinery's own tools run without coming to the front or making sound.
        .env("JOINERY_BACKGROUND", "1");
    for agent in &AGENTS {
        for name in agent.shell_env {
            command.env_remove(name);
        }
    }
    for name in JOINERY_AGENT_ENV {
        command.env_remove(name);
    }
    #[cfg(windows)]
    {
        // No console window flashing up for each CLI call.
        command.creation_flags(0x0800_0000);
    }
    command
}

/// The agent ids `joinery chat --agent` accepts.
pub fn agent_ids() -> Vec<String> {
    AGENTS.iter().map(|a| a.id.to_owned()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn env_wins_then_wiring_then_build_tree() {
        let project = tempfile::tempdir().unwrap();
        let install = tempfile::tempdir().unwrap();
        // No wiring: the build tree.
        assert_eq!(repo_from(None, Some(project.path()), None).1, RepoSource::Build);
        std::fs::create_dir_all(project.path().join(".claude")).unwrap();
        std::fs::write(
            project.path().join(".claude/settings.json"),
            serde_json::json!({"hooks": {"PreToolUse": [{"hooks": [{"type": "command",
                "command": format!("uv run --frozen --quiet --project {} joinery hook --agent claude",
                    install.path().display())}]}]}})
            .to_string(),
        )
        .unwrap();
        // Wired: that install, never the build tree.
        let (dir, source) = repo_from(None, Some(project.path()), Some("claude"));
        assert_eq!((dir.as_path(), source), (install.path(), RepoSource::Wired));
        assert_ne!(dir, build_tree());
        // An explicit JOINERY_REPO still wins; an empty one doesn't count.
        let (dir, source) = repo_from(Some("/elsewhere".into()), Some(project.path()), None);
        assert_eq!((dir, source), (PathBuf::from("/elsewhere"), RepoSource::Env));
        assert_eq!(repo_from(Some("".into()), Some(project.path()), None).1, RepoSource::Wired);
    }

    #[test]
    fn launch_arguments_give_the_repo_and_the_project() {
        let args = |list: &[&str]| list.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let launch = args(&["joinery-app", "--repo", "/src/joinery", "--background", "/games/yard-day"]);
        assert_eq!(launch_value(launch.clone(), "--repo").as_deref(), Some("/src/joinery"));
        assert_eq!(launch_project(launch).as_deref(), Some("/games/yard-day"));
        let launch = args(&["joinery-app", "--repo=/src/joinery", "/games/yard-day"]);
        assert_eq!(launch_value(launch.clone(), "--repo").as_deref(), Some("/src/joinery"));
        assert_eq!(launch_project(launch).as_deref(), Some("/games/yard-day"));
        assert_eq!(launch_value(args(&["joinery-app", "--repo"]), "--repo"), None);
        assert_eq!(launch_project(args(&["joinery-app", "--repo", "/src/joinery"])), None);
    }
}
