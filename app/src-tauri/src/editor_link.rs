//! The link to the Godot editor (stub).
//!
//! # Design note
//!
//! Today the Godot addon (godot_addon/joinery/chat_bridge.gd) owns the chat
//! host's pipe and answers the host's editor requests itself. In the app, the
//! app owns the pipe, and a slim addon inside the editor becomes a peer:
//!
//! * The slim addon opens a local connection to the app (a Unix socket / named
//!   pipe under the project's `.joinery/` folder, with a per-session token the
//!   app passes on the editor's command line), speaking the same JSON-lines
//!   framing as `joinery-protocol`.
//! * The app relays the host's editor-bound kinds to it: `editor_action`
//!   (a live scene edit; the editor applies it and answers `editor_result`
//!   under the same `request_id`) and `editor_view` (a viewport screenshot;
//!   answered `editor_view_result`). The host waits 30 s and 15 s for those.
//! * The addon sends what only the editor knows: selection and target chips,
//!   `editor_context` for prompts, `editor_focus`, console text for
//!   `errors_seen`, and live-preview decisions (`live_decision`).
//! * Without an editor attached, every editor request is answered at once with
//!   `success: false`, so a turn never waits on a missing editor (below).
//!
//! The editor window itself may later be docked in the app; see
//! docs-rs/embedding.md.

use joinery_protocol::{Incoming, UiMessage};
use serde_json::{json, Map, Value};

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
}
