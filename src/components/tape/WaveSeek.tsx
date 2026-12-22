import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { formatDurationMs } from '../shared/format';
import type { CoverColors } from './coverColors';
import { playheadMs } from './playhead';
import { onTapeData, waveOf } from './tapeData';
import { usePlayerStore } from '../../stores/usePlayerStore';

const SEEK_STEP_MS = 5000;
const SAMPLE_MS = 100;
/** Repaint only when the playhead has moved at least this far, in CSS pixels. */
const HALF_PX = 0.5;
const BAR_STEP = 4;
const BAR_WIDTH = 2.5;
/** Bars on the y axis reach at most this far left of the right edge. */
const MAX_BAR = 44;
const PLAYHEAD = 3;
const DIAMOND = 16;
/** Half the diagonal of the 16px square turned 45 degrees: how far its tip reaches from its centre. */
const DIAMOND_REACH = (DIAMOND * Math.SQRT2) / 2;
const ACCENT_FALLBACK = '#8593ff';

export interface WaveSeekProps {
  axis: 'x' | 'y';
  colors: CoverColors;
  className?: string;
  label?: string;
}

interface Painted {
  w: number;
  h: number;
  dpr: number;
  wave: number[] | null;
  colors: string;
  head: number;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Draws the whole-song waveform, played part in `pop`, the rest in `ink`, with the playhead. */
function draw(
  ctx: CanvasRenderingContext2D,
  p: Pick<Painted, 'w' | 'h' | 'dpr' | 'wave'> & { head: number },
  axis: 'x' | 'y',
  colors: CoverColors,
  accent: string,
): void {
  const { w, h, dpr, wave, head } = p;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const len = axis === 'x' ? w : h;
  const count = Math.floor(len / BAR_STEP);
  for (let k = 0; k < count; k += 1) {
    const start = k * BAR_STEP;
    const v = wave ? wave[Math.min(wave.length - 1, Math.floor((k / count) * wave.length))] : 0.2;
    const played = start + BAR_WIDTH / 2 <= head;
    ctx.fillStyle = played ? colors.pop : colors.ink;
    ctx.globalAlpha = played ? 1 : 0.28;
    if (axis === 'x') {
      const size = Math.max(2, v * h * 0.9);
      ctx.fillRect(start, h - size, BAR_WIDTH, size);
    } else {
      const size = Math.max(2, v * Math.min(MAX_BAR, w));
      ctx.fillRect(w - size, start, size, BAR_WIDTH);
    }
  }
  ctx.globalAlpha = 1;

  ctx.fillStyle = accent;
  if (axis === 'x') {
    ctx.fillRect(head - PLAYHEAD / 2, 0, PLAYHEAD, h);
    ctx.save();
    ctx.translate(head, DIAMOND_REACH);
  } else {
    ctx.fillRect(0, head - PLAYHEAD / 2, w, PLAYHEAD);
    ctx.save();
    ctx.translate(DIAMOND_REACH, head);
  }
  ctx.rotate(Math.PI / 4);
  ctx.fillRect(-DIAMOND / 2, -DIAMOND / 2, DIAMOND, DIAMOND);
  ctx.restore();
}

/** Whole-song waveform you can scrub: a canvas filling its positioned parent, drawn only when it visibly changes. */
export function WaveSeek({ axis, colors, className, label }: WaveSeekProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const live = useRef({ axis, colors, label });
  const sync = useRef<(force?: boolean) => void>(() => undefined);
  /** Position while a pointer drags, as 0..1; null when not dragging. */
  const preview = useRef<number | null>(null);

  useEffect(() => {
    live.current = { axis, colors, label };
    sync.current(true);
  }, [axis, colors, label]);

  useEffect(() => {
    const box = boxRef.current;
    const canvas = canvasRef.current;
    if (!box || !canvas) return undefined;
    let painted: Painted | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;

    const duration = () => {
      const { playback } = usePlayerStore.getState();
      return playback.durationMs || playback.currentTrack?.durationMs || 0;
    };

    const update = (force = false) => {
      const { axis: a, colors: c } = live.current;
      const w = box.clientWidth;
      const h = box.clientHeight;
      if (w === 0 || h === 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const { playback } = usePlayerStore.getState();
      const track = playback.currentTrack ?? null;
      const dur = duration();
      const frac = preview.current ?? (dur > 0 ? clamp01(playheadMs() / dur) : 0);
      const head = frac * (a === 'x' ? w : h);
      const wave = track ? waveOf(track) : null;
      const colorKey = `${c.pop}|${c.ink}`;
      const wasPainted = painted;
      const unchanged =
        wasPainted !== null &&
        !force &&
        wasPainted.w === w &&
        wasPainted.h === h &&
        wasPainted.dpr === dpr &&
        wasPainted.wave === wave &&
        wasPainted.colors === colorKey &&
        Math.abs(wasPainted.head - head) < HALF_PX;

      const seconds = Math.round((frac * dur) / 1000);
      box.setAttribute('aria-valuenow', String(seconds));
      box.setAttribute('aria-valuemax', String(Math.round(dur / 1000)));
      box.setAttribute('aria-valuetext', formatDurationMs(frac * dur));
      if (unchanged) return;

      const bw = Math.round(w * dpr);
      const bh = Math.round(h * dpr);
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const accent = getComputedStyle(box).getPropertyValue('--acc').trim() || ACCENT_FALLBACK;
      draw(ctx, { w, h, dpr, wave, head }, a, c, accent);
      painted = { w, h, dpr, wave, colors: colorKey, head };
    };
    sync.current = update;

    // Samples the playhead only while playing; a paused waveform repaints on store, size or data changes.
    const align = () => {
      const playing = usePlayerStore.getState().playback.status === 'playing';
      if (playing && timer === undefined) timer = setInterval(() => update(), SAMPLE_MS);
      if (!playing && timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
    };
    const unsubscribe = usePlayerStore.subscribe(() => {
      align();
      update();
    });
    const offData = onTapeData(() => update());
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => update(true));
    resize?.observe(box);
    // Theme changes swap CSS variables; the attribute and media query changes are the only signals.
    const theme = new MutationObserver(() => update(true));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });
    const dark = typeof matchMedia === 'undefined' ? null : matchMedia('(prefers-color-scheme: dark)');
    const onDark = () => update(true);
    dark?.addEventListener('change', onDark);

    align();
    update(true);
    return () => {
      if (timer !== undefined) clearInterval(timer);
      sync.current = () => undefined;
      unsubscribe();
      offData();
      resize?.disconnect();
      theme.disconnect();
      dark?.removeEventListener('change', onDark);
    };
  }, []);

