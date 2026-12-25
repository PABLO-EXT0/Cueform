import { describe, expect, it } from 'vitest';
import { sharedMessage } from './useSharedSongs';

const result = { added: 0, skipped: 0, failed: 0, playlist: 'Sent to Cueform' };

describe('sharedMessage', () => {
  it('says what was added and what could not be read', () => {
    expect(sharedMessage({ ...result, added: 1, failed: 2 })).toBe(
      'Added 1 song to "Sent to Cueform". 2 songs could not be read',
    );
  });

  it('says when the songs were there already', () => {
    expect(sharedMessage({ ...result, skipped: 3 })).toBe('Already in "Sent to Cueform"');
  });
});
