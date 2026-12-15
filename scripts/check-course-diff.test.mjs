import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { checkCourseDiff } from './check-course-diff.mjs';

it('S-BTN-439: prints the committed graph changes and requires the exact PR block, including when empty', async () => {
  const { default: cli } = await import('./baton-cli.mjs');
  const root = mkdtempSync(join(tmpdir(), 'baton-course-diff-test-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const write = (path, value) => writeFileSync(join(root, path), JSON.stringify(value));
  const commit = () => { git('add', '.'); git('commit', '-qm', 'fixture'); return git('rev-parse', 'HEAD'); };
  const path = '.baton/courses/demo/course.json';
  const diff = (base, head) => execFileSync(process.execPath,
    [fileURLToPath(new URL('../cli/baton.mjs', import.meta.url)), 'repo', 'init', '--check', '--diff', base, head],
    { cwd: root, env: { ...process.env, BATON_HOME: root }, encoding: 'utf8' });
  try {
    git('init', '-q');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.com');
    mkdirSync(join(root, '.baton/courses/demo'), { recursive: true });
    const graph = { start: 'filed', start_leg: 'review', end: ['done'], stations: { filed: {}, done: {} },
      legs: { review: { from: ['filed'], to: ['done'], max_runs: 8 } } };
    write('.baton/baton.json', { courses: [{ id: 'demo' }] });
    write(path, graph);
    const base = commit();
    writeFileSync(join(root, path), JSON.stringify(graph, null, 2));
    const same = commit();
    graph.legs.review = { ...graph.legs.review, max_runs: 3, requires: { capabilities: ['inference:review'] } };
    write(path, graph);
    const head = commit();
    writeFileSync(join(root, path), 'dirty worktree data, never read');
    const output = 'demo.legs.review.requires.capabilities: [] -> ["inference:review"]\ndemo.legs.review.max_runs: 8 -> 3\n';
    expect(diff(base, head)).toBe(output);
    expect(diff(base, same)).toBe('');
    const expected = '## Resolved course diff\n\n```text\n' + output + '```';
    const empty = '## Resolved course diff\n\n```text\n```';
    await expect(checkCourseDiff(root, base, head, '', cli)).rejects.toThrow(expected);
    await expect(checkCourseDiff(root, base, head, empty, cli)).rejects.toThrow(expected);
    await expect(checkCourseDiff(root, base, head, `~~~~\n${expected}\n~~~~`, cli)).rejects.toThrow(expected);
    await expect(checkCourseDiff(root, base, head, `What changed\r\n\r\n${expected.replaceAll('\n', '\r\n')}`, cli)).resolves.toBeUndefined();
    await expect(checkCourseDiff(root, base, same, '', cli)).rejects.toThrow(empty);
    await expect(checkCourseDiff(root, base, same, empty, cli)).resolves.toBeUndefined();
    await expect(checkCourseDiff(root, same, same, '', cli)).resolves.toBeUndefined();
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}, 60_000);