  const fracAt = (e: PointerEvent<HTMLDivElement>): number => {
    const r = e.currentTarget.getBoundingClientRect();
    return axis === 'x'
      ? clamp01((e.clientX - r.left) / Math.max(1, r.width))
      : clamp01((e.clientY - r.top) / Math.max(1, r.height));
  };

  const durationNow = () => {
    const { playback } = usePlayerStore.getState();
    return playback.durationMs || playback.currentTrack?.durationMs || 0;
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    preview.current = fracAt(e);
    sync.current(true);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (preview.current === null) return;
    preview.current = fracAt(e);
    sync.current();
  };

  // Seeks on release; the preview stays until the player has caught up, so the playhead does not jump back.
  const finish = (commit: boolean) => {
    const frac = preview.current;
    if (frac === null) return;
    if (!commit) {
      preview.current = null;
      sync.current(true);
      return;
    }
    void usePlayerStore
      .getState()
      .seek(frac * durationNow())
      .finally(() => {
        preview.current = null;
        sync.current(true);
      });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (dir === 0) return;
    e.preventDefault();
    const dur = durationNow();
    void usePlayerStore.getState().seek(Math.min(dur, Math.max(0, playheadMs() + dir * SEEK_STEP_MS)));
  };

  return (
    <div
      ref={boxRef}
      role="slider"
      tabIndex={0}
      aria-label={label ?? 'Seek'}
      aria-orientation={axis === 'x' ? 'horizontal' : 'vertical'}
      aria-valuemin={0}
      className={className}
      data-no-tape-swipe=""
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => finish(true)}
      onPointerCancel={() => finish(false)}
      onKeyDown={onKeyDown}
      style={{ position: 'absolute', inset: 0, touchAction: 'none', cursor: 'pointer' }}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }}
      />
    </div>
  );
}
