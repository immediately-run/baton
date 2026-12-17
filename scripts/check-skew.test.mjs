import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

it('S-BTN-451: check:skew warns for an added arena-only need', () => {
  const root = resolve(import.meta.dirname, '..');
  const home = mkdtempSync(join(tmpdir(), 'baton-skew-report-'));
  const git = (...args) => execFileSync('git', ['-C', home, ...args], { encoding: 'utf8' }).trim();
  try {
    git('init', '-q');
    git('config', 'user.name', 'Skew Fixture');
    git('config', 'user.email', 'fixture@example.test');
    git('config', 'commit.gpgsign', 'false');
    mkdirSync(join(home, 'src/shared'), { recursive: true });
    const protocol = 'src/shared/protocol.mjs';
    const source = readFileSync(join(root, protocol), 'utf8');
    // The parent has every current entry except needs; the candidate restores that entry.
    const prior = source.replace("Object.entries(result).map", "Object.entries(result).filter(([name]) => name !== 'needs').map");
    expect(prior).not.toBe(source);
    for (const file of ['std.mjs', 'contractPointerShapes.mjs']) cpSync(join(root, 'src/shared', file), join(home, 'src/shared', file));
    writeFileSync(join(home, protocol), prior);
    git('add', 'src');
    git('commit', '-qm', 'Fixture prior manifest');
    const base = git('rev-parse', 'HEAD');
    git('update-ref', 'refs/remotes/origin/main', base);
    writeFileSync(join(home, protocol), source);
    git('commit', '-qam', 'Fixture adds result:needs@1');

    cpSync(join(root, 'src'), join(home, 'src'), { recursive: true, filter: (path) => !path.endsWith('/dashboard/dist') });
    for (const file of ['package.json', 'scripts/check-skew.mjs', 'scripts/lib/previousRunner.mjs', '.baton/courses/create-pr/course.json']) {
      const path = join(home, file);
      mkdirSync(resolve(path, '..'), { recursive: true });
      cpSync(join(root, file), path);
    }
    symlinkSync(join(root, 'node_modules'), join(home, 'node_modules'), 'dir');
    const path = join(home, '.baton/courses/create-pr/course.json');
    const arena = JSON.parse(readFileSync(path, 'utf8'));
    arena.legs.review.requires.capabilities.push('runner:result:needs.1');
    writeFileSync(path, JSON.stringify(arena));
    const result = execFileSync('/bin/sh', ['-c', 'node scripts/check-skew.mjs 2>&1'], { cwd: home, encoding: 'utf8' });
    expect(result).toContain(`comparing with ${base}`);
    expect(result).toMatch(/\+ result:needs@1: .*create-pr\/review/);
    expect(result).not.toContain('create-pr (generated)/review');
    expect(result).toContain('warning: upgrade runners before these legs run');
  } finally { rmSync(home, { recursive: true, force: true }); }
});
