use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use agmusic_plugin_api::{AudioStream, Playlist, StreamQuality, Track};
use reqwest::{header::RANGE, Client, StatusCode};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncWriteExt, BufWriter};
use tokio::sync::{watch, Semaphore};
use tracing::warn;
use url::Url;

use crate::core::db::{Database, DownloadItem, OfflinePlaylist, StorageStats};
use crate::error::{AppError, AppResult};
use crate::plugins::PluginHost;

const MAX_CONCURRENT_DOWNLOADS: usize = 8;
const GOOGLEVIDEO_CHUNK_BYTES: u64 = 2 * 1024 * 1024;
const CHUNK_PIPELINE_CONCURRENCY: usize = 6;
const CHUNK_MAX_ATTEMPTS: usize = 3;
const CHUNK_RETRY_BACKOFFS_MS: [u64; 2] = [300, 800];
const TASK_MAX_ATTEMPTS: usize = 3;
const TASK_RETRY_BACKOFFS_MS: [u64; 2] = [800, 2_000];
const FILE_WRITE_BUFFER_BYTES: usize = 256 * 1024;
const PROGRESS_UPDATE_INTERVAL_BYTES: u64 = 512 * 1024;
const PROGRESS_UPDATE_MIN_INTERVAL: Duration = Duration::from_millis(500);
#[cfg(target_os = "android")]
const NOTIFICATION_UPDATE_MIN_INTERVAL: Duration = Duration::from_millis(800);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CancelSignal {
    Running,
    Pause,
    Cancel,
}

type CancellationMap = Mutex<HashMap<(String, String), watch::Sender<CancelSignal>>>;
type LatestTaskMap = Mutex<HashMap<(String, String), u64>>;

static NEXT_DOWNLOAD_TASK_ID: AtomicU64 = AtomicU64::new(1);

/// Manages background track and playlist downloads with concurrency limits, resume, and cancellation.
pub struct DownloadManager {
    http: Client,
    db: Arc<Database>,
    plugin_host: Arc<PluginHost>,
    downloads_dir: PathBuf,
    semaphore: Arc<Semaphore>,
    cancellations: Arc<CancellationMap>,
    latest_tasks: Arc<LatestTaskMap>,
    app_handle: Option<tauri::AppHandle>,
    last_notify_at: Arc<Mutex<Option<Instant>>>,
}

impl DownloadManager {
    /// Creates a new [`DownloadManager`] storing audio files under `downloads_dir`.
    pub fn new(
        db: Arc<Database>,
        plugin_host: Arc<PluginHost>,
        downloads_dir: PathBuf,
    ) -> AppResult<Self> {
        std::fs::create_dir_all(&downloads_dir).map_err(|err| {
            AppError::Download(format!("failed to create downloads directory: {err}"))
        })?;
        let http = Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .read_timeout(Duration::from_secs(20))
            .pool_max_idle_per_host(32)
            .tcp_nodelay(true)
            .redirect(crate::plugins::url_guard::redirect_policy())
            .build()
            .map_err(|err| AppError::Download(format!("failed to build HTTP client: {err}")))?;

        Ok(Self {
            http,
            db,
            plugin_host,
            downloads_dir,
            semaphore: Arc::new(Semaphore::new(MAX_CONCURRENT_DOWNLOADS)),
            cancellations: Arc::new(Mutex::new(HashMap::new())),
            latest_tasks: Arc::new(Mutex::new(HashMap::new())),
            app_handle: None,
            last_notify_at: Arc::new(Mutex::new(None)),
        })
    }

    /// Attaches a Tauri [`tauri::AppHandle`] used to dispatch native Android download notifications.
    pub fn with_app_handle(mut self, app_handle: tauri::AppHandle) -> Self {
        self.app_handle = Some(app_handle);
        self
    }

    /// Queues a single track for background download, or returns the existing completed/active record.
    pub async fn download_track(
        &self,
        track: Track,
        quality: Option<StreamQuality>,
    ) -> AppResult<DownloadItem> {
        self.db.upsert_track(&track)?;
        let _ = self
            .db
            .clear_deleted_download_tombstone(&track.plugin_id, &track.id);

        if let Some(existing) = self
            .db
            .get_completed_download(&track.plugin_id, &track.id)?
        {
            if !existing.file_path.is_empty() && Path::new(&existing.file_path).exists() {
                return Ok(existing);
            }
        }

        let key = (track.plugin_id.clone(), track.id.clone());
        let cancel_rx = {
            let mut guard = self
                .cancellations
                .lock()
                .map_err(|_| AppError::Download("cancellation map poisoned".to_string()))?;
            if guard.contains_key(&key) {
                if let Some(existing) = self.db.get_download(&track.plugin_id, &track.id)? {
                    return Ok(existing);
                }
            }
            let (tx, rx) = watch::channel(CancelSignal::Running);
            guard.insert(key.clone(), tx);
            rx
        };

        let existing_bytes = self
            .db
            .get_download(&track.plugin_id, &track.id)?
            .map(|d| d.bytes_downloaded)
            .unwrap_or(0);
        let item = self
            .db
            .upsert_download(&track, "", "", 0, existing_bytes, 0, "queued", None)?;

        publish_download_notification(
            &self.db,
            self.app_handle.as_ref(),
            &self.last_notify_at,
            true,
        );

        let task_id = NEXT_DOWNLOAD_TASK_ID.fetch_add(1, Ordering::Relaxed);
        if let Ok(mut latest_guard) = self.latest_tasks.lock() {
            latest_guard.insert(key.clone(), task_id);
        }

        let ctx = DownloadTaskContext {
            task_id,
            http: self.http.clone(),
            db: Arc::clone(&self.db),
            plugin_host: Arc::clone(&self.plugin_host),
            downloads_dir: self.downloads_dir.clone(),
            semaphore: Arc::clone(&self.semaphore),
            cancellations: Arc::clone(&self.cancellations),
            latest_tasks: Arc::clone(&self.latest_tasks),
            app_handle: self.app_handle.clone(),
            last_notify_at: Arc::clone(&self.last_notify_at),
        };

        tokio::spawn(async move {
            run_download_task(ctx, track, quality.unwrap_or_default(), cancel_rx).await;
        });

        Ok(item)
    }

    /// Saves a playlist for offline access and queues all non-downloaded tracks.
    pub async fn download_playlist(
        &self,
        playlist: Playlist,
        tracks: Option<Vec<Track>>,
        quality: Option<StreamQuality>,
    ) -> AppResult<Vec<DownloadItem>> {
        let resolved_tracks = match tracks {
            Some(list) => list,
            None => {
                self.plugin_host
                    .get_playlist_tracks(&playlist.plugin_id, &playlist.id)
                    .await?
            }
        };

        self.db.save_offline_playlist(&playlist, &resolved_tracks)?;

        let mut items = Vec::with_capacity(resolved_tracks.len());
        for track in resolved_tracks {
            if let Some(existing) = self
                .db
                .get_completed_download(&track.plugin_id, &track.id)?
            {
                if !existing.file_path.is_empty() && Path::new(&existing.file_path).exists() {
                    items.push(existing);
                    continue;
                }
            }
            items.push(self.download_track(track, quality).await?);
        }

        Ok(items)
    }

    /// Cancels an active or queued download for `(plugin_id, track_id)`.
    pub async fn cancel_download(&self, plugin_id: &str, track_id: &str) -> AppResult<()> {
        let sender = {
            let mut guard = self
                .cancellations
                .lock()
                .map_err(|_| AppError::Download("cancellation map poisoned".to_string()))?;
            guard.remove(&(plugin_id.to_string(), track_id.to_string()))
        };

        if let Some(tx) = sender {
            let _ = tx.send(CancelSignal::Cancel);
        }

        if let Some(existing) = self.db.get_download(plugin_id, track_id)? {
            if existing.status == "queued" || existing.status == "downloading" {
                self.db
                    .mark_download_failed(plugin_id, track_id, "cancelled", None)?;
            }
            // The user removed it: without a tombstone the next sync queues it again.
            if existing.status != "completed" {
                self.db
                    .record_deleted_download_tombstone(plugin_id, track_id)?;
            }
        }
        publish_download_notification(
            &self.db,
            self.app_handle.as_ref(),
            &self.last_notify_at,
            true,
        );
        Ok(())
    }

    /// Cancels any active transfer, deletes downloaded/partial files, and removes the DB row.
    pub async fn delete_download(&self, plugin_id: &str, track_id: &str) -> AppResult<()> {
        self.cancel_download(plugin_id, track_id).await?;

        if let Some(existing) = self.db.get_download(plugin_id, track_id)? {
            if !existing.file_path.is_empty() {
                let final_path = PathBuf::from(&existing.file_path);
                let part_path = part_path_for(&final_path);
                // Only a completed row owns its final name; otherwise it may be another song's file.
                if existing.status == "completed" && !self.newer_row_owns(&existing)? {
                    let _ = tokio::fs::remove_file(&final_path).await;
                }
                let _ = tokio::fs::remove_file(&part_path).await;
            }
        }

        let prefix = format!(
            "{}_{}.",
            sanitize_filename_component(plugin_id),
            sanitize_filename_component(track_id)
        );
        let staging_prefix = format!("{}.", staging_stem(plugin_id, track_id));
        if let Ok(mut entries) = tokio::fs::read_dir(&self.downloads_dir).await {
            while let Ok(Some(entry)) = entries.next_entry().await {
                if let Some(name) = entry.file_name().to_str() {
                    if name.starts_with(&prefix) || name.starts_with(&staging_prefix) {
                        let _ = tokio::fs::remove_file(entry.path()).await;
                    }
                }
            }
        }

        self.db.delete_download(plugin_id, track_id)?;
        let _ = self
            .db
            .record_deleted_download_tombstone(plugin_id, track_id);
        publish_download_notification(
            &self.db,
            self.app_handle.as_ref(),
            &self.last_notify_at,
            true,
        );
        Ok(())
    }

    /// Whether the file under `item`'s path now belongs to another song: one that took the name
    /// after this file was removed outside the app.
    fn newer_row_owns(&self, item: &DownloadItem) -> AppResult<bool> {
        Ok(self.db.list_downloads()?.iter().any(|other| {
            (&other.track.plugin_id, &other.track.id) != (&item.track.plugin_id, &item.track.id)
                && other.status == "completed"
                && other.file_path == item.file_path
                && other.downloaded_at >= item.downloaded_at
        }))
    }

    /// Pauses all queued or active downloads while preserving `.part` files for later resume.
    pub async fn pause_all(&self) -> AppResult<Vec<DownloadItem>> {
        let senders: Vec<watch::Sender<CancelSignal>> = {
            let mut guard = self
                .cancellations
                .lock()
                .map_err(|_| AppError::Download("cancellation map poisoned".to_string()))?;
            guard.drain().map(|(_, tx)| tx).collect()
        };
        for tx in &senders {
            let _ = tx.send(CancelSignal::Pause);
        }

        // Wait briefly for active tasks to flush buffered bytes into `.part` files before returning.
        if !senders.is_empty() {
            let _ = tokio::time::timeout(Duration::from_secs(2), async {
                for tx in &senders {
                    tx.closed().await;
                }
            })
            .await;
        }

        self.db.mark_active_downloads_paused()?;
        publish_download_notification(
            &self.db,
            self.app_handle.as_ref(),
            &self.last_notify_at,
            true,
        );
        self.db.list_downloads()
    }

