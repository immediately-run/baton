// S-BTN-406 the join record (B-459; BATON_SPEC §7.1 R-BTN-195): each join minted is recorded —
// the person, the run, the mode and the time — in the transaction that hands it out, one row per
// join; Baton stores no part of the join beyond that record, and the join is in no event, ticket
// history, discrepancy or the administrator's state read. Runs on both hosts.
import { describe, expect, it } from 'vitest';
import { keyCall, rows, setClock } from '../helpers';
import { mint, report, runningLeg } from '../lib/legJoin';

const AT = Date.parse('2026-12-07T12:00:00Z');

describe('S-BTN-406 the join record', () => {
  it('records the person, the run, the mode and the time — and nothing of the join', async () => {
    const { f, runner, claim } = await runningLeg(AT);
    await report(runner);
    const [run] = await rows<{ seq: number; run_id: string }>('SELECT seq, run_id FROM claim_legs WHERE claim_id = ?', claim);
    const first = await mint(f.cookie, claim);
    await setClock(AT + 60_000);
    const second = await mint(f.cookie, claim);
    expect([first.status, second.status]).toEqual([200, 200]);
    const person = `admin:${f.admin.fingerprint}`;
    expect(await rows('SELECT repository_id, ticket_id, claim_id, seq, run_id, leg, person, mode, minted_at FROM leg_joins ORDER BY id')).toEqual([
      { repository_id: 'docs', ticket_id: 'docs:T-1', claim_id: claim, seq: run.seq, run_id: run.run_id, leg: 'implement', person, mode: 'steer', minted_at: AT },
      { repository_id: 'docs', ticket_id: 'docs:T-1', claim_id: claim, seq: run.seq, run_id: run.run_id, leg: 'implement', person, mode: 'steer', minted_at: AT + 60_000 },
    ]);
    // No part of either join — its signature, its encoded claims, its jti — is stored anywhere.
    const tables = await rows<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%' AND name NOT LIKE '\\_%' ESCAPE '\\'`);
    for (const join of [first.json.join as string, second.json.join as string]) {
      const [, claims, signature] = join.split('.');
      const jti = JSON.parse(atob(claims.replace(/-/g, '+').replace(/_/g, '/'))).jti as string;
      for (const { name } of tables) {
        const dump = JSON.stringify(await rows(`SELECT * FROM "${name}"`));
        expect([name, dump.includes(signature) || dump.includes(claims) || dump.includes(jti)]).toEqual([name, false]);
      }
      const state = await keyCall(f.admin, '/v1/admin/state');
      expect(state.status).toBe(200);
      expect(JSON.stringify(state.json)).not.toContain(signature);
    }
  });
});
