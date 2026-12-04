//! The commands a shell line actually runs, as argument lists (`joinery/shell_words.py`).
//!
//! The parser works on characters, as Python indexes a `str`, so every slice and
//! offset lines up with the Python original.

use std::collections::BTreeSet;
use std::sync::OnceLock;

const MAX_DEPTH: usize = 8;

const WRAPPERS: &[&str] = &[
    "sudo",
    "doas",
    "env",
    "nohup",
    "time",
    "command",
    "builtin",
    "exec",
    "nice",
    "ionice",
    "timeout",
    "gtimeout",
    "setsid",
    "stdbuf",
    "caffeinate",
    "chronic",
    "watch",
    "xargs",
    "flock",
    "unbuffer",
    "arch",
];
const VALUE_FIRST: &[&str] = &["timeout", "gtimeout", "flock"];
const RUNNERS: &[&str] = &[
    "uv", "poetry", "pipx", "pdm", "hatch", "rye", "pixi", "conda",
];
const SHELLS: &[&str] = &["sh", "bash", "zsh", "dash", "ksh", "fish", "ash"];
const KEYWORDS: &[&str] = &[
    "if", "then", "else", "elif", "fi", "do", "done", "while", "until", "!", "{", "}", "esac",
    "time", "coproc",
];
const JOINS: &[&str] = &["|", "&&", "||", ";"];
const RUNNER_VALUED: &[&str] = &[
    "--with",
    "--from",
    "--python",
    "-p",
    "--project",
    "--directory",
    "--env-file",
    "--package",
    "-w",
    "--with-requirements",
    "--group",
    "--extra",
    "--index",
    "-n",
    "--name",
    "-e",
    "--environment",
    "--spec",
];

fn valued(name: &str) -> &'static [&'static str] {
    match name {
        "sudo" => &["-u", "-g", "-C", "-p", "-h", "-U", "-r", "-t", "-D", "-R"],
        "doas" => &["-u", "-C"],
        "env" => &["-u", "-C", "-P", "--unset", "--chdir"],
        "nice" => &["-n", "--adjustment"],
        "ionice" => &["-c", "-n", "-p", "-P", "-u"],
        "timeout" | "gtimeout" => &["-s", "-k", "--signal", "--kill-after"],
        "stdbuf" => &["-i", "-o", "-e"],
        "xargs" => &["-I", "-L", "-n", "-P", "-d", "-s", "-E", "-a", "-J", "-R"],
        "flock" => &["-w", "-E", "--timeout", "--conflict-exit-code"],
        "watch" => &["-n", "-d", "--interval", "--differences"],
        "arch" => &["-arch"],
        _ => &[],
    }
}

/// The line doesn't parse as shell (an unterminated quote, say).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShellParseError(pub String);

/// Python raised something other than `ShellParseError` here (an `IndexError`
/// on a wrapper with nothing left to run): callers must not fall back on it.
pub const INTERNAL: &str = "list index out of range";

impl ShellParseError {
    pub fn internal(&self) -> bool {
        self.0 == INTERNAL
    }
}

fn err<T>(message: impl Into<String>) -> Result<T, ShellParseError> {
    Err(ShellParseError(message.into()))
}

#[derive(Default, Clone, Debug)]
struct Command {
    words: Vec<String>,
    stdin: Vec<String>,
    pipeline: usize,
    id: usize,
}

/// `/usr/bin/Butler.exe` -> `butler`: the bare, lower-cased program name.
pub fn program_name(word: &str) -> String {
    let posix = joinery_protocol::paths::py_name(word);
    // PureWindowsPath(...).name: split on both separators, drop a drive.
    let windows = posix.rsplit(['\\', '/']).next().unwrap_or("").to_string();
    let windows = match windows.find(':') {
        Some(i)
            if i == 1
                && windows
                    .chars()
                    .next()
                    .is_some_and(|c| c.is_ascii_alphabetic()) =>
        {
            windows[2..].to_string()
        }
        _ => windows,
    };
    let name = windows.to_lowercase();
    for suffix in [".exe", ".cmd", ".bat"] {
        if let Some(stripped) = name.strip_suffix(suffix) {
            return stripped.to_string();
        }
    }
    name
}

