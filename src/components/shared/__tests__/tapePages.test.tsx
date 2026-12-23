import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PluginsPage } from '../../pages/PluginsPage';

describe('plugins page', () => {
  it('shows every step of the path, also with no plugin for it', () => {
    const html = renderToStaticMarkup(<PluginsPage />);
    for (const step of ['Find songs', 'Get the audio', 'Show the words', 'Keep a record']) {
      expect(html).toContain(step);
    }
    expect(html.match(/Nothing here yet/g)).toHaveLength(4);
  });
});
