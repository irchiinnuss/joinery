//! PreToolUse policy hook, shared by every supported agent (`joinery/hook.py`).
//!
//! A refusal lands one of three ways: **stop** (a Rule Zero violation halts the
//! turn, and only the user's approval of the stop's exact target releases it),
//! **deny** (not available here: that one call is refused, the turn goes on) and
//! **redirect** (refused like a deny, to point at a better way). Any internal error
//! exits 2: the gate fails closed.
//!
//! Includes the fix from the engine's cad2da68: renaming Joinery's tools for the
//! calling agent keeps the verdict's target, so a wired agent's stop names the
//! user's approval command.

use crate::catalog::{
    allowed_servers, blocked_operation, blocked_tools, generative_tools, load_catalog,
};
use crate::env::Env;
use crate::policy::{
    asset_names, command_violation, generative_names, load_denylist, normalise, url_violation,
    user_only_violation,
};
use crate::read_access::{call_target, not_a_read, read_only};
use crate::roles::{
    native_writer, read_only_command, role_violation, spec, unknown_reader, RoleCall, ShellPlace,
    CALL_TOOLS, PROPOSE_TODO, READ_TOOL, REPORT_PROBLEM, ROLE_ENV, TODO_STEP,
};
use crate::stage_access::{stage_violation, STAGE_ENV};
use crate::tool_names::callable_names;
use crate::verdict::{Severity, Verdict};
use crate::{approval, read_budget};
use joinery_protocol::agents::{self, AllowMode, StopMode};
use joinery_protocol::hook_io;
use joinery_protocol::py::{or, str_or, truthy};
use joinery_protocol::pyjson::dumps;
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const PROJECT_DIR_ENVS: [&str; 2] = ["CLAUDE_PROJECT_DIR", "CODEX_PROJECT_DIR"];
const SHELL_TOOLS: [&str; 4] = ["bash", "run_shell_command", "shell", "exec_command"];
const FETCH_TOOLS: [&str; 3] = ["webfetch", "web_fetch", "fetch"];
const INSPECTION_TOOLS: [&str; 7] = [
    "discover_tools",
    "tool_schema",
    "inspect_editor",
    "view_editor",
    "inspect_game",
    "search_project",
    // Reporting a broken task or environment changes nothing in the project.
    REPORT_PROBLEM,
];
/// The registry tools that act on the whole turn: its one submit and its to-do.
const TURN_TOOLS: [&str; 3] = ["submit_for_review", PROPOSE_TODO, TODO_STEP];
const HELPER_HANDS_BACK: &str = "A helper hands its part back to the agent that started it, \
which submits the whole change and keeps its to-do. Report what you did and end.";

/// How a redirect's refusal starts.
pub const REDIRECTED: &str = "Redirected by Joinery";
const FETCH_NEVER: &str = "Joinery never fetches assets from the internet, and this stop has no \
approval: make it with a tool in this project, or ask the user to supply \
the file as their own import.";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Mcp,
    Bash,
    Fetch,
    Other,
}

/// One tool call, canonicalised across agents.
#[derive(Clone, Debug)]
pub struct Event {
    pub kind: Kind,
    pub server: String,
    pub tool: String,
    pub command: String,
    pub url: String,
    pub project_dir: PathBuf,
    pub arguments: Map<String, Value>,
}

fn get<'a>(raw: &'a Map<String, Value>, key: &str) -> Option<&'a Value> {
    raw.get(key)
}

fn split_mcp(tool_name: &str, explicit: &str) -> (String, String) {
    if !explicit.is_empty() {
        let mut prefixes = vec![format!("mcp__{explicit}__"), format!("mcp_{explicit}_")];
        if explicit.replace('_', "-") == "joinery-registry" {
            prefixes.push(format!("{explicit}_"));
        }
        let tool = prefixes
            .iter()
            .find_map(|p| tool_name.strip_prefix(p.as_str()))
            .unwrap_or(tool_name);
        return (explicit.to_string(), tool.to_string());
    }
    let partition = |rest: &str, sep: &str| match rest.split_once(sep) {
        Some((a, b)) => (a.to_string(), b.to_string()),
        None => (rest.to_string(), String::new()),
    };
    if let Some(rest) = tool_name.strip_prefix("mcp__") {
        return partition(rest, "__");
    }
    if let Some(rest) = tool_name.strip_prefix("mcp_") {
        return partition(rest, "_");
    }
    (String::new(), tool_name.to_string())
}

