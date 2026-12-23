import {
  Check,
  CheckCircle2,
  ChevronLeft,
  Disc,
  Download,
  Film,
  Gauge,
  ListPlus,
  MoreHorizontal,
  Loader2,
  Mic2,
  Moon,
  RefreshCw,
  Repeat,
  ScrollText,
  Shuffle,
  Sliders,
  Speaker,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { ActionSheet, ActionSheetItem } from '../../components/shared/ActionSheet';
import { formatStreamQualityBadge } from '../../components/shared/format';
import { LocalPlaylistPicker } from '../../components/shared/LocalPlaylistPicker';
import { PlaybackLogsModal } from '../../components/shared/PlaybackLogsModal';
import { TrackArt } from '../../components/shared/TrackArt';
import { usePlatform } from '../../hooks/usePlatform';
import { isTauriRuntime } from '../../services/tauri';
import { useDownloadStore } from '../../stores/useDownloadStore';
import { useNavigationStore } from '../../stores/useNavigationStore';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { useSettingsStore } from '../../stores/useSettingsStore';
import { mediaKey } from '../../stores/utils';
import type { SleepTimerMode, SleepTimerState } from '../../types';
import { pulse } from '../../utils/pulse';
import { useHorizon } from '../store';
import { useWide } from './SongPanel';
import './song.css';

type SheetPage = 'main' | 'sleep' | 'speed' | 'output' | 'playlist' | 'logs';

const SLEEP_OPTIONS: { label: string; mode: SleepTimerMode }[] = [
  { label: '15 min', mode: { minutes: 15 } },
  { label: '30 min', mode: { minutes: 30 } },
  { label: '45 min', mode: { minutes: 45 } },
  { label: '60 min', mode: { minutes: 60 } },
  { label: 'End of this song', mode: 'endOfTrack' },
  { label: 'Off', mode: 'off' },
];

const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

const ICON = 'h-5 w-5 text-ink-2';

/** The sleep timer's value in a row: "30 min left" while it runs. */
export function sleepValue(timer: SleepTimerState): string {
  if (timer.mode === 'off') return 'Off';
  if (timer.mode === 'endOfTrack') return 'End of this song';
  if (typeof timer.remainingSeconds === 'number' && timer.remainingSeconds > 0) {
    return `${Math.ceil(timer.remainingSeconds / 60)} min left`;
  }
  return `${timer.mode.minutes} min`;
}

export const speedValue = (speed: number): string => `${speed}×`;

const sameSleep = (a: SleepTimerMode, b: SleepTimerMode): boolean =>
  a === b || (typeof a === 'object' && typeof b === 'object' && a.minutes === b.minutes);

function BackRow({ onBack }: { onBack: () => void }) {
  return <ActionSheetItem icon={<ChevronLeft className={ICON} strokeWidth={1.6} />} label="Back" onClick={onBack} />;
}

/** The second page of the sheet for the sleep timer. */
export function SleepPage({
  timer,
  onPick,
  onBack,
}: {
  timer: SleepTimerState;
  onPick: (mode: SleepTimerMode) => void;
  onBack: () => void;
}) {
  return (
    <>
      <BackRow onBack={onBack} />
      <p className="px-4 pb-1 pt-1 text-sm tabular-nums text-ink-2">
        {timer.mode === 'off' ? 'No sleep timer set' : sleepValue(timer)}
      </p>
      {SLEEP_OPTIONS.map((option) => (
        <ActionSheetItem
          key={option.label}
          label={option.label}
          trailing={sameSleep(timer.mode, option.mode) ? <Check className="h-4 w-4 text-acc" strokeWidth={2} /> : undefined}
          onClick={() => onPick(option.mode)}
        />
      ))}
    </>
  );
}

/** The second page of the sheet for the playback speed. */
export function SpeedPage({ speed, onPick, onBack }: { speed: number; onPick: (speed: number) => void; onBack: () => void }) {
  return (
    <>
      <BackRow onBack={onBack} />
      {SPEEDS.map((option) => (
        <ActionSheetItem
          key={option}
          label={speedValue(option)}
          trailing={Math.abs(speed - option) < 0.01 ? <Check className="h-4 w-4 text-acc" strokeWidth={2} /> : undefined}
          onClick={() => onPick(option)}
        />
      ))}
    </>
  );
}

/** Everything else for the playing song: shuffle, repeat, sleep timer, speed, output, video, words, download, playlist. */
export function SongSheet({ onClose }: { onClose: () => void }) {
  const track = usePlayerStore((s) => s.playback.currentTrack);
  const stream = usePlayerStore((s) => s.playback.currentStream);
  const shuffle = usePlayerStore((s) => s.playback.shuffle);
  const repeat = usePlayerStore((s) => s.playback.repeatMode);
  const volume = usePlayerStore((s) => s.playback.volume);
  const mediaMode = usePlayerStore((s) => s.mediaMode);
  const sleepTimer = usePlayerStore((s) => s.sleepTimer);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const cycleRepeatMode = usePlayerStore((s) => s.cycleRepeatMode);
  const changeVolume = usePlayerStore((s) => s.changeVolume);
  const setMediaMode = usePlayerStore((s) => s.setMediaMode);
  const setSleepTimer = usePlayerStore((s) => s.setSleepTimer);

  const playbackSpeed = useSettingsStore((s) => s.playbackSpeed);
  const setPlaybackSpeed = useSettingsStore((s) => s.setPlaybackSpeed);
  const audioDevices = useSettingsStore((s) => s.audioDevices);
  const loadAudioOutputDevices = useSettingsStore((s) => s.loadAudioOutputDevices);
  const selectAudioOutputDevice = useSettingsStore((s) => s.selectAudioOutputDevice);
  const openEqualizer = useSettingsStore((s) => s.openEqualizer);

  const downloadItem = useDownloadStore((s) =>
    track ? s.downloadsByKey[mediaKey(track.pluginId, track.id)] : undefined,
  );
  const downloadTrack = useDownloadStore((s) => s.downloadTrack);
  const cancelDownload = useDownloadStore((s) => s.cancelDownload);

  const openPage = useHorizon((s) => s.openPage);
  const openPlace = useHorizon((s) => s.openPlace);
  const openSearch = useHorizon((s) => s.openSearch);

  const { isAndroid } = usePlatform();
  const wide = useWide();
  const [page, setPage] = useState<SheetPage>('main');
  const [devicesLoading, setDevicesLoading] = useState(false);

  // Back returns to the sheet's main page first, then closes it.
  useEffect(() => {
    const back = (event: Event) => {
      event.preventDefault();
      if (page === 'main') onClose();
      else setPage('main');
    };
    window.addEventListener('cueform:back', back);
    return () => window.removeEventListener('cueform:back', back);
  }, [page, onClose]);

  if (!track) return null;

  const artists = track.artists.join(', ');
  const quality = formatStreamQualityBadge(stream);
  const downloadStatus = downloadItem?.status;
  const downloading = downloadStatus === 'queued' || downloadStatus === 'downloading';
  const downloaded = downloadStatus === 'completed';
  const progress =
    downloadItem && downloadItem.bytesTotal > 0
      ? Math.round((downloadItem.bytesDownloaded / downloadItem.bytesTotal) * 100)
      : null;
  const video = mediaMode === 'video';
  const outputName = audioDevices.find((d) => d.isActive && !d.isDefault)?.name ?? 'Speaker';

  const refreshDevices = () => {
    if (!isTauriRuntime()) return;
    setDevicesLoading(true);
    void loadAudioOutputDevices().finally(() => setDevicesLoading(false));
  };

  const value = (text: string) => <span className="shrink-0 text-sm tabular-nums text-ink-2">{text}</span>;

  if (page === 'logs') {
    return <PlaybackLogsModal open onClose={() => setPage('main')} />;
  }
  if (page === 'playlist') {
    return <LocalPlaylistPicker track={track} onClose={onClose} />;
  }

  return (
    <ActionSheet label="Song" onClose={onClose}>
      {page === 'main' && (
        <div className="flex items-center gap-4 border-b border-ink/[0.08] px-2 pb-3">
          <TrackArt src={track.artworkUrl} alt="" className="h-14 w-14 shrink-0 rounded" iconClassName="h-5 w-5" />
          <div className="min-w-0">
            <p dir="auto" className="truncate text-base font-semibold text-ink">
              {track.title}
            </p>
            <p dir="auto" className="truncate text-sm text-ink-2">
              {artists}
            </p>
            {quality && <p className="truncate text-xs tabular-nums text-ink-3">{quality}</p>}
          </div>
        </div>
      )}

      {page === 'main' && (
        <div className="pt-2">
          {!wide && (
            <>
              <ActionSheetItem
                icon={<Shuffle className={ICON} strokeWidth={1.6} />}
                label="Shuffle"
                trailing={value(shuffle ? 'On' : 'Off')}
                onClick={() => {
                  pulse('tap');
                  void toggleShuffle();
                }}
              />
              <ActionSheetItem
                icon={<Repeat className={ICON} strokeWidth={1.6} />}
                label="Repeat"
                trailing={value(repeat === 'off' ? 'Off' : repeat === 'all' ? 'All' : 'One')}
                onClick={() => {
                  pulse('tap');
                  void cycleRepeatMode();
                }}
              />
              <div className="flex min-h-[52px] items-center gap-3 px-4">
                <button
                  type="button"
                  aria-label={volume === 0 ? 'Unmute' : 'Mute'}
                  onClick={() => void changeVolume(volume === 0 ? 0.8 : 0)}
                  className="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center"
                >
                  {volume === 0 ? (
                    <VolumeX className={ICON} strokeWidth={1.6} />
                  ) : (
                    <Volume2 className={ICON} strokeWidth={1.6} />
                  )}
                </button>
                <input
                  type="range"
                  aria-label="Volume"
                  min={0}
                  max={1}
                  step={0.01}
                  value={volume}
                  onChange={(e) => void changeVolume(Number(e.target.value))}
                  className="cueform-range h-[5px] min-w-0 flex-1"
                  style={{
                    background: `linear-gradient(to right, var(--ink) ${volume * 100}%, color-mix(in srgb, var(--ink) 16%, transparent) ${volume * 100}%)`,
                  }}
                />
                {value(String(Math.round(volume * 100)))}
              </div>
            </>
          )}
          <ActionSheetItem
            icon={<Film className={ICON} strokeWidth={1.6} />}
            label="Video"
            trailing={value(video ? 'On' : 'Off')}
            onClick={() => void setMediaMode(video ? 'song' : 'video', !video)}
          />
          <ActionSheetItem
            icon={<Mic2 className={ICON} strokeWidth={1.6} />}
            label="All the words"
            onClick={() => {
              openPage('words');
              onClose();
            }}
          />
          <ActionSheetItem
            icon={<Moon className={ICON} strokeWidth={1.6} />}
            label="Sleep timer"
            trailing={value(sleepValue(sleepTimer))}
            onClick={() => setPage('sleep')}
          />
          <ActionSheetItem
            icon={<Gauge className={ICON} strokeWidth={1.6} />}
            label="Speed"
            trailing={value(speedValue(playbackSpeed))}
            onClick={() => setPage('speed')}
          />
          <ActionSheetItem
            icon={<Speaker className={ICON} strokeWidth={1.6} />}
            label="Sound output"
            trailing={value(outputName)}
            onClick={() => {
              setPage('output');
              refreshDevices();
            }}
          />
          <ActionSheetItem
            icon={<Sliders className={ICON} strokeWidth={1.6} />}
            label="Equalizer"
            onClick={() => {
              if (isAndroid) void openEqualizer();
              else openPage('sound');
              onClose();
            }}
          />
          <ActionSheetItem
            icon={
              downloading ? (
                <Loader2 className="h-5 w-5 animate-spin text-acc" strokeWidth={1.6} />
              ) : downloaded ? (
                <CheckCircle2 className="h-5 w-5 text-ok" strokeWidth={1.6} />
              ) : (
                <Download className={ICON} strokeWidth={1.6} />
              )
            }
            label={downloading ? 'Cancel download' : downloaded ? 'Downloaded' : 'Download'}
            trailing={downloading && progress !== null ? value(`${progress}%`) : undefined}
            onClick={() => {
              if (downloading) void cancelDownload(track.pluginId, track.id);
              else if (!downloaded) void downloadTrack(track);
            }}
          />
          <ActionSheetItem
            icon={<ListPlus className={ICON} strokeWidth={1.6} />}
            label="Add to a playlist"
            onClick={() => {
              pulse('sheet');
              setPage('playlist');
            }}
          />
          {track.albumId && (
            <ActionSheetItem
              icon={<Disc className={ICON} strokeWidth={1.6} />}
              label="Go to the album"
              onClick={() => {
                openPlace({ kind: 'album', pluginId: track.pluginId, albumId: track.albumId ?? '' });
                onClose();
              }}
            />
          )}
          {track.artists[0] && (
            <ActionSheetItem
              icon={<User className={ICON} strokeWidth={1.6} />}
              label="Go to the artist"
              onClick={() => {
                openSearch(track.artists[0]);
                onClose();
              }}
            />
          )}
          <ActionSheetItem
            icon={<ScrollText className={ICON} strokeWidth={1.6} />}
            label="Playback logs"
            onClick={() => setPage('logs')}
          />
          <ActionSheetItem
            icon={<MoreHorizontal className={ICON} strokeWidth={1.6} />}
            label="More for this song"
            onClick={() => {
              onClose();
              // The queue place too, so that "Play now" keeps to this copy of a repeated song.
              useNavigationStore.getState().openContextMenu(track, usePlayerStore.getState().playback.queueIndex);
            }}
          />
        </div>
      )}

      {page === 'sleep' && (
        <SleepPage
          timer={sleepTimer}
          onPick={(mode) => {
            void setSleepTimer(mode);
            setPage('main');
          }}
          onBack={() => setPage('main')}
        />
      )}

      {page === 'speed' && (
        <SpeedPage
          speed={playbackSpeed}
          onPick={(speed) => {
            void setPlaybackSpeed(speed);
            setPage('main');
          }}
          onBack={() => setPage('main')}
        />
      )}

      {page === 'output' && (
        <>
          <BackRow onBack={() => setPage('main')} />
          <ActionSheetItem
            icon={<RefreshCw className={`${ICON} ${devicesLoading ? 'animate-spin' : ''}`} strokeWidth={1.6} />}
            label="Refresh devices"
            onClick={refreshDevices}
          />
          <ActionSheetItem
            label="System default"
            onClick={() => void selectAudioOutputDevice(null)}
            trailing={
              !audioDevices.some((d) => d.isActive && !d.isDefault) ? (
                <Check className="h-4 w-4 text-acc" strokeWidth={2} />
              ) : undefined
            }
          />
          {audioDevices.map((device) => (
            <ActionSheetItem
              key={device.id}
              label={`${device.name} (${device.kind})`}
              onClick={() => void selectAudioOutputDevice(device.id)}
              trailing={device.isActive ? <Check className="h-4 w-4 text-acc" strokeWidth={2} /> : undefined}
            />
          ))}
        </>
      )}
    </ActionSheet>
  );
}
