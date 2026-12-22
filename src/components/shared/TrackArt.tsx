import { Music2 } from 'lucide-react';
import { Art } from './Art';

interface TrackArtProps {
  src?: string;
  alt?: string;
  className?: string;
  iconClassName?: string;
}

/** Artwork tile with the shared placeholder icon; size and radius come from `className`. */
export function TrackArt({ src, alt = '', className = '', iconClassName = 'h-4 w-4' }: TrackArtProps) {
  return (
    <span className={`flex items-center justify-center overflow-hidden border border-ink/[0.08] bg-soft ${className}`}>
      {src ? <Art src={src} alt={alt} loading="lazy" className="h-full w-full object-cover" /> : <Music2 className={`${iconClassName} text-ink-3`} strokeWidth={1.5} />}
    </span>
  );
}
