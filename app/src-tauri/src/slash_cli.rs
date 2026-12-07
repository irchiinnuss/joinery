//! Chat commands that are a `joinery` check or a one-step change: `/doctor`, `/tools`,
//! `/check`, `/rebuild`, `/agents`, `/feature`, `/match`, `/access`, `/perf`, `/tidy`,
//! `/cut`, and the user's own references (`/references`, `/setup`). The webview names
//! the command and its words; the argv is built here from a fixed list, never taken
//! from it. A report is the command's own text, for the chat to show as it printed it.

use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::cli::{command_line, failure};
use crate::commands::resolve_project;
use crate::error::AppError;
use crate::tools::{joinery_command, repo_for};

/// Checks that play or rebuild the game take longer than a listing.
const QUICK: Duration = Duration::from_secs(180);
const LONG: Duration = Duration::from_secs(900);
/// Longest report kept (characters); the rest is cut with a note.
const REPORT_LIMIT: usize = 60_000;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Report {
    /// The command ran and said all is well (exit code 0).
    pub ok: bool,
    /// What it printed (stdout, then stderr when stdout is empty).
    pub text: String,
    /// `joinery …` as typed, for Details.
    pub command: String,
}

const FEATURES: &[&str] = &["add", "remove", "list"];
const CHECK_KINDS: &[&str] = &["all", "assets", "bible", "deps", "mcp"];
const PERF_TARGETS: &[&str] = &["high", "mid", "low", "steam-deck", "web"];

