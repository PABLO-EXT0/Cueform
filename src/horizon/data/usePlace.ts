import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getAlbum,
  getArtist,
  getHomeFeed,
  getPlaylistTracks,
  getUserPlaylists,
  getUserPlaylistTracks,
  isTauriRuntime,
  searchCatalog,
} from '../../services/tauri';
import { useDownloadStore } from '../../stores/useDownloadStore';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { usePluginStore } from '../../stores/usePluginStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { toErrorMessage } from '../../stores/utils';
import { queryClient } from '../../services/queryClient';
import type { Album, Artist, Track } from '../../types';
import { trackKey } from '../lands';
import { type PlaceRef, useHorizon } from '../store';
import type { Place } from '../types';
import {
  albumEntries,
  albumEntry,
  allEntries,
  artistEntries,
  artistEntry,
  feedEntries,
  keepOnly,
  playlistEntry,
  searchEntries,
  signFirst,
  trackEntries,
  uniqueKeys,
} from './places';
import { useHeard } from './heard';

const SEARCH_PAUSE_MS = 250;

const errorOf = (error: unknown): string | undefined => (error ? toErrorMessage(error) : undefined);

function sameTrack(a: Track, b: Track): boolean {
  return (
    a === b ||
    (a.pluginId === b.pluginId &&
      a.id === b.id &&
      a.title === b.title &&
      a.album === b.album &&
      a.artworkUrl === b.artworkUrl &&
      a.durationMs === b.durationMs &&
      a.artists.join('|') === b.artists.join('|'))
  );
}

/** Nothing is there yet and it is being asked for, also again after an error. */
const waiting = (query: { data: unknown; isFetching: boolean }): boolean => query.data === undefined && query.isFetching;

/** What a place reads from the network, by the start of its query key. Empty for what is on the device. */
function askedFor(ref: PlaceRef): string[][] {
  switch (ref.kind) {
    case 'all':
      return [['homeFeed']];
    case 'new':
      return [['homeFeed'], ['userPlaylists']];
    case 'catalog':
      return [['playlistTracks', ref.playlist.pluginId, ref.playlist.id]];
    case 'album':
      return [['album', ref.pluginId, ref.albumId]];
    case 'artist':
      return [['artist', ref.pluginId, ref.artistId]];
    case 'playlist':
      return [['userPlaylistTracks', ref.id]];
    default:
      return [];
  }
}

/** Asks again for what a place shows, or for what is being searched. */
export async function lookAgain(ref: PlaceRef, searching: boolean): Promise<void> {
  const keys = searching ? [['searchCatalog']] : askedFor(ref);
  await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}

/** Keeps the old list while it holds the same songs, so the place does not change on every poll. */
function useSteadyTracks(tracks: Track[]): Track[] {
  const kept = useRef(tracks);
  const same =
    kept.current.length === tracks.length && tracks.every((t, i) => sameTrack(kept.current[i], t));
  if (!same) kept.current = tracks;
  return kept.current;
}

/** The album, artist and catalog playlist that are open: same keys as their screens. */
function useOpenDetail(ref: PlaceRef, enabled: boolean) {
  const album = ref.kind === 'album' ? ref : null;
  const artist = ref.kind === 'artist' ? ref : null;
  const catalog = ref.kind === 'catalog' ? ref.playlist : null;

  const albumQuery = useQuery({
    queryKey: ['album', album?.pluginId, album?.albumId],
    queryFn: () => getAlbum(album!.pluginId, album!.albumId),
    enabled: enabled && album !== null,
  });
  const artistQuery = useQuery({
    queryKey: ['artist', artist?.pluginId, artist?.artistId],
    queryFn: () => getArtist(artist!.pluginId, artist!.artistId),
    enabled: enabled && artist !== null,
  });
  const catalogQuery = useQuery({
    queryKey: ['playlistTracks', catalog?.pluginId, catalog?.id],
    queryFn: () => getPlaylistTracks(catalog!.pluginId, catalog!.id),
    enabled: enabled && catalog !== null,
  });
  return { albumQuery, artistQuery, catalogQuery };
}

