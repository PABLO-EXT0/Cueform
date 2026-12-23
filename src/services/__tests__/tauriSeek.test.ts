import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

import { invoke } from '@tauri-apps/api/core';
import { seekTo } from '../tauri';

const invokeMock = vi.mocked(invoke);

beforeEach(() => {
  // tauriInvoke only calls the backend inside a Tauri WebView.
  vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
  invokeMock.mockReset();
  invokeMock.mockResolvedValue({} as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('seekTo', () => {
  it('rounds fractional milliseconds to whole ms before invoking seek_to', async () => {
    await seekTo(83412.57);
    expect(invokeMock).toHaveBeenCalledWith('seek_to', { positionMs: 83413 });
  });

  it('passes whole milliseconds through unchanged', async () => {
    await seekTo(12000);
    expect(invokeMock).toHaveBeenCalledWith('seek_to', { positionMs: 12000 });
  });

  it('clamps negative positions to 0', async () => {
    await seekTo(-5);
    expect(invokeMock).toHaveBeenCalledWith('seek_to', { positionMs: 0 });
  });
});
