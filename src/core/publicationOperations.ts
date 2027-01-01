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
  // Transactional handoff to ordinary arrival processing; no network or other external effects.
  arrive: (operation: Operation, reader: string, evidenceRef: string) => void;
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

  dispatch(caller: Caller, id: unknown): { granted: boolean; operation: Operation } {
    return this.access(caller, id, (operation, row, actor, now) => {
      if (row.state !== 'prepared' || now >= operation.request.expires_at) {
        this.require('read', actor, operation, now);
        return { granted: false, operation: row.state === 'prepared' ? this.retire(operation, now) : operation };
      }
      if (actor !== operation.request.actor) throw new BatonError('forbidden', 'publication actor changed');
      this.require('dispatch', actor, operation, now);
      this.requireUnoccupied(row.resource, operation.request.affected);
      const supplied = this.recovery?.coverage(this.store, operation, now);
      if (!supplied) throw new BatonError('conflict', 'publication responder coverage is missing');
      const { repository, responder, deadline } = checkPublicationCoverage(supplied);
      if (deadline <= now) throw new BatonError('conflict', 'publication response deadline expired');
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
      const result = observation.result;
      const disposition = result === 'delivered' ? 'delivered' : result === 'rejected' || result === 'cancelled-before-send' ? 'rejected' : null;
      if (row.disposition === 'frozen' || (row.disposition && (disposition === row.disposition || (!disposition && result !== 'conflicting-evidence')))) return operation;
      if (expected !== row.revision) throw new BatonError('conflict', 'publication revision changed');
      const last = this.store.exec<{ observed_at: number }>(`SELECT observed_at FROM publication_observations WHERE ${KEY}
        ORDER BY revision DESC LIMIT 1`, ...identity(operation)).toArray()[0];
      if (observation.observed_at < Math.max(row.dispatched_at ?? row.changed_at, now - FRESH_MS, last?.observed_at ?? 0) || observation.observed_at > now)
        throw new BatonError('conflict', 'publication evidence is not fresh');

      const conflict = result === 'conflicting-evidence' || !!(row.disposition && disposition);
      if (!conflict && !disposition && (row.next_check === null || now < row.next_check)) return operation;
      const state = conflict ? 'frozen' : disposition;
      const checks = row.checks + (state === null ? 1 : 0);
      const next = state === null && checks < MAX_CHECKS ? now + Math.min(FIRST_CHECK_MS * 2 ** (checks - 1), MAX_CHECK_MS) : null;
      const evidenceRef = observation.evidence_ref;
      this.store.exec(`INSERT INTO publication_observations (arena, lineage, operation_id, revision, actor, reader,
        observed_at, recorded_at, result, evidence_ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ...identity(operation), expected + 1, actor, observer, observation.observed_at, now, result, evidenceRef);
      this.store.exec(`UPDATE publication_operations SET disposition = ?, checks = ?, next_check = ?, revision = revision + 1,
        changed_at = ?, escalated = CASE WHEN ? THEN 1 ELSE escalated END WHERE ${KEY} AND revision = ?`,
      state, checks, next, now, Number(conflict), ...identity(operation), expected);
      const updated = this.current(operation);
      if (state === 'delivered') {
        if (!this.recovery) throw new BatonError('conflict', 'publication arrival binding is missing');
        this.recovery.arrive(updated, observer, evidenceRef);
      }
      if (updated.recovery_repository !== null) {
        if (conflict) publicationNotice(this.store, now, updated, 'conflicting-evidence');
        else if (state) closeCoreNotice(this.store, now, updated.recovery_repository, PUBLICATION_RECOVERY_NOTICE, publicationNoticeRef(updated));
      }
      return updated;
    });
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
