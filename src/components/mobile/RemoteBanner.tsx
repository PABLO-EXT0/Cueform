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
        className="flex flex-wrap items-center justify-between gap-2 bg-soft py-1 pl-4 pr-2 text-xs text-ink"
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
          className="v-btn v-btn-primary min-h-11 !text-sm"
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
      className="flex flex-nowrap items-center justify-between gap-2 bg-soft py-1 pl-4 pr-2 text-xs text-ink"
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
            className="min-h-11 rounded-md px-2 text-sm font-semibold text-ink active:bg-soft-2"
          >
            Retry
          </button>
        )}
        {trying && (
          <button
            type="button"
            aria-label="Cancel remote connection"
            onClick={() => disconnect()}
            className="min-h-11 rounded-md px-2 text-sm font-semibold text-bad active:bg-soft-2"
          >
            Cancel
          </button>
        )}
        <span
          role="group"
          aria-label="Playback target"
          className="seg min-w-0 bg-canvas"
        >
          <button
            type="button"
            aria-pressed={mode === 'phone'}
            onClick={() => setMode('phone')}
            className="flex !min-h-11 min-w-0 items-center gap-1"
          >
            <Smartphone className="hidden h-4 w-4 min-[400px]:block" strokeWidth={1.8} />
            <span className="truncate">This phone</span>
          </button>
          <button
            type="button"
            aria-pressed={mode === 'remote'}
            onClick={() => setMode('remote')}
            className="flex !min-h-11 min-w-0 items-center gap-1"
          >
            <Monitor className="hidden h-4 w-4 min-[400px]:block" strokeWidth={1.8} />
            <span className="max-w-[8.5rem] truncate">Control {pc}</span>
          </button>
        </span>
      </span>
    </div>
  );
}
