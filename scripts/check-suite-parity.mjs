// Manual stage-1 rehearsal: node --test scripts/check-suite-parity.mjs
// Run the repository's npm entry points and real Vitest in a tiny disposable
// package. Stand in only for work outside the suite. Never issue gate evidence.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { SaxesParser } from 'saxes';

const root = resolve(import.meta.dirname, '..');
const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

function run(entry, fixture) {
  const cwd = mkdtempSync(join(tmpdir(), 'baton-suite-'));
  try {
    const write = (name, data) => writeFileSync(join(cwd, name), data);
    symlinkSync(join(root, 'node_modules'), join(cwd, 'node_modules'), 'dir');
    mkdirSync(join(cwd, 'scripts'));
    write('package.json', JSON.stringify({
      private: true, type: 'module',
      scripts: {
        ...scripts, 'build:ui': 'node step.mjs build', lint: 'node step.mjs lint',
        'check:static': 'node step.mjs static',
      },
    }));
    write('step.mjs', `import { appendFileSync } from 'node:fs';
      appendFileSync('steps', process.argv[2] + '\\n');`);
    write('scripts/check-course-diff.mjs', `import { appendFileSync } from 'node:fs';
      appendFileSync('steps', 'course\\n');`);
    write('scripts/check-operator-release.mjs', `import { appendFileSync } from 'node:fs';
      appendFileSync('steps', 'release\\n');`);
    write('scripts/prepare-test-history.mjs', `import { appendFileSync } from 'node:fs';
      appendFileSync('steps', 'history\\n');`);
    write('vitest.config.mjs', `export default {
      test: { cache: false, reporters: ['junit'], outputFile: process.env.BATON_TEST_REPORT }
    };`);
    write('small suite.test.mjs', `import { test, expect } from 'vitest';
      test('first', () => expect(1).toBe(1));
      ${fixture}`);
    write('unselected.test.mjs', `throw Error('file argument was lost');`);
    const report = join(cwd, 'report.xml');
    const result = spawnSync('npm', ['run', entry, '--', 'small suite.test.mjs'], {
      cwd, encoding: 'utf8', timeout: 60_000,
      env: { ...process.env, BATON_TEST_REPORT: report, BATON_GATE_FAILURES: '', BATON_GATE_FILES: '' },
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.ok(existsSync(report), `${entry} produced no report:\n${result.stdout}\n${result.stderr}`);
    const cases = [];
    const parser = new SaxesParser();
    parser.on('opentag', ({ name, attributes }) => {
      if (name === 'testcase') cases.push(attributes.name);
    });
    parser.write(readFileSync(report, 'utf8')).close();
    const steps = readFileSync(join(cwd, 'steps'), 'utf8').trim().split('\n');
    assert.deepEqual(steps, entry === 'test:no-quint'
      ? ['build', 'course', 'release', 'lint', 'history']
      : result.status === 0 ? ['build', 'history', 'static'] : ['build', 'history']);
    const complete = cases.length === 2 && cases[0] === 'first' && cases[1] === 'second';
    return { status: result.status, cases, passed: result.status === 0 && complete };
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
}

for (const [label, fixture, status] of [
  ['pass', `test('second', () => expect(2).toBe(2));`, 0],
  ['fail', `test('second', () => expect(2).toBe(3));`, 1],
  ['timeout', `test('second', () => new Promise(() => {}), 50);`, 1],
  ['incomplete', '', 0],
]) {
  test(`factory and Actions wrappers: ${label}`, () => {
    const factory = run('test', fixture);
    const actions = run('test:no-quint', fixture);
    assert.deepEqual(factory, actions);
    assert.equal(factory.status, status);
    // A successful exit after selecting too few tests is still incomplete.
    assert.deepEqual(factory.cases, label === 'incomplete' ? ['first'] : ['first', 'second']);
    assert.equal(factory.passed, label === 'pass');
  });
}
