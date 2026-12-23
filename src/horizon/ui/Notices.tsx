import { AlertCircle, ArrowUpCircle, Info, Loader2, WifiOff, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { RemoteBanner } from '../../components/mobile/RemoteBanner';
import { usePlatform } from '../../hooks/usePlatform';
import { isTauriRuntime } from '../../services/tauri';
import { useDownloadStore } from '../../stores/useDownloadStore';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { usePluginStore } from '../../stores/usePluginStore';
import { useRemoteControlStore } from '../../stores/useRemoteControlStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useSyncStore } from '../../stores/useSyncStore';
import { useUpdateStore } from '../../stores/useUpdateStore';

function dismissErrors(): void {
  usePlayerStore.getState().clearError();
  usePluginStore.getState().clearError();
  useLibraryStore.getState().clearError();
  useDownloadStore.getState().clearError();
  useSettingsStore.getState().clearError();
  useSyncStore.getState().clearError();
  useUpdateStore.getState().clearError();
}

function Card({ icon, text, alert, children }: { icon: ReactNode; text: string; alert?: boolean; children?: ReactNode }) {
  return (
    <div role={alert ? 'alert' : undefined} className="hz-notice">
      {icon}
      <span className="hz-notice-text" title={text}>
        {text}
      </span>
      {children}
    </div>
  );
}

/** Things that need an answer: errors, offline mode, an update. */
export function Notices({ onDiagnostics }: { onDiagnostics: () => void }) {
  const { isAndroid } = usePlatform();
  const playerError = usePlayerStore((s) => s.error);
  const pluginError = usePluginStore((s) => s.error);
  const libraryError = useLibraryStore((s) => s.error);
  const downloadError = useDownloadStore((s) => s.error);
  const settingsError = useSettingsStore((s) => s.error);
  const syncError = useSyncStore((s) => s.error);
  const updateError = useUpdateStore((s) => s.error);
  const update = useUpdateStore((s) => (s.dismissed || !s.updateInfo?.available ? null : s.updateInfo));
  const installing = useUpdateStore((s) => s.installing);
  const installUpdate = useUpdateStore((s) => s.installUpdate);
  const dismissUpdate = useUpdateStore((s) => s.dismissBanner);
  const offline = useSettingsStore((s) => s.offlineMode);
  const setOfflineMode = useSettingsStore((s) => s.setOfflineMode);
  const inSettings = useNavigationStore((s) => s.activeTab === 'settings');
  // The remote's own screen says how the connection is, except when the pairing has ended.
  const banner = useRemoteControlStore(
    (s) => isAndroid && s.activeHostId !== null && (s.mode === 'phone' || inSettings || s.status === 'unauthorized'),
  );

  const error = playerError ?? pluginError ?? libraryError ?? downloadError ?? settingsError ?? syncError ?? updateError;

  let card: ReactNode = null;
  if (error) {
    card = (
      <Card alert icon={<AlertCircle className="text-bad" size={18} strokeWidth={2} aria-hidden="true" />} text={error}>
        {playerError && isTauriRuntime() && (
          <button type="button" onClick={onDiagnostics}>
            Diagnostics
          </button>
        )}
        <button type="button" aria-label="Dismiss" className="hz-notice-close" onClick={dismissErrors}>
          <X size={18} strokeWidth={2.2} aria-hidden="true" />
        </button>
      </Card>
    );
  } else if (update) {
    card = (
      <Card
        icon={<ArrowUpCircle className="text-acc" size={18} strokeWidth={2} aria-hidden="true" />}
        text={update.latestVersion ? `Cueform v${update.latestVersion} is ready` : 'A new Cueform is ready'}
      >
        <button type="button" className="hz-notice-main" disabled={installing} onClick={() => void installUpdate()}>
          {installing && <Loader2 className="animate-spin" size={16} strokeWidth={2.2} aria-hidden="true" />}
          {installing ? 'Updating' : 'Update now'}
        </button>
        <button type="button" onClick={dismissUpdate}>
          Later
        </button>
      </Card>
    );
  } else if (offline) {
    card = (
      <Card
        icon={<WifiOff className="text-warn" size={18} strokeWidth={2} aria-hidden="true" />}
        text="Offline. Only downloaded songs play."
      >
        <button type="button" className="hz-notice-main" onClick={() => void setOfflineMode(false)}>
          Go online
        </button>
      </Card>
    );
  } else if (import.meta.env.DEV && !isTauriRuntime()) {
    card = (
      <Card
        icon={<Info className="text-warn" size={18} strokeWidth={2} aria-hidden="true" />}
        text="Browser preview. Nothing plays here."
      />
    );
  }

  if (!card && !banner) return null;
  return (
    <div className="hz-notices">
      {card}
      {banner && (
        <div className="hz-notice-remote">
          <RemoteBanner />
        </div>
      )}
    </div>
  );
}
