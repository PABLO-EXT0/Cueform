//! What is heard in a song: its drums, its beat and how loud it is, drawn as the land you travel.
//!
//! Works on three bands of loudness in frames of 10 ms, which may arrive in any order and with
//! gaps: on desktop from one decode of the whole song, on Android from what the player has played.

use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde::Serialize;
use sha2::{Digest, Sha256};

/// Length of one frame.
pub const FRAME_MS: u32 = 10;
/// Three hours; anything later is not kept.
const MAX_FRAMES: usize = 3 * 60 * 60 * 100;
/// Loudness that counts as silence.
const FLOOR_DB: f32 = -72.0;
/// Frames in one value of [`Score::loud`] and [`Score::tune`].
const CELL: usize = 10;

const LOW: usize = 0;
const MID: usize = 1;
const HIGH: usize = 2;

/// An RMS of 0..1 as the byte used in [`Frames`].
fn level_byte(rms: f32) -> u8 {
    let db = 20.0 * rms.max(1e-9).log10();
    ((1.0 - db / FLOOR_DB) * 255.0).clamp(0.0, 255.0).round() as u8
}

/// The RMS each byte stands for.
fn level_table() -> [f32; 256] {
    std::array::from_fn(|v| match v {
        0 => 0.0,
        v => 10f32.powf((1.0 - v as f32 / 255.0) * FLOOR_DB / 20.0),
    })
}

/// Loudness of a song in three bands, every 10 ms: low (below about 120 Hz), mid (300 to 3,400 Hz)
/// and high (above about 2 kHz). 0 is silence, 255 is 0 dB, linear in dB between.
#[derive(Debug, Clone, Default)]
pub struct Frames {
    levels: Vec<[u8; 3]>,
    known: Vec<bool>,
}

impl Frames {
    pub fn with_duration_ms(duration_ms: u32) -> Self {
        let mut frames = Self::default();
        frames.grow((duration_ms.div_ceil(FRAME_MS)) as usize);
        frames
    }

    fn grow(&mut self, len: usize) {
        let len = len.min(MAX_FRAMES);
        if len > self.levels.len() {
            self.levels.resize(len, [0; 3]);
            self.known.resize(len, false);
        }
    }

    pub fn put(&mut self, first_frame_index: usize, levels: &[[u8; 3]]) {
        let end = first_frame_index
            .saturating_add(levels.len())
            .min(MAX_FRAMES);
        if first_frame_index >= end {
            return;
        }
        self.grow(end);
        self.levels[first_frame_index..end].copy_from_slice(&levels[..end - first_frame_index]);
        self.known[first_frame_index..end].fill(true);
    }

    /// Length of everything put so far, or of the duration given at the start if that is longer.
    pub fn duration_ms(&self) -> u32 {
        self.levels.len() as u32 * FRAME_MS
    }

    /// Share of a song of `duration_ms` that is known, 0..1.
    pub fn known_share(&self, duration_ms: u32) -> f32 {
        let total = (duration_ms.div_ceil(FRAME_MS) as usize).min(MAX_FRAMES);
        if total == 0 {
            return 0.0;
        }
        let known = self.known.iter().take(total).filter(|k| **k).count();
        known as f32 / total as f32
    }

    /// Loudness of the whole sound in `count` equal slices of the song, as RMS.
    pub fn slices(&self, count: usize, duration_ms: u32) -> Vec<f32> {
        let table = level_table();
        let len = ((duration_ms.div_ceil(FRAME_MS)) as usize).min(self.levels.len());
        (0..count)
            .map(|i| {
                let from = i * len / count;
                let to = ((i + 1) * len / count).max(from + 1).min(len);
                let (mut sum, mut n) = (0.0, 0);
                for f in from..to {
                    if self.known[f] {
                        sum += self.levels[f]
                            .iter()
                            .map(|v| table[usize::from(*v)].powi(2))
                            .sum::<f32>();
                        n += 1;
                    }
                }
                (sum / n.max(1) as f32).sqrt()
            })
            .collect()
    }
}

/// Second-order filter (transposed direct form II).
#[derive(Clone, Copy)]
struct Biquad {
    b: [f64; 3],
    a: [f64; 2],
    z: [f64; 2],
}

impl Biquad {
    fn new(rate: u32, hz: f64, q: f64, high_pass: bool) -> Self {
        let rate = f64::from(rate);
        let w = std::f64::consts::TAU * hz.min(rate * 0.45) / rate;
        let (sin, cos) = w.sin_cos();
        let alpha = sin / (2.0 * q);
        let a0 = 1.0 + alpha;
        let edge = if high_pass { 1.0 + cos } else { 1.0 - cos };
        let middle = if high_pass { -edge } else { edge };
        Self {
            b: [edge / 2.0 / a0, middle / a0, edge / 2.0 / a0],
            a: [-2.0 * cos / a0, (1.0 - alpha) / a0],
            z: [0.0; 2],
        }
    }

