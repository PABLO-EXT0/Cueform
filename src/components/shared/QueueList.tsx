import { Check, ChevronDown, ChevronUp, ListMusic, ListPlus, MoreHorizontal, Trash2, Volume2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Track } from '../../types';
import { pulse } from '../../utils/pulse';
import { ActionSheet } from './ActionSheet';
import { clockAt, layoutTape } from '../tape/tapeMath';
import { ReorderHandle, type DragState } from './ReorderHandle';
import { Snackbar } from './Snackbar';
import { SwipeRow } from './SwipeRow';
import { dragShiftRows, playedDropIndex, playNextTarget, summarizeQueue } from './uiMath';
import './queue.css';

export type QueueArtKind = 'current' | 'track';

export interface QueueListProps {
  queue: Track[];
  /** Index of the playing track, or null. */
  currentIndex: number | null;
  positionMs: number;
  /** The player picks at random, so rows have no known start time. */
  shuffle?: boolean;
  /** Playback speed, so the clock times match how fast the music really runs. */
  speed?: number;
  /** Shown when an edit was rejected because the queue changed elsewhere (remote). */
  staleNotice?: boolean;
  renderArt: (track: Track, kind: QueueArtKind, className: string) => ReactNode;
  onPlayIndex: (index: number) => void;
  onReorder: (from: number, to: number) => void;
  onRemove: (index: number) => void;
  /** Undo for a removal: put `track` back at `index`. */
  onRestore: (track: Track, index: number) => void;
  onClearPlayed: () => void;
  onClearQueue: () => void;
  /** Resolves true when saved. Omit to hide "Save as playlist". */
  onSave?: (name: string) => Promise<boolean>;
  /** Hide the title + summary and the now-playing card (when embedded in another screen). */
  compact?: boolean;
  emptyText?: string;
  /** Right-aligned controls in the header row (shuffle, etc.), next to the overflow menu. */
  headerActions?: ReactNode;
}

interface Removed {
  track: Track;
  index: number;
  key: number;
}

/**
 * Queue screen body shared by the phone remote, the local phone queue and the desktop queue:
 * slim "Up next" header with an overflow menu, played group, now-playing card (hidden inside the
 * desktop stage) and flat rows with swipe actions, drag reorder and an Undo snackbar.
 */
