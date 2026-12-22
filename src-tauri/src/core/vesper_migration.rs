//! One-time, desktop-only import of a Vesper install (`com.agmusic.app`) into Cueform.
//!
//! Runs before the Cueform database is opened. The Vesper directory is only ever read: its
//! database is snapshotted into a scratch copy and nothing inside it is written, renamed or
//! deleted. The Cueform database is assembled in a staging file and renamed into place only once
//! it is complete, so a failed or interrupted import never leaves a half-written `cueform.db`.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::fmt::Display;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use tracing::{info, warn};

use crate::core::db::{Database, SyncedSetting, SYNCABLE_SETTING_KEYS};
use crate::core::SecretStore;
use crate::plugins::bootstrap::SECRET_YTMUSIC_COOKIE;

#[cfg(not(any(target_os = "android", target_os = "ios")))]
use crate::installation::KEYRING_SERVICE;

/// Identity of the retired Vesper app. Its Tauri data dir is a sibling of Cueform's.
pub const LEGACY_IDENTIFIER: &str = "com.agmusic.app";
/// Keyring service Vesper stored its desktop secrets under.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
const LEGACY_KEYRING_SERVICE: &str = "com.agmusic.app";

const LEGACY_DB_FILENAME: &str = "agmusic.db";
const TARGET_DB_FILENAME: &str = "cueform.db";
const SECRETS_FILENAME: &str = ".secrets.json";
const MARKER_FILENAME: &str = ".vesper-migrated";
/// Present after a failed import; the only thing that allows replacing an existing database.
const FAILED_MARKER_FILENAME: &str = ".vesper-import-failed";
#[cfg(not(any(target_os = "android", target_os = "ios")))]
const KEYRING_MARKER_FILENAME: &str = ".vesper-keyring-migrated";
const STAGING_DB_FILENAME: &str = "cueform.db.vesper-staging";
const SCRATCH_DB_FILENAME: &str = "vesper-import-scratch.db";
const AGAIN_DB_FILENAME: &str = "vesper-import-again.db";
/// Name a file is copied under before it is renamed into place.
const COPY_TEMP_FILENAME: &str = ".vesper-import-copying";
const COPIED_DIRS: [&str; 2] = ["plugins", "downloads"];
#[cfg(not(any(target_os = "android", target_os = "ios")))]
const OAUTH_SECRET_NAMES: [&str; 4] = ["access_token", "refresh_token", "expires_at", "token_host"];

/// Result of a call to [`migrate_if_needed`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MigrationOutcome {
    /// Nothing to do, or not applicable on this build. The reason is for logs.
    Skipped(String),
    /// The Vesper install was imported into a new `cueform.db`.
    Migrated(MigrationSummary),
    /// The import failed; nothing was left behind and Cueform starts normally.
    Failed(String),
}

/// Counts recorded in the `.vesper-migrated` marker and returned on success.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrationSummary {
    pub migrated_at: String,
    pub files_copied: u64,
    pub files_skipped: u64,
    pub download_paths_rewritten: u64,
    pub secrets_merged: bool,
}

/// Import state exposed to the frontend. Desktop only; Android reports `supported: false`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VesperMigrationStatus {
    pub supported: bool,
    pub vesper_found: bool,
    pub migrated: bool,
    pub message: Option<String>,
}

static STATUS: Mutex<Option<VesperMigrationStatus>> = Mutex::new(None);

/// Whether this build may import a Vesper install: desktop only, and never the legacy identity.
pub const fn is_supported_build() -> bool {
    cfg!(not(any(target_os = "android", target_os = "ios"))) && !cfg!(feature = "legacy-install")
}

/// Returns the status recorded by the startup import, or a pre-import default when it has not run.
pub fn status() -> VesperMigrationStatus {
    STATUS
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
        .unwrap_or(VesperMigrationStatus {
            supported: is_supported_build(),
            vesper_found: false,
            migrated: false,
            message: None,
        })
}

fn set_status(value: VesperMigrationStatus) {
    if let Ok(mut guard) = STATUS.lock() {
        *guard = Some(value);
    }
}

/// Returns the Vesper data dir next to `app_data_dir`, if it holds an `agmusic.db`.
pub fn legacy_dir(app_data_dir: &Path) -> Option<PathBuf> {
    let candidate = app_data_dir.parent()?.join(LEGACY_IDENTIFIER);
    if candidate == app_data_dir || !candidate.join(LEGACY_DB_FILENAME).is_file() {
        return None;
    }
    Some(candidate)
}

/// Imports the Vesper install into `app_data_dir` as `cueform.db` when appropriate.
///
/// Only runs on desktop builds without `legacy-install`, when no `.vesper-migrated` marker is
/// present and `cueform.db` either does not exist yet, or was created after a failed attempt and
/// still holds none of the person's data. Never returns an error: failures are logged and
/// reported as [`MigrationOutcome::Failed`] so the app can still start.
pub fn migrate_if_needed(app_data_dir: &Path) -> MigrationOutcome {
    let supported = is_supported_build();
    let legacy = if supported {
        legacy_dir(app_data_dir)
    } else {
        None
    };

    let outcome = if !supported {
        MigrationOutcome::Skipped("Vesper import is desktop-only".to_string())
    } else if app_data_dir.join(MARKER_FILENAME).is_file() {
        MigrationOutcome::Skipped("Vesper import already completed".to_string())
    } else if app_data_dir.join(TARGET_DB_FILENAME).exists() && !may_retry(app_data_dir) {
        MigrationOutcome::Skipped("cueform.db already exists".to_string())
    } else {
        match legacy.as_deref() {
            None => MigrationOutcome::Skipped("no Vesper install found".to_string()),
            Some(legacy) => migrate_into(app_data_dir, legacy),
        }
    };

    let (migrated, message) = match &outcome {
        MigrationOutcome::Migrated(summary) => (
            true,
            Some(format!(
                "Imported Vesper data: {} files copied, {} download paths updated.",
                summary.files_copied, summary.download_paths_rewritten
            )),
        ),
        MigrationOutcome::Failed(message) => (false, Some(message.clone())),
        MigrationOutcome::Skipped(_) => (false, None),
    };
    set_status(VesperMigrationStatus {
        supported,
        vesper_found: legacy.is_some(),
        migrated: migrated || app_data_dir.join(MARKER_FILENAME).is_file(),
        message,
    });
    outcome
}

