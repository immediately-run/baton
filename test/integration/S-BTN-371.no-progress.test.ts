import { beforeEach, describe, expect, it } from 'vitest';
import { call } from '#host';
import { course, cutover, Git, keyCall, makeApiKey, ORIGIN, placed, rows, seedPosition, setAdminKeys, setClock, tick } from '../helpers';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';
import { grantedRunner } from '../lib/fleet';
import { makeKey, type TestKey } from '../lib/sshKeys';

const T0 = Date.parse('2026-12-01T00:00:00Z');
const ready = () => placed('filed', [], [['implement', 'ready']]);
const ask = () => rows<{ id: number; detail_json: string; restarts_json: string }>(
  "SELECT id, detail_json, restarts_json FROM conditions WHERE ticket_id = ? AND type = 'baton.no-progress' AND outcome = 'open'", 'docs:A');

describe('S-BTN-371 no progress', () => {
  let git: Git;
  let owner: TestKey;
  let w: Awaited<ReturnType<typeof grantedRunner>>;
  let seq: number;
  const claim = (named = true) => w.call('/v1/runner/claim', { request_id: `req-claim-${++seq}`, ...(named ? { ticket_id: 'docs:A' } : {}) });
  const answer = (answer: string, id?: string) => keyCall(owner, '/v1/owner/docs/tickets/A/resolve', id ? { decision: id, answer } : { restart: answer });
  const snapshot = async () => expect((await git.post()).status).toBe(200);
  const end = async (id: number) => {
    expect((await w.call(`/v1/runner/claims/${id}/end`, { end_reason: 'suspended:filed', next: 'implement' })).status).toBe(200);
    await snapshot();
  };
  const suspend = async () => {
    const c = await claim();
    expect(c.status, JSON.stringify(c.json)).toBe(200);
    await end(c.json.claim_id);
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

  it('S-BTN-309: an exhausted leg observed outside the factory prompts on return', async () => {
    const url = '/v1/repositories/docs/tickets/A/overrides';
    const { reservation_id } = (await keyCall(owner, url, { execution: 'external', confirm: true })).json;
    const pos = placed('fixed', [['implement', 'pr-open'], ['review', 'reviewed'], ['fix', 'fixed'],
      ['review', 'reviewed'], ['fix', 'fixed'], ['review', 'reviewed'], ['fix', 'fixed']], [['review', 'ready']]);
    await seedPosition('docs:A', pos);
    git.place('A', pos);
    await snapshot();
    expect(await ask()).toEqual([]);
    expect((await keyCall(owner, url, { execution: 'factory', reservation_id })).status).toBe(200);
    expect(await ask()).toHaveLength(1);
    expect((await claim()).json.rule_code).toBe('blocked');
  });

  it('S-BTN-394: lists and blocks an exhausted leg, then restarts its count', async () => {
    const path: [string, string][] = [['implement', 'pr-open'], ['review', 'reviewed'], ['fix', 'fixed'],
      ['review', 'reviewed'], ['fix', 'fixed'], ['review', 'reviewed'], ['fix', 'fixed']];
    await seedPosition('docs:A', placed('fixed', path, [['review', 'ready']]));
    git.place('A', placed('fixed', path, [['review', 'ready']]));
    await snapshot();
    const [opened] = await ask();
    const listed = await keyCall(owner, '/v1/repositories/docs/conditions?open=1&person=1');
    expect(listed.json.conditions).toContainEqual(expect.objectContaining({ condition_id: opened.id,
      type: 'baton.no-progress', disposition: 'suspend', default: null,
      restarts: { grant: expect.any(String), park: expect.any(String) } }));
    expect(await rows("SELECT ref FROM ticket_blocks WHERE ticket_id = 'docs:A' AND kind = 'condition'"))
      .toEqual([{ ref: String(opened.id) }]);
    const delegated = await makeApiKey('delegated');
    expect((await keyCall(owner, '/v1/owner/docs/grants', { public_key: delegated.line, hostname: 'delegated-host', capabilities: ['agent-venue'] })).status).toBe(200);
    const denied = await call(new Request(`${ORIGIN}/v1/owner/docs/tickets/A/resolve`, {
      method: 'POST', headers: { Authorization: `Bearer ${delegated.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ restart: 'grant' }),
    }));
    expect(denied.status).toBe(401);
    expect((await keyCall(owner, '/v1/owner/docs/tickets/A/resolve', { decision: 'baton:no-progress', answer: 'grant' })).json.code).toBe('invalid-params');
    expect((await claim(false)).status).not.toBe(200);
    expect((await claim()).json.rule_code).toBe('blocked');
    expect((await answer('retry')).json.code).toBe('invalid-params');
    expect((await answer('grant')).status).toBe(200);
    expect(await ask()).toEqual([]);
    const c = await claim(false);
    expect(c.status).toBe(200);
    const base = `/v1/runner/claims/${c.json.claim_id}`;
    expect((await w.call(`${base}/advance`, { leg: 'review' })).json.run).toBe(1);
    expect(await rows("SELECT path_len FROM ticket_stations WHERE ticket_id = 'docs:A'")).toEqual([{ path_len: path.length }]);
    expect(await rows("SELECT leg, cause FROM run_restarts WHERE ticket_id = 'docs:A'")).toEqual([{ leg: 'review', cause: 'grant' }]);
  });

  describe('while the sync queues another leg over the exhausted one', () => {
    const spent: [string, string][] = [['implement', 'pr-open'], ['review', 'reviewed'], ['fix', 'fixed'],
      ['review', 'reviewed'], ['fix', 'fixed'], ['review', 'reviewed'], ['fix', 'fixed']];
    const id = async () => (await ask()).map((q) => q.id);
    const blocks = () => rows("SELECT ref FROM ticket_blocks WHERE ticket_id = 'docs:A' AND kind = 'condition'");
    const queued = () => rows<{ next_leg: string }>("SELECT next_leg FROM ticket_stations WHERE ticket_id = 'docs:A'");
    /** What a sync posts when the default branch moved on and the tests are stale. */
    const stale = async (path = spent) => {
      git.place('A', placed('fixed', path, [['run-tests', 'ready'], ['review', 'waiting', 'exhausted']]));
      await snapshot();
      expect(await queued()).toEqual([{ next_leg: 'run-tests' }]);
    };
    let opened: number;

    beforeEach(async () => {
      git.registry = [course(3, 3, { course: { ...roadmapPr, legs: {
        ...roadmapPr.legs, 'run-tests': { from: ['pr-open', 'fixed'], to: ['pr-open', 'fixed'], max_runs: 30 },
      } } })];
      await seedPosition('docs:A', placed('fixed', spent, [['review', 'ready']]));
      git.place('A', placed('fixed', spent, [['review', 'ready']]));
      await snapshot();
      [opened] = await id();
      expect(await blocks()).toEqual([{ ref: String(opened) }]);
      await stale();
    });

    it('keeps the question and its id, offers the other leg, and blocks again afterwards', async () => {
      expect(await id()).toEqual([opened]);
      expect(await blocks()).toEqual([]);
      const listed = await keyCall(owner, '/v1/repositories/docs/conditions?open=1&person=1');
      expect(listed.json.conditions).toContainEqual(expect.objectContaining({ condition_id: opened }));
      const c = await claim(false);
      expect(c.status, JSON.stringify(c.json)).toBe(200);
      const base = `/v1/runner/claims/${c.json.claim_id}`;
      expect((await w.call(`${base}/advance`, { leg: 'run-tests' })).status).toBe(200);
      expect((await w.call(`${base}/end`, { end_reason: 'suspended:fixed', reached: 'fixed', next: 'review',
        finished_self_loop: true, ended_at_sha: 'e'.repeat(40) })).status).toBe(200);
      const tested: [string, string][] = [...spent, ['run-tests', 'fixed']];
      git.place('A', placed('fixed', tested, [['review', 'ready']]));
      await snapshot();
      expect(await queued()).toEqual([{ next_leg: 'review' }]);
      expect(await id()).toEqual([opened]);
      expect(await blocks()).toEqual([{ ref: String(opened) }]);
      expect((await claim()).json.rule_code).toBe('blocked');
    });

    it('restarts the count of the leg it names when answered meanwhile', async () => {
      expect((await answer('grant')).status).toBe(200);
      expect(await ask()).toEqual([]);
      expect(await rows("SELECT leg, cause FROM run_restarts WHERE ticket_id = 'docs:A'")).toEqual([{ leg: 'review', cause: 'grant' }]);
      const c = await claim(false);
      expect(c.status).toBe(200);
      const base = `/v1/runner/claims/${c.json.claim_id}`;
      expect((await w.call(`${base}/advance`, { leg: 'run-tests' })).status).toBe(200);
      expect((await w.call(`${base}/advance`, { leg: 'review', reached: 'fixed', evidence: 'e'.repeat(40) })).json.run).toBe(1);
      expect(await ask()).toEqual([]);
    });

    it('closes when the ticket changes station', async () => {
      const path: [string, string][] = [...spent, ['reopen', 'pr-open']];
      await seedPosition('docs:A', placed('pr-open', path, [['run-tests', 'ready']]));
      git.place('A', placed('pr-open', path, [['run-tests', 'ready']]));
      await snapshot();
      expect(await ask()).toEqual([]);
    });

    it('gives way to the other leg\'s own question', async () => {
      const idle = async () => {
        const c = await claim();
        expect(c.status, JSON.stringify(c.json)).toBe(200);
        expect((await w.call(`/v1/runner/claims/${c.json.claim_id}/end`, { end_reason: 'suspended:fixed', next: 'run-tests' })).status).toBe(200);
        await stale();
        return c.json.claim_id;
      };
      const first = await idle();
      expect(await id()).toEqual([opened]);
      const second = await idle();
      const [repeat, ...rest] = await ask();
      expect(rest).toEqual([]);
      expect(JSON.parse(repeat.detail_json)).toEqual({ station: 'fixed', leg: 'run-tests', claims: [first, second] });
      expect(await blocks()).toEqual([{ ref: String(repeat.id) }]);
    });
  });

  it('S-BTN-394: a condition on an exhausted leg also blocks a holder starting a different leg', async () => {
    const c = await claim();
    expect(c.status).toBe(200);
    const path: [string, string][] = [['implement', 'pr-open'], ['review', 'reviewed'], ['fix', 'fixed'],
      ['review', 'reviewed'], ['fix', 'fixed'], ['review', 'reviewed'], ['fix', 'fixed']];
    await seedPosition('docs:A', placed('fixed', path, [['review', 'ready']]));
    git.place('A', placed('fixed', path, [['review', 'ready']]));
    await snapshot();
    expect(await ask()).toHaveLength(1);
    const refused = await w.call(`/v1/runner/claims/${c.json.claim_id}/advance`, { leg: 'implement' });
    expect(refused.json).toMatchObject({ rule_code: 'blocked' });
    expect(await rows('SELECT seq FROM claim_legs WHERE claim_id = ?', c.json.claim_id)).toEqual([]);
  });

  it('asks after two unchanged suspensions and asks again after the one retry', async () => {
    const first = await suspend();
    expect(await ask()).toEqual([]);
    const second = await suspend();
    const [repeat] = await ask();
    expect(JSON.parse(repeat.detail_json)).toEqual({ station: 'filed', leg: 'implement', claims: [first, second] });
    expect(Object.keys(JSON.parse(repeat.restarts_json))).toEqual(['retry', 'park']);
    expect((await claim(false)).status).not.toBe(200);
    expect((await claim()).json.rule_code).toBe('blocked');
    expect((await answer('grant')).json.code).toBe('invalid-params');
    expect((await answer('retry')).status).toBe(200);
    expect(await ask()).toEqual([]);
    const third = await suspend();
    expect(JSON.parse((await ask())[0].detail_json).claims).toEqual([second, third]);
    expect((await answer('park')).status).toBe(200);
    expect(await ask()).toEqual([]);
    expect((await claim()).json.rule_code).toBe('held');
  });

  it('updates the question without offering the same exhausted leg at a new station', async () => {
    git.registry = [course(3, 3, { course: { ...roadmapPr, legs: {
      ...roadmapPr.legs, reopen: { from: ['fixed'], to: 'pr-open' },
    } } })];
    const path: [string, string][] = [['implement', 'pr-open'], ['review', 'reviewed'], ['fix', 'fixed'],
      ['review', 'reviewed'], ['fix', 'fixed'], ['review', 'reviewed'], ['fix', 'fixed']];
    await seedPosition('docs:A', placed('fixed', path, [['review', 'ready']]));
    git.place('A', placed('fixed', path, [['review', 'ready']]));
    await snapshot();
    const [before] = await ask();
    expect(JSON.parse(before.detail_json).station).toBe('fixed');
    await seedPosition('docs:A', placed('pr-open', [...path, ['reopen', 'pr-open']], [['review', 'ready']]));
    git.place('A', placed('pr-open', [...path, ['reopen', 'pr-open']], [['review', 'ready']]));
    await snapshot();
    expect(await ask()).toEqual([{ id: expect.any(Number), detail_json: '{"station":"pr-open","leg":"review"}', restarts_json: before.restarts_json }]);
    expect((await ask())[0].id).not.toBe(before.id);
    expect((await claim(false)).status).not.toBe(200);
  });

  it('keeps the suspension question when the owner lifts an independent hold', async () => {
    const first = await suspend();
    const c = await claim();
    expect(c.status).toBe(200);
    const override = '/v1/owner/docs/overrides/A';
    expect((await keyCall(owner, override, { hold: true })).status).toBe(200);
    await end(c.json.claim_id);
    expect(JSON.parse((await ask())[0].detail_json).claims).toEqual([first, c.json.claim_id]);
    expect((await keyCall(owner, override, { hold: false })).status).toBe(200);
    expect((await claim()).json.rule_code).toBe('blocked');
    expect((await answer('retry')).status).toBe(200);
    const third = await suspend();
    expect(JSON.parse((await ask())[0].detail_json).claims).toEqual([c.json.claim_id, third]);
  });

  it.each(['alarm', 'suspension', 'unrelated'])('compares a bar whose whole window passed before the next %s', async (kind) => {
    await suspend();
    expect((await keyCall(owner, '/v1/owner/docs/bars', {
      course: 'roadmap-pr', tag: 'family:other', legs: [kind === 'unrelated' ? 'review' : 'implement'],
      applies: 'claim', starts_at: T0 + 2_000, ends_at: T0 + 3_000, reason: 'test',
    })).status).toBe(200);
    await setClock(T0 + 4_000);
    if (kind !== 'suspension') await tick();
    await suspend();
    expect(await ask()).toHaveLength(kind === 'unrelated' ? 1 : 0);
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
