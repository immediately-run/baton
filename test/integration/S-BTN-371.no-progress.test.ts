import { beforeEach, describe, expect, it } from 'vitest';
import { cutover, Git, keyCall, placed, rows, setAdminKeys, setClock } from '../helpers';
import { grantedRunner } from '../lib/fleet';
import { makeKey, type TestKey } from '../lib/sshKeys';

const T0 = Date.parse('2026-12-01T00:00:00Z');
const decision = 'baton:no-progress';
const ready = () => placed('filed', [], [['implement', 'ready']]);
const ask = () => rows<{ question: string; options_json: string }>(
  'SELECT question, options_json FROM ticket_decisions WHERE ticket_id = ? AND decision_id = ?', 'docs:A', decision);

describe('S-BTN-371 no progress', () => {
  let git: Git;
  let owner: TestKey;
  let w: Awaited<ReturnType<typeof grantedRunner>>;
  let seq: number;
  const claim = (named = true) => w.call('/v1/runner/claim', { request_id: `req-claim-${++seq}`, ...(named ? { ticket_id: 'docs:A' } : {}) });
  const answer = (answer: string, id = decision) => keyCall(owner, '/v1/owner/docs/tickets/A/resolve', { decision: id, answer });
  const snapshot = async () => expect((await git.post()).status).toBe(200);
  const suspend = async () => {
    const c = await claim();
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    expect((await w.call(`/v1/runner/claims/${c.json.claim_id}/end`, { end_reason: 'suspended:filed', next: 'implement' })).status).toBe(200);
    await snapshot();
    return c.json.claim_id;
  };

  beforeEach(async () => {
    await setClock(T0);
    const admin = await makeKey('ssh-ed25519', 'admin');
    owner = await makeKey('ssh-ed25519', 'owner');
    await setAdminKeys(admin);
    expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
    git = new Git().add('A', {}, ready());
    await snapshot();
    await cutover(T0);
    w = await grantedRunner(owner, 'docs', 'w1', ['agent-venue']);
    seq = 0;
  });

  it('does not offer an exhausted leg and grants exactly one more completed run', async () => {
    const path: [string, string][] = [['implement', 'pr-open'], ['review', 'reviewed'], ['fix', 'fixed'],
      ['review', 'reviewed'], ['fix', 'fixed'], ['review', 'reviewed'], ['fix', 'fixed']];
    git.place('A', placed('fixed', path, [['review', 'ready']]));
    await snapshot();
    expect(await ask()).toEqual([{ question: 'fixed: review has no runs left.', options_json: JSON.stringify([{ id: 'grant', grants: { leg: 'review', runs: 1 } }, { id: 'park' }]) }]);
    expect((await claim(false)).status).not.toBe(200);
    expect((await claim()).json.rule_code).toBe('blocked');
    expect((await answer('retry')).json.code).toBe('invalid-params');
    expect((await answer('grant')).status).toBe(200);
    expect(await ask()).toEqual([]);
    const c = await claim(false);
    expect(c.status).toBe(200);
    const base = `/v1/runner/claims/${c.json.claim_id}`;
    expect((await w.call(`${base}/advance`, { leg: 'review' })).json.run).toBe(4);
    expect((await w.call(`${base}/end`, { end_reason: 'suspended:reviewed', next: 'fix' })).status).toBe(200);
    git.place('A', placed('fixed', [...path, ['review', 'reviewed'], ['fix', 'fixed']], [['review', 'ready']]));
    await snapshot();
    expect(await ask()).toHaveLength(1);
    expect((await claim(false)).status).not.toBe(200);
  });

  it('asks after two unchanged suspensions and asks again after the one retry', async () => {
    const first = await suspend();
    expect(await ask()).toEqual([]);
    const second = await suspend();
    expect(await ask()).toEqual([{ question: `filed: implement made no progress in suspensions of claims ${first} and ${second}.`, options_json: '[{"id":"retry"},{"id":"park"}]' }]);
    expect((await claim(false)).status).not.toBe(200);
    expect((await claim()).json.rule_code).toBe('blocked');
    expect((await answer('grant')).json.code).toBe('invalid-params');
    expect((await answer('retry')).status).toBe(200);
    expect(await ask()).toEqual([]);
    const third = await suspend();
    expect((await ask())[0].question).toContain(`claims ${second} and ${third}`);
    expect((await answer('park')).status).toBe(200);
    expect(await ask()).toEqual([]);
    expect((await claim()).json.rule_code).toBe('held');
  });

  it('a change closes the question without lifting an independent owner hold', async () => {
    await suspend();
    await suspend();
    expect(await ask()).toHaveLength(1);
    const override = '/v1/owner/docs/overrides/A';
    expect((await keyCall(owner, override, { hold: true })).status).toBe(200);
    git.place('A', placed('filed', [], [['implement', 'ready']], { bars: { implement: ['family:other'] } }));
    await snapshot();
    expect(await ask()).toEqual([]);
    expect((await claim()).json.rule_code).toBe('held');
    expect((await keyCall(owner, override, { hold: false })).status).toBe(200);
    await suspend();
    expect(await ask()).toEqual([]);
  });

  it.each(['wait', 'answer'])('a changed %s between suspensions breaks the streak', async (kind) => {
    await suspend();
    if (kind === 'wait') {
      git.place('A', placed('filed', [], [['implement', 'waiting', 'ci']]));
      await snapshot();
    } else {
      git.place('A', placed('filed', [], [['implement', 'ready']], { decisions: [{ id: 'question', asks: 'owner', options: [{ id: 'yes' }] }] }));
      await snapshot();
      expect((await answer('yes', 'question')).status).toBe(200);
    }
    git.place('A', ready());
    await snapshot();
    await suspend();
    expect(await ask()).toEqual([]);
  });

  it('does not count a suspension while the next leg waits on a check', async () => {
    await suspend();
    const c = await claim();
    expect(c.status).toBe(200);
    git.place('A', placed('filed', [], [['implement', 'waiting', 'ci']]));
    await snapshot();
    expect((await w.call(`/v1/runner/claims/${c.json.claim_id}/end`, { end_reason: 'suspended:filed', next: 'implement' })).status).toBe(200);
    expect(await ask()).toEqual([]);
    git.place('A', ready());
    await snapshot();
    await suspend();
    expect(await ask()).toEqual([]);
  });
});
