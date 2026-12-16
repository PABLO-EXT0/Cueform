import icon from '../../assets/cueform.svg';
import wordmark from '../../assets/cueform-wordmark.svg';

interface CueformMarkProps {
  showWordmark?: boolean;
  size?: number;
  className?: string;
}

/** Crisp geometric SVG Cueform brushed-gold mark and optional wordmark. */
export function CueformMark({
  showWordmark = true,
  size = 24,
  className = '',
}: CueformMarkProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <img src={showWordmark ? wordmark : icon} height={size}
        style={{ height: size, width: 'auto' }} alt="Cueform" />
    </span>
  );
}
