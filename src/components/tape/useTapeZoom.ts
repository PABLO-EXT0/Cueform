import { create } from 'zustand';

/** Most pixels per second the tape zooms to, from the wheel or a saved value. */
export const MAX_PPS = 80;

/** Pixels per second for the three named zooms of the tape. */
export const ZOOMS = [
  { id: 'evening', label: 'Evening', pps: 0.32 },
  { id: 'songs', label: 'Songs', pps: 1.7 },
  { id: 'words', label: 'Words', pps: 56 },
] as const;

const KEY = 'cueform_tape_zoom_v1';

/** Reads a saved zoom. The old Words preset (32) moved to 56 so a typical line fits before the next. */
export function parseZoom(raw: string | null): number {
  const v = Number(raw);
  if (v === 32) return 56;
  return v >= 0.2 && v <= MAX_PPS ? v : 1.7;
}

function saved(): number {
  try {
    return parseZoom(localStorage.getItem(KEY));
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
