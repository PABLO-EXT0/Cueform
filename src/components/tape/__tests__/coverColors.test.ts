import { describe, expect, it } from 'vitest';
import { colorsFromPixels, contrast, fallbackColors, pair } from '../coverColors';

type Rgb = [number, number, number];
const parse = (css: string) => css.match(/\d+/g)!.map(Number) as Rgb;
const reads = (c: { ground: string; ink: string }) => contrast(parse(c.ground), parse(c.ink));

/** Seeded, so a failing colour can be reproduced. */
function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 48271) % 2147483647;
    return s % 256;
  };
}

const pixels = (...runs: [Rgb, number, number?][]) =>
  new Uint8ClampedArray(runs.flatMap(([c, n, alpha = 255]) => Array.from({ length: n }, () => [...c, alpha]).flat()));

describe('pair', () => {
  it('always gives ink that reads on the ground', () => {
    const next = random(7);
    for (let i = 0; i < 5000; i += 1) {
      const main: Rgb = [next(), next(), next()];
      const second: Rgb = [next(), next(), next()];
      expect(reads(pair(main, second)), `main ${main} second ${second}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('holds for greys across the whole range', () => {
    for (let v = 0; v < 256; v += 1) {
      expect(reads(pair([v, v, v], [v, v, v]))).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('colorsFromPixels', () => {
  it('returns null when every pixel is see-through', () => {
    expect(colorsFromPixels(pixels([[200, 0, 0], 4, 0]))).toBeNull();
  });

  it('prefers colour over a larger black border', () => {
    const colors = colorsFromPixels(pixels([[0, 0, 0], 60], [[180, 30, 30], 40]))!;
    const [r, g, b] = parse(colors.ground);
    expect(r).toBeGreaterThan(g * 2);
    expect(r).toBeGreaterThan(b * 2);
    expect(reads(colors)).toBeGreaterThanOrEqual(4.5);
  });

  it('takes the accent from a clearly different colour', () => {
    const [r, , b] = parse(colorsFromPixels(pixels([[20, 40, 120], 80], [[240, 200, 40], 20]))!.pop);
    expect(r).toBeGreaterThan(b);
  });
});

describe('fallbackColors', () => {
  it('is the same every time for the same song and differs between songs', () => {
    expect(fallbackColors('mock:one')).toEqual(fallbackColors('mock:one'));
    expect(fallbackColors('mock:one')).not.toEqual(fallbackColors('mock:two'));
  });

  it('reads for any seed', () => {
    for (let i = 0; i < 720; i += 1) {
      expect(reads(fallbackColors(`song ${i}`))).toBeGreaterThanOrEqual(4.5);
    }
  });
});
