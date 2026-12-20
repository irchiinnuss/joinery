//! Agent roles, the same for every provider (`joinery/roles.py`): the parts the
//! policy hook judges by.

use crate::env::Env;
use crate::lazy_re;
use crate::pyre::{is_env_assignment, search};
use crate::read_access::read_only;
use crate::shell_words::simple_commands;
use crate::stage_access::{stage_id, STAGE_ENV};
use crate::verdict::Verdict;
use joinery_protocol::paths::{py_name, resolve};
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};

pub const ROLE_ENV: &str = "JOINERY_AGENT_ROLE";
pub const SEARCH_PROJECT: &str = "search_project";
pub const INSPECT_GAME: &str = "inspect_game";
pub const DRIVE_GAME: &str = "drive_game";
pub const REVIEW_REPORT: &str = "report_review";
pub const DIAGNOSIS_REPORT: &str = "report_diagnosis";
pub const REPRODUCE: &str = "reproduce_error";
pub const DESIGN_REPORT: &str = "report_design";
pub const PLAYTEST: &str = "playtest";
pub const ACCESS_CHECK: &str = "access_check";
pub const PERF_CHECK: &str = "perf_check";
pub const SOUND_AUDIT: &str = "sound_audit";
pub const PROPOSE_TODO: &str = "propose_todo";
pub const TODO_STEP: &str = "todo_step";
pub const CALL_TOOL: &str = "call_tool";
pub const READ_TOOL: &str = "read_tool";
pub const CALL_TOOLS: &[&str] = &[CALL_TOOL, READ_TOOL];
/// Tell the people who run Joinery that the task or its environment is broken: it
/// changes nothing in the project, so every role may.
pub const REPORT_PROBLEM: &str = "report_problem";

const REGISTRY_READS: &[&str] = &[
    REPORT_PROBLEM,
    "discover_tools",
    "tool_schema",
    "inspect_editor",
    "view_editor",
    "details",
    SEARCH_PROJECT,
    INSPECT_GAME,
    "tidy_check",
];
const MAY_DRIVE_ROLES: &[&str] = &["playtester", "debugger"];
const ROLE_ONLY: &[&str] = &[REVIEW_REPORT, DIAGNOSIS_REPORT, REPRODUCE, DESIGN_REPORT];
const LEAD_ONLY: &[&str] = &[
    "start_task",
    "start_variants",
    PROPOSE_TODO,
    TODO_STEP,
    "save_design_doc",
];
const FOCUSED_GAMEPLAY_TOOLS: &[&str] = &["run_replay", "compare_tuning"];

/// Every tool the joinery-registry MCP proxy serves, in the Python order.
pub const REGISTRY_TOOLS: &[&str] = &[
    "discover_tools",
    "tool_schema",
    "edit_scene",
    "inspect_editor",
    "view_editor",
    "details",
    SEARCH_PROJECT,
    "find_recipe",
    INSPECT_GAME,
    DRIVE_GAME,
    "inspect_in_parallel",
    "submit_for_review",
    "precheck",
    "start_task",
    "start_variants",
    "propose_todo",
    TODO_STEP,
    "task_status",
    "playtest",
    "access_check",
    "perf_check",
    "blockout",
    "grow_level",
    "make_variant",
    "sound_audit",
    "tidy_check",
    "tidy_remove",
    "run_replay",
    "compare_tuning",
    "rerecord_replay",
    "save_design_doc",
    "report_review",
    "report_design",
    "report_diagnosis",
    "reproduce_error",
    REPORT_PROBLEM,
    "read_tool",
    "call_tool",
];

/// What one role is: whether it only reads, and its extra registry tools.
pub struct RoleSpec {
    pub read_only: bool,
    /// None: every tool (`"*"`), less the ones the role may not call.
    pub extra: Option<&'static [&'static str]>,
}

