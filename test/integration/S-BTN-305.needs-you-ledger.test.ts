// S-BTN-305: both debugger entry kinds have a dashboard home, on both hosts.
import { it, expect } from 'vitest';
import { ACTIONS, listsSession } from '../../src/core/actions';
import { READS } from '../../src/core/reads';
import { SCREENS } from '../../src/core/screens';
import { sessionCall } from '../helpers';
import { cutoverFixture, ofRepository, read } from '../lib/cutoverFixture';
import { LEDGER } from '../lib/needsYouLedger';

it('S-BTN-305: the debugger entries in the export have the same home in the arena read', async () => {
  const f = await cutoverFixture();
  const { needs_you: needs } = await read(f, '/v1/admin/state');
  expect(Object.keys(needs).sort()).toEqual(Object.keys(LEDGER).sort());
  for (const [key, [home]] of Object.entries(LEDGER)) {
    expect(needs[key].length).toBeGreaterThan(0);
    const action = ACTIONS.find((a) => a.id === home.action)!;
    expect(listsSession(action)).toBe(true);
    expect(READS.some((r) => r.action === home.action)).toBe(true);
    expect(SCREENS.some((s) => s.id === home.screen)).toBe(true);
    for (const repository of f.repositories) {
      const mine = ofRepository(repository);
      const answer = await read(f, `/v1/repositories/${repository}/needs-you`);
      const want = needs[key].filter((r: { repository_id?: string; ticket_id?: string }) => r.repository_id === repository || mine(r.ticket_id));
      expect(answer[home.field]).toHaveLength(want.length);
      for (const row of want) expect(answer[home.field]).toContainEqual(expect.objectContaining(row));
    }
  }
  expect((await sessionCall(f.cookie, '/v1/ui/state', { headers: { 'Sec-Fetch-Site': 'same-origin' } })).status).toBe(404);
  expect(ACTIONS.some((a) => a.http.path === '/v1/ui/state')).toBe(false);
});
