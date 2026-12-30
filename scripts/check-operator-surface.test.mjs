import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assertOperatorSurface } from './check-operator-surface.mjs';

const source = readFileSync(new URL('../cli/baton.mjs', import.meta.url), 'utf8');
const baseline = { source, version: '0.1.4', label: 'release fixture' };
const signGuard = "clean[0] === 'sign'";

describe('S-BTN-97 operator CLI release surface', () => {
  it('rejects a new owner flag at the same version and accepts a version bump', () => {
    const changed = source.replace("['workflow', 'tag', 'steps'", "['new-owner-flag', 'workflow', 'tag', 'steps'");
    expect(changed, 'the owner bar fixture must add an option').not.toBe(source);
    expect(() => assertOperatorSurface({ source: changed, version: '0.1.4' }, baseline)).toThrow(/bump package\.json.*\n[\s\S]*new-owner-flag/);
    expect(() => assertOperatorSurface({ source: changed, version: '0.1.5' }, baseline)).not.toThrow();
  });

  it('detects an admin command rename, not a non-operator flag change', () => {
    expect(() => assertOperatorSurface({ ...baseline, source: source.replace("cmd === 'repos'", "cmd === 'arenas'") }, baseline)).toThrow(/admin \/ cmd === "arenas"/);
    expect(() => assertOperatorSurface({ ...baseline, source: source.replace("['before', 'limit']", "['before', 'limit', 'non-operator']") }, baseline)).not.toThrow();
  });

  it('detects a removed owner sign flag even when its spelling remains in validation', () => {
    expect(() => assertOperatorSurface({ ...baseline, source: source.replace("args[i] === '-m' || ", '') }, baseline)).toThrow(/entry selector .*: -m/);
  });

  it('keeps strict option extraction under an equivalent parenthesized sign dispatch', () => {
    const membership = source.replace("args[i] === '--repo') {", "['--repo'].includes(args[i])) {");
    const parenthesized = membership.replace(signGuard, `((${signGuard}))`);
    expect(() => assertOperatorSurface({ ...baseline, source: parenthesized }, { ...baseline, source: membership })).not.toThrow();
    const changed = parenthesized.replace("['--repo'].includes(args[i])", "['--repo', '--directory'].includes(args[i])");
    expect(() => assertOperatorSurface({ ...baseline, source: changed }, { ...baseline, source: parenthesized })).toThrow(/entry selector .*: --directory/);
  });

  it('fails closed when the owner sign dispatch cannot be classified', () => {
    const changed = source.replace(signGuard, "['sign'].includes(clean[0])");
    expect(() => assertOperatorSurface({ ...baseline, source: changed }, baseline)).toThrow(/cannot identify a unique owner sign dispatch/);
  });

  it('fails closed on an owner sign selector it cannot read', () => {
    const changed = source.replace("} else if (args[i] === '--repo')", "} else if (isDirectoryFlag(args[i])) {\n          repo = args[++i];\n        } else if (args[i] === '--repo')");
    expect(() => assertOperatorSurface({ ...baseline, source: changed }, baseline)).toThrow(/unsupported owner sign selector/);
  });
});
