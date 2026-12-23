import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Air } from '../air';
import { paintDiamond, paintSong } from '../songland';
import type { SongPaint } from '../songland';
import { Sparks, thing } from '../things';
import type { Land, Paint, Rgb, Score } from '../types';

vi.mock('../things', async (original) => {
  const real = await original<typeof import('../things')>();
  return { ...real, thing: vi.fn(real.thing) };
});

const things = vi.mocked(thing);
/** What was put on the near strip. */
const stood = () => things.mock.calls.map(([, kind, x, y, scale, , , glow, lean]) => ({ kind, x, y, scale, glow, lean }));

function fakeContext() {
  const calls: Record<string, number> = {};
  const bad: string[] = [];
  const state: Record<string, unknown> = { globalAlpha: 1 };
  const g = new Proxy(state, {
    get: (target, name: string) => {
      if (name in target) return target[name];
      return (...args: unknown[]) => {
        calls[name] = (calls[name] ?? 0) + 1;
        if (args.some((a) => typeof a === 'number' && !Number.isFinite(a))) bad.push(`${name}(${args.join()})`);
      };
    },
  }) as unknown as CanvasRenderingContext2D;
  return { g, calls, bad, state };
}

const grey: Rgb = [90, 90, 90];

const makeLand = (over: Partial<Land> = {}) =>
  ({
    key: 'a',
    kind: 'hills',
    thing: 'pine',
    seed: 1234567,
    rough: Array.from({ length: 30 }, (_, i) => 0.2 + (i % 5) * 0.15),
    colors: {
      ink: grey,
      near: grey,
      spark: [250, 200, 80],
      trail: grey,
      tones: [grey, grey, grey, grey],
      sky: Array.from({ length: 7 }, () => grey),
    },
    ...over,
  }) as unknown as Land;

const makeScore = (over: Partial<Score> = {}): Score => ({
  dur: 200,
  beat: 0.5,
  kicks: [],
  snares: [],
  level: () => 0.6,
  tune: null,
  version: 0,
  ...over,
});

function setup(wide = false) {
  const canvas = fakeContext();
  const speed = wide ? [44, 100, 210] : [27, 60, 126];
  const P = {
    g: canvas.g,
    L: {
      w: wide ? 1280 : 390,
      h: 800,
      wide,
      side: 0.1,
      tall: 90,
      songLine: 420,
      nowX: 120,
      strips: speed.map((s, i) => ({ y: 480 + i * 60, tall: 40, speed: s, every: i === 2 ? 1 : 2, salt: i + 1, pace: 0.8 + i * 0.25 })),
    },
    time: 3,
    dt: 1 / 60,
    calm: false,
    q: 1,
    f: 0,
    p: 0,
    beat: 0.2,
    hop: 0,
  } as unknown as Paint;
  return { P, ...canvas };
}

const makeSong = (over: Partial<SongPaint> = {}): SongPaint => ({
  land: makeLand(),
  score: makeScore(),
  t: 20,
  cell: 0.5,
  shift: 0,
  far: true,
  doneX: 200,
  ...over,
});

beforeEach(() => {
  things.mockClear();
});

describe('drums on the near strip', () => {
  it('puts a drum exactly under the diamond when it sounds', () => {
    const { P } = setup();
    paintSong(P, makeSong({ score: makeScore({ kicks: [19, 20, 21] }) }));
    const struck = stood().find((s) => s.x === P.L.nowX);
    expect(struck?.glow).toBe(1);
    expect(stood().map((s) => s.x)).toEqual([P.L.nowX - 126, P.L.nowX, P.L.nowX + 126]);
  });

  it('draws one thing for two kicks close together', () => {
    const { P } = setup();
    paintSong(P, makeSong({ score: makeScore({ kicks: [20, 20.1] }) }));
    expect(stood()).toHaveLength(1);
    expect(stood()[0].x).toBe(P.L.nowX);
  });

  it('keeps things standing in a fast roll, and the same ones as time goes on', () => {
    const { P } = setup();
    const kicks = Array.from({ length: 300 }, (_, i) => 10 + i * 0.125);
    const score = makeScore({ kicks });
    const times = (t: number) => {
      things.mockClear();
      paintSong(P, makeSong({ score, t }));
      return stood().map((s) => Math.round((t + (s.x - P.L.nowX) / 126) * 1000) / 1000);
    };
    const early = times(20);
    const late = times(20.13);
    expect(early.length).toBeGreaterThan(5);
    for (let i = 1; i < early.length; i += 1) expect(early[i] - early[i - 1]).toBeCloseTo(0.25);
    expect(late.filter((at) => at > early[0] && at < early[early.length - 1])).toEqual(
      early.filter((at) => at >= late[0] && at < early[early.length - 1]).filter((at) => at > early[0]),
    );
  });

  it('only looks at drums near the window', () => {
    const { P } = setup();
    paintSong(P, makeSong({ score: makeScore({ dur: 4000, kicks: Array.from({ length: 8000 }, (_, i) => i * 0.5) }), t: 2000 }));
    expect(things.mock.calls.length).toBeLessThan(30);
  });
});

