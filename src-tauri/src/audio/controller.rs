use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};

use agmusic_plugin_api::{
    AudioStream, PlaybackState, PlaybackStatus, PluginError, RepeatMode, StreamQuality, Track,
};
use async_trait::async_trait;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use tokio::sync::broadcast;
use tracing::{info, warn};

use super::shuffle;
use crate::audio::logs::{
    AudioOutputDevice, AudioOutputDiagnostics, PlaybackLogBuffer, PlaybackLogEntry,
};
use crate::audio::sponsorblock::{SkipSegment, SponsorBlockClient};
use crate::core::discord::DiscordRpcService;
use crate::core::{Database, PlaybackSession};
use crate::error::{AppError, AppResult};
use crate::plugins::host::StreamResolvePriority;
use crate::plugins::PluginHost;

/// Error message (inside `AppError::InvalidInput`) returned by the `*_checked` queue methods
/// when the caller's expected queue revision is stale.
pub const STALE_QUEUE_ERR: &str = "stale_queue";
const PREV_TRACK_RESTART_THRESHOLD_MS: u64 = 3_000;
const SESSION_SAVE_INTERVAL: Duration = Duration::from_secs(5);
// Kept short: the UI draws lyrics from this position, so a long cache shows them seconds late.
const BACKEND_SYNC_CACHE_MS: Duration = Duration::from_millis(100);
const SETTING_AUTOPLAY: &str = "autoplay";
const SETTING_CROSSFADE_SECS: &str = "crossfade_secs";
/// Device-local output volume (not in the syncable settings keys).
const SETTING_VOLUME: &str = "volume";
const SETTING_SKIP_SILENCE: &str = "skip_silence";
const SETTING_PLAYBACK_SPEED: &str = "playback_speed";
const SETTING_NORMALIZATION: &str = "normalization";
const SETTING_SPONSORBLOCK_ENABLED: &str = "sponsorblock_enabled";
const SETTING_AUTO_SKIP_ON_ERROR: &str = "auto_skip_on_error";
const SETTING_DATA_SAVER: &str = "data_saver";
const SETTING_PAUSE_ON_MUTE: &str = "pause_on_mute";
const SETTING_RESUME_ON_BLUETOOTH: &str = "resume_on_bluetooth";
const SETTING_AUDIO_OUTPUT_DEVICE: &str = "audio_output_device";
const SETTING_BLOCKED_ARTISTS: &str = "blocked_artists";
const SETTING_DISLIKED_TRACKS: &str = "disliked_tracks";
const SETTING_HIDE_EXPLICIT: &str = "hide_explicit";
const SETTING_HIDE_VIDEO_SONGS: &str = "hide_video_songs";
const SETTING_HIDE_SHORTS: &str = "hide_shorts";
const MAX_RECENT_ERRORS: usize = 20;
const BACKEND_STOP_TIMEOUT: Duration = Duration::from_secs(3);
const BACKEND_RESET_TIMEOUT: Duration = Duration::from_secs(5);

/// A playback error captured by `record_error` for the Diagnostics report.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecentError {
    pub timestamp: i64,
    pub message: String,
}

/// Must exceed the desktop `STREAM_READY_TIMEOUT` (20s) so the backend reports its own failure first.
#[cfg(not(test))]
const BACKEND_LOAD_TIMEOUT: Duration = Duration::from_secs(25);
#[cfg(test)]
const BACKEND_LOAD_TIMEOUT: Duration = Duration::from_millis(200);
/// Prefix of the error [`BACKEND_LOAD_TIMEOUT`] produces (a wedged engine, not a bad stream).
const BACKEND_LOAD_TIMEOUT_MSG: &str = "audio backend did not start playback within";
/// A 403 gets one fresh resolve (covers expired cached URLs). If the new URL is also refused,
/// it is retried on the same URL after [`FRESH_URL_403_WAITS`] (see there).
const PLAYBACK_403_MAX_RETRIES: usize = 1;
const PLAYBACK_403_RETRY_BACKOFFS_MS: [u64; 1] = [250];
/// Waits before re-trying the same URL after a fresh one is also refused. YouTube can refuse a
/// brand-new googlevideo URL for a few seconds (yt-dlp's `available_at`), then accept it.
#[cfg(not(test))]
const FRESH_URL_403_WAITS: &[Duration] = &[
    Duration::from_secs(2),
    Duration::from_secs(2),
    Duration::from_secs(3),
    Duration::from_secs(5),
];
#[cfg(test)]
const FRESH_URL_403_WAITS: &[Duration] = &[
    Duration::from_millis(10),
    Duration::from_millis(10),
    Duration::from_millis(15),
    Duration::from_millis(20),
];
/// Waits before reloading a stalled auth-failed stream on recovery attempts 2 and 3.
#[cfg(not(test))]
const AUTH_RECOVERY_WAITS: [Duration; 2] = [Duration::from_secs(3), Duration::from_secs(6)];
#[cfg(test)]
const AUTH_RECOVERY_WAITS: [Duration; 2] = [Duration::from_millis(10), Duration::from_millis(20)];
/// Hard cap on stream resolution so a hung resolver can never leave status stuck on `Loading`.
/// Must exceed the ytmusic plugin's overall resolve deadline (45s) so the plugin reports first.
#[cfg(not(test))]
const RESOLVE_STREAM_TIMEOUT: Duration = Duration::from_secs(50);
#[cfg(test)]
const RESOLVE_STREAM_TIMEOUT: Duration = Duration::from_millis(300);
const RESOLVE_SUPERSEDE_POLL: Duration = Duration::from_millis(100);
const MAX_AUTO_SKIP_CONSECUTIVE_FAILURES: usize = 3;
/// Upper bound on a single backend snapshot read so the monitor tick can never hang.
const BACKEND_SNAPSHOT_TIMEOUT: Duration = Duration::from_secs(3);
/// Playing with no position progress for this long is treated as a dead stream.
const STALL_TIMEOUT: Duration = Duration::from_secs(12);
/// Consecutive mid-track reload attempts allowed per track before auto-skipping.
const MAX_STREAM_RECOVERY_ATTEMPTS: usize = 3;
/// A track that has played this far is considered healthy and resets the recovery counter.
const STREAM_RECOVERY_HEALTHY_POSITION_MS: u64 = 30_000;
/// A load with no in-flight work for this long is considered stuck in `Loading`.
const LOADING_STUCK_TIMEOUT: Duration = Duration::from_secs(60);
/// Backend error for a vanished output device: the listener is paused, not moved to other speakers.
pub(crate) const OUTPUT_DEVICE_LOST_ERROR: &str = "output device disconnected";

/// Live playback state snapshot returned by [`AudioBackend::get_snapshot`].
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct BackendPlaybackSnapshot {
    pub position_ms: u64,
    pub duration_ms: u64,
    pub is_playing: bool,
    pub ended: bool,
    /// The system is holding playback for something else (a call, a navigation prompt). The
    /// position stands still, but the player is not stuck and resumes by itself.
    pub on_hold: bool,
    /// Whether the player still means to play, for players the listener can pause without going
    /// through the controller (notification, headset, focus loss). `true` while not sounding is
    /// a buffer or retry wait, not a pause. `None` when the backend cannot say.
    pub wants_play: Option<bool>,
    pub pending_action: Option<String>,
    /// Set by the backend when the stream or player failed mid-track (network read error,
    /// HTTP 403, truncated stream, ExoPlayer error).
    pub error: Option<String>,
}

/// Per-track mid-playback recovery bookkeeping (see [`PlaybackController::handle_stream_failure`]).
#[derive(Debug, Default)]
struct StreamRecoveryState {
    track_key: Option<(String, String)>,
    attempts: usize,
    /// Where playback resumed; only progress beyond it counts as healthy.
    resume_ms: u64,
}

/// Clears the in-flight load marker when a `play_at_index_once` call finishes or is dropped.
struct LoadInFlightGuard<'a>(&'a AtomicBool);

impl Drop for LoadInFlightGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// A track id and its SponsorBlock segments.
type TrackSegments = (String, Vec<SkipSegment>);

/// The last song removed from a shuffled queue, so Undo (add it back, move it to where it was)
/// also returns it to its place in the unshuffled order.
#[derive(Debug)]
struct RemovedEntry {
    key: (String, String),
    index: usize,
    rank: u32,
    /// Queue revision this undo still applies to: after the removal, then after the re-adding.
    revision: u64,
    readded: bool,
}

/// Sleep timer scheduling mode.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SleepTimerMode {
    #[default]
    Off,
    Minutes(u32),
    EndOfTrack,
}

/// Current sleep timer configuration and remaining countdown seconds (when timed).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SleepTimerState {
    pub mode: SleepTimerMode,
    pub remaining_seconds: Option<u64>,
}

#[derive(Debug, Default, Clone)]
struct SleepTimerInner {
    mode: SleepTimerMode,
    deadline: Option<Instant>,
}

/// Platform audio engine abstraction.
#[async_trait]
pub trait AudioBackend: Send + Sync {
    async fn load_and_play(&self, track: &Track, stream: &AudioStream) -> AppResult<()>;
    async fn pause(&self) -> AppResult<()>;
    async fn resume(&self) -> AppResult<()>;
    async fn seek(&self, position_ms: u64) -> AppResult<()>;
    async fn set_volume(&self, volume: f32) -> AppResult<()>;
    async fn stop(&self) -> AppResult<()>;

    /// Lets go of a dead stream that will only be loaded again when play is pressed.
    async fn park(&self) -> AppResult<()> {
        self.stop().await
    }

    async fn get_snapshot(&self) -> Option<BackendPlaybackSnapshot> {
        None
    }

    /// Like [`Self::get_snapshot`] but leaves pending notification presses and errors in place,
    /// for callers that only look.
    async fn peek_snapshot(&self) -> Option<BackendPlaybackSnapshot> {
        self.get_snapshot().await
    }

    /// Whether the next track can start while this one still plays. Android replaces the item,
    /// so advancing early there would cut the ending off.
    fn supports_overlap(&self) -> bool {
        !cfg!(target_os = "android")
    }

    async fn set_playback_speed(&self, _speed: f32) -> AppResult<()> {
        Ok(())
    }

    async fn set_normalization(&self, _enabled: bool) -> AppResult<()> {
        Ok(())
    }

    async fn prebuffer_stream(&self, _track: &Track, _stream: &AudioStream) {}

    async fn set_skip_silence(&self, _enabled: bool) -> AppResult<()> {
        Ok(())
    }

    async fn set_crossfade_secs(&self, _secs: u32) -> AppResult<()> {
        Ok(())
    }

    async fn list_output_devices(&self) -> AppResult<Vec<AudioOutputDevice>> {
        Ok(Vec::new())
    }

    async fn set_output_device(&self, _device_id: Option<String>) -> AppResult<()> {
        Ok(())
    }

    async fn set_pause_on_mute(&self, _enabled: bool) -> AppResult<()> {
        Ok(())
    }

    async fn set_resume_on_bluetooth(&self, _enabled: bool) -> AppResult<()> {
        Ok(())
    }

    /// Tears down and recreates the audio output (thread/stream/player) after the engine
    /// stopped responding, so the next load starts from a clean slate.
    async fn reset_output(&self) -> AppResult<()> {
        Ok(())
    }

    /// Describes the output path (device, rate) and whether the engine still responds.
    async fn output_diagnostics(&self) -> AudioOutputDiagnostics {
        AudioOutputDiagnostics {
            backend: "simulated".into(),
            ..Default::default()
        }
    }
}

#[derive(Debug, Default, Clone)]
struct SimulatedBackendState {
    current_url: Option<String>,
    playing: bool,
    position_ms: u64,
    volume: f32,
    speed: f32,
    normalization: bool,
    skip_silence: bool,
    crossfade_secs: u32,
    output_device: Option<String>,
    pause_on_mute: bool,
    resume_on_bluetooth: bool,
}

/// In-memory [`AudioBackend`] for deterministic state machine testing and desktop bring-up.
#[derive(Debug)]
pub struct SimulatedAudioBackend {
    inner: RwLock<SimulatedBackendState>,
}

impl Default for SimulatedAudioBackend {
    fn default() -> Self {
        Self {
            inner: RwLock::new(SimulatedBackendState {
                current_url: None,
                playing: false,
                position_ms: 0,
                volume: 1.0,
                speed: 1.0,
                normalization: false,
                skip_silence: false,
                crossfade_secs: 0,
                output_device: None,
                pause_on_mute: false,
                resume_on_bluetooth: false,
            }),
        }
    }
}

#[async_trait]
impl AudioBackend for SimulatedAudioBackend {
    async fn load_and_play(&self, _track: &Track, stream: &AudioStream) -> AppResult<()> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| AppError::Audio("audio backend lock poisoned".into()))?;
        guard.current_url = Some(stream.url.clone());
        guard.playing = true;
        guard.position_ms = 0;
        Ok(())
    }

    async fn pause(&self) -> AppResult<()> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| AppError::Audio("audio backend lock poisoned".into()))?;
        guard.playing = false;
        Ok(())
    }

    async fn resume(&self) -> AppResult<()> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| AppError::Audio("audio backend lock poisoned".into()))?;
        if guard.current_url.is_none() {
            return Err(AppError::Audio("no stream loaded".into()));
        }
        guard.playing = true;
        Ok(())
    }

    async fn seek(&self, position_ms: u64) -> AppResult<()> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| AppError::Audio("audio backend lock poisoned".into()))?;
        guard.position_ms = position_ms;
        Ok(())
    }

    async fn set_volume(&self, volume: f32) -> AppResult<()> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| AppError::Audio("audio backend lock poisoned".into()))?;
        guard.volume = volume;
        Ok(())
    }

    async fn stop(&self) -> AppResult<()> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| AppError::Audio("audio backend lock poisoned".into()))?;
        guard.playing = false;
        guard.position_ms = 0;
        Ok(())
    }

    async fn set_playback_speed(&self, speed: f32) -> AppResult<()> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| AppError::Audio("audio backend lock poisoned".into()))?;
        guard.speed = speed;
        Ok(())
    }

    async fn set_normalization(&self, enabled: bool) -> AppResult<()> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| AppError::Audio("audio backend lock poisoned".into()))?;
        guard.normalization = enabled;
        Ok(())
    }

    async fn set_skip_silence(&self, enabled: bool) -> AppResult<()> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| AppError::Audio("audio backend lock poisoned".into()))?;
        guard.skip_silence = enabled;
        Ok(())
    }

    async fn set_crossfade_secs(&self, secs: u32) -> AppResult<()> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| AppError::Audio("audio backend lock poisoned".into()))?;
        guard.crossfade_secs = secs.min(12);
        Ok(())
    }

    async fn set_output_device(&self, device_id: Option<String>) -> AppResult<()> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| AppError::Audio("audio backend lock poisoned".into()))?;
        guard.output_device = device_id;
        Ok(())
    }

    async fn set_pause_on_mute(&self, enabled: bool) -> AppResult<()> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| AppError::Audio("audio backend lock poisoned".into()))?;
        guard.pause_on_mute = enabled;
        Ok(())
    }

    async fn set_resume_on_bluetooth(&self, enabled: bool) -> AppResult<()> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| AppError::Audio("audio backend lock poisoned".into()))?;
        guard.resume_on_bluetooth = enabled;
        Ok(())
    }
}

#[derive(Debug, Default)]
struct ContentFilterConfig {
    blocked_artists: Vec<String>,
    disliked_tracks: Vec<String>,
    hide_explicit: bool,
    hide_video_songs: bool,
    hide_shorts: bool,
}

impl ContentFilterConfig {
    fn load(db: &Database) -> Self {
        Self {
            blocked_artists: parse_string_list_setting(db, SETTING_BLOCKED_ARTISTS)
                .into_iter()
                .map(|s| s.to_ascii_lowercase())
                .collect(),
            disliked_tracks: parse_string_list_setting(db, SETTING_DISLIKED_TRACKS),
            hide_explicit: read_bool_setting(db, SETTING_HIDE_EXPLICIT, false),
            hide_video_songs: read_bool_setting(db, SETTING_HIDE_VIDEO_SONGS, false),
            hide_shorts: read_bool_setting(db, SETTING_HIDE_SHORTS, false),
        }
    }

    fn is_track_filtered(&self, track: &Track) -> bool {
        if self.hide_explicit && track.explicit == Some(true) {
            return true;
        }
        if self.hide_video_songs && is_video_song_title(&track.title) {
            return true;
        }
        if self.hide_shorts && is_short_track(track) {
            return true;
        }
        if !self.blocked_artists.is_empty()
            && track.artists.iter().any(|artist| {
                let lower = artist.trim().to_ascii_lowercase();
                self.blocked_artists.iter().any(|b| b == &lower)
            })
        {
            return true;
        }
        if !self.disliked_tracks.is_empty() {
            let scoped = format!("{}:{}", track.plugin_id, track.id);
            if self
                .disliked_tracks
                .iter()
                .any(|d| d == &track.id || d == &scoped)
            {
                return true;
            }
        }
        false
    }
}

fn read_bool_setting(db: &Database, key: &str, default: bool) -> bool {
    match db.get_setting(key).ok().flatten().as_deref() {
        Some("true") => true,
        Some("false") => false,
        _ => default,
    }
}

fn read_u32_setting(db: &Database, key: &str, default: u32) -> u32 {
    db.get_setting(key)
        .ok()
        .flatten()
        .and_then(|v| v.trim().parse::<u32>().ok())
        .unwrap_or(default)
}

/// Reads the persisted volume, falling back to full volume when missing or invalid.
fn read_volume_setting(db: &Database) -> f32 {
    db.get_setting(SETTING_VOLUME)
        .ok()
        .flatten()
        .and_then(|v| v.trim().parse::<f32>().ok())
        .filter(|v| v.is_finite())
        .map(|v| v.clamp(0.0, 1.0))
        .unwrap_or(1.0)
}

