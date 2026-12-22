import { create } from 'zustand';

export type PhoneTapeView = 'stack' | 'words';

/** Remembered between visits; the _v1 suffix lets a future layout start fresh. */
export const PHONE_TAPE_VIEW_KEY = 'cueform_phone_tape_v1';

/** Short of this a sideways move is a wobble, not a page turn. */
export const SWIPE_MIN_PX = 60;

/** Which way a swipe moves between the two views: 'next' is towards words, 'prev' towards the stack. */
export type SwipeStep = 'next' | 'prev';

/** Pure: a sideways swipe of at least SWIPE_MIN_PX that is clearly more horizontal than vertical. */
export function swipeResult(dx: number, dy: number): SwipeStep | null {
  if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return null;
  return dx < 0 ? 'next' : 'prev';
}

/** Storage can be blocked (private mode, sandboxed frames); the default view is always safe. */
function readStoredView(): PhoneTapeView {
  try {
    return localStorage.getItem(PHONE_TAPE_VIEW_KEY) === 'words' ? 'words' : 'stack';
  } catch {
    return 'stack';
  }
}

function writeStoredView(view: PhoneTapeView): void {
  try {
    localStorage.setItem(PHONE_TAPE_VIEW_KEY, view);
  } catch {
    // Remembering the view is a nicety; the switch still happens.
  }
}

interface PhoneTapeViewState {
  view: PhoneTapeView;
  /** Set by a swipe or the screen-reader button; the direction drives the slide. */
  step: SwipeStep | null;
  setView(view: PhoneTapeView, step?: SwipeStep | null): void;
}

export const usePhoneTapeView = create<PhoneTapeViewState>((set, get) => ({
  view: readStoredView(),
  step: null,
  setView(view, step = null) {
    if (get().view === view) return;
    writeStoredView(view);
    set({ view, step });
  },
}));
