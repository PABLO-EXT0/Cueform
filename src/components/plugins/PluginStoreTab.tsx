import { AlertTriangle, Download, RefreshCw, RotateCcw, Search, ShieldCheck, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  describePermissions,
  filterEntries,
  usePluginMarketStore,
} from '../../stores/usePluginMarketStore';
import type { StoreEntry } from '../../types';

const btn =
  'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-[8px] border border-ink/[0.1] bg-soft px-3 text-xs font-medium text-ink transition-colors hover:bg-soft-2 disabled:cursor-not-allowed disabled:opacity-40';
const btnGold =
  'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-[8px] border border-acc/[0.36] bg-acc/[0.12] px-3 text-xs font-medium text-acc transition-colors hover:bg-acc/[0.2] disabled:cursor-not-allowed disabled:opacity-40';

interface Approval {
  kind: 'install' | 'update';
  entry: StoreEntry;
  lines: string[];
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
      <div className="max-h-[90vh] w-full max-w-md space-y-3 overflow-y-auto rounded-t-[12px] border border-ink/[0.12] bg-soft p-4 sm:rounded-[var(--r-card)]">
        <h3 className="text-sm font-semibold text-ink">
          {kind === 'install'
            ? `Install ${entry.name} v${entry.version}?`
            : `${entry.name} requests new permissions`}
        </h3>
        {!entry.verified && (
          <p className="flex items-start gap-2 rounded-[var(--r-row)] border border-acc/[0.36] bg-acc/[0.1] p-2 text-xs text-acc">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
            Unverified: this plugin comes from a third-party repository. Only install it if you trust the source.
          </p>
        )}
        <p className="text-xs text-ink-2">
          {kind === 'install' ? 'This plugin will be allowed to:' : 'The update additionally needs to:'}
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

  const askUpdate = (e: StoreEntry) => {
    const info = s.updates.find((u) => u.id === e.id);
    if (e.needsApproval || info?.status === 'needs_approval') {
      setApproval({ kind: 'update', entry: e, lines: info?.addedPermissions ?? [] });
    } else {
      void s.update(e.id);
    }
  };

  const confirm = async () => {
    if (!approval) return;
    const { kind, entry } = approval;
    setApproval(null);
    if (kind === 'install') await s.install(entry.id, entry.repoUrl, entry.permissions);
    else await s.update(entry.id, true);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-48">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" strokeWidth={1.5} />
          <input
            type="search"
            value={s.query}
            onChange={(e) => s.setQuery(e.target.value)}
            placeholder="Search plugins"
            aria-label="Search plugins"
            className="h-9 w-full rounded-md border border-ink/[0.08] bg-canvas pl-8 pr-3 text-xs text-ink placeholder:text-ink-3 focus:outline-none"
          />
        </div>
        <button type="button" className={btn} disabled={s.loading} onClick={() => void s.checkUpdates()}>
          <RefreshCw className={`h-3.5 w-3.5 ${s.loading ? 'animate-spin' : ''}`} strokeWidth={1.5} />
          Check for updates
        </button>
      </div>

      {s.restartRequired && (
        <div role="status" className="flex items-center justify-between gap-2 rounded-[var(--r-row)] border border-acc/[0.36] bg-acc/[0.1] p-3 text-xs text-acc">
          <span>Restart Cueform to finish applying plugin changes.</span>
          <button type="button" aria-label="Dismiss" onClick={s.dismissRestart}>
            <X className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
        </div>
      )}
      {s.error && (
        <div role="alert" className="flex items-start justify-between gap-2 rounded-[var(--r-row)] border border-bad/[0.4] bg-bad/[0.1] p-3 text-xs text-bad">
          <span className="min-w-0 break-words">{s.error}</span>
          <button type="button" aria-label="Dismiss error" onClick={s.clearError}>
            <X className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
        </div>
      )}

      {visible.length === 0 ? (
        <div className="rounded-[var(--r-row)] border border-dashed border-ink/[0.12] bg-canvas p-8 text-center text-xs text-ink-3">
          {s.loading ? 'Loading store...' : s.query ? 'No plugins match your search' : 'No plugins available'}
        </div>
      ) : (
        <div className="grid gap-3">
          {visible.map((e) => {
            const busy = s.busyId === e.id;
            const hasUpdate = !!e.updateAvailable;
            return (
              <div key={`${e.repoUrl}|${e.id}`} className="space-y-3 rounded-[var(--r-row)] border border-ink/[0.08] bg-canvas p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-ink">{e.name}</h3>
                  <span className="rounded-[4px] border border-ink/[0.08] bg-soft px-2 py-0.5 text-[12px] tabular-nums text-ink-2">
                    v{e.installed ? e.installedVersion : e.version}
                  </span>
                  {hasUpdate && (
                    <span className="rounded-[4px] border border-acc/[0.36] bg-acc/[0.14] px-2 py-0.5 text-[12px] font-medium text-acc">
                      Update available: v{e.updateAvailable}
                    </span>
                  )}
                  {e.verified ? (
                    <span className="inline-flex items-center gap-1 text-[12px] text-ink-2">
                      <ShieldCheck className="h-3 w-3 text-acc" strokeWidth={1.5} /> Verified
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-[4px] border border-acc/[0.36] px-2 py-0.5 text-[12px] text-acc">
                      <AlertTriangle className="h-3 w-3" strokeWidth={1.5} /> Unverified
                    </span>
                  )}
                </div>
                <p className="break-words text-xs text-ink-2">{e.description}</p>
                <p className="text-[12px] text-ink-3">by {e.author}</p>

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
                        <button type="button" className={btnGold} disabled={busy} onClick={() => askUpdate(e)}>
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
                      <label className="ml-auto inline-flex min-h-9 items-center gap-2 text-xs text-ink-2">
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

      <section className="space-y-2 rounded-[var(--r-row)] border border-ink/[0.08] bg-canvas p-4">
        <h3 className="text-sm font-semibold text-ink">Repositories</h3>
        <ul className="space-y-1.5">
          {s.repos.map((r) => (
            <li key={r.url} className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="min-w-0 break-all text-ink-2">
                {r.url}
                {r.url === official && ' (official)'}
                {!r.official && ' · unverified'}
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
            className="h-9 min-w-0 flex-1 basis-48 rounded-md border border-ink/[0.08] bg-soft px-3 text-xs text-ink placeholder:text-ink-3 focus:outline-none"
          />
          <button type="submit" className={btn} disabled={!repoUrl.trim()}>
            Add repository
          </button>
        </form>
        <p className="text-[12px] text-ink-3">Plugins from third-party repositories are unverified.</p>
      </section>

      {approval && (
        <ApprovalDialog approval={approval} onCancel={() => setApproval(null)} onConfirm={() => void confirm()} />
      )}
    </div>
  );
}
