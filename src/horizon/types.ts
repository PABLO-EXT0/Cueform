import type { Album, Artist, Playlist, Track, UserPlaylist } from '../types';
import type { Spring } from './spring';

/** Red, green and blue, 0..255. */
export type Rgb = [number, number, number];

// ---------- what the land is made of ----------

/** Anything that can stand as a ridge. */
export type LandItem =
  | { type: 'track'; track: Track }
  | { type: 'album'; album: Album }
  | { type: 'artist'; artist: Artist }
  | { type: 'playlist'; playlist: Playlist }
  | { type: 'userPlaylist'; playlist: UserPlaylist };

export interface PlaceEntry {
  /** Unique within a place. A song's first appearance has `trackKey(track)`, the same as in the queue. */
  key: string;
  item: LandItem;
  title: string;
  /** Second line: the artist, "Album, 2024", "12 songs". */
  by: string;
  artworkUrl?: string;
  /** Signpost over the first ridge of a group: "Today", "Albums". Empty for none. */
  sign: string;
  /** Songs of one album share a cover: 1, 2, 3, ... give their ridges different tones of it. 0 is the plain cover colour. */
  variant?: number;
  /** No round cover behind the ridge. */
  bare?: boolean;
}

/** A set of ridges to travel over. */
export interface Place {
  /** Changes only when the person goes somewhere else, not when its songs change. */
  id: string;
  title: string;
  entries: PlaceEntry[];
  loading: boolean;
  error?: string;
  /** Said when there are no ridges. */
  empty: string;
}

/** A song in the queue, from the playing one on. */
export interface QueueEntry {
  /** `trackKey` for a song's first appearance, `trackKey#1` for its second. */
  key: string;
  /** Place in the player's queue. */
  index: number;
  entry: PlaceEntry;
  track: Track;
}

export type SkylineKind = 'hills' | 'dunes' | 'peaks' | 'blocks' | 'spires' | 'waves' | 'flats';
export type ThingKind = 'pole' | 'lamp' | 'pine' | 'reed' | 'branch' | 'bush' | 'chimney' | 'mast' | 'buoy';

/** The colours a song's land and sky are painted with, all made from its cover. */
export interface LandColors {
  face: Rgb;
  deep: Rgb;
  ink: Rgb;
  pop: Rgb;
  /** The sky in the song: seven rings, from the sun outwards. */
  sky: Rgb[];
  /** The ridge nearest to you in the song, and what is written on it. */
  near: Rgb;
  nearInk: Rgb;
  cloud: Rgb;
  /** Far skyline, then the three strips from far to near. */
  tones: [Rgb, Rgb, Rgb, Rgb];
  spark: Rgb;
  trail: Rgb;
}

/** One ridge, alive: its shape, colours, springs, and where it was drawn last. */
export interface Land {
  key: string;
  entry: PlaceEntry;
  kind: SkylineKind;
  thing: ThingKind;
  seed: number;
  /** Skyline heights 0..1, `CELLS` of them. */
  rough: number[];
  colors: LandColors;
  /** The cover's colours are in (or will not come), so the ridge can be shown. */
  ready: boolean;
  /** First of its group: carries the signpost. */
  signed: boolean;
  /** Place in line, how far it stands up, the first rise, sideways shift, swelling under a pointer. */
  pos: Spring;
  up: Spring;
  born: Spring;
  slide: Spring;
  reach: Spring;
  /** Row in the route, and 1 while it is in the route. */
  row: Spring;
  queued: Spring;
  /** Place in the route: 0 is the playing song, -1 is not in it. */
  rowIndex: number;
  /** Clock time it starts, for its row: "3:12 PM". */
  when: string;
  /** Where its cover waits, as a share of the width, on a phone and on a wide window. */
  sunX: number;
  sunWide: number;
  /** Written by `paintLands`, read when something is pressed. */
  d: number;
  s: number;
  base: number;
  tall: number;
  shown: boolean;
  discX: number;
  discY: number;
  discR: number;
  over: (x: number) => number;
  color: Rgb;
}

// ---------- measures ----------

/** A strip of land that passes by in the song. */
export interface Strip {
  y: number;
  tall: number;
  /** Pixels per second of music. */
  speed: number;
  /** Beats per skyline cell. */
  every: number;
  salt: number;
  /** How fast it leaves when the song changes, 1 is the width of the window. */
  pace: number;
}

export interface Inset {
  top: number;
  bottom: number;
}

/** Every size on the screen, worked out once per window size. In CSS pixels. */
export interface Layout {
  w: number;
  h: number;
  /** 768 px and up: the desktop arrangement. */
  wide: boolean;
  /** Canvas pixels per CSS pixel. */
  dpr: number;
  inset: Inset;
  pad: number;
  /** Share of the width the sun's path leaves free on each side. */
  side: number;
  horizon: number;
  /** Where the ridge in front stands. */
  front: number;
  tall: number;
  songLine: number;
  /** Where "now" is on the strips. */
  nowX: number;
  strips: [Strip, Strip, Strip];
  /** Top of the song's title and buttons. */
  songTop: number;
  /** Height for the big words and their size. */
  wordsH: number;
  wordSize: number;
  /** Lower edge of the clouds: over the land (two lines of words), in the song (one line), with the menu open. */
  cloudsLand: number;
  cloudsSong: number;
  cloudsMenu: number;
  /** Where a page's paper begins. */
  pageTop: number;
}

/** The route's rows. `scroll` moves them up. */
export interface Rows {
  count: number;
  top: number;
  tall: number;
  scroll: number;
  /** Largest useful `scroll`. */
  max: number;
}

// ---------- sound ----------

