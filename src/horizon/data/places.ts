import { formatDurationMs } from '../../components/shared/format';
import type {
  Album,
  Artist,
  ArtistDetail,
  FeedSection,
  Playlist,
  SearchResult,
  Track,
} from '../../types';
import { entryOfTrack, trackKey } from '../lands';
import type { PlaceEntry } from '../types';

/** A song and when it was last heard, in ms since 1970. */
export interface Heard {
  track: Track;
  at: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 600;
const NOT_HEARD = 'Not heard yet';

function startOfDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** "Today", "Yesterday", "This week", "Last week", "This month", "Long ago". */
export function signFor(at: number, now: number): string {
  // Counted in calendar days: a day with a DST change is still one day.
  const days = Math.round((startOfDay(now) - startOfDay(at)) / DAY_MS);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days <= 6) return 'This week';
  if (days <= 13) return 'Last week';
  if (days <= 30) return 'This month';
  return 'Long ago';
}

/** Gives every repeat of a key its own: `#1` for the second, `#2` for the third. */
export function uniqueKeys(entries: PlaceEntry[]): PlaceEntry[] {
  const taken = new Set<string>();
  return entries.map((entry) => {
    let key = entry.key;
    for (let n = 1; taken.has(key); n++) key = `${entry.key}#${n}`;
    taken.add(key);
    return key === entry.key ? entry : { ...entry, key };
  });
}

/** Puts the signpost over the first ridge of a group, and no other. */
export function signFirst(entries: PlaceEntry[], sign: string): PlaceEntry[] {
  return entries.map((entry, i) => ({ ...entry, sign: i === 0 ? sign : '' }));
}

/** Only the entries that `keep` wants. A group whose first ridge has gone gives its signpost to the next one. */
export function keepOnly(entries: PlaceEntry[], keep: (entry: PlaceEntry) => boolean): PlaceEntry[] {
  let sign = '';
  const kept: PlaceEntry[] = [];
  for (const entry of entries) {
    if (entry.sign) sign = entry.sign;
    if (!keep(entry)) continue;
    kept.push(entry.sign === sign ? entry : { ...entry, sign });
    sign = '';
  }
  return kept;
}

const songsText = (n: number): string => `${n} ${n === 1 ? 'song' : 'songs'}`;

export function albumEntry(album: Album, withArtist: boolean): PlaceEntry {
  const artist = album.artists.join(', ');
  const head = withArtist && artist ? `Album by ${artist}` : 'Album';
  return {
    key: `album:${album.pluginId}:${album.id}`,
    item: { type: 'album', album },
    title: album.title,
    by: album.releaseYear ? `${head}, ${album.releaseYear}` : head,
    artworkUrl: album.artworkUrl,
    sign: '',
  };
}

export function artistEntry(artist: Artist): PlaceEntry {
  return {
    key: `artist:${artist.pluginId}:${artist.id}`,
    item: { type: 'artist', artist },
    title: artist.name,
    by: 'Artist',
    artworkUrl: artist.artworkUrl,
    sign: '',
  };
}

export function playlistEntry(playlist: Playlist): PlaceEntry {
  return {
    key: `playlist:${playlist.pluginId}:${playlist.id}`,
    item: { type: 'playlist', playlist },
    title: playlist.title,
    by: `Playlist, ${songsText(playlist.trackCount)}`,
    artworkUrl: playlist.artworkUrl,
    sign: '',
  };
}

/** Songs in the order given. Repeats get keys of their own. */
export function trackEntries(
  tracks: Track[],
  sign: string | ((track: Track, i: number) => string) = '',
): PlaceEntry[] {
  return uniqueKeys(
    tracks.map((track, i) => {
      const s = typeof sign === 'string' ? (i === 0 ? sign : '') : sign(track, i);
      return entryOfTrack(track, s);
    }),
  );
}

