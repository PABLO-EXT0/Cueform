import { Spring } from '../spring';
import type { Ring, Score } from '../types';
import { struck } from './plan';

const BARS = 64;
const RING_LIFE = 1.6;

/** The music as movement: springs struck by the drums, rings in the sky, and 64 dancing bars. */
export class Drums {
  readonly beat = new Spring(0, 320, 12.5);
  readonly hop = new Spring(0, 260, 13);
  readonly rings: Ring[] = [];
  readonly dance = new Float32Array(BARS);

  kick(beat: number, hop: number, force: number): void {
    this.beat.v += beat;
    this.hop.v += hop;
    this.rings.push({ age: 0, force });
  }

  /** Strikes what sounded after `before` and up to `now`. True for the low drum. */
  hear(score: Score, before: number, now: number): boolean {
    if (struck(score.snares, before, now)) this.beat.v += 2.5;
    const kicked = struck(score.kicks, before, now);
    if (kicked) this.kick(7, 9, 0.35 + 0.65 * score.level(now));
    return kicked;
  }

  /** `loud` is how loud it is now, 0 when nothing plays. */
  step(dt: number, time: number, loud: number, calm: boolean): void {
    const { beat, hop, rings, dance } = this;
    if (calm) rings.length = 0;
    for (const r of rings) r.age += dt;
    while (rings.length && rings[0].age > RING_LIFE) rings.shift();
    beat.step(dt);
    hop.step(dt);
    const hit = loud > 0 ? Math.max(0, beat.x) : 0;
    for (let i = 0; i < BARS; i += 1) {
      const sway = Math.abs(Math.sin(i * 0.9 + time * 2.3) * Math.sin(i * 0.37 - time * 1.7));
      const goal = Math.min(1, loud * (0.3 + 0.7 * sway) + hit * Math.exp(-i / 10));
      dance[i] += (goal - dance[i]) * Math.min(1, dt * (goal > dance[i] ? 24 : 9));
    }
  }

  get lively(): boolean {
    return this.rings.length > 0 || !this.beat.still || !this.hop.still;
  }
}
