import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { EQ_BAND_LABELS } from '../../services/desktopAudio';
import { useEqualizer } from '../shared/useEqualizer';
import { bandAt, gainAtY, yForGain } from './eqCurve';

function paint(canvas: HTMLCanvasElement, bands: number[], focused: number): void {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const x = canvas.getContext('2d');
  if (!x || w === 0 || h === 0) return;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = w * ratio;
  canvas.height = h * ratio;
  x.scale(ratio, ratio);
  const style = getComputedStyle(canvas);
  const color = (name: string) => style.getPropertyValue(name).trim();
  const Y = (v: number) => yForGain(v, h);
  const X = (i: number) => ((i + 0.5) * w) / bands.length;

  x.strokeStyle = color('--line');
  x.lineWidth = 1;
  for (const v of [12, 6, 0, -6, -12]) {
    x.beginPath();
    x.moveTo(0, Y(v));
    x.lineTo(w, Y(v));
    x.stroke();
  }

  x.beginPath();
  x.moveTo(-5, Y(bands[0]));
  x.lineTo(X(0), Y(bands[0]));
  for (let i = 1; i < bands.length; i += 1) {
    const mid = (X(i - 1) + X(i)) / 2;
    x.bezierCurveTo(mid, Y(bands[i - 1]), mid, Y(bands[i]), X(i), Y(bands[i]));
  }
  x.lineTo(w + 5, Y(bands[bands.length - 1]));
  x.strokeStyle = color('--ink');
  x.lineWidth = 5;
  x.stroke();

  bands.forEach((v, i) => {
    x.save();
    x.translate(X(i), Y(v));
    x.rotate(Math.PI / 4);
    x.fillStyle = color('--canvas');
    x.fillRect(-15, -15, 30, 30);
    x.fillStyle = color('--acc');
    x.fillRect(-10, -10, 20, 20);
    if (focused === i) {
      x.strokeStyle = color('--ink');
      x.lineWidth = 2;
      x.strokeRect(-14, -14, 28, 28);
    }
    x.restore();
  });
}

/** The equalizer as one curve. Drag anywhere to move the nearest band; the hidden sliders serve keys and screen readers. */
export function EqCurve() {
  const bands = useEqualizer((s) => s.bands);
  const setBand = useEqualizer((s) => s.setBand);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inputs = useRef<Array<HTMLInputElement | null>>([]);
  const dragging = useRef(-1);
  const [focused, setFocused] = useState(-1);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const draw = () => paint(canvas, bands, focused);
    draw();
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(draw) : null;
    resize?.observe(canvas);
    const theme = new MutationObserver(draw);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      resize?.disconnect();
      theme.disconnect();
    };
  }, [bands, focused]);

  const drag = (e: PointerEvent<HTMLDivElement>) => {
    const band = dragging.current;
    if (band < 0) return;
    const box = e.currentTarget.getBoundingClientRect();
    const gain = gainAtY(e.clientY - box.top, box.height);
    // The bridge persists and calls the backend on every write, so only write real changes.
    if (gain !== useEqualizer.getState().bands[band]) setBand(band, gain);
  };
  const stop = () => {
    dragging.current = -1;
  };

  return (
    <>
      <div
        data-testid="eq-curve"
        className="sound-curve"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          const box = e.currentTarget.getBoundingClientRect();
          dragging.current = bandAt(e.clientX - box.left, box.width);
          e.currentTarget.setPointerCapture?.(e.pointerId);
          inputs.current[dragging.current]?.focus({ preventScroll: true });
          drag(e);
        }}
        onPointerMove={drag}
        onPointerUp={stop}
        onPointerCancel={stop}
      >
        <canvas ref={canvasRef} aria-hidden="true" />
        {EQ_BAND_LABELS.map((label, i) => (
          <input
            key={label}
            ref={(el) => {
              inputs.current[i] = el;
            }}
            type="range"
            min={-12}
            max={12}
            step={0.5}
            value={bands[i] ?? 0}
            aria-label={`${label} gain`}
            aria-valuetext={`${bands[i] ?? 0} dB`}
            style={{ left: `${i * 20}%` }}
            onChange={(e) => setBand(i, Number(e.target.value))}
            onFocus={() => setFocused(i)}
            onBlur={() => setFocused(-1)}
          />
        ))}
      </div>
      <div className="sound-labels">
        {EQ_BAND_LABELS.map((label, i) => (
          <div key={label}>
            <b className="tabular-nums">
              {(bands[i] ?? 0) > 0 ? '+' : ''}
              {bands[i] ?? 0} dB
            </b>
            {label}
          </div>
        ))}
      </div>
    </>
  );
}
