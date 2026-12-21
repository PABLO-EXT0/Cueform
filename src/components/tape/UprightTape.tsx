import { useRef, useState } from 'react';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { formatDurationMs } from '../shared/format';
import { applySeekDelta } from '../shared/uiMath';
import { paintUprightTape } from './paint';
import { playheadMs } from './playhead';
import { useTapeCanvas } from './useTapeCanvas';

const VIEWS = [
  { label: 'Words', pps: 5.4 },
  { label: 'Songs', pps: 0.62 },
] as const;

/** Phone tape: runs top to bottom with each song's words printed where they are sung. */
export function UprightTape() {
  const ref = useRef<HTMLCanvasElement>(null);
  const [pps, setPps] = useState<number>(VIEWS[0].pps);
  const { away, api } = useTapeCanvas(ref, { axis: 'y', pps, head: 0.36, paint: paintUprightTape });
  const track = usePlayerStore((s) => s.playback.currentTrack);
  const durationMs = usePlayerStore((s) => s.playback.durationMs || s.playback.currentTrack?.durationMs || 0);
  const positionMs = usePlayerStore((s) => s.playback.positionMs);
  const seek = usePlayerStore((s) => s.seek);

  return (
    <div className="relative h-full min-h-0 w-full overflow-hidden bg-soft" data-no-sheet-swipe="true">
      <canvas
        ref={ref}
        role="slider"
        tabIndex={track ? 0 : -1}
        aria-orientation="vertical"
        aria-label={track ? `Tape. ${track.title}. Tap to play from there, hold a coming song to move it` : 'Tape'}
        aria-valuemin={0}
        aria-valuemax={durationMs}
        aria-valuenow={Math.round(Math.min(positionMs, durationMs || positionMs))}
        aria-valuetext={`${formatDurationMs(positionMs)} of ${formatDurationMs(durationMs)}`}
        onKeyDown={(e) => {
          const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 5000 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -5000 : 0;
          if (step && durationMs > 0) {
            e.preventDefault();
            void seek(applySeekDelta(playheadMs(), step, durationMs));
          }
        }}
        className="tape-canvas block h-full w-full"
      />
      {!track && (
        <p className="pointer-events-none absolute inset-0 flex items-center justify-center px-8 text-center text-base font-semibold text-ink-2">
          The tape is empty. Play something to start it.
        </p>
      )}
      {track && (
        <div role="group" aria-label="Tape zoom" className="seg absolute right-2.5 top-2.5 bg-canvas shadow-lg [&>button]:!min-h-11">
          {VIEWS.map((v) => (
            <button key={v.label} type="button" aria-pressed={pps === v.pps} onClick={() => setPps(v.pps)}>
              {v.label}
            </button>
          ))}
        </div>
      )}
      {away && (
        <button type="button" onClick={api.toNow} className="v-btn v-btn-primary absolute bottom-3 left-1/2 min-h-11 -translate-x-1/2 whitespace-nowrap !text-sm">
          Back to now
        </button>
      )}
    </div>
  );
}
