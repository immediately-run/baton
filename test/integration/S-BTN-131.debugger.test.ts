import { describe, expect, it } from 'vitest';
import { listFloor } from '../../cli/decisions.mjs';
import { endClaim, keyCall, rows, setClock, tick, withCore } from '../helpers';
import { grantedRunner } from '../lib/fleet';
import { makeKey } from '../lib/sshKeys';
import { atDecide, fixture, MIN, postSession, raise, readAs, readSession, running, T0 } from '../lib/needsYouFixture';

describe('S-BTN-131 debugger (G-BTN-149)', () => {
  it('counts old courier forms once per arena and closes the warning when the last form goes', async () => {
    const f = await fixture();
    const personal = await makeKey('ssh-ed25519', 'personal-courier');
    const runner = await grantedRunner(f.owner, 'docs', 'old-courier', ['agent-venue']);
    const registration = '/v1/owner/docs/couriers';
    const path = '/v1/repositories/docs/conditions?open=1&type=baton.old-form';
    const codes = [{ code: 'personal-courier', count: 1 }, { code: 'runner-heartbeat', count: 1 }];
    const listed = async () => {
      const read = await readAs(f.owner, path);
      expect(read.status).toBe(200);
      return read.json.conditions;
    };
    expect(await listed()).toEqual([]);
    expect((await keyCall(f.owner, registration, { public_key: personal.publicKey, asks: ['owner', 'review'] })).status).toBe(200);
    expect((await runner.beat({ couriers: [{ repository: 'docs', asks: ['owner', 'review'] }] })).status).toBe(200);
    await tick();
    const [warning] = await listed();
    expect(warning).toMatchObject({ type: 'baton.old-form', ticket_id: null, disposition: 'notify', restarts: null, detail: { codes } });
    const needs = await readSession(f.cookie, '/v1/repositories/docs/needs-you');
    expect(needs.json.conditions).toContainEqual(expect.objectContaining({ condition_id: warning.condition_id, detail: { codes } }));
    // S-BTN-455: an arena notice has no ticket on which to measure a wait.
    const detail = await readSession(f.cookie, `/v1/repositories/docs/conditions/${warning.condition_id}`);
    expect(detail.status).toBe(200);
    for (const entry of [warning, detail.json, needs.json.conditions.find((c: { condition_id: number }) => c.condition_id === warning.condition_id)]) {
      expect(entry).not.toHaveProperty('waiting');
    }
    expect((await readAs(f.opsOwner, path.replace('/docs/', '/ops/'))).json.conditions).toEqual([]);

    expect((await runner.beat({ couriers: [] })).status).toBe(200);
    await tick();
    expect(await listed()).toEqual([expect.objectContaining({ condition_id: warning.condition_id, detail: { codes } })]);
    expect(await withCore((c) => c.notices.runnerAsks(runner.key.fingerprint, 'docs'))).toEqual([]);

    expect((await runner.beat()).status).toBe(200);
    await tick();
    expect(await listed()).toEqual([expect.objectContaining({ condition_id: warning.condition_id, detail: { codes: [codes[0]] } })]);
    expect((await runner.beat({ couriers: [] })).status).toBe(200);
    await tick();
    expect(await listed()).toEqual([expect.objectContaining({ condition_id: warning.condition_id, detail: { codes } })]);

    await setClock(T0 + 24 * 60 * MIN);
    await tick();
    expect(await listed()).toEqual([expect.objectContaining({ condition_id: warning.condition_id, detail: { codes: [codes[0]] } })]);
    expect((await keyCall(f.owner, registration, { revoke: true, fingerprint: personal.fingerprint })).status).toBe(200);
    await tick();
    expect(await listed()).toEqual([]);
    expect(await rows('SELECT outcome, closed_how FROM conditions WHERE id = ?', warning.condition_id))
      .toEqual([{ outcome: 'closed', closed_how: 'cause-ended' }]);
  });

  it('warns every granted arena about an empty courier field, then closes on omission', async () => {
    const f = await fixture();
    const runner = await grantedRunner(f.owner, 'docs', 'empty-couriers', ['agent-venue']);
    expect((await keyCall(f.opsOwner, '/v1/owner/ops/grants', {
      public_key: runner.key.publicKey, hostname: runner.hostname, capabilities: ['agent-venue'],
    })).status).toBe(200);
    const conditions = async () => (await Promise.all([
      readAs(f.owner, '/v1/repositories/docs/conditions?open=1&type=baton.old-form'),
      readAs(f.opsOwner, '/v1/repositories/ops/conditions?open=1&type=baton.old-form'),
    ])).map((read) => {
      expect(read.status).toBe(200);
      return read.json.conditions;
    });

    expect(await conditions()).toEqual([[], []]);
    expect((await runner.beat({ couriers: [] })).status).toBe(200);
    await tick();
    const warning = expect.objectContaining({ detail: { codes: [{ code: 'runner-heartbeat', count: 1 }] } });
    expect(await conditions()).toEqual([[warning], [warning]]);

    expect((await runner.beat()).status).toBe(200);
    await tick();
    expect(await conditions()).toEqual([[], []]);
  });

  it('lists raises by severity and age, reads the person floor, and resolves in one session POST', async () => {
    const f = await fixture();
    atDecide(f.git, 'Q');
    f.git.add('B', { blocked_by: ['A'] });
    f.git.add('C', { depends_at: [{ ticket: 'A', done: true }, { ticket: 'A', at: ['reviewed'] }] });
    f.git.add('D', { depends_at: [{ ticket: 'A', at: ['filed'] }] });
    expect((await f.git.postWithHistory(['Q'])).status).toBe(200);
    const run = await running();
    const older = await raise(run, { type: 'hitl', restarts: { continue: 'Continue the leg' } });
    await setClock(T0 + MIN);
    const newer = await raise(run, { type: 'hitl.help', severity: 'high', restarts: { continue: 'Continue the leg' } });
    expect((await endClaim(run.cred, run.secret, run.claimId, { end_reason: 'released:cannot-finish:spec',
      detail: 'Conflicting requirements', error: { type: 'error.spec', message: 'Two different destinations' } })).status).toBe(200);

    const needs = await readSession(f.cookie, '/v1/repositories/docs/needs-you');
    expect(needs.status).toBe(200);
    expect(needs.json.conditions.map((c: { type: string }) => c.type)).toEqual(['hitl.help', 'hitl', 'baton.retries']);
    const retry = needs.json.conditions[2];
    // S-BTN-455: only the claim tied to this pause supplies the failure text.
    expect(retry.retry_context).toMatchObject({ held: true, reason: 'non-retryable:spec',
      end_detail: 'Conflicting requirements', message: 'Two different destinations' });
    const direct = await readSession(f.cookie, `/v1/repositories/docs/conditions/${retry.condition_id}`);
    expect(direct.json.retry_context).toEqual(retry.retry_context);
    expect(retry).toMatchObject({ disposition: 'suspend', default: null, restarts: { retry: expect.any(String), park: expect.any(String) }, unblocks: ['docs:B', 'docs:C'] });
    expect(await rows('SELECT handler FROM conditions WHERE id = ?', retry.condition_id)).toEqual([{ handler: null }]);
    expect(await rows("SELECT ref FROM ticket_blocks WHERE kind = 'decision'")).toEqual([]);

    const out: string[] = [];
    expect(await listFloor((path: string) => readAs(f.reader, path), (text: string) => out.push(text), 'docs')).toBe(4);
    expect(out.join('\n')).toContain(retry.resolve_url);
    expect(out.join('\n')).toContain('q-1');
    const signedPath = '/v1/owner/docs/tickets/A/resolve';
    expect((await keyCall(f.owner, signedPath, { restart: 'retry' })).json.code).toBe('invalid-params');
    expect((await keyCall(f.reader, signedPath, { restart: 'retry', condition_id: retry.condition_id })).json.code).toBe('unauthenticated');
    const path = `/v1/ui/conditions/${retry.condition_id}/resolve`;
    expect((await postSession(f.cookie, path, { restart: 'route:implement' })).json.code).toBe('invalid-params');
    expect(await postSession(f.cookie, path, { restart: 'retry' })).toEqual({ status: 200, json: { ok: true } });
    expect(await rows('SELECT outcome, restart, answered_by FROM conditions WHERE id = ?', retry.condition_id))
      .toEqual([{ outcome: 'closed', restart: 'retry', answered_by: `admin:${f.admin.fingerprint}` }]);
    expect(await rows("SELECT hold, retry_after FROM ticket_overrides WHERE ticket_id = 'docs:A'")).toEqual([{ hold: 0, retry_after: null }]);
    expect(await rows("SELECT id FROM conditions WHERE outcome = 'open' ORDER BY id")).toEqual([{ id: older }, { id: newer }]);
    expect((await keyCall(f.owner, signedPath, { restart: 'continue', condition_id: older })).status).toBe(200);
    expect(await rows('SELECT closed_how, restart, answered_by FROM conditions WHERE id = ?', older))
      .toEqual([{ closed_how: 'resolved', restart: 'continue', answered_by: `owner:${f.owner.fingerprint}` }]);
  });
});
