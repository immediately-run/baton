import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { joinParts, part } from './spec-files.mjs';
import { basePending, codeTexts, ledgerProblems, pendingBaseRef, readPending, PENDING, ruleLedger } from './spec-ledger.mjs';

const SPEC = [
  '## 15. Verification',
  '- **R-BTN-1 / R-BTN-2 (both).** `status: built B-276` `status: partly` Text.',
  '- **R-BTN-30 (coverage).** `status: specified B-50 B-276` Text.',
  '### Scenarios',
  '| Scenario | Establishes | Rules |',
  '|---|---|---|',
  '| S-BTN-907 scenario | steps | R-BTN-2 |',
  '| S-BTN-908 another scenario | steps | R-BTN-1',
  '### Gates',
].join('\n');

describe('spec ledger (R-BTN-30)', () => {
  it('requires exactly one valid token for each rule id in a heading', () => {
    for (const replacement of ['', '`status: future`', '`status: partly` `status: retiring`']) {
      const ledger = ruleLedger(SPEC.replace('`status: partly`', replacement), []);
      expect(ledger.problems).toEqual(['R-BTN-1 / R-BTN-2 needs one valid status token per rule']);
    }
  });

  it('requires a source citation for a built rule, not a citation in a test or document', () => {
    const evidence = ['test/unit/one.test.ts', 'src/README.md'].map((path) => [path, 'R-BTN-1']);
    const pending = new Set(['S-BTN-907', 'S-BTN-908']);
    const check = () => ledgerProblems(ruleLedger(SPEC, evidence), new Set(), pending, pending);
    expect(check()).toEqual(['R-BTN-1 is built but no source file cites it']);
    evidence.push(['src/one.ts', 'R-BTN-1']);
    expect(check()).toEqual([]);
  });

  it('fails specified rules only when all their listed tickets are archived', () => {
    const ledger = ruleLedger(SPEC, [['src/one.ts', 'R-BTN-1']]);
    const pending = new Set(['S-BTN-907', 'S-BTN-908']);
    expect(ledgerProblems(ledger, new Set(['B-50']), pending, pending)).toEqual([]);
    expect(ledgerProblems(ledger, new Set(['B-50', 'B-276']), pending, pending)).toEqual([
      'R-BTN-30 is specified but all its tickets are archived: B-50, B-276',
    ]);
  });

  it('counts a test filename or literal title, and checks rows even without a trailing pipe', () => {
    const evidence = [
      ['src/one.ts', 'R-BTN-1'],
      ['test/integration/S-BTN-907.a.test.ts', ''],
      ['test/unit/one.test.ts', `
        // S-BTN-908 replaced a retired scenario
        const fixture = "it('S-BTN-908 fixture', () => {})";
        it('S-BTN-9080 is a different scenario', () => expect(fixture).toContain('S-BTN-908'));
      `],
      ['test/unit/helpers.ts', '// S-BTN-908'],
    ];
    const ledger = ruleLedger(SPEC, evidence);
    const base = new Set(['S-BTN-907']);
    expect(ledger.rules.get('R-BTN-2').tests).toEqual(['test/integration/S-BTN-907.a.test.ts']);
    expect(ledgerProblems(ledger, new Set(), base, base)).toEqual([
      'S-BTN-908 has neither a test nor a pending entry',
      'S-BTN-907 no longer needs a pending entry; remove it',
    ]);
    expect(ledgerProblems(ledger, new Set(), new Set(['S-BTN-908']), base)).toEqual([
      'S-BTN-908 adds to the pending list without a ticket; its file must name the open ticket that builds it',
    ]);
    evidence[2][1] = "it('S-BTN-908 checks the result', () => {})";
    expect(ledgerProblems(ruleLedger(SPEC, evidence), new Set(), new Set(), base)).toEqual([]);
    expect(ruleLedger(SPEC, evidence).rules.get('R-BTN-1').tests).toEqual(['test/unit/one.test.ts']);
  });

  it.each([
    'const it = x => x; it("S-BTN-907");',
    'import { it } from "vitest"; function fixture(it) { it("S-BTN-907"); }',
    'import { it } from "./fixture"; it.each([1])("S-BTN-907", () => {});',
    'import { expect } from "vitest"; it("S-BTN-907", () => {});',
    'import type { it } from "vitest"; it("S-BTN-907", () => {});',
    'it.each("S-BTN-907");',
    'it.unknown("S-BTN-907", () => {});',
    'it.shuffle("S-BTN-907", () => {});',
    'const it = { each: () => x => x }; (it["each"]([1]))("S-BTN-907");',
    'import * as v from "vitest"; function fixture(v) { v["describe"].shuffle("S-BTN-907", () => {}); }',
  ])('ignores titles that are not Vitest registrations: %s', (text) => {
    expect(ruleLedger(SPEC, [['test/unit/one.test.ts', text]]).covered).toEqual(new Set());
  });

  it.each([
    'it.each([1])("S-BTN-907 case %d", () => {});',
    'import { it } from "vitest"; it.runIf(true)("S-BTN-907", () => {});',
    'import { it as check } from "vitest"; check.concurrent.skipIf(false).only(`S-BTN-907`, () => {});',
    'import * as v from "vitest"; v.describe.each([1])("S-BTN-907", () => {});',
    'describe.each`n\n1`("S-BTN-907", () => {});',
    'it["each"]([1])("S-BTN-907 case %d", () => {});',
    '(it.each([1]))("S-BTN-907 case %d", () => {});',
    'describe.shuffle("S-BTN-907", () => {});',
    'import * as v from "vitest"; ((v)["it"][`runIf`](true))["only"]("S-BTN-907", () => {});',
  ])('counts literal titles on Vitest chains: %s', (text) => {
    expect(ruleLedger(SPEC, [['test/unit/one.test.ts', text]]).covered).toEqual(new Set(['S-BTN-907']));
  });

  it('reads scenario tables, not standalone rows or fenced examples under Gates', () => {
    const spec = SPEC.replace('### Gates', [
      '',
      '| S-BTN-909 standalone | steps | R-BTN-1 |',
      '',
      '### Gates',
      '```md',
      '### Scenarios',
      '| Scenario | Establishes | Rules |',
      '|---|---|---|',
      '| S-BTN-907 example | steps | R-BTN-1 |',
      '```',
    ].join('\n'));
    const path = 'test/unit/one.test.ts';
    const ledger = ruleLedger(spec, [[path, 'it("S-BTN-907", () => {});']]);
    expect([...ledger.scenarios.keys()]).toEqual(['S-BTN-907', 'S-BTN-908']);
    expect(ledger.rules.get('R-BTN-2').tests).toEqual([path]);
    expect(ledger.rules.get('R-BTN-1').tests).toEqual([]);
  });

  it('reads only section 15 scenarios in the joined spec', () => {
    const otherScenarios = [
      '### Scenarios',
      '| Scenario | Establishes | Rules |',
      '|---|---|---|',
      '| S-BTN-907 duplicate | steps | R-BTN-1 |',
      '| S-BTN-909 unrelated | steps | R-BTN-1 |',
      '',
    ].join('\n');
    const spec = joinParts([
      part('14-earlier.md', '14-earlier.md', `## 14. Earlier\n${otherScenarios}`),
      part('15-verification.md', '15-verification.md', `${SPEC}\n`),
      part('16-later.md', '16-later.md', `## 16. Later\n${otherScenarios}`),
    ]);
    const path = 'test/unit/one.test.ts';
    const ledger = ruleLedger(spec, [[path, 'it("S-BTN-907", () => {});']]);
    expect(ledger.scenarios).toEqual(new Map([
      ['S-BTN-907', new Set(['R-BTN-2'])],
      ['S-BTN-908', new Set(['R-BTN-1'])],
    ]));
    expect(ledger.rules.get('R-BTN-2').tests).toEqual([path]);
    expect(ledger.rules.get('R-BTN-1').tests).toEqual([]);
  });

  it('lets the pending list grow only by an entry naming an open ticket (owner ruling 2026-11-26)', () => {
    const ledger = ruleLedger(SPEC, [['src/one.ts', 'R-BTN-1']]);
    const base = new Set(['S-BTN-907']);
    const open = new Set(['B-338']);
    const entries = (ticket) => new Map([['S-BTN-907', null], ['S-BTN-908', ticket]]);
    const tagged = entries('B-338');
    expect(ledgerProblems(ledger, new Set(), tagged, base, open)).toEqual([]);
    expect(ledgerProblems(ledger, new Set(), entries(null), base, open)).toEqual([
      'S-BTN-908 adds to the pending list without a ticket; its file must name the open ticket that builds it',
    ]);
    for (const ticket of ['B-1', 'B-9999']) { // a done ticket and a missing one are both absent from `open`
      expect(ledgerProblems(ledger, new Set(), entries(ticket), base, open)).toEqual([
        `S-BTN-908 adds to the pending list naming ${ticket}, which is not an open ticket in tickets/`,
      ]);
    }
    // An entry already on the default branch keeps its place, tagged or not.
    expect(ledgerProblems(ledger, new Set(), tagged, new Set(['S-BTN-907', 'S-BTN-908']))).toEqual([]);
  });

  it('reads one file per id and rejects malformed records and the obsolete aggregate', () => {
    const root = mkdtempSync(join(tmpdir(), 'baton-pending-'));
    try {
      const dir = join(root, PENDING);
      expect(readPending(root)).toEqual(new Map());
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'S-BTN-907.json'), 'null');
      writeFileSync(join(dir, 'S-BTN-908.json'), '"B-338"');
      expect(readPending(root)).toEqual(new Map([['S-BTN-907', null], ['S-BTN-908', 'B-338']]));
      for (const value of ['{}', '""', '"B-future"']) {
        writeFileSync(join(dir, 'S-BTN-908.json'), value);
        expect(() => readPending(root)).toThrow('S-BTN-908.json: expected null or a JSON ticket id string');
      }
      writeFileSync(join(dir, 'S-BTN-908.json'), '"B-338"');
      mkdirSync(join(dir, 'S-BTN-909.json'));
      expect(() => readPending(root)).toThrow('S-BTN-909.json: expected a regular');
      writeFileSync(`${dir}.json`, '[]');
      expect(() => readPending(root)).toThrow('was replaced');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('gives the same ledger before and after generated dashboard output appears', () => {
    const root = mkdtempSync(join(tmpdir(), 'baton-ledger-'));
    try {
      const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
      git('init', '-q');
      mkdirSync(join(root, 'src/dashboard'), { recursive: true });
      writeFileSync(join(root, '.gitignore'), '/src/dashboard/dist/\n');
      writeFileSync(join(root, 'src/dashboard/app.ts'), '// R-BTN-1');
      git('add', '.');
      const before = ruleLedger(SPEC, codeTexts(root));
      expect(before.rules.get('R-BTN-1').sources).toEqual(['src/dashboard/app.ts']);
      mkdirSync(join(root, 'src/dashboard/dist'));
      writeFileSync(join(root, 'src/dashboard/dist/app.js'), '// R-BTN-1');
      expect(ruleLedger(SPEC, codeTexts(root))).toEqual(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('reads the committed base list, or derives it from the base tests before first landing', () => {
    const root = mkdtempSync(join(tmpdir(), 'baton-pending-'));
    try {
      const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
      const verification = 'spec/verification.md';
      const commit = () => {
        git('add', '.');
        git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-m', 'fixture');
      };
      git('init', '-q');
      mkdirSync(join(root, 'spec'));
      mkdirSync(join(root, 'test'));
      writeFileSync(join(root, verification), SPEC);
      writeFileSync(join(root, 'test', 'one.test.ts'), "describe('S-BTN-907', () => { it('works', () => {}) });\n// S-BTN-908");
      commit();
      expect(basePending(root, 'HEAD', verification)).toEqual(new Set(['S-BTN-908']));
      writeFileSync(join(root, `${PENDING}.json`), '[{"id":"S-BTN-908","ticket":"B-338"}]');
      commit();
      unlinkSync(join(root, `${PENDING}.json`));
      expect(basePending(root, 'HEAD', verification)).toEqual(new Set(['S-BTN-908']));
      mkdirSync(join(root, PENDING));
      writeFileSync(join(root, PENDING, 'S-BTN-908.json'), 'null');
      commit();
      unlinkSync(join(root, PENDING, 'S-BTN-908.json'));
      expect(basePending(root, 'HEAD', verification)).toEqual(new Set(['S-BTN-908']));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('B-413: branches retiring different pending scenarios merge without a conflict', () => {
    const root = mkdtempSync(join(tmpdir(), 'baton-pending-merge-'));
    const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();
    try {
      git('init', '-q', '-b', 'main');
      mkdirSync(join(root, PENDING), { recursive: true });
      const first = `${PENDING}/S-BTN-907.json`;
      const second = `${PENDING}/S-BTN-908.json`;
      for (const file of [first, second]) writeFileSync(join(root, file), 'null');
      git('add', first, second);
      git('commit', '-qm', 'Both scenarios pending');
      for (const [branch, file] of [['first', first], ['second', second]]) {
        git('switch', '-qc', branch, 'main');
        git('rm', file);
        git('commit', '-qm', `Retire ${file}`);
      }
      git('merge', '--no-edit', 'first');
      expect(git('diff', '--name-status', 'main', 'HEAD')).toBe(`D\t${first}\nD\t${second}`);
      expect(readPending(root)).toEqual(new Map());
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('accepts inherited pending entries after main retires them, but rejects additions without a ticket', () => {
    const root = mkdtempSync(join(tmpdir(), 'baton-pending-base-'));
    const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();
    try {
      git('init', '-qb', 'main');
      mkdirSync(join(root, PENDING), { recursive: true });
      const retired = `${PENDING}/S-BTN-907.json`;
      const retained = `${PENDING}/S-BTN-908.json`;
      for (const file of [retired, retained]) writeFileSync(join(root, file), 'null');
      git('add', PENDING);
      git('commit', '-qm', 'Scenarios pending');
      git('branch', 'topic');
      git('rm', retired);
      git('commit', '-qm', 'Retire old entry');
      git('update-ref', 'refs/remotes/origin/main', 'HEAD');
      git('switch', '-q', 'topic');
      git('commit', '-qm', 'Unrelated branch change', '--allow-empty');

      const problems = (spec) => ledgerProblems(ruleLedger(spec, [['src/one.ts', 'R-BTN-1']]), new Set(),
        readPending(root), basePending(root, pendingBaseRef(root, {}), 'unused'));
      expect(problems(SPEC)).toEqual([]);
      const added = `${PENDING}/S-BTN-909.json`;
      writeFileSync(join(root, added), 'null');
      git('add', added);
      git('commit', '-qm', 'Add a pending entry');
      expect(problems(SPEC.replace('### Gates', '| S-BTN-909 added scenario | steps | R-BTN-1 |\n### Gates'))).toEqual([
        'S-BTN-909 adds to the pending list without a ticket; its file must name the open ticket that builds it',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('uses the previous tip or exact PR event base in shallow Actions checkouts', () => {
    const root = mkdtempSync(join(tmpdir(), 'baton-push-'));
    try {
      const origin = join(root, 'origin');
      const clone = join(root, 'clone');
      mkdirSync(origin);
      const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
      const commit = () => git(origin, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-am', 'fixture');
      git(origin, 'init', '-q', '-b', 'main');
      mkdirSync(join(origin, PENDING), { recursive: true });
      const existing = join(origin, PENDING, 'S-BTN-907.json');
      writeFileSync(existing, 'null');
      git(origin, 'add', PENDING);
      commit();
      const before = git(origin, 'rev-parse', 'HEAD');
      writeFileSync(join(origin, PENDING, 'S-BTN-908.json'), 'null');
      git(origin, 'add', PENDING);
      commit();
      git(root, 'clone', '-q', '--depth=1', `file://${origin}`, clone);
      expect(() => git(clone, 'cat-file', '-e', before)).toThrow();
      const event = join(root, 'event.json');
      writeFileSync(event, JSON.stringify({ before, pull_request: { base: { sha: before } } }));
      const env = { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_PATH: event };
      const prBase = pendingBaseRef(clone, { ...env, GITHUB_EVENT_NAME: 'pull_request' });
      expect(prBase).toBe(before);
      expect(basePending(clone, prBase, 'unused')).toEqual(new Set(['S-BTN-907']));
      // Make sure the main-push path also fetches the commit when it is absent.
      rmSync(clone, { recursive: true, force: true });
      git(root, 'clone', '-q', '--depth=1', `file://${origin}`, clone);
      const base = pendingBaseRef(clone, env);
      expect(base).toBe(before);
      expect(basePending(clone, base, 'unused')).toEqual(new Set(['S-BTN-907']));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
