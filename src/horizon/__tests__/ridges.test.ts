import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Track } from '../../types';
import { computeLayout, computeRows, rowY } from '../layout';
import { landAt, paintLands, paintPageRidge, type RidgeScene } from '../ridges';
import { Spring } from '../spring';
import type { Land, LandItem, Paint, Rgb } from '../types';

const discs = vi.hoisted(() => [] as { key: string; alpha: number }[]);
vi.mock('../lands', () => ({
  paintDisc: (g: CanvasRenderingContext2D, land: Land) => discs.push({ key: land.key, alpha: g.globalAlpha }),
}));
vi.mock('../things', () => ({ thing: () => undefined }));

interface Text {
  text: string;
  x: number;
  y: number;
  size: number;
  alpha: number;
  align: string;
}

/** A canvas that remembers. Every letter is half as wide as the text is tall. */
function fakeCanvas() {
  const texts: Text[] = [];
  const paths: { points: [number, number][]; fill?: string; stroke?: string }[] = [];
  const alphas: number[] = [];
  let points: [number, number][] = [];
  let measured = 0;
  let at = { k: 1, x: 0, y: 0 };
  let alpha = 1;
  const sizeOf = (font: string): number => Number(/([\d.]+)px/.exec(font)?.[1]);
  const g = {
    font: '',
    textAlign: 'left',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: 'miter',
    get globalAlpha() {
      return alpha;
    },
    set globalAlpha(v: number) {
      alphas.push(v);
      alpha = v;
    },
    beginPath: () => {
      points = [];
    },
    moveTo: (x: number, y: number) => points.push([x, y]),
    lineTo: (x: number, y: number) => points.push([x, y]),
    closePath: () => undefined,
    arc: () => undefined,
    roundRect: () => undefined,
    fillRect: () => undefined,
    fill: () => {
      if (points.length) paths.push({ points: [...points], fill: g.fillStyle });
    },
    stroke: () => {
      paths.push({ points: [...points], stroke: g.strokeStyle });
    },
    measureText: (text: string) => {
      measured += 1;
      return { width: Array.from(text.replace(/\u200f/g, '')).length * 0.5 * sizeOf(g.font) };
    },
    setTransform: (k: number, _b: number, _c: number, _d: number, x: number, y: number) => {
      at = { k: k / L.dpr, x: x / L.dpr, y: y / L.dpr };
    },
    fillText: (text: string, x: number, y: number) =>
      texts.push({ text, x: at.x + x * at.k, y: at.y + y * at.k, size: sizeOf(g.font) * at.k, alpha, align: g.textAlign }),
  };
  return {
    g: g as unknown as CanvasRenderingContext2D,
    texts,
    paths,
    alphas,
    sheets: () => paths.filter((p) => p.fill !== undefined),
    measured: () => measured,
  };
}

const colour = (v: number): Rgb => [v, v, v];
const track = { type: 'track', track: {} as Track } as LandItem;

function landOf(i: number, more: Partial<Land> = {}, title = `Song ${i}`, item: LandItem = track): Land {
  return {
    key: `k${i}`,
    entry: { key: `k${i}`, item, title, by: `Artist ${i}`, sign: '' },
    kind: 'hills',
    thing: 'pole',
    seed: i * 7.3 + 1,
    rough: Array.from({ length: 30 }, () => 0.5),
    colors: {
      face: [100 + i, 0, 0],
      deep: colour(20),
      ink: colour(10),
      pop: colour(200),
      sky: Array.from({ length: 7 }, () => colour(180)),
      near: colour(60),
      nearInk: colour(240),
      cloud: colour(250),
      tones: [colour(90), colour(80), colour(70), colour(60)],
      spark: colour(255),
      trail: [1, 2, 3],
    },
    ready: true,
    signed: false,
    pos: new Spring(i),
    up: new Spring(1),
    born: new Spring(1),
    slide: new Spring(0),
    reach: new Spring(0),
    row: new Spring(0),
    queued: new Spring(0),
    rowIndex: -1,
    when: '3:12 PM',
    sunX: 0.75,
    sunWide: 0.75,
    d: 0,
    s: 0,
    base: 0,
    tall: 0,
    shown: false,
    discX: 0,
    discY: 0,
    discR: 0,
    over: () => 0,
    color: colour(0),
    ...more,
  };
}

