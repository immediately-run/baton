import type { BatonCore } from '../baton';
import { BatonError, json, readJson } from '../http';
import type { SyncCredential } from '../auth';
import { head, outsideWorkRecord, ticketVersions } from '../sync';
import { checkAttestations, checkPayload, checkWorkHeads, retiredBoardFields, stripBoardTier, type BoardPayload } from '../board';
import { checkDependenciesRead, DECISION_TYPE_NAME } from '../validate';
import { resolveDependencies } from '../dependencies';
import { codeReposOf, pushersOf } from '../codeRepos';
import type { Delivery } from '../webhook';
import { type ForgeNotification } from '../forgeNotify';
import { forgeCoordinates, type Repository } from '../registry';
import { verifySigned } from './principal';
import { cursorOf, nextCursorOf, type CursorPrincipal } from '../reads/kit';
import { liveRepoParam, requireGrant } from './kit';
import { isOutsideWork } from '../outsideWork';
import { SYNC_EVIDENCE } from '../../shared/syncProtocol';

type SyncCore = Parameters<typeof verifySigned>[0] & Pick<BatonCore, 'registry' | 'store' | 'stations' | 'webhooks' | 'syncNow' | 'armBy' | 'observations' | 'claims' | 'admin' | 'sql' | 'deprecated' | 'board' | 'mirror' | 'policies' | 'syncWants' | 'requestSync' | 'random'>;

export function syncPrincipal(core: SyncCore, req: Request) {
  return (role?: 'sync' | 'mirror') => verifySync(core, req, role);
}

