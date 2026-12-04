//! A strict reading of the argument lists the native commands accept, with
//! argparse's conventions (`--opt value`, `--opt=value`, unique prefixes,
//! options and positionals in any order). Anything else returns `None`, and the
//! command goes to the Python CLI, which prints its own error.

const AGENTS: [&str; 4] = ["claude", "codex", "gemini", "opencode"];

/// The long option `word` names among `options` (argparse's unique prefixes).
fn long(word: &str, options: &[&str]) -> Option<&'static str> {
    let name = word.split_once('=').map(|(n, _)| n).unwrap_or(word);
    if !name.starts_with("--") || name.len() < 3 {
        return None;
    }
    if let Some(exact) = options.iter().find(|o| **o == name) {
        return Some(leak(exact));
    }
    let hits: Vec<&&str> = options.iter().filter(|o| o.starts_with(name)).collect();
    (hits.len() == 1).then(|| leak(hits[0]))
}

fn leak(text: &str) -> &'static str {
    match text {
        "--agent" => "--agent",
        "--project" => "--project",
        "--id" => "--id",
        "--text" => "--text",
        "--overwrite" => "--overwrite",
        _ => "",
    }
}

/// Reads `--opt value` / `--opt=value`; `None` for a missing or option-like value.
fn value(argv: &[String], i: &mut usize) -> Option<String> {
    let word = &argv[*i];
    if let Some((_, v)) = word.split_once('=') {
        return Some(v.to_string());
    }
    *i += 1;
    let v = argv.get(*i)?;
    if v.starts_with('-') && v.len() > 1 {
        return None;
    }
    Some(v.clone())
}

/// `hook [--agent X]`: `Some(agent)` when it parses and the agent is known.
pub fn hook(argv: &[String]) -> Option<Option<String>> {
    let mut agent = None;
    let mut i = 0;
    while i < argv.len() {
        match long(&argv[i], &["--agent"]) {
            Some("--agent") => {
                let v = value(argv, &mut i)?;
                if !AGENTS.contains(&v.as_str()) {
                    return None;
                }
                agent = Some(v);
            }
            _ => return None,
        }
        i += 1;
    }
    Some(agent)
}

/// `transactions ACTION --project P [--id I] [--text] [--overwrite]`.
pub struct Transactions {
    pub action: String,
    pub project: String,
    pub id: String,
    pub text: bool,
}

const ACTIONS: [&str; 7] = [
    "list", "show", "accept", "reject", "recover", "revert", "unrevert",
];

pub fn transactions(argv: &[String]) -> Option<Transactions> {
    let mut action = None;
    let mut project = None;
    let mut id = String::new();
    let mut text = false;
    let mut i = 0;
    while i < argv.len() {
        let word = &argv[i];
        if word.starts_with('-') {
            match long(word, &["--overwrite", "--project", "--id", "--text"]) {
                Some("--project") => project = Some(value(argv, &mut i)?),
                Some("--id") => id = value(argv, &mut i)?,
                Some("--text") if !word.contains('=') => text = true,
                Some("--overwrite") if !word.contains('=') => {}
                _ => return None,
            }
        } else {
            if action.is_some() || !ACTIONS.contains(&word.as_str()) {
                return None;
            }
            action = Some(word.clone());
        }
        i += 1;
    }
    Some(Transactions {
        action: action?,
        project: project?,
        id,
        text,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn hook_arguments() {
        assert_eq!(hook(&s(&[])), Some(None));
        assert_eq!(
            hook(&s(&["--agent", "claude"])),
            Some(Some("claude".into()))
        );
        assert_eq!(hook(&s(&["--ag=codex"])), Some(Some("codex".into())));
        assert_eq!(hook(&s(&["--agent", "other"])), None);
        assert_eq!(hook(&s(&["-h"])), None);
        assert_eq!(hook(&s(&["--agent"])), None);
    }

    #[test]
    fn transaction_arguments() {
        let t = transactions(&s(&["--project", "p", "show", "--id=x", "--text"])).unwrap();
        assert_eq!(
            (t.action.as_str(), t.project.as_str(), t.id.as_str(), t.text),
            ("show", "p", "x", true)
        );
        assert!(transactions(&s(&["list"])).is_none());
        assert!(transactions(&s(&["nope", "--project", "p"])).is_none());
        assert!(transactions(&s(&["list", "--p", "p"])).is_some());
    }
}
