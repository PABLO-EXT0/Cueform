import type { Lyrics, PlaybackState } from '../../types';
import { coverColors } from './coverColors';
import { coverOf, keyOf, loadWords, tapeDataChanged, waveOf, wordsOf } from './tapeData';
import { clockAt, placeWords, rulerStep, type TapeLayout } from './tapeMath';

/** Page colours the canvas needs; read from CSS so light and dark both work. */
export interface Theme {
  canvas: string;
  ink: string;
  dim: string;
  line: string;
  acc: string;
  onAcc: string;
}

export function readTheme(): Theme {
  const css = getComputedStyle(document.documentElement);
  const v = (n: string) => css.getPropertyValue(n).trim();
  return { canvas: v('--canvas'), ink: v('--ink'), dim: v('--ink-2'), line: v('--ink-3'), acc: v('--acc'), onAcc: v('--on-acc') };
}

export interface Scene {
  playback: PlaybackState;
  layout: TapeLayout;
  index: number;
  speed: number;
  theme: Theme;
  /** Queue index being dragged, or -1. */
  held: number;
  /** Queue index where a dragged song would land, or null. */
  gap: number | null;
  sleepMs: number | null;
  endText: string;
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

const font = (x: Ctx, weight: number, size: number, condensed = true): void => {
  x.font = `${weight} ${size}px ${condensed ? '"Archivo Condensed"' : 'Archivo'}, system-ui, sans-serif`;
};

function clip(x: Ctx, text: string, width: number): string {
  if (width < 16) return '';
  if (x.measureText(text).width <= width) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (x.measureText(`${text.slice(0, mid)}…`).width <= width) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? `${text.slice(0, lo).trimEnd()}…` : '';
}

/** Breaks a sentence into lines no wider than `width`. */
function wrap(x: Ctx, text: string, width: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(' ')) {
    const last = lines[lines.length - 1];
    if (last !== undefined && x.measureText(`${last} ${word}`).width <= width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

/** Draws `img` as object-fit: cover. */
function drawCover(x: Ctx, img: HTMLImageElement, l: number, t: number, w: number, h: number): void {
  const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / s;
  const sh = h / s;
  x.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, l, t, w, h);
}

const activeLine = (words: Lyrics, ms: number): number => {
  let found = -1;
  for (let i = 0; i < words.lines.length && words.lines[i].timeMs <= ms; i += 1) found = i;
  return found;
};

/** Fits a lyric line into `room` px: shrinks the font (never below 13) first, then clips what is left. */
function fitLine(x: Ctx, text: string, weight: number, room: number): { size: number; text: string; width: number } {
  font(x, weight, 20);
  let width = x.measureText(text).width;
  if (width <= room) return { size: 20, text, width };
  // Measured ratio gives the size; re-measure since glyph widths do not scale exactly.
  const size = Math.max(13, Math.floor((20 * room) / width));
  font(x, weight, size);
  width = x.measureText(text).width;
  if (width <= room) return { size, text, width };
  const cut = clip(x, text, room);
  return { size, text: cut, width: cut ? x.measureText(cut).width : 0 };
}

/** Words are only worth drawing (and fetching) when a second is at least this wide. */
export const WORDS_PPS = 8;
export const GAP_PX = 54;

/** The tape lying down: desktop strip (with clock and titles) and the thin strip on phones. */
export function paintTape(canvas: HTMLCanvasElement, scene: Scene, pps: number, offset: number, head: number): void {
  const box = fit(canvas);
  if (!box) return;
  const { ctx: x, w, h } = box;
  const { playback, layout, index, theme, speed, held, gap } = scene;
  const mini = h < 80;
  const top = mini ? 4 : 28;
  const bh = h - top - (mini ? 4 : 6);
  const X = (ms: number) => head + (ms / 1000) * pps - offset;
  const wordy = pps >= WORDS_PPS && !mini;
  x.textBaseline = 'alphabetic';
  x.textAlign = 'left';

  if (!mini) {
    const step = rulerStep(pps / speed);
    const now = Date.now() / 1000;
    const from = (offset - head) / pps / speed;
    const to = (w - head + offset) / pps / speed;
    // Marks sit on round local clock times.
    const zone = new Date().getTimezoneOffset() * 60;
    font(x, 600, 13, false);
    for (let k = Math.ceil((now - zone + from) / step) * step; k < now - zone + to; k += step) {
      const ms = (k + zone - now) * 1000 * speed;
      const px = X(ms);
      x.fillStyle = theme.line;
      x.fillRect(px, 18, 1, 8);
      x.fillStyle = theme.dim;
      x.fillText(clockAt(ms, speed, now * 1000, step < 60), px + 5, 19);
    }
  }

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
    const cl = Math.max(l, Math.min(0, r - side - (mini ? 0 : 150)));
    let tx = cl;
    if (img) {
      drawCover(x, img, cl, top, side, bh);
      tx = cl + side;
    }

    const wave = waveOf(track);
    const pitch = wordy ? 5 : 4;
    const base = mini ? 0 : top + bh - (wordy ? 64 : 10);
    const tall = mini ? bh * 0.8 : wordy ? bh * 0.26 : bh * 0.5;
    const headX = X(0);
    const start = Math.max(0, Math.floor((tx - l) / pitch));
    for (let n = start, px = l + start * pitch; px < Math.min(w, r); n += 1, px = l + n * pitch) {
      const v = wave[Math.min(wave.length - 1, Math.floor(((px - l) / (r - l)) * wave.length))];
      const done = i === index && px < headX;
      x.fillStyle = done ? c.pop : c.ink;
      x.globalAlpha = alpha * (done ? 1 : 0.42) * (wordy ? 0.5 : 1);
      const bar = v * tall;
      x.fillRect(px, mini ? top + (bh - bar) / 2 : base - bar, pitch - 1.5, bar);
    }

    x.globalAlpha = alpha;
    const room = r - tx - 20;
    if (!mini && room > 30) {
      x.fillStyle = c.ink;
      font(x, 750, 19);
      x.fillText(clip(x, track.title, room), tx + 11, top + 25);
      if (!wordy) {
        font(x, 550, 14);
        x.fillText(clip(x, track.artists.join(', '), room), tx + 11, top + 43);
      }
    }
    if (wordy) {
      const words = wordsOf(track);
      if (words === undefined && i >= index && i <= index + 1) loadWords(track);
      if (words?.synced) {
        const on = i === index ? activeLine(words, -layout.starts[i]) : -1;
        // Two fixed rows: a line keeps its row, so nothing is dropped or overprinted.
        placeWords(words.lines, pps).forEach(({ index: k, row, atPx, roomPx }) => {
          const px = l + atPx;
          // Culled by where it sits, so only lines that can show are measured.
          if (px > w || px + roomPx < 0) return;
          const line = words.lines[k];
          const sung = k === on;
          const weight = sung ? 800 : 600;
          const fit = fitLine(x, line.text, weight, roomPx);
          if (px + fit.width < 0) return;
          x.globalAlpha = alpha * (sung ? 1 : i === index && k < on ? 0.4 : 0.75);
          x.fillStyle = c.ink;
          font(x, weight, fit.size);
          if (fit.text) x.fillText(fit.text, px + 2, top + (row ? bh - 12 : bh - 40));
        });
      }
    }
    x.restore();
  });
  x.globalAlpha = 1;

