//! Creation-only rules applied to commands and URLs (`joinery/policy.py`).
//!
//! The denylist is read from `policy/denylist.toml` each time, as Python does.

use crate::lazy_re;
use crate::pyre::{is_word, search};
use crate::shell_words::{invocations, program_name};
use crate::verdict::{Severity, Verdict};
use crate::{shlex, urlparse};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

/// `normalise(package)`: PEP 503 normalisation.
pub fn normalise(package: &str) -> String {
    let mut out = String::new();
    let mut in_run = false;
    for c in package.chars() {
        if c == '-' || c == '_' || c == '.' {
            if !in_run {
                out.push('-');
            }
            in_run = true;
        } else {
            out.push(c);
            in_run = false;
        }
    }
    out.to_lowercase()
}

#[derive(Clone, Debug)]
pub struct Denylist {
    pub packages: BTreeSet<String>,
    /// Generative services: a call stops, the user's approval releases it.
    pub hosts: Vec<String>,
    /// Asset sites: never fetched, no approval.
    pub assets: Vec<String>,
}

/// `DENYLIST_PATH`.
pub fn denylist_path() -> Result<PathBuf, String> {
    Ok(crate::root::root()?.join("policy").join("denylist.toml"))
}

fn strings(value: &toml::Value, key: &str) -> Result<Vec<String>, String> {
    let list = value
        .as_array()
        .ok_or_else(|| format!("denylist {key} is not a list"))?;
    list.iter()
        .map(|v| {
            v.as_str()
                .map(str::to_string)
                .ok_or_else(|| format!("denylist {key} holds a non-string"))
        })
        .collect()
}

/// `load_denylist(path)`.
pub fn load_denylist_from(path: &Path) -> Result<Denylist, String> {
    let text = std::fs::read_to_string(path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => joinery_protocol::fsio::not_found(path),
        _ => e.to_string(),
    })?;
    let raw: toml::Table = text.parse().map_err(|e: toml::de::Error| e.to_string())?;
    let packages = raw.get("packages").ok_or("'packages'")?;
    let hosts = raw.get("hosts").ok_or("'hosts'")?;
    Ok(Denylist {
        packages: strings(packages, "packages")?
            .iter()
            .map(|p| normalise(p))
            .collect(),
        hosts: strings(hosts, "hosts")?
            .iter()
            .map(|h| h.to_lowercase())
            .collect(),
        assets: match raw.get("assets") {
            Some(v) => strings(v, "assets")?
                .iter()
                .map(|h| h.to_lowercase())
                .collect(),
            None => Vec::new(),
        },
    })
}

/// `load_denylist()` from the engine root.
pub fn load_denylist() -> Result<Denylist, String> {
    load_denylist_from(&denylist_path()?)
}

fn host_matches(host: &str, denied: &str) -> bool {
    host == denied || host.ends_with(&format!(".{denied}"))
}

fn label(host: &str) -> String {
    normalise(host.split('.').next().unwrap_or(""))
}

/// Names that identify a blocked service, for judging MCP server names.
pub fn generative_names(denylist: &Denylist) -> BTreeSet<String> {
    let mut names = denylist.packages.clone();
    for host in denylist.hosts.iter().chain(&denylist.assets) {
        names.insert(label(host));
    }
    names
}

/// The leading labels of asset sites.
pub fn asset_names(denylist: &Denylist) -> BTreeSet<String> {
    denylist.assets.iter().map(|h| label(h)).collect()
}

const TIDY_FLAGS: &[&str] = &["--remove", "--yes", "--keep", "--unkeep", "--clear-caches"];
const IMPORT_FLAGS: &[&str] = &["--reference", "--design-doc"];

