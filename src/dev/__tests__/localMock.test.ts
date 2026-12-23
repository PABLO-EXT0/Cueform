import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Album, Artist, DownloadItem, Lyrics, PlaybackState, Playlist, SearchResult, Track, UserPlaylist } from '../../types';
import type { ScoreData } from '../../horizon/types';
import { coverSvg, LATE_SCORE_ID, NO_SCORE_IDS } from '../mockData';
import { installLocalMock, optionsFromUrl, type LocalMockOptions } from '../localMock';

type Args = Record<string, unknown>;
type Raw = (cmd: string, args?: Args) => Promise<unknown>;
type Invoke = (cmd: string, args?: Args) => Promise<PlaybackState>;
type Internals = { invoke: Raw; transformCallback: (callback: (message: unknown) => void) => number };

let host: Record<string, unknown>;
let raw: Raw;
let invoke: Invoke;
let internals: Internals;

const track = (id: string): Track => ({ id, pluginId: 'mock', title: id, artists: [], durationMs: 100_000 });
const ids = (s: PlaybackState) => s.queue.map((t) => t.id);
const letters = 'abcdefghijklmn'.split('');
const start = (queue: string[], id = queue[0]) =>
  invoke('play_track', { track: track(id), queue: queue.map(track) });

/** Calls a command and reads its result as `T`. */
const call = async <T = unknown>(cmd: string, args?: Args) => (await raw(cmd, args)) as T;

function setup(options: Partial<LocalMockOptions> = {}) {
  host = {};
  (globalThis as { window?: unknown }).window = host;
  installLocalMock({ library: 'full', playing: true, at: 84, ...options });
  internals = host.__TAURI_INTERNALS__ as Internals;
  raw = internals.invoke;
  invoke = raw as Invoke;
}

beforeEach(() => setup());

afterEach(() => {
  vi.useRealTimers();
});

describe('local mock shuffle', () => {
  it('shuffles what is coming and restores it, with duplicates, additions and removals', async () => {
    await start(['a', 'b', 'x', 'c', 'x', 'd']);
    const on = await invoke('toggle_shuffle');
    expect(on.queue[0].id).toBe('a');
    await invoke('play_next', { track: track('next') });
    const added = await invoke('enqueue_track', { track: track('end') });
    await invoke('remove_from_queue', { index: ids(added).indexOf('c') });
    await invoke('reorder_queue', { fromIndex: 2, toIndex: 5 });
    const off = await invoke('toggle_shuffle');
    expect(ids(off)).toEqual(['a', 'next', 'b', 'x', 'x', 'd', 'end']);
    expect(off.queueIndex).toBe(0);
  });

  it('starts a new queue with the picked song first', async () => {
    await invoke('toggle_shuffle');
    const state = await start(letters, 'f');
    expect(state.queueIndex).toBe(0);
    expect(state.queue[0].id).toBe('f');
    expect(ids(state)).not.toEqual(['f', ...letters.filter((l) => l !== 'f')]);
    expect(ids(await invoke('toggle_shuffle'))).toEqual(letters);
  });

  it('reshuffles at the wrap of repeat all without replaying the last song', async () => {
    await start(['a', 'b', 'c']);
    await invoke('set_repeat_mode', { repeatMode: 'all' });
    await invoke('toggle_shuffle');
    for (let i = 0; i < 20; i += 1) {
      await invoke('next_track');
      const last = await invoke('next_track');
      const wrapped = await invoke('next_track');
      expect(wrapped.queueIndex).toBe(0);
      expect(wrapped.currentTrack?.id).not.toBe(last.currentTrack?.id);
    }
  });

  it('plays the second copy by index and rejects a stale one', async () => {
    await start(['x', 'a', 'x']);
    const state = await invoke('play_queue_index', { index: 2, pluginId: 'mock', trackId: 'x' });
    expect(state.queueIndex).toBe(2);
    await expect(invoke('play_queue_index', { index: 1, pluginId: 'mock', trackId: 'x' })).rejects.toThrow('stale');
  });

  it('refuses to edit a place that now holds another song', async () => {
    await start(['a', 'b', 'c']);
    const expected = { expectedPluginId: 'mock', expectedTrackId: 'c' };
    await expect(invoke('remove_from_queue', { index: 1, ...expected })).rejects.toThrow('stale');
    await expect(invoke('reorder_queue', { fromIndex: 1, toIndex: 2, ...expected })).rejects.toThrow('stale');
    expect(ids(await invoke('remove_from_queue', { index: 2, ...expected }))).toEqual(['a', 'b']);
  });

  it('inserts after the playing song at the earliest', async () => {
    await start(['a', 'b', 'c'], 'b');
    expect(ids(await invoke('insert_tracks', { tracks: [track('x')], index: 0 }))).toEqual(['a', 'b', 'x', 'c']);
    expect(ids(await invoke('insert_tracks', { tracks: [track('y')], index: 99 }))).toEqual(['a', 'b', 'x', 'c', 'y']);
  });
});

