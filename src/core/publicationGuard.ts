// R-BTN-377, S-BTN-507. The caller must hold the transaction through its admission write.
import { BatonError } from './http';
import type { Store } from './ports';
import { bad, checkPublicationLineages, checkPublicationTarget } from './validate';

type Target = ReturnType<typeof checkPublicationTarget>;
export type PublicationScope = { targets: readonly Target[]; lineages: readonly string[] };

export function publicationTargetParts(c: Target) {
  return [c.forge, c.host, c.repository, c.ref];
}

export function publicationResource(c: Target) {
  return JSON.stringify(publicationTargetParts(c));
}

/** Use only complete scope from an admitted binding. Null means unknown, not unrelated.
 * This read deliberately returns no arena, lineage, target or operation identifiers. SQL
 * failures propagate: an unreadable index is not evidence that the resource is free. */
export function publicationBlocker(store: Pick<Store, 'exec'>, scope: PublicationScope | null) {
  if (scope === null) return 'publication-scope-unknown';
  if (!Array.isArray(scope.targets) || scope.targets.length > 64) return bad('targets', 'must list at most 64 targets');
  const resources = Array.from(scope.targets, (target, i) => {
    if (!target || typeof target !== 'object') return bad(`targets[${i}]`, 'must be a target');
    return publicationResource(checkPublicationTarget(target, `targets[${i}]`));
  });
  // The publisher's own lineage is in addition to the binding's affected list.
  const affected = checkPublicationLineages(scope.lineages, 65);
  const rows = store.exec(`SELECT 1 FROM publication_operations
    WHERE state = 'outstanding' AND resource IN (SELECT value FROM json_each(?))
    UNION ALL
    SELECT 1 FROM publication_lineages l JOIN publication_operations p USING (arena, lineage, operation_id)
    WHERE l.affected IN (SELECT value FROM json_each(?)) AND p.state = 'outstanding' LIMIT 1`,
  JSON.stringify(resources), JSON.stringify(affected)).toArray();
  return rows.length ? 'publication-outstanding' : null;
}

export function requirePublicationClear(store: Pick<Store, 'exec'>, scope: PublicationScope | null) {
  const blocker = publicationBlocker(store, scope);
  if (blocker) throw new BatonError('conflict', blocker === 'publication-outstanding'
    ? 'an overlapping publication is outstanding' : 'publication scope is unknown', { blocker });
}
