//! Rule Zero and the tool gate: a port of `joinery/hook.py` and everything it calls.
//!
//! Each module mirrors one Python module and keeps its name. The data the policy
//! judges by (`policy/denylist.toml`, `policy/preferred_tools.toml`, a project's
//! `joinery.toml`, its generative approvals) is read from the same files at run
//! time, never copied into this crate.

pub mod approval;
pub mod catalog;
pub mod env;
pub mod hook;
pub mod notify;
pub mod policy;
pub mod pyre;
pub mod read_access;
pub mod read_budget;
pub mod roles;
pub mod root;
pub mod shell_words;
pub mod shlex;
pub mod stage_access;
pub mod tool_names;
pub mod urlparse;
pub mod verdict;

pub use verdict::{Severity, Verdict};