/// Each guard's message, in the order they are judged.
pub const MESSAGES: [(&str, &str); 12] = [
    (
        "tidy",
        "Removing unused content is a reviewed change: call tidy_remove with \
the findings' ids (tidy_check lists them), and the user reviews it. \
The keep list and Joinery's caches are the user's, in /tidy.",
    ),
    (
        "publish",
        "Publishing to itch.io is the user's own choice: they press Publish on \
the Share page. Tell the user the builds are ready instead.",
    ),
    (
        "timeline",
        "Restoring a file from the Timeline, or starting one, is the user's \
choice in the Timeline tab. Ask the user, or make the change as a \
reviewed edit.",
    ),
    (
        "kits",
        "Importing, exporting and removing shared kits is the user's choice: \
Export kit\u{2026} and Import kit\u{2026} in the asset workspace's Kits section. \
Use the kits already in the project (kit_list) instead.",
    ),
    (
        "import",
        "Only the user adds reference images and design documents, from \
Project apps (/setup): they are recorded as the user's own import. \
Ask the user to add the file there, or to paste the document into the \
chat and ask you to save it: save_design_doc stages it for their review.",
    ),
    (
        "playtest",
        "Playtests run only when the user asks for one, and then through the \
playtest tool, not the shell. If playing the game would help, tell the \
user they can run /playtest.",
    ),
    (
        "answers",
        "Answers given when a project is made count as the user's own approval of \
its look, so only the user passes them: in the new-project wizard, or \
`joinery new --answers` in their own terminal. Ask the user to run it.",
    ),
    (
        "approve",
        "Approving a stopped generative call is the user's own choice: they run \
`joinery approve generation <target> --by <name>` in their own terminal. \
Tell them the target the stop named; agents never approve.",
    ),
    (
        "look",
        "Approving the look is the user's own choice: they click Review the look in \
the chat (or type /art) and then Approve, in the app or on their paired \
phone. Tell them it waits for their approval; agents never approve.",
    ),
    (
        "origin",
        "Only the user says where a file came from: Record where they came from, in \
the app or on their paired phone, or `joinery origin record` in their own \
terminal. Tell them which files have no recorded origin (`joinery origin \
list`).",
    ),
    (
        "remote",
        "Pairing a device with Joinery Remote, and changing what a device may do or \
reach, is the user's own choice, in Settings \u{2192} Remote or their own terminal.",
    ),
    (
        "edit",
        "Saving a file edited by hand is the user's own act, in the Files view, and \
is accepted at once. Change files with your own tools instead: the user \
reviews the change.",
    ),
];

fn flag(args: &[String], flags: &[&str]) -> bool {
    args.iter().any(|arg| {
        flags.iter().any(|flag| {
            arg == flag
                || arg.starts_with(&format!("{flag}="))
                || arg.starts_with(&format!("{flag}-"))
        })
    })
}

fn follows(args: &[String], word: &str, then: &[&str]) -> bool {
    // argparse reads `remote -- pair` as `remote pair`: a bare `--` joins nothing apart.
    let words: Vec<&String> = args.iter().filter(|a| a.as_str() != "--").collect();
    words
        .windows(2)
        .any(|pair| *pair[0] == word && then.contains(&pair[1].as_str()))
}

fn is_joinery(word: &str) -> bool {
    let name = program_name(word);
    name == "joinery"
        || name == "joinery.cli"
        || word.replace('\\', "/").ends_with("joinery/cli.py")
}

fn guard(argv: &[String]) -> Option<&'static str> {
    if program_name(&argv[0]) == "butler" {
        let verbs = ["push", "login", "logout", "upgrade"];
        return argv[1..]
            .iter()
            .any(|a| verbs.contains(&a.to_lowercase().as_str()))
            .then_some("publish");
    }
    if !is_joinery(&argv[0]) {
        return None;
    }
    let args = &argv[1..];
    let index = |w: &str| args.iter().position(|a| a == w);
    if let Some(i) = index("tidy") {
        if flag(&args[i..], TIDY_FLAGS) {
            return Some("tidy");
        }
    }
    if follows(args, "share", &["itch"]) {
        return Some("publish");
    }
    if follows(args, "timeline", &["restore", "start"]) {
        return Some("timeline");
    }
    if follows(args, "kit", &["import", "export", "remove"]) {
        return Some("kits");
    }
    if follows(args, "references", &["add"]) || flag(args, IMPORT_FLAGS) {
        return Some("import");
    }
    if let Some(i) = index("new") {
        if flag(&args[i..], &["--answers"]) {
            return Some("answers");
        }
    }
    if index("playtest").is_some() && !flag(args, &["--heatmap"]) {
        return Some("playtest");
    }
    if follows(args, "approve", &["generation"]) {
        return Some("approve");
    }
    if let Some(i) = index("bible") {
        if flag(&args[i..], &["--approve"]) {
            return Some("look");
        }
    }
    if follows(args, "origin", &["record"]) {
        return Some("origin");
    }
    if follows(
        args,
        "remote",
        &["pair", "confirm", "scopes", "projects", "owner", "expiry"],
    ) {
        return Some("remote");
    }
    if follows(args, "edit", &["save"]) {
        return Some("edit");
    }
    None
}

