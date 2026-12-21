import {
  Smartphone,
  Loader2,
  MoreVertical,
  Pause,
  Play,
  Repeat,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { RemoteArt } from './RemoteArt';
import { RemoteLyrics } from './RemoteLyrics';
import { RemoteTrackActions } from './RemoteTrackActions';
import { Waveform } from '../shared/Waveform';
import { ActionSheet, sheetAction } from '../shared/ActionSheet';
import { useLivePositionMs } from './useRemoteLive';
import { pulse } from '../../utils/pulse';
import { applySeekDelta, formatRemainingMs } from '../shared/uiMath';
import { AmbientGlow } from '../shared/AmbientGlow';
import { ArtGestures } from '../shared/ArtGestures';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { useRemoteControlStore } from '../../stores/useRemoteControlStore';
import type { RepeatMode } from '../../types';
import { extractArtworkColor } from '../../utils/extractArtworkColor';
import { formatDurationMs } from '../shared/format';

const NEXT_REPEAT: Record<RepeatMode, RepeatMode> = { off: 'all', all: 'one', one: 'off' };

/** Art-derived glow color (`"r, g, b"`) for the current track, or null until known. */
function useAmbientRgb(trackId: string | undefined): string | null {
  const fetchArt = useRemoteControlStore((s) => s.fetchArt);
  const [rgb, setRgb] = useState<string | null>(null);
  useEffect(() => {
    if (!trackId) {
      setRgb(null);
      return;
    }
    let cancelled = false;
    void fetchArt('current', { id: trackId })
      .then((url) => extractArtworkColor(url ?? undefined, trackId))
      .then((c) => {
        if (!cancelled) setRgb(c);
      });
    return () => {
      cancelled = true;
    };
  }, [fetchArt, trackId]);
  return rgb;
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
  const ambient = useAmbientRgb(track?.id);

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

  const side =
    'press relative flex h-11 w-11 items-center justify-center rounded-md active:bg-soft';

  return (
    <div
      className="relative isolate mx-auto flex h-full min-h-0 w-full max-w-md flex-col gap-2 px-5 pb-2 pt-1"
      style={ambient ? ({ '--art-ambient-rgb': ambient } as React.CSSProperties) : undefined}
    >
      <AmbientGlow />

      <div className="flex shrink-0 items-center justify-between">
        <span aria-hidden="true" className="h-11 w-11 shrink-0" />
        <div className="flex h-[34px] min-w-0 items-center gap-2 rounded-md border border-ink/[0.14] bg-soft px-3.5 text-[12.5px] text-ink-2">
          <span
            aria-hidden="true"
            className={`h-[7px] w-[7px] shrink-0 rounded-full ${live ? 'bg-ok' : 'bg-warn'}`}
          />
          <span className="min-w-0 truncate">
            <b className="font-semibold text-ink">{serverName ?? 'Your computer'}</b>
            <span className={live ? 'sr-only' : ''}>
              {' · '}
              {live ? 'connected' : status === 'reconnecting' || status === 'connecting' ? 'reconnecting' : 'offline'}
            </span>
          </span>
          <button
            type="button"
            aria-label="Play on this phone instead"
            onClick={() => setMode('phone')}
            className="press -mr-2 flex h-[26px] shrink-0 items-center gap-1 rounded-md bg-acc/[0.14] px-2.5 text-[12px] font-semibold text-acc active:bg-acc/[0.24]"
          >
            <Smartphone className="h-3.5 w-3.5" strokeWidth={1.6} />
            This phone
          </button>
        </div>
        <button
          type="button"
          aria-label="More"
          onClick={() => {
            pulse('sheet');
            setMenu(true);
          }}
          className="press -m-0.5 flex h-11 w-11 items-center justify-center rounded-md text-ink-2 active:bg-soft"
        >
          <MoreVertical className="h-5 w-5" strokeWidth={1.6} />
        </button>
      </div>

      {showLyrics ? (
        <div className="min-h-24 flex-1 overflow-y-auto overscroll-contain">
          <RemoteLyrics trackId={track?.id} positionMs={positionMs} load={getLyrics} />
        </div>
      ) : (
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
            className="h-full w-full rounded-md bg-soft"
            iconClassName="h-12 w-12"
          />
        </ArtGestures>
      )}

      <div className="relative min-w-0 shrink-0 px-1">
        <h3 className="truncate text-xl font-bold leading-tight tracking-tight text-ink">
          {track ? track.title : 'Nothing playing'}
        </h3>
        <p className="truncate text-sm leading-tight text-ink-2">
          {track ? [track.artists.join(', '), track.album].filter(Boolean).join(' · ') : ' '}
        </p>
        {playback.error && <p className="text-xs text-bad">{playback.error}</p>}
      </div>

      <div className="shrink-0 px-1">
        <Waveform
          trackId={track?.id}
          positionMs={positionMs}
          durationMs={durationMs}
          disabled={!track || durationMs === 0}
          onScrub={setScrub}
          onSeek={(ms) => void seek(ms)}
        />
        <div className="flex items-center justify-between text-[12px] tabular-nums text-ink-3">
          <span className="text-ink-2">{formatDurationMs(positionMs)}</span>
          <span>{formatRemainingMs(positionMs, durationMs)}</span>
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-between px-1">
        <button
          type="button"
          aria-label="Shuffle"
          aria-pressed={playback.shuffle}
          onClick={() => {
            pulse('tap');
            void toggleShuffle();
          }}
          className={`${side} ${playback.shuffle ? 'text-acc' : 'text-ink-2'}`}
        >
          <Shuffle className="h-5 w-5" strokeWidth={1.6} />
        </button>
        <button
          type="button"
          aria-label="Previous"
          onClick={() => {
            pulse('skip');
            void prev();
          }}
          className={`${side} text-ink`}
        >
          <SkipBack className="h-6 w-6" strokeWidth={1.6} fill="currentColor" />
        </button>
        <button
          type="button"
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={() => {
            pulse('play');
            void toggle();
          }}
          className="press flex h-16 w-16 items-center justify-center rounded-md bg-gradient-to-br from-acc to-acc text-on-acc [@media(min-height:720px)]:h-[72px] [@media(min-height:720px)]:w-[72px]"
        >
          {loading ? (
            <Loader2 className="h-7 w-7 animate-spin" strokeWidth={1.6} />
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
          className={`${side} text-ink`}
        >
          <SkipForward className="h-6 w-6" strokeWidth={1.6} fill="currentColor" />
        </button>
        <button
          type="button"
          aria-label={`Repeat ${playback.repeatMode}`}
          aria-pressed={repeatOn}
          onClick={() => {
            pulse('tap');
            void setRepeat(NEXT_REPEAT[playback.repeatMode]);
          }}
          className={`${side} ${repeatOn ? 'text-acc' : 'text-ink-2'}`}
        >
          <Repeat className="h-5 w-5" strokeWidth={1.6} />
          {playback.repeatMode === 'one' && (
            <span
              data-testid="repeat-one-badge"
              className="absolute right-0.5 top-0.5 flex h-[15px] w-[15px] items-center justify-center rounded-full bg-acc text-[12px] font-extrabold text-on-acc"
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
        <div className="rise flex h-11 shrink-0 items-center gap-3 rounded-md border border-ink/[0.14] bg-soft px-4">
          <button
            type="button"
            aria-label={playback.volume === 0 ? 'Unmute' : 'Mute'}
            onClick={() => void setVolume(playback.volume === 0 ? 0.5 : 0)}
            className="text-ink-2"
          >
            {playback.volume === 0 ? (
              <VolumeX className="h-4 w-4" strokeWidth={1.6} />
            ) : (
              <Volume2 className="h-4 w-4" strokeWidth={1.6} />
            )}
          </button>
          <input
            type="range"
            aria-label="Desktop volume"
            min={0}
            max={100}
            value={volumePct}
            onChange={(e) => void setVolume(Number(e.target.value) / 100)}
            style={{
              background: `linear-gradient(to right, var(--acc) ${volumePct}%, var(--line) ${volumePct}%)`,
            }}
            className="cueform-range h-[3px] w-full rounded-full"
          />
          <span className="w-7 text-right text-xs tabular-nums text-ink">{volumePct}</span>
        </div>
      )}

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
