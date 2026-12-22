//! What a plugin leaves behind (secrets, settings, sign-in tokens), and removing it on a real
//! uninstall. Never called for updates, rollbacks or reinstalls.

use std::collections::BTreeSet;
use std::sync::Mutex;

use agmusic_plugin_api::{PluginManifest, SettingKind};
use tracing::warn;

use crate::core::{Database, SecretStore};
use crate::error::AppResult;

const SECRET_KEYS_PREFIX: &str = "plugin_store.secret_keys.";
const OAUTH_SECRETS: [&str; 4] = ["access_token", "refresh_token", "expires_at", "token_host"];

static INDEX_LOCK: Mutex<()> = Mutex::new(());

fn index(db: &Database, id: &str) -> AppResult<BTreeSet<String>> {
    Ok(db
        .get_setting(&format!("{SECRET_KEYS_PREFIX}{id}"))?
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default())
}

/// Keyrings cannot be listed, so the key names each plugin uses are recorded here.
pub fn note_secret_key(db: &Database, id: &str, key: &str) {
    let _guard = INDEX_LOCK.lock();
    let Ok(mut keys) = index(db, id) else { return };
    if keys.insert(key.to_string()) {
        let raw = serde_json::to_string(&keys).unwrap_or_default();
        if let Err(err) = db.set_setting(&format!("{SECRET_KEYS_PREFIX}{id}"), &raw) {
            warn!(plugin = %id, %err, "could not record a plugin secret name");
        }
    }
}

/// Deletes everything stored for `id`. `manifests` are its installed versions, whose declared
/// secret settings are removed even if never recorded. `id` must not contain ':'.
pub fn purge(
    db: &Database,
    secrets: Option<&dyn SecretStore>,
    id: &str,
    manifests: &[PluginManifest],
) -> AppResult<()> {
    if let Some(store) = secrets {
        let mut keys = index(db, id)?;
        keys.extend(
            manifests
                .iter()
                .flat_map(|m| &m.settings)
                .filter(|s| s.kind == SettingKind::Secret)
                .map(|s| s.key.clone()),
        );
        let names = keys
            .iter()
            .map(|k| format!("plugin:{id}:{k}"))
            .chain(OAUTH_SECRETS.iter().map(|k| format!("oauth:{id}:{k}")));
        for name in names {
            if let Err(err) = store.delete_secret(&name) {
                warn!(plugin = %id, %err, "could not delete a plugin secret");
            }
        }
    }
    db.delete_settings_with_prefix(&format!("plugin:{id}:"))?;
    db.delete_setting(&format!("{SECRET_KEYS_PREFIX}{id}"))
}
