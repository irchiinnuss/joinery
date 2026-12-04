//! Whole-file reads of long files, refused for one call with the way to read less
//! (`joinery/read_budget.py`).

use crate::env::Env;
use crate::pyre::round_half_even;
use crate::shell_words::{pipelines, program_name};
use crate::stage_access::{stage_id, STAGE_ENV};
use crate::verdict::Verdict;
use joinery_protocol::paths::{expanduser, py_path, py_suffix, relative_posix, resolve};
use serde_json::{Map, Value};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

pub const MAX_LINES: u64 = 800;
pub const MAX_CHARS: u64 = 32_000;
const SCAN_BYTES: u64 = 4_000_000;
const ALL: u64 = 1 << 30;
const NOT_TEXT: &[&str] = &[
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".pdf", ".ipynb", ".glb", ".blend",
    ".kra", ".wav", ".ogg", ".mp3", ".exr",
];
const READ_TOOLS: &[&str] = &["read", "read_file"];
const PATH_KEYS: &[&str] = &["file_path", "absolute_path", "filePath", "path"];
const SEARCH_TOOLS: &[&str] = &["grep", "search_file_content", "glob"];
const WHOLE: &[&str] = &["cat", "nl", "tac", "less", "more", "bat"];
const ENDS: &[&str] = &["head", "tail"];
const NAMERS: &[&str] = &["sed", "grep", "rg", "wc"];

fn size(path: &Path) -> Option<(u64, u64)> {
    if NOT_TEXT.contains(&py_suffix(path).to_lowercase().as_str()) || !path.is_file() {
        return None;
    }
    let mut data = Vec::new();
    std::fs::File::open(path)
        .ok()?
        .take(SCAN_BYTES)
        .read_to_end(&mut data)
        .ok()?;
    if data[..data.len().min(8192)].contains(&0) {
        return None;
    }
    let newlines = data.iter().filter(|b| **b == b'\n').count() as u64;
    let lines = newlines + u64::from(!(data.is_empty() || data.ends_with(b"\n")));
    let chars = String::from_utf8_lossy(&data).chars().count() as u64;
    Some((lines, chars))
}

fn long(size: Option<(u64, u64)>) -> bool {
    size.is_some_and(|(l, c)| l > MAX_LINES || c > MAX_CHARS)
}

fn shown(path: &Path, project: &Path) -> String {
    relative_posix(&resolve(path), &resolve(project))
        .unwrap_or_else(|| joinery_protocol::paths::py_str(path))
}

fn recipe_id(path: &str) -> String {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        regex::Regex::new(r"(?:^|[/\\])recipes[/\\]([0-9a-f]{32})\.[A-Za-z0-9]+\n?\z").unwrap()
    });
    re.captures(path)
        .map(|c| c[1].to_string())
        .unwrap_or_default()
}

/// What the agent is told about a long file it tried to read whole.
pub fn refusal(shown: &str, size: (u64, u64)) -> String {
    let (lines, chars) = size;
    let mut message = format!(
        "{shown} has {lines} lines ({}k characters), too long to read whole. Find the lines \
with search_project, then read a range (at most {MAX_LINES} lines: offset and limit, or sed -n 'a,bp').",
        round_half_even(chars as f64 / 1000.0)
    );
    let recipe = recipe_id(shown);
    if !recipe.is_empty() {
        message.push_str(&format!(
            " For a recipe's operations, find_recipe(recipe='{recipe}') gives a short summary."
        ));
    }
    message
}

fn stage(project: &Path, env: &dyn Env) -> Option<PathBuf> {
    let allowed = stage_id(&env.get(STAGE_ENV).unwrap_or_default());
    (!allowed.is_empty()).then(|| {
        project
            .join(".joinery")
            .join("transactions")
            .join(allowed)
            .join("stage")
    })
}

fn as_posix(path: &Path) -> String {
    joinery_protocol::paths::py_str(path)
}

