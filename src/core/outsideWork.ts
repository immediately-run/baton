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
import { ARRIVAL_TYPE } from './attestations';
import { BatonError } from './http';

export { ARRIVAL_TYPE };
export const EVIDENCE_TYPE = 'std:evidence@1';
export const isOutsideWork = (a: PostedAttestation) => a.type === ARRIVAL_TYPE || a.type === EVIDENCE_TYPE;

/** Match the recorded arrival's own reference, even if a newer forge
 * verdict did not qualify for an arrival (S-BTN-380). */
export function arrivalRef(store: Store, ticket: string, leg: string, run: number) {
  return store.exec<{ ref: string | null }>(`SELECT json_extract(detail_json, '$.ref') AS ref
    FROM ticket_history WHERE ticket_id = ? AND kind = 'fact-arrival' AND leg = ? AND run = ?
      AND json_extract(detail_json, '$.outside') = 1 ORDER BY id DESC LIMIT 1`, ticket, leg, run).toArray()[0]?.ref ?? undefined;
}

type EvidenceKind = 'mention' | 'merged-early' | 'fact';
type Arrival = { ref: string; leg: string; reached: string; next_leg: string | null };
type Position = { ticket_id: string; repository_id: string; course_id: string; station: string; path: string; next_leg: string | null; next_source: string; handoff_url: string | null; changed_at: number };
type Pending = Arrival & { ticket_id: string; found_at: number; attestation_id: number | null };
type Displaced = { station: string; leg: string };
type ArrivalDecision = { kind: 'duplicate' } | { kind: 'refused'; why: string }
  | { kind: 'evidence'; evidence: EvidenceKind; leg: string | null; why: string }
  | { kind: 'pending'; next: string | null }
  | { kind: 'apply'; next: string | null; count: number; terminal: boolean };
