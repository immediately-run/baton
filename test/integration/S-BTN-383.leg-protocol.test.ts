import { it, expect } from 'vitest';
import { advance, claimItem, course, cutover, endClaim, Git, placed, register, runnerCall } from '../helpers';
import { protocolCapability, PROTOCOL } from '../../src/shared/protocol.mjs';

it('S-BTN-383: rule 4 matches protocol needs at offer and advance', async () => {
  const capability = protocolCapability(PROTOCOL['std:review-question@1']);
  const original = course();
  const file = original.course;
  const git = new Git().add('OPEN', {}, placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']])).add('OLD').add('NEW');
  git.registry = [{ ...original, course: { ...file, legs: { ...file.legs,
    review: { ...file.legs.review, requires: { capabilities: [capability] } },
  } } }];
  expect((await git.postWithHistory(['OPEN'])).status).toBe(200);
  await cutover();
  const old = await register('vm-a');
  const upgraded = await register('vm-b', { capabilities: ['agent-venue', capability] });
  const recs = async (cred: 'vm-a' | 'vm-b', secret: string) => {
    const response = await runnerCall('/v1/runner/recommendations', { cred, secret });
    expect(response.status).toBe(200);
    return (await response.json() as { recommendations: { ticket_id: string }[] }).recommendations.map((r) => r.ticket_id);
  };
  expect(await recs('vm-a', old.secret)).not.toContain('docs:OPEN');
  expect(await recs('vm-b', upgraded.secret)).toContain('docs:OPEN');
  expect((await claimItem('vm-a', old.secret, { ticket_id: 'docs:OPEN' })).json).toMatchObject({ rule_code: 'missing-capability' });
  const started = await claimItem('vm-b', upgraded.secret, { ticket_id: 'docs:OPEN' });
  expect(started.status).toBe(200);
  await endClaim('vm-b', upgraded.secret, started.json.claim_id, { end_reason: 'released:requested' });
  for (const [cred, runner, ticket] of [['vm-a', old, 'OLD'], ['vm-b', upgraded, 'NEW']] as const) {
    const start = await claimItem(cred, runner.secret, { ticket_id: `docs:${ticket}` });
    expect(start.status, JSON.stringify(start.json)).toBe(200);
    const id = start.json.claim_id;
    expect((await advance(cred, runner.secret, id, { leg: 'implement' })).status).toBe(200);
    const review = await advance(cred, runner.secret, id, { leg: 'review', reached: 'pr-open' });
    if (cred === 'vm-a') expect(review.json).toMatchObject({ rule_code: 'missing-capability' });
    else expect(review.status).toBe(200);
    await endClaim(cred, runner.secret, id, { end_reason: 'released:requested' });
  }
});
