//! Joinery's own tools by the name each agent calls them (`joinery/tool_names.py`).

use crate::roles::REGISTRY_TOOLS;
use joinery_protocol::agents::{get, McpNaming};
use std::sync::OnceLock;

pub const REGISTRY: &str = "joinery-registry";

/// `registry_prefix(agent_id)`.
pub fn registry_prefix(agent_id: &str) -> String {
    match get(agent_id).map(|a| a.mcp_naming) {
        None => String::new(),
        Some(McpNaming::Dunder) => {
            let server = if agent_id == "codex" {
                REGISTRY.replace('-', "_")
            } else {
                REGISTRY.into()
            };
            format!("mcp__{server}__")
        }
        Some(McpNaming::Single) => format!("mcp_{REGISTRY}_"),
        Some(McpNaming::Fields) => format!("{REGISTRY}_"),
    }
}

fn named() -> &'static fancy_regex::Regex {
    static RE: OnceLock<fancy_regex::Regex> = OnceLock::new();
    RE.get_or_init(|| {
        let mut names: Vec<&str> = REGISTRY_TOOLS
            .iter()
            .copied()
            .filter(|t| t.contains('_'))
            .collect();
        // sorted(key=len, reverse=True) is stable: equal lengths keep table order.
        names.sort_by_key(|n| std::cmp::Reverse(n.len()));
        let alternatives: Vec<String> = names
            .iter()
            .map(|n| fancy_regex::escape(n).into_owned())
            .collect();
        let pattern = format!(r"(?<![\w./:-])({})(?![\w-]|\.\w)", alternatives.join("|"));
        fancy_regex::Regex::new(&pattern).expect("valid pattern")
    })
}

/// `callable_names(text, agent_id)`.
pub fn callable_names(text: &str, agent_id: &str) -> String {
    let prefix = registry_prefix(agent_id);
    if prefix.is_empty() || text.is_empty() {
        return text.to_string();
    }
    named()
        .replace_all(text, |caps: &fancy_regex::Captures| {
            format!("{prefix}{}", &caps[1])
        })
        .into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_each_agent_its_own_way() {
        assert_eq!(
            callable_names("call todo_step now", "claude"),
            "call mcp__joinery-registry__todo_step now"
        );
        assert_eq!(
            callable_names("call todo_step now", "codex"),
            "call mcp__joinery_registry__todo_step now"
        );
        assert_eq!(
            callable_names("res://a/call_tool.gd", "claude"),
            "res://a/call_tool.gd"
        );
        assert_eq!(callable_names("playtest", "gemini"), "playtest");
        assert_eq!(
            callable_names("tidy_check.", "opencode"),
            "joinery-registry_tidy_check."
        );
    }
}
