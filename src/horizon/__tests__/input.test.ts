import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachKeys, attachPointer, edgePush, Gesture, releaseInSong, releaseRow, travelSpeed, travelUnder, wheelPx } from '../input';
import type { Hands, Land, View } from '../types';

vi.mock('../../components/tape/playhead', () => ({ playheadMs: () => 3000 }));

type Call = [string, ...unknown[]];

const ridge = (name: string, place: number, rowIndex = -1) =>
  ({ key: name, entry: { key: name }, pos: { x: place, to: place }, rowIndex }) as unknown as Land;

const phone = { w: 400, h: 800, wide: false, inset: { top: 0, bottom: 0 } };

/** Hands that only write down what they were asked. Rows and ridges are found by height, the sun is at 200, 100. */
function fakeHands(view: View, lands: (Land | null)[] = [], travel = 0) {
  const calls: Call[] = [];
  const log =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push([name, ...args.map((a) => (a && typeof a === 'object' && 'key' in a ? (a as Land).key : a))]);
    };
  const rows = { count: 5, top: 200, tall: 80, scroll: 0, max: 400 };
  const events = Object.fromEntries(
    ['front', 'press', 'context', 'go', 'seek', 'toggle', 'next', 'prev', 'playQueue', 'removeQueue', 'moveQueue', 'hint', 'bars'].map((n) => [n, log(n)]),
  );
  const moves = Object.fromEntries(
    ['reach', 'drift', 'settle', 'roll', 'step', 'travelTo', 'scrub', 'sink', 'flingRows', 'slideRow', 'dropSlide', 'carry', 'dropRow'].map((n) => [n, log(n)]),
  );
  const hands = {
    ...moves,
    layout: phone,
    view,
    events,
    rows,
    travel,
    count: 10,
    at: (_x: number, y: number) => (y < 200 ? null : (lands[Math.floor((y - 200) / 100)] ?? null)),
    isStage: (l: Land) => l.rowIndex === 0,
    onSun: (x: number, y: number) => Math.hypot(x - 200, y - 100) < 30,
    onSkyline: (y: number) => y > 380 && y < 460,
    timeAt: (x: number) => x * 1000,
    wake: vi.fn(),
    scrollRows: (by: number) => {
      rows.scroll += by;
      calls.push(['scrollRows', by]);
    },
  };
  /** Calls by name, without the swelling, which happens all the time. */
  const did = (...names: string[]) => calls.filter(([n]) => (names.length ? names.includes(n) : n !== 'reach'));
  return { hands: hands as unknown as Hands & { view: View }, calls, did, rows };
}

function fakeCanvas() {
  const classes = new Set<string>();
  const canvas = Object.assign(new EventTarget(), {
    setPointerCapture: vi.fn(),
    classList: {
      toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)),
      remove: (c: string) => classes.delete(c),
    },
  });
  const send = (type: string, x: number, y: number, t = 0, more: Record<string, unknown> = {}) => {
    const e = new Event(type, { cancelable: true });
    const all = { clientX: x, clientY: y, timeStamp: t, button: 0, pointerId: 1, pointerType: 'touch', ...more };
    for (const [k, value] of Object.entries(all)) Object.defineProperty(e, k, { value });
    canvas.dispatchEvent(e);
    return e;
  };
  return { canvas: canvas as unknown as HTMLCanvasElement, send, classes };
}

function setup(view: View, lands: (Land | null)[] = [], travel = 0) {
  const made = { ...fakeHands(view, lands, travel), ...fakeCanvas() };
  const detach = attachPointer(made.canvas, made.hands);
  return { ...made, detach };
}

let frames: ((now: number) => void)[] = [];
const tick = (now: number) => {
  const due = frames;
  frames = [];
  for (const f of due) f(now);
};

