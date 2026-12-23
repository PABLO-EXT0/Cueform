import type { ArtistDetail, FeedSection, SearchResult, Track } from '../../types';
import type { PlaceEntry } from '../types';

/** A song and when it was last heard, in ms since 1970. */
export interface Heard {
  track: Track;
  at: number;
}

/** "Today", "Yesterday", "This week", "Last week", "This month", "Long ago". */
export function signFor(_at: number, _now: number): string {
  throw new Error('todo');
}

/** Songs in the order given. Repeats get keys of their own. */
export function trackEntries(_tracks: Track[], _sign?: string | ((track: Track, i: number) => string)): PlaceEntry[] {
  throw new Error('todo');
}

/** Everything heard, nearest is heard last, then what was liked or downloaded but never heard. */
export function allEntries(_heard: Heard[], _liked: Track[], _downloaded: Track[], _playing: Track | null, _now: number): PlaceEntry[] {
  throw new Error('todo');
}

export function albumEntries(_tracks: Track[]): PlaceEntry[] {
  throw new Error('todo');
}

/** Top songs, then albums and singles, each under its own signpost. */
export function artistEntries(_detail: ArtistDetail): PlaceEntry[] {
  throw new Error('todo');
}

export function feedEntries(_sections: FeedSection[], _hidden: (t: Track) => boolean): PlaceEntry[] {
  throw new Error('todo');
}

/** What you own first ("Yours"), then songs, albums, artists and playlists from the catalog. */
export function searchEntries(_query: string, _own: PlaceEntry[], _result: SearchResult | null, _hidden: (t: Track) => boolean): PlaceEntry[] {
  throw new Error('todo');
}
