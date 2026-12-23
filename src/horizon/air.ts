import { css } from './color';
import { clamp, hash, lastAt, mix, smooth } from './math';
import { diamond } from './things';
import type { Land, Paint, Score } from './types';

/** Seconds a bird stays in the sky. */
const FLIGHT = 7;
/** Seconds between birds when no drums are known. */
const LONE = 2.6;
/** Seconds between two points of the kite's line. */
const STEP = 0.25;

/** The tune over the last 0.3 s, so that the line draws calm curves. Never looks ahead: the rest may not be known yet. */
const calmTune = (tune: (t: number) => number, t: number): number =>
  clamp((tune(t) + 2 * tune(Math.max(0, t - 0.1)) + 2 * tune(Math.max(0, t - 0.2)) + tune(Math.max(0, t - 0.3))) / 6);

/** 1 while the tune can be heard; goes down some seconds after it has gone quiet. */
function flyingOf(tune: (t: number) => number, t: number): number {
  const heard = (at: number) => clamp(2.4 - (t - at) * 0.6) * smooth((calmTune(tune, at) - 0.12) / 0.16);
  let most = heard(t);
  for (let i = Math.floor(t / STEP); most < 1 && i >= 0 && t - i * STEP < 4; i -= 1) most = Math.max(most, heard(i * STEP));
  return Math.min(1, most);
}

/** What the sky does when nobody is singing: birds let go by the drums, and a kite that rides on the tune. */
export class Air {
  private kiteY: number | null = null;

  /** `o` 0..1 is how much of it shows. */
  paint(P: Paint, land: Land, score: Score, t: number, o: number): void {
    if (o < 0.02 || P.q < 0.3 || t < 0) return;
    const low = P.L.songLine - (P.L.wide ? 120 : 96);
    const flying = score.tune ? flyingOf(score.tune, t) : 0;
    this.birds(P, land, score, t, o * P.q * (1 - flying * 0.75) * 0.9, low);
    if (score.tune && flying > 0.01) this.kite(P, land, score.tune, t, o * P.q * flying, low);
    P.g.globalAlpha = 1;
  }

  private birds(P: Paint, land: Land, score: Score, t: number, alpha: number, low: number): void {
    const loud = score.tune ?? score.level;
    if (score.snares.length) {
      const list = score.snares;
      for (let k = lastAt(list, t); k >= 0 && t - list[k] < FLIGHT; k -= 1) bird(P, land, k, t - list[k], loud(list[k]), alpha, low);
    } else if (score.kicks.length) {
      const list = score.kicks;
      const last = lastAt(list, t);
      for (let k = last - (last & 1); k >= 0 && t - list[k] < FLIGHT; k -= 2) bird(P, land, k, t - list[k], loud(list[k]), alpha, low);
    } else {
      const last = Math.floor(Math.min(t, score.dur) / LONE);
      for (let k = last; k >= 0 && t - k * LONE < FLIGHT; k -= 1) bird(P, land, k, t - k * LONE, hash(k, land.seed), alpha, low);
    }
  }

  private kite(P: Paint, land: Land, tune: (t: number) => number, t: number, alpha: number, low: number): void {
    const { g, L, time } = P;
    const { ink, sky } = land.colors;
    const height = (at: number) => low - mix(-3, 12, calmTune(tune, at)) * (L.wide ? 11 : 9);
    const pull = L.wide ? 170 : 96;
    const toX = L.w * (L.wide ? 0.62 : 0.72);
    const y0 = height(t);
    const prev = height(Math.max(0, t - STEP));
    const goal = y0 + Math.sin(time * 2.2) * 3;
    this.kiteY = this.kiteY === null ? goal : mix(goal, this.kiteY, 0.55 ** (P.dt * 60));
    const y = this.kiteY;

    // its line is the last few seconds of the tune
    g.strokeStyle = css(ink, 0.9);
    g.fillStyle = css(ink);
    g.lineWidth = L.wide ? 7 : 5;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    let px = toX;
    let py = y;
    for (let i = Math.floor(t / STEP); i >= 0; i -= 1) {
      const x = toX - (t - i * STEP) * pull;
      if (x <= 0) break;
      // new points leave from the kite itself, so the line never jumps
      const wave = mix(y, height(i * STEP) + Math.sin(time * 2.4 + x * 0.025) * 5, smooth((t - i * STEP) / 0.5));
      g.globalAlpha = alpha * clamp(x / toX) ** 0.7;
      g.beginPath();
      g.moveTo(px, py);
      g.bezierCurveTo((px + x) / 2, py, (px + x) / 2, wave, x, wave);
      g.stroke();
      if (i % 4 === 0) {
        const z = (L.wide ? 7 : 5) * smooth((t - i * STEP) / 0.5);
        g.save();
        g.translate(x, wave);
        g.rotate(Math.PI / 4 + Math.sin(time * 3 + i) * 0.4);
        g.fillRect(-z, -z, z * 2, z * 2);
        g.restore();
      }
      px = x;
      py = wave;
    }

    g.globalAlpha = alpha;
    // swells a little while the tune rises
    const big = (L.wide ? 24 : 17) * (1 + clamp((prev - y0) / 60) * 0.3);
    const turn = clamp((prev - y0) * 0.012, -0.5, 0.5);
    diamond(g, toX, y, big, turn, css(ink));
    diamond(g, toX, y, big * 0.46, turn, css(sky[1]));
  }
}

/** One bird, `a` seconds after it was let go. `high` 0..1 is how high it flies. */
function bird(P: Paint, land: Land, k: number, a: number, high: number, alpha: number, low: number): void {
  const { g, L, time } = P;
  const { wide } = L;
  const x = L.w * (wide ? 0.72 : 0.8) - a * (wide ? 92 : 46) * (0.85 + 0.3 * hash(k, 2)) + 26 * hash(k, 3);
  const y = low + 20 - mix(1, 29, clamp(high)) * (wide ? 8.4 : 6.6) - a * (wide ? 9 : 6) + Math.sin(time * 1.3 + k) * 4;
  const s = (wide ? 15 : 10) * (0.7 + 0.5 * hash(k, 4)) * smooth(a / 0.14) * (1 - (a / FLIGHT) * 0.55);
  const flap = Math.sin(time * (7 + 3 * hash(k, 5)) + k * 2) * 0.5 + Math.exp(-a * 5) * 0.9;
  g.globalAlpha = alpha * clamp((FLIGHT - a) / 1.5);
  g.strokeStyle = css(land.colors.ink);
  g.lineWidth = Math.max(1.4, s * 0.2);
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(x - s, y - s * flap);
  g.quadraticCurveTo(x - s * 0.45, y - s * 0.35 * flap - s * 0.28, x, y);
  g.quadraticCurveTo(x + s * 0.45, y - s * 0.35 * flap - s * 0.28, x + s, y - s * flap);
  g.stroke();
}
