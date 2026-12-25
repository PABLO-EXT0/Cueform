import { listen } from '@tauri-apps/api/event';
import { useEffect } from 'react';
import { importSharedSongs, type SharedImport } from '../services/tauri';
import { useLibraryStore } from '../stores/useLibraryStore';
import { useToastStore } from '../stores/useToastStore';

declare global {
  interface Window {
    /** Android's MainActivity calls this once shared songs have been copied. */
    __cueformSharedSongs?: () => void;
  }
}

const songs = (count: number) => `${count} song${count === 1 ? '' : 's'}`;

export function sharedMessage({ added, skipped, failed, playlist }: SharedImport): string {
  const parts: string[] = [];
  if (added) parts.push(`Added ${songs(added)} to "${playlist}"`);
  else if (skipped) parts.push(`Already in "${playlist}"`);
  if (failed) parts.push(`${songs(failed)} could not be read`);
  return parts.join('. ');
}

async function takeSharedSongs(): Promise<void> {
  const { showToast } = useToastStore.getState();
  try {
    const result = await importSharedSongs();
    if (!result) return;
    await useLibraryStore.getState().loadLibrary();
    showToast(sharedMessage(result), { durationMs: 6000 });
  } catch (err) {
    console.error('Taking in shared songs failed', err);
    showToast('Could not add the songs. Try sending them again.', { durationMs: 6000 });
  }
}

/** Songs sent by other apps: at start, and whenever more arrive while the app is open. */
export function useSharedSongs(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const take = () => void takeSharedSongs();
    window.__cueformSharedSongs = take;
    let stopped = false;
    let unlisten: (() => void) | undefined;
    void listen('shared-songs', take).then((stop) => {
      if (stopped) stop();
      else unlisten = stop;
    });
    take();
    return () => {
      stopped = true;
      unlisten?.();
      delete window.__cueformSharedSongs;
    };
  }, [enabled]);
}
