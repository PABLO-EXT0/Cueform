use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Standard error type returned by all Cueform plugins and plugin-host operations.
#[derive(Debug, Error, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "message", rename_all = "snake_case")]
pub enum PluginError {
    #[error("plugin not found: {0}")]
    NotFound(String),

    #[error("plugin is disabled: {0}")]
    Disabled(String),

    #[error("plugin does not support capability: {0}")]
    UnsupportedCapability(String),

    #[error("unsupported operation: {0}")]
    Unsupported(String),

    #[error("permission denied: {0}")]
    PermissionDenied(String),

    #[error("authentication required: {0}")]
    AuthRequired(String),

    #[error("network error: {0}")]
    Network(String),

    /// A short, transient timeout (a single sub-step); callers may retry once.
    #[error("timed out: {0}")]
    Timeout(String),

    /// The operation's overall deadline elapsed. Final: callers must NOT retry.
    #[error("timed out (deadline exceeded): {0}")]
    DeadlineExceeded(String),

    #[error("rate limited by upstream service")]
    RateLimited,

    #[error("invalid plugin manifest: {0}")]
    InvalidManifest(String),

    #[error("internal plugin error: {0}")]
    Internal(String),
}

pub type PluginResult<T> = Result<T, PluginError>;
