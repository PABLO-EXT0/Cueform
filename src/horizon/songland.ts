import { css } from './color';
import { cut } from './cut';
import { clamp, hash, lastAt, smooth } from './math';
import { CELLS, crest } from './terrain';
import { diamond, thing } from './things';
import type { Land, Paint, Score, Strip, ThingKind } from './types';
import type { Sparks } from './things';

export interface SongPaint {
  land: Land;
  score: Score;
  /** The moment the land shows, in seconds. */
  t: number;
  /** Seconds of music per skyline cell: a beat when the scene knew it as the song began. Fixed for the song, so the land never jumps. */
  cell: number;
  /** Sideways shift while the song changes, in pixels. */
  shift: number;
  /** Draw the whole-song skyline too. */
  far: boolean;
  /** How far the bright line along that skyline reaches, in pixels. */
  doneX: number;
}

/** Drums closer than this, in seconds, share one thing, so that things never overlap. */
const APART = 0.24;
/** Seconds the near strip takes to change from scenery to drums. */
const CHANGE = 0.8;
/** Average distance of scenery in cells. With `JITTER` neighbours stand 2.2 to 4 cells apart. */
const SPACING = 3.1;
const JITTER = 0.9 / SPACING;
/** Longest wire between two poles, in pixels. */
const WIRE = 420;

function ridgeY(P: Paint, S: SongPaint, x: number, strip: Strip): number {
  const { land, score, cell } = S;
  const at = (S.t + (x - P.L.nowX) / strip.speed) / cell;
  const amp = (k: number) => {
    const beat = (k - 200) * strip.every;
    return clamp(0.18 + 0.82 * score.level(clamp(beat * cell, 0, score.dur)) * (0.45 + 0.55 * hash(beat, land.seed + strip.salt)));
  };
  return crest(land.kind, at / strip.every + 200, amp) * strip.tall;
}

/** Where strip `i` stands now, and its skyline. */
function stripNow(P: Paint, S: SongPaint, i: number) {
  const strip = P.L.strips[i];
  const x0 = S.shift * strip.pace;
  const base = strip.y + (1 - P.q) * P.L.h * 0.5 * (0.6 + i * 0.35);
  const lift = P.beat * (i === 2 ? 3 : 2 - i);
  return { strip, x0, base, up: (x: number) => ridgeY(P, S, x - x0, strip) + lift };
}

/** The land of one song: its whole skyline far off, and nearer strips that pass at the speed of the music. */
export function paintSong(P: Paint, S: SongPaint): void {
  const { g, L } = P;
  const { land } = S;
  const { tones, trail } = land.colors;
  if (S.far) {
    // the whole song at once, with the sunlight along its crest as far as it has been played
    const x0 = S.shift * 0.55;
    const amp = (k: number) => land.rough[((k % CELLS) + CELLS) % CELLS];
    const base = L.songLine + 10;
    const up = (x: number) => crest(land.kind, (((x - x0) / L.w - L.side) / (1 - L.side * 2)) * CELLS, amp) * L.tall * 0.8;
    cut(P, base, up, tones[0]);
    const done = Math.min(S.doneX + x0, L.w + 10);
    if (done > -10) {
      g.beginPath();
      g.moveTo(-10, base - up(-10));
      for (let x = -10; x < done; x += 4) g.lineTo(x, base - up(x));
      g.lineTo(done, base - up(done));
      g.strokeStyle = css(trail);
      g.lineWidth = L.wide ? 5 : 4;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.stroke();
    }
  }
  for (let i = 0; i < 3; i += 1) {
    const now = stripNow(P, S, i);
    if (i === 2) paintNear(P, S, now);
    cut(P, now.base, now.up, tones[i + 1], { shade: 0.14, edge: 0.07 });
  }
}

type StripNow = ReturnType<typeof stripNow>;

const changes = new WeakMap<Land, { known: boolean; since: number }>();

/** What stands on the near strip: the drums when they are known, scenery when not. */
function paintNear(P: Paint, S: SongPaint, now: StripNow): void {
  const { g } = P;
  const known = S.score.kicks.length > 0;
  let change = changes.get(S.land);
  if (!change) {
    change = { known, since: -Infinity };
    changes.set(S.land, change);
  } else if (change.known !== known) {
    change.known = known;
    change.since = P.time;
  }
  // `P.time` stands still when calm, so there is no fading then
  const part = P.calm ? 1 : clamp((P.time - change.since) / CHANGE);
  const before = g.globalAlpha;
  // the old ones are gone before the new ones come, so the two never mix
  for (const [drums, share] of [[!known, 1 - smooth(part * 2)], [known, smooth(part * 2 - 1)]] as const) {
    if (share <= 0) continue;
    g.globalAlpha = before * share;
    if (drums) paintBeats(P, S, now, share);
    else paintScenery(P, S, now, share);
  }
  g.globalAlpha = before;
}

const spacedLists = new WeakMap<ArrayLike<number>, { version: number; length: number; kept: number[] }>();

/** The list without entries that follow another one too closely. Worked out once per list. */
function spaced(list: ArrayLike<number>, version: number): number[] {
  const old = spacedLists.get(list);
  if (old && old.version === version && old.length === list.length) return old.kept;
  const kept: number[] = [];
  for (let k = 0; k < list.length; k += 1) {
    if (!kept.length || list[k] - kept[kept.length - 1] >= APART) kept.push(list[k]);
  }
  spacedLists.set(list, { version, length: list.length, kept });
  return kept;
}

