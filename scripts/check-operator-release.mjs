import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { assertOperatorSurface, publishedOperatorBaseline } from './check-operator-surface.mjs';

function unpublishedBaseline(root, version, env) {
  const git = (args, stdio) => execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 60_000, stdio });
  let base, label;
  if (env.GITHUB_EVENT_NAME === 'pull_request') {
    // The PR checkout is a merge commit whose first parent is the base.
    base = 'HEAD^1';
    label = 'unpublished PR base';
  } else if (env.GITHUB_EVENT_NAME === 'push' && env.GITHUB_REF === 'refs/heads/main') {
    const { before } = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
    if (typeof before !== 'string' || !/^[0-9a-f]{40}$/.test(before)) throw new Error('invalid pre-push main SHA');
    if (before === '0'.repeat(40)) return null; // creation has no previous main revision
    base = before;
    label = 'unpublished pre-push main';
    try {
      git(['cat-file', '-e', `${base}^{commit}`], 'ignore');
    } catch {
      // The workflow may have a shallow checkout, and a push may contain several commits.
      git(['fetch', '--no-tags', '--depth=1', 'origin', base]);
    }
  } else return null;

  const show = (path) => git(['show', `${base}:${path}`]);
  return JSON.parse(show('package.json')).version === version ? { version, source: show('cli/baton.mjs'), label } : null;
}

if (!process.argv.includes('--ci') || process.env.GITHUB_ACTIONS === 'true') {
  const root = resolve(import.meta.dirname, '..');
  const read = (file) => readFileSync(join(root, file), 'utf8');
  const pkg = JSON.parse(read('package.json'));
  const dir = mkdtempSync(join(tmpdir(), 'baton-operator-release-'));
  try {
    const baseline = publishedOperatorBaseline(pkg, dir) ?? unpublishedBaseline(root, pkg.version, process.env);
    assertOperatorSurface({ version: pkg.version, source: read('cli/baton.mjs') }, baseline);
    process.stdout.write(`check-operator-release OK: ${pkg.version} ${baseline ? `matches ${baseline.label}` : 'is not yet published'}\n`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
