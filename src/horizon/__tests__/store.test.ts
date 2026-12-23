import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import type { Track } from '../../types';
import { noteMs, useHorizon, viewOf, type PlaceRef } from '../store';

const track = (id: string): Track => ({ id, pluginId: 'p', title: id, artists: ['a'], durationMs: 1000 });
const album = (id: string): PlaceRef => ({ kind: 'album', pluginId: 'p', albumId: id });

const h = () => useHorizon.getState();
const nav = () => useNavigationStore.getState();
const tab = () => nav().activeTab;

function memory(): Storage {
  const kept = new Map<string, string>();
  return {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  } as Storage;
}

function play(on: boolean): void {
  usePlayerStore.setState((s) => ({
    playback: { ...s.playback, currentTrack: on ? track('now') : undefined, queue: on ? [track('now')] : [] },
  }));
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memory());
  vi.stubGlobal('sessionStorage', memory());
  useNavigationStore.setState(useNavigationStore.getInitialState(), true);
  useHorizon.setState(useHorizon.getInitialState(), true);
  usePlayerStore.setState(usePlayerStore.getInitialState(), true);
  play(true);
});

describe('viewOf', () => {
  it('turns tabs into views', () => {
    expect(viewOf('home', null, true)).toEqual({ view: 'land', page: null });
    expect(viewOf('search', null, true)).toEqual({ view: 'land', page: null });
    expect(viewOf('lyrics', null, true)).toEqual({ view: 'song', page: null });
    expect(viewOf('queue', null, false)).toEqual({ view: 'route', page: null });
    expect(viewOf('sound', null, false)).toEqual({ view: 'page', page: 'sound' });
  });

  it('stays on the land when there is no song to go into', () => {
    expect(viewOf('lyrics', null, false).view).toBe('land');
  });

  it('puts a list page over everything', () => {
    expect(viewOf('queue', 'routeList', true)).toEqual({ view: 'page', page: 'routeList' });
  });
});

describe('pages', () => {
  it('keeps the tab under a list page and drops the list when the tab changes', () => {
    h().go('route');
    h().openPage('routeList');
    expect([tab(), h().list]).toEqual(['queue', 'routeList']);
    nav().setActiveTab('library');
    expect(h().list).toBeNull();
  });

  it('closes a list page when its own view is opened again', () => {
    h().go('song');
    h().openPage('words');
    h().go('song');
    expect(h().list).toBeNull();
  });

  it('goes back through pages to where the person came from', () => {
    h().go('song');
    h().openPage('settings');
    nav().setActiveTab('plugins');
    expect(h().back()).toBe(true);
    expect(tab()).toBe('settings');
    h().back();
    expect(tab()).toBe('lyrics');
  });

  it('does not walk in circles between two pages', () => {
    h().openPage('library');
    h().openPage('settings');
    h().openPage('library');
    h().back();
    expect(tab()).toBe('home');
  });
});

describe('places', () => {
  it('returns to the place and tab before', () => {
    h().openPlace({ kind: 'liked' });
    h().openPage('library');
    h().openPlace(album('1'));
    expect([tab(), h().place.kind]).toEqual(['home', 'album']);
    h().openPlace(album('2'));
    h().back();
    expect(h().place).toEqual(album('1'));
    h().back();
    expect([tab(), h().place.kind]).toEqual(['library', 'liked']);
    h().back();
    expect(tab()).toBe('home');
    expect(h().back()).toBe(false);
  });

  it('starts afresh from a name in the top row', () => {
    h().openPlace(album('1'));
    h().openPlace({ kind: 'playlist', id: 'x', title: 'X' });
    expect(h().back()).toBe(false);
    expect(h().place.kind).toBe('playlist');
  });

  it('only clears the view when the place is already open', () => {
    h().openPlace(album('1'));
    h().openPage('sound');
    h().openPlace(album('1'));
    expect(tab()).toBe('home');
    h().back();
    expect(h().place.kind).toBe('all');
  });

  it('returns to the search a place was found with', () => {
    h().openSearch('glass');
    h().openPlace(album('1'));
    expect(h().searching).toBe(false);
    h().back();
    expect([h().searching, h().query]).toEqual([true, 'glass']);
  });

  it('forgets the oldest of many stops', () => {
    for (let i = 0; i < 20; i += 1) h().openPlace(album(String(i)));
    let steps = 0;
    while (h().back()) steps += 1;
    // Twelve remembered stops, then once from the last album to the start.
    expect(steps).toBe(13);
    expect(h().place.kind).toBe('all');
  });
});

