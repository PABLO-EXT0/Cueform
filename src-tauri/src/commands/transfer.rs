//! User-selected portable transfer. Archive filenames are generated here on both ends.
use crate::{
    core::{
        db::{SyncedSetting, SYNCABLE_SETTING_KEYS},
        Database, LibraryBackup, OfflinePlaylist,
    },
    AppState,
};
use agmusic_plugin_api::Track;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{Manager, State};
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
static TRANSFER: Mutex<()> = Mutex::new(());
const MANIFEST_LIMIT: u64 = 64 * 1024 * 1024;

#[derive(Serialize, Deserialize)]
struct Media {
    track: Track,
    extension: String,
    mime: String,
    bitrate: u32,
    size: u64,
}

#[derive(Serialize, Deserialize)]
struct Manifest {
    version: u32,
    library: LibraryBackup,
    settings: HashMap<String, SyncedSetting>,
    history: Vec<(Track, i64, i64)>,
    searches: Vec<(String, i64)>,
    #[serde(default)]
    listens: Vec<(String, String, i64, i64)>,
    albums: Vec<agmusic_plugin_api::Album>,
    artists: Vec<agmusic_plugin_api::Artist>,
    offline_playlists: Vec<OfflinePlaylist>,
    media: Vec<Media>,
    skipped: Vec<String>,
}

fn permitted_setting(key: &str) -> bool {
    (SYNCABLE_SETTING_KEYS.contains(&key) && key != "extension_servers")
        || matches!(key, "volume" | "desktop_eq_bands")
}

fn media_extension(ext: &str) -> bool {
    matches!(
        ext,
        "aac"
            | "aif"
            | "aiff"
            | "alac"
            | "flac"
            | "m4a"
            | "m4b"
            | "mp3"
            | "mp4"
            | "oga"
            | "ogg"
            | "opus"
            | "wav"
            | "webm"
            | "wma"
    )
}

fn export(db: &Database, file: File, downloads: &Path, eq: Option<[f64; 5]>) -> Result<String> {
    let mut archive = ZipWriter::new(file);
    let options = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Stored)
        .large_file(true);
    let mut manifest = Manifest {
        version: 1,
        library: db.export_library_backup()?,
        settings: db
            .list_syncable_settings()?
            .into_iter()
            .filter(|(k, _)| permitted_setting(k))
            .collect(),
        history: db.transfer_history()?,
        searches: db.transfer_searches()?,
        listens: db.transfer_listens()?,
        albums: db.list_saved_albums()?,
        artists: db.list_saved_artists()?,
        offline_playlists: db.list_offline_playlists()?,
        media: Vec::new(),
        skipped: Vec::new(),
    };
    if let Some(value) = db.get_setting("volume")? {
        manifest.settings.insert(
            "volume".into(),
            SyncedSetting {
                value,
                updated_at: 0,
            },
        );
    }
    if let Some(bands) = eq {
        manifest.settings.insert(
            "desktop_eq_bands".into(),
            SyncedSetting {
                value: serde_json::to_string(&bands)?,
                updated_at: 0,
            },
        );
    }
    let items = db.list_downloads()?;
    let indexed: std::collections::HashSet<_> = items
        .iter()
        .map(|item| PathBuf::from(&item.file_path))
        .collect();
    let mut directories = vec![downloads.to_owned()];
    while let Some(dir) = directories.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(err) if err.kind() == io::ErrorKind::NotFound => continue,
            Err(err) => {
                manifest
                    .skipped
                    .push(format!("Could not inspect {}: {err}", dir.display()));
                continue;
            }
        };
        for entry in entries {
            let entry = entry?;
            let kind = entry.file_type()?;
            let path = entry.path();
            if kind.is_dir() {
                directories.push(path);
            } else if !indexed.contains(&path) {
                manifest.skipped.push(format!(
                    "{}: file outside library index",
                    path.strip_prefix(downloads).unwrap_or(&path).display()
                ));
            }
        }
    }
    for item in items {
        let path = Path::new(&item.file_path);
        let extension = path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let source = File::open(path);
        if item.status != "completed" || !media_extension(&extension) || source.is_err() {
            manifest.skipped.push(format!(
                "{}: {} or unavailable audio",
                item.track.title, item.status
            ));
            continue;
        }
        let mut source = source?;
        let size = source.metadata()?.len();
        if size == 0 || (item.bytes_downloaded > 0 && size != item.bytes_downloaded) {
            manifest
                .skipped
                .push(format!("{}: incomplete file", item.track.title));
            continue;
        }
        archive.start_file(format!("audio/{}", manifest.media.len()), options)?;
        if io::copy(&mut source, &mut archive)? != size {
            return Err("Source file changed during export".into());
        }
        manifest.media.push(Media {
            track: item.track,
            extension,
            mime: item.mime_type,
            bitrate: item.bitrate,
            size,
        });
    }
    let json = serde_json::to_vec(&manifest)?;
    if json.len() as u64 > MANIFEST_LIMIT {
        return Err("Library metadata exceeds the archive limit".into());
    }
    archive.start_file("library.json", options)?;
    archive.write_all(&json)?;
    archive.finish()?.sync_all()?;
    Ok(format!(
        "Exported {} audio files. Skipped {}.\n{}",
        manifest.media.len(),
        manifest.skipped.len(),
        manifest.skipped.join("\n")
    ))
}

