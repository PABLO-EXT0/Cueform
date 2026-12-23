import { describe, expect, it } from 'vitest';
import { blend, css, light, parseColor } from '../color';
import { landColors, mixLandColors } from '../palette';
import { CELLS, crest, lookOf, roughOf } from '../terrain';
import { computeLayout, computeRows, rowY, WIDE_FROM } from '../layout';
import { contrast, pair } from '../../components/tape/coverColors';
import { hash } from '../math';
import type { Inset, Layout, LandColors, SkylineKind } from '../types';

const KINDS: SkylineKind[] = ['hills', 'dunes', 'peaks', 'blocks', 'spires', 'waves', 'flats'];
const NO_INSET: Inset = { top: 0, bottom: 0 };

const covers = {
  dark: pair([20, 24, 40], [200, 80, 60]),
  light: pair([240, 236, 220], [30, 90, 200]),
  mid: pair([128, 128, 128], [255, 200, 0]),
  greyMid: pair([118, 118, 118], [90, 200, 120]),
  saturated: pair([230, 20, 140], [20, 230, 200]),
};

const ordered = (L: Layout) => {
  const [s0, s1, s2] = L.strips;
  expect(L.cloudsLand).toBeLessThan(L.horizon);
  expect(L.horizon).toBeLessThan(L.front);
  expect(L.front).toBeLessThanOrEqual(L.h - 84);
  expect(L.cloudsSong + 60).toBeLessThan(L.songLine);
  expect(L.songLine).toBeLessThan(s0.y);
  expect(s0.y).toBeLessThan(s1.y);
  expect(s1.y).toBeLessThan(s2.y);
  expect(s2.y + 92).toBeLessThanOrEqual(L.h);
};

describe('colour', () => {
  it('reads hex and rgb forms, and anything else as black', () => {
    expect(parseColor('#fff')).toEqual([255, 255, 255]);
    expect(parseColor('#1a2B3c')).toEqual([26, 43, 60]);
    expect(parseColor('rgb(10, 20, 30)')).toEqual([10, 20, 30]);
    expect(parseColor('rgba(10,20,30,0.5)')).toEqual([10, 20, 30]);
    expect(parseColor('hotpink')).toEqual([0, 0, 0]);
    expect(parseColor('#12')).toEqual([0, 0, 0]);
  });

  it('rounds channels in css and keeps alpha', () => {
    expect(css([10.4, 20.6, 255], 0.5)).toBe('rgba(10,21,255,0.5)');
    expect(css([1, 2, 3])).toBe('rgba(1,2,3,1)');
  });

  it('blends linearly and weighs light the mockup way', () => {
    expect(blend([0, 0, 0], [100, 200, 50], 0.5)).toEqual([50, 100, 25]);
    expect(light([100, 100, 100])).toBeCloseTo(100);
  });
});

