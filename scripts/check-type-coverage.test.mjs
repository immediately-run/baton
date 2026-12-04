// B-282: each TypeScript source belongs to one project's root set. An import can still bring
// it into another project's program, e.g. the local host checking portable core on Node.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { readProjects } from './lib/typeProjects.mjs';

const root = resolve(import.meta.dirname, '..');

function coverageProblems(sources, projects) {
  const owners = new Map(sources.map((path) => [path, []]));
  for (const [project, files] of projects) {
    for (const file of files) {
      if (!owners.has(file)) owners.set(file, []);
      owners.get(file).push(project);
    }
  }
  return [...owners].flatMap(([path, names]) => names.length === 1 ? [] : [
    `${path}: ${names.length ? `included by ${names.join(', ')}` : 'not included by any tsconfig'}`,
  ]);
}

function compiledRoots(directory) {
  return [...readProjects(directory)].map(([name, config]) => [name, config.fileNames.map((file) => relative(directory, file))]);
}

function withProjectFixture(check) {
  const scratch = mkdtempSync(resolve(tmpdir(), 'baton-tsconfig-'));
  try {
    for (const [project] of compiledRoots(root)) {
      writeFileSync(resolve(scratch, project), JSON.stringify({ files: [`${project}.ts`] }));
      writeFileSync(resolve(scratch, `${project}.ts`), 'export {};');
    }
    check(scratch);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

describe('TypeScript project coverage (B-282)', () => {
  it('includes every checked-in or new TypeScript file in exactly one project', () => {
    const paths = [...new Set(execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: root, encoding: 'utf8',
    }).split('\0').filter(Boolean))];
    const sources = paths.filter((path) => /\.(?:[cm]?ts|tsx)$/.test(path) && ts.sys.fileExists(resolve(root, path)));
    expect(sources.length).toBeGreaterThan(0);
    expect(coverageProblems(sources, compiledRoots(root))).toEqual([]);
  });

  it('does not count a file owned only by a config that typecheck does not run', () => {
    withProjectFixture((scratch) => {
      writeFileSync(resolve(scratch, 'tsconfig.probe.json'), '{"files":["probe.ts"]}');
      writeFileSync(resolve(scratch, 'probe.ts'), 'const value: number = "wrong";');
      expect(coverageProblems(['probe.ts'], compiledRoots(scratch))).toEqual(['probe.ts: not included by any tsconfig']);
    });
  });

  it('reports a root resolved by both test projects', () => {
    withProjectFixture((scratch) => {
      writeFileSync(resolve(scratch, 'shared.ts'), 'export {};');
      writeFileSync(resolve(scratch, 'tsconfig.test-node.json'), '{"files":["shared.ts"]}');
      writeFileSync(resolve(scratch, 'tsconfig.test.json'), '{"include":["shared.ts"]}');
      expect(coverageProblems(['shared.ts'], compiledRoots(scratch))).toEqual([
        'shared.ts: included by tsconfig.test-node.json, tsconfig.test.json',
      ]);
    });
  });

  it('reports both missing files and duplicate owners', () => {
    expect(coverageProblems(['one.ts', 'missing.ts', 'duplicate.ts'], [
      ['tsconfig.json', ['one.ts', 'duplicate.ts']],
      ['tsconfig.local.json', ['duplicate.ts']],
    ])).toEqual([
      'missing.ts: not included by any tsconfig',
      'duplicate.ts: included by tsconfig.json, tsconfig.local.json',
    ]);
  });
});
