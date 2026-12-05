import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { sectionPairProblems } from '../check-spec.mjs';
import { newExceptionProblems, priorExceptions } from './check-exceptions.mjs';

it('caps exceptions at the published push tip and the exact PR base', () => {
  const dir = mkdtempSync(join(tmpdir(), 'baton-exception-base-'));
  const remote = join(dir, 'remote');
  const clone = join(dir, 'clone');
  const event = join(dir, 'event.json');
  const file = 'scripts/section-pair-exceptions.json';
  const key = ['src/widget.ts', '\u00a71.2', 'R-BTN-1'].join(' ');
  const candidate = { [key]: 'B-385' };
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  const commit = (message) => git(remote, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--no-gpg-sign', '-qam', message, '--allow-empty');
  const hosted = (name, payload) => {
    writeFileSync(event, JSON.stringify(payload));
    return { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: name, GITHUB_EVENT_PATH: event };
  };
  try {
    git(dir, 'init', '-qb', 'main', remote);
    mkdirSync(join(remote, 'scripts'));
    writeFileSync(join(remote, file), '{}');
    git(remote, 'add', file);
    commit('published');
    const before = git(remote, 'rev-parse', 'HEAD');
    git(remote, 'switch', '-qc', 'feature');
    writeFileSync(join(remote, file), JSON.stringify(candidate));
    commit('first pushed commit adds the exception');
    commit('second pushed commit leaves the exception in place');
    git(dir, 'clone', '-q', '--depth=1', '-b', 'feature', `file://${remote}`, clone);
    expect(() => git(clone, 'cat-file', '-e', before)).toThrow();

    const push = hosted('push', { before, ref: 'refs/heads/feature' });
    expect(newExceptionProblems('test', candidate, priorExceptions(clone, file, push)))
      .toEqual([`test: new exception ${key}; the list may only shrink`]);
    expect(sectionPairProblems(clone, [key], push))
      .toEqual([`section does not own rule: new exception ${key}; the list may only shrink`]);
    expect(priorExceptions(clone, file, hosted('push', { before: '0'.repeat(40), ref: 'refs/heads/feature' }))).toEqual({});
    expect(priorExceptions(clone, file, hosted('pull_request', { pull_request: { base: { sha: before } } }))).toEqual({});
    expect(() => priorExceptions(clone, file, hosted('push', { before: 'HEAD^1' }))).toThrow(/invalid push baseline/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
