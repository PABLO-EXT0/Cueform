import {
  Heart,
  ListMusic,
  Loader2,
  MicVocal,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { mediaKey } from '../../stores/utils';
import type { Lyrics } from '../../types';
import { EqualizerModal } from '../shared/EqualizerModal';
import { formatDurationMs, formatStreamQualityBadge } from '../shared/format';
import { QueuePanel } from '../shared/QueuePanel';
import { TrackArt } from '../shared/TrackArt';
import { VideoStage } from '../shared/VideoStage';
import { Waveform } from '../shared/Waveform';
import { type StageTab, useStageTab } from './stageTab';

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

const ICON_BTN =
  'flex h-9 w-9 items-center justify-center rounded-md text-[#9a9ca0] transition-colors hover:bg-[#292a2c] hover:text-[#ececec] disabled:opacity-40';

/** Large dismissible Now Playing dialog: sleeve, vinyl and transport on the left; Queue and Lyrics on the right. */
export function DesktopStage() {
  const open = usePlayerStore((s) => s.nowPlayingOpen);
  const close = usePlayerStore((s) => s.closeNowPlaying);
  const tab = useStageTab((s) => s.tab);
  const setTab = useStageTab((s) => s.setTab);

  const playback = usePlayerStore((s) => s.playback);
  const mediaMode = usePlayerStore((s) => s.mediaMode);
  const setMediaMode = usePlayerStore((s) => s.setMediaMode);
  const togglePlayPause = usePlayerStore((s) => s.togglePlayPause);
  const next = usePlayerStore((s) => s.next);
  const prev = usePlayerStore((s) => s.prev);
  const seek = usePlayerStore((s) => s.seek);
  const changeVolume = usePlayerStore((s) => s.changeVolume);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const cycleRepeatMode = usePlayerStore((s) => s.cycleRepeatMode);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const lyricsLoading = usePlayerStore((s) => s.lyricsLoading);
  const activeLyricIndex = usePlayerStore((s) =>
    computeActiveLyricIndex(s.playback.currentTrack?.id, s.lyrics, s.playback.positionMs),
  );

  const track = playback.currentTrack;
  const isPlaying = playback.status === 'playing';
  const isLoading = playback.status === 'loading';
  const durationMs = playback.durationMs || track?.durationMs || 0;
  const positionMs = Math.min(playback.positionMs, durationMs || playback.positionMs);
  const volumePct = Math.min(100, Math.max(0, playback.volume * 100));
  const qualityBadge = formatStreamQualityBadge(playback.currentStream);

  const isLiked = useLibraryStore((s) =>
    track ? Boolean(s.likedIds[mediaKey(track.pluginId, track.id)]) : false,
  );
  const toggleLike = useLibraryStore((s) => s.toggleLike);

  const [eqOpen, setEqOpen] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const lastRequestedTrackIdRef = useRef<string | null>(null);
  const lyricLineRefs = useRef<Record<number, HTMLButtonElement | null>>({});

  // Focus handling: move focus in on open, restore it on close, keep Tab inside, Escape dismisses.
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (eqOpen) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const items = dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input, [tabindex]:not([tabindex="-1"])',
      );
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !dialogRef.current.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !dialogRef.current.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      previous?.focus?.();
    };
  }, [open, close, eqOpen]);

  // Every plain open starts on Queue; openStage('lyrics') sets the tab before opening.
  useEffect(() => {
    if (!open) setTab('queue');
  }, [open, setTab]);

  useEffect(() => {
    if (!open || tab !== 'lyrics') {
      lastRequestedTrackIdRef.current = null;
      return;
    }
    if (!track || lyricsLoading) return;
    if (lyrics?.trackId === track.id || lastRequestedTrackIdRef.current === track.id) return;
    lastRequestedTrackIdRef.current = track.id;
    void usePlayerStore.getState().fetchLyrics(track, false);
  }, [open, tab, track, lyrics, lyricsLoading]);

  useEffect(() => {
    if (!open || tab !== 'lyrics' || activeLyricIndex < 0) return;
    lyricLineRefs.current[activeLyricIndex]?.scrollIntoView?.({
      behavior: 'smooth',
      block: 'center',
    });
  }, [open, tab, activeLyricIndex]);

  if (!open) return null;

  const tabs: Array<{ id: StageTab; label: string; Icon: typeof ListMusic }> = [
    { id: 'queue', label: 'Queue', Icon: ListMusic },
    { id: 'lyrics', label: 'Lyrics', Icon: MicVocal },
  ];

  function renderLyrics() {
    if (!track) {
      return <p className="py-10 text-center text-sm text-[#9a9ca0]">Play a track to view lyrics.</p>;
    }
    if (lyricsLoading) {
      return (
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-[#9a9ca0]">
          <Loader2 className="h-4 w-4 animate-spin text-[#ff783c]" strokeWidth={1.6} />
          <span>Loading lyrics…</span>
        </div>
      );
    }
    if (!lyrics || lyrics.trackId !== track.id) {
      return (
        <div className="flex flex-col items-center gap-3 py-10 text-center">
          <p className="text-sm text-[#9a9ca0]">No lyrics returned for this track.</p>
          <button
            type="button"
            onClick={() => {
              lastRequestedTrackIdRef.current = track.id;
              void usePlayerStore.getState().fetchLyrics(track, false);
            }}
            className="rounded-md bg-[#292a2c] px-3 py-1.5 text-sm font-medium text-[#ececec] hover:bg-[#333437]"
          >
            Retry
          </button>
        </div>
      );
    }
    if (lyrics.synced && lyrics.lines.length > 0) {
      return (
        <div className="space-y-2">
          <p className="text-xs text-[#9a9ca0]">{lyrics.source} · Synced, select a line to seek</p>
          <ul className="space-y-0.5">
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
                    className={`flex w-full items-baseline justify-between gap-3 rounded-md px-3 py-2 text-left transition-colors ${
                      isActive
                        ? 'bg-[#292a2c] text-[#ff783c]'
                        : 'text-[#ececec]/80 hover:bg-[#222325] hover:text-[#ececec]'
                    }`}
                  >
                    <span>
                      <span className="text-sm font-medium leading-relaxed">{line.text}</span>
                      {line.translation && (
                        <span className="mt-0.5 block text-xs text-[#9a9ca0]">{line.translation}</span>
                      )}
                    </span>
                    <span className="shrink-0 text-[11px] tabular-nums text-[#6f7176]">
                      {formatDurationMs(line.timeMs)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      );
    }
    return (
      <div className="space-y-2">
        <p className="text-xs text-[#9a9ca0]">{lyrics.source} · Plain text</p>
        <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-[#ececec]/90">
          {lyrics.plainText || 'Lyrics content is empty'}
        </pre>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4 lg:p-8"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Now Playing"
        className="flex h-[min(720px,100%)] w-full max-w-[1180px] flex-row overflow-hidden rounded-xl border border-[#2f3032] bg-[#1b1c1e] shadow-2xl"
      >
        {/* Left: sleeve + vinyl + transport */}
        <section className="flex min-w-0 flex-1 flex-col overflow-y-auto p-5 lg:p-8 [@media(max-height:680px)]:p-3">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold tracking-wide text-[#ececec]">Now playing</span>
            <div
              role="group"
              aria-label="Media mode"
              className="inline-flex rounded-md bg-[#292a2c] p-0.5"
            >
              {(['song', 'video'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={mediaMode === mode}
                  onClick={() => void setMediaMode(mode, mode === 'video')}
                  className={`rounded px-3 py-1 text-xs font-medium capitalize transition-colors ${
                    mediaMode === mode
                      ? 'bg-[#ff783c] text-[#161719]'
                      : 'text-[#9a9ca0] hover:text-[#ececec]'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-1 items-center justify-center py-6 [@media(max-height:680px)]:py-3">
            {mediaMode === 'video' ? (
              <div className="w-full max-w-xl">
                <VideoStage />
              </div>
            ) : (
              <div className="relative h-[min(300px,40vh)] w-[min(460px,100%)] [@media(max-height:680px)]:h-[min(220px,30vh)] [@media(max-height:680px)]:w-[min(100%,45vh,330px)]">
                <div
                  aria-hidden="true"
                  className={`absolute right-0 top-0 aspect-square h-full rounded-full border border-black bg-[repeating-radial-gradient(circle_at_center,#0d0d0e_0,#0d0d0e_2px,#19191b_3px,#0d0d0e_4px)] shadow-[0_12px_32px_-8px_rgba(0,0,0,0.8)] ${
                    isPlaying ? 'motion-safe:animate-[spin_8s_linear_infinite]' : ''
                  }`}
                >
                  <div className="absolute left-1/2 top-1/2 h-[34%] w-[34%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#ff783c]">
                    <div className="absolute left-1/2 top-1/2 h-[10%] w-[10%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#161719]" />
                  </div>
                </div>
                <TrackArt
                  src={track?.artworkUrl}
                  alt={track?.title}
                  className="relative aspect-square h-full rounded-md shadow-[0_16px_40px_-10px_rgba(0,0,0,0.85)]"
                  iconClassName="h-14 w-14"
                />
              </div>
            )}
          </div>

          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate text-3xl font-semibold tracking-tight text-[#ececec]">
                {track ? track.title : 'Nothing playing'}
              </h2>
              <p className="mt-1 truncate text-sm text-[#9a9ca0]">
                {track
                  ? `${track.artists.join(', ')}${track.album ? ` · ${track.album}` : ''}`
                  : 'Choose a track to start'}
                {qualityBadge && (
                  <span className="ml-2 rounded bg-[#292a2c] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-[#ff783c]">
                    {qualityBadge}
                  </span>
                )}
              </p>
            </div>
            {track && (
              <button
                type="button"
                aria-label={isLiked ? 'Unlike track' : 'Like track'}
                aria-pressed={isLiked}
                onClick={() => void toggleLike(track)}
                className={`${ICON_BTN} shrink-0 ${isLiked ? 'text-[#ff783c]' : ''}`}
              >
                <Heart className={`h-[18px] w-[18px] ${isLiked ? 'fill-current' : ''}`} strokeWidth={1.6} />
              </button>
            )}
          </div>

          <div className="mt-4 flex items-center gap-3 [@media(max-height:680px)]:mt-2">
            <span className="w-10 text-right text-xs tabular-nums text-[#9a9ca0]">
              {formatDurationMs(positionMs)}
            </span>
            <Waveform
              trackId={track?.id}
              positionMs={positionMs}
              durationMs={durationMs}
              disabled={!track || durationMs === 0}
              heightClass="h-7"
              onSeek={(ms) => void seek(ms)}
            />
            <span className="w-10 text-xs tabular-nums text-[#9a9ca0]">{formatDurationMs(durationMs)}</span>
          </div>

          <div className="mt-3 flex items-center justify-center gap-3 [@media(max-height:680px)]:mt-1">
            <button
              type="button"
              aria-label="Toggle shuffle"
              aria-pressed={playback.shuffle}
              onClick={() => void toggleShuffle()}
              className={`${ICON_BTN} ${playback.shuffle ? 'text-[#ff783c]' : ''}`}
            >
              <Shuffle className="h-[18px] w-[18px]" strokeWidth={1.6} />
            </button>
            <button type="button" aria-label="Previous track" disabled={!track} onClick={() => void prev()} className={ICON_BTN}>
              <SkipBack className="h-5 w-5 fill-current" strokeWidth={1.6} />
            </button>
            <button
              type="button"
              aria-label={isPlaying ? 'Pause' : 'Play'}
              disabled={!track && playback.queue.length === 0}
              onClick={() => void togglePlayPause()}
              className="flex h-14 w-14 items-center justify-center rounded-full bg-[#ff783c] text-[#161719] transition-[filter] hover:brightness-110 disabled:opacity-40"
            >
              {isLoading ? (
                <Loader2 className="h-6 w-6 animate-spin" strokeWidth={1.8} />
              ) : isPlaying ? (
                <Pause className="h-6 w-6 fill-current" strokeWidth={1.6} />
              ) : (
                <Play className="h-6 w-6 translate-x-0.5 fill-current" strokeWidth={1.6} />
              )}
            </button>
            <button
              type="button"
              aria-label="Next track"
              disabled={!track && playback.queue.length === 0}
              onClick={() => void next()}
              className={ICON_BTN}
            >
              <SkipForward className="h-5 w-5 fill-current" strokeWidth={1.6} />
            </button>
            <button
              type="button"
              aria-label={`Repeat mode: ${playback.repeatMode}`}
              onClick={() => void cycleRepeatMode()}
              className={`${ICON_BTN} ${playback.repeatMode !== 'off' ? 'text-[#ff783c]' : ''}`}
            >
              {playback.repeatMode === 'one' ? (
                <Repeat1 className="h-[18px] w-[18px]" strokeWidth={1.6} />
              ) : (
                <Repeat className="h-[18px] w-[18px]" strokeWidth={1.6} />
              )}
            </button>
          </div>

          <div className="mt-4 flex items-center justify-end gap-2 border-t border-[#2f3032] pt-3 [@media(max-height:680px)]:mt-2 [@media(max-height:680px)]:pt-1">
            <button
              type="button"
              aria-label={playback.volume === 0 ? 'Unmute' : 'Mute'}
              onClick={() => void changeVolume(playback.volume === 0 ? 0.8 : 0)}
              className={ICON_BTN}
            >
              {playback.volume === 0 ? (
                <VolumeX className="h-[18px] w-[18px]" strokeWidth={1.6} />
              ) : (
                <Volume2 className="h-[18px] w-[18px]" strokeWidth={1.6} />
              )}
            </button>
            <input
              type="range"
              aria-label="Volume"
              min={0}
              max={1}
              step={0.01}
              value={playback.volume}
              onChange={(e) => void changeVolume(Number(e.target.value))}
              style={{
                background: `linear-gradient(to right, #ff783c ${volumePct}%, rgba(255,255,255,0.16) ${volumePct}%)`,
              }}
              className="cueform-range h-[3px] w-28 rounded-full"
            />
            <button type="button" aria-label="Open equalizer" onClick={() => setEqOpen(true)} className={ICON_BTN}>
              <Sliders className="h-[18px] w-[18px]" strokeWidth={1.6} />
            </button>
          </div>
        </section>

        {/* Right: Queue / Lyrics */}
        <section className="flex min-w-0 w-[340px] shrink-0 flex-col border-l border-[#2f3032] bg-[#161719] p-5 lg:w-[420px] lg:p-6">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div role="tablist" aria-label="Now Playing sections" className="inline-flex rounded-md bg-[#292a2c] p-0.5">
              {tabs.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  onClick={() => setTab(id)}
                  className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                    tab === id ? 'bg-[#ff783c] text-[#161719]' : 'text-[#9a9ca0] hover:text-[#ececec]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" strokeWidth={1.7} />
                  {label}
                </button>
              ))}
            </div>
            <button
              ref={closeRef}
              type="button"
              aria-label="Close Now Playing"
              title="Close (Esc)"
              onClick={close}
              className={ICON_BTN}
            >
              <X className="h-[18px] w-[18px]" strokeWidth={1.7} />
            </button>
          </div>
          <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto">
            {tab === 'queue' ? <QueuePanel /> : renderLyrics()}
          </div>
        </section>
      </div>
      <EqualizerModal open={eqOpen} onClose={() => setEqOpen(false)} />
    </div>
  );
}
