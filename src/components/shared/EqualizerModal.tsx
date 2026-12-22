import { X } from 'lucide-react';
import { useEffect } from 'react';
import { EQ_BAND_LABELS } from '../../services/desktopAudio';
import { PRESET_NAMES, presetFor, useEqualizer } from './useEqualizer';

interface EqualizerModalProps {
  open: boolean;
  onClose: () => void;
}

/** Quick 5-band equalizer over any screen; the Sound page shares its state. */
export function EqualizerModal({ open, onClose }: EqualizerModalProps) {
  const bands = useEqualizer((s) => s.bands);
  const handleSliderChange = useEqualizer((s) => s.setBand);
  const handlePreset = useEqualizer((s) => s.applyPreset);
  const reload = useEqualizer((s) => s.reload);

  useEffect(() => {
    if (open) reload();
  }, [open, reload]);

  if (!open) {
    return null;
  }

  const activePreset = presetFor(bands);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Desktop equalizer"
      className="fixed inset-0 z-50 flex items-center justify-center bg-canvas/80 p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-full w-full max-w-lg overflow-y-auto rounded-[var(--r-sheet)] border border-line bg-canvas p-5"
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-xl text-ink">Desktop equalizer</h2>
            <p className="text-xs text-ink-2">Changes apply at once and are saved</p>
          </div>
          <button
            type="button"
            aria-label="Close equalizer"
            onClick={onClose}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-soft hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={1.7} />
          </button>
        </div>

        <div className="mt-4 flex flex-wrap gap-1.5">
          {PRESET_NAMES.map((preset) => (
            <button
              key={preset}
              type="button"
              aria-pressed={activePreset === preset}
              onClick={() => handlePreset(preset)}
              className="min-h-11 rounded-md px-3 text-sm font-semibold text-ink-2 hover:bg-soft aria-pressed:bg-ink aria-pressed:text-canvas md:min-h-9"
            >
              {preset}
            </button>
          ))}
        </div>

        <div className="mt-5 grid grid-cols-5 gap-2">
          {EQ_BAND_LABELS.map((label, idx) => {
            const gain = bands[idx] ?? 0;
            return (
              <div key={label} className="flex flex-col items-center gap-2">
                <span className="text-xs font-semibold tabular-nums text-ink">
                  {gain > 0 ? `+${gain}` : `${gain}`} dB
                </span>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={gain}
                  aria-label={`${label} gain`}
                  onChange={(e) => handleSliderChange(idx, Number(e.target.value))}
                  className="h-32 w-9 cursor-pointer accent-acc [writing-mode:vertical-lr] [direction:rtl]"
                />
                <span className="text-xs tabular-nums text-ink-2">{label}</span>
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={() => handlePreset('Flat')} className="v-btn">
            Reset flat
          </button>
          <button type="button" onClick={onClose} className="v-btn v-btn-primary">
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
