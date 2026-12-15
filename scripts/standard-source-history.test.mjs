import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, symlinkSync } from 'node:fs';
import { resolve, join, delimiter } from 'node:path';
import { expect, it, vi } from 'vitest';
import { GitRepo } from '../test/lib/gitRepo';
import { checkBundles, withBundleBuilds } from './lib/standardSourceHistory.mjs';
import { checkCourseDiff } from './check-course-diff.mjs';

const root = resolve(import.meta.dirname, '..');
const script = 'scripts/write-standard-sources.mjs';
const bundle = '.baton/courses/standard-create-pr/legs/implement.mjs';
const home = '.baton/courses/create-pr';
const input = 'src/defaults/stub-runtime.ts';
const writer = 'scripts/baton-cli.mjs';
const remedy = "Ticket branches must take the default branch's bytes for generated course files. New bundles belong in the separate refresh PR (node scripts/write-standard-sources.mjs --refresh-pr).\n";
const run = (repo, args, env = process.env) =>
  spawnSync(process.execPath, [script, ...args], { cwd: repo.dir, env, encoding: 'utf8' });

function copyCheckScripts(repo) {
  for (const path of [script, 'scripts/lib/standardSourceHistory.mjs', 'scripts/lib/standardSourceRefresh.mjs',
    'src/defaults/git.mjs', 'src/client/git-env.mjs']) {
    repo.write(path, readFileSync(join(root, path), 'utf8'));
  }
}

function fixture({ initialLeg = true } = {}) {
  const repo = new GitRepo('baton-bundle-history-', { origin: true });
  copyCheckScripts(repo);
  // Real Git and CLI; a tiny deterministic writer gives each history entry distinctive bytes.
  repo.write(writer, `import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
    import { dirname, join } from 'node:path';
    let cli;
    export default { async initMain(...args) {
      cli = (await import(${JSON.stringify(new URL('./baton-cli.mjs', import.meta.url).href)})).default;
      return cli.initMain(...args);
    },
    courseDiffBlock(diff) { return cli.courseDiffBlock(diff); },
    writeStandardSources(out) {
      mkdirSync(out, { recursive: true });
      if (!existsSync('${input}')) return;
      const file = join(out, '${bundle}');
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, readFileSync('${input}'));
    } };`);
  if (initialLeg) {
    repo.write(input, 'reviewed\n');
    repo.write(bundle, 'reviewed\n');
  }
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

it('S-BTN-105: replay stops at the legacy writer and names every edited path with one remedy', () => {
  const repo = fixture();
  try {
    const currentWriter = repo.git('show', `HEAD:${writer}`);
    const stubs = 'src/defaults/stubs.ts';
    repo.write(input, 'before the legacy writer\n');
    repo.write(writer, 'throw new Error("must not replay past the legacy writer");');
    repo.commit();
    repo.write(stubs, 'export async function writeStandardSources(): Promise<void> {}');
    repo.write(writer, 'export default { writeStandardSources() {} };');
    repo.commit('Legacy writer does not create the requested output directory');
    repo.git('rm', stubs);
    repo.write(writer, currentWriter);
    repo.write(input, 'new writer\n');
    repo.write(bundle, 'new writer\n');
    repo.commit();
    repo.git('push', '-q', 'origin', 'main');

    repo.git('switch', '-qc', 'ticket');
    const extra = bundle.replace('implement.mjs', 'extra.mjs');
    repo.write(extra, 'extra');
    repo.write(bundle, 'edited');
    repo.commit();
    const before = repo.git('worktree', 'list', '--porcelain');
    expect(run(repo, ['--check'])).toMatchObject({
      status: 1, stdout: `edited: ${extra}\nedited: ${bundle}\n`, stderr: remedy,
    });
    expect(repo.git('worktree', 'list', '--porcelain')).toBe(before);
    expect(repo.git('status', '--porcelain')).toBe('');
  } finally { repo.dispose(); }
}, 30_000);

it('S-BTN-105: the shared check budget stops replay before a later match', async () => {
  const repo = fixture();
  try {
    repo.write(input, 'newer default tip');
    const tip = repo.commit();
    repo.git('push', '-q', 'origin', 'main');
    repo.git('switch', '-qc', 'ticket');
    repo.write(input, 'ticket build');
    const head = repo.commit();
    let time = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => time);
    try {
      const visited = [];
      const findings = await withBundleBuilds(repo.dir, ({ generate }) => checkBundles(repo.dir, {
        generate(commit, deadline) {
          visited.push(commit);
          const files = generate(commit, deadline);
          if (commit === tip) time += 120_000;
          return files;
        },
      }));
      expect(findings).toEqual([{ path: bundle, kind: 'edited' }]);
      expect(visited).toEqual([head, tip]);
      // Without exhaustion, the earlier refresh is a match.
      expect(run(repo, ['--check'])).toMatchObject({ status: 0, stdout: `stale: ${bundle}\n` });
    } finally { clock.mockRestore(); }
  } finally { repo.dispose(); }
}, 30_000);