fn assignment(word: &str) -> bool {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"\A[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=").unwrap())
        .is_match(word)
}

/// Every argument list the shell line would run.
pub fn invocations(command: &str) -> Result<Vec<Vec<String>>, ShellParseError> {
    let mut found = Vec::new();
    collect(command, 0, &mut found)?;
    Ok(found)
}

fn parse_simple(command: &str) -> Option<Vec<Command>> {
    let mut parser = Parser::new(command);
    let (commands, nested) = parser.parse().ok()?;
    if !nested.is_empty()
        || parser
            .operators
            .iter()
            .any(|op| !JOINS.contains(&op.as_str()))
        || commands.iter().any(|c| !c.stdin.is_empty())
    {
        return None;
    }
    Some(commands)
}

/// `command`'s commands as words when it is only simple commands joined by
/// `&&`, `||`, `;`, `|` or newlines; None otherwise.
pub fn simple_commands(command: &str) -> Option<Vec<Vec<String>>> {
    parse_simple(command).map(|cs| cs.into_iter().map(|c| c.words).collect())
}

/// `command`'s pipelines in order, each its commands as words.
pub fn pipelines(command: &str) -> Option<Vec<Vec<Vec<String>>>> {
    let commands = parse_simple(command)?;
    let mut grouped: Vec<(usize, Vec<Vec<String>>)> = Vec::new();
    for item in commands {
        match grouped.iter_mut().find(|(p, _)| *p == item.pipeline) {
            Some((_, list)) => list.push(item.words),
            None => grouped.push((item.pipeline, vec![item.words])),
        }
    }
    Some(grouped.into_iter().map(|(_, l)| l).collect())
}

fn collect(
    source: &str,
    depth: usize,
    found: &mut Vec<Vec<String>>,
) -> Result<(), ShellParseError> {
    if depth > MAX_DEPTH {
        return err("nested too deeply");
    }
    let (commands, nested) = Parser::new(source).parse()?;
    for text in &nested {
        collect(text, depth + 1, found)?;
    }
    for (index, cmd) in commands.iter().enumerate() {
        let words = strip_prefix(&cmd.words);
        if !words.is_empty() {
            views(&words, depth, found)?;
        }
        if !reads_script(&words) {
            continue;
        }
        for body in &cmd.stdin {
            collect(body, depth + 1, found)?;
        }
        for earlier in &commands[..index] {
            if earlier.pipeline != cmd.pipeline {
                continue;
            }
            for body in &earlier.stdin {
                collect(body, depth + 1, found)?;
            }
            let upstream = strip_prefix(&earlier.words);
            if upstream.len() > 1 {
                collect(&upstream[1..].join(" "), depth + 1, found)?;
            }
        }
    }
    Ok(())
}

fn reads_script(words: &[String]) -> bool {
    if words.is_empty() || !SHELLS.contains(&program_name(&words[0]).as_str()) {
        return false;
    }
    if shell_script(words).is_some() {
        return false;
    }
    !words[1..]
        .iter()
        .any(|w| !(w.starts_with('-') || w.starts_with('+')))
}

fn strip_prefix(words: &[String]) -> Vec<String> {
    let mut i = 0;
    while i < words.len() && (KEYWORDS.contains(&words[i].as_str()) || assignment(&words[i])) {
        i += 1;
    }
    words[i..].to_vec()
}

fn shell_script(words: &[String]) -> Option<String> {
    for (i, word) in words.iter().enumerate().skip(1) {
        if word == "--" {
            return None;
        }
        if word.starts_with('-') && !word.starts_with("--") && word[1..].contains('c') {
            return Some(words.get(i + 1).cloned().unwrap_or_default());
        }
        if !(word.starts_with('-') || word.starts_with('+')) {
            return None;
        }
    }
    None
}

fn python_name(name: &str) -> bool {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"\A(?:python(?:\d+(?:\.\d+)?)?|py)\z").unwrap())
        .is_match(name)
}