fn explicit_server(value: Option<&Value>) -> String {
    let value = match value {
        Some(Value::Object(map)) => map.get("name"),
        other => other,
    };
    match value {
        Some(Value::String(s)) => s.clone(),
        _ => String::new(),
    }
}

fn git_toplevel(start: &Path) -> Option<PathBuf> {
    // Never the caller's stdin: in the Windows chat host that is the editor's pipe.
    let mut child = Command::new("git")
        .arg("-C")
        .arg(start)
        .args(["rev-parse", "--show-toplevel"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let mut out = String::new();
                if let Some(mut pipe) = child.stdout.take() {
                    use std::io::Read;
                    let _ = pipe.read_to_string(&mut out);
                }
                if !status.success() {
                    return None;
                }
                let root = crate::pyre::strip(&out);
                return (!root.is_empty()).then(|| PathBuf::from(root));
            }
            Ok(None) if started.elapsed() > Duration::from_secs(5) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
            Ok(None) => std::thread::sleep(Duration::from_micros(250)),
            Err(_) => return None,
        }
    }
}

fn resolve_project_dir(cwd: &str, env: &dyn Env) -> Result<PathBuf, String> {
    for name in PROJECT_DIR_ENVS {
        if let Some(value) = env.get(name).filter(|v| !v.is_empty()) {
            return Ok(joinery_protocol::paths::py_path(&value));
        }
    }
    let start = if cwd.is_empty() {
        std::env::current_dir().map_err(|e| e.to_string())?
    } else {
        joinery_protocol::paths::py_path(cwd)
    };
    if let Some(root) = git_toplevel(&start) {
        return Ok(root);
    }
    if cwd.is_empty() {
        Ok(crate::root::root()?.to_path_buf())
    } else {
        Ok(start)
    }
}

fn values_of(raw: &Map<String, Value>) -> Value {
    match or(&[get(raw, "tool_input"), get(raw, "args")]) {
        Some(v) if truthy(v) => v.clone(),
        _ => Value::Object(Map::new()),
    }
}

/// `normalise_event(raw)`.
pub fn normalise_event(raw: &Map<String, Value>, env: &dyn Env) -> Result<Event, String> {
    let tool_name = str_or(&[get(raw, "tool_name"), get(raw, "tool")]);
    let tool_input = match values_of(raw) {
        Value::Object(map) => map,
        _ => Map::new(),
    };
    let explicit = explicit_server(or(&[get(raw, "server"), get(raw, "mcp_server")]));
    let cwd = str_or(&[
        get(raw, "cwd"),
        get(raw, "project_dir"),
        get(raw, "directory"),
    ]);
    let project_dir = resolve_project_dir(&cwd, env)?;
    let event =
        |kind, server: String, tool: String, command: String, url: String, arguments| Event {
            kind,
            server,
            tool,
            command,
            url,
            project_dir: project_dir.clone(),
            arguments,
        };
    let lowered = tool_name.to_lowercase();
    if tool_name.starts_with("mcp__") || tool_name.starts_with("mcp_") || !explicit.is_empty() {
        let (server, tool) = split_mcp(&tool_name, &explicit);
        return Ok(event(
            Kind::Mcp,
            server,
            tool,
            String::new(),
            String::new(),
            tool_input,
        ));
    }
    if SHELL_TOOLS.contains(&lowered.as_str()) {
        let command = str_or(&[tool_input.get("command"), tool_input.get("cmd")]);
        return Ok(event(
            Kind::Bash,
            String::new(),
            String::new(),
            command,
            String::new(),
            Map::new(),
        ));
    }
    if FETCH_TOOLS.contains(&lowered.as_str()) {
        // Antigravity CLI's `Url`; Gemini CLI's web_fetch takes it inside a `prompt`.
        let url = str_or(&[
            tool_input.get("url"),
            tool_input.get("Url"),
            tool_input.get("prompt"),
        ]);
        return Ok(event(
            Kind::Fetch,
            String::new(),
            String::new(),
            String::new(),
            url,
            Map::new(),
        ));
    }
    Ok(event(
        Kind::Other,
        String::new(),
        String::new(),
        String::new(),
        String::new(),
        Map::new(),
    ))
}

