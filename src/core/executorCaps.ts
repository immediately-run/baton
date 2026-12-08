// executorCaps.ts — which of a runner's holdings count in a repository (BATON_SPEC §5.6 R-BTN-121,
// §8.3 R-BTN-107; B-429): a capability of a type a course declares `"from": "executor"` is the
// executor's to state, so one the runner merely declares, or its grant names, is no holding there.
// Core compares type names and reads none of them.
import type { Store } from './ports';

/** The types a course file declares `"from": "executor"`, from the file as posted. */
export function executorTypesOf(json: unknown): string[] {
  const types = (json as { capability_types?: unknown } | null | undefined)?.capability_types;
  if (typeof types !== 'object' || types === null || Array.isArray(types)) return [];
  return Object.entries(types).filter(([, def]) => (def as { from?: unknown } | null)?.from === 'executor').map(([type]) => type).sort();
}

/** The types any of a repository's courses declares `"from": "executor"`. */
export function executorTypes(store: Pick<Store, 'exec'>, repository: string): Set<string> {
  return new Set(store.exec<{ executor_types: string }>('SELECT executor_types FROM courses WHERE repository_id = ?', repository)
    .toArray().flatMap((r) => JSON.parse(r.executor_types) as string[]));
}

/** The holdings among `holdings` that do not count where `types` come from the executor. */
export function uncounted(holdings: Iterable<string>, provided: ReadonlySet<string>, types: ReadonlySet<string>): Set<string> {
  return new Set(types.size ? [...holdings].filter((c) => !provided.has(c) && types.has(c.split(':')[0])) : []);
}
