import { describe, expect, it } from 'vitest';

// Windows and macOS ignore letter case, so `a.ts` next to `A.tsx` breaks the build there.
describe('source file names', () => {
  it('stay distinct without their case and extension', () => {
    const paths = Object.keys(import.meta.glob('./**/*.{ts,tsx}'));
    const names = paths.map((p) => p.replace(/\.tsx?$/, '').toLowerCase());
    expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
  });
});
