import {
  codecForExt,
  isLosslessContainer,
  mimeForAudioExt,
  type Env,
  type RequestedQuality,
  type StreamBackend,
  type WorkerStream,
  type WorkerTrack,
} from './types';

interface R2IndexEntry {
  key: string;
  title: string;
  artist?: string;
  album?: string;
  duration?: number;
  artworkURL?: string;
}

const SUPPORTED_AUDIO_EXTS = new Set(['flac', 'alac', 'm4a', 'mp3', 'ogg', 'opus', 'wav']);

function extractExt(key: string): string {
  const idx = key.lastIndexOf('.');
  return idx >= 0 ? key.slice(idx + 1).toLowerCase() : '';
}

function parseFilenameMetadata(key: string): { artist: string; title: string; album?: string } {
  const segments = key.split('/').filter(Boolean);
  const filename = segments[segments.length - 1] ?? key;
  const stem = filename.replace(/\.[^.]+$/, '').trim();
  const dashIdx = stem.indexOf(' - ');
  if (dashIdx > 0) {
    return {
      artist: stem.slice(0, dashIdx).trim(),
      title: stem.slice(dashIdx + 3).trim(),
      album: segments.length >= 3 ? segments[segments.length - 2] : undefined,
    };
  }
  return {
    artist: segments.length >= 2 ? segments[0] : '',
    title: stem,
    album: segments.length >= 3 ? segments[1] : undefined,
  };
}

function encodeR2Key(key: string): string {
  const bytes = new TextEncoder().encode(key);
  let bin = '';
  for (const b of bytes) {
    bin += String.fromCharCode(b);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeR2Key(encoded: string): string {
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const mod = padded.length % 4;
  const b64 = mod ? padded + '='.repeat(4 - mod) : padded;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function parseByteRange(header: string | null, totalSize: number): { offset: number; length: number } | null {
  if (!header) return null;
  const match = /^bytes=(\d+)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= totalSize) {
    return null;
  }
  return { offset: start, length: end - start + 1 };
}

export const r2Backend: StreamBackend = {
  name: 'r2',

  isConfigured(env: Env): boolean {
    return Boolean(env.AUDIO_BUCKET);
  },

  async search(query: string, env: Env): Promise<WorkerTrack[]> {
    const bucket = env.AUDIO_BUCKET;
    if (!bucket) return [];

    const qTokens = query
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length > 0);
    if (qTokens.length === 0) return [];

    // 1. Prefer an optional curated `index.json` in the R2 bucket for instant rich metadata search.
    const indexObj = await bucket.get('index.json');
    if (indexObj) {
      const entries = (await indexObj.json()) as R2IndexEntry[];
      if (Array.isArray(entries)) {
        return entries
          .filter((entry) => {
            const hay = `${entry.title} ${entry.artist ?? ''} ${entry.album ?? ''}`.toLowerCase();
            return qTokens.every((tok) => hay.includes(tok));
          })
          .slice(0, 10)
          .map((entry) => ({
            id: encodeR2Key(entry.key),
            title: entry.title,
            artist: entry.artist ?? '',
            album: entry.album,
            duration: entry.duration,
            artworkURL: entry.artworkURL,
            lossless: isLosslessContainer(extractExt(entry.key)),
          }));
      }
    }

    // 2. Fallback: scan object keys (supports buckets without `index.json`, up to 1000 objects).
    const listing = await bucket.list({ limit: 1000 });
    const matches: WorkerTrack[] = [];
    for (const obj of listing.objects) {
      const ext = extractExt(obj.key);
      if (!SUPPORTED_AUDIO_EXTS.has(ext)) continue;

      const parsed = parseFilenameMetadata(obj.key);
      const hay = `${parsed.title} ${parsed.artist} ${parsed.album ?? ''}`.toLowerCase();
      if (!qTokens.every((tok) => hay.includes(tok))) continue;

      matches.push({
        id: encodeR2Key(obj.key),
        title: parsed.title,
        artist: parsed.artist,
        album: parsed.album,
        lossless: isLosslessContainer(ext),
      });
      if (matches.length >= 10) break;
    }

    return matches;
  },

  async resolveStream(
    rawTrackId: string,
    _quality: RequestedQuality,
    origin: string,
    env: Env,
  ): Promise<WorkerStream | null> {
    const bucket = env.AUDIO_BUCKET;
    if (!bucket) return null;

    let key: string;
    try {
      key = decodeR2Key(rawTrackId);
    } catch {
      return null;
    }

    const head = await bucket.head(key);
    if (!head) return null;

    const ext = extractExt(key) || 'flac';
    const lossless = isLosslessContainer(ext);
    return {
      url: `${origin}/audio/r2/${encodeURIComponent(rawTrackId)}`,
      format: ext,
      quality: lossless ? ext : '320kbps',
      codec: codecForExt(ext),
    };
  },

  async proxyAudio(rawTrackId: string, request: Request, env: Env): Promise<Response> {
    const bucket = env.AUDIO_BUCKET;
    if (!bucket) {
      return new Response('R2 bucket not bound', { status: 503 });
    }

    let key: string;
    try {
      key = decodeR2Key(rawTrackId);
    } catch {
      return new Response('Invalid track key', { status: 400 });
    }

    const head = await bucket.head(key);
    if (!head) {
      return new Response('Audio object not found', { status: 404 });
    }

    const ext = extractExt(key);
    const contentType = head.httpMetadata?.contentType || mimeForAudioExt(ext);
    const byteRange = parseByteRange(request.headers.get('Range'), head.size);

    const obj = byteRange
      ? await bucket.get(key, { range: byteRange })
      : await bucket.get(key);

    if (!obj || !('body' in obj)) {
      return new Response('Audio object not found', { status: 404 });
    }

    const headers = new Headers();
    headers.set('Content-Type', contentType);
    headers.set('Accept-Ranges', 'bytes');
    headers.set('Access-Control-Allow-Origin', '*');

    if (byteRange) {
      headers.set('Content-Length', String(byteRange.length));
      headers.set(
        'Content-Range',
        `bytes ${byteRange.offset}-${byteRange.offset + byteRange.length - 1}/${head.size}`,
      );
      return new Response(obj.body, { status: 206, headers });
    }

    headers.set('Content-Length', String(head.size));
    return new Response(obj.body, { status: 200, headers });
  },
};