export async function syncRoute(core: SyncCore, req: Request, url: URL, principal: ReturnType<typeof syncPrincipal>): Promise<Response | null> {
  if (url.pathname.startsWith('/v1/sync/')) {
    // R-BTN-93: each route uses the verifier's repository and role, never the body or query alone.
    if (req.method === 'GET' && url.pathname === '/v1/sync/wanted') {
      const { repo, role } = await principal();
      return json(core.syncWants.wanted(repo.id, role));
    }
    if (req.method === 'POST' && url.pathname === '/v1/sync/want') {
      const { repo } = await principal('sync');
      core.requestSync(repo.id);
      return json({ ok: true });
    }
    if (req.method === 'GET' && url.pathname === '/v1/sync/head') return json(head(core, (await principal('sync')).repo.id));
    // R-BTN-62: the next number of the repository's counter, before the sync reads anything.
    if (req.method === 'POST' && url.pathname === '/v1/sync/observation') {
      const { repo: { id: repo }, req: signed, issuer } = await principal('sync');
      // R-BTN-62 (Release): a run that will not post gives its number back; only the
      // outstanding number is voided, so a stale release voids nothing.
      const request = (await readJson(signed).catch(() => null)) as { release?: unknown; outside_work?: unknown; failure?: unknown } | null;
      const release = request?.release;
      if (release !== undefined) {
        if (!Number.isSafeInteger(release)) throw new BatonError('invalid-params', 'release must be the number this credential was handed (R-BTN-62)');
        if (request?.failure !== undefined && request.failure !== 'read-failed') throw new BatonError('invalid-params', 'failure: expected read-failed');
        core.observations.release(repo, release as number, issuer, request?.failure === 'read-failed');
        return json({ released: release });
      }
      // R-BTN-67: with the owner bars in force or scheduled for the repository, each with its course.
      // B-110: and Baton's own record a station function judges git against — the owner's
      // answers to the sync's decisions, and the legs claims finished with an evidence
      // pointer (the claim's nonce beside it) — so a marker in git counts only as the
      // evidence Baton recorded, and an answer only as the owner gave it here.
      // B-127: the repository's owner signing keys — the public keys of its human-only
      // owners (B-136's register as far as it is built; an API key cannot sign) — beside
      // Baton's own record, so the sync that just took this number reads what counts from
      // Baton, never from the repository it is judging.
      // B-183 (§4.3): and each live ticket's last accepted `version`, handed back so the
      // source's own code — never Baton — judges whether its store read is older than what
      // the board holds, and refuses to post a ticket it judges behind (R-BTN-150).
      // B-182 (R-BTN-140): and the effective `code_repos`, each entry with its forge, host,
      // ids and web_base, and the owners' `pushers` host-qualified — what the fact adapter
      // reads each repository by, and whose words count there.
      const observation = core.observations.observe(repo, issuer);
      const record = core.claims.syncRecord(repo);
      const expectsEvidence = record.unconfirmed.length > 0;
      if (expectsEvidence) core.observations.expectEvidence(repo, observation.observation);
      const home = core.registry.get(repo)!;
      const waits = request?.outside_work === true ? core.sql<{ waits: string | null }>(
        `SELECT course_data -> '$.".base-waits"' AS waits FROM board_head WHERE repository_id = ?`, repo)[0]?.waits : null;
      return json({ ...observation, ...(waits ? { base_waits: JSON.parse(waits) } : {}), home: forgeCoordinates(home), ...(request?.outside_work === true ? outsideWorkRecord(core, repo, observation.sha) : {}), bars: core.admin.bars([repo], core.now(), true).map(({ repository_id: _r, ...b }) => b), code_repos: codeReposOf(core.store, repo), pushers: pushersOf(core.store, repo), ...record, ...(expectsEvidence ? { required_features: [SYNC_EVIDENCE] } : {}), versions: ticketVersions(core, repo), signing_keys: await core.admin.signingKeys(repo), require_signed_control: !!core.sql<{ flag: number }>('SELECT require_signed_control AS flag FROM repositories WHERE id = ?', repo)[0]?.flag });
    }
    if (req.method === 'POST' && url.pathname === '/v1/sync/board') {
      const { repo, req: signed, issuer, actor, kind } = await principal('sync');
      const release = (body: unknown) => {
        const n = (body as { observation?: unknown } | null)?.observation;
        if (Number.isSafeInteger(n)) core.observations.release(repo.id, n as number, issuer);
      };
      try {
        core.observations.charge(issuer, 'board');
      } catch (e) {
        // R-BTN-62: even a rate-limited post uses the number it carries. Don't parse a
        // throttled request that cannot have a reservation to return.
        if (e instanceof BatonError && e.code === 'rate-limited' && core.observations.heldBy(repo.id, issuer)) {
          release(await readJson(signed).catch(() => null));
        }
        throw e;
      }
      const body = await readJson(signed);
      // B-168: the part-4 retired fields the post carries, read before `checkPayload` drops
      // them from the body.
      const retired = retiredBoardFields(body);
      let p: BoardPayload;
      try {
        const parts = body as { observation?: number; attestation_part?: number; attestation_parts?: number; attestations?: unknown } | null;
        if (parts?.attestation_part !== undefined) {
          const { observation, attestation_part: part } = parts;
          if (!Number.isSafeInteger(observation) || !Number.isSafeInteger(part) || part < 1 ||
            Object.keys(parts).some((k) => !['observation', 'attestation_part', 'attestations'].includes(k))) {
            throw new BatonError('invalid-params', 'expected an observation, positive attestation part and attestations');
          }
          const attestations = checkAttestations(parts.attestations);
          if (!attestations.length) throw new BatonError('invalid-params', 'attestation part must not be empty');
          core.observations.stageAttestations(repo.id, observation!, issuer, part, attestations);
          return json({ ok: true, staged: part });
        }
        // The posting repository's id reads a self-qualified `depends_on` entry as the local
        // id alone in the one-board cycle graph (§3.1, B-113 round 1).
        if (stripBoardTier(body)) core.deprecated.tierFields(core.now(), actor, ['ticket.tier'], 'board', repo.id);
        p = checkPayload(body, repo.id);
        const count = parts?.attestation_parts === undefined ? 0 : parts.attestation_parts;
        if (!Number.isSafeInteger(count) || count < 0) throw new BatonError('invalid-params', 'attestation_parts must be a nonnegative integer');
        const staged = core.observations.stagedAttestations(repo.id, p.observation, issuer, count);
        delete (p as BoardPayload & { attestation_parts?: number }).attestation_parts;
        if (staged.length) {
          p.attestations = [...staged, ...(p.attestations ?? [])];
          checkWorkHeads(p);
        }
      } catch (e) {
        // A refused post uses its number too (R-BTN-62), malformed or not, so the sync's
        // next run is not held off as busy for ten minutes.
        release(body);
        throw e;
      }
      // …read as absent, and logged once per repository's sync credential, field and day
      // (the history's Migrations entry).
      if (retired.length) core.store.transaction(() => { for (const f of retired) core.deprecated.note(core.now(), `sync:${repo.id}`, f, 'board', repo.id); });
      // R-BTN-203 and R-BTN-191: runner boards cannot attest outside work, person answers or work heads.
      if (kind === 'runner' && p.attestations) {
        p.attestations = p.attestations.filter((a) => !isOutsideWork(a) && a.type !== DECISION_TYPE_NAME && a.type !== 'std:work-head@1');
      }
      return json(await core.board(repo, p, issuer, kind !== 'runner'));
    }
    // B-113 (§4.3): the sync's dependencies read — each qualified `depends_on` entry of
    // another repository the posting repository's tickets name, resolved against its
    // target's board (done, closed, its station, its link from the registration). The same
    // refusals the post would make come here first, so a sync that could not post fails
    // before it reads the forge; read after the number, as everything this run posts is.
    if (req.method === 'POST' && url.pathname === '/v1/sync/dependencies') {
      const { repo, req: signed } = await principal('sync');
      const ids = checkDependenciesRead(await readJson(signed));
      const sql = <T>(q: string, ...a: unknown[]): T[] => core.sql<T>(q, ...a);
      return json({ dependencies: resolveDependencies(sql, repo.id, ids) });
    }
    if (req.method === 'GET' && url.pathname === '/v1/sync/events') {
      const { repo, issuer } = await principal('mirror');
      const call = {
        action: { id: 'sync.events' }, url,
        principal: { kind: 'sync', role: 'mirror', cred: issuer, repository: repo.id } satisfies CursorPrincipal,
      };
      const cx = { core, store: core.store, sql: core.sql.bind(core) };
      const legacy = url.searchParams.get('after');
      if (legacy !== null && url.searchParams.has('cursor')) throw new BatonError('invalid-params', 'send cursor or after, not both');
      const after = legacy === null ? cursorOf<number>(cx, call) ?? 0 : Number(legacy);
      const limit = Number(url.searchParams.get('limit') ?? 200);
      if (!Number.isSafeInteger(after) || after < 0 || !Number.isInteger(limit)) throw new BatonError('invalid-params', 'after and limit must be integers');
      // B-238: the starting position acknowledges the previous page for R-BTN-149's prune.
      core.store.transaction(() => core.mirror.acknowledge(repo.id, after));
      const { more, ...result } = core.mirror.events(repo.id, after, limit);
      if (legacy !== null) return json(result);
      const checkpoint = nextCursorOf(cx, call, result.next);
      return json({ ...result, checkpoint, ...(more ? { next_cursor: checkpoint } : {}) });
    }
    if (req.method === 'POST' && url.pathname === '/v1/sync/foreign-claim') {
      const { repo, req: signed } = await principal('mirror');
      const body = await readJson(signed);
      return json(core.store.transaction(() => core.mirror.foreignClaim(repo.id, body)));
    }
  }
  if (req.method === 'POST' && url.pathname === '/v1/github/webhook') {
    // §11: 204, and nothing of Baton's in the App's delivery log (round 1, 1-A-0).
    await delivery(core, req);
    return new Response(null, { status: 204 });
  }
  const notify = /^\/v1\/forges\/([^/]+)\/notify$/.exec(url.pathname);
  if (req.method === 'POST' && notify) {
    const raw = req.headers.get('X-Baton-Webhook');
    if (!raw) throw new BatonError('unauthenticated', 'no webhook principal');
    const parsed = JSON.parse(raw) as ForgeNotification;
    core.store.transaction(() => core.webhooks.receiveNotification(notify[1], parsed));
    return new Response(null, { status: 204 });
  }
  return null;
}

