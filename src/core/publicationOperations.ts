// R-BTN-377, S-BTN-479. Internal only; evidence verification belongs to the resolver.
import { BatonError } from './http';
import { sha256HexSync } from './policy';
import type { Clock, Store } from './ports';
import { publicationResource, publicationTargetParts, requireCompatiblePublicationWriters, requirePublicationClear, withPublicationWriter } from './publicationGuard';
import { bad, checkPublicationActor, checkPublicationBinding, checkPublicationCandidate, checkPublicationId, checkPublicationScope } from './validate';

export const PUBLICATION_OPERATIONS_MIGRATION = 223;
export const PUBLICATION_ADMISSION_MIGRATION = 229;

type Scope = ReturnType<typeof checkPublicationScope>;
type Key = Scope & { operation_id: string };
type Caller = Scope & { actor: string };
type Candidate = ReturnType<typeof checkPublicationCandidate>;
type Binding = ReturnType<typeof checkPublicationBinding>;
type Request = Binding & { actor: string; candidate: Candidate };
type State = 'prepared' | 'outstanding' | 'cancelled';
type Row = { request_json: string; resource: string; state: State; revision: number; prepared_at: number; changed_at: number; settled_at: number | null };
type Operation = Key & Omit<Row, 'request_json' | 'state'> & { state: State | 'settled'; request: Request };
type Action = 'read' | 'prepare' | 'dispatch' | 'cancel' | 'settle';

/** A server-owned check, run synchronously inside the operation's transaction. For prepare and
 * dispatch it must positively match the live actor, turn, reservation, resource, affected scope,
 * generation, expiry and policy/evidence revisions. It must not perform an external effect. */
export type PublicationAuthority = (store: Store, action: Action, context: { actor: string; operation: Operation; now: number }) => boolean;

function identity(key: Key) {
  return [key.arena, key.lineage, key.operation_id] as const;
}
const KEY = 'arena = ? AND lineage = ? AND operation_id = ?';

export function publicationDigest(c: Omit<Candidate, 'digest'>): string {
  return sha256HexSync(JSON.stringify([...publicationTargetParts(c), c.base, c.head, c.commit, c.tree]));
}

function view(key: Key, row: Row): Operation {
  const { request_json, ...state } = row;
  return { ...key, ...state, state: state.settled_at === null ? state.state : 'settled', request: JSON.parse(request_json) };
}

/** The operation key is also suitable for a later outbox entry. Scope comes from authenticated
 * state: arena is an incarnation, and lineage is unique in this Baton and survives renumbering. Neither
 * is a display ID. Dispatch must own the outer transaction; never send inside a Store transaction. */
export class PublicationOperations {
  constructor(private store: Store, private now: Clock, private authority?: PublicationAuthority, private released?: () => void) {}

  prepare(caller: Caller, id: unknown, candidate: unknown, binding: unknown): Operation {
    const key = this.key(caller, id);
    const actor = checkPublicationActor(caller.actor);
    const c = checkPublicationCandidate(candidate);
    if (publicationDigest(c) !== c.digest) return bad('candidate.digest', 'does not match the candidate');
    const b = checkPublicationBinding(binding);
    const affected = [...new Set([key.lineage, ...b.affected])].sort();
    const request_json = JSON.stringify({ ...b, affected, candidate: c, actor } satisfies Request);
    const resource = publicationResource(c);

    return this.store.transaction(() => {
      const now = this.now();
      const existing = this.find(key);
      if (existing) {
        const operation = view(key, existing);
        this.require('read', actor, operation, now);
        if (existing.request_json !== request_json) throw new BatonError('conflict', 'operation ID already binds different inputs');
        return operation;
      }
      const row = { resource, request_json, state: 'prepared', revision: 1, prepared_at: now, changed_at: now, settled_at: null } as const;
      this.require('prepare', actor, view(key, row), now);
      if (now >= b.expires_at) throw new BatonError('conflict', 'publication turn expired');
      requirePublicationClear(this.store, { targets: [c], lineages: affected });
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
    return this.access(caller, id, (operation, _row, actor, now) => {
      if (operation.state !== 'prepared' || now >= operation.request.expires_at) {
        this.require('read', actor, operation, now);
        return { granted: false, operation: operation.state === 'prepared' ? this.transition(operation, 'cancelled', now) : operation };
      }
      if (actor !== operation.request.actor) throw new BatonError('forbidden', 'publication actor changed');
      this.require('dispatch', actor, operation, now);
      const { candidate, affected, turn, reservation } = operation.request;
      const scope = { targets: [candidate], lineages: affected };
      requirePublicationClear(this.store, scope);
      requireCompatiblePublicationWriters(this.store, scope, turn.kind === 'run' ? turn.claim : null, reservation);
      return { granted: true, operation: withPublicationWriter(this.store, () => this.transition(operation, 'outstanding', now)) };
    }, { outermost: true });
  }

  cancel(caller: Caller, id: unknown): Operation {
    return this.access(caller, id, (operation, row, actor, now) => {
      this.require(row.state === 'prepared' ? 'cancel' : 'read', actor, operation, now);
      return row.state === 'prepared' ? this.transition(operation, 'cancelled', now) : operation;
    });
  }

  /** Called by a server-owned resolver only after it has verified the terminal outcome. */
  settle(caller: Caller, id: unknown, expected: number): Operation {
    return this.access(caller, id, (operation, _row, actor, now) => {
      this.require('settle', actor, operation, now);
      if (operation.state === 'settled' && operation.revision === expected + 1) return operation;
      if (operation.state !== 'outstanding' || operation.revision !== expected) {
        throw new BatonError('conflict', 'outstanding publication revision changed');
      }
      this.store.exec(`UPDATE publication_operations SET state = 'cancelled', settled_at = ?, changed_at = ?, revision = revision + 1 WHERE ${KEY}`,
        now, now, ...identity(operation));
      this.released?.();
      return { ...operation, state: 'settled', settled_at: now, changed_at: now, revision: expected + 1 };
    });
  }

  private key(caller: Caller, id: unknown): Key {
    return { ...checkPublicationScope(caller), operation_id: checkPublicationId(id) };
  }

  private find(key: Key): Row | undefined {
    return this.store.exec<Row>(`SELECT resource, request_json, state, revision, prepared_at, changed_at, settled_at
      FROM publication_operations WHERE ${KEY}`, ...identity(key)).toArray()[0];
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

  private transition(operation: Operation, state: 'outstanding' | 'cancelled', now: number): Operation {
    const { revision, changed_at } = this.store.exec<{ revision: number; changed_at: number }>(`UPDATE publication_operations
      SET state = ?, revision = revision + 1, changed_at = ? WHERE ${KEY} AND state = 'prepared' AND revision = ?
      RETURNING revision, changed_at`, state, now, ...identity(operation), operation.revision).one();
    return { ...operation, state, revision, changed_at };
  }
}
