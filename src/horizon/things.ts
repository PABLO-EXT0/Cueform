import { blend, css } from './color';
import type { Rgb, ThingKind } from './types';

const TAU = Math.PI * 2;

/** Something standing on the land. `glow` 0..1 is how freshly a beat has struck it. */
export function thing(
  g: CanvasRenderingContext2D,
  kind: ThingKind,
  x: number,
  y: number,
  s: number,
  colour: Rgb,
  lit: Rgb,
  glow: number,
  lean: number,
): void {
  g.save();
  g.translate(x, y + 2);
  g.rotate(lean);
  g.scale(s, s);
  const own = css(colour);
  g.fillStyle = own;
  g.strokeStyle = own;
  g.lineCap = 'round';
  const bright = css(blend(colour, lit, glow));
  switch (kind) {
    case 'pole':
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(0, -50);
      g.moveTo(-10, -44);
      g.lineTo(10, -44);
      g.moveTo(-7, -36);
      g.lineTo(7, -36);
      g.stroke();
      g.fillStyle = bright;
      g.beginPath();
      g.arc(-10, -47, 2.6 + glow * 2, 0, TAU);
      g.arc(10, -47, 2.6 + glow * 2, 0, TAU);
      g.fill();
      break;
    case 'lamp':
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(0, -34);
      g.stroke();
      g.fillStyle = bright;
      g.beginPath();
      g.arc(0, -40, 7 + glow * 4, 0, TAU);
      g.fill();
      break;
    case 'pine':
      for (let i = 0; i < 3; i += 1) {
        g.beginPath();
        g.moveTo(-15 + i * 3.5, -8 - i * 11);
        g.lineTo(0, -28 - i * 11);
        g.lineTo(15 - i * 3.5, -8 - i * 11);
        g.closePath();
        g.fillStyle = i === 2 ? bright : own;
        g.fill();
      }
      g.fillStyle = own;
      g.fillRect(-2, -10, 4, 11);
      break;
    case 'reed':
      g.lineWidth = 2.6;
      for (const [q, len] of [
        [-9, 26],
        [-3, 36],
        [4, 30],
        [10, 22],
      ]) {
        g.strokeStyle = q === -3 ? bright : own;
        g.beginPath();
        g.moveTo(q * 0.4, 0);
        g.quadraticCurveTo(q * 0.5, -len * 0.6, q + 5, -len);
        g.stroke();
      }
      break;
    case 'branch':
      g.lineWidth = 3.6;
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(0, -22);
      g.moveTo(0, -12);
      g.lineTo(-11, -30);
      g.moveTo(0, -20);
      g.lineTo(9, -40);
      g.moveTo(-6, -22);
      g.lineTo(-5, -38);
      g.moveTo(4, -29);
      g.lineTo(15, -36);
      g.stroke();
      g.fillStyle = bright;
      g.beginPath();
      g.arc(-11, -31, 3 + glow * 3, 0, TAU);
      g.arc(9, -41, 3 + glow * 3, 0, TAU);
      g.arc(15, -37, 3 + glow * 3, 0, TAU);
      g.fill();
      break;
    case 'bush':
      g.beginPath();
      g.arc(0, -17, 14, 0, TAU);
      g.fill();
      g.fillRect(-2, -8, 4, 9);
      g.fillStyle = css(blend(colour, lit, 0.35 + glow * 0.65));
      g.beginPath();
      g.arc(-5, -20, 3.4 + glow * 2, 0, TAU);
      g.arc(6, -14, 3.4 + glow * 2, 0, TAU);
      g.arc(3, -25, 3 + glow * 2, 0, TAU);
      g.fill();
      break;
    case 'chimney':
      g.fillRect(-6, -40, 12, 41);
      g.fillRect(-8, -43, 16, 5);
      g.fillStyle = bright;
      g.fillRect(-3, -30, 6, 7);
      if (glow > 0.02) {
        g.globalAlpha = glow * 0.7;
        for (let i = 0; i < 3; i += 1) {
          g.beginPath();
          g.arc(3 + i * 6, -52 - (1 - glow) * 20 - i * 8, 5 + i * 1.6, 0, TAU);
          g.fill();
        }
      }
      break;
    case 'mast':
      g.lineWidth = 2.6;
      g.beginPath();
      g.moveTo(-8, 0);
      g.lineTo(0, -52);
      g.lineTo(8, 0);
      g.moveTo(-5, -20);
      g.lineTo(5, -20);
      g.moveTo(-3, -34);
      g.lineTo(3, -34);
      g.stroke();
      g.fillStyle = bright;
      g.beginPath();
      g.arc(0, -55, 3.4 + glow * 4, 0, TAU);
      g.fill();
      break;
    case 'buoy':
      g.beginPath();
      g.moveTo(-9, 0);
      g.lineTo(-4, -22);
      g.lineTo(4, -22);
      g.lineTo(9, 0);
      g.closePath();
      g.fill();
      g.fillStyle = bright;
      g.beginPath();
      g.arc(0, -28, 5 + glow * 4, 0, TAU);
      g.fill();
      break;
  }
  g.restore();
}

/** The diamond that hops over the drums. `s` is half its side; it turns by `turn`. */
export function diamond(g: CanvasRenderingContext2D, x: number, y: number, s: number, turn: number, colour: string): void {
  g.save();
  g.translate(x, y);
  g.rotate(Math.PI / 4 + turn);
  g.fillStyle = colour;
  g.beginPath();
  g.roundRect(-s, -s, s * 2, s * 2, s * 0.24);
  g.fill();
  g.restore();
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  s: number;
  age: number;
}

const SPARK_LIFE = 0.6;

/** Sparks knocked off by the diamond. */
export class Sparks {
  private readonly list: Spark[] = [];

  /** Four sparks thrown up from just above (x, y). */
  burst(x: number, y: number): void {
    for (let i = 0; i < 4; i += 1) {
      this.list.push({
        x,
        y: y - 3,
        vx: -60 - Math.random() * 130,
        vy: -90 - Math.random() * 130,
        s: 2 + Math.random() * 2,
        age: 0,
      });
    }
  }

  paint(g: CanvasRenderingContext2D, dt: number, colour: Rgb): void {
    g.fillStyle = css(colour);
    for (const p of this.list) {
      p.age += dt;
      p.vy += 620 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const s = p.s * Math.min(1, Math.max(0, 1 - p.age / SPARK_LIFE));
      if (s <= 0) continue;
      g.save();
      g.translate(p.x, p.y);
      g.rotate(p.age * 9);
      g.fillRect(-s, -s, s * 2, s * 2);
      g.restore();
    }
    // sparks are added in order, so the oldest are at the front
    while (this.list.length && this.list[0].age > SPARK_LIFE) this.list.shift();
  }

  get flying(): boolean {
    return this.list.length > 0;
  }
}