/** R-BTN-93's one verifier: bind a sync key, a granted SSH runner key, or a verified CI
 *  identity to its repository and role. Returns the request with a signed body put back. */
async function verifySync(core: SyncCore, req: Request, role?: 'sync' | 'mirror'): Promise<{ repo: Repository; req: Request; role: 'sync' | 'mirror'; issuer: string; actor: string; kind: 'runner' | 'sync-key' | 'ci-identity' }> {
  if (req.headers.has('X-Baton-Signed')) {
    const admins = await core.admin.adminFingerprints();
    const { req: signed, cred } = await verifySigned(core, req, (fp) =>
      admins.get(fp) ?? core.admin.ownerKey(fp) ?? core.registry.syncKey(fp)?.public_key ?? core.runners.publicKey(fp));
    if (admins.has(cred)) throw new BatonError('forbidden', 'an administrator key holds no other role (R-BTN-57)');
    if (core.admin.ownerKey(cred)) throw new BatonError('forbidden', 'an owner key cannot sync (R-BTN-57)');
    const key = core.registry.syncKey(cred);
    if (!key) {
      if (role === 'mirror' || core.runners.credential(cred).kind !== 'runner') {
        throw new BatonError('forbidden', 'only a sync credential of this role may use this route (R-BTN-93)');
      }
      // verifySigned covers @query; neither a header nor the body may select the repository.
      const ids = new URL(signed.url).searchParams.getAll('repository');
      if (ids.length !== 1 || !ids[0]) throw new BatonError('forbidden', 'a machine key must sign exactly one repository query parameter (R-BTN-102)');
      const repo = liveRepoParam(core.registry, ids[0], (id) => ['forbidden', `no live repository ${id}`]);
      requireGrant(core.store, cred, repo.id);
      return { repo, req: signed, role: 'sync', issuer: cred, actor: `runner:${cred}`, kind: 'runner' };
    }
    if (role && key.role !== role) throw new BatonError('forbidden', `this sync key serves its repository's ${key.role}, not its ${role}`);
    const repo = liveRepoParam(core.registry, key.repository);
    if (key.role === 'sync') requireBoardInput(core, repo.id, 'sync-key');
    return { repo, req: signed, role: key.role, issuer: cred, actor: `sync:${cred}`, kind: 'sync-key' };
  }
  const raw = req.headers.get('X-Baton-Sync');
  if (!raw) throw new BatonError('unauthenticated', 'no sync principal');
  const claims = JSON.parse(raw) as SyncCredential;
  let bound: { repo: Repository; role: 'sync' | 'mirror' };
  if (claims.kind === 'gitlab-ci') {
    const selected = role ?? claims.role;
    bound = { repo: core.registry.forGitlab(claims, selected), role: selected };
  } else if (role) bound = { repo: core.registry.forSync(claims, role), role };
  else bound = core.registry.bindGithubSync(claims);
  if (bound.role === 'sync') requireBoardInput(core, bound.repo.id, 'ci-identity');
  return { ...bound, req, issuer: `ci:${bound.repo.id}`, actor: `sync:${bound.repo.id}`, kind: 'ci-identity' };
}