beforeEach(() => {
  vi.useFakeTimers();
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (f: (now: number) => void) => frames.push(f));
  vi.stubGlobal('cancelAnimationFrame', () => {
    frames = [];
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('decisions', () => {
  it('ignores a trembling finger and then keeps the first direction', () => {
    const g = new Gesture(100, 100, 0);
    expect(g.move(104, 104, 10)).toBe(false);
    expect(g.axis).toBeNull();
    expect(g.move(100, 110, 20)).toBe(true);
    g.move(180, 112, 30);
    expect(g.axis).toBe('y');
  });

  it('smooths speed and forgets it after a rest', () => {
    const g = new Gesture(0, 0, 0);
    g.move(0, 10, 10);
    expect(g.vy).toBeCloseTo(400);
    g.move(0, 20, 20);
    expect(g.vy).toBeCloseTo(640);
    expect(g.release(110).vy).toBeCloseTo(640);
    expect(g.release(111)).toEqual({ vx: 0, vy: 0 });
  });

  it('travels further per pixel on a phone and stops a little beyond the ends', () => {
    expect(travelSpeed(236, { wide: false })).toBe(2);
    expect(travelSpeed(300, { wide: true })).toBe(2);
    expect(travelUnder(2, 118, 10, { wide: false })).toBe(3);
    expect(travelUnder(0, -900, 10, { wide: false })).toBe(-0.45);
    expect(travelUnder(9, 900, 10, { wide: false })).toBeCloseTo(9.4);
    expect(travelUnder(0, 900, 0, { wide: false })).toBe(-0.45);
  });

  it('leaves the song by distance or by speed', () => {
    expect(releaseInSong(0, 111, 0, 0, 'y')).toBe('land');
    expect(releaseInSong(0, 20, 0, 701, 'y')).toBe('land');
    expect(releaseInSong(0, -81, 0, 0, 'y')).toBe('route');
    expect(releaseInSong(-200, 50, -900, 0, 'y')).toBe('back');
    expect(releaseInSong(-61, 0, 0, 0, 'x')).toBe('next');
    expect(releaseInSong(20, 0, 501, 0, 'x')).toBe('prev');
    expect(releaseInSong(40, 200, 0, 0, 'x')).toBe('back');
  });

  it('drops a row only to the left', () => {
    expect(releaseRow(-121, 0, 400)).toBe(true);
    expect(releaseRow(-20, -701, 400)).toBe(true);
    expect(releaseRow(-119, 0, 400)).toBe(false);
    expect(releaseRow(10, -900, 400)).toBe(false);
  });

  it('pushes rows harder the closer to the edge', () => {
    expect(edgePush(400, 200, 800)).toBe(0);
    expect(edgePush(230, 200, 800)).toBe(-0.5);
    expect(edgePush(100, 200, 800)).toBe(-1);
    expect(edgePush(770, 200, 800)).toBe(0.5);
  });

  it('counts wheel lines and pages in pixels', () => {
    expect([wheelPx(3, 0, 800), wheelPx(3, 1, 800), wheelPx(1, 2, 800)]).toEqual([3, 60, 800]);
  });
});

describe('the land', () => {
  const near = ridge('near', 2);
  const far = ridge('far', 3);

  it('presses the ridge in front and travels to another', () => {
    const s = setup('land', [far, near], 2);
    s.send('pointerdown', 50, 350);
    s.send('pointerup', 52, 351, 80);
    expect(s.did('press', 'travelTo')).toEqual([['press', 'near']]);
    s.send('pointerdown', 50, 250);
    s.send('pointerup', 50, 250, 80);
    expect(s.did('press', 'travelTo')).toEqual([['press', 'near'], ['travelTo', 'far']]);
  });

  it('does nothing on the sky and dives on the sun', () => {
    const s = setup('land', [far, near], 2);
    s.send('pointerdown', 20, 50);
    s.send('pointerup', 20, 50, 80);
    expect(s.did('press', 'travelTo', 'go')).toEqual([]);
    s.send('pointerdown', 200, 100);
    s.send('pointerup', 200, 100, 80);
    expect(s.did('press', 'travelTo', 'go')).toEqual([['go', 'song']]);
  });

  it('follows a vertical drag and flings', () => {
    const s = setup('land', [far, near], 2);
    s.send('pointerdown', 50, 350);
    s.send('pointermove', 50, 409, 100);
    s.send('pointerup', 50, 409, 110);
    expect(s.did('drift').at(-1)).toEqual(['drift', 2.5]);
    expect(s.did('settle')).toEqual([['settle', (590 * 0.4) / 118]]);
    expect(s.did('press')).toEqual([]);
  });

  it('settles without speed after a rest, and does not travel sideways', () => {
    const s = setup('land', [far, near], 2);
    s.send('pointerdown', 50, 350);
    s.send('pointermove', 50, 409, 100);
    s.send('pointerup', 50, 409, 300);
    expect(s.did('settle')).toEqual([['settle', 0]]);
    s.send('pointerdown', 50, 350, 400);
    s.send('pointermove', 150, 380, 410);
    s.send('pointerup', 150, 380, 420);
    expect(s.did('drift').at(-1)).toEqual(['drift', 2]);
    expect(s.did('settle').at(-1)).toEqual(['settle', 0]);
  });

  it('opens the menu after a long press and nothing on release', () => {
    const s = setup('land', [far, near], 2);
    s.send('pointerdown', 50, 350);
    vi.advanceTimersByTime(450);
    s.send('contextmenu', 50, 350);
    s.send('pointermove', 50, 500, 460);
    s.send('pointerup', 50, 500, 500);
    expect(s.did('context', 'press')).toEqual([['context', 'near', null]]);
    expect(s.did('settle')).toEqual([['settle', 0]]);
  });

  it('has no long press for a finger that moved', () => {
    const s = setup('land', [far, near], 2);
    s.send('pointerdown', 50, 350);
    s.send('pointermove', 50, 370, 100);
    vi.advanceTimersByTime(1000);
    expect(s.did('context')).toEqual([]);
  });

  it('ignores a second finger', () => {
    const s = setup('land', [far, near], 2);
    s.send('pointerdown', 50, 350);
    s.send('pointerdown', 50, 250, 10, { pointerId: 2 });
    s.send('pointermove', 50, 700, 20, { pointerId: 2 });
    s.send('pointerup', 50, 250, 30, { pointerId: 2 });
    expect(s.did('drift', 'press', 'travelTo')).toEqual([['drift', 2]]);
    s.send('pointerup', 50, 350, 40);
    expect(s.did('press')).toEqual([['press', 'near']]);
  });

  it('swells under a mouse and lets go when it leaves', () => {
    const s = setup('land', [far, near], 2);
    s.send('pointermove', 50, 350, 0, { pointerType: 'mouse' });
    expect(s.classes.has('over')).toBe(true);
    s.send('pointerleave', 50, 350, 0, { pointerType: 'mouse' });
    expect(s.classes.has('over')).toBe(false);
    expect(s.did('reach')).toEqual([['reach', 'near', 50], ['reach', null, 50]]);
  });

  it('lets go when it is detached', () => {
    const s = setup('land', [far, near], 2);
    s.send('pointerdown', 50, 350);
    s.detach();
    s.send('pointerup', 50, 350, 20);
    expect(s.did()).toEqual([['drift', 2], ['settle', 0]]);
  });
});

describe('the sun', () => {
  it('scrubs and seeks when let go, on the land and on a page', () => {
    for (const view of ['land', 'page'] as const) {
      const s = setup(view);
      s.send('pointerdown', 200, 100);
      s.send('pointermove', 250, 110, 20);
      s.send('pointermove', 300, 300, 40);
      s.send('pointerup', 300, 300, 60);
      expect(s.did('scrub', 'seek', 'go')).toEqual([['scrub', 250000], ['scrub', 300000], ['seek', 300000], ['scrub', null]]);
    }
  });

  it('does not seek when cancelled', () => {
    const s = setup('song');
    s.send('pointerdown', 40, 400);
    s.send('pointermove', 90, 400, 20);
    s.send('pointercancel', 0, 0, 30);
    expect(s.did()).toEqual([['scrub', 90000], ['scrub', null]]);
  });

  it('plays or pauses in the song, but only on the sun itself', () => {
    const s = setup('song');
    s.send('pointerdown', 40, 400);
    s.send('pointerup', 40, 400, 20);
    expect(s.did()).toEqual([]);
    s.send('pointerdown', 200, 100);
    s.send('pointerup', 200, 100, 20);
    expect(s.did()).toEqual([['toggle']]);
  });
});

describe('the song', () => {
  it('sinks with the finger and comes back', () => {
    const s = setup('song');
    s.send('pointerdown', 40, 500);
    s.send('pointermove', 40, 588, 1000);
    s.send('pointerup', 40, 588, 1010);
    expect(s.did()).toEqual([['sink', 0.8], ['sink', 1]]);
  });

  it('changes the song sideways', () => {
    const s = setup('song');
    s.send('pointerdown', 340, 500);
    s.send('pointermove', 240, 500, 1000);
    s.send('pointerup', 240, 500, 1010);
    expect(s.did()).toEqual([['next']]);
  });

  it('goes up once with a trackpad and swallows the rest of the turn', () => {
    const s = setup('song');
    for (let i = 0; i < 5; i += 1) s.send('wheel', 0, 0, i * 16, { deltaY: -12, deltaMode: 0 });
    s.hands.view = 'land';
    s.send('wheel', 0, 0, 90, { deltaY: -12, deltaMode: 0 });
    expect(s.did()).toEqual([['go', 'land']]);
    s.send('wheel', 0, 0, 400, { deltaY: 190, deltaMode: 0 });
    expect(s.did().at(-1)).toEqual(['roll', -1]);
    s.send('wheel', 0, 0, 800, { deltaY: -190, deltaMode: 0 });
    expect(s.did().at(-1)).toEqual(['roll', 1]);
  });
});

describe('the route', () => {
  const stage = ridge('stage', 0, 0);
  const one = ridge('one', 1, 1);
  const two = ridge('two', 2, 2);
  const rows = [stage, one, two];

  it('opens the song, plays a row, or goes back to the land', () => {
    const s = setup('route', rows);
    for (const y of [250, 450, 650]) {
      s.send('pointerdown', 50, y);
      s.send('pointerup', 50, y, 50);
    }
    expect(s.did('go', 'playQueue')).toEqual([['go', 'song'], ['playQueue', 2], ['go', 'land']]);
  });

  it('drops a row slid far to the left, puts back one that was not, and keeps the playing one', () => {
    const s = setup('route', rows);
    const slide = (y: number, to: number) => {
      s.send('pointerdown', 390, y);
      s.send('pointermove', to, y, 1000);
      s.send('pointerup', to, y, 1010);
    };
    slide(350, 200);
    slide(350, 350);
    slide(250, 200);
    expect(s.did('slideRow', 'dropSlide', 'carry')).toEqual([
      ['slideRow', 'one', -190],
      ['dropSlide', 'one', true],
      ['slideRow', 'one', -40],
      ['dropSlide', 'one', false],
    ]);
  });

  it('carries by the handle, and scrolls anywhere else', () => {
    const s = setup('route', rows);
    s.send('pointerdown', 350, 350);
    s.send('pointermove', 350, 400, 50);
    s.send('pointerup', 350, 400, 60);
    expect(s.did('carry', 'dropRow', 'scrollRows')).toEqual([['carry', 'one', 50], ['dropRow']]);
    s.send('pointerdown', 50, 350);
    s.send('pointermove', 50, 340, 100);
    s.send('pointermove', 50, 320, 200);
    s.send('pointerup', 50, 320, 210);
    expect(s.did('scrollRows')).toEqual([['scrollRows', 10], ['scrollRows', 20]]);
    expect(s.did('flingRows').at(-1)?.[1]).toBeCloseTo(104);
    expect(s.did('carry')).toHaveLength(1);
  });

  it('carries at once with a mouse and after holding still with a finger', () => {
    const s = setup('route', rows);
    s.send('pointerdown', 50, 350, 0, { pointerType: 'mouse' });
    s.send('pointermove', 50, 380, 50, { pointerType: 'mouse' });
    s.send('pointerup', 50, 380, 60, { pointerType: 'mouse' });
    expect(s.did('carry', 'dropRow')).toEqual([['carry', 'one', 30], ['dropRow']]);
    s.send('pointerdown', 50, 450);
    vi.advanceTimersByTime(350);
    s.send('pointerup', 50, 450, 400);
    expect(s.did('carry', 'dropRow', 'playQueue').slice(2)).toEqual([['carry', 'two', 0], ['dropRow']]);
  });

  it('puts a carried row back when cancelled', () => {
    const s = setup('route', rows);
    s.send('pointerdown', 350, 350);
    s.send('pointermove', 350, 450, 50);
    s.send('pointercancel', 0, 0, 60);
    expect(s.did('carry', 'dropRow')).toEqual([['carry', 'one', 100], ['carry', 'one', 0], ['dropRow']]);
  });

  it('scrolls along while a carried row is held at the edge, and the row stays in the hand', () => {
    const s = setup('route', rows);
    s.send('pointerdown', 350, 450);
    s.send('pointermove', 350, 800, 50);
    tick(1000);
    tick(1020);
    expect(s.rows.scroll).toBeCloseTo(12);
    expect(s.did('carry').at(-1)?.[2]).toBeCloseTo(362);
    s.send('pointerup', 350, 800, 100);
    expect(frames).toEqual([]);
  });

  it('gives the row number on a right click', () => {
    const s = setup('route', rows);
    const e = s.send('contextmenu', 50, 450, 0, { button: 2, pointerType: 'mouse' });
    expect(e.defaultPrevented).toBe(true);
    expect(s.did()).toEqual([['context', 'two', 2]]);
  });
});

describe('keys', () => {
  /** A focused element that matches the selectors naming one of `kinds`. */
  const focus = (...kinds: string[]) => ({
    closest: (sel: string) => (sel.split(', ').some((part) => kinds.some((k) => part.startsWith(k))) ? {} : null),
  });

  function keys(view: View, active: unknown = focus(), modal: unknown = null) {
    const made = fakeHands(view);
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', { activeElement: active, querySelector: () => modal });
    const on = { search: vi.fn(), back: vi.fn(), enter: vi.fn() };
    const detach = attachKeys(made.hands, on);
    const press = (key: string, more: Record<string, unknown> = {}) => {
      const e = Object.assign(new Event('keydown', { cancelable: true }), { key, ...more });
      win.dispatchEvent(e);
      return e.defaultPrevented;
    };
    return { ...made, on, press, detach };
  }

  it('travels over the land', () => {
    const k = keys('land');
    for (const key of ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End']) k.press(key);
    expect(k.did().map(([, by]) => by)).toEqual([1, -1, 5, -5, -10, 10]);
    k.press('Enter');
    expect(k.on.enter).toHaveBeenCalledTimes(1);
  });

  it('seeks within the song, and changes it with Shift', () => {
    const k = keys('song');
    k.press('ArrowRight');
    k.press('ArrowLeft');
    k.press('ArrowRight', { shiftKey: true });
    k.press('ArrowLeft', { shiftKey: true });
    k.press('ArrowDown');
    expect(k.did()).toEqual([['seek', 8000], ['seek', 0], ['next'], ['prev'], ['go', 'land']]);
  });

  it('leaves a page its own keys', () => {
    const k = keys('page');
    expect(['ArrowDown', 'ArrowRight', 'PageDown', 'End', 'Enter'].map((key) => k.press(key))).toEqual([false, false, false, false, false]);
    for (const key of ['Escape', '/', ' ']) expect(k.press(key)).toBe(true);
    expect(k.did()).toEqual([['toggle']]);
    expect(k.on.back).toHaveBeenCalledTimes(1);
    expect(k.on.search).toHaveBeenCalledTimes(1);
  });

  it('stays out of the way of typing, dialogs, modifiers and controls', () => {
    expect(keys('land', focus('input:not')).press('/')).toBe(false);
    expect(keys('land', focus(), {}).press('Escape')).toBe(false);
    expect(keys('land').press('ArrowUp', { ctrlKey: true })).toBe(false);
    const button = keys('land', focus('button'));
    expect([button.press(' '), button.press('Enter'), button.press('ArrowUp')]).toEqual([false, false, true]);
    expect(keys('land', focus('[role="slider"]')).press('ArrowRight')).toBe(false);
  });

  it('leaves the player alone while nothing is on', () => {
    const k = keys('land');
    k.hands.timeAt = () => 0;
    expect([k.press(' '), k.press('ArrowRight'), k.press('ArrowLeft', { shiftKey: true })]).toEqual([false, false, false]);
    expect(k.did()).toEqual([]);
  });

  it('lets what is open over the picture take Escape first', () => {
    const k = keys('page');
    const over = vi.fn((e: Event) => e.preventDefault());
    window.addEventListener('cueform:back', over);
    k.press('Escape');
    window.removeEventListener('cueform:back', over);
    k.press('Escape');
    expect([over.mock.calls.length, k.on.back.mock.calls.length]).toEqual([1, 1]);
  });

  it('toggles once while Space is held down, and stops listening', () => {
    const k = keys('land');
    k.press(' ');
    k.press(' ', { repeat: true });
    expect(k.did()).toEqual([['toggle']]);
    k.detach();
    expect(k.press(' ')).toBe(false);
  });
});
