import { desEcbDecryptBase64 } from './des';
import type { Env, RequestedQuality, StreamBackend, WorkerStream, WorkerTrack } from './types';

const SAAVN_API = 'https://www.jiosaavn.com/api.php';
const SAAVN_DES_KEY = '38346591';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface SaavnMoreInfo {
  duration?: string | number;
  encrypted_media_url?: string;
  album?: string;
  vlink?: string;
  '320kbps'?: string | boolean;
  artistMap?: {
    primary_artists?: Array<{ name?: string }>;
    artists?: Array<{ name?: string }>;
  };
}

interface SaavnRawTrack {
  id?: string;
  title?: string;
  song?: string;
  subtitle?: string;
  image?: string;
  duration?: string | number;
  primary_artists?: string;
  singers?: string;
  album?: string;
  encrypted_media_url?: string;
  more_info?: SaavnMoreInfo;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function upgradeArtwork(url?: string): string | undefined {
  if (!url) return undefined;
  return url.replace(/^http:\/\//, 'https://').replace(/(?:50x50|150x150)\./, '500x500.');
}

function parseArtist(raw: SaavnRawTrack): string {
  const fromPrimary = raw.primary_artists || raw.singers;
  if (fromPrimary) return decodeHtmlEntities(fromPrimary);

  const mapped = raw.more_info?.artistMap?.primary_artists
    ?.map((a) => a.name)
    .filter((n): n is string => Boolean(n));
  if (mapped && mapped.length > 0) {
    return decodeHtmlEntities(mapped.join(', '));
  }

  if (raw.subtitle) {
    const firstPart = raw.subtitle.split(' - ')[0];
    if (firstPart) return decodeHtmlEntities(firstPart);
  }
  return '';
}

function parseDurationSeconds(raw: SaavnRawTrack): number | undefined {
  const candidate = raw.more_info?.duration ?? raw.duration;
  const parsed = typeof candidate === 'number' ? candidate : Number(candidate);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : undefined;
}

export function decryptSaavnMediaUrl(encryptedUrl: string, bitrateKbps: 320 | 160 | 96 = 320): string {
  const decoded = desEcbDecryptBase64(encryptedUrl, SAAVN_DES_KEY)
    .replace(/^http:\/\//, 'https://');
  return decoded.replace(/_(96|160|320)\.mp4/, `_${bitrateKbps}.mp4`);
}

async function fetchSaavnJson<T>(params: Record<string, string>): Promise<T> {
  const url = new URL(SAAVN_API);
  url.searchParams.set('_format', 'json');
  url.searchParams.set('_marker', '0');
  url.searchParams.set('cc', 'in');
  url.searchParams.set('ctx', 'web6dot0');
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }

  const res = await fetch(url.toString(), {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    throw new Error(`Saavn HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export const saavnBackend: StreamBackend = {
  name: 'saavn',

  isConfigured(_env: Env): boolean {
    return true;
  },

  async search(query: string): Promise<WorkerTrack[]> {
    const data = await fetchSaavnJson<{ results?: SaavnRawTrack[] }>({
      __call: 'search.getResults',
      q: query,
      p: '1',
      n: '10',
      api_version: '4',
    });

    const items = Array.isArray(data.results) ? data.results : [];
    const tracks: WorkerTrack[] = [];

    for (const raw of items) {
      if (!raw.id) continue;
      const title = decodeHtmlEntities(raw.title ?? raw.song ?? '');
      if (!title) continue;
      tracks.push({
        id: raw.id,
        title,
        artist: parseArtist(raw),
        duration: parseDurationSeconds(raw),
        artworkURL: upgradeArtwork(raw.image),
        album: raw.more_info?.album
          ? decodeHtmlEntities(raw.more_info.album)
          : raw.album
            ? decodeHtmlEntities(raw.album)
            : undefined,
        lossless: false,
      });
    }
    return tracks;
  },

  async resolveStream(rawTrackId: string, quality: RequestedQuality): Promise<WorkerStream | null> {
    const data = await fetchSaavnJson<{ songs?: SaavnRawTrack[] }>({
      __call: 'song.getDetails',
      pids: rawTrackId,
      api_version: '4',
    });

    const song = Array.isArray(data.songs) ? data.songs[0] : undefined;
    const encrypted = song?.more_info?.encrypted_media_url ?? song?.encrypted_media_url;
    if (!encrypted) return null;

    const targetBitrate: 320 | 160 = quality === 'high' || quality === 'lossless' ? 320 : 160;
    const streamUrl = decryptSaavnMediaUrl(encrypted, targetBitrate);
    return {
      url: streamUrl,
      format: 'm4a',
      quality: `${targetBitrate}kbps`,
      codec: 'aac',
    };
  },
};
