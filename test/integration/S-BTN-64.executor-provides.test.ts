// S-BTN-64 executor-only legs, the executor's declaration (BATON_SPEC §15; §5.6 R-BTN-121,
// §8.3 R-BTN-107; B-429): a leg needing a capability its course leaves to the executor is offered
// only to a runner whose executor provides it. Runs on both hosts.
import { beforeEach, describe, expect, it } from 'vitest';
import roadmapPr from '../fixtures/courses/roadmap-pr/course.json';
import { course, cutover, Git, keyCall, placed, recommended, requestId, rows, setAdminKeys, setClock } from '../helpers';
import { grantedRunner, type FleetRunner } from '../lib/fleet';
import { makeKey, type TestKey } from '../lib/sshKeys';

const T0 = Date.parse('2026-11-30T12:00:00Z');
const TYPES = { inference: { description: 'A class of model', values: '^[a-z][a-z0-9-]{0,31}$', from: 'executor' } } as const;
const FILE = {
  ...roadmapPr,
  legs: { ...roadmapPr.legs, review: { ...roadmapPr.legs.review, requires: { capabilities: ['inference:review'] } } },
};
const GRANT = ['agent-venue', 'inference:*'];
const provides = (...names: string[]) => ({ executor: { provides: names } });
let git: Git;
let owner: TestKey;

beforeEach(async () => {
  await setClock(T0);
  const admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'docs-owner');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
  git = new Git();
  git.capabilityTypes = TYPES;
  git.registry = [course(3, 3, { course: FILE })];
  git.add('R-1', { rank: 1 }, placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']])).add('F-1', { rank: 2 });
  expect((await git.postWithHistory(['R-1'])).status).toBe(200);
  await cutover();
});

/** A runner of a key granted every inference need, as its heartbeat `over` states it. */
async function runner(name: string, over: Record<string, unknown>, grant = GRANT) {
  const key = await grantedRunner(owner, 'docs', name, ['agent-venue']);
  expect((await keyCall(owner, '/v1/owner/docs/grants', { public_key: key.key.publicKey, hostname: key.hostname, capabilities: grant })).status).toBe(200);
  expect((await key.beat(over)).status).toBe(200);
  return key;
}
const claim = (w: FleetRunner, ticket: string) => w.call('/v1/runner/claim', { request_id: requestId(), ticket_id: ticket });
const blocks = () => rows("SELECT ref, leg FROM ticket_blocks WHERE ticket_id = 'docs:R-1' AND kind = 'capability'");

describe('S-BTN-64 executor-only legs', () => {
  it('offers the leg only to a runner whose executor provides the need, whatever another declares', async () => {
    const declares = await runner('declares', { capabilities: ['agent-venue', 'inference:review'] });
    const other = await runner('other', provides('inference:codegen-implement'));
    expect(await recommended(declares.id)).toEqual(['docs:F-1']);
    expect(await recommended(other.id)).toEqual(['docs:F-1']);
    expect(await blocks()).toEqual([{ ref: 'inference:review', leg: 'review' }]);
    const review = await runner('review', provides('inference:review', 'inference:codegen-implement'));
    expect(await blocks()).toEqual([]);
    expect(await recommended(review.id)).toEqual(['docs:R-1', 'docs:F-1']);
    for (const w of [declares, other]) {
      expect(await claim(w, 'docs:R-1')).toMatchObject({ status: 409, json: { code: 'not-eligible', rule: 4 } });
    }
    // An advance into it is the same rule.
    const { json: c } = await claim(other, 'docs:F-1');
    const move = (body: Record<string, unknown>) => other.call(`/v1/runner/claims/${c.claim_id}/advance`, body);
    expect((await move({ leg: 'implement' })).status).toBe(200);
    expect(await move({ reached: 'pr-open', leg: 'review' })).toMatchObject({ status: 409, json: { code: 'not-eligible', rule: 4 } });
    expect((await claim(review, 'docs:R-1')).json).toMatchObject({ ticket_id: 'docs:R-1', legs: ['review'] });
  });

  it('S-BTN-64 stores what the latest heartbeat provides, and the grant still has to admit it', async () => {
    const w = await runner('review', provides('inference:review'));
    expect(await rows('SELECT capability FROM runner_capabilities WHERE runner_id = ? AND provided = 1', w.id)).toEqual([{ capability: 'inference:review' }]);
    expect(await recommended(w.id)).toEqual(['docs:R-1', 'docs:F-1']);
    // Withdrawing what the executor provides counts at once; declaring the name does not replace it.
    expect((await w.beat({ capabilities: ['agent-venue', 'inference:review'] })).status).toBe(200);
    expect(await recommended(w.id)).toEqual(['docs:F-1']);
    const ungranted = await runner('ungranted', provides('inference:review'), ['agent-venue']);
    expect(await recommended(ungranted.id)).toEqual(['docs:F-1']);
    for (const bad of [{ provides: ['runner:leg-trees'] }, { provides: ['not a name'] }, { provides: 'inference:review' }, []]) {
      expect((await w.beat({ executor: bad })).json).toMatchObject({ code: 'invalid-params' });
    }
  });

  it('a type the arena does not leave to the executor is still the runner\u2019s to declare', async () => {
    const { from: _from, ...declared } = TYPES.inference;
    git.capabilityTypes = { inference: declared };
    git.registry = [course(4, 3, { course: FILE })];
    expect((await git.post()).status).toBe(200);
    const w = await runner('declares', { capabilities: ['agent-venue', 'inference:review'] });
    expect(await recommended(w.id)).toEqual(['docs:R-1', 'docs:F-1']);
  });

  it('recounts whole-ticket requirements on a type change even without any leg requirements', async () => {
    const { from: _from, ...declared } = TYPES.inference;
    git.capabilityTypes = { inference: declared };
    git.registry = [course(4, 3, { course: roadmapPr })];
    git.add('R-1', { rank: 1, requires: ['inference:review'] }, placed('pr-open', [['implement', 'pr-open']], [['review', 'ready']]));
    expect((await git.post()).status).toBe(200);
    const w = await runner('declares', { capabilities: ['agent-venue', 'inference:review'] });
    expect(await recommended(w.id)).toEqual(['docs:R-1', 'docs:F-1']);
    expect(await blocks()).toEqual([]);

    git.capabilityTypes = TYPES;
    expect((await git.post()).status).toBe(200);
    expect(await recommended(w.id)).toEqual(['docs:F-1']);
    expect(await blocks()).toEqual([{ ref: 'inference:review', leg: '' }]);
  });
});
