import {
  Check,
  ChevronDown,
  ChevronUp,
  Heart,
  ListMusic,
  Loader2,
  MicVocal,
  Moon,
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
import { type ReactNode, type TouchEvent, useEffect, useRef, useState } from 'react';
import { usePlatform } from '../../hooks/usePlatform';
import { isTauriRuntime } from '../../services/tauri';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { mediaKey } from '../../stores/utils';
import type { SleepTimerMode } from '../../types';
import { triggerHaptic } from '../../utils/haptics';
import '../desktop/deck.css';
import { TapeStrip } from '../tape/TapeStrip';
import { useTapeZoom, ZOOMS } from '../tape/useTapeZoom';
import { EqualizerModal } from './EqualizerModal';
import { formatDurationMs, formatStreamQualityBadge } from './format';
import { TrackArt } from './TrackArt';
import { VideoStage } from './VideoStage';

const MINI_SWIPE_THRESHOLD_PX = 60;

const SLEEP_OPTIONS: Array<{ label: string; mode: SleepTimerMode }> = [
  { label: '15 min', mode: { minutes: 15 } },
  { label: '30 min', mode: { minutes: 30 } },
  { label: '45 min', mode: { minutes: 45 } },
  { label: '60 min', mode: { minutes: 60 } },
  { label: 'End of track', mode: 'endOfTrack' },
  { label: 'Off', mode: 'off' },
];

const ICON_BTN = 'v-icon-btn h-9 w-9 shrink-0 !text-ink aria-pressed:!text-acc';
const MENU_ROW = 'flex min-h-9 w-full items-center justify-between gap-2 rounded px-2.5 py-1.5 text-left text-sm text-ink hover:bg-soft';

interface HorizontalTouchMeta {
  startX: number;
  startY: number;
  lastDx: number;
  swiping: boolean;
}

/** A button with a small menu above it. Closes on a click outside, Escape or the back button. */
function Popover({
  label,
  dialogLabel,
  title,
  active,
  icon,
  onOpen,
  children,
}: {
  label: string;
  dialogLabel: string;
  title: string;
  active?: boolean;
  icon: ReactNode;
  onOpen?: () => void;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const back = (e: Event) => {
      e.preventDefault();
      setOpen(false);
    };
    document.addEventListener('mousedown', outside);
    window.addEventListener('keydown', key);
    window.addEventListener('cueform:back', back);
    return () => {
      document.removeEventListener('mousedown', outside);
      window.removeEventListener('keydown', key);
      window.removeEventListener('cueform:back', back);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        title={title}
        onClick={() => {
          if (!open) onOpen?.();
          setOpen(!open);
        }}
        className={`${ICON_BTN} ${open || active ? '!text-acc' : ''}`}
      >
        {icon}
      </button>
      {open && (
        <div role="dialog" aria-label={dialogLabel} className="v-menu absolute bottom-full right-0 z-40 mb-2 w-72 p-2">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

/** The player: the tape with its controls on desktop, a thin tape with a compact bar on phones. */
export function PlayerBar() {
  const { isMobileLayout, isAndroid } = usePlatform();
  const playback = usePlayerStore((s) => s.playback);
  const mediaMode = usePlayerStore((s) => s.mediaMode);
  const videoInfo = usePlayerStore((s) => s.videoInfo);
  const videoExpanded = usePlayerStore((s) => s.videoExpanded);
  const sleepTimer = usePlayerStore((s) => s.sleepTimer);
  const setMediaMode = usePlayerStore((s) => s.setMediaMode);
  const setVideoExpanded = usePlayerStore((s) => s.setVideoExpanded);
  const setSleepTimer = usePlayerStore((s) => s.setSleepTimer);
  const togglePlayPause = usePlayerStore((s) => s.togglePlayPause);
  const next = usePlayerStore((s) => s.next);
  const prev = usePlayerStore((s) => s.prev);
  const changeVolume = usePlayerStore((s) => s.changeVolume);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const cycleRepeatMode = usePlayerStore((s) => s.cycleRepeatMode);
  const refreshState = usePlayerStore((s) => s.refreshState);
  const openNowPlaying = usePlayerStore((s) => s.openNowPlaying);

  const activeTab = useNavigationStore((s) => s.activeTab);
  const detailOpen = useNavigationStore((s) => s.detailRoute !== null);
  const setActiveTab = useNavigationStore((s) => s.setActiveTab);

  const openSystemEqualizer = useSettingsStore((s) => s.openEqualizer);
  const audioDevices = useSettingsStore((s) => s.audioDevices);
  const loadAudioOutputDevices = useSettingsStore((s) => s.loadAudioOutputDevices);
  const selectAudioOutputDevice = useSettingsStore((s) => s.selectAudioOutputDevice);

  const zoom = useTapeZoom((s) => s.pps);
  const setZoom = useTapeZoom((s) => s.setPps);

  const inTauri = isTauriRuntime();
  const track = playback.currentTrack;
  const qualityBadge = formatStreamQualityBadge(playback.currentStream);
  const durationMs = playback.durationMs || track?.durationMs || 0;
  const positionMs = Math.min(playback.positionMs, durationMs || playback.positionMs);
  const volumePct = Math.min(100, Math.max(0, playback.volume * 100));
  const isPlaying = playback.status === 'playing';
  const isLoading = playback.status === 'loading';
  const canPlay = Boolean(track) || playback.queue.length > 0;
  // Backend error surfaced quietly in the bar's subtitle line instead of a blocking popup.
  const playbackError = playback.status === 'error' ? playback.error || 'Playback failed' : null;

  const isLiked = useLibraryStore((s) =>
    track ? Boolean(s.likedIds[mediaKey(track.pluginId, track.id)]) : false,
  );
  const toggleLike = useLibraryStore((s) => s.toggleLike);

  const touchMetaRef = useRef<HorizontalTouchMeta | null>(null);
  const suppressOpenClickRef = useRef(false);
  const [swipeOffsetX, setSwipeOffsetX] = useState(0);
  const [eqOpen, setEqOpen] = useState(false);
  const [devicesLoading, setDevicesLoading] = useState(false);

  const activeOutputDevice = audioDevices.find((d) => d.isActive) ?? audioDevices.find((d) => d.isDefault);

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

  const shouldPollState =
    inTauri && (Boolean(track) || playback.status === 'playing' || playback.status === 'loading');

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

  // Floating things elsewhere (the selection bar) sit above the player, whose height varies.
  const deckRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = deckRef.current;
    if (!el) return;
    const root = document.documentElement.style;
    const ro = new ResizeObserver(() => root.setProperty('--playerbar-h', `${el.offsetHeight}px`));
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.removeProperty('--playerbar-h');
    };
  }, [isMobileLayout]);

  const likeButton = (size: string) =>
    track && (
      <button
        type="button"
        aria-label={isLiked ? 'Unlike track' : 'Like track'}
        aria-pressed={isLiked}
        title={isLiked ? 'Unlike' : 'Like'}
        onClick={() => void toggleLike(track)}
        className={`${ICON_BTN} ${size}`}
      >
        <Heart className={`h-5 w-5 ${isLiked ? 'fill-current' : ''}`} strokeWidth={1.8} />
      </button>
    );

  const playButton = (size: string) => (
    <button
      type="button"
      aria-label={isPlaying ? 'Pause' : 'Play'}
      onClick={() => {
        triggerHaptic('medium');
        void togglePlayPause();
      }}
      disabled={!canPlay}
      className={`v-accent-btn !rounded-full shrink-0 ${size}`}
    >
      {isLoading ? (
        <Loader2 className="h-5 w-5 animate-spin" strokeWidth={2} />
      ) : isPlaying ? (
        <Pause className="h-5 w-5 fill-current" strokeWidth={1.8} />
      ) : (
        <Play className="h-5 w-5 translate-x-px fill-current" strokeWidth={1.8} />
      )}
    </button>
  );

  const nextButton = (size: string) => (
    <button
      type="button"
      aria-label="Next track"
      onClick={() => {
        triggerHaptic('light');
        void next();
      }}
      disabled={!canPlay}
      className={`${ICON_BTN} ${size}`}
    >
      <SkipForward className="h-5 w-5 fill-current" strokeWidth={1.6} />
    </button>
  );

  const subtitle = playbackError ? (
    <span role="status" title={playbackError} className="block truncate text-sm text-bad">
      {playbackError}
    </span>
  ) : (
    <span className="block truncate text-sm text-ink-2">
      {track ? track.artists.join(', ') : 'Select a track'}
    </span>
  );

  if (isMobileLayout) {
    if (!track && playback.queue.length === 0) {
      return null;
    }
    return (
      <div className="bg-soft">
        <TapeStrip mini />
        <div
          onTouchStart={handleMiniTouchStart}
          onTouchMove={handleMiniTouchMove}
          onTouchEnd={handleMiniTouchEnd}
          onTouchCancel={handleMiniTouchCancel}
          className="flex h-[58px] items-center gap-1 pl-3 pr-2"
          style={{
            transform: swipeOffsetX !== 0 ? `translateX(${swipeOffsetX}px)` : undefined,
            transition: swipeOffsetX !== 0 ? 'none' : 'transform var(--dur-base) var(--ease-cueform)',
          }}
        >
          <button
            type="button"
            aria-label="Open Now Playing"
            onClick={() => {
              if (suppressOpenClickRef.current) {
                suppressOpenClickRef.current = false;
                return;
              }
              openNowPlaying();
            }}
            className="press flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded text-left"
          >
            <TrackArt src={track?.artworkUrl} alt={track?.title} className="h-[42px] w-[42px] shrink-0 !rounded-[3px]" />
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate text-sm font-bold text-ink">{track ? track.title : 'Nothing playing'}</span>
              {subtitle}
            </span>
          </button>
          {likeButton('!h-11 !w-11')}
          {playButton('h-[46px] w-[46px]')}
          {nextButton('!h-11 !w-11')}
        </div>
      </div>
    );
  }

  const onLyricsPage = activeTab === 'lyrics' && !detailOpen;

  return (
    <div ref={deckRef} className="relative z-20 shrink-0 select-none bg-soft">
      {mediaMode === 'video' && videoExpanded && !onLyricsPage && (
        <section
          aria-label="Video stage"
          className="v-menu absolute bottom-full right-4 z-30 mb-3 w-[min(480px,calc(100%-32px))] p-3"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="truncate text-sm font-semibold text-ink">
                {track ? `${track.title}, ${track.artists.join(', ')}` : 'Video stage'}
              </span>
              {videoInfo && <span className="shrink-0 text-xs text-ink-3">{videoInfo.mode.toUpperCase()}</span>}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button type="button" onClick={() => void setMediaMode('song', false)} className="v-btn text-sm">
                Switch to Song
              </button>
              <button type="button" aria-label="Collapse video stage" onClick={() => setVideoExpanded(false)} className={ICON_BTN}>
                <ChevronDown className="h-5 w-5" strokeWidth={1.8} />
              </button>
            </div>
          </div>
          <VideoStage />
        </section>
      )}

      <TapeStrip />

      <footer className="deck-bar">
        <div className="deck-left">
          <div className="deck-np flex min-w-0 items-center gap-1">
            <button
              type="button"
              aria-label="Open the song"
              onClick={() => setActiveTab('lyrics')}
              className="press flex min-w-0 items-center gap-3 rounded text-left"
            >
              <TrackArt src={track?.artworkUrl} alt={track?.title} className="h-[52px] w-[52px] shrink-0 !rounded-[3px]" />
              <span className="min-w-0 leading-tight">
                <span className="block truncate text-sm font-bold text-ink">{track ? track.title : 'Nothing playing'}</span>
                {subtitle}
                {qualityBadge && <span className="block truncate text-xs tabular-nums text-ink-3">{qualityBadge}</span>}
              </span>
            </button>
            {likeButton('')}
          </div>

          <div className="deck-views flex items-center gap-0.5">
            <div role="group" aria-label="Media mode" className="seg bg-soft-2">
              <button type="button" aria-pressed={mediaMode === 'song'} onClick={() => void setMediaMode('song', false)}>
                Song
              </button>
              <button type="button" aria-pressed={mediaMode === 'video'} onClick={() => void setMediaMode('video', true)}>
                Video
              </button>
            </div>
            {mediaMode === 'video' && !videoExpanded && (
              <button
                type="button"
                aria-label="Expand video stage"
                title="Expand video stage"
                onClick={() => setVideoExpanded(true)}
                className={ICON_BTN}
              >
                <ChevronUp className="h-5 w-5" strokeWidth={1.8} />
              </button>
            )}
            <button
              type="button"
              aria-label="Open lyrics"
              title="Lyrics"
              aria-pressed={onLyricsPage}
              onClick={() => setActiveTab('lyrics')}
              className={ICON_BTN}
            >
              <MicVocal className="h-5 w-5" strokeWidth={1.8} />
            </button>
            <button
              type="button"
              aria-label="Open queue"
              title="Queue"
              aria-pressed={activeTab === 'queue' && !detailOpen}
              onClick={() => setActiveTab('queue')}
              className={ICON_BTN}
            >
              <ListMusic className="h-5 w-5" strokeWidth={1.8} />
            </button>
          </div>
        </div>

        <div data-testid="player-center-controls" className="deck-transport flex items-center gap-1.5">
          <span className="w-10 text-center text-sm tabular-nums text-ink-2">{formatDurationMs(positionMs)}</span>
          <button
            type="button"
            aria-label="Toggle shuffle"
            title="Shuffle"
            aria-pressed={playback.shuffle}
            onClick={() => void toggleShuffle()}
            className={ICON_BTN}
          >
            <Shuffle className="h-5 w-5" strokeWidth={1.8} />
          </button>
          <button
            type="button"
            aria-label="Previous track"
            onClick={() => {
              triggerHaptic('light');
              void prev();
            }}
            disabled={!track}
            className={ICON_BTN}
          >
            <SkipBack className="h-5 w-5 fill-current" strokeWidth={1.6} />
          </button>
          {playButton('h-[54px] w-[54px]')}
          {nextButton('')}
          <button
            type="button"
            aria-label={`Repeat mode: ${playback.repeatMode}`}
            title="Repeat"
            onClick={() => void cycleRepeatMode()}
            className={`${ICON_BTN} ${playback.repeatMode !== 'off' ? '!text-acc' : ''}`}
          >
            {playback.repeatMode === 'one' ? (
              <Repeat1 className="h-5 w-5" strokeWidth={1.8} />
            ) : (
              <Repeat className="h-5 w-5" strokeWidth={1.8} />
            )}
          </button>
          <span
            className="w-10 text-center text-sm tabular-nums text-ink-2"
            title={`Length ${formatDurationMs(durationMs)}`}
          >
            -{formatDurationMs(Math.max(0, durationMs - positionMs))}
          </span>
        </div>

        <div data-testid="player-right-controls" className="deck-right">
          <div className="deck-tools flex items-center gap-0.5">
            <Popover
              label="Sleep timer"
              dialogLabel="Sleep timer"
              title="Sleep timer"
              active={sleepTimer.mode !== 'off'}
              icon={<Moon className="h-5 w-5" strokeWidth={1.8} />}
            >
              {(close) => (
                <>
                  <p className="px-2.5 py-1 text-sm font-bold text-ink">Sleep timer</p>
                  {SLEEP_OPTIONS.map((option) => {
                    const on =
                      typeof option.mode === 'object'
                        ? typeof sleepTimer.mode === 'object' && sleepTimer.mode.minutes === option.mode.minutes
                        : sleepTimer.mode === option.mode;
                    return (
                      <button
                        key={option.label}
                        type="button"
                        aria-pressed={on}
                        onClick={() => {
                          void setSleepTimer(option.mode);
                          close();
                        }}
                        className={MENU_ROW}
                      >
                        <span>{option.label}</span>
                        {on && <Check className="h-4 w-4 shrink-0 text-acc" strokeWidth={2} />}
                      </button>
                    );
                  })}
                </>
              )}
            </Popover>

            <Popover
              label="Audio output device"
              dialogLabel="Select audio output device"
              title={activeOutputDevice ? `Output: ${activeOutputDevice.name}` : 'Audio output device'}
              icon={<Speaker className="h-5 w-5" strokeWidth={1.8} />}
              onOpen={() => void handleRefreshDevices()}
            >
              {(close) => (
                <>
                  <div className="flex items-center justify-between gap-2 border-b border-line px-2.5 pb-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-ink">Audio output</p>
                      <p className="truncate text-xs text-ink-2">
                        {activeOutputDevice ? `Active: ${activeOutputDevice.name}` : 'System default speaker'}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label="Refresh audio output devices"
                      disabled={!inTauri || devicesLoading}
                      onClick={() => void handleRefreshDevices()}
                      className={ICON_BTN}
                    >
                      <RefreshCw className={`h-4 w-4 ${devicesLoading ? 'animate-spin' : ''}`} strokeWidth={1.8} />
                    </button>
                  </div>
                  <div className="max-h-56 overflow-y-auto pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        void selectAudioOutputDevice(null);
                        close();
                      }}
                      className={MENU_ROW}
                    >
                      <span className="truncate">System default</span>
                      {!audioDevices.some((d) => d.isActive && !d.isDefault) && (
                        <Check className="h-4 w-4 shrink-0 text-acc" strokeWidth={2} />
                      )}
                    </button>
                    {audioDevices.length === 0 ? (
                      <p className="px-2.5 py-2 text-xs text-ink-3">
                        {inTauri ? 'No alternate output devices detected' : 'Available in native Tauri runtime'}
                      </p>
                    ) : (
                      audioDevices.map((device) => (
                        <button
                          key={device.id}
                          type="button"
                          onClick={() => {
                            void selectAudioOutputDevice(device.id);
                            close();
                          }}
                          className={MENU_ROW}
                        >
                          <span className="min-w-0">
                            <span className="block truncate">{device.name}</span>
                            <span className="block truncate text-xs text-ink-3">
                              {device.kind}
                              {device.isDefault ? ', default' : ''}
                            </span>
                          </span>
                          {device.isActive && <Check className="h-4 w-4 shrink-0 text-acc" strokeWidth={2} />}
                        </button>
                      ))
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label="Open equalizer"
                    onClick={() => {
                      close();
                      if (isAndroid) {
                        void openSystemEqualizer();
                      } else {
                        setEqOpen(true);
                      }
                    }}
                    className={`${MENU_ROW} mt-1 !justify-start border-t border-line`}
                  >
                    <Sliders className="h-4 w-4 shrink-0" strokeWidth={1.8} />
                    Equalizer
                  </button>
                </>
              )}
            </Popover>

            <button
              type="button"
              aria-label={playback.volume === 0 ? 'Unmute' : 'Mute'}
              title={playback.volume === 0 ? 'Unmute' : 'Mute'}
              onClick={() => void changeVolume(playback.volume === 0 ? 0.8 : 0)}
              className={ICON_BTN}
            >
              {playback.volume === 0 ? (
                <VolumeX className="h-5 w-5" strokeWidth={1.8} />
              ) : (
                <Volume2 className="h-5 w-5" strokeWidth={1.8} />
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
                background: `linear-gradient(to right, var(--ink) ${volumePct}%, var(--line) ${volumePct}%)`,
              }}
              className="cueform-range mr-1 h-[3px] w-20 shrink-0 rounded-full"
            />
          </div>

          <div role="group" aria-label="Tape zoom" className="deck-zoom seg bg-soft-2">
            {ZOOMS.map((z) => (
              <button key={z.id} type="button" aria-pressed={Math.abs(zoom - z.pps) < 0.01} onClick={() => setZoom(z.pps)}>
                {z.label}
              </button>
            ))}
          </div>
        </div>
      </footer>

      <EqualizerModal open={eqOpen} onClose={() => setEqOpen(false)} />
    </div>
  );
}
