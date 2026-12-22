import { create } from 'zustand';
import {
  clearQueue as clearQueueIpc,
  enqueueTrack,
  enqueueTracks,
  playNextTracks,
  insertTracks,
  playQueueIndex,
  getPlaybackState,
  getSleepTimer,
  getTrackLyrics,
  isTauriRuntime,
  nextTrack,
  playNext as playNextIpc,
  playTrack,
  prevTrack,
  removeFromQueue as removeFromQueueIpc,
  reorderQueue as reorderQueueIpc,
  resolveTrackVideo,
  seekTo,
  setRepeatMode,
  setSleepTimer as setSleepTimerIpc,
  setVolume,
  togglePlayPause,
  toggleShuffle,
} from '../services/tauri';
import type {
  Lyrics,
  PlaybackState,
  RepeatMode,
  ResolvedVideo,
  SleepTimerMode,
  SleepTimerState,
  StreamQuality,
  Track,
} from '../types';
import { useSettingsStore } from './useSettingsStore';
import { QUEUE_CHANGED_MESSAGE, toErrorMessage } from './utils';

const DEFAULT_PLAYBACK_STATE: PlaybackState = {
  status: 'idle',
  positionMs: 0,
  durationMs: 0,
  volume: 1.0,
  shuffle: false,
  repeatMode: 'off',
  queue: [],
};

const DEFAULT_SLEEP_TIMER: SleepTimerState = {
  mode: 'off',
};

const REPEAT_CYCLE: Record<RepeatMode, RepeatMode> = {
  off: 'all',
  all: 'one',
  one: 'off',
};

let activePlayRequestId = 0;
let activeVideoRequestId = 0;
/** Monotonic counter bumped by every mutating action; lets an in-flight `refreshState` poll detect that it is stale. */
let playbackMutationSeq = 0;

function markPlaybackMutation(): void {
  playbackMutationSeq += 1;
}

function isSameTrack(a?: Track, b?: Track): boolean {
  if (!a || !b) {
    return !a && !b;
  }
  return a.id === b.id && a.pluginId === b.pluginId;
}

export interface PlayerStoreState {
  playback: PlaybackState;
  loading: boolean;
  error: string | null;
  lyrics: Lyrics | null;
  lyricsLoading: boolean;
  lyricsOpen: boolean;
  nowPlayingOpen: boolean;
  sleepTimer: SleepTimerState;
  mediaMode: 'song' | 'video';
  videoInfo: ResolvedVideo | null;
  videoLoading: boolean;
  videoError: string | null;
  videoExpanded: boolean;
  refreshState: () => Promise<void>;
  play: (track: Track, queue?: Track[], quality?: StreamQuality) => Promise<void>;
  togglePlayPause: () => Promise<void>;
  seek: (positionMs: number) => Promise<void>;
  next: () => Promise<void>;
  prev: () => Promise<void>;
  changeVolume: (volume: number) => Promise<void>;
  cycleRepeatMode: () => Promise<void>;
  setRepeat: (mode: RepeatMode) => Promise<void>;
  toggleShuffle: () => Promise<void>;
  enqueue: (track: Track) => Promise<void>;
  playNext: (track: Track) => Promise<void>;
  enqueueMany: (tracks: Track[]) => Promise<void>;
  playNextMany: (tracks: Track[]) => Promise<void>;
  insertMany: (tracks: Track[], index: number) => Promise<void>;
  playIndex: (index: number) => Promise<void>;
  removeFromQueue: (index: number) => Promise<void>;
  reorderQueue: (fromIndex: number, toIndex: number) => Promise<void>;
  clearQueue: () => Promise<void>;
  setSpeed: (speed: number) => Promise<void>;
  setNormalization: (enabled: boolean) => Promise<void>;
  refreshSleepTimer: () => Promise<void>;
  setSleepTimer: (mode: SleepTimerMode) => Promise<void>;
  fetchLyrics: (track: Track, openDrawer?: boolean) => Promise<void>;
  closeLyrics: () => void;
  openNowPlaying: () => void;
  closeNowPlaying: () => void;
  setMediaMode: (mode: 'song' | 'video', expand?: boolean) => Promise<void>;
  setVideoExpanded: (open: boolean) => void;
  clearError: () => void;
}

