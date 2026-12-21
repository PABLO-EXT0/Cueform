import { ArrowLeft, ListMusic } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { useCoverColors } from '../../tape/coverColors';
import { Art } from '../Art';
import './toolbar.css';

interface PlaylistHeaderProps {
  title: string;
  artworkUrl?: string;
  seed: string;
  description?: string;
  meta?: ReactNode;
  backLabel: string;
  onBack: () => void;
  /** Action buttons. */
  children: ReactNode;
}

/** Top of a playlist page, filled with the cover's colour. */
export function PlaylistHeader({ title, artworkUrl, seed, description, meta, backLabel, onBack, children }: PlaylistHeaderProps) {
  const colors = useCoverColors(artworkUrl, seed);
  return (
    <header className="flood px-4 pb-6 pt-3 md:px-7 md:pb-8" style={{ '--g': colors.ground, '--i': colors.ink } as CSSProperties}>
      <button type="button" onClick={onBack} className="v-btn lib-btn mb-4">
        <ArrowLeft strokeWidth={1.8} />
        <span>{backLabel}</span>
      </button>
      <div className="flex flex-col items-start gap-5 md:flex-row md:items-end md:gap-7">
        <div className="flex aspect-square w-[170px] shrink-0 items-center justify-center overflow-hidden rounded-[4px] md:w-[clamp(130px,19vw,240px)]">
          {artworkUrl ? (
            <Art src={artworkUrl} alt={title} className="h-full w-full object-cover" />
          ) : (
            <ListMusic className="h-16 w-16" strokeWidth={1.2} />
          )}
        </div>
        <div className="min-w-0 max-w-full">
          <h1 className="break-words text-[clamp(36px,4.6vw,60px)] leading-none">{title}</h1>
          {description && <p className="mt-2 text-sm">{description}</p>}
          {meta && <p className="mt-2 text-[17px] tabular-nums">{meta}</p>}
          <div className="mt-4 flex flex-wrap items-center gap-2">{children}</div>
        </div>
      </div>
    </header>
  );
}
