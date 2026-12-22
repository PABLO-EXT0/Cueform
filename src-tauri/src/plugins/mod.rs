pub mod bootstrap;
pub mod data;
#[cfg(not(target_os = "android"))]
pub mod desktop_ytdlp;
pub mod host;
pub mod import;
pub mod js;
pub mod matcher;
pub mod oauth;
pub mod scrobble;
pub mod store;
pub mod url_guard;

pub use host::PluginHost;
pub use matcher::TrackMatcher;
