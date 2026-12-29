// R-BTN-129: route matching, action discovery and registry checks.
import { ACTIONS } from '../shared/actions.mjs';
export { ACTIONS } from '../shared/actions.mjs';

/** The role a dashboard session authorizes with — its minting key's (R-BTN-155). Only an
 *  administrator's session exists until B-76 builds the owner's sign-in. */
export type SessionRole = 'administrator' | 'owner';

/** R-BTN-129's principals. */
export type Principal =
  | 'administrator' | 'owner' | 'member' | 'session' | 'runner' | 'check-runner' | 'probe' | 'sync'
  | 'token' | 'webhook' | 'forge' | 'human' | 'public' | 'roster-service';

/** R-BTN-129's scopes: `instance` (this tenant), `repository` (one the key owns or is granted
 *  on — the entry's path names it as `{repository}`), `claim-holder`, `own`. */
export type Scope = 'instance' | 'repository' | 'claim-holder' | 'own';

/** R-BTN-129's effects (§12.2). A destructive action carries `confirm: true`. */
export type Effect = 'read' | 'write' | 'destructive';

/** One principal that may call an action, with its scope; `roles` only for `session`. */
export type Caller = { principal: Principal; scope: Scope; roles?: SessionRole[] };

/** A value a body field is matched against (`http.match`). */
export type MatchValue = string | number | boolean;

/** Where an action is served. `path` is a pattern whose `{param}` segments each take one path
 *  segment. `match` tells apart the actions of one route by body field: every named field must
 *  equal the value given, or one of the values of an array. */
export type ActionHttp = {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  match?: Record<string, MatchValue | MatchValue[] | { not: MatchValue }>;
};

/** A property of an action's input: a small JSON-schema-like subset, enough to draw a form. */
export type InputProperty = {
  type: SchemaType | SchemaType[];
  /** Supplied by a screen's selection, never a free-form input. */
  contextOnly?: boolean;
  description?: string;
  enum?: MatchValue[];
  /** The one value the field takes (a `confirm: true`, a `kind`). */
  const?: MatchValue;
  properties?: Record<string, InputProperty>;
  required?: string[];
  items?: InputProperty;
  additionalProperties?: boolean | InputProperty;
};

type SchemaType = 'string' | 'integer' | 'number' | 'boolean' | 'object' | 'array' | 'null';

/** An action's input: the JSON body of a write, the query parameters of a read (each a string
 *  on the wire). Path parameters are `http.path`'s and are not repeated here. */
export type InputSchema = { type: 'object'; properties: Record<string, InputProperty>; required?: string[] };

/** R-BTN-129's `ui` (B-191): the §11.4 screens — ids of src/core/screens.ts — that draw the
 *  action as a control, and, where the dashboard calls it through a `/v1/ui/*` route of its own
 *  beside `http`, that route. `view` is set only on an entry a session may call. */
export type ActionUi = { view: string[]; route?: { method: ActionHttp['method']; path: string } };

/** One action (R-BTN-129): `{id, summary, callers, effect, input, http, ui?, delegated}`. */
export type Action = {
  /** `^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$`, in R-BTN-127's nouns. */
  id: string;
  summary: string;
  effect: Effect;
  http: ActionHttp;
  callers: Caller[];
  input: InputSchema;
  output?: InputSchema | { type: 'null' };
  /** File-signed owner routes can also use a configured human break-glass line. */
  breakGlass?: true;
  /** This action accepts an SSH signature, not an API key. */
  signedOnly?: true;
  ui?: ActionUi;
  /** Compatibility routes, not advertised to new clients (B-567, R-BTN-197). */
  legacyHttp?: ActionHttp[];
  /** Why a session write has no key equivalent. */
  sessionOnly?: string;
  /** R-BTN-186's delegated-key reach; this is metadata, not a credential. */
  delegated: boolean | 'own';
  /** Mechanical reason an owner read is not a delegated tool. */
  delegatedUnavailable?: string;
};

/** An action as `GET /v1/actions` answers it to a session: the entry, `callers` narrowed to the
 *  one that matched the caller, `delegated` left out. */
export type ListedAction = Omit<Action, 'delegated' | 'delegatedUnavailable' | 'legacyHttp'>;

export const ACTION_ID = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;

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

export function actionRoutes(action: Action): ActionHttp[] {
  return [action.http, ...(action.ui?.route ? [action.ui.route] : []), ...(action.legacyHttp ?? [])];
}

/** A session-facing write served on the action's own route, not a role prefix. */
export function sharedOperatorRoute(method: string, pathname: string): boolean {
  return method === 'POST' && !/^\/v1\/(admin|owner|ui)\//.test(pathname)
    && matchActions(method, pathname).some(({ action }) => action.ui && !action.ui.route);
}

/** Every entry `method` and `pathname` match, in table order. `HEAD` matches as `GET`. */
export function matchActions(method: string, pathname: string, table: readonly Action[] = ACTIONS): Matched[] {
  const m = method === 'HEAD' ? 'GET' : method;
  const out: Matched[] = [];
  for (const action of table) {
    for (const route of actionRoutes(action)) {
      if (route.method !== m) continue;
      const { re, names } = patternOf(route);
      const hit = re.exec(pathname);
      if (hit) out.push({ action, params: Object.fromEntries(names.map((n, i) => [n, hit[i + 1]])) });
    }
  }
  return out;
}

/** Does `body` carry what `match` names? */
export function bodyMatches(match: ActionHttp['match'], body: unknown): boolean {
  if (!match) return true;
  if (body == null || typeof body !== 'object' || Array.isArray(body)) return false;
  const b = body as Record<string, unknown>;
  return Object.entries(match).every(([k, want]) => Array.isArray(want) ? want.includes(b[k] as MatchValue)
    : typeof want === 'object' ? b[k] !== want.not : b[k] === want);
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
    const { delegated: _delegated, delegatedUnavailable: _unavailable, legacyHttp: _legacyHttp, ...entry } = a;
    out.push({ ...entry, callers: [caller] });
  }
  return out;
}

/** R-BTN-186: delegated keys read as owners and may tighten or undo their own tightening. */
function expectedDelegated(action: Action): Action['delegated'] {
  switch (action.id) {
    case 'actions.list': // MCP discovers actions with tools/list instead.
      return false;
    case 'ticket.unhold':
    case 'owner.bar.lift':
      return 'own';
    case 'ticket.hold':
    case 'leg.stop':
    case 'owner.bar.add':
      return true;
    default:
      return action.effect === 'read' && keyCaller(action, 'owner') !== null && keyCaller(action, 'owner')?.scope !== 'claim-holder';
  }
}

/** Check registry invariants; screens with no controls are reported but do not fail. */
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
    const delegated = expectedDelegated(a);
    if (a.delegated !== delegated) errors.push(`${a.id}: delegated must be ${delegated} (R-BTN-186)`);
    if (a.effect === 'destructive' && (a.input.properties.confirm?.const !== true || !a.input.required?.includes('confirm'))) {
      errors.push(`${a.id}: destructive actions must require confirm: true`);
    }
    if (listsSession(a) && a.effect !== 'read' && !a.sessionOnly && (!a.ui || !keyCaller(a, 'administrator') && !keyCaller(a, 'owner'))) {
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