describe('land colours', () => {
  const cover = { ground: 'rgb(200, 90, 40)', ink: '#ffffff', pop: 'rgb(250, 220, 60)' };

  it('makes the deep colour 45% toward black and a sky of seven colours', () => {
    const c = landColors(cover);
    expect(c.face).toEqual([200, 90, 40]);
    expect(c.deep[0]).toBeCloseTo(110);
    expect(c.sky).toHaveLength(7);
  });

  it('keeps ink readable on every variant of every cover', () => {
    for (const cov of Object.values(covers)) {
      for (let variant = 0; variant <= 7; variant += 1) {
        const c = landColors(cov, variant);
        expect(contrast(c.face, c.ink), `variant ${variant}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('gives odd variants a different face from even ones', () => {
    const faces = [0, 1, 2, 3].map((v) => landColors(covers.light, v).face.join(','));
    expect(new Set(faces).size).toBe(4);
  });

  it('mixes every colour, arrays included', () => {
    const a = landColors(covers.dark, 1);
    const b = landColors(covers.light, 2);
    const start: LandColors = mixLandColors(a, b, 0);
    const end: LandColors = mixLandColors(a, b, 1);
    expect(start.sky[3]).toEqual(a.sky[3]);
    expect(end.tones[2]).toEqual(b.tones[2]);
    expect(mixLandColors(a, b, 0.5).sky).toHaveLength(7);
  });
});

describe('shapes', () => {
  it('keeps every crest within -0.05..1.25', () => {
    const amps = [() => 0, () => 1, (k: number) => hash(k, 7), (k: number) => (k % 2 ? 1 : 0.2)];
    for (const kind of KINDS) {
      for (const amp of amps) {
        for (let pos = 0; pos < 40; pos += 0.037) {
          const y = crest(kind, pos, amp);
          expect(y).toBeGreaterThanOrEqual(-0.05);
          expect(y).toBeLessThanOrEqual(1.25);
        }
      }
    }
  });

  it('gives empty, silent and short waves a seeded skyline', () => {
    for (const wave of [[], new Array(500).fill(0)]) {
      const rough = roughOf(wave, 3);
      expect(rough).toHaveLength(CELLS);
      expect(new Set(rough).size).toBeGreaterThan(5);
      expect(roughOf(wave, 3)).toEqual(rough);
      expect(roughOf(wave, 4)).not.toEqual(rough);
      rough.forEach((v) => expect(v).toBeGreaterThanOrEqual(0.12));
    }
  });

  it('samples short waves so the loud part lands in its cell', () => {
    const rough = roughOf([0, 0, 1, 0, 0], 5);
    expect(rough).toHaveLength(CELLS);
    expect(rough[0]).toBe(0.12);
    expect(rough[CELLS - 1]).toBe(0.12);
    expect(Math.max(...rough)).toBeGreaterThan(0.6);
  });

  it('reduces long waves to CELLS cells, loudest cell near the top', () => {
    const wave = new Array(300).fill(0);
    wave[150] = 1;
    const rough = roughOf(wave, 9);
    expect(rough).toHaveLength(CELLS);
    expect(rough[15]).toBeGreaterThan(0.6);
    expect(rough[14]).toBe(0.12);
    rough.forEach((v) => expect(v).toBeLessThanOrEqual(1));
  });

  it('picks the same look for the same seed', () => {
    expect(lookOf(12.4)).toEqual(lookOf(12.4));
    const kinds = new Set(Array.from({ length: 200 }, (_, i) => lookOf(i * 7.3 + 1).kind));
    expect(kinds.size).toBeGreaterThan(3);
  });
});

describe('layout', () => {
  const sizes: [number, number, Inset][] = [
    [360, 640, NO_INSET],
    [412, 915, { top: 40, bottom: 20 }],
    [800, 360, NO_INSET],
    [1000, 640, NO_INSET],
    [1280, 800, NO_INSET],
    [1920, 1080, NO_INSET],
  ];

  it.each(sizes)('keeps the order of the layers at %ix%i', (w, h, inset) => {
    ordered(computeLayout(w, h, inset, 1));
  });

  it('switches to the wide arrangement from WIDE_FROM', () => {
    expect(computeLayout(WIDE_FROM - 1, 800, NO_INSET, 1).wide).toBe(false);
    expect(computeLayout(WIDE_FROM, 800, NO_INSET, 1).wide).toBe(true);
  });

  it('keeps dpr between 0.5 and 2', () => {
    expect(computeLayout(400, 800, NO_INSET, 3).dpr).toBe(2);
    expect(computeLayout(400, 800, NO_INSET, 0.1).dpr).toBe(0.5);
  });

  it('puts the rows between the top and the bottom bars', () => {
    const L = computeLayout(360, 640, NO_INSET, 1);
    const one = computeRows(L, 1, 0);
    expect(one.tall).toBe(100);
    expect(one.max).toBe(0);
    const six = computeRows(L, 6, 0);
    expect(six.tall).toBeGreaterThanOrEqual(66);
    expect(six.tall).toBeLessThanOrEqual(100);
    expect(six.max).toBe(0);
    const many = computeRows(L, 60, 50);
    expect(many.tall).toBe(66);
    expect(many.max).toBeGreaterThan(0);
    expect(many.scroll).toBe(50);
    expect(rowY(many, 0)).toBeCloseTo(many.top + Math.min(34, 66 * 0.42) - 50);
    expect(rowY(many, 1) - rowY(many, 0)).toBeCloseTo(66);
  });
});
