import { blend, css, parseColor } from '../horizon/color';
import { computeLayout } from '../horizon/layout';
import { clamp, mix, smooth } from '../horizon/math';
import { paintClouds, skyAt, skyHour } from '../horizon/sky';
import type { Layout, Paint } from '../horizon/types';
import { syncSystemBars } from '../services/systemBars';
import { useSettingsStore } from '../stores/useSettingsStore';
import { Opening, UNIT, stepOf } from './opening';

const NIGHT = '#101114';
const CORAL = parseColor('#ff7a59');
const SAND = '#f2d08a';
const CUE = '#8593ff';
/** If frames stop coming, the app is shown anyway. */
const GIVE_UP_MS = 6000;
/** How deep the clouds' round edges hang below their line. */
const FLUFF = 34;

interface Guest {
  start: () => void;
  ready: () => boolean;
}

let closed = false;
let guest: Guest | null = null;

/**
 * Calls `start` when the splash begins to part, or now if there is none. `ready` says whether there is something to show.
 * Returns how to take it back.
 */
export function behindSplash(start: () => void, ready: () => boolean): () => void {
  if (!closed) {
    start();
    return () => {};
  }
  const mine = { start, ready };
  guest = mine;
  return () => {
    if (guest === mine) guest = null;
  };
}

function open(): void {
  if (!closed) return;
  closed = false;
  guest?.start();
}