/// `spec(role)`: `Err` for an unknown role.
pub fn spec(role: &str) -> Result<RoleSpec, String> {
    let role = if role.is_empty() { "lead" } else { role };
    Ok(match role {
        "lead" | "worker" => RoleSpec {
            read_only: false,
            extra: None,
        },
        "reviewer" => RoleSpec {
            read_only: true,
            extra: Some(&[REVIEW_REPORT]),
        },
        "debugger" => RoleSpec {
            read_only: true,
            extra: Some(&[DIAGNOSIS_REPORT, REPRODUCE]),
        },
        "playtester" => RoleSpec {
            read_only: true,
            extra: Some(&[PLAYTEST]),
        },
        "accessibility" => RoleSpec {
            read_only: true,
            extra: Some(&[ACCESS_CHECK]),
        },
        "performance" => RoleSpec {
            read_only: true,
            extra: Some(&[PERF_CHECK, PLAYTEST]),
        },
        "designer" => RoleSpec {
            read_only: true,
            extra: Some(&[DESIGN_REPORT]),
        },
        "sound-designer" => RoleSpec {
            read_only: true,
            extra: Some(&[SOUND_AUDIT]),
        },
        _ => {
            return Err(format!(
                "Unknown agent role: {}",
                joinery_protocol::py::str_repr(role)
            ))
        }
    })
}

fn known_role(role: &str) -> bool {
    spec(role).is_ok() && !role.is_empty()
}

/// `registry_allowed(role, tool)`.
pub fn registry_allowed(role: &str, tool: &str, env: &dyn Env) -> Result<bool, String> {
    if FOCUSED_GAMEPLAY_TOOLS.contains(&tool)
        && env.get("JOINERY_EVAL_HIDE_RUN_REPLAY").as_deref() == Some("1")
    {
        return Ok(false);
    }
    let s = spec(role)?;
    Ok(match s.extra {
        None => {
            let worker = role == "worker";
            !(ROLE_ONLY.contains(&tool) || (worker && LEAD_ONLY.contains(&tool)))
        }
        Some(extra) => REGISTRY_READS.contains(&tool) || extra.contains(&tool),
    })
}

/// `game_input_roles(project)`.
pub fn game_input_roles(project: &Path) -> Vec<String> {
    let Ok(text) = std::fs::read_to_string(project.join("joinery.toml")) else {
        return Vec::new();
    };
    let Ok(raw) = text.parse::<toml::Table>() else {
        return Vec::new();
    };
    let Some(toml::Value::Table(table)) = raw.get("agents") else {
        return Vec::new();
    };
    match table.get("game_input_roles") {
        Some(toml::Value::Array(values)) => values
            .iter()
            .filter_map(|v| v.as_str())
            .filter(|v| MAY_DRIVE_ROLES.contains(v))
            .map(str::to_string)
            .collect(),
        _ => Vec::new(),
    }
}

/// `may_drive(role, project)`.
pub fn may_drive(role: &str, project: Option<&Path>) -> Result<bool, String> {
    if !spec(role)?.read_only {
        return Ok(true);
    }
    Ok(project.is_some_and(|p| game_input_roles(p).iter().any(|r| r == role)))
}

// --- Read-only shell -----------------------------------------------------------------

