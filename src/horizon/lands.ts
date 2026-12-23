import type { Track } from '../types';
import type { Land, PlaceEntry } from './types';

export const trackKey = (t: Pick<Track, 'pluginId' | 'id'>): string => `${t.pluginId}:${t.id}`;

/** A ridge for a song, by itself. */
export function entryOfTrack(_track: Track, _sign = ''): PlaceEntry {
  throw new Error('todo');
}

/** Builds the ridge for an entry. Its colours and shape may still change: see `Land.ready` and `tendLand`. */
export function makeLand(_entry: PlaceEntry): Land {
  throw new Error('todo');
}

/** Call every frame for each living ridge: fades in colours and shapes that arrived late. True while something changes. */
export function tendLand(_land: Land, _dt: number): boolean {
  throw new Error('todo');
}

/** The cover cut round, or null while it loads or when there is none. */
export function discOf(_entry: PlaceEntry, _wide: boolean): CanvasImageSource | null {
  throw new Error('todo');
}

/** Paints the round cover, or a plain disc in the land's colours when there is no picture. */
export function paintDisc(_g: CanvasRenderingContext2D, _land: Land, _x: number, _y: number, _r: number, _wide: boolean): void {
  throw new Error('todo');
}

/** Calls `fn` when a cover, its colours or a measured loudness has arrived. */
export function onLandNews(_fn: () => void): () => void {
  throw new Error('todo');
}