function isCalm(): boolean {
  const { reduceMotion } = useSettingsStore.getState();
  return reduceMotion === 'on' || (reduceMotion === 'system' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

/** Plays the logo that index.html already shows, opening up into the landscape. */
export function playSplash(): void {
  const cover = document.getElementById('splash');
  if (!cover) return;
  if (import.meta.env.DEV && new URLSearchParams(location.search).get('splash') === '0') {
    cover.remove();
    return;
  }

  const picture = document.createElement('canvas');
  const opening = new Opening();
  const root = document.getElementById('root');
  let L: Layout | null = null;
  let raf = 0;
  let last = 0;
  let seconds = 0;

  const finish = () => {
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    window.removeEventListener('resize', measure);
    window.removeEventListener('pointerdown', skip, true);
    window.removeEventListener('keydown', skip, true);
    cover.remove();
    open();
    guest = null;
  };
  /** Runs a part of the splash; when it fails the splash is over. */
  const safely = (run: () => void) => {
    try {
      run();
    } catch (error) {
      console.error('The splash screen failed', error);
      finish();
    }
  };
  const measure = () =>
    safely(() => {
      const inset = { top: parseFloat(getComputedStyle(cover).paddingTop) || 0, bottom: 0 };
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      L = computeLayout(cover.clientWidth, cover.clientHeight, inset, dpr);
      picture.width = Math.round(L.w * dpr);
      picture.height = Math.round(L.h * dpr);
      if (raf) draw(L);
    });
  const skip = (event: Event) => {
    if (opening.phase !== 'logo') return;
    // Nothing behind the splash can be seen yet, so nothing there should be pressed.
    event.stopImmediatePropagation();
    opening.skip();
  };

  const draw = (layout: Layout) => {
    const g = picture.getContext('2d');
    if (!g) throw new Error('This window has no canvas to paint on');
    const scale = picture.width / layout.w;
    g.setTransform(scale, 0, 0, scale, 0, 0);
    paintOpening(g, layout, opening, guest !== null, seconds);
  };

  const frame = (now: number) =>
    safely(() => {
      const gap = last ? (now - last) / 1000 : 0;
      last = now;
      // The app mounts in one go: when it is there without the landscape, another screen is.
      const ready = guest ? guest.ready() : (root?.childElementCount ?? 0) > 0;
      const was = opening.phase;
      opening.step(gap, { ready, land: guest !== null, calm: isCalm() });
      if (opening.phase === 'gone') {
        finish();
        return;
      }
      if (opening.phase === 'parting') {
        if (was === 'logo') {
          cover.style.pointerEvents = 'none';
          if (!opening.still) {
            cover.style.background = 'none';
            cover.querySelector('svg')?.remove();
          }
          open();
        } else {
          seconds += stepOf(gap, opening.phase);
        }
      }
      if (opening.still) picture.remove();
      else if (L) {
        // The setting can take back what the system asked for.
        if (!picture.isConnected) cover.append(picture);
        draw(L);
      }
      cover.style.opacity = String(opening.alpha);
      raf = requestAnimationFrame(frame);
    });

  const timer = setTimeout(finish, GIVE_UP_MS);
  closed = true;
  safely(() => {
    syncSystemBars(true);
    picture.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
    measure();
    if (L) draw(L);
    cover.append(picture);
    window.addEventListener('resize', measure);
    window.addEventListener('pointerdown', skip, true);
    window.addEventListener('keydown', skip, true);
    raf = requestAnimationFrame(frame);
  });
}

/** One picture. Upright it is the logo; turned on its side its blocks lie above and below the horizon. */
function paintOpening(g: CanvasRenderingContext2D, L: Layout, o: Opening, land: boolean, seconds: number): void {
  const { w, h, horizon } = L;
  const turn = o.turn.x;
  const wide = clamp(turn);
  const parting = o.phase !== 'logo';
  g.clearRect(0, 0, w, h);
  if (!parting) {
    g.fillStyle = NIGHT;
    g.fillRect(0, 0, w, h);
  }

  g.save();
  // The middle of the gap between the blocks stands a little beside the middle of the drawing.
  g.translate(w / 2 + 3.5 * UNIT * (1 - wide), mix(h / 2 + 10 * UNIT, horizon, wide));
  g.rotate((-Math.PI / 2) * (1 - turn));
  // A little wider than the window, so that the last of the tilt leaves no dark corners.
  const half = mix(18 * UNIT, w / 2 + h * 0.04, turn);
  const block = (y0: number, y1: number, colour: string) => {
    if (y1 <= y0) return;
    g.fillStyle = colour;
    g.beginPath();
    g.roundRect(-half, y0, half * 2, y1 - y0, 7 * UNIT * (1 - wide));
    g.fill();
  };
  const gap = mix(1.5 * UNIT, 0, wide);
  const below = h - horizon + 30;
  block(gap + o.sink.x * (below + 10), mix(38.5 * UNIT, below, turn), SAND);
  if (parting) paintCoral(g, L, o.rise.x, land, seconds);
  else block(mix(-45.5 * UNIT, -horizon - 30, turn), -gap, css(CORAL));

  // the playhead: upright in the coral block at first, then the line between the two
  const lift = o.hop.x * UNIT * (1 - wide);
  const out = o.leave.x;
  const y = mix(-11.5 * UNIT, 0, wide);
  const x0 = mix(-30 * UNIT, -w / 2 - 2, turn) + lift + out * (w + 60);
  const x1 = mix(37 * UNIT, w / 2 - 40, turn) + lift + out * out * 140;
  const thick = 6 * UNIT * mix(1, 0.4, wide);
  if (!parting) {
    const slot = 9 * UNIT * (1 - wide);
    g.fillStyle = NIGHT;
    g.fillRect(x0, y - slot / 2, x1 - UNIT - x0, slot);
  }
  g.fillStyle = CUE;
  if (x1 > x0) {
    g.beginPath();
    g.roundRect(x0, y - thick / 2, x1 - UNIT * (1 - wide) - x0, thick, (thick / 2) * (1 - wide));
    g.fill();
  }
  const s = 19.09 * UNIT * mix(1, 0.62, wide);
  g.translate(x1, y);
  g.rotate(Math.PI / 4);
  g.beginPath();
  g.roundRect(-s / 2, -s / 2, s, s, s * 0.13);
  g.fill();
  g.restore();
}

/** The coral block from the horizon up to where the clouds hang, turning into them; or out of the window. */
function paintCoral(g: CanvasRenderingContext2D, L: Layout, rise: number, land: boolean, seconds: number): void {
  const up = clamp(rise);
  const low = mix(L.horizon, land ? L.cloudsLand : -FLUFF - 20, rise);
  g.save();
  g.translate(-L.w / 2, -L.horizon);
  // Cut straight at first, then more and more of the round edges shows.
  g.beginPath();
  g.rect(-20, -60, L.w + 40, low + 60 + FLUFF * smooth(up * 1.6));
  g.clip();
  const sky = skyAt(skyHour(useSettingsStore.getState().theme));
  const colour = land ? blend(CORAL, sky.c[6], smooth(up)) : CORAL;
  g.fillStyle = css(colour);
  g.fillRect(-20, -60, L.w + 40, Math.max(0, low + 60));
  // The clouds only read these four.
  paintClouds({ g, L, time: seconds, calm: false } as Paint, colour, low);
  g.restore();
}
