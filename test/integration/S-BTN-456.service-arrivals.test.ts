import { beforeEach, expect, it } from 'vitest';
import { ARRIVAL_TYPE } from '../../src/core/outsideWork';
import { COOPERATIVE } from '../../src/core/policy';
import { CREATE_PR_COURSE } from '../../src/defaults/course-pr';
import { course, cutover, Git, keyCall, putRunnerGrant, register, rows, seedClaim, setAdminKeys, setClock, SSH_KEYS, withCore } from '../helpers';
import { makeKey, type TestKey } from '../lib/sshKeys';

const NOW = Date.parse('2026-12-01T10:00:00Z');
const PATH = '/v1/repositories/docs/attestations';
const REF = 'https://github.com/org/repo/pull/42';
const arrival = { type: ARRIVAL_TYPE, subject: { ticket: 'W', ref: REF }, nonce: 'one',
  value: { leg: 'merged-by-hand', reached: 'merged', ref: REF } };
const service = SSH_KEYS['vm-ed'];
const secondService = SSH_KEYS['vm-p256'];
let owner: TestKey;

const records = () => rows('SELECT id, subject_json, writer_class, writer_key FROM attestations WHERE type = ?', ARRIVAL_TYPE);
const history = () => rows("SELECT reached FROM ticket_history WHERE ticket_id = 'docs:W' AND kind = 'fact-arrival'");
const position = () => rows("SELECT station FROM ticket_stations WHERE ticket_id = 'docs:W'");
const hold = (hold: boolean) => keyCall(owner, '/v1/owner/docs/overrides/W', { hold });
const revoke = (key: TestKey, id: number) => keyCall(key, `${PATH}/${id}`, { confirm: true }, 'DELETE');
const release = async () => {
  expect(await hold(false)).toMatchObject({ status: 200 });
  await withCore((core) => core.store.transaction(() => core.outsideWork.pending('docs')));
};

beforeEach(async () => {
  await setClock(NOW);
  const admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'owner');
  await setAdminKeys(admin);
  expect(await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).toMatchObject({ status: 200 });
  expect(await keyCall(owner, '/v1/owner/docs/policy', { base_version: 1,
    policy: { ...COOPERATIVE, attestations: { ...COOPERATIVE.attestations,
      [ARRIVAL_TYPE]: ['runner', `service:${service.fingerprint}`], 'std:checks@1': [`service:${SSH_KEYS['vm-p256'].fingerprint}`] } },
  }, 'PUT')).toMatchObject({ status: 200 });
  const git = new Git();
  git.registry = [course(1, 1, { course: CREATE_PR_COURSE })];
  expect(await git.add('W').post()).toMatchObject({ status: 200 });
  await cutover();
});

it('records and applies a named service merge once, even when the nonce changes', async () => {
  const first = await keyCall(service, PATH, arrival);
  expect(first).toMatchObject({ status: 200, json: { id: expect.any(Number) } });
  expect(await keyCall(service, PATH, { ...arrival, subject: { ticket: 'docs:W' }, nonce: 'two' })).toEqual(first);
  expect(await records()).toEqual([{ id: first.json.id, subject_json: JSON.stringify({ ticket: 'docs:W', ref: REF }),
    writer_class: 'service', writer_key: service.fingerprint }]);
  expect(await position()).toEqual([{ station: 'merged' }]);
  expect(await history()).toEqual([{ reached: 'merged' }]);
  const listed = await keyCall(owner, `${PATH}?type=${ARRIVAL_TYPE}`, undefined, 'GET');
  expect(listed.json.attestations).toMatchObject([{ id: first.json.id, writer: { class: 'service', credential: service.fingerprint } }]);
  expect(listed.json.attestations).toHaveLength(1);
});

