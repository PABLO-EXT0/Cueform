import { computeRows } from '../layout';
import { clamp } from '../math';
import { Spring } from '../spring';
import type { Land, Layout, QueueEntry, Rows } from '../types';
import { move } from './motion';
import { rowWhile, sameQueue, withMoved } from './plan';

/** How long a new order made by hand waits for the player to agree. */
const TRUST = 1.5;
const FRICTION = 3.2;
/** How far rows can be pulled past an end. */
const GIVE = 110;
/** Without a push for this long, rows pulled past an end go back. */
const REST = 0.14;

interface Carrying {
  land: Land;
  /** Row it had when it was lifted. The hand's way counts from there, also when the song changes meanwhile. */
  start: number;
  from: number;
  to: number;
  /** How far the hand has taken it along the rows. */
  dy: number;
}

/** The coming songs lying flat as rows: their order, scrolling, and the row in the hand. */
export class Route {
  readonly scroll = new Spring(0, 120, 22);
  rows: Rows;
  /** The order on screen. */
  list: QueueEntry[] = [];
  private queue: QueueEntry[] = [];
  private rowOf = new Map<string, number>();
  private readonly newcomers = new Set<string>();
  private held: Carrying | null = null;
  /** Seconds left before an order made by hand is given up. */
  private trust = 0;
  private fling = 0;
  private rest = 0;
  private L: Layout;

  constructor(L: Layout) {
    this.L = L;
    this.rows = computeRows(L, 0, 0);
  }

  get carried(): Land | null {
    return this.held?.land ?? null;
  }

  setLayout(L: Layout): void {
    this.L = L;
    this.measure();
  }

  private measure(): void {
    this.rows = computeRows(this.L, this.list.length, this.scroll.x);
  }

  /** What the player says the queue is. True when that is another order than before. */
  setQueue(queue: QueueEntry[], lands: Land[]): boolean {
    const same = sameQueue(queue, this.queue);
    this.queue = queue;
    if (same) return false;
    this.trust = 0;
    this.show(queue, lands);
    return true;
  }

  private show(list: QueueEntry[], lands: Land[]): void {
    const before = this.rowOf;
    this.list = list;
    this.rowOf = new Map(list.map((e, i) => [e.key, i]));
    this.newcomers.clear();
    if (before.size) for (const e of list) if (!before.has(e.key)) this.newcomers.add(e.key);
    const { held } = this;
    if (held) {
      const row = this.rowOf.get(held.land.key);
      if (row === undefined || row < 1) {
        this.held = null;
      } else {
        held.from = row;
      }
    }
    this.measure();
    this.follow();
    for (const land of lands) this.seat(land);
  }

  /** Sends a ridge to its row. */
  seat(land: Land): void {
    const i = this.rowOf.get(land.key) ?? -1;
    land.rowIndex = i;
    land.queued.to = i < 0 ? 0 : 1;
    if (i < 0) return;
    if (land.queued.x < 0.05) land.row.set(this.list.length);
    if (land !== this.carried) land.row.to = this.held ? rowWhile(i, this.held.from, this.held.to) : i;
  }

  /** A ridge that has just been made lies in its row already, unless its song has just joined the queue. */
  seatNew(land: Land): void {
    this.seat(land);
    if (land.rowIndex < 0 || this.newcomers.delete(land.key)) return;
    land.row.set(land.row.to);
    land.queued.set(1);
  }

  /** Rows that can be seen. */
  get seen(): { lo: number; hi: number } {
    const { top, tall, scroll } = this.rows;
    const lo = Math.max(0, Math.floor((scroll - top) / tall));
    return { lo, hi: Math.min(this.list.length - 1, Math.ceil((scroll + this.L.h - top) / tall)) };
  }

  /** This ridge is a row in sight, or on its way out of the rows. */
  needs(land: Land): boolean {
    if (land === this.carried) return true;
    const { lo, hi } = this.seen;
    if (land.rowIndex >= 0 && land.rowIndex >= lo && land.rowIndex <= hi) return true;
    return !land.queued.still;
  }