fn views(
    words: &[String],
    depth: usize,
    found: &mut Vec<Vec<String>>,
) -> Result<(), ShellParseError> {
    found.push(words.to_vec());
    let name = program_name(&words[0]);
    let args = &words[1..];
    if SHELLS.contains(&name.as_str()) {
        if let Some(script) = shell_script(words) {
            if !script.is_empty() {
                collect(&script, depth + 1, found)?;
            }
        }
        return Ok(());
    }
    if name == "eval" {
        return collect(&args.join(" "), depth + 1, found);
    }
    if name == "find" || name == "fd" {
        for (i, arg) in args.iter().enumerate() {
            if ["-exec", "-execdir", "-ok", "-okdir", "-x", "-X", "--exec"].contains(&arg.as_str())
            {
                let rest = &args[i + 1..];
                let end = rest
                    .iter()
                    .position(|w| w == ";" || w == "\\;" || w == "+")
                    .unwrap_or(rest.len());
                if end > 0 {
                    let inner = strip_prefix(&rest[..end]);
                    if inner.is_empty() {
                        return err(INTERNAL);
                    }
                    views(&inner, depth + 1, found)?;
                }
            }
        }
        return Ok(());
    }
    let mut inner: Option<Vec<String>> = None;
    if WRAPPERS.contains(&name.as_str()) {
        let mut rest = after_options(args, valued(&name), name == "env");
        if !rest.is_empty() && VALUE_FIRST.contains(&name.as_str()) {
            rest = rest[1..].to_vec();
        }
        inner = Some(rest);
    } else if RUNNERS.contains(&name.as_str()) {
        let rest = after_options(args, RUNNER_VALUED, false);
        if rest
            .first()
            .is_some_and(|w| w == "run" || w == "exec" || w == "x")
        {
            inner = Some(after_options(&rest[1..], RUNNER_VALUED, false));
        } else if rest.len() >= 2 && rest[0] == "tool" && rest[1] == "run" {
            inner = Some(after_options(&rest[2..], RUNNER_VALUED, false));
        }
    } else if name == "rtk" {
        inner = Some(if args.first().is_some_and(|a| a == "proxy") {
            args[1..].to_vec()
        } else {
            args.to_vec()
        });
    } else if ["uvx", "npx", "pnpx", "bunx"].contains(&name.as_str()) {
        inner = Some(after_options(args, RUNNER_VALUED, false));
    } else if python_name(&name) {
        let rest = after_options(args, &["-W", "-X", "-c"], false);
        if let Some(m) = args.iter().position(|a| a == "-m") {
            if m + 1 < args.len() {
                inner = Some(args[m + 1..].to_vec());
            } else if !args.iter().any(|a| a == "-c") {
                inner = Some(rest);
            }
        } else if !args.iter().any(|a| a == "-c") {
            inner = Some(rest);
        }
    }
    if let Some(inner) = inner {
        if inner.len() == 1 && inner[0].chars().any(|c| " \t;&|".contains(c)) {
            collect(&inner[0], depth + 1, found)?;
        } else if !inner.is_empty() {
            let stripped = strip_prefix(&inner);
            if stripped.is_empty() {
                return err(INTERNAL);
            }
            views(&stripped, depth + 1, found)?;
        }
    }
    Ok(())
}

fn after_options(args: &[String], valued: &[&str], env: bool) -> Vec<String> {
    let mut i = 0;
    while i < args.len() {
        let arg = &args[i];
        if arg == "--" {
            i += 1;
            break;
        }
        if env && assignment(arg) {
            i += 1;
            continue;
        }
        if arg.starts_with('-') && arg.chars().count() > 1 {
            i += if valued.contains(&arg.as_str()) { 2 } else { 1 };
            continue;
        }
        break;
    }
    args.get(i..).map(<[String]>::to_vec).unwrap_or_default()
}

struct Pending {
    delimiter: String,
    strip_tabs: bool,
    quoted: bool,
    owner: usize,
}

struct Parser {
    src: Vec<char>,
    i: usize,
    commands: Vec<Command>,
    nested: Vec<String>,
    pipeline: usize,
    operators: BTreeSet<String>,
    current: Command,
    next_id: usize,
    pending: Vec<Pending>,
    orphans: Vec<Command>,
}