interface Row {
  kind: ThingKind;
  scale: number;
  /** Place of the first one that can be on screen, how many there are, and when each one passes the diamond. */
  first: number;
  count: number;
  at: (k: number) => number;
  /** Glow so many seconds after it has passed the diamond. */
  glow: (age: number) => number;
  /** Struck by a drum: it shakes. */
  struck: boolean;
  wired: boolean;
}

/** Seconds of music that can be on screen, with room for a wire that starts outside. */
function windowOf(P: Paint, S: SongPaint, { strip, x0 }: StripNow): [number, number] {
  const room = Math.max(strip.speed, WIRE);
  return [S.t - (P.L.nowX + x0 + room) / strip.speed, S.t + (P.L.w - P.L.nowX - x0 + room) / strip.speed];
}

/** `share` also dims the glow, because a chimney's smoke sets its own opacity. */
function paintRow(P: Paint, S: SongPaint, now: StripNow, row: Row, to: number, share: number): void {
  const { g, L, time } = P;
  const { near, spark } = S.land.colors;
  const { kind, scale } = row;
  let lastX = -Infinity;
  let lastY = 0;
  for (let k = row.first; k < row.count; k += 1) {
    const at = row.at(k);
    if (!(at < to)) break;
    const x = L.nowX + (at - S.t) * now.strip.speed + now.x0;
    const age = S.t - at;
    const glow = age >= 0 ? row.glow(age) * share : 0;
    const shakes = row.struck && age >= 0 && age < 1.3;
    const lean = shakes ? Math.sin(age * 24) * Math.exp(-age * 4.5) * 0.32 : Math.sin(time * 1.1 + k) * 0.02;
    const y = now.base - now.up(x);
    thing(g, kind, x, y, scale, near, spark, glow, lean);
    if (!row.wired) continue;
    const tip = y - (kind === 'pole' ? 44 : 36) * scale;
    if (x - lastX < WIRE) {
      // the wire between them swings when either one is struck
      const swing = Math.sin(time * 1.7 + k) * 1.5 + (row.struck ? Math.sin(Math.max(age, 0) * 20) * glow * 7 : 0);
      g.strokeStyle = css(near);
      g.lineWidth = 1.8;
      g.beginPath();
      g.moveTo(lastX, lastY);
      g.quadraticCurveTo((lastX + x) / 2, (lastY + tip) / 2 + 9 + (x - lastX) * 0.09 + swing, x, tip);
      g.stroke();
    }
    lastX = x;
    lastY = tip;
  }
}

const bigOf = (P: Paint) => (P.L.wide ? 1.35 : 1.08);
const isWired = (kind: ThingKind) => kind === 'pole' || kind === 'lamp';

/** Each drum stands on the near ridge and reaches the diamond exactly when it sounds. */
function paintBeats(P: Paint, S: SongPaint, now: StripNow, share: number): void {
  const { score } = S;
  const kind = S.land.thing;
  const [from, to] = windowOf(P, S, now);
  const paint = (drums: ArrayLike<number>, what: ThingKind, scale: number, bright: number, wired: boolean) => {
    const list = spaced(drums, score.version);
    const row: Row = {
      kind: what,
      scale,
      first: lastAt(list, from) + 1,
      count: list.length,
      at: (k) => list[k],
      glow: (age) => Math.exp(-age * 2.4) * bright,
      struck: true,
      wired,
    };
    paintRow(P, S, now, row, to, share);
  };
  paint(score.snares, kind === 'reed' ? 'bush' : 'reed', bigOf(P) * 0.62, 0.8, false);
  paint(score.kicks, kind, bigOf(P), 1, isWired(kind));
}

/** Without known drums the same things stand about at places of their own, and nothing strikes them. */
function paintScenery(P: Paint, S: SongPaint, now: StripNow, share: number): void {
  const { thing: kind, seed } = S.land;
  const [from, to] = windowOf(P, S, now);
  const gap = SPACING * Math.max(S.cell, 0.1);
  const row: Row = {
    kind,
    scale: bigOf(P),
    first: Math.floor(from / gap),
    count: Infinity,
    at: (k) => (k + JITTER * hash(k, seed)) * gap,
    glow: (age) => (age < 0.8 ? 0.35 * smooth(age / 0.2) * (1 - smooth((age - 0.2) / 0.6)) : 0),
    struck: false,
    wired: isWired(kind),
  };
  paintRow(P, S, now, row, to, share);
}

/** The diamond that travels on the near strip and hops on every low drum. `kicked` lets sparks fly. */
export function paintDiamond(P: Paint, S: SongPaint, sparks: Sparks, kicked: boolean): void {
  if (P.q <= 0.05) return;
  const { g, L } = P;
  const { spark } = S.land.colors;
  const { base, up } = stripNow(P, S, 2);
  const x = L.nowX;
  const y = base - up(x);
  const slope = Math.atan2(up(x - 9) - up(x + 9), 18);
  const air = Math.max(0, P.hop) * 26;
  const s = L.wide ? 13 : 10;
  g.globalAlpha = clamp(P.q * 1.4 - 0.4);
  if (kicked && P.q > 0.8 && !P.calm) sparks.burst(x, y - 3);
  sparks.paint(g, P.dt, spark);
  diamond(g, x, y - s * 1.32 - air, s, slope * (air > 2 ? 0.2 : 0.8) + P.hop * 0.35, css(spark));
  g.globalAlpha = 1;
}
