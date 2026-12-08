// readyRebuild.ts — the named seeder for rebuilding the `ready_tickets` projection from its view,
// as a migration that replaces `ready_ticket_source` does (0184 for R-BTN-370's inherited
// urgency): what a scenario asserts survives a rebuild, it rebuilds here, not in raw SQL.
import { withCore } from '../helpers';

/** Empty `ready_tickets` and fill it again from `ready_ticket_source`, in one transaction. */
export async function rebuildReadyTickets(): Promise<void> {
  await withCore((c) => c.store.transaction(() => {
    c.store.exec('DELETE FROM ready_tickets');
    c.store.exec('INSERT INTO ready_tickets SELECT * FROM ready_ticket_source');
  }));
}
