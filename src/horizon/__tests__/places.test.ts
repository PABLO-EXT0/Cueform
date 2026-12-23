import { describe, expect, it } from 'vitest';
import type { Album, Artist, ArtistDetail, FeedSection, Playlist, SearchResult, Track } from '../../types';
import {
  albumEntries,
  allEntries,
  artistEntries,
  feedEntries,
  signFor,
  searchEntries,
  trackEntries,
  type Heard,
  keepOnly,
} from '../data/places';
import { trackKey } from '../lands';

const track = (id: string, extra: Partial<Track> = {}): Track => ({
  id,
  pluginId: 'p',
  title: `Song ${id}`,
  artists: ['Anya Lorne'],
  durationMs: 225_000,
  ...extra,
});

/** Local time, so the tests mean the same day in every time zone. */
const local = (month: number, day: number, hour = 12, minute = 0): number =>
  new Date(2026, month - 1, day, hour, minute).getTime();

const NOW = local(12, 23, 12);
const noneHidden = () => false;

const album = (id: string, extra: Partial<Album> = {}): Album => ({
  id,
  pluginId: 'p',
  title: `Album ${id}`,
  artists: ['Halden Row'],
  releaseYear: 2024,
  ...extra,
});

describe('signFor', () => {
  it('counts calendar days, not 24-hour spans', () => {
    const now = local(12, 23, 0, 30);
    expect(signFor(local(12, 22, 23, 59), now)).toBe('Yesterday');
    expect(signFor(local(12, 23, 0, 5), now)).toBe('Today');
  });

  it('sorts a day into its band at each edge', () => {
    expect(signFor(local(12, 23), NOW)).toBe('Today');
    expect(signFor(local(12, 22), NOW)).toBe('Yesterday');
    expect(signFor(local(12, 17), NOW)).toBe('This week');
    expect(signFor(local(12, 16), NOW)).toBe('Last week');
    expect(signFor(local(12, 10), NOW)).toBe('Last week');
    expect(signFor(local(12, 9), NOW)).toBe('This month');
    expect(signFor(local(11, 23), NOW)).toBe('This month');
    expect(signFor(local(11, 22), NOW)).toBe('Long ago');
  });

  it('treats a time in the future as today', () => {
    expect(signFor(local(12, 24), NOW)).toBe('Today');
  });
});

describe('trackEntries', () => {
  it('gives repeats #1, #2 after the key', () => {
    const a = track('a');
    const b = track('b');
    const keys = trackEntries([a, b, a, a]).map((e) => e.key);
    const ka = trackKey(a);
    expect(keys).toEqual([ka, trackKey(b), `${ka}#1`, `${ka}#2`]);
  });
});

describe('allEntries', () => {
  const a = track('a');
  const b = track('b');
  const c = track('c');
  const d = track('d');

  it('lists heard songs newest first with their signs, then not heard yet', () => {
    const heard: Heard[] = [
      { track: a, at: local(12, 23, 10) },
      { track: b, at: local(12, 21, 10) },
    ];
    const entries = allEntries(heard, [c], [d], null, NOW);
    expect(entries.map((e) => [e.key, e.sign])).toEqual([
      [trackKey(a), 'Today'],
      [trackKey(b), 'This week'],
      [trackKey(c), 'Not heard yet'],
      [trackKey(d), ''],
    ]);
  });

  it('puts the playing song first under Today when it is not the newest heard', () => {
    const heard: Heard[] = [
      { track: a, at: local(12, 23, 10) },
      { track: b, at: local(12, 20, 10) },
    ];
    const entries = allEntries(heard, [], [], b, NOW);
    expect(entries.map((e) => e.key)).toEqual([trackKey(b), trackKey(a)]);
    expect(entries[0].sign).toBe('Today');
    expect(entries[1].sign).toBe('');
  });

  it('keeps the playing song in place when it is the newest heard', () => {
    const heard: Heard[] = [
      { track: a, at: local(12, 23, 10) },
      { track: b, at: local(12, 22, 10) },
    ];
    const entries = allEntries(heard, [], [], a, NOW);
    expect(entries.map((e) => e.key)).toEqual([trackKey(a), trackKey(b)]);
  });

  it('never lists a song twice', () => {
    const heard: Heard[] = [{ track: a, at: local(12, 23, 10) }];
    const entries = allEntries(heard, [a], [a], a, NOW);
    expect(entries.map((e) => e.key)).toEqual([trackKey(a)]);
  });

  it('puts the Not heard yet sign once over the whole group', () => {
    const entries = allEntries([], [c], [d], null, NOW);
    expect(entries.map((e) => e.sign)).toEqual(['Not heard yet', '']);
  });

  it('holds at most 600 entries', () => {
    const liked = Array.from({ length: 700 }, (_, i) => track(`l${i}`));
    expect(allEntries([], liked, [], null, NOW)).toHaveLength(600);
  });
});

