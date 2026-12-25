import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { RemoteControlPanel } from './components/mobile/RemoteControlPanel';
import { BulkSelectionBar } from './components/shared/BulkSelectionBar';
import { DiagnosticsModal } from './components/shared/DiagnosticsModal';
import { LyricsDrawer } from './components/shared/SearchView';
import { RemoteQuickModal } from './components/shared/RemoteQuickModal';
import { ToastHost } from './components/shared/ToastHost';
import { TrackContextMenu } from './components/shared/TrackContextMenu';
import { VesperMigrationPrompt } from './components/shared/VesperMigrationPrompt';
import { Horizon } from './horizon/Horizon';
import { useHorizon } from './horizon/store';
import { Notices } from './horizon/ui/Notices';
import { usePlatform } from './hooks/usePlatform';
import { usePlaybackPolling } from './hooks/usePlaybackPolling';
import { usePlaybackVolumeEvents } from './hooks/usePlaybackVolumeEvents';
import { useRemoteEvents } from './hooks/useRemoteEvents';
import { useRemoteNativeBridge } from './hooks/useRemoteNativeBridge';
import { useSharedSongs } from './hooks/useSharedSongs';
import { desktopAudioBridge, initDesktopAudioBridge } from './services/desktopAudio';
import { syncSystemBars } from './services/systemBars';
import { isTauriRuntime } from './services/tauri';
import { useDownloadStore } from './stores/useDownloadStore';
import { useLibraryStore } from './stores/useLibraryStore';
import { useNavigationStore } from './stores/useNavigationStore';
import { useRemoteStore } from './stores/useRemoteStore';
import { usePlayerStore } from './stores/usePlayerStore';
import { usePluginStore } from './stores/usePluginStore';
import { useRemoteControlStore } from './stores/useRemoteControlStore';
import { useSettingsStore } from './stores/useSettingsStore';
import { useSyncStore } from './stores/useSyncStore';
import { useUpdateStore } from './stores/useUpdateStore';

/** Read by index.html before the app loads, so a dark window never flashes white. */
const THEME_KEY = 'cueform_theme_v1';
const DARK_QUERY = '(prefers-color-scheme: dark)';

function savedTheme(): 'system' | 'light' | 'dark' | null {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' || v === 'system' ? v : null;
  } catch {
    return null;
  }
}