/// `mcp_violation(server, tool, project_dir, arguments)`.
pub fn mcp_violation(
    server: &str,
    tool: &str,
    project_dir: &Path,
    arguments: &Map<String, Value>,
) -> Result<Option<Verdict>, String> {
    if server.is_empty() {
        return Ok(Some(Verdict::deny(
            "MCP call with no resolvable server name",
        )));
    }
    let catalog = load_catalog()?;
    let enabled = allowed_servers(&catalog, &project_dir.join("joinery.toml"))?;
    let mut server = server.to_string();
    if !enabled.contains(&server) {
        let aliases: Vec<&String> = enabled
            .iter()
            .filter(|n| n.replace('-', "_") == server)
            .collect();
        if aliases.len() == 1 {
            server = aliases[0].clone();
        }
    }
    if !enabled.contains(&server) {
        let denylist = load_denylist()?;
        let name = normalise(&server);
        if generative_names(&denylist).contains(&name) {
            if asset_names(&denylist).contains(&name) {
                return Ok(Some(Verdict::new(
                    Severity::Stop,
                    format!("{server} is an asset site: assets are never fetched"),
                )));
            }
            return Ok(Some(Verdict::stop(
                format!("{server} is a generative asset service"),
                server.clone(),
            )));
        }
        return Ok(Some(Verdict::deny(format!(
            "MCP server {} is not enabled for this project",
            joinery_protocol::py::str_repr(&server)
        ))));
    }
    if generative_tools(&catalog, &server)
        .iter()
        .any(|t| t == tool)
    {
        return Ok(Some(Verdict::stop(
            format!("{tool} on {server} runs a generative model (Rule Zero)"),
            format!("{server}/{tool}"),
        )));
    }
    if blocked_tools(&catalog, &server).iter().any(|t| t == tool) {
        return Ok(Some(Verdict::deny(format!(
            "{tool} is blocked on the preferred {server} MCP"
        ))));
    }
    let operation = blocked_operation(&catalog, &server, tool, arguments);
    if !operation.is_empty() {
        return Ok(Some(Verdict::deny(format!(
            "{tool} {operation} is blocked on the preferred {server} MCP"
        ))));
    }
    Ok(None)
}

/// `rule_zero(event)`: the call's own verdict, whatever the role.
pub fn rule_zero(event: &Event) -> Result<Option<Verdict>, String> {
    match event.kind {
        Kind::Mcp => mcp_violation(
            &event.server,
            &event.tool,
            &event.project_dir,
            &event.arguments,
        ),
        Kind::Bash => {
            let denylist = load_denylist()?;
            match command_violation(&event.command, &denylist)? {
                Some(v) => Ok(Some(v)),
                None => user_only_violation(&event.command),
            }
        }
        Kind::Fetch => url_violation(&event.url, &load_denylist()?),
        Kind::Other => Ok(None),
    }
}

/// `shell_place(event, raw)`.
pub fn shell_place(event: &Event, raw: &Map<String, Value>) -> ShellPlace {
    let values = values_of(raw);
    let mut folder = match &values {
        Value::Object(map) => str_or(&[map.get("workdir"), map.get("directory")]),
        _ => String::new(),
    };
    if folder.is_empty() {
        folder = str_or(&[get(raw, "cwd"), get(raw, "directory")]);
    }
    let mut cwd = if folder.is_empty() {
        event.project_dir.clone()
    } else {
        joinery_protocol::paths::py_path(&folder)
    };
    if !cwd.is_absolute() {
        cwd = event.project_dir.join(cwd);
    }
    ShellPlace {
        cwd,
        project: event.project_dir.clone(),
    }
}

fn native_name(raw: &Map<String, Value>) -> String {
    str_or(&[get(raw, "tool_name"), get(raw, "tool")])
}

