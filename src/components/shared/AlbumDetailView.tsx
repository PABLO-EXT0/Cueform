import { useQuery } from '@tanstack/react-query';
import { Disc, Download, Heart } from 'lucide-react';
import { useEffect } from 'react';
import { getAlbum, isTauriRuntime } from '../../services/tauri';
import { useDownloadStore } from '../../stores/useDownloadStore';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import type { Album } from '../../types';
import { formatSpan } from '../tape/tapeMath';
import { CollectionActions, CollectionHeader } from './Collection';
import { TrackRow } from './TrackRow';
import { SkeletonRow } from './Skeleton';

export interface AlbumDetailViewProps {
  pluginId: string;
  albumId: string;
  initialAlbum?: Album;
  onBack: () => void;
}

/** Album detail drill-down displaying metadata, save/download actions, and full tracklist. */
export function AlbumDetailView({
  pluginId,
  albumId,
  initialAlbum,
  onBack,
}: AlbumDetailViewProps) {
  const toggleSaveAlbum = useLibraryStore((s) => s.toggleSaveAlbum);
  const isSaved = useLibraryStore((s) =>
    s.savedAlbums.some((a) => a.pluginId === pluginId && a.id === albumId),
  );
  const downloadPlaylist = useDownloadStore((s) => s.downloadPlaylist);
  const downloadQuality = useSettingsStore((s) => s.downloadQuality);

  useEffect(() => {
    const handleBack = (event: Event) => {
      if (event.defaultPrevented) {
        return;
      }
      event.preventDefault();
      onBack();
    };
    window.addEventListener('cueform:back', handleBack);
    return () => window.removeEventListener('cueform:back', handleBack);
  }, [onBack]);

  const albumQuery = useQuery({
    queryKey: ['album', pluginId, albumId],
    queryFn: () => getAlbum(pluginId, albumId),
    enabled: isTauriRuntime(),
  });

  const album = albumQuery.data?.album ?? initialAlbum;
  const tracks = albumQuery.data?.tracks ?? [];
  const totalDurationMs = tracks.reduce((sum, t) => sum + t.durationMs, 0);
  const count = tracks.length || album?.trackCount || 0;

  return (
    <div>
      <CollectionHeader
        artworkUrl={album?.artworkUrl}
        seed={albumId}
        title={album?.title ?? 'Loading album'}
        fallback={<Disc className="h-16 w-16" strokeWidth={1.5} />}
        onBack={onBack}
        loadTracks={() => tracks}
        meta={
          <p>
            {album && <b>{album.artists.join(', ')}</b>}
            {album?.releaseYear ? `, ${album.releaseYear}` : ''}
            {album ? '. ' : ''}
            {count} {count === 1 ? 'song' : 'songs'}
            {totalDurationMs > 0 ? `, ${formatSpan(totalDurationMs)}` : ''}
          </p>
        }
      >
        <CollectionActions tracks={tracks}>
          {album && (
            <button
              type="button"
              aria-label="Download album"
              disabled={tracks.length === 0}
              onClick={() =>
                void downloadPlaylist(
                  {
                    id: album.id,
                    pluginId: album.pluginId,
                    title: album.title,
                    artworkUrl: album.artworkUrl,
                    owner: album.artists.join(', '),
                    trackCount: tracks.length,
                  },
                  tracks,
                  downloadQuality,
                )
              }
              className="v-btn tp-btn"
            >
              <Download className="h-4 w-4" />
              <span>Download</span>
            </button>
          )}
          {album && (
            <button
              type="button"
              aria-pressed={isSaved}
              onClick={() => void toggleSaveAlbum(album)}
              className="v-btn tp-btn"
            >
              <Heart className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`} />
              <span>{isSaved ? 'Saved' : 'Save'}</span>
            </button>
          )}
        </CollectionActions>
      </CollectionHeader>

      <section className="tp-page">
        {albumQuery.isLoading ? (
          <SkeletonRow count={6} />
        ) : albumQuery.isError ? (
          <p role="alert" className="py-3 text-sm text-bad">
            {(albumQuery.error as Error).message}
          </p>
        ) : tracks.length === 0 ? (
          <p className="py-8 text-sm text-ink-2">No tracks returned for this album</p>
        ) : (
          <div className="tp-lines">
            {tracks.map((track, idx) => (
              <TrackRow key={`${track.pluginId}:${track.id}:${idx}`} track={track} queue={tracks} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
