import {
  exportTransferArchive,
  getVesperMigrationStatus,
  importTransferArchive,
  importVesperAgain,
} from '../../services/vesperMigration';
import { useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Eye, EyeOff, Loader2, RefreshCw, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { usePlatform } from '../../hooks/usePlatform';
import { isTauriRuntime, openExternalUrl } from '../../services/tauri';
import { useDownloadStore } from '../../stores/useDownloadStore';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { usePluginStore } from '../../stores/usePluginStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useSyncStore } from '../../stores/useSyncStore';
import { useToastStore } from '../../stores/useToastStore';
import { useUpdateStore } from '../../stores/useUpdateStore';
import { mediaKey } from '../../stores/utils';
import type { StreamQuality } from '../../types';
import { RemotePhoneSection } from '../mobile/RemotePhoneSection';
import { DiagnosticsModal } from './DiagnosticsModal';
import { EqualizerModal } from './EqualizerModal';
import { formatBytes } from './LibraryView';
import { PlaybackLogsModal } from './PlaybackLogsModal';
import { PluginsView } from './PluginsView';
import { RemoteControlSection } from './RemoteControlSection';
import { SelectMenu } from './SelectMenu';
import { AppearanceControl, QualitySelector, SettingRow, ToggleRow } from './settings/controls';
import { SettingsSection, type SettingsSectionId, sectionHeaderId } from './settings/SettingsSection';
import './settings/settings.css';

const SECTION_TITLES: Record<SettingsSectionId, string> = {
  playback: 'Playback',
  appearance: 'Appearance',
  sync: 'Accounts and sync',
  plugins: 'Plugins',
  storage: 'Storage and backup',
  system: 'System',
};

const GITHUB_TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=gist&description=Cueform+Cloud+Sync';

const SPEED_OPTIONS: { value: number; label: string }[] = [
  { value: 0.75, label: '0.75x' },
  { value: 1.0, label: '1x' },
  { value: 1.25, label: '1.25x' },
  { value: 1.5, label: '1.5x' },
  { value: 2.0, label: '2x' },
];

function formatQualityLabel(quality: StreamQuality): string {
  switch (quality) {
    case 'low':
      return 'Low';
    case 'medium':
      return 'Medium';
    case 'high':
      return 'High';
  }
}

/** Application settings, in six sections. */
export function SettingsView() {
  const queryClient = useQueryClient();
  const { isAndroid, isMobileLayout } = usePlatform();
  const inTauri = isTauriRuntime();
  const setActiveTab = useNavigationStore((s) => s.setActiveTab);
  const plugins = usePluginStore((s) => s.plugins);
  const activeCatalogPluginId = usePluginStore((s) => s.activeCatalogPluginId);

  const theme = useSettingsStore((s) => s.theme);
  const setTheme = useSettingsStore((s) => s.setTheme);
  const density = useSettingsStore((s) => s.density);
  const artCrop = useSettingsStore((s) => s.artCrop);
  const reduceMotion = useSettingsStore((s) => s.reduceMotion);
  const setDensity = useSettingsStore((s) => s.setDensity);
  const setArtCrop = useSettingsStore((s) => s.setArtCrop);
  const setReduceMotion = useSettingsStore((s) => s.setReduceMotion);
  const wifiQuality = useSettingsStore((s) => s.wifiQuality);
  const cellularQuality = useSettingsStore((s) => s.cellularQuality);
  const downloadQuality = useSettingsStore((s) => s.downloadQuality);
  const autoplay = useSettingsStore((s) => s.autoplay);
  const normalization = useSettingsStore((s) => s.normalization);
  const playbackSpeed = useSettingsStore((s) => s.playbackSpeed);
  const offlineMode = useSettingsStore((s) => s.offlineMode);
  const crossfadeSecs = useSettingsStore((s) => s.crossfadeSecs);
  const skipSilence = useSettingsStore((s) => s.skipSilence);
  const sponsorblockEnabled = useSettingsStore((s) => s.sponsorblockEnabled);
  const autoSkipOnError = useSettingsStore((s) => s.autoSkipOnError);
  const dataSaver = useSettingsStore((s) => s.dataSaver);
  const pauseOnMute = useSettingsStore((s) => s.pauseOnMute);
  const resumeOnBluetooth = useSettingsStore((s) => s.resumeOnBluetooth);
  const closeToTray = useSettingsStore((s) => s.closeToTray);
  const discordRpcEnabled = useSettingsStore((s) => s.discordRpcEnabled);
  const discordAppId = useSettingsStore((s) => s.discordAppId);
  const songCacheLimitMb = useSettingsStore((s) => s.songCacheLimitMb);
  const imageCacheLimitMb = useSettingsStore((s) => s.imageCacheLimitMb);
  const blockedArtists = useSettingsStore((s) => s.blockedArtists);
  const dislikedTracks = useSettingsStore((s) => s.dislikedTracks);
  const hideExplicit = useSettingsStore((s) => s.hideExplicit);
  const hideVideoSongs = useSettingsStore((s) => s.hideVideoSongs);
  const hideShorts = useSettingsStore((s) => s.hideShorts);
  const audioDevices = useSettingsStore((s) => s.audioDevices);
  const cacheStats = useSettingsStore((s) => s.cacheStats);
  const hasYtmusicCookie = useSettingsStore((s) => s.hasYtmusicCookie);
  const ytdlpStatus = useSettingsStore((s) => s.ytdlpStatus);
  const busy = useSettingsStore((s) => s.busy);

  const setWifiQuality = useSettingsStore((s) => s.setWifiQuality);
  const setCellularQuality = useSettingsStore((s) => s.setCellularQuality);
  const setDownloadQuality = useSettingsStore((s) => s.setDownloadQuality);
  const setAutoplay = useSettingsStore((s) => s.setAutoplay);
  const setNormalization = useSettingsStore((s) => s.setNormalization);
  const setPlaybackSpeed = useSettingsStore((s) => s.setPlaybackSpeed);
  const setOfflineMode = useSettingsStore((s) => s.setOfflineMode);
  const setCrossfade = useSettingsStore((s) => s.setCrossfade);
  const setSkipSilence = useSettingsStore((s) => s.setSkipSilence);
  const setSponsorblockEnabled = useSettingsStore(
    (s) => s.setSponsorblockEnabled,
  );
  const setAutoSkipOnError = useSettingsStore((s) => s.setAutoSkipOnError);
  const setDataSaver = useSettingsStore((s) => s.setDataSaver);
  const setPauseOnMute = useSettingsStore((s) => s.setPauseOnMute);
  const setResumeOnBluetooth = useSettingsStore((s) => s.setResumeOnBluetooth);
  const setCloseToTray = useSettingsStore((s) => s.setCloseToTray);
  const setDiscordRpc = useSettingsStore((s) => s.setDiscordRpc);
  const loadAudioOutputDevices = useSettingsStore(
    (s) => s.loadAudioOutputDevices,
  );
  const selectAudioOutputDevice = useSettingsStore(
    (s) => s.selectAudioOutputDevice,
  );
  const loadCacheStats = useSettingsStore((s) => s.loadCacheStats);
  const updateCacheLimits = useSettingsStore((s) => s.updateCacheLimits);
  const clearSongCache = useSettingsStore((s) => s.clearSongCache);
  const clearImageCache = useSettingsStore((s) => s.clearImageCache);
  const unblockArtist = useSettingsStore((s) => s.unblockArtist);
  const toggleDislikeTrack = useSettingsStore((s) => s.toggleDislikeTrack);
  const setHideExplicit = useSettingsStore((s) => s.setHideExplicit);
  const setHideVideoSongs = useSettingsStore((s) => s.setHideVideoSongs);
  const setHideShorts = useSettingsStore((s) => s.setHideShorts);
  const signInYtmusic = useSettingsStore((s) => s.signInYtmusic);
  const saveYtmusicCookie = useSettingsStore((s) => s.saveYtmusicCookie);
  const clearYtmusicCookie = useSettingsStore((s) => s.clearYtmusicCookie);
  const openEqualizer = useSettingsStore((s) => s.openEqualizer);
  const openBatteryOptimization = useSettingsStore(
    (s) => s.openBatteryOptimization,
  );
  const updateYtDlp = useSettingsStore((s) => s.updateYtDlp);

  const loadDownloads = useDownloadStore((s) => s.loadDownloads);
  const storageStats = useDownloadStore((s) => s.storageStats);
  const clearAllDownloads = useDownloadStore((s) => s.clearAll);

  const likedTracks = useLibraryStore((s) => s.likedTracks);
  const history = useLibraryStore((s) => s.history);
  const exportLibraryBackup = useLibraryStore((s) => s.exportLibraryBackup);
  const importLibraryBackup = useLibraryStore((s) => s.importLibraryBackup);
  const importLocalFolder = useLibraryStore((s) => s.importLocalFolder);
  const showToast = useToastStore((s) => s.showToast);

  const updateChecking = useUpdateStore((s) => s.checking);
  const updateInstalling = useUpdateStore((s) => s.installing);
  const updateInfo = useUpdateStore((s) => s.updateInfo);
  const updateStatusMessage = useUpdateStore((s) => s.statusMessage);
  const checkForUpdates = useUpdateStore((s) => s.checkForUpdates);
  const installUpdate = useUpdateStore((s) => s.installUpdate);

  const syncStatus = useSyncStore((s) => s.status);
  const syncing = useSyncStore((s) => s.syncing);
  const connectSync = useSyncStore((s) => s.connect);
  const disconnectSync = useSyncStore((s) => s.disconnect);
  const setSyncOptions = useSyncStore((s) => s.setOptions);
  const syncNow = useSyncStore((s) => s.syncNow);

  const [expandedSections, setExpandedSections] = useState<
    Record<SettingsSectionId, boolean>
  >({
    playback: true,
    appearance: false,
    sync: false,
    plugins: false,
    storage: false,
    system: false,
  });

  const toggleSection = (section: SettingsSectionId) => {
    setExpandedSections((prev) => ({
      ...prev,
      [section]: !prev[section],
    }));
  };
  const [cookieInput, setCookieInput] = useState('');
  const [showCookie, setShowCookie] = useState(false);
  const [syncTokenInput, setSyncTokenInput] = useState('');
  const [showSyncToken, setShowSyncToken] = useState(false);
  const [confirmClearStorage, setConfirmClearStorage] = useState(false);
  const [backupJsonPreview, setBackupJsonPreview] = useState<string | null>(null);
  const [showImportPaste, setShowImportPaste] = useState(false);
  const [importJsonInput, setImportJsonInput] = useState('');
  const [transferReport, setTransferReport] = useState('');
  const [vesperFound, setVesperFound] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [importingFolder, setImportingFolder] = useState(false);
  const [eqOpen, setEqOpen] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [songLimitInput, setSongLimitInput] = useState(String(songCacheLimitMb));
  const [imageLimitInput, setImageLimitInput] = useState(String(imageCacheLimitMb));
  const [discordAppIdInput, setDiscordAppIdInput] = useState(discordAppId);

  useEffect(() => {
    // Desktop only: the backend reports no Vesper install on Android.
    void getVesperMigrationStatus().then((status) =>
      setVesperFound(Boolean(status?.supported && status.vesperFound)),
    );
  }, []);

  useEffect(() => {
    setSongLimitInput(String(songCacheLimitMb));
  }, [songCacheLimitMb]);

  useEffect(() => {
    setImageLimitInput(String(imageCacheLimitMb));
  }, [imageCacheLimitMb]);

  useEffect(() => {
    setDiscordAppIdInput(discordAppId);
  }, [discordAppId]);

  useEffect(() => {
    if (!inTauri) {
      return;
    }
    void loadAudioOutputDevices();
    void loadCacheStats();
  }, [inTauri, loadAudioOutputDevices, loadCacheStats]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const invalidateYtQueries = () => {
    void queryClient.invalidateQueries({ queryKey: ['ytmusicUserPlaylists'] });
    void queryClient.invalidateQueries({ queryKey: ['homeFeed'] });
  };

  const handleSignIn = async () => {
    const ok = await signInYtmusic();
    if (ok) {
      invalidateYtQueries();
    }
  };

  const handleClearCookie = async () => {
    await clearYtmusicCookie();
    invalidateYtQueries();
  };

  const handleSaveCookie = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!cookieInput.trim()) {
      return;
    }
    await saveYtmusicCookie(cookieInput);
    setCookieInput('');
    invalidateYtQueries();
  };

  const transferLibrary = async (exportArchive: boolean) => {
    setBackupBusy(true);
    setTransferReport('');
    try {
      const result = exportArchive ? await exportTransferArchive() : await importTransferArchive();
      setTransferReport(result);
    } catch (error) {
      setTransferReport(String(error));
    } finally {
      setBackupBusy(false);
    }
  };

  const handleImportVesperAgain = async () => {
    setBackupBusy(true);
    setTransferReport('');
    try {
      setTransferReport(await importVesperAgain());
    } catch (error) {
      setTransferReport(String(error));
    } finally {
      setBackupBusy(false);
    }
  };

  const handleExportBackup = async () => {
    setBackupBusy(true);
    try {
      const json = await exportLibraryBackup();
      if (!json) {
        return;
      }
      setBackupJsonPreview(json);
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(json).catch(() => {});
      }
      try {
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `cueform-backup-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
      } catch {
        // Fallback preview box below remains accessible on WebViews without blob download support.
      }
      showToast('Backup exported (copied & saved)');
    } finally {
      setBackupBusy(false);
    }
  };

  const runImportBackup = async (rawJson: string) => {
    const trimmed = rawJson.trim();
    if (!trimmed) {
      return;
    }
    setBackupBusy(true);
    try {
      const summary = await importLibraryBackup(trimmed);
      if (summary) {
        setImportJsonInput('');
        setShowImportPaste(false);
        showToast(
          `Imported ${summary.playlistsImported} playlist(s), ${summary.likedAdded} liked & ${summary.tracksImported} playlist track(s)`,
        );
      }
    } finally {
      setBackupBusy(false);
    }
  };

  const handleImportFile = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    const text = await file.text();
    await runImportBackup(text);
  };

  const handleImportAudioFolder = async () => {
    if (importingFolder) {
      return;
    }
    setImportingFolder(true);
    try {
      const result = await importLocalFolder();
      if (result) {
        await Promise.all([
          loadDownloads(),
          queryClient.invalidateQueries({
            queryKey: ['userPlaylistTracks', result.playlist.id],
          }),
        ]);
        showToast(
          result.addedCount > 0
            ? `Imported ${result.addedCount} track${result.addedCount === 1 ? '' : 's'} into "${result.playlist.title}"`
            : `Updated "${result.playlist.title}" (${result.skippedCount} already present)`,
        );
      } else {
        const err = useLibraryStore.getState().error;
        if (err) {
          showToast(err);
        }
      }
    } finally {
      setImportingFolder(false);
    }
  };

  const enabledPluginsCount = plugins.filter((p) => p.enabled).length;
  const activeCatalogName = plugins.find(
    (p) => p.manifest.id === activeCatalogPluginId,
  )?.manifest.name;
  const currentVersion = updateInfo?.currentVersion ?? '0.1.0';

  const summaries: Record<SettingsSectionId, string> = {
    playback: `${offlineMode ? 'Offline only, ' : dataSaver ? 'Data Saver, ' : ''}Wi-Fi ${formatQualityLabel(wifiQuality).toLowerCase()}, ${isAndroid ? '' : `crossfade ${crossfadeSecs === 0 ? 'off' : `${crossfadeSecs}s`}, `}${playbackSpeed}x${normalization ? ', volume evened' : ''}`,
    appearance: `Theme ${theme}, ${density} lists`,
    sync: `${hasYtmusicCookie ? 'YT Music signed in' : 'YT Music anonymous'}, ${syncStatus.configured ? `syncing as @${syncStatus.githubUser ?? 'github'}` : 'cloud sync off'}`,
    plugins:
      plugins.length > 0
        ? `${enabledPluginsCount} of ${plugins.length} enabled${activeCatalogName ? `, catalog ${activeCatalogName}` : ''}`
        : 'Installed plugins and store',
    storage: `${storageStats.downloadedTracks} downloaded, ${formatBytes(storageStats.totalBytes)}${offlineMode ? ', offline' : ''}`,
    system: updateInfo?.available
      ? `Update v${updateInfo.latestVersion ?? 'new'} available`
      : `v${currentVersion}, ${isAndroid ? 'Android' : 'desktop'}`,
  };

  const sectionProps = (id: SettingsSectionId) => ({
    id,
    title: SECTION_TITLES[id],
    summary: summaries[id],
    collapsible: isMobileLayout,
    isOpen: expandedSections[id],
    onToggle: () => toggleSection(id),
  });

  const jumpTo = (id: SettingsSectionId) => {
    const heading = document.getElementById(sectionHeaderId(id));
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: 'start' });
  };

  return (
    <div className="settings">
      <h1>Settings</h1>

      <div className="set-layout">
        {!isMobileLayout && (
          <nav className="set-nav" aria-label="Settings sections">
            {(Object.keys(SECTION_TITLES) as SettingsSectionId[]).map((id) => (
              <button key={id} type="button" onClick={() => jumpTo(id)}>
                {SECTION_TITLES[id]}
              </button>
            ))}
          </nav>
        )}

        <div className="min-w-0">
          <SettingsSection {...sectionProps('playback')}>
            <ToggleRow
              label="Auto-play similar songs"
              description="Adds related songs when the queue runs out"
              checked={autoplay}
              onChange={(next) => void setAutoplay(next)}
            />
            <ToggleRow
              label="Even out volume"
              description={
                isAndroid
                  ? 'Boosts loudness and holds back the peaks'
                  : 'Turns down loud parts and lifts the rest a little'
              }
              checked={normalization}
              onChange={(next) => void setNormalization(next)}
            />
            <ToggleRow
              label="Skip silence"
              description="Trims silent starts, endings and gaps"
              checked={skipSilence}
              onChange={(next) => void setSkipSilence(next)}
            />
            <ToggleRow
              label="SponsorBlock"
              description="Skips non-music parts of YouTube streams"
              checked={sponsorblockEnabled}
              onChange={(next) => void setSponsorblockEnabled(next)}
            />
            <ToggleRow
              label="Skip songs that won’t play"
              description="Moves to the next song when one fails to load"
              checked={autoSkipOnError}
              onChange={(next) => void setAutoSkipOnError(next)}
            />
            <ToggleRow
              label="Pause when muted"
              description={
                isAndroid
                  ? 'Pauses when the phone or app volume reaches zero'
                  : 'Pauses when you turn the app volume to zero'
              }
              checked={pauseOnMute}
              onChange={(next) => void setPauseOnMute(next)}
            />
            <ToggleRow
              label="Resume on Bluetooth"
              description={
                isAndroid
                  ? 'Plays again when Bluetooth speakers or headphones connect'
                  : 'Android only'
              }
              checked={resumeOnBluetooth}
              onChange={(next) => void setResumeOnBluetooth(next)}
            />

            <SettingRow
              label="Playback speed"
              hint={
                isAndroid
                  ? 'Changes tempo without changing pitch'
                  : 'Faster also sounds higher, slower sounds lower'
              }
            >
              <div className="seg tabular-nums" role="group" aria-label="Playback speed">
                {SPEED_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={Math.abs(playbackSpeed - option.value) < 0.01}
                    onClick={() => void setPlaybackSpeed(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </SettingRow>

            {/* The Android player has no crossfade. */}
            {!isAndroid && (
              <SettingRow
                label="Crossfade"
                hint="Blends the end of one song into the next, up to 12 seconds"
              >
                <input
                  type="range"
                  aria-label="Crossfade duration in seconds"
                  min={0}
                  max={12}
                  step={1}
                  value={crossfadeSecs}
                  onChange={(e) => void setCrossfade(Number(e.target.value))}
                  style={{
                    background: `linear-gradient(to right, var(--acc) ${(crossfadeSecs / 12) * 100}%, var(--line) ${(crossfadeSecs / 12) * 100}%)`,
                  }}
                  className="cueform-range h-[3px] w-48 rounded-full max-md:my-4"
                />
                <span className="w-10 text-right text-sm tabular-nums">
                  {crossfadeSecs === 0 ? 'Off' : `${crossfadeSecs}s`}
                </span>
              </SettingRow>
            )}

            <SettingRow label="Audio output" hint="Choose a speaker, DAC or Bluetooth device">
              <SelectMenu
                ariaLabel="Audio output device"
                disabled={!inTauri}
                value={audioDevices.find((d) => d.isActive && !d.isDefault)?.id ?? ''}
                options={[
                  { value: '', label: 'System default' },
                  ...audioDevices.map((device) => ({
                    value: device.id,
                    label: `${device.name} (${device.kind})`,
                  })),
                ]}
                onChange={(val) => void selectAudioOutputDevice(val || null)}
                align="right"
                className="w-[220px]"
              />
              <button
                type="button"
                aria-label="Refresh audio output devices"
                disabled={!inTauri || devicesLoading}
                onClick={() => {
                  setDevicesLoading(true);
                  void loadAudioOutputDevices().finally(() => setDevicesLoading(false));
                }}
                className="set-square"
              >
                <RefreshCw className={`h-4 w-4 ${devicesLoading ? 'animate-spin' : ''}`} />
              </button>
            </SettingRow>

            <SettingRow label="Playback logs" hint="Recent entries from stream loading and the audio engine">
              <button type="button" onClick={() => setLogsOpen(true)} className="v-btn">
                Open playback logs
              </button>
            </SettingRow>
            <SettingRow label="Diagnostics" hint="Checks yt-dlp, stream resolvers and audio output, with a report to copy">
              <button type="button" onClick={() => setDiagnosticsOpen(true)} className="v-btn">
                Run diagnostics
              </button>
            </SettingRow>

            <h3>Quality and data</h3>
            <QualitySelector
              label="Streaming on Wi-Fi"
              description="Also used on wired connections"
              value={wifiQuality}
              onChange={(q) => void setWifiQuality(q)}
            />
            <QualitySelector
              label="Streaming on mobile data"
              description="Used when the device reports a mobile connection"
              value={cellularQuality}
              onChange={(q) => void setCellularQuality(q)}
            />
            <QualitySelector
              label="Downloads"
              description="Quality of saved songs and playlists"
              value={downloadQuality}
              onChange={(q) => void setDownloadQuality(q)}
            />
            <ToggleRow
              label="Data Saver"
              description="Streams in low quality and does not load the next song early"
              checked={dataSaver}
              onChange={(next) => void setDataSaver(next)}
            />
            <ToggleRow
              label="Offline only"
              description="Plays downloaded songs only, without streaming"
              checked={offlineMode}
              onChange={(next) => {
                void setOfflineMode(next);
                showToast(next ? 'Offline-only mode enabled' : 'Offline-only mode disabled');
              }}
            />

            <h3>Hide from results</h3>
            <ToggleRow
              label="Explicit songs"
              description="Songs marked explicit, in Home, Search and Library"
              checked={hideExplicit}
              onChange={(next) => void setHideExplicit(next)}
            />
            <ToggleRow
              label="Video songs"
              description="Music videos, lyric videos and long video uploads"
              checked={hideVideoSongs}
              onChange={(next) => void setHideVideoSongs(next)}
            />
            <ToggleRow
              label="YouTube Shorts"
              description="Clips of 65 seconds or less"
              checked={hideShorts}
              onChange={(next) => void setHideShorts(next)}
            />

            <SettingRow
              label={`Blocked artists (${blockedArtists.length})`}
              hint={blockedArtists.length === 0 ? 'None yet. Use a song’s menu to block an artist.' : undefined}
            >
              {blockedArtists.map((artist) => (
                <span key={artist} className="inline-flex max-w-full items-center rounded-md bg-soft pl-3 text-sm">
                  <span className="truncate">{artist}</span>
                  <button
                    type="button"
                    aria-label={`Unblock ${artist}`}
                    onClick={() => void unblockArtist(artist)}
                    className="set-square"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </span>
              ))}
            </SettingRow>
            <SettingRow
              label={`Disliked songs (${dislikedTracks.length})`}
              hint={dislikedTracks.length === 0 ? 'None yet. Use a song’s menu to dislike it.' : undefined}
            >
              {dislikedTracks.map((key) => {
                const sep = key.indexOf(':');
                const pluginId = sep >= 0 ? key.slice(0, sep) : 'ytmusic';
                const id = sep >= 0 ? key.slice(sep + 1) : key;
                const known = [...likedTracks, ...history].find((t) => mediaKey(t.pluginId, t.id) === key);
                const label = known ? [known.title, known.artists[0]].filter(Boolean).join(', ') : key;
                return (
                  <span key={key} className="inline-flex max-w-full items-center rounded-md bg-soft pl-3 text-sm">
                    <span className="truncate">{label}</span>
                    <button
                      type="button"
                      aria-label={`Remove dislike for ${label}`}
                      onClick={() =>
                        void toggleDislikeTrack(
                          known ?? { id, pluginId, title: label, artists: [], durationMs: 0 },
                        )
                      }
                      className="set-square"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </span>
                );
              })}
            </SettingRow>
          </SettingsSection>

          <SettingsSection {...sectionProps('appearance')}>
            <AppearanceControl
              label="Theme"
              hint="System follows your device setting."
              value={theme}
              onChange={(v) => void setTheme(v)}
              options={[
                { value: 'system', label: 'System' },
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
              ]}
            />
            <AppearanceControl
              label="List density"
              hint="Row height and spacing. Text size and touch targets stay the same."
              value={density}
              onChange={(v) => void setDensity(v)}
              options={[
                { value: 'compact', label: 'Compact' },
                { value: 'comfortable', label: 'Comfortable' },
                { value: 'spacious', label: 'Spacious' },
              ]}
            />
            <AppearanceControl
              label="Artwork crop"
              hint="Fill trims the black bars from YouTube thumbnails. Square album art is never cropped."
              value={artCrop}
              onChange={(v) => void setArtCrop(v)}
              options={[
                { value: 'fill', label: 'Fill' },
                { value: 'off', label: 'Off' },
              ]}
            />
            <AppearanceControl
              label="Reduce motion"
              hint="System follows your device setting. On removes slides, staggers and scaling."
              value={reduceMotion}
              onChange={(v) => void setReduceMotion(v)}
              options={[
                { value: 'system', label: 'System' },
                { value: 'on', label: 'On' },
                { value: 'off', label: 'Off' },
              ]}
            />
          </SettingsSection>

          <SettingsSection {...sectionProps('sync')}>
            <h3 className="pt-0!">YouTube Music account</h3>
            <SettingRow
              label={hasYtmusicCookie ? 'Signed in' : 'Anonymous mode'}
              hint="Sign in to see your YouTube Music playlists, download them and get fewer bot checks."
            >
              {!hasYtmusicCookie ? (
                <button
                  type="button"
                  disabled={!inTauri || busy}
                  onClick={() => void handleSignIn()}
                  className="v-btn v-btn-primary"
                >
                  Sign in to YouTube Music
                </button>
              ) : (
                <>
                  <button type="button" onClick={() => setActiveTab('library')} className="v-btn v-btn-primary">
                    Browse YouTube playlists
                  </button>
                  <button
                    type="button"
                    disabled={!inTauri || busy}
                    onClick={() => void handleClearCookie()}
                    className="v-btn text-bad!"
                  >
                    Sign out
                  </button>
                </>
              )}
            </SettingRow>

            <form onSubmit={(e) => void handleSaveCookie(e)}>
              <SettingRow label="Or paste a Cookie header">
                <div className="flex items-center gap-1">
                  <input
                    type={showCookie ? 'text' : 'password'}
                    value={cookieInput}
                    onChange={(e) => setCookieInput(e.target.value)}
                    aria-label="YouTube Music Cookie header"
                    placeholder="Paste YouTube Music Cookie header"
                    className="v-input set-input w-[240px] max-w-[calc(100vw-90px)]"
                  />
                  <button
                    type="button"
                    aria-label={showCookie ? 'Hide cookie' : 'Show cookie'}
                    onClick={() => setShowCookie((prev) => !prev)}
                    className="set-square"
                  >
                    {showCookie ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <button type="submit" disabled={!inTauri || !cookieInput.trim() || busy} className="v-btn">
                  Save cookie
                </button>
                {hasYtmusicCookie && (
                  <button
                    type="button"
                    disabled={!inTauri || busy}
                    onClick={() => void handleClearCookie()}
                    className="v-btn text-bad!"
                  >
                    Clear cookie
                  </button>
                )}
              </SettingRow>
            </form>

            <h3>Cloud sync across devices</h3>
            {syncStatus.configured ? (
              <>
                <SettingRow
                  label={`Connected (@${syncStatus.githubUser ?? 'github'})`}
                  hint={
                    <>
                      {syncStatus.syncedPlaylistsCount} playlists, {syncStatus.syncedDownloadsCount} synced downloads
                      {syncStatus.lastSyncedAt
                        ? `, last synced ${new Date(syncStatus.lastSyncedAt * 1000).toLocaleString()}`
                        : ''}
                      {syncStatus.lastError && <span className="block text-warn">{syncStatus.lastError}</span>}
                    </>
                  }
                >
                  <button
                    type="button"
                    disabled={!inTauri || syncing}
                    onClick={async () => {
                      const res = await syncNow(false);
                      if (res) {
                        showToast(
                          `Synced (${res.playlistsUpdated} playlist updates, ${res.downloadsQueued} downloads queued)`,
                        );
                      }
                    }}
                    className="v-btn v-btn-primary"
                  >
                    {syncing && <Loader2 className="h-4 w-4 animate-spin" />}
                    {syncing ? 'Syncing' : 'Sync now'}
                  </button>
                  <button
                    type="button"
                    disabled={!inTauri || syncing}
                    onClick={() => void disconnectSync()}
                    className="v-btn text-bad!"
                  >
                    Disconnect
                  </button>
                </SettingRow>
                <label className="set-row min-h-[56px] cursor-pointer flex-nowrap!">
                  <span className="set-label">Auto-download synced tracks</span>
                  <input
                    type="checkbox"
                    checked={syncStatus.syncDownloads}
                    onChange={(e) => void setSyncOptions(e.target.checked, syncStatus.wifiOnlyDownloads)}
                    className="h-5 w-5 shrink-0 accent-acc"
                  />
                </label>
                <label className="set-row min-h-[56px] cursor-pointer flex-nowrap!">
                  <span className="set-label">Download over Wi-Fi only</span>
                  <input
                    type="checkbox"
                    disabled={!syncStatus.syncDownloads}
                    checked={syncStatus.wifiOnlyDownloads}
                    onChange={(e) => void setSyncOptions(syncStatus.syncDownloads, e.target.checked)}
                    className="h-5 w-5 shrink-0 accent-acc disabled:opacity-40"
                  />
                </label>
              </>
            ) : (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!syncTokenInput.trim()) {
                    return;
                  }
                  const res = await connectSync(syncTokenInput);
                  if (res) {
                    setSyncTokenInput('');
                    showToast(`Connected to @${res.status.githubUser ?? 'GitHub'} and synced`);
                  }
                }}
              >
                <SettingRow
                  label="Not connected"
                  hint="Syncs playlists, liked songs, settings and downloads through a private GitHub Gist. Paste the same token on each device."
                >
                  <button
                    type="button"
                    onClick={async () => {
                      if (inTauri) {
                        try {
                          await openExternalUrl(GITHUB_TOKEN_URL);
                          return;
                        } catch {
                          // Fall back to window.open if OS launcher fails.
                        }
                      }
                      window.open(GITHUB_TOKEN_URL, '_blank', 'noopener,noreferrer');
                    }}
                    className="v-btn"
                  >
                    Open GitHub token page
                    <ExternalLink className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard
                        ?.writeText(GITHUB_TOKEN_URL)
                        .then(() => showToast('GitHub token URL copied'))
                        .catch(() => {});
                    }}
                    className="v-btn"
                  >
                    Copy link
                  </button>
                </SettingRow>
                <div className="flex flex-wrap items-center gap-2 pb-2">
                  <div className="flex min-w-[220px] flex-1 items-center gap-1">
                    <input
                      type={showSyncToken ? 'text' : 'password'}
                      value={syncTokenInput}
                      onChange={(e) => setSyncTokenInput(e.target.value)}
                      aria-label="GitHub personal access token"
                      placeholder="Paste GitHub Personal Access Token (ghp_...)"
                      className="v-input set-input flex-1"
                    />
                    <button
                      type="button"
                      aria-label={showSyncToken ? 'Hide token' : 'Show token'}
                      onClick={() => setShowSyncToken((prev) => !prev)}
                      className="set-square"
                    >
                      {showSyncToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  <button
                    type="submit"
                    disabled={!inTauri || !syncTokenInput.trim() || syncing}
                    className="v-btn v-btn-primary"
                  >
                    {syncing ? 'Connecting' : 'Connect & sync'}
                  </button>
                </div>
              </form>
            )}

            {/* Remote control is device-local */}
            <div className="set-embed">
              {!isAndroid && <RemoteControlSection />}
              {isAndroid && <RemotePhoneSection />}
            </div>

            {!isAndroid && (
              <>
                <h3>Discord Rich Presence</h3>
                <ToggleRow
                  label="Show what’s playing on Discord"
                  description="Song and elapsed time, or “In Cueform” when idle"
                  checked={discordRpcEnabled}
                  onChange={(next) => void setDiscordRpc(next, discordAppIdInput.trim())}
                />
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void setDiscordRpc(discordRpcEnabled, discordAppIdInput.trim()).then(() =>
                      showToast('Discord Rich Presence settings saved'),
                    );
                  }}
                >
                  <SettingRow
                    label={<label htmlFor="discord-app-id">Custom Discord application ID</label>}
                    hint="Optional. Leave blank to use Cueform’s own."
                  >
                    <input
                      id="discord-app-id"
                      type="text"
                      value={discordAppIdInput}
                      onChange={(e) => setDiscordAppIdInput(e.target.value)}
                      placeholder="Default: 1579132044141662360"
                      className="v-input set-input w-[240px] max-w-full"
                    />
                    <button type="submit" className="v-btn">
                      Save ID
                    </button>
                  </SettingRow>
                </form>
              </>
            )}
          </SettingsSection>

          <SettingsSection {...sectionProps('plugins')}>
            <SettingRow label="Plugins page" hint="See the path a song takes through your plugins">
              <button type="button" onClick={() => setActiveTab('plugins')} className="v-btn">
                Open plugins
              </button>
            </SettingRow>
            <div className="set-embed border-t border-line">
              <PluginsView />
            </div>
          </SettingsSection>

          <SettingsSection {...sectionProps('storage')}>
            <SettingRow
              label="Downloads and cache"
              hint={
                <span className="tabular-nums">
                  {storageStats.downloadedTracks} downloaded,{' '}
                  {cacheStats?.songCacheFiles ?? cacheStats?.cachedTracks ?? storageStats.cachedTracks} cached,{' '}
                  {formatBytes(storageStats.totalBytes)} of downloads
                  {cacheStats ? `, ${formatBytes(cacheStats.songCacheBytes)} song cache` : ''}
                </span>
              }
            >
              {confirmClearStorage ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      void clearAllDownloads();
                      setConfirmClearStorage(false);
                    }}
                    className="v-btn border-bad! bg-bad! text-canvas!"
                  >
                    Confirm delete all
                  </button>
                  <button type="button" onClick={() => setConfirmClearStorage(false)} className="v-btn">
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={storageStats.totalBytes === 0 && storageStats.downloadedTracks === 0}
                  onClick={() => setConfirmClearStorage(true)}
                  className="v-btn text-bad!"
                >
                  Clear all downloads
                </button>
              )}
            </SettingRow>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const songMb = Number(songLimitInput) || songCacheLimitMb;
                const imageMb = Number(imageLimitInput) || imageCacheLimitMb;
                void updateCacheLimits(songMb, imageMb).then(() => {
                  showToast('Cache limits updated');
                });
              }}
            >
              <SettingRow
                label={<label htmlFor="song-cache-limit">Song cache limit (MB)</label>}
                hint={`${cacheStats ? `${formatBytes(cacheStats.songCacheBytes)} used. ` : ''}Oldest songs are removed past the limit.`}
              >
                <input
                  id="song-cache-limit"
                  type="number"
                  min={32}
                  max={10240}
                  value={songLimitInput}
                  onChange={(e) => setSongLimitInput(e.target.value)}
                  className="v-input set-input w-28 tabular-nums"
                />
                <button
                  type="button"
                  disabled={!inTauri || busy}
                  onClick={() => void clearSongCache().then(() => showToast('Song cache cleared'))}
                  className="v-btn"
                >
                  Clear song cache
                </button>
              </SettingRow>
              <SettingRow
                label={<label htmlFor="image-cache-limit">Image cache limit (MB)</label>}
                hint={`${
                  typeof cacheStats?.imageCacheBytes === 'number'
                    ? `${formatBytes(cacheStats.imageCacheBytes)} used. `
                    : ''
                }Saved, but images are not trimmed to it yet.`}
              >
                <input
                  id="image-cache-limit"
                  type="number"
                  min={16}
                  max={2048}
                  value={imageLimitInput}
                  onChange={(e) => setImageLimitInput(e.target.value)}
                  className="v-input set-input w-28 tabular-nums"
                />
                <button
                  type="button"
                  onClick={() =>
                    void clearImageCache()
                      .then(() => queryClient.invalidateQueries())
                      .then(() => showToast('Image cache cleared'))
                  }
                  className="v-btn"
                >
                  Clear image cache
                </button>
              </SettingRow>
              <div className="flex justify-end pb-2">
                <button type="submit" className="v-btn v-btn-primary">
                  Save cache limits
                </button>
              </div>
            </form>

            <h3>Bring your library over</h3>
            <SettingRow
              label="Import library archive"
              hint="Choose the ZIP saved with Export for Cueform in the old app. This merges playlists, likes, history and available audio, and fills missing preferences. Keep the old app and review any skipped items."
            >
              <button
                type="button"
                className="v-btn"
                disabled={!inTauri || backupBusy || importingFolder}
                onClick={() => void transferLibrary(false)}
              >
                Choose transfer archive
              </button>
              {isAndroid && (
                <button
                  type="button"
                  className="v-btn"
                  disabled={!inTauri || backupBusy || importingFolder}
                  onClick={() => void transferLibrary(false)}
                >
                  Import from Vesper
                </button>
              )}
            </SettingRow>
            {transferReport && (
              <p role="status" className="whitespace-pre-wrap pb-2 text-sm">
                {transferReport}
              </p>
            )}

            {vesperFound && (
              <SettingRow
                label="Import from Vesper again"
                hint="Adds anything from the Vesper app on this computer that is missing here: playlists, likes, history and downloads. Nothing in Cueform is replaced or removed."
              >
                <button
                  type="button"
                  className="v-btn"
                  disabled={backupBusy || importingFolder}
                  onClick={() => void handleImportVesperAgain()}
                >
                  Import from Vesper again
                </button>
              </SettingRow>
            )}

            <SettingRow
              label="Playlists and likes backup"
              hint="Choose the JSON exported from Storage & Backup in the old app. This imports playlists and likes. Settings, history and audio files are outside this backup. Keep your source library and use Import audio folder for accessible files."
            >
              <button
                type="button"
                disabled={!inTauri || backupBusy || importingFolder}
                onClick={() => void handleImportAudioFolder()}
                className="v-btn"
              >
                {importingFolder ? 'Importing folder' : 'Import audio folder'}
              </button>
              <button
                type="button"
                disabled={!inTauri || backupBusy}
                onClick={() => void handleExportBackup()}
                className="v-btn v-btn-primary"
              >
                Export JSON
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleImportFile(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={!inTauri || backupBusy}
                onClick={() => fileInputRef.current?.click()}
                className="v-btn"
              >
                Import JSON file
              </button>
              <button type="button" onClick={() => setShowImportPaste((prev) => !prev)} className="v-btn">
                {showImportPaste ? 'Hide paste' : 'Paste JSON'}
              </button>
            </SettingRow>

            {showImportPaste && (
              <div className="space-y-2 pb-3">
                <textarea
                  value={importJsonInput}
                  onChange={(e) => setImportJsonInput(e.target.value)}
                  rows={5}
                  aria-label="Backup JSON to import"
                  placeholder="Paste exported Cueform backup JSON"
                  className="v-input w-full p-2.5 font-mono text-xs"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={!inTauri || backupBusy || !importJsonInput.trim()}
                    onClick={() => void runImportBackup(importJsonInput)}
                    className="v-btn v-btn-primary"
                  >
                    Import pasted backup
                  </button>
                </div>
              </div>
            )}

            {backupJsonPreview && (
              <div className="space-y-2 pb-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-ink-2">Exported backup JSON (copied to clipboard)</span>
                  <button type="button" onClick={() => setBackupJsonPreview(null)} className="v-btn">
                    Close
                  </button>
                </div>
                <textarea
                  readOnly
                  value={backupJsonPreview}
                  rows={4}
                  aria-label="Exported backup JSON"
                  onFocus={(e) => e.currentTarget.select()}
                  className="v-input w-full p-2 font-mono text-xs text-ink-2"
                />
              </div>
            )}
          </SettingsSection>

          <SettingsSection {...sectionProps('system')}>
            <SettingRow
              label={isAndroid ? 'System equalizer' : 'Equalizer'}
              hint={isAndroid ? 'Android’s own audio effects' : '5 bands with presets'}
            >
              <button
                type="button"
                disabled={!inTauri || busy}
                onClick={() => {
                  if (isAndroid) {
                    void openEqualizer();
                  } else {
                    setEqOpen(true);
                  }
                }}
                className="v-btn"
              >
                {isAndroid ? 'Open system equalizer' : 'Open equalizer'}
              </button>
              <button type="button" onClick={() => setActiveTab('sound')} className="v-btn">
                Open Sound
              </button>
            </SettingRow>

            {!isAndroid && (
              <ToggleRow
                label="Close to the system tray"
                description="Keeps playing when you close the window. Quit from the tray menu."
                checked={closeToTray}
                onChange={(next) => void setCloseToTray(next)}
              />
            )}

            {isAndroid && (
              <SettingRow
                label="Battery optimization"
                hint="Allow background use so battery savers do not stop playback when the screen is off."
              >
                <button
                  type="button"
                  disabled={!inTauri || busy}
                  onClick={() => void openBatteryOptimization()}
                  className="v-btn"
                >
                  Disable battery optimization
                </button>
              </SettingRow>
            )}

            <SettingRow
              label="yt-dlp fallback engine"
              hint={
                <>
                  {isAndroid
                    ? 'Update the built-in yt-dlp used to load streams'
                    : 'Download or update the standalone yt-dlp used as a fallback'}
                  {ytdlpStatus && <span className="block font-mono text-xs">{ytdlpStatus}</span>}
                </>
              }
            >
              <button type="button" disabled={!inTauri || busy} onClick={() => void updateYtDlp()} className="v-btn">
                <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
                Update yt-dlp
              </button>
            </SettingRow>

            <SettingRow
              label="App updates"
              hint={
                <span className="tabular-nums">
                  You have v{currentVersion}.{' '}
                  {updateStatusMessage ?? 'Cueform checks for updates when it starts.'}
                </span>
              }
            >
              <button
                type="button"
                disabled={!inTauri || updateChecking || updateInstalling}
                onClick={() => void checkForUpdates(false)}
                className="v-btn"
              >
                {updateChecking && <Loader2 className="h-4 w-4 animate-spin" />}
                {updateChecking ? 'Checking' : 'Check for updates'}
              </button>
              {updateInfo?.available && (
                <button
                  type="button"
                  disabled={!inTauri || updateInstalling}
                  onClick={() => void installUpdate()}
                  className="v-btn v-btn-primary"
                >
                  {updateInstalling && <Loader2 className="h-4 w-4 animate-spin" />}
                  {updateInstalling ? 'Installing' : `Install v${updateInfo.latestVersion ?? 'latest'}`}
                </button>
              )}
            </SettingRow>
            {updateInfo?.available && updateInfo.notes && (
              <p className="whitespace-pre-wrap pb-2 text-sm text-ink-2">{updateInfo.notes}</p>
            )}
          </SettingsSection>
        </div>
      </div>

      <EqualizerModal open={eqOpen} onClose={() => setEqOpen(false)} />
      <PlaybackLogsModal open={logsOpen} onClose={() => setLogsOpen(false)} />
      <DiagnosticsModal open={diagnosticsOpen} onClose={() => setDiagnosticsOpen(false)} />
    </div>
  );
}
