import type { Spring } from '../spring';

/** Steps a spring only while it has somewhere to go. True while it moves. */
export function move(spring: Spring, dt: number): boolean {
  if (spring.still) {
    spring.x = spring.to;
    spring.v = 0;
    return false;
  }
  spring.step(dt);
  return true;
}
