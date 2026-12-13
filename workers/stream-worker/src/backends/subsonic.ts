import {
  codecForExt,
  isLosslessContainer,
  type Env,
  type RequestedQuality,
  type StreamBackend,
  type WorkerStream,
  type WorkerTrack,
} from './types';

interface SubsonicSong {
  id: string;
  title?: string;
  artist?: string;
  album?: string;
  duration?: number;
  suffix?: string;
  bitRate?: number;
  contentType?: string;
  coverArt?: string;
}

interface SubsonicResponse {
  'subsonic-response'?: {
    status?: string;
    searchResult3?: {
      song?: SubsonicSong[];
    };
    song?: SubsonicSong;
  };
}

/** Pure TypeScript RFC 1321 MD5 digest returning lowercase hex for Subsonic token auth. */
export function md5Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLen >>> 0, true);
  view.setUint32(paddedLen - 4, Math.floor(bitLen / 0x100000000), true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const k = Array.from({ length: 64 }, (_, i) =>
    Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000),
  );

  const rotl = (x: number, n: number) => (x << n) | (x >>> (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    const M = Array.from({ length: 16 }, (_, j) => view.getUint32(offset + j * 4, true));
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let i = 0; i < 64; i++) {
      let F: number;
      let g: number;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      F = (F + A + k[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      B = (B + rotl(F, s[i])) >>> 0;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  return [a0, b0, c0, d0]
    .map((word) => {
      let hex = '';
      for (let i = 0; i < 4; i++) {
        hex += ((word >>> (i * 8)) & 0xff).toString(16).padStart(2, '0');
      }
      return hex;
    })
    .join('');
}

function buildSubsonicUrl(env: Env, endpoint: string, extra: Record<string, string>): string {
  const base = env.SUBSONIC_URL!.replace(/\/+$/, '');
  const salt = Math.random().toString(36).slice(2, 10);
  const token = md5Hex(`${env.SUBSONIC_PASSWORD}${salt}`);

  const url = new URL(`${base}/rest/${endpoint}`);
  url.searchParams.set('u', env.SUBSONIC_USER!);
  url.searchParams.set('t', token);
  url.searchParams.set('s', salt);
  url.searchParams.set('v', '1.16.1');
  url.searchParams.set('c', 'vesper');
  url.searchParams.set('f', 'json');
  for (const [k, v] of Object.entries(extra)) {
    url.searchParams.set(k, v);
  }
  return url.toString();
}

export const subsonicBackend: StreamBackend = {
  name: 'subsonic',

  isConfigured(env: Env): boolean {
    return Boolean(env.SUBSONIC_URL && env.SUBSONIC_USER && env.SUBSONIC_PASSWORD);
  },

  async search(query: string, env: Env): Promise<WorkerTrack[]> {
    if (!this.isConfigured(env)) return [];

    const url = buildSubsonicUrl(env, 'search3.view', {
      query,
      songCount: '10',
      artistCount: '0',
      albumCount: '0',
    });
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Subsonic search HTTP ${res.status}`);
    }

    const body = (await res.json()) as SubsonicResponse;
    const songs = body['subsonic-response']?.searchResult3?.song ?? [];
    return songs
      .filter((song) => {
        if (!song.id || !song.title) return false;
        const isLossless = isLosslessContainer(song.suffix ?? song.contentType);
        const isHighBitrate = typeof song.bitRate === 'number' && song.bitRate >= 300;
        return isLossless || isHighBitrate;
      })
      .map((song) => ({
        id: song.id,
        title: song.title!,
        artist: song.artist ?? '',
        duration: typeof song.duration === 'number' && song.duration > 0 ? song.duration : undefined,
        album: song.album,
        lossless: isLosslessContainer(song.suffix ?? song.contentType),
      }));
  },

  async resolveStream(
    rawTrackId: string,
    quality: RequestedQuality,
    origin: string,
    env: Env,
  ): Promise<WorkerStream | null> {
    if (!this.isConfigured(env)) return null;

    const infoUrl = buildSubsonicUrl(env, 'getSong.view', { id: rawTrackId });
    const res = await fetch(infoUrl);
    if (!res.ok) return null;

    const body = (await res.json()) as SubsonicResponse;
    const song = body['subsonic-response']?.song;
    if (!song?.id) return null;

    const ext = (song.suffix || 'flac').toLowerCase();
    const lossless = quality === 'lossless' && isLosslessContainer(ext);
    const proxyUrl = `${origin}/audio/subsonic/${encodeURIComponent(rawTrackId)}?q=${lossless ? 'lossless' : 'high'}`;

    if (lossless) {
      return {
        url: proxyUrl,
        format: ext,
        quality: song.bitRate && song.bitRate > 500 ? `${song.bitRate}kbps` : ext,
        codec: codecForExt(ext),
      };
    }

    const bitrate = song.bitRate && song.bitRate <= 320 ? song.bitRate : 320;
    const format = isLosslessContainer(ext) ? 'mp3' : ext;
    return {
      url: proxyUrl,
      format,
      quality: `${bitrate}kbps`,
      codec: codecForExt(format),
    };
  },

  async proxyAudio(rawTrackId: string, request: Request, env: Env): Promise<Response> {
    if (!this.isConfigured(env)) {
      return new Response('Subsonic not configured', { status: 503 });
    }
    const reqUrl = new URL(request.url);
    const wantLossless = reqUrl.searchParams.get('q') !== 'high';
    const upstreamParams: Record<string, string> = wantLossless
      ? { id: rawTrackId, format: 'raw' }
      : { id: rawTrackId, maxBitRate: '320' };

    const upstreamUrl = buildSubsonicUrl(env, 'stream.view', upstreamParams);
    const headers = new Headers();
    const range = request.headers.get('Range');
    if (range) headers.set('Range', range);

    const upstream = await fetch(upstreamUrl, { headers });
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
