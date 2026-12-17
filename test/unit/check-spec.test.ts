// check-spec (R3-1252): the spec (spec/BATON_SPEC/'s parts joined, B-179) defines every requirement the code cites, cites only
// tickets that exist here, and carries none of the scrubbed terms; every test/integration/ file
// named for a scenario names one §15 defines and not one the history retired (B-71).
import { describe, expect, it } from 'vitest';
import { check, definedIds, lineage, retiredIds, retiredScenarioIds, RULES_LINE_SINCE, scenarioIds, unnamedEntries } from '../../scripts/check-spec.mjs';
import { impact, patchNotes, render, units } from '../../scripts/spec-tools.mjs';

const SPEC = [
  '- **R-BTN-1 (the lock).** One holder.',
  '- **The runner declares its own lease timeout** (R-BTN-9): a property.',
  '| 4-A-8 = 4-B-13 a review finding id, not a ticket |',
  'Owned by R3-1205.',
].join('\n');

const canonical = (text: string) => ({ path: 'spec/BATON_SPEC_HISTORY.md', text });

describe('check-spec', () => {
  it('reads both ways a rule is defined', () => {
    expect([...definedIds(SPEC)].sort()).toEqual(['R-BTN-1', 'R-BTN-9']);
  });

  it('passes code that cites only defined rules and a spec that cites existing tickets', () => {
    expect(check(SPEC, [['src/a.ts', '// R-BTN-1, R-BTN-9, R-BTN-27 (the course spec)']], new Set(['R3-1205']))).toEqual([]);
  });

  it('names an undefined rule, a missing ticket and a scrubbed term', () => {
    const problems = check(SPEC + '\nOn garda.', [['src/a.ts', '// R-BTN-2']], new Set());
    expect(problems).toEqual([
      'src/a.ts cites R-BTN-2, which the spec does not define',
      'the spec cites R3-1205, which is not a ticket here',
      'the spec contains the scrubbed term "garda"',
    ]);
  });

  it('reads a merged heading as defining both ids', () => {
    expect([...definedIds('- **R-BTN-117 / R-BTN-159 (keys).** Text.')].sort()).toEqual(['R-BTN-117', 'R-BTN-159']);
  });

  it('rejects retired citations unless their exact path and id are allowed, and rejects stale exceptions', () => {
    const retired = ['R-BTN', '99999'].join('-');
    const history = `## Retired requirements\n\n| Id | Title |\n|---|---|\n| ${retired} | fixture |\n\n## Other\n| R-BTN-3 | not retired |\n`;
    const code = [['src/a.ts', `// ${retired}, R-BTN-3`]];
    const tickets = new Set(['R3-1205']);
    expect([...retiredIds(history)]).toEqual([retired]);
    expect(check(SPEC, code, tickets, [canonical(history)])).toEqual([
      'src/a.ts cites R-BTN-3, which the spec does not define',
      `retired rule citation: src/a.ts ${retired}`,
    ]);
    expect(check(SPEC, code, tickets, [canonical(history)], [], [], { [`src/a.ts ${retired}`]: 'B-277' }))
      .toEqual(['src/a.ts cites R-BTN-3, which the spec does not define']);
    expect(check(SPEC, [], tickets, [canonical(history)], [], [], { [`src/a.ts ${retired}`]: 'B-277' }))
      .toEqual([`retired rule citation: remove stale exception src/a.ts ${retired}`]);
  });

  it('reads the retired scenarios and the §15 rows', () => {
    const history = '## Retired scenarios and gates\n\n| Id | What it tested |\n|---|---|\n| S-BTN-35 | a claim during a hook call |\n| G-BTN-54 | hook sandboxing |\n';
    expect([...retiredScenarioIds(history)]).toEqual(['S-BTN-35']);
    const spec = '## 15. Verification\n\n### Scenarios\n\n| Scenario | Sets up | Expects |\n|---|---|---|\n| S-BTN-1 claim race | two claims | one holder |\n| S-BTN-45 edges of blocks, a queue over its bound | … | … |\n';
    expect([...scenarioIds(spec)].sort()).toEqual(['S-BTN-1', 'S-BTN-45']);
  });

  it('B-290: reads retirements on multiple history pages and allows historical migration citations only', () => {
    const [first, second, unknown] = [99997, 99998, 99999].map((n) => `R-BTN-${n}`);
    const pages = [
      canonical(`## Retired requirements\n| ${first} | fixture |\n`),
      { path: 'spec/history/retired.md', text: `## Retired requirements\n| ${second} | fixture |\n` },
    ];
    const code = [
      ['src/migrations/0001_old.sql', `-- ${first}, ${second}, ${unknown}`],
      ['src/migrations/9999_future.sql', `-- ${first}`],
      ['src/core/a.ts', `// ${second}`],
    ];
    expect(pages.flatMap(({ text }) => [...retiredIds(text)])).toEqual([first, second]);
    expect(check(SPEC, code, new Set(['R3-1205']), pages, [], [], {
      [`src/migrations/0001_old.sql ${first}`]: 'B-290',
    })).toEqual([
      `src/migrations/0001_old.sql cites ${unknown}, which the spec does not define`,
      `retired rule citation: src/core/a.ts ${second}`,
      `retired rule citation: src/migrations/0001_old.sql ${second}`,
      `retired rule citation: src/migrations/9999_future.sql ${first}`,
    ]);
  });

  it('flags a test file named for a retired scenario and one for an id §15 does not define', () => {
    const history = '## Retired scenarios and gates\n\n| Id | What it tested |\n|---|---|\n| S-BTN-35 | a claim during a hook call |\n| S-BTN-46 | couriers |\n';
    const spec = `${SPEC}\n\n## 15. Verification\n\n### Scenarios\n\n| Scenario | Sets up | Expects |\n|---|---|---|\n| S-BTN-1 claim race | two claims | one holder |\n`;
    const names = ['S-BTN-1.claim-race.test.ts', 'S-BTN-35.hook-claim.test.ts', 'S-BTN-999.no-row.test.ts', 'helpers.ts'];
    const problems = check(spec, [['src/a.ts', '// R-BTN-1']], new Set(['R3-1205']), [canonical(history)], names);
    expect([...problems]).toEqual([
      'test/integration/S-BTN-35.hook-claim.test.ts is named for the retired scenario S-BTN-35 (spec/BATON_SPEC_HISTORY.md)',
      `test/integration/S-BTN-999.no-row.test.ts is named for S-BTN-999, which §15's scenario table does not define`,
    ]);
  });

  it('allows the allowlisted retired files (B-67 empties the list)', () => {
    const history = '## Retired scenarios and gates\n\n| Id | What it tested |\n|---|---|\n| S-BTN-46 | couriers |\n';
    const problems = check(SPEC, [['src/a.ts', '// R-BTN-1']], new Set(['R3-1205']), [canonical(history)],
      ['S-BTN-46.decision-reaches-owner.test.ts', 'S-BTN-60.runner-couriers.test.ts']);
    expect([...problems]).toEqual([]);
  });

  it('finds lineage in the spec text — a date, the owner quoted — and allows a date that is a stated fact', () => {
    const found = lineage([
      '- Chose one thing over another (2026-11-01; R-BTN-1).',
      '- A rule the owner settled (the owner, "Remove it").',
      '',
      '**Updated:** 2026-11-19',
      '',
      'an entry dated after',
      '2026-11-03 that names no rule id fails',
      '',
      '- **R-BTN-1 (a rule).** It holds.',
    ].join('\n'));
    expect(found.map((l: { line: number }) => l.line)).toEqual([1, 2]);
  });

  it('fails a rule that opens with an italic patch note, unless allowlisted, and a stale allowlist entry', () => {
    const spec = `${SPEC}\n- **R-BTN-5 (gates).** *Except under the policy, it does not.* Body.\n- **R-BTN-6 (plain).** Body.`;
    expect(patchNotes(spec, 'R-BTN')).toEqual(['R-BTN-5']);
    expect([...check(spec, [], new Set(['R3-1205']))]).toEqual([
      'R-BTN-5 opens with an italic patch note: rewrite the rule so its body says it',
    ]);
    expect([...check(spec, [], new Set(['R3-1205']), [], [], ['R-BTN-5'])]).toEqual([]);
    expect([...check(SPEC, [], new Set(['R3-1205']), [], [], ['R-BTN-5'])]).toEqual([
      'R-BTN-5 no longer has a patch note: remove it from PATCH_NOTES_ALLOWED',
    ]);
  });

  it('still rejects an opening patch note after rule status tokens', () => {
    const spec = '- **R-BTN-5 / R-BTN-6 (gates).** `status: built` `status: partly` *Except under the policy.* Body.';
    const plain = '- **R-BTN-7 (plain).** `status: built` Body with an *emphasis*.';
    expect([...check(`${spec}\n${plain}`, [], new Set())]).toEqual([
      'R-BTN-5 opens with an italic patch note: rewrite the rule so its body says it',
    ]);
  });
});

