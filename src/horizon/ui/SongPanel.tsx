import { Heart, Loader2, Pause, Play, Repeat, Shuffle, SkipBack, SkipForward, Volume2, VolumeX } from 'lucide-react';
import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { VideoStage } from '../../components/shared/VideoStage';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { mediaKey } from '../../stores/utils';
import type { RepeatMode } from '../../types';
import { pulse } from '../../utils/pulse';
import { WIDE_FROM } from '../layout';
import { isRtl } from '../lettering';
import { useHorizon, useView } from '../store';
import { useLayer } from './SceneContext';
import './song.css';

/** The title may shrink to this share of its size before it is cut with an ellipsis. */
const TITLE_MIN = 0.62;

const WIDE_QUERY = `(min-width: ${WIDE_FROM}px)`;

const subscribeWide = (onChange: () => void): (() => void) => {
  const query = window.matchMedia(WIDE_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};

/** Follows the same width as the stylesheet's `data-wide`. */
export function useWide(): boolean {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE_QUERY).matches,
    () => false,
  );
}

const REPEAT_LABEL: Record<RepeatMode, string> = {
  off: 'Repeat off',
  all: 'Repeat all',
  one: 'Repeat one',
};

export const repeatLabel = (mode: RepeatMode): string => REPEAT_LABEL[mode];

/** The mockup's three ridges: the route. */
export function RouteIcon() {
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 28 28"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.3"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m2 11 6-5 5 4 6-6 7 6M2 18l6-5 5 4 6-6 7 6M2 25l6-5 5 4 6-6 7 6" />
    </svg>
  );
}

export interface SongDeckProps {
  /** Wide windows add shuffle, repeat and the volume. */
  wide: boolean;
  liked: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  playing: boolean;
  loading: boolean;
  volume: number;
  onLike: () => void;
  onShuffle: () => void;
  onPrev: () => void;
  onToggle: () => void;
  onNext: () => void;
  onRepeat: () => void;
  onRoute: () => void;
  onMute: () => void;
  onVolume: (volume: number) => void;
}

/** The buttons under the song's title. */
export function SongDeck(p: SongDeckProps) {
  const playIcon = p.loading ? (
    <Loader2 size={34} className="animate-spin" aria-hidden="true" />
  ) : p.playing ? (
    <Pause size={34} fill="currentColor" aria-hidden="true" />
  ) : (
    <Play size={34} fill="currentColor" aria-hidden="true" />
  );

  return (
    <div className="hz-deck">
      <button type="button" aria-label={p.liked ? 'Unlike' : 'Like'} aria-pressed={p.liked} onClick={p.onLike}>
        <Heart size={28} strokeWidth={2.1} fill={p.liked ? 'currentColor' : 'none'} aria-hidden="true" />
      </button>
      {p.wide && (
        <button type="button" className="hz-mode" aria-label="Shuffle" aria-pressed={p.shuffle} onClick={p.onShuffle}>
          <Shuffle size={26} aria-hidden="true" />
        </button>
      )}
      <button type="button" aria-label="Previous song" onClick={p.onPrev}>
        <SkipBack size={30} fill="currentColor" aria-hidden="true" />
      </button>
      <button type="button" className="hz-big" aria-label={p.playing ? 'Pause' : 'Play'} onClick={p.onToggle}>
        {playIcon}
      </button>
      <button type="button" aria-label="Next song" onClick={p.onNext}>
        <SkipForward size={30} fill="currentColor" aria-hidden="true" />
      </button>
      {p.wide && (
        <button
          type="button"
          className="hz-mode"
          aria-label={repeatLabel(p.repeat)}
          aria-pressed={p.repeat !== 'off'}
          onClick={p.onRepeat}
        >
          <Repeat size={26} aria-hidden="true" />
          {p.repeat === 'one' && (
            <span className="hz-one" aria-hidden="true">
              1
            </span>
          )}
        </button>
      )}
      <button type="button" aria-label="Show the route" onClick={p.onRoute}>
        <RouteIcon />
      </button>
      {p.wide && (
        <>
          <button type="button" aria-label={p.volume === 0 ? 'Unmute' : 'Mute'} onClick={p.onMute}>
            {p.volume === 0 ? <VolumeX size={24} aria-hidden="true" /> : <Volume2 size={24} aria-hidden="true" />}
          </button>
          <input
            type="range"
            aria-label="Volume"
            min={0}
            max={1}
            step={0.01}
            value={p.volume}
            onChange={(e) => p.onVolume(Number(e.target.value))}
            className="cueform-range hz-volume"
            style={{
              background: `linear-gradient(to right, var(--ink) ${p.volume * 100}%, color-mix(in srgb, var(--ink) 16%, transparent) ${p.volume * 100}%)`,
            }}
          />
        </>
      )}
    </div>
  );
}

