// R-BTN-39, R-BTN-203 (S-BTN-309): verify placement against the course, not against the forge.
import { COURSE_ID } from './course';
import { runsOf, type Graph, type Leg, type Step } from './graph';
import { countedRuns } from './runRestarts';
import { isFactRef, qualify } from './validate';
import type { PostedAttestation } from './board';
import type { Store } from './ports';
import type { History } from './history';
import { ATTEMPTS_HOLD_AT, LINEAGE, lineageOf, replayRetry } from './attempts';
import { recordTicketClosure } from './ticketClosure';
import { RECONCILE_BLOCKED, type Conditions } from './conditions';
import { ARRIVAL_TYPE } from './attestations';
import { BatonError } from './http';

export { ARRIVAL_TYPE };
export const EVIDENCE_TYPE = 'std:evidence@1';
export const isOutsideWork = (a: PostedAttestation) => a.type === ARRIVAL_TYPE || a.type === EVIDENCE_TYPE;

type EvidenceKind = 'mention' | 'merged-early' | 'fact';
type Arrival = { ref: string; leg: string; reached: string; next_leg: string | null };
type Position = { ticket_id: string; repository_id: string; course_id: string; station: string; path: string; next_leg: string | null; next_source: string; handoff_url: string | null; changed_at: number };
type MovePosition = Pick<Position, 'ticket_id' | 'station' | 'path' | 'next_leg'>;

export class OutsideWork {
  constructor(private readonly c: {
    store: Store;
    now: () => number;
    graph: (repo: string, course: string) => Graph | null;
    record: History['record'];
    held: (ticket: string) => boolean;
    changed: (ticket: string) => void;
    admits: (repo: string, type: string) => boolean;
    admitsServiceArrival: (repo: string, key: string) => boolean;
    settleDeferredTerminal: (ticket: string) => void;
    reconcileNotice: Conditions['reconcileNotice'];
  }) {}

  private rows<T>(q: string, ...p: unknown[]): T[] {
    return this.c.store.exec<T>(q, ...p).toArray();
  }

  private position(ticket: string): Position | undefined {
    return this.rows<Position>(`SELECT t.repository_id, t.course_id, s.* FROM tickets t JOIN ticket_stations s ON s.ticket_id = t.id
      WHERE t.id = ? AND NOT EXISTS (SELECT 1 FROM closed_tickets x WHERE x.ticket_id = t.id)`, ticket)[0];
  }

  private held(ticket: string): boolean {
    return this.c.held(ticket) || this.rows('SELECT 1 FROM ticket_overrides WHERE ticket_id = ? AND hold = 1', ticket).length > 0;
  }

  private keep(ticket: string, ref: string, kind: EvidenceKind, leg: string | null = null) {
    this.c.store.exec(`INSERT INTO ticket_evidence (ticket_id, ref, kind, leg, found_at, insertion_order) VALUES (?, ?, ?, ?, ?, (SELECT COALESCE(MAX(insertion_order), 0) + 1 FROM ticket_evidence)) ON CONFLICT DO NOTHING`,
      ticket, ref, kind, leg, this.c.now());
  }

  posted(repo: string, list: PostedAttestation[], terminalArrivals?: Map<string, string>) {
    const seen = new Set<string>();
    for (const a of list) {
      const id = qualify(repo, a.ticket);
      const pos = this.position(id);
      if (!pos) continue;
      const v = a.value as Record<string, unknown>;
      const ref = a.ref ?? v.ref;
      if (!isFactRef(ref) || (v.ref !== undefined && v.ref !== ref)) continue;
      if (a.type === EVIDENCE_TYPE && this.c.admits(repo, a.type) && (v.kind === 'mention' || v.kind === 'merged-early')) {
        this.keep(id, ref, v.kind);
        seen.add(id);
      } else if (a.type === ARRIVAL_TYPE && typeof v.leg === 'string' && COURSE_ID.test(v.leg)
        && typeof v.reached === 'string' && COURSE_ID.test(v.reached)
        && (v.next === undefined || v.next === null || (typeof v.next === 'string' && COURSE_ID.test(v.next)))) {
        const end = this.arrive(pos, { ref, leg: v.leg, reached: v.reached, next_leg: v.next ?? null });
        if (end) terminalArrivals?.set(id, end);
        seen.add(id);
      }
    }
    for (const id of seen) this.queue(id);
  }

