import type { Track } from '../../types';
import { create } from 'zustand';
import { keyOf } from './tapeData';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useSelectionStore } from '../../stores/useSelectionStore';
import { useToastStore } from '../../stores/useToastStore';

/** Something on a page that can be dragged onto the tape: one song, or an album that is fetched when dropped. */
export interface TapeSource {
  label: string;
  load: () => Track[] | Promise<Track[]>;
}

const sources = new WeakMap<Element, TapeSource>();

/** Ref callback that makes an element draggable onto the tape. */
export const tapeSource = (source: TapeSource) => (el: Element | null): void => {
  if (el) sources.set(el, source);
};

export const useTapeDrag = create<{ drag: { label: string; x: number; y: number } | null }>(() => ({ drag: null }));

/** Puts songs into the queue so the first one lands at `index`. */
export async function insertAt(tracks: Track[], index: number): Promise<void> {
  if (tracks.length === 0) return;
  const { enqueueMany, playNextMany, reorderQueue, playback } = usePlayerStore.getState();
  const length = playback.queue.length;
  const next = (playback.queueIndex ?? -1) + 1;
  if (index === next && length > 0) {
    await playNextMany(tracks);
    return;
  }
  await enqueueMany(tracks);
  if (index >= length) return;
  // Songs that were skipped (duplicates, say) are not moved: only what really arrived at the end.
  const arrived = usePlayerStore.getState().playback.queue.length - length;
  for (let k = 0; k < arrived; k += 1) {
    await reorderQueue(length + k, index + k);
  }
}

/** Where the gap is by now: loading an album takes time and the queue can move on meanwhile. */
function placeNow(index: number, before: Track | undefined): number {
  const { queue, queueIndex } = usePlayerStore.getState().playback;
  if (!before) return queue.length;
  const next = (queueIndex ?? -1) + 1;
  if (queue[index] && keyOf(queue[index]) === keyOf(before)) return Math.max(index, next);
  const found = queue.findIndex((t, i) => i >= next && keyOf(t) === keyOf(before));
  return found >= 0 ? found : Math.max(next, Math.min(index, queue.length));
}

interface Target {
  over: (x: number, y: number) => boolean;
  drop: (x: number, y: number) => number | null;
  leave: () => void;
}

let target: Target | null = null;
export const setTapeTarget = (t: Target | null): void => {
  target = t;
};

/** Mouse dragging from any page onto the tape. One listener for the whole app. */
export function installTapeDrag(root: HTMLElement): () => void {
  let start: { source: TapeSource; x: number; y: number; live: boolean } | null = null;

  const down = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || useSelectionStore.getState().selectionMode) return;
    for (let el = e.target as Element | null; el && el !== root; el = el.parentElement) {
      const source = sources.get(el);
      if (source) {
        start = { source, x: e.clientX, y: e.clientY, live: false };
        return;
      }
    }
  };
  const move = (e: PointerEvent) => {
    if (!start) return;
    if (e.buttons === 0) {
      cancel();
      return;
    }
    if (!start.live && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 7) return;
    start.live = true;
    useTapeDrag.setState({ drag: { label: start.source.label, x: e.clientX, y: e.clientY } });
    if (!target?.over(e.clientX, e.clientY)) target?.leave();
  };
  const cancel = () => {
    if (start?.live) {
      useTapeDrag.setState({ drag: null });
      target?.leave();
    }
    start = null;
  };
  const up = (e: PointerEvent) => {
    const s = start;
    if (!s?.live) {
      start = null;
      return;
    }
    const index = target?.drop(e.clientX, e.clientY) ?? null;
    cancel();
    // The click that follows a drag must not also open or play the thing that was dragged.
    const swallow = (c: MouseEvent) => {
      c.stopPropagation();
      c.preventDefault();
    };
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    if (index === null) return;
    const before = usePlayerStore.getState().playback.queue[index];
    void (async () => {
      try {
        const tracks = await s.source.load();
        if (tracks.length === 0) {
          useToastStore.getState().showToast('No songs found to add');
          return;
        }
        await insertAt(tracks, placeNow(index, before));
        useToastStore.getState().showToast(tracks.length === 1 ? `Added "${tracks[0].title}"` : `Added ${tracks.length} songs`);
      } catch {
        useToastStore.getState().showToast(`Could not add "${s.source.label}"`);
      }
    })();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && start?.live) cancel();
  };
  const native = (e: DragEvent) => e.preventDefault();

  root.addEventListener('pointerdown', down);
  root.addEventListener('dragstart', native);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', key);
  return () => {
    root.removeEventListener('pointerdown', down);
    root.removeEventListener('dragstart', native);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', key);
  };
}
