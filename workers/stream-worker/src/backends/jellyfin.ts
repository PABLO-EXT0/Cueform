import {
  codecForExt,
  isLosslessContainer,
  type Env,
  type RequestedQuality,
  type StreamBackend,
  type WorkerStream,
  type WorkerTrack,
} from './types';

interface JellyfinMediaStream {
  Type?: string;
  Codec?: string;
  BitRate?: number;
}

interface JellyfinMediaSource {
  Container?: string;
  Bitrate?: number;
  MediaStreams?: JellyfinMediaStream[];
}

interface JellyfinItem {
  Id: string;
  Name?: string;
  Artists?: string[];
  AlbumArtist?: string;
  Album?: string;
  RunTimeTicks?: number;
  MediaSources?: JellyfinMediaSource[];
}

interface JellyfinSearchResponse {
  Items?: JellyfinItem[];
}

function ticksToSeconds(ticks?: number): number | undefined {
  if (!ticks || !Number.isFinite(ticks) || ticks <= 0) return undefined;
  return Math.round(ticks / 10_000_000);
}

function authHeaders(env: Env): HeadersInit {
  return {
    Authorization: `MediaBrowser Token="${env.JELLYFIN_API_KEY}"`,
    Accept: 'application/json',
  };
}

export const jellyfinBackend: StreamBackend = {
  name: 'jellyfin',

  isConfigured(env: Env): boolean {
    return Boolean(env.JELLYFIN_URL && env.JELLYFIN_API_KEY);
  },

  async search(query: string, env: Env): Promise<WorkerTrack[]> {
    if (!this.isConfigured(env)) return [];

    const base = env.JELLYFIN_URL!.replace(/\/+$/, '');
    const url = new URL(`${base}/Items`);
    if (env.JELLYFIN_USER_ID) {
      url.searchParams.set('UserId', env.JELLYFIN_USER_ID);
    }
    url.searchParams.set('IncludeItemTypes', 'Audio');
    url.searchParams.set('Recursive', 'true');
    url.searchParams.set('SearchTerm', query);
    url.searchParams.set('Limit', '10');
    url.searchParams.set('Fields', 'MediaSources');

    const res = await fetch(url.toString(), { headers: authHeaders(env) });
    if (!res.ok) {
      throw new Error(`Jellyfin search HTTP ${res.status}`);
    }

    const body = (await res.json()) as JellyfinSearchResponse;
    const items = Array.isArray(body.Items) ? body.Items : [];

    return items
      .filter((item) => Boolean(item.Id && item.Name))
      .map((item) => {
        const src = item.MediaSources?.[0];
        const container = src?.Container;
        const audioCodec = src?.MediaStreams?.find((s) => s.Type === 'Audio')?.Codec;
        return {
          id: item.Id,
          title: item.Name!,
          artist: item.Artists?.join(', ') || item.AlbumArtist || '',
          duration: ticksToSeconds(item.RunTimeTicks),
          album: item.Album,
          artworkURL: `${base}/Items/${encodeURIComponent(item.Id)}/Images/Primary?maxWidth=500`,
          lossless: isLosslessContainer(container ?? audioCodec),
        };
      });
  },

  async resolveStream(
    rawTrackId: string,
    quality: RequestedQuality,
    origin: string,
    env: Env,
  ): Promise<WorkerStream | null> {
    if (!this.isConfigured(env)) return null;

    const base = env.JELLYFIN_URL!.replace(/\/+$/, '');
    const url = new URL(`${base}/Items`);
    if (env.JELLYFIN_USER_ID) {
      url.searchParams.set('UserId', env.JELLYFIN_USER_ID);
    }
    url.searchParams.set('Ids', rawTrackId);
    url.searchParams.set('Fields', 'MediaSources');

    const res = await fetch(url.toString(), { headers: authHeaders(env) });
    if (!res.ok) return null;

    const body = (await res.json()) as JellyfinSearchResponse;
    const item = body.Items?.[0];
    if (!item?.Id) return null;

    const src = item.MediaSources?.[0];
    const container = (src?.Container || 'flac').toLowerCase();
    const audioStream = src?.MediaStreams?.find((s) => s.Type === 'Audio');
    const codecRaw = (audioStream?.Codec || container).toLowerCase();
    const lossless = quality === 'lossless' && isLosslessContainer(codecRaw || container);
    const proxyUrl = `${origin}/audio/jellyfin/${encodeURIComponent(rawTrackId)}?q=${lossless ? 'lossless' : 'high'}`;

    if (lossless) {
      const kbps = audioStream?.BitRate ? Math.round(audioStream.BitRate / 1000) : undefined;
      return {
        url: proxyUrl,
        format: container,
        quality: kbps && kbps > 500 ? `${kbps}kbps` : container,
        codec: codecForExt(codecRaw),
      };
    }

    const format = isLosslessContainer(container) ? 'm4a' : container;
    return {
      url: proxyUrl,
      format,
      quality: '320kbps',
      codec: isLosslessContainer(codecRaw) ? 'aac' : codecForExt(codecRaw),
    };
  },

  async proxyAudio(rawTrackId: string, request: Request, env: Env): Promise<Response> {
    if (!this.isConfigured(env)) {
      return new Response('Jellyfin not configured', { status: 503 });
    }

    const base = env.JELLYFIN_URL!.replace(/\/+$/, '');
    const reqUrl = new URL(request.url);
    const wantLossless = reqUrl.searchParams.get('q') !== 'high';

    const upstreamUrl = new URL(`${base}/Audio/${encodeURIComponent(rawTrackId)}/stream`);
    if (wantLossless) {
      upstreamUrl.searchParams.set('static', 'true');
    } else {
      upstreamUrl.searchParams.set('audioCodec', 'aac');
      upstreamUrl.searchParams.set('maxAudioBitRate', '320000');
      upstreamUrl.searchParams.set('container', 'm4a');
    }

    const headers = new Headers(authHeaders(env));
    const range = request.headers.get('Range');
    if (range) headers.set('Range', range);

    const upstream = await fetch(upstreamUrl.toString(), { headers });
    const outHeaders = new Headers();
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const val = upstream.headers.get(h);
      if (val) outHeaders.set(h, val);
    }
    outHeaders.set('Access-Control-Allow-Origin', '*');
    return new Response(upstream.body, {
      status: upstream.status,
      headers: outHeaders,
    });
  },
};
