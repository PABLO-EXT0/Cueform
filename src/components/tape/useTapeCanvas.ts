import { type RefObject, useEffect, useRef, useState } from 'react';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { triggerHaptic } from '../../utils/haptics';
import { type Scene, type Theme, readTheme } from './paint';
import { currentIndexOf, playheadMs } from './playhead';
import { keyOf, onTapeData } from './tapeData';
import { dropIndex, layoutTape, reorderTarget, sleepMinutesAt, sleepPoint, songAt } from './tapeMath';

type Paint = (canvas: HTMLCanvasElement, scene: Scene, pps: number, offset: number, head: number) => void;

interface Options {
  /** Pixels per second of music. */
  pps: number;
  /** Where the playhead sits, as a share of the width. */
  head: number;
  paint: Paint;
}

interface Press {
  kind: 'pan' | 'scrub' | 'sleep' | 'lift' | 'maybe-lift';
  at: number;
  offset: number;
  cross: number;
  pointer: number;
  /** The playing song and the pressed one, to notice when the queue moves on mid-gesture. */
  playing: string;
  songKey: string;
  /** Position in the playing song when the press began. */
  baseMs: number;
  song: number;
  moved: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

const HOLD_MS = 340;

/**
 * Drawing and touch for the thin tape strip. The canvas redraws only as often as the picture really
 * changes, so it stays cheap over hours of listening.
 */
export function useTapeCanvas(ref: RefObject<HTMLCanvasElement | null>, { pps, head, paint }: Options) {
  const offset = useRef(0);
  const held = useRef(-1);
  const gap = useRef<number | null>(null);
  const preview = useRef<{ scrubMs: number | null; sleepMs: number | null }>({ scrubMs: null, sleepMs: null });
  const dirty = useRef(true);
  const [away, setAway] = useState(false);
  const theme = useRef<Theme | null>(null);
  const live = useRef({ pps, paint, head });
  live.current = { pps, paint, head };

  const api = useRef({
    scene(): Scene {
      const { playback, sleepTimer } = usePlayerStore.getState();
      const { playbackSpeed: speed } = useSettingsStore.getState();
      const index = currentIndexOf(playback);
      const layout = layoutTape(playback.queue, index, preview.current.scrubMs ?? playheadMs(), playback.durationMs);
      return {
        playback,
        layout,
        index,
        theme: (theme.current ??= readTheme()),
        held: held.current,
        gap: gap.current,
        sleepMs: preview.current.sleepMs ?? sleepPoint(sleepTimer, layout, index, speed),
      };
    },
    redraw() {
      dirty.current = true;
    },
    setGap(next: number | null) {
      if (gap.current !== next) {
        gap.current = next;
        dirty.current = true;
      }
    },
    toNow() {
      offset.current = 0;
      dirty.current = true;
      setAway(false);
    },
    /** Time on the tape under a point of the screen. */
    msAt(x: number): number {
      const r = ref.current?.getBoundingClientRect();
      if (!r) return 0;
      const p = live.current.pps;
      return ((x - r.left - r.width * live.current.head + offset.current) / p) * 1000;
    },
    gapAt(x: number): number {
      const s = api.current.scene();
      return dropIndex(s.layout, s.index, api.current.msAt(x));
    },
  });

  useEffect(() => {
    offset.current = 0;
    dirty.current = true;
    setAway(false);
  }, [pps]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let raf = 0;
    let last = 0;
    const frame = (t: number) => {
      raf = requestAnimationFrame(frame);
      const playing = usePlayerStore.getState().playback.status === 'playing';
      // Half a pixel of travel is the smallest step worth a redraw.
      const every = playing ? Math.max(33, Math.min(500, 500 / live.current.pps)) : 1000;
      if (!dirty.current && t - last < every) return;
      dirty.current = false;
      last = t;
      const l = live.current;
      l.paint(canvas, api.current.scene(), l.pps, offset.current, canvas.clientWidth * l.head);
    };
    raf = requestAnimationFrame(frame);
    const redraw = api.current.redraw;
    const stops = [usePlayerStore.subscribe(redraw), useSettingsStore.subscribe(redraw), onTapeData(redraw)];
    const size = new ResizeObserver(redraw);
    size.observe(canvas);
    const themeWatch = new MutationObserver(() => {
      theme.current = null;
      redraw();
    });
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    void Promise.all(['750 19px "Archivo Condensed"', '600 13px Archivo'].map((f) => document.fonts.load(f))).then(redraw, () => undefined);
    return () => {
      cancelAnimationFrame(raf);
      stops.forEach((stop) => stop());
      size.disconnect();
      themeWatch.disconnect();
    };
  }, [ref]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const a = api.current;
    let press: Press | null = null;
    const moveOffset = (px: number) => {
      const s = a.scene();
      const p = live.current.pps / 1000;
      const from = s.layout.starts.length > 0 ? s.layout.starts[0] : 0;
      offset.current = Math.max(from * p, Math.min(Math.max(0, s.layout.end * p), px));
      dirty.current = true;
      setAway(Math.abs(offset.current) > 30);
    };
    const playingKey = () => {
      const { currentTrack, queueIndex } = usePlayerStore.getState().playback;
      return currentTrack ? `${queueIndex}:${keyOf(currentTrack)}` : '';
    };
    const lift = () => {
      if (press && press.song > a.scene().index) {
        press.kind = 'lift';
        held.current = press.song;
        a.setGap(press.song);
        triggerHaptic('medium');
      }
    };

    const down = (e: PointerEvent) => {
      // One finger at a time: a second one must not take over the gesture.
      if (e.button !== 0 || press) return;
      const s = a.scene();
      if (s.playback.queue.length === 0) return;
      const ms = a.msAt(e.clientX);
      const p = live.current.pps / 1000;
      const song = songAt(s.layout, ms)?.index ?? -1;
      const mouse = e.pointerType === 'mouse';
      const reach = mouse ? 12 : 24;
      const onSleep = s.sleepMs !== null && Math.abs(ms - s.sleepMs) * p < reach + 4;
      const onHead = s.index >= 0 && Math.abs(ms) * p < reach;
      press = {
        kind: onSleep ? 'sleep' : onHead ? 'scrub' : mouse && song > s.index ? 'maybe-lift' : 'pan',
        at: e.clientX,
        cross: e.clientY,
        pointer: e.pointerId,
        offset: offset.current,
        playing: playingKey(),
        songKey: s.playback.queue[song] ? keyOf(s.playback.queue[song]) : '',
        baseMs: playheadMs(),
        song,
        moved: false,
      };
      if (!mouse && press.kind === 'pan') press.timer = setTimeout(lift, HOLD_MS);
      canvas.setPointerCapture(e.pointerId);
    };

    const move = (e: PointerEvent) => {
      if (!press || e.pointerId !== press.pointer) return;
      const d = e.clientX - press.at;
      // A swipe across the tape is not a tap.
      if (Math.abs(e.clientY - press.cross) > 14 && press.kind !== 'lift') {
        press.moved = true;
        clearTimeout(press.timer);
      }
      if (!press.moved && press.kind !== 'lift' && Math.abs(d) < 6) return;
      if (!press.moved) {
        press.moved = true;
        clearTimeout(press.timer);
        if (press.kind === 'maybe-lift') lift();
      }
      const p = live.current.pps / 1000;
      if (press.kind === 'lift') {
        a.setGap(a.gapAt(e.clientX));
      } else if (press.kind === 'sleep') {
        preview.current.sleepMs = Math.max(60_000, a.msAt(e.clientX));
        dirty.current = true;
      } else if (press.kind === 'scrub') {
        const pb = usePlayerStore.getState().playback;
        preview.current.scrubMs = Math.max(0, Math.min(pb.durationMs || Infinity, press.baseMs + d / p));
        dirty.current = true;
      } else {
        moveOffset(press.offset - d);
      }
    };

    const finish = (e: PointerEvent, cancelled: boolean) => {
      const q = press;
      if (!q || e.pointerId !== q.pointer) return;
      press = null;
      clearTimeout(q.timer);
      const store = usePlayerStore.getState();
      const { scrubMs, sleepMs } = preview.current;
      preview.current = { scrubMs: null, sleepMs: null };
      const from = held.current;
      const to = gap.current;
      held.current = -1;
      a.setGap(null);
      dirty.current = true;
      if (cancelled) return;
      if (q.kind === 'lift') {
        const { queue } = store.playback;
        // The queue may have changed under the finger: only move the song that was picked up.
        if (from >= 0 && to !== null && queue[from] && keyOf(queue[from]) === q.songKey) {
          const target = reorderTarget(from, to);
          if (target !== from && target > currentIndexOf(store.playback) && from > currentIndexOf(store.playback)) void store.reorderQueue(from, target);
        }
        return;
      }
      if (q.moved) {
        if (scrubMs !== null && playingKey() === q.playing) void store.seek(Math.round(scrubMs));
        if (sleepMs !== null) void store.setSleepTimer({ minutes: sleepMinutesAt(sleepMs, useSettingsStore.getState().playbackSpeed) });
        return;
      }
      const s = a.scene();
      const hit = songAt(s.layout, a.msAt(e.clientX));
      if (!hit) return;
      offset.current = 0;
      setAway(false);
      if (hit.index === s.index) void store.seek(Math.round(hit.intoMs));
      else void store.playIndex(hit.index);
    };

    const up = (e: PointerEvent) => finish(e, false);
    const cancel = (e: PointerEvent) => finish(e, true);
    const menu = (e: MouseEvent) => {
      e.preventDefault();
      // A long press on touch lifts the song instead.
      if (press && press.kind !== 'pan' && press.kind !== 'maybe-lift') return;
      if ((e as PointerEvent).pointerType === 'touch') return;
      const s = a.scene();
      const hit = songAt(s.layout, a.msAt(e.clientX));
      if (hit) useNavigationStore.getState().openContextMenu(s.playback.queue[hit.index], hit.index);
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      moveOffset(offset.current + d * (e.deltaMode === 1 ? 20 : 1));
    };

    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', cancel);
    canvas.addEventListener('contextmenu', menu);
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => {
      clearTimeout(press?.timer);
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', cancel);
      canvas.removeEventListener('contextmenu', menu);
      canvas.removeEventListener('wheel', wheel);
    };
  }, [ref]);

  // A new song: come back to the playhead unless the person is in the middle of something.
  const songKey = usePlayerStore((s) => `${s.playback.queueIndex}:${s.playback.currentTrack?.id}`);
  useEffect(() => {
    if (held.current < 0) api.current.toNow();
  }, [songKey]);

  return { away, api: api.current };
}
