import type { ReactNode } from 'react';
import type { StreamQuality } from '../../../types';

const QUALITY_OPTIONS: { value: StreamQuality; label: string }[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

/** One setting: what it is, what it does, and its control. */
export function SettingRow({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-text">
        <span className="set-label">{label}</span>
        {hint && <span className="set-hint">{hint}</span>}
      </div>
      {children && <div className="set-controls">{children}</div>}
    </div>
  );
}

export function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="set-row flex-nowrap!">
      <div className="set-text">
        <span className="set-label">{label}</span>
        <span className="set-hint">{description}</span>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className="set-switch"
      >
        <span />
      </button>
    </div>
  );
}

export function QualitySelector({
  label,
  description,
  value,
  onChange,
}: {
  label: string;
  description: string;
  value: StreamQuality;
  onChange: (quality: StreamQuality) => void;
}) {
  return (
    <SettingRow label={label} hint={description}>
      <div className="seg" role="group" aria-label={label}>
        {QUALITY_OPTIONS.map((option) => (
          <button key={option.value} type="button" aria-pressed={value === option.value} onClick={() => onChange(option.value)}>
            {option.label}
          </button>
        ))}
      </div>
    </SettingRow>
  );
}

interface AppearanceControlProps<T extends string> {
  label: string;
  hint: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}

/** Labeled segmented control used by the Appearance section. */
export function AppearanceControl<T extends string>({ label, hint, value, options, onChange }: AppearanceControlProps<T>) {
  return (
    <SettingRow label={label} hint={hint}>
      <div role="radiogroup" aria-label={label} className="seg">
        {options.map((opt, i) => {
          const selected = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(opt.value)}
              onKeyDown={(e) => {
                const keys: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
                let next = -1;
                if (e.key in keys) {
                  next = (i + keys[e.key] + options.length) % options.length;
                } else if (e.key === 'Home') {
                  next = 0;
                } else if (e.key === 'End') {
                  next = options.length - 1;
                }
                if (next < 0) return;
                e.preventDefault();
                onChange(options[next].value);
                e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
              }}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </SettingRow>
  );
}
