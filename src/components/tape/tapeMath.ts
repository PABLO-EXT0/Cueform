import type { LyricLine, RepeatMode, SleepTimerState, Track } from '../../types';

// Pure helpers for the tape. Times are milliseconds of music, relative to the playhead (0 = now).

/** Length used for a song whose real length is unknown, so it still gets a block on the tape. */
export const UNKNOWN_LENGTH_MS = 180_000;

export const lengthOf = (track: Track): number => (track.durationMs > 0 ? track.durationMs : UNKNOWN_LENGTH_MS);

export interface TapeLayout {
  /** Start of every queue entry relative to now. Played songs are negative. */
  starts: number[];
  lengths: number[];
  /** Where the last song ends. */
  end: number;
}

/** Lays the queue out in time around the playing song. `index` may be -1 when nothing plays. */
export function layoutTape(queue: Track[], index: number, positionMs: number, currentLengthMs = 0): TapeLayout {
  const lengths = queue.map(lengthOf);
  const at = Math.min(Math.max(index, 0), Math.max(0, queue.length - 1));
  if (index >= 0 && index < queue.length && currentLengthMs > 0) {
    lengths[index] = currentLengthMs;
  }
  const starts: number[] = new Array(queue.length);
  let t = index >= 0 ? -positionMs : 0;
  for (let i = at; i < queue.length; i += 1) {
    starts[i] = t;
    t += lengths[i];
  }
  const end = queue.length > 0 ? t : 0;
  t = index >= 0 ? -positionMs : 0;
  for (let i = at - 1; i >= 0; i -= 1) {
    t -= lengths[i];
    starts[i] = t;
  }
  return { starts, lengths, end };
}

/** Song under a point in time, and how far into it the point is. */
export function songAt(layout: TapeLayout, ms: number): { index: number; intoMs: number } | null {
  for (let i = 0; i < layout.starts.length; i += 1) {
    if (ms >= layout.starts[i] && ms < layout.starts[i] + layout.lengths[i]) {
      return { index: i, intoMs: ms - layout.starts[i] };
    }
  }
  return null;
}

/** Queue index a song dropped at `ms` would get: never before the playing song. */
export function dropIndex(layout: TapeLayout, currentIndex: number, ms: number): number {
  for (let i = currentIndex + 1; i < layout.starts.length; i += 1) {
    if (ms < layout.starts[i] + layout.lengths[i] / 2) {
      return i;
    }
  }
  return layout.starts.length;
}

/** `to` for a reorder when the song at `from` is dropped into gap `gap` (counted before it is lifted out). */
export function reorderTarget(from: number, gap: number): number {
  return from < gap ? gap - 1 : gap;
}

/** Point on the tape where the sleep timer pauses the music, or null when it is off. */
export function sleepPoint(timer: SleepTimerState, layout: TapeLayout, index: number, speed: number): number | null {
  if (timer.mode === 'off') {
    return null;
  }
  if (timer.mode === 'endOfTrack') {
    return index >= 0 && index < layout.starts.length ? layout.starts[index] + layout.lengths[index] : null;
  }
  const seconds = timer.remainingSeconds ?? timer.mode.minutes * 60;
  return seconds * 1000 * speed;
}

/** Minutes for a sleep timer dropped at `ms` on the tape. */
export function sleepMinutesAt(ms: number, speed: number): number {
  return Math.min(720, Math.max(1, Math.round(ms / speed / 60_000)));
}

/** Clock time of a point on the tape. */
export function clockAt(ms: number, speed: number, now: number = Date.now(), seconds = false): string {
  return new Date(now + ms / (speed > 0 ? speed : 1)).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
    second: seconds ? '2-digit' : undefined,
  });
}

/** "40 min" / "1 h 5 min". */
export function formatSpan(ms: number): string {
  const mins = Math.max(0, Math.round(ms / 60_000));
  const h = Math.floor(mins / 60);
  return h > 0 ? `${h} h ${mins % 60} min` : `${mins} min`;
}

/** What happens after the last song, in words. */
export function afterTheEnd(repeat: RepeatMode, autoplay: boolean): string {
  if (repeat === 'one') return 'This song keeps repeating';
  if (repeat === 'all') return 'Then the queue starts again';
  return autoplay ? 'Then similar songs keep playing' : 'The music stops here';
}

/** Spacing in seconds of the clock marks, for `pxPerSec` pixels per second of music. */
export function rulerStep(pxPerSec: number): number {
  return [15, 30, 60, 300, 600, 900, 1800].find((s) => s * pxPerSec > 84) ?? 3600;
}

/**
 * Smooth playhead between the once-a-second state updates. Differences up to 400 ms are eased in
 * (30% a step) so the tape never jitters; bigger ones (a seek, a stall) are followed at once.
 */
export function nextAnchor(predictedMs: number, reportedMs: number): number {
  const off = reportedMs - predictedMs;
  if (Math.abs(off) > 400) return reportedMs;
  return predictedMs + off * 0.3;
}

/** Clear space kept between a lyric line and the next one in the same row, in px. */
export const WORD_GAP_PX = 18;

export interface WordSlot {
  /** Index in the original lines array. */
  index: number;
  row: 0 | 1;
  /** Where the line starts, px from the song start. */
  atPx: number;
  /** Px a line may use before the next line in its row starts. Infinity for the last two. */
  roomPx: number;
}

/**
 * Places every non-blank lyric line in one of two rows, alternating by position among the
 * non-blank lines, so a row never holds two lines that overlap.
 */
export function placeWords(lines: LyricLine[], pps: number): WordSlot[] {
  const live: number[] = [];
  lines.forEach((line, index) => {
    if (line.text.trim()) live.push(index);
  });
  return live.map((index, k) => {
    const atPx = (lines[index].timeMs / 1000) * pps;
    const next = live[k + 2];
    const roomPx = next === undefined ? Infinity : (lines[next].timeMs / 1000) * pps - atPx - WORD_GAP_PX;
    return { index, row: (k % 2) as 0 | 1, atPx, roomPx };
  });
}

/** Cuts a sorted list of songs to about `needMs` of music. */
export function takeUntil(tracks: Track[], needMs: number): Track[] {
  const out: Track[] = [];
  let sum = 0;
  for (const t of tracks) {
    if (sum >= needMs) break;
    out.push(t);
    sum += lengthOf(t);
  }
  return out;
}
