import type { Paint, Rgb, Ring, SkyNow } from './types';

/** The sky for an hour of the day, 0..24. */
export function skyAt(_hour: number): SkyNow {
  throw new Error('todo');
}

/** Hour the sky follows. Light stays in the day, dark in the night, system goes with the clock. */
export function skyHour(_theme: 'system' | 'light' | 'dark', _now?: Date): number {
  throw new Error('todo');
}

/** Fills the window with the seven rings around the sun, and stars at night. Returns the colours it used. */
export function paintSky(_P: Paint, _rings: readonly Ring[]): Rgb[] {
  throw new Error('todo');
}

/** A bank of cloud hanging down to `low`. */
export function paintClouds(_P: Paint, _colour: Rgb, _low: number): void {
  throw new Error('todo');
}

/** The sun of an empty app: plain light, no cover. */
export function paintPlainSun(_P: Paint): void {
  throw new Error('todo');
}
