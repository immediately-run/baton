import { it } from 'vitest';
import fc from 'fast-check';
import { makeKey } from '../lib/sshKeys';
import { actions, play } from './interleaving-play';

// Vitest can time out before fast-check finishes shrinking. Keep this property in
// its own worker fixture so a late reset cannot erase a sibling's admin keys.
it('S-BTN-334: the local core preserves safety through random interleavings', async ({ signal }) => {
  const admin = await makeKey('ssh-ed25519', 'property-admin');
  await fc.assert(fc.asyncProperty(actions, async (list) => {
    signal.throwIfAborted();
    await play(list, admin);
  }), {
    numRuns: Number(process.env.BATON_PROPERTY_RUNS ?? 32),
    seed: Number(process.env.BATON_PROPERTY_SEED ?? 327), path: process.env.BATON_PROPERTY_PATH,
  });
}, process.env.BATON_PROPERTY_RUNS ? 0 : 180_000);