const READERS: &[&str] = &[
    "cat",
    "cd",
    "head",
    "tail",
    "nl",
    "wc",
    "ls",
    "grep",
    "egrep",
    "rg",
    "find",
    "sed",
    "stat",
    "file",
    "pwd",
    "echo",
    "sort",
    "uniq",
    "cut",
    "diff",
    "tree",
    "true",
    "which",
    "paste",
    "tr",
    "comm",
    "column",
    "basename",
    "dirname",
    "realpath",
    "date",
    "md5",
    "md5sum",
    "shasum",
    "sha1sum",
    "sha256sum",
    "xxd",
    "od",
    "strings",
];
const GIT_READS: &[&str] = &["log", "show", "diff", "status", "blame", "ls-files"];
const FIND_WRITES: &[&str] = &[
    "-exec", "-execdir", "-ok", "-okdir", "-delete", "-fprint", "-fprintf", "-fls",
];
const GIT_GLOBAL_VALUE: &[&str] = &["-C", "--git-dir", "--work-tree", "--namespace"];
const GIT_GLOBAL_FLAGS: &[&str] = &[
    "--no-pager",
    "--bare",
    "--no-replace-objects",
    "--literal-pathspecs",
    "--no-optional-locks",
];
const XXD_VALUE: &[&str] = &[
    "-c",
    "-cols",
    "-g",
    "-groupsize",
    "-l",
    "-len",
    "-n",
    "-name",
    "-o",
    "-s",
    "-seek",
];
const DATE_FLAGS: &[&str] = &["-u", "--utc", "-R", "--rfc-2822"];

fn write_flags(program: &str) -> &'static [&'static str] {
    match program {
        "rg" => &["--pre", "--pre-glob"],
        "sort" => &["-o", "--output"],
        "tree" => &["-o"],
        "git" => &["--output", "-o", "--ext-diff", "--textconv"],
        "diff" => &["--to-file"],
        _ => &[],
    }
}

lazy_re!(
    sed_print,
    r"\A(?:\d+|\$|/[^/]*/)(?:,(?:\d+|\$|/[^/]*/))?p\n?\z"
);
lazy_re!(wrappers, r"\A(?:/bin/|/usr/bin/)?(?:ba|z)?sh\s+-l?c\s+");
lazy_re!(
    git_safe_config,
    r"(?i)\A(?:color(?:\.[\w.-]+)?|core\.quotepath|core\.abbrev|diff\.noprefix|diff\.renames|diff\.mnemonicprefix|log\.date|log\.decorate|i18n\.[\w.-]+)=[^\s]*\n?\z"
);
lazy_re!(
    safe_env,
    r"\A(?:LC_[A-Z]+|LANG|LANGUAGE|TZ|NO_COLOR|CLICOLOR|COLUMNS|TERM)=\S*\n?\z"
);
lazy_re!(
    harmless_redirect,
    r"(?<![\w<>&|])(?:[12]?>\s*/dev/null|2>&1)(?=\z|[\s;|)])"
);

fn unwrap(command: &str) -> String {
    let text = crate::pyre::strip(command);
    if search(wrappers(), text) {
        if let Some(parts) = simple_commands(text) {
            if parts.len() == 1 && parts[0].len() >= 3 {
                return parts[0][2].clone();
            }
        }
    }
    text.to_string()
}

/// `git_subcommand(args)`.
pub fn git_subcommand(args: &[String]) -> Option<String> {
    let mut i = 0;
    while i < args.len() {
        let arg = &args[i];
        let (name, joined) = match arg.split_once('=') {
            Some((n, _)) => (n, true),
            None => (arg.as_str(), false),
        };
        if GIT_GLOBAL_FLAGS.contains(&arg.as_str())
            || (joined && name.starts_with("--") && GIT_GLOBAL_VALUE.contains(&name))
        {
            i += 1;
        } else if GIT_GLOBAL_VALUE.contains(&arg.as_str()) {
            if i + 1 >= args.len() {
                return None;
            }
            i += 2;
        } else if arg == "-c" {
            if i + 1 >= args.len() || !search(git_safe_config(), &args[i + 1]) {
                return None;
            }
            i += 2;
        } else if arg.starts_with('-') {
            return None;
        } else {
            return Some(arg.clone());
        }
    }
    None
}

fn xxd_reads(args: &[String]) -> bool {
    let mut operands = 0;
    let mut i = 0;
    while i < args.len() {
        let arg = &args[i];
        if arg.starts_with('-') && arg.contains('r') && !XXD_VALUE.contains(&arg.as_str()) {
            return false;
        }
        if XXD_VALUE.contains(&arg.as_str()) {
            i += 2;
            continue;
        }
        if !arg.starts_with('-') || arg == "-" {
            operands += 1;
        }
        i += 1;
    }
    operands <= 1
}

