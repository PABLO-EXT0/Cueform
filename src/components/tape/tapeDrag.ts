import type { Track } from '../../types';
import { usePlayerStore } from '../../stores/usePlayerStore';

/** Something on a page that can be dragged onto the tape: one song, or an album that is fetched when dropped. */
export interface TapeSource {
  label: string;
  load: () => Track[] | Promise<Track[]>;
}

const sources = new WeakMap<Element, TapeSource>();

/** Ref callback that makes an element draggable onto the tape. */
export const tapeSource = (source: TapeSource) => (el: Element | null): void => {
  if (el) sources.set(el, source);
};

/** Puts songs into the queue so the first one lands at `index`. */
export async function insertAt(tracks: Track[], index: number): Promise<void> {
  if (tracks.length === 0) return;
  await usePlayerStore.getState().insertMany(tracks, index);
}
