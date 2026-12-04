//! Which Joinery install a project is wired to.
//!
//! Every agent's hook config in a game project runs
//! `uv run --frozen --quiet --project <install> joinery hook --agent <id>`
//! (joinery/wiring.py). The chat host rewrites those files to point at the
//! install *it* runs from ("Joinery moved, so the project's policy hook now
//! points at this install"), so the app must run the host from the install the
//! project is already wired to — never from whatever tree the app was built in.
//!
//! The command is written three ways: a POSIX shell string (shlex-quoted) in the
//! JSON configs, a PowerShell `-EncodedCommand` payload in the same configs on
//! Windows, and a JSON argv array in opencode's plugin.

use std::path::{Path, PathBuf};

use joinery_protocol::agents::{get as get_agent, AGENTS};
use serde_json::Value;

/// The install `project` is wired to, as named by its agents' hook configs.
/// `preferred` (an agent id) is looked at first; then every other agent. Only
/// an existing directory counts; the engine repo's own portable config
/// (`${CLAUDE_PROJECT_DIR}`, or no `--project` at all) names no install.
pub fn wired_engine(project: &Path, preferred: Option<&str>) -> Option<PathBuf> {
    let mut order: Vec<&str> = preferred.and_then(get_agent).map(|a| a.id).into_iter().collect();
    order.extend(AGENTS.iter().map(|a| a.id).filter(|id| Some(*id) != preferred));
    order.into_iter().find_map(|id| {
        let agent = get_agent(id)?;
        let text = std::fs::read_to_string(project.join(agent.config_path)).ok()?;
        engine_in_config(&text)
            .map(PathBuf::from)
            .filter(|dir| dir.is_absolute() && dir.is_dir())
    })
}

/// The engine dir named in one hook config file's text, if any.
pub fn engine_in_config(text: &str) -> Option<String> {
    // opencode: `const argv = ["uv", "run", ..., "--project", "<dir>", "joinery", "hook", ...]`
    if let Some(start) = text.find("const argv = [") {
        let rest = &text[start + "const argv = ".len()..];
        if let Some(end) = rest.find(']') {
            if let Ok(argv) = serde_json::from_str::<Vec<String>>(&rest[..=end]) {
                if let Some(dir) = engine_in_argv(&argv) {
                    return Some(dir);
                }
            }
        }
    }
    let json: Value = serde_json::from_str(text).ok()?;
    let mut commands = Vec::new();
    collect_commands(&json, &mut commands);
    commands.iter().find_map(|command| {
        let argv = match encoded_payload(command) {
            Some(script) => powershell_argv(&script)?,
            None => shell_words(command)?,
        };
        engine_in_argv(&argv)
    })
}

/// Every `"command"` string under a `hooks` object, depth first.
fn collect_commands(value: &Value, out: &mut Vec<String>) {
    match value {
        Value::Object(map) => {
            for (key, inner) in map {
                match (key.as_str(), inner) {
                    ("command", Value::String(command)) => out.push(command.clone()),
                    _ => collect_commands(inner, out),
                }
            }
        }
        Value::Array(items) => items.iter().for_each(|item| collect_commands(item, out)),
        _ => {}
    }
}

/// `--project <dir>` when the argv goes on to run `joinery hook`.
fn engine_in_argv(argv: &[String]) -> Option<String> {
    let at = argv.iter().position(|a| a == "--project")?;
    let dir = argv.get(at + 1)?;
    let rest = &argv[at + 2..];
    let runs_hook = rest.windows(2).any(|w| w[0] == "joinery" && w[1] == "hook");
    let portable = dir.is_empty() || dir.contains("CLAUDE_PROJECT_DIR");
    (runs_hook && !portable).then(|| dir.clone())
}

/// POSIX shell word splitting for the shlex-quoted command Joinery writes:
/// single quotes, double quotes and backslash escapes. None for an unclosed quote.
fn shell_words(command: &str) -> Option<Vec<String>> {
    let mut words = Vec::new();
    let mut word = String::new();
    let mut in_word = false;
    let mut chars = command.chars();
    while let Some(c) = chars.next() {
        match c {
            '\'' => {
                in_word = true;
                loop {
                    match chars.next()? {
                        '\'' => break,
                        other => word.push(other),
                    }
                }
            }
            '"' => {
                in_word = true;
                loop {
                    match chars.next()? {
                        '"' => break,
                        '\\' => {
                            let next = chars.next()?;
                            if !matches!(next, '"' | '\\' | '$' | '`') {
                                word.push('\\');
                            }
                            word.push(next);
                        }
                        other => word.push(other),
                    }
                }
            }
            '\\' => {
                in_word = true;
                word.push(chars.next()?);
            }
            c if c.is_whitespace() => {
                if in_word {
                    words.push(std::mem::take(&mut word));
                    in_word = false;
                }
            }
            other => {
                in_word = true;
                word.push(other);
            }
        }
    }
    if in_word {
        words.push(word);
    }
    Some(words)
}

/// The script behind `-EncodedCommand <base64 of UTF-16LE>`, if the command has one.
fn encoded_payload(command: &str) -> Option<String> {
    let at = command.find("-EncodedCommand ")?;
    let payload: String = command[at + "-EncodedCommand ".len()..]
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '='))
        .collect();
    let bytes = base64_decode(&payload)?;
    if bytes.len() % 2 != 0 {
        return None;
    }
    let units: Vec<u16> = bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| u16::from_le_bytes(*pair))
        .collect();
    String::from_utf16(&units).ok()
}

