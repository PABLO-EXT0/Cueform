import { useQuery } from '@tanstack/react-query';
import {
  Disc,
  Music2,
  RefreshCw,
  User,
} from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { getListeningStats, isTauriRuntime } from '../../services/tauri';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { toErrorMessage } from '../../stores/utils';
import type { ListeningStats, ListeningStatsPeriod } from '../../types';
import { Art } from './Art';

const PERIOD_OPTIONS: { id: ListeningStatsPeriod; label: string }[] = [
  { id: '7d', label: '7 days' },
  { id: '30d', label: '30 days' },
  { id: '1y', label: 'This year' },
  { id: 'all', label: 'All time' },
];

function formatListeningDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) {
    return '0m';
  }
  const totalMinutes = Math.floor(ms / 60_000);
  if (totalMinutes < 1) {
    return '< 1m';
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) {
    return `${minutes}m`;
  }
  return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
}

function formatHourLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

/** Plays per hour of the day in this device's time zone, from Unix seconds. */
export function localHourlyPlays(playTimes: number[]): number[] {
  const hours = new Array<number>(24).fill(0);
  for (const time of playTimes) {
    hours[new Date(time * 1000).getHours()] += 1;
  }
  return hours;
}

/** Personal listening statistics, from the local play history. */
export function ListeningStatsView() {
  const inTauri = isTauriRuntime();
  const play = usePlayerStore((s) => s.play);
  const openAlbum = useNavigationStore((s) => s.openAlbum);

  const [period, setPeriod] = useState<ListeningStatsPeriod>('30d');

  const statsQuery = useQuery<ListeningStats>({
    queryKey: ['listeningStats', period],
    queryFn: () => getListeningStats(period),
    enabled: inTauri,
  });

  const stats = statsQuery.data;
  const hourly = useMemo(() => localHourlyPlays(stats?.playTimes ?? []), [stats?.playTimes]);

  const maxHourlyPlays = useMemo(
    () => hourly.reduce((max, count) => Math.max(max, count), 0),
    [hourly],
  );

  const peakHour = useMemo(() => {
    if (maxHourlyPlays === 0) {
      return null;
    }
    return hourly.findIndex((count) => count === maxHourlyPlays);
  }, [hourly, maxHourlyPlays]);

  const maxTrackPlays = useMemo(
    () =>
      (stats?.topTracks ?? []).reduce(
        (max, item) => Math.max(max, item.playCount),
        0,
      ),
    [stats?.topTracks],
  );

  const maxArtistPlays = useMemo(
    () =>
      (stats?.topArtists ?? []).reduce(
        (max, item) => Math.max(max, item.playCount),
        0,
      ),
    [stats?.topArtists],
  );

  const maxAlbumPlays = useMemo(
    () =>
      (stats?.topAlbums ?? []).reduce(
        (max, item) => Math.max(max, item.playCount),
        0,
      ),
    [stats?.topAlbums],
  );

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Stats period" className="seg flex-wrap bg-soft">
          {PERIOD_OPTIONS.map((option) => (
            <button key={option.id} type="button" aria-pressed={period === option.id} onClick={() => setPeriod(option.id)}>
              {option.label}
            </button>
          ))}
        </div>

        {inTauri && (
          <button
            type="button"
            aria-label="Refresh listening stats"
            disabled={statsQuery.isFetching}
            onClick={() => void statsQuery.refetch()}
            className="flex h-11 w-11 items-center justify-center rounded-[6px] text-ink-2 hover:bg-soft hover:text-ink disabled:opacity-45 md:h-9 md:w-9"
          >
            <RefreshCw className={`h-[18px] w-[18px] ${statsQuery.isFetching ? 'animate-spin' : ''}`} strokeWidth={1.8} />
          </button>
        )}
      </div>

      {!inTauri ? (
        <Notice title="Listening stats require native SQLite storage">
          Launch the Tauri desktop or Android app to view your playback history
        </Notice>
      ) : statsQuery.isLoading ? (
        <div className="space-y-4" role="status" aria-label="Loading">
          <div className="sk h-16 rounded-[4px]" />
          <div className="sk h-36 rounded-[4px]" />
        </div>
      ) : statsQuery.isError ? (
        <p className="text-sm text-bad">{toErrorMessage(statsQuery.error)}</p>
      ) : !stats || stats.totalPlays === 0 ? (
        <Notice title="No plays recorded in this period">
          Listen to some music to see your top artists, albums and listening hours
        </Notice>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-5 lg:flex lg:justify-between">
            <Figure label="listened" value={formatListeningDuration(stats.totalListeningMs)} />
            <Figure label={stats.totalPlays === 1 ? 'play' : 'plays'} value={stats.totalPlays.toLocaleString()} />
            <Figure label={stats.uniqueTracks === 1 ? 'different song' : 'different songs'} value={stats.uniqueTracks.toLocaleString()} />
            <Figure label="in a row" value={`${stats.activeStreakDays} ${stats.activeStreakDays === 1 ? 'day' : 'days'}`} />
          </dl>

          <div>
            <h2 className="text-ink">
              {peakHour === null ? 'Plays by hour' : `You listen most around ${formatHourLabel(peakHour)}`}
            </h2>
            {peakHour !== null && (
              <p className="mt-1 text-sm tabular-nums text-ink-2">
                {maxHourlyPlays} {maxHourlyPlays === 1 ? 'play' : 'plays'} in that hour
              </p>
            )}
            <div className="mt-3 flex h-32 items-end gap-1">
              {hourly.map((count, hour) => (
                <div
                  key={hour}
                  title={`${formatHourLabel(hour)}, ${count} ${count === 1 ? 'play' : 'plays'}`}
                  style={{ height: count === 0 || maxHourlyPlays === 0 ? 2 : `${Math.max(6, (count / maxHourlyPlays) * 100)}%` }}
                  className={`min-w-0 flex-1 rounded-t-[2px] ${
                    count === 0 ? 'bg-line' : count === maxHourlyPlays ? 'bg-acc' : 'bg-ink'
                  }`}
                />
              ))}
            </div>
            <div className="mt-1.5 flex justify-between text-xs tabular-nums text-ink-2">
              <span>00:00</span>
              <span>06:00</span>
              <span>12:00</span>
              <span>18:00</span>
              <span>23:00</span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-x-9 gap-y-6 lg:grid-cols-2">
            <Ranking title="Top songs" empty="No track data yet">
              {stats.topTracks.map((item, idx) => (
                <RankRow
                  key={`${item.track.pluginId}:${item.track.id}:${idx}`}
                  title={item.track.title}
                  subtitle={item.track.artists.join(', ')}
                  artworkUrl={item.track.artworkUrl}
                  Fallback={Music2}
                  plays={item.playCount}
                  share={item.playCount / maxTrackPlays}
                  onClick={() => void play(item.track, stats.topTracks.map((t) => t.track))}
                />
              ))}
            </Ranking>

            <Ranking title="Top artists" empty="No artist data yet">
              {stats.topArtists.map((artist, idx) => (
                <RankRow
                  key={`${artist.name}-${idx}`}
                  title={artist.name}
                  subtitle={formatListeningDuration(artist.totalMs)}
                  artworkUrl={artist.artworkUrl}
                  Fallback={User}
                  plays={artist.playCount}
                  share={artist.playCount / maxArtistPlays}
                />
              ))}
            </Ranking>

            <Ranking title="Top albums" empty="No album data yet">
              {stats.topAlbums.map((album, idx) => (
                <RankRow
                  key={`${album.title}-${idx}`}
                  title={album.title}
                  subtitle={album.artists.join(', ') || 'Unknown artist'}
                  artworkUrl={album.artworkUrl}
                  Fallback={Disc}
                  plays={album.playCount}
                  share={album.playCount / maxAlbumPlays}
                  onClick={
                    album.pluginId && album.albumId
                      ? () =>
                          openAlbum(album.pluginId!, album.albumId!, {
                            id: album.albumId!,
                            pluginId: album.pluginId!,
                            title: album.title,
                            artists: album.artists,
                            artworkUrl: album.artworkUrl,
                          })
                      : undefined
                  }
                />
              ))}
            </Ranking>
          </div>
        </>
      )}
    </section>
  );
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="py-6">
      <p className="text-base font-semibold text-ink">{title}</p>
      <p className="mt-1 text-sm text-ink-2">{children}</p>
    </div>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col-reverse">
      <dt className="text-base text-ink-2">{label}</dt>
      <dd className="cond text-[clamp(36px,4vw,46px)] leading-none tabular-nums text-ink">{value}</dd>
    </div>
  );
}

