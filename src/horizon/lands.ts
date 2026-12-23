import { coverColors } from '../components/tape/coverColors';
import { onTapeData, waveOf } from '../components/tape/tapeData';
import { isYoutubeThumb } from '../components/shared/Art';
import { generateWaveform } from '../components/shared/uiMath';
import { useSettingsStore } from '../stores/useSettingsStore';
import type { Track } from '../types';
import { css } from './color';
import { hash, mix, seedOf, smooth } from './math';
import { landColors, mixLandColors } from './palette';
import { Spring } from './spring';
import { lookOf, roughOf } from './terrain';
import type { Land, LandColors, PlaceEntry } from './types';

export const trackKey = (t: Pick<Track, 'pluginId' | 'id'>): string => `${t.pluginId}:${t.id}`;

/** A ridge for a song, by itself. */
export function entryOfTrack(track: Track, sign = ''): PlaceEntry {
  return {
    key: trackKey(track),
    item: { type: 'track', track },
    title: track.title,
    by: track.artists.join(', ') || 'Unknown artist',
    artworkUrl: track.artworkUrl,
    sign,
  };
}

// ---------- news ----------

const listeners = new Set<() => void>();
/** Up by one with all news, so that a ridge only looks for changes when there may be some. */
let version = 0;
let stopTape: (() => void) | null = null;

function news(): void {
  version += 1;
  listeners.forEach((fn) => fn());
}

/** Calls `fn` when a cover, its colours or a measured loudness has arrived. */
export function onLandNews(fn: () => void): () => void {
  listeners.add(fn);
  stopTape ??= onTapeData(news);
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0) {
      stopTape?.();
      stopTape = null;
    }
  };
}

// ---------- ridges ----------

/** Longest wait for a cover's colours before a ridge rises without them. */
const PATIENCE = 0.7;
const FADE = 0.5;
const COLLECTION_POINTS = 60;

/** What a ridge is changing into. */
interface Growth {
  entry: PlaceEntry;
  age: number;
  /** The cover's own colours are in. */
  known: boolean;
  version: number;
  /** The cover could not be loaded, so its colours are made up. */
  noPicture: boolean;
  wave: number[];
  colorT: number;
  colorFrom: LandColors;
  colorTo: LandColors;
  roughT: number;
  roughFrom: number[];
  roughTo: number[];
}

const growths = new WeakMap<Land, Growth>();

const waveFor = ({ item, key }: PlaceEntry): number[] =>
  item.type === 'track' ? waveOf(item.track) : generateWaveform(key, COLLECTION_POINTS);

/** Known colours are always the same object, made-up ones are new each time. */
const hasColors = (url: string, key: string): boolean => coverColors(url, key) === coverColors(url, key);

const grown = (l: Land): boolean => l.born.x > 0;

function colorTowards(land: Land, own: Growth): void {
  own.colorFrom = land.colors;
  own.colorTo = landColors(coverColors(own.entry.artworkUrl, own.entry.key), own.entry.variant);
  own.colorT = 0;
}

/** Asks for the cover's colours; they are taken over when they are there. */
function askColors(land: Land, own: Growth): void {
  const { artworkUrl: url, key } = own.entry;
  const arrived = () => {
    if (own.entry.artworkUrl !== url) return;
    own.known = true;
    colorTowards(land, own);
  };
  if (!url || hasColors(url, key)) {
    arrived();
    return;
  }
  coverColors(url, key, () => {
    arrived();
    news();
  });
}

/** Builds the ridge for an entry. Its colours and shape may still change: see `Land.ready` and `tendLand`. */
export function makeLand(entry: PlaceEntry): Land {
  const n = seedOf(entry.key) % 9973;
  const seed = 1 + n * 0.073;
  const colors = landColors(coverColors(entry.artworkUrl, entry.key), entry.variant);
  const wave = waveFor(entry);
  const rough = roughOf(wave, seed);
  const land: Land = {
    key: entry.key,
    entry,
    ...lookOf(seed),
    seed,
    rough,
    colors,
    ready: false,
    signed: false,
    pos: new Spring(0, 70, 15),
    up: new Spring(1, 90, 13),
    born: new Spring(0, 92, 11.5),
    slide: new Spring(0, 170, 22),
    reach: new Spring(0, 210, 13),
    row: new Spring(0, 130, 19),
    queued: new Spring(0, 90, 15),
    rowIndex: -1,
    when: '',
    sunX: [0.7, 0.86, 0.78][n % 3] + 0.03 * hash(n, 9),
    sunWide: [0.6, 0.9, 0.75][n % 3] + 0.05 * hash(n, 9),
    d: 0,
    s: 0,
    base: 0,
    tall: 0,
    shown: false,
    discX: 0,
    discY: 0,
    discR: 0,
    over: () => 0,
    color: colors.face,
  };
  const own: Growth = {
    entry,
    age: 0,
    known: false,
    version,
    noPicture: false,
    wave,
    colorT: 1,
    colorFrom: colors,
    colorTo: colors,
    roughT: 1,
    roughFrom: rough,
    roughTo: rough,
  };
  growths.set(land, own);
  askColors(land, own);
  // What is there from the start needs no fading in.
  if (own.known) {
    own.colorT = 1;
    land.colors = own.colorTo;
    land.ready = true;
  }
  return land;
}

