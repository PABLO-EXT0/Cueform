import { useQuery } from '@tanstack/react-query';
import {
  Clock,
  Disc,
  Download,
  ListMusic,
  MicVocal,
  Music2,
  Play,
  Search,
  Settings,
  User,
  Video,
  WifiOff,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getAlbum,
  getPlaylistTracks,
  getSearchSuggestions,
  isTauriRuntime,
  searchCatalog,
} from '../../services/tauri';
import { useDownloadStore } from '../../stores/useDownloadStore';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { usePluginStore } from '../../stores/usePluginStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import type { Album, Artist, Lyrics, Playlist, SearchType, Track } from '../../types';
import { formatDurationMs } from './format';
import { SelectTracksButton } from './BulkSelectionBar';
import { FilterChips } from './FilterChips';
import { PullToRefresh } from './PullToRefresh';
import { TrackRow } from './TrackRow';
import { Art } from './Art';
import { SelectMenu } from './SelectMenu';
import { SkeletonRow } from './Skeleton';
import { PlaylistHeader } from './library/PlaylistHeader';
import { usePlatform } from '../../hooks/usePlatform';
import { tapeSource } from '../tape/tapeDrag';

const SEARCH_TYPES: { id: SearchType; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'track', label: 'Songs' },
  { id: 'video', label: 'Videos' },
  { id: 'album', label: 'Albums' },
  { id: 'artist', label: 'Artists' },
  { id: 'playlist', label: 'Playlists' },
];

const PENDING_SEARCH_KEY = 'cueform:pendingSearch';

const COVER_GRID = 'grid grid-cols-2 gap-x-3.5 gap-y-5 sm:grid-cols-[repeat(auto-fill,minmax(160px,1fr))]';

function CoverTile({
  title,
  subtitle,
  detail,
  artworkUrl,
  Fallback,
  onClick,
  dragRef,
}: {
  title: string;
  subtitle?: string;
  detail?: string | number;
  artworkUrl?: string;
  Fallback: typeof Disc;
  onClick: () => void;
  dragRef?: (el: Element | null) => void;
}) {
  return (
    <button ref={dragRef} type="button" onClick={onClick} className="group min-w-0 self-start text-left">
      <span className="relative flex aspect-square items-center justify-center overflow-hidden rounded-[4px] bg-soft">
        {artworkUrl ? (
          <Art src={artworkUrl} alt={title} loading="lazy" className="h-full w-full object-cover group-hover:brightness-75" />
        ) : (
          <Fallback className="h-8 w-8 text-ink-3" strokeWidth={1.5} />
        )}
      </span>
      <span className="mt-2 block truncate text-base font-bold text-ink">{title}</span>
      {subtitle && <span className="block truncate text-sm text-ink-2">{subtitle}</span>}
      {detail && <span className="block text-xs tabular-nums text-ink-3">{detail}</span>}
    </button>
  );
}

function AlbumGrid({
  albums,
  onSelect,
}: {
  albums: Album[];
  onSelect: (album: Album) => void;
}) {
  if (albums.length === 0) {
    return <p className="text-sm text-ink-2">No albums found</p>;
  }
  return (
    <div className={COVER_GRID}>
      {albums.map((album) => (
        <CoverTile
          key={`${album.pluginId}:${album.id}`}
          title={album.title}
          subtitle={album.artists.join(', ')}
          detail={album.releaseYear}
          artworkUrl={album.artworkUrl}
          Fallback={Disc}
          onClick={() => onSelect(album)}
          dragRef={tapeSource({ label: album.title, load: async () => (await getAlbum(album.pluginId, album.id)).tracks })}
        />
      ))}
    </div>
  );
}