fn chars_str(chars: &[char]) -> String {
    chars.iter().collect()
}

impl Parser {
    fn new(source: &str) -> Self {
        let src = source.replace("\\\r\n", "").replace("\\\n", "");
        Parser {
            src: src.chars().collect(),
            i: 0,
            commands: Vec::new(),
            nested: Vec::new(),
            pipeline: 0,
            operators: BTreeSet::new(),
            current: Command::default(),
            next_id: 1,
            pending: Vec::new(),
            orphans: Vec::new(),
        }
    }

    fn starts_with(&self, at: usize, text: &str) -> bool {
        text.chars()
            .enumerate()
            .all(|(offset, c)| self.src.get(at + offset) == Some(&c))
    }

    fn parse(&mut self) -> Result<(Vec<Command>, Vec<String>), ShellParseError> {
        while self.i < self.src.len() {
            let ch = self.src[self.i];
            if ch == '\n' {
                self.i += 1;
                self.end_command(false);
                self.read_heredocs()?;
            } else if ch == ' ' || ch == '\t' || ch == '\r' {
                self.i += 1;
            } else if ch == '#' {
                match self.src[self.i..].iter().position(|&c| c == '\n') {
                    Some(off) => self.i += off,
                    None => self.i = self.src.len(),
                }
            } else if self.starts_with(self.i, "|&")
                || (ch == '|' && self.src.get(self.i + 1) != Some(&'|'))
            {
                let op = if self.starts_with(self.i, "|&") {
                    "|&"
                } else {
                    "|"
                };
                self.operators.insert(op.into());
                self.i += op.len();
                self.end_command(true);
            } else if self.starts_with(self.i, "&&")
                || self.starts_with(self.i, "||")
                || self.starts_with(self.i, ";;")
            {
                self.operators
                    .insert(chars_str(&self.src[self.i..self.i + 2]));
                self.i += 2;
                self.end_command(false);
            } else if ch == ';'
                || ch == '('
                || ch == ')'
                || (ch == '&' && !self.starts_with(self.i, "&>"))
            {
                self.operators.insert(ch.to_string());
                self.i += 1;
                self.end_command(false);
            } else if self.starts_with(self.i, "<(") || self.starts_with(self.i, ">(") {
                self.operators
                    .insert(chars_str(&self.src[self.i..self.i + 2]));
                let word = self.word()?;
                self.current.words.push(word);
            } else if let Some(op) = self.redirect_at(self.i) {
                self.operators.insert("redirect".into());
                self.redirect(&op)?;
            } else {
                let start = self.i;
                let word = self.word()?;
                self.current.words.push(word);
                if self.i == start {
                    return err(format!(
                        "unexpected {}",
                        joinery_protocol::py::str_repr(&ch.to_string())
                    ));
                }
            }
        }
        self.end_command(false);
        self.pending.clear();
        Ok((
            std::mem::take(&mut self.commands),
            std::mem::take(&mut self.nested),
        ))
    }

    /// `_REDIRECT.match(src, i)`.
    fn redirect_at(&self, at: usize) -> Option<String> {
        const OPS: [&str; 12] = [
            "<<<", "<<-", "<<", ">>", ">|", "<>", "<&", ">&", "&>>", "&>", "<", ">",
        ];
        let op_at = |j: usize| {
            OPS.iter()
                .find(|op| self.starts_with(j, op))
                .map(|s| s.to_string())
        };
        // Optional prefix: digits, or {name}.
        let mut j = at;
        while j < self.src.len() && self.src[j].is_ascii_digit() {
            j += 1;
        }
        let digit_prefix = j > at;
        if digit_prefix {
            if let Some(op) = op_at(j) {
                return Some(chars_str(&self.src[at..j]) + &op);
            }
        } else if self.src.get(at) == Some(&'{') {
            let mut k = at + 1;
            if self
                .src
                .get(k)
                .is_some_and(|c| c.is_ascii_alphabetic() || *c == '_')
            {
                k += 1;
                while self.src.get(k).is_some_and(|c| crate::pyre::is_word(*c)) {
                    k += 1;
                }
                if self.src.get(k) == Some(&'}') {
                    if let Some(op) = op_at(k + 1) {
                        return Some(chars_str(&self.src[at..=k]) + &op);
                    }
                }
            }
        }
        op_at(at)
    }

