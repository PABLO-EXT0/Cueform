const FAMILY = "'National Park Variable', 'National Park', system-ui, sans-serif";

export const fontOf = (px: number, weight = 750): string => `${weight} ${px.toFixed(1)}px ${FAMILY}`;

const MAX = 600;
const widths = new Map<string, number>();

/** Width of a title set at 1 px in the heaviest weight; times the size it is drawn at gives its width there. */
export function titleWidth(g: CanvasRenderingContext2D, text: string): number {
  let w = widths.get(text);
  if (w === undefined) {
    g.font = fontOf(40);
    w = g.measureText(text).width / 40;
    if (widths.size >= MAX) widths.clear();
    widths.set(text, w);
  }
  return w;
}

/** The typeface arrived after the first measuring. */
export const forgetWidths = (): void => widths.clear();

/** Arabic, Hebrew and their kin read from right to left. */
export const isRtl = (text: string): boolean => /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/.test(text);
