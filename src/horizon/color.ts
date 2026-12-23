import type { Rgb } from './types';
import { clamp } from './math';

const BLACK: Rgb = [0, 0, 0];

/** Reads `#rgb`, `#rrggbb`, `rgb(...)` or `rgba(...)`. Anything else is black. */
export function parseColor(text: string): Rgb {
  const t = text.trim().toLowerCase();
  if (t.startsWith('#')) {
    const hex = t.slice(1);
    if (/^[0-9a-f]{3}$/.test(hex)) return [0, 1, 2].map((i) => parseInt(hex[i] + hex[i], 16)) as Rgb;
    if (/^[0-9a-f]{6}$/.test(hex)) return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
    return [...BLACK];
  }
  const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*[\d.]+%?\s*)?\)$/.exec(t);
  if (m) return [clamp(Number(m[1]), 0, 255), clamp(Number(m[2]), 0, 255), clamp(Number(m[3]), 0, 255)];
  return [...BLACK];
}

/** Part way from `a` to `b`; `t` 0 is `a`, 1 is `b`. Not rounded. */
export function blend(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** A CSS colour with whole channels. */
export function css(c: Rgb, alpha = 1): string {
  return `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${alpha})`;
}

/** How bright a colour looks, 0..255. */
export function light(c: Rgb): number {
  return c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
}