fn date_reads(args: &[String]) -> bool {
    let mut i = 0;
    while i < args.len() {
        let arg = &args[i];
        if arg == "-r" {
            i += 2;
            continue;
        }
        if arg.starts_with('+')
            || arg.starts_with("-I")
            || arg.starts_with("--iso-8601")
            || DATE_FLAGS.contains(&arg.as_str())
        {
            i += 1;
            continue;
        }
        return false;
    }
    true
}

fn reads(tokens: &[String]) -> bool {
    let mut tokens = tokens;
    while !tokens.is_empty() && is_env_assignment(&tokens[0]) {
        if !search(safe_env(), &tokens[0]) {
            return false;
        }
        tokens = &tokens[1..];
    }
    if tokens.is_empty() {
        return true;
    }
    let program = py_name(&tokens[0]);
    let args = &tokens[1..];
    let flags = write_flags(&program);
    if args
        .iter()
        .any(|a| flags.contains(&a.split('=').next().unwrap_or("")))
    {
        return false;
    }
    if program == "git" {
        return git_subcommand(args).is_some_and(|s| GIT_READS.contains(&s.as_str()));
    }
    if !READERS.contains(&program.as_str()) {
        return false;
    }
    match program.as_str() {
        "find" => !args.iter().any(|a| FIND_WRITES.contains(&a.as_str())),
        "sed" => {
            if args
                .iter()
                .filter(|a| a.starts_with('-'))
                .any(|f| !["-n", "-E", "-r", "-e"].contains(&f.as_str()))
            {
                return false;
            }
            args.iter()
                .find(|a| !a.starts_with('-'))
                .is_some_and(|script| search(sed_print(), script))
        }
        "xxd" => xxd_reads(args),
        "date" => date_reads(args),
        _ => true,
    }
}

/// Where a shell command runs: the folder it starts in and the project root.
#[derive(Clone, Debug)]
pub struct ShellPlace {
    pub cwd: PathBuf,
    pub project: PathBuf,
}

fn git_value_options(args: &[String]) -> Vec<(String, String)> {
    let mut found = Vec::new();
    let mut i = 0;
    while i < args.len() {
        let arg = &args[i];
        let split = arg.split_once('=');
        if let Some((name, value)) =
            split.filter(|(n, _)| GIT_GLOBAL_VALUE.contains(n) && n.starts_with("--"))
        {
            found.push((name.to_string(), value.to_string()));
        } else if GIT_GLOBAL_VALUE.contains(&arg.as_str()) && i + 1 < args.len() {
            found.push((arg.clone(), args[i + 1].clone()));
            i += 1;
        } else if arg == "-c" {
            i += 1;
        } else if !arg.starts_with('-') {
            break;
        }
        i += 1;
    }
    found
}

fn literal_path(value: &str) -> bool {
    !value.is_empty() && value != "-" && !value.chars().any(|c| "~$*?[{`".contains(c))
}

fn projects_own(folder: &Path, place: &ShellPlace, env: &dyn Env) -> bool {
    let root = resolve(&place.project);
    if !folder.starts_with(&root) {
        return false;
    }
    let changes = root.join(".joinery");
    if folder.starts_with(&changes) {
        let allowed = stage_id(&env.get(STAGE_ENV).unwrap_or_default());
        if allowed.is_empty() {
            return false;
        }
        let mine = changes.join("transactions").join(allowed);
        if !folder.starts_with(&mine) {
            return false;
        }
    }
    let mut probe = folder.to_path_buf();
    while probe != root {
        let git = probe.join(".git");
        if git.exists() || git.symlink_metadata().is_ok() {
            return false;
        }
        if !probe.pop() {
            break;
        }
    }
    true
}