fn staged_folders(
    event: &Event,
    raw: &Map<String, Value>,
    role: &str,
    env: &dyn Env,
) -> Option<Verdict> {
    let allowed = env.get(STAGE_ENV)?;
    if !matches!(event.kind, Kind::Bash | Kind::Other) {
        return None;
    }
    let values = values_of(raw);
    let read_only = match spec(role) {
        Ok(s) => s.read_only || env.get("JOINERY_INSPECTION_ONLY").as_deref() == Some("1"),
        Err(_) => true,
    };
    let why = if event.kind == Kind::Bash {
        unknown_reader(&event.command, Some(&shell_place(event, raw)), env)
    } else {
        String::new()
    };
    let writes = if event.kind == Kind::Bash {
        !why.is_empty()
    } else {
        native_writer(&native_name(raw))
    };
    stage_violation(&allowed, &values, read_only, writes, &why)
}

fn read_size_violation(event: &Event, raw: &Map<String, Value>, env: &dyn Env) -> Option<Verdict> {
    if !read_budget::judged(env) {
        return None;
    }
    match event.kind {
        Kind::Bash => {
            let place = shell_place(event, raw);
            read_budget::shell_read(&event.command, &place.cwd, &event.project_dir, env)
        }
        Kind::Other => {
            let Value::Object(values) = values_of(raw) else {
                return None;
            };
            let cwd = str_or(&[get(raw, "cwd")]);
            let cwd = if cwd.is_empty() {
                event.project_dir.clone()
            } else {
                joinery_protocol::paths::py_path(&cwd)
            };
            read_budget::native_read(&native_name(raw), &values, &cwd, &event.project_dir, env)
        }
        _ => None,
    }
}

fn arg_str(arguments: &Map<String, Value>, key: &str) -> String {
    match arguments.get(key) {
        None => String::new(),
        some => joinery_protocol::py::str_of(some),
    }
}

fn is_registry(event: &Event) -> bool {
    event.kind == Kind::Mcp && event.server.replace('_', "-") == "joinery-registry"
}

fn read_tool_violation(event: &Event, env: &dyn Env) -> Option<Verdict> {
    if !is_registry(event) || event.tool != READ_TOOL {
        return None;
    }
    let server = arg_str(&event.arguments, "server");
    let tool = arg_str(&event.arguments, "tool");
    if read_only(&server, &tool) {
        return None;
    }
    let inspecting = env.get("JOINERY_INSPECTION_ONLY").as_deref() == Some("1");
    let severity = if inspecting {
        Severity::Deny
    } else {
        Severity::Redirect
    };
    Some(Verdict::new(severity, not_a_read(&server, &tool)))
}

/// `helper_violation(event, raw)`: a helper (a subagent its agent started inside the
/// turn) calling a tool that acts on the whole turn. The gateway can't tell a
/// helper's call from its agent's; Claude Code names the subagent (`agent_id`).
fn helper_violation(event: &Event, raw: &Map<String, Value>) -> Option<Verdict> {
    let helper = raw.get("agent_id").is_some_and(truthy);
    if !is_registry(event) || !TURN_TOOLS.contains(&event.tool.as_str()) || !helper {
        return None;
    }
    Some(Verdict::redirect(HELPER_HANDS_BACK))
}

/// `canonical_call(raw, event)`: `None` when the payload stays as it is.
fn canonical_call(raw: &Map<String, Value>, event: &Event) -> Option<Map<String, Value>> {
    if !is_registry(event) || !CALL_TOOLS.contains(&event.tool.as_str()) {
        return None;
    }
    let key = if matches!(raw.get("tool_input"), Some(Value::Object(_))) {
        "tool_input"
    } else {
        "args"
    };
    let Some(Value::Object(values)) = raw.get(key) else {
        return None;
    };
    let mut out = raw.clone();
    out.insert(key.into(), Value::Object(call_target(values)));
    Some(out)
}