/** A unit spec-tools.mjs returns (a plain .mjs script, so typed here). */
type Unit = { kind: string; label: string; ids?: string[]; why?: string[] };

describe('spec-tools impact', () => {
  const spec = [
    '## 2. Rules',
    '- **R-BTN-39 (where a ticket is).** Positions.',
    '  - a sub-bullet of R-BTN-39.',
    '- **R-BTN-70 (readiness).** Computed at the station R-BTN-39 names.',
    '- **R-BTN-83 (a leg ends in a position).** The course history is Baton\'s.',
    '- **R-BTN-90 (timers).** Unrelated.',
    '### Scenarios',
    '| S-BTN-18 Baton owns the position | a push | R-BTN-39 holds |',
    '## Decisions',
    '- Chose Baton as the authority on course history (R-BTN-39).',
    '- **Chose a wrapped entry** whose citation is on its',
    '  second line (R-BTN-39).',
  ].join('\n');

  it('cuts the spec into rules, rows and decisions', () => {
    expect(units(spec, 'R-BTN').map((u: Unit) => `${u.kind}:${u.label.split(' ')[0]}`)).toEqual([
      'rule:R-BTN-39', 'rule:R-BTN-70', 'rule:R-BTN-83', 'rule:R-BTN-90', 'scenario:S-BTN-18', 'decision:Chose',
      'decision:**Chose',
    ]);
  });

  it('lists every unit and file that cites the id or uses a term, and not the rest', () => {
    const r = impact(spec, ['R-BTN-39'], ['course history'], [['tickets/B-1.mdx', 'see R-BTN-39'], ['tickets/B-2.mdx', 'no']], 'R-BTN');
    expect(r.changed.map((u: Unit) => u.ids)).toEqual([['R-BTN-39']]);
    expect(r.spec.map((u: Unit) => [u.label.split(' ')[0], u.why])).toEqual([
      ['R-BTN-70', ['cites R-BTN-39']],
      ['R-BTN-83', ['uses "course history"']],
      ['S-BTN-18', ['cites R-BTN-39']],
      ['Chose', ['cites R-BTN-39', 'uses "course history"']],
      ['**Chose', ['cites R-BTN-39']],
    ]);
    expect(r.files).toEqual([{ path: 'tickets/B-1.mdx', why: ['cites R-BTN-39'] }]);
    expect(render(r)).toContain('- [ ] rule R-BTN-70 (readiness) — l. 4 — cites R-BTN-39');
  });
});


