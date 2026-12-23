import type { SkylineKind, ThingKind } from './types';
import { clamp, ease, fract, hash, mix, smooth } from './math';

/** Skyline cells of one song. */
export const CELLS = 30;

/** Height of a skyline at `pos`, 0 to about 1. `amp(k)` is how high it wants to be at whole number k. */
export function crest(kind: SkylineKind, pos: number, amp: (k: number) => number): number {
  const k = Math.floor(pos);
  const f = pos - k;
  const a = amp(k);
  const b = amp(k + 1);
  switch (kind) {
    case 'dunes':
      return 0.1 + 0.8 * a * (f < 0.68 ? Math.sin((f / 0.68) * (Math.PI / 2)) ** 1.5 : Math.cos(((f - 0.68) / 0.32) * (Math.PI / 2)) ** 1.3);
    case 'peaks': {
      const p = k % 2 ? a * 0.42 : a;
      const q = k % 2 ? b : b * 0.42;
      const n = fract(pos * 3);
      return mix(p, q, f) + 0.07 * (n < 0.5 ? n : 1 - n);
    }
    case 'blocks':
      return f < 0.1 ? a * 0.55 : f > 0.62 ? a * 0.78 : a;
    case 'spires':
      return 0.34 * mix(a, b, ease(f)) + Math.max(0, 1 - Math.abs(f - 0.5) * 8) * a * 0.7;
    case 'waves':
      return 0.12 + 0.62 * mix(a, b, f) * (1 - Math.sin(Math.PI * f));
    case 'flats':
      return 0.08 + 0.5 * mix(a, b, smooth((f - 0.42) / 0.16));
    default:
      return mix(a, b, ease(f));
  }
}

/** Kind and thing of each piece of land, as the mockup lists them. */
const LOOKS: [SkylineKind, ThingKind][] = [
  ['hills', 'lamp'], ['waves', 'buoy'], ['flats', 'pine'], ['dunes', 'reed'],
  ['hills', 'branch'], ['spires', 'lamp'], ['flats', 'pole'], ['hills', 'lamp'],
  ['hills', 'pole'], ['peaks', 'pine'], ['waves', 'mast'], ['hills', 'bush'],
  ['blocks', 'chimney'], ['blocks', 'lamp'], ['dunes', 'pine'], ['peaks', 'branch'],
  ['hills', 'reed'], ['dunes', 'mast'], ['peaks', 'pole'], ['dunes', 'bush'],
  ['waves', 'buoy'], ['blocks', 'chimney'], ['hills', 'pole'], ['blocks', 'mast'],
];

/** Turns a loudness curve of any length into `CELLS` skyline heights, 0.12..1. */
export function roughOf(wave: ArrayLike<number>, seed: number): number[] {
  const len = wave.length;
  const loud: number[] = [];
  for (let k = 0; k < CELLS; k += 1) {
    const start = Math.floor((k * len) / CELLS);
    const end = Math.max(start + 1, Math.floor(((k + 1) * len) / CELLS));
    let sum = 0;
    for (let i = start; i < end && i < len; i += 1) sum += wave[i] > 0 ? wave[i] : 0;
    loud.push(sum / Math.max(1, Math.min(end, len) - start));
  }
  const top = Math.max(0, ...loud);
  if (!(top > 0)) {
    // Nothing to measure: a gentle, seeded skyline.
    return loud.map((_, k) => clamp(0.5 + 0.18 * Math.sin(k * 0.6 + seed) + 0.08 * (hash(k, seed) - 0.5), 0.12, 1));
  }
  return loud.map((v, k) => clamp((v / top) * (0.62 + 0.38 * hash(k, seed)), 0.12, 1));
}

/** What a song's land looks like. Always the same for the same seed. */
export function lookOf(seed: number): { kind: SkylineKind; thing: ThingKind } {
  const [kind, thing] = LOOKS[Math.floor(hash(0, seed) * LOOKS.length)];
  return { kind, thing };
}