fn judged(
    original: &Map<String, Value>,
    event: Event,
    env: &dyn Env,
) -> Result<Option<Verdict>, String> {
    let mut event = event;
    let canonical = canonical_call(original, &event);
    let raw = canonical.as_ref().unwrap_or(original);
    if canonical.is_some() {
        if let Value::Object(values) = values_of(raw) {
            event.arguments = values;
        } else {
            event.arguments = Map::new();
        }
    }
    let role = env.get(ROLE_ENV).unwrap_or_default();
    let stop = rule_zero(&event)?;
    if stop.as_ref().is_some_and(|v| v.severity == Severity::Stop) {
        return Ok(stop);
    }
    if let Some(v) = staged_folders(&event, raw, &role, env) {
        return Ok(Some(v));
    }
    if let Some(v) = read_size_violation(&event, raw, env) {
        return Ok(Some(v));
    }
    if let Some(v) = read_tool_violation(&event, env) {
        return Ok(Some(v));
    }
    if let Some(v) = helper_violation(&event, raw) {
        return Ok(Some(v));
    }
    if !role.is_empty() {
        let values = match values_of(raw) {
            Value::Object(map) => map,
            _ => Map::new(),
        };
        let native = native_name(raw);
        let place = (event.kind == Kind::Bash).then(|| shell_place(&event, raw));
        let kind = match event.kind {
            Kind::Mcp => "mcp",
            Kind::Bash => "bash",
            Kind::Fetch => "fetch",
            Kind::Other => "other",
        };
        let refused = role_violation(
            &role,
            RoleCall {
                kind,
                server: &event.server,
                tool: &event.tool,
                command: &event.command,
                native: &native,
                arguments: &values,
                project: Some(&event.project_dir),
                place,
            },
            env,
        )?;
        return Ok(refused.or(stop));
    }
    if env.get("JOINERY_INSPECTION_ONLY").as_deref() == Some("1") {
        let values = values_of(raw);
        let mut allowed = event.kind == Kind::Other;
        if is_registry(&event) {
            allowed = INSPECTION_TOOLS.contains(&event.tool.as_str());
            if CALL_TOOLS.contains(&event.tool.as_str()) {
                if let Value::Object(map) = &values {
                    allowed = read_only(&arg_str(map, "server"), &arg_str(map, "tool"));
                }
            }
        }
        if !allowed {
            let verdict = match event.kind {
                Kind::Mcp => mcp_violation(
                    &event.server,
                    &event.tool,
                    &event.project_dir,
                    &event.arguments,
                )?,
                Kind::Bash => command_violation(&event.command, &load_denylist()?)?,
                Kind::Fetch => url_violation(&event.url, &load_denylist()?)?,
                Kind::Other => None,
            };
            if verdict
                .as_ref()
                .is_some_and(|v| v.severity == Severity::Stop)
            {
                return Ok(verdict);
            }
            return Ok(Some(Verdict::deny(
                "This specialist is read-only. Use the main thread for changes.",
            )));
        }
    }
    Ok(stop)
}

fn as_payload(raw: &Value) -> Result<&Map<String, Value>, String> {
    raw.as_object()
        .ok_or_else(|| format!("'{}' object has no attribute 'get'", python_type(raw)))
}

fn python_type(value: &Value) -> &'static str {
    match value {
        Value::Null => "NoneType",
        Value::Bool(_) => "bool",
        Value::Number(n) if n.is_f64() => "float",
        Value::Number(_) => "int",
        Value::String(_) => "str",
        Value::Array(_) => "list",
        Value::Object(_) => "dict",
    }
}

/// `violation(raw)`: the verdict, unless the user's approval of a generative stop's
/// exact target releases it. Also returns the event it judged.
pub fn violation_with_event(
    raw: &Map<String, Value>,
    env: &dyn Env,
) -> Result<(Option<Verdict>, Event), String> {
    let event = normalise_event(raw, env)?;
    let verdict = judged(raw, event.clone(), env)?;
    if verdict
        .as_ref()
        .is_some_and(|v| v.severity == Severity::Stop)
        && approval::released(&event.project_dir, verdict.as_ref())?
    {
        return Ok((None, event));
    }
    Ok((verdict, event))
}

/// `violation(raw)`.
pub fn violation(raw: &Map<String, Value>, env: &dyn Env) -> Result<Option<Verdict>, String> {
    violation_with_event(raw, env).map(|(v, _)| v)
}

/// `shell_search(arguments, place)`: a shell input that only reads the project.
pub fn shell_search(
    arguments: &Value,
    place: Option<&ShellPlace>,
    env: &dyn Env,
) -> Result<bool, String> {
    let Value::Object(map) = arguments else {
        return Ok(false);
    };
    let command = match or(&[map.get("command"), map.get("cmd")]) {
        Some(Value::Array(parts)) if !parts.is_empty() => parts
            .iter()
            .map(|p| joinery_protocol::py::str_of(Some(p)))
            .collect::<Vec<_>>()
            .join(" "),
        Some(v) if truthy(v) => joinery_protocol::py::str_of(Some(v)),
        _ => String::new(),
    };
    if crate::pyre::strip(&command).is_empty() || !read_only_command(&command, place, env) {
        return Ok(false);
    }
    let denylist = load_denylist()?;
    Ok(command_violation(&command, &denylist)?.is_none()
        && user_only_violation(&command)?.is_none())
}

