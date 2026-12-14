// B-608: each scenario is its own file; the table is generated and never committed.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scenarioRowProblems } from './check-spec.mjs';
import { indexText, part } from './spec-files.mjs';
import { proveConversion, withoutScenarioTables } from './scenario-files.mjs';
import { ruleLedger, scenarioIds, specWithScenarios } from './spec-ledger.mjs';
import { readSpecAt } from './spec-tools.mjs';
import {
  convertTable, duplicateProblems, parseScenarioFile, readScenarioFiles, rebaseLinks, scenarioFileText,
  scenarioTable, tableScenarios, withScenarioTable,
} from './lib/scenarioFiles.mjs';

/** §15 as it stood before the conversion: two groups, a row with no Rules cell, a link, and a
 *  second table after the first whose row stays in the last group. */
const BEFORE = [
  '## 15. Verification',
  '',
  '- **R-BTN-1 / R-BTN-2 (both).** `status: built` `status: built` Text.',
  '',
  '### Scenarios',
  '',
  'Each row says what its scenario establishes.',
  '',
  '| Scenario | Establishes | Rules |',
  '|---|---|---|',
  '| **§1** | | |',
  '| S-BTN-907 a `scenario` | Steps run. Then more. | R-BTN-2 |',
  '| S-BTN-5 an earlier one | It holds ([R-BTN-1](03-x.md#sec-3-4)) |',
  '| **§16** | | |',
  '| S-BTN-908 another | `GET /v1/{repo}` answers. | R-BTN-1, R-BTN-2 |',
  '',
  '| Scenario | Must hold | Rule |',
  '|---|---|---|',
  '| S-BTN-909 soak | It soaks. | R-BTN-1 |',
  '',
  '### Gates',
  '',
  '| Gate | Must hold | Proved by |',
  '|---|---|---|',
  '| G-BTN-1 | A gate | S-BTN-907 |',
  '',
].join('\n');

const AFTER = withoutScenarioTables(BEFORE);
const files = () => convertTable(BEFORE).map((s) => parseScenarioFile(s.path, scenarioFileText(s)));
const CODE = [['test/unit/a.test.ts', "it('S-BTN-907 runs', () => {}); it('S-BTN-909 soaks', () => {});"]];

describe('the conversion (B-608)', () => {
  it('writes one file per row, keeping its section and place, its links rebased to the file', () => {
    const scenarios = convertTable(BEFORE);
    expect(scenarios.map((s) => [s.id, s.section, s.order])).toEqual([
      ['S-BTN-907', '§1', 10], ['S-BTN-5', '§1', 20], ['S-BTN-908', '§16', 10], ['S-BTN-909', '§16', 20],
    ]);
    expect(scenarios[1].rules).toBeNull();
    expect(scenarios[1].establishes).toBe('It holds ([R-BTN-1](../BATON_SPEC/03-x.md#sec-3-4))');
    expect(scenarioFileText(scenarios[0])).toBe([
      '---', 'title: "S-BTN-907 a `scenario`"', 'description: "Steps run."', 'section: "§1"', 'order: 10', '---',
      'Steps run. Then more.', '', '**Rules:** R-BTN-2', '',
    ].join('\n'));
  });

  it('takes the tables out of §15 and leaves its prose and its gates', () => {
    expect(AFTER).toContain('Each row says what its scenario establishes.\n\n### Gates');
    expect(AFTER).toContain('| G-BTN-1 | A gate | S-BTN-907 |');
    expect(tableScenarios(AFTER)).toEqual([]);
  });

  it('round-trips: the table generated from the files is the table removed, row for row', () => {
    const proof = proveConversion(BEFORE, AFTER, files(), CODE);
    expect(proof).toMatchObject({ rows: true, ledger: true, leftover: 0, before: 4, after: 4 });
  });

  it("keeps the ledger's scenario evidence: the scenarios, their rules and the ones a test names", () => {
    const before = ruleLedger(BEFORE, CODE);
    const after = ruleLedger(withScenarioTable(AFTER, files()), CODE);
    expect(after.scenarios).toEqual(before.scenarios);
    expect(after.covered).toEqual(new Set(['S-BTN-907', 'S-BTN-909']));
    expect(after.rules.get('R-BTN-2').tests).toEqual(before.rules.get('R-BTN-2').tests);
  });

  it('notices a changed row', () => {
    const changed = files().map((s) => (s.id === 'S-BTN-908' ? { ...s, establishes: 'Reworded.' } : s));
    expect(proveConversion(BEFORE, AFTER, changed, CODE)).toMatchObject({ rows: false, firstDiff: { before: { id: 'S-BTN-908' } } });
  });
});

