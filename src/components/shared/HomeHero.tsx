import { Clock, Moon, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useToastStore } from '../../stores/useToastStore';
import { mediaKey } from '../../stores/utils';
import type { SleepTimerMode, Track } from '../../types';
import { currentIndexOf, playheadMs } from '../tape/playhead';
import { afterTheEnd, clockAt, formatSpan, layoutTape, takeUntil } from '../tape/tapeMath';
import './tapePages.css';

const TICK_MS = 10_000;

const SLEEP_OPTIONS: { label: string; mode: SleepTimerMode }[] = [
  ...[15, 30, 45, 60].map((minutes) => ({ label: `${minutes} minutes`, mode: { minutes } })),
  { label: 'End of this song', mode: 'endOfTrack' as const },
  { label: 'Off', mode: 'off' as const },
];

/** What is left to hear, in real (not music) milliseconds. */
function tapeNow() {
  const { playback } = usePlayerStore.getState();
  const speed = useSettingsStore.getState().playbackSpeed || 1;
  const queued = playback.queue.length > 0;
  const queue = queued ? playback.queue : playback.currentTrack ? [playback.currentTrack] : [];
  const index = playback.currentTrack ? (queued ? currentIndexOf(playback) : 0) : -1;
  const { end } = layoutTape(queue, index, index >= 0 ? playheadMs() : 0, playback.durationMs);
  return { queue, index, end, speed, leftMs: end / speed, repeat: playback.repeatMode, shuffle: playback.shuffle && queue.length > 1 };
}

/** Adds about `needMs` of listening from `pool`, skipping what is queued or hidden. */
export async function fillTape(pool: Track[], needMs: number): Promise<void> {
  const { showToast } = useToastStore.getState();
  const { isTrackHidden } = useSettingsStore.getState();
  const { queue, speed } = tapeNow();
  const seen = new Set(queue.map((t) => mediaKey(t.pluginId, t.id)));
  const fresh = pool.filter((t) => {
    const key = mediaKey(t.pluginId, t.id);
    if (seen.has(key) || isTrackHidden(t)) return false;
    seen.add(key);
    return true;
  });
  const need = needMs * speed;
  const picked = takeUntil(fresh, need);
  if (picked.length === 0) {
    showToast('No new songs to add');
    return;
  }
  try {
    await usePlayerStore.getState().enqueueMany(picked);
    const added = picked.length === 1 ? '1 song' : `${picked.length} songs`;
    const short = layoutTape(picked, -1, 0).end < need;
    showToast(short ? `Only found ${added} to add` : `Added ${added}`);
  } catch {
    showToast('Could not add songs');
  }
}

function SleepMenu() {
  const [open, setOpen] = useState(false);
  const mode = usePlayerStore((s) => s.sleepTimer.mode);
  const setSleepTimer = usePlayerStore((s) => s.setSleepTimer);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close(e);
    };
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', key);
    window.addEventListener('cueform:back', close);
    document.addEventListener('pointerdown', outside);
    root.current?.querySelector<HTMLButtonElement>('[role="group"] button')?.focus({ preventScroll: true });
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('cueform:back', close);
      document.removeEventListener('pointerdown', outside);
    };
  }, [open]);

  const label =
    mode === 'off' ? 'Sleep timer' : mode === 'endOfTrack' ? 'Sleep: end of song' : `Sleep: ${mode.minutes} min`;

  return (
    <div ref={root} className="relative">
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="v-btn tp-btn"
      >
        <Clock className="h-4 w-4" />
        <span>{label}</span>
      </button>
      {open && (
        <div role="group" aria-label="Sleep timer options" className="v-menu absolute right-0 top-full z-30 mt-1 w-52 p-1">
          {SLEEP_OPTIONS.map((option) => {
            const active =
              typeof option.mode === 'object'
                ? typeof mode === 'object' && mode.minutes === option.mode.minutes
                : mode === option.mode;
            return (
              <button
                key={option.label}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  void setSleepTimer(option.mode);
                  setOpen(false);
                  trigger.current?.focus();
                }}
                className={`block min-h-11 w-full rounded-[var(--r-ctl)] px-3 text-left text-sm hover:bg-soft ${
                  active ? 'font-bold text-acc' : 'text-ink'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** How long the music will last, and ways to make it last longer. */
export function HomeHero({ pool, children }: { pool: Track[]; children?: ReactNode }) {
  // Subscriptions only: the numbers are read from the stores below.
  usePlayerStore((s) => s.playback.queue);
  usePlayerStore((s) => s.playback.queueIndex);
  usePlayerStore((s) => s.playback.currentTrack);
  usePlayerStore((s) => s.playback.status);
  usePlayerStore((s) => s.playback.durationMs);
  usePlayerStore((s) => s.playback.repeatMode);
  usePlayerStore((s) => s.playback.shuffle);
  usePlayerStore((s) => Math.floor(s.playback.positionMs / TICK_MS));
  useSettingsStore((s) => s.playbackSpeed);
  const autoplay = useSettingsStore((s) => s.autoplay);
  const liked = useLibraryStore((s) => s.likedTracks);
  const history = useLibraryStore((s) => s.history);
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((n) => n + 1), TICK_MS);
    return () => window.clearInterval(id);
  }, []);

  const { queue, index, end, speed, leftMs, repeat, shuffle } = tapeNow();
  const songs = (n: number) => (n === 1 ? '1 song' : `${n} songs`);
  const after = queue.length - index - 1;

  let title: string;
  let line: string;
  if (queue.length === 0) {
    title = 'Nothing on the tape';
    line = 'No songs are queued.';
  } else if (index < 0) {
    title = `${formatSpan(leftMs)} ready to play`;
    line = `${songs(queue.length)} queued.`;
  } else {
    const endless = shuffle || repeat !== 'off';
    title = !endless ? `Music until ${clockAt(end, speed)}` : 'Music keeps going';
    line =
      after > 0
        ? `${songs(after)} after this one, ${formatSpan(leftMs)} in all.`
        : `This is the last song, ${formatSpan(leftMs)} left.`;
    if (shuffle && repeat !== 'one') line = `${afterTheEnd(repeat, autoplay, true)}.`;
    else if (endless) line += ` ${afterTheEnd(repeat, autoplay)}.`;
  }

  const fillPool = () => [...pool, ...liked, ...history];

  const fillToMidnight = () => {
    const now = Date.now();
    const need = new Date(now).setHours(24, 0, 0, 0) - now - tapeNow().leftMs;
    if (need < 60_000) {
      useToastStore.getState().showToast('The music already reaches midnight');
      return;
    }
    void fillTape(fillPool(), need);
  };

  return (
    <section aria-label="Spotlight" className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0">
        <h1 className="tp-h1 tabular-nums text-ink">{title}</h1>
        <p className="tp-sub tabular-nums">{line}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {children}
        <button
          type="button"
          onClick={() => void fillTape(fillPool(), 30 * 60_000)}
          className="v-btn v-btn-primary tp-btn"
        >
          <Plus className="h-4 w-4" />
          <span>30 more minutes</span>
        </button>
        <button type="button" onClick={fillToMidnight} className="v-btn tp-btn">
          <Moon className="h-4 w-4" />
          <span>Fill to midnight</span>
        </button>
        <SleepMenu />
      </div>
    </section>
  );
}
