// reads/kit.ts — what a read module is written with (B-192, B-205): the principal a read's
// caller resolves to, the one authorization of a principal against an action and a repository,
// and the helpers a list read pages with. See ./index.ts for how to add a read.
import { hasGrant } from '../grants';
import type { SessionLinkView } from '../links';
import { BatonError } from '../http';
import { callerFor, keyCaller, type Action, type ActionPrincipal, type Caller, type Principal, type SessionRole } from '../actions';
import { checkCursor, configuredCursorKey, mintCursor, page, PAGE_DEFAULT, type CursorBinding } from '../cursor';
import { liveness } from '../stateVersion';
import { runnerKeyAllowed } from '../runnerKeyPolicy';
import type { BatonCore } from '../baton';
import type { Config, Row, Store } from '../ports';
import { repositoryOf } from '../registry';

/** Who reads (B-192). A session authorizes with its minting key's role (R-BTN-155): `id` is
 *  that key's fingerprint, and `repositories` the ones an owner's session reaches — null for an
 *  administrator's, which reaches every live one. A key is an administrator's, an owner's or a
 *  runner's (a machine key, an API key or the transition's bearer). */
export type ReadPrincipal =
  | { kind: 'session'; role: SessionRole; id: string; repositories: string[] | null }
  | { kind: 'key'; role: 'admin' | 'owner' | 'runner'; cred: string };

/** What a read module reaches the core through: the core itself (its public modules —
 *  `core.claims`, `core.runners`, `core.conditions`, `core.registry`, … — and its public views),
 *  one SQL helper, the clock (R-BTN-32: the only one) and the host's config. */
export type ReadCtx = {
  core: BatonCore;
  store: Store;
  sql<T = Row>(query: string, ...params: unknown[]): T[];
  now(): number;
  config: Config;
};

/** One authorized call of a read. */
export type ReadCall = {
  action: Action;
  sessionLink: SessionLinkView;
  runnerId?: number;
  offerView?: 'fleet' | 'repository' | 'unavailable';
  /** A dashboard session or the authorized R-BTN-195 delivery poll. */
  showInteractionLinks: boolean;
  principal: ReadPrincipal;
  /** The entry's caller the principal matched. */
  caller: Caller;
  /** The `{repository}` of the path, checked live and readable by the principal; null for a
   *  read whose path names none. */
  repository: string | null;
  /** The path's parameters, decoded. */
  params: Record<string, string>;
  url: URL;
  req: Request;
};

/** A read as its module registers it (./index.ts's list). */
export type ReadRoute = {
  /** The entry's id in src/core/actions.ts: its method, path pattern and callers are there. */
  action: string;
  /** True where the answer shows anything the clock decides — alive, stalled, `reap_at`, a
   *  lapse, a time window: the ETag then folds in B-242's coarse clock bucket. */
  clock?: boolean;
  /** True where the answer is built from no activity row (activities, transcripts, messages,
   *  events, ticket history) that could change without another table changing with it: its
   *  ETag then stands through runners' reports (B-287, S-BTN-243). */
  quiet?: boolean;
  /** Resolve the selected dashboard runner before deciding a conditional read. */
  offers?: boolean;
  /** False — or a predicate answering false for this call — where the answer must not be
   *  conditional (a read that does a check of its own after authorization). */
  etag?: false | ((call: ReadCall, cx: ReadCtx) => boolean);
  /** Set for reads using cursorOf/pageOf so ETags track signing key rotation, even on the
   *  first page. A predicate can exclude unpaged variants of the same read. */
  signedCursor?: true | ((call: ReadCall) => boolean);
  /** The read. Runs after the principal is resolved, the caller authorized and — where the
   *  request named a matching `If-None-Match` — not at all. Returns the JSON body, or a
   *  `Response` when it builds its own. */
  run(cx: ReadCtx, call: ReadCall): unknown | Response | Promise<unknown | Response>;
};

/** The principal as an ETag's and a cursor's caller: one caller's are never another's. */
export const callerKey = (p: ReadPrincipal): string => (p.kind === 'session' ? `session:${p.role}:${p.id}` : `key:${p.role}:${p.cred}`);

type RepositoryAccess = { core: Pick<BatonCore, 'admin' | 'registry'>; store: Store };
type RepositoryTarget = {
  repository: string;
  access: RepositoryAccess;
  refuse?: () => BatonError;
  ownerProof?: { signed: boolean; breakGlass: boolean };
  /** Sequence calls check the grant before validating the body and credential policy after. */
  runnerGrantOnly?: true;
};
type SessionClaimTarget = {
  sessionClaim: number;
  access: RepositoryAccess;
};
/** R-BTN-93: a verified sync credential is either bound to one arena or a signed machine
 *  key whose grant must be checked on the arena it named. Neither is a dashboard reader. */
