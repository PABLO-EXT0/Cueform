import { create } from 'zustand';

/** Pixels per second for the three named zooms of the tape. */
export const ZOOMS = [
  { id: 'evening', label: 'Evening', pps: 0.32 },
  { id: 'songs', label: 'Songs', pps: 1.7 },
  { id: 'words', label: 'Words', pps: 32 },
] as const;

const KEY = 'cueform_tape_zoom_v1';

function saved(): number {
  try {
    const v = Number(localStorage.getItem(KEY));
    return v >= 0.2 && v <= 40 ? v : 1.7;
  } catch {
    return 1.7;
  }
}

export const useTapeZoom = create<{ pps: number; setPps: (pps: number) => void }>((set) => ({
  pps: saved(),
  setPps: (pps) => {
    set({ pps });
    try {
      localStorage.setItem(KEY, String(pps));
    } catch {
      // Remembering the zoom is a nicety.
    }
  },
}));
