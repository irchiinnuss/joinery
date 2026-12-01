//! Typed messages, mirroring `bridge/protocol.py` and `bridge/models.py`.
//!
//! Field names and defaults match the pydantic models, and every field is
//! always serialized, as `model_dump()` does, so a typed round trip gives back
//! the same JSON the host sent.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

/// One model the connected agent offers (`bridge.models.ModelChoice`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ModelChoice {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub efforts: Vec<String>,
    #[serde(default)]
    pub default_effort: String,
    #[serde(default)]
    pub is_default: bool,
}

/// The model choice a request runs with (`bridge.models.Selection`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Selection {
    #[serde(default = "auto")]
    pub mode: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub effort: String,
    #[serde(default)]
    pub effort_cap: String,
}

fn auto() -> String {
    "auto".to_owned()
}

impl Default for Selection {
    fn default() -> Self {
        Self {
            mode: auto(),
            model: String::new(),
            effort: String::new(),
            effort_cap: String::new(),
        }
    }
}

fn planned() -> String {
    "planned".to_owned()
}
fn running() -> String {
    "running".to_owned()
}
fn tool() -> String {
    "tool".to_owned()
}
fn image() -> String {
    "image".to_owned()
}
fn info() -> String {
    "info".to_owned()
}
fn yes() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Step {
    pub text: String,
    #[serde(default)]
    pub tool: String,
    /// planned | running | done | failed
    #[serde(default = "planned")]
    pub status: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ToolActivity {
    pub server: String,
    pub tool: String,
    #[serde(default = "yes")]
    pub allowed: bool,
    #[serde(default)]
    pub reason: String,
    #[serde(default)]
    pub call_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Trail {
    #[serde(default)]
    pub id: String,
    pub text: String,
    /// running | done | failed | skipped
    #[serde(default = "running")]
    pub state: String,
    /// tool | thought
    #[serde(default = "tool")]
    pub note: String,
    #[serde(default)]
    pub file: String,
    #[serde(default)]
    pub added: i64,
    #[serde(default)]
    pub removed: i64,
    #[serde(default)]
    pub picture: String,
    #[serde(default)]
    pub path: String,
    /// The text an edit writes, as a capped unified diff, on its running line
    /// (`bridge.trail.edit_diff`); "" otherwise.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub diff: String,
    /// What the call makes, for the app's Whiteboard: "code", an app's id,
    /// "helper"; "" for a call that only looks (`bridge.trail.work`).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub work: String,
    /// The agent's own plan when the call writes one: `text` and `state` per item
    /// (`bridge.trail.plan_items`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub todos: Vec<BTreeMap<String, String>>,
    /// The helper (subagent) call this line is part of: that call's `id`; "" for
    /// the agent's own work. The app groups a helper's lines under it.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub parent: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AssetProgress {
    pub call: String,
    pub tool: String,
    #[serde(default)]
    pub app: String,
    #[serde(default)]
    pub step: String,
    #[serde(default)]
    pub index: i64,
    pub image: String,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub transaction_id: String,
    /// A lane's or another chat's frame: its task and chat (`bridge/crew.py`).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub task_id: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub chat_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Preview {
    pub transaction_id: String,
    pub before: String,
    pub after: String,
    /// image | clip | audio | scene
    #[serde(default = "image")]
    pub media: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Message {
    pub text: String,
    /// info | warn | refuse
    #[serde(default = "info")]
    pub level: String,
    #[serde(default)]
    pub details: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Done {
    #[serde(default = "yes")]
    pub ok: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MessageDelta {
    pub text: String,
    #[serde(default)]
    pub new_message: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Execution {
    pub model: String,
    pub name: String,
    #[serde(default)]
    pub effort: String,
    pub mode: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Models {
    pub models: Vec<ModelChoice>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Usage {
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub context_used: i64,
    #[serde(default)]
    pub context_window: i64,
    #[serde(default)]
    pub input_tokens: i64,
    #[serde(default)]
    pub output_tokens: i64,
    #[serde(default)]
    pub cached_tokens: i64,
}

/// A live scene edit the host asks the editor to make; the editor answers with
/// [`UiMessage::EditorResult`] under the same `request_id`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EditorAction {
    pub request_id: String,
    pub payload: Map<String, Value>,
    pub context: BTreeMap<String, String>,
    pub targets: Vec<String>,
    #[serde(default)]
    pub owner: String,
    #[serde(default)]
    pub staged: BTreeMap<String, String>,
}

/// The host -> UI events `bridge/protocol.py` types (`AgentEvent`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum HostEvent {
    Step(Step),
    ToolActivity(ToolActivity),
    Trail(Trail),
    AssetProgress(AssetProgress),
    Preview(Preview),
    Message(Message),
    MessageDelta(MessageDelta),
    EditorAction(EditorAction),
    Execution(Execution),
    Models(Models),
    Usage(Usage),
    Done(Done),
}

impl HostEvent {
    /// The kinds this enum models.
    pub const KINDS: &'static [&'static str] = &[
        "step",
        "tool_activity",
        "trail",
        "asset_progress",
        "preview",
        "message",
        "message_delta",
        "editor_action",
        "execution",
        "models",
        "usage",
        "done",
    ];
}

/// One line from the host: a typed event, or any other kind kept as raw JSON.
#[derive(Debug, Clone, PartialEq)]
pub enum Incoming {
    Known(HostEvent),
    /// A kind the host sends without a schema (connection, notice, progress, ...),
    /// or a known kind whose fields didn't match (kept rather than dropped).
    Other {
        kind: String,
        raw: Value,
    },
}

impl Incoming {
    pub fn from_value(value: Value) -> Self {
        let kind = value
            .get("kind")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        if HostEvent::KINDS.contains(&kind.as_str()) {
            // Deserialised from a reference: no copy of the value.
            if let Ok(event) = HostEvent::deserialize(&value) {
                return Incoming::Known(event);
            }
        }
        Incoming::Other { kind, raw: value }
    }

    pub fn kind(&self) -> &str {
        match self {
            Incoming::Known(event) => match event {
                HostEvent::Step(_) => "step",
                HostEvent::ToolActivity(_) => "tool_activity",
                HostEvent::Trail(_) => "trail",
                HostEvent::AssetProgress(_) => "asset_progress",
                HostEvent::Preview(_) => "preview",
                HostEvent::Message(_) => "message",
                HostEvent::MessageDelta(_) => "message_delta",
                HostEvent::EditorAction(_) => "editor_action",
                HostEvent::Execution(_) => "execution",
                HostEvent::Models(_) => "models",
                HostEvent::Usage(_) => "usage",
                HostEvent::Done(_) => "done",
            },
            Incoming::Other { kind, .. } => kind,
        }
    }

    /// The event as JSON, the same object the host sent.
    pub fn to_value(&self) -> Value {
        match self {
            Incoming::Known(event) => serde_json::to_value(event).unwrap_or(Value::Null),
            Incoming::Other { raw, .. } => raw.clone(),
        }
    }
}

/// A user request, in the shape chat_bridge.gd sends (not the host-internal
/// `bridge.protocol.Prompt`, which the host builds from it). `targets` are the
/// editor's target chips (dicts with an `id`).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UiPrompt {
    pub text: String,
    #[serde(default)]
    pub targets: Vec<Map<String, Value>>,
    #[serde(default)]
    pub selection: Selection,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub chat_id: String,
    #[serde(default)]
    pub editor_context: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub attachments: Vec<String>,
}

/// The UI -> host lines the app sends (the shapes chat_bridge.gd sends).
///
/// The host reads these as plain dicts, so optional fields are left out when
/// empty. Anything else goes as [`UiMessage::Raw`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum UiMessage {
    /// A user request.
    Prompt(UiPrompt),
    /// Accept or reject the change waiting for review.
    ///
    /// `decided_from` / `decided_via` name the paired device a relayed decision came
    /// from (its name, and `remote:<device id>`); left out for the user's own click.
    Decision {
        transaction_id: String,
        accept: bool,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        decided_from: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        decided_via: String,
    },
    /// Stop the current turn (`all`: this chat's tasks too).
    Cancel {
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        all: bool,
    },
    /// End the host; `keep_reviews` keeps changes waiting for review.
    Shutdown { keep_reviews: bool },
    /// The editor's answer to an `editor_action`.
    EditorResult {
        request_id: String,
        result: Map<String, Value>,
    },
    /// The editor's answer to an `editor_view` request.
    EditorViewResult {
        request_id: String,
        result: Map<String, Value>,
    },
    /// Refresh the agent's model list.
    ModelsRequest,
    /// What came of a paired device's `remote_action` (Joinery Remote, ADR 0093):
    /// `ref` is the action's, `text` what the device is told.
    RemoteAck {
        #[serde(rename = "ref")]
        reference: String,
        ok: bool,
        #[serde(default)]
        text: String,
    },
    /// "Stop it now" on a `handover` offer: the phone's request that still holds
    /// the project is stopped (joinery/remote/handoff.py).
    HandoverStop,
    /// Any other line, sent as is (it must carry its own `kind`).
    #[serde(untagged)]
    Raw(Value),
}
