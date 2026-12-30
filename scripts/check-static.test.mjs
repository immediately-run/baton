import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

describe('B-515: shared static checks', () => {
  it('runs the same unfiltered suite after the UI build in the factory, CI and Vitest-only entry points', () => {
    const suite = 'npm run test:suite:v1 --';
    expect(scripts['test:suite:v1']).toBe('node scripts/prepare-test-history.mjs && vitest run');
    for (const entry of ['test', 'test:no-quint', 'test:baton']) {
      expect(scripts[`pre${entry}`]).toBe('npm run build:ui');
    }
    expect(scripts.test).toBe(`baton_test() { ${suite} "$@" && npm run check:static; }; baton_test`);
    expect(scripts['test:baton']).toBe(suite);
    expect(scripts['test:no-quint'].split(/\s*&&\s*/)).toEqual([
      'node scripts/check-course-diff.mjs',
      'node scripts/check-operator-release.mjs --ci',
      'npm run lint',
      suite,
    ]);
  });

  it('runs all required checks in order in check:static', () => {
    expect(scripts['check:static']?.split(/\s*&&\s*/)).toEqual([
      'node scripts/check-course-diff.mjs',
      'npm run lint',
      'npm run check:spec',
      'npm run check:wiki',
      'npm run check:dibber',
      'node scripts/check-ticket-moves.mjs',
      'node scripts/link-spec-refs.mjs --check',
    ]);
  });

  it('S-BTN-189: checks the Dibber schema on the ticket-only CI path too', () => {
    expect(scripts['check:tickets']?.split(/\s*&&\s*/)).toEqual([
      'npm run check:dibber',
      'node cli/baton.mjs tickets check --repo .',
      'node scripts/check-ticket-moves.mjs',
    ]);
  });
});
