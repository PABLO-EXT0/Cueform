import { exportTransferArchive, importTransferArchive } from '../../services/vesperMigration';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpCircle,
  BatteryCharging,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileJson,
  Filter,
  FolderPlus,
  HardDrive,
  KeyRound,
  ListMusic,
  Loader2,
  LogIn,
  LogOut,
  MessageSquare,
  Palette,
  Puzzle,
  RefreshCw,
  ScrollText,
  Sliders,
  Stethoscope,
  Trash2,
  Upload,
  Volume2,
  WifiOff,
  X,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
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

type SettingsSection =
  | 'playback'
  | 'appearance'
  | 'sync'
  | 'plugins'
  | 'storage'
  | 'system';

const GLASS_ACCORDION_CLASS =
  'v-glass-tile rounded-[20px] border border-white/[0.10] bg-white/[0.045]';

const FLAT_SECTION_CLASS =
  'rounded-[14px] border border-white/[0.06] bg-white/[0.03]';

const GLASS_SUBCARD_CLASS =
  'rounded-[var(--r-row)] border border-white/[0.06] bg-white/[0.03]';

const GLASS_INPUT_CLASS =
  'border border-white/[0.12] bg-white/[0.05] text-[#F4F1EA] placeholder:text-[#6D685E] outline-none transition-colors focus:border-[var(--accent-gold-border)] focus:bg-white/[0.08]';

const GLASS_BTN_SECONDARY_CLASS =
  'border border-white/[0.12] bg-white/[0.06] text-[#F4F1EA] transition-colors hover:border-white/[0.18] hover:bg-white/[0.11]';

const GLASS_BTN_ACCENT_CLASS =
  'bg-[var(--accent-gold)] font-semibold text-[#0B0D12] shadow-[0_6px_20px_-6px_rgba(var(--accent-rgb,212,175,106),0.5)] transition-all hover:brightness-110';

const GLASS_BTN_ACCENT_SOFT_CLASS =
  'border border-[var(--accent-gold-border)] bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] transition-colors hover:bg-[rgba(var(--accent-rgb,212,175,106),0.22)]';

const GLASS_BTN_DANGER_CLASS =
  'border border-[rgba(217,107,107,0.35)] bg-[rgba(217,107,107,0.12)] text-[#D96B6B] transition-colors hover:bg-[rgba(217,107,107,0.2)]';