const rowLand = (i: number, title?: string): Land =>
  landOf(i, { row: new Spring(i), queued: new Spring(1), rowIndex: i }, title);

const L = computeLayout(390, 844, { top: 40, bottom: 20 }, 2);

function setUp(lands: Land[], paint: Partial<Paint> = {}, scene: Partial<RidgeScene> = {}) {
  const canvas = fakeCanvas();
  const P: Paint = {
    g: canvas.g,
    L,
    time: 0,
    dt: 0.016,
    calm: true,
    q: 0,
    f: 0,
    p: 0,
    sky: { c: Array.from({ length: 7 }, () => colour(200)), ink: colour(0), dark: false },
    stage: null,
    playing: false,
    beat: 0,
    hop: 0,
    sun: { x: 200, y: 200, r: 40, rise: 1 },
    dance: new Float32Array(64),
    pointerX: 0,
    ...paint,
  };
  const S: RidgeScene = { lands, travel: 0, rows: computeRows(L, 1, 0), carried: null, stageHidden: false, ...scene };
  return { ...canvas, P, S };
}

beforeEach(() => {
  discs.length = 0;
});

describe('paintLands on the land', () => {
  it('draws nothing for an empty list', () => {
    const t = setUp([]);
    paintLands(t.P, t.S);
    expect(t.paths).toHaveLength(0);
    expect(t.texts).toHaveLength(0);
  });

  it('draws every ridge with its cover while nothing plays', () => {
    const t = setUp([landOf(0), landOf(1)]);
    paintLands(t.P, t.S);
    expect(t.sheets()).toHaveLength(2);
    expect(discs.map((d) => d.key)).toEqual(['k1', 'k0']);
    expect(t.texts.map((x) => x.text)).toContain('Song 0');
  });

  it('draws only what can be seen of 40 ridges, far ones first', () => {
    const lands = Array.from({ length: 40 }, (_, i) => landOf(i));
    const t = setUp(lands, {}, { travel: 3.5 });
    paintLands(t.P, t.S);
    const shown = lands.filter((l) => l.shown);
    expect(shown[shown.length - 1].key).toBe('k18');
    expect(lands[0].shown).toBe(false);
    const heights = t.sheets().map((s) => s.points[0][1]);
    expect(heights).toEqual([...heights].sort((a, b) => a - b));
  });

  it('hides the playing ridge in the song and leaves its cover to the sun', () => {
    const stage = landOf(0);
    const t = setUp([stage, landOf(1)], { stage });
    paintLands(t.P, t.S);
    expect(stage.shown).toBe(true);
    expect(discs.map((d) => d.key)).toEqual(['k1']);
    paintLands(t.P, { ...t.S, stageHidden: true });
    expect(stage.shown).toBe(false);
  });

  it('sinks all ridges under a page', () => {
    const stage = landOf(0);
    const t = setUp([stage, landOf(1)], { stage });
    paintLands(t.P, t.S);
    const before = stage.base;
    paintLands({ ...t.P, p: 0.5 }, t.S);
    expect(stage.base).toBeCloseTo(before + 0.21 * L.h);
    const drawn = t.paths.length;
    paintLands({ ...t.P, p: 0.99 }, t.S);
    expect(t.paths).toHaveLength(drawn);
    expect(stage.shown).toBe(false);
  });

  it('gives a collection a second sheet, and no cover to a bare ridge', () => {
    const album = landOf(0, {}, 'Album', { type: 'album' } as LandItem);
    album.entry.bare = true;
    const t = setUp([album]);
    paintLands(t.P, t.S);
    expect(t.sheets()).toHaveLength(2);
    expect(t.sheets()[1].points[0][1] - t.sheets()[0].points[0][1]).toBeCloseTo(7);
    expect(discs).toHaveLength(0);
    expect(album.discR).toBe(0);
  });

  it('writes signposts only where a group begins and has a name', () => {
    const named = landOf(0, { signed: true });
    named.entry.sign = 'Today';
    const unnamed = landOf(1, { signed: true });
    const t = setUp([named, unnamed]);
    paintLands(t.P, t.S);
    expect(t.texts.filter((x) => x.align === 'center').map((x) => x.text)).toEqual(['Today']);
  });

  it('never sets a transparency the canvas would ignore', () => {
    const stage = landOf(0, { signed: true });
    stage.entry.sign = 'Today';
    const lands = [stage, ...Array.from({ length: 6 }, (_, i) => rowLand(i + 1))];
    for (let v = 0; v <= 1; v += 0.05) {
      const t = setUp(lands, { stage, q: v });
      paintLands(t.P, t.S);
      paintLands({ ...t.P, q: 0, f: v }, t.S);
      expect(t.alphas.every((a) => a >= 0 && a <= 1)).toBe(true);
      expect(t.g.globalAlpha).toBe(1);
    }
  });
});

