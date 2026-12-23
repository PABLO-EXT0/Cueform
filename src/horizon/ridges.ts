import { blend, css } from './color';
import { cut } from './cut';
import { paintDisc } from './lands';
import { rowY } from './layout';
import { fontOf, isRtl, titleWidth, write } from './lettering';
import { clamp, hash, mix, persp, smooth } from './math';
import { CELLS, crest } from './terrain';
import { thing } from './things';
import type { Land, Paint, Rgb, Rows } from './types';

export interface RidgeScene {
  /** Every land that may be seen: those of the place around you, and the queued ones while the route shows. */
  lands: Land[];
  /** Which place in line is in front. */
  travel: number;
  rows: Rows;
  /** The row in the hand. */
  carried: Land | null;
  /** The playing song's own ridge is not drawn: you are fully in the song. */
  stageHidden: boolean;
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
const NIGHT: Rgb = [12, 16, 40];

// ---------- titles that fit ----------

interface Fit {
  text: string;
  /** Width of `text` set at 1 px. */
  width: number;
  /** Width of the whole title when this was made; another one means the typeface has arrived since. */
  whole: number;
}

/** A title may shrink to this share of its size before it is cut. */
const SMALLEST = 0.62;
const MAX_FITS = 400;
const fits = new Map<string, Map<number, Fit>>();

function cutTitle(g: CanvasRenderingContext2D, title: string, widest: number, whole: number): Fit {
  const letters = Array.from(title);
  const first = (n: number): string => {
    const part = letters.slice(0, n).join('').replace(/[\s([,\-–|]+$/, '');
    // The mark keeps the dots at the end of right-to-left text, which is on its left.
    return `${part}…${isRtl(part.slice(-1)) ? '\u200f' : ''}`;
  };
  g.font = fontOf(40);
  const widthOf = (text: string): number => g.measureText(text).width / 40;
  let lo = 1;
  let hi = Math.max(1, letters.length - 1);
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (widthOf(first(mid)) <= widest) lo = mid;
    else hi = mid - 1;
  }
  const text = first(lo);
  return { text, width: widthOf(text), whole };
}

/** What to write of a title that would like to be `size` px tall. Draw it at `Math.min(size, room / width)`. */
function fitTitle(g: CanvasRenderingContext2D, title: string, size: number, room: number): Fit {
  const whole = titleWidth(g, title);
  const space = Math.max(1, Math.floor(room));
  const key = space * 1000 + Math.round(size * 10);
  let byRoom = fits.get(title);
  const known = byRoom?.get(key);
  if (known && known.whole === whole) return known;
  const widest = space / (size * SMALLEST);
  const fit = whole <= widest ? { text: title, width: whole, whole } : cutTitle(g, title, widest, whole);
  if (!byRoom) {
    if (fits.size >= MAX_FITS) fits.clear();
    byRoom = new Map();
    fits.set(title, byRoom);
  }
  // Dragging the edge of the window makes a new room with every pixel.
  if (byRoom.size >= 8) byRoom.clear();
  byRoom.set(key, fit);
  return fit;
}

// ---------- the ridges ----------

const list: Land[] = [];
const byBase = (a: Land, b: Land): number => a.base - b.base || a.row.x - b.row.x;

/** How far a row has scrolled past the top. It stops there, clear of the clouds, and the next row covers it. */
const pastTop = (rows: Rows, l: Land): number => Math.max(0, rows.top - rowY(rows, l.row.x));

const isCollection = (land: Land): boolean => land.entry.item.type !== 'track';
const ampOf =
  (rough: number[]) =>
  (k: number): number =>
    rough[((k % CELLS) + CELLS) % CELLS];

/** Works out where every ridge stands and puts the ones to draw into `list`, back to front. */
function place(P: Paint, S: RidgeScene): void {
  const { L, q, f, p } = P;
  const { h: H } = L;
  const { rows, carried } = S;
  list.length = 0;
  for (const l of S.lands) {
    const d = l.pos.x - S.travel;
    const s = d > -1.45 ? persp(d) : 6;
    const up = l.up.x * clamp(l.born.x, 0, 1.4);
    let base = L.horizon + (L.front - L.horizon) * s + (1 - clamp(up)) * (H * 0.16 * s + 40);
    let tall = L.tall * Math.min(1.25, s ** 0.9) * Math.max(0, up);
    const past = pastTop(rows, l);
    base = mix(base, rowY(rows, l.row.x) + past + (1 - clamp(l.queued.x)) * H * 0.5, f);
    tall = mix(tall, Math.min(24, rows.tall * 0.34) * clamp(1 - past / rows.tall), f);
    // Diving in, the other ridges sink away; under a page all of them do.
    const sink = d < 0 ? H * 0.7 : H * 0.42;
    if (l !== P.stage) base += q * sink;
    base += p * sink;
    l.d = d;
    l.s = s;
    l.base = base;
    l.tall = tall;
    l.shown = false;
    if (p > 0.98 || base - tall > H + 60 * (1 - f)) continue;
    if ((f < 0.02 && (d > 15 || up < 0.02)) || (f > 0.98 && (l.queued.x < 0.02 || past > rows.tall))) continue;
    if (l === P.stage && S.stageHidden) continue;
    list.push(l);
  }
  list.sort(byBase);
  const held = carried ? list.indexOf(carried) : -1;
  if (carried && held >= 0) {
    list.splice(held, 1);
    list.push(carried);
  }
}

/** The ridges you travel over, and the same ridges lying flat as the route's rows. Writes where each one is. */
export function paintLands(P: Paint, S: RidgeScene): void {
  place(P, S);
  const { g, L, q, f, time, sky, stage, dance, pointerX } = P;
  const { w: W, h: H, wide, side } = L;
  const rowTall = S.rows.tall;
  const haze = sky.dark ? sky.c[3] : blend(sky.c[1], WHITE, 0.2);
  const span = wide ? 17 : 8.5; // how many cells of the skyline fit across

  for (const l of list) {
    const { s, base, tall, d } = l;
    const near = clamp(s);
    const on = l === stage;
    const dive = on ? q : 0;
    // The skyline repeats after CELLS, and a small start keeps it from racing past while it is mixed with the song's.
    const move = ((l.seed * 3) % CELLS) + time * 0.05 * (0.4 + near);
    const across = mix(span * (0.7 + 0.5 / Math.max(0.35, s)), CELLS / (1 - side * 2), dive);
    const flat = mix(mix(move, (-CELLS * side) / (1 - side * 2), dive), 0, f);
    const cells = mix(across, CELLS, f);
    const amp = ampOf(l.rough);
    const level = Math.max(f, dive);
    const dancing = on && P.playing;
    const lift = P.hop * near * 5;
    const swelling = l.reach.x * mix(15 * Math.min(1.3, s) + 3, 5, f);
    const slide = l.slide.x;
    const up = (x: number): number => {
      const valley = mix(mix(0.2, 1.18, smooth((x / W - 0.34) / 0.4)), 1, level);
      let v = crest(l.kind, flat + ((x - slide) / W) * cells, amp) * tall * valley;
      if (dancing) v += dance[clamp(Math.floor((x / W) * 64), 0, 63)] * mix(30, 12, f) * near * (1 - q * 0.6);
      return v + lift + swelling * Math.exp(-(((x - pointerX) / (W * 0.24)) ** 2));
    };
    let colour = blend(
      blend(l.colors.face, haze, clamp((1 - near) * 0.68) * (1 - f)),
      NIGHT,
      (sky.dark ? 0.2 : 0) * (1 - f) * (1 - q),
    );
    if (on) colour = blend(colour, l.colors.tones[0], q);

    // The cover waits behind the ridge until its song is on.
    const stands = clamp(l.up.x) * clamp(l.born.x);
    const rowR = Math.min(23, rowTall * 0.27);
    const landR = l.entry.bare ? 0 : (wide ? 84 : 62) * Math.min(1.5, s) ** 0.95 * stands;
    const r = mix(landR, rowR * clamp(l.queued.x), f);
    const dx = mix(W * (wide ? l.sunWide : l.sunX), 46, f) + slide;
    const peek = 0.3 + 0.35 * clamp(1 - Math.abs(d) * 0.8) + 0.05 * Math.sin(time * 0.8 + l.seed) + l.reach.x * 0.3;
    const dy = mix(base - up(dx) - r * (peek * 1.3 - 0.35), base + rowTall * 0.26, f);
    l.color = colour;
    l.shown = base < H + 20;
    l.discX = dx;
    l.discY = dy;
    l.discR = r;
    l.over = up;
    if (!on && !l.entry.bare && f < 0.6 && r > 3 && d > -0.8) {
      g.globalAlpha = (1 - f / 0.6) * clamp(1 - q) * clamp((s - 0.2) * 9);
      paintDisc(g, l, dx, dy, r, wide);
      g.globalAlpha = 1;
    }

    const shade = 0.1 * near + 0.04;
    if (f < 1 && isCollection(l)) {
      // A second sheet of paper: more than one song lives here.
      const shift = ((0.4 * W) / cells) * (1 - f);
      const rise = 7 * Math.min(1.3, s) * (1 - f);
      cut(P, base - rise, (x) => up(x + shift), blend(colour, l.colors.ink, 0.18), { shade, foot: base + 20 });
    }
    if (l === S.carried) {
      const foot = base + rowTall * 0.62;
      g.fillStyle = 'rgba(0,0,0,.25)';
      g.fillRect(0, foot, W, 8);
      cut(P, base, up, colour, { foot });
    } else {
      cut(P, base, up, colour, { shade });
    }

    if (f < 0.5 && s > 0.3 && s < 3) {
      const tone = blend(colour, l.colors.deep, 0.75);
      const fade = clamp((s - 0.3) * 6) * clamp(1 - q) * (1 - f * 2);
      for (let k = Math.floor(flat) - 1; k < flat + cells + 1; k += 1) {
        if (hash(k, l.seed) < 0.55) continue;
        const x = ((k + 0.35 + 0.3 * hash(k, l.seed + 1) - flat) / cells) * W + slide;
        if (x < W * 0.4 || x > W + 40 || (!on && Math.abs(x - dx) < r * 0.8)) continue;
        const size = Math.min(1.5, s) * 0.62 * (0.8 + 0.4 * hash(k, l.seed + 2));
        g.globalAlpha = fade * clamp((x / W - 0.4) * 12);
        thing(g, l.thing, x, base - up(x), size, tone, l.colors.pop, on ? P.beat * 0.5 : 0, Math.sin(time * 0.9 + k) * 0.03);
      }
      g.globalAlpha = 1;
    }

    if (f < 0.5) writeName(P, l, colour, stands);
    if (f > 0.4) writeRow(P, S.rows, l, on, r, rowR);

    if (l.signed && l.entry.sign && f < 0.3 && s > 0.36 && d > -0.6 && q < 0.6) {
      const z = Math.min(1.3, s);
      const w = titleWidth(g, l.entry.sign) * 16 * z + 20 * z;
      // A long one grows to the right, away from the names.
      const x = Math.min(W * (wide ? 0.5 : 0.6) + Math.max(0, w - 94 * z) / 2, W - 12 - w / 2);
      const y = base - up(x);
      g.globalAlpha =
        clamp((s - 0.36) * 7) *
        clamp(1 - q * 1.7) *
        (1 - f * 3) *
        clamp(d * 3 + 1.9) *
        clamp(l.up.x) *
        clamp(l.born.x * 1.5 - 0.5);
      g.fillStyle = css(blend(l.colors.deep, BLACK, 0.25));
      g.fillRect(x - 1.8 * z, y - 46 * z, 3.6 * z, 48 * z);
      g.beginPath();
      g.roundRect(x - w * 0.5, y - 62 * z, w, 27 * z, 4 * z);
      g.fill();
      g.fillStyle = '#fff';
      g.textAlign = 'center';
      write(g, L.dpr, l.entry.sign, x, y - 43 * z, 16 * z, 700);
      g.textAlign = 'left';
      g.globalAlpha = 1;
    }
  }
  list.length = 0;
}

/** Title and second line, big on the land. */
function writeName(P: Paint, l: Land, colour: Rgb, stands: number): void {
  const { g, L, q, f } = P;
  const { s, d, entry } = l;
  const { wide, pad } = L;
  if (stands <= 0 || q >= 0.4) return;
  const room = L.w - pad * 2;
  const full = wide ? 52 : 41;
  // Fitted at its size in front, so that the letters stay the same while it comes nearer.
  const title = fitTitle(g, entry.title, full, room);
  const size = Math.min(full * Math.min(1.5, s), room / title.width);
  const ahead = persp(d - 1);
  const gap = (L.front - L.horizon) * (ahead - s) - size * 1.02 - L.tall * 0.16 * ahead;
  const seen =
    clamp((size - 12) / 5) *
    (d > 0.4 ? clamp(gap / 4 + 0.8) : 1) *
    clamp(l.up.x) *
    clamp(l.born.x * 1.4 - 0.4) *
    (1 - q * 2.5);
  if (seen <= 0.02) return;
  const y = l.base + size * 0.98 + 3 * s;
  const alpha = seen * (1 - f * 2);
  g.globalAlpha = alpha;
  g.fillStyle = css(blend(l.colors.ink, colour, clamp(1 - s * 1.7) * 0.35));
  g.textAlign = 'left';
  write(g, L.dpr, title.text, pad, y, size);
  if (size > 22 && entry.by) {
    const by = fitTitle(g, entry.by, wide ? 22 : 18, room);
    g.globalAlpha = alpha * clamp((size - 22) / 8) * (d > 0.4 ? clamp((gap - (wide ? 34 : 28)) / 6) : 1);
    write(g, L.dpr, by.text, pad, y + (wide ? 32 : 26) * Math.min(1, s), Math.min(wide ? 22 : 18, size * 0.45, room / by.width), 500);
  }
  g.globalAlpha = 1;
}

/** Cover, title, time and handle of a row of the route. */
function writeRow(P: Paint, rows: Rows, l: Land, on: boolean, r: number, rowR: number): void {
  const { g, L, f } = P;
  const { pad } = L;
  const t = rows.tall;
  const high = t > 60;
  const slide = l.slide.x;
  const y = l.base + t * 0.26 + (high ? 2 : 6);
  const size = clamp(t * 0.33, 14, 22);
  // Fades as if it went on under the clouds.
  const clear = clamp((y - pastTop(rows, l) - size * 0.75 - L.cloudsSong) / 24);
  if (!on && r > 2) {
    g.globalAlpha = clamp((f - 0.4) * 2.4) * clamp(l.queued.x) * clear;
    paintDisc(g, l, l.discX, l.discY, r, L.wide);
    g.globalAlpha = 1;
  }
  const alpha = clamp((f - 0.5) * 2.4) * clamp(l.queued.x * 1.5 - 0.5) * clear;
  if (alpha <= 0) return;
  const x = (on ? pad : 46 + r + 15) + slide;
  const right = L.w - pad - (on ? 0 : 34);
  const when = on ? 'Now' : l.when;
  const room = right - titleWidth(g, when) * 16 - 12 - (on ? pad : 46 + rowR + 15);
  const title = fitTitle(g, l.entry.title, size, room);
  g.globalAlpha = alpha;
  g.fillStyle = css(l.colors.ink);
  g.textAlign = 'left';
  write(g, L.dpr, title.text, x, y, Math.min(size, room / title.width));
  if (high && l.entry.by) {
    const by = fitTitle(g, l.entry.by, 15, room);
    write(g, L.dpr, by.text, x, y + 19, Math.min(15, room / by.width), 500);
  }
  g.textAlign = 'right';
  write(g, L.dpr, when, right + slide, y + (high ? 6 : 0), 16, 650);
  g.textAlign = 'left';
  if (!on) {
    for (let a = 0; a < 3; a += 1) {
      for (let b = 0; b < 2; b += 1) {
        g.beginPath();
        g.arc(L.w - pad - 4 - b * 7 + slide, y - 12 + a * 7 + (high ? 6 : 0), 1.7, 0, 7);
        g.fill();
      }
    }
  }
  g.globalAlpha = 1;
}

// ---------- a page's edge ----------

/** The skyline of a page while nothing plays. */
const QUIET = Array.from({ length: CELLS }, (_, k) => 0.25 + 0.4 * hash(k, 7));

/** The edge of a page of paper: the nearest ridge, with the playing song's skyline. */
export function paintPageRidge(P: Paint, paper: Rgb): void {
  if (P.p <= 0) return;
  const { g, L, stage } = P;
  const base = mix(L.h + 60, L.pageTop, P.p);
  const tall = L.wide ? 28 : 24;
  const kind = stage ? stage.kind : 'hills';
  const amp = ampOf(stage ? stage.rough : QUIET);
  const up = (x: number): number => crest(kind, (x / L.w) * CELLS, amp) * tall;
  cut(P, base, up, paper, { edge: 0, shade: 0.1 });
  if (!stage || P.sun.x <= 0) return;
  const end = Math.min(P.sun.x, L.w + 10);
  const step = L.wide ? 9 : 6;
  g.beginPath();
  g.moveTo(-10, base - up(-10));
  // The same steps as `cut`, so that the line lies on the paper's edge.
  for (let x = -10 + step; x < end; x += step) g.lineTo(x, base - up(x));
  g.lineTo(end, base - up(end));
  g.lineJoin = 'round';
  g.strokeStyle = css(stage.colors.trail);
  g.lineWidth = 3;
  g.stroke();
}

// ---------- pressing ----------

/** Ridge, cover or row under a point. */
export function landAt(P: Pick<Paint, 'L' | 'f' | 'stage'>, S: RidgeScene, x: number, y: number): Land | null {
  if (P.f > 0.5) {
    if (y < S.rows.top) return null;
    let found: Land | null = null;
    let top = -Infinity;
    for (const l of S.lands) {
      if (!l.shown || l.rowIndex < 0) continue;
      const crestY = rowY(S.rows, l.row.x);
      if (y < crestY || y >= crestY + S.rows.tall) continue;
      if (l === S.carried) return l;
      if (crestY > top) {
        found = l;
        top = crestY;
      }
    }
    return found;
  }
  const seen = S.lands.filter((l) => l.shown && l.base < P.L.h).sort((a, b) => b.base - a.base);
  for (const l of seen) {
    if (y >= l.base - l.over(x)) return l;
    // Every ridge in front of this one was already asked, so nothing covers its cover here.
    if (l !== P.stage && Math.hypot(x - l.discX, y - l.discY) < l.discR) return l;
  }
  return null;
}
