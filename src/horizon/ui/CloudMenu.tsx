import './top.css';
import { useEffect, useRef, type RefObject } from 'react';
import { useDownloadStore } from '../../stores/useDownloadStore';
import { useRemoteControlStore } from '../../stores/useRemoteControlStore';
import { useRemoteStore } from '../../stores/useRemoteStore';
import { useSettingsStore, type ThemeMode } from '../../stores/useSettingsStore';
import { useHorizon } from '../store';
import { useLayer } from './SceneContext';

export type MenuPick = 'library' | 'sound' | 'plugins' | 'settings' | 'remote';

const WORDS: { id: MenuPick; label: string }[] = [
  { id: 'library', label: 'Library' },
  { id: 'sound', label: 'Sound' },
  { id: 'plugins', label: 'Plugins' },
  { id: 'settings', label: 'Settings' },
  { id: 'remote', label: 'Remote' },
];

const LIGHT: [ThemeMode, string][] = [
  ['system', 'By the hour'],
  ['light', 'Day'],
  ['dark', 'Night'],
];

/** The big words and the light choices. They take the colour of the element they are in. */
export function MenuList({
  downloads,
  remote,
  theme,
  firstRef,
  onPick,
  onTheme,
}: {
  downloads: number;
  /** A phone or computer is connected, or this computer lets phones in. */
  remote?: boolean;
  theme: ThemeMode;
  firstRef?: RefObject<HTMLButtonElement | null>;
  onPick: (id: MenuPick) => void;
  onTheme: (mode: ThemeMode) => void;
}) {
  return (
    <>
      {WORDS.map((word, i) => (
        <button
          key={word.id}
          ref={i === 0 ? firstRef : undefined}
          type="button"
          className="hz-menu-word"
          style={{ animationDelay: `${i * 35}ms` }}
          onClick={() => onPick(word.id)}
        >
          {word.label}
          {word.id === 'library' && downloads > 0 && <span className="hz-menu-count">{downloads}</span>}
          {word.id === 'remote' && remote && <span className="hz-menu-count">On</span>}
        </button>
      ))}
      <div className="hz-menu-light" style={{ animationDelay: `${WORDS.length * 35}ms` }}>
        {LIGHT.map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            className="hz-menu-theme"
            aria-pressed={theme === mode}
            onClick={() => onTheme(mode)}
          >
            {label}
          </button>
        ))}
      </div>
    </>
  );
}

/** The clouds sink and carry the way to every page: Library, Sound, Plugins, Settings, Remote, light or dark. */
export function CloudMenu({ onRemote }: { onRemote: () => void }) {
  const open = useHorizon((s) => s.menu);
  const setMenu = useHorizon((s) => s.setMenu);
  const openPage = useHorizon((s) => s.openPage);
  const downloads = useDownloadStore((s) => s.activeCount);
  const running = useRemoteStore((s) => s.status?.running ?? false);
  const connected = useRemoteControlStore((s) => s.status === 'connected');
  const theme = useSettingsStore((s) => s.theme);
  const setTheme = useSettingsStore((s) => s.setTheme);
  const first = useRef<HTMLButtonElement>(null);
  const topLayer = useLayer('top');

  // Focus goes to the first word, and back to whatever had it (the menu button) when the menu closes.
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement;
    first.current?.focus();
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, [open]);

  if (!open) return null;

  const pick = (id: MenuPick) => {
    setMenu(false);
    if (id === 'remote') onRemote();
    else openPage(id);
  };

  return (
    <>
      <button type="button" className="hz-menu-away" aria-label="Close menu" onClick={() => setMenu(false)} />
      <nav ref={topLayer} className="hz-menu" aria-label="Menu">
        <MenuList
          downloads={downloads}
          remote={running || connected}
          theme={theme}
          firstRef={first}
          onPick={pick}
          onTheme={(mode) => void setTheme(mode)}
        />
      </nav>
    </>
  );
}
