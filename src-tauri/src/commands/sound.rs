use std::sync::Arc;

use tauri::{AppHandle, Emitter, State};

use crate::audio::listen::Along;
use crate::audio::score::{Score, ScoreStore};
use crate::error::AppResult;

/// Tells the frontend that a song's waveform and score can be read now.
pub fn tell_measured(app: &AppHandle, plugin_id: &str, track_id: &str) {
    let song = serde_json::json!({ "pluginId": plugin_id, "trackId": track_id });
    let _ = app.emit("waveform-ready", song.clone());
    let _ = app.emit("score-ready", song);
}

/// The drums, beat and loudness of a song, or `None` if it has not been measured.
#[tauri::command]
pub fn get_score(
    scores: State<'_, Arc<ScoreStore>>,
    plugin_id: String,
    track_id: String,
) -> Option<Score> {
    scores.get(&plugin_id, &track_id)
}

/// What the player has heard of the playing song so far, or `None` if there is nothing new.
#[cfg(target_os = "android")]
#[tauri::command]
pub async fn listen_along(app: AppHandle) -> AppResult<Option<Along>> {
    tokio::task::spawn_blocking(move || android::listen(&app))
        .await
        .map_err(|err| crate::error::AppError::Audio(format!("listening failed: {err}")))?
}

/// Always `None`: on desktop songs are measured from their own audio.
#[cfg(not(target_os = "android"))]
#[tauri::command]
pub fn listen_along() -> AppResult<Option<Along>> {
    Ok(None)
}

#[cfg(target_os = "android")]
mod android {
    use std::sync::{Arc, Mutex};
    use std::time::Instant;

    use agmusic_plugin_api::{PlaybackStatus, Track};
    use tauri::{AppHandle, Manager};
    use tauri_plugin_android_audio::AndroidAudioExt;
    use tracing::warn;

    use super::tell_measured;
    use crate::audio::listen::{Along, ListenAlong, ENOUGH};
    use crate::audio::peaks::{scale_peaks, PeakStore, PEAK_COUNT};
    use crate::audio::score::ScoreStore;
    use crate::error::{AppError, AppResult};
    use crate::AppState;

    /// The song that is playing and its length in ms.
    fn playing(app: &AppHandle) -> AppResult<Option<(Track, u32)>> {
        let state = app.state::<AppState>().playback.get_state()?;
        if state.status != PlaybackStatus::Playing {
            return Ok(None);
        }
        Ok(state.current_track.and_then(|track| {
            let duration_ms = match state.duration_ms {
                0 => track.duration_ms,
                known => known,
            };
            let duration_ms = u32::try_from(duration_ms).ok().filter(|d| *d > 0)?;
            Some((track, duration_ms))
        }))
    }

    pub fn listen(app: &AppHandle) -> AppResult<Option<Along>> {
        let Some((track, duration_ms)) = playing(app)? else {
            return Ok(None);
        };
        let scores = app.state::<Arc<ScoreStore>>();
        let ears = app.state::<Mutex<ListenAlong>>();
        let mut ears = ears.lock().unwrap_or_else(|e| e.into_inner());
        if ears.is_finished(&track.plugin_id, &track.id) {
            return Ok(None);
        }
        if scores.get(&track.plugin_id, &track.id).is_some() {
            ears.finish(&track.plugin_id, &track.id);
            return Ok(None);
        }
        let heard = app
            .android_audio()
            .heard_frames(ears.after())
            .map_err(|err| AppError::Audio(err.to_string()))?;
        // The song may have changed while the player answered.
        if !playing(app)?
            .is_some_and(|(now, _)| now.plugin_id == track.plugin_id && now.id == track.id)
        {
            return Ok(None);
        }
        let song = (track.plugin_id.as_str(), track.id.as_str());
        let along = ears.hear(song, duration_ms, &heard, Instant::now());
        if let Some(along) = along.as_ref().filter(|a| a.score.known >= ENOUGH) {
            let peaks = scale_peaks(&ears.slices(PEAK_COUNT));
            let stored = app
                .state::<Arc<PeakStore>>()
                .put(song.0, song.1, &peaks)
                .and_then(|()| scores.put(song.0, song.1, &along.score));
            // Also after a failed write, which would only fail again in a second.
            ears.finish(song.0, song.1);
            match stored {
                Ok(()) => tell_measured(app, song.0, song.1),
                Err(err) => warn!(error = %err, "failed to store what was heard"),
            }
        }
        Ok(along)
    }
}
