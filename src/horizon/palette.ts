import type { LandColors, Rgb } from './types';
import { blend, light, parseColor } from './color';
import { contrast } from '../components/tape/coverColors';

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];
// Dark enough that, with white, one of the two reads on any ground.
const NEAR_BLACK: Rgb = [6, 6, 6];
const SHADES = [0, 0.34, 0.16, 0.52];

/** Ink that reads on `face`: kept if it does, else white or near-black, whichever contrasts more. */
function readable(face: Rgb, ink: Rgb): Rgb {
  if (contrast(face, ink) >= 4.5) return ink;
  return contrast(face, WHITE) >= contrast(face, NEAR_BLACK) ? WHITE : NEAR_BLACK;
}

/** A cover's colours as `coverColors()` gives them (css strings) turned into a whole land. */
export function landColors(cover: { ground: string; ink: string; pop: string }, variant = 0): LandColors {
  const ground = parseColor(cover.ground);
  const pop = parseColor(cover.pop);
  let face = ground;
  let ink = parseColor(cover.ink);
  const v = Math.floor(variant);
  if (v > 0) {
    face = blend(ground, blend(ground, BLACK, 0.45), SHADES[v % 4]);
    if (v % 2 === 1) face = blend(face, pop, 0.1);
    ink = readable(face, ink);
  }
  const deep = blend(face, BLACK, 0.45);

  const darkInk = light(ink) < light(face);
  // The light of the sun: the song's bright accent, or plain warm light where the accent is a dark one.
  const pale = light(face) > 190;
  const glow: Rgb = !darkInk
    ? pop
    : light(pop) > 150
      ? blend(pop, [255, 250, 232], 0.5)
      : pale
        ? blend(pop, WHITE, 0.35)
        : [255, 246, 224];
  const sky = [0.66, 0.46, 0.3, 0.17, 0.07, 0].map((t) => blend(face, glow, t));
  sky.push(blend(face, deep, 0.14));
  const near = darkInk ? blend(ink, deep, 0.1) : blend(deep, BLACK, 0.34);
  const spark = darkInk && light(pop) <= 150 ? glow : pop;

  return {
    face,
    deep,
    ink,
    pop,
    sky,
    near,
    nearInk: darkInk ? blend(face, WHITE, 0.3) : ink,
    cloud: darkInk ? blend(face, WHITE, 0.22) : blend(face, deep, 0.6),
    tones: [
      blend(face, deep, 0.42),
      blend(face, deep, 0.78),
      darkInk ? blend(deep, near, 0.32) : deep,
      near,
    ],
    spark,
    trail: pale ? pop : spark,
  };
}

/** Part way from one set of colours to another, for a cover that arrives late. */
export function mixLandColors(a: LandColors, b: LandColors, t: number): LandColors {
  return {
    face: blend(a.face, b.face, t),
    deep: blend(a.deep, b.deep, t),
    ink: blend(a.ink, b.ink, t),
    pop: blend(a.pop, b.pop, t),
    sky: a.sky.map((c, i) => blend(c, b.sky[i], t)),
    near: blend(a.near, b.near, t),
    nearInk: blend(a.nearInk, b.nearInk, t),
    cloud: blend(a.cloud, b.cloud, t),
    tones: [0, 1, 2, 3].map((i) => blend(a.tones[i], b.tones[i], t)) as LandColors['tones'],
    spark: blend(a.spark, b.spark, t),
    trail: blend(a.trail, b.trail, t),
  };
}
