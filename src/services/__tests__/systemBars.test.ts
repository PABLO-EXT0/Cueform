import { afterEach, describe, expect, it, vi } from 'vitest';
import { syncSystemBars } from '../systemBars';

describe('syncSystemBars', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('tells Android which theme the app uses', () => {
    const setDark = vi.fn();
    vi.stubGlobal('window', { CueformSystemBars: { setDark } });
    syncSystemBars(true);
    syncSystemBars(false);
    expect(setDark.mock.calls).toEqual([[true], [false]]);
  });

  it('does nothing without the Android bridge', () => {
    vi.stubGlobal('window', {});
    expect(() => syncSystemBars(true)).not.toThrow();
  });
});
