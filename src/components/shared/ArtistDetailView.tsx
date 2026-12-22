import { useQuery } from '@tanstack/react-query';
import { Download, Heart, User } from 'lucide-react';
import { useEffect } from 'react';
import { getAlbum, getArtist, isTauriRuntime } from '../../services/tauri';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { useDownloadStore } from '../../stores/useDownloadStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import type { Album, Artist } from '../../types';
import { CollectionActions, CollectionHeader, CoverCard } from './Collection';
import { TrackRow } from './TrackRow';
import { SkeletonRow } from './Skeleton';

export interface ArtistDetailViewProps {
  pluginId: string;
  artistId: string;
  initialArtist?: Artist;
  onBack: () => void;
}

function ReleaseGrid({
  title,
  items,
  onOpenAlbum,
}: {
  title: string;
  items: Album[];
  onOpenAlbum: (album: Album) => void;
}) {
  if (items.length === 0) {
    return null;
  }

  return (
    <section className="space-y-3">
      <h2 className="text-ink">{title}</h2>
      <div className="tp-grid">
        {items.map((album) => (
          <CoverCard
            key={`${album.pluginId}:${album.id}`}
            title={album.title}
            subtitle={String(album.releaseYear ?? album.artists.join(', '))}
            artworkUrl={album.artworkUrl}
            fallback="disc"
            onOpen={() => onOpenAlbum(album)}
            loadTracks={() => getAlbum(album.pluginId, album.id).then((d) => d.tracks)}
          />
        ))}
      </div>
    </section>
  );
}

/** Artist profile view displaying top songs, albums, singles, and follow/play actions. */
export function ArtistDetailView({
  pluginId,
  artistId,
  initialArtist,
  onBack,
}: ArtistDetailViewProps) {
  const downloadTrack = useDownloadStore((s) => s.downloadTrack);
  const downloadQuality = useSettingsStore((s) => s.downloadQuality);
  const openAlbum = useNavigationStore((s) => s.openAlbum);
  const toggleSaveArtist = useLibraryStore((s) => s.toggleSaveArtist);
  const isSaved = useLibraryStore((s) =>
    s.savedArtists.some((a) => a.pluginId === pluginId && a.id === artistId),
  );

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

  const artistQuery = useQuery({
    queryKey: ['artist', pluginId, artistId],
    queryFn: () => getArtist(pluginId, artistId),
    enabled: isTauriRuntime(),
  });

  const artist = artistQuery.data?.artist ?? initialArtist;
  const topTracks = artistQuery.data?.topTracks ?? [];
  const albums = artistQuery.data?.albums ?? [];
  const singles = artistQuery.data?.singles ?? [];

  return (
    <div>
      <CollectionHeader
        artworkUrl={artist?.artworkUrl}
        seed={artistId}
        title={artist?.name ?? 'Loading artist'}
        fallback={<User className="h-16 w-16" strokeWidth={1.5} />}
        onBack={onBack}
        loadTracks={() => topTracks}
        meta={
          artist?.followers !== undefined && <p>{artist.followers.toLocaleString()} followers</p>
        }
      >
        <CollectionActions tracks={topTracks} playLabel="Play top songs">
          <button
            type="button"
            disabled={topTracks.length === 0}
            onClick={() => topTracks.forEach((t) => void downloadTrack(t, downloadQuality))}
            className="v-btn tp-btn"
          >
            <Download className="h-4 w-4" />
            <span>Download top songs</span>
          </button>
          {artist && (
            <button
              type="button"
              aria-pressed={isSaved}
              onClick={() => void toggleSaveArtist(artist)}
              className="v-btn tp-btn"
            >
              <Heart className={`h-4 w-4 ${isSaved ? 'fill-current' : ''}`} />
              <span>{isSaved ? 'Saved artist' : 'Save artist'}</span>
            </button>
          )}
        </CollectionActions>
      </CollectionHeader>

      <div className="tp-page space-y-8">
        {artistQuery.isLoading ? (
          <SkeletonRow count={3} />
        ) : artistQuery.isError ? (
          <p role="alert" className="text-sm text-bad">
            {(artistQuery.error as Error).message}
          </p>
        ) : (
          <>
            <section className="space-y-3">
              <h2 className="text-ink">Top songs</h2>
              {topTracks.length === 0 ? (
                <p className="text-sm text-ink-2">No top songs available</p>
              ) : (
                <div className="tp-lines">
                  {topTracks.map((track, idx) => (
                    <TrackRow key={`${track.pluginId}:${track.id}:${idx}`} track={track} queue={topTracks} />
                  ))}
                </div>
              )}
            </section>

            <ReleaseGrid
              title="Albums"
              items={albums}
              onOpenAlbum={(album) => openAlbum(album.pluginId, album.id, album)}
            />

            <ReleaseGrid
              title="Singles & EPs"
              items={singles}
              onOpenAlbum={(single) => openAlbum(single.pluginId, single.id, single)}
            />
          </>
        )}
      </div>
    </div>
  );
}
