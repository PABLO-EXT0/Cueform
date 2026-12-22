import type { PlaybackState } from '../../types';
import { coverColors } from './coverColors';
import { coverOf, keyOf, tapeDataChanged, waveOf } from './tapeData';
import type { TapeLayout } from './tapeMath';

/** Page colours the canvas needs; read from CSS so light and dark both work. */
export interface Theme {
  canvas: string;
  ink: string;
  acc: string;
  onAcc: string;
}

export function readTheme(): Theme {
  const css = getComputedStyle(document.documentElement);
  const v = (n: string) => css.getPropertyValue(n).trim();
  return { canvas: v('--canvas'), ink: v('--ink'), acc: v('--acc'), onAcc: v('--on-acc') };
}

export interface Scene {
  playback: PlaybackState;
  layout: TapeLayout;
  index: number;
  theme: Theme;
  /** Queue index being dragged, or -1. */
  held: number;
  /** Queue index where a dragged song would land, or null. */
  gap: number | null;
  sleepMs: number | null;
}

type Ctx = CanvasRenderingContext2D;

/** Fits the canvas to its box (sharp up to 2x) and clears it. Null while it has no size. */
export function fit(canvas: HTMLCanvasElement): { ctx: Ctx; w: number; h: number } | null {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx || w === 0 || h === 0) return null;
  const d = Math.min(2, window.devicePixelRatio || 1);
  const pw = Math.round(w * d);
  const ph = Math.round(h * d);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  ctx.setTransform(d, 0, 0, d, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

/** Draws `img` as object-fit: cover. */
function drawCover(x: Ctx, img: HTMLImageElement, l: number, t: number, w: number, h: number): void {
  const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / s;
  const sh = h / s;
  x.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, l, t, w, h);
}

/** Room a dragged song takes up in the strip while it sits in the gap, in px. */
const GAP_PX = 54;

/** The thin tape strip (54px tall): each song's cover and waveform, the sleep line and the playhead. */
export function paintTape(canvas: HTMLCanvasElement, scene: Scene, pps: number, offset: number, head: number): void {
  const box = fit(canvas);
  if (!box) return;
  const { ctx: x, w, h } = box;
  const { playback, layout, index, theme, held, gap } = scene;
  const top = 4;
  const bh = h - 8;
  const X = (ms: number) => head + (ms / 1000) * pps - offset;
  const pitch = 4;
  const tall = bh * 0.8;

  playback.queue.forEach((track, i) => {
    let l = X(layout.starts[i]);
    let r = l + (layout.lengths[i] / 1000) * pps;
    if (gap !== null && i >= gap) {
      l += GAP_PX;
      r += GAP_PX;
    }
    if (r < -20 || l > w + 20) return;
    const played = i < index;
    const alpha = i === held ? 0.25 : played ? 0.45 : 1;
    const c = coverColors(track.artworkUrl, keyOf(track), tapeDataChanged);
    x.save();
    x.beginPath();
    x.rect(l + 1, top, Math.max(1, r - l - 2), bh);
    x.clip();
    x.globalAlpha = alpha;
    x.fillStyle = c.ground;
    x.fillRect(l, top, r - l, bh);

    const img = coverOf(track);
    const side = Math.min(bh, r - l);
    // The cover stays in view while its song slides past the left edge.
    const cl = Math.max(l, Math.min(0, r - side));
    let tx = cl;
    if (img) {
      drawCover(x, img, cl, top, side, bh);
      tx = cl + side;
    }

    const wave = waveOf(track);
    const headX = X(0);
    const start = Math.max(0, Math.floor((tx - l) / pitch));
    for (let n = start, px = l + start * pitch; px < Math.min(w, r); n += 1, px = l + n * pitch) {
      const v = wave[Math.min(wave.length - 1, Math.floor(((px - l) / (r - l)) * wave.length))];
      const done = i === index && px < headX;
      x.fillStyle = done ? c.pop : c.ink;
      x.globalAlpha = alpha * (done ? 1 : 0.42);
      const bar = v * tall;
      x.fillRect(px, top + (bh - bar) / 2, pitch - 1.5, bar);
    }
    x.restore();
  });
  x.globalAlpha = 1;

  if (gap !== null) {
    const px = X(gap < layout.starts.length ? layout.starts[gap] : layout.end);
    x.fillStyle = theme.acc;
    x.fillRect(px + 4, top, GAP_PX - 8, bh);
    x.fillStyle = theme.onAcc;
    x.fillRect(px + GAP_PX / 2 - 9, top + bh / 2 - 1.5, 18, 3);
    x.fillRect(px + GAP_PX / 2 - 1.5, top + bh / 2 - 9, 3, 18);
  }
  if (scene.sleepMs !== null) {
    const px = X(scene.sleepMs);
    if (px < w) {
      x.fillStyle = theme.canvas;
      x.globalAlpha = 0.72;
      x.fillRect(px, top, w - px, bh);
      x.globalAlpha = 1;
      x.fillStyle = theme.ink;
      x.fillRect(px, 0, 3, h);
    }
  }
  if (index >= 0) {
    const px = X(0);
    x.fillStyle = theme.acc;
    x.fillRect(px - 1.5, 0, 3, h);
    diamond(x, px, 5, 5);
  }
}

function diamond(x: Ctx, px: number, py: number, r: number): void {
  x.save();
  x.translate(px, py);
  x.rotate(Math.PI / 4);
  x.fillRect(-r, -r, r * 2, r * 2);
  x.restore();
}
