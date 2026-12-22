import {
  Check,
  Copy,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  clearPlaybackLogs,
  getPlaybackLogs,
  isTauriRuntime,
} from '../../services/tauri';
import { useToastStore } from '../../stores/useToastStore';
import { toErrorMessage } from '../../stores/utils';
import type { PlaybackLogEntry } from '../../types';

interface PlaybackLogsModalProps {
  open: boolean;
  onClose: () => void;
}

function formatLogTimestamp(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return '--:--:--';
  }
  const ms = timestamp < 1_000_000_000_000 ? timestamp * 1000 : timestamp;
  const date = new Date(ms);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${month}-${day} ${hh}:${mm}:${ss}`;
}

function levelClass(level: string): string {
  const normalized = level.trim().toLowerCase();
  if (normalized === 'error') return 'text-bad';
  if (normalized === 'warn' || normalized === 'warning') return 'text-warn';
  if (normalized === 'info') return 'text-acc';
  return 'text-ink-2';
}

/** Diagnostic modal displaying structured audio & resolver playback logs with Copy, Refresh, and Clear controls. */
export function PlaybackLogsModal({ open, onClose }: PlaybackLogsModalProps) {
  const inTauri = isTauriRuntime();
  const showToast = useToastStore((s) => s.showToast);

  const [logs, setLogs] = useState<PlaybackLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    if (!inTauri) {
      setLogs([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const entries = await getPlaybackLogs(200);
      setLogs(entries);
    } catch (err) {
      setError(toErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [inTauri]);

  useEffect(() => {
    if (!open) {
      return;
    }
    void loadLogs();
  }, [open, loadLogs]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    const handleBack = (event: Event) => {
      if (event.defaultPrevented) {
        return;
      }
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('cueform:back', handleBack);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('cueform:back', handleBack);
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const handleCopy = async () => {
    const text = logs
      .map(
        (entry) =>
          `[${formatLogTimestamp(entry.timestamp)}] [${entry.level.toUpperCase()}] [${entry.category}] ${entry.message}`,
      )
      .join('\n');
    if (!text) {
      return;
    }
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        showToast('Playback logs copied');
        setTimeout(() => setCopied(false), 1800);
      }
    } catch {
      showToast('Clipboard copy failed');
    }
  };

  const handleClear = async () => {
    if (!inTauri || clearing) {
      return;
    }
    setClearing(true);
    setError(null);
    try {
      await clearPlaybackLogs();
      setLogs([]);
      showToast('Playback logs cleared');
    } catch (err) {
      setError(toErrorMessage(err));
    } finally {
      setClearing(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Playback logs"
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="pb-safe flex max-h-[85vh] w-full flex-col overflow-hidden rounded-t-[var(--r-sheet)] border border-line bg-canvas sm:max-w-2xl sm:rounded-[var(--r-card)]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 pt-3 sm:px-5">
          <div className="min-w-0">
            <h2 className="truncate text-2xl">Playback logs</h2>
            <p className="text-sm tabular-nums text-ink-2">
              {logs.length} {logs.length === 1 ? 'entry' : 'entries'}
            </p>
          </div>

          <button
            type="button"
            aria-label="Close playback logs"
            onClick={onClose}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-soft hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        {/* Action bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!inTauri || loading}
              onClick={() => void loadLogs()}
              className="v-btn min-h-11! text-sm! md:min-h-9!"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                strokeWidth={1.5}
              />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              disabled={logs.length === 0}
              onClick={() => void handleCopy()}
              className="v-btn min-h-11! text-sm! md:min-h-9!"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-ok" strokeWidth={1.5} />
              ) : (
                <Copy className="h-3.5 w-3.5 text-acc" strokeWidth={1.5} />
              )}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
          </div>

          <button
            type="button"
            disabled={!inTauri || clearing || logs.length === 0}
            onClick={() => void handleClear()}
            className="v-btn min-h-11! text-sm! text-bad! md:min-h-9!"
          >
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
            <span>Clear</span>
          </button>
        </div>

        {/* Log entries */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {error && (
            <div className="mb-3 text-sm text-bad">
              {error}
            </div>
          )}

          {!inTauri ? (
            <div className="py-10 text-center text-sm text-ink-2">
              Playback logs are available in the native desktop and Android builds
            </div>
          ) : loading && logs.length === 0 ? (
            <p className="py-10 text-center text-xs text-ink-2">
              Loading playback logs
            </p>
          ) : logs.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm font-medium text-ink">
                No playback logs recorded
              </p>
              <p className="mt-1 text-xs text-ink-3">
                Stream resolution, audio backend, and fallback events appear here
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {logs.map((entry, idx) => (
                <li
                  key={entry.id ?? `${entry.timestamp}-${idx}`}
                  className="py-2.5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs tabular-nums text-ink-3">
                      {formatLogTimestamp(entry.timestamp)}
                    </span>
                    <span
                      className={`text-xs font-semibold ${levelClass(entry.level)}`}
                    >
                      {entry.level}
                    </span>
                    <span className="font-mono text-xs text-ink-2">
                      {entry.category}
                    </span>
                  </div>
                  <p className="mt-1.5 break-words font-mono text-xs leading-relaxed text-ink">
                    {entry.message}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
