import { useState } from 'react';

export interface ArtProps {
  src: string;
  alt: string;
  loading?: 'lazy' | 'eager';
  square?: boolean;
  className?: string;
  onError?: () => void;
}

/** True for YouTube-sourced thumbnails, which are 16:9 frames letterboxed with black bars. */
export function isYoutubeThumb(url: string): boolean {
  return /ytimg\.com|img\.youtube\.com/.test(url);
}

/**
 * Artwork image wrapper: static placeholder until loaded, fade-in on load, and optional
 * bar-trimming crop (see `html[data-art-crop]`) applied only to YouTube-sourced thumbnails.
 * The crop is clipped by the wrapper's own square-ish overflow-hidden box.
 */
export function Art({ src, alt, loading = 'lazy', square = true, className, onError }: ArtProps) {
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const loaded = loadedSrc === src;
  const yt = isYoutubeThumb(src);

  return (
    <span
      key={src}
      data-square={square ? '' : undefined}
      data-art-box={yt ? '1' : '0'}
      className="relative block h-full w-full overflow-hidden"
    >
      {!loaded && <span aria-hidden="true" className="absolute inset-0 bg-white/[0.04]" />}
      <img
        src={src}
        alt={alt}
        loading={loading}
        decoding="async"
        data-yt={yt ? '1' : '0'}
        data-loaded={loaded ? '1' : '0'}
        onLoad={() => setLoadedSrc(src)}
        onError={() => {
          setLoadedSrc(src);
          onError?.();
        }}
        ref={(el) => {
          if (el?.complete && el.naturalWidth > 0) {
            setLoadedSrc(src);
          }
        }}
        className={`art-img ${className ?? 'h-full w-full object-cover'}`}
      />
    </span>
  );
}
