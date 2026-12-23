export const clamp = (v: number, lo = 0, hi = 1): number => Math.min(hi, Math.max(lo, v));
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const ease = (t: number): number => t * t * (3 - 2 * t);
export const smooth = (t: number): number => ease(clamp(t));
export const fract = (x: number): number => x - Math.floor(x);

/** A number 0..1 that is always the same for the same `k` and `seed`. */
export const hash = (k: number, seed: number): number => fract(Math.sin(k * 127.1 + seed * 311.7) * 43758.5453);

/** A whole number for a text, always the same. */
export function seedOf(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** Size of something `d` ridges away; 1 is the ridge in front. */
export const persp = (d: number): number => (d < 0 ? (1 - d * 0.25) / (1 + 0.43 * d) : 1 / (1 + 0.43 * d));

/** Place of the last entry of a sorted list at or before `t`, or -1. */
export function lastAt(list: ArrayLike<number>, t: number): number {
  let lo = 0;
  let hi = list.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid] <= t) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}
