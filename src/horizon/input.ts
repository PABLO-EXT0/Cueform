import { playheadMs } from '../components/tape/playhead';
import { pulse } from '../utils/pulse';
import { clamp, mix } from './math';
import type { Hands, Land, Layout, View } from './types';

/*
 * Row numbers: `Hands` does not know the player's queue, only `land.rowIndex`, which counts from the
 * playing song (0 is the playing song, 1 the next one). So `events.playQueue` and the `queueIndex` of
 * `events.context` get that row number here, and the scene turns it into a place in the player's queue.
 * `events.removeQueue` and `events.moveQueue` are never called from here: the scene calls them itself
 * from `dropSlide(land, true)` and from `carry` / `dropRow`, because only it knows where the row is.
 */

const SLOP = 7;
const RESTED_MS = 90;
const LONG_PRESS_MS = 450;
const LIFT_MS = 350;
const HANDLE = 64;
const EDGE = 60;
/** Rows pass at this many pixels per second while a carried row is held at the very edge. */
const EDGE_SPEED = 600;
const WHEEL_PAUSE_MS = 180;
const SEEK_STEP_MS = 5000;

export type Axis = 'x' | 'y';

/** Follows one finger: whether it moved at all, which way it set off, and its smoothed speed in pixels per second. */
export class Gesture {
  dx = 0;
  dy = 0;
  vx = 0;
  vy = 0;
  moved = false;
  axis: Axis | null = null;
  private lastX: number;
  private lastY: number;
  private lastT: number;

  constructor(
    readonly x: number,
    readonly y: number,
    t: number,
  ) {
    this.lastX = x;
    this.lastY = y;
    this.lastT = t;
  }

  /** False while the finger has not really left its place. */
  move(x: number, y: number, t: number): boolean {
    const dx = x - this.x;
    const dy = y - this.y;
    if (!this.moved) {
      if (Math.hypot(dx, dy) < SLOP) return false;
      this.moved = true;
      this.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    }
    const step = Math.max(1, t - this.lastT) / 1000;
    this.vx = mix(this.vx, (x - this.lastX) / step, 0.4);
    this.vy = mix(this.vy, (y - this.lastY) / step, 0.4);
    this.dx = dx;
    this.dy = dy;
    this.lastX = x;
    this.lastY = y;
    this.lastT = t;
    return true;
  }

  /** A finger that rested before it let go throws nothing. */
  release(t: number): { vx: number; vy: number } {
    return t - this.lastT > RESTED_MS ? { vx: 0, vy: 0 } : { vx: this.vx, vy: this.vy };
  }
}

/** Pixels of finger for one ridge. */
export const ridgePx = (L: Pick<Layout, 'wide'>): number => (L.wide ? 150 : 118);

/** Ridges per second for a finger moving at `vy` pixels per second. */
export const travelSpeed = (vy: number, L: Pick<Layout, 'wide'>): number => vy / ridgePx(L);

/** Where the land is under a finger that moved by `dy`; it gives a little beyond both ends. */
export const travelUnder = (from: number, dy: number, count: number, L: Pick<Layout, 'wide'>): number =>
  clamp(from + dy / ridgePx(L), -0.45, Math.max(-0.45, count - 0.6));

/** What letting go in the song does. */
export function releaseInSong(dx: number, dy: number, vx: number, vy: number, axis: Axis | null): 'land' | 'route' | 'next' | 'prev' | 'back' {
  if (axis === 'y') {
    if (dy > 110 || vy > 700) return 'land';
    if (dy < -80 || vy < -700) return 'route';
    return 'back';
  }
  if (dx < -60 || vx < -500) return 'next';
  if (dx > 60 || vx > 500) return 'prev';
  return 'back';
}

/** True when a row was slid far or fast enough to leave the route. */
export const releaseRow = (dx: number, vx: number, w: number): boolean => dx < 0 && (dx < -w * 0.3 || vx < -700);

/** How hard rows are pushed along by a carried row: -1 at the top edge, 1 at the bottom one, 0 in between. */
export function edgePush(y: number, top: number, bottom: number): number {
  if (y < top + EDGE) return -clamp((top + EDGE - y) / EDGE);
  return clamp((y - bottom + EDGE) / EDGE);
}

/** A wheel's turn in pixels, whatever unit the browser counts in. */
export const wheelPx = (delta: number, mode: number, h: number): number => delta * (mode === 1 ? 20 : mode === 2 ? h : 1);

interface Held {
  id: number;
  mouse: boolean;
  view: View;
  move: Gesture;
  sun: boolean;
  land: Land | null;
  /** Ridge in front, or how far the rows were scrolled, when the finger came down. */
  travel: number;
  scroll: number;
  y: number;
  /** Song time under the finger once the sun is held. */
  ms: number | null;
  carrying: boolean;
  /** A long press happened: nothing more comes of this finger. */
  spent: boolean;
}

