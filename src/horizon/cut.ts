import { blend, css } from './color';
import type { Paint, Rgb } from './types';

export interface CutOptions {
  from?: number;
  to?: number;
  /** How light the paper's edge is, 0 for none. */
  edge?: number;
  /** Shadow on the paper behind, 0 for none. */
  shade?: number;
  /** Lower end of the paper. */
  foot?: number;
}

/** Fills everything under a skyline, like a sheet of cut paper. `up(x)` gives the height above `base`. */
export function cut(P: Paint, base: number, up: (x: number) => number, fill: Rgb, options: CutOptions = {}): void {
  const { g, L } = P;
  const { from = -10, to = L.w + 10, edge = 0.16, shade = 0.1, foot = L.h + 40 } = options;
  const step = L.wide ? 9 : 6;
  g.beginPath();
  g.moveTo(from, base - up(from));
  for (let x = from + step; x < to; x += step) g.lineTo(x, base - up(x));
  g.lineTo(to, base - up(to));
  if (shade > 0) {
    g.lineJoin = 'round';
    g.strokeStyle = `rgba(0,0,0,${shade * 0.55})`;
    g.lineWidth = 15;
    g.stroke();
    g.lineWidth = 7;
    g.stroke();
  }
  if (edge > 0) {
    g.strokeStyle = css(blend(fill, [255, 255, 255], edge));
    g.lineWidth = 3;
    g.stroke();
  }
  g.lineTo(to, foot);
  g.lineTo(from, foot);
  g.closePath();
  g.fillStyle = css(fill);
  g.fill();
}
