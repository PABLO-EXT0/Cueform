//! Loudness peaks of songs, drawn as the tape's waveform.
//!
//! Peaks are measured from audio the player already has (a local file, or a stream's buffer once it
//! is complete), so nothing is downloaded for them. They live in their own folder in the app data
//! directory, not the cache, and the oldest are dropped past [`MAX_ENTRIES`].

use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use sha2::{Digest, Sha256};

/// Peaks kept per song (the frontend's `WAVE_POINTS`).
pub const PEAK_COUNT: usize = 240;
/// Most songs kept; one file of about 250 bytes each.
pub const MAX_ENTRIES: usize = 3000;
const MAGIC: &[u8] = b"CFPK1";
const EXT: &str = "peaks";
const TMP_EXT: &str = "tmp";

/// Bounded on-disk store, one file per song.
pub struct PeakStore {
    dir: PathBuf,
    max_entries: usize,
}

impl PeakStore {
    /// `dir` is created on first write.
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            max_entries: MAX_ENTRIES,
        }
    }

    fn path(&self, plugin_id: &str, track_id: &str) -> PathBuf {
        let hash = Sha256::digest(format!("{plugin_id}\0{track_id}").as_bytes());
        let name: String = hash.iter().map(|b| format!("{b:02x}")).collect();
        self.dir.join(format!("{name}.{EXT}"))
    }

    /// The song's peaks, if measured. Reading counts as use, so it is pruned later.
    pub fn get(&self, plugin_id: &str, track_id: &str) -> Option<Vec<u8>> {
        let path = self.path(plugin_id, track_id);
        let data = fs::read(&path).ok()?;
        let peaks = data.strip_prefix(MAGIC)?;
        if peaks.len() != PEAK_COUNT {
            return None;
        }
        if let Ok(file) = File::options().write(true).open(&path) {
            let _ = file.set_modified(SystemTime::now());
        }
        Some(peaks.to_vec())
    }

    pub fn put(&self, plugin_id: &str, track_id: &str, peaks: &[u8]) -> std::io::Result<()> {
        fs::create_dir_all(&self.dir)?;
        let path = self.path(plugin_id, track_id);
        let tmp = path.with_extension(TMP_EXT);
        let mut file = File::create(&tmp)?;
        file.write_all(MAGIC)?;
        file.write_all(peaks)?;
        drop(file);
        fs::rename(&tmp, &path)?;
        self.prune();
        Ok(())
    }

    /// Drops the least recently used entries. Only files this store names are ever removed.
    fn prune(&self) {
        let Ok(entries) = fs::read_dir(&self.dir) else {
            return;
        };
        let mut ours: Vec<(SystemTime, PathBuf)> = entries
            .filter_map(Result::ok)
            .map(|e| e.path())
            .filter(|p| is_entry_name(p))
            .filter_map(|p| Some((fs::metadata(&p).ok()?.modified().ok()?, p)))
            .collect();
        if ours.len() <= self.max_entries {
            return;
        }
        ours.sort();
        let extra = ours.len() - self.max_entries;
        for (_, path) in ours.into_iter().take(extra) {
            let _ = fs::remove_file(path);
        }
    }
}

/// `<64 hex digits>.peaks`
fn is_entry_name(path: &Path) -> bool {
    path.extension().is_some_and(|e| e == EXT)
        && path
            .file_stem()
            .and_then(|s| s.to_str())
            .is_some_and(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
}

#[cfg(not(target_os = "android"))]
pub use analyzer::{compute_peaks, PeakAnalyzer};

#[cfg(not(target_os = "android"))]
mod analyzer {
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use tracing::warn;

    use super::{PeakStore, PEAK_COUNT};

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
        let max = rms.iter().copied().fold(0f32, f32::max);
        Some(
            rms.iter()
                // The power spreads out music that is mastered to one level.
                .map(|v| {
                    if max > 0.0 {
                        ((v / max).powf(1.6) * 255.0).round() as u8
                    } else {
                        0
                    }
                })
                .collect(),
        )
    }

    type Notify = Box<dyn Fn(&str, &str) + Send + Sync>;

    /// Measures songs on background threads, one decode at a time.
    pub struct PeakAnalyzer {
        store: Arc<PeakStore>,
        decoding: Mutex<()>,
        notify: Notify,
    }

    impl PeakAnalyzer {
        /// `notify(plugin_id, track_id)` runs after a song's peaks are stored.
        pub fn new(
            store: Arc<PeakStore>,
            notify: impl Fn(&str, &str) + Send + Sync + 'static,
        ) -> Arc<Self> {
            Arc::new(Self {
                store,
                decoding: Mutex::new(()),
                notify: Box::new(notify),
            })
        }

        /// Returns at once. `wait` may block until the audio is all there (`None` gives up);
        /// `decode` then measures it. Songs already measured are skipped.
        pub fn submit<T>(
            self: &Arc<Self>,
            plugin_id: &str,
            track_id: &str,
            wait: impl FnOnce() -> Option<T> + Send + 'static,
            decode: impl FnOnce(T) -> Option<Vec<u8>> + Send + 'static,
        ) {
            let this = Arc::clone(self);
            let (plugin_id, track_id) = (plugin_id.to_string(), track_id.to_string());
            let spawned = std::thread::Builder::new()
                .name("cueform-peaks".into())
                .spawn(move || {
                    if this.store.get(&plugin_id, &track_id).is_some() {
                        return;
                    }
                    let Some(audio) = wait() else {
                        return;
                    };
                    let _one = this.decoding.lock().unwrap_or_else(|e| e.into_inner());
                    if this.store.get(&plugin_id, &track_id).is_some() {
                        return;
                    }
                    let Some(peaks) = decode(audio) else {
                        return;
                    };
                    match this.store.put(&plugin_id, &track_id, &peaks) {
                        Ok(()) => (this.notify)(&plugin_id, &track_id),
                        Err(err) => warn!(error = %err, "failed to store waveform peaks"),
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
    use super::*;

    #[test]
    fn store_round_trips_and_rejects_foreign_content() {
        let dir = tempfile_dir();
        let store = PeakStore::new(dir.clone());
        assert_eq!(store.get("p", "a"), None);
        store.put("p", "a", &[7; PEAK_COUNT]).unwrap();
        assert_eq!(store.get("p", "a"), Some(vec![7; PEAK_COUNT]));
        assert_eq!(store.get("q", "a"), None);
        fs::write(store.path("p", "a"), b"junk").unwrap();
        assert_eq!(store.get("p", "a"), None);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn prune_drops_the_oldest_and_only_its_own_files() {
        let dir = tempfile_dir();
        let store = PeakStore {
            dir: dir.clone(),
            max_entries: 2,
        };
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("keep.peaks"), b"not ours").unwrap();
        fs::write(dir.join("notes.txt"), b"not ours").unwrap();
        for (i, id) in ["a", "b", "c"].into_iter().enumerate() {
            store.put("p", id, &[1; PEAK_COUNT]).unwrap();
            let age = std::time::Duration::from_secs(100 - i as u64);
            File::options()
                .write(true)
                .open(store.path("p", id))
                .unwrap()
                .set_modified(SystemTime::now() - age)
                .unwrap();
        }
        store.prune();
        assert!(!store.path("p", "a").exists());
        assert!(store.path("p", "b").exists() && store.path("p", "c").exists());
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
