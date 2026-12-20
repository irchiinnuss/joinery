//! The live link to the Godot editor peer.
//!
//! When a Godot editor with the Joinery addon connects over the local TCP peer
//! socket (authenticated with a per-session token, JSON-lines framing), the app
//! relays `editor_action` and `editor_view` requests to it and returns the
//! editor's `editor_result` / `editor_view_result`.
//!
//! Without an editor attached, every editor request is declined immediately with
//! `success: false`, so a turn never waits on a missing editor.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use joinery_protocol::{Incoming, UiMessage};
use serde_json::{json, Map, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpListener;
use tokio::sync::{mpsc, oneshot};

/// Why an editor request was declined while no editor is linked.
pub const NO_EDITOR: &str = "No Godot editor is connected to Joinery yet.";

/// The kinds the host sends for the editor to answer.
pub fn is_editor_request(incoming: &Incoming) -> bool {
    matches!(incoming.kind(), "editor_action" | "editor_view")
}

/// The answer to an editor request while no editor is linked: `success: false`
/// under the request's id. `None` for any other event.
pub fn answer_without_editor(incoming: &Incoming) -> Option<UiMessage> {
    let raw = incoming.to_value();
    let request_id = raw.get("request_id").and_then(Value::as_str)?.to_owned();
    let result = declined();
    match incoming.kind() {
        "editor_action" => Some(UiMessage::EditorResult { request_id, result }),
        "editor_view" => Some(UiMessage::EditorViewResult { request_id, result }),
        _ => None,
    }
}

fn declined() -> Map<String, Value> {
    match json!({"success": false, "message": NO_EDITOR}) {
        Value::Object(map) => map,
        _ => Map::new(),
    }
}

/// Requests sent to the editor, waiting for its answer, by `request_id`.
type Waiting = Arc<Mutex<HashMap<String, oneshot::Sender<Map<String, Value>>>>>;

struct PeerHandle {
    tx: mpsc::UnboundedSender<String>,
    pending: Waiting,
}

fn active_peer() -> &'static Mutex<Option<PeerHandle>> {
    static PEER: OnceLock<Mutex<Option<PeerHandle>>> = OnceLock::new();
    PEER.get_or_init(Default::default)
}

/// Whether a live Godot editor peer is currently attached.
pub fn is_connected() -> bool {
    active_peer().lock().is_ok_and(|p| p.is_some())
}

/// Start a local JSON-lines peer listener for the Godot editor addon.
/// Returns the bound localhost port; the addon authenticates with `{"kind":"hello","token":...}`.
pub async fn start_peer_listener(token: String) -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0").await.map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    tokio::spawn(async move {
        while let Ok((stream, _)) = listener.accept().await {
            let expected = token.clone();
            tokio::spawn(async move {
                let (reader, mut writer) = stream.into_split();
                let mut lines = BufReader::new(reader).lines();
                let Ok(Some(first)) = lines.next_line().await else { return };
                let Ok(hello) = serde_json::from_str::<Value>(&first) else { return };
                if hello.get("kind").and_then(Value::as_str) != Some("hello")
                    || hello.get("token").and_then(Value::as_str) != Some(expected.as_str())
                {
                    return;
                }
                let (out_tx, mut out_rx) = mpsc::unbounded_channel::<String>();
                let pending: Waiting = Arc::default();
                if let Ok(mut slot) = active_peer().lock() {
                    *slot = Some(PeerHandle { tx: out_tx, pending: pending.clone() });
                }
                let write_task = tokio::spawn(async move {
                    while let Some(line) = out_rx.recv().await {
                        if writer.write_all(line.as_bytes()).await.is_err() {
                            break;
                        }
                        if writer.write_all(b"\n").await.is_err() {
                            break;
                        }
                    }
                });
                while let Ok(Some(line)) = lines.next_line().await {
                    if let Ok(msg) = serde_json::from_str::<Value>(&line) {
                        if let Some(req_id) = msg.get("request_id").and_then(Value::as_str) {
                            let res = msg
                                .get("result")
                                .and_then(Value::as_object)
                                .cloned()
                                .unwrap_or_default();
                            if let Ok(mut map) = pending.lock() {
                                if let Some(tx) = map.remove(req_id) {
                                    let _ = tx.send(res);
                                }
                            }
                        }
                    }
                }
                write_task.abort();
                if let Ok(mut slot) = active_peer().lock() {
                    *slot = None;
                }
            });
        }
    });
    Ok(port)
}