    fn run(&mut self, x: f64) -> f64 {
        let y = self.b[0] * x + self.z[0];
        self.z[0] = self.b[1] * x - self.a[0] * y + self.z[1];
        self.z[1] = self.b[2] * x - self.a[1] * y;
        y
    }

    /// Clears a tail too small to hear, which would slow the CPU down once it becomes subnormal.
    fn settle(&mut self) {
        for z in &mut self.z {
            if z.abs() < 1e-30 {
                *z = 0.0;
            }
        }
    }
}

/// Turns interleaved samples into [`Frames`]. Rate and channel count may change on the way.
pub struct Listener {
    frames: Frames,
    rate: u32,
    channels: u16,
    low: [Biquad; 2],
    mid: [Biquad; 2],
    high: [Biquad; 1],
    /// Channels of the current moment added up so far.
    mono: f64,
    channel: u16,
    /// Hundredths of a sample period into the current frame: a frame ends at `rate`.
    phase: u32,
    sums: [f64; 3],
    count: u32,
}

impl Default for Listener {
    fn default() -> Self {
        let mut listener = Self {
            frames: Frames::default(),
            rate: 0,
            channels: 0,
            low: [Biquad::new(44_100, 120.0, 0.707, false); 2],
            mid: [Biquad::new(44_100, 300.0, 0.707, true); 2],
            high: [Biquad::new(44_100, 2_000.0, 0.707, true)],
            mono: 0.0,
            channel: 0,
            phase: 0,
            sums: [0.0; 3],
            count: 0,
        };
        listener.tune_to(44_100, 2);
        listener
    }
}

impl Listener {
    fn tune_to(&mut self, rate: u32, channels: u16) {
        if self.rate != rate {
            if self.rate > 0 {
                self.phase = (u64::from(self.phase) * u64::from(rate) / u64::from(self.rate)) as u32;
            }
            self.low = [
                Biquad::new(rate, 120.0, 0.541, false),
                Biquad::new(rate, 120.0, 1.307, false),
            ];
            self.mid = [
                Biquad::new(rate, 300.0, 0.707, true),
                Biquad::new(rate, 3_400.0, 0.707, false),
            ];
            self.high = [Biquad::new(rate, 2_000.0, 0.707, true)];
        }
        self.rate = rate;
        self.channels = channels;
        self.channel = 0;
        self.mono = 0.0;
    }

    /// The next interleaved sample, and the format it is in.
    pub fn hear(&mut self, sample: f32, rate: u32, channels: u16) {
        let (rate, channels) = (rate.max(1), channels.max(1));
        if rate != self.rate || channels != self.channels {
            self.tune_to(rate, channels);
        }
        if sample.is_finite() {
            self.mono += f64::from(sample);
        }
        self.channel += 1;
        if self.channel < self.channels {
            return;
        }
        let x = self.mono / f64::from(self.channels);
        self.channel = 0;
        self.mono = 0.0;
        self.sums[LOW] += self.low.iter_mut().fold(x, |v, f| f.run(v)).powi(2);
        self.sums[MID] += self.mid.iter_mut().fold(x, |v, f| f.run(v)).powi(2);
        self.sums[HIGH] += self.high.iter_mut().fold(x, |v, f| f.run(v)).powi(2);
        self.count += 1;
        self.phase += 1000 / FRAME_MS;
        if self.phase >= self.rate {
            self.phase -= self.rate;
            self.end_frame();
        }
    }

    fn end_frame(&mut self) {
        if self.count == 0 {
            return;
        }
        let n = f64::from(self.count);
        let levels = self.sums.map(|s| level_byte((s / n).sqrt() as f32));
        self.frames.put(self.frames.levels.len(), &[levels]);
        self.sums = [0.0; 3];
        self.count = 0;
        for f in self.low.iter_mut().chain(&mut self.mid).chain(&mut self.high) {
            f.settle();
        }
    }

    pub fn finish(mut self) -> Frames {
        self.end_frame();
        self.frames
    }
}

/// A song's sound as the frontend draws it (`ScoreData` in `src/horizon/types.ts`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Score {
    pub duration_ms: u32,
    /// 0 when the song has no steady beat.
    pub beat_ms: f32,
    /// In ms, ascending.
    pub kicks: Vec<u32>,
    pub snares: Vec<u32>,
    /// Loudness 0..=255 for every 100 ms: everything, and the middle of the sound (voice and lead).
    pub loud: Vec<u8>,
    pub tune: Vec<u8>,
    /// Share of the song that has been heard, 0..1.
    pub known: f32,
}

