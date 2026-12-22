import {
  Check,
  CheckCircle2,
  ChevronDown,
  Download,
  Film,
  Gauge,
  Heart,
  ListPlus,
  Loader2,
  ListMusic,
  Mic2,
  Moon,
  MoreHorizontal,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  ScrollText,
  Shuffle,
  SkipBack,
  SkipForward,
  Speaker,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { type CSSProperties, type TouchEvent, useEffect, useMemo, useRef, useState } from 'react';
import { isTauriRuntime } from '../../services/tauri';
import { useDownloadStore } from '../../stores/useDownloadStore';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { mediaKey } from '../../stores/utils';
import type { SleepTimerMode, SleepTimerState } from '../../types';
import { pulse } from '../../utils/pulse';
import { ActionSheet, ActionSheetItem } from '../shared/ActionSheet';
import { formatDurationMs, formatStreamQualityBadge } from '../shared/format';
import { LocalPlaylistPicker } from '../shared/LocalPlaylistPicker';
import { PlaybackLogsModal } from '../shared/PlaybackLogsModal';
import { QueuePanel } from '../shared/QueuePanel';
import { TrackArt } from '../shared/TrackArt';
import { classifyArtSwipe } from '../shared/uiMath';
import { VideoStage } from '../shared/VideoStage';
import { useCoverColors } from '../tape/coverColors';
import { TapeStrip } from '../tape/TapeStrip';
import { UprightTape } from '../tape/UprightTape';
import { BottomNav } from './BottomNav';
import './signal.css';

type DrawerTab = 'none' | 'lyrics' | 'queue';
type SheetModal = 'none' | 'options' | 'sleep' | 'speed' | 'audio' | 'playlist';

const PLAYBACK_SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

const SLEEP_TIMER_OPTIONS: { label: string; mode: SleepTimerMode }[] = [
  { label: '15 min', mode: { minutes: 15 } },
  { label: '30 min', mode: { minutes: 30 } },
  { label: '45 min', mode: { minutes: 45 } },
  { label: '60 min', mode: { minutes: 60 } },
  { label: 'End of track', mode: 'endOfTrack' },
  { label: 'Off', mode: 'off' },
];

const SWIPE_DISMISS_THRESHOLD_PX = 85;

function isSameSleepMode(a: SleepTimerMode, b: SleepTimerMode): boolean {
  if (a === b) {
    return true;
  }
  if (typeof a === 'object' && typeof b === 'object') {
    return a.minutes === b.minutes;
  }
  return false;
}

function formatSleepBadge(timer: SleepTimerState): string | null {
  if (timer.mode === 'off') {
    return null;
  }
  if (timer.mode === 'endOfTrack') {
    return 'EoT';
  }
  if (typeof timer.remainingSeconds === 'number' && timer.remainingSeconds > 0) {
    const mins = Math.floor(timer.remainingSeconds / 60);
    const secs = timer.remainingSeconds % 60;
    if (mins >= 10) {
      return `${mins}m`;
    }
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  }
  return `${timer.mode.minutes}m`;
}

function formatRemainingCountdown(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

interface VerticalSwipeMeta {
  startX: number;
  startY: number;
  lastDy: number;
  dragging: boolean;
}

/**
 * Full-screen phone Now Playing: the upright tape (or the video) over the transport,
 * with Lyrics and Queue as separate views.
 */
export function NowPlayingSheet() {
  const nowPlayingOpen = usePlayerStore((s) => s.nowPlayingOpen);
  const closeNowPlaying = usePlayerStore((s) => s.closeNowPlaying);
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
  const fetchLyrics = usePlayerStore((s) => s.fetchLyrics);
  const sleepTimer = usePlayerStore((s) => s.sleepTimer);

  const playbackSpeed = useSettingsStore((s) => s.playbackSpeed);
  const audioDevices = useSettingsStore((s) => s.audioDevices);
  const loadAudioOutputDevices = useSettingsStore(
    (s) => s.loadAudioOutputDevices,
  );
  const selectAudioOutputDevice = useSettingsStore(
    (s) => s.selectAudioOutputDevice,
  );
  const openContextMenu = useNavigationStore((s) => s.openContextMenu);
  const activeTab = useNavigationStore((s) => s.activeTab);
  const setActiveTab = useNavigationStore((s) => s.setActiveTab);

  const inTauri = isTauriRuntime();
  const track = playback.currentTrack;
  const stream = playback.currentStream;
  const qualityBadge = formatStreamQualityBadge(stream);

  const isLiked = useLibraryStore((s) =>
    track ? Boolean(s.likedIds[mediaKey(track.pluginId, track.id)]) : false,
  );
  const toggleLike = useLibraryStore((s) => s.toggleLike);

  const downloadItem = useDownloadStore((s) =>
    track ? s.downloadsByKey[mediaKey(track.pluginId, track.id)] : undefined,
  );
  const downloadTrack = useDownloadStore((s) => s.downloadTrack);
  const completedDownloads = useDownloadStore((s) => s.completedCount);
  const colors = useCoverColors(
    track?.artworkUrl,
    track ? mediaKey(track.pluginId, track.id) : '',
  );
  const cancelDownload = useDownloadStore((s) => s.cancelDownload);

  const [drawerTab, setDrawerTab] = useState<DrawerTab>('none');
  const [sheet, setSheet] = useState<SheetModal>('none');
  const [logsOpen, setLogsOpen] = useState(false);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [dragOffsetY, setDragOffsetY] = useState(0);

  const lastRequestedTrackIdRef = useRef<string | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement>(null);
  const swipeRef = useRef<VerticalSwipeMeta | null>(null);
  const trackSwipeRef = useRef<{ x: number; y: number } | null>(null);
  const lyricLineRefs = useRef<Record<number, HTMLButtonElement | null>>({});

  const durationMs = playback.durationMs || track?.durationMs || 0;
  const positionMs = Math.min(playback.positionMs, durationMs || playback.positionMs);
  const volumePct = Math.min(100, Math.max(0, playback.volume * 100));
  const isPlaying = playback.status === 'playing';
  const isLoading = playback.status === 'loading';
  const sleepBadge = formatSleepBadge(sleepTimer);

  useEffect(() => {
    if (!nowPlayingOpen) {
      lastRequestedTrackIdRef.current = null;
      swipeRef.current = null;
      setDragOffsetY(0);
      setSheet('none');
      setDrawerTab('none');
    }
  }, [nowPlayingOpen]);

  useEffect(() => {
    if (!nowPlayingOpen || drawerTab !== 'lyrics' || !track || lyricsLoading) {
      return;
    }
    if (lyrics?.trackId === track.id || lastRequestedTrackIdRef.current === track.id) {
      return;
    }
    lastRequestedTrackIdRef.current = track.id;
    void fetchLyrics(track, false);
  }, [nowPlayingOpen, drawerTab, track, lyrics, lyricsLoading, fetchLyrics]);

  useEffect(() => {
    if (!nowPlayingOpen) {
      return;
    }
    const handleBack = (event: Event) => {
      event.preventDefault();
      if (sheet !== 'none') {
        setSheet('none');
      } else if (drawerTab !== 'none') {
        setDrawerTab('none');
      } else {
        closeNowPlaying();
      }
    };
    window.addEventListener('cueform:back', handleBack);
    return () => window.removeEventListener('cueform:back', handleBack);
  }, [nowPlayingOpen, sheet, drawerTab, closeNowPlaying]);

  useEffect(() => {
    if (!nowPlayingOpen) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && sheet === 'none') {
        closeNowPlaying();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nowPlayingOpen, sheet, closeNowPlaying]);

  const activeLyricIndex = useMemo(() => {
    if (!track || !lyrics || lyrics.trackId !== track.id || !lyrics.synced) {
      return -1;
    }
    for (let idx = 0; idx < lyrics.lines.length; idx += 1) {
      const line = lyrics.lines[idx];
      const nextLine = lyrics.lines[idx + 1];
      if (
        playback.positionMs >= line.timeMs &&
        (!nextLine || playback.positionMs < nextLine.timeMs)
      ) {
        return idx;
      }
    }
    return -1;
  }, [track, lyrics, playback.positionMs]);

  useEffect(() => {
    if (!nowPlayingOpen || drawerTab !== 'lyrics' || activeLyricIndex < 0) {
      return;
    }
    const activeButton = lyricLineRefs.current[activeLyricIndex];
    if (activeButton && typeof activeButton.scrollIntoView === 'function') {
      activeButton.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [nowPlayingOpen, drawerTab, activeLyricIndex]);

  function handleSwipeStart(e: TouchEvent<HTMLElement>): void {
    if (e.touches.length !== 1) {
      return;
    }
    const target = e.target;
    if (
      target instanceof HTMLElement &&
      target.closest('input, textarea, select, [data-no-sheet-swipe="true"]')
    ) {
      return;
    }
    if (bodyScrollRef.current && bodyScrollRef.current.scrollTop > 0) {
      return;
    }
    swipeRef.current = {
      startX: e.touches[0].clientX,
      startY: e.touches[0].clientY,
      lastDy: 0,
      dragging: false,
    };
  }

  function handleSwipeMove(e: TouchEvent<HTMLElement>): void {
    const meta = swipeRef.current;
    if (!meta || e.touches.length !== 1) {
      return;
    }
    const dx = e.touches[0].clientX - meta.startX;
    const dy = e.touches[0].clientY - meta.startY;

    if (!meta.dragging) {
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) {
        swipeRef.current = null;
        setDragOffsetY(0);
        return;
      }
      if (dy > 10 && dy > Math.abs(dx) * 1.2) {
        meta.dragging = true;
      }
    }

    if (meta.dragging) {
      meta.lastDy = dy;
      setDragOffsetY(Math.max(0, Math.min(260, dy)));
    }
  }

  function handleSwipeEnd(): void {
    const meta = swipeRef.current;
    swipeRef.current = null;
    setDragOffsetY(0);

    if (meta?.dragging && meta.lastDy > SWIPE_DISMISS_THRESHOLD_PX) {
      closeNowPlaying();
    }
  }

  function handleSwipeCancel(): void {
    swipeRef.current = null;
    setDragOffsetY(0);
  }

  function refreshAudioDevices(): void {
    setDevicesLoading(true);
    void loadAudioOutputDevices().finally(() => setDevicesLoading(false));
  }

  // Sideways on the title changes song; up and down stays with the sheet's swipe to close.
  function handleTrackSwipeEnd(e: TouchEvent<HTMLElement>): void {
    const from = trackSwipeRef.current;
    trackSwipeRef.current = null;
    const touch = e.changedTouches[0];
    if (!from || !touch) return;
    const swipe = classifyArtSwipe(touch.clientX - from.x, touch.clientY - from.y);
    if (swipe) {
      pulse('skip');
      void (swipe === 'next' ? next : prev)();
    }
  }

  const sheetSwipe = {
    onTouchStart: handleSwipeStart,
    onTouchMove: handleSwipeMove,
    onTouchEnd: handleSwipeEnd,
    onTouchCancel: handleSwipeCancel,
  };

  const downloadStatus = downloadItem?.status;
  const downloading = downloadStatus === 'queued' || downloadStatus === 'downloading';
  const downloaded = downloadStatus === 'completed';
  const downloadProgress =
    downloadItem && downloadItem.bytesTotal > 0
      ? Math.round((downloadItem.bytesDownloaded / downloadItem.bytesTotal) * 100)
      : null;

  if (!nowPlayingOpen) {
    return null;
  }

  const side = 'np-btn press';
  const repeatOn = playback.repeatMode !== 'off';
  const sleepOn = sleepTimer.mode !== 'off';
  const speedModified = Math.abs(playbackSpeed - 1) >= 0.01;
  const activeOutputLabel = audioDevices.find((d) => d.isActive && !d.isDefault)?.name;
  const video = mediaMode === 'video';
  const artists = track?.artists.join(', ');

  const speedSection = (
    <div className="space-y-2">
      <p className="px-1 text-xs font-semibold text-ink-2">Playback speed</p>
      <div role="group" aria-label="Playback speed" className="seg np-speeds bg-soft">
        {PLAYBACK_SPEEDS.map((speed) => (
          <button
            key={speed}
            type="button"
            aria-pressed={Math.abs(playbackSpeed - speed) < 0.01}
            onClick={() => void useSettingsStore.getState().setPlaybackSpeed(speed)}
            className="tabular-nums"
          >
            {speed}×
          </button>
        ))}
      </div>
    </div>
  );

  const sleepSection = (
    <div className="space-y-2">
      <p className="px-1 text-xs font-semibold text-ink-2">Sleep timer</p>
      {sleepOn && (
        <p className="px-1 text-sm tabular-nums text-acc">
          {sleepTimer.mode === 'endOfTrack'
            ? 'Pauses at the end of the current track'
            : typeof sleepTimer.remainingSeconds === 'number'
              ? `Time remaining: ${formatRemainingCountdown(sleepTimer.remainingSeconds)}`
              : typeof sleepTimer.mode === 'object'
                ? `Timer set for ${sleepTimer.mode.minutes} minutes`
                : ''}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {SLEEP_TIMER_OPTIONS.map((option) => {
          const active = isSameSleepMode(sleepTimer.mode, option.mode);
          return (
            <button
              key={option.label}
              type="button"
              aria-pressed={active}
              onClick={() => {
                void usePlayerStore.getState().setSleepTimer(option.mode);
                setSheet('none');
              }}
              className={`v-btn min-h-11 !text-sm ${active ? 'v-btn-primary' : ''}`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );

  const volumeSection = (
    <div className="flex min-h-11 items-center gap-3">
      <button
        type="button"
        aria-label={playback.volume === 0 ? 'Unmute' : 'Mute'}
        onClick={() => void changeVolume(playback.volume === 0 ? 0.8 : 0)}
        className="v-icon-btn h-11 w-11 shrink-0"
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
        className="cueform-range np-range w-full"
        style={{ '--fill': `${volumePct}%` } as CSSProperties}
      />
      <span className="w-8 text-right text-xs tabular-nums text-ink-2">{Math.round(volumePct)}</span>
    </div>
  );

  const audioOutputSection = (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 px-1">
        <p className="text-xs font-semibold text-ink-2">Audio output</p>
        <button
          type="button"
          aria-label="Refresh audio devices"
          disabled={!inTauri || devicesLoading}
          onClick={refreshAudioDevices}
          className="v-icon-btn h-11 w-11"
        >
          <RefreshCw className={`h-4 w-4 ${devicesLoading ? 'animate-spin' : ''}`} strokeWidth={1.8} />
        </button>
      </div>
      <ActionSheetItem
        label="System default"
        onClick={() => void selectAudioOutputDevice(null)}
        trailing={
          !audioDevices.some((d) => d.isActive && !d.isDefault) ? (
            <Check className="h-4 w-4 text-acc" strokeWidth={2} />
          ) : undefined
        }
      />
      {audioDevices.map((device) => (
        <ActionSheetItem
          key={device.id}
          label={`${device.name} (${device.kind})`}
          onClick={() => void selectAudioOutputDevice(device.id)}
          trailing={
            device.isActive ? <Check className="h-4 w-4 text-acc" strokeWidth={2} /> : undefined
          }
        />
      ))}
    </div>
  );

  const playIcon = isLoading ? (
    <Loader2 className="h-7 w-7 animate-spin" strokeWidth={2} />
  ) : isPlaying ? (
    <Pause className="h-7 w-7" fill="currentColor" strokeWidth={1.6} />
  ) : (
    <Play className="h-7 w-7" fill="currentColor" strokeWidth={1.6} />
  );

  const playButton = (size: string) => (
    <button
      type="button"
      aria-label={isPlaying ? 'Pause' : 'Play'}
      disabled={!track && playback.queue.length === 0}
      onClick={() => {
        pulse('play');
        void togglePlayPause();
      }}
      className={`np-play press ${size}`}
    >
      {playIcon}
    </button>
  );

  const collapse = (className: string) => (
    <button
      type="button"
      aria-label="Collapse now playing"
      onClick={closeNowPlaying}
      {...sheetSwipe}
      className={`press flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink ${className}`}
    >
      <ChevronDown className="h-6 w-6" strokeWidth={2} />
    </button>
  );

  const likeButton = (
    <button
      type="button"
      aria-label={isLiked ? 'Unlike track' : 'Like track'}
      aria-pressed={isLiked}
      disabled={!track}
      onClick={() => {
        if (!track) return;
        pulse('tap');
        void toggleLike(track);
      }}
      className={`np-btn press ${isLiked ? 'text-acc' : ''}`}
    >
      <Heart className="h-[22px] w-[22px]" strokeWidth={1.8} fill={isLiked ? 'currentColor' : 'none'} />
    </button>
  );

  const moreButton = (
    <button
      type="button"
      aria-label="Playback options"
      onClick={() => {
        pulse('sheet');
        setSheet('options');
        if (inTauri) {
          refreshAudioDevices();
        }
      }}
      className="np-btn press"
    >
      <MoreHorizontal className="h-6 w-6" strokeWidth={2} />
    </button>
  );

  const openView = (view: DrawerTab) => {
    pulse('tap');
    setDrawerTab(view);
  };

  return (
    <div
      role="dialog"
      aria-label="Now Playing"
      style={{
        transform: dragOffsetY > 0 ? `translateY(${dragOffsetY}px)` : undefined,
        transition: dragOffsetY > 0 ? 'none' : 'transform 200ms var(--ease-cueform)',
      }}
      className="np-sheet np-dock np-screen pt-safe fixed inset-0 isolate z-50 flex flex-col"
    >
      {drawerTab === 'none' ? (
        <div className="np-playing">
          <div className="np-stage">
            {video ? (
              <div className="flex h-full flex-col bg-soft">
                <div className="flex min-h-0 flex-1 items-center justify-center px-3 pt-12" {...sheetSwipe}>
                  <VideoStage className="w-full overflow-hidden rounded-md bg-canvas" />
                </div>
                <TapeStrip mini />
              </div>
            ) : (
              <UprightTape />
            )}
            {collapse('absolute left-2.5 top-2.5 bg-canvas shadow-lg')}
          </div>

          <div className="np-controls" {...sheetSwipe}>
            <div
              className="flex items-center gap-1"
              onTouchStart={(e) => {
                trackSwipeRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
              }}
              onTouchEnd={handleTrackSwipeEnd}
            >
              <div className="min-w-0 flex-1">
                <h3 className="truncate text-[19px] font-bold leading-tight text-ink">
                  {track ? track.title : 'Nothing playing'}
                </h3>
                <p className="truncate text-sm leading-snug text-ink-2">
                  {track ? artists : 'Select a track to listen'}
                </p>
                {track && (
                  <p className="truncate text-xs tabular-nums text-ink-3">
                    {formatDurationMs(positionMs)} of {formatDurationMs(durationMs)}
                    {qualityBadge ? `, ${qualityBadge}` : ''}
                  </p>
                )}
              </div>
              {likeButton}
              {moreButton}
            </div>

            <div className="np-transport flex items-center justify-between">
              <button
                type="button"
                aria-label="Toggle shuffle"
                aria-pressed={playback.shuffle}
                onClick={() => {
                  pulse('tap');
                  void toggleShuffle();
                }}
                className={`${side} ${playback.shuffle ? 'text-acc' : ''}`}
              >
                <Shuffle className="h-6 w-6" strokeWidth={2} />
              </button>
              <button
                type="button"
                aria-label="Previous track"
                disabled={!track}
                onClick={() => {
                  pulse('skip');
                  void prev();
                }}
                className={side}
              >
                <SkipBack className="h-6 w-6" strokeWidth={2} fill="currentColor" />
              </button>
              {playButton('h-16 w-16')}
              <button
                type="button"
                aria-label="Next track"
                disabled={!track && playback.queue.length === 0}
                onClick={() => {
                  pulse('skip');
                  void next();
                }}
                className={side}
              >
                <SkipForward className="h-6 w-6" strokeWidth={2} fill="currentColor" />
              </button>
              <button
                type="button"
                aria-label={`Repeat mode: ${playback.repeatMode}`}
                aria-pressed={repeatOn}
                onClick={() => {
                  pulse('tap');
                  void cycleRepeatMode();
                }}
                className={`${side} relative ${repeatOn ? 'text-acc' : ''}`}
              >
                <Repeat className="h-6 w-6" strokeWidth={2} />
                {playback.repeatMode === 'one' && (
                  <span
                    data-testid="repeat-one-badge"
                    className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-acc text-[13px] font-extrabold leading-none text-on-acc"
                  >
                    1
                  </span>
                )}
              </button>
            </div>

            <div className="np-actions">
              <button
                type="button"
                aria-label="Sleep timer"
                aria-pressed={sleepOn}
                onClick={() => {
                  pulse('sheet');
                  setSheet('sleep');
                }}
              >
                <Moon className="h-5 w-5" strokeWidth={1.8} />
                <span className="tabular-nums">{sleepBadge ?? 'Sleep'}</span>
              </button>
              <button
                type="button"
                aria-label="Playback speed"
                aria-pressed={speedModified}
                onClick={() => {
                  pulse('sheet');
                  setSheet('speed');
                }}
              >
                <Gauge className="h-5 w-5" strokeWidth={1.8} />
                <span className="tabular-nums">{playbackSpeed}×</span>
              </button>
              <button
                type="button"
                aria-label="Audio output"
                aria-pressed={Boolean(activeOutputLabel)}
                onClick={() => {
                  pulse('sheet');
                  setSheet('audio');
                  if (inTauri) {
                    refreshAudioDevices();
                  }
                }}
              >
                <Speaker className="h-5 w-5" strokeWidth={1.8} />
                <span>{activeOutputLabel ? 'Device' : 'Output'}</span>
              </button>
              <button
                type="button"
                aria-label="Video mode"
                aria-pressed={video}
                onClick={() => void setMediaMode(video ? 'song' : 'video', !video)}
              >
                <Film className="h-5 w-5" strokeWidth={1.8} />
                <span>Video</span>
              </button>
              <button type="button" onClick={() => openView('lyrics')}>
                <Mic2 className="h-5 w-5" strokeWidth={1.8} />
                <span>Lyrics</span>
              </button>
              <button type="button" onClick={() => openView('queue')}>
                <ListMusic className="h-5 w-5" strokeWidth={1.8} />
                <span>Queue</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <header {...sheetSwipe} className="flex shrink-0 items-center gap-2 px-2.5 py-2">
            {collapse('')}
            <div role="group" aria-label="Now playing view" className="seg np-views min-w-0 flex-1 bg-soft">
              {(
                [
                  ['none', 'Playing'],
                  ['lyrics', 'Lyrics'],
                  ['queue', 'Queue'],
                ] as const
              ).map(([id, text]) => (
                <button key={id} type="button" aria-pressed={drawerTab === id} onClick={() => openView(id)}>
                  {id === 'queue' && playback.queue.length > 0 ? `Queue ${playback.queue.length}` : text}
                </button>
              ))}
            </div>
            {moreButton}
          </header>

          {drawerTab === 'lyrics' ? (
            <div
              ref={bodyScrollRef}
              className="words np-words min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4"
              style={{ '--g': colors.ground, '--i': colors.ink } as CSSProperties}
            >
              {!track ? (
                <p className="np-words-note">Play a track to view lyrics</p>
              ) : lyricsLoading ? (
                <p className="np-words-note flex items-center gap-2">
                  <Loader2 className="h-5 w-5 animate-spin" strokeWidth={2} />
                  <span>Loading lyrics</span>
                </p>
              ) : !lyrics || lyrics.trackId !== track.id ? (
                <p className="np-words-note">No lyrics returned by enabled lyrics plugins</p>
              ) : lyrics.synced && lyrics.lines.length > 0 ? (
                <>
                  <ul>
                    {lyrics.lines.map((line, idx) => (
                      <li
                        key={`${line.timeMs}-${idx}`}
                        className={idx > 0 && line.timeMs - lyrics.lines[idx - 1].timeMs > 9000 ? 'pt-6' : undefined}
                      >
                        <button
                          ref={(el) => {
                            lyricLineRefs.current[idx] = el;
                          }}
                          type="button"
                          aria-current={idx === activeLyricIndex ? 'true' : undefined}
                          onClick={() => void seek(line.timeMs)}
                          className="words-line"
                        >
                          <span>
                            {line.text}
                            {line.translation && <small className="block">{line.translation}</small>}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <p className="np-words-note pt-6">Words from {lyrics.source}. Tap a line to jump there.</p>
                </>
              ) : (
                <>
                  <pre className="whitespace-pre-wrap font-sans text-[22px] font-semibold leading-snug">
                    {lyrics.plainText || 'Lyrics content is empty'}
                  </pre>
                  <p className="np-words-note pt-6">Words from {lyrics.source}. They have no timing.</p>
                </>
              )}
            </div>
          ) : (
            <div ref={bodyScrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <QueuePanel compact />
            </div>
          )}

          <div className="flex shrink-0 items-center gap-1 bg-soft py-2 pl-3 pr-2">
            <TrackArt
              src={track?.artworkUrl}
              alt={track?.title}
              className="mr-2 h-11 w-11 shrink-0 rounded"
              iconClassName="h-5 w-5"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold text-ink">{track ? track.title : 'Nothing playing'}</p>
              <p className="truncate text-xs text-ink-2">{artists}</p>
            </div>
            <button
              type="button"
              aria-label="Previous track"
              disabled={!track}
              onClick={() => void prev()}
              className={side}
            >
              <SkipBack className="h-5 w-5" fill="currentColor" strokeWidth={2} />
            </button>
            {playButton('h-12 w-12')}
            <button
              type="button"
              aria-label="Next track"
              disabled={!track && playback.queue.length === 0}
              onClick={() => void next()}
              className={side}
            >
              <SkipForward className="h-5 w-5" fill="currentColor" strokeWidth={2} />
            </button>
          </div>
        </>
      )}

      <BottomNav
        activeTab={activeTab}
        onSelectTab={(tab) => {
          setActiveTab(tab);
          closeNowPlaying();
        }}
        onTape={() => setDrawerTab('none')}
        downloadCount={completedDownloads}
        className="w-full"
      />

      {sheet === 'sleep' && (
        <ActionSheet label="Sleep timer" onClose={() => setSheet('none')}>
          <h3 className="px-2 pb-2 text-base font-semibold text-ink">Sleep timer</h3>
          {sleepSection}
        </ActionSheet>
      )}

      {sheet === 'speed' && (
        <ActionSheet label="Playback speed" onClose={() => setSheet('none')}>
          <h3 className="px-2 pb-2 text-base font-semibold text-ink">Playback speed</h3>
          {speedSection}
        </ActionSheet>
      )}

      {sheet === 'audio' && (
        <ActionSheet label="Audio output" onClose={() => setSheet('none')}>
          <h3 className="px-2 pb-2 text-base font-semibold text-ink">Audio output</h3>
          <div className="space-y-5">
            {volumeSection}
            {audioOutputSection}
          </div>
        </ActionSheet>
      )}

      {sheet === 'playlist' && track && (
        <LocalPlaylistPicker track={track} onClose={() => setSheet('none')} />
      )}

      {sheet === 'options' && (
        <ActionSheet label="Playback options" onClose={() => setSheet('none')}>
          <h3 className="px-2 pb-3 text-base font-semibold text-ink">Playback options</h3>
          <div className="space-y-5">
            {volumeSection}
            {speedSection}
            {sleepSection}
            {audioOutputSection}

            <div className="border-t border-line pt-2">
              {track && (
                <ActionSheetItem
                  icon={<ListPlus className="h-5 w-5 text-ink-2" strokeWidth={1.6} />}
                  label="Add to playlist"
                  onClick={() => {
                    pulse('sheet');
                    setSheet('playlist');
                  }}
                />
              )}
              {track && (
                <ActionSheetItem
                  icon={
                    downloading ? (
                      <Loader2
                        className="h-5 w-5 animate-spin text-acc"
                        strokeWidth={1.6}
                      />
                    ) : downloaded ? (
                      <CheckCircle2 className="h-5 w-5 text-ok" strokeWidth={1.6} />
                    ) : (
                      <Download className="h-5 w-5 text-ink-2" strokeWidth={1.6} />
                    )
                  }
                  label={
                    downloading
                      ? `Cancel download${downloadProgress !== null ? ` (${downloadProgress}%)` : ''}`
                      : downloaded
                        ? 'Downloaded for offline playback'
                        : 'Download track'
                  }
                  onClick={() => {
                    if (downloading) void cancelDownload(track.pluginId, track.id);
                    else if (!downloaded) void downloadTrack(track);
                    setSheet('none');
                  }}
                />
              )}
              <ActionSheetItem
                icon={<ScrollText className="h-5 w-5 text-ink-2" strokeWidth={1.6} />}
                label="Playback logs"
                onClick={() => {
                  setSheet('none');
                  setLogsOpen(true);
                }}
              />
              {track && (
                <ActionSheetItem
                  icon={<MoreHorizontal className="h-5 w-5 text-ink-2" strokeWidth={1.6} />}
                  label="Track options & playlists"
                  onClick={() => {
                    setSheet('none');
                    // The queue place too, so "Play now" keeps to this copy of a duplicate.
                    openContextMenu(track, playback.queueIndex);
                  }}
                />
              )}
            </div>
          </div>
        </ActionSheet>
      )}

      <PlaybackLogsModal open={logsOpen} onClose={() => setLogsOpen(false)} />
    </div>
  );
}
