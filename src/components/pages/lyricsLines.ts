import type { LyricLine } from '../../types';

/** A pause this long between lines is shown as space. */
export const LYRIC_GAP_MS = 9_000;

/** Index of the line being sung at `ms`, or -1 before the first one. */
export function activeLineIndex(lines: LyricLine[], ms: number): number {
  let lo = 0;
  let hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].timeMs <= ms) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
