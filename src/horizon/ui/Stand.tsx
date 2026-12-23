import { ArrowRight, Check, MoreHorizontal, Pause, Play, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { pulse } from '../../utils/pulse';
import { playEntry, toggleRoute } from '../data/actions';
import { useRoute } from '../data/route';
import { usePlace } from '../data/usePlace';
import { useHorizon } from '../store';
import type { PlaceRef } from '../store';
import type { LandItem, Place } from '../types';
import { useLayer } from './SceneContext';
import './land.css';

export interface StandState {
  kind: LandItem['type'];
  /** The playing song (or the one that is ready to play). */
  current: boolean;
  playing: boolean;
  queued: boolean;
}

/** The two words on the stand for the ridge in front. */
export function standLabels(state: StandState): { go: string; add: string } {
  if (state.kind !== 'track') return { go: 'Play', add: 'Open' };
  if (state.current) return { go: state.playing ? 'Pause' : 'Play', add: 'Open' };
  return { go: 'Play', add: state.queued ? 'On the route' : 'Add' };
}

/** What the stand says instead of buttons for a place with no ridges; null when there are some. */
export function emptyStand(place: Pick<Place, 'entries' | 'loading' | 'error' | 'empty'>, isLand: boolean): { text: string; search: boolean } | null {
  if (place.entries.length > 0) return null;
  if (place.loading) return { text: 'Looking', search: false };
  if (place.error) return { text: place.error, search: false };
  return { text: place.empty, search: isLand };
}

/** The place a ridge opens to, or null for a song. */
function placeRefOf(item: LandItem): PlaceRef | null {
  switch (item.type) {
    case 'album':
      return { kind: 'album', pluginId: item.album.pluginId, albumId: item.album.id, album: item.album };
    case 'artist':
      return { kind: 'artist', pluginId: item.artist.pluginId, artistId: item.artist.id, artist: item.artist };
    case 'playlist':
      return { kind: 'catalog', playlist: item.playlist };
    case 'userPlaylist':
      return { kind: 'playlist', id: item.playlist.id, title: item.playlist.title };
    case 'track':
      return null;
  }
}

/** The two buttons on the ridge in front: Play and Add, or Pause and Open. */
export function Stand() {
  const layer = useLayer('stand');
  const front = useHorizon((s) => s.front);
  const kind = useHorizon((s) => s.place.kind);
  const openPlace = useHorizon((s) => s.openPlace);
  const openSearch = useHorizon((s) => s.openSearch);
  const go = useHorizon((s) => s.go);
  const place = usePlace();
  const route = useRoute();
  const status = usePlayerStore((s) => s.playback.status);
  const togglePlayPause = usePlayerStore((s) => s.togglePlayPause);
  const openContextMenu = useNavigationStore((s) => s.openContextMenu);
  const [starting, setStarting] = useState(false);

  const title = front?.title ?? '';
  const by = front?.by ?? '';
  const [spoken, setSpoken] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSpoken(title ? `${title}, ${by}` : ''), 400);
    return () => clearTimeout(timer);
  }, [title, by]);

  const empty = emptyStand(place, kind === 'all');
  const entry = front;
  const current = Boolean(entry && route[0]?.key === entry.key);
  const queued = Boolean(entry && route.some((q) => q.key === entry.key));
  const kindOf = entry?.item.type ?? 'track';
  const labels = standLabels({ kind: kindOf, current, playing: status === 'playing', queued });
  const track = entry?.item.type === 'track' ? entry.item.track : null;

  const onGo = () => {
    if (!entry) return;
    pulse('play');
    if (current && track) {
      void togglePlayPause();
      return;
    }
    setStarting(true);
    void playEntry(entry, place).finally(() => setStarting(false));
  };

  const onAdd = () => {
    if (!entry) return;
    if (track) {
      if (current) {
        go('song');
        return;
      }
      pulse('tap');
      void toggleRoute(entry);
      return;
    }
    const ref = placeRefOf(entry.item);
    if (ref) openPlace(ref);
  };

  const goIcon = labels.go === 'Pause' ? <Pause size={20} strokeWidth={2.6} fill="currentColor" aria-hidden="true" /> : <Play size={20} strokeWidth={2.6} aria-hidden="true" />;
  const addIcon =
    labels.add === 'On the route' ? (
      <Check size={20} strokeWidth={2.6} aria-hidden="true" />
    ) : labels.add === 'Add' ? (
      <Plus size={20} strokeWidth={2.6} aria-hidden="true" />
    ) : (
      <ArrowRight size={20} strokeWidth={2.6} aria-hidden="true" />
    );

  return (
    <div ref={layer} className="hz-stand">
      {empty ? (
        <>
          <span className="hz-stand-text">{empty.text}</span>
          {empty.search && (
            <button type="button" className="hz-go" onClick={() => openSearch()}>
              <span>Search</span>
            </button>
          )}
        </>
      ) : (
        entry && (
          <>
            <button type="button" className="hz-go" onClick={onGo}>
              {starting || (current && status === 'loading') ? (
                <span className="hz-spin" aria-hidden="true" />
              ) : (
                goIcon
              )}
              <span>{labels.go}</span>
            </button>
            <button type="button" className="hz-add" onClick={onAdd}>
              {addIcon}
              <span>{labels.add}</span>
            </button>
            {track && (
              <button
                type="button"
                className="hz-more"
                aria-label={`More for ${track.title}`}
                onClick={() => openContextMenu(track)}
              >
                <MoreHorizontal size={20} strokeWidth={2.6} aria-hidden="true" />
              </button>
            )}
          </>
        )
      )}
      <span className="hz-sr-only" aria-live="polite">
        {spoken}
      </span>
    </div>
  );
}
