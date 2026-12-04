//! Preferred tools, per-project custom tools, and which MCP servers may run
//! (`joinery/catalog.py`). The pydantic models' strictness is kept: unknown keys,
//! missing fields, bad literals and the admission bar all fail to load, which
//! makes the hook refuse the call (fail-closed), as in Python.

use serde::Deserialize;
use std::collections::{BTreeSet, HashSet};
use std::path::{Path, PathBuf};

const MIN_STARS: i64 = 50;
const MAX_DAYS_SINCE_PUSH: i64 = 180;
const KNOWN_LICENCES: &[&str] = &[
    "Apache-2.0",
    "BSD-2-Clause",
    "BSD-3-Clause",
    "CC0-1.0",
    "GPL-3.0",
    "MIT",
    "MPL-2.0",
];
/// `REMOVED_TOOLS`' ids: skipped when a project still enables one.
pub const REMOVED_TOOLS: &[&str] = &["aseprite", "reaper", "musescore"];

#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum Tier {
    Official,
    Community,
    FirstParty,
}

#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq, Default)]
#[serde(rename_all = "kebab-case")]
pub enum Telemetry {
    #[default]
    None,
    OptOut,
    Always,
}

#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Domain {
    #[serde(rename = "engine")]
    Engine,
    #[serde(rename = "3d")]
    ThreeD,
    #[serde(rename = "materials")]
    Materials,
    #[serde(rename = "2d")]
    TwoD,
    #[serde(rename = "audio")]
    Audio,
}

#[derive(Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum Status {
    Available,
    NeedsMcp,
    FirstPartyPlanned,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct McpSource {
    pub server: String,
    pub repo: String,
    #[serde(rename = "ref")]
    pub reference: String,
    pub tier: Tier,
    #[serde(default)]
    pub telemetry: Telemetry,
    #[serde(default)]
    pub generative: bool,
    pub stars: i64,
    pub last_push: toml::value::Datetime,
    pub licence: String,
    #[serde(default)]
    pub blocked_tools: Vec<String>,
    #[serde(default)]
    pub generative_tools: Vec<String>,
    #[serde(default)]
    pub blocked_operations: Vec<String>,
    #[serde(default)]
    pub notes: String,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct Tool {
    pub id: String,
    pub name: String,
    pub domain: Domain,
    #[serde(default)]
    pub also_domains: Vec<Domain>,
    pub status: Status,
    #[serde(default)]
    pub required: bool,
    #[serde(default)]
    pub paid: bool,
    #[serde(default)]
    pub mcp: Option<McpSource>,
    #[serde(default)]
    pub builtin_server: String,
    #[serde(default)]
    pub candidates: Vec<String>,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct Rejected {
    pub repo: String,
    pub reason: String,
    #[serde(default)]
    pub tool: String,
    #[serde(default)]
    pub summary: String,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct Catalog {
    pub vetted_on: toml::value::Datetime,
    pub builtin_servers: Vec<String>,
    pub tool: Vec<Tool>,
    #[serde(default)]
    pub rejected: Vec<Rejected>,
}

fn days(date: &toml::value::Datetime, what: &str) -> Result<i64, String> {
    match (&date.date, &date.time, &date.offset) {
        (Some(d), None, None) => {
            // Days from civil (Howard Hinnant).
            let (y, m, dd) = (i64::from(d.year), i64::from(d.month), i64::from(d.day));
            let y = if m <= 2 { y - 1 } else { y };
            let era = if y >= 0 { y } else { y - 399 } / 400;
            let yoe = y - era * 400;
            let mp = (m + 9) % 12;
            let doy = (153 * mp + 2) / 5 + dd - 1;
            let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
            Ok(era * 146_097 + doe - 719_468)
        }
        _ => Err(format!("{what}: expected a date")),
    }
}

fn repo_key(url: &str) -> String {
    let lower = url.to_lowercase();
    lower
        .strip_suffix(".git")
        .unwrap_or(&lower)
        .trim_end_matches('/')
        .to_string()
}

fn name_like(value: &str, rest: impl Fn(char) -> bool) -> bool {
    let mut chars = value.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphanumeric()) && chars.all(rest)
}

impl McpSource {
    fn validate(&self) -> Result<(), String> {
        let sha = self.reference.len() == 40
            && self
                .reference
                .chars()
                .all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c));
        if !sha {
            return Err(format!("{}: ref must be a full commit SHA", self.server));
        }
        let part = |s: &str| {
            !s.is_empty()
                && s.chars()
                    .all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c))
        };
        for entry in &self.blocked_operations {
            let ok = entry
                .split_once(':')
                .is_some_and(|(a, b)| part(a) && part(b));
            if !ok {
                return Err(format!(
                    "{}: blocked operation {entry:?} must be tool:operation",
                    self.server
                ));
            }
        }
        days(&self.last_push, "last_push")?;
        Ok(())
    }
}