describe('scenery while no drums are known', () => {
  it('stands 2.2 to 4 cells apart, stays in its place, never leans or flashes', () => {
    const { P } = setup(true);
    const places = new Set<number>();
    let brightest = 0;
    for (let t = 0; t < 30; t += 0.05) {
      things.mockClear();
      paintSong(P, makeSong({ t }));
      const row = stood();
      row.forEach((s, i) => {
        places.add(Math.round((t + (s.x - P.L.nowX) / 210) * 100) / 100);
        brightest = Math.max(brightest, s.glow);
        expect(Math.abs(s.lean)).toBeLessThanOrEqual(0.02);
        if (i) {
          const cells = (s.x - row[i - 1].x) / 210 / 0.5;
          expect(cells).toBeGreaterThan(2.19);
          expect(cells).toBeLessThan(4.01);
        }
      });
    }
    expect(brightest).toBeLessThanOrEqual(0.35);
    expect(brightest).toBeGreaterThan(0.3);
    expect(places.size).toBeLessThan(50);
  });

  it('gives way to the drums without mixing with them', () => {
    const { P, state } = setup();
    const land = makeLand();
    const bare = makeSong({ land });
    const drums = makeSong({ land, score: makeScore({ kicks: [20], version: 1 }) });
    const isDrum = () => stood().length === 1 && stood()[0].x === P.L.nowX;
    const at = (time: number) => {
      things.mockClear();
      P.time = time;
      paintSong(P, drums);
      expect(state.globalAlpha).toBe(1);
      return stood().length;
    };
    paintSong(P, bare);
    expect(at(10)).toBeGreaterThan(1);
    at(10.2);
    expect(isDrum()).toBe(false);
    at(10.6);
    expect(isDrum()).toBe(true);
    expect(stood()[0].glow).toBeLessThan(1);
    at(10.9);
    expect(stood()[0].glow).toBe(1);
  });

  it('changes at once when calm, because time stands still', () => {
    const { P } = setup();
    P.calm = true;
    const land = makeLand();
    paintSong(P, makeSong({ land }));
    things.mockClear();
    paintSong(P, makeSong({ land, score: makeScore({ kicks: [20] }) }));
    expect(stood()).toHaveLength(1);
  });
});

describe('any song at any moment', () => {
  const beats = Array.from({ length: 400 }, (_, i) => i * 0.5);
  const scores: [string, Score][] = [
    ['nothing known', makeScore()],
    ['no length', makeScore({ dur: 0 })],
    ['drums', makeScore({ kicks: beats, snares: beats.map((b) => b + 0.25) })],
    ['drums and a tune', makeScore({ kicks: beats, tune: (t) => 0.5 + 0.5 * Math.sin(t) })],
  ];
  it.each(scores)('paints: %s', (_name, score) => {
    for (const wide of [false, true]) {
      for (const t of [0, 0.1, 100, 200, 260]) {
        for (const windows of [-1.5, 0, 1.5]) {
          for (const kind of ['pole', 'reed', 'chimney'] as const) {
            const { P, calls, bad, state } = setup(wide);
            const song = makeSong({ score, t, shift: windows * P.L.w, land: makeLand({ thing: kind }) });
            paintSong(P, song);
            paintDiamond(P, song, new Sparks(), true);
            new Air().paint(P, song.land, score, t, 1);
            expect(bad).toEqual([]);
            expect(calls.save ?? 0).toBe(calls.restore ?? 0);
            expect(state.globalAlpha).toBe(1);
          }
        }
      }
    }
  });
});

describe('diamond', () => {
  it('lets sparks fly only on a kick, down in the song, and not when calm', () => {
    const { P } = setup();
    const sparks = new Sparks();
    const burst = vi.spyOn(sparks, 'burst');
    paintDiamond(P, makeSong(), sparks, false);
    paintDiamond({ ...P, calm: true }, makeSong(), sparks, true);
    paintDiamond({ ...P, q: 0.5 }, makeSong(), sparks, true);
    expect(burst).not.toHaveBeenCalled();
    paintDiamond(P, makeSong(), sparks, true);
    expect(burst).toHaveBeenCalledTimes(1);
  });
});

describe('air', () => {
  /** Heights of birds (first point after `beginPath`) and of the kite (the last thing moved into place). */
  const watch = (score: Score, t: number, frames = 1) => {
    const { P, g } = setup();
    const birds: number[] = [];
    let kite: number | null = null;
    const spy = g as unknown as Record<string, unknown>;
    spy.quadraticCurveTo = (_a: number, _b: number, _c: number, y: number) => birds.push(y);
    spy.translate = (_x: number, y: number) => {
      kite = y;
    };
    const air = new Air();
    for (let i = 0; i < frames; i += 1) {
      birds.length = 0;
      kite = null;
      air.paint(P, makeLand(), score, t, 1);
    }
    return { birds: birds.length / 2, first: birds[0], kite: kite as number | null };
  };

  it('lets birds go by snares, else every second kick, else now and then', () => {
    const drums = Array.from({ length: 100 }, (_, i) => i);
    expect(watch(makeScore({ snares: drums, kicks: drums }), 20.5).birds).toBe(7);
    expect(watch(makeScore({ kicks: drums }), 20.5).birds).toBe(4);
    expect(watch(makeScore(), 21).birds).toBe(3);
  });

  it('sends birds higher when the song is louder', () => {
    const at = (level: number) => watch(makeScore({ snares: [20], level: () => level }), 21).first;
    expect(at(0.9)).toBeLessThan(at(0.2));
  });

  it('flies the kite higher when the tune is louder, and brings it down when it is quiet', () => {
    const at = (loud: number) => watch(makeScore({ tune: () => loud }), 21).kite;
    expect(at(0.9)).toBeLessThan(at(0.4) as number);
    expect(at(0)).toBeNull();
    const ends = makeScore({ tune: (t) => (t < 15 ? 0.8 : 0) });
    expect(watch(ends, 16).kite).not.toBeNull();
    expect(watch(ends, 21).kite).toBeNull();
    expect(watch(makeScore(), 21).kite).toBeNull();
  });
});
