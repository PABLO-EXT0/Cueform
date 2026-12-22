import { describe, expect, it } from 'vitest';
import type { LyricLine } from '../../../types';
import { lineAt, sungPart, stopsLabel, waitLabel } from '../useSongTape';

const lines: LyricLine[] = [
  { timeMs: 1000, text: 'one two three' },
  { timeMs: 5000, text: 'four' },
  { timeMs: 5000, text: 'duplicate time' },
  { timeMs: 20_000, text: 'last line of the song here' },
];

describe('lineAt', () => {
  it('is -1 before the first line', () => {
    expect(lineAt(lines, 0)).toBe(-1);
    expect(lineAt([], 10)).toBe(-1);
  });

  it('is the last line that has started', () => {
    expect(lineAt(lines, 1000)).toBe(0);
    expect(lineAt(lines, 4999)).toBe(0);
    expect(lineAt(lines, 5000)).toBe(2);
    expect(lineAt(lines, 19_999)).toBe(2);
    expect(lineAt(lines, 99_999)).toBe(3);
  });
});

describe('sungPart', () => {
  it('is 0 before a line starts and clamps to 1 after it ends', () => {
    expect(sungPart(lines, 0, 500)).toBe(0);
    expect(sungPart(lines, 0, 1_000_000)).toBe(1);
  });

  it('uses the words-based length when it is shorter than the gap', () => {
    // 3 words: 3 * 450 + 600 = 1950 ms, well under the 4000 ms gap to the next line.
    expect(sungPart(lines, 0, 1000 + 975)).toBeCloseTo(0.5, 5);
  });

  it('uses the gap to the next line when it is shorter than the words-based length', () => {
    // "four" is 1 word: 1050 ms, but the gap to the duplicate-time line is 0, so the line is done at once.
    expect(sungPart(lines, 1, 5000)).toBe(1);
    // "duplicate time" -> next line 15000 ms away, words-based 2 * 450 + 600 = 1500 ms.
    expect(sungPart(lines, 2, 5000 + 750)).toBeCloseTo(0.5, 5);
  });

  it('gives the last line its words-based length', () => {
    // 6 words: 6 * 450 + 600 = 3300 ms.
    expect(sungPart(lines, 3, 20_000 + 1650)).toBeCloseTo(0.5, 5);
  });

  it('is 0 for a missing line', () => {
    expect(sungPart(lines, 9, 1000)).toBe(0);
  });
});

describe('labels', () => {
  it('shows the wait as m:ss', () => {
    expect(waitLabel(147_000)).toBe('in 2:27');
    expect(waitLabel(0)).toBe('in 0:00');
  });

  it('shows the clock time a sleep timer stops at', () => {
    const now = new Date(2026, 11, 22, 23, 0, 0).getTime();
    // 40 minutes of real time after 23:00 is 23:40.
    const label = stopsLabel(40 * 60_000, 1, now);
    expect(label.startsWith('Stops ')).toBe(true);
    expect(label).toContain('11:40');
  });

  it('takes the playback speed into account for the stop time', () => {
    const now = new Date(2026, 11, 22, 23, 0, 0).getTime();
    // 80 minutes of music at 2x is 40 minutes of real time.
    expect(stopsLabel(80 * 60_000, 2, now)).toContain('11:40');
  });
});