/// The manual "Import from Vesper again": merges a Vesper install into a Cueform library that is
/// already in use. Only adds what is missing; nothing in Cueform is replaced or removed, and
/// songs, likes and playlists removed in Cueform stay removed. Safe to run repeatedly.
pub fn import_again(
    app_data_dir: &Path,
    db: &Database,
    secrets: &dyn SecretStore,
) -> Result<String, String> {
    if !is_supported_build() {
        return Err("Vesper import is desktop-only".to_string());
    }
    let legacy = legacy_dir(app_data_dir).ok_or("No Vesper install was found")?;
    // Opening a database upgrades its schema, so work on a copy.
    let scratch = app_data_dir.join(AGAIN_DB_FILENAME);
    remove_db_files(&scratch);
    let result = with_source_snapshot(
        &legacy.join(LEGACY_DB_FILENAME),
        &app_data_dir.join(SCRATCH_DB_FILENAME),
        |conn| {
            conn.execute("VACUUM INTO ?1", params![path_str(&scratch)?])
                .map_err(err)?;
            Ok(())
        },
    )
    .and_then(|()| {
        let old = Database::open(&scratch).map_err(err)?;
        merge_library(app_data_dir, &legacy, &old, db, secrets)
    });
    remove_db_files(&scratch);
    let report = result?;

    // The library is in use now, so the automatic retry must never replace it.
    let _ = fs::remove_file(app_data_dir.join(FAILED_MARKER_FILENAME));
    let marker = app_data_dir.join(MARKER_FILENAME);
    if !marker.exists() {
        if let Err(e) = fs::write(&marker, b"{}") {
            warn!(error = %e, "could not write the Vesper import marker");
        }
    }
    Ok(report)
}

fn merge_library(
    app_data_dir: &Path,
    legacy: &Path,
    old: &Database,
    db: &Database,
    secrets: &dyn SecretStore,
) -> Result<String, String> {
    let (songs, missing) = merge_downloads(app_data_dir, legacy, old, db)?;

    let mut library = old.export_library_backup().map_err(err)?;
    // Playlists keep their Vesper ids and go through their own merge below.
    library.playlists.clear();
    let unliked: HashSet<(String, String)> = db
        .list_unliked_track_tombstones()
        .map_err(err)?
        .into_iter()
        .map(|e| (e.plugin_id, e.track_id))
        .collect();
    let (tracks, liked_at) = library
        .liked_tracks
        .into_iter()
        .zip(library.liked_at)
        .filter(|(t, _)| !unliked.contains(&(t.plugin_id.clone(), t.id.clone())))
        .unzip();
    library.liked_tracks = tracks;
    library.liked_at = liked_at;
    let likes = db.import_library_backup(&library).map_err(err)?.liked_added;
    let (playlists, appended) = db
        .merge_missing_playlists(&old.export_sync_playlists().map_err(err)?)
        .map_err(err)?;

    db.merge_transfer_extras(
        &old.transfer_history().map_err(err)?,
        &old.transfer_listens().map_err(err)?,
        &old.list_saved_albums().map_err(err)?,
        &old.list_saved_artists().map_err(err)?,
    )
    .map_err(err)?;
    db.merge_transfer_searches(&old.transfer_searches().map_err(err)?)
        .map_err(err)?;

    let offline: HashSet<(String, String)> = db
        .list_offline_playlists()
        .map_err(err)?
        .into_iter()
        .map(|p| (p.playlist.plugin_id, p.playlist.id))
        .collect();
    for saved in old.list_offline_playlists().map_err(err)? {
        if !offline.contains(&(saved.playlist.plugin_id.clone(), saved.playlist.id.clone())) {
            db.save_offline_playlist(&saved.playlist, &saved.tracks)
                .map_err(err)?;
        }
    }

    let mut settings = old.list_syncable_settings().map_err(err)?;
    settings.extend(old.list_plugin_settings().map_err(err)?);
    for key in ["volume", "desktop_eq_bands"] {
        if let Some(value) = old.get_setting(key).map_err(err)? {
            settings.insert(
                key.to_string(),
                SyncedSetting {
                    value,
                    updated_at: 0,
                },
            );
        }
    }
    for (key, value) in settings {
        let wanted = key.starts_with("plugin:")
            || matches!(key.as_str(), "volume" | "desktop_eq_bands")
            || (SYNCABLE_SETTING_KEYS.contains(&key.as_str()) && key != "extension_servers");
        if wanted {
            db.insert_transfer_setting(&key, &value).map_err(err)?;
        }
    }

    // Whole plugin folders only: files are never mixed into one Cueform already has.
    let (mut copied, mut skipped) = (0, 0);
    if let Ok(entries) = fs::read_dir(legacy.join("plugins")) {
        for entry in entries.flatten() {
            let target = app_data_dir.join("plugins").join(entry.file_name());
            if entry.path().is_dir() && !target.exists() {
                copy_missing(&entry.path(), &target, &mut copied, &mut skipped)?;
            }
        }
    }

    // Through the store, which keeps the file in memory and may use the keyring.
    let file = legacy.join(SECRETS_FILENAME);
    if file.is_file() {
        for (key, value) in read_secrets_map(&file)? {
            if !key.starts_with("cloud_sync.") && !secrets.has_secret(&key).map_err(err)? {
                secrets.set_secret(&key, &value).map_err(err)?;
            }
        }
    }

    let mut report = format!(
        "Imported from Vesper: {playlists} playlists, {appended} songs added to existing playlists, {likes} likes and {songs} downloaded songs. Nothing in Cueform was replaced or removed. Restart Cueform to apply imported preferences and plugins."
    );
    if missing > 0 {
        report.push_str(&format!(
            "\n{missing} downloads were skipped because their files are gone."
        ));
    }
    Ok(report)
}

