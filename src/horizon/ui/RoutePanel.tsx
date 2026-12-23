import { ChevronDown, ChevronUp, ListMusic, ListPlus, Loader2, Moon, MoreHorizontal, Play, Plus, Shuffle, Timer, Trash2, X } from 'lucide-react';
import { useCallback, useState } from 'react';
import type { FormEvent } from 'react';
import { ActionSheet, sheetAction } from '../../components/shared/ActionSheet';
import { fillTape } from '../data/fillTape';
import { currentIndexOf, playheadMs } from '../../components/tape/playhead';
import { layoutTape } from '../../components/tape/tapeMath';
import { saveQueueAsLocalPlaylist } from '../../stores/localQueueActions';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useToastStore } from '../../stores/useToastStore';
import type { SleepTimerMode } from '../../types';
import { thirtyMore } from '../data/actions';
import { useRoute, routeTimes } from '../data/route';
import { usePlace } from '../data/usePlace';
import type { QueueEntry } from '../types';
import { useHorizon, useView } from '../store';
import { useLayer } from './SceneContext';
import './words.css';

const MAX_ROWS = 60;

export interface RouteListProps {
  route: QueueEntry[];
  /** Start time of each row, in the same order as `route`. */
  times: string[];
  onPlay: (index: number) => void;
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
}