  // ---------- scrolling ----------

  scrollBy(by: number): void {
    const { scroll, rows } = this;
    const goal = scroll.x + by;
    const end = clamp(goal, 0, rows.max);
    // Past an end the rows give way less and less.
    const beyond = scroll.x < 0 || scroll.x > rows.max ? Math.abs(scroll.x - end) : 0;
    if (goal === end || Math.sign(goal - end) !== Math.sign(by)) scroll.set(goal);
    else scroll.set(clamp(end + Math.sign(by) * beyond + (goal - end - Math.sign(by) * beyond) * 0.4 * (1 - beyond / GIVE), end - GIVE, end + GIVE));
    this.fling = 0;
    this.rest = REST;
    this.measure();
  }

  flingBy(speed: number): void {
    this.fling = speed;
    this.rest = 0;
  }

  /** The route is opened: from its first row, with everything lying in its place. */
  open(): void {
    this.newcomers.clear();
    this.scroll.set(0);
    this.fling = 0;
    this.measure();
  }

  // ---------- by hand ----------

  /** Lifts a row and moves it `dy` away from where it lay; scrolling counts in `dy` as well. */
  carry(land: Land, dy: number, lands: Land[]): void {
    if (land.rowIndex < 1) return;
    if (this.held?.land !== land) {
      this.held = { land, start: land.rowIndex, from: land.rowIndex, to: land.rowIndex, dy };
    }
    this.held.dy = dy;
    this.follow();
    for (const l of lands) this.seat(l);
  }

  private follow(): void {
    const { held, rows } = this;
    if (!held) return;
    held.land.row.set(held.start + held.dy / rows.tall);
    held.to = clamp(Math.round(held.land.row.x), 1, rows.count - 1);
  }

  /** Puts the row down. Returns the move, in rows. */
  drop(lands: Land[]): { from: number; to: number } | null {
    const { held, list } = this;
    if (!held) return null;
    this.held = null;
    const { from, to } = held;
    if (from === to) {
      this.seat(held.land);
      return null;
    }
    // The player may not have heard of the last change yet, so the rows are named as it knows them.
    const asked = { from: this.playerRow(list[from].key), to: this.playerRow(list[to].key) };
    this.trust = TRUST;
    this.show(withMoved(list, from, to), lands);
    return asked.from < 0 || asked.to < 0 ? null : asked;
  }

  private playerRow(key: string): number {
    return this.queue.findIndex((e) => e.key === key);
  }

  /** Takes a row out. Returns the row the player has it in. */
  remove(land: Land, lands: Land[]): number | null {
    const row = this.rowOf.get(land.key);
    if (row === undefined || row < 1) return null;
    this.trust = TRUST;
    this.show(this.list.filter((_, i) => i !== row), lands);
    // It has left sideways, so it does not sink away from its row as well.
    land.queued.set(0);
    land.slide.set(0);
    return this.playerRow(land.key);
  }

  // ---------- every frame ----------

  step(dt: number, lands: Land[]): boolean {
    if (this.trust > 0) {
      this.trust -= dt;
      if (this.trust <= 0) this.show(this.queue, lands);
    }
    const moving = this.glide(dt);
    this.measure();
    return moving || this.trust > 0 || this.held !== null;
  }

  private glide(dt: number): boolean {
    const { scroll } = this;
    const { max } = this.rows;
    const beyond = scroll.x < 0 || scroll.x > max;
    if (this.fling) {
      scroll.set(scroll.x + this.fling * dt);
      this.fling *= Math.exp(-dt * (beyond ? FRICTION * 6 : FRICTION));
      if (Math.abs(this.fling) < 20) this.fling = 0;
      return true;
    }
    if (this.rest > 0) {
      this.rest -= dt;
      return true;
    }
    scroll.to = clamp(scroll.to, 0, max);
    return move(scroll, dt);
  }
}
