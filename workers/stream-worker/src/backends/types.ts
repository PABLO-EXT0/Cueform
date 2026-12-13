export type BackendName = 'subsonic' | 'jellyfin' | 'r2' | 'saavn';

export type RequestedQuality = 'lossless' | 'high';

export interface Env {
  BACKENDS?: string;
  SUBSONIC_URL?: string;
  SUBSONIC_USER?: string;
  SUBSONIC_PASSWORD?: string;
  JELLYFIN_URL?: string;
  JELLYFIN_USER_ID?: string;
  JELLYFIN_API_KEY?: string;
  AUDIO_BUCKET?: R2Bucket;
}

export interface WorkerTrack {
  id: string;
  title: string;
  artist: string;
  duration?: number;
  artworkURL?: string;
  album?: string;
  lossless?: boolean;
}

export interface WorkerStream {
  url: string;
  format: string;
  quality: string;
  codec: string;
}

export interface StreamBackend {
  readonly name: BackendName;
  isConfigured(env: Env): boolean;
  search(query: string, env: Env): Promise<WorkerTrack[]>;
  resolveStream(
    rawTrackId: string,
    quality: RequestedQuality,
    origin: string,
    env: Env,
  ): Promise<WorkerStream | null>;
  proxyAudio?(
    rawTrackId: string,
    request: Request,
    env: Env,
  ): Promise<Response>;
}

const MIME_BY_EXT: Record<string, string> = {
  flac: 'audio/flac',
  alac: 'audio/mp4',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
};

export function mimeForAudioExt(ext: string): string {
  const clean = ext.toLowerCase().replace(/^\./, '');
  return MIME_BY_EXT[clean] ?? 'application/octet-stream';
}

export function isLosslessContainer(extOrCodec?: string | null): boolean {
  if (!extOrCodec) return false;
  const lower = extOrCodec.toLowerCase();
  return lower.includes('flac') || lower.includes('alac') || lower.includes('wav');
}

export function codecForExt(ext: string): string {
  const clean = ext.toLowerCase().replace(/^\./, '');
  if (clean === 'm4a' || clean === 'mp4') return 'aac';
  return clean || 'aac';
}
