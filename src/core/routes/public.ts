import type { BatonCore } from '../baton';
import { BatonError, CLIENT_HEADER, json, readJson, servedDibberVersions } from '../http';
import { SESSION_COOKIE, SESSION_MS } from '../admin';
import { DIBBER_CLIENT_HEADER, clientVersionOf, compareVersions, dibberClientVersionOf } from '../../shared/versions.mjs';
import { checkSequenceTake, COURSE_ID, SEQUENCE_KIND, repositoryOf } from '../validate';
import { boardView } from '../views';
import type { SessionLinkView } from '../links';
import type { ReadCall, ReadPrincipal } from '../reads/kit';
import { liveRepoParam, pathSegment, runnerSecret, ticketOf } from './kit';
import { requireRunnerKeyPolicy } from '../runnerKeyPolicy';
import { authenticated } from './principal';
import { forgeCoordinates } from '../registry';
import { matchAction, type Matched } from '../actions';
import { authorize } from '../reads/kit';

export async function publicRoute(core: Pick<BatonCore, 'admin'>, req: Request, url: URL, principal: { accessEmail: string | null }): Promise<Response | null> {
  const action = matchAction(req.method, url.pathname)?.action;
  if (action?.id === 'session.login') {
    authorize({ kind: 'protocol', role: 'public' }, action, 'instance');
    // R-BTN-155, R-BTN-16: exchange a link token or verified Access email for the session cookie — `__Host-`,
    // host-only, Secure, HttpOnly, SameSite=Strict, at most 12 hours.
    const value = await core.admin.login(await readJson(req), principal.accessEmail);
    const res = json({ ok: true });
    res.headers.set('Set-Cookie', `${SESSION_COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}`);
    return res;
  }
  return null;
}

/**
 * `POST /v1/repositories/{repository}/sequences/{kind}/next` (§4.3, B-176, R-BTN-199): the
 * next number of a repository's sequence, for the principals that file tickets today — a key
 * granted on the repository (the runner role), an owner of it, an administrator, the
 * repository's sync key, and a delegated key (a number is not authority, and issuing one more
 * than needed only leaves a gap). The caller's `floor` seeds and guards the sequence; `for` is
 * recorded, never trusted.
 */
export async function sequenceRoute(core: Parameters<typeof authenticated>[0] & Pick<BatonCore, 'registry' | 'admin' | 'store' | 'sequences' | 'instance' | 'config'>, req: Request, url: URL): Promise<Response | null> {
  const hit = matchAction(req.method, url.pathname);
  const action = hit?.action;
  if (action?.id === 'sequence.next') {
    return takeSequence(core, req, hit!);
  }
  return null;
}

async function takeSequence(core: Parameters<typeof sequenceRoute>[0], req: Request, { action, params }: Matched): Promise<Response> {
  const { id: repo } = liveRepoParam(core.registry, pathSegment(params.repository));
  const kind = pathSegment(params.kind);
  if (!SEQUENCE_KIND.test(kind)) throw new BatonError('invalid-params', 'kind: must match ' + SEQUENCE_KIND);
  // The same principals the repository's reads take (blocksRoute), with the repository's sync
  // key beside them: a sync credential files tickets too, and its key is never a runner's.
  // A runner's key on EITHER path — signed, an API key, or the transition's bearer token
  // (front.ts's verifyRunner) — takes numbers only where R-BTN-58's grant binds it, exactly as
  // blocksRoute checks the same path (review round 1, finding 1: the bearer once skipped it).
  let cred = req.headers.get('X-Baton-Credential');
  let role: 'runner' | 'owner' | 'admin' = 'runner';
  let syncRepository: string | null = null;
  if (req.headers.has('X-Baton-Signed') || req.headers.has('X-Baton-Api-Key')) {
    const admins = await core.admin.adminFingerprints();
    // The signed request's body is put back by the verifier: read it from the returned request.
    const v = await authenticated(core, req, (fp) => admins.get(fp) ?? core.admin.ownerKey(fp) ?? core.registry.syncKey(fp)?.public_key ?? core.runners.publicKey(fp));
    req = v.req;
    cred = v.cred;
    const sync = core.registry.syncKey(cred);
    if (admins.has(cred)) role = 'admin';
    else if (core.admin.ownerKey(cred)) role = 'owner';
    else if (sync?.role === 'sync') syncRepository = sync.repository;
    else if (sync) throw new BatonError('forbidden', `this key is ${sync.repository}'s ${sync.role} key, not ${repo}'s sync key`);
  }
  if (!cred) throw new BatonError('unauthenticated', 'no principal');
  if (syncRepository !== null) {
    authorize({ kind: 'sync', binding: { repository: syncRepository } }, action, { repository: repo, store: core.store,
      refuse: () => new BatonError('forbidden', `this sync key serves ${syncRepository}, not ${repo}`) });
  } else {
    authorize({ kind: 'key', role, cred }, action, { repository: repo, access: { core, store: core.store }, runnerGrantOnly: true,
      refuse: () => new BatonError('forbidden', role === 'runner' ? `the key is not granted on ${repo} (R-BTN-58)` : `this key does not own ${repo}`) });
  }
  // An empty body legitimately carries neither field; a body that is not JSON is the caller's
  // error, never "no floor, no for" (review round 1, nit 2).
  const rawBody = await req.text();
  let body: unknown = null;
  if (rawBody.trim() !== '') {
    try {
      body = JSON.parse(rawBody);
    } catch {
      throw new BatonError('invalid-params', 'the body is not JSON: an empty body carries no floor and no for');
    }
  }
  const take = checkSequenceTake(body);
  if (syncRepository === null && role === 'runner') requireRunnerKeyPolicy(core.store, cred, repo);
  if (kind.startsWith('ticket-') && kind.length > 'ticket-'.length && req.headers.has(DIBBER_CLIENT_HEADER)) {
    const dibber = dibberClientVersionOf(req.headers.get(DIBBER_CLIENT_HEADER));
    const { min, recommended } = servedDibberVersions(core.config, core.instance.recommendedDibber());
    if (compareVersions(dibber, min) < 0) {
      throw new BatonError('dibber-too-old', `Dibber ${dibber} is below Baton's minimum ${min} (recommended ${recommended})`, { dibber, min, recommended });
    }
  }
  const home = core.registry.get(repo)!;
  const actor = syncRepository !== null ? 'sync' : `${role}:${cred}`;
  return json({ ...core.sequences.next(repo, kind, take.floor, actor, take.forTicket), home: forgeCoordinates(home) });
}

