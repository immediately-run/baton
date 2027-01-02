// R-BTN-377 and R-BTN-381. Internal write boundary; no forge calls here.
import { BatonError } from './http';
import { sha256HexSync } from './policy';
import type { Clock, Store } from './ports';
import { bad, checkPublicationActor, checkPublicationBinding, checkPublicationCandidate, checkPublicationCoverage,
  checkPublicationId, checkPublicationObservation, checkPublicationRevision, checkPublicationScope } from './validate';
import { PUBLICATION_RECOVERY_NOTICE, publicationNotice, publicationNoticeRef } from './publicationNotices';
import { closeCoreNotice } from './conditions';

export const PUBLICATION_OPERATIONS_MIGRATION = 223;
export const PUBLICATION_READBACK_MIGRATION = 228;
const FIRST_CHECK_MS = 5_000;
const MAX_CHECK_MS = 300_000;
const MAX_CHECKS = 12;
const FRESH_MS = 60_000;

type Scope = ReturnType<typeof checkPublicationScope>;
type Key = Scope & { operation_id: string };
type Caller = Scope & { actor: string };
type Candidate = ReturnType<typeof checkPublicationCandidate>;
type Binding = ReturnType<typeof checkPublicationBinding>;
type Request = Binding & { actor: string; candidate: Candidate };
type State = 'prepared' | 'outstanding' | 'cancelled';
type Disposition = 'delivered' | 'rejected' | 'frozen';
type Row = { request_json: string; resource: string; state: State; revision: number; prepared_at: number; changed_at: number;
  disposition: Disposition | null; recovery_repository: string | null; responder: string | null; deadline: number | null;
  dispatched_at: number | null; next_check: number | null; checks: number; escalated: number; reply_lost: number };
export type PublicationOperation = Key & Omit<Row, 'request_json' | 'state'> & { state: State | Disposition; request: Request };
type Operation = PublicationOperation;
type Action = 'read' | 'prepare' | 'dispatch' | 'cancel' | 'observe' | 'resolve';
type Coverage = ReturnType<typeof checkPublicationCoverage>;
type Observation = ReturnType<typeof checkPublicationObservation>;

/** A server-owned check, run synchronously inside the operation's transaction. For prepare and
 * dispatch it must positively match the live actor, turn, reservation, resource, affected scope,
 * generation, expiry and policy/evidence revisions. It must not perform an external effect. */
type Authority = (store: Store, action: Action, context: { actor: string; operation: Operation; now: number }) => boolean;
export type PublicationRecoveryBinding = {
  // Server-owned, transaction-local. Return coverage only for a currently authorized responder.
  coverage: (store: Store, operation: Operation, now: number) => Coverage | null;
  // Synchronously register the deadline with the running core before the grant commits.
  trackDeadline: (deadline: number) => void;
  // Use an independently admitted service writer. False or invalid-params means the handoff was refused.
  arrive: (operation: Operation, evidenceRef: string) => boolean;
};

function identity(key: Key) {
  return [key.arena, key.lineage, key.operation_id] as const;
}
const KEY = 'arena = ? AND lineage = ? AND operation_id = ?';

function target(c: Omit<Candidate, 'digest'>) {
  return [c.forge, c.host, c.repository, c.ref];
}

export function publicationDigest(c: Omit<Candidate, 'digest'>): string {
  return sha256HexSync(JSON.stringify([...target(c), c.base, c.head, c.commit, c.tree]));
}

function view({ arena, lineage, operation_id }: Key, row: Row): Operation {
  const { request_json, ...state } = row;
  return { ...state, arena, lineage, operation_id, state: row.disposition ?? row.state, request: JSON.parse(request_json) };
}

/** The operation key is also suitable for a later outbox entry. Scope comes from authenticated
 * state: arena is an incarnation, and lineage is unique in this Baton and survives renumbering. Neither
 * is a display ID. Dispatch must own the outer transaction; never send inside a Store transaction. */
export class PublicationOperations {
  constructor(private store: Store, private now: Clock, private authority?: Authority, private recovery?: PublicationRecoveryBinding) {}

