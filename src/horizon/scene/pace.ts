import type { View } from '../types';

export interface PaceState {
  hidden: boolean;
  view: View;
  playing: boolean;
  /** Seconds since the last touch or change. */
  idle: number;
  /** A spring, the opening or a change of song is on its way. */
  moving: boolean;
  /** Rings, sparks or a struck beat. */
  lively: boolean;
}

const HELD = 0.4;
const LOOKED_AT = 3;
const ASLEEP = 60;

/** Milliseconds from one frame to the next: 0 is as fast as the screen, null is no more frames. */
export function frameGap(s: PaceState): number | null {
  if (s.hidden) return null;
  if (s.moving || s.idle < HELD) return 0;
  if (s.view === 'page') return !s.playing && s.idle > ASLEEP ? null : 1000 / 12;
  if (s.playing) return s.view === 'song' || s.idle < LOOKED_AT ? 0 : 1000 / 30;
  if (s.lively && s.idle < LOOKED_AT) return 0;
  return s.idle > ASLEEP ? null : 1000 / 20;
}

// Below 1 the names on the land blur, so then the frame rate gives way.
const STEPS = [2, 1.5, 1.25, 1];
/** Starting up is slow on any device and says nothing about painting. */
const WARM_UP_MS = 4000;
const WINDOW_MS = 2000;
const LONG_STOP = 250;
const TOO_SLOW = 24;
const STILL_TOO_SLOW = 30;

/** Lowers the canvas resolution, and at last the frame rate, on a device that cannot keep up. */
export class Governor {
  dpr: number;
  /** Even the lowest resolution is too much: stay at 30 frames a second. */
  halved = false;
  private ms = 0;
  private frames = 0;
  private warm = 0;
  /** The last frame took very long. */
  private stopped = false;

  constructor(dpr: number) {
    this.dpr = Math.min(STEPS[0], dpr);
  }

  /** Told the time between two full-rate frames. True when `dpr` has changed. */
  feed(ms: number): boolean {
    // A single long stop is something else at work, not slow painting. Several in a row are slow painting.
    const lone = ms > LONG_STOP && !this.stopped;
    this.stopped = ms > LONG_STOP;
    if (lone) return false;
    if (this.warm < WARM_UP_MS) {
      this.warm += ms;
      return false;
    }
    this.ms += ms;
    this.frames += 1;
    if (this.ms < WINDOW_MS) return false;
    const average = this.ms / this.frames;
    this.rest();
    if (average <= TOO_SLOW) return false;
    const lower = STEPS.find((step) => step < this.dpr - 0.01);
    if (lower === undefined) {
      if (average > STILL_TOO_SLOW) this.halved = true;
      return false;
    }
    this.dpr = lower;
    return true;
  }

  /** The full rate was interrupted: measuring starts again. */
  rest(): void {
    this.ms = 0;
    this.frames = 0;
  }
}
