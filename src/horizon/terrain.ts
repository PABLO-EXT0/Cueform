import type { SkylineKind, ThingKind } from './types';

/** Skyline cells of one song. */
export const CELLS = 30;

/** Height of a skyline at `pos`, 0 to about 1. `amp(k)` is how high it wants to be at whole number k. */
export function crest(_kind: SkylineKind, _pos: number, _amp: (k: number) => number): number {
  throw new Error('todo');
}

/** Turns a loudness curve of any length into `CELLS` skyline heights, 0.12..1. */
export function roughOf(_wave: ArrayLike<number>, _seed: number): number[] {
  throw new Error('todo');
}

/** What a song's land looks like. Always the same for the same seed. */
export function lookOf(_seed: number): { kind: SkylineKind; thing: ThingKind } {
  throw new Error('todo');
}
