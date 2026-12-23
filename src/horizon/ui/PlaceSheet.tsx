import { ActionSheet, ActionSheetHeader, ActionSheetItem } from '../../components/shared/ActionSheet';
import { formatSpan } from '../../components/tape/tapeMath';
import { useDownloadStore } from '../../stores/useDownloadStore';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { addPlace, playPlace } from '../data/actions';
import { lookAgain, useOpened, usePlace } from '../data/usePlace';
import { useHorizon } from '../store';
import type { PageName, PlaceRef } from '../store';
import type { Track } from '../../types';
import './land.css';

export type SheetActionId = 'play' | 'shuffle' | 'addAll' | 'save' | 'import' | 'download' | 'again' | 'list';

export interface SheetAction {
  id: SheetActionId;
  label: string;
}

/** The page a place opens as a plain list, or null when it has none. */
function listPageOf(ref: PlaceRef): PageName | null {
  switch (ref.kind) {
    case 'album':
      return 'albumList';
    case 'artist':
      return 'artistList';
    case 'new':
    case 'catalog':
      return null;
    default:
      return 'library';
  }
}

/** The lines of the place sheet for a place: what applies to its kind and its songs. */
export function sheetActions(ref: PlaceRef, songs: boolean, saved: boolean): SheetAction[] {
  const actions: SheetAction[] = [];
  if (songs) {
    actions.push({ id: 'play', label: 'Play' }, { id: 'shuffle', label: 'Shuffle' }, { id: 'addAll', label: 'Add all to the route' });
  }
  if ((ref.kind === 'album' && ref.album) || (ref.kind === 'artist' && ref.artist)) {
    actions.push({ id: 'save', label: saved ? 'Saved' : 'Save' });
  }
  if (ref.kind === 'catalog') {
    actions.push({ id: 'import', label: 'Save to your library' });
  }
  if (songs && (ref.kind === 'catalog' || (ref.kind === 'album' && ref.album))) {
    actions.push({ id: 'download', label: 'Download all' });
  }
  if (ref.kind === 'new' || ref.kind === 'catalog' || ref.kind === 'album' || ref.kind === 'artist') {
    actions.push({ id: 'again', label: 'Look for changes' });
  }
  if (listPageOf(ref)) {
    actions.push({ id: 'list', label: 'See as a list' });
  }
  return actions;
}

/** What can be done with a whole place: play, shuffle, add all, save, download, see as a list. */
export function PlaceSheet({ onClose }: { onClose: () => void }) {
  const open = useHorizon((s) => s.place);
  const opened = useOpened();
  // An album or artist opened by its number is known by now.
  const ref: PlaceRef =
    open.kind === 'album' ? { ...open, album: opened.album } : open.kind === 'artist' ? { ...open, artist: opened.artist } : open;
  const say = useHorizon((s) => s.say);
  const openPage = useHorizon((s) => s.openPage);
  const place = usePlace();
  const saved = useLibraryStore((s) => {
    if (ref.kind === 'album') return s.isAlbumSaved(ref.pluginId, ref.albumId);
    if (ref.kind === 'artist') return s.isArtistSaved(ref.pluginId, ref.artistId);
    return false;
  });
  const downloadPlaylist = useDownloadStore((s) => s.downloadPlaylist);
  const downloadQuality = useSettingsStore((s) => s.downloadQuality);

  const tracks: Track[] = place.entries.flatMap((entry) => (entry.item.type === 'track' ? [entry.item.track] : []));
  const songs = tracks.length > 0;
  const total = tracks.every((track) => track.durationMs > 0) ? tracks.reduce((sum, track) => sum + track.durationMs, 0) : 0;
  const subtitle = songs ? `${tracks.length} ${tracks.length === 1 ? 'song' : 'songs'}${total > 0 ? `, ${formatSpan(total)}` : ''}` : undefined;

  const run = (id: SheetActionId) => {
    switch (id) {
      case 'play':
        void playPlace(place, false);
        onClose();
        return;
      case 'shuffle':
        void playPlace(place, true);
        onClose();
        return;
      case 'addAll':
        void addPlace(place);
        onClose();
        return;
      case 'save':
        if (ref.kind === 'album' && ref.album) void useLibraryStore.getState().toggleSaveAlbum(ref.album);
        if (ref.kind === 'artist' && ref.artist) void useLibraryStore.getState().toggleSaveArtist(ref.artist);
        return;
      case 'import':
        if (ref.kind === 'catalog') void useLibraryStore.getState().importPlaylist(ref.playlist).then((kept) => kept && say('Saved to your library'));
        onClose();
        return;
      case 'again':
        void lookAgain(ref, false);
        onClose();
        return;
      case 'download': {
        const playlist =
          ref.kind === 'catalog'
            ? ref.playlist
            : ref.kind === 'album' && ref.album
              ? {
                  id: ref.album.id,
                  pluginId: ref.album.pluginId,
                  title: ref.album.title,
                  artworkUrl: ref.album.artworkUrl,
                  owner: ref.album.artists.join(', '),
                  trackCount: tracks.length,
                }
              : null;
        if (playlist) {
          void downloadPlaylist(playlist, tracks, downloadQuality);
          say(`Downloading ${tracks.length} ${tracks.length === 1 ? 'song' : 'songs'}`);
        }
        onClose();
        return;
      }
      case 'list': {
        const page = listPageOf(ref);
        if (page) openPage(page);
        onClose();
        return;
      }
    }
  };

  return (
    <ActionSheet label={place.title} onClose={onClose}>
      <ActionSheetHeader title={place.title} subtitle={subtitle} />
      <div className="mt-2 flex flex-col">
        {sheetActions(ref, songs, saved).map((action) => (
          <ActionSheetItem key={action.id} label={action.label} onClick={() => run(action.id)} />
        ))}
      </div>
    </ActionSheet>
  );
}
