// readyRebuild.ts — the named seeder for rebuilding the `ready_tickets` projection from its view,
// and its separate urgency table, as a rebuild under R-BTN-370 does.
import { withCore } from '../helpers';

/** Rebuild both projections from their sources in one transaction. */
export async function rebuildReadyTickets(): Promise<void> {
  await withCore((c) => c.store.transaction(() => {
    c.store.exec('DELETE FROM ready_tickets');
    c.store.exec('INSERT INTO ready_tickets SELECT * FROM ready_ticket_source');
    c.store.exec('DELETE FROM inherited_urgency');
    c.store.exec('INSERT INTO inherited_urgency_queue SELECT DISTINCT on_ticket FROM ticket_dependents WHERE on_ticket <> ?', '');
  }));
}
