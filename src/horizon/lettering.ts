const FAMILY = "'National Park Variable', 'National Park', system-ui, sans-serif";

export const fontOf = (px: number, weight = 750): string => `${weight} ${px.toFixed(1)}px ${FAMILY}`;

const SET = 40;

/**
 * Writes text `px` tall at x, y of a canvas scaled by `dpr`. The type is always set at one size and then
 * scaled: a new font size for every frame of a moving title costs more than all the rest of the picture.
 */
export function write(g: CanvasRenderingContext2D, dpr: number, text: string, x: number, y: number, px: number, weight?: number): void {
  const k = (px / SET) * dpr;
  g.font = fontOf(SET, weight);
  g.setTransform(k, 0, 0, k, x * dpr, y * dpr);
  g.fillText(text, 0, 0);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
}

const MAX = 600;
const widths = new Map<string, number>();

/** Width of a title set at 1 px in the heaviest weight; times the size it is drawn at gives its width there. */
export function titleWidth(g: CanvasRenderingContext2D, text: string): number {
  let w = widths.get(text);
  if (w === undefined) {
    g.font = fontOf(SET);
    w = g.measureText(text).width / SET;
    if (widths.size >= MAX) widths.clear();
    widths.set(text, w);
  }
  return w;
}

/** The typeface arrived after the first measuring. */
export const forgetWidths = (): void => widths.clear();

/** Arabic, Hebrew and their kin read from right to left. */
export const isRtl = (text: string): boolean => /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/.test(text);
