import { clamp, lastAt } from '../math';
import type { PlaceEntry, QueueEntry } from '../types';

// What the scene decides, without a picture: which ridges live, where travelling goes, which row is where.

/** Ridges further away than this are travelled to at once instead of past all the others. */
export const FAR = 12;
const BEHIND = 2;
const AHEAD = 15;

/** First and last place in line that exist as ridges; `hi` < `lo` when there are none. */
export function aliveWindow(travel: number, count: number): { lo: number; hi: number } {
  const at = Math.floor(travel);
  return { lo: Math.max(0, at - BEHIND), hi: Math.min(count - 1, at + AHEAD) };
}

export function indexOf(entries: PlaceEntry[]): Map<string, number> {
  const index = new Map<string, number>();
  entries.forEach((e, i) => {
    if (!index.has(e.key)) index.set(e.key, i);
  });
  return index;
}

/** Whole ridge nearest to a point of travel. */
export const ridgeAt = (travel: number, count: number): number => clamp(Math.round(travel), 0, Math.max(0, count - 1));

export const isSearch = (placeId: string): boolean => placeId.startsWith('search');

/** Where to stand in a new place: at the playing song if it is there. */
export const arriveAt = (placeId: string, index: Map<string, number>, stageKey: string | null): number =>
  isSearch(placeId) || stageKey === null ? 0 : (index.get(stageKey) ?? 0);

/** How far the ridge in front has moved in line, so that travelling can move along; 0 when it is gone. */
export function followBy(before: PlaceEntry[], front: number, index: Map<string, number>): number {
  const key = before[front]?.key;
  const now = key === undefined ? undefined : index.get(key);
  return now === undefined ? 0 : now - front;
}

/** Carries its signpost: the first ridge, or one of another group than the ridge before. */
export const isSigned = (entries: PlaceEntry[], i: number): boolean => i === 0 || entries[i - 1].sign !== entries[i].sign;

/** Seconds until the ridge `d` places away rises: the far ones first. */
export const riseDelay = (d: number): number => Math.max(0, 9 - d) * 0.055;

/** A longer step of the clock is a jump, not music that was heard. */
const LEAP = 0.3;

/** True when a drum was struck after `before` and up to `now`. */
export const struck = (list: ArrayLike<number>, before: number, now: number): boolean =>
  now > before && now - before < LEAP && lastAt(list, now) > lastAt(list, before);

/** Row of the song at `i` while the one from `from` is held over `to`. */
export function rowWhile(i: number, from: number, to: number): number {
  if (i === from) return to;
  if (from < i && i <= to) return i - 1;
  if (to <= i && i < from) return i + 1;
  return i;
}

/** The order after a row was moved, before the player says so itself. */
export function withMoved(list: QueueEntry[], from: number, to: number): QueueEntry[] {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export const sameQueue = (a: QueueEntry[], b: QueueEntry[]): boolean =>
  a.length === b.length && a.every((e, i) => e.key === b[i].key && e.index === b[i].index);
