// S-BTN-241 / B-704: disposable boards, exercised on both hosts.
import { beforeEach, expect, it } from 'vitest';
import { cutover, Git, keyCall, observe, rows, setAdminKeys, setClock, syncCall, syncToken } from '../helpers';
import { grantedRunner } from '../lib/fleet';
import { makeKey, type TestKey } from '../lib/sshKeys';

const now = Date.parse('2026-12-24T12:00:00Z');
const preflight = '/v1/tickets/dependency-check';
const sha = (n: number) => n.toString(16).padStart(40, '0');
const batonRepos = ['immediately-run/baton'];
const startWait = (id: string) => ({ depends_on: [id], depends_at: [{ ticket: id, done: true, leg: 'implement' }] });
const wholeWait = (id: string) => ({ depends_at: [{ ticket: id, done: true }] });
let admin: TestKey;
let owner: TestKey;
let token: string;
let a: Git;
let b: Git;

async function state() {
  return {
    heads: await rows('SELECT repository_id, sha FROM board_head WHERE repository_id IN (\'docs\', \'baton\') ORDER BY repository_id'),
    tickets: await rows('SELECT * FROM tickets ORDER BY id'),
    closed: await rows('SELECT * FROM closed_tickets ORDER BY ticket_id'),
    stations: await rows('SELECT * FROM ticket_stations ORDER BY ticket_id'),
    blocks: await rows('SELECT * FROM ticket_blocks ORDER BY ticket_id, leg, kind, ref'),
  };
}

beforeEach(async () => {
  await setClock(now);
  admin = await makeKey('ssh-ed25519', 'preflight-admin');
  owner = await makeKey('ssh-ed25519', 'both-arenas');
  await setAdminKeys(admin);
  for (const id of ['docs', 'baton']) {
    expect(await keyCall(admin, '/v1/admin/repositories', { id, owner_keys_add: [owner.publicKey] })).toMatchObject({ status: 200 });
  }
  token = await syncToken({ repository: 'immediately-run/baton', job_workflow_ref: 'immediately-run/baton/.github/workflows/baton-sync.yml@refs/heads/main' });
  a = new Git().add('OLD-A');
  b = new Git(token).add('OLD-B', { repos: batonRepos });
  expect(await a.post()).toMatchObject({ status: 200 });
  expect(await b.post()).toMatchObject({ status: 200 });
});

const proposed = (repository: string, base: string | null, tickets: unknown[]) => ({ repository, base, sha: sha(99), tickets });
const batch = () => ({ arenas: [
  proposed('docs', a.head, [{ id: 'A-1' }, { id: 'A-2', waits_for: ['baton:B-1'] }]),
  proposed('baton', b.head, [{ id: 'B-1', depends_on: ['docs:A-1'] }]),
] });

it.each([false, true])('reproduces the acyclic publication deadlock and retries in both orders (reverse=%s)', async (reverse) => {
  const before = await state();
  const proposal = batch();
  const check = await keyCall(owner, preflight, proposal);
  expect(check).toMatchObject({ status: 200, json: {
    status: 'split-required', cycle: null, filing_order: [['docs:A-1'], ['baton:B-1'], ['docs:A-2']],
    references: [
      { ticket: 'docs:A-2', target: 'baton:B-1', field: 'waits_for', issue: 'unpublished', proposed: true },
      { ticket: 'baton:B-1', target: 'docs:A-1', field: 'depends_on', issue: 'unpublished', proposed: true },
    ],
  } });
  expect(await state()).toEqual(before);
  a.add('A-1').add('A-2', wholeWait('baton:B-1'));
  b.add('B-1', { repos: batonRepos, ...startWait('docs:A-1') });
  const attempt = async (git: Git, id: string, credential?: string) => {
    const read = await syncCall('/v1/sync/dependencies', { ids: [id] }, credential);
    expect(read.status).toBe(400);
    expect(await git.post()).toMatchObject({ status: 400, message: expect.stringContaining(id) });
  };
  const attempts = [() => attempt(a, 'baton:B-1'), () => attempt(b, 'docs:A-1', token)];
  if (reverse) attempts.reverse();
  for (let retry = 0; retry < 2; retry++) for (const post of attempts) await post();
  expect(await state()).toEqual(before);
});

it('reports a real cycle through an accepted board and refuses the write without changing rows', async () => {
  b.add('B-1', { repos: batonRepos, ...startWait('docs:OLD-A') });
  expect(await b.post()).toMatchObject({ status: 200 });
  const before = await state();
  const plan = { arenas: [proposed('docs', a.head, [{ id: 'OLD-A', depends_on: ['baton:B-1'] }])] };
  expect(await keyCall(owner, preflight, plan)).toMatchObject({ status: 200, json: {
    status: 'blocked', cycle: ['baton:B-1', 'docs:OLD-A', 'baton:B-1'], filing_order: null,
  } });
  a.add('OLD-A', startWait('baton:B-1'));
  expect(await a.post()).toMatchObject({ status: 400, message: expect.stringContaining('dependency cycle across repositories') });
  expect(await state()).toEqual(before);
});