    fn end_command(&mut self, piped: bool) {
        let pipeline = if piped {
            self.pipeline
        } else {
            self.pipeline + 1
        };
        let id = self.next_id;
        self.next_id += 1;
        let fresh = Command {
            pipeline,
            id,
            ..Command::default()
        };
        let done = std::mem::replace(&mut self.current, fresh);
        if !done.words.is_empty() || !done.stdin.is_empty() {
            self.commands.push(done);
        } else if self.pending.iter().any(|p| p.owner == done.id) {
            self.orphans.push(done);
        }
        if !piped {
            self.pipeline += 1;
        }
    }

    fn redirect(&mut self, op: &str) -> Result<(), ShellParseError> {
        self.i += op.chars().count();
        let mut bare = op
            .trim_start_matches(|c: char| c.is_ascii_digit())
            .to_string();
        if bare.starts_with('{') {
            if let Some(close) = bare.find('}') {
                bare = bare[close + 1..].to_string();
            }
        }
        if bare == ">&" || bare == "<&" {
            // \d+-?|-
            let mut j = self.i;
            while j < self.src.len() && self.src[j].is_ascii_digit() {
                j += 1;
            }
            if j > self.i {
                if self.src.get(j) == Some(&'-') {
                    j += 1;
                }
                self.i = j;
                return Ok(());
            }
            if self.src.get(self.i) == Some(&'-') {
                self.i += 1;
                return Ok(());
            }
        }
        while self.i < self.src.len() && (self.src[self.i] == ' ' || self.src[self.i] == '\t') {
            self.i += 1;
        }
        if self.i >= self.src.len() || "\n;|&()".contains(self.src[self.i]) {
            return err(format!("{op} has no target"));
        }
        let start = self.i;
        let target = self.word()?;
        if bare == "<<" || bare == "<<-" {
            let raw = &self.src[start..self.i];
            let quoted = raw.iter().any(|c| *c == '\'' || *c == '"' || *c == '\\');
            self.pending.push(Pending {
                delimiter: target,
                strip_tabs: bare == "<<-",
                quoted,
                owner: self.current.id,
            });
        } else if bare == "<<<" {
            self.current.stdin.push(target);
        }
        Ok(())
    }

    fn read_heredocs(&mut self) -> Result<(), ShellParseError> {
        let pending = std::mem::take(&mut self.pending);
        for item in pending {
            let mut lines: Vec<String> = Vec::new();
            while self.i < self.src.len() {
                let end = self.src[self.i..]
                    .iter()
                    .position(|&c| c == '\n')
                    .map(|o| self.i + o)
                    .unwrap_or(self.src.len());
                let line = chars_str(&self.src[self.i..end]);
                self.i = (end + 1).min(self.src.len());
                let check = if item.strip_tabs {
                    line.trim_start_matches('\t').to_string()
                } else {
                    line
                };
                if check == item.delimiter {
                    break;
                }
                lines.push(check);
            }
            let body = lines.join("\n");
            if let Some(owner) = self.commands.iter_mut().find(|c| c.id == item.owner) {
                owner.stdin.push(body.clone());
            } else if let Some(owner) = self.orphans.iter_mut().find(|c| c.id == item.owner) {
                owner.stdin.push(body.clone());
            } else if self.current.id == item.owner {
                self.current.stdin.push(body.clone());
            }
            if !item.quoted {
                self.substitutions(&body)?;
            }
        }
        Ok(())
    }

    fn substitutions(&mut self, text: &str) -> Result<(), ShellParseError> {
        let t: Vec<char> = text.chars().collect();
        let mut j = 0;
        while j < t.len() {
            if t[j] == '\\' {
                j += 2;
            } else if t[j] == '$' && t.get(j + 1) == Some(&'(') {
                let end = match_paren(&t, j + 2)?;
                self.nested.push(chars_str(&t[j + 2..end]));
                j = end + 1;
            } else if t[j] == '`' {
                let end = backtick_end(&t, j + 1)?;
                self.nested.push(unescape_backticks(&t[j + 1..end]));
                j = end + 1;
            } else {
                j += 1;
            }
        }
        Ok(())
    }

