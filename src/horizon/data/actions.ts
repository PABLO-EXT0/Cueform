import { layoutTape, takeUntil } from '../../components/tape/tapeMath';
import { currentIndexOf } from '../../components/tape/playhead';
import { queryClient } from '../../services/queryClient';
import { getAlbum, getArtist, getPlaylistTracks, getUserPlaylistTracks } from '../../services/tauri';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { usePluginStore } from '../../stores/usePluginStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import type { FeedSection, PlaybackState, Track } from '../../types';
import { useHorizon } from '../store';
import type { LandItem, Place, PlaceEntry } from '../types';
import { trackKey } from '../lands';
import { musicUntil } from './route';

const THIRTY_MS = 30 * 60_000;

const sameTrack = (a: Track | undefined, b: Track): boolean => !!a && a.id === b.id && a.pluginId === b.pluginId;

const say = (text: string) => useHorizon.getState().say(text);

/** "Added. Music until 2:54 PM", with the end left out when the music never ends. */
function withUntil(head: string): string {
  const until = musicUntil();
  return until ? `${head} Music until ${until}` : head;
}

const addedWords = (n: number): string => withUntil(n === 1 ? 'Added.' : `Added ${n} songs.`);

/** The player keeps its errors to itself and shows them, so "Added" must not be said over one. */
const failed = (): boolean => {
  const { error, playback } = usePlayerStore.getState();
  // The playing song may have an error of its own, which says nothing about the last request.
  return error !== null && error !== playback.error;
};

const songsWord = (n: number): string => `${n} ${n === 1 ? 'song' : 'songs'}`;

function shuffledCopy<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** The songs of an album, artist or playlist, or the one song. */
export async function tracksOf(item: LandItem): Promise<Track[]> {
  let tracks: Track[];
  switch (item.type) {
    case 'track':
      tracks = [item.track];
      break;
    case 'album':
      tracks = (await getAlbum(item.album.pluginId, item.album.id)).tracks;
      break;
    case 'playlist':
      tracks = await getPlaylistTracks(item.playlist.pluginId, item.playlist.id);
      break;
    case 'userPlaylist':
      tracks = await getUserPlaylistTracks(item.playlist.id);
      break;
    case 'artist':
      tracks = (await getArtist(item.artist.pluginId, item.artist.id)).topTracks;
      break;
  }
  const { isTrackHidden } = useSettingsStore.getState();
  return tracks.filter((t) => !isTrackHidden(t));
}

/** The songs of a place; the collections in it only when it has no songs. */
async function songsOf(place: Place): Promise<Track[]> {
  const { isTrackHidden } = useSettingsStore.getState();
  const songs: Track[] = [];
  for (const e of place.entries) {
    if (e.item.type === 'track' && !isTrackHidden(e.item.track)) songs.push(e.item.track);
  }
  if (songs.length > 0) return songs;
  const first = place.entries.find((e) => e.item.type !== 'track');
  return first ? tracksOf(first.item) : [];
}

/** The songs a played song goes on with: the place's songs, or in a search, the songs under the same sign from it on. */
function queueFor(entry: PlaceEntry, place: Place): Track[] {
  const { isTrackHidden } = useSettingsStore.getState();
  if (!useHorizon.getState().searching) {
    return place.entries.flatMap((e) => (e.item.type === 'track' && !isTrackHidden(e.item.track) ? [e.item.track] : []));
  }
  const group = place.entries.filter((e) => e.item.type === 'track' && e.sign === entry.sign);
  const from = Math.max(0, group.findIndex((e) => e.key === entry.key));
  return group.slice(from).flatMap((e) => (e.item.type === 'track' ? [e.item.track] : []));
}

/** Where a song waiting in the route sits: the last one after the playing song, or -1. */
function lastWaitingAt(p: PlaybackState, track: Track): number {
  const from = currentIndexOf(p) + 1;
  for (let i = p.queue.length - 1; i >= Math.max(0, from); i -= 1) {
    if (sameTrack(p.queue[i], track)) return i;
  }
  return -1;
}

