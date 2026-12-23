import { RefreshCw, SlidersHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { usePlatform } from '../../hooks/usePlatform';
import { isTauriRuntime } from '../../services/tauri';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { SelectMenu } from '../shared/SelectMenu';
import { PRESET_NAMES, presetFor, useEqualizer } from '../shared/useEqualizer';
import { EqCurve } from './EqCurve';
import './sound.css';

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className="sound-switch" onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

function Presets() {
  const bands = useEqualizer((s) => s.bands);
  const applyPreset = useEqualizer((s) => s.applyPreset);
  const active = presetFor(bands);
  return (
    <div role="group" aria-label="Presets" className="sound-presets">
      {PRESET_NAMES.map((name) => (
        <button key={name} type="button" aria-pressed={active === name} onClick={() => applyPreset(name)}>
          {name}
        </button>
      ))}
    </div>
  );
}

function Output() {
  const devices = useSettingsStore((s) => s.audioDevices);
  const load = useSettingsStore((s) => s.loadAudioOutputDevices);
  const select = useSettingsStore((s) => s.selectAudioOutputDevice);
  const [loading, setLoading] = useState(false);
  const inTauri = isTauriRuntime();

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section>
      <div className="sound-outhead">
        <h2>Output</h2>
        <button
          type="button"
          aria-label="Refresh audio output devices"
          disabled={!inTauri || loading}
          className="v-icon-btn sound-icon"
          onClick={() => {
            setLoading(true);
            void load().finally(() => setLoading(false));
          }}
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} strokeWidth={1.7} />
        </button>
      </div>
      <p>Where it plays</p>
      <SelectMenu
        ariaLabel="Audio output device"
        disabled={!inTauri}
        value={devices.find((d) => d.isActive && !d.isDefault)?.id ?? ''}
        options={[
          { value: '', label: 'System default' },
          ...devices.map((d) => ({ value: d.id, label: `${d.name} (${d.kind})` })),
        ]}
        onChange={(id) => void select(id || null)}
        buttonClassName="sound-select"
      />
    </section>
  );
}

/** Equalizer, crossfade, speed and output on one page. */
export function SoundView() {
  const { isAndroid } = usePlatform();
  const reload = useEqualizer((s) => s.reload);
  const crossfadeSecs = useSettingsStore((s) => s.crossfadeSecs);
  const setCrossfade = useSettingsStore((s) => s.setCrossfade);
  const playbackSpeed = useSettingsStore((s) => s.playbackSpeed);
  const setPlaybackSpeed = useSettingsStore((s) => s.setPlaybackSpeed);
  const normalization = useSettingsStore((s) => s.normalization);
  const setNormalization = useSettingsStore((s) => s.setNormalization);
  const skipSilence = useSettingsStore((s) => s.skipSilence);
  const setSkipSilence = useSettingsStore((s) => s.setSkipSilence);
  const openEqualizer = useSettingsStore((s) => s.openEqualizer);
  const busy = useSettingsStore((s) => s.busy);

  useEffect(() => reload(), [reload]);

  // Settings can set a speed that is not one of ours; keep it visible.
  const speeds = SPEEDS.includes(playbackSpeed) ? SPEEDS : [...SPEEDS, playbackSpeed].sort((a, b) => a - b);

  return (
    <div className="sound-page">
      <div className="sound-head">
        <h1 className="sr-only">Sound</h1>
        {!isAndroid && <Presets />}
      </div>

      {isAndroid ? (
        <div className="mt-4">
          <p className="mb-3 text-sm text-ink-2">Your phone's equalizer shapes the sound.</p>
          <button type="button" className="v-btn sound-system" disabled={!isTauriRuntime() || busy} onClick={() => void openEqualizer()}>
            <SlidersHorizontal className="h-4 w-4" strokeWidth={1.7} />
            Open system equalizer
          </button>
        </div>
      ) : (
        <EqCurve />
      )}

      <div className="sound-quad">
        {/* The Android player has no crossfade. */}
        {!isAndroid && (
          <section>
            <h2>Crossfade</h2>
            <p>How far songs overlap</p>
            <div className="cond text-4xl tabular-nums">{crossfadeSecs === 0 ? 'Off' : `${crossfadeSecs} s`}</div>
            <input
              type="range"
              aria-label="Crossfade duration in seconds"
              min={0}
              max={12}
              step={1}
              value={crossfadeSecs}
              onChange={(e) => void setCrossfade(Number(e.target.value))}
              style={{ background: `linear-gradient(to right, var(--acc) ${(crossfadeSecs / 12) * 100}%, var(--line) ${(crossfadeSecs / 12) * 100}%)` }}
              className="cueform-range sound-fade"
            />
          </section>
        )}
        <section>
          <h2>Speed</h2>
          <p>From 0.75 to 2 times</p>
          <SelectMenu
            ariaLabel="Playback speed"
            value={String(playbackSpeed)}
            options={speeds.map((v) => ({ value: String(v), label: `${v}x` }))}
            onChange={(v) => void setPlaybackSpeed(Number(v))}
            buttonClassName="sound-select"
          />
        </section>
        <Output />
        <section>
          <h2>Even volume</h2>
          <p>Quiet and loud songs match</p>
          <Switch label="Even out volume" checked={normalization} onChange={(v) => void setNormalization(v)} />
          <div className="mt-3 flex items-center justify-between gap-2">
            <span className="text-sm font-semibold">Skip silence</span>
            <Switch label="Skip silence" checked={skipSilence} onChange={(v) => void setSkipSilence(v)} />
          </div>
        </section>
      </div>
    </div>
  );
}
