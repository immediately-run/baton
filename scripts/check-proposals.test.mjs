import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkProposals, proposalScenarioTests, readProposals } from './check-proposals.mjs';

describe('proposal inventory (B-298)', () => {
  it('lists live builders and unscheduled pages, ignoring historical prose', () => {
    const pages = new Map([
      ['courses.md', '**Status:** [B-12](../../tickets/B-12.mdx)\n\nB-10 introduced this.'],
      ['other.md', '**Status:** tickets: none yet'],
    ]);
    expect(checkProposals(pages, new Set(['B-12']), new Set(), new Set())).toEqual({
      problems: [],
      listing: ['spec/proposals/courses.md: tickets: B-12', 'spec/proposals/other.md: tickets: none yet'],
    });
  });

  it('checks nested bundle pages and ignores private directories and non-pages', () => {
    const root = mkdtempSync(join(tmpdir(), 'baton-proposals-'));
    try {
      for (const name of ['sub/deep/next.mdx', 'sub/_private/draft.md', 'sub/example.txt']) {
        const path = join(root, 'spec/proposals', name);
        mkdirSync(join(path, '..'), { recursive: true });
        writeFileSync(path, '**Status:** B-999999\n');
      }
      expect(checkProposals(readProposals(root), new Set(), new Set(), new Set())).toEqual({
        problems: ['spec/proposals/sub/deep/next.mdx: builder B-999999 is not a live ticket in tickets/'],
        listing: ['spec/proposals/sub/deep/next.mdx: tickets: B-999999'],
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects missing status, dead builders on status and group lines, and rule definitions', () => {
    const pages = new Map([
      ['other.md', '- **R-BTN-90 (a rule).** Text.'],
      ['scenarios.md', '**Status:** B-7\nThe design: [courses](courses.md). Tickets: R3-26.\n| S-BTN-91 | a ticket B-1 | result |'],
    ]);
    expect(checkProposals(pages, new Set(), new Set(), new Set()).problems).toEqual([
      'spec/proposals/other.md: expected one **Status:** line',
      'spec/proposals/other.md: R-BTN-90 must be defined in its section, not in a proposal',
      'spec/proposals/scenarios.md: builder B-7 is not a live ticket in tickets/',
      'spec/proposals/scenarios.md: builder R3-26 is not a live ticket in tickets/',
    ]);
  });

  it('rejects scenarios with a named test file, literal test title, or scenario file', () => {
    const tested = proposalScenarioTests(process.cwd(), [
      ['test/unit/example.test.ts', "import { it } from 'vitest'; it('S-BTN-99901: checked', () => {});"],
      ['test/unit/helper.ts', "import { it } from 'vitest'; it('S-BTN-99902: not a test file', () => {});"],
    ]);
    const pages = new Map([['scenarios.md', [
      '**Status:** tickets: none yet',
      '| S-BTN-13 named file | setup | result |',
      '| S-BTN-99901 literal title | setup | result |',
      '| S-BTN-99902 helper title | setup | result |',
      '| S-BTN-99903 in the spec | setup | result |',
    ].join('\n')]]);
    expect(checkProposals(pages, new Set(), new Set(['S-BTN-99903']), tested).problems).toEqual([
      'spec/proposals/scenarios.md: S-BTN-13 has a test; move it to its own file, spec/scenarios/S-BTN-13.md',
      'spec/proposals/scenarios.md: S-BTN-99901 has a test; move it to its own file, spec/scenarios/S-BTN-99901.md',
      'spec/proposals/scenarios.md: S-BTN-99903 already has its file, spec/scenarios/S-BTN-99903.md; keep only one definition',
    ]);
  });

  it('allows references to existing scenarios without treating them as rows', () => {
    const pages = new Map([['scenarios.md', [
      '**Status:** tickets: none yet',
      'Follow up on S-BTN-13.',
      '| Deadlines (extends S-BTN-13) | setup | result |',
      '| G-BTN-999 | another invariant | S-BTN-13 |',
    ].join('\n')]]);
    const existing = new Set(['S-BTN-13']);
    expect(checkProposals(pages, new Set(), existing, existing).problems).toEqual([]);
  });
});