/// `missing_recipe(path, project)`.
pub fn missing_recipe(path: &Path, project: &Path, env: &dyn Env) -> Option<Verdict> {
    let recipe = recipe_id(&as_posix(path));
    if recipe.is_empty() || path.exists() {
        return None;
    }
    let mut found = Vec::new();
    let mut roots = vec![project.to_path_buf()];
    roots.extend(stage(project, env));
    for root in roots {
        for folder in ["recipes", "recipes/history"] {
            let dir = root.join(folder);
            let mut matches: Vec<PathBuf> = std::fs::read_dir(&dir)
                .into_iter()
                .flatten()
                .flatten()
                .filter(|e| {
                    e.file_name()
                        .to_string_lossy()
                        .starts_with(&format!("{recipe}."))
                })
                .map(|e| dir.join(e.file_name()))
                .collect();
            matches.sort();
            found.extend(matches.iter().map(|m| shown(m, project)));
        }
    }
    let at = shown(path, project);
    if found.is_empty() {
        return Some(Verdict::redirect(format!(
            "{at} doesn't exist, and no recipe file has that id here. find_recipe finds a recipe by what it made."
        )));
    }
    Some(Verdict::redirect(format!(
        "{at} doesn't exist. Recipe {recipe} is: {} (recipes/history/ holds superseded records). \
find_recipe(recipe='{recipe}') summarises it.",
        found.iter().take(4).cloned().collect::<Vec<_>>().join(", ")
    )))
}

fn judge(path: &Path, project: &Path, env: &dyn Env) -> Option<Verdict> {
    if let Some(missing) = missing_recipe(path, project, env) {
        return Some(missing);
    }
    let s = size(path);
    if long(s) {
        return Some(Verdict::redirect(refusal(&shown(path, project), s?)));
    }
    None
}

fn ranged(values: &Map<String, Value>) -> bool {
    match values.get("limit") {
        Some(Value::Number(n)) => {
            n.as_i64().is_some_and(|v| v > 0) || n.as_u64().is_some_and(|v| v > 0)
        }
        _ => false,
    }
}

fn joined(cwd: &Path, raw: &str) -> PathBuf {
    let path = py_path(raw);
    if path.is_absolute() {
        path
    } else {
        cwd.join(path)
    }
}

/// `native_read(native, values, cwd, project)`.
pub fn native_read(
    native: &str,
    values: &Map<String, Value>,
    cwd: &Path,
    project: &Path,
    env: &dyn Env,
) -> Option<Verdict> {
    let name = native.to_lowercase();
    if !READ_TOOLS.contains(&name.as_str()) && !SEARCH_TOOLS.contains(&name.as_str()) {
        return None;
    }
    let raw = PATH_KEYS
        .iter()
        .find_map(|k| values.get(*k).and_then(Value::as_str))
        .unwrap_or("");
    if raw.is_empty() {
        return None;
    }
    let path = joined(cwd, raw);
    if SEARCH_TOOLS.contains(&name.as_str()) || ranged(values) {
        return missing_recipe(&path, project, env);
    }
    judge(&path, project, env)
}

fn count(words: &[String]) -> (Option<u64>, Vec<String>) {
    let mut count = None;
    let mut files = Vec::new();
    let mut index = 1;
    let short = |w: &str| {
        let mut c = w.chars();
        c.next() == Some('-')
            && matches!(c.next(), Some('n') | Some('c'))
            && w.chars().count() > 2
            && !w.chars().skip(2).any(crate::pyre::is_space)
    };
    let dash_digits =
        |w: &str| w.len() > 1 && w.starts_with('-') && w[1..].chars().all(|c| c.is_ascii_digit());
    while index < words.len() {
        let word = &words[index];
        let mut value = String::new();
        if ["-n", "-c", "--lines", "--bytes"].contains(&word.as_str()) && index + 1 < words.len() {
            value = words[index + 1].clone();
            index += 1;
        } else if word.starts_with("--lines=") || word.starts_with("--bytes=") {
            value = word.split_once('=').map(|x| x.1).unwrap_or("").to_string();
        } else if short(word) {
            value = word.chars().skip(2).collect();
        } else if dash_digits(word) {
            value = word[1..].to_string();
        } else if word.starts_with('-') && word != "-" {
        } else {
            files.push(word.clone());
        }
        if !value.is_empty() {
            let number = value.trim_start_matches(['+', '-']);
            if !number.is_empty() && number.chars().all(|c| c.is_ascii_digit()) {
                let mut big = number.parse::<u64>().unwrap_or(u64::MAX);
                if value.starts_with(['+', '-']) && value.len() > number.len() {
                    big = ALL;
                } else if word.contains('c') || word.contains("bytes") {
                    big /= 40;
                }
                count = Some(big);
            }
        }
        index += 1;
    }
    (count, files)
}

