import './horizon.css';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { loadWords } from '../components/tape/tapeData';
import { ToastHost } from '../components/shared/ToastHost';
import { syncSystemBars } from '../services/systemBars';
import { behindSplash } from '../splash/splash';
import { restoreRemovedLocal } from '../stores/localQueueActions';
import { useNavigationStore } from '../stores/useNavigationStore';
import { usePlayerStore } from '../stores/usePlayerStore';
import { useSettingsStore } from '../stores/useSettingsStore';
import { useToastStore } from '../stores/useToastStore';
import { parseColor } from './color';
import { playEntry } from './data/actions';
import { useRoute } from './data/route';
import { listenAlong } from './data/score';
import { usePlace } from './data/usePlace';
import { attachKeys, attachPointer } from './input';
import { trackKey } from './lands';
import { computeLayout } from './layout';
import { Scene } from './scene';
import { useHorizon, useView, type PageName, type PlaceRef } from './store';
import type { Layout, LandItem, Place, PlaceEntry, QueueEntry, Rgb, SceneEvents } from './types';
import { CloudMenu } from './ui/CloudMenu';
import { Note } from './ui/Note';
import { Notices } from './ui/Notices';
import { PagePanel } from './ui/PagePanel';
import { PlaceNames } from './ui/PlaceNames';
import { RoutePanel } from './ui/RoutePanel';
import { SceneContext } from './ui/SceneContext';
import { SearchBar, useOldSearches } from './ui/SearchBar';
import { SongPanel } from './ui/SongPanel';
import { Stand } from './ui/Stand';
import { TopBar } from './ui/TopBar';
import { Words } from './ui/Words';

/** How long a closed page stays, so that it can sink. */
const SINK_MS = 500;
/** How long a pressed song may take to come on before the song opens anyway. */
const COME_ON_MS = 1200;

/** The place that an album, artist or playlist opens; null for a song. */
function placeOf(item: LandItem): PlaceRef | null {
  switch (item.type) {
    case 'track':
      return null;
    case 'album':
      return { kind: 'album', pluginId: item.album.pluginId, albumId: item.album.id, album: item.album };
    case 'artist':
      return { kind: 'artist', pluginId: item.artist.pluginId, artistId: item.artist.id, artist: item.artist };
    case 'playlist':
      return { kind: 'catalog', playlist: item.playlist };
    case 'userPlaylist':
      return { kind: 'playlist', id: item.playlist.id, title: item.playlist.title };
  }
}

/** Goes into the song once it is the one that is on, not into the one before it. Stays when it could not be played. */
function enterWhenOn(key: string, played: Promise<void>): void {
  const isOn = () => {
    const { currentTrack } = usePlayerStore.getState().playback;
    return !!currentTrack && trackKey(currentTrack) === key;
  };
  const enter = () => useHorizon.getState().go('song');
  if (isOn()) {
    enter();
    return;
  }
  const stop = () => {
    clearTimeout(timer);
    unsubscribe();
  };
  const arrive = () => {
    stop();
    enter();
  };
  const timer = setTimeout(arrive, COME_ON_MS);
  const unsubscribe = usePlayerStore.subscribe(() => {
    if (isOn()) arrive();
  });
  void played.finally(stop);
}

function press(entry: PlaceEntry, place: Place): void {
  const { go, openPlace } = useHorizon.getState();
  const { item } = entry;
  if (item.type !== 'track') {
    const ref = placeOf(item);
    if (ref) openPlace(ref);
    return;
  }
  const { playback, togglePlayPause } = usePlayerStore.getState();
  const key = trackKey(item.track);
  if (!playback.currentTrack || trackKey(playback.currentTrack) !== key) {
    enterWhenOn(key, playEntry(entry, place));
    return;
  }
  if (playback.status !== 'playing' && playback.status !== 'loading') void togglePlayPause();
  go('song');
}

async function takeOff({ index, track }: QueueEntry): Promise<void> {
  await usePlayerStore.getState().removeFromQueue(index);
  if (usePlayerStore.getState().error) return;
  useToastStore.getState().showToast(`Took ${track.title} off the route`, {
    actionLabel: 'Undo',
    onAction: () => void restoreRemovedLocal(track, index),
  });
}

/** Events for the scene. `now` is asked at the moment of the event, so the scene outlives every render. */
function sceneEvents(now: () => { place: Place; route: QueueEntry[] }): SceneEvents {
  const player = () => usePlayerStore.getState();
  return {
    front: (entry) => useHorizon.getState().setFront(entry),
    press: (entry) => press(entry, now().place),
    context: (entry, row) => {
      const ref = placeOf(entry.item);
      if (ref) useHorizon.getState().openPlace(ref);
      else if (entry.item.type === 'track') {
        const index = row === null ? undefined : now().route[row]?.index;
        useNavigationStore.getState().openContextMenu(entry.item.track, index);
      }
    },
    go: (view) => {
      if (view !== 'page') useHorizon.getState().go(view);
    },
    seek: (ms) => void player().seek(ms),
    toggle: () => void player().togglePlayPause(),
    next: () => void player().next(),
    prev: () => void player().prev(),
    playQueue: (row) => {
      const to = now().route[row];
      if (to) void player().playIndex(to.index);
    },
    removeQueue: (row) => {
      const gone = now().route[row];
      if (gone) void takeOff(gone);
    },
    moveQueue: (fromRow, toRow) => {
      const from = now().route[fromRow];
      const to = now().route[toRow];
      if (from && to && from !== to) void player().reorderQueue(from.index, to.index);
    },
    hint: (key, text) => useHorizon.getState().hint(key, text),
    bars: syncSystemBars,
  };
}

