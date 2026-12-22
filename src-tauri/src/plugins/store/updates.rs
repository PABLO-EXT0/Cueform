//! Semver comparison and update policy.

use std::cmp::Ordering;

use agmusic_plugin_api::{OAuthConfig, PluginCapability, PluginManifest, PluginPermissions};
use semver::Version;

use super::types::{IndexEntry, InstalledRecord, UpdateStatus};
use crate::error::{AppError, AppResult};

pub fn parse_version(v: &str) -> AppResult<Version> {
    Version::parse(v.trim().trim_start_matches('v'))
        .map_err(|e| AppError::InvalidInput(format!("invalid version `{v}`: {e}")))
}

/// Compares two semver strings.
pub fn compare_versions(a: &str, b: &str) -> AppResult<Ordering> {
    Ok(parse_version(a)?.cmp(&parse_version(b)?))
}

/// Lists permissions present in `new` but not granted by `old` (empty = no increase).
pub fn added_permissions(old: &PluginPermissions, new: &PluginPermissions) -> Vec<String> {
    let mut added = Vec::new();
    for host in &new.network {
        let h = host.trim().to_ascii_lowercase();
        if !old.network.iter().any(|o| o.trim().eq_ignore_ascii_case(&h)) {
            added.push(format!("network:{h}"));
        }
    }
    for (name, was, now) in [
        ("secrets", old.secrets, new.secrets),
        ("libraryRead", old.library_read, new.library_read),
        ("libraryWrite", old.library_write, new.library_write),
        ("playlistWrite", old.playlist_write, new.playlist_write),
        ("playbackControl", old.playback_control, new.playback_control),
    ] {
        if now && !was {
            added.push(name.to_string());
        }
    }
    added
}

fn capability_name(c: &PluginCapability) -> String {
    serde_json::to_value(c)
        .ok()
        .and_then(|v| v.as_str().map(str::to_string))
        .unwrap_or_default()
}

fn oauth_changes(old: Option<&OAuthConfig>, new: Option<&OAuthConfig>) -> Vec<String> {
    let Some(new) = new else { return Vec::new() };
    if old == Some(new) {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut push = |what: &str, value: &str| out.push(format!("oauth.{what}:{value}"));
    if old.is_none_or(|o| o.authorize_url != new.authorize_url) {
        push("authorizeUrl", &new.authorize_url);
    }
    if old.is_none_or(|o| o.token_url != new.token_url) {
        push("tokenUrl", &new.token_url);
    }
    if old.is_none_or(|o| o.scopes != new.scopes) {
        push("scopes", &new.scopes.join(" "));
    }
    if old.is_none_or(|o| o.client_id_setting != new.client_id_setting) {
        push("clientIdSetting", &new.client_id_setting);
    }
    out
}

/// What an update would do that the user has not agreed to: added permissions and capabilities,
/// and any new or changed OAuth setting. `granted` are the approved permissions, `old` the
/// installed manifest (`None` if unreadable, so everything counts as new). Each entry names the
/// exact new value, so an approval cannot be reused for a different one.
pub fn update_changes(
    granted: &PluginPermissions,
    old: Option<&PluginManifest>,
    new: &PluginManifest,
) -> Vec<String> {
    let mut out = added_permissions(granted, &new.permissions);
    out.extend(
        new.capabilities
            .iter()
            .filter(|c| !old.is_some_and(|o| o.has_capability(**c)))
            .map(|c| format!("capability:{}", capability_name(c))),
    );
    out.extend(oauth_changes(old.and_then(|o| o.oauth.as_ref()), new.oauth.as_ref()));
    out
}

/// Decision for one installed plugin against an index entry.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Decision {
    UpToDate,
    /// Newer version exists but is not auto-applied (auto-update off).
    Available,
    /// Newer version needs permission re-approval.
    NeedsApproval(Vec<String>),
    /// Newer version may be applied automatically.
    AutoApply,
}

pub fn decide(
    installed: &InstalledRecord,
    entry: &IndexEntry,
    auto_update: bool,
) -> AppResult<Decision> {
    if compare_versions(&entry.version, &installed.version)? != Ordering::Greater {
        return Ok(Decision::UpToDate);
    }
    let added = added_permissions(&installed.permissions, &entry.permissions);
    if !added.is_empty() {
        return Ok(Decision::NeedsApproval(added));
    }
    Ok(if auto_update { Decision::AutoApply } else { Decision::Available })
}

impl Decision {
    pub fn status(&self) -> Option<UpdateStatus> {
        match self {
            Self::UpToDate => None,
            Self::Available => Some(UpdateStatus::Available),
            Self::NeedsApproval(_) => Some(UpdateStatus::NeedsApproval),
            Self::AutoApply => Some(UpdateStatus::Applied),
        }
    }
}

#[cfg(test)]
mod playlist_write_tests {
    use super::*;

    #[test]
    fn adding_playlist_write_is_a_permission_increase() {
        let old = PluginPermissions::default();
        let new = PluginPermissions { playlist_write: true, ..Default::default() };
        assert_eq!(added_permissions(&old, &new), vec!["playlistWrite".to_string()]);
        assert!(added_permissions(&new, &new).is_empty());
    }
}
