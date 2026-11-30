import { withCore } from '../helpers';

/** Bring credential limits within the live claim's lease, without waiting days. */
export function setCredentialLifetime(id: string, expiresAt: number, lastUsedAt: number) {
  return withCore((core) => {
    core.store.exec('UPDATE credentials SET expires_at = ?, last_used_at = ? WHERE id = ?', expiresAt, lastUsedAt, id);
  });
}
