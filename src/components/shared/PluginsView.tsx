import { CheckCircle2, LogIn, Power, RefreshCw, Sliders } from 'lucide-react';
import { useState } from 'react';
import { PluginImportDialog } from '../plugins/PluginImportDialog';
import { PluginOAuthModal } from '../plugins/PluginOAuthModal';
import { PluginSettingsModal } from '../plugins/PluginSettingsModal';
import { PluginStoreTab } from '../plugins/PluginStoreTab';
import { usePluginStore } from '../../stores/usePluginStore';
import type { PluginCapability } from '../../types';
import './tapePages.css';

const CAPABILITY_LABELS: Record<PluginCapability, string> = {
  catalog: 'Catalog',
  stream_resolver: 'Stream resolver',
  lyrics: 'Lyrics',
  scrobbler: 'Scrobbler',
  playlist_import: 'Playlist import',
};

/** Plugin manager view for inspecting capabilities, toggling plugins, and selecting the default resolver. */
export function PluginsView({ className = 'p-4 md:p-5' }: { className?: string }) {
  const [tab, setTab] = useState<'installed' | 'store'>('installed');
  const [importPluginId, setImportPluginId] = useState<string | null>(null);
  const [configPluginId, setConfigPluginId] = useState<string | null>(null);
  const [oauthPluginId, setOauthPluginId] = useState<string | null>(null);
  const plugins = usePluginStore((s) => s.plugins);
  const importPlugin = plugins.find((p) => p.manifest.id === importPluginId) ?? null;
  const configPlugin = plugins.find((p) => p.manifest.id === configPluginId) ?? null;
  const oauthPlugin = plugins.find((p) => p.manifest.id === oauthPluginId) ?? null;
  const loading = usePluginStore((s) => s.loading);
  const activeCatalogPluginId = usePluginStore((s) => s.activeCatalogPluginId);
  const fetchPlugins = usePluginStore((s) => s.fetchPlugins);
  const togglePluginEnabled = usePluginStore((s) => s.togglePluginEnabled);
  const makeDefaultResolver = usePluginStore((s) => s.makeDefaultResolver);
  const setActiveCatalogPlugin = usePluginStore((s) => s.setActiveCatalogPlugin);

  const tabBar = (
    <div role="tablist" className="seg bg-soft">
      {(['installed', 'store'] as const).map((t) => (
        <button
          key={t}
          type="button"
          role="tab"
          aria-selected={tab === t}
          onClick={() => setTab(t)}
        >
          {t === 'installed' ? 'Installed' : 'Store'}
        </button>
      ))}
    </div>
  );

  if (tab === 'store') {
    return (
      <div className={`space-y-4 ${className}`}>
        {tabBar}
        <PluginStoreTab />
      </div>
    );
  }

  return (
    <div className={`space-y-4 ${className}`}>
      {tabBar}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-ink">Installed plugins</h2>
          <p className="mt-1 text-sm text-ink-2">
            Configure catalog providers, stream resolvers, lyrics, and scrobblers
          </p>
        </div>
        <button type="button" onClick={() => void fetchPlugins()} disabled={loading} className="v-btn tp-btn">
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {plugins.length === 0 ? (
        <div className="border-t border-line py-8">
          <p className="text-sm font-bold text-ink">No plugins loaded</p>
          <p className="mt-1 text-sm text-ink-2">
            Launch Cueform via Tauri to register native Rust plugins
          </p>
        </div>
      ) : (
        <div>
          {plugins.map((plugin) => {
            const { manifest, enabled, isDefaultResolver } = plugin;
            const canResolve = manifest.capabilities.includes('stream_resolver');
            const isCatalog = manifest.capabilities.includes('catalog');
            const isActiveCatalog = activeCatalogPluginId === manifest.id;

            return (
              <div
                key={manifest.id}
                className="flex flex-col justify-between gap-3 border-t border-line py-4 lg:flex-row lg:items-center"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-baseline gap-x-3">
                    <h3 className="text-[19px] text-ink">{manifest.name}</h3>
                    {isDefaultResolver && <span className="text-xs font-bold text-acc">Default resolver</span>}
                    {isActiveCatalog && enabled && (
                      <span className="inline-flex items-center gap-1 text-xs font-bold text-acc">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Active catalog
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-ink-2">{manifest.description}</p>
                  <p className="text-xs text-ink-3">
                    {manifest.capabilities.map((cap) => CAPABILITY_LABELS[cap]).join(', ')}. By{' '}
                    {manifest.author}, {manifest.id} v{manifest.version}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 lg:shrink-0 lg:justify-end">
                  {isCatalog && enabled && !isActiveCatalog && (
                    <button type="button" onClick={() => setActiveCatalogPlugin(manifest.id)} className="v-btn tp-btn">
                      Use catalog
                    </button>
                  )}

                  {manifest.oauth && (
                    <button
                      type="button"
                      disabled={!enabled}
                      onClick={() => setOauthPluginId(manifest.id)}
                      className="v-btn tp-btn"
                    >
                      <LogIn className="h-4 w-4" />
                      <span>Account</span>
                    </button>
                  )}

                  {manifest.settings && manifest.settings.length > 0 && (
                    <button type="button" onClick={() => setConfigPluginId(manifest.id)} className="v-btn tp-btn">
                      <Sliders className="h-4 w-4" />
                      <span>Configure</span>
                    </button>
                  )}

                  {manifest.capabilities.includes('playlist_import') && (
                    <button
                      type="button"
                      disabled={!enabled}
                      onClick={() => setImportPluginId(manifest.id)}
                      className="v-btn tp-btn"
                    >
                      Import
                    </button>
                  )}

                  {canResolve && !isDefaultResolver && (
                    <button
                      type="button"
                      disabled={!enabled || loading}
                      onClick={() => void makeDefaultResolver(manifest.id)}
                      className="v-btn tp-btn"
                    >
                      Set default resolver
                    </button>
                  )}

                  <button
                    type="button"
                    aria-pressed={enabled}
                    disabled={loading}
                    onClick={() => void togglePluginEnabled(manifest.id, !enabled)}
                    className={`v-btn tp-btn ${enabled ? '' : 'v-btn-primary'}`}
                  >
                    <Power className="h-4 w-4" />
                    <span>{enabled ? 'Disable' : 'Enable'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {importPlugin && (
        <PluginImportDialog plugin={importPlugin} onClose={() => setImportPluginId(null)} />
      )}
      {configPlugin && (
        <PluginSettingsModal plugin={configPlugin} onClose={() => setConfigPluginId(null)} />
      )}
      {oauthPlugin && (
        <PluginOAuthModal plugin={oauthPlugin} onClose={() => setOauthPluginId(null)} />
      )}
    </div>
  );
}
