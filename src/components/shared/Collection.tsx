import { ArrowLeft, Disc, ListMusic, ListPlus, Play, Shuffle } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useToastStore } from '../../stores/useToastStore';
import type { Track } from '../../types';
import { useCoverColors } from '../tape/coverColors';
import { tapeSource } from '../tape/tapeDrag';
import { Art } from './Art';
import { SelectTracksButton } from './BulkSelectionBar';
import './tapePages.css';

/** Fisher-Yates on a copy, so the list on screen keeps its order. */
export function shuffled<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Album or playlist cover. With `loadTracks` it can be played in place and dragged onto the tape. */
export function CoverCard({
  title,
  subtitle,
  artworkUrl,
  fallback,
  onOpen,
  loadTracks,
}: {
  title: string;
  subtitle: string;
  artworkUrl?: string | null;
  fallback: 'disc' | 'list';
  onOpen: () => void;
  loadTracks?: () => Promise<Track[]>;
}) {
  const Icon = fallback === 'disc' ? Disc : ListMusic;

  const playNow = async () => {
    try {
      const isHidden = useSettingsStore.getState().isTrackHidden;
      const tracks = (await loadTracks!()).filter((t) => !isHidden(t));
      if (tracks.length === 0) {
        useToastStore.getState().showToast(`No songs found in "${title}"`);
        return;
      }
      await usePlayerStore.getState().play(tracks[0], tracks);
    } catch {
      useToastStore.getState().showToast(`Could not play "${title}"`);
    }
  };

  return (
    <div
      className="tp-cover"
      ref={loadTracks ? tapeSource({ label: title, load: loadTracks }) : undefined}
    >
      <button type="button" onClick={onOpen} className="block w-full text-left">
        <span className="tp-cover-art">
          {artworkUrl ? (
            <Art src={artworkUrl} alt={title} loading="lazy" />
          ) : (
            <Icon className="h-8 w-8 text-ink-3" strokeWidth={1.5} />
          )}
        </span>
        <span className="mt-2 block truncate text-sm font-bold text-ink">{title}</span>
        <span className="block truncate text-xs tabular-nums text-ink-2">{subtitle}</span>
      </button>
      {loadTracks && (
        <button type="button" aria-label={`Play ${title}`} onClick={() => void playNow()} className="tp-cover-play">
          <Play className="h-5 w-5 translate-x-px fill-current" />
        </button>
      )}
    </div>
  );
}

/** Header flooded in the cover's colours, shared by album, artist and playlist pages. */
export function CollectionHeader({
  artworkUrl,
  seed,
  title,
  meta,
  fallback,
  onBack,
  backLabel = 'Back',
  loadTracks,
  children,
}: {
  artworkUrl?: string | null;
  seed: string;
  title: string;
  meta?: ReactNode;
  fallback: ReactNode;
  onBack: () => void;
  backLabel?: string;
  loadTracks?: () => Track[];
  children: ReactNode;
}) {
  const colors = useCoverColors(artworkUrl ?? undefined, seed);
  const head = useRef<HTMLElement>(null);
  // The scroller is shared by all screens; a newly opened page starts at its top.
  useEffect(() => {
    const scroller = head.current?.closest('main');
    if (scroller) scroller.scrollTop = 0;
  }, [seed]);
  return (
    <header
      ref={head}
      className="flood tp-head"
      style={{ '--g': colors.ground, '--i': colors.ink } as React.CSSProperties}
    >
      <button type="button" onClick={onBack} className="v-btn tp-btn">
        <ArrowLeft className="h-4 w-4" />
        <span>{backLabel}</span>
      </button>
      <div className="tp-head-main">
        <div
          className="tp-head-art"
          ref={loadTracks ? tapeSource({ label: title, load: loadTracks }) : undefined}
        >
          {artworkUrl ? <Art src={artworkUrl} alt={title} loading="eager" /> : fallback}
        </div>
        <div className="w-full min-w-0 flex-1">
          <h1 className="sr-only">{title}</h1>
          <div className="mb-4 mt-2 text-[17px] tabular-nums">{meta}</div>
          <div className="tp-actions flex flex-wrap items-center gap-2">{children}</div>
        </div>
      </div>
    </header>
  );
}

/** Play, shuffle and add to tape for a list of songs; `children` sit before Select. */
export function CollectionActions({
  tracks,
  playLabel = 'Play',
  children,
}: {
  tracks: Track[];
  playLabel?: string;
  children?: ReactNode;
}) {
  const play = usePlayerStore((s) => s.play);
  const empty = tracks.length === 0;

  const addToTape = async () => {
    const showToast = useToastStore.getState().showToast;
    try {
      await usePlayerStore.getState().enqueueMany(tracks);
      showToast(tracks.length === 1 ? 'Added 1 song' : `Added ${tracks.length} songs`);
    } catch {
      showToast('Could not add songs');
    }
  };

  return (
    <>
      <button
        type="button"
        disabled={empty}
        onClick={() => void play(tracks[0], tracks)}
        className="v-accent-btn"
      >
        <Play className="h-4 w-4 fill-current" />
        <span>{playLabel}</span>
      </button>
      <button
        type="button"
        disabled={empty}
        onClick={() => {
          const list = shuffled(tracks);
          void play(list[0], list);
        }}
        className="v-btn tp-btn"
      >
        <Shuffle className="h-4 w-4" />
        <span>Shuffle</span>
      </button>
      <button type="button" disabled={empty} onClick={() => void addToTape()} className="v-btn tp-btn">
        <ListPlus className="h-4 w-4" />
        <span>Add to tape</span>
      </button>
      {children}
      <SelectTracksButton tracks={tracks} />
    </>
  );
}
