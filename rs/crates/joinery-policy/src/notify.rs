//! `policy_stop` to the chat host (`JOINERY_POLICY_ENDPOINT`), as the hook's
//! `notify()` sends it through `joinery.gateway_rpc.rpc`.
//!
//! Errors are split the way Python splits them: a connection that fails or times
//! out is ignored (`OSError`, `RuntimeError`, `TimeoutError`), while a malformed
//! endpoint file or reply escapes and fails the hook closed (`ValueError`,
//! `KeyError`, `TypeError`).

use joinery_protocol::pyjson::dumps;
use serde_json::{json, Map, Value};
use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::time::{Duration, Instant};

const TOTAL: Duration = Duration::from_secs(5);

pub enum NotifyError {
    /// Swallowed, as `except (OSError, RuntimeError, TimeoutError)` does.
    Ignored,
    /// Escapes to the hook's own `except Exception`, which exits 2.
    Fatal(String),
}

fn exchange<S: std::io::Read + Write>(stream: S, payload: &str) -> Result<String, NotifyError> {
    let mut stream = stream;
    stream
        .write_all(payload.as_bytes())
        .map_err(|_| NotifyError::Ignored)?;
    stream.flush().map_err(|_| NotifyError::Ignored)?;
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader
        .read_line(&mut line)
        .map_err(|_| NotifyError::Ignored)?;
    if line.is_empty() {
        return Err(NotifyError::Ignored);
    }
    Ok(line)
}

fn endpoint_file(path: &Path) -> Result<(u16, String), NotifyError> {
    let text = std::fs::read_to_string(path).map_err(|_| NotifyError::Ignored)?;
    let endpoint: Value =
        serde_json::from_str(&text).map_err(|e| NotifyError::Fatal(e.to_string()))?;
    let invalid = || NotifyError::Fatal("Invalid local gateway endpoint.".into());
    let map = endpoint.as_object().ok_or_else(invalid)?;
    let port = map.get("port").and_then(|p| {
        if p.is_i64() || p.is_u64() {
            p.as_i64()
        } else {
            None
        }
    });
    let token = map.get("token").and_then(Value::as_str);
    match (
        map.get("version"),
        map.get("host").and_then(Value::as_str),
        port,
        token,
    ) {
        (Some(v), Some("127.0.0.1"), Some(port), Some(token))
            if (v.as_f64() == Some(1.0) || v.as_bool() == Some(true))
                && (1..=65535).contains(&port)
                && token.chars().count() >= 32 =>
        {
            Ok((port as u16, token.to_string()))
        }
        _ => Err(invalid()),
    }
}

/// Send `policy_stop` with `reason` to the endpoint at `path`.
pub fn policy_stop(path: &Path, reason: &str) -> Result<(), NotifyError> {
    let started = Instant::now();
    let mut payload = Map::new();
    payload.insert("method".into(), json!("policy_stop"));
    payload.insert("params".into(), json!({ "reason": reason }));
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let line = if name.ends_with(".endpoint.json") {
        let (port, token) = endpoint_file(path)?;
        payload.insert("token".into(), Value::String(token));
        let text = dumps(&Value::Object(payload)) + "\n";
        let address = std::net::SocketAddr::from(([127, 0, 0, 1], port));
        let stream = std::net::TcpStream::connect_timeout(&address, TOTAL)
            .map_err(|_| NotifyError::Ignored)?;
        let left = TOTAL
            .saturating_sub(started.elapsed())
            .max(Duration::from_millis(1));
        let _ = stream.set_read_timeout(Some(left));
        let _ = stream.set_write_timeout(Some(left));
        exchange(stream, &text)?
    } else {
        #[cfg(unix)]
        {
            let text = dumps(&Value::Object(payload)) + "\n";
            let stream =
                std::os::unix::net::UnixStream::connect(path).map_err(|_| NotifyError::Ignored)?;
            let left = TOTAL
                .saturating_sub(started.elapsed())
                .max(Duration::from_millis(1));
            let _ = stream.set_read_timeout(Some(left));
            let _ = stream.set_write_timeout(Some(left));
            exchange(stream, &text)?
        }
        #[cfg(not(unix))]
        {
            return Err(NotifyError::Fatal(
                "Native Windows requires a local gateway endpoint file.".into(),
            ));
        }
    };
    let data: Value = serde_json::from_str(&line).map_err(|e| NotifyError::Fatal(e.to_string()))?;
    let map = data.as_object().ok_or_else(|| {
        NotifyError::Fatal("list indices must be integers or slices, not str".into())
    })?;
    let ok = map
        .get("ok")
        .ok_or_else(|| NotifyError::Fatal("'ok'".into()))?;
    if !joinery_protocol::py::truthy(ok) {
        return Err(NotifyError::Ignored);
    }
    if !map.contains_key("result") {
        return Err(NotifyError::Fatal("'result'".into()));
    }
    Ok(())
}
