import { describe, expect, it } from 'vitest';
import type { LyricLine, SleepTimerState, Track } from '../../../types';
import {
  UNKNOWN_LENGTH_MS,
  afterTheEnd,
  dropIndex,
  formatSpan,
  layoutTape,
  nextAnchor,
  placeWords,
  reorderTarget,
  rulerStep,
  sleepMinutesAt,
  sleepPoint,
  songAt,
  takeUntil,
} from '../tapeMath';

const track = (id: string, durationMs: number): Track => ({ id, pluginId: 'mock', title: id, artists: [], durationMs });
const queue = [track('a', 100_000), track('b', 200_000), track('c', 0)];

describe('layoutTape', () => {
  it('puts the playing song around now, earlier songs before it', () => {
    expect(layoutTape(queue, 1, 50_000)).toEqual({
      starts: [-150_000, -50_000, 150_000],
      lengths: [100_000, 200_000, UNKNOWN_LENGTH_MS],
      end: 150_000 + UNKNOWN_LENGTH_MS,
    });
  });

  it('uses the player length for the playing song only', () => {
    expect(layoutTape(queue, 1, 0, 210_000).lengths).toEqual([100_000, 210_000, UNKNOWN_LENGTH_MS]);
  });

  it('starts the queue at now when nothing plays', () => {
    const layout = layoutTape(queue, -1, 9_000, 1);
    expect(layout.starts).toEqual([0, 100_000, 300_000]);
    expect(layout.lengths[0]).toBe(100_000);
  });

  it('handles an empty queue', () => {
    expect(layoutTape([], -1, 0)).toEqual({ starts: [], lengths: [], end: 0 });
  });
});

describe('positions on the tape', () => {
  const layout = layoutTape(queue, 0, 0);

  it('finds the song under a point, start included and end excluded', () => {
    expect(songAt(layout, 0)).toEqual({ index: 0, intoMs: 0 });
    expect(songAt(layout, 100_000)).toEqual({ index: 1, intoMs: 0 });
    expect(songAt(layout, -1)).toBeNull();
    expect(songAt(layout, layout.end)).toBeNull();
  });

  it('drops after the playing song, splitting at the middle of each song', () => {
    expect(dropIndex(layout, 0, -5_000)).toBe(1);
    expect(dropIndex(layout, 0, 199_999)).toBe(1);
    expect(dropIndex(layout, 0, 200_000)).toBe(2);
    expect(dropIndex(layout, 0, 10_000_000)).toBe(3);
  });

  it('accounts for the lifted song when reordering', () => {
    expect(reorderTarget(1, 4)).toBe(3);
    expect(reorderTarget(4, 1)).toBe(1);
    expect(reorderTarget(2, 2)).toBe(2);
    expect(reorderTarget(2, 3)).toBe(2);
  });
});

describe('sleep timer', () => {
  const layout = layoutTape(queue, 1, 50_000);
  const timer = (mode: SleepTimerState['mode'], remainingSeconds?: number): SleepTimerState => ({
    mode,
    remainingSeconds,
  });

  it('has no point when off', () => {
    expect(sleepPoint(timer('off'), layout, 1, 1)).toBeNull();
  });

  it('sits at the end of the playing song', () => {
    expect(sleepPoint(timer('endOfTrack'), layout, 1, 1.5)).toBe(150_000);
    expect(sleepPoint(timer('endOfTrack'), layout, -1, 1)).toBeNull();
    expect(sleepPoint(timer('endOfTrack'), layout, 3, 1)).toBeNull();
  });

  it('turns clock time into music time for timed modes', () => {
    expect(sleepPoint(timer({ minutes: 10 }, 90), layout, 1, 2)).toBe(180_000);
    expect(sleepPoint(timer({ minutes: 10 }), layout, 1, 1)).toBe(600_000);
  });

  it('turns a drop point back into minutes within 1 to 720', () => {
    expect(sleepMinutesAt(600_000, 1)).toBe(10);
    expect(sleepMinutesAt(600_000, 2)).toBe(5);
    expect(sleepMinutesAt(-60_000, 1)).toBe(1);
    expect(sleepMinutesAt(100_000_000, 1)).toBe(720);
  });
});

