import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { assertOperatorSurface, publishedOperatorBaseline } from './check-operator-surface.mjs';

if (!process.argv.includes('--ci') || process.env.GITHUB_ACTIONS === 'true') {
  const root = resolve(import.meta.dirname, '..');
  const read = (file) => readFileSync(join(root, file), 'utf8');
  const pkg = JSON.parse(read('package.json'));
  const dir = mkdtempSync(join(tmpdir(), 'baton-operator-release-'));
  try {
    let baseline = publishedOperatorBaseline(pkg, dir);
    // The PR checkout is a merge commit. If main is awaiting publication, compare with
    // its source rather than letting another PR reuse its version bump for new commands.
    if (!baseline && process.env.GITHUB_EVENT_NAME === 'pull_request') {
      const show = (path) => execFileSync('git', ['show', `HEAD^1:${path}`], { cwd: root, encoding: 'utf8' });
      const { version } = JSON.parse(show('package.json'));
      if (version === pkg.version) baseline = { version, source: show('cli/baton.mjs'), label: 'unpublished PR base' };
    }
    assertOperatorSurface({ version: pkg.version, source: read('cli/baton.mjs') }, baseline);
    process.stdout.write(`check-operator-release OK: ${pkg.version} ${baseline ? `matches ${baseline.label}` : 'is not yet published'}\n`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
