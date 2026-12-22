/** Position jump (ms) beyond the extrapolated position that counts as a user seek. */
export const VIDEO_SEEK_JUMP_MS = 2000;

export interface PlaybackSyncSample {
  posMs: number;
  atMs: number;
  playing: boolean;
}

/**
 * True when a new position sample is not explained by the previous sample plus elapsed time.
 * While the previous sample was playing, the expected position advances by elapsed * speed;
 * while paused it stays at the previous position.
 */
export function isPlaybackSeek(
  prev: PlaybackSyncSample,
  nextPosMs: number,
  nextAtMs: number,
  playbackSpeed: number,
): boolean {
  const elapsedMs = prev.playing ? Math.max(0, nextAtMs - prev.atMs) * playbackSpeed : 0;
  const expectedPosMs = prev.posMs + elapsedMs;
  return Math.abs(nextPosMs - expectedPosMs) > VIDEO_SEEK_JUMP_MS;
}

/** Sets `start_ms` on a stream URL; returns the input unchanged if it is relative or malformed. */
export function withStartMs(url: string, startMs: number): string {
  try {
    const parsed = new URL(url);
    parsed.searchParams.set('start_ms', String(Math.max(0, Math.round(startMs))));
    return parsed.toString();
  } catch {
    return url;
  }
}

/** Adds `format=multipart` for the `<img>` fallback; other URLs are returned unchanged. */
export function withMultipartFormat(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.searchParams.set('format', 'multipart');
    return parsed.toString();
  } catch {
    return url;
  }
}
