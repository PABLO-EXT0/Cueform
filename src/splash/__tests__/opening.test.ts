import { describe, expect, it } from 'vitest';
import { Opening, type Around } from '../opening';

const READY: Around = { ready: true, land: true, calm: false };
const FRAME = 1 / 60;

/** Seconds until the opening is in `phase`, at sixty frames a second. */
function until(opening: Opening, phase: Opening['phase'], around: Around = READY): number {
  let t = 0;
  while (opening.phase !== phase && t < 20) {
    opening.step(FRAME, around);
    t += FRAME;
  }
  return t;
}

describe('Opening', () => {
  it('parts after about a second and is gone soon after', () => {
    const opening = new Opening();
    const parts = until(opening, 'parting');
    expect(parts).toBeGreaterThan(0.6);
    expect(parts).toBeLessThan(1.1);
    expect(until(opening, 'gone')).toBeLessThan(1.5);
  });

  it('lifts the playhead, which is back in its place before the logo turns', () => {
    const opening = new Opening();
    let highest = 0;
    while (opening.turn.x === 0) {
      opening.step(FRAME, READY);
      highest = Math.max(highest, opening.hop.x);
    }
    expect(highest).toBeGreaterThan(20);
    expect(Math.abs(opening.hop.x)).toBeLessThan(7);
  });

  it('waits for the app, but not for ever', () => {
    const opening = new Opening();
    const waited = until(opening, 'parting', { ...READY, ready: false });
    expect(waited).toBeGreaterThan(2.4);
    expect(waited).toBeLessThan(2.6);
  });

  it('counts held up frames as waiting without jumping ahead', () => {
    const opening = new Opening();
    opening.step(3, READY);
    expect(opening.phase).toBe('logo');
    expect(opening.turn.x).toBe(0);
  });

  it('goes on faster after a tap, from where it is', () => {
    const opening = new Opening();
    for (let i = 0; i < 30; i += 1) opening.step(FRAME, READY);
    const before = opening.turn.x;
    opening.skip();
    expect(opening.turn.x).toBe(before);
    expect(until(opening, 'parting')).toBeLessThan(0.3);
  });

  it('keeps the coral cloud until a slow place has let the real ones down', () => {
    const quick = new Opening();
    const slow = new Opening();
    until(quick, 'parting');
    until(slow, 'parting', { ...READY, ready: false });
    expect(until(slow, 'gone', { ...READY, ready: false })).toBeGreaterThan(until(quick, 'gone') + 1);
  });

  it('leaves another screen without waiting for clouds', () => {
    const opening = new Opening();
    until(opening, 'parting', { ...READY, land: false });
    expect(until(opening, 'gone', { ...READY, land: false })).toBeLessThan(1);
  });

  it('only shows the logo and fades when no movement is wanted', () => {
    const opening = new Opening();
    const calm = { ...READY, calm: true };
    expect(until(opening, 'parting', calm)).toBeCloseTo(0.35, 1);
    expect(until(opening, 'gone', calm)).toBeCloseTo(0.2, 1);
    expect(opening.hop.x).toBe(0);
    expect(opening.turn.x).toBe(0);
  });
});
