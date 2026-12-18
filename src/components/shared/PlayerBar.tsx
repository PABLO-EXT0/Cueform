import {
  Check,
  ChevronDown,
  ChevronUp,
  Film,
  Heart,
  Loader2,
  MicVocal,
  PanelRight,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Speaker,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { type TouchEvent, useEffect, useRef, useState } from 'react';
import { usePlatform } from '../../hooks/usePlatform';
import { isTauriRuntime } from '../../services/tauri';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { mediaKey } from '../../stores/utils';
import { triggerHaptic } from '../../utils/haptics';
import { EqualizerModal } from './EqualizerModal';
import { formatDurationMs, formatStreamQualityBadge } from './format';
import { MiniPlayer } from './MiniPlayer';
import { TrackArt } from './TrackArt';
import { VideoStage } from './VideoStage';
import { Waveform } from './Waveform';

const MINI_SWIPE_THRESHOLD_PX = 60;

interface HorizontalTouchMeta {
  startX: number;
  startY: number;
  lastDx: number;
  swiping: boolean;
}

interface PlayerBarProps {
  stageOpen?: boolean;
  onToggleStage?: () => void;
}

/** Centered Floating Glass Capsule player on desktop and swipeable MiniPlayer on mobile. */
export function PlayerBar({ stageOpen, onToggleStage }: PlayerBarProps = {}) {
  const { isMobileLayout, isAndroid } = usePlatform();
  const playback = usePlayerStore((s) => s.playback);
  const mediaMode = usePlayerStore((s) => s.mediaMode);
  const videoInfo = usePlayerStore((s) => s.videoInfo);
  const videoExpanded = usePlayerStore((s) => s.videoExpanded);
  const setMediaMode = usePlayerStore((s) => s.setMediaMode);
  const setVideoExpanded = usePlayerStore((s) => s.setVideoExpanded);

  const togglePlayPause = usePlayerStore((s) => s.togglePlayPause);
  const next = usePlayerStore((s) => s.next);
  const prev = usePlayerStore((s) => s.prev);
  const seek = usePlayerStore((s) => s.seek);
  const changeVolume = usePlayerStore((s) => s.changeVolume);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const cycleRepeatMode = usePlayerStore((s) => s.cycleRepeatMode);
  const fetchLyrics = usePlayerStore((s) => s.fetchLyrics);
  const refreshState = usePlayerStore((s) => s.refreshState);
  const openNowPlaying = usePlayerStore((s) => s.openNowPlaying);
  const closeNowPlaying = usePlayerStore((s) => s.closeNowPlaying);
  const nowPlayingOpen = usePlayerStore((s) => s.nowPlayingOpen);

  const openSystemEqualizer = useSettingsStore((s) => s.openEqualizer);
  const audioDevices = useSettingsStore((s) => s.audioDevices);
  const loadAudioOutputDevices = useSettingsStore(
    (s) => s.loadAudioOutputDevices,
  );
  const selectAudioOutputDevice = useSettingsStore(
    (s) => s.selectAudioOutputDevice,
  );

  const inTauri = isTauriRuntime();
  const track = playback.currentTrack;
  const stream = playback.currentStream;
  const qualityBadge = formatStreamQualityBadge(stream);
  const durationMs = playback.durationMs || track?.durationMs || 0;
  const positionMs = Math.min(playback.positionMs, durationMs || playback.positionMs);
  const progressPct =
    durationMs > 0 ? Math.min(100, Math.max(0, (positionMs / durationMs) * 100)) : 0;
  const volumePct = Math.min(100, Math.max(0, playback.volume * 100));
  const isPlaying = playback.status === 'playing';
  const isLoading = playback.status === 'loading';
  // Backend error surfaced quietly in the bar's subtitle line instead of a blocking popup.
  const playbackError =
    playback.status === 'error' ? playback.error || 'Playback failed' : null;

  const isLiked = useLibraryStore((s) =>
    track ? Boolean(s.likedIds[mediaKey(track.pluginId, track.id)]) : false,
  );
  const toggleLike = useLibraryStore((s) => s.toggleLike);

  const touchMetaRef = useRef<HorizontalTouchMeta | null>(null);
  const suppressOpenClickRef = useRef(false);
  const devicePopoverRef = useRef<HTMLDivElement | null>(null);
  const [swipeOffsetX, setSwipeOffsetX] = useState(0);
  const [eqOpen, setEqOpen] = useState(false);
  const [devicePopoverOpen, setDevicePopoverOpen] = useState(false);
  const [devicesLoading, setDevicesLoading] = useState(false);

  const activeOutputDevice =
    audioDevices.find((d) => d.isActive) ??
    audioDevices.find((d) => d.isDefault);

  useEffect(() => {
    if (!devicePopoverOpen) {
      return;
    }
    const handleOutside = (event: MouseEvent) => {
      if (
        devicePopoverRef.current &&
        !devicePopoverRef.current.contains(event.target as Node)
      ) {
        setDevicePopoverOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDevicePopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [devicePopoverOpen]);

  const handleRefreshDevices = async () => {
    if (!inTauri || devicesLoading) {
      return;
    }
    setDevicesLoading(true);
    try {
      await loadAudioOutputDevices();
    } finally {
      setDevicesLoading(false);
    }
  };

  const handleToggleDevicePopover = () => {
    const nextOpen = !devicePopoverOpen;
    setDevicePopoverOpen(nextOpen);
    if (nextOpen && inTauri) {
      void handleRefreshDevices();
    }
  };

  const footerRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = footerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') {
      return;
    }
    const apply = () =>
      document.documentElement.style.setProperty('--playerbar-h', `${el.offsetHeight}px`);
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isMobileLayout]);

  const shouldPollState =
    inTauri &&
    (Boolean(track) || playback.status === 'playing' || playback.status === 'loading');

  useEffect(() => {
    if (!shouldPollState) {
      return;
    }
    const tick = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        return;
      }
      void refreshState();
    };
    const timer = setInterval(tick, 1000);
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        void refreshState();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    return () => {
      clearInterval(timer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [shouldPollState, refreshState]);

  function handleMiniTouchStart(e: TouchEvent<HTMLElement>): void {
    suppressOpenClickRef.current = false;
    if (e.touches.length !== 1) {
      return;
    }
    touchMetaRef.current = {
      startX: e.touches[0].clientX,
      startY: e.touches[0].clientY,
      lastDx: 0,
      swiping: false,
    };
  }

  function handleMiniTouchMove(e: TouchEvent<HTMLElement>): void {
    const meta = touchMetaRef.current;
    if (!meta || e.touches.length !== 1) {
      return;
    }

    const dx = e.touches[0].clientX - meta.startX;
    const dy = e.touches[0].clientY - meta.startY;

    if (!meta.swiping) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) {
        touchMetaRef.current = null;
        setSwipeOffsetX(0);
        return;
      }
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) {
        meta.swiping = true;
      }
    }

    if (meta.swiping) {
      meta.lastDx = dx;
      suppressOpenClickRef.current = true;
      setSwipeOffsetX(Math.max(-84, Math.min(84, dx)));
    }
  }

  function handleMiniTouchEnd(): void {
    const meta = touchMetaRef.current;
    touchMetaRef.current = null;
    setSwipeOffsetX(0);

    if (meta?.swiping) {
      if (meta.lastDx < -MINI_SWIPE_THRESHOLD_PX) {
        void next();
      } else if (meta.lastDx > MINI_SWIPE_THRESHOLD_PX) {
        void prev();
      }
    }
  }

  function handleMiniTouchCancel(): void {
    touchMetaRef.current = null;
    setSwipeOffsetX(0);
  }

  if (isMobileLayout) {
    if (!track) {
      return null;
    }
    return (
      <div
        onTouchStart={handleMiniTouchStart}
        onTouchMove={handleMiniTouchMove}
        onTouchEnd={handleMiniTouchEnd}
        onTouchCancel={handleMiniTouchCancel}
        style={{
          transform: swipeOffsetX !== 0 ? `translateX(${swipeOffsetX}px)` : undefined,
          transition:
            swipeOffsetX !== 0 ? 'none' : 'transform var(--dur-base) var(--ease-cueform)',
        }}
      >
        <MiniPlayer
          title={track.title}
          subtitle={track.artists.join(', ')}
          art={
            <TrackArt
              src={track.artworkUrl}
              alt={track.title}
              className="h-11 w-11 shrink-0 rounded-[12px]"
            />
          }
          playing={isPlaying}
          loading={isLoading}
          progressPct={progressPct}
          className="w-full"
          onOpen={() => {
            if (suppressOpenClickRef.current) {
              suppressOpenClickRef.current = false;
              return;
            }
            openNowPlaying();
          }}
          onToggle={() => {
            triggerHaptic('medium');
            void togglePlayPause();
          }}
          onNext={() => {
            triggerHaptic('light');
            void next();
          }}
        />
      </div>
    );
  }

  return (
    <>
      {/* Floating desktop VideoStage above the centered capsule */}
      {mediaMode === 'video' && videoExpanded && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[90px] z-30 flex justify-center px-4">
          <section
            aria-label="Video stage"
            className="pointer-events-auto v-glass-capsule w-full max-w-[680px] rounded-[24px] p-4"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Film
                    className="h-4 w-4 shrink-0 text-[var(--accent-gold,#E4BE78)]"
                    strokeWidth={1.6}
                  />
                  <span className="truncate text-xs font-medium text-[#F4F1EA]">
                    {track ? `${track.title} — ${track.artists.join(', ')}` : 'Video stage'}
                  </span>
                  {videoInfo && (
                    <span className="shrink-0 rounded-full border border-[rgba(var(--accent-rgb,228,190,120),0.38)] bg-[rgba(var(--accent-rgb,228,190,120),0.14)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-gold,#E4BE78)]">
                      {videoInfo.mode.toUpperCase()}
                    </span>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void setMediaMode('song', false)}
                    className="h-7 rounded-full border border-white/[0.12] bg-white/[0.06] px-2.5 text-xs font-medium text-[#A09A8E] transition-colors hover:bg-white/[0.12] hover:text-[#F4F1EA]"
                  >
                    Switch to Song
                  </button>
                  <button
                    type="button"
                    aria-label="Collapse video stage"
                    onClick={() => setVideoExpanded(false)}
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-white/[0.12] bg-white/[0.06] text-[#A09A8E] transition-colors hover:bg-white/[0.12] hover:text-[#F4F1EA]"
                  >
                    <ChevronDown className="h-4 w-4" strokeWidth={1.6} />
                  </button>
                </div>
              </div>

              <div className="mx-auto max-w-xl">
                <VideoStage />
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Centered Floating Glass Capsule */}
      <div className="pointer-events-none fixed inset-x-0 bottom-3.5 z-30 flex justify-center px-4">
        <footer
          ref={footerRef}
          className="pointer-events-auto v-glass-capsule flex w-full max-w-[860px] items-center gap-3 rounded-full px-3.5 py-2"
        >
          {/* Left: circular TrackArt + title/artist + compact quality badge */}
          <button
            type="button"
            aria-label="Toggle now playing panel"
            aria-expanded={nowPlayingOpen}
            onClick={() => (nowPlayingOpen ? closeNowPlaying() : openNowPlaying())}
            className="press flex min-w-0 max-w-[205px] shrink-0 items-center gap-2.5 rounded-full py-0.5 pr-1.5 text-left transition-colors hover:bg-white/[0.06]"
          >
            <TrackArt
              src={track?.artworkUrl}
              alt={track?.title}
              className="h-10 w-10 shrink-0 rounded-full shadow-[0_6px_16px_-6px_rgba(var(--art-ambient-rgb,196,138,68),0.85)]"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <p className="truncate text-xs font-semibold text-[#F4F1EA]">
                  {track ? track.title : 'Nothing playing'}
                </p>
                {qualityBadge && (
                  <span className="hidden shrink-0 rounded-full border border-[rgba(var(--accent-rgb,228,190,120),0.38)] bg-[rgba(var(--accent-rgb,228,190,120),0.14)] px-1.5 py-0.5 text-[9px] font-semibold tabular-nums text-[var(--accent-gold,#E4BE78)] sm:inline-block">
                    {qualityBadge}
                  </span>
                )}
              </div>
              {playbackError ? (
                <p
                  role="status"
                  title={playbackError}
                  className="truncate text-[11px] text-[#E0A08A]"
                >
                  {playbackError}
                </p>
              ) : (
                <p className="truncate text-[11px] text-[#A09A8E]">
                  {track ? track.artists.join(', ') : 'Select a track'}
                </p>
              )}
            </div>
          </button>

          {/* Center: Shuffle, Prev, Chameleon Play-Pause, Next, Repeat + inline Waveform */}
          <div
            data-testid="player-center-controls"
            className="flex min-w-0 flex-1 flex-col items-center gap-1"
          >
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Toggle shuffle"
                aria-pressed={playback.shuffle}
                onClick={() => void toggleShuffle()}
                className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
                  playback.shuffle
                    ? 'text-[var(--accent-gold,#E4BE78)]'
                    : 'text-[#A09A8E] hover:bg-white/[0.08] hover:text-[#F4F1EA]'
                }`}
              >
                <Shuffle className="h-3.5 w-3.5" strokeWidth={1.6} />
              </button>

              <button
                type="button"
                aria-label="Previous track"
                onClick={() => {
                  triggerHaptic('light');
                  void prev();
                }}
                disabled={!track}
                className="flex h-7 w-7 items-center justify-center rounded-full text-[#F4F1EA] transition-colors hover:bg-white/[0.08] disabled:opacity-40"
              >
                <SkipBack className="h-3.5 w-3.5 fill-current" strokeWidth={1.6} />
              </button>

              <button
                type="button"
                aria-label={isPlaying ? 'Pause' : 'Play'}
                onClick={() => {
                  triggerHaptic('medium');
                  void togglePlayPause();
                }}
                disabled={!track && playback.queue.length === 0}
                className="v-accent-btn press flex h-9 w-9 items-center justify-center rounded-full bg-[var(--accent-gold,#E4BE78)] text-[#0B0D12]"
              >
                {isLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.7} />
                ) : (
                  <span className="pp-icon" data-playing={isPlaying ? '1' : '0'}>
                    <Play className="h-4 w-4 translate-x-0.5 fill-current" strokeWidth={1.6} />
                    <Pause className="h-4 w-4 fill-current" strokeWidth={1.6} />
                  </span>
                )}
              </button>

              <button
                type="button"
                aria-label="Next track"
                onClick={() => {
                  triggerHaptic('light');
                  void next();
                }}
                disabled={!track && playback.queue.length === 0}
                className="flex h-7 w-7 items-center justify-center rounded-full text-[#F4F1EA] transition-colors hover:bg-white/[0.08] disabled:opacity-40"
              >
                <SkipForward className="h-3.5 w-3.5 fill-current" strokeWidth={1.6} />
              </button>

              <button
                type="button"
                aria-label={`Repeat mode: ${playback.repeatMode}`}
                onClick={() => void cycleRepeatMode()}
                className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
                  playback.repeatMode !== 'off'
                    ? 'text-[var(--accent-gold,#E4BE78)]'
                    : 'text-[#A09A8E] hover:bg-white/[0.08] hover:text-[#F4F1EA]'
                }`}
              >
                {playback.repeatMode === 'one' ? (
                  <Repeat1 className="h-3.5 w-3.5" strokeWidth={1.6} />
                ) : (
                  <Repeat className="h-3.5 w-3.5" strokeWidth={1.6} />
                )}
              </button>
            </div>

            <div className="flex w-full items-center gap-2">
              <span className="w-8 text-right text-[10px] tabular-nums text-[#8A857B]">
                {formatDurationMs(positionMs)}
              </span>
              <Waveform
                trackId={track?.id}
                positionMs={positionMs}
                durationMs={durationMs}
                disabled={!track || durationMs === 0}
                heightClass="h-5"
                onSeek={(ms) => void seek(ms)}
              />
              <span className="w-8 text-[10px] tabular-nums text-[#8A857B]">
                {formatDurationMs(durationMs)}
              </span>
            </div>
          </div>

          {/* Right: Song|Video pill, Like, Lyrics, EQ, Audio Output popover, Volume, Stage Dock toggle */}
          <div
            data-testid="player-right-controls"
            className="flex shrink-0 items-center justify-end gap-0.5"
          >
            <div
              role="group"
              aria-label="Media mode"
              className="inline-flex shrink-0 rounded-full border border-white/[0.11] bg-white/[0.06] p-0.5"
            >
              <button
                type="button"
                aria-pressed={mediaMode === 'song'}
                onClick={() => void setMediaMode('song', false)}
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors ${
                  mediaMode === 'song'
                    ? 'bg-white/[0.14] text-[#F4F1EA]'
                    : 'text-[#A09A8E] hover:text-[#F4F1EA]'
                }`}
              >
                Song
              </button>
              <button
                type="button"
                aria-pressed={mediaMode === 'video'}
                onClick={() => void setMediaMode('video', true)}
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors ${
                  mediaMode === 'video'
                    ? 'bg-[rgba(var(--accent-rgb,228,190,120),0.18)] text-[var(--accent-gold,#E4BE78)]'
                    : 'text-[#A09A8E] hover:text-[#F4F1EA]'
                }`}
              >
                Video
              </button>
            </div>

            {mediaMode === 'video' && !videoExpanded && (
              <button
                type="button"
                aria-label="Expand video stage"
                title="Expand video stage"
                onClick={() => setVideoExpanded(true)}
                className="flex h-7 w-7 items-center justify-center rounded-full border border-[rgba(var(--accent-rgb,228,190,120),0.38)] bg-white/[0.06] text-[var(--accent-gold,#E4BE78)] transition-colors hover:bg-white/[0.12]"
              >
                <ChevronUp className="h-3.5 w-3.5" strokeWidth={1.6} />
              </button>
            )}

            {track && (
              <>
                <button
                  type="button"
                  aria-label={isLiked ? 'Unlike track' : 'Like track'}
                  aria-pressed={isLiked}
                  title={isLiked ? 'Unlike' : 'Like'}
                  onClick={() => void toggleLike(track)}
                  className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors hover:bg-white/[0.08] ${
                    isLiked
                      ? 'text-[var(--accent-gold,#E4BE78)]'
                      : 'text-[#A09A8E] hover:text-[#F4F1EA]'
                  }`}
                >
                  <Heart
                    className={`h-3.5 w-3.5 ${isLiked ? 'fill-current' : ''}`}
                    strokeWidth={1.6}
                  />
                </button>

                <button
                  type="button"
                  aria-label="Open lyrics"
                  title="Lyrics"
                  onClick={() => void fetchLyrics(track)}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#A09A8E] transition-colors hover:bg-white/[0.08] hover:text-[#F4F1EA]"
                >
                  <MicVocal className="h-3.5 w-3.5" strokeWidth={1.6} />
                </button>
              </>
            )}

            <button
              type="button"
              aria-label="Open equalizer"
              title="Equalizer"
              onClick={() => {
                if (isAndroid) {
                  void openSystemEqualizer();
                } else {
                  setEqOpen(true);
                }
              }}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#A09A8E] transition-colors hover:bg-white/[0.08] hover:text-[#F4F1EA]"
            >
              <Sliders className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>

            <div ref={devicePopoverRef} className="relative">
              <button
                type="button"
                aria-label="Audio output device"
                aria-expanded={devicePopoverOpen}
                title={
                  activeOutputDevice
                    ? `Output: ${activeOutputDevice.name}`
                    : 'Audio output device'
                }
                onClick={handleToggleDevicePopover}
                className={`flex h-7 w-7 items-center justify-center rounded-full transition-colors hover:bg-white/[0.08] ${
                  devicePopoverOpen || activeOutputDevice
                    ? 'text-[var(--accent-gold,#E4BE78)]'
                    : 'text-[#A09A8E] hover:text-[#F4F1EA]'
                }`}
              >
                <Speaker className="h-3.5 w-3.5" strokeWidth={1.6} />
              </button>

              {devicePopoverOpen && (
                <div
                  role="dialog"
                  aria-label="Select audio output device"
                  className="v-menu absolute bottom-full right-0 z-40 mb-3 w-72 p-3"
                >
                  <div className="mb-2 flex items-center justify-between gap-2 border-b border-white/[0.1] pb-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#F4F1EA]">
                        Audio output
                      </p>
                      <p className="truncate text-[11px] text-[#A09A8E]">
                        {activeOutputDevice
                          ? `Active: ${activeOutputDevice.name}`
                          : 'System default speaker'}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label="Refresh audio output devices"
                      disabled={!inTauri || devicesLoading}
                      onClick={() => void handleRefreshDevices()}
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-white/[0.1] bg-white/[0.06] text-[#A09A8E] hover:bg-white/[0.1] hover:text-[#F4F1EA] disabled:opacity-40"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${devicesLoading ? 'animate-spin' : ''}`}
                        strokeWidth={1.5}
                      />
                    </button>
                  </div>

                  <div className="max-h-56 space-y-1 overflow-y-auto">
                    <button
                      type="button"
                      onClick={() => {
                        void selectAudioOutputDevice(null);
                        setDevicePopoverOpen(false);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-full px-2.5 py-2 text-left text-xs text-[#F4F1EA] transition-colors hover:bg-white/[0.08]"
                    >
                      <span className="truncate">System default</span>
                      {!audioDevices.some((d) => d.isActive && !d.isDefault) && (
                        <Check
                          className="h-3.5 w-3.5 shrink-0 text-[var(--accent-gold,#E4BE78)]"
                          strokeWidth={1.5}
                        />
                      )}
                    </button>

                    {audioDevices.length === 0 ? (
                      <p className="px-2.5 py-2 text-[11px] text-[#6D685E]">
                        {inTauri
                          ? 'No alternate output devices detected'
                          : 'Available in native Tauri runtime'}
                      </p>
                    ) : (
                      audioDevices.map((device) => (
                        <button
                          key={device.id}
                          type="button"
                          onClick={() => {
                            void selectAudioOutputDevice(device.id);
                            setDevicePopoverOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-full px-2.5 py-2 text-left transition-colors hover:bg-white/[0.08]"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-xs font-medium text-[#F4F1EA]">
                              {device.name}
                            </p>
                            <p className="truncate text-[10px] text-[#6D685E]">
                              {device.kind}
                              {device.isDefault ? ' · Default' : ''}
                            </p>
                          </div>
                          {device.isActive && (
                            <Check
                              className="h-3.5 w-3.5 shrink-0 text-[var(--accent-gold,#E4BE78)]"
                              strokeWidth={1.5}
                            />
                          )}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              aria-label={playback.volume === 0 ? 'Unmute' : 'Mute'}
              title={playback.volume === 0 ? 'Unmute' : 'Mute'}
              onClick={() => void changeVolume(playback.volume === 0 ? 0.8 : 0)}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#A09A8E] transition-colors hover:bg-white/[0.08] hover:text-[#F4F1EA]"
            >
              {playback.volume === 0 ? (
                <VolumeX className="h-3.5 w-3.5" strokeWidth={1.6} />
              ) : (
                <Volume2 className="h-3.5 w-3.5" strokeWidth={1.6} />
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
                background: `linear-gradient(to right, var(--accent-gold, #E4BE78) ${volumePct}%, rgba(255, 255, 255, 0.16) ${volumePct}%)`,
              }}
              className="cueform-range h-[3px] w-14 shrink-0 rounded-full"
            />

            {onToggleStage && (
              <button
                type="button"
                aria-label={stageOpen ? 'Hide side stage' : 'Show side stage'}
                aria-pressed={Boolean(stageOpen)}
                title={stageOpen ? 'Hide side stage' : 'Show side stage'}
                onClick={onToggleStage}
                className={`ml-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition-colors ${
                  stageOpen
                    ? 'border-[rgba(var(--accent-rgb,228,190,120),0.36)] bg-[rgba(var(--accent-rgb,228,190,120),0.14)] text-[var(--accent-gold,#E4BE78)]'
                    : 'border-transparent text-[#A09A8E] hover:bg-white/[0.08] hover:text-[#F4F1EA]'
                }`}
              >
                <PanelRight className="h-3.5 w-3.5" strokeWidth={1.6} />
              </button>
            )}
          </div>
        </footer>
      </div>

      <EqualizerModal open={eqOpen} onClose={() => setEqOpen(false)} />
    </>
  );
}
