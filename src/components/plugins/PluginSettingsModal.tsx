import { CheckCircle2, Eye, EyeOff, KeyRound, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  deleteSecret,
  getPluginSetting,
  hasSecret,
  setPluginSetting,
  storeSecret,
} from '../../services/tauri';
import { useToastStore } from '../../stores/useToastStore';
import { toErrorMessage } from '../../stores/utils';
import '../shared/tapePages.css';
import type { PluginInfo, PluginSetting } from '../../types';

const btn = 'v-btn tp-btn';
const btnGold = 'v-btn v-btn-primary tp-btn';
const inputCls = 'v-input tp-input';

/** Modal for configuring a plugin's declared settings and secret tokens (e.g. ListenBrainz token). */
export function PluginSettingsModal({
  plugin,
  onClose,
}: {
  plugin: PluginInfo;
  onClose: () => void;
}) {
  const { manifest } = plugin;
  const settings = useMemo(() => manifest.settings ?? [], [manifest.settings]);
  const showToast = useToastStore((s) => s.showToast);

  const [values, setValues] = useState<Record<string, string>>({});
  const [secretSet, setSecretSet] = useState<Record<string, boolean>>({});
  const [revealSecret, setRevealSecret] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const nextValues: Record<string, string> = {};
        const nextSecrets: Record<string, boolean> = {};
        for (const s of settings) {
          if (s.kind === 'secret') {
            nextSecrets[s.key] = await hasSecret(`plugin:${manifest.id}:${s.key}`);
            nextValues[s.key] = '';
          } else {
            nextValues[s.key] = (await getPluginSetting(manifest.id, s.key)) ?? '';
          }
        }
        if (!alive) return;
        setValues(nextValues);
        setSecretSet(nextSecrets);
      } catch (err) {
        if (alive) setError(toErrorMessage(err));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [manifest.id, settings]);

  async function handleSave() {
    setBusy(true);
    setError(null);
    try {
      for (const s of settings) {
        const raw = values[s.key] ?? '';
        if (s.kind === 'secret') {
          const trimmed = raw.trim();
          if (trimmed) {
            await storeSecret(`plugin:${manifest.id}:${s.key}`, trimmed);
            setSecretSet((prev) => ({ ...prev, [s.key]: true }));
            setValues((prev) => ({ ...prev, [s.key]: '' }));
          }
        } else {
          await setPluginSetting(manifest.id, s.key, raw.trim());
        }
      }
      showToast(`${manifest.name} settings saved`);
      onClose();
    } catch (err) {
      setError(toErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleClearSecret(setting: PluginSetting) {
    setBusy(true);
    setError(null);
    try {
      await deleteSecret(`plugin:${manifest.id}:${setting.key}`);
      setSecretSet((prev) => ({ ...prev, [setting.key]: false }));
      setValues((prev) => ({ ...prev, [setting.key]: '' }));
      showToast(`Cleared ${setting.label}`);
    } catch (err) {
      setError(toErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${manifest.name} settings`}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
    >
      <div className="tp-dialog space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-[22px] leading-tight text-ink">
              Configure {manifest.name}
            </h3>
            <p className="text-xs text-ink-2">
              {manifest.id}, v{manifest.version}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="tp-icon"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-[var(--r-row)] border border-bad/[0.4] bg-bad/[0.1] p-3 text-xs text-bad"
          >
            {error}
          </div>
        )}

        {loading ? (
          <p className="py-4 text-center text-xs text-ink-2">Loading settings...</p>
        ) : (
          <div className="space-y-3">
            {settings.map((setting) => {
              const val = values[setting.key] ?? '';
              if (setting.kind === 'boolean') {
                const checked = val === 'true';
                return (
                  <div
                    key={setting.key}
                    className="flex items-center justify-between gap-3 border-t border-line py-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-ink">{setting.label}</p>
                      {setting.description && (
                        <p className="mt-0.5 text-xs text-ink-2">{setting.description}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={checked}
                      aria-label={setting.label}
                      onClick={() =>
                        setValues((prev) => ({
                          ...prev,
                          [setting.key]: checked ? 'false' : 'true',
                        }))
                      }
                      className="tp-switch"
                    >
                      <span aria-hidden="true" />
                    </button>
                  </div>
                );
              }

              if (setting.kind === 'secret') {
                const isSet = Boolean(secretSet[setting.key]);
                const shown = Boolean(revealSecret[setting.key]);
                return (
                  <div
                    key={setting.key}
                    className="space-y-2 border-t border-line py-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor={`plugin-setting-${setting.key}`}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-ink"
                      >
                        <KeyRound className="h-3.5 w-3.5 text-acc" strokeWidth={1.5} />
                        <span>{setting.label}</span>
                      </label>
                      {isSet && (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-acc">
                          <CheckCircle2 className="h-3 w-3" strokeWidth={1.5} />
                          Configured
                        </span>
                      )}
                    </div>
                    {setting.description && (
                      <p className="text-xs text-ink-2">{setting.description}</p>
                    )}
                    <div className="flex items-center gap-1.5">
                      <div className="relative flex-1">
                        <input
                          id={`plugin-setting-${setting.key}`}
                          type={shown ? 'text' : 'password'}
                          value={val}
                          onChange={(e) =>
                            setValues((prev) => ({ ...prev, [setting.key]: e.target.value }))
                          }
                          placeholder={isSet ? 'Enter new value to replace' : `Enter ${setting.label}`}
                          className={`${inputCls} !pr-11`}
                        />
                        <button
                          type="button"
                          aria-label={shown ? 'Hide secret' : 'Show secret'}
                          onClick={() =>
                            setRevealSecret((prev) => ({
                              ...prev,
                              [setting.key]: !prev[setting.key],
                            }))
                          }
                          className="tp-icon absolute right-0 top-0"
                        >
                          {shown ? (
                            <EyeOff className="h-3.5 w-3.5" strokeWidth={1.5} />
                          ) : (
                            <Eye className="h-3.5 w-3.5" strokeWidth={1.5} />
                          )}
                        </button>
                      </div>
                      {isSet && (
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`Clear ${setting.label}`}
                          onClick={() => void handleClearSecret(setting)}
                          className={btn}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-bad" strokeWidth={1.5} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              }

              return (
                <div key={setting.key} className="space-y-1.5">
                  <label
                    htmlFor={`plugin-setting-${setting.key}`}
                    className="block text-xs font-medium text-ink"
                  >
                    {setting.label}
                  </label>
                  {setting.description && (
                    <p className="text-xs text-ink-2">{setting.description}</p>
                  )}
                  <input
                    id={`plugin-setting-${setting.key}`}
                    type={setting.kind === 'number' ? 'number' : 'text'}
                    value={val}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, [setting.key]: e.target.value }))
                    }
                    className={inputCls}
                  />
                </div>
              );
            })}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={btn} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className={btnGold}
            onClick={() => void handleSave()}
            disabled={loading || busy}
          >
            {busy ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
