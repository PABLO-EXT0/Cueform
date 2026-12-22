import { describe, expect, it } from 'vitest';
import { presetFor, useEqualizer } from '../../shared/useEqualizer';
import { bandAt, EQ_PAD, gainAtY, yForGain } from '../eqCurve';
import { activeLineIndex } from '../lyricsLines';

describe('equalizer curve', () => {
  it('picks the column under the pointer, clamped at the edges', () => {
    expect(bandAt(-20, 500)).toBe(0);
    expect(bandAt(250, 500)).toBe(2);
    expect(bandAt(900, 500)).toBe(4);
  });

  it('maps height to gain in half steps and back', () => {
    expect(gainAtY(EQ_PAD, 232)).toBe(12);
    expect(gainAtY(116, 232)).toBe(0);
    expect(gainAtY(999, 232)).toBe(-12);
    expect(gainAtY(yForGain(3.5, 232), 232)).toBe(3.5);
  });

  it('shares gains through the bridge and names the matching preset', () => {
    useEqualizer.getState().applyPreset('Rock');
    expect(presetFor(useEqualizer.getState().bands)).toBe('Rock');
    useEqualizer.getState().setBand(0, 40);
    expect(useEqualizer.getState().bands[0]).toBe(12);
    expect(presetFor(useEqualizer.getState().bands)).toBeUndefined();
  });
});

describe('activeLineIndex', () => {
  const lines = [
    { timeMs: 1000, text: 'a' },
    { timeMs: 2000, text: 'b' },
  ];
  it('is -1 before the first line and holds the last one', () => {
    expect(activeLineIndex(lines, 0)).toBe(-1);
    expect(activeLineIndex(lines, 1000)).toBe(0);
    expect(activeLineIndex(lines, 5000)).toBe(1);
    expect(activeLineIndex([], 5000)).toBe(-1);
  });
});
