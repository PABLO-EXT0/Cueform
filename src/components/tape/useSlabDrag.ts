import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { triggerHaptic } from '../../utils/haptics';
import { keyOf } from './tapeData';
import { reorderTarget } from './tapeMath';
import type { ComingSong } from './useSongTape';

/** A touch has to rest this long before a song lifts, so scrolling is never mistaken for a drag. */
const HOLD_MS = 340;
const TOUCH_SLOP = 10;
const MOUSE_SLOP = 7;
/** Within this many px of a list edge the list scrolls while a song is held there. */
const EDGE_PX = 48;
const MAX_SCROLL = 14;

export interface SlabDrag {
  /** Queue index of the song being dragged, or null. */
  held: number | null;
  /** Queue index the dropped song would take; views draw a bar there. */
  gap: number | null;
  setGap(g: number | null): void;
  gapAt(x: number, y: number): number;
  bind(index: number): {
    onPointerDown(e: PointerEvent<HTMLElement>): void;
    onClickCapture(e: MouseEvent<HTMLElement>): void;
  };
}

interface Press {
  index: number;
  key: string;
  id: number;
  type: string;
  x: number;
  y: number;
  lifted: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

interface Deps {
  listRef: RefObject<HTMLElement | null>;
  axis: () => 'x' | 'y';
  coming: () => ComingSong[];
  setHeld: (index: number | null) => void;
  setGap: (gap: number | null) => void;
}

/** The drag state machine. Everything in it lives outside React except the two values the views draw. */
function createSlabDrag({ listRef, axis, coming, setHeld, setGap }: Deps) {
  let press: Press | null = null;
  let gap: number | null = null;
  let frame = 0;
  let pointer = { x: 0, y: 0 };
  /** Set by a drag, so the click that may follow its release is swallowed. */
  let suppressClick = false;

  const setGapBoth = (g: number | null) => {
    gap = g;
    setGap(g);
  };

  /** Queue index under a point: the first song whose middle lies beyond the pointer, clamped to the coming songs. */
  function gapAt(x: number, y: number): number {
    const c = coming();
    if (c.length === 0) return 0;
    const lo = c[0].index;
    const hi = c[c.length - 1].index + 1;
    const horizontal = axis() === 'x';
    const p = horizontal ? x : y;
    let best = hi;
    listRef.current?.querySelectorAll<HTMLElement>('[data-queue-index]').forEach((el) => {
      const i = Number(el.dataset.queueIndex);
      const r = el.getBoundingClientRect();
      const mid = horizontal ? r.left + r.width / 2 : r.top + r.height / 2;
      if (p < mid && i < best) best = i;
    });
    return Math.min(hi, Math.max(lo, best));
  }

  function onMove(e: globalThis.PointerEvent) {
    if (!press || e.pointerId !== press.id) return;
    pointer = { x: e.clientX, y: e.clientY };
    if (!press.lifted) {
      const dist = Math.hypot(e.clientX - press.x, e.clientY - press.y);
      if (press.type === 'touch') {
        // Moving before the hold means the list is being scrolled: let it.
        if (dist > TOUCH_SLOP) cancel();
        return;
      }
      if (dist <= MOUSE_SLOP) return;
      lift();
    }
    setGapBoth(gapAt(e.clientX, e.clientY));
  }

  function onUp(e: globalThis.PointerEvent) {
    if (press && e.pointerId === press.id) finish(true);
  }

  function onCancel(e: globalThis.PointerEvent) {
    if (press && e.pointerId === press.id) finish(false);
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') finish(false);
  }

  const blockScroll = (e: TouchEvent) => {
    if (e.cancelable) e.preventDefault();
  };

  function lift() {
    if (!press || press.lifted) return;
    press.lifted = true;
    clearTimeout(press.timer);
    triggerHaptic('medium');
    setHeld(press.index);
    setGapBoth(gapAt(pointer.x, pointer.y));
    window.addEventListener('touchmove', blockScroll, { passive: false });
    frame = requestAnimationFrame(scrollLoop);
  }

  /** Scrolls the list while a held song is near its start or end. */
  function scrollLoop() {
    if (!press?.lifted) return;
    const el = listRef.current;
    if (el) {
      const r = el.getBoundingClientRect();
      const horizontal = axis() === 'x';
      const p = horizontal ? pointer.x - r.left : pointer.y - r.top;
      const size = horizontal ? r.width : r.height;
      let d = 0;
      if (p < EDGE_PX) d = -Math.min(MAX_SCROLL, Math.ceil((EDGE_PX - p) / 4));
      else if (p > size - EDGE_PX) d = Math.min(MAX_SCROLL, Math.ceil((p - (size - EDGE_PX)) / 4));
      if (d !== 0) {
        if (horizontal) el.scrollLeft += d;
        else el.scrollTop += d;
        setGapBoth(gapAt(pointer.x, pointer.y));
      }
    }
    frame = requestAnimationFrame(scrollLoop);
  }

  function detach() {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('touchmove', blockScroll);
    cancelAnimationFrame(frame);
  }

  /** Ends the gesture. `drop` = true moves the held song to the gap; false (cancel, Escape) changes nothing. */
  function finish(drop: boolean) {
    const p = press;
    if (!p) return;
    detach();
    clearTimeout(p.timer);
    press = null;
    if (!p.lifted) return;
    suppressClick = true;
    const target = gap;
    setHeld(null);
    setGapBoth(null);
    if (drop && target !== null) commit(p, target);
  }

  function cancel() {
    finish(false);
  }

  function commit(p: Press, target: number) {
    const state = usePlayerStore.getState();
    // Only if the held song is still where it was picked up.
    const at = state.playback.queue[p.index];
    if (!at || keyOf(at) !== p.key) return;
    if (!coming().some((c) => c.index === p.index)) return;
    const to = reorderTarget(p.index, target);
    if (to === p.index) return;
    void state.reorderQueue(p.index, to);
  }

  function bind(index: number) {
    return {
      onPointerDown(e: PointerEvent<HTMLElement>) {
        if (press || !coming().some((c) => c.index === index)) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const track = usePlayerStore.getState().playback.queue[index];
        if (!track) return;
        suppressClick = false;
        pointer = { x: e.clientX, y: e.clientY };
        press = { index, key: keyOf(track), id: e.pointerId, type: e.pointerType, x: e.clientX, y: e.clientY, lifted: false };
        if (e.pointerType !== 'mouse') press.timer = setTimeout(lift, HOLD_MS);
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onCancel);
        window.addEventListener('keydown', onKey);
      },
      onClickCapture(e: MouseEvent<HTMLElement>) {
        if (!suppressClick) return;
        suppressClick = false;
        e.preventDefault();
        e.stopPropagation();
      },
    };
  }

  return {
    gapAt,
    bind,
    setGap: setGapBoth,
    dispose: () => {
      if (press) finish(false);
    },
  };
}

/** Drag a coming song in the queue list to reorder it. Touch lifts after a hold, mouse after a 7px move. */
export function useSlabDrag(
  listRef: RefObject<HTMLElement | null>,
  axis: 'x' | 'y',
  coming: ComingSong[],
): SlabDrag {
  const [held, setHeld] = useState<number | null>(null);
  const [gap, setGapState] = useState<number | null>(null);
  const axisRef = useRef(axis);
  const comingRef = useRef(coming);
  useEffect(() => {
    axisRef.current = axis;
    comingRef.current = coming;
  }, [axis, coming]);

  const drag = useMemo(
    () =>
      createSlabDrag({
        listRef,
        axis: () => axisRef.current,
        coming: () => comingRef.current,
        setHeld,
        setGap: setGapState,
      }),
    [listRef],
  );
  useEffect(() => () => drag.dispose(), [drag]);

  return { held, gap, setGap: drag.setGap, gapAt: drag.gapAt, bind: drag.bind };
}