fn parse_string_list_setting(db: &Database, key: &str) -> Vec<String> {
    let Some(raw) = db.get_setting(key).ok().flatten() else {
        return Vec::new();
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    if let Ok(parsed) = serde_json::from_str::<Vec<String>>(trimmed) {
        return parsed
            .into_iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
    }
    trimmed
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

fn is_video_song_title(title: &str) -> bool {
    let lower = title.to_ascii_lowercase();
    lower.contains("official video")
        || lower.contains("official music video")
        || lower.contains("music video")
        || lower.contains("(video)")
        || lower.contains("[video]")
        || lower.contains("(mv)")
        || lower.contains("[mv]")
}

fn is_short_track(track: &Track) -> bool {
    let lower = track.title.to_ascii_lowercase();
    (track.duration_ms > 0 && track.duration_ms <= 60_000)
        || lower.contains("#shorts")
        || lower.contains("(short)")
        || lower.contains("[short]")
}

/// Coordinates playback state, queue mutations, offline playback, session restore, sleep timer, and the [`AudioBackend`].
pub struct PlaybackController {
    plugin_host: Arc<PluginHost>,
    backend: Arc<dyn AudioBackend>,
    db: Arc<Database>,
    state: RwLock<PlaybackState>,
    sleep_timer: RwLock<SleepTimerInner>,
    last_session_save: RwLock<Option<Instant>>,
    last_backend_sync: RwLock<Option<Instant>>,
    play_generation: AtomicU64,
    /// The generation of the last stop (queue cleared, Next past the end): a load it superseded
    /// has no successor to take the player over, so it silences the player itself.
    halted_generation: AtomicU64,
    crossfaded_generation: AtomicU64,
    logs: Arc<PlaybackLogBuffer>,
    recent_errors: std::sync::Mutex<std::collections::VecDeque<RecentError>>,
    sponsorblock: Arc<SponsorBlockClient>,
    discord: Arc<DiscordRpcService>,
    crossfade_secs: AtomicU32,
    skip_silence: AtomicBool,
    sponsorblock_enabled: AtomicBool,
    auto_skip_on_error: AtomicBool,
    data_saver: AtomicBool,
    pause_on_mute: AtomicBool,
    resume_on_bluetooth: AtomicBool,
    current_skip_segments: Arc<RwLock<Option<TrackSegments>>>,
    last_sponsorblock_skip: RwLock<Option<(String, u64, Instant)>>,
    /// Push channel notified after state mutations (consumed by the remote control server).
    state_tx: broadcast::Sender<PlaybackState>,
    /// `(queue fingerprint, revision)`; the revision increments whenever the queue changes.
    queue_revision: std::sync::Mutex<(u64, u64)>,
    /// Original queue order while shuffled (see [`shuffle`]); only locked under the `state` lock.
    shuffle_order: std::sync::Mutex<Vec<u32>>,
    /// Only locked under the `state` lock, like `shuffle_order`.
    removed_entry: std::sync::Mutex<Option<RemovedEntry>>,
    /// Serializes session saves; taken before the `state` lock, never under it.
    session_save: std::sync::Mutex<()>,
    scrobble_tracker: std::sync::Mutex<crate::plugins::scrobble::ScrobbleTracker>,
    /// The listener's intent: `true` once they paused (app, sleep timer, the player's own
    /// controls, a restored session), however the status looks meanwhile.
    user_paused: AtomicBool,
    /// `(play generation, position, instant the position last changed)` for the stall watchdog.
    stall_tracker: std::sync::Mutex<Option<(u64, u64, Instant)>>,
    stream_recovery: std::sync::Mutex<StreamRecoveryState>,
    /// `f32` bits of the playback speed: a fade in wall seconds spans more song time when faster.
    playback_speed: AtomicU32,
    /// `true` while a `play_at_index_once` call is actually awaiting work.
    load_in_flight: AtomicBool,
    loading_since: std::sync::Mutex<Option<Instant>>,
}

impl PlaybackController {
    pub fn new(
        plugin_host: Arc<PluginHost>,
        backend: Arc<dyn AudioBackend>,
        db: Arc<Database>,
    ) -> Self {
        let crossfade_secs = read_u32_setting(&db, SETTING_CROSSFADE_SECS, 0).min(12);
        let volume = read_volume_setting(&db);
        let skip_silence = read_bool_setting(&db, SETTING_SKIP_SILENCE, false);
        let sponsorblock_enabled = read_bool_setting(&db, SETTING_SPONSORBLOCK_ENABLED, false);
        // Default on: a failing track should not silently stop the queue. Explicit stored values win.
        let auto_skip_on_error = read_bool_setting(&db, SETTING_AUTO_SKIP_ON_ERROR, true);
        let data_saver = read_bool_setting(&db, SETTING_DATA_SAVER, false);
        let pause_on_mute = read_bool_setting(&db, SETTING_PAUSE_ON_MUTE, false);
        let resume_on_bluetooth = read_bool_setting(&db, SETTING_RESUME_ON_BLUETOOTH, false);

        Self {
            plugin_host,
            backend,
            db,
            state: RwLock::new(PlaybackState {
                volume,
                ..PlaybackState::default()
            }),
            sleep_timer: RwLock::new(SleepTimerInner::default()),
            last_session_save: RwLock::new(None),
            last_backend_sync: RwLock::new(None),
            play_generation: AtomicU64::new(0),
            halted_generation: AtomicU64::new(0),
            crossfaded_generation: AtomicU64::new(0),
            logs: Arc::new(PlaybackLogBuffer::new()),
            recent_errors: std::sync::Mutex::new(std::collections::VecDeque::new()),
            sponsorblock: Arc::new(SponsorBlockClient::new()),
            discord: Arc::new(DiscordRpcService::new()),
            crossfade_secs: AtomicU32::new(crossfade_secs),
            skip_silence: AtomicBool::new(skip_silence),
            sponsorblock_enabled: AtomicBool::new(sponsorblock_enabled),
            auto_skip_on_error: AtomicBool::new(auto_skip_on_error),
            data_saver: AtomicBool::new(data_saver),
            pause_on_mute: AtomicBool::new(pause_on_mute),
            resume_on_bluetooth: AtomicBool::new(resume_on_bluetooth),
            current_skip_segments: Arc::new(RwLock::new(None)),
            last_sponsorblock_skip: RwLock::new(None),
            state_tx: broadcast::channel(64).0,
            queue_revision: std::sync::Mutex::new((0, 0)),
            shuffle_order: std::sync::Mutex::new(Vec::new()),
            removed_entry: std::sync::Mutex::new(None),
            session_save: std::sync::Mutex::new(()),
            scrobble_tracker: std::sync::Mutex::new(Default::default()),
            user_paused: AtomicBool::new(false),
            stall_tracker: std::sync::Mutex::new(None),
            stream_recovery: std::sync::Mutex::new(StreamRecoveryState::default()),
            playback_speed: AtomicU32::new(1.0f32.to_bits()),
            load_in_flight: AtomicBool::new(false),
            loading_since: std::sync::Mutex::new(None),
        }
    }

    /// Plugin host used to resolve catalog data (remote control library browsing).
    pub fn plugin_host(&self) -> &Arc<PluginHost> {
        &self.plugin_host
    }

    /// Local database handle (likes, playlists, track cache).
    pub fn db(&self) -> &Arc<Database> {
        &self.db
    }

    /// Subscribes to playback state change notifications.
    pub fn subscribe(&self) -> broadcast::Receiver<PlaybackState> {
        self.state_tx.subscribe()
    }

    /// Returns the current queue revision, which increases whenever the queue contents or
    /// order change (detected lazily from a fingerprint, so every mutation path is covered).
    pub fn queue_revision(&self) -> u64 {
        match self.state.read() {
            Ok(guard) => self.revision_for(&guard.queue),
            Err(_) => 0,
        }
    }

    fn check_revision_locked(&self, state: &PlaybackState, expected: Option<u64>) -> AppResult<()> {
        match expected {
            Some(rev) if self.revision_for(&state.queue) != rev => {
                Err(AppError::InvalidInput(STALE_QUEUE_ERR.to_string()))
            }
            _ => Ok(()),
        }
    }

    fn revision_for(&self, queue: &[Track]) -> u64 {
        use std::hash::{Hash, Hasher};
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        for t in queue {
            t.plugin_id.hash(&mut hasher);
            t.id.hash(&mut hasher);
        }
        queue.len().hash(&mut hasher);
        let fingerprint = hasher.finish();
        let Ok(mut guard) = self.queue_revision.lock() else {
            return 0;
        };
        if guard.0 != fingerprint || guard.1 == 0 {
            guard.0 = fingerprint;
            guard.1 += 1;
        }
        guard.1
    }

    fn order(&self) -> std::sync::MutexGuard<'_, Vec<u32>> {
        self.shuffle_order.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn removed_entry(&self) -> std::sync::MutexGuard<'_, Option<RemovedEntry>> {
        self.removed_entry.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Appends songs the listener added to the end of the queue.
    fn append_locked(&self, state: &mut PlaybackState, tracks: Vec<Track>) {
        let end = state.queue.len();
        let revision = self.revision_for(&state.queue);
        let mut pending = self.removed_entry();
        let undo = pending.take().filter(|r| {
            state.shuffle
                && !r.readded
                && r.revision == revision
                && matches!(&tracks[..], [t] if t.plugin_id == r.key.0 && t.id == r.key.1)
        });
        self.insert_locked(state, end, tracks);
        if let Some(mut undo) = undo {
            if undo.index >= end {
                // It was the last song: adding it back is the whole undo.
                shuffle::restore_rank(&mut self.order(), end, undo.rank);
            } else {
                undo.revision = self.revision_for(&state.queue);
                undo.readded = true;
                *pending = Some(undo);
            }
        }
    }

    /// Makes every load still in flight stale, with nothing to take its place.
    fn supersede_loads(&self) {
        let gen = self.play_generation.fetch_add(1, Ordering::SeqCst) + 1;
        self.halted_generation.store(gen, Ordering::SeqCst);
    }

    /// The one way songs enter the queue, so the unshuffled order stays in step.
    fn insert_locked(&self, state: &mut PlaybackState, at: usize, tracks: Vec<Track>) {
        if state.shuffle {
            shuffle::inserted(&mut self.order(), at, tracks.len());
        }
        state.queue.splice(at..at, tracks);
    }

    /// Replaces the shared [`PlaybackLogBuffer`], [`SponsorBlockClient`], and [`DiscordRpcService`].
    pub fn with_services(
        mut self,
        logs: Arc<PlaybackLogBuffer>,
        sponsorblock: Arc<SponsorBlockClient>,
        discord: Arc<DiscordRpcService>,
    ) -> Self {
        self.logs = logs;
        self.sponsorblock = sponsorblock;
        self.discord = discord;
        self
    }

    /// Attaches a custom [`PlaybackLogBuffer`].
    pub fn with_logs(mut self, logs: Arc<PlaybackLogBuffer>) -> Self {
        self.logs = logs;
        self
    }

    /// Attaches a custom [`SponsorBlockClient`].
    pub fn with_sponsorblock(mut self, sponsorblock: Arc<SponsorBlockClient>) -> Self {
        self.sponsorblock = sponsorblock;
        self
    }

    /// Attaches a custom [`DiscordRpcService`].
    pub fn with_discord(mut self, discord: Arc<DiscordRpcService>) -> Self {
        self.discord = discord;
        self
    }

    /// Returns a reference to the shared diagnostic [`PlaybackLogBuffer`].
    pub fn log_buffer(&self) -> &Arc<PlaybackLogBuffer> {
        &self.logs
    }

    /// Returns a reference to the shared [`DiscordRpcService`].
    pub fn discord(&self) -> &Arc<DiscordRpcService> {
        &self.discord
    }

    /// Resolves and starts playing `track`, optionally replacing the active queue.
    pub async fn play_track(
        &self,
        track: Track,
        queue: Option<Vec<Track>>,
        quality: Option<StreamQuality>,
    ) -> AppResult<PlaybackState> {
        let target_index = {
            let mut guard = self
                .state
                .write()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;

            if let Some(mut new_queue) = queue {
                let idx = new_queue
                    .iter()
                    .position(|t| t.id == track.id && t.plugin_id == track.plugin_id)
                    .unwrap_or_else(|| {
                        new_queue.push(track.clone());
                        new_queue.len() - 1
                    });
                guard.queue = new_queue;
                *self.removed_entry() = None;
                if guard.shuffle {
                    // The picked song leads a freshly shuffled queue.
                    let mut order = self.order();
                    *order = shuffle::identity(guard.queue.len());
                    let picked = guard.queue.remove(idx);
                    guard.queue.insert(0, picked);
                    shuffle::moved(&mut order, idx, 0);
                    shuffle::shuffle_from(&mut guard.queue, &mut order, 1);
                    0
                } else {
                    idx
                }
            } else if let Some(idx) = guard
                .queue
                .iter()
                .position(|t| t.id == track.id && t.plugin_id == track.plugin_id)
            {
                idx
            } else {
                let end = guard.queue.len();
                self.insert_locked(&mut guard, end, vec![track.clone()]);
                end
            }
        };

        // A user-initiated play starts with a fresh recovery budget for this track.
        if let Ok(mut rec) = self.stream_recovery.lock() {
            rec.attempts = 0;
        }
        self.play_at_index(target_index, quality).await
    }

    /// Toggles between `Playing` and `Paused` for the active track.
    ///
    /// If playback is `Idle` or `Paused` without a loaded stream (such as after restoring
    /// a session on startup or a transient resolution failure), resolves and loads the track
    /// first, seeking back to any restored position.
    pub async fn toggle_play_pause(&self) -> AppResult<PlaybackState> {
        let (current_status, has_stream, queue_index, saved_position_ms) = {
            let guard = self
                .state
                .read()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            if guard.current_track.is_none() {
                return Err(AppError::Audio("no active track".into()));
            }
            (
                guard.status,
                guard.current_stream.is_some(),
                guard.queue_index,
                guard.position_ms,
            )
        };

        if current_status == PlaybackStatus::Loading {
            // A load is already in progress (or stuck; the monitor recovers stuck loads).
            // Pressing play must not restart it.
            return self.get_state();
        }

        if matches!(
            current_status,
            PlaybackStatus::Idle | PlaybackStatus::Paused | PlaybackStatus::Error
        ) && !has_stream
        {
            let load_gen = self.play_generation.load(Ordering::SeqCst) + 1;
            let mut state = match queue_index {
                Some(idx) => self.play_at_index(idx, None).await?,
                None => return Err(AppError::Audio("no active track".into())),
            };
            // Never seek a song that was picked while this one was loading.
            if saved_position_ms > 0 && self.play_generation.load(Ordering::SeqCst) == load_gen {
                state = self.seek_to(saved_position_ms).await?;
            }
            return Ok(state);
        }

        // A paused controller whose pause was not the user's (monitor/backend flip), or whose
        // backend reports a dead stream, must re-resolve instead of resuming the dead stream.
        if matches!(
            current_status,
            PlaybackStatus::Paused | PlaybackStatus::Error
        ) {
            let backend_error = self.backend_snapshot_error().await;
            let dead_or_unexpected = current_status == PlaybackStatus::Error
                || !self.user_paused.load(Ordering::SeqCst)
                || backend_error.is_some();
            if dead_or_unexpected {
                if current_status == PlaybackStatus::Error {
                    // A deliberate user press after a failure gets a fresh recovery budget.
                    if let Ok(mut rec) = self.stream_recovery.lock() {
                        rec.attempts = 0;
                    }
                }
                self.logs.push(
                    "info",
                    "playback",
                    format!(
                        "Resuming by reloading the stream at {saved_position_ms}ms{}",
                        backend_error
                            .map(|e| format!(" (backend error: {e})"))
                            .unwrap_or_default()
                    ),
                );
                self.invalidate_current_stream();
                return self.reload_current_track_at_position().await;
            }
        }

        let next_status = match current_status {
            PlaybackStatus::Playing => {
                self.backend.pause().await?;
                self.user_paused.store(true, Ordering::SeqCst);
                PlaybackStatus::Paused
            }
            PlaybackStatus::Paused | PlaybackStatus::Idle | PlaybackStatus::Error => {
                self.backend.resume().await?;
                self.user_paused.store(false, Ordering::SeqCst);
                PlaybackStatus::Playing
            }
            PlaybackStatus::Loading => return self.get_state(),
        };

        let snapshot = {
            let mut guard = self
                .state
                .write()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            guard.status = next_status;
            guard.clone()
        };
        self.persist_session_from_state(&snapshot);
        self.update_discord_from_state(&snapshot);
        Ok(snapshot)
    }

    /// Seeks the active track to `position_ms` (clamped to track duration when known).
    pub async fn seek_to(&self, position_ms: u64) -> AppResult<PlaybackState> {
        let clamped = {
            let guard = self
                .state
                .read()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            if guard.current_track.is_none() {
                return Err(AppError::Audio("no active track".into()));
            }
            if guard.duration_ms > 0 {
                position_ms.min(guard.duration_ms)
            } else {
                position_ms
            }
        };

        self.backend.seek(clamped).await?;
        // A jump is not progress: measure healthy playback from where it lands.
        if let Ok(mut rec) = self.stream_recovery.lock() {
            rec.resume_ms = clamped;
        }

        let snapshot = {
            let mut guard = self
                .state
                .write()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            guard.position_ms = clamped;
            guard.clone()
        };
        self.persist_session_from_state(&snapshot);
        self.update_discord_from_state(&snapshot);
        Ok(snapshot)
    }

    /// Advances to the next track in the queue according to `repeat_mode` and content filters.
    /// Repeat-all with shuffle reshuffles at the end of the queue.
    pub async fn next_track(&self) -> AppResult<PlaybackState> {
        let filters = ContentFilterConfig::load(&self.db);
        let next_index = {
            let mut guard = self
                .state
                .write()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;

            if guard.queue.is_empty() {
                return Err(AppError::Audio("queue is empty".into()));
            }

            let current_idx = guard.queue_index.unwrap_or(0).min(guard.queue.len() - 1);
            self.advance_locked(&mut guard, current_idx, &filters, true)
        };

        match next_index {
            Some(idx) => self.play_at_index(idx, None).await,
            None => {
                self.supersede_loads();
                self.backend.stop().await?;
                let snapshot = {
                    let mut guard = self
                        .state
                        .write()
                        .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
                    guard.status = PlaybackStatus::Idle;
                    guard.position_ms = 0;
                    guard.current_stream = None;
                    guard.clone()
                };
                self.persist_session_from_state(&snapshot);
                self.discord.set_idle();
                Ok(snapshot)
            }
        }
    }

    /// The queue index to play after `current_idx`, reshuffling first when a shuffled repeat-all
    /// queue wraps around.
    fn advance_locked(
        &self,
        state: &mut PlaybackState,
        current_idx: usize,
        filters: &ContentFilterConfig,
        allow_same_on_repeat_one: bool,
    ) -> Option<usize> {
        let next = pick_next_queue_index(
            &state.queue,
            current_idx,
            state.repeat_mode,
            filters,
            allow_same_on_repeat_one,
        );
        let wrapped = next.is_some_and(|n| n <= current_idx);
        if wrapped && state.shuffle && state.repeat_mode == RepeatMode::All && state.queue.len() > 1
        {
            let round =
                shuffle::reshuffle_round(&mut state.queue, &mut self.order(), current_idx, |t| {
                    !filters.is_track_filtered(t)
                });
            if let Some((idx, played_now)) = round {
                state.queue_index = Some(played_now);
                return Some(idx);
            }
        }
        next
    }

    /// Restarts the current track if past 3 seconds, or navigates to the previous queued track.
    pub async fn prev_track(&self) -> AppResult<PlaybackState> {
        let (should_restart, prev_index) = {
            let guard = self
                .state
                .read()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;

            if guard.queue.is_empty() {
                return Err(AppError::Audio("queue is empty".into()));
            }

            if guard.position_ms > PREV_TRACK_RESTART_THRESHOLD_MS {
                (true, 0)
            } else {
                let current_idx = guard.queue_index.unwrap_or(0).min(guard.queue.len() - 1);
                let prev = if current_idx > 0 {
                    current_idx - 1
                } else if guard.repeat_mode == RepeatMode::All {
                    guard.queue.len() - 1
                } else {
                    0
                };
                (false, prev)
            }
        };

        if should_restart {
            return self.seek_to(0).await;
        }

        self.play_at_index(prev_index, None).await
    }

    /// Stores the volume in the settings table (skipped when unchanged to keep slider drags cheap).
    fn persist_volume(&self, volume: f32) {
        let value = format!("{volume:.3}");
        if self
            .db
            .get_setting(SETTING_VOLUME)
            .ok()
            .flatten()
            .as_deref()
            == Some(value.as_str())
        {
            return;
        }
        if let Err(e) = self.db.set_setting(SETTING_VOLUME, &value) {
            self.logs
                .push("warn", "playback", format!("Failed to persist volume: {e}"));
        }
    }

    /// Pushes the loaded (persisted) volume to the audio backend; call once at startup.
    pub async fn apply_persisted_volume(&self) -> AppResult<()> {
        let volume = self
            .state
            .read()
            .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?
            .volume;
        self.backend.set_volume(volume).await
    }

    /// Applies the saved speed and even volume at startup, so the phone remote and the tray play
    /// right before (or without) the window asking for them.
    pub async fn apply_persisted_sound_settings(&self) {
        let speed = self
            .db
            .get_setting(SETTING_PLAYBACK_SPEED)
            .ok()
            .flatten()
            .and_then(|v| v.trim().parse::<f32>().ok())
            .filter(|v| v.is_finite() && *v > 0.0 && *v != 1.0);
        if let Some(speed) = speed {
            if let Err(err) = self.set_playback_speed(speed).await {
                warn!(error = %err, "failed to apply saved playback speed");
            }
        }
        if read_bool_setting(&self.db, SETTING_NORMALIZATION, false) {
            if let Err(err) = self.set_normalization(true).await {
                warn!(error = %err, "failed to apply saved even volume");
            }
        }
    }

    /// Sets output volume in `[0.0, 1.0]`, pausing active playback when `pause_on_mute` is enabled.
    pub async fn set_volume(&self, volume: f32) -> AppResult<PlaybackState> {
        if !volume.is_finite() {
            return Err(AppError::InvalidInput("volume must be finite".into()));
        }
        let clamped = volume.clamp(0.0, 1.0);
        self.backend.set_volume(clamped).await?;
        self.persist_volume(clamped);

        let should_pause = self.is_pause_on_mute() && clamped <= 0.001 && {
            let guard = self
                .state
                .read()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            guard.status == PlaybackStatus::Playing
        };

        if should_pause {
            self.backend.pause().await?;
            self.user_paused.store(true, Ordering::SeqCst);
            self.logs
                .push("info", "playback", "Paused playback on mute");
        }

        let snapshot = {
            let mut guard = self
                .state
                .write()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            guard.volume = clamped;
            if should_pause {
                guard.status = PlaybackStatus::Paused;
            }
            guard.clone()
        };
        // Notify subscribers (remote phones, desktop UI bridge) of every volume change, whichever
        // path (slider, phone remote, hardware keys) made it.
        if self.state_tx.receiver_count() > 0 {
            let _ = self.state_tx.send(snapshot.clone());
        }
        if should_pause {
            self.persist_session_from_state(&snapshot);
            self.update_discord_from_state(&snapshot);
        }
        Ok(snapshot)
    }

    /// Updates queue repeat mode (`off`, `all`, or `one`).
    pub fn set_repeat_mode(&self, repeat_mode: RepeatMode) -> AppResult<PlaybackState> {
        let snapshot = {
            let mut guard = self
                .state
                .write()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            guard.repeat_mode = repeat_mode;
            guard.clone()
        };
        self.persist_session_from_state(&snapshot);
        Ok(snapshot)
    }

    /// Toggles shuffle mode: on shuffles the songs after the current one, off restores the order.
    pub fn toggle_shuffle(&self) -> AppResult<PlaybackState> {
        let snapshot = {
            let mut guard = self
                .state
                .write()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            guard.shuffle = !guard.shuffle;
            *self.removed_entry() = None;
            let state = &mut *guard;
            let mut order = self.order();
            if state.shuffle {
                *order = shuffle::identity(state.queue.len());
                let start = state.queue_index.map_or(0, |i| i + 1);
                shuffle::shuffle_from(&mut state.queue, &mut order, start);
            } else {
                state.queue_index =
                    shuffle::restore(&mut state.queue, &mut order, state.queue_index);
            }
            drop(order);
            guard.clone()
        };
        self.persist_session_from_state(&snapshot);
        // What comes next changed. Only with a stream loaded: an idle player stays off the network.
        if let (Some(index), Some(_)) = (snapshot.queue_index, &snapshot.current_stream) {
            self.prefetch_next_track(index, StreamQuality::default());
        }
        Ok(snapshot)
    }

    /// Appends a track to the end of the playback queue.
    pub fn enqueue_track(&self, track: Track) -> AppResult<PlaybackState> {
        let snapshot = {
            let mut guard = self
                .state
                .write()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            self.append_locked(&mut guard, vec![track]);
            guard.clone()
        };
        self.persist_session_from_state(&snapshot);
        Ok(snapshot)
    }

    /// Inserts `track` immediately after the currently active track (or at index 0 if idle).
    pub fn play_next(&self, track: Track) -> AppResult<PlaybackState> {
        let snapshot = {
            let mut guard = self
                .state
                .write()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            let insert_idx = match guard.queue_index {
                Some(idx) => (idx + 1).min(guard.queue.len()),
                None => 0,
            };
            self.insert_locked(&mut guard, insert_idx, vec![track]);
            guard.clone()
        };
        self.persist_session_from_state(&snapshot);
        Ok(snapshot)
    }

    /// Appends all `tracks` to the end of the queue (duplicates allowed). If nothing is
    /// currently playing, starts playing the first added track.
    pub async fn enqueue_tracks(&self, tracks: Vec<Track>) -> AppResult<PlaybackState> {
        if tracks.is_empty() {
            return self.get_state();
        }
        let (snapshot, start_idx) = {
            let mut guard = self
                .state
                .write()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            let idle = matches!(guard.status, PlaybackStatus::Idle | PlaybackStatus::Error);
            let first_idx = guard.queue.len();
            self.append_locked(&mut guard, tracks);
            (guard.clone(), idle.then_some(first_idx))
        };
        self.persist_session_from_state(&snapshot);
        match start_idx {
            Some(idx) => self.play_at_index(idx, None).await,
            None => Ok(snapshot),
        }
    }

    /// Inserts all `tracks` right after the active track, preserving order (duplicates
    /// allowed). If nothing is currently playing, starts playing the first inserted track.
    pub async fn play_next_tracks(&self, tracks: Vec<Track>) -> AppResult<PlaybackState> {
        if tracks.is_empty() {
            return self.get_state();
        }
        let (snapshot, start_idx) = {
            let mut guard = self
                .state
                .write()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            let idle = matches!(guard.status, PlaybackStatus::Idle | PlaybackStatus::Error);
            let insert_idx = match guard.queue_index {
                Some(idx) => (idx + 1).min(guard.queue.len()),
                None => 0,
            };
            self.insert_locked(&mut guard, insert_idx, tracks);
            (guard.clone(), idle.then_some(insert_idx))
        };
        self.persist_session_from_state(&snapshot);
        match start_idx {
            Some(idx) => self.play_at_index(idx, None).await,
            None => Ok(snapshot),
        }
    }

    /// Like [`Self::play_next_tracks`] at a chosen queue index, kept after the active track and
    /// within the queue.
    pub async fn insert_tracks(
        &self,
        tracks: Vec<Track>,
        index: usize,
    ) -> AppResult<PlaybackState> {
        if tracks.is_empty() {
            return self.get_state();
        }
        let (snapshot, start_idx) = {
            let mut guard = self
                .state
                .write()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            let idle = matches!(guard.status, PlaybackStatus::Idle | PlaybackStatus::Error);
            let len = guard.queue.len();
            let first_free = guard.queue_index.map_or(0, |i| (i + 1).min(len));
            let insert_idx = index.clamp(first_free, len);
            self.insert_locked(&mut guard, insert_idx, tracks);
            (guard.clone(), idle.then_some(insert_idx))
        };
        self.persist_session_from_state(&snapshot);
        match start_idx {
            Some(idx) => self.play_at_index(idx, None).await,
            None => Ok(snapshot),
        }
    }

    /// Plays the queue entry at `index`, failing with [`STALE_QUEUE_ERR`] unless it still is the
    /// given track (the desktop UI knows no queue revision).
    pub async fn play_queue_index(
        &self,
        index: usize,
        plugin_id: &str,
        track_id: &str,
        quality: Option<StreamQuality>,
    ) -> AppResult<PlaybackState> {
        let revision = self.entry_revision(index, plugin_id, track_id)?;
        // A user-initiated play starts with a fresh recovery budget for this track.
        if let Ok(mut rec) = self.stream_recovery.lock() {
            rec.attempts = 0;
        }
        self.play_at_index_checked(index, quality, Some(revision))
            .await
    }

    /// The queue revision, provided the entry at `index` still is the given track
    /// ([`STALE_QUEUE_ERR`] otherwise). Pass it to a `*_checked` edit so it stays atomic.
    pub fn entry_revision(&self, index: usize, plugin_id: &str, track_id: &str) -> AppResult<u64> {
        let guard = self
            .state
            .read()
            .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
        match guard.queue.get(index) {
            Some(t) if t.id == track_id && t.plugin_id == plugin_id => {
                Ok(self.revision_for(&guard.queue))
            }
            _ => Err(AppError::InvalidInput(STALE_QUEUE_ERR.to_string())),
        }
    }

    /// Removes the track at `index` from the queue while keeping `queue_index` valid.
    pub fn remove_from_queue(&self, index: usize) -> AppResult<PlaybackState> {
        self.remove_from_queue_checked(index, None)
    }

    /// Like [`Self::remove_from_queue`], but fails with [`STALE_QUEUE_ERR`] if `expected_revision`
    /// no longer matches, checked under the same state write lock as the mutation.
    pub fn remove_from_queue_checked(
        &self,
        index: usize,
        expected_revision: Option<u64>,
    ) -> AppResult<PlaybackState> {
        let snapshot = {
            let mut guard = self
                .state
                .write()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            self.check_revision_locked(&guard, expected_revision)?;
            if index >= guard.queue.len() {
                return Err(AppError::InvalidInput(
                    "queue index out of bounds".to_string(),
                ));
            }
            let gone = guard.queue.remove(index);
            let mut undo = None;
            if guard.shuffle {
                let mut order = self.order();
                undo = order.get(index).map(|&rank| RemovedEntry {
                    key: (gone.plugin_id, gone.id),
                    index,
                    rank,
                    revision: self.revision_for(&guard.queue),
                    readded: false,
                });
                shuffle::removed(&mut order, index);
            }
            *self.removed_entry() = undo;
            guard.queue_index = match guard.queue_index {
                Some(cur) if index < cur => Some(cur - 1),
                Some(cur) if index == cur => {
                    if guard.queue.is_empty() {
                        None
                    } else {
                        Some(cur.min(guard.queue.len() - 1))
                    }
                }
                other => other,
            };
            guard.clone()
        };
        self.persist_session_from_state(&snapshot);
        Ok(snapshot)
    }

    /// Moves a queued item from `from_index` to `to_index` and keeps `queue_index` aligned.
    pub fn reorder_queue(&self, from_index: usize, to_index: usize) -> AppResult<PlaybackState> {
        self.reorder_queue_checked(from_index, to_index, None)
    }

    /// Like [`Self::reorder_queue`] with an atomic revision check (see [`Self::remove_from_queue_checked`]).
    pub fn reorder_queue_checked(
        &self,
        from_index: usize,
        to_index: usize,
        expected_revision: Option<u64>,
    ) -> AppResult<PlaybackState> {
        let snapshot = {
            let mut guard = self
                .state
                .write()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            self.check_revision_locked(&guard, expected_revision)?;
            let len = guard.queue.len();
            if from_index >= len || to_index >= len {
                return Err(AppError::InvalidInput(
                    "queue reorder index out of bounds".to_string(),
                ));
            }
            if from_index != to_index {
                let revision = self.revision_for(&guard.queue);
                let undo = self.removed_entry().take().filter(|r| {
                    r.readded
                        && r.revision == revision
                        && from_index == len - 1
                        && to_index == r.index
                });
                let item = guard.queue.remove(from_index);
                guard.queue.insert(to_index, item);
                if guard.shuffle {
                    let mut order = self.order();
                    shuffle::moved(&mut order, from_index, to_index);
                    if let Some(undo) = undo {
                        shuffle::restore_rank(&mut order, to_index, undo.rank);
                    }
                }
                guard.queue_index = match guard.queue_index {
                    Some(cur) if cur == from_index => Some(to_index),
                    Some(cur) if from_index < cur && cur <= to_index => Some(cur - 1),
                    Some(cur) if to_index <= cur && cur < from_index => Some(cur + 1),
                    other => other,
                };
            }
            guard.clone()
        };
        self.persist_session_from_state(&snapshot);
        Ok(snapshot)
    }

    /// Stops playback and clears the queue and current track.
    pub async fn clear_queue(&self) -> AppResult<PlaybackState> {
        self.supersede_loads();
        self.backend.stop().await?;
        let snapshot = {
            let mut guard = self
                .state
                .write()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            guard.status = PlaybackStatus::Idle;
            guard.current_track = None;
            guard.current_stream = None;
            guard.position_ms = 0;
            guard.duration_ms = 0;
            guard.queue.clear();
            self.order().clear();
            guard.queue_index = None;
            guard.error = None;
            guard.clone()
        };
        self.persist_session_from_state(&snapshot);
        self.discord.set_idle();
        Ok(snapshot)
    }

    /// Re-resolves and reloads the current track at its last known playback position (Android recovery).
    pub async fn reload_current_track_at_position(&self) -> AppResult<PlaybackState> {
        let (queue_index, saved_pos_ms) = {
            let guard = self
                .state
                .read()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            (guard.queue_index, guard.position_ms)
        };
        let idx = queue_index.unwrap_or(0);
        let load_gen = self.play_generation.load(Ordering::SeqCst) + 1;
        self.play_at_index(idx, None).await?;
        // A newer load (user pick, auto-skip) must not inherit this position.
        if saved_pos_ms > 2_000 && self.play_generation.load(Ordering::SeqCst) == load_gen {
            let _ = self.seek_to(saved_pos_ms).await;
        }
        self.get_state()
    }

    /// Sets playback speed (`0.5`..=`2.0`) on the active [`AudioBackend`].
    pub async fn set_playback_speed(&self, speed: f32) -> AppResult<()> {
        if !speed.is_finite() || speed <= 0.0 {
            return Err(AppError::InvalidInput(
                "playback speed must be positive and finite".to_string(),
            ));
        }
        let clamped = speed.clamp(0.5, 2.0);
        self.backend.set_playback_speed(clamped).await?;
        self.playback_speed
            .store(clamped.to_bits(), Ordering::Relaxed);
        Ok(())
    }

    /// Enables or disables loudness normalization on the active [`AudioBackend`].
    pub async fn set_normalization(&self, enabled: bool) -> AppResult<()> {
        self.backend.set_normalization(enabled).await
    }

    /// Sets crossfade duration in seconds (`0`..=`12`, `0` disables crossfade).
    pub async fn set_crossfade_secs(&self, secs: u32) -> AppResult<()> {
        let clamped = secs.min(12);
        self.crossfade_secs.store(clamped, Ordering::Relaxed);
        let _ = self
            .db
            .set_setting(SETTING_CROSSFADE_SECS, &clamped.to_string());
        self.backend.set_crossfade_secs(clamped).await
    }

    /// Enables or disables skipping sustained silence during playback.
    pub async fn set_skip_silence(&self, enabled: bool) -> AppResult<()> {
        self.skip_silence.store(enabled, Ordering::Relaxed);
        let _ = self
            .db
            .set_setting(SETTING_SKIP_SILENCE, if enabled { "true" } else { "false" });
        self.backend.set_skip_silence(enabled).await
    }

    /// Enables or disables SponsorBlock segment skipping.
    pub fn set_sponsorblock_enabled(&self, enabled: bool) -> AppResult<()> {
        self.sponsorblock_enabled.store(enabled, Ordering::Relaxed);
        self.db.set_setting(
            SETTING_SPONSORBLOCK_ENABLED,
            if enabled { "true" } else { "false" },
        )
    }

    /// Enables or disables automatic queue advance when a track fails to play.
    pub fn set_auto_skip_on_error(&self, enabled: bool) -> AppResult<()> {
        self.auto_skip_on_error.store(enabled, Ordering::Relaxed);
        self.db.set_setting(
            SETTING_AUTO_SKIP_ON_ERROR,
            if enabled { "true" } else { "false" },
        )
    }

    /// Enables or disables Data Saver mode (forces low stream quality and skips prefetch).
    pub fn set_data_saver(&self, enabled: bool) -> AppResult<()> {
        self.data_saver.store(enabled, Ordering::Relaxed);
        self.db
            .set_setting(SETTING_DATA_SAVER, if enabled { "true" } else { "false" })
    }

    /// Enables or disables automatic pause when volume is muted.
    pub async fn set_pause_on_mute(&self, enabled: bool) -> AppResult<()> {
        self.pause_on_mute.store(enabled, Ordering::Relaxed);
        let _ = self.db.set_setting(
            SETTING_PAUSE_ON_MUTE,
            if enabled { "true" } else { "false" },
        );
        self.backend.set_pause_on_mute(enabled).await
    }

    /// Enables or disables automatic resume when a Bluetooth audio device connects.
    pub async fn set_resume_on_bluetooth(&self, enabled: bool) -> AppResult<()> {
        self.resume_on_bluetooth.store(enabled, Ordering::Relaxed);
        let _ = self.db.set_setting(
            SETTING_RESUME_ON_BLUETOOTH,
            if enabled { "true" } else { "false" },
        );
        self.backend.set_resume_on_bluetooth(enabled).await
    }

    /// Returns recent structured playback diagnostic log entries.
    pub fn logs(&self) -> Vec<PlaybackLogEntry> {
        self.logs.list()
    }

    /// Clears all buffered playback diagnostic log entries.
    pub fn clear_logs(&self) {
        self.logs.clear();
    }

    /// Lists available audio output devices on the active platform backend.
    pub async fn list_audio_output_devices(&self) -> AppResult<Vec<AudioOutputDevice>> {
        self.backend.list_output_devices().await
    }

    /// Switches the active audio output device (`None` selects the system default).
    pub async fn set_audio_output_device(&self, device_id: Option<String>) -> AppResult<()> {
        let normalized = device_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        // Read before switching: the backend drops its track, and a monitor tick would see that.
        #[cfg(not(target_os = "android"))]
        let (status, position_ms) = {
            let guard = self
                .state
                .read()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            (guard.status, guard.position_ms)
        };
        self.backend.set_output_device(normalized.clone()).await?;
        let _ = self.db.set_setting(
            SETTING_AUDIO_OUTPUT_DEVICE,
            normalized.as_deref().unwrap_or(""),
        );
        self.logs.push(
            "info",
            "device",
            format!(
                "Switched audio output device to {}",
                normalized.as_deref().unwrap_or("system default")
            ),
        );

        #[cfg(not(target_os = "android"))]
        {
            // Re-resolve through the normal reload path (bumps the play generation and seeks back
            // to the saved position) instead of re-loading the cached stream URL.
            let resume = {
                let mut guard = self
                    .state
                    .write()
                    .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
                let loaded = guard.current_track.is_some() && guard.current_stream.is_some();
                if loaded {
                    guard.position_ms = position_ms;
                    if status == PlaybackStatus::Paused {
                        // The sink is gone; the next press of play has to load again.
                        guard.current_stream = None;
                    }
                }
                loaded && status == PlaybackStatus::Playing
            };
            if resume {
                let _ = self.reload_current_track_at_position().await;
            }
        }

        Ok(())
    }

    /// Pushes the current playback state to Discord Rich Presence.
    pub fn update_discord_presence(&self) {
        if let Ok(state) = self.get_state() {
            self.update_discord_from_state(&state);
        }
    }

    fn update_discord_from_state(&self, state: &PlaybackState) {
        self.discord.update_track(
            state.current_track.as_ref(),
            state.status == PlaybackStatus::Playing,
            state.duration_ms,
            state.position_ms,
        );
    }

    fn current_crossfade_secs(&self) -> u32 {
        self.db
            .get_setting(SETTING_CROSSFADE_SECS)
            .ok()
            .flatten()
            .and_then(|v| v.trim().parse::<u32>().ok())
            .map(|v| v.min(12))
            .unwrap_or_else(|| self.crossfade_secs.load(Ordering::Relaxed))
    }

    fn is_sponsorblock_enabled(&self) -> bool {
        self.db
            .get_setting(SETTING_SPONSORBLOCK_ENABLED)
            .ok()
            .flatten()
            .map(|v| v == "true")
            .unwrap_or_else(|| self.sponsorblock_enabled.load(Ordering::Relaxed))
    }

    fn is_auto_skip_on_error(&self) -> bool {
        self.db
            .get_setting(SETTING_AUTO_SKIP_ON_ERROR)
            .ok()
            .flatten()
            .map(|v| v == "true")
            .unwrap_or_else(|| self.auto_skip_on_error.load(Ordering::Relaxed))
    }

    fn is_data_saver_enabled(&self) -> bool {
        self.db
            .get_setting(SETTING_DATA_SAVER)
            .ok()
            .flatten()
            .map(|v| v == "true")
            .unwrap_or_else(|| self.data_saver.load(Ordering::Relaxed))
    }

    fn is_pause_on_mute(&self) -> bool {
        self.db
            .get_setting(SETTING_PAUSE_ON_MUTE)
            .ok()
            .flatten()
            .map(|v| v == "true")
            .unwrap_or_else(|| self.pause_on_mute.load(Ordering::Relaxed))
    }

    /// Configures or cancels the sleep timer.
    pub fn set_sleep_timer(&self, mode: SleepTimerMode) -> AppResult<SleepTimerState> {
        let mut guard = self
            .sleep_timer
            .write()
            .map_err(|_| AppError::Audio("sleep timer lock poisoned".into()))?;
        match mode {
            SleepTimerMode::Off => {
                guard.mode = SleepTimerMode::Off;
                guard.deadline = None;
            }
            SleepTimerMode::Minutes(0) => {
                guard.mode = SleepTimerMode::Off;
                guard.deadline = None;
            }
            SleepTimerMode::Minutes(mins) => {
                guard.mode = SleepTimerMode::Minutes(mins);
                guard.deadline = Some(Instant::now() + Duration::from_secs(u64::from(mins) * 60));
            }
            SleepTimerMode::EndOfTrack => {
                guard.mode = SleepTimerMode::EndOfTrack;
                guard.deadline = None;
            }
        }
        Ok(sleep_timer_snapshot(&guard))
    }

    /// Returns the current sleep timer mode and remaining seconds.
    pub fn get_sleep_timer(&self) -> SleepTimerState {
        match self.sleep_timer.read() {
            Ok(guard) => sleep_timer_snapshot(&guard),
            Err(_) => SleepTimerState {
                mode: SleepTimerMode::Off,
                remaining_seconds: None,
            },
        }
    }

    /// Restores the persisted playback session from SQLite in a paused state.
    pub fn restore_session(&self) -> AppResult<PlaybackState> {
        let Some(session) = self.db.load_playback_session()? else {
            return self.get_state();
        };

        if session.queue.is_empty() {
            return self.get_state();
        }

        let mut guard = self
            .state
            .write()
            .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
        let idx = session
            .queue_index
            .map(|i| i.min(session.queue.len() - 1))
            .or(Some(0));
        let current_track = idx.and_then(|i| session.queue.get(i).cloned());
        let duration_ms = current_track.as_ref().map(|t| t.duration_ms).unwrap_or(0);

        guard.queue = session.queue;
        guard.queue_index = idx;
        guard.current_track = current_track;
        guard.current_stream = None;
        guard.status = PlaybackStatus::Paused;
        self.user_paused.store(true, Ordering::SeqCst);
        guard.position_ms = if duration_ms > 0 {
            session.position_ms.min(duration_ms)
        } else {
            session.position_ms
        };
        guard.duration_ms = duration_ms;
        guard.shuffle = session.shuffle;
        guard.repeat_mode = session.repeat_mode;
        guard.error = None;

        let mut order = self.order();
        order.clear();
        let mut reshuffled = false;
        if session.shuffle {
            let len = guard.queue.len();
            if shuffle::is_valid(&session.shuffle_order, len) {
                *order = session.shuffle_order;
            } else {
                // Saved by a version that picked at random: shuffle what is coming up once.
                *order = shuffle::identity(len);
                let start = idx.map_or(0, |i| i + 1);
                shuffle::shuffle_from(&mut guard.queue, &mut order, start);
                reshuffled = true;
            }
        }
        drop(order);
        let snapshot = guard.clone();
        drop(guard);
        if reshuffled {
            self.persist_session_from_state(&snapshot);
        }
        Ok(snapshot)
    }

    /// Returns a snapshot of the current [`PlaybackState`].
    pub fn get_state(&self) -> AppResult<PlaybackState> {
        let guard = self
            .state
            .read()
            .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
        Ok(guard.clone())
    }

    /// Executes a pending media-notification action (`"next"`, `"prev"`, or `"reload"`),
    /// returning `Some(result)` when recognized or `None` otherwise.
    async fn handle_pending_action(
        &self,
        snap: &BackendPlaybackSnapshot,
    ) -> Option<AppResult<PlaybackState>> {
        match snap.pending_action.as_deref() {
            Some("next") => Some(self.next_track().await),
            Some("prev") => Some(self.prev_track().await),
            Some("reload") if snap.on_hold => None,
            Some("reload") => {
                if let Some(err) = snap.error.clone() {
                    // A failed stream, not a press of play: same cap and pause rules as any other.
                    // Resume (and measure progress) from where it failed, not from the last tick.
                    if snap.position_ms > 0 {
                        if let Ok(mut guard) = self.state.write() {
                            if guard.current_stream.is_some() {
                                guard.position_ms = snap.position_ms;
                            }
                        }
                    }
                    let (track, status) = match self.get_state() {
                        Ok(s) => (s.current_track, s.status),
                        Err(e) => return Some(Err(e)),
                    };
                    if let Some(track) = track {
                        if status != PlaybackStatus::Error {
                            self.recover_stream_error(&track, err).await;
                        }
                        return Some(self.get_state());
                    }
                }
                // The cached URL is what the backend just failed on; force a fresh resolve.
                self.invalidate_current_stream();
                Some(self.reload_current_track_at_position().await)
            }
            _ => None,
        }
    }

    /// Records a pause or play that happened on the player itself.
    fn note_player_intent(&self, snap: &BackendPlaybackSnapshot) {
        if let Some(wants_play) = snap.wants_play {
            self.user_paused.store(!wants_play, Ordering::SeqCst);
        }
    }

    /// Routes a mid-track failure: stay (or become) paused when nothing should start sounding,
    /// otherwise reload.
    async fn recover_stream_error(&self, track: &Track, message: String) {
        if self.user_paused.load(Ordering::SeqCst) || message == OUTPUT_DEVICE_LOST_ERROR {
            self.park_stream(track, message).await;
        } else {
            self.handle_stream_failure(track, message).await;
        }
    }

    /// Drops the dead stream and pauses at the current position; pressing play loads it again.
    async fn park_stream(&self, track: &Track, message: String) {
        let gen = self.play_generation.load(Ordering::SeqCst);
        self.push_recent_error(message.clone());
        self.logs.push(
            "warn",
            "recovery",
            format!(
                "{message}; '{}' stays paused until play is pressed",
                track.title
            ),
        );
        self.plugin_host
            .invalidate_stream(&track.plugin_id, &track.id);
        let _ = tokio::time::timeout(BACKEND_STOP_TIMEOUT, self.backend.park()).await;
        let snapshot = {
            let Ok(mut guard) = self.state.write() else {
                return;
            };
            if self.play_generation.load(Ordering::SeqCst) != gen {
                return;
            }
            self.user_paused.store(true, Ordering::SeqCst);
            guard.status = PlaybackStatus::Paused;
            guard.current_stream = None;
            guard.clone()
        };
        self.persist_session_from_state(&snapshot);
        self.update_discord_from_state(&snapshot);
    }

    /// Evicts the cached stream URL for the current track (all quality tiers) so the next
    /// resolve fetches a fresh one.
    fn invalidate_current_stream(&self) {
        let key = self.state.read().ok().and_then(|g| {
            g.current_track
                .as_ref()
                .map(|t| (t.plugin_id.clone(), t.id.clone()))
        });
        if let Some((plugin_id, track_id)) = key {
            self.plugin_host.invalidate_stream(&plugin_id, &track_id);
        }
    }

    /// Appends to the Diagnostics "Recent errors" list without changing playback status.
    fn push_recent_error(&self, message: String) {
        if let Ok(mut recent) = self.recent_errors.lock() {
            if recent.len() >= MAX_RECENT_ERRORS {
                recent.pop_front();
            }
            recent.push_back(RecentError {
                timestamp: Utc::now().timestamp(),
                message,
            });
        }
    }

    /// Consumes one mid-track recovery attempt for `track`. Returns the attempt number, or
    /// `None` when the per-track cap is reached. The counter resets when the track changes.
    fn take_stream_recovery_slot(&self, track: &Track) -> Option<usize> {
        let mut rec = self.stream_recovery.lock().ok()?;
        let key = (track.plugin_id.clone(), track.id.clone());
        if rec.track_key.as_ref() != Some(&key) {
            rec.track_key = Some(key);
            rec.attempts = 0;
        }
        if rec.attempts >= MAX_STREAM_RECOVERY_ATTEMPTS {
            return None;
        }
        rec.attempts += 1;
        Some(rec.attempts)
    }

    /// Reads the backend's current error (if any) without blocking the caller for long.
    async fn backend_snapshot_error(&self) -> Option<String> {
        match tokio::time::timeout(BACKEND_SNAPSHOT_TIMEOUT, self.backend.peek_snapshot()).await {
            Ok(snap) => snap.and_then(|s| s.error),
            Err(_) => None,
        }
    }

    /// Recovers from a dead or stalled stream: logs the error, evicts the cached URL and reloads
    /// the current track at its last position. After [`MAX_STREAM_RECOVERY_ATTEMPTS`] attempts on
    /// the same track, gives up and advances through the auto-skip path.
    async fn handle_stream_failure(&self, track: &Track, message: String) {
        match self.take_stream_recovery_slot(track) {
            Some(attempt) => {
                let gen = self.play_generation.load(Ordering::SeqCst);
                let resume_ms = self.get_state().map(|s| s.position_ms).unwrap_or(0);
                if let Ok(mut rec) = self.stream_recovery.lock() {
                    rec.resume_ms = resume_ms;
                }
                self.push_recent_error(format!(
                    "{message} (recovery attempt {attempt}/{MAX_STREAM_RECOVERY_ATTEMPTS})"
                ));
                self.logs.push(
                    "warn",
                    "recovery",
                    format!(
                        "{message}; reloading '{}' at last position (attempt {attempt}/{MAX_STREAM_RECOVERY_ATTEMPTS})",
                        track.title
                    ),
                );
                // A stream refused again at the start is probably not expired: keep the cached URL
                // and give YouTube time to start accepting it instead of minting yet another.
                let stalled_auth = attempt >= 2
                    && resume_ms < 1_000
                    && is_retryable_stream_auth_error(&message);
                if stalled_auth {
                    let wait = AUTH_RECOVERY_WAITS[(attempt - 2).min(AUTH_RECOVERY_WAITS.len() - 1)];
                    tokio::time::sleep(wait).await;
                    if self.play_generation.load(Ordering::SeqCst) != gen
                        || self.user_paused.load(Ordering::SeqCst)
                    {
                        return;
                    }
                } else {
                    self.plugin_host
                        .invalidate_stream(&track.plugin_id, &track.id);
                }
                if let Err(err) = self.reload_current_track_at_position().await {
                    self.push_recent_error(format!("Stream recovery reload failed: {err}"));
                }
            }
            None => {
                let msg = format!(
                    "{message}; gave up after {MAX_STREAM_RECOVERY_ATTEMPTS} recovery attempts"
                );
                self.logs.push("error", "recovery", msg.clone());
                self.record_error(msg);
                if self.is_auto_skip_on_error() {
                    if let Err(err) = self.next_track().await {
                        self.push_recent_error(format!(
                            "Auto-skip after stream failure failed: {err}"
                        ));
                    }
                }
            }
        }
    }

    /// Resets the recovery counter once the current track has played healthily.
    fn note_healthy_playback(&self, track: &Track, position_ms: u64) {
        if position_ms < STREAM_RECOVERY_HEALTHY_POSITION_MS {
            return;
        }
        if let Ok(mut rec) = self.stream_recovery.lock() {
            let key = (track.plugin_id.clone(), track.id.clone());
            if rec.track_key.as_ref() == Some(&key)
                && position_ms >= rec.resume_ms + STREAM_RECOVERY_HEALTHY_POSITION_MS
            {
                rec.attempts = 0;
            }
        }
    }

    /// Stall watchdog: `true` when the same play generation has reported the same position for
    /// [`STALL_TIMEOUT`] while the backend claims to be playing.
    fn stream_stalled(&self, position_ms: u64, backend_playing: bool) -> bool {
        let cur_gen = self.play_generation.load(Ordering::SeqCst);
        let Ok(mut tracker) = self.stall_tracker.lock() else {
            return false;
        };
        if !backend_playing {
            *tracker = None;
            return false;
        }
        match *tracker {
            Some((gen, pos, since)) if gen == cur_gen && pos == position_ms => {
                since.elapsed() >= STALL_TIMEOUT
            }
            _ => {
                *tracker = Some((cur_gen, position_ms, Instant::now()));
                false
            }
        }
    }

    /// Stuck-load watchdog: a `Loading` state with no in-flight load for over
    /// [`LOADING_STUCK_TIMEOUT`] is recorded as an error so the next press can recover.
    fn recover_stuck_loading(&self) {
        if self.load_in_flight.load(Ordering::SeqCst) {
            return;
        }
        let since = self.loading_since.lock().ok().and_then(|g| *g);
        if since.is_some_and(|t| t.elapsed() > LOADING_STUCK_TIMEOUT) {
            // Bump the generation so a late completion from the abandoned load cannot apply.
            self.play_generation.fetch_add(1, Ordering::SeqCst);
            if let Ok(mut g) = self.loading_since.lock() {
                *g = None;
            }
            self.record_error("Playback loading stalled; press play to retry".into());
            self.logs.push(
                "error",
                "playback",
                "Loading stalled with no in-flight load; reset to error state",
            );
        }
    }

    /// Synchronizes playback position and duration from the [`AudioBackend`] while playing,
    /// returning a snapshot of the current [`PlaybackState`]. Skips the backend read only when
    /// it was synced within [`BACKEND_SYNC_CACHE_MS`]. A snapshot read across a play-generation
    /// change, or one that times out, is discarded and the cached state is returned.
    pub async fn sync_state(&self) -> AppResult<PlaybackState> {
        let is_playing = {
            let guard = self
                .state
                .read()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            guard.status == PlaybackStatus::Playing
        };

        if is_playing {
            let recently_synced = self
                .last_backend_sync
                .read()
                .ok()
                .and_then(|g| *g)
                .is_some_and(|ts| ts.elapsed() < BACKEND_SYNC_CACHE_MS);

            if !recently_synced {
                // Same guard as `tick_monitor`: a play request mid-read makes the snapshot stale.
                let gen_before = self.play_generation.load(Ordering::SeqCst);
                let snap_opt =
                    tokio::time::timeout(BACKEND_SNAPSHOT_TIMEOUT, self.backend.get_snapshot())
                        .await
                        .ok()
                        .flatten()
                        .filter(|_| self.play_generation.load(Ordering::SeqCst) == gen_before);
                if let Some(snap) = snap_opt {
                    if let Ok(mut sync_guard) = self.last_backend_sync.write() {
                        *sync_guard = Some(Instant::now());
                    }
                    self.note_player_intent(&snap);
                    if let Some(res) = self.handle_pending_action(&snap).await {
                        return res.or_else(|_| self.get_state());
                    }
                    let (snapshot, persist_duration) = {
                        let mut guard = self
                            .state
                            .write()
                            .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
                        let mut persist_duration = None;
                        if guard.status == PlaybackStatus::Playing {
                            if snap.duration_ms > 0 {
                                guard.duration_ms = snap.duration_ms;
                                if let Some(ref mut t) = guard.current_track {
                                    if t.duration_ms == 0 {
                                        t.duration_ms = snap.duration_ms;
                                        persist_duration = Some((
                                            t.plugin_id.clone(),
                                            t.id.clone(),
                                            snap.duration_ms,
                                        ));
                                    }
                                }
                            }
                            guard.position_ms = if guard.duration_ms > 0 {
                                snap.position_ms.min(guard.duration_ms)
                            } else {
                                snap.position_ms
                            };
                        }
                        (guard.clone(), persist_duration)
                    };
                    if let Some((pid, tid, dur_ms)) = persist_duration {
                        let _ = self.db.update_track_duration(&pid, &tid, dur_ms);
                    }
                    return Ok(snapshot);
                }
            }
        }

        self.get_state()
    }

    /// Periodic 1-second monitor tick handling backend snapshots, media notification actions,
    /// sleep timer expiration, repeat/advance/autoplay, and throttled session persistence.
    pub async fn tick_monitor(&self) {
        let (status, has_track) = {
            let Ok(guard) = self.state.read() else {
                return;
            };
            (guard.status, guard.current_track.is_some())
        };

        if !has_track {
            return;
        }
        if status == PlaybackStatus::Loading {
            self.recover_stuck_loading();
            return;
        }

        if self.check_and_expire_minute_sleep_timer() {
            let _ = self.backend.pause().await;
            self.user_paused.store(true, Ordering::SeqCst);
            let snapshot = {
                let Ok(mut guard) = self.state.write() else {
                    return;
                };
                guard.status = PlaybackStatus::Paused;
                guard.clone()
            };
            self.persist_session_from_state(&snapshot);
            self.update_discord_from_state(&snapshot);
            return;
        }

        // Capture the generation before awaiting the backend: a play request that starts while
        // the snapshot is in flight makes this snapshot stale.
        let gen_before = self.play_generation.load(Ordering::SeqCst);
        let snap_opt =
            match tokio::time::timeout(BACKEND_SNAPSHOT_TIMEOUT, self.backend.get_snapshot()).await
            {
                Ok(snap) => snap,
                Err(_) => {
                    self.logs.push(
                        "warn",
                        "playback",
                        "Backend snapshot timed out; skipping this monitor tick",
                    );
                    None
                }
            }
            .filter(|_| self.play_generation.load(Ordering::SeqCst) == gen_before);

        if let Some(snap) = snap_opt {
            if let Ok(mut sync_guard) = self.last_backend_sync.write() {
                *sync_guard = Some(Instant::now());
            }
            self.note_player_intent(&snap);
            if self.handle_pending_action(&snap).await.is_some() {
                return;
            }

            let (active_track, active_pos_ms, active_dur_ms, is_playing_now, persist_duration) = {
                let Ok(mut guard) = self.state.write() else {
                    return;
                };
                if guard.status == PlaybackStatus::Loading {
                    return;
                }
                // Nothing loaded (restored, parked or past the end of the queue): the player's
                // position must not overwrite ours, and an ending it still reports is old news.
                if matches!(guard.status, PlaybackStatus::Paused | PlaybackStatus::Idle)
                    && guard.current_stream.is_none()
                    && !snap.is_playing
                {
                    return;
                }
                let mut persist_duration = None;
                if snap.duration_ms > 0 {
                    guard.duration_ms = snap.duration_ms;
                    if let Some(ref mut t) = guard.current_track {
                        if t.duration_ms == 0 {
                            t.duration_ms = snap.duration_ms;
                            persist_duration =
                                Some((t.plugin_id.clone(), t.id.clone(), snap.duration_ms));
                        }
                    }
                }
                guard.position_ms = if guard.duration_ms > 0 {
                    snap.position_ms.min(guard.duration_ms)
                } else {
                    snap.position_ms
                };
                // A backend error is never a pause: the recovery path below decides what happens.
                if !snap.ended && !snap.on_hold && snap.error.is_none() {
                    if snap.is_playing {
                        guard.status = PlaybackStatus::Playing;
                    } else if snap.wants_play != Some(true)
                        && guard.status == PlaybackStatus::Playing
                    {
                        guard.status = PlaybackStatus::Paused;
                    }
                }
                (
                    guard.current_track.clone(),
                    guard.position_ms,
                    guard.duration_ms,
                    guard.status == PlaybackStatus::Playing,
                    persist_duration,
                )
            };
            if let Some((pid, tid, dur_ms)) = persist_duration {
                let _ = self.db.update_track_duration(&pid, &tid, dur_ms);
            }

            // The system holds playback and resumes it by itself: nothing here is a failure or
            // an ending, and the stall clock starts over afterwards.
            if snap.on_hold {
                self.stream_stalled(active_pos_ms, false);
                self.maybe_persist_playing_session();
                return;
            }

            // Stream failure (network/403/truncation/ExoPlayer error): never a natural end.
            if let Some(err_msg) = snap.error.clone() {
                let already_failed = self
                    .state
                    .read()
                    .ok()
                    .is_some_and(|g| g.status == PlaybackStatus::Error);
                if already_failed {
                    // Already in Error (cap reached or auto-skip off): don't re-record every tick.
                    return;
                }
                if let Some(track) = active_track.as_ref() {
                    self.recover_stream_error(track, err_msg).await;
                }
                return;
            }

            // Every tick, not just on session saves, so listened time and scrobbles are accurate.
            if is_playing_now {
                if let Ok(guard) = self.state.read() {
                    self.track_scrobbles(&guard);
                }
            }

            if is_playing_now && active_pos_ms >= STREAM_RECOVERY_HEALTHY_POSITION_MS {
                if let Some(track) = active_track.as_ref() {
                    self.note_healthy_playback(track, active_pos_ms);
                }
            }

            // Stall watchdog: backend says playing but the position has not moved.
            // Evaluated every tick so a pause/resume resets the tracker.
            let stalled = !snap.ended
                && self.stream_stalled(active_pos_ms, is_playing_now && snap.is_playing);
            if stalled {
                if let Some(track) = active_track.as_ref() {
                    self.handle_stream_failure(
                        track,
                        format!(
                            "playback stalled: no progress for {}s",
                            STALL_TIMEOUT.as_secs()
                        ),
                    )
                    .await;
                }
                return;
            }

            if !snap.ended && is_playing_now {
                if let Some(ref track) = active_track {
                    if self.is_sponsorblock_enabled() {
                        self.maybe_spawn_sponsorblock_fetch(&track.id);
                        let matched_seg = self.current_skip_segments.read().ok().and_then(|g| {
                            g.as_ref()
                                .filter(|(id, _)| id == &track.id)
                                .and_then(|(_, segs)| {
                                    SponsorBlockClient::find_segment_at(segs, active_pos_ms)
                                })
                        });
                        if let Some(seg) = matched_seg {
                            let recently_skipped = self
                                .last_sponsorblock_skip
                                .read()
                                .ok()
                                .and_then(|g| g.clone())
                                .is_some_and(|(tid, end, ts)| {
                                    tid == track.id
                                        && end == seg.end_ms
                                        && ts.elapsed() < Duration::from_millis(1_500)
                                });
                            if !recently_skipped {
                                if let Ok(mut skip_g) = self.last_sponsorblock_skip.write() {
                                    *skip_g = Some((track.id.clone(), seg.end_ms, Instant::now()));
                                }
                                let _ = self.seek_to(seg.end_ms).await;
                                self.logs.push(
                                    "info",
                                    "sponsorblock",
                                    format!(
                                        "Skipped {} segment ({}ms -> {}ms) in '{}'",
                                        seg.category, active_pos_ms, seg.end_ms, track.title
                                    ),
                                );
                                return;
                            }
                        }
                    }

                    let cf_secs = self.current_crossfade_secs();
                    // Crossfading would leave the song before an end-of-track timer can fire.
                    if cf_secs > 0
                        && self.backend.supports_overlap()
                        && self.get_sleep_timer().mode != SleepTimerMode::EndOfTrack
                    {
                        let speed = f32::from_bits(self.playback_speed.load(Ordering::Relaxed));
                        let cf_ms = (f64::from(cf_secs) * 1_000.0 * f64::from(speed)) as u64;
                        let remaining_ms = active_dur_ms.saturating_sub(active_pos_ms);
                        if active_dur_ms > cf_ms + 2_000
                            && remaining_ms > 0
                            && remaining_ms <= cf_ms
                        {
                            let filters = ContentFilterConfig::load(&self.db);
                            let can_crossfade_next = self.state.read().ok().is_some_and(|g| {
                                g.repeat_mode != RepeatMode::One
                                    && pick_next_queue_index(
                                        &g.queue,
                                        g.queue_index
                                            .unwrap_or(0)
                                            .min(g.queue.len().saturating_sub(1)),
                                        g.repeat_mode,
                                        &filters,
                                        false,
                                    )
                                    .is_some()
                            });
                            if can_crossfade_next {
                                let cur_gen = self.play_generation.load(Ordering::SeqCst);
                                if self.crossfaded_generation.swap(cur_gen, Ordering::SeqCst)
                                    != cur_gen
                                {
                                    self.logs.push(
                                        "info",
                                        "crossfade",
                                        format!("Crossfading ({cf_secs}s) into next track"),
                                    );
                                    if let Err(err) = self.next_track().await {
                                        self.push_recent_error(format!(
                                            "Crossfade advance failed: {err}"
                                        ));
                                        self.logs.push(
                                            "error",
                                            "crossfade",
                                            format!("Crossfade advance failed: {err}"),
                                        );
                                    }
                                    return;
                                }
                            }
                        }
                    }
                }
            }

            if snap.ended {
                if self.check_and_expire_end_of_track_sleep_timer() {
                    let _ = self.backend.pause().await;
                    self.user_paused.store(true, Ordering::SeqCst);
                    let snapshot = {
                        let Ok(mut guard) = self.state.write() else {
                            return;
                        };
                        guard.status = PlaybackStatus::Paused;
                        guard.clone()
                    };
                    self.persist_session_from_state(&snapshot);
                    self.update_discord_from_state(&snapshot);
                    return;
                }

                let filters = ContentFilterConfig::load(&self.db);
                let (repeat_mode, has_next, current_track, queue_snapshot) = {
                    let Ok(guard) = self.state.read() else {
                        return;
                    };
                    let len = guard.queue.len();
                    let cur = guard.queue_index.unwrap_or(0).min(len.saturating_sub(1));
                    let has_next = guard.repeat_mode == RepeatMode::One
                        || pick_next_queue_index(
                            &guard.queue,
                            cur,
                            guard.repeat_mode,
                            &filters,
                            false,
                        )
                        .is_some();
                    (
                        guard.repeat_mode,
                        has_next,
                        guard.current_track.clone(),
                        guard.queue.clone(),
                    )
                };

                if repeat_mode == RepeatMode::One {
                    // At natural end the backend sink is empty, so seek+resume cannot restart
                    // playback; reload the current track instead.
                    let idx = self
                        .state
                        .read()
                        .ok()
                        .and_then(|g| g.queue_index)
                        .unwrap_or(0);
                    let _ = self.play_at_index(idx, None).await;
                    return;
                }

                if has_next {
                    // play_at_index_checked already walks forward through failing tracks when
                    // auto-skip is on; anything that still fails here is recorded, not swallowed.
                    if let Err(err) = self.next_track().await {
                        self.push_recent_error(format!(
                            "Failed to advance after track ended: {err}"
                        ));
                        self.logs.push(
                            "error",
                            "playback",
                            format!("Failed to advance after track ended: {err}"),
                        );
                    }
                    return;
                }

                let autoplay_enabled = self
                    .db
                    .get_setting(SETTING_AUTOPLAY)
                    .ok()
                    .flatten()
                    .map(|v| v != "false")
                    .unwrap_or(true);

                if autoplay_enabled {
                    if let Some(track) = current_track {
                        if let Ok(related) = self
                            .plugin_host
                            .get_related_tracks(&track.plugin_id, &track.id)
                            .await
                        {
                            if let Some(next_item) = related.into_iter().find(|cand| {
                                !filters.is_track_filtered(cand)
                                    && !queue_snapshot
                                        .iter()
                                        .any(|q| q.plugin_id == cand.plugin_id && q.id == cand.id)
                            }) {
                                // Cleared or changed while the suggestions were on the way.
                                if self.play_generation.load(Ordering::SeqCst) != gen_before {
                                    return;
                                }
                                let new_idx = {
                                    let Ok(mut guard) = self.state.write() else {
                                        return;
                                    };
                                    let end = guard.queue.len();
                                    self.insert_locked(&mut guard, end, vec![next_item]);
                                    end
                                };
                                let _ = self.play_at_index(new_idx, None).await;
                                return;
                            }
                        }
                    }
                }

                if self.play_generation.load(Ordering::SeqCst) != gen_before {
                    return;
                }
                // Let go of the finished song so the ending is handled once and play loads it
                // again. (Parking keeps Android's notification.)
                let _ = tokio::time::timeout(BACKEND_STOP_TIMEOUT, self.backend.park()).await;
                let snapshot = {
                    let Ok(mut guard) = self.state.write() else {
                        return;
                    };
                    if self.play_generation.load(Ordering::SeqCst) != gen_before {
                        return;
                    }
                    guard.status = PlaybackStatus::Idle;
                    guard.position_ms = 0;
                    guard.current_stream = None;
                    guard.clone()
                };
                self.persist_session_from_state(&snapshot);
                self.discord.set_idle();
                return;
            }
        }

        self.maybe_persist_playing_session();
    }

    pub(crate) async fn play_at_index(
        &self,
        index: usize,
        quality: Option<StreamQuality>,
    ) -> AppResult<PlaybackState> {
        self.play_at_index_checked(index, quality, None).await
    }

    /// [`Self::play_at_index`] whose first attempt verifies `expected_revision` under the state
    /// write lock (fails with [`STALE_QUEUE_ERR`]).
    pub(crate) async fn play_at_index_checked(
        &self,
        index: usize,
        quality: Option<StreamQuality>,
        expected_revision: Option<u64>,
    ) -> AppResult<PlaybackState> {
        let mut expected_revision = expected_revision;
        let mut current_idx = index;
        let mut consecutive_failures = 0usize;

        loop {
            match self
                .play_at_index_once(current_idx, quality, expected_revision.take())
                .await
            {
                Ok(state) => return Ok(state),
                Err(AppError::InvalidInput(m)) if m == STALE_QUEUE_ERR => {
                    return Err(AppError::InvalidInput(m));
                }
                Err(err) => {
                    if !self.is_auto_skip_on_error()
                        || consecutive_failures >= MAX_AUTO_SKIP_CONSECUTIVE_FAILURES
                    {
                        if consecutive_failures >= MAX_AUTO_SKIP_CONSECUTIVE_FAILURES {
                            self.logs.push(
                                "warn",
                                "auto_skip",
                                "Stopped auto-skip after 3 consecutive playback failures",
                            );
                        }
                        return Err(err);
                    }

                    let filters = ContentFilterConfig::load(&self.db);
                    let next_idx = {
                        let mut guard = self
                            .state
                            .write()
                            .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
                        // A shuffle toggle or reorder during the load moves the failed song.
                        current_idx = guard.queue_index.unwrap_or(current_idx);
                        self.advance_locked(&mut guard, current_idx, &filters, false)
                    };

                    let Some(next) = next_idx else {
                        return Err(err);
                    };

                    consecutive_failures += 1;
                    self.logs.push(
                        "warn",
                        "auto_skip",
                        format!(
                            "Auto-skipping failed track at index {current_idx} -> {next} ({err})"
                        ),
                    );
                    current_idx = next;
                }
            }
        }
    }

    /// The result of a failed load: a request that was superseded has nothing to report, so it
    /// must not auto-skip, retry or error out over the newer pick.
    fn failed_load(&self, my_gen: u64, err: AppError) -> AppResult<PlaybackState> {
        if self.play_generation.load(Ordering::SeqCst) != my_gen {
            return self.get_state();
        }
        Err(err)
    }

    async fn play_at_index_once(
        &self,
        index: usize,
        quality: Option<StreamQuality>,
        expected_revision: Option<u64>,
    ) -> AppResult<PlaybackState> {
        let my_gen = self.play_generation.fetch_add(1, Ordering::SeqCst) + 1;
        self.load_in_flight.store(true, Ordering::SeqCst);
        let _in_flight = LoadInFlightGuard(&self.load_in_flight);
        let track = {
            let mut guard = self
                .state
                .write()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            self.check_revision_locked(&guard, expected_revision)?;
            let track = guard
                .queue
                .get(index)
                .cloned()
                .ok_or_else(|| AppError::Audio("queue index out of bounds".into()))?;
            guard.status = PlaybackStatus::Loading;
            guard.queue_index = Some(index);
            guard.current_track = Some(track.clone());
            guard.current_stream = None;
            guard.position_ms = 0;
            guard.duration_ms = track.duration_ms;
            guard.error = None;
            track
        };
        if let Ok(mut since) = self.loading_since.lock() {
            *since = Some(Instant::now());
        }

        let offline_stream = match self.db.get_completed_download(&track.plugin_id, &track.id) {
            Ok(Some(dl)) if !dl.file_path.is_empty() && Path::new(&dl.file_path).exists() => {
                Some(AudioStream {
                    url: local_file_url(&dl.file_path),
                    mime_type: dl.mime_type,
                    bitrate: dl.bitrate,
                    expires_at: None,
                    headers: None,
                    resolver_plugin_id: "offline".to_string(),
                    resolved_track_id: Some(track.id.clone()),
                })
            }
            _ => None,
        };

        let offline_only = self
            .db
            .get_setting("offline_mode")
            .ok()
            .flatten()
            .as_deref()
            == Some("true");

        let data_saver = self.is_data_saver_enabled();
        let effective_quality = if data_saver {
            StreamQuality::Low
        } else {
            quality.unwrap_or_default()
        };
        let is_offline = offline_stream.is_some();
        let mut stream = if let Some(local) = offline_stream {
            local
        } else if offline_only {
            let msg = "Offline mode is enabled — this track is not downloaded".to_string();
            if self.play_generation.load(Ordering::SeqCst) == my_gen {
                self.record_error(msg.clone());
                self.logs.push("error", "playback", msg.clone());
            }
            return self.failed_load(my_gen, AppError::Audio(msg));
        } else {
            match self
                .resolve_for_play(&track, effective_quality, my_gen)
                .await
            {
                Ok(Some(stream)) => stream,
                Ok(None) => return self.get_state(),
                Err(err) => {
                    if self.play_generation.load(Ordering::SeqCst) == my_gen {
                        self.fail_play_and_reset(my_gen, err.to_string()).await;
                        self.logs.push(
                            "error",
                            "playback",
                            format!("Stream resolve failed for '{}': {err}", track.title),
                        );
                    }
                    return self.failed_load(my_gen, err);
                }
            }
        };

        if self.play_generation.load(Ordering::SeqCst) != my_gen {
            return self.get_state();
        }

        let mut auth_attempts = 0usize;
        let mut fresh_url_waits = 0usize;
        let mut codec_retried = false;
        let mut other_retried = false;
        loop {
            let load = match tokio::time::timeout(
                BACKEND_LOAD_TIMEOUT,
                self.backend.load_and_play(&track, &stream),
            )
            .await
            {
                Ok(res) => res,
                Err(_) => Err(AppError::Audio(format!(
                    "{BACKEND_LOAD_TIMEOUT_MSG} {}s (stream may be unreachable)",
                    BACKEND_LOAD_TIMEOUT.as_secs().max(1)
                ))),
            };
            match load {
                Ok(()) => break,
                Err(err)
                    if !is_offline
                        && !codec_retried
                        && is_retryable_unsupported_codec_error(&err.to_string()) =>
                {
                    codec_retried = true;
                    if self.play_generation.load(Ordering::SeqCst) != my_gen {
                        return self.get_state();
                    }
                    warn!(
                        track_id = %track.id,
                        rejected_mime = %stream.mime_type,
                        error = %err,
                        "audio decoder rejected stream codec; requesting alternate format and retrying"
                    );
                    self.logs.push(
                        "warn",
                        "retry",
                        format!(
                            "Codec rejected ({}) for '{}'; retrying with alternate format",
                            err, track.title
                        ),
                    );
                    self.plugin_host
                        .notify_stream_codec_rejected(
                            &track.plugin_id,
                            &track.id,
                            &stream.resolver_plugin_id,
                            stream.resolved_track_id.as_deref().unwrap_or(&track.id),
                            &stream.mime_type,
                        )
                        .await;
                    if self.play_generation.load(Ordering::SeqCst) != my_gen {
                        return self.get_state();
                    }
                    stream = match self
                        .resolve_retry(&track, effective_quality, my_gen)
                        .await
                    {
                        Ok(Some(fresh)) => fresh,
                        Ok(None) => return self.get_state(),
                        Err(resolve_err) => return self.failed_load(my_gen, resolve_err),
                    };
                    if self.play_generation.load(Ordering::SeqCst) != my_gen {
                        return self.get_state();
                    }
                }
                Err(err)
                    if !is_offline
                        && auth_attempts < PLAYBACK_403_MAX_RETRIES
                        && is_retryable_stream_auth_error(&err.to_string()) =>
                {
                    if self.play_generation.load(Ordering::SeqCst) != my_gen {
                        return self.get_state();
                    }
                    let attempt_num = auth_attempts + 1;
                    let backoff_ms = PLAYBACK_403_RETRY_BACKOFFS_MS[auth_attempts];
                    auth_attempts += 1;
                    warn!(
                        track_id = %track.id,
                        attempt = attempt_num,
                        error = %err,
                        "audio stream rejected with HTTP auth/expiry error; clearing resolver session state and retrying"
                    );
                    self.logs.push(
                        "warn",
                        "retry",
                        format!(
                            "Stream rejected ({}) for '{}'; retrying attempt {}",
                            err, track.title, attempt_num
                        ),
                    );
                    self.plugin_host
                        .notify_stream_rejected(&track.plugin_id, &track.id)
                        .await;
                    tokio::time::sleep(Duration::from_millis(backoff_ms)).await;
                    if self.play_generation.load(Ordering::SeqCst) != my_gen {
                        return self.get_state();
                    }
                    stream = match self
                        .resolve_retry(&track, effective_quality, my_gen)
                        .await
                    {
                        Ok(Some(fresh)) => fresh,
                        Ok(None) => return self.get_state(),
                        Err(resolve_err) => return self.failed_load(my_gen, resolve_err),
                    };
                    if self.play_generation.load(Ordering::SeqCst) != my_gen {
                        return self.get_state();
                    }
                }
                Err(err)
                    if !is_offline
                        && auth_attempts >= PLAYBACK_403_MAX_RETRIES
                        && fresh_url_waits < FRESH_URL_403_WAITS.len()
                        && is_retryable_stream_auth_error(&err.to_string()) =>
                {
                    // The fresh URL is refused too: wait, then retry the same URL.
                    if self.play_generation.load(Ordering::SeqCst) != my_gen {
                        return self.get_state();
                    }
                    let wait = FRESH_URL_403_WAITS[fresh_url_waits];
                    fresh_url_waits += 1;
                    warn!(
                        track_id = %track.id,
                        wait_ms = wait.as_millis() as u64,
                        error = %err,
                        "fresh stream URL also rejected; waiting before retrying the same URL"
                    );
                    self.logs.push(
                        "warn",
                        "retry",
                        format!(
                            "Stream still rejected ({}) for '{}'; retrying the same URL in {}ms",
                            err,
                            track.title,
                            wait.as_millis()
                        ),
                    );
                    if !self.wait_unless_superseded(my_gen, wait).await {
                        return self.get_state();
                    }
                }
                Err(err)
                    if !is_offline
                        && !other_retried
                        && !is_retryable_stream_auth_error(&err.to_string())
                        && !is_backend_load_timeout(&err.to_string())
                        && !is_retryable_unsupported_codec_error(&err.to_string()) =>
                {
                    // Any other failure of a fresh-looking stream: one retry with a new URL.
                    other_retried = true;
                    if self.play_generation.load(Ordering::SeqCst) != my_gen {
                        return self.get_state();
                    }
                    warn!(
                        track_id = %track.id,
                        error = %err,
                        "audio stream failed to load; retrying once with a fresh URL"
                    );
                    self.logs.push(
                        "warn",
                        "retry",
                        format!(
                            "Stream failed to load ({}) for '{}'; retrying with a fresh URL",
                            err, track.title
                        ),
                    );
                    self.plugin_host
                        .invalidate_stream(&track.plugin_id, &track.id);
                    stream = match self
                        .resolve_retry(&track, effective_quality, my_gen)
                        .await
                    {
                        Ok(Some(fresh)) => fresh,
                        Ok(None) => return self.get_state(),
                        Err(resolve_err) => return self.failed_load(my_gen, resolve_err),
                    };
                    if self.play_generation.load(Ordering::SeqCst) != my_gen {
                        return self.get_state();
                    }
                }
                Err(err) => {
                    if self.play_generation.load(Ordering::SeqCst) == my_gen {
                        self.fail_play_and_reset(my_gen, err.to_string()).await;
                        self.logs.push(
                            "error",
                            "playback",
                            format!("Backend load failed for '{}': {err}", track.title),
                        );
                    }
                    return self.failed_load(my_gen, err);
                }
            }
        }

        let gen = self.play_generation.load(Ordering::SeqCst);
        if gen != my_gen && gen == self.halted_generation.load(Ordering::SeqCst) {
            // Stopped while the player was loading: it started anyway, with no controls.
            let _ = tokio::time::timeout(BACKEND_STOP_TIMEOUT, self.backend.stop()).await;
            return self.get_state();
        }

        if let Err(err) = self.db.add_history_entry(&track) {
            warn!(track_id = %track.id, error = %err, "failed to record listening history");
        }

        let snapshot = {
            let mut guard = self
                .state
                .write()
                .map_err(|_| AppError::Audio("playback state lock poisoned".into()))?;
            if self.play_generation.load(Ordering::SeqCst) != my_gen {
                return Ok(guard.clone());
            }
            guard.status = PlaybackStatus::Playing;
            guard.current_stream = Some(stream.clone());
            guard.position_ms = 0;
            guard.duration_ms = track.duration_ms;
            guard.error = None;
            guard.clone()
        };
        self.user_paused.store(false, Ordering::SeqCst);
        if let Ok(mut since) = self.loading_since.lock() {
            *since = None;
        }

        if let Ok(mut seg_g) = self.current_skip_segments.write() {
            *seg_g = None;
        }
        if let Ok(mut skip_g) = self.last_sponsorblock_skip.write() {
            *skip_g = None;
        }
        if self.is_sponsorblock_enabled() {
            self.maybe_spawn_sponsorblock_fetch(&track.id);
        }

        self.logs.push(
            "info",
            "playback",
            format!(
                "Playing '{}' ({}, {} kbps)",
                track.title, stream.resolver_plugin_id, stream.bitrate
            ),
        );
        self.persist_session_from_state(&snapshot);
        self.update_discord_from_state(&snapshot);
        if !data_saver {
            self.prefetch_next_track(index, effective_quality);
        }
        Ok(snapshot)
    }

    fn maybe_spawn_sponsorblock_fetch(&self, track_id: &str) {
        let already_tracked = self
            .current_skip_segments
            .read()
            .ok()
            .is_some_and(|g| g.as_ref().is_some_and(|(id, _)| id == track_id));
        if already_tracked {
            return;
        }
        if let Ok(mut g) = self.current_skip_segments.write() {
            *g = Some((track_id.to_string(), Vec::new()));
        }

        let id = track_id.to_string();
        let client = Arc::clone(&self.sponsorblock);
        let slot = Arc::clone(&self.current_skip_segments);
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(async move {
                let segs = client.fetch_segments(&id).await;
                if let Ok(mut g) = slot.write() {
                    if g.as_ref().is_some_and(|(cur_id, _)| cur_id == &id) {
                        *g = Some((id, segs));
                    }
                }
            });
        }
    }

    fn prefetch_next_track(&self, current_index: usize, quality: StreamQuality) {
        if self.is_data_saver_enabled()
            || self
                .db
                .get_setting("offline_mode")
                .ok()
                .flatten()
                .as_deref()
                == Some("true")
        {
            return;
        }

        let upcoming_tracks: Vec<Track> = {
            let Ok(guard) = self.state.read() else {
                return;
            };
            let len = guard.queue.len();
            if len == 0 {
                return;
            }
            let mut candidates = Vec::with_capacity(2);
            for offset in 1..=2 {
                let raw_idx = current_index + offset;
                let idx = if raw_idx < len {
                    Some(raw_idx)
                } else if guard.repeat_mode == RepeatMode::All && !guard.shuffle {
                    // A shuffled queue is reshuffled at the wrap, so what follows is not known.
                    let wrapped = raw_idx % len;
                    if wrapped != current_index {
                        Some(wrapped)
                    } else {
                        None
                    }
                } else {
                    None
                };
                if let Some(i) = idx {
                    if let Some(t) = guard.queue.get(i) {
                        if !candidates
                            .iter()
                            .any(|seen: &Track| seen.plugin_id == t.plugin_id && seen.id == t.id)
                        {
                            candidates.push(t.clone());
                        }
                    }
                }
            }
            candidates
        };

        let non_downloaded: Vec<Track> = upcoming_tracks
            .into_iter()
            .filter(|track| {
                if let Ok(Some(dl)) = self.db.get_completed_download(&track.plugin_id, &track.id) {
                    if !dl.file_path.is_empty() && Path::new(&dl.file_path).exists() {
                        return false;
                    }
                }
                true
            })
            .collect();

        let immediate_next = non_downloaded.first().cloned();
        let to_prefetch: Vec<Track> = non_downloaded
            .into_iter()
            .skip(1)
            .filter(|track| {
                !self
                    .plugin_host
                    .has_cached_stream(&track.plugin_id, &track.id, quality)
            })
            .collect();

        if immediate_next.is_none() && to_prefetch.is_empty() {
            return;
        }

        let host = Arc::clone(&self.plugin_host);
        let backend = Arc::clone(&self.backend);
        let fut = async move {
            if let Some(next_track) = immediate_next {
                if let Ok(stream) = host
                    .resolve_stream_with_priority(
                        &next_track,
                        quality,
                        StreamResolvePriority::Background,
                    )
                    .await
                {
                    backend.prebuffer_stream(&next_track, &stream).await;
                }
            }
            for track in to_prefetch {
                let _ = host
                    .resolve_stream_with_priority(
                        &track,
                        quality,
                        StreamResolvePriority::Background,
                    )
                    .await;
            }
        };
        // Sync commands (shuffle) run outside the tokio runtime.
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(fut);
        } else {
            tauri::async_runtime::spawn(fut);
        }
    }

    /// Resolves the stream for the play request `my_gen`. Retries once on a timeout, and drops
    /// the pending resolve as soon as a newer play request supersedes it (`Ok(None)`).
    async fn resolve_for_play(
        &self,
        track: &Track,
        quality: StreamQuality,
        my_gen: u64,
    ) -> AppResult<Option<AudioStream>> {
        let mut attempt = 0usize;
        loop {
            let started = Instant::now();
            let outcome = {
                let resolve = self.resolve_stream_bounded(track, quality);
                tokio::pin!(resolve);
                let mut tick = tokio::time::interval(RESOLVE_SUPERSEDE_POLL);
                loop {
                    tokio::select! {
                        res = &mut resolve => break Some(res),
                        _ = tick.tick() => {
                            if self.play_generation.load(Ordering::SeqCst) != my_gen {
                                break None;
                            }
                        }
                    }
                }
            };
            let elapsed_ms = started.elapsed().as_millis() as u64;
            match outcome {
                None => {
                    info!(track_id = %track.id, attempt, elapsed_ms, "stream resolve cancelled: superseded by newer request");
                    return Ok(None);
                }
                Some(Ok(stream)) => {
                    info!(track_id = %track.id, attempt, elapsed_ms, resolver = %stream.resolver_plugin_id, "stream resolved");
                    return Ok(Some(stream));
                }
                Some(Err(err)) => {
                    // Only short, transient sub-step timeouts are retried. The plugin's own
                    // overall deadline (and our hard cap) are final, so the worst case stays
                    // ~RESOLVE_STREAM_TIMEOUT instead of doubling.
                    // Transient failures (short timeouts, network blips) get one retry with the
                    // cache entry evicted so the retry cannot just return the same bad result.
                    let transient = matches!(
                        err,
                        AppError::Plugin(PluginError::Timeout(_) | PluginError::Network(_))
                    );
                    warn!(track_id = %track.id, attempt, elapsed_ms, error = %err, "stream resolve attempt failed");
                    if transient
                        && attempt == 0
                        && self.play_generation.load(Ordering::SeqCst) == my_gen
                    {
                        attempt += 1;
                        self.plugin_host
                            .invalidate_stream(&track.plugin_id, &track.id);
                        self.logs.push(
                            "warn",
                            "retry",
                            format!(
                                "Stream resolve failed transiently for '{}' ({err}); retrying once",
                                track.title
                            ),
                        );
                        continue;
                    }
                    return Err(err);
                }
            }
        }
    }

    /// Re-resolves the stream for a load retry. A failed resolve is recorded (unless superseded)
    /// and returned for the caller to fail the load with; `Ok(None)` means a newer request won.
    async fn resolve_retry(
        &self,
        track: &Track,
        quality: StreamQuality,
        my_gen: u64,
    ) -> AppResult<Option<AudioStream>> {
        match self.resolve_for_play(track, quality, my_gen).await {
            Ok(stream) => Ok(stream),
            Err(resolve_err) => {
                if self.play_generation.load(Ordering::SeqCst) == my_gen {
                    self.fail_play_and_reset(my_gen, resolve_err.to_string())
                        .await;
                    self.logs.push(
                        "error",
                        "playback",
                        format!(
                            "Retry stream resolve failed for '{}': {resolve_err}",
                            track.title
                        ),
                    );
                }
                Err(resolve_err)
            }
        }
    }

    /// Sleeps for `wait`, returning `false` early if a newer play request supersedes `my_gen`.
    async fn wait_unless_superseded(&self, my_gen: u64, wait: Duration) -> bool {
        let sleep = tokio::time::sleep(wait);
        tokio::pin!(sleep);
        let mut tick = tokio::time::interval(RESOLVE_SUPERSEDE_POLL);
        loop {
            tokio::select! {
                _ = &mut sleep => {
                    return self.play_generation.load(Ordering::SeqCst) == my_gen;
                }
                _ = tick.tick() => {
                    if self.play_generation.load(Ordering::SeqCst) != my_gen {
                        return false;
                    }
                }
            }
        }
    }

    /// After a failed/timed-out resolve or load of request `my_gen`: record the error, clear
    /// loading/position state and stop the audio engine so the next play starts clean.
    /// No-op when a newer request owns the player.
    async fn fail_play_and_reset(&self, my_gen: u64, message: String) {
        if self.play_generation.load(Ordering::SeqCst) != my_gen {
            return;
        }
        let needs_reset =
            match tokio::time::timeout(BACKEND_STOP_TIMEOUT, self.backend.stop()).await {
                Ok(Ok(())) => false,
                Ok(Err(err)) => {
                    warn!(error = %err, "backend stop after failed play failed");
                    true
                }
                Err(_) => {
                    warn!("backend stop after failed play timed out");
                    true
                }
            };
        if needs_reset {
            self.reset_backend_output().await;
        }
        // The stop was awaited: a newer request may have taken over meanwhile. Re-check before
        // touching shared state so a stale failure cannot clobber the newer play's state.
        if self.play_generation.load(Ordering::SeqCst) != my_gen {
            return;
        }
        self.record_error(message);
        if let Ok(mut guard) = self.state.write() {
            guard.position_ms = 0;
            guard.current_stream = None;
        }
    }

    /// `plugin_host.resolve_stream` bounded by [`RESOLVE_STREAM_TIMEOUT`].
    async fn resolve_stream_bounded(
        &self,
        track: &Track,
        quality: StreamQuality,
    ) -> AppResult<AudioStream> {
        match tokio::time::timeout(
            RESOLVE_STREAM_TIMEOUT,
            self.plugin_host.resolve_stream(track, quality),
        )
        .await
        {
            Ok(res) => res,
            Err(_) => Err(AppError::Plugin(PluginError::DeadlineExceeded(format!(
                "resolving a stream for '{}'",
                track.title
            )))),
        }
    }

    /// The audio engine is unresponsive (stop failed or timed out): recreate its output so the
    /// next track, including downloaded files, can play without restarting the app.
    async fn reset_backend_output(&self) {
        match tokio::time::timeout(BACKEND_RESET_TIMEOUT, self.backend.reset_output()).await {
            Ok(Ok(())) => {
                warn!("audio output was unresponsive and has been recreated");
                self.logs.push(
                    "warn",
                    "recovery",
                    "Audio engine was unresponsive; output was recreated",
                );
            }
            Ok(Err(err)) => {
                warn!(error = %err, "failed to recreate audio output");
                self.logs.push(
                    "error",
                    "recovery",
                    format!("Failed to recreate audio output: {err}"),
                );
            }
            Err(_) => {
                warn!("recreating audio output timed out");
                self.logs
                    .push("error", "recovery", "Recreating audio output timed out");
            }
        }
    }

    fn record_error(&self, message: String) {
        self.push_recent_error(message.clone());
        if let Ok(mut guard) = self.state.write() {
            guard.status = PlaybackStatus::Error;
            guard.error = Some(message);
        }
    }

    /// Most recent playback errors recorded via `record_error` (oldest first).
    pub fn recent_errors(&self) -> Vec<RecentError> {
        self.recent_errors
            .lock()
            .map(|g| g.iter().cloned().collect())
            .unwrap_or_default()
    }

    /// Recreates the audio output (user-triggered recovery from the Diagnostics panel).
    pub async fn reset_audio_output(&self) -> AppResult<()> {
        self.play_generation.fetch_add(1, Ordering::SeqCst);
        // A stop that fails or times out is exactly the wedged case this reset exists for: note
        // it and carry on with the reset.
        match tokio::time::timeout(BACKEND_STOP_TIMEOUT, self.backend.stop()).await {
            Ok(Ok(())) => {}
            Ok(Err(err)) => self.logs.push(
                "warn",
                "recovery",
                format!("Stop failed before manual audio reset: {err}"),
            ),
            Err(_) => self.logs.push(
                "warn",
                "recovery",
                "Stop timed out before manual audio reset; engine is unresponsive",
            ),
        }
        match tokio::time::timeout(BACKEND_RESET_TIMEOUT, self.backend.reset_output()).await {
            Ok(Ok(())) => {}
            Ok(Err(err)) => {
                self.logs.push(
                    "error",
                    "recovery",
                    format!("Manual audio reset failed: {err}"),
                );
                return Err(err);
            }
            Err(_) => {
                self.logs
                    .push("error", "recovery", "Manual audio reset timed out");
                return Err(AppError::Audio(format!(
                    "resetting audio output timed out after {}s",
                    BACKEND_RESET_TIMEOUT.as_secs()
                )));
            }
        }
        self.logs
            .push("info", "recovery", "Audio output recreated manually");
        if let Ok(mut guard) = self.state.write() {
            guard.status = PlaybackStatus::Idle;
            guard.error = None;
            guard.position_ms = 0;
            guard.current_stream = None;
        }
        Ok(())
    }

    /// Audio output diagnostics (device, sample rate, engine responsiveness).
    pub async fn output_diagnostics(&self) -> AudioOutputDiagnostics {
        self.backend.output_diagnostics().await
    }

    fn check_and_expire_minute_sleep_timer(&self) -> bool {
        let Ok(mut guard) = self.sleep_timer.write() else {
            return false;
        };
        if let SleepTimerMode::Minutes(_) = guard.mode {
            if let Some(deadline) = guard.deadline {
                if Instant::now() >= deadline {
                    guard.mode = SleepTimerMode::Off;
                    guard.deadline = None;
                    return true;
                }
            }
        }
        false
    }

    fn check_and_expire_end_of_track_sleep_timer(&self) -> bool {
        let Ok(mut guard) = self.sleep_timer.write() else {
            return false;
        };
        if guard.mode == SleepTimerMode::EndOfTrack {
            guard.mode = SleepTimerMode::Off;
            guard.deadline = None;
            return true;
        }
        false
    }

    /// Feeds the scrobble tracker and dispatches resulting now-playing/scrobble calls on a
    /// background task; never blocks the caller and only logs failures.
    fn track_scrobbles(&self, state: &PlaybackState) {
        let actions = match self.scrobble_tracker.lock() {
            Ok(mut tracker) => {
                let before = tracker.listened().map(|(t, ms)| (t.id.clone(), ms));
                let actions = tracker.update_from_state(state, Utc::now().timestamp());
                // The listening history counts what was heard, so skips are not full listens.
                if let Some((track, ms)) = tracker.listened() {
                    let heard = match before {
                        Some((id, was)) if id == track.id => ms.saturating_sub(was),
                        _ => ms,
                    };
                    if heard > 0 {
                        let _ = self.db.add_listened_ms(&track.plugin_id, &track.id, heard);
                    }
                }
                actions
            }
            Err(_) => return,
        };
        if actions.is_empty() {
            return;
        }
        let host = Arc::clone(&self.plugin_host);
        let fut = async move {
            for action in actions {
                match action {
                    crate::plugins::scrobble::ScrobbleAction::NowPlaying(track) => {
                        host.dispatch_now_playing(&track).await;
                    }
                    crate::plugins::scrobble::ScrobbleAction::Scrobble {
                        track,
                        played_at_unix,
                    } => {
                        host.dispatch_scrobble(&track, played_at_unix).await;
                    }
                }
            }
        };
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(fut);
        } else {
            tauri::async_runtime::spawn(fut);
        }
    }

    fn persist_session_from_state(&self, state: &PlaybackState) {
        self.track_scrobbles(state);
        if self.state_tx.receiver_count() > 0 {
            let _ = self.state_tx.send(state.clone());
        }
        // A newer edit may have landed since the caller's snapshot: saves take turns and each writes
        // the state (queue and order together) as it is now, so an old one never wins.
        let _saving = self.session_save.lock().unwrap_or_else(|e| e.into_inner());
        let session = {
            let Ok(live) = self.state.read() else {
                return;
            };
            PlaybackSession {
                shuffle_order: if live.shuffle {
                    self.order().clone()
                } else {
                    Vec::new()
                },
                queue: live.queue.clone(),
                queue_index: live.queue_index,
                position_ms: live.position_ms,
                shuffle: live.shuffle,
                repeat_mode: live.repeat_mode,
                updated_at: Utc::now().timestamp(),
            }
        };
        if let Err(err) = self.db.save_playback_session(&session) {
            warn!(error = %err, "failed to persist playback session");
        } else if let Ok(mut saved_guard) = self.last_session_save.write() {
            *saved_guard = Some(Instant::now());
        }
    }

    fn maybe_persist_playing_session(&self) {
        let should_save = {
            let Ok(state_guard) = self.state.read() else {
                return;
            };
            if state_guard.status != PlaybackStatus::Playing {
                return;
            }
            let Ok(saved_guard) = self.last_session_save.read() else {
                return;
            };
            saved_guard
                .map(|last| last.elapsed() >= SESSION_SAVE_INTERVAL)
                .unwrap_or(true)
        };

        if should_save {
            if let Ok(state) = self.get_state() {
                self.persist_session_from_state(&state);
            }
        }
    }
}