function requireBoardInput(core: SyncCore, repo: string, input: 'sync-key' | 'ci-identity') {
  if (core.policies.current(repo)?.policy.inputs.board.includes(input) === false) {
    throw new BatonError('forbidden', `${repo}'s policy excludes ${input} from inputs.board (R-BTN-187)`);
  }
}

/** R-BTN-73: a verified delivery's fields, from the front. Its syncs go after the response;
 *  a suppressed one waits for its window's trailing dispatch, which the alarm sends, armed
 *  early for it. */
export async function delivery(core: Pick<BatonCore, 'store' | 'webhooks' | 'syncNow' | 'armBy'>, req: Request) {
  const raw = req.headers.get('X-Baton-Webhook');
  if (!raw) throw new BatonError('unauthenticated', 'no webhook principal');
  const out = core.store.transaction(() => core.webhooks.receive(JSON.parse(raw) as Delivery));
  if (out.outcome === 'dispatched') {
    // B-92's live run: the delivery's row is what proves it arrived, on either side of the
    // cutover. The dispatch itself goes to every repository the path named, whatever its mode
    // (R-BTN-73: the sync posts the board snapshot before the cutover too, and a snapshot
    // under 15 minutes old is what cutover.ts needs when its day comes — the round-1 filter
    // held shadow repositories back while the alarm's own backstop sent them 30 seconds
    // later, so the code, the spec and the runbook disagreed until it went).
    core.syncNow(out.now);
    if (out.trailing.length) await core.armBy(core.webhooks.nextTrailing());
    // B-89: the stamp this delivery wrote arms the alarm for the backstop's instant.
    await core.armBy(core.webhooks.nextEnrolledDue());
  }
  return out;
}
