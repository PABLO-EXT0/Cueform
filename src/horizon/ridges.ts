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

/** The ridges you travel over, and the same ridges lying flat as the route's rows. Writes where each one is. */
export function paintLands(_P: Paint, _S: RidgeScene): void {
  throw new Error('todo');
}

/** The edge of a page of paper: the nearest ridge, with the playing song's skyline. */
export function paintPageRidge(_P: Paint, _paper: Rgb): void {
  throw new Error('todo');
}

/** Ridge, cover or row under a point. */
export function landAt(_P: Pick<Paint, 'L' | 'f' | 'stage'>, _S: RidgeScene, _x: number, _y: number): Land | null {
  throw new Error('todo');
}
