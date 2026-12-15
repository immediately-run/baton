// S-BTN-236 (B-69): the runner-name compatibility window is closed on both hosts.
import { beforeEach, describe, expect, it } from 'vitest';
import { course, Git, HOST, payload, register, rows, runnerCall, seedRunnerGrant, setClock, syncCall } from '../helpers';

const T0 = Date.parse('2026-11-18T12:00:00Z');
const A = 'a'.repeat(40);
const B = 'b'.repeat(40);

beforeEach(async () => setClock(T0));

describe(`S-BTN-236 runner names (${HOST})`, () => {
  it('replies with runner_id only', async () => {
    const runner = await register('vm-a');
    expect(runner.first).toMatchObject({ runner_id: runner.id });
    expect(runner.first).not.toHaveProperty('worker_id');
  });

  it.each(['blocks', 'prerequisites'])('accepts runner=me and refuses worker on %s', async (read) => {
    expect((await new Git().add('T-404').post()).status).toBe(200);
    const runner = await register('vm-a');
    await seedRunnerGrant({ credential_id: 'vm-a', repository_id: 'docs', capabilities: '["agent-venue"]', granted_by: 'test', granted_at: T0 });
    const path = `/v1/repositories/docs/tickets/T-404/${read}`;
    const current = await runnerCall(`${path}?runner=me`, { secret: runner.secret });
    expect(current.status).toBe(200);
    for (const query of ['worker=me', 'worker=', 'runner=me&worker=me']) {
      const res = await runnerCall(`${path}?${query}`, { secret: runner.secret });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'invalid-params', message: expect.stringContaining('runner=me') });
    }
  });

  it('accepts min_runner_version alone and refuses a registry entry carrying min_worker_version', async () => {
    const current = course();
    const { min_runner_version, ...rest } = current;
    const board = { items: [], ready: [] };
    const first = await syncCall('/v1/sync/board', payload(A, null, board, { registry: [current] }));
    expect(first.status).toBe(200);
    for (const entry of [{ ...rest, min_worker_version: min_runner_version }, { ...current, min_worker_version: min_runner_version }]) {
      const res = await syncCall('/v1/sync/board', payload(B, A, board, { registry: [entry] }));
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'invalid-params', message: expect.stringContaining('min_runner_version') });
    }
    expect(await rows('SELECT min_runner_version FROM courses WHERE repository_id = ? AND id = ?', 'docs', 'roadmap-pr'))
      .toEqual([{ min_runner_version }]);
  });
});