    /// Resumes all paused, failed, cancelled, or queued downloads from preserved partial files.
    pub async fn resume_all(&self, quality: Option<StreamQuality>) -> AppResult<Vec<DownloadItem>> {
        let downloads = self.db.list_downloads()?;
        let active_keys: std::collections::HashSet<(String, String)> = {
            let guard = self
                .cancellations
                .lock()
                .map_err(|_| AppError::Download("cancellation map poisoned".to_string()))?;
            guard.keys().cloned().collect()
        };

        for item in downloads {
            let key = (item.track.plugin_id.clone(), item.track.id.clone());
            let should_resume = matches!(
                item.status.as_str(),
                "paused" | "failed" | "cancelled" | "queued"
            ) && !active_keys.contains(&key);
            if should_resume {
                self.download_track(item.track, quality).await?;
            }
        }

        publish_download_notification(
            &self.db,
            self.app_handle.as_ref(),
            &self.last_notify_at,
            true,
        );
        self.db.list_downloads()
    }

    /// Lists all tracked download records.
    pub fn list_downloads(&self) -> AppResult<Vec<DownloadItem>> {
        self.db.list_downloads()
    }

    /// Lists all saved offline playlists and their tracks.
    pub fn list_offline_playlists(&self) -> AppResult<Vec<OfflinePlaylist>> {
        self.db.list_offline_playlists()
    }

    /// Computes total disk usage under `downloads_dir` plus completed and cached track counts.
    pub fn get_storage_stats(&self) -> AppResult<StorageStats> {
        let mut total_bytes: u64 = 0;
        if self.downloads_dir.exists() {
            let entries = std::fs::read_dir(&self.downloads_dir).map_err(|err| {
                AppError::Download(format!("failed to read downloads directory: {err}"))
            })?;
            for entry in entries.flatten() {
                if let Ok(meta) = entry.metadata() {
                    if meta.is_file() {
                        total_bytes = total_bytes.saturating_add(meta.len());
                    }
                }
            }
        }

        let downloads = self.db.list_downloads()?;
        let downloaded_tracks = downloads
            .iter()
            .filter(|d| d.status == "completed")
            .count() as u32;
        let cached_tracks = self.db.count_cached_tracks()?;

        Ok(StorageStats {
            total_bytes,
            downloaded_tracks,
            cached_tracks,
        })
    }

    /// Cancels all active downloads, removes all downloaded files, and clears download DB tables.
    pub async fn clear_all_downloads(&self) -> AppResult<()> {
        let senders: Vec<watch::Sender<CancelSignal>> = {
            let mut guard = self
                .cancellations
                .lock()
                .map_err(|_| AppError::Download("cancellation map poisoned".to_string()))?;
            guard.drain().map(|(_, tx)| tx).collect()
        };
        for tx in senders {
            let _ = tx.send(CancelSignal::Cancel);
        }

        if self.downloads_dir.exists() {
            if let Ok(mut entries) = tokio::fs::read_dir(&self.downloads_dir).await {
                while let Ok(Some(entry)) = entries.next_entry().await {
                    let path = entry.path();
                    if path.is_file() {
                        let _ = tokio::fs::remove_file(path).await;
                    }
                }
            }
        }

        self.db.clear_downloads()?;
        publish_download_notification(
            &self.db,
            self.app_handle.as_ref(),
            &self.last_notify_at,
            true,
        );
        Ok(())
    }

    /// Probes any completed downloads whose cached track duration is `0:00` and repairs `track_cache`.
    pub fn backfill_missing_durations(&self) {
        let items = match self.db.list_downloads() {
            Ok(list) => list,
            Err(err) => {
                warn!(error = %err, "failed to list downloads for duration backfill");
                return;
            }
        };
        for item in items {
            if item.status != "completed" || item.track.duration_ms > 0 || item.file_path.is_empty() {
                continue;
            }
            let path = Path::new(&item.file_path);
            if !path.is_file() {
                continue;
            }
            if let Some(dur_ms) = resolve_completed_duration_ms(path, item.bitrate, item.bytes_total) {
                if let Err(err) = self.db.update_track_duration(
                    &item.track.plugin_id,
                    &item.track.id,
                    dur_ms,
                ) {
                    warn!(track_id = %item.track.id, error = %err, "failed to backfill track duration");
                }
            }
        }
    }

    /// Renames existing legacy `<plugin_id>_<track_id>.<ext>` downloads to `<Artist> - <Title>.<ext>`
    /// and writes audio tags (Title / Artist / Album) where supported.
    pub fn migrate_legacy_filenames(&self) {
        let items = match self.db.list_downloads() {
            Ok(list) => list,
            Err(err) => {
                warn!(error = %err, "failed to list downloads for filename migration");
                return;
            }
        };

        for item in items {
            if item.status != "completed" || item.file_path.is_empty() {
                continue;
            }
            let path = PathBuf::from(&item.file_path);
            if !path.is_file() {
                continue;
            }
            let legacy_stem = format!(
                "{}_{}",
                sanitize_filename_component(&item.track.plugin_id),
                sanitize_filename_component(&item.track.id)
            );
            if path.file_stem().and_then(|s| s.to_str()) != Some(legacy_stem.as_str()) {
                continue;
            }
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| extension_from_mime(&item.mime_type));
            let parent = path.parent().unwrap_or(&self.downloads_dir);
            let _guard = FINAL_NAME_LOCK.lock().unwrap_or_else(|e| e.into_inner());
            let new_name = build_download_filename(parent, &item.track, ext, Some(&path));
            let new_path = parent.join(new_name);
            if new_path != path {
                if let Err(err) = std::fs::rename(&path, &new_path) {
                    warn!(
                        old = %path.display(),
                        new = %new_path.display(),
                        error = %err,
                        "failed to rename legacy download"
                    );
                    continue;
                }
                if let Err(err) = self.db.update_download_file_path(
                    &item.track.plugin_id,
                    &item.track.id,
                    &new_path.to_string_lossy(),
                ) {
                    warn!(
                        track_id = %item.track.id,
                        error = %err,
                        "failed to persist migrated download path"
                    );
                    let _ = std::fs::rename(&new_path, &path);
                    continue;
                }
                write_audio_metadata(&new_path, &item.track);
            }
        }
    }
}

/// Probes a local audio file's duration in milliseconds using `lofty`, falling back to `symphonia` on desktop.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn probe_audio_duration_ms(path: &Path) -> Option<u64> {
    use lofty::prelude::AudioFile;
    use lofty::probe::Probe;
    use symphonia::core::formats::probe::Hint;
    use symphonia::core::formats::{FormatOptions, TrackType};
    use symphonia::core::io::MediaSourceStream;
    use symphonia::core::meta::MetadataOptions;

    if let Ok(tagged) = Probe::open(path).and_then(|p| p.read()) {
        let ms = tagged.properties().duration().as_millis() as u64;
        if ms > 0 {
            return Some(ms);
        }
    }

    let file = std::fs::File::open(path).ok()?;
    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let format = symphonia::default::get_probe()
        .probe(&hint, mss, FormatOptions::default(), MetadataOptions::default())
        .ok()?;
    let selected = format
        .default_track(TrackType::Audio)
        .or_else(|| format.first_track_known_codec(TrackType::Audio))?;
    let dur = selected
        .time_base
        .zip(selected.duration)
        .and_then(|(tb, d)| tb.calc_duration(d))?;
    let ms = dur.as_nanos().max(0) as u64 / 1_000_000;
    (ms > 0).then_some(ms)
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn probe_audio_duration_ms(_path: &Path) -> Option<u64> {
    None
}

fn resolve_completed_duration_ms(path: &Path, bitrate_kbps: u32, total_bytes: u64) -> Option<u64> {
    if let Some(ms) = probe_audio_duration_ms(path).filter(|&d| d > 0) {
        return Some(ms);
    }
    let bytes = if total_bytes > 0 {
        total_bytes
    } else {
        std::fs::metadata(path).ok().map(|m| m.len()).unwrap_or(0)
    };
    if bitrate_kbps > 0 && bytes > 0 {
        let est_ms = bytes.saturating_mul(8) / u64::from(bitrate_kbps);
        if est_ms > 0 {
            return Some(est_ms);
        }
    }
    None
}

struct DownloadTaskContext {
    task_id: u64,
    http: Client,
    db: Arc<Database>,
    plugin_host: Arc<PluginHost>,
    downloads_dir: PathBuf,
    semaphore: Arc<Semaphore>,
    cancellations: Arc<CancellationMap>,
    latest_tasks: Arc<LatestTaskMap>,
    app_handle: Option<tauri::AppHandle>,
    last_notify_at: Arc<Mutex<Option<Instant>>>,
}

enum TaskOutcome {
    Completed {
        final_path: PathBuf,
        mime_type: String,
        bitrate: u32,
        total_bytes: u64,
    },
    Paused,
    Cancelled {
        part_path: Option<PathBuf>,
    },
}

#[derive(Debug)]
enum TransferError {
    Paused,
    Cancelled,
    Forbidden(String),
    Failed(String),
}

enum ChunkAttemptError {
    Fatal(TransferError),
    Retryable(String),
}

fn signal_to_error(signal: CancelSignal) -> TransferError {
    match signal {
        CancelSignal::Pause => TransferError::Paused,
        CancelSignal::Cancel | CancelSignal::Running => TransferError::Cancelled,
    }
}

fn signal_to_outcome(signal: CancelSignal, part_path: Option<PathBuf>) -> TaskOutcome {
    match signal {
        CancelSignal::Pause => TaskOutcome::Paused,
        CancelSignal::Cancel | CancelSignal::Running => TaskOutcome::Cancelled { part_path },
    }
}

#[cfg(target_os = "android")]
fn publish_download_notification(
    db: &Database,
    app_handle: Option<&tauri::AppHandle>,
    last_notify_at: &Mutex<Option<Instant>>,
    force: bool,
) {
    use tauri_plugin_android_audio::{AndroidAudioExt, DownloadNotificationRequest};

    let Some(app) = app_handle else {
        return;
    };

    if !force {
        if let Ok(mut guard) = last_notify_at.lock() {
            if let Some(prev) = *guard {
                if prev.elapsed() < NOTIFICATION_UPDATE_MIN_INTERVAL {
                    return;
                }
            }
            *guard = Some(Instant::now());
        }
    } else if let Ok(mut guard) = last_notify_at.lock() {
        *guard = Some(Instant::now());
    }

    let Ok(items) = db.list_downloads() else {
        return;
    };

    let mut active_count: u32 = 0;
    let mut completed_count: u32 = 0;
    let mut failed_count: u32 = 0;
    let mut paused_count: u32 = 0;
    let mut current_title: Option<String> = None;
    let mut active_bytes_dl: u64 = 0;
    let mut active_bytes_total: u64 = 0;

    for item in &items {
        match item.status.as_str() {
            "downloading" | "queued" => {
                active_count = active_count.saturating_add(1);
                if item.status == "downloading" || current_title.is_none() {
                    current_title = Some(item.track.title.clone());
                }
                if item.bytes_total > 0 {
                    active_bytes_dl = active_bytes_dl.saturating_add(item.bytes_downloaded);
                    active_bytes_total = active_bytes_total.saturating_add(item.bytes_total);
                }
            }
            "paused" => {
                paused_count = paused_count.saturating_add(1);
                if item.bytes_total > 0 {
                    active_bytes_dl = active_bytes_dl.saturating_add(item.bytes_downloaded);
                    active_bytes_total = active_bytes_total.saturating_add(item.bytes_total);
                }
            }
            "completed" => {
                completed_count = completed_count.saturating_add(1);
            }
            "failed" => {
                failed_count = failed_count.saturating_add(1);
            }
            _ => {}
        }
    }

    let dismiss =
        active_count == 0 && paused_count == 0 && completed_count == 0 && failed_count == 0;
    let progress_percent = if active_bytes_total > 0 {
        ((active_bytes_dl.saturating_mul(100)) / active_bytes_total).min(100) as u32
    } else if active_count == 0 && paused_count == 0 && completed_count > 0 {
        100
    } else {
        0
    };

    let payload = DownloadNotificationRequest {
        active_count,
        completed_count,
        failed_count,
        paused_count,
        progress_percent,
        current_title,
        dismiss,
    };

    let app_clone = app.clone();
    let _ = tauri::async_runtime::spawn_blocking(move || {
        let _ = app_clone
            .android_audio()
            .update_download_notification(payload);
    });
}

