import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSetting, setNormalization, setPlaybackSpeed, setSetting } from '../../services/tauri';
import { useSettingsStore } from '../useSettingsStore';

vi.mock('../../services/tauri', () => ({
  isTauriRuntime: vi.fn(() => true),
  getSetting: vi.fn(async () => null),
  setSetting: vi.fn(async () => {}),
  hasYtmusicCookie: vi.fn(async () => false),
  setPlaybackSpeed: vi.fn(async () => {}),
  setNormalization: vi.fn(async () => {}),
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

describe('sound settings at launch', () => {
  it('hands saved speed and even volume to the player', async () => {
    const saved: Record<string, string> = { playback_speed: '1.25', normalization: 'true' };
    vi.mocked(getSetting).mockImplementation(async (key) => saved[key] ?? null);
    await useSettingsStore.getState().loadSettings();
    expect(setPlaybackSpeed).toHaveBeenCalledWith(1.25);
    expect(setNormalization).toHaveBeenCalledWith(true);
  });

  it('leaves the player alone when nothing was saved', async () => {
    vi.mocked(getSetting).mockImplementation(async () => null);
    await useSettingsStore.getState().loadSettings();
    expect(setPlaybackSpeed).not.toHaveBeenCalled();
    expect(setNormalization).not.toHaveBeenCalled();
  });
});
