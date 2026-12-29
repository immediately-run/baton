import { withCore } from '../helpers';

/** S-BTN-309: reproduce the stale readiness written by the old station function at fixed. */
export function seedLegacyExhaustedReconcile(ticket: string): Promise<void> {
  return withCore((core) => {
    core.store.exec(`UPDATE ticket_next_legs SET state = 'waiting', waiting_on = 'exhausted',
      ready_since = NULL, waiting_since = ? WHERE ticket_id = ? AND leg = 'reconcile'`, core.now(), ticket);
  });
}
