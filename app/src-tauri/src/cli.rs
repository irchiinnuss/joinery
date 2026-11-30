//! One-shot `joinery` CLI calls that print a JSON object (transactions, chats).

use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use serde_json::Value;

use crate::error::AppError;
use crate::tools::joinery_command;

/// How long a listing may take (the first call after an update syncs uv's env).
const TIMEOUT: Duration = Duration::from_secs(180);

/// Run `joinery <args>` and return the JSON object it printed. A printed
/// `{"error": ...}` or a failed exit becomes an error carrying its words.
pub async fn run_json(repo: &Path, args: &[&str]) -> Result<Value, AppError> {
    // Listings go to the long-lived worker (same command, same output, no start-up).
    if crate::worker::read_only(args) {
        if let Some(reply) = crate::worker::call(repo, args, TIMEOUT).await {
            if let Some(v) = last_json_object(&reply.stdout) {
                if let Some(Value::String(error)) = v.get("error") {
                    return Err(AppError::Cli(error.clone()));
                }
                if reply.code == 0 {
                    return Ok(v);
                }
            }
        }
    }
    run_json_stdin(repo, args, None).await
}

/// `run_json` with `stdin` written to the command and closed (text that must never
/// go on argv: a file's contents, settings).
pub async fn run_json_stdin(repo: &Path, args: &[&str], stdin: Option<&str>) -> Result<Value, AppError> {
    use tokio::io::AsyncWriteExt;
    let mut command = joinery_command(repo, args);
    command
        .stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let typed = command_line(args);
    let couldnt = |e: std::io::Error| AppError::failed("Couldn't run Joinery's command line (uv).", &typed, None, &e.to_string());
    let mut child = command.spawn().map_err(couldnt)?;
    if let (Some(text), Some(mut pipe)) = (stdin, child.stdin.take()) {
        pipe.write_all(text.as_bytes()).await.map_err(couldnt)?;
        drop(pipe);
    }
    let output = tokio::time::timeout(TIMEOUT, child.wait_with_output())
        .await
        .map_err(|_| AppError::failed(format!("`joinery {}` took too long.", subcommand(args)), &typed, None, ""))?
        .map_err(couldnt)?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let parsed = last_json_object(&stdout);
    if let Some(Value::String(error)) = parsed.as_ref().and_then(|v| v.get("error")) {
        return Err(AppError::Cli(error.clone()));
    }
    match parsed {
        Some(value) if output.status.success() => Ok(value),
        _ => Err(failure(args, output.status.code(), &String::from_utf8_lossy(&output.stderr))),
    }
}

/// `joinery <args>` as typed, for the Details sheet.
pub fn command_line(args: &[&str]) -> String {
    std::iter::once("joinery")
        .chain(args.iter().copied())
        .map(|a| if a.is_empty() || a.contains(char::is_whitespace) { format!("'{a}'") } else { a.to_owned() })
        .collect::<Vec<_>>()
        .join(" ")
}

fn subcommand<'a>(args: &[&'a str]) -> &'a str {
    args.iter().copied().find(|a| !a.starts_with('-')).unwrap_or("")
}

/// A failed `joinery <args>`: one short line, with the command, exit code and
/// whole stderr kept for the UI's Details sheet (never the usage text in the line).
pub fn failure(args: &[&str], code: Option<i32>, stderr: &str) -> AppError {
    let message = match code {
        Some(code) => format!("`joinery {}` failed (exit code {code}).", subcommand(args)),
        None => format!("`joinery {}` was stopped.", subcommand(args)),
    };
    AppError::failed(message, command_line(args), code, stderr)
}

/// The last line of `text` that is a JSON object (tools may print before it).
fn last_json_object(text: &str) -> Option<Value> {
    text.lines()
        .rev()
        .filter(|l| l.trim_start().starts_with('{'))
        .find_map(|l| serde_json::from_str::<Value>(l).ok().filter(Value::is_object))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_json_line_after_noise() {
        let text = "Syncing...\n{\"transactions\": []}\n";
        assert_eq!(last_json_object(text).unwrap()["transactions"], Value::Array(vec![]));
        assert!(last_json_object("no json here").is_none());
        assert!(last_json_object("[1, 2]").is_none());
    }

    #[test]
    fn a_failure_is_one_short_line_with_the_rest_kept() {
        let usage = "usage: joinery launch [-h] [--project PROJECT]\njoinery launch: error: unrecognized arguments: --editor\n";
        let e = failure(&["launch", "--editor", "--project", "/games/yard day"], Some(2), usage);
        assert_eq!(e.to_string(), "`joinery launch` failed (exit code 2).");
        let AppError::Failed(f) = e else { panic!("not structured") };
        assert_eq!(f.command, "joinery launch --editor --project '/games/yard day'");
        assert_eq!(f.code, Some(2));
        assert!(f.stderr.ends_with("unrecognized arguments: --editor"));
        assert!(!f.message.contains("usage"));
    }
}