/** The place that is open, or what the search found. */
export function usePlace(): Place {
  const ref = useHorizon((s) => s.place);
  const searching = useHorizon((s) => s.searching);
  const rawQuery = useHorizon((s) => s.query);
  const hidden = useSettingsStore((s) => s.isTrackHidden);
  const offline = useSettingsStore((s) => s.offlineMode);
  const activeCatalogPluginId = usePluginStore((s) => s.activeCatalogPluginId);
  const likedTracks = useLibraryStore((s) => s.likedTracks);
  const savedAlbums = useLibraryStore((s) => s.savedAlbums);
  const savedArtists = useLibraryStore((s) => s.savedArtists);
  const downloads = useDownloadStore((s) => s.downloads);
  const currentTrack = usePlayerStore((s) => s.playback.currentTrack);
  const heard = useHeard();

  const canCatalog = isTauriRuntime() && Boolean(activeCatalogPluginId);
  const plugin = activeCatalogPluginId ?? undefined;

  // Search: the text waits 250 ms before the catalog is asked.
  const q = searching ? rawQuery.trim() : '';
  const searchActive = q !== '';
  const [asked, setAsked] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setAsked(q), SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [q]);

  const searchQuery = useQuery({
    queryKey: ['searchCatalog', activeCatalogPluginId, asked, 'all'],
    queryFn: () => searchCatalog(plugin, asked, 'all'),
    enabled: canCatalog && searchActive && asked === q,
  });

  const kind = ref.kind;
  const feedQuery = useQuery({
    queryKey: ['homeFeed', activeCatalogPluginId],
    queryFn: () => getHomeFeed(plugin),
    enabled: canCatalog && (kind === 'new' || kind === 'all'),
  });
  const userPlaylistsQuery = useQuery({
    queryKey: ['userPlaylists', activeCatalogPluginId],
    queryFn: () => getUserPlaylists(plugin),
    enabled: canCatalog && kind === 'new',
  });

  const ownId = ref.kind === 'playlist' ? ref.id : '';
  const ownQuery = useQuery({
    queryKey: ['userPlaylistTracks', ownId],
    queryFn: () => getUserPlaylistTracks(ownId),
    enabled: isTauriRuntime() && ownId !== '',
  });

  const { albumQuery, artistQuery, catalogQuery } = useOpenDetail(ref, isTauriRuntime());

  // Songs: what is heard, liked and downloaded, and the playing one.
  const playingNow = useSteadyTracks(currentTrack ? [currentTrack] : []);
  const completed = useSteadyTracks(
    useMemo(
      () =>
        downloads
          .filter((d) => d.status === 'completed')
          .sort((a, b) => b.downloadedAt - a.downloadedAt)
          .map((d) => d.track),
      [downloads],
    ),
  );
  const downloadedKeys = useMemo(() => new Set(completed.map((t) => trackKey(t))), [completed]);
  const playing = useMemo(
    () => playingNow.find((t) => !hidden(t)) ?? null,
    [playingNow, hidden],
  );
  const heardVisible = useMemo(() => heard.filter((h) => !hidden(h.track)), [heard, hidden]);
  const likedVisible = useMemo(() => likedTracks.filter((t) => !hidden(t)), [likedTracks, hidden]);
  const downloadedVisible = useMemo(() => completed.filter((t) => !hidden(t)), [completed, hidden]);
  const library = useMemo(
    () => allEntries(heardVisible, likedVisible, downloadedVisible, playing, Date.now()),
    [heardVisible, likedVisible, downloadedVisible, playing],
  );

  const place = useMemo((): Place => {
    const visible = (tracks: Track[] | undefined) => (tracks ?? []).filter((t) => !hidden(t));
    const feedLoading = waiting(feedQuery);
    const feedError = errorOf(feedQuery.error);

    if (searchActive) {
      const result = asked === q ? (searchQuery.data ?? null) : null;
      return {
        id: 'search',
        title: 'Search',
        entries: searchEntries(q, library, result, hidden),
        loading: canCatalog && (asked !== q || waiting(searchQuery)),
        error: asked === q ? errorOf(searchQuery.error) : undefined,
        empty: `Nothing called “${q}” was found`,
      };
    }

    switch (ref.kind) {
      case 'all': {
        // A new install has no history yet: show the feed rather than an empty land.
        const useFeed = library.length === 0;
        return {
          id: 'all',
          title: 'All',
          entries: useFeed ? feedEntries(feedQuery.data ?? [], hidden) : library,
          loading: useFeed && feedLoading,
          error: useFeed ? feedError : undefined,
          empty: activeCatalogPluginId ? 'Nothing here yet. Search for a song to start' : 'Turn on a catalog plugin to find music',
        };
      }
      case 'new':
        return {
          id: 'new',
          title: 'New',
          entries: uniqueKeys([
            ...signFirst((userPlaylistsQuery.data ?? []).map(playlistEntry), 'Your playlists'),
            ...feedEntries(feedQuery.data ?? [], hidden),
          ]),
          loading: canCatalog && (feedLoading || waiting(userPlaylistsQuery)),
          error: feedError ?? errorOf(userPlaylistsQuery.error),
          empty: 'Turn on a catalog plugin to find new music',
        };
      case 'liked':
        return {
          id: 'liked',
          title: 'Liked',
          entries: trackEntries(likedVisible),
          loading: false,
          empty: 'Songs you like stand here',
        };
      case 'downloads':
        return {
          id: 'downloads',
          title: 'Downloads',
          entries: trackEntries(downloadedVisible),
          loading: false,
          empty: 'Downloaded songs stand here',
        };
      case 'albums':
        return {
          id: 'albums',
          title: 'Albums',
          entries: uniqueKeys([
            ...signFirst(savedAlbums.map((a) => albumEntry(a, true)), 'Albums'),
            ...signFirst(savedArtists.map((a) => artistEntry(a)), 'Artists'),
          ]),
          loading: false,
          empty: 'Albums and artists you save stand here',
        };
      case 'playlist':
        return {
          id: `playlist:${ref.id}`,
          title: ref.title,
          entries: trackEntries(visible(ownQuery.data)),
          loading: waiting(ownQuery),
          error: errorOf(ownQuery.error),
          empty: 'This playlist has no songs yet',
        };
      case 'catalog':
        return {
          id: `catalog:${ref.playlist.pluginId}:${ref.playlist.id}`,
          title: ref.playlist.title,
          entries: trackEntries(visible(catalogQuery.data)),
          loading: waiting(catalogQuery),
          error: errorOf(catalogQuery.error),
          empty: 'This playlist has no songs yet',
        };
      case 'album': {
        const data = albumQuery.data;
        return {
          id: `album:${ref.pluginId}:${ref.albumId}`,
          title: data?.album.title ?? ref.album?.title ?? '',
          entries: albumEntries(visible(data?.tracks)),
          loading: waiting(albumQuery),
          error: errorOf(albumQuery.error),
          empty: 'This album has no songs',
        };
      }
      case 'artist': {
        const data = artistQuery.data;
        return {
          id: `artist:${ref.pluginId}:${ref.artistId}`,
          title: data?.artist.name ?? ref.artist?.name ?? '',
          entries: data
            ? artistEntries({ ...data, topTracks: visible(data.topTracks) })
            : [],
          loading: waiting(artistQuery),
          error: errorOf(artistQuery.error),
          empty: 'This artist has no songs yet',
        };
      }
    }
  }, [
    searchActive,
    q,
    asked,
    searchQuery.data,
    searchQuery.isFetching,
    searchQuery.error,
    canCatalog,
    activeCatalogPluginId,
    library,
    hidden,
    ref,
    kind,
    feedQuery.data,
    feedQuery.isFetching,
    feedQuery.error,
    userPlaylistsQuery.data,
    userPlaylistsQuery.isFetching,
    userPlaylistsQuery.error,
    likedVisible,
    downloadedVisible,
    savedAlbums,
    savedArtists,
    ownQuery.data,
    ownQuery.isFetching,
    ownQuery.error,
    albumQuery.data,
    albumQuery.isFetching,
    albumQuery.error,
    artistQuery.data,
    artistQuery.isFetching,
    artistQuery.error,
    catalogQuery.data,
    catalogQuery.isFetching,
    catalogQuery.error,
  ]);

  // Offline: only songs that are downloaded stay, in every place.
  return useMemo((): Place => {
    if (!offline) return place;
    return {
      ...place,
      entries: keepOnly(place.entries, (e) => e.item.type === 'track' && downloadedKeys.has(trackKey(e.item.track))),
      // What the network says does not matter now.
      error: undefined,
      empty: 'You are offline, and nothing here is downloaded',
    };
  }, [place, offline, downloadedKeys]);
}