type PendingDecision = ArrivalDecision | { kind: 'deferred' | 'closed' | 'inactive-service-attestation' };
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

  private liveServiceArrival(repo: string, id: number, now = this.c.now()): boolean {
    const row = this.rows<{ writer_key: string }>(`SELECT writer_key FROM work_attestation_status WHERE repository_id = ? AND id = ?
      AND NOT revoked AND superseded_by IS NULL AND (lapses_at IS NULL OR lapses_at > ?)`, repo, id, now)[0];
    return !!row && this.c.admitsServiceArrival(repo, row.writer_key);
  }

  private applied(id: string, ref: string): boolean {
    return this.rows(`SELECT 1 FROM ticket_history WHERE ticket_id = ? AND kind = 'fact-arrival' AND json_extract(detail_json, '$.ref') = ?`, id, ref).length > 0;
  }

  private arrivalDecision(pos: Position, g: Graph | null, a: Arrival, service: boolean,
    facts: { applied: boolean; active: boolean; held: boolean; syncAdmitted: boolean }): ArrivalDecision {
    if (facts.applied) return { kind: 'duplicate' };
    const def = g?.legs.get(a.leg);
    if (!g || !def?.arrives || !def.from.includes(pos.station) || !def.to.includes(a.reached) || g.entry.has(a.reached)) {
      return { kind: 'refused', why: 'the fact does not leave the current station for that outcome' };
    }
    if (service && def.arrives.fact === 'pr-merged' && !a.ref.startsWith('http')) {
      return { kind: 'refused', why: 'a service merge fact must name the PR URL' };
    }
    const path = JSON.parse(pos.path) as Step[];
    const allows = (leg: string, d: Leg) =>
      !d.arrives && !d.reconciles && d.from.includes(a.reached) && (d.maxRuns == null || countedRuns(this.c.store, g, pos.ticket_id, leg, path) < d.maxRuns);
    const configured = def.arrives.next;
    const next = !service ? a.next_leg : typeof configured === 'string' ? configured
      : def.arrives.verdict ? configured?.[def.arrives.verdict] ?? null : null;
    if ((typeof configured === 'string' && next !== configured)
      || (typeof configured === 'object' && !(def.arrives.verdict ? [configured[def.arrives.verdict]] : Object.values(configured)).some((n) => (n ?? null) === next))
      || (next != null && (!g.legs.has(next) || !allows(next, g.legs.get(next)!)))) {
      return { kind: 'refused', why: 'the fact does not queue a permitted continuation' };
    }
    if (facts.active && !service) return { kind: 'refused', why: 'a claim is active' };
    if (!service && !facts.syncAdmitted) {
      const merged = def.arrives.fact === 'pr-merged';
      return { kind: 'evidence', evidence: merged ? 'merged-early' : 'fact', leg: merged ? null : a.leg, why: 'sync writer not admitted' };
    }
    const count = runsOf(g, a.leg, path.map((s) => s.leg));
    if (def.maxRuns != null && count >= def.maxRuns) return { kind: 'evidence', evidence: 'fact', leg: a.leg, why: 'fact run cap' };
    if (facts.active || facts.held) return { kind: 'pending', next };
    return { kind: 'apply', next: next ?? [...g.legs].find(([leg, d]) => allows(leg, d))?.[0] ?? null, count, terminal: g.ends.has(a.reached) };
  }

  private active(id: string) {
    return this.rows("SELECT 1 FROM claims WHERE ticket_id = ? AND status = 'active'", id).length > 0;
  }

  private arrive(pos: Position, a: Arrival, recordId: number | null = null) {
    const id = pos.ticket_id;
    const g = this.c.graph(pos.repository_id, pos.course_id);
    const self = this;
    const decision = this.arrivalDecision(pos, g, a, recordId !== null, {
      get applied() { return self.applied(id, a.ref); }, get active() { return self.active(id); },
      get held() { return self.held(id); }, get syncAdmitted() { return self.c.admits(pos.repository_id, ARRIVAL_TYPE); },
    });
    switch (decision.kind) {
      case 'refused':
        if (!this.rows(`SELECT 1 FROM ticket_history WHERE ticket_id = ? AND kind = 'arrival-unapplied' AND json_extract(detail_json, '$.ref') = ?`, id, a.ref).length) {
          this.c.record(id, { kind: 'arrival-unapplied', leg: a.leg, detail: { ref: a.ref, station: pos.station, why: decision.why, attestation_id: recordId ?? undefined } });
        }
        break;
      case 'evidence': this.keep(id, a.ref, decision.evidence, decision.leg); break;
      case 'pending':
        this.c.store.exec(`INSERT INTO pending_fact_arrivals (ticket_id, ref, leg, reached, next_leg, found_at, attestation_id)
          VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`, id, a.ref, a.leg, a.reached, decision.next, this.c.now(), recordId);
        break;
      case 'apply':
        this.move(pos, g!, { leg: a.leg, reached: a.reached }, decision.next);
        this.c.record(id, { kind: 'fact-arrival', leg: a.leg, run: decision.count + 1, reached: a.reached, next_leg: decision.next,
          detail: { ref: a.ref, outside: true, attestation_id: recordId ?? undefined } });
        if (decision.terminal) {
          recordTicketClosure(this.c.store, id, a.reached, this.c.now());
          return a.reached;
        }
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

  private queueDecision(pos: Position, g: Graph, displaced: Displaced | undefined, facts: {
    held: () => boolean; claimHeld: () => boolean; unweighed: () => boolean; suspended: () => boolean; waiting: () => boolean;
  }) {
    const candidate = [...g.legs].find(([, l]) => l.reconciles && l.from.includes(pos.station));
    const leg = candidate?.[0];
    const alreadyQueued = leg != null && pos.next_leg === leg && displaced?.station === pos.station;
    const discard = displaced != null && !alreadyQueued;
    if (!leg) return { discard, reason: 'no-reconcile-leg' } as const;
    const exhausted = this.reconcileExhausted(pos.ticket_id, pos.course_id, leg, candidate?.[1].maxRuns ?? 0);
    if (alreadyQueued && exhausted && !facts.claimHeld()) return { discard, restore: leg } as const;
    const current = pos.next_leg == null ? undefined : g.legs.get(pos.next_leg);
    const reason = alreadyQueued ? 'already-queued' : exhausted ? 'exhausted' : !current ? 'no-displaceable-leg'
      : facts.held() ? 'held' : pos.handoff_url || current.person || current.arrives || current.reconciles
        || facts.suspended() || facts.waiting() ? 'protected-continuation' : !facts.unweighed() ? 'no-unweighed-evidence' : null;
    return reason == null ? { discard, queue: leg } as const : { discard, reason } as const;
  }

  private suspended(id: string, changedAt: number) {
    return this.rows("SELECT 1 FROM claims WHERE ticket_id = ? AND status = 'completed' AND end_reason LIKE 'suspended:%' AND ended_at >= ?", id, changedAt).length > 0;
  }

  private protectedWait(id: string, leg: string | null) {
    return this.rows("SELECT 1 FROM ticket_next_legs WHERE ticket_id = ? AND leg = ? AND waiting_on IN ('course-changed', 'exhausted', 'expired', 'routed')", id, leg).length > 0;
  }

  private reconcileExhausted(id: string, course: string, leg: string, max: number) {
    // The last charge can survive a refund while the original exhaustion no longer does.
    // Decisions predating runner attribution have no recorded policy and cannot be refunded.
    return this.runCapReached(id, leg, max) || this.rows(`SELECT 1 FROM events e ${LINEAGE} LEFT JOIN claims last ON last.id = e.claim_id
      WHERE e.kind = 'attempts-exhausted'
        AND json_extract(e.detail_json, '$.reconcile') = ? AND json_extract(e.detail_json, '$.course') = ?
        AND COALESCE(last.failed_attempt, 1) = 1
        AND (json_type(e.detail_json, '$.retry_policy') IS NULL OR (
          SELECT COUNT(*) FROM json_each(e.detail_json, '$.attempts') a JOIN claims c ON c.id = a.value
          WHERE c.failed_attempt = 1
        ) >= COALESCE(json_extract(e.detail_json, '$.retry_policy.max_failed'), ?)) LIMIT 1`, JSON.stringify(lineageOf(this.c.store, id)), leg, course, ATTEMPTS_HOLD_AT).length > 0;
  }

  queue(id: string) {
    const pos = this.position(id);
    const g = pos && this.c.graph(pos.repository_id, pos.course_id);
    if (!pos || !g) return;
    const sql = this.c.store;
    const plan = this.queueDecision(pos, g, this.displaced(id), {
      held: () => this.held(id), claimHeld: () => this.c.held(id), suspended: () => this.suspended(id, pos.changed_at),
      waiting: () => this.protectedWait(id, pos.next_leg),
      unweighed: () => this.rows('SELECT 1 FROM ticket_evidence WHERE ticket_id = ? AND weighed_at IS NULL LIMIT 1', id).length > 0,
    });
    if (plan.discard) sql.exec('DELETE FROM reconcile_displaced WHERE ticket_id = ?', id);
    if (plan.restore) this.restore(id, plan.restore, true);
    const leg = plan.queue;
    if (!leg) return;
    sql.exec('INSERT INTO reconcile_displaced VALUES (?, ?, ?, ?)', id, pos.next_leg, pos.station, this.c.now());
    sql.exec("UPDATE ticket_stations SET next_leg = ?, next_source = 'baton' WHERE ticket_id = ?", leg, id);
    this.projectRetry(pos, leg);
    this.setNext(id, leg);
    this.c.record(id, { kind: 'reconcile-queued', leg, next_leg: leg, detail: { displaced: pos.next_leg, station: pos.station } });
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

  private restoration(pos: Position, displaced: Displaced | undefined, leg: string, retriesExhausted: boolean) {
    if (pos.next_leg !== leg || displaced?.station !== pos.station) return undefined;
    const def = this.c.graph(pos.repository_id, pos.course_id)?.legs.get(leg);
    return def?.reconciles && (retriesExhausted || this.runCapReached(pos.ticket_id, leg, def.maxRuns ?? 0)) ? displaced : undefined;
  }

  restore(id: string, leg: string, retriesExhausted: boolean): boolean {
    const pos = this.position(id);
    const displaced = pos && this.restoration(pos, this.displaced(id), leg, retriesExhausted);
    if (!pos || !displaced) return false;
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
    }
    return true;
  }

  private pendingRows(repo?: string, ticket?: string): Pending[] {
    const only = ticket ? ' AND t.id = ?' : repo ? ' AND t.repository_id = ?' : '';
    const args = ticket ? [ticket] : repo ? [repo] : [];
    // B-236: an idle alarm needs one probe, without opening the window
    // query's temporary cursors. Unweighed evidence still runs below.
    const empty = !repo && !ticket && !this.rows('SELECT 1 FROM pending_fact_arrivals LIMIT 1').length;
    // Keep a ref's original queue position and prefer service candidates over a sync for that ref.
    return empty ? [] : this.rows<Pending>(`SELECT p.* FROM pending_fact_arrivals p CROSS JOIN tickets t ON t.id = p.ticket_id WHERE 1${only}
      ORDER BY MIN(p.found_at) OVER (PARTITION BY p.ticket_id, p.ref), p.ref, p.ticket_id, p.attestation_id IS NULL, p.found_at, p.attestation_id`, ...args);
  }

  private deferPending(a: Pending, held: () => boolean) {
    return held() || (a.attestation_id !== null && this.active(a.ticket_id));
  }

  /** Apply the same decisions to scratch position/evidence only, after the named lift. */
  projectPending(ticket: string, lift: boolean, now: number) {
    let pos = this.position(ticket);
    if (!pos) return null;
    const g = this.c.graph(pos.repository_id, pos.course_id);
    let displaced: Displaced | undefined = this.displaced(ticket);
    let changed = false;
    let terminal = false;
    const pending = [];
    const applied = new Set<string>();
    const evidence = new Map(this.rows<{ ref: string; kind: EvidenceKind; found_at: number }>(
      'SELECT ref, kind, found_at FROM ticket_evidence WHERE ticket_id = ? AND weighed_at IS NULL', ticket).map(e => [e.ref, e]));
    const held = () => this.c.held(ticket);
    for (const a of this.pendingRows(undefined, ticket)) {
      const decision: PendingDecision = !lift || this.deferPending(a, held) ? { kind: 'deferred' } : terminal ? { kind: 'closed' }
        : a.attestation_id != null && !this.liveServiceArrival(pos.repository_id, a.attestation_id, now)
          ? { kind: 'inactive-service-attestation' }
          : this.arrivalDecision(pos, g, a, a.attestation_id !== null, {
            applied: applied.has(a.ref) || this.applied(ticket, a.ref), active: this.active(ticket), held: held(), syncAdmitted: this.c.admits(pos.repository_id, ARRIVAL_TYPE),
          });
      pending.push({ ref: a.ref, leg: a.leg, reached: a.reached, found_at: a.found_at, attestation_id: a.attestation_id, decision });
      if (decision.kind === 'evidence' && !evidence.has(a.ref) && !this.rows('SELECT 1 FROM ticket_evidence WHERE ticket_id = ? AND ref = ?', ticket, a.ref).length) {
        evidence.set(a.ref, { ref: a.ref, kind: decision.evidence, found_at: now });
      }
      if (decision.kind !== 'apply') continue;
      applied.add(a.ref);
      pos = { ...pos, station: a.reached, next_leg: decision.next, next_source: 'baton', handoff_url: null, changed_at: now,
        path: JSON.stringify([...JSON.parse(pos.path) as Step[], { leg: a.leg, reached: a.reached }]) };
      displaced = undefined;
      changed = true;
      terminal = decision.terminal;
    }
    let reconcile: string | null = null;
    if (lift && g && !terminal && evidence.size) {
      const current = pos;
      const plan = this.queueDecision(current, g, displaced, {
        held, claimHeld: () => this.c.held(ticket), suspended: () => this.suspended(ticket, current.changed_at),
        waiting: () => !changed && this.protectedWait(ticket, current.next_leg), unweighed: () => true,
      });
      if (plan.discard) displaced = undefined;
      reconcile = plan.reason ?? (plan.restore ? 'restored' : 'queued');
      if (plan.restore) {
        const restore = this.restoration(current, displaced, plan.restore, true);
        if (restore) {
          pos = { ...current, next_leg: restore.leg, next_source: 'baton' };
          displaced = undefined;
          changed = true;
        }
      } else if (plan.queue) {
        displaced = { station: current.station, leg: current.next_leg! };
        pos = { ...current, next_leg: plan.queue, next_source: 'baton' };
        changed = true;
      }
    }
    const fallback = !terminal && pos.next_leg && g?.legs.get(pos.next_leg)?.reconciles && displaced?.station === pos.station ? displaced : null;
    return { station: pos.station, leg: terminal ? null : pos.next_leg, nextSource: pos.next_source, path: JSON.parse(pos.path) as Step[], terminal, changed,
      displaced: displaced ?? null, fallback, reconcile, pending, evidence: [...evidence.values()]
        .sort((a, b) => a.found_at - b.found_at || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0))
        .map(({ ref, kind }) => ({ ref, kind })) };
  }

  pending(repo?: string, ticket?: string) {
    for (const a of this.pendingRows(repo, ticket)) {
      if (this.deferPending(a, () => this.held(a.ticket_id))) continue;
      this.c.store.exec('DELETE FROM pending_fact_arrivals WHERE ticket_id = ? AND ref = ? AND COALESCE(attestation_id, 0) = ?',
        a.ticket_id, a.ref, a.attestation_id ?? 0);
      const pos = this.position(a.ticket_id);
      if (!pos) continue;
      if (a.attestation_id !== null && !this.liveServiceArrival(pos.repository_id, a.attestation_id)) continue;
      if (this.arrive(pos, a, a.attestation_id)) this.c.settleDeferredTerminal(a.ticket_id);
    }
    const only = ticket ? ' AND t.id = ?' : repo ? ' AND t.repository_id = ?' : '';
    const args = ticket ? [ticket] : repo ? [repo] : [];
    for (const { ticket_id } of this.rows<{ ticket_id: string }>(`SELECT DISTINCT e.ticket_id FROM ticket_evidence e CROSS JOIN tickets t ON t.id = e.ticket_id WHERE weighed_at IS NULL${only}`, ...args)) this.queue(ticket_id);
  }
}