#[cfg(not(target_os = "android"))]
fn publish_download_notification(
    _db: &Database,
    _app_handle: Option<&tauri::AppHandle>,
    _last_notify_at: &Mutex<Option<Instant>>,
    _force: bool,
) {
}

async fn run_download_task(
    ctx: DownloadTaskContext,
    track: Track,
    quality: StreamQuality,
    mut cancel_rx: watch::Receiver<CancelSignal>,
) {
    let key = (track.plugin_id.clone(), track.id.clone());

    let outcome: Result<TaskOutcome, String> = async {
        let _permit = tokio::select! {
            permit_res = ctx.semaphore.acquire() => {
                permit_res.map_err(|_| "download semaphore closed".to_string())?
            }
            _ = cancel_rx.changed() => {
                let signal = *cancel_rx.borrow();
                return Ok(signal_to_outcome(signal, None));
            }
        };

        let cur_signal = *cancel_rx.borrow();
        if cur_signal != CancelSignal::Running {
            return Ok(signal_to_outcome(cur_signal, None));
        }

        let is_current_task = || {
            ctx.latest_tasks
                .lock()
                .map(|g| g.get(&key).copied() == Some(ctx.task_id))
                .unwrap_or(true)
        };
        if !is_current_task() {
            return Ok(TaskOutcome::Paused);
        }

        let existing_bytes = ctx
            .db
            .get_download(&track.plugin_id, &track.id)
            .ok()
            .flatten()
            .map(|d| d.bytes_downloaded)
            .unwrap_or(0);
        let _ = ctx.db.upsert_download(
            &track,
            "",
            "",
            0,
            existing_bytes,
            0,
            "downloading",
            None,
        );
        publish_download_notification(
            &ctx.db,
            ctx.app_handle.as_ref(),
            &ctx.last_notify_at,
            true,
        );

        tokio::fs::create_dir_all(&ctx.downloads_dir)
            .await
            .map_err(|err| format!("failed to ensure downloads dir: {err}"))?;

        for attempt in 0..TASK_MAX_ATTEMPTS {
            let resolve_res = tokio::select! {
                res = ctx.plugin_host.resolve_stream_with_priority(
                    &track,
                    quality,
                    crate::plugins::host::StreamResolvePriority::Background,
                ) => res,
                _ = cancel_rx.changed() => {
                    let signal = *cancel_rx.borrow();
                    return Ok(signal_to_outcome(signal, None));
                }
            };

            let stream = match resolve_res {
                Ok(stream) => stream,
                Err(err) => {
                    let err_msg = err.to_string();
                    if attempt + 1 < TASK_MAX_ATTEMPTS && !is_non_retryable_download_error(&err_msg) {
                        warn!(
                            track_id = %track.id,
                            attempt = attempt + 1,
                            error = %err_msg,
                            "stream resolution failed; invalidating cache and retrying"
                        );
                        ctx.plugin_host.invalidate_stream(&track.plugin_id, &track.id);
                        let backoff = Duration::from_millis(TASK_RETRY_BACKOFFS_MS[attempt]);
                        tokio::select! {
                            _ = tokio::time::sleep(backoff) => continue,
                            _ = cancel_rx.changed() => {
                                let signal = *cancel_rx.borrow();
                                return Ok(signal_to_outcome(signal, None));
                            }
                        }
                    }
                    return Err(err_msg);
                }
            };

            let sig = *cancel_rx.borrow();
            if sig != CancelSignal::Running {
                return Ok(signal_to_outcome(sig, None));
            }

            let ext = extension_from_mime(&stream.mime_type);
            // The readable name is chosen only once the file is complete. Until then the row and
            // the partial file use a name that belongs to this song alone.
            let staging_path = ctx.downloads_dir.join(format!(
                "{}.{}.{ext}",
                staging_stem(&track.plugin_id, &track.id),
                encode_tag(&stream)
            ));
            let part_path = part_path_for(&staging_path);

            let existing_bytes = tokio::fs::metadata(&part_path)
                .await
                .map(|m| m.len())
                .unwrap_or(0);

            let _ = ctx.db.upsert_download(
                &track,
                &staging_path.to_string_lossy(),
                &stream.mime_type,
                stream.bitrate,
                existing_bytes,
                0,
                "downloading",
                None,
            );

            let transfer_result = if let Some((parsed_url, clen)) = parse_googlevideo_clen(&stream.url) {
                download_googlevideo_chunked(
                    &ctx.http,
                    &ctx.db,
                    &track,
                    &parsed_url,
                    clen,
                    &stream,
                    &part_path,
                    &mut cancel_rx,
                    ctx.app_handle.as_ref(),
                    &ctx.last_notify_at,
                )
                .await
            } else {
                download_streaming_with_resume(
                    &ctx.http,
                    &ctx.db,
                    &track,
                    &stream,
                    &part_path,
                    &mut cancel_rx,
                    ctx.app_handle.as_ref(),
                    &ctx.last_notify_at,
                )
                .await
            };

            match transfer_result {
                Ok(total_bytes) => {
                    let final_path = finalize_download(&ctx.downloads_dir, &track, ext, &part_path)
                        .map_err(|err| format!("failed to finalize downloaded file: {err}"))?;
                    cleanup_stale_part_files(&ctx.downloads_dir, &track.plugin_id, &track.id).await;
                    let meta_path = final_path.clone();
                    let meta_track = track.clone();
                    let _ = tokio::task::spawn_blocking(move || {
                        write_audio_metadata(&meta_path, &meta_track);
                    })
                    .await;
                    return Ok(TaskOutcome::Completed {
                        final_path,
                        mime_type: stream.mime_type,
                        bitrate: stream.bitrate,
                        total_bytes,
                    });
                }
                Err(TransferError::Paused) => {
                    return Ok(TaskOutcome::Paused);
                }
                Err(TransferError::Cancelled) => {
                    return Ok(TaskOutcome::Cancelled {
                        part_path: Some(part_path),
                    });
                }
                Err(TransferError::Forbidden(msg)) | Err(TransferError::Failed(msg)) => {
                    if attempt + 1 < TASK_MAX_ATTEMPTS && !is_non_retryable_download_error(&msg) {
                        warn!(
                            track_id = %track.id,
                            attempt = attempt + 1,
                            error = %msg,
                            "download transfer failed; invalidating cache, re-resolving stream URL, and retrying"
                        );
                        ctx.plugin_host.invalidate_stream(&track.plugin_id, &track.id);
                        let backoff = Duration::from_millis(TASK_RETRY_BACKOFFS_MS[attempt]);
                        tokio::select! {
                            _ = tokio::time::sleep(backoff) => continue,
                            _ = cancel_rx.changed() => {
                                let signal = *cancel_rx.borrow();
                                return Ok(signal_to_outcome(signal, Some(part_path)));
                            }
                        }
                    }
                    return Err(msg);
                }
            }
        }

        Err(format!("download failed after {TASK_MAX_ATTEMPTS} attempts"))
    }
    .await;

    let is_latest_task = ctx
        .latest_tasks
        .lock()
        .map(|g| g.get(&key).copied() == Some(ctx.task_id))
        .unwrap_or(true);
    if !is_latest_task {
        return;
    }

    if let Ok(mut guard) = ctx.cancellations.lock() {
        guard.remove(&key);
    }

    match outcome {
        Ok(TaskOutcome::Completed {
            final_path,
            mime_type,
            bitrate,
            total_bytes,
        }) => {
            if track.duration_ms == 0 {
                if let Some(dur_ms) = resolve_completed_duration_ms(&final_path, bitrate, total_bytes) {
                    let _ = ctx
                        .db
                        .update_track_duration(&track.plugin_id, &track.id, dur_ms);
                }
            }
            if let Err(err) = ctx.db.mark_download_completed(
                &track.plugin_id,
                &track.id,
                &final_path.to_string_lossy(),
                &mime_type,
                bitrate,
                total_bytes,
            ) {
                warn!(track_id = %track.id, error = %err, "failed to mark download completed");
            }
        }
        Ok(TaskOutcome::Paused) => {
            let _ = ctx.db.mark_download_paused(&track.plugin_id, &track.id);
        }
        Ok(TaskOutcome::Cancelled { part_path }) => {
            if let Some(path) = part_path {
                let _ = tokio::fs::remove_file(path).await;
            }
            let _ = ctx
                .db
                .mark_download_failed(&track.plugin_id, &track.id, "cancelled", None);
        }
        Err(msg) => {
            warn!(track_id = %track.id, error = %msg, "track download failed");
            let summary = summarize_download_error(&msg);
            let _ = ctx.db.mark_download_failed(
                &track.plugin_id,
                &track.id,
                "failed",
                Some(&summary),
            );
        }
    }

    publish_download_notification(
        &ctx.db,
        ctx.app_handle.as_ref(),
        &ctx.last_notify_at,
        true,
    );
}

/// Fetches a single googlevideo byte-range chunk into memory so retries never leave partial bytes in `.part`.
async fn fetch_googlevideo_chunk(
    http: &Client,
    chunk_url: &Url,
    stream: &AudioStream,
    offset: u64,
    end: u64,
    expected_len: usize,
    cancel_rx: &mut watch::Receiver<CancelSignal>,
) -> Result<Vec<u8>, ChunkAttemptError> {
    let mut req = http.get(chunk_url.clone());
    req = apply_stream_headers(req, stream);

    let mut response = tokio::select! {
        res = req.send() => {
            res.map_err(|err| ChunkAttemptError::Retryable(format!("chunk request failed: {err}")))?
        }
        _ = cancel_rx.changed() => {
            return Err(ChunkAttemptError::Fatal(signal_to_error(*cancel_rx.borrow())));
        }
    };

    let status = response.status();
    if matches!(
        status,
        StatusCode::FORBIDDEN | StatusCode::UNAUTHORIZED | StatusCode::NOT_FOUND | StatusCode::GONE
    ) {
        return Err(ChunkAttemptError::Fatal(TransferError::Forbidden(format!(
            "HTTP {status}"
        ))));
    }
    if status.is_server_error() || status == StatusCode::TOO_MANY_REQUESTS {
        return Err(ChunkAttemptError::Retryable(format!(
            "chunk HTTP {status} for range {offset}-{end}"
        )));
    }
    if !status.is_success() {
        return Err(ChunkAttemptError::Fatal(TransferError::Failed(format!(
            "chunk HTTP {status} for range {offset}-{end}"
        ))));
    }

    let mut buf = Vec::with_capacity(expected_len);
    loop {
        let next_chunk = tokio::select! {
            chunk = response.chunk() => {
                chunk.map_err(|err| ChunkAttemptError::Retryable(format!("chunk body error: {err}")))?
            }
            _ = cancel_rx.changed() => {
                return Err(ChunkAttemptError::Fatal(signal_to_error(*cancel_rx.borrow())));
            }
        };

        let Some(bytes) = next_chunk else {
            break;
        };
        buf.extend_from_slice(&bytes);
    }

    if buf.is_empty() {
        return Err(ChunkAttemptError::Retryable(format!(
            "empty chunk received at offset {offset}"
        )));
    }

    Ok(buf)
}

