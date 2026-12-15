// S-BTN-305: every debugger entry has a registered dashboard home.
import { expect, it } from 'vitest';
import { SCREENS } from '../../src/core/screens';
import { LEDGER } from '../lib/needsYouLedger';

it('registers the debugger screen for both entry kinds', () => {
  for (const [home] of Object.values(LEDGER)) expect(SCREENS.some((s) => s.id === home.screen)).toBe(true);
});
