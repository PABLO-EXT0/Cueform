use serde::de::DeserializeOwned;
use tauri::{plugin::PluginApi, AppHandle, Runtime};

use crate::{
    AppOpenedResponse, DownloadNotificationRequest, Error, HeardFrames, ImportLocalFolderResponse,
    InstallApkResponse, PackageInstalledResponse,
    ListAudioDevicesResponse, LoadTrackRequest, PositionResponse, Result, YouTubeSignInResponse,
    YtDlpStreamResponse, YtDlpUpdateResponse,
};

/// Initializes the no-op desktop stub for non-Android targets.
pub fn init<R: Runtime, C: DeserializeOwned>(
    app: &AppHandle<R>,
    _api: PluginApi<R, C>,
) -> Result<AndroidAudio<R>> {
    Ok(AndroidAudio(app.clone()))
}

/// No-op desktop stub matching the [`crate::AndroidAudio`] API surface.
pub struct AndroidAudio<R: Runtime>(#[allow(dead_code)] AppHandle<R>);

impl<R: Runtime> AndroidAudio<R> {
    /// Always reports not installed on non-Android targets.
    pub fn is_package_installed(&self, _package_name: String) -> Result<PackageInstalledResponse> {
        Ok(PackageInstalledResponse { installed: false })
    }

    /// Always reports not opened on non-Android targets.
    pub fn open_app(&self, _package_name: String) -> Result<AppOpenedResponse> {
        Ok(AppOpenedResponse { opened: false })
    }

    /// No-op on non-Android targets.
    pub fn load_and_play(&self, _payload: LoadTrackRequest) -> Result<()> {
        Ok(())
    }

    /// No-op on non-Android targets.
    pub fn pause(&self) -> Result<()> {
        Ok(())
    }

    /// No-op on non-Android targets.
    pub fn resume(&self) -> Result<()> {
        Ok(())
    }

    /// No-op on non-Android targets.
    pub fn seek(&self, _position_ms: u64) -> Result<()> {
        Ok(())
    }

    /// No-op on non-Android targets.
    pub fn set_volume(&self, _volume: f32) -> Result<()> {
        Ok(())
    }

    /// No-op on non-Android targets.
    pub fn set_playback_speed(&self, _speed: f32) -> Result<()> {
        Ok(())
    }

    /// No-op on non-Android targets.
    pub fn set_normalization(&self, _enabled: bool) -> Result<()> {
        Ok(())
    }

    /// No-op on non-Android targets.
    pub fn set_skip_silence(&self, _enabled: bool) -> Result<()> {
        Ok(())
    }

    /// No-op on non-Android targets.
    pub fn set_pause_on_mute(&self, _enabled: bool) -> Result<()> {
        Ok(())
    }

    /// No-op on non-Android targets.
    pub fn set_resume_on_bluetooth(&self, _enabled: bool) -> Result<()> {
        Ok(())
    }

    /// Returns an empty device list on non-Android targets.
    pub fn list_audio_devices(&self) -> Result<ListAudioDevicesResponse> {
        Ok(ListAudioDevicesResponse {
            devices: Vec::new(),
        })
    }

    /// No-op on non-Android targets.
    pub fn set_audio_device(&self, _device_id: Option<String>) -> Result<()> {
        Ok(())
    }

    /// Returns [`Error::Unsupported`] on non-Android targets.
    pub fn open_equalizer(&self) -> Result<()> {
        Err(Error::Unsupported)
    }

    /// Returns [`Error::Unsupported`] on non-Android targets.
    pub fn open_battery_optimization_settings(&self) -> Result<()> {
        Err(Error::Unsupported)
    }

    /// Returns [`Error::Unsupported`] on non-Android targets.
    pub fn open_external_url(&self, _url: String) -> Result<()> {
        Err(Error::Unsupported)
    }

    /// No-op on non-Android targets.
    pub fn stop(&self) -> Result<()> {
        Ok(())
    }

    /// Returns zeroed playback position state on non-Android targets.
    pub fn get_position(&self) -> Result<PositionResponse> {
        Ok(PositionResponse {
            position_ms: 0,
            duration_ms: 0,
            is_playing: false,
            ended: false,
            on_hold: false,
            playback_state: 1,
            pending_action: None,
            error: None,
            play_when_ready: None,
            output_device: None,
        })
    }

    /// Returns no frames on non-Android targets.
    pub fn heard_frames(&self, _after: u64) -> Result<HeardFrames> {
        Ok(HeardFrames::default())
    }

    /// Returns [`Error::Unsupported`] on non-Android targets.
    pub fn resolve_via_ytdlp(
        &self,
        _url: String,
        _cookie: Option<String>,
        _priority: Option<String>,
    ) -> Result<YtDlpStreamResponse> {
        Err(Error::Unsupported)
    }

    /// Returns [`Error::Unsupported`] on non-Android targets.
    pub fn sign_in_ytmusic(&self) -> Result<YouTubeSignInResponse> {
        Err(Error::Unsupported)
    }

    /// No-op on non-Android targets.
    pub fn clear_ytmusic_cookies(&self) -> Result<()> {
        Ok(())
    }

    /// Returns [`Error::Unsupported`] on non-Android targets.
    pub fn update_ytdlp(&self) -> Result<YtDlpUpdateResponse> {
        Err(Error::Unsupported)
    }

    /// No-op on non-Android targets.
    pub fn update_download_notification(
        &self,
        _payload: DownloadNotificationRequest,
    ) -> Result<()> {
        Ok(())
    }

    /// Returns [`Error::Unsupported`] on non-Android targets.
    pub fn import_local_folder(&self, _downloads_dir: String) -> Result<ImportLocalFolderResponse> {
        Err(Error::Unsupported)
    }

    /// Returns [`Error::Unsupported`] on non-Android targets.
    pub fn install_apk(&self, _apk_path: String) -> Result<InstallApkResponse> {
        Err(Error::Unsupported)
    }
}