export type SyncPrincipal = { kind: 'sync'; binding: { repository: string } | { runner: string } };
type SyncTarget = { repository: string; store: Store; refuse?: () => BatonError };
/** Protocol endpoints with their own proof verifier and no arena in the route. */
type ProtocolPrincipal = { kind: 'protocol' } & (
  { role: Extract<Principal, 'public' | 'token' | 'probe' | 'human' | 'webhook'> }
  | { role: 'forge' | 'roster-service'; repository: string });
type ProtocolTarget = 'instance' | { repository: string };

/** R-BTN-129: resolve reach for a concrete repository even if the caller has instance scope. */
export function authorize(principal: ReadPrincipal, action: Action, target: RepositoryTarget | SessionClaimTarget): Caller;
export function authorize(principal: ActionPrincipal, action: Action, target: 'instance'): Caller;
export function authorize(principal: SyncPrincipal, action: Action, target: SyncTarget): Caller;
export function authorize(principal: ProtocolPrincipal, action: Action, target: ProtocolTarget): Caller;
export function authorize(principal: ActionPrincipal | ReadPrincipal | SyncPrincipal | ProtocolPrincipal, action: Action, target: RepositoryTarget | SessionClaimTarget | SyncTarget | ProtocolTarget): Caller {
  if (principal.kind === 'protocol') {
    const caller = keyCaller(action, principal.role);
    const allowed = 'repository' in principal
      ? caller?.scope === 'repository' && typeof target === 'object' && 'repository' in target && target.repository === principal.repository
      : caller?.scope === 'instance' && target === 'instance';
    if (!caller || !allowed) {
      throw new BatonError('forbidden', `${action.id} is not this caller's to call`);
    }
    return caller;
  }
  if (principal.kind === 'sync') {
    const caller = keyCaller(action, 'sync');
    if (caller?.scope !== 'repository' || typeof target !== 'object' || !('store' in target)) {
      throw new BatonError('forbidden', `${action.id} is not this caller's to call`);
    }
    const { repository, store } = target;
    if ('runner' in principal.binding) {
      if (!hasGrant(store, principal.binding.runner, repository)) {
        throw new BatonError('forbidden', `the key is not granted on ${repository} (R-BTN-58)`);
      }
    } else if (principal.binding.repository !== repository) throw (target.refuse ?? notYours)();
    return caller;
  }
  if (typeof target === 'object' && 'store' in target) {
    throw new BatonError('forbidden', `${action.id} requires a sync principal`);
  }
  const caller = callerFor(action, principal, target !== 'instance');
  if (!caller) throw new BatonError('forbidden', `${action.id} is not this caller's to call`);
  if (typeof target === 'object' && 'sessionClaim' in target) {
    const claim = target.access.store.exec<{ ticket_id: string; person: string | null }>(
      'SELECT ticket_id, person FROM claims WHERE id = ?', target.sessionClaim).toArray()[0];
    if (caller.scope !== 'claim-holder' || principal.kind !== 'key' || principal.role !== 'owner' || !('cred' in principal) || !claim || claim.person !== principal.cred) {
      throw new BatonError('not-holder', 'you do not hold that claim');
    }
    const repository = repositoryOf(claim.ticket_id);
    if (!canRead(target.access, principal, repository)) throw new BatonError('forbidden', `your key owns no arena of ${claim.ticket_id} (R-BTN-372)`);
    return caller;
  }
  if (typeof target === 'object') {
    if (!('access' in target)) throw notYours();
    const proof = target.ownerProof;
    const recovery = principal.kind === 'key' && principal.role === 'owner' && proof?.signed && proof.breakGlass && action.breakGlass;
    const allowed = recovery || ('id' in principal || 'cred' in principal) && (target.runnerGrantOnly && principal.kind === 'key' && principal.role === 'runner'
      ? hasGrant(target.access.store, principal.cred, target.repository)
      : canRead(target.access, principal, target.repository));
    if (!allowed) {
      throw (target.refuse ?? notYours)();
    }
    if (action.signedOnly && !proof?.signed) throw new BatonError('forbidden', 'sync key changes require a signed owner key (R-BTN-93)');
  }
  if (caller?.scope === 'claim-holder' || caller?.scope === 'own') {
    throw new BatonError('forbidden', `${action.id} requires a holder or own-record check`);
  }
  return caller;
}

/** The one refusal (B-191, B-192): a repository the caller cannot read — unowned, ungranted,
 *  unregistered or retired — answers this, the same for each, so no read is an existence oracle. */
export const notYours = (): BatonError => new BatonError('forbidden', 'this repository is not yours or does not exist');