/// Adds Vesper's finished downloads that Cueform does not list. Returns `(added, files_missing)`.
fn merge_downloads(
    app_data_dir: &Path,
    legacy: &Path,
    old: &Database,
    db: &Database,
) -> Result<(u32, u32), String> {
    let removed: HashSet<(String, String)> = db
        .list_deleted_download_tombstones()
        .map_err(err)?
        .into_iter()
        .map(|e| (e.plugin_id, e.track_id))
        .collect();
    let mut owned: HashSet<PathBuf> = db
        .list_downloads()
        .map_err(err)?
        .into_iter()
        .map(|d| PathBuf::from(d.file_path))
        .collect();
    let (mut added, mut missing) = (0, 0);
    for item in old.list_downloads().map_err(err)? {
        let track = &item.track;
        if item.status != "completed"
            || removed.contains(&(track.plugin_id.clone(), track.id.clone()))
            || db
                .get_download(&track.plugin_id, &track.id)
                .map_err(err)?
                .is_some()
        {
            continue;
        }
        let source = PathBuf::from(&item.file_path);
        if !source.is_file() {
            missing += 1;
            continue;
        }
        // Files inside Vesper's folder are copied; the person's own files stay where they are.
        let path = match source.strip_prefix(legacy) {
            Ok(rest)
                if rest
                    .components()
                    .all(|c| matches!(c, std::path::Component::Normal(_))) =>
            {
                let mut target = app_data_dir.join(rest);
                if let Some(parent) = target.parent() {
                    fs::create_dir_all(parent).map_err(err)?;
                }
                let free = !owned.contains(&target)
                    && (!target.exists()
                        || is_truncated_copy(&source, &target).map_err(err)?
                        || same_contents(&source, &target).map_err(err)?);
                if !free {
                    let extension = source.extension().and_then(|e| e.to_str()).unwrap_or("m4a");
                    target.set_file_name(format!("{}.{extension}", uuid::Uuid::new_v4()));
                }
                if !target.exists() || is_truncated_copy(&source, &target).map_err(err)? {
                    copy_whole(&source, &target).map_err(err)?;
                }
                target
            }
            _ => source.clone(),
        };
        let size = fs::metadata(&path).map_err(err)?.len();
        if db
            .insert_transferred_audio(
                track,
                &path.to_string_lossy(),
                &item.mime_type,
                item.bitrate,
                size,
            )
            .map_err(err)?
        {
            owned.insert(path);
            added += 1;
        }
    }
    Ok((added, missing))
}

fn same_contents(a: &Path, b: &Path) -> std::io::Result<bool> {
    if fs::metadata(a)?.len() != fs::metadata(b)?.len() {
        return Ok(false);
    }
    let (mut a, mut b) = (fs::File::open(a)?, fs::File::open(b)?);
    let (mut x, mut y) = ([0u8; 8192], [0u8; 8192]);
    loop {
        let n = a.read(&mut x)?;
        if n == 0 {
            return Ok(true);
        }
        b.read_exact(&mut y[..n])?;
        if x[..n] != y[..n] {
            return Ok(false);
        }
    }
}

/// Performs the import from `legacy` into `app_data_dir`. Does not check gating or existing state.
fn migrate_into(app_data_dir: &Path, legacy: &Path) -> MigrationOutcome {
    let staging = app_data_dir.join(STAGING_DB_FILENAME);
    let target = app_data_dir.join(TARGET_DB_FILENAME);

    let summary = match build_import(app_data_dir, legacy, &staging) {
        Ok(summary) => summary,
        Err(err) => {
            remove_db_files(&staging);
            warn!(error = %err, "Vesper import failed; starting with a new Cueform database");
            record_failure(app_data_dir);
            return MigrationOutcome::Failed(format!("Vesper import failed: {err}"));
        }
    };

    let installed = if !target.exists() {
        fs::rename(&staging, &target).map_err(err)
    } else if app_data_dir.join(FAILED_MARKER_FILENAME).is_file() {
        replace_unused_database(app_data_dir, &staging, &target)
    } else {
        Err("cueform.db appeared during the Vesper import".to_string())
    };
    if let Err(e) = installed {
        remove_db_files(&staging);
        warn!(error = %e, "failed to install imported database");
        record_failure(app_data_dir);
        return MigrationOutcome::Failed(format!("Vesper import failed: {e}"));
    }
    let _ = fs::remove_file(app_data_dir.join(FAILED_MARKER_FILENAME));

    match serde_json::to_string_pretty(&summary) {
        Ok(json) => {
            if let Err(err) = fs::write(app_data_dir.join(MARKER_FILENAME), json) {
                warn!(error = %err, "imported Vesper data but could not write the marker file");
            }
        }
        Err(err) => warn!(error = %err, "could not serialize the Vesper import marker"),
    }

    info!(
        files_copied = summary.files_copied,
        files_skipped = summary.files_skipped,
        download_paths_rewritten = summary.download_paths_rewritten,
        secrets_merged = summary.secrets_merged,
        "imported Vesper install into Cueform"
    );
    MigrationOutcome::Migrated(summary)
}

fn record_failure(app_data_dir: &Path) {
    if let Err(e) = fs::write(app_data_dir.join(FAILED_MARKER_FILENAME), b"") {
        warn!(error = %e, "could not record the failed Vesper import; it will not be retried");
    }
}

/// Whether an earlier attempt failed and the database it left behind is still unused.
fn may_retry(app_data_dir: &Path) -> bool {
    let marker = app_data_dir.join(FAILED_MARKER_FILENAME);
    if !marker.is_file() {
        return false;
    }
    let target = app_data_dir.join(TARGET_DB_FILENAME);
    let scratch = app_data_dir.join(SCRATCH_DB_FILENAME);
    match with_source_snapshot(&target, &scratch, holds_user_data) {
        Ok(false) => true,
        Ok(true) => {
            // Cueform is in use: give up for good, even if the library is emptied later.
            let _ = fs::remove_file(marker);
            false
        }
        Err(e) => {
            warn!(error = %e, "cannot inspect cueform.db; not retrying the Vesper import");
            false
        }
    }
}

/// Whether a Cueform database holds anything the person made or set up. Errors mean "unknown".
///
/// Every setting counts except the ones the app writes by itself: the sync device id and the
/// default resolver picked at startup. Built-in plugins also get an enabled row on their own.
fn holds_user_data(conn: &Connection) -> Result<bool, String> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM liked_tracks)
             OR EXISTS(SELECT 1 FROM user_playlists)
             OR EXISTS(SELECT 1 FROM user_playlist_tracks)
             OR EXISTS(SELECT 1 FROM playlists)
             OR EXISTS(SELECT 1 FROM playlist_tracks)
             OR EXISTS(SELECT 1 FROM downloaded_tracks)
             OR EXISTS(SELECT 1 FROM listening_history)
             OR EXISTS(SELECT 1 FROM saved_albums)
             OR EXISTS(SELECT 1 FROM saved_artists)
             OR EXISTS(SELECT 1 FROM search_history)
             OR EXISTS(SELECT 1 FROM remote_devices)
             OR EXISTS(SELECT 1 FROM stream_matches)
             OR EXISTS(SELECT 1 FROM plugin_states WHERE enabled = 0)
             OR EXISTS(SELECT 1 FROM settings
                    WHERE key <> 'cloud_sync_device_id'
                      AND NOT (key = 'default_resolver_id' AND value = 'ytmusic'))",
        [],
        |row| row.get(0),
    )
    .map_err(err)
}

