import { useEffect, useRef } from 'react';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { formatDurationMs } from '../shared/format';
import { applySeekDelta } from '../shared/uiMath';
import { paintTape } from './paint';
import { playheadMs } from './playhead';
import { setTapeTarget, useTapeDrag } from './tapeDrag';
import { useTapeCanvas } from './useTapeCanvas';
import { useTapeZoom } from './useTapeZoom';

const HEAD = 0.3;

/** The queue as a strip of time. Tall on desktop; a thin one above the phone's player bar. */
export function TapeStrip({ mini = false }: { mini?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const zoom = useTapeZoom((s) => s.pps);
  const setPps = useTapeZoom((s) => s.setPps);
  const { away, tip, api } = useTapeCanvas(ref, {
    axis: 'x',
    pps: mini ? 1.7 : zoom,
    head: HEAD,
    paint: paintTape,
    onZoom: mini ? undefined : setPps,
  });
  const track = usePlayerStore((s) => s.playback.currentTrack);
  const durationMs = usePlayerStore((s) => s.playback.durationMs || s.playback.currentTrack?.durationMs || 0);
  const positionMs = usePlayerStore((s) => s.playback.positionMs);
  const count = usePlayerStore((s) => s.playback.queue.length);
  const seek = usePlayerStore((s) => s.seek);
  const dragging = useTapeDrag((s) => s.drag !== null);

  useEffect(() => {
    if (mini) return;
    const inside = (x: number, y: number) => {
      const r = ref.current?.getBoundingClientRect();
      return Boolean(r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
    };
    setTapeTarget({
      over: (x, y) => {
        const ok = inside(x, y);
        if (ok) api.setGap(api.gapAt(x, y));
        return ok;
      },
      drop: (x, y) => (inside(x, y) ? api.gapAt(x, y) : null),
      leave: () => api.setGap(null),
    });
    return () => setTapeTarget(null);
  }, [mini, api]);

  return (
    <div
      className={`tape-strip relative ${mini ? 'h-[54px]' : 'h-[150px] [@media(max-height:640px)]:h-[118px]'} ${dragging ? 'is-target' : ''}`}
      data-no-sheet-swipe="true"
    >
      <canvas
        ref={ref}
        role="slider"
        tabIndex={track ? 0 : -1}
        aria-label={track ? `Tape. ${track.title}, position in the song` : 'Tape'}
        aria-valuemin={0}
        aria-valuemax={durationMs}
        aria-valuenow={Math.round(Math.min(positionMs, durationMs || positionMs))}
        aria-valuetext={`${formatDurationMs(positionMs)} of ${formatDurationMs(durationMs)}`}
        onKeyDown={(e) => {
          const step = e.key === 'ArrowRight' ? 5000 : e.key === 'ArrowLeft' ? -5000 : 0;
          if (step && durationMs > 0) {
            e.preventDefault();
            void seek(applySeekDelta(playheadMs(), step, durationMs));
          }
        }}
        className="tape-canvas block h-full w-full"
      />
      {count === 0 && (
        <p className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 text-center text-sm font-semibold text-ink-2">
          {mini ? 'The tape is empty' : 'The tape is empty. Play something, or drag a song or an album here.'}
        </p>
      )}
      {tip && !dragging && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1 -translate-x-1/2 whitespace-nowrap rounded bg-ink px-2 py-0.5 text-xs font-semibold text-canvas"
          style={{ left: tip.x }}
        >
          {tip.text}
        </span>
      )}
      {away && (
        <button type="button" onClick={api.toNow} className={`v-btn v-btn-primary absolute right-4 ${mini ? 'top-2' : 'top-9'}`}>
          Back to now
        </button>
      )}
    </div>
  );
}

/** Label that follows the mouse while something is dragged to the tape. */
export function TapeGhost() {
  const drag = useTapeDrag((s) => s.drag);
  if (!drag) return null;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed z-[80] max-w-[280px] truncate rounded-md bg-ink px-3.5 py-2 text-sm font-bold text-canvas shadow-xl"
      style={{ left: drag.x + 12, top: drag.y - 18 }}
    >
      {drag.label}
    </div>
  );
}
