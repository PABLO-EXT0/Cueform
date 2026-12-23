import type { Inset, Layout, Rows } from './types';

export const WIDE_FROM = 768;

export function computeLayout(_w: number, _h: number, _inset: Inset, _dpr: number): Layout {
  throw new Error('todo');
}

/** Rows of the route: as tall as fits, never too small to press; the rest scrolls. */
export function computeRows(_L: Layout, _count: number, _scroll: number): Rows {
  throw new Error('todo');
}

/** Crest line of row `i`; may be a fraction while a row moves. */
export function rowY(_rows: Rows, _i: number): number {
  throw new Error('todo');
}