it('refuses another service, a runner and an owner without recording or moving', async () => {
  const runner = SSH_KEYS['vm-p256'];
  expect(await keyCall(runner, PATH, arrival)).toMatchObject({ status: 403, json: { code: 'forbidden' } });
  await putRunnerGrant({ credential_id: runner.fingerprint, repository_id: 'docs', capabilities: [], granted_by: 'fixture', granted_at: NOW });
  for (const key of [runner, owner]) {
    expect(await keyCall(key, PATH, arrival)).toMatchObject({ status: 403, json: { code: 'forbidden' } });
  }
  expect(await records()).toEqual([]);
  expect(await history()).toEqual([]);
  expect(await position()).toEqual([{ station: 'filed' }]);
});

it.each([false, true])('S-BTN-468: routes a verified merge or retains partial evidence (partial: %s)', async (partial) => {
  const body = { ...arrival, value: { kind: 'pr-merged', ref: REF, ...(partial ? { partial: true } : {}) } };
  const first = await keyCall(service, PATH, body);
  expect(first).toMatchObject({ status: 200 });
  expect(await keyCall(service, PATH, { ...body, nonce: 'retried' })).toEqual(first);
  expect(await records()).toHaveLength(1);
  expect(await position()).toEqual([{ station: partial ? 'filed' : 'merged' }]);
  if (partial) expect(await rows("SELECT ref FROM ticket_evidence WHERE ticket_id = 'docs:W'")).toEqual([{ ref: REF }]);
});

it('S-BTN-468: only the named reader can report and clear a registered repository rewrite', async () => {
  const path = '/v1/repositories/docs/merge-facts';
  const context = await keyCall(service, path, undefined, 'GET');
  expect(context).toMatchObject({ status: 200, json: { live: ['W'] } });
  const report = { path: context.json.home.path, cursor: 'a'.repeat(40), head: 'b'.repeat(40) };
  expect(await keyCall(secondService, path, report)).toMatchObject({ status: 403 });
  expect(await keyCall(service, path, { ...report, path: 'wrong/path' })).toMatchObject({ status: 400 });
  expect(await keyCall(service, path, report)).toMatchObject({ status: 200 });
  expect(await keyCall(service, path, report)).toMatchObject({ status: 200 });
  const notices = () => rows("SELECT outcome FROM conditions WHERE type = 'baton.merge-history-rewritten'");
  expect(await notices()).toEqual([{ outcome: 'open' }]);
  expect(await keyCall(service, path, { ...report, cursor: null, head: null })).toMatchObject({ status: 200 });
  expect(await notices()).toEqual([{ outcome: 'closed' }]);
});

it('S-BTN-468: exports non-GitHub claim PRs and distinguishes closed tickets from unmaterialized ones', async () => {
  const { id } = await register();
  const prs = ['https://gitea.example.org/acme/code/pulls/7', 'https://gitlab.example.org/acme/sub/code/-/merge_requests/8'];
  await seedClaim({ ticket_id: 'docs:W', runner_id: id, request_id: 'reported-prs', nonce: 'reported-prs',
    snapshot_sha: '', claimed_at: NOW, status: 'active', resume_json: JSON.stringify({ prs: [...prs, 'not-a-pr/pull/42'] }) });
  await withCore((core) => core.store.exec("INSERT INTO closed_tickets (ticket_id, closed_as, observation, closed_at) VALUES ('docs:Closed', 'done', 1, ?)", NOW));
  const context = await keyCall(service, '/v1/repositories/docs/merge-facts', undefined, 'GET');
  expect(context).toMatchObject({
    status: 200, json: { live: ['W'], closed: ['Closed'], claim_prs: { W: expect.arrayContaining(prs) } },
  });
  expect(context.json.claim_prs.W).toHaveLength(2);
});

it('refuses a malformed value, a mismatched subject and a ticket Baton does not hold', async () => {
  for (const body of [
    { ...arrival, value: { ...arrival.value, reached: 1 } },
    { ...arrival, value: { ...arrival.value, next: 'implement' } },
    { ...arrival, subject: { ticket: 'elsewhere:W', ref: REF } },
    { ...arrival, subject: { ticket: 'W', ref: `${REF}0` } },
  ]) expect(await keyCall(service, PATH, body)).toMatchObject({ status: 400, json: { code: 'invalid-params' } });
  expect(await keyCall(service, PATH, { ...arrival, subject: { ticket: 'missing' } })).toMatchObject({ status: 404 });
  expect(await records()).toEqual([]);
  expect(await position()).toEqual([{ station: 'filed' }]);
});

