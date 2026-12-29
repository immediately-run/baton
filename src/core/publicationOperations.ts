// R-BTN-377, S-BTN-468. Internal only: admission and settlement are not connected.
import { BatonError } from './http';
import { sha256HexSync } from './policy';
import type { Clock, Store } from './ports';
import { bad, checkPublicationActor, checkPublicationBinding, checkPublicationCandidate, checkPublicationId, checkPublicationScope } from './validate';

type Scope = ReturnType<typeof checkPublicationScope>;
type Key = Scope & { operation_id: string };
type Caller = Scope & { actor: string };
type Candidate = ReturnType<typeof checkPublicationCandidate>;
type Binding = ReturnType<typeof checkPublicationBinding>;
type Request = Binding & { actor: string; candidate: Candidate };
type State = 'prepared' | 'outstanding' | 'cancelled';
type Row = { request_json: string; resource: string; state: State; revision: number; prepared_at: number; changed_at: number };
type Operation = Key & Omit<Row, 'request_json'> & { request: Request };
type Action = 'read' | 'prepare' | 'dispatch' | 'cancel';

/** A server-owned check, run synchronously inside the operation's transaction. For prepare and
 * dispatch it must positively match the live actor, turn, reservation, resource, affected scope,
 * generation, expiry and policy/evidence revisions. It must not perform an external effect. */
type Authority = (store: Store, action: Action, context: { actor: string; operation: Operation; now: number }) => boolean;

function identity(key: Key) {
  return [key.tenant, key.arena, key.lineage, key.operation_id] as const;
}
const KEY = 'tenant = ? AND arena = ? AND lineage = ? AND operation_id = ?';

function target(c: Omit<Candidate, 'digest'>) {
  return [c.forge, c.host, c.repository, c.ref];
}

export function publicationDigest(c: Omit<Candidate, 'digest'>): string {
  return sha256HexSync(JSON.stringify([...target(c), c.base, c.head, c.commit, c.tree]));
}

function view(key: Key, row: Row): Operation {
  const { request_json, ...state } = row;
  return { ...key, ...state, request: JSON.parse(request_json) };
}

/** The operation key is also suitable for a later outbox entry. Scope comes from authenticated
 * state: arena is an incarnation, and lineage is tenant-unique and survives renumbering. Neither
 * is a display ID. Dispatch must own the outer transaction; never send inside a Store transaction. */
export class PublicationOperations {
  constructor(private store: Store, private now: Clock, private authority?: Authority) {}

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
      const row = { resource, request_json, state: 'prepared', revision: 1, prepared_at: now, changed_at: now } as const;
      this.require('prepare', actor, view(key, row), now);
      if (now >= b.expires_at) throw new BatonError('conflict', 'publication turn expired');
      this.requireUnoccupied(key.tenant, resource, affected);
      this.store.exec(`INSERT INTO publication_operations
        (tenant, arena, lineage, operation_id, resource, request_json, state, revision, prepared_at, changed_at)
        VALUES (?, ?, ?, ?, ?, ?, 'prepared', 1, ?, ?)`, ...identity(key), resource, request_json, now, now);
      for (const lineage of affected) this.store.exec(`INSERT INTO publication_lineages
        (tenant, arena, lineage, operation_id, affected) VALUES (?, ?, ?, ?, ?)`, ...identity(key), lineage);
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
        return { granted: false, operation: row.state === 'prepared' ? this.transition(operation, 'cancelled', now) : operation };
      }
      if (actor !== operation.request.actor) throw new BatonError('forbidden', 'publication actor changed');
      this.require('dispatch', actor, operation, now);
      this.requireUnoccupied(operation.tenant, row.resource, operation.request.affected);
      return { granted: true, operation: this.transition(operation, 'outstanding', now) };
    });
  }

  cancel(caller: Caller, id: unknown): Operation {
    return this.access(caller, id, (operation, row, actor, now) => {
      this.require(row.state === 'prepared' ? 'cancel' : 'read', actor, operation, now);
      return row.state === 'prepared' ? this.transition(operation, 'cancelled', now) : operation;
    });
  }

  private key(caller: Caller, id: unknown): Key {
    return { ...checkPublicationScope(caller), operation_id: checkPublicationId(id) };
  }

  private find(key: Key): Row | undefined {
    return this.store.exec<Row>(`SELECT resource, request_json, state, revision, prepared_at, changed_at
      FROM publication_operations WHERE ${KEY}`, ...identity(key)).toArray()[0];
  }

  private access<T>(caller: Caller, id: unknown, fn: (op: Operation, row: Row, actor: string, now: number) => T): T {
    const key = this.key(caller, id);
    const actor = checkPublicationActor(caller.actor);
    return this.store.transaction(() => {
      const row = this.find(key);
      if (!row) throw new BatonError('not-found', 'publication operation not found');
      return fn(view(key, row), row, actor, this.now());
    });
  }

  private require(action: Action, actor: string, operation: Operation, now: number) {
    if (this.authority?.(this.store, action, { actor, operation, now }) !== true)
      throw new BatonError('forbidden', 'publication operation not authorized');
  }

  private requireUnoccupied(tenant: string, resource: string, affected: string[]) {
    if (this.store.exec(`SELECT 1 FROM publication_operations WHERE tenant = ? AND resource = ? AND state = 'outstanding'
      UNION ALL
      SELECT 1 FROM publication_lineages l JOIN publication_operations p USING (tenant, arena, lineage, operation_id)
      WHERE l.tenant = ? AND l.affected IN (SELECT value FROM json_each(?)) AND p.state = 'outstanding' LIMIT 1`,
    tenant, resource, tenant, JSON.stringify(affected)).toArray().length) {
      throw new BatonError('conflict', 'an overlapping publication is outstanding');
    }
  }

  private transition(operation: Operation, state: 'outstanding' | 'cancelled', now: number): Operation {
    const { revision, changed_at } = this.store.exec<{ revision: number; changed_at: number }>(`UPDATE publication_operations
      SET state = ?, revision = revision + 1, changed_at = ? WHERE ${KEY} AND state = 'prepared' AND revision = ?
      RETURNING revision, changed_at`, state, now, ...identity(operation), operation.revision).one();
    return { ...operation, state, revision, changed_at };
  }
}
