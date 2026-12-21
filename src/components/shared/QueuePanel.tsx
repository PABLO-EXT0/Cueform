import { Shuffle } from 'lucide-react';
import type { ReactNode } from 'react';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { clearPlayedLocal, restoreRemovedLocal, saveQueueAsLocalPlaylist } from '../../stores/localQueueActions';
import { QueueList } from './QueueList';
import { TrackArt } from './TrackArt';

/** Local queue: the shared queue list (swipe, drag reorder, Undo, save as playlist) bound to the player store. */
export function QueuePanel({ compact = false, headerActions }: { compact?: boolean; headerActions?: ReactNode }) {
  const queue = usePlayerStore((s) => s.playback.queue);
  const queueIndex = usePlayerStore((s) => s.playback.queueIndex);
  const currentTrack = usePlayerStore((s) => s.playback.currentTrack);
  const play = usePlayerStore((s) => s.play);
  const reorderQueue = usePlayerStore((s) => s.reorderQueue);
  const removeFromQueue = usePlayerStore((s) => s.removeFromQueue);
  const clearQueue = usePlayerStore((s) => s.clearQueue);

  const shuffle = usePlayerStore((s) => s.playback.shuffle);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);

  const activeIndex =
    queueIndex ??
    (currentTrack
      ? queue.findIndex((t) => t.id === currentTrack.id && t.pluginId === currentTrack.pluginId)
      : -1);

  return (
    <QueueList
      queue={queue}
      currentIndex={activeIndex >= 0 ? activeIndex : null}
      positionMs={0}
      compact={compact}
      headerActions={
        headerActions ??
        (compact ? undefined : (
          <button type="button" className="q-icon-btn" aria-label="Shuffle" aria-pressed={shuffle} onClick={() => void toggleShuffle()}>
            <Shuffle className="h-[18px] w-[18px]" strokeWidth={1.7} />
          </button>
        ))
      }
      emptyText="Queue is empty. Play or add tracks to build your up-next list."
      renderArt={(track, _kind, className) => <TrackArt src={track.artworkUrl} alt={track.title} className={className} />}
      onPlayIndex={(i) => void play(queue[i], queue)}
      onReorder={(from, to) => void reorderQueue(from, to)}
      onRemove={(i) => void removeFromQueue(i)}
      onRestore={(track, index) => void restoreRemovedLocal(track, index)}
      onClearPlayed={() => void clearPlayedLocal()}
      onClearQueue={() => void clearQueue()}
      onSave={saveQueueAsLocalPlaylist}
    />
  );
}
