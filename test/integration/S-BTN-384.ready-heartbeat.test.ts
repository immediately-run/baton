// S-BTN-384 (R-BTN-107): readiness is a fenced, write-once run observation on both hosts.
import { expect, it } from 'vitest';
import { Git, advance, beat, claimItem, cutover, endClaim, keyCall, register, setAdminKeys, setClock } from '../helpers';
import { makeKey } from '../lib/sshKeys';
import { signed } from '../lib/fleet';

it('S-BTN-384 accepts the held run only and keeps its first timestamp after abandonment', async () => {
  const now = Date.parse('2026-11-25T12:00:00Z');
  await setClock(now);
  const admin = await makeKey('ssh-ed25519', 'admin');
  const owner = await makeKey('ssh-ed25519', 'docs-owner');
  await setAdminKeys(admin);
  await keyCall(admin, '/v1/admin/repositories', { id: 'docs', owner_keys_add: [owner.publicKey] });
  expect((await new Git().add('A').post()).status).toBe(200);
  await cutover(now);
  const w = await register('vm-a');
  const other = await register('vm-b');
  const { json: { claim_id } } = await claimItem('vm-a', w.secret, { ticket_id: 'docs:A' });
  const started = await advance('vm-a', w.secret, claim_id, { leg: 'implement' });
  expect(started.status).toBe(200);
  const { seq } = started.json;
  const ready_at = now + 42;
  await setClock(now + 100);
  const report = (seq: number, ready_at: number) => ({ claim_id, seq, ready_at });
  expect((await beat('vm-b', other.secret, { legs_ready: [report(seq, now + 1)] })).status).toBe(200);
  expect((await beat('vm-a', w.secret, { legs_ready: [report(seq + 1, now + 2), report(seq, -1), report(seq, ready_at)] })).status).toBe(200);
  expect((await beat('vm-a', w.secret, { legs_ready: [report(seq, now + 43)] })).status).toBe(200);
  expect((await endClaim('vm-a', w.secret, claim_id, { end_reason: 'released:host-setup', detail: 'lost (gateway): host stopped' })).status).toBe(200);
  const read = async (tail: string) => (await signed(owner, `/v1/repositories/docs/tickets/A/${tail}`, { method: 'GET' })).json;
  expect(await read('history')).toMatchObject({ rows: expect.arrayContaining([
    expect.objectContaining({ kind: 'leg-abandoned', ready_at, detail: { end_reason: 'released:host-setup', end_detail: 'lost (gateway): host stopped' } }),
  ]) });
  expect(await read('legs/implement/runs')).toMatchObject({ runs: [{ ready_at }] });
});
