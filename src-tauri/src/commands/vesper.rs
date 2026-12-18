use crate::core::vesper_migration::{self, VesperMigrationStatus};

/// Reports whether the one-time Vesper import is supported and what happened at startup.
#[tauri::command]
pub fn vesper_migration_status() -> VesperMigrationStatus {
    vesper_migration::status()
}
