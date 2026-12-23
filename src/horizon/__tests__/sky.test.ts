import { describe, expect, it } from 'vitest';
import type { Land, Layout, Paint, Ring, ThingKind } from '../types';
import { skyAt, skyHour, paintSky, paintClouds, paintPlainSun } from '../sky';
import { Sparks, diamond, thing } from '../things';

/** A context that accepts every drawing call and counts them. */
function fakeContext() {
  const calls: Record<string, number> = {};
  const state: Record<string, unknown> = {};
  const g = new Proxy(state, {
    get(target, key) {
      if (typeof key !== 'string') return undefined;
      if (key in target) return target[key];
      return () => {
        calls[key] = (calls[key] ?? 0) + 1;
      };
    },
    set(target, key, value) {
      target[key as string] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { g, calls, state };
}

const LAYOUT = { w: 390, h: 844, wide: false, horizon: 560, dpr: 1 } as Layout;

function paintFor(over: Partial<Paint> = {}) {
  const ctx = fakeContext();
  const P = {
    g: ctx.g,
    L: LAYOUT,
    time: 3.2,
    dt: 1 / 60,
    calm: false,
    q: 0,
    f: 0,
    p: 0,
    sky: skyAt(12),
    stage: null,
    playing: false,
    beat: 0,
    hop: 0,
    sun: { x: 200, y: 500, r: 40, rise: 1 },
    dance: new Float32Array(64),
    pointerX: 0,
    ...over,
  } as Paint;
  return { P, ...ctx };
}

describe('skyAt', () => {
  it('gives seven colours and an ink', () => {
    const s = skyAt(9.5);
    expect(s.c).toHaveLength(7);
    for (const c of s.c) expect(c).toHaveLength(3);
    expect(s.ink).toHaveLength(3);
  });

  it('wraps: 0 is the same as 24, and -1 the same as 23', () => {
    expect(skyAt(0)).toEqual(skyAt(24));
    expect(skyAt(-1)).toEqual(skyAt(23));
    expect(skyAt(25.5)).toEqual(skyAt(1.5));
  });

  it('is dark at night and not at noon', () => {
    expect(skyAt(2).dark).toBe(true);
    expect(skyAt(23).dark).toBe(true);
    expect(skyAt(12).dark).toBe(false);
    expect(skyAt(16).dark).toBe(false);
  });
});

describe('skyHour', () => {
  const at = (h: number, m: number) => new Date(2026, 5, 1, h, m);

  it('system follows the clock with minutes', () => {
    expect(skyHour('system', at(12, 30))).toBe(12.5);
  });

  it('light stays in the day', () => {
    expect(skyHour('light', at(12, 30))).toBe(12.5);
    expect(skyHour('light', at(7, 0))).toBe(7);
    expect(skyHour('light', at(3, 0))).toBe(11);
    expect(skyHour('light', at(18, 0))).toBe(11);
  });

  it('dark stays in the night', () => {
    expect(skyHour('dark', at(22, 15))).toBe(22.25);
    expect(skyHour('dark', at(2, 0))).toBe(2);
    expect(skyHour('dark', at(12, 0))).toBe(22);
  });
});

describe('paintSky', () => {
  const rings: Ring[] = [{ age: 0.1, force: 1 }];

  it('returns the seven colours and draws them', () => {
    const { P, state } = paintFor();
    const c = paintSky(P, rings);
    expect(c).toHaveLength(7);
    expect(typeof state.fillStyle).toBe('string');
  });

  it('blends towards the stage sky while a song plays', () => {
    const own = skyAt(3).c;
    const stage = { colors: { sky: own } } as unknown as Land;
    const { P } = paintFor({ q: 1, stage });
    expect(paintSky(P, [])).toEqual(own);
  });

  it('does not throw with no stage, at night, and with the stars hidden', () => {
    expect(() => paintSky(paintFor({ sky: skyAt(1) }).P, rings)).not.toThrow();
    expect(() => paintSky(paintFor({ sky: skyAt(1), p: 1 }).P, rings)).not.toThrow();
    expect(() => paintSky(paintFor({ sky: skyAt(1), calm: true, f: 1 }).P, [])).not.toThrow();
  });

  it('balances save and restore', () => {
    const { P, calls } = paintFor({ sky: skyAt(1) });
    paintSky(P, rings);
    expect(calls.save).toBeGreaterThan(0);
    expect(calls.save).toBe(calls.restore);
  });

});

describe('paintClouds', () => {
  it('does not throw for a bank at the top, or one hanging down the menu-open distance', () => {
    expect(() => paintClouds(paintFor().P, [255, 255, 255], 60)).not.toThrow();
    expect(() => paintClouds(paintFor().P, [200, 200, 220], 450)).not.toThrow();
  });

  it('closes the path of each layer', () => {
    const { P, calls } = paintFor();
    paintClouds(P, [120, 140, 200], 450);
    expect(calls.beginPath).toBe(2);
    expect(calls.closePath).toBe(2);
    expect(calls.fill).toBe(2);
  });

  it('calm clouds do not throw', () => {
    expect(() => paintClouds(paintFor({ calm: true }).P, [10, 20, 30], 106)).not.toThrow();
  });
});

describe('paintPlainSun', () => {
  it('fills a disc in the lightest sky colour', () => {
    const { P, calls, state } = paintFor();
    paintPlainSun(P);
    expect(calls.arc).toBe(1);
    expect(calls.fill).toBe(1);
    expect(state.fillStyle).toMatch(/^rgba\(/);
  });

  it('does not throw at night', () => {
    expect(() => paintPlainSun(paintFor({ sky: skyAt(0) }).P)).not.toThrow();
  });
});

describe('thing', () => {
  const kinds: ThingKind[] = ['pole', 'lamp', 'pine', 'reed', 'branch', 'bush', 'chimney', 'mast', 'buoy'];

  it.each(kinds)('draws a %s without throwing and balances save and restore', (kind) => {
    const { g, calls } = fakeContext();
    expect(() => thing(g, kind, 10, 20, 1, [40, 60, 80], [255, 240, 200], 0.5, 0.1)).not.toThrow();
    expect(calls.save).toBe(1);
    expect(calls.restore).toBe(1);
  });

  it('draws a dark thing at no glow without throwing', () => {
    for (const kind of kinds) {
      const { g } = fakeContext();
      expect(() => thing(g, kind, 0, 0, 1, [0, 0, 0], [255, 255, 255], 0, 0)).not.toThrow();
    }
  });
});

describe('diamond', () => {
  it('draws a rounded square and balances save and restore', () => {
    const { g, calls } = fakeContext();
    diamond(g, 10, 10, 12, 0.3, '#ffffff');
    expect(calls.roundRect).toBe(1);
    expect(calls.save).toBe(calls.restore);
  });
});

describe('Sparks', () => {
  it('bursts four sparks, flies while they live, and forgets them after 0.6 s', () => {
    const sparks = new Sparks();
    expect(sparks.flying).toBe(false);
    sparks.burst(100, 200);
    expect(sparks.flying).toBe(true);
    const { g, calls } = fakeContext();
    sparks.paint(g, 0.1, [255, 0, 0]);
    expect(calls.fillRect).toBe(4);
    expect(sparks.flying).toBe(true);
    for (let i = 0; i < 7; i += 1) sparks.paint(g, 0.1, [255, 0, 0]);
    expect(sparks.flying).toBe(false);
  });

  it('balances save and restore when painting', () => {
    const sparks = new Sparks();
    sparks.burst(0, 0);
    const { g, calls } = fakeContext();
    sparks.paint(g, 0.05, [1, 2, 3]);
    expect(calls.save).toBe(calls.restore);
  });
});