  const endX = X(layout.end) + (gap !== null ? GAP_PX : 0);
  if (!mini && endX < w && playback.queue.length > 0) {
    font(x, 650, 15);
    x.fillStyle = theme.dim;
    const tx = Math.max(18, endX + 18);
    // Too little room for a word: the end is still on its way in.
    if (w - tx > 96) {
      const lines = wrap(x, scene.endText, w - tx - 14);
      lines.forEach((line, k) => x.fillText(line, tx, top + bh / 2 + 5 + (k - (lines.length - 1) / 2) * 20));
    }
  }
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
      x.fillRect(px, mini ? 0 : 6, 3, h);
      if (!mini) {
        font(x, 700, 13, false);
        const label = `Stop ${clockAt(scene.sleepMs, speed)}`;
        const lw = x.measureText(label).width + 16;
        x.fillRect(px, 4, lw, 21);
        x.fillStyle = theme.canvas;
        x.fillText(label, px + 8, 19);
      }
    }
  }
  if (index >= 0) {
    const px = X(0);
    x.fillStyle = theme.acc;
    x.fillRect(px - 1.5, mini ? 0 : 14, 3, h);
    diamond(x, px, mini ? 5 : 14, mini ? 5 : 8);
  }
}

function diamond(x: Ctx, px: number, py: number, r: number): void {
  x.save();
  x.translate(px, py);
  x.rotate(Math.PI / 4);
  x.fillRect(-r, -r, r * 2, r * 2);
  x.restore();
}

