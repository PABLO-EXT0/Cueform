import { describe, expect, it } from 'vitest';
import { MAX_PPS, ZOOMS, parseZoom } from '../useTapeZoom';

describe('tape zoom', () => {
  it('loads the old Words preset as the new one', () => {
    expect(parseZoom('32')).toBe(56);
    expect(ZOOMS.find((z) => z.id === 'words')?.pps).toBe(56);
  });

  it('keeps values up to the new limit and falls back beyond it', () => {
    expect(parseZoom(String(MAX_PPS))).toBe(80);
    expect(parseZoom('40')).toBe(40);
    expect(parseZoom('81')).toBe(1.7);
    expect(parseZoom('0.1')).toBe(1.7);
  });

  it('falls back when nothing is saved', () => {
    expect(parseZoom(null)).toBe(1.7);
    expect(parseZoom('junk')).toBe(1.7);
  });
});
