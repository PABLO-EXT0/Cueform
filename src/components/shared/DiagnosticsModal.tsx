import {
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  RefreshCw,
  RotateCcw,
  Stethoscope,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  isTauriRuntime,
  resetAudioOutput,
  runDiagnostics,
} from '../../services/tauri';
import { useToastStore } from '../../stores/useToastStore';
import { toErrorMessage } from '../../stores/utils';
import type { DiagnosticCheck, DiagnosticsReport } from '../../types';

interface DiagnosticsModalProps {
  open: boolean;
  onClose: () => void;
}

function CheckSection({ title, rows }: { title: string; rows: DiagnosticCheck[] }) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-xs font-semibold text-ink-2">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-xs text-ink-3">No results</p>
      ) : (
        <ul className="space-y-1.5">
          {rows.map((row, idx) => (
            <li
              key={`${row.name}-${idx}`}
              className="flex items-start gap-2 rounded-[var(--r-row)] border border-ink/[0.08] bg-soft px-3 py-2"
            >
              {row.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ok" strokeWidth={1.5} />
              ) : (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-bad" strokeWidth={1.5} />
              )}
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-xs font-medium text-ink">
                  <span>{row.name}</span>
                  {row.timedOut && (
                    <span className="rounded bg-bad/[0.15] px-1.5 py-0.5 text-[12px] font-semibold text-bad">
                      timed out
                    </span>
                  )}
                  {row.elapsedMs != null && (
                    <span className="font-mono text-[12px] tabular-nums text-ink-3">
                      {row.elapsedMs} ms
                    </span>
                  )}
                </p>
                {row.detail && (
                  <p className="mt-0.5 break-words font-mono text-[12px] text-ink-2">
                    {row.detail}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Runs and displays playback health checks, with a redacted Copy report and an audio-engine reset. */
export function DiagnosticsModal({ open, onClose }: DiagnosticsModalProps) {
  const inTauri = isTauriRuntime();
  const showToast = useToastStore((s) => s.showToast);
  const [report, setReport] = useState<DiagnosticsReport | null>(null);
  const [running, setRunning] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async () => {
    if (!inTauri) {
      return;
    }
    setRunning(true);
    setError(null);
    try {
      setReport(await runDiagnostics());
    } catch (err) {
      setError(toErrorMessage(err));
    } finally {
      setRunning(false);
    }
  }, [inTauri]);

  useEffect(() => {
    if (open) {
      void run();
    }
  }, [open, run]);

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
    if (!report?.reportText) {
      return;
    }
    try {
      await navigator.clipboard.writeText(report.reportText);
      setCopied(true);
      showToast('Diagnostics report copied');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      showToast('Clipboard copy failed');
    }
  };

  const handleReset = async () => {
    if (resetting) {
      return;
    }
    setResetting(true);
    setError(null);
    try {
      await resetAudioOutput();
      showToast('Audio output restarted');
      await run();
    } catch (err) {
      setError(toErrorMessage(err));
    } finally {
      setResetting(false);
    }
  };

  const buttonClass =
    'inline-flex h-8 items-center gap-1.5 rounded-md border border-ink/[0.08] bg-canvas px-3 text-xs font-medium text-ink transition-colors hover:bg-soft disabled:opacity-40';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Diagnostics"
      className="fixed inset-0 z-[60] flex items-end justify-center bg-canvas/80 p-0 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="pb-safe flex max-h-[85vh] w-full flex-col overflow-hidden rounded-t-[16px] border border-ink/[0.1] bg-canvas sm:max-w-2xl sm:rounded-[var(--r-card)]"
      >
        <div className="flex items-center justify-between gap-3 border-b border-ink/[0.08] px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-ink/[0.08] bg-soft text-acc">
              <Stethoscope className="h-4 w-4" strokeWidth={1.5} />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-base font-semibold text-ink">Diagnostics</h2>
              <p className="text-xs text-ink-2">
                {report ? `v${report.appVersion} on ${report.os}` : 'Playback health checks'}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close diagnostics"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-ink-2 transition-colors hover:bg-soft hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-ink/[0.08] bg-soft px-4 py-2.5 sm:px-5">
          <button type="button" disabled={!inTauri || running} onClick={() => void run()} className={buttonClass}>
            <RefreshCw className={`h-3.5 w-3.5 ${running ? 'animate-spin' : ''}`} strokeWidth={1.5} />
            <span>{running ? 'Running' : 'Run again'}</span>
          </button>
          <button type="button" disabled={!report} onClick={() => void handleCopy()} className={buttonClass}>
            {copied ? (
              <Check className="h-3.5 w-3.5 text-ok" strokeWidth={1.5} />
            ) : (
              <Copy className="h-3.5 w-3.5 text-acc" strokeWidth={1.5} />
            )}
            <span>{copied ? 'Copied' : 'Copy report'}</span>
          </button>
          <button
            type="button"
            disabled={!inTauri || resetting}
            onClick={() => void handleReset()}
            className={buttonClass}
          >
            <RotateCcw className={`h-3.5 w-3.5 text-acc ${resetting ? 'animate-spin' : ''}`} strokeWidth={1.5} />
            <span>Restart audio engine</span>
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {error && (
            <div className="rounded-[var(--r-row)] border border-bad/[0.35] bg-bad/[0.1] px-3.5 py-2.5 text-xs text-bad">
              {error}
            </div>
          )}
          {!inTauri ? (
            <div className="rounded-[var(--r-row)] border border-dashed border-ink/[0.1] bg-soft px-4 py-10 text-center text-xs text-ink-2">
              Diagnostics are available in the native desktop and Android builds
            </div>
          ) : !report ? (
            <p className="flex items-center justify-center gap-2 py-10 text-xs text-ink-2">
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
              Running checks (resolvers can take up to 40 seconds)
            </p>
          ) : (
            <>
              <CheckSection title="Tools" rows={report.tools} />
              <CheckSection title="Stream resolvers (test video)" rows={report.resolvers} />
              <CheckSection title="Audio output" rows={report.audio} />
              <section className="space-y-1.5">
                <h3 className="text-xs font-semibold text-ink-2">
                  Recent errors
                </h3>
                {report.recentErrors.length === 0 ? (
                  <p className="text-xs text-ink-3">No errors recorded this session</p>
                ) : (
                  <ul className="space-y-1.5">
                    {report.recentErrors.map((line, idx) => (
                      <li
                        key={`${idx}-${line}`}
                        className="break-words rounded-[var(--r-row)] border border-bad/[0.25] bg-soft px-3 py-2 font-mono text-[12px] text-ink"
                      >
                        {line}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <p className="text-[12px] text-ink-3">
                Copied reports have cookies, tokens, URL query strings and account names removed.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