fn import(db: &Database, file: File, downloads: &Path) -> Result<String> {
    let mut archive = ZipArchive::new(file)?;
    let reader = archive.by_name("library.json")?;
    if reader.size() > MANIFEST_LIMIT {
        return Err("Library metadata exceeds the archive limit".into());
    }
    let manifest: Manifest = serde_json::from_reader(reader.take(MANIFEST_LIMIT + 1))?;
    if manifest.version != 1 || manifest.library.version != 1 {
        return Err("Unsupported transfer version".into());
    }
    fs::create_dir_all(downloads)?;
    let mut skipped = manifest.skipped;
    let mut restored = 0;
    for (i, media) in manifest.media.iter().enumerate() {
        if db
            .get_download(&media.track.plugin_id, &media.track.id)?
            .is_some()
        {
            skipped.push(format!("{}: already in downloads", media.track.title));
            continue;
        }
        if !media_extension(&media.extension) {
            skipped.push(format!("{}: unsupported file type", media.track.title));
            continue;
        }
        let path = downloads.join(format!("{}.{}", uuid::Uuid::new_v4(), media.extension));
        let result = (|| -> Result<()> {
            let mut entry = archive.by_name(&format!("audio/{i}"))?;
            if media.size == 0
                || entry.size() != media.size
                || entry.compression() != zip::CompressionMethod::Stored
            {
                return Err("Invalid audio entry".into());
            }
            let mut target = File::create_new(&path)?;
            if io::copy(&mut entry, &mut target)? != media.size {
                return Err("Incomplete audio entry".into());
            }
            target.sync_all()?;
            if !db.insert_transferred_audio(
                &media.track,
                &path.to_string_lossy(),
                &media.mime,
                media.bitrate,
                media.size,
            )? {
                return Err("Track already exists".into());
            }
            Ok(())
        })();
        match result {
            Ok(()) => restored += 1,
            Err(err) => {
                let _ = fs::remove_file(&path);
                skipped.push(format!("{}: {err}", media.track.title));
            }
        }
    }
    let summary = db.import_library_backup(&manifest.library)?;
    db.merge_transfer_extras(
        &manifest.history,
        &manifest.listens,
        &manifest.albums,
        &manifest.artists,
    )?;
    let existing: std::collections::HashSet<_> = db
        .list_offline_playlists()?
        .into_iter()
        .map(|p| (p.playlist.plugin_id, p.playlist.id))
        .collect();
    for playlist in manifest.offline_playlists {
        if !existing.contains(&(
            playlist.playlist.plugin_id.clone(),
            playlist.playlist.id.clone(),
        )) {
            db.save_offline_playlist(&playlist.playlist, &playlist.tracks)?;
        }
    }
    db.merge_transfer_searches(&manifest.searches)?;
    for (key, value) in manifest.settings {
        if permitted_setting(&key) {
            db.insert_transfer_setting(&key, &value)?;
        }
    }
    Ok(format!("Merged {} playlists, added {} likes and {} audio files. Skipped {} audio items. Restart Cueform to apply imported preferences.\n{}", summary.playlists_imported, summary.liked_added, restored, skipped.len(), skipped.join("\n")))
}