describe('back', () => {
  it('closes one thing at a time: menu, search, list, song, heading', () => {
    h().openPlace(album('1'));
    h().go('song');
    useHorizon.setState({ menu: true, searching: true, query: 'q', list: 'words' });
    h().back();
    expect([h().menu, h().searching]).toEqual([false, true]);
    h().back();
    expect([h().searching, h().query, h().list]).toEqual([false, '', 'words']);
    h().back();
    expect([h().list, tab()]).toEqual([null, 'lyrics']);
    h().back();
    expect([tab(), h().place.kind]).toEqual(['home', 'album']);
    h().back();
    expect(h().place.kind).toBe('all');
    expect(h().back()).toBe(false);
  });
});

describe('old code', () => {
  it('opens an album from anywhere as a place', () => {
    nav().setActiveTab('library');
    nav().openAlbum('p', '7');
    expect(h().place).toMatchObject({ kind: 'album', pluginId: 'p', albumId: '7' });
    expect([tab(), nav().detailRoute]).toEqual(['home', null]);
    h().back();
    expect(tab()).toBe('library');
  });

  it('opens an artist while the land is showing', () => {
    nav().openArtist('p', '9');
    expect(h().place).toMatchObject({ kind: 'artist', artistId: '9' });
    expect(nav().detailRoute).toBeNull();
  });

  it('opens the search with the query that was left for it, once', () => {
    sessionStorage.setItem('cueform:pendingSearch', JSON.stringify({ query: 'Halden Row' }));
    nav().setActiveTab('search');
    expect([tab(), h().searching, h().query]).toEqual(['home', true, 'Halden Row']);
    nav().setActiveTab('search');
    expect([h().searching, h().query]).toEqual([true, '']);
  });

  it('turns the old player sheet into the song', () => {
    usePlayerStore.getState().openNowPlaying();
    expect([usePlayerStore.getState().nowPlayingOpen, tab()]).toEqual([false, 'lyrics']);
  });

  it('shows words of the playing song on the page, and of other songs in the drawer', () => {
    nav().openContextMenu(track('other'));
    usePlayerStore.setState({ lyricsOpen: true });
    expect([h().list, usePlayerStore.getState().lyricsOpen]).toEqual([null, true]);
    expect(h().note).toBeNull();
    usePlayerStore.setState({ lyricsOpen: false });
    nav().openContextMenu(track('now'));
    usePlayerStore.setState({ lyricsOpen: true });
    expect(h().list).toBe('words');
  });
});

describe('notes', () => {
  it('shows the same text again under a new id', () => {
    h().say('Added');
    const first = h().note?.id;
    h().say('Added');
    expect(h().note?.id).not.toBe(first);
  });

  it('says a hint once ever, and never two at a time', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(Date.now() + 60_000);
      h().hint('one', 'First');
      expect(h().note?.text).toBe('First');
      h().hint('two', 'Second');
      expect(h().note?.text).toBe('First');
      vi.advanceTimersByTime(noteMs('First') + 1);
      const { id } = h().note!;
      h().hint('one', 'First');
      expect(h().note?.id).toBe(id);
      h().hint('two', 'Second');
      expect(h().note?.text).toBe('Second');
    } finally {
      vi.useRealTimers();
    }
  });

  it('still says hints when storage is closed, once', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('closed');
      },
    });
    vi.useFakeTimers();
    try {
      vi.setSystemTime(Date.now() + 120_000);
      h().hint('closed', 'Hello');
      expect(h().note?.text).toBe('Hello');
      const { id } = h().note!;
      vi.advanceTimersByTime(10_000);
      h().hint('closed', 'Hello');
      expect(h().note?.id).toBe(id);
    } finally {
      vi.useRealTimers();
    }
  });
});
