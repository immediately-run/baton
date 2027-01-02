import { expect, it } from 'vitest';
import { adminSession, claimItem, cutover, Git, keyCall, register, sessionCall, setAdminKeys, setClock } from '../helpers';
import { makeKey } from '../lib/sshKeys';

it('S-BTN-508: setup observes source, counts and a claim only in its own repository', async () => {
  const now = Date.parse('2027-01-02T12:00:00Z');
  await setClock(now);
  const admin = await makeKey('ssh-ed25519', 'admin');
  const owner = await makeKey('ssh-ed25519', 'ops-owner');
  await setAdminKeys(admin);
  const registered = await keyCall(admin, '/v1/admin/repositories', {
    id: 'ops', github: 'immediately-run/ops', default_branch: 'main',
    sync_workflow: '.github/workflows/baton-sync.yml', owner_keys: [owner.publicKey],
  });
  expect(registered.status, JSON.stringify(registered.json)).toBe(200);
  const cookie = await adminSession(admin);
  const read = async () => (await (await sessionCall(cookie, '/v1/repositories')).json() as {
    repositories: { id: string; setup: unknown }[];
  }).repositories;
  const noWork = { tickets: 0, closed: 0, source_kind: null, recorded_claim: false };
  expect((await read()).find((r) => r.id === 'docs')?.setup).toEqual(noWork);

  expect((await new Git().add('T-1').post({ source: { kind: 'custom' } })).status).toBe(200);
  await cutover(now);
  const runner = await register('vm-a');
  expect((await read()).find((r) => r.id === 'docs')?.setup).toEqual({ ...noWork, tickets: 1, source_kind: 'custom' });
  const claim = await claimItem('vm-a', runner.secret, { ticket_id: 'docs:T-1' });
  expect(claim.json.claim?.ticket_id ?? claim.json.ticket_id).toBe('docs:T-1');
  const rows = await read();
  expect(rows.find((r) => r.id === 'docs')?.setup).toEqual({ ...noWork, tickets: 1, source_kind: 'custom', recorded_claim: true });
  expect(rows.find((r) => r.id === 'ops')?.setup).toEqual(noWork);
});