/** Everything heard, nearest is heard last, then what was liked or downloaded but never heard. */
export function allEntries(
  heard: Heard[],
  liked: Track[],
  downloaded: Track[],
  playing: Track | null,
  now: number,
): PlaceEntry[] {
  const rows: { track: Track; group: string }[] = [];
  const seen = new Set<string>();
  const add = (track: Track, group: string) => {
    const key = trackKey(track);
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({ track, group });
  };

  const newest = [...heard].sort((a, b) => b.at - a.at);
  // The playing song leads while it is not the newest heard yet.
  if (playing && (newest.length === 0 || trackKey(newest[0].track) !== trackKey(playing))) {
    add(playing, 'Today');
  }
  for (const h of newest) add(h.track, signFor(h.at, now));
  for (const track of liked) add(track, NOT_HEARD);
  for (const track of downloaded) add(track, NOT_HEARD);

  let group = '';
  return rows.slice(0, MAX_ENTRIES).map(({ track, group: next }) => {
    const sign = next === group ? '' : next;
    group = next;
    return entryOfTrack(track, sign);
  });
}

function artistOf(track: Track): string {
  return track.artists.join(', ');
}

/** In album order. Ridges show their number, or their artist when it is not the album's main artist. */
export function albumEntries(tracks: Track[]): PlaceEntry[] {
  const counts = new Map<string, number>();
  for (const track of tracks) {
    counts.set(artistOf(track), (counts.get(artistOf(track)) ?? 0) + 1);
  }
  let main = '';
  let most = 0;
  for (const [artist, n] of counts) {
    if (n > most) {
      main = artist;
      most = n;
    }
  }

  return trackEntries(tracks).map((entry, i) => {
    const track = tracks[i];
    const artist = artistOf(track);
    const first = artist === main || !artist ? `${i + 1}` : artist;
    return {
      ...entry,
      by: `${first}, ${formatDurationMs(track.durationMs)}`,
      variant: i,
      bare: i > 0,
    };
  });
}

/** Top songs, then albums and singles, each under its own signpost. */
export function artistEntries(detail: ArtistDetail): PlaceEntry[] {
  const parts = [
    ...trackEntries(detail.topTracks, 'Top songs'),
    ...signFirst(detail.albums.map((album) => albumEntry(album, false)), 'Albums'),
    ...signFirst(detail.singles.map((album) => albumEntry(album, false)), 'Singles'),
  ];
  return uniqueKeys(parts);
}

/** Every section's title is a signpost; its songs, albums and playlists follow in that order. */
export function feedEntries(sections: FeedSection[], hidden: (t: Track) => boolean): PlaceEntry[] {
  const out: PlaceEntry[] = [];
  for (const section of sections) {
    const group = [
      ...trackEntries(section.tracks.filter((track) => !hidden(track))),
      ...section.albums.map((album) => albumEntry(album, true)),
      ...section.playlists.map((playlist) => playlistEntry(playlist)),
    ];
    out.push(...signFirst(group, section.title));
  }
  return uniqueKeys(out);
}

const fold = (text: string): string =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** What you own first ("Yours"), then songs, albums, artists and playlists from the catalog. */
export function searchEntries(
  query: string,
  own: PlaceEntry[],
  result: SearchResult | null,
  hidden: (t: Track) => boolean,
): PlaceEntry[] {
  const needle = fold(query.trim());
  if (!needle) return [];

  const matches = (track: Track): boolean =>
    fold(track.title).includes(needle) ||
    fold(track.artists.join(' ')).includes(needle) ||
    fold(track.album ?? '').includes(needle);
  const ownHits: PlaceEntry[] = [];
  for (const entry of own) {
    if (ownHits.length >= 8) break;
    if (entry.item.type === 'track' && !hidden(entry.item.track) && matches(entry.item.track)) {
      ownHits.push(entry);
    }
  }
  const yours = new Set(
    ownHits.flatMap((entry) => (entry.item.type === 'track' ? [trackKey(entry.item.track)] : [])),
  );

  const catalog = result ?? { tracks: [], albums: [], artists: [], playlists: [] };
  return uniqueKeys([
    ...signFirst(ownHits, 'Yours'),
    ...trackEntries(
      catalog.tracks.filter((track) => !hidden(track) && !yours.has(trackKey(track))),
      'Songs',
    ),
    ...signFirst(catalog.albums.map((album) => albumEntry(album, true)), 'Albums'),
    ...signFirst(catalog.artists.map((artist) => artistEntry(artist)), 'Artists'),
    ...signFirst(catalog.playlists.map((playlist) => playlistEntry(playlist)), 'Playlists'),
  ]);
}
