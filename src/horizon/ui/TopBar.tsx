import './top.css';
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Menu, MoreHorizontal, Search } from 'lucide-react';
import { musicUntil } from '../data/route';
import { useHorizon, useView } from '../store';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { pulse } from '../../utils/pulse';
import { useLayer } from './SceneContext';
import { SongSheet } from './SongSheet';

/** The words of the button on the left. `until` is null when the music repeats for ever. */
export function UntilLabel({ until, repeating, empty }: { until: string | null; repeating: boolean; empty: boolean }) {
  if (empty) return <>Cueform</>;
  if (repeating || until === null) return <>Music keeps going</>;
  return (
    <>
      Music until <b>{until}</b>
    </>
  );
}

/** First line in the clouds: "Music until 2:54 PM" (or the way back), search and the menu; in the song, its options. */
export function TopBar() {
  const ref = useLayer('top');
  const { view } = useView();
  const searching = useHorizon((s) => s.searching);
  const menu = useHorizon((s) => s.menu);
  const go = useHorizon((s) => s.go);
  const setMenu = useHorizon((s) => s.setMenu);
  const openSearch = useHorizon((s) => s.openSearch);
  const queue = usePlayerStore((s) => s.playback.queue);
  const index = usePlayerStore((s) => s.playback.queueIndex);
  const status = usePlayerStore((s) => s.playback.status);
  const playing = usePlayerStore((s) => Boolean(s.playback.currentTrack));
  const repeat = usePlayerStore((s) => s.playback.repeatMode);
  const sleep = usePlayerStore((s) => s.sleepTimer.mode);
  const [tick, setTick] = useState(0);
  const [sheet, setSheet] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setTick((n) => n + 1), 5000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (view !== 'song') setSheet(false);
  }, [view]);

  const until = useMemo(() => musicUntil(), [queue, index, status, playing, repeat, sleep, tick]);

  if (searching || view === 'page') return null;

  // A song can be on without a queue.
  const empty = queue.length === 0 && !playing;
  const repeating = !empty && until === null;
  const back = view !== 'land';

  return (
    <>
      <header ref={ref} className="hz-top" data-view={view}>
        {empty ? (
          <span className="hz-until">
            <UntilLabel until={until} repeating={repeating} empty />
          </span>
        ) : (
          <button
            type="button"
            className="hz-until"
            aria-label={back ? 'Back to the land' : 'Show what plays next'}
            onClick={() => (back ? go('land') : go('route'))}
          >
            <span className="hz-way" aria-hidden="true">
              <ChevronDown size={24} strokeWidth={2.4} />
            </span>
            <UntilLabel until={until} repeating={repeating} empty={false} />
          </button>
        )}
        <div className="hz-top-tools">
          {view === 'land' && (
            <button type="button" className="hz-tool" aria-label="Search" onClick={() => openSearch()}>
              <Search size={24} strokeWidth={2.4} aria-hidden="true" />
            </button>
          )}
          {view === 'song' && (
            <button
              type="button"
              className="hz-tool"
              aria-label="Options for this song"
              onClick={() => {
                pulse('sheet');
                setSheet(true);
              }}
            >
              <MoreHorizontal size={24} strokeWidth={2.4} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className={back ? 'hz-tool hz-only-wide' : 'hz-tool'}
            aria-label="Menu"
            aria-expanded={menu}
            onClick={() => setMenu(true)}
          >
            <Menu size={24} strokeWidth={2.4} aria-hidden="true" />
          </button>
        </div>
      </header>
      {sheet && view === 'song' && <SongSheet onClose={() => setSheet(false)} />}
    </>
  );
}
