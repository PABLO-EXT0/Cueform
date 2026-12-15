import { ChevronRight, Disc3, Heart, Loader2, MicVocal, Music2, PanelRightClose } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { mediaKey } from '../../stores/utils';
import type { Lyrics } from '../../types';
import { formatDurationMs, formatStreamQualityBadge } from '../shared/format';
import { QueuePanel } from '../shared/QueuePanel';
import { TrackArt } from '../shared/TrackArt';

type StageTab = 'now' | 'lyrics' | 'queue';

const EQ_BAR_HEIGHTS = ['h-3', 'h-4', 'h-2.5', 'h-3.5'] as const;
const EQ_BAR_DELAYS = ['0ms', '160ms', '320ms', '90ms'] as const;

function computeActiveLyricIndex(
  trackId: string | undefined,
  lyrics: Lyrics | null,
  positionMs: number,
): number {
  if (!trackId || !lyrics || lyrics.trackId !== trackId || !lyrics.synced) {
    return -1;
  }
  for (let idx = 0; idx < lyrics.lines.length; idx += 1) {
    const line = lyrics.lines[idx];
    const nextLine = lyrics.lines[idx + 1];
    if (positionMs >= line.timeMs && (!nextLine || positionMs < nextLine.timeMs)) {
      return idx;
    }
  }
  return -1;
}

