import type { BatonCore } from '../baton';
import { BatonError, json, readJson } from '../http';
import { repositoryOf } from '../registry';
import { authenticated } from './principal';
import { GIT_BRANCH, GIT_REPO } from '../validate';

type SessionCore = Pick<BatonCore, 'store' | 'claims' | 'conditions' | 'admin' | 'sql'>;

/**
 * `/v1/session/*` (R-BTN-372, B-328): a person's session claim, signed with their own key — an
 * owner's key of the ticket's arena (a member's once B-338 builds members). The admission is
 * here, in place of rule 7: the key owns the repository of the ticket it claims, and of the claim
 * it moves. An administrator's key holds no session claim (R-BTN-57: one role per key). Every
 * call runs in one transaction, and every call on a claim renews its lease.
 */
export async function sessionRoute(core: SessionCore & Parameters<typeof authenticated>[0], req0: Request, url: URL): Promise<Response | null> {
  const principal = await sessionPrincipal(core, req0);
  const fp = principal.cred;
  const req = principal.req;
  const p = url.pathname;
  const tx = <T>(f: () => T): T => core.store.transaction(f);
  const owned = (ticket: string) => {
    if (!core.admin.owns(fp, repositoryOf(ticket))) throw new BatonError('forbidden', `your key owns no arena of ${ticket} (R-BTN-372)`);
  };
  if (req.method === 'POST' && p === '/v1/session/claims') {
    const body = await readJson(req);
    const ticket = (body as { ticket_id?: unknown } | null)?.ticket_id;
    // The validator speaks for a malformed body; the admission for a well-formed one.
    if (typeof ticket === 'string' && ticket.includes(':')) owned(ticket);
    return json(tx(() => core.claims.sessionClaim(fp, body)));
  }
  const held = (id: number) => {
    const c = core.sql<{ ticket_id: string; person: string | null }>('SELECT ticket_id, person FROM claims WHERE id = ?', id)[0];
    if (!c || c.person !== fp) throw new BatonError('not-holder', 'you do not hold that claim');
    owned(c.ticket_id);
  };
  const state = /^\/v1\/session\/claims\/(\d+)$/.exec(p);
  if (req.method === 'GET' && state) {
    held(Number(state[1]));
    return json(core.claims.sessionState(Number(state[1])));
  }
  const renew = /^\/v1\/session\/claims\/(\d+)\/renew$/.exec(p);
  if (req.method === 'POST' && renew) {
    const id = Number(renew[1]);
    return json(tx(() => { held(id); return core.claims.sessionRenew(fp, id); }));
  }
  const advance = /^\/v1\/session\/claims\/(\d+)\/advance$/.exec(p);
  if (req.method === 'POST' && advance) {
    const id = Number(advance[1]);
    const body = await readJson(req);
    return json(tx(() => {
      held(id);
      return core.claims.sessionMove(fp, id, () => ({ ...core.claims.advance({ person: fp }, id, body), session: core.claims.sessionState(id) }));
    }));
  }
  const end = /^\/v1\/session\/claims\/(\d+)\/end$/.exec(p);
  if (req.method === 'POST' && end) {
    const id = Number(end[1]);
    const body = await readJson(req);
    return json(tx(() => {
      held(id);
      return core.claims.sessionMove(fp, id, () => ({ ...core.claims.end({ person: fp }, id, body), session: core.claims.sessionState(id) }));
    }));
  }
  const conditions = /^\/v1\/session\/claims\/(\d+)\/conditions$/.exec(p);
  if (req.method === 'POST' && conditions) {
    const id = Number(conditions[1]);
    const body = await readJson(req);
    return json(tx(() => {
      held(id);
      return core.claims.sessionMove(fp, id, () => core.conditions.report({ person: fp }, id, body));
    }));
  }
  return null;
}

/** Who calls a session route: an owner's key, signed or as an API key (R-BTN-372). Any other
 *  key Baton knows — an administrator's, a runner's — is known and `forbidden`; one it does not
 *  know is `unauthenticated`. */
async function sessionPrincipal(core: Parameters<typeof authenticated>[0] & Pick<BatonCore, 'admin'>, req: Request) {
  const admins = await core.admin.adminFingerprints();
  const v = await authenticated(core, req, (fp) => admins.get(fp) ?? core.admin.ownerKey(fp) ?? core.runners.publicKey(fp));
  if (admins.has(v.cred)) throw new BatonError('forbidden', 'an administrator key holds no session claim (R-BTN-57)');
  if (core.admin.ownerKey(v.cred) == null) throw new BatonError('forbidden', 'a runner key holds no session claim: a person claims with their own key (R-BTN-372)');
  return v;
}

/**
 * `GET /v1/runner/branch-holder` asked with an owner's key (R-BTN-372, §6.3): the session's
 * pre-push fence. Over the arenas the key owns alone, and the person's own session claims are
 * never another's. A key the runners' credentials hold is a runner's, and the runner route
 * answers it: null here, the request untouched (its nonce unread).
 */
export async function ownerBranchHolder(core: Parameters<typeof authenticated>[0] & Pick<BatonCore, 'admin' | 'claims'>, req: Request, url: URL): Promise<Response | null> {
  if (req.method !== 'GET' || url.pathname !== '/v1/runner/branch-holder') return null;
  if (!req.headers.has('X-Baton-Signed') && !req.headers.has('X-Baton-Api-Key')) return null;
  const keyid = keyIdOf(req);
  if (keyid == null || core.runners.publicKey(keyid) != null || core.admin.ownerKey(keyid) == null) return null;
  const v = await authenticated(core, req, (fp) => core.admin.ownerKey(fp));
  if ((await core.admin.adminFingerprints()).has(v.cred)) throw new BatonError('forbidden', 'an administrator key asks no fence (R-BTN-57)');
  const gitRepo = (url.searchParams.get('repo') ?? '').replace(/\.git$/, '');
  const branch = (url.searchParams.get('branch') ?? '').replace(/^refs\/heads\//, '');
  if (!GIT_REPO.test(gitRepo)) throw new BatonError('invalid-params', 'repo: must be owner/name');
  if (!GIT_BRANCH.test(branch)) throw new BatonError('invalid-params', 'branch: must be a branch name');
  return json(core.claims.branchHolder({ person: v.cred }, gitRepo, branch, core.admin.ownedRepositories(v.cred)));
}

/** The key a request names before it is verified — the signature's `keyid`, or an API key's
 *  fingerprint — to choose its verifier; the verifier alone decides. */
function keyIdOf(req: Request): string | null {
  const apiKey = req.headers.get('X-Baton-Api-Key');
  if (apiKey != null) return apiKey.slice(0, 20);
  return /keyid="([^"]+)"/.exec(req.headers.get('Signature-Input') ?? '')?.[1] ?? null;
}