/** Zustand store synchronizing audio playback state, live Song/Video switching, queue controls, sleep timer, and lyrics. */
export const usePlayerStore = create<PlayerStoreState>((set, get) => {
  async function resolveVideoForTrack(
    track: Track,
    startMs: number | null,
  ): Promise<void> {
    const requestId = ++activeVideoRequestId;
    set({ videoLoading: true, videoInfo: null, videoError: null });
    try {
      const videoInfo = await resolveTrackVideo(track, startMs);
      if (
        requestId !== activeVideoRequestId ||
        get().mediaMode !== 'video' ||
        !isSameTrack(get().playback.currentTrack, track)
      ) {
        return;
      }
      set({ videoInfo, videoLoading: false, videoError: null });
    } catch (err) {
      if (
        requestId !== activeVideoRequestId ||
        get().mediaMode !== 'video'
      ) {
        return;
      }
      set({
        videoInfo: null,
        videoLoading: false,
        videoError: toErrorMessage(err),
      });
    }
  }

  function syncVideoOnTrackChange(
    prevTrack: Track | undefined,
    nextTrack: Track | undefined,
    positionMs: number,
  ): void {
    if (isSameTrack(prevTrack, nextTrack)) {
      return;
    }
    activeVideoRequestId += 1;
    if (get().mediaMode === 'video' && nextTrack) {
      void resolveVideoForTrack(nextTrack, positionMs || 0);
    } else {
      set({ videoInfo: null, videoLoading: false, videoError: null });
    }
  }

  /** Shows `track` as loading at once, then adopts what the player reports. */
  async function startPlay(
    track: Track,
    queue: Track[] | undefined,
    queueIndex: number | undefined,
    start: () => Promise<PlaybackState>,
  ): Promise<void> {
    const requestId = ++activePlayRequestId;
    markPlaybackMutation();
    const prevTrack = get().playback.currentTrack;
    const trackChanged = !isSameTrack(prevTrack, track);
    if (trackChanged) {
      activeVideoRequestId += 1;
    }
    set((state) => {
      const nextQueue = queue ?? state.playback.queue;
      const idx =
        queueIndex ??
        nextQueue.findIndex(
          (t) => t.id === track.id && t.pluginId === track.pluginId,
        );
      return {
        playback: {
          ...state.playback,
          currentTrack: track,
          status: 'loading',
          positionMs: 0,
          durationMs: track.durationMs,
          queue: idx >= 0 ? nextQueue : [...nextQueue, track],
          queueIndex: idx >= 0 ? idx : nextQueue.length,
          error: undefined,
        },
        loading: true,
        error: null,
        ...(trackChanged
          ? { videoInfo: null, videoLoading: false, videoError: null }
          : {}),
      };
    });
    try {
      const playback = await start();
      if (requestId !== activePlayRequestId) {
        return;
      }
      markPlaybackMutation();
      set({ playback, loading: false, error: playback.error ?? null });
      if (get().mediaMode === 'video' && playback.currentTrack) {
        void resolveVideoForTrack(playback.currentTrack, playback.positionMs);
      }
    } catch (err) {
      if (requestId !== activePlayRequestId) {
        return;
      }
      set((state) => ({
        playback: { ...state.playback, status: 'idle' },
        loading: false,
        error: toErrorMessage(err),
      }));
    }
  }

  async function runPlaybackAction(
    action: () => Promise<PlaybackState>,
    rethrow = false,
  ): Promise<void> {
    const prevTrack = get().playback.currentTrack;
    markPlaybackMutation();
    set({ loading: true, error: null });
    try {
      const playback = await action();
      markPlaybackMutation();
      set({ playback, loading: false, error: playback.error ?? null });
      syncVideoOnTrackChange(
        prevTrack,
        playback.currentTrack,
        playback.positionMs,
      );
    } catch (err) {
      const message = toErrorMessage(err);
      set({ loading: false, error: message });
      if (message === QUEUE_CHANGED_MESSAGE) await get().refreshState();
      if (rethrow) {
        throw err;
      }
    }
  }

  return {
    playback: DEFAULT_PLAYBACK_STATE,
    loading: false,
    error: null,
    lyrics: null,
    lyricsLoading: false,
    lyricsOpen: false,
    nowPlayingOpen: false,
    sleepTimer: DEFAULT_SLEEP_TIMER,
    mediaMode: 'song',
    videoInfo: null,
    videoLoading: false,
    videoError: null,
    videoExpanded: false,

    refreshState: async () => {
      if (!isTauriRuntime()) {
        return;
      }
      try {
        const prevTrack = get().playback.currentTrack;
        const shouldRefreshTimer = get().sleepTimer.mode !== 'off';
        // Capture the mutation counter before awaiting so a newer local action invalidates this poll.
        const seqAtStart = playbackMutationSeq;
        const playback = await getPlaybackState();
        const sleepTimer = shouldRefreshTimer
          ? await getSleepTimer()
          : get().sleepTimer;
        if (seqAtStart !== playbackMutationSeq) {
          return;
        }
        set((state) => {
          const prev = state.playback;
          const nextError = playback.error ?? state.error;
          const samePlayback =
            prev.status === playback.status &&
            prev.positionMs === playback.positionMs &&
            prev.durationMs === playback.durationMs &&
            prev.volume === playback.volume &&
            prev.shuffle === playback.shuffle &&
            prev.repeatMode === playback.repeatMode &&
            prev.queueIndex === playback.queueIndex &&
            prev.queue.length === playback.queue.length &&
            // Another device can reorder the queue without changing its length.
            prev.queue.every((t, i) => t.id === playback.queue[i].id && t.pluginId === playback.queue[i].pluginId) &&
            prev.currentTrack?.id === playback.currentTrack?.id &&
            prev.currentTrack?.pluginId === playback.currentTrack?.pluginId &&
            prev.currentStream?.url === playback.currentStream?.url &&
            prev.error === playback.error &&
            state.error === nextError &&
            state.sleepTimer.mode === sleepTimer.mode &&
            state.sleepTimer.remainingSeconds === sleepTimer.remainingSeconds;
          if (samePlayback) {
            return state;
          }
          return {
            playback,
            sleepTimer,
            error: nextError,
          };
        });
        syncVideoOnTrackChange(
          prevTrack,
          playback.currentTrack,
          playback.positionMs,
        );
      } catch {
        // Ignore transient polling failures so unrelated UI errors are preserved.
      }
    },

    play: (track, queue, quality) => {
      const effectiveQuality =
        quality ?? useSettingsStore.getState().getEffectiveStreamQuality();
      return startPlay(track, queue, undefined, () => playTrack(track, queue, effectiveQuality));
    },

    playIndex: async (index) => {
      const track = get().playback.queue[index];
      if (!track) return;
      const quality = useSettingsStore.getState().getEffectiveStreamQuality();
      let failed = false;
      await startPlay(track, undefined, index, () =>
        playQueueIndex(index, track, quality).catch((err: unknown) => {
          failed = true;
          throw err;
        }),
      );
      // The queue may have changed under the click: show it as it is now.
      if (failed) await get().refreshState();
    },

    togglePlayPause: () => runPlaybackAction(() => togglePlayPause()),

    seek: (positionMs) => runPlaybackAction(() => seekTo(positionMs)),

    next: async () => {
      const requestId = ++activePlayRequestId;
      markPlaybackMutation();
      const previousTrack = get().playback.currentTrack;
      set((state) => ({
        playback: { ...state.playback, status: 'loading', error: undefined },
        loading: true,
        error: null,
      }));
      try {
        const playback = await nextTrack();
        if (requestId !== activePlayRequestId) {
          return;
        }
        markPlaybackMutation();
        set({ playback, loading: false, error: playback.error ?? null });
        syncVideoOnTrackChange(
          previousTrack,
          playback.currentTrack,
          playback.positionMs,
        );
      } catch (err) {
        if (requestId !== activePlayRequestId) {
          return;
        }
        set((state) => ({
          playback: { ...state.playback, status: 'idle' },
          loading: false,
          error: toErrorMessage(err),
        }));
      }
    },

    prev: async () => {
      const requestId = ++activePlayRequestId;
      markPlaybackMutation();
      const previousTrack = get().playback.currentTrack;
      set((state) => ({
        playback: { ...state.playback, status: 'loading', error: undefined },
        loading: true,
        error: null,
      }));
      try {
        const playback = await prevTrack();
        if (requestId !== activePlayRequestId) {
          return;
        }
        markPlaybackMutation();
        set({ playback, loading: false, error: playback.error ?? null });
        syncVideoOnTrackChange(
          previousTrack,
          playback.currentTrack,
          playback.positionMs,
        );
      } catch (err) {
        if (requestId !== activePlayRequestId) {
          return;
        }
        set((state) => ({
          playback: { ...state.playback, status: 'idle' },
          loading: false,
          error: toErrorMessage(err),
        }));
      }
    },

    changeVolume: (volume) => {
      const clamped = Math.max(0, Math.min(1, volume));
      return runPlaybackAction(() => setVolume(clamped));
    },

    cycleRepeatMode: () => {
      const nextMode = REPEAT_CYCLE[get().playback.repeatMode];
      return runPlaybackAction(() => setRepeatMode(nextMode));
    },

    setRepeat: (mode) => runPlaybackAction(() => setRepeatMode(mode)),

    toggleShuffle: () => runPlaybackAction(() => toggleShuffle()),

    enqueue: (track) => runPlaybackAction(() => enqueueTrack(track)),

    playNext: (track) => runPlaybackAction(() => playNextIpc(track)),

    enqueueMany: (tracks) => runPlaybackAction(() => enqueueTracks(tracks), true),

    playNextMany: (tracks) => runPlaybackAction(() => playNextTracks(tracks), true),

    insertMany: (tracks, index) => runPlaybackAction(() => insertTracks(tracks, index), true),

    // The song the listener saw at that place, so a queue that has moved on is not edited blindly.
    removeFromQueue: (index) => {
      const expected = get().playback.queue[index];
      return runPlaybackAction(() => removeFromQueueIpc(index, expected));
    },

    reorderQueue: (fromIndex, toIndex) => {
      const expected = get().playback.queue[fromIndex];
      return runPlaybackAction(() => reorderQueueIpc(fromIndex, toIndex, expected));
    },

    clearQueue: () =>
      runPlaybackAction(async () => {
        activeVideoRequestId += 1;
        const nextState = await clearQueueIpc();
        markPlaybackMutation();
        set({ videoInfo: null, videoLoading: false, videoError: null });
        return nextState;
      }),

    setSpeed: async (speed) => {
      await useSettingsStore.getState().setPlaybackSpeed(speed);
      const settingsError = useSettingsStore.getState().error;
      if (settingsError) {
        set({ error: settingsError });
      }
    },

    setNormalization: async (enabled) => {
      await useSettingsStore.getState().setNormalization(enabled);
      const settingsError = useSettingsStore.getState().error;
      if (settingsError) {
        set({ error: settingsError });
      }
    },

    refreshSleepTimer: async () => {
      if (!isTauriRuntime()) {
        return;
      }
      try {
        const sleepTimer = await getSleepTimer();
        set({ sleepTimer });
      } catch {
        // Ignore transient sleep timer polling failures.
      }
    },

    setSleepTimer: async (mode) => {
      markPlaybackMutation();
      set({ error: null });
      try {
        const sleepTimer = await setSleepTimerIpc(mode);
        markPlaybackMutation();
        set({ sleepTimer });
      } catch (err) {
        set({ error: toErrorMessage(err) });
      }
    },

    fetchLyrics: async (track, openDrawer = true) => {
      set((state) => ({
        lyricsLoading: true,
        lyricsOpen: openDrawer ? true : state.lyricsOpen,
        error: null,
      }));
      try {
        const lyrics = await getTrackLyrics(track);
        set({ lyrics, lyricsLoading: false });
      } catch (err) {
        set({ lyrics: null, lyricsLoading: false, error: toErrorMessage(err) });
      }
    },

    closeLyrics: () => set({ lyricsOpen: false }),

    openNowPlaying: () => set({ nowPlayingOpen: true }),

    closeNowPlaying: () => set({ nowPlayingOpen: false }),

    setMediaMode: async (mode, expand) => {
      activeVideoRequestId += 1;
      if (mode === 'song') {
        set({
          mediaMode: 'song',
          videoInfo: null,
          videoLoading: false,
          videoError: null,
          videoExpanded: expand ?? false,
        });
        return;
      }

      const track = get().playback.currentTrack;
      const startMs = get().playback.positionMs ?? 0;
      set({
        mediaMode: 'video',
        videoExpanded: expand ?? true,
        videoError: null,
      });

      if (!track) {
        set({ videoInfo: null, videoLoading: false });
        return;
      }

      await resolveVideoForTrack(track, startMs);
    },

    setVideoExpanded: (open) => set({ videoExpanded: open }),

    clearError: () => set({ error: null }),
  };
});
