import {
  Smartphone,
  Loader2,
  MoreHorizontal,
  Pause,
  Play,
  Repeat,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { type CSSProperties, useEffect, useState } from 'react';
import './signal.css';
import { RemoteArt } from './RemoteArt';
import { RemoteLyrics } from './RemoteLyrics';
import { RemoteTrackActions } from './RemoteTrackActions';
import { Waveform } from '../shared/Waveform';
import { ActionSheet, sheetAction } from '../shared/ActionSheet';
import { useLivePositionMs } from './useRemoteLive';
import { pulse } from '../../utils/pulse';
import { applySeekDelta, formatRemainingMs } from '../shared/uiMath';
import { ArtGestures } from '../shared/ArtGestures';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { useRemoteControlStore } from '../../stores/useRemoteControlStore';
import type { RepeatMode } from '../../types';
import { useCoverColors } from '../tape/coverColors';
import { formatDurationMs } from '../shared/format';

const NEXT_REPEAT: Record<RepeatMode, RepeatMode> = { off: 'all', all: 'one', one: 'off' };

/** Artwork URL of the desktop's current track, to take its colours from. */
function useArtUrl(trackId: string | undefined): string | undefined {
  const fetchArt = useRemoteControlStore((s) => s.fetchArt);
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    setUrl(undefined);
    if (!trackId) return;
    let cancelled = false;
    void fetchArt('current', { id: trackId }).then((u) => {
      if (!cancelled) setUrl(u ?? undefined);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchArt, trackId]);
  return url;
}

/** Now Playing view that mirrors and controls the paired desktop player. */
export function RemoteNowPlaying() {
  const snapshot = useRemoteControlStore((s) => s.snapshot);
  const status = useRemoteControlStore((s) => s.status);
  const serverName = useRemoteControlStore((s) => s.serverName);
  const toggle = useRemoteControlStore((s) => s.toggle);
  const next = useRemoteControlStore((s) => s.next);
  const prev = useRemoteControlStore((s) => s.prev);
  const seek = useRemoteControlStore((s) => s.seek);
  const setVolume = useRemoteControlStore((s) => s.setVolume);
  const setRepeat = useRemoteControlStore((s) => s.setRepeat);
  const toggleShuffle = useRemoteControlStore((s) => s.toggleShuffle);
  const getLyrics = useRemoteControlStore((s) => s.getLyrics);
  const setMode = useRemoteControlStore((s) => s.setMode);
  const disconnect = useRemoteControlStore((s) => s.disconnect);
  const setActiveTab = useNavigationStore((s) => s.setActiveTab);
  const [showLyrics, setShowLyrics] = useState(false);
  const [showVolume, setShowVolume] = useState(false);
  const [menu, setMenu] = useState(false);
  const [scrub, setScrub] = useState<number | null>(null);

  const livePosition = useLivePositionMs(snapshot);
  const track = snapshot?.playback.currentTrack;
  const colors = useCoverColors(useArtUrl(track?.id), track?.id ?? '');

  if (!snapshot) {
    return (
      <div className="flex flex-col items-center gap-3 p-10 text-sm text-ink-2">
        <Loader2 className="h-5 w-5 animate-spin text-acc" strokeWidth={1.5} />
        Waiting for the desktop...
      </div>
    );
  }

  const { playback } = snapshot;
  const durationMs = playback.durationMs || track?.durationMs || 0;
  const positionMs = Math.min(durationMs || Infinity, scrub ?? livePosition);
  const volumePct = Math.round(playback.volume * 100);
  const playing = playback.status === 'playing';
  const loading = playback.status === 'loading';
  const live = status === 'connected';
  const repeatOn = playback.repeatMode !== 'off';

  const side = 'np-btn press';
  const flood = { '--g': colors.ground, '--i': colors.ink } as CSSProperties;

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-md flex-col">
      <div className="flex shrink-0 items-center gap-2 py-1 pl-4 pr-2">
        <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${live ? 'bg-ok' : 'bg-warn'}`} />
        <span className="min-w-0 flex-1 truncate text-sm">
          <b className="font-bold text-ink">{serverName ?? 'Your computer'}</b>
          <span className={live ? 'sr-only' : 'text-ink-2'}>
            {', '}
            {live ? 'connected' : status === 'reconnecting' || status === 'connecting' ? 'reconnecting' : 'offline'}
          </span>
        </span>
        <button
          type="button"
          aria-label="Play on this phone instead"
          onClick={() => setMode('phone')}
          className="v-btn press min-h-11 shrink-0 !text-sm"
        >
          <Smartphone className="h-4 w-4" strokeWidth={1.8} />
          This phone
        </button>
        <button
          type="button"
          aria-label="More"
          onClick={() => {
            pulse('sheet');
            setMenu(true);
          }}
          className="np-btn press"
        >
          <MoreHorizontal className="h-6 w-6" strokeWidth={2} />
        </button>
      </div>

      {showLyrics ? (
        <div className="words np-words min-h-24 flex-1 overflow-y-auto overscroll-contain px-4 py-4" style={flood}>
          <RemoteLyrics trackId={track?.id} positionMs={positionMs} load={getLyrics} />
        </div>
      ) : (
        <div className="flood flex min-h-24 flex-1 flex-col p-4" style={flood}>
          <ArtGestures
            onPrev={() => void prev()}
            onNext={() => void next()}
            canSeek={durationMs > 0}
            onSeekBy={(delta) => void seek(applySeekDelta(livePosition, delta, durationMs))}
          >
            <RemoteArt
              kind="current"
              id={track?.id}
              alt={track?.title ?? ''}
              className="h-full w-full rounded bg-soft"
              iconClassName="h-12 w-12"
            />
          </ArtGestures>
        </div>
      )}

      <div className="np-controls">
        <h3 className="truncate text-[22px] font-bold leading-tight text-ink">
          {track ? track.title : 'Nothing playing'}
        </h3>
        <p className="truncate text-sm leading-snug text-ink-2">
          {track ? [track.artists.join(', '), track.album].filter(Boolean).join(', ') : '\u00a0'}
        </p>
        {playback.error && <p className="text-xs text-bad">{playback.error}</p>}

        <Waveform
          trackId={track?.id}
          positionMs={positionMs}
          durationMs={durationMs}
          disabled={!track || durationMs === 0}
          onScrub={setScrub}
          onSeek={(ms) => void seek(ms)}
          heightClass="h-11"
        />
        <div className="flex items-center justify-between text-xs tabular-nums text-ink-3">
          <span className="text-ink-2">{formatDurationMs(positionMs)}</span>
          <span>{formatRemainingMs(positionMs, durationMs)}</span>
        </div>

        <div className="np-transport flex items-center justify-between">
          <button
            type="button"
            aria-label="Shuffle"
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
            aria-label="Previous"
            onClick={() => {
              pulse('skip');
              void prev();
            }}
            className={side}
          >
            <SkipBack className="h-6 w-6" strokeWidth={2} fill="currentColor" />
          </button>
          <button
            type="button"
            aria-label={playing ? 'Pause' : 'Play'}
            onClick={() => {
              pulse('play');
              void toggle();
            }}
            className="np-play press h-16 w-16"
          >
            {loading ? (
              <Loader2 className="h-7 w-7 animate-spin" strokeWidth={2} />
            ) : playing ? (
              <Pause className="h-7 w-7" strokeWidth={1.6} fill="currentColor" />
            ) : (
              <Play className="h-7 w-7" strokeWidth={1.6} fill="currentColor" />
            )}
          </button>
          <button
            type="button"
            aria-label="Next"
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
            aria-label={`Repeat ${playback.repeatMode}`}
            aria-pressed={repeatOn}
            onClick={() => {
              pulse('tap');
              void setRepeat(NEXT_REPEAT[playback.repeatMode]);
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

        <RemoteTrackActions
          lyricsOpen={showLyrics}
          onToggleLyrics={() => setShowLyrics((v) => !v)}
          volumeOpen={showVolume}
          onToggleVolume={() => setShowVolume((v) => !v)}
        />

        {showVolume && (
          <div className="rise flex h-11 shrink-0 items-center gap-2">
            <button
              type="button"
              aria-label={playback.volume === 0 ? 'Unmute' : 'Mute'}
              onClick={() => void setVolume(playback.volume === 0 ? 0.5 : 0)}
              className="np-btn press"
            >
              {playback.volume === 0 ? (
                <VolumeX className="h-5 w-5" strokeWidth={1.8} />
              ) : (
                <Volume2 className="h-5 w-5" strokeWidth={1.8} />
              )}
            </button>
            <input
              type="range"
              aria-label="Desktop volume"
              min={0}
              max={100}
              value={volumePct}
              onChange={(e) => void setVolume(Number(e.target.value) / 100)}
              style={{ '--fill': `${volumePct}%` } as CSSProperties}
              className="cueform-range np-range w-full"
            />
            <span className="w-8 text-right text-xs tabular-nums text-ink">{volumePct}</span>
          </div>
        )}
      </div>

      {menu && (
        <ActionSheet label="Remote options" onClose={() => setMenu(false)}>
          <button
            type="button"
            className={sheetAction}
            onClick={() => {
              setMenu(false);
              setActiveTab('settings');
            }}
          >
            Settings
          </button>
          <button
            type="button"
            className={sheetAction}
            onClick={() => {
              setMenu(false);
              setMode('phone');
            }}
          >
            Play on this phone instead
          </button>
          <button
            type="button"
            className={`${sheetAction} text-bad`}
            onClick={() => {
              setMenu(false);
              disconnect();
            }}
          >
            Disconnect
          </button>
        </ActionSheet>
      )}
    </div>
  );
}