/** Looks whether something better has arrived since the last time. */
function lookForNews(land: Land, own: Growth): void {
  const wave = waveFor(own.entry);
  if (own.entry.item.type === 'track' && wave !== own.wave) {
    own.wave = wave;
    own.roughFrom = land.rough;
    own.roughTo = roughOf(wave, land.seed);
    own.roughT = 0;
  }
  const url = own.entry.artworkUrl;
  if (!url) return;
  const missing = missingPicture(url);
  // The cover came at a later try, so now its colours can be read as well.
  if (own.noPicture && !missing) askColors(land, own);
  own.noPicture = missing;
}

/** Call every frame for each living ridge: fades in colours and shapes that arrived late. True while something changes. */
export function tendLand(land: Land, dt: number): boolean {
  const own = growths.get(land);
  if (!own) return false;
  own.age += dt;
  if (land.entry !== own.entry) {
    const was = own.entry;
    own.entry = land.entry;
    if (was.artworkUrl !== land.entry.artworkUrl || was.variant !== land.entry.variant) askColors(land, own);
  }
  if (own.version !== version) {
    own.version = version;
    lookForNews(land, own);
  }
  if (!land.ready && (own.known || own.age >= PATIENCE)) land.ready = true;

  const step = grown(land) ? dt / FADE : 1;
  const busy = own.colorT < 1 || own.roughT < 1;
  if (own.colorT < 1) {
    own.colorT = Math.min(1, own.colorT + step);
    land.colors = own.colorT < 1 ? mixLandColors(own.colorFrom, own.colorTo, smooth(own.colorT)) : own.colorTo;
  }
  if (own.roughT < 1) {
    own.roughT = Math.min(1, own.roughT + step);
    const t = smooth(own.roughT);
    land.rough = own.roughT < 1 ? own.roughFrom.map((v, i) => mix(v, own.roughTo[i], t)) : own.roughTo;
  }
  return busy;
}

// ---------- covers cut round ----------

const MAX_DISCS = 48;
const RETRY_MS = 60_000;
/** Cuts the black bars off a YouTube thumbnail. */
const YOUTUBE_ZOOM = 1.34;

interface Disc {
  url: string;
  picture: HTMLCanvasElement | null;
  failedAt: number;
}

const discs = new Map<string, Disc>();

const missingPicture = (url: string): boolean => {
  let missing = false;
  for (const disc of discs.values()) if (disc.url === url && !disc.picture && disc.failedAt > 0) missing = true;
  return missing;
};

function cutRound(img: HTMLImageElement, size: number, zoom: number): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.beginPath();
  g.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2);
  g.clip();
  const { naturalWidth: w, naturalHeight: h } = img;
  const side = Math.min(w, h) / zoom;
  if (side > 0) g.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size);
  else g.drawImage(img, 0, 0, size, size);
  return canvas;
}

function loadDisc(disc: Disc, size: number, zoom: number): void {
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    disc.picture = cutRound(img, size, zoom);
    disc.failedAt = 0;
    news();
  };
  img.onerror = () => {
    disc.failedAt = performance.now();
    news();
  };
  img.src = disc.url;
}

/** The cover cut round, or null while it loads or when there is none. */
export function discOf(entry: PlaceEntry, wide: boolean): CanvasImageSource | null {
  const url = entry.artworkUrl;
  if (!url || typeof Image === 'undefined') return null;
  const size = wide ? 360 : 256;
  const zoom = isYoutubeThumb(url) && useSettingsStore.getState().artCrop === 'fill' ? YOUTUBE_ZOOM : 1;
  const key = `${size} ${zoom} ${url}`;
  let disc = discs.get(key);
  if (disc) {
    // Last in the map is used last.
    discs.delete(key);
    discs.set(key, disc);
    if (!disc.picture && disc.failedAt > 0 && performance.now() - disc.failedAt > RETRY_MS) {
      disc.failedAt = 0;
      loadDisc(disc, size, zoom);
    }
    return disc.picture;
  }
  if (discs.size >= MAX_DISCS) discs.delete(discs.keys().next().value as string);
  disc = { url, picture: null, failedAt: 0 };
  discs.set(key, disc);
  loadDisc(disc, size, zoom);
  return null;
}

/** Paints the round cover, or a plain disc in the land's colours when there is no picture. */
export function paintDisc(g: CanvasRenderingContext2D, land: Land, x: number, y: number, r: number, wide: boolean): void {
  if (r <= 0) return;
  const picture = discOf(land.entry, wide);
  if (picture) {
    g.drawImage(picture, x - r, y - r, r * 2, r * 2);
    return;
  }
  for (const [color, size] of [
    [land.colors.pop, r],
    [land.colors.face, r * 0.36],
  ] as const) {
    g.fillStyle = css(color);
    g.beginPath();
    g.arc(x, y, size, 0, Math.PI * 2);
    g.fill();
  }
}