    fn word(&mut self) -> Result<String, ShellParseError> {
        let mut out = String::new();
        while self.i < self.src.len() {
            let ch = self.src[self.i];
            if " \t\r\n;|&()".contains(ch) {
                break;
            }
            if ch == '<' || ch == '>' {
                if self.src.get(self.i + 1) == Some(&'(') {
                    let end = match_paren(&self.src, self.i + 2)?;
                    self.nested.push(chars_str(&self.src[self.i + 2..end]));
                    out.push_str(&chars_str(&self.src[self.i..=end]));
                    self.i = end + 1;
                    continue;
                }
                break;
            }
            if ch == '\\' {
                if let Some(c) = self.src.get(self.i + 1) {
                    out.push(*c);
                }
                self.i += 2;
            } else if ch == '\'' {
                let Some(off) = self.src[self.i + 1..].iter().position(|&c| c == '\'') else {
                    return err("unterminated single quote");
                };
                let end = self.i + 1 + off;
                out.push_str(&chars_str(&self.src[self.i + 1..end]));
                self.i = end + 1;
            } else if ch == '"' {
                let text = self.double_quoted()?;
                out.push_str(&text);
            } else if ch == '$' && self.src.get(self.i + 1) == Some(&'\'') {
                let mut end = self.i + 2;
                while end < self.src.len() && self.src[end] != '\'' {
                    end += if self.src[end] == '\\' { 2 } else { 1 };
                }
                if end >= self.src.len() {
                    return err("unterminated $'' quote");
                }
                out.push_str(&chars_str(&self.src[self.i + 2..end]));
                self.i = end + 1;
            } else if ch == '$' && self.src.get(self.i + 1) == Some(&'(') {
                let text = self.dollar_paren()?;
                out.push_str(&text);
            } else if ch == '$' && self.src.get(self.i + 1) == Some(&'{') {
                let end = match_brace(&self.src, self.i + 2)?;
                out.push_str(&chars_str(&self.src[self.i..=end]));
                self.i = end + 1;
            } else if ch == '`' {
                let end = backtick_end(&self.src, self.i + 1)?;
                self.nested
                    .push(unescape_backticks(&self.src[self.i + 1..end]));
                out.push_str(&chars_str(&self.src[self.i..=end]));
                self.i = end + 1;
            } else {
                out.push(ch);
                self.i += 1;
            }
        }
        Ok(out)
    }

    fn dollar_paren(&mut self) -> Result<String, ShellParseError> {
        let start = self.i;
        let end = match_paren(&self.src, self.i + 2)?;
        self.nested.push(chars_str(&self.src[self.i + 2..end]));
        self.i = end + 1;
        Ok(chars_str(&self.src[start..self.i]))
    }

    fn double_quoted(&mut self) -> Result<String, ShellParseError> {
        self.i += 1;
        let mut out = String::new();
        while self.i < self.src.len() {
            let ch = self.src[self.i];
            if ch == '"' {
                self.i += 1;
                return Ok(out);
            }
            if ch == '\\' && self.i + 1 < self.src.len() {
                let next = self.src[self.i + 1];
                if "$`\"\\".contains(next) {
                    out.push(next);
                } else {
                    out.push(ch);
                    out.push(next);
                }
                self.i += 2;
            } else if ch == '$' && self.src.get(self.i + 1) == Some(&'(') {
                let text = self.dollar_paren()?;
                out.push_str(&text);
            } else if ch == '$' && self.src.get(self.i + 1) == Some(&'{') {
                let end = match_brace(&self.src, self.i + 2)?;
                out.push_str(&chars_str(&self.src[self.i..=end]));
                self.i = end + 1;
            } else if ch == '`' {
                let end = backtick_end(&self.src, self.i + 1)?;
                self.nested
                    .push(unescape_backticks(&self.src[self.i + 1..end]));
                out.push_str(&chars_str(&self.src[self.i..=end]));
                self.i = end + 1;
            } else {
                out.push(ch);
                self.i += 1;
            }
        }
        err("unterminated double quote")
    }
}

