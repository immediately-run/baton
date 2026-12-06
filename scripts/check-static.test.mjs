import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

describe('B-515: shared static checks', () => {
  it('runs the shared checks after Vitest in npm test', () => {
    expect(scripts.test.split(/\s*&&\s*/)).toEqual([
      'BATON_SKIP_QUINT=1 vitest run',
      'npm run check:static',
    ]);
  });

  it('runs all required checks in order in check:static', () => {
    expect(scripts['check:static']?.split(/\s*&&\s*/)).toEqual([
      'npm run lint',
      'npm run model:links',
      'npm run check:api',
      'npm run check:spec',
      'npm run check:wiki',
      'node scripts/link-spec-refs.mjs --check',
    ]);
  });
});
