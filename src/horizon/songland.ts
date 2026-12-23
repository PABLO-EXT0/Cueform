import type { Land, Paint, Score } from './types';
import type { Sparks } from './things';

export interface SongPaint {
  land: Land;
  score: Score;
  /** The moment the land shows, in seconds. */
  t: number;
  /** Seconds of music per skyline cell: a beat when the scene knew it as the song began. Fixed for the song, so the land never jumps. */
  cell: number;
  /** Sideways shift while the song changes, in pixels. */
  shift: number;
  /** Draw the whole-song skyline too. */
  far: boolean;
  /** How far the bright line along that skyline reaches, in pixels. */
  doneX: number;
}

/** The land of one song: its whole skyline far off, and nearer strips that pass at the speed of the music. */
export function paintSong(_P: Paint, _S: SongPaint): void {
  throw new Error('todo');
}

/** The diamond that travels on the near strip and hops on every low drum. `kicked` lets sparks fly. */
export function paintDiamond(_P: Paint, _S: SongPaint, _sparks: Sparks, _kicked: boolean): void {
  throw new Error('todo');
}
