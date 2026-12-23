use std::collections::HashMap;

use serde::{Deserialize, Serialize};

/// Payload for loading a stream URL with metadata and optional HTTP headers.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadTrackRequest {
    pub url: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub artwork_url: Option<String>,
    pub mime_type: Option<String>,
    pub headers: Option<HashMap<String, String>>,
}

/// Payload for seeking to a position in milliseconds.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeekRequest {
    pub position_ms: u64,
}

/// Payload for reading the position without consuming the pending action or error.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeekPositionRequest {
    pub peek: bool,
}

/// Payload for setting player output volume (`0.0`..=`1.0`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeRequest {
    pub volume: f32,
}

/// Payload for setting playback speed multiplier (`0.5`..=`2.0`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeedRequest {
    pub speed: f32,
}

/// Payload for toggling loudness normalization.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NormalizationRequest {
    pub enabled: bool,
}

/// Payload for resolving a track URL through embedded `yt-dlp`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtDlpResolveRequest {
    pub url: String,
    pub cookie: Option<String>,
    #[serde(default)]
    pub priority: Option<String>,
}

/// Captured session cookie returned by in-app YouTube Music sign-in.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YouTubeSignInResponse {
    pub cookie: String,
}

/// Resolved direct stream metadata returned by embedded `yt-dlp`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtDlpStreamResponse {
    pub url: String,
    pub mime_type: String,
    pub bitrate: u32,
    pub headers: Option<HashMap<String, String>>,
}

/// Update outcome returned by `updateYtDlp`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YtDlpUpdateResponse {
    pub status: String,
}

/// Native Android download notification state payload.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadNotificationRequest {
    pub active_count: u32,
    pub completed_count: u32,
    pub failed_count: u32,
    pub paused_count: u32,
    pub progress_percent: u32,
    pub current_title: Option<String>,
    pub dismiss: bool,
}

/// Snapshot of the current playback position, duration, playing state, and media actions.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PositionResponse {
    pub position_ms: u64,
    pub duration_ms: u64,
    pub is_playing: bool,
    pub ended: bool,
    /// Another app holds audio focus for a moment (call, navigation prompt).
    #[serde(default)]
    pub on_hold: bool,
    pub playback_state: i32,
    pub pending_action: Option<String>,
    /// Last playback error reported by the Media3 player, if any (`None` when healthy or absent).
    #[serde(default)]
    pub error: Option<String>,
    /// Whether the player is set to play when ready (`playWhenReady`), if reported.
    #[serde(default)]
    pub play_when_ready: Option<bool>,
    /// Name of the audio output device currently in use, if reported.
    #[serde(default)]
    pub output_device: Option<String>,
}

/// Payload for reading what was heard after a sequence number (`0` for everything still kept).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeardFramesRequest {
    pub after: u64,
}

/// How loud the playing song was, frame by frame (10 ms each).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeardFrames {
    /// Goes up when another song starts, not on a seek.
    pub epoch: u64,
    /// The number to ask with next time.
    pub next: u64,
    pub chunks: Vec<HeardChunk>,
}

/// Consecutive frames, starting at frame `first` of the song.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeardChunk {
    pub first: u32,
    /// Base64 of three bytes per frame: low, mid, high (0 is -72 dB or less, 255 is 0 dB).
    pub data: String,
}

/// Request payload specifying where copied local audio files should be stored.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportLocalFolderRequest {
    pub downloads_dir: String,
}

/// Metadata and copied file info for one imported local audio track.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedLocalTrack {
    pub id: String,
    pub title: String,
    pub artists: Vec<String>,
    pub album: Option<String>,
    pub duration_ms: u64,
    pub file_path: String,
    pub mime_type: String,
    pub bitrate: u32,
    pub file_size: u64,
}

/// Result returned by Android's SAF folder picker and audio metadata importer.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportLocalFolderResponse {
    pub folder_name: String,
    pub tracks: Vec<ImportedLocalTrack>,
}

/// Request payload specifying a cached APK file path to install on Android.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallApkRequest {
    pub apk_path: String,
}

/// Outcome returned after prompting permissions or launching Android's package installer.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallApkResponse {
    pub status: String,
}

/// Request payload specifying an external `https://` URL to open in Android's default browser.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenUrlRequest {
    pub url: String,
}

/// Payload for toggling silence skipping during playback.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkipSilenceRequest {
    pub enabled: bool,
}

/// Payload for toggling automatic pause when media volume is muted.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PauseOnMuteRequest {
    pub enabled: bool,
}

/// Payload for toggling automatic playback resume when a Bluetooth audio output connects.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResumeOnBluetoothRequest {
    pub enabled: bool,
}

/// Metadata describing an available Android audio output device.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioOutputDeviceInfo {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub is_default: bool,
    pub is_active: bool,
}

/// Response payload containing available Android audio output devices.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListAudioDevicesResponse {
    pub devices: Vec<AudioOutputDeviceInfo>,
}

/// Payload for selecting a preferred Android audio output device (`None` for system default).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SetAudioDeviceRequest {
    pub device_id: Option<String>,
}

/// Payload naming an Android package for `isPackageInstalled` / `openApp`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageNameRequest {
    pub package_name: String,
}

/// Response from `isPackageInstalled`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageInstalledResponse {
    pub installed: bool,
}

/// Response from `openApp`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppOpenedResponse {
    pub opened: bool,
}
