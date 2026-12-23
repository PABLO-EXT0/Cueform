import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useToastStore } from '../../stores/useToastStore';
import type { Track } from '../../types';
import { fillTape } from '../data/fillTape';

const track = (id: string, durationMs = 600_000): Track => ({
  id,
  pluginId: 'p',
  title: id,
  artists: ['A'],
  durationMs,
});

const setQueue = (queue: Track[]) =>
  usePlayerStore.setState((s) => ({
    playback: { ...s.playback, queue, queueIndex: undefined, currentTrack: undefined, repeatMode: 'off' },
  }));

describe('fillTape', () => {
  const enqueueMany = vi.fn(async (_tracks: Track[]) => {});
  const showToast = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    usePlayerStore.setState({ enqueueMany });
    useToastStore.setState({ showToast });
    setQueue([]);
  });

  it('adds only songs that are not queued, up to the time asked for', async () => {
    setQueue([track('a')]);
    await fillTape([track('a'), track('b'), track('b'), track('c'), track('d'), track('e')], 30 * 60_000);
    expect(enqueueMany.mock.calls[0][0].map((t) => t.id)).toEqual(['b', 'c', 'd']);
    expect(showToast).toHaveBeenCalledWith('Added 3 songs');
  });

  it('says so when there is not enough to add', async () => {
    await fillTape([track('b')], 30 * 60_000);
    expect(showToast).toHaveBeenCalledWith('Only found 1 song to add');
  });
});
