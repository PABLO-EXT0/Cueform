import {
  AlertCircle,
  ArrowUpCircle,
  Info,
  Loader2,
  Monitor,
  Search,
  Smartphone,
  Stethoscope,
  WifiOff,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { DesktopStage } from './components/desktop/DesktopStage';
import { Sidebar } from './components/desktop/Sidebar';
import { BottomNav } from './components/mobile/BottomNav';
import { NowPlayingSheet } from './components/mobile/NowPlayingSheet';
import { RemoteBanner } from './components/mobile/RemoteBanner';
import { RemoteControlPanel } from './components/mobile/RemoteControlPanel';
import { AlbumDetailView } from './components/shared/AlbumDetailView';
import { ArtistDetailView } from './components/shared/ArtistDetailView';
import { BulkSelectionBar } from './components/shared/BulkSelectionBar';
import { DiagnosticsModal } from './components/shared/DiagnosticsModal';
import { GlassBackdrop } from './components/shared/GlassBackdrop';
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
import {
  applyArtworkPaletteCssVars,
  extractArtworkPalette,
} from './utils/extractArtworkColor';

declare global {
  interface Window {
    __cueformHandleBack?: () => boolean;
  }
}

/** Root adaptive application shell in Layout B (64px Rail + Transparent Canvas + Stage Dock + Floating Capsule). */
export function App() {
  const { isMobileLayout, isCompactDesktop, isAndroid, isLinuxDesktop } = usePlatform();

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

  // Single app-level source of the dynamic chameleon artwork palette CSS variables.
  const ambientArtUrl = usePlayerStore((s) => s.playback.currentTrack?.artworkUrl);
  const ambientSeed = usePlayerStore((s) => s.playback.currentTrack?.title);
  const nowPlayingOpenForGlow = usePlayerStore((s) => s.nowPlayingOpen);
  useEffect(() => {
    let cancelled = false;
    void extractArtworkPalette(ambientArtUrl, ambientSeed).then((palette) => {
      if (!cancelled) applyArtworkPaletteCssVars(palette);
    });
    return () => {
      cancelled = true;
    };
  }, [ambientArtUrl, ambientSeed]);
  // While the Now Playing sheet is open only its own glow layer renders.
  useEffect(() => {
    document.documentElement.dataset.npOpen = nowPlayingOpenForGlow ? '1' : '0';
  }, [nowPlayingOpenForGlow]);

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
    void loadSettings();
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
  const [stageOpen, setStageOpen] = useState(() => !isCompactDesktop);
  useEffect(() => {
    if (isCompactDesktop) {
      setStageOpen(false);
    }
  }, [isCompactDesktop]);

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
  const defaultResolver = plugins.find((p) => p.enabled && p.isDefaultResolver);

  const screenKey = detailRoute
    ? detailRoute.kind === 'album'
      ? `album:${detailRoute.albumId}`
      : `artist:${detailRoute.artistId}`
    : activeTab;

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
      case 'queue':
        return <QueueView />;
      case 'settings':
        return <SettingsView />;
    }
  }

  return (
    <div className="relative isolate pt-safe px-safe flex h-dvh w-full max-w-full flex-col overflow-hidden bg-[#07080D] text-[#F4F1EA]">
      <GlassBackdrop />

      {!inTauri && (
        <div className="relative z-10 flex items-center gap-2 border-b border-[rgba(212,163,89,0.28)] bg-white/[0.04] px-4 py-2 text-xs text-[#A09A8E]">
          <Info className="h-4 w-4 shrink-0 text-[#D4A359]" strokeWidth={1.5} />
          <span className="min-w-0 truncate">
            Browser preview mode: Tauri native IPC unavailable. Launch via{' '}
            <code className="rounded-[4px] bg-white/[0.08] px-1 py-0.5 font-mono text-[#F4F1EA]">
              npm run tauri:dev:linux
            </code>{' '}
            for plugins and playback.
          </span>
        </div>
      )}

      {activeError && (
        <div
          role="alert"
          className="relative z-10 flex items-center justify-between gap-3 border-b border-[rgba(217,107,107,0.35)] bg-[rgba(217,107,107,0.12)] px-4 py-2 text-xs text-[#F4F1EA]"
        >
          <span className="flex min-w-0 items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-[#D96B6B]" strokeWidth={1.5} />
            <span className="truncate">{activeError}</span>
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            {playerError && isTauriRuntime() && (
              <button
                type="button"
                onClick={() => setDiagnosticsOpen(true)}
                className="inline-flex items-center gap-1 rounded-full border border-white/[0.14] bg-white/[0.05] px-2.5 py-1 text-[11px] font-medium text-[#F4F1EA] transition-colors hover:bg-white/[0.1]"
              >
                <Stethoscope
                  className="h-3 w-3 text-[var(--accent-gold,#E4BE78)]"
                  strokeWidth={1.5}
                />
                <span>Diagnostics</span>
              </button>
            )}
            <button
              type="button"
              aria-label="Dismiss error"
              onClick={dismissErrors}
              className="rounded-[6px] p-1 text-[#A09A8E] hover:bg-white/[0.08] hover:text-[#F4F1EA]"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          </div>
        </div>
      )}

      <div
        className={`relative z-10 flex min-h-0 flex-1 overflow-hidden ${
          isMobileLayout ? 'flex-col' : 'gap-3.5 p-3.5'
        }`}
      >
        {!isMobileLayout && (
          <Sidebar
            activeTab={activeTab}
            onSelectTab={setActiveTab}
            queueCount={queueCount}
            onOpenRemote={() => setRemoteModalOpen(true)}
            stageOpen={stageOpen}
            onToggleStage={() => setStageOpen((v) => !v)}
          />
        )}

        <div
          className={`flex min-h-0 min-w-0 flex-1 flex-col ${
            isMobileLayout ? '' : 'gap-3'
          }`}
        >
          {!isMobileLayout && !showRemotePanel && (
            <header className="flex shrink-0 items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  closeDetail();
                  setActiveTab('search');
                }}
                className="v-glass-tile flex h-9 w-full max-w-[340px] items-center gap-2.5 rounded-full px-3.5 text-left text-xs text-[#A09A8E] transition-colors hover:text-[#F4F1EA]"
              >
                <Search
                  className="h-3.5 w-3.5 shrink-0 text-[var(--accent-gold,#E4BE78)]"
                  strokeWidth={1.7}
                />
                <span className="truncate">Search tracks, albums, artists...</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  closeDetail();
                  setActiveTab('settings');
                }}
                title="Manage catalog & resolver plugins"
                className="v-glass-tile inline-flex h-9 shrink-0 items-center gap-2 rounded-full px-3.5 text-xs text-[#A09A8E] transition-colors hover:text-[#F4F1EA]"
              >
                <span
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-[var(--accent-gold,#E4BE78)]"
                />
                <span className="font-medium text-[#F4F1EA]">
                  {activeCatalog ? activeCatalog.manifest.name : 'Local library'}
                </span>
                {defaultResolver && (
                  <span className="hidden text-[#A09A8E] sm:inline">
                    · {defaultResolver.manifest.name}
                  </span>
                )}
              </button>
            </header>
          )}

          {isMobileLayout && !showRemotePanel && (
            <header className="shrink-0 px-3 pt-2 pb-1">
              <div className="v-glass-shell flex items-center justify-between gap-2 rounded-[18px] px-3.5 py-2">
                <CueformMark size={20} />
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Search"
                    onClick={() => {
                      closeDetail();
                      setActiveTab('search');
                    }}
                    className={`v-glass-tile flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
                      activeTab === 'search' && !detailRoute
                        ? 'border-[rgba(var(--accent-rgb,228,190,120),0.38)] bg-[rgba(var(--accent-rgb,228,190,120),0.16)] text-[var(--accent-gold,#E4BE78)]'
                        : 'text-[#A5A29B] hover:text-[#F4F1EA]'
                    }`}
                  >
                    <Search className="h-3.5 w-3.5" strokeWidth={1.7} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setRemoteModalOpen(true)}
                    className="v-glass-tile inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium text-[#F4F1EA] transition-colors hover:border-[rgba(var(--accent-rgb,228,190,120),0.45)]"
                  >
                    {isAndroid ? (
                      <Monitor
                        className="h-3.5 w-3.5 text-[var(--accent-gold,#E4BE78)]"
                        strokeWidth={1.6}
                      />
                    ) : (
                      <Smartphone
                        className="h-3.5 w-3.5 text-[var(--accent-gold,#E4BE78)]"
                        strokeWidth={1.6}
                      />
                    )}
                    <span>Remote</span>
                    {remoteStatus === 'connected' && (
                      <span className="h-1.5 w-1.5 rounded-full bg-[#6FBF8B]" />
                    )}
                  </button>
                </div>
              </div>
            </header>
          )}

          <main
            className={`min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain ${
              isMobileLayout
                ? showRemotePanel
                  ? 'bg-transparent'
                  : 'bg-transparent pb-40'
                : 'pb-24 pr-1'
            } ${showRemotePanel ? 'flex flex-col' : ''}`}
          >
            {offlineMode && (
              <div
                className={`mb-3 flex items-center justify-between gap-2 rounded-2xl border border-[rgba(212,163,89,0.28)] bg-white/[0.05] px-4 py-2 text-xs text-[#F4F1EA] ${
                  isMobileLayout ? 'mx-3 mt-2' : ''
                }`}
              >
                <span className="flex min-w-0 items-center gap-2 truncate">
                  <WifiOff className="h-3.5 w-3.5 shrink-0 text-[#D4A359]" strokeWidth={1.5} />
                  <span className="truncate">
                    Offline-only mode — playing downloaded tracks only
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => void setOfflineMode(false)}
                  className="shrink-0 rounded-full bg-[var(--accent-gold,#E4BE78)] px-2.5 py-1 text-[11px] font-semibold text-[#0B0D12] transition-[filter] hover:brightness-110"
                >
                  Go online
                </button>
              </div>
            )}

            {updateInfo?.available && !updateDismissed && (
              <div
                className={`mb-3 flex items-center justify-between gap-3 rounded-2xl border border-[rgba(var(--accent-rgb,228,190,120),0.3)] bg-white/[0.05] px-4 py-2 text-xs text-[#F4F1EA] ${
                  isMobileLayout ? 'mx-3 mt-2' : ''
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <ArrowUpCircle
                    className="h-4 w-4 shrink-0 text-[var(--accent-gold,#E4BE78)]"
                    strokeWidth={1.5}
                  />
                  <span className="truncate tabular-nums">
                    Cueform v{updateInfo.latestVersion ?? 'latest'} available
                    (current v{updateInfo.currentVersion})
                  </span>
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={updateInstalling}
                    onClick={() => void installUpdate()}
                    className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-gold,#E4BE78)] px-2.5 py-1 text-[11px] font-semibold text-[#0B0D12] transition-[filter] hover:brightness-110 disabled:opacity-50"
                  >
                    {updateInstalling && (
                      <Loader2 className="h-3 w-3 animate-spin" strokeWidth={1.5} />
                    )}
                    <span>{updateInstalling ? 'Updating' : 'Update now'}</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Dismiss update banner"
                    onClick={dismissUpdateBanner}
                    className="rounded-[6px] p-1 text-[#A09A8E] hover:bg-white/[0.08] hover:text-[#F4F1EA]"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={1.5} />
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
        </div>

        {!isMobileLayout && !showRemotePanel && stageOpen && (
          <div
            className={
              isCompactDesktop
                ? 'absolute right-3.5 top-3.5 bottom-[5.5rem] z-30 w-[312px] max-w-[calc(100%-5rem)]'
                : 'flex min-h-0 shrink-0'
            }
          >
            <DesktopStage onClose={() => setStageOpen(false)} compact={isCompactDesktop} />
          </div>
        )}
      </div>

      {!isMobileLayout && !showRemotePanel && (
        <PlayerBar
          stageOpen={stageOpen}
          onToggleStage={() => setStageOpen((v) => !v)}
        />
      )}

      {isMobileLayout && !showRemotePanel && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 flex flex-col gap-2 bg-gradient-to-t from-[#07080D] via-[#07080D]/70 to-transparent px-3 pt-5 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="pointer-events-auto">
            <PlayerBar />
          </div>
          <div className="pointer-events-auto">
            <BottomNav
              activeTab={activeTab}
              onSelectTab={setActiveTab}
              queueCount={queueCount}
              downloadCount={completedDownloadCount}
              className="w-full"
            />
          </div>
        </div>
      )}

      <LyricsDrawer />
      {isMobileLayout && !showRemotePanel && <NowPlayingSheet />}
      <BulkSelectionBar />
      <TrackContextMenu />
      <ToastHost />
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
