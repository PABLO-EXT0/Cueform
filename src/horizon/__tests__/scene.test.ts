import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '../../types';
import { entryOfTrack, makeLand, tendLand } from '../lands';
import { computeLayout, computeRows } from '../layout';
import { Scene } from '../scene';
import { Governor, frameGap } from '../scene/pace';
import type { PaceState } from '../scene/pace';
import { aliveWindow, arriveAt, followBy, indexOf, isSigned, riseDelay, rowWhile, struck, withMoved } from '../scene/plan';
import { Route } from '../scene/route';
import { partAt, sunSpot } from '../scene/sun';
import type { PlaceEntry, QueueEntry, SceneEvents, SceneInput, Score } from '../types';

const clock = { ms: 0 };
const drums: { kicks: number[] } = { kicks: [] };
vi.mock('../../components/tape/playhead', () => ({ playheadMs: () => clock.ms, currentIndexOf: () => 0 }));
vi.mock('../data/route', () => ({ routeTimes: () => ['Now', '1:00 PM', '1:04 PM', '1:08 PM', '1:12 PM', '1:16 PM'] }));
vi.mock('../data/score', () => ({
  scoreOf: (): Score => ({ dur: 200, beat: 0.5, kicks: drums.kicks, snares: [], level: () => 0.5, tune: null, version: 0 }),
}));

const track = (id: string): Track => ({ id, pluginId: 'p', title: `Song ${id}`, artists: ['A', 'B'], durationMs: 200_000 });
const entries = (ids: string[], sign = ''): PlaceEntry[] => ids.map((id) => entryOfTrack(track(id), sign));
const queueOf = (ids: string[], first = 0): QueueEntry[] =>
  ids.map((id, i) => ({ key: `p:${id}`, index: first + i, entry: entryOfTrack(track(id)), track: track(id) }));
const ids = (n: number, from = 0): string[] => Array.from({ length: n }, (_, i) => `${from + i}`);

describe('which ridges are alive', () => {
  it('keeps two behind and fifteen ahead, within the place', () => {
    expect(aliveWindow(100.4, 5000)).toEqual({ lo: 98, hi: 115 });
    expect(aliveWindow(0, 5)).toEqual({ lo: 0, hi: 4 });
    const none = aliveWindow(0, 0);
    expect(none.hi).toBeLessThan(none.lo);
  });

  it('puts a signpost where the group changes', () => {
    const list = [...entries(['a', 'b'], 'Today'), ...entries(['c'], 'Yesterday')];
    expect(list.map((_, i) => isSigned(list, i))).toEqual([true, false, true]);
  });

  it('lets the far ridges rise first', () => {
    expect(riseDelay(8)).toBeLessThan(riseDelay(1));
    expect(riseDelay(20)).toBe(0);
  });
});

describe('where travelling goes', () => {
  const index = indexOf(entries(['a', 'b', 'c']));

  it('arrives at the playing song, or at the first ridge', () => {
    expect(arriveAt('all', index, 'p:c')).toBe(2);
    expect(arriveAt('all', index, 'p:x')).toBe(0);
    expect(arriveAt('all', index, null)).toBe(0);
    expect(arriveAt('search:c', index, 'p:c')).toBe(0);
  });

  it('moves along with the ridge in front', () => {
    expect(followBy(entries(['b', 'c', 'a']), 0, index)).toBe(1);
    expect(followBy(entries(['b', 'c', 'a']), 2, index)).toBe(-2);
    expect(followBy(entries(['x']), 0, index)).toBe(0);
    expect(followBy([], 0, index)).toBe(0);
  });
});

describe('struck', () => {
  it('hears each drum once, whatever the frames are', () => {
    const list = [1, 1.5, 2];
    let hits = 0;
    for (let t = 0; t < 3; t += 0.017) if (struck(list, t, t + 0.017)) hits += 1;
    expect(hits).toBe(3);
  });

  it('counts a drum exactly at the end of a frame, not at its start', () => {
    expect(struck([1], 0.9, 1)).toBe(true);
    expect(struck([1], 1, 1.1)).toBe(false);
  });

  it('is deaf to seeking', () => {
    expect(struck([1], 0.5, 1.5)).toBe(false);
    expect(struck([1], 1.5, 0.9)).toBe(false);
    expect(struck([], 0, 0.1)).toBe(false);
  });
});

describe('rows by hand', () => {
  it('shows the order that dropping the row then makes', () => {
    const list = queueOf(['a', 'b', 'c', 'd', 'e'], 7);
    for (let from = 1; from < 5; from += 1) {
      for (let to = 1; to < 5; to += 1) {
        const shown: string[] = [];
        list.forEach((e, i) => {
          shown[rowWhile(i, from, to)] = e.key;
        });
        expect(withMoved(list, from, to).map((e) => e.key)).toEqual(shown);
      }
    }
  });
});