/** Touch, mouse and wheel on the canvas. Returns a function that lets go of everything. */
export function attachPointer(canvas: HTMLCanvasElement, hands: Hands): () => void {
  let held: Held | null = null;
  let reached: Land | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;

  const reach = (land: Land | null, x: number) => {
    if (!land && !reached) return;
    reached = land;
    hands.reach(land, x);
    hands.wake();
  };

  const canCarry = (h: Held): boolean => h.land !== null && !hands.isStage(h.land);

  const carryRow = (h: Held) => {
    // the rows move under a resting hand, so the way they scrolled counts as well
    if (h.land) hands.carry(h.land, h.y - h.move.y + hands.rows.scroll - h.scroll);
    hands.wake();
  };

  const lift = (h: Held) => {
    clearTimeout(timer);
    h.carrying = true;
    pulse('sheet');
    let last: number | null = null;
    const follow = (now: number) => {
      const dt = last === null ? 0 : Math.min(0.05, (now - last) / 1000);
      last = now;
      const before = hands.rows.scroll;
      const push = h.move.moved ? edgePush(h.y, hands.rows.top, hands.layout.h - hands.layout.inset.bottom) : 0;
      if (push && dt) hands.scrollRows(push * EDGE_SPEED * dt);
      if (hands.rows.scroll !== before) carryRow(h);
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    carryRow(h);
  };

  const down = (e: PointerEvent) => {
    if (e.button || held) return;
    const { clientX: x, clientY: y } = e;
    const { view } = hands;
    canvas.setPointerCapture(e.pointerId);
    const land = view === 'land' || view === 'route' ? hands.at(x, y) : null;
    const h: Held = {
      id: e.pointerId,
      mouse: e.pointerType === 'mouse',
      view,
      move: new Gesture(x, y, e.timeStamp),
      sun: hands.onSun(x, y) || (view === 'song' && hands.onSkyline(y)),
      land,
      travel: hands.travel,
      scroll: hands.rows.scroll,
      y,
      ms: null,
      carrying: false,
      spent: false,
    };
    held = h;
    reach(land, x);
    // a finger stops what is still gliding
    if (view === 'land') hands.drift(h.travel);
    if (view === 'route') hands.flingRows(0);
    if (view === 'land' && land && !h.sun) {
      timer = setTimeout(() => {
        if (hands.view !== 'land') return;
        h.spent = true;
        hands.settle(0);
        reach(null, x);
        pulse('sheet');
        hands.events.context(land.entry, null);
        hands.wake();
      }, LONG_PRESS_MS);
    } else if (view === 'route' && !h.mouse && !h.sun && canCarry(h)) {
      timer = setTimeout(() => {
        if (hands.view === 'route') lift(h);
      }, LIFT_MS);
    }
    hands.wake();
  };

  const hover = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    const { clientX: x, clientY: y } = e;
    const { view } = hands;
    const land = view === 'land' || view === 'route' ? hands.at(x, y) : null;
    reach(land, x);
    canvas.classList.toggle('over', land !== null || hands.onSun(x, y));
  };

  const dragRow = (h: Held, stepY: number) => {
    if (h.carrying) {
      carryRow(h);
    } else if (h.move.axis === 'x') {
      if (h.land && canCarry(h)) hands.slideRow(h.land, Math.min(0, h.move.dx));
    } else if (canCarry(h) && (h.mouse || h.move.x >= hands.layout.w - HANDLE)) {
      lift(h);
    } else {
      hands.scrollRows(-stepY);
    }
  };

  const move = (e: PointerEvent) => {
    if (!held) {
      hover(e);
      return;
    }
    if (held.id !== e.pointerId || held.spent) return;
    const h = held;
    if (hands.view !== h.view) {
      letGo(h, null);
      return;
    }
    const { clientX: x, clientY: y } = e;
    if (!h.move.move(x, y, e.timeStamp)) return;
    clearTimeout(timer);
    const stepY = y - h.y;
    h.y = y;
    if (reached) reach(reached, x);
    if (h.sun) {
      if (h.ms === null) pulse('tap');
      h.ms = hands.timeAt(x);
      hands.scrub(h.ms);
    } else if (h.view === 'route') {
      dragRow(h, stepY);
    } else if (h.move.axis === 'y') {
      if (h.view === 'song') hands.sink(clamp(1 - Math.max(0, h.move.dy) / (0.55 * hands.layout.h)));
      if (h.view === 'land') hands.drift(travelUnder(h.travel, h.move.dy, hands.count, hands.layout));
    }
    hands.wake();
  };

  const tap = (h: Held, x: number, y: number) => {
    if (h.sun && hands.onSun(x, y)) {
      if (h.view === 'land') hands.settle(0);
      if (h.view === 'song') hands.events.toggle();
      else hands.events.go('song');
      return;
    }
    if (h.view === 'land') {
      const land = hands.at(x, y);
      if (land && Math.abs(land.pos.to - hands.travel) >= 0.6) {
        hands.travelTo(land);
        pulse('tap');
        return;
      }
      hands.settle(0);
      if (land) hands.events.press(land.entry);
    } else if (h.view === 'route') {
      const land = hands.at(x, y);
      if (!land) hands.events.go('land');
      else if (hands.isStage(land)) hands.events.go('song');
      else if (land.rowIndex > 0) {
        hands.events.playQueue(land.rowIndex);
        pulse('tap');
      }
    }
  };

  const releaseSong = (h: Held, vx: number, vy: number) => {
    const what = releaseInSong(h.move.dx, h.move.dy, vx, vy, h.move.axis);
    if (what === 'land' || what === 'route') hands.events.go(what);
    else if (what === 'next') hands.events.next();
    else if (what === 'prev') hands.events.prev();
    else hands.sink(1);
  };

  const releaseRoute = (h: Held, vx: number, vy: number) => {
    if (h.move.axis === 'y') {
      hands.flingRows(-vy);
    } else if (h.land && canCarry(h)) {
      const off = releaseRow(h.move.dx, vx, hands.layout.w);
      hands.dropSlide(h.land, off);
      if (off) pulse('remove');
    }
  };

  /** Puts everything back as if the finger had never come. */
  const undo = (h: Held) => {
    if (h.ms !== null) hands.scrub(null);
    if (h.view === 'land') hands.settle(0);
    else if (h.sun) return;
    else if (h.view === 'song') {
      // someone may have left the song by key meanwhile
      if (hands.view === 'song') hands.sink(1);
    } else if (h.carrying && h.land) {
      hands.carry(h.land, 0);
      hands.dropRow();
    } else if (h.view === 'route' && h.move.axis === 'x' && h.land && canCarry(h)) hands.dropSlide(h.land, false);
    else if (h.view === 'route') hands.flingRows(0);
  };

  /** `e` is null when the finger was taken away rather than lifted. */
  const letGo = (h: Held, e: PointerEvent | null) => {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    held = null;
    if (!h.mouse || !e) reach(null, h.move.x);
    hands.wake();
    if (h.spent) return;
    if (!e || hands.view !== h.view) {
      undo(h);
      return;
    }
    if (h.ms !== null) {
      hands.events.seek(h.ms);
      hands.scrub(null);
      if (h.view === 'land') hands.settle(0);
      pulse('tap');
      return;
    }
    if (h.carrying) {
      hands.dropRow();
      pulse('tap');
      return;
    }
    if (!h.move.moved) {
      tap(h, e.clientX, e.clientY);
      return;
    }
    const { vx, vy } = h.move.release(e.timeStamp);
    if (h.view === 'song') releaseSong(h, vx, vy);
    else if (h.view === 'route') releaseRoute(h, vx, vy);
    else if (h.view === 'land') {
      hands.settle(h.move.axis === 'y' ? travelSpeed(vy, hands.layout) : 0);
      pulse('tap');
    }
  };

  const up = (e: PointerEvent) => {
    if (held?.id === e.pointerId) letGo(held, e);
  };
  const cancel = (e: PointerEvent) => {
    if (held?.id === e.pointerId) letGo(held, null);
  };
  const leave = (e: PointerEvent) => {
    if (held) return;
    reach(null, e.clientX);
    canvas.classList.remove('over');
  };

  const menu = (e: MouseEvent) => {
    e.preventDefault();
    // a finger's own menu event comes on top of the long press above
    if (held || (e as Partial<PointerEvent>).pointerType === 'touch') return;
    const { view } = hands;
    if (view !== 'land' && view !== 'route') return;
    const land = hands.at(e.clientX, e.clientY);
    if (land) hands.events.context(land.entry, view === 'route' ? land.rowIndex : null);
    hands.wake();
  };

  let wheelAt = Number.NEGATIVE_INFINITY;
  let climbed = 0;
  let leaving = false;
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    if (e.ctrlKey) return;
    if (e.timeStamp - wheelAt > WHEEL_PAUSE_MS) {
      climbed = 0;
      leaving = false;
    }
    wheelAt = e.timeStamp;
    // the rest of the turn that left the song must not travel as well
    if (leaving) return;
    const by = wheelPx(e.deltaY, e.deltaMode, hands.layout.h);
    if (hands.view === 'land') {
      // the wheel pulls the land towards you: down comes back, up goes further out
      if (!held) hands.roll(-by / 190);
    } else if (hands.view === 'route') {
      // a wheel stops at the ends; only a finger pulls beyond them
      const { scroll, max } = hands.rows;
      hands.scrollRows(clamp(by, Math.min(0, -scroll), Math.max(0, max - scroll)));
    } else if (hands.view === 'song') {
      // a trackpad sends the same turn in many small parts
      climbed = Math.min(0, climbed + by);
      if (climbed < -30) {
        leaving = true;
        hands.events.go('land');
      }
    }
    hands.wake();
  };

  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', cancel);
  canvas.addEventListener('pointerleave', leave);
  canvas.addEventListener('contextmenu', menu);
  canvas.addEventListener('wheel', wheel, { passive: false });
  return () => {
    if (held) letGo(held, null);
    reach(null, 0);
    canvas.classList.remove('over');
    canvas.removeEventListener('pointerdown', down);
    canvas.removeEventListener('pointermove', move);
    canvas.removeEventListener('pointerup', up);
    canvas.removeEventListener('pointercancel', cancel);
    canvas.removeEventListener('pointerleave', leave);
    canvas.removeEventListener('contextmenu', menu);
    canvas.removeEventListener('wheel', wheel);
  };
}