/// Relay an editor request to the connected Godot editor peer, or decline immediately if none is linked.
pub async fn relay_or_decline(incoming: &Incoming) -> Option<UiMessage> {
    if !is_editor_request(incoming) {
        return None;
    }
    let raw = incoming.to_value();
    let request_id = raw.get("request_id").and_then(Value::as_str)?.to_owned();
    let maybe_peer = active_peer().lock().ok().and_then(|s| s.as_ref().map(|p| (p.tx.clone(), p.pending.clone())));
    let Some((tx, pending)) = maybe_peer else {
        return answer_without_editor(incoming);
    };
    let (resp_tx, resp_rx) = oneshot::channel();
    if let Ok(mut map) = pending.lock() {
        map.insert(request_id.clone(), resp_tx);
    }
    let serialized = serde_json::to_string(&raw).ok()?;
    if tx.send(serialized).is_err() {
        return answer_without_editor(incoming);
    }
    let timeout = if incoming.kind() == "editor_view" { Duration::from_secs(15) } else { Duration::from_secs(30) };
    let result = match tokio::time::timeout(timeout, resp_rx).await {
        Ok(Ok(map)) => map,
        _ => declined(),
    };
    match incoming.kind() {
        "editor_action" => Some(UiMessage::EditorResult { request_id, result }),
        "editor_view" => Some(UiMessage::EditorViewResult { request_id, result }),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use joinery_protocol::encode;

    #[test]
    fn editor_action_is_declined_under_its_id() {
        let event = Incoming::from_value(json!({
            "kind": "editor_action", "request_id": "r1", "payload": {"op": "move"},
            "context": {}, "targets": [], "owner": "", "staged": {}
        }));
        assert!(is_editor_request(&event));
        let line = encode(&answer_without_editor(&event).unwrap()).unwrap();
        let back: Value = serde_json::from_slice(&line).unwrap();
        assert_eq!(
            back,
            json!({"kind": "editor_result", "request_id": "r1",
                   "result": {"success": false, "message": NO_EDITOR}})
        );
    }

    #[test]
    fn editor_view_is_declined_too() {
        let event = Incoming::from_value(json!({"kind": "editor_view", "request_id": "v9"}));
        let back = serde_json::to_value(answer_without_editor(&event).unwrap()).unwrap();
        assert_eq!(back["kind"], "editor_view_result");
        assert_eq!(back["request_id"], "v9");
        assert_eq!(back["result"]["success"], false);
    }

    #[test]
    fn other_events_get_no_answer() {
        let event = Incoming::from_value(json!({"kind": "done", "ok": true}));
        assert!(!is_editor_request(&event));
        assert!(answer_without_editor(&event).is_none());
    }

    #[tokio::test]
    async fn connected_peer_relays_editor_action() {
        let port = start_peer_listener("secret-token".into()).await.unwrap();
        let mut client = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        client.write_all(b"{\"kind\":\"hello\",\"token\":\"secret-token\"}\n").await.unwrap();
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(is_connected());

        let (r, mut w) = client.into_split();
        tokio::spawn(async move {
            let mut lines = BufReader::new(r).lines();
            if let Ok(Some(line)) = lines.next_line().await {
                let req: Value = serde_json::from_str(&line).unwrap();
                let resp = json!({"request_id": req["request_id"], "result": {"success": true, "moved": true}});
                let _ = w.write_all(format!("{resp}\n").as_bytes()).await;
            }
        });

        let event = Incoming::from_value(json!({"kind": "editor_action", "request_id": "live-1", "payload": {"op": "move"}}));
        let reply = relay_or_decline(&event).await.unwrap();
        let val = serde_json::to_value(reply).unwrap();
        assert_eq!(val["request_id"], "live-1");
        assert_eq!(val["result"]["success"], true);
    }
}