function ArtistGrid({
  artists,
  onSelect,
}: {
  artists: Artist[];
  onSelect: (artist: Artist) => void;
}) {
  if (artists.length === 0) {
    return <p className="text-sm text-ink-2">No artists found</p>;
  }
  return (
    <div className="flex flex-wrap gap-2">
      {artists.map((artist) => (
        <button
          key={`${artist.pluginId}:${artist.id}`}
          type="button"
          onClick={() => onSelect(artist)}
          className="flex min-h-[52px] max-w-full items-center gap-2.5 rounded-[6px] bg-soft py-1.5 pl-2 pr-4 text-left hover:bg-soft-2"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-soft-2">
            {artist.artworkUrl ? (
              <Art src={artist.artworkUrl} alt={artist.name} loading="lazy" className="h-full w-full object-cover" />
            ) : (
              <User className="h-5 w-5 text-ink-3" strokeWidth={1.5} />
            )}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-ink">{artist.name}</span>
            {artist.followers !== undefined && (
              <span className="block text-xs tabular-nums text-ink-2">{artist.followers.toLocaleString()} followers</span>
            )}
          </span>
        </button>
      ))}
    </div>
  );
}

function PlaylistGrid({
  playlists,
  onSelect,
}: {
  playlists: Playlist[];
  onSelect: (playlist: Playlist) => void;
}) {
  if (playlists.length === 0) {
    return <p className="text-sm text-ink-2">No playlists available</p>;
  }
  return (
    <div className={COVER_GRID}>
      {playlists.map((playlist) => (
        <CoverTile
          key={`${playlist.pluginId}:${playlist.id}`}
          title={playlist.title}
          subtitle={`${playlist.trackCount} tracks${playlist.owner ? `, ${playlist.owner}` : ''}`}
          artworkUrl={playlist.artworkUrl}
          Fallback={ListMusic}
          onClick={() => onSelect(playlist)}
          dragRef={tapeSource({ label: playlist.title, load: () => getPlaylistTracks(playlist.pluginId, playlist.id) })}
        />
      ))}
    </div>
  );
}

function TrackResultSection({
  title,
  tracks,
  isVideo = false,
  onPlayAll,
}: {
  title: string;
  tracks: Track[];
  isVideo?: boolean;
  onPlayAll: (tracks: Track[]) => void;
}) {
  if (tracks.length === 0) {
    return <p className="py-6 text-sm text-ink-2">No matching tracks found</p>;
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-ink">
          {isVideo && <Video className="h-5 w-5 text-ink-2" strokeWidth={1.8} />}
          {title}
        </h2>
        <div className="flex items-center gap-2">
          <SelectTracksButton tracks={tracks} />
          <button type="button" onClick={() => onPlayAll(tracks)} className="v-btn lib-btn">
            <Play className="fill-current" strokeWidth={1.5} />
            <span>Play all</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-x-7 xl:grid-cols-[repeat(2,minmax(0,1fr))]">
        {tracks.map((track, idx) => (
          <TrackRow
            key={`${track.pluginId}:${track.id}:${idx}`}
            track={track}
            queue={tracks}
            subtitle={isVideo ? `${track.artists.join(', ')}, video` : undefined}
          />
        ))}
      </div>
    </div>
  );
}

function computeActiveLyricIndex(
  trackId: string | undefined,
  lyrics: Lyrics | null,
  positionMs: number,
): number {
  if (!trackId || !lyrics || lyrics.trackId !== trackId || !lyrics.synced || lyrics.lines.length === 0) {
    return -1;
  }
  return lyrics.lines.findIndex((line, idx) => {
    const nextLine = lyrics.lines[idx + 1];
    return positionMs >= line.timeMs && (!nextLine || positionMs < nextLine.timeMs);
  });
}

/** Slide-over drawer displaying synced or plain-text lyrics for a selected track. */
export function LyricsDrawer() {
  const lyricsOpen = usePlayerStore((s) => s.lyricsOpen);
  if (!lyricsOpen) {
    return null;
  }
  return <LyricsDrawerContent />;
}