describe('titles', () => {
  const room = L.w - L.pad * 2;
  const draw = (title: string) => {
    const t = setUp([landOf(0, {}, title)]);
    paintLands(t.P, t.S);
    return { ...t, title: t.texts[0] };
  };

  it('keeps a short title at its size', () => {
    expect(draw('Short').title).toMatchObject({ text: 'Short', size: 41, x: L.pad });
  });

  it('shrinks a title that nearly fits', () => {
    const text = 'x'.repeat(20);
    const { title } = draw(text);
    expect(title.text).toBe(text);
    expect(title.size).toBeCloseTo(room / 10, 0);
  });

  it('cuts a long title and does not go below 62% of its size', () => {
    const { title } = draw('Song Name (feat. Somebody) [Official Video]');
    expect(title.text).toMatch(/^Song Name .*[^\s]…$/);
    expect(title.size).toBeGreaterThanOrEqual(25.4);
    expect(title.text.length * 0.5 * title.size).toBeLessThanOrEqual(room + 1);
  });

  it('keeps the dots at the end of a cut Arabic title', () => {
    const { title } = draw('أغنية '.repeat(12));
    expect(title.text.endsWith('…\u200f')).toBe(true);
    expect(title.align).toBe('left');
  });

  it('measures once, not in every frame', () => {
    const t = setUp([landOf(0, {}, 'Another very long title that has to be cut somewhere')]);
    paintLands(t.P, t.S);
    const measured = t.measured();
    expect(measured).toBeGreaterThan(0);
    paintLands(t.P, { ...t.S, travel: 0.1 });
    expect(t.measured()).toBe(measured);
  });
});

