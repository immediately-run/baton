import { BatonError } from './http';
import type { Store } from './ports';

export const CONTROLLER_PROOF = 'Baton-Controller-Proof';
export const HOST_PROOF = 'Baton-Host-Proof';
export const CONTROLLER_GENERATIONS_MIGRATION = 226;

export function currentController(store: Store, runner: number) {
  return store.exec<{ installation: string; host_hash: string; generation: number; proof_hash: string }>(`
    SELECT i.installation, i.host_hash, g.generation, g.proof_hash
    FROM runner_installations i JOIN runner_generations g USING (runner_id)
    WHERE i.runner_id = ? ORDER BY g.generation DESC LIMIT 1`, runner).toArray()[0];
}

/** Called inside the transaction that consumes the proof, not at request admission. */
export function requireController(store: Store, runner: number, proof: string | null) {
  const binding = currentController(store, runner);
  if ((binding?.proof_hash ?? null) !== proof) {
    throw new BatonError('session-taken', 'the current controller proof is required');
  }
  return binding;
}

export function installGeneration(store: Store, runner: number, generation: number, proof: string) {
  const inserted = store.exec(`INSERT INTO runner_generations (runner_id, generation, proof_hash)
    VALUES (?, ?, ?) ON CONFLICT (proof_hash) DO NOTHING RETURNING generation`, runner, generation, proof).toArray();
  if (!inserted.length) throw new BatonError('conflict', 'controller proof was already installed');
}
