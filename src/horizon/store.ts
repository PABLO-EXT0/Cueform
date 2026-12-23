import { create } from 'zustand';
import { useNavigationStore, type AppTab } from '../stores/useNavigationStore';
import { usePlayerStore } from '../stores/usePlayerStore';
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

type PagedTab = Extract<PageName, AppTab>;
type ListPage = Exclude<PageName, PagedTab>;

/** Where the person was before a place was opened. */
interface Stop {
  place: PlaceRef;
  tab: AppTab;
  /** What was being searched for, or null outside the search. */
  query: string | null;
}

/** What only the shell itself reads. */
interface Shell {
  /** A list page over the land, the song or the route. */
  list: ListPage | null;
  /** Places to go back to, the latest last. */
  stops: Stop[];
  /** Tabs to go back to from the page that is open, the latest last. */
  trail: AppTab[];
}

const MAX_STOPS = 12;
const HINTS_KEY = 'cueform_hints_v1';
const PENDING_SEARCH_KEY = 'cueform:pendingSearch';
const PAGE_TABS: readonly string[] = ['library', 'sound', 'plugins', 'settings'] satisfies PagedTab[];

const isPageTab = (tab: string): tab is PagedTab => PAGE_TABS.includes(tab);

/** How long a note stays: long enough to read it. */
export const noteMs = (text: string): number => Math.max(2000, text.length * 75);

/** What the window shows for a tab. `playing` is false while no song is on: the song view needs its title and buttons. */
export function viewOf(tab: AppTab, list: PageName | null, playing: boolean): { view: View; page: PageName | null } {
  if (list) return { view: 'page', page: list };
  if (isPageTab(tab)) return { view: 'page', page: tab };
  if (tab === 'lyrics' && playing) return { view: 'song', page: null };
  if (tab === 'queue') return { view: 'route', page: null };
  return { view: 'land', page: null };
}

const isPlaying = (s: { playback: { currentTrack?: unknown } }): boolean => Boolean(s.playback.currentTrack);

const nav = () => useNavigationStore.getState();
const viewNow = (): View => viewOf(nav().activeTab, useHorizon.getState().list, isPlaying(usePlayerStore.getState())).view;

/** Set while the song is asked for and the first row is starting. */
let songWhenOn = false;
usePlayerStore.subscribe((s) => {
  if (songWhenOn && s.playback.currentTrack) {
    songWhenOn = false;
    nav().setActiveTab('lyrics');
  }
});

let noteUntil = 0;
/** Kept here too, so that closed storage does not repeat a hint all evening. */
const hinted = new Set<string>();

function wasHinted(key: string): boolean {
  if (hinted.has(key)) return true;
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(HINTS_KEY) ?? '[]');
    return Array.isArray(kept) && kept.includes(key);
  } catch {
    return false;
  }
}

function keepHint(key: string): void {
  hinted.add(key);
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(HINTS_KEY) ?? '[]');
    localStorage.setItem(HINTS_KEY, JSON.stringify([...(Array.isArray(kept) ? kept : []), key]));
  } catch {
    // The hint may come again after a restart.
  }
}

const CLOSED = { list: null, menu: false, searching: false, query: '' } as const;

