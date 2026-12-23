import { describe, expect, it } from 'vitest';
import type { Track } from '../../types';
import { usePlayerStore } from '../../stores/usePlayerStore';
import { beatSeconds, curveOf, foresee, scoreOf, stretchLoudness, toSeconds } from '../data/score';

describe('sound data', () => {
  it('turns milliseconds into seconds', () => {
    expect(Array.from(toSeconds([0, 1500, 250]))).toEqual([0, 1.5, 0.25]);
  });

  it('reads the beat only between a quarter and two seconds', () => {
    expect(beatSeconds(600)).toBe(0.6);
    expect(beatSeconds(0)).toBe(0.5);
    expect(beatSeconds(100)).toBe(0.5);
    expect(beatSeconds(3000)).toBe(0.5);
  });

  it('brings a quiet master and a loud one to the same range', () => {
    const quiet = Array.from({ length: 100 }, (_, i) => 40 + i * 0.4);
    const loud = quiet.map((v) => v * 3);
    const a = stretchLoudness(quiet);
    const b = stretchLoudness(loud);
    a.forEach((v, i) => expect(b[i]).toBeCloseTo(v, 6));
    expect(a[0]).toBe(0);
    expect(a[99]).toBe(1);
    expect(a[50]).toBeGreaterThan(0.2);
    expect(a[50]).toBeLessThan(0.8);
  });

  it('interpolates between samples and is 0 beyond both ends', () => {
    const level = curveOf([0, 1, 0.5], 0.1);
    expect(level(0)).toBe(0);
    expect(level(0.05)).toBeCloseTo(0.5);
    expect(level(0.1)).toBe(1);
    expect(level(0.15)).toBeCloseTo(0.75);
    expect(level(0.2)).toBe(0.5);
    expect(level(0.21)).toBe(0);
    expect(level(-0.01)).toBe(0);
    expect(curveOf([], 0.1)(0)).toBe(0);
  });

  it('continues a steady four on the floor', () => {
    const kicks = Array.from({ length: 16 }, (_, i) => i * 0.5);
    const last = kicks[15];
    const more = foresee(kicks, 0.5, last + 4);
    expect(more).toHaveLength(8);
    more.forEach((t, i) => expect(t).toBeCloseTo(last + (i + 1) * 0.5));
  });

  it('continues a syncopated pattern in its own places', () => {
    const slots = [0, 1, 3, 4, 6, 7];
    const kicks = Array.from({ length: 32 }, (_, b) => b).filter((b) => slots.includes(b % 8)).map((b) => b * 0.5);
    const more = foresee(kicks, 0.5, kicks[kicks.length - 1] + 4);
    expect(more.map((t) => Math.round(t * 2))).toEqual([32, 33, 35, 36, 38, 39]);
  });

  it('foresees nothing when the drums are not steady', () => {
    const kicks = [0, 0.37, 0.81, 1.22, 1.9, 2.31, 2.95, 3.4, 4.1, 4.66];
    expect(foresee(kicks, 0.5, 9)).toEqual([]);
  });

  it('foresees nothing from too few kicks', () => {
    expect(foresee([0, 0.5, 1, 1.5], 0.5, 9)).toEqual([]);
  });

  it('knows only the level from the shape before a song is measured', () => {
    const track: Track = { id: 'sound-test-track', pluginId: 'p', title: 'T', artists: ['A'], durationMs: 200_000 };
    const score = scoreOf(track);
    expect(scoreOf(track)).toBe(score);
    expect(score.kicks).toHaveLength(0);
    expect(score.snares).toHaveLength(0);
    expect(score.beat).toBe(0.5);
    expect(score.tune).toBeNull();
    expect(score.dur).toBe(200);
    expect(score.version).toBe(0);
    expect(score.level(-1)).toBe(0);
    expect(score.level(201)).toBe(0);
    expect(score.level(50)).toBeGreaterThanOrEqual(0);
    expect(score.level(50)).toBeLessThanOrEqual(1);
  });

  it('learns the length of a song that came without one, once it plays', () => {
    const live = { id: 'no-length', pluginId: 'p', title: 'x', artists: [], durationMs: 0 };
    expect(scoreOf(live).dur).toBe(180);
    const before = usePlayerStore.getState().playback;
    usePlayerStore.setState({ playback: { ...before, currentTrack: live, durationMs: 95_000 } });
    expect(scoreOf(live).dur).toBe(95);
    usePlayerStore.setState({ playback: before });
  });
});
