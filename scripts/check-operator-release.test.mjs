import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';

it('S-BTN-97: CI compares an unpublished main push with the event before SHA', () => {
  const dir = mkdtempSync(join(tmpdir(), 'baton-operator-push-'));
  try {
    const origin = join(dir, 'origin');
    mkdirSync(origin);
    const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
    git(origin, 'init', '-q');
    git(origin, 'config', 'user.name', 'Release Fixture');
    git(origin, 'config', 'user.email', 'release@example.test');
    const commit = (message) => {
      git(origin, 'add', '.');
      git(origin, '-c', 'commit.gpgsign=false', 'commit', '-qm', message);
      return git(origin, 'rev-parse', 'HEAD');
    };
    const source = readFileSync(new URL('../cli/baton.mjs', import.meta.url), 'utf8');
    mkdirSync(join(origin, 'cli'));
    mkdirSync(join(origin, 'scripts'));
    for (const file of ['check-operator-release.mjs', 'check-operator-surface.mjs']) {
      copyFileSync(new URL(file, import.meta.url), join(origin, 'scripts', file));
    }
    const packageVersion = (version) => writeFileSync(join(origin, 'package.json'), JSON.stringify({ name: 'fixture', version }));
    const cli = join(origin, 'cli/baton.mjs');
    packageVersion('0.1.5');
    writeFileSync(cli, source);
    const before = commit('pre-push main');
    const changed = source.replace("['workflow', 'tag', 'steps'", "['new-owner-flag', 'workflow', 'tag', 'steps'");
    expect(changed, 'the owner bar fixture must add an option').not.toBe(source);
    writeFileSync(cli, changed);
    commit('add an owner flag');
    writeFileSync(join(origin, 'README.md'), 'Second commit in the push.\n');
    commit('unrelated follow-up');

    const bin = join(dir, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'npm'), '#!/bin/sh\necho \'["0.1.4"]\'\n', { mode: 0o755 });
    const event = join(dir, 'push.json');
    writeFileSync(event, JSON.stringify({ before, ref: 'refs/heads/main' }));
    const run = (name) => {
      const cwd = join(dir, name);
      git(dir, 'clone', '-q', '--depth=1', pathToFileURL(origin).href, cwd);
      symlinkSync(resolve(import.meta.dirname, '../node_modules'), join(cwd, 'node_modules'), 'dir');
      const result = spawnSync(process.execPath, ['scripts/check-operator-release.mjs', '--ci'], {
        cwd, encoding: 'utf8', timeout: 15_000, env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`,
          GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_PATH: event },
      });
      if (result.error) throw result.error;
      return result;
    };
    const unchangedVersion = run('unchanged-version');
    expect(unchangedVersion.stderr).toMatch(/differs at 0\.1\.5 \(unpublished pre-push main\)[\s\S]*new-owner-flag/);
    expect(unchangedVersion.status).toBe(1);

    packageVersion('0.1.6');
    commit('bump version');
    const bumpedVersion = run('bumped-version');
    expect(bumpedVersion.status, bumpedVersion.stderr).toBe(0);
    expect(bumpedVersion.stdout).toContain('0.1.6 is not yet published');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
