import {
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Heart,
  Loader2,
  MoreHorizontal,
  Music2,
  Play,
  Trash2,
  Volume2,
} from 'lucide-react';
import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useDownloadStore } from '../../stores/useDownloadStore';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useSelectionStore } from '../../stores/useSelectionStore';
import { mediaKey } from '../../stores/utils';
import type { Track } from '../../types';
import { triggerHaptic } from '../../utils/haptics';
import { formatDurationMs } from './format';
import { Art } from './Art';
import { tapeSource } from '../tape/tapeDrag';
import './tracks.css';

export interface TrackRowProps {
  track: Track;
  queue?: Track[];
  index?: number;
  showArtwork?: boolean;
  subtitle?: string;
  compact?: boolean;
  bitrateLabel?: string;
  onRemove?: () => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  disableMoveUp?: boolean;
  disableMoveDown?: boolean;
}

const LONG_PRESS_MS = 500;
const ENTRANCE_CAP = 12;
/** Track ids whose entrance animation already played, so virtualized remounts do not replay it. */
const entranceSeen = new Set<string>();

function formatTrackRowQuality(mimeType?: string, bitrate?: number): string | undefined {
  const mime = (mimeType ?? '').toLowerCase();
  if (mime.includes('flac')) {
    return bitrate && bitrate > 500 ? `FLAC ${bitrate} kbps` : 'FLAC';
  }
  if (mime.includes('alac')) {
    return bitrate && bitrate > 500 ? `ALAC ${bitrate} kbps` : 'ALAC';
  }
  return bitrate ? `${bitrate} kbps` : undefined;
}