/// Swaps the staged import in for an unused `cueform.db`, keeping a copy of the replaced file.
fn replace_unused_database(
    app_data_dir: &Path,
    staging: &Path,
    target: &Path,
) -> Result<(), String> {
    {
        let conn = Connection::open_with_flags(target, OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(err)?;
        // Leaving WAL mode folds the journal into the file, and fails if anyone else has it open.
        let mode: String = conn
            .query_row("PRAGMA journal_mode = DELETE", [], |row| row.get(0))
            .map_err(err)?;
        if mode != "delete" || holds_user_data(&conn)? {
            return Err("cueform.db is in use; it was left as it is".to_string());
        }
    }
    if with_suffix(target, "-wal").exists() {
        return Err("cueform.db has a pending journal; it was left as it is".to_string());
    }
    let backup = app_data_dir.join(format!(
        "{TARGET_DB_FILENAME}.before-vesper-{}",
        uuid::Uuid::new_v4()
    ));
    fs::copy(target, backup).map_err(err)?;
    let _ = fs::remove_file(with_suffix(target, "-shm"));
    fs::rename(staging, target).map_err(err)
}

/// Builds everything except the final rename. Returns the summary; the staging DB is complete on Ok.
fn build_import(
    app_data_dir: &Path,
    legacy: &Path,
    staging: &Path,
) -> Result<MigrationSummary, String> {
    fs::create_dir_all(app_data_dir).map_err(err)?;

    let legacy_db = legacy.join(LEGACY_DB_FILENAME);
    let rewritten = with_source_snapshot(&legacy_db, &app_data_dir.join(SCRATCH_DB_FILENAME), |conn| {
        remove_db_files(staging);
        conn.execute("VACUUM INTO ?1", params![path_str(staging)?])
            .map_err(err)?;
        Ok(())
    })
    .and_then(|()| rewrite_download_paths(staging, legacy, app_data_dir))?;

    let mut files_copied = 0;
    let mut files_skipped = 0;
    for dir in COPIED_DIRS {
        let src = legacy.join(dir);
        if src.is_dir() {
            copy_missing(
                &src,
                &app_data_dir.join(dir),
                &mut files_copied,
                &mut files_skipped,
            )?;
        }
    }
    let secrets_merged = merge_secrets(legacy, app_data_dir)?;

    Ok(MigrationSummary {
        migrated_at: chrono::Utc::now().to_rfc3339(),
        files_copied,
        files_skipped,
        download_paths_rewritten: rewritten,
        secrets_merged,
    })
}

/// Runs `f` against a read-only copy of a database, so SQLite never writes sidecar files next to
/// the original (the Vesper directory must stay untouched). The scratch copy and its sidecars are removed afterwards.
fn with_source_snapshot<T>(
    source: &Path,
    scratch: &Path,
    f: impl FnOnce(&Connection) -> Result<T, String>,
) -> Result<T, String> {
    remove_db_files(scratch);
    let result = (|| -> Result<T, String> {
        fs::copy(source, scratch).map_err(|e| format!("failed to read database: {e}"))?;
        let wal = with_suffix(source, "-wal");
        if wal.is_file() {
            fs::copy(&wal, with_suffix(scratch, "-wal"))
                .map_err(|e| format!("failed to read database journal: {e}"))?;
        }
        let conn = Connection::open_with_flags(
            scratch,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .map_err(err)?;
        f(&conn)
    })();
    remove_db_files(scratch);
    result
}

/// Rewrites `downloaded_tracks.file_path` values under the Vesper root to the Cueform root.
fn rewrite_download_paths(
    staging: &Path,
    legacy: &Path,
    app_data_dir: &Path,
) -> Result<u64, String> {
    let mut conn = Connection::open(staging).map_err(err)?;
    let rows: Vec<(String, String, String)> = {
        let mut stmt = conn
            .prepare("SELECT plugin_id, track_id, file_path FROM downloaded_tracks")
            .map_err(err)?;
        let mapped = stmt
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
            .map_err(err)?;
        mapped.collect::<Result<_, _>>().map_err(err)?
    };

    let mut rewritten = 0u64;
    let tx = conn.transaction().map_err(err)?;
    for (plugin_id, track_id, file_path) in rows {
        if let Some(new_path) = rewrite_path(&file_path, legacy, app_data_dir) {
            tx.execute(
                "UPDATE downloaded_tracks SET file_path = ?1 WHERE plugin_id = ?2 AND track_id = ?3",
                params![new_path, plugin_id, track_id],
            )
            .map_err(err)?;
            rewritten += 1;
        }
    }
    tx.commit().map_err(err)?;
    // Leave a self-contained single-file database for the rename; Database::open re-enables WAL.
    let _: String = conn
        .query_row("PRAGMA journal_mode = DELETE", [], |row| row.get(0))
        .map_err(err)?;
    Ok(rewritten)
}

/// Maps a path under `legacy` to the same relative path under `app_data_dir`.
/// Component-wise, so `com.agmusic.app2/...` is not treated as being under `com.agmusic.app`.
fn rewrite_path(file_path: &str, legacy: &Path, app_data_dir: &Path) -> Option<String> {
    let rest = Path::new(file_path).strip_prefix(legacy).ok()?;
    Some(app_data_dir.join(rest).to_string_lossy().into_owned())
}

/// Recursively copies regular files from `src` to `dst`. An existing file is only replaced when it
/// is a cut-off copy of its source, left by an import that ran out of disk or was killed.
fn copy_missing(src: &Path, dst: &Path, copied: &mut u64, skipped: &mut u64) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(err)?;
    for entry in fs::read_dir(src).map_err(err)? {
        let entry = entry.map_err(err)?;
        let file_type = entry.file_type().map_err(err)?;
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_missing(&from, &to, copied, skipped)?;
        } else if file_type.is_file() {
            if to.exists() && !is_truncated_copy(&from, &to).map_err(err)? {
                *skipped += 1;
            } else {
                copy_whole(&from, &to).map_err(|e| {
                    format!(
                        "failed to copy {}: {e}",
                        entry.file_name().to_string_lossy()
                    )
                })?;
                *copied += 1;
            }
        }
        // Symlinks and special files are intentionally not copied.
    }
    Ok(())
}

