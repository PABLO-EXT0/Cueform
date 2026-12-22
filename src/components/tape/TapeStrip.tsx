import { useRef } from 'react';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { formatDurationMs } from '../shared/format';
import { applySeekDelta } from '../shared/uiMath';
import { paintTape } from './paint';
import { playheadMs } from './playhead';
import { useTapeDrag } from './tapeDrag';
import { useTapeCanvas } from './useTapeCanvas';

const HEAD = 0.3;
const PPS = 1.7;

/** The thin queue strip above the phone's player bar. The desktop uses StackStrip. */
export function TapeStrip() {
  const ref = useRef<HTMLCanvasElement>(null);
  const { away, api } = useTapeCanvas(ref, {
    pps: PPS,
    head: HEAD,
    paint: paintTape,
  });
  const track = usePlayerStore((s) => s.playback.currentTrack);
  const durationMs = usePlayerStore((s) => s.playback.durationMs || s.playback.currentTrack?.durationMs || 0);
  const positionMs = usePlayerStore((s) => s.playback.positionMs);
  const count = usePlayerStore((s) => s.playback.queue.length);
  const seek = usePlayerStore((s) => s.seek);

  return (
    <div className="tape-strip relative h-[54px]" data-no-sheet-swipe="true">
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
          The tape is empty
        </p>
      )}
      {away && (
        <button type="button" onClick={api.toNow} className="v-btn v-btn-primary absolute right-4 top-2">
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
