import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PlaceRef } from '../store';
import { emptyStand, standLabels } from '../ui/Stand';
import { SearchRow } from '../ui/SearchBar';
import { sheetActions } from '../ui/PlaceSheet';

vi.mock('../store', () => ({ useHorizon: () => null }));
vi.mock('../data/usePlace', () => ({ usePlace: () => null }));

const album = { id: 'a1', pluginId: 'p', title: 'Halden Row', artists: ['Mira'] } as never;
const artist = { id: 'r1', pluginId: 'p', name: 'Mira' } as never;

const labelsOf = (ref: PlaceRef) => sheetActions(ref, true, false).map((a) => a.label);

describe('stand labels', () => {
  it('offers Play and Add for a song that is not on the route', () => {
    expect(standLabels({ kind: 'track', current: false, playing: false, queued: false })).toEqual({ go: 'Play', add: 'Add' });
  });

  it('offers Play and On the route for a queued song', () => {
    expect(standLabels({ kind: 'track', current: false, playing: false, queued: true })).toEqual({ go: 'Play', add: 'On the route' });
  });

  it('offers Pause and Open for the playing song', () => {
    expect(standLabels({ kind: 'track', current: true, playing: true, queued: true })).toEqual({ go: 'Pause', add: 'Open' });
  });

  it('offers Play and Open for the paused song', () => {
    expect(standLabels({ kind: 'track', current: true, playing: false, queued: true })).toEqual({ go: 'Play', add: 'Open' });
  });

  it('offers Play and Open for an album, artist or playlist', () => {
    expect(standLabels({ kind: 'album', current: false, playing: false, queued: false })).toEqual({ go: 'Play', add: 'Open' });
  });
});

describe('empty place on the stand', () => {
  const none = { entries: [], loading: false, empty: 'Nothing here yet' };

  it('shows nothing when the place has ridges', () => {
    expect(emptyStand({ entries: [{}] as never, loading: false, empty: 'x' }, true)).toBeNull();
  });

  it('says Looking while the place loads', () => {
    expect(emptyStand({ ...none, loading: true }, false)).toEqual({ text: 'Looking', offer: null });
  });

  it('shows the error in place of the empty text, with another try', () => {
    expect(emptyStand({ ...none, error: 'Offline' }, false)).toEqual({ text: 'Offline', offer: 'again' });
  });

  it('offers Search on an empty land', () => {
    expect(emptyStand(none, true)).toEqual({ text: 'Nothing here yet', offer: 'search' });
    expect(emptyStand(none, false)).toEqual({ text: 'Nothing here yet', offer: null });
  });

  it('leads to the plugins while there is no catalog to search', () => {
    expect(emptyStand(none, true, false)).toEqual({ text: 'Nothing here yet', offer: 'plugins' });
  });
});

describe('the row under the search field', () => {
  it('lists recent searches and offers Forget these', () => {
    const html = renderToStaticMarkup(
      <SearchRow items={['Halden', 'Mira']} list={false} looking={false} onPick={() => {}} onList={() => {}} onForget={() => {}} />,
    );
    expect(html).toContain('Halden');
    expect(html).toContain('Mira');
    expect(html).toContain('Forget these');
  });

  it('leaves out Forget these while suggestions are shown', () => {
    const html = renderToStaticMarkup(
      <SearchRow items={['Halden Row']} list={false} looking={false} onPick={() => {}} onList={() => {}} />,
    );
    expect(html).not.toContain('Forget these');
  });

  it('offers See as a list only when results are there, and Looking while asking', () => {
    const ready = renderToStaticMarkup(<SearchRow items={[]} list looking={false} onPick={() => {}} onList={() => {}} />);
    const asking = renderToStaticMarkup(<SearchRow items={[]} list={false} looking onPick={() => {}} onList={() => {}} />);
    expect(ready).toContain('See as a list');
    expect(ready).not.toContain('Looking');
    expect(asking).toContain('Looking');
    expect(asking).not.toContain('See as a list');
  });
});

describe('the place sheet lines', () => {
  it('gives an album its play, save, download and list lines', () => {
    expect(labelsOf({ kind: 'album', pluginId: 'p', albumId: 'a1', album })).toEqual([
      'Play',
      'Shuffle',
      'Add all to the route',
      'Save',
      'Download all',
      'Look for changes',
      'See as a list',
    ]);
  });

  it('shows Saved for an album that is in the library', () => {
    const lines = sheetActions({ kind: 'album', pluginId: 'p', albumId: 'a1', album }, true, true).map((a) => a.label);
    expect(lines).toContain('Saved');
    expect(lines).not.toContain('Save');
  });

  it('gives an artist save and a list, but no download', () => {
    expect(labelsOf({ kind: 'artist', pluginId: 'p', artistId: 'r1', artist })).toEqual([
      'Play',
      'Shuffle',
      'Add all to the route',
      'Save',
      'Look for changes',
      'See as a list',
    ]);
  });

  it('gives a catalog playlist a save to the library and a download, with no list', () => {
    const playlist = { id: 'x', pluginId: 'p', title: 'Mix', trackCount: 3 };
    expect(labelsOf({ kind: 'catalog', playlist })).toEqual([
      'Play',
      'Shuffle',
      'Add all to the route',
      'Save to your library',
      'Download all',
      'Look for changes',
    ]);
  });

  it('sends the library places to the library list', () => {
    expect(labelsOf({ kind: 'liked' })).toContain('See as a list');
    expect(labelsOf({ kind: 'downloads' })).toContain('See as a list');
    expect(labelsOf({ kind: 'new' })).not.toContain('See as a list');
  });

  it('leaves out every line that needs songs when the place has none', () => {
    expect(sheetActions({ kind: 'new' }, false, false).map((a) => a.id)).toEqual(['again']);
    expect(sheetActions({ kind: 'liked' }, false, false).map((a) => a.id)).toEqual(['list']);
  });
});
