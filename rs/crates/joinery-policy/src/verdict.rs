//! `joinery.policy.Severity` and `Verdict`.

/// How hard a refusal lands.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Severity {
    /// Rule Zero violation: halt the turn and tell the user.
    Stop,
    /// Not available here: refuse the call, the turn continues.
    Deny,
    /// Refused like a deny, only to point at a better way.
    Redirect,
}

impl Severity {
    pub fn as_str(self) -> &'static str {
        match self {
            Severity::Stop => "stop",
            Severity::Deny => "deny",
            Severity::Redirect => "redirect",
        }
    }
}

/// A refusal: why, how hard, and for a generative stop the target an approval names.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Verdict {
    pub severity: Severity,
    pub reason: String,
    pub target: String,
}

impl Verdict {
    pub fn new(severity: Severity, reason: impl Into<String>) -> Self {
        Verdict {
            severity,
            reason: reason.into(),
            target: String::new(),
        }
    }

    pub fn stop(reason: impl Into<String>, target: impl Into<String>) -> Self {
        Verdict {
            severity: Severity::Stop,
            reason: reason.into(),
            target: target.into(),
        }
    }

    pub fn deny(reason: impl Into<String>) -> Self {
        Verdict::new(Severity::Deny, reason)
    }

    pub fn redirect(reason: impl Into<String>) -> Self {
        Verdict::new(Severity::Redirect, reason)
    }
}
