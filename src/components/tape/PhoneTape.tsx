import { type TouchEvent, useRef } from 'react';
import { BigWords } from './BigWords';
import { StackTape } from './StackTape';
import { type PhoneTapeView, swipeResult, usePhoneTapeView } from './phoneTapeView';
import './bigwords.css';

/** A slab only moves after this long held, so a longer press that began on one is a reorder, not a page turn. */
const SLAB_HOLD_MS = 340;
const VIEWS: PhoneTapeView[] = ['stack', 'words'];

interface Gesture {
  x: number;
  y: number;
  at: number;
  onSlab: boolean;
}

/** Phone tape: the stack or the big words, switched by a sideways swipe; only the visible view is mounted. */
export function PhoneTape() {
  const view = usePhoneTapeView((s) => s.view);
  const step = usePhoneTapeView((s) => s.step);
  const setView = usePhoneTapeView((s) => s.setView);
  const gesture = useRef<Gesture | null>(null);
  const isWords = view === 'words';

  function onTouchStart(e: TouchEvent<HTMLDivElement>): void {
    const touch = e.touches[0];
    const el = e.target instanceof Element ? e.target : null;
    if (e.touches.length !== 1 || !touch || el?.closest('[data-no-tape-swipe]')) {
      gesture.current = null;
      return;
    }
    gesture.current = {
      x: touch.clientX,
      y: touch.clientY,
      at: Date.now(),
      onSlab: Boolean(el?.closest('[data-queue-index]')),
    };
  }

  function onTouchEnd(e: TouchEvent<HTMLDivElement>): void {
    const from = gesture.current;
    gesture.current = null;
    const touch = e.changedTouches[0];
    if (!from || !touch || e.touches.length > 0) return;
    if (from.onSlab && Date.now() - from.at >= SLAB_HOLD_MS) return;
    const dir = swipeResult(touch.clientX - from.x, touch.clientY - from.y);
    if (dir) setView(dir === 'next' ? 'words' : 'stack', dir);
  }

  const slide = step === 'next' ? 'phone-tape-in-next' : step === 'prev' ? 'phone-tape-in-prev' : '';

  return (
    <div
      className="relative h-full min-h-0 w-full overflow-hidden bg-soft"
      data-no-sheet-swipe="true"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onTouchCancel={() => {
        gesture.current = null;
      }}
    >
      <div key={view} className={`absolute inset-0 ${slide}`}>
        {isWords ? <BigWords /> : <StackTape />}
      </div>

      <div aria-hidden="true" className="pointer-events-none absolute left-14 top-2.5 z-10 flex h-11 w-3.5 flex-col items-center justify-center gap-1.5 rounded-md bg-canvas">
        {VIEWS.map((v) => (
          <span
            key={v}
            className={`h-1.5 w-1.5 rounded-full bg-ink ${v === view ? '' : 'opacity-40'}`}
          />
        ))}
      </div>

      <button
        type="button"
        onClick={() => setView(isWords ? 'stack' : 'words', isWords ? 'prev' : 'next')}
        className="sr-only focus:not-sr-only focus:absolute focus:left-1/2 focus:top-16 focus:z-20 focus:min-h-11 focus:-translate-x-1/2 focus:rounded-md focus:bg-canvas focus:px-3 focus:text-sm focus:font-semibold focus:text-ink"
      >
        {isWords ? 'Show stack' : 'Show big words'}
      </button>
    </div>
  );
}