export const useHorizon = create<HorizonState & Shell>((set, get) => ({
  place: { kind: 'all' },
  searching: false,
  query: '',
  menu: false,
  front: null,
  note: null,
  list: null,
  stops: [],
  trail: [],

  go: (view) => {
    set(CLOSED);
    songWhenOn = false;
    const { playback } = usePlayerStore.getState();
    if (view === 'song' && !playback.currentTrack && playback.queue.length > 0) {
      // Nothing is on: the first row plays, and the song comes up once it is.
      songWhenOn = true;
      void usePlayerStore.getState().playIndex(0);
      return;
    }
    nav().setActiveTab(view === 'land' ? 'home' : view === 'song' ? 'lyrics' : 'queue');
  },

  openPage: (page) => {
    if (isPageTab(page)) {
      set(CLOSED);
      nav().setActiveTab(page);
    } else {
      set({ ...CLOSED, list: page });
    }
  },

  openPlace: (ref) => {
    const { place, stops, searching, query } = get();
    if (placeId(ref) !== placeId(place)) {
      const stop: Stop = { place, tab: nav().activeTab, query: searching ? query : null };
      set({ place: ref, stops: hasHeading(ref) ? [...stops, stop].slice(-MAX_STOPS) : [] });
    }
    set(CLOSED);
    nav().setActiveTab('home');
  },

  openSearch: (query = '') => {
    // The tab first: a change of tab closes the search.
    nav().setActiveTab('home');
    set({ ...CLOSED, searching: true, query });
  },
  setQuery: (query) => set({ query }),
  closeSearch: () => set({ searching: false, query: '' }),

  setMenu: (menu) => set({ menu }),
  setFront: (front) => set({ front }),

  say: (text) => {
    noteUntil = Date.now() + noteMs(text);
    set((s) => ({ note: { id: (s.note?.id ?? 0) + 1, text } }));
  },
  hint: (key, text) => {
    if (Date.now() < noteUntil || wasHinted(key)) return;
    keepHint(key);
    get().say(text);
  },

  back: () => {
    const { menu, searching, list, trail, place, stops } = get();
    if (menu) {
      set({ menu: false });
      return true;
    }
    if (searching) {
      get().closeSearch();
      return true;
    }
    if (list) {
      set({ list: null });
      return true;
    }
    const view = viewNow();
    if (view === 'song' || view === 'route') {
      get().go('land');
      return true;
    }
    if (view === 'page') {
      nav().setActiveTab(trail.at(-1) ?? 'home');
      return true;
    }
    if (hasHeading(place)) {
      const stop: Stop = stops.at(-1) ?? { place: { kind: 'all' }, tab: 'home', query: null };
      set({ place: stop.place, stops: stops.slice(0, -1) });
      nav().setActiveTab(stop.tab);
      if (stop.query !== null) set({ searching: true, query: stop.query });
      return true;
    }
    return false;
  },
}));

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
  const tab = useNavigationStore((s) => s.activeTab);
  const list = useHorizon((s) => s.list);
  const playing = usePlayerStore(isPlaying);
  return viewOf(tab, list, playing);
}

/** What the way back from a page leads to, for its button. */
export function useBackLabel(): string {
  const target = useNavigationStore((s) => s.activeTab);
  const list = useHorizon((s) => s.list);
  const from = useHorizon((s) => s.trail.at(-1) ?? 'home');
  const playing = usePlayerStore(isPlaying);
  const { view } = viewOf(list ? target : from, null, playing);
  return view === 'page' ? 'Back' : `Back to the ${view}`;
}

/** The query that old code leaves for the search page before it opens it. */
function takePendingSearch(): string {
  try {
    const pending = sessionStorage.getItem(PENDING_SEARCH_KEY);
    if (!pending) return '';
    sessionStorage.removeItem(PENDING_SEARCH_KEY);
    return (JSON.parse(pending) as { query?: string }).query?.trim() ?? '';
  } catch {
    return '';
  }
}

/** Tabs that lead back from `tab`: going to a page that is already on the way shortens it. */
function trailTo(tab: AppTab, from: AppTab, trail: AppTab[]): AppTab[] {
  if (!isPageTab(tab)) return [];
  const at = trail.indexOf(tab);
  return at >= 0 ? trail.slice(0, at) : [...trail, from];
}

useNavigationStore.subscribe((s, prev) => {
  if (s.activeTab !== prev.activeTab) {
    useHorizon.setState((h) => ({ ...CLOSED, trail: trailTo(s.activeTab, prev.activeTab, h.trail) }));
    if (s.activeTab === 'search') useHorizon.getState().openSearch(takePendingSearch());
  }
  const route = s.detailRoute;
  if (!route || route === prev.detailRoute) return;
  if (route.kind === 'album') {
    useHorizon.getState().openPlace({ kind: 'album', pluginId: route.pluginId, albumId: route.albumId, album: route.initialAlbum });
  } else {
    useHorizon.getState().openPlace({ kind: 'artist', pluginId: route.pluginId, artistId: route.artistId, artist: route.initialArtist });
  }
});

usePlayerStore.subscribe((s, prev) => {
  // "View lyrics" for the playing song opens the page of words; for any other song the drawer shows them.
  if (s.lyricsOpen && !prev.lyricsOpen) {
    const asked = nav().contextTrack;
    const playing = s.playback.currentTrack;
    if (playing && asked && asked.id === playing.id && asked.pluginId === playing.pluginId) {
      s.closeLyrics();
      useHorizon.getState().openPage('words');
    }
  }
});
