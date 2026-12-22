import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsView } from '../SettingsView';

const render = (userAgent: string) => {
  vi.stubGlobal('navigator', { userAgent });
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <SettingsView />
    </QueryClientProvider>,
  );
};

describe('crossfade setting', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is offered on desktop', () => {
    expect(render('Mozilla/5.0 (X11; Linux x86_64)')).toContain('Crossfade duration in seconds');
  });

  it('is hidden on Android, which has no crossfade', () => {
    const html = render('Mozilla/5.0 (Linux; Android 14)');
    expect(html).toContain('Playback speed');
    expect(html).not.toMatch(/crossfade/i);
  });
});
