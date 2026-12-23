import { useEffect } from 'react';
import { isTauriRuntime } from '../services/tauri';
import { usePlayerStore } from '../stores/usePlayerStore';

/** Asks the player once a second what it is doing, while a song is on and the window is visible. */
export function usePlaybackPolling(enabled = true): void {
  const on = usePlayerStore(
    ({ playback: p }) => Boolean(p.currentTrack) || p.status === 'playing' || p.status === 'loading',
  );
  const refreshState = usePlayerStore((s) => s.refreshState);
  const poll = enabled && on && isTauriRuntime();

  useEffect(() => {
    if (!poll) return;
    const refresh = () => {
      if (!document.hidden) void refreshState();
    };
    const timer = setInterval(refresh, 1000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [poll, refreshState]);
}
