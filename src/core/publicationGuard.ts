// R-BTN-377, S-BTN-507. The caller must hold the transaction through its admission write.
import { BatonError } from './http';
import type { Store } from './ports';
import { bad, checkPublicationLineages, checkPublicationTarget } from './validate';

type Target = ReturnType<typeof checkPublicationTarget>;
export type PublicationScope = { targets: readonly Target[]; lineages: readonly string[] };
export type PublicationBlocker = 'publication-outstanding' | 'publication-scope-unknown';

export function publicationTargetParts(c: Target) {
  return [c.forge, c.host, c.repository, c.ref];
}

export function publicationResource(c: Target) {
  return JSON.stringify(publicationTargetParts(c));
}

/** Use only complete scope from an admitted binding. Null means unknown, not unrelated.
 * This read deliberately returns no arena, lineage, target or operation identifiers. SQL
 * failures propagate: an unreadable index is not evidence that the resource is free. */
function normalizedScope(scope: PublicationScope) {
  if (!Array.isArray(scope.targets) || scope.targets.length > 64) return bad('targets', 'must list at most 64 targets');
  const resources = Array.from(scope.targets, (target, i) => {
    if (!target || typeof target !== 'object') return bad(`targets[${i}]`, 'must be a target');
    return checkPublicationTarget(target, `targets[${i}]`);
  });
  // The publisher's own lineage is in addition to the binding's affected list.
  return { targets: resources, lineages: checkPublicationLineages(scope.lineages, 65) };
}

export function publicationBlocker(store: Pick<Store, 'exec'>, scope: PublicationScope | null): PublicationBlocker | null {
  if (scope === null) return 'publication-scope-unknown';
  const { targets, lineages } = normalizedScope(scope);
  const rows = store.exec(`SELECT 1 FROM publication_operations
    WHERE state = 'outstanding' AND resource IN (SELECT value FROM json_each(?))
    UNION ALL
    SELECT 1 FROM publication_lineages l JOIN publication_operations p USING (arena, lineage, operation_id)
    WHERE l.affected IN (SELECT value FROM json_each(?)) AND p.state = 'outstanding' LIMIT 1`,
  JSON.stringify(targets.map(publicationResource)), JSON.stringify(lineages)).toArray();
  return rows.length ? 'publication-outstanding' : null;
}

export function requirePublicationClear(store: Pick<Store, 'exec'>, scope: PublicationScope | null) {
  refusePublication(publicationBlocker(store, scope));
}

function refusePublication(blocker: PublicationBlocker | null) {
  if (blocker) throw new BatonError('conflict', blocker === 'publication-outstanding'
    ? 'an overlapping publication is outstanding' : 'publication scope is unknown', { blocker });
}

export function hasOutstandingPublication(store: Pick<Store, 'exec'>) {
  return !!store.exec("SELECT 1 FROM publication_operations WHERE state = 'outstanding' LIMIT 1").toArray().length;
}

/** Compatibility witness for the SQL write, not publication authority. Never escapes this
 * synchronous transaction. The database refuses older writers that omit it. */
export function withPublicationWriter<T>(store: Store, write: () => T): T {
  return store.transaction(() => {
    store.exec('INSERT INTO publication_writer (version) VALUES (1)');
    const result = write();
    store.exec('DELETE FROM publication_writer WHERE version = 1');
    return result;
  });
}

type Subject = 'ticket' | 'arena';

/** Internal ingress for a course's admitted scope, never a request or board field. A binding
 * cannot be replaced while a publisher could still use the old one. Unknown legacy work is
 * allowed only when there is no outstanding receipt. */
export function bindPublicationScope(store: Store, kind: Subject, subject: string, input: PublicationScope) {
  const normalized = normalizedScope(input);
  if (kind === 'ticket' && !normalized.lineages.length) return bad('lineages', 'must include the ticket lineage');
  const scope = JSON.stringify(normalized);
  store.transaction(() => {
    const old = store.exec<{ scope: string }>('SELECT scope FROM publication_scopes WHERE kind = ? AND subject = ?', kind, subject).toArray()[0];
    if (old?.scope === scope) return;
    if (old && (hasOutstandingPublication(store) || store.exec(`SELECT 1 FROM publication_operations WHERE state = 'prepared' LIMIT 1`).toArray().length)) {
      throw new BatonError('conflict', 'cannot change an admitted publication scope with a live receipt');
    }
    store.exec(`INSERT INTO publication_scopes (kind, subject, scope) VALUES (?, ?, ?)
      ON CONFLICT (kind, subject) DO UPDATE SET scope = excluded.scope`, kind, subject, scope);
  });
}

function boundScope(store: Pick<Store, 'exec'>, kind: Subject, subject: string): PublicationScope | null {
  const row = store.exec<{ scope: string }>('SELECT scope FROM publication_scopes WHERE kind = ? AND subject = ?', kind, subject).toArray()[0];
  return row ? JSON.parse(row.scope) as PublicationScope : null;
}

export function admissionBlocker(store: Pick<Store, 'exec'>, subject: string, kind: Subject = 'ticket') {
  if (!hasOutstandingPublication(store)) return null;
  return outstandingAdmissionBlocker(store, subject, kind);
}

export function outstandingAdmissionBlocker(store: Pick<Store, 'exec'>, subject: string, kind: Subject = 'ticket') {
  return publicationBlocker(store, boundScope(store, kind, subject));
}

export function requirePublicationAdmission(store: Pick<Store, 'exec'>, subject: string, kind?: Subject) {
  refusePublication(admissionBlocker(store, subject, kind));
}

/** Dispatch also loses to an incompatible holder or reservation admitted first. */
export function requireCompatiblePublicationWriters(store: Store, scope: PublicationScope, claim: number | null, reservation: string) {
  const targets = new Set(scope.targets.map(publicationResource));
  const lineages = new Set(scope.lineages);
  for (const { ticket_id } of store.exec<{ ticket_id: string }>(`SELECT ticket_id FROM claims
    WHERE (status = 'active' OR (status = 'reaped' AND fence_pending = 1)) AND id IS NOT ?
    UNION SELECT ticket_id FROM external_tickets WHERE reservation_id <> ?`, claim, reservation)) {
    const other = boundScope(store, 'ticket', ticket_id);
    if (!other) throw new BatonError('conflict', 'publication scope is unknown', { blocker: 'publication-scope-unknown' });
    if (other.targets.some(t => targets.has(publicationResource(t))) || other.lineages.some(l => lineages.has(l))) {
      throw new BatonError('conflict', 'an overlapping writer already holds an admission', { blocker: 'publication-writer-active' });
    }
  }
}
