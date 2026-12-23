import type { Track } from '../../types';
import type { Score } from '../types';

/** What is known about a song's sound now. Asks for more in the background; `version` goes up when it arrives. */
export function scoreOf(_track: Track): Score {
  throw new Error('todo');
}

/** Keeps asking the phone's player for what it hears while a song plays. Returns a function that stops. */
export function listenAlong(): () => void {
  throw new Error('todo');
}