impl Tool {
    fn validate(&self) -> Result<(), String> {
        if let Some(mcp) = &self.mcp {
            mcp.validate()?;
        }
        if self.status == Status::Available && self.mcp.is_none() && self.builtin_server.is_empty()
        {
            return Err(format!("{}: an available tool needs an MCP", self.id));
        }
        if self.status != Status::Available && self.mcp.is_some() {
            return Err(format!(
                "{}: only an available tool may name an MCP",
                self.id
            ));
        }
        if self.required && self.status != Status::Available {
            return Err(format!("{}: a required tool must be available", self.id));
        }
        Ok(())
    }
}

impl Catalog {
    fn validate(&self) -> Result<(), String> {
        for tool in &self.tool {
            tool.validate()?;
        }
        let vetted = days(&self.vetted_on, "vetted_on")?;
        let mut ids = HashSet::new();
        if !self.tool.iter().all(|t| ids.insert(t.id.as_str())) {
            return Err("duplicate tool id".into());
        }
        let banned: Vec<(String, &str)> = self
            .rejected
            .iter()
            .map(|r| (repo_key(&r.repo), r.reason.as_str()))
            .collect();
        for tool in &self.tool {
            if !tool.builtin_server.is_empty()
                && !self.builtin_servers.contains(&tool.builtin_server)
            {
                return Err(format!(
                    "{}: first-party server is not in the builtin allowlist",
                    tool.id
                ));
            }
            let Some(mcp) = &tool.mcp else { continue };
            let key = repo_key(&mcp.repo);
            // A dict keeps the last reason for a repeated repo.
            if let Some((_, reason)) = banned.iter().rev().find(|(k, _)| *k == key) {
                return Err(format!("{}: rejected MCP: {reason}", tool.id));
            }
            if mcp.telemetry != Telemetry::None {
                return Err(format!(
                    "{}: a preferred MCP must send no telemetry",
                    tool.id
                ));
            }
            if mcp.generative {
                return Err(format!(
                    "{}: a preferred MCP must not be generative",
                    tool.id
                ));
            }
            if mcp.tier == Tier::Community {
                if mcp.stars < MIN_STARS {
                    return Err(format!(
                        "{}: {} stars is under {MIN_STARS}",
                        tool.id, mcp.stars
                    ));
                }
                let age = vetted - days(&mcp.last_push, "last_push")?;
                if age > MAX_DAYS_SINCE_PUSH {
                    return Err(format!("{}: last push {age} days before vetting", tool.id));
                }
                if !KNOWN_LICENCES.contains(&mcp.licence.as_str()) {
                    return Err(format!(
                        "{}: licence {:?} not accepted",
                        tool.id, mcp.licence
                    ));
                }
            }
        }
        Ok(())
    }

    pub fn get(&self, tool_id: &str) -> Result<&Tool, String> {
        self.tool
            .iter()
            .find(|t| t.id == tool_id)
            .ok_or_else(|| joinery_protocol::py::str_repr(tool_id))
    }
}

/// `CATALOG_PATH`.
pub fn catalog_path() -> Result<PathBuf, String> {
    Ok(crate::root::root()?
        .join("policy")
        .join("preferred_tools.toml"))
}

fn read(path: &Path) -> Result<String, String> {
    std::fs::read_to_string(path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => joinery_protocol::fsio::not_found(path),
        _ => e.to_string(),
    })
}

/// `load_catalog(path)`.
pub fn load_catalog_from(path: &Path) -> Result<Catalog, String> {
    let catalog: Catalog = toml::from_str(&read(path)?).map_err(|e| e.to_string())?;
    catalog.validate()?;
    Ok(catalog)
}

/// `load_catalog()`.
pub fn load_catalog() -> Result<Catalog, String> {
    load_catalog_from(&catalog_path()?)
}

#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct CustomTool {
    pub id: String,
    pub name: String,
    pub domain: Domain,
    pub server: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
}

#[derive(Deserialize, Debug, Clone, Default)]
#[serde(deny_unknown_fields)]
pub struct ProjectTools {
    #[serde(default)]
    pub enabled: Vec<String>,
    #[serde(default)]
    pub custom: Vec<CustomTool>,
}

/// `load_project_tools(config)`.
pub fn load_project_tools(config: &Path) -> Result<ProjectTools, String> {
    let raw: toml::Table = read(config)?
        .parse()
        .map_err(|e: toml::de::Error| e.to_string())?;
    let tools: ProjectTools = match raw.get("tools") {
        None => ProjectTools::default(),
        Some(value) => value
            .clone()
            .try_into()
            .map_err(|e: toml::de::Error| e.to_string())?,
    };
    for custom in &tools.custom {
        for value in [&custom.id, &custom.server] {
            if !name_like(value, |c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
                return Err(format!(
                    "invalid name: {}",
                    joinery_protocol::py::str_repr(value)
                ));
            }
        }
    }
    Ok(tools)
}