export function QueueList(props: QueueListProps) {
  const {
    queue,
    currentIndex: current,
    positionMs,
    speed = 1,
    shuffle = false,
    staleNotice,
    renderArt,
    onPlayIndex,
    onReorder,
    onRemove,
    onRestore,
    onClearPlayed,
    onClearQueue,
    onSave,
    compact,
    emptyText = 'The queue is empty.',
    headerActions,
  } = props;
  const [removed, setRemoved] = useState<Removed | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showPlayedChoice, setShowPlayed] = useState<boolean | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [drag, setDrag] = useState<DragState | null>(null);
  const keyRef = useRef(0);
  const upNextRef = useRef<HTMLUListElement>(null);

  const summary = summarizeQueue(queue, current, positionMs);
  const playedCount = current !== null ? Math.max(0, current) : 0;
  const upNextStart = current === null ? 0 : current + 1;
  // A long history would push the playing song off screen, so only a short one starts open.
  const showPlayed = showPlayedChoice ?? playedCount <= 3;
  const layout = layoutTape(queue, current ?? -1, current === null ? 0 : positionMs);
  const endsAt = clockAt(layout.end, speed);

  useEffect(() => {
    if (!confirmClear) return;
    const t = setTimeout(() => setConfirmClear(false), 4000);
    return () => clearTimeout(t);
  }, [confirmClear]);

  const remove = useCallback(
    (index: number) => {
      const track = queue[index];
      if (!track) return;
      pulse('remove');
      keyRef.current += 1;
      setRemoved({ track, index, key: keyRef.current });
      onRemove(index);
    },
    [queue, onRemove],
  );

  const playNext = useCallback(
    (index: number) => {
      const to = playNextTarget(index, current);
      pulse('tap');
      if (to !== null) {
        onReorder(index, to);
      }
    },
    [current, onReorder],
  );

  /** Drop slot (final queue index) for a played track dragged to pointer `y`; null outside Up next. */
  const playedDropTarget = (y: number): number | null => {
    const rows = Array.from(upNextRef.current?.children ?? []);
    return playedDropIndex(
      rows.map((r) => r.getBoundingClientRect()),
      y,
      upNextStart,
    );
  };

  const draggingPlayed = drag !== null && current !== null && drag.from < current;
  /** Row that shows the drop line while a played track is dragged over Up next. */
  const dropLine = (index: number): 'top' | 'bottom' | undefined => {
    if (!draggingPlayed || !drag || drag.to === drag.from || current === null) return undefined;
    if (drag.to === current && index === upNextStart) return 'top';
    if (drag.to > current && index === drag.to) return 'bottom';
    return undefined;
  };

  const renderRow = (track: Track, index: number, played?: boolean) => (
    <QueueRow
      key={`${track.pluginId}:${track.id}:${index}`}
      track={track}
      index={index}
      played={played}
      when={played ? 'Played' : shuffle ? '' : clockAt(layout.starts[index], speed)}
      dragMin={upNextStart}
      dragMax={queue.length - 1}
      dropLine={dropLine(index)}
      resolveTarget={played ? (y) => playedDropTarget(y) : undefined}
      onRequeue={played && current !== null ? () => playNext(index) : undefined}
      shiftPx={drag && !draggingPlayed ? dragShiftRows(index, drag.from, drag.to) * drag.h : 0}
      renderArt={renderArt}
      onDrag={setDrag}
      onPlay={() => onPlayIndex(index)}
      onRemove={() => remove(index)}
      onPlayNext={() => playNext(index)}
      onMove={(from, to) => {
        pulse('tap');
        onReorder(from, to);
      }}
      isFirst={index === upNextStart}
      isLast={index === queue.length - 1}
    />
  );

  const actions = (
    <div className="q-actions">
      {headerActions}
      <OverflowMenu
        canClearPlayed={playedCount > 0}
        canClearQueue={compact ? queue.length > 0 : undefined}
        onSave={compact && onSave && queue.length > 0 ? () => setSaving(true) : undefined}
        onClearPlayed={() => {
          pulse('remove');
          onClearPlayed();
        }}
        onClearQueue={() => {
          pulse('remove');
          onClearQueue();
        }}
      />
    </div>
  );

  return (
    <div className="q-root">
      {compact ? (
        <div className="q-head q-head-compact">{actions}</div>
      ) : (
        <header className="q-head">
          <div>
            <h1 className="q-title">Queue</h1>
            {queue.length > 0 && (
              <p className="q-sub">
                {shuffle ? 'Shuffle is on' : `Ends at ${endsAt}`}, {summary.left} {summary.left === 1 ? 'song' : 'songs'} left
              </p>
            )}
          </div>
          <div className="q-buttons">
            {onSave && queue.length > 0 && (
              <button type="button" className="q-btn" onClick={() => setSaving(true)}>
                <ListPlus className="h-[18px] w-[18px]" strokeWidth={1.8} />
                Save as playlist
              </button>
            )}
            {queue.length > 0 && (
              <button
                type="button"
                className={`q-btn ${confirmClear ? 'q-btn-danger' : ''}`}
                onClick={() => {
                  if (!confirmClear) {
                    setConfirmClear(true);
                    return;
                  }
                  setConfirmClear(false);
                  pulse('remove');
                  onClearQueue();
                }}
              >
                <Trash2 className="h-[18px] w-[18px]" strokeWidth={1.8} />
                {confirmClear ? 'Tap again to clear' : 'Clear'}
              </button>
            )}
            {actions}
          </div>
        </header>
      )}

      {staleNotice && (
        <p role="status" className="q-notice">
          The queue changed on the desktop. Showing the latest version; try again.
        </p>
      )}

      {queue.length === 0 ? (
        <div className="q-empty">
          <ListMusic className="h-8 w-8" strokeWidth={1.5} />
          {emptyText}
        </div>
      ) : (
        <>
          {playedCount > 0 && (
            <div>
              <button type="button" aria-expanded={showPlayed} onClick={() => setShowPlayed(!showPlayed)} className="q-played-toggle">
                Played songs: {playedCount}
                <ChevronDown className={`h-4 w-4 transition-transform ${showPlayed ? 'rotate-180' : ''}`} strokeWidth={1.8} />
              </button>
              {showPlayed && <ul className="q-list">{queue.slice(0, playedCount).map((t, i) => renderRow(t, i, true))}</ul>}
            </div>
          )}

          {!compact && current !== null && queue[current] && (
            <div className="q-now" role="group" aria-label="Now playing">
              <span className="q-art-box">
                {renderArt(queue[current], 'current', 'q-art')}
                <span className="q-art-scrim" aria-hidden="true">
                  <Volume2 className="h-4 w-4" strokeWidth={1.8} />
                </span>
              </span>
              <span className="q-text">
                <span className="q-name">{queue[current].title}</span>
                <span className="q-artist">Playing now, {queue[current].artists.join(', ')}</span>
              </span>
            </div>
          )}

          <ul ref={upNextRef} className="q-list" aria-label="Up next">
            {queue.slice(upNextStart).map((t, i) => renderRow(t, upNextStart + i))}
          </ul>

          {compact && onSave && (
            <div className="q-foot">
              <button type="button" className="q-link" onClick={() => setSaving(true)}>
                <ListPlus className="h-4 w-4" strokeWidth={1.6} />
                Save as playlist
              </button>
            </div>
          )}
        </>
      )}

      {saving && onSave && (
        <SaveSheet
          onClose={() => setSaving(false)}
          onSave={async (name) => {
            setSaving(false);
            const ok = await onSave(name);
            if (ok) {
              pulse('tap');
              setNote(`Saved playlist "${name}"`);
            }
          }}
        />
      )}

      <div className="q-toasts pointer-events-none sticky bottom-2 z-20 mt-2 space-y-2">
        {note && <Snackbar message={note} onDismiss={() => setNote(null)} />}
        {removed && (
          <Snackbar
            key={removed.key}
            message={`Removed "${removed.track.title}"`}
            actionLabel="Undo"
            onAction={() => {
              const r = removed;
              setRemoved(null);
              pulse('tap');
              onRestore(r.track, r.index);
            }}
            onDismiss={() => setRemoved(null)}
          />
        )}
      </div>
    </div>
  );
}

