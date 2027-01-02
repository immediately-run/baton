import { withCore } from '../helpers';

/** S-BTN-467: the pre-B-708 writer stored the posted alias even when readiness used the current name. */
export function seedLegacyDecisionLeg(ticketId: string, decisionId: string, alias: string): Promise<void> {
  return withCore(({ store }) => {
    store.exec('UPDATE ticket_decisions SET leg = ? WHERE ticket_id = ? AND decision_id = ?', alias, ticketId, decisionId);
  });
}