lazy_re!(
    user_tidy,
    r"\bjoinery\b(?:\s+\S+)*?\s+tidy\b(?:\s+\S+)*?\s+--(?:remove|yes|keep|unkeep|clear-caches)\b"
);
lazy_re!(
    user_publish,
    r#"(?i)\bjoinery\b(?:\s+\S+)*?\s+share\s+itch\b|(?:^|[\s/\\"'])butler(?:\.exe)?["']?\s+(?:\S+\s+)*?(?:push|login|logout|upgrade)\b"#
);
lazy_re!(
    user_timeline,
    r"\bjoinery\b(?:\s+\S+)*?\s+timeline\s+(?:restore|start)\b"
);
lazy_re!(
    user_kits,
    r"\bjoinery(?:[\\/]cli\.py|\.cli)?\b(?:\s+\S+)*?\s+kit\s+(?:import|export|remove)\b"
);
lazy_re!(
    user_import,
    r"\bjoinery\b(?:\s+\S+)*?\s+(?:references\s+add\b|.*\s--(?:reference|design-doc)\b)"
);
lazy_re!(
    user_answers,
    r"\bjoinery\b(?:\s+\S+)*?\s+new\b.*\s--answers\b"
);
lazy_re!(
    user_playtest,
    r"\bjoinery\b(?:\s+\S+)*?\s+playtest\b(?!.*--heatmap\b)"
);
lazy_re!(
    user_approve,
    r"\bjoinery\b(?:\s+\S+)*?\s+approve\s+generation\b"
);
lazy_re!(user_edit, r"\bjoinery\b(?:\s+\S+)*?\s+edit\s+save\b");
lazy_re!(
    user_look,
    r"\bjoinery\b(?:\s+\S+)*?\s+bible\b.*\s--approve\b"
);
lazy_re!(user_origin, r"\bjoinery\b(?:\s+\S+)*?\s+origin\s+record\b");
lazy_re!(
    user_remote,
    r"\bjoinery\b(?:\s+\S+)*?\s+remote\s+(?:pair|confirm|scopes|projects|owner|expiry)\b"
);

/// A guard's name and its raw-text pattern.
type TextGuard = (&'static str, fn() -> &'static crate::pyre::Regex);

fn guard_text(segment: &str) -> Option<&'static str> {
    let checks: [TextGuard; 12] = [
        ("tidy", user_tidy),
        ("publish", user_publish),
        ("timeline", user_timeline),
        ("kits", user_kits),
        ("import", user_import),
        ("answers", user_answers),
        ("playtest", user_playtest),
        ("approve", user_approve),
        ("look", user_look),
        ("origin", user_origin),
        ("remote", user_remote),
        ("edit", user_edit),
    ];
    checks
        .iter()
        .find(|(_, re)| search(re(), segment))
        .map(|(name, _)| *name)
}

