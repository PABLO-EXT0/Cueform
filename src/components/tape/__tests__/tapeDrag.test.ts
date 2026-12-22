import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePlayerStore } from '../../../stores/usePlayerStore';
import type { Track } from '../../../types';
import { insertAt } from '../tapeDrag';

const track = (id: string): Track => ({ id, pluginId: 'mock', title: id, artists: [], durationMs: 1000 });

const ids = () => usePlayerStore.getState().playback.queue.map((t) => t.id);
const setQueue = (queue: Track[]) => usePlayerStore.setState((s) => ({ playback: { ...s.playback, queue } }));

const enqueueMany = vi.fn(async (tracks: Track[]) => {
  // Like the engine, leaves out songs that are already queued.
  const queue = usePlayerStore.getState().playback.queue;
  setQueue([...queue, ...tracks.filter((t) => !queue.some((q) => q.id === t.id))]);
});
const playNextMany = vi.fn(async (_tracks: Track[]) => {});
const reorderQueue = vi.fn(async (from: number, to: number) => {
  const queue = [...usePlayerStore.getState().playback.queue];
  queue.splice(to, 0, ...queue.splice(from, 1));
  setQueue(queue);
});

beforeEach(() => {
  vi.clearAllMocks();
  usePlayerStore.setState((s) => ({
    enqueueMany,
    playNextMany,
    reorderQueue,
    playback: { ...s.playback, queue: ['a', 'b', 'c', 'd'].map(track), queueIndex: 0 },
  }));
});

describe('insertAt', () => {
  it('plays next when dropped right after the playing song', async () => {
    await insertAt([track('x')], 1);
    expect(playNextMany).toHaveBeenCalledWith([track('x')]);
    expect(enqueueMany).not.toHaveBeenCalled();
  });

  it('adds to the end without moving anything', async () => {
    await insertAt([track('x'), track('y')], 4);
    expect(enqueueMany).toHaveBeenCalledTimes(1);
    expect(reorderQueue).not.toHaveBeenCalled();
    expect(ids()).toEqual(['a', 'b', 'c', 'd', 'x', 'y']);
  });

  it('keeps the dropped songs in order in the middle', async () => {
    await insertAt([track('x'), track('y'), track('z')], 2);
    expect(ids()).toEqual(['a', 'b', 'x', 'y', 'z', 'c', 'd']);
  });

  it('moves only the songs that really arrived', async () => {
    await insertAt([track('x'), track('b'), track('y')], 2);
    expect(reorderQueue).toHaveBeenCalledTimes(2);
    expect(ids()).toEqual(['a', 'b', 'x', 'y', 'c', 'd']);
  });

  it('moves nothing when every song was skipped', async () => {
    await insertAt([track('c')], 2);
    expect(reorderQueue).not.toHaveBeenCalled();
    expect(ids()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('starts an empty queue', async () => {
    usePlayerStore.setState((s) => ({ playback: { ...s.playback, queue: [], queueIndex: undefined } }));
    await insertAt([track('x')], 0);
    expect(playNextMany).not.toHaveBeenCalled();
    expect(ids()).toEqual(['x']);
  });

  it('does nothing without songs', async () => {
    await insertAt([], 2);
    expect(enqueueMany).not.toHaveBeenCalled();
    expect(playNextMany).not.toHaveBeenCalled();
  });
});
