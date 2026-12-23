import { create } from 'zustand';
import type { Album, Artist, Playlist } from '../types';
import type { PlaceEntry, View } from './types';

/** Somewhere to travel. */
export type PlaceRef =
  | { kind: 'all' }
  | { kind: 'new' }
  | { kind: 'liked' }
  | { kind: 'albums' }
  | { kind: 'downloads' }
  /** One of the person's own playlists. */
  | { kind: 'playlist'; id: string; title: string }
  /** A playlist from a catalog. */
  | { kind: 'catalog'; playlist: Playlist }
  | { kind: 'album'; pluginId: string; albumId: string; album?: Album }
  | { kind: 'artist'; pluginId: string; artistId: string; artist?: Artist };

/** Pages of paper that rise over the land. The `...List` ones show as a plain list what is otherwise land or rows. */
export type PageName = 'library' | 'sound' | 'plugins' | 'settings' | 'words' | 'routeList' | 'searchList' | 'albumList' | 'artistList';

export interface HorizonState {
  place: PlaceRef;
  searching: boolean;
  query: string;
  menu: boolean;
  /** The ridge in front. */
  front: PlaceEntry | null;
  /** The last thing said to the person; a new `id` shows it again. */
  note: { id: number; text: string } | null;

  /** Opens the land, the song or the route. */
  go: (view: Exclude<View, 'page'>) => void;
  openPage: (page: PageName) => void;
  /** Travels somewhere; `back` returns to where you were. */
  openPlace: (ref: PlaceRef) => void;
  openSearch: (query?: string) => void;
  setQuery: (query: string) => void;
  closeSearch: () => void;
  setMenu: (open: boolean) => void;
  setFront: (entry: PlaceEntry | null) => void;
  say: (text: string) => void;
  /** Says something only the first time ever. */
  hint: (key: string, text: string) => void;
  /** One step back. False when there is nothing left to close. */
  back: () => boolean;
}

export const useHorizon = create<HorizonState>(() => {
  throw new Error('todo');
});

/** True for places with a heading of their own instead of a name in the row at the top. */
export const hasHeading = (ref: PlaceRef): boolean => ref.kind === 'album' || ref.kind === 'artist' || ref.kind === 'catalog';

export const placeId = (ref: PlaceRef): string => {
  switch (ref.kind) {
    case 'playlist':
      return `playlist:${ref.id}`;
    case 'catalog':
      return `catalog:${ref.playlist.pluginId}:${ref.playlist.id}`;
    case 'album':
      return `album:${ref.pluginId}:${ref.albumId}`;
    case 'artist':
      return `artist:${ref.pluginId}:${ref.artistId}`;
    default:
      return ref.kind;
  }
};

/** What the window shows now. Follows the app's own tabs, so `setActiveTab` from anywhere works. */
export function useView(): { view: View; page: PageName | null } {
  throw new Error('todo');
}
