import type { QueueEntry } from '../types';

/** The playing song and everything after it. */
export function useRoute(): QueueEntry[] {
  throw new Error('todo');
}

/** Clock time each of them starts, in the same order: "Now", "3:12 PM", ... */
export function routeTimes(): string[] {
  throw new Error('todo');
}

/** When the music ends: "2:54 PM". Null when nothing is queued or it never ends (repeat). */
export function musicUntil(): string | null {
  throw new Error('todo');
}
