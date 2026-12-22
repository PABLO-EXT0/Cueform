import { Fragment, useEffect, useRef } from 'react';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { TrackArt } from '../shared/TrackArt';
import { ComingSlab } from './ComingSlab';
import { keyOf } from './tapeData';
import { setTapeTarget, useTapeDrag } from './tapeDrag';
import { useCoverColors } from './coverColors';
import { useFitText } from './useFitText';
import { useSlabDrag } from './useSlabDrag';
import { playIndex, type SongTape, useSongTape } from './useSongTape';
import { WaveSeek } from './WaveSeek';
import type { Track } from '../../types';
import './strip.css';

/** The desktop queue: the song before, the playing song open, then the coming songs in a row. */
export function StackStrip() {
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const tape = useSongTape();
  const { track, index, coming, before, endText } = tape;
  const count = usePlayerStore((s) => s.playback.queue.length);
  const openContextMenu = useNavigationStore((s) => s.openContextMenu);
  const drag = useSlabDrag(listRef, 'x', coming);
  const dragging = useTapeDrag((s) => s.drag !== null);
  const { gap, gapAt, setGap, bind } = drag;

  // Pages drop songs and albums here. Over the coming songs the list decides the place; anywhere
  // else on the strip the song goes right after the playing one.
  useEffect(() => {
    const inside = (x: number, y: number) => {
      const r = rootRef.current?.getBoundingClientRect();
      return Boolean(r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
    };
    const at = (x: number, y: number) => {
      const r = listRef.current?.getBoundingClientRect();
      return r && x >= r.left && x <= r.right ? gapAt(x, y) : index + 1;
    };
    setTapeTarget({
      over: (x, y) => {
        const ok = inside(x, y);
        if (ok) setGap(at(x, y));
        return ok;
      },
      drop: (x, y) => (inside(x, y) ? at(x, y) : null),
      leave: () => setGap(null),
    });
    return () => setTapeTarget(null);
  }, [gapAt, setGap, index]);

  // A mouse wheel turned over the row scrolls it sideways.
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const gapBeforeEnd = gap !== null && gap > index && !coming.some((c) => c.index === gap);

  return (
    <div ref={rootRef} className={`tape-strip stack-strip ${dragging ? 'is-target' : ''}`} data-no-sheet-swipe="true">
      {before && <PrevSlab track={before.track} index={before.index} />}
      {track && <OpenSlab tape={tape} track={track} index={index} />}

      <div ref={listRef} role="group" aria-label="Coming songs" className="strip-coming">
        {coming.map((c) => (
          <Fragment key={c.index}>
            {gap === c.index && <span className="strip-gap" aria-hidden="true" />}
            <div
              data-queue-index={c.index}
              className="strip-item"
              onContextMenu={(e) => {
                e.preventDefault();
                openContextMenu(c.track, c.index);
              }}
            >
              <ComingSlab song={c} bind={bind} held={drag.held === c.index} layout="column" className="h-full" />
            </div>
          </Fragment>
        ))}
        {gapBeforeEnd && <span className="strip-gap" aria-hidden="true" />}
        {endText && <div className="strip-end">{endText}</div>}
      </div>

      {count === 0 && (
        <p className="strip-empty">The tape is empty. Play something, or drag a song or an album here.</p>
      )}
    </div>
  );
}

function PrevSlab({ track, index }: { track: Track; index: number }) {
  const colors = useCoverColors(track.artworkUrl, keyOf(track));
  const openContextMenu = useNavigationStore((s) => s.openContextMenu);
  return (
    <button
      type="button"
      aria-label="Previous song"
      onClick={() => playIndex(index)}
      onContextMenu={(e) => {
        e.preventDefault();
        openContextMenu(track, index);
      }}
      className="strip-prev"
      style={{ background: colors.ground, color: colors.ink }}
    >
      <span className="strip-prev-title">{track.title}</span>
    </button>
  );
}

function OpenSlab({ tape, track, index }: { tape: SongTape; track: Track; index: number }) {
  const { colors, hasWords, curLine, nextLine, next2Line } = tape;
  const openContextMenu = useNavigationStore((s) => s.openContextMenu);
  const bigRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  // Before the first line the big slot shows the coming line, dimmed.
  const big = curLine || nextLine;
  useFitText(bigRef, hasWords ? big : '', 34, 20);
  useFitText(titleRef, hasWords ? '' : track.title, 56, 20);
  const sub1 = curLine ? nextLine : next2Line;
  const sub2 = curLine ? next2Line : '';

  return (
    <div
      className="strip-open"
      style={{ background: colors.ground, color: colors.ink }}
      onContextMenu={(e) => {
        e.preventDefault();
        openContextMenu(track, index);
      }}
    >
      <TrackArt src={track.artworkUrl} alt="" className="strip-cover" />
      <div className="strip-text">
        {hasWords ? (
          <>
            <div ref={bigRef} className="strip-big" style={{ opacity: curLine ? 1 : 0.5 }}>
              {big}
            </div>
            <div className="strip-sub">{sub1}</div>
            <div className="strip-sub">{sub2}</div>
          </>
        ) : (
          <>
            <div ref={titleRef} className="strip-title">
              {track.title}
            </div>
            <div className="strip-artist">{track.artists.join(', ')}</div>
          </>
        )}
      </div>
      <div className="strip-wave">
        <WaveSeek axis="x" colors={colors} />
      </div>
    </div>
  );
}
