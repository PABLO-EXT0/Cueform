import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookmarkPlus,
  Check,
  Disc,
  Download,
  FileSpreadsheet,
  FolderPlus,
  GitMerge,
  Link2,
  ListChecks,
  ListMusic,
  Loader2,
  LogIn,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Shuffle,
  Trash2,
  Upload,
  User,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getAlbum,
  getPlaylistTracks,
  getUserPlaylists,
  getUserPlaylistTracks,
  isTauriRuntime,
} from '../../services/tauri';
import { useDownloadStore } from '../../stores/useDownloadStore';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { useToastStore } from '../../stores/useToastStore';
import { tapeSource } from '../tape/tapeDrag';
import { mediaKey, toErrorMessage } from '../../stores/utils';
import type {
  DownloadItem,
  LibrarySortOption,
  OfflinePlaylist,
  Playlist,
  Track,
  UserPlaylist,
} from '../../types';
import { triggerHaptic } from '../../utils/haptics';
import { isLosslessOrHighQuality } from './format';
import { SelectTracksButton } from './BulkSelectionBar';
import { ListeningStatsView } from './ListeningStatsView';
import { PullToRefresh } from './PullToRefresh';
import { TrackRow } from './TrackRow';
import { Art } from './Art';
import { SelectMenu } from './SelectMenu';
import { SkeletonRow } from './Skeleton';
import { PlaylistHeader } from './library/PlaylistHeader';
import './library/library.css';

type LibraryTab =
  | 'liked'
  | 'playlists'
  | 'downloads'
  | 'history'
  | 'saved'
  | 'stats';
type TrackQualityFilter = 'all' | 'downloaded' | 'lossless' | 'local';
type PlaylistSortMode = 'recent' | 'title' | 'tracks';
type DownloadSortMode = 'recent' | 'title' | 'size' | 'status';
type DownloadStatusFilter = 'all' | 'active' | 'paused' | 'completed' | 'failed';
type SavedSortMode = 'recent' | 'name';

const LIBRARY_TABS: { id: LibraryTab; label: string }[] = [
  { id: 'liked', label: 'Liked' },
  { id: 'playlists', label: 'Playlists' },
  { id: 'downloads', label: 'Downloads' },
  { id: 'history', label: 'History' },
  { id: 'saved', label: 'Saved' },
  { id: 'stats', label: 'Stats' },
];

const TRACK_FILTER_CHIPS: { id: TrackQualityFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'downloaded', label: 'Downloaded' },
  { id: 'lossless', label: 'Lossless / High' },
  { id: 'local', label: 'Local' },
];

const LIBRARY_SORT_OPTIONS: { value: LibrarySortOption; label: string }[] = [
  { value: 'recent', label: 'Recently added' },
  { value: 'title', label: 'Title A–Z' },
  { value: 'artist', label: 'Artist A–Z' },
  { value: 'duration', label: 'Duration' },
  { value: 'custom', label: 'Custom order' },
];

const PLAYLIST_SORT_OPTIONS: { value: PlaylistSortMode; label: string }[] = [
  { value: 'recent', label: 'Recent' },
  { value: 'title', label: 'Title A–Z' },
  { value: 'tracks', label: 'Most Tracks' },
];

const DOWNLOAD_SORT_OPTIONS: { value: DownloadSortMode; label: string }[] = [
  { value: 'recent', label: 'Recent' },
  { value: 'title', label: 'Title A–Z' },
  { value: 'size', label: 'Largest' },
  { value: 'status', label: 'Status' },
];

const SAVED_SORT_OPTIONS: { value: SavedSortMode; label: string }[] = [
  { value: 'recent', label: 'Recent' },
  { value: 'name', label: 'Name A–Z' },
];

const DOWNLOAD_FILTER_CHIPS: { id: DownloadStatusFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'paused', label: 'Paused' },
  { id: 'completed', label: 'Completed' },
  { id: 'failed', label: 'Failed' },
];

function shuffleCopy<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function filterAndSortIndexedTracks(
  tracks: Track[],
  query: string,
  sort: LibrarySortOption,
  isTrackHidden: (track: Track) => boolean,
  qualityFilter: TrackQualityFilter,
  downloadsByKey: Record<string, DownloadItem>,
): { track: Track; originalIndex: number }[] {
  const q = query.trim().toLowerCase();
  const indexed = tracks
    .map((track, originalIndex) => ({
      track,
      originalIndex,
    }))
    .filter(({ track }) => !isTrackHidden(track));

  const byQuality = indexed.filter(({ track }) => {
    if (qualityFilter === 'all') {
      return true;
    }
    if (qualityFilter === 'local') {
      return track.pluginId === 'local';
    }
    const dl = downloadsByKey[mediaKey(track.pluginId, track.id)];
    const completed = dl?.status === 'completed';
    if (qualityFilter === 'downloaded') {
      return completed;
    }
    return completed && isLosslessOrHighQuality(dl?.mimeType, dl?.bitrate);
  });

  const filtered = q
    ? byQuality.filter(
        ({ track }) =>
          track.title.toLowerCase().includes(q) ||
          track.artists.some((a) => a.toLowerCase().includes(q)) ||
          (track.album?.toLowerCase().includes(q) ?? false),
      )
    : byQuality;

  if (sort === 'recent' || sort === 'custom') {
    return filtered;
  }

  return [...filtered].sort((a, b) => {
    if (sort === 'title') {
      return a.track.title.localeCompare(b.track.title);
    }
    if (sort === 'artist') {
      return (a.track.artists[0] ?? '').localeCompare(b.track.artists[0] ?? '');
    }
    return b.track.durationMs - a.track.durationMs;
  });
}

function TrackFilterChips({
  value,
  onChange,
}: {
  value: TrackQualityFilter;
  onChange: (next: TrackQualityFilter) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1" role="group" aria-label="Track filters">
      {TRACK_FILTER_CHIPS.map((chip) => (
        <button key={chip.id} type="button" aria-pressed={value === chip.id} onClick={() => onChange(chip.id)} className="lib-chip">
          {chip.label}
        </button>
      ))}
    </div>
  );
}

function FilterSortBar<S extends string>({
  query,
  onQueryChange,
  placeholder,
  sort,
  onSortChange,
  sortOptions,
}: {
  query: string;
  onQueryChange: (next: string) => void;
  placeholder: string;
  sort: S;
  onSortChange: (next: S) => void;
  sortOptions: { value: S; label: string }[];
}) {
  return (
    <div className="lib-sort">
      <div className="lib-find">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-2" strokeWidth={1.8} />
        <input
          type="search"
          aria-label={placeholder}
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder={placeholder}
          className={`lib-field w-full !pl-9 [&::-webkit-search-cancel-button]:hidden ${query ? '!pr-10' : ''}`}
        />
        {query && (
          <button
            type="button"
            aria-label="Clear filter"
            onClick={() => onQueryChange('')}
            className="absolute right-0 top-0 flex h-full w-10 items-center justify-center rounded-[6px] text-ink-2 hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={1.8} />
          </button>
        )}
      </div>

      <SelectMenu ariaLabel="Sort items" value={sort} options={sortOptions} onChange={onSortChange} align="right" className="shrink-0" />
    </div>
  );
}

