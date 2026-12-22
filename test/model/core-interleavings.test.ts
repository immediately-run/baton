import { expect, it } from 'vitest';
import fc from 'fast-check';
import { makeKey } from '../lib/sshKeys';
import { actions, play, type Action } from './interleaving-play';

it('S-BTN-334: exercises the rare branches and both claim ceilings', async () => {
  const admin = await makeKey('ssh-ed25519', 'property-admin');
  const owner = await makeKey('ssh-ed25519', 'property-owner');
  const a = (kind: Action['kind'], ticket = 0, runner = 0, choice = 0): Action => ({ kind, ticket, runner, choice });
  const sync = [a('observe'), a('post')];
  const covered = await play([
    a('claim'), a('claim', 1), a('claim', 2), a('claim', 2, 1), a('claim', 3, 1),
    a('reap', 1), a('claim', 1, 2), a('fenced', 1),
    a('reap', 2), a('tick', 0, 0, 1), a('alarm'), a('tick', 0, 0, 1), a('alarm'), a('heartbeat'), a('heartbeat', 0, 1),
    ...sync, a('claim', 3), a('claim', 4, 1), a('released', 3),
    a('claim', 1), a('advance', 1), a('observe'), a('suspended', 1), a('post'), ...sync,
    a('claim', 1), a('suspended', 1, 0, 5), ...sync, a('confirm', 1),
    a('retry-progress', 1),
    a('claim', 1), a('suspended', 1, 0, 5), ...sync, a('release', 1),
    a('retry-progress', 1),
    a('hold', 1), a('claim', 1), a('lift', 1), a('claim', 1),
    a('advance', 1), a('advance', 1), a('advance', 1), a('advance', 1), a('advance', 1, 0, 3), a('advance', 1),
    a('done', 1, 0, 1), a('git', 1), a('git', 1), a('git', 1, 0, 2), ...sync,
    a('post'), a('claim', 2), a('withdraw', 2), ...sync,
    a('git', 3), ...sync, a('claim', 3), a('git', 3, 0, 5), ...sync,
  ], admin, owner);
  expect([...covered]).toEqual(expect.arrayContaining([
    'several-claims', 'refused:max-claims', 'reap', 'fenced', 'fence-timeout', 'silence-reap',
    'released', 'sync-confirmed', 'owner-confirmed', 'release', 'hold', 'lift', 'started:fix', 'started:merge',
    'done-confirmed', 'stale', 'stale-observation',
  ]));
});

it('S-BTN-334: the same seed reproduces the shrunk action list', () => {
  // Deliberately fail the same arbitrary without depending on a defect in the core.
  const property = fc.property(actions, (list) => !list.some((a) => a.kind === 'claim' && a.ticket === 4));
  const first = fc.check(property, { seed: 327, numRuns: 32 });
  expect(first.failed).toBe(true);
  expect(first.numShrinks).toBeGreaterThan(0);
  const replay = fc.check(property, { seed: first.seed, path: first.counterexamplePath!, numRuns: 32 });
  expect(replay.counterexample).toEqual(first.counterexample);
});