/// The argv in Joinery's PowerShell launcher: `$info.FileName='uv';` then
/// `$info.Arguments=((@( 'run', '--frozen', ... ) | ...`, each a single-quoted
/// string with `''` for a quote.
fn powershell_argv(script: &str) -> Option<Vec<String>> {
    let start = script.find("@( ")? + 3;
    let end = start + script[start..].find(" ) |")?;
    let list = &script[start..end];
    let mut argv = Vec::new();
    let mut chars = list.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\'' => {
                let mut item = String::new();
                loop {
                    match chars.next()? {
                        '\'' if chars.peek() == Some(&'\'') => {
                            chars.next();
                            item.push('\'');
                        }
                        '\'' => break,
                        other => item.push(other),
                    }
                }
                argv.push(item);
            }
            '$' => {
                // $env:CLAUDE_PROJECT_DIR: the portable form.
                let name: String = std::iter::once('$')
                    .chain(std::iter::from_fn(|| chars.next_if(|c| *c != ',')))
                    .collect();
                argv.push(name.trim().to_owned());
            }
            _ => {}
        }
    }
    Some(argv)
}

fn base64_decode(text: &str) -> Option<Vec<u8>> {
    fn value(c: u8) -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        } as u32)
    }
    let clean = text.trim_end_matches('=').as_bytes();
    let mut out = Vec::with_capacity(clean.len() * 3 / 4);
    for chunk in clean.chunks(4) {
        let mut acc = 0u32;
        for (i, c) in chunk.iter().enumerate() {
            acc |= value(*c)? << (18 - 6 * i);
        }
        let bytes = acc.to_be_bytes();
        match chunk.len() {
            4 => out.extend_from_slice(&bytes[1..4]),
            3 => out.extend_from_slice(&bytes[1..3]),
            2 => out.push(bytes[1]),
            _ => return None,
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn claude_settings(command: &str) -> String {
        serde_json::json!({
            "env": {"DISABLE_TELEMETRY": "1"},
            "hooks": {"PreToolUse": [{"matcher": "mcp__.*|Bash|WebFetch",
                "hooks": [{"type": "command", "command": command, "timeout": 30}]}]}
        })
        .to_string()
    }

    #[test]
    fn posix_command_with_hostile_path() {
        // shlex.quote("/opt/my joinery's") as Python writes it.
        let text = claude_settings(
            r#"uv run --frozen --quiet --project '/opt/my joinery'"'"'s' joinery hook --agent claude"#,
        );
        assert_eq!(engine_in_config(&text).unwrap(), "/opt/my joinery's");
        let plain = claude_settings(
            "uv run --frozen --quiet --project /Users/me/joinery joinery hook --agent claude",
        );
        assert_eq!(engine_in_config(&plain).unwrap(), "/Users/me/joinery");
    }

    #[test]
    fn windows_encoded_command() {
        // Written by joinery.platform_support.hook_command (tests/fixtures).
        let text = include_str!("../tests/fixtures/windows_claude_settings.json");
        assert_eq!(engine_in_config(text).unwrap(), r"C:\Users\O'Neil\joinery dev");
    }

    #[test]
    fn opencode_plugin() {
        let text = "export const JoineryGate = async () => ({\n    const argv = [\"uv\", \"run\", \"--frozen\", \"--quiet\", \"--project\", \"/srv/joinery\", \"joinery\", \"hook\", \"--agent\", \"opencode\"]\n})\n";
        assert_eq!(engine_in_config(text).unwrap(), "/srv/joinery");
    }

    #[test]
    fn portable_and_foreign_configs_name_no_install() {
        let portable = claude_settings(
            r#"uv run --frozen --quiet --project "${CLAUDE_PROJECT_DIR}" joinery hook --agent claude"#,
        );
        assert!(engine_in_config(&portable).is_none());
        let none = claude_settings("uv run --frozen --quiet joinery hook --agent claude");
        assert!(engine_in_config(&none).is_none());
        let other = claude_settings("uv run --project /x some-other-tool");
        assert!(engine_in_config(&other).is_none());
        assert!(engine_in_config("not json").is_none());
    }

    #[test]
    fn wired_engine_reads_the_project_and_prefers_the_agent() {
        let project = tempfile::tempdir().unwrap();
        let install_a = tempfile::tempdir().unwrap();
        let install_b = tempfile::tempdir().unwrap();
        // No wiring: no install.
        assert!(wired_engine(project.path(), Some("claude")).is_none());

        std::fs::create_dir_all(project.path().join(".codex")).unwrap();
        std::fs::write(
            project.path().join(".codex/hooks.json"),
            claude_settings(&format!(
                "uv run --frozen --quiet --project {} joinery hook --agent codex",
                install_b.path().display()
            )),
        )
        .unwrap();
        assert_eq!(wired_engine(project.path(), Some("claude")).unwrap(), install_b.path());

        std::fs::create_dir_all(project.path().join(".claude")).unwrap();
        std::fs::write(
            project.path().join(".claude/settings.json"),
            claude_settings(&format!(
                "uv run --frozen --quiet --project {} joinery hook --agent claude",
                install_a.path().display()
            )),
        )
        .unwrap();
        assert_eq!(wired_engine(project.path(), Some("claude")).unwrap(), install_a.path());
        assert_eq!(wired_engine(project.path(), Some("codex")).unwrap(), install_b.path());

        // An install that no longer exists doesn't count.
        std::fs::write(
            project.path().join(".claude/settings.json"),
            claude_settings("uv run --frozen --quiet --project /no/such/joinery joinery hook --agent claude"),
        )
        .unwrap();
        assert_eq!(wired_engine(project.path(), Some("claude")).unwrap(), install_b.path());
    }

    #[test]
    fn base64_round_trip() {
        assert_eq!(base64_decode("aGk=").unwrap(), b"hi");
        assert_eq!(base64_decode("aGVsbG8").unwrap(), b"hello");
        assert!(base64_decode("a").is_none());
    }
}
