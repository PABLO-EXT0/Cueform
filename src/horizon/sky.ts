import { blend, css, light, parseColor } from './color';
import { clamp, hash, mix, smooth } from './math';
import type { Paint, Rgb, Ring, SkyNow } from './types';

const TAU = Math.PI * 2;

// seven flat colours from the sun outwards, for six times of the day
const STOPS = [
  { at: 3, ink: '#ffffff', c: ['#93a6e2', '#7086ca', '#5469ac', '#3e518f', '#2d3c72', '#212d5a', '#171f42'] },
  { at: 6.3, ink: '#ffffff', c: ['#fff0c9', '#ffd7a8', '#ffb694', '#ef958f', '#c67d97', '#8f6c9b', '#5d578c'] },
  { at: 11, ink: '#0c2b45', c: ['#fdf4d2', '#e9f3e6', '#cfe9ee', '#b1dcec', '#95cee8', '#80c0e2', '#74b7dd'] },
  { at: 16.5, ink: '#ffffff', c: ['#ffe4a8', '#ffcd84', '#f8b06d', '#e68d66', '#c76f69', '#9b566f', '#6f436d'] },
  { at: 19.3, ink: '#ffffff', c: ['#ffc08a', '#f59a78', '#d8747b', '#a6578a', '#734689', '#4b3978', '#312b5e'] },
  { at: 22, ink: '#ffffff', c: ['#93a6e2', '#7086ca', '#5469ac', '#3e518f', '#2d3c72', '#212d5a', '#171f42'] },
].map((s) => ({ at: s.at, ink: parseColor(s.ink), c: s.c.map((hex) => parseColor(hex)) }));

/** The sky for an hour of the day, 0..24 (wraps: 0 is 24). */
export function skyAt(hour: number): SkyNow {
  const h = ((hour % 24) + 24) % 24;
  const found = STOPS.findIndex((s) => s.at > h);
  const next = found < 0 ? STOPS.length : found;
  const a = STOPS[(next - 1 + STOPS.length) % STOPS.length];
  const b = STOPS[next % STOPS.length];
  const gap = (b.at - a.at + 24) % 24 || 24;
  const t = smooth((((h - a.at + 24) % 24) / gap - 0.25) / 0.5);
  return {
    c: a.c.map((v, k) => blend(v, b.c[k], t)),
    ink: t < 0.5 ? a.ink : b.ink,
    dark: h > 19.6 || h < 5.4,
  };
}

/** Hour the sky follows. Light stays in the day, dark in the night, system goes with the clock. */
export function skyHour(theme: 'system' | 'light' | 'dark', now: Date = new Date()): number {
  if (import.meta.env.DEV && typeof location !== 'undefined') {
    const raw = new URLSearchParams(location.search).get('hour');
    if (raw !== null && raw.trim() !== '' && Number.isFinite(Number(raw))) return Number(raw);
  }
  const hour = now.getHours() + now.getMinutes() / 60;
  if (theme === 'light') return hour >= 7 && hour <= 17.5 ? hour : 11;
  if (theme === 'dark') return hour > 19.6 || hour < 5 ? hour : 22;
  return hour;
}

/** Fills the window with the seven rings around the sun, and stars at night. Returns the colours it used. */
export function paintSky(P: Paint, rings: readonly Ring[]): Rgb[] {
  const { g, L, sun, sky } = P;
  const own = P.stage?.colors.sky;
  const c = own ? sky.c.map((v, i) => blend(v, own[i], P.q)) : sky.c;
  g.fillStyle = css(c[6]);
  g.fillRect(0, 0, L.w, L.h);
  const gap = (L.wide ? 118 : 66) * mix(1, 1.12, P.q);
  const breath = P.calm ? 0 : Math.sin(P.time * 0.7);
  for (let i = 5; i >= 0; i -= 1) {
    let swing = breath * (3 + i * 1.6);
    for (const r of rings) {
      const tau = r.age - i * 0.055;
      if (tau > 0) swing += r.force * 26 * Math.exp(-tau * 6.5) * Math.sin(tau * 15 + 0.4);
    }
    const rad = (sun.r + gap * (0.5 + i) + swing) * clamp(sun.rise + 0.15) * (1 - P.f * 0.4);
    if (rad <= 0) continue;
    g.fillStyle = css(c[i]);
    g.beginPath();
    g.arc(sun.x, sun.y, rad, 0, TAU);
    g.fill();
  }
  if (sky.dark && P.q < 0.9 && P.p <= 0.95) {
    for (let i = 0; i < 46; i += 1) {
      const x = hash(i, 1) * L.w;
      const y = hash(i, 2) * L.horizon;
      const s = (0.8 + 1.4 * hash(i, 3)) * (0.7 + 0.3 * Math.sin(P.time * (1 + hash(i, 5) * 2) + i));
      g.fillStyle = `rgba(255,255,255,${0.75 * (1 - P.q)})`;
      g.save();
      g.translate(x, y);
      g.rotate(Math.PI / 4);
      g.fillRect(-s, -s, s * 2, s * 2);
      g.restore();
    }
  }
  return c;
}

/** A bank of cloud hanging down to `low`. It is always closed from the top edge, however far down `low` is. */
export function paintClouds(P: Paint, colour: Rgb, low: number): void {
  const { g, L } = P;
  const w = L.wide ? 118 : 74;
  // the back layer hangs lower and is paler; the front layer is solid
  for (const [k, tone] of [
    [1, 0.1],
    [0, 0],
  ] as const) {
    const drift = (k ? 5 : 8) * (P.calm ? 0 : 1);
    const off = ((P.time * drift) % w) + w;
    let x = -off;
    const y = low + (k ? 9 : 0);
    let i = Math.floor((P.time * drift) / w) * -1;
    g.beginPath();
    g.moveTo(-60, -10);
    g.lineTo(x, y);
    while (x < L.w + w) {
      const wide = w * (0.8 + 0.5 * hash(i, k + 4));
      g.quadraticCurveTo(x + wide / 2, y + 15 + 9 * hash(i, k + 6), x + w, y);
      x += w;
      i += 1;
    }
    g.lineTo(L.w + 60, -10);
    g.closePath();
    g.fillStyle = css(blend(colour, [255, 255, 255], tone), k ? 0.6 : 1);
    g.fill();
  }
}

/** The sun of an empty app: plain light, no cover. */
export function paintPlainSun(P: Paint): void {
  const { g, sun, sky } = P;
  let lightest = sky.c[0];
  for (const c of sky.c) if (light(c) > light(lightest)) lightest = c;
  g.fillStyle = css(lightest);
  g.beginPath();
  g.arc(sun.x, sun.y, sun.r, 0, TAU);
  g.fill();
}
