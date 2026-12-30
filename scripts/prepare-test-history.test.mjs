import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';

it('S-BTN-110: requires complete legacy ancestry even when both pins are present', () => {
  const dir = mkdtempSync(join(tmpdir(), 'baton-history-'));
  const origin = join(dir, 'origin');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  const commit = (name) => {
    git(origin, '-c', 'user.name=Test', '-c', 'user.email=test@example.test',
      'commit', '--no-gpg-sign', '--allow-empty', '-qm', name);
    return git(origin, 'rev-parse', 'HEAD');
  };
  try {
    git(dir, 'init', '-qb', 'main', origin);
    commit('root');
    commit('parent');
    const legacy = commit('legacy');
    const launcher = commit('launcher');
    const script = join(dir, 'scripts', 'prepare-test-history.mjs');
    mkdirSync(join(dir, 'scripts'));
    copyFileSync(new URL('./prepare-test-history.mjs', import.meta.url), script);
    mkdirSync(join(dir, 'test/lib'), { recursive: true });
    writeFileSync(join(dir, 'test/lib/historicalPins.mjs'),
      `export const legacyCourse = '${legacy}', incidentLauncher = '${launcher}';`);
    const prepare = (cwd) => spawnSync(process.execPath, [script], {
      cwd, encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: 'true' },
    });
    for (const depth of [1, 2, 0]) {
      const cwd = join(dir, `clone-${depth}`);
      git(dir, 'clone', '-q', '--depth=1', pathToFileURL(origin).href, cwd);
      if (depth) {
        git(cwd, 'fetch', `--depth=${depth}`, 'origin', legacy);
        const partial = prepare(cwd);
        expect(partial.status).toBe(1);
        expect(partial.stderr).toContain('git fetch --unshallow origin');
        git(cwd, 'fetch', '--unshallow', 'origin');
      }
      const ready = prepare(cwd);
      expect(ready.status, ready.stderr).toBe(0);
      if (!depth) expect(git(cwd, 'rev-parse', '--is-shallow-repository')).toBe('true');
      const remote = join(dir, `empty-${depth}`);
      git(dir, 'init', '--bare', '-q', remote);
      git(cwd, 'push', '-q', remote, `${legacy}:refs/heads/main`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