function LyricsDrawerContent() {
  const lyrics = usePlayerStore((s) => s.lyrics);
  const lyricsLoading = usePlayerStore((s) => s.lyricsLoading);
  const closeLyrics = usePlayerStore((s) => s.closeLyrics);
  const seek = usePlayerStore((s) => s.seek);
  const activeLineIndex = usePlayerStore((s) =>
    computeActiveLyricIndex(s.playback.currentTrack?.id, s.lyrics, s.playback.positionMs),
  );

  const activeLineRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const handleBack = (event: Event) => {
      if (event.defaultPrevented) {
        return;
      }
      event.preventDefault();
      closeLyrics();
    };
    window.addEventListener('cueform:back', handleBack);
    return () => window.removeEventListener('cueform:back', handleBack);
  }, [closeLyrics]);

  useEffect(() => {
    if (activeLineIndex >= 0 && activeLineRef.current) {
      activeLineRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }
  }, [activeLineIndex]);

  return (
    <div
      role="dialog"
      aria-label="Track lyrics"
      className="fixed inset-0 z-50 flex justify-end bg-black/60"
      onClick={closeLyrics}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="pb-safe flex h-full w-full max-w-md flex-col border-l border-line bg-canvas p-5"
      >
        <div className="flex items-center justify-between border-b border-line pb-3">
          <div>
            <h2 className="text-2xl text-ink">Lyrics</h2>
            {lyrics && (
              <p className="text-xs text-ink-2">
                {lyrics.source}, {lyrics.synced ? 'synced' : 'plain text'}
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label="Close lyrics"
            onClick={closeLyrics}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-md text-ink-2 hover:bg-soft hover:text-ink"
          >
            <X className="h-5 w-5" strokeWidth={1.5} />
          </button>
        </div>

        <div className="mt-4 flex-1 overflow-y-auto pr-1">
          {lyricsLoading ? (
            <p className="text-sm text-ink-2">Loading lyrics</p>
          ) : !lyrics ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <MicVocal className="mb-2 h-6 w-6 text-ink-3" strokeWidth={1.5} />
              <p className="text-sm text-ink-2">
                No lyrics returned by enabled lyrics plugins
              </p>
            </div>
          ) : lyrics.synced && lyrics.lines.length > 0 ? (
            <ul className="space-y-1.5">
              {lyrics.lines.map((line, idx) => {
                const isActive = idx === activeLineIndex;
                return (
                  <li key={`${line.timeMs}-${idx}`}>
                    <button
                      ref={isActive ? activeLineRef : null}
                      type="button"
                      onClick={() => void seek(line.timeMs)}
                      className={`min-h-11 w-full rounded-md px-3 py-2.5 text-left ${
                        isActive ? 'bg-soft text-acc' : 'text-ink hover:bg-soft'
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-sm font-medium">{line.text}</span>
                        <span className="shrink-0 text-xs tabular-nums text-ink-3">
                          {formatDurationMs(line.timeMs)}
                        </span>
                      </div>
                      {line.translation && (
                        <p className="mt-0.5 text-xs text-ink-2">
                          {line.translation}
                        </p>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-ink">
              {lyrics.plainText || 'Lyrics content is empty'}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}

/** Catalog search with autocomplete, search history, category filters, and detail navigation. */
export function SearchView() {
  const plugins = usePluginStore((s) => s.plugins);
  const activeCatalogPluginId = usePluginStore((s) => s.activeCatalogPluginId);
  const setActiveCatalogPlugin = usePluginStore((s) => s.setActiveCatalogPlugin);
  const enabledCatalogs = useMemo(
    () =>
      plugins.filter(
        (p) => p.enabled && p.manifest.capabilities.includes('catalog'),
      ),
    [plugins],
  );
  const play = usePlayerStore((s) => s.play);
  const openAlbum = useNavigationStore((s) => s.openAlbum);
  const openArtist = useNavigationStore((s) => s.openArtist);
  const setActiveTab = useNavigationStore((s) => s.setActiveTab);

  const searchHistory = useLibraryStore((s) => s.searchHistory);
  const recordSearch = useLibraryStore((s) => s.recordSearch);
  const clearSearchHistory = useLibraryStore((s) => s.clearSearchHistory);

  const downloadPlaylist = useDownloadStore((s) => s.downloadPlaylist);
  const downloadQuality = useSettingsStore((s) => s.downloadQuality);
  const isTrackHidden = useSettingsStore((s) => s.isTrackHidden);

  const [rawQuery, setRawQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [suggestionQuery, setSuggestionQuery] = useState('');
  const [searchType, setSearchType] = useState<SearchType>('all');
  const [selectedPlaylist, setSelectedPlaylist] = useState<Playlist | null>(null);
  const [isFocused, setIsFocused] = useState(false);

  const lastRecordedRef = useRef('');
  const inputRef = useRef<HTMLInputElement>(null);
  const { isMobileLayout } = usePlatform();
  const savedAlbums = useLibraryStore((s) => s.savedAlbums);

  // Declared before the pending search below, which closes the suggestions again.
  useEffect(() => {
    if (!isMobileLayout) inputRef.current?.focus({ preventScroll: true });
  }, [isMobileLayout]);

  useEffect(() => {
    const applySearch = (query: string, type: SearchType = 'all') => {
      const trimmed = query.trim();
      if (!trimmed) {
        return;
      }
      setSelectedPlaylist(null);
      setSearchType(type);
      setRawQuery(trimmed);
      setDebouncedQuery(trimmed);
      setSuggestionQuery(trimmed);
      setIsFocused(false);
    };

    try {
      const pending = sessionStorage.getItem(PENDING_SEARCH_KEY);
      if (pending) {
        sessionStorage.removeItem(PENDING_SEARCH_KEY);
        const parsed = JSON.parse(pending) as {
          query?: string;
          searchType?: SearchType;
        };
        if (parsed.query) {
          applySearch(parsed.query, parsed.searchType ?? 'all');
        }
      }
    } catch {
      // Ignore storage parsing issues.
    }

    const handleSearchEvent = (event: Event) => {
      const custom = event as CustomEvent<{
        query?: string;
        searchType?: SearchType;
      }>;
      if (custom.detail?.query) {
        applySearch(custom.detail.query, custom.detail.searchType ?? 'all');
      }
    };

    window.addEventListener('cueform:search', handleSearchEvent);
    return () => window.removeEventListener('cueform:search', handleSearchEvent);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSuggestionQuery(rawQuery.trim());
    }, 200);
    return () => clearTimeout(timer);
  }, [rawQuery]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(rawQuery.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [rawQuery]);

  useEffect(() => {
    if (!selectedPlaylist && rawQuery.length === 0) {
      return;
    }
    const handleBack = (event: Event) => {
      if (event.defaultPrevented) {
        return;
      }
      event.preventDefault();
      if (selectedPlaylist) {
        setSelectedPlaylist(null);
        return;
      }
      if (rawQuery.length > 0) {
        setRawQuery('');
        setDebouncedQuery('');
        setSuggestionQuery('');
      }
    };
    window.addEventListener('cueform:back', handleBack);
    return () => window.removeEventListener('cueform:back', handleBack);
  }, [selectedPlaylist, rawQuery]);

  const canQueryCatalog = isTauriRuntime() && Boolean(activeCatalogPluginId);

  const suggestionsQuery = useQuery({
    queryKey: ['searchSuggestions', activeCatalogPluginId, suggestionQuery],
    queryFn: () =>
      getSearchSuggestions(activeCatalogPluginId, suggestionQuery),
    enabled: canQueryCatalog && isFocused && suggestionQuery.length > 0,
  });

  const searchQuery = useQuery({
    queryKey: ['searchCatalog', activeCatalogPluginId, debouncedQuery, searchType],
    queryFn: () =>
      searchCatalog(
        activeCatalogPluginId ?? undefined,
        debouncedQuery,
        searchType,
      ),
    enabled: canQueryCatalog && debouncedQuery.length > 0,
  });

  const playlistTracksQuery = useQuery({
    queryKey: ['playlistTracks', selectedPlaylist?.pluginId, selectedPlaylist?.id],
    queryFn: () =>
      getPlaylistTracks(selectedPlaylist!.pluginId, selectedPlaylist!.id),
    enabled: isTauriRuntime() && Boolean(selectedPlaylist),
  });

  useEffect(() => {
    if (
      debouncedQuery.length > 0 &&
      searchQuery.isSuccess &&
      lastRecordedRef.current !== debouncedQuery
    ) {
      lastRecordedRef.current = debouncedQuery;
      void recordSearch(debouncedQuery);
    }
  }, [debouncedQuery, searchQuery.isSuccess, recordSearch]);

  const executeQuery = (query: string) => {
    const trimmed = query.trim();
    if (!trimmed) {
      return;
    }
    setSelectedPlaylist(null);
    setRawQuery(trimmed);
    setDebouncedQuery(trimmed);
    setSuggestionQuery(trimmed);
    setIsFocused(false);
    lastRecordedRef.current = trimmed;
    void recordSearch(trimmed);
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    executeQuery(rawQuery);
  };

  const suggestions = suggestionsQuery.data ?? [];
  const showSuggestions =
    isFocused && rawQuery.trim().length > 0 && suggestions.length > 0;
  const offlineMode = useSettingsStore((s) => s.offlineMode);
  const setOfflineMode = useSettingsStore((s) => s.setOfflineMode);

  const visibleSearchTracks = useMemo(
    () => (searchQuery.data?.tracks ?? []).filter((track) => !isTrackHidden(track)),
    [searchQuery.data?.tracks, isTrackHidden],
  );
  const visibleSelectedPlaylistTracks = useMemo(
    () =>
      (playlistTracksQuery.data ?? []).filter(
        (track) => !isTrackHidden(track),
      ),
    [playlistTracksQuery.data, isTrackHidden],
  );

  const handleRefreshSearch = async () => {
    if (selectedPlaylist) {
      await playlistTracksQuery.refetch();
    } else if (debouncedQuery.length > 0) {
      await searchQuery.refetch();
    }
  };

  return (
    <PullToRefresh onRefresh={handleRefreshSearch}>
      <div className="pb-8">
        {offlineMode && (
          <div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[6px] bg-soft px-4 py-2.5 text-sm text-ink md:mx-7">
            <span className="flex items-center gap-2">
              <WifiOff className="h-4 w-4 shrink-0 text-warn" strokeWidth={1.8} />
              <span>Offline-only mode is active. Filter downloaded music in Library.</span>
            </span>
            <button type="button" onClick={() => void setOfflineMode(false)} className="v-btn v-btn-primary lib-btn">
              Go online
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5 px-4 pt-3 md:px-7">
          <form onSubmit={handleSubmit} className="relative min-w-0 flex-1 md:max-w-xl">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-ink-2"
              strokeWidth={1.8}
            />
            <input
              ref={inputRef}
              type="search"
              aria-label="Search"
              autoComplete="off"
              value={rawQuery}
              onFocus={() => setIsFocused(true)}
              onBlur={() => {
                setTimeout(() => setIsFocused(false), 150);
              }}
              onChange={(e) => {
                setIsFocused(true);
                setRawQuery(e.target.value);
                if (e.target.value.trim().length > 0) {
                  setSelectedPlaylist(null);
                }
              }}
              placeholder={
                activeCatalogPluginId
                  ? `Search (${activeCatalogPluginId})`
                  : 'Search'
              }
              className="h-11 w-full rounded-[6px] bg-soft pl-11 pr-12 text-base text-ink placeholder:text-ink-2 [&::-webkit-search-cancel-button]:hidden"
            />
            {rawQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setRawQuery('');
                  setDebouncedQuery('');
                  setSuggestionQuery('');
                }}
                className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center rounded-[6px] text-ink-2 hover:text-ink"
              >
                <X className="h-4 w-4" strokeWidth={1.8} />
              </button>
            )}

            {showSuggestions && (
              <div className="absolute left-0 right-0 top-full z-30 mt-1.5 overflow-hidden rounded-[8px] border border-line bg-canvas p-1 shadow-[var(--shadow-pop)]">
                {suggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => executeQuery(suggestion)}
                    className="flex min-h-11 w-full items-center gap-3 rounded-[6px] px-3 text-left text-base text-ink hover:bg-soft"
                  >
                    <Search className="h-4 w-4 shrink-0 text-ink-3" strokeWidth={1.8} />
                    <span className="truncate">{suggestion}</span>
                  </button>
                ))}
              </div>
            )}
          </form>
          {enabledCatalogs.length > 1 && (
            <SelectMenu
              ariaLabel="Search catalog source"
              value={activeCatalogPluginId ?? ''}
              options={enabledCatalogs.map((p) => ({
                value: p.manifest.id,
                label: p.manifest.name,
              }))}
              onChange={(val) => setActiveCatalogPlugin(val || null)}
              align="right"
              className="w-[180px] shrink-0"
              buttonClassName="!min-h-11"
            />
          )}
        </div>

        {debouncedQuery.length > 0 && (
          <div className="px-4 pt-3 md:px-7">
            <FilterChips label="Search filters" options={SEARCH_TYPES} value={searchType} onChange={setSearchType} scroll />
          </div>
        )}

        {!activeCatalogPluginId ? (
          <div className="px-4 pt-6 md:px-7">
            <Music2 className="mb-2 h-6 w-6 text-ink-3" strokeWidth={1.5} />
            <p className="text-base font-semibold text-ink">No active catalog plugin</p>
            <p className="mt-1 text-sm text-ink-2">Enable a catalog plugin in Settings to search music</p>
            <button type="button" onClick={() => setActiveTab('settings')} className="v-btn v-btn-primary lib-btn mt-4">
              <Settings strokeWidth={1.8} />
              <span>Open settings</span>
            </button>
          </div>
        ) : debouncedQuery.length > 0 ? (
          <section className="space-y-6 px-4 pt-4 md:px-7">
            <p className="text-sm text-ink-2" role="status">
              Results for &ldquo;{debouncedQuery}&rdquo;
              {searchQuery.isFetching && ', searching'}
            </p>

            {searchQuery.isError ? (
              <p className="text-sm text-bad">{(searchQuery.error as Error).message}</p>
            ) : searchQuery.data ? (
              <>
                {searchType === 'all' && (
                  <div className="space-y-8">
                    {visibleSearchTracks.length === 0 &&
                    searchQuery.data.albums.length === 0 &&
                    searchQuery.data.artists.length === 0 &&
                    searchQuery.data.playlists.length === 0 ? (
                      <div>
                        <p className="text-base font-semibold text-ink">No matching results found</p>
                        <p className="mt-1 text-sm text-ink-2">Try fewer letters, or an artist.</p>
                      </div>
                    ) : (
                      <>
                        {searchQuery.data.artists.length > 0 && (
                          <div>
                            <h2 className="mb-3 text-ink">Artists</h2>
                            <ArtistGrid
                              artists={searchQuery.data.artists}
                              onSelect={(artist) =>
                                openArtist(artist.pluginId, artist.id, artist)
                              }
                            />
                          </div>
                        )}

                        {visibleSearchTracks.length > 0 && (
                          <TrackResultSection
                            title="Songs and videos"
                            tracks={visibleSearchTracks}
                            onPlayAll={(tracks) => void play(tracks[0], tracks)}
                          />
                        )}

                        {searchQuery.data.albums.length > 0 && (
                          <div>
                            <h2 className="mb-3 text-ink">Albums</h2>
                            <AlbumGrid
                              albums={searchQuery.data.albums}
                              onSelect={(album) =>
                                openAlbum(album.pluginId, album.id, album)
                              }
                            />
                          </div>
                        )}

                        {searchQuery.data.playlists.length > 0 && (
                          <div>
                            <h2 className="mb-3 text-ink">Playlists</h2>
                            <PlaylistGrid
                              playlists={searchQuery.data.playlists}
                              onSelect={setSelectedPlaylist}
                            />
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {(searchType === 'track' || searchType === 'video') && (
                  <TrackResultSection
                    title={searchType === 'video' ? 'Videos' : 'Songs'}
                    tracks={visibleSearchTracks}
                    isVideo={searchType === 'video'}
                    onPlayAll={(tracks) => void play(tracks[0], tracks)}
                  />
                )}

                {searchType === 'album' && (
                  <AlbumGrid
                    albums={searchQuery.data.albums}
                    onSelect={(album) => openAlbum(album.pluginId, album.id, album)}
                  />
                )}

                {searchType === 'artist' && (
                  <ArtistGrid
                    artists={searchQuery.data.artists}
                    onSelect={(artist) =>
                      openArtist(artist.pluginId, artist.id, artist)
                    }
                  />
                )}

                {searchType === 'playlist' && (
                  <PlaylistGrid
                    playlists={searchQuery.data.playlists}
                    onSelect={setSelectedPlaylist}
                  />
                )}
              </>
            ) : null}
          </section>
        ) : selectedPlaylist ? (
          <section className="pt-3">
            <PlaylistHeader
              title={selectedPlaylist.title}
              artworkUrl={selectedPlaylist.artworkUrl}
              seed={selectedPlaylist.id}
              description={selectedPlaylist.description}
              backLabel="Back"
              onBack={() => setSelectedPlaylist(null)}
            >
              <button
                type="button"
                disabled={visibleSelectedPlaylistTracks.length === 0}
                onClick={() => {
                  if (visibleSelectedPlaylistTracks.length > 0) {
                    void play(
                      visibleSelectedPlaylistTracks[0],
                      visibleSelectedPlaylistTracks,
                    );
                  }
                }}
                className="v-btn v-btn-primary v-accent-btn lib-btn"
              >
                <Play className="fill-current" strokeWidth={1.5} />
                <span>Play all</span>
              </button>
              <button
                type="button"
                disabled={visibleSelectedPlaylistTracks.length === 0}
                onClick={() =>
                  void downloadPlaylist(
                    selectedPlaylist,
                    visibleSelectedPlaylistTracks,
                    downloadQuality,
                  )
                }
                className="v-btn lib-btn"
              >
                <Download strokeWidth={1.8} />
                <span>Download playlist</span>
              </button>
              <SelectTracksButton tracks={visibleSelectedPlaylistTracks} />
            </PlaylistHeader>

            <div className="px-4 pt-4 md:px-7">
              {playlistTracksQuery.isLoading ? (
                <SkeletonRow count={6} />
              ) : playlistTracksQuery.isError ? (
                <p className="text-sm text-bad">{(playlistTracksQuery.error as Error).message}</p>
              ) : (
                visibleSelectedPlaylistTracks.map((track, idx) => (
                  <TrackRow
                    key={`${track.pluginId}:${track.id}:${idx}`}
                    track={track}
                    queue={visibleSelectedPlaylistTracks}
                    index={idx}
                  />
                ))
              )}
            </div>
          </section>
        ) : (
          <div className="space-y-8 px-4 pt-5 md:px-7">
            <h1 className="text-[clamp(42px,4.6vw,60px)] leading-none text-ink">Search</h1>
            {searchHistory.length > 0 ? (
              <section>
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h2 className="text-ink">Recent searches</h2>
                  <button type="button" onClick={() => void clearSearchHistory()} className="v-btn lib-btn">
                    Clear
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {searchHistory.map((item) => (
                    <button key={item} type="button" onClick={() => executeQuery(item)} className="v-btn lib-btn">
                      <Clock strokeWidth={1.8} />
                      <span>{item}</span>
                    </button>
                  ))}
                </div>
              </section>
            ) : (
              <p className="text-base text-ink-2">Find songs, music videos, albums, artists, and playlists</p>
            )}
            {savedAlbums.length > 0 && (
              <section>
                <h2 className="mb-3 text-ink">Saved albums</h2>
                <AlbumGrid albums={savedAlbums} onSelect={(album) => openAlbum(album.pluginId, album.id, album)} />
              </section>
            )}
          </div>
        )}
      </div>
    </PullToRefresh>
  );
}