fn git_where(
    args: &[String],
    here: Option<&Path>,
    place: Option<&ShellPlace>,
    env: &dyn Env,
) -> bool {
    let options = git_value_options(args);
    let Some(place) = place else {
        return here.is_some() && options.is_empty();
    };
    let Some(here) = here else {
        return false;
    };
    let mut folder = here.to_path_buf();
    for (name, value) in options {
        if !literal_path(&value) {
            return false;
        }
        let target = resolve(&folder.join(&value));
        match name.as_str() {
            "-C" => {
                folder = target;
                if !projects_own(&folder, place, env) {
                    return false;
                }
            }
            "--work-tree" => {
                if !projects_own(&target, place, env) {
                    return false;
                }
            }
            "--git-dir" => {
                if target != resolve(&place.project.join(".git")) {
                    return false;
                }
            }
            _ => return false,
        }
    }
    projects_own(&folder, place, env)
}

fn bare(words: &[String]) -> Vec<String> {
    words
        .iter()
        .filter(|w| !is_env_assignment(w))
        .cloned()
        .collect()
}

fn is_git(words: &[String]) -> bool {
    bare(words).first().is_some_and(|w| py_name(w) == "git")
}

fn git_elsewhere(segments: &[Vec<String>], place: Option<&ShellPlace>, env: &dyn Env) -> bool {
    let mut here: Option<PathBuf> = match place {
        Some(p) => Some(resolve(&p.cwd)),
        None => Some(PathBuf::from(".")),
    };
    for words in segments {
        let b = bare(words);
        if b.first().is_some_and(|w| py_name(w) == "cd") {
            let targets: Vec<&String> = b[1..].iter().filter(|w| !w.starts_with('-')).collect();
            here = match (&place, &here) {
                (Some(_), Some(h)) if targets.len() == 1 && literal_path(targets[0]) => {
                    Some(resolve(&h.join(targets[0])))
                }
                _ => None,
            };
        }
        if is_git(words) && reads(words) && !git_where(&b[1..], here.as_deref(), place, env) {
            return true;
        }
    }
    false
}

fn has_redirection_or_substitution(inner: &str) -> bool {
    let text = inner.replace("&&", "");
    let chars: Vec<char> = text.chars().collect();
    chars.iter().enumerate().any(|(i, c)| {
        matches!(c, '<' | '>' | '`')
            || (*c == '$' && chars.get(i + 1) == Some(&'('))
            || (*c == '&' && chars.get(i + 1) != Some(&'&'))
    })
}

fn slashed(inner: &str) -> String {
    let chars: Vec<char> = inner.chars().collect();
    chars
        .iter()
        .enumerate()
        .map(|(i, c)| {
            if *c == '\\' && !matches!(chars.get(i + 1), Some('\r') | Some('\n')) {
                '/'
            } else {
                *c
            }
        })
        .collect()
}

/// `not_read_only(command, place)`: why it isn't known to only read ("" when it is).
pub fn not_read_only(command: &str, place: Option<&ShellPlace>, env: &dyn Env) -> String {
    let inner = harmless_redirect()
        .replace_all(&unwrap(command), " ")
        .into_owned();
    if has_redirection_or_substitution(&inner) {
        return "a redirection or substitution".into();
    }
    let Some(segments) = simple_commands(&inner) else {
        return "a command Joinery can't parse".into();
    };
    let elsewhere = "`git` outside the project's own repository";
    if git_elsewhere(&segments, place, env) {
        return elsewhere.into();
    }
    if inner.contains('\\') && segments.iter().any(|w| is_git(w)) {
        match simple_commands(&slashed(&inner)) {
            Some(separated) if !git_elsewhere(&separated, place, env) => {}
            _ => return elsewhere.into(),
        }
    }
    for words in &segments {
        if !reads(words) {
            let program = words
                .iter()
                .find(|w| !is_env_assignment(w))
                .cloned()
                .unwrap_or_else(|| words.first().cloned().unwrap_or_default());
            let name = py_name(&program);
            if name == "git" {
                let at = words
                    .iter()
                    .position(|w| *w == program)
                    .map(|i| i + 1)
                    .unwrap_or(words.len());
                return match git_subcommand(&words[at..]) {
                    Some(sub) => format!("`git {sub}`"),
                    None => "`git` with those options".into(),
                };
            }
            return format!("`{name}`");
        }
    }
    String::new()
}

