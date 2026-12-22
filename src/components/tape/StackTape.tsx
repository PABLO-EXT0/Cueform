import { Fragment, useRef } from 'react';
import { TrackArt } from '../shared/TrackArt';
import { mediaKey } from '../../stores/utils';
import { ComingSlab } from './ComingSlab';
import { useCoverColors } from './coverColors';
import { useFitText } from './useFitText';
import { playIndex, useSongTape, type SongTape } from './useSongTape';
import { useSlabDrag } from './useSlabDrag';
import { WaveSeek } from './WaveSeek';
import './stack.css';

type Before = NonNullable<SongTape['before']>;
type Colors = SongTape['colors'];

/** Phone tape as a stack: the song before, the open song with its words, then every coming song. */
export function StackTape() {
  const tape = useSongTape();
  const listRef = useRef<HTMLDivElement>(null);
  const drag = useSlabDrag(listRef, 'y', tape.coming);
  const { track, colors, hasWords, curLine, nextLine, next2Line, before, coming, endText } = tape;

  if (!track) {
    return (
      <div className="stack-root stack-empty" data-no-sheet-swipe="true">
        <p>The tape is empty. Play something to start it.</p>
      </div>
    );
  }

  const gapAtEnd = drag.gap !== null && !coming.some((s) => s.index === drag.gap);

  return (
    <div className={`stack-root${before ? ' has-prev' : ''}`} data-no-sheet-swipe="true">
      {before && <PreviousSlab before={before} />}
      <OpenSlab
        title={track.title}
        artist={track.artists.join(', ')}
        artworkUrl={track.artworkUrl}
        colors={colors}
        hasWords={hasWords}
        curLine={curLine}
        nextLine={nextLine}
        next2Line={next2Line}
      />
      <div ref={listRef} className="stack-list">
        {coming.map((song) => (
          <Fragment key={`${song.index}-${song.track.id}`}>
            {drag.gap === song.index && <div className="stack-gap" aria-hidden="true" />}
            <ComingSlab song={song} bind={drag.bind} held={drag.held === song.index} layout="row" />
          </Fragment>
        ))}
        {gapAtEnd && <div className="stack-gap" aria-hidden="true" />}
        {endText && <div className="stack-end">{endText}</div>}
      </div>
    </div>
  );
}

function PreviousSlab({ before }: { before: Before }) {
  const { track } = before;
  const colors = useCoverColors(track.artworkUrl, mediaKey(track.pluginId, track.id));
  return (
    <button
      type="button"
      className="stack-prev"
      aria-label={`Previous song, played: ${track.title}`}
      onClick={() => playIndex(before.index)}
      style={{ background: colors.ground, color: colors.ink }}
    >
      <span className="stack-prev-title">{track.title}</span>
      <span className="stack-prev-played">Played</span>
    </button>
  );
}

interface OpenSlabProps {
  title: string;
  artist: string;
  artworkUrl: string | undefined;
  colors: Colors;
  hasWords: boolean;
  curLine: string;
  nextLine: string;
  next2Line: string;
}

function OpenSlab(props: OpenSlabProps) {
  const { colors, hasWords } = props;
  // Mockup: words band 54px, no-words band 84px, both at the slab's bottom edge.
  const bandH = hasWords ? 54 : 84;
  return (
    <section className="stack-open" aria-label="Now playing" style={{ background: colors.ground, color: colors.ink }}>
      <div className="stack-body">{hasWords ? <WordsBody {...props} /> : <NoWordsBody {...props} />}</div>
      <div className="stack-band" style={{ height: bandH }}>
        <WaveSeek axis="x" colors={colors} label="Seek" />
      </div>
    </section>
  );
}

function WordsBody({ title, artist, artworkUrl, curLine, nextLine, next2Line }: OpenSlabProps) {
  // Before the first line, the upcoming line takes the big slot, dimmed.
  const big = curLine || nextLine;
  const mid = curLine ? nextLine : next2Line;
  const small = curLine ? next2Line : '';
  return (
    <>
      <div className="stack-head-w">
        <TrackArt src={artworkUrl} className="stack-cover-w" iconClassName="h-8 w-8" />
        <div className="stack-meta-w">
          <div className="stack-title-w">{title}</div>
          <div className="stack-artist">{artist}</div>
        </div>
      </div>
      <div className="stack-lyric-big" style={{ opacity: curLine ? 1 : 0.5 }}>
        {big}
      </div>
      <div className="stack-lyric-mid">{mid}</div>
      <div className="stack-lyric-small">{small}</div>
    </>
  );
}

function NoWordsBody({ title, artist, artworkUrl }: OpenSlabProps) {
  return (
    <div className="stack-head-n">
      <TrackArt src={artworkUrl} className="stack-cover-n" iconClassName="h-10 w-10" />
      <div className="stack-meta-n">
        <NoWordsTitle text={title} />
        <div className="stack-artist">{artist}</div>
      </div>
    </div>
  );
}

/** Its own component so the fit runs against the element that is actually mounted. */
function NoWordsTitle({ text }: { text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useFitText(ref, text, 56, 14);
  return (
    <div ref={ref} className="stack-title-n">
      {text}
    </div>
  );
}