async fn fetch_chunk_with_retries(
    http: Client,
    chunk_url: Url,
    stream: AudioStream,
    offset: u64,
    end: u64,
    expected_len: usize,
    clen: u64,
    mut cancel_rx: watch::Receiver<CancelSignal>,
) -> Result<Vec<u8>, TransferError> {
    let mut last_retry_err: Option<String> = None;

    for attempt in 0..CHUNK_MAX_ATTEMPTS {
        let sig = *cancel_rx.borrow();
        if sig != CancelSignal::Running {
            return Err(signal_to_error(sig));
        }
        match fetch_googlevideo_chunk(
            &http,
            &chunk_url,
            &stream,
            offset,
            end,
            expected_len,
            &mut cancel_rx,
        )
        .await
        {
            Ok(buf) => return Ok(buf),
            Err(ChunkAttemptError::Fatal(err)) => return Err(err),
            Err(ChunkAttemptError::Retryable(msg)) => {
                last_retry_err = Some(msg);
                if attempt + 1 < CHUNK_MAX_ATTEMPTS {
                    let backoff = Duration::from_millis(CHUNK_RETRY_BACKOFFS_MS[attempt]);
                    tokio::select! {
                        _ = tokio::time::sleep(backoff) => {}
                        _ = cancel_rx.changed() => {
                            return Err(signal_to_error(*cancel_rx.borrow()));
                        }
                    }
                }
            }
        }
    }

    Err(TransferError::Failed(last_retry_err.unwrap_or_else(|| {
        format!("chunk failed after {CHUNK_MAX_ATTEMPTS} attempts at {offset}/{clen}")
    })))
}

#[allow(clippy::too_many_arguments)]
async fn download_googlevideo_chunked(
    http: &Client,
    db: &Database,
    track: &Track,
    base_url: &Url,
    clen: u64,
    stream: &AudioStream,
    part_path: &Path,
    cancel_rx: &mut watch::Receiver<CancelSignal>,
    app_handle: Option<&tauri::AppHandle>,
    last_notify_at: &Mutex<Option<Instant>>,
) -> Result<u64, TransferError> {
    let mut offset = tokio::fs::metadata(part_path)
        .await
        .map(|m| m.len())
        .unwrap_or(0);

    if offset > clen {
        let _ = tokio::fs::remove_file(part_path).await;
        offset = 0;
    }

    let raw_file = if offset > 0 {
        tokio::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(part_path)
            .await
    } else {
        tokio::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(part_path)
            .await
    }
    .map_err(|err| TransferError::Failed(format!("failed to open part file: {err}")))?;
    let mut file = BufWriter::with_capacity(FILE_WRITE_BUFFER_BYTES, raw_file);

    let _ = db.update_download_progress(&track.plugin_id, &track.id, offset, clen);
    publish_download_notification(db, app_handle, last_notify_at, false);
    let mut last_progress_update = Instant::now();

    let mut next_spawn_offset = offset;
    let mut inflight: VecDeque<tokio::task::JoinHandle<Result<Vec<u8>, TransferError>>> =
        VecDeque::with_capacity(CHUNK_PIPELINE_CONCURRENCY);

    let spawn_next = |spawn_off: u64| {
        let end = (spawn_off + GOOGLEVIDEO_CHUNK_BYTES - 1).min(clen - 1);
        let expected_len =
            usize::try_from(end - spawn_off + 1).unwrap_or(GOOGLEVIDEO_CHUNK_BYTES as usize);
        let mut chunk_url = base_url.clone();
        chunk_url
            .query_pairs_mut()
            .append_pair("range", &format!("{spawn_off}-{end}"));

        let handle = tokio::spawn(fetch_chunk_with_retries(
            http.clone(),
            chunk_url,
            stream.clone(),
            spawn_off,
            end,
            expected_len,
            clen,
            cancel_rx.clone(),
        ));
        (end + 1, handle)
    };

    while next_spawn_offset < clen && inflight.len() < CHUNK_PIPELINE_CONCURRENCY {
        let (next_off, handle) = spawn_next(next_spawn_offset);
        next_spawn_offset = next_off;
        inflight.push_back(handle);
    }

    while let Some(front) = inflight.pop_front() {
        let sig = *cancel_rx.borrow();
        if sig != CancelSignal::Running {
            front.abort();
            for handle in inflight {
                handle.abort();
            }
            if sig == CancelSignal::Pause {
                let _ = file.flush().await;
            }
            return Err(signal_to_error(sig));
        }

        while next_spawn_offset < clen && inflight.len() + 1 < CHUNK_PIPELINE_CONCURRENCY {
            let (next_off, handle) = spawn_next(next_spawn_offset);
            next_spawn_offset = next_off;
            inflight.push_back(handle);
        }

        let buf = match front.await {
            Ok(Ok(buf)) => buf,
            Ok(Err(err)) => {
                for handle in inflight {
                    handle.abort();
                }
                let _ = file.flush().await;
                return Err(err);
            }
            Err(join_err) => {
                for handle in inflight {
                    handle.abort();
                }
                let _ = file.flush().await;
                return Err(TransferError::Failed(format!(
                    "chunk task join failed: {join_err}"
                )));
            }
        };

        file.write_all(&buf)
            .await
            .map_err(|err| TransferError::Failed(format!("write part file failed: {err}")))?;
        offset = offset.saturating_add(buf.len() as u64);

        if offset >= clen || last_progress_update.elapsed() >= PROGRESS_UPDATE_MIN_INTERVAL {
            let _ = db.update_download_progress(&track.plugin_id, &track.id, offset, clen);
            publish_download_notification(db, app_handle, last_notify_at, false);
            last_progress_update = Instant::now();
        }
    }

    file.flush()
        .await
        .map_err(|err| TransferError::Failed(format!("flush part file failed: {err}")))?;
    Ok(offset)
}

#[allow(clippy::too_many_arguments)]
async fn download_streaming_with_resume(
    http: &Client,
    db: &Database,
    track: &Track,
    stream: &AudioStream,
    part_path: &Path,
    cancel_rx: &mut watch::Receiver<CancelSignal>,
    app_handle: Option<&tauri::AppHandle>,
    last_notify_at: &Mutex<Option<Instant>>,
) -> Result<u64, TransferError> {
    let existing_len = tokio::fs::metadata(part_path)
        .await
        .map(|m| m.len())
        .unwrap_or(0);

    let mut req = http.get(&stream.url);
    req = apply_stream_headers(req, stream);
    if existing_len > 0 {
        req = req.header(RANGE, format!("bytes={existing_len}-"));
    }

    let mut response = tokio::select! {
        res = req.send() => {
            res.map_err(|err| TransferError::Failed(format!("download request failed: {err}")))?
        }
        _ = cancel_rx.changed() => {
            return Err(signal_to_error(*cancel_rx.borrow()));
        }
    };

    if existing_len > 0 && response.status() == StatusCode::RANGE_NOT_SATISFIABLE {
        let _ = tokio::fs::remove_file(part_path).await;
        let retry_req = apply_stream_headers(http.get(&stream.url), stream);
        response = tokio::select! {
            res = retry_req.send() => {
                res.map_err(|err| TransferError::Failed(format!("retry request failed: {err}")))?
            }
            _ = cancel_rx.changed() => {
                return Err(signal_to_error(*cancel_rx.borrow()));
            }
        };
    }

    let status = response.status();
    if matches!(
        status,
        StatusCode::FORBIDDEN | StatusCode::UNAUTHORIZED | StatusCode::NOT_FOUND | StatusCode::GONE
    ) {
        return Err(TransferError::Forbidden(format!("HTTP {status}")));
    }
    if !status.is_success() {
        return Err(TransferError::Failed(format!("HTTP {status}")));
    }

    let resuming = existing_len > 0 && status == StatusCode::PARTIAL_CONTENT;
    let mut downloaded = if resuming { existing_len } else { 0 };
    let total_bytes = if resuming {
        parse_content_range_total(response.headers().get(reqwest::header::CONTENT_RANGE))
            .or_else(|| response.content_length().map(|len| existing_len + len))
            .unwrap_or(0)
    } else {
        response.content_length().unwrap_or(0)
    };

    let raw_file = if resuming {
        tokio::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(part_path)
            .await
    } else {
        tokio::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(part_path)
            .await
    }
    .map_err(|err| TransferError::Failed(format!("failed to open part file: {err}")))?;
    let mut file = BufWriter::with_capacity(FILE_WRITE_BUFFER_BYTES, raw_file);

    let _ = db.update_download_progress(&track.plugin_id, &track.id, downloaded, total_bytes);
    publish_download_notification(db, app_handle, last_notify_at, false);

    let mut since_update: u64 = 0;
    let mut last_progress_update = Instant::now();
    loop {
        let next_chunk = tokio::select! {
            chunk = response.chunk() => {
                match chunk {
                    Ok(bytes) => bytes,
                    Err(err) => {
                        let _ = file.flush().await;
                        return Err(TransferError::Failed(format!("stream read error: {err}")));
                    }
                }
            }
            _ = cancel_rx.changed() => {
                let sig = *cancel_rx.borrow();
                if sig == CancelSignal::Pause {
                    let _ = file.flush().await;
                }
                return Err(signal_to_error(sig));
            }
        };

        let Some(bytes) = next_chunk else {
            break;
        };

        file.write_all(&bytes)
            .await
            .map_err(|err| TransferError::Failed(format!("write part file failed: {err}")))?;

        let len = bytes.len() as u64;
        downloaded = downloaded.saturating_add(len);
        since_update = since_update.saturating_add(len);

        if since_update >= PROGRESS_UPDATE_INTERVAL_BYTES
            && last_progress_update.elapsed() >= PROGRESS_UPDATE_MIN_INTERVAL
        {
            let _ =
                db.update_download_progress(&track.plugin_id, &track.id, downloaded, total_bytes);
            publish_download_notification(db, app_handle, last_notify_at, false);
            since_update = 0;
            last_progress_update = Instant::now();
        }
    }

    if since_update > 0 {
        let _ = db.update_download_progress(
            &track.plugin_id,
            &track.id,
            downloaded,
            downloaded.max(total_bytes),
        );
    }

    file.flush()
        .await
        .map_err(|err| TransferError::Failed(format!("flush part file failed: {err}")))?;

    Ok(downloaded.max(total_bytes))
}