/** Collapsible desktop right-side glass stage dock with Now Playing, synced Lyrics, and Queue tabs. */
export function DesktopStage({
  onClose,
  compact = false,
}: {
  onClose?: () => void;
  compact?: boolean;
}) {
  const [tab, setTab] = useState<StageTab>('now');

  const track = usePlayerStore((s) => s.playback.currentTrack);
  const stream = usePlayerStore((s) => s.playback.currentStream);
  const isPlaying = usePlayerStore((s) => s.playback.status === 'playing');
  const lyrics = usePlayerStore((s) => s.lyrics);
  const lyricsLoading = usePlayerStore((s) => s.lyricsLoading);
  const seek = usePlayerStore((s) => s.seek);
  const activeLyricIndex = usePlayerStore((s) =>
    computeActiveLyricIndex(s.playback.currentTrack?.id, s.lyrics, s.playback.positionMs),
  );

  const qualityBadge = formatStreamQualityBadge(stream);

  const isLiked = useLibraryStore((s) =>
    track ? Boolean(s.likedIds[mediaKey(track.pluginId, track.id)]) : false,
  );
  const toggleLike = useLibraryStore((s) => s.toggleLike);

  const lastRequestedTrackIdRef = useRef<string | null>(null);
  const lyricLineRefs = useRef<Record<number, HTMLButtonElement | null>>({});

  useEffect(() => {
    if (tab !== 'lyrics') {
      lastRequestedTrackIdRef.current = null;
      return;
    }
    if (!track || lyricsLoading) {
      return;
    }
    if (lyrics?.trackId === track.id || lastRequestedTrackIdRef.current === track.id) {
      return;
    }
    lastRequestedTrackIdRef.current = track.id;
    void usePlayerStore.getState().fetchLyrics(track, false);
  }, [tab, track, lyrics, lyricsLoading]);

  useEffect(() => {
    if (tab !== 'lyrics' || activeLyricIndex < 0) {
      return;
    }
    const activeButton = lyricLineRefs.current[activeLyricIndex];
    if (activeButton && typeof activeButton.scrollIntoView === 'function') {
      activeButton.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [tab, activeLyricIndex]);

  const hasTrackLyrics = Boolean(track && lyrics && lyrics.trackId === track.id);
  const previewLines = useMemo(() => {
    if (!hasTrackLyrics || !lyrics) {
      return null;
    }
    if (lyrics.synced && lyrics.lines.length > 0) {
      const idx = activeLyricIndex >= 0 ? activeLyricIndex : 0;
      return {
        primary: lyrics.lines[idx]?.text ?? '',
        secondary: lyrics.lines[idx + 1]?.text ?? null,
      };
    }
    if (lyrics.plainText) {
      const snippet = lyrics.plainText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 2);
      if (snippet.length > 0) {
        return {
          primary: snippet[0],
          secondary: snippet[1] ?? null,
        };
      }
    }
    return null;
  }, [hasTrackLyrics, lyrics, activeLyricIndex]);

  return (
    <aside
      aria-label="Now Playing stage"
      className={`v-glass-shell desktop-stage flex shrink-0 flex-col overflow-hidden rounded-[24px] p-4 ${
        compact ? 'desktop-stage--overlay' : ''
      }`}
    >
      {/* Top segmented tabs + optional collapse button (zero nested backdrop-blur) */}
      <div className="mb-4 flex items-center gap-2">
        <div
          role="tablist"
          aria-label="Stage sections"
          className="flex min-w-0 flex-1 items-center gap-1 rounded-full border border-white/[0.11] bg-white/[0.06] p-1"
        >
          {(
            [
              { id: 'now', label: 'Now Playing' },
              { id: 'lyrics', label: 'Lyrics' },
              { id: 'queue', label: 'Queue' },
            ] as const
          ).map(({ id, label }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(id)}
                className={`flex-1 truncate rounded-full px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                  active
                    ? 'bg-[rgba(var(--accent-rgb,228,190,120),0.18)] text-[var(--accent-gold,#E4BE78)] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                    : 'text-[#A09A8E] hover:text-[#F4F1EA]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {onClose && (
          <button
            type="button"
            aria-label="Collapse side stage"
            title="Collapse side stage"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/[0.1] bg-white/[0.06] text-[#A09A8E] transition-colors hover:border-white/[0.18] hover:bg-white/[0.1] hover:text-[#F4F1EA]"
          >
            <PanelRightClose className="h-4 w-4" strokeWidth={1.5} />
          </button>
        )}
      </div>

      {tab === 'now' && (
        <div className="screen-in flex min-h-0 flex-1 flex-col overflow-y-auto pr-0.5">
          {!track ? (
            <div className="flex flex-1 flex-col items-center justify-center px-4 py-10 text-center">
              <div className="v-glass-tile mb-4 flex h-24 w-24 items-center justify-center rounded-[24px]">
                <Disc3 className="h-10 w-10 text-[#6D685E]" strokeWidth={1.35} />
              </div>
              <p className="text-sm font-semibold text-[#F4F1EA]">Nothing playing</p>
              <p className="mt-1 max-w-[210px] text-xs leading-relaxed text-[#A09A8E]">
                Choose a track to view artwork, audio details, and synced lyrics.
              </p>
            </div>
          ) : (
            <div className="flex flex-1 flex-col gap-4">
              {/* Large rounded artwork with soft chameleon ambient radial wash */}
              <div className="desktop-stage-art relative mx-auto mt-1 w-full max-w-[256px]">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -inset-4 -z-10 rounded-[32px] opacity-80 transition-opacity duration-500"
                  style={{
                    background:
                      'radial-gradient(circle at 50% 45%, rgba(var(--art-ambient-rgb, 196, 138, 68), 0.56), rgba(var(--accent-rgb, 228, 190, 120), 0.16) 54%, transparent 78%)',
                  }}
                />
                <TrackArt
                  src={track.artworkUrl}
                  alt={track.title}
                  className="aspect-square w-full rounded-[22px] border-white/[0.14] bg-white/[0.06] shadow-[0_24px_48px_-16px_rgba(var(--art-ambient-rgb,196,138,68),0.78)]"
                  iconClassName="h-12 w-12"
                />
              </div>

              {/* Title, artist, live EQ bars, quality badge, like button */}
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2.5">
                  <div className="min-w-0 flex-1">
                    <h2 className="line-clamp-2 text-base font-semibold leading-snug tracking-tight text-[#F4F1EA]">
                      {track.title}
                    </h2>
                    <p className="mt-0.5 truncate text-xs text-[#A09A8E]">
                      {track.artists.join(', ')}
                      {track.album ? ` · ${track.album}` : ''}
                    </p>
                  </div>

                  <button
                    type="button"
                    aria-label={isLiked ? 'Unlike track' : 'Like track'}
                    aria-pressed={isLiked}
                    onClick={() => void toggleLike(track)}
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-colors ${
                      isLiked
                        ? 'border-[rgba(var(--accent-rgb,228,190,120),0.45)] bg-[rgba(var(--accent-rgb,228,190,120),0.16)] text-[var(--accent-gold,#E4BE78)]'
                        : 'border-white/[0.1] bg-white/[0.06] text-[#A09A8E] hover:bg-white/[0.1] hover:text-[#F4F1EA]'
                    }`}
                  >
                    <Heart
                      className={`h-4 w-4 ${isLiked ? 'fill-current' : ''}`}
                      strokeWidth={1.6}
                    />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="inline-flex h-4 items-end gap-[3px] px-0.5"
                    >
                      {EQ_BAR_HEIGHTS.map((heightCls, idx) => (
                        <span
                          key={idx}
                          style={{ animationDelay: EQ_BAR_DELAYS[idx] }}
                          className={`eq-bar block w-[3px] rounded-full bg-[var(--accent-gold,#E4BE78)] ${heightCls} ${
                            isPlaying ? '' : 'eq-paused'
                          }`}
                        />
                      ))}
                    </span>
                    <span className="text-[11px] font-medium text-[#A09A8E]">
                      {isPlaying ? 'Playing' : 'Paused'}
                    </span>
                  </div>

                  {qualityBadge && (
                    <span className="shrink-0 rounded-full border border-[rgba(var(--accent-rgb,228,190,120),0.4)] bg-[rgba(var(--accent-rgb,228,190,120),0.14)] px-2.5 py-0.5 text-[10px] font-semibold tabular-nums text-[var(--accent-gold,#E4BE78)]">
                      {qualityBadge}
                    </span>
                  )}
                </div>
              </div>

              {/* Clickable synced-lyrics preview card (zero backdrop-blur) */}
              <button
                type="button"
                onClick={() => setTab('lyrics')}
                className="v-glass-tile group mt-auto flex w-full flex-col gap-2 rounded-[16px] p-3.5 text-left transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--accent-gold,#E4BE78)]">
                    <MicVocal className="h-3.5 w-3.5" strokeWidth={1.6} />
                    <span>Lyrics</span>
                  </span>
                  <span className="inline-flex items-center gap-0.5 text-[11px] text-[#A09A8E] transition-colors group-hover:text-[#F4F1EA]">
                    <span>{hasTrackLyrics && lyrics?.synced ? 'Synced' : 'Open'}</span>
                    <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.6} />
                  </span>
                </div>

                {previewLines ? (
                  <div className="space-y-1">
                    <p className="line-clamp-2 text-xs font-medium leading-relaxed text-[#F4F1EA]">
                      {previewLines.primary}
                    </p>
                    {previewLines.secondary && (
                      <p className="line-clamp-1 text-xs text-[#A09A8E]">
                        {previewLines.secondary}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-[#A09A8E]">
                    {lyricsLoading
                      ? 'Loading lyrics…'
                      : 'Tap to load and follow synced lyrics'}
                  </p>
                )}
              </button>
            </div>
          )}
        </div>
      )}

      {tab === 'lyrics' && (
        <div className="screen-in flex min-h-0 flex-1 flex-col overflow-y-auto pr-0.5">
          {!track ? (
            <div className="flex flex-1 flex-col items-center justify-center px-4 py-10 text-center">
              <Music2 className="mb-3 h-8 w-8 text-[#6D685E]" strokeWidth={1.4} />
              <p className="text-sm font-medium text-[#F4F1EA]">No active track</p>
              <p className="mt-1 text-xs text-[#A09A8E]">
                Play a track to view lyrics.
              </p>
            </div>
          ) : lyricsLoading ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-xs text-[#A09A8E]">
              <Loader2 className="h-5 w-5 animate-spin text-[var(--accent-gold,#E4BE78)]" strokeWidth={1.6} />
              <span>Loading lyrics…</span>
            </div>
          ) : !lyrics || lyrics.trackId !== track.id ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-10 text-center">
              <MicVocal className="h-8 w-8 text-[#6D685E]" strokeWidth={1.4} />
              <p className="text-xs text-[#A09A8E]">
                No lyrics returned for this track.
              </p>
              <button
                type="button"
                onClick={() => {
                  lastRequestedTrackIdRef.current = track.id;
                  void usePlayerStore.getState().fetchLyrics(track, false);
                }}
                className="rounded-full border border-white/[0.12] bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-[#F4F1EA] transition-colors hover:border-[rgba(var(--accent-rgb,228,190,120),0.4)] hover:bg-white/[0.1]"
              >
                Retry
              </button>
            </div>
          ) : lyrics.synced && lyrics.lines.length > 0 ? (
            <div className="space-y-2.5">
              <p className="px-1 text-[11px] text-[#6D685E]">
                {lyrics.source} · Synced (click a line to seek)
              </p>
              <ul className="space-y-1">
                {lyrics.lines.map((line, idx) => {
                  const isActive = idx === activeLyricIndex;
                  return (
                    <li key={`${line.timeMs}-${idx}`}>
                      <button
                        ref={(el) => {
                          lyricLineRefs.current[idx] = el;
                        }}
                        type="button"
                        aria-current={isActive ? 'true' : undefined}
                        onClick={() => void seek(line.timeMs)}
                        className={`w-full rounded-[12px] border px-3 py-2 text-left transition-colors ${
                          isActive
                            ? 'border-[rgba(var(--accent-rgb,228,190,120),0.42)] bg-[rgba(var(--accent-rgb,228,190,120),0.15)] text-[var(--accent-gold,#E4BE78)]'
                            : 'border-transparent text-[#F4F1EA]/85 hover:bg-white/[0.06] hover:text-[#F4F1EA]'
                        }`}
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-xs font-medium leading-relaxed">
                            {line.text}
                          </span>
                          <span className="shrink-0 text-[10px] tabular-nums text-[#6D685E]">
                            {formatDurationMs(line.timeMs)}
                          </span>
                        </div>
                        {line.translation && (
                          <p className="mt-0.5 text-[11px] text-[#A09A8E]">
                            {line.translation}
                          </p>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : (
            <div className="space-y-2.5">
              <p className="text-[11px] text-[#6D685E]">
                {lyrics.source} · Plain text
              </p>
              <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-[#F4F1EA]/90">
                {lyrics.plainText || 'Lyrics content is empty'}
              </pre>
            </div>
          )}
        </div>
      )}

      {tab === 'queue' && (
        <div className="screen-in flex min-h-0 flex-1 flex-col overflow-y-auto">
          <QueuePanel compact />
        </div>
      )}
    </aside>
  );
}
