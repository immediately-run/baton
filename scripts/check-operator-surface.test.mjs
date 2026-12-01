import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assertOperatorSurface } from './check-operator-surface.mjs';

const source = readFileSync(new URL('../cli/baton.mjs', import.meta.url), 'utf8');
const baseline = { source, version: '0.1.4', label: 'release fixture' };

describe('S-BTN-97 operator CLI release surface', () => {
  it('rejects a new owner flag at the same version and accepts a version bump', () => {
    const changed = source.replace("['release-holders'], ['course'", "['release-holders'], ['new-owner-flag', 'course'");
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

  it('detects an owner sign option selected by literal membership', () => {
    const changed = source.replace("} else if (args[i] === '--repo')", "} else if (['--directory'].includes(args[i])) {\n          repo = args[++i];\n        } else if (args[i] === '--repo')");
    expect(() => assertOperatorSurface({ ...baseline, source: changed }, baseline)).toThrow(/entry selector .*: --directory/);
  });

  it('fails closed on an owner sign selector it cannot read', () => {
    const changed = source.replace("} else if (args[i] === '--repo')", "} else if (isDirectoryFlag(args[i])) {\n          repo = args[++i];\n        } else if (args[i] === '--repo')");
    expect(() => assertOperatorSurface({ ...baseline, source: changed }, baseline)).toThrow(/unsupported owner sign selector/);
  });
});
