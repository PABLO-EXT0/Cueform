import type { Track } from '../../types';
import type { LandItem, Place, PlaceEntry } from '../types';

/** The songs of an album, artist or playlist, or the one song. */
export function tracksOf(_item: LandItem): Promise<Track[]> {
  throw new Error('todo');
}

/** Plays a song and goes on with the rest of the place; an album or playlist plays from its start. */
export function playEntry(_entry: PlaceEntry, _place: Place): Promise<void> {
  throw new Error('todo');
}

/** Puts a song (or every song of an album or playlist) on the route, or takes a waiting song off it. */
export function toggleRoute(_entry: PlaceEntry): Promise<void> {
  throw new Error('todo');
}

export function playPlace(_place: Place, _shuffle: boolean): Promise<void> {
  throw new Error('todo');
}

export function addPlace(_place: Place): Promise<void> {
  throw new Error('todo');
}

/** Adds about half an hour of music that fits what is on, and says until when it lasts. */
export function thirtyMore(): Promise<void> {
  throw new Error('todo');
}