describe('frameGap', () => {
  const calmLand: PaceState = { hidden: false, view: 'land', playing: false, idle: 10, moving: false, lively: false };
  const fps = (s: Partial<PaceState>) => {
    const gap = frameGap({ ...calmLand, ...s });
    return gap === null ? 0 : gap === 0 ? Infinity : Math.round(1000 / gap);
  };

  it('slows down when there is less to see', () => {
    expect(fps({ moving: true })).toBe(Infinity);
    expect(fps({ playing: true, idle: 1 })).toBe(Infinity);
    expect(fps({ playing: true, lively: true })).toBe(30);
    expect(fps({ playing: true, view: 'song' })).toBe(Infinity);
    expect(fps({})).toBe(20);
    expect(fps({ view: 'page', playing: true, lively: true })).toBe(12);
  });

  it('stops when nobody looks', () => {
    expect(fps({ hidden: true, moving: true })).toBe(0);
    expect(fps({ idle: 61 })).toBe(0);
    expect(fps({ idle: 61, view: 'page' })).toBe(0);
    expect(fps({ idle: 61, playing: true })).toBe(30);
  });
});

describe('Governor', () => {
  const run = (g: Governor, ms: number, seconds: number) => {
    let changes = 0;
    for (let t = 0; t < 4000; t += ms) if (g.feed(ms)) changes += 1;
    for (let t = 0; t < seconds * 1000; t += ms) if (g.feed(ms)) changes += 1;
    return changes;
  };

  it('leaves a fast device alone', () => {
    const g = new Governor(3);
    expect(run(g, 16.7, 20)).toBe(0);
    expect(g.dpr).toBe(2);
  });

  it('goes down one step at a time, then halves the rate', () => {
    const g = new Governor(2);
    expect(run(g, 40, 2.1)).toBe(1);
    expect(g.dpr).toBe(1.5);
    run(g, 40, 0.3);
    expect(g.dpr).toBe(1);
    expect(g.halved).toBe(false);
    run(g, 40, 2.1);
    expect(g.halved).toBe(true);
  });

  it('forgives one long stop', () => {
    const g = new Governor(1);
    g.feed(2400);
    expect(g.dpr).toBe(1);
  });

  it('helps a device that takes very long for every frame', () => {
    const g = new Governor(2);
    run(g, 400, 12);
    expect(g.dpr).toBe(1);
    expect(g.halved).toBe(true);
  });
});

describe('the route while the player is ahead or behind', () => {
  const L = computeLayout(400, 800, { top: 0, bottom: 0 }, 1);
  const landsOf = (list: QueueEntry[]) => list.map((e) => makeLand(e.entry));

  it('keeps a held row under the finger when the song changes', () => {
    const route = new Route(L);
    const list = queueOf(['a', 'b', 'c', 'd', 'e']);
    const lands = landsOf(list);
    route.setQueue(list, lands);
    for (const land of lands) land.queued.set(1);
    const { tall } = route.rows;
    route.carry(lands[3], -tall, lands);
    expect(lands[3].row.x).toBeCloseTo(2);
    // The first song is over: every row moves up by one, the hand does not.
    route.setQueue(queueOf(['b', 'c', 'd', 'e'], 1), lands);
    route.carry(lands[3], -tall, lands);
    expect(lands[3].row.x).toBeCloseTo(2);
    expect(route.drop(lands)).toBeNull();
  });

  it('names a second row as the player knows it, before the first change came back', () => {
    const route = new Route(L);
    const list = queueOf(['a', 'b', 'c', 'd']);
    const lands = landsOf(list);
    route.setQueue(list, lands);
    expect(route.remove(lands[1], lands)).toBe(1);
    expect(route.remove(lands[2], lands)).toBe(2);
  });
});

describe('the sun', () => {
  it('is found again under the finger that holds it', () => {
    for (const w of [390, 1280]) {
      const L = computeLayout(w, 800, { top: 20, bottom: 20 }, 1);
      const rows = computeRows(L, 5, 0);
      for (const t of [0, 0.3, 1]) {
        expect(partAt(L, sunSpot(L, rows, t, 1, 0, 0).x, false)).toBeCloseTo(t);
        expect(partAt(L, sunSpot(L, rows, t, 0, 0, 1).x, true)).toBeCloseTo(t);
      }
    }
  });
});

