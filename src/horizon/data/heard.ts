import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef } from 'react';
import { isTauriRuntime, listHeard } from '../../services/tauri';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { trackKey } from '../lands';
import type { Heard } from './places';

/** The backend writes the history a moment after a song starts. */
const REFRESH_AFTER_MS = 2500;
const HOUR_MS = 60 * 60 * 1000;
const NONE: Heard[] = [];

/** Songs by when they were last heard, newest first. Reads again when a song starts. */
export function useHeard(): Heard[] {
  const queryClient = useQueryClient();
  const tauri = isTauriRuntime();
  const playingKey = usePlayerStore((s) => {
    const track = s.playback.currentTrack;
    return track ? trackKey(track) : '';
  });
  const history = useLibraryStore((s) => s.history);

  const query = useQuery({
    queryKey: ['heard'],
    queryFn: () => listHeard(400),
    enabled: tauri,
    retry: false,
  });

  const started = useRef<string | null>(null);
  useEffect(() => {
    if (started.current === null || started.current === playingKey) {
      started.current = playingKey;
      return;
    }
    started.current = playingKey;
    if (playingKey === '') return;
    const timer = setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: ['heard'] });
    }, REFRESH_AFTER_MS);
    return () => clearTimeout(timer);
  }, [playingKey, queryClient]);

  return useMemo(() => {
    if (query.data) return query.data;
    // Still loading in Tauri: nothing yet, rather than a guess.
    if (tauri && !query.isError) return NONE;
    // Older backend or the dev mock: the library's history, one hour apart.
    const now = Date.now();
    const seen = new Set<string>();
    const heard: Heard[] = [];
    for (const track of history) {
      const key = trackKey(track);
      if (seen.has(key)) continue;
      seen.add(key);
      heard.push({ track, at: now - heard.length * HOUR_MS });
    }
    return heard;
  }, [query.data, query.isError, tauri, history]);
}
