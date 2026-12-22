import icon from '../../assets/cueform.svg';

interface CueformMarkProps {
  showWordmark?: boolean;
  size?: number;
  className?: string;
}

/** The app icon (the playhead over two songs) and optionally the name. */
export function CueformMark({ showWordmark = true, size = 24, className = '' }: CueformMarkProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <img src={icon} width={size} height={size} alt="" aria-hidden="true" className="shrink-0" />
      {showWordmark ? (
        <span className="cueform-name text-[19px] font-extrabold [font-stretch:88%]">Cueform</span>
      ) : (
        <span className="sr-only">Cueform</span>
      )}
    </span>
  );
}
