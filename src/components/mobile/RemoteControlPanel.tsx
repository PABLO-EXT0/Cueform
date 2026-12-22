import { Loader2, MonitorOff, WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import './signal.css';
import { useWakeLock } from './useWakeLock';
import { RemoteBottomNav, type RemoteTab } from './RemoteBottomNav';
import { RemoteMiniPlayer } from './RemoteMiniPlayer';
import { useRemoteControlStore } from '../../stores/useRemoteControlStore';
import { useRemoteVolumeKeys } from '../../hooks/useRemoteVolumeKeys';
import { RemoteLibrary } from './RemoteLibrary';
import { RemoteNowPlaying } from './RemoteNowPlaying';
import { RemoteQueue } from './RemoteQueue';

/** Full-screen remote mode: Now Playing and Queue of the paired desktop, with disconnected states. */
export function RemoteControlPanel() {
  const status = useRemoteControlStore((s) => s.status);
  const hostName = useRemoteControlStore((s) => s.serverName);
  const snapshot = useRemoteControlStore((s) => s.snapshot);
  const error = useRemoteControlStore((s) => s.error);
  const clearError = useRemoteControlStore((s) => s.clearError);
  const nudge = useRemoteControlStore((s) => s.nudge);
  const retry = useRemoteControlStore((s) => s.retry);
  const disconnect = useRemoteControlStore((s) => s.disconnect);
  const desktopOffline = useRemoteControlStore((s) => s.desktopOffline);
  const keepAwake = useRemoteControlStore((s) => s.keepAwake);
  const [tab, setTab] = useState<RemoteTab>('now');
  // The Library keeps its search state once opened; mount it lazily on first visit.
  const [libraryVisited, setLibraryVisited] = useState(false);
  useEffect(() => {
    if (tab === 'library') setLibraryVisited(true);
  }, [tab]);
  useWakeLock(keepAwake);

  // Remote is a foreground feature: retry immediately when the app comes back.
  useEffect(() => {
    const onVisible = () => {
      if (typeof document === 'undefined' || !document.hidden) {
        nudge();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
    };
  }, [nudge]);

  const live = status === 'connected';
  useRemoteVolumeKeys(true);
  const trying = status === 'connecting' || status === 'reconnecting';
  const offline = !live && (desktopOffline || status === 'closed' || status === 'idle');
  const name = hostName ?? 'your computer';

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {error && (
        <div className="flex items-center justify-between gap-2 bg-soft pl-4 pr-2 text-sm text-bad">
          <span className="min-w-0 truncate">{error}</span>
          <button type="button" onClick={clearError} className="min-h-11 shrink-0 px-2 font-semibold text-ink-2">
            Dismiss
          </button>
        </div>
      )}

      {!live && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 bg-soft py-1.5 pl-4 pr-2 text-xs text-ink-2"
        >
          <span className="flex min-w-0 items-center gap-2">
            {offline ? (
              <MonitorOff className="h-3.5 w-3.5 shrink-0 text-bad" strokeWidth={1.5} />
            ) : trying ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-warn" strokeWidth={1.5} />
            ) : (
              <WifiOff className="h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={1.5} />
            )}
            <span className="min-w-0">
              {offline
                ? `Desktop offline. Open Cueform on ${name} and make sure Remote Control is on.`
                : trying
                  ? `Reconnecting to ${name}. Controls resume when it is back.`
                  : 'Not connected. Check that the computer is on, Cueform is running and both are on the same Wi-Fi.'}
            </span>
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void retry()}
              className="min-h-11 rounded-md px-2.5 text-sm font-semibold text-ink active:bg-soft-2"
            >
              Retry
            </button>
            <button
              type="button"
              aria-label="Cancel remote connection"
              onClick={() => disconnect()}
              className="min-h-11 rounded-md px-2.5 text-sm font-semibold text-bad active:bg-soft-2"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {!live && !snapshot ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-5">
          <div className="mx-auto w-full max-w-sm space-y-4">
            {trying ? (
              <Loader2 className="h-9 w-9 animate-spin text-acc" strokeWidth={2} />
            ) : offline ? (
              <MonitorOff className="h-9 w-9 text-bad" strokeWidth={1.8} />
            ) : (
              <WifiOff className="h-9 w-9 text-warn" strokeWidth={1.8} />
            )}
            <div className="space-y-2">
              <h2 className="text-[34px] font-extrabold leading-none text-ink">
                {trying
                  ? `Connecting to ${name}...`
                  : offline
                    ? `${name} is offline`
                    : `Not connected to ${name}`}
              </h2>
              <p className="text-sm text-ink-2">
                {trying
                  ? 'Waiting for desktop Cueform to respond on your local network.'
                  : offline
                    ? `Open Cueform on ${name} and turn on Remote Control.`
                    : 'Check that both devices are on the same Wi-Fi and try again.'}
              </p>
            </div>
            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={() => disconnect()}
                className="v-btn v-btn-primary min-h-12 w-full !text-sm"
              >
                Cancel &amp; return to phone
              </button>
              <button type="button" onClick={() => void retry()} className="v-btn min-h-11 w-full !text-sm">
                Retry
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div
          className={`min-h-0 flex-1 transition-opacity ${
            tab === 'now' ? 'overflow-hidden' : 'overflow-y-auto overscroll-contain'
          } ${live ? '' : 'pointer-events-none opacity-50'}`}
        >
          {tab === 'now' && <RemoteNowPlaying />}
          {tab === 'queue' && <RemoteQueue />}
          {(tab === 'library' || libraryVisited) && (
            <div hidden={tab !== 'library'}>
              <RemoteLibrary />
            </div>
          )}
        </div>
      )}

      {tab !== 'now' && <RemoteMiniPlayer onOpen={() => setTab('now')} />}
      <RemoteBottomNav tab={tab} onSelect={setTab} />
    </div>
  );
}