/// `_SEGMENTS.split(command)`: on `&&`, `||`, `;`, `|` and newlines.
pub fn segments(command: &str) -> Vec<String> {
    let chars: Vec<char> = command.chars().collect();
    let mut out = Vec::new();
    let mut current = String::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if (c == '&' && chars.get(i + 1) == Some(&'&'))
            || (c == '|' && chars.get(i + 1) == Some(&'|'))
        {
            out.push(std::mem::take(&mut current));
            i += 2;
        } else if c == ';' || c == '|' || c == '\n' {
            out.push(std::mem::take(&mut current));
            i += 1;
        } else {
            current.push(c);
            i += 1;
        }
    }
    out.push(current);
    out
}

/// Refuse commands only the user runs (`user_only_violation`). `Err` only for
/// what Python lets escape (an internal error), which fails the hook closed.
pub fn user_only_violation(command: &str) -> Result<Option<Verdict>, String> {
    let names: Vec<Option<&str>> = match invocations(command) {
        Ok(argvs) => argvs.iter().map(|a| guard(a)).collect(),
        Err(e) if e.internal() => return Err(e.0),
        Err(_) => segments(command).iter().map(|s| guard_text(s)).collect(),
    };
    let hit = MESSAGES
        .iter()
        .find(|(name, _)| names.iter().any(|n| n == &Some(*name)));
    Ok(hit.map(|(_, message)| Verdict::deny(*message)))
}