/// Frames looked back for the quiet before a strike.
const BEFORE: usize = 8;
/// Frames in which a kick has to fade again; a bass note stays.
const FADE: usize = 25;
const KICK_GAP: usize = 15;
const SNARE_GAP: usize = 14;
/// Rises quieter than this (about -46 dB) are never drums.
const FAINT: f32 = 0.005;

/// How far each frame rises above the lowest of the frames just before it. `hold` averages that
/// many frames from here on, so a click counts for less than a drum that rings.
fn rises(levels: &[f32], known: &[bool], hold: usize) -> Vec<f32> {
    let len = levels.len();
    (0..len)
        .map(|i| {
            let from = i.saturating_sub(BEFORE);
            // After a gap nothing says whether the sound was there before.
            if !known[i] || known[from..i].iter().any(|k| !k) {
                return 0.0;
            }
            let before = levels[from..i].iter().copied().fold(f32::INFINITY, f32::min);
            let before = if i == 0 { 0.0 } else { before };
            let end = (i + hold).min(len);
            let now = levels[i..end].iter().sum::<f32>() / hold as f32;
            (now - before).max(0.0)
        })
        .collect()
}

/// Frames where `rise` is at its highest within `reach` on both sides.
fn summits(rise: &[f32], reach: usize) -> Vec<usize> {
    (0..rise.len())
        .filter(|&i| {
            let v = rise[i];
            v > FAINT
                && rise[i.saturating_sub(reach)..i].iter().all(|r| *r < v)
                && rise[i + 1..(i + 1 + reach).min(rise.len())]
                    .iter()
                    .all(|r| *r <= v)
        })
        .collect()
}

/// The rise a clear strike has in this song: one that is reached every few seconds.
fn usual_strike(rise: &[f32], at: &[usize], seconds: f32) -> f32 {
    let mut values: Vec<f32> = at.iter().map(|&i| rise[i]).collect();
    values.sort_by(|a, b| b.total_cmp(a));
    let rank = (seconds / 6.0) as usize;
    values
        .get(rank.min(values.len() / 3))
        .copied()
        .unwrap_or(0.0)
}

/// Drops the weaker of two strikes that are closer than `gap`.
fn spaced(at: Vec<usize>, rise: &[f32], gap: usize) -> Vec<usize> {
    let mut out: Vec<usize> = Vec::with_capacity(at.len());
    for i in at {
        match out.last_mut() {
            Some(last) if i - *last < gap => {
                if rise[i] > rise[*last] {
                    *last = i;
                }
            }
            _ => out.push(i),
        }
    }
    out
}

/// Where the strike that is highest at `peak` begins, in ms.
fn start_ms(levels: &[f32], peak: usize) -> u32 {
    let from = peak.saturating_sub(BEFORE);
    let low = levels[from..=peak].iter().copied().fold(f32::INFINITY, f32::min);
    let quarter = low + (levels[peak] - low) * 0.25;
    let mut i = peak;
    while i > from && levels[i - 1] > quarter {
        i -= 1;
    }
    i as u32 * FRAME_MS
}

fn find_kicks(low: &[f32], rise: &[f32], seconds: f32) -> Vec<usize> {
    let at = summits(rise, 6);
    let enough = usual_strike(rise, &at, seconds) * 0.5;
    let at = at
        .into_iter()
        .filter(|&i| {
            let end = (i + FADE).min(low.len());
            let after = low[i..end].iter().copied().fold(f32::INFINITY, f32::min);
            rise[i] >= enough && rise[i] > low[i] * 0.4 && after < low[i] * 0.6
        })
        .collect();
    spaced(at, rise, KICK_GAP)
}

fn find_snares(both: &[f32], seconds: f32) -> Vec<usize> {
    let at = summits(both, 4);
    let enough = usual_strike(both, &at, seconds) * 0.45;
    let at = at.into_iter().filter(|&i| both[i] >= enough).collect();
    spaced(at, both, SNARE_GAP)
}

/// Slowest and fastest beat, in frames.
const BEAT_FRAMES: (usize, usize) = (33, 100);
/// Beats looked ahead when comparing the song with itself.
const BEATS_AHEAD: usize = 4;
/// Ten minutes are enough to know the beat.
const BEAT_SPAN: usize = 60_000;