fn apply_stream_headers(
    mut req: reqwest::RequestBuilder,
    stream: &AudioStream,
) -> reqwest::RequestBuilder {
    if let Some(headers) = &stream.headers {
        for (name, value) in headers {
            req = req.header(name, value);
        }
    }
    req
}

fn parse_googlevideo_clen(raw_url: &str) -> Option<(Url, u64)> {
    let url = Url::parse(raw_url).ok()?;
    let host = url.host_str()?;
    if !host.contains("googlevideo.com") {
        return None;
    }
    let has_range = url.query_pairs().any(|(k, _)| k == "range");
    if has_range {
        return None;
    }
    let clen = url
        .query_pairs()
        .find(|(k, _)| k == "clen")
        .and_then(|(_, v)| v.parse::<u64>().ok())
        .filter(|&n| n > 0)?;
    Some((url, clen))
}

fn parse_content_range_total(header: Option<&reqwest::header::HeaderValue>) -> Option<u64> {
    let s = header?.to_str().ok()?;
    let (_, total) = s.split_once('/')?;
    total.trim().parse::<u64>().ok()
}

pub(crate) fn extension_from_mime(mime_type: &str) -> &'static str {
    let lower = mime_type.to_ascii_lowercase();
    if lower.contains("flac") {
        "flac"
    } else if lower.contains("wav") {
        "wav"
    } else if lower.contains("webm") {
        "webm"
    } else if lower.contains("mp4") || lower.contains("m4a") || lower.contains("aac") {
        "m4a"
    } else if lower.contains("mpeg") || lower.contains("mp3") {
        "mp3"
    } else if lower.contains("ogg") {
        "ogg"
    } else {
        "webm"
    }
}

pub(crate) fn sanitize_filename_component(input: &str) -> String {
    let sanitized: String = input
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if sanitized.is_empty() {
        "unknown".to_string()
    } else {
        sanitized
    }
}

pub(crate) fn sanitize_display_filename(input: &str) -> String {
    let cleaned: String = input
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
                ' '
            } else {
                c
            }
        })
        .collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = collapsed.trim_matches(|c: char| c == '.' || c.is_whitespace());
    let truncated: String = trimmed.chars().take(120).collect();
    truncated
        .trim_end_matches(|c: char| c == '.' || c.is_whitespace())
        .to_string()
}

