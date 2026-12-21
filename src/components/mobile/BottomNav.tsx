import { Disc3, Home, Library, Search, SlidersVertical } from 'lucide-react';
import type { AppTab } from '../../stores/useNavigationStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { SignalNav } from './SignalNav';

interface BottomNavProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  /** The queue now lives inside Tape, which carries no count. */
  queueCount?: number;
  downloadCount?: number;
  className?: string;
  /** Called when Tape is tapped, after now playing is opened. */
  onTape?: () => void;
}

/** Phone bottom navigation: Home, Search, Tape, Library, Sound. Tape opens now playing, it is not a tab. */
export function BottomNav({ activeTab, onSelectTab, downloadCount = 0, className, onTape }: BottomNavProps) {
  const tapeOpen = usePlayerStore((s) => s.nowPlayingOpen);
  const openNowPlaying = usePlayerStore((s) => s.openNowPlaying);
  const items = [
    { id: 'home' as const, label: 'Home', Icon: Home },
    { id: 'search' as const, label: 'Search', Icon: Search },
    { id: 'tape' as const, label: 'Tape', Icon: Disc3 },
    { id: 'library' as const, label: 'Library', Icon: Library, badge: downloadCount },
    { id: 'sound' as const, label: 'Sound', Icon: SlidersVertical },
  ];
  return (
    <SignalNav<AppTab | 'tape'>
      label="Mobile navigation"
      items={items}
      active={tapeOpen ? 'tape' : activeTab}
      onSelect={(id) => {
        if (id !== 'tape') {
          onSelectTab(id);
          return;
        }
        openNowPlaying();
        onTape?.();
      }}
      className={className}
    />
  );
}
