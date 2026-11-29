import { withCore } from '../helpers';

/** Bring credential limits within the live claim's lease, without waiting days. */
export function setCredentialLifetime(id: string, expiresAt: number, lastUsedAt: number) {
  return withCore((core) => {
    core.store.exec('UPDATE credentials SET expires_at = ?, last_used_at = ? WHERE id = ?', expiresAt, lastUsedAt, id);
  });
}

/** A claim can retain its recovery stamp after force-reap. */
export function stampClaimRecovery(claimId: number, recoveredAt: number) {
  return withCore((core) => {
    core.store.exec('UPDATE claims SET lease_recovered_at = ? WHERE id = ?', recoveredAt, claimId);
  });
}