/** Reusable track row with playback, bitrate tag, like toggle, download progress, and long-press menu. */
export const TrackRow = memo(function TrackRow({
  track,
  queue,
  index,
  showArtwork = true,
  subtitle,
  compact = false,
  bitrateLabel,
  onRemove,
  onMoveUp,
  onMoveDown,
  disableMoveUp = false,
  disableMoveDown = false,
}: TrackRowProps) {
  const isActive = usePlayerStore(
    (s) =>
      s.playback.currentTrack?.id === track.id &&
      s.playback.currentTrack?.pluginId === track.pluginId,
  );
  const activeStreamBitrate = usePlayerStore((s) =>
    s.playback.currentTrack?.id === track.id &&
    s.playback.currentTrack?.pluginId === track.pluginId
      ? s.playback.currentStream?.bitrate
      : undefined,
  );
  const activeStreamMime = usePlayerStore((s) =>
    s.playback.currentTrack?.id === track.id &&
    s.playback.currentTrack?.pluginId === track.pluginId
      ? s.playback.currentStream?.mimeType
      : undefined,
  );

  const isLiked = useLibraryStore((s) =>
    Boolean(s.likedIds[mediaKey(track.pluginId, track.id)]),
  );
  const toggleLike = useLibraryStore((s) => s.toggleLike);

  const downloadItem = useDownloadStore(
    (s) => s.downloadsByKey[mediaKey(track.pluginId, track.id)],
  );
  const downloadTrack = useDownloadStore((s) => s.downloadTrack);
  const cancelDownload = useDownloadStore((s) => s.cancelDownload);

  const selectionMode = useSelectionStore((s) => s.selectionMode);
  const isSelected = useSelectionStore((s) =>
    Boolean(s.selectedByKey[mediaKey(track.pluginId, track.id)]),
  );
  const toggleTrackSelection = useSelectionStore((s) => s.toggleTrack);

  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTriggeredRef = useRef(false);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  useEffect(() => clearLongPress, []);

  const handleTouchStart = () => {
    if (selectionMode) {
      return;
    }
    clearLongPress();
    longPressTriggeredRef.current = false;
    longPressTimerRef.current = setTimeout(() => {
      longPressTriggeredRef.current = true;
      triggerHaptic('medium');
      useNavigationStore.getState().openContextMenu(track);
    }, LONG_PRESS_MS);
  };

  const handleRowPlay = () => {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }
    if (selectionMode) {
      toggleTrackSelection(track);
      return;
    }
    void usePlayerStore.getState().play(track, queue);
  };

  const secondaryLine = subtitle ?? track.artists.join(', ');
  // Rows with edit buttons are too crowded for one line when narrow, so the buttons move below.
  const editable = Boolean(onMoveUp || onMoveDown || onRemove);
  const artSize = `max(32px, calc(var(--row-h) - ${compact ? 20 : 16}px))`;

  const isDownloading =
    downloadItem?.status === 'queued' || downloadItem?.status === 'downloading';
  const isCompleted = downloadItem?.status === 'completed';
  const downloadPercent =
    downloadItem && downloadItem.bytesTotal > 0
      ? Math.min(
          100,
          Math.round((downloadItem.bytesDownloaded / downloadItem.bytesTotal) * 100),
        )
      : null;

  const effectiveBitrateTag =
    bitrateLabel ??
    formatTrackRowQuality(activeStreamMime, activeStreamBitrate) ??
    (isCompleted
      ? formatTrackRowQuality(downloadItem?.mimeType, downloadItem?.bitrate)
      : undefined);

  const handleDownloadClick = () => {
    if (isDownloading) {
      void cancelDownload(track.pluginId, track.id);
      return;
    }
    if (!isCompleted) {
      void downloadTrack(track);
    }
  };

  const [animateEntrance] = useState(() => {
    if (index === undefined || index >= ENTRANCE_CAP || entranceSeen.has(track.id)) return false;
    entranceSeen.add(track.id);
    return true;
  });

  return (
    <div
      ref={tapeSource({ label: track.title, load: () => [track] })}
      onTouchStart={handleTouchStart}
      onTouchMove={clearLongPress}
      onTouchEnd={clearLongPress}
      onTouchCancel={clearLongPress}
      style={{ '--i': Math.min(index ?? 0, 12) } as CSSProperties}
      className={`tr-row tk-row @container ${animateEntrance ? 'tr-row-enter' : ''} group flex items-center gap-1 px-1 ${
        editable ? 'flex-wrap' : ''
      } ${selectionMode && isSelected ? 'tk-selected' : ''} ${isActive ? 'tr-row-active' : ''}`}
    >
      <button
        type="button"
        aria-pressed={selectionMode ? isSelected : undefined}
        onClick={handleRowPlay}
        style={{ columnGap: 'var(--row-gap)' }}
        className="flex min-h-[44px] min-w-0 flex-1 items-center self-stretch text-left"
      >
        {selectionMode && (
          <span
            aria-hidden="true"
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] border ${
              isSelected ? 'border-acc bg-acc text-on-acc' : 'border-ink-3 text-transparent'
            }`}
          >
            <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
          </span>
        )}
        {index !== undefined && (
          <span className="flex w-6 shrink-0 items-center justify-center text-xs tabular-nums text-ink-3">
            {isActive ? <Volume2 className="h-4 w-4 text-acc" strokeWidth={1.8} /> : index + 1}
          </span>
        )}

        {showArtwork && (
          <span
            style={{ width: artSize, height: artSize }}
            className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-[3px] bg-soft-2"
          >
            {track.artworkUrl ? (
              <Art src={track.artworkUrl} alt={track.title} loading="lazy" className="h-full w-full object-cover" />
            ) : (
              <Music2 className="h-4 w-4 text-ink-3" strokeWidth={1.5} />
            )}
            {isActive && index === undefined ? (
              <span className="absolute inset-0 flex items-center justify-center bg-black/60 text-white">
                <Volume2 className="h-4 w-4" strokeWidth={1.8} />
              </span>
            ) : (
              !selectionMode && (
                <span
                  aria-hidden="true"
                  className="absolute inset-0 hidden items-center justify-center bg-black/60 text-white md:group-hover:flex"
                >
                  <Play className="h-4 w-4 fill-current" strokeWidth={1.5} />
                </span>
              )
            )}
          </span>
        )}

        <span className="block min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className={`truncate text-base font-semibold leading-tight ${isActive ? 'text-acc' : 'text-ink'}`}>
              {track.title}
            </span>
            {track.explicit && (
              <span className="shrink-0 rounded-[3px] bg-soft-2 px-1 text-xs font-semibold leading-tight text-ink-2">E</span>
            )}
          </span>
          <span className="block truncate text-sm leading-tight text-ink-2">{secondaryLine || 'Unknown artist'}</span>
        </span>

        {effectiveBitrateTag && (
          <span className="hidden shrink-0 pr-2 text-xs tabular-nums text-ink-3 @lg:inline">{effectiveBitrateTag}</span>
        )}

        {track.album && !subtitle && (
          <span className="hidden w-[34%] shrink-0 truncate pr-3 text-sm text-ink-2 @2xl:block">{track.album}</span>
        )}
      </button>

      <div className={`flex shrink-0 items-center ${editable ? 'basis-full justify-end @xl:basis-auto' : ''}`}>
        <button
          type="button"
          aria-label={
            isDownloading
              ? `Cancel download ${track.title}`
              : isCompleted
                ? `${track.title} downloaded`
                : `Download ${track.title}`
          }
          title={isDownloading ? 'Cancel download' : isCompleted ? 'Downloaded offline' : 'Download track'}
          onClick={handleDownloadClick}
          className={`tk-icon gap-1 ${isCompleted || isDownloading ? 'text-acc' : ''} ${isDownloading ? 'px-1' : ''}`}
        >
          {isDownloading ? (
            <>
              <Loader2 className="h-[18px] w-[18px] animate-spin" strokeWidth={1.7} />
              {downloadPercent !== null && <span className="text-xs tabular-nums">{downloadPercent}%</span>}
            </>
          ) : isCompleted ? (
            <Check className="h-[18px] w-[18px]" strokeWidth={2} />
          ) : (
            <Download className="h-[18px] w-[18px]" strokeWidth={1.7} />
          )}
        </button>

        <button
          type="button"
          aria-label={isLiked ? `Unlike ${track.title}` : `Like ${track.title}`}
          aria-pressed={isLiked}
          onClick={() => void toggleLike(track)}
          className={`tk-icon ${isLiked ? 'text-acc' : ''}`}
        >
          <Heart className={`h-[18px] w-[18px] ${isLiked ? 'fill-current' : ''}`} strokeWidth={1.7} />
        </button>

        {onMoveUp && (
          <button type="button" aria-label={`Move ${track.title} up`} disabled={disableMoveUp} onClick={onMoveUp} className="tk-icon">
            <ChevronUp className="h-[18px] w-[18px]" strokeWidth={1.7} />
          </button>
        )}

        {onMoveDown && (
          <button type="button" aria-label={`Move ${track.title} down`} disabled={disableMoveDown} onClick={onMoveDown} className="tk-icon">
            <ChevronDown className="h-[18px] w-[18px]" strokeWidth={1.7} />
          </button>
        )}

        {onRemove && (
          <button type="button" aria-label={`Remove ${track.title}`} onClick={onRemove} className="tk-icon hover:!text-bad">
            <Trash2 className="h-[18px] w-[18px]" strokeWidth={1.7} />
          </button>
        )}

        <button
          type="button"
          aria-label={`More actions for ${track.title}`}
          onClick={() => useNavigationStore.getState().openContextMenu(track)}
          className="tk-icon"
        >
          <MoreHorizontal className="h-[18px] w-[18px]" strokeWidth={1.7} />
        </button>

        <span className="hidden w-12 text-right text-sm tabular-nums text-ink-2 @md:inline">
          {formatDurationMs(track.durationMs)}
        </span>
      </div>
    </div>
  );
});