/// `#`, `?` and `%` in a file name must be escaped or the URL points somewhere else.
fn local_file_url(path: &str) -> String {
    url::Url::from_file_path(path)
        .map(String::from)
        .unwrap_or_else(|()| format!("file://{path}"))
}

fn is_retryable_stream_auth_error(err: &str) -> bool {
    let lower = err.to_ascii_lowercase();
    lower.contains("403")
        || lower.contains("401")
        || lower.contains("410")
        || lower.contains("forbidden")
}

fn is_backend_load_timeout(err: &str) -> bool {
    err.contains(BACKEND_LOAD_TIMEOUT_MSG)
}

fn is_retryable_unsupported_codec_error(err: &str) -> bool {
    let lower = err.to_ascii_lowercase();
    lower.contains("unsupported audio codec")
        || lower.contains("unsupported feature: aac")
        || lower.contains("aac too complex")
}

/// Spawns the 1-second background monitor task driving snapshots, sleep timer, and autoplay.
pub fn start_background_monitor(controller: Arc<PlaybackController>) {
    let fut = async move {
        let mut interval = tokio::time::interval(Duration::from_secs(1));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            interval.tick().await;
            controller.tick_monitor().await;
        }
    };
    if let Ok(handle) = tokio::runtime::Handle::try_current() {
        handle.spawn(fut);
    } else {
        tauri::async_runtime::spawn(fut);
    }
}

