import { beforeEach, expect, it } from 'vitest';
import { call as hostCall } from '#host';
import { Git, keyCall, ORIGIN, rows, setAdminKeys, setClock, syncCall, syncToken, withCore } from '../helpers';
import { rewindDependencyNoticeMigration } from '../lib/migrationRewind';
import { readAs, T0 } from '../lib/needsYouFixture';
import { makeKey, type TestKey } from '../lib/sshKeys';

let admin: TestKey;
let owner: TestKey;
let runner: TestKey;
let git: Git;
const type = 'baton.dependency-unconsented';
const pair = { dependent: 'docs', target: 'ops', tickets: { count: 1, ids: ['docs:A'] } };
const grant = () => keyCall(owner, '/v1/owner/docs/grants', { public_key: runner.publicKey, hostname: 'extra-runner' });
const notices = async () => (await readAs(owner, '/v1/repositories/docs/needs-you')).json.conditions.filter((c: { type: string }) => c.type === type);

beforeEach(async () => {
  await setClock(T0);
  admin = await makeKey('ssh-ed25519', 'admin');
  owner = await makeKey('ssh-ed25519', 'both-arenas');
  runner = await makeKey('ssh-ed25519', 'extra-runner');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', {
    id: 'ops', github: 'immediately-run/ops', default_branch: 'main',
    sync_workflow: '.github/workflows/baton-sync.yml', owner_keys: [owner.publicKey],
  })).status).toBe(200);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
  const ops = await syncToken({ repository: 'immediately-run/ops', job_workflow_ref: 'immediately-run/ops/.github/workflows/baton-sync.yml@refs/heads/main' });
  expect((await new Git(ops).add('B').post()).status).toBe(200);
  git = new Git().add('A', { depends_on: ['ops:B'] });
  expect((await git.post()).status).toBe(200);
});

it('reports new pairs, names the standing condition in both refusals, and resumes sync after consent', async () => {
  expect(await notices()).toEqual([]);
  expect((await grant()).json).toMatchObject({ ok: true, unconsented: [pair] });
  const open = await notices();
  expect(open).toEqual([expect.objectContaining({ ticket_id: null, disposition: 'notify', detail: { target: 'ops', count: 1 } })]);
  const named = `${type} condition ${open[0].condition_id}`;
  const failure = await syncCall('/v1/sync/dependencies', { ids: ['ops:B'] });
  expect(failure.status).toBe(403);
  expect(await failure.json()).toMatchObject({ message: expect.stringContaining(named) });
  git.add('C');
  expect(await git.post()).toMatchObject({ status: 400, message: expect.stringContaining(named) });
  expect((await grant()).json).toMatchObject({ ok: true, unconsented: [] });
  expect(await notices()).toEqual(open);
  expect((await keyCall(owner, '/v1/owner/ops/dependency-consents', { repository: 'docs', confirm: true })).status).toBe(200);
  expect(await notices()).toEqual([]);
  expect((await syncCall('/v1/sync/dependencies', { ids: ['ops:B'] })).status).toBe(200);
  expect((await git.post()).status).toBe(200);
});

it('closes the notice on revoking the extra grant or removing the last posted edge', async () => {
  expect((await grant()).json).toMatchObject({ unconsented: [pair] });
  expect((await keyCall(owner, `/v1/owner/docs/grants/${encodeURIComponent(runner.fingerprint)}/revoke`, { confirm: true })).json)
    .toMatchObject({ ok: true, unconsented: [] });
  expect(await notices()).toEqual([]);
  expect((await grant()).json).toMatchObject({ unconsented: [pair] });
  git.add('A', { depends_on: [] });
  expect((await git.post()).status).toBe(200);
  expect(await notices()).toEqual([]);
});

