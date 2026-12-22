use tauri::{Manager, State};

use crate::core::vesper_migration::{self, VesperMigrationStatus};
use crate::AppState;

/// Reports whether the one-time Vesper import is supported and what happened at startup.
#[tauri::command]
pub fn vesper_migration_status() -> VesperMigrationStatus {
    vesper_migration::status()
}

/// Merges the Vesper library into Cueform again, without replacing or removing anything.
#[tauri::command]
pub async fn import_vesper_again(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<String, String> {
    static RUNNING: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let (db, secrets) = (state.db.clone(), state.secrets.clone());
    let app_data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = RUNNING
            .try_lock()
            .map_err(|_| "A Vesper import is already running".to_string())?;
        vesper_migration::import_again(&app_data_dir, &db, secrets.as_ref())
    })
    .await
    .map_err(|e| e.to_string())?
}
