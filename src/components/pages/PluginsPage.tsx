import { usePluginStore } from '../../stores/usePluginStore';
import type { PluginCapability, PluginInfo } from '../../types';
import { PluginsView } from '../shared/PluginsView';
import '../shared/tapePages.css';

const STEPS: { capability: PluginCapability; title: string; about: string }[] = [
  { capability: 'catalog', title: 'Find songs', about: 'Where search and home come from' },
  { capability: 'stream_resolver', title: 'Get the audio', about: 'Who fetches the sound' },
  { capability: 'lyrics', title: 'Show the words', about: 'Synced lyrics' },
  { capability: 'scrobbler', title: 'Keep a record', about: 'Send plays to another service' },
];

/** Plugins as the path a song takes. */
export function PluginsPage() {
  const plugins = usePluginStore((s) => s.plugins);
  const loading = usePluginStore((s) => s.loading);
  const error = usePluginStore((s) => s.error);
  const activeCatalogPluginId = usePluginStore((s) => s.activeCatalogPluginId);
  const togglePluginEnabled = usePluginStore((s) => s.togglePluginEnabled);

  const note = (p: PluginInfo, capability: PluginCapability) => {
    if (p.enabled && capability === 'stream_resolver' && p.isDefaultResolver) return 'Used first';
    if (p.enabled && capability === 'catalog' && p.manifest.id === activeCatalogPluginId) return 'In use';
    return `Version ${p.manifest.version}`;
  };

  return (
    <div className="tp-page">
      <h1 className="tp-h1 text-ink">Where your music comes from</h1>
      <p className="tp-sub">Each song passes along this line. Plugins do the work at every stop.</p>
      {error && (
        <p role="alert" className="mt-3 text-sm text-bad">
          {error}
        </p>
      )}

      <div className="tp-path">
        {STEPS.map(({ capability, title, about }) => {
          const here = plugins.filter((p) => p.manifest.capabilities.includes(capability));
          return (
            <section
              key={capability}
              aria-label={title}
              className="tp-stop"
              data-off={!here.some((p) => p.enabled)}
            >
              <h2 className="text-ink">{title}</h2>
              <p className="mb-3 mt-1 text-sm text-ink-2">{about}</p>
              {here.map((p) => (
                <div key={p.manifest.id} className="flex items-center gap-3 border-t border-line py-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-ink [overflow-wrap:anywhere]">{p.manifest.name}</p>
                    <p className="text-xs text-ink-2">{note(p, capability)}</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={p.enabled}
                    aria-label={p.manifest.name}
                    disabled={loading}
                    onClick={() => void togglePluginEnabled(p.manifest.id, !p.enabled)}
                    className="tp-switch"
                  >
                    <span aria-hidden="true" />
                  </button>
                </div>
              ))}
              {here.length === 0 && (
                <p className="border-t border-line py-3 text-sm text-ink-2">Nothing here yet. Add one below.</p>
              )}
            </section>
          );
        })}
      </div>

      <PluginsView className="mt-4" />
    </div>
  );
}
