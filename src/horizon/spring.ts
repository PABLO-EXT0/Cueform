let calm = false;

/** With reduced motion every spring is where it is going at once. */
export function setCalm(on: boolean): void {
  calm = on;
}

/** A value that moves to `to` like a weight on a spring. */
export class Spring {
  x: number;
  to: number;
  v = 0;

  constructor(
    x = 0,
    readonly k = 240,
    readonly c = 26,
  ) {
    this.x = x;
    this.to = x;
  }

  step(dt: number): number {
    if (calm) {
      this.x = this.to;
      this.v = 0;
      return this.x;
    }
    const n = Math.max(1, Math.ceil(dt / 0.006));
    const h = dt / n;
    for (let i = 0; i < n; i += 1) {
      this.v += ((this.to - this.x) * this.k - this.v * this.c) * h;
      this.x += this.v * h;
    }
    return this.x;
  }

  set(x: number): void {
    this.x = x;
    this.to = x;
    this.v = 0;
  }

  get still(): boolean {
    return Math.abs(this.to - this.x) < 0.001 && Math.abs(this.v) < 0.001;
  }
}
