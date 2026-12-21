import { create } from 'zustand';
import { usePlayerStore } from '../../stores/usePlayerStore';

export type StageTab = 'queue' | 'lyrics';

export const useStageTab = create<{ tab: StageTab; setTab: (tab: StageTab) => void }>((set) => ({
  tab: 'queue',
  setTab: (tab) => set({ tab }),
}));

/** Opens the large Now Playing dialog (desktop), optionally on a specific right-hand tab. */
export function openStage(tab?: StageTab): void {
  if (tab) useStageTab.getState().setTab(tab);
  usePlayerStore.getState().openNowPlaying();
}
