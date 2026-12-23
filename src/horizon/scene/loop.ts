import { Governor, frameGap } from './pace';
import type { PaceState } from './pace';

interface Job {
  frame: (dt: number) => void;
  /** What the picture is doing, after a frame. */
  state: () => Omit<PaceState, 'hidden' | 'idle'>;
  /** The device cannot keep up: `governor.dpr` is lower now. */
  lower: () => void;
}

/** Longest step the picture takes at once, in seconds. */
const MAX_STEP = 0.1;

/** Calls for frames as often as the picture needs them, and not at all when nothing moves. */
export class Loop {
  readonly governor = new Governor(window.devicePixelRatio || 1);
  private running = false;
  private raf = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastFrame = 0;
  private wasFull = false;
  private touched = 0;
  /** A calm frame that would come before this is put off to the screen's next one. */
  private due = 0;

  constructor(private readonly job: Job) {}

  /** Seconds since the last touch or change. */
  get idle(): number {
    return (performance.now() - this.touched) / 1000;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    document.addEventListener('visibilitychange', this.shown);
    this.wake();
  }

  stop(): void {
    this.running = false;
    document.removeEventListener('visibilitychange', this.shown);
    this.rest();
  }

  /** Keeps the picture moving after any touch. */
  wake(): void {
    this.touched = performance.now();
    this.draw();
  }

  /** One more frame, as soon as possible. */
  draw(): void {
    this.due = 0;
    if (!this.running || this.raf || document.hidden) return;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.raf = requestAnimationFrame(this.tick);
  }

  private readonly shown = (): void => {
    if (document.hidden) this.rest();
    else this.wake();
  };

  private rest(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.wasFull = false;
  }

  private readonly tick = (now: number): void => {
    if (now < this.due) {
      this.raf = requestAnimationFrame(this.tick);
      return;
    }
    this.raf = 0;
    const ms = now - this.lastFrame;
    this.lastFrame = now;
    const inARow = this.wasFull;
    if (!inARow) this.governor.rest();
    else if (this.governor.feed(ms)) this.job.lower();
    try {
      // After a rest the first frame is an ordinary one, not a leap. On a very slow device every frame is a long one.
      this.job.frame(ms > 0 && (inARow || ms < 250) ? Math.min(MAX_STEP, ms / 1000) : 0.016);
    } finally {
      this.next();
    }
  };

  private next(): void {
    this.wasFull = false;
    // Something in the frame may have asked for the next one already.
    if (!this.running || this.raf) return;
    const wanted = frameGap({ ...this.job.state(), hidden: document.hidden, idle: this.idle });
    if (wanted === null) return;
    const gap = this.governor.halved ? Math.max(wanted, 1000 / 30) : wanted;
    if (gap === 0) {
      this.wasFull = true;
      this.raf = requestAnimationFrame(this.tick);
      return;
    }
    // The timer ends a little early and the screen's own rhythm does the rest.
    const spent = performance.now() - this.lastFrame;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.draw();
      this.due = this.lastFrame + gap - 4;
    }, Math.max(0, gap - spent - 10));
  }
}
