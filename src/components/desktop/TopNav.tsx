import { Moon, Search, Settings, Smartphone, Sun } from 'lucide-react';
import { useEffect } from 'react';
import { isTauriRuntime } from '../../services/tauri';
import { useDownloadStore } from '../../stores/useDownloadStore';
import { type AppTab, useNavigationStore } from '../../stores/useNavigationStore';
import { useRemoteStore } from '../../stores/useRemoteStore';
import { CueformMark } from '../shared/CueformMark';
import './deck.css';

const TABS: Array<{ id: AppTab; label: string }> = [
  { id: 'home', label: 'Home' },
  { id: 'library', label: 'Library' },
  { id: 'lyrics', label: 'Lyrics' },
  { id: 'sound', label: 'Sound' },
  { id: 'plugins', label: 'Plugins' },
  { id: 'queue', label: 'Queue' },
];

interface TopNavProps {
  dark: boolean;
  onToggleTheme: () => void;
  onOpenRemote: () => void;
  /** Name of the catalog that searches go to, when there is one. */
  catalogName?: string;
}

const isTyping = (el: EventTarget | null): boolean =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

function openSearch(): void {
  useNavigationStore.getState().setActiveTab('search');
  // The field belongs to the search page, so it exists only after that page has rendered.
  setTimeout(() => document.querySelector<HTMLInputElement>('main input[type="search"]')?.focus(), 0);
}

/** Desktop header: mark, pages, search, theme, phone remote and settings. */
export function TopNav({ dark, onToggleTheme, onOpenRemote, catalogName }: TopNavProps) {
  const activeTab = useNavigationStore((s) => s.activeTab);
  const detailOpen = useNavigationStore((s) => s.detailRoute !== null);
  const setActiveTab = useNavigationStore((s) => s.setActiveTab);
  const activeDownloads = useDownloadStore(
    (s) => s.downloads.filter((d) => d.status === 'queued' || d.status === 'downloading').length,
  );
  const remoteRunning = useRemoteStore((s) => s.status?.running ?? false);
  const remoteEnabled = useRemoteStore((s) => s.status?.enabled ?? false);

  useEffect(() => {
    if (isTauriRuntime()) {
      void useRemoteStore.getState().refresh();
    }
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      openSearch();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const remoteTitle = remoteRunning
    ? 'Remote Control (Running)'
    : remoteEnabled
      ? 'Remote Control (Ready)'
      : 'Remote Control';

  return (
    <header className="topbar relative z-20 flex h-16 shrink-0 items-center">
      <button type="button" aria-label="Cueform Home" title="Cueform Home" onClick={() => setActiveTab('home')} className="flex h-11 shrink-0 items-center rounded-md">
        <CueformMark size={28} />
      </button>

      <nav aria-label="Primary" className="topnav flex shrink-0 gap-0.5">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-current={activeTab === id && !detailOpen ? 'page' : undefined}
            onClick={() => setActiveTab(id)}
          >
            {label}
            {id === 'library' && activeDownloads > 0 && (
              <span className="ml-1.5 text-xs font-bold text-acc tabular-nums" title={`${activeDownloads} downloading`}>
                {activeDownloads}
              </span>
            )}
          </button>
        ))}
      </nav>

      <button
        type="button"
        aria-label="Search"
        aria-current={activeTab === 'search' && !detailOpen ? 'page' : undefined}
        title={catalogName ? `Search ${catalogName}` : 'Search'}
        onClick={openSearch}
        className={`ml-auto flex h-[42px] min-w-0 max-w-[380px] flex-1 items-center gap-2.5 rounded-md bg-soft px-3 text-left text-ink-2 hover:bg-soft-2 ${
          // The search page has its own field; two would be one too many.
          activeTab === 'search' && !detailOpen ? 'invisible' : ''
        }`}
      >
        <Search className="h-[18px] w-[18px] shrink-0 text-ink" strokeWidth={1.8} />
        <span className="topbar-find-long min-w-0 flex-1 truncate text-base">Search songs, albums, artists</span>
        <span className="topbar-find-short min-w-0 flex-1 truncate text-base">Search</span>
        <kbd className="topbar-kbd rounded border border-line bg-canvas px-[7px] font-sans text-xs font-semibold">/</kbd>
      </button>

      <div className="flex shrink-0 gap-0.5">
        <button
          type="button"
          aria-label="Switch between light and dark"
          title={dark ? 'Use light theme' : 'Use dark theme'}
          onClick={onToggleTheme}
          className="v-icon-btn h-[42px] w-[42px] !text-ink"
        >
          {dark ? <Sun className="h-5 w-5" strokeWidth={1.8} /> : <Moon className="h-5 w-5" strokeWidth={1.8} />}
        </button>
        <button type="button" aria-label="Remote Control" title={remoteTitle} onClick={onOpenRemote} className="v-icon-btn relative h-[42px] w-[42px] !text-ink">
          <Smartphone className="h-5 w-5" strokeWidth={1.8} />
          {(remoteRunning || remoteEnabled) && (
            <span aria-hidden="true" className={`absolute right-2 top-2 h-2 w-2 rounded-full ${remoteRunning ? 'bg-ok' : 'bg-acc'}`} />
          )}
        </button>
        <button
          type="button"
          aria-label="Settings"
          title="Settings"
          aria-current={activeTab === 'settings' && !detailOpen ? 'page' : undefined}
          onClick={() => setActiveTab('settings')}
          className={`v-icon-btn h-[42px] w-[42px] ${activeTab === 'settings' && !detailOpen ? '!text-acc' : '!text-ink'}`}
        >
          <Settings className="h-5 w-5" strokeWidth={1.8} />
        </button>
      </div>
    </header>
  );
}