pub(crate) fn build_download_filename(
    downloads_dir: &Path,
    track: &Track,
    ext: &str,
    owned_path: Option<&Path>,
) -> String {
    let title = track.title.trim();
    let artist = track
        .artists
        .first()
        .map(String::as_str)
        .map(str::trim)
        .filter(|a| !a.is_empty());

    let raw_stem = match artist {
        Some(a) if !title.is_empty() => {
            let prefix = format!("{} - ", a.to_ascii_lowercase());
            if title.to_ascii_lowercase().starts_with(&prefix) {
                title.to_string()
            } else {
                format!("{a} - {title}")
            }
        }
        Some(a) => a.to_string(),
        None => title.to_string(),
    };

    let stem = {
        let s = sanitize_display_filename(&raw_stem);
        if s.is_empty() {
            format!(
                "{}_{}",
                sanitize_filename_component(&track.plugin_id),
                sanitize_filename_component(&track.id)
            )
        } else {
            s
        }
    };

    let primary = format!("{stem}.{ext}");
    let primary_path = downloads_dir.join(&primary);
    let owned_matches = owned_path.is_some_and(|p| p == primary_path);
    if owned_matches || !primary_path.exists() {
        return primary;
    }

    let short_id: String = sanitize_filename_component(&track.id)
        .chars()
        .take(12)
        .collect();
    format!("{stem} [{short_id}].{ext}")
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn write_audio_metadata(path: &Path, track: &Track) {
    use lofty::config::WriteOptions;
    use lofty::prelude::{Accessor, AudioFile, TaggedFileExt};
    use lofty::tag::Tag;

    let Ok(mut tagged_file) = lofty::read_from_path(path) else {
        return;
    };
    let tag_type = tagged_file.primary_tag_type();
    if tagged_file.primary_tag_mut().is_none() {
        tagged_file.insert_tag(Tag::new(tag_type));
    }
    let Some(tag) = tagged_file.primary_tag_mut() else {
        return;
    };

    let title = track.title.trim();
    if !title.is_empty() {
        tag.set_title(title.to_string());
    }
    let artists: Vec<&str> = track
        .artists
        .iter()
        .map(String::as_str)
        .map(str::trim)
        .filter(|a| !a.is_empty())
        .collect();
    if !artists.is_empty() {
        tag.set_artist(artists.join(", "));
    }
    if let Some(album) = track.album.as_deref().map(str::trim).filter(|a| !a.is_empty()) {
        tag.set_album(album.to_string());
    }
    let _ = tagged_file.save_to_path(path, WriteOptions::default());
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn write_audio_metadata(_path: &Path, _track: &Track) {}

fn part_path_for(final_path: &Path) -> PathBuf {
    let mut os = final_path.as_os_str().to_os_string();
    os.push(".part");
    PathBuf::from(os)
}

/// Stem of a song's in-progress file, unique per plugin id and track id. Partial files named after
/// the readable title (older versions) are never resumed: they may hold another song's bytes.
fn staging_stem(plugin_id: &str, track_id: &str) -> String {
    format!("dl-{}", short_hash(&format!("{plugin_id}\0{track_id}")))
}

fn short_hash(input: &str) -> String {
    let digest = Sha256::digest(input.as_bytes());
    digest.iter().take(16).map(|b| format!("{b:02x}")).collect()
}

/// Tells encodes of one song apart, so a partial file is only continued with the same bytes.
/// Only what stays the same when a URL is re-resolved goes in.
fn encode_tag(stream: &AudioStream) -> String {
    let googlevideo = Url::parse(&stream.url)
        .ok()
        .filter(|url| url.host_str().is_some_and(|h| h.contains("googlevideo.com")));
    if let Some(url) = googlevideo {
        let param = |name: &str| {
            url.query_pairs()
                .find(|(key, _)| key == name)
                .map(|(_, value)| value.into_owned())
        };
        if let (Some(itag), Some(clen)) = (param("itag"), param("clen")) {
            let lmt = param("lmt").unwrap_or_default();
            return short_hash(&format!("{itag}\0{clen}\0{lmt}"));
        }
    }
    short_hash(&format!(
        "{}\0{}\0{}\0{}",
        stream.mime_type,
        stream.bitrate,
        stream.resolver_plugin_id,
        stream.resolved_track_id.as_deref().unwrap_or("")
    ))
}

/// Held while a readable name is picked and taken, so two songs cannot pick the same one.
static FINAL_NAME_LOCK: Mutex<()> = Mutex::new(());

/// Moves a finished partial file to its readable name without ever replacing an existing file.
fn finalize_download(
    downloads_dir: &Path,
    track: &Track,
    ext: &str,
    part_path: &Path,
) -> std::io::Result<PathBuf> {
    let _guard = FINAL_NAME_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let name = build_download_filename(downloads_dir, track, ext, None);
    let mut final_path = downloads_dir.join(&name);
    let stem = name.strip_suffix(&format!(".{ext}")).unwrap_or(&name);
    let mut n = 2;
    while final_path.exists() {
        final_path = downloads_dir.join(format!("{stem} ({n}).{ext}"));
        n += 1;
    }
    std::fs::rename(part_path, &final_path)?;
    Ok(final_path)
}

fn is_non_retryable_download_error(raw: &str) -> bool {
    let lower = agmusic_plugin_ytmusic::primary_error(raw).to_ascii_lowercase();
    [
        "not a bot",
        "login_required",
        "sign in to confirm",
        "video unavailable",
        "private video",
        "this video has been removed",
        "offline mode",
        "copyright",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

async fn cleanup_stale_part_files(downloads_dir: &Path, plugin_id: &str, track_id: &str) {
    let prefix = format!(
        "{}_{}.",
        sanitize_filename_component(plugin_id),
        sanitize_filename_component(track_id)
    );
    let staging_prefix = format!("{}.", staging_stem(plugin_id, track_id));
    if let Ok(mut entries) = tokio::fs::read_dir(downloads_dir).await {
        while let Ok(Some(entry)) = entries.next_entry().await {
            if let Some(name) = entry.file_name().to_str() {
                if (name.starts_with(&prefix) || name.starts_with(&staging_prefix))
                    && name.ends_with(".part")
                {
                    let _ = tokio::fs::remove_file(entry.path()).await;
                }
            }
        }
    }
}

/// Summarizes raw plugin or transfer error output into a concise user-facing message.
pub(crate) fn summarize_download_error(raw: &str) -> String {
    let raw = agmusic_plugin_ytmusic::primary_error(raw);
    if raw.contains("not a bot")
        || raw.contains("LOGIN_REQUIRED")
        || raw.contains("Sign in to confirm")
    {
        return "YouTube bot check blocked this track. Sign in to YouTube Music in Settings and tap Retry.".to_string();
    }

    let meaningful = raw
        .lines()
        .map(str::trim)
        .filter(|line| {
            !line.is_empty()
                && !line.starts_with("WARNING:")
                && !line.starts_with("It is strongly recommended")
                && !line.starts_with("Run \"")
                && !line.starts_with("To suppress")
        })
        .last()
        .unwrap_or_else(|| raw.trim());

    let mut clean = meaningful;
    loop {
        if let Some(rest) = clean.strip_prefix("ERROR:") {
            clean = rest.trim_start();
        } else if let Some(rest) = clean.strip_prefix("network error:") {
            clean = rest.trim_start();
        } else {
            break;
        }
    }

    let final_msg = if clean.is_empty() {
        meaningful
    } else {
        clean
    };

    const MAX_LEN: usize = 220;
    if final_msg.chars().count() <= MAX_LEN && final_msg.len() <= MAX_LEN {
        return final_msg.to_string();
    }

    let mut end = MAX_LEN.saturating_sub(3).min(final_msg.len());
    while end > 0 && !final_msg.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}...", &final_msg[..end])
}

#[cfg(test)]
mod tests {
    use agmusic_plugin_api::{
        CatalogPlugin, Plugin, PluginCapability, PluginManifest, PluginResult, SearchResult,
        SearchType, StreamResolverPlugin,
    };
    use async_trait::async_trait;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::*;

    struct LocalTestPlugin {
        manifest: PluginManifest,
        stream_url: String,
        playlist_tracks: Vec<Track>,
    }

    #[async_trait]
    impl Plugin for LocalTestPlugin {
        fn manifest(&self) -> &PluginManifest {
            &self.manifest
        }

        fn as_catalog(&self) -> Option<&dyn CatalogPlugin> {
            Some(self)
        }

        fn as_stream_resolver(&self) -> Option<&dyn StreamResolverPlugin> {
            Some(self)
        }
    }

    #[async_trait]
    impl CatalogPlugin for LocalTestPlugin {
        async fn search(&self, _query: &str, _search_type: SearchType) -> PluginResult<SearchResult> {
            Ok(SearchResult::default())
        }

        async fn get_playlist_tracks(&self, _playlist_id: &str) -> PluginResult<Vec<Track>> {
            Ok(self.playlist_tracks.clone())
        }
    }

    #[async_trait]
    impl StreamResolverPlugin for LocalTestPlugin {
        async fn resolve_stream(
            &self,
            track: &Track,
            _quality: StreamQuality,
        ) -> PluginResult<AudioStream> {
            Ok(AudioStream {
                url: self.stream_url.clone(),
                mime_type: "audio/mp4; codecs=\"mp4a.40.2\"".into(),
                bitrate: 128,
                expires_at: None,
                headers: None,
                resolver_plugin_id: self.manifest.id.clone(),
                resolved_track_id: Some(track.id.clone()),
            })
        }
    }

    fn test_manifest() -> PluginManifest {
        PluginManifest {
            id: "test".into(),
            name: "Test".into(),
            version: "1.0.0".into(),
            description: "Test".into(),
            author: "Cueform".into(),
            capabilities: vec![PluginCapability::Catalog, PluginCapability::StreamResolver],
            icon: None,
            homepage: None,
            ..Default::default()
        }
    }

    fn sample_track(id: &str) -> Track {
        Track {
            id: id.into(),
            plugin_id: "test".into(),
            title: format!("Track {id}"),
            artists: vec!["Artist".into()],
            album: None,
            album_id: None,
            duration_ms: 120_000,
            isrc: None,
            artwork_url: None,
            explicit: None,
        }
    }

    #[test]
    fn helpers_parse_extensions_filenames_and_googlevideo_clen() {
        assert_eq!(extension_from_mime("audio/webm; codecs=\"opus\""), "webm");
        assert_eq!(extension_from_mime("audio/mp4; codecs=\"mp4a.40.2\""), "m4a");
        assert_eq!(extension_from_mime("audio/mpeg"), "mp3");
        assert_eq!(extension_from_mime("audio/ogg"), "ogg");
        assert_eq!(sanitize_filename_component("yt/123?a=b"), "yt_123_a_b");
        assert_eq!(extension_from_mime("audio/flac"), "flac");
        assert_eq!(
            sanitize_display_filename("  Artist: \"Title\" / Track*?  "),
            "Artist Title Track"
        );

        let gv = "https://rr1.googlevideo.com/videoplayback?itag=251&clen=1048576";
        assert_eq!(parse_googlevideo_clen(gv).map(|(_, c)| c), Some(1_048_576));
        let gv_ranged = "https://rr1.googlevideo.com/videoplayback?itag=251&clen=1048576&range=0-100";
        assert!(parse_googlevideo_clen(gv_ranged).is_none());
        assert!(parse_googlevideo_clen("https://cdn.example.com/a.mp3?clen=100").is_none());
    }

    #[test]
    fn build_download_filename_formats_readable_names_handles_collisions_and_migrates_legacy() {
        let dir = std::env::temp_dir().join(format!("agmusic-name-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();

        let track = Track {
            id: "dQw4w9WgXcQ".into(),
            plugin_id: "ytmusic".into(),
            title: "Song: Demo?".into(),
            artists: vec!["Artist/One".into()],
            album: Some("Alb".into()),
            album_id: None,
            duration_ms: 120_000,
            isrc: None,
            artwork_url: None,
            explicit: None,
        };
        let first = build_download_filename(&dir, &track, "m4a", None);
        assert_eq!(first, "Artist One - Song Demo.m4a");

        // Pre-existing file from another track triggers [short_id] disambiguation.
        std::fs::write(dir.join(&first), b"other").unwrap();
        let colliding = build_download_filename(&dir, &track, "m4a", None);
        assert_eq!(colliding, "Artist One - Song Demo [dQw4w9WgXcQ].m4a");

        // Pre-existing file owned by the same track is reused cleanly.
        let owned = dir.join(&first);
        assert_eq!(build_download_filename(&dir, &track, "m4a", Some(&owned)), first);

        // Legacy ytmusic_<id>.m4a file migrates cleanly to readable filename and updates DB.
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        let mgr = DownloadManager::new(Arc::clone(&db), host, dir.clone()).unwrap();
        let legacy_track = Track {
            id: "abc_123".into(),
            plugin_id: "ytmusic".into(),
            title: "No More Talk".into(),
            artists: vec!["Yeat".into()],
            album: None,
            album_id: None,
            duration_ms: 180_000,
            isrc: None,
            artwork_url: None,
            explicit: None,
        };
        let legacy_path = dir.join("ytmusic_abc_123.m4a");
        std::fs::write(&legacy_path, b"audio-bytes").unwrap();
        db.upsert_download(
            &legacy_track,
            &legacy_path.to_string_lossy(),
            "audio/mp4",
            128,
            11,
            11,
            "completed",
            None,
        )
        .unwrap();

        mgr.migrate_legacy_filenames();

        let migrated_path = dir.join("Yeat - No More Talk.m4a");
        assert!(!legacy_path.exists());
        assert!(migrated_path.exists());
        let done = db.get_completed_download("ytmusic", "abc_123").unwrap().unwrap();
        assert_eq!(done.file_path, migrated_path.to_string_lossy());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn download_track_playlist_storage_stats_and_delete() {
        let payload = vec![b'A'; 4096];
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server_payload = payload.clone();
        let server = tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let body = server_payload.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 1024];
                    let _ = socket.read(&mut buf).await;
                    let header = format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    );
                    let _ = socket.write_all(header.as_bytes()).await;
                    let _ = socket.write_all(&body).await;
                });
            }
        });

        let temp_dir =
            std::env::temp_dir().join(format!("agmusic-dl-test-{}", uuid::Uuid::new_v4()));
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        let t1 = sample_track("track-1");
        host.register(Arc::new(LocalTestPlugin {
            manifest: test_manifest(),
            stream_url: format!("http://{addr}/audio.m4a"),
            playlist_tracks: vec![t1.clone()],
        }))
        .unwrap();

        let mgr = DownloadManager::new(Arc::clone(&db), Arc::clone(&host), temp_dir.clone()).unwrap();
        let playlist = Playlist {
            id: "pl-1".into(),
            plugin_id: "test".into(),
            title: "Offline Set".into(),
            description: None,
            owner: None,
            artwork_url: None,
            track_count: 1,
        };
        let queued = mgr.download_playlist(playlist, None, None).await.unwrap();
        assert_eq!(queued.len(), 1);

        // Wait briefly for local loopback download to finish
        for _ in 0..40 {
            if let Some(done) = db.get_completed_download("test", "track-1").unwrap() {
                assert_eq!(done.bytes_total, 4096);
                assert!(Path::new(&done.file_path).exists());
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        }
        assert!(db.get_completed_download("test", "track-1").unwrap().is_some());

        let stats = mgr.get_storage_stats().unwrap();
        assert_eq!(stats.downloaded_tracks, 1);
        assert_eq!(stats.total_bytes, 4096);
        assert_eq!(stats.cached_tracks, 1);
        assert_eq!(mgr.list_offline_playlists().unwrap().len(), 1);

        // Re-downloading returns already completed item immediately
        let skipped = mgr.download_track(t1, None).await.unwrap();
        assert_eq!(skipped.status, "completed");

        mgr.delete_download("test", "track-1").await.unwrap();
        assert!(mgr.list_downloads().unwrap().is_empty());
        assert_eq!(mgr.get_storage_stats().unwrap().total_bytes, 0);

        mgr.clear_all_downloads().await.unwrap();
        assert!(mgr.list_offline_playlists().unwrap().is_empty());

        server.abort();
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn transient_fallback_error_with_bot_trail_stays_retryable() {
        let raw = "network error: yt-dlp timed out after 40s; InnerTube: ANDROID_VR: Sign in to confirm you’re not a bot";
        assert!(!is_non_retryable_download_error(raw));
        assert_eq!(summarize_download_error(raw), "yt-dlp timed out after 40s");
        // No fallback error: the InnerTube text is all there is and still counts.
        assert!(is_non_retryable_download_error("ANDROID_VR: not a bot"));
    }

    #[test]
    fn summarize_download_error_handles_bot_checks_warnings_and_length_cap() {
        let bot_wall = "\
WARNING: [youtube] Falling back to generic n function player\n\
It is strongly recommended to use a JS runtime\n\
Run \"yt-dlp --help\" for more information\n\
To suppress this warning pass --no-warnings\n\
ERROR: [youtube] dQw4w9WgXcQ: Sign in to confirm you're not a bot. This helps protect our community.";
        assert_eq!(
            summarize_download_error(bot_wall),
            "YouTube bot check blocked this track. Sign in to YouTube Music in Settings and tap Retry."
        );
        assert_eq!(
            summarize_download_error("LOGIN_REQUIRED: please sign in"),
            "YouTube bot check blocked this track. Sign in to YouTube Music in Settings and tap Retry."
        );

        let http_wall = "\
WARNING: [youtube] Some noisy warning\n\
It is strongly recommended to update\n\
Run \"yt-dlp -U\"\n\
To suppress this message\n\
ERROR: network error: HTTP 500 Internal Server Error";
        assert_eq!(
            summarize_download_error(http_wall),
            "HTTP 500 Internal Server Error"
        );

        let long_utf8 = format!("{}ééééé", "x".repeat(216));
        let capped = summarize_download_error(&long_utf8);
        assert!(capped.len() <= 220);
        assert!(capped.ends_with("..."));
    }

    #[tokio::test]
    async fn googlevideo_chunked_retries_transient_errors_without_corrupting_part_file() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        let chunk0_len = GOOGLEVIDEO_CHUNK_BYTES as usize;
        let total_len: usize = chunk0_len + 88 * 1024; // 1 MiB chunk 0 + 88 KiB chunk 1
        let chunk0_range = format!("range=0-{}", chunk0_len - 1);
        let chunk1_range = format!("range={chunk0_len}-{}", total_len - 1);
        let payload: Vec<u8> = (0..total_len).map(|i| (i % 251) as u8).collect();
        let chunk0_attempts = Arc::new(AtomicUsize::new(0));
        let chunk1_attempts = Arc::new(AtomicUsize::new(0));

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let server_payload = payload.clone();
        let c0_counter = Arc::clone(&chunk0_attempts);
        let c1_counter = Arc::clone(&chunk1_attempts);
        let server = tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let body = server_payload.clone();
                let c0 = Arc::clone(&c0_counter);
                let c1 = Arc::clone(&c1_counter);
                let r0 = chunk0_range.clone();
                let r1 = chunk1_range.clone();
                tokio::spawn(async move {
                    let mut req_buf = [0u8; 2048];
                    let n = socket.read(&mut req_buf).await.unwrap_or(0);
                    let req_str = String::from_utf8_lossy(&req_buf[..n]);
                    let first_line = req_str.lines().next().unwrap_or("");

                    if first_line.contains(&r0) {
                        let attempt = c0.fetch_add(1, Ordering::SeqCst);
                        if attempt == 0 {
                            // Truncate mid-body to simulate unexpected EOF / stream error.
                            let header = format!(
                                "HTTP/1.1 200 OK\r\nContent-Length: {chunk0_len}\r\nConnection: close\r\n\r\n"
                            );
                            let _ = socket.write_all(header.as_bytes()).await;
                            let _ = socket.write_all(&body[..1024]).await;
                        } else if attempt == 1 {
                            let resp = "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                            let _ = socket.write_all(resp.as_bytes()).await;
                        } else {
                            let slice = &body[..chunk0_len];
                            let header = format!(
                                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                                slice.len()
                            );
                            let _ = socket.write_all(header.as_bytes()).await;
                            let _ = socket.write_all(slice).await;
                        }
                    } else if first_line.contains(&r1) {
                        let attempt = c1.fetch_add(1, Ordering::SeqCst);
                        if attempt == 0 {
                            let resp = "HTTP/1.1 429 Too Many Requests\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                            let _ = socket.write_all(resp.as_bytes()).await;
                        } else {
                            let slice = &body[chunk0_len..];
                            let header = format!(
                                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                                slice.len()
                            );
                            let _ = socket.write_all(header.as_bytes()).await;
                            let _ = socket.write_all(slice).await;
                        }
                    }
                });
            }
        });

        let temp_dir =
            std::env::temp_dir().join(format!("agmusic-gv-retry-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let part_path = temp_dir.join("track.m4a.part");

        let db = Database::open_in_memory().unwrap();
        let track = sample_track("gv-1");
        db.upsert_download(&track, "", "audio/mp4", 128, 0, 0, "downloading", None)
            .unwrap();

        let stream = AudioStream {
            url: format!("http://{addr}/videoplayback?clen={total_len}"),
            mime_type: "audio/mp4".into(),
            bitrate: 128,
            expires_at: None,
            headers: None,
            resolver_plugin_id: "test".into(),
            resolved_track_id: Some("gv-1".into()),
        };
        let base_url = Url::parse(&stream.url).unwrap();
        let (_tx, mut cancel_rx) = watch::channel(CancelSignal::Running);
        let http = Client::new();
        let last_notify = Mutex::new(None);

        let written = download_googlevideo_chunked(
            &http,
            &db,
            &track,
            &base_url,
            total_len as u64,
            &stream,
            &part_path,
            &mut cancel_rx,
            None,
            &last_notify,
        )
        .await
        .unwrap();

        assert_eq!(written, total_len as u64);
        assert_eq!(chunk0_attempts.load(Ordering::SeqCst), 3);
        assert_eq!(chunk1_attempts.load(Ordering::SeqCst), 2);

        let actual = std::fs::read(&part_path).unwrap();
        assert_eq!(actual, payload);

        server.abort();
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[tokio::test]
    async fn googlevideo_chunked_returns_forbidden_without_retrying_on_403() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        let requests = Arc::new(AtomicUsize::new(0));
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let req_counter = Arc::clone(&requests);
        let server = tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let counter = Arc::clone(&req_counter);
                tokio::spawn(async move {
                    let mut buf = [0u8; 1024];
                    let _ = socket.read(&mut buf).await;
                    counter.fetch_add(1, Ordering::SeqCst);
                    let resp = "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = socket.write_all(resp.as_bytes()).await;
                });
            }
        });

        let temp_dir =
            std::env::temp_dir().join(format!("agmusic-gv-403-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&temp_dir).unwrap();
        let part_path = temp_dir.join("track.m4a.part");

        let db = Database::open_in_memory().unwrap();
        let track = sample_track("gv-403");
        let stream = AudioStream {
            url: format!("http://{addr}/videoplayback?clen=4096"),
            mime_type: "audio/mp4".into(),
            bitrate: 128,
            expires_at: None,
            headers: None,
            resolver_plugin_id: "test".into(),
            resolved_track_id: Some("gv-403".into()),
        };
        let base_url = Url::parse(&stream.url).unwrap();
        let (_tx, mut cancel_rx) = watch::channel(CancelSignal::Running);
        let last_notify = Mutex::new(None);

        let err = download_googlevideo_chunked(
            &Client::new(),
            &db,
            &track,
            &base_url,
            4096,
            &stream,
            &part_path,
            &mut cancel_rx,
            None,
            &last_notify,
        )
        .await
        .unwrap_err();

        assert!(matches!(err, TransferError::Forbidden(_)));
        assert_eq!(requests.load(Ordering::SeqCst), 1);

        server.abort();
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[tokio::test]
    async fn run_download_task_re_resolves_once_after_403() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        struct RotatingUrlPlugin {
            manifest: PluginManifest,
            addr: std::net::SocketAddr,
            calls: AtomicUsize,
        }

        #[async_trait]
        impl Plugin for RotatingUrlPlugin {
            fn manifest(&self) -> &PluginManifest {
                &self.manifest
            }

            fn as_stream_resolver(&self) -> Option<&dyn StreamResolverPlugin> {
                Some(self)
            }
        }

        #[async_trait]
        impl StreamResolverPlugin for RotatingUrlPlugin {
            async fn resolve_stream(
                &self,
                track: &Track,
                _quality: StreamQuality,
            ) -> PluginResult<AudioStream> {
                let n = self.calls.fetch_add(1, Ordering::SeqCst);
                let path = if n == 0 { "expired" } else { "fresh" };
                Ok(AudioStream {
                    url: format!("http://{}/{path}", self.addr),
                    mime_type: "audio/mp4; codecs=\"mp4a.40.2\"".into(),
                    bitrate: 128,
                    expires_at: None,
                    headers: None,
                    resolver_plugin_id: self.manifest.id.clone(),
                    resolved_track_id: Some(track.id.clone()),
                })
            }
        }

        let payload = vec![b'Z'; 2048];
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server_payload = payload.clone();
        let server = tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let body = server_payload.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 1024];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    if req.starts_with("GET /expired ") {
                        let resp = "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                        let _ = socket.write_all(resp.as_bytes()).await;
                    } else {
                        let header = format!(
                            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            body.len()
                        );
                        let _ = socket.write_all(header.as_bytes()).await;
                        let _ = socket.write_all(&body).await;
                    }
                });
            }
        });

        let temp_dir =
            std::env::temp_dir().join(format!("agmusic-reresolve-{}", uuid::Uuid::new_v4()));
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        let plugin = Arc::new(RotatingUrlPlugin {
            manifest: test_manifest(),
            addr,
            calls: AtomicUsize::new(0),
        });
        host.register(plugin.clone()).unwrap();

        let mgr = DownloadManager::new(Arc::clone(&db), Arc::clone(&host), temp_dir.clone()).unwrap();
        mgr.download_track(sample_track("track-403"), None)
            .await
            .unwrap();

        for _ in 0..40 {
            if let Some(done) = db.get_completed_download("test", "track-403").unwrap() {
                assert_eq!(done.bytes_total, 2048);
                assert_eq!(std::fs::read(&done.file_path).unwrap(), payload);
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        }

        assert!(db
            .get_completed_download("test", "track-403")
            .unwrap()
            .is_some());
        assert_eq!(plugin.calls.load(Ordering::SeqCst), 2);

        server.abort();
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[tokio::test]
    async fn pause_all_preserves_part_file_and_resume_all_completes() {
        use std::sync::atomic::{AtomicBool, Ordering};

        struct PausablePlugin {
            manifest: PluginManifest,
            addr: std::net::SocketAddr,
        }

        #[async_trait]
        impl Plugin for PausablePlugin {
            fn manifest(&self) -> &PluginManifest {
                &self.manifest
            }

            fn as_stream_resolver(&self) -> Option<&dyn StreamResolverPlugin> {
                Some(self)
            }
        }

        #[async_trait]
        impl StreamResolverPlugin for PausablePlugin {
            async fn resolve_stream(
                &self,
                track: &Track,
                _quality: StreamQuality,
            ) -> PluginResult<AudioStream> {
                Ok(AudioStream {
                    url: format!("http://{}/track", self.addr),
                    mime_type: "audio/mp4; codecs=\"mp4a.40.2\"".into(),
                    bitrate: 128,
                    expires_at: None,
                    headers: None,
                    resolver_plugin_id: self.manifest.id.clone(),
                    resolved_track_id: Some(track.id.clone()),
                })
            }
        }

        let part1 = vec![b'A'; 1024];
        let part2 = vec![b'B'; 1024];
        let full_payload = [part1.as_slice(), part2.as_slice()].concat();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let first_half_sent = Arc::new(AtomicBool::new(false));
        let sent_flag = Arc::clone(&first_half_sent);
        let p1 = part1.clone();
        let p2 = part2.clone();
        let server = tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let flag = Arc::clone(&sent_flag);
                let first = p1.clone();
                let second = p2.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 1024];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    if req.to_ascii_lowercase().contains("range: bytes=1024-") {
                        let header = format!(
                            "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 1024-2047/2048\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            second.len()
                        );
                        let _ = socket.write_all(header.as_bytes()).await;
                        let _ = socket.write_all(&second).await;
                    } else {
                        let header = "HTTP/1.1 200 OK\r\nContent-Length: 2048\r\nConnection: close\r\n\r\n";
                        let _ = socket.write_all(header.as_bytes()).await;
                        let _ = socket.write_all(&first).await;
                        let _ = socket.flush().await;
                        flag.store(true, Ordering::SeqCst);
                        tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                    }
                });
            }
        });

        let temp_dir =
            std::env::temp_dir().join(format!("agmusic-pause-resume-{}", uuid::Uuid::new_v4()));
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        host.register(Arc::new(PausablePlugin {
            manifest: test_manifest(),
            addr,
        }))
        .unwrap();

        let mgr = DownloadManager::new(Arc::clone(&db), Arc::clone(&host), temp_dir.clone()).unwrap();
        mgr.download_track(sample_track("track-pause"), None)
            .await
            .unwrap();

        for _ in 0..40 {
            if first_half_sent.load(Ordering::SeqCst) {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;

        let paused_list = mgr.pause_all().await.unwrap();
        assert_eq!(paused_list.len(), 1);
        assert_eq!(paused_list[0].status, "paused");

        let part_path = part_path_for(Path::new(&paused_list[0].file_path));
        assert!(part_path.exists());
        assert_eq!(std::fs::metadata(&part_path).unwrap().len(), 1024);

        mgr.resume_all(None).await.unwrap();
        for _ in 0..40 {
            if let Some(done) = db.get_completed_download("test", "track-pause").unwrap() {
                assert_eq!(done.bytes_total, 2048);
                assert_eq!(std::fs::read(&done.file_path).unwrap(), full_payload);
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        }

        assert!(db
            .get_completed_download("test", "track-pause")
            .unwrap()
            .is_some());

        server.abort();
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    #[tokio::test]
    async fn download_track_auto_retries_transient_resolve_and_transfer_errors() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        struct FlakyResolvePlugin {
            manifest: PluginManifest,
            addr: std::net::SocketAddr,
            calls: AtomicUsize,
        }

        #[async_trait]
        impl Plugin for FlakyResolvePlugin {
            fn manifest(&self) -> &PluginManifest {
                &self.manifest
            }

            fn as_stream_resolver(&self) -> Option<&dyn StreamResolverPlugin> {
                Some(self)
            }
        }

        #[async_trait]
        impl StreamResolverPlugin for FlakyResolvePlugin {
            async fn resolve_stream(
                &self,
                track: &Track,
                _quality: StreamQuality,
            ) -> PluginResult<AudioStream> {
                let n = self.calls.fetch_add(1, Ordering::SeqCst);
                if n == 0 {
                    return Err(agmusic_plugin_api::PluginError::Network(
                        "temporary upstream timeout".into(),
                    ));
                }
                let path = if n == 1 { "gone" } else { "ok" };
                Ok(AudioStream {
                    url: format!("http://{}/{path}", self.addr),
                    mime_type: "audio/mp4; codecs=\"mp4a.40.2\"".into(),
                    bitrate: 128,
                    expires_at: None,
                    headers: None,
                    resolver_plugin_id: self.manifest.id.clone(),
                    resolved_track_id: Some(track.id.clone()),
                })
            }
        }

        let payload = vec![b'R'; 4096];
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server_payload = payload.clone();
        let server = tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let body = server_payload.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 1024];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    if req.starts_with("GET /gone ") {
                        let resp = "HTTP/1.1 410 Gone\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                        let _ = socket.write_all(resp.as_bytes()).await;
                    } else {
                        let header = format!(
                            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            body.len()
                        );
                        let _ = socket.write_all(header.as_bytes()).await;
                        let _ = socket.write_all(&body).await;
                    }
                });
            }
        });

        let temp_dir =
            std::env::temp_dir().join(format!("agmusic-auto-retry-{}", uuid::Uuid::new_v4()));
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        let plugin = Arc::new(FlakyResolvePlugin {
            manifest: test_manifest(),
            addr,
            calls: AtomicUsize::new(0),
        });
        host.register(plugin.clone()).unwrap();

        let mgr = DownloadManager::new(Arc::clone(&db), Arc::clone(&host), temp_dir.clone()).unwrap();
        mgr.download_track(sample_track("track-auto-retry"), None)
            .await
            .unwrap();

        for _ in 0..80 {
            if let Some(done) = db.get_completed_download("test", "track-auto-retry").unwrap() {
                assert_eq!(done.bytes_total, 4096);
                assert_eq!(std::fs::read(&done.file_path).unwrap(), payload);
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }

        assert!(db
            .get_completed_download("test", "track-auto-retry")
            .unwrap()
            .is_some());
        assert_eq!(plugin.calls.load(Ordering::SeqCst), 3);

        server.abort();
        let _ = std::fs::remove_dir_all(&temp_dir);
    }

    /// Manager whose "test" plugin serves `stream_url`, in a fresh temp dir.
    fn manager_for(stream_url: String) -> (Arc<Database>, DownloadManager, PathBuf) {
        let dir = std::env::temp_dir().join(format!("cueform-dl-{}", uuid::Uuid::new_v4()));
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        host.register(Arc::new(LocalTestPlugin {
            manifest: test_manifest(),
            stream_url,
            playlist_tracks: vec![],
        }))
        .unwrap();
        let mgr = DownloadManager::new(Arc::clone(&db), host, dir.clone()).unwrap();
        (db, mgr, dir)
    }

    #[tokio::test]
    async fn cancel_leaves_a_tombstone_that_a_new_download_clears() {
        // A server that accepts and never answers keeps the download in flight.
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (db, mgr, dir) =
            manager_for(format!("http://{}/a", listener.local_addr().unwrap()));
        let track = sample_track("c1");

        mgr.download_track(track.clone(), None).await.unwrap();
        mgr.cancel_download("test", "c1").await.unwrap();
        assert_eq!(db.list_deleted_download_tombstones().unwrap().len(), 1);

        mgr.download_track(track, None).await.unwrap();
        assert!(db.list_deleted_download_tombstones().unwrap().is_empty());
        mgr.clear_all_downloads().await.unwrap();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn failed_download_is_not_treated_as_removed() {
        let (db, mgr, dir) = manager_for("http://127.0.0.1:1/unreachable".into());
        mgr.download_track(sample_track("f1"), None).await.unwrap();
        for _ in 0..200 {
            if db.get_download("test", "f1").unwrap().unwrap().status == "failed" {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        assert_eq!(db.get_download("test", "f1").unwrap().unwrap().status, "failed");
        assert!(db.list_deleted_download_tombstones().unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn songs_with_the_same_name_keep_separate_partial_and_final_files() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 1024];
                    let _ = socket.read(&mut buf).await;
                    let ranged = String::from_utf8_lossy(&buf).to_ascii_lowercase().contains("range:");
                    let status = if ranged { "206 Partial Content" } else { "200 OK" };
                    let resp = format!("HTTP/1.1 {status}\r\nContent-Length: 4\r\nConnection: close\r\n\r\nSONG");
                    let _ = socket.write_all(resp.as_bytes()).await;
                });
            }
        });
        let (db, mgr, dir) = manager_for(format!("http://{addr}/a"));
        // Left by an older version under the shared readable name: nobody may resume it.
        std::fs::write(dir.join("Artist - Same.m4a.part"), b"OTHER").unwrap();

        let ids = ["same-id-prefix-1", "same-id-prefix-2", "same-id-prefix-3"];
        for id in ids {
            let mut track = sample_track(id);
            track.title = "Same".into();
            mgr.download_track(track, None).await.unwrap();
        }
        let mut paths = std::collections::HashSet::new();
        for id in ids {
            for _ in 0..200 {
                if db.get_completed_download("test", id).unwrap().is_some() {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(25)).await;
            }
            let done = db.get_completed_download("test", id).unwrap().unwrap();
            assert_eq!(std::fs::read(&done.file_path).unwrap(), b"SONG");
            paths.insert(done.file_path);
        }
        assert_eq!(paths.len(), 3);
        assert!(paths.contains(&*dir.join("Artist - Same.m4a").to_string_lossy()));
        assert_ne!(staging_stem("test", "a/b"), staging_stem("test", "a_b"));
        assert_ne!(staging_stem("one", "x"), staging_stem("two", "x"));

        server.abort();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn deleting_an_unfinished_download_keeps_another_songs_file() {
        let (db, mgr, dir) = manager_for("http://127.0.0.1:1/unused".into());
        // A row written by an older version points at the name another song finished under.
        let shared = dir.join("Artist - Same.m4a");
        std::fs::write(&shared, b"other song").unwrap();
        db.upsert_download(
            &sample_track("p1"),
            &shared.to_string_lossy(),
            "audio/mp4",
            0,
            0,
            0,
            "paused",
            None,
        )
        .unwrap();

        mgr.delete_download("test", "p1").await.unwrap();

        assert!(shared.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn encode_tag_follows_the_encode_not_the_url() {
        let stream = |url: &str, bitrate| AudioStream {
            url: url.into(),
            mime_type: "audio/webm".into(),
            bitrate,
            expires_at: None,
            headers: None,
            resolver_plugin_id: "ytmusic".into(),
            resolved_track_id: None,
        };
        let gv = "https://a.googlevideo.com/v?itag=251&clen=10&lmt=1&sig=x";
        let again = "https://b.googlevideo.com/v?itag=251&clen=10&lmt=1&sig=y";
        assert_eq!(encode_tag(&stream(gv, 160)), encode_tag(&stream(again, 128)));
        for other in ["itag=250&clen=10&lmt=1", "itag=251&clen=11&lmt=1", "itag=251&clen=10&lmt=2"] {
            let url = format!("https://a.googlevideo.com/v?{other}");
            assert_ne!(encode_tag(&stream(gv, 160)), encode_tag(&stream(&url, 160)), "{other}");
        }
        let plain = "https://cdn.example.com/a";
        assert_eq!(encode_tag(&stream(plain, 128)), encode_tag(&stream(plain, 128)));
        assert_ne!(encode_tag(&stream(plain, 128)), encode_tag(&stream(plain, 256)));
    }

    #[tokio::test]
    async fn part_file_is_resumed_only_for_the_same_encode() {
        struct QualityPlugin {
            manifest: PluginManifest,
            addr: std::net::SocketAddr,
        }

        #[async_trait]
        impl Plugin for QualityPlugin {
            fn manifest(&self) -> &PluginManifest {
                &self.manifest
            }

            fn as_stream_resolver(&self) -> Option<&dyn StreamResolverPlugin> {
                Some(self)
            }
        }

        #[async_trait]
        impl StreamResolverPlugin for QualityPlugin {
            async fn resolve_stream(
                &self,
                _track: &Track,
                quality: StreamQuality,
            ) -> PluginResult<AudioStream> {
                Ok(quality_stream(self.addr, quality))
            }
        }

        fn quality_stream(addr: std::net::SocketAddr, quality: StreamQuality) -> AudioStream {
            AudioStream {
                url: format!("http://{addr}/track"),
                mime_type: "audio/mp4".into(),
                bitrate: if quality == StreamQuality::Low { 64 } else { 256 },
                expires_at: None,
                headers: None,
                resolver_plugin_id: "test".into(),
                resolved_track_id: None,
            }
        }

        // Serves eight `N`s, honouring a resume from byte 4.
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let mut buf = [0u8; 1024];
                let n = socket.read(&mut buf).await.unwrap_or(0);
                let request = String::from_utf8_lossy(&buf[..n]).to_ascii_lowercase();
                let reply = if request.contains("range: bytes=4-") {
                    "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 4-7/8\r\nContent-Length: 4\r\nConnection: close\r\n\r\nNNNN"
                } else {
                    "HTTP/1.1 200 OK\r\nContent-Length: 8\r\nConnection: close\r\n\r\nNNNNNNNN"
                };
                let _ = socket.write_all(reply.as_bytes()).await;
            }
        });

        // A partial file left by a High download, then a retry in each quality.
        for (retry, expected) in [
            (StreamQuality::Low, "NNNNNNNN"),
            (StreamQuality::High, "OOOONNNN"),
        ] {
            let dir = std::env::temp_dir().join(format!("yt-encode-{}", uuid::Uuid::new_v4()));
            let db = Arc::new(Database::open_in_memory().unwrap());
            let host = Arc::new(PluginHost::new(Arc::clone(&db)));
            host.register(Arc::new(QualityPlugin {
                manifest: test_manifest(),
                addr,
            }))
            .unwrap();
            let mgr = DownloadManager::new(Arc::clone(&db), host, dir.clone()).unwrap();
            let part = dir.join(format!(
                "{}.{}.m4a.part",
                staging_stem("test", "enc"),
                encode_tag(&quality_stream(addr, StreamQuality::High))
            ));
            std::fs::write(&part, b"OOOO").unwrap();

            mgr.download_track(sample_track("enc"), Some(retry)).await.unwrap();
            let mut done = None;
            for _ in 0..200 {
                done = db.get_completed_download("test", "enc").unwrap();
                if done.is_some() {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
            let content = std::fs::read(done.expect("completed").file_path).unwrap();
            // Tags may be appended, so only the start is compared.
            assert!(content.starts_with(expected.as_bytes()), "{retry:?}: {content:?}");
            let _ = std::fs::remove_dir_all(dir);
        }
        server.abort();
    }

    #[tokio::test]
    async fn delete_keeps_a_file_that_another_song_has_since_taken() {
        let dir = std::env::temp_dir().join(format!("yt-reuse-{}", uuid::Uuid::new_v4()));
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        let mgr = DownloadManager::new(Arc::clone(&db), host, dir.clone()).unwrap();
        let path = dir.join("Artist - Song.m4a");
        let complete = |id: &str| {
            db.upsert_download(
                &sample_track(id),
                &path.to_string_lossy(),
                "audio/mp4",
                128,
                1,
                1,
                "completed",
                None,
            )
            .unwrap();
        };
        // "old" lost its file outside the app, then "new" was saved under the same name.
        complete("old");
        tokio::time::sleep(Duration::from_millis(1100)).await;
        complete("new");
        std::fs::write(&path, b"new song").unwrap();

        mgr.delete_download("test", "old").await.unwrap();
        assert!(path.exists());

        // The stale row must not keep the owner's file alive.
        complete("old-again");
        tokio::time::sleep(Duration::from_millis(1100)).await;
        complete("new");
        mgr.delete_download("test", "new").await.unwrap();
        assert!(!path.exists());
        let _ = std::fs::remove_dir_all(dir);
    }
}