/**
 * `GET /v1/repositories/{repository}/tickets/{ticket}/blocks[?runner=me]` and
 * `GET /v1/repositories/{repository}/blocked[?on=…&transitive=1 | ?cursor=…]` (R-BTN-75, §11):
 * for any key granted on the repository, an owner of it, or an administrator. `runner=me` is a
 * runner session's own answer, so it needs the session's secret. B-192: served through
 * src/core/reads/repository.ts, for a session beside those keys.
 */
export async function repositoryRead(core: BatonCore, req: Request, url: URL, repo: string, who: ReadPrincipal, sessionLink: SessionLinkView, runnerId?: number, offerView?: ReadCall['offerView']): Promise<Response | null> {
  const blocks = /^\/v1\/repositories\/([^/]+)\/tickets\/([^/]+)\/(blocks|prerequisites)$/.exec(url.pathname);
  // B-190 (R-BTN-84, §14): one leg's runs of a ticket, with the inputs replay reads — an
  // owner's or an administrator's read (§11's command tree), never a runner's.
  const runs = /^\/v1\/repositories\/([^/]+)\/tickets\/([^/]+)\/legs\/([^/]+)\/runs$/.exec(url.pathname);
  // R-BTN-194 (B-126): the ticket itself — its filter fields, where it is, who last pushed it
  // and its brief mark — for the same principals; `baton ticket show` prints the provenance first.
  const show = !blocks && !runs ? /^\/v1\/repositories\/([^/]+)\/tickets\/([^/]+)$/.exec(url.pathname) : null;
  // R-BTN-86 (§4.6, R3-1258): a ticket's children, open and closed, with station and blocked
  // state — the same principals that read its blocks.
  const children = /^\/v1\/repositories\/([^/]+)\/tickets\/([^/]+)\/children$/.exec(url.pathname);
  // B-90: the dashboard's view of one repository, for the same principals — an administrator
  // sees any, an owner its own, a granted key the repositories it is granted on.
  const boardRead = /^\/v1\/repositories\/([^/]+)\/board$/.exec(url.pathname);
  // §12.8 (B-145, R-BTN-189): the policy read, for the same principals.
  const policy = /^\/v1\/repositories\/([^/]+)\/policy$/.exec(url.pathname);
  if (!blocks && !show && !boardRead && !policy && !runs && !children) return null;
  const seg = pathSegment;
  // B-192: the caller is resolved and authorized before this is reached (src/core/reads/) —
  // `repo` is live and the principal's to read; a session reads as its role's key does, with
  // no grant of its own and no runner's secret.
  const role: 'admin' | 'owner' | 'runner' = who.kind === 'session' ? (who.role === 'administrator' ? 'admin' : 'owner') : who.role;
  const cred = who.kind === 'session' ? who.id : who.cred;
  // B-190 (§14): a leg's runs are what replay reads — an owner's or an administrator's read.
  if (runs && role === 'runner') throw new BatonError('forbidden', `a leg's runs are an owner's or an administrator's read, not a runner's (R-BTN-84)`);
  // R-BTN-179 (B-90): a granted key's board names its grant on THIS repository — the same grant the
  // heartbeat's answer names for it (runnerApi.grantedCapabilities), 'none' left out — and
  // null for a key no grant binds there (a bearer's or a seed key's reach is its own).
  let granted: string[] | null = null;
  if (role === 'runner') {
    const c = core.runners.credential(cred);
    granted = c.granted
      ? [...new Set(core.runners.grantedCapabilities(cred, repo))].filter((x) => x !== 'none').sort()
      : null;
  }
  if (boardRead) {
    const running_diagnostics = who.kind === 'session' ? {
      ...core.claims.runningDiagnostics(repo),
      ...(role === 'admin' ? { adoptions: core.cutover.adoptions().filter((a) => typeof a.ticket_id === 'string' && repositoryOf(a.ticket_id) === repo) } : {}),
    } : undefined;
    return json({ ...boardView(core, repo, granted, sessionLink, runnerId, offerView === 'repository'),
      ...(offerView ? { offer_view: offerView } : {}), ...(running_diagnostics ? { running_diagnostics } : {}) });
  }
  if (policy) return policyRead(core, repo);
  if (show) {
    const id = ticketOf(repo, show[2]);
    const out = core.claims.ticketView(id);
    if (!out) throw new BatonError('not-found', `${id} is not on the board`);
    return json(out);
  }
  // R-BTN-86 (§4.6, R3-1258): the children of a ticket, open and closed — each open one's
  // station and whether a block holds it, each closed one's closure. An open child blocks
  // its parent only through a call (B-62): nothing here computes one.
  if (children) {
    const id = ticketOf(repo, children[2]);
    const open = core.sql<{ id: string; station: string | null }>(
      `SELECT t.id, s.station FROM tickets t LEFT JOIN ticket_stations s ON s.ticket_id = t.id
       WHERE t.repository_id = ? AND t.parent = ? ORDER BY t.id`, repo, id);
    const blockedSet = new Set(core.sql<{ ticket_id: string }>(
      `SELECT DISTINCT ticket_id FROM ticket_blocks WHERE ticket_id >= ? || ':' AND ticket_id < ? || ';'`, repo, repo).map((x) => x.ticket_id));
    const closed = core.sql<{ ticket_id: string; closed_as: string; closed_at: number }>(
      `SELECT ticket_id, closed_as, closed_at FROM closed_tickets
       WHERE ticket_id >= ? || ':' AND ticket_id < ? || ';' AND parent = ? ORDER BY ticket_id`, repo, repo, id);
    return json({
      children: [
        ...open.map((c) => ({ ticket_id: c.id, station: c.station, blocked: blockedSet.has(c.id) })),
        ...closed.map((c) => ({ ticket_id: c.ticket_id, station: null, blocked: false, closed: { as: c.closed_as, closed_at: c.closed_at } })),
      ],
    });
  }
  if (runs) {
    const id = ticketOf(repo, runs[2]);
    const leg = seg(runs[3]);
    if (!COURSE_ID.test(leg)) throw new BatonError('invalid-params', 'leg: must be a leg id');
    return json(core.claims.runsOf(id, leg, sessionLink));
  }
  if (blocks) {
    const id = ticketOf(repo, blocks[2]);
    let runner: number | null = null;
    if (url.searchParams.has('worker')) throw new BatonError('invalid-params', 'worker: no longer accepted; use runner=me');
    const who = url.searchParams.get('runner');
    if (who != null) {
      if (who !== 'me' || role !== 'runner') throw new BatonError('invalid-params', 'runner: only `me`, from a runner session');
      runner = await core.runners.authRunner(cred, runnerSecret(req), clientVersionOf(req.headers.get(CLIENT_HEADER)));
    }
    if (blocks[3] === 'prerequisites') {
      const leg = url.searchParams.get('leg');
      if (leg != null && !COURSE_ID.test(leg)) throw new BatonError('invalid-params', 'leg: must be a leg id');
      return json(core.blocks.prerequisitesOf(id, leg, runner));
    }
    return json(core.blocks.blocksOf(id, runner));
  }
  return null;
}

/** The versioned policy and its current guarantees (R-BTN-189). */
function policyRead(core: Pick<BatonCore, 'policies' | 'now'>, repository: string): Response {
  const cur = core.policies.current(repository);
  if (!cur) throw new BatonError('not-found', `${repository} has no policy yet`);
  const at = core.now();
  const named = core.policies.floors(repository);
  const guarantees = core.policies.guaranteesFor(repository);
  return json({
    repository,
    version: cur.version,
    hash: cur.hash,
    policy: cur.policy,
    guarantees,
    floors: cur.policy.floors ?? [],
    legacy_floors: named.map(({ name, guarantees, remove_by }) => ({
      name, guarantees, remove_by,
      broken_guarantees: guarantees.filter((g) => !guarantees[g as keyof typeof guarantees]),
    })),
    at,
    // CLI 0.1.3 and 0.1.4 format this unconditionally in `owner policy show`.
    // Use the read time, not a future expiry: this response is unsigned.
    valid_until: at,
  });
}
