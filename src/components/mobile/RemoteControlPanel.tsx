import { Loader2, MonitorOff, WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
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
        <div className="flex items-center justify-between gap-2 bg-[#131210] px-4 py-1 text-xs text-[#D96B6B]">
          <span className="min-w-0 truncate">{error}</span>
          <button type="button" onClick={clearError} className="shrink-0 text-[#A09A8E]">
            Dismiss
          </button>
        </div>
      )}

      {!live && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 bg-[#131210] px-4 py-1.5 text-xs text-[#A09A8E]"
        >
          <span className="flex min-w-0 items-center gap-2">
            {offline ? (
              <MonitorOff className="h-3.5 w-3.5 shrink-0 text-[#D96B6B]" strokeWidth={1.5} />
            ) : trying ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#D4A359]" strokeWidth={1.5} />
            ) : (
              <WifiOff className="h-3.5 w-3.5 shrink-0 text-[#D4A359]" strokeWidth={1.5} />
            )}
            <span className="min-w-0 truncate">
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
              className="rounded-full border border-[rgba(244,241,234,0.12)] px-2.5 py-1 text-[11px] font-medium text-[#F4F1EA] active:bg-[#1C1B18]"
            >
              Retry
            </button>
            <button
              type="button"
              aria-label="Cancel remote connection"
              onClick={() => disconnect()}
              className="rounded-full border border-[rgba(217,107,107,0.4)] bg-[rgba(217,107,107,0.14)] px-2.5 py-1 text-[11px] font-semibold text-[#F4F1EA] active:bg-[rgba(217,107,107,0.25)]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {!live && !snapshot ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-5">
          <div className="v-glass-tile mx-auto w-full max-w-sm space-y-4 rounded-[22px] p-6 text-center hover:!transform-none">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-white/[0.1] bg-white/[0.04]">
              {trying ? (
                <Loader2 className="h-7 w-7 animate-spin text-[#D4AF6A]" strokeWidth={1.6} />
              ) : offline ? (
                <MonitorOff className="h-7 w-7 text-[#D96B6B]" strokeWidth={1.6} />
              ) : (
                <WifiOff className="h-7 w-7 text-[#D4A359]" strokeWidth={1.6} />
              )}
            </div>
            <div className="space-y-1.5">
              <h2 className="text-base font-semibold text-[#F4F1EA]">
                {trying
                  ? `Connecting to ${name}...`
                  : offline
                    ? `${name} is offline`
                    : `Not connected to ${name}`}
              </h2>
              <p className="text-xs leading-relaxed text-[#A09A8E]">
                {trying
                  ? 'Waiting for desktop Cueform to respond on your local network.'
                  : offline
                    ? `Open Cueform on ${name} and turn on Remote Control.`
                    : 'Check that both devices are on the same Wi-Fi and try again.'}
              </p>
            </div>
            <div className="flex flex-col gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => disconnect()}
                className="v-accent-btn min-h-[44px] w-full px-5 py-2.5 text-sm"
              >
                Cancel &amp; return to phone
              </button>
              <button
                type="button"
                onClick={() => void retry()}
                className="v-glass-pill min-h-[40px] w-full px-5 py-2 text-sm font-medium text-[#F4F1EA]"
              >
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
