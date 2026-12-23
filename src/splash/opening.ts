import { clamp } from '../horizon/math';
import { Spring } from '../horizon/spring';

/** CSS pixels per unit of the logo's 100 x 100 drawing. Android's own launch screen shows it at this size too. */
export const UNIT = 1.65;

/** Longest step in seconds. The app mounts meanwhile and holds up frames; the picture waits rather than jumps. */
const MAX_STEP = 1 / 30;
/** Once the scene is running the two keep the same time, so this is the scene's longest step. */
const MAX_STEP_PARTING = 0.1;
const TURN_AT = 0.36;
/** How far the logo has turned when the blocks may part. */
const TURNED = 0.985;
const LONGEST_WAIT = 2.5;
const LINE_STAYS = 0.16;
/** The scene lets its clouds down in this time; until then the coral block stands in for them. */
const CLOUDS_DOWN = 1.08;
/** A place that is still loading holds the scene's opening back this long at most. */
const PLACE_WAIT = 1.2;
const HAND_OVER = 0.14;
const STILL = 0.35;
const FADE = 0.2;

export interface Around {
  /** What is behind the splash can be shown. */
  ready: boolean;
  /** The landscape is behind it, and not another screen. */
  land: boolean;
  /** No movement is wanted. */
  calm: boolean;
}

/** How far the picture moves on when the last frame was `gap` seconds ago. */
export function stepOf(gap: number, phase: Opening['phase']): number {
  return clamp(gap, 0, phase === 'logo' ? MAX_STEP : MAX_STEP_PARTING);
}

/** The course of the splash: the logo, turning, waiting for the app, parting, gone. */
export class Opening {
  phase: 'logo' | 'parting' | 'gone' = 'logo';
  /** Without movement: only a logo that goes away. */
  still = false;
  alpha = 1;
  /** Height of the playhead over its place, in units of the logo. */
  readonly hop = new Spring(0, 170, 13);
  /** 0 the logo, 1 the two blocks above and below the horizon. */
  turn = new Spring(0, 80, 15.5);
  /** The coral block on its way up, the yellow one on its way down, the line on its way out. */
  readonly rise = new Spring(0, 60, 13.5);
  readonly sink = new Spring(0, 40, 11.5);
  readonly leave = new Spring(0, 60, 13);

  private t = 0;
  private waited = 0;
  private parted = 0;
  private landed = 0;
  private hurried = false;

  constructor() {
    this.hop.v = 760;
    this.turn.to = 1;
  }

  /** Straight on to the parting, only faster. */
  skip(): void {
    if (this.phase !== 'logo' || this.hurried) return;
    this.hurried = true;
    const { x, v } = this.turn;
    this.turn = new Spring(x, 420, 38);
    this.turn.v = v;
    this.turn.to = 1;
  }

  step(gap: number, now: Around): void {
    if (this.phase === 'gone') return;
    const dt = stepOf(gap, this.phase);
    this.waited += Math.max(0, gap);
    this.t += dt;
    if (this.phase === 'logo') {
      this.still = now.calm;
      if (!this.still) {
        this.hop.step(dt);
        if (this.hurried || this.t > TURN_AT) this.turn.step(dt);
      }
      const done = this.still ? this.hurried || this.t >= STILL : this.turn.x > TURNED;
      if (done && (now.ready || this.waited >= LONGEST_WAIT)) this.phase = 'parting';
      return;
    }
    this.parted += dt;
    if (this.still) this.end(this.parted, FADE);
    else this.part(dt, now);
  }

  private part(dt: number, now: Around): void {
    this.hop.step(dt);
    this.turn.step(dt);
    this.rise.to = 1;
    this.sink.to = 1;
    if (this.parted > LINE_STAYS) this.leave.to = 1;
    for (const spring of [this.rise, this.sink, this.leave]) spring.step(dt);
    if (now.ready || this.parted > PLACE_WAIT) this.landed += dt;
    // Without a landscape the blocks leave the window, so there is nothing to hand over.
    if (!now.land) this.end(this.parted - 0.8, 0);
    else this.end(this.landed - CLOUDS_DOWN, HAND_OVER);
  }

  private end(since: number, length: number): void {
    if (since < 0) return;
    this.alpha = length > 0 ? clamp(1 - since / length) : 0;
    if (this.alpha === 0) this.phase = 'gone';
  }
}
