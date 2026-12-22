import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { mediaKey } from '../../stores/utils';
import { useCoverColors } from './coverColors';
import { useFitText } from './useFitText';
import { playIndex, useSongTape, type ComingSong } from './useSongTape';
import { WaveSeek } from './WaveSeek';
import './bigwords.css';

const SHELF_COUNT = 4;
/** Below this the previous and next lines go, and the shelf gets shorter. */
const SHORT_STAGE_PX = 430;

function useStageHeight(ref: RefObject<HTMLElement | null>): number {
  const [height, setHeight] = useState(584);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setHeight(el.clientHeight);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return height;
}

/** One coming song as an equal colour block, in its own cover colours. */
function ShelfBlock({ song, showLabel }: { song: ComingSong; showLabel: boolean }) {
  const colors = useCoverColors(song.track.artworkUrl, mediaKey(song.track.pluginId, song.track.id));
  return (
    <button
      type="button"
      aria-label={`Play ${song.track.title}`}
      onClick={() => playIndex(song.index)}
      className="bw-block"
      style={{ background: colors.ground, color: colors.ink }}
    >
      {showLabel && <span className="bw-lead">{song.label}</span>}
      <span className="bw-block-title">{song.track.title}</span>
    </button>
  );
}

/**
 * Phone "Words" view: the current lyric line huge, sung words filling in, and the next
 * songs as a shelf to tap. Without synced words the song title is the poster.
 */
export function BigWords() {
  const song = useSongTape();
  const stageRef = useRef<HTMLDivElement>(null);
  const bigRef = useRef<HTMLDivElement>(null);
  const stageHeight = useStageHeight(stageRef);
  const { track, colors, hasWords, curLine, nextLine, next2Line, prevLine, lineProgress, endText } = song;

  const short = stageHeight < SHORT_STAGE_PX;
  const shelfHeight = short ? 52 : 72;

  // Before the first line the upcoming line is shown in the big slot, so the line under it is the one after.
  const bigText = hasWords ? curLine || nextLine || endText : (track?.title ?? '');
  const underText = curLine ? nextLine : next2Line;
  useFitText(bigRef, bigText, hasWords ? 84 : 150, hasWords ? 30 : 34);

  const rootStyle = { background: colors.ground, color: colors.ink };

  if (!track) {
    return (
      <div ref={stageRef} className="bw-root" style={rootStyle}>
        <p className="bw-empty">The tape is empty. Play something to start it.</p>
      </div>
    );
  }

  const words = bigText.split(/\s+/).filter(Boolean);
  // Each word fills from .58 to 1 as the line is sung; before the line starts they all sit at .58.
  const sung = curLine ? lineProgress * words.length : 0;
  const titleLines = track.title.split(/\s+/).filter(Boolean);
  // A short title stacks one word per line; a long one flows, or it would be a thin column.
  const stacked = titleLines.length <= 3;
  const shelf = song.coming.slice(0, SHELF_COUNT);

  return (
    <div ref={stageRef} className="bw-root" style={rootStyle}>
      <div className="bw-column" style={{ bottom: shelfHeight }}>
        {hasWords && !short && <div className="bw-prev">{prevLine}</div>}
        <div ref={bigRef} className={`bw-big${hasWords ? '' : ' bw-poster'}`}>
          {/* The wrapper is what useFitText measures. */}
          <div className="bw-fit">
            {hasWords ? (
              <div className="bw-words">
                {words.map((w, k) => (
                  <span key={k} style={{ opacity: 0.58 + 0.42 * Math.max(0, Math.min(1, sung - k)) }}>
                    {w}
                  </span>
                ))}
              </div>
            ) : stacked ? (
              titleLines.map((w, k) => <div key={k}>{w}</div>)
            ) : (
              track.title
            )}
          </div>
        </div>
        {hasWords && !short && underText && <div className="bw-next">{underText}</div>}
      </div>

      <div className="bw-wave" style={{ bottom: shelfHeight }}>
        <WaveSeek axis="y" colors={colors} label="Seek in song" />
      </div>

      <div className="bw-shelf" style={{ height: shelfHeight, background: colors.deep }}>
        {shelf.map((c, k) => (
          <ShelfBlock key={c.index} song={c} showLabel={k === 0 && !short} />
        ))}
      </div>
    </div>
  );
}
