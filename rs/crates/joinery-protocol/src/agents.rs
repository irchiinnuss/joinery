//! The supported coding agents (`joinery/agents.py`): the facts the gate needs.

/// How an agent can be told to halt the whole turn from a pre-tool hook.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StopMode {
    Json,
    Exit,
}

/// How a judged read-only search is let through the agent's permission step.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AllowMode {
    Json,
    None,
}

/// How an agent spells an MCP tool call.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum McpNaming {
    Dunder,
    Single,
    Fields,
}

#[derive(Clone, Debug)]
pub struct Agent {
    pub id: &'static str,
    pub name: &'static str,
    pub config_path: &'static str,
    pub pre_tool_event: &'static str,
    pub mcp_naming: McpNaming,
    pub stop_mode: StopMode,
    pub allow_mode: AllowMode,
    pub shell_env: &'static [&'static str],
}

pub const AGENTS: [Agent; 4] = [
    Agent {
        id: "claude",
        name: "Claude Code",
        config_path: ".claude/settings.json",
        pre_tool_event: "PreToolUse",
        mcp_naming: McpNaming::Dunder,
        stop_mode: StopMode::Json,
        allow_mode: AllowMode::Json,
        shell_env: &["CLAUDECODE"],
    },
    Agent {
        id: "codex",
        name: "Codex CLI",
        config_path: ".codex/hooks.json",
        pre_tool_event: "PreToolUse",
        mcp_naming: McpNaming::Dunder,
        stop_mode: StopMode::Exit,
        allow_mode: AllowMode::None,
        shell_env: &[
            "CODEX_SANDBOX",
            "CODEX_SANDBOX_NETWORK_DISABLED",
            "CODEX_THREAD_ID",
        ],
    },
    Agent {
        id: "gemini",
        name: "Gemini CLI",
        config_path: ".gemini/settings.json",
        pre_tool_event: "BeforeTool",
        mcp_naming: McpNaming::Single,
        stop_mode: StopMode::Json,
        allow_mode: AllowMode::None,
        shell_env: &["GEMINI_CLI"],
    },
    Agent {
        id: "opencode",
        name: "opencode",
        config_path: ".opencode/plugin/joinery-gate.js",
        pre_tool_event: "tool.execute.before",
        mcp_naming: McpNaming::Fields,
        stop_mode: StopMode::Exit,
        allow_mode: AllowMode::None,
        shell_env: &["OPENCODE"],
    },
];

/// The agent with this id.
pub fn get(agent_id: &str) -> Option<&'static Agent> {
    AGENTS.iter().find(|a| a.id == agent_id)
}

/// Set by Joinery in every agent process it starts (`JOINERY_AGENT_ENV`).
pub const JOINERY_AGENT_ENV: [&str; 2] = ["JOINERY_AGENT_ROLE", "JOINERY_STAGE"];

/// The agent this process runs under ("claude", "joinery"), or "" for the user.
pub fn running_agent(env: &dyn Fn(&str) -> Option<String>) -> String {
    let set = |name: &str| env(name).is_some_and(|v| !v.is_empty());
    if JOINERY_AGENT_ENV.iter().any(|n| set(n)) {
        return "joinery".into();
    }
    for agent in &AGENTS {
        if agent.shell_env.iter().any(|n| set(n)) {
            return agent.id.into();
        }
    }
    String::new()
}
