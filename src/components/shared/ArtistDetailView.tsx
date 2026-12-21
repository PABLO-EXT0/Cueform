import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  Disc,
  Play,
  User,
} from 'lucide-react';
import { useEffect } from 'react';
import { getArtist, isTauriRuntime } from '../../services/tauri';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import type { Album, Artist } from '../../types';
import { SelectTracksButton } from './BulkSelectionBar';
import { TrackRow } from './TrackRow';
import { Art } from './Art';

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
      <h2 className="text-base font-semibold text-ink">{title}</h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {items.map((album) => (
          <button
            key={`${album.pluginId}:${album.id}`}
            type="button"
            onClick={() => onOpenAlbum(album)}
            className="rounded-[6px] border border-ink/[0.08] bg-soft p-3 text-left transition-colors hover:border-acc/[0.36] hover:bg-soft"
          >
            <div className="mb-2.5 flex aspect-square items-center justify-center overflow-hidden rounded-[4px] bg-soft">
              {album.artworkUrl ? (
                <Art
                  src={album.artworkUrl}
                  alt={album.title}
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              ) : (
                <Disc className="h-7 w-7 text-ink-3" strokeWidth={1.5} />
              )}
            </div>
            <p className="truncate text-sm font-medium text-ink">
              {album.title}
            </p>
            <p className="truncate text-xs tabular-nums text-ink-2">
              {album.releaseYear ?? album.artists.join(', ')}
            </p>
          </button>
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
  const play = usePlayerStore((s) => s.play);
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
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex min-h-[40px] items-center gap-2 rounded-md border border-ink/[0.08] bg-soft px-3.5 py-2 text-sm font-medium text-ink transition-colors hover:bg-soft"
      >
        <ArrowLeft className="h-4 w-4" strokeWidth={1.5} />
        <span>Back</span>
      </button>

      {/* Artist header */}
      <div className="flex flex-col items-center gap-5 rounded-[var(--r-card)] border border-ink/[0.08] bg-soft p-5 text-center sm:flex-row sm:items-end sm:p-6 sm:text-left">
        <div className="flex h-32 w-32 shrink-0 items-center justify-center overflow-hidden rounded-md border border-ink/[0.1] bg-soft sm:h-36 sm:w-36">
          {artist?.artworkUrl ? (
            <Art
              src={artist.artworkUrl}
              alt={artist.name}
              className="h-full w-full object-cover"
            />
          ) : (
            <User className="h-10 w-10 text-ink-3" strokeWidth={1.5} />
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-3">
          <div className="space-y-1">
            <p className="text-xs font-medium text-acc">Artist</p>
            <h1 className="text-2xl font-semibold tracking-tight text-ink md:text-3xl">
              {artist?.name ?? 'Loading artist'}
            </h1>
            {artist?.followers !== undefined && (
              <p className="text-xs tabular-nums text-ink-2">
                {artist.followers.toLocaleString()} followers
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
            <button
              type="button"
              disabled={topTracks.length === 0}
              onClick={() => void play(topTracks[0], topTracks)}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-md bg-acc px-5 py-2 text-sm font-semibold text-on-acc transition-colors hover:bg-acc disabled:opacity-40"
            >
              <Play className="h-4 w-4 fill-current" strokeWidth={1.5} />
              <span>Play top songs</span>
            </button>

            {artist && (
              <button
                type="button"
                aria-pressed={isSaved}
                onClick={() => void toggleSaveArtist(artist)}
                className={`inline-flex min-h-[40px] items-center gap-2 rounded-md border px-4 py-2 text-sm font-medium transition-colors ${
                  isSaved
                    ? 'border-acc/[0.36] bg-acc/[0.14] text-acc'
                    : 'border-ink/[0.08] bg-soft text-ink hover:bg-soft-2'
                }`}
              >
                {isSaved ? (
                  <BookmarkCheck className="h-4 w-4" strokeWidth={1.5} />
                ) : (
                  <Bookmark className="h-4 w-4" strokeWidth={1.5} />
                )}
                <span>{isSaved ? 'Saved artist' : 'Save artist'}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {artistQuery.isLoading ? (
        <div className="space-y-2">
          <div className="h-14 rounded-[var(--r-row)] bg-soft" />
          <div className="h-14 rounded-[var(--r-row)] bg-soft" />
          <div className="h-14 rounded-[var(--r-row)] bg-soft" />
        </div>
      ) : artistQuery.isError ? (
        <p className="rounded-[var(--r-row)] border border-bad/[0.35] bg-bad/[0.1] px-4 py-3 text-sm text-bad">
          {(artistQuery.error as Error).message}
        </p>
      ) : (
        <div className="space-y-8">
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">Top songs</h2>
              <SelectTracksButton tracks={topTracks} />
            </div>
            {topTracks.length === 0 ? (
              <p className="rounded-[var(--r-card)] border border-ink/[0.08] bg-soft px-4 py-6 text-center text-sm text-ink-2">
                No top songs available
              </p>
            ) : (
              <div className="rounded-[var(--r-card)] border border-ink/[0.08] bg-soft p-2">
                {topTracks.map((track, idx) => (
                  <TrackRow
                    key={`${track.pluginId}:${track.id}:${idx}`}
                    track={track}
                    queue={topTracks}
                    index={idx}
                  />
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
        </div>
      )}
    </div>
  );
}