/// Copies through a temporary name, so `to` never holds part of a file.
fn copy_whole(from: &Path, to: &Path) -> std::io::Result<()> {
    let temp = to.with_file_name(COPY_TEMP_FILENAME);
    let result = fs::copy(from, &temp).and_then(|_| fs::rename(&temp, to));
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

/// Whether `to` is shorter than `from` and holds nothing but its beginning, so replacing it loses
/// nothing. A file the person made or changed does not match.
fn is_truncated_copy(from: &Path, to: &Path) -> std::io::Result<bool> {
    let meta = fs::symlink_metadata(to)?;
    if !meta.is_file() || meta.len() >= fs::metadata(from)?.len() {
        return Ok(false);
    }
    let mut source = fs::File::open(from)?.take(meta.len());
    let mut copy = fs::File::open(to)?;
    let (mut a, mut b) = ([0u8; 8192], [0u8; 8192]);
    loop {
        let n = copy.read(&mut a)?;
        if n == 0 {
            return Ok(true);
        }
        source.read_exact(&mut b[..n])?;
        if a[..n] != b[..n] {
            return Ok(false);
        }
    }
}

/// Copies `.secrets.json` into Cueform, or adds entries missing from an existing file.
/// Existing Cueform values always win. Returns whether the destination file changed.
fn merge_secrets(legacy: &Path, app_data_dir: &Path) -> Result<bool, String> {
    let src = legacy.join(SECRETS_FILENAME);
    if !src.is_file() {
        return Ok(false);
    }
    let dst = app_data_dir.join(SECRETS_FILENAME);
    if !dst.exists() || is_truncated_copy(&src, &dst).map_err(err)? {
        copy_whole(&src, &dst).map_err(err)?;
        return Ok(true);
    }

    let incoming = read_secrets_map(&src)?;
    let mut merged = read_secrets_map(&dst)?;
    let before = merged.len();
    for (key, value) in incoming {
        merged.entry(key).or_insert(value);
    }
    if merged.len() == before {
        return Ok(false);
    }
    let json = serde_json::to_string_pretty(&merged).map_err(err)?;
    fs::copy(&dst, with_suffix(&dst, ".before-vesper")).map_err(err)?;
    fs::write(&dst, json).map_err(err)?;
    Ok(true)
}

fn read_secrets_map(path: &Path) -> Result<HashMap<String, String>, String> {
    let raw = fs::read_to_string(path).map_err(err)?;
    if raw.trim().is_empty() {
        return Ok(HashMap::new());
    }
    serde_json::from_str(&raw).map_err(err)
}

/// Removes a database file and its WAL/SHM sidecars, ignoring files that do not exist.
fn remove_db_files(base: &Path) {
    for path in [
        base.to_path_buf(),
        with_suffix(base, "-wal"),
        with_suffix(base, "-shm"),
    ] {
        let _ = fs::remove_file(path);
    }
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut os = path.as_os_str().to_owned();
    os.push(suffix);
    PathBuf::from(os)
}

fn path_str(path: &Path) -> Result<&str, String> {
    path.to_str()
        .ok_or_else(|| "database path is not valid UTF-8".to_string())
}

fn err(e: impl Display) -> String {
    e.to_string()
}

/// Best-effort copy of Vesper's OS keyring entries into Cueform's keyring service.
///
/// Copies a key only when Vesper has it and Cueform does not; never overwrites or deletes.
/// Keys come from `.secrets.json`, the ytmusic cookie, and OAuth entries for every plugin id
/// recorded in the Vesper database. Runs once: a marker is written only when every key was
/// handled without a keyring error, so a locked or missing keyring is retried on the next start.
/// Returns the number of entries copied.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn migrate_keyring_secrets(app_data_dir: &Path) -> Result<usize, String> {
    if !is_supported_build() {
        return Ok(0);
    }
    let Some(legacy) = legacy_dir(app_data_dir) else {
        return Ok(0);
    };
    let marker = app_data_dir.join(KEYRING_MARKER_FILENAME);
    if marker.is_file() {
        return Ok(0);
    }

    let mut copied = 0usize;
    let mut failed = 0usize;
    for key in legacy_secret_keys(&legacy, app_data_dir) {
        let source = match keyring::Entry::new(LEGACY_KEYRING_SERVICE, &key)
            .and_then(|entry| entry.get_password())
        {
            Ok(value) => value,
            Err(keyring::Error::NoEntry) => continue,
            Err(e) => {
                warn!(error = %e, "could not read a Vesper keyring entry");
                failed += 1;
                continue;
            }
        };
        let dest = match keyring::Entry::new(KEYRING_SERVICE, &key) {
            Ok(entry) => entry,
            Err(e) => {
                warn!(error = %e, "could not open a Cueform keyring entry");
                failed += 1;
                continue;
            }
        };
        match dest.get_password() {
            Ok(_) => continue,
            Err(keyring::Error::NoEntry) => {}
            Err(e) => {
                warn!(error = %e, "could not read a Cueform keyring entry");
                failed += 1;
                continue;
            }
        }
        match dest.set_password(&source) {
            Ok(()) => copied += 1,
            Err(e) => {
                warn!(error = %e, "could not copy a Vesper keyring entry");
                failed += 1;
            }
        }
    }

    if failed > 0 {
        return Err(format!("{failed} keyring entries could not be copied"));
    }
    if let Err(e) = fs::write(&marker, format!("{{\"copied\":{copied}}}")) {
        warn!(error = %e, "copied Vesper keyring entries but could not write the marker");
    }
    if copied > 0 {
        info!(copied, "copied Vesper keyring entries into Cueform");
    }
    Ok(copied)
}

