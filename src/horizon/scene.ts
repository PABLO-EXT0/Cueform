import type { Hands, LayerName, SceneEvents, SceneInput, Inset } from './types';

/** The living picture: springs, ridges and every frame. React tells it what is true through `set`. */
export class Scene {
  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly events: SceneEvents,
  ) {
    throw new Error('todo');
  }

  /** What `input.ts` moves the picture with. */
  get hands(): Hands {
    throw new Error('todo');
  }

  set(_input: Partial<SceneInput>): void {
    throw new Error('todo');
  }

  /** Hands an element to the scene, which moves, fades and colours it. Null takes it back. */
  layer(_name: LayerName, _el: HTMLElement | null): void {
    throw new Error('todo');
  }

  resize(_w: number, _h: number, _inset: Inset): void {
    throw new Error('todo');
  }

  /** Told by the big words: while someone sings, the birds and the kite stay away. */
  sing(_on: boolean): void {
    throw new Error('todo');
  }

  start(): void {
    throw new Error('todo');
  }

  stop(): void {
    throw new Error('todo');
  }
}
