import { createContext, useCallback, useContext } from 'react';
import type { LayerName } from '../types';
import type { Scene } from '../scene';

/** The living picture behind the page; null until the canvas is there. */
export const SceneContext = createContext<Scene | null>(null);

export const useScene = (): Scene | null => useContext(SceneContext);

/** A ref for an element the scene moves, fades and colours itself. */
export function useLayer(name: LayerName): (el: HTMLElement | null) => void {
  const scene = useScene();
  return useCallback((el: HTMLElement | null) => scene?.layer(name, el), [scene, name]);
}