  prepare(caller: Caller, id: unknown, candidate: unknown, binding: unknown): Operation {
    const key = this.key(caller, id);
    const actor = checkPublicationActor(caller.actor);
    const c = checkPublicationCandidate(candidate);
    if (publicationDigest(c) !== c.digest) return bad('candidate.digest', 'does not match the candidate');
    const b = checkPublicationBinding(binding);
    const affected = [...new Set([key.lineage, ...b.affected])].sort();
    const request_json = JSON.stringify({ ...b, affected, candidate: c, actor } satisfies Request);
    const resource = JSON.stringify(target(c));

    return this.store.transaction(() => {
      const now = this.now();
      const existing = this.find(key);
      if (existing) {
        const operation = view(key, existing);
        this.require('read', actor, operation, now);
        if (existing.request_json !== request_json) throw new BatonError('conflict', 'operation ID already binds different inputs');
        return operation;
      }
      const row = { resource, request_json, state: 'prepared', revision: 1, prepared_at: now, changed_at: now,
        disposition: null, recovery_repository: null, responder: null, deadline: null, dispatched_at: null,
        next_check: null, checks: 0, escalated: 0, reply_lost: 0 } as const;
      this.require('prepare', actor, view(key, row), now);
      if (now >= b.expires_at) throw new BatonError('conflict', 'publication turn expired');
      this.requireUnoccupied(resource, affected);
      this.store.exec(`INSERT INTO publication_operations
        (arena, lineage, operation_id, resource, request_json, state, revision, prepared_at, changed_at)
        VALUES (?, ?, ?, ?, ?, 'prepared', 1, ?, ?)`, ...identity(key), resource, request_json, now, now);
      for (const lineage of affected) this.store.exec(`INSERT INTO publication_lineages
        (arena, lineage, operation_id, affected) VALUES (?, ?, ?, ?)`, ...identity(key), lineage);
      return view(key, row);
    });
  }

  read(caller: Caller, id: unknown): Operation {
    return this.access(caller, id, (operation, _row, actor, now) => {
      this.require('read', actor, operation, now);
      return operation;
    });
  }

  /** One outstanding operation can occupy this lineage. No cross-lineage scans or forge reads. */
  due(caller: Caller): Operation | null {
    const scope = checkPublicationScope(caller);
    const actor = checkPublicationActor(caller.actor);
    return this.store.transaction(() => {
      const now = this.now();
      const row = this.store.exec<Row & { operation_id: string }>(`SELECT * FROM publication_operations
        WHERE arena = ? AND lineage = ? AND state = 'outstanding' AND disposition IS NULL AND next_check <= ?
        ORDER BY next_check, operation_id LIMIT 1`, scope.arena, scope.lineage, now).toArray()[0];
      if (!row) return null;
      const operation = view({ ...scope, operation_id: row.operation_id }, row);
      this.require('observe', actor, operation, now);
      return operation;
    });
  }

  dispatch(caller: Caller, id: unknown): { granted: boolean; operation: Operation } {
    return this.access(caller, id, (operation, row, actor, now) => {
      if (row.state !== 'prepared' || now >= operation.request.expires_at) {
        this.require('read', actor, operation, now);
        return { granted: false, operation: row.state === 'prepared' ? this.retire(operation, now) : operation };
      }
      if (actor !== operation.request.actor) throw new BatonError('forbidden', 'publication actor changed');
      this.require('dispatch', actor, operation, now);
      this.requireUnoccupied(row.resource, operation.request.affected);
      const recovery = this.recovery;
      const supplied = recovery?.coverage(this.store, operation, now);
      if (!recovery || !supplied) throw new BatonError('conflict', 'publication responder coverage is missing');
      const { repository, responder, deadline } = checkPublicationCoverage(supplied);
      if (deadline <= now) throw new BatonError('conflict', 'publication response deadline expired');
      recovery.trackDeadline(deadline);
      // The recovery pager uses the notice ref so its cursor never carries the internal identity.
      this.store.exec(`UPDATE publication_operations SET state = 'outstanding', revision = revision + 1, changed_at = ?,
        recovery_repository = ?, recovery_ref = ?, responder = ?, deadline = ?, dispatched_at = ?, next_check = ?
        WHERE ${KEY}`, now, repository, publicationNoticeRef(operation), responder, deadline, now,
      Math.min(deadline, now + FIRST_CHECK_MS), ...identity(operation));
      return { granted: true, operation: this.current(operation) };
    }, { outermost: true });
  }

