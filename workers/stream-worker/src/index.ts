import { jellyfinBackend } from './backends/jellyfin';
import { r2Backend } from './backends/r2';
import { saavnBackend } from './backends/saavn';
import { subsonicBackend } from './backends/subsonic';
import type {
  BackendName,
  Env,
  RequestedQuality,
  StreamBackend,
  WorkerTrack,
} from './backends/types';

const BACKEND_REGISTRY: Record<BackendName, StreamBackend> = {
  subsonic: subsonicBackend,
  jellyfin: jellyfinBackend,
  r2: r2Backend,
  saavn: saavnBackend,
};

const DEFAULT_ORDER: BackendName[] = ['subsonic', 'jellyfin', 'r2', 'saavn'];

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Range',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

export function getActiveBackends(env: Env): StreamBackend[] {
  const configuredOrder = env.BACKENDS
    ? env.BACKENDS.split(',')
        .map((s) => s.trim().toLowerCase())
        .filter((s): s is BackendName => s in BACKEND_REGISTRY)
    : DEFAULT_ORDER;

  const unique = Array.from(new Set(configuredOrder));
  return unique
    .map((name) => BACKEND_REGISTRY[name])
    .filter((backend) => backend.isConfigured(env));
}

function parsePrefixedId(
  compositeId: string,
  activeBackends: StreamBackend[],
): { backend: StreamBackend; rawId: string } | null {
  const colonIdx = compositeId.indexOf(':');
  if (colonIdx > 0) {
    const prefix = compositeId.slice(0, colonIdx) as BackendName;
    const rawId = compositeId.slice(colonIdx + 1);
    const backend = activeBackends.find((b) => b.name === prefix) ?? BACKEND_REGISTRY[prefix];
    if (backend && rawId) {
      return { backend, rawId };
    }
  }
  const fallback =
    activeBackends.find((b) => b.name === 'saavn') ?? activeBackends[0] ?? null;
  return fallback ? { backend: fallback, rawId: compositeId } : null;
}

export async function handleRequest(request: Request, env: Env): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const active = getActiveBackends(env);

  if (path === '/' || path === '/health') {
    return jsonResponse({
      ok: true,
      service: 'vesper-stream-worker',
      backends: active.map((b) => b.name),
    });
  }

  if (path === '/search') {
    const query = (url.searchParams.get('q') ?? '').trim();
    if (!query) {
      return jsonResponse({ error: 'Missing q query parameter' }, 400);
    }

    const perBackend = await Promise.allSettled(
      active.map(async (backend) => {
        const items = await backend.search(query, env);
        return items.map(
          (track): WorkerTrack => ({
            ...track,
            id: `${backend.name}:${track.id}`,
          }),
        );
      }),
    );

    const tracks: WorkerTrack[] = [];
    for (const result of perBackend) {
      if (result.status === 'fulfilled') {
        tracks.push(...result.value);
      }
    }

    return jsonResponse({ tracks });
  }

  if (path.startsWith('/stream/')) {
    const encodedId = path.slice('/stream/'.length);
    if (!encodedId) {
      return jsonResponse({ error: 'Missing track id' }, 400);
    }
    let decodedId: string;
    try {
      decodedId = decodeURIComponent(encodedId);
    } catch {
      decodedId = encodedId;
    }

    const target = parsePrefixedId(decodedId, active);
    if (!target || !target.backend.isConfigured(env)) {
      return jsonResponse({ error: 'No matching backend configured' }, 404);
    }

    const qualityParam = (url.searchParams.get('quality') ?? '').toLowerCase();
    const quality: RequestedQuality = qualityParam === 'lossless' ? 'lossless' : 'high';
    const stream = await target.backend.resolveStream(
      target.rawId,
      quality,
      url.origin,
      env,
    );

    if (!stream) {
      return jsonResponse({ error: 'Stream not found' }, 404);
    }

    return jsonResponse(stream);
  }

  if (path.startsWith('/audio/')) {
    const rest = path.slice('/audio/'.length);
    const slashIdx = rest.indexOf('/');
    if (slashIdx <= 0) {
      return jsonResponse({ error: 'Missing audio backend or track id' }, 400);
    }
    const backendName = rest.slice(0, slashIdx) as BackendName;
    const rawId = decodeURIComponent(rest.slice(slashIdx + 1));
    const backend = BACKEND_REGISTRY[backendName];
    if (!backend || !backend.proxyAudio) {
      return jsonResponse({ error: 'Unknown audio proxy backend' }, 404);
    }
    return backend.proxyAudio(rawId, request, env);
  }

  return jsonResponse({ error: 'Not found' }, 404);
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env);
  },
};
