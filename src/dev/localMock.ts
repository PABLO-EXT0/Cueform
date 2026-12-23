import type { Album, Artist, DownloadItem, PlaybackState, Playlist, SearchResult, SleepTimerState, Track, UserPlaylist } from '../types';
import type { ScoreData } from '../horizon/types';
import {
  bigTracks,
  CATALOG,
  DOWNLOADED_IDS,
  FAILED_ID,
  LATE_SCORE_ID,
  LIBRARY,
  LIKED_IDS,
  libraryAlbums,
  LYRIC_START_MS,
  LYRIC_STEP_MS,
  NO_SCORE_IDS,
  PLAYLISTS,
  type PlaylistDef,
  QUEUE_IDS,
  RUNNING_IDS,
  scoreOf,
  wordsOf,
} from './mockData';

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

export interface LocalMockOptions {
  /** `full`: the mockup's 24 songs. `big`: 3,000 more heard songs. `empty`: a new install. */
  library: 'full' | 'big' | 'empty';
  /** False starts with nothing playing. */
  playing: boolean;
  /** Where the first song starts, in seconds. */
  at: number;
  /** Address of the mockup's covers folder (`?covers=`), used instead of the generated covers. */
  covers?: string;
}

/** Reads `?library=`, `?playing=`, `?at=` and `?covers=`. */
export function optionsFromUrl(search: string | undefined): LocalMockOptions {
  const params = new URLSearchParams(search ?? '');
  const library = params.get('library');
  const at = Number(params.get('at'));
  return {
    library: library === 'big' || library === 'empty' ? library : 'full',
    playing: params.get('playing') !== '0',
    at: params.get('at') !== null && Number.isFinite(at) && at >= 0 ? at : 84,
    covers: params.get('covers') || undefined,
  };
}

type Args = Record<string, unknown>;

const DAY_MS = 86_400_000;
const BIG_COUNT = 3000;
const keyOf = (t: Pick<Track, 'pluginId' | 'id'>) => `${t.pluginId}:${t.id}`;

