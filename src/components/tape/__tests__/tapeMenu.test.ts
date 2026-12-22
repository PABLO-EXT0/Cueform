import { expect, it, vi } from 'vitest';
import { usePlayerStore } from '../../../stores/usePlayerStore';
import { playFromMenu } from '../../shared/TrackContextMenu';

it('plays the queue place the menu was opened on, not the first copy of the song', () => {
  const song = { id: 'a', pluginId: 'p', title: 'Twice', artists: ['X'], durationMs: 1000 };
  const play = vi.fn();
  const playIndex = vi.fn();
  usePlayerStore.setState((s) => ({
    play,
    playIndex,
    playback: { ...s.playback, queue: [song, { ...song }] },
  }));

  playFromMenu(song, 1);
  expect(playIndex).toHaveBeenCalledWith(1);
  expect(play).not.toHaveBeenCalled();

  // Opened elsewhere, or the queue moved on: play the song itself.
  playFromMenu(song, null);
  playFromMenu({ ...song, id: 'b' }, 1);
  expect(play).toHaveBeenCalledTimes(2);
});