describe('the generated table (B-608)', () => {
  it('goes back under §15 Scenarios, before the next heading, where the parsers read it', () => {
    const spec = withScenarioTable(AFTER, files());
    expect(spec.indexOf('| S-BTN-909 soak |')).toBeLessThan(spec.indexOf('### Gates'));
    expect([...scenarioIds(spec)].sort()).toEqual(['S-BTN-5', 'S-BTN-907', 'S-BTN-908', 'S-BTN-909']);
  });

  it('orders by section number, then order, then id', () => {
    const s = (id, section, order) => ({ id, title: id, section, order, establishes: 'x', rules: null });
    const table = scenarioTable([s('S-BTN-3', '§10', 10), s('S-BTN-2', '§2', 20), s('S-BTN-9', '§2', 10), s('S-BTN-1', '§2', 20)]);
    expect(table.split('\n').slice(2).map((l) => l.split(' |')[0])).toEqual(['| **§2**', '| S-BTN-9', '| S-BTN-1', '| S-BTN-2', '| **§10**', '| S-BTN-3']);
  });

  it('rebases a file\'s links to where the table is written', () => {
    expect(rebaseLinks('[a](../BATON_SPEC/03-x.md#s) [b](../../test/t.ts) [c](https://x.org/y) [d](#here)', 'spec/scenarios', 'spec'))
      .toBe('[a](BATON_SPEC/03-x.md#s) [b](../test/t.ts) [c](https://x.org/y) [d](#here)');
  });

  it('is written into the index with its links relative to the index, each scenario listed with its file', () => {
    const parts = [part('15-verification.md', 'spec/BATON_SPEC/15-verification.md', AFTER)];
    const text = indexText(parts, ruleLedger(withScenarioTable(AFTER, files()), []), files());
    expect(text).toContain('| S-BTN-5 | an earlier one | [`S-BTN-5.md`](scenarios/S-BTN-5.md) |');
    expect(text).toContain('## The scenario table');
    expect(text).toContain('| S-BTN-5 an earlier one | It holds ([R-BTN-1](BATON_SPEC/03-x.md#sec-3-4)) |');
  });
});

describe("check:spec's guards (B-608)", () => {
  const dirs = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
  const tree = (entries) => {
    const root = mkdtempSync(join(tmpdir(), 'scenarios-'));
    dirs.push(root);
    mkdirSync(join(root, 'spec/scenarios'), { recursive: true });
    mkdirSync(join(root, 'spec/BATON_SPEC'), { recursive: true });
    for (const [name, text] of Object.entries(entries)) writeFileSync(join(root, name), text);
    return root;
  };
  const good = (id, title = `${id} a scenario`) => `---\ntitle: "${title}"\ndescription: "D."\nsection: "§3"\norder: 10\n---\nIt holds.\n\n**Rules:** R-BTN-1\n`;

  it('refuses a scenario row in 15-verification.md', () => {
    const parts = [part('15-verification.md', 'spec/BATON_SPEC/15-verification.md', `---\ntitle: "15"\n---\n${BEFORE}`)];
    expect(scenarioRowProblems(parts)).toEqual(['S-BTN-907', 'S-BTN-5', 'S-BTN-908', 'S-BTN-909'].map((id, i) =>
      `spec/BATON_SPEC/15-verification.md:${[15, 16, 18, 22][i]}: ${id} is a row of §15's Scenarios table; a scenario is its own file, spec/scenarios/${id}.md (B-608)`));
    expect(scenarioRowProblems([part('15-verification.md', 'spec/BATON_SPEC/15-verification.md', AFTER)])).toEqual([]);
  });

  it('refuses a file whose title names another id than its file name', () => {
    expect(parseScenarioFile('spec/scenarios/S-BTN-7.md', good('S-BTN-8')).problems)
      .toEqual(['spec/scenarios/S-BTN-7.md: its title names S-BTN-8, not S-BTN-7, the id of its file name']);
  });

  it('refuses one id in two files', () => {
    const root = tree({ 'spec/scenarios/S-BTN-7.md': good('S-BTN-7'), 'spec/scenarios/S-BTN-8.md': good('S-BTN-7', 'S-BTN-7 the same') });
    const { problems } = readScenarioFiles(root);
    expect(problems).toContain('S-BTN-7 is defined twice: spec/scenarios/S-BTN-7.md and spec/scenarios/S-BTN-8.md');
    expect(duplicateProblems([{ id: 'S-BTN-1', title: 'S-BTN-1 a', path: 'a' }, { id: 'S-BTN-1', title: 'S-BTN-1 b', path: 'b' }]))
      .toEqual(['S-BTN-1 is defined twice: a and b']);
  });

  it('refuses a file outside the grammar and a body of another shape', () => {
    const root = tree({
      'spec/scenarios/S-BTN-07.md': good('S-BTN-7'),
      'spec/scenarios/S-BTN-9.md': good('S-BTN-9').replace('It holds.', 'It holds.\n\nA second paragraph.'),
      'spec/scenarios/S-BTN-10.md': good('S-BTN-10').replace('section: "§3"', 'section: "3"'),
    });
    expect(readScenarioFiles(root).problems.sort()).toEqual([
      'spec/scenarios/S-BTN-07.md: a scenario file is named S-BTN-<n>.md',
      'spec/scenarios/S-BTN-10.md: section is a spec section, "§<n>"',
      'spec/scenarios/S-BTN-9.md: the body is one paragraph, what the scenario establishes, then optionally `**Rules:** <ids>`',
    ]);
  });

  it('reads the files into the spec the ledger and spec:impact read', () => {
    const root = tree({ 'spec/scenarios/S-BTN-7.md': good('S-BTN-7'), 'spec/BATON_SPEC/15-verification.md': `---\ntitle: "15"\ndescription: "D."\n---\n${AFTER}` });
    expect([...scenarioIds(specWithScenarios(root, AFTER))]).toEqual(['S-BTN-7']);
    const { text, where } = readSpecAt(root, 'spec/BATON_SPEC');
    const line = text.split('\n').findIndex((l) => l.startsWith('| S-BTN-7 ')) + 1;
    expect(where(line)).toBe('spec/scenarios/S-BTN-7.md');
  });
});
