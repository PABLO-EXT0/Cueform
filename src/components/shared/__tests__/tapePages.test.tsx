import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePlayerStore } from '../../../stores/usePlayerStore';
import { useToastStore } from '../../../stores/useToastStore';
import type { Track } from '../../../types';
import { PluginsPage } from '../../pages/PluginsPage';
import { fillTape, HomeHero } from '../HomeHero';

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

describe('home hero', () => {
  const enqueueMany = vi.fn(async (_tracks: Track[]) => {});
  const showToast = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    usePlayerStore.setState({ enqueueMany });
    useToastStore.setState({ showToast });
    setQueue([]);
  });

  // Static rendering reads the stores' initial state: nothing queued.
  it('says when nothing is queued', () => {
    expect(renderToStaticMarkup(<HomeHero pool={[]} />)).toContain('Nothing on the tape');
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

describe('plugins page', () => {
  it('shows every step of the path, also with no plugin for it', () => {
    const html = renderToStaticMarkup(<PluginsPage />);
    for (const step of ['Find songs', 'Get the audio', 'Show the words', 'Keep a record']) {
      expect(html).toContain(step);
    }
    expect(html.match(/Nothing here yet/g)).toHaveLength(4);
  });
});
