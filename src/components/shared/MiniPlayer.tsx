import { Loader2, Pause, Play, SkipForward } from 'lucide-react';
import type { ReactNode } from 'react';

interface MiniPlayerProps {
  title: string;
  subtitle: string;
  art: ReactNode;
  playing: boolean;
  loading?: boolean;
  /** Progress 0..100 shown as a hairline along the bottom edge. */
  progressPct: number;
  onOpen: () => void;
  onToggle: () => void;
  onNext: () => void;
  /** Extra classes for the outer card (margins, positioning). */
  className?: string;
}

/** Docked single-layer frosted-glass mini-player: art, title, next and a chameleon play button over a progress hairline. */
export function MiniPlayer({
  title,
  subtitle,
  art,
  playing,
  loading,
  progressPct,
  onOpen,
  onToggle,
  onNext,
  className = 'mx-3 mb-2',
}: MiniPlayerProps) {
  const pct = Math.max(0, Math.min(100, progressPct));
  return (
    <div
      className={`v-glass-capsule relative shrink-0 overflow-hidden rounded-md ${className}`}
    >
      <div className="flex items-center gap-2.5 px-2.5 py-2">
        <button
          type="button"
          aria-label="Open Now Playing"
          onClick={onOpen}
          className="press flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          {art}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-semibold leading-tight text-ink">
              {title}
            </span>
            <span className="mt-0.5 block truncate text-[12px] leading-tight text-ink-2">
              {subtitle}
            </span>
          </span>
        </button>
        <button
          type="button"
          aria-label="Next"
          onClick={onNext}
          className="press flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-ink-2 transition-colors hover:bg-ink/[0.08] hover:text-ink"
        >
          <SkipForward className="h-[18px] w-[18px]" strokeWidth={1.65} />
        </button>
        <button
          type="button"
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={onToggle}
          className="v-accent-btn press flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-acc text-on-acc"
        >
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.8} />
          ) : playing ? (
            <Pause className="h-4 w-4" strokeWidth={1.8} fill="currentColor" />
          ) : (
            <Play className="h-4 w-4 translate-x-[0.5px]" strokeWidth={1.8} fill="currentColor" />
          )}
        </button>
      </div>
      <div
        className="pointer-events-none absolute inset-x-4 bottom-0 h-[2px] rounded-full bg-ink/[0.10]"
        aria-hidden="true"
      >
        <div
          className="h-full rounded-full bg-acc transition-[width] duration-200"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