fn word_ok(w: &str) -> bool {
    !w.is_empty() && w.len() <= 64 && w.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// The argv for `/command words`, and how long it may take.
pub fn report_args(command: &str, words: &str, project: &str) -> Result<(Vec<String>, Duration), AppError> {
    let words: Vec<String> = words.split_whitespace().map(str::to_lowercase).collect();
    let p = project.to_owned();
    let s = |v: &[&str]| v.iter().map(|x| (*x).to_owned()).collect::<Vec<_>>();
    let bad = |usage: &str| Err(AppError::Host(usage.to_owned()));
    Ok(match command {
        "doctor" => (s(&["doctor", "--project", &p]), QUICK),
        "tools" => (s(&["status", "--project", &p, "--text"]), QUICK),
        "agents" => (s(&["agents"]), QUICK),
        "check" => {
            let kind = words.first().map(String::as_str).unwrap_or("assets");
            if !CHECK_KINDS.contains(&kind) {
                return bad("Use /check, /check all, /check bible, /check deps or /check mcp.");
            }
            (s(&["check", kind, "--project", &p]), QUICK)
        }
        "rebuild" => (s(&["rebuild", "--project", &p]), LONG),
        "feature" => match words.as_slice() {
            [] => (s(&["feature", "list", "--project", &p]), QUICK),
            [a] if a == "list" => (s(&["feature", "list", "--project", &p]), QUICK),
            [a, id] if FEATURES.contains(&a.as_str()) && a != "list" && word_ok(id) => {
                (s(&["feature", a, id, "--project", &p, "--plan"]), QUICK)
            }
            _ => return bad("Use /feature, /feature add <feature> or /feature remove <feature>."),
        },
        "match" => (s(&["match", "--project", &p]), LONG),
        "access" => (s(&["access", "--project", &p, "--no-window"]), LONG),
        "perf" => {
            let mut v = s(&["perf", "--project", &p, "--no-window"]);
            if let Some(t) = words.first() {
                if !PERF_TARGETS.contains(&t.as_str()) {
                    return bad("Use /perf, or /perf high|mid|low|steam-deck|web.");
                }
                v.extend(["--target".to_owned(), t.clone()]);
            }
            (v, LONG)
        }
        "tidy" => (s(&["tidy", "--project", &p]), LONG),
        "cut" => (s(&["cut", "--project", &p]), QUICK),
        _ => return Err(AppError::Host(format!("/{command} isn't a check Joinery runs."))),
    })
}

/// Run `joinery <args>` and keep what it printed, whatever its exit code.
async fn run_text(repo: &Path, args: &[String], timeout: Duration) -> Result<Report, AppError> {
    let argv: Vec<&str> = args.iter().map(String::as_str).collect();
    let mut command = joinery_command(repo, &argv);
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    let typed = command_line(&argv);
    let child = command
        .spawn()
        .map_err(|e| AppError::failed("Couldn't run Joinery's command line (uv).", &typed, None, &e.to_string()))?;
    let output = tokio::time::timeout(timeout, child.wait_with_output())
        .await
        .map_err(|_| AppError::failed(format!("`{typed}` took too long."), &typed, None, ""))?
        .map_err(|e| AppError::failed("Couldn't run Joinery's command line (uv).", &typed, None, &e.to_string()))?;
    let out = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    let err = String::from_utf8_lossy(&output.stderr).trim().to_owned();
    let ok = output.status.success();
    if !ok && out.is_empty() && err.is_empty() {
        return Err(failure(&argv, output.status.code(), ""));
    }
    let mut text = if out.is_empty() { err } else { out };
    if text.len() > REPORT_LIMIT {
        let mut cut = REPORT_LIMIT;
        while !text.is_char_boundary(cut) {
            cut -= 1;
        }
        text.truncate(cut);
        text.push_str("\n… (cut short)");
    }
    Ok(Report { ok, text, command: typed })
}

fn repo(project: &str) -> Result<(String, std::path::PathBuf), AppError> {
    let dir = resolve_project(project)?;
    let (repo, _) = repo_for(Some(&dir), None);
    Ok((dir.to_string_lossy().into_owned(), repo))
}

/// `/doctor`, `/check bible`, `/perf web`…: the check's own report.
#[tauri::command]
pub async fn slash_report(project: String, command: String, words: Option<String>) -> Result<Report, AppError> {
    let (dir, repo) = repo(&project)?;
    let (args, timeout) = report_args(&command, words.as_deref().unwrap_or_default(), &dir)?;
    run_text(&repo, &args, timeout).await
}

/// Apply a `/feature add|remove <id>` the user saw planned.
#[tauri::command]
pub async fn feature_apply(project: String, action: String, feature: String) -> Result<Report, AppError> {
    if !(action == "add" || action == "remove") || !word_ok(&feature) {
        return Err(AppError::Host("Use /feature add <feature> or /feature remove <feature>.".into()));
    }
    let (dir, repo) = repo(&project)?;
    let args: Vec<String> = ["feature", &action, &feature.to_lowercase(), "--project", &dir, "--yes"].iter().map(|s| (*s).to_owned()).collect();
    run_text(&repo, &args, QUICK).await
}

#[derive(Debug, Clone, Deserialize)]
pub struct Reference {
    pub path: String,
    #[serde(default)]
    pub note: String,
}

/// The argv for adding the user's own references and design documents.
pub fn reference_args(dir: &str, references: &[Reference], docs: &[String], plan: bool) -> Result<Vec<String>, AppError> {
    if references.is_empty() && docs.is_empty() {
        return Err(AppError::Host("Choose a picture or a document first.".into()));
    }
    let mut args: Vec<String> = ["references", "add", "--project", dir].iter().map(|s| (*s).to_owned()).collect();
    for r in references {
        let path = r.path.trim();
        if path.is_empty() || path.contains('=') {
            return Err(AppError::Host(format!("Can't add {path}: rename it without '='.")));
        }
        let note = r.note.split_whitespace().collect::<Vec<_>>().join(" ");
        args.push("--reference".into());
        args.push(if note.is_empty() { path.to_owned() } else { format!("{path}={note}") });
    }
    for d in docs {
        args.push("--design-doc".into());
        args.push(d.trim().to_owned());
    }
    args.push(if plan { "--plan" } else { "--yes" }.into());
    Ok(args)
}

/// `/references` and `/setup`: the user adds pictures (each with what to take from
/// it) and design documents as their own import. `plan` says what would change.
#[tauri::command]
pub async fn references_add(project: String, references: Vec<Reference>, docs: Option<Vec<String>>, plan: bool) -> Result<Report, AppError> {
    let (dir, repo) = repo(&project)?;
    let args = reference_args(&dir, &references, docs.as_deref().unwrap_or_default(), plan)?;
    run_text(&repo, &args, QUICK).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_build_only_their_own_argv() {
        let (a, _) = report_args("doctor", "", "/p").unwrap();
        assert_eq!(a, ["doctor", "--project", "/p"]);
        let (a, _) = report_args("check", "bible", "/p").unwrap();
        assert_eq!(a, ["check", "bible", "--project", "/p"]);
        assert!(report_args("check", "--rm", "/p").is_err());
        let (a, _) = report_args("feature", "add Camera", "/p").unwrap();
        assert_eq!(a, ["feature", "add", "camera", "--project", "/p", "--plan"]);
        assert!(report_args("feature", "add a;b", "/p").is_err());
        let (a, _) = report_args("perf", "web", "/p").unwrap();
        assert_eq!(a, ["perf", "--project", "/p", "--no-window", "--target", "web"]);
        assert!(report_args("perf", "fast", "/p").is_err());
        assert!(report_args("rm", "", "/p").is_err());
    }

    #[test]
    fn references_carry_their_notes() {
        let refs = vec![Reference { path: "/a/tree.png".into(), note: "  the bark,\n colours ".into() }];
        let a = reference_args("/p", &refs, &[], true).unwrap();
        assert_eq!(a, ["references", "add", "--project", "/p", "--reference", "/a/tree.png=the bark, colours", "--plan"]);
        assert!(reference_args("/p", &[], &[], false).is_err());
        let bad = vec![Reference { path: "/a/x=y.png".into(), note: String::new() }];
        assert!(reference_args("/p", &bad, &[], false).is_err());
    }
}
