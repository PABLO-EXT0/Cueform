import { clamp } from '../math';
import type { Scene } from '../scene';
import type { Hands, Land } from '../types';
import { ridgeAt } from './plan';

/** How long a wheel must rest before the land settles on a ridge. */
const WHEEL_REST_MS = 140;
/** A row dropped sideways is taken out once it has left the screen. */
const SLIDE_MS = 170;

/** What touch, mouse and keys can do to the scene. */
export function makeHands(scene: Scene): Hands {
  const { ground, route, dive } = scene;
  const { travel } = ground;
  let reached: Land | null = null;
  let wheel: ReturnType<typeof setTimeout> | undefined;

  /** Any new way of travelling ends the wheel's own settling. */
  const travelOn = (to: number): void => {
    clearTimeout(wheel);
    travel.to = to;
    scene.wake();
  };

  return {
    get layout() {
      return scene.layout;
    },
    get view() {
      return scene.view;
    },
    events: scene.events,
    at: (x, y) => scene.at(x, y),
    isStage: (land) => scene.isStage(land),
    onSun: (x, y) => scene.onSun(x, y),
    onSkyline: (y) => scene.view === 'song' && y > scene.layout.songLine - 46 && y < scene.layout.songLine + 34,
    reach: (land, x) => {
      scene.pointerX = x;
      if (land !== reached) {
        if (reached) reached.reach.to = 0;
        if (land) land.reach.to = 1;
        reached = land;
      }
      scene.wake();
    },
    wake: () => scene.wake(),

    get travel() {
      return travel.x;
    },
    get count() {
      return ground.count;
    },
    drift: (to) => {
      travel.x = clamp(to, -0.45, Math.max(-0.45, ground.count - 0.6));
      travel.v = 0;
      travelOn(travel.x);
    },
    settle: (speed) => {
      travel.v = speed;
      travelOn(ridgeAt(travel.x + speed * (0.32 + Math.min(1.1, ground.count / 260)), ground.count));
    },
    roll: (by) => {
      travelOn(clamp(travel.to + by, -0.3, Math.max(-0.3, ground.count - 0.7)));
      wheel = scene.after(WHEEL_REST_MS, () => travelOn(ridgeAt(travel.to, ground.count)));
    },
    step: (by) => {
      ground.travelTo(ridgeAt(Math.round(travel.to) + by, ground.count));
      travelOn(travel.to);
    },
    travelTo: (land) => {
      const i = ground.placeOf(land.key);
      if (i !== undefined) travelOn(i);
    },

    timeAt: (x) => scene.timeAt(x),
    scrub: (ms) => {
      scene.scrub(ms);
      scene.wake();
    },

    sink: (part) => {
      dive.x = clamp(part);
      dive.v = 0;
      scene.wake();
    },

    get rows() {
      return route.rows;
    },
    scrollRows: (by) => {
      route.scrollBy(by);
      scene.wake();
    },
    flingRows: (speed) => {
      route.flingBy(speed);
      scene.wake();
    },
    slideRow: (land, dx) => {
      land.slide.set(Math.min(0, dx));
      scene.wake();
    },
    dropSlide: (land, off) => {
      land.slide.to = off ? -scene.layout.w * 1.2 : 0;
      scene.wake();
      if (!off) return;
      scene.after(SLIDE_MS, () => {
        const row = route.remove(land, ground.lands);
        if (row === null) land.slide.to = 0;
        else scene.events.removeQueue(row);
        scene.wake();
      });
    },
    carry: (land, dy) => {
      route.carry(land, dy, ground.lands);
      scene.wake();
    },
    dropRow: () => {
      const move = route.drop(ground.lands);
      if (move) scene.events.moveQueue(move.from, move.to);
      scene.wake();
    },
  };
}
