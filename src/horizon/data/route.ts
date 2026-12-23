import { useMemo, useRef } from 'react';
import { currentIndexOf, playheadMs } from '../../components/tape/playhead';
import { clockAt, layoutTape, sleepPoint } from '../../components/tape/tapeMath';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import type { PlaybackState, Track } from '../../types';
import { trackKey } from '../lands';
import type { PlaceEntry, QueueEntry } from '../types';

interface Plan {
  /** What the layout counts: the queue, or the playing song alone when the queue does not hold it. */
  tracks: Track[];
  /** Place of the playing song for the layout, -1 when nothing plays. */
  at: number;
  /** First song of the route. */
  from: number;
  /** Whether `tracks` is the player's queue (so entries have a queue index). */
  queued: boolean;
}

function planOf(p: PlaybackState): Plan {
  const index = currentIndexOf(p);
  if (index < 0 && p.currentTrack) return { tracks: [p.currentTrack], at: 0, from: 0, queued: false };
  return { tracks: p.queue, at: index, from: Math.max(0, index), queued: true };
}

function entryOf(track: Track, key: string): PlaceEntry {
  return {
    key,
    item: { type: 'track', track },
    title: track.title,
    by: track.artists.join(', '),
    artworkUrl: track.artworkUrl,
    sign: '',
  };
}

/**
 * The route for a player state. Returns `prev` when the songs and their places are the same, and reuses
 * each entry that is still there, so nothing redraws for a poll that changed nothing.
 */
export function buildRoute(prev: QueueEntry[], p: PlaybackState): QueueEntry[] {
  const { tracks, from, queued } = planOf(p);
  const counts = new Map<string, number>();
  const next: QueueEntry[] = [];
  for (let i = from; i < tracks.length; i += 1) {
    const track = tracks[i];
    const base = trackKey(track);
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    const key = seen === 0 ? base : `${base}#${seen}`;
    const index = queued ? i : -1;
    const old = prev[next.length];
    if (old && old.key === key && old.index === index && trackKey(old.track) === base) {
      next.push(old);
    } else {
      next.push({ key, index, entry: entryOf(track, key), track });
    }
  }
  if (next.length === prev.length && next.every((e, i) => e === prev[i])) return prev;
  return next;
}

/** The playing song and everything after it. */
export function useRoute(): QueueEntry[] {
  const playback = usePlayerStore((s) => s.playback);
  const last = useRef<QueueEntry[]>([]);
  return useMemo(() => {
    last.current = buildRoute(last.current, playback);
    return last.current;
  }, [playback]);
}

const speedNow = (): number => useSettingsStore.getState().playbackSpeed || 1;

const MINUTE = 60_000;
const minutes = new Map<number, string>();

/** `clockAt`, written out once per minute of the day: a long route asks for hundreds every second. */
function clockTime(ms: number, speed: number): string {
  const now = Date.now();
  const minute = Math.floor((now + ms / speed) / MINUTE);
  let text = minutes.get(minute);
  if (text === undefined) {
    if (minutes.size >= 3000) minutes.clear();
    text = clockAt(ms, speed, now);
    minutes.set(minute, text);
  }
  return text;
}

/** Clock time each of them starts, in the same order: "Now", "3:12 PM", ... */
export function routeTimes(): string[] {
  const p = usePlayerStore.getState().playback;
  const { tracks, at, from } = planOf(p);
  const layout = layoutTape(tracks, at, playheadMs(), p.durationMs);
  const speed = speedNow();
  const times: string[] = [];
  for (let i = from; i < tracks.length; i += 1) {
    times.push(i === from ? 'Now' : clockTime(layout.starts[i], speed));
  }
  return times;
}

/** When the music ends: "2:54 PM". Null when nothing is queued or it never ends (repeat). */
export function musicUntil(): string | null {
  const { playback, sleepTimer } = usePlayerStore.getState();
  const { tracks, at, from } = planOf(playback);
  if (from >= tracks.length) return null;
  const speed = speedNow();
  const layout = layoutTape(tracks, at, playheadMs(), playback.durationMs);
  const sleep = sleepPoint(sleepTimer, layout, at, speed);
  if (sleep !== null) return clockAt(Math.max(0, Math.min(layout.end, sleep)), speed);
  if (playback.repeatMode !== 'off') return null;
  return clockAt(layout.end, speed);
}