it('S-BTN-105: a default-branch lookup that exhausts the budget still reports edited paths', () => {
  const repo = fixture();
  try {
    repo.git('switch', '-qc', 'ticket');
    repo.write(bundle, 'edited');
    repo.commit();
    repo.git('update-ref', '-d', 'refs/remotes/origin/main');
    // Keep real Git for the comparison; simulate a slow lookup without a wall-clock wait.
    repo.write('lookup-timeout.cjs', `
      const child = require('node:child_process');
      const exec = child.execFileSync;
      let now = 0;
      Object.defineProperty(performance, 'now', { value: () => now });
      child.execFileSync = (command, args, options) => {
        if (command === 'git' && args.includes('ls-remote')) {
          require('node:assert/strict').equal(options.timeout, 1_000);
          now += options.timeout;
          throw Object.assign(new Error('simulated lookup timeout'), { code: 'ETIMEDOUT' });
        }
        const output = exec(command, args, options);
        if (command === 'git' && args.includes('--is-shallow-repository')) now = 119_000;
        return output;
      };
      require('node:module').syncBuiltinESMExports();
    `);
    const result = spawnSync(process.execPath, ['--require', './lookup-timeout.cjs', script, '--check'],
      { cwd: repo.dir, encoding: 'utf8' });
    expect(result).toMatchObject({
      status: 1, stdout: `edited: ${bundle}\n`, stderr: remedy,
    });
  } finally { repo.dispose(); }
}, 30_000);

it('S-BTN-105: missing output from a non-legacy build fails with the offending commit', () => {
  const repo = fixture();
  try {
    repo.write(writer, 'export default { writeStandardSources(out) {} };');
    const broken = repo.commit();
    repo.git('push', '-q', 'origin', 'main');
    repo.git('switch', '-qc', 'ticket');
    repo.write(writer, repo.git('show', `HEAD^:${writer}`));
    repo.write(bundle, 'edited');
    repo.commit();
    expect(run(repo, ['--check'])).toMatchObject({
      status: 1, stdout: '', stderr: expect.stringContaining(`Could not build course bundles at ${broken}: ENOENT`),
    });
  } finally { repo.dispose(); }
}, 30_000);

