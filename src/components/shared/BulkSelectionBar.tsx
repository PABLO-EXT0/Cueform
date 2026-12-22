import { Check, CheckSquare, ListPlus, Plus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useSelectionStore } from '../../stores/useSelectionStore';
import { useToastStore } from '../../stores/useToastStore';
import { mediaKey } from '../../stores/utils';
import type { Track } from '../../types';
import './library/toolbar.css';

interface SelectTracksButtonProps {
  tracks: Track[];
  className?: string;
}

/** Header button toggling multi-select mode (`Select`, or `Select all` + `Cancel` when active). */
export function SelectTracksButton({
  tracks,
  className = '',
}: SelectTracksButtonProps) {
  const selectionMode = useSelectionStore((s) => s.selectionMode);
  const selectedByKey = useSelectionStore((s) => s.selectedByKey);
  const enterSelectionMode = useSelectionStore((s) => s.enterSelectionMode);
  const exitSelectionMode = useSelectionStore((s) => s.exitSelectionMode);
  const selectAll = useSelectionStore((s) => s.selectAll);

  if (tracks.length === 0 && !selectionMode) {
    return null;
  }

  const allSelected =
    tracks.length > 0 &&
    tracks.every((t) => Boolean(selectedByKey[mediaKey(t.pluginId, t.id)]));

  if (!selectionMode) {
    return (
      <button type="button" onClick={() => enterSelectionMode()} className={`v-btn lib-btn ${className}`}>
        <Check strokeWidth={2} />
        <span>Select</span>
      </button>
    );
  }

  return (
    <div className={`inline-flex items-center gap-2 ${className}`}>
      {tracks.length > 0 && !allSelected && (
        <button type="button" onClick={() => selectAll(tracks)} className="v-btn lib-btn">
          <CheckSquare strokeWidth={1.8} />
          <span>Select all</span>
        </button>
      )}
      <button type="button" onClick={() => exitSelectionMode()} className="v-btn lib-btn">
        <X strokeWidth={1.8} />
        <span>Cancel</span>
      </button>
    </div>
  );
}

