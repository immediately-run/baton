import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { checkCourseDiff } from './check-course-diff.mjs';

it('S-BTN-447: prints the committed graph changes and requires the exact PR block, including when empty', async () => {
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
      legs: { review: { from: ['filed'], to: ['done'], max_runs: 8,
        requires: { attestations: [{ type: 'std:ci@1', subject: 'work',
          where: [{ path: 'result', op: 'eq', value: { a: 1, b: ['green', 'red'] } }] }] } } } };
    write('.baton/baton.json', { courses: [{ id: 'demo' }] });
    write(path, graph);
    const base = commit();
    graph.legs.review.requires.attestations = [{ subject: 'work', type: 'std:ci@1',
      where: [{ value: { b: ['green', 'red'], a: 1 }, op: 'eq', path: 'result' }] }];
    writeFileSync(join(root, path), JSON.stringify(graph, null, 2));
    const same = commit();
    graph.legs.review.requires.capabilities = ['inference:review'];
    graph.legs.review.max_runs = 3;
    write(path, graph);
    const head = commit();
    graph.legs.review.requires.attestations[0].where[0].value.b.reverse();
    write(path, graph);
    const reorderedArray = commit();
    writeFileSync(join(root, path), 'dirty worktree data, never read');
    const output = 'demo.legs.review.requires.capabilities: [] -> ["inference:review"]\ndemo.legs.review.max_runs: 8 -> 3\n';
    expect(diff(base, head)).toBe(output);
    expect(diff(base, same)).toBe('');
    expect(diff(head, reorderedArray)).toMatch(/requires\.attestations: .*\["green","red"\].* -> .*\["red","green"\]/);
    const expected = '## Resolved course diff\n\n```text\n' + output + '```';
    const empty = '## Resolved course diff\n\n```text\n```';
    await expect(checkCourseDiff(root, base, head, '', cli)).rejects.toThrow(`rerunning the old check reuses the old description. Include this exact block:\n\n${expected}`);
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
