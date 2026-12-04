//! The app's own context menu (src/components/ContextMenu.svelte): the few
//! actions it needs from the backend. Paste reads the system clipboard here
//! (the webview's own clipboard read asks for a second click on macOS), and a
//! chat row's Rename and Delete are `joinery chats rename|delete`.

use std::process::Stdio;

use serde_json::Value;

use crate::cli::run_json;
use crate::commands::resolve_project;
use crate::error::AppError;
use crate::tools::repo_for;

/// The commands that print the clipboard's text, tried in order.
fn paste_commands() -> &'static [(&'static str, &'static [&'static str])] {
    if cfg!(target_os = "macos") {
        &[("pbpaste", &[])]
    } else if cfg!(target_os = "windows") {
        &[("powershell", &["-NoProfile", "-Command", "Get-Clipboard -Raw"])]
    } else {
        &[("wl-paste", &["--no-newline"]), ("xclip", &["-o", "-selection", "clipboard"]), ("xsel", &["--clipboard", "--output"])]
    }
}

/// The system clipboard's text ("" when it holds none or no reader is installed).
#[tauri::command]
pub async fn clipboard_read_text() -> String {
    for (program, args) in paste_commands() {
        let out = tokio::process::Command::new(program).args(*args).stdin(Stdio::null()).stderr(Stdio::null()).output().await;
        if let Ok(out) = out {
            if out.status.success() {
                return String::from_utf8_lossy(&out.stdout).into_owned();
            }
        }
    }
    String::new()
}

/// A chat id as the chats folder names it (`20261123-234727-5faf1b`): nothing else
/// goes on the command line.
pub fn valid_chat_id(id: &str) -> bool {
    id.len() <= 64 && id.starts_with(|c: char| c.is_ascii_alphanumeric()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Rename a saved chat: `joinery chats rename --project P --id ID --title T`.
#[tauri::command]
pub async fn chat_rename(project: String, chat_id: String, title: String) -> Result<Value, AppError> {
    let dir = resolve_project(&project)?;
    if !valid_chat_id(&chat_id) {
        return Err(AppError::Project("That chat can't be found.".into()));
    }
    let title = title.trim();
    if title.is_empty() {
        return Err(AppError::Project("Give the chat a name.".into()));
    }
    let (repo, _) = repo_for(Some(&dir), None);
    let p = dir.to_string_lossy().into_owned();
    // `--title=T` in one word, so a title starting with "-" is never read as a flag.
    let title = format!("--title={title}");
    run_json(&repo, &["chats", "rename", "--project", &p, "--id", &chat_id, &title]).await
}

/// Delete a saved chat: `joinery chats delete --project P --id ID`.
#[tauri::command]
pub async fn chat_delete(project: String, chat_id: String) -> Result<Value, AppError> {
    let dir = resolve_project(&project)?;
    if !valid_chat_id(&chat_id) {
        return Err(AppError::Project("That chat can't be found.".into()));
    }
    let (repo, _) = repo_for(Some(&dir), None);
    let p = dir.to_string_lossy().into_owned();
    run_json(&repo, &["chats", "delete", "--project", &p, "--id", &chat_id]).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chat_ids_are_plain() {
        assert!(valid_chat_id("20261123-234727-5faf1b"));
        assert!(!valid_chat_id(""));
        assert!(!valid_chat_id("../x"));
        assert!(!valid_chat_id("--project"));
        assert!(!valid_chat_id("a b"));
    }
}
