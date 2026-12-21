import { getTrackLyrics, isTauriRuntime } from '../../services/tauri';
import { usePlayerStore } from '../../stores/usePlayerStore';
import type { Lyrics, Track } from '../../types';
import { generateWaveform } from '../shared/uiMath';

// Things the tape draws but the player store does not hold: covers, waveforms and words of coming songs.

export const keyOf = (t: Track): string => `${t.pluginId}:${t.id}`;

const redraws = new Set<() => void>();

/** Calls `fn` whenever something the tape shows has finished loading. */
export function onTapeData(fn: () => void): () => void {
  redraws.add(fn);
  return () => redraws.delete(fn);
}
export const tapeDataChanged = (): void => redraws.forEach((fn) => fn());

function bounded<V>(max: number) {
  const map = new Map<string, V>();
  return {
    get: (k: string) => map.get(k),
    drop: (k: string) => map.delete(k),
    has: (k: string) => map.has(k),
    set: (k: string, v: V) => {
      if (!map.has(k) && map.size >= max) map.delete(map.keys().next().value as string);
      map.set(k, v);
    },
  };
}

export const RETRY_MS = 60_000;
const covers = bounded<HTMLImageElement>(200);

/** The cover, once it has loaded. */
export function coverOf(track: Track): HTMLImageElement | null {
  const url = track.artworkUrl;
  if (!url) return null;
  let img = covers.get(url);
  if (!img) {
    img = new Image();
    img.decoding = 'async';
    img.onload = tapeDataChanged;
    // Offline now does not mean offline for good: allow another try later.
    img.onerror = () => setTimeout(() => covers.drop(url), RETRY_MS);
    img.src = url;
    covers.set(url, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

export const WAVE_POINTS = 240;
const waves = bounded<number[]>(300);

/** Bar heights (0..1) for a song. Drawn from its id: the player does not measure loudness yet. */
export function waveOf(track: Track): number[] {
  const key = keyOf(track);
  let wave = waves.get(key);
  if (!wave) {
    wave = generateWaveform(track.id, WAVE_POINTS);
    waves.set(key, wave);
  }
  return wave;
}

/** undefined = not asked yet, null = asked, nothing came back (or still on its way). */
const words = bounded<Lyrics | null>(60);

export function wordsOf(track: Track): Lyrics | null | undefined {
  const { lyrics, playback } = usePlayerStore.getState();
  if (lyrics && lyrics.trackId === track.id && playback.currentTrack?.id === track.id) return lyrics;
  return words.get(keyOf(track));
}

/** Loads the words of a song for the tape. Asks once per song. */
export function loadWords(track: Track): void {
  const key = keyOf(track);
  if (words.has(key) || !isTauriRuntime()) return;
  words.set(key, null);
  getTrackLyrics(track)
    .then((found) => {
      if (!found) return;
      words.set(key, found);
      tapeDataChanged();
    })
    .catch(() => undefined);
}