/** The route's rows for keyboards and screen readers. Each row's buttons show as one toolbar when one of them has focus. */
export function RouteList({ route, times, onPlay, onMove, onRemove }: RouteListProps) {
  const last = route.length - 1;
  return (
    <ul className="hz-route-list" aria-label="Route">
      {route.slice(0, MAX_ROWS).map((q, row) => {
        const title = q.entry.title;
        return (
          <li key={q.key} className="hz-route-row">
            <p className="hz-sr">
              <span>{title}</span>
              {q.entry.by && <span>, {q.entry.by}</span>}
              <span>, {times[row] ?? ''}</span>
            </p>
            <div className="hz-sr hz-route-tools">
              <button type="button" aria-label={`Play ${title}`} onClick={() => onPlay(q.index)}>
                <Play size={20} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={`Move ${title} earlier`}
                disabled={row <= 1}
                onClick={() => onMove(q.index, q.index - 1)}
              >
                <ChevronUp size={20} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={`Move ${title} later`}
                disabled={row === 0 || row === last}
                onClick={() => onMove(q.index, q.index + 1)}
              >
                <ChevronDown size={20} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={`Take ${title} off the route`}
                disabled={row === 0}
                onClick={() => onRemove(q.index)}
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

const SLEEP_OPTIONS: { label: string; mode: SleepTimerMode }[] = [
  ...[15, 30, 45, 60].map((minutes) => ({ label: `${minutes} minutes`, mode: { minutes } })),
  { label: 'End of this song', mode: 'endOfTrack' },
  { label: 'Off', mode: 'off' },
];

const sameMode = (a: SleepTimerMode, b: SleepTimerMode): boolean =>
  typeof a === 'object' && typeof b === 'object' ? a.minutes === b.minutes : a === b;

/** How long the music still to come lasts, in real (not music) milliseconds. */
function leftMs(): number {
  const { playback } = usePlayerStore.getState();
  const speed = useSettingsStore.getState().playbackSpeed || 1;
  const queued = playback.queue.length > 0;
  const queue = queued ? playback.queue : playback.currentTrack ? [playback.currentTrack] : [];
  const index = playback.currentTrack ? (queued ? currentIndexOf(playback) : 0) : -1;
  return layoutTape(queue, index, index >= 0 ? playheadMs() : 0, playback.durationMs).end / speed;
}

/** The rows, computed only while the route is on screen. */
function RouteRows() {
  const route = useRoute();
  const times = routeTimes();
  return (
    <RouteList
      route={route}
      times={times}
      onPlay={(index) => void usePlayerStore.getState().playIndex(index)}
      onMove={(from, to) => void usePlayerStore.getState().reorderQueue(from, to)}
      onRemove={(index) => void usePlayerStore.getState().removeFromQueue(index)}
    />
  );
}

/** What lies over the route's rows: the buttons at the bottom, and the rows as a list. */
export function RoutePanel() {
  const layer = useLayer('route');
  const { view } = useView();
  const openPage = useHorizon((s) => s.openPage);
  const place = usePlace();
  const shuffle = usePlayerStore((s) => s.playback.shuffle);
  const sleep = usePlayerStore((s) => s.sleepTimer.mode);
  // The same as the route having one row: the playing song and nothing after it.
  const nothingAfter = usePlayerStore((s) => {
    const { playback } = s;
    const at = currentIndexOf(playback);
    return Boolean(playback.currentTrack) && (at < 0 ? 1 : playback.queue.length - at) === 1;
  });
  const showToast = useToastStore((s) => s.showToast);

  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [sleepOpen, setSleepOpen] = useState(false);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [armed, setArmed] = useState(false);

  const closeSheet = useCallback(() => {
    setSheet(false);
    setSleepOpen(false);
    setNaming(false);
    setName('');
    setArmed(false);
  }, []);

  const more = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await thirtyMore();
    } finally {
      setBusy(false);
    }
  };

  const fillToMidnight = () => {
    closeSheet();
    const now = Date.now();
    const need = new Date(now).setHours(24, 0, 0, 0) - now - leftMs();
    if (need < 60_000) {
      showToast('The music already reaches midnight');
      return;
    }
    const { likedTracks, history } = useLibraryStore.getState();
    const tracks = place.entries.flatMap((e) => (e.item.type === 'track' ? [e.item.track] : []));
    void fillTape([...tracks, ...likedTracks, ...history], need);
  };

  const save = async () => {
    const title = name.trim();
    if (!title || saving) return;
    setSaving(true);
    const ok = await saveQueueAsLocalPlaylist(title);
    setSaving(false);
    showToast(ok ? 'Saved as a playlist' : 'Could not save the playlist');
    if (ok) closeSheet();
  };

  const clear = async () => {
    if (!armed) {
      setArmed(true);
      return;
    }
    closeSheet();
    const { playback, clearQueue, removeFromQueue } = usePlayerStore.getState();
    const at = currentIndexOf(playback);
    if (!playback.currentTrack || at < 0) {
      await clearQueue();
      return;
    }
    // From the end, so the indices still to remove do not move.
    for (let i = playback.queue.length - 1; i > at; i -= 1) {
      await removeFromQueue(i);
    }
  };

  const seeList = () => {
    closeSheet();
    openPage('routeList');
  };

  const sleepLabel = sleep === 'off' ? 'Off' : sleep === 'endOfTrack' ? 'End of this song' : `${sleep.minutes} minutes`;

  return (
    <div ref={layer} className="hz-route">
      <div className="hz-route-bar">
        {nothingAfter && <p className="hz-route-none">Nothing after this song</p>}
        <div className="hz-route-buttons">
          <button type="button" className="hz-route-refill" aria-busy={busy} disabled={busy} onClick={() => void more()}>
            {busy ? <Loader2 size={20} className="hz-spin" aria-hidden="true" /> : <Plus size={20} aria-hidden="true" />}
            <span>30 more minutes</span>
          </button>
          <button type="button" className="hz-route-more" aria-label="More for the route" onClick={() => setSheet(true)}>
            <MoreHorizontal size={22} aria-hidden="true" />
          </button>
        </div>
      </div>

      {view === 'route' && <RouteRows />}

      {sheet && (
        <ActionSheet label="More for the route" onClose={closeSheet}>
          <button
            type="button"
            className={sheetAction}
            aria-pressed={shuffle}
            onClick={() => void usePlayerStore.getState().toggleShuffle()}
          >
            <Shuffle size={20} aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">Shuffle what comes</span>
            <span className="text-ink-2">{shuffle ? 'On' : 'Off'}</span>
          </button>
          <button type="button" className={sheetAction} onClick={fillToMidnight}>
            <Moon size={20} aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">Fill to midnight</span>
          </button>
          <button type="button" className={sheetAction} aria-expanded={sleepOpen} onClick={() => setSleepOpen((v) => !v)}>
            <Timer size={20} aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">Sleep timer</span>
            <span className="text-ink-2">{sleepLabel}</span>
          </button>
          {sleepOpen &&
            SLEEP_OPTIONS.map((option) => (
              <button
                key={option.label}
                type="button"
                className={`${sheetAction} pl-14`}
                aria-pressed={sameMode(option.mode, sleep)}
                onClick={() => {
                  void usePlayerStore.getState().setSleepTimer(option.mode);
                  setSleepOpen(false);
                }}
              >
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
              </button>
            ))}
          {naming ? (
            <form
              className="flex items-center gap-2 px-2 py-2"
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                void save();
              }}
            >
              <input
                type="text"
                aria-label="Playlist name"
                placeholder="Playlist name"
                value={name}
                autoFocus
                onChange={(e) => setName(e.target.value)}
                className="min-h-11 min-w-0 flex-1 rounded-[var(--r-ctl)] border border-ink/[0.14] bg-transparent px-3 text-base text-ink"
              />
              <button type="submit" disabled={!name.trim() || saving} className="v-btn v-btn-primary min-h-11 px-4">
                Save
              </button>
            </form>
          ) : (
            <button type="button" className={sheetAction} onClick={() => setNaming(true)}>
              <ListPlus size={20} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">Save as a playlist</span>
            </button>
          )}
          <button type="button" className={`${sheetAction} ${armed ? 'text-bad' : ''}`} onClick={() => void clear()}>
            <Trash2 size={20} aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{armed ? 'Tap again to clear what comes' : 'Clear what comes'}</span>
          </button>
          <button type="button" className={sheetAction} onClick={seeList}>
            <ListMusic size={20} aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">See as a list</span>
          </button>
        </ActionSheet>
      )}
    </div>
  );
}