  checkServiceContinuation(ticket: string, leg: string) {
    const pos = this.position(ticket);
    const arrives = pos && this.c.graph(pos.repository_id, pos.course_id)?.legs.get(leg)?.arrives;
    if (typeof arrives?.next === 'object' && !arrives.verdict) {
      throw new BatonError('invalid-params', 'a service arrival cannot choose a verdict-mapped continuation without a fixed verdict');
    }
  }

  serviceArrival(ticket: string, arrival: Omit<Arrival, 'next_leg'>, recordId: number) {
    const pos = this.position(ticket);
    if (!pos || !this.liveServiceArrival(pos.repository_id, recordId)) return;
    if (this.arrive(pos, { ...arrival, next_leg: null }, recordId)) this.c.settleDeferredTerminal(ticket);
    this.queue(ticket);
  }

  private liveServiceArrival(repo: string, id: number): boolean {
    const row = this.rows<{ writer_key: string }>(`SELECT writer_key FROM work_attestation_status WHERE repository_id = ? AND id = ?
      AND NOT revoked AND superseded_by IS NULL AND (lapses_at IS NULL OR lapses_at > ?)`, repo, id, this.c.now())[0];
    return !!row && this.c.admitsServiceArrival(repo, row.writer_key);
  }

  private arrive(pos: Position, a: Arrival, recordId: number | null = null) {
    const id = pos.ticket_id;
    const sql = this.c.store;
    if (this.rows(`SELECT 1 FROM ticket_history WHERE ticket_id = ? AND kind = 'fact-arrival' AND json_extract(detail_json, '$.ref') = ?`, id, a.ref).length) return;
    const aside = (why: string) => {
      if (!this.rows(`SELECT 1 FROM ticket_history WHERE ticket_id = ? AND kind = 'arrival-unapplied' AND json_extract(detail_json, '$.ref') = ?`, id, a.ref).length) {
        this.c.record(id, { kind: 'arrival-unapplied', leg: a.leg, detail: { ref: a.ref, station: pos.station, why, attestation_id: recordId ?? undefined } });
      }
    };
    const g = this.c.graph(pos.repository_id, pos.course_id);
    const def = g?.legs.get(a.leg);
    if (!g || !def?.arrives || !def.from.includes(pos.station) || !def.to.includes(a.reached) || g.entry.has(a.reached)) {
      aside('the fact does not leave the current station for that outcome');
      return;
    }
    if (recordId !== null && def.arrives.fact === 'pr-merged' && !a.ref.startsWith('http')) {
      aside('a service merge fact must name the PR URL');
      return;
    }
    const path = JSON.parse(pos.path) as Step[];
    const allows = (leg: string, d: Leg) =>
      !d.arrives && !d.reconciles && d.from.includes(a.reached) && (d.maxRuns == null || countedRuns(sql, g, id, leg, path) < d.maxRuns);
    const configured = def.arrives.next;
    const nextLeg = recordId === null ? a.next_leg : typeof configured === 'string' ? configured
      : def.arrives.verdict ? configured?.[def.arrives.verdict] ?? null : null;
    if ((typeof configured === 'string' && nextLeg !== configured)
      || (typeof configured === 'object' && !(def.arrives.verdict ? [configured[def.arrives.verdict]] : Object.values(configured)).some((n) => (n ?? null) === nextLeg))
      || (nextLeg != null && (!g.legs.has(nextLeg) || !allows(nextLeg, g.legs.get(nextLeg)!)))) {
      aside('the fact does not queue a permitted continuation');
      return;
    }
    const active = this.rows("SELECT 1 FROM claims WHERE ticket_id = ? AND status = 'active'", id).length > 0;
    if (active && recordId === null) {
      aside('a claim is active');
      return;
    }
    if (recordId === null && !this.c.admits(pos.repository_id, ARRIVAL_TYPE)) {
      const merged = def.arrives.fact === 'pr-merged';
      this.keep(id, a.ref, merged ? 'merged-early' : 'fact', merged ? null : a.leg);
      aside('the policy admits no sync writer for std:arrival@1');
      return;
    }
    const count = runsOf(g, a.leg, path.map((s) => s.leg));
    if (def.maxRuns != null && count >= def.maxRuns) {
      this.keep(id, a.ref, 'fact', a.leg);
      return;
    }
    if (active || this.held(id)) {
      sql.exec(`INSERT INTO pending_fact_arrivals (ticket_id, ref, leg, reached, next_leg, found_at, attestation_id)
        VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      id, a.ref, a.leg, a.reached, nextLeg, this.c.now(), recordId);
      return;
    }
    const next = nextLeg ?? [...g.legs].find(([leg, d]) => allows(leg, d))?.[0] ?? null;
    this.move(pos, g, { leg: a.leg, reached: a.reached }, next);
    this.c.record(id, { kind: 'fact-arrival', leg: a.leg, run: count + 1, reached: a.reached, next_leg: next,
      detail: { ref: a.ref, outside: true, attestation_id: recordId ?? undefined } });
    if (g.ends.has(a.reached)) {
      recordTicketClosure(this.c.store, id, a.reached, this.c.now());
      return a.reached;
    }
  }

  private setNext(id: string, next: string | null) {
    const sql = this.c.store;
    sql.exec('DELETE FROM ticket_next_legs WHERE ticket_id = ?', id);
    if (next != null) sql.exec("INSERT INTO ticket_next_legs (ticket_id, leg, state, ready_since) VALUES (?, ?, 'ready', ?)", id, next, this.c.now());
    this.c.changed(id);
  }

  /** Queue a continuation without recording the same arrival twice (R-BTN-83). */
  queueAtArrival(id: string, g: Graph, station: string, next: string, choice: {
    source: 'baton' | 'holder'; reason: 'arrival-without-next' | 'selection-attention' | 'end-next'; claimId: number; runId: string | null;
  } | { source: 'baton'; reason: 'missing-next'; actor: string }): boolean {
    const now = this.c.now();
    const expires = g.legs.get(next)?.expires;
    const queued = this.rows(`UPDATE ticket_stations SET next_leg = ?, next_source = ?, changed_at = ?, person_expires_at = ?
      WHERE ticket_id = ? AND station = ? AND next_leg IS NULL RETURNING ticket_id`,
    next, choice.source, now, expires ? now + expires.afterS * 1000 : null, id, station);
    if (!queued.length) return false;
    this.c.record(id, { kind: 're-routed', reached: station, next_leg: next,
      ...('claimId' in choice ? { claim_id: choice.claimId, run_id: choice.runId } : {}),
      detail: { next_source: choice.source, reason: choice.reason, ...('actor' in choice ? { actor: choice.actor } : {}) } });
    this.setNext(id, next);
    return true;
  }

  private move(pos: MovePosition, g: Graph, step: Step, next: string | null) {
    const id = pos.ticket_id;
    const path = [...JSON.parse(pos.path) as Step[], step];
    const nextLeg = next == null ? undefined : g.legs.get(next);
    const person = nextLeg?.expires;
    // A new visit to a person leg needs a new answer; the old answer stays in history.
    if (nextLeg?.person && (pos.station !== step.reached || pos.next_leg !== next)) {
      this.c.store.exec('DELETE FROM ticket_questions WHERE ticket_id = ? AND leg = ? AND answered_at IS NOT NULL', id, next);
    }
    const retryAfter = this.retryAfterArrival(id, step.reached, next);
    if (retryAfter !== undefined) {
      this.c.store.exec('UPDATE ticket_overrides SET retry_after = ? WHERE ticket_id = ?', retryAfter, id);
      this.c.store.exec('DELETE FROM reconcile_displaced WHERE ticket_id = ?', id);
    }
    this.place(id, g, step.reached, path, next, person ? this.c.now() + person.afterS * 1000 : null);
    if (pos.station !== step.reached) this.c.reconcileNotice(id);
  }

  private place(id: string, g: Graph, station: string, path: Step[], next: string | null, expires: number | null) {
    this.c.store.exec(`UPDATE ticket_stations SET station = ?, path = ?, path_len = ?, to_end = ?, next_leg = ?, next_source = 'baton',
      handoff_url = NULL, person_expires_at = ?, changed_at = ? WHERE ticket_id = ?`, station, JSON.stringify(path), path.length, g.toEnd.get(station) ?? 0, next,
      expires, this.c.now(), id);
    this.setNext(id, next);
  }

  requeue(id: string, g: Graph, station: string, leg: string, path: Step[]) {
    const pos = this.position(id);
    if (!pos || (pos.station === station && pos.next_leg === leg && pos.path === JSON.stringify(path))) return;
    this.place(id, g, station, path, leg, null);
  }

  queue(id: string) {
    this.c.reconcileNotice(id);
    const pos = this.position(id);
    if (!pos) return;
    const g = this.c.graph(pos.repository_id, pos.course_id);
    if (!g) return;
    const sql = this.c.store;
    const displaced = this.displaced(id);
    const candidate = [...g.legs].find(([, l]) => l.reconciles && l.from.includes(pos.station));
    const leg = candidate?.[0];
    const max = candidate?.[1].maxRuns ?? 0;
    const alreadyQueued = leg != null && pos.next_leg === leg && displaced?.station === pos.station;
    if (displaced && !alreadyQueued) sql.exec('DELETE FROM reconcile_displaced WHERE ticket_id = ?', id);
    if (g.ends.has(pos.station)) return;
    const evidence = this.rows<{ ref: string; kind: EvidenceKind }>(`SELECT ref, kind FROM ticket_evidence
      WHERE ticket_id = ? AND weighed_at IS NULL ORDER BY kind = 'merged-early' DESC, found_at, ref LIMIT 1`, id)[0];
    if (!evidence && !alreadyQueued) return;
    const report = (reason: string) => {
      if (evidence?.kind === 'merged-early') this.c.reconcileNotice(id, { ref: evidence.ref, station: pos.station, course: pos.course_id, reason });
    };
    if (!leg) return report('no reconcile leg leaves this station');
    // The last charge can survive a refund while the original exhaustion no longer does.
    // Decisions predating runner attribution have no recorded policy and cannot be refunded.
    const exhausted = this.runCapReached(id, leg, max) || this.rows(`SELECT 1 FROM events e ${LINEAGE} LEFT JOIN claims last ON last.id = e.claim_id
      WHERE e.kind = 'attempts-exhausted'
        AND json_extract(e.detail_json, '$.reconcile') = ? AND json_extract(e.detail_json, '$.course') = ?
        AND COALESCE(last.failed_attempt, 1) = 1
        AND (json_type(e.detail_json, '$.retry_policy') IS NULL OR (
          SELECT COUNT(*) FROM json_each(e.detail_json, '$.attempts') a JOIN claims c ON c.id = a.value
          WHERE c.failed_attempt = 1
        ) >= COALESCE(json_extract(e.detail_json, '$.retry_policy.max_failed'), ?)) LIMIT 1`, JSON.stringify(lineageOf(sql, id)), leg, pos.course_id, ATTEMPTS_HOLD_AT).length > 0;
    if (this.c.held(id)) return;
    if (this.held(id)) return report('the ticket is held');
    if (exhausted) {
      if (alreadyQueued) this.restore(id, leg, true);
      return report('the reconcile leg is exhausted');
    }
    if (pos.handoff_url || this.rows("SELECT 1 FROM claims WHERE ticket_id = ? AND status = 'completed' AND end_reason = ? AND ended_at >= ?", id, `suspended:${pos.station}`, pos.changed_at).length) {
      return report('the ticket is suspended at this station');
    }
    const wait = this.rows<{ waiting_on: string }>("SELECT waiting_on FROM ticket_next_legs WHERE ticket_id = ? AND leg = ? AND waiting_on IN ('course-changed', 'exhausted', 'expired', 'routed')", id, pos.next_leg)[0]?.waiting_on;
    if (alreadyQueued) {
      if (wait) return report(`the queued reconcile leg is waiting: ${wait}`);
      if (evidence?.kind === 'merged-early') this.c.reconcileNotice(id, null);
      return;
    }
    const displacedDef = pos.next_leg == null ? undefined : g.legs.get(pos.next_leg);
    if (!pos.next_leg || !displacedDef) return report('there is no queued leg to displace');
    if (displacedDef.person) return report('a person leg is queued');
    if (displacedDef.arrives || displacedDef.reconciles) return report('the queued leg cannot be displaced');
    if (wait) return report(`the queued leg is waiting: ${wait}`);
    sql.exec('INSERT INTO reconcile_displaced VALUES (?, ?, ?, ?)', id, pos.next_leg, pos.station, this.c.now());
    sql.exec("UPDATE ticket_stations SET next_leg = ?, next_source = 'baton' WHERE ticket_id = ?", leg, id);
    this.projectRetry(pos, leg);
    this.setNext(id, leg);
    this.c.record(id, { kind: 'reconcile-queued', leg, next_leg: leg, detail: { displaced: pos.next_leg, station: pos.station } });
    if (evidence?.kind === 'merged-early') this.c.reconcileNotice(id, null);
  }

  /** A subsequent refund can change the deadline of an already requeued reconcile leg. */
  refreshRetry(id: string): boolean {
    const pos = this.position(id);
    if (!pos?.next_leg || this.displaced(id)?.station !== pos.station
      || !this.c.graph(pos.repository_id, pos.course_id)?.legs.get(pos.next_leg)?.reconciles) return false;
    this.projectRetry(pos, pos.next_leg);
    return true;
  }

  /** Preview the same retry projection that finishing the arrival will write. Undefined
   *  means there is no displacement to unwind; null clears the reconcile deadline. */
  retryAfterArrival(id: string, reached: string, next: string | null): number | null | undefined {
    const displaced = this.displaced(id);
    if (!displaced) return undefined;
    if (displaced.station !== reached || displaced.leg !== next) return null;
    const pos = this.position(id);
    return pos ? this.retryAfter(pos) : null;
  }

  private retryAfter(pos: Position, leg?: string) {
    const { retryAfter } = replayRetry(this.c.store, lineageOf(this.c.store, pos.ticket_id), (course) => this.c.graph(pos.repository_id, course),
      leg ? { course: pos.course_id, station: pos.station, leg } : undefined);
    return retryAfter != null && retryAfter > this.c.now() ? retryAfter : null;
  }

  private projectRetry(pos: Position, leg?: string) {
    this.c.store.exec('UPDATE ticket_overrides SET retry_after = ? WHERE ticket_id = ?', this.retryAfter(pos, leg), pos.ticket_id);
  }

  private runCapReached(id: string, leg: string, max: number) {
    return (this.rows<{ n: number }>(`SELECT count(*) AS n FROM ticket_history WHERE ticket_id = ? AND kind = 'leg-started' AND leg = ?
      AND id > COALESCE((SELECT history_id FROM run_restarts WHERE ticket_id = ? AND leg = ?), 0)`, id, leg, id, leg)[0]?.n ?? 0) >= max;
  }

  restore(id: string, leg: string, retriesExhausted: boolean): boolean {
    const pos = this.position(id);
    const displaced = this.displaced(id);
    if (!pos || pos.next_leg !== leg || displaced?.station !== pos.station) return false;
    const def = this.c.graph(pos.repository_id, pos.course_id)?.legs.get(leg);
    if (!def?.reconciles || (!retriesExhausted && !this.runCapReached(id, leg, def.maxRuns ?? 0))) return false;
    this.projectRetry(pos);
    this.c.store.exec('DELETE FROM reconcile_displaced WHERE ticket_id = ?', id);
    this.c.store.exec("UPDATE ticket_stations SET next_leg = ?, next_source = 'baton' WHERE ticket_id = ?", displaced.leg, id);
    this.setNext(id, displaced.leg);
    return true;
  }

  displaced(id: string) {
    return this.rows<{ station: string; leg: string }>('SELECT station, leg FROM reconcile_displaced WHERE ticket_id = ?', id)[0];
  }

  capture(id: string, claim: number) {
    this.c.store.exec('UPDATE ticket_evidence SET claim_id = ? WHERE ticket_id = ? AND weighed_at IS NULL', claim, id);
  }

  evidence(id: string, claim?: number) {
    return claim === undefined
      ? this.rows<{ ref: string; kind: EvidenceKind }>('SELECT ref, kind FROM ticket_evidence WHERE ticket_id = ? AND weighed_at IS NULL ORDER BY found_at, ref', id)
      : this.rows<{ ref: string; kind: EvidenceKind }>('SELECT ref, kind FROM ticket_evidence WHERE ticket_id = ? AND claim_id = ? ORDER BY found_at, ref', id, claim);
  }

  finish(id: string, claim: number, g: Graph, step: Step, next: string | null) {
    // The holder may have archived the ticket before reporting its terminal arrival.
    // Its validated finish writes the retained position even without a live board row.
    const pos = g.ends.has(step.reached) && next == null
      ? this.rows<MovePosition>('SELECT ticket_id, station, path, next_leg FROM ticket_stations WHERE ticket_id = ?', id)[0]
      : this.position(id);
    if (!pos) return false;
    this.move(pos, g, step, next);
    if (g.legs.get(step.leg)?.reconciles) {
      this.c.store.exec('UPDATE ticket_evidence SET weighed_at = ? WHERE ticket_id = ? AND claim_id = ?', this.c.now(), id, claim);
      this.c.reconcileNotice(id);
    }
    return true;
  }

  pending(repo?: string, ticket?: string) {
    const only = ticket ? ' AND t.id = ?' : repo ? ' AND t.repository_id = ?' : '';
    const args = ticket ? [ticket] : repo ? [repo] : [];
    // B-236: an idle alarm needs one probe, without opening the window
    // query's temporary cursors. Unweighed evidence still runs below.
    const empty = !repo && !ticket && !this.rows('SELECT 1 FROM pending_fact_arrivals LIMIT 1').length;
    // Keep a ref's original queue position and prefer service candidates over a sync for that ref.
    for (const a of empty ? [] : this.rows<Arrival & { ticket_id: string; attestation_id: number | null }>(`SELECT p.* FROM pending_fact_arrivals p CROSS JOIN tickets t ON t.id = p.ticket_id WHERE 1${only}
      ORDER BY MIN(p.found_at) OVER (PARTITION BY p.ticket_id, p.ref), p.ref, p.ticket_id, p.attestation_id IS NULL, p.found_at, p.attestation_id`, ...args)) {
      if (this.held(a.ticket_id)) continue;
      if (a.attestation_id !== null && this.rows("SELECT 1 FROM claims WHERE ticket_id = ? AND status = 'active'", a.ticket_id).length) continue;
      this.c.store.exec('DELETE FROM pending_fact_arrivals WHERE ticket_id = ? AND ref = ? AND COALESCE(attestation_id, 0) = ?',
        a.ticket_id, a.ref, a.attestation_id ?? 0);
      const pos = this.position(a.ticket_id);
      if (!pos) continue;
      if (a.attestation_id !== null && !this.liveServiceArrival(pos.repository_id, a.attestation_id)) continue;
      if (this.arrive(pos, a, a.attestation_id)) this.c.settleDeferredTerminal(a.ticket_id);
    }
    for (const { ticket_id } of this.rows<{ ticket_id: string }>(`SELECT e.ticket_id FROM ticket_evidence e CROSS JOIN tickets t ON t.id = e.ticket_id WHERE weighed_at IS NULL${only}
      UNION SELECT ticket_id FROM conditions WHERE type = ? AND outcome = 'open'${ticket ? ' AND ticket_id = ?' : repo ? ' AND repository_id = ?' : ''}`,
    ...args, RECONCILE_BLOCKED, ...args)) this.queue(ticket_id);
  }
}
