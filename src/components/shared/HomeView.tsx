import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Download,
  Heart,
  ListMusic,
  MoreHorizontal,
  Music2,
  Pause,
  Play,
  Search,
  Settings,
  WifiOff,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  getAlbum,
  getHomeFeed,
  getPlaylistTracks,
  getUserPlaylists,
  isTauriRuntime,
} from '../../services/tauri';
import { useDownloadStore } from '../../stores/useDownloadStore';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { usePluginStore } from '../../stores/usePluginStore';
import { useSelectionStore } from '../../stores/useSelectionStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { mediaKey } from '../../stores/utils';
import type { Album, Playlist, Track } from '../../types';
import { Art } from './Art';
import { SelectTracksButton } from './BulkSelectionBar';
import { CollectionActions, CollectionHeader, CoverCard } from './Collection';
import { HomeHero } from './HomeHero';
import { PullToRefresh } from './PullToRefresh';
import { SelectMenu } from './SelectMenu';
import { SkeletonCard, SkeletonHero, SkeletonRow } from './Skeleton';
import { TrackRow } from './TrackRow';
import { tapeSource } from '../tape/tapeDrag';

/** One song in the columns of quick picks and feed sections. */
function HomeRow({ track, queue }: { track: Track; queue: Track[] }) {
  const isActive = usePlayerStore(
    (s) =>
      s.playback.currentTrack?.id === track.id &&
      s.playback.currentTrack?.pluginId === track.pluginId,
  );
  const isPlaying = usePlayerStore((s) => s.playback.status === 'playing');
  const play = usePlayerStore((s) => s.play);
  const togglePlayPause = usePlayerStore((s) => s.togglePlayPause);
  const isLiked = useLibraryStore((s) => Boolean(s.likedIds[mediaKey(track.pluginId, track.id)]));
  const toggleLike = useLibraryStore((s) => s.toggleLike);
  const openContextMenu = useNavigationStore((s) => s.openContextMenu);
  const selectionMode = useSelectionStore((s) => s.selectionMode);
  const isSelected = useSelectionStore((s) =>
    Boolean(s.selectedByKey[mediaKey(track.pluginId, track.id)]),
  );
  const toggleTrackSelection = useSelectionStore((s) => s.toggleTrack);

  return (
    <div className="tp-row" ref={tapeSource({ label: track.title, load: () => [track] })}>
      <button
        type="button"
        aria-label={
          selectionMode
            ? `Select ${track.title}`
            : isActive && isPlaying
              ? `Pause ${track.title}`
              : `Play ${track.title}`
        }
        aria-pressed={selectionMode ? isSelected : undefined}
        onClick={() => {
          if (selectionMode) toggleTrackSelection(track);
          else if (isActive) void togglePlayPause();
          else void play(track, queue);
        }}
        className="flex min-h-[46px] min-w-0 flex-1 items-center gap-3 text-left"
      >
        <span className="relative flex h-[46px] w-[46px] shrink-0 items-center justify-center overflow-hidden rounded-[4px] bg-soft">
          {track.artworkUrl ? (
            <Art src={track.artworkUrl} alt="" loading="lazy" />
          ) : (
            <Music2 className="h-5 w-5 text-ink-3" strokeWidth={1.5} />
          )}
          {selectionMode ? (
            isSelected && (
              <span className="absolute inset-0 flex items-center justify-center bg-acc text-on-acc">
                <Check className="h-5 w-5" strokeWidth={2.5} />
              </span>
            )
          ) : (
            isActive && (
              <span className="absolute inset-0 flex items-center justify-center bg-black/60 text-white">
                {isPlaying ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current" />}
              </span>
            )
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-sm font-bold ${isActive ? 'text-acc' : 'text-ink'}`}>
            {track.title}
          </span>
          <span className="block truncate text-xs text-ink-2">
            {track.artists.join(', ') || 'Unknown artist'}
          </span>
        </span>
      </button>
      <button
        type="button"
        aria-label={isLiked ? `Unlike ${track.title}` : `Like ${track.title}`}
        aria-pressed={isLiked}
        onClick={() => void toggleLike(track)}
        className="tp-icon"
      >
        <Heart className={`h-[18px] w-[18px] ${isLiked ? 'fill-current text-acc' : ''}`} />
      </button>
      <button
        type="button"
        aria-label={`More options for ${track.title}`}
        onClick={() => openContextMenu(track)}
        className="tp-icon"
      >
        <MoreHorizontal className="h-[18px] w-[18px]" />
      </button>
    </div>
  );
}

const loadAlbum = (album: Album) => () => getAlbum(album.pluginId, album.id).then((d) => d.tracks);
const loadPlaylist = (p: Playlist) => () => getPlaylistTracks(p.pluginId, p.id);

/** Home: how long the music lasts, big covers, quick picks, then every discovery shelf. */
export function HomeView() {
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

  const currentTrack = usePlayerStore((s) => s.playback.currentTrack);
  const play = usePlayerStore((s) => s.play);

  const likedTracks = useLibraryStore((s) => s.likedTracks);
  const history = useLibraryStore((s) => s.history);
  const savedAlbums = useLibraryStore((s) => s.savedAlbums);

  const openAlbum = useNavigationStore((s) => s.openAlbum);
  const setActiveTab = useNavigationStore((s) => s.setActiveTab);

  const queryClient = useQueryClient();
  const downloadPlaylist = useDownloadStore((s) => s.downloadPlaylist);
  const downloadQuality = useSettingsStore((s) => s.downloadQuality);
  const offlineMode = useSettingsStore((s) => s.offlineMode);
  const setOfflineMode = useSettingsStore((s) => s.setOfflineMode);
  const isTrackHidden = useSettingsStore((s) => s.isTrackHidden);

  const [selectedPlaylist, setSelectedPlaylist] = useState<Playlist | null>(null);

  useEffect(() => {
    if (!selectedPlaylist) {
      return;
    }
    const handleBack = (event: Event) => {
      if (event.defaultPrevented) {
        return;
      }
      event.preventDefault();
      setSelectedPlaylist(null);
    };
    window.addEventListener('cueform:back', handleBack);
    return () => window.removeEventListener('cueform:back', handleBack);
  }, [selectedPlaylist]);

  const canQueryCatalog = isTauriRuntime() && Boolean(activeCatalogPluginId);

  const feedQuery = useQuery({
    queryKey: ['homeFeed', activeCatalogPluginId],
    queryFn: () => getHomeFeed(activeCatalogPluginId ?? undefined),
    enabled: canQueryCatalog,
  });

  const userPlaylistsQuery = useQuery({
    queryKey: ['userPlaylists', activeCatalogPluginId],
    queryFn: () => getUserPlaylists(activeCatalogPluginId ?? undefined),
    enabled: canQueryCatalog,
  });

  const playlistTracksQuery = useQuery({
    queryKey: ['playlistTracks', selectedPlaylist?.pluginId, selectedPlaylist?.id],
    queryFn: () =>
      getPlaylistTracks(selectedPlaylist!.pluginId, selectedPlaylist!.id),
    enabled: isTauriRuntime() && Boolean(selectedPlaylist),
  });

  const recentTracks = useMemo(() => {
    const seen = new Set<string>();
    const collected: Track[] = [];
    const feedTracks = (feedQuery.data ?? []).flatMap((section) => section.tracks);

    for (const track of [...history, ...likedTracks, ...feedTracks]) {
      if (isTrackHidden(track)) {
        continue;
      }
      const key = mediaKey(track.pluginId, track.id);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      collected.push(track);
      if (collected.length >= 8) {
        break;
      }
    }
    return collected;
  }, [likedTracks, history, feedQuery.data, isTrackHidden]);

  const heavyRotationAlbums = useMemo(() => {
    const seen = new Set<string>();
    const collected: Album[] = [];
    const feedAlbums = (feedQuery.data ?? []).flatMap((section) => section.albums);

    for (const album of [...savedAlbums, ...feedAlbums]) {
      const key = mediaKey(album.pluginId, album.id);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      collected.push(album);
      if (collected.length >= 12) {
        break;
      }
    }
    return collected;
  }, [savedAlbums, feedQuery.data]);

  const feedTracks = useMemo(
    () => (feedQuery.data ?? []).flatMap((section) => section.tracks),
    [feedQuery.data],
  );

  const handleRefreshHome = async () => {
    await queryClient.invalidateQueries({ queryKey: ['homeFeed'] });
    await queryClient.invalidateQueries({ queryKey: ['userPlaylists'] });
    await feedQuery.refetch();
  };

  if (selectedPlaylist) {
    const tracks = (playlistTracksQuery.data ?? []).filter(
      (track) => !isTrackHidden(track),
    );
    return (
      <div>
        <CollectionHeader
          artworkUrl={selectedPlaylist.artworkUrl}
          seed={selectedPlaylist.id}
          title={selectedPlaylist.title}
          fallback={<ListMusic className="h-16 w-16" strokeWidth={1.5} />}
          onBack={() => setSelectedPlaylist(null)}
          backLabel="Back to Home"
          loadTracks={() => tracks}
          meta={
            <p>
              {tracks.length || selectedPlaylist.trackCount} tracks
              {selectedPlaylist.owner ? `, ${selectedPlaylist.owner}` : ''}
            </p>
          }
        >
          <CollectionActions tracks={tracks} playLabel="Play all">
            <button
              type="button"
              disabled={tracks.length === 0}
              onClick={() => void downloadPlaylist(selectedPlaylist, tracks, downloadQuality)}
              className="v-btn tp-btn"
            >
              <Download className="h-4 w-4" />
              <span>Download playlist</span>
            </button>
          </CollectionActions>
        </CollectionHeader>

        <div className="tp-page">
          {playlistTracksQuery.isLoading ? (
            <SkeletonRow count={6} />
          ) : playlistTracksQuery.isError ? (
            <p role="alert" className="text-sm text-bad">
              {(playlistTracksQuery.error as Error).message}
            </p>
          ) : tracks.length === 0 ? (
            <p className="text-sm text-ink-2">No songs in this playlist</p>
          ) : (
            <div className="tp-lines">
              {tracks.map((track, idx) => (
                <TrackRow key={`${track.pluginId}:${track.id}:${idx}`} track={track} queue={tracks} />
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  const spotlight = currentTrack ? null : (recentTracks[0] ?? null);

  return (
    <PullToRefresh onRefresh={handleRefreshHome}>
      <div className="tp-page space-y-8">
        <HomeHero pool={feedTracks}>
          {spotlight && (
            <button
              type="button"
              onClick={() => void play(spotlight, recentTracks)}
              className="v-btn tp-btn"
            >
              <Play className="h-4 w-4 shrink-0 fill-current" />
              <span className="max-w-[16rem] truncate">Play {spotlight.title}</span>
            </button>
          )}
          {!currentTrack && !spotlight && (
            <button type="button" onClick={() => setActiveTab('search')} className="v-btn tp-btn">
              <Search className="h-4 w-4" />
              <span>Explore catalog</span>
            </button>
          )}
        </HomeHero>

        {offlineMode && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-y border-line py-3 text-sm text-ink">
            <div className="flex items-center gap-2">
              <WifiOff className="h-4 w-4 shrink-0 text-warn" />
              <span>Offline-only mode is active. Network streaming is paused.</span>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setActiveTab('library')} className="v-btn tp-btn">
                Open Library
              </button>
              <button type="button" onClick={() => void setOfflineMode(false)} className="v-btn v-btn-primary tp-btn">
                Go online
              </button>
            </div>
          </div>
        )}

        {enabledCatalogs.length > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm text-ink-2">Catalog source</span>
            <SelectMenu
              ariaLabel="Home catalog source"
              value={activeCatalogPluginId ?? ''}
              options={enabledCatalogs.map((p) => ({
                value: p.manifest.id,
                label: p.manifest.name,
              }))}
              onChange={(val) => setActiveCatalogPlugin(val || null)}
              align="right"
              className="w-[200px]"
            />
          </div>
        )}

        {heavyRotationAlbums.length > 0 && (
          <section aria-labelledby="home-rotation">
            <h2 id="home-rotation" className="sr-only">
              Heavy rotation
            </h2>
            <div className="tp-covers">
              {heavyRotationAlbums.map((album) => (
                <CoverCard
                  key={`${album.pluginId}:${album.id}`}
                  title={album.title}
                  subtitle={album.artists.join(', ')}
                  artworkUrl={album.artworkUrl}
                  fallback="disc"
                  onOpen={() => openAlbum(album.pluginId, album.id, album)}
                  loadTracks={loadAlbum(album)}
                />
              ))}
            </div>
          </section>
        )}

        {recentTracks.length > 0 && (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-ink">Quick picks</h2>
              <div className="flex items-center gap-2">
                <SelectTracksButton tracks={recentTracks} />
                <button
                  type="button"
                  onClick={() => void play(recentTracks[0], recentTracks)}
                  className="v-btn tp-btn"
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span>Play all</span>
                </button>
              </div>
            </div>
            <div className="tp-cols">
              {recentTracks.map((track) => (
                <HomeRow key={`${track.pluginId}:${track.id}`} track={track} queue={recentTracks} />
              ))}
            </div>
          </section>
        )}

        {/* Catalog feed and playlists */}
        {!activeCatalogPluginId ? (
          <div className="border-t border-line py-8">
            <p className="text-sm font-bold text-ink">No catalog plugin enabled</p>
            <p className="mt-1 text-sm text-ink-2">
              Enable a catalog plugin in Settings to load personalized albums and tracks
            </p>
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className="v-btn v-btn-primary tp-btn mt-4"
            >
              <Settings className="h-4 w-4" />
              <span>Open settings</span>
            </button>
          </div>
        ) : (
          <div className="space-y-8">
            {(userPlaylistsQuery.data ?? []).length > 0 && (
              <section className="space-y-3">
                <h2 className="text-ink">Catalog playlists</h2>
                <div className="tp-covers">
                  {(userPlaylistsQuery.data ?? []).map((playlist) => (
                    <CoverCard
                      key={`${playlist.pluginId}:${playlist.id}`}
                      title={playlist.title}
                      subtitle={`${playlist.trackCount} tracks`}
                      artworkUrl={playlist.artworkUrl}
                      fallback="list"
                      onOpen={() => setSelectedPlaylist(playlist)}
                      loadTracks={loadPlaylist(playlist)}
                    />
                  ))}
                </div>
              </section>
            )}

            {feedQuery.isLoading ? (
              <div className="space-y-4">
                <SkeletonHero />
                <div className="tp-grid">
                  <SkeletonCard count={4} />
                </div>
              </div>
            ) : feedQuery.isError ? (
              <p role="alert" className="text-sm text-bad">
                {(feedQuery.error as Error).message}
              </p>
            ) : (feedQuery.data ?? []).length === 0 ? (
              <p className="text-sm text-ink-2">
                No feed recommendations yet. Search to discover tracks and albums.
              </p>
            ) : (
              (feedQuery.data ?? []).map((section) => {
                const visibleSectionTracks = section.tracks.filter(
                  (track) => !isTrackHidden(track),
                );
                return (
                  <section key={section.id} className="space-y-3">
                    <h2 className="text-ink">{section.title}</h2>

                    {visibleSectionTracks.length > 0 && (
                      <div className="tp-cols">
                        {visibleSectionTracks.map((track, idx) => (
                          <HomeRow
                            key={`${track.pluginId}:${track.id}:${idx}`}
                            track={track}
                            queue={visibleSectionTracks}
                          />
                        ))}
                      </div>
                    )}

                    {section.albums.length > 0 && (
                      <div className="tp-covers">
                        {section.albums.map((album) => (
                          <CoverCard
                            key={`${album.pluginId}:${album.id}`}
                            title={album.title}
                            subtitle={album.artists.join(', ')}
                            artworkUrl={album.artworkUrl}
                            fallback="disc"
                            onOpen={() => openAlbum(album.pluginId, album.id, album)}
                            loadTracks={loadAlbum(album)}
                          />
                        ))}
                      </div>
                    )}

                    {section.playlists.length > 0 && (
                      <div className="tp-covers">
                        {section.playlists.map((playlist) => (
                          <CoverCard
                            key={`${playlist.pluginId}:${playlist.id}`}
                            title={playlist.title}
                            subtitle={`${playlist.trackCount} tracks${playlist.owner ? `, ${playlist.owner}` : ''}`}
                            artworkUrl={playlist.artworkUrl}
                            fallback="list"
                            onOpen={() => setSelectedPlaylist(playlist)}
                            loadTracks={loadPlaylist(playlist)}
                          />
                        ))}
                      </div>
                    )}
                  </section>
                );
              })
            )}
          </div>
        )}
      </div>
    </PullToRefresh>
  );
}
