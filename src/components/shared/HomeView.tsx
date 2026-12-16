import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Check,
  Disc,
  Download,
  ListMusic,
  MoreVertical,
  Music2,
  Pause,
  Play,
  Radio,
  Settings,
  WifiOff,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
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
import { formatStreamQualityBadge } from './format';
import { PullToRefresh } from './PullToRefresh';
import { SelectMenu } from './SelectMenu';
import { SkeletonCard, SkeletonHero, SkeletonRow } from './Skeleton';
import { TrackRow } from './TrackRow';

const EQ_BAR_HEIGHTS = [42, 78, 56, 94, 68, 86, 48, 90, 62, 74] as const;

function HorizontalTrackStrip({
  tracks,
  currentTrackId,
  currentPluginId,
  onPlay,
}: {
  tracks: Track[];
  currentTrackId?: string;
  currentPluginId?: string;
  onPlay: (track: Track, queue: Track[]) => void;
}) {
  const openContextMenu = useNavigationStore((s) => s.openContextMenu);

  return (
    <div className="flex gap-3.5 overflow-x-auto pb-2">
      {tracks.map((track, idx) => {
        const isActive =
          currentTrackId === track.id && currentPluginId === track.pluginId;
        return (
          <div
            key={`${track.pluginId}:${track.id}:${idx}`}
            className={`cf-card v-glass-tile group flex w-40 shrink-0 flex-col rounded-[20px] p-3 text-left sm:w-44 ${
              isActive
                ? 'border-[rgba(var(--accent-rgb,228,190,120),0.46)] bg-[rgba(var(--accent-rgb,228,190,120),0.12)]'
                : ''
            }`}
          >
            <div className="relative mb-2.5 aspect-square w-full overflow-hidden rounded-[12px] border border-white/[0.09] bg-white/[0.06]">
              <button
                type="button"
                aria-label={`Play ${track.title}`}
                onClick={() => onPlay(track, tracks)}
                className="flex h-full w-full items-center justify-center"
              >
                {track.artworkUrl ? (
                  <Art
                    src={track.artworkUrl}
                    alt={track.title}
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                ) : (
                  <Music2 className="h-6 w-6 text-[#6D685E]" strokeWidth={1.5} />
                )}
              </button>
              <button
                type="button"
                aria-label={`Play ${track.title}`}
                onClick={() => onPlay(track, tracks)}
                className={`v-accent-btn absolute bottom-2 right-2 flex h-9 w-9 items-center justify-center rounded-full shadow-lg transition-all duration-200 ${
                  isActive
                    ? 'translate-y-0 opacity-100'
                    : 'translate-y-1 opacity-0 group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:translate-y-0 group-focus-within:opacity-100'
                }`}
              >
                <Play className="h-3.5 w-3.5 translate-x-0.5 fill-current" strokeWidth={1.5} />
              </button>
            </div>

            <div className="flex items-start justify-between gap-1">
              <button
                type="button"
                onClick={() => onPlay(track, tracks)}
                className="min-w-0 flex-1 text-left"
              >
                <p
                  className={`truncate text-sm font-semibold ${
                    isActive ? 'text-[var(--accent-gold,#E0BD7C)]' : 'text-[#F4F1EA]'
                  }`}
                >
                  {track.title}
                </p>
                <p className="truncate text-xs text-[#A09A8E]">
                  {track.artists.join(', ') || 'Unknown artist'}
                </p>
              </button>
              <button
                type="button"
                aria-label={`More options for ${track.title}`}
                onClick={() => openContextMenu(track)}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#6D685E] transition-colors hover:bg-white/[0.1] hover:text-[#F4F1EA]"
              >
                <MoreVertical className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Home discovery view in Visual Bento & Coverflow with Cinematic Spotlight, Quick Picks tiles, and Coverflow shelves. */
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
  const activeCatalogPlugin = useMemo(
    () => enabledCatalogs.find((p) => p.manifest.id === activeCatalogPluginId) ?? null,
    [enabledCatalogs, activeCatalogPluginId],
  );

  const currentTrack = usePlayerStore((s) => s.playback.currentTrack);
  const currentStream = usePlayerStore((s) => s.playback.currentStream);
  const isPlaying = usePlayerStore((s) => s.playback.status === 'playing');
  const queueLength = usePlayerStore((s) => s.playback.queue.length);
  const play = usePlayerStore((s) => s.play);
  const togglePlayPause = usePlayerStore((s) => s.togglePlayPause);
  const openNowPlaying = usePlayerStore((s) => s.openNowPlaying);

  const likedTracks = useLibraryStore((s) => s.likedTracks);
  const history = useLibraryStore((s) => s.history);
  const savedAlbums = useLibraryStore((s) => s.savedAlbums);

  const openAlbum = useNavigationStore((s) => s.openAlbum);
  const openContextMenu = useNavigationStore((s) => s.openContextMenu);
  const setActiveTab = useNavigationStore((s) => s.setActiveTab);

  const selectionMode = useSelectionStore((s) => s.selectionMode);
  const selectedByKey = useSelectionStore((s) => s.selectedByKey);
  const toggleTrackSelection = useSelectionStore((s) => s.toggleTrack);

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

  const currentQualityBadge = formatStreamQualityBadge(currentStream);

  const spotlightTrack = currentTrack ?? recentTracks[0] ?? null;
  const isSpotlightCurrent = Boolean(
    currentTrack &&
      spotlightTrack &&
      currentTrack.id === spotlightTrack.id &&
      currentTrack.pluginId === spotlightTrack.pluginId,
  );

  const handleSpotlightPrimaryAction = () => {
    if (!spotlightTrack) {
      setActiveTab('search');
      return;
    }
    if (isSpotlightCurrent) {
      void togglePlayPause();
    } else {
      void play(spotlightTrack, recentTracks.length > 0 ? recentTracks : undefined);
    }
  };

  const handlePlayAllQuickPicks = () => {
    if (recentTracks.length > 0) {
      void play(recentTracks[0], recentTracks);
    } else if (queueLength > 0) {
      void togglePlayPause();
    } else {
      setActiveTab('search');
    }
  };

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
      <div className="mx-auto max-w-5xl space-y-5 p-4 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setSelectedPlaylist(null)}
            className="v-glass-tile inline-flex min-h-[40px] items-center gap-2 rounded-full px-3.5 py-2 text-sm font-medium text-[#F4F1EA]"
          >
            <ArrowLeft className="h-4 w-4" strokeWidth={1.5} />
            <span>Back to Home</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <SelectTracksButton tracks={tracks} />
            <button
              type="button"
              disabled={tracks.length === 0}
              onClick={() => void play(tracks[0], tracks)}
              className="v-accent-btn inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold disabled:opacity-40"
            >
              <Play className="h-4 w-4 fill-current" strokeWidth={1.5} />
              <span>Play all</span>
            </button>
            <button
              type="button"
              disabled={tracks.length === 0}
              onClick={() =>
                void downloadPlaylist(selectedPlaylist, tracks, downloadQuality)
              }
              className="v-glass-tile inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 py-2 text-sm font-medium text-[#F4F1EA] disabled:opacity-40"
            >
              <Download className="h-4 w-4" strokeWidth={1.5} />
              <span>Download playlist</span>
            </button>
          </div>
        </div>

        <div className="v-glass-tile flex items-center gap-4 rounded-[20px] p-4">
          <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-[12px] border border-white/[0.1] bg-white/[0.06]">
            {selectedPlaylist.artworkUrl ? (
              <Art
                src={selectedPlaylist.artworkUrl}
                alt={selectedPlaylist.title}
                className="h-full w-full object-cover"
              />
            ) : (
              <ListMusic className="h-6 w-6 text-[var(--accent-gold,#E0BD7C)]" strokeWidth={1.5} />
            )}
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold text-[#F4F1EA]">
              {selectedPlaylist.title}
            </h2>
            <p className="truncate text-xs tabular-nums text-[#A09A8E]">
              {tracks.length || selectedPlaylist.trackCount} tracks
              {selectedPlaylist.owner ? ` · ${selectedPlaylist.owner}` : ''}
            </p>
          </div>
        </div>

        {playlistTracksQuery.isLoading ? (
          <SkeletonRow count={6} />
        ) : playlistTracksQuery.isError ? (
          <p className="rounded-[var(--r-row)] border border-[rgba(217,107,107,0.35)] bg-[rgba(217,107,107,0.1)] px-4 py-3 text-sm text-[#D96B6B]">
            {(playlistTracksQuery.error as Error).message}
          </p>
        ) : (
          <div className="v-glass-tile rounded-[20px] p-2">
            {tracks.map((track, idx) => (
              <TrackRow
                key={`${track.pluginId}:${track.id}:${idx}`}
                track={track}
                queue={tracks}
                index={idx}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <PullToRefresh onRefresh={handleRefreshHome}>
      <div className="mx-auto max-w-6xl space-y-8 p-4 md:p-6">
        {offlineMode && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[20px] border border-[rgba(212,163,89,0.35)] bg-[rgba(212,163,89,0.12)] px-4 py-3 text-xs text-[#F4F1EA]">
            <div className="flex items-center gap-2">
              <WifiOff className="h-4 w-4 shrink-0 text-[#D4A359]" strokeWidth={1.5} />
              <span>
                Offline-only mode is active. Network streaming is paused.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab('library')}
                className="rounded-full border border-white/[0.12] bg-white/[0.06] px-3 py-1.5 font-medium text-[#F4F1EA] transition-colors hover:bg-white/[0.12]"
              >
                Open Library
              </button>
              <button
                type="button"
                onClick={() => void setOfflineMode(false)}
                className="v-accent-btn rounded-full px-3 py-1.5 font-semibold"
              >
                Go online
              </button>
            </div>
          </div>
        )}

        {enabledCatalogs.length > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-medium text-[#A09A8E]">
              Catalog source
            </span>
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

        {/* Row 1 — Bento Hero */}
        <section aria-label="Spotlight" className="grid grid-cols-12 gap-3.5">
          {/* Left: Cinematic Hero Spotlight */}
          <div
            style={{
              backgroundImage:
                'linear-gradient(125deg, rgba(var(--accent-rgb, 228, 190, 120), 0.20), rgba(255,255,255,0.03) 68%)',
            }}
            className="v-glass-tile relative col-span-12 flex flex-col justify-between gap-5 overflow-hidden rounded-[24px] p-5 sm:flex-row sm:items-center lg:col-span-8"
          >
            {spotlightTrack ? (
              <>
                <div className="flex min-w-0 flex-1 items-center gap-5">
                  <button
                    type="button"
                    onClick={
                      isSpotlightCurrent
                        ? openNowPlaying
                        : handleSpotlightPrimaryAction
                    }
                    className="group relative flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-white/[0.14] bg-white/[0.06] shadow-[0_14px_32px_-12px_rgba(0,0,0,0.75)] sm:h-28 sm:w-28"
                  >
                    {spotlightTrack.artworkUrl ? (
                      <Art
                        src={spotlightTrack.artworkUrl}
                        alt={spotlightTrack.title}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                      />
                    ) : (
                      <Music2 className="h-8 w-8 text-[#6D685E]" strokeWidth={1.5} />
                    )}
                  </button>

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--accent-gold,#E0BD7C)]">
                        {isSpotlightCurrent
                          ? isPlaying
                            ? 'Now Playing'
                            : 'Paused'
                          : 'Hero Spotlight'}
                      </span>
                      {isSpotlightCurrent && currentQualityBadge && (
                        <span className="rounded-[6px] border border-[rgba(var(--accent-rgb,228,190,120),0.4)] bg-[rgba(var(--accent-rgb,228,190,120),0.15)] px-2 py-0.5 text-[10px] font-semibold tabular-nums text-[var(--accent-gold,#E0BD7C)]">
                          {currentQualityBadge}
                        </span>
                      )}
                    </div>

                    <h1 className="truncate text-xl font-bold tracking-tight text-[#F4F1EA] sm:text-2xl">
                      {spotlightTrack.title}
                    </h1>
                    <p className="truncate text-xs text-[#A09A8E] sm:text-sm">
                      {spotlightTrack.artists.join(', ') || 'Unknown artist'}
                      {spotlightTrack.album ? ` · ${spotlightTrack.album}` : ''}
                    </p>

                    <div className="flex flex-wrap items-center gap-2 pt-1.5">
                      <button
                        type="button"
                        aria-label={
                          isSpotlightCurrent
                            ? isPlaying
                              ? 'Pause playback'
                              : 'Resume playback'
                            : `Play ${spotlightTrack.title}`
                        }
                        onClick={handleSpotlightPrimaryAction}
                        className="v-accent-btn min-h-[38px] px-4 py-1.5 text-xs sm:text-sm"
                      >
                        {isSpotlightCurrent && isPlaying ? (
                          <>
                            <Pause className="h-4 w-4 fill-current" strokeWidth={1.5} />
                            <span>Pause</span>
                          </>
                        ) : (
                          <>
                            <Play className="h-4 w-4 translate-x-0.5 fill-current" strokeWidth={1.5} />
                            <span>{isSpotlightCurrent ? 'Resume' : 'Play'}</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={
                          currentTrack
                            ? openNowPlaying
                            : handlePlayAllQuickPicks
                        }
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-white/[0.14] bg-white/[0.06] px-3.5 py-1.5 text-xs font-medium text-[#F4F1EA] transition-colors hover:border-[rgba(var(--accent-rgb,228,190,120),0.4)] hover:bg-white/[0.11]"
                      >
                        <Radio className="h-3.5 w-3.5 text-[var(--accent-gold,#E0BD7C)]" strokeWidth={1.5} />
                        <span>{currentTrack ? 'Now Playing' : 'Start Radio'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex min-w-0 flex-1 items-center gap-5">
                <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-2xl border border-white/[0.12] bg-white/[0.06] sm:h-28 sm:w-28">
                  <Music2 className="h-8 w-8 text-[var(--accent-gold,#E0BD7C)]" strokeWidth={1.5} />
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--accent-gold,#E0BD7C)]">
                    Cueform Audio
                  </span>
                  <h1 className="truncate text-xl font-bold tracking-tight text-[#F4F1EA] sm:text-2xl">
                    Ready for lossless listening
                  </h1>
                  <p className="text-xs text-[#A09A8E] sm:text-sm">
                    Search your catalog or open your library to start a session
                  </p>
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setActiveTab('search')}
                      className="v-accent-btn min-h-[38px] px-4 py-1.5 text-xs sm:text-sm"
                    >
                      <Play className="h-4 w-4 translate-x-0.5 fill-current" strokeWidth={1.5} />
                      <span>Explore catalog</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Right: Live Session / Mix Bento Tile */}
          <div className="v-glass-tile col-span-12 flex flex-col justify-between gap-4 rounded-[24px] p-4 lg:col-span-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-0.5">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--accent-gold,#E0BD7C)]">
                  {isPlaying ? 'Live Session' : 'Session Mix'}
                </p>
                <p className="truncate text-sm font-semibold text-[#F4F1EA]">
                  {activeCatalogPlugin?.manifest.name ?? 'Local Library'}
                </p>
                <p className="text-xs tabular-nums text-[#A09A8E]">
                  {queueLength}{' '}
                  {queueLength === 1 ? 'track' : 'tracks'} in queue
                </p>
              </div>

              <div
                aria-hidden="true"
                className="flex h-9 shrink-0 items-end gap-1 rounded-xl border border-white/[0.08] bg-white/[0.04] px-2.5 py-2"
              >
                {EQ_BAR_HEIGHTS.map((height, idx) => (
                  <span
                    key={idx}
                    style={{
                      height: `${height}%`,
                      animationDelay: `${((idx * 0.13) % 0.7).toFixed(2)}s`,
                      animationDuration: `${(0.72 + (idx % 4) * 0.13).toFixed(2)}s`,
                    }}
                    className={`eq-bar w-1 rounded-full bg-[var(--accent-gold,#E0BD7C)] ${
                      !isPlaying ? 'eq-paused' : ''
                    }`}
                  />
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="truncate text-xs text-[#A09A8E]">
                {recentTracks.length > 0
                  ? `${recentTracks.length} quick picks ready`
                  : 'Queue & mix controls'}
              </span>
              <button
                type="button"
                disabled={recentTracks.length === 0 && queueLength === 0}
                onClick={handlePlayAllQuickPicks}
                className="v-accent-btn min-h-[34px] shrink-0 px-3.5 py-1.5 text-xs"
              >
                <Play className="h-3.5 w-3.5 translate-x-0.5 fill-current" strokeWidth={1.5} />
                <span>Play All</span>
              </button>
            </div>
          </div>
        </section>

        {/* Row 2 — Quick Picks Visual Art Tile Grid */}
        {recentTracks.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-[#F4F1EA]">
                Quick Picks
              </h2>
              <div className="flex items-center gap-2">
                <SelectTracksButton tracks={recentTracks} />
                <button
                  type="button"
                  onClick={() => void play(recentTracks[0], recentTracks)}
                  className="v-glass-tile inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[#F4F1EA]"
                >
                  <Play className="h-3.5 w-3.5 fill-current text-[var(--accent-gold,#E0BD7C)]" strokeWidth={1.5} />
                  <span>Play all</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {recentTracks.map((track, idx) => {
                const isActive =
                  currentTrack?.id === track.id &&
                  currentTrack?.pluginId === track.pluginId;
                const isSelected = Boolean(
                  selectedByKey[mediaKey(track.pluginId, track.id)],
                );
                const handleTileAction = () => {
                  if (selectionMode) {
                    toggleTrackSelection(track);
                  } else {
                    void play(track, recentTracks);
                  }
                };

                return (
                  <div
                    key={`${track.pluginId}:${track.id}:${idx}`}
                    className={`v-glass-tile group rounded-[20px] p-3 text-left ${
                      selectionMode && isSelected
                        ? 'border-[rgba(var(--accent-rgb,228,190,120),0.5)] bg-[rgba(var(--accent-rgb,228,190,120),0.14)]'
                        : isActive
                          ? 'border-[rgba(var(--accent-rgb,228,190,120),0.45)] bg-[rgba(var(--accent-rgb,228,190,120),0.11)]'
                          : ''
                    }`}
                  >
                    <div className="relative mb-2.5 aspect-square w-full overflow-hidden rounded-[14px] border border-white/[0.08] bg-white/[0.06]">
                      <button
                        type="button"
                        aria-label={
                          selectionMode
                            ? `Select ${track.title}`
                            : `Play ${track.title}`
                        }
                        onClick={handleTileAction}
                        className="flex h-full w-full items-center justify-center"
                      >
                        {track.artworkUrl ? (
                          <Art
                            src={track.artworkUrl}
                            alt={track.title}
                            loading="lazy"
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                          />
                        ) : (
                          <Music2 className="h-7 w-7 text-[#6D685E]" strokeWidth={1.5} />
                        )}
                      </button>

                      {selectionMode ? (
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full border ${
                            isSelected
                              ? 'border-[var(--accent-gold,#E0BD7C)] bg-[var(--accent-gold,#E0BD7C)] text-[#0B0D12]'
                              : 'border-white/[0.3] bg-black/50 text-transparent'
                          }`}
                        >
                          <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                        </span>
                      ) : (
                        <button
                          type="button"
                          aria-label={
                            isActive && isPlaying
                              ? `Pause ${track.title}`
                              : `Play ${track.title}`
                          }
                          onClick={() => {
                            if (isActive) {
                              void togglePlayPause();
                            } else {
                              void play(track, recentTracks);
                            }
                          }}
                          className={`v-accent-btn absolute bottom-2 right-2 flex h-9 w-9 items-center justify-center rounded-full shadow-lg transition-all duration-200 ${
                            isActive
                              ? 'translate-y-0 opacity-100'
                              : 'translate-y-1 opacity-0 group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:translate-y-0 group-focus-within:opacity-100'
                          }`}
                        >
                          {isActive && isPlaying ? (
                            <Pause className="h-3.5 w-3.5 fill-current" strokeWidth={1.5} />
                          ) : (
                            <Play className="h-3.5 w-3.5 translate-x-0.5 fill-current" strokeWidth={1.5} />
                          )}
                        </button>
                      )}
                    </div>

                    <div className="flex items-start justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={handleTileAction}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p
                          className={`truncate text-sm font-semibold ${
                            isActive
                              ? 'text-[var(--accent-gold,#E0BD7C)]'
                              : 'text-[#F4F1EA]'
                          }`}
                        >
                          {track.title}
                        </p>
                        <p className="truncate text-xs text-[#A09A8E]">
                          {track.artists.join(', ') || 'Unknown artist'}
                        </p>
                      </button>
                      <button
                        type="button"
                        aria-label={`More options for ${track.title}`}
                        onClick={() => openContextMenu(track)}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#6D685E] transition-colors hover:bg-white/[0.1] hover:text-[#F4F1EA]"
                      >
                        <MoreVertical className="h-4 w-4" strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Row 3 — Heavy Rotation Horizontal Coverflow Shelf */}
        {heavyRotationAlbums.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-base font-semibold text-[#F4F1EA]">
              Heavy rotation
            </h2>
            <div className="flex gap-3.5 overflow-x-auto pb-2">
              {heavyRotationAlbums.map((album) => (
                <button
                  key={`${album.pluginId}:${album.id}`}
                  type="button"
                  onClick={() => openAlbum(album.pluginId, album.id, album)}
                  className="cf-card v-glass-tile group flex w-40 shrink-0 flex-col rounded-[20px] p-3 text-left sm:w-44"
                >
                  <div className="mb-2.5 flex aspect-square w-full items-center justify-center overflow-hidden rounded-[12px] border border-white/[0.08] bg-white/[0.06]">
                    {album.artworkUrl ? (
                      <Art
                        src={album.artworkUrl}
                        alt={album.title}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <Disc className="h-7 w-7 text-[#6D685E]" strokeWidth={1.5} />
                    )}
                  </div>
                  <p className="truncate text-sm font-semibold text-[#F4F1EA]">
                    {album.title}
                  </p>
                  <p className="truncate text-xs text-[#A09A8E]">
                    {album.artists.join(', ')}
                  </p>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Catalog Feed & Playlists */}
        {!activeCatalogPluginId ? (
          <div className="v-glass-tile rounded-[24px] border-dashed p-8 text-center">
            <Music2 className="mx-auto mb-2 h-6 w-6 text-[#6D685E]" strokeWidth={1.5} />
            <p className="text-sm font-medium text-[#F4F1EA]">
              No catalog plugin enabled
            </p>
            <p className="mt-1 text-xs text-[#A09A8E]">
              Enable a catalog plugin in Settings to load personalized albums and tracks
            </p>
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className="v-accent-btn mt-4 inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold"
            >
              <Settings className="h-4 w-4" strokeWidth={1.5} />
              <span>Open settings</span>
            </button>
          </div>
        ) : (
          <div className="space-y-8">
            {(userPlaylistsQuery.data ?? []).length > 0 && (
              <section className="space-y-3">
                <h2 className="text-base font-semibold text-[#F4F1EA]">
                  Catalog playlists
                </h2>
                <div className="flex gap-3.5 overflow-x-auto pb-2">
                  {(userPlaylistsQuery.data ?? []).map((playlist) => (
                    <button
                      key={`${playlist.pluginId}:${playlist.id}`}
                      type="button"
                      onClick={() => setSelectedPlaylist(playlist)}
                      className="cf-card v-glass-tile group flex w-40 shrink-0 flex-col rounded-[20px] p-3 text-left sm:w-44"
                    >
                      <div className="mb-2.5 flex aspect-square w-full items-center justify-center overflow-hidden rounded-[12px] border border-white/[0.08] bg-white/[0.06]">
                        {playlist.artworkUrl ? (
                          <Art
                            src={playlist.artworkUrl}
                            alt={playlist.title}
                            loading="lazy"
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                          />
                        ) : (
                          <ListMusic className="h-6 w-6 text-[var(--accent-gold,#E0BD7C)]" strokeWidth={1.5} />
                        )}
                      </div>
                      <p className="truncate text-sm font-semibold text-[#F4F1EA]">
                        {playlist.title}
                      </p>
                      <p className="truncate text-xs tabular-nums text-[#A09A8E]">
                        {playlist.trackCount} tracks
                      </p>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {feedQuery.isLoading ? (
              <div className="space-y-4">
                <SkeletonHero />
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                  <SkeletonCard count={4} />
                </div>
              </div>
            ) : feedQuery.isError ? (
              <p className="rounded-[var(--r-row)] border border-[rgba(217,107,107,0.35)] bg-[rgba(217,107,107,0.1)] px-4 py-3 text-sm text-[#D96B6B]">
                {(feedQuery.error as Error).message}
              </p>
            ) : (feedQuery.data ?? []).length === 0 ? (
              <p className="text-sm text-[#A09A8E]">
                No feed recommendations yet. Search to discover tracks and albums.
              </p>
            ) : (
              (feedQuery.data ?? []).map((section) => {
                const visibleSectionTracks = section.tracks.filter(
                  (track) => !isTrackHidden(track),
                );
                return (
                  <section key={section.id} className="space-y-3">
                    <h2 className="text-base font-semibold text-[#F4F1EA]">
                      {section.title}
                    </h2>

                    {visibleSectionTracks.length > 0 && (
                      <HorizontalTrackStrip
                        tracks={visibleSectionTracks}
                        currentTrackId={currentTrack?.id}
                        currentPluginId={currentTrack?.pluginId}
                        onPlay={(track, queue) => void play(track, queue)}
                      />
                    )}

                    {section.albums.length > 0 && (
                      <div className="flex gap-3.5 overflow-x-auto pb-2">
                        {section.albums.map((album) => (
                          <button
                            key={`${album.pluginId}:${album.id}`}
                            type="button"
                            onClick={() => openAlbum(album.pluginId, album.id, album)}
                            className="cf-card v-glass-tile group flex w-40 shrink-0 flex-col rounded-[20px] p-3 text-left sm:w-44"
                          >
                            <div className="mb-2.5 flex aspect-square w-full items-center justify-center overflow-hidden rounded-[12px] border border-white/[0.08] bg-white/[0.06]">
                              {album.artworkUrl ? (
                                <Art
                                  src={album.artworkUrl}
                                  alt={album.title}
                                  loading="lazy"
                                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                                />
                              ) : (
                                <Disc className="h-7 w-7 text-[#6D685E]" strokeWidth={1.5} />
                              )}
                            </div>
                            <p className="truncate text-sm font-semibold text-[#F4F1EA]">
                              {album.title}
                            </p>
                            <p className="truncate text-xs text-[#A09A8E]">
                              {album.artists.join(', ')}
                            </p>
                          </button>
                        ))}
                      </div>
                    )}

                    {section.playlists.length > 0 && (
                      <div className="flex gap-3.5 overflow-x-auto pb-2">
                        {section.playlists.map((playlist) => (
                          <button
                            key={`${playlist.pluginId}:${playlist.id}`}
                            type="button"
                            onClick={() => setSelectedPlaylist(playlist)}
                            className="cf-card v-glass-tile group flex w-40 shrink-0 flex-col rounded-[20px] p-3 text-left sm:w-44"
                          >
                            <div className="mb-2.5 flex aspect-square w-full items-center justify-center overflow-hidden rounded-[12px] border border-white/[0.08] bg-white/[0.06]">
                              {playlist.artworkUrl ? (
                                <Art
                                  src={playlist.artworkUrl}
                                  alt={playlist.title}
                                  loading="lazy"
                                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                                />
                              ) : (
                                <ListMusic className="h-7 w-7 text-[var(--accent-gold,#E0BD7C)]" strokeWidth={1.5} />
                              )}
                            </div>
                            <p className="truncate text-sm font-semibold text-[#F4F1EA]">
                              {playlist.title}
                            </p>
                            <p className="truncate text-xs tabular-nums text-[#A09A8E]">
                              {playlist.trackCount} tracks
                              {playlist.owner ? ` · ${playlist.owner}` : ''}
                            </p>
                          </button>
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