/// `shell_read(command, cwd, project)`.
pub fn shell_read(command: &str, cwd: &Path, project: &Path, env: &dyn Env) -> Option<Verdict> {
    let found = pipelines(command)?;
    let mut cwd = cwd.to_path_buf();
    for pipeline in found {
        let Some(first) = pipeline.first() else {
            continue;
        };
        if first.is_empty() {
            continue;
        }
        let program = program_name(&first[0]);
        if program == "cd" && first.len() == 2 {
            let target = py_path(&expanduser(&first[1]));
            cwd = if target.is_absolute() {
                target
            } else {
                cwd.join(target)
            };
            continue;
        }
        let known = |set: &[&str]| set.contains(&program.as_str());
        if known(WHOLE) || known(ENDS) || known(NAMERS) {
            for word in first[1..].iter().filter(|w| !w.starts_with('-')) {
                if let Some(missing) = missing_recipe(&joined(&cwd, word), project, env) {
                    return Some(missing);
                }
            }
        }
        if pipeline.len() > 1 {
            continue;
        }
        let files: Vec<String> = if known(WHOLE) {
            first[1..]
                .iter()
                .filter(|w| !w.starts_with('-') || *w == "-")
                .cloned()
                .collect()
        } else if known(ENDS) {
            let (n, files) = count(first);
            match n {
                Some(n) if n > MAX_LINES => files,
                _ => continue,
            }
        } else {
            continue;
        };
        for word in files.iter().filter(|w| *w != "-") {
            if let Some(verdict) = judge(&joined(&cwd, word), project, env) {
                return Some(verdict);
            }
        }
    }
    None
}

/// `judged()`: only sessions Joinery started are held to the read budget.
pub fn judged(env: &dyn Env) -> bool {
    env.get(STAGE_ENV).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::env::MapEnv;
    use crate::verdict::Severity;

    #[test]
    fn long_files_read_whole_are_redirected() {
        let env = MapEnv::default().with(STAGE_ENV, "none");
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path();
        std::fs::write(project.join("big.gd"), "x\n".repeat(900)).unwrap();
        std::fs::write(project.join("small.gd"), "x\n".repeat(10)).unwrap();
        let v = shell_read("cat big.gd", project, project, &env).unwrap();
        assert_eq!(v.severity, Severity::Redirect);
        assert!(v.reason.starts_with("big.gd has 900 lines (2k characters)"));
        assert!(shell_read("cat small.gd", project, project, &env).is_none());
        assert!(shell_read("cat big.gd | rg x", project, project, &env).is_none());
        assert!(shell_read("head -n 2000 big.gd", project, project, &env).is_some());
        assert!(shell_read("head big.gd", project, project, &env).is_none());
        let mut values = Map::new();
        values.insert("file_path".into(), Value::String("big.gd".into()));
        assert!(native_read("Read", &values, project, project, &env).is_some());
        values.insert("limit".into(), Value::from(100));
        assert!(native_read("Read", &values, project, project, &env).is_none());
    }

    #[test]
    fn a_missing_recipe_names_the_files_that_exist() {
        let env = MapEnv::default();
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path();
        let id = "0123456789abcdef0123456789abcdef";
        std::fs::create_dir_all(project.join("recipes")).unwrap();
        std::fs::write(project.join(format!("recipes/{id}.json")), "{}").unwrap();
        let v = shell_read(&format!("cat recipes/{id}.py"), project, project, &env).unwrap();
        assert!(
            v.reason.contains(&format!("recipes/{id}.json")),
            "{}",
            v.reason
        );
    }
}
