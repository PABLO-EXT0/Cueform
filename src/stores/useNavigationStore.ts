import { create } from 'zustand';
import type { Album, Artist, NavTab, Track } from '../types';

/** Top-level application navigation tab. */
export type AppTab = NavTab;

/** Active drill-down detail route rendered inside `<main>`, or `null` for root tab views. */
export type DetailRoute =
  | { kind: 'album'; pluginId: string; albumId: string; initialAlbum?: Album }
  | { kind: 'artist'; pluginId: string; artistId: string; initialArtist?: Artist }
  | null;

export interface NavigationStoreState {
  activeTab: AppTab;
  detailRoute: DetailRoute;
  contextTrack: Track | null;
  /** Set when the menu was opened on one place in the queue, so duplicates stay apart. */
  contextQueueIndex: number | null;
  setActiveTab: (tab: AppTab) => void;
  openAlbum: (pluginId: string, albumId: string, initialAlbum?: Album) => void;
  openArtist: (pluginId: string, artistId: string, initialArtist?: Artist) => void;
  closeDetail: () => void;
  openContextMenu: (track: Track, queueIndex?: number) => void;
  closeContextMenu: () => void;
}

/** Zustand store managing root tabs, album/artist drill-down routes, and track context menus. */
export const useNavigationStore = create<NavigationStoreState>((set) => ({
  activeTab: 'home',
  detailRoute: null,
  contextTrack: null,
  contextQueueIndex: null,

  setActiveTab: (tab) => set({ activeTab: tab, detailRoute: null }),

  openAlbum: (pluginId, albumId, initialAlbum) =>
    set({
      detailRoute: { kind: 'album', pluginId, albumId, initialAlbum },
    }),

  openArtist: (pluginId, artistId, initialArtist) =>
    set({
      detailRoute: { kind: 'artist', pluginId, artistId, initialArtist },
    }),

  closeDetail: () => set({ detailRoute: null }),

  openContextMenu: (track, queueIndex) =>
    set({ contextTrack: track, contextQueueIndex: queueIndex ?? null }),

  closeContextMenu: () => set({ contextTrack: null }),
}));