function useCalm(): boolean {
  const choice = useSettingsStore((s) => s.reduceMotion);
  const [system, setSystem] = useState(false);
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return;
    const update = () => setSystem(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return choice === 'on' || (choice === 'system' && system);
}

/** The paper colour of the theme. Follows the attribute itself, because the app sets it after this has rendered. */
function usePaper(): Rgb {
  const [paper, setPaper] = useState<{ canvas: string; rgb: Rgb }>({ canvas: '', rgb: [255, 255, 255] });
  useLayoutEffect(() => {
    const root = document.documentElement;
    const read = () => {
      const canvas = getComputedStyle(root).getPropertyValue('--canvas').trim();
      if (canvas) setPaper((p) => (p.canvas === canvas ? p : { canvas, rgb: parseColor(canvas) }));
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => watch.disconnect();
  }, []);
  return paper.rgb;
}

/** The page that is open, or for a moment the one that was. */
function useSinking(page: PageName | null): PageName | null {
  const [kept, setKept] = useState(page);
  if (page && page !== kept) setKept(page);
  useEffect(() => {
    if (page) return;
    const timer = setTimeout(() => setKept(null), SINK_MS);
    return () => clearTimeout(timer);
  }, [page]);
  return page ?? kept;
}

const px = (n: number): string => `${Math.round(n)}px`;

function measures(L: Layout): CSSProperties {
  return {
    '--pad': px(L.pad),
    '--inset-top': px(L.inset.top),
    '--inset-bottom': px(L.inset.bottom),
    '--page-top': px(L.pageTop),
    '--song-top': px(L.songTop),
    '--song-line': px(L.songLine),
    '--words-h': px(L.wordsH),
    '--word-size': px(L.wordSize),
    '--clouds-land': px(L.cloudsLand),
    '--clouds-song': px(L.cloudsSong),
  } as CSSProperties;
}

/** The whole app as one landscape: canvas, clouds, song, route and pages. */
export function Horizon({ onRemote, onDiagnostics }: { onRemote: () => void; onDiagnostics: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const probe = useRef<HTMLDivElement>(null);
  const [scene, setScene] = useState<Scene | null>(null);
  const [layout, setLayout] = useState<Layout | null>(null);

  const { view, page } = useView();
  const shownPage = useSinking(page);
  const place = usePlace();
  const queue = useRoute();
  const searching = useHorizon((s) => s.searching);
  const menu = useHorizon((s) => s.menu);
  const status = usePlayerStore((s) => s.playback.status);
  const track = usePlayerStore((s) => s.playback.currentTrack);
  const theme = useSettingsStore((s) => s.theme);
  const calm = useCalm();
  const paper = usePaper();
  useOldSearches();

  const latest = useRef({ place, route: queue });
  useLayoutEffect(() => {
    latest.current = { place, route: queue };
  }, [place, queue]);

  useLayoutEffect(() => {
    const box = root.current;
    const picture = canvas.current;
    const edge = probe.current;
    if (!box || !picture || !edge) return;

    const made = new Scene(picture, sceneEvents(() => latest.current));
    const measure = () => {
      const w = box.clientWidth;
      const h = box.clientHeight;
      if (!w || !h) return;
      const safe = getComputedStyle(edge);
      const inset = { top: parseFloat(safe.paddingTop) || 0, bottom: parseFloat(safe.paddingBottom) || 0 };
      made.resize(w, h, inset);
      setLayout(computeLayout(w, h, inset, window.devicePixelRatio || 1));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    const dropPointer = attachPointer(picture, made.hands);
    const dropKeys = attachKeys(made.hands, {
      search: () => useHorizon.getState().openSearch(),
      back: () => useHorizon.getState().back(),
      enter: () => {
        const { front } = useHorizon.getState();
        if (front && made.hands.view === 'land') press(front, latest.current.place);
      },
    });
    setScene(made);
    return () => {
      dropKeys();
      dropPointer();
      watch.disconnect();
      made.stop();
      setScene(null);
    };
  }, []);

  useLayoutEffect(() => {
    scene?.set({ view, place, queue, status, searching, menu, theme, paper, calm });
  }, [scene, view, place, queue, status, searching, menu, theme, paper, calm]);

  // After the effect above, so that the first frame already knows what to show.
  useLayoutEffect(() => {
    if (!scene) return;
    return behindSplash(() => scene.start(), () => !latest.current.place.loading);
  }, [scene]);

  useEffect(() => {
    if (track) loadWords(track);
  }, [track]);
  useEffect(() => listenAlong(), []);

  return (
    <SceneContext value={scene}>
      <div
        ref={root}
        className="hz-root"
        data-view={view}
        data-wide={layout?.wide || undefined}
        data-menu={menu || undefined}
        style={layout ? measures(layout) : undefined}
      >
        <canvas ref={canvas} className="hz-canvas" aria-hidden="true" />
        <div ref={probe} className="hz-probe" aria-hidden="true" />
        <Words />
        <SongPanel />
        <Stand />
        <TopBar />
        <PlaceNames />
        {searching && <SearchBar />}
        {menu && <CloudMenu onRemote={onRemote} />}
        <RoutePanel />
        {shownPage && <PagePanel page={shownPage} onRemote={onRemote} />}
        <Notices onDiagnostics={onDiagnostics} />
        <Note />
        <div className="hz-toasts">
          <ToastHost />
        </div>
      </div>
    </SceneContext>
  );
}
