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
    let mut command = joinery_command(repo, args);
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let output = tokio::time::timeout(TIMEOUT, command.output())
        .await
        .map_err(|_| AppError::Cli(format!("`joinery {}` took too long.", args.join(" "))))?
        .map_err(|e| AppError::Cli(format!("Couldn't run uv: {e}")))?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let parsed = last_json_object(&stdout);
    if let Some(Value::String(error)) = parsed.as_ref().and_then(|v| v.get("error")) {
        return Err(AppError::Cli(error.clone()));
    }
    match parsed {
        Some(value) if output.status.success() => Ok(value),
        _ => {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let tail: Vec<&str> = stderr.lines().rev().take(12).collect();
            let tail: Vec<&str> = tail.into_iter().rev().collect();
            Err(AppError::Cli(format!(
                "`joinery {}` failed ({}).\n{}",
                args.join(" "),
                output.status,
                tail.join("\n")
            )))
        }
    }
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
}
