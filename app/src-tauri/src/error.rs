//! Errors returned to the UI.
//!
//! Most are plain strings. A command that failed (`Failed`) goes to the UI as an
//! object, `{message, command, code, stderr}`, so the UI can show one short line
//! and keep the rest for its Details sheet (src/lib/errors.ts), never dumping
//! stderr or usage text into a toast.

use serde::{Serialize, Serializer};

/// A command that ran and failed: what was run, how it ended and what it said.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CommandFailure {
    /// One short human line.
    pub message: String,
    /// The command as typed, e.g. `joinery launch --project /games/x`.
    pub command: String,
    /// The exit code; None when it was killed or never started.
    pub code: Option<i32>,
    /// What it printed on stderr (capped), for the Details sheet.
    pub stderr: String,
}

/// The most stderr kept for the Details sheet.
pub const STDERR_CAP: usize = 64 * 1024;

/// The last `cap` bytes of `text` (on a character boundary).
pub fn tail(text: &str, cap: usize) -> String {
    if text.len() <= cap {
        return text.to_owned();
    }
    let mut start = text.len() - cap;
    while !text.is_char_boundary(start) {
        start += 1;
    }
    format!("…{}", &text[start..])
}

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("{0}")]
    Project(String),
    #[error("{0}")]
    Cli(String),
    #[error("{}", .0.message)]
    Failed(Box<CommandFailure>),
    #[error("{0}")]
    Host(String),
    #[error(transparent)]
    Frame(#[from] joinery_protocol::FrameError),
}

impl AppError {
    pub fn failed(message: impl Into<String>, command: impl Into<String>, code: Option<i32>, stderr: &str) -> Self {
        Self::Failed(Box::new(CommandFailure {
            message: message.into(),
            command: command.into(),
            code,
            stderr: tail(stderr.trim_end(), STDERR_CAP),
        }))
    }
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Failed(f) => f.serialize(serializer),
            other => serializer.serialize_str(&other.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_failed_command_goes_to_the_ui_as_an_object_and_the_rest_as_strings() {
        let e = AppError::failed("`joinery launch` didn't finish.", "joinery launch --editor", Some(2), "usage: joinery launch\nerror: unrecognized arguments: --editor\n");
        assert_eq!(e.to_string(), "`joinery launch` didn't finish.");
        let v = serde_json::to_value(&e).unwrap();
        assert_eq!(v["command"], "joinery launch --editor");
        assert_eq!(v["code"], 2);
        assert_eq!(v["stderr"], "usage: joinery launch\nerror: unrecognized arguments: --editor");
        assert_eq!(serde_json::to_value(AppError::Cli("no".into())).unwrap(), "no");
    }

    #[test]
    fn long_stderr_keeps_its_end() {
        let text = format!("{}é{}", "a".repeat(10), "b".repeat(5));
        assert_eq!(tail(&text, 5), "…bbbbb");
        assert_eq!(tail(&text, 6), "…bbbbb"); // é is two bytes: the cut moves past it
        assert_eq!(tail("short", 64), "short");
    }
}