/// `read_only_command(command, place)`.
pub fn read_only_command(command: &str, place: Option<&ShellPlace>, env: &dyn Env) -> bool {
    not_read_only(command, place, env).is_empty()
}

/// `unknown_reader(command, place)`.
pub fn unknown_reader(command: &str, place: Option<&ShellPlace>, env: &dyn Env) -> String {
    let why = not_read_only(command, place, env);
    if why.is_empty() {
        return why;
    }
    format!(
        "This agent only reads: {why} isn't a command Joinery knows only reads \
(cat, ls, rg, stat, git log/diff/show and other plain readers are)."
    )
}

const WRITERS: &[&str] = &[
    "write",
    "edit",
    "multiedit",
    "notebookedit",
    "apply_patch",
    "write_file",
    "replace",
    "patch",
    "task",
    "agent",
];

/// `native_writer(native)`.
pub fn native_writer(native: &str) -> bool {
    WRITERS.contains(&native.to_lowercase().as_str())
}

pub const NO_DRIVING: &str =
    "This agent may look at the running game (inspect_game) but not play it: the \
project doesn't let this role send input ([agents] game_input_roles).";

/// `refusal(role)`.
pub fn refusal(role: &str) -> String {
    match role {
        "reviewer" => "The reviewer only reads. Report what you found with report_review; \
the author agent makes the fixes and the user decides."
            .into(),
        "debugger" => "The debugger only reads and reproduces offline. Report the cause and the \
fix with report_diagnosis; a worker makes the change."
            .into(),
        "playtester" => "The playtester only plays and reads. Call playtest, then write your \
report; Journeyman makes the fixes the user asks for."
            .into(),
        "designer" => "The design check only reads. Report each finding with its evidence \
through report_design; Journeyman makes the fixes the user asks for."
            .into(),
        "accessibility" | "performance" => format!(
            "The {role} agent only reads. Write the fix as your reply; a worker \
makes the change and the user reviews it."
        ),
        "sound-designer" => {
            "The sound designer only listens and reads. Call sound_audit, then write \
your report; Joinery makes the sounds as reviewed changes."
                .into()
        }
        _ => "This agent's role can't make that call.".into(),
    }
}

/// The call `role_violation` judges.
pub struct RoleCall<'a> {
    pub kind: &'a str,
    pub server: &'a str,
    pub tool: &'a str,
    pub command: &'a str,
    pub native: &'a str,
    pub arguments: &'a Map<String, Value>,
    pub project: Option<&'a Path>,
    pub place: Option<ShellPlace>,
}

