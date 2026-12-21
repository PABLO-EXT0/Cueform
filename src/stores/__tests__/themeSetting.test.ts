import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSetting, setSetting } from '../../services/tauri';
import { useSettingsStore } from '../useSettingsStore';

vi.mock('../../services/tauri', () => ({
  isTauriRuntime: vi.fn(() => true),
  getSetting: vi.fn(async () => null),
  setSetting: vi.fn(async () => {}),
  hasYtmusicCookie: vi.fn(async () => false),
}));

beforeEach(() => {
  vi.clearAllMocks();
  useSettingsStore.setState({ theme: 'system', error: null });
});

describe('theme setting', () => {
  it('follows the device until chosen', () => {
    expect(useSettingsStore.getInitialState().theme).toBe('system');
  });

  it('applies and saves a choice', async () => {
    await useSettingsStore.getState().setTheme('dark');
    expect(useSettingsStore.getState().theme).toBe('dark');
    expect(setSetting).toHaveBeenCalledWith('ui_theme', 'dark');
  });

  it.each([
    ['light', 'light'],
    ['dark', 'dark'],
    ['purple', 'system'],
    [null, 'system'],
  ])('loads %s as %s', async (saved, expected) => {
    vi.mocked(getSetting).mockImplementation(async (key) => (key === 'ui_theme' ? saved : null));
    await useSettingsStore.getState().loadSettings();
    expect(useSettingsStore.getState().theme).toBe(expected);
  });
});