#[cfg(target_os = "android")]
fn choose(app: &tauri::AppHandle, writing: bool) -> Result<File> {
    use std::os::fd::FromRawFd;
    use tauri_plugin_android_audio::AndroidAudioExt;
    let fd = app.android_audio().transfer_document(writing)?;
    if fd < 0 {
        return Err("Document selection cancelled".into());
    }
    // SAF detached this descriptor for Rust, transferring ownership to File.
    Ok(unsafe { File::from_raw_fd(fd) })
}

#[cfg(not(target_os = "android"))]
fn choose(_: &tauri::AppHandle, writing: bool) -> Result<File> {
    let dialog = rfd::FileDialog::new().add_filter("Cueform transfer", &["zip"]);
    let path = if writing {
        dialog.set_file_name("cueform-transfer.zip").save_file()
    } else {
        dialog.pick_file()
    }
    .ok_or("Document selection cancelled")?;
    Ok(if writing {
        File::create_new(path)?
    } else {
        File::open(path)?
    })
}

#[tauri::command]
pub async fn transfer_library(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    export_archive: bool,
    eq_bands: Option<[f64; 5]>,
) -> std::result::Result<String, String> {
    let db = state.db.clone();
    let downloads: PathBuf = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("downloads");
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = TRANSFER
            .try_lock()
            .map_err(|_| "A transfer is already running".to_string())?;
        let file = choose(&app, export_archive).map_err(|e| e.to_string())?;
        (if export_archive {
            export(&db, file, &downloads, eq_bands)
        } else {
            import(&db, file, &downloads)
        })
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod transfer_tests {
    use super::*;

    #[test]
    fn portable_archive_preserves_media_and_history_across_retries() -> Result<()> {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root)?;
        let source = root.join("local.wav");
        fs::write(&source, b"RIFF-test-audio-data")?;
        let legacy = Database::open_in_memory()?;
        let track: Track = serde_json::from_value(serde_json::json!({
            "pluginId": "local", "id": "fixture", "title": "Local track", "artists": [], "durationMs": 500
        }))?;
        let bytes = source.metadata()?.len();
        legacy.upsert_download(
            &track,
            source.to_str().unwrap(),
            "audio/wav",
            0,
            bytes,
            bytes,
            "completed",
            None,
        )?;
        let mut missing = track.clone();
        missing.id = "missing".into();
        missing.title = "Unavailable track".into();
        legacy.upsert_download(
            &missing,
            root.join("missing.wav").to_str().unwrap(),
            "audio/wav",
            0,
            bytes,
            bytes,
            "completed",
            None,
        )?;
        legacy.add_history_entry(&track)?;
        legacy.add_history_entry(&track)?;
        legacy.toggle_like_track(&track)?;
        legacy.set_setting("autoplay", "true")?;
        legacy.set_setting("cloud_sync_token", "private-fixture")?;
        let archive = root.join("transfer.zip");
        assert!(export(
            &legacy,
            File::create_new(&archive)?,
            &root.join("legacy-downloads"),
            None
        )?
        .contains("Unavailable track"));
        let copy = Database::open_in_memory()?;
        for _ in 0..2 {
            let report = import(&copy, File::open(&archive)?, &root.join("cueform"))?;
            assert!(report.contains("Unavailable track"));
            let downloads = copy.list_downloads()?;
            assert_eq!(downloads.len(), 1);
            assert_eq!(fs::read(&downloads[0].file_path)?, fs::read(&source)?);
            assert_eq!(copy.list_liked_tracks()?.len(), 1);
            assert_eq!(copy.list_history(10)?.len(), 2);
            assert_eq!(copy.get_setting("autoplay")?.as_deref(), Some("true"));
            assert_eq!(copy.get_setting("cloud_sync_token")?, None);
        }
        assert_eq!(legacy.list_downloads()?.len(), 2);
        fs::remove_dir_all(root)?;
        Ok(())
    }
}
