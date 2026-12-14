import { rows } from '../helpers';

/** Record an undelivered unblocked batch for the runner that held the claim. */
export async function seedUnblockedMessage(claimId: number, ticketIds: string[], sentAt: number): Promise<void> {
  await rows(`INSERT INTO messages (kind, payload_json, from_principal, to_runner_id, sent_at, status)
    SELECT 'unblocked', ?, 'baton', runner_id, ?, 'pending' FROM claims WHERE id = ?`,
  JSON.stringify({ tickets: ticketIds.map((ticket_id) => ({ ticket_id })) }), sentAt, claimId);
}
