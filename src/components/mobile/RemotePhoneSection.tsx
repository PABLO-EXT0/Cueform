import { Loader2, Monitor, QrCode, Trash2 } from "lucide-react";
import { useCallback, useState } from "react";
import {
  parseManualEntry,
  parsePairingPayload,
  RemoteError,
} from "../../services/remoteClient";
import { useRemoteControlStore } from "../../stores/useRemoteControlStore";
import { RemoteQrScanner } from "./RemoteQrScanner";
import { wakeLockSupported } from "./useWakeLock";

const INPUT =
  "w-full rounded-[8px] border border-ink/[0.08] bg-canvas px-3 py-2.5 text-sm text-ink placeholder:text-ink-3 focus:border-acc/[0.5] focus:outline-none";

/** Settings section (Android): pair with a desktop by QR or manual entry, manage paired desktops. */
export function RemotePhoneSection() {
  const hosts = useRemoteControlStore((s) => s.hosts);
  const activeHostId = useRemoteControlStore((s) => s.activeHostId);
  const status = useRemoteControlStore((s) => s.status);
  const pairing = useRemoteControlStore((s) => s.pairing);
  const error = useRemoteControlStore((s) => s.error);
  const pair = useRemoteControlStore((s) => s.pair);
  const cancelPairing = useRemoteControlStore((s) => s.cancelPairing);
  const connect = useRemoteControlStore((s) => s.connect);
  const setMode = useRemoteControlStore((s) => s.setMode);
  const forgetHost = useRemoteControlStore((s) => s.forgetHost);
  const keepAwake = useRemoteControlStore((s) => s.keepAwake);
  const setKeepAwake = useRemoteControlStore((s) => s.setKeepAwake);

  const [scanning, setScanning] = useState(false);
  const [host, setHost] = useState("");
  const [port, setPort] = useState("47821");
  const [code, setCode] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const submitManual = async () => {
    setLocalError(null);
    try {
      await pair(parseManualEntry(host, port, code));
    } catch (err) {
      setLocalError(
        err instanceof RemoteError ? err.message : "Invalid details.",
      );
    }
  };

  const onScan = useCallback(
    (text: string) => {
      setScanning(false);
      setLocalError(null);
      try {
        void pair(parsePairingPayload(text)).catch((err: unknown) => {
          console.error("Pairing failed", err);
          setLocalError(err instanceof Error ? err.message : "Pairing failed.");
        });
      } catch (err) {
        setLocalError(
          err instanceof RemoteError ? err.message : "Invalid QR code.",
        );
      }
    },
    [pair],
  );

  return (
    <section className="space-y-4 rounded-md border border-ink/[0.08] bg-soft p-4">
      <div className="flex items-center gap-2">
        <Monitor className="h-4 w-4 text-acc" strokeWidth={1.5} />
        <h2 className="text-sm font-semibold text-ink">
          Control a computer
        </h2>
      </div>
      <p className="text-xs text-ink-2">
        On your computer open Settings, Remote Control, then Pair new phone.
        Both devices must be on the same Wi-Fi.
      </p>

      {hosts.length > 0 && (
        <ul className="space-y-2">
          {hosts.map((h) => {
            const active = h.id === activeHostId;
            return (
              <li
                key={h.id}
                className="flex items-center justify-between gap-2 rounded-[8px] bg-canvas px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm text-ink">{h.name}</p>
                  <p className="truncate text-xs text-ink-3">
                    {active
                      ? status === "unauthorized"
                        ? "Re-pair needed: scan a new code below"
                        : status
                      : `${h.lastAddress ?? h.addresses[0]}:${h.port}`}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      void connect(h.id).then(() => setMode("remote"));
                    }}
                    className="rounded-[8px] bg-ink px-3 py-1.5 text-xs font-semibold text-on-acc active:bg-ink"
                  >
                    Control
                  </button>
                  <button
                    type="button"
                    aria-label={`Forget ${h.name}`}
                    onClick={() => void forgetHost(h.id)}
                    className="-m-1.5 flex h-11 w-11 items-center justify-center rounded-[8px] text-ink-2 active:bg-soft-2"
                  >
                    <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="space-y-3">
        {scanning ? (
          <RemoteQrScanner
            onScan={onScan}
            onCancel={() => setScanning(false)}
          />
        ) : (
          <button
            type="button"
            onClick={() => setScanning(true)}
            className="flex w-full items-center justify-center gap-2 rounded-[8px] border border-ink/[0.08] bg-soft px-3 py-2.5 text-sm font-medium text-ink active:bg-soft-2"
          >
            <QrCode className="h-4 w-4" strokeWidth={1.5} />
            Scan QR code
          </button>
        )}
        <div className="space-y-2">
          <p className="text-xs font-medium text-ink-2">
            Or enter manually
          </p>
          <div className="flex gap-2">
            <input
              className={INPUT}
              inputMode="decimal"
              placeholder="192.168.1.20"
              aria-label="Computer address"
              value={host}
              onChange={(e) => setHost(e.target.value)}
            />
            <input
              className={`${INPUT} max-w-[96px]`}
              inputMode="numeric"
              placeholder="47821"
              aria-label="Port"
              value={port}
              onChange={(e) => setPort(e.target.value)}
            />
          </div>
          <input
            className={`${INPUT}`}
            placeholder="Pairing code"
            aria-label="Pairing code"
            autoCapitalize="characters"
            autoComplete="off"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={pairing || !host || !code}
              onClick={() => void submitManual()}
              className="flex flex-1 items-center justify-center gap-2 rounded-[8px] bg-ink px-3 py-2.5 text-sm font-semibold text-on-acc active:bg-ink disabled:opacity-50"
            >
              {pairing && (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
              )}
              Pair
            </button>
            {pairing && (
              <button
                type="button"
                onClick={() => {
                  cancelPairing();
                  setLocalError(null);
                }}
                className="rounded-[8px] border border-ink/[0.08] bg-soft px-4 py-2.5 text-sm font-medium text-ink active:bg-soft-2"
              >
                Cancel
              </button>
            )}
          </div>
        </div>
      </div>

      <label className="flex min-h-11 items-center justify-between gap-3 rounded-[8px] bg-canvas px-3 py-2">
        <span className="min-w-0">
          <span className="block text-sm text-ink">Keep screen on while remote is open</span>
          <span className="block text-xs text-ink-3">
            {wakeLockSupported()
              ? "Stops the screen from timing out in Remote mode. Uses more battery."
              : "Not supported by this device's browser engine; the screen will time out as usual."}
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-label="Keep screen on while remote is open"
          checked={keepAwake}
          onChange={(e) => setKeepAwake(e.target.checked)}
          className="h-5 w-5 shrink-0 accent-acc"
        />
      </label>

      {(localError || error) && (
        <p className="text-xs text-bad">{localError ?? error}</p>
      )}
    </section>
  );
}
