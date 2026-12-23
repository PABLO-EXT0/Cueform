import { useCallback, useEffect, useRef } from 'react';
import type { LyricLine } from '../../types';
import { playheadMs } from '../../components/tape/playhead';
import { onTapeData, wordsOf } from '../../components/tape/tapeData';
import { lineAt, sungPart } from '../../components/tape/useSongTape';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { isRtl } from '../lettering';
import { useView } from '../store';
import { useLayer, useScene } from './SceneContext';
import './words.css';

export interface WordsAt {
  /** Index of the line in the sky, or -1 for none. */
  line: number;
  /** How many of its words are sung. */
  sung: number;
}

const NONE: WordsAt = { line: -1, sung: 0 };
/** The same pace as `sungPart`: about 450 ms a word, at least 600 ms a line. */
const WORD_MS = 450;
const LINE_MS = 600;
/** A sung line stays this long more when the next one is far away. */
const STAY_MS = 3500;
/** Words are shown a little before they are sung. */
const LEAD_MS = 120;
const OUT_MS = 420;
const MIN_PX = 26;

const wordList = (text: string): string[] => text.split(/\s+/).filter(Boolean);

/** Which line stands in the sky at `ms`, and how many of its words are sung. */
export function wordsAt(lines: LyricLine[], ms: number): WordsAt {
  const i = lineAt(lines, ms);
  if (i < 0) return NONE;
  const line = lines[i];
  const list = wordList(line.text);
  if (list.length === 0 || line.text.trim() === '♪') return NONE;
  const next = lines[i + 1];
  const end = Math.min(
    next ? next.timeMs : Number.POSITIVE_INFINITY,
    line.timeMs + list.length * WORD_MS + LINE_MS + STAY_MS,
  );
  if (ms >= end) return NONE;

  const part = sungPart(lines, i, ms);
  if (part >= 1) return { line: i, sung: list.length };
  // Long words take longer to sing, so they count for more of the line.
  const weights = list.map((w) => [...w].length + 2);
  const target = part * weights.reduce((sum, w) => sum + w, 0);
  let acc = 0;
  let sung = 0;
  while (sung < list.length && acc < target) {
    acc += weights[sung];
    sung += 1;
  }
  return { line: i, sung };
}

function lineElement(line: LyricLine): { el: HTMLParagraphElement; words: HTMLElement[] } {
  const el = document.createElement('p');
  el.dir = 'auto';
  if (isRtl(line.text)) el.classList.add('hz-rtl');
  const words: HTMLElement[] = [];
  wordList(line.text).forEach((text, k) => {
    if (k > 0) el.append(' ');
    const span = document.createElement('span');
    span.textContent = text;
    el.append(span);
    words.push(span);
  });
  if (line.translation) {
    const tr = document.createElement('span');
    tr.className = 'hz-words-tr';
    tr.dir = 'auto';
    tr.textContent = line.translation;
    el.append(tr);
  }
  return { el, words };
}

/** Smaller until the line is at most three lines high. Measured once, when the line appears. */
function fit(el: HTMLElement): void {
  let px = Number.parseFloat(getComputedStyle(el).fontSize);
  while (el.offsetHeight > px * 3.1 && px > MIN_PX) {
    px = Math.max(MIN_PX, px * 0.94);
    el.style.fontSize = `${px}px`;
  }
}

/** Big words in the sky, filled as they are sung. */
export function Words() {
  const scene = useScene();
  const { view } = useView();
  const layer = useLayer('words');
  const box = useRef<HTMLDivElement | null>(null);
  const setBox = useCallback(
    (el: HTMLDivElement | null) => {
      box.current = el;
      layer(el);
    },
    [layer],
  );

  useEffect(() => {
    const root = box.current;
    if (!root) return;
    const active = view === 'song';
    let lines: LyricLine[] = [];
    let shown: LyricLine | null = null;
    let shownEl: HTMLParagraphElement | null = null;
    let spans: HTMLElement[] = [];
    let sungCount = 0;
    let singing = false;
    let raf = 0;

    const playing = () => active && usePlayerStore.getState().playback.status === 'playing';

    const sync = () => {
      const track = usePlayerStore.getState().playback.currentTrack;
      const found = track ? wordsOf(track) : null;
      lines = found?.synced ? found.lines : [];
      const at = active ? wordsAt(lines, playheadMs() + LEAD_MS) : NONE;
      const line = at.line >= 0 ? lines[at.line] : null;
      if (line !== shown) {
        if (shownEl) {
          const old = shownEl;
          old.classList.remove('hz-in');
          old.classList.add('hz-out');
          window.setTimeout(() => old.remove(), OUT_MS);
        }
        shown = line;
        shownEl = null;
        spans = [];
        sungCount = 0;
        if (line) {
          const made = lineElement(line);
          shownEl = made.el;
          spans = made.words;
          root.append(made.el);
          fit(made.el);
          void made.el.offsetHeight;
          made.el.classList.add('hz-in');
        }
      }
      if (at.sung !== sungCount) {
        sungCount = at.sung;
        spans.forEach((span, k) => span.classList.toggle('hz-sung', k < at.sung));
      }
      const on = line !== null;
      if (on !== singing) {
        singing = on;
        scene?.sing(on);
      }
    };

    const loop = () => {
      sync();
      raf = playing() ? requestAnimationFrame(loop) : 0;
    };
    const restart = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      sync();
      if (playing()) raf = requestAnimationFrame(loop);
    };

    const unsubscribe = [usePlayerStore.subscribe(restart), onTapeData(restart)];
    restart();
    return () => {
      cancelAnimationFrame(raf);
      unsubscribe.forEach((fn) => fn());
      if (singing) scene?.sing(false);
      root.replaceChildren();
    };
  }, [scene, view]);

  return <div ref={setBox} className="hz-words" aria-hidden="true" />;
}
