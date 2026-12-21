import type { Album, Playlist, PlaybackState, SleepTimerState, Track, UserPlaylist } from '../types';
import { ALBUMS, artFor, LYRICS, QUEUE } from './mockData';

/**
 * Dev-only fixture host for the local app (`?localMock=1`): fakes the Tauri IPC bridge with an
 * in-memory library and player so every screen can be screenshotted in a desktop browser.
 * Every entry point checks `import.meta.env.DEV`, so production builds never include it.
 */
export function localMockRequested(): boolean {
  if (!import.meta.env.DEV || typeof window === 'undefined') {
    return false;
  }
  return new URLSearchParams(window.location.search).get('localMock') === '1';
}

const withArt = (t: Track): Track => ({ ...t, artworkUrl: artFor(t.title), albumId: `album:${t.album ?? ''}` });

type Args = Record<string, unknown>;

export function installLocalMock(): void {
  if (!import.meta.env.DEV) {
    return;
  }
  const tracks = QUEUE.map(withArt);
  const albums: Album[] = ALBUMS.map((a) => ({ ...a, artworkUrl: artFor(a.title), trackCount: 10, releaseYear: 2024 }));
  const playlists: Playlist[] = ['Late night drive', 'Focus', 'Sunday slow', 'Gym'].map((title, i) => ({
    id: `pl${i}`,
    pluginId: 'mock',
    title,
    trackCount: 12 + i * 5,
    artworkUrl: artFor(title),
  }));
  const userPlaylists: UserPlaylist[] = playlists.slice(0, 3).map((p) => ({
    id: p.id,
    title: p.title,
    trackCount: p.trackCount,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }));
  let liked: Track[] = [tracks[1], tracks[4], tracks[6]];
  let search = ['halden row', 'low season', 'static bloom'];

  let state: PlaybackState = {
    status: 'playing',
    currentTrack: tracks[1],
    currentStream: { url: 'mock://stream', mimeType: 'audio/mp4', bitrate: 256, resolverPluginId: 'mock' },
    positionMs: 84_000,
    durationMs: tracks[1].durationMs,
    volume: 0.7,
    shuffle: false,
    repeatMode: 'off',
    queue: tracks,
    queueIndex: 1,
  };
  // Playback time runs for real so moving parts can be watched.
  let stamp = Date.now();
  let sleepAt: number | null = null;
  let sleepMode: SleepTimerState['mode'] = 'off';
  const advance = () => {
    const now = Date.now();
    if (state.status === 'playing') {
      state = { ...state, positionMs: state.positionMs + now - stamp };
      if (state.positionMs >= state.durationMs) {
        if ((state.queueIndex ?? 0) + 1 < state.queue.length) setCurrent((state.queueIndex ?? 0) + 1);
        else state = { ...state, status: 'paused', positionMs: state.durationMs };
      }
    }
    stamp = now;
  };
  const sleepState = (): SleepTimerState => ({
    mode: sleepMode,
    remainingSeconds: sleepAt === null ? undefined : Math.max(0, Math.round((sleepAt - Date.now()) / 1000)),
  });
  const songsOf = (album: string) => tracks.filter((t) => t.album === album);
  const setCurrent = (i: number) => {
    const t = state.queue[i];
    state = { ...state, queueIndex: i, currentTrack: t, durationMs: t?.durationMs ?? 0, positionMs: 0, status: 'playing' };
  };

  const handlers: Record<string, (a: Args) => unknown> = {
    get_playback_state: () => state,
    toggle_play_pause: () => (state = { ...state, status: state.status === 'playing' ? 'paused' : 'playing' }),
    next_track: () => {
      setCurrent(Math.min(state.queue.length - 1, (state.queueIndex ?? 0) + 1));
      return state;
    },
    prev_track: () => {
      setCurrent(Math.max(0, (state.queueIndex ?? 0) - 1));
      return state;
    },
    seek_to: (a) => (state = { ...state, positionMs: Number(a.positionMs) }),
    set_volume: (a) => (state = { ...state, volume: Number(a.volume) }),
    set_repeat_mode: (a) => (state = { ...state, repeatMode: a.repeatMode as PlaybackState['repeatMode'] }),
    toggle_shuffle: () => (state = { ...state, shuffle: !state.shuffle }),
    play_track: (a) => {
      const t = a.track as Track;
      if (a.queue) state = { ...state, queue: a.queue as Track[] };
      let i = state.queue.findIndex((q) => q.id === t.id);
      if (i < 0) {
        state = { ...state, queue: [...state.queue, t] };
        i = state.queue.length - 1;
      }
      setCurrent(i);
      return state;
    },
    enqueue_track: (a) => (state = { ...state, queue: [...state.queue, a.track as Track] }),
    play_next: (a) => {
      const at = (state.queueIndex ?? -1) + 1;
      const q = [...state.queue];
      q.splice(at, 0, a.track as Track);
      return (state = { ...state, queue: q });
    },
    remove_from_queue: (a) => {
      const i = Number(a.index);
      const q = state.queue.filter((_, k) => k !== i);
      const cur = state.queueIndex ?? 0;
      return (state = { ...state, queue: q, queueIndex: i < cur ? cur - 1 : cur });
    },
    reorder_queue: (a) => {
      const from = Number(a.fromIndex);
      const to = Number(a.toIndex);
      const cur = state.currentTrack;
      const q = [...state.queue];
      const [m] = q.splice(from, 1);
      q.splice(to, 0, m);
      return (state = { ...state, queue: q, queueIndex: cur ? q.findIndex((t) => t.id === cur.id) : state.queueIndex });
    },
    clear_queue: () => (state = { ...state, queue: [], queueIndex: undefined, currentTrack: undefined, status: 'idle' }),
    enqueue_tracks: (a) => (state = { ...state, queue: [...state.queue, ...(a.tracks as Track[])] }),
    play_next_tracks: (a) => {
      const q = [...state.queue];
      q.splice((state.queueIndex ?? -1) + 1, 0, ...(a.tracks as Track[]));
      return (state = { ...state, queue: q });
    },
    get_sleep_timer: sleepState,
    set_sleep_timer: (a) => {
      sleepMode = a.mode as SleepTimerState['mode'];
      sleepAt = typeof sleepMode === 'object' ? Date.now() + sleepMode.minutes * 60_000 : null;
      return sleepState();
    },
    get_album: (a) => {
      const album = albums.find((x) => x.id === a.albumId || `album:${x.title}` === a.albumId) ?? albums[0];
      return { album, tracks: [...songsOf(album.title), ...tracks.filter((t) => t.album !== album.title).slice(0, 5)] };
    },
    get_artist: (a) => ({
      artist: { id: String(a.artistId), pluginId: 'mock', name: 'Halden Row', artworkUrl: artFor('Halden Row') },
      topTracks: tracks.slice(0, 6),
      albums: albums.slice(0, 4),
      singles: albums.slice(4),
    }),
    list_plugins: () =>
      (
        [
          ['mock', 'Mock Catalog', 'Finds songs, albums and artists', ['catalog', 'playlist_import']],
          ['mock-audio', 'Mock Audio', 'Gets the audio for a song', ['stream_resolver']],
          ['mock-lyrics', 'Mock Lyrics', 'Looks up timed words', ['lyrics']],
          ['mock-scrobble', 'Mock Scrobbler', 'Keeps a record of what you play', ['scrobbler']],
        ] as const
      ).map(([id, name, description, capabilities]) => ({
        manifest: { id, name, version: '1.0.0', description, author: 'dev', capabilities },
        enabled: id !== 'mock-scrobble',
        isDefaultResolver: id === 'mock-audio',
      })),
    get_home_feed: () => [
      { id: 'quick', title: 'Jump back in', tracks: tracks.slice(0, 8), albums: [], playlists: [] },
      { id: 'albums', title: 'Albums for you', tracks: [], albums, playlists: [] },
      { id: 'mixes', title: 'Mixes', tracks: [], albums: [], playlists },
    ],
    get_user_playlists: () => playlists,
    list_liked_tracks: () => liked,
    list_history: () => tracks.slice(2, 8),
    list_saved_albums: () => albums.slice(0, 4),
    list_saved_artists: () => [],
    list_user_playlists_local: () => userPlaylists,
    list_search_history: () => search,
    add_search_history: (a) => {
      search = [String(a.query), ...search.filter((s) => s !== a.query)].slice(0, 10);
      return null;
    },
    clear_search_history: () => {
      search = [];
      return null;
    },
    get_search_suggestions: () => [],
    search_catalog: (a) => {
      const q = String(a.query).toLowerCase();
      const hit = tracks.filter((t) => `${t.title} ${t.artists.join(' ')} ${t.album}`.toLowerCase().includes(q));
      return { tracks: hit, albums: albums.filter((x) => x.title.toLowerCase().includes(q)), artists: [], playlists: [] };
    },
    toggle_like_track: (a) => {
      const t = a.track as Track;
      const on = liked.some((l) => l.id === t.id);
      liked = on ? liked.filter((l) => l.id !== t.id) : [t, ...liked];
      return !on;
    },
    create_user_playlist: (a) => {
      const p: UserPlaylist = { id: `u${userPlaylists.length}`, title: String(a.title), trackCount: 0, createdAt: Date.now(), updatedAt: Date.now() };
      userPlaylists.unshift(p);
      return p;
    },
    add_track_to_user_playlist: () => null,
    list_downloads: () => [],
    list_offline_playlists: () => [],
    check_for_update: () => ({ available: false, currentVersion: '0.1.0', platform: 'dev' }),
    list_audio_output_devices: () => [],
    get_cloud_sync_status: () => ({ configured: false }),
    get_cache_stats: () => ({ songCacheBytes: 0, songCacheLimitMb: 512, imageCacheBytes: 0, imageCacheLimitMb: 128 }),
    get_storage_stats: () => ({ totalBytes: 0, downloadedTracks: 0, cachedTracks: 0 }),
    get_track_lyrics: (a) => {
      const id = String((a.track as Track | undefined)?.id ?? a.trackId ?? '');
      return {
        trackId: id,
        synced: true,
        source: 'mock',
        lines: LYRICS.map((text, i) => ({ timeMs: 9_000 + i * 6_200, text })),
      };
    },
    remote_status: () => ({ enabled: false }),
  };

  const w = window as unknown as Record<string, unknown>;
  let cb = 1;
  w.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
    transformCallback: () => cb++,
    unregisterCallback: () => {},
    convertFileSrc: (p: string) => p,
    invoke: (cmd: string, args: Args = {}) => {
      const h = handlers[cmd];
      advance();
      if (h) return Promise.resolve(JSON.parse(JSON.stringify(h(args))));
      if (cmd.startsWith('plugin:event|')) return Promise.resolve(cb++);
      if (cmd.startsWith('list_') || cmd.startsWith('get_user')) return Promise.resolve([]);
      return Promise.resolve(null);
    },
  };
  w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
}
