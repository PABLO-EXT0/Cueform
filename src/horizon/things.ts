import type { Rgb, ThingKind } from './types';

/** Something standing on the land. `glow` 0..1 is how freshly a beat has struck it. */
export function thing(
  _g: CanvasRenderingContext2D,
  _kind: ThingKind,
  _x: number,
  _y: number,
  _s: number,
  _colour: Rgb,
  _lit: Rgb,
  _glow: number,
  _lean: number,
): void {
  throw new Error('todo');
}

export function diamond(_g: CanvasRenderingContext2D, _x: number, _y: number, _s: number, _turn: number, _colour: string): void {
  throw new Error('todo');
}

/** Sparks knocked off by the diamond. */
export class Sparks {
  burst(_x: number, _y: number): void {
    throw new Error('todo');
  }
  paint(_g: CanvasRenderingContext2D, _dt: number, _colour: Rgb): void {
    throw new Error('todo');
  }
  get flying(): boolean {
    return false;
  }
}
