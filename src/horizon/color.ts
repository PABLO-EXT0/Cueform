import type { Rgb } from './types';

/** Reads `#rrggbb`, `rgb(...)` or `rgba(...)`. Anything else is black. */
export function parseColor(_text: string): Rgb {
  throw new Error('todo');
}
export const blend = (_a: Rgb, _b: Rgb, _t: number): Rgb => {
  throw new Error('todo');
};
export const css = (_c: Rgb, _alpha = 1): string => {
  throw new Error('todo');
};
/** How bright a colour looks, 0..255. */
export const light = (_c: Rgb): number => {
  throw new Error('todo');
};