function Ranking({ title, empty, children }: { title: string; empty: string; children: ReactNode[] }) {
  return (
    <div className="min-w-0">
      <h2 className="mb-2 text-ink">{title}</h2>
      {children.length === 0 ? <p className="py-4 text-sm text-ink-2">{empty}</p> : <ul>{children}</ul>}
    </div>
  );
}

function RankRow({
  title,
  subtitle,
  artworkUrl,
  Fallback,
  plays,
  share,
  onClick,
}: {
  title: string;
  subtitle: string;
  artworkUrl?: string;
  Fallback: typeof Disc;
  plays: number;
  /** Plays relative to the first place, 0 to 1. */
  share: number;
  onClick?: () => void;
}) {
  const body = (
    <>
      <span className="flex items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-[3px] bg-soft">
          {artworkUrl ? (
            <Art src={artworkUrl} alt={title} loading="lazy" className="h-full w-full object-cover" />
          ) : (
            <Fallback className="h-4 w-4 text-ink-3" strokeWidth={1.5} />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base font-semibold text-ink">{title}</span>
          <span className="block truncate text-sm tabular-nums text-ink-2">{subtitle}</span>
        </span>
        <span className="shrink-0 text-sm tabular-nums text-ink-2">
          {plays} {plays === 1 ? 'play' : 'plays'}
        </span>
      </span>
      <span className="mt-1.5 block h-[5px] bg-ink" style={{ width: `${Math.max(4, share * 100)}%` }} />
    </>
  );
  return (
    <li className="border-t border-line">
      {onClick ? (
        <button type="button" onClick={onClick} className="block w-full py-2 text-left hover:bg-soft">
          {body}
        </button>
      ) : (
        <div className="py-2">{body}</div>
      )}
    </li>
  );
}
