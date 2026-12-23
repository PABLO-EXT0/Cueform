//! What is heard in a song: its drums, its beat and how loud it is, drawn as the land you travel.
//!
//! Works on three bands of loudness in frames of 10 ms, which may arrive in any order and with
//! gaps: on desktop from one decode of the whole song, on Android from what the player has played.

use std::path::PathBuf;

use serde::Serialize;

use super::song_files::SongFiles;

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
                self.phase =
                    (u64::from(self.phase) * u64::from(rate) / u64::from(self.rate)) as u32;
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
        for f in self
            .low
            .iter_mut()
            .chain(&mut self.mid)
            .chain(&mut self.high)
        {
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

/// How far below a band's loud level its loudness is still told apart, in dB.
const RANGE: f32 = 35.0;

/// One band, in dB from its own loud level, so it does not matter how loud a song was mastered.
struct Band {
    levels: Vec<f32>,
    /// Sum of all levels before each frame, for averages.
    sums: Vec<f64>,
}

/// The byte that a band reaches in its loudest twentieth, silence left out.
fn loud_level(frames: &Frames, band: usize) -> u8 {
    let mut counts = [0usize; 256];
    for f in &frames.levels {
        counts[usize::from(f[band])] += 1;
    }
    let mut louder = counts[1..].iter().sum::<usize>() / 20;
    let mut loud = 255;
    while loud > 0 && louder >= counts[loud] {
        louder -= counts[loud];
        loud -= 1;
    }
    loud as u8
}

/// All bands. One that lies far below the others only holds what leaks into it, so it is not
/// measured by its own loud level but by one 30 dB under the loudest band, or -60 dB.
fn bands(frames: &Frames) -> [Band; 3] {
    let loud = [LOW, MID, HIGH].map(|b| loud_level(frames, b));
    let least = loud
        .into_iter()
        .max()
        .unwrap_or(0)
        .saturating_sub(106)
        .max(43);
    [LOW, MID, HIGH].map(|b| Band::new(frames, b, loud[b].max(least)))
}

impl Band {
    /// `loud` is the byte that becomes 0 dB.
    fn new(frames: &Frames, band: usize, loud: u8) -> Self {
        let levels: Vec<f32> = frames
            .levels
            .iter()
            .map(|f| match f[band] {
                0 => -RANGE,
                v => ((f32::from(loud) - f32::from(v)) / 255.0 * FLOOR_DB).max(-RANGE),
            })
            .collect();
        let mut sum = 0.0;
        let mut sums = vec![0.0];
        sums.extend(levels.iter().map(|v| {
            sum += f64::from(*v);
            sum
        }));
        Self { levels, sums }
    }

    /// Average of the frames `from..=to`, counted from frame `i`. Outside the song it is silent.
    fn mean(&self, i: usize, from: isize, to: isize) -> f32 {
        let len = self.levels.len() as isize;
        let (first, end) = (i as isize + from, i as isize + to + 1);
        let (a, b) = (first.clamp(0, len), end.clamp(0, len));
        let silent = (end - first - (b - a)) as f32 * RANGE;
        ((self.sums[b as usize] - self.sums[a as usize]) as f32 - silent) / (end - first) as f32
    }

    /// The loudest of frame `i` and the two after it: filters and frames smear a strike that far.
    fn peak(&self, i: usize) -> f32 {
        let end = (i + 3).min(self.levels.len());
        self.levels[i..end].iter().copied().fold(-RANGE, f32::max)
    }

    /// The frame at or just after `i` where the jump up happens.
    fn start(&self, i: usize) -> usize {
        let before = self.mean(i, -5, -1);
        let risen = before + 0.25 * (self.peak(i) - before);
        (i..i + 2)
            .find(|j| self.levels.get(*j).is_some_and(|v| *v >= risen))
            .unwrap_or(i + 2)
    }

    /// How far the sound jumps up at frame `i`.
    fn rise(&self, i: usize) -> f32 {
        (self.peak(i) - self.mean(i, -5, -1)).clamp(0.0, 20.0)
    }

    /// How far it has faded about 50 ms after its peak. A note that is held does not fade.
    fn fade(&self, i: usize) -> f32 {
        (self.peak(i) - self.mean(i, 4, 6)).clamp(-5.0, 25.0)
    }
}

fn amplitude(db: f32) -> f32 {
    (db * (std::f32::consts::LN_10 / 20.0)).exp()
}

/// Frames of silence or sound around a strike that have to be known to judge it.
const AROUND: (usize, usize) = (5, 12);

/// Which frames can be judged: nothing around them is missing.
fn judgeable(known: &[bool]) -> Vec<bool> {
    let len = known.len();
    let mut ok = vec![true; len];
    for (i, _) in known.iter().enumerate().filter(|(_, k)| !**k) {
        let from = i.saturating_sub(AROUND.1);
        // A gap spoils the few frames before it and after it; inside it each frame does its own.
        if i == 0 || known[i - 1] || i + 1 == len || known[i + 1] {
            ok[from..(i + AROUND.0 + 1).min(len)].fill(false);
        }
        ok[i] = false;
    }
    ok
}

/// How sure it is that a drum was struck: above 0 is more likely than not.
struct Evidence {
    /// Frames where something starts.
    at: Vec<usize>,
    /// For every frame; NaN where nothing is known.
    of: Vec<f32>,
}

const SURE: f32 = 5.0;

impl Evidence {
    /// `rise` is how clearly a sound starts at a frame, in dB.
    fn new(ok: &[bool], rise: impl Fn(usize) -> f32, of: impl Fn(usize) -> f32) -> Self {
        let rises: Vec<f32> = (0..ok.len())
            .map(|i| if ok[i] { rise(i) } else { 0.0 })
            .collect();
        let of = (0..ok.len())
            .map(|i| {
                if ok[i] {
                    of(i).clamp(-SURE, SURE)
                } else {
                    f32::NAN
                }
            })
            .collect();
        let at = (0..rises.len())
            .filter(|&i| {
                let v = rises[i];
                v > 1.5
                    && rises[i.saturating_sub(4)..i].iter().all(|r| *r < v)
                    && rises[i + 1..(i + 5).min(rises.len())]
                        .iter()
                        .all(|r| *r <= v)
            })
            .collect();
        Self { at, of }
    }

    /// Average evidence some beats away from frame `i`: music repeats itself.
    fn echo(&self, i: usize, beat: f32, beats: impl IntoIterator<Item = f32>) -> f32 {
        let (mut sum, mut n) = (0.0, 0);
        for b in beats {
            let j = (i as f32 + b * beat).round();
            let j = if j < 0.0 { continue } else { j as usize };
            if self.of.get(j).is_some_and(|v| !v.is_nan()) {
                let near = j.saturating_sub(1)..(j + 2).min(self.of.len());
                sum += self.of[near].iter().copied().fold(-SURE, f32::max);
                n += 1;
            }
        }
        sum / n.max(1) as f32
    }

    /// Only the clear strikes, as 1 on a background of 0.
    fn strikes(&self, sure: impl Fn(usize) -> f32) -> Self {
        let at: Vec<usize> = self.at.iter().copied().filter(|&i| sure(i) > 0.0).collect();
        let mut of: Vec<f32> = self.of.iter().map(|v| v * 0.0).collect();
        for &i in &at {
            of[i] = 1.0;
        }
        Self { at, of }
    }
}

/// `n` beats before and after, without the beat itself.
fn beats_around(n: i32) -> impl Iterator<Item = f32> {
    (-n..=n).filter(|b| *b != 0).map(|b| b as f32)
}

/// Halfway between the beats, `n` before and `n` after.
fn between_beats(n: i32) -> impl Iterator<Item = f32> {
    (-n..n).map(|b| b as f32 + 0.5)
}

const BARS: [f32; 6] = [-16.0, -8.0, -4.0, 4.0, 8.0, 16.0];

#[derive(Default)]
struct Drums {
    kicks: Vec<usize>,
    snares: Vec<usize>,
    /// In frames, 0 without a steady beat.
    beat: f32,
}

/// Finds the drums in two rounds: first each strike on its own, then again with the beat known,
/// because a kick rarely falls between the beats and a snare is answered two beats later.
///
/// The weights were fitted on 24 rendered songs whose drums are known, and rounded.
fn find_drums(low: &Band, mid: &Band, high: &Band, known: &[bool]) -> Drums {
    let ok = judgeable(known);

    // How much louder the lows get, compared with the clearest strikes of this song.
    let mut punch: Vec<f32> = (0..ok.len())
        .map(|i| amplitude(low.peak(i)) - amplitude(low.mean(i, -5, -1)))
        .collect();
    let mut sorted: Vec<f32> = punch
        .iter()
        .zip(&ok)
        .filter(|p| *p.1)
        .map(|p| *p.0)
        .collect();
    if sorted.is_empty() {
        return Drums::default();
    }
    let heard = sorted.len();
    let clearest = *sorted
        .select_nth_unstable_by(heard * 98 / 100, f32::total_cmp)
        .1;
    punch.iter_mut().for_each(|p| *p /= clearest.max(0.05));

    let kick = Evidence::new(
        &ok,
        |i| low.rise(i) + 0.4 * high.rise(i),
        |i| {
            let tail = (low.mean(i, 1, 2) - low.mean(i, 5, 8)).clamp(-10.0, 20.0);
            let click = (high.peak(i) - high.mean(i, 9, 12)).clamp(-5.0, 30.0);
            // Something else was struck while the lows went on.
            if punch[i] < 0.1 {
                return -SURE;
            }
            // Capped, or any plucked bass note would pass.
            let others = (0.6 * mid.fade(i) + 0.11 * click).min(4.0);
            0.8 * low.peak(i) + 0.6 * low.fade(i) + 0.08 * tail + others + 4.0 * punch[i].min(1.0)
                - 5.5
        },
    );
    let power: Vec<f32> = high.levels.iter().map(|v| amplitude(*v * 2.0)).collect();
    let hiss = |from: usize, to: usize| {
        let part = &power[from..to.min(power.len())];
        part.iter().sum::<f32>() / part.len().max(1) as f32
    };
    // How much brighter it is for the next 50 ms.
    let burst: Vec<f32> = (0..ok.len())
        .map(|i| {
            let before = hiss(i.saturating_sub(7), i.saturating_sub(1));
            (hiss(i, i + 5) - before).clamp(-0.5, 2.0)
        })
        .collect();
    let snare = Evidence::new(
        &ok,
        |i| mid.rise(i) + high.rise(i),
        |i| 2.3 * burst[i] + 0.15 * mid.fade(i) + 0.09 * low.peak(i) - 2.1,
    );

    let mut starts: Vec<(usize, f32)> = kick
        .at
        .iter()
        .map(|&i| (i, punch[i].clamp(0.0, 1.0)))
        .chain(snare.at.iter().map(|&i| (i, burst[i].clamp(0.0, 1.0))))
        .filter(|s| s.1 > 0.1)
        .collect();
    starts.sort_by_key(|s| s.0);
    let beat = find_beat(&starts, heard);
    if beat == 0.0 {
        return Drums {
            kicks: kick.strikes(|i| kick.of[i]).at,
            // Without a beat a hi-hat is too easily taken for a snare.
            snares: Vec::new(),
            beat,
        };
    }

    let clear = kick.strikes(|i| kick.of[i]);
    let kicks = kick.strikes(|i| {
        0.62 * kick.of[i] + 0.9 * kick.echo(i, beat, BARS)
            - 5.3 * clear.echo(i, beat, between_beats(8))
    });
    let answered = |i: usize| {
        snare.echo(i, 2.0 * beat, beats_around(6)) - snare.echo(i, 2.0 * beat, between_beats(6))
    };
    let mut snares = snare.strikes(|i| {
        0.75 * snare.of[i] + 1.5 * answered(i) - 3.6 * kicks.echo(i, beat, between_beats(8))
            + 0.1 * high.peak(i)
            - 2.0
    });
    // Snares that no pattern bears out are more likely hi-hats, chords or a voice.
    let borne_out =
        snares.at.iter().map(|&i| answered(i)).sum::<f32>() / snares.at.len().max(1) as f32;
    if borne_out < 0.9 {
        snares.at.clear();
    }
    Drums {
        kicks: kicks.at,
        snares: snares.at,
        beat,
    }
}

/// Slowest and fastest beat, in frames.
const BEAT_FRAMES: (usize, usize) = (33, 100);
/// Beats over which the song is compared with itself, and over which the beat is then made exact.
const BEATS_AHEAD: usize = 4;
const EXACT_OVER: [usize; 4] = [4, 8, 16, 32];

/// Beat length in frames from how often two starts are some whole beats apart.
fn find_beat(starts: &[(usize, f32)], len: usize) -> f32 {
    let reach = BEAT_FRAMES.1 * EXACT_OVER[EXACT_OVER.len() - 1] + 4;
    let mut apart = vec![0f32; reach + 1];
    for (n, (i, a)) in starts.iter().enumerate() {
        for (j, b) in &starts[n + 1..] {
            let Some(sum) = apart.get_mut(j - i) else {
                break;
            };
            *sum += a * b;
        }
    }
    let all: f32 = starts.iter().map(|s| s.1).sum();
    let own: f32 = starts.iter().map(|s| s.1 * s.1).sum();
    if own <= 0.0 {
        return 0.0;
    }
    // What is there by chance alone.
    let chance = 3.0 * all * all / len as f32;
    let read = |at: f32| {
        let i = at as usize;
        let part = at - i as f32;
        // Starts are a frame or two off, so the neighbours count as well.
        let one = |i: usize| {
            apart[i] + 0.67 * (apart[i - 1] + apart[i + 1]) + 0.33 * (apart[i - 2] + apart[i + 2])
        };
        (one(i) * (1.0 - part) + one(i + 1) * part - chance) / own
    };
    let (mut best, mut best_score, mut best_like) = (0.0, 0.0, 0.0);
    for tenth in BEAT_FRAMES.0 * 10..=BEAT_FRAMES.1 * 10 {
        let beat = tenth as f32 / 10.0;
        let like = (1..=BEATS_AHEAD)
            .map(|k| read(beat * k as f32))
            .sum::<f32>()
            / BEATS_AHEAD as f32;
        let usual = (85.0..=150.0).contains(&(6000.0 / beat));
        let score = like * if usual { 1.0 } else { 0.8 };
        if score > best_score {
            (best, best_score, best_like) = (beat, score, like);
        }
    }
    if best_like < 0.12 {
        return 0.0;
    }
    for beats in EXACT_OVER.map(|b| b as f32) {
        // Too few starts are that far apart.
        if beats * best > 0.7 * len as f32 {
            break;
        }
        let around = best;
        let mut most = f32::MIN;
        for step in -8..=8 {
            let beat = around + step as f32 * 0.25 / beats;
            let like = read((beat * beats).min(reach as f32 - 4.0));
            if like > most {
                (best, most) = (beat, like);
            }
        }
    }
    best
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

fn in_ms(band: &Band, at: &[usize]) -> Vec<u32> {
    at.iter()
        .map(|&i| band.start(i) as u32 * FRAME_MS)
        .collect()
}

/// Finds the drums, the beat and the loudness over everything known so far.
pub fn score(frames: &Frames, duration_ms: u32) -> Score {
    let [low, mid, high] = bands(frames);
    let drums = find_drums(&low, &mid, &high, &frames.known);

    let table = level_table().map(|v| v * v);
    let power = |bands: &[usize]| -> Vec<f32> {
        let of = |f: &[u8; 3]| bands.iter().map(|b| table[usize::from(f[*b])]).sum();
        frames.levels.iter().map(of).collect()
    };
    Score {
        duration_ms,
        beat_ms: drums.beat * FRAME_MS as f32,
        kicks: in_ms(&low, &drums.kicks),
        snares: in_ms(&high, &drums.snares),
        loud: loudness(&power(&[LOW, MID, HIGH]), &frames.known),
        tune: loudness(&power(&[MID]), &frames.known),
        known: frames.known_share(duration_ms),
    }
}

/// Most songs kept; one file of a few kilobytes each.
const MAX_ENTRIES: usize = 1500;
const MAGIC: &[u8] = b"CFSC1";

/// Bounded on-disk store of scores, one file per song.
pub struct ScoreStore(SongFiles);

impl ScoreStore {
    /// `dir` is created on first write.
    pub fn new(dir: PathBuf) -> Self {
        Self(SongFiles {
            dir,
            ext: "score",
            magic: MAGIC,
            max_entries: MAX_ENTRIES,
        })
    }

    /// The song's score, if known. Reading counts as use, so it is pruned later.
    pub fn get(&self, plugin_id: &str, track_id: &str) -> Option<Score> {
        unpack(&self.0.get(plugin_id, track_id)?)
    }

    pub fn put(&self, plugin_id: &str, track_id: &str, score: &Score) -> std::io::Result<()> {
        self.0.put(plugin_id, track_id, &pack(score))
    }
}

/// Little-endian: duration, beat, known share, then each list with its length in front. Drums are
/// the ms since the one before, in as many bytes of seven bits as they need.
fn pack(score: &Score) -> Vec<u8> {
    let mut out = Vec::with_capacity(32 + 2 * (score.kicks.len() + score.loud.len()));
    out.extend(score.duration_ms.to_le_bytes());
    out.extend(score.beat_ms.to_le_bytes());
    out.extend(score.known.to_le_bytes());
    for drums in [&score.kicks, &score.snares] {
        out.extend((drums.len() as u32).to_le_bytes());
        let mut last = 0;
        for at in drums {
            let mut gap = at.saturating_sub(last);
            last = *at;
            while gap >= 0x80 {
                out.push(gap as u8 | 0x80);
                gap >>= 7;
            }
            out.push(gap as u8);
        }
    }
    for curve in [&score.loud, &score.tune] {
        out.extend((curve.len() as u32).to_le_bytes());
        out.extend(curve);
    }
    out
}

fn unpack(mut data: &[u8]) -> Option<Score> {
    fn four(data: &mut &[u8]) -> Option<[u8; 4]> {
        let (head, rest) = data.split_first_chunk()?;
        *data = rest;
        Some(*head)
    }
    fn drums(data: &mut &[u8]) -> Option<Vec<u32>> {
        let mut last = 0u32;
        (0..u32::from_le_bytes(four(data)?))
            .map(|_| {
                let (mut gap, mut shift) = (0u32, 0);
                loop {
                    let (byte, rest) = data.split_first()?;
                    *data = rest;
                    gap |= u32::from(byte & 0x7f).checked_shl(shift)?;
                    shift += 7;
                    if byte & 0x80 == 0 {
                        break;
                    }
                }
                last = last.checked_add(gap)?;
                Some(last)
            })
            .collect()
    }
    fn curve(data: &mut &[u8]) -> Option<Vec<u8>> {
        let len = u32::from_le_bytes(four(data)?) as usize;
        let (head, rest) = data.split_at_checked(len)?;
        *data = rest;
        Some(head.to_vec())
    }
    let data = &mut data;
    Some(Score {
        duration_ms: u32::from_le_bytes(four(data)?),
        beat_ms: f32::from_le_bytes(four(data)?),
        known: f32::from_le_bytes(four(data)?),
        kicks: drums(data)?,
        snares: drums(data)?,
        loud: curve(data)?,
        tune: curve(data)?,
    })
}

#[cfg(test)]
mod tests {
    use std::fs::{self, File};
    use std::time::{Duration, SystemTime};

    use super::*;

    const RATE: u32 = 44_100;

    fn frames_of(seconds: f32, sound: impl Fn(f32) -> f32) -> Frames {
        let mut listener = Listener::default();
        for i in 0..(seconds * RATE as f32) as u32 {
            let v = sound(i as f32 / RATE as f32);
            listener.hear(v, RATE, 2);
            listener.hear(v, RATE, 2);
        }
        listener.finish()
    }

    /// A kick on every beat and a hi-hat between them, at 120 beats a minute, from 0.25 s on.
    fn kick_and_hat(t: f32) -> f32 {
        let since = |first: f32| (t - first).rem_euclid(0.5);
        let (k, h) = (since(0.25), since(0.5));
        let noise = ((t * 91_733.0).sin() * 43_758.547).fract();
        let kick = if t < 0.25 { 0.0 } else { (-k * 18.0).exp() };
        // The pitch falls from 160 to 50 Hz.
        let turns = 50.0 * k + 110.0 * 0.02 * (1.0 - (-k / 0.02).exp());
        kick * 0.8 * (std::f32::consts::TAU * turns).sin() + 0.1 * noise * (-h * 60.0).exp()
    }

    fn assert_kicks(kicks: &[u32], expected: impl Iterator<Item = u32>) {
        let expected: Vec<u32> = expected.collect();
        assert_eq!(kicks.len(), expected.len(), "{kicks:?}");
        for (found, at) in kicks.iter().zip(expected) {
            assert!(found.abs_diff(at) <= 15, "{found} instead of {at}");
        }
    }

    #[test]
    fn kicks_and_beat_are_found_and_hats_are_not() {
        let frames = frames_of(20.0, kick_and_hat);
        let score = score(&frames, frames.duration_ms());
        assert_kicks(&score.kicks, (0..40).map(|i| 250 + i * 500));
        assert!(score.snares.is_empty(), "{:?}", score.snares);
        assert!((score.beat_ms - 500.0).abs() < 2.0, "{}", score.beat_ms);
        assert_eq!((score.duration_ms, score.known), (20_000, 1.0));
        assert_eq!((score.loud.len(), score.tune.len()), (200, 200));
        assert!(score.loud[4] < score.loud[3], "{:?}", &score.loud[..6]);
    }

    #[test]
    fn a_held_bass_is_no_drum() {
        // A new note every two seconds.
        let frames = frames_of(20.0, |t| {
            let hz = [55.0, 65.4, 49.0][(t / 2.0) as usize % 3];
            let edge = (t % 2.0).min(2.0 - t % 2.0) / 0.03;
            0.5 * edge.min(1.0) * (std::f32::consts::TAU * hz * t).sin()
        });
        let score = score(&frames, frames.duration_ms());
        assert!(score.kicks.is_empty(), "{:?}", score.kicks);
        assert!(score.snares.is_empty(), "{:?}", score.snares);
    }

    #[test]
    fn silence_and_nothing_at_all_have_no_drums() {
        for frames in [
            frames_of(3.0, |_| 0.0),
            Frames::default(),
            Frames::with_duration_ms(3_000),
        ] {
            let score = score(&frames, 3_000);
            assert!(score.kicks.is_empty() && score.snares.is_empty());
            assert_eq!(score.beat_ms, 0.0);
            assert!(score.loud.iter().chain(&score.tune).all(|v| *v == 0));
        }
    }

    #[test]
    fn frames_may_come_out_of_order_and_with_gaps() {
        let whole = frames_of(40.0, kick_and_hat);
        let mut heard = Frames::with_duration_ms(40_000);
        heard.put(2_500, &whole.levels[2_500..]);
        heard.put(0, &whole.levels[..1_010]);
        heard.put(900, &whole.levels[900..1_510]);
        assert!((heard.known_share(40_000) - 0.7525).abs() < 1e-3);
        let score = score(&heard, 40_000);
        let expected = (0..80).map(|i| 250 + i * 500);
        assert_kicks(
            &score.kicks,
            expected.filter(|t| !(15_000..25_100).contains(t)),
        );
        assert!((score.beat_ms - 500.0).abs() < 2.0, "{}", score.beat_ms);
        assert_eq!(score.loud[200], 0);
        // The gap counts neither as silence nor as sound.
        let slices = heard.slices(4, 40_000);
        assert!((slices[1] - slices[0]).abs() < 0.03, "{slices:?}");
    }

    #[test]
    fn the_same_frames_come_from_any_format() {
        let mono_48k = {
            let mut listener = Listener::default();
            for i in 0..48_000 * 5 {
                listener.hear(kick_and_hat(i as f32 / 48_000.0), 48_000, 1);
            }
            listener.finish()
        };
        assert_eq!(mono_48k.duration_ms(), 5_000);
        let score = score(&mono_48k, 5_000);
        assert_kicks(&score.kicks, (0..10).map(|i| 250 + i * 500));
    }

    fn some_score(n: u32) -> Score {
        Score {
            duration_ms: 200_000 + n,
            beat_ms: 468.75,
            kicks: vec![0, 90, 127, 255, 90_000, 9_000_000],
            snares: vec![],
            loud: vec![0, 255, 3],
            tune: vec![9; 300],
            known: 0.93,
        }
    }

    fn temp_store() -> (PathBuf, ScoreStore) {
        let name = format!("cueform-scores-test-{}", uuid::Uuid::new_v4());
        let dir = std::env::temp_dir().join(name);
        (dir.clone(), ScoreStore::new(dir))
    }

    #[test]
    fn store_round_trips_and_rejects_broken_files() {
        let (dir, store) = temp_store();
        assert_eq!(store.get("p", "a"), None);
        store.put("p", "a", &some_score(1)).unwrap();
        assert_eq!(store.get("p", "a"), Some(some_score(1)));
        assert_eq!(store.get("q", "a"), None);
        let packed = pack(&some_score(1));
        for len in 0..packed.len() {
            assert_eq!(unpack(&packed[..len]), None, "{len}");
        }
        fs::write(store.0.path("p", "a"), b"CFSC0junk").unwrap();
        assert_eq!(store.get("p", "a"), None);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn store_drops_the_oldest() {
        let (dir, mut store) = temp_store();
        for (id, age) in [("a", 100), ("b", 99), ("c", 98)] {
            store.put("p", id, &some_score(0)).unwrap();
            File::options()
                .write(true)
                .open(store.0.path("p", id))
                .unwrap()
                .set_modified(SystemTime::now() - Duration::from_secs(age))
                .unwrap();
        }
        store.0.max_entries = 2;
        // Reading "a" makes it the newest.
        assert!(store.get("p", "a").is_some());
        store.0.prune();
        assert!(store.get("p", "b").is_none());
        assert!(store.get("p", "a").is_some() && store.get("p", "c").is_some());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn the_frontend_gets_the_names_it_expects() {
        let json = serde_json::to_value(some_score(0)).unwrap();
        let mut names: Vec<&String> = json.as_object().unwrap().keys().collect();
        names.sort();
        let expected = [
            "beatMs",
            "durationMs",
            "kicks",
            "known",
            "loud",
            "snares",
            "tune",
        ];
        assert_eq!(names, expected);
    }
}
