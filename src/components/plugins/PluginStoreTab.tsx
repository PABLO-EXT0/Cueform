import { AlertTriangle, Download, RefreshCw, RotateCcw, Search, ShieldCheck, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  describeChanges,
  describePermissions,
  filterEntries,
  usePluginMarketStore,
} from '../../stores/usePluginMarketStore';
import '../shared/tapePages.css';
import type { StoreEntry } from '../../types';

const btn = 'v-btn tp-btn';
const btnGold = 'v-btn v-btn-primary tp-btn';

interface Approval {
  kind: 'install' | 'update';
  entry: StoreEntry;
  lines: string[];
  /** Raw update changes the user approves by confirming. */
  changes?: string[];
}

function ApprovalDialog({
  approval,
  onCancel,
  onConfirm,
}: {
  approval: Approval;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { kind, entry, lines } = approval;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Plugin permissions"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
    >
      <div className="tp-dialog space-y-3">
        <h3 className="text-[22px] leading-tight text-ink">
          {kind === 'install'
            ? `Install ${entry.name} v${entry.version}?`
            : `Update ${entry.name}?`}
        </h3>
        {!entry.verified && (
          <p className="flex items-start gap-2 text-sm text-warn">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
            Unverified: this plugin comes from a third-party repository. Only install it if you trust the source.
          </p>
        )}
        <p className="text-xs text-ink-2">
          {kind === 'install' ? 'This plugin will be allowed to:' : 'This update adds or changes:'}
        </p>
        <ul className="list-disc space-y-1 pl-5 text-xs text-ink">
          {lines.length === 0 ? <li>No special permissions</li> : lines.map((l) => <li key={l}>{l}</li>)}
        </ul>
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <button type="button" className={btn} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className={btnGold} onClick={onConfirm}>
            {kind === 'install' ? 'Install' : 'Approve & update'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** "Store" tab: browse, install, update and manage plugin repositories. */
export function PluginStoreTab() {
  const s = usePluginMarketStore();
  const [repoUrl, setRepoUrl] = useState('');
  const [approval, setApproval] = useState<Approval | null>(null);
  const { fetchStore } = s;

  useEffect(() => {
    void fetchStore();
  }, [fetchStore]);

  const visible = filterEntries(s.entries, s.query);
  const official = s.repos.find((r) => r.official)?.url;

  const askUpdate = async (e: StoreEntry) => {
    const changes = await s.updateChanges(e.id);
    if (!changes) return;
    if (changes.length === 0) await s.update(e.id);
    else setApproval({ kind: 'update', entry: e, lines: describeChanges(changes), changes });
  };

  const confirm = async () => {
    if (!approval) return;
    const { kind, entry, changes } = approval;
    setApproval(null);
    if (kind === 'install') await s.install(entry.id, entry.repoUrl, entry.permissions);
    else await s.update(entry.id, changes);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-48">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          <input
            type="search"
            value={s.query}
            onChange={(e) => s.setQuery(e.target.value)}
            placeholder="Search plugins"
            aria-label="Search plugins"
            className="v-input tp-input !pl-10"
          />
        </div>
        <button type="button" className={btn} disabled={s.loading} onClick={() => void s.checkUpdates()}>
          <RefreshCw className={`h-3.5 w-3.5 ${s.loading ? 'animate-spin' : ''}`} strokeWidth={1.5} />
          Check for updates
        </button>
      </div>

      {s.restartRequired && (
        <div role="status" className="flex items-center justify-between gap-2 border-y border-line py-2 text-sm text-ink">
          <span>Restart Cueform to finish applying plugin changes.</span>
          <button type="button" aria-label="Dismiss" className="tp-icon" onClick={s.dismissRestart}>
            <X className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
        </div>
      )}
      {s.error && (
        <div role="alert" className="flex items-start justify-between gap-2 border-y border-line py-2 text-sm text-bad">
          <span className="min-w-0 break-words">{s.error}</span>
          <button type="button" aria-label="Dismiss error" className="tp-icon" onClick={s.clearError}>
            <X className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
        </div>
      )}

      {visible.length === 0 ? (
        <div className="border-t border-line py-8 text-sm text-ink-2">
          {s.loading ? 'Loading store...' : s.query ? 'No plugins match your search' : 'No plugins available'}
        </div>
      ) : (
        <div>
          {visible.map((e) => {
            const busy = s.busyId === e.id;
            const hasUpdate = !!e.updateAvailable;
            return (
              <div key={`${e.repoUrl}|${e.id}`} className="space-y-2 border-t border-line py-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-[19px] text-ink">{e.name}</h3>
                  <span className="text-xs tabular-nums text-ink-2">
                    v{e.installed ? e.installedVersion : e.version}
                  </span>
                  {hasUpdate && (
                    <span className="text-xs font-bold text-acc">
                      Update available: v{e.updateAvailable}
                    </span>
                  )}
                  {e.verified ? (
                    <span className="inline-flex items-center gap-1 text-xs text-ink-2">
                      <ShieldCheck className="h-3 w-3 text-acc" strokeWidth={1.5} /> Verified
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs text-warn">
                      <AlertTriangle className="h-3 w-3" strokeWidth={1.5} /> Unverified
                    </span>
                  )}
                </div>
                <p className="break-words text-xs text-ink-2">{e.description}</p>
                <p className="text-xs text-ink-3">by {e.author}</p>

                <div className="flex flex-wrap items-center gap-2">
                  {!e.installed ? (
                    <button
                      type="button"
                      className={btnGold}
                      disabled={busy}
                      onClick={() =>
                        setApproval({ kind: 'install', entry: e, lines: describePermissions(e.permissions) })
                      }
                    >
                      <Download className="h-3.5 w-3.5" strokeWidth={1.5} /> Install
                    </button>
                  ) : (
                    <>
                      {hasUpdate && (
                        <button type="button" className={btnGold} disabled={busy} onClick={() => void askUpdate(e)}>
                          {e.needsApproval ? 'Review & update' : 'Update'}
                        </button>
                      )}
                      {e.canRollback && (
                        <button type="button" className={btn} disabled={busy} onClick={() => void s.rollback(e.id)}>
                          <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} /> Roll back
                        </button>
                      )}
                      <button type="button" className={btn} disabled={busy} onClick={() => void s.uninstall(e.id)}>
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} /> Uninstall
                      </button>
                      <label className="ml-auto inline-flex min-h-11 items-center gap-2 text-sm text-ink-2">
                        <input
                          type="checkbox"
                          checked={e.autoUpdate}
                          onChange={(ev) => void s.setAutoUpdate(e.id, ev.target.checked)}
                          className="h-4 w-4 accent-acc"
                        />
                        Auto-update
                      </label>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <section className="space-y-3 border-t border-line pt-5">
        <h2 className="text-ink">Repositories</h2>
        <ul className="space-y-1.5">
          {s.repos.map((r) => (
            <li key={r.url} className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="min-w-0 break-all text-ink-2">
                {r.url}
                {r.url === official && ' (official)'}
                {!r.official && ' (unverified)'}
                {r.error && <span className="block text-bad">{r.error}</span>}
              </span>
              {!r.official && (
                <button type="button" className={btn} onClick={() => void s.removeRepo(r.url)}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(ev) => {
            ev.preventDefault();
            if (!repoUrl.trim()) return;
            void s.addRepo(repoUrl).then((ok) => ok && setRepoUrl(''));
          }}
        >
          <input
            type="url"
            value={repoUrl}
            onChange={(e) => setRepoUrl(e.target.value)}
            placeholder="https://example.com/index.json"
            aria-label="Repository URL"
            className="v-input tp-input !w-auto min-w-0 flex-1 basis-48"
          />
          <button type="submit" className={btn} disabled={!repoUrl.trim()}>
            Add repository
          </button>
        </form>
        <p className="text-xs text-ink-3">Plugins from third-party repositories are unverified.</p>
      </section>

      {approval && (
        <ApprovalDialog approval={approval} onCancel={() => setApproval(null)} onConfirm={() => void confirm()} />
      )}
    </div>
  );
}