export function installLocalMock(options: LocalMockOptions = optionsFromUrl(window.location?.search)): void {
  if (!import.meta.env.DEV) {
    return;
  }
  const w = window as unknown as Record<string, unknown>;
  const now = Date.now();
  const empty = options.library === 'empty';

  // ---------- the catalog: library songs, catalog albums, playlists, artists ----------
  const albumTracks = [...libraryAlbums(options.covers), ...CATALOG];
  const albumsAll: Album[] = albumTracks.map((x) => x.album);
  const tracksAll: Track[] = albumTracks.flatMap((x) => x.tracks);
  const known = new Map<string, Track>(tracksAll.map((t) => [keyOf(t), t]));
  const big = options.library === 'big' ? bigTracks(BIG_COUNT, options.covers) : [];
  for (const t of big) known.set(keyOf(t), t);
  const byId = (id: string) => known.get(`mock:${id}`);
  const tracksOf = (ids: string[]) => ids.flatMap((id) => byId(id) ?? []);
  const pickAlbums = (titles: string[]) => albumsAll.filter((x) => titles.includes(x.title));
  const pickTracks = (album: string) => tracksAll.filter((t) => t.album === album);

  const playlistOf = (def: PlaylistDef): Playlist => {
    const tracks = tracksOf(def.songs);
    return { id: def.id, pluginId: 'mock', title: def.title, artworkUrl: tracks[0]?.artworkUrl, trackCount: tracks.length };
  };
  const playlistsAll: Playlist[] = PLAYLISTS.map(playlistOf);
  const pickPlaylists = (ids: string[]) => playlistsAll.filter((p) => ids.includes(p.id));
  const artistsAll: Artist[] = [...new Set(albumsAll.map((a) => a.artists[0]))].map((name) => ({
    id: `artist:${name}`,
    pluginId: 'mock',
    name,
    artworkUrl: albumsAll.find((a) => a.artists[0] === name)?.artworkUrl,
  }));

  // ---------- the user's own state ----------
  let liked: Track[] = empty ? [] : tracksOf(LIKED_IDS);
  let savedAlbums: Album[] = empty ? [] : pickAlbums(['Static Bloom', 'Reef Songs', 'Night Market Sessions']);
  let savedArtists: Artist[] = empty ? [] : artistsAll.filter((a) => ['Tide Choir', 'Glass Meridian'].includes(a.name));
  let search = empty ? [] : ['halden row', 'low season', 'static bloom'];
  let seq = 1;
  let userPlaylists: UserPlaylist[] = empty
    ? []
    : PLAYLISTS.filter((d) => d.own).map((d) => ({ id: d.id, title: d.title, trackCount: d.songs.length, createdAt: now, updatedAt: now }));
  const ownTracks = new Map<string, Track[]>(PLAYLISTS.filter((d) => d.own && !empty).map((d) => [d.id, tracksOf(d.songs)]));

  // Heard songs, by when they were last heard. Days come from the mockup.
  const heard = new Map<string, { track: Track; at: number }>();
  const remember = (track: Track, at: number) => heard.set(keyOf(track), { track, at });
  // Songs played in the same millisecond still keep their order.
  let lastHeard = now;
  const heardNow = () => (lastHeard = Math.max(Date.now(), lastHeard + 1));
  if (!empty) {
    LIBRARY.forEach((s, i) => {
      const track = byId(s.id);
      if (track) remember(track, now - s.days * DAY_MS - i * 60_000);
    });
    big.forEach((track, i) => remember(track, now - (i + 1) * 45 * 60_000));
  }
  const recent = (limit: number) =>
    [...heard.values()].sort((x, y) => y.at - x.at).slice(0, limit);
  const limitOf = (a: Args, fallback: number) => (typeof a.limit === 'number' ? a.limit : fallback);

  // ---------- downloads ----------
  type DownloadRecord = { item: DownloadItem; startedAt?: number };
  const fileBytes = (t: Track) => Math.round((t.durationMs / 1000) * 32_000);
  const downloadItem = (track: Track, status: DownloadItem['status'], extra: Partial<DownloadItem> = {}): DownloadItem => ({
    track,
    filePath: `/mock/music/${track.id}.m4a`,
    mimeType: 'audio/mp4',
    bitrate: 256,
    bytesTotal: fileBytes(track),
    bytesDownloaded: 0,
    status,
    downloadedAt: now,
    ...extra,
  });
  let downloads: DownloadRecord[] = empty
    ? []
    : [
        ...tracksOf(DOWNLOADED_IDS).map((t, i) => ({
          item: downloadItem(t, 'completed', { bytesDownloaded: fileBytes(t), downloadedAt: now - (i + 1) * DAY_MS }),
        })),
        ...tracksOf(RUNNING_IDS).map((t, i) => ({ item: downloadItem(t, 'downloading'), startedAt: now - (i * 7 + 5) * 1000 })),
        ...tracksOf([FAILED_ID]).map((t) => ({ item: downloadItem(t, 'failed', { error: 'The stream expired. Try again.' }) })),
      ];
  /** Running downloads move up and down the bar so progress can be watched. */
  const downloadList = (): DownloadItem[] =>
    downloads.map(({ item, startedAt }) => {
      if (item.status !== 'downloading' || startedAt === undefined) return item;
      const cycle = ((Date.now() - startedAt) / 30_000) % 1;
      return { ...item, bytesDownloaded: Math.round(item.bytesTotal * (0.1 + 0.8 * cycle)) };
    });

  // ---------- the score: the song that is measured late ----------
  let lateStarted = false;
  let lateReady = false;
  const hasScore = (t: Track) => !NO_SCORE_IDS.includes(t.id) && (t.id !== LATE_SCORE_ID || lateReady);

  // ---------- events: handlers registered through `plugin:event|listen` ----------
  let nextId = 1;
  const callbacks = new Map<number, (message: unknown) => void>();
  const listeners: Array<{ id: number; event: string; handler: number }> = [];
  const emit = (event: string, payload: unknown) => {
    for (const l of listeners) {
      if (l.event === event) callbacks.get(l.handler)?.({ event, id: l.id, payload });
    }
  };

  // ---------- playback ----------
  const queueTracks = empty ? [] : tracksOf(QUEUE_IDS);
  const playing = options.playing && queueTracks.length > 1;
  let state: PlaybackState = playing
    ? {
        status: 'playing',
        currentTrack: queueTracks[1],
        currentStream: { url: 'mock://stream', mimeType: 'audio/mp4', bitrate: 256, resolverPluginId: 'mock' },
        positionMs: options.at * 1000,
        durationMs: queueTracks[1].durationMs,
        volume: 0.7,
        shuffle: false,
        repeatMode: 'off',
        queue: queueTracks,
        queueIndex: 1,
      }
    : { status: 'idle', positionMs: 0, durationMs: 0, volume: 0.7, shuffle: false, repeatMode: 'off', queue: queueTracks };
  if (state.currentTrack) remember(state.currentTrack, now);

  // Playback time runs for real so moving parts can be watched.
  let stamp = now;
  let sleepAt: number | null = null;
  let sleepMode: SleepTimerState['mode'] = 'off';
  const advance = () => {
    const at = Date.now();
    if (state.status === 'playing') {
      state = { ...state, positionMs: state.positionMs + at - stamp };
      if (state.positionMs >= state.durationMs) {
        if (state.repeatMode === 'one') setCurrent(state.queueIndex ?? 0);
        else if (!goNext()) state = { ...state, status: 'paused', positionMs: state.durationMs };
      }
    }
    stamp = at;
  };
  const sleepState = (): SleepTimerState => ({
    mode: sleepMode,
    remainingSeconds: sleepAt === null ? undefined : Math.max(0, Math.round((sleepAt - Date.now()) / 1000)),
  });
  const songsOf = (album: string) => tracksAll.filter((t) => t.album === album);
  // Shuffle, as the player does it: the queue is kept in play order, and `order[i]` is where
  // entry i sits in the unshuffled queue.
  let order: number[] = [];
  const identity = (n: number) => Array.from({ length: n }, (_, i) => i);
  const shuffleFrom = (start: number) => {
    const queue = [...state.queue];
    for (let i = queue.length - 1; i > start; i -= 1) {
      const j = start + Math.floor(Math.random() * (i - start + 1));
      [queue[i], queue[j]] = [queue[j], queue[i]];
      [order[i], order[j]] = [order[j], order[i]];
    }
    state = { ...state, queue };
  };
  const insert = (at: number, added: Track[]) => {
    if (state.shuffle) {
      const pos = at >= order.length ? order.length : at === 0 ? 0 : order[at - 1] + 1;
      order = order.map((r) => (r >= pos ? r + added.length : r));
      order.splice(at, 0, ...added.map((_, k) => pos + k));
    }
    const queue = [...state.queue];
    queue.splice(at, 0, ...added);
    state = { ...state, queue };
    return state;
  };
  /** Inserts and, like the player, starts the first added song when nothing is playing. */
  const insertAndStart = (at: number, added: Track[]) => {
    const idle = state.status === 'idle';
    insert(at, added);
    if (idle && added.length > 0) setCurrent(at);
    return state;
  };
  const afterCurrent = () => Math.min(state.queue.length, (state.queueIndex ?? -1) + 1);
  const goNext = () => {
    const current = state.queueIndex ?? 0;
    let next = current + 1;
    if (next >= state.queue.length) {
      if (state.repeatMode === 'one') next = current;
      else if (state.repeatMode !== 'all') return false;
      else {
        next = 0;
        if (state.shuffle && state.queue.length > 1) {
          const played = state.queue[current];
          shuffleFrom(0);
          const other = state.queue.findIndex((t) => t.id !== played.id || t.pluginId !== played.pluginId);
          if (other > 0) {
            const queue = [...state.queue];
            [queue[0], queue[other]] = [queue[other], queue[0]];
            [order[0], order[other]] = [order[other], order[0]];
            state = { ...state, queue };
          }
        }
      }
    }
    setCurrent(next);
    return true;
  };
  const setCurrent = (i: number) => {
    const t = state.queue[i];
    state = { ...state, queueIndex: i, currentTrack: t, durationMs: t?.durationMs ?? 0, positionMs: 0, status: 'playing' };
    if (!t) return;
    remember(t, heardNow());
    if (t.id === LATE_SCORE_ID && !lateStarted) {
      lateStarted = true;
      setTimeout(() => {
        lateReady = true;
        const ready = { pluginId: t.pluginId, trackId: t.id };
        emit('score-ready', ready);
        emit('waveform-ready', ready);
      }, 6_000);
    }
  };

  /** Like the backend: an edit that names the song it expects is refused once it has moved. */
  const expectEntry = (i: number, a: Args) => {
    if (a.expectedTrackId === undefined) return;
    const t = state.queue[i];
    if (!t || t.id !== a.expectedTrackId || t.pluginId !== a.expectedPluginId) throw new Error('stale queue revision');
  };

  const handlers: Record<string, (a: Args) => unknown> = {
    get_playback_state: () => state,
    toggle_play_pause: () => (state = { ...state, status: state.status === 'playing' ? 'paused' : 'playing' }),
    next_track: () => {
      if (state.repeatMode === 'one') setCurrent(state.queueIndex ?? 0);
      else if (!goNext()) state = { ...state, status: 'idle', positionMs: 0 };
      return state;
    },
    prev_track: () => {
      setCurrent(Math.max(0, (state.queueIndex ?? 0) - 1));
      return state;
    },
    seek_to: (a) => {
      // Mirror the Rust `u64` argument: Tauri rejects fractions and negatives.
      const ms = a.positionMs;
      if (typeof ms !== 'number' || !Number.isInteger(ms)) {
        throw new Error('invalid args `positionMs` for command `seek_to`: invalid type: floating point, expected u64');
      }
      if (ms < 0) {
        throw new Error(`invalid args \`positionMs\` for command \`seek_to\`: invalid value: integer \`${ms}\`, expected u64`);
      }
      return (state = { ...state, positionMs: ms });
    },
    set_volume: (a) => (state = { ...state, volume: Number(a.volume) }),
    set_repeat_mode: (a) => (state = { ...state, repeatMode: a.repeatMode as PlaybackState['repeatMode'] }),
    toggle_shuffle: () => {
      state = { ...state, shuffle: !state.shuffle };
      if (state.shuffle) {
        order = identity(state.queue.length);
        shuffleFrom(afterCurrent());
      } else {
        const rank = order[state.queueIndex ?? -1];
        const queue: Track[] = [];
        order.forEach((r, i) => (queue[r] = state.queue[i]));
        state = { ...state, queue, queueIndex: rank ?? state.queueIndex };
        order = [];
      }
      return state;
    },
    play_track: (a) => {
      const t = a.track as Track;
      if (a.queue) state = { ...state, queue: a.queue as Track[] };
      let i = state.queue.findIndex((q) => q.id === t.id && q.pluginId === t.pluginId);
      if (i < 0) {
        i = state.queue.length;
        if (a.queue) state = { ...state, queue: [...state.queue, t] };
        else insert(i, [t]);
      }
      if (a.queue && state.shuffle) {
        // The picked song leads a freshly shuffled queue.
        const queue = [...state.queue];
        order = identity(queue.length);
        queue.unshift(...queue.splice(i, 1));
        order.unshift(...order.splice(i, 1));
        state = { ...state, queue };
        shuffleFrom(1);
        i = 0;
      }
      setCurrent(i);
      return state;
    },
    play_queue_index: (a) => {
      const i = Number(a.index);
      const t = state.queue[i];
      if (!t || t.id !== a.trackId || t.pluginId !== a.pluginId) throw new Error('stale queue revision');
      setCurrent(i);
      return state;
    },
    enqueue_track: (a) => insert(state.queue.length, [a.track as Track]),
    play_next: (a) => insert(afterCurrent(), [a.track as Track]),
    remove_from_queue: (a) => {
      const i = Number(a.index);
      expectEntry(i, a);
      const q = state.queue.filter((_, k) => k !== i);
      const cur = state.queueIndex ?? 0;
      if (state.shuffle) {
        const [gone] = order.splice(i, 1);
        order = order.map((r) => (r > gone ? r - 1 : r));
      }
      return (state = { ...state, queue: q, queueIndex: i < cur ? cur - 1 : cur });
    },
    reorder_queue: (a) => {
      const from = Number(a.fromIndex);
      const to = Number(a.toIndex);
      expectEntry(from, a);
      let cur = state.queueIndex;
      const q = [...state.queue];
      const [m] = q.splice(from, 1);
      q.splice(to, 0, m);
      if (state.shuffle) order.splice(to, 0, ...order.splice(from, 1));
      if (cur === from) cur = to;
      else if (cur !== undefined && from < cur && cur <= to) cur -= 1;
      else if (cur !== undefined && to <= cur && cur < from) cur += 1;
      return (state = { ...state, queue: q, queueIndex: cur });
    },
    clear_queue: () => {
      order = [];
      return (state = { ...state, queue: [], queueIndex: undefined, currentTrack: undefined, status: 'idle' });
    },
    enqueue_tracks: (a) => insertAndStart(state.queue.length, a.tracks as Track[]),
    play_next_tracks: (a) => insertAndStart(afterCurrent(), a.tracks as Track[]),
    insert_tracks: (a) =>
      insertAndStart(Math.max(afterCurrent(), Math.min(Number(a.index), state.queue.length)), a.tracks as Track[]),
    get_sleep_timer: sleepState,
    set_sleep_timer: (a) => {
      sleepMode = a.mode as SleepTimerState['mode'];
      sleepAt = typeof sleepMode === 'object' ? Date.now() + sleepMode.minutes * 60_000 : null;
      return sleepState();
    },

    // ---------- the score and the words ----------
    get_score: (a): ScoreData | null => {
      const t = known.get(`${String(a.pluginId)}:${String(a.trackId)}`);
      return t && hasScore(t) ? scoreOf(t) : null;
    },
    get_waveform: (a) => {
      const t = known.get(`${String(a.pluginId)}:${String(a.trackId)}`);
      return t && hasScore(t) ? scoreOf(t).loud : null;
    },
    listen_along: () => null,
    get_track_lyrics: (a) => {
      const track = a.track as Track;
      const w = wordsOf(track.id);
      if (!w) return null;
      return {
        trackId: track.id,
        synced: !w.unsynced,
        source: 'mock',
        lines: w.unsynced ? [] : w.lines.map((text, i) => ({ timeMs: LYRIC_START_MS + i * LYRIC_STEP_MS, text })),
        plainText: w.lines.join('\n'),
      };
    },

    // ---------- events ----------
    'plugin:event|listen': (a) => {
      const id = nextId++;
      listeners.push({ id, event: String(a.event), handler: Number(a.handler) });
      return id;
    },
    'plugin:event|unlisten': (a) => {
      const i = listeners.findIndex((l) => l.id === Number(a.eventId));
      if (i >= 0) listeners.splice(i, 1);
      return null;
    },

    // ---------- library and history ----------
    list_heard: (a) => recent(limitOf(a, 400)).map(({ track, at }) => ({ track, at })),
    list_history: (a) => recent(limitOf(a, 400)).map((e) => e.track),
    get_album: (a) => {
      const album = albumsAll.find((x) => x.id === a.albumId) ?? albumsAll[0];
      return { album, tracks: songsOf(album.title) };
    },
    get_artist: (a) => {
      const artist = artistsAll.find((x) => x.id === a.artistId) ?? artistsAll[0];
      const mine = albumsAll.filter((x) => x.artists[0] === artist.name);
      return {
        artist,
        topTracks: tracksAll.filter((t) => t.artists[0] === artist.name).slice(0, 6),
        albums: mine.filter((x) => (x.trackCount ?? 0) > 1),
        singles: mine.filter((x) => x.trackCount === 1),
      };
    },
    get_home_feed: () => [
      { id: 'jump', title: 'Jump back in', tracks: recent(6).map((e) => e.track), albums: pickAlbums(['Tidal Drawings']), playlists: pickPlaylists(['morning']) },
      {
        id: 'made',
        title: 'Made for you',
        tracks: pickTracks('Night Market Sessions').slice(0, 3),
        albums: pickAlbums(['Night Market Sessions', 'Quiet Districts']),
        playlists: pickPlaylists(['sunday', 'gym']),
      },
      { id: 'mixes', title: 'Mixes', tracks: [], albums: [], playlists: pickPlaylists(['gym', 'morning']) },
    ],
    get_user_playlists: () => pickPlaylists(['sunday', 'gym']),
    get_playlist_tracks: (a) => tracksOf(PLAYLISTS.find((d) => d.id === a.playlistId)?.songs ?? []),
    list_liked_tracks: () => liked,
    list_saved_albums: () => savedAlbums,
    list_saved_artists: () => savedArtists,
    toggle_save_album: (a) => {
      const album = a.album as Album;
      const on = savedAlbums.some((x) => x.id === album.id);
      savedAlbums = on ? savedAlbums.filter((x) => x.id !== album.id) : [album, ...savedAlbums];
      return !on;
    },
    toggle_save_artist: (a) => {
      const artist = a.artist as Artist;
      const on = savedArtists.some((x) => x.id === artist.id);
      savedArtists = on ? savedArtists.filter((x) => x.id !== artist.id) : [artist, ...savedArtists];
      return !on;
    },
    list_user_playlists_local: () => userPlaylists,
    get_user_playlist_tracks: (a) => ownTracks.get(String(a.playlistId)) ?? [],
    create_user_playlist: (a) => {
      const p: UserPlaylist = { id: `new-${seq++}`, title: String(a.title), trackCount: 0, createdAt: Date.now(), updatedAt: Date.now() };
      userPlaylists = [p, ...userPlaylists];
      ownTracks.set(p.id, []);
      return p;
    },
    add_track_to_user_playlist: (a) => {
      const id = String(a.playlistId);
      const tracks = [...(ownTracks.get(id) ?? []), a.track as Track];
      ownTracks.set(id, tracks);
      userPlaylists = userPlaylists.map((p) => (p.id === id ? { ...p, trackCount: tracks.length } : p));
      return null;
    },
    toggle_like_track: (a) => {
      const t = a.track as Track;
      const on = liked.some((l) => l.id === t.id);
      liked = on ? liked.filter((l) => l.id !== t.id) : [t, ...liked];
      return !on;
    },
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
    /** Answers after 350 ms, as a catalog does. */
    search_catalog: (a) =>
      new Promise<SearchResult>((resolve) =>
        setTimeout(() => {
          const q = String(a.query).trim().toLowerCase();
          const has = (...parts: Array<string | undefined>) => parts.some((p) => (p ?? '').toLowerCase().includes(q));
          resolve({
            tracks: tracksAll.filter((t) => has(t.title, t.artists.join(' '), t.album)),
            albums: albumsAll.filter((x) => has(x.title, x.artists.join(' '))),
            artists: artistsAll.filter((x) => has(x.name)),
            playlists: playlistsAll.filter((x) => has(x.title)),
          });
        }, 350),
      ),

    // ---------- downloads ----------
    list_downloads: () => downloadList(),
    download_track: (a) => {
      const item = downloadItem(a.track as Track, 'downloading');
      downloads = [{ item, startedAt: Date.now() }, ...downloads];
      return item;
    },
    cancel_download: (a) => {
      downloads = downloads.filter((r) => r.item.track.pluginId !== a.pluginId || r.item.track.id !== a.trackId);
      return null;
    },
    delete_download: (a) => {
      downloads = downloads.filter((r) => r.item.track.pluginId !== a.pluginId || r.item.track.id !== a.trackId);
      return null;
    },
    get_storage_stats: () => {
      const done = downloads.filter((r) => r.item.status === 'completed');
      return { totalBytes: done.reduce((sum, r) => sum + r.item.bytesTotal, 0), downloadedTracks: done.length, cachedTracks: 0 };
    },

    // ---------- settings and plugins ----------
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
    check_for_update: () => ({ available: false, currentVersion: '0.1.0', platform: 'dev' }),
    list_audio_output_devices: () => [],
    get_cloud_sync_status: () => ({ configured: false }),
    get_cache_stats: () => ({ songCacheBytes: 0, songCacheLimitMb: 512, imageCacheBytes: 0, imageCacheLimitMb: 128 }),
    remote_status: () => ({ enabled: false }),
  };

  const transformCallback = (callback: (message: unknown) => void) => {
    const id = nextId++;
    callbacks.set(id, callback);
    w[`_${id}`] = callback;
    return id;
  };

  w.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
    transformCallback,
    unregisterCallback: (id: number) => {
      callbacks.delete(id);
      delete w[`_${id}`];
    },
    convertFileSrc: (p: string) => p,
    invoke: (cmd: string, args: Args = {}) => {
      const h = handlers[cmd];
      advance();
      // Errors reject, as they do over the real bridge.
      if (h) {
        return new Promise((resolve) => resolve(h(args))).then((r) => (r === undefined ? null : JSON.parse(JSON.stringify(r))));
      }
      if (cmd.startsWith('list_') || cmd.startsWith('get_user')) return Promise.resolve([]);
      return Promise.resolve(null);
    },
  };
  w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
}
