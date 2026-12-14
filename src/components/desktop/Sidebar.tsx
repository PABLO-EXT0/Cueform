import {
  Home,
  Library,
  ListMusic,
  PanelRight,
  Search,
  Settings,
  Smartphone,
} from 'lucide-react';
import { useEffect } from 'react';
import { isTauriRuntime } from '../../services/tauri';
import { useDownloadStore } from '../../stores/useDownloadStore';
import type { AppTab } from '../../stores/useNavigationStore';
import { useRemoteStore } from '../../stores/useRemoteStore';

export type { AppTab } from '../../stores/useNavigationStore';

interface SidebarProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  queueCount: number;
  onOpenRemote?: () => void;
  stageOpen?: boolean;
  onToggleStage?: () => void;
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
  { id: 'settings', label: 'Settings', Icon: Settings },
];

/** Slim 64px floating frosted-glass icon rail with chameleon active circle and compact status dots. */
export function Sidebar({
  activeTab,
  onSelectTab,
  queueCount,
  onOpenRemote,
  stageOpen,
  onToggleStage,
}: SidebarProps) {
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
  const completedDownloadsCount = downloads.filter(
    (d) => d.status === 'completed',
  ).length;
  const downloadBadgeCount =
    activeDownloadsCount > 0 ? activeDownloadsCount : completedDownloadsCount;

  return (
    <aside
      aria-label="Primary sidebar"
      className="v-glass-shell flex w-[64px] shrink-0 flex-col items-center justify-between rounded-full py-3"
    >
      {/* Top: compact V chameleon badge + divider + 5 circular icon buttons */}
      <div className="flex flex-col items-center">
        <button
          type="button"
          title="Vesper Home"
          aria-label="Vesper Home"
          onClick={() => onSelectTab('home')}
          className="press flex h-10 w-10 items-center justify-center rounded-full border border-[rgba(var(--accent-rgb,228,190,120),0.4)] bg-[rgba(var(--accent-rgb,228,190,120),0.16)] text-[var(--accent-gold,#E4BE78)] shadow-[0_8px_20px_-8px_rgba(var(--accent-rgb,228,190,120),0.65)] transition-colors hover:bg-[rgba(var(--accent-rgb,228,190,120),0.24)]"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M6.5 7L12 17L17.5 7"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="12" cy="6.75" r="1.4" fill="#F4F1EA" />
          </svg>
        </button>

        <div className="my-3 h-px w-7 bg-white/[0.12]" aria-hidden="true" />

        <nav aria-label="Primary" className="flex flex-col items-center gap-1.5">
          {NAV_ITEMS.map(({ id, label, Icon }) => {
            const isActive = activeTab === id;
            const badgeCount =
              id === 'library'
                ? downloadBadgeCount
                : id === 'queue'
                  ? queueCount
                  : 0;

            return (
              <button
                key={id}
                type="button"
                title={label}
                aria-label={label}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onSelectTab(id)}
                className={`press relative flex h-10 w-10 items-center justify-center rounded-full transition-colors ${
                  isActive
                    ? 'bg-[var(--accent-gold,#E4BE78)] text-[#0B0D12] shadow-[0_8px_22px_-8px_rgba(var(--accent-rgb,228,190,120),0.75)]'
                    : 'text-[#A09A8E] hover:bg-white/[0.08] hover:text-[#F4F1EA]'
                }`}
              >
                <Icon className="h-[18px] w-[18px]" strokeWidth={1.7} />

                {badgeCount > 0 && (
                  <span
                    className={`pointer-events-none absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9px] font-bold leading-none tabular-nums ${
                      isActive
                        ? 'border border-[rgba(var(--accent-rgb,228,190,120),0.55)] bg-[#0B0D12] text-[var(--accent-gold,#E4BE78)]'
                        : 'bg-[var(--accent-gold,#E4BE78)] text-[#0B0D12]'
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

      {/* Bottom: Stage Dock toggle + Remote Control */}
      <div className="flex flex-col items-center gap-1.5 pt-2">
        <div className="mb-1 h-px w-7 bg-white/[0.1]" aria-hidden="true" />

        {onToggleStage && (
          <button
            type="button"
            title={stageOpen ? 'Hide stage dock' : 'Show stage dock'}
            aria-label={stageOpen ? 'Hide stage dock' : 'Show stage dock'}
            aria-pressed={Boolean(stageOpen)}
            onClick={onToggleStage}
            className={`press flex h-10 w-10 items-center justify-center rounded-full border transition-colors ${
              stageOpen
                ? 'border-[rgba(var(--accent-rgb,228,190,120),0.36)] bg-[rgba(var(--accent-rgb,228,190,120),0.14)] text-[var(--accent-gold,#E4BE78)]'
                : 'border-transparent text-[#A09A8E] hover:bg-white/[0.08] hover:text-[#F4F1EA]'
            }`}
          >
            <PanelRight className="h-[18px] w-[18px]" strokeWidth={1.6} />
          </button>
        )}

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
            className="press relative flex h-10 w-10 items-center justify-center rounded-full text-[#A09A8E] transition-colors hover:bg-white/[0.08] hover:text-[#F4F1EA]"
          >
            <Smartphone className="h-[18px] w-[18px]" strokeWidth={1.6} />
            <span
              aria-hidden="true"
              className={`absolute right-2 top-2 h-2 w-2 rounded-full ring-2 ring-[#0B0D12] ${
                remoteRunning
                  ? 'bg-emerald-400'
                  : remoteEnabled
                    ? 'bg-[#D4A359]'
                    : 'bg-[#6D685E]'
              }`}
            />
          </button>
        )}
      </div>
    </aside>
  );
}
