import type { Hands } from './types';

/** Touch, mouse and wheel on the canvas. Returns a function that lets go of everything. */
export function attachPointer(_canvas: HTMLCanvasElement, _hands: Hands): () => void {
  throw new Error('todo');
}

/** Keys that travel, play and seek while nothing else has them. Returns a function that stops listening. */
export function attachKeys(_hands: Hands, _on: { search: () => void; back: () => void; enter: () => void }): () => void {
  throw new Error('todo');
}
