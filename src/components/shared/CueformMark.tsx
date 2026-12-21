interface CueformMarkProps {
  showWordmark?: boolean;
  size?: number;
  className?: string;
}

/** The signal mark in the page's ink with a blue diamond, and optionally the name. */
export function CueformMark({ showWordmark = true, size = 24, className = '' }: CueformMarkProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <svg viewBox="0 0 48 32" width={size * 1.5} height={size} aria-hidden="true" className="shrink-0">
        <path
          d="M3 16h5c5 0 5.5-11 11-11s7 21 13 21c4.5 0 6-9 9-10"
          fill="none"
          stroke="currentColor"
          strokeWidth="5.5"
          strokeLinecap="round"
        />
        <path d="M42.5 9.5l5 5-5 5-5-5z" fill="var(--acc)" />
      </svg>
      {showWordmark ? (
        <span className="cueform-name text-[19px] font-extrabold [font-stretch:88%]">Cueform</span>
      ) : (
        <span className="sr-only">Cueform</span>
      )}
    </span>
  );
}
