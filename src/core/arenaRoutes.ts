// arenaRoutes.ts — an arena's routes by their new name (BATON_SPEC §3.1 R-BTN-371, §14 *Arena routes*, B-358
// stage 2, S-BTN-412). `/v1/arenas[/…]` is served by the `/v1/repositories[/…]` route of the same
// rest of the path: the front and the core both route by `routedPath`, so an alias reaches the
// one handler, and the one authorization, its old path reaches — it never has a check of its
// own. The request itself is left as it came: a signature covers the path the client signed
// (R-BTN-13). Responses name the arena `arena` beside `repository`, the same value
// (`withArena`), until the owner retires the old names.

export const ARENA_PREFIX = '/v1/arenas';
export const REPOSITORY_PREFIX = '/v1/repositories';

const under = (pathname: string, prefix: string): boolean => pathname === prefix || pathname.startsWith(`${prefix}/`);

/** The path a request is routed by: `/v1/arenas[/…]` as `/v1/repositories[/…]`, any other as it is. */
export function routedPath(pathname: string): string {
  return under(pathname, ARENA_PREFIX) ? REPOSITORY_PREFIX + pathname.slice(ARENA_PREFIX.length) : pathname;
}

/** Does `pathname` name an arena by the old prefix, which logs its deprecation? */
export function usesRepositoryPrefix(pathname: string): boolean {
  return under(pathname, REPOSITORY_PREFIX);
}

/** A `JSON.stringify` replacer: an object with a `repository` and no `arena` also names its
 *  `arena`, the same value. Objects only — an array or a scalar passes as it is — and never a
 *  JSON Schema's `properties` map (an action's `input`, `GET /v1/actions`): its keys name the
 *  inputs a route takes, and no input is named `arena` until a route reads one. */
export function withArena(key: string, value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || key === 'properties') return value;
  if (!Object.prototype.hasOwnProperty.call(value, 'repository') || Object.prototype.hasOwnProperty.call(value, 'arena')) return value;
  return { ...(value as Record<string, unknown>), arena: (value as { repository: unknown }).repository };
}