/// `unquote(text, errors="replace")`: percent-escapes decoded as UTF-8.
fn unquote(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = |b: u8| (b as char).to_digit(16);
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// `host_text(text)`: host names spelt as a resolver reads them. Percent-escapes
/// decoded, compatibility forms folded (NFKC), every kind of full stop a dot, lower
/// case. Judged beside the text as written, so it only ever finds more.
pub fn host_text(text: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    unquote(text)
        .nfkc()
        .map(|c| match c {
            '\u{3002}' | '\u{FF0E}' | '\u{FF61}' => '.',
            c => c,
        })
        .collect::<String>()
        .to_lowercase()
}

/// `url_host(url)`: the host `url` reaches, without the root's trailing dot.
pub fn url_host(url: &str) -> Result<String, String> {
    let host = urlparse::hostname(url)?.unwrap_or_default();
    Ok(host_text(&host).trim_end_matches('.').to_string())
}

/// `_named_host(text, denylist)`: a denied host or asset site the text names, as
/// written or as a resolver reads it.
fn named_host(text: &str, denylist: &Denylist) -> Option<Verdict> {
    let spellings = [text.to_lowercase(), host_text(text)];
    for denied in &denylist.hosts {
        if spellings.iter().any(|s| mentions(s, denied)) {
            return Some(Verdict::stop(
                format!("{denied} is a blocked generative host"),
                denied.clone(),
            ));
        }
    }
    for denied in &denylist.assets {
        if spellings.iter().any(|s| mentions(s, denied)) {
            return Some(Verdict::new(
                Severity::Stop,
                format!("{denied} is an asset site: assets are never fetched"),
            ));
        }
    }
    None
}

/// `url_violation(url, denylist)`; `Err` where `urlparse` raises.
pub fn url_violation(url: &str, denylist: &Denylist) -> Result<Option<Verdict>, String> {
    let host = url_host(url)?;
    if host.is_empty() {
        // No scheme ("host/v1"), or a fetch prompt holding the address: as text.
        return Ok(named_host(url, denylist));
    }
    for denied in &denylist.hosts {
        if host_matches(&host, denied) {
            return Ok(Some(Verdict::stop(
                format!("{denied} is a blocked generative host"),
                denied.clone(),
            )));
        }
    }
    for denied in &denylist.assets {
        if host_matches(&host, denied) {
            return Ok(Some(Verdict::new(
                Severity::Stop,
                format!("{denied} is an asset site: assets are never fetched"),
            )));
        }
    }
    Ok(None)
}

/// `re.search(rf"(?<![\w-]){re.escape(host)}(?![\w-])", lowered)`.
pub fn mentions(lowered: &str, host: &str) -> bool {
    let text: Vec<char> = lowered.chars().collect();
    let needle: Vec<char> = host.chars().collect();
    if needle.is_empty() {
        return text.is_empty()
            || (0..=text.len()).any(|i| {
                let before = i.checked_sub(1).map(|j| text[j]);
                let after = text.get(i).copied();
                !before.is_some_and(|c| is_word(c) || c == '-')
                    && !after.is_some_and(|c| is_word(c) || c == '-')
            });
    }
    if needle.len() > text.len() {
        return false;
    }
    (0..=text.len() - needle.len()).any(|i| {
        text[i..i + needle.len()] == needle[..]
            && !(i > 0 && (is_word(text[i - 1]) || text[i - 1] == '-'))
            && !text
                .get(i + needle.len())
                .is_some_and(|c| is_word(*c) || *c == '-')
    })
}

lazy_re!(
    installers,
    r"\A(?:\S+=\S+\s+)*(?:sudo\s+)?(?:(?:python3?\s+-m\s+)?pip3?\s+install|uv\s+(?:add|pip\s+install|tool\s+(?:install|run))|uvx|npm\s+(?:i|install|add)|pnpm\s+(?:i|install|add)|yarn\s+add|npx|pipx\s+(?:install|run)|brew\s+install|conda\s+install)\b"
);
lazy_re!(version_suffix, r"(?<=.)(?:[=<>!~]=?|@).*(?=\n?\z)");

/// `command_violation(command, denylist)`.
pub fn command_violation(command: &str, denylist: &Denylist) -> Result<Option<Verdict>, String> {
    if let Some(verdict) = named_host(command, denylist) {
        return Ok(Some(verdict));
    }
    let segs: Vec<String> = match invocations(command) {
        Ok(argvs) => argvs.iter().map(|a| shlex::join(a)).collect(),
        Err(e) if e.internal() => return Err(e.0),
        Err(_) => segments(command)
            .iter()
            .map(|s| crate::pyre::strip(s).to_string())
            .collect(),
    };
    for segment in segs {
        if !search(installers(), &segment) {
            continue;
        }
        let tokens = shlex::split(&segment).unwrap_or_else(|_| crate::pyre::split_ws(&segment));
        for token in tokens {
            let bare = version_suffix().replace_all(&token, "").into_owned();
            let name = normalise(&bare);
            if denylist.packages.contains(&name) {
                return Ok(Some(Verdict::stop(
                    format!("{name} is a denied generative package"),
                    name.clone(),
                )));
            }
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn denylist() -> Denylist {
        load_denylist().expect("the engine's denylist")
    }

    /// A denied host as a resolver still reads it (no blocked name is written here).
    fn spellings(host: &str) -> Vec<String> {
        let pct: String = host.bytes().map(|b| format!("%{b:02X}")).collect();
        let wide: String = host
            .chars()
            .map(|c| {
                if c.is_ascii_lowercase() {
                    char::from_u32(c as u32 + 0xFEE0).unwrap()
                } else {
                    c
                }
            })
            .collect();
        vec![
            format!("{host}."),
            host.replace('.', "\u{3002}"),
            host.replace('.', "\u{FF0E}"),
            format!("{}.", host.replace('.', "\u{FF61}")),
            pct,
            wide,
        ]
    }

    #[test]
    fn a_host_is_judged_as_a_resolver_reads_it() {
        let d = denylist();
        for host in d.hosts.iter().chain(&d.assets) {
            for spelt in spellings(host) {
                for url in [format!("https://{spelt}/v1"), format!("{spelt}/v1")] {
                    let v = url_violation(&url, &d).unwrap();
                    assert!(v.is_some_and(|v| v.severity == Severity::Stop), "{url}");
                }
                let command = format!("curl -s https://{spelt}/v1");
                let v = command_violation(&command, &d).unwrap();
                assert!(v.is_some_and(|v| v.severity == Severity::Stop), "{command}");
            }
            let pct: String = host.bytes().map(|b| format!("%{b:02X}")).collect();
            let query = format!("https://docs.example.org/?q={pct}");
            assert!(url_violation(&query, &d).unwrap().is_none());
        }
    }

    #[test]
    fn every_denylisted_host_stops_a_command_and_a_url() {
        let d = denylist();
        assert!(!d.hosts.is_empty());
        for host in &d.hosts {
            let v = command_violation(&format!("curl https://api.{host}/v1"), &d)
                .unwrap()
                .unwrap();
            assert_eq!(
                (v.severity, v.target.as_str()),
                (Severity::Stop, host.as_str())
            );
            let v = url_violation(&format!("https://api.{host}/v1"), &d)
                .unwrap()
                .unwrap();
            assert_eq!(v.target, *host);
            // A host only named in a query string is not fetched from.
            assert!(
                url_violation(&format!("https://docs.example.org/?q={host}"), &d)
                    .unwrap()
                    .is_none()
            );
            // Nor is a longer name that merely ends the same way.
            assert!(command_violation(&format!("curl https://not{host}/x"), &d)
                .unwrap()
                .is_none());
        }
    }

    #[test]
    fn asset_sites_stop_with_no_target() {
        let d = denylist();
        for host in &d.assets {
            let v = command_violation(&format!("wget {host}/models/1"), &d)
                .unwrap()
                .unwrap();
            assert_eq!((v.severity, v.target.as_str()), (Severity::Stop, ""));
        }
    }

    #[test]
    fn installing_a_denied_package_stops_and_mentioning_it_does_not() {
        let d = denylist();
        for package in &d.packages {
            for line in [
                format!("pip install {package}"),
                format!("python -m pip install '{package}==0.30'"),
                format!("FOO=1 pip3 install {package}"),
                format!("cd x && npm install {package}@1.2"),
                format!("uvx {package}"),
            ] {
                let v = command_violation(&line, &d).unwrap();
                assert_eq!(v.map(|v| v.target), Some(package.clone()), "{line}");
            }
            for line in [
                format!("echo pip install {package}"),
                format!("grep -r {package} docs"),
                format!("git commit -m 'remove {package}'"),
            ] {
                assert!(command_violation(&line, &d).unwrap().is_none(), "{line}");
            }
        }
        assert!(command_violation("pip install pydantic", &d)
            .unwrap()
            .is_none());
        assert!(command_violation("uv run pytest", &d).unwrap().is_none());
    }

    #[test]
    fn user_only_commands_are_denied() {
        let deny = |c: &str| user_only_violation(c).unwrap().map(|v| v.reason);
        assert!(deny("joinery approve generation x --by me")
            .unwrap()
            .contains("agents never approve"));
        assert!(deny("uv run joinery playtest --project .").is_some());
        assert!(deny("joinery playtest --heatmap").is_none());
        assert!(deny("echo joinery timeline restore").is_none());
        assert!(deny("joinery tidy --remove")
            .unwrap()
            .starts_with("Removing unused"));
        assert!(deny("butler push x y").unwrap().starts_with("Publishing"));
        assert!(user_only_violation("sudo X=1").is_err());
        assert!(deny("uv run joinery edit save --project . --path a.gd < x")
            .unwrap()
            .contains("Files view"));
        assert!(deny("joinery edit check --project . --path a.gd").is_none());
        // The look, origins and Remote pairing are the user's own acts.
        assert!(deny("uv run joinery bible --project . --approve me")
            .unwrap()
            .contains("agents never approve"));
        assert!(deny("joinery bible --project . --questions").is_none());
        assert!(deny("joinery origin record art/a.png --by me")
            .unwrap()
            .contains("Only the user says"));
        assert!(deny("joinery origin list --json").is_none());
        assert!(deny("joinery remote pair --local").is_some());
        assert!(deny("joinery remote -- pair --local").is_some());
        assert!(deny("uv run joinery -- remote -- confirm r1 --allow").is_some());
        assert!(deny("joinery origin -- record art/a.png").is_some());
        assert!(deny("joinery remote scopes d1 watch,chat,decide").is_some());
        assert!(deny("joinery remote status").is_none());
    }

    #[test]
    fn normalise_is_pep503() {
        assert_eq!(normalise("Foo__Bar.baz"), "foo-bar-baz");
    }
}
