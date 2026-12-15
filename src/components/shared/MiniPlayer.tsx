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
      className={`v-glass-capsule relative shrink-0 overflow-hidden rounded-[20px] shadow-[0_12px_32px_rgba(0,0,0,0.52)] ${className}`}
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
            <span className="block truncate text-[13px] font-semibold leading-tight text-[#F4F1EA]">
              {title}
            </span>
            <span className="mt-0.5 block truncate text-[11px] leading-tight text-[#A5A29B]">
              {subtitle}
            </span>
          </span>
        </button>
        <button
          type="button"
          aria-label="Next"
          onClick={onNext}
          className="press flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#A5A29B] transition-colors hover:bg-white/[0.08] hover:text-[#F4F1EA]"
        >
          <SkipForward className="h-[18px] w-[18px]" strokeWidth={1.65} />
        </button>
        <button
          type="button"
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={onToggle}
          className="v-accent-btn press flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent-gold,#E4BE78)] text-[#0B0D12]"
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
        className="pointer-events-none absolute inset-x-4 bottom-0 h-[2px] rounded-full bg-white/[0.10]"
        aria-hidden="true"
      >
        <div
          className="h-full rounded-full bg-[var(--accent-gold,#E4BE78)] transition-[width] duration-200"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
