//! Hears a song along with the phone's player, which plays streams this app never decodes itself.

use std::time::{Duration, Instant};

use base64::Engine;
use serde::Serialize;
use tauri_plugin_android_audio::HeardFrames;

use super::score::{score, Frames, Score};

/// Share of a song that has to be heard before its score is kept.
pub const ENOUGH: f32 = 0.92;
/// After this long without a question other songs may have played in between.
const RECENT: Duration = Duration::from_secs(4);

/// What was heard of the playing song so far.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Along {
    pub plugin_id: String,
    pub track_id: String,
    pub score: Score,
}

struct Song {
    plugin_id: String,
    track_id: String,
    duration_ms: u32,
    frames: Frames,
    /// The player's epoch that is this song, once that is certain.
    epoch: Option<u64>,
}

/// An epoch that may belong to another song than the one that is now playing.
struct Doubt {
    epoch: u64,
    /// Where the player had got to. `None` if it certainly was another song.
    next: Option<u64>,
}

/// Credits what the player heard to the right song. The player only counts epochs, which go up
/// with the first sound of a song and so some time after the song has changed here.
#[derive(Default)]
pub struct ListenAlong {
    song: Option<Song>,
    /// The number to ask the player with next time.
    after: u64,
    last_epoch: Option<u64>,
    last_asked: Option<Instant>,
    doubt: Option<Doubt>,
    /// The song whose score is stored, so there is nothing left to hear.
    finished: Option<(String, String)>,
}

impl ListenAlong {
    pub fn after(&self) -> u64 {
        self.after
    }

    pub fn is_finished(&self, plugin_id: &str, track_id: &str) -> bool {
        self.finished
            .as_ref()
            .is_some_and(|(p, t)| p == plugin_id && t == track_id)
    }

    /// Stops listening to this song.
    pub fn finish(&mut self, plugin_id: &str, track_id: &str) {
        self.finished = Some((plugin_id.to_string(), track_id.to_string()));
        self.song = None;
    }

    /// Takes in what the player answered while this song was playing. Returns the score so far
    /// if there was anything new in it.
    pub fn hear(
        &mut self,
        (plugin_id, track_id): (&str, &str),
        duration_ms: u32,
        heard: &HeardFrames,
        now: Instant,
    ) -> Option<Along> {
        let recent = self
            .last_asked
            .replace(now)
            .is_some_and(|t| now.duration_since(t) < RECENT);
        let last_epoch = self.last_epoch.replace(heard.epoch);

        let same = |s: &&mut Song| s.plugin_id == plugin_id && s.track_id == track_id;
        if self.song.as_mut().filter(same).is_none() {
            self.doubt = last_epoch
                .filter(|_| recent)
                .map(|epoch| Doubt { epoch, next: None });
            self.song = Some(Song {
                plugin_id: plugin_id.to_string(),
                track_id: track_id.to_string(),
                duration_ms,
                frames: Frames::with_duration_ms(duration_ms),
                epoch: None,
            });
        }
        let song = self.song.as_mut()?;
        song.duration_ms = duration_ms;

        let ours = match (song.epoch, &self.doubt) {
            (Some(epoch), _) if epoch == heard.epoch => true,
            // The same song opened again.
            (Some(_), _) if recent => true,
            // While this song plays, only its own sound can go on.
            (_, Some(d)) if d.epoch == heard.epoch => d.next.is_some_and(|n| heard.next > n),
            (_, Some(_)) => recent,
            (_, None) => false,
        };
        if !ours || heard.epoch == 0 {
            if self.doubt.as_ref().map(|d| d.epoch) != Some(heard.epoch) {
                self.doubt = Some(Doubt {
                    epoch: heard.epoch,
                    next: Some(heard.next),
                });
            }
            song.epoch = None;
            // `after` stays, so the next answer has these frames again.
            return None;
        }
        self.doubt = None;
        song.epoch = Some(heard.epoch);
        self.after = heard.next;

        let mut anything = false;
        for chunk in &heard.chunks {
            let Ok(data) = base64::engine::general_purpose::STANDARD.decode(&chunk.data) else {
                continue;
            };
            let levels: Vec<[u8; 3]> = data.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect();
            anything |= !levels.is_empty();
            song.frames.put(chunk.first as usize, &levels);
        }
        anything.then(|| Along {
            plugin_id: song.plugin_id.clone(),
            track_id: song.track_id.clone(),
            score: score(&song.frames, song.duration_ms),
        })
    }