  cancel(caller: Caller, id: unknown): Operation {
    return this.access(caller, id, (operation, row, actor, now) => {
      this.require(row.state === 'prepared' ? 'cancel' : 'read', actor, operation, now);
      return row.state === 'prepared' ? this.retire(operation, now) : operation;
    });
  }

  replyLost(caller: Caller, id: unknown): Operation {
    return this.access(caller, id, (operation, row, actor, now) => {
      this.require('read', actor, operation, now);
      if (actor !== operation.request.actor) throw new BatonError('forbidden', 'only the publisher can report reply loss');
      if (operation.state === 'outstanding' && !row.reply_lost) {
        this.store.exec(`UPDATE publication_operations SET reply_lost = 1,
          next_check = CASE WHEN checks = 0 THEN ? ELSE next_check END WHERE ${KEY}`, now, ...identity(operation));
        return this.current(operation);
      }
      return operation;
    });
  }

  /** Both principals come from the trusted adapter, never from the attestation body. */
  resolve(caller: Caller, reader: string, id: unknown, revision: unknown, evidence: unknown): Operation {
    const observer = checkPublicationActor(reader);
    const expected = checkPublicationRevision(revision);
    const observation = checkPublicationObservation(evidence);
    return this.access(caller, id, (operation, row, actor, now) => {
      this.require('observe', observer, operation, now);
      this.require('resolve', actor, operation, now);
      if (identity(observation).some((part, i) => part !== identity(operation)[i]) || observation.digest !== operation.request.candidate.digest)
        throw new BatonError('conflict', 'publication evidence has a different scope');
      if (row.state !== 'outstanding') throw new BatonError('conflict', 'publication was not dispatched');
      if (expected < 2 || expected > row.revision) throw new BatonError('conflict', 'publication revision changed');
      if (row.disposition === 'frozen' || this.store.exec(`SELECT 1 FROM publication_observations
        WHERE ${KEY} AND attempt_id = ?`, ...identity(operation), observation.attempt_id).toArray().length) return operation;
      const { observed_at, accepted_ref, fenced_ref, exact_history, evidence_ref, attempt_id } = observation;
      if (observed_at < Math.max(row.dispatched_at ?? row.changed_at, now - FRESH_MS) || observed_at > now)
        throw new BatonError('conflict', 'publication evidence is not fresh');
      const prior = this.store.exec<{ accepted: number | null; fenced: number | null; exact: number | null; latest: number | null }>(`
        SELECT MAX(accepted_ref IS NOT NULL) AS accepted, MAX(fenced_ref IS NOT NULL) AS fenced,
          MAX(exact_history) AS exact, MAX(observed_at) AS latest FROM publication_observations WHERE ${KEY}`,
      ...identity(operation)).one();
      const conflict = observation.result === 'conflicting-evidence' ||
        !!((accepted_ref || exact_history || prior.accepted || prior.exact) && (fenced_ref || prior.fenced));
      const addsFact = !!((accepted_ref && !prior.accepted) || (fenced_ref && !prior.fenced) || (exact_history && !prior.exact));
      // A losing read can add safety facts or freeze, but cannot settle or spend retry budget.
      const currentRead = expected === row.revision && observed_at >= (prior.latest ?? 0);
      const due = row.next_check !== null && observed_at >= row.next_check;
      let state: Disposition | null = conflict ? 'frozen' : row.disposition;
      let result: string = observation.result;
      let retry = false;
      if (!conflict && !state && currentRead) {
        if (result === 'delivered') {
          if (this.tryArrival(operation, evidence_ref)) state = 'delivered';
          else result = 'arrival-unavailable';
        } else if (result === 'rejected' || result === 'cancelled-before-send') state = 'rejected';
        retry = !state && due;
      }
      if (!conflict && state === row.disposition && !addsFact && !retry) return operation;
      if (conflict) result = 'conflicting-evidence';
      const checks = row.checks + Number(retry);
      const next = state || (retry && checks >= MAX_CHECKS) ? null : retry
        ? now + Math.min(FIRST_CHECK_MS * 2 ** (checks - 1), MAX_CHECK_MS) : row.next_check;
      this.store.exec(`INSERT INTO publication_observations (arena, lineage, operation_id, revision, actor, reader,
        observed_at, recorded_at, result, evidence_ref, attempt_id, accepted_ref, fenced_ref, exact_history)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ...identity(operation), row.revision + 1, actor, observer, observed_at, now, result, evidence_ref,
      attempt_id, accepted_ref, fenced_ref, Number(exact_history));
      this.store.exec(`UPDATE publication_operations SET disposition = ?, checks = ?, next_check = ?, revision = revision + 1,
        changed_at = ?, escalated = CASE WHEN ? THEN 1 ELSE escalated END WHERE ${KEY} AND revision = ?`,
      state, checks, next, now, Number(conflict), ...identity(operation), row.revision);
      const updated = this.current(operation);
      if (updated.recovery_repository !== null) {
        if (conflict) publicationNotice(this.store, now, updated, 'conflicting-evidence');
        else if (state) closeCoreNotice(this.store, now, updated.recovery_repository, PUBLICATION_RECOVERY_NOTICE, publicationNoticeRef(updated));
      }
      return updated;
    });
  }

  private tryArrival(operation: Operation, evidenceRef: string): boolean {
    const recovery = this.recovery;
    if (!recovery) return false;
    try {
      // Roll back a refused handoff, not the verified facts. A successful handoff still
      // commits only with the outer settlement transaction.
      return this.store.transaction(() => recovery.arrive(operation, evidenceRef));
    } catch (error) {
      if (error instanceof BatonError && error.code === 'invalid-params') return false;
      throw error;
    }
  }

  private key(caller: Caller, id: unknown): Key {
    return { ...checkPublicationScope(caller), operation_id: checkPublicationId(id) };
  }

  private find(key: Key): Row | undefined {
    return this.store.exec<Row>(`SELECT * FROM publication_operations WHERE ${KEY}`, ...identity(key)).toArray()[0];
  }

  private current(key: Key) {
    return view(key, this.find(key)!);
  }

  private access<T>(caller: Caller, id: unknown, fn: (op: Operation, row: Row, actor: string, now: number) => T,
    options?: { outermost?: boolean }): T {
    const key = this.key(caller, id);
    const actor = checkPublicationActor(caller.actor);
    return this.store.transaction(() => {
      const row = this.find(key);
      if (!row) throw new BatonError('not-found', 'publication operation not found');
      return fn(view(key, row), row, actor, this.now());
    }, options);
  }

  private require(action: Action, actor: string, operation: Operation, now: number) {
    if (this.authority?.(this.store, action, { actor, operation, now }) !== true)
      throw new BatonError('forbidden', 'publication operation not authorized');
  }

  private requireUnoccupied(resource: string, affected: string[]) {
    const unresolved = `state = 'outstanding' AND (disposition IS NULL OR disposition = 'frozen')`;
    if (this.store.exec(`SELECT 1 FROM publication_operations WHERE resource = ? AND ${unresolved}
      UNION ALL
      SELECT 1 FROM publication_lineages l JOIN publication_operations p USING (arena, lineage, operation_id)
      WHERE l.affected IN (SELECT value FROM json_each(?)) AND ${unresolved} LIMIT 1`,
    resource, JSON.stringify(affected)).toArray().length) {
      throw new BatonError('conflict', 'an overlapping publication is outstanding');
    }
  }

  private retire(operation: Operation, now: number): Operation {
    const { revision, changed_at } = this.store.exec<{ revision: number; changed_at: number }>(`UPDATE publication_operations
      SET state = 'cancelled', revision = revision + 1, changed_at = ? WHERE ${KEY} AND state = 'prepared' AND revision = ?
      RETURNING revision, changed_at`, now, ...identity(operation), operation.revision).one();
    return { ...operation, state: 'cancelled', revision, changed_at };
  }
}