fn check_custom(catalog: &Catalog, custom: &[CustomTool]) -> Result<(), String> {
    let mut taken_ids: HashSet<String> = catalog.tool.iter().map(|t| t.id.clone()).collect();
    let mut aliases: HashSet<String> = catalog
        .tool
        .iter()
        .filter_map(|t| t.mcp.as_ref().map(|m| m.server.clone()))
        .chain(catalog.builtin_servers.iter().cloned())
        .map(|s| s.replace('-', "_"))
        .collect();
    for tool in custom {
        if taken_ids.contains(&tool.id) || aliases.contains(&tool.server.replace('-', "_")) {
            return Err(format!(
                "custom tool {} clashes with a preferred tool",
                joinery_protocol::py::str_repr(&tool.id)
            ));
        }
        taken_ids.insert(tool.id.clone());
        aliases.insert(tool.server.replace('-', "_"));
    }
    Ok(())
}

/// `selection_ids`: preferred ids in use.
pub fn selection_ids(catalog: &Catalog, tools: &ProjectTools) -> Result<Vec<String>, String> {
    check_custom(catalog, &tools.custom)?;
    let enabled: BTreeSet<String> = tools
        .enabled
        .iter()
        .filter(|t| !REMOVED_TOOLS.contains(&t.as_str()))
        .cloned()
        .collect();
    for tool_id in &enabled {
        if catalog.get(tool_id)?.status != Status::Available {
            return Err(format!("{tool_id} has no vetted MCP yet"));
        }
    }
    let replaced: HashSet<Domain> = tools.custom.iter().map(|c| c.domain).collect();
    let mut ids = enabled;
    for tool in &catalog.tool {
        if tool.required && !replaced.contains(&tool.domain) {
            ids.insert(tool.id.clone());
        }
    }
    Ok(ids.into_iter().collect())
}

/// `allowed_servers(catalog, config)`.
pub fn allowed_servers(catalog: &Catalog, config: &Path) -> Result<BTreeSet<String>, String> {
    let tools = load_project_tools(config)?;
    let mut servers: BTreeSet<String> = catalog.builtin_servers.iter().cloned().collect();
    servers.extend(tools.custom.iter().map(|c| c.server.clone()));
    for tool_id in selection_ids(catalog, &tools)? {
        if let Some(mcp) = &catalog.get(&tool_id)?.mcp {
            servers.insert(mcp.server.clone());
        }
    }
    Ok(servers)
}

fn mcp_for<'a>(catalog: &'a Catalog, server: &str) -> Option<&'a McpSource> {
    catalog
        .tool
        .iter()
        .filter_map(|t| t.mcp.as_ref())
        .find(|m| m.server == server)
}

/// `blocked_tools(catalog, server)`.
pub fn blocked_tools<'a>(catalog: &'a Catalog, server: &str) -> &'a [String] {
    mcp_for(catalog, server)
        .map(|m| m.blocked_tools.as_slice())
        .unwrap_or(&[])
}

/// `generative_tools(catalog, server)`.
pub fn generative_tools<'a>(catalog: &'a Catalog, server: &str) -> &'a [String] {
    mcp_for(catalog, server)
        .map(|m| m.generative_tools.as_slice())
        .unwrap_or(&[])
}

/// `blocked_operation(catalog, server, tool, arguments)`: the operation, or "".
pub fn blocked_operation(
    catalog: &Catalog,
    server: &str,
    tool: &str,
    arguments: &serde_json::Map<String, serde_json::Value>,
) -> String {
    let Some(serde_json::Value::String(operation)) = arguments.get("operation") else {
        return String::new();
    };
    let wanted = format!("{tool}:{operation}");
    let hit = catalog
        .tool
        .iter()
        .filter_map(|t| t.mcp.as_ref())
        .any(|m| m.server == server && m.blocked_operations.contains(&wanted));
    if hit {
        operation.clone()
    } else {
        String::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_engine_catalog_loads_and_passes_its_bar() {
        let catalog = load_catalog().unwrap();
        assert!(catalog
            .builtin_servers
            .iter()
            .any(|s| s == "joinery-registry"));
        let config = crate::root::root().unwrap().join("joinery.toml");
        let servers = allowed_servers(&catalog, &config).unwrap();
        assert!(servers.contains("godot"));
    }

    #[test]
    fn unknown_keys_and_bad_refs_fail_closed() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.toml");
        let good = read(&catalog_path().unwrap()).unwrap();
        std::fs::write(&path, format!("{good}\nsurprise = 1\n")).unwrap();
        assert!(load_catalog_from(&path).is_err());
        let bad_ref = good.replacen("ref = \"", "ref = \"x", 1);
        std::fs::write(&path, bad_ref).unwrap();
        assert!(load_catalog_from(&path).is_err());
    }

    #[test]
    fn project_tools_are_strict() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("joinery.toml");
        std::fs::write(&path, "[tools]\nenabled = []\nother = 1\n").unwrap();
        assert!(load_project_tools(&path).is_err());
        std::fs::write(&path, "[tools]\nenabled = []\n[[tools.custom]]\nid = \"x\"\nname = \"X\"\ndomain = \"2d\"\nserver = \"x\"\ncommand = \"x\"\n").unwrap();
        let catalog = load_catalog().unwrap();
        assert!(allowed_servers(&catalog, &path).unwrap().contains("x"));
        assert!(load_project_tools(&dir.path().join("missing.toml")).is_err());
    }
}