/// `role_violation(...)`: what `role` may not do, beyond Rule Zero.
pub fn role_violation(
    role: &str,
    call: RoleCall<'_>,
    env: &dyn Env,
) -> Result<Option<Verdict>, String> {
    let role = if role.is_empty() { "lead" } else { role };
    if !known_role(role) {
        return Ok(Some(Verdict::deny(format!(
            "Unknown agent role {}.",
            joinery_protocol::py::str_repr(role)
        ))));
    }
    let registry = call.server.replace('_', "-") == "joinery-registry";
    if !spec(role)?.read_only {
        if call.kind == "mcp" && registry && !registry_allowed(role, call.tool, env)? {
            let reason = if [PROPOSE_TODO, TODO_STEP].contains(&call.tool) {
                "A task works without a to-do of its own; do the work."
            } else if LEAD_ONLY.contains(&call.tool) {
                "A task can't start further tasks; do this part yourself."
            } else {
                "That tool belongs to another agent role."
            };
            return Ok(Some(Verdict::deny(reason)));
        }
        return Ok(None);
    }
    match call.kind {
        "mcp" => {
            if registry {
                if registry_allowed(role, call.tool, env)? {
                    return Ok(None);
                }
                if call.tool == DRIVE_GAME {
                    return Ok(if may_drive(role, call.project)? {
                        None
                    } else {
                        Some(Verdict::deny(NO_DRIVING))
                    });
                }
                let get = |k: &str| match call.arguments.get(k) {
                    None => String::new(),
                    some => joinery_protocol::py::str_of(some),
                };
                if CALL_TOOLS.contains(&call.tool) && read_only(&get("server"), &get("tool")) {
                    return Ok(None);
                }
            }
            Ok(Some(Verdict::deny(refusal(role))))
        }
        "bash" => {
            let place = call.place.or_else(|| {
                call.project.map(|p| ShellPlace {
                    cwd: p.to_path_buf(),
                    project: p.to_path_buf(),
                })
            });
            let why = unknown_reader(call.command, place.as_ref(), env);
            Ok(if why.is_empty() {
                None
            } else {
                Some(Verdict::deny(format!("{} {why}", refusal(role))))
            })
        }
        "fetch" => Ok(Some(Verdict::deny(
            "Read-only agents work offline; no web access.",
        ))),
        _ => Ok(native_writer(call.native).then(|| Verdict::deny(refusal(role)))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::env::MapEnv;

    #[test]
    fn plain_readers_read_and_writers_do_not() {
        let env = MapEnv::default();
        for c in [
            "ls -la",
            "rg 'a|b' src",
            "cat a | head -n 5",
            "sed -n 1,80p x",
            "ls x 2>/dev/null",
            "LC_ALL=C grep x y",
        ] {
            assert!(read_only_command(c, None, &env), "{c}");
        }
        for (c, why) in [
            ("rm -rf x", "`rm`"),
            ("ls > x", "a redirection or substitution"),
            ("echo $(id)", "a redirection or substitution"),
            ("sed -i s/a/b/ x", "`sed`"),
            ("git push", "`git push`"),
            ("sleep 1 &", "a redirection or substitution"),
            ("PAGER=x git log", "`git log`"),
        ] {
            assert_eq!(not_read_only(c, None, &env), why, "{c}");
        }
        assert!(read_only_command("bash -lc 'ls -la'", None, &env));
    }

    #[test]
    fn git_reads_only_the_projects_own_repository() {
        let env = MapEnv::default();
        let dir = tempfile::tempdir().unwrap();
        let project = resolve(dir.path());
        std::fs::create_dir_all(project.join("sub/.git")).unwrap();
        let place = ShellPlace {
            cwd: project.clone(),
            project: project.clone(),
        };
        assert!(read_only_command("git status", Some(&place), &env));
        assert!(!read_only_command("cd sub && git log", Some(&place), &env));
        assert!(!read_only_command("git -C /tmp log", Some(&place), &env));
    }

    #[test]
    fn read_only_roles_reach_audited_reads_only() {
        let env = MapEnv::default();
        let none = Map::new();
        let call = |tool: &'static str, kind: &'static str| RoleCall {
            kind,
            server: "joinery-registry",
            tool,
            command: "",
            native: "",
            arguments: &none,
            project: None,
            place: None,
        };
        assert!(
            role_violation("reviewer", call("report_review", "mcp"), &env)
                .unwrap()
                .is_none()
        );
        assert!(
            role_violation("reviewer", call("submit_for_review", "mcp"), &env)
                .unwrap()
                .is_some()
        );
        assert!(role_violation("worker", call("start_task", "mcp"), &env)
            .unwrap()
            .is_some());
        assert!(role_violation("lead", call("start_task", "mcp"), &env)
            .unwrap()
            .is_none());
        assert!(role_violation("nobody", call("x", "mcp"), &env)
            .unwrap()
            .is_some());
    }
}
