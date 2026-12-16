import { beforeEach, expect, it } from 'vitest';
import { ARRIVAL_TYPE } from '../../src/core/outsideWork';
import { COOPERATIVE } from '../../src/core/policy';
import { CREATE_PR_COURSE } from '../../src/defaults/course-pr';
import { course, cutover, Git, keyCall, putRunnerGrant, rows, setAdminKeys, setClock, SSH_KEYS, withCore } from '../helpers';
import { makeKey, type TestKey } from '../lib/sshKeys';

const NOW = Date.parse('2026-12-01T10:00:00Z');
const PATH = '/v1/repositories/docs/attestations';
const REF = 'https://github.com/org/repo/pull/42';
const arrival = { type: ARRIVAL_TYPE, subject: { ticket: 'W', ref: REF }, nonce: 'one',
  value: { leg: 'merged-by-hand', reached: 'merged', ref: REF } };
const service = SSH_KEYS['vm-ed'];
let owner: TestKey;

const records = () => rows('SELECT id, subject_json, writer_class, writer_key FROM attestations WHERE type = ?', ARRIVAL_TYPE);
const history = () => rows("SELECT reached FROM ticket_history WHERE ticket_id = 'docs:W' AND kind = 'fact-arrival'");
const position = () => rows("SELECT station FROM ticket_stations WHERE ticket_id = 'docs:W'");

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
  const hold = (hold: boolean) => keyCall(owner, '/v1/owner/docs/overrides/W', { hold });
  expect(await hold(true)).toMatchObject({ status: 200 });
  const posted = await keyCall(service, PATH, arrival);
  expect(posted).toMatchObject({ status: 200 });
  expect(await history()).toEqual([]);
  if (revoked) expect(await keyCall(service, `${PATH}/${posted.json.id}`, { confirm: true }, 'DELETE')).toMatchObject({ status: 200 });
  expect(await hold(false)).toMatchObject({ status: 200 });
  await withCore((core) => core.store.transaction(() => core.outsideWork.pending('docs')));
  expect(await position()).toEqual([{ station: revoked ? 'filed' : 'merged' }]);
  expect(await history()).toEqual(revoked ? [] : [{ reached: 'merged' }]);
});
