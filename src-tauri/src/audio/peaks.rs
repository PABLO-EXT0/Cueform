//! Loudness peaks of songs, drawn as the tape's waveform.
//!
//! Peaks are measured from audio the player already has (a local file, or a stream's buffer once it
//! is complete), so nothing is downloaded for them. They live in their own folder in the app data
//! directory, not the cache, and the oldest are dropped past [`MAX_ENTRIES`].

use std::path::PathBuf;

use super::song_files::SongFiles;

/// Peaks kept per song (the frontend's `WAVE_POINTS`).
pub const PEAK_COUNT: usize = 240;
/// Most songs kept; one file of about 250 bytes each.
pub const MAX_ENTRIES: usize = 3000;
const MAGIC: &[u8] = b"CFPK1";

/// Bounded on-disk store, one file per song.
pub struct PeakStore(SongFiles);

impl PeakStore {
    /// `dir` is created on first write.
    pub fn new(dir: PathBuf) -> Self {
        Self(SongFiles {
            dir,
            ext: "peaks",
            magic: MAGIC,
            max_entries: MAX_ENTRIES,
        })
    }

    /// The song's peaks, if measured. Reading counts as use, so it is pruned later.
    pub fn get(&self, plugin_id: &str, track_id: &str) -> Option<Vec<u8>> {
        let peaks = self.0.get(plugin_id, track_id)?;
        (peaks.len() == PEAK_COUNT).then_some(peaks)
    }

    pub fn put(&self, plugin_id: &str, track_id: &str, peaks: &[u8]) -> std::io::Result<()> {
        self.0.put(plugin_id, track_id, peaks)
    }
}

/// Loudness (RMS) as peaks, scaled so the loudest is 255.
pub fn scale_peaks(rms: &[f32]) -> Vec<u8> {
    let max = rms.iter().copied().fold(0f32, f32::max);
    rms.iter()
        // The power spreads out music that is mastered to one level.
        .map(|v| {
            if max > 0.0 {
                ((v / max).powf(1.6) * 255.0).round() as u8
            } else {
                0
            }
        })
        .collect()
}

#[cfg(not(target_os = "android"))]
pub use analyzer::{compute_peaks, Measured, PeakAnalyzer};

#[cfg(not(target_os = "android"))]
mod analyzer {
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use tracing::warn;

    use super::{scale_peaks, PeakStore, PEAK_COUNT};
    use crate::audio::score::{Score, ScoreStore};

    /// Samples in the finest block, and the most blocks held before neighbours are merged.
    const BLOCK: usize = 2048;
    const MAX_BLOCKS: usize = 8192;
    /// The worker naps this often (in blocks) so it never takes a core away from playback.
    const NAP_EVERY: usize = 64;
    const NAP: Duration = Duration::from_millis(2);

    /// Loudness (RMS) of `samples` in [`PEAK_COUNT`] equal slices, scaled so the loudest is 255.
    /// Memory stays bounded however long the song is. `None` when there are no samples.
    pub fn compute_peaks(samples: impl Iterator<Item = f32>) -> Option<Vec<u8>> {
        // Mean square of each block.
        let mut blocks: Vec<f32> = Vec::new();
        let mut size = BLOCK;
        let (mut sum, mut n, mut seen) = (0f64, 0usize, 0usize);
        for s in samples {
            let s = if s.is_finite() { f64::from(s) } else { 0.0 };
            sum += s * s;
            n += 1;
            if n == size {
                blocks.push((sum / n as f64) as f32);
                (sum, n) = (0.0, 0);
                seen += 1;
                if seen % NAP_EVERY == 0 {
                    std::thread::sleep(NAP);
                }
                if blocks.len() == MAX_BLOCKS {
                    blocks = blocks.chunks(2).map(|c| (c[0] + c[1]) / 2.0).collect();
                    size *= 2;
                }
            }
        }
        if n > 0 {
            blocks.push((sum / n as f64) as f32);
        }
        if blocks.is_empty() {
            return None;
        }

        let len = blocks.len();
        let rms: Vec<f32> = (0..PEAK_COUNT)
            .map(|i| {
                let from = i * len / PEAK_COUNT;
                let to = ((i + 1) * len / PEAK_COUNT).max(from + 1);
                (blocks[from..to].iter().sum::<f32>() / (to - from) as f32).sqrt()
            })
            .collect();
        Some(scale_peaks(&rms))
    }

    /// What one decode of a song tells about it.
    pub struct Measured {
        pub peaks: Vec<u8>,
        pub score: Score,
    }

    type Notify = Box<dyn Fn(&str, &str) + Send + Sync>;

    /// Measures songs on background threads, one decode at a time.
    pub struct PeakAnalyzer {
        peaks: Arc<PeakStore>,
        scores: Arc<ScoreStore>,
        decoding: Mutex<()>,
        notify: Notify,
    }

