// Preserve the event archive's on-disk format (R-BTN-149).
import type { Store } from './ports';

/** Only these event detail keys are included in the archive. */
const DETAIL_KEYS = new Set(['foreign', 'end_reason', 'ended_at_sha', 'hold_reason', 'hold', 'expedite', 'retry_after', 'attempts', 'fence_pending',
  'by', 'legacy', 'shadow', 'status', 'nonce', 'holder_nonce', 'sha', 'imported', 'snapshot', 'reason', 'action', 'after', 'since', 'claim_id']);
/** The actor's kind only: `runner:<id>` and `owner:<email>` name people and machines. */
const actorKind = (actor: string) => actor.split(':')[0];

export type EventRow = { seq: number; at: number; kind: string; ticket_id: string | null; claim_id: number | null; actor: string; detail_json: string | null };

/** Serialize one archive part without actor identifiers or claim request ids. */
export function eventPage(store: Store, repo: string, rows: EventRow[]) {
  const events = rows.map((e) => {
    let detail: Record<string, unknown> = {};
    try {
      detail = JSON.parse(e.detail_json ?? 'null') ?? {};
    } catch {
      detail = {};
    }
    const kept = Object.fromEntries(Object.entries(detail).filter(([k]) => DETAIL_KEYS.has(k)));
    return { seq: e.seq, at: e.at, kind: e.kind, ticket_id: e.ticket_id, claim_id: e.claim_id, actor: actorKind(e.actor), detail: kept, claim: e.claim_id ? eventClaim(store, e.claim_id) : null };
  });
  const at = store.exec<{ cutover_at: number | null }>('SELECT cutover_at FROM repositories WHERE id = ?', repo).toArray()[0]?.cutover_at ?? null;
  return { events, next: events.at(-1)?.seq ?? 0, cutover_at: at };
}

function eventClaim(store: Store, id: number) {
  const c = store.exec<{ id: number; nonce: string; status: string; end_reason: string | null; claimed_at: number; ended_at: number | null; ended_at_sha: string | null; request_id: string }>(
    'SELECT id, nonce, status, end_reason, claimed_at, ended_at, ended_at_sha, request_id FROM claims WHERE id = ?', id).toArray()[0];
  if (!c) return null;
  const { request_id, ...claim } = c;
  const legacy = /^(legacy|foreign):/.test(request_id);
  const started = store.exec(`SELECT 1 FROM activities WHERE claim_id = ? AND kind != 'orient' LIMIT 1`, id).toArray().length > 0;
  const out: Record<string, unknown> = { ...claim, legacy, started };
  if (c.status !== 'active') {
    out.activities = store.exec('SELECT kind, seq, label, started_at, ended_at, outcome, detail_json FROM activities WHERE claim_id = ? ORDER BY started_at', id).toArray();
    out.transcripts = store.exec('SELECT repo, path, role FROM transcripts WHERE claim_id = ? ORDER BY id', id).toArray();
  }
  return out;
}