/** Floating action bar & playlist picker modal for adding multiple selected songs at once. */
export function BulkSelectionBar() {
  const selectionMode = useSelectionStore((s) => s.selectionMode);
  const selectedByKey = useSelectionStore((s) => s.selectedByKey);
  const exitSelectionMode = useSelectionStore((s) => s.exitSelectionMode);
  const clearSelection = useSelectionStore((s) => s.clearSelection);

  const userPlaylists = useLibraryStore((s) => s.userPlaylists);
  const createPlaylist = useLibraryStore((s) => s.createPlaylist);
  const addTrackToPlaylist = useLibraryStore((s) => s.addTrackToPlaylist);
  const showToast = useToastStore((s) => s.showToast);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [newPlaylistTitle, setNewPlaylistTitle] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [donePlaylistId, setDonePlaylistId] = useState<string | null>(null);

  const selectedTracks = Object.values(selectedByKey);
  const count = selectedTracks.length;

  useEffect(() => {
    if (!selectionMode) {
      setPickerOpen(false);
      setNewPlaylistTitle('');
      setDonePlaylistId(null);
      setSubmitting(false);
    }
  }, [selectionMode]);

  useEffect(() => {
    if (!selectionMode) {
      return;
    }

    const handleBack = (event: Event) => {
      if (event.defaultPrevented) {
        return;
      }
      event.preventDefault();
      if (pickerOpen) {
        setPickerOpen(false);
      } else {
        exitSelectionMode();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (pickerOpen) {
          setPickerOpen(false);
        } else {
          exitSelectionMode();
        }
      }
    };

    window.addEventListener('cueform:back', handleBack);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('cueform:back', handleBack);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [selectionMode, pickerOpen, exitSelectionMode]);

  if (!selectionMode) {
    return null;
  }

  const handleAddAllToPlaylist = async (playlistId: string, playlistTitle: string) => {
    if (count === 0 || submitting) {
      return;
    }
    setSubmitting(true);
    try {
      for (const track of selectedTracks) {
        await addTrackToPlaylist(playlistId, track);
      }
      setDonePlaylistId(playlistId);
      showToast(
        `Added ${count} ${count === 1 ? 'song' : 'songs'} to ${playlistTitle}`,
      );
      setTimeout(() => {
        exitSelectionMode();
      }, 250);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateAndAddAll = async (event: React.FormEvent) => {
    event.preventDefault();
    const title = newPlaylistTitle.trim();
    if (!title || count === 0 || submitting) {
      return;
    }
    setSubmitting(true);
    try {
      const created = await createPlaylist(title);
      if (created) {
        for (const track of selectedTracks) {
          await addTrackToPlaylist(created.id, track);
        }
        showToast(
          `Created "${created.title}" with ${count} ${count === 1 ? 'song' : 'songs'}`,
        );
        setNewPlaylistTitle('');
        exitSelectionMode();
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div
        role="region"
        aria-label="Bulk track selection"
        className="fixed bottom-[calc(11rem+env(safe-area-inset-bottom,0px))] left-1/2 z-40 flex w-[calc(100%-24px)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-[6px] border border-line bg-canvas px-4 py-2 shadow-[var(--shadow-pop)] md:bottom-[calc(var(--playerbar-h,96px)+12px)]"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-sm font-semibold tabular-nums text-ink">
            {count} selected
          </span>
          {count > 0 && (
            <button
              type="button"
              onClick={clearSelection}
              className="min-h-11 px-2 text-sm font-medium text-ink-2 hover:text-ink md:min-h-9"
            >
              Clear
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={count === 0 || submitting}
            onClick={() => setPickerOpen(true)}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-[6px] bg-acc px-3 text-sm font-semibold text-on-acc hover:brightness-110 disabled:opacity-40 md:min-h-9"
          >
            <ListPlus className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Add to playlist</span>
          </button>

          <button
            type="button"
            onClick={exitSelectionMode}
            className="inline-flex min-h-11 items-center rounded-[6px] bg-soft px-3 text-sm font-semibold text-ink hover:bg-soft-2 md:min-h-9"
          >
            Cancel
          </button>
        </div>
      </div>

      {pickerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-canvas/75 md:items-center md:p-4"
          onClick={() => setPickerOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Add selected songs to playlist"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-[var(--r-sheet)] border border-line bg-canvas p-4 md:rounded-[var(--r-card)]"
          >
            <div className="mb-3 flex items-center justify-between border-b border-ink/[0.08] pb-3">
              <div>
                <h2 className="text-xl text-ink">
                  Add {count} {count === 1 ? 'song' : 'songs'} to playlist
                </h2>
                <p className="text-xs text-ink-2">
                  Pick a playlist or create a new one
                </p>
              </div>
              <button
                type="button"
                aria-label="Close playlist picker"
                onClick={() => setPickerOpen(false)}
                className="flex h-11 w-11 items-center justify-center rounded-md text-ink-2 hover:bg-soft hover:text-ink md:h-9 md:w-9"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>

            <div className="max-h-60 space-y-1 overflow-y-auto">
              {userPlaylists.length === 0 ? (
                <p className="py-3 text-center text-xs text-ink-3">
                  No local playlists yet. Create one below.
                </p>
              ) : (
                userPlaylists.map((playlist) => (
                  <button
                    key={playlist.id}
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      void handleAddAllToPlaylist(playlist.id, playlist.title)
                    }
                    className="flex w-full items-center justify-between min-h-11 rounded-md px-3 py-2.5 text-left text-sm text-ink hover:bg-soft disabled:opacity-50"
                  >
                    <span className="truncate">{playlist.title}</span>
                    {donePlaylistId === playlist.id ? (
                      <Check className="h-4 w-4 shrink-0 text-ok" strokeWidth={1.5} />
                    ) : (
                      <span className="shrink-0 text-xs tabular-nums text-ink-3">
                        {playlist.trackCount}
                      </span>
                    )}
                  </button>
                ))
              )}
            </div>

            <form
              onSubmit={(e) => void handleCreateAndAddAll(e)}
              className="mt-3 flex gap-2 border-t border-ink/[0.08] pt-3"
            >
              <input
                type="text"
                value={newPlaylistTitle}
                onChange={(e) => setNewPlaylistTitle(e.target.value)}
                placeholder="New playlist name"
                className="v-input min-h-11 min-w-0 flex-1 px-3 text-sm placeholder:text-ink-3"
              />
              <button
                type="submit"
                disabled={!newPlaylistTitle.trim() || submitting}
                className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-[6px] bg-acc px-3 text-sm font-semibold text-on-acc hover:brightness-110 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Create</span>
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
