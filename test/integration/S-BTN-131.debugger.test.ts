import { describe, expect, it } from 'vitest';
import { listFloor } from '../../cli/decisions.mjs';
import { endClaim, keyCall, rows, setClock } from '../helpers';
import { atDecide, fixture, MIN, postSession, raise, readAs, readSession, running, T0 } from '../lib/needsYouFixture';

describe('S-BTN-131 debugger (G-BTN-149)', () => {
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
    expect((await endClaim(run.cred, run.secret, run.claimId, { end_reason: 'released:cannot-finish:spec' })).status).toBe(200);

    const needs = await readSession(f.cookie, '/v1/repositories/docs/needs-you');
    expect(needs.status).toBe(200);
    expect(needs.json.conditions.map((c: { type: string }) => c.type)).toEqual(['hitl.help', 'hitl', 'baton.retries']);
    const retry = needs.json.conditions[2];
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
