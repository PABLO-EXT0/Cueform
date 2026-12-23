import { makeLand, tendLand } from '../lands';
import { Spring } from '../spring';
import type { Land, Place, PlaceEntry } from '../types';
import { move } from './motion';
import { FAR, aliveWindow, arriveAt, followBy, indexOf, isSearch, isSigned, ridgeAt, riseDelay } from './plan';

/** Ridges further from their new place than this jump there instead of gliding. */
const JUMP = 20;
/** Ridges that pass at the end of a long way. */
const LAST = 6;
/** Too low to be seen. */
const DOWN = 0.02;

/** The place you travel through, and every ridge that is alive in it. */
export class Ground {
  /** Which ridge is in front. */
  readonly travel = new Spring(0, 52, 12.5);
  /** All living ridges, in no order. */
  lands: Land[] = [];
  entries: PlaceEntry[] = [];
  private id: string | null = null;
  private index = new Map<string, number>();
  private readonly living = new Map<string, Land>();
  /** Seconds until a ridge rises. */
  private readonly rising = new Map<Land, number>();

  get count(): number {
    return this.entries.length;
  }

  get(key: string): Land | undefined {
    return this.living.get(key);
  }

  placeOf(key: string): number | undefined {
    return this.index.get(key);
  }

  get front(): PlaceEntry | null {
    return this.entries[ridgeAt(this.travel.x, this.count)] ?? null;
  }

  /** Glides to a ridge. Only the last part of a long way is seen. */
  travelTo(i: number): void {
    const { travel } = this;
    const way = i - travel.x;
    if (Math.abs(way) > FAR) travel.x = i - Math.sign(way) * LAST;
    travel.to = i;
  }

  /** `wait` is how long the opening still keeps ridges down. */
  setPlace(place: Place, stageKey: string | null, wait: number): void {
    const { travel } = this;
    const before = this.entries;
    const beforeIndex = this.index;
    // The songs of a new place often come a moment after it was opened.
    const arrived = place.id !== this.id || before.length === 0;
    this.id = place.id;
    this.entries = place.entries;
    this.index = indexOf(place.entries);
    if (arrived) {
      const at = arriveAt(place.id, this.index, stageKey);
      if (Math.abs(at - travel.x) > FAR) travel.set(at);
      else travel.to = at;
    } else if (isSearch(place.id)) {
      this.travelTo(0);
    } else {
      this.shift(followBy(before, ridgeAt(travel.to, before.length), this.index));
      travel.to = Math.min(travel.to, Math.max(0, this.count - 1));
    }
    for (const land of this.living.values()) this.join(land, wait);
    this.fill((key) => arrived || !beforeIndex.has(key), wait);
  }

  /** Renumbers the line without anything moving on screen. */
  private shift(by: number): void {
    if (!by) return;
    this.travel.x += by;
    this.travel.to += by;
    for (const { pos } of this.living.values()) {
      pos.x += by;
      pos.to += by;
    }
  }

  /** Gives a living ridge its position in the place, or lets it sink. */
  private join(land: Land, wait: number): void {
    const i = this.index.get(land.key);
    if (i === undefined) {
      land.up.to = 0;
      land.signed = false;
      this.rising.delete(land);
      return;
    }
    land.entry = this.entries[i];
    land.signed = isSigned(this.entries, i);
    const down = land.up.to === 0 && land.up.x < 0.05;
    if (down || Math.abs(land.pos.x - i) > JUMP) {
      land.pos.set(i);
      this.raise(land, wait);
    }
    land.pos.to = i;
    land.up.to = 1;
  }

  /** The ridge of an entry, made when there is none yet. One that is not in the place stays down. */
  ensure(entry: PlaceEntry): Land {
    let land = this.living.get(entry.key);
    if (land) return land;
    const i = this.index.get(entry.key);
    land = makeLand(i === undefined ? entry : this.entries[i]);
    land.signed = i !== undefined && isSigned(this.entries, i);
    land.pos.set(i ?? this.travel.x);
    land.up.set(i === undefined ? 0 : 1);
    land.born.set(1);
    this.living.set(entry.key, land);
    this.lands.push(land);
    return land;
  }

  /** Makes the ridges near you. Those that `isNew` rise from the ground, the others are simply there. */
  fill(isNew: (key: string) => boolean = () => false, wait = 0): void {
    const { lo, hi } = aliveWindow(this.travel.x, this.count);
    for (let i = lo; i <= hi; i += 1) {
      const entry = this.entries[i];
      if (this.living.has(entry.key)) continue;
      const land = this.ensure(entry);
      if (!isNew(entry.key)) continue;
      this.raise(land, wait);
    }
  }

  /** Puts a ridge in the ground, to rise when its turn comes. */
  private raise(land: Land, wait: number): void {
    land.up.set(1);
    land.born.set(0);
    this.rising.set(land, wait + riseDelay(land.pos.x - this.travel.x));
  }

  /** While you are in a song its ridge stands up even in a place that does not have it. No other stranger does. */
  raiseStranger(stage: Land | null): void {
    for (const land of this.lands) {
      if (this.index.has(land.key)) continue;
      if (land === stage && land.up.to === 0) land.pos.set(this.travel.x);
      land.up.to = land === stage ? 1 : 0;
    }
  }

  /** Forgets ridges that can no longer be seen, unless `keep` still needs them. */
  prune(keep: (land: Land) => boolean): void {
    const { lo, hi } = aliveWindow(this.travel.x, this.count);
    const gone = this.lands.filter((land) => {
      const i = this.index.get(land.key);
      if (keep(land)) return false;
      if (i === undefined) return land.up.x < DOWN;
      const gliding = !land.pos.still && land.pos.x > lo - 1 && land.pos.x < hi + 1;
      return !gliding && (i < lo || i > hi);
    });
    if (!gone.length) return;
    for (const land of gone) {
      this.living.delete(land.key);
      this.rising.delete(land);
    }
    this.lands = this.lands.filter((land) => this.living.get(land.key) === land);
  }

  /** One frame. `open` once ridges may rise; when `calm` they do so at once. True while something moves. */
  step(dt: number, open: boolean, calm: boolean): boolean {
    let moving = move(this.travel, dt);
    if (open) {
      for (const [land, left] of this.rising) {
        if (!calm && (left > dt || !land.ready)) {
          this.rising.set(land, Math.max(0, left - dt));
        } else {
          land.born.to = 1;
          this.rising.delete(land);
        }
      }
    }
    if (this.rising.size > 0) moving = true;
    for (const land of this.lands) {
      if (tendLand(land, dt)) moving = true;
      for (const spring of [land.pos, land.up, land.born, land.slide, land.reach, land.row, land.queued]) {
        if (move(spring, dt)) moving = true;
      }
    }
    return moving;
  }
}
