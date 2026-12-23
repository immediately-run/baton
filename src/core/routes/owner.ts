import { refreshDependencyNotices } from '../dependencyNotices';
import { WorkAttestations, mayWriteWork } from '../attestations';
import { validate } from '../../shared/schema.mjs';
import { hasGrant } from '../grants';
import type { BatonCore } from '../baton';
import { BatonError, json, readJson } from '../http';
import { PERSON_NEED } from '../conditions';
import { SESSION_COOKIE } from '../admin';
import { matchAction } from '../actions';
import { authorize } from '../reads/kit';
import { checkAttestation, checkConditionResolve, checkCourseApply, checkNeedMet, checkWorkAttestation, checkSyncKeyAdd, checkSyncKeyRevoke, checkServiceArrival, DECISION_TYPE_NAME } from '../validate';
import { ARRIVAL_TYPE } from '../outsideWork';
import { consentRoute } from '../dependencies';
import { logEvent } from '../db';
import { type HumanKeyMinimum } from '../policy';
import { RegistrationTokens } from '../registrationTokens';
import { requireOwnerWrite, liveRepoParam, pathSegment, qualifiedTicket, ticketOf } from './kit';
import { admitsSession } from '../actions';
import { mintLegJoin } from '../legJoin';
import { authenticated, verifySigned, type PersonPrincipal } from './principal';
import { forgeSecrets } from '../forgeSecrets';
import { RunnerCredentialCutover } from '../runnerCredentialCutover';
import { checkConfirm, API_KEY_FINGERPRINT } from '../validate';

type OwnerCore = Pick<BatonCore, 'registry' | 'admin' | 'adminKeys' | 'store' | 'now' | 'policies' | 'claims' | 'humanBreakGlass' | 'questions' | 'blocks' | 'conditions' | 'requestSync' | 'ownerState' | 'config' | 'sql' | 'courses' | 'stations' | 'queues'>;

export function admitsBreakGlass(method: string, pathname: string): boolean {
  return (method === 'PUT' && /^\/v1\/owner\/[^/]+\/policy$/.test(pathname))
    || (method === 'POST' && /^\/v1\/owner\/[^/]+\/(policy\/floors|owners|tickets\/[^/]+\/needs\/met)$/.test(pathname));
}

