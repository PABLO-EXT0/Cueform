import { Heart } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { mediaKey } from '../../stores/utils';
import type { LyricLine, Track } from '../../types';
import { formatDurationMs, formatStreamQualityBadge } from '../shared/format';
import { TrackArt } from '../shared/TrackArt';
import { VideoStage } from '../shared/VideoStage';
import { useCoverColors } from '../tape/coverColors';
import { playheadMs } from '../tape/playhead';
import { activeLineIndex, LYRIC_GAP_MS } from './lyricsLines';
import './lyrics.css';

/** How long auto-scroll stays out of the way after the person scrolls. */
const HOLD_MS = 4000;

function reducedMotion(): boolean {
  const choice = document.documentElement.dataset.reduceMotion;
  if (choice === 'on') return true;
  return choice !== 'off' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

function SyncedLines({ lines, trackKey }: { lines: LyricLine[]; trackKey: string }) {
  const seek = usePlayerStore((s) => s.seek);
  const positionMs = usePlayerStore((s) => s.playback.positionMs);
  const [active, setActive] = useState(() => activeLineIndex(lines, playheadMs()));
  const listRef = useRef<HTMLOListElement>(null);
  const heldAt = useRef(-HOLD_MS);

  useEffect(() => {
    const tick = () => setActive(activeLineIndex(lines, playheadMs()));
    tick();
    const id = window.setInterval(tick, 100);
    return () => window.clearInterval(id);
  }, [lines, positionMs]);

  useEffect(() => {
    const scroller = listRef.current?.closest('main');
    if (!scroller) return;
    scroller.scrollTop = 0;
    heldAt.current = -HOLD_MS;
    const hold = () => {
      heldAt.current = performance.now();
    };
    // A press on the scroller itself is its scrollbar.
    const press = (e: Event) => {
      if (e.target === scroller) hold();
    };
    const keys = (e: Event) => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes((e as KeyboardEvent).key)) hold();
    };
    const events: Array<[string, (e: Event) => void]> = [
      ['wheel', hold],
      ['touchmove', hold],
      ['pointerdown', press],
      ['keydown', keys],
    ];
    events.forEach(([type, fn]) => scroller.addEventListener(type, fn, { passive: true }));
    return () => {
      events.forEach(([type, fn]) => scroller.removeEventListener(type, fn));
      // Every screen shares this scroller; do not leave the next one halfway down.
      scroller.scrollTop = 0;
    };
  }, [trackKey]);

  useEffect(() => {
    if (active < 0 || performance.now() - heldAt.current < HOLD_MS) return;
    const line = listRef.current?.querySelector('[aria-current="true"]');
    const scroller = line?.closest('main');
    if (!line || !scroller) return;
    const box = scroller.getBoundingClientRect();
    // On a phone a pinned video covers the top of the page.
    const video = scroller.clientWidth < 768 ? scroller.querySelector('.lyrics-page.has-video aside') : null;
    const offset = video ? video.getBoundingClientRect().height + 24 : box.height * 0.33;
    scroller.scrollTo?.({
      top: scroller.scrollTop + line.getBoundingClientRect().top - box.top - offset,
      behavior: reducedMotion() ? 'auto' : 'smooth',
    });
  }, [active]);

  return (
    <ol ref={listRef}>
      {lines.map((line, i) => (
        <li key={`${line.timeMs}-${i}`} className={i > 0 && line.timeMs - lines[i - 1].timeMs > LYRIC_GAP_MS ? 'lyrics-gap' : undefined}>
          <button
            type="button"
            className="words-line"
            aria-current={i === active ? 'true' : undefined}
            onClick={() => {
              heldAt.current = -HOLD_MS;
              void seek(line.timeMs);
            }}
          >
            <small className="tabular-nums">{formatDurationMs(line.timeMs)}</small>
            <span>
              {line.text}
              {line.translation && <span className="lyrics-translation">{line.translation}</span>}
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}

function Words({ track }: { track: Track }) {
  const lyrics = usePlayerStore((s) => s.lyrics);
  const loading = usePlayerStore((s) => s.lyricsLoading);
  const [failedId, setFailedId] = useState<string | null>(null);
  const requested = useRef<string | null>(null);
  const trackKey = mediaKey(track.pluginId, track.id);

  const load = () => {
    requested.current = trackKey;
    setFailedId(null);
    void usePlayerStore
      .getState()
      .fetchLyrics(track, false)
      .then(() => {
        const s = usePlayerStore.getState();
        if (!s.lyrics && s.error) setFailedId(trackKey);
      });
  };

  useEffect(() => {
    if (loading || lyrics?.trackId === track.id || requested.current === trackKey) return;
    load();
  });

  const retry = (
    <button type="button" className="lyrics-retry" onClick={load}>
      Retry
    </button>
  );

  if (loading) {
    return <p className="lyrics-note" role="status">Loading lyrics…</p>;
  }
  if (failedId === trackKey) {
    return (
      <div className="lyrics-note" role="alert">
        <p>The lyrics could not be loaded.</p>
        {retry}
      </div>
    );
  }
  const mine = lyrics?.trackId === track.id ? lyrics : null;
  if (!mine || (mine.lines.length === 0 && !mine.plainText)) {
    return (
      <div className="lyrics-note">
        <p>No lyrics were found for this song. It may be instrumental.</p>
        {retry}
      </div>
    );
  }
  const synced = mine.synced && mine.lines.length > 0;
  return (
    <>
      {synced ? (
        <SyncedLines lines={mine.lines} trackKey={trackKey} />
      ) : (
        <p className="lyrics-plain">{mine.plainText || mine.lines.map((l) => l.text).join('\n')}</p>
      )}
      <p className="lyrics-source">
        Lyrics from {mine.source}
        {synced ? ', synced. Select a line to jump there.' : ', not synced.'}
      </p>
    </>
  );
}

function Stage({ track }: { track: Track }) {
  const mediaMode = usePlayerStore((s) => s.mediaMode);
  const setMediaMode = usePlayerStore((s) => s.setMediaMode);
  const nowPlayingOpen = usePlayerStore((s) => s.nowPlayingOpen);
  const stream = usePlayerStore((s) => s.playback.currentStream);
  const isLiked = useLibraryStore((s) => Boolean(s.likedIds[mediaKey(track.pluginId, track.id)]));
  const toggleLike = useLibraryStore((s) => s.toggleLike);
  const colors = useCoverColors(track.artworkUrl, mediaKey(track.pluginId, track.id));
  const quality = formatStreamQualityBadge(stream);
  const video = mediaMode === 'video';

  return (
    <div
      className={`words lyrics-page ${video ? 'has-video' : ''}`}
      style={{ '--g': colors.ground, '--i': colors.ink } as CSSProperties}
    >
      <aside>
        {video ? (
          // The full-screen phone player has its own video; only one may run.
          !nowPlayingOpen && <VideoStage />
        ) : (
          <TrackArt src={track.artworkUrl} alt={`Cover of ${track.album || track.title}`} className="lyrics-cover" iconClassName="h-14 w-14" />
        )}
        <div className="lyrics-title">
          <h2>{track.title}</h2>
          <button
            type="button"
            aria-label={isLiked ? 'Unlike track' : 'Like track'}
            aria-pressed={isLiked}
            onClick={() => void toggleLike(track)}
          >
            <Heart className={`h-5 w-5 ${isLiked ? 'fill-current' : ''}`} strokeWidth={1.7} />
          </button>
        </div>
        <p className="lyrics-by">{track.artists.join(', ')}</p>
        {(track.album || quality) && (
          <p className="lyrics-meta">{[track.album, quality].filter(Boolean).join(', ')}</p>
        )}
        <div className="seg" role="group" aria-label="Media mode">
          {(['song', 'video'] as const).map((mode) => (
            <button key={mode} type="button" aria-pressed={mediaMode === mode} onClick={() => void setMediaMode(mode, mode === 'video')}>
              {mode === 'song' ? 'Song' : 'Video'}
            </button>
          ))}
        </div>
      </aside>
      <div className="lyrics-words">
        <Words track={track} />
      </div>
    </div>
  );
}

/** Words of the playing song, in its cover colours. */
export function LyricsView() {
  const track = usePlayerStore((s) => s.playback.currentTrack);
  const setActiveTab = useNavigationStore((s) => s.setActiveTab);
  if (!track) {
    return (
      <div className="lyrics-empty">
        <h1 className="sr-only">Lyrics</h1>
        <p>Play a song to see its words here.</p>
        <button type="button" className="v-btn v-btn-primary" onClick={() => setActiveTab('library')}>
          Open library
        </button>
      </div>
    );
  }
  return <Stage track={track} />;
}
