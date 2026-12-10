// Compile-only regressions for the inferred and annotated JS module contracts.
// R-BTN-68: these assertions check implementation contracts at typecheck time.
import { parseArgs } from '../cli/baton.mjs';
import { isEligible } from '../src/shared/baton.mjs';
import { claudeRecords } from '../src/shared/sessionUsage.mjs';

export function checkContracts() {
  // @ts-expect-error argv must be a string array
  parseArgs([42]);
  // @ts-expect-error the review-capacity path needs the matrix
  isEligible({}, { id: 'T-1', repository: 'docs', course: 'roadmap-pr' }, { lastEndReason: 'released:awaiting-review-capacity' });
  // @ts-expect-error Claude usage records may lack a timestamp
  const at: string | null = claudeRecords('')[0].at;
  return at;
}