/** The video stage standing in the sky on two legs, on the land. Shown only while the song is the view. */
export function SongVideo() {
  return (
    <div className="hz-song-video">
      <div className="hz-song-screen">
        <div className="hz-song-picture">
          <VideoStage className="h-full w-full" />
        </div>
      </div>
    </div>
  );
}

/** The song's title, time and buttons on the nearest ridge. */
export function SongPanel() {
  const { view } = useView();
  const track = usePlayerStore((s) => s.playback.currentTrack);
  const status = usePlayerStore((s) => s.playback.status);
  const error = usePlayerStore((s) => s.playback.error);
  const shuffle = usePlayerStore((s) => s.playback.shuffle);
  const repeat = usePlayerStore((s) => s.playback.repeatMode);
  const volume = usePlayerStore((s) => s.playback.volume);
  const mediaMode = usePlayerStore((s) => s.mediaMode);
  const togglePlayPause = usePlayerStore((s) => s.togglePlayPause);
  const next = usePlayerStore((s) => s.next);
  const prev = usePlayerStore((s) => s.prev);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const cycleRepeatMode = usePlayerStore((s) => s.cycleRepeatMode);
  const changeVolume = usePlayerStore((s) => s.changeVolume);
  const liked = useLibraryStore((s) =>
    track ? Boolean(s.likedIds[mediaKey(track.pluginId, track.id)]) : false,
  );
  const toggleLike = useLibraryStore((s) => s.toggleLike);
  const go = useHorizon((s) => s.go);
  const wide = useWide();
  const songRef = useLayer('song');
  const clockRef = useLayer('clock');

  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleTextRef = useRef<HTMLSpanElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const title = track?.title ?? '';

  // Shrinks the title to the room beside the deck (on wide windows), down to TITLE_MIN; the rest is an ellipsis.
  useLayoutEffect(() => {
    const fit = () => {
      const h1 = titleRef.current;
      const text = titleTextRef.current;
      const box = textRef.current;
      if (!h1 || !text || !box) return;
      h1.style.fontSize = '';
      const base = parseFloat(getComputedStyle(h1).fontSize);
      const natural = text.getBoundingClientRect().width;
      const room = box.clientWidth;
      if (room > 0 && natural > room) {
        h1.style.fontSize = `${base * Math.max(TITLE_MIN, room / natural)}px`;
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    if (textRef.current) observer.observe(textRef.current);
    void document.fonts.ready.then(fit);
    return () => observer.disconnect();
  }, [title]);

  if (!track) return null;

  const artists = track.artists.join(', ');
  const by = [artists, track.album].filter(Boolean).join(', ');
  const failed = status === 'error' ? error || 'Playback failed' : null;

  const onLike = () => {
    pulse('tap');
    void toggleLike(track);
  };
  const onPrev = () => {
    pulse('skip');
    void prev();
  };
  const onNext = () => {
    pulse('skip');
    void next();
  };
  const onToggle = () => {
    pulse('play');
    void togglePlayPause();
  };
  const onShuffle = () => {
    pulse('tap');
    void toggleShuffle();
  };
  const onRepeat = () => {
    pulse('tap');
    void cycleRepeatMode();
  };

  return (
    <>
      <section ref={songRef} className="hz-song" aria-label="Song">
        <div className="hz-song-row">
          <div ref={textRef} className="hz-song-text">
            <h1 ref={titleRef} dir="auto" className={isRtl(title) ? 'hz-song-title hz-rtl' : 'hz-song-title'}>
              <span ref={titleTextRef}>{title}</span>
            </h1>
            <div className="hz-song-by-row">
              {failed ? (
                <p role="status" dir="auto" title={failed} className="hz-song-by hz-song-error">
                  {failed}
                </p>
              ) : (
                <p dir="auto" className="hz-song-by">
                  {by}
                </p>
              )}
              <span ref={clockRef} className="hz-song-clock" />
            </div>
          </div>
          <SongDeck
            wide={wide}
            liked={liked}
            shuffle={shuffle}
            repeat={repeat}
            playing={status === 'playing'}
            loading={status === 'loading'}
            volume={volume}
            onLike={onLike}
            onShuffle={onShuffle}
            onPrev={onPrev}
            onToggle={onToggle}
            onNext={onNext}
            onRepeat={onRepeat}
            onRoute={() => go('route')}
            onMute={() => void changeVolume(volume === 0 ? 0.8 : 0)}
            onVolume={(value) => void changeVolume(value)}
          />
        </div>
      </section>
      {view === 'song' && mediaMode === 'video' && <SongVideo />}
    </>
  );
}
