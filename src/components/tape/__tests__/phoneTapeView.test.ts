import { describe, expect, it } from 'vitest';
import { SWIPE_MIN_PX, swipeResult } from '../phoneTapeView';

describe('swipeResult', () => {
  it('turns the page on a clear sideways swipe', () => {
    expect(swipeResult(-SWIPE_MIN_PX, 0)).toBe('next');
    expect(swipeResult(-120, 10)).toBe('next');
    expect(swipeResult(SWIPE_MIN_PX, 0)).toBe('prev');
    expect(swipeResult(200, -20)).toBe('prev');
  });

  it('ignores short moves', () => {
    expect(swipeResult(SWIPE_MIN_PX - 1, 0)).toBeNull();
    expect(swipeResult(-(SWIPE_MIN_PX - 1), 0)).toBeNull();
    expect(swipeResult(0, 0)).toBeNull();
  });

  it('ignores moves that are not mostly horizontal', () => {
    expect(swipeResult(80, 80)).toBeNull();
    expect(swipeResult(-90, 70)).toBeNull();
    expect(swipeResult(70, 200)).toBeNull();
  });
});
