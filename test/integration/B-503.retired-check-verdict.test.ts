// B-503 (S-BTN-17 advance, S-BTN-12 confirmation): a legacy conclusions map no longer
// gates arrivals. These requests omit exit_status, independently of the wire compatibility tests.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  advance, claimItem, claimRow, cutover, endClaim, evidenceFound, Git, keyCall, placed,
  register, setAdminKeys, setClock, syncToken,
} from '../helpers';
import { makeKey } from '../lib/sshKeys';

const T0 = Date.parse('2026-11-04T12:00:00Z');
const TERMINAL = {
  start: 'filed',
  start_leg: 'check',
  end: ['passed', 'failed'],
  stations: { filed: { label: 'Filed' }, passed: { label: 'Passed' }, failed: { label: 'Failed' } },
  legs: { check: { from: ['filed'], to: ['passed', 'failed'] } },
};
const CONTINUES = {
  ...TERMINAL,
  end: ['shipped', 'failed'],
  stations: { ...TERMINAL.stations, shipped: { label: 'Shipped' } },
  legs: { ...TERMINAL.legs, ship: { from: ['passed'], to: ['shipped'] } },
};

const registry = (version: number, course: typeof TERMINAL) => [{
  id: 'check', version, course, min_runner_version: 1, skill: 'next-roadmap-item',
  step_kinds: ['implement'], branch_pattern: 'claude/{ticket}-*',
}];

let git: Git;
beforeEach(async () => {
  await setClock(T0);
  const admin = await makeKey('ssh-ed25519', 'admin');
  const owner = await makeKey('ssh-ed25519', 'owner');
  await setAdminKeys(admin);
  expect((await keyCall(admin, '/v1/admin/repositories', {
    id: 'ops', github: 'immediately-run/ops', forge: 'github', remote: 'ssh://git@github.com/immediately-run/ops',
    default_branch: 'main', sync_workflow: '.github/workflows/baton-sync.yml', sync_keys: [], owner_keys: [owner.publicKey],
  })).status).toBe(200);
  git = new Git(await syncToken({
    repository: 'immediately-run/ops', job_workflow_ref: 'immediately-run/ops/.github/workflows/baton-sync.yml@refs/heads/main',
  }));
  git.registry = registry(1, TERMINAL);
  git.add('check.1', { course_id: 'check' }, placed('filed', [], [['check', 'ready']]));
  expect((await git.post()).status).toBe(200);
  await cutover(1, 'ops');
  expect((await keyCall(owner, '/v1/owner/ops/settings', {
    checks: { check: { conclusions: { passed: 'success', failed: 'failure' } } },
  }, 'PUT')).status).toBe(200);
});

async function startCheck(version: number) {
  const { secret } = await register('vm-a', { courses: [{ repository: 'ops', course: 'check', version }] });
  const claim = await claimItem('vm-a', secret, { ticket_id: 'ops:check.1' });
  expect(claim.status).toBe(200);
  const claimId = claim.json.claim_id as number;
  expect((await advance('vm-a', secret, claimId, { leg: 'check' })).status).toBe(200);
  return { secret, claimId };
}

describe('B-503 arrivals ignore the legacy conclusions map', () => {
  it('advances to a mapped station that is no longer terminal', async () => {
    // The map was valid when written. A later course version adds a leg out of `passed`.
    git.registry = registry(2, CONTINUES);
    expect((await git.post()).status).toBe(200);
    const { secret, claimId } = await startCheck(2);
    const arrived = await advance('vm-a', secret, claimId, { reached: 'passed', leg: 'ship' });
    expect(arrived).toMatchObject({ status: 200, json: { station: 'passed' } });
  });

  it.each(['while active', 'after a stale-board release'])('ends at a mapped station %s', async (path) => {
    const { secret, claimId } = await startCheck(1);
    const endedAt = 'f'.repeat(40);
    if (path === 'after a stale-board release') {
      // The sync sees the ticket disappear before the holder reports its end.
      git.tickets.delete('check.1');
      delete git.stations['check.1'];
      expect((await git.post()).status).toBe(200);
      expect(await claimRow(claimId)).toMatchObject({ status: 'released', end_reason: 'released:stale-board' });
    }
    const done = await endClaim('vm-a', secret, claimId, { end_reason: 'done', reached: 'passed', ended_at_sha: endedAt });
    expect(done).toMatchObject({ status: 200, json: { ok: true } });
    expect(await claimRow(claimId)).toMatchObject({ status: 'completed', end_reason: 'done', confirmed_at: null });

    if (path === 'while active') {
      // A newer reading without evidence, while the ticket is still present, does not confirm it.
      expect(await git.refresh()).toMatchObject({ status: 200, confirmed: 0 });
      expect((await claimRow(claimId)).confirmed_at).toBeNull();
      git.close('check.1', 'done');
    }
    // The ordinary end's evidence is found; for recovery a new snapshot still shows it absent.
    const evidence = path === 'while active' ? evidenceFound(claimId, endedAt, 'check.1') : {};
    expect(await git.post(evidence)).toMatchObject({ status: 200, confirmed: 1 });
    expect((await claimRow(claimId)).confirmed_at).toBe(T0);
  });
});
