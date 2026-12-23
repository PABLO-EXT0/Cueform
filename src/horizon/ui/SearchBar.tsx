import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { getSearchSuggestions, isTauriRuntime } from '../../services/tauri';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { usePluginStore } from '../../stores/usePluginStore';
import { usePlace } from '../data/usePlace';
import { useHorizon } from '../store';
import { useLayer } from './SceneContext';
import './land.css';

const PENDING_SEARCH_KEY = 'cueform:pendingSearch';
const RECENT_LIMIT = 10;
/** A search is remembered once its results have been on screen this long. */
const RECORD_MS = 1500;

export interface SearchRowProps {
  /** Words to fill the field with: recent searches, or suggestions while typing. */
  items: string[];
  /** Results are there: offers the list page. */
  list: boolean;
  /** The catalog is being asked. */
  looking: boolean;
  /** The catalog could not be asked; what you own is still there. */
  trouble?: boolean;
  onPick: (text: string) => void;
  onList: () => void;
  /** Given for recent searches only. */
  onForget?: () => void;
}

/** The row under the search field. */
export function SearchRow({ items, list, looking, trouble, onPick, onList, onForget }: SearchRowProps) {
  return (
    <div className="hz-search-row">
      {list && (
        <button type="button" onClick={onList}>
          See as a list
        </button>
      )}
      {items.map((text) => (
        <button key={text} type="button" dir="auto" onClick={() => onPick(text)}>
          {text}
        </button>
      ))}
      {onForget && items.length > 0 && (
        <button type="button" onClick={onForget}>
          Forget these
        </button>
      )}
      {looking && <span className="hz-looking">Looking</span>}
      {trouble && !looking && <span className="hz-looking">The catalog did not answer</span>}
    </div>
  );
}

/** Old code asks for a search with `cueform:search` or a pending entry in sessionStorage; both open the land's search. */
export function useOldSearches(): void {
  const openSearch = useHorizon((s) => s.openSearch);
  useEffect(() => {
    try {
      const pending = sessionStorage.getItem(PENDING_SEARCH_KEY);
      if (pending) {
        sessionStorage.removeItem(PENDING_SEARCH_KEY);
        const { query } = JSON.parse(pending) as { query?: string };
        if (query?.trim()) openSearch(query.trim());
      }
    } catch {
      // Ignore storage that is closed or holds something else.
    }
    const onSearch = (event: Event) => {
      const query = (event as CustomEvent<{ query?: string }>).detail?.query;
      if (query?.trim()) openSearch(query.trim());
    };
    window.addEventListener('cueform:search', onSearch);
    return () => window.removeEventListener('cueform:search', onSearch);
  }, [openSearch]);
}

/** The search field that takes the first line, with earlier searches and suggestions under it. */
export function SearchBar() {
  const searching = useHorizon((s) => s.searching);
  const query = useHorizon((s) => s.query);
  const setQuery = useHorizon((s) => s.setQuery);
  const closeSearch = useHorizon((s) => s.closeSearch);
  const openPage = useHorizon((s) => s.openPage);
  const place = usePlace();
  const layer = useLayer('top');
  const history = useLibraryStore((s) => s.searchHistory);
  const recordSearch = useLibraryStore((s) => s.recordSearch);
  const clearSearchHistory = useLibraryStore((s) => s.clearSearchHistory);
  const pluginId = usePluginStore((s) => s.activeCatalogPluginId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [asked, setAsked] = useState('');

  const typed = query.trim();

  useEffect(() => {
    if (searching) inputRef.current?.focus({ preventScroll: true });
  }, [searching]);

  useEffect(() => {
    const timer = setTimeout(() => setAsked(typed), 200);
    return () => clearTimeout(timer);
  }, [typed]);

  const found = typed !== '' && !place.loading && !place.error && place.entries.length > 0;
  useEffect(() => {
    if (!found) return;
    const timer = setTimeout(() => void recordSearch(typed), RECORD_MS);
    return () => clearTimeout(timer);
  }, [found, typed, recordSearch]);

  const suggestions = useQuery({
    queryKey: ['searchSuggestions', pluginId, asked],
    queryFn: () => getSearchSuggestions(pluginId, asked),
    enabled: searching && isTauriRuntime() && Boolean(pluginId) && asked.length > 0,
  });

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    inputRef.current?.blur();
    if (typed) void recordSearch(typed);
  };

  const onList = () => {
    try {
      sessionStorage.setItem(PENDING_SEARCH_KEY, JSON.stringify({ query: typed, searchType: 'all' }));
    } catch {
      // The list opens without the query when storage is closed.
    }
    openPage('searchList');
  };

  const items = !typed ? history.slice(0, RECENT_LIMIT) : focused ? (suggestions.data ?? []) : [];

  return (
    <div ref={layer} role="search" className="hz-search" hidden={!searching}>
      <div className="hz-seek">
        <input
          ref={inputRef}
          type="search"
          className="hz-seek-input"
          aria-label="Search songs, artists and albums"
          placeholder="Song, artist or album"
          enterKeyHint="search"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={onKeyDown}
        />
        <button type="button" className="hz-tool" aria-label="Close search" onClick={() => closeSearch()}>
          <X size={22} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </div>
      <SearchRow
        items={items}
        list={Boolean(typed) && !place.loading && place.entries.length > 0}
        looking={Boolean(typed) && place.loading}
        trouble={Boolean(typed) && place.error !== undefined && place.entries.length > 0}
        onPick={setQuery}
        onList={onList}
        onForget={!typed && history.length > 0 ? () => void clearSearchHistory() : undefined}
      />
    </div>
  );
}
