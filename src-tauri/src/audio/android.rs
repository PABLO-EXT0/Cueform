use agmusic_plugin_api::{AudioStream, Track};
use async_trait::async_trait;
use tauri::AppHandle;
use tauri_plugin_android_audio::{AndroidAudioExt, LoadTrackRequest, PositionResponse};

use crate::audio::controller::BackendPlaybackSnapshot;
use crate::audio::{AudioBackend, AudioOutputDevice, AudioOutputDiagnostics};
use crate::error::{AppError, AppResult};

/// Android [`AudioBackend`] backed by `tauri-plugin-android-audio` (Media3/ExoPlayer).
pub struct AndroidAudioBackend {
    app_handle: AppHandle,
    /// Last output device name reported by `getPosition`, used for diagnostics.
    last_output_device: std::sync::Mutex<Option<String>>,
}

impl AndroidAudioBackend {
    /// Creates a new [`AndroidAudioBackend`] bound to `app_handle`.
    pub fn new(app_handle: AppHandle) -> Self {
        Self {
            app_handle,
            last_output_device: std::sync::Mutex::new(None),
        }
    }

    fn cache_output_device(&self, device: String) {
        if let Ok(mut guard) = self.last_output_device.lock() {
            *guard = Some(device);
        }
    }

    fn cached_output_device(&self) -> Option<String> {
        self.last_output_device
            .lock()
            .ok()
            .and_then(|guard| guard.as_ref().cloned())
    }

    fn to_snapshot(
        &self,
        position: AppResult<PositionResponse>,
    ) -> Option<BackendPlaybackSnapshot> {
        match position {
            Ok(p) => {
                if let Some(device) = p.output_device.clone() {
                    self.cache_output_device(device);
                }
                Some(BackendPlaybackSnapshot {
                    position_ms: p.position_ms,
                    duration_ms: p.duration_ms,
                    is_playing: p.is_playing,
                    ended: p.ended,
                    on_hold: p.on_hold,
                    wants_play: p.play_when_ready,
                    pending_action: p.pending_action,
                    error: p.error,
                })
            }
            Err(err) => {
                tracing::warn!("android position read failed: {err}");
                None
            }
        }
    }

    async fn run_blocking<T, F>(&self, op: F) -> AppResult<T>
    where
        T: Send + 'static,
        F: FnOnce(&AppHandle) -> tauri_plugin_android_audio::Result<T> + Send + 'static,
    {
        let app = self.app_handle.clone();
        tokio::task::spawn_blocking(move || op(&app))
            .await
            .map_err(|err| AppError::Audio(format!("android audio task failed: {err}")))?
            .map_err(|err| AppError::Audio(err.to_string()))
    }
}

#[async_trait]
impl AudioBackend for AndroidAudioBackend {
    async fn load_and_play(&self, track: &Track, stream: &AudioStream) -> AppResult<()> {
        let req = LoadTrackRequest {
            url: stream.url.clone(),
            title: track.title.clone(),
            artist: track.artists.join(", "),
            album: track.album.clone(),
            artwork_url: track.artwork_url.clone(),
            mime_type: Some(stream.mime_type.clone()),
            headers: stream.headers.clone(),
        };
        self.run_blocking(move |app| app.android_audio().load_and_play(req))
            .await
    }

    async fn pause(&self) -> AppResult<()> {
        self.run_blocking(|app| app.android_audio().pause()).await
    }

    async fn resume(&self) -> AppResult<()> {
        self.run_blocking(|app| app.android_audio().resume()).await
    }

    async fn seek(&self, position_ms: u64) -> AppResult<()> {
        self.run_blocking(move |app| app.android_audio().seek(position_ms))
            .await
    }

    async fn set_volume(&self, volume: f32) -> AppResult<()> {
        self.run_blocking(move |app| app.android_audio().set_volume(volume))
            .await
    }

    async fn stop(&self) -> AppResult<()> {
        self.run_blocking(|app| app.android_audio().stop()).await
    }

    /// `stop` would drop the media item and with it the notification; pausing keeps both and
    /// still cancels the player's own retries.
    async fn park(&self) -> AppResult<()> {
        self.pause().await
    }

