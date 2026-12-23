import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clockAt } from '../../components/tape/tapeMath';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import type { PlaybackState, SleepTimerState, Track } from '../../types';
import { toggleRoute } from '../data/actions';
import { buildRoute, musicUntil, onRoute, routeTimes } from '../data/route';
import type { PlaceEntry } from '../types';

const { say } = vi.hoisted(() => ({ say: vi.fn() }));
vi.mock('../store', () => ({ useHorizon: { getState: () => ({ say, searching: false }) } }));

const track = (id: string, durationMs = 60_000): Track => ({
  id,
  pluginId: 'p',
  title: `Song ${id}`,
  artists: ['Artist'],
  durationMs,
});

/** A player state paused at the start of its playing song (or of the queue when nothing plays). */
function playbackOf(queue: Track[], queueIndex?: number, currentTrack = queueIndex === undefined ? undefined : queue[queueIndex]): PlaybackState {
  return {
    status: 'paused',
    positionMs: 0,
    durationMs: currentTrack?.durationMs ?? 0,
    volume: 1,
    shuffle: false,
    repeatMode: 'off',
    queue,
    queueIndex,
    currentTrack,
  };
}

const setPlayback = (playback: PlaybackState) => usePlayerStore.setState({ playback });

const keysOf = (route: { key: string }[]) => route.map((e) => e.key);

describe('routeTimes', () => {
  it('writes the clock right for a route of many days', () => {
    vi.useFakeTimers({ now: new Date(2026, 0, 5, 14, 0) });
    setPlayback(playbackOf(Array.from({ length: 3000 }, (_, i) => track(`${i}`, 150_000)), 0));
    const times = routeTimes();
    expect(times[0]).toBe('Now');
    expect(times.slice(1).every((text, i) => text === clockAt((i + 1) * 150_000, 1))).toBe(true);
    vi.useRealTimers();
  });
});

describe('route', () => {
  it('knows a repeated song by itself, not by its key', () => {
    const [a, b, c] = [track('a'), track('b'), track('c')];
    const route = buildRoute([], playbackOf([a, b, a], 0));
    expect(onRoute(a, route)).toEqual({ current: true, queued: true });
    expect(onRoute(b, route)).toEqual({ current: false, queued: true });
    expect(onRoute(c, route)).toEqual({ current: false, queued: false });
    expect(onRoute(a, [])).toEqual({ current: false, queued: false });
  });

  it('gives repeats keys of their own, counted from the playing song', () => {
    const [a, b, c] = [track('a'), track('b'), track('c')];
    const route = buildRoute([], playbackOf([a, b, a, c], 0));
    expect(keysOf(route)).toEqual(['p:a', 'p:b', 'p:a#1', 'p:c']);
    expect(route.map((e) => e.index)).toEqual([0, 1, 2, 3]);

    const later = buildRoute([], playbackOf([a, b, a, c], 2));
    expect(keysOf(later)).toEqual(['p:a', 'p:c']);
    expect(later.map((e) => e.index)).toEqual([2, 3]);
  });

  it('is the queue from its start before anything plays, and the playing song alone without a queue', () => {
    const [a, b] = [track('a'), track('b')];
    expect(keysOf(buildRoute([], playbackOf([a, b])))).toEqual(['p:a', 'p:b']);
    const alone = buildRoute([], playbackOf([], undefined, a));
    expect(keysOf(alone)).toEqual(['p:a']);
    expect(alone[0].index).toBe(-1);
  });

  it('keeps the array and its entries while the queue and the place stay the same', () => {
    const [a, b, c, d] = [track('a'), track('b'), track('c'), track('d')];
    const first = buildRoute([], playbackOf([a, b, c], 1));
    const again = buildRoute(first, playbackOf([{ ...a }, { ...b }, { ...c }], 1));
    expect(again).toBe(first);

    const grown = buildRoute(first, playbackOf([a, b, c, d], 1));
    expect(grown).not.toBe(first);
    expect(grown[0]).toBe(first[0]);
    expect(keysOf(grown)).toEqual(['p:b', 'p:c', 'p:d']);
  });
});

describe('music until', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0));
    useSettingsStore.setState({ playbackSpeed: 1 });
  });
  afterEach(() => {
    vi.useRealTimers();
    usePlayerStore.setState({ sleepTimer: { mode: 'off' } });
  });

  const withSleep = (sleepTimer: SleepTimerState) => usePlayerStore.setState({ sleepTimer });

  it('is the end of the queue', () => {
    setPlayback(playbackOf([track('a'), track('b')], 0));
    expect(musicUntil()).toBe(clockAt(120_000, 1));
  });

  it('is the sleep timer when it ends earlier, and the end of the queue when it does not', () => {
    setPlayback(playbackOf([track('a'), track('b')], 0));
    withSleep({ mode: { minutes: 1 } });
    expect(musicUntil()).toBe(clockAt(60_000, 1));
    withSleep({ mode: { minutes: 5 } });
    expect(musicUntil()).toBe(clockAt(120_000, 1));
    withSleep({ mode: 'endOfTrack' });
    expect(musicUntil()).toBe(clockAt(60_000, 1));
  });

  it('is null when nothing is queued or the queue repeats', () => {
    setPlayback(playbackOf([]));
    expect(musicUntil()).toBeNull();
    setPlayback({ ...playbackOf([track('a')], 0), repeatMode: 'all' });
    expect(musicUntil()).toBeNull();
    setPlayback({ ...playbackOf([track('a')], 0), repeatMode: 'one' });
    expect(musicUntil()).toBeNull();
  });
});

describe('toggleRoute', () => {
  const entryOf = (t: Track): PlaceEntry => ({
    key: `${t.pluginId}:${t.id}`,
    item: { type: 'track', track: t },
    title: t.title,
    by: t.artists.join(', '),
    sign: '',
  });
  const enqueue = vi.fn(async (_track: Track) => {});
  const removeFromQueue = vi.fn(async (_index: number) => {});

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0));
    vi.clearAllMocks();
    useSettingsStore.setState({ playbackSpeed: 1 });
    usePlayerStore.setState({ enqueue, removeFromQueue, sleepTimer: { mode: 'off' } });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('takes off the last copy that waits in the route', async () => {
    const [a, b] = [track('a'), track('b')];
    setPlayback(playbackOf([a, b, a, b, a], 0));
    await toggleRoute(entryOf(a));
    expect(removeFromQueue).toHaveBeenCalledWith(4);
    expect(enqueue).not.toHaveBeenCalled();
    expect(say).toHaveBeenCalledWith('Took Song a off the route');
  });

  it('adds a song that does not wait in the route', async () => {
    const [a, c] = [track('a'), track('c')];
    setPlayback(playbackOf([a], 0));
    await toggleRoute(entryOf(c));
    expect(enqueue).toHaveBeenCalledWith(c);
    expect(say).toHaveBeenCalledWith(`Added. Music until ${clockAt(60_000, 1)}`);
  });
});
