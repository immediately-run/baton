import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve, join, delimiter } from 'node:path';
import { expect, it } from 'vitest';
import { GitRepo } from '../lib/gitRepo';

const root = resolve(import.meta.dirname, '../..');
const script = 'scripts/write-standard-sources.mjs';
const bundle = '.baton/courses/standard-create-pr/legs/implement.mjs';
const home = '.baton/courses/create-pr';
const input = 'src/defaults/stub-runtime.ts';
const run = (repo: GitRepo, args: string[], env = process.env) =>
  spawnSync(process.execPath, [script, ...args], { cwd: repo.dir, env, encoding: 'utf8' });

function fixture() {
  const repo = new GitRepo('baton-bundle-history-', { origin: true });
  for (const path of [script, 'scripts/lib/standardSourceHistory.mjs', 'scripts/lib/standardSourceRefresh.mjs',
    'src/defaults/git.mjs', 'src/client/git-env.mjs']) {
    repo.write(path, readFileSync(join(root, path), 'utf8'));
  }
  // Real Git and CLI; a tiny deterministic writer gives each history entry distinctive bytes.
  repo.write('scripts/baton-cli.mjs', `import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
    import { dirname, join } from 'node:path';
    export default { writeStandardSources(out) {
      const file = join(out, '${bundle}');
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, readFileSync('${input}'));
    } };`);
  repo.write(input, 'reviewed\n');
  repo.write(bundle, 'reviewed\n');
  repo.write(`${home}/course.json`, 'not generated\n');
  repo.write(`${home}/legs/review.md`, 'custom instructions\n');
  repo.commit('Initial bundle refresh');
  repo.git('push', '-q', 'origin', 'main');
  return repo;
}

it('S-BTN-105: stale is advisory unless strict; an edit fails in both modes', () => {
  const repo = fixture();
  try {
    expect(run(repo, ['--check', '--strict'])).toMatchObject({ status: 0, stdout: '' });
    repo.git('switch', '-qc', 'ticket');
    repo.write(input, 'ticket change\n');
    repo.commit();
    // Neither uncommitted inputs nor uncommitted edits affect a committed-bytes check.
    repo.write(input, 'reviewed\n');
    repo.write(bundle, 'local edit\n');
    expect(run(repo, ['--check'])).toMatchObject({ status: 0, stdout: `stale: ${bundle}\n` });
    expect(run(repo, ['--check', '--strict'])).toMatchObject({ status: 1, stdout: `stale: ${bundle}\n` });
    repo.commit('Edit bundle', [bundle]);
    for (const flags of [[], ['--strict']]) {
      expect(run(repo, ['--check', ...flags])).toMatchObject({ status: 1, stdout: `edited: ${bundle}\n` });
    }
  } finally { repo.dispose(); }
}, 30_000);

it('S-BTN-105: replay can find uncommitted outputs of first-parent inputs, but not side-branch builds', () => {
  const repo = fixture();
  try {
    repo.git('switch', '-qc', 'side');
    repo.write(input, 'only a side parent\n');
    repo.commit();
    repo.git('switch', '-q', 'main');
    repo.git('merge', '--no-ff', '-q', 'side');
    // Make the merge commit's first-parent result different from its side parent.
    repo.write(input, 'first-parent build\n');
    repo.git('add', input);
    repo.git('commit', '--amend', '--no-edit', '-q');
    repo.write(input, 'latest build\n');
    repo.commit();
    repo.git('push', '-q', 'origin', 'main');
    repo.git('switch', '-qc', 'ticket');
    repo.write(bundle, 'first-parent build\n');
    repo.commit();
    expect(run(repo, ['--check'])).toMatchObject({ status: 0, stdout: `stale: ${bundle}\n` });
    repo.write(bundle, 'only a side parent\n');
    repo.commit();
    expect(run(repo, ['--check'])).toMatchObject({ status: 1, stdout: `edited: ${bundle}\n` });
  } finally { repo.dispose(); }
}, 30_000);

it('S-BTN-105: refresh opens one PR, then updates its branch and body from a new default tip', () => {
  const repo = fixture();
  try {
    const url = 'https://github.com/example/baton/pull/42';
    const log = join(repo.dir, 'forge.log');
    repo.write('bin/gh', `#!/usr/bin/env node
      const fs = require('node:fs');
      const args = process.argv.slice(2);
      const log = process.env.FAKE_FORGE_LOG;
      const [kind, method] = args;
      const previous = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
      fs.appendFileSync(log, JSON.stringify(args) + '\\n');
      if (kind === 'repo') console.log(JSON.stringify({ url: 'https://github.com/example/baton', nameWithOwner: 'example/baton' }));
      else if (method === 'list') console.log(previous.includes('"create"') ? JSON.stringify([{ url: '${url}', headRepositoryOwner: { login: 'example' } }]) : '[]');
      else if (method === 'create') console.log('${url}');
      else if (method !== 'edit') process.exitCode = 2;
    `);
    execFileSync('chmod', ['+x', join(repo.dir, 'bin/gh')]);
    const env = { ...process.env, PATH: `${join(repo.dir, 'bin')}${delimiter}${process.env.PATH}`, FAKE_FORGE_LOG: log };
    const refresh = () => run(repo, ['--refresh-pr'], env);
    const updateMain = (text: string, pr: number) => {
      repo.write(input, text);
      const tip = repo.commit(`Change stub (#${pr})`, [input]);
      repo.git('push', '-q', 'origin', 'main');
      return tip;
    };
    const checkBranch = (tip: string, text: string) => {
      repo.git('fetch', '-q', 'origin', 'bundles/refresh');
      expect(repo.git('rev-parse', 'FETCH_HEAD^')).toBe(tip);
      expect(repo.git('diff', '--name-only', tip, 'FETCH_HEAD')).toBe(bundle);
      expect(repo.git('show', `FETCH_HEAD:${bundle}`)).toBe(text);
    };
    const first = updateMain('first', 10);
    expect(refresh()).toMatchObject({ status: 0, stdout: `${url}\n` });
    checkBranch(first, 'first');
    const second = updateMain('second', 11);
    // Running on a different commit and with dirty sources must not affect the refresh.
    repo.git('switch', '-qc', 'unrelated', first);
    repo.write(input, 'dirty');
    expect(refresh()).toMatchObject({ status: 0, stdout: `${url}\n` });
    checkBranch(second, 'second');
    expect(repo.sha()).toBe(first);
    expect(readFileSync(join(repo.dir, input), 'utf8')).toBe('dirty');
    const mutations = readFileSync(log, 'utf8').trim().split('\n').map((line): string[] => JSON.parse(line))
      .filter((args) => args[0] === 'pr' && ['create', 'edit'].includes(args[1]));
    expect(mutations.map((args) => args[1])).toEqual(['create', 'edit']);
    expect(mutations[0]).toContain('bundles/refresh');
    expect(mutations[1].join(' ')).toContain(url);
    expect(mutations[1].at(-1)).toContain('/pull/10');
    expect(mutations[1].at(-1)).toContain('/pull/11');
  } finally { repo.dispose(); }
}, 30_000);
