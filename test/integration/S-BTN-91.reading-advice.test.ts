// S-BTN-20, S-BTN-91: ranking sees readings; Baton offers and blocks do not.
import { expect, it } from 'vitest';
import { cutover, Git, keyCall, placed, recommended, rows, setAdminKeys, setClock } from '../helpers';
import { grantedRunner, signed } from '../lib/fleet';
import { makeKey } from '../lib/sshKeys';

it('serves an unavailable reading without suppressing a legacy sync’s offer or logging an override', async () => {
  const now = Date.parse('2026-10-16T12:00:00Z');
  await setClock(now);
  const admin = await makeKey('ssh-ed25519', 'reading-admin');
  const owner = await makeKey('ssh-ed25519', 'docs-owner');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] })).status).toBe(200);
  const resource = 'quota:model';
  const instance = 'acct:model';
  expect((await keyCall(admin, '/v1/admin/resources', { name: resource, scope: 'account', detail_schema: { type: 'object' } })).status).toBe(200);
  expect((await keyCall(admin, '/v1/admin/instances', { name: instance, serves: [resource], repositories: ['docs'] })).status).toBe(200);
  const legacyNext = { leg: 'implement', state: 'ready' as const, waiting_on: null, needs: [resource] };
  const git = new Git().add('A', {}, { ...placed('filed', [], [['implement', 'ready']]), next: [legacyNext] });
  expect((await git.post()).status).toBe(200);
  await cutover(now);
  const runner = await grantedRunner(owner, 'docs', 'reading-runner', ['agent-venue']);
  expect((await runner.call('/v1/runner/readings', { readings: [{ instance, available: false }] })).json).toMatchObject({ ok: true, refused: [] });
  expect((await runner.call('/v1/runner/instances', undefined, 'GET')).json.instances).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: instance, state: 'unavailable', readings: [expect.objectContaining({ available: false, writer: 'runner' })] }),
  ]));
  expect(await recommended(runner.id)).toContain('docs:A');
  expect((await signed(owner, '/v1/repositories/docs/tickets/A/blocks')).json).toMatchObject({ blocked: false, blocks: [], other: [] });
  expect((await signed(owner, '/v1/repositories/docs/tickets/A/prerequisites')).json).toMatchObject({ ready: true, prerequisites: [{ kind: 'station', ref: 'implement' }], other: [] });
  expect((await signed(owner, `/v1/repositories/docs/blocked?${new URLSearchParams({ on: `resource:${resource}` })}`)).status).toBe(400);

  const claim = await runner.call('/v1/runner/claim', { request_id: 'exhaustion-test', ticket_id: 'docs:A' });
  expect(claim.json).toMatchObject({ ticket_id: 'docs:A' });
  expect(await rows(`SELECT kind FROM events WHERE ticket_id = 'docs:A' AND kind IN ('advice-overridden', 'blocked')`)).toEqual([]);
  const end = `/v1/runner/claims/${claim.json.claim_id}/end`;
  expect((await runner.call(end, { end_reason: 'released:blocked', prerequisite: { kind: 'resource', ref: resource } })).status).toBe(400);
  expect((await runner.call(end, { end_reason: 'released:cannot-finish:transient', detail: 'account exhausted' })).status).toBe(200);
  expect(await rows(`SELECT failed_attempt FROM claims WHERE ticket_id = 'docs:A'`)).toEqual([{ failed_attempt: 1 }]);
});