it('S-BTN-105: a new unrefreshed leg is stale, but deleting it after refresh is an edit', () => {
  const repo = fixture({ initialLeg: false });
  try {
    repo.git('switch', '-qc', 'new-leg');
    repo.write(input, 'reviewed\n');
    repo.commit('Add a new leg input');
    expect(run(repo, ['--check'])).toMatchObject({ status: 0, stdout: `stale: ${bundle}\n` });
    expect(run(repo, ['--check', '--strict'])).toMatchObject({ status: 1, stdout: `stale: ${bundle}\n` });

    repo.git('switch', '-q', 'main');
    repo.git('merge', '--no-ff', '-q', 'new-leg');
    repo.write(bundle, 'reviewed\n');
    repo.commit('Refresh the new leg');
    repo.git('push', '-q', 'origin', 'main');
    repo.git('switch', '-q', 'new-leg');
    expect(run(repo, ['--check'])).toMatchObject({ status: 0, stdout: `stale: ${bundle}\n` });

    repo.git('switch', '-qc', 'delete-leg', 'main');
    repo.git('rm', bundle);
    repo.commit('Hand-delete the refreshed leg');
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

it('S-BTN-105: checks extra standard files without treating home overrides as generated', () => {
  const repo = fixture();
  try {
    repo.git('rm', input);
    repo.commit('Retire a generated leg');
    repo.git('push', '-q', 'origin', 'main');
    expect(run(repo, ['--check'])).toMatchObject({ status: 0, stdout: `stale: ${bundle}\n` });
    expect(run(repo, ['--check', '--strict'])).toMatchObject({ status: 1, stdout: `stale: ${bundle}\n` });
    const extra = bundle.replace('implement.mjs', 'hand-added.mjs');
    repo.write(extra, 'reviewed\n');
    repo.write(`${home}/legs/review.md`, 'new home override\n');
    repo.commit('Hand-add a file to a generated tree');
    for (const flags of [[], ['--strict']]) {
      expect(run(repo, ['--check', ...flags])).toMatchObject({ status: 1, stdout: `edited: ${extra}\nstale: ${bundle}\n` });
    }
  } finally { repo.dispose(); }
}, 30_000);

function fakeForge(repo, associations = {}) {
  const url = 'https://github.com/example/baton/pull/42';
  const log = join(repo.dir, 'forge.log');
  repo.write('bin/gh', `#!/usr/bin/env node
      const fs = process.getBuiltinModule('node:fs');
      const args = process.argv.slice(2);
      const log = process.env.FAKE_FORGE_LOG;
      const [kind, method] = args;
      const previous = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
      fs.appendFileSync(log, JSON.stringify(args) + '\\n');
      if (kind === 'repo') console.log(JSON.stringify({ url: 'https://github.com/example/baton', nameWithOwner: 'example/baton' }));
      else if (kind === 'api' && args.includes('PATCH')) {
        if (args[2] !== 'github.com' || args[5] !== 'repos/example/baton/pulls/42') process.exitCode = 2;
      }
      else if (kind === 'api') {
        const sha = args.at(-1).match(/\\/commits\\/([a-f0-9]+)\\/pulls$/)[1];
        const number = (${JSON.stringify(associations)})[sha];
        console.log(JSON.stringify(number ? [{ merged_at: '2026-12-13', base: { ref: 'main', repo: { full_name: 'example/baton' } }, html_url: 'https://github.com/example/baton/pull/' + number }] : []));
      }
      else if (method === 'list') console.log(previous.includes('"create"') ? JSON.stringify([{ number: 42, url: '${url}', headRepositoryOwner: { login: 'example' } }]) : '[]');
      else if (method === 'create') console.log('${url}');
      else process.exitCode = 2;
    `);
  execFileSync('chmod', ['+x', join(repo.dir, 'bin/gh')]);
  const env = { ...process.env, PATH: `${join(repo.dir, 'bin')}${delimiter}${process.env.PATH}`, FAKE_FORGE_LOG: log };
  return { url, log, env };
}

it('S-BTN-105 / S-BTN-439: refresh opens and updates one PR with a description that passes CI', async () => {
  const repo = fixture();
  try {
    const updateMain = (text, pr) => {
      repo.write(input, text);
      const tip = repo.commit(`Change stub (#${pr})`, [input]);
      repo.git('push', '-q', 'origin', 'main');
      return tip;
    };
    const checkBranch = (tip, text) => {
      repo.git('fetch', '-q', 'origin', 'bundles/refresh');
      expect(repo.git('rev-parse', 'FETCH_HEAD^')).toBe(tip);
      expect(repo.git('diff', '--name-only', tip, 'FETCH_HEAD')).toBe(bundle);
      expect(repo.git('show', `FETCH_HEAD:${bundle}`)).toBe(text);
    };
    const first = updateMain('first', 10);
    const { url, log, env } = fakeForge(repo, { [first]: 10 });
    const refresh = () => run(repo, ['--refresh-pr'], env);
    expect(refresh()).toMatchObject({ status: 0, stdout: `${url}\n` });
    checkBranch(first, 'first');
    const created = repo.git('rev-parse', 'FETCH_HEAD');
    const second = updateMain('second', 999);
    // Running on a different commit and with dirty sources must not affect the refresh.
    repo.git('switch', '-qc', 'unrelated', first);
    repo.write(input, 'dirty');
    expect(refresh()).toMatchObject({ status: 0, stdout: `${url}\n` });
    checkBranch(second, 'second');
    expect(repo.sha()).toBe(first);
    expect(readFileSync(join(repo.dir, input), 'utf8')).toBe('dirty');
    const mutations = readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
      .filter((args) => (args[0] === 'pr' && ['create', 'edit'].includes(args[1])) || args.includes('PATCH'));
    expect(mutations).toHaveLength(2);
    expect(mutations[0].slice(0, 2)).toEqual(['pr', 'create']);
    expect(mutations[0]).toContain('bundles/refresh');
    expect(mutations[1].slice(0, -1)).toEqual(['api', '--hostname', 'github.com', '--method', 'PATCH',
      'repos/example/baton/pulls/42', '--raw-field', 'title=Refresh generated standard course bundles', '--raw-field']);
    expect(mutations[1].at(-1)).toMatch(/^body=/);
    expect(mutations[1].at(-1)).toContain('/pull/10');
    expect(mutations[1].at(-1)).toContain(`/commit/${second}`);
    expect(mutations[1].at(-1)).not.toContain('/pull/999');
    const { default: cli } = await import('./baton-cli.mjs');
    await expect(checkCourseDiff(repo.dir, first, created, mutations[0].at(-1), cli)).resolves.toBeUndefined();
    await expect(checkCourseDiff(repo.dir, second, 'FETCH_HEAD', mutations[1].at(-1).slice('body='.length), cli)).resolves.toBeUndefined();
  } finally { repo.dispose(); }
}, 30_000);

it('S-BTN-105: real builder replays a changed lock and refreshes the home instructions from an older checkout', () => {
  const repo = new GitRepo('baton-bundle-builder-', { origin: true });
  try {
    const source = execFileSync('git', ['archive', 'HEAD', 'src', 'scripts', 'cli', 'package.json',
      'package-lock.json', 'tsconfig.json', '.gitignore'], { cwd: root, maxBuffer: 32 * 1024 * 1024 });
    execFileSync('tar', ['-xf', '-'], { cwd: repo.dir, input: source });
    copyCheckScripts(repo);
    symlinkSync(join(root, 'node_modules'), join(repo.dir, 'node_modules'), 'dir');
    const instructions = (leg) => `src/defaults/courses/create-pr/${leg}.md`;
    const legs = ['implement', 'fix'];
    const rollout = legs.map((leg) => [instructions(leg), readFileSync(join(repo.dir, instructions(leg)), 'utf8')]);
    for (const [path] of rollout) repo.write(path, 'Previous instructions\n');
    expect(run(repo, [])).toMatchObject({ status: 0 });
    const previous = repo.commit('Previous bundle refresh', ['.', ':(exclude)node_modules']);
    // A different Git blob for the lock forces npm ci without changing registry dependencies.
    const lock = 'package-lock.json';
    repo.write(lock, `${readFileSync(join(repo.dir, lock), 'utf8')}\n`);
    for (const [path, text] of rollout) repo.write(path, text);
    const tip = repo.commit('Bring back the rollout instructions with a different lock', [lock, ...legs.map(instructions)]);
    repo.git('push', '-q', 'origin', 'main');
    repo.git('switch', '-qc', 'ticket', previous);
    for (const [path, text] of rollout) repo.write(path, text);
    repo.commit('Change inputs with an older installed lock', legs.map(instructions));
    const drift = run(repo, ['--check']);
    expect(drift.status, drift.stderr).toBe(0);
    expect(drift.stdout).toContain(`stale: ${home}/legs/fix.md\n`);

    const { url, env } = fakeForge(repo);
    const refresh = run(repo, ['--refresh-pr'], env);
    expect(refresh.status, refresh.stderr).toBe(0);
    expect(refresh.stdout).toBe(`${url}\n`);
    repo.git('fetch', '-q', 'origin', 'bundles/refresh');
    expect(repo.git('rev-parse', 'FETCH_HEAD^')).toBe(tip);
    for (const leg of legs) {
      const actual = repo.git('show', `FETCH_HEAD:${home}/legs/${leg}.md`);
      expect(actual).toBe(repo.git('show', `${tip}:${instructions(leg)}`));
      expect(actual).toContain('do not run `node scripts/write-standard-sources.mjs` to regenerate bundles');
      expect(actual).toContain('or commit regenerated `.baton/courses/**` files');
      expect(actual).toMatch(/taking\s+the default branch's bytes/);
      expect(actual).toContain('runner behavior carried by the bundles changes when that refresh lands');
    }
  } finally { repo.dispose(); }
}, 180_000);