export async function ownerRoute(core: OwnerCore, req: Request, url: URL, principal: PersonPrincipal): Promise<Response | null> {
  const { cred: fp, administrator } = principal;
  const p = url.pathname;
  if (!p.startsWith('/v1/owner/')) return null;
  const m = req.method;
  const body = () => readJson(req);
  const optionalBody = async () => req.body ? body() : null;
  const seg = pathSegment;
  const o = /^\/v1\/owner\/([^/]+)\/(.+)$/.exec(p);
  if (!o) throw new BatonError('not-found', `no route ${m} ${p}`);
  const { id: repo, forge } = liveRepoParam(core.registry, seg(o[1]), (id) => ['not-found', `${id} is not registered`]);
  // An administrator's key is no owner's, even one added as an owner before it was listed (R-BTN-57).
  if (administrator) throw new BatonError('forbidden', 'an administrator key is never an owner key (R-BTN-57)');
  // Owning one repository confers nothing on another (R-BTN-58).
  if (!principal.breakGlass && !core.admin.owns(fp, repo)) throw new BatonError('forbidden', `this key does not own ${repo}`);
  const actor = `owner:${fp}`;
  const rest = o[2];
  const policy = core.policies.current(repo)?.policy;
  if (m !== 'GET' && m !== 'HEAD' && policy) {
    const facts = core.policies.facts(repo);
    if ((principal.breakGlass || facts.humans.has(fp)) && !core.policies.humanKeyAllowed(fp, policy.human_key)) {
      throw new BatonError('forbidden', 'this human-only key is suspended under the hardware minimum (R-BTN-185)');
    }
  }
  const courseApply = /^courses\/([^/]+)\/apply$/.exec(rest);
  if (m === 'POST' && courseApply) {
    if (!req.headers.has('X-Baton-Signed') || req.headers.has('X-Baton-Api-Key')) {
      throw new BatonError('forbidden', 'applying a refused course requires a signed owner key');
    }
    const { course, version, sha } = checkCourseApply(seg(courseApply[1]), await body());
    const result = core.store.transaction(() => {
      requireOwnerWrite(core.ownerState);
      liveRepoParam(core.registry, repo, (id) => ['not-found', `${id} is not registered`]);
      if (!core.admin.owns(fp, repo)) throw new BatonError('forbidden', `this key does not own ${repo}`);
      const previous = core.stations.graph(repo, course);
      const at = core.now();
      if (core.courses.applyRefused(repo, course, version, sha, at) === 'pending-sync') {
        logEvent(core.store, at, 'admin', actor, { act: 'course-refusal-approved-for-sync', course, version, sha }, null, null, repo);
        return { ok: true, course, version, sha, pending_sync: true };
      }
      core.stations.reset();
      core.claims.renameActive(repo, course);
      core.stations.recheckCourse(repo, course, previous);
      core.queues.coursed(repo, course);
      core.blocks.courseCapabilitiesChanged(repo);
      core.blocks.refreshAttestations(repo);
      logEvent(core.store, at, 'admin', actor, { act: 'course-refusal-applied', course, version, sha }, null, null, repo);
      return { ok: true, course, version, sha };
    });
    if (result.pending_sync) core.requestSync(repo);
    return json(result);
  }
  if (m === 'GET' && rest === 'runner-credential-cutover') {
    return json(new RunnerCredentialCutover(core.store, () => core.now(), core.conditions).inventory(repo));
  }
  if (m === 'GET' && rest === 'doctor') {
    const posted = core.sql<{ last_posted_at: number | null }>('SELECT last_posted_at FROM board_head WHERE repository_id = ?', repo)[0]?.last_posted_at;
    const secret = forgeSecrets(core.config)[repo];
    const github = forge === 'github' && (core.config.BATON_GITHUB_APP_ID || core.config.BATON_GITHUB_WEBHOOK_SECRET);
    return json({
      sync_age_s: posted == null ? null : Math.max(0, (core.now() - posted) / 1000),
      webhook: github ? 'github-app' : secret && Object.hasOwn(secret, 'webhook') ? 'forge' : null,
      broken_floors: core.policies.brokenUnderFloors(repo),
    });
  }
  if (m === 'POST' && rest === 'tokens') {
    const b = await body();
    const authorize = await core.admin.memberAuthorizer(repo, fp);
    return json(await new RegistrationTokens(core.store, () => core.now()).mint(repo, actor, b, () => {
      requireOwnerWrite(core.ownerState);
      authorize();
      const repository = core.registry.get(repo);
      if (!repository || repository.retired_at != null) throw new BatonError('not-found', `no repository ${repo}`);
    }));
  }
  const token = /^tokens\/([^/]+)\/revoke$/.exec(rest);
  if (m === 'POST' && token) {
    const b = await body();
    const authorize = await core.admin.memberAuthorizer(repo, fp);
    return json(new RegistrationTokens(core.store, () => core.now()).revoke(repo, seg(token[1]), actor, b, () => {
      requireOwnerWrite(core.ownerState);
      authorize();
    }));
  }
  // B-90: the repository's grants and settings — and the policy's log below — are read in
  // src/core/reads/repository.ts (B-192: a session's reads too).
  // B-127: the repository's owner signing keys — public keys of its human-only owners — the
  // read `baton owner verify-config` carries into a checkout (the same list the sync's
  // observation serves its own credential).
  if (m === 'POST' && rest === 'sync-want') {
    core.requestSync(repo);
    return json({ ok: true });
  }
  if (m === 'GET' && rest === 'signing-keys') return json({ keys: await core.admin.signingKeys(repo) });
  if (m === 'POST' && rest === 'grants') return json(await core.admin.grant(actor, repo, await body(), 'owner'));
  const rg = /^grants\/([^/]+)\/revoke$/.exec(rest);
  if (m === 'POST' && rg) return json(await core.admin.revokeGrant(actor, repo, seg(rg[1]), await optionalBody()));
  const review = /^grants\/([^/]+)\/confirm-migration$/.exec(rest);
  if (m === 'POST' && review) {
    const successor = seg(review[1]);
    if (!API_KEY_FINGERPRINT.test(successor)) throw new BatonError('invalid-params', 'an API-key fingerprint is required');
    checkConfirm(await body());
    const authorize = await core.admin.memberAuthorizer(repo, fp);
    return json(core.store.transaction(() => {
      authorize();
      if (!hasGrant(core.store, successor, repo) || !new RunnerCredentialCutover(core.store, () => core.now(), core.conditions).review(actor, repo, successor)) {
        throw new BatonError('not-found', 'no migrated grant on this arena');
      }
      return { ok: true };
    }));
  }
  if (m === 'POST' && rest === 'owners') return json(await core.admin.owners(actor, repo, await body()));
  const syncKey = /^sync-keys\/([^/]+)\/revoke$/.exec(rest);
  if (m === 'POST' && (rest === 'sync-keys' || syncKey)) {
    // Not in admitsBreakGlass: a human-only line must also be a current owner here.
    if (!req.headers.has('X-Baton-Signed') || req.headers.has('X-Baton-Api-Key')) {
      throw new BatonError('forbidden', 'sync key changes require a signed owner key (R-BTN-93)');
    }
    if (syncKey) {
      const fingerprint = seg(syncKey[1]);
      checkSyncKeyRevoke(fingerprint, await optionalBody());
      const authorize = await core.admin.memberAuthorizer(repo, fp);
      return json(core.store.transaction(() => {
        requireOwnerWrite(core.ownerState);
        authorize();
        if (!core.registry.revokeSyncKey(repo, fingerprint)) throw new BatonError('not-found', `no live sync key ${fingerprint} on ${repo}`);
        core.blocks.refreshAttestations(repo);
        logEvent(core.store, core.now(), 'admin', actor, { act: 'sync-key-revoked', key: fingerprint, repository: repo }, null, null, repo);
        return { ok: true };
      }));
    }
    const { public_key, role } = checkSyncKeyAdd(await body());
    const authorize = await core.admin.memberAuthorizer(repo, fp);
    const fingerprint = await core.registry.addSyncKey(repo, public_key, role, actor, core.adminKeys(), (key) => {
      requireOwnerWrite(core.ownerState);
      authorize();
      logEvent(core.store, core.now(), 'admin', actor, { act: 'sync-key-added', key, role, repository: repo }, null, null, repo);
    });
    return json({ ok: true, fingerprint });
  }
  // B-113 (R-BTN-140's precedent): the repository's owners' consent to another repository's
  // tickets depending on theirs — the consent a dependency on a less visible repository needs
  // (§3.1). Given here, never by the dependent's own settings; `{withdraw: true}` takes it back.
  if (m === 'POST' && rest === 'dependency-consents') return json(consentRoute(core.store, () => core.now(), repo, actor, await body(), (dependent) => {
    core.blocks.refreshPrerequisiteVisibility();
    refreshDependencyNotices(core.store, core.now(), { dependent });
  }));
  if (m === 'POST' && rest === 'bars') return json(core.admin.setBar(actor, repo, await body()));
  const lift = /^bars\/(\d+)\/lift$/.exec(rest);
  if (m === 'POST' && lift) return json(core.admin.liftBar(actor, repo, Number(lift[1])));
  if (m === 'PUT' && rest === 'settings') return json(await core.admin.setSettings(actor, repo, await body()));
  if (m === 'POST' && rest === 'couriers') return json(await core.admin.couriers(actor, repo, await body()));
  // §12.8 (B-145): the repository policy's routes (R-BTN-188, R-BTN-189). A change is one
  // transaction — the compare-and-set, the approver check against the list in force, the
  // floors and the satisfiable-list refusals all inside it.
  if (m === 'PUT' && rest === 'policy') {
    const b = await body();
    const breakGlass = new Set((await core.humanBreakGlass()).keys());
    const admins = await core.admin.adminFingerprints();
    const personAnswerStops = (minimum: HumanKeyMinimum | null) => minimum !== null && core.admin.hasHumanDecisionWriter(repo, breakGlass, admins, minimum) ? []
      : core.questions.answerableLegs(repo);
    return json(core.store.transaction(() => {
      const out = core.policies.put(repo, b, forge, { credential: fp, label: actor }, { breakGlass, personAnswerStops });
      if (!(b as { dry_run?: boolean }).dry_run) core.blocks.refreshAttestations(repo);
      return out;
    }));
  }
  if (m === 'POST' && rest === 'policy/floors') {
    const b = await body();
    const breakGlass = await core.humanBreakGlass();
    return json(core.store.transaction(() => core.policies.floorsRoute(repo, b, { credential: fp, label: actor }, new Set(breakGlass.keys()))));
  }
  const resolve = /^tickets\/([^/]+)\/resolve$/.exec(rest);
  const hit = matchAction(m, p);
  const action = hit?.action;
  if (action?.id === 'owner.need-met') {
    const ticket = ticketOf(repo, hit!.params.ticket);
    const { index, text } = checkNeedMet(await body());
    return json(core.store.transaction(() => {
      const { writer, why } = core.admin.decisionAuthority(repo, fp, principal);
      if (why !== null) throw new BatonError('forbidden', why);
      const result = core.blocks.markNeedMet(ticket, index, text, `${writer}:${fp}`);
      core.conditions.closeCore(repo, PERSON_NEED, String(index), ticket);
      return result;
    }));
  }
  if (m === 'POST' && resolve) {
    const ticket = ticketOf(repo, resolve[1]);
    const b = await body();
    return json(core.store.transaction(() => b && typeof b === 'object' && 'decision' in b && !('restart' in b)
      ? core.claims.resolveDecision(fp, ticket, b)
      : core.claims.resolveCondition(actor, ticket, checkConditionResolve(b))));
  }
  return null;
}