fn sleep_timer_snapshot(inner: &SleepTimerInner) -> SleepTimerState {
    let remaining_seconds = match (inner.mode, inner.deadline) {
        (SleepTimerMode::Minutes(_), Some(deadline)) => {
            Some(deadline.saturating_duration_since(Instant::now()).as_secs())
        }
        _ => None,
    };
    SleepTimerState {
        mode: inner.mode,
        remaining_seconds,
    }
}

fn pick_next_queue_index(
    queue: &[Track],
    current_idx: usize,
    repeat_mode: RepeatMode,
    filters: &ContentFilterConfig,
    allow_same_on_repeat_one: bool,
) -> Option<usize> {
    if queue.is_empty() {
        return None;
    }
    if repeat_mode == RepeatMode::One && allow_same_on_repeat_one {
        return Some(current_idx);
    }
    match repeat_mode {
        RepeatMode::Off | RepeatMode::One => {
            ((current_idx + 1)..queue.len()).find(|&i| !filters.is_track_filtered(&queue[i]))
        }
        RepeatMode::All => {
            for step in 1..=queue.len() {
                let idx = (current_idx + step) % queue.len();
                if !allow_same_on_repeat_one && idx == current_idx {
                    continue;
                }
                if !filters.is_track_filtered(&queue[idx]) {
                    return Some(idx);
                }
            }
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use agmusic_plugin_api::{
        CatalogPlugin, Plugin, PluginCapability, PluginManifest, PluginResult, SearchResult,
        SearchType, StreamResolverPlugin,
    };

    use uuid::Uuid;

    use super::*;

    struct DummyResolver {
        manifest: PluginManifest,
        related: Vec<Track>,
    }

    #[async_trait]
    impl Plugin for DummyResolver {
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
    impl CatalogPlugin for DummyResolver {
        async fn search(
            &self,
            _query: &str,
            _search_type: SearchType,
        ) -> PluginResult<SearchResult> {
            Ok(SearchResult::default())
        }

        async fn get_playlist_tracks(&self, _playlist_id: &str) -> PluginResult<Vec<Track>> {
            Ok(Vec::new())
        }

        async fn get_related_tracks(&self, _track_id: &str) -> PluginResult<Vec<Track>> {
            Ok(self.related.clone())
        }
    }

    #[async_trait]
    impl StreamResolverPlugin for DummyResolver {
        async fn resolve_stream(
            &self,
            track: &Track,
            _quality: StreamQuality,
        ) -> PluginResult<AudioStream> {
            Ok(AudioStream {
                url: format!("https://stream.invalid/{}.opus", track.id),
                mime_type: "audio/webm; codecs=opus".into(),
                bitrate: 320,
                expires_at: None,
                headers: None,
                resolver_plugin_id: self.manifest.id.clone(),
                resolved_track_id: Some(track.id.clone()),
            })
        }
    }

    fn sample_track(id: &str, duration_ms: u64) -> Track {
        Track {
            id: id.into(),
            plugin_id: "dummy".into(),
            title: format!("Track {id}"),
            artists: vec!["Artist".into()],
            album: None,
            album_id: None,
            duration_ms,
            isrc: None,
            artwork_url: None,
            explicit: None,
        }
    }

    fn dummy_manifest() -> PluginManifest {
        PluginManifest {
            id: "dummy".into(),
            name: "Dummy".into(),
            version: "1.0.0".into(),
            description: "Dummy resolver".into(),
            author: "Cueform".into(),
            capabilities: vec![PluginCapability::Catalog, PluginCapability::StreamResolver],
            icon: None,
            homepage: None,
            ..Default::default()
        }
    }

    fn setup_controller() -> (PlaybackController, Arc<Database>) {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        host.register(Arc::new(DummyResolver {
            manifest: dummy_manifest(),
            related: Vec::new(),
        }))
        .unwrap();
        let backend = Arc::new(SimulatedAudioBackend::default());
        (PlaybackController::new(host, backend, Arc::clone(&db)), db)
    }

    #[tokio::test]
    async fn volume_is_persisted_and_loaded_by_new_controller() {
        let (ctrl, db) = setup_controller();
        assert!((ctrl.get_state().unwrap().volume - 1.0).abs() < 1e-6);
        ctrl.set_volume(0.35).await.unwrap();
        assert_eq!(db.get_setting("volume").unwrap().as_deref(), Some("0.350"));

        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        let backend = Arc::new(SimulatedAudioBackend::default());
        let reloaded = PlaybackController::new(host, backend, Arc::clone(&db));
        assert!((reloaded.get_state().unwrap().volume - 0.35).abs() < 1e-6);
        reloaded.apply_persisted_volume().await.unwrap();

        db.set_setting("volume", "garbage").unwrap();
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        let backend = Arc::new(SimulatedAudioBackend::default());
        let bad = PlaybackController::new(host, backend, db);
        assert!((bad.get_state().unwrap().volume - 1.0).abs() < 1e-6);
    }

    #[tokio::test]
    async fn set_volume_notifies_subscribers_and_survives_track_change() {
        let (ctrl, _db) = setup_controller();
        ctrl.enqueue_track(sample_track("1", 180_000)).unwrap();
        ctrl.enqueue_track(sample_track("2", 200_000)).unwrap();
        ctrl.play_at_index(0, None).await.unwrap();
        let mut rx = ctrl.subscribe();

        ctrl.set_volume(0.3).await.unwrap();
        let evt = rx.try_recv().expect("volume change must broadcast state");
        assert!((evt.volume - 0.3).abs() < 1e-6);

        let next = ctrl.next_track().await.unwrap();
        assert!((next.volume - 0.3).abs() < 1e-6);
        assert!((ctrl.get_state().unwrap().volume - 0.3).abs() < 1e-6);
    }

    #[tokio::test]
    async fn play_pause_seek_volume_and_queue_navigation() {
        let (ctrl, db) = setup_controller();
        let t1 = sample_track("1", 180_000);
        let t2 = sample_track("2", 200_000);
        let t3 = sample_track("3", 220_000);

        let state = ctrl
            .play_track(t1.clone(), Some(vec![t1.clone(), t2.clone()]), None)
            .await
            .unwrap();
        assert_eq!(state.status, PlaybackStatus::Playing);
        assert_eq!(state.queue.len(), 2);
        assert_eq!(state.queue_index, Some(0));
        assert_eq!(
            state.current_stream.as_ref().unwrap().url,
            "https://stream.invalid/1.opus"
        );
        assert_eq!(db.list_history(10).unwrap().len(), 1);

        let paused = ctrl.toggle_play_pause().await.unwrap();
        assert_eq!(paused.status, PlaybackStatus::Paused);

        let resumed = ctrl.toggle_play_pause().await.unwrap();
        assert_eq!(resumed.status, PlaybackStatus::Playing);

        let seeked = ctrl.seek_to(999_999).await.unwrap();
        assert_eq!(seeked.position_ms, 180_000);

        // With position > 3000ms, prev_track restarts current track
        let restarted = ctrl.prev_track().await.unwrap();
        assert_eq!(restarted.position_ms, 0);
        assert_eq!(restarted.current_track.as_ref().unwrap().id, "1");

        let vol = ctrl.set_volume(0.45).await.unwrap();
        assert!((vol.volume - 0.45).abs() < 1e-6);

        let enqueued = ctrl.enqueue_track(t3.clone()).unwrap();
        assert_eq!(enqueued.queue.len(), 3);

        let next = ctrl.next_track().await.unwrap();
        assert_eq!(next.queue_index, Some(1));
        assert_eq!(next.current_track.as_ref().unwrap().id, "2");

        let back = ctrl.prev_track().await.unwrap();
        assert_eq!(back.queue_index, Some(0));
        assert_eq!(back.current_track.as_ref().unwrap().id, "1");

        ctrl.set_repeat_mode(RepeatMode::All).unwrap();
        let wrapped = ctrl.prev_track().await.unwrap();
        assert_eq!(wrapped.queue_index, Some(2));
        assert_eq!(wrapped.current_track.as_ref().unwrap().id, "3");

        // On the last song of a repeating queue, shuffle leaves the queue alone until the wrap.
        let shuffled = ctrl.toggle_shuffle().unwrap();
        assert!(shuffled.shuffle);
        assert_eq!(ids(&shuffled), ["1", "2", "3"]);
        let after_shuffle = ctrl.next_track().await.unwrap();
        assert_eq!(after_shuffle.queue_index, Some(0));
        assert_ne!(after_shuffle.current_track.unwrap().id, "3");
    }

    fn ids(state: &PlaybackState) -> Vec<String> {
        state.queue.iter().map(|t| t.id.clone()).collect()
    }

    fn songs(ids: &[&str]) -> Vec<Track> {
        ids.iter().map(|id| sample_track(id, 180_000)).collect()
    }

    fn sorted(mut ids: Vec<String>) -> Vec<String> {
        ids.sort();
        ids
    }

    const LONG: [&str; 14] = [
        "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n",
    ];

    async fn playing_queue(queue: &[&str], start: usize) -> (PlaybackController, Arc<Database>) {
        let (ctrl, db) = setup_controller();
        for track in songs(queue) {
            ctrl.enqueue_track(track).unwrap();
        }
        ctrl.play_at_index(start, None).await.unwrap();
        (ctrl, db)
    }

    #[tokio::test]
    async fn shuffle_reorders_what_comes_next_and_playback_follows_the_queue() {
        let (ctrl, _db) = playing_queue(&LONG, 2).await;
        let revision = ctrl.queue_revision();

        let on = ctrl.toggle_shuffle().unwrap();
        assert_eq!(ids(&on)[..3], ["a", "b", "c"]);
        assert_eq!(on.queue_index, Some(2));
        assert_ne!(ids(&on), LONG);
        assert_eq!(sorted(ids(&on)), LONG);
        assert_ne!(ctrl.queue_revision(), revision);

        let order = ids(&on);
        for want in &order[3..6] {
            assert_eq!(
                &ctrl.next_track().await.unwrap().current_track.unwrap().id,
                want
            );
        }

        let off = ctrl.toggle_shuffle().unwrap();
        assert_eq!(ids(&off), LONG);
        let current = off.current_track.unwrap().id;
        assert_eq!(current, order[5]);
        assert_eq!(LONG[off.queue_index.unwrap()], current);
    }

    #[tokio::test]
    async fn shuffle_off_keeps_duplicates_additions_and_removals() {
        let (ctrl, _db) = playing_queue(&["a", "b", "x", "c", "x", "d"], 0).await;
        let on = ctrl.toggle_shuffle().unwrap();
        ctrl.play_next(sample_track("next", 180_000)).unwrap();
        let added = ctrl.enqueue_track(sample_track("end", 180_000)).unwrap();
        assert_eq!(ids(&added)[1], "next");
        assert_eq!(ids(&added).last().unwrap(), "end");
        assert_eq!(ids(&added)[2..7], ids(&on)[1..]);

        let gone = ids(&added).iter().position(|id| id == "c").unwrap();
        ctrl.remove_from_queue(gone).unwrap();
        // A manual move while shuffled does not change the order to go back to.
        ctrl.reorder_queue(2, 5).unwrap();

        let off = ctrl.toggle_shuffle().unwrap();
        assert_eq!(ids(&off), ["a", "next", "b", "x", "x", "d", "end"]);
        assert_eq!(off.queue_index, Some(0));
    }

    #[tokio::test]
    async fn shuffle_off_stays_on_the_playing_duplicate() {
        let (ctrl, _db) = playing_queue(&["x", "a", "x", "b"], 2).await;
        ctrl.toggle_shuffle().unwrap();
        let off = ctrl.toggle_shuffle().unwrap();
        assert_eq!(off.queue_index, Some(2));
    }

    #[tokio::test]
    async fn new_queue_under_shuffle_starts_with_the_picked_song() {
        let (ctrl, _db) = setup_controller();
        ctrl.toggle_shuffle().unwrap();
        let state = ctrl
            .play_track(sample_track("f", 180_000), Some(songs(&LONG)), None)
            .await
            .unwrap();
        assert_eq!(state.queue_index, Some(0));
        assert_eq!(state.current_track.as_ref().unwrap().id, "f");
        assert_eq!(sorted(ids(&state)), LONG);
        assert_ne!(
            ids(&state)[1..],
            ["a", "b", "c", "d", "e", "g", "h", "i", "j", "k", "l", "m", "n"]
        );

        let off = ctrl.toggle_shuffle().unwrap();
        assert_eq!(ids(&off), LONG);
        assert_eq!(off.queue_index, Some(5));
    }

    #[tokio::test]
    async fn repeat_all_reshuffles_at_the_wrap_without_replaying_the_last_song() {
        let (ctrl, _db) = playing_queue(&["a", "b", "c"], 0).await;
        ctrl.set_repeat_mode(RepeatMode::All).unwrap();
        ctrl.toggle_shuffle().unwrap();
        for _ in 0..30 {
            ctrl.next_track().await.unwrap();
            let last = ctrl.next_track().await.unwrap();
            assert_eq!(last.queue_index, Some(2));
            let wrapped = ctrl.next_track().await.unwrap();
            assert_eq!(wrapped.queue_index, Some(0));
            assert_ne!(
                wrapped.current_track.unwrap().id,
                last.current_track.unwrap().id
            );
        }
        let off = ctrl.toggle_shuffle().unwrap();
        assert_eq!(ids(&off), ["a", "b", "c"]);
    }

    #[tokio::test]
    async fn shuffle_wrap_skips_hidden_songs() {
        let (ctrl, db) = playing_queue(&["a", "b", "c"], 2).await;
        db.set_setting(SETTING_DISLIKED_TRACKS, "[\"a\"]").unwrap();
        ctrl.set_repeat_mode(RepeatMode::All).unwrap();
        ctrl.toggle_shuffle().unwrap();
        for _ in 0..20 {
            assert_ne!(
                ctrl.next_track().await.unwrap().current_track.unwrap().id,
                "a"
            );
        }
    }

    #[tokio::test]
    async fn shuffle_order_survives_a_restart() {
        let (ctrl, db) = playing_queue(&LONG, 1).await;
        let on = ctrl.toggle_shuffle().unwrap();
        let restarted = PlaybackController::new(
            Arc::clone(ctrl.plugin_host()),
            Arc::new(SimulatedAudioBackend::default()),
            db,
        );
        let restored = restarted.restore_session().unwrap();
        assert_eq!(ids(&restored), ids(&on));
        assert_eq!(ids(&restarted.toggle_shuffle().unwrap()), LONG);
    }

    #[tokio::test]
    async fn old_session_with_shuffle_on_is_shuffled_once_on_restore() {
        let old = serde_json::json!({
            "queue": songs(&LONG),
            "queueIndex": 1,
            "positionMs": 5000,
            "shuffle": true,
            "repeatMode": "off",
            "updatedAt": 1
        });
        let session: PlaybackSession = serde_json::from_value(old).unwrap();
        assert!(session.shuffle_order.is_empty());
        let (ctrl, db) = setup_controller();
        db.save_playback_session(&session).unwrap();

        let restored = ctrl.restore_session().unwrap();
        assert_eq!(ids(&restored)[..2], ["a", "b"]);
        assert_ne!(ids(&restored), LONG);
        assert_eq!(restored.position_ms, 5000);
        // Saved at once, so the next start does not shuffle again.
        let saved = db.load_playback_session().unwrap().unwrap();
        assert_eq!(saved.queue, restored.queue);
        assert_eq!(saved.shuffle_order.len(), LONG.len());
        assert_eq!(ids(&ctrl.toggle_shuffle().unwrap()), LONG);
    }

    #[tokio::test]
    async fn insert_tracks_clamps_to_the_coming_part_of_the_queue() {
        let (ctrl, _db) = playing_queue(&["a", "b", "c"], 1).await;
        let early = ctrl.insert_tracks(songs(&["x", "x"]), 0).await.unwrap();
        assert_eq!(ids(&early), ["a", "b", "x", "x", "c"]);
        assert_eq!(early.queue_index, Some(1));
        let late = ctrl.insert_tracks(songs(&["y"]), 99).await.unwrap();
        assert_eq!(ids(&late), ["a", "b", "x", "x", "c", "y"]);
        let middle = ctrl.insert_tracks(songs(&["z"]), 4).await.unwrap();
        assert_eq!(ids(&middle), ["a", "b", "x", "x", "z", "c", "y"]);
    }

    #[tokio::test]
    async fn insert_tracks_starts_playing_when_idle_and_keeps_the_original_order() {
        let (ctrl, _db) = setup_controller();
        ctrl.toggle_shuffle().unwrap();
        let started = ctrl.insert_tracks(songs(&["a", "b"]), 7).await.unwrap();
        assert_eq!(started.status, PlaybackStatus::Playing);
        assert_eq!(started.queue_index, Some(0));
        ctrl.insert_tracks(songs(&["c"]), 1).await.unwrap();
        assert_eq!(ids(&ctrl.toggle_shuffle().unwrap()), ["a", "c", "b"]);
    }

    #[tokio::test]
    async fn play_queue_index_plays_that_exact_entry() {
        let (ctrl, _db) = playing_queue(&["x", "a", "x"], 0).await;
        let plugin = ctrl.get_state().unwrap().queue[2].plugin_id.clone();
        let second = ctrl.play_queue_index(2, &plugin, "x", None).await.unwrap();
        assert_eq!(second.queue_index, Some(2));
        for (index, id) in [(1, "x"), (9, "x")] {
            let stale = ctrl.play_queue_index(index, &plugin, id, None).await;
            assert!(matches!(stale, Err(AppError::InvalidInput(m)) if m == STALE_QUEUE_ERR));
        }
        assert_eq!(ctrl.get_state().unwrap().queue_index, Some(2));
    }

    #[tokio::test]
    async fn a_late_save_of_an_older_snapshot_keeps_the_newer_queue_and_order() {
        let (ctrl, db) = playing_queue(&["a", "b", "c"], 0).await;
        let older = ctrl.toggle_shuffle().unwrap();
        let newer = ctrl.enqueue_track(songs(&["d"]).remove(0)).unwrap();
        ctrl.persist_session_from_state(&older);
        let saved = db.load_playback_session().unwrap().unwrap();
        assert_eq!(saved.queue, newer.queue);
        assert_eq!(saved.shuffle_order.len(), 4);
    }

    #[tokio::test]
    async fn entry_revision_rejects_an_edit_aimed_at_a_song_that_moved() {
        let (ctrl, _db) = playing_queue(&["a", "b", "c"], 0).await;
        let plugin = ctrl.get_state().unwrap().queue[1].plugin_id.clone();
        let revision = ctrl.entry_revision(1, &plugin, "b").unwrap();
        ctrl.reorder_queue(1, 2).unwrap();
        for stale in [
            ctrl.entry_revision(1, &plugin, "b").map(|_| ()),
            ctrl.remove_from_queue_checked(1, Some(revision))
                .map(|_| ()),
        ] {
            assert!(matches!(stale, Err(AppError::InvalidInput(m)) if m == STALE_QUEUE_ERR));
        }
        assert_eq!(ids(&ctrl.get_state().unwrap()), ["a", "c", "b"]);
    }

    /// Holds and then fails the load of one chosen song; records what gets prebuffered.
    #[derive(Default)]
    struct OneBadSongBackend {
        bad: std::sync::Mutex<String>,
        hold: AtomicBool,
        started: tokio::sync::Notify,
        release: tokio::sync::Notify,
        prebuffered: std::sync::Mutex<Vec<String>>,
    }

    #[async_trait]
    impl AudioBackend for OneBadSongBackend {
        async fn load_and_play(&self, track: &Track, _stream: &AudioStream) -> AppResult<()> {
            if *self.bad.lock().unwrap() != track.id {
                return Ok(());
            }
            // Held once: the retry of a failed load must not block again.
            if self.hold.swap(false, Ordering::SeqCst) {
                self.started.notify_one();
                self.release.notified().await;
            }
            Err(AppError::Audio("decoder exploded".into()))
        }
        async fn prebuffer_stream(&self, track: &Track, _stream: &AudioStream) {
            self.prebuffered.lock().unwrap().push(track.id.clone());
        }
        async fn pause(&self) -> AppResult<()> {
            Ok(())
        }
        async fn resume(&self) -> AppResult<()> {
            Ok(())
        }
        async fn seek(&self, _position_ms: u64) -> AppResult<()> {
            Ok(())
        }
        async fn set_volume(&self, _volume: f32) -> AppResult<()> {
            Ok(())
        }
        async fn stop(&self) -> AppResult<()> {
            Ok(())
        }
    }

    /// A queue playing its first song with data saver on, so nothing was preloaded yet.
    async fn one_bad_song_queue(
        queue: &[&str],
    ) -> (Arc<PlaybackController>, Arc<OneBadSongBackend>) {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        host.register(Arc::new(DummyResolver {
            manifest: dummy_manifest(),
            related: Vec::new(),
        }))
        .unwrap();
        let backend = Arc::new(OneBadSongBackend::default());
        let ctrl = Arc::new(PlaybackController::new(host, backend.clone(), db));
        ctrl.set_data_saver(true).unwrap();
        for track in songs(queue) {
            ctrl.enqueue_track(track).unwrap();
        }
        ctrl.play_at_index(0, None).await.unwrap();
        (ctrl, backend)
    }

    #[tokio::test]
    async fn auto_skip_continues_from_where_the_failed_song_is_now() {
        let (ctrl, backend) = one_bad_song_queue(&["a", "b", "c", "d", "e"]).await;
        *backend.bad.lock().unwrap() = "b".into();
        backend.hold.store(true, Ordering::SeqCst);
        let load = tokio::spawn({
            let ctrl = Arc::clone(&ctrl);
            async move { ctrl.play_at_index(1, None).await }
        });
        backend.started.notified().await;
        ctrl.reorder_queue(1, 3).unwrap();
        backend.release.notify_one();
        load.await.unwrap().unwrap();
        assert_eq!(current_id(&ctrl), "e");
    }

    #[tokio::test]
    async fn auto_skip_reshuffles_when_it_wraps_around_under_repeat_all() {
        let (ctrl, backend) = one_bad_song_queue(&LONG).await;
        ctrl.set_repeat_mode(RepeatMode::All).unwrap();
        let before = ids(&ctrl.toggle_shuffle().unwrap());
        let last = before.len() - 1;
        *backend.bad.lock().unwrap() = before[last].clone();

        let after = ctrl.play_at_index(last, None).await.unwrap();

        assert_eq!(after.queue_index, Some(0));
        assert_ne!(ids(&after), before);
        assert_ne!(after.current_track.unwrap().id, before[last]);
    }

    #[tokio::test]
    async fn toggling_shuffle_preloads_the_new_next_song() {
        let (ctrl, backend) = one_bad_song_queue(&LONG).await;
        ctrl.set_data_saver(false).unwrap();
        // Like the desktop command: called from a thread with no tokio runtime.
        let on = std::thread::scope(|s| s.spawn(|| ctrl.toggle_shuffle()).join().unwrap()).unwrap();
        let next = on.queue[1].id.clone();
        for _ in 0..200 {
            if !backend.prebuffered.lock().unwrap().is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert_eq!(*backend.prebuffered.lock().unwrap(), [next]);
    }

    #[tokio::test]
    async fn repeat_off_stops_at_end_of_queue() {
        let (ctrl, _) = setup_controller();
        let t1 = sample_track("1", 100_000);
        ctrl.play_track(t1.clone(), Some(vec![t1]), None)
            .await
            .unwrap();

        let stopped = ctrl.next_track().await.unwrap();
        assert_eq!(stopped.status, PlaybackStatus::Idle);
        assert_eq!(stopped.position_ms, 0);
    }

    struct SnapshotReportingBackend {
        snapshot: RwLock<BackendPlaybackSnapshot>,
        loads: std::sync::atomic::AtomicUsize,
        no_overlap: AtomicBool,
        parks: std::sync::atomic::AtomicUsize,
        /// When set, a device switch drops the track and lets the monitor tick, as desktop can.
        on_switch: std::sync::Mutex<Option<std::sync::Weak<PlaybackController>>>,
    }

    impl SnapshotReportingBackend {
        fn new(snapshot: BackendPlaybackSnapshot) -> Self {
            Self {
                snapshot: RwLock::new(snapshot),
                loads: std::sync::atomic::AtomicUsize::new(0),
                no_overlap: AtomicBool::new(false),
                parks: Default::default(),
                on_switch: Default::default(),
            }
        }

        fn set_snapshot(&self, snapshot: BackendPlaybackSnapshot) {
            *self.snapshot.write().unwrap() = snapshot;
        }
    }

    #[async_trait]
    impl AudioBackend for SnapshotReportingBackend {
        fn supports_overlap(&self) -> bool {
            !self.no_overlap.load(Ordering::SeqCst)
        }
        async fn load_and_play(&self, _track: &Track, _stream: &AudioStream) -> AppResult<()> {
            self.loads.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Ok(())
        }
        async fn pause(&self) -> AppResult<()> {
            self.snapshot.write().unwrap().is_playing = false;
            Ok(())
        }
        async fn resume(&self) -> AppResult<()> {
            self.snapshot.write().unwrap().is_playing = true;
            Ok(())
        }
        async fn seek(&self, position_ms: u64) -> AppResult<()> {
            self.snapshot.write().unwrap().position_ms = position_ms;
            Ok(())
        }
        async fn set_volume(&self, _volume: f32) -> AppResult<()> {
            Ok(())
        }
        async fn stop(&self) -> AppResult<()> {
            self.snapshot.write().unwrap().is_playing = false;
            Ok(())
        }
        async fn park(&self) -> AppResult<()> {
            self.parks.fetch_add(1, Ordering::SeqCst);
            Ok(())
        }
        async fn set_output_device(&self, _device_id: Option<String>) -> AppResult<()> {
            let ctrl = self.on_switch.lock().unwrap().clone();
            if let Some(ctrl) = ctrl.and_then(|c| c.upgrade()) {
                self.set_snapshot(BackendPlaybackSnapshot::default());
                ctrl.tick_monitor().await;
            }
            Ok(())
        }
        async fn get_snapshot(&self) -> Option<BackendPlaybackSnapshot> {
            let mut guard = self.snapshot.write().unwrap();
            let mut snap = guard.clone();
            snap.pending_action = guard.pending_action.take();
            Some(snap)
        }
        async fn peek_snapshot(&self) -> Option<BackendPlaybackSnapshot> {
            Some(self.snapshot.read().unwrap().clone())
        }
    }

    #[tokio::test]
    async fn resume_check_leaves_a_pending_skip_queued() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        host.register(Arc::new(DummyResolver {
            manifest: dummy_manifest(),
            related: Vec::new(),
        }))
        .unwrap();
        let backend = Arc::new(SnapshotReportingBackend::new(BackendPlaybackSnapshot {
            pending_action: Some("next".into()),
            ..Default::default()
        }));
        let ctrl = PlaybackController::new(host, Arc::clone(&backend) as Arc<dyn AudioBackend>, db);
        ctrl.play_track(sample_track("1", 10_000), None, None)
            .await
            .unwrap();
        ctrl.state.write().unwrap().status = PlaybackStatus::Paused;
        ctrl.user_paused.store(true, Ordering::SeqCst);

        ctrl.toggle_play_pause().await.unwrap();

        let pending = backend.snapshot.read().unwrap().pending_action.clone();
        assert_eq!(pending.as_deref(), Some("next"));
    }

    #[tokio::test]
    async fn simulated_backend_and_sync_state_update_position() {
        let backend = SimulatedAudioBackend::default();
        let track = sample_track("1", 10_000);
        let stream = AudioStream {
            url: "https://stream.invalid/1.opus".into(),
            mime_type: "audio/webm; codecs=opus".into(),
            bitrate: 160,
            expires_at: None,
            headers: None,
            resolver_plugin_id: "dummy".into(),
            resolved_track_id: Some("1".into()),
        };
        backend.load_and_play(&track, &stream).await.unwrap();

        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        host.register(Arc::new(DummyResolver {
            manifest: dummy_manifest(),
            related: Vec::new(),
        }))
        .unwrap();

        let ctrl = PlaybackController::new(
            host,
            Arc::new(SnapshotReportingBackend::new(BackendPlaybackSnapshot {
                position_ms: 25_000,
                duration_ms: 0,
                is_playing: true,
                ended: false,
                on_hold: false,
                wants_play: None,
                pending_action: None,
                error: None,
            })),
            db,
        );
        ctrl.play_track(track, None, None).await.unwrap();

        let synced = ctrl.sync_state().await.unwrap();
        assert_eq!(synced.position_ms, 10_000);
    }

    #[tokio::test]
    async fn sync_state_reports_backend_progress_shortly_after_tick() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        host.register(Arc::new(DummyResolver {
            manifest: dummy_manifest(),
            related: Vec::new(),
        }))
        .unwrap();

        let playing = |position_ms| BackendPlaybackSnapshot {
            position_ms,
            duration_ms: 100_000,
            is_playing: true,
            ..Default::default()
        };
        let backend = Arc::new(SnapshotReportingBackend::new(playing(2_000)));
        let ctrl = PlaybackController::new(host, backend.clone(), db);
        ctrl.play_track(sample_track("1", 100_000), None, None)
            .await
            .unwrap();
        ctrl.tick_monitor().await;

        backend.set_snapshot(playing(3_000));
        tokio::time::sleep(Duration::from_millis(150)).await;
        let synced = ctrl.sync_state().await.unwrap();
        assert_eq!(synced.position_ms, 3_000);
    }

    #[tokio::test]
    async fn sync_state_discards_snapshot_when_generation_changes_mid_read() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        host.register(Arc::new(DummyResolver {
            manifest: dummy_manifest(),
            related: Vec::new(),
        }))
        .unwrap();

        let backend = Arc::new(GatedSnapshotBackend {
            snapshot: BackendPlaybackSnapshot {
                position_ms: 5_000,
                duration_ms: 100_000,
                is_playing: true,
                ..Default::default()
            },
            loads: std::sync::atomic::AtomicUsize::new(0),
            armed: std::sync::atomic::AtomicBool::new(false),
            entered: tokio::sync::Notify::new(),
            release: tokio::sync::Notify::new(),
        });
        let ctrl = PlaybackController::new(host, backend.clone(), db);
        ctrl.play_track(sample_track("1", 100_000), None, None)
            .await
            .unwrap();
        let before = ctrl.get_state().unwrap().position_ms;

        backend
            .armed
            .store(true, std::sync::atomic::Ordering::SeqCst);
        let bump = async {
            backend.entered.notified().await;
            // A newer play request starts while the sync's snapshot is in flight.
            ctrl.play_generation.fetch_add(1, Ordering::SeqCst);
            backend.release.notify_one();
        };
        let (synced, ()) = tokio::join!(ctrl.sync_state(), bump);

        assert_eq!(synced.unwrap().position_ms, before);
        assert!(ctrl.last_backend_sync.read().unwrap().is_none());
    }

    #[tokio::test]
    async fn sync_state_executes_pending_action_instead_of_dropping() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        host.register(Arc::new(DummyResolver {
            manifest: dummy_manifest(),
            related: Vec::new(),
        }))
        .unwrap();

        let backend = Arc::new(SnapshotReportingBackend::new(BackendPlaybackSnapshot {
            position_ms: 5_000,
            duration_ms: 100_000,
            is_playing: true,
            ended: false,
            on_hold: false,
            wants_play: None,
            pending_action: Some("next".into()),
            error: None,
        }));
        let ctrl = PlaybackController::new(host, backend.clone(), db);

        let t1 = sample_track("1", 100_000);
        let t2 = sample_track("2", 120_000);
        ctrl.play_track(t1.clone(), Some(vec![t1, t2]), None)
            .await
            .unwrap();

        let after_next = ctrl.sync_state().await.unwrap();
        assert_eq!(after_next.current_track.as_ref().unwrap().id, "2");
        assert!(ctrl.last_backend_sync.read().unwrap().is_some());
        assert!(backend.snapshot.read().unwrap().pending_action.is_none());

        // Reset sync cache and verify "prev" is also executed instead of dropped.
        *ctrl.last_backend_sync.write().unwrap() = None;
        backend.set_snapshot(BackendPlaybackSnapshot {
            position_ms: 5_000,
            duration_ms: 120_000,
            is_playing: true,
            ended: false,
            on_hold: false,
            wants_play: None,
            pending_action: Some("prev".into()),
            error: None,
        });
        let after_prev = ctrl.sync_state().await.unwrap();
        assert_eq!(after_prev.current_track.as_ref().unwrap().id, "1");

        // Reset sync cache and verify "reload" reloads the current track at its saved position.
        ctrl.seek_to(15_000).await.unwrap();
        let loads_before_reload = backend.loads.load(std::sync::atomic::Ordering::SeqCst);
        *ctrl.last_backend_sync.write().unwrap() = None;
        backend.set_snapshot(BackendPlaybackSnapshot {
            position_ms: 15_000,
            duration_ms: 100_000,
            is_playing: true,
            ended: false,
            on_hold: false,
            wants_play: None,
            pending_action: Some("reload".into()),
            error: None,
        });
        let after_reload = ctrl.sync_state().await.unwrap();
        assert_eq!(
            backend.loads.load(std::sync::atomic::Ordering::SeqCst),
            loads_before_reload + 1
        );
        assert_eq!(after_reload.current_track.as_ref().unwrap().id, "1");
        assert_eq!(after_reload.position_ms, 15_000);
    }

    #[tokio::test]
    async fn auto_skip_on_error_defaults_to_true() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        let ctrl = PlaybackController::new(host, Arc::new(SimulatedAudioBackend::default()), db);
        assert!(ctrl.is_auto_skip_on_error());
    }

    #[tokio::test]
    async fn backend_error_snapshot_reloads_current_track_instead_of_advancing() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        host.register(Arc::new(DummyResolver {
            manifest: dummy_manifest(),
            related: Vec::new(),
        }))
        .unwrap();

        let backend = Arc::new(SnapshotReportingBackend::new(BackendPlaybackSnapshot {
            position_ms: 5_000,
            duration_ms: 100_000,
            is_playing: true,
            ended: false,
            on_hold: false,
            wants_play: None,
            pending_action: None,
            error: Some("HTTP 403".into()),
        }));
        let ctrl = PlaybackController::new(host, backend.clone(), db);

        let t1 = sample_track("1", 100_000);
        let t2 = sample_track("2", 120_000);
        ctrl.play_track(t1.clone(), Some(vec![t1, t2]), None)
            .await
            .unwrap();
        let loads_before = backend.loads.load(std::sync::atomic::Ordering::SeqCst);

        ctrl.tick_monitor().await;

        assert_eq!(
            backend.loads.load(std::sync::atomic::Ordering::SeqCst),
            loads_before + 1,
            "a backend error must reload the current track"
        );
        let state = ctrl.get_state().unwrap();
        assert_eq!(
            state.queue_index,
            Some(0),
            "must not advance to the next track"
        );
        assert_eq!(state.current_track.as_ref().unwrap().id, "1");
        assert!(ctrl
            .recent_errors()
            .iter()
            .any(|e| e.message.contains("HTTP 403")));
    }

    /// Backend whose `get_snapshot` can be held open so a test can bump the play generation
    /// while the monitor is awaiting it.
    struct GatedSnapshotBackend {
        snapshot: BackendPlaybackSnapshot,
        loads: std::sync::atomic::AtomicUsize,
        armed: std::sync::atomic::AtomicBool,
        entered: tokio::sync::Notify,
        release: tokio::sync::Notify,
    }

    #[async_trait]
    impl AudioBackend for GatedSnapshotBackend {
        async fn load_and_play(&self, _track: &Track, _stream: &AudioStream) -> AppResult<()> {
            self.loads.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Ok(())
        }
        async fn pause(&self) -> AppResult<()> {
            Ok(())
        }
        async fn resume(&self) -> AppResult<()> {
            Ok(())
        }
        async fn seek(&self, _position_ms: u64) -> AppResult<()> {
            Ok(())
        }
        async fn set_volume(&self, _volume: f32) -> AppResult<()> {
            Ok(())
        }
        async fn stop(&self) -> AppResult<()> {
            Ok(())
        }
        async fn get_snapshot(&self) -> Option<BackendPlaybackSnapshot> {
            if self.armed.load(std::sync::atomic::Ordering::SeqCst) {
                self.entered.notify_one();
                self.release.notified().await;
            }
            Some(self.snapshot.clone())
        }
    }

    #[tokio::test]
    async fn stale_snapshot_is_discarded_when_generation_changes_mid_read() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        host.register(Arc::new(DummyResolver {
            manifest: dummy_manifest(),
            related: Vec::new(),
        }))
        .unwrap();

        let backend = Arc::new(GatedSnapshotBackend {
            snapshot: BackendPlaybackSnapshot {
                position_ms: 5_000,
                duration_ms: 100_000,
                is_playing: true,
                ended: false,
                on_hold: false,
                wants_play: None,
                pending_action: None,
                error: Some("HTTP 403".into()),
            },
            loads: std::sync::atomic::AtomicUsize::new(0),
            armed: std::sync::atomic::AtomicBool::new(false),
            entered: tokio::sync::Notify::new(),
            release: tokio::sync::Notify::new(),
        });
        let ctrl = PlaybackController::new(host, backend.clone(), db);

        let t1 = sample_track("1", 100_000);
        let t2 = sample_track("2", 120_000);
        ctrl.play_track(t1.clone(), Some(vec![t1, t2]), None)
            .await
            .unwrap();
        let loads_before = backend.loads.load(std::sync::atomic::Ordering::SeqCst);

        backend
            .armed
            .store(true, std::sync::atomic::Ordering::SeqCst);
        let bump = async {
            backend.entered.notified().await;
            // A newer play request starts while the monitor's snapshot is in flight.
            ctrl.play_generation.fetch_add(1, Ordering::SeqCst);
            backend.release.notify_one();
        };
        tokio::join!(ctrl.tick_monitor(), bump);

        assert_eq!(
            backend.loads.load(std::sync::atomic::Ordering::SeqCst),
            loads_before,
            "a snapshot read across a generation change must be discarded"
        );
        assert!(ctrl.recent_errors().is_empty());
    }

    struct FlakyResolver {
        manifest: PluginManifest,
        attempts: std::sync::atomic::AtomicUsize,
    }

    #[async_trait]
    impl Plugin for FlakyResolver {
        fn manifest(&self) -> &PluginManifest {
            &self.manifest
        }

        fn as_stream_resolver(&self) -> Option<&dyn StreamResolverPlugin> {
            Some(self)
        }
    }

    #[async_trait]
    impl StreamResolverPlugin for FlakyResolver {
        async fn resolve_stream(
            &self,
            track: &Track,
            _quality: StreamQuality,
        ) -> PluginResult<AudioStream> {
            let attempt = self
                .attempts
                .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            // Fails the play request's attempt and its single transient retry; the toggle resolves.
            if attempt < 2 {
                return Err(agmusic_plugin_api::PluginError::Network(
                    "transient failure".into(),
                ));
            }
            Ok(AudioStream {
                url: format!("https://stream.invalid/{}.opus", track.id),
                mime_type: "audio/webm; codecs=opus".into(),
                bitrate: 320,
                expires_at: None,
                headers: None,
                resolver_plugin_id: self.manifest.id.clone(),
                resolved_track_id: Some(track.id.clone()),
            })
        }
    }

    #[tokio::test]
    async fn toggle_play_pause_reresolves_when_idle_without_stream() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        let manifest = PluginManifest {
            id: "dummy".into(),
            name: "Dummy".into(),
            version: "1.0.0".into(),
            description: "Flaky resolver".into(),
            author: "Cueform".into(),
            capabilities: vec![PluginCapability::StreamResolver],
            icon: None,
            homepage: None,
            ..Default::default()
        };
        let resolver = Arc::new(FlakyResolver {
            manifest,
            attempts: std::sync::atomic::AtomicUsize::new(0),
        });
        host.register(resolver.clone()).unwrap();

        let backend = Arc::new(SimulatedAudioBackend::default());
        let ctrl = PlaybackController::new(host, backend, db);
        let t1 = sample_track("1", 180_000);

        let err = ctrl
            .play_track(t1.clone(), Some(vec![t1]), None)
            .await
            .unwrap_err();
        assert!(err.to_string().contains("transient failure"));

        let failed_state = ctrl.get_state().unwrap();
        assert_eq!(failed_state.status, PlaybackStatus::Error);
        assert!(failed_state.current_track.is_some());
        assert!(failed_state.current_stream.is_none());
        assert_eq!(failed_state.queue_index, Some(0));
        assert!(failed_state.error.is_some());

        let recovered = ctrl.toggle_play_pause().await.unwrap();
        assert_eq!(recovered.status, PlaybackStatus::Playing);
        assert!(recovered.current_stream.is_some());
        assert!(recovered.error.is_none());
        assert_eq!(
            resolver.attempts.load(std::sync::atomic::Ordering::SeqCst),
            3
        );
    }

    #[tokio::test]
    async fn offline_short_circuit_queue_mutations_and_session_restore() {
        let temp_file =
            std::env::temp_dir().join(format!("agmusic-offline-{}.webm", Uuid::new_v4()));
        std::fs::write(&temp_file, b"audio-bytes").unwrap();

        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        host.register(Arc::new(DummyResolver {
            manifest: dummy_manifest(),
            related: Vec::new(),
        }))
        .unwrap();

        let t1 = sample_track("1", 180_000);
        let t2 = sample_track("2", 200_000);
        let t3 = sample_track("3", 220_000);

        db.upsert_download(
            &t1,
            &temp_file.to_string_lossy(),
            "audio/webm",
            192,
            11,
            11,
            "completed",
            None,
        )
        .unwrap();

        let backend = Arc::new(SimulatedAudioBackend::default());
        let ctrl = PlaybackController::new(
            Arc::clone(&host),
            Arc::clone(&backend) as _,
            Arc::clone(&db),
        );

        let playing = ctrl
            .play_track(t1.clone(), Some(vec![t1.clone(), t2.clone()]), None)
            .await
            .unwrap();
        assert_eq!(
            playing.current_stream.as_ref().unwrap().resolver_plugin_id,
            "offline"
        );
        assert!(playing
            .current_stream
            .as_ref()
            .unwrap()
            .url
            .starts_with("file://"));

        // play_next inserts t3 right after index 0
        let after_next = ctrl.play_next(t3.clone()).unwrap();
        assert_eq!(
            after_next
                .queue
                .iter()
                .map(|t| t.id.as_str())
                .collect::<Vec<_>>(),
            vec!["1", "3", "2"]
        );

        // reorder moves index 2 ("2") to index 0, keeping active track ("1") at index 1
        let reordered = ctrl.reorder_queue(2, 0).unwrap();
        assert_eq!(
            reordered
                .queue
                .iter()
                .map(|t| t.id.as_str())
                .collect::<Vec<_>>(),
            vec!["2", "1", "3"]
        );
        assert_eq!(reordered.queue_index, Some(1));

        // remove index 0 ("2"), active track ("1") shifts to index 0
        let removed = ctrl.remove_from_queue(0).unwrap();
        assert_eq!(removed.queue_index, Some(0));

        ctrl.seek_to(45_000).await.unwrap();

        // Restore into a fresh controller
        let ctrl2 = PlaybackController::new(host, Arc::new(SimulatedAudioBackend::default()), db);
        let restored = ctrl2.restore_session().unwrap();
        assert_eq!(restored.status, PlaybackStatus::Paused);
        assert_eq!(restored.position_ms, 45_000);
        assert_eq!(restored.queue.len(), 2);
        assert!(restored.current_stream.is_none());

        // First toggle_play_pause resolves stream and preserves restored position
        let resumed = ctrl2.toggle_play_pause().await.unwrap();
        assert_eq!(resumed.status, PlaybackStatus::Playing);
        assert_eq!(resumed.position_ms, 45_000);

        let cleared = ctrl2.clear_queue().await.unwrap();
        assert!(cleared.queue.is_empty());
        assert_eq!(cleared.status, PlaybackStatus::Idle);

        let _ = std::fs::remove_file(&temp_file);
    }

    #[tokio::test]
    async fn monitor_handles_sleep_timer_pending_action_and_autoplay() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        let t1 = sample_track("1", 100_000);
        let related = sample_track("rel-1", 150_000);

        host.register(Arc::new(DummyResolver {
            manifest: dummy_manifest(),
            related: vec![related.clone()],
        }))
        .unwrap();

        let backend = Arc::new(SnapshotReportingBackend::new(BackendPlaybackSnapshot {
            position_ms: 10_000,
            duration_ms: 100_000,
            is_playing: true,
            ended: false,
            on_hold: false,
            wants_play: None,
            pending_action: None,
            error: None,
        }));
        let ctrl = PlaybackController::new(host, backend.clone(), db);
        ctrl.play_track(t1.clone(), Some(vec![t1]), None)
            .await
            .unwrap();

        // EndOfTrack sleep timer pauses on ended instead of advancing
        let timer = ctrl.set_sleep_timer(SleepTimerMode::EndOfTrack).unwrap();
        assert_eq!(timer.mode, SleepTimerMode::EndOfTrack);
        backend.set_snapshot(BackendPlaybackSnapshot {
            position_ms: 100_000,
            duration_ms: 100_000,
            is_playing: false,
            ended: true,
            on_hold: false,
            wants_play: None,
            pending_action: None,
            error: None,
        });
        ctrl.tick_monitor().await;
        assert_eq!(ctrl.get_state().unwrap().status, PlaybackStatus::Paused);
        assert_eq!(ctrl.get_sleep_timer().mode, SleepTimerMode::Off);

        // Now with timer off and ended=true at end of queue, autoplay enqueues related track
        ctrl.toggle_play_pause().await.unwrap();
        backend.set_snapshot(BackendPlaybackSnapshot {
            position_ms: 100_000,
            duration_ms: 100_000,
            is_playing: false,
            ended: true,
            on_hold: false,
            wants_play: None,
            pending_action: None,
            error: None,
        });
        ctrl.tick_monitor().await;
        let after_autoplay = ctrl.get_state().unwrap();
        assert_eq!(after_autoplay.status, PlaybackStatus::Playing);
        assert_eq!(after_autoplay.current_track.as_ref().unwrap().id, "rel-1");
        assert_eq!(after_autoplay.queue.len(), 2);
    }

    #[tokio::test]
    async fn repeat_one_reloads_track_when_it_ends() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        host.register(Arc::new(DummyResolver {
            manifest: dummy_manifest(),
            related: vec![],
        }))
        .unwrap();
        let t1 = sample_track("1", 100_000);
        let backend = Arc::new(SnapshotReportingBackend::new(BackendPlaybackSnapshot {
            position_ms: 10_000,
            duration_ms: 100_000,
            is_playing: true,
            ended: false,
            on_hold: false,
            wants_play: None,
            pending_action: None,
            error: None,
        }));
        let ctrl = PlaybackController::new(host, backend.clone(), db);
        ctrl.play_track(t1.clone(), Some(vec![t1]), None)
            .await
            .unwrap();
        ctrl.set_repeat_mode(RepeatMode::One).unwrap();
        let before = backend.loads.load(std::sync::atomic::Ordering::SeqCst);

        backend.set_snapshot(BackendPlaybackSnapshot {
            position_ms: 100_000,
            duration_ms: 100_000,
            is_playing: false,
            ended: true,
            on_hold: false,
            wants_play: None,
            pending_action: None,
            error: None,
        });
        ctrl.tick_monitor().await;

        assert_eq!(
            backend.loads.load(std::sync::atomic::Ordering::SeqCst),
            before + 1
        );
        let st = ctrl.get_state().unwrap();
        assert_eq!(st.status, PlaybackStatus::Playing);
        assert_eq!(st.current_track.as_ref().unwrap().id, "1");
    }

    #[tokio::test]
    async fn offline_mode_blocks_uncached_network_resolution() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        db.set_setting("offline_mode", "true").unwrap();

        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        host.register(Arc::new(DummyResolver {
            manifest: dummy_manifest(),
            related: vec![],
        }))
        .unwrap();

        let ctrl = PlaybackController::new(host, Arc::new(SimulatedAudioBackend::default()), db);
        let t1 = sample_track("not-downloaded", 90_000);
        let err = ctrl
            .play_track(t1.clone(), Some(vec![t1]), None)
            .await
            .unwrap_err();
        assert!(err.to_string().contains("Offline mode is enabled"));
    }

    #[tokio::test]
    async fn play_retries_403_at_most_once_then_errors() {
        use std::sync::atomic::AtomicUsize;

        struct CountingResolver {
            manifest: PluginManifest,
            calls: AtomicUsize,
            rejections: AtomicUsize,
        }
        impl Plugin for CountingResolver {
            fn manifest(&self) -> &PluginManifest {
                &self.manifest
            }
            fn as_catalog(&self) -> Option<&dyn CatalogPlugin> {
                None
            }
            fn as_stream_resolver(&self) -> Option<&dyn StreamResolverPlugin> {
                Some(self)
            }
        }
        #[async_trait]
        impl StreamResolverPlugin for CountingResolver {
            async fn resolve_stream(
                &self,
                track: &Track,
                _quality: StreamQuality,
            ) -> PluginResult<AudioStream> {
                let n = self.calls.fetch_add(1, Ordering::SeqCst) + 1;
                Ok(AudioStream {
                    url: format!("https://stream.invalid/{}/attempt-{n}.m4a", track.id),
                    mime_type: "audio/mp4".into(),
                    bitrate: 128,
                    expires_at: None,
                    headers: None,
                    resolver_plugin_id: self.manifest.id.clone(),
                    resolved_track_id: Some(track.id.clone()),
                })
            }

            async fn on_stream_rejected(&self, _track_id: &str) {
                self.rejections.fetch_add(1, Ordering::SeqCst);
            }
        }

        struct Always403Backend {
            loads: AtomicUsize,
        }
        #[async_trait]
        impl AudioBackend for Always403Backend {
            async fn load_and_play(&self, _track: &Track, _stream: &AudioStream) -> AppResult<()> {
                self.loads.fetch_add(1, Ordering::SeqCst);
                Err(AppError::Audio(
                    "HTTP stream returned status 403 Forbidden".into(),
                ))
            }
            async fn pause(&self) -> AppResult<()> {
                Ok(())
            }
            async fn resume(&self) -> AppResult<()> {
                Ok(())
            }
            async fn seek(&self, _position_ms: u64) -> AppResult<()> {
                Ok(())
            }
            async fn set_volume(&self, _volume: f32) -> AppResult<()> {
                Ok(())
            }
            async fn stop(&self) -> AppResult<()> {
                Ok(())
            }
        }

        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        let resolver = Arc::new(CountingResolver {
            manifest: dummy_manifest(),
            calls: AtomicUsize::new(0),
            rejections: AtomicUsize::new(0),
        });
        host.register(resolver.clone()).unwrap();

        let backend = Arc::new(Always403Backend {
            loads: AtomicUsize::new(0),
        });
        let ctrl = PlaybackController::new(host, backend.clone(), db);
        let t1 = sample_track("retry-403", 120_000);
        let err = ctrl
            .play_track(t1.clone(), Some(vec![t1]), None)
            .await
            .unwrap_err();
        assert!(err.to_string().contains("403"));
        assert_eq!(ctrl.get_state().unwrap().status, PlaybackStatus::Error);
        // One initial resolve + exactly one re-resolve after the first 403. A 403 on that fresh
        // URL is retried on the same URL, not re-resolved, over the waits.
        assert_eq!(resolver.calls.load(Ordering::SeqCst), 2);
        assert_eq!(resolver.rejections.load(Ordering::SeqCst), 1);
        assert_eq!(
            backend.loads.load(Ordering::SeqCst),
            2 + FRESH_URL_403_WAITS.len()
        );
    }

    /// Decides one load from (track id, url, loads of that url so far, first load of that url).
    type LoadRule = Box<dyn Fn(&str, &str, usize, Instant) -> AppResult<()> + Send + Sync>;

    /// Mints a new URL on every resolve, like the real resolver does for YouTube.
    struct UniqueUrlResolver {
        manifest: PluginManifest,
        resolved: std::sync::Mutex<Vec<String>>,
    }
    impl Plugin for UniqueUrlResolver {
        fn manifest(&self) -> &PluginManifest {
            &self.manifest
        }
        fn as_catalog(&self) -> Option<&dyn CatalogPlugin> {
            None
        }
        fn as_stream_resolver(&self) -> Option<&dyn StreamResolverPlugin> {
            Some(self)
        }
    }
    #[async_trait]
    impl StreamResolverPlugin for UniqueUrlResolver {
        async fn resolve_stream(
            &self,
            track: &Track,
            _quality: StreamQuality,
        ) -> PluginResult<AudioStream> {
            let n = {
                let mut resolved = self.resolved.lock().unwrap();
                resolved.push(track.id.clone());
                resolved.len()
            };
            Ok(AudioStream {
                url: format!("https://stream.invalid/{}/{n}.m4a", track.id),
                mime_type: "audio/mp4".into(),
                bitrate: 128,
                expires_at: None,
                headers: None,
                resolver_plugin_id: self.manifest.id.clone(),
                resolved_track_id: Some(track.id.clone()),
            })
        }
    }

    /// Records every load as (track id, url) and fails or passes it according to `rule`.
    #[derive(Default)]
    struct UrlRuleBackend {
        rule: Option<LoadRule>,
        loads: std::sync::Mutex<Vec<(String, String)>>,
        seen: std::sync::Mutex<std::collections::HashMap<String, (Instant, usize)>>,
    }
    impl UrlRuleBackend {
        fn with_rule(rule: LoadRule) -> Self {
            Self {
                rule: Some(rule),
                ..Default::default()
            }
        }
        fn loads_of(&self, track_id: &str) -> Vec<String> {
            self.loads
                .lock()
                .unwrap()
                .iter()
                .filter(|(t, _)| t == track_id)
                .map(|(_, url)| url.clone())
                .collect()
        }
    }
    #[async_trait]
    impl AudioBackend for UrlRuleBackend {
        async fn load_and_play(&self, track: &Track, stream: &AudioStream) -> AppResult<()> {
            let (first, tries) = {
                let mut seen = self.seen.lock().unwrap();
                let entry = seen
                    .entry(stream.url.clone())
                    .or_insert((Instant::now(), 0));
                entry.1 += 1;
                *entry
            };
            self.loads
                .lock()
                .unwrap()
                .push((track.id.clone(), stream.url.clone()));
            match &self.rule {
                Some(rule) => rule(&track.id, &stream.url, tries, first),
                None => Ok(()),
            }
        }
        async fn pause(&self) -> AppResult<()> {
            Ok(())
        }
        async fn resume(&self) -> AppResult<()> {
            Ok(())
        }
        async fn seek(&self, _position_ms: u64) -> AppResult<()> {
            Ok(())
        }
        async fn set_volume(&self, _volume: f32) -> AppResult<()> {
            Ok(())
        }
        async fn stop(&self) -> AppResult<()> {
            Ok(())
        }
    }

    fn url_rule_controller(
        backend: UrlRuleBackend,
    ) -> (
        Arc<PlaybackController>,
        Arc<UniqueUrlResolver>,
        Arc<UrlRuleBackend>,
    ) {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        let resolver = Arc::new(UniqueUrlResolver {
            manifest: dummy_manifest(),
            resolved: std::sync::Mutex::new(Vec::new()),
        });
        host.register(resolver.clone()).unwrap();
        let backend = Arc::new(backend);
        let ctrl = Arc::new(PlaybackController::new(host, backend.clone(), db));
        (ctrl, resolver, backend)
    }

    fn refused() -> AppResult<()> {
        Err(AppError::Audio("HTTP stream returned status 403 Forbidden".into()))
    }

    #[tokio::test]
    async fn freshly_picked_song_survives_a_brief_refusal_of_its_new_url() {
        // YouTube refuses a new URL for a few seconds, then accepts it.
        let (ctrl, resolver, backend) = url_rule_controller(UrlRuleBackend::with_rule(Box::new(
            |track, _url, tries, first| {
                if track == "picked" && tries <= 3 && first.elapsed() < Duration::from_millis(40)
                {
                    refused()
                } else {
                    Ok(())
                }
            },
        )));
        let picked = sample_track("picked", 180_000);
        let st = ctrl
            .play_track(picked.clone(), Some(vec![picked, sample_track("next", 180_000)]), None)
            .await
            .unwrap();
        assert_eq!(st.status, PlaybackStatus::Playing);
        assert_eq!(st.current_track.unwrap().id, "picked");
        assert_eq!(resolver.resolved.lock().unwrap().iter().filter(|t| *t == "picked").count(), 2);
        assert!(backend.loads_of("next").is_empty());
    }

    #[tokio::test]
    async fn permanently_refused_song_still_auto_skips_to_the_next_one() {
        let (ctrl, _resolver, backend) = url_rule_controller(UrlRuleBackend::with_rule(Box::new(
            |track, _url, _tries, _first| {
                if track == "picked" {
                    refused()
                } else {
                    Ok(())
                }
            },
        )));
        let picked = sample_track("picked", 180_000);
        let st = ctrl
            .play_track(picked.clone(), Some(vec![picked, sample_track("next", 180_000)]), None)
            .await
            .unwrap();
        assert_eq!(st.status, PlaybackStatus::Playing);
        assert_eq!(current_id(&ctrl), "next");
        // The first URL, then the fresh URL plus one load per wait.
        assert_eq!(backend.loads_of("picked").len(), 2 + FRESH_URL_403_WAITS.len());
    }

    #[tokio::test]
    async fn picking_another_song_during_the_refusal_wait_wins_without_a_skip() {
        let (ctrl, _resolver, backend) = url_rule_controller(UrlRuleBackend::with_rule(Box::new(
            |track, _url, _tries, _first| {
                if track == "picked" {
                    refused()
                } else {
                    Ok(())
                }
            },
        )));
        let picked = sample_track("picked", 180_000);
        let queue = vec![picked.clone(), sample_track("next", 180_000)];
        let old = tokio::spawn({
            let ctrl = Arc::clone(&ctrl);
            async move { ctrl.play_track(picked, Some(queue), None).await }
        });
        // Wait until the fresh URL has been refused, so the old request is in its wait.
        while backend.loads_of("picked").len() < 2 {
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
        let newer = ctrl.play_at_index(1, None).await.unwrap();
        assert_eq!(newer.current_track.unwrap().id, "next");
        let old_state = old.await.unwrap().expect("superseded request must not error");
        assert_eq!(old_state.current_track.unwrap().id, "next");
        assert_eq!(current_id(&ctrl), "next");
        assert_eq!(ctrl.get_state().unwrap().status, PlaybackStatus::Playing);
        // Only the newer pick loaded "next": the old request did not auto-skip into it.
        assert_eq!(backend.loads_of("next").len(), 1);
    }

    #[tokio::test]
    async fn one_non_auth_load_failure_is_retried_with_a_fresh_url() {
        let (ctrl, resolver, backend) = url_rule_controller(UrlRuleBackend::with_rule(Box::new(
            |track, url, _tries, _first| {
                if track == "picked" && url.ends_with("/1.m4a") {
                    Err(AppError::Audio("timed out waiting for audio stream data".into()))
                } else {
                    Ok(())
                }
            },
        )));
        let picked = sample_track("picked", 180_000);
        let st = ctrl
            .play_track(picked.clone(), Some(vec![picked]), None)
            .await
            .unwrap();
        assert_eq!(st.status, PlaybackStatus::Playing);
        assert_eq!(resolver.resolved.lock().unwrap().len(), 2);
        let urls = backend.loads_of("picked");
        assert_eq!(urls.len(), 2);
        assert_ne!(urls[0], urls[1]);
    }

    #[tokio::test]
    async fn second_auth_recovery_attempt_keeps_the_cached_stream() {
        let (ctrl, resolver, _backend) = url_rule_controller(UrlRuleBackend::default());
        let picked = sample_track("picked", 180_000);
        ctrl.play_track(picked.clone(), Some(vec![picked.clone()]), None)
            .await
            .unwrap();
        assert_eq!(resolver.resolved.lock().unwrap().len(), 1);
        let auth = "HTTP stream returned status 403 Forbidden";

        // Attempt 1 evicts the cached URL and resolves again.
        ctrl.handle_stream_failure(&picked, auth.into()).await;
        assert_eq!(resolver.resolved.lock().unwrap().len(), 2);

        // Attempt 2 reloads the same cached URL: no new resolve.
        ctrl.handle_stream_failure(&picked, auth.into()).await;
        assert_eq!(resolver.resolved.lock().unwrap().len(), 2);
        assert_eq!(ctrl.get_state().unwrap().status, PlaybackStatus::Playing);
    }

    #[tokio::test]
    async fn play_retries_unsupported_codec_once_with_alternate_format() {
        use std::sync::atomic::AtomicUsize;

        struct CodecFallbackResolver {
            manifest: PluginManifest,
            calls: AtomicUsize,
            codec_rejections: std::sync::Mutex<Vec<(String, String)>>,
        }
        impl Plugin for CodecFallbackResolver {
            fn manifest(&self) -> &PluginManifest {
                &self.manifest
            }
            fn as_catalog(&self) -> Option<&dyn CatalogPlugin> {
                None
            }
            fn as_stream_resolver(&self) -> Option<&dyn StreamResolverPlugin> {
                Some(self)
            }
        }
        #[async_trait]
        impl StreamResolverPlugin for CodecFallbackResolver {
            async fn resolve_stream(
                &self,
                track: &Track,
                _quality: StreamQuality,
            ) -> PluginResult<AudioStream> {
                let n = self.calls.fetch_add(1, Ordering::SeqCst);
                if n == 0 {
                    Ok(AudioStream {
                        url: format!("https://stream.invalid/{}/first.m4a", track.id),
                        mime_type: "audio/mp4; codecs=\"mp4a.40.5\"".into(),
                        bitrate: 256,
                        expires_at: None,
                        headers: None,
                        resolver_plugin_id: self.manifest.id.clone(),
                        resolved_track_id: Some(format!("yt-{}", track.id)),
                    })
                } else {
                    Ok(AudioStream {
                        url: format!("https://stream.invalid/{}/second.webm", track.id),
                        mime_type: "audio/webm; codecs=\"opus\"".into(),
                        bitrate: 160,
                        expires_at: None,
                        headers: None,
                        resolver_plugin_id: self.manifest.id.clone(),
                        resolved_track_id: Some(format!("yt-{}", track.id)),
                    })
                }
            }

            async fn on_stream_codec_rejected(&self, track_id: &str, rejected_mime: &str) {
                self.codec_rejections
                    .lock()
                    .unwrap()
                    .push((track_id.to_string(), rejected_mime.to_string()));
            }
        }

        struct CodecFailOnceThenOkBackend {
            loads: AtomicUsize,
            always_fail: bool,
        }
        #[async_trait]
        impl AudioBackend for CodecFailOnceThenOkBackend {
            async fn load_and_play(&self, _track: &Track, stream: &AudioStream) -> AppResult<()> {
                let n = self.loads.fetch_add(1, Ordering::SeqCst);
                if self.always_fail || n == 0 {
                    return Err(AppError::Audio(
                        "unsupported audio codec: unsupported feature: aac: aac too complex".into(),
                    ));
                }
                assert!(stream.mime_type.contains("opus"));
                Ok(())
            }
            async fn pause(&self) -> AppResult<()> {
                Ok(())
            }
            async fn resume(&self) -> AppResult<()> {
                Ok(())
            }
            async fn seek(&self, _position_ms: u64) -> AppResult<()> {
                Ok(())
            }
            async fn set_volume(&self, _volume: f32) -> AppResult<()> {
                Ok(())
            }
            async fn stop(&self) -> AppResult<()> {
                Ok(())
            }
        }

        // Case 1: first AAC fails, triggers on_stream_codec_rejected, retries with Opus and succeeds.
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        let resolver = Arc::new(CodecFallbackResolver {
            manifest: dummy_manifest(),
            calls: AtomicUsize::new(0),
            codec_rejections: std::sync::Mutex::new(Vec::new()),
        });
        host.register(resolver.clone()).unwrap();

        let backend = Arc::new(CodecFailOnceThenOkBackend {
            loads: AtomicUsize::new(0),
            always_fail: false,
        });
        let ctrl = PlaybackController::new(host, backend.clone(), db);
        let t1 = sample_track("codec-retry-ok", 120_000);
        let st = ctrl
            .play_track(t1.clone(), Some(vec![t1]), None)
            .await
            .expect("retry with opus should succeed");
        assert_eq!(st.status, PlaybackStatus::Playing);
        assert_eq!(resolver.calls.load(Ordering::SeqCst), 2);
        assert_eq!(backend.loads.load(Ordering::SeqCst), 2);
        assert_eq!(
            *resolver.codec_rejections.lock().unwrap(),
            vec![(
                // The resolver's own id, not the catalog track's.
                "yt-codec-retry-ok".to_string(),
                "audio/mp4; codecs=\"mp4a.40.5\"".to_string(),
            )]
        );

        // Case 2: if the second format also fails with a codec error, it errors without looping.
        let db2 = Arc::new(Database::open_in_memory().unwrap());
        let host2 = Arc::new(PluginHost::new(Arc::clone(&db2)));
        let resolver2 = Arc::new(CodecFallbackResolver {
            manifest: dummy_manifest(),
            calls: AtomicUsize::new(0),
            codec_rejections: std::sync::Mutex::new(Vec::new()),
        });
        host2.register(resolver2.clone()).unwrap();

        let backend2 = Arc::new(CodecFailOnceThenOkBackend {
            loads: AtomicUsize::new(0),
            always_fail: true,
        });
        let ctrl2 = PlaybackController::new(host2, backend2.clone(), db2);
        let t2 = sample_track("codec-retry-fail", 120_000);
        let err = ctrl2
            .play_track(t2.clone(), Some(vec![t2]), None)
            .await
            .unwrap_err();
        assert!(err.to_string().contains("aac too complex"));
        assert_eq!(ctrl2.get_state().unwrap().status, PlaybackStatus::Error);
        assert_eq!(resolver2.calls.load(Ordering::SeqCst), 2);
        assert_eq!(backend2.loads.load(Ordering::SeqCst), 2);
        assert_eq!(resolver2.codec_rejections.lock().unwrap().len(), 1);
    }

    struct ScriptedResolver {
        manifest: PluginManifest,
        calls: std::sync::atomic::AtomicUsize,
    }
    impl Plugin for ScriptedResolver {
        fn manifest(&self) -> &PluginManifest {
            &self.manifest
        }
        fn as_stream_resolver(&self) -> Option<&dyn StreamResolverPlugin> {
            Some(self)
        }
    }
    #[async_trait]
    impl StreamResolverPlugin for ScriptedResolver {
        async fn resolve_stream(
            &self,
            track: &Track,
            _quality: StreamQuality,
        ) -> PluginResult<AudioStream> {
            self.calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            if track.id.starts_with("flaky")
                && self.calls.load(std::sync::atomic::Ordering::SeqCst) == 1
            {
                return Err(PluginError::Timeout("sub-step".into()));
            }
            if track.id.starts_with("hang") {
                std::future::pending::<()>().await;
            }
            Ok(AudioStream {
                url: format!("https://stream.invalid/{}.m4a", track.id),
                mime_type: "audio/mp4".into(),
                bitrate: 128,
                expires_at: None,
                headers: None,
                resolver_plugin_id: self.manifest.id.clone(),
                resolved_track_id: Some(track.id.clone()),
            })
        }
    }

    fn scripted_controller() -> (PlaybackController, Arc<ScriptedResolver>) {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        let resolver = Arc::new(ScriptedResolver {
            manifest: dummy_manifest(),
            calls: std::sync::atomic::AtomicUsize::new(0),
        });
        host.register(resolver.clone()).unwrap();
        let ctrl = PlaybackController::new(host, Arc::new(SimulatedAudioBackend::default()), db);
        (ctrl, resolver)
    }

    #[tokio::test]
    async fn timed_out_resolve_retries_once_resets_state_and_next_track_plays() {
        let (ctrl, resolver) = scripted_controller();
        let bad = sample_track("hang-1", 100_000);
        let started = Instant::now();
        let err = ctrl
            .play_track(bad.clone(), Some(vec![bad]), None)
            .await
            .unwrap_err();
        assert!(err.to_string().contains("timed out"));
        // The overall deadline is final: no retry, so the wait is ~1x the cap, not 2x.
        assert!(started.elapsed() >= RESOLVE_STREAM_TIMEOUT);
        assert!(started.elapsed() < RESOLVE_STREAM_TIMEOUT * 2);
        assert_eq!(resolver.calls.load(std::sync::atomic::Ordering::SeqCst), 1);
        let st = ctrl.get_state().unwrap();
        assert_eq!(st.status, PlaybackStatus::Error);
        assert_eq!(st.position_ms, 0);
        assert!(st.current_stream.is_none());

        // A following (local/other) track must start normally.
        let good = sample_track("local-1", 100_000);
        let st = ctrl
            .play_track(good.clone(), Some(vec![good]), None)
            .await
            .unwrap();
        assert_eq!(st.status, PlaybackStatus::Playing);
        assert_eq!(st.current_track.unwrap().id, "local-1");
        assert!(st.error.is_none());
    }

    /// Backend whose stop hangs (wedged output thread) and whose load fails.
    struct WedgedBackend {
        resets: std::sync::atomic::AtomicUsize,
    }
    #[async_trait]
    impl AudioBackend for WedgedBackend {
        async fn load_and_play(&self, _t: &Track, _s: &AudioStream) -> AppResult<()> {
            Err(AppError::Audio("engine wedged".into()))
        }
        async fn pause(&self) -> AppResult<()> {
            Ok(())
        }
        async fn resume(&self) -> AppResult<()> {
            Ok(())
        }
        async fn seek(&self, _p: u64) -> AppResult<()> {
            Ok(())
        }
        async fn set_volume(&self, _v: f32) -> AppResult<()> {
            Ok(())
        }
        async fn stop(&self) -> AppResult<()> {
            std::future::pending::<()>().await;
            Ok(())
        }
        async fn reset_output(&self) -> AppResult<()> {
            self.resets.fetch_add(1, Ordering::SeqCst);
            Ok(())
        }
    }

    #[tokio::test]
    async fn stop_timeout_after_failed_play_recreates_audio_output() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        let resolver = Arc::new(ScriptedResolver {
            manifest: dummy_manifest(),
            calls: std::sync::atomic::AtomicUsize::new(0),
        });
        host.register(resolver).unwrap();
        let backend = Arc::new(WedgedBackend {
            resets: std::sync::atomic::AtomicUsize::new(0),
        });
        let ctrl = PlaybackController::new(host, backend.clone(), db);
        let t = sample_track("local-wedge", 100_000);
        let _ = ctrl.play_track(t.clone(), Some(vec![t]), None).await;
        assert_eq!(backend.resets.load(Ordering::SeqCst), 1);
        assert_eq!(ctrl.recent_errors().len(), 1);
        assert_eq!(ctrl.get_state().unwrap().status, PlaybackStatus::Error);
    }

    #[tokio::test]
    async fn transient_timeout_is_retried_once() {
        let (ctrl, resolver) = scripted_controller();
        let t = sample_track("flaky-1", 100_000);
        let st = ctrl
            .play_track(t.clone(), Some(vec![t]), None)
            .await
            .unwrap();
        assert_eq!(st.status, PlaybackStatus::Playing);
        assert_eq!(resolver.calls.load(std::sync::atomic::Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn stale_failure_does_not_touch_newer_play() {
        let (ctrl, _resolver) = scripted_controller();
        let t = sample_track("local-9", 100_000);
        ctrl.play_track(t.clone(), Some(vec![t]), None)
            .await
            .unwrap();
        let stale_gen = ctrl.play_generation.load(Ordering::SeqCst) - 1;
        ctrl.fail_play_and_reset(stale_gen, "stale".into()).await;
        let st = ctrl.get_state().unwrap();
        assert_eq!(st.status, PlaybackStatus::Playing);
        assert!(st.error.is_none());
    }

    #[tokio::test]
    async fn stale_resolve_cannot_override_newer_request() {
        let (ctrl, _resolver) = scripted_controller();
        let slow = sample_track("hang-2", 100_000);
        let fast = sample_track("fast-2", 100_000);
        let q = vec![slow.clone(), fast.clone()];
        let first = ctrl.play_track(slow, Some(q.clone()), None);
        let second = async {
            tokio::time::sleep(Duration::from_millis(80)).await;
            ctrl.play_track(fast, Some(q), None).await
        };
        let (r1, r2) = tokio::join!(first, second);
        assert!(r1.is_ok(), "superseded request must not error: {r1:?}");
        r2.unwrap();
        let st = ctrl.get_state().unwrap();
        assert_eq!(st.status, PlaybackStatus::Playing);
        assert_eq!(st.current_track.unwrap().id, "fast-2");
        assert!(st.error.is_none());
    }

    #[tokio::test]
    async fn hanging_backend_load_times_out_and_sets_error() {
        struct HangingBackend;
        #[async_trait]
        impl AudioBackend for HangingBackend {
            async fn load_and_play(&self, _track: &Track, _stream: &AudioStream) -> AppResult<()> {
                std::future::pending::<()>().await;
                Ok(())
            }
            async fn pause(&self) -> AppResult<()> {
                Ok(())
            }
            async fn resume(&self) -> AppResult<()> {
                Ok(())
            }
            async fn seek(&self, _position_ms: u64) -> AppResult<()> {
                Ok(())
            }
            async fn set_volume(&self, _volume: f32) -> AppResult<()> {
                Ok(())
            }
            async fn stop(&self) -> AppResult<()> {
                Ok(())
            }
        }
        struct OkResolver {
            manifest: PluginManifest,
        }
        impl Plugin for OkResolver {
            fn manifest(&self) -> &PluginManifest {
                &self.manifest
            }
            fn as_stream_resolver(&self) -> Option<&dyn StreamResolverPlugin> {
                Some(self)
            }
        }
        #[async_trait]
        impl StreamResolverPlugin for OkResolver {
            async fn resolve_stream(
                &self,
                track: &Track,
                _quality: StreamQuality,
            ) -> PluginResult<AudioStream> {
                Ok(AudioStream {
                    url: format!("https://stream.invalid/{}.m4a", track.id),
                    mime_type: "audio/mp4".into(),
                    bitrate: 128,
                    expires_at: None,
                    headers: None,
                    resolver_plugin_id: self.manifest.id.clone(),
                    resolved_track_id: Some(track.id.clone()),
                })
            }
        }

        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        host.register(Arc::new(OkResolver {
            manifest: dummy_manifest(),
        }))
        .unwrap();
        let ctrl = PlaybackController::new(host, Arc::new(HangingBackend), db);
        let t = sample_track("hang", 120_000);
        let err = ctrl
            .play_track(t.clone(), Some(vec![t]), None)
            .await
            .unwrap_err();
        assert!(err.to_string().contains("did not start playback"));
        let state = ctrl.get_state().unwrap();
        assert_eq!(state.status, PlaybackStatus::Error);
        assert!(state
            .error
            .as_deref()
            .unwrap_or("")
            .contains("did not start playback"));
    }

    #[tokio::test]
    async fn data_saver_forces_low_quality_and_skips_prefetch() {
        use std::sync::Mutex as StdMutex;

        struct RecordingResolver {
            manifest: PluginManifest,
            requested: StdMutex<Vec<(String, StreamQuality)>>,
        }
        impl Plugin for RecordingResolver {
            fn manifest(&self) -> &PluginManifest {
                &self.manifest
            }
            fn as_stream_resolver(&self) -> Option<&dyn StreamResolverPlugin> {
                Some(self)
            }
        }
        #[async_trait]
        impl StreamResolverPlugin for RecordingResolver {
            async fn resolve_stream(
                &self,
                track: &Track,
                quality: StreamQuality,
            ) -> PluginResult<AudioStream> {
                self.requested
                    .lock()
                    .unwrap()
                    .push((track.id.clone(), quality));
                Ok(AudioStream {
                    url: format!("https://stream.invalid/{}.m4a", track.id),
                    mime_type: "audio/mp4".into(),
                    bitrate: 64,
                    expires_at: None,
                    headers: None,
                    resolver_plugin_id: self.manifest.id.clone(),
                    resolved_track_id: Some(track.id.clone()),
                })
            }
        }

        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        let resolver = Arc::new(RecordingResolver {
            manifest: dummy_manifest(),
            requested: StdMutex::new(Vec::new()),
        });
        host.register(resolver.clone()).unwrap();

        let ctrl = PlaybackController::new(host, Arc::new(SimulatedAudioBackend::default()), db);
        ctrl.set_data_saver(true).unwrap();

        let t1 = sample_track("ds-1", 120_000);
        let t2 = sample_track("ds-2", 120_000);
        ctrl.play_track(t1.clone(), Some(vec![t1, t2]), Some(StreamQuality::High))
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(40)).await;

        let calls = resolver.requested.lock().unwrap().clone();
        assert_eq!(calls, vec![("ds-1".to_string(), StreamQuality::Low)]);
    }

    #[tokio::test]
    async fn auto_skip_on_error_respects_content_filters_and_3_failure_cap() {
        struct SelectiveFailResolver {
            manifest: PluginManifest,
            fail_ids: Vec<String>,
        }
        impl Plugin for SelectiveFailResolver {
            fn manifest(&self) -> &PluginManifest {
                &self.manifest
            }
            fn as_stream_resolver(&self) -> Option<&dyn StreamResolverPlugin> {
                Some(self)
            }
        }
        #[async_trait]
        impl StreamResolverPlugin for SelectiveFailResolver {
            async fn resolve_stream(
                &self,
                track: &Track,
                _quality: StreamQuality,
            ) -> PluginResult<AudioStream> {
                if self.fail_ids.iter().any(|id| id == &track.id) {
                    return Err(agmusic_plugin_api::PluginError::Network(
                        "unavailable".into(),
                    ));
                }
                Ok(AudioStream {
                    url: format!("https://stream.invalid/{}.m4a", track.id),
                    mime_type: "audio/mp4".into(),
                    bitrate: 256,
                    expires_at: None,
                    headers: None,
                    resolver_plugin_id: self.manifest.id.clone(),
                    resolved_track_id: Some(track.id.clone()),
                })
            }
        }

        let db = Arc::new(Database::open_in_memory().unwrap());
        db.set_setting("blocked_artists", r#"["Blocked Artist"]"#)
            .unwrap();
        db.set_setting("disliked_tracks", r#"["disliked-1"]"#)
            .unwrap();
        db.set_setting("hide_explicit", "true").unwrap();
        db.set_setting("hide_video_songs", "true").unwrap();
        db.set_setting("hide_shorts", "true").unwrap();

        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        host.register(Arc::new(SelectiveFailResolver {
            manifest: dummy_manifest(),
            fail_ids: vec![
                "bad-1".into(),
                "bad-2".into(),
                "bad-3".into(),
                "bad-4".into(),
            ],
        }))
        .unwrap();

        let ctrl = PlaybackController::new(host, Arc::new(SimulatedAudioBackend::default()), db);
        ctrl.set_auto_skip_on_error(true).unwrap();

        let bad1 = sample_track("bad-1", 180_000);
        let mut blocked = sample_track("blocked", 180_000);
        blocked.artists = vec!["Blocked Artist".into()];
        let disliked = sample_track("disliked-1", 180_000);
        let mut explicit = sample_track("explicit-1", 180_000);
        explicit.explicit = Some(true);
        let mut video = sample_track("video-1", 180_000);
        video.title = "Song (Official Music Video)".into();
        let short = sample_track("short-1", 30_000);
        let good = sample_track("good-1", 190_000);

        let queue = vec![
            bad1.clone(),
            blocked,
            disliked,
            explicit,
            video,
            short,
            good,
        ];
        let state = ctrl.play_track(bad1, Some(queue), None).await.unwrap();
        assert_eq!(state.current_track.as_ref().unwrap().id, "good-1");
        assert!(ctrl.logs().iter().any(|l| l.category == "auto_skip"));

        // Now test 3 consecutive failure cap: bad-1 -> bad-2 -> bad-3 -> bad-4 (stops before bad-5/good)
        let bad_queue = vec![
            sample_track("bad-1", 180_000),
            sample_track("bad-2", 180_000),
            sample_track("bad-3", 180_000),
            sample_track("bad-4", 180_000),
            sample_track("good-2", 180_000),
        ];
        let err = ctrl
            .play_track(bad_queue[0].clone(), Some(bad_queue), None)
            .await
            .unwrap_err();
        assert!(err.to_string().contains("unavailable"));
    }

    #[tokio::test]
    async fn pause_on_mute_and_sponsorblock_and_crossfade_ticks() {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
        use tokio::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                tokio::spawn(async move {
                    let mut reader = BufReader::new(&mut socket);
                    let mut line = String::new();
                    let _ = reader.read_line(&mut line).await;
                    let body = r#"[{"segment":[10.0,25.0],"category":"sponsor"}]"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = socket.write_all(resp.as_bytes()).await;
                });
            }
        });

        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        host.register(Arc::new(DummyResolver {
            manifest: dummy_manifest(),
            related: Vec::new(),
        }))
        .unwrap();

        let backend = Arc::new(SnapshotReportingBackend::new(BackendPlaybackSnapshot {
            position_ms: 15_000,
            duration_ms: 100_000,
            is_playing: true,
            ended: false,
            on_hold: false,
            wants_play: None,
            pending_action: None,
            error: None,
        }));
        let sb = Arc::new(SponsorBlockClient::with_base_url(format!(
            "http://127.0.0.1:{port}"
        )));
        let ctrl = PlaybackController::new(host, backend.clone(), db).with_sponsorblock(sb);

        ctrl.set_pause_on_mute(true).await.unwrap();
        ctrl.set_sponsorblock_enabled(true).unwrap();

        let t1 = sample_track("sb-1", 100_000);
        let t2 = sample_track("cf-2", 100_000);
        ctrl.play_track(t1.clone(), Some(vec![t1, t2]), None)
            .await
            .unwrap();

        // Allow async SponsorBlock fetch to populate
        tokio::time::sleep(Duration::from_millis(80)).await;
        ctrl.tick_monitor().await;
        assert_eq!(ctrl.get_state().unwrap().position_ms, 25_000);
        assert!(ctrl.logs().iter().any(|l| l.category == "sponsorblock"));

        // Pause on mute when volume <= 0.001
        let muted = ctrl.set_volume(0.0).await.unwrap();
        assert_eq!(muted.status, PlaybackStatus::Paused);

        // Resume, enable 5s crossfade, and simulate 3s remaining -> early advance to cf-2
        ctrl.toggle_play_pause().await.unwrap();
        ctrl.set_crossfade_secs(5).await.unwrap();
        backend.set_snapshot(BackendPlaybackSnapshot {
            position_ms: 97_000,
            duration_ms: 100_000,
            is_playing: true,
            ended: false,
            on_hold: false,
            wants_play: None,
            pending_action: None,
            error: None,
        });
        ctrl.tick_monitor().await;
        let advanced = ctrl.get_state().unwrap();
        assert_eq!(advanced.current_track.as_ref().unwrap().id, "cf-2");
        assert!(ctrl.logs().iter().any(|l| l.category == "crossfade"));
    }

    struct CountingResolver {
        manifest: PluginManifest,
        calls: std::sync::atomic::AtomicUsize,
        fail: bool,
    }

    #[async_trait]
    impl Plugin for CountingResolver {
        fn manifest(&self) -> &PluginManifest {
            &self.manifest
        }

        fn as_stream_resolver(&self) -> Option<&dyn StreamResolverPlugin> {
            Some(self)
        }
    }

    #[async_trait]
    impl StreamResolverPlugin for CountingResolver {
        async fn resolve_stream(
            &self,
            track: &Track,
            _quality: StreamQuality,
        ) -> PluginResult<AudioStream> {
            self.calls.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            if self.fail {
                return Err(agmusic_plugin_api::PluginError::Network(
                    "HTTP 400 Bad Request from InnerTube".into(),
                ));
            }
            Ok(AudioStream {
                url: format!("https://stream.invalid/{}.opus", track.id),
                mime_type: "audio/webm; codecs=opus".into(),
                bitrate: 128,
                expires_at: None,
                headers: None,
                resolver_plugin_id: self.manifest.id.clone(),
                resolved_track_id: Some(track.id.clone()),
            })
        }
    }

    fn counting_setup(
        plugin_id: &str,
        fail: bool,
    ) -> (PlaybackController, Arc<Database>, Arc<CountingResolver>) {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        let resolver = Arc::new(CountingResolver {
            manifest: PluginManifest {
                id: plugin_id.into(),
                name: "Counting".into(),
                version: "1.0.0".into(),
                description: "Counting resolver".into(),
                author: "Cueform".into(),
                capabilities: vec![PluginCapability::StreamResolver],
                icon: None,
                homepage: None,
                ..Default::default()
            },
            calls: std::sync::atomic::AtomicUsize::new(0),
            fail,
        });
        host.register(resolver.clone()).unwrap();
        let ctrl = PlaybackController::new(
            host,
            Arc::new(SimulatedAudioBackend::default()),
            Arc::clone(&db),
        );
        (ctrl, db, resolver)
    }

    #[tokio::test]
    async fn resolve_failure_sets_error_status_never_loading() {
        let (ctrl, _db, resolver) = counting_setup("dummy", true);
        let t1 = sample_track("1", 180_000);
        let err = ctrl
            .play_track(t1.clone(), Some(vec![t1]), None)
            .await
            .unwrap_err();
        assert!(err.to_string().contains("400"));
        let st = ctrl.get_state().unwrap();
        assert_eq!(st.status, PlaybackStatus::Error);
        assert!(st.error.as_deref().unwrap().contains("400"));
        assert!(resolver.calls.load(std::sync::atomic::Ordering::SeqCst) >= 1);
    }

    #[tokio::test]
    async fn toggle_play_while_loading_is_a_noop() {
        let (ctrl, _db, _resolver) = counting_setup("dummy", false);
        let t1 = sample_track("1", 180_000);
        ctrl.play_track(t1.clone(), Some(vec![t1]), None)
            .await
            .unwrap();
        {
            let mut g = ctrl.state.write().unwrap();
            g.status = PlaybackStatus::Loading;
            g.current_stream = None;
        }
        // Pressing play during a load must not restart it or error.
        let st = ctrl
            .toggle_play_pause()
            .await
            .expect("must not error while loading");
        assert_eq!(st.status, PlaybackStatus::Loading);

        // Loading with no queue slot is a no-op, not an error.
        {
            let mut g = ctrl.state.write().unwrap();
            g.status = PlaybackStatus::Loading;
            g.queue_index = None;
        }
        let st = ctrl.toggle_play_pause().await.unwrap();
        assert_eq!(st.status, PlaybackStatus::Loading);
    }

    #[tokio::test]
    async fn downloaded_track_never_calls_resolver_even_for_youtube_plugin() {
        let temp_file = std::env::temp_dir().join(format!("agmusic-dl-{}.webm", Uuid::new_v4()));
        std::fs::write(&temp_file, b"audio-bytes").unwrap();
        // Resolver fails and counts: any call would be observable.
        let (ctrl, db, resolver) = counting_setup("ytmusic", true);
        let mut t1 = sample_track("yt1", 180_000);
        t1.plugin_id = "ytmusic".into();
        db.upsert_download(
            &t1,
            &temp_file.to_string_lossy(),
            "audio/webm",
            192,
            11,
            11,
            "completed",
            None,
        )
        .unwrap();
        let st = ctrl
            .play_track(t1.clone(), Some(vec![t1]), None)
            .await
            .unwrap();
        assert_eq!(st.status, PlaybackStatus::Playing);
        assert_eq!(
            st.current_stream.as_ref().unwrap().resolver_plugin_id,
            "offline"
        );
        assert_eq!(resolver.calls.load(std::sync::atomic::Ordering::SeqCst), 0);
        let _ = std::fs::remove_file(temp_file);
    }

    fn playing_at(position_ms: u64) -> BackendPlaybackSnapshot {
        BackendPlaybackSnapshot {
            position_ms,
            duration_ms: 300_000,
            is_playing: true,
            ..Default::default()
        }
    }

    fn failed_at(position_ms: u64) -> BackendPlaybackSnapshot {
        BackendPlaybackSnapshot {
            is_playing: false,
            error: Some("network read failed".into()),
            ..playing_at(position_ms)
        }
    }

    async fn two_track_setup() -> (PlaybackController, Arc<SnapshotReportingBackend>) {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        host.register(Arc::new(DummyResolver {
            manifest: dummy_manifest(),
            related: Vec::new(),
        }))
        .unwrap();
        let backend = Arc::new(SnapshotReportingBackend::new(playing_at(0)));
        let ctrl = PlaybackController::new(host, backend.clone(), db);
        let t1 = sample_track("a", 300_000);
        let t2 = sample_track("b", 300_000);
        ctrl.play_track(t1.clone(), Some(vec![t1, t2]), None)
            .await
            .unwrap();
        (ctrl, backend)
    }

    fn current_id(ctrl: &PlaybackController) -> String {
        ctrl.get_state().unwrap().current_track.unwrap().id
    }

    fn loads(backend: &SnapshotReportingBackend) -> usize {
        backend.loads.load(Ordering::SeqCst)
    }

    #[tokio::test]
    async fn crossfade_starts_earlier_in_song_time_when_faster() {
        let (ctrl, backend) = two_track_setup().await;
        ctrl.set_crossfade_secs(5).await.unwrap();
        ctrl.set_playback_speed(2.0).await.unwrap();
        backend.set_snapshot(playing_at(291_000));
        ctrl.tick_monitor().await;
        assert_eq!(current_id(&ctrl), "b");
    }

    #[tokio::test]
    async fn no_early_advance_without_overlap() {
        let (ctrl, backend) = two_track_setup().await;
        backend.no_overlap.store(true, Ordering::SeqCst);
        ctrl.set_crossfade_secs(5).await.unwrap();
        backend.set_snapshot(playing_at(297_000));
        ctrl.tick_monitor().await;
        assert_eq!(current_id(&ctrl), "a");
    }

    #[tokio::test]
    async fn end_of_track_sleep_timer_fires_with_crossfade_on() {
        let (ctrl, backend) = two_track_setup().await;
        ctrl.set_crossfade_secs(5).await.unwrap();
        ctrl.set_sleep_timer(SleepTimerMode::EndOfTrack).unwrap();
        backend.set_snapshot(playing_at(297_000));
        ctrl.tick_monitor().await;
        assert_eq!(current_id(&ctrl), "a");

        backend.set_snapshot(BackendPlaybackSnapshot {
            is_playing: false,
            ended: true,
            ..playing_at(300_000)
        });
        ctrl.tick_monitor().await;
        assert_eq!(current_id(&ctrl), "a");
        assert_eq!(ctrl.get_state().unwrap().status, PlaybackStatus::Paused);
    }

    #[tokio::test]
    async fn stream_error_while_paused_stays_paused_and_keeps_position() {
        let (ctrl, backend) = two_track_setup().await;
        backend.set_snapshot(playing_at(100_000));
        ctrl.tick_monitor().await;
        ctrl.toggle_play_pause().await.unwrap();
        backend.set_snapshot(failed_at(100_000));
        ctrl.tick_monitor().await;
        // What an emptied player reports afterwards.
        backend.set_snapshot(BackendPlaybackSnapshot::default());
        ctrl.tick_monitor().await;

        let state = ctrl.get_state().unwrap();
        assert_eq!(state.status, PlaybackStatus::Paused);
        assert_eq!(state.position_ms, 100_000);
        assert_eq!(loads(&backend), 1);

        let resumed = ctrl.toggle_play_pause().await.unwrap();
        assert_eq!(resumed.status, PlaybackStatus::Playing);
        assert_eq!(resumed.position_ms, 100_000);
        assert_eq!(loads(&backend), 2);
    }

    #[tokio::test]
    async fn losing_the_output_device_pauses_instead_of_moving() {
        let (ctrl, backend) = two_track_setup().await;
        backend.set_snapshot(BackendPlaybackSnapshot {
            error: Some(OUTPUT_DEVICE_LOST_ERROR.into()),
            ..failed_at(50_000)
        });
        ctrl.tick_monitor().await;
        let state = ctrl.get_state().unwrap();
        assert_eq!(state.status, PlaybackStatus::Paused);
        assert_eq!(state.position_ms, 50_000);
        assert_eq!(loads(&backend), 1);
    }

    #[tokio::test]
    async fn choosing_another_output_device_keeps_playing() {
        let (ctrl, backend) = two_track_setup().await;
        let ctrl = Arc::new(ctrl);
        backend.set_snapshot(playing_at(50_000));
        ctrl.tick_monitor().await;
        *backend.on_switch.lock().unwrap() = Some(Arc::downgrade(&ctrl));
        ctrl.set_audio_output_device(Some("other".into()))
            .await
            .unwrap();
        let state = ctrl.get_state().unwrap();
        assert_eq!(state.status, PlaybackStatus::Playing);
        assert_eq!(state.position_ms, 50_000);
        assert_eq!(loads(&backend), 2);
    }

    #[tokio::test]
    async fn choosing_another_output_device_while_paused_stays_paused() {
        let (ctrl, backend) = two_track_setup().await;
        let ctrl = Arc::new(ctrl);
        backend.set_snapshot(playing_at(50_000));
        ctrl.tick_monitor().await;
        ctrl.toggle_play_pause().await.unwrap();
        *backend.on_switch.lock().unwrap() = Some(Arc::downgrade(&ctrl));
        ctrl.set_audio_output_device(Some("other".into()))
            .await
            .unwrap();

        let state = ctrl.get_state().unwrap();
        assert_eq!(state.status, PlaybackStatus::Paused);
        assert_eq!(state.position_ms, 50_000);
        assert_eq!(loads(&backend), 1);
        // The old sink is gone, so play has to load again at the same place.
        let resumed = ctrl.toggle_play_pause().await.unwrap();
        assert_eq!(resumed.status, PlaybackStatus::Playing);
        assert_eq!(resumed.position_ms, 50_000);
        assert_eq!(loads(&backend), 2);
    }

    /// What Android reports while it waits to retry, or after a pause on the player itself.
    fn silent_at(position_ms: u64, wants_play: bool) -> BackendPlaybackSnapshot {
        BackendPlaybackSnapshot {
            is_playing: false,
            wants_play: Some(wants_play),
            ..playing_at(position_ms)
        }
    }

    fn gave_up_at(position_ms: u64, wants_play: bool) -> BackendPlaybackSnapshot {
        BackendPlaybackSnapshot {
            pending_action: Some("reload".into()),
            error: Some("network read failed".into()),
            ..silent_at(position_ms, wants_play)
        }
    }

    #[tokio::test]
    async fn retry_wait_is_not_a_pause_and_the_song_recovers() {
        let (ctrl, backend) = two_track_setup().await;
        backend.set_snapshot(silent_at(100_000, true));
        ctrl.tick_monitor().await;
        assert_eq!(ctrl.get_state().unwrap().status, PlaybackStatus::Playing);

        backend.set_snapshot(gave_up_at(100_000, true));
        ctrl.tick_monitor().await;
        let state = ctrl.get_state().unwrap();
        assert_eq!(state.status, PlaybackStatus::Playing);
        assert_eq!(state.position_ms, 100_000);
        assert_eq!(loads(&backend), 2);
        assert_eq!(backend.parks.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn pause_on_the_player_itself_survives_a_later_failure() {
        let (ctrl, backend) = two_track_setup().await;
        backend.set_snapshot(silent_at(100_000, false));
        ctrl.tick_monitor().await;
        assert_eq!(ctrl.get_state().unwrap().status, PlaybackStatus::Paused);

        backend.set_snapshot(gave_up_at(100_000, false));
        ctrl.tick_monitor().await;
        let state = ctrl.get_state().unwrap();
        assert_eq!(state.status, PlaybackStatus::Paused);
        assert_eq!(state.position_ms, 100_000);
        assert_eq!(loads(&backend), 1);
        // Parked without a stop, which on Android would drop the notification.
        assert_eq!(backend.parks.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn playing_again_from_the_player_ends_the_pause() {
        let (ctrl, backend) = two_track_setup().await;
        ctrl.toggle_play_pause().await.unwrap();
        backend.set_snapshot(BackendPlaybackSnapshot {
            wants_play: Some(true),
            ..playing_at(100_000)
        });
        ctrl.tick_monitor().await;
        backend.set_snapshot(gave_up_at(100_000, true));
        ctrl.tick_monitor().await;
        assert_eq!(ctrl.get_state().unwrap().status, PlaybackStatus::Playing);
        assert_eq!(loads(&backend), 2);
    }

    #[tokio::test]
    async fn restored_session_stays_paused_through_a_failure() {
        let (ctrl, backend) = two_track_setup().await;
        backend.set_snapshot(playing_at(100_000));
        ctrl.tick_monitor().await;
        ctrl.toggle_play_pause().await.unwrap();

        let restarted =
            PlaybackController::new(ctrl.plugin_host.clone(), backend.clone(), ctrl.db.clone());
        restarted.restore_session().unwrap();
        backend.set_snapshot(failed_at(100_000));
        restarted.tick_monitor().await;
        assert_eq!(
            restarted.get_state().unwrap().status,
            PlaybackStatus::Paused
        );
        assert_eq!(loads(&backend), 1);
    }

    #[tokio::test]
    async fn held_playback_is_not_a_stall_a_failure_or_an_ending() {
        let (ctrl, backend) = two_track_setup().await;
        let held = BackendPlaybackSnapshot {
            is_playing: false,
            on_hold: true,
            pending_action: Some("reload".into()),
            ..playing_at(100_000)
        };
        backend.set_snapshot(held.clone());
        ctrl.tick_monitor().await;
        // As if the position had not moved for far longer than the stall limit.
        let generation = ctrl.play_generation.load(Ordering::SeqCst);
        *ctrl.stall_tracker.lock().unwrap() =
            Some((generation, 100_000, Instant::now() - STALL_TIMEOUT * 2));
        backend.set_snapshot(BackendPlaybackSnapshot {
            is_playing: true,
            ..held
        });
        ctrl.tick_monitor().await;

        assert_eq!(current_id(&ctrl), "a");
        assert_eq!(ctrl.get_state().unwrap().status, PlaybackStatus::Playing);
        assert_eq!(loads(&backend), 1);
        assert!(ctrl.stall_tracker.lock().unwrap().is_none());
    }

    #[tokio::test]
    async fn stream_that_keeps_failing_past_30s_is_skipped() {
        for reload_action in [None, Some("reload".to_string())] {
            let (ctrl, backend) = two_track_setup().await;
            for _ in 0..=MAX_STREAM_RECOVERY_ATTEMPTS {
                backend.set_snapshot(BackendPlaybackSnapshot {
                    pending_action: reload_action.clone(),
                    ..failed_at(200_000)
                });
                ctrl.tick_monitor().await;
                // The reload resumes where it was; that alone is not progress.
                backend.set_snapshot(playing_at(201_000));
                ctrl.tick_monitor().await;
                if current_id(&ctrl) != "a" {
                    break;
                }
            }
            assert_eq!(current_id(&ctrl), "b", "{reload_action:?}");
        }
    }

    #[tokio::test]
    async fn real_progress_restores_the_recovery_budget() {
        let (ctrl, backend) = two_track_setup().await;
        backend.set_snapshot(failed_at(200_000));
        ctrl.tick_monitor().await;
        backend.set_snapshot(playing_at(231_000));
        ctrl.tick_monitor().await;
        assert_eq!(ctrl.stream_recovery.lock().unwrap().attempts, 0);
    }

    /// Fails song "a" only after the listener has already picked "b".
    #[derive(Default)]
    struct SupersededLoadBackend {
        started: tokio::sync::Notify,
        release: tokio::sync::Notify,
        loads: std::sync::Mutex<Vec<String>>,
    }

    #[async_trait]
    impl AudioBackend for SupersededLoadBackend {
        async fn load_and_play(&self, track: &Track, _stream: &AudioStream) -> AppResult<()> {
            self.loads.lock().unwrap().push(track.id.clone());
            if track.id == "a" {
                self.started.notify_one();
                self.release.notified().await;
                return Err(AppError::Audio("decoder exploded".into()));
            }
            Ok(())
        }
        async fn pause(&self) -> AppResult<()> {
            Ok(())
        }
        async fn resume(&self) -> AppResult<()> {
            Ok(())
        }
        async fn seek(&self, _position_ms: u64) -> AppResult<()> {
            Ok(())
        }
        async fn set_volume(&self, _volume: f32) -> AppResult<()> {
            Ok(())
        }
        async fn stop(&self) -> AppResult<()> {
            Ok(())
        }
    }

    #[tokio::test]
    async fn superseded_load_error_does_not_skip_or_report() {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        host.register(Arc::new(DummyResolver {
            manifest: dummy_manifest(),
            related: Vec::new(),
        }))
        .unwrap();
        let backend = Arc::new(SupersededLoadBackend::default());
        let ctrl = Arc::new(PlaybackController::new(host, backend.clone(), db));
        let queue: Vec<Track> = ["a", "b", "c"]
            .iter()
            .map(|id| sample_track(id, 300_000))
            .collect();

        let first = tokio::spawn({
            let ctrl = Arc::clone(&ctrl);
            let queue = queue.clone();
            async move { ctrl.play_track(queue[0].clone(), Some(queue), None).await }
        });
        backend.started.notified().await;
        ctrl.play_track(queue[1].clone(), None, None).await.unwrap();
        backend.release.notify_one();

        assert!(first.await.unwrap().is_ok());
        assert_eq!(current_id(&ctrl), "b");
        assert_eq!(*backend.loads.lock().unwrap(), ["a", "b"]);
    }

    #[test]
    fn local_file_url_survives_reserved_characters() {
        let path = std::env::temp_dir().join("Song #1 100%41?.m4a");
        let url = local_file_url(path.to_str().unwrap());
        let parsed = url::Url::parse(&url).unwrap();
        assert_eq!(parsed.to_file_path().unwrap(), path);
    }

    /// Holds a load on request and remembers whether the player was left making sound, and which
    /// sound settings it was given.
    #[derive(Default)]
    struct HeldLoadBackend {
        hold: AtomicBool,
        audible: AtomicBool,
        started: tokio::sync::Notify,
        release: tokio::sync::Notify,
        speed: std::sync::Mutex<Option<f32>>,
        normalization: AtomicBool,
    }

    #[async_trait]
    impl AudioBackend for HeldLoadBackend {
        async fn load_and_play(&self, _track: &Track, _stream: &AudioStream) -> AppResult<()> {
            if self.hold.load(Ordering::SeqCst) {
                self.started.notify_one();
                self.release.notified().await;
            }
            self.audible.store(true, Ordering::SeqCst);
            Ok(())
        }
        async fn pause(&self) -> AppResult<()> {
            Ok(())
        }
        async fn resume(&self) -> AppResult<()> {
            Ok(())
        }
        async fn seek(&self, _position_ms: u64) -> AppResult<()> {
            Ok(())
        }
        async fn set_volume(&self, _volume: f32) -> AppResult<()> {
            Ok(())
        }
        async fn stop(&self) -> AppResult<()> {
            self.audible.store(false, Ordering::SeqCst);
            Ok(())
        }
        async fn set_playback_speed(&self, speed: f32) -> AppResult<()> {
            *self.speed.lock().unwrap() = Some(speed);
            Ok(())
        }
        async fn set_normalization(&self, enabled: bool) -> AppResult<()> {
            self.normalization.store(enabled, Ordering::SeqCst);
            Ok(())
        }
    }

    fn held_setup() -> (Arc<PlaybackController>, Arc<HeldLoadBackend>, Arc<Database>) {
        let db = Arc::new(Database::open_in_memory().unwrap());
        let host = Arc::new(PluginHost::new(Arc::clone(&db)));
        host.register(Arc::new(DummyResolver {
            manifest: dummy_manifest(),
            related: Vec::new(),
        }))
        .unwrap();
        let backend = Arc::new(HeldLoadBackend::default());
        let ctrl = PlaybackController::new(host, backend.clone(), Arc::clone(&db));
        (Arc::new(ctrl), backend, db)
    }

    #[tokio::test]
    async fn stopping_while_a_song_loads_leaves_the_player_silent() {
        for clear in [true, false] {
            let (ctrl, backend, _db) = held_setup();
            ctrl.enqueue_track(songs(&["a"]).remove(0)).unwrap();
            backend.hold.store(true, Ordering::SeqCst);
            let load = tokio::spawn({
                let ctrl = Arc::clone(&ctrl);
                async move { ctrl.play_at_index(0, None).await }
            });
            backend.started.notified().await;
            if clear {
                ctrl.clear_queue().await.unwrap();
            } else {
                ctrl.next_track().await.unwrap();
            }
            backend.release.notify_one();
            load.await.unwrap().unwrap();

            assert!(!backend.audible.load(Ordering::SeqCst), "clear: {clear}");
            assert_eq!(ctrl.get_state().unwrap().status, PlaybackStatus::Idle);
        }
    }

    #[tokio::test]
    async fn saved_speed_and_even_volume_are_applied_at_startup() {
        let (ctrl, backend, db) = held_setup();
        ctrl.apply_persisted_sound_settings().await;
        assert_eq!(*backend.speed.lock().unwrap(), None);
        assert!(!backend.normalization.load(Ordering::SeqCst));

        db.set_setting(SETTING_PLAYBACK_SPEED, "1.5").unwrap();
        db.set_setting(SETTING_NORMALIZATION, "true").unwrap();
        ctrl.apply_persisted_sound_settings().await;
        assert_eq!(*backend.speed.lock().unwrap(), Some(1.5));
        assert!(backend.normalization.load(Ordering::SeqCst));
    }

    #[tokio::test]
    async fn the_end_of_the_queue_is_handled_once() {
        let (ctrl, backend) = two_track_setup().await;
        ctrl.play_at_index(1, None).await.unwrap();
        backend.set_snapshot(BackendPlaybackSnapshot {
            is_playing: false,
            ended: true,
            ..playing_at(300_000)
        });
        for _ in 0..3 {
            ctrl.tick_monitor().await;
        }
        assert_eq!(backend.parks.load(Ordering::SeqCst), 1);
        let state = ctrl.get_state().unwrap();
        assert_eq!(state.status, PlaybackStatus::Idle);
        assert!(state.current_stream.is_none());

        let before = loads(&backend);
        ctrl.toggle_play_pause().await.unwrap();
        assert_eq!(loads(&backend), before + 1, "play loads the song again");
    }

    #[tokio::test]
    async fn looking_for_a_backend_error_leaves_the_notification_press() {
        let (ctrl, backend) = two_track_setup().await;
        backend.set_snapshot(BackendPlaybackSnapshot {
            pending_action: Some("next".into()),
            ..failed_at(1_000)
        });
        assert!(ctrl.backend_snapshot_error().await.is_some());
        let left = backend.snapshot.read().unwrap().pending_action.clone();
        assert_eq!(left.as_deref(), Some("next"));
    }

    #[tokio::test]
    async fn undoing_a_removal_under_shuffle_keeps_the_original_order() {
        // Every place in the queue, undone the way the queue list does it: add, then move back.
        for index in 0..LONG.len() {
            let (ctrl, _db) = playing_queue(&LONG, 0).await;
            let shuffled = ctrl.toggle_shuffle().unwrap();
            let gone = shuffled.queue[index].clone();
            ctrl.remove_from_queue(index).unwrap();
            let last = ctrl.enqueue_track(gone).unwrap().queue.len() - 1;
            if index != last {
                ctrl.reorder_queue(last, index).unwrap();
            }
            assert_eq!(ids(&ctrl.get_state().unwrap()), ids(&shuffled));
            assert_eq!(ids(&ctrl.toggle_shuffle().unwrap()), LONG, "index {index}");
        }
    }
}
