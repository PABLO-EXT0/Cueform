import {
  AlertCircle,
  ArrowUpCircle,
  Info,
  Loader2,
  Monitor,
  Moon,
  Plug,
  Settings,
  Smartphone,
  Stethoscope,
  Sun,
  WifiOff,
  X,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { TopNav } from './components/desktop/TopNav';
import { BottomNav } from './components/mobile/BottomNav';
import { NowPlayingSheet } from './components/mobile/NowPlayingSheet';
import { RemoteBanner } from './components/mobile/RemoteBanner';
import { RemoteControlPanel } from './components/mobile/RemoteControlPanel';
import { LyricsView } from './components/pages/LyricsView';
import { PluginsPage } from './components/pages/PluginsPage';
import { SoundView } from './components/pages/SoundView';
import { AlbumDetailView } from './components/shared/AlbumDetailView';
import { ArtistDetailView } from './components/shared/ArtistDetailView';
import { BulkSelectionBar } from './components/shared/BulkSelectionBar';
import { DiagnosticsModal } from './components/shared/DiagnosticsModal';
import { HomeView } from './components/shared/HomeView';
import { LibraryView } from './components/shared/LibraryView';
import { PlayerBar } from './components/shared/PlayerBar';
import { QueueView } from './components/shared/QueueView';
import { RemoteQuickModal } from './components/shared/RemoteQuickModal';
import { LyricsDrawer, SearchView } from './components/shared/SearchView';
import { SettingsView } from './components/shared/SettingsView';
import { ToastHost } from './components/shared/ToastHost';
import { TrackContextMenu } from './components/shared/TrackContextMenu';
import { VesperMigrationPrompt } from './components/shared/VesperMigrationPrompt';
import { installTapeDrag } from './components/tape/tapeDrag';
import { TapeGhost } from './components/tape/TapeStrip';
import { CueformMark } from './components/shared/CueformMark';
import { usePlatform } from './hooks/usePlatform';
import { usePlaybackVolumeEvents } from './hooks/usePlaybackVolumeEvents';
import { useRemoteEvents } from './hooks/useRemoteEvents';
import { useRemoteNativeBridge } from './hooks/useRemoteNativeBridge';
import { desktopAudioBridge, initDesktopAudioBridge } from './services/desktopAudio';
import { isTauriRuntime } from './services/tauri';
import { useDownloadStore } from './stores/useDownloadStore';
import { useLibraryStore } from './stores/useLibraryStore';
import { useNavigationStore } from './stores/useNavigationStore';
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

/** Keys that must keep their own meaning of Space. The tape has none, so Space still plays there. */
const SPACE_OWNERS =
  'button, a[href], input, textarea, select, summary, [contenteditable="true"], [role]:not([role="main"]):not(.tape-canvas)';

declare global {
  interface Window {
    __cueformHandleBack?: () => boolean;
  }
}

/** Root shell: header, scrolling page, player. */
export function App() {
  const { isMobileLayout, isAndroid, isLinuxDesktop } = usePlatform();

  const activeTab = useNavigationStore((s) => s.activeTab);
  const detailRoute = useNavigationStore((s) => s.detailRoute);
  const setActiveTab = useNavigationStore((s) => s.setActiveTab);
  const closeDetail = useNavigationStore((s) => s.closeDetail);

  const plugins = usePluginStore((s) => s.plugins);
  const activeCatalogPluginId = usePluginStore((s) => s.activeCatalogPluginId);
  const pluginError = usePluginStore((s) => s.error);
  const fetchPlugins = usePluginStore((s) => s.fetchPlugins);
  const clearPluginError = usePluginStore((s) => s.clearError);

  const queueCount = usePlayerStore((s) => s.playback.queue.length);
  const playerError = usePlayerStore((s) => s.error);
  const refreshState = usePlayerStore((s) => s.refreshState);
  const refreshSleepTimer = usePlayerStore((s) => s.refreshSleepTimer);
  const clearPlayerError = usePlayerStore((s) => s.clearError);

  const libraryError = useLibraryStore((s) => s.error);
  const loadLibrary = useLibraryStore((s) => s.loadLibrary);
  const clearLibraryError = useLibraryStore((s) => s.clearError);

  const completedDownloadCount = useDownloadStore((s) => s.completedCount);
  const downloadError = useDownloadStore((s) => s.error);
  const loadDownloads = useDownloadStore((s) => s.loadDownloads);
  const clearDownloadError = useDownloadStore((s) => s.clearError);

  const offlineMode = useSettingsStore((s) => s.offlineMode);
  const setOfflineMode = useSettingsStore((s) => s.setOfflineMode);
  const settingsError = useSettingsStore((s) => s.error);
  const loadSettings = useSettingsStore((s) => s.loadSettings);
  const clearSettingsError = useSettingsStore((s) => s.clearError);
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

  const nowPlayingOpen = usePlayerStore((s) => s.nowPlayingOpen);
  useEffect(() => {
    document.documentElement.dataset.npOpen = nowPlayingOpen ? '1' : '0';
  }, [nowPlayingOpen]);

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
  const syncError = useSyncStore((s) => s.error);
  const loadSyncStatus = useSyncStore((s) => s.loadStatus);
  const syncNow = useSyncStore((s) => s.syncNow);
  const clearSyncError = useSyncStore((s) => s.clearError);

  const updateInfo = useUpdateStore((s) => s.updateInfo);
  const updateInstalling = useUpdateStore((s) => s.installing);
  const updateDismissed = useUpdateStore((s) => s.dismissed);
  const updateError = useUpdateStore((s) => s.error);
  const checkForUpdates = useUpdateStore((s) => s.checkForUpdates);
  const installUpdate = useUpdateStore((s) => s.installUpdate);
  const dismissUpdateBanner = useUpdateStore((s) => s.dismissBanner);
  const clearUpdateError = useUpdateStore((s) => s.clearError);

  const inTauri = isTauriRuntime();

  const theme = useSettingsStore((s) => s.theme);
  const setTheme = useSettingsStore((s) => s.setTheme);
  const systemDark = useSystemDark();
  const [settingsLoaded, setSettingsLoaded] = useState(!inTauri);
  // Until the settings arrive, stay with what the last run used.
  const themeChoice = settingsLoaded ? theme : (savedTheme() ?? theme);
  const dark = themeChoice === 'dark' || (themeChoice === 'system' && systemDark);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = dark ? 'dark' : 'light';
    // Android draws its status icons for the device's scheme, not the app's.
    root.dataset.statusbar = systemDark ? 'dark' : 'light';
    const canvas = getComputedStyle(root).getPropertyValue('--canvas').trim();
    if (canvas) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', canvas);
  }, [dark, systemDark]);
  useEffect(() => {
    if (!settingsLoaded || !inTauri) return;
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Only costs a flash on the next start.
    }
  }, [theme, settingsLoaded, inTauri]);
  const toggleTheme = () => void setTheme(dark ? 'light' : 'dark');

  // The sheet exists only on phones: widening the window must not leave it open and unseen.
  useEffect(() => {
    if (!isMobileLayout) usePlayerStore.getState().closeNowPlaying();
  }, [isMobileLayout]);

  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (isMobileLayout || !rootRef.current) return;
    return installTapeDrag(rootRef.current);
  }, [isMobileLayout]);

  useEffect(() => {
    if (isMobileLayout) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof Element && e.target.closest(SPACE_OWNERS)) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const player = usePlayerStore.getState();
      if (!player.playback.currentTrack && player.playback.queue.length === 0) return;
      e.preventDefault();
      void player.togglePlayPause();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isMobileLayout]);

  const [remoteModalOpen, setRemoteModalOpen] = useState(false);

  // Phone remote mode (Android): mirror and control a paired desktop instead of local playback.
  const remoteMode = useRemoteControlStore(
    (s) => s.mode === 'remote' && s.activeHostId !== null,
  );
  const remoteStatus = useRemoteControlStore((s) => s.status);
  const restoreRemote = useRemoteControlStore((s) => s.restore);
  const showRemotePanel = isAndroid && remoteMode && activeTab !== 'settings';
  useEffect(() => {
    if (showRemotePanel) {
      setRemoteModalOpen(false);
    }
  }, [showRemotePanel]);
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

      const player = usePlayerStore.getState();
      if (player.nowPlayingOpen) {
        player.closeNowPlaying();
        return true;
      }
      if (player.lyricsOpen) {
        player.closeLyrics();
        return true;
      }

      const navigation = useNavigationStore.getState();
      if (navigation.contextTrack) {
        navigation.closeContextMenu();
        return true;
      }
      if (navigation.detailRoute) {
        navigation.closeDetail();
        return true;
      }

      const remote = useRemoteControlStore.getState();
      if (
        navigation.activeTab !== 'settings' &&
        remote.mode === 'remote' &&
        remote.activeHostId !== null
      ) {
        if (remote.status !== 'connected') {
          remote.disconnect();
        } else {
          remote.setMode('phone');
        }
        return true;
      }

      if (navigation.activeTab !== 'home') {
        navigation.setActiveTab('home');
        return true;
      }

      return false;
    };

    return () => {
      delete window.__cueformHandleBack;
    };
  }, []);

  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);

  const activeError =
    playerError ??
    pluginError ??
    libraryError ??
    downloadError ??
    settingsError ??
    syncError ??
    updateError;

  function dismissErrors(): void {
    clearPlayerError();
    clearPluginError();
    clearLibraryError();
    clearDownloadError();
    clearSettingsError();
    clearSyncError();
    clearUpdateError();
  }

  const enabledCatalogs = plugins.filter(
    (p) => p.enabled && p.manifest.capabilities.includes('catalog'),
  );
  const activeCatalog =
    enabledCatalogs.find((p) => p.manifest.id === activeCatalogPluginId) ??
    enabledCatalogs[0];

  const screenKey = detailRoute
    ? detailRoute.kind === 'album'
      ? `album:${detailRoute.albumId}`
      : `artist:${detailRoute.artistId}`
    : activeTab;

  const mainRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    mainRef.current?.scrollTo(0, 0);
  }, [screenKey]);

  function renderMainContent() {
    if (detailRoute?.kind === 'album') {
      return (
        <AlbumDetailView
          pluginId={detailRoute.pluginId}
          albumId={detailRoute.albumId}
          initialAlbum={detailRoute.initialAlbum}
          onBack={closeDetail}
        />
      );
    }

    if (detailRoute?.kind === 'artist') {
      return (
        <ArtistDetailView
          pluginId={detailRoute.pluginId}
          artistId={detailRoute.artistId}
          initialArtist={detailRoute.initialArtist}
          onBack={closeDetail}
        />
      );
    }

    switch (activeTab) {
      case 'home':
        return <HomeView />;
      case 'search':
        return <SearchView />;
      case 'library':
        return <LibraryView />;
      case 'lyrics':
        return <LyricsView />;
      case 'sound':
        return <SoundView />;
      case 'plugins':
        return <PluginsPage />;
      case 'queue':
        return <QueueView />;
      case 'settings':
        return <SettingsView />;
    }
  }

  const HeaderButton = 'v-icon-btn relative h-11 w-11 !text-ink';

  return (
    <div
      ref={rootRef}
      className="relative isolate flex h-dvh w-full max-w-full flex-col overflow-hidden bg-canvas pt-safe px-safe text-ink"
    >
      {!isMobileLayout && !showRemotePanel && (
        <TopNav
          dark={dark}
          onToggleTheme={toggleTheme}
          onOpenRemote={() => setRemoteModalOpen(true)}
          catalogName={activeCatalog?.manifest.name}
        />
      )}

      {isMobileLayout && !showRemotePanel && (
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 pl-4 pr-2">
          <button
            type="button"
            aria-label="Cueform Home"
            onClick={() => setActiveTab('home')}
            className="flex h-11 items-center rounded-md"
          >
            <CueformMark size={28} />
          </button>
          <div className="flex items-center">
            <button type="button" aria-label="Switch between light and dark" onClick={toggleTheme} className={HeaderButton}>
              {dark ? <Sun className="h-5 w-5" strokeWidth={1.8} /> : <Moon className="h-5 w-5" strokeWidth={1.8} />}
            </button>
            <button type="button" aria-label="Remote" onClick={() => setRemoteModalOpen(true)} className={HeaderButton}>
              {isAndroid ? <Monitor className="h-5 w-5" strokeWidth={1.8} /> : <Smartphone className="h-5 w-5" strokeWidth={1.8} />}
              {remoteStatus === 'connected' && (
                <span aria-hidden="true" className="absolute right-2 top-2 h-2 w-2 rounded-full bg-ok" />
              )}
            </button>
            <button
              type="button"
              aria-label="Plugins"
              aria-current={activeTab === 'plugins' && !detailRoute ? 'page' : undefined}
              onClick={() => setActiveTab('plugins')}
              className={`${HeaderButton} aria-[current]:!text-acc`}
            >
              <Plug className="h-5 w-5" strokeWidth={1.8} />
            </button>
            <button
              type="button"
              aria-label="Settings"
              aria-current={activeTab === 'settings' && !detailRoute ? 'page' : undefined}
              onClick={() => setActiveTab('settings')}
              className={`${HeaderButton} aria-[current]:!text-acc`}
            >
              <Settings className="h-5 w-5" strokeWidth={1.8} />
            </button>
          </div>
        </header>
      )}

      {!inTauri && (
        <div className="flex items-center gap-2 border-b border-line px-4 py-1.5 text-xs text-ink-2 md:px-7">
          <Info className="h-4 w-4 shrink-0 text-warn" strokeWidth={1.8} />
          <span className="min-w-0 truncate">
            Browser preview mode: Tauri native IPC unavailable. Launch via{' '}
            <code className="rounded bg-soft px-1 py-0.5 font-mono text-ink">npm run tauri:dev:linux</code> for plugins
            and playback.
          </span>
        </div>
      )}

      {activeError && (
        <div role="alert" className="flex items-center justify-between gap-3 bg-soft px-4 py-1 text-sm text-ink md:px-7">
          <span className="flex min-w-0 items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-bad" strokeWidth={2} />
            <span className="truncate" title={activeError}>{activeError}</span>
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            {playerError && isTauriRuntime() && (
              <button type="button" onClick={() => setDiagnosticsOpen(true)} className="v-btn gap-1.5 text-sm">
                <Stethoscope className="h-4 w-4" strokeWidth={1.8} />
                <span>Diagnostics</span>
              </button>
            )}
            <button type="button" aria-label="Dismiss error" onClick={dismissErrors} className="v-icon-btn h-9 w-9">
              <X className="h-4 w-4" strokeWidth={2} />
            </button>
          </div>
        </div>
      )}

      {/* Not a stacking context: toasts must be able to rise above full-screen sheets. */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <main
          ref={mainRef}
          className={`min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain ${
            showRemotePanel ? 'flex flex-col' : ''
          }`}
        >
          {offlineMode && (
            <div className="mx-4 mb-3 flex items-center justify-between gap-2 rounded-md bg-soft py-1.5 pl-4 pr-1.5 text-sm text-ink md:mx-7">
              <span className="flex min-w-0 items-center gap-2">
                <WifiOff className="h-4 w-4 shrink-0 text-warn" strokeWidth={1.8} />
                <span className="truncate">Offline-only mode, playing downloaded tracks only</span>
              </span>
              <button type="button" onClick={() => void setOfflineMode(false)} className="v-btn v-btn-primary shrink-0 text-sm">
                Go online
              </button>
            </div>
          )}

          {updateInfo?.available && !updateDismissed && (
            <div className="mx-4 mb-3 flex items-center justify-between gap-3 rounded-md bg-soft py-1.5 pl-4 pr-1.5 text-sm text-ink md:mx-7">
              <span className="flex min-w-0 items-center gap-2">
                <ArrowUpCircle className="h-4 w-4 shrink-0 text-acc" strokeWidth={1.8} />
                <span className="truncate tabular-nums">
                  Cueform v{updateInfo.latestVersion ?? 'latest'} available (current v{updateInfo.currentVersion})
                </span>
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={updateInstalling}
                  onClick={() => void installUpdate()}
                  className="v-btn v-btn-primary gap-1.5 text-sm"
                >
                  {updateInstalling && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.8} />}
                  <span>{updateInstalling ? 'Updating' : 'Update now'}</span>
                </button>
                <button
                  type="button"
                  aria-label="Dismiss update banner"
                  onClick={dismissUpdateBanner}
                  className="v-icon-btn h-9 w-9"
                >
                  <X className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>
            </div>
          )}

          {isAndroid && (!showRemotePanel || remoteStatus === 'unauthorized') && (
            <RemoteBanner />
          )}

          {showRemotePanel ? (
            <RemoteControlPanel />
          ) : (
            <div key={screenKey} className="screen-in min-h-full">
              {renderMainContent()}
            </div>
          )}
        </main>
        <ToastHost />
      </div>

      {!isMobileLayout && !showRemotePanel && <PlayerBar />}

      {isMobileLayout && !showRemotePanel && (
        <div className="relative z-20 flex shrink-0 flex-col">
          <PlayerBar />
          <BottomNav
            activeTab={activeTab}
            onSelectTab={setActiveTab}
            queueCount={queueCount}
            downloadCount={completedDownloadCount}
            className="w-full"
          />
        </div>
      )}

      {!nowPlayingOpen && <LyricsDrawer />}
      {isMobileLayout && !showRemotePanel && <NowPlayingSheet />}
      <BulkSelectionBar />
      <TrackContextMenu />
      {!isMobileLayout && <TapeGhost />}
      <VesperMigrationPrompt />
      <DiagnosticsModal
        open={diagnosticsOpen}
        onClose={() => setDiagnosticsOpen(false)}
      />
      <RemoteQuickModal
        open={remoteModalOpen}
        onClose={() => setRemoteModalOpen(false)}
        isAndroid={isAndroid}
      />
    </div>
  );
}

export default App;
