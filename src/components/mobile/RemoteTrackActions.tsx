import { Heart, ListPlus, Mic2, Moon, Volume2, X } from 'lucide-react';
import { useState } from 'react';
import { useRemoteControlStore } from '../../stores/useRemoteControlStore';
import { pulse } from '../../utils/pulse';
import { formatSleepTimer } from './remoteUi';
import { RemotePlaylistPicker } from './RemotePlaylistPicker';
import { ActionSheet } from '../shared/ActionSheet';

export const SLEEP_PRESETS = [15, 30, 45, 60, 90] as const;

interface RemoteTrackActionsProps {
  lyricsOpen?: boolean;
  onToggleLyrics?: () => void;
  volumeOpen?: boolean;
  onToggleVolume?: () => void;
}

/** Actions row under the transport: like, add to playlist, sleep timer, lyrics, volume. */
export function RemoteTrackActions({
  lyricsOpen = false,
  onToggleLyrics,
  volumeOpen = false,
  onToggleVolume,
}: RemoteTrackActionsProps) {
  const snapshot = useRemoteControlStore((s) => s.snapshot);
  const setLike = useRemoteControlStore((s) => s.setLike);
  const setSleepTimer = useRemoteControlStore((s) => s.setSleepTimer);
  const cancelSleepTimer = useRemoteControlStore((s) => s.cancelSleepTimer);
  const [panel, setPanel] = useState<'none' | 'playlist' | 'sleep'>('none');

  const hasTrack = !!snapshot?.playback.currentTrack;
  const liked = snapshot?.liked === true;
  const sleepLabel = formatSleepTimer(snapshot?.sleepTimer);
  const close = () => setPanel('none');

  return (
    <div className="shrink-0">
      <div className="np-actions !grid-cols-5">
        <button
          type="button"
          aria-label={liked ? 'Unlike' : 'Like'}
          aria-pressed={liked}
          disabled={!hasTrack}
          onClick={() => {
            pulse('tap');
            void setLike(!liked);
          }}
          className="press disabled:opacity-40"
        >
          <Heart className="h-5 w-5" strokeWidth={1.6} fill={liked ? 'currentColor' : 'none'} />
          <span>Like</span>
        </button>
        <button
          type="button"
          aria-label="Add to playlist"
          disabled={!hasTrack}
          onClick={() => {
            pulse('sheet');
            setPanel('playlist');
          }}
          className="press disabled:opacity-40"
        >
          <ListPlus className="h-5 w-5" strokeWidth={1.8} />
          <span>Playlist</span>
        </button>
        <button
          type="button"
          aria-label="Sleep timer"
          aria-pressed={!!sleepLabel}
          onClick={() => {
            pulse('sheet');
            setPanel('sleep');
          }}
          className="press"
        >
          <Moon className="h-5 w-5" strokeWidth={1.6} />
          <span className="max-w-full truncate tabular-nums">{sleepLabel || 'Sleep'}</span>
        </button>
        <button
          type="button"
          aria-label="Lyrics"
          aria-pressed={lyricsOpen}
          onClick={onToggleLyrics}
          className="press"
        >
          <Mic2 className="h-5 w-5" strokeWidth={1.8} />
          <span>Lyrics</span>
        </button>
        <button
          type="button"
          aria-label="Volume"
          aria-pressed={volumeOpen}
          onClick={onToggleVolume}
          className="press"
        >
          <Volume2 className="h-5 w-5" strokeWidth={1.8} />
          <span>Volume</span>
        </button>
      </div>

      {panel === 'playlist' && <RemotePlaylistPicker onClose={close} />}

      {panel === 'sleep' && (
        <ActionSheet label="Sleep timer" onClose={close}>
          <h3 className="px-2 pb-2 text-base font-semibold text-ink">Sleep timer</h3>
          <div className="flex flex-wrap gap-2 px-1 pb-2">
            {SLEEP_PRESETS.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  void setSleepTimer(m);
                  close();
                }}
                className="press min-h-11 rounded-md bg-soft px-4 text-sm font-semibold text-ink active:bg-soft-2"
              >
                {m} min
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                void setSleepTimer('endOfTrack');
                close();
              }}
              className="press min-h-11 rounded-md bg-soft px-4 text-sm font-semibold text-ink active:bg-soft-2"
            >
              End of track
            </button>
            {sleepLabel && (
              <button
                type="button"
                onClick={() => {
                  void cancelSleepTimer();
                  close();
                }}
                className="press flex min-h-11 items-center gap-1 rounded-md px-4 text-sm text-bad active:bg-soft-2"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
                Cancel timer
              </button>
            )}
          </div>
        </ActionSheet>
      )}
    </div>
  );
}
