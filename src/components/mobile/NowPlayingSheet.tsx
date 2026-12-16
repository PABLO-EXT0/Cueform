import {
  Check,
  CheckCircle2,
  ChevronDown,
  Download,
  Gauge,
  Heart,
  ListMusic,
  ListPlus,
  Loader2,
  MicVocal,
  Moon,
  MoreHorizontal,
  MoreVertical,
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
import { type TouchEvent, useEffect, useMemo, useRef, useState } from 'react';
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
import { ArtGestures } from '../shared/ArtGestures';
import { formatDurationMs, formatStreamQualityBadge } from '../shared/format';
import { LocalPlaylistPicker } from '../shared/LocalPlaylistPicker';
import { PlaybackLogsModal } from '../shared/PlaybackLogsModal';
import { QueuePanel } from '../shared/QueuePanel';
import { TrackArt } from '../shared/TrackArt';
import { applySeekDelta, formatRemainingMs } from '../shared/uiMath';
import { VideoStage } from '../shared/VideoStage';
import { Waveform } from '../shared/Waveform';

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

const CHAMELEON_MESH_BACKDROP = [
  'radial-gradient(ellipse 90% 80% at 50% 42%, transparent 22%, rgba(7, 8, 13, 0.54) 76%, rgba(7, 8, 13, 0.88) 100%)',
  'radial-gradient(64% 58% at 14% 12%, rgba(var(--art-ambient-rgb, 228, 190, 120), 0.36) 0%, rgba(var(--art-ambient-rgb, 228, 190, 120), 0.16) 34%, rgba(var(--art-ambient-rgb, 228, 190, 120), 0.04) 64%, transparent 84%)',
  'radial-gradient(58% 54% at 86% 24%, rgba(var(--art-glow-2-rgb, 124, 155, 255), 0.30) 0%, rgba(var(--art-glow-2-rgb, 124, 155, 255), 0.12) 36%, rgba(var(--art-glow-2-rgb, 124, 155, 255), 0.03) 66%, transparent 86%)',
  'radial-gradient(62% 52% at 36% 92%, rgba(var(--art-glow-3-rgb, 180, 130, 220), 0.28) 0%, rgba(var(--art-glow-3-rgb, 180, 130, 220), 0.11) 36%, rgba(var(--art-glow-3-rgb, 180, 130, 220), 0.025) 66%, transparent 86%)',
].join(', ');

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
 * Full-screen mobile Now Playing sheet in 60fps Frosted Glass + Dynamic Album-Art Chameleon:
 * - Pure CSS multi-stop radial-gradient mesh backdrop on `#07080D` (zero GPU blur cost)
 * - Crisp grab handle, frosted dismiss/options buttons, and Song | Video segmented toggle
 * - Generous `rounded-[24px]` artwork / VideoStage hero with chameleon ambient glow
 * - Chameleon `.v-accent-btn` Play/Pause, transport controls, clean volume bar, and `.v-glass-tile` quick action chips
 * - Zero-blur `.v-glass-tile` Lyrics & Queue drawers and frosted ActionSheets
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
  const cancelDownload = useDownloadStore((s) => s.cancelDownload);

  const [drawerTab, setDrawerTab] = useState<DrawerTab>('none');
  const [sheet, setSheet] = useState<SheetModal>('none');
  const [logsOpen, setLogsOpen] = useState(false);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [dragOffsetY, setDragOffsetY] = useState(0);

  const lastRequestedTrackIdRef = useRef<string | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement>(null);
  const swipeRef = useRef<VerticalSwipeMeta | null>(null);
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

  const chip =
    'v-glass-tile press flex h-12 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl px-1 disabled:opacity-40';
  const chipOff = 'text-[#A5A29B] hover:text-[#F4F1EA]';
  const chipOn =
    'border-[rgba(var(--accent-rgb,228,190,120),0.42)] bg-[rgba(var(--accent-rgb,228,190,120),0.16)] text-[var(--accent-gold,#E4BE78)]';
  const side =
    'press relative flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-white/[0.08] active:bg-white/[0.12]';
  const repeatOn = playback.repeatMode !== 'off';
  const sleepOn = sleepTimer.mode !== 'off';
  const speedModified = Math.abs(playbackSpeed - 1) >= 0.01;
  const activeOutputLabel = audioDevices.find((d) => d.isActive && !d.isDefault)?.name;

  const speedSection = (
    <div className="space-y-2">
      <p className="px-1 text-xs font-medium text-[#A5A29B]">Playback speed</p>
      <div
        role="group"
        aria-label="Playback speed"
        className="flex items-center gap-1 rounded-full border border-white/[0.10] bg-white/[0.05] p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
      >
        {PLAYBACK_SPEEDS.map((speed) => {
          const active = Math.abs(playbackSpeed - speed) < 0.01;
          return (
            <button
              key={speed}
              type="button"
              aria-pressed={active}
              onClick={() => void useSettingsStore.getState().setPlaybackSpeed(speed)}
              className={`flex-1 rounded-full border py-2 text-xs font-medium tabular-nums transition-colors ${
                active
                  ? 'border-[rgba(var(--accent-rgb,228,190,120),0.36)] bg-[rgba(var(--accent-rgb,228,190,120),0.18)] text-[var(--accent-gold,#E4BE78)]'
                  : 'border-transparent text-[#A5A29B] hover:text-[#F4F1EA]'
              }`}
            >
              {speed}x
            </button>
          );
        })}
      </div>
    </div>
  );

  const sleepSection = (
    <div className="space-y-2">
      <p className="px-1 text-xs font-medium text-[#A5A29B]">Sleep timer</p>
      {sleepOn && (
        <p className="rounded-[var(--r-row)] border border-[rgba(var(--accent-rgb,228,190,120),0.36)] bg-[rgba(var(--accent-rgb,228,190,120),0.14)] px-3 py-2 text-xs tabular-nums text-[var(--accent-gold,#E4BE78)]">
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
              className={`v-glass-tile press min-h-11 rounded-full px-4 text-sm ${
                active
                  ? 'border-[rgba(var(--accent-rgb,228,190,120),0.42)] bg-[rgba(var(--accent-rgb,228,190,120),0.18)] text-[var(--accent-gold,#E4BE78)]'
                  : 'text-[#F4F1EA]'
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );

  const audioOutputSection = (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 px-1">
        <p className="flex items-center gap-1.5 text-xs font-medium text-[#A5A29B]">
          <Speaker className="h-3.5 w-3.5 text-[var(--accent-gold,#E4BE78)]" strokeWidth={1.6} />
          <span>Audio output</span>
        </p>
        <button
          type="button"
          aria-label="Refresh audio devices"
          disabled={!inTauri || devicesLoading}
          onClick={refreshAudioDevices}
          className="v-glass-tile press flex h-8 w-8 items-center justify-center rounded-full text-[#A5A29B] hover:text-[#F4F1EA] disabled:opacity-40"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${devicesLoading ? 'animate-spin' : ''}`} strokeWidth={1.6} />
        </button>
      </div>
      <ActionSheetItem
        label="System default"
        onClick={() => void selectAudioOutputDevice(null)}
        trailing={
          !audioDevices.some((d) => d.isActive && !d.isDefault) ? (
            <Check className="h-4 w-4 text-[var(--accent-gold,#E4BE78)]" strokeWidth={1.8} />
          ) : undefined
        }
      />
      {audioDevices.map((device) => (
        <ActionSheetItem
          key={device.id}
          label={`${device.name} (${device.kind})`}
          onClick={() => void selectAudioOutputDevice(device.id)}
          trailing={
            device.isActive ? (
              <Check className="h-4 w-4 text-[var(--accent-gold,#E4BE78)]" strokeWidth={1.8} />
            ) : undefined
          }
        />
      ))}
    </div>
  );

  return (
    <div
      role="dialog"
      aria-label="Now Playing"
      style={{
        backgroundImage: CHAMELEON_MESH_BACKDROP,
        transform: dragOffsetY > 0 ? `translateY(${dragOffsetY}px)` : undefined,
        transition:
          dragOffsetY > 0
            ? 'none'
            : 'transform 200ms var(--ease-cueform), background-image 900ms var(--ease-cueform)',
      }}
      className="np-sheet np-dock pt-safe pb-safe fixed inset-0 isolate z-50 flex flex-col bg-[#07080D] text-[#F4F1EA] md:bottom-[var(--playerbar-h,96px)] md:left-auto md:w-[440px] md:border-l md:border-white/[0.10] md:shadow-[-24px_0_60px_-24px_rgba(0,0,0,0.85)]"
    >
      <header
        onTouchStart={handleSwipeStart}
        onTouchMove={handleSwipeMove}
        onTouchEnd={handleSwipeEnd}
        onTouchCancel={handleSwipeCancel}
        className="flex shrink-0 flex-col items-center gap-2 px-4 pb-1 pt-2"
      >
        <div className="h-1 w-10 shrink-0 rounded-full bg-white/25" aria-hidden="true" />
        <div className="flex w-full items-center justify-between gap-2">
          <button
            type="button"
            aria-label="Collapse now playing"
            onClick={closeNowPlaying}
            className="v-glass-tile press flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#A5A29B] hover:text-[#F4F1EA]"
          >
            <ChevronDown className="h-5 w-5" strokeWidth={1.7} />
          </button>

          <div
            role="group"
            aria-label="Media mode"
            className="inline-flex h-[36px] items-center rounded-full border border-white/[0.12] bg-white/[0.05] p-0.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
          >
            {(['song', 'video'] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mediaMode === m}
                onClick={() => void setMediaMode(m, m === 'video')}
                className={`h-full rounded-full border px-4 text-[12.5px] font-medium transition-colors ${
                  mediaMode === m
                    ? 'border-[rgba(var(--accent-rgb,228,190,120),0.36)] bg-[rgba(var(--accent-rgb,228,190,120),0.18)] text-[var(--accent-gold,#E4BE78)] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                    : 'border-transparent text-[#A5A29B] hover:text-[#F4F1EA]'
                }`}
              >
                {m === 'song' ? 'Song' : 'Video'}
              </button>
            ))}
          </div>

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
            className="v-glass-tile press relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#A5A29B] hover:text-[#F4F1EA]"
          >
            <MoreVertical className="h-5 w-5" strokeWidth={1.7} />
            {sleepBadge && (
              <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[var(--accent-gold,#E4BE78)] shadow-[0_0_8px_rgba(var(--accent-rgb,228,190,120),0.75)]" />
            )}
          </button>
        </div>
      </header>

      {drawerTab === 'lyrics' ? (
        <div
          ref={bodyScrollRef}
          className="mx-auto flex min-h-24 w-full max-w-md flex-1 flex-col px-4 py-2"
        >
          <div className="v-glass-tile flex min-h-0 flex-1 flex-col rounded-2xl p-4 hover:!transform-none hover:!border-white/[0.09] hover:!bg-transparent">
            <div className="flex shrink-0 items-center justify-between border-b border-white/[0.08] pb-2.5">
              <h3 className="text-sm font-semibold text-[#F4F1EA]">Lyrics</h3>
              <button
                type="button"
                onClick={() => setDrawerTab('none')}
                className="text-xs font-semibold text-[var(--accent-gold,#E4BE78)]"
              >
                Done
              </button>
            </div>

            <div className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-0.5">
              {!track ? (
                <p className="py-12 text-center text-sm text-[#A5A29B]">Play a track to view lyrics</p>
              ) : lyricsLoading ? (
                <div className="flex flex-col items-center justify-center gap-2 py-12 text-sm text-[#A5A29B]">
                  <Loader2 className="h-5 w-5 animate-spin text-[var(--accent-gold,#E4BE78)]" strokeWidth={1.6} />
                  <span>Loading lyrics</span>
                </div>
              ) : !lyrics || lyrics.trackId !== track.id ? (
                <p className="py-12 text-center text-sm text-[#A5A29B]">
                  No lyrics returned by enabled lyrics plugins
                </p>
              ) : lyrics.synced && lyrics.lines.length > 0 ? (
                <div className="space-y-3">
                  <p className="text-xs text-[#72706B]">
                    {lyrics.source} · Synced (tap a line to seek)
                  </p>
                  <ul className="space-y-1.5">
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
                            className={`w-full rounded-[var(--r-row)] border px-3.5 py-2.5 text-left transition-colors ${
                              isActive
                                ? 'border-[rgba(var(--accent-rgb,228,190,120),0.42)] bg-[rgba(var(--accent-rgb,228,190,120),0.16)] text-[var(--accent-gold,#E4BE78)] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                                : 'border-transparent text-[#F4F1EA]/90 hover:bg-white/[0.06] hover:text-[#F4F1EA]'
                            }`}
                          >
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="text-sm font-medium">{line.text}</span>
                              <span className="shrink-0 text-[11px] tabular-nums text-[#72706B]">
                                {formatDurationMs(line.timeMs)}
                              </span>
                            </div>
                            {line.translation && (
                              <p className="mt-0.5 text-xs text-[#A5A29B]">{line.translation}</p>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-[#72706B]">{lyrics.source} · Plain text</p>
                  <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-[#F4F1EA]">
                    {lyrics.plainText || 'Lyrics content is empty'}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : drawerTab === 'queue' ? (
        <div
          ref={bodyScrollRef}
          className="mx-auto flex min-h-24 w-full max-w-md flex-1 flex-col px-4 py-2"
        >
          <div className="v-glass-tile flex min-h-0 flex-1 flex-col rounded-2xl pt-4 hover:!transform-none hover:!border-white/[0.09] hover:!bg-transparent">
            <div className="flex shrink-0 items-center justify-between border-b border-white/[0.08] px-4 pb-2.5">
              <h3 className="text-sm font-semibold text-[#F4F1EA]">Queue</h3>
              <button
                type="button"
                onClick={() => setDrawerTab('none')}
                className="text-xs font-semibold text-[var(--accent-gold,#E4BE78)]"
              >
                Done
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pt-1">
              <QueuePanel compact />
            </div>
          </div>
        </div>
      ) : (
        <div
          ref={bodyScrollRef}
          className="mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col gap-2.5 px-5 pb-2 pt-1"
        >
          <div
            onTouchStart={handleSwipeStart}
            onTouchMove={handleSwipeMove}
            onTouchEnd={handleSwipeEnd}
            onTouchCancel={handleSwipeCancel}
            className="flex min-h-0 flex-1 flex-col"
          >
            {mediaMode === 'video' ? (
              <div className="flex min-h-24 flex-1 items-center justify-center">
                <VideoStage className="w-full overflow-hidden rounded-[24px] border border-white/[0.14] bg-white/[0.04] shadow-[0_24px_64px_-12px_rgba(var(--art-ambient-rgb,228,190,120),0.34)]" />
              </div>
            ) : (
              <ArtGestures
                onPrev={() => void prev()}
                onNext={() => void next()}
                canSeek={durationMs > 0}
                onSeekBy={(delta) => void seek(applySeekDelta(positionMs, delta, durationMs))}
              >
                <TrackArt
                  src={track?.artworkUrl}
                  alt={track?.title}
                  className="h-full w-full rounded-[24px] border border-white/[0.14] bg-white/[0.05] shadow-[0_24px_64px_-12px_rgba(var(--art-ambient-rgb,228,190,120),0.34)]"
                  iconClassName="h-12 w-12"
                />
              </ArtGestures>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2.5 px-1">
            <div className="min-w-0 flex-1">
              <h3 className="truncate text-xl font-bold leading-tight tracking-tight text-[#F4F1EA]">
                {track ? track.title : 'Nothing playing'}
              </h3>
              <p className="mt-0.5 truncate text-sm leading-tight text-[#A5A29B]">
                {track
                  ? [track.artists.join(', '), track.album].filter(Boolean).join(' · ')
                  : 'Select a track to listen'}
              </p>
            </div>
            {qualityBadge && (
              <span className="shrink-0 rounded-full border border-[rgba(var(--accent-rgb,228,190,120),0.38)] bg-[rgba(var(--accent-rgb,228,190,120),0.14)] px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--accent-gold,#E4BE78)]">
                {qualityBadge}
              </span>
            )}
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
              className={`v-glass-tile press flex h-10 w-10 shrink-0 items-center justify-center rounded-full disabled:opacity-40 ${
                isLiked
                  ? 'border-[rgba(var(--accent-rgb,228,190,120),0.45)] bg-[rgba(var(--accent-rgb,228,190,120),0.18)] text-[var(--accent-gold,#E4BE78)]'
                  : 'text-[#A5A29B] hover:text-[#F4F1EA]'
              }`}
            >
              <Heart className="h-5 w-5" strokeWidth={1.6} fill={isLiked ? 'currentColor' : 'none'} />
            </button>
          </div>

          <div className="shrink-0 px-1">
            <Waveform
              trackId={track?.id}
              positionMs={positionMs}
              durationMs={durationMs}
              disabled={!track || durationMs === 0}
              onSeek={(ms) => void seek(ms)}
            />
            <div className="flex items-center justify-between text-[11.5px] tabular-nums text-[#72706B]">
              <span className="text-[#A5A29B]">{formatDurationMs(positionMs)}</span>
              <span>{formatRemainingMs(positionMs, durationMs)}</span>
            </div>
          </div>

          <div className="flex shrink-0 items-center justify-between px-1">
            <button
              type="button"
              aria-label="Toggle shuffle"
              aria-pressed={playback.shuffle}
              onClick={() => {
                pulse('tap');
                void toggleShuffle();
              }}
              className={`${side} ${playback.shuffle ? 'text-[var(--accent-gold,#E4BE78)]' : 'text-[#A5A29B]'}`}
            >
              <Shuffle className="h-5 w-5" strokeWidth={1.6} />
            </button>
            <button
              type="button"
              aria-label="Previous track"
              disabled={!track}
              onClick={() => {
                pulse('skip');
                void prev();
              }}
              className={`${side} text-[#F4F1EA] disabled:opacity-40`}
            >
              <SkipBack className="h-6 w-6" strokeWidth={1.6} fill="currentColor" />
            </button>
            <button
              type="button"
              aria-label={isPlaying ? 'Pause' : 'Play'}
              disabled={!track && playback.queue.length === 0}
              onClick={() => {
                pulse('play');
                void togglePlayPause();
              }}
              className="v-accent-btn press flex h-16 w-16 items-center justify-center rounded-full [@media(min-height:720px)]:h-[72px] [@media(min-height:720px)]:w-[72px]"
            >
              {isLoading ? (
                <Loader2 className="h-7 w-7 animate-spin" strokeWidth={1.7} />
              ) : isPlaying ? (
                <Pause className="h-7 w-7" strokeWidth={1.7} fill="currentColor" />
              ) : (
                <Play className="h-7 w-7" strokeWidth={1.7} fill="currentColor" />
              )}
            </button>
            <button
              type="button"
              aria-label="Next track"
              disabled={!track && playback.queue.length === 0}
              onClick={() => {
                pulse('skip');
                void next();
              }}
              className={`${side} text-[#F4F1EA] disabled:opacity-40`}
            >
              <SkipForward className="h-6 w-6" strokeWidth={1.6} fill="currentColor" />
            </button>
            <button
              type="button"
              aria-label={`Repeat mode: ${playback.repeatMode}`}
              aria-pressed={repeatOn}
              onClick={() => {
                pulse('tap');
                void cycleRepeatMode();
              }}
              className={`${side} ${repeatOn ? 'text-[var(--accent-gold,#E4BE78)]' : 'text-[#A5A29B]'}`}
            >
              <Repeat className="h-5 w-5" strokeWidth={1.6} />
              {playback.repeatMode === 'one' && (
                <span
                  data-testid="repeat-one-badge"
                  className="absolute right-0.5 top-0.5 flex h-[15px] w-[15px] items-center justify-center rounded-full bg-[var(--accent-gold,#E4BE78)] text-[9px] font-extrabold text-[#0B0D12]"
                >
                  1
                </span>
              )}
            </button>
          </div>

          <div className="flex h-10 shrink-0 items-center gap-3 rounded-full border border-white/[0.10] bg-white/[0.05] px-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
            <button
              type="button"
              aria-label={playback.volume === 0 ? 'Unmute' : 'Mute'}
              onClick={() => void changeVolume(playback.volume === 0 ? 0.8 : 0)}
              className="text-[#A5A29B] transition-colors hover:text-[#F4F1EA]"
            >
              {playback.volume === 0 ? (
                <VolumeX className="h-4 w-4" strokeWidth={1.6} />
              ) : (
                <Volume2 className="h-4 w-4" strokeWidth={1.6} />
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
                background: `linear-gradient(to right, var(--accent-gold, #E4BE78) ${volumePct}%, rgba(255, 255, 255, 0.14) ${volumePct}%)`,
              }}
              className="cueform-range h-[3px] w-full rounded-full"
            />
            <span className="w-7 text-right text-xs tabular-nums text-[#A5A29B]">
              {Math.round(volumePct)}
            </span>
          </div>

          <div className="flex shrink-0 items-stretch gap-1.5">
            <button
              type="button"
              aria-label="Lyrics"
              aria-pressed={false}
              onClick={() => {
                pulse('tap');
                setDrawerTab('lyrics');
              }}
              className={`${chip} ${chipOff}`}
            >
              <MicVocal className="h-4 w-4" strokeWidth={1.6} />
              <span className="max-w-full truncate text-[9.5px] font-medium leading-none">
                Lyrics
              </span>
            </button>
            <button
              type="button"
              aria-label="Queue"
              aria-pressed={false}
              onClick={() => {
                pulse('tap');
                setDrawerTab('queue');
              }}
              className={`${chip} ${chipOff}`}
            >
              <ListMusic className="h-4 w-4" strokeWidth={1.6} />
              <span className="max-w-full truncate text-[9.5px] font-medium tabular-nums leading-none">
                {playback.queue.length > 0 ? `Queue · ${playback.queue.length}` : 'Queue'}
              </span>
            </button>
            <button
              type="button"
              aria-label="Sleep timer"
              aria-pressed={sleepOn}
              onClick={() => {
                pulse('sheet');
                setSheet('sleep');
              }}
              className={`${chip} ${sleepOn ? chipOn : chipOff}`}
            >
              <Moon className="h-4 w-4" strokeWidth={1.6} />
              <span className="max-w-full truncate text-[9.5px] font-medium tabular-nums leading-none">
                {sleepBadge ?? 'Sleep'}
              </span>
            </button>
            <button
              type="button"
              aria-label="Playback speed"
              aria-pressed={speedModified}
              onClick={() => {
                pulse('sheet');
                setSheet('speed');
              }}
              className={`${chip} ${speedModified ? chipOn : chipOff}`}
            >
              <Gauge className="h-4 w-4" strokeWidth={1.6} />
              <span className="max-w-full truncate text-[9.5px] font-medium tabular-nums leading-none">
                {playbackSpeed}x
              </span>
            </button>
            <button
              type="button"
              aria-label={
                downloading
                  ? 'Cancel download'
                  : downloaded
                    ? 'Downloaded for offline playback'
                    : 'Download track'
              }
              aria-pressed={downloaded || downloading}
              disabled={!track}
              onClick={() => {
                if (!track) return;
                pulse('tap');
                if (downloading) void cancelDownload(track.pluginId, track.id);
                else if (!downloaded) void downloadTrack(track);
              }}
              className={`${chip} ${downloading ? chipOn : downloaded ? 'border-[rgba(127,182,133,0.4)] bg-[rgba(127,182,133,0.14)] text-[#7FB685]' : chipOff}`}
            >
              {downloading ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.6} />
              ) : downloaded ? (
                <CheckCircle2 className="h-4 w-4" strokeWidth={1.6} />
              ) : (
                <Download className="h-4 w-4" strokeWidth={1.6} />
              )}
              <span className="max-w-full truncate text-[9.5px] font-medium tabular-nums leading-none">
                {downloading
                  ? downloadProgress !== null
                    ? `${downloadProgress}%`
                    : 'Saving'
                  : downloaded
                    ? 'Saved'
                    : 'Save'}
              </span>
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
              className={`${chip} ${activeOutputLabel ? chipOn : chipOff}`}
            >
              <Speaker className="h-4 w-4" strokeWidth={1.6} />
              <span className="max-w-full truncate text-[9.5px] font-medium leading-none">
                {activeOutputLabel ? 'Device' : 'Output'}
              </span>
            </button>
          </div>
        </div>
      )}

      {sheet === 'sleep' && (
        <ActionSheet label="Sleep timer" onClose={() => setSheet('none')}>
          <h3 className="px-2 pb-2 text-base font-semibold text-[#F4F1EA]">Sleep timer</h3>
          {sleepSection}
        </ActionSheet>
      )}

      {sheet === 'speed' && (
        <ActionSheet label="Playback speed" onClose={() => setSheet('none')}>
          <h3 className="px-2 pb-2 text-base font-semibold text-[#F4F1EA]">Playback speed</h3>
          {speedSection}
        </ActionSheet>
      )}

      {sheet === 'audio' && (
        <ActionSheet label="Audio output" onClose={() => setSheet('none')}>
          <h3 className="px-2 pb-2 text-base font-semibold text-[#F4F1EA]">Audio output</h3>
          {audioOutputSection}
        </ActionSheet>
      )}

      {sheet === 'playlist' && track && (
        <LocalPlaylistPicker track={track} onClose={() => setSheet('none')} />
      )}

      {sheet === 'options' && (
        <ActionSheet label="Playback options" onClose={() => setSheet('none')}>
          <h3 className="px-2 pb-3 text-base font-semibold text-[#F4F1EA]">Playback options</h3>
          <div className="space-y-5">
            {speedSection}
            {sleepSection}
            {audioOutputSection}

            <div className="border-t border-white/[0.08] pt-2">
              {track && (
                <ActionSheetItem
                  icon={<ListPlus className="h-5 w-5 text-[#A5A29B]" strokeWidth={1.6} />}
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
                        className="h-5 w-5 animate-spin text-[var(--accent-gold,#E4BE78)]"
                        strokeWidth={1.6}
                      />
                    ) : downloaded ? (
                      <CheckCircle2 className="h-5 w-5 text-[#7FB685]" strokeWidth={1.6} />
                    ) : (
                      <Download className="h-5 w-5 text-[#A5A29B]" strokeWidth={1.6} />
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
                icon={<ScrollText className="h-5 w-5 text-[#A5A29B]" strokeWidth={1.6} />}
                label="Playback logs"
                onClick={() => {
                  setSheet('none');
                  setLogsOpen(true);
                }}
              />
              {track && (
                <ActionSheetItem
                  icon={<MoreHorizontal className="h-5 w-5 text-[#A5A29B]" strokeWidth={1.6} />}
                  label="Track options & playlists"
                  onClick={() => {
                    setSheet('none');
                    openContextMenu(track);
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
