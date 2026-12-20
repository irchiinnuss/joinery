//! Lightweight GDScript Language Server Protocol (LSP) client for Godot's built-in LSP (default 127.0.0.1:6005).

use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;

use crate::commands::resolve_project;
use crate::error::AppError;

#[derive(Debug, Clone, Serialize)]
pub struct LspCompletion {
    pub label: String,
    pub detail: String,
    pub kind: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct LspStatus {
    pub connected: bool,
    pub port: u16,
    pub message: String,
}

fn frame_rpc(payload: &Value) -> Vec<u8> {
    let body = payload.to_string();
    format!("Content-Length: {}\r\n\r\n{}", body.len(), body).into_bytes()
}

async fn read_rpc<R: AsyncBufReadExt + AsyncReadExt + Unpin>(reader: &mut R) -> Option<Value> {
    let mut content_len: usize = 0;
    loop {
        let mut line = String::new();
        let n = reader.read_line(&mut line).await.ok()?;
        if n == 0 {
            return None;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            break;
        }
        if let Some(rest) = trimmed.strip_prefix("Content-Length:") {
            content_len = rest.trim().parse().ok()?;
        }
    }
    if content_len == 0 || content_len > 2_000_000 {
        return None;
    }
    let mut buf = vec![0u8; content_len];
    reader.read_exact(&mut buf).await.ok()?;
    serde_json::from_slice(&buf).ok()
}

/// Probe whether Godot's built-in GDScript LSP is listening on `port` (default 6005).
#[tauri::command]
pub async fn lsp_status(port: Option<u16>) -> Result<LspStatus, AppError> {
    let p = port.unwrap_or(6005);
    match tokio::time::timeout(Duration::from_millis(600), TcpStream::connect(("127.0.0.1", p))).await {
        Ok(Ok(_)) => Ok(LspStatus {
            connected: true,
            port: p,
            message: format!("Connected to Godot GDScript LSP on 127.0.0.1:{p}"),
        }),
        _ => Ok(LspStatus {
            connected: false,
            port: p,
            message: format!("Godot GDScript LSP not listening on 127.0.0.1:{p}. Open the project in Godot to enable live completions."),
        }),
    }
}

/// Query GDScript completions at `(line, character)` from Godot's LSP server.
#[tauri::command]
pub async fn lsp_completions(
    project: String,
    path: String,
    text: String,
    line: u32,
    character: u32,
    port: Option<u16>,
) -> Result<Vec<LspCompletion>, AppError> {
    let root = resolve_project(&project)?;
    let p = port.unwrap_or(6005);
    let stream = tokio::time::timeout(Duration::from_millis(800), TcpStream::connect(("127.0.0.1", p)))
        .await
        .map_err(|_| AppError::Project("Timed out connecting to Godot GDScript LSP.".into()))?
        .map_err(|_| AppError::Project("Godot GDScript LSP is not running.".into()))?;

    let (r, mut w) = stream.into_split();
    let mut reader = BufReader::new(r);
    let root_uri = format!("file://{}", root.display());
    let file_uri = format!("file://{}", root.join(path.trim_start_matches('/')).display());

    let init = json!({
        "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": { "processId": null, "rootUri": root_uri, "capabilities": {} }
    });
    w.write_all(&frame_rpc(&init)).await.map_err(|e| AppError::Project(e.to_string()))?;
    let _ = tokio::time::timeout(Duration::from_secs(2), read_rpc(&mut reader)).await;

    let initialized = json!({"jsonrpc": "2.0", "method": "initialized", "params": {}});
    let did_open = json!({
        "jsonrpc": "2.0", "method": "textDocument/didOpen",
        "params": { "textDocument": { "uri": file_uri, "languageId": "gdscript", "version": 1, "text": text } }
    });
    let comp = json!({
        "jsonrpc": "2.0", "id": 2, "method": "textDocument/completion",
        "params": { "textDocument": { "uri": file_uri }, "position": { "line": line, "character": character } }
    });
    for msg in [initialized, did_open, comp] {
        w.write_all(&frame_rpc(&msg)).await.map_err(|e| AppError::Project(e.to_string()))?;
    }

    let deadline = tokio::time::Instant::now() + Duration::from_secs(2);
    while tokio::time::Instant::now() < deadline {
        let Ok(Some(msg)) = tokio::time::timeout(Duration::from_millis(500), read_rpc(&mut reader)).await else {
            break;
        };
        if msg.get("id").and_then(Value::as_i64) == Some(2) {
            let items = msg
                .pointer("/result/items")
                .and_then(Value::as_array)
                .or_else(|| msg.get("result").and_then(Value::as_array));
            let out = items
                .map(|arr| {
                    arr.iter()
                        .filter_map(|it| {
                            let label = it.get("label").and_then(Value::as_str)?.to_owned();
                            let detail = it.get("detail").and_then(Value::as_str).unwrap_or("").to_owned();
                            let kind = it.get("kind").and_then(Value::as_u64).unwrap_or(1);
                            Some(LspCompletion { label, detail, kind })
                        })
                        .take(64)
                        .collect()
                })
                .unwrap_or_default();
            return Ok(out);
        }
    }
    Ok(Vec::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_rpc_sets_exact_content_length() {
        let msg = json!({"jsonrpc": "2.0", "id": 1});
        let framed = String::from_utf8(frame_rpc(&msg)).unwrap();
        assert!(framed.starts_with("Content-Length: "));
        assert!(framed.ends_with(&msg.to_string()));
    }
}
