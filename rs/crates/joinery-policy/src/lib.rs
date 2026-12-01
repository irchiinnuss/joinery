//! Rule Zero and the tool gate: a port of `joinery/hook.py` and everything it calls.
//!
//! Each module mirrors one Python module and keeps its name. The data the policy
//! judges by (`policy/denylist.toml`, `policy/preferred_tools.toml`, a project's
//! `joinery.toml`, its generative approvals) is read from the same files at run
//! time, never copied into this crate.
//!
//! **Not ported yet: add-ons (ADR 0097).** The Python gate reads a project's
//! installed add-ons (`joinery/addons.py`, `joinery/addon_guard.py`); this crate
//! does not, so it must not be wired in until it does. To port, with parity
//! tests against `tests/test_addons.py` and `tests/test_addon_guard.py`:
//!
//! - an active add-on's MCP server joins the allowed servers (`mcp_servers`);
//! - a generating tool any *installed* generative add-on declares stops, on an
//!   enabled server or not, **unless** that add-on is active: installed,
//!   enabled, and its stored manifest's SHA-256 matches `joinery.toml`. The
//!   user's install is their approval for the project (ADR 0097, 2026-12-01),
//!   so an active add-on's declared tools and exact declared hosts pass with no
//!   per-call stop (`allowed_generative_tools`, `allowed_generative_hosts`,
//!   `hook.without_addon_hosts`, `hook.addon_allows_url`). Off, removed or
//!   edited, they stop again and take ADR 0095's per-target approval;
//! - installed library add-ons' hosts join the asset-site stop (no target);
//! - `joinery addons install|remove|enable|disable|configure` is user-only, and
//!   no agent writes `[addons]` in `joinery.toml` or `.joinery/addons/`.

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
