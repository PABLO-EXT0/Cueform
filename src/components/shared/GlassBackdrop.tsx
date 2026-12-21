/** Signal backdrop: a flat charcoal canvas; no artwork-derived glow. */
export function GlassBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 bg-[var(--bg-canvas)]"
      style={{ contain: 'strict' }}
    />
  );
}