describe('the route', () => {
  const route = (scroll: number, title?: string) => {
    const lands = Array.from({ length: 30 }, (_, i) => rowLand(i, title));
    return { lands, ...setUp(lands, { f: 1, stage: lands[0] }, { rows: computeRows(L, 30, scroll) }) };
  };

  it('starts with the playing song', () => {
    const t = route(0);
    paintLands(t.P, t.S);
    expect(t.texts.slice(0, 3).map((x) => x.text)).toEqual(['Song 0', 'Artist 0', 'Now']);
    expect(t.texts[0].alpha).toBe(1);
    expect(discs.some((d) => d.key === 'k0')).toBe(false);
  });

  it('draws only the rows in the window, clear of the clouds', () => {
    const t = route(600);
    paintLands(t.P, t.S);
    const shown = t.lands.filter((l) => l.shown);
    expect(shown.length).toBeLessThan(14);
    expect(shown[0].rowIndex).toBe(8); // the first whose lower edge is still in view
    const highest = Math.min(...t.sheets().flatMap((s) => s.points.map((p) => p[1])));
    expect(highest).toBeGreaterThan(L.cloudsSong);
    expect(t.texts.some((x) => x.text === 'Song 0')).toBe(false);
  });

  it('fades the text of a row that leaves at the top', () => {
    const t = route(0);
    const alphaAt = (scroll: number): number => {
      t.texts.length = 0;
      paintLands(t.P, { ...t.S, rows: computeRows(L, 30, scroll) });
      return t.texts.find((x) => x.text === 'Song 0')?.alpha ?? 0;
    };
    expect(alphaAt(20)).toBe(1);
    const half = alphaAt(50);
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(1);
    expect(alphaAt(70)).toBe(0);
  });

  it('stops titles 12 px before the time', () => {
    const t = route(0, 'A title that is much too long for one row of the route');
    paintLands(t.P, t.S);
    const row = t.lands[1];
    const y = row.base + t.S.rows.tall * 0.26 + 2;
    const title = t.texts.find((x) => x.y === y && x.align === 'left');
    expect(title?.text).toContain('…');
    const end = (title?.x ?? 0) + (title?.text.length ?? 0) * 0.5 * (title?.size ?? 0);
    const time = L.w - L.pad - 34 - row.when.length * 0.5 * 16;
    expect(end).toBeLessThanOrEqual(time - 11);
  });

  it('draws the carried row last', () => {
    const t = route(0);
    paintLands(t.P, { ...t.S, carried: t.lands[2] });
    const texts = t.texts.filter((x) => x.text.startsWith('Song'));
    expect(texts[texts.length - 1].text).toBe('Song 2');
  });

  it('finds the row under a point, also when scrolled', () => {
    const t = route(600);
    paintLands(t.P, t.S);
    const y = rowY(t.S.rows, 12);
    expect(landAt(t.P, t.S, 100, y + 1)).toBe(t.lands[12]);
    expect(landAt(t.P, t.S, 100, y - 1)).toBe(t.lands[11]);
    expect(landAt(t.P, t.S, 100, L.cloudsSong - 5)).toBeNull();
    t.lands[12].rowIndex = -1;
    expect(landAt(t.P, t.S, 100, y + 1)).toBeNull();
  });
});

describe('landAt on the land', () => {
  it('finds the front ridge, a far ridge above it, a cover, and nothing in the sky', () => {
    const lands = [landOf(0), landOf(1), landOf(2)];
    const t = setUp(lands);
    paintLands(t.P, t.S);
    expect(landAt(t.P, t.S, 100, L.front + 40)).toBe(lands[0]);
    expect(landAt(t.P, t.S, 20, lands[1].base)).toBe(lands[1]);
    const far = lands[2];
    expect(landAt(t.P, t.S, far.discX, far.discY - far.discR + 1)).toBe(far);
    expect(landAt(t.P, t.S, 20, 60)).toBeNull();
  });
});

describe('paintPageRidge', () => {
  const paper: Rgb = [250, 240, 230];

  it('draws the paper from its edge down, without a trail while nothing plays', () => {
    const t = setUp([], { p: 1 });
    paintPageRidge(t.P, paper);
    const [sheet] = t.sheets();
    expect(sheet.fill).toBe('rgba(250,240,230,1)');
    const crest = sheet.points.map((p) => p[1]).filter((y) => y < L.h);
    expect(Math.min(...crest)).toBeGreaterThanOrEqual(L.pageTop - 24);
    expect(Math.max(...crest)).toBeLessThanOrEqual(L.pageTop);
    expect(t.paths.some((p) => p.stroke === 'rgba(1,2,3,1)')).toBe(false);
  });

  it('marks the played part up to the sun', () => {
    const t = setUp([], { p: 1, stage: landOf(0) });
    paintPageRidge(t.P, paper);
    const trail = t.paths.find((p) => p.stroke === 'rgba(1,2,3,1)');
    expect(trail?.points[trail.points.length - 1][0]).toBe(200);
  });

  it('draws nothing while no page is open', () => {
    const t = setUp([]);
    paintPageRidge(t.P, paper);
    expect(t.paths).toHaveLength(0);
  });
});
