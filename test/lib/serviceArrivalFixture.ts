import { SERVICE_ARRIVAL_MIGRATION } from '../../src/core/deprecated';
import type { Store } from '../../src/core/ports';

/** Restore the schema before service fact arrivals for the S-BTN-50 import test. */
export function rewindServiceArrivalMigration(store: Store): void {
  store.exec('ALTER TABLE pending_fact_arrivals DROP COLUMN attestation_id');
  store.exec('DELETE FROM _baton_migrations WHERE id = ?', SERVICE_ARRIVAL_MIGRATION);
}