it.each([false, true])('rechecks a held fact on release (revoked: %s)', async (revoked) => {
  expect(await hold(true)).toMatchObject({ status: 200 });
  const posted = await keyCall(service, PATH, arrival);
  expect(posted).toMatchObject({ status: 200 });
  expect(await history()).toEqual([]);
  if (revoked) expect(await revoke(service, posted.json.id)).toMatchObject({ status: 200 });
  await release();
  expect(await position()).toEqual([{ station: revoked ? 'filed' : 'merged' }]);
  expect(await history()).toEqual(revoked ? [] : [{ reached: 'merged' }]);
});

it.each(['revocation', 'policy rotation'])('places a second queued writer after %s of the first', async (retirement) => {
  const policy = (base_version: number, keys: TestKey[]) => keyCall(owner, '/v1/owner/docs/policy', { base_version,
    policy: { ...COOPERATIVE, attestations: { ...COOPERATIVE.attestations,
      [ARRIVAL_TYPE]: keys.map((key) => `service:${key.fingerprint}`) } },
  }, 'PUT');
  expect(await policy(2, [service, secondService])).toMatchObject({ status: 200 });
  expect(await hold(true)).toMatchObject({ status: 200 });
  const first = await keyCall(service, PATH, arrival);
  const second = await keyCall(secondService, PATH, arrival);
  expect(first).toMatchObject({ status: 200 });
  expect(second).toMatchObject({ status: 200 });
  expect(second.json.id).not.toBe(first.json.id);
  expect(await history()).toEqual([]);
  expect(retirement === 'revocation' ? await revoke(service, first.json.id) : await policy(3, [secondService]))
    .toMatchObject({ status: 200 });
  await release();
  expect(await position()).toEqual([{ station: 'merged' }]);
  expect(await rows(`SELECT json_extract(detail_json, '$.attestation_id') AS id
    FROM ticket_history WHERE ticket_id = 'docs:W' AND kind = 'fact-arrival'`)).toEqual([{ id: second.json.id }]);
});

it.each(['revoked', 'lapsed'])('allows a fresh nonce after a %s record without replaying it', async (retirement) => {
  expect(await hold(true)).toMatchObject({ status: 200 });
  const original = retirement === 'lapsed' ? { ...arrival, lapses_at: NOW + 1000 } : arrival;
  const first = await keyCall(service, PATH, original);
  expect(first).toMatchObject({ status: 200 });
  if (retirement === 'revoked') expect(await revoke(service, first.json.id)).toMatchObject({ status: 200 });
  else await setClock(NOW + 1001);
  const second = await keyCall(service, PATH, { ...arrival, nonce: 'two' });
  expect(second).toMatchObject({ status: 200 });
  expect(second.json.id).not.toBe(first.json.id);
  expect(await keyCall(service, PATH, original)).toEqual(first);
  expect(await keyCall(service, PATH, { ...arrival, nonce: 'three' })).toEqual(second);
  await release();
  expect(await history()).toEqual([{ reached: 'merged' }]);
});

it('refuses a verdict-mapped leg without a fixed verdict before storing the record', async () => {
  expect(await keyCall(service, PATH, { ...arrival, value: { ...arrival.value, leg: 'opened-by-hand', reached: 'pr-open' } }))
    .toMatchObject({ status: 200 });
  const ref = `${REF}#issuecomment-1`;
  expect(await keyCall(service, PATH, { ...arrival, subject: { ticket: 'W', ref },
    value: { leg: 'reviewed-by-hand', reached: 'reviewed', ref } }))
    .toMatchObject({ status: 400, json: { code: 'invalid-params', message: expect.stringContaining('fixed verdict') } });
  expect(await records()).toHaveLength(1);
  expect(await position()).toEqual([{ station: 'pr-open' }]);
});
