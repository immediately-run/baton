// ignored-checks.ts — B-735: the forge checks an arena does not count (`ignored_checks` in
// `.baton/baton.json`, R-BTN-51). A check that is held open by design, such as one that waits for
// a review Baton does not post, would otherwise hold its ticket at `ci` for good. The sync and
// the leg stubs read the same list through `ignoredChecks`, so a leg the board offers is one its
// stub starts.

/** The setting as a set of exact check names; absent, empty. A malformed list throws: read as
 *  empty it would hold tickets, read loosely it would skip a check nobody named. */
export function ignoredChecks(settings: { ignored_checks?: unknown }): ReadonlySet<string> {
  const names = settings.ignored_checks;
  if (names === undefined) return new Set();
  if (!Array.isArray(names) || !names.every((n) => typeof n === 'string' && n.trim() !== '' && n === n.trim() && !/\p{Cc}/u.test(n))) {
    throw new Error('.baton/baton.json: ignored_checks must be an array of check names');
  }
  return new Set(names as string[]);
}

/** The checks that count: those whose name is not in `ignored`. */
export const countedChecks = <T>(checks: T[], ignored: ReadonlySet<string> | undefined, nameOf: (check: T) => unknown): T[] =>
  ignored?.size ? checks.filter((c) => { const name = nameOf(c); return typeof name !== 'string' || !ignored.has(name); }) : checks;