const NOT_TEXT = ['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file', 'image'].map((t) => `:not([type="${t}"])`).join('');
const TYPING = `input${NOT_TEXT}, textarea, select, [contenteditable]:not([contenteditable="false"])`;
const PRESSED = 'button, a[href], summary, input, [role="button"], [role="link"], [role="switch"], [role="checkbox"], [role="tab"]';
const STEPPED =
  'input[type="range"], input[type="radio"], [role="slider"], [role="spinbutton"], [role="scrollbar"], [role="listbox"], [role="menu"], [role="radiogroup"], [role="tablist"], [role="tree"], [role="grid"]';
const STEPS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'];

/** True when the focused control does something of its own with the key. */
function usesKey(el: Element, key: string): boolean {
  if (key === ' ' || key === 'Enter') return el.closest(`${PRESSED}, ${STEPPED}`) !== null;
  return STEPS.includes(key) && el.closest(STEPPED) !== null;
}

/** Keys that travel, play and seek while nothing else has them. Returns a function that stops listening. */
export function attachKeys(hands: Hands, on: { search: () => void; back: () => void; enter: () => void }): () => void {
  /** The song's length in ms, 0 when none is on. */
  const end = () => hands.timeAt(hands.layout.w);
  const seekBy = (ms: number) => hands.events.seek(clamp(playheadMs() + ms, 0, end()));
  /** What is open over the picture closes first: a playlist on a page, the selection. */
  const back = () => {
    if (window.dispatchEvent(new CustomEvent('cueform:back', { cancelable: true }))) on.back();
  };

  const act = (e: KeyboardEvent): (() => void) | null => {
    const { view, events } = hands;
    const land = view === 'land';
    switch (e.key) {
      case 'Escape':
        return back;
      case '/':
        return on.search;
      case ' ':
        return end() > 0 ? events.toggle : null;
    }
    // a page scrolls with the other keys
    if (view === 'page') return null;
    if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !(end() > 0)) return null;
    switch (e.key) {
      case 'Enter':
        return land ? on.enter : null;
      case 'ArrowUp':
        return land ? () => hands.step(1) : null;
      case 'ArrowDown':
        if (view === 'song') return () => events.go('land');
        return land ? () => hands.step(-1) : null;
      case 'PageUp':
        return land ? () => hands.step(5) : null;
      case 'PageDown':
        return land ? () => hands.step(-5) : null;
      case 'Home':
        return land ? () => hands.step(-hands.count) : null;
      case 'End':
        return land ? () => hands.step(hands.count) : null;
      case 'ArrowRight':
        return e.shiftKey ? events.next : () => seekBy(SEEK_STEP_MS);
      case 'ArrowLeft':
        return e.shiftKey ? events.prev : () => seekBy(-SEEK_STEP_MS);
      default:
        return null;
    }
  };

  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    const el = document.activeElement;
    if (el && (el.closest(TYPING) || usesKey(el, e.key))) return;
    const run = act(e);
    if (!run || document.querySelector('[aria-modal="true"]')) return;
    e.preventDefault();
    // a key held down goes on travelling and seeking, but does the rest once
    if (e.repeat && (e.shiftKey || !STEPS.includes(e.key))) return;
    run();
    hands.wake();
  };

  window.addEventListener('keydown', key);
  return () => window.removeEventListener('keydown', key);
}
