import type { Album, Track } from '../types';
import type { ScoreData } from '../horizon/types';

/** Shared dev-only fixture data for the remote and local previews. */
const HUES: Array<[string, string, string]> = [
  ['#e8a05a', '#8e3b5c', '#2a1a3a'],
  ['#4f8fa8', '#1d3b5c', '#0f1a2e'],
  ['#c9b06a', '#6b5a2a', '#1e1a0e'],
  ['#7fb685', '#2c5a4a', '#0e2420'],
  ['#d96b6b', '#7a2a3c', '#24111a'],
  ['#9a82d0', '#4a3a8a', '#1a1438'],
  ['#e0d6c0', '#8a7f66', '#2e2a22'],
  ['#f08a5d', '#b83b5e', '#3a1530'],
];

export function artFor(seed: string): string {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const [a, b, c] = HUES[h % HUES.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset=".6" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient></defs><rect width="100" height="100" fill="url(#g)"/></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const t = (id: string, title: string, artist: string, album: string, secs: number): Track => ({
  id,
  pluginId: 'mock',
  title,
  artists: [artist],
  album,
  durationMs: secs * 1000,
});

export const QUEUE: Track[] = [
  t('t0', 'Last Light Over Water', 'Halden Row', 'Glass Meridian', 201),
  t('t1', 'Neon Cathedral', 'Halden Row', 'Glass Meridian', 223),
  t('t2', 'Salt Flats at Dusk', 'Marrow & Pine', 'Low Season', 238),
  t('t3', 'Paper Lanterns', 'Odessa Vale', 'Embers, Vol. 2', 197),
  t('t4', 'Low Tide Radio', 'The Quiet Hours', 'Static Bloom', 262),
  t('t5', 'Velvet Static', 'Kiln', 'Static Bloom', 214),
  t('t6', 'Northbound', 'Anya Lorne', 'Meridian', 245),
  t('t7', 'Cartographer', 'Glass Meridian', 'Atlas', 231),
  t('t8', 'Harbour Lights', 'Halden Row', 'Low Season', 207),
  t('t9', 'Ashes in Stereo', 'Halden Row', 'Embers, Vol. 2', 219),
];

export const ALBUMS = [
  ['a1', 'Glass Meridian', 'Halden Row'],
  ['a2', 'Low Season', 'Halden Row'],
  ['a3', 'Embers, Vol. 2', 'Halden Row'],
  ['a4', 'Static Bloom', 'The Quiet Hours'],
  ['a5', 'Atlas', 'Glass Meridian'],
  ['a6', 'Meridian', 'Anya Lorne'],
].map(([id, title, artist]) => ({ id, pluginId: 'mock', title, artists: [artist] }));

// ---------- the local preview: the 24 songs of the mockup's library ----------

export type Colors = { ground: string; deep: string; ink: string; pop: string };
export type SectionName = 'intro' | 'verse' | 'chorus' | 'fill' | 'break' | 'outro';
export type Form = Array<[SectionName, number]>;

const SUNG: Form = [['intro', 4], ['verse', 8], ['chorus', 8], ['fill', 4], ['verse', 8], ['chorus', 8], ['break', 8], ['chorus', 8], ['outro', 4]];
const LONG: Form = SUNG.map(([name, bars]): [SectionName, number] => [name, bars * 2]);
const TUNE: Form = [['intro', 8], ['verse', 12], ['chorus', 12], ['break', 8], ['verse', 8], ['chorus', 16], ['outro', 6]];
const TUNE_LONG: Form = [['intro', 12], ['verse', 20], ['chorus', 24], ['break', 12], ['verse', 12], ['chorus', 24], ['outro', 8]];
const SLOW: Form = [['intro', 4], ['verse', 10], ['chorus', 12], ['break', 6], ['chorus', 12], ['outro', 6]];

/** Lyrics of the mockup's verse, verse two and chorus, in the order they are sung. */
const sung = (verse: string[], verse2: string[], chorus: string[]) => [...verse, ...chorus, ...verse2, ...chorus];

export interface LibrarySong {
  id: string;
  title: string;
  artist: string;
  album: string;
  year: number;
  colors: Colors;
  bpm: number;
  energy: number;
  /** Days since it was last heard. */
  days: number;
  form: Form;
  /** Lines in order. Times are not in the mockup: they are spread over the song. */
  words?: string[];
  /** Words without timing: shown as plain text. */
  unsynced?: boolean;
}

export const LIBRARY: LibrarySong[] = [
  { id: 'red-eye-home', title: 'Red Eye Home', artist: 'Nova Kite', album: 'Cabin Pressure', year: 2026, colors: { ground: '#a82c14', deep: '#6d160b', ink: '#fff1e8', pop: '#ffb56b' }, bpm: 104, energy: 0.62, days: 0, form: SUNG,
    words: sung(['Window seat, the city going small', 'Counting every light I used to call', 'Coffee cold and half the cabin sleeps', 'I keep the promises the runway keeps'], ['Morning finds the wing and turns it gold', 'Every mile is one less mile to hold', 'Say my name before the wheels come down', 'I can hear you over all this sound'], ['Red eye home, red eye home', 'Leave the porch light, leave the radio on', 'I was gone but I was never gone', 'Red eye home']) },
  { id: 'night-ferry', title: 'Night Ferry', artist: 'Saint Harbor', album: 'Far Side Lights', year: 2025, colors: { ground: '#0b3d49', deep: '#052028', ink: '#e8f7f6', pop: '#ffc978' }, bpm: 82, energy: 0.34, days: 1, form: SUNG,
    words: sung(['Last boat out and nobody\u2019s talking', 'Engines hum what the harbor forgot', 'You left your coat on the upper deck', 'I wore it till the rain gave up'], ['Somebody\u2019s sleeping on somebody\u2019s shoulder', 'Salt in the coffee, salt in the air', 'I wrote your number on a paper cup', 'And watched it sail away from there'], ['Carry me over, carry me slow', 'Every light on the water knows', 'Carry me over, don\u2019t let me go', 'Till the far side shows']) },
  { id: 'olive-court', title: 'Olive Court', artist: 'Marlo Finch', album: 'Match Point', year: 2024, colors: { ground: '#6c6b26', deep: '#45441a', ink: '#f7f5e1', pop: '#d9e83a' }, bpm: 90, energy: 0.42, days: 2, form: TUNE },
  { id: 'soft-static', title: 'Soft Static', artist: 'June Arcade', album: 'Soft Static', year: 2026, colors: { ground: '#e58ba2', deep: '#c35f7c', ink: '#36101f', pop: '#7a1236' }, bpm: 76, energy: 0.3, days: 0, form: SUNG,
    words: sung(['You come in like a far-off station', 'Half a chorus, half a storm', 'I stay up for the in-between', 'Where your voice is almost warm'], ['Pink light under the bedroom door', 'Somebody laughing two floors down', 'I hold the dial like a hand', 'And turn the whole night round'], ['Soft static, stay with me', 'Blur the edges, let it be', 'Soft static, say my name', 'Every frequency the same']) },
  { id: 'coral-branches', title: 'Coral Branches', artist: 'Tide Choir', album: 'Reef Songs', year: 2025, colors: { ground: '#3a1a49', deep: '#220d2e', ink: '#fbeffc', pop: '#ff8a4c' }, bpm: 118, energy: 0.72, days: 4, form: TUNE_LONG },
  { id: 'neon-cathedral', title: 'Neon Cathedral', artist: 'Halden Row', album: 'Glass Meridian', year: 2024, colors: { ground: '#4a2106', deep: '#241003', ink: '#fff3d6', pop: '#ffb52a' }, bpm: 122, energy: 0.86, days: 0, form: LONG, unsynced: true,
    words: sung(['Lights come on along the water', 'One by one they learn your name', 'I keep the radio on softly', 'So the quiet stays away'], ['There is salt upon the railing', 'There is thunder in the wood', 'If you hear me, turn the dial up', 'I would find you if I could'], ['Hold the line until the morning', 'Hold the line and let it ring', 'Every window is a signal', 'Every signal is a string']) },
  { id: 'salt-flats', title: 'Salt Flats at Dusk', artist: 'Marrow & Pine', album: 'Low Season', year: 2023, colors: { ground: '#6a78b0', deep: '#4b5689', ink: '#fbf5ff', pop: '#ffc9a6' }, bpm: 72, energy: 0.16, days: 6, form: SUNG,
    words: sung(['Nothing here is taller than we are', 'The sky came down to drink', 'Walk a while and lose the car', 'It\u2019s further than you think'], ['Your shadow makes it to the hills', 'Before you\u2019ve tied your shoe', 'The ground is holding very still', 'The ground is holding you'], ['Oh, the light goes long', 'Oh, the light goes long', 'And I can see tomorrow', 'Before tomorrow\u2019s gone']) },
  { id: 'paper-lanterns', title: 'Paper Lanterns', artist: 'Odessa Vale', album: 'Small Fires', year: 2026, colors: { ground: '#12293a', deep: '#0a1824', ink: '#fdf3e4', pop: '#ff9a4a' }, bpm: 100, energy: 0.5, days: 3, form: SUNG,
    words: sung(['We wrote the wishes small enough to burn', 'You held the match, I held my breath', 'One by one we watched them learn', 'How to be lighter than the rest'], ['Someone\u2019s kid is counting them out loud', 'Somewhere past a hundred they give in', 'A little weather and a little crowd', 'And every one of them is going thin'], ['Up, up, paper and flame', 'Take the year and take my name', 'Up, up, over the wall', 'We\u2019re not heavy after all']) },
  { id: 'northbound', title: 'Northbound', artist: 'Anya Lorne', album: 'Platform 9 Weather', year: 2025, colors: { ground: '#2f4f55', deep: '#17292e', ink: '#f0f5f5', pop: '#ff7a33' }, bpm: 168, energy: 0.93, days: 1, form: LONG,
    words: sung(['Rails are singing under my feet', 'Stations folding into the dark', 'Somebody saved me half of a seat', 'Somebody saved me half of a heart'], ['Window writing on window rain', 'Fields go by like a deck of cards', 'I said your name to a passing train', 'It took it all the way to the yards'], ['Northbound, don\u2019t look down', 'Cold air, city sound', 'Northbound, turn around', 'No I won\u2019t, no I won\u2019t now']) },
  { id: 'cartographer', title: 'Cartographer', artist: 'Glass Meridian', album: 'Atlas', year: 2024, colors: { ground: '#dccfa9', deep: '#bfae80', ink: '#16382b', pop: '#d2341b' }, bpm: 112, energy: 0.55, days: 9, form: TUNE_LONG },
  { id: 'low-tide-radio', title: 'Low Tide Radio', artist: 'The Quiet Hours', album: 'Static Bloom', year: 2022, colors: { ground: '#b5a68f', deep: '#8e806b', ink: '#211d18', pop: '#1d4c55' }, bpm: 72, energy: 0.24, days: 14, form: SLOW },
  { id: 'lemon-season', title: 'Lemon Season', artist: 'Isla Moreau', album: 'Sunday Shirt', year: 2026, colors: { ground: '#8ec9e6', deep: '#5ea7cb', ink: '#0d3347', pop: '#ffd21a' }, bpm: 114, energy: 0.8, days: 0, form: SUNG,
    words: sung(['Blue plate, yellow on the sill', 'You dance like the kettle\u2019s going to boil', 'Sunday shirt and a parking bill', 'Sugar on your thumb and a little soil'], ['Neighbor knocks to turn it down', 'Then he\u2019s dancing in the hall', 'We\u2019re the loudest house in town', 'And we\u2019re not even home at all'], ['It\u2019s lemon season, squeeze the day', 'Turn it up till the neighbors stay', 'It\u2019s lemon season, take it slow', 'Sweet and sour\u2019s the way we go']) },
  { id: 'slow-machines', title: 'Slow Machines', artist: 'Kestrel Yard', album: 'Shift Work', year: 2023, colors: { ground: '#0f4a3c', deep: '#08291f', ink: '#f6eedd', pop: '#f0b63a' }, bpm: 96, energy: 0.66, days: 11, form: TUNE },
  { id: 'blue-kitchen', title: 'Blue Kitchen', artist: 'Marlo Finch', album: 'Match Point', year: 2024, colors: { ground: '#1c46b4', deep: '#123082', ink: '#f3f6ff', pop: '#a9c2ff' }, bpm: 126, energy: 0.46, days: 8, form: TUNE_LONG },
  { id: 'velvet-hour', title: 'ساعة المخمل', artist: 'June Arcade', album: 'Velvet Hour', year: 2025, colors: { ground: '#0c3d2f', deep: '#05211a', ink: '#e6fff3', pop: '#5fd8a2' }, bpm: 70, energy: 0.28, days: 2, form: SLOW,
    words: ['الضوء ينزل على الماء ببطء', 'وأسمع صوتك من بعيد', 'خذني إلى المدينة النائمة', 'حيث تنطفئ النوافذ واحدة واحدة', 'ساعة المخمل تمر ولا ترجع', 'فلنبقَ قليلًا تحت النجوم', 'ساعة المخمل تمر ولا ترجع'] },
  { id: 'embers', title: 'Embers', artist: 'Odessa Vale', album: 'Embers, Vol. 2', year: 2024, colors: { ground: '#2b1a17', deep: '#120a08', ink: '#ffeede', pop: '#ff6a2a' }, bpm: 80, energy: 0.4, days: 5, form: SLOW },
  { id: 'tall-grass', title: 'Tall Grass', artist: 'Anya Lorne', album: 'Tall Grass', year: 2022, colors: { ground: '#5a6a24', deep: '#35400f', ink: '#fbf8dc', pop: '#f3e27a' }, bpm: 98, energy: 0.52, days: 12, form: TUNE },
  { id: 'second-moon', title: 'Second Moon', artist: 'Saint Harbor', album: 'Far Side Lights', year: 2025, colors: { ground: '#3a3e53', deep: '#232634', ink: '#f5efe4', pop: '#e7dcc8' }, bpm: 60, energy: 0.06, days: 7, form: SLOW },
  { id: 'atlas', title: 'Atlas', artist: 'Glass Meridian', album: 'Atlas', year: 2024, colors: { ground: '#1a34d6', deep: '#0f1f96', ink: '#ffffff', pop: '#ff6f52' }, bpm: 128, energy: 0.9, days: 3, form: TUNE_LONG },
  { id: 'sunday-slow', title: 'Sunday Slow', artist: 'Isla Moreau', album: 'Sunday Shirt', year: 2026, colors: { ground: '#d4704f', deep: '#a84c30', ink: '#2a0f06', pop: '#ffe2c4' }, bpm: 74, energy: 0.2, days: 0, form: SLOW },
  { id: 'north-sea-disco', title: 'North Sea Disco', artist: 'Kestrel Yard', album: 'Shift Work', year: 2023, colors: { ground: '#8e1350', deep: '#560931', ink: '#ffeaf2', pop: '#ff8fb8' }, bpm: 120, energy: 0.88, days: 5, form: TUNE_LONG },
  { id: 'cinder-block', title: 'Cinder Block Love (feat. Lila Park & The Night Choir) [Official Video]', artist: 'Nova Kite', album: 'Cabin Pressure', year: 2026, colors: { ground: '#63605c', deep: '#3f3d3a', ink: '#ffffff', pop: '#ff9bb0' }, bpm: 98, energy: 0.7, days: 10, form: TUNE },
  { id: 'wild-telephone', title: 'Wild Telephone', artist: 'Tide Choir', album: 'Reef Songs', year: 2025, colors: { ground: '#f39a1a', deep: '#cf7505', ink: '#3a0a06', pop: '#c3201c' }, bpm: 132, energy: 0.97, days: 6, form: TUNE_LONG },
  { id: 'quiet-engine', title: 'Quiet Engine', artist: 'The Quiet Hours', album: 'Static Bloom', year: 2022, colors: { ground: '#1b1d22', deep: '#0d0e11', ink: '#f3f1ee', pop: '#ff6a3d' }, bpm: 108, energy: 0.58, days: 13, form: TUNE_LONG },
];

const LIBRARY_BY_ID = new Map(LIBRARY.map((s) => [s.id, s]));

/** Liked songs, most recently liked first. */
export const LIKED_IDS = ['red-eye-home', 'lemon-season', 'soft-static', 'night-ferry', 'paper-lanterns', 'atlas', 'sunday-slow', 'velvet-hour'];
/** Songs with a finished download. */
export const DOWNLOADED_IDS = ['night-ferry', 'salt-flats', 'neon-cathedral', 'olive-court', 'second-moon', 'embers'];
/** The queue as the mockup lines it up: the first is played, the second is on. */
export const QUEUE_IDS = ['lemon-season', 'red-eye-home', 'soft-static', 'night-ferry', 'wild-telephone', 'olive-court', 'atlas', 'paper-lanterns', 'sunday-slow'];
/** Songs that never get a score. */
export const NO_SCORE_IDS = ['olive-court', 'slow-machines'];
/** The song whose score is unknown until six seconds of it have played. */
export const LATE_SCORE_ID = 'lemon-season';
/** Downloads in progress and failed, besides the finished ones. */
export const RUNNING_IDS = ['northbound', 'tall-grass'];
export const FAILED_ID = 'quiet-engine';

export const LYRIC_START_MS = 8_000;
export const LYRIC_STEP_MS = 5_000;

export interface PlaylistDef {
  id: string;
  title: string;
  own: boolean;
  /** Track ids, library songs and catalog songs alike. */
  songs: string[];
}

function hashOf(s: string): number {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

// ---------- covers ----------

/** A generated cover in the song's four colours. Eight styles, chosen by the seed. */
export function coverSvg(c: Colors, style: number): string {
  const { ground: g, deep: d, ink: k, pop: p } = c;
  let body: string;
  switch (style % 8) {
    case 0:
      body = `<rect width="100" height="100" fill="${g}"/><circle cx="50" cy="42" r="20" fill="${p}"/>${[62, 68, 74, 80, 86, 92].map((y) => `<rect y="${y}" width="100" height="2.5" fill="${d}"/>`).join('')}`;
      break;
    case 1:
      body = `<rect width="100" height="100" fill="${g}"/><circle cx="50" cy="50" r="44" fill="${d}"/><circle cx="64" cy="36" r="12" fill="${p}"/><circle cx="30" cy="70" r="4" fill="${k}"/>`;
      break;
    case 2: {
      const squares = [];
      for (let i = 0; i < 5; i += 1) for (let j = 0; j < 5; j += 1) if ((i + j) % 2) squares.push(`<rect x="${i * 20}" y="${j * 20}" width="20" height="20" fill="${d}"/>`);
      body = `<rect width="100" height="100" fill="${g}"/>${squares.join('')}<rect x="40" y="40" width="20" height="20" fill="${p}"/>`;
      break;
    }
    case 3:
      body = `<rect width="100" height="100" fill="${g}"/><path d="M0 46 Q25 36 50 46 T100 46 L100 100 L0 100Z" fill="${d}"/><path d="M0 64 Q25 54 50 64 T100 64 L100 100 L0 100Z" fill="${p}"/><path d="M0 82 Q25 72 50 82 T100 82 L100 100 L0 100Z" fill="${k}"/>`;
      break;
    case 4:
      body = `<rect width="100" height="100" fill="${g}"/><polygon points="0,0 100,0 0,100" fill="${d}"/><line x1="0" y1="100" x2="100" y2="0" stroke="${p}" stroke-width="4"/><circle cx="72" cy="72" r="6" fill="${k}"/>`;
      break;
    case 5: {
      const dots = [];
      for (let r = 0; r < 5; r += 1) for (let q = 0; q < 5; q += 1) dots.push(`<circle cx="${10 + q * 20}" cy="${10 + r * 20}" r="${2 + ((r * q + r) % 4) * 1.5}" fill="${(r + q) % 3 === 0 ? p : d}"/>`);
      body = `<rect width="100" height="100" fill="${g}"/>${dots.join('')}`;
      break;
    }
    case 6:
      body = `<rect width="100" height="100" fill="${g}"/><path d="M28 100V50A22 22 0 0 1 72 50V100Z" fill="${p}"/><path d="M40 100V56A10 10 0 0 1 60 56V100Z" fill="${d}"/><circle cx="50" cy="28" r="5" fill="${k}"/>`;
      break;
    default:
      body = `<rect width="100" height="100" fill="${g}"/><circle cx="50" cy="62" r="18" fill="${p}"/><rect y="70" width="100" height="30" fill="${d}"/><path d="M0 72 Q30 62 55 70 T100 66" stroke="${k}" stroke-width="2" fill="none"/>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/** A song's cover: its own generated one, or the mockup's file when `covers` (a folder address) is given. */
function coverOf(song: LibrarySong, covers?: string): string {
  return covers ? `${covers}/${song.id}.jpg` : coverSvg(song.colors, hashOf(song.id));
}

// ---------- tracks and albums ----------

function barsOf(form: Form): number {
  return form.reduce((sum, [, bars]) => sum + bars, 0);
}

function durationOf(song: LibrarySong): number {
  return Math.round((barsOf(song.form) * 4 * 60_000) / song.bpm);
}

const trackOf = (song: LibrarySong, covers?: string): Track => ({
  id: song.id,
  pluginId: 'mock',
  title: song.title,
  artists: [song.artist],
  album: song.album,
  albumId: `album:${song.album}`,
  durationMs: durationOf(song),
  artworkUrl: coverOf(song, covers),
});

const libraryTracks = (covers?: string): Track[] => LIBRARY.map((s) => trackOf(s, covers));

/** The library's albums with their songs, in the order the songs were first met. */
export function libraryAlbums(covers?: string): Array<{ album: Album; tracks: Track[] }> {
  const groups = new Map<string, Track[]>();
  for (const track of libraryTracks(covers)) groups.set(track.album ?? '', [...(groups.get(track.album ?? '') ?? []), track]);
  return [...groups].map(([title, tracks]) => ({
    album: {
      id: `album:${title}`,
      pluginId: 'mock',
      title,
      artists: [tracks[0].artists[0]],
      artworkUrl: tracks[0].artworkUrl,
      releaseYear: LIBRARY.find((s) => s.album === title)?.year,
      trackCount: tracks.length,
    },
    tracks,
  }));
}

// Words for the title of catalog songs, chosen so that the titles of one album differ.
const ADJ = ['Low', 'Paper', 'Blue', 'Second', 'Little', 'Glass', 'Warm', 'Empty', 'Iron', 'Silver', 'Distant', 'Early'];
const NOUN = ['Harbour', 'Window', 'Tide', 'Station', 'Field', 'Hour', 'Kettle', 'Gate', 'Road', 'Lamp', 'Rain', 'Signal'];

const CATALOG_DEFS = [
  { title: 'Tidal Drawings', artist: 'Tide Choir', year: 2024, count: 10, style: 2 },
  { title: 'Night Market Sessions', artist: 'Saint Harbor', year: 2023, count: 12, style: 5 },
  { title: 'Quiet Districts', artist: 'The Quiet Hours', year: 2021, count: 8, style: 7 },
  { title: 'Glass Tide', artist: 'Tide Choir', year: 2025, count: 1, style: 0 },
  { title: 'Porch Light', artist: 'Nova Kite', year: 2026, count: 1, style: 3 },
];

/** Albums and singles that are only in the catalog. Each album shares one cover. */
export const CATALOG: Array<{ album: Album; tracks: Track[] }> = CATALOG_DEFS.map((def, a) => {
  const seed = hashOf(def.title);
  const song = LIBRARY[seed % LIBRARY.length];
  const artwork = coverSvg(song.colors, def.style);
  const tracks: Track[] = Array.from({ length: def.count }, (_, k) => {
    const title = `${ADJ[(k * 5 + seed) % ADJ.length]} ${NOUN[(k * 7 + seed) % NOUN.length]}`;
    return {
      id: `cat${a}-${k}`,
      pluginId: 'mock',
      title,
      artists: [def.artist],
      album: def.title,
      albumId: `album:${def.title}`,
      durationMs: (170 + ((k * 23) % 90)) * 1000,
      artworkUrl: artwork,
    };
  });
  return {
    album: {
      id: `album:${def.title}`,
      pluginId: 'mock',
      title: def.title,
      artists: [def.artist],
      artworkUrl: artwork,
      releaseYear: def.year,
      trackCount: def.count,
    },
    tracks,
  };
});

/** Songs of a big library: generated titles, the covers and colours of the mockup's songs. */
export function bigTracks(count: number, covers?: string): Track[] {
  return Array.from({ length: count }, (_, i) => {
    const song = LIBRARY[i % LIBRARY.length];
    const title = `${ADJ[i % ADJ.length]} ${NOUN[Math.floor(i / ADJ.length) % NOUN.length]} ${Math.floor(i / (ADJ.length * NOUN.length)) + 1}`;
    return {
      id: `big-${i}`,
      pluginId: 'mock',
      title,
      artists: [song.artist],
      album: song.album,
      albumId: `album:${song.album}`,
      durationMs: (150 + ((i * 37) % 150)) * 1000,
      artworkUrl: coverOf(song, covers),
    };
  });
}

export const PLAYLISTS: PlaylistDef[] = [
  { id: 'late', title: 'Late night drive', own: true, songs: ['neon-cathedral', 'northbound', 'red-eye-home', 'quiet-engine', 'velvet-hour', 'atlas'] },
  { id: 'focus', title: 'Focus', own: true, songs: ['cartographer', 'second-moon', 'low-tide-radio', 'olive-court', 'coral-branches'] },
  { id: 'sunday', title: 'Sunday slow', own: false, songs: ['sunday-slow', 'lemon-season', 'blue-kitchen', 'salt-flats', 'tall-grass'] },
  { id: 'gym', title: 'Gym', own: false, songs: ['wild-telephone', 'north-sea-disco', 'atlas', 'cinder-block', 'northbound', 'slow-machines'] },
  { id: 'morning', title: 'Morning Mist', own: false, songs: CATALOG[2].tracks.map((x) => x.id).concat(CATALOG[3].tracks.map((x) => x.id)) },
];

// ---------- words ----------

/** The words of a song: lines with a start time each, or plain text, or nothing. */
export function wordsOf(id: string): { lines: string[]; unsynced: boolean } | null {
  const song = LIBRARY_BY_ID.get(id);
  if (!song?.words) return null;
  return { lines: song.words, unsynced: song.unsynced === true };
}

// ---------- score ----------

const LEVEL: Record<SectionName, number> = { intro: 0.35, verse: 0.6, chorus: 0.95, fill: 0.75, break: 0.3, outro: 0.4 };

/** Which section a song is in at `ms`, with the form's bars spread over the duration. */
function levelAt(form: Form, durationMs: number, ms: number): number {
  const barMs = durationMs / barsOf(form);
  let edge = 0;
  for (const [name, bars] of form) {
    edge += bars * barMs;
    if (ms < edge) return LEVEL[name];
  }
  return LEVEL.outro;
}

/** A steady tempo, kicks and snares in one of four patterns, loudness by section, and a singing line. */
export function scoreOf(track: Track): ScoreData {
  const song = LIBRARY_BY_ID.get(track.id);
  const form = song?.form ?? SUNG;
  const energy = song?.energy ?? 0.6;
  const durationMs = track.durationMs;
  const h = hashOf(track.id);
  const beat = 60_000 / (78 + (h % 61));
  const pattern = (h >>> 8) % 4;
  const kicks: number[] = [];
  const snares: number[] = [];
  const beats = Math.floor(durationMs / beat);
  for (let b = 0; b < beats; b += 1) {
    const at = Math.round(b * beat);
    const pos = b % 4;
    if (pattern === 0) {
      kicks.push(at);
      if (pos === 1 || pos === 3) snares.push(at);
    } else if (pattern === 1) {
      if (pos === 0 || pos === 2) kicks.push(at);
      if (pos === 1 || pos === 3) snares.push(at);
    } else if (pattern === 2) {
      if (pos === 0) kicks.push(at);
      if (pos === 2) snares.push(at);
    } else {
      const eighth = b % 8;
      if (eighth === 0 || eighth === 3 || eighth === 5) kicks.push(at);
      if (eighth === 4 || eighth === 7) snares.push(at);
    }
  }
  const samples = Math.ceil(durationMs / 100);
  const loud: number[] = [];
  const tune: number[] = [];
  for (let s = 0; s < samples; s += 1) {
    const ms = s * 100;
    const level = levelAt(form, durationMs, ms);
    const wobble = 0.92 + 0.08 * Math.sin((ms / beat) * (Math.PI / 2));
    const value = Math.min(1, level * wobble * (0.7 + 0.3 * energy));
    loud.push(Math.round(255 * value));
    const melody = 0.85 + 0.15 * Math.sin(s * 0.37 + (h % 7));
    tune.push(Math.round(255 * Math.min(1, value * 0.8 * melody)));
  }
  return { durationMs, beatMs: Math.round(beat), kicks, snares, loud, tune, known: 1 };
}
