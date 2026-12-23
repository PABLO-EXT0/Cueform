import type { Inset, Layout, Rows } from './types';
import { clamp } from './math';

export const WIDE_FROM = 768;

/** Every size on the screen for a window of `w` x `h` CSS pixels. */
export function computeLayout(w: number, h: number, inset: Inset, dpr: number): Layout {
  const wide = w >= WIDE_FROM;
  const short = h < 520;
  const foot = wide ? 128 : 196 + inset.bottom;
  const songLine = Math.round(short ? Math.max(h * 0.5, inset.top + 130) : h * (wide ? 0.6 : 0.56));
  const near = short ? h - 96 - inset.bottom : h - foot;
  const gap = near - songLine;
  const wordSize = wide ? Math.min(w * 0.072, h * 0.115, 112) : Math.min(w * 0.124, h * 0.062);
  return {
    w,
    h,
    wide,
    dpr: clamp(dpr, 0.5, 2),
    inset,
    pad: wide ? 36 : 22,
    side: wide ? 0.1 : 0.17,
    horizon: Math.round(h * (wide || short ? 0.36 : 0.35)),
    front: Math.round(
      short ? Math.min(h * 0.7, h - 84 - inset.bottom) : wide ? Math.min(h * 0.8, h - 124) : Math.min(h * 0.73, h - 184 - inset.bottom),
    ),
    tall: wide ? 118 : 88,
    songLine,
    nowX: Math.round(w * 0.24),
    strips: [
      { y: songLine + gap * 0.42, tall: wide ? 58 : 42, speed: wide ? 44 : 27, every: 2, salt: 1, pace: 0.8 },
      { y: songLine + gap * 0.74, tall: wide ? 52 : 38, speed: wide ? 100 : 60, every: 2, salt: 2, pace: 1 },
      { y: near, tall: wide ? 40 : 30, speed: wide ? 210 : 126, every: 1, salt: 3, pace: 1.3 },
    ],
    songTop: near + (wide ? 22 : 20),
    wordsH: songLine - (wide ? 92 : 78),
    wordSize: Math.round(wordSize),
    cloudsLand: inset.top + (short ? 40 : wide ? 62 : 106),
    cloudsSong: inset.top + 60,
    cloudsMenu: inset.top + (wide ? Math.min(236, h * 0.66) : Math.min(452, h * 0.66)),
    pageTop: inset.top + (wide ? 112 : 128),
  };
}

/** Rows of the route: as tall as fits, never too small to press; the rest scrolls. */
export function computeRows(L: Layout, count: number, scroll: number): Rows {
  const top = L.inset.top + 92;
  const bottom = L.h - L.inset.bottom - 88;
  const span = bottom - top;
  const tall = clamp(span / Math.max(1, count), L.wide ? 60 : 66, L.wide ? 92 : 100);
  return { count, top, tall, scroll, max: Math.max(0, count * tall - span) };
}

/** Crest line of row `i`; may be a fraction while a row moves. */
export function rowY(rows: Rows, i: number): number {
  return rows.top + i * rows.tall + Math.min(34, rows.tall * 0.42) - rows.scroll;
}
