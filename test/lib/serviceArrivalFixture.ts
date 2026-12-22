import { SERVICE_ARRIVAL_MIGRATION } from '../../src/core/attestations';
import type { Store } from '../../src/core/ports';

/** Restore the schema before service fact arrivals for the S-BTN-50 import test. */
export function rewindServiceArrivalMigration(store: Store): void {
  store.exec('DROP TABLE pending_fact_arrivals');
  store.exec(`CREATE TABLE pending_fact_arrivals (
    ticket_id TEXT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    ref TEXT NOT NULL, leg TEXT NOT NULL, reached TEXT NOT NULL, next_leg TEXT, found_at INTEGER NOT NULL,
    PRIMARY KEY (ticket_id, ref)
  )`);
  store.exec('DELETE FROM _baton_migrations WHERE id = ?', SERVICE_ARRIVAL_MIGRATION);
}