describe('local mock options', () => {
  it('reads the address options', () => {
    expect(optionsFromUrl('?library=big&playing=0&at=12&covers=http://x/c')).toEqual({
      library: 'big',
      playing: false,
      at: 12,
      covers: 'http://x/c',
    });
    expect(optionsFromUrl('')).toEqual({ library: 'full', playing: true, at: 84 });
    expect(optionsFromUrl('?library=empty&at=abc').library).toBe('empty');
    expect(optionsFromUrl('?at=abc').at).toBe(84);
  });

  it('starts the mockup song playing at the given second', async () => {
    const state = await invoke('get_playback_state');
    expect(state.status).toBe('playing');
    expect(state.currentTrack?.id).toBe('red-eye-home');
    expect(state.positionMs).toBeGreaterThanOrEqual(84_000);
    expect(state.queue).toHaveLength(9);
    setup({ at: 30 });
    expect((await invoke('get_playback_state')).positionMs).toBeGreaterThanOrEqual(30_000);
  });

  it('starts with nothing playing when asked to', async () => {
    setup({ playing: false });
    const state = await invoke('get_playback_state');
    expect(state.status).toBe('idle');
    expect(state.currentTrack).toBeUndefined();
  });

  it('is a new install when the library is empty', async () => {
    setup({ library: 'empty' });
    expect(await call<Track[]>('list_heard')).toEqual([]);
    expect(await call<Track[]>('list_liked_tracks')).toEqual([]);
    expect(await call<Track[]>('list_downloads')).toEqual([]);
    expect(await call<UserPlaylist[]>('list_user_playlists_local')).toEqual([]);
    expect(await call<Album[]>('list_saved_albums')).toEqual([]);
    expect((await invoke('get_playback_state')).queue).toEqual([]);
    const feed = await call<Array<{ albums: unknown[]; playlists: unknown[] }>>('get_home_feed');
    expect(feed).toHaveLength(3);
    expect(feed[1].albums.length).toBeGreaterThan(0);
  });
});

describe('local mock history', () => {
  it('lists songs by when they were last heard, newest first', async () => {
    const heard = await call<Array<{ track: Track; at: number }>>('list_heard', { limit: 400 });
    expect(heard).toHaveLength(24);
    expect(heard[0].track.id).toBe('red-eye-home');
    for (let i = 1; i < heard.length; i += 1) expect(heard[i].at).toBeLessThan(heard[i - 1].at);
  });

  it('puts a song that is played at the front', async () => {
    const atlas = (await call<Array<{ track: Track }>>('list_heard', { limit: 400 })).find((h) => h.track.id === 'atlas');
    await invoke('play_track', { track: atlas?.track });
    const heard = await call<Array<{ track: Track }>>('list_heard', { limit: 400 });
    expect(heard[0].track.id).toBe('atlas');
  });

  it('makes a big library of 3,000 heard songs', async () => {
    setup({ library: 'big' });
    expect(await call<unknown[]>('list_heard', { limit: 3000 })).toHaveLength(3000);
    expect(await call<unknown[]>('list_heard')).toHaveLength(400);
  });
});