fn match_paren(src: &[char], mut i: usize) -> Result<usize, ShellParseError> {
    let mut depth = 1;
    while i < src.len() {
        let ch = src[i];
        if ch == '\\' {
            i += 2;
            continue;
        }
        if ch == '\'' {
            let Some(off) = src[i + 1..].iter().position(|&c| c == '\'') else {
                return err("unterminated single quote");
            };
            i = i + 1 + off + 1;
            continue;
        }
        if ch == '"' {
            i = skip_double(src, i + 1)?;
            continue;
        }
        if ch == '`' {
            i = backtick_end(src, i + 1)? + 1;
            continue;
        }
        if ch == '(' {
            depth += 1;
        } else if ch == ')' {
            depth -= 1;
            if depth == 0 {
                return Ok(i);
            }
        }
        i += 1;
    }
    err("unterminated $(")
}

fn skip_double(src: &[char], mut i: usize) -> Result<usize, ShellParseError> {
    while i < src.len() {
        let ch = src[i];
        if ch == '\\' {
            i += 2;
        } else if ch == '"' {
            return Ok(i + 1);
        } else if ch == '$' && src.get(i + 1) == Some(&'(') {
            i = match_paren(src, i + 2)? + 1;
        } else if ch == '`' {
            i = backtick_end(src, i + 1)? + 1;
        } else {
            i += 1;
        }
    }
    err("unterminated double quote")
}

fn match_brace(src: &[char], mut i: usize) -> Result<usize, ShellParseError> {
    let mut depth = 1;
    while i < src.len() {
        let ch = src[i];
        if ch == '\\' {
            i += 2;
            continue;
        }
        if ch == '{' {
            depth += 1;
        } else if ch == '}' {
            depth -= 1;
            if depth == 0 {
                return Ok(i);
            }
        }
        i += 1;
    }
    err("unterminated ${")
}

fn backtick_end(src: &[char], mut i: usize) -> Result<usize, ShellParseError> {
    while i < src.len() {
        if src[i] == '\\' {
            i += 2;
            continue;
        }
        if src[i] == '`' {
            return Ok(i);
        }
        i += 1;
    }
    err("unterminated backtick")
}

fn unescape_backticks(text: &[char]) -> String {
    let mut out = String::new();
    let mut i = 0;
    while i < text.len() {
        if text[i] == '\\' && i + 1 < text.len() && "$`\\".contains(text[i + 1]) {
            out.push(text[i + 1]);
            i += 2;
        } else {
            out.push(text[i]);
            i += 1;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn inv(c: &str) -> Vec<String> {
        invocations(c)
            .unwrap()
            .into_iter()
            .map(|a| a.join(" "))
            .collect()
    }

    #[test]
    fn finds_wrapped_and_nested_commands() {
        assert_eq!(
            inv("sudo pip install x"),
            ["sudo pip install x", "pip install x"]
        );
        assert_eq!(
            inv("echo $(joinery playtest)"),
            ["joinery playtest", "echo $(joinery playtest)"]
        );
        assert_eq!(inv("bash -c 'a b; c'"), ["bash -c a b; c", "a b", "c"]);
        assert_eq!(inv("uv run joinery x"), ["uv run joinery x", "joinery x"]);
        assert_eq!(inv("cat <<EOF\njoinery x\nEOF"), ["cat"]);
        assert_eq!(inv("bash <<EOF\njoinery x\nEOF"), ["bash", "joinery x"]);
        assert!(invocations("echo 'oops").is_err());
    }

    #[test]
    fn simple_commands_refuse_redirection() {
        assert_eq!(simple_commands("rg 'a|b' x && ls").unwrap().len(), 2);
        assert!(simple_commands("ls > x").is_none());
        assert!(simple_commands("ls &").is_none());
        assert_eq!(pipelines("cat a | rg x; head b").unwrap().len(), 2);
    }

    #[test]
    fn program_names() {
        assert_eq!(program_name("/usr/bin/Butler.exe"), "butler");
        assert_eq!(program_name("C:\\tools\\joinery.cmd"), "joinery");
    }
}