/** What is known about how a song sounds. Times in seconds. */
export interface Score {
  dur: number;
  /** Length of a beat; 0.5 while it is not known. */
  beat: number;
  /** When the low drum and the snare are struck, in order. Empty while unknown. */
  kicks: ArrayLike<number>;
  snares: ArrayLike<number>;
  /** Loudness 0..1 at a moment. */
  level: (t: number) => number;
  /** Loudness 0..1 of the voice and lead, or null when it is not known. */
  tune: ((t: number) => number) | null;
  /** Up by one whenever something new was learned. */
  version: number;
}

/** A song's sound as the backend knows it. */
export interface ScoreData {
  durationMs: number;
  beatMs: number;
  /** In ms, ascending. */
  kicks: number[];
  snares: number[];
  /** Loudness 0..255 for every 100 ms: everything, and the middle of the sound (voice and lead). */
  loud: number[];
  tune: number[];
  /** Share of the song that has been heard, 0..1. A measured song is 1. */
  known: number;
}

// ---------- painting ----------

export interface SkyNow {
  /** Seven flat colours from the sun outwards. */
  c: Rgb[];
  ink: Rgb;
  dark: boolean;
}

/** A beat on its way out through the sky. */
export interface Ring {
  age: number;
  force: number;
}

/** Everything a painter may read for one frame. */
export interface Paint {
  g: CanvasRenderingContext2D;
  L: Layout;
  /** Seconds, for slow movement. Stands still when `calm`. */
  time: number;
  dt: number;
  calm: boolean;
  /** 0 travelling over the land, 1 down in the song. */
  q: number;
  /** 1 when the coming songs lie flat as rows. */
  f: number;
  /** 1 when a page of paper has risen. */
  p: number;
  sky: SkyNow;
  /** The land of the playing song. */
  stage: Land | null;
  playing: boolean;
  /** Springs struck by the drums. */
  beat: number;
  hop: number;
  sun: { x: number; y: number; r: number; rise: number };
  /** 64 bars of 0..1 that dance with the music. */
  dance: Float32Array;
  /** Where the pointer is, for ridges that swell. */
  pointerX: number;
}

// ---------- the scene and the people using it ----------

export type View = 'land' | 'song' | 'route' | 'page';

/** What the scene asks the app to do. */
export interface SceneEvents {
  /** Another ridge is in front, or the one in front changed. */
  front: (entry: PlaceEntry | null) => void;
  /** The ridge in front was pressed. */
  press: (entry: PlaceEntry) => void;
  /** Long press or right click. `queueIndex` when it was a row of the route. */
  context: (entry: PlaceEntry, queueIndex: number | null) => void;
  go: (view: View) => void;
  seek: (ms: number) => void;
  toggle: () => void;
  next: () => void;
  prev: () => void;
  playQueue: (index: number) => void;
  removeQueue: (index: number) => void;
  moveQueue: (from: number, to: number) => void;
  /** Something to tell the person, once. */
  hint: (key: string, text: string) => void;
  /** The sky behind the phone's own status bar turned dark or light. */
  bars: (dark: boolean) => void;
}

/** What the app tells the scene. */
export interface SceneInput {
  view: View;
  place: Place;
  queue: QueueEntry[];
  status: 'idle' | 'loading' | 'playing' | 'paused' | 'error';
  /** The search field or the menu is open. */
  searching: boolean;
  menu: boolean;
  /** `system` follows the time of day. */
  theme: 'system' | 'light' | 'dark';
  /** Colour of a page. */
  paper: Rgb;
  calm: boolean;
}

/** Parts of the page the scene moves and fades itself, every frame. */
export type LayerName = 'top' | 'places' | 'stand' | 'song' | 'clock' | 'words' | 'route' | 'page' | 'mini';

/** What hands can do to the scene. Implemented by `Scene`, used by `input.ts`. */
export interface Hands {
  readonly layout: Layout;
  readonly view: View;
  readonly events: SceneEvents;
  /** Ridge or row under a point. */
  at: (x: number, y: number) => Land | null;
  isStage: (land: Land) => boolean;
  onSun: (x: number, y: number) => boolean;
  /** Close enough to the song's far skyline to take hold of time there. */
  onSkyline: (y: number) => boolean;
  /** A ridge swells under the pointer; null lets go. */
  reach: (land: Land | null, x: number) => void;
  /** Keeps the picture moving after any touch. */
  wake: () => void;

  // travelling
  readonly travel: number;
  /** Ridges in this place. */
  readonly count: number;
  /** The land follows a finger. */
  drift: (to: number) => void;
  /** Let go at a speed in ridges per second; stops on a ridge. */
  settle: (speed: number) => void;
  /** Wheel: moves by part of a ridge and settles by itself. */
  roll: (by: number) => void;
  /** Arrow keys: whole ridges. */
  step: (by: number) => void;
  /** Brings a ridge to the front. */
  travelTo: (land: Land) => void;

  // the sun
  /** Song time under a point, in ms. */
  timeAt: (x: number) => number;
  /** Holds the sun at a time; null lets go without moving. */
  scrub: (ms: number | null) => void;

  // the song
  /** Pulled down by hand: 1 in the song, 0 back on the land. */
  sink: (part: number) => void;

  // the route
  readonly rows: Rows;
  scrollRows: (by: number) => void;
  flingRows: (speed: number) => void;
  slideRow: (land: Land, dx: number) => void;
  /** Lets a row go: off the route, or back. */
  dropSlide: (land: Land, off: boolean) => void;
  /** Lifts a row and moves it with the hand; `dropRow` puts it down where it is. */
  carry: (land: Land, dy: number) => void;
  dropRow: () => void;
}
