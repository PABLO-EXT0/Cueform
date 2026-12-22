import { useLayoutEffect, type RefObject } from 'react';

/**
 * Sets the element's font-size to the largest whole px in [min, max] at which its text fits its own box.
 * Titles and lyric lines are long and unpredictable, so the size is searched rather than guessed.
 * When the element has a child wrapper, that wrapper's height is what must fit the content box:
 * a bottom-aligned, overflow-hidden box reports scrollHeight with glyph overhang, which never fits.
 */
export function useFitText(ref: RefObject<HTMLElement | null>, text: string, max: number, min: number): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;

    const fits = () => {
      if (el.scrollWidth > el.clientWidth) return false;
      const inner = el.firstElementChild;
      if (!(inner instanceof HTMLElement)) return el.scrollHeight <= el.clientHeight;
      const cs = getComputedStyle(el);
      const contentH = el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      return inner.offsetHeight <= contentH;
    };

    const fit = () => {
      // Hidden elements measure as zero; wait for the next resize instead of guessing.
      if (el.clientWidth === 0 || el.clientHeight === 0) return;
      let lo = Math.floor(min);
      let hi = Math.ceil(max);
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        el.style.fontSize = `${mid}px`;
        if (fits()) lo = mid;
        else hi = mid - 1;
      }
      el.style.fontSize = `${lo}px`;
    };

    fit();
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    resize?.observe(el);
    let live = true;
    void document.fonts?.ready.then(() => {
      if (live) fit();
    });
    return () => {
      live = false;
      resize?.disconnect();
    };
  }, [ref, text, max, min]);
}