/** Names along the top: All, New, Liked, playlists, Albums, Downloads. Empty ones are left out. */
export function usePlaceNames(): { ref: PlaceRef; title: string }[] {
  const activeCatalogPluginId = usePluginStore((s) => s.activeCatalogPluginId);
  const offline = useSettingsStore((s) => s.offlineMode);
  const likedCount = useLibraryStore((s) => s.likedTracks.length);
  const userPlaylists = useLibraryStore((s) => s.userPlaylists);
  const albumCount = useLibraryStore((s) => s.savedAlbums.length + s.savedArtists.length);
  const downloadCount = useDownloadStore((s) => s.completedCount);

  return useMemo(() => {
    const names: { ref: PlaceRef; title: string }[] = [{ ref: { kind: 'all' }, title: 'All' }];
    if (activeCatalogPluginId && !offline) names.push({ ref: { kind: 'new' }, title: 'New' });
    if (likedCount > 0) names.push({ ref: { kind: 'liked' }, title: 'Liked' });
    const byChange = [...userPlaylists].sort((a, b) => b.updatedAt - a.updatedAt);
    for (const p of byChange) {
      names.push({ ref: { kind: 'playlist', id: p.id, title: p.title }, title: p.title });
    }
    if (albumCount > 0) names.push({ ref: { kind: 'albums' }, title: 'Albums' });
    if (downloadCount > 0) names.push({ ref: { kind: 'downloads' }, title: 'Downloads' });
    return names;
  }, [activeCatalogPluginId, offline, likedCount, userPlaylists, albumCount, downloadCount]);
}

