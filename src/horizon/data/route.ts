import { useMemo, useRef } from 'react';
import { currentIndexOf, playheadMs } from '../../components/tape/playhead';
import { clockAt, layoutTape, sleepPoint } from '../../components/tape/tapeMath';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import type { PlaybackState, Track } from '../../types';
import { entryOfTrack, trackKey } from '../lands';
import type { QueueEntry } from '../types';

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
      next.push({ key, index, entry: { ...entryOfTrack(track), key }, track });
    }
  }
  if (next.length === prev.length && next.every((e, i) => e === prev[i])) return prev;
  return next;
}

/** Whether a song is the first of the route, or waits in it. Asks for the song, because a repeat has another key in each list. */
export function onRoute(track: Track, route: QueueEntry[]): { current: boolean; queued: boolean } {
  const key = trackKey(track);
  return {
    current: route.length > 0 && trackKey(route[0].track) === key,
    queued: route.some((q, i) => i > 0 && trackKey(q.track) === key),
  };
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

const minutes = new Map<number, string>();

/** `clockAt`, written out once per minute of the day: a long route goes on for weeks and asks for thousands every second. */
function clockTime(ms: number, speed: number, now: number): string {
  const at = new Date(now + ms / speed);
  const minute = at.getHours() * 60 + at.getMinutes();
  let text = minutes.get(minute);
  if (text === undefined) {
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
  const now = Date.now();
  const times: string[] = [];
  for (let i = from; i < tracks.length; i += 1) {
    times.push(i === from ? 'Now' : clockTime(layout.starts[i], speed, now));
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
