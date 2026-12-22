import { useEffect, useState } from 'react';

/** Colours a song takes on the tape: its cover's main colour, readable ink on it, and a livelier accent. */
export interface CoverColors {
  ground: string;
  ink: string;
  pop: string;
}

type Rgb = [number, number, number];

const SIZE = 24;
const MAX = 400;
const cache = new Map<string, CoverColors>();
const waiting = new Map<string, Set<() => void>>();

const luminance = (c: Rgb): number => {
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const css = (c: Rgb): string => `rgb(${c.map((v) => Math.round(v)).join(', ')})`;
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t) as Rgb;
const saturation = (c: Rgb): number => {
  const max = Math.max(...c);
  return max === 0 ? 0 : (max - Math.min(...c)) / max;
};

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [11, 11, 12];

/** Ink that reads on `ground`; mid-tones are nudged until one side reaches 5:1. */
export function pair(main: Rgb, second: Rgb): CoverColors {
  let ground = main;
  const light = contrast(ground, WHITE) >= contrast(ground, BLACK) * 0.7;
  const ink = light ? WHITE : BLACK;
  for (let i = 0; i < 12 && contrast(ground, ink) < 5; i += 1) {
    ground = mix(ground, light ? BLACK : WHITE, 0.1);
  }
  let pop = second;
  for (let i = 0; i < 12 && contrast(pop, ground) < 3; i += 1) {
    pop = mix(pop, ink, 0.12);
  }
  // Checked as whole numbers, which is what gets painted.
  ground = ground.map(Math.round) as Rgb;
  const tinted = mix(ink, main, 0.08).map(Math.round) as Rgb;
  return { ground: css(ground), ink: css(contrast(tinted, ground) >= 4.5 ? tinted : ink), pop: css(pop) };
}

/** Picks the most common colour and the most vivid clearly different one from RGBA pixels. */
export function colorsFromPixels(data: Uint8ClampedArray): CoverColors | null {
  const bins = new Map<number, { n: number; sum: Rgb }>();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const key = ((data[i] >> 5) << 6) | ((data[i + 1] >> 5) << 3) | (data[i + 2] >> 5);
    const bin = bins.get(key) ?? { n: 0, sum: [0, 0, 0] as Rgb };
    bin.n += 1;
    bin.sum[0] += data[i];
    bin.sum[1] += data[i + 1];
    bin.sum[2] += data[i + 2];
    bins.set(key, bin);
  }
  const colors = [...bins.values()].map((b) => ({ n: b.n, c: b.sum.map((v) => v / b.n) as Rgb }));
  if (colors.length === 0) return null;
  // Black bars and plain borders are common on thumbnails, so colour counts for more than area.
  const score = (x: { n: number; c: Rgb }) => x.n * (0.25 + saturation(x.c) * Math.min(1, Math.max(...x.c) / 90));
  colors.sort((a, b) => score(b) - score(a));
  const main = colors[0].c;
  const far = (c: Rgb) => Math.hypot(c[0] - main[0], c[1] - main[1], c[2] - main[2]);
  const second = colors.slice(1).filter((x) => far(x.c) > 90).sort((a, b) => saturation(b.c) * Math.sqrt(b.n) - saturation(a.c) * Math.sqrt(a.n))[0];
  return pair(main, second?.c ?? mix(main, luminance(main) > 0.3 ? BLACK : WHITE, 0.6));
}

/** Stable colours for a song without a readable cover. */
export function fallbackColors(seed: string): CoverColors {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = (h % 360) / 60;
  const x = 1 - Math.abs((hue % 2) - 1);
  const [r, g, b] = [[1, x, 0], [x, 1, 0], [0, 1, x], [0, x, 1], [x, 0, 1], [1, 0, x]][Math.floor(hue)];
  const at = (lo: number, hi: number): Rgb => [lo + r * (hi - lo), lo + g * (hi - lo), lo + b * (hi - lo)];
  return pair(at(34, 110), at(120, 240));
}

/** Colours for a cover, now. Starts reading the image when needed; `onReady` fires once it is known. */
export function coverColors(url: string | undefined, seed: string, onReady?: () => void): CoverColors {
  if (!url || typeof Image === 'undefined') return fallbackColors(seed);
  const hit = cache.get(url);
  if (hit) return hit;
  const queue = waiting.get(url);
  if (queue) {
    if (onReady) queue.add(onReady);
    return fallbackColors(seed);
  }
  waiting.set(url, new Set(onReady ? [onReady] : []));
  const done = (colors: CoverColors) => {
    if (cache.size >= MAX) cache.delete(cache.keys().next().value as string);
    cache.set(url, colors);
    const listeners = waiting.get(url);
    waiting.delete(url);
    listeners?.forEach((fn) => fn());
  };
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = SIZE;
      canvas.height = SIZE;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx?.drawImage(img, 0, 0, SIZE, SIZE);
      done((ctx && colorsFromPixels(ctx.getImageData(0, 0, SIZE, SIZE).data)) || fallbackColors(seed));
    } catch {
      done(fallbackColors(seed));
    }
  };
  img.onerror = () => {
    done(fallbackColors(seed));
    setTimeout(() => cache.delete(url), 60_000);
  };
  img.src = url;
  return fallbackColors(seed);
}

/** React version of `coverColors`. */
export function useCoverColors(url: string | undefined, seed: string): CoverColors {
  const [, tick] = useState(0);
  useEffect(() => {
    let live = true;
    coverColors(url, seed, () => live && tick((n) => n + 1));
    return () => {
      live = false;
    };
  }, [url, seed]);
  return coverColors(url, seed);
}
