import type { LandColors } from './types';

/** A cover's colours as `coverColors()` gives them (css strings) turned into a whole land. */
export function landColors(_cover: { ground: string; ink: string; pop: string }, _variant = 0): LandColors {
  throw new Error('todo');
}

/** Part way from one set of colours to another, for a cover that arrives late. */
export function mixLandColors(_a: LandColors, _b: LandColors, _t: number): LandColors {
  throw new Error('todo');
}