it('reports missing and withdrawn references, and does not probe presence after visibility changes', async () => {
  b.add('WITHDRAWN', { repos: batonRepos }).add('DONE', { repos: batonRepos });
  expect(await b.post()).toMatchObject({ status: 200 });
  expect(await b.close('WITHDRAWN', 'withdrawn').close('DONE', 'done').post()).toMatchObject({ status: 200 });
  const plan = { arenas: [proposed('docs', a.head, [{ id: 'A-2', depends_on: ['baton:DONE'], waits_for: ['baton:WITHDRAWN', 'baton:MISSING'] }])] };
  expect(await keyCall(owner, preflight, plan)).toMatchObject({ status: 200, json: {
    status: 'blocked', references: [
      { target: 'baton:WITHDRAWN', issue: 'withdrawn' }, { target: 'baton:MISSING', issue: 'unpublished' },
    ],
  } });
  const ok = { arenas: [proposed('docs', a.head, [{ id: 'A-2', waits_for: ['baton:OLD-B'] }])] };
  expect(await keyCall(owner, preflight, ok)).toMatchObject({ status: 200, json: { status: 'clear' } });
  const docsOwner = await makeKey('ssh-ed25519', 'docs-only');
  expect(await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [docsOwner.publicKey] })).toMatchObject({ status: 200 });
  expect(await keyCall(docsOwner, preflight, batch())).toMatchObject({ status: 403 });
  expect(await keyCall(docsOwner, preflight, plan)).toMatchObject({ status: 200, json: {
    status: 'blocked', cycle: null, references: [
      { target: 'baton:DONE', issue: 'not-visible' },
      { target: 'baton:WITHDRAWN', issue: 'not-visible' },
      { target: 'baton:MISSING', issue: 'not-visible' },
    ],
  } });
  const before = await state();
  a.add('A-2', wholeWait('baton:OLD-B'));
  expect(await a.post()).toMatchObject({ status: 400, message: expect.stringContaining('less visible') });
  expect(await state()).toEqual(before);
});

it('replays complete split fixture snapshots, interrupted after the first head, without releasing a real wait', async () => {
  const old = batch();
  // Model the recovery sequence with separately publishable fixture heads, never a partial post
  // at the merged head. A-2 remains on the refused fixture until B-1 is published.
  expect(await a.add('A-1').post()).toMatchObject({ status: 200 });
  expect(a.head).toBe(sha(2));
  expect(await keyCall(owner, preflight, old)).toMatchObject({ status: 200, json: { status: 'stale-head', stale: ['docs'] } });
  const before = await state();
  const stale = await syncCall('/v1/sync/board', a.body(sha(99), sha(1)));
  expect(stale.status).toBe(409);
  expect(await state()).toEqual(before);
  const interrupted = await observe(token);
  expect(interrupted.status).toBe(200);
  expect((await syncCall('/v1/sync/observation', { release: interrupted.json.observation }, token)).status).toBe(200);
  const late = await syncCall('/v1/sync/board', b.body(sha(99), b.head, { observation: interrupted.json.observation }), token);
  expect(late.status).toBe(409);
  expect(await state()).toEqual(before);
  expect(await b.add('B-1', { repos: batonRepos, ...startWait('docs:A-1') }).post()).toMatchObject({ status: 200 });
  expect(await a.add('A-2', wholeWait('baton:B-1')).post()).toMatchObject({ status: 200 });
  expect((await state()).heads).toEqual([{ repository_id: 'baton', sha: sha(2) }, { repository_id: 'docs', sha: sha(3) }]);
  await cutover(now);
  const runner = await grantedRunner(owner, 'docs', 'split-fixture', []);
  expect(await keyCall(owner, '/v1/owner/baton/grants', { public_key: runner.key.publicKey, hostname: runner.hostname })).toMatchObject({ status: 200 });
  const claim = (id: string) => runner.call('/v1/runner/claim', { request_id: `split-${id}`, ticket_id: `docs:${id}` });
  expect(await claim('A-2')).toMatchObject({ json: { code: 'blocked' } });
  expect(await claim('OLD-A')).toMatchObject({ status: 200 });
  const next = await runner.call('/v1/runner/recommendations');
  expect(next.json.recommendations.map((r: { ticket_id: string }) => r.ticket_id)).not.toContain('docs:A-2');
});
