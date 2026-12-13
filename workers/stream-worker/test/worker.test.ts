import { afterEach, describe, expect, it, vi } from 'vitest';
import { desEcbDecryptBase64, desEcbEncrypt } from '../src/backends/des';
import { decryptSaavnMediaUrl } from '../src/backends/saavn';
import { md5Hex } from '../src/backends/subsonic';
import type { Env } from '../src/backends/types';
import { handleRequest } from '../src/index';

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('DES-ECB & Saavn URL decryption', () => {
  it('round-trips arbitrary URLs and rewrites 320 kbps suffix', () => {
    const original = 'http://aac.saavncdn.com/341/abcdef123456_96.mp4';
    const cipherBytes = desEcbEncrypt(new TextEncoder().encode(original), '38346591');
    const b64 = bytesToBase64(cipherBytes);

    expect(desEcbDecryptBase64(b64, '38346591')).toBe(original);
    expect(decryptSaavnMediaUrl(b64, 320)).toBe(
      'https://aac.saavncdn.com/341/abcdef123456_320.mp4',
    );
  });

  it('computes standard RFC 1321 MD5 digests for Subsonic token auth', () => {
    expect(md5Hex('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(md5Hex('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(md5Hex('message digest')).toBe('f96b697d7cb7938d525a2f31aaf161d0');
  });
});

describe('Worker /health and backend selection', () => {
  it('reports only configured backends (saavn enabled by default)', async () => {
    const res = await handleRequest(new Request('https://worker.example/health'), {});
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; backends: string[] };
    expect(body).toEqual({
      ok: true,
      service: 'vesper-stream-worker',
      backends: ['saavn'],
    });
  });

  it('activates subsonic, jellyfin, and r2 when configured', async () => {
    const env: Env = {
      SUBSONIC_URL: 'https://navidrome.example',
      SUBSONIC_USER: 'alice',
      SUBSONIC_PASSWORD: 'pw',
      JELLYFIN_URL: 'https://jf.example',
      JELLYFIN_API_KEY: 'key',
      AUDIO_BUCKET: {} as R2Bucket,
    };
    const res = await handleRequest(new Request('https://worker.example/health'), env);
    const body = (await res.json()) as { backends: string[] };
    expect(body.backends).toEqual(['subsonic', 'jellyfin', 'r2', 'saavn']);
  });
});

describe('Subsonic / Navidrome lossless backend', () => {
  const env: Env = {
    BACKENDS: 'subsonic,saavn',
    SUBSONIC_URL: 'https://navidrome.example',
    SUBSONIC_USER: 'vesper',
    SUBSONIC_PASSWORD: 'secret',
  };

  it('searches Subsonic and resolves FLAC stream via /audio/subsonic proxy', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url.includes('search3.view')) {
        return new Response(
          JSON.stringify({
            'subsonic-response': {
              status: 'ok',
              searchResult3: {
                song: [
                  {
                    id: 'song-42',
                    title: 'Blinding Lights',
                    artist: 'The Weeknd',
                    album: 'After Hours',
                    duration: 200,
                    suffix: 'flac',
                    bitRate: 1024,
                  },
                  {
                    id: 'song-320',
                    title: 'Blinding Lights (320)',
                    artist: 'The Weeknd',
                    duration: 200,
                    suffix: 'mp3',
                    bitRate: 320,
                  },
                  {
                    id: 'song-low',
                    title: 'Blinding Lights (Low)',
                    artist: 'The Weeknd',
                    duration: 200,
                    suffix: 'opus',
                    bitRate: 128,
                  },
                ],
              },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('getSong.view')) {
        return new Response(
          JSON.stringify({
            'subsonic-response': {
              status: 'ok',
              song: {
                id: 'song-42',
                suffix: 'flac',
                bitRate: 1024,
              },
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('stream.view')) {
        expect(url).toContain('format=raw');
        return new Response(new Uint8Array([0x66, 0x4c, 0x61, 0x43]), {
          status: 200,
          headers: { 'Content-Type': 'audio/flac', 'Content-Length': '4' },
        });
      }
      if (url.includes('jiosaavn.com')) {
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const searchRes = await handleRequest(
      new Request('https://worker.example/search?q=Blinding%20Lights'),
      env,
    );
    expect(searchRes.status).toBe(200);
    const searchJson = (await searchRes.json()) as { tracks: Array<{ id: string; lossless?: boolean }> };
    expect(searchJson.tracks.map((t) => t.id)).toEqual([
      'subsonic:song-42',
      'subsonic:song-320',
    ]);
    expect(searchJson.tracks[0]).toMatchObject({
      id: 'subsonic:song-42',
      title: 'Blinding Lights',
      artist: 'The Weeknd',
      duration: 200,
      lossless: true,
    });
    expect(searchJson.tracks[1]).toMatchObject({
      id: 'subsonic:song-320',
      lossless: false,
    });

    const streamRes = await handleRequest(
      new Request('https://worker.example/stream/subsonic%3Asong-42?quality=lossless'),
      env,
    );
    expect(streamRes.status).toBe(200);
    const streamJson = (await streamRes.json()) as {
      url: string;
      format: string;
      quality: string;
      codec: string;
    };
    expect(streamJson).toEqual({
      url: 'https://worker.example/audio/subsonic/song-42?q=lossless',
      format: 'flac',
      quality: '1024kbps',
      codec: 'flac',
    });

    const audioRes = await handleRequest(
      new Request(streamJson.url),
      env,
    );
    expect(audioRes.status).toBe(200);
    expect(audioRes.headers.get('Content-Type')).toBe('audio/flac');
    expect(fetchMock).toHaveBeenCalled();
  });
});

describe('Jellyfin lossless backend', () => {
  const env: Env = {
    BACKENDS: 'jellyfin',
    JELLYFIN_URL: 'https://jf.example',
    JELLYFIN_API_KEY: 'jf-token',
  };

  it('searches Jellyfin and returns lossless FLAC stream URL', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url.includes('/Items?')) {
        return new Response(
          JSON.stringify({
            Items: [
              {
                Id: 'jf-1',
                Name: 'Circe',
                Artists: ['Zak Azoury'],
                RunTimeTicks: 133 * 10_000_000,
                MediaSources: [
                  {
                    Container: 'flac',
                    MediaStreams: [{ Type: 'Audio', Codec: 'flac', BitRate: 960_000 }],
                  },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const searchRes = await handleRequest(
      new Request('https://worker.example/search?q=Circe'),
      env,
    );
    const searchJson = (await searchRes.json()) as { tracks: Array<{ id: string; duration?: number }> };
    expect(searchJson.tracks[0]).toMatchObject({
      id: 'jellyfin:jf-1',
      duration: 133,
    });

    const streamRes = await handleRequest(
      new Request('https://worker.example/stream/jellyfin%3Ajf-1?quality=lossless'),
      env,
    );
    const streamJson = (await streamRes.json()) as { format: string; quality: string; url: string };
    expect(streamJson).toEqual({
      url: 'https://worker.example/audio/jellyfin/jf-1?q=lossless',
      format: 'flac',
      quality: '960kbps',
      codec: 'flac',
    });
  });
});

describe('Cloudflare R2 lossless backend', () => {
  it('lists R2 objects, searches by artist/title, and serves HTTP 206 byte ranges', async () => {
    const flacBytes = new Uint8Array([0x66, 0x4c, 0x61, 0x43, 1, 2, 3, 4]);
    const key = 'FLAC/The Weeknd - Blinding Lights.flac';

    const fakeBucket = {
      async get(requestedKey: string, opts?: { range?: { offset: number; length: number } }) {
        if (requestedKey !== key) return null;
        if (opts?.range) {
          const slice = flacBytes.slice(
            opts.range.offset,
            opts.range.offset + opts.range.length,
          );
          return { body: slice } as unknown as R2ObjectBody;
        }
        return { body: flacBytes } as unknown as R2ObjectBody;
      },
      async head(requestedKey: string) {
        if (requestedKey !== key) return null;
        return { size: flacBytes.length, httpMetadata: {} } as unknown as R2Object;
      },
      async list() {
        return { objects: [{ key }], truncated: false } as unknown as R2Objects;
      },
    } as unknown as R2Bucket;

    const env: Env = { BACKENDS: 'r2', AUDIO_BUCKET: fakeBucket };
    const searchRes = await handleRequest(
      new Request('https://worker.example/search?q=Blinding%20Lights'),
      env,
    );
    const searchJson = (await searchRes.json()) as { tracks: Array<{ id: string; title: string; artist: string }> };
    expect(searchJson.tracks).toHaveLength(1);
    expect(searchJson.tracks[0].title).toBe('Blinding Lights');
    expect(searchJson.tracks[0].artist).toBe('The Weeknd');

    const streamRes = await handleRequest(
      new Request(
        `https://worker.example/stream/${encodeURIComponent(searchJson.tracks[0].id)}?quality=lossless`,
      ),
      env,
    );
    const streamJson = (await streamRes.json()) as { url: string; format: string; codec: string };
    expect(streamJson.format).toBe('flac');
    expect(streamJson.codec).toBe('flac');

    const rangeRes = await handleRequest(
      new Request(streamJson.url, { headers: { Range: 'bytes=0-3' } }),
      env,
    );
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get('Content-Range')).toBe('bytes 0-3/8');
    expect(new Uint8Array(await rangeRes.arrayBuffer())).toEqual(
      new Uint8Array([0x66, 0x4c, 0x61, 0x43]),
    );
  });
});