/** Height at the top of the upright tape that its buttons cover. Text fades out before it gets there. */
const COVERED = 62;
const fadeIn = (y: number): number => Math.max(0, Math.min(1, (y - COVERED) / 22));

/** The same tape stood on end for phones, with the words printed at the second they are sung. */
export function paintUprightTape(canvas: HTMLCanvasElement, scene: Scene, pps: number, offset: number, head: number): void {
  const box = fit(canvas);
  if (!box) return;
  const { ctx: x, w, h } = box;
  const { playback, layout, index, theme, speed, held, gap } = scene;
  const Y = (ms: number) => head + (ms / 1000) * pps - offset;
  const wordy = pps > 3;
  x.textBaseline = 'alphabetic';
  x.textAlign = 'left';

  const headY = Y(0);
  /** Right edge of the text level with the marker, so the marker does not cross it out. */
  let clearTo = 0;
  const print = (text: string, tx: number, y: number, size: number) => {
    x.fillText(text, tx, y);
    if (headY > y - size - 2 && headY < y + size * 0.35 + 2) clearTo = Math.max(clearTo, tx + x.measureText(text).width + 14);
  };
  playback.queue.forEach((track, i) => {
    let t = Y(layout.starts[i]);
    let b = t + (layout.lengths[i] / 1000) * pps;
    if (gap !== null && i >= gap) {
      t += GAP_PX;
      b += GAP_PX;
    }
    if (b < 0 || t > h) return;
    const alpha = i === held ? 0.3 : i < index ? 0.55 : 1;
    const c = coverColors(track.artworkUrl, keyOf(track), tapeDataChanged);
    x.save();
    x.beginPath();
    x.rect(0, t + 1, w, Math.max(1, b - t - 2));
    x.clip();
    x.globalAlpha = i === held ? 0.3 : 1;
    x.fillStyle = c.ground;
    x.fillRect(0, t, w, b - t);

    const wave = waveOf(track);
    const first = Math.max(0, Math.floor(-t / 4));
    for (let n = first, py = t + n * 4; py < Math.min(h, b); n += 1, py = t + n * 4) {
      const v = wave[Math.min(wave.length - 1, Math.floor(((py - t) / (b - t)) * wave.length))];
      const done = i === index && py < headY;
      x.fillStyle = done ? c.pop : c.ink;
      // Between the words the waveform keeps to the right edge, out of the reader's way.
      const bar = v * w * (wordy ? 0.16 : 0.94);
      x.globalAlpha = alpha * (done ? 0.45 : 0.15);
      x.fillRect(wordy ? w - bar : 0, py, bar, 2.5);
    }

    x.globalAlpha = alpha;
    const side = wordy ? 92 : Math.max(24, Math.min(76, b - t - 28));
    // In the overview the title stays in view while its song passes; between the words it scrolls away.
    const ct = (wordy ? t : Math.max(t, Math.min(COVERED - 6, b - side - 28))) + 14;
    x.globalAlpha = alpha * fadeIn(ct + side);
    const img = coverOf(track);
    if (img) drawCover(x, img, 16, ct, side, side);
    const tx = img ? side + 30 : 16;
    x.fillStyle = c.ink;
    font(x, 800, wordy ? 32 : 23);
    x.globalAlpha = alpha * fadeIn(ct + 6);
    print(clip(x, track.title, w - tx - 16), tx, ct + (wordy ? 38 : 24), wordy ? 32 : 23);
    font(x, 550, 16, false);
    print(clip(x, track.artists.join(', '), w - tx - 16), tx, ct + (wordy ? 64 : 47), 16);
    if (!wordy && b - t > 96) {
      font(x, 600, 14, false);
      print(i > index ? `Plays at ${clockAt(layout.starts[i], speed)}` : i === index ? 'Playing now' : 'Played', tx, ct + 69, 14);
    }

    if (wordy) {
      const words = wordsOf(track);
      if (words === undefined && i >= index && i <= index + 1) loadWords(track);
      if (words?.synced) {
        const on = i === index ? activeLine(words, -layout.starts[i]) : -1;
        // Lines never overlap: each needs its own row below the title and below the line before it.
        let free = t + 128;
        words.lines.forEach((line, k) => {
          if (!line.text) return;
          const y = Math.max(t + (line.timeMs / 1000) * pps, free);
          const size = k === on ? 27 : 21;
          free = y + 29;
          if (y < -30 || y > h + 30) return;
          x.globalAlpha = alpha * (k === on ? 1 : 0.8) * fadeIn(y - 14);
          x.fillStyle = c.ink;
          font(x, k === on ? 850 : 600, size);
          print(clip(x, line.text, w - 34), 17, y + 8, size);
        });
      } else {
        font(x, 600, 18, false);
        x.globalAlpha = alpha * 0.85;
        x.fillText(words ? 'These words have no timing. See Lyrics.' : i <= index + 1 ? 'No words found for this one' : '', 17, t + 150);
      }
    }
    x.restore();
  });
  x.globalAlpha = 1;

  const endY = Y(layout.end) + (gap !== null ? GAP_PX : 0);
  if (endY < h && playback.queue.length > 0) {
    font(x, 650, 17, false);
    x.fillStyle = theme.dim;
    x.fillText(scene.endText, 17, endY + 36);
  }
  if (gap !== null) {
    const y = Y(gap < layout.starts.length ? layout.starts[gap] : layout.end);
    x.fillStyle = theme.acc;
    x.fillRect(0, y + 4, w, GAP_PX - 8);
    x.fillStyle = theme.onAcc;
    font(x, 750, 18, false);
    x.fillText('Drop here', 17, y + 33);
  }
  if (scene.sleepMs !== null) {
    const y = Y(scene.sleepMs);
    if (y < h) {
      x.fillStyle = theme.canvas;
      x.globalAlpha = 0.6;
      x.fillRect(0, y, w, h - y);
      x.globalAlpha = 1;
      font(x, 700, 14, false);
      const label = `Stop ${clockAt(scene.sleepMs, speed)}`;
      const lw = x.measureText(label).width + 20;
      x.fillStyle = theme.ink;
      x.fillRect(0, y, w, 3);
      x.fillRect(w - lw, y - 24, lw, 24);
      x.fillStyle = theme.canvas;
      x.fillText(label, w - lw + 10, y - 7);
    }
  }
  if (index >= 0) {
    const y = headY;
    x.fillStyle = theme.acc;
    if (clearTo > 0) {
      x.fillRect(0, y - 1.5, 10, 3);
      x.fillRect(Math.min(clearTo, w - 30), y - 1.5, w, 3);
    } else {
      x.fillRect(0, y - 1.5, w, 3);
    }
    diamond(x, w - 14, y, 8);
  }
}
