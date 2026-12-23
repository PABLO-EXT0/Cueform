import { lengthOf } from '../../components/tape/tapeMath';
import { waveOf } from '../../components/tape/tapeData';
import { playheadMs } from '../../components/tape/playhead';
import { getScore, isTauriRuntime, listenAlong as listenAlongBridge, listenTauriEvent } from '../../services/tauri';
import { usePlayerStore } from '../../stores/usePlayerStore';
import type { Track } from '../../types';
import { clamp, mix, smooth } from '../math';
import type { Score, ScoreData } from '../types';

const CACHE = 40;
const BLEND_MS = 1200;
/** Loudness and tune are sampled every 100 ms. */
const SAMPLE_S = 0.1;
const POLL_MS = 900;
const AHEAD_S = 4;
const BAR = 4;
const CYCLE = 2 * BAR;
const EMPTY = new Float32Array(0);

type Curve = (t: number) => number;

interface Rec {
  pluginId: string;
  trackId: string;
  score: Score;
  level: Curve;
  tune: Curve | null;
  /** Drums as the backend has heard them, in seconds. */
  heardKicks: Float32Array;
  heardSnares: Float32Array;
  used: number;
  /** The length was measured, so it is not a guess any more. */
  measured: boolean;
}

const recs = new Map<string, Rec>();
let tick = 0;
let listening = false;

/** Values sampled every `step` seconds, read with linear interpolation; 0 before the start and after the end. */
export function curveOf(samples: ArrayLike<number>, step: number): Curve {
  const last = samples.length - 1;
  return (t) => {
    const x = t / step;
    if (!(x >= 0) || x > last) return 0;
    const i = Math.floor(x);
    const next = samples[Math.min(i + 1, last)];
    return samples[i] + (next - samples[i]) * (x - i);
  };
}

/** Loudness 0..255 to 0..1, with the 5th and 95th percentiles at the ends, so quiet and loud masters look alike. */
export function stretchLoudness(values: ArrayLike<number>): Float32Array {
  const sorted = Array.from(values).sort((a, b) => a - b);
  const n = sorted.length;
  const lo = sorted[Math.floor(0.05 * (n - 1))] ?? 0;
  const hi = sorted[Math.floor(0.95 * (n - 1))] ?? 0;
  const span = hi - lo;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    out[i] = clamp(span > 0 ? (values[i] - lo) / span : values[i] / 255);
  }
  return out;
}

export function toSeconds(ms: ArrayLike<number>): Float32Array {
  return Float32Array.from(ms, (v) => v / 1000);
}

/** A beat in seconds; 0.5 (120 a minute) when unknown or out of 0.25..2 seconds. */
export function beatSeconds(beatMs: number): number {
  const s = beatMs / 1000;
  return s >= 0.25 && s <= 2 ? s : 0.5;
}

/**
 * Drums that a steady beat puts after the last kick, up to `until` (seconds). Only when at least 6 of the
 * last 8 gaps are whole beats. Each position of the last two bars gets at most one kick.
 */
export function foresee(kicks: ArrayLike<number>, beat: number, until: number): number[] {
  const n = kicks.length;
  if (n < 9 || !(beat > 0)) return [];
  const last = kicks[n - 1];
  let steady = 0;
  for (let i = n - 8; i < n; i += 1) {
    const beats = (kicks[i] - kicks[i - 1]) / beat;
    const whole = Math.round(beats);
    if (whole >= 1 && Math.abs(beats - whole) <= 0.09 * whole) steady += 1;
  }
  if (steady < 6) return [];

  const pattern = new Array<boolean>(CYCLE).fill(false);
  for (let i = n - 1; i >= 0; i -= 1) {
    const at = Math.round((kicks[i] - last) / beat);
    if (at < -CYCLE) break;
    pattern[(((at % CYCLE) + CYCLE) % CYCLE)] = true;
  }
  const out: number[] = [];
  const taken = new Array<boolean>(CYCLE).fill(false);
  const steps = Math.floor((until - last) / beat + 1e-9);
  for (let m = 1; m <= steps; m += 1) {
    const slot = m % CYCLE;
    if (pattern[slot] && !taken[slot]) {
      taken[slot] = true;
      out.push(last + m * beat);
    }
  }
  return out;
}

/** Moves from the curve on screen to `next` over 1.2 s, so better loudness does not make the level jump. */
function fadeTo(prev: Curve | null, next: Curve): Curve {
  if (!prev) return next;
  const fade: { from: Curve | null; at: number } = { from: prev, at: performance.now() };
  return (t) => {
    const from = fade.from;
    if (!from) return next(t);
    const k = smooth((performance.now() - fade.at) / BLEND_MS);
    if (k >= 1) {
      fade.from = null;
      return next(t);
    }
    return mix(from(t), next(t), k);
  };
}

function withForesight(heard: Float32Array, beat: number, until: number | null): Float32Array {
  if (until === null) return heard;
  const more = foresee(heard, beat, until);
  if (more.length === 0) return heard;
  const out = new Float32Array(heard.length + more.length);
  out.set(heard);
  out.set(more, heard.length);
  return out;
}

