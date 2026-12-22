/** Geometry of the draggable equalizer curve: five equal columns, +12 dB at the top. */
export const EQ_PAD = 16;
const RANGE = 12;

export function bandAt(x: number, width: number, bands = 5): number {
  if (width <= 0) return 0;
  return Math.max(0, Math.min(bands - 1, Math.floor((x / width) * bands)));
}

export function yForGain(gain: number, height: number): number {
  return EQ_PAD + ((RANGE - gain) / (RANGE * 2)) * (height - EQ_PAD * 2);
}

/** Gain under a pointer, in the half-dB steps the equalizer stores. */
export function gainAtY(y: number, height: number): number {
  const span = height - EQ_PAD * 2;
  if (span <= 0) return 0;
  const gain = RANGE - ((y - EQ_PAD) / span) * RANGE * 2;
  return Math.round(Math.max(-RANGE, Math.min(RANGE, gain)) * 2) / 2 || 0;
}