/** Plays a song and goes on with the rest of the place; an album or playlist plays from its start. */
export async function playEntry(entry: PlaceEntry, place: Place): Promise<void> {
  try {
    if (entry.item.type === 'track') {
      const track = entry.item.track;
      const { playback, togglePlayPause, play } = usePlayerStore.getState();
      if (sameTrack(playback.currentTrack, track)) {
        if (playback.status !== 'playing' && playback.status !== 'loading') await togglePlayPause();
        return;
      }
      await play(track, queueFor(entry, place));
      return;
    }
    const tracks = await tracksOf(entry.item);
    if (tracks.length > 0) await usePlayerStore.getState().play(tracks[0], tracks);
    else say('No songs to play there');
  } catch {
    say('Could not play that');
  }
}

/** Puts a song (or every song of an album or playlist) on the route, or takes a waiting song off it. */
export async function toggleRoute(entry: PlaceEntry): Promise<void> {
  try {
    if (entry.item.type === 'track') {
      const { track } = entry.item;
      const player = usePlayerStore.getState();
      const at = lastWaitingAt(player.playback, track);
      if (at >= 0) {
        await player.removeFromQueue(at);
        if (failed()) return;
        say(`Took ${track.title} off the route`);
        return;
      }
      await player.enqueue(track);
      if (failed()) return;
      say(addedWords(1));
      return;
    }
    const tracks = await tracksOf(entry.item);
    if (tracks.length === 0) {
      say('Could not add that');
      return;
    }
    await usePlayerStore.getState().enqueueMany(tracks);
    say(addedWords(tracks.length));
  } catch {
    say('Could not add that');
  }
}

export async function playPlace(place: Place, shuffle: boolean): Promise<void> {
  try {
    const tracks = await songsOf(place);
    if (tracks.length === 0) {
      say('No songs to play there');
      return;
    }
    const list = shuffle ? shuffledCopy(tracks) : tracks;
    await usePlayerStore.getState().play(list[0], list);
  } catch {
    say('Could not play that');
  }
}

export async function addPlace(place: Place): Promise<void> {
  try {
    const tracks = await songsOf(place);
    if (tracks.length === 0) {
      say('Could not add that');
      return;
    }
    await usePlayerStore.getState().enqueueMany(tracks);
    say(addedWords(tracks.length));
  } catch {
    say('Could not add that');
  }
}

/** Adds about half an hour of music that fits what is on, and says until when it lasts. */
export async function thirtyMore(): Promise<void> {
  try {
    const { playback, enqueueMany } = usePlayerStore.getState();
    const { isTrackHidden, playbackSpeed } = useSettingsStore.getState();
    const { likedTracks, history } = useLibraryStore.getState();
    const feed = queryClient.getQueryData<FeedSection[]>(['homeFeed', usePluginStore.getState().activeCatalogPluginId]) ?? [];
    const feedTracks = feed.flatMap((section) => section.tracks);
    const queued = new Set(playback.queue.map(trackKey));
    const waiting = playback.queue.slice(Math.max(0, currentIndexOf(playback)));
    const routeArtists = new Set([...(playback.currentTrack ? [playback.currentTrack] : []), ...waiting].flatMap((t) => t.artists));

    const seen = new Set<string>();
    const pool: Track[] = [];
    for (const t of [...likedTracks, ...history, ...feedTracks]) {
      const key = trackKey(t);
      if (seen.has(key) || queued.has(key) || isTrackHidden(t)) continue;
      seen.add(key);
      pool.push(t);
    }
    const byRouteArtist = (t: Track) => t.artists.some((a) => routeArtists.has(a));
    const ordered = [...pool.filter(byRouteArtist), ...pool.filter((t) => !byRouteArtist(t))];

    const need = THIRTY_MS * (playbackSpeed || 1);
    const picked = takeUntil(ordered, need);
    if (picked.length === 0) {
      say('No new songs to add');
      return;
    }
    await enqueueMany(picked);
    if (layoutTape(picked, -1, 0).end < need) {
      say(`Only found ${songsWord(picked.length)} to add`);
      return;
    }
    say(withUntil('30 more minutes.'));
  } catch {
    say('Could not add that');
  }
}