/** "..." menu for the rarely used actions; Clear queue needs a second tap to confirm. */
function OverflowMenu(props: {
  canClearPlayed: boolean;
  /** Undefined when the screen already has its own Clear button. */
  canClearQueue?: boolean;
  onSave?: () => void;
  onClearPlayed: () => void;
  onClearQueue: () => void;
}) {
  const { canClearPlayed, canClearQueue, onSave, onClearPlayed, onClearQueue } = props;
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    setConfirm(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        className="q-icon-btn"
        aria-label="Queue actions"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <MoreHorizontal className="h-[18px] w-[18px]" strokeWidth={1.7} />
      </button>
      {/* Always mounted (hidden when closed) so the actions stay in the markup. */}
      {(
        <div role="menu" aria-label="Queue actions" className="q-menu" hidden={!open}>
          {onSave && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                close();
                onSave();
              }}
            >
              <ListPlus className="h-4 w-4" strokeWidth={1.6} />
              Save as playlist
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            disabled={!canClearPlayed}
            onClick={() => {
              close();
              onClearPlayed();
            }}
          >
            <Check className="h-4 w-4" strokeWidth={1.6} />
            Clear played
          </button>
          {canClearQueue !== undefined && (
            <button
              type="button"
              role="menuitem"
              className="q-danger"
              disabled={!canClearQueue}
              onClick={() => {
                if (!confirm) {
                  setConfirm(true);
                  return;
                }
                close();
                onClearQueue();
              }}
            >
              <Trash2 className="h-4 w-4" strokeWidth={1.6} />
              {confirm ? 'Tap again to clear queue' : 'Clear queue'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function SaveSheet({ onClose, onSave }: { onClose: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState(() => `Queue ${new Date().toLocaleDateString()}`);
  const trimmed = name.trim();
  return (
    <ActionSheet label="Save as playlist" onClose={onClose}>
      <h3 className="q-save-title">Save queue as playlist</h3>
      <input aria-label="Playlist name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} className="q-save-input" />
      <button type="button" disabled={!trimmed} onClick={() => onSave(trimmed)} className="q-save-btn press">
        Save
      </button>
    </ActionSheet>
  );
}

interface QueueRowProps {
  track: Track;
  index: number;
  played?: boolean;
  /** "Played" or the clock time it starts. */
  when: string;
  isFirst: boolean;
  isLast: boolean;
  dragMin: number;
  dragMax: number;
  /** Vertical shift while a sibling is dragged over this row. */
  shiftPx: number;
  renderArt: QueueListProps['renderArt'];
  onDrag: (d: DragState | null) => void;
  onPlay: () => void;
  onRemove: () => void;
  onPlayNext: () => void;
  onMove: (from: number, to: number) => void;
  dropLine?: 'top' | 'bottom';
  /** Played rows: pointer Y -> drop slot in Up next (or null). */
  resolveTarget?: (clientY: number) => number | null;
  onRequeue?: () => void;
}

function QueueRow({ track, index, played, when, isFirst, isLast, dragMin, dragMax, shiftPx, dropLine, resolveTarget, onRequeue, renderArt, onDrag, onPlay, onRemove, onPlayNext, onMove }: QueueRowProps) {
  const [dragDy, setDragDy] = useState<number | null>(null);
  const rowRef = useRef<HTMLLIElement>(null);
  const dragging = dragDy !== null;

  return (
    <SwipeRow
      ref={rowRef}
      onSwipeRemove={onRemove}
      onSwipePlayNext={played ? undefined : onPlayNext}
      className={`${dragging ? 'z-10' : ''} ${dropLine === 'top' ? 'q-drop-top' : dropLine === 'bottom' ? 'q-drop-bottom' : ''}`}
      style={{
        transform: dragging ? `translateY(${dragDy}px)` : shiftPx ? `translateY(${shiftPx}px)` : undefined,
        transition: dragging ? 'none' : 'transform var(--dur-fast) var(--ease-cueform)',
      }}
      surfaceClassName={dragging ? 'q-dragging' : ''}
    >
      <span className="q-handle flex">
        <ReorderHandle
          label={played ? `Move ${track.title} to up next` : `Reorder ${track.title}`}
          index={index}
          min={played ? index : dragMin}
          max={played ? index : dragMax}
          resolveTarget={resolveTarget ? (y) => resolveTarget(y) : undefined}
          onRequeue={onRequeue}
          getRowHeight={() => rowRef.current?.offsetHeight ?? 0}
          onStart={() => pulse('tap')}
          onDragMove={(dy, d) => {
            setDragDy(d ? dy : null);
            onDrag(d);
          }}
          onMove={onMove}
          onRemove={onRemove}
        />
      </span>
      <button type="button" onClick={onPlay} className="q-play">
        <span className={`flex min-w-0 flex-1 items-center gap-3 ${played ? 'q-played' : ''}`}>
          {renderArt(track, 'track', 'q-art')}
          <span className="q-text">
            <span className="q-name">{track.title}</span>
            <span className="q-artist">
              {!played && when && <span className="q-wide">Plays at </span>}
              {when && `${when}, `}{track.artists.join(', ')}
            </span>
          </span>
        </span>
      </button>
      {!played && (
        <>
          <button type="button" aria-label={`Move ${track.title} earlier`} disabled={isFirst} onClick={() => onMove(index, index - 1)} className="q-step">
            <ChevronUp className="h-[18px] w-[18px]" strokeWidth={1.7} />
          </button>
          <button type="button" aria-label={`Move ${track.title} later`} disabled={isLast} onClick={() => onMove(index, index + 1)} className="q-step">
            <ChevronDown className="h-[18px] w-[18px]" strokeWidth={1.7} />
          </button>
        </>
      )}
      <button type="button" aria-label={`Remove ${track.title} from queue`} onClick={onRemove} className="q-remove">
        <X className="h-[18px] w-[18px]" strokeWidth={1.7} />
      </button>
    </SwipeRow>
  );
}
