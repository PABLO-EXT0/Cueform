import { beforeEach, describe, expect, it } from 'vitest';
import type { PlaybackState, Track } from '../../types';
import { installLocalMock } from '../localMock';

type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<PlaybackState>;
let invoke: Invoke;

const track = (id: string): Track => ({ id, pluginId: 'mock', title: id, artists: [], durationMs: 100_000 });
const ids = (s: PlaybackState) => s.queue.map((t) => t.id);
const letters = 'abcdefghijklmn'.split('');
const start = (queue: string[], id = queue[0]) =>
  invoke('play_track', { track: track(id), queue: queue.map(track) });

beforeEach(() => {
  const host: Record<string, unknown> = {};
  (globalThis as { window?: unknown }).window = host;
  installLocalMock();
  invoke = (host.__TAURI_INTERNALS__ as { invoke: Invoke }).invoke;
});

describe('local mock shuffle', () => {
  it('shuffles what is coming and restores it, with duplicates, additions and removals', async () => {
    await start(['a', 'b', 'x', 'c', 'x', 'd']);
    const on = await invoke('toggle_shuffle');
    expect(on.queue[0].id).toBe('a');
    await invoke('play_next', { track: track('next') });
    const added = await invoke('enqueue_track', { track: track('end') });
    await invoke('remove_from_queue', { index: ids(added).indexOf('c') });
    await invoke('reorder_queue', { fromIndex: 2, toIndex: 5 });
    const off = await invoke('toggle_shuffle');
    expect(ids(off)).toEqual(['a', 'next', 'b', 'x', 'x', 'd', 'end']);
    expect(off.queueIndex).toBe(0);
  });

  it('starts a new queue with the picked song first', async () => {
    await invoke('toggle_shuffle');
    const state = await start(letters, 'f');
    expect(state.queueIndex).toBe(0);
    expect(state.queue[0].id).toBe('f');
    expect(ids(state)).not.toEqual(['f', ...letters.filter((l) => l !== 'f')]);
    expect(ids(await invoke('toggle_shuffle'))).toEqual(letters);
  });

  it('reshuffles at the wrap of repeat all without replaying the last song', async () => {
    await start(['a', 'b', 'c']);
    await invoke('set_repeat_mode', { repeatMode: 'all' });
    await invoke('toggle_shuffle');
    for (let i = 0; i < 20; i += 1) {
      await invoke('next_track');
      const last = await invoke('next_track');
      const wrapped = await invoke('next_track');
      expect(wrapped.queueIndex).toBe(0);
      expect(wrapped.currentTrack?.id).not.toBe(last.currentTrack?.id);
    }
  });

  it('plays the second copy by index and rejects a stale one', async () => {
    await start(['x', 'a', 'x']);
    const state = await invoke('play_queue_index', { index: 2, pluginId: 'mock', trackId: 'x' });
    expect(state.queueIndex).toBe(2);
    await expect(invoke('play_queue_index', { index: 1, pluginId: 'mock', trackId: 'x' })).rejects.toThrow('stale');
  });

  it('refuses to edit a place that now holds another song', async () => {
    await start(['a', 'b', 'c']);
    const expected = { expectedPluginId: 'mock', expectedTrackId: 'c' };
    await expect(invoke('remove_from_queue', { index: 1, ...expected })).rejects.toThrow('stale');
    await expect(invoke('reorder_queue', { fromIndex: 1, toIndex: 2, ...expected })).rejects.toThrow('stale');
    expect(ids(await invoke('remove_from_queue', { index: 2, ...expected }))).toEqual(['a', 'b']);
  });

  it('inserts after the playing song at the earliest', async () => {
    await start(['a', 'b', 'c'], 'b');
    expect(ids(await invoke('insert_tracks', { tracks: [track('x')], index: 0 }))).toEqual(['a', 'b', 'x', 'c']);
    expect(ids(await invoke('insert_tracks', { tracks: [track('y')], index: 99 }))).toEqual(['a', 'b', 'x', 'c', 'y']);
  });
});
