import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePlayerStore } from '../../../stores/usePlayerStore';
import type { Track } from '../../../types';
import { insertAt } from '../tapeDrag';

const track = (id: string): Track => ({ id, pluginId: 'mock', title: id, artists: [], durationMs: 1000 });
const insertMany = vi.fn(async (_tracks: Track[], _index: number) => {});

beforeEach(() => {
  vi.clearAllMocks();
  usePlayerStore.setState({ insertMany });
});

describe('insertAt', () => {
  it('hands the songs and the gap to the player in one step', async () => {
    await insertAt([track('x'), track('y')], 2);
    expect(insertMany).toHaveBeenCalledTimes(1);
    expect(insertMany).toHaveBeenCalledWith([track('x'), track('y')], 2);
  });

  it('does nothing without songs', async () => {
    await insertAt([], 2);
    expect(insertMany).not.toHaveBeenCalled();
  });
});
