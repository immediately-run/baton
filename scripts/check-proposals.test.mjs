import { describe, expect, it } from 'vitest';
import { checkProposals, proposalScenarioTests } from './check-proposals.mjs';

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

  it('rejects scenarios with a named test file, literal test title, or section row', () => {
    const tested = proposalScenarioTests(process.cwd(), [
      ['test/unit/example.test.ts', "import { it } from 'vitest'; it('S-BTN-99901: checked', () => {});"],
      ['test/unit/helper.ts', "import { it } from 'vitest'; it('S-BTN-99902: not a test file', () => {});"],
    ]);
    const pages = new Map([['scenarios.md', '**Status:** tickets: none yet\nS-BTN-13 S-BTN-99901 S-BTN-99902 S-BTN-99903']]);
    expect(checkProposals(pages, new Set(), new Set(['S-BTN-99903']), tested).problems).toEqual([
      'spec/proposals/scenarios.md: S-BTN-13 has a test; keep its row in §15',
      'spec/proposals/scenarios.md: S-BTN-99901 has a test; keep its row in §15',
      'spec/proposals/scenarios.md: S-BTN-99903 already appears in §15; keep only one row',
    ]);
  });
});
