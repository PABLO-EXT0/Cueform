import { formatDurationMs } from '../../components/shared/format';
import { blend, css } from '../color';
import { clamp, smooth } from '../math';
import type { Paint, Rgb, SceneInput } from '../types';
import type { Ground } from './ground';
import type { Layers } from './layers';

interface Now {
  /** 0 while the opening still keeps everything written away. */
  open: number;
  /** Song time and length in seconds. */
  clock: number;
  dur: number;
}

/** Moves, fades and colours what is written over the picture. Returns the ink that reads on the clouds. */
export function writeOver(layers: Layers, P: Paint, input: SceneInput, ground: Ground, now: Now): Rgb {
  const { q, f, p, L, stage: land } = P;
  layers.sweep();
  const free = (1 - smooth(f * 3)) * (1 - smooth(p * 3));
  const inkOver = land ? blend(P.sky.ink, land.colors.ink, smooth((q - 0.4) / 0.3)) : P.sky.ink;
  const ink = css(inkOver);
  layers.style('top', 'color', ink);
  layers.fade('top', now.open);
  layers.style('places', 'color', ink);
  layers.style('mini', 'color', ink);
  const home = (1 - smooth(q * 3)) * free * now.open;
  layers.fade('places', input.searching || input.menu ? 0 : home);
  writeStand(layers, ground, P, input.menu ? 0 : home);

  const song = land ? smooth((q - 0.55) / 0.35) * free : 0;
  layers.fade('song', song);
  layers.style('song', 'transform', `translateY(${((1 - song) * 40 - P.beat * 2).toFixed(1)}px)`);
  layers.style('words', 'visibility', song < 0.03 ? 'hidden' : '');
  if (land) {
    layers.style('song', '--ink', css(land.colors.nearInk));
    layers.style('song', '--face', css(land.colors.near));
    layers.style('words', '--ink', css(land.colors.ink));
    layers.style('words', '--halo', css(land.colors.sky[3]));
    layers.text('clock', `${formatDurationMs(now.clock * 1000)} / ${formatDurationMs(now.dur * 1000)}`);
  }

  layers.fade('route', smooth((f - 0.4) / 0.4));
  layers.style('page', 'transform', p >= 1 ? 'none' : `translateY(${((1 - p) * (L.h - L.pageTop)).toFixed(1)}px)`);
  layers.style('page', 'visibility', p < 0.002 ? 'hidden' : '');
  layers.fade('mini', smooth((p - 0.4) / 0.4));
  return inkOver;
}

/** The buttons for the ridge in front; away while travelling. */
function writeStand(layers: Layers, ground: Ground, P: Paint, home: number): void {
  const { x, v } = ground.travel;
  const rest = ground.count ? clamp(1 - Math.abs(x - Math.round(x)) * 3.4) * clamp(1.3 - Math.abs(v) * 0.3) : 1;
  layers.fade('stand', home * rest);
  layers.style('stand', 'transform', `translateY(${((1 - rest) * 16).toFixed(1)}px)`);
  const front = ground.front && ground.get(ground.front.key);
  if (!front) {
    // Without ridges the stand says why, straight on the sky.
    layers.style('stand', '--ink', css(P.sky.ink));
    layers.style('stand', '--face', css(P.sky.c[6]));
    return;
  }
  layers.style('stand', '--ink', css(front.colors.ink));
  layers.style('stand', '--face', css(front.colors.face));
}