const songsText = (n: number): string => `${n} ${n === 1 ? 'song' : 'songs'}`;

/** The album or artist that is open, also when it was opened by its number only. */
export function useOpened(): { album?: Album; artist?: Artist } {
  const ref = useHorizon((s) => s.place);
  const { albumQuery, artistQuery } = useOpenDetail(ref, false);
  return {
    album: ref.kind === 'album' ? (albumQuery.data?.album ?? ref.album) : undefined,
    artist: ref.kind === 'artist' ? (artistQuery.data?.artist ?? ref.artist) : undefined,
  };
}

/** Heading of an album, artist or catalog playlist: "Glass Meridian" and "Halden Row, 2024, 10 songs". */
export function usePlaceHeading(): { title: string; sub: string } {
  const ref = useHorizon((s) => s.place);
  const { albumQuery, artistQuery } = useOpenDetail(ref, false);

  switch (ref.kind) {
    case 'album': {
      const data = albumQuery.data;
      const album = data?.album ?? ref.album;
      const count = data ? data.tracks.length : album?.trackCount;
      return {
        title: album?.title ?? '',
        sub: [
          album?.artists.join(', '),
          album?.releaseYear ? String(album.releaseYear) : '',
          count ? songsText(count) : '',
        ]
          .filter(Boolean)
          .join(', '),
      };
    }
    case 'artist': {
      const artist = artistQuery.data?.artist ?? ref.artist;
      const followers =
        artist?.followers !== undefined ? `, ${artist.followers.toLocaleString()} followers` : '';
      return { title: artist?.name ?? '', sub: `Artist${followers}` };
    }
    case 'catalog': {
      const playlist = ref.playlist;
      return {
        title: playlist.title,
        sub: [playlist.owner ?? '', songsText(playlist.trackCount)].filter(Boolean).join(', '),
      };
    }
    default:
      return { title: '', sub: '' };
  }
}
