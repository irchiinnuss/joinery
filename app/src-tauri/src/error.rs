//! Errors returned to the UI as plain strings.

use serde::{Serialize, Serializer};

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("{0}")]
    Project(String),
    #[error("{0}")]
    Cli(String),
    #[error("{0}")]
    Host(String),
    #[error(transparent)]
    Frame(#[from] joinery_protocol::FrameError),
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}