describe('words and marks', () => {
  it('formats spans', () => {
    expect(formatSpan(-5)).toBe('0 min');
    expect(formatSpan(40 * 60_000)).toBe('40 min');
    expect(formatSpan(65 * 60_000)).toBe('1 h 5 min');
    expect(formatSpan(59.6 * 60_000)).toBe('1 h 0 min');
  });

  it('keeps clock marks more than 84px apart', () => {
    expect(rulerStep(10)).toBe(15);
    expect(rulerStep(2)).toBe(60);
    expect(rulerStep(0.1)).toBe(900);
    expect(rulerStep(0.001)).toBe(3600);
  });

  it('says what follows the last song', () => {
    expect(afterTheEnd('one', true)).toBe('This song keeps repeating');
    expect(afterTheEnd('all', false)).toBe('Then the queue starts again');
    expect(afterTheEnd('off', true)).toBe('Then similar songs keep playing');
    expect(afterTheEnd('off', false)).toBe('The music stops here');
  });
});

describe('nextAnchor', () => {
  it('eases differences up to 400 ms by 30%', () => {
    expect(nextAnchor(10_000, 10_200)).toBeCloseTo(10_060);
    expect(nextAnchor(10_000, 9_700)).toBeCloseTo(9_910);
    expect(nextAnchor(10_000, 10_400)).toBeCloseTo(10_120);
  });

  it('follows bigger differences at once', () => {
    expect(nextAnchor(10_000, 10_500)).toBe(10_500);
    expect(nextAnchor(10_000, 9_000)).toBe(9_000);
    expect(nextAnchor(10_000, 0)).toBe(0);
  });
});

describe('placeWords', () => {
  const line = (timeMs: number, text = `line ${timeMs}`): LyricLine => ({ timeMs, text });
  const dense = Array.from({ length: 12 }, (_, k) => line(k * 1000));

  it('keeps every non-blank line, even when they are packed together', () => {
    const slots = placeWords(dense, 56);
    expect(slots.map((s) => s.index)).toEqual(dense.map((_, k) => k));
  });

  it('alternates rows by position among the non-blank lines', () => {
    const lines = [line(0), line(500, ''), line(1000), line(2000, '  '), line(3000)];
    expect(placeWords(lines, 10).map((s) => s.row)).toEqual([0, 1, 0]);
  });

  it('leaves room that never reaches the next line in the same row', () => {
    const slots = placeWords(dense, 56);
    slots.forEach((s, k) => {
      const next = slots[k + 2];
      if (next === undefined) return;
      expect(s.atPx + s.roomPx).toBeLessThanOrEqual(next.atPx - 18 + 1e-9);
    });
  });

  it('skips blank lines but keeps their original index', () => {
    const lines = [line(0, ''), line(1000), line(2000, ''), line(3000)];
    expect(placeWords(lines, 10)).toEqual([
      { index: 1, row: 0, atPx: 10, roomPx: Infinity },
      { index: 3, row: 1, atPx: 30, roomPx: Infinity },
    ]);
  });

  it('gives the last two lines unlimited room and places px from the song start', () => {
    const slots = placeWords([line(0), line(4000), line(8000)], 5);
    expect(slots[0]).toEqual({ index: 0, row: 0, atPx: 0, roomPx: 40 - 18 });
    expect(slots[1]).toEqual({ index: 1, row: 1, atPx: 20, roomPx: Infinity });
    expect(slots[2].roomPx).toBe(Infinity);
  });

  it('returns nothing for no lines', () => {
    expect(placeWords([], 10)).toEqual([]);
  });
});

describe('takeUntil', () => {
  it('takes songs until there is enough music', () => {
    expect(takeUntil(queue, 0)).toEqual([]);
    expect(takeUntil(queue, 100_000).map((t) => t.id)).toEqual(['a']);
    expect(takeUntil(queue, 100_001).map((t) => t.id)).toEqual(['a', 'b']);
    expect(takeUntil(queue, 10_000_000)).toHaveLength(3);
  });
});
