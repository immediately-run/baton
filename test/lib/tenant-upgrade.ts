import { clearSettingIn, withCore } from '../helpers';

/** Old-format storage: an active claim, a healthy last tick and a persisted deadline. */
export function seedPreHandshakeStore(claimId: number, pending: number) {
  return withCore(({ store }) => store.transaction(() => {
    clearSettingIn(store, 'tenant_id');
    clearSettingIn(store, 'tenant_handshake_required');
    store.exec('UPDATE claims SET deadline_at = ? WHERE id = ?', pending, claimId);
    store.exec("UPDATE baton_settings SET value = ? WHERE key = 'last_served_at'", String(pending - 60_000));
  }));
}