fn search_allowed(raw: &Map<String, Value>, event: &Event, env: &dyn Env) -> Result<bool, String> {
    if event.kind != Kind::Bash {
        return Ok(false);
    }
    shell_search(
        &json!({ "command": event.command }),
        Some(&shell_place(event, raw)),
        env,
    )
}

/// `registry_probe(agent_id, project)`: a harmless registry call in each agent's shape.
pub fn registry_probe(agent_id: &str, project: &Path) -> Value {
    let cwd = project.to_string_lossy().into_owned();
    match agent_id {
        "claude" => json!({
            "hook_event_name": "PreToolUse",
            "tool_name": "mcp__joinery-registry__discover_tools",
            "mcp_server": {"name": "joinery-registry", "source": "dynamic"},
            "tool_input": {},
            "cwd": cwd,
        }),
        "codex" => json!({
            "hook_event_name": "PreToolUse",
            "tool_name": "mcp__joinery_registry__discover_tools",
            "tool_input": {},
            "cwd": cwd,
        }),
        "gemini" => json!({
            "hook_event_name": "BeforeTool",
            "tool_name": "mcp_joinery-registry_discover_tools",
            "tool_input": {},
            "cwd": cwd,
        }),
        _ => json!({
            "tool": "joinery-registry_discover_tools",
            "server": "joinery-registry",
            "args": {},
            "directory": cwd,
        }),
    }
}

/// `self_check(agent_id, project)`: None when the registry passes, as it must.
pub fn self_check(
    agent_id: &str,
    project: &Path,
    env: &dyn Env,
) -> Result<Option<Verdict>, String> {
    let probe = registry_probe(agent_id, project);
    violation(as_payload(&probe)?, env)
}

/// What a stop tells the agent: the rule and the one way on.
pub fn rule_zero_note(target: &str) -> String {
    if target.is_empty() {
        return FETCH_NEVER.into();
    }
    format!(
        "Joinery is creation, not generation: assets are made by operating real \
tools, never generated. Tell the user what was attempted and why no \
tool here can do it, then ask them to approve this one call themselves: \
joinery approve generation {target} --by <name>. Agents never \
approve, and until the user does the call stays blocked; never retry \
around it."
    )
}

/// What the gate prints and returns.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Outcome {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

fn emit(verdict: &Verdict, stop_mode: StopMode, event_name: &str) -> Outcome {
    if verdict.severity == Severity::Stop && stop_mode == StopMode::Json {
        let message = format!(
            "Blocked by Joinery policy: {}. {}",
            verdict.reason,
            rule_zero_note(&verdict.target)
        );
        return Outcome {
            code: 0,
            stdout: dumps(&hook_io::stop_payload(&message, event_name)) + "\n",
            stderr: String::new(),
        };
    }
    if verdict.severity == Severity::Redirect {
        return Outcome {
            code: 2,
            stdout: String::new(),
            stderr: format!("{REDIRECTED}: {}\n", verdict.reason),
        };
    }
    let stop = verdict.severity == Severity::Stop;
    let prefix = if stop { "STOP, Rule Zero" } else { "Blocked" };
    let detail = if stop {
        format!(" {}", rule_zero_note(&verdict.target))
    } else {
        String::new()
    };
    Outcome {
        code: 2,
        stdout: String::new(),
        stderr: format!("{prefix} by Joinery policy: {}.{detail}\n", verdict.reason),
    }
}