it('keeps the notice in step with grants issued and revoked through a registration token', async () => {
  const minted = await keyCall(owner, '/v1/owner/docs/tokens', { role: 'runner', uses: 1 });
  expect(minted.status).toBe(200);
  expect(await notices()).toEqual([]);
  const registered = await hostCall(new Request(`${ORIGIN}/v1/register`, {
    method: 'POST',
    headers: { Authorization: `Baton-Token ${minted.json.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'token-runner', public_key: runner.publicKey }),
  }));
  expect(registered.status).toBe(200);
  const open = await notices();
  expect(open).toEqual([expect.objectContaining({ detail: { target: 'ops', count: 1 } })]);
  const refused = await syncCall('/v1/sync/dependencies', { ids: ['ops:B'] });
  expect(refused.status).toBe(403);
  expect(await refused.json()).toMatchObject({ message: expect.stringContaining(`${type} condition ${open[0].condition_id}`) });
  expect((await keyCall(owner, `/v1/owner/docs/tokens/${minted.json.id}/revoke`, { confirm: true })).status).toBe(200);
  expect(await notices()).toEqual([]);
  expect((await syncCall('/v1/sync/dependencies', { ids: ['ops:B'] })).status).toBe(200);
});

it('closes the notice after a current-source refresh removes the last edge without moving the head', async () => {
  const current = { source: { kind: 'custom', versions: 'current', cli: '0.0.0-test' } };
  git.add('A', { version: 'rev-1', depends_on: ['ops:B'] });
  expect((await git.post(current)).status).toBe(200);
  const head = git.head;
  expect((await grant()).json.unconsented).toEqual([pair]);
  expect(await notices()).toHaveLength(1);
  git.add('A', { version: 'rev-2', depends_on: [] });
  expect(await git.refresh(current)).toMatchObject({ status: 200, unchanged: true, tickets_upserted: 1 });
  expect(git.head).toBe(head);
  expect(await notices()).toEqual([]);
});

it('backfills a standing cause and does not change it on replay', async () => {
  await grant();
  await withCore((core) => rewindDependencyNoticeMigration(core.store));
  expect(await notices()).toEqual([]);
  await withCore((core) => core.migrate());
  const open = await notices();
  expect(open).toEqual([expect.objectContaining({ detail: { target: 'ops', count: 1 } })]);
  await withCore((core) => core.migrate());
  expect(await notices()).toEqual(open);
});

it('reports owner changes and caps the ids without capping the count', async () => {
  for (let i = 0; i < 51; i++) git.add(`A-${i}`, { depends_on: ['ops:B'] });
  expect((await git.post()).status).toBe(200);
  const extra = await makeKey('ssh-ed25519', 'extra-owner');
  const add = await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [extra.publicKey] });
  expect(add.status).toBe(200);
  const ids = ['docs:A', ...Array.from({ length: 51 }, (_, i) => `docs:A-${i}`)].sort().slice(0, 50);
  expect(add.json.unconsented).toEqual([{ ...pair, tickets: { count: 52, ids } }]);
  expect(await notices()).toEqual([expect.objectContaining({ detail: { target: 'ops', count: 52 } })]);
  expect((await keyCall(owner, '/v1/owner/ops/owners', { public_key: extra.publicKey })).json.unconsented).toEqual([]);
  expect(await notices()).toEqual([]);
  const remove = await keyCall(owner, '/v1/owner/ops/owners', { fingerprint: extra.fingerprint, remove: true, confirm: true });
  expect(remove.status).toBe(200);
  expect(remove.json.unconsented).toEqual(add.json.unconsented);
  const reweight = await keyCall(admin, '/v1/admin/repositories', { id: 'docs', weight: 2 });
  expect([reweight.status, reweight.json]).toEqual([200, { ok: true, unconsented: [] }]);
});

it('lists current sync diagnostics without storing them and reports a resync that cannot dispatch', async () => {
  const path = '/v1/repositories/docs';
  const read = async () => (await readAs(owner, `${path}/needs-you`)).json.diagnostics;
  const resync = await keyCall(owner, '/v1/owner/docs/resync', { repository: 'docs' });
  expect([resync.status, resync.json]).toEqual([200, { ok: true, dispatched: false, reason: 'forge-secret-missing' }]);
  expect(await read()).toMatchObject({ sync_late: [], forge_secret_missing: [{ kind: 'baton.forge-secret-missing', use: 'dispatch' }] });
  await setClock(T0 + 30 * 60_000 + 1);
  expect(await read()).toMatchObject({ sync_late: [{ kind: 'baton.sync-late', wanted_at: T0 }] });
  expect((await readAs(owner, `${path}/sync`)).json.diagnostics).toMatchObject(await read());
  expect(await rows(`SELECT id FROM conditions WHERE type IN ('baton.sync-late','baton.forge-secret-missing')`)).toEqual([]);
  git.add('C');
  expect((await git.post()).status).toBe(200);
  expect(await read()).toMatchObject({ sync_late: [] });
});
