// S-BTN-334: read just the committed state used by the interleaving test's safety assertions.
import type { Store } from '../../src/core/ports';

export type Snapshot = ReturnType<typeof readSnapshot>;

export function readSnapshot(store: Store) {
  const rows = <T>(sql: string, ...args: unknown[]) => store.exec<T>(sql, ...args).toArray();
  const [head] = rows<{ observation: number; last_handed_out: number }>(
    "SELECT observation, last_handed_out FROM board_head WHERE repository_id = 'docs'");
  const tickets = Object.fromEntries(rows<{ id: string; next_leg: string | null }>(
    "SELECT t.id, s.next_leg FROM tickets t LEFT JOIN ticket_stations s ON s.ticket_id = t.id WHERE t.repository_id = 'docs'")
    .map((t) => [t.id, { present: true, queued: t.next_leg, bars: {} as Record<string, string[]> }]));
  for (const b of rows<{ ticket_id: string; leg: string; tag: string }>('SELECT ticket_id, leg, tag FROM ticket_bars ORDER BY tag')) {
    if (tickets[b.ticket_id]) (tickets[b.ticket_id].bars[b.leg] ??= []).push(b.tag);
  }
  const claims = Object.fromEntries(rows<{ id: number; ticket_id: string; runner_id: number; status: string;
    end_reason: string | null; station: string | null; leg: string | null; start_path: string;
    end_observation: number | null; confirmed_at: number | null; fence_pending: number }>(
    `SELECT id, ticket_id, runner_id, status, end_reason, station, leg, start_path, end_observation, confirmed_at,
            fence_pending FROM claims WHERE ticket_id LIKE 'docs:%' ORDER BY id`).map((c) => {
    const legs = rows<{ seq: number; leg: string; to_station: string | null; finished_at: number | null; abandoned_at: number | null }>(
      'SELECT seq, leg, to_station, finished_at, abandoned_at FROM claim_legs WHERE claim_id = ? ORDER BY seq', c.id);
    const running = legs.findLast((l) => l.to_station == null && l.abandoned_at == null && l.finished_at == null);
    return [String(c.id), {
      ticket: c.ticket_id, runner: c.runner_id, status: c.status, endReason: c.end_reason, station: c.station ?? '', leg: c.leg ?? '',
      startPath: (JSON.parse(c.start_path) as { leg: string }[]).map((s) => s.leg),
      finished: legs.filter((l) => l.to_station != null).map((l) => l.leg),
      runningSeq: running?.seq,
      endObs: c.end_observation ?? -1, confirmed: c.confirmed_at != null, fencePending: c.fence_pending === 1,
    }];
  }));
  const held = Object.fromEntries(rows<{ ticket_id: string; hold: number }>('SELECT ticket_id, hold FROM ticket_overrides')
    .map((o) => [o.ticket_id, o.hold === 1]));
  const liveness = Object.fromEntries(rows<{ id: number; last_seen_at: number; lease_timeout_ms: number }>(
    'SELECT id, last_seen_at, lease_timeout_ms FROM runners').map((r) => [r.id, { lastSeen: r.last_seen_at, lease: r.lease_timeout_ms }]));
  const runners = Object.fromEntries(Object.keys(liveness).map((id) => [id, [] as string[]]));
  for (const t of rows<{ runner_id: number; tag: string }>('SELECT runner_id, tag FROM runner_labels')) (runners[t.runner_id] ??= []).push(t.tag);
  // R-BTN-67: the unlifted owner bars of the repository (the interleavings set none with a window).
  const ownerBars = rows<{ tag: string; applies: string; course: string; legs: string }>(
    "SELECT tag, applies, course, legs FROM owner_bars WHERE repository_id = 'docs' AND lifted_at IS NULL ORDER BY id")
    .map((b) => ({ tag: b.tag, applies: b.applies, course: b.course, legs: JSON.parse(b.legs) as string[] }));
  return { counter: head?.last_handed_out ?? 0, lastAccepted: head?.observation ?? 0, tickets, claims, held, ownerBars, liveness, runners };
}