    /// Loudness of what was heard in `count` slices of the song, as RMS.
    pub fn slices(&self, count: usize) -> Vec<f32> {
        self.song
            .as_ref()
            .map(|s| s.frames.slices(count, s.duration_ms))
            .unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use tauri_plugin_android_audio::HeardChunk;

    use super::*;

    const X: (&str, &str) = ("p", "x");
    const Y: (&str, &str) = ("p", "y");

    struct Player {
        ears: ListenAlong,
        now: Instant,
    }

    impl Player {
        fn new() -> Self {
            Self {
                ears: ListenAlong::default(),
                now: Instant::now(),
            }
        }

        /// One question `secs` after the last, answered with `chunks` of (first frame, count).
        fn ask(
            &mut self,
            song: (&str, &str),
            secs: u64,
            epoch: u64,
            next: u64,
            chunks: &[(u32, usize)],
        ) -> Option<f32> {
            self.now += Duration::from_secs(secs);
            let chunks = chunks
                .iter()
                .map(|(first, count)| HeardChunk {
                    first: *first,
                    data: base64::engine::general_purpose::STANDARD.encode(vec![200u8; count * 3]),
                })
                .collect();
            let heard = HeardFrames {
                epoch,
                next,
                chunks,
            };
            self.ears.hear(song, 10_000, &heard, self.now).map(|along| {
                assert_eq!((along.plugin_id.as_str(), along.track_id.as_str()), song);
                along.score.known
            })
        }

        /// A player that has been asked about X since before it started to sound.
        fn on_x() -> Self {
            let mut p = Self::new();
            assert_eq!(p.ask(X, 1, 0, 0, &[]), None);
            assert_eq!(p.ask(X, 1, 1, 100, &[(0, 100)]), Some(0.1));
            p
        }
    }

    #[test]
    fn a_song_adds_up_and_nothing_new_is_nothing() {
        let mut p = Player::on_x();
        assert_eq!(p.ears.after(), 100);
        assert_eq!(p.ask(X, 1, 1, 100, &[]), None);
        // On, back, and over what was heard before.
        assert_eq!(p.ask(X, 1, 1, 350, &[(100, 100), (50, 150)]), Some(0.2));
        // Opened again, for instance on repeat.
        assert_eq!(p.ask(X, 1, 2, 450, &[(900, 100)]), Some(0.3));
        assert_eq!(p.ears.after(), 450);
        assert_eq!(p.ears.slices(10).len(), 10);
    }

    #[test]
    fn the_end_of_the_last_song_is_not_the_start_of_the_next() {
        let mut p = Player::on_x();
        assert_eq!(p.ask(Y, 1, 1, 180, &[(100, 80)]), None);
        assert_eq!(p.ask(Y, 1, 1, 200, &[(100, 100)]), None);
        assert_eq!(p.ask(Y, 1, 2, 250, &[(0, 50)]), Some(0.05));
        // Back to the first song: it starts afresh.
        assert_eq!(p.ask(X, 1, 3, 300, &[(0, 50)]), Some(0.05));
    }

    #[test]
    fn an_unknown_epoch_is_believed_once_it_goes_on() {
        // First question ever, in the middle of a song.
        let mut p = Player::new();
        assert_eq!(p.ask(X, 1, 4, 500, &[(0, 500)]), None);
        assert_eq!(p.ears.after(), 0);
        assert_eq!(p.ask(X, 1, 4, 500, &[(0, 500)]), None);
        assert_eq!(p.ask(X, 1, 4, 600, &[(0, 600)]), Some(0.6));
    }

    #[test]
    fn after_a_silence_even_the_same_song_is_doubted() {
        for song in [X, Y] {
            let mut p = Player::on_x();
            // Epoch 5 is some song from the meantime; this one is about to sound.
            assert_eq!(p.ask(song, 60, 5, 900, &[(0, 300)]), None);
            assert_eq!(p.ask(song, 1, 5, 900, &[(0, 300)]), None);
            let known = if song == X { 0.15 } else { 0.05 };
            assert_eq!(p.ask(song, 1, 6, 950, &[(200, 50)]), Some(known));
        }
        // The same epoch is still the same song.
        let mut p = Player::on_x();
        assert_eq!(p.ask(X, 60, 1, 200, &[(100, 100)]), Some(0.2));
    }

    #[test]
    fn a_finished_song_is_let_go() {
        let mut p = Player::on_x();
        p.ears.finish("p", "x");
        assert!(p.ears.is_finished("p", "x") && !p.ears.is_finished("p", "y"));
        assert_eq!(p.ask(Y, 1, 1, 150, &[(100, 50)]), None);
        assert_eq!(p.ask(Y, 1, 2, 200, &[(0, 50)]), Some(0.05));
    }
}
