import { ChevronDown, Pause, Play, SkipForward } from 'lucide-react';
import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { LyricsView } from '../../components/pages/LyricsView';
import { PluginsPage } from '../../components/pages/PluginsPage';
import { SoundView } from '../../components/pages/SoundView';
import { AlbumDetailView } from '../../components/shared/AlbumDetailView';
import { ArtistDetailView } from '../../components/shared/ArtistDetailView';
import { LibraryView } from '../../components/shared/LibraryView';
import { QueueView } from '../../components/shared/QueueView';
import { SearchView } from '../../components/shared/SearchView';
import { SettingsView } from '../../components/shared/SettingsView';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { pulse } from '../../utils/pulse';
import { usePlaceHeading } from '../data/usePlace';
import { placeId, useBackLabel, useHorizon, useView, type PageName, type PlaceRef } from '../store';
import { useLayer } from './SceneContext';

const TITLES: Record<PageName, string> = {
  library: 'Library',
  sound: 'Sound',
  plugins: 'Plugins',
  settings: 'Settings',
  words: 'Words',
  routeList: 'The route',
  searchList: 'Search',
  albumList: 'Album',
  artistList: 'Artist',
};

/** `heading` is what the catalog calls it, for albums and artists opened by number only. */
function titleOf(page: PageName, place: PlaceRef, heading: string): string {
  if (page === 'albumList' && place.kind === 'album') return (place.album?.title ?? heading) || TITLES.albumList;
  if (page === 'artistList' && place.kind === 'artist') return (place.artist?.name ?? heading) || TITLES.artistList;
  return TITLES[page];
}

const goBack = () => {
  useHorizon.getState().back();
};

function PageBody({ page, place }: { page: PageName; place: PlaceRef }) {
  switch (page) {
    case 'library':
      return <LibraryView />;
    case 'sound':
      return <SoundView />;
    case 'plugins':
      return <PluginsPage />;
    case 'settings':
      return <SettingsView />;
    case 'words':
      return <LyricsView />;
    case 'routeList':
      return <QueueView />;
    case 'searchList':
      return <SearchView />;
    case 'albumList':
      return place.kind === 'album' ? (
        <AlbumDetailView pluginId={place.pluginId} albumId={place.albumId} initialAlbum={place.album} onBack={goBack} />
      ) : null;
    case 'artistList':
      return place.kind === 'artist' ? (
        <ArtistDetailView pluginId={place.pluginId} artistId={place.artistId} initialArtist={place.artist} onBack={goBack} />
      ) : null;
  }
}

function MiniControls() {
  const track = usePlayerStore((s) => s.playback.currentTrack);
  const going = usePlayerStore((s) => s.playback.status === 'playing' || s.playback.status === 'loading');
  const togglePlayPause = usePlayerStore((s) => s.togglePlayPause);
  const next = usePlayerStore((s) => s.next);
  if (!track) return null;
  return (
    <div className="hz-mini-player">
      <p className="hz-mini-song" dir="auto">
        <b>{track.title}</b> {track.artists.join(', ')}
      </p>
      <button
        type="button"
        aria-label={going ? 'Pause' : 'Play'}
        onClick={() => {
          pulse('play');
          void togglePlayPause();
        }}
      >
        {going ? <Pause size={24} fill="currentColor" strokeWidth={0} /> : <Play size={24} fill="currentColor" strokeWidth={0} />}
      </button>
      <button
        type="button"
        aria-label="Next song"
        onClick={() => {
          pulse('skip');
          void next();
        }}
      >
        <SkipForward size={24} fill="currentColor" strokeWidth={2} />
      </button>
    </div>
  );
}

/** A page of paper risen over the land: its name, small playing controls, and the page itself. */
export function PagePanel({ page }: { page: PageName; onRemote: () => void }) {
  const paper = useLayer('page');
  const mini = useLayer('mini');
  const open = useView().page !== null;
  const place = useHorizon((s) => s.place);
  const heading = usePlaceHeading();
  const backLabel = useBackLabel();
  // While the page sinks it keeps showing what it showed.
  const [held, setHeld] = useState(place);
  if (open && held !== place) setHeld(place);

  // The page starts to rise empty; building a long list would hold up its first frames.
  const filled = useDeferredValue(true, false);
  const main = useRef<HTMLElement>(null);
  const key = page === 'albumList' || page === 'artistList' ? `${page}:${placeId(held)}` : page;

  useEffect(() => {
    let frame = 0;
    let tries = 0;
    // The scene shows the page a few frames after it is here, and what is hidden cannot have the focus.
    const take = () => {
      const el = main.current;
      if (!el || el.contains(document.activeElement)) return;
      el.focus({ preventScroll: true });
      tries += 1;
      if (document.activeElement !== el && tries < 30) frame = requestAnimationFrame(take);
    };
    frame = requestAnimationFrame(take);
    return () => cancelAnimationFrame(frame);
  }, [key]);

  return (
    <>
      <header ref={mini} className="hz-mini" inert={!open}>
        <button type="button" className="hz-mini-back" aria-label={backLabel} onClick={goBack}>
          <ChevronDown size={24} strokeWidth={2.4} aria-hidden="true" />
        </button>
        <h1 dir="auto">{titleOf(page, held, heading.title)}</h1>
        <MiniControls />
      </header>
      <div ref={paper} className="hz-paper" inert={!open}>
        <main key={key} ref={main} className="hz-page" tabIndex={-1}>
          {filled && <PageBody page={page} place={held} />}
        </main>
      </div>
    </>
  );
}
