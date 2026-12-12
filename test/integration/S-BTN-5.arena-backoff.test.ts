// S-BTN-5: upgrade the arena retry setting without rewriting decisions in history.
import { expect, it } from 'vitest';
import { Git, keyCall, setAdminKeys, withCore } from '../helpers';
import { seedLegacyArenaRetry } from '../lib/migrationRewind';
import { makeKey } from '../lib/sshKeys';

it('migrates a legacy retry list to the first, second/first ratio and largest wait', async () => {
  expect((await new Git().add('A').post()).status).toBe(200);
  await withCore((c) => {
    seedLegacyArenaRetry(c.store, 'docs', {
      backoff_ms: [60_000, 180_000, 240_000, 300_000], max_failed: 5,
    });
    c.migrate();
    expect(c.admin.retry('docs')).toEqual({ backoff: { first_s: 60, factor: 3, cap_s: 300 }, max_failed: 5 });
    c.migrate();
    expect(c.admin.retry('docs')?.backoff).toEqual({ first_s: 60, factor: 3, cap_s: 300 });
  });
});

it('round-trips legal fractional-second endpoints through the owner settings route after migration', async () => {
  const owner = await makeKey('ssh-ed25519', 'owner');
  const admin = await makeKey('ssh-ed25519', 'admin');
  await setAdminKeys(admin);
  const arena = 'docs';
  expect((await keyCall(admin, '/v1/admin/repositories', { id: arena, owner_keys_add: [owner.publicKey] })).json).toMatchObject({ ok: true });
  const retry = await withCore((c) => {
    seedLegacyArenaRetry(c.store, arena, { backoff_ms: [60_001, 180_000, 300_002], max_failed: 5 });
    c.migrate();
    return c.admin.retry(arena);
  });
  expect(retry).toEqual({ backoff: { first_s: 60.001, factor: 180_000 / 60_001, cap_s: 300.002 }, max_failed: 5 });
  expect((await keyCall(owner, `/v1/owner/${arena}/settings`, { retry }, 'PUT')).status).toBe(200);
  expect(await withCore((c) => c.admin.retry(arena))).toEqual(retry);
});