describe('check-spec: a history entry names the rules it changed (R-BTN-74; round 2, finding 1)', () => {
  const HISTORY = [
    '## Changelog',
    '',
    '- **2026-11-02 — the restructure, part 1 (B-166).** Before the cutover: not required.',
    '',
    '- **2026-11-03 — the owner’s answer.** The cutover’s own day: not required.',
    '',
    '- **2026-11-04 — R-BTN-74, R-BTN-31: titled.** Names them in its title.',
    '',
    '- **2026-11-04 — the restructure, part 5, its',
    '  title wrapped.**',
    '  Rules changed: R-BTN-50, R-BTN-33.',
    '  The body.',
    '',
    '- **2026-11-05 — scenarios only.**',
    '  Rules changed: none.',
    '',
    '- **2026-11-05 — the owner’s rulings on the review’s tickets.** It cites R-BTN-7 in its body only.',
    '  Rules changed: R-BTN-7.',
    '',
    '- **2026-11-05 — a line further down.** The owner said so,',
    '  and more.',
    '  Rules changed: R-BTN-9.',
    '',
    '- **2026-11-01 to 2026-11-06 — review round two.** No ids anywhere.',
    '',
    '- **2026-11-06 — an empty line.**',
    '  Rules changed:',
    '',
    '## Retired requirements',
    '',
  ].join('\n');

  it('fails an entry dated after the cutover with no id in its title and no Rules changed line directly under it', () => {
    expect(RULES_LINE_SINCE).toBe('2026-11-03');
    expect(unnamedEntries(HISTORY)).toEqual([
      { date: '2026-11-05', title: 'a line further down' },
      { date: '2026-11-06', title: 'review round two' },
      { date: '2026-11-06', title: 'an empty line' },
    ]);
    expect(check(SPEC, [], new Set(['R3-1205']), [canonical(HISTORY)])).toEqual([
      'spec/BATON_SPEC_HISTORY.md: the 2026-11-05 entry "a line further down" names no rule id in its title and has no `Rules changed: <ids>` line under it (R-BTN-74)',
      'spec/BATON_SPEC_HISTORY.md: the 2026-11-06 entry "review round two" names no rule id in its title and has no `Rules changed: <ids>` line under it (R-BTN-74)',
      'spec/BATON_SPEC_HISTORY.md: the 2026-11-06 entry "an empty line" names no rule id in its title and has no `Rules changed: <ids>` line under it (R-BTN-74)',
    ]);
  });

  it('S-BTN-451: the checker validates each fragment and names the offending page', () => {
    const path = 'spec/history/amendment.md';
    const text = '# 2026-11-04: A change\n\nIt cites R-BTN-74 only in the body.\n';
    const pages = [canonical(''), { path, text }];
    expect(check(SPEC, [], new Set(['R3-1205']), pages)).toEqual([
      `${path}: the 2026-11-04 entry "A change" names no rule id in its title and has no \`Rules changed: <ids>\` line under it (R-BTN-74)`,
    ]);
    pages[1].text = text.replace('It cites', 'Rules changed: R-BTN-74.\n\nIt cites');
    expect(check(SPEC, [], new Set(['R3-1205']), pages)).toEqual([]);
  });
});
