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

/** Docked mini-player: art, title, play and next under a progress line. */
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
  className = '',
}: MiniPlayerProps) {
  const pct = Math.max(0, Math.min(100, progressPct));
  return (
    <div className={`shrink-0 bg-soft ${className}`}>
      <div className="h-[3px] bg-soft-2" aria-hidden="true">
        <div className="h-full bg-acc transition-[width] duration-200" style={{ width: `${pct}%` }} />
      </div>
      <div className="flex items-center gap-1 py-2 pl-3 pr-2">
        <button
          type="button"
          aria-label="Open Now Playing"
          onClick={onOpen}
          className="press flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left"
        >
          {art}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-bold leading-tight text-ink">{title}</span>
            <span className="block truncate text-xs text-ink-2">{subtitle}</span>
          </span>
        </button>
        <button
          type="button"
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={onToggle}
          className="press flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-acc text-on-acc"
        >
          {loading ? (
            <Loader2 className="h-5 w-5 animate-spin" strokeWidth={2} />
          ) : playing ? (
            <Pause className="h-5 w-5" strokeWidth={1.6} fill="currentColor" />
          ) : (
            <Play className="h-5 w-5" strokeWidth={1.6} fill="currentColor" />
          )}
        </button>
        <button
          type="button"
          aria-label="Next"
          onClick={onNext}
          className="press flex h-12 w-12 shrink-0 items-center justify-center rounded-md text-ink"
        >
          <SkipForward className="h-5 w-5" strokeWidth={2} fill="currentColor" />
        </button>
      </div>
    </div>
  );
}
