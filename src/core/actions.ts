// Matching, discovery and validation for the shared action registry (R-BTN-129).
import { ACTION_ID, ACTIONS, type Action, type ActionHttp, type Caller, type ListedAction, type MatchValue, type Principal, type SessionRole } from '../shared/actions.mjs';

export * from '../shared/actions.mjs';

// ── pure helpers ─────────────────────────────────────────────────────────────────────────

const patterns = new WeakMap<ActionHttp, { re: RegExp; names: string[] }>();
function patternOf(a: ActionHttp): { re: RegExp; names: string[] } {
  let p = patterns.get(a);
  if (!p) {
    const names: string[] = [];
    const source = a.path.split('/').map((seg) => {
      if (seg.startsWith('{') && seg.endsWith('}')) {
        names.push(seg.slice(1, -1));
        return '([^/]+)';
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }).join('/');
    p = { re: new RegExp(`^${source}$`), names };
    patterns.set(a, p);
  }
  return p;
}

/** An entry a request's method and path match, with the path's parameters as sent (not
 *  decoded). Several entries may share one route, told apart by `http.match`. */
export type Matched = { action: Action; params: Record<string, string> };

/** Every entry `method` and `pathname` match, in table order. `HEAD` matches as `GET`. */
export function matchActions(method: string, pathname: string, table: readonly Action[] = ACTIONS): Matched[] {
  const m = method === 'HEAD' ? 'GET' : method;
  const out: Matched[] = [];
  for (const action of table) {
    const route = pathname.startsWith('/v1/ui/') ? action.ui?.route ?? action.http
      : pathname.startsWith('/v1/owner/') ? action.ownerHttp ?? action.http : action.http;
    if (route.method !== m) continue;
    const { re, names } = patternOf(route);
    const hit = re.exec(pathname);
    if (hit) out.push({ action, params: Object.fromEntries(names.map((n, i) => [n, hit[i + 1]])) });
  }
  return out;
}

/** Does `body` carry what `match` names? */
export function bodyMatches(match: ActionHttp['match'], body: unknown): boolean {
  if (!match) return true;
  if (body == null || typeof body !== 'object' || Array.isArray(body)) return false;
  const b = body as Record<string, unknown>;
  return Object.entries(match).every(([k, want]) => (Array.isArray(want) ? want.includes(b[k] as MatchValue) : b[k] === want));
}

/** The one entry a request is: its method and path, and — where several entries share the
 *  route — its body. Null when none or several match (R-BTN-129: `invalid-params` then). */
export function matchAction(method: string, pathname: string, body?: unknown, table: readonly Action[] = ACTIONS): Matched | null {
  const hits = matchActions(method, pathname, table);
  if (hits.length <= 1 && !hits[0]?.action.http.match) return hits[0] ?? null;
  const told = hits.filter((h) => bodyMatches(h.action.http.match, body));
  return told.length === 1 ? told[0] : null;
}

/** The entry's caller a session of `role` matches, or null: no entry lists it. */
export function sessionCaller(action: Action, role: SessionRole): Caller | null {
  return action.callers.find((c) => c.principal === 'session' && (c.roles ?? []).includes(role)) ?? null;
}

/** Does the entry admit a session of `role`? */
export const admitsSession = (action: Action, role: SessionRole): boolean => sessionCaller(action, role) != null;

/** Does the entry list a session of any role? `ui.view` stands only on such an entry. */
export const listsSession = (action: Action): boolean => action.callers.some((c) => c.principal === 'session');

/** The entry's caller a key of `principal` matches, or null. */
export function keyCaller(action: Action, principal: Principal): Caller | null {
  return action.callers.find((c) => c.principal === principal) ?? null;
}

/** The caller category after authentication. Key roles and session roles are distinct. */
export type ActionPrincipal =
  | { kind: 'session'; role: SessionRole }
  | { kind: 'key'; role: 'admin' | 'owner' | 'runner' };

/** The caller the action admits. A repository-scoped caller must also pass the target check
 *  when invoking a route; discovery uses whether any eligible target exists. */
export function callerFor(action: Action, principal: ActionPrincipal, repositoryAllowed: boolean): Caller | null {
  const caller = principal.kind === 'session' ? sessionCaller(action, principal.role)
    : keyCaller(action, principal.role === 'admin' ? 'administrator' : principal.role);
  return caller && (caller.scope !== 'repository' || repositoryAllowed) ? caller : null;
}

/** Is `GET pathname` a read a session may call (B-192)? What the front asks before it turns a
 *  cookie into a principal. */
export function sessionReadable(pathname: string, table: readonly Action[] = ACTIONS): boolean {
  return matchActions('GET', pathname, table).some((h) => listsSession(h.action));
}

/** Is `GET pathname` a read a key — a runner's, an owner's or an administrator's — may call? */
export function keyReadable(pathname: string, table: readonly Action[] = ACTIONS): boolean {
  return matchActions('GET', pathname, table).some((h) => h.action.callers.some((c) => c.principal === 'runner' || c.principal === 'owner' || c.principal === 'administrator'));
}

/** `GET /v1/actions` for a session (B-204): the entries listing a session of `role`, each with
 *  `callers` narrowed to the matching one and `delegated` left out. An owner's session sees a
 *  repository-scoped entry only while its key still owns a repository (`ownsRepository`); an
 *  administrator's sees every entry listing its role. Never per target (B-204): a
 *  target-dependent control is gated by its read's `allowed` word. */
export function actionsFor(role: SessionRole, opts: { ownsRepository?: boolean } = {}, table: readonly Action[] = ACTIONS): ListedAction[] {
  return listActions({ kind: 'session', role }, role === 'administrator' || opts.ownsRepository === true, table);
}

export function listActions(principal: ActionPrincipal, repositoryAllowed: boolean, table: readonly Action[] = ACTIONS): ListedAction[] {
  const out: ListedAction[] = [];
  for (const a of table) {
    const caller = callerFor(a, principal, repositoryAllowed);
    if (!caller) continue;
    const { delegated: _delegated, ...entry } = a;
    out.push({ ...entry, callers: [caller] });
  }
  return out;
}

/** What `check:actions` enforces of `ui.view` (B-204): each view names a screen, a view stands
 *  only on an entry a session may call, ids are well-formed and unique; and, never failing, the
 *  screens no control names. */
export function checkActions(table: readonly Action[], screenIds: readonly string[]): { errors: string[]; uncontrolled: string[] } {
  const errors: string[] = [];
  const known = new Set(screenIds);
  const seen = new Set<string>();
  const named = new Set<string>();
  for (const a of table) {
    if (!ACTION_ID.test(a.id)) errors.push(`${a.id}: the id breaks the grammar ${ACTION_ID}`);
    if (seen.has(a.id)) errors.push(`${a.id}: the id is listed twice`);
    seen.add(a.id);
    if (!a.callers.length) errors.push(`${a.id}: no caller`);
    if (a.effect === 'destructive' && (a.input.properties.confirm?.const !== true || !a.input.required?.includes('confirm'))) {
      errors.push(`${a.id}: destructive actions must require confirm: true`);
    }
    if (listsSession(a) && a.effect !== 'read' && !a.sessionOnly && (!a.ui?.route || !keyCaller(a, 'administrator') && !keyCaller(a, 'owner'))) {
      errors.push(`${a.id}: session write has no key route or session-only reason`);
    }
    if (!a.ui) continue;
    if (!listsSession(a)) errors.push(`${a.id}: ui.view is set on an entry whose callers list no session`);
    for (const v of a.ui.view) {
      if (!known.has(v)) errors.push(`${a.id}: ui.view names no screen: ${v}`);
      named.add(v);
    }
  }
  return { errors, uncontrolled: screenIds.filter((s) => !named.has(s)) };
}