describe('ridges', () => {
  it('names a song without artists', () => {
    expect(entryOfTrack({ ...track('1'), artists: [] }).by).toBe('Unknown artist');
    expect(entryOfTrack(track('1')).by).toBe('A, B');
  });

  it('looks the same each time, and changes colour softly', () => {
    const [entry] = entries(['1']);
    const land = makeLand(entry);
    expect(makeLand(entry).rough).toEqual(land.rough);
    expect(land.ready).toBe(true);
    expect(tendLand(land, 0.016)).toBe(false);
    land.born.set(1);
    const before = land.colors.face;
    land.entry = { ...entry, variant: 2 };
    expect(tendLand(land, 0.1)).toBe(true);
    for (let i = 0; i < 6; i += 1) tendLand(land, 0.1);
    expect(tendLand(land, 0.1)).toBe(false);
    expect(land.colors.face).not.toEqual(before);
  });
});

describe('Scene', () => {
  let frames: ((now: number) => void)[] = [];
  let now = 0;
  let scene: Scene;
  let events: { [K in keyof SceneEvents]: ReturnType<typeof vi.fn> };
  let playing = false;

  /** Runs the screen for so many seconds; returns how many frames were painted. */
  const run = (seconds: number, onFrame?: () => void): number => {
    let painted = 0;
    for (const end = now + seconds * 1000; now < end; ) {
      now += 16;
      if (playing) clock.ms += 16;
      vi.advanceTimersByTime(16);
      const due = frames;
      frames = [];
      due.forEach((fn) => fn(now));
      painted += due.length;
      onFrame?.();
    }
    return painted;
  };

  const place = (list: string[], id = 'all'): SceneInput['place'] => ({ id, title: id, entries: entries(list), loading: false, empty: '' });
  const alive = () => scene.ground.lands.map((l) => l.key);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    now = 1000;
    clock.ms = 0;
    playing = false;
    drums.kicks = [];
    frames = [];
    const g = new Proxy({} as Record<string, unknown>, {
      get: (t, k: string) => (k in t ? t[k] : k === 'measureText' ? (s: string) => ({ width: s.length * 20 }) : () => undefined),
      set: (t, k: string, v) => {
        if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`${k} is ${v}`);
        t[k] = v;
        return true;
      },
    });
    vi.stubGlobal('window', { devicePixelRatio: 2 });
    vi.stubGlobal('document', { hidden: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
    vi.stubGlobal('performance', { now: () => now });
    vi.stubGlobal('requestAnimationFrame', (fn: (t: number) => void) => frames.push(fn));
    vi.stubGlobal('cancelAnimationFrame', () => {
      frames = [];
    });
    const names = ['front', 'press', 'context', 'go', 'seek', 'toggle', 'next', 'prev', 'playQueue', 'removeQueue', 'moveQueue', 'hint', 'bars'] as const;
    events = Object.fromEntries(names.map((n) => [n, vi.fn()])) as typeof events;
    const canvas = { getContext: () => g, clientWidth: 390, clientHeight: 800, width: 0, height: 0 };
    scene = new Scene(canvas as unknown as HTMLCanvasElement, events);
    scene.resize(390, 800, { top: 24, bottom: 16 });
    scene.start();
  });

  afterEach(() => {
    scene.stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('opens, stands at the playing song and tells which ridge is in front', () => {
    scene.set({ queue: queueOf(['3', '4']), place: place(ids(5000)), status: 'paused' });
    expect(scene.ground.lands.every((l) => l.born.x === 0)).toBe(true);
    run(4);
    expect(scene.hands.travel).toBeCloseTo(3, 1);
    expect(events.front.mock.lastCall?.[0]?.key).toBe('p:3');
    expect(scene.ground.lands.length).toBeLessThan(22);
    expect(scene.ground.lands.every((l) => l.born.to === 1)).toBe(true);
    expect(events.hint).toHaveBeenCalledWith('land', 'Pull the land towards you');
  });

  it('keeps only the ridges around you while travelling far', () => {
    scene.set({ place: place(ids(5000)) });
    run(3);
    scene.hands.settle(60);
    let most = 0;
    run(6, () => {
      most = Math.max(most, scene.ground.lands.length);
    });
    expect(scene.hands.travel).toBeGreaterThan(40);
    expect(most).toBeLessThan(25);
    expect(alive()).not.toContain('p:0');
  });

  it('keeps the ridge in front where it is when songs come before it', () => {
    scene.set({ place: place(ids(30)) });
    run(3);
    scene.hands.step(5);
    run(3);
    const land = scene.ground.get('p:5');
    const d = land!.pos.x - scene.hands.travel;
    scene.set({ place: place(['new', ...ids(30)]) });
    expect(scene.ground.get('p:5')!.pos.x - scene.hands.travel).toBeCloseTo(d);
    run(2);
    expect(scene.ground.front?.key).toBe('p:5');
    expect(scene.hands.travel).toBeCloseTo(6, 1);
  });

  it('forgets the ridges of the old place', () => {
    scene.set({ place: place(ids(20)) });
    run(3);
    scene.set({ place: place(['3', 'x', 'y'], 'album:1') });
    run(3);
    expect(alive().sort()).toEqual(['p:3', 'p:x', 'p:y']);
    scene.set({ place: { ...place([], 'album:2'), loading: true } });
    run(3);
    expect(alive()).toEqual([]);
    expect(events.front.mock.lastCall?.[0]).toBeNull();
  });

  it('shows the words of an empty place', () => {
    const styles = new Map<string, string>();
    const stand = { style: { setProperty: (k: string, v: string) => styles.set(k, v) } };
    scene.layer('stand', stand as unknown as HTMLElement);
    scene.set({ place: place([], 'album:3') });
    run(3);
    expect(styles.get('visibility')).not.toBe('hidden');
    expect(Number(styles.get('opacity'))).toBeGreaterThan(0.9);
  });

  it('goes down into the song, changes it, and comes back', () => {
    const styles = new Map<string, string>();
    const song = { style: { setProperty: (k: string, v: string) => styles.set(k, v) } };
    scene.layer('song', song as unknown as HTMLElement);
    playing = true;
    drums.kicks = Array.from({ length: 200 }, (_, i) => i * 0.5);
    scene.set({ queue: queueOf(['a', 'b'], 4), place: place(['a', 'c']), status: 'playing', view: 'song' });
    run(4);
    expect(styles.get('opacity')).toBe('1.00');
    scene.set({ queue: queueOf(['b'], 5) });
    run(3);
    scene.set({ queue: [], status: 'idle', view: 'land' });
    run(3);
    expect(styles.get('visibility')).toBe('hidden');
    expect(alive().sort()).toEqual(['p:a', 'p:c']);
  });

  it('moves a row once, when it is put down, and falls back when the player does not agree', () => {
    scene.set({ queue: queueOf(['a', 'b', 'c', 'd'], 10), place: place(['z']), status: 'paused', view: 'route' });
    run(3);
    const b = scene.ground.get('p:b')!;
    expect(b.when).toBe('1:00 PM');
    scene.hands.carry(b, scene.hands.rows.tall * 1.1);
    run(1);
    expect(scene.ground.get('p:c')!.row.x).toBeCloseTo(1, 1);
    expect(events.moveQueue).not.toHaveBeenCalled();
    scene.hands.dropRow();
    expect(events.moveQueue.mock.calls).toEqual([[1, 2]]);
    run(1);
    expect(b.row.x).toBeCloseTo(2, 1);
    run(2);
    expect(b.row.x).toBeCloseTo(1, 1);
  });

  it('takes a row out after it has slid away', () => {
    scene.set({ queue: queueOf(['a', 'b', 'c'], 10), place: place(['z']), status: 'paused', view: 'route' });
    run(3);
    scene.hands.dropSlide(scene.ground.get('p:b')!, true);
    expect(events.removeQueue).not.toHaveBeenCalled();
    run(0.3);
    expect(events.removeQueue.mock.calls).toEqual([[1]]);
    scene.set({ queue: queueOf(['a', 'c'], 10) });
    run(2);
    expect(scene.ground.get('p:b')).toBeUndefined();
    expect(scene.ground.get('p:c')!.row.x).toBeCloseTo(1, 1);
  });

  it('scrolls a long route no further than its end', () => {
    scene.set({ queue: queueOf(ids(300)), place: place(['z']), status: 'paused', view: 'route' });
    run(3);
    scene.hands.flingRows(90_000);
    run(5);
    expect(scene.hands.rows.scroll).toBeCloseTo(scene.hands.rows.max, 0);
    expect(alive()).toContain('p:299');
    expect(scene.ground.lands.length).toBeLessThan(30);
  });

  it('rests when nothing happens and wakes at a touch', () => {
    scene.set({ place: place(ids(30)), queue: queueOf(['1']), status: 'paused' });
    run(65);
    expect(run(2)).toBe(0);
    scene.wake();
    expect(run(0.3)).toBeGreaterThan(10);
  });

  it('shows a page and nothing playing without a hitch', () => {
    scene.set({ place: place([]), view: 'page' });
    run(4);
    expect(run(2)).toBeLessThan(30);
  });
});

describe('the rows', () => {
  it('give way a little past an end, however hard they are pushed', () => {
    const route = new Route(computeLayout(400, 800, { top: 0, bottom: 0 }, 1));
    route.setQueue(queueOf(ids(40)), []);
    route.scrollBy(300);
    expect(route.rows.scroll).toBe(300);
    route.scrollBy(-3000);
    expect(route.rows.scroll).toBeLessThan(0);
    expect(route.rows.scroll).toBeGreaterThan(-120);
    route.scrollBy(1e5);
    expect(route.rows.scroll).toBeLessThan(route.rows.max + 120);
  });
});
