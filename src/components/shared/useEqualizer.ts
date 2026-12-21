import { create } from 'zustand';
import { desktopAudioBridge, EQ_PRESETS, type EqPresetName } from '../../services/desktopAudio';

export const PRESET_NAMES = Object.keys(EQ_PRESETS) as EqPresetName[];

/** The preset these gains match exactly, if any. */
export function presetFor(bands: number[]): EqPresetName | undefined {
  return PRESET_NAMES.find((name) => EQ_PRESETS[name].every((v, i) => Math.abs(v - (bands[i] ?? 0)) < 0.01));
}

interface EqualizerState {
  bands: number[];
  setBand: (index: number, gainDb: number) => void;
  applyPreset: (name: EqPresetName) => void;
  reload: () => void;
}

/** One view of the bridge's gains, so the Sound page and the modal never disagree. */
export const useEqualizer = create<EqualizerState>((set) => ({
  bands: desktopAudioBridge.getEqBands(),
  setBand: (index, gainDb) => set({ bands: desktopAudioBridge.setEqBand(index, gainDb) }),
  applyPreset: (name) => set({ bands: desktopAudioBridge.applyEqPreset(name) }),
  reload: () => set({ bands: desktopAudioBridge.getEqBands() }),
}));
