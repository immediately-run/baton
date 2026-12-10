import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

describe('B-515: shared static checks', () => {
  it('forwards npm test arguments to Vitest and runs the shared checks after it', () => {
    expect(scripts.test).toBe('baton_test() { BATON_SKIP_QUINT=1 vitest run "$@" && npm run check:static; }; baton_test');
  });

  it('runs all required checks in order in check:static', () => {
    expect(scripts['check:static']?.split(/\s*&&\s*/)).toEqual([
      'npm run lint',
      'npm run model:links',
      'npm run check:api',
      'npm run check:spec',
      'npm run check:wiki',
      'npm run check:dibber',
      'node scripts/link-spec-refs.mjs --check',
    ]);
  });
});
