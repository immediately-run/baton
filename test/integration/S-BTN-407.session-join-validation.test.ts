// S-BTN-407 a run's Spotter target is validated (B-459; BATON_SPEC §8.1, §8.3 R-BTN-113): a
// heartbeat's `session_join` (a lone claim's) or `session_joins` entry is stored on the claim's
// running leg only as `{mux, aud}` in Spotter's shapes — `mux` at most 128 of [A-Za-z0-9._-],
// `aud` 64 lowercase hex — latest winning while the run runs; a malformed one is dropped, never
// stored, and named in the answer without its value, the beat never refused; an entry for a
// claim the runner does not hold lands nowhere; a bare `session_join` is the runner's lone
// claim's. Runs on both hosts.
import { describe, expect, it } from 'vitest';
import { rows } from '../helpers';
import { heartbeat } from '../lib/runnerFleet';
import { report, runningLeg, TARGET } from '../lib/legJoin';

const AT = Date.parse('2026-12-07T12:00:00Z');
const stored = (claim: number) => rows('SELECT session_mux AS mux, session_aud AS aud FROM claim_legs WHERE claim_id = ? AND finished_at IS NULL', claim);

describe('S-BTN-407 a run’s Spotter target is validated', () => {
  it('drops a malformed target without refusing the beat, and keeps a well-formed one, latest winning', async () => {
    const { runner, claim } = await runningLeg(AT);
    const bad = [
      { mux: 'leg 1', aud: TARGET.aud }, { mux: 'm'.repeat(129), aud: TARGET.aud }, { mux: TARGET.mux, aud: 'AB'.repeat(32) },
      { mux: TARGET.mux, aud: 'ab'.repeat(31) }, { mux: TARGET.mux }, { ...TARGET, token: 'x' }, 'leg-1', null,
    ];
    for (const session_join of bad) {
      const answer = await report(runner, { session_join });
      expect([JSON.stringify(session_join), typeof answer.session_join_dropped]).toEqual([JSON.stringify(session_join), 'string']);
      expect(answer.session_join_dropped).not.toContain('leg 1');
      expect(await stored(claim)).toEqual([{ mux: null, aud: null }]);
    }
    const listed = await report(runner, { session_joins: [{ claim_id: claim, ...TARGET }, { claim_id: claim, mux: 'x', aud: 'nope' }] });
    expect(typeof listed.session_join_dropped).toBe('string');
    expect(await stored(claim)).toEqual([TARGET]);
    const next = { mux: 'r_02NEXT', aud: 'd1'.repeat(32) };
    expect((await report(runner, { session_join: next })).session_join_dropped).toBeUndefined();
    expect(await stored(claim)).toEqual([next]);
  });

  it('lands no target on a claim the runner does not hold', async () => {
    const { runner, claim } = await runningLeg(AT);
    const answer = await report(runner, { session_joins: [{ claim_id: claim + 1000, ...TARGET }] });
    expect(answer.session_join_dropped).toBeUndefined();
    expect(await rows('SELECT COUNT(*) AS n FROM claim_legs WHERE session_mux IS NOT NULL')).toEqual([{ n: 0 }]);
    // The bare target is the runner's lone claim's.
    const beat = await heartbeat(runner.key, runner.hostname, runner.secret, { session_join: TARGET });
    expect(beat.status).toBe(200);
    expect(await stored(claim)).toEqual([TARGET]);
  });
});