const QUALITY_OPTIONS: { value: StreamQuality; label: string }[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

const SPEED_OPTIONS: { value: number; label: string }[] = [
  { value: 0.75, label: '0.75x' },
  { value: 1.0, label: '1x' },
  { value: 1.25, label: '1.25x' },
  { value: 1.5, label: '1.5x' },
  { value: 2.0, label: '2x' },
];

function QualitySelector({
  label,
  description,
  value,
  onChange,
}: {
  label: string;
  description: string;
  value: StreamQuality;
  onChange: (quality: StreamQuality) => void;
}) {
  return (
    <div className="flex flex-col justify-between gap-3 py-3 sm:flex-row sm:items-center">
      <div className="min-w-0">
        <p className="text-sm font-medium text-[#F4F1EA]">{label}</p>
        <p className="text-xs text-[#A09A8E]">{description}</p>
      </div>
      <div className="inline-flex shrink-0 gap-1 rounded-[var(--r-row)] border border-white/[0.1] bg-white/[0.04] p-1">
        {QUALITY_OPTIONS.map((option) => {
          const active = value === option.value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(option.value)}
              className={`min-h-[34px] rounded-[8px] px-3 py-1 text-xs font-medium transition-colors ${
                active
                  ? 'border border-[var(--accent-gold-border)] bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] shadow-[0_2px_12px_-4px_rgba(var(--accent-rgb,212,175,106),0.4)]'
                  : 'border border-transparent text-[#A09A8E] hover:bg-white/[0.05] hover:text-[#F4F1EA]'
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-[#F4F1EA]">{label}</p>
        <p className="text-xs text-[#A09A8E]">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border p-0.5 transition-all ${
          checked
            ? 'border-[var(--accent-gold-border)] bg-[var(--accent-gold)] shadow-[0_0_12px_rgba(var(--accent-rgb,212,175,106),0.3)]'
            : 'border-white/[0.14] bg-white/[0.08]'
        }`}
      >
        <span
          className={`h-4 w-4 rounded-full transition-transform ${
            checked
              ? 'translate-x-5 bg-[#0B0D12]'
              : 'translate-x-0 bg-[#A09A8E]'
          }`}
        />
      </button>
    </div>
  );
}

interface AppearanceControlProps<T extends string> {
  label: string;
  hint: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}

/** Labeled segmented control used by the Appearance section. */
function AppearanceControl<T extends string>({
  label,
  hint,
  value,
  options,
  onChange,
}: AppearanceControlProps<T>) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="min-w-0">
        <p className="text-sm font-medium text-[#F4F1EA]">{label}</p>
        <p className="text-xs text-[#A09A8E]">{hint}</p>
      </div>
      <div
        role="radiogroup"
        aria-label={label}
        className="flex shrink-0 gap-1 rounded-[var(--r-row)] border border-white/[0.1] bg-white/[0.04] p-1"
      >
        {options.map((opt, i) => {
          const selected = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(opt.value)}
              onKeyDown={(e) => {
                const keys: Record<string, number> = {
                  ArrowRight: 1,
                  ArrowDown: 1,
                  ArrowLeft: -1,
                  ArrowUp: -1,
                };
                let next = -1;
                if (e.key in keys) {
                  next = (i + keys[e.key] + options.length) % options.length;
                } else if (e.key === 'Home') {
                  next = 0;
                } else if (e.key === 'End') {
                  next = options.length - 1;
                }
                if (next < 0) return;
                e.preventDefault();
                onChange(options[next].value);
                const radios =
                  e.currentTarget.parentElement?.querySelectorAll<HTMLElement>(
                    '[role="radio"]',
                  );
                radios?.[next]?.focus();
              }}
              className={`press min-h-[44px] flex-1 rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-[var(--accent-gold)] sm:min-h-[36px] ${
                selected
                  ? 'border-[var(--accent-gold-border)] bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] shadow-[0_2px_12px_-4px_rgba(var(--accent-rgb,212,175,106),0.35)]'
                  : 'border-transparent text-[#A09A8E] hover:bg-white/[0.05] hover:text-[#F4F1EA]'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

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

function capitalizeWord(value: string): string {
  return value.length > 0 ? value[0].toUpperCase() + value.slice(1) : value;
}

/** Collapsible frosted-glass settings accordion card (zero backdrop-filter). */
function AccordionCard({
  id,
  title,
  subtitle,
  statusPill,
  statusTone = 'neutral',
  icon: Icon,
  isOpen,
  onToggle,
  children,
}: {
  id: SettingsSection;
  title: string;
  subtitle: string;
  statusPill?: string;
  statusTone?: 'neutral' | 'accent' | 'success';
  icon: typeof Volume2;
  isOpen: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section className={GLASS_ACCORDION_CLASS}>
      <button
        id={`settings-accordion-header-${id}`}
        type="button"
        aria-expanded={isOpen}
        aria-controls={`settings-accordion-panel-${id}`}
        onClick={onToggle}
        className={`flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors hover:bg-white/[0.03] focus-visible:outline-2 focus-visible:outline-[var(--accent-gold)] md:px-5 ${
          isOpen ? 'rounded-t-[20px]' : 'rounded-[20px]'
        }`}
      >
        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-colors ${
            isOpen
              ? 'border-[var(--accent-gold-border)] bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] shadow-[0_4px_16px_-6px_rgba(var(--accent-rgb,212,175,106),0.45)]'
              : 'border-white/[0.10] bg-white/[0.05] text-[#A09A8E]'
          }`}
        >
          <Icon className="h-5 w-5" strokeWidth={1.6} />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold tracking-tight text-[#F4F1EA] sm:text-base">
              {title}
            </span>
            {statusPill && (
              <span
                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                  statusTone === 'success'
                    ? 'border-[rgba(127,182,133,0.35)] bg-[rgba(127,182,133,0.12)] text-[#7FB685]'
                    : statusTone === 'accent'
                      ? 'border-[var(--accent-gold-border)] bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]'
                      : 'border-white/[0.10] bg-white/[0.05] text-[#A09A8E]'
                }`}
              >
                {statusPill}
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-xs text-[#A09A8E]">{subtitle}</p>
        </div>

        <ChevronDown
          className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
            isOpen ? 'rotate-180 text-[var(--accent-gold)]' : 'text-[#A09A8E]'
          }`}
          strokeWidth={1.75}
        />
      </button>

      {isOpen && (
        <div
          id={`settings-accordion-panel-${id}`}
          role="region"
          aria-labelledby={`settings-accordion-header-${id}`}
          className="screen-in border-t border-white/[0.07] px-4 pb-4 pt-3 md:px-5 md:pb-5"
        >
          {children}
        </div>
      )}
    </section>
  );
}

/** Application settings view organized into 6 frosted-glass collapsible accordions. */
export function SettingsView() {
  const queryClient = useQueryClient();
  const { isAndroid } = usePlatform();
  const inTauri = isTauriRuntime();
  const setActiveTab = useNavigationStore((s) => s.setActiveTab);
  const plugins = usePluginStore((s) => s.plugins);
  const activeCatalogPluginId = usePluginStore((s) => s.activeCatalogPluginId);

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
    Record<SettingsSection, boolean>
  >({
    playback: true,
    appearance: false,
    sync: false,
    plugins: false,
    storage: false,
    system: false,
  });

  const toggleSection = (section: SettingsSection) => {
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

  const playbackSubtitle = `Wi-Fi: ${formatQualityLabel(wifiQuality)} · Crossfade ${crossfadeSecs === 0 ? 'off' : `${crossfadeSecs}s`} · ${playbackSpeed}x${normalization ? ' · Normalized' : ''}`;
  const appearanceSubtitle = `Density: ${capitalizeWord(density)} · Art crop: ${artCrop === 'fill' ? 'Fill' : 'Off'} · Motion: ${capitalizeWord(reduceMotion)}`;
  const syncSubtitle = `${hasYtmusicCookie ? 'YT Music signed in' : 'YT Music anonymous'} · ${syncStatus.configured ? `Sync: @${syncStatus.githubUser ?? 'github'}` : 'Cloud sync off'}`;
  const pluginsSubtitle =
    plugins.length > 0
      ? `${enabledPluginsCount} of ${plugins.length} enabled${activeCatalogName ? ` · Catalog: ${activeCatalogName}` : ''}`
      : 'Installed plugins, resolvers & catalog store';
  const storageSubtitle = `${storageStats.downloadedTracks} downloaded (${formatBytes(storageStats.totalBytes)}) · Download: ${formatQualityLabel(downloadQuality)}${offlineMode ? ' · Offline' : ''}`;
  const systemSubtitle = `v${currentVersion} · ${isAndroid ? 'Android' : 'Desktop'} · Equalizer, yt-dlp & updates`;

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-4 md:p-6">
      <div className="border-b border-white/[0.08] pb-4">
        <h1 className="text-2xl font-semibold tracking-tight text-[#F4F1EA]">
          Settings
        </h1>
        <p className="mt-1 text-xs text-[#A09A8E]">
          Audio quality, appearance, account sync, plugins, storage, and system tools
        </p>
      </div>

      <div className="space-y-3">
        <AccordionCard
          id="playback"
          title="Audio & Playback"
          subtitle={playbackSubtitle}
          statusPill={
            offlineMode
              ? 'Offline only'
              : dataSaver
                ? 'Data Saver'
                : `${formatQualityLabel(wifiQuality)} audio`
          }
          statusTone={offlineMode || dataSaver ? 'accent' : 'neutral'}
          icon={Volume2}
          isOpen={expandedSections.playback}
          onToggle={() => toggleSection('playback')}
        >
          <div className="space-y-4">
            {/* Audio Quality & Playback */}
            <div className={`${FLAT_SECTION_CLASS} p-3.5 md:p-4`}>
              <div className="mb-2 flex items-center gap-2">
                <Volume2
                  className="h-4 w-4 text-[var(--accent-gold)]"
                  strokeWidth={1.5}
                />
                <h2 className="text-base font-semibold text-[#F4F1EA]">
                  Audio quality &amp; playback
                </h2>
              </div>

              <div className="divide-y divide-white/[0.08]">
                <QualitySelector
                  label="Wi-Fi streaming quality"
                  description="Preferred bitrate when connected to Wi-Fi or Ethernet"
                  value={wifiQuality}
                  onChange={(q) => void setWifiQuality(q)}
                />

                <QualitySelector
                  label="Cellular streaming quality"
                  description="Preferred bitrate on mobile data connections"
                  value={cellularQuality}
                  onChange={(q) => void setCellularQuality(q)}
                />

                <QualitySelector
                  label="Offline download quality"
                  description="Bitrate saved when downloading tracks and playlists"
                  value={downloadQuality}
                  onChange={(q) => void setDownloadQuality(q)}
                />

                <ToggleRow
                  label="Auto-play similar tracks"
                  description="Automatically queue related songs when the queue finishes"
                  checked={autoplay}
                  onChange={(next) => void setAutoplay(next)}
                />

                <ToggleRow
                  label="Volume normalization"
                  description="Balance loudness levels consistently across tracks"
                  checked={normalization}
                  onChange={(next) => void setNormalization(next)}
                />

                <ToggleRow
                  label="Offline-only mode"
                  description="Only play downloaded local files and prevent network streaming requests"
                  checked={offlineMode}
                  onChange={(next) => {
                    void setOfflineMode(next);
                    showToast(
                      next
                        ? 'Offline-only mode enabled'
                        : 'Offline-only mode disabled',
                    );
                  }}
                />

                <div className="flex flex-col justify-between gap-3 py-3 sm:flex-row sm:items-center">
                  <div>
                    <p className="text-sm font-medium text-[#F4F1EA]">
                      Playback speed
                    </p>
                    <p className="text-xs text-[#A09A8E]">
                      Adjust audio tempo without changing pitch
                    </p>
                  </div>
                  <div className="inline-flex flex-wrap gap-1 rounded-[var(--r-row)] border border-white/[0.1] bg-white/[0.04] p-1">
                    {SPEED_OPTIONS.map((option) => {
                      const active =
                        Math.abs(playbackSpeed - option.value) < 0.01;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => void setPlaybackSpeed(option.value)}
                          className={`min-h-[34px] rounded-[8px] px-2.5 py-1 text-xs font-medium tabular-nums transition-colors ${
                            active
                              ? 'border border-[var(--accent-gold-border)] bg-[var(--accent-gold-soft)] text-[var(--accent-gold)] shadow-[0_2px_12px_-4px_rgba(var(--accent-rgb,212,175,106),0.4)]'
                              : 'border border-transparent text-[#A09A8E] hover:bg-white/[0.05] hover:text-[#F4F1EA]'
                          }`}
                        >
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Crossfade (0-12s) */}
                <div className="flex flex-col justify-between gap-3 py-3 sm:flex-row sm:items-center">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#F4F1EA]">
                      Crossfade
                    </p>
                    <p className="text-xs text-[#A09A8E]">
                      Smoothly blend the end of one track into the next (0–12s)
                    </p>
                  </div>
                  <div className="flex items-center gap-3 sm:w-64">
                    <input
                      type="range"
                      aria-label="Crossfade duration in seconds"
                      min={0}
                      max={12}
                      step={1}
                      value={crossfadeSecs}
                      onChange={(e) =>
                        void setCrossfade(Number(e.target.value))
                      }
                      style={{
                        background: `linear-gradient(to right, var(--accent-gold) ${(crossfadeSecs / 12) * 100}%, rgba(255, 255, 255, 0.14) ${(crossfadeSecs / 12) * 100}%)`,
                      }}
                      className="cueform-range h-[3px] flex-1 rounded-full"
                    />
                    <span className="w-10 text-right text-xs font-medium tabular-nums text-[var(--accent-gold)]">
                      {crossfadeSecs === 0 ? 'Off' : `${crossfadeSecs}s`}
                    </span>
                  </div>
                </div>

                <ToggleRow
                  label="Skip silence"
                  description="Trim silent intros, outros, and quiet gaps during playback"
                  checked={skipSilence}
                  onChange={(next) => void setSkipSilence(next)}
                />

                <ToggleRow
                  label="SponsorBlock auto-skip"
                  description="Automatically skip non-music intros, sponsors, and intermissions on YouTube streams"
                  checked={sponsorblockEnabled}
                  onChange={(next) => void setSponsorblockEnabled(next)}
                />

                <ToggleRow
                  label="Auto-skip on error"
                  description="Advance to the next queued track if a stream fails to resolve or decode"
                  checked={autoSkipOnError}
                  onChange={(next) => void setAutoSkipOnError(next)}
                />

                <ToggleRow
                  label="Data Saver"
                  description="Constrain streaming bitrate and prefetching to reduce mobile and metered data usage"
                  checked={dataSaver}
                  onChange={(next) => void setDataSaver(next)}
                />

                <ToggleRow
                  label="Pause when muted"
                  description="Automatically pause playback when system or player volume is muted"
                  checked={pauseOnMute}
                  onChange={(next) => void setPauseOnMute(next)}
                />

                <ToggleRow
                  label="Resume on Bluetooth (Android)"
                  description="Resume playback when a trusted Bluetooth audio output reconnects"
                  checked={resumeOnBluetooth}
                  onChange={(next) => void setResumeOnBluetooth(next)}
                />

                {/* Audio Output Device selector */}
                <div className="flex flex-col justify-between gap-3 py-3 sm:flex-row sm:items-center">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#F4F1EA]">
                      Audio output device
                    </p>
                    <p className="text-xs text-[#A09A8E]">
                      Route audio to a specific speaker, DAC, or Bluetooth output
                    </p>
                  </div>
                  <div className="flex min-w-0 items-center gap-2">
                    <SelectMenu
                      ariaLabel="Audio output device"
                      disabled={!inTauri}
                      value={
                        audioDevices.find((d) => d.isActive && !d.isDefault)
                          ?.id ?? ''
                      }
                      options={[
                        { value: '', label: 'System default' },
                        ...audioDevices.map((device) => ({
                          value: device.id,
                          label: `${device.name} (${device.kind})`,
                        })),
                      ]}
                      onChange={(val) =>
                        void selectAudioOutputDevice(val || null)
                      }
                      align="right"
                      className="min-w-0 flex-1 sm:w-[220px] sm:flex-initial"
                    />
                    <button
                      type="button"
                      aria-label="Refresh audio output devices"
                      disabled={!inTauri || devicesLoading}
                      onClick={() => {
                        setDevicesLoading(true);
                        void loadAudioOutputDevices().finally(() =>
                          setDevicesLoading(false),
                        );
                      }}
                      className={`flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-[var(--r-row)] text-[#A09A8E] disabled:opacity-45 ${GLASS_BTN_SECONDARY_CLASS}`}
                    >
                      <RefreshCw
                        className={`h-4 w-4 ${devicesLoading ? 'animate-spin' : ''}`}
                        strokeWidth={1.5}
                      />
                    </button>
                  </div>
                </div>

                {/* Playback Logs button */}
                <div className="flex flex-col justify-between gap-3 pt-3 sm:flex-row sm:items-center">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#F4F1EA]">
                      Playback diagnostics
                    </p>
                    <p className="text-xs text-[#A09A8E]">
                      Inspect recent resolver, stream, and audio engine log entries
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLogsOpen(true)}
                    className={`inline-flex min-h-[38px] shrink-0 items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium ${GLASS_BTN_SECONDARY_CLASS}`}
                  >
                    <ScrollText
                      className="h-4 w-4 text-[var(--accent-gold)]"
                      strokeWidth={1.5}
                    />
                    <span>Open playback logs</span>
                  </button>
                </div>

                {/* Diagnostics button */}
                <div className="flex flex-col justify-between gap-3 pt-3 sm:flex-row sm:items-center">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#F4F1EA]">
                      Diagnostics
                    </p>
                    <p className="text-xs text-[#A09A8E]">
                      Check yt-dlp, stream resolvers and the audio output, then copy a report
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDiagnosticsOpen(true)}
                    className={`inline-flex min-h-[38px] shrink-0 items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium ${GLASS_BTN_SECONDARY_CLASS}`}
                  >
                    <Stethoscope
                      className="h-4 w-4 text-[var(--accent-gold)]"
                      strokeWidth={1.5}
                    />
                    <span>Run diagnostics</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Content & Discovery Filters */}
            <div className={`${FLAT_SECTION_CLASS} space-y-4 p-3.5 md:p-4`}>
              <div className="flex items-center gap-2">
                <Filter
                  className="h-4 w-4 text-[var(--accent-gold)]"
                  strokeWidth={1.5}
                />
                <h2 className="text-base font-semibold text-[#F4F1EA]">
                  Content &amp; discovery filters
                </h2>
              </div>

              <div className="divide-y divide-white/[0.08]">
                <ToggleRow
                  label="Hide explicit tracks"
                  description="Filter out songs marked as explicit across Home, Search, and Library"
                  checked={hideExplicit}
                  onChange={(next) => void setHideExplicit(next)}
                />
                <ToggleRow
                  label="Hide video songs"
                  description="Hide music video, lyric video, and long video uploads from track lists"
                  checked={hideVideoSongs}
                  onChange={(next) => void setHideVideoSongs(next)}
                />
                <ToggleRow
                  label="Hide YouTube Shorts"
                  description="Hide short-form clips up to 65 seconds from feeds and search results"
                  checked={hideShorts}
                  onChange={(next) => void setHideShorts(next)}
                />
              </div>

              <div className="grid gap-4 border-t border-white/[0.08] pt-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <p className="text-xs font-medium text-[#F4F1EA]">
                    Blocked artists ({blockedArtists.length})
                  </p>
                  {blockedArtists.length === 0 ? (
                    <p className="rounded-[var(--r-row)] border border-dashed border-white/[0.12] bg-white/[0.03] px-3 py-3 text-xs text-[#6D685E]">
                      No blocked artists. Use the track menu to block an artist.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {blockedArtists.map((artist) => (
                        <span
                          key={artist}
                          className="inline-flex items-center gap-1.5 rounded-[8px] border border-white/[0.1] bg-white/[0.05] px-2.5 py-1 text-xs text-[#F4F1EA]"
                        >
                          <span>{artist}</span>
                          <button
                            type="button"
                            aria-label={`Unblock ${artist}`}
                            onClick={() => void unblockArtist(artist)}
                            className="rounded-[4px] p-0.5 text-[#A09A8E] transition-colors hover:bg-white/[0.1] hover:text-[#F4F1EA]"
                          >
                            <X className="h-3 w-3" strokeWidth={1.5} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-medium text-[#F4F1EA]">
                    Disliked songs ({dislikedTracks.length})
                  </p>
                  {dislikedTracks.length === 0 ? (
                    <p className="rounded-[var(--r-row)] border border-dashed border-white/[0.12] bg-white/[0.03] px-3 py-3 text-xs text-[#6D685E]">
                      No disliked tracks. Use the track menu to dislike a song.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {dislikedTracks.map((key) => {
                        const sep = key.indexOf(':');
                        const pluginId = sep >= 0 ? key.slice(0, sep) : 'ytmusic';
                        const id = sep >= 0 ? key.slice(sep + 1) : key;
                        const known = [...likedTracks, ...history].find(
                          (t) => mediaKey(t.pluginId, t.id) === key,
                        );
                        const label = known
                          ? `${known.title} — ${known.artists[0] ?? ''}`
                          : key;
                        return (
                          <span
                            key={key}
                            className="inline-flex max-w-full items-center gap-1.5 rounded-[8px] border border-white/[0.1] bg-white/[0.05] px-2.5 py-1 text-xs text-[#F4F1EA]"
                          >
                            <span className="truncate">{label}</span>
                            <button
                              type="button"
                              aria-label={`Remove dislike for ${label}`}
                              onClick={() =>
                                void toggleDislikeTrack(
                                  known ?? {
                                    id,
                                    pluginId,
                                    title: label,
                                    artists: [],
                                    durationMs: 0,
                                  },
                                )
                              }
                              className="shrink-0 rounded-[4px] p-0.5 text-[#A09A8E] transition-colors hover:bg-white/[0.1] hover:text-[#F4F1EA]"
                            >
                              <X className="h-3 w-3" strokeWidth={1.5} />
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </AccordionCard>

        <AccordionCard
          id="appearance"
          title="Appearance"
          subtitle={appearanceSubtitle}
          statusPill={capitalizeWord(density)}
          icon={Palette}
          isOpen={expandedSections.appearance}
          onToggle={() => toggleSection('appearance')}
        >
          <div className="space-y-3">
            <div className={`${FLAT_SECTION_CLASS} p-3.5`}>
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
            </div>
            <div className={`${FLAT_SECTION_CLASS} p-3.5`}>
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
            </div>
            <div className={`${FLAT_SECTION_CLASS} p-3.5`}>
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
            </div>
          </div>
        </AccordionCard>

        <AccordionCard
          id="sync"
          title="Accounts & Sync"
          subtitle={syncSubtitle}
          statusPill={
            syncStatus.configured
              ? 'Synced'
              : hasYtmusicCookie
                ? 'Signed in'
                : 'Local only'
          }
          statusTone={
            syncStatus.configured || hasYtmusicCookie ? 'success' : 'neutral'
          }
          icon={Cloud}
          isOpen={expandedSections.sync}
          onToggle={() => toggleSection('sync')}
        >
          <div className="space-y-4">
            {/* YouTube Music Account */}
            <div className={`${FLAT_SECTION_CLASS} space-y-4 p-3.5 md:p-4`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <KeyRound
                    className="h-4 w-4 text-[var(--accent-gold)]"
                    strokeWidth={1.5}
                  />
                  <h2 className="text-base font-semibold text-[#F4F1EA]">
                    YouTube Music account
                  </h2>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-0.5 text-xs font-medium ${
                    hasYtmusicCookie
                      ? 'border-[rgba(127,182,133,0.35)] bg-[rgba(127,182,133,0.12)] text-[#7FB685]'
                      : 'border-white/[0.1] bg-white/[0.05] text-[#A09A8E]'
                  }`}
                >
                  {hasYtmusicCookie && (
                    <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                  )}
                  <span>
                    {hasYtmusicCookie ? 'Signed in' : 'Anonymous mode'}
                  </span>
                </span>
              </div>

              <p className="text-xs text-[#A09A8E]">
                Sign in to fetch personal YouTube Music playlists for offline download and reduce bot-check interruptions.
              </p>

              <div className="flex flex-wrap gap-2">
                {!hasYtmusicCookie ? (
                  <button
                    type="button"
                    disabled={!inTauri || busy}
                    onClick={() => void handleSignIn()}
                    className={`inline-flex min-h-[40px] items-center justify-center gap-2 rounded-full px-4 py-2 text-xs disabled:opacity-45 ${GLASS_BTN_ACCENT_CLASS}`}
                  >
                    <LogIn className="h-4 w-4" strokeWidth={1.5} />
                    <span>Sign in to YouTube Music</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setActiveTab('library')}
                      className={`inline-flex min-h-[40px] items-center justify-center gap-2 rounded-full px-4 py-2 text-xs ${GLASS_BTN_ACCENT_CLASS}`}
                    >
                      <ListMusic className="h-4 w-4" strokeWidth={1.5} />
                      <span>Browse YouTube playlists</span>
                    </button>
                    <button
                      type="button"
                      disabled={!inTauri || busy}
                      onClick={() => void handleClearCookie()}
                      className={`inline-flex min-h-[40px] items-center justify-center gap-2 rounded-full px-4 py-2 text-xs font-medium disabled:opacity-40 ${GLASS_BTN_DANGER_CLASS}`}
                    >
                      <LogOut className="h-4 w-4" strokeWidth={1.5} />
                      <span>Sign out</span>
                    </button>
                  </>
                )}
              </div>

              <form
                onSubmit={(e) => void handleSaveCookie(e)}
                className="space-y-2"
              >
                <p className="text-[11px] font-medium text-[#6D685E]">
                  Or paste Cookie header manually
                </p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <div className="relative flex-1">
                    <input
                      type={showCookie ? 'text' : 'password'}
                      value={cookieInput}
                      onChange={(e) => setCookieInput(e.target.value)}
                      placeholder="Paste YouTube Music Cookie header"
                      className={`min-h-[42px] w-full rounded-full py-2 pl-3.5 pr-11 text-sm ${GLASS_INPUT_CLASS}`}
                    />
                    <button
                      type="button"
                      aria-label={showCookie ? 'Hide cookie' : 'Show cookie'}
                      onClick={() => setShowCookie((prev) => !prev)}
                      className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-[#A09A8E] transition-colors hover:bg-white/[0.08] hover:text-[#F4F1EA]"
                    >
                      {showCookie ? (
                        <EyeOff className="h-4 w-4" strokeWidth={1.5} />
                      ) : (
                        <Eye className="h-4 w-4" strokeWidth={1.5} />
                      )}
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={!inTauri || !cookieInput.trim() || busy}
                    className={`min-h-[42px] rounded-full px-4 py-2 text-xs font-semibold disabled:opacity-40 ${GLASS_BTN_SECONDARY_CLASS}`}
                  >
                    Save cookie
                  </button>

                  {hasYtmusicCookie && (
                    <button
                      type="button"
                      disabled={!inTauri || busy}
                      onClick={() => void handleClearCookie()}
                      className={`min-h-[42px] rounded-full px-4 py-2 text-xs font-medium disabled:opacity-40 ${GLASS_BTN_DANGER_CLASS}`}
                    >
                      Clear cookie
                    </button>
                  )}
                </div>
              </form>
            </div>

            {/* Cloud Sync (Private GitHub Gist) */}
            <div className={`${FLAT_SECTION_CLASS} space-y-4 p-3.5 md:p-4`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--accent-gold-border)] bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]">
                    <Cloud className="h-5 w-5" strokeWidth={1.5} />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-[#F4F1EA]">
                      Cloud sync across devices
                    </h2>
                    <p className="text-xs text-[#A09A8E]">
                      Sync playlists, liked songs, settings, and downloads via private GitHub Gist
                    </p>
                  </div>
                </div>

                <span
                  className={`rounded-[6px] border px-2.5 py-1 text-[11px] font-medium ${
                    syncStatus.configured
                      ? 'border-[rgba(127,182,133,0.35)] bg-[rgba(127,182,133,0.12)] text-[#7FB685]'
                      : 'border-white/[0.1] bg-white/[0.04] text-[#A09A8E]'
                  }`}
                >
                  {syncStatus.configured
                    ? `Connected (@${syncStatus.githubUser ?? 'github'})`
                    : 'Not connected'}
                </span>
              </div>

              {syncStatus.configured ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-full border border-white/[0.09] bg-white/[0.035] px-3.5 py-2.5 text-xs tabular-nums text-[#A09A8E]">
                    <span>
                      {syncStatus.syncedPlaylistsCount} playlists ·{' '}
                      {syncStatus.syncedDownloadsCount} synced downloads
                      {syncStatus.lastSyncedAt
                        ? ` · Last synced ${new Date(syncStatus.lastSyncedAt * 1000).toLocaleString()}`
                        : ''}
                    </span>
                    {syncStatus.lastError && (
                      <span className="text-[#D4A359]">
                        {syncStatus.lastError}
                      </span>
                    )}
                  </div>

                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <label className="flex cursor-pointer items-center justify-between rounded-full border border-white/[0.09] bg-white/[0.035] px-3.5 py-2.5 text-xs text-[#F4F1EA] transition-colors hover:bg-white/[0.06]">
                      <span>Auto-download synced tracks</span>
                      <input
                        type="checkbox"
                        checked={syncStatus.syncDownloads}
                        onChange={(e) =>
                          void setSyncOptions(
                            e.target.checked,
                            syncStatus.wifiOnlyDownloads,
                          )
                        }
                        className="h-4 w-4 accent-[var(--accent-gold)]"
                      />
                    </label>

                    <label className="flex cursor-pointer items-center justify-between rounded-full border border-white/[0.09] bg-white/[0.035] px-3.5 py-2.5 text-xs text-[#F4F1EA] transition-colors hover:bg-white/[0.06]">
                      <span>Download over Wi-Fi only</span>
                      <input
                        type="checkbox"
                        disabled={!syncStatus.syncDownloads}
                        checked={syncStatus.wifiOnlyDownloads}
                        onChange={(e) =>
                          void setSyncOptions(
                            syncStatus.syncDownloads,
                            e.target.checked,
                          )
                        }
                        className="h-4 w-4 accent-[var(--accent-gold)] disabled:opacity-40"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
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
                      className={`inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 py-2 text-xs disabled:opacity-45 ${GLASS_BTN_ACCENT_CLASS}`}
                    >
                      {syncing ? (
                        <Loader2
                          className="h-4 w-4 animate-spin"
                          strokeWidth={1.5}
                        />
                      ) : (
                        <RefreshCw className="h-4 w-4" strokeWidth={1.5} />
                      )}
                      <span>{syncing ? 'Syncing' : 'Sync now'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={!inTauri || syncing}
                      onClick={() => void disconnectSync()}
                      className={`min-h-[40px] rounded-full px-4 py-2 text-xs font-medium disabled:opacity-45 ${GLASS_BTN_DANGER_CLASS}`}
                    >
                      Disconnect
                    </button>
                  </div>
                </div>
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
                      showToast(
                        `Connected to @${res.status.githubUser ?? 'GitHub'} and synced`,
                      );
                    }
                  }}
                  className="space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          const githubTokenUrl =
                            'https://github.com/settings/tokens/new?scopes=gist&description=Cueform+Cloud+Sync';
                          if (inTauri) {
                            try {
                              await openExternalUrl(githubTokenUrl);
                              return;
                            } catch {
                              // Fall back to window.open if OS launcher fails.
                            }
                          }
                          window.open(
                            githubTokenUrl,
                            '_blank',
                            'noopener,noreferrer',
                          );
                        }}
                        className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ${GLASS_BTN_ACCENT_SOFT_CLASS}`}
                      >
                        <span>Open GitHub token page</span>
                        <ExternalLink
                          className="h-3.5 w-3.5"
                          strokeWidth={1.5}
                        />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const githubTokenUrl =
                            'https://github.com/settings/tokens/new?scopes=gist&description=Cueform+Cloud+Sync';
                          void navigator.clipboard
                            ?.writeText(githubTokenUrl)
                            .then(() => showToast('GitHub token URL copied'))
                            .catch(() => {});
                        }}
                        className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-[#A09A8E] hover:text-[#F4F1EA] ${GLASS_BTN_SECONDARY_CLASS}`}
                      >
                        <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />
                        <span>Copy link</span>
                      </button>
                    </div>
                    <span className="text-[11px] text-[#6D685E]">
                      Paste the same token on each device
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative min-w-[220px] flex-1">
                      <input
                        type={showSyncToken ? 'text' : 'password'}
                        value={syncTokenInput}
                        onChange={(e) => setSyncTokenInput(e.target.value)}
                        placeholder="Paste GitHub Personal Access Token (ghp_...)"
                        className={`min-h-[42px] w-full rounded-full py-2 pl-3.5 pr-11 text-sm ${GLASS_INPUT_CLASS}`}
                      />
                      <button
                        type="button"
                        aria-label={showSyncToken ? 'Hide token' : 'Show token'}
                        onClick={() => setShowSyncToken((prev) => !prev)}
                        className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-[#A09A8E] transition-colors hover:bg-white/[0.08] hover:text-[#F4F1EA]"
                      >
                        {showSyncToken ? (
                          <EyeOff className="h-4 w-4" strokeWidth={1.5} />
                        ) : (
                          <Eye className="h-4 w-4" strokeWidth={1.5} />
                        )}
                      </button>
                    </div>

                    <button
                      type="submit"
                      disabled={!inTauri || !syncTokenInput.trim() || syncing}
                      className={`min-h-[42px] rounded-full px-4 py-2 text-xs disabled:opacity-40 ${GLASS_BTN_ACCENT_CLASS}`}
                    >
                      {syncing ? 'Connecting' : 'Connect & sync'}
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Remote Control (Desktop / Android, device-local) */}
            {!isAndroid && <RemoteControlSection />}
            {isAndroid && <RemotePhoneSection />}

            {/* Discord Rich Presence (Desktop) */}
            {!isAndroid && (
              <div className={`${FLAT_SECTION_CLASS} space-y-4 p-3.5 md:p-4`}>
                <div className="flex items-center gap-2">
                  <MessageSquare
                    className="h-4 w-4 text-[var(--accent-gold)]"
                    strokeWidth={1.5}
                  />
                  <h2 className="text-base font-semibold text-[#F4F1EA]">
                    Discord Rich Presence
                  </h2>
                </div>

                <div className="divide-y divide-white/[0.08]">
                  <ToggleRow
                    label="Share now playing status on Discord"
                    description="Display your active track, elapsed timestamp, or 'In Cueform' idle status on Discord"
                    checked={discordRpcEnabled}
                    onChange={(next) =>
                      void setDiscordRpc(next, discordAppIdInput.trim())
                    }
                  />

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void setDiscordRpc(
                        discordRpcEnabled,
                        discordAppIdInput.trim(),
                      ).then(() =>
                        showToast('Discord Rich Presence settings saved'),
                      );
                    }}
                    className="space-y-2 pt-3"
                  >
                    <label
                      htmlFor="discord-app-id"
                      className="block text-xs font-medium text-[#F4F1EA]"
                    >
                      Custom Discord Application ID (optional)
                    </label>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        id="discord-app-id"
                        type="text"
                        value={discordAppIdInput}
                        onChange={(e) => setDiscordAppIdInput(e.target.value)}
                        placeholder="Default: 1579132044141662360 (leave blank for built-in Cueform)"
                        className={`min-h-[40px] flex-1 rounded-full px-3.5 py-2 font-mono text-xs ${GLASS_INPUT_CLASS}`}
                      />
                      <button
                        type="submit"
                        className={`min-h-[40px] shrink-0 rounded-full px-4 py-2 text-xs font-medium ${GLASS_BTN_SECONDARY_CLASS}`}
                      >
                        Save ID
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}
          </div>
        </AccordionCard>

        <AccordionCard
          id="plugins"
          title="Plugins"
          subtitle={pluginsSubtitle}
          statusPill={
            plugins.length > 0 ? `${enabledPluginsCount} active` : undefined
          }
          statusTone={enabledPluginsCount > 0 ? 'accent' : 'neutral'}
          icon={Puzzle}
          isOpen={expandedSections.plugins}
          onToggle={() => toggleSection('plugins')}
        >
          <div className={`${FLAT_SECTION_CLASS} overflow-hidden`}>
            <PluginsView />
          </div>
        </AccordionCard>

        <AccordionCard
          id="storage"
          title="Storage & Backup"
          subtitle={storageSubtitle}
          statusPill={
            offlineMode ? 'Offline mode' : formatBytes(storageStats.totalBytes)
          }
          statusTone={offlineMode ? 'accent' : 'neutral'}
          icon={HardDrive}
          isOpen={expandedSections.storage}
          onToggle={() => toggleSection('storage')}
        >
          <div className="space-y-4">
            {/* Storage & Cache */}
            <div className={`${FLAT_SECTION_CLASS} space-y-4 p-3.5 md:p-4`}>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--accent-gold-border)] bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]">
                    <HardDrive className="h-5 w-5" strokeWidth={1.5} />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-[#F4F1EA]">
                      Storage &amp; cache
                    </h2>
                    <p className="text-xs tabular-nums text-[#A09A8E]">
                      {storageStats.downloadedTracks} downloaded ·{' '}
                      {cacheStats?.songCacheFiles ??
                        cacheStats?.cachedTracks ??
                        storageStats.cachedTracks}{' '}
                      cached · {formatBytes(storageStats.totalBytes)} downloads
                      {cacheStats
                        ? ` · ${formatBytes(cacheStats.songCacheBytes)} song cache`
                        : ''}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {confirmClearStorage ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          void clearAllDownloads();
                          setConfirmClearStorage(false);
                        }}
                        className="min-h-[40px] rounded-full bg-[#D96B6B] px-4 py-2 text-xs font-semibold text-[#0B0D12] transition-opacity hover:opacity-90"
                      >
                        Confirm delete all
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearStorage(false)}
                        className={`min-h-[40px] rounded-full px-3.5 py-2 text-xs ${GLASS_BTN_SECONDARY_CLASS}`}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={
                        storageStats.totalBytes === 0 &&
                        storageStats.downloadedTracks === 0
                      }
                      onClick={() => setConfirmClearStorage(true)}
                      className={`inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 py-2 text-xs font-medium disabled:opacity-40 ${GLASS_BTN_DANGER_CLASS}`}
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                      <span>Clear all downloads</span>
                    </button>
                  )}
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const songMb = Number(songLimitInput) || songCacheLimitMb;
                  const imageMb = Number(imageLimitInput) || imageCacheLimitMb;
                  void updateCacheLimits(songMb, imageMb).then(() => {
                    showToast('Cache limits updated');
                  });
                }}
                className="grid gap-3 border-t border-white/[0.08] pt-4 sm:grid-cols-2"
              >
                <div className={`${GLASS_SUBCARD_CLASS} space-y-2 p-3.5`}>
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="song-cache-limit"
                      className="text-xs font-medium text-[#F4F1EA]"
                    >
                      Song cache limit (MB)
                    </label>
                    <span className="text-[11px] tabular-nums text-[#6D685E]">
                      {cacheStats
                        ? formatBytes(cacheStats.songCacheBytes)
                        : '—'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      id="song-cache-limit"
                      type="number"
                      min={32}
                      max={10240}
                      value={songLimitInput}
                      onChange={(e) => setSongLimitInput(e.target.value)}
                      className={`min-h-[38px] w-full rounded-full px-3 py-1.5 text-xs tabular-nums ${GLASS_INPUT_CLASS}`}
                    />
                    <button
                      type="button"
                      disabled={!inTauri || busy}
                      onClick={() =>
                        void clearSongCache().then(() =>
                          showToast('Song cache cleared'),
                        )
                      }
                      className={`min-h-[38px] shrink-0 rounded-full px-3 py-1.5 text-xs font-medium disabled:opacity-40 ${GLASS_BTN_SECONDARY_CLASS}`}
                    >
                      Clear song cache
                    </button>
                  </div>
                </div>

                <div className={`${GLASS_SUBCARD_CLASS} space-y-2 p-3.5`}>
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="image-cache-limit"
                      className="text-xs font-medium text-[#F4F1EA]"
                    >
                      Image cache limit (MB)
                    </label>
                    <span className="text-[11px] tabular-nums text-[#6D685E]">
                      {typeof cacheStats?.imageCacheBytes === 'number'
                        ? formatBytes(cacheStats.imageCacheBytes)
                        : `Max ${imageCacheLimitMb} MB`}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      id="image-cache-limit"
                      type="number"
                      min={16}
                      max={2048}
                      value={imageLimitInput}
                      onChange={(e) => setImageLimitInput(e.target.value)}
                      className={`min-h-[38px] w-full rounded-full px-3 py-1.5 text-xs tabular-nums ${GLASS_INPUT_CLASS}`}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void clearImageCache()
                          .then(() => queryClient.invalidateQueries())
                          .then(() => showToast('Image cache cleared'))
                      }
                      className={`min-h-[38px] shrink-0 rounded-full px-3 py-1.5 text-xs font-medium ${GLASS_BTN_SECONDARY_CLASS}`}
                    >
                      Clear image cache
                    </button>
                  </div>
                </div>

                <div className="flex justify-end sm:col-span-2">
                  <button
                    type="submit"
                    className={`min-h-[38px] rounded-full px-4 py-1.5 text-xs ${GLASS_BTN_ACCENT_CLASS}`}
                  >
                    Save cache limits
                  </button>
                </div>
              </form>
            </div>

            <div className={`${GLASS_SUBCARD_CLASS} space-y-2 p-4`}>
              <h2 className="text-base font-semibold">Import library archive</h2>
              <p className="text-xs text-[#A09A8E]">Choose the ZIP saved with Export for Cueform in the old app. This merges playlists, likes, history and available audio, and fills missing preferences. Keep the old app and review any skipped items.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={`${GLASS_BTN_SECONDARY_CLASS} rounded-full px-4 py-2`}
                  disabled={!inTauri || backupBusy || importingFolder} onClick={() => void transferLibrary(false)}>
                  Choose transfer archive
                </button>
                {isAndroid && (
                  <button type="button" className={`${GLASS_BTN_SECONDARY_CLASS} rounded-full px-4 py-2`}
                    disabled={!inTauri || backupBusy || importingFolder} onClick={() => void transferLibrary(false)}>
                    Import from Vesper
                  </button>
                )}
              </div>
              {transferReport && <p role="status" className="whitespace-pre-wrap text-sm">{transferReport}</p>}
            </div>
            {/* Library Backup & Restore (JSON) */}
            <div className={`${FLAT_SECTION_CLASS} space-y-4 p-3.5 md:p-4`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--accent-gold-border)] bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]">
                    {offlineMode ? (
                      <WifiOff className="h-5 w-5" strokeWidth={1.5} />
                    ) : (
                      <FileJson className="h-5 w-5" strokeWidth={1.5} />
                    )}
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-[#F4F1EA]">
                      Playlists &amp; likes backup
                    </h2>
                    <p className="text-xs text-[#A09A8E]">
                      Choose the JSON exported from Storage &amp; Backup in the old app. This imports playlists and likes. Settings, history and audio files are outside this backup. Keep your source library and use Import audio folder for accessible files.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!inTauri || backupBusy || importingFolder}
                    onClick={() => void handleImportAudioFolder()}
                    className={`inline-flex min-h-[40px] items-center gap-2 rounded-full px-3.5 py-2 text-xs font-medium disabled:opacity-40 ${GLASS_BTN_ACCENT_SOFT_CLASS}`}
                  >
                    <FolderPlus className="h-4 w-4" strokeWidth={1.5} />
                    <span>
                      {importingFolder
                        ? 'Importing folder'
                        : 'Import audio folder'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={!inTauri || backupBusy}
                    onClick={() => void handleExportBackup()}
                    className={`inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 py-2 text-xs disabled:opacity-40 ${GLASS_BTN_ACCENT_CLASS}`}
                  >
                    <Download className="h-4 w-4" strokeWidth={1.5} />
                    <span>Export JSON</span>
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
                    className={`inline-flex min-h-[40px] items-center gap-2 rounded-full px-3.5 py-2 text-xs font-medium disabled:opacity-40 ${GLASS_BTN_SECONDARY_CLASS}`}
                  >
                    <Upload className="h-4 w-4" strokeWidth={1.5} />
                    <span>Import JSON file</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowImportPaste((prev) => !prev)}
                    className={`inline-flex min-h-[40px] items-center gap-2 rounded-full px-3.5 py-2 text-xs font-medium text-[#A09A8E] hover:text-[#F4F1EA] ${GLASS_BTN_SECONDARY_CLASS}`}
                  >
                    <span>{showImportPaste ? 'Hide paste' : 'Paste JSON'}</span>
                  </button>
                </div>
              </div>

              {showImportPaste && (
                <div className={`${GLASS_SUBCARD_CLASS} space-y-2 p-3`}>
                  <textarea
                    value={importJsonInput}
                    onChange={(e) => setImportJsonInput(e.target.value)}
                    rows={5}
                    placeholder="Paste exported Cueform backup JSON"
                    className={`w-full rounded-[10px] p-2.5 font-mono text-xs ${GLASS_INPUT_CLASS}`}
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={
                        !inTauri || backupBusy || !importJsonInput.trim()
                      }
                      onClick={() => void runImportBackup(importJsonInput)}
                      className={`min-h-[38px] rounded-full px-4 py-2 text-xs disabled:opacity-40 ${GLASS_BTN_ACCENT_CLASS}`}
                    >
                      Import pasted backup
                    </button>
                  </div>
                </div>
              )}

              {backupJsonPreview && (
                <div className={`${GLASS_SUBCARD_CLASS} space-y-2 p-3`}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#A09A8E]">
                      Exported backup JSON (copied to clipboard)
                    </span>
                    <button
                      type="button"
                      onClick={() => setBackupJsonPreview(null)}
                      className="text-xs text-[#A09A8E] transition-colors hover:text-[#F4F1EA]"
                    >
                      Close
                    </button>
                  </div>
                  <textarea
                    readOnly
                    value={backupJsonPreview}
                    rows={4}
                    onFocus={(e) => e.currentTarget.select()}
                    className="w-full rounded-[10px] border border-white/[0.1] bg-white/[0.04] p-2 font-mono text-[11px] text-[#A09A8E] outline-none"
                  />
                </div>
              )}
            </div>
          </div>
        </AccordionCard>

        <AccordionCard
          id="system"
          title="System"
          subtitle={systemSubtitle}
          statusPill={
            updateInfo?.available
              ? `Update v${updateInfo.latestVersion ?? 'new'}`
              : `v${currentVersion}`
          }
          statusTone={updateInfo?.available ? 'accent' : 'neutral'}
          icon={Sliders}
          isOpen={expandedSections.system}
          onToggle={() => toggleSection('system')}
        >
          <div className="space-y-4">
            {/* Android & System Tools */}
            <div className={`${FLAT_SECTION_CLASS} space-y-4 p-3.5 md:p-4`}>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sliders
                    className="h-4 w-4 text-[var(--accent-gold)]"
                    strokeWidth={1.5}
                  />
                  <h2 className="text-base font-semibold text-[#F4F1EA]">
                    System tools
                  </h2>
                </div>
                {!isAndroid && (
                  <span className="rounded-[6px] border border-white/[0.1] bg-white/[0.05] px-2 py-0.5 text-[11px] text-[#A09A8E]">
                    Desktop mode
                  </span>
                )}
              </div>

              <div className={`grid gap-3 ${isAndroid ? 'sm:grid-cols-2' : ''}`}>
                <div
                  className={`${GLASS_SUBCARD_CLASS} flex flex-col justify-between gap-3 p-3.5`}
                >
                  <div>
                    <p className="text-sm font-medium text-[#F4F1EA]">
                      {isAndroid ? 'System equalizer' : 'Desktop equalizer'}
                    </p>
                    <p className="mt-0.5 text-xs text-[#A09A8E]">
                      {isAndroid
                        ? 'Launch Android system audio effects and equalizer'
                        : 'Open the 5-band live equalizer and presets'}
                    </p>
                  </div>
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
                    className={`inline-flex min-h-[40px] items-center justify-center gap-2 rounded-full px-3.5 py-2 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-45 ${GLASS_BTN_SECONDARY_CLASS}`}
                  >
                    <Sliders
                      className="h-4 w-4 text-[var(--accent-gold)]"
                      strokeWidth={1.5}
                    />
                    <span>
                      {isAndroid ? 'Open system equalizer' : 'Open equalizer'}
                    </span>
                  </button>
                </div>

                {!isAndroid && (
                  <div className={`${GLASS_SUBCARD_CLASS} px-3.5`}>
                    <ToggleRow
                      label="Close to system tray"
                      description="Keep Cueform playing in the background tray when closing the window. Use the tray menu to quit."
                      checked={closeToTray}
                      onChange={(next) => void setCloseToTray(next)}
                    />
                  </div>
                )}

                {isAndroid && (
                  <div
                    className={`${GLASS_SUBCARD_CLASS} flex flex-col justify-between gap-3 p-3.5`}
                  >
                    <div>
                      <p className="text-sm font-medium text-[#F4F1EA]">
                        Battery optimization
                      </p>
                      <p className="mt-0.5 text-xs text-[#A09A8E]">
                        Allow unrestricted background usage so Android OEM savers do not stop playback when the screen turns off.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={!inTauri || busy}
                      onClick={() => void openBatteryOptimization()}
                      className={`inline-flex min-h-[40px] items-center justify-center gap-2 rounded-full px-3.5 py-2 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-45 ${GLASS_BTN_SECONDARY_CLASS}`}
                    >
                      <BatteryCharging
                        className="h-4 w-4 text-[var(--accent-gold)]"
                        strokeWidth={1.5}
                      />
                      <span>Disable battery optimization</span>
                    </button>
                  </div>
                )}
              </div>

              <div
                className={`${GLASS_SUBCARD_CLASS} flex flex-col justify-between gap-3 p-3.5 sm:flex-row sm:items-center`}
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#F4F1EA]">
                    yt-dlp fallback engine
                  </p>
                  <p className="text-xs text-[#A09A8E]">
                    {isAndroid
                      ? 'Update the embedded Android yt-dlp extractor for reliable stream resolution'
                      : 'Download or update the standalone yt-dlp fallback binary'}
                  </p>
                  {ytdlpStatus && (
                    <p className="mt-1 font-mono text-xs text-[var(--accent-gold)]">
                      {ytdlpStatus}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={!inTauri || busy}
                  onClick={() => void updateYtDlp()}
                  className={`inline-flex min-h-[40px] shrink-0 items-center justify-center gap-2 rounded-full px-4 py-2 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-45 ${GLASS_BTN_SECONDARY_CLASS}`}
                >
                  <RefreshCw
                    className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`}
                    strokeWidth={1.5}
                  />
                  <span>Update yt-dlp</span>
                </button>
              </div>
            </div>

            {/* App Updates */}
            <div className={`${FLAT_SECTION_CLASS} space-y-3 p-3.5 md:p-4`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--accent-gold-border)] bg-[var(--accent-gold-soft)] text-[var(--accent-gold)]">
                    <ArrowUpCircle className="h-5 w-5" strokeWidth={1.5} />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold text-[#F4F1EA]">
                      App updates
                    </h2>
                    <p className="text-xs tabular-nums text-[#A09A8E]">
                      Current: v{updateInfo?.currentVersion ?? '0.1.0'} ·{' '}
                      {updateStatusMessage ??
                        'Automatic updates across Android, Linux, and Windows'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!inTauri || updateChecking || updateInstalling}
                    onClick={() => void checkForUpdates(false)}
                    className={`inline-flex min-h-[40px] items-center gap-2 rounded-full px-3.5 py-2 text-xs font-medium disabled:opacity-45 ${GLASS_BTN_SECONDARY_CLASS}`}
                  >
                    {updateChecking ? (
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        strokeWidth={1.5}
                      />
                    ) : (
                      <RefreshCw className="h-4 w-4" strokeWidth={1.5} />
                    )}
                    <span>
                      {updateChecking ? 'Checking' : 'Check for updates'}
                    </span>
                  </button>

                  {updateInfo?.available && (
                    <button
                      type="button"
                      disabled={!inTauri || updateInstalling}
                      onClick={() => void installUpdate()}
                      className={`inline-flex min-h-[40px] items-center gap-2 rounded-full px-4 py-2 text-xs disabled:opacity-45 ${GLASS_BTN_ACCENT_CLASS}`}
                    >
                      {updateInstalling ? (
                        <Loader2
                          className="h-4 w-4 animate-spin"
                          strokeWidth={1.5}
                        />
                      ) : (
                        <Download className="h-4 w-4" strokeWidth={1.5} />
                      )}
                      <span>
                        {updateInstalling
                          ? 'Installing'
                          : `Install v${updateInfo.latestVersion ?? 'latest'}`}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {updateInfo?.available && updateInfo.notes && (
                <div className="whitespace-pre-wrap rounded-[var(--r-row)] border border-[var(--accent-gold-border)] bg-white/[0.04] p-3 text-xs text-[#A09A8E]">
                  {updateInfo.notes}
                </div>
              )}
            </div>
          </div>
        </AccordionCard>
      </div>

      <EqualizerModal open={eqOpen} onClose={() => setEqOpen(false)} />
      <PlaybackLogsModal open={logsOpen} onClose={() => setLogsOpen(false)} />
      <DiagnosticsModal
        open={diagnosticsOpen}
        onClose={() => setDiagnosticsOpen(false)}
      />
    </div>
  );
}
