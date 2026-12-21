import icon from '../../assets/cueform.svg';
import { Home, Library, ListMusic, Search, Settings, Smartphone } from 'lucide-react';
import { useEffect } from 'react';
import { isTauriRuntime } from '../../services/tauri';
import { useDownloadStore } from '../../stores/useDownloadStore';
import type { AppTab } from '../../stores/useNavigationStore';
import { useRemoteStore } from '../../stores/useRemoteStore';
import { openStage } from './stageTab';

export type { AppTab } from '../../stores/useNavigationStore';

interface SidebarProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  queueCount: number;
  onOpenRemote?: () => void;
}

const NAV_ITEMS: Array<{
  id: AppTab;
  label: string;
  Icon: typeof Home;
}> = [
  { id: 'home', label: 'Home', Icon: Home },
  { id: 'search', label: 'Search', Icon: Search },
  { id: 'library', label: 'Library', Icon: Library },
  { id: 'queue', label: 'Queue', Icon: ListMusic },
];

const BTN = 'press relative flex h-10 w-10 items-center justify-center rounded-full transition-colors';
const IDLE = 'text-[#9a9ca0] hover:bg-[#292a2c] hover:text-[#ececec]';
const ACTIVE = 'bg-[#ff783c] text-[#161719]';

/** Full-height icon-only Signal rail. The Queue button opens the Now Playing dialog on its Queue tab. */
export function Sidebar({ activeTab, onSelectTab, queueCount, onOpenRemote }: SidebarProps) {
  const downloads = useDownloadStore((s) => s.downloads);
  const remoteRunning = useRemoteStore((s) => s.status?.running ?? false);
  const remoteEnabled = useRemoteStore((s) => s.status?.enabled ?? false);

  useEffect(() => {
    if (isTauriRuntime()) {
      void useRemoteStore.getState().refresh();
    }
  }, []);

  const activeDownloadsCount = downloads.filter(
    (d) => d.status === 'queued' || d.status === 'downloading',
  ).length;
  const completedDownloadsCount = downloads.filter((d) => d.status === 'completed').length;
  const downloadBadgeCount =
    activeDownloadsCount > 0 ? activeDownloadsCount : completedDownloadsCount;

  return (
    <aside
      aria-label="Primary sidebar"
      className="flex w-[68px] shrink-0 flex-col items-center justify-between border-r border-[#2a2b2d] bg-[#121315] py-4"
    >
      <div className="flex flex-col items-center">
        <button
          type="button"
          title="Cueform Home"
          aria-label="Cueform Home"
          onClick={() => onSelectTab('home')}
          className="press flex h-10 w-10 items-center justify-center rounded-lg"
        >
          <img src={icon} width={32} height={32} alt="" />
        </button>

        <div className="my-4 h-px w-7 bg-[#2a2b2d]" aria-hidden="true" />

        <nav aria-label="Primary" className="flex flex-col items-center gap-2">
          {NAV_ITEMS.map(({ id, label, Icon }) => {
            // Queue is a dialog, not a page, so it never shows the active-tab state.
            const isActive = id !== 'queue' && activeTab === id;
            const badgeCount =
              id === 'library' ? downloadBadgeCount : id === 'queue' ? queueCount : 0;

            return (
              <button
                key={id}
                type="button"
                title={label}
                aria-label={label}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => (id === 'queue' ? openStage('queue') : onSelectTab(id))}
                className={`${BTN} ${isActive ? ACTIVE : IDLE}`}
              >
                <Icon className="h-[18px] w-[18px]" strokeWidth={1.7} />

                {badgeCount > 0 && (
                  <span
                    className={`pointer-events-none absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9px] font-bold leading-none tabular-nums ${
                      isActive ? 'bg-[#161719] text-[#ff783c]' : 'bg-[#ff783c] text-[#161719]'
                    }`}
                  >
                    {badgeCount > 99 ? '99+' : badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="flex flex-col items-center gap-2">
        {onOpenRemote && (
          <button
            type="button"
            title={
              remoteRunning
                ? 'Remote Control (Running)'
                : remoteEnabled
                  ? 'Remote Control (Ready)'
                  : 'Remote Control'
            }
            aria-label="Remote Control"
            onClick={onOpenRemote}
            className={`${BTN} ${IDLE}`}
          >
            <Smartphone className="h-[18px] w-[18px]" strokeWidth={1.6} />
            <span
              aria-hidden="true"
              className={`absolute right-2 top-2 h-2 w-2 rounded-full ring-2 ring-[#121315] ${
                remoteRunning ? 'bg-emerald-400' : remoteEnabled ? 'bg-[#ff783c]' : 'bg-[#6f7176]'
              }`}
            />
          </button>
        )}

        <button
          type="button"
          title="Settings"
          aria-label="Settings"
          aria-current={activeTab === 'settings' ? 'page' : undefined}
          onClick={() => onSelectTab('settings')}
          className={`${BTN} ${activeTab === 'settings' ? ACTIVE : IDLE}`}
        >
          <Settings className="h-[18px] w-[18px]" strokeWidth={1.7} />
        </button>
      </div>
    </aside>
  );
}