export async function dashboardSessionRoute(core: Pick<BatonCore, 'admin' | 'store' | 'now' | 'random' | 'stations' | 'registry' | 'config'>, req: Request, url: URL, principal: string): Promise<Response | null> {
  if (req.method === 'GET' && url.pathname === '/v1/ui/session') return json({ ok: true });
  // B-459 (`leg.join`, R-BTN-113, R-BTN-195): a join to a running leg's Spotter session, for the
  // session's own person. Only a dashboard session reaches here (the `/v1/ui/*` branch); today
  // every session is an administrator's (R-BTN-155), which reads every live repository.
  const hit = matchAction(req.method, url.pathname);
  const action = hit?.action;
  if (action?.id === 'leg.join') {
    if (!admitsSession(action, 'administrator')) throw new BatonError('forbidden', 'leg.join is not this caller\'s to call');
    await readJson(req); // R-BTN-16's JSON body, read whole; it names nothing
    const raw = pathSegment(hit!.params.claim);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new BatonError('not-found', 'no such claim');
    return json(await mintLegJoin({
      rows: <T,>(q: string, ...p: unknown[]) => core.store.exec<T>(q, ...p).toArray(),
      transaction: (fn) => core.store.transaction(fn),
      now: () => core.now(),
      random: (n) => core.random(n),
      autonomous: (repo, course, leg) => {
        const l = course ? core.stations.graph(repo, course)?.legs.get(leg) : undefined;
        return l ? l.autonomous : null;
      },
      readable: (repo) => { const r = core.registry.get(repo); return r != null && r.retired_at == null; },
      record: (r) => core.store.exec(`INSERT INTO leg_joins (repository_id, ticket_id, claim_id, seq, run_id, leg, person, mode, minted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, r.repository, r.ticket, r.claim, r.seq, r.run_id, r.leg, r.person, r.mode, r.at).toArray(),
      keys: core.config.BATON_LEG_JOIN_KEYS,
    }, Number(raw), `admin:${principal}`));
  }
  // R-BTN-155: revoke only the caller's session and clear its cookie with the original
  // attributes (R-BTN-16). The body names no other session.
  if (action?.id === 'ui.logout') {
    authorize({ kind: 'session', role: 'administrator' }, action, 'instance');
    await readJson(req);
    await core.admin.endSession(req.headers.get('X-Baton-Session'));
    const res = json({ ok: true });
    res.headers.set('Set-Cookie', `${SESSION_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`);
    return res;
  }
  return null;
}

/** `POST /v1/human-keys` (R-BTN-185, B-145): a `human_only` key's own route — each later key
 *  registered with a signature by an existing one, a revocation refused while a list or a
 *  floor needs the key. Signed by a human_only key: the tenant's registered ones and the
 *  host's BATON_HUMAN_KEYS lines. */
export async function humanKeysRoute(core: Parameters<typeof verifySigned>[0] & Pick<BatonCore, 'admin' | 'humanBreakGlass'>, req: Request): Promise<Response> {
  if (!req.headers.has('X-Baton-Signed')) throw new BatonError('unauthenticated', 'sign with a human_only key (R-BTN-185)');
  const breakGlass = await core.humanBreakGlass();
  const lookup = (fp: string) => breakGlass.get(fp) ?? core.admin.humanKeyLine(fp);
  const signed = await verifySigned(core, req, lookup);
  if (!lookup(signed.cred)) throw new BatonError('unauthenticated', 'the key is not registered or is revoked');
  const body = await readJson(signed.req);
  return json(await core.admin.humanKeys(body, signed.cred, new Set(breakGlass.keys())));
}

type AttestationCore = Parameters<typeof authenticated>[0] & Pick<BatonCore, 'registry' | 'admin' | 'policies' | 'store' | 'questions' | 'humanBreakGlass' | 'courses' | 'blocks' | 'outsideWork' | 'armBy'>;

export async function attestationRoute(core: AttestationCore, req: Request, url: URL): Promise<Response | null> {
  const add = /^\/v1\/repositories\/([^/]+)\/attestations$/.exec(url.pathname);
  if (req.method === 'POST' && add) return writeAttestation(core, req, add[1]);
  const revoke = /^\/v1\/repositories\/([^/]+)\/attestations\/([^/]+)$/.exec(url.pathname);
  if (req.method === 'DELETE' && revoke) return writeAttestation(core, req, revoke[1], revoke[2]);
  return null;
}

async function writeAttestation(core: AttestationCore, req: Request, repository: string, id?: string): Promise<Response> {
  const { id: repo } = liveRepoParam(core.registry, pathSegment(repository));
  if (!req.headers.has('X-Baton-Signed') && !req.headers.has('X-Baton-Api-Key')) throw new BatonError('unauthenticated', 'sign with a repository credential');
  const admins = await core.admin.adminFingerprints();
  const breakGlass = req.headers.has('X-Baton-Api-Key') ? undefined : await core.humanBreakGlass();
  const signed = await authenticated(core, req, (fp) => admins.get(fp) ?? core.admin.decisionKeyLine(fp) ?? breakGlass?.get(fp) ?? core.runners.publicKey(fp));
  const fp = signed.cred;
  const body = await readJson(signed.req);
  let lapse: number | null = null;
  const result = core.store.transaction(() => {
    if (id === undefined && (body as { type?: string } | null)?.type === DECISION_TYPE_NAME) {
      const { writer, why } = core.admin.decisionAuthority(repo, fp, { administrator: admins.has(fp), breakGlass: !!breakGlass?.has(fp) });
      if (why !== null) throw new BatonError('forbidden', why);
      const b = checkAttestation(body, repo);
      return core.questions.answer(repo, b.ticket, b.value, `${writer}:${fp}`);
    }
    const policy = core.policies.current(repo)?.policy;
    if (admins.has(fp)) throw new BatonError('forbidden', 'an administrator’s key is never an owner key (R-BTN-57)');
    const human = !!breakGlass?.has(fp) || !!core.admin.humanKeyLine(fp);
    const owner = core.admin.owns(fp, repo);
    if (human && !owner && !breakGlass?.has(fp)) throw new BatonError('forbidden', `this key does not own ${repo}`);
    if (human && !core.policies.humanKeyAllowed(fp, policy?.human_key)) {
      throw new BatonError('forbidden', `${repo}'s policy requires an attested hardware key (R-BTN-185)`);
    }
    const registered = !human && !owner && !!core.runners.publicKey(fp);
    const runner = registered && hasGrant(core.store, fp, repo);
    const service = registered && !runner && Object.values(policy?.attestations ?? {}).some((entries) => entries.includes(`service:${fp}`));
    if (!human && !owner && !runner && !service) throw new BatonError('forbidden', `this key has no attestation authority on ${repo}`);
    const writer = { kind: human ? 'human' : owner ? 'owner' : service ? 'service' : 'runner', key: fp };
    const records = new WorkAttestations(core.store, () => core.now());
    if (id !== undefined) {
      requireOwnerWrite(core.ownerState);
      if (!/^[1-9]\d{0,14}$/.test(id)) throw new BatonError('invalid-params', 'expected a numeric attestation id');
      if (!body || (body as { confirm?: unknown }).confirm !== true) throw new BatonError('invalid-params', 'revocation requires confirm: true');
      const ticket = records.revoke(repo, Number(id), writer);
      core.blocks.write([ticket], ['attestation']);
      return { ok: true };
    }
    requireOwnerWrite(core.ownerState);
    const a = checkWorkAttestation(body, repo);
    if (!mayWriteWork(a.type, policy?.attestations, writer)) {
      throw new BatonError('forbidden', `this credential may not post ${a.type}`);
    }
    if (a.type === ARRIVAL_TYPE && (req.headers.has('X-Baton-Api-Key') || core.policies.serviceWriterConflict(fp))) {
      throw new BatonError('forbidden', 'a fact arrival requires a policy-named service key (R-BTN-192)');
    }
    if (a.type === 'std:approval@1' && !a.subject.head) throw new BatonError('invalid-params', 'an approval must name a head');
    const result = validate(a.value, a.type, (id) => core.courses.schema(repo, id));
    if (result.length) throw new BatonError('invalid-params', `value does not match ${a.type}`);
    const arrival = a.type === ARRIVAL_TYPE ? checkServiceArrival(a) : null;
    if (arrival) {
      a.subject.ref = arrival.ref;
      const previous = records.arrival(repo, a.subject, fp, a.nonce);
      if (previous) return previous;
      if (core.store.exec('SELECT 1 FROM closed_tickets WHERE ticket_id = ?', a.subject.ticket).toArray().length) {
        throw new BatonError('not-found', 'no live ticket for the subject');
      }
    }
    if (!core.store.exec('SELECT 1 FROM tickets WHERE repository_id = ? AND id = ?', repo, a.subject.ticket).toArray().length) {
      throw new BatonError('not-found', 'no live ticket for the subject');
    }
    if (arrival) core.outsideWork.checkServiceContinuation(a.subject.ticket, arrival.leg);
    const recorded = records.add(repo, a, writer);
    if (arrival) core.outsideWork.serviceArrival(a.subject.ticket, arrival, recorded.id);
    lapse = a.lapses_at ?? null;
    core.blocks.write([a.subject.ticket], ['attestation']);
    return recorded;
  });
  if (lapse !== null) await core.armBy(lapse);
  return json(result);
}
