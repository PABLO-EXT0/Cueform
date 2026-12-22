import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '../../../types';

const getWaveform = vi.fn<(pluginId: string, trackId: string) => Promise<number[] | null>>();
let ready: (p: { pluginId: string; trackId: string }) => void = () => {};

vi.mock('../../../services/tauri', () => ({
  isTauriRuntime: () => true,
  getTrackLyrics: vi.fn(),
  getWaveform: (p: string, t: string) => getWaveform(p, t),
  listenTauriEvent: async (_event: string, handler: typeof ready) => {
    ready = handler;
    return () => {};
  },
}));

const track = (id: string) => ({ id, pluginId: 'p', title: id, artists: [], durationMs: 1000 }) as unknown as Track;
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('waveOf', () => {
  beforeEach(() => getWaveform.mockReset());

  it('keeps the drawn shape until the song has been measured, then uses the measurement', async () => {
    const { waveOf, onTapeData, WAVE_POINTS } = await import('../tapeData');
    const redraw = vi.fn();
    onTapeData(redraw);
    getWaveform.mockResolvedValueOnce(null);

    const drawn = waveOf(track('a'));
    expect(drawn).toHaveLength(WAVE_POINTS);
    await settle();
    expect(waveOf(track('a'))).toBe(drawn);
    expect(getWaveform).toHaveBeenCalledTimes(1);

    getWaveform.mockResolvedValueOnce([0, 255, 51]);
    ready({ pluginId: 'p', trackId: 'a' });
    expect(redraw).toHaveBeenCalled();
    waveOf(track('a'));
    await settle();
    expect(waveOf(track('a'))).toEqual([0.06, 1, 0.2]);
    expect(getWaveform).toHaveBeenCalledTimes(2);
  });

  it('falls back when the backend cannot answer', async () => {
    const { waveOf, WAVE_POINTS } = await import('../tapeData');
    getWaveform.mockRejectedValueOnce(new Error('no command'));
    expect(waveOf(track('b'))).toHaveLength(WAVE_POINTS);
    await settle();
    expect(waveOf(track('b'))).toHaveLength(WAVE_POINTS);
    expect(getWaveform).toHaveBeenCalledTimes(1);
  });
});