    async fn get_snapshot(&self) -> Option<BackendPlaybackSnapshot> {
        let position = self
            .run_blocking(|app| app.android_audio().get_position())
            .await;
        self.to_snapshot(position)
    }

    async fn peek_snapshot(&self) -> Option<BackendPlaybackSnapshot> {
        let position = self
            .run_blocking(|app| app.android_audio().peek_position())
            .await;
        self.to_snapshot(position)
    }

    async fn peek_snapshot(&self) -> Option<BackendPlaybackSnapshot> {
        let p = self
            .run_blocking(|app| app.android_audio().peek_position())
            .await
            .ok()?;
        Some(BackendPlaybackSnapshot {
            position_ms: p.position_ms,
            duration_ms: p.duration_ms,
            is_playing: p.is_playing,
            ended: p.ended,
            on_hold: p.on_hold,
            wants_play: p.play_when_ready,
            pending_action: p.pending_action,
            error: p.error,
        })
    }

    async fn set_playback_speed(&self, speed: f32) -> AppResult<()> {
        self.run_blocking(move |app| app.android_audio().set_playback_speed(speed))
            .await
    }

    async fn set_normalization(&self, enabled: bool) -> AppResult<()> {
        self.run_blocking(move |app| app.android_audio().set_normalization(enabled))
            .await
    }

    async fn set_skip_silence(&self, enabled: bool) -> AppResult<()> {
        self.run_blocking(move |app| app.android_audio().set_skip_silence(enabled))
            .await
    }

    async fn list_output_devices(&self) -> AppResult<Vec<AudioOutputDevice>> {
        let resp = self
            .run_blocking(|app| app.android_audio().list_audio_devices())
            .await?;
        Ok(resp
            .devices
            .into_iter()
            .map(|d| AudioOutputDevice {
                id: d.id,
                name: d.name,
                kind: d.kind,
                is_default: d.is_default,
                is_active: d.is_active,
            })
            .collect())
    }

    async fn set_output_device(&self, device_id: Option<String>) -> AppResult<()> {
        self.run_blocking(move |app| app.android_audio().set_audio_device(device_id))
            .await
    }

    /// Android has no output thread/stream to recreate: ExoPlayer lives in `PlaybackService`.
    /// This only stops the player and clears its queue (the plugin `stop` command), which drops a
    /// half-loaded item so the next `load_and_play` starts clean.
    async fn reset_output(&self) -> AppResult<()> {
        self.run_blocking(|app| app.android_audio().stop()).await
    }

    async fn output_diagnostics(&self) -> AudioOutputDiagnostics {
        let started = std::time::Instant::now();
        // Peek: `get_snapshot` would consume a next/prev press that nobody here acts on.
        let probe = self
            .run_blocking(|app| app.android_audio().peek_position())
            .await;
        let responsive = probe.is_ok();
        if let Some(device) = probe.ok().and_then(|p| p.output_device) {
            self.cache_output_device(device);
        }
        let response_ms = started.elapsed().as_millis() as u64;

        // Prefer the device Media3 last reported; otherwise ask the plugin for the active entry.
        let mut device_name = self.cached_output_device();
        if device_name.is_none() {
            device_name = self
                .list_output_devices()
                .await
                .ok()
                .and_then(|devices| devices.into_iter().find(|d| d.is_active))
                .map(|d| d.name);
        }
        let note = if device_name.is_none() {
            Some("Media3 routes output".to_string())
        } else {
            None
        };

        AudioOutputDiagnostics {
            backend: "android (Media3/ExoPlayer)".into(),
            device_name,
            engine_responsive: Some(responsive),
            engine_response_ms: Some(response_ms),
            engine_generation: 1,
            note,
            ..Default::default()
        }
    }

    async fn set_pause_on_mute(&self, enabled: bool) -> AppResult<()> {
        self.run_blocking(move |app| app.android_audio().set_pause_on_mute(enabled))
            .await
    }

    async fn set_resume_on_bluetooth(&self, enabled: bool) -> AppResult<()> {
        self.run_blocking(move |app| app.android_audio().set_resume_on_bluetooth(enabled))
            .await
    }
}
