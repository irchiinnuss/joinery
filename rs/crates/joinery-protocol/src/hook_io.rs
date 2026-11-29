//! The hook's stdout payloads (`joinery/hook.py` `_allow`, `_deny`, `_stop_payload`).

use serde_json::{json, Map, Value};

/// Events whose deny takes a top-level `decision: "block"` (Claude Code).
pub const CLAUDE_BLOCK_EVENTS: [&str; 4] =
    ["Stop", "SubagentStop", "PostToolUse", "UserPromptSubmit"];

/// A judged read-only search let through (Claude Code's PreToolUse).
pub fn allow(event_name: &str) -> Value {
    json!({
        "hookSpecificOutput": {
            "hookEventName": event_name,
            "permissionDecision": "allow",
            "permissionDecisionReason": "Read-only project search, judged by Joinery.",
        }
    })
}

fn deny_output(event_name: &str, message: &str) -> Value {
    json!({
        "hookEventName": event_name,
        "permissionDecision": "deny",
        "permissionDecisionReason": message,
    })
}

/// A decision that halts the turn and denies the call, in the firing event's shape.
pub fn stop_payload(message: &str, event_name: &str) -> Value {
    let mut payload = Map::new();
    payload.insert("continue".into(), Value::Bool(false));
    payload.insert("stopReason".into(), Value::String(message.into()));
    payload.insert("systemMessage".into(), Value::String(message.into()));
    if event_name == "PreToolUse" {
        payload.insert(
            "hookSpecificOutput".into(),
            deny_output(event_name, message),
        );
    } else if CLAUDE_BLOCK_EVENTS.contains(&event_name) {
        payload.insert("decision".into(), Value::String("block".into()));
        payload.insert("reason".into(), Value::String(message.into()));
    } else {
        // Gemini CLI's BeforeTool reads a top-level `decision: "deny"`.
        payload.insert("decision".into(), Value::String("deny".into()));
        payload.insert("reason".into(), Value::String(message.into()));
        payload.insert(
            "hookSpecificOutput".into(),
            deny_output(event_name, message),
        );
    }
    Value::Object(payload)
}