function useSystemDark(): boolean {
  const [dark, setDark] = useState(() => window.matchMedia?.(DARK_QUERY).matches ?? false);
  useEffect(() => {
    const query = window.matchMedia?.(DARK_QUERY);
    if (!query) return;
    const update = () => setDark(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return dark;
}

declare global {
  interface Window {
    __cueformHandleBack?: () => boolean;
  }
}

/** Root shell: starts everything, then shows the landscape, or the remote for a paired desktop. */
export function App() {
  const { isAndroid, isLinuxDesktop } = usePlatform();

  const activeTab = useNavigationStore((s) => s.activeTab);
  const fetchPlugins = usePluginStore((s) => s.fetchPlugins);
  const refreshState = usePlayerStore((s) => s.refreshState);
  const refreshSleepTimer = usePlayerStore((s) => s.refreshSleepTimer);
  const loadLibrary = useLibraryStore((s) => s.loadLibrary);
  const loadDownloads = useDownloadStore((s) => s.loadDownloads);
  const offlineMode = useSettingsStore((s) => s.offlineMode);
  const loadSettings = useSettingsStore((s) => s.loadSettings);
  const density = useSettingsStore((s) => s.density);
  const artCrop = useSettingsStore((s) => s.artCrop);
  const reduceMotion = useSettingsStore((s) => s.reduceMotion);

  // Appearance settings are exposed as data-* attributes on <html> and consumed by index.css.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.density = density;
    root.dataset.artCrop = artCrop;
    root.dataset.reduceMotion = reduceMotion;
    root.dataset.platform = isLinuxDesktop ? 'linux' : isAndroid ? 'android' : 'desktop';
  }, [density, artCrop, reduceMotion, isLinuxDesktop, isAndroid]);

  // Pause infinite CSS animations while the window/tab is hidden or minimized to tray.
  useEffect(() => {
    const syncHidden = () => {
      document.documentElement.dataset.hidden = document.hidden ? '1' : '0';
    };
    syncHidden();
    document.addEventListener('visibilitychange', syncHidden);
    return () => {
      document.removeEventListener('visibilitychange', syncHidden);
    };
  }, []);

  const syncConfigured = useSyncStore((s) => s.status.configured);
  const loadSyncStatus = useSyncStore((s) => s.loadStatus);
  const syncNow = useSyncStore((s) => s.syncNow);
  const checkForUpdates = useUpdateStore((s) => s.checkForUpdates);

  const inTauri = isTauriRuntime();

  const theme = useSettingsStore((s) => s.theme);
  const systemDark = useSystemDark();
  const [settingsLoaded, setSettingsLoaded] = useState(!inTauri);
  // Until the settings arrive, stay with what the last run used.
  const themeChoice = settingsLoaded ? theme : (savedTheme() ?? theme);
  const dark = themeChoice === 'dark' || (themeChoice === 'system' && systemDark);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = dark ? 'dark' : 'light';
    const canvas = getComputedStyle(root).getPropertyValue('--canvas').trim();
    if (canvas) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', canvas);
  }, [dark]);
  useEffect(() => {
    if (!settingsLoaded || !inTauri) return;
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Only costs a flash on the next start.
    }
  }, [theme, settingsLoaded, inTauri]);

  const [remoteModalOpen, setRemoteModalOpen] = useState(false);

  // Phone remote mode (Android): mirror and control a paired desktop instead of local playback.
  const remoteMode = useRemoteControlStore(
    (s) => s.mode === 'remote' && s.activeHostId !== null,
  );
  const restoreRemote = useRemoteControlStore((s) => s.restore);
  const showRemotePanel = isAndroid && remoteMode && activeTab !== 'settings';
  useEffect(() => {
    if (showRemotePanel) {
      setRemoteModalOpen(false);
    }
  }, [showRemotePanel]);
  // Everywhere else the bars follow the sky.
  useLayoutEffect(() => {
    if (showRemotePanel) syncSystemBars(dark);
  }, [showRemotePanel, dark]);
  usePlaybackPolling(!showRemotePanel);
  // True while a restored remote session is being re-established on launch; that restore is not a user switch.
  const restoringRemoteRef = useRef(false);
  useEffect(() => {
    if (isAndroid) {
      restoringRemoteRef.current = true;
      void restoreRemote().finally(() => {
        restoringRemoteRef.current = false;
      });
    }
  }, [isAndroid, restoreRemote]);
  useRemoteNativeBridge(isAndroid && remoteMode);
  // Switching to remote control silences local playback so the phone and desktop never both play.
  // Fires only on an off -> on transition, never on the initial restore at app launch.
  const prevRemoteModeRef = useRef(remoteMode);
  useEffect(() => {
    const wasRemote = prevRemoteModeRef.current;
    prevRemoteModeRef.current = remoteMode;
    if (!isAndroid || !remoteMode || wasRemote || restoringRemoteRef.current) {
      return;
    }
    const { playback, togglePlayPause } = usePlayerStore.getState();
    if (playback.status === 'playing') {
      void togglePlayPause();
    }
  }, [isAndroid, remoteMode]);

  useEffect(() => {
    if (!inTauri) {
      return;
    }
    void fetchPlugins();
    void refreshState();
    void refreshSleepTimer();
    void useRemoteStore.getState().refresh();
    void loadLibrary();
    void loadDownloads();
    void loadSettings().finally(() => setSettingsLoaded(true));
    void loadSyncStatus().then((st) => {
      if (st.configured) {
        void syncNow(true);
      }
    });
  }, [
    inTauri,
    fetchPlugins,
    refreshState,
    refreshSleepTimer,
    loadLibrary,
    loadDownloads,
    loadSettings,
    loadSyncStatus,
    syncNow,
  ]);

  useEffect(() => {
    if (!inTauri || !syncConfigured) {
      return;
    }
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        void syncNow(true);
      }
    }, 30_000);
    const onOnline = () => void syncNow(true);
    const onVisible = () => {
      if (typeof document === 'undefined' || !document.hidden) {
        void syncNow(true);
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [inTauri, syncConfigured, syncNow]);

  useRemoteEvents(inTauri && !isAndroid);
  usePlaybackVolumeEvents(inTauri && !isAndroid);
  useSharedSongs(inTauri);

  useEffect(() => {
    if (!inTauri || isAndroid) {
      return;
    }
    void initDesktopAudioBridge();
    return () => {
      desktopAudioBridge.destroy();
    };
  }, [inTauri, isAndroid]);

  useEffect(() => {
    if (!inTauri || offlineMode) {
      return;
    }
    void checkForUpdates(true);
  }, [inTauri, offlineMode, checkForUpdates]);

  useEffect(() => {
    window.__cueformHandleBack = () => {
      const evt = new CustomEvent('cueform:back', { cancelable: true });
      window.dispatchEvent(evt);
      if (evt.defaultPrevented) {
        return true;
      }

      const navigation = useNavigationStore.getState();
      if (navigation.contextTrack) {
        navigation.closeContextMenu();
        return true;
      }

      const remote = useRemoteControlStore.getState();
      const onRemote =
        navigation.activeTab !== 'settings' && remote.mode === 'remote' && remote.activeHostId !== null;
      // The land is not on screen then, so there is nothing of it to close.
      if (!onRemote) return useHorizon.getState().back();
      if (remote.status !== 'connected') {
        remote.disconnect();
      } else {
        remote.setMode('phone');
      }
      return true;
    };

    return () => {
      delete window.__cueformHandleBack;
    };
  }, []);

  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const openDiagnostics = () => setDiagnosticsOpen(true);

  return (
    <div className="relative isolate h-dvh w-full max-w-full overflow-hidden bg-canvas text-ink">
      {showRemotePanel ? (
        <div className="flex h-full flex-col pt-safe px-safe">
          <Notices onDiagnostics={openDiagnostics} />
          {/* Not a stacking context: toasts must be able to rise above full-screen sheets. */}
          <div className="relative flex min-h-0 flex-1 flex-col">
            <main className="flex min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain">
              <RemoteControlPanel />
            </main>
            <ToastHost />
          </div>
        </div>
      ) : (
        <Horizon onRemote={() => setRemoteModalOpen(true)} onDiagnostics={openDiagnostics} />
      )}

      <BulkSelectionBar />
      <TrackContextMenu />
      <LyricsDrawer />
      <VesperMigrationPrompt />
      <DiagnosticsModal open={diagnosticsOpen} onClose={() => setDiagnosticsOpen(false)} />
      <RemoteQuickModal open={remoteModalOpen} onClose={() => setRemoteModalOpen(false)} isAndroid={isAndroid} />
    </div>
  );
}

export default App;
