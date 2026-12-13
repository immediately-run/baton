import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rerunFile, timeoutFiles } from '../../src/defaults/test-rerun';

describe('S-BTN-382: bounded isolated reruns', () => {
  let dir: string;
  let tree: string;
  let report: string;
  const pattern = 'Test timed out in \\d+ms';
  const failure = (file: string) => `<testcase file="${file}"><failure message="Test timed out in 30ms"/></testcase>`;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'baton-test-rerun-'));
    tree = join(dir, 'tree');
    mkdirSync(tree);
    report = join(dir, 'tests.xml');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('refuses parent traversal and symlinks out of the scratch tree', () => {
    writeFileSync(join(dir, 'x'), 'outside');
    symlinkSync(join(dir, 'x'), join(tree, 'link'));
    for (const file of ['../x', 'link']) {
      writeFileSync(report, `<testsuite>${failure(file)}</testsuite>`);
      expect(timeoutFiles(report, tree, pattern), file).toEqual([]);
    }
  });

  it('reads entities, deduplicates files and refuses incomplete reports and counts', () => {
    writeFileSync(join(tree, 'a&b.js'), '');
    const cases = failure('a&amp;b.js').repeat(2);
    writeFileSync(report, `<testsuite failures="2">${cases}</testsuite>`);
    expect(timeoutFiles(report, tree, pattern)).toEqual(['a&b.js']);
    for (const xml of [`<testsuite>${cases}`, `<testsuite failures="3">${cases}</testsuite>`]) {
      writeFileSync(report, xml);
      expect(timeoutFiles(report, tree, pattern)).toEqual([]);
    }
  });

  it('translates absolute report paths without consulting the full-run files', () => {
    const fullRun = join(dir, 'full');
    mkdirSync(fullRun);
    writeFileSync(join(tree, 'x.js'), 'candidate');
    symlinkSync(join(dir, 'outside.js'), join(fullRun, 'x.js'));
    const parse = (file: string) => {
      writeFileSync(report, `<testsuite>${failure(file)}</testsuite>`);
      return timeoutFiles(report, tree, pattern, fullRun);
    };
    expect(parse(join(fullRun, 'x.js'))).toEqual(['x.js']);
    expect(parse(join(tree, 'x.js'))).toEqual([]);
  });

  it('kills a hanging npm script at the rerun bound and returns no green result', async () => {
    writeFileSync(join(tree, 'package.json'), JSON.stringify({ scripts: { test: 'node hang.cjs' } }));
    writeFileSync(join(tree, 'hang.cjs'), 'setInterval(() => {}, 1_000);');
    expect(await rerunFile(tree, 'test', 'hang.cjs', { ms: 1_000, source: 'leg' })).toBeNull();
  }, 5_000);
});
