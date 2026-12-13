// R-BTN-135: the origin and handshake parts of S-BTN-111 and G-BTN-131 on both hosts.
import { expect, inject, it, vi } from 'vitest';
import { config, restartForTenantAlarm, tickHost, withTenantReceiver } from '#host';
import { call, claimItem, clearRepositoryDispatch, cutover, ORIGIN, payload, rawCall, register, rows, setClock, syncCall, syncToken } from '../helpers';
import { seedPreHandshakeStore } from '../lib/tenant-upgrade';
import { RECOMMENDED_CLIENT, servedClientVersions, VERSIONS_HEADER } from '../../src/core/http';
import { clientVersionsValue } from '../../src/shared/versions.mjs';
import type { Store } from '../../src/core/ports';

const binding = () => rows("SELECT value FROM baton_settings WHERE key = 'tenant_id'");

it('refuses the foreign URL authority even when Host and proxy headers name the configured one', async () => {
  const token = await syncToken();
  const host = new URL(ORIGIN).host;
  const res = await rawCall(new Request('https://other.example/v1/sync/head', { headers: {
    Host: host, 'X-Forwarded-Host': host, Forwarded: `host=${host}`,
    Authorization: `Bearer ${token}`, 'Baton-Client': `baton/${RECOMMENDED_CLIENT}`,
  } }));
  expect(res.status).toBe(404);
  expect(res.headers.get(VERSIONS_HEADER)).toBe(clientVersionsValue(servedClientVersions(config)));
  expect(await res.json()).toMatchObject({ code: 'not-found' });
});

it('does not bind an empty store when its first alarm fires', async () => {
  await tickHost();
  expect(await binding()).toEqual([]);
});

it('reaps on the first post-upgrade alarm, before traffic binds the store (S-BTN-2)', async () => {
  const board = inject('board');
  const pending = Date.now() + 120_000;
  await setClock(pending - 900_000);
  // Isolate the persisted claim deadline from an earlier sync backstop alarm (S-BTN-56).
  await clearRepositoryDispatch('docs');
  await syncCall('/v1/sync/board', payload(board.shas.A, null, board.states.A));
  await cutover();
  const runner = await register();
  const claim = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:R3-9001' });
  expect(claim.status).toBe(200);
  const id = claim.json.claim_id;
  await seedPreHandshakeStore(id, pending);
  const inspect = (store: Store) => ({
    binding: store.exec("SELECT value FROM baton_settings WHERE key = 'tenant_id'").toArray(),
    claim: store.exec('SELECT ticket_id, status, deadline_at, end_reason FROM claims WHERE id = ?', id).toArray(),
  });
  const restarted = await restartForTenantAlarm(pending, inspect);
  expect(restarted.pending).toBe(pending);
  expect(restarted.before.claim).toEqual([
    { ticket_id: 'docs:R3-9001', status: 'active', deadline_at: pending, end_reason: null },
  ]);
  expect(restarted.after.binding).toEqual([{ value: 'baton' }]);
  expect(restarted.after.claim).toMatchObject([{ ticket_id: 'docs:R3-9001', status: 'reaped', end_reason: 'reaped:silent' }]);
});

it('refuses missing and foreign internal ids before and after the first valid bind', async () => {
  await withTenantReceiver(async (core, receive) => {
    const dispatch = vi.spyOn(core, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    const request = (id?: string) => new Request(ORIGIN + '/v1/sync/head', {
      headers: id === undefined ? {} : { 'X-Baton-Tenant': id },
    });
    const value = () => core.store.exec("SELECT value FROM baton_settings WHERE key = 'tenant_id'").toArray();
    const refuses = async (bound: boolean) => {
      for (const id of [undefined, 'another']) {
        const res = await receive(request(id));
        expect(res.status).toBe(403);
        expect(await res.json()).toMatchObject({ code: 'forbidden' });
        expect(dispatch).not.toHaveBeenCalled();
        expect(value()).toEqual(bound ? [{ value: 'baton' }] : []);
      }
    };
    try {
      await refuses(false);
      expect((await receive(request('baton'))).status).toBe(204);
      expect(dispatch).toHaveBeenCalledTimes(1);
      expect(value()).toEqual([{ value: 'baton' }]);
      dispatch.mockClear();
      await refuses(true);
    } finally {
      dispatch.mockRestore();
    }
  });
});

it('sets its own id even if the request brings a foreign id', async () => {
  const res = await call('/v1/sync/head', { headers: {
    Authorization: `Bearer ${await syncToken()}`, 'X-Baton-Tenant': 'another',
  } });
  expect(res.status).toBe(200);
  expect(await binding()).toEqual([{ value: 'baton' }]);
});
