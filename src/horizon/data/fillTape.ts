import { layoutTape, takeUntil } from '../../components/tape/tapeMath';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useToastStore } from '../../stores/useToastStore';
import { mediaKey } from '../../stores/utils';
import type { Track } from '../../types';

/** The route, and the playback speed (music time runs faster or slower than real time). */
function routeNow() {
  const { playback } = usePlayerStore.getState();
  const speed = useSettingsStore.getState().playbackSpeed || 1;
  const queue = playback.queue.length > 0 ? playback.queue : playback.currentTrack ? [playback.currentTrack] : [];
  return { queue, speed };
}

/** Adds the songs of `pool` that are not on the route yet, until `needMs` of real time is covered. */
export async function fillTape(pool: Track[], needMs: number): Promise<void> {
  const { showToast } = useToastStore.getState();
  const { isTrackHidden } = useSettingsStore.getState();
  const { queue, speed } = routeNow();
  const seen = new Set(queue.map((t) => mediaKey(t.pluginId, t.id)));
  const fresh = pool.filter((t) => {
    const key = mediaKey(t.pluginId, t.id);
    if (seen.has(key) || isTrackHidden(t)) return false;
    seen.add(key);
    return true;
  });
  const need = needMs * speed;
  const picked = takeUntil(fresh, need);
  if (picked.length === 0) {
    showToast('No new songs to add');
    return;
  }
  try {
    await usePlayerStore.getState().enqueueMany(picked);
    const added = picked.length === 1 ? '1 song' : `${picked.length} songs`;
    const short = layoutTape(picked, -1, 0).end < need;
    showToast(short ? `Only found ${added} to add` : `Added ${added}`);
  } catch {
    showToast('Could not add songs');
  }
}
