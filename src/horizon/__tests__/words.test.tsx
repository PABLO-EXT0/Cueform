import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { LyricLine, Track } from '../../types';
import type { QueueEntry } from '../types';
import { wordsAt } from '../ui/Words';
import { RouteList } from '../ui/RoutePanel';

// The store module is still an outline; these tests only need the markup and the timing.
vi.mock('../store', () => ({
  useView: () => ({ view: 'route', page: null }),
  useHorizon: (select: (s: { openPage: () => void }) => unknown) => select({ openPage: () => undefined }),
}));

describe('wordsAt', () => {
  // Three words: 3 * 450 + 600 = 1950 ms to sing, then 3.5 s more while nothing else comes.
  const lines: LyricLine[] = [
    { timeMs: 1000, text: 'hello big world' },
    { timeMs: 10_000, text: 'next line here' },
  ];

  it('shows nothing before the first line', () => {
    expect(wordsAt(lines, 500).line).toBe(-1);
  });

  it('starts a line with no words sung', () => {
    expect(wordsAt(lines, 1000)).toEqual({ line: 0, sung: 0 });
  });

  it('shows nothing between lines when the next one is far away', () => {
    expect(wordsAt(lines, 6000).line).toBe(0);
    expect(wordsAt(lines, 7000).line).toBe(-1);
    expect(wordsAt(lines, 10_000).line).toBe(1);
  });

  it('moves on to a near next line exactly when it starts', () => {
    const near: LyricLine[] = [
      { timeMs: 0, text: 'a b' },
      { timeMs: 1000, text: 'c d' },
    ];
    expect(wordsAt(near, 999).line).toBe(0);
    expect(wordsAt(near, 1000).line).toBe(1);
  });

  it('clears the sky for an empty line or a music note', () => {
    const gaps: LyricLine[] = [
      { timeMs: 0, text: 'a b' },
      { timeMs: 5000, text: '' },
      { timeMs: 9000, text: '♪' },
    ];
    expect(wordsAt(gaps, 5000).line).toBe(-1);
    expect(wordsAt(gaps, 9500).line).toBe(-1);
  });

  it('sings the words one after another and all of them by the end of the line', () => {
    let last = 0;
    for (let ms = 1000; ms < 2950; ms += 50) {
      const { sung } = wordsAt(lines, ms);
      expect(sung).toBeGreaterThanOrEqual(last);
      last = sung;
    }
    expect(last).toBe(3);
    expect(wordsAt(lines, 2950)).toEqual({ line: 0, sung: 3 });
  });

  it('counts long words for more of the line', () => {
    // Weights 3 and 17 of 20: at 40 % of the line both words are sung, where counting words would give one.
    const weighted: LyricLine[] = [{ timeMs: 0, text: 'x yyyyyyyyyyyyyyy' }];
    expect(wordsAt(weighted, 600).sung).toBe(2);
  });
});

function entry(i: number, title: string, by = 'Artist'): QueueEntry {
  return {
    key: `k${i}`,
    index: i,
    entry: { key: `k${i}`, item: { type: 'track', track: {} as Track }, title, by, sign: '' },
    track: {} as Track,
  };
}

const buttonTag = (html: string, label: string): string => html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0] ?? '';

describe('RouteList', () => {
  const noop = () => undefined;
  const props = { times: ['Now', '3:12 PM'], onPlay: noop, onMove: noop, onRemove: noop };

  it('names each row and its buttons', () => {
    const html = renderToStaticMarkup(<RouteList {...props} route={[entry(4, 'Glass'), entry(5, 'Halden')]} />);
    expect(html).toContain('Play Glass');
    expect(html).toContain('Move Halden earlier');
    expect(html).toContain('Move Halden later');
    expect(html).toContain('Take Halden off the route');
    expect(html).toContain('3:12 PM');
  });

  it('shows at most 60 rows', () => {
    const route = Array.from({ length: 75 }, (_, i) => entry(i, `Song ${i}`));
    const html = renderToStaticMarkup(<RouteList {...props} route={route} />);
    expect(html.match(/class="hz-route-row"/g)).toHaveLength(60);
  });

  it('does not move the playing song or take it off the route', () => {
    const html = renderToStaticMarkup(<RouteList {...props} route={[entry(0, 'Now playing'), entry(1, 'Next')]} />);
    expect(buttonTag(html, 'Take Now playing off the route')).toContain('disabled');
    expect(buttonTag(html, 'Move Next earlier')).toContain('disabled');
    expect(buttonTag(html, 'Move Next later')).toContain('disabled');
    expect(buttonTag(html, 'Play Next')).not.toContain('disabled');
  });
});