/** Formats a byte count into a human-readable storage size string. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)),
  );
  const value = bytes / 1024 ** idx;
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

/** Personal music library view covering Liked, Playlists, Downloads, History, and Saved items. */
export function LibraryView() {
  const queryClient = useQueryClient();

  const likedTracks = useLibraryStore((s) => s.likedTracks);
  const history = useLibraryStore((s) => s.history);
  const savedAlbums = useLibraryStore((s) => s.savedAlbums);
  const savedArtists = useLibraryStore((s) => s.savedArtists);
  const userPlaylists = useLibraryStore((s) => s.userPlaylists);
  const createPlaylist = useLibraryStore((s) => s.createPlaylist);
  const renamePlaylist = useLibraryStore((s) => s.renamePlaylist);
  const deletePlaylist = useLibraryStore((s) => s.deletePlaylist);
  const addTrackToPlaylist = useLibraryStore((s) => s.addTrackToPlaylist);
  const removeTrackFromPlaylist = useLibraryStore(
    (s) => s.removeTrackFromPlaylist,
  );
  const importPlaylist = useLibraryStore((s) => s.importPlaylist);
  const mergePlaylistIntoLocal = useLibraryStore(
    (s) => s.mergePlaylistIntoLocal,
  );
  const deduplicatePlaylist = useLibraryStore((s) => s.deduplicatePlaylist);
  const importLocalFolder = useLibraryStore((s) => s.importLocalFolder);
  const importPlaylistFromUrl = useLibraryStore((s) => s.importPlaylistFromUrl);
  const exportPlaylistCsv = useLibraryStore((s) => s.exportPlaylistCsv);
  const importPlaylistCsv = useLibraryStore((s) => s.importPlaylistCsv);
  const reorderPlaylistTracks = useLibraryStore((s) => s.reorderPlaylistTracks);
  const loadLibrary = useLibraryStore((s) => s.loadLibrary);

  const downloads = useDownloadStore((s) => s.downloads);
  const downloadsByKey = useDownloadStore((s) => s.downloadsByKey);
  const activeDownloadCount = useDownloadStore((s) => s.activeCount);
  const pausedDownloadCount = useDownloadStore((s) => s.pausedCount);
  const pendingDeleteKeys = useDownloadStore((s) => s.pendingDeleteKeys);
  const offlinePlaylists = useDownloadStore((s) => s.offlinePlaylists);
  const storageStats = useDownloadStore((s) => s.storageStats);
  const loadDownloads = useDownloadStore((s) => s.loadDownloads);
  const downloadTrack = useDownloadStore((s) => s.downloadTrack);
  const downloadPlaylist = useDownloadStore((s) => s.downloadPlaylist);
  const cancelDownload = useDownloadStore((s) => s.cancelDownload);
  const deleteDownloadWithUndo = useDownloadStore(
    (s) => s.deleteDownloadWithUndo,
  );
  const pauseAllDownloads = useDownloadStore((s) => s.pauseAll);
  const resumeAllDownloads = useDownloadStore((s) => s.resumeAll);
  const clearAllDownloads = useDownloadStore((s) => s.clearAll);

  const inTauri = isTauriRuntime();
  const hasYtmusicCookie = useSettingsStore((s) => s.hasYtmusicCookie);
  const settingsBusy = useSettingsStore((s) => s.busy);
  const offlineMode = useSettingsStore((s) => s.offlineMode);
  const setOfflineMode = useSettingsStore((s) => s.setOfflineMode);
  const signInYtmusic = useSettingsStore((s) => s.signInYtmusic);
  const librarySort = useSettingsStore((s) => s.librarySort);
  const setLibrarySort = useSettingsStore((s) => s.setLibrarySort);
  const isTrackHidden = useSettingsStore((s) => s.isTrackHidden);
  const showToast = useToastStore((s) => s.showToast);

  const play = usePlayerStore((s) => s.play);
  const enqueueMany = usePlayerStore((s) => s.enqueueMany);
  const playNextMany = usePlayerStore((s) => s.playNextMany);
  const openAlbum = useNavigationStore((s) => s.openAlbum);
  const openArtist = useNavigationStore((s) => s.openArtist);

  const [activeTab, setActiveTab] = useState<LibraryTab>('liked');
  const [newPlaylistTitle, setNewPlaylistTitle] = useState('');
  const [newPlaylistDesc, setNewPlaylistDesc] = useState('');
  const [ytPlaylistUrlInput, setYtPlaylistUrlInput] = useState('');
  const [importingUrl, setImportingUrl] = useState(false);
  const [csvImportOpen, setCsvImportOpen] = useState(false);
  const [csvTitleInput, setCsvTitleInput] = useState('');
  const [csvTextInput, setCsvTextInput] = useState('');
  const [importingCsv, setImportingCsv] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [reorderingTrack, setReorderingTrack] = useState(false);
  const csvFileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedUserPlaylist, setSelectedUserPlaylist] =
    useState<UserPlaylist | null>(null);
  const [selectedOfflinePlaylist, setSelectedOfflinePlaylist] =
    useState<OfflinePlaylist | null>(null);
  const [selectedRemotePlaylist, setSelectedRemotePlaylist] =
    useState<Playlist | null>(null);
  const [selectedRemoteIds, setSelectedRemoteIds] = useState<
    Record<string, boolean>
  >({});
  const [batchDownloading, setBatchDownloading] = useState(false);
  const [savingRemote, setSavingRemote] = useState(false);
  const [importingFolder, setImportingFolder] = useState(false);
  const [playlistNotice, setPlaylistNotice] = useState<string | null>(null);
  const [mergeSources, setMergeSources] = useState<
    { playlist: Playlist; tracks?: Track[] }[] | null
  >(null);
  const [mergeNewTitle, setMergeNewTitle] = useState('');
  const [mergeInFlight, setMergeInFlight] = useState(false);
  const [renamingPlaylistId, setRenamingPlaylistId] = useState<string | null>(
    null,
  );
  const [renameValue, setRenameValue] = useState('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const [likedFilter, setLikedFilter] = useState('');
  const [likedQualityFilter, setLikedQualityFilter] =
    useState<TrackQualityFilter>('all');
  const [playlistFilter, setPlaylistFilter] = useState('');
  const [playlistSort, setPlaylistSort] = useState<PlaylistSortMode>('recent');
  const [detailTrackFilter, setDetailTrackFilter] = useState('');
  const [detailQualityFilter, setDetailQualityFilter] =
    useState<TrackQualityFilter>('all');
  const [downloadFilter, setDownloadFilter] = useState('');
  const [downloadSort, setDownloadSort] = useState<DownloadSortMode>('recent');
  const [downloadStatusFilter, setDownloadStatusFilter] =
    useState<DownloadStatusFilter>('all');
  const [historyFilter, setHistoryFilter] = useState('');
  const [historyQualityFilter, setHistoryQualityFilter] =
    useState<TrackQualityFilter>('all');
  const [savedFilter, setSavedFilter] = useState('');
  const [savedSort, setSavedSort] = useState<SavedSortMode>('recent');

  useEffect(() => {
    if (
      !selectedUserPlaylist &&
      !selectedOfflinePlaylist &&
      !selectedRemotePlaylist &&
      !mergeSources
    ) {
      return;
    }
    const handleBack = (event: Event) => {
      if (event.defaultPrevented) {
        return;
      }
      event.preventDefault();
      if (mergeSources) {
        setMergeSources(null);
        return;
      }
      setSelectedUserPlaylist(null);
      setSelectedOfflinePlaylist(null);
      setSelectedRemotePlaylist(null);
    };
    window.addEventListener('cueform:back', handleBack);
    return () => window.removeEventListener('cueform:back', handleBack);
  }, [
    selectedUserPlaylist,
    selectedOfflinePlaylist,
    selectedRemotePlaylist,
    mergeSources,
  ]);

  const userPlaylistTracksQuery = useQuery({
    queryKey: ['userPlaylistTracks', selectedUserPlaylist?.id],
    queryFn: () => getUserPlaylistTracks(selectedUserPlaylist!.id),
    enabled: inTauri && Boolean(selectedUserPlaylist),
  });

  const remotePlaylistsQuery = useQuery({
    queryKey: ['ytmusicUserPlaylists', hasYtmusicCookie],
    queryFn: () => getUserPlaylists('ytmusic'),
    enabled: inTauri && hasYtmusicCookie,
  });

  const remotePlaylistTracksQuery = useQuery({
    queryKey: [
      'remotePlaylistTracks',
      selectedRemotePlaylist?.pluginId,
      selectedRemotePlaylist?.id,
    ],
    queryFn: () =>
      getPlaylistTracks(
        selectedRemotePlaylist!.pluginId,
        selectedRemotePlaylist!.id,
      ),
    enabled: inTauri && Boolean(selectedRemotePlaylist),
  });

  const handleCreatePlaylist = async (event: React.FormEvent) => {
    event.preventDefault();
    const title = newPlaylistTitle.trim();
    if (!title) {
      return;
    }
    const created = await createPlaylist(
      title,
      newPlaylistDesc.trim() || undefined,
    );
    if (created) {
      setNewPlaylistTitle('');
      setNewPlaylistDesc('');
    }
  };

  const handleRenameSubmit = async (playlistId: string) => {
    const trimmed = renameValue.trim();
    if (!trimmed) {
      return;
    }
    await renamePlaylist(playlistId, trimmed);
    if (selectedUserPlaylist?.id === playlistId) {
      setSelectedUserPlaylist({ ...selectedUserPlaylist, title: trimmed });
    }
    setRenamingPlaylistId(null);
    setRenameValue('');
  };

  const handleRemovePlaylistTrack = async (
    playlistId: string,
    position: number,
    track: Track,
  ) => {
    await removeTrackFromPlaylist(playlistId, position);
    await queryClient.invalidateQueries({
      queryKey: ['userPlaylistTracks', playlistId],
    });
    showToast(`Removed "${track.title}"`, {
      actionLabel: 'Undo',
      onAction: () => {
        void (async () => {
          await addTrackToPlaylist(playlistId, track);
          await queryClient.invalidateQueries({
            queryKey: ['userPlaylistTracks', playlistId],
          });
        })();
      },
    });
  };

  const handleDeduplicatePlaylist = async (playlistId: string) => {
    const removed = await deduplicatePlaylist(playlistId);
    if (removed > 0) {
      await queryClient.invalidateQueries({
        queryKey: ['userPlaylistTracks', playlistId],
      });
      showToast(`Removed ${removed} duplicate track${removed === 1 ? '' : 's'}`);
    } else {
      showToast('No duplicate tracks found');
    }
  };

  const handleImportLocalFolder = async () => {
    if (importingFolder) {
      return;
    }
    setImportingFolder(true);
    setPlaylistNotice(null);
    try {
      const result = await importLocalFolder();
      if (result) {
        triggerHaptic('light');
        await Promise.all([
          loadDownloads(),
          queryClient.invalidateQueries({
            queryKey: ['userPlaylistTracks', result.playlist.id],
          }),
        ]);
        const msg =
          result.addedCount > 0
            ? `Imported ${result.addedCount} track${result.addedCount === 1 ? '' : 's'} into "${result.playlist.title}" (ready offline).`
            : `Updated "${result.playlist.title}" (${result.skippedCount} already in playlist).`;
        setPlaylistNotice(msg);
        showToast(msg);
      } else {
        const err = useLibraryStore.getState().error;
        if (err) {
          showToast(err);
        }
      }
    } finally {
      setImportingFolder(false);
    }
  };

  const handleShufflePlay = (tracks: Track[]) => {
    if (tracks.length === 0) {
      return;
    }
    const shuffled = shuffleCopy(tracks);
    triggerHaptic('light');
    void play(shuffled[0], shuffled);
  };

  const handlePullRefresh = async () => {
    await Promise.all([
      loadLibrary(),
      loadDownloads(),
      selectedUserPlaylist
        ? queryClient.invalidateQueries({
            queryKey: ['userPlaylistTracks', selectedUserPlaylist.id],
          })
        : Promise.resolve(),
      hasYtmusicCookie
        ? queryClient.invalidateQueries({ queryKey: ['ytmusicUserPlaylists'] })
        : Promise.resolve(),
    ]);
  };

  const handleImportFromUrl = async (event: React.FormEvent) => {
    event.preventDefault();
    const url = ytPlaylistUrlInput.trim();
    if (!url || importingUrl) {
      return;
    }
    setImportingUrl(true);
    setPlaylistNotice(null);
    try {
      const created = await importPlaylistFromUrl(url);
      if (created) {
        setYtPlaylistUrlInput('');
        const msg = `Imported "${created.title}" (${created.trackCount} tracks) from link`;
        setPlaylistNotice(msg);
        showToast(msg);
      }
    } finally {
      setImportingUrl(false);
    }
  };

  const handleExportCsv = async (playlist: UserPlaylist) => {
    if (exportingCsv) {
      return;
    }
    setExportingCsv(true);
    try {
      const csv = await exportPlaylistCsv(playlist.id);
      if (!csv) {
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(csv).catch(() => {});
      }
      try {
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        const safeName = playlist.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'playlist';
        anchor.download = `${safeName}.csv`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
      } catch {
        // Ignore blob download issues in restricted WebViews; clipboard copy already ran.
      }
      showToast(`Exported "${playlist.title}" as CSV`);
    } finally {
      setExportingCsv(false);
    }
  };

  const handleImportCsvSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const title = csvTitleInput.trim();
    const csv = csvTextInput.trim();
    if (!title || !csv || importingCsv) {
      return;
    }
    setImportingCsv(true);
    try {
      const result = await importPlaylistCsv(title, csv);
      if (result) {
        setCsvTitleInput('');
        setCsvTextInput('');
        setCsvImportOpen(false);
        const msg = `Imported ${result.addedCount} track${result.addedCount === 1 ? '' : 's'} into "${result.playlist.title}"`;
        setPlaylistNotice(msg);
        showToast(msg);
      }
    } finally {
      setImportingCsv(false);
    }
  };

  const handleCsvFileSelect = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    const text = await file.text();
    setCsvTextInput(text);
    if (!csvTitleInput.trim()) {
      setCsvTitleInput(file.name.replace(/\.csv$/i, ''));
    }
  };

  const handleReorderUserTrack = async (
    playlistId: string,
    fromIndex: number,
    toIndex: number,
  ) => {
    if (reorderingTrack) {
      return;
    }
    setReorderingTrack(true);
    try {
      const ok = await reorderPlaylistTracks(playlistId, fromIndex, toIndex);
      if (ok) {
        await queryClient.invalidateQueries({
          queryKey: ['userPlaylistTracks', playlistId],
        });
      }
    } finally {
      setReorderingTrack(false);
    }
  };

  const resetDetailFilters = () => {
    setDetailTrackFilter('');
    setDetailQualityFilter('all');
  };

  const activeUserPlaylistTracks = userPlaylistTracksQuery.data ?? [];
  const remotePlaylists = remotePlaylistsQuery.data ?? [];
  const activeRemoteTracks = remotePlaylistTracksQuery.data ?? [];
  const visibleDownloads = useMemo(
    () =>
      downloads.filter(
        (d) =>
          !pendingDeleteKeys[mediaKey(d.track.pluginId, d.track.id)] &&
          !isTrackHidden(d.track),
      ),
    [downloads, pendingDeleteKeys, isTrackHidden],
  );
  const failedDownloads = visibleDownloads.filter(
    (d) => d.status === 'failed' || d.status === 'cancelled',
  );
  const selectedRemoteList = remotePlaylists.filter(
    (pl) => selectedRemoteIds[`${pl.pluginId}:${pl.id}`],
  );
  const completedKeys = useMemo(
    () =>
      new Set(
        visibleDownloads
          .filter((d) => d.status === 'completed')
          .map((d) => `${d.track.pluginId}:${d.track.id}`),
      ),
    [visibleDownloads],
  );

  const filteredLikedEntries = useMemo(
    () =>
      filterAndSortIndexedTracks(
        likedTracks,
        likedFilter,
        librarySort,
        isTrackHidden,
        likedQualityFilter,
        downloadsByKey,
      ),
    [
      likedTracks,
      likedFilter,
      librarySort,
      isTrackHidden,
      likedQualityFilter,
      downloadsByKey,
    ],
  );
  const filteredLikedTracks = useMemo(
    () => filteredLikedEntries.map((e) => e.track),
    [filteredLikedEntries],
  );

  const filteredUserPlaylistEntries = useMemo(
    () =>
      filterAndSortIndexedTracks(
        activeUserPlaylistTracks,
        detailTrackFilter,
        librarySort,
        isTrackHidden,
        detailQualityFilter,
        downloadsByKey,
      ),
    [
      activeUserPlaylistTracks,
      detailTrackFilter,
      librarySort,
      isTrackHidden,
      detailQualityFilter,
      downloadsByKey,
    ],
  );
  const filteredUserPlaylistTracks = useMemo(
    () => filteredUserPlaylistEntries.map((e) => e.track),
    [filteredUserPlaylistEntries],
  );

  const filteredOfflinePlaylistTracks = useMemo(
    () =>
      filterAndSortIndexedTracks(
        selectedOfflinePlaylist?.tracks ?? [],
        detailTrackFilter,
        librarySort,
        isTrackHidden,
        detailQualityFilter,
        downloadsByKey,
      ).map((e) => e.track),
    [
      selectedOfflinePlaylist,
      detailTrackFilter,
      librarySort,
      isTrackHidden,
      detailQualityFilter,
      downloadsByKey,
    ],
  );

  const filteredRemotePlaylistTracks = useMemo(
    () =>
      filterAndSortIndexedTracks(
        activeRemoteTracks,
        detailTrackFilter,
        librarySort,
        isTrackHidden,
        detailQualityFilter,
        downloadsByKey,
      ).map((e) => e.track),
    [
      activeRemoteTracks,
      detailTrackFilter,
      librarySort,
      isTrackHidden,
      detailQualityFilter,
      downloadsByKey,
    ],
  );

  const filteredRemotePlaylists = useMemo(() => {
    const q = playlistFilter.trim().toLowerCase();
    const list = q
      ? remotePlaylists.filter(
          (pl) =>
            pl.title.toLowerCase().includes(q) ||
            (pl.owner?.toLowerCase().includes(q) ?? false) ||
            (pl.description?.toLowerCase().includes(q) ?? false),
        )
      : remotePlaylists;
    if (playlistSort === 'title') {
      return [...list].sort((a, b) => a.title.localeCompare(b.title));
    }
    if (playlistSort === 'tracks') {
      return [...list].sort((a, b) => b.trackCount - a.trackCount);
    }
    return list;
  }, [remotePlaylists, playlistFilter, playlistSort]);

  const filteredUserPlaylists = useMemo(() => {
    const q = playlistFilter.trim().toLowerCase();
    const list = q
      ? userPlaylists.filter(
          (pl) =>
            pl.title.toLowerCase().includes(q) ||
            (pl.description?.toLowerCase().includes(q) ?? false),
        )
      : userPlaylists;
    if (playlistSort === 'title') {
      return [...list].sort((a, b) => a.title.localeCompare(b.title));
    }
    if (playlistSort === 'tracks') {
      return [...list].sort((a, b) => b.trackCount - a.trackCount);
    }
    return list;
  }, [userPlaylists, playlistFilter, playlistSort]);

  const filteredOfflinePlaylists = useMemo(() => {
    const q = playlistFilter.trim().toLowerCase();
    const list = q
      ? offlinePlaylists.filter((entry) =>
          entry.playlist.title.toLowerCase().includes(q),
        )
      : offlinePlaylists;
    if (playlistSort === 'title') {
      return [...list].sort((a, b) =>
        a.playlist.title.localeCompare(b.playlist.title),
      );
    }
    if (playlistSort === 'tracks') {
      return [...list].sort((a, b) => b.tracks.length - a.tracks.length);
    }
    return list;
  }, [offlinePlaylists, playlistFilter, playlistSort]);

  const filteredDownloads = useMemo(() => {
    const q = downloadFilter.trim().toLowerCase();
    const statusFiltered = visibleDownloads.filter((item) => {
      if (downloadStatusFilter === 'active') {
        return item.status === 'queued' || item.status === 'downloading';
      }
      if (downloadStatusFilter === 'paused') {
        return item.status === 'paused';
      }
      if (downloadStatusFilter === 'completed') {
        return item.status === 'completed';
      }
      if (downloadStatusFilter === 'failed') {
        return item.status === 'failed' || item.status === 'cancelled';
      }
      return true;
    });
    const list = q
      ? statusFiltered.filter(
          (item) =>
            item.track.title.toLowerCase().includes(q) ||
            item.track.artists.some((a) => a.toLowerCase().includes(q)),
        )
      : statusFiltered;
    if (downloadSort === 'title') {
      return [...list].sort((a, b) =>
        a.track.title.localeCompare(b.track.title),
      );
    }
    if (downloadSort === 'size') {
      return [...list].sort(
        (a, b) =>
          (b.bytesTotal || b.bytesDownloaded) -
          (a.bytesTotal || a.bytesDownloaded),
      );
    }
    if (downloadSort === 'status') {
      const rank = (s: DownloadItem['status']) => {
        if (s === 'downloading') return 0;
        if (s === 'queued') return 1;
        if (s === 'paused') return 2;
        if (s === 'failed' || s === 'cancelled') return 3;
        return 4;
      };
      return [...list].sort((a, b) => rank(a.status) - rank(b.status));
    }
    return list;
  }, [visibleDownloads, downloadFilter, downloadStatusFilter, downloadSort]);

  const filteredHistoryTracks = useMemo(
    () =>
      filterAndSortIndexedTracks(
        history,
        historyFilter,
        librarySort,
        isTrackHidden,
        historyQualityFilter,
        downloadsByKey,
      ).map((e) => e.track),
    [
      history,
      historyFilter,
      librarySort,
      isTrackHidden,
      historyQualityFilter,
      downloadsByKey,
    ],
  );

  const filteredSavedAlbums = useMemo(() => {
    const q = savedFilter.trim().toLowerCase();
    const list = q
      ? savedAlbums.filter(
          (a) =>
            a.title.toLowerCase().includes(q) ||
            a.artists.some((artist) => artist.toLowerCase().includes(q)),
        )
      : savedAlbums;
    return savedSort === 'name'
      ? [...list].sort((a, b) => a.title.localeCompare(b.title))
      : list;
  }, [savedAlbums, savedFilter, savedSort]);

  const filteredSavedArtists = useMemo(() => {
    const q = savedFilter.trim().toLowerCase();
    const list = q
      ? savedArtists.filter((a) => a.name.toLowerCase().includes(q))
      : savedArtists;
    return savedSort === 'name'
      ? [...list].sort((a, b) => a.name.localeCompare(b.name))
      : list;
  }, [savedArtists, savedFilter, savedSort]);

  const handleYoutubeSignIn = async () => {
    const ok = await signInYtmusic();
    if (ok) {
      void queryClient.invalidateQueries({
        queryKey: ['ytmusicUserPlaylists'],
      });
    }
  };

  const toggleRemoteSelection = (playlist: Playlist) => {
    const key = `${playlist.pluginId}:${playlist.id}`;
    setSelectedRemoteIds((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleDownloadSelectedPlaylists = async () => {
    if (selectedRemoteList.length === 0 || batchDownloading) {
      return;
    }
    setBatchDownloading(true);
    try {
      for (const playlist of selectedRemoteList) {
        await downloadPlaylist(playlist);
      }
      setSelectedRemoteIds({});
      setActiveTab('downloads');
    } finally {
      setBatchDownloading(false);
    }
  };

  const handleSaveRemoteLocal = async (playlist: Playlist, tracks?: Track[]) => {
    if (savingRemote) {
      return;
    }
    setSavingRemote(true);
    setPlaylistNotice(null);
    try {
      const saved = await importPlaylist(playlist, tracks);
      if (saved) {
        setPlaylistNotice(
          `Saved "${saved.title}" (${saved.trackCount} tracks) to Your Playlists — keeps working even if you sign out.`,
        );
      }
    } finally {
      setSavingRemote(false);
    }
  };

  const handleSaveSelectedPlaylists = async () => {
    if (selectedRemoteList.length === 0 || savingRemote) {
      return;
    }
    setSavingRemote(true);
    setPlaylistNotice(null);
    try {
      let savedCount = 0;
      for (const playlist of selectedRemoteList) {
        const saved = await importPlaylist(playlist);
        if (saved) {
          savedCount += 1;
        }
      }
      if (savedCount > 0) {
        setSelectedRemoteIds({});
        setPlaylistNotice(
          `Saved ${savedCount} playlist${savedCount === 1 ? '' : 's'} to Your Playlists — persists even if you sign out.`,
        );
      }
    } finally {
      setSavingRemote(false);
    }
  };

  const handleMergeIntoTarget = async (target: UserPlaylist) => {
    if (!mergeSources || mergeSources.length === 0 || mergeInFlight) {
      return;
    }
    setMergeInFlight(true);
    setPlaylistNotice(null);
    try {
      let totalAdded = 0;
      let totalSkipped = 0;
      for (const src of mergeSources) {
        const res = await mergePlaylistIntoLocal(
          target.id,
          src.playlist,
          src.tracks,
        );
        if (res) {
          totalAdded += res.addedCount;
          totalSkipped += res.skippedCount;
        }
      }
      await queryClient.invalidateQueries({
        queryKey: ['userPlaylistTracks', target.id],
      });
      setSelectedRemoteIds({});
      setMergeSources(null);
      setPlaylistNotice(
        `Merged ${totalAdded} new track${totalAdded === 1 ? '' : 's'} into "${target.title}"${totalSkipped > 0 ? ` (${totalSkipped} duplicates skipped)` : ''}.`,
      );
    } finally {
      setMergeInFlight(false);
    }
  };

  const handleCreateAndMerge = async (event: React.FormEvent) => {
    event.preventDefault();
    const title = mergeNewTitle.trim();
    if (!title || !mergeSources || mergeSources.length === 0 || mergeInFlight) {
      return;
    }
    const created = await createPlaylist(title);
    if (created) {
      setMergeNewTitle('');
      await handleMergeIntoTarget(created);
    }
  };

  const inDetail =
    activeTab === 'playlists' &&
    Boolean(selectedUserPlaylist || selectedOfflinePlaylist || selectedRemotePlaylist);

  const tabCounts: Partial<Record<LibraryTab, number>> = {
    liked: likedTracks.length,
    playlists: userPlaylists.length,
    downloads: visibleDownloads.length,
    history: history.length,
    saved: savedAlbums.length + savedArtists.length,
  };

  const selectTab = (id: LibraryTab) => {
    setActiveTab(id);
    setSelectedUserPlaylist(null);
    setSelectedOfflinePlaylist(null);
    setSelectedRemotePlaylist(null);
    resetDetailFilters();
    setConfirmClearAll(false);
  };

  const toggleOffline = () => {
    const next = !offlineMode;
    triggerHaptic('light');
    void setOfflineMode(next);
    showToast(next ? 'Offline-only mode enabled' : 'Offline-only mode disabled');
  };

  const playAndShuffle = (tracks: Track[], playLabel = 'Play all') => (
    <>
      <button
        type="button"
        disabled={tracks.length === 0}
        onClick={() => void play(tracks[0], tracks)}
        className="v-btn v-btn-primary v-accent-btn lib-btn"
      >
        <Play className="fill-current" strokeWidth={1.5} />
        <span>{playLabel}</span>
      </button>
      <button type="button" disabled={tracks.length === 0} onClick={() => handleShufflePlay(tracks)} className="v-btn lib-btn">
        <Shuffle strokeWidth={1.8} />
        <span>Shuffle</span>
      </button>
    </>
  );

  const queueButtons = (tracks: Track[]) => (
    <>
      <button
        type="button"
        disabled={tracks.length === 0}
        onClick={async () => {
          try {
            await enqueueMany(tracks);
            showToast(`Added to queue: ${tracks.length} track${tracks.length === 1 ? '' : 's'}`);
          } catch (error) {
            showToast(toErrorMessage(error));
          }
        }}
        className="v-btn lib-btn"
      >
        <span>Add to queue</span>
      </button>
      <button
        type="button"
        disabled={tracks.length === 0}
        onClick={async () => {
          try {
            await playNextMany(tracks);
            showToast(`Playing next: ${tracks.length} track${tracks.length === 1 ? '' : 's'}`);
          } catch (error) {
            showToast(toErrorMessage(error));
          }
        }}
        className="v-btn lib-btn"
      >
        <span>Play next</span>
      </button>
    </>
  );

  const detailTools = (extra?: React.ReactNode) => (
    <div className="lib-tools">
      <TrackFilterChips value={detailQualityFilter} onChange={setDetailQualityFilter} />
      {extra}
      <div className="lib-filters">
        <FilterSortBar
          query={detailTrackFilter}
          onQueryChange={setDetailTrackFilter}
          placeholder="Search inside playlist"
          sort={librarySort}
          onSortChange={(next) => void setLibrarySort(next)}
          sortOptions={LIBRARY_SORT_OPTIONS}
        />
      </div>
    </div>
  );

  return (
    <PullToRefresh onRefresh={handlePullRefresh}>
      <div className={inDetail ? 'lib-detail' : 'lib'}>
        {!inDetail && (
          <div className="lib-side">
            <h1 className="sr-only">Library</h1>
            <div role="tablist" aria-label="Library sections" className="lib-tabs">
              {LIBRARY_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  onClick={() => selectTab(tab.id)}
                >
                  <span>{tab.label}</span>
                  {tabCounts[tab.id] !== undefined && <small>{tabCounts[tab.id]}</small>}
                </button>
              ))}
            </div>
            <button type="button" role="switch" aria-checked={offlineMode} onClick={toggleOffline} className="lib-offline">
              {offlineMode ? <WifiOff className="h-[18px] w-[18px]" strokeWidth={1.8} /> : <Wifi className="h-[18px] w-[18px]" strokeWidth={1.8} />}
              <span className="max-md:sr-only">{offlineMode ? 'Offline only: On' : 'Offline mode'}</span>
            </button>
          </div>
        )}

        <div className="min-w-0">
        {/* LIKED */}
        {activeTab === 'liked' && (
          <section>
            <div className="lib-tools">
              {playAndShuffle(filteredLikedTracks)}
              <SelectTracksButton tracks={filteredLikedTracks} />
              {likedTracks.length > 0 && (
                <div className="lib-filters">
                  <TrackFilterChips value={likedQualityFilter} onChange={setLikedQualityFilter} />
                  <FilterSortBar
                    query={likedFilter}
                    onQueryChange={setLikedFilter}
                    placeholder="Filter"
                    sort={librarySort}
                    onSortChange={(next) => void setLibrarySort(next)}
                    sortOptions={LIBRARY_SORT_OPTIONS}
                  />
                </div>
              )}
            </div>

            {likedTracks.length === 0 ? (
              <div className="lib-empty">
                <p className="text-base font-semibold text-ink">No liked tracks yet</p>
                <p className="mt-1">Tap the heart icon on any track to save it here</p>
              </div>
            ) : filteredLikedTracks.length === 0 ? (
              <p className="lib-empty">No liked songs match &ldquo;{likedFilter}&rdquo;</p>
            ) : (
              <div>
                {filteredLikedTracks.map((track, idx) => (
                  <TrackRow
                    key={`${track.pluginId}:${track.id}:${idx}`}
                    track={track}
                    queue={filteredLikedTracks}
                  />
                ))}
              </div>
            )}
          </section>
        )}

      {/* PLAYLISTS */}
      {activeTab === 'playlists' && (
        <section className="space-y-8">
          {selectedUserPlaylist ? (
            <div>
              <PlaylistHeader
                title={selectedUserPlaylist.title}
                artworkUrl={selectedUserPlaylist.artworkUrl ?? activeUserPlaylistTracks[0]?.artworkUrl}
                seed={selectedUserPlaylist.id}
                description={selectedUserPlaylist.description}
                meta={`${activeUserPlaylistTracks.length} tracks`}
                backLabel="All playlists"
                onBack={() => {
                  setSelectedUserPlaylist(null);
                  resetDetailFilters();
                }}
              >
                {playAndShuffle(filteredUserPlaylistTracks)}
                {queueButtons(filteredUserPlaylistTracks)}
                <button
                  type="button"
                  disabled={activeUserPlaylistTracks.length === 0}
                  onClick={() => {
                    void downloadPlaylist(
                      {
                        id: selectedUserPlaylist.id,
                        pluginId: 'local',
                        title: selectedUserPlaylist.title,
                        description: selectedUserPlaylist.description,
                        artworkUrl: selectedUserPlaylist.artworkUrl,
                        trackCount: activeUserPlaylistTracks.length,
                      },
                      activeUserPlaylistTracks,
                    );
                    setActiveTab('downloads');
                  }}
                  className="v-btn lib-btn"
                >
                  <Download strokeWidth={1.8} />
                  <span>Download playlist</span>
                </button>
                <button
                  type="button"
                  disabled={activeUserPlaylistTracks.length === 0 || exportingCsv}
                  onClick={() => void handleExportCsv(selectedUserPlaylist)}
                  className="v-btn lib-btn"
                >
                  <FileSpreadsheet strokeWidth={1.8} />
                  <span>Export CSV</span>
                </button>
                <button
                  type="button"
                  disabled={activeUserPlaylistTracks.length < 2}
                  onClick={() => void handleDeduplicatePlaylist(selectedUserPlaylist.id)}
                  className="v-btn lib-btn"
                >
                  <ListChecks strokeWidth={1.8} />
                  <span>Clean duplicates</span>
                </button>
                <SelectTracksButton tracks={filteredUserPlaylistTracks} />
              </PlaylistHeader>

              <div className="lib-body">
                {activeUserPlaylistTracks.length > 0 &&
                  detailTools(
                    activeUserPlaylistTracks.length > 1 && librarySort !== 'custom' && (
                      <button type="button" onClick={() => void setLibrarySort('custom')} className="lib-chip">
                        Custom reorder
                      </button>
                    ),
                  )}

                {userPlaylistTracksQuery.isLoading ? (
                  <SkeletonRow count={5} />
                ) : activeUserPlaylistTracks.length === 0 ? (
                  <p className="lib-empty">This playlist is empty. Use the track menu to add tracks.</p>
                ) : filteredUserPlaylistEntries.length === 0 ? (
                  <p className="lib-empty">No tracks match the active filter</p>
                ) : (
                  <div>
                    {filteredUserPlaylistEntries.map(({ track, originalIndex }, displayIdx) => {
                      const canReorder =
                        librarySort === 'custom' &&
                        !detailTrackFilter.trim() &&
                        detailQualityFilter === 'all' &&
                        !reorderingTrack;
                      return (
                        <TrackRow
                          key={`${track.pluginId}:${track.id}:${originalIndex}`}
                          track={track}
                          queue={filteredUserPlaylistTracks}
                          index={displayIdx}
                          onMoveUp={
                            canReorder
                              ? () => void handleReorderUserTrack(selectedUserPlaylist.id, originalIndex, originalIndex - 1)
                              : undefined
                          }
                          onMoveDown={
                            canReorder
                              ? () => void handleReorderUserTrack(selectedUserPlaylist.id, originalIndex, originalIndex + 1)
                              : undefined
                          }
                          disableMoveUp={originalIndex === 0}
                          disableMoveDown={originalIndex === activeUserPlaylistTracks.length - 1}
                          onRemove={() => void handleRemovePlaylistTrack(selectedUserPlaylist.id, originalIndex, track)}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : selectedOfflinePlaylist ? (
            <div>
              <PlaylistHeader
                title={selectedOfflinePlaylist.playlist.title}
                artworkUrl={selectedOfflinePlaylist.playlist.artworkUrl ?? selectedOfflinePlaylist.tracks[0]?.artworkUrl}
                seed={selectedOfflinePlaylist.playlist.id}
                meta={`Offline playlist, ${selectedOfflinePlaylist.tracks.length} tracks`}
                backLabel="All playlists"
                onBack={() => {
                  setSelectedOfflinePlaylist(null);
                  resetDetailFilters();
                }}
              >
                {playAndShuffle(filteredOfflinePlaylistTracks, 'Play offline')}
                {queueButtons(filteredOfflinePlaylistTracks)}
                <SelectTracksButton tracks={filteredOfflinePlaylistTracks} />
              </PlaylistHeader>

              <div className="lib-body">
                {selectedOfflinePlaylist.tracks.length > 0 && detailTools()}

                {filteredOfflinePlaylistTracks.length === 0 ? (
                  <p className="lib-empty">No tracks match &ldquo;{detailTrackFilter}&rdquo;</p>
                ) : (
                  <div>
                    {filteredOfflinePlaylistTracks.map((track, idx) => (
                      <TrackRow
                        key={`${track.pluginId}:${track.id}:${idx}`}
                        track={track}
                        queue={filteredOfflinePlaylistTracks}
                        index={idx}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : selectedRemotePlaylist ? (
            <div>
              <PlaylistHeader
                title={selectedRemotePlaylist.title}
                artworkUrl={selectedRemotePlaylist.artworkUrl}
                seed={selectedRemotePlaylist.id}
                meta={`${activeRemoteTracks.length} tracks, ${
                  activeRemoteTracks.filter((t) => completedKeys.has(`${t.pluginId}:${t.id}`)).length
                } downloaded`}
                backLabel="All playlists"
                onBack={() => {
                  setSelectedRemotePlaylist(null);
                  resetDetailFilters();
                }}
              >
                {playAndShuffle(filteredRemotePlaylistTracks)}
                {queueButtons(filteredRemotePlaylistTracks)}
                <button
                  type="button"
                  disabled={savingRemote || activeRemoteTracks.length === 0}
                  onClick={() => void handleSaveRemoteLocal(selectedRemotePlaylist, activeRemoteTracks)}
                  className="v-btn lib-btn"
                >
                  <BookmarkPlus strokeWidth={1.8} />
                  <span>Save local</span>
                </button>
                <button
                  type="button"
                  disabled={activeRemoteTracks.length === 0}
                  onClick={() => setMergeSources([{ playlist: selectedRemotePlaylist, tracks: activeRemoteTracks }])}
                  className="v-btn lib-btn"
                >
                  <GitMerge strokeWidth={1.8} />
                  <span>Merge into local</span>
                </button>
                <button
                  type="button"
                  disabled={activeRemoteTracks.length === 0}
                  onClick={() => {
                    void downloadPlaylist(selectedRemotePlaylist, activeRemoteTracks);
                    setActiveTab('downloads');
                  }}
                  className="v-btn lib-btn"
                >
                  <Download strokeWidth={1.8} />
                  <span>Download playlist</span>
                </button>
                <SelectTracksButton tracks={filteredRemotePlaylistTracks} />
              </PlaylistHeader>

              <div className="lib-body">
                {activeRemoteTracks.length > 0 && detailTools()}

                {remotePlaylistTracksQuery.isLoading ? (
                  <SkeletonRow count={6} />
                ) : remotePlaylistTracksQuery.isError ? (
                  <p className="lib-empty !text-bad">{toErrorMessage(remotePlaylistTracksQuery.error)}</p>
                ) : activeRemoteTracks.length === 0 ? (
                  <p className="lib-empty">No tracks found in this YouTube playlist</p>
                ) : filteredRemotePlaylistTracks.length === 0 ? (
                  <p className="lib-empty">No tracks match &ldquo;{detailTrackFilter}&rdquo;</p>
                ) : (
                  <div>
                    {filteredRemotePlaylistTracks.map((track, idx) => (
                      <TrackRow
                        key={`${track.pluginId}:${track.id}:${idx}`}
                        track={track}
                        queue={filteredRemotePlaylistTracks}
                        index={idx}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="lib-tools">
                <div className="lib-filters !justify-start">
                  <FilterSortBar
                    query={playlistFilter}
                    onQueryChange={setPlaylistFilter}
                    placeholder="Filter playlists"
                    sort={playlistSort}
                    onSortChange={setPlaylistSort}
                    sortOptions={PLAYLIST_SORT_OPTIONS}
                  />
                </div>
              </div>

              {playlistNotice && (
                <div className="lib-notice">
                  <span>{playlistNotice}</span>
                  <button
                    type="button"
                    aria-label="Dismiss playlist notice"
                    onClick={() => setPlaylistNotice(null)}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-soft-2 hover:text-ink md:h-9 md:w-9"
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </button>
                </div>
              )}

              {/* Local user playlists */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-ink">
                    Your playlists
                  </h2>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCsvImportOpen((prev) => !prev)}
                      className="v-btn lib-btn"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>{csvImportOpen ? 'Close CSV import' : 'Import CSV'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={!inTauri || importingFolder}
                      onClick={() => void handleImportLocalFolder()}
                      className="v-btn lib-btn"
                    >
                      {importingFolder ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} />
                      ) : (
                        <FolderPlus className="h-3.5 w-3.5" strokeWidth={1.5} />
                      )}
                      <span>
                        {importingFolder ? 'Importing' : 'Import folder'}
                      </span>
                    </button>
                  </div>
                </div>

                {csvImportOpen && (
                  <form
                    onSubmit={(e) => void handleImportCsvSubmit(e)}
                    className="space-y-3 border-t border-line py-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xl text-ink">
                          Import playlist from CSV
                        </h3>
                        <p className="text-sm text-ink-2">
                          Columns: title, artist, album, durationMs (or exported Cueform CSV)
                        </p>
                      </div>
                      <div>
                        <input
                          ref={csvFileInputRef}
                          type="file"
                          accept=".csv,text/csv"
                          onChange={(e) => void handleCsvFileSelect(e)}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => csvFileInputRef.current?.click()}
                          className="v-btn lib-btn"
                        >
                          <Upload className="h-3.5 w-3.5" strokeWidth={1.5} />
                          <span>Choose CSV file</span>
                        </button>
                      </div>
                    </div>
                    <input
                      type="text"
                      value={csvTitleInput}
                      onChange={(e) => setCsvTitleInput(e.target.value)}
                      placeholder="Target playlist title"
                      className="lib-field w-full"
                    />
                    <textarea
                      value={csvTextInput}
                      onChange={(e) => setCsvTextInput(e.target.value)}
                      rows={4}
                      placeholder="title,artist,album,durationMs&#10;Midnight Signal,Signal Runner,Neon Horizon,215000"
                      className="lib-field w-full font-mono !text-sm"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setCsvImportOpen(false)}
                        className="v-btn lib-btn"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={
                          !inTauri ||
                          !csvTitleInput.trim() ||
                          !csvTextInput.trim() ||
                          importingCsv
                        }
                        className="v-btn v-btn-primary lib-btn"
                      >
                        {importingCsv && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} />
                        )}
                        <span>{importingCsv ? 'Importing' : 'Import CSV'}</span>
                      </button>
                    </div>
                  </form>
                )}
                {userPlaylists.length === 0 ? (
                  <p className="lib-empty">
                    No custom playlists created yet
                  </p>
                ) : filteredUserPlaylists.length === 0 ? (
                  <p className="lib-empty">
                    No local playlists match &ldquo;{playlistFilter}&rdquo;
                  </p>
                ) : (
                  <div className="lib-cols">
                    {filteredUserPlaylists.map((playlist) => {
                      const isRenaming = renamingPlaylistId === playlist.id;
                      return (
                        <div
                          key={playlist.id}
                          className="lib-item"
                        >
                          {isRenaming ? (
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                              <input
                                type="text"
                                value={renameValue}
                                onChange={(e) => setRenameValue(e.target.value)}
                                className="lib-field flex-1"
                              />
                              <button
                                type="button"
                                aria-label="Save playlist name"
                                onClick={() => void handleRenameSubmit(playlist.id)}
                                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-acc text-on-acc md:h-9 md:w-9"
                              >
                                <Check className="h-4 w-4" strokeWidth={1.5} />
                              </button>
                              <button
                                type="button"
                                aria-label="Cancel rename"
                                onClick={() => setRenamingPlaylistId(null)}
                                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-soft-2 hover:text-ink md:h-9 md:w-9"
                              >
                                <X className="h-4 w-4" strokeWidth={1.5} />
                              </button>
                            </div>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  resetDetailFilters();
                                  setSelectedUserPlaylist(playlist);
                                }}
                                className="flex min-w-0 flex-1 items-center gap-3 text-left"
                              >
                                <div className="lib-thumb">
                                  {playlist.artworkUrl ? (
                                    <Art
                                      src={playlist.artworkUrl}
                                      alt={playlist.title}
                                      className="h-full w-full object-cover"
                                    />
                                  ) : (
                                    <ListMusic className="h-5 w-5" strokeWidth={1.5} />
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <p className="lib-name">
                                    {playlist.title}
                                  </p>
                                  <p className="lib-sub">
                                    {playlist.trackCount} tracks
                                  </p>
                                </div>
                              </button>

                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  aria-label={`Rename ${playlist.title}`}
                                  onClick={() => {
                                    setRenamingPlaylistId(playlist.id);
                                    setRenameValue(playlist.title);
                                  }}
                                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-soft-2 hover:text-ink md:h-9 md:w-9"
                                >
                                  <Pencil className="h-4 w-4" strokeWidth={1.5} />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Delete ${playlist.title}`}
                                  onClick={() => void deletePlaylist(playlist.id)}
                                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-soft-2 hover:text-ink md:h-9 md:w-9"
                                >
                                  <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Create playlist form */}
              <form
                onSubmit={(e) => void handleCreatePlaylist(e)}
              >
                <h3 className="sr-only">Create local playlist</h3>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={newPlaylistTitle}
                    onChange={(e) => setNewPlaylistTitle(e.target.value)}
                    placeholder="Playlist title"
                    className="lib-field sm:flex-1"
                  />
                  <input
                    type="text"
                    value={newPlaylistDesc}
                    onChange={(e) => setNewPlaylistDesc(e.target.value)}
                    placeholder="Description (optional)"
                    className="lib-field sm:flex-1"
                  />
                  <button
                    type="submit"
                    disabled={!newPlaylistTitle.trim()}
                    className="v-btn v-btn-primary lib-btn shrink-0"
                  >
                    <Plus className="h-4 w-4" strokeWidth={1.5} />
                    <span>New playlist</span>
                  </button>
                </div>
              </form>

              {/* Offline Playlists */}
              {filteredOfflinePlaylists.length > 0 && (
                <div className="space-y-3">
                  <h2 className="text-ink">
                    Offline playlists
                  </h2>
                  <div className="lib-cols">
                    {filteredOfflinePlaylists.map((entry) => (
                      <button
                        key={`${entry.playlist.pluginId}:${entry.playlist.id}`}
                        type="button"
                        onClick={() => {
                          resetDetailFilters();
                          setSelectedOfflinePlaylist(entry);
                        }}
                        className="lib-item"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="lib-thumb">
                            {entry.playlist.artworkUrl ? (
                              <Art
                                src={entry.playlist.artworkUrl}
                                alt={entry.playlist.title}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <ListMusic className="h-5 w-5" strokeWidth={1.5} />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="lib-name">
                              {entry.playlist.title}
                            </p>
                            <p className="lib-sub">
                              {entry.tracks.length} tracks
                            </p>
                          </div>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 pr-2 text-xs font-semibold text-ink-2">
                          <WifiOff className="h-3 w-3" strokeWidth={1.5} />
                          Offline
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {/* YouTube Music Playlists */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-ink">
                      YouTube Music playlists
                    </h2>
                    <p className="text-sm text-ink-2">
                      Choose playlists from your YouTube account to download offline
                    </p>
                  </div>

                  {hasYtmusicCookie && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={remotePlaylistsQuery.isFetching}
                        onClick={() => void remotePlaylistsQuery.refetch()}
                        className="v-btn lib-btn"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${
                            remotePlaylistsQuery.isFetching ? 'animate-spin' : ''
                          }`}
                          strokeWidth={1.5}
                        />
                        <span>Refresh</span>
                      </button>

                      {remotePlaylists.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              if (
                                selectedRemoteList.length ===
                                remotePlaylists.length
                              ) {
                                setSelectedRemoteIds({});
                              } else {
                                const all: Record<string, boolean> = {};
                                for (const pl of remotePlaylists) {
                                  all[`${pl.pluginId}:${pl.id}`] = true;
                                }
                                setSelectedRemoteIds(all);
                              }
                            }}
                            className="v-btn lib-btn"
                          >
                            {selectedRemoteList.length ===
                            remotePlaylists.length
                              ? 'Clear selection'
                              : 'Select all'}
                          </button>

                          <button
                            type="button"
                            disabled={
                              selectedRemoteList.length === 0 || savingRemote
                            }
                            onClick={() => void handleSaveSelectedPlaylists()}
                            className="v-btn lib-btn"
                          >
                            {savingRemote ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} />
                            ) : (
                              <BookmarkPlus className="h-3.5 w-3.5" strokeWidth={1.5} />
                            )}
                            <span>
                              Save local ({selectedRemoteList.length})
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={selectedRemoteList.length === 0}
                            onClick={() =>
                              setMergeSources(
                                selectedRemoteList.map((playlist) => ({
                                  playlist,
                                })),
                              )
                            }
                            className="v-btn lib-btn"
                          >
                            <GitMerge className="h-3.5 w-3.5" strokeWidth={1.5} />
                            <span>Merge ({selectedRemoteList.length})</span>
                          </button>

                          <button
                            type="button"
                            disabled={
                              selectedRemoteList.length === 0 || batchDownloading
                            }
                            onClick={() =>
                              void handleDownloadSelectedPlaylists()
                            }
                            className="v-btn v-btn-primary lib-btn"
                          >
                            {batchDownloading ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} />
                            ) : (
                              <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
                            )}
                            <span>
                              Download ({selectedRemoteList.length})
                            </span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {!hasYtmusicCookie ? (
                  <div className="flex flex-col items-start justify-between gap-3 border-t border-line py-4 sm:flex-row sm:items-center">
                    <p className="text-sm text-ink-2">
                      Sign in with your YouTube / Google account to load personal playlists
                    </p>
                    <button
                      type="button"
                      disabled={settingsBusy}
                      onClick={() => void handleYoutubeSignIn()}
                      className="v-btn v-btn-primary lib-btn shrink-0"
                    >
                      <LogIn className="h-4 w-4" strokeWidth={1.5} />
                      <span>Sign in to YouTube Music</span>
                    </button>
                  </div>
                ) : remotePlaylistsQuery.isLoading ? (
                  <SkeletonRow count={4} />
                ) : remotePlaylistsQuery.isError ? (
                  <div className="text-sm text-bad">
                    {toErrorMessage(remotePlaylistsQuery.error)}
                  </div>
                ) : remotePlaylists.length === 0 ? (
                  <p className="lib-empty">
                    No playlists returned for this account
                  </p>
                ) : filteredRemotePlaylists.length === 0 ? (
                  <p className="lib-empty">
                    No YouTube playlists match &ldquo;{playlistFilter}&rdquo;
                  </p>
                ) : (
                  <div className="lib-cols">
                    {filteredRemotePlaylists.map((playlist) => {
                      const key = `${playlist.pluginId}:${playlist.id}`;
                      const checked = Boolean(selectedRemoteIds[key]);
                      return (
                        <div
                          key={key}
                          className={`lib-item ${checked ? 'bg-acc/[0.12]' : ''}`}
                        >
                          <button
                            type="button"
                            aria-label={`Select ${playlist.title}`}
                            aria-pressed={checked}
                            onClick={() => toggleRemoteSelection(playlist)}
                            className="flex h-11 w-9 shrink-0 items-center justify-center rounded-[6px]"
                          >
                            <span
                              className={`flex h-5 w-5 items-center justify-center rounded-[4px] border ${
                                checked ? 'border-acc bg-acc text-on-acc' : 'border-ink-3 text-transparent'
                              }`}
                            >
                              <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              resetDetailFilters();
                              setSelectedRemotePlaylist(playlist);
                            }}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left"
                          >
                            <div className="lib-thumb">
                              {playlist.artworkUrl ? (
                                <Art
                                  src={playlist.artworkUrl}
                                  alt={playlist.title}
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <ListMusic className="h-5 w-5" strokeWidth={1.5} />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="lib-name">
                                {playlist.title}
                              </p>
                              <p className="lib-sub">
                                {playlist.trackCount > 0
                                  ? `${playlist.trackCount} tracks`
                                  : playlist.owner || 'YouTube Music'}
                              </p>
                            </div>
                          </button>

                          <div className="flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              aria-label={`Save ${playlist.title} locally`}
                              disabled={savingRemote}
                              onClick={() => void handleSaveRemoteLocal(playlist)}
                              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-soft-2 hover:text-ink md:h-9 md:w-9"
                            >
                              <BookmarkPlus className="h-4 w-4" strokeWidth={1.5} />
                            </button>
                            <button
                              type="button"
                              aria-label={`Merge ${playlist.title} into local playlist`}
                              onClick={() => setMergeSources([{ playlist }])}
                              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-soft-2 hover:text-ink md:h-9 md:w-9"
                            >
                              <GitMerge className="h-4 w-4" strokeWidth={1.5} />
                            </button>
                            <button
                              type="button"
                              aria-label={`Download ${playlist.title}`}
                              onClick={() => {
                                void downloadPlaylist(playlist);
                                setActiveTab('downloads');
                              }}
                              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-soft-2 hover:text-ink md:h-9 md:w-9"
                            >
                              <Download className="h-4 w-4" strokeWidth={1.5} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Import from YouTube Music link */}
              <form
                onSubmit={(e) => void handleImportFromUrl(e)}
                className="space-y-3"
              >
                <div>
                  <h2 className="text-ink">
                    Import from YouTube Music link
                  </h2>
                  <p className="text-sm text-ink-2">
                    Paste any public YouTube or YouTube Music playlist URL to save it locally
                  </p>
                </div>
                <div className="flex flex-col gap-2.5 sm:flex-row">
                  <input
                    type="url"
                    value={ytPlaylistUrlInput}
                    onChange={(e) => setYtPlaylistUrlInput(e.target.value)}
                    placeholder="https://music.youtube.com/playlist?list=..."
                    className="lib-field flex-1"
                  />
                  <button
                    type="submit"
                    disabled={!inTauri || !ytPlaylistUrlInput.trim() || importingUrl}
                    className="v-btn lib-btn shrink-0"
                  >
                    {importingUrl ? (
                      <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} />
                    ) : (
                      <Link2 className="h-4 w-4" strokeWidth={1.5} />
                    )}
                    <span>{importingUrl ? 'Importing' : 'Import link'}</span>
                  </button>
                </div>
              </form>

            </>
          )}
        </section>
      )}

      {/* DOWNLOADS */}
      {activeTab === 'downloads' && (
        <section className="space-y-6">
          <div className="lib-tools justify-between">
            <p className="text-sm tabular-nums text-ink-2">
              <span className="font-semibold text-ink">{formatBytes(storageStats.totalBytes)} used</span>
              {', '}
              {storageStats.downloadedTracks} downloaded, {storageStats.cachedTracks} cached
            </p>

            {visibleDownloads.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {activeDownloadCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      void pauseAllDownloads();
                      showToast('Paused all active downloads');
                    }}
                    className="v-btn lib-btn !text-warn"
                  >
                    <Pause className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>Pause all ({activeDownloadCount})</span>
                  </button>
                )}
                {(pausedDownloadCount > 0 || failedDownloads.length > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      void resumeAllDownloads();
                      showToast('Started all pending downloads');
                    }}
                    className="v-btn lib-btn"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" strokeWidth={1.5} />
                    <span>
                      Start all ({pausedDownloadCount + failedDownloads.length})
                    </span>
                  </button>
                )}
                {confirmClearAll ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        void clearAllDownloads();
                        setConfirmClearAll(false);
                      }}
                      className="v-btn lib-btn !bg-bad !text-on-acc"
                    >
                      Confirm clear all
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(false)}
                      className="v-btn lib-btn"
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(true)}
                    className="v-btn lib-btn !text-bad"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>Clear all</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {visibleDownloads.length > 0 && (
            <div className="lib-tools">
              <div className="flex flex-wrap gap-1">
                {DOWNLOAD_FILTER_CHIPS.map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    aria-pressed={downloadStatusFilter === chip.id}
                    onClick={() => setDownloadStatusFilter(chip.id)}
                    className="lib-chip"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
              <div className="lib-filters !basis-72">
                <FilterSortBar
                  query={downloadFilter}
                  onQueryChange={setDownloadFilter}
                  placeholder="Filter downloads"
                  sort={downloadSort}
                  onSortChange={setDownloadSort}
                  sortOptions={DOWNLOAD_SORT_OPTIONS}
                />
              </div>
            </div>
          )}

          {visibleDownloads.length === 0 ? (
            <div className="lib-empty">
              <p className="text-base font-semibold text-ink">No offline downloads</p>
              <p className="mt-1">
                Download tracks or playlists to listen offline
              </p>
            </div>
          ) : filteredDownloads.length === 0 ? (
            <p className="lib-empty">
              No downloads match the current filter
            </p>
          ) : (
            <div>
              {filteredDownloads.map((item) => {
                const isActive =
                  item.status === 'queued' || item.status === 'downloading';
                const isPaused = item.status === 'paused';
                const isFailed =
                  item.status === 'failed' || item.status === 'cancelled';
                const isCompleted = item.status === 'completed';
                const percent =
                  item.bytesTotal > 0
                    ? Math.min(
                        100,
                        Math.round(
                          (item.bytesDownloaded / item.bytesTotal) * 100,
                        ),
                      )
                    : 0;

                return (
                  <div
                    key={`${item.track.pluginId}:${item.track.id}`}
                    className="space-y-1 border-t border-line py-2"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => void play(item.track)}
                        className="flex min-h-[46px] min-w-0 flex-1 items-center gap-3 text-left"
                      >
                        <span className="lib-thumb">
                          {item.track.artworkUrl ? (
                            <Art src={item.track.artworkUrl} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <Download className="h-5 w-5" strokeWidth={1.5} />
                          )}
                        </span>
                        <span className="min-w-0">
                          <span className="lib-name">{item.track.title}</span>
                          <span className="lib-sub">
                            {item.track.artists.join(', ')},{' '}
                            {item.bytesTotal > 0
                              ? formatBytes(item.bytesTotal)
                              : item.status}
                            {item.bitrate ? `, ${item.bitrate} kbps` : ''}
                          </span>
                        </span>
                      </button>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <span
                          className={`text-xs font-semibold capitalize ${
                            isCompleted ? 'text-ok' : isPaused ? 'text-warn' : isFailed ? 'text-bad' : 'text-acc'
                          }`}
                        >
                          {item.status}
                        </span>

                        {isActive && (
                          <button
                            type="button"
                            aria-label={`Cancel ${item.track.title}`}
                            onClick={() =>
                              void cancelDownload(
                                item.track.pluginId,
                                item.track.id,
                              )
                            }
                            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-soft-2 hover:text-ink md:h-9 md:w-9"
                          >
                            <X className="h-4 w-4" strokeWidth={1.5} />
                          </button>
                        )}

                        {isPaused && (
                          <button
                            type="button"
                            aria-label={`Resume ${item.track.title}`}
                            onClick={() => void downloadTrack(item.track)}
                            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-soft-2 hover:text-ink md:h-9 md:w-9"
                          >
                            <Play className="h-4 w-4 fill-current" strokeWidth={1.5} />
                          </button>
                        )}

                        {isFailed && (
                          <button
                            type="button"
                            aria-label={`Retry ${item.track.title}`}
                            onClick={() => void downloadTrack(item.track)}
                            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-soft-2 hover:text-ink md:h-9 md:w-9"
                          >
                            <RefreshCw className="h-4 w-4" strokeWidth={1.5} />
                          </button>
                        )}

                        {!isActive && (
                          <button
                            type="button"
                            aria-label={`Delete ${item.track.title}`}
                            onClick={() => {
                              const cancelUndo = deleteDownloadWithUndo(
                                item.track.pluginId,
                                item.track.id,
                              );
                              showToast(`Deleted "${item.track.title}"`, {
                                actionLabel: 'Undo',
                                onAction: cancelUndo,
                              });
                            }}
                            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-soft-2 hover:text-ink md:h-9 md:w-9"
                          >
                            <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                          </button>
                        )}
                      </div>
                    </div>

                    {(isActive || (isPaused && item.bytesTotal > 0)) && (
                      <div className="space-y-1">
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-soft-2">
                          <div
                            className={`h-full rounded-full transition-[width] ${
                              isPaused ? 'bg-warn' : 'bg-acc'
                            }`}
                            style={{ width: `${percent}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-xs tabular-nums text-ink-2">
                          <span className="inline-flex items-center gap-1">
                            {isActive ? (
                              <Loader2 className="h-3 w-3 animate-spin text-acc" strokeWidth={1.5} />
                            ) : (
                              <Pause className="h-3 w-3 text-warn" strokeWidth={1.5} />
                            )}
                            <span>{percent}%</span>
                          </span>
                          <span>
                            {formatBytes(item.bytesDownloaded)} /{' '}
                            {formatBytes(item.bytesTotal)}
                          </span>
                        </div>
                      </div>
                    )}

                    {item.error && (
                      <p className="text-sm text-bad">{item.error}</p>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {offlinePlaylists.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-ink">
                Offline playlists
              </h2>
              <div className="lib-cols">
                {offlinePlaylists.map((entry) => (
                  <button
                    key={`${entry.playlist.pluginId}:${entry.playlist.id}`}
                    type="button"
                    onClick={() => {
                      setActiveTab('playlists');
                      setSelectedOfflinePlaylist(entry);
                    }}
                    className="lib-item"
                  >
                    <div className="min-w-0">
                      <p className="lib-name">
                        {entry.playlist.title}
                      </p>
                      <p className="lib-sub">
                        {entry.tracks.length} tracks
                      </p>
                    </div>
                    <WifiOff className="h-4 w-4 shrink-0 text-ink-2" strokeWidth={1.5} />
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* HISTORY */}
      {activeTab === 'history' && (
        <section>
          <div className="lib-tools">
            {playAndShuffle(filteredHistoryTracks)}
            <SelectTracksButton tracks={filteredHistoryTracks} />
            {history.length > 0 && (
              <div className="lib-filters">
                <TrackFilterChips value={historyQualityFilter} onChange={setHistoryQualityFilter} />
                <FilterSortBar
                  query={historyFilter}
                  onQueryChange={setHistoryFilter}
                  placeholder="Filter"
                  sort={librarySort}
                  onSortChange={(next) => void setLibrarySort(next)}
                  sortOptions={LIBRARY_SORT_OPTIONS}
                />
              </div>
            )}
          </div>

          {history.length === 0 ? (
            <p className="lib-empty">Playback history is empty</p>
          ) : filteredHistoryTracks.length === 0 ? (
            <p className="lib-empty">No history entries match &ldquo;{historyFilter}&rdquo;</p>
          ) : (
            <div>
              {filteredHistoryTracks.map((track, idx) => (
                <TrackRow
                  key={`${track.pluginId}:${track.id}:${idx}`}
                  track={track}
                  queue={filteredHistoryTracks}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {/* SAVED */}
      {activeTab === 'saved' && (
        <section className="space-y-8">
          {(savedAlbums.length > 0 || savedArtists.length > 0) && (
            <div className="lib-tools">
              <div className="lib-filters !justify-start">
                <FilterSortBar
                  query={savedFilter}
                  onQueryChange={setSavedFilter}
                  placeholder="Filter saved albums & artists"
                  sort={savedSort}
                  onSortChange={setSavedSort}
                  sortOptions={SAVED_SORT_OPTIONS}
                />
              </div>
            </div>
          )}

          <div>
            <h2 className="mb-3 text-ink">Saved albums</h2>
            {savedAlbums.length === 0 ? (
              <p className="lib-empty">No saved albums yet</p>
            ) : filteredSavedAlbums.length === 0 ? (
              <p className="lib-empty">No saved albums match &ldquo;{savedFilter}&rdquo;</p>
            ) : (
              <div className="lib-covers">
                {filteredSavedAlbums.map((album) => (
                  <button
                    key={`${album.pluginId}:${album.id}`}
                    ref={tapeSource({
                      label: album.title,
                      load: async () => (await getAlbum(album.pluginId, album.id)).tracks,
                    })}
                    type="button"
                    onClick={() => openAlbum(album.pluginId, album.id, album)}
                    className="group min-w-0 self-start text-left"
                  >
                    <span className="flex aspect-square items-center justify-center overflow-hidden rounded-[4px] bg-soft">
                      {album.artworkUrl ? (
                        <Art src={album.artworkUrl} alt={album.title} loading="lazy" className="h-full w-full object-cover group-hover:brightness-75" />
                      ) : (
                        <Disc className="h-8 w-8 text-ink-3" strokeWidth={1.5} />
                      )}
                    </span>
                    <span className="lib-name mt-2">{album.title}</span>
                    <span className="lib-sub">{album.artists.join(', ')}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <h2 className="mb-3 text-ink">Saved artists</h2>
            {savedArtists.length === 0 ? (
              <p className="lib-empty">No saved artists yet</p>
            ) : filteredSavedArtists.length === 0 ? (
              <p className="lib-empty">No saved artists match &ldquo;{savedFilter}&rdquo;</p>
            ) : (
              <div className="lib-covers">
                {filteredSavedArtists.map((artist) => (
                  <button
                    key={`${artist.pluginId}:${artist.id}`}
                    type="button"
                    onClick={() => openArtist(artist.pluginId, artist.id, artist)}
                    className="group min-w-0 self-start text-center"
                  >
                    <span className="flex aspect-square items-center justify-center overflow-hidden rounded-full bg-soft">
                      {artist.artworkUrl ? (
                        <Art src={artist.artworkUrl} alt={artist.name} loading="lazy" className="h-full w-full object-cover group-hover:brightness-75" />
                      ) : (
                        <User className="h-8 w-8 text-ink-3" strokeWidth={1.5} />
                      )}
                    </span>
                    <span className="lib-name mt-2">{artist.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* STATS */}
      {activeTab === 'stats' && <ListeningStatsView />}
        </div>

      {/* Merge YouTube Playlists into Local Playlist Modal */}
      {mergeSources && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Merge into local playlist"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 md:items-center md:p-4"
          onClick={() => {
            if (!mergeInFlight) {
              setMergeSources(null);
            }
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="pb-safe flex max-h-[85vh] w-full flex-col overflow-hidden rounded-t-[16px] border border-line bg-canvas md:max-w-md md:rounded-[var(--r-card)]"
          >
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3.5">
              <div className="min-w-0">
                <h3 className="text-xl text-ink">
                  Merge into local playlist
                </h3>
                <p className="truncate text-sm text-ink-2">
                  {mergeSources.length === 1
                    ? `Source: ${mergeSources[0].playlist.title}`
                    : `${mergeSources.length} YouTube playlists selected`}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close merge dialog"
                disabled={mergeInFlight}
                onClick={() => setMergeSources(null)}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-ink-2 hover:bg-soft-2 hover:text-ink md:h-9 md:w-9"
              >
                <X className="h-5 w-5" strokeWidth={1.5} />
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto p-4">
              <form
                onSubmit={(e) => void handleCreateAndMerge(e)}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={mergeNewTitle}
                  onChange={(e) => setMergeNewTitle(e.target.value)}
                  placeholder="Create new local playlist & merge"
                  disabled={mergeInFlight}
                  className="lib-field flex-1"
                />
                <button
                  type="submit"
                  disabled={!mergeNewTitle.trim() || mergeInFlight}
                  className="v-btn v-btn-primary lib-btn shrink-0"
                >
                  {mergeInFlight ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} />
                  ) : (
                    <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                  )}
                  <span>Create &amp; merge</span>
                </button>
              </form>

              <div className="space-y-2">
                <p className="text-sm font-medium text-ink-2">
                  Or pick an existing local playlist (duplicates skipped):
                </p>
                {userPlaylists.length === 0 ? (
                  <p className="lib-empty">
                    No local playlists yet — create one above
                  </p>
                ) : (
                  <div>
                    {userPlaylists.map((target) => (
                      <button
                        key={target.id}
                        type="button"
                        disabled={mergeInFlight}
                        onClick={() => void handleMergeIntoTarget(target)}
                        className="lib-item w-full disabled:opacity-45"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-ink">
                            {target.title}
                          </p>
                          <p className="text-sm tabular-nums text-ink-2">
                            {target.trackCount} tracks
                          </p>
                        </div>
                        {mergeInFlight ? (
                          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-ink-2" strokeWidth={1.5} />
                        ) : (
                          <GitMerge className="h-4 w-4 shrink-0 text-ink-2" strokeWidth={1.5} />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      </div>
    </PullToRefresh>
  );
}