/// Beat length in ms from how well the strikes match themselves some beats later.
fn find_beat(strikes: &[f32]) -> f32 {
    let from = strikes.iter().position(|v| *v > 0.0).unwrap_or(0);
    let strikes = &strikes[from..strikes.len().min(from + BEAT_SPAN)];
    let mean = strikes.iter().sum::<f32>() / strikes.len().max(1) as f32;
    let flat: Vec<f32> = strikes.iter().map(|v| v - mean).collect();
    let likeness = |lag: usize| -> f32 {
        if lag >= flat.len() {
            return 0.0;
        }
        flat.iter().zip(&flat[lag..]).map(|(a, b)| a * b).sum()
    };
    let own = likeness(0);
    if own <= 0.0 {
        return 0.0;
    }
    let lags: Vec<f32> = (0..=BEAT_FRAMES.1 * BEATS_AHEAD + 2)
        .map(|lag| likeness(lag) / own)
        .collect();
    let read = |at: f32| {
        let i = at as usize;
        let part = at - i as f32;
        lags[i] * (1.0 - part) + lags[i + 1] * part
    };
    let (mut best, mut best_score, mut best_like) = (0.0, 0.0, 0.0);
    let mut beat = BEAT_FRAMES.0 as f32;
    while beat <= BEAT_FRAMES.1 as f32 {
        let like = (1..=BEATS_AHEAD).map(|k| read(beat * k as f32)).sum::<f32>()
            / BEATS_AHEAD as f32;
        let usual = (85.0..=150.0).contains(&(6000.0 / beat));
        let score = like * if usual { 1.0 } else { 0.8 };
        if score > best_score {
            (best, best_score, best_like) = (beat, score, like);
        }
        beat += 0.1;
    }
    if best_like < 0.12 {
        return 0.0;
    }
    best * FRAME_MS as f32
}

/// RMS of `CELL` frames each, as a pleasant loudness: relative to the song's own loud level.
fn loudness(power: &[f32], known: &[bool]) -> Vec<u8> {
    let cells: Vec<f32> = power
        .chunks(CELL)
        .zip(known.chunks(CELL))
        .map(|(p, k)| {
            let n = k.iter().filter(|k| **k).count();
            (p.iter().sum::<f32>() / n.max(1) as f32).sqrt()
        })
        .collect();
    let mut heard: Vec<f32> = cells.iter().copied().filter(|v| *v > 0.0).collect();
    if heard.is_empty() {
        return vec![0; cells.len()];
    }
    let at = (heard.len() - 1) * 98 / 100;
    let full = *heard.select_nth_unstable_by(at, f32::total_cmp).1;
    cells
        .iter()
        .map(|v| ((v / full).min(1.0).powf(1.2) * 255.0).round() as u8)
        .collect()
}

/// Finds the drums, the beat and the loudness over everything known so far.
pub fn score(frames: &Frames, duration_ms: u32) -> Score {
    let table = level_table();
    let band = |b: usize| -> Vec<f32> {
        frames
            .levels
            .iter()
            .map(|f| table[usize::from(f[b])])
            .collect()
    };
    let known = &frames.known;
    let (low, mid, high) = (band(LOW), band(MID), band(HIGH));
    let seconds = known.iter().filter(|k| **k).count() as f32 / 100.0;

    let low_rise = rises(&low, known, 1);
    let kicks = find_kicks(&low, &low_rise, seconds);
    let mid_rise = rises(&mid, known, 4);
    let high_rise = rises(&high, known, 4);
    // The weaker of the two, so a hi-hat (no mid) and a voice (little high) both stay small.
    let both: Vec<f32> = mid_rise
        .iter()
        .zip(&high_rise)
        .map(|(m, h)| m.min(*h))
        .collect();
    let snares = find_snares(&both, seconds);

    let mut strikes = vec![0f32; low.len()];
    for (at, rise) in [(&kicks, &low_rise), (&snares, &both)] {
        let full = at.iter().map(|&i| rise[i]).fold(f32::MIN_POSITIVE, f32::max);
        for (s, r) in strikes.iter_mut().zip(rise) {
            *s += r / full;
        }
    }
    let beat_ms = if kicks.is_empty() && snares.is_empty() {
        0.0
    } else {
        find_beat(&strikes)
    };

    let power: Vec<f32> = (0..low.len())
        .map(|i| low[i].powi(2) + mid[i].powi(2) + high[i].powi(2))
        .collect();
    let mid_power: Vec<f32> = mid.iter().map(|v| v * v).collect();
    Score {
        duration_ms,
        beat_ms,
        kicks: kicks.iter().map(|&i| start_ms(&low, i)).collect(),
        snares: snares.iter().map(|&i| start_ms(&mid, i)).collect(),
        loud: loudness(&power, known),
        tune: loudness(&mid_power, known),
        known: frames.known_share(duration_ms),
    }
}