/// Mobile builds keep secrets in `.secrets.json` only; there is no keyring to copy.
#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn migrate_keyring_secrets(_app_data_dir: &Path) -> Result<usize, String> {
    Ok(0)
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn legacy_secret_keys(legacy: &Path, app_data_dir: &Path) -> BTreeSet<String> {
    let mut keys = BTreeSet::new();
    keys.insert(SECRET_YTMUSIC_COOKIE.to_string());

    if let Ok(map) = read_secrets_map(&legacy.join(SECRETS_FILENAME)) {
        keys.extend(map.into_keys());
    }

    let mut plugin_ids: BTreeSet<String> = BTreeSet::new();
    plugin_ids.insert("ytmusic".to_string());
    let scratch = app_data_dir.join(SCRATCH_DB_FILENAME);
    let ids = with_source_snapshot(&legacy.join(LEGACY_DB_FILENAME), &scratch, |conn| {
        let mut stmt = conn
            .prepare("SELECT plugin_id FROM plugin_states")
            .map_err(err)?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(err)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(err)
    });
    if let Ok(ids) = ids {
        plugin_ids.extend(ids);
    }
    for plugin_id in plugin_ids {
        for name in OAUTH_SECRET_NAMES {
            keys.insert(format!("oauth:{plugin_id}:{name}"));
        }
    }
    keys
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Temporary directory that is removed on drop.
    struct TempRoot(PathBuf);

    impl TempRoot {
        fn new() -> Self {
            let dir =
                std::env::temp_dir().join(format!("cueform-vesper-test-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempRoot {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// Builds a Vesper-style install: a real SQLite DB with two download rows, plus files.
    fn make_legacy(root: &Path) -> PathBuf {
        let legacy = root.join(LEGACY_IDENTIFIER);
        fs::create_dir_all(legacy.join("plugins/lrclib")).unwrap();
        fs::create_dir_all(legacy.join("downloads")).unwrap();
        let db_path = legacy.join(LEGACY_DB_FILENAME);
        drop(Database::open(&db_path).unwrap());

        let conn = Connection::open(&db_path).unwrap();
        let download_path = legacy.join("downloads").join("t1.m4a");
        conn.execute(
            "INSERT INTO downloaded_tracks
                (plugin_id, track_id, file_path, mime_type, bitrate, bytes_total,
                 bytes_downloaded, status, downloaded_at)
             VALUES ('ytmusic', 't1', ?1, 'audio/mp4', 0, 0, 0, 'completed', 0)",
            params![download_path.to_string_lossy()],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO downloaded_tracks
                (plugin_id, track_id, file_path, mime_type, bitrate, bytes_total,
                 bytes_downloaded, status, downloaded_at)
             VALUES ('ytmusic', 't2', '/music/elsewhere.mp3', 'audio/mpeg', 0, 0, 0, 'completed', 0)",
            [],
        )
        .unwrap();
        drop(conn);

        fs::write(legacy.join("plugins/lrclib/manifest.json"), b"{}").unwrap();
        fs::write(&download_path, b"audio-bytes").unwrap();
        fs::write(
            legacy.join(SECRETS_FILENAME),
            br#"{"ytmusic_cookie":"SAPISID=1"}"#,
        )
        .unwrap();
        legacy
    }

    /// Recursively reads every file under `dir` as (relative path, bytes).
    fn snapshot(dir: &Path) -> Vec<(PathBuf, Vec<u8>)> {
        fn walk(base: &Path, dir: &Path, out: &mut Vec<(PathBuf, Vec<u8>)>) {
            let mut entries: Vec<_> = fs::read_dir(dir).unwrap().map(|e| e.unwrap()).collect();
            entries.sort_by_key(|e| e.path());
            for entry in entries {
                let path = entry.path();
                if path.is_dir() {
                    walk(base, &path, out);
                } else {
                    out.push((
                        path.strip_prefix(base).unwrap().to_path_buf(),
                        fs::read(&path).unwrap(),
                    ));
                }
            }
        }
        let mut out = Vec::new();
        walk(dir, dir, &mut out);
        out
    }

    fn download_paths(db: &Path) -> Vec<(String, String)> {
        let conn = Connection::open(db).unwrap();
        let mut stmt = conn
            .prepare("SELECT track_id, file_path FROM downloaded_tracks ORDER BY track_id")
            .unwrap();
        stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    }

    #[test]
    fn vesper_import_copies_db_files_and_rewrites_download_paths() {
        let root = TempRoot::new();
        let legacy = make_legacy(root.path());
        let app = root.path().join("com.cueform");
        let before = snapshot(&legacy);

        let summary = match migrate_into(&app, &legacy) {
            MigrationOutcome::Migrated(summary) => summary,
            other => panic!("expected migration, got {other:?}"),
        };

        assert_eq!(summary.download_paths_rewritten, 1);
        assert_eq!(summary.files_copied, 2);
        assert!(summary.secrets_merged);

        let db = app.join(TARGET_DB_FILENAME);
        assert!(db.is_file());
        let paths = download_paths(&db);
        assert_eq!(
            paths[0],
            (
                "t1".to_string(),
                app.join("downloads/t1.m4a").to_string_lossy().into_owned()
            )
        );
        assert_eq!(
            paths[1],
            ("t2".to_string(), "/music/elsewhere.mp3".to_string())
        );

        assert_eq!(
            fs::read(app.join("downloads/t1.m4a")).unwrap(),
            b"audio-bytes"
        );
        assert!(app.join("plugins/lrclib/manifest.json").is_file());
        assert_eq!(
            fs::read_to_string(app.join(SECRETS_FILENAME)).unwrap(),
            r#"{"ytmusic_cookie":"SAPISID=1"}"#
        );
        assert!(app.join(MARKER_FILENAME).is_file());
        assert!(!app.join(STAGING_DB_FILENAME).exists());
        assert!(!app.join(SCRATCH_DB_FILENAME).exists());

        assert_eq!(
            snapshot(&legacy),
            before,
            "Vesper directory must be unchanged"
        );
    }

    #[test]
    fn vesper_import_does_nothing_when_cueform_db_exists() {
        let root = TempRoot::new();
        let legacy = make_legacy(root.path());
        let app = root.path().join("com.cueform");
        fs::create_dir_all(&app).unwrap();
        fs::write(app.join(TARGET_DB_FILENAME), b"existing cueform data").unwrap();
        let before = snapshot(&legacy);

        let outcome = migrate_if_needed(&app);

        assert!(!matches!(outcome, MigrationOutcome::Migrated(_)));
        assert_eq!(
            fs::read(app.join(TARGET_DB_FILENAME)).unwrap(),
            b"existing cueform data"
        );
        assert!(!app.join("plugins").exists());
        assert!(!app.join("downloads").exists());
        assert!(!app.join(MARKER_FILENAME).exists());
        assert_eq!(snapshot(&legacy), before);
    }

    #[test]
    fn vesper_import_does_nothing_without_legacy_dir() {
        let root = TempRoot::new();
        let app = root.path().join("com.cueform");
        fs::create_dir_all(&app).unwrap();
        // A sibling without agmusic.db is not a Vesper install.
        fs::create_dir_all(root.path().join(LEGACY_IDENTIFIER)).unwrap();

        assert_eq!(legacy_dir(&app), None);
        let outcome = migrate_if_needed(&app);

        assert!(!matches!(outcome, MigrationOutcome::Migrated(_)));
        assert!(!app.join(TARGET_DB_FILENAME).exists());
        assert!(!app.join(MARKER_FILENAME).exists());
    }

    #[test]
    fn vesper_import_marker_prevents_second_run() {
        let root = TempRoot::new();
        make_legacy(root.path());
        let app = root.path().join("com.cueform");
        fs::create_dir_all(&app).unwrap();
        fs::write(app.join(MARKER_FILENAME), b"{}").unwrap();

        let outcome = migrate_if_needed(&app);

        assert!(!matches!(outcome, MigrationOutcome::Migrated(_)));
        assert!(!app.join(TARGET_DB_FILENAME).exists());
    }

    #[test]
    fn vesper_import_failure_leaves_no_database_and_source_untouched() {
        let root = TempRoot::new();
        let legacy = root.path().join(LEGACY_IDENTIFIER);
        fs::create_dir_all(&legacy).unwrap();
        fs::write(legacy.join(LEGACY_DB_FILENAME), b"this is not sqlite").unwrap();
        let app = root.path().join("com.cueform");
        let before = snapshot(&legacy);

        let outcome = migrate_into(&app, &legacy);

        assert!(
            matches!(outcome, MigrationOutcome::Failed(_)),
            "got {outcome:?}"
        );
        assert!(!app.join(TARGET_DB_FILENAME).exists());
        assert!(!app.join(STAGING_DB_FILENAME).exists());
        assert!(!app.join(SCRATCH_DB_FILENAME).exists());
        assert!(!app.join(MARKER_FILENAME).exists());
        assert_eq!(snapshot(&legacy), before);
    }

    #[test]
    fn vesper_rewrite_path_respects_component_boundaries() {
        let legacy = Path::new("/data/com.agmusic.app");
        let app = Path::new("/data/com.cueform");
        assert_eq!(
            rewrite_path("/data/com.agmusic.app/downloads/x.m4a", legacy, app),
            Some(app.join("downloads/x.m4a").to_string_lossy().into_owned())
        );
        assert_eq!(
            rewrite_path("/data/com.agmusic.app2/x.m4a", legacy, app),
            None
        );
        assert_eq!(rewrite_path("/music/x.mp3", legacy, app), None);
    }

    #[test]
    fn vesper_legacy_dir_requires_agmusic_db() {
        let root = TempRoot::new();
        let app = root.path().join("com.cueform");
        assert_eq!(legacy_dir(&app), None);
        make_legacy(root.path());
        assert_eq!(legacy_dir(&app), Some(root.path().join(LEGACY_IDENTIFIER)));
    }

    /// A first attempt that fails on a corrupt Vesper database, after which Cueform starts with a
    /// new database and Vesper becomes readable again.
    fn failed_then_fresh(root: &Path) -> PathBuf {
        let legacy = make_legacy(root);
        let good = fs::read(legacy.join(LEGACY_DB_FILENAME)).unwrap();
        fs::write(legacy.join(LEGACY_DB_FILENAME), b"this is not sqlite").unwrap();
        let app = root.join("com.cueform");
        assert!(matches!(migrate_if_needed(&app), MigrationOutcome::Failed(_)));
        fs::write(legacy.join(LEGACY_DB_FILENAME), good).unwrap();
        drop(Database::open(&app.join(TARGET_DB_FILENAME)).unwrap());
        app
    }

    fn backups(app: &Path) -> usize {
        fs::read_dir(app)
            .unwrap()
            .filter(|e| {
                let name = e.as_ref().unwrap().file_name();
                name.to_string_lossy().starts_with("cueform.db.before-vesper-")
            })
            .count()
    }

    #[test]
    fn vesper_failed_import_is_retried_over_an_unused_database() {
        if !is_supported_build() {
            return;
        }
        let root = TempRoot::new();
        let app = failed_then_fresh(root.path());

        let outcome = migrate_if_needed(&app);

        assert!(matches!(outcome, MigrationOutcome::Migrated(_)), "got {outcome:?}");
        assert_eq!(download_paths(&app.join(TARGET_DB_FILENAME)).len(), 2);
        assert_eq!(backups(&app), 1);
        assert!(app.join(MARKER_FILENAME).is_file());
        assert!(!app.join(FAILED_MARKER_FILENAME).exists());
    }

    #[test]
    fn vesper_retry_never_replaces_a_database_with_data() {
        if !is_supported_build() {
            return;
        }
        let inserts = [
            "INSERT INTO liked_tracks (plugin_id, track_id, liked_at) VALUES ('p', 't', 1)",
            "INSERT INTO user_playlists (id, title, created_at, updated_at) VALUES ('i', 'n', 1, 1)",
            "INSERT INTO search_history (query, searched_at) VALUES ('q', 1)",
            "INSERT INTO settings (key, value, updated_at) VALUES ('cloud_sync_gist_id', 'g', 1)",
        ];
        for insert in inserts {
            let root = TempRoot::new();
            let app = failed_then_fresh(root.path());
            let db = app.join(TARGET_DB_FILENAME);
            Connection::open(&db)
                .unwrap()
                .execute_batch(&format!("PRAGMA foreign_keys = OFF; {insert}"))
                .unwrap();
            let before = fs::read(&db).unwrap();

            let outcome = migrate_if_needed(&app);

            assert!(matches!(outcome, MigrationOutcome::Skipped(_)), "{insert}: {outcome:?}");
            assert_eq!(fs::read(&db).unwrap(), before, "{insert}");
            assert!(!app.join("downloads").exists());
            assert!(!app.join(FAILED_MARKER_FILENAME).exists());
        }
    }

    #[test]
    fn vesper_retry_leaves_an_open_or_unreadable_database_alone() {
        if !is_supported_build() {
            return;
        }
        let root = TempRoot::new();
        let app = failed_then_fresh(root.path());
        let db = app.join(TARGET_DB_FILENAME);

        let open = Database::open(&db).unwrap();
        assert!(matches!(migrate_if_needed(&app), MigrationOutcome::Failed(_)));
        assert!(!app.join(MARKER_FILENAME).exists());
        drop(open);

        fs::write(&db, b"damaged, but maybe recoverable").unwrap();
        assert!(matches!(migrate_if_needed(&app), MigrationOutcome::Skipped(_)));
        assert_eq!(fs::read(&db).unwrap(), b"damaged, but maybe recoverable");
    }

    #[test]
    fn vesper_retry_finishes_a_partly_copied_file_and_keeps_other_files() {
        if !is_supported_build() {
            return;
        }
        let root = TempRoot::new();
        let app = failed_then_fresh(root.path());
        let downloads = app.join("downloads");
        fs::create_dir_all(&downloads).unwrap();
        // What a full disk left behind, next to files of the person's own.
        fs::write(downloads.join("t1.m4a"), b"audio-").unwrap();
        let legacy_downloads = root.path().join(LEGACY_IDENTIFIER).join("downloads");
        for (name, own) in [("short.m4a", "mine"), ("long.m4a", "audio-bytes and more")] {
            fs::write(legacy_downloads.join(name), b"audio-bytes").unwrap();
            fs::write(downloads.join(name), own).unwrap();
        }

        let outcome = migrate_if_needed(&app);

        assert!(matches!(outcome, MigrationOutcome::Migrated(_)), "got {outcome:?}");
        assert_eq!(fs::read(downloads.join("t1.m4a")).unwrap(), b"audio-bytes");
        assert_eq!(fs::read(downloads.join("short.m4a")).unwrap(), b"mine");
        assert_eq!(
            fs::read(downloads.join("long.m4a")).unwrap(),
            b"audio-bytes and more"
        );
        assert!(!downloads.join(COPY_TEMP_FILENAME).exists());
    }

    #[test]
    fn vesper_retry_is_refused_after_only_settings_plugin_or_match_changes() {
        if !is_supported_build() {
            return;
        }
        let changes = [
            "INSERT INTO settings (key, value, updated_at) VALUES ('autoplay', 'false', 1)",
            "INSERT INTO settings (key, value, updated_at) VALUES ('plugin:p:clientId', 'c', 1)",
            "INSERT INTO settings (key, value, updated_at) VALUES ('default_resolver_id', 'other', 1)",
            "INSERT INTO plugin_states (plugin_id, enabled, updated_at) VALUES ('lrclib', 0, 1)",
            "INSERT INTO stream_matches VALUES ('spotify', 's', 'ytmusic', 'y', 1.0, 1)",
        ];
        for change in changes {
            let root = TempRoot::new();
            let app = failed_then_fresh(root.path());
            let db = app.join(TARGET_DB_FILENAME);
            Connection::open(&db).unwrap().execute_batch(change).unwrap();

            let outcome = migrate_if_needed(&app);

            assert!(matches!(outcome, MigrationOutcome::Skipped(_)), "{change}: {outcome:?}");
            assert!(!app.join(FAILED_MARKER_FILENAME).exists(), "{change}");
        }
    }

    struct MemorySecrets(Mutex<HashMap<String, String>>);

    impl SecretStore for MemorySecrets {
        fn set_secret(&self, key: &str, value: &str) -> crate::error::AppResult<()> {
            self.0.lock().unwrap().insert(key.into(), value.into());
            Ok(())
        }
        fn get_secret(&self, key: &str) -> crate::error::AppResult<Option<String>> {
            Ok(self.0.lock().unwrap().get(key).cloned())
        }
        fn delete_secret(&self, key: &str) -> crate::error::AppResult<()> {
            self.0.lock().unwrap().remove(key);
            Ok(())
        }
        fn has_secret(&self, key: &str) -> crate::error::AppResult<bool> {
            Ok(self.0.lock().unwrap().contains_key(key))
        }
    }

    fn song(id: &str) -> agmusic_plugin_api::Track {
        serde_json::from_value(serde_json::json!({
            "pluginId": "ytmusic", "id": id, "title": id, "artists": [], "durationMs": 200000
        }))
        .unwrap()
    }

    #[test]
    fn vesper_import_again_only_adds_and_respects_removals() {
        if !is_supported_build() {
            return;
        }
        let root = TempRoot::new();
        let legacy = make_legacy(root.path());
        let old = Database::open(&legacy.join(LEGACY_DB_FILENAME)).unwrap();
        old.upsert_track(&song("t1")).unwrap();
        old.toggle_like_track(&song("kept")).unwrap();
        old.toggle_like_track(&song("unliked")).unwrap();
        let gym = old.create_user_playlist("Gym", None).unwrap();
        old.add_track_to_user_playlist(&gym.id, &song("a")).unwrap();
        let gone = old.create_user_playlist("Gone", None).unwrap();
        old.add_history_entry(&song("a")).unwrap();
        old.set_setting("autoplay", "false").unwrap();
        old.set_setting("volume", "0.2").unwrap();
        drop(old);
        let before = snapshot(&legacy);

        let app = root.path().join("com.cueform");
        fs::create_dir_all(app.join("downloads")).unwrap();
        // A file of Cueform's own under the name Vesper used.
        fs::write(app.join("downloads/t1.m4a"), b"my own").unwrap();
        let db = Database::open(&app.join(TARGET_DB_FILENAME)).unwrap();
        db.toggle_like_track(&song("mine")).unwrap();
        db.toggle_like_track(&song("unliked")).unwrap();
        db.toggle_like_track(&song("unliked")).unwrap();
        db.set_setting("volume", "0.9").unwrap();
        let own = db.create_user_playlist("Gym", None).unwrap();
        db.record_deleted_playlist_tombstone(&gone.id).unwrap();
        let secrets = MemorySecrets(Mutex::new(HashMap::from([(
            "ytmusic_cookie".to_string(),
            "current".to_string(),
        )])));

        for _ in 0..2 {
            import_again(&app, &db, &secrets).unwrap();

            let liked: HashSet<String> = db
                .list_liked_tracks()
                .unwrap()
                .into_iter()
                .map(|t| t.id)
                .collect();
            assert_eq!(liked, HashSet::from(["mine".to_string(), "kept".to_string()]));
            let playlists = db.export_sync_playlists().unwrap();
            assert_eq!(playlists.len(), 2);
            assert!(playlists.iter().any(|p| p.id == own.id && p.tracks.is_empty()));
            assert!(playlists.iter().any(|p| p.id == gym.id && p.tracks.len() == 1));
            assert_eq!(db.list_history(10).unwrap().len(), 1);
            assert_eq!(db.get_setting("volume").unwrap().as_deref(), Some("0.9"));
            assert_eq!(db.get_setting("autoplay").unwrap().as_deref(), Some("false"));
            assert_eq!(secrets.get_secret("ytmusic_cookie").unwrap().as_deref(), Some("current"));
            let downloads = db.list_downloads().unwrap();
            // t2 points at a file that does not exist.
            assert_eq!(downloads.len(), 1);
            assert_eq!(fs::read(&downloads[0].file_path).unwrap(), b"audio-bytes");
            assert_eq!(fs::read(app.join("downloads/t1.m4a")).unwrap(), b"my own");
            assert!(app.join("plugins/lrclib/manifest.json").is_file());
        }
        assert_eq!(snapshot(&legacy), before);
        assert!(app.join(MARKER_FILENAME).is_file());
        assert!(!app.join(AGAIN_DB_FILENAME).exists());
    }

    #[test]
    fn vesper_retry_ignores_what_the_app_writes_at_startup() {
        if !is_supported_build() {
            return;
        }
        let root = TempRoot::new();
        let app = failed_then_fresh(root.path());
        let db = Database::open(&app.join(TARGET_DB_FILENAME)).unwrap();
        db.set_setting("default_resolver_id", "ytmusic").unwrap();
        db.set_setting("cloud_sync_device_id", "device").unwrap();
        db.set_plugin_enabled("ytmusic", true).unwrap();
        db.set_plugin_enabled("lrclib", true).unwrap();
        drop(db);

        let outcome = migrate_if_needed(&app);

        assert!(matches!(outcome, MigrationOutcome::Migrated(_)), "got {outcome:?}");
    }
}
