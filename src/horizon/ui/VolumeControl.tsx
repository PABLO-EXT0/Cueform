import { Volume1, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

interface Props {
  volume: number;
  /** The slider stands beside the button; otherwise the button opens it above itself. */
  inline: boolean;
  onMute: () => void;
  onVolume: (volume: number) => void;
}

/** The volume button of the song's deck, with its slider. */
export function VolumeControl({ volume, inline, onMute, onVolume }: Props) {
  const [asked, setAsked] = useState(false);
  const open = asked && !inline;
  const anchor = useRef<HTMLSpanElement>(null);

  // A press anywhere else, or Escape, puts the slider away.
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!anchor.current?.contains(e.target as Node)) setAsked(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Escape would otherwise leave the song as well
      e.preventDefault();
      e.stopPropagation();
      setAsked(false);
    };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, [open]);

  const Icon = volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  const icon = <Icon size={24} aria-hidden="true" />;
  const mute = (
    <button type="button" aria-label={volume === 0 ? 'Unmute' : 'Mute'} onClick={onMute}>
      {icon}
    </button>
  );
  const slider = (
    <input
      type="range"
      aria-label="Volume"
      min={0}
      max={1}
      step={0.01}
      value={volume}
      onChange={(e) => onVolume(Number(e.target.value))}
      className="cueform-range hz-volume"
      style={{
        background: `linear-gradient(to right, var(--ink) ${volume * 100}%, color-mix(in srgb, var(--ink) 16%, transparent) ${volume * 100}%)`,
      }}
    />
  );

  if (inline) {
    return (
      <>
        {mute}
        {slider}
      </>
    );
  }

  return (
    <span ref={anchor} className="hz-volume-anchor">
      <button type="button" aria-label="Volume control" aria-expanded={open} onClick={() => setAsked(!open)}>
        {icon}
      </button>
      {open && (
        <div role="group" aria-label="Volume" className="hz-volume-pop">
          {mute}
          {slider}
          <span className="hz-volume-value">{Math.round(volume * 100)}</span>
        </div>
      )}
    </span>
  );
}
