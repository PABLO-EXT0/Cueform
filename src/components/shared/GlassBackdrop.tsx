/**
 * Ambient frosted-glass mesh backdrop driven by `--art-ambient-rgb`,
 * `--art-glow-2-rgb`, and `--art-glow-3-rgb` CSS custom properties.
 */
export function GlassBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
    >
      {/* Primary artwork-derived warm/dominant orb */}
      <div
        className="vesper-orb-1 absolute -left-[12%] -top-[18%] h-[62vw] w-[62vw] max-h-[680px] max-w-[680px] rounded-full opacity-45 blur-[100px]"
        style={{
          background:
            'radial-gradient(circle at 45% 45%, rgba(var(--art-ambient-rgb), 0.72), rgba(var(--art-ambient-rgb), 0.16) 52%, transparent 74%)',
          transition: 'background 900ms var(--ease-vesper)',
        }}
      />

      {/* Secondary harmonic orb */}
      <div
        className="vesper-orb-2 absolute -right-[10%] top-[14%] h-[56vw] w-[56vw] max-h-[620px] max-w-[620px] rounded-full opacity-35 blur-[110px]"
        style={{
          background:
            'radial-gradient(circle at 50% 50%, rgba(var(--art-glow-2-rgb), 0.65), rgba(var(--art-glow-2-rgb), 0.14) 55%, transparent 76%)',
          transition: 'background 900ms var(--ease-vesper)',
        }}
      />

      {/* Tertiary deep bottom-left/center orb */}
      <div
        className="vesper-orb-3 absolute -bottom-[22%] left-[22%] h-[58vw] w-[58vw] max-h-[640px] max-w-[640px] rounded-full opacity-35 blur-[115px]"
        style={{
          background:
            'radial-gradient(circle at 50% 50%, rgba(var(--art-glow-3-rgb), 0.62), rgba(var(--art-glow-3-rgb), 0.12) 55%, transparent 76%)',
          transition: 'background 900ms var(--ease-vesper)',
        }}
      />

      {/* Subtle atmospheric vignette preserving dark-canvas contrast */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 85% 75% at 50% 42%, transparent 25%, rgba(7, 8, 13, 0.58) 78%, rgba(7, 8, 13, 0.86) 100%)',
        }}
      />
    </div>
  );
}
