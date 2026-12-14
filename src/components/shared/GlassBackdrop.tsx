/**
 * Single-layer ambient mesh backdrop driven by `--art-ambient-rgb`,
 * `--art-glow-2-rgb`, and `--art-glow-3-rgb` CSS custom properties.
 * Uses pure multi-stop CSS radial gradients (0ms GPU blur cost per frame).
 */
export function GlassBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0"
      style={{
        backgroundImage: [
          'radial-gradient(ellipse 90% 80% at 50% 42%, transparent 22%, rgba(7, 8, 13, 0.54) 76%, rgba(7, 8, 13, 0.88) 100%)',
          'radial-gradient(64% 58% at 14% 12%, rgba(var(--art-ambient-rgb), 0.36) 0%, rgba(var(--art-ambient-rgb), 0.16) 34%, rgba(var(--art-ambient-rgb), 0.04) 64%, transparent 84%)',
          'radial-gradient(58% 54% at 86% 24%, rgba(var(--art-glow-2-rgb), 0.30) 0%, rgba(var(--art-glow-2-rgb), 0.12) 36%, rgba(var(--art-glow-2-rgb), 0.03) 66%, transparent 86%)',
          'radial-gradient(62% 52% at 36% 92%, rgba(var(--art-glow-3-rgb), 0.28) 0%, rgba(var(--art-glow-3-rgb), 0.11) 36%, rgba(var(--art-glow-3-rgb), 0.025) 66%, transparent 86%)',
        ].join(', '),
        transition:
          'background-image 900ms var(--ease-vesper), opacity 600ms var(--ease-vesper)',
      }}
    />
  );
}
