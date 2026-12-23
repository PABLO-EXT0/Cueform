import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Heading, NamesRow } from '../ui/PlaceNames';
import { MenuList } from '../ui/CloudMenu';
import { TopBar, UntilLabel } from '../ui/TopBar';

// The store and the data modules are filled in elsewhere; these tests only need their shape.
const h = vi.hoisted(() => ({
  view: 'land' as string,
  page: null as string | null,
  searching: false,
  queue: [] as unknown[],
  until: '2:54 PM' as string | null,
}));

vi.mock('../store', () => ({
  useHorizon: (select: (s: Record<string, unknown>) => unknown) =>
    select({ searching: h.searching, menu: false, go: () => {}, setMenu: () => {}, openSearch: () => {}, openPlace: () => {}, back: () => true, place: { kind: 'all' } }),
  useView: () => ({ view: h.view, page: h.page }),
  placeId: (ref: { kind: string }) => ref.kind,
  hasHeading: (ref: { kind: string }) => ref.kind === 'album' || ref.kind === 'artist' || ref.kind === 'catalog',
}));
vi.mock('../data/route', () => ({ musicUntil: () => h.until }));
vi.mock('../data/usePlace', () => ({
  usePlaceNames: () => [],
  usePlaceHeading: () => ({ title: '', sub: '' }),
}));
vi.mock('../../stores/usePlayerStore', () => ({
  usePlayerStore: Object.assign((select: (s: unknown) => unknown) => select({ playback: { queue: h.queue, queueIndex: 0, status: 'playing' }, sleepTimer: { mode: 'off' } }), {
    subscribe: () => () => {},
  }),
}));
vi.mock('../../stores/useDownloadStore', () => ({ useDownloadStore: (select: (s: unknown) => unknown) => select({ activeCount: 0 }) }));
vi.mock('../../stores/useSettingsStore', () => ({
  useSettingsStore: (select: (s: unknown) => unknown) => select({ theme: 'system', setTheme: async () => {} }),
}));
vi.mock('../../utils/pulse', () => ({ pulse: () => {} }));

const track = { id: 't', pluginId: 'p', title: 'Song', artists: ['A'], durationMs: 1000 };

describe('UntilLabel', () => {
  it('shows the clock time the music ends', () => {
    const html = renderToStaticMarkup(<UntilLabel until="2:54 PM" repeating={false} empty={false} />);
    expect(html).toContain('Music until');
    expect(html).toContain('<b>2:54 PM</b>');
  });

  it('says the music keeps going when it repeats', () => {
    const html = renderToStaticMarkup(<UntilLabel until={null} repeating empty={false} />);
    expect(html).toContain('Music keeps going');
    expect(html).not.toContain('<b>');
  });

  it('says Cueform when nothing is queued', () => {
    expect(renderToStaticMarkup(<UntilLabel until={null} repeating={false} empty />)).toBe('Cueform');
  });
});

describe('NamesRow', () => {
  const names = [
    { ref: { kind: 'all' } as never, title: 'All' },
    { ref: { kind: 'liked' } as never, title: 'Liked' },
  ];

  it('presses only the open name and puts the chevron on it', () => {
    const html = renderToStaticMarkup(<NamesRow names={names} open="liked" onPick={() => {}} />);
    expect(html).toMatch(/aria-pressed="false"[^>]*><span class="hz-place-name">All/);
    expect(html).toMatch(/aria-pressed="true"[^>]*><span class="hz-place-name">Liked/);
    expect(html.match(/<svg/g)?.length).toBe(1);
  });

  it('cuts long names with the ellipsis class', () => {
    const html = renderToStaticMarkup(<NamesRow names={names} open="all" onPick={() => {}} />);
    expect(html).toContain('class="hz-place-name"');
  });
});

describe('Heading', () => {
  it('names its button after the kind of place and keeps the title in its own direction', () => {
    const html = renderToStaticMarkup(
      <Heading title="Glass Meridian" sub="Halden Row, 2024" kind="album" onBack={() => {}} onMore={() => {}} />,
    );
    expect(html).toContain('aria-label="What to do with this album"');
    expect(html).toContain('aria-label="Back"');
    expect(html).toMatch(/dir="auto"[^>]*>Glass Meridian/);
    expect(html).toContain('Halden Row, 2024');
  });
});

describe('MenuList', () => {
  it('lists the five words in order, then the three light choices', () => {
    const html = renderToStaticMarkup(<MenuList downloads={0} theme="system" onPick={() => {}} onTheme={() => {}} />);
    const order = ['Library', 'Sound', 'Plugins', 'Settings', 'Remote', 'By the hour', 'Day', 'Night'].map((w) => html.indexOf(w));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('shows the running downloads after Library only when there are some', () => {
    const none = renderToStaticMarkup(<MenuList downloads={0} theme="system" onPick={() => {}} onTheme={() => {}} />);
    const some = renderToStaticMarkup(<MenuList downloads={3} theme="system" onPick={() => {}} onTheme={() => {}} />);
    expect(none).not.toContain('hz-menu-count');
    expect(some).toMatch(/Library<span class="hz-menu-count">3<\/span>/);
  });

  it('says when a remote is on', () => {
    const html = renderToStaticMarkup(<MenuList downloads={0} remote theme="system" onPick={() => {}} onTheme={() => {}} />);
    expect(html).toMatch(/Remote<span class="hz-menu-count">On<\/span>/);
  });

  it('presses the chosen light', () => {
    const html = renderToStaticMarkup(<MenuList downloads={0} theme="dark" onPick={() => {}} onTheme={() => {}} />);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Night/);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Day/);
  });
});

describe('TopBar', () => {
  beforeEach(() => {
    h.queue = [track];
    h.until = '2:54 PM';
  });

  it('shows the search and the menu on the land', () => {
    h.view = 'land';
    h.searching = false;
    const html = renderToStaticMarkup(<TopBar />);
    expect(html).toContain('aria-label="Search"');
    expect(html).toContain('aria-label="Menu"');
    expect(html).toContain('aria-label="Show what plays next"');
    expect(html).not.toContain('Options for this song');
  });

  it('shows only the options in the song, and a way back to the land', () => {
    h.view = 'song';
    const html = renderToStaticMarkup(<TopBar />);
    expect(html).toContain('aria-label="Options for this song"');
    expect(html).toContain('aria-label="Back to the land"');
    expect(html).not.toContain('aria-label="Search"');
  });

  it('is not there while searching or on a page', () => {
    h.view = 'land';
    h.searching = true;
    expect(renderToStaticMarkup(<TopBar />)).toBe('');
    h.searching = false;
    h.view = 'page';
    expect(renderToStaticMarkup(<TopBar />)).toBe('');
    h.view = 'land';
  });

  it('is a plain word, not a button, when nothing is queued', () => {
    h.queue = [];
    const html = renderToStaticMarkup(<TopBar />);
    expect(html).toContain('Cueform');
    expect(html).not.toContain('Show what plays next');
  });
});
