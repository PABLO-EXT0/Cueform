import { usePlayerStore } from '../../stores/usePlayerStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import type { PlaybackState } from '../../types';
import { nextAnchor } from './tapeMath';

/** Playback position between the once-a-second updates from the player. */
let anchorMs = 0;
let anchorAt = 0;
let running = false;
let trackKey = '';
let queueIndex: number | undefined;

const keyOf = (p: PlaybackState) => (p.currentTrack ? `${p.currentTrack.pluginId}:${p.currentTrack.id}` : '');
const now = () => performance.now();

function predict(): number {
  return running ? anchorMs + (now() - anchorAt) * useSettingsStore.getState().playbackSpeed : anchorMs;
}

function sync(p: PlaybackState): void {
  const key = keyOf(p);
  const sameSong = key === trackKey && p.queueIndex === queueIndex;
  anchorMs = sameSong && running ? nextAnchor(predict(), p.positionMs) : p.positionMs;
  anchorAt = now();
  running = p.status === 'playing';
  trackKey = key;
  queueIndex = p.queueIndex;
}

usePlayerStore.subscribe((s, prev) => {
  if (s.playback !== prev.playback) sync(s.playback);
});

/** Position in the playing song right now, in milliseconds. */
export function playheadMs(): number {
  const { playback } = usePlayerStore.getState();
  const max = playback.durationMs || playback.currentTrack?.durationMs || Number.POSITIVE_INFINITY;
  return Math.max(0, Math.min(max, predict()));
}

/** Index of the playing song in the queue, or -1. */
export function currentIndexOf(p: PlaybackState): number {
  if (p.queueIndex !== undefined && p.queueIndex !== null) return p.queueIndex;
  const c = p.currentTrack;
  return c ? p.queue.findIndex((t) => t.id === c.id && t.pluginId === c.pluginId) : -1;
}