function applyData(rec: Rec, data: ScoreData, playingNow: boolean): void {
  const { score } = rec;
  if (data.durationMs > 0) {
    score.dur = data.durationMs / 1000;
    rec.measured = true;
  }
  score.beat = beatSeconds(data.beatMs);
  rec.heardKicks = toSeconds(data.kicks);
  rec.heardSnares = toSeconds(data.snares);
  const until = playingNow ? playheadMs() / 1000 + AHEAD_S : null;
  score.kicks = withForesight(rec.heardKicks, score.beat, until);
  score.snares = withForesight(rec.heardSnares, score.beat, until);
  if (data.loud.length > 0) {
    rec.level = fadeTo(rec.level, curveOf(stretchLoudness(data.loud), SAMPLE_S));
  }
  if (data.tune.length > 0) {
    rec.tune = fadeTo(rec.tune, curveOf(stretchLoudness(data.tune), SAMPLE_S));
    if (!score.tune) score.tune = (t) => (rec.tune ? rec.tune(t) : 0);
  }
  score.version += 1;
}

function waveLevel(track: Track, dur: number): Curve {
  const wave = waveOf(track);
  return curveOf(wave, dur / (wave.length - 1));
}

/** Some songs come without a length. The player knows it once the song is on. */
function learnLength(rec: Rec, track: Track): void {
  if (rec.measured || track.durationMs > 0) return;
  const { currentTrack, durationMs } = usePlayerStore.getState().playback;
  if (!(durationMs > 0) || rec.score.dur === durationMs / 1000) return;
  if (currentTrack?.id !== track.id || currentTrack.pluginId !== track.pluginId) return;
  rec.score.dur = durationMs / 1000;
  rec.level = waveLevel(track, rec.score.dur);
  rec.score.version += 1;
}

function createRec(track: Track): Rec {
  const dur = lengthOf(track) / 1000;
  const rec: Rec = {
    pluginId: track.pluginId,
    trackId: track.id,
    level: waveLevel(track, dur),
    tune: null,
    heardKicks: EMPTY,
    heardSnares: EMPTY,
    used: 0,
    measured: false,
    score: {
      dur,
      beat: 0.5,
      kicks: EMPTY,
      snares: EMPTY,
      level: (t) => rec.level(t),
      tune: null,
      version: 0,
    },
  };
  return rec;
}

function ask(rec: Rec): void {
  getScore(rec.pluginId, rec.trackId)
    .then((data) => {
      if (data) applyData(rec, data, false);
    })
    .catch(() => undefined);
}

function listenForScores(): void {
  if (listening) return;
  listening = true;
  void listenTauriEvent<{ pluginId: string; trackId: string }>('score-ready', (ready) => {
    const rec = recs.get(`${ready.pluginId}:${ready.trackId}`);
    if (rec) ask(rec);
  }).catch(() => {
    listening = false;
  });
}

function evict(): void {
  let oldest: string | null = null;
  let oldestUse = Number.POSITIVE_INFINITY;
  for (const [key, rec] of recs) {
    if (rec.used < oldestUse) {
      oldest = key;
      oldestUse = rec.used;
    }
  }
  if (oldest !== null) recs.delete(oldest);
}

/** What is known about a song's sound now. Asks for more in the background; `version` goes up when it arrives. */
export function scoreOf(track: Track): Score {
  const key = `${track.pluginId}:${track.id}`;
  const known = recs.get(key);
  if (known) {
    known.used = ++tick;
    learnLength(known, track);
    return known.score;
  }
  if (recs.size >= CACHE) evict();
  const rec = createRec(track);
  rec.used = ++tick;
  learnLength(rec, track);
  recs.set(key, rec);
  if (isTauriRuntime()) {
    listenForScores();
    ask(rec);
  }
  return rec.score;
}

/** Keeps asking the phone's player for what it hears while a song plays. Returns a function that stops. */
export function listenAlong(): () => void {
  if (typeof navigator === 'undefined' || !/android/i.test(navigator.userAgent)) return () => undefined;
  let stopped = false;
  let busy = false;
  const stop = () => {
    stopped = true;
    clearInterval(timer);
  };
  const timer = setInterval(() => {
    if (stopped || busy) return;
    if (usePlayerStore.getState().playback.status !== 'playing' || document.visibilityState !== 'visible') return;
    busy = true;
    listenAlongBridge()
      .then((heard) => {
        if (!heard) return;
        const rec = recs.get(`${heard.pluginId}:${heard.trackId}`);
        if (!rec) return;
        const { currentTrack } = usePlayerStore.getState().playback;
        const playingNow = currentTrack?.pluginId === heard.pluginId && currentTrack.id === heard.trackId;
        applyData(rec, heard.score, playingNow);
      })
      .catch(stop)
      .finally(() => {
        busy = false;
      });
  }, POLL_MS);
  return stop;
}