describe('local mock covers', () => {
  it('draws a cover per song by default, and uses the mockup folder when asked', async () => {
    const heard = await call<Array<{ track: Track }>>('list_heard', { limit: 400 });
    const red = heard.find((h) => h.track.id === 'red-eye-home');
    expect(red?.track.artworkUrl?.startsWith('data:image/svg+xml')).toBe(true);
    setup({ covers: 'http://mock.test/covers' });
    const again = await call<Array<{ track: Track }>>('list_heard', { limit: 400 });
    expect(again.find((h) => h.track.id === 'red-eye-home')?.track.artworkUrl).toBe('http://mock.test/covers/red-eye-home.jpg');
  });

  it('has eight distinct cover styles', () => {
    const colors = { ground: '#101010', deep: '#202020', ink: '#f0f0f0', pop: '#ff0000' };
    const styles = new Set(Array.from({ length: 8 }, (_, i) => coverSvg(colors, i)));
    expect(styles.size).toBe(8);
  });

  it('gives an album of 8 to 12 songs one cover', async () => {
    const album = await call<{ album: Album; tracks: Track[] }>('get_album', { albumId: 'album:Night Market Sessions' });
    expect(album.tracks).toHaveLength(12);
    expect(new Set(album.tracks.map((t) => t.artworkUrl)).size).toBe(1);
  });
});

describe('local mock score', () => {
  const scoreOfId = (id: string) => call<ScoreData | null>('get_score', { pluginId: 'mock', trackId: id });

  it('gives a steady tempo between 78 and 138, and a waveform that agrees with loud', async () => {
    const heard = await call<Array<{ track: Track }>>('list_heard', { limit: 400 });
    for (const { track: t } of heard) {
      const score = await scoreOfId(t.id);
      if (!score) continue;
      const bpm = 60_000 / score.beatMs;
      expect(bpm).toBeGreaterThanOrEqual(77.5);
      expect(bpm).toBeLessThanOrEqual(138.5);
      expect(score.kicks.every((k, i, all) => i === 0 || k > all[i - 1])).toBe(true);
      expect(score.known).toBe(1);
      expect(await call<number[]>('get_waveform', { pluginId: 'mock', trackId: t.id })).toEqual(score.loud);
    }
  });

  it('knows nothing about two songs', async () => {
    for (const id of NO_SCORE_IDS) {
      expect(await scoreOfId(id)).toBeNull();
      expect(await call('get_waveform', { pluginId: 'mock', trackId: id })).toBeNull();
    }
  });

  it('learns the late song six seconds after it starts, with score-ready', async () => {
    vi.useFakeTimers();
    setup();
    const handler = vi.fn();
    const handlerId = internals.transformCallback(handler);
    await raw('plugin:event|listen', { event: 'score-ready', target: { kind: 'Any' }, handler: handlerId });
    expect(host[`_${handlerId}`]).toBe(handler);

    const late = track(LATE_SCORE_ID);
    await invoke('play_track', { track: late, queue: [] });
    expect(await scoreOfId(LATE_SCORE_ID)).toBeNull();
    await vi.advanceTimersByTimeAsync(5_999);
    expect(handler).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(handler).toHaveBeenCalledWith(expect.objectContaining({ event: 'score-ready', payload: { pluginId: 'mock', trackId: LATE_SCORE_ID } }));
    expect(await scoreOfId(LATE_SCORE_ID)).not.toBeNull();
  });

  it('never listens along', async () => {
    expect(await call('listen_along')).toBeNull();
  });
});

describe('local mock words', () => {
  const lyrics = (id: string) => call<Lyrics | null>('get_track_lyrics', { track: track(id) });

  it('spreads the mockup words over the song at five seconds a line', async () => {
    const red = await lyrics('red-eye-home');
    expect(red?.synced).toBe(true);
    expect(red?.lines).toHaveLength(16);
    expect(red?.lines.map((l) => l.timeMs)).toEqual(red?.lines.map((_, i) => 8_000 + i * 5_000));
  });

  it('shows the words of one song as plain text, without timing', async () => {
    const neon = await lyrics('neon-cathedral');
    expect(neon?.synced).toBe(false);
    expect(neon?.plainText?.split('\n')).toHaveLength(16);
  });

  it('has Arabic words for the Arabic song', async () => {
    const arabic = await lyrics('velvet-hour');
    expect(arabic?.lines.some((l) => /[\u0600-\u06FF]/.test(l.text))).toBe(true);
  });

  it('has no words for an instrumental song', async () => {
    expect(await lyrics('second-moon')).toBeNull();
  });
});