/** May `principal` read `repository`? An administrator — a key or a session — every live one;
 *  an owner key the ones it owns; an owner's session the ones its key still owns (written for
 *  B-76: no owner session exists yet); a runner key the ones a live grant binds it to. */
export function canRead(cx: RepositoryAccess, principal: ReadPrincipal, repository: string): boolean {
  if (!cx.core.registry.live(repository)) return false;
  if (principal.kind === 'session') {
    if (principal.role === 'administrator') return true;
    return (principal.repositories ?? []).includes(repository) && cx.core.admin.owns(principal.id, repository);
  }
  if (principal.role === 'admin') return true;
  if (principal.role === 'owner') return cx.core.admin.owns(principal.cred, repository);
  return runnerKeyAllowed(cx.store, principal.cred, repository) && hasGrant(cx.store, principal.cred, repository);
}

/** The live repositories `principal` reads, by id — what an instance-scoped list answers. */
export function readableRepositories(cx: ReadCtx, principal: ReadPrincipal): string[] {
  return cx.core.registry.all().map((r) => r.id).filter((id) => canRead(cx, principal, id));
}

/** The request's query as a read takes it: only the parameters named in the entry's `input`
 *  (and `cursor`), each given once — an unknown one is `invalid-params` (§14's convention). */
export function queryOf(call: ReadCall): Record<string, string> {
  const allowed = new Set([...Object.keys(call.action.input.properties), 'cursor']);
  const out: Record<string, string> = Object.create(null);
  for (const [k, v] of call.url.searchParams) {
    if (!allowed.has(k)) throw new BatonError('invalid-params', `${k}: not a parameter of ${call.action.id}`);
    if (k in out) throw new BatonError('invalid-params', `${k}: given more than once`);
    out[k] = v;
  }
  return out;
}

/** CursorKey (R-BTN-55, R-BTN-130): prefer the deployment key; otherwise keep the existing
 *  per-instance key for REST cursors. */
export function cursorKey(cx: Pick<ReadCtx, 'sql' | 'store' | 'config'> & { core: Pick<BatonCore, 'random'> }): string {
  const configured = configuredCursorKey(cx.config.BATON_CURSOR_KEY);
  if (configured !== undefined) return configured;
  const held = cx.sql<{ value: string }>(`SELECT value FROM baton_settings WHERE key = 'cursor_key'`)[0]?.value;
  if (held) return held;
  const key = [...cx.core.random(32)].map((b) => b.toString(16).padStart(2, '0')).join('');
  liveness(cx.store, () => cx.store.exec(`INSERT INTO baton_settings (key, value) VALUES ('cursor_key', ?) ON CONFLICT(key) DO NOTHING`, key).toArray());
  return cx.sql<{ value: string }>(`SELECT value FROM baton_settings WHERE key = 'cursor_key'`)[0].value;
}

export type CursorPrincipal = ReadPrincipal;
type CursorCall = Pick<ReadCall, 'url'> & { action: { id: string }; principal: CursorPrincipal };
type CursorCtx = Parameters<typeof cursorKey>[0];

/** What a cursor of this call is bound to: the caller, the action, the path and the query. */
function bindingOf(call: CursorCall): CursorBinding {
  const query: Record<string, string> = Object.create(null);
  for (const [k, v] of call.url.searchParams) if (k !== 'cursor' && !Object.hasOwn(query, k)) query[k] = v;
  query[''] = call.url.pathname;
  const caller = callerKey(call.principal);
  return { caller, action: call.action.id, query };
}

/** The position the call's `?cursor=` carries, or null on a first page. */
export function cursorOf<T = unknown>(cx: CursorCtx, call: CursorCall): T | null {
  const cursors = call.url.searchParams.getAll('cursor');
  if (cursors.length > 1) throw new BatonError('invalid-params', 'cursor: given more than once');
  return cursors[0] == null ? null : checkCursor<T>(cursorKey(cx), bindingOf(call), cursors[0]);
}

/** Sign the next position of an existing pager without changing what that pager selects. */
export function nextCursorOf(cx: CursorCtx, call: CursorCall, position: unknown): string {
  return mintCursor(cursorKey(cx), bindingOf(call), position);
}

/** A list read's page in §14's convention: hand it `limit + 1` rows and how a row names its
 *  position; it answers `{items, next_cursor?}` with the cursor bound to this call. Spread it
 *  under the read's own word: `const p = pageOf(…); return { tickets: p.items, next_cursor: p.next_cursor }`. */
export function pageOf<T>(cx: ReadCtx, call: ReadCall, rows: T[], position: (last: T) => unknown, limit = PAGE_DEFAULT): { items: T[]; next_cursor?: string } {
  return page(rows, limit, (last) => nextCursorOf(cx, call, position(last)));
}

export { PAGE_DEFAULT };