describe('albumEntries', () => {
  it('shows the number, or the artist when it differs from the album artist', () => {
    const entries = albumEntries([
      track('t1'),
      track('t2'),
      track('t3', { artists: ['Guest X'] }),
    ]);
    expect(entries.map((e) => e.by)).toEqual(['1, 3:45', '2, 3:45', 'Guest X, 3:45']);
    expect(entries.map((e) => e.variant)).toEqual([0, 1, 2]);
    expect(entries.map((e) => e.bare)).toEqual([false, true, true]);
    expect(entries.every((e) => e.sign === '')).toBe(true);
  });
});

describe('artistEntries', () => {
  it('gives top songs, albums and singles their own signs', () => {
    const detail: ArtistDetail = {
      artist: { id: 'x', pluginId: 'p', name: 'Anya Lorne' } as Artist,
      topTracks: [track('t1'), track('t2')],
      albums: [album('alb1')],
      singles: [album('s1')],
    };
    const entries = artistEntries(detail);
    expect(entries.filter((e) => e.sign !== '').map((e) => [e.sign, e.title])).toEqual([
      ['Top songs', 'Song t1'],
      ['Albums', 'Album alb1'],
      ['Singles', 'Album s1'],
    ]);
  });
});

describe('feedEntries', () => {
  const pl: Playlist = { id: 'pl1', pluginId: 'p', title: 'Late', trackCount: 1 };
  const sections: FeedSection[] = [
    {
      id: 's1',
      title: 'Made for you',
      tracks: [track('t1'), track('h', { title: 'Hidden' })],
      albums: [album('alb1')],
      playlists: [pl],
    },
    { id: 's2', title: 'Recent', tracks: [track('t1')], albums: [], playlists: [] },
  ];

  it('signs each section and leaves hidden songs out', () => {
    const entries = feedEntries(sections, (t) => t.id === 'h');
    expect(entries.filter((e) => e.sign !== '').map((e) => e.sign)).toEqual([
      'Made for you',
      'Recent',
    ]);
    expect(entries.map((e) => e.title)).not.toContain('Hidden');
    expect(entries.map((e) => e.by)).toContain('Playlist, 1 song');
  });

  it('keeps every key unique over the whole feed', () => {
    const keys = feedEntries(sections, noneHidden).map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain('album:p:alb1');
    expect(keys).toContain('playlist:p:pl1');
    expect(keys).toContain(`${trackKey(track('t1'))}#1`);
  });
});

describe('searchEntries', () => {
  const cafe = track('cafe', { title: 'Café Noir', album: 'Dusk' });
  const others = Array.from({ length: 10 }, (_, i) => track(`blue${i}`, { title: `Blue ${i}` }));
  const own = allEntries([], [cafe, ...others], [], null, NOW);

  it('matches without accents and case', () => {
    const result: SearchResult = { tracks: [], albums: [], artists: [], playlists: [] };
    const entries = searchEntries('CAFE', own, result, noneHidden);
    expect(entries.map((e) => [e.sign, e.title])).toEqual([['Yours', 'Café Noir']]);
  });

  it('shows at most 8 own songs', () => {
    const entries = searchEntries('blue', own, null, noneHidden);
    expect(entries).toHaveLength(8);
    expect(entries.every((e) => e.sign === '' || e.sign === 'Yours')).toBe(true);
  });

  it('does not repeat an own song among the catalog songs', () => {
    const result: SearchResult = {
      tracks: [cafe, track('other', { title: 'Café Other' })],
      albums: [album('alb1')],
      artists: [],
      playlists: [],
    };
    const entries = searchEntries('cafe', own, result, noneHidden);
    expect(entries.map((e) => [e.sign, e.title])).toEqual([
      ['Yours', 'Café Noir'],
      ['Songs', 'Café Other'],
      ['Albums', 'Album alb1'],
    ]);
    const keys = entries.map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('is empty for an empty query', () => {
    expect(searchEntries('  ', own, null, noneHidden)).toEqual([]);
  });
});

describe('keepOnly', () => {
  const entry = (key: string, sign = '') => ({ key, sign, title: key, by: '', item: { type: 'track' } }) as never;
  const list = [entry('a', 'Songs'), entry('b'), entry('c', 'Albums'), entry('d', 'Mixes'), entry('e')];

  it('hands the signpost to the next ridge of the group, not to the next group', () => {
    const kept = keepOnly(list, (e) => ['b', 'e'].includes(e.key));
    expect(kept.map((e) => [e.key, e.sign])).toEqual([['b', 'Songs'], ['e', 'Mixes']]);
  });

  it('keeps entries that did not change', () => {
    expect(keepOnly(list, () => true).every((e, i) => e === list[i])).toBe(true);
  });
});
