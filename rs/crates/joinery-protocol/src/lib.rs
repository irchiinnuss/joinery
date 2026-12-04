//! Shared wire formats for the Rust port of Joinery.
//!
//! Everything here mirrors a Python behaviour the frozen contracts depend on:
//! `json.dumps` output (separators, `ensure_ascii`, float `repr`), Python value
//! semantics for loosely typed payload fields, the supported agents
//! (`joinery/agents.py`) and the hook's stdout payloads (`joinery/hook.py`).
//!
//! The chat host's line protocol (`joinery chat`, bridge/stdio.py) is in
//! [`messages`] and [`framing`]: newline-delimited JSON, one object with a
//! `"kind"` per line, at most [`MAX_LINE`] bytes. The typed messages mirror
//! `bridge/protocol.py`; every other kind the host sends (connection, notice,
//! progress, ...) passes through as raw JSON so no event is dropped.

pub mod agents;
pub mod framing;
pub mod hook_io;
pub mod messages;
pub mod py;
pub mod pyjson;

pub use framing::{encode, Frame, FrameError, LineDecoder, MAX_LINE};
pub use messages::{
    AssetProgress, Done, EditorAction, Execution, HostEvent, Incoming, Message, MessageDelta,
    ModelChoice, Models, Preview, Selection, Step, ToolActivity, Trail, UiMessage, UiPrompt, Usage,
};

#[cfg(feature = "async")]
pub use framing::read_frames;
pub mod fsio;
pub mod paths;