fn gate(input: &str, agent_id: Option<&str>, env: &dyn Env) -> Result<Outcome, String> {
    let value: Value = serde_json::from_str(input).map_err(|e| e.to_string())?;
    let raw = as_payload(&value)?;
    let (verdict, event) = violation_with_event(raw, env)?;
    let Some(verdict) = verdict else {
        let mut stdout = String::new();
        if let Some(id) = agent_id {
            if search_allowed(raw, &event, env)? {
                let agent = agents::get(id).ok_or_else(|| format!("unknown agent: '{id}'"))?;
                if agent.allow_mode == AllowMode::Json {
                    let name = str_or(&[raw.get("hook_event_name")]);
                    let name = if name.is_empty() {
                        agent.pre_tool_event.to_string()
                    } else {
                        name
                    };
                    stdout = dumps(&hook_io::allow(&name)) + "\n";
                }
            }
        }
        return Ok(Outcome {
            code: 0,
            stdout,
            stderr: String::new(),
        });
    };
    if verdict.severity == Severity::Stop {
        if let Some(endpoint) = env.get("JOINERY_POLICY_ENDPOINT").filter(|v| !v.is_empty()) {
            let reason = format!(
                "STOP, Rule Zero by Joinery policy: {}. {}",
                verdict.reason,
                rule_zero_note(&verdict.target)
            );
            if let Err(crate::notify::NotifyError::Fatal(message)) =
                crate::notify::policy_stop(&joinery_protocol::paths::py_path(&endpoint), &reason)
            {
                return Err(message);
            }
        }
    }
    let mut stop_mode = StopMode::Exit;
    let mut event_name = "PreToolUse".to_string();
    let mut said = verdict.clone();
    if let Some(id) = agent_id {
        let agent = agents::get(id).ok_or_else(|| format!("unknown agent: '{id}'"))?;
        stop_mode = agent.stop_mode;
        event_name = agent.pre_tool_event.to_string();
        // The refusal names Joinery's tools as this agent calls them; the verdict,
        // its target included, is unchanged.
        said = Verdict {
            severity: verdict.severity,
            reason: callable_names(&verdict.reason, id),
            target: verdict.target.clone(),
        };
    }
    let named = str_or(&[raw.get("hook_event_name")]);
    if !named.is_empty() {
        event_name = named;
    }
    Ok(emit(&said, stop_mode, &event_name))
}

