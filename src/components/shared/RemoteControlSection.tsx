import { Loader2, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isTauriRuntime } from '../../services/tauri';
import { useRemoteStore } from '../../stores/useRemoteStore';
import { useToastStore } from '../../stores/useToastStore';
import { PairPhoneModal } from './PairPhoneModal';
import './tapePages.css';

function formatSeen(unixSecs: number | null): string {
  if (!unixSecs) {
    return 'Never connected';
  }
  return `Last seen ${new Date(unixSecs * 1000).toLocaleString()}`;
}

/** Settings > Remote Control (desktop only): enable toggle, status, pairing and paired devices. */
export function RemoteControlSection() {
  const status = useRemoteStore((s) => s.status);
  const devices = useRemoteStore((s) => s.devices);
  const loading = useRemoteStore((s) => s.loading);
  const error = useRemoteStore((s) => s.error);
  const refresh = useRemoteStore((s) => s.refresh);
  const setEnabled = useRemoteStore((s) => s.setEnabled);
  const revokeDevice = useRemoteStore((s) => s.revokeDevice);
  const showToast = useToastStore((s) => s.showToast);
  const [pairOpen, setPairOpen] = useState(false);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  if (!isTauriRuntime()) {
    return null;
  }

  const enabled = status?.enabled ?? false;
  const running = status?.running ?? false;

  return (
    <section className="space-y-2">
      <h2 className="text-[22px] font-extrabold text-ink">Remote Control</h2>

      <div className="divide-y divide-line border-y border-line">
        <div className="flex items-center justify-between gap-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-ink">Control from a phone on this network</p>
            <p className="text-xs text-ink-2">
              Lets paired phones on your Wi-Fi play, skip, seek and edit the queue. Traffic is not
              encrypted; only enable on networks you trust. A phone unused for 180 days has to pair
              again.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="Enable remote control"
            disabled={loading}
            onClick={() => void setEnabled(!enabled)}
            className="tp-switch"
          >
            <span />
          </button>
        </div>

        {enabled && (
          <div className="space-y-3 py-3">
            <div className="flex items-center gap-2 text-xs">
              <span
                className={`h-2 w-2 rounded-full ${running ? 'bg-ok' : 'bg-warn'}`}
              />
              <span className="text-ink">
                {loading ? 'Starting...' : running ? 'Running' : 'Not running'}
              </span>
              {running && status?.port != null && (
                <span className="font-mono text-ink-2">port {status.port}</span>
              )}
            </div>

            {running && status && status.addresses.length > 0 && (
              <ul className="space-y-1">
                {status.addresses.map((ip) => (
                  <li key={ip} className="font-mono text-xs text-ink-2">
                    {ip}:{status.port}
                  </li>
                ))}
              </ul>
            )}
            {running && status && status.addresses.length === 0 && (
              <p className="text-xs text-warn">
                No LAN address found. Connect to a network to pair a phone.
              </p>
            )}

            <button
              type="button"
              disabled={!running}
              onClick={() => setPairOpen(true)}
              className="v-btn v-btn-primary min-h-11 !text-sm md:min-h-9"
            >
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Pair new phone
            </button>
          </div>
        )}

        {enabled && (
          <div className="space-y-2 pt-3">
            <p className="text-sm font-semibold text-ink">Paired devices</p>
            {devices.length === 0 ? (
              <p className="text-xs text-ink-3">No phones paired yet.</p>
            ) : (
              <ul className="divide-y divide-line">
                {devices.map((d) => (
                  <li
                    key={d.id}
                    className="flex min-h-14 items-center justify-between gap-3 py-1.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm text-ink">{d.name}</p>
                      <p className="text-xs text-ink-2">{formatSeen(d.lastSeen)}</p>
                    </div>
                    <button
                      type="button"
                      aria-label={`Revoke ${d.name}`}
                      onClick={() =>
                        void revokeDevice(d.id).then(() => showToast(`Revoked ${d.name}`))
                      }
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-2 transition-colors hover:bg-soft hover:text-bad md:h-9 md:w-9"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {error && <p className="text-xs text-bad">{error}</p>}

      <PairPhoneModal open={pairOpen} onClose={() => setPairOpen(false)} />
    </section>
  );
}
