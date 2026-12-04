//! Which staged change a provider's own shell and file tools may touch
//! (`joinery/stage_access.py`).

use crate::lazy_re;
use crate::pyre::search;
use crate::verdict::Verdict;
use serde_json::Value;

pub const STAGE_ENV: &str = "JOINERY_STAGE";
pub const NO_STAGE: &str = "none";

pub const REFUSED: &str =
    "No agent reads another change's staged folder. Name project files by their \
project path (res://\u{2026} or the project folder), or read the stage folder your \
prompt gives you.";
pub const READ_ONLY: &str = "This agent only reads; it can't write into a staged change.";

lazy_re!(
    changes,
    r#"(?i)\.joinery[/\\]+transactions(?=[/\\'"\s]|\z)"#
);
lazy_re!(glob_in_joinery, r#"\.joinery[/\\][^\s'"]*[*?\[{]"#);

/// `stage_id(value)`: the allowed change id ("" when none is allowed).
pub fn stage_id(value: &str) -> String {
    let value = crate::pyre::strip(value);
    let valid = (1..=64).contains(&value.chars().count())
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if value == NO_STAGE || !valid {
        String::new()
    } else {
        value.to_string()
    }
}

fn excludes(key: &str, value: &Value) -> bool {
    // ![^\s,{}]+ as a fullmatch
    let Value::String(text) = value else {
        return false;
    };
    (key == "glob" || key == "include")
        && text.starts_with('!')
        && text.chars().count() > 1
        && text[1..]
            .chars()
            .all(|c| !(crate::pyre::is_space(c) || c == ',' || c == '{' || c == '}'))
}

fn strings<'a>(value: &'a Value, out: &mut Vec<&'a str>) {
    match value {
        Value::String(s) => out.push(s),
        Value::Object(map) => {
            for (key, item) in map {
                if !excludes(key, item) {
                    strings(item, out);
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                strings(item, out);
            }
        }
        _ => {}
    }
}

fn allowed_rest(text: &str, allowed: &str) -> String {
    if allowed.is_empty() {
        return text.to_string();
    }
    let pattern = format!(
        r#"\.joinery[/\\]+transactions[/\\]+{}(?![A-Za-z0-9_-])(?![/\\]+\.\.(?:[/\\'"\s]|\z))"#,
        fancy_regex::escape(allowed)
    );
    match fancy_regex::Regex::new(&pattern) {
        Ok(re) => re.replace_all(text, "").into_owned(),
        Err(_) => text.to_string(),
    }
}

/// `touches_changes(arguments, allowed)`.
pub fn touches_changes(arguments: &Value, allowed: &str) -> bool {
    let mut texts = Vec::new();
    strings(arguments, &mut texts);
    texts.iter().any(|text| {
        let rest = allowed_rest(text, allowed);
        if search(changes(), &rest) || search(glob_in_joinery(), &rest) {
            return true;
        }
        let lowered = rest.to_lowercase();
        lowered.contains(".joinery") && lowered.contains("transactions")
    })
}

/// `names_changes(arguments)`.
pub fn names_changes(arguments: &Value) -> bool {
    let mut texts = Vec::new();
    strings(arguments, &mut texts);
    texts.iter().any(|t| search(changes(), t))
}

/// `stage_violation(allowed, arguments, read_only=, writes=, why=)`.
pub fn stage_violation(
    allowed: &str,
    arguments: &Value,
    read_only: bool,
    writes: bool,
    why: &str,
) -> Option<Verdict> {
    if read_only && writes && names_changes(arguments) {
        return Some(Verdict::deny(if why.is_empty() { READ_ONLY } else { why }));
    }
    if touches_changes(arguments, &stage_id(allowed)) {
        return Some(Verdict::deny(REFUSED));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const ID: &str = "0123456789abcdef0123456789abcdef";

    #[test]
    fn only_the_allowed_change_is_reachable() {
        let mine = json!({"file_path": format!("/p/.joinery/transactions/{ID}/stage/a.gd")});
        assert!(stage_violation(ID, &mine, false, false, "").is_none());
        let other = json!({"command": "cat .joinery/transactions/ffff/stage/a.gd"});
        assert!(stage_violation(ID, &other, false, false, "").is_some());
        let climb = json!({"command": format!("ls .joinery/transactions/{ID}/../x")});
        assert!(stage_violation(ID, &climb, false, false, "").is_some());
        let apart = json!({"command": "cd .joinery && ls transactions"});
        assert!(stage_violation(ID, &apart, false, false, "").is_some());
        let excluded = json!({"pattern": "x", "glob": "!**/.joinery/**"});
        assert!(stage_violation(ID, &excluded, false, false, "").is_none());
        assert!(stage_violation(ID, &mine, true, true, "").is_some());
    }

    #[test]
    fn stage_ids() {
        assert_eq!(stage_id(" none "), "");
        assert_eq!(stage_id("a/b"), "");
        assert_eq!(stage_id(ID), ID);
    }
}
