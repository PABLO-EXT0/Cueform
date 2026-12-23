import { rowY } from '../layout';
import { clamp, mix } from '../math';
import { Spring } from '../spring';
import type { Land, Layout, Rows } from '../types';

export interface Spot {
  x: number;
  y: number;
  r: number;
}

const ROW_R = 17;
const pageR = (L: Layout): number => (L.wide ? 22 : 20);

/** Where the sun stands for a part `t` 0..1 of the song: on its arc, on the route's first row, on a page's edge. */
export function sunSpot(L: Layout, rows: Rows, t: number, q: number, f: number, p: number): Spot {
  const { w, h, wide, inset, side } = L;
  const r = mix(wide ? Math.min(54, h * 0.075) : 42, wide ? Math.min(88, h * 0.11) : Math.min(66, h * 0.08), q);
  const top = mix(inset.top + (wide ? 86 : 118) + r, inset.top + 66 + r, q);
  const line = mix(L.horizon, L.songLine, q) - r * 0.45;
  const spot = {
    x: w * (side + (1 - side * 2) * t),
    y: line - Math.sin(Math.PI * clamp(t)) ** 0.5 * (line - top),
    r,
  };
  if (f > 0.001) {
    spot.y = mix(spot.y, rowY(rows, 0) - 19, f);
    spot.r = mix(spot.r, ROW_R, f);
  }
  if (p > 0.001) {
    const small = pageR(L);
    spot.x = mix(spot.x, L.pad + small + (w - 2 * (L.pad + small)) * t, p);
    spot.y = mix(spot.y, L.pageTop - small * 0.55, p);
    spot.r = mix(spot.r, small, p);
  }
  return spot;
}

/** Part of the song under a point; the opposite of `sunSpot`. */
export function partAt(L: Layout, x: number, onPage: boolean): number {
  if (!onPage) return clamp((x / L.w - L.side) / (1 - L.side * 2));
  const free = L.pad + pageR(L);
  return clamp((x - free) / (L.w - 2 * free));
}

/** The sun of an empty app rests on the horizon. */
export function restingSpot(L: Layout, rows: Rows, p: number): Spot {
  const { r } = sunSpot(L, rows, 0, 0, 0, p);
  return { x: L.w * 0.72, y: mix(L.horizon, L.pageTop, p), r };
}

/** The playing song's cover, rising, crossing the sky, and the last one going down. */
export class Sun {
  readonly rise = new Spring(0, 40, 9.5);
  readonly p = new Spring(0, 60, 15);
  x = 0;
  y = 0;
  r = 0;
  /** The last song's sun, going down. */
  setting: (Spot & { land: Land; v: number }) | null = null;
  private from: Spot | null = null;

  /** Another song: the old sun sets, the new one comes up from behind its ridge, or from below. */
  change(old: Land | null, from: Spot | null, part: number): void {
    if (old) this.setting = { land: old, x: this.x, y: this.y, r: this.r, v: -60 };
    this.from = from;
    this.rise.x = 0;
    this.rise.v = 0;
    this.p.set(part);
  }

  /** `line` is where the land begins, for a sun that comes up from below. */
  place(spot: Spot, line: number, swell: number): void {
    const from = this.from ?? { x: spot.x, y: line + spot.r * 1.5, r: spot.r };
    const up = this.rise.x;
    this.x = mix(from.x, spot.x, up);
    this.y = mix(from.y, spot.y, up);
    this.r = Math.max(0, mix(from.r, spot.r, clamp(up)) * swell);
  }

  /** Moves the setting sun; it is gone once it is below `bottom`. */
  sink(dt: number, bottom: number): void {
    const s = this.setting;
    if (!s) return;
    s.v += 1500 * dt;
    s.y += s.v * dt;
    if (s.y > bottom + 100) this.setting = null;
  }
}