    impl PeakAnalyzer {
        /// `notify(plugin_id, track_id)` runs after a song's peaks and score are stored.
        pub fn new(
            peaks: Arc<PeakStore>,
            scores: Arc<ScoreStore>,
            notify: impl Fn(&str, &str) + Send + Sync + 'static,
        ) -> Arc<Self> {
            Arc::new(Self {
                peaks,
                scores,
                decoding: Mutex::new(()),
                notify: Box::new(notify),
            })
        }

        fn is_measured(&self, plugin_id: &str, track_id: &str) -> bool {
            self.peaks.get(plugin_id, track_id).is_some()
                && self.scores.get(plugin_id, track_id).is_some()
        }

        /// Returns at once. `wait` may block until the audio is all there (`None` gives up);
        /// `decode` then measures it. Songs already measured are skipped.
        pub fn submit<T>(
            self: &Arc<Self>,
            plugin_id: &str,
            track_id: &str,
            wait: impl FnOnce() -> Option<T> + Send + 'static,
            decode: impl FnOnce(T) -> Option<Measured> + Send + 'static,
        ) {
            let this = Arc::clone(self);
            let (plugin_id, track_id) = (plugin_id.to_string(), track_id.to_string());
            let spawned = std::thread::Builder::new()
                .name("cueform-peaks".into())
                .spawn(move || {
                    if this.is_measured(&plugin_id, &track_id) {
                        return;
                    }
                    let Some(audio) = wait() else {
                        return;
                    };
                    let _one = this.decoding.lock().unwrap_or_else(|e| e.into_inner());
                    if this.is_measured(&plugin_id, &track_id) {
                        return;
                    }
                    let Some(Measured { peaks, score }) = decode(audio) else {
                        return;
                    };
                    let stored = this
                        .peaks
                        .put(&plugin_id, &track_id, &peaks)
                        .and_then(|()| this.scores.put(&plugin_id, &track_id, &score));
                    match stored {
                        Ok(()) => (this.notify)(&plugin_id, &track_id),
                        Err(err) => warn!(error = %err, "failed to store what was measured"),
                    }
                });
            if let Err(err) = spawned {
                warn!(error = %err, "failed to start waveform thread");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::fs::{self, File};
    use std::time::SystemTime;

    use super::*;

    #[test]
    fn store_round_trips_and_rejects_foreign_content() {
        let dir = tempfile_dir();
        let store = PeakStore::new(dir.clone());
        assert_eq!(store.get("p", "a"), None);
        store.put("p", "a", &[7; PEAK_COUNT]).unwrap();
        assert_eq!(store.get("p", "a"), Some(vec![7; PEAK_COUNT]));
        assert_eq!(store.get("q", "a"), None);
        fs::write(store.0.path("p", "a"), b"junk").unwrap();
        assert_eq!(store.get("p", "a"), None);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn prune_drops_the_oldest_and_only_its_own_files() {
        let dir = tempfile_dir();
        let mut store = PeakStore::new(dir.clone());
        store.0.max_entries = 2;
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("keep.peaks"), b"not ours").unwrap();
        fs::write(dir.join("notes.txt"), b"not ours").unwrap();
        for (i, id) in ["a", "b", "c"].into_iter().enumerate() {
            store.put("p", id, &[1; PEAK_COUNT]).unwrap();
            let age = std::time::Duration::from_secs(100 - i as u64);
            File::options()
                .write(true)
                .open(store.0.path("p", id))
                .unwrap()
                .set_modified(SystemTime::now() - age)
                .unwrap();
        }
        store.0.prune();
        assert!(!store.0.path("p", "a").exists());
        assert!(store.0.path("p", "b").exists() && store.0.path("p", "c").exists());
        assert!(dir.join("keep.peaks").exists() && dir.join("notes.txt").exists());
        let _ = fs::remove_dir_all(dir);
    }

    #[cfg(not(target_os = "android"))]
    #[test]
    fn peaks_follow_the_loudness() {
        // A quiet first half and a loud second half, long enough to force block merging.
        let half = 10_000_000;
        let samples = (0..half * 2).map(|i| {
            let level = if i < half { 0.25 } else { 1.0 };
            if i % 2 == 0 {
                level
            } else {
                -level
            }
        });
        let peaks = compute_peaks(samples).unwrap();
        assert_eq!(peaks.len(), PEAK_COUNT);
        assert_eq!(peaks[239], 255);
        assert!(peaks[0] < 40, "{}", peaks[0]);
        assert_eq!(compute_peaks(std::iter::empty()), None);
        assert_eq!(
            compute_peaks([0.5].into_iter()).unwrap(),
            vec![255; PEAK_COUNT]
        );
        assert_eq!(
            compute_peaks([0.0; 10].into_iter()).unwrap(),
            vec![0; PEAK_COUNT]
        );
    }

    fn tempfile_dir() -> PathBuf {
        std::env::temp_dir().join(format!("cueform-peaks-test-{}", uuid::Uuid::new_v4()))
    }
}
