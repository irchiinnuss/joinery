//! Audited read operations shared by the gateway and the policy hook
//! (`joinery/read_access.py`).

use serde_json::{Map, Value};

const GODOT_READS: &[&str] = &[
    "get_godot_version",
    "get_project_info",
    "list_project_files",
    "read_file",
    "read_scene",
    "read_project_settings",
    "get_uid",
    "validate_script",
    "validate_scripts",
];
const BLENDER_READS: &[&str] = &[
    "get_blendfile_summary_datablocks",
    "get_objects_summary",
    "get_blendfile_summary_missing_files",
    "get_blendfile_summary_linked_libraries",
    "get_blendfile_summary_paths",
    "get_python_api_docs",
    "search_api_docs",
    "search_manual_docs",
];
const FIRST_PARTY_READS: &[&str] = &[
    "document_capabilities",
    "inspect_document",
    "validate_project",
    "transaction_status",
    "kit_list",
    "audit_animations",
    "terrain_info",
];
const FIRST_PARTY_SERVERS: &[&str] = &[
    "joinery-blender-ops",
    "joinery-paint",
    "joinery-sound",
    "joinery-materialmaker",
    "joinery-verify",
];
pub const REGISTRY: &str = "joinery-registry";
pub const REGISTRY_READS: &[&str] = &[
    "art_direction",
    "game_brief",
    "game_setup",
    "list_assets",
    "preview_asset",
    "resolve_source",
    "kit_list",
    "tool_schema",
];

/// `read_only(server, tool)`.
pub fn read_only(server: &str, tool: &str) -> bool {
    (server == "godot" && GODOT_READS.contains(&tool))
        || (server == "blender" && BLENDER_READS.contains(&tool))
        || (server == REGISTRY && REGISTRY_READS.contains(&tool))
        || (server == "claude-collider" && tool == "cc_status")
        || (FIRST_PARTY_SERVERS.contains(&server) && FIRST_PARTY_READS.contains(&tool))
}

/// `not_a_read(server, tool)`.
pub fn not_a_read(server: &str, tool: &str) -> String {
    format!(
        "{server}.{tool} is not a read-only tool; read_tool only reaches reads \
(validate_script, read_file, inspect_document, ...). Call it with call_tool."
    )
}

fn str_or(values: &Map<String, Value>, keys: &[&str]) -> String {
    let found: Vec<Option<&Value>> = keys.iter().map(|k| values.get(*k)).collect();
    joinery_protocol::py::str_or(&found)
}

/// `call_target(values)`: call_tool and read_tool arguments in their one spelling.
pub fn call_target(values: &Map<String, Value>) -> Map<String, Value> {
    let mut out = values.clone();
    let tool = str_or(&out, &["tool", "name"]);
    if out.contains_key("name") && !out.get("tool").is_some_and(joinery_protocol::py::truthy) {
        out.shift_remove("name");
    }
    let mut server = str_or(&out, &["server"]);
    if tool == "tool_schema" && server != REGISTRY {
        let mut inner = out.get("arguments").cloned();
        if let Some(Value::String(text)) = &inner {
            inner = if crate::pyre::strip(text).is_empty() {
                Some(Value::Object(Map::new()))
            } else {
                serde_json::from_str(text).ok()
            };
        }
        if let Some(Value::Object(map)) = inner {
            if !server.is_empty() && !map.get("server").is_some_and(joinery_protocol::py::truthy) {
                let mut merged = map.clone();
                merged.insert("server".into(), Value::String(server.clone()));
                out.insert("arguments".into(), Value::Object(merged));
            }
        }
        server = REGISTRY.into();
    }
    if server.is_empty() && REGISTRY_READS.contains(&tool.as_str()) {
        server = REGISTRY.into();
    }
    if !tool.is_empty() {
        out.insert("tool".into(), Value::String(tool));
    }
    out.insert("server".into(), Value::String(server));
    out
}
