import { Loader2, Monitor, Smartphone, WifiOff } from 'lucide-react';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { useRemoteControlStore } from '../../stores/useRemoteControlStore';

/** Shows the paired desktop connection state and switches between phone playback and remote control. */
export function RemoteBanner() {
  const activeHostId = useRemoteControlStore((s) => s.activeHostId);
  const hosts = useRemoteControlStore((s) => s.hosts);
  const mode = useRemoteControlStore((s) => s.mode);
  const status = useRemoteControlStore((s) => s.status);
  const serverName = useRemoteControlStore((s) => s.serverName);
  const setMode = useRemoteControlStore((s) => s.setMode);
  const retry = useRemoteControlStore((s) => s.retry);
  const disconnect = useRemoteControlStore((s) => s.disconnect);
  const desktopOffline = useRemoteControlStore((s) => s.desktopOffline);
  const setActiveTab = useNavigationStore((s) => s.setActiveTab);

  const host = hosts.find((h) => h.id === activeHostId);
  if (!host) {
    return null;
  }
  const pc = serverName ?? host.name;
  const connected = status === 'connected';
  const trying = status === 'connecting' || status === 'reconnecting';
  if (status === 'unauthorized') {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-bad/[0.4] bg-soft px-4 py-1 text-xs text-ink"
      >
        <span className="flex min-w-0 items-center gap-2">
          <WifiOff className="h-3.5 w-3.5 shrink-0 text-bad" strokeWidth={1.5} />
          <span>Re-pair needed: {pc} no longer accepts this phone.</span>
        </span>
        <button
          type="button"
          onClick={() => {
            setMode('phone');
            setActiveTab('settings');
          }}
          className="rounded-[6px] bg-ink px-2 py-1 text-[12px] font-semibold text-on-acc active:bg-ink"
        >
          Re-pair
        </button>
      </div>
    );
  }
  if (mode === 'phone' && !connected) {
    return null;
  }

  return (
    <div
      role="status"
      className="flex flex-nowrap items-center justify-between gap-2 border-b border-acc/[0.3] bg-soft px-4 py-1 text-xs text-ink"
    >
      <span className="flex min-w-0 items-center gap-2">
        {connected ? (
          <Monitor className="h-3.5 w-3.5 shrink-0 text-acc" strokeWidth={1.5} />
        ) : trying ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-warn" strokeWidth={1.5} />
        ) : (
          <WifiOff className="h-3.5 w-3.5 shrink-0 text-bad" strokeWidth={1.5} />
        )}
        <span className={connected ? 'sr-only truncate min-[400px]:not-sr-only' : 'truncate'}>
          {connected
            ? `Connected to ${pc}`
            : trying
              ? `Reconnecting to ${pc}...`
              : desktopOffline
                ? `${pc} is offline`
                : `Disconnected from ${pc}`}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        {!connected && !trying && (
          <button
            type="button"
            onClick={() => void retry()}
            className="rounded-[6px] border border-ink/[0.08] px-2 py-0.5 text-[12px] text-ink-2 active:bg-soft"
          >
            Retry
          </button>
        )}
        {trying && (
          <button
            type="button"
            aria-label="Cancel remote connection"
            onClick={() => disconnect()}
            className="rounded-md border border-bad/[0.4] bg-bad/[0.14] px-2 py-0.5 text-[12px] font-semibold text-ink active:bg-bad/[0.25]"
          >
            Cancel
          </button>
        )}
        <span
          role="group"
          aria-label="Playback target"
          className="flex min-w-0 overflow-hidden rounded-[6px] border border-ink/[0.08]"
        >
          <button
            type="button"
            aria-pressed={mode === 'phone'}
            onClick={() => setMode('phone')}
            className={`flex min-w-0 items-center gap-1 px-2 py-0.5 text-[12px] ${
              mode === 'phone' ? 'bg-soft text-acc' : 'text-ink-2'
            }`}
          >
            <Smartphone className="h-3 w-3" strokeWidth={1.5} />
            <span className="truncate">This phone</span>
          </button>
          <button
            type="button"
            aria-pressed={mode === 'remote'}
            onClick={() => setMode('remote')}
            className={`flex min-w-0 items-center gap-1 px-2 py-0.5 text-[12px] ${
              mode === 'remote' ? 'bg-soft text-acc' : 'text-ink-2'
            }`}
          >
            <Monitor className="h-3 w-3" strokeWidth={1.5} />
            <span className="max-w-[8.5rem] truncate">Control {pc}</span>
          </button>
        </span>
      </span>
    </div>
  );
}
