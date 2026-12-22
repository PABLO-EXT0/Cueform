import {
  Ban,
  ChevronRight,
  Disc,
  Download,
  Heart,
  ListEnd,
  ListPlus,
  ListStart,
  MicVocal,
  Play,
  ThumbsDown,
  Trash2,
  User,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useDownloadStore } from '../../stores/useDownloadStore';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useToastStore } from '../../stores/useToastStore';
import { mediaKey } from '../../stores/utils';
import { ActionSheet, ActionSheetHeader, ActionSheetItem } from './ActionSheet';
import { formatDurationMs } from './format';
import { LocalPlaylistPicker } from './LocalPlaylistPicker';
import { TrackArt } from './TrackArt';
import type { Track } from '../../types';

/** "Play now": the queue place the menu was opened on, so the second copy of a duplicate plays. */
export function playFromMenu(track: Track, queueIndex: number | null) {
  const player = usePlayerStore.getState();
  // The queue may have changed while the menu was open.
  const queued = queueIndex === null ? undefined : player.playback.queue[queueIndex];
  if (queued && mediaKey(queued.pluginId, queued.id) === mediaKey(track.pluginId, track.id)) {
    void player.playIndex(queueIndex!);
  } else {
    void player.play(track);
  }
}

/** Mobile bottom-sheet / desktop modal context menu for track actions. */
export function TrackContextMenu() {
  const contextTrack = useNavigationStore((s) => s.contextTrack);
  const contextQueueIndex = useNavigationStore((s) => s.contextQueueIndex);
  const closeContextMenu = useNavigationStore((s) => s.closeContextMenu);
  const openAlbum = useNavigationStore((s) => s.openAlbum);
  const setActiveTab = useNavigationStore((s) => s.setActiveTab);

  const isLiked = useLibraryStore((s) =>
    contextTrack
      ? Boolean(s.likedIds[mediaKey(contextTrack.pluginId, contextTrack.id)])
      : false,
  );
  const toggleLike = useLibraryStore((s) => s.toggleLike);

  const downloadItem = useDownloadStore((s) =>
    contextTrack
      ? s.downloadsByKey[mediaKey(contextTrack.pluginId, contextTrack.id)]
      : undefined,
  );
  const downloadTrack = useDownloadStore((s) => s.downloadTrack);
  const cancelDownload = useDownloadStore((s) => s.cancelDownload);
  const deleteDownload = useDownloadStore((s) => s.deleteDownload);

  const dislikedTracks = useSettingsStore((s) => s.dislikedTracks);
  const toggleDislikeTrack = useSettingsStore((s) => s.toggleDislikeTrack);
  const blockArtist = useSettingsStore((s) => s.blockArtist);
  const showToast = useToastStore((s) => s.showToast);

  const [playlistMenuOpen, setPlaylistMenuOpen] = useState(false);

  useEffect(() => {
    setPlaylistMenuOpen(false);
  }, [contextTrack]);

  useEffect(() => {
    if (!contextTrack) {
      return;
    }

    const handleBack = (event: Event) => {
      if (event.defaultPrevented) {
        return;
      }
      event.preventDefault();
      if (playlistMenuOpen) {
        setPlaylistMenuOpen(false);
      } else {
        closeContextMenu();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeContextMenu();
      }
    };

    window.addEventListener('cueform:back', handleBack);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('cueform:back', handleBack);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [contextTrack, playlistMenuOpen, closeContextMenu]);

  if (!contextTrack) {
    return null;
  }

  const track = contextTrack;
  const player = usePlayerStore.getState();
  const isDownloading =
    downloadItem?.status === 'queued' || downloadItem?.status === 'downloading';
  const isDownloaded = downloadItem?.status === 'completed';
  const isDisliked = dislikedTracks.includes(mediaKey(track.pluginId, track.id));
  const primaryArtist = track.artists[0]?.trim() || '';

  const handleDownloadAction = () => {
    if (isDownloaded) {
      void deleteDownload(track.pluginId, track.id);
    } else if (isDownloading) {
      void cancelDownload(track.pluginId, track.id);
    } else {
      void downloadTrack(track);
    }
    closeContextMenu();
  };

  const handleGoToArtist = () => {
    const artistName = track.artists[0]?.trim();
    if (!artistName) {
      return;
    }
    try {
      sessionStorage.setItem(
        'cueform:pendingSearch',
        JSON.stringify({ query: artistName, searchType: 'all' }),
      );
    } catch {
      // Ignore storage failures in restricted contexts.
    }
    setActiveTab('search');
    window.dispatchEvent(
      new CustomEvent('cueform:search', {
        detail: { query: artistName, searchType: 'all' },
      }),
    );
    closeContextMenu();
  };

  if (playlistMenuOpen) {
    return <LocalPlaylistPicker track={track} onClose={() => setPlaylistMenuOpen(false)} />;
  }

  const icon = 'h-5 w-5 text-ink-2';

  return (
    <ActionSheet label={`Track options for ${track.title}`} onClose={closeContextMenu}>
      <ActionSheetHeader
        title={track.title}
        subtitle={`${track.artists.join(', ')}, ${formatDurationMs(track.durationMs)}`}
        art={<TrackArt src={track.artworkUrl} alt={track.title} className="h-12 w-12 shrink-0 rounded-md" />}
      />
      <div className="pt-2">
        <ActionSheetItem
          tone="primary"
          icon={<Play className="h-5 w-5" strokeWidth={1.6} fill="currentColor" />}
          label="Play now"
          onClick={() => {
            playFromMenu(track, contextQueueIndex);
            closeContextMenu();
          }}
        />
        <ActionSheetItem
          icon={<ListStart className={icon} strokeWidth={1.6} />}
          label="Play next"
          onClick={() => {
            void player.playNext(track);
            closeContextMenu();
          }}
        />
        <ActionSheetItem
          icon={<ListEnd className={icon} strokeWidth={1.6} />}
          label="Add to queue"
          onClick={() => {
            void player.enqueue(track);
            closeContextMenu();
          }}
        />
        <ActionSheetItem
          icon={<Heart className={`h-5 w-5 ${isLiked ? 'fill-acc text-acc' : 'text-ink-2'}`} strokeWidth={1.6} />}
          label={isLiked ? 'Unlike track' : 'Like track'}
          onClick={() => {
            void toggleLike(track);
            closeContextMenu();
          }}
        />
        <ActionSheetItem
          icon={<ListPlus className={icon} strokeWidth={1.6} />}
          label="Add to playlist"
          trailing={<ChevronRight className="h-4 w-4 text-ink-3" strokeWidth={1.6} />}
          onClick={() => setPlaylistMenuOpen(true)}
        />
        <ActionSheetItem
          icon={
            isDownloaded ? (
              <Trash2 className="h-5 w-5 text-bad" strokeWidth={1.6} />
            ) : (
              <Download className={icon} strokeWidth={1.6} />
            )
          }
          label={isDownloaded ? 'Delete download' : isDownloading ? 'Cancel download' : 'Download track'}
          onClick={handleDownloadAction}
        />
        {track.albumId && (
          <ActionSheetItem
            icon={<Disc className={icon} strokeWidth={1.6} />}
            label="Go to album"
            onClick={() => {
              openAlbum(track.pluginId, track.albumId!);
              closeContextMenu();
            }}
          />
        )}
        {track.artists[0] && (
          <ActionSheetItem
            icon={<User className={icon} strokeWidth={1.6} />}
            label={`Go to artist (${track.artists[0]})`}
            onClick={handleGoToArtist}
          />
        )}
        <ActionSheetItem
          icon={<MicVocal className={icon} strokeWidth={1.6} />}
          label="View lyrics"
          onClick={() => {
            void player.fetchLyrics(track);
            closeContextMenu();
          }}
        />
        <ActionSheetItem
          icon={<ThumbsDown className={`h-5 w-5 ${isDisliked ? 'text-warn' : 'text-ink-2'}`} strokeWidth={1.6} />}
          label={isDisliked ? 'Remove dislike' : 'Dislike track'}
          onClick={() => {
            void toggleDislikeTrack(track).then((disliked) => {
              showToast(disliked ? `Disliked "${track.title}" (hidden from feeds)` : `Removed dislike for "${track.title}"`);
            });
            closeContextMenu();
          }}
        />
        {primaryArtist && (
          <ActionSheetItem
            tone="danger"
            icon={<Ban className="h-5 w-5" strokeWidth={1.6} />}
            label={`Block artist (${primaryArtist})`}
            onClick={() => {
              void blockArtist(primaryArtist);
              showToast(`Blocked ${primaryArtist}`);
              closeContextMenu();
            }}
          />
        )}
      </div>
    </ActionSheet>
  );
}