/// `main(agent_id)`: run the gate on one payload. Any error refuses the call.
pub fn run(input: &str, agent_id: Option<&str>, env: &dyn Env) -> Outcome {
    match gate(input, agent_id, env) {
        Ok(outcome) => outcome,
        Err(message) => Outcome {
            code: 2,
            stdout: String::new(),
            stderr: format!("Joinery policy check failed: {message}\n"),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::env::MapEnv;

    fn project(enabled: &str) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("joinery.toml"),
            format!("[tools]\nenabled = [{enabled}]\n"),
        )
        .unwrap();
        dir
    }

    fn env_for(dir: &Path) -> MapEnv {
        MapEnv::default().with("CLAUDE_PROJECT_DIR", &dir.to_string_lossy())
    }

    fn hook(dir: &Path, payload: Value, agent: Option<&str>) -> Outcome {
        run(&payload.to_string(), agent, &env_for(dir))
    }

    #[test]
    fn the_allowlist_is_judged_per_call() {
        let dir = project("\"godot\"");
        let code = |tool: &str| {
            hook(
                dir.path(),
                json!({"tool_name": tool, "tool_input": {}}),
                None,
            )
            .code
        };
        assert_eq!(code("mcp__godot__scene_create"), 0);
        assert_eq!(code("mcp__joinery-verify__run_scene"), 0);
        assert_eq!(code("mcp__joinery_registry__discover_tools"), 0);
        assert_eq!(code("mcp__inkscape__inkscape_system"), 2);
        assert_eq!(code("mcp__plugin_x_y__z"), 2);
        assert_eq!(code("mcp__godot__game_http_request"), 2);
        assert_eq!(code("Read"), 0);
    }

    #[test]
    fn a_server_named_for_a_denied_service_stops_the_turn_and_names_its_target() {
        let dir = project("\"godot\"");
        let denylist = load_denylist().unwrap();
        let label = normalise(denylist.hosts[0].split('.').next().unwrap());
        let tool = format!("mcp__{label}__make");
        let out = hook(
            dir.path(),
            json!({"tool_name": tool, "tool_input": {}, "hook_event_name": "PreToolUse"}),
            Some("claude"),
        );
        assert_eq!(out.code, 0);
        let payload: Value = serde_json::from_str(&out.stdout).unwrap();
        assert_eq!(payload["continue"], json!(false));
        let reason = payload["stopReason"].as_str().unwrap();
        // The fixed behaviour: a wired agent's stop names the approval command.
        assert!(
            reason.contains(&format!("joinery approve generation {label} --by <name>")),
            "{reason}"
        );
        let exit = hook(
            dir.path(),
            json!({"tool_name": tool, "tool_input": {}}),
            Some("codex"),
        );
        assert_eq!(exit.code, 2);
        assert!(exit
            .stderr
            .starts_with("STOP, Rule Zero by Joinery policy:"));
    }

    #[test]
    fn an_asset_site_stop_has_no_way_on() {
        let dir = project("\"godot\"");
        let denylist = load_denylist().unwrap();
        for site in &denylist.assets {
            let out = hook(
                dir.path(),
                json!({"tool_name": "WebFetch", "tool_input": {"url": format!("https://{site}/x")}}),
                None,
            );
            assert_eq!(out.code, 2);
            assert!(out.stderr.contains("this stop has no approval"));
        }
    }

    #[test]
    fn malformed_input_and_missing_config_fail_closed() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(run("not json", None, &env_for(dir.path())).code, 2);
        assert_eq!(run("[]", None, &env_for(dir.path())).code, 2);
        // No joinery.toml: an MCP call can't be judged, so it is refused.
        assert_eq!(
            hook(dir.path(), json!({"tool_name": "mcp__godot__x"}), None).code,
            2
        );
    }

    #[test]
    fn every_agents_registry_probe_passes() {
        let dir = project("\"godot\"");
        for agent in agents::AGENTS.iter() {
            let env = MapEnv::default();
            assert_eq!(
                self_check(agent.id, dir.path(), &env).unwrap(),
                None,
                "{}",
                agent.id
            );
        }
    }

    #[test]
    fn a_read_only_search_is_let_through_for_claude() {
        let dir = project("\"godot\"");
        let out = hook(
            dir.path(),
            json!({"tool_name": "Bash", "tool_input": {"command": "ls"}, "hook_event_name": "PreToolUse"}),
            Some("claude"),
        );
        assert_eq!(out.code, 0);
        assert!(out.stdout.contains("\"permissionDecision\": \"allow\""));
        let out = hook(
            dir.path(),
            json!({"tool_name": "Bash", "tool_input": {"command": "rm x"}}),
            Some("claude"),
        );
        assert_eq!((out.code, out.stdout.as_str()), (0, ""));
    }

    #[test]
    fn a_reviewer_may_not_write() {
        let dir = project("\"godot\"");
        let env = env_for(dir.path()).with(ROLE_ENV, "reviewer");
        let out = run(
            &json!({"tool_name": "Write", "tool_input": {"file_path": "x"}}).to_string(),
            None,
            &env,
        );
        assert_eq!(out.code, 2);
        assert!(out.stderr.contains("The reviewer only reads"));
    }

    #[test]
    fn a_helper_hands_its_part_back_rather_than_submitting() {
        let dir = project("\"godot\"");
        let call = |tool: &str, helper: bool| {
            let mut payload = json!({"tool_name": tool, "tool_input": {}});
            if helper {
                payload["agent_id"] = json!("a1f2");
                payload["agent_type"] = json!("general-purpose");
            }
            hook(dir.path(), payload, Some("claude"))
        };
        for tool in ["submit_for_review", "propose_todo", "todo_step"] {
            let name = format!("mcp__joinery-registry__{tool}");
            let out = call(&name, true);
            assert_eq!(out.code, 2, "{tool}");
            assert!(
                out.stderr.contains("A helper hands its part back"),
                "{tool}"
            );
            assert_eq!(call(&name, false).code, 0, "{tool}");
        }
        // The helper's own work is judged as before.
        assert_eq!(call("mcp__joinery-registry__discover_tools", true).code, 0);
    }

    #[test]
    fn an_inspection_specialist_may_report_a_problem() {
        let dir = project("\"godot\"");
        let env = env_for(dir.path()).with("JOINERY_INSPECTION_ONLY", "1");
        let call = |tool: &str| {
            let payload = json!({"tool_name": tool, "tool_input": {"what": "x"}});
            run(&payload.to_string(), Some("claude"), &env).code
        };
        assert_eq!(call("mcp__joinery-registry__report_problem"), 0);
        assert_eq!(call("mcp__joinery-registry__submit_for_review"), 2);
    }
}
