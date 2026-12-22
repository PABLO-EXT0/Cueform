import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import type { LyricLine, Track } from '../../types';
import { formatDurationMs } from '../shared/format';
import { currentIndexOf, playheadMs } from './playhead';
import { useCoverColors, type CoverColors } from './coverColors';
import { keyOf, loadWords, onTapeData, wordsOf } from './tapeData';
import { afterTheEnd, clockAt, layoutTape, sleepPoint } from './tapeMath';

/** How long a lyric line takes to sing: about 450 ms a word, with a floor, capped by the gap to the next line. */
const WORD_MS = 450;
const LINE_MS = 600;
/** Progress is only published per word-sized step, so the views do not re-render every frame. */
const PROGRESS_STEP = 0.02;
const SAMPLE_MS = 100;

export interface ComingSong {
  track: Track;
  index: number;
  /** ms of real time until it starts */
  waitMs: number;
  /** "in 2:27", or "Stops 11:40 PM" for the song in which the sleep timer ends */
  label: string;
}

export interface SongTape {
  track: Track | null;
  index: number;
  colors: CoverColors & { deep: string };
  durationMs: number;
  /** Synced words with at least one non-empty line. */
  hasWords: boolean;
  prevLine: string;
  curLine: string;
  nextLine: string;
  next2Line: string;
  /** 0..1 how far the current line is sung. */
  lineProgress: number;
  before: { track: Track; index: number } | null;
  /** ALL later songs in the queue. */
  coming: ComingSong[];
  endText: string;
}

type Snapshot = Omit<SongTape, 'colors'>;

/** Index of the last line that has started at `ms`, or -1 before the first line. */
export function lineAt(lines: LyricLine[], ms: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].timeMs <= ms) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/** 0..1 how far line `i` is sung at `ms`. Its length is the gap to the next line, or the words-based estimate if that is shorter. */
export function sungPart(lines: LyricLine[], i: number, ms: number): number {
  const line = lines[i];
  if (!line) return 0;
  const next = lines[i + 1];
  const gap = next ? next.timeMs - line.timeMs : Number.POSITIVE_INFINITY;
  const words = line.text.split(/\s+/).filter(Boolean).length;
  const length = Math.min(gap, words * WORD_MS + LINE_MS);
  if (!(length > 0)) return ms >= line.timeMs ? 1 : 0;
  return Math.min(1, Math.max(0, (ms - line.timeMs) / length));
}

/** "in 2:27" for a song that starts `waitMs` from now (whole seconds). */
export function waitLabel(waitMs: number): string {
  return `in ${formatDurationMs(waitMs)}`;
}

/** "Stops 11:40 PM" for a sleep timer that ends `pointMs` of music from now. */
export function stopsLabel(pointMs: number, speed: number, now: number = Date.now()): string {
  return `Stops ${clockAt(pointMs, speed, now)}`;
}

/** Turns a cover colour into its darker shade: the ground mixed 45% toward black. */
function deepen(ground: string): string {
  const [r, g, b] = (ground.match(/\d+/g) ?? ['0', '0', '0']).slice(0, 3).map((v) => Math.round(Number(v) * 0.55));
  return `rgb(${r}, ${g}, ${b})`;
}

