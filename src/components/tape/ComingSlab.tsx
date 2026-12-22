import { TrackArt } from '../shared/TrackArt';
import { mediaKey } from '../../stores/utils';
import { useCoverColors } from './coverColors';
import { playIndex, type ComingSong } from './useSongTape';
import type { useSlabDrag } from './useSlabDrag';
import './stack.css';

interface ComingSlabProps {
  song: ComingSong;
  /** From useSlabDrag; the slab passes its own queue index. */
  bind: ReturnType<typeof useSlabDrag>['bind'];
  held: boolean;
  className?: string;
  layout: 'row' | 'column';
}

/** One queued song: cover colours from its art, tap plays it, hold and drag reorders it. */
export function ComingSlab({ song, bind, held, className = '', layout }: ComingSlabProps) {
  const { track, label } = song;
  const colors = useCoverColors(track.artworkUrl, mediaKey(track.pluginId, track.id));
  return (
    <button
      type="button"
      {...bind(song.index)}
      data-queue-index={song.index}
      data-held={held || undefined}
      aria-label={`${track.title}, ${label}`}
      className={`coming-slab coming-slab--${layout} ${className}`.trim()}
      style={{ background: colors.ground, color: colors.ink }}
      onClick={() => playIndex(song.index)}
    >
      <TrackArt src={track.artworkUrl} className="coming-cover" iconClassName="h-4 w-4" />
      <span className="coming-title">{track.title}</span>
      <span className="coming-label">{label}</span>
    </button>
  );
}
