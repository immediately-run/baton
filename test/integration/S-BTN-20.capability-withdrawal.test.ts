import { expect, it } from 'vitest';
import { advance, beat, claimItem, cutover, endClaim, Git, register, rows, runnerCall, setClock } from '../helpers';

it('S-BTN-20: a withdrawal routes work to another runner, blocks the fleet when none can serve, and clears on recovery', async () => {
  const now = 1_800_000_000_000;
  await setClock(now);
  const capability = 'authentication';
  expect((await new Git().add('WORK', { requires: [capability] }).post()).status).toBe(200);
  await cutover(now);
  const a = await register('vm-a');
  const b = await register('vm-b');
  const held = await claimItem('vm-a', a.secret, { ticket_id: 'docs:WORK' });
  expect(held.status).toBe(200);
  expect((await advance('vm-a', a.secret, held.json.claim_id, { leg: 'implement' })).status).toBe(200);
  const withdrawal = { capability, reason: 'Account exhausted', probe_at: now + 60_000 };
  expect((await beat('vm-a', a.secret, { withdrawn: [{ ...withdrawal, reason: 'x'.repeat(201) }] })).status).toBe(400);
  expect((await beat('vm-a', a.secret, { withdrawn: [withdrawal] })).status).toBe(200);
  expect(await rows('SELECT withdrawn_json FROM runners WHERE id = ?', a.id)).toEqual([{ withdrawn_json: JSON.stringify([withdrawal]) }]);
  expect(await endClaim('vm-a', a.secret, held.json.claim_id, {
    end_reason: 'released:blocked', reached: 'filed', next: 'implement', prerequisite: { kind: 'capability', ref: capability },
  })).toMatchObject({ status: 200 });
  expect(await rows('SELECT failed_attempt, end_reason FROM claims WHERE id = ?', held.json.claim_id))
    .toEqual([{ failed_attempt: 0, end_reason: 'released:blocked' }]);
  const offers = async (cred: 'vm-a' | 'vm-b', secret: string) => {
    const response = await runnerCall('/v1/runner/recommendations', { cred, secret });
    expect(response.status).toBe(200);
    return (await response.json() as { recommendations: { ticket_id: string }[] }).recommendations.map((entry) => entry.ticket_id);
  };
  expect(await offers('vm-b', b.secret)).toContain('docs:WORK');
  expect(await offers('vm-a', a.secret)).not.toContain('docs:WORK');
  expect((await beat('vm-b', b.secret, { withdrawn: [withdrawal] })).status).toBe(200);
  expect(await rows("SELECT ref FROM ticket_blocks WHERE ticket_id = 'docs:WORK' AND kind = 'capability'"))
    .toEqual([{ ref: capability }]);
  await setClock(withdrawal.probe_at);
  expect(await offers('vm-a', a.secret)).not.toContain('docs:WORK');
  expect((await beat('vm-a', a.secret)).status).toBe(200);
  expect(await offers('vm-a', a.secret)).toContain('docs:WORK');
});
