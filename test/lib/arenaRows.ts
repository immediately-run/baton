// arenaRows.ts — named writes to the arena tables (B-358) for tests that set a state no route
// sets: an arena's cutover, a GitLab mirror's CI identity, an owner removed at a given time. Kept
// here so the scenario SQL budget (B-279) only shrinks while the tables take their new names.
import { withCore } from '../helpers';

/** Set every arena's cutover, or one arena's when `arena` is given; `null` un-cuts it. */
export function setArenaCutover(cutoverAt: number | null, arena?: string): Promise<void> {
  return withCore((c) => {
    if (arena === undefined) c.store.exec('UPDATE arenas SET cutover_at = ?', cutoverAt);
    else c.store.exec('UPDATE arenas SET cutover_at = ? WHERE id = ?', cutoverAt, arena);
  });
}

/** Set an arena's CI identity, as `admin arena set` stores it, without the route's checks. */
export function setArenaCiIdentity(arena: string, identity: Record<string, unknown>): Promise<void> {
  return withCore((c) => { c.store.exec('UPDATE arenas SET ci_identity = ? WHERE id = ?', JSON.stringify(identity), arena); });
}

/** Mark the owners of `arena` that `addedBy` added as removed at `at`. */
export function removeArenaOwnersAddedBy(arena: string, addedBy: string, at: number): Promise<void> {
  return withCore((c) => { c.store.exec('UPDATE arena_owners SET removed_at = ? WHERE repository_id = ? AND added_by = ?', at, arena, addedBy); });
}