describe('local mock search', () => {
  it('answers after 350 ms with songs, albums, artists and playlists', async () => {
    vi.useFakeTimers();
    setup();
    const answer = raw('search_catalog', { pluginId: null, query: 'tide', searchType: 'all' }) as Promise<SearchResult>;
    const settled = vi.fn();
    answer.then(settled);
    await vi.advanceTimersByTimeAsync(349);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const result = await answer;
    expect(settled).toHaveBeenCalled();
    expect(result.artists.map((a) => a.name)).toContain('Tide Choir');
    expect(result.albums.map((a) => a.title)).toContain('Tidal Drawings');
    expect(result.tracks.length).toBeGreaterThan(0);
    expect(result.playlists).toEqual([]);
    const gym = await answerFor('gym');
    expect(gym.playlists.map((p: Playlist) => p.title)).toEqual(['Gym']);
  });

  async function answerFor(query: string) {
    const answer = raw('search_catalog', { pluginId: null, query, searchType: 'all' }) as Promise<SearchResult>;
    await vi.advanceTimersByTimeAsync(350);
    return answer;
  }
});

describe('local mock library pages', () => {
  it('has an artist with top songs, albums and singles', async () => {
    const artist = await call<{ topTracks: Track[]; albums: Album[]; singles: Album[] }>('get_artist', { artistId: 'artist:Tide Choir' });
    expect(artist.topTracks.length).toBeGreaterThan(0);
    expect(artist.albums.length).toBeGreaterThan(0);
    expect(artist.singles.length).toBeGreaterThan(0);
  });

  it('has catalog playlists and two own playlists with tracks', async () => {
    const followed = await call<Playlist[]>('get_user_playlists');
    expect(followed.map((p) => p.title)).toEqual(['Sunday slow', 'Gym']);
    expect(await call<Track[]>('get_playlist_tracks', { pluginId: 'mock', playlistId: 'sunday' })).toHaveLength(5);

    const own = await call<UserPlaylist[]>('list_user_playlists_local');
    expect(own).toHaveLength(2);
    const late = await call<Track[]>('get_user_playlist_tracks', { playlistId: own[0].id });
    expect(late.length).toBeGreaterThan(0);
    await raw('add_track_to_user_playlist', { playlistId: own[0].id, track: track('added') });
    expect(await call<Track[]>('get_user_playlist_tracks', { playlistId: own[0].id })).toHaveLength(late.length + 1);
  });

  it('saves albums and artists', async () => {
    expect(await call<Album[]>('list_saved_albums')).toHaveLength(3);
    expect(await call<Artist[]>('list_saved_artists')).toHaveLength(2);
    const album = (await call<{ album: Album }>('get_album', { albumId: 'album:Tidal Drawings' })).album;
    expect(await call<boolean>('toggle_save_album', { album })).toBe(true);
    expect(await call<Album[]>('list_saved_albums')).toHaveLength(4);
  });

  it('has downloads that are done, running with moving progress, and failed', async () => {
    vi.useFakeTimers();
    setup();
    const items = await call<DownloadItem[]>('list_downloads');
    expect(items.filter((d) => d.status === 'completed')).toHaveLength(6);
    const running = items.filter((d) => d.status === 'downloading');
    expect(running).toHaveLength(2);
    expect(items.find((d) => d.status === 'failed')?.error).toBeTruthy();
    const before = running[0].bytesDownloaded;
    await vi.advanceTimersByTimeAsync(10_000);
    const after = (await call<DownloadItem[]>('list_downloads')).find((d) => d.status === 'downloading');
    expect(after?.bytesDownloaded).not.toBe(before);
  });
});
