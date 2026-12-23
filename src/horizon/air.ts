import type { Land, Paint, Score } from './types';

/** What the sky does when nobody is singing: birds let go by the drums, and a kite that rides on the tune. */
export class Air {
  /** `o` 0..1 is how much of it shows. */
  paint(_P: Paint, _land: Land, _score: Score, _t: number, _o: number): void {
    throw new Error('todo');
  }
}