function snapshot(): Snapshot {
  const { playback, sleepTimer } = usePlayerStore.getState();
  const { playbackSpeed: speed, autoplay } = useSettingsStore.getState();
  const index = currentIndexOf(playback);
  const track = playback.currentTrack ?? null;
  const ms = playheadMs();
  const lyrics = track ? wordsOf(track) : null;
  const lines = lyrics?.synced ? lyrics.lines : [];
  const li = lineAt(lines, ms);
  const text = (i: number) => lines[i]?.text ?? '';
  const duration = playback.durationMs || track?.durationMs || 0;

  const layout = index >= 0 ? layoutTape(playback.queue, index, ms, duration) : null;
  const coming: ComingSong[] = [];
  if (layout) {
    for (let j = index + 1; j < playback.queue.length; j += 1) {
      const waitMs = Math.floor(Math.max(0, layout.starts[j]) / speed / 1000) * 1000;
      coming.push({ track: playback.queue[j], index: j, waitMs, label: waitLabel(waitMs) });
    }
    const point = sleepPoint(sleepTimer, layout, index, speed);
    if (point !== null) {
      const ending = coming.find((c) => point > layout.starts[c.index] && point <= layout.starts[c.index] + layout.lengths[c.index]);
      if (ending) ending.label = stopsLabel(point, speed);
    }
  }

  return {
    track,
    index,
    durationMs: duration,
    hasWords: lines.some((l) => l.text.trim() !== ''),
    prevLine: text(li - 1),
    curLine: text(li),
    nextLine: text(li + 1),
    next2Line: text(li + 2),
    lineProgress: li >= 0 ? sungPart(lines, li, ms) : 0,
    before: index > 0 ? { track: playback.queue[index - 1], index: index - 1 } : null,
    coming,
    endText: afterTheEnd(playback.repeatMode, autoplay),
  };
}

const sameTrackAt = (a: Track | null | undefined, b: Track | null | undefined) => a === b;

function sameComing(a: ComingSong[], b: ComingSong[]): boolean {
  return a.length === b.length && a.every((c, i) => {
    const d = b[i];
    return c.track === d.track && c.index === d.index && c.waitMs === d.waitMs && c.label === d.label;
  });
}

/** Equal enough that the views need no new render. */
function sameSnapshot(a: Snapshot, b: Snapshot): boolean {
  return (
    sameTrackAt(a.track, b.track) &&
    a.index === b.index &&
    a.durationMs === b.durationMs &&
    a.hasWords === b.hasWords &&
    a.prevLine === b.prevLine &&
    a.curLine === b.curLine &&
    a.nextLine === b.nextLine &&
    a.next2Line === b.next2Line &&
    Math.floor(a.lineProgress / PROGRESS_STEP) === Math.floor(b.lineProgress / PROGRESS_STEP) &&
    a.endText === b.endText &&
    (a.before?.track ?? null) === (b.before?.track ?? null) &&
    (a.before?.index ?? -1) === (b.before?.index ?? -1) &&
    sameComing(a.coming, b.coming)
  );
}

/** Fetches the words of the playing song and the next one, once each. */
function prefetch(snap: Snapshot): void {
  if (snap.track) loadWords(snap.track);
  const next = snap.index >= 0 ? usePlayerStore.getState().playback.queue[snap.index + 1] : undefined;
  if (next) loadWords(next);
}

/** Plays the song at `index` in the queue. */
export function playIndex(index: number): void {
  void usePlayerStore.getState().playIndex(index);
}

/** Everything the tape views need about the playing song, the lyric line and the queue ahead. */
export function useSongTape(): SongTape {
  const [snap, setSnap] = useState<Snapshot>(snapshot);
  const latest = useRef(snap);

  const tick = useCallback(() => {
    const next = snapshot();
    prefetch(next);
    if (sameSnapshot(latest.current, next)) return;
    latest.current = next;
    setSnap(next);
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    // Samples the playhead only while the music plays; a paused tape only changes on store or data updates.
    const align = () => {
      const playing = usePlayerStore.getState().playback.status === 'playing';
      if (playing && timer === undefined) timer = setInterval(tick, SAMPLE_MS);
      if (!playing && timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
    };
    const onStore = () => {
      align();
      tick();
    };
    align();
    tick();
    const unsubscribes = [
      usePlayerStore.subscribe(onStore),
      useSettingsStore.subscribe(tick),
      onTapeData(tick),
    ];
    return () => {
      if (timer !== undefined) clearInterval(timer);
      unsubscribes.forEach((fn) => fn());
    };
  }, [tick]);

  const cover = useCoverColors(snap.track?.artworkUrl, snap.track ? keyOf(snap.track) : '');
  const { ground, ink, pop } = cover;
  const colors = useMemo(() => ({ ground, ink, pop, deep: deepen(ground) }), [ground, ink, pop]);

  return { ...snap, colors };
}
