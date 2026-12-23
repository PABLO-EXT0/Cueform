import type { LayerName } from '../types';

interface Part {
  el: HTMLElement;
  written: Map<string, string>;
}

/** The elements the scene moves itself. Writes to the page only what is new. */
export class Layers {
  /** A name may have several elements: the search field lies over the bar at the top. */
  private readonly parts = new Map<LayerName, Part[]>();
  private left = false;

  /** `null` does not say which element has gone, so `sweep` looks for it once it has left the page. */
  put(name: LayerName, el: HTMLElement | null): void {
    if (!el) {
      this.left = true;
      return;
    }
    const parts = this.parts.get(name) ?? [];
    if (!parts.some((part) => part.el === el)) parts.push({ el, written: new Map() });
    this.parts.set(name, parts);
  }

  sweep(): void {
    if (!this.left) return;
    this.left = false;
    for (const [name, parts] of this.parts) this.parts.set(name, parts.filter(({ el }) => el.isConnected));
  }

  /** An empty value gives the word back to the style sheet. */
  style(name: LayerName, property: string, value: string): void {
    for (const { el, written } of this.parts.get(name) ?? []) {
      if (written.get(property) === value) continue;
      written.set(property, value);
      el.style.setProperty(property, value);
    }
  }

  text(name: LayerName, value: string): void {
    for (const { el, written } of this.parts.get(name) ?? []) {
      if (written.get('text') === value) continue;
      written.set('text', value);
      el.textContent = value;
    }
  }

  /** Opacity, and out of reach of fingers and screen readers when it cannot be seen. */
  fade(name: LayerName, opacity: number): void {
    this.style(name, 'opacity', opacity.toFixed(2));
    this.style(name, 'visibility', opacity < 0.03 ? 'hidden' : '');
  }
}
